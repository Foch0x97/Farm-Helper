/**
 * 好友基础资料持久化缓存 - 持久化好友昵称、备注与头像链接
 *
 * 用于解决刚启动或尚未打开农场好友页时，餐厅偷师、员工、好友互动与策略页面
 * 仅拿到 GID 数字而缺少昵称/头像的问题。
 */

const crypto = require('node:crypto');
const { getDataFile } = require('../../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('../json-db');
const { toNum, logWarn } = require('../../utils/utils');
const { createScheduler } = require('../scheduler');

const CACHE_VERSION: number = 1;
const FLUSH_DEBOUNCE_MS: number = 2000;
const MAX_ENTRIES: number = 2000;
const ENTRY_TTL_MS: number = 30 * 24 * 60 * 60 * 1000;

export interface FriendProfileEntry {
    name: string;
    remark: string;
    avatarUrl: string;
    updatedAt: number;
}

const profileScheduler: any = createScheduler('friend-profile-cache');

function normalizeGid(value: any): number {
    const num = Number(toNum(value));
    return Number.isFinite(num) && num > 0 ? Math.trunc(num) : 0;
}

function cleanText(value: any): string {
    return typeof value === 'string' ? value.trim() : '';
}

function isPlaceholderName(name: string, gid: number): boolean {
    const trimmed = name.trim();
    if (!trimmed) return true;
    if (gid > 0 && trimmed === String(gid)) return true;
    if (gid > 0 && trimmed === `好友 ${gid}`) return true;
    if (gid > 0 && trimmed === `GID:${gid}`) return true;
    return false;
}

let entries: Map<number, FriendProfileEntry> | null = null;
let loadedAccountKey: string = '';

function getAccountKey(): string {
    return String(process.env.FARM_ACCOUNT_ID || 'default');
}

function getCacheFile(): string {
    const token: string = crypto.createHash('sha256').update(getAccountKey(), 'utf8').digest('hex');
    return getDataFile(`friend-profile-${token}.json`);
}

function loadCache(): Map<number, FriendProfileEntry> {
    const currentKey = getAccountKey();
    if (entries && loadedAccountKey === currentKey) return entries;
    const loaded: Map<number, FriendProfileEntry> = new Map();
    const now = Date.now();
    try {
        const state: any = readJsonFile(getCacheFile(), () => ({}));
        if (Number(state?.version) === CACHE_VERSION && state?.entries && typeof state.entries === 'object') {
            for (const [key, value] of Object.entries(state.entries)) {
                const gid = normalizeGid(key);
                if (gid <= 0 || !value || typeof value !== 'object') continue;
                const updatedAt = toNum((value as any).updatedAt);
                if (updatedAt > 0 && now - updatedAt > ENTRY_TTL_MS) continue;
                const name = cleanText((value as any).name);
                const remark = cleanText((value as any).remark);
                const avatarUrl = cleanText((value as any).avatarUrl);
                if (!name && !remark && !avatarUrl) continue;
                loaded.set(gid, { name, remark, avatarUrl, updatedAt: updatedAt || now });
            }
        }
    } catch (e: any) {
        logWarn('好友', `读取好友资料缓存失败，按空缓存处理: ${e.message}`);
    }
    entries = loaded;
    loadedAccountKey = currentKey;
    return entries;
}

function trimIfNeeded(store: Map<number, FriendProfileEntry>): void {
    if (store.size <= MAX_ENTRIES) return;
    const sorted = [...store.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const removeCount = store.size - MAX_ENTRIES;
    for (let i = 0; i < removeCount; i++) {
        store.delete(sorted[i][0]);
    }
}

function flushCache(): void {
    const store = loadCache();
    trimIfNeeded(store);
    const payload: Record<string, FriendProfileEntry> = {};
    for (const [gid, entry] of store) payload[String(gid)] = entry;
    try {
        writeJsonFileAtomic(getCacheFile(), {
            version: CACHE_VERSION,
            entries: payload,
        });
    } catch (e: any) {
        logWarn('好友', `保存好友资料缓存失败: ${e.message}`);
    }
}

function scheduleFlush(): void {
    profileScheduler.setTimeoutTask('friend_profile_cache_flush', FLUSH_DEBOUNCE_MS, () => flushCache());
}

export function recordFriendProfiles(friends: any[]): number {
    if (!Array.isArray(friends) || !friends.length) return 0;
    const store = loadCache();
    const now = Date.now();
    let changed = 0;
    for (const row of friends) {
        if (!row || typeof row !== 'object') continue;
        const gid = normalizeGid(row.gid ?? row.host_gid ?? row.learner_gid);
        if (gid <= 0) continue;
        const rawName = cleanText(row.name ?? row.nick);
        const name = isPlaceholderName(rawName, gid) ? '' : rawName;
        const remark = cleanText(row.remark);
        const avatarUrl = cleanText(row.avatar_url ?? row.avatarUrl);
        if (!name && !remark && !avatarUrl) continue;
        const prev = store.get(gid);
        const nextName = name || prev?.name || '';
        const nextRemark = remark || prev?.remark || '';
        const nextAvatar = avatarUrl || prev?.avatarUrl || '';
        if (!prev || prev.name !== nextName || prev.remark !== nextRemark || prev.avatarUrl !== nextAvatar) {
            store.set(gid, {
                name: nextName,
                remark: nextRemark,
                avatarUrl: nextAvatar,
                updatedAt: now,
            });
            changed++;
        } else {
            prev.updatedAt = now;
        }
    }
    if (changed > 0) scheduleFlush();
    return changed;
}

export function getFriendProfile(friendGid: any): FriendProfileEntry | null {
    const gid = normalizeGid(friendGid);
    if (gid <= 0) return null;
    const entry = loadCache().get(gid);
    return entry ? { ...entry } : null;
}

export function getFriendDisplayName(friendGid: any, currentName?: any): string {
    const gid = normalizeGid(friendGid);
    const cur = cleanText(currentName);
    if (cur && !isPlaceholderName(cur, gid)) return cur;
    const cached = getFriendProfile(gid);
    if (cached) {
        if (cached.remark) return cached.remark;
        if (cached.name) return cached.name;
    }
    return cur;
}

export function getCachedFriendGids(): number[] {
    return [...loadCache().keys()];
}

export function flushFriendProfileCacheNow(): void {
    profileScheduler.clear('friend_profile_cache_flush');
    flushCache();
}

export function resetFriendProfileCacheMemory(): void {
    profileScheduler.clearAll();
    entries = null;
    loadedAccountKey = '';
}
