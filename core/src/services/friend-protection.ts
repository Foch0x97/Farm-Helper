export {};

const fs = require('node:fs');
const store = require('../models/store');
const { ADMIN_OWNER_ID } = require('../models/panel-users');
const { getDataFile } = require('../config/runtime-paths');

export interface ProtectionCheckResult {
    protected: boolean;
    reason?: string;
}

let cachedProtection: { mtimeMs: number; cfg: any } | null = null;

function readLatestFriendProtection() {
    try {
        const file = typeof getDataFile === 'function' ? getDataFile('store.json') : '';
        if (file && fs.existsSync(file)) {
            const stat = fs.statSync(file);
            if (cachedProtection && cachedProtection.mtimeMs === stat.mtimeMs) {
                return cachedProtection.cfg;
            }
            const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
            const fp = (raw?.friendProtection && typeof raw.friendProtection === 'object') ? raw.friendProtection : {};
            const seen = new Set<number>();
            const protectedGids: number[] = [];
            for (const item of Array.isArray(fp.protectedGids) ? fp.protectedGids : []) {
                const n = Number.parseInt(String(item || '').trim(), 10);
                if (Number.isSafeInteger(n) && n > 0 && !seen.has(n)) {
                    seen.add(n);
                    protectedGids.push(n);
                }
            }
            const cfg = {
                protectedGids,
                exemptAdminAccounts: fp.exemptAdminAccounts !== false,
                exemptHarvestLinked: fp.exemptHarvestLinked !== false,
            };
            cachedProtection = { mtimeMs: stat.mtimeMs, cfg };
            return cfg;
        }
    } catch {}
    return store.getFriendProtection();
}

function accountStableGids(account: any): number[] {
    return ['gameGid', 'gid']
        .map(k => Number.parseInt(String(account?.[k] || '').trim(), 10))
        .filter(n => Number.isSafeInteger(n) && n > 0);
}

/**
 * 管理员全局受保护 GID 硬限制判定（自动巡查 + 手动操作共用）。
 * 仅拦截偷取与捣乱行为；绝不阻断浇水、除草、除虫、抚摸、清理等正面帮忙。
 */
export function isTargetGidProtectedForAccount(accountId: string, targetGid: unknown): ProtectionCheckResult {
    const gid = Number.parseInt(String(targetGid || '').trim(), 10);
    if (!Number.isSafeInteger(gid) || gid <= 0) return { protected: false };

    const cfg = readLatestFriendProtection();
    if (!cfg || !Array.isArray(cfg.protectedGids) || !cfg.protectedGids.includes(gid)) {
        return { protected: false };
    }

    const accounts: any[] = store.getAccounts?.().accounts || [];
    const currentAcc = accounts.find((a: any) => String(a.id) === String(accountId));
    const ownerId = currentAcc ? (String(currentAcc.ownerId || ADMIN_OWNER_ID).trim() || ADMIN_OWNER_ID) : '';

    // 1. 管理员名下账号豁免（账号缺失时默认保护，避免 fail-open）
    if (cfg.exemptAdminAccounts && currentAcc && ownerId === ADMIN_OWNER_ID) {
        return { protected: false };
    }

    // 2. 已关联大小号双向豁免
    if (cfg.exemptHarvestLinked && currentAcc && store.getHarvestLink) {
        const link = store.getHarvestLink(String(currentAcc.id));
        const linkedIds = new Set<string>([
            ...(link?.mainAccountId ? [String(link.mainAccountId)] : []),
            ...(Array.isArray(link?.altAccountIds) ? link.altAccountIds.map(String) : []),
        ]);
        if (linkedIds.size > 0) {
            for (const other of accounts) {
                if (!linkedIds.has(String(other.id))) continue;
                if (accountStableGids(other).includes(gid)) {
                    return { protected: false };
                }
            }
        }
    }

    return {
        protected: true,
        reason: '该好友已被管理员设为全局保护，无法执行偷取或捣乱操作',
    };
}

module.exports = { isTargetGidProtectedForAccount };
