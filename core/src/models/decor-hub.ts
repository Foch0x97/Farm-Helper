export {};

const crypto = require('node:crypto');
const { withPanelDatabase, inPanelTransaction } = require('./panel-database');
const { getDataFile } = require('../config/runtime-paths');
import type { LayoutPayload } from '../services/restaurant/layout-engine';

export type SelectedSchemeType = 'mine' | 'curated' | 'plaza';

export interface StoredSchemeRecord {
    ownerId: string;
    accountId: string;
    selectedType: SelectedSchemeType;
    selectedId: string;
    selectedTitle: string;
    selectedPayload: LayoutPayload | null;
    mySchemePayload: LayoutPayload | null;
    mySchemeTitle: string;
    mySchemeUpdatedAt: number;
    originPlazaHash: string;
    updatedAt: number;
}

export interface StoredSubmissionToken {
    ownerId: string;
    layoutId: string;
    manageToken: string;
    title: string;
    updatedAt: number;
}

export interface StoredPersonalScheme {
    ownerId: string;
    accountId: string;
    schemeId: string;
    title: string;
    note: string;
    payload: LayoutPayload;
    updatedAt: number;
}

const DEFAULT_SCHEME_TITLE = '默认方案';
const MAX_PERSONAL_SCHEMES = 20;

function normalizeDefaultTitle(raw: unknown): string {
    const t = String(raw || '').trim();
    if (!t || t === '我的方案') return DEFAULT_SCHEME_TITLE;
    return t;
}

function legacyFile(): string {
    return getDataFile('store.json');
}

function ensureDecorTables(db: any): void {
    db.exec(`
        CREATE TABLE IF NOT EXISTS decor_hub_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS decor_user_schemes (
            owner_id TEXT NOT NULL,
            account_id TEXT NOT NULL,
            selected_type TEXT NOT NULL DEFAULT 'mine',
            selected_id TEXT NOT NULL DEFAULT 'mine',
            selected_title TEXT NOT NULL DEFAULT '默认方案',
            selected_payload_json TEXT NOT NULL DEFAULT '',
            my_scheme_json TEXT NOT NULL DEFAULT '',
            my_scheme_title TEXT NOT NULL DEFAULT '默认方案',
            my_scheme_updated_at INTEGER NOT NULL DEFAULT 0,
            origin_plaza_hash TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (owner_id, account_id)
        );
        CREATE TABLE IF NOT EXISTS decor_personal_schemes (
            owner_id TEXT NOT NULL,
            account_id TEXT NOT NULL,
            scheme_id TEXT NOT NULL,
            title TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            payload_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (owner_id, account_id, scheme_id)
        );
        CREATE TABLE IF NOT EXISTS decor_hub_tokens (
            owner_id TEXT NOT NULL,
            layout_id TEXT NOT NULL,
            manage_token TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (owner_id, layout_id)
        );
        CREATE TABLE IF NOT EXISTS decor_hub_favorites (
            owner_id TEXT NOT NULL,
            layout_id TEXT NOT NULL,
            summary_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (owner_id, layout_id)
        );
    `);
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export function getOrCreateInstanceId(): string {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const existing = db.get('SELECT value FROM decor_hub_meta WHERE key = ?', ['instance_id']);
        if (existing?.value && /^[a-zA-Z0-9_-]{8,128}$/.test(String(existing.value))) {
            return String(existing.value);
        }
        const id = `fh_${crypto.randomBytes(12).toString('hex')}`;
        db.run('INSERT OR REPLACE INTO decor_hub_meta (key, value) VALUES (?, ?)', ['instance_id', id]);
        return id;
    });
}

export function getDecorActorId(ownerId: string): string {
    const instanceId = getOrCreateInstanceId();
    return `act_${crypto.createHash('sha256').update(`${instanceId}:${ownerId}`).digest('hex').slice(0, 32)}`;
}

export function getUserSchemeRecord(ownerId: string, accountId: string): StoredSchemeRecord {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const row = db.get(
            'SELECT * FROM decor_user_schemes WHERE owner_id = ? AND account_id = ?',
            [ownerId, accountId],
        );
        if (!row) {
            return {
                ownerId,
                accountId,
                selectedType: 'mine',
                selectedId: 'mine',
                selectedTitle: DEFAULT_SCHEME_TITLE,
                selectedPayload: null,
                mySchemePayload: null,
                mySchemeTitle: DEFAULT_SCHEME_TITLE,
                mySchemeUpdatedAt: 0,
                originPlazaHash: '',
                updatedAt: 0,
            };
        }
        const selectedType = (['mine', 'curated', 'plaza'].includes(row.selected_type) ? row.selected_type : 'mine') as SelectedSchemeType;
        const selectedId = String(row.selected_id || 'mine');
        return {
            ownerId: String(row.owner_id),
            accountId: String(row.account_id),
            selectedType,
            selectedId,
            selectedTitle: selectedType === 'mine' && selectedId === 'mine'
                ? normalizeDefaultTitle(row.selected_title)
                : String(row.selected_title || DEFAULT_SCHEME_TITLE),
            selectedPayload: parseJson<LayoutPayload | null>(row.selected_payload_json, null),
            mySchemePayload: parseJson<LayoutPayload | null>(row.my_scheme_json, null),
            mySchemeTitle: normalizeDefaultTitle(row.my_scheme_title),
            mySchemeUpdatedAt: Number(row.my_scheme_updated_at || 0),
            originPlazaHash: String(row.origin_plaza_hash || ''),
            updatedAt: Number(row.updated_at || 0),
        };
    });
}

export function saveMySchemeAndSelect(
    ownerId: string,
    accountId: string,
    payload: LayoutPayload,
    title = DEFAULT_SCHEME_TITLE,
    originPlazaHash = '',
): StoredSchemeRecord {
    const cleanTitle = normalizeDefaultTitle(title);
    const now = Math.floor(Date.now() / 1000);
    const json = JSON.stringify(payload);
    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        inPanelTransaction(db, () => {
            db.run(
                `INSERT INTO decor_user_schemes (
                    owner_id, account_id, selected_type, selected_id, selected_title, selected_payload_json,
                    my_scheme_json, my_scheme_title, my_scheme_updated_at, origin_plaza_hash, updated_at
                ) VALUES (?, ?, 'mine', 'mine', ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(owner_id, account_id) DO UPDATE SET
                    selected_type = 'mine',
                    selected_id = 'mine',
                    selected_title = excluded.selected_title,
                    selected_payload_json = excluded.selected_payload_json,
                    my_scheme_json = excluded.my_scheme_json,
                    my_scheme_title = excluded.my_scheme_title,
                    my_scheme_updated_at = excluded.my_scheme_updated_at,
                    origin_plaza_hash = excluded.origin_plaza_hash,
                    updated_at = excluded.updated_at`,
                [ownerId, accountId, cleanTitle, json, json, cleanTitle, now, originPlazaHash, now],
            );
        });
    });
    return getUserSchemeRecord(ownerId, accountId);
}

export function selectUserScheme(
    ownerId: string,
    accountId: string,
    selectedType: SelectedSchemeType,
    selectedId: string,
    selectedTitle: string,
    selectedPayload: LayoutPayload | null,
    originPlazaHash = '',
): StoredSchemeRecord {
    const now = Math.floor(Date.now() / 1000);
    const prev = getUserSchemeRecord(ownerId, accountId);
    const effectivePayload = selectedType === 'mine' ? (selectedPayload || prev.mySchemePayload) : selectedPayload;
    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        db.run(
            `INSERT INTO decor_user_schemes (
                owner_id, account_id, selected_type, selected_id, selected_title, selected_payload_json,
                my_scheme_json, my_scheme_title, my_scheme_updated_at, origin_plaza_hash, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_id, account_id) DO UPDATE SET
                selected_type = excluded.selected_type,
                selected_id = excluded.selected_id,
                selected_title = excluded.selected_title,
                selected_payload_json = excluded.selected_payload_json,
                origin_plaza_hash = excluded.origin_plaza_hash,
                updated_at = excluded.updated_at`,
            [
                ownerId,
                accountId,
                selectedType,
                selectedId,
                selectedTitle,
                effectivePayload ? JSON.stringify(effectivePayload) : '',
                prev.mySchemePayload ? JSON.stringify(prev.mySchemePayload) : '',
                prev.mySchemeTitle,
                prev.mySchemeUpdatedAt,
                originPlazaHash,
                now,
            ],
        );
    });
    return getUserSchemeRecord(ownerId, accountId);
}

export function saveSubmissionToken(ownerId: string, layoutId: string, manageToken: string, title: string): void {
    const now = Math.floor(Date.now() / 1000);
    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        db.run(
            `INSERT INTO decor_hub_tokens (owner_id, layout_id, manage_token, title, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(owner_id, layout_id) DO UPDATE SET
                manage_token = excluded.manage_token,
                title = excluded.title,
                updated_at = excluded.updated_at`,
            [ownerId, layoutId, manageToken, title, now],
        );
    });
}

export function getSubmissionToken(ownerId: string, layoutId: string): string {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const row = db.get(
            'SELECT manage_token FROM decor_hub_tokens WHERE owner_id = ? AND layout_id = ?',
            [ownerId, layoutId],
        );
        return String(row?.manage_token || '');
    });
}

export function listSubmissionTokens(ownerId: string): StoredSubmissionToken[] {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const rows = db.all(
            'SELECT owner_id, layout_id, manage_token, title, updated_at FROM decor_hub_tokens WHERE owner_id = ? ORDER BY updated_at DESC',
            [ownerId],
        ) || [];
        return rows.map((r: any) => ({
            ownerId: String(r.owner_id),
            layoutId: String(r.layout_id),
            manageToken: String(r.manage_token),
            title: String(r.title || ''),
            updatedAt: Number(r.updated_at || 0),
        }));
    });
}

export function upsertCachedFavorite(ownerId: string, layoutId: string, summary: any): void {
    const now = Math.floor(Date.now() / 1000);
    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        db.run(
            `INSERT INTO decor_hub_favorites (owner_id, layout_id, summary_json, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(owner_id, layout_id) DO UPDATE SET summary_json = excluded.summary_json, updated_at = excluded.updated_at`,
            [ownerId, layoutId, JSON.stringify(summary), now],
        );
    });
}

export function removeCachedFavorite(ownerId: string, layoutId: string): void {
    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        db.run('DELETE FROM decor_hub_favorites WHERE owner_id = ? AND layout_id = ?', [ownerId, layoutId]);
    });
}

export function listCachedFavorites(ownerId: string): any[] {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const rows = db.all('SELECT summary_json FROM decor_hub_favorites WHERE owner_id = ? ORDER BY updated_at DESC', [ownerId]) || [];
        return rows.map((r: any) => parseJson<any>(r.summary_json, null)).filter(Boolean);
    });
}

export function getCachedWorkshopCatalog(): { items: any[]; total: number; updatedAt: number } | null {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const row = db.get('SELECT value FROM decor_hub_meta WHERE key = ?', ['workshop_catalog_v1']);
        if (!row?.value) return null;
        const parsed = parseJson<{ items?: any[]; total?: number; updatedAt?: number } | null>(row.value, null);
        if (!parsed || !Array.isArray(parsed.items)) return null;
        return {
            items: parsed.items,
            total: Number(parsed.total ?? parsed.items.length),
            updatedAt: Number(parsed.updatedAt || 0),
        };
    });
}

export function saveCachedWorkshopCatalog(items: any[], total: number): void {
    const payload = JSON.stringify({
        items: Array.isArray(items) ? items : [],
        total: Math.max(0, Number(total || 0)),
        updatedAt: Date.now(),
    });
    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        db.run(
            'INSERT OR REPLACE INTO decor_hub_meta (key, value) VALUES (?, ?)',
            ['workshop_catalog_v1', payload],
        );
    });
}

export function listPersonalSchemes(ownerId: string, accountId: string): StoredPersonalScheme[] {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const rows = db.all(
            `SELECT owner_id, account_id, scheme_id, title, note, payload_json, updated_at
             FROM decor_personal_schemes
             WHERE owner_id = ? AND account_id = ?
             ORDER BY updated_at DESC`,
            [ownerId, accountId],
        ) || [];
        return rows.map((r: any) => ({
            ownerId: String(r.owner_id),
            accountId: String(r.account_id),
            schemeId: String(r.scheme_id),
            title: String(r.title || DEFAULT_SCHEME_TITLE),
            note: String(r.note || ''),
            payload: parseJson<LayoutPayload>(r.payload_json, { width: 12, height: 12, items: [] }),
            updatedAt: Number(r.updated_at || 0),
        }));
    });
}

export function getPersonalSchemeById(ownerId: string, accountId: string, schemeId: string): StoredPersonalScheme | null {
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        const r = db.get(
            `SELECT owner_id, account_id, scheme_id, title, note, payload_json, updated_at
             FROM decor_personal_schemes
             WHERE owner_id = ? AND account_id = ? AND scheme_id = ?`,
            [ownerId, accountId, schemeId],
        );
        if (!r) return null;
        return {
            ownerId: String(r.owner_id),
            accountId: String(r.account_id),
            schemeId: String(r.scheme_id),
            title: String(r.title || DEFAULT_SCHEME_TITLE),
            note: String(r.note || ''),
            payload: parseJson<LayoutPayload>(r.payload_json, { width: 12, height: 12, items: [] }),
            updatedAt: Number(r.updated_at || 0),
        };
    });
}

export function upsertPersonalScheme(
    ownerId: string,
    accountId: string,
    input: { schemeId?: string; title: string; note?: string; payload: LayoutPayload },
): StoredPersonalScheme {
    const cleanTitle = String(input.title || '').trim().slice(0, 24);
    if (!cleanTitle) throw Object.assign(new Error('请填写方案名称'), { code: 'INVALID_TITLE' });
    const cleanNote = String(input.note || '').trim().slice(0, 60);
    const requestedId = String(input.schemeId || '').trim();
    const isValidCustomId = /^ps_[a-zA-Z0-9_-]{6,48}$/.test(requestedId);
    const schemeId = isValidCustomId ? requestedId : `ps_${crypto.randomBytes(8).toString('hex')}`;
    const now = Math.floor(Date.now() / 1000);
    const json = JSON.stringify(input.payload);

    withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        inPanelTransaction(db, () => {
            const exists = db.get(
                'SELECT 1 AS ok FROM decor_personal_schemes WHERE owner_id = ? AND account_id = ? AND scheme_id = ?',
                [ownerId, accountId, schemeId],
            );
            if (!exists) {
                const cntRow = db.get(
                    'SELECT COUNT(1) AS cnt FROM decor_personal_schemes WHERE owner_id = ? AND account_id = ?',
                    [ownerId, accountId],
                );
                if (Number(cntRow?.cnt || 0) >= MAX_PERSONAL_SCHEMES) {
                    throw Object.assign(new Error(`自建方案最多保存 ${MAX_PERSONAL_SCHEMES} 套，请先删除旧方案`), { code: 'LIMIT_REACHED' });
                }
            }
            db.run(
                `INSERT INTO decor_personal_schemes (owner_id, account_id, scheme_id, title, note, payload_json, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(owner_id, account_id, scheme_id) DO UPDATE SET
                    title = excluded.title,
                    note = excluded.note,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at`,
                [ownerId, accountId, schemeId, cleanTitle, cleanNote, json, now],
            );
            // 若当前正选中此方案，同步刷新选中快照
            const sel = db.get(
                'SELECT selected_type, selected_id FROM decor_user_schemes WHERE owner_id = ? AND account_id = ?',
                [ownerId, accountId],
            );
            if (sel && sel.selected_type === 'mine' && sel.selected_id === schemeId) {
                db.run(
                    `UPDATE decor_user_schemes
                     SET selected_title = ?, selected_payload_json = ?, updated_at = ?
                     WHERE owner_id = ? AND account_id = ?`,
                    [cleanTitle, json, now, ownerId, accountId],
                );
            }
        });
    });
    return getPersonalSchemeById(ownerId, accountId, schemeId)!;
}

export function deletePersonalScheme(ownerId: string, accountId: string, schemeId: string): boolean {
    const cleanId = String(schemeId || '').trim();
    if (!cleanId || cleanId === 'mine') return false;
    return withPanelDatabase(legacyFile(), (db: any) => {
        ensureDecorTables(db);
        return inPanelTransaction(db, () => {
            const exists = db.get(
                'SELECT 1 AS ok FROM decor_personal_schemes WHERE owner_id = ? AND account_id = ? AND scheme_id = ?',
                [ownerId, accountId, cleanId],
            );
            if (!exists) return false;
            db.run(
                'DELETE FROM decor_personal_schemes WHERE owner_id = ? AND account_id = ? AND scheme_id = ?',
                [ownerId, accountId, cleanId],
            );
            const sel = db.get(
                'SELECT selected_type, selected_id, my_scheme_title, my_scheme_json FROM decor_user_schemes WHERE owner_id = ? AND account_id = ?',
                [ownerId, accountId],
            );
            if (sel && sel.selected_type === 'mine' && sel.selected_id === cleanId) {
                db.run(
                    `UPDATE decor_user_schemes
                     SET selected_type = 'mine', selected_id = 'mine', selected_title = ?, selected_payload_json = ?, updated_at = ?
                     WHERE owner_id = ? AND account_id = ?`,
                    [normalizeDefaultTitle(sel.my_scheme_title), String(sel.my_scheme_json || ''), Math.floor(Date.now() / 1000), ownerId, accountId],
                );
            }
            return true;
        });
    });
}

module.exports = {
    DEFAULT_SCHEME_TITLE,
    getOrCreateInstanceId,
    getDecorActorId,
    getUserSchemeRecord,
    saveMySchemeAndSelect,
    selectUserScheme,
    listPersonalSchemes,
    getPersonalSchemeById,
    upsertPersonalScheme,
    deletePersonalScheme,
    saveSubmissionToken,
    getSubmissionToken,
    listSubmissionTokens,
    upsertCachedFavorite,
    removeCachedFavorite,
    listCachedFavorites,
    getCachedWorkshopCatalog,
    saveCachedWorkshopCatalog,
};
