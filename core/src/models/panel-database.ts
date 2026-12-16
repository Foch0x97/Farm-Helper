import fs from 'node:fs';
import path from 'node:path';
import { Database } from 'node-sqlite3-wasm';

const { getDataFile } = require('../config/runtime-paths');
const { createModuleLogger } = require('../services/logger');
const dbLogger = createModuleLogger('database');

const SQLITE_BUSY_TIMEOUT_MS = 1500;
const STALE_LOCK_MIN_AGE_MS = 10_000;
const cleanedOnStartup = new Set<string>();

type Row = { id: string };
export interface AuditEntry {
    actor: string;
    action: string;
    target?: string;
    details?: string;
    at: number;
}

function isSqliteLockedError(error: unknown): boolean {
    const message = String((error as any)?.message || error || '').toLowerCase();
    return message.includes('database is locked') || message.includes('sqlite_busy');
}

/**
 * Safely removes an orphaned empty `<db>.lock` directory left behind by `node-sqlite3-wasm`
 * after a crash or forced process termination. Never touches non-empty directories or files.
 */
export function cleanupStaleSqliteLock(dbFile: string, options: { forceEmpty?: boolean; staleMs?: number; now?: number } = {}): boolean {
    const lockDir = `${dbFile}.lock`;
    try {
        const stat = fs.lstatSync(lockDir);
        if (!stat.isDirectory()) return false;
        const entries = fs.readdirSync(lockDir);
        if (entries.length > 0) return false;
        const now = options.now ?? Date.now();
        const staleMs = options.staleMs ?? STALE_LOCK_MIN_AGE_MS;
        if (!options.forceEmpty && now - stat.mtimeMs < staleMs) return false;
        fs.rmdirSync(lockDir);
        dbLogger.warn('cleaned stale sqlite lock directory', { lockDir, forceEmpty: !!options.forceEmpty });
        return true;
    } catch (error: any) {
        if (error?.code === 'ENOENT' || error?.code === 'ENOTEMPTY') return false;
        return false;
    }
}

/**
 * Scans a data directory on process startup and removes any orphaned empty `*.sqlite.lock` directories.
 */
export function cleanupStaleSqliteLocks(dataDir: string): string[] {
    const removed: string[] = [];
    try {
        if (!dataDir || !fs.existsSync(dataDir)) return removed;
        for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || !entry.name.endsWith('.sqlite.lock')) continue;
            const dbFile = path.join(dataDir, entry.name.slice(0, -'.lock'.length));
            if (cleanupStaleSqliteLock(dbFile, { forceEmpty: true })) {
                cleanedOnStartup.add(path.resolve(dbFile));
                removed.push(path.join(dataDir, entry.name));
            }
        }
    } catch {
        // Best-effort cleanup at startup.
    }
    return removed;
}

function openAndRunPanelDatabase<T>(file: string, use: (db: Database) => T): T {
    const db = new Database(file);
    try {
        db.exec(`
            PRAGMA busy_timeout=${SQLITE_BUSY_TIMEOUT_MS};
            CREATE TABLE IF NOT EXISTS panel_meta (section TEXT PRIMARY KEY, revision INTEGER NOT NULL, metadata TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_users (id TEXT PRIMARY KEY, lookup TEXT NOT NULL UNIQUE, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_vouchers (id TEXT PRIMARY KEY, lookup TEXT UNIQUE, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS panel_free_pools (id TEXT PRIMARY KEY, lookup TEXT, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS game_accounts (id TEXT PRIMARY KEY, lookup TEXT NOT NULL, payload TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS game_account_owner ON game_accounts(lookup);
            CREATE TABLE IF NOT EXISTS panel_totp (
                actor TEXT PRIMARY KEY, sealed_secret TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL, enabled_at INTEGER
            );
            CREATE TABLE IF NOT EXISTS panel_audit (
                id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
                target TEXT, details TEXT, at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS panel_audit_target ON panel_audit(target, id);
        `);
        return use(db);
    } finally {
        db.close();
    }
}

export function withPanelDatabase<T>(legacyFile: string, use: (db: Database) => T): T {
    const file = path.resolve(path.dirname(legacyFile), 'panel.sqlite');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try { fs.closeSync(fs.openSync(file, 'wx', 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }

    if (!cleanedOnStartup.has(file)) {
        cleanedOnStartup.add(file);
        cleanupStaleSqliteLock(file, { forceEmpty: true });
    }

    try {
        return openAndRunPanelDatabase(file, use);
    } catch (error) {
        if (isSqliteLockedError(error) && cleanupStaleSqliteLock(file, { forceEmpty: false })) {
            return openAndRunPanelDatabase(file, use);
        }
        throw error;
    }
}

export function inPanelTransaction<T>(db: Database, use: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
        const result = use();
        db.exec('COMMIT');
        return result;
    } catch (error) {
        if (db.inTransaction) db.exec('ROLLBACK');
        throw error;
    }
}

type Table = 'panel_users' | 'panel_vouchers' | 'panel_free_pools' | 'game_accounts';

export function readRecords<T>(db: Database, table: Table): T[] {
    return db.all(`SELECT payload FROM ${table} ORDER BY rowid`).map(row => JSON.parse(String(row.payload)));
}

export function syncRecords<T extends Row>(db: Database, table: Table, records: T[], lookup: (row: T) => string | null, removeMissing = false): void {
    const ids = new Set(records.map(row => row.id));
    if (ids.size !== records.length) throw new Error('存储记录存在重复标识');
    if (removeMissing) {
        for (const { id } of db.all(`SELECT id FROM ${table}`)) {
            if (!ids.has(String(id))) db.run(`DELETE FROM ${table} WHERE id = ?`, [String(id)]);
        }
    }
    const write = db.prepare(`INSERT INTO ${table} (id, lookup, payload) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET lookup = excluded.lookup, payload = excluded.payload
        WHERE payload <> excluded.payload`);
    try {
        for (const row of records) write.run([row.id, lookup(row), JSON.stringify(row)]);
    } finally {
        write.finalize();
    }
}

export function insertAudit(db: Database, entry: AuditEntry): void {
    db.run('INSERT INTO panel_audit (actor, action, target, details, at) VALUES (?, ?, ?, ?, ?)', [
        entry.actor, entry.action, entry.target ?? null, entry.details ?? null, entry.at,
    ]);
}

export function listPanelAudit(query: { target: string, actor: string, from: number, until: number, before: number }) {
    return withPanelDatabase(getDataFile('panel-users.json'), db => (
        db.all(`SELECT id, actor, action, target, details, at FROM panel_audit
                WHERE id < ? AND at >= ? AND at < ? AND (? = '' OR target = ?)
                AND (? = '' OR actor = ?) ORDER BY id DESC LIMIT 50`, [
            query.before, query.from, query.until, query.target, query.target, query.actor, query.actor,
        ])
    ));
}
