import { timingSafeEqual } from 'node:crypto';
import { inPanelTransaction, insertAudit, withPanelDatabase } from './panel-database';

const { getDataFile } = require('../config/runtime-paths');

const ENTRY_SECTION = 'admin-entry';

const RESERVED_ENTRY_SLUGS = new Set([
    'login',
    'logout',
    'register',
    'ranch',
    'personal',
    'pets',
    'friends',
    'game-mall',
    'activity',
    'solar-calendar',
    'illustrated',
    'analytics',
    'farm',
    'task-center',
    'settings',
    'api',
    'assets',
    'game-config',
    'socket.io',
    'version.json',
    'favicon.ico',
    'icon.png',
    'ranch-assets',
    'activity-assets',
    'land-assets',
    'activity-center',
    'mystery-shop',
    'official-resources',
    'runtime-diagnostics',
    'security-audit',
]);

export interface AdminEntryConfig {
    enabled: boolean;
    path: string;
    envDisabled: boolean;
}

function panelDbTarget(): string {
    return getDataFile('panel-users.json');
}

export function normalizeAdminEntryPath(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
}

export function validateAdminEntryPath(raw: unknown): { ok: boolean; path?: string; error?: string } {
    const normalized = normalizeAdminEntryPath(raw);
    if (!normalized) {
        return { ok: false, error: '请填写管理员专属入口路径' };
    }
    if (!/^[a-z0-9][a-z0-9_-]{2,47}$/.test(normalized)) {
        return { ok: false, error: '入口路径须为 3–48 位字母、数字、下划线或连字符，且以字母或数字开头' };
    }
    if (RESERVED_ENTRY_SLUGS.has(normalized)) {
        return { ok: false, error: '该路径为系统保留路径，请换一个自定义路径' };
    }
    return { ok: true, path: normalized };
}

function readStoredEntry(): { enabled: boolean; path: string } {
    return withPanelDatabase(panelDbTarget(), db => {
        const row = db.get('SELECT metadata FROM panel_meta WHERE section = ?', [ENTRY_SECTION]);
        if (!row || typeof row.metadata !== 'string') {
            return { enabled: false, path: '' };
        }
        try {
            const parsed = JSON.parse(row.metadata);
            const path = normalizeAdminEntryPath(parsed?.path);
            const enabled = parsed?.enabled === true && !!path && !RESERVED_ENTRY_SLUGS.has(path);
            return { enabled, path };
        } catch {
            return { enabled: false, path: '' };
        }
    });
}

export function getAdminEntryConfig(): AdminEntryConfig {
    const stored = readStoredEntry();
    return {
        enabled: stored.enabled,
        path: stored.path,
        envDisabled: process.env.FARM_DISABLE_ADMIN_ENTRY === '1',
    };
}

export function isAdminEntryEnforced(): boolean {
    if (process.env.FARM_DISABLE_ADMIN_ENTRY === '1') return false;
    const stored = readStoredEntry();
    return stored.enabled && !!stored.path;
}

export function matchesAdminEntry(candidate: unknown): boolean {
    const stored = readStoredEntry();
    if (!stored.enabled || !stored.path) return false;
    const normalized = normalizeAdminEntryPath(candidate);
    if (!normalized || normalized.length !== stored.path.length) return false;
    return timingSafeEqual(Buffer.from(normalized, 'utf8'), Buffer.from(stored.path, 'utf8'));
}

export function saveAdminEntryConfig(
    input: { enabled?: unknown; path?: unknown },
    actor = 'admin',
): AdminEntryConfig {
    const enabled = input?.enabled === true;
    const current = readStoredEntry();
    let nextPath = current.path;

    if (input?.path !== undefined && String(input.path).trim() !== '') {
        const validated = validateAdminEntryPath(input.path);
        if (!validated.ok) {
            throw Object.assign(new Error(validated.error), { code: 'INVALID_ADMIN_ENTRY' });
        }
        nextPath = validated.path;
    } else if (enabled) {
        const validated = validateAdminEntryPath(nextPath);
        if (!validated.ok) {
            throw Object.assign(new Error(validated.error), { code: 'INVALID_ADMIN_ENTRY' });
        }
        nextPath = validated.path;
    } else if (input?.path !== undefined && String(input.path).trim() === '') {
        nextPath = '';
    }

    const payload = JSON.stringify({ enabled, path: nextPath });
    withPanelDatabase(panelDbTarget(), db => inPanelTransaction(db, () => {
        db.run(`INSERT INTO panel_meta (section, revision, metadata) VALUES (?, 1, ?)
            ON CONFLICT(section) DO UPDATE SET revision = panel_meta.revision + 1, metadata = excluded.metadata`,
        [ENTRY_SECTION, payload]);
        insertAudit(db, {
            actor,
            action: enabled ? '开启管理员专属入口' : '关闭管理员专属入口',
            at: Date.now(),
        });
    }));

    return {
        enabled,
        path: nextPath,
        envDisabled: process.env.FARM_DISABLE_ADMIN_ENTRY === '1',
    };
}
