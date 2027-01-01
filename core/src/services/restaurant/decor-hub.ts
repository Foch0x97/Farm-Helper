export {};

const crypto = require('node:crypto');
const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const { getDecorHubUrl, getHubSigningSecret } = require('../../config/hub-release-secret');
const {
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
} = require('../../models/decor-hub');
const { getCuratedSchemes, getCuratedSchemeById } = require('./curated-schemes');
const {
    validateRoomPathing,
    validateLayoutText,
    isValidExpansionSize,
    estimateDecorScore,
} = require('./layout-engine');
import type { LayoutPayload } from './layout-engine';

const CLIENT_VERSION = '1.4.13';
const OWNER_CACHE_TTL_MS = 120_000;
const WORKSHOP_SWR_MS = 90_000;
const WORKSHOP_REFRESH_INTERVAL_MS = 300_000;
const DETAIL_CACHE_TTL_MS = 600_000;
const DNS_CACHE_TTL_MS = 60_000;
const GOOD_IP_TTL_MS = 600_000;
const AGENT_IDLE_TTL_MS = 40_000;

const ownerCloudCache = new Map<string, { expiresAt: number; favorites: any[]; submissions: any[]; hubError?: string }>();
const ownerCloudInFlight = new Map<string, Promise<void>>();
const layoutDetailCache = new Map<string, { expiresAt: number; item: any }>();
const dnsIpv4Cache = new Map<string, { expiresAt: number; ips: string[] }>();
const preferredIpCache = new Map<string, { ip: string; expiresAt: number }>();

let workshopCatalog: { items: any[]; total: number; fetchedAt: number } | null = null;
let workshopHydrated = false;
let workshopRefreshInFlight: Promise<{ items: any[]; total: number; fetchedAt: number } | null> | null = null;

const tlsAgentPool = new Map<string, { agent: any; idleTimer: ReturnType<typeof setTimeout> }>();

function getPooledAgent(isHttps: boolean, key: string): any {
    if (!isHttps) return false;
    const entry = tlsAgentPool.get(key);
    if (entry) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = setTimeout(() => destroyPooledAgent(key), AGENT_IDLE_TTL_MS);
        entry.idleTimer.unref?.();
        return entry.agent;
    }
    const agent = new https.Agent({
        keepAlive: true,
        keepAliveMsecs: 15_000,
        maxSockets: 4,
        maxFreeSockets: 2,
    });
    const idleTimer = setTimeout(() => destroyPooledAgent(key), AGENT_IDLE_TTL_MS);
    idleTimer.unref?.();
    tlsAgentPool.set(key, { agent, idleTimer });
    return agent;
}

function destroyPooledAgent(key: string): void {
    const entry = tlsAgentPool.get(key);
    if (!entry) return;
    clearTimeout(entry.idleTimer);
    tlsAgentPool.delete(key);
    try { entry.agent.destroy(); } catch {}
}

function ensureWorkshopHydrated(): { items: any[]; total: number; fetchedAt: number } | null {
    if (workshopCatalog) return workshopCatalog;
    if (workshopHydrated) return null;
    workshopHydrated = true;
    try {
        const persisted = getCachedWorkshopCatalog();
        if (persisted && Array.isArray(persisted.items)) {
            workshopCatalog = {
                items: persisted.items,
                total: Number(persisted.total ?? persisted.items.length),
                // Keep fetchedAt=0 when older than SWR so background refresh kicks in promptly without blocking
                fetchedAt: Number(persisted.updatedAt || 0),
            };
        }
    } catch {}
    return workshopCatalog;
}

function clearOwnerCloudCache(ownerId: string): void {
    ownerCloudCache.delete(ownerId);
}

function patchWorkshopCatalogItem(layoutId: string, patch: (item: any) => any | null): void {
    const cat = ensureWorkshopHydrated();
    if (!cat) return;
    let changed = false;
    const next: any[] = [];
    for (const item of cat.items) {
        if (String(item.id) === String(layoutId)) {
            changed = true;
            const updated = patch(item);
            if (updated) next.push(updated);
        } else {
            next.push(item);
        }
    }
    if (!changed) return;
    const prevLen = cat.items.length;
    cat.items = next;
    cat.total = Math.max(next.length, cat.total + (next.length < prevLen ? -1 : 0));
    try { saveCachedWorkshopCatalog(cat.items, cat.total); } catch {}
}

async function resolveIpv4Candidates(hostname: string): Promise<string[]> {
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname === 'localhost') {
        return [hostname];
    }
    const cached = dnsIpv4Cache.get(hostname);
    if (cached && cached.expiresAt > Date.now() && cached.ips.length > 0) {
        return cached.ips;
    }
    try {
        const ips = await dns.promises.resolve4(hostname);
        if (Array.isArray(ips) && ips.length > 0) {
            dnsIpv4Cache.set(hostname, { expiresAt: Date.now() + DNS_CACHE_TTL_MS, ips });
            return ips;
        }
    } catch {}
    return [hostname];
}

function sendHubHttpRequest(
    urlStr: string,
    method: string,
    headers: Record<string, string>,
    rawBody: string,
    timeoutMs: number,
    targetHostIp?: string,
): Promise<{ status: number; text: string; ip: string }> {
    return new Promise((resolve, reject) => {
        const parsed = new URL(urlStr);
        const isHttps = parsed.protocol === 'https:';
        const transport = isHttps ? https : http;
        const bodyBuf = rawBody ? Buffer.from(rawBody, 'utf8') : null;
        const usedIp = targetHostIp || parsed.hostname;
        const reqHeaders: Record<string, string | number> = {
            ...headers,
            Host: parsed.host,
            'Accept-Encoding': 'gzip',
        };
        if (bodyBuf) reqHeaders['content-length'] = bodyBuf.byteLength;
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (err: Error | null, value?: { status: number; text: string; ip: string }) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (err) reject(err);
            else resolve(value!);
        };
        const req = transport.request(
            {
                protocol: parsed.protocol,
                hostname: usedIp,
                port: parsed.port || (isHttps ? 443 : 80),
                path: `${parsed.pathname}${parsed.search}`,
                method,
                headers: reqHeaders,
                agent: getPooledAgent(isHttps, usedIp),
                family: 4,
                ...(isHttps ? { servername: parsed.hostname } : {}),
            },
            (res: any) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('error', (e: Error) => finish(e));
                res.on('end', () => {
                    try {
                        const raw = Buffer.concat(chunks);
                        const enc = String(res.headers?.['content-encoding'] || '').toLowerCase();
                        const plain = enc.includes('gzip') ? zlib.gunzipSync(raw) : raw;
                        finish(null, {
                            status: Number(res.statusCode || 0),
                            text: plain.toString('utf8'),
                            ip: usedIp,
                        });
                    } catch (e: any) {
                        finish(e instanceof Error ? e : new Error(String(e)));
                    }
                });
            },
        );
        // Hard wall-clock deadline (unlike req.setTimeout which only fires on inactivity)
        timer = setTimeout(() => {
            destroyPooledAgent(usedIp);
            req.destroy(new Error(`请求超时 (${timeoutMs}ms)`));
            finish(new Error(`请求超时 (${timeoutMs}ms)`));
        }, timeoutMs);
        req.on('error', (e: Error) => {
            destroyPooledAgent(usedIp);
            finish(e);
        });
        if (bodyBuf) req.write(bodyBuf);
        req.end();
    });
}

function sha256Hex(input: string): string {
    return crypto.createHash('sha256').update(input).digest('hex');
}

function hmacSha256Hex(secret: string, message: string): string {
    return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

async function signedHubRequest(
    ownerId: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    pathWithQuery: string,
    options: { body?: unknown; manageToken?: string; timeoutMs?: number; maxAttempts?: number } = {},
): Promise<{ ok: boolean; status: number; data: any; unsigned?: boolean }> {
    const secret = getHubSigningSecret();
    if (!secret) {
        return {
            ok: false,
            status: 503,
            unsigned: true,
            data: {
                ok: false,
                code: 'HUB_UNSIGNED_BUILD',
                error: '当前为未签名开发构建，仅可浏览并使用本地精选方案；正式发布版可完整访问创意工坊',
            },
        };
    }

    const baseUrl = getDecorHubUrl();
    const parsedBase = new URL(baseUrl);
    const ips = await resolveIpv4Candidates(parsedBase.hostname);
    const actorId = getDecorActorId(ownerId);
    const instanceId = getOrCreateInstanceId();
    const rawBody = options.body === undefined || method === 'GET' || method === 'DELETE'
        ? ''
        : JSON.stringify(options.body);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(10).toString('hex');
    const canonical = [
        method,
        pathWithQuery,
        CLIENT_VERSION,
        actorId,
        instanceId,
        timestamp,
        nonce,
        sha256Hex(rawBody),
    ].join('\n');
    const signature = hmacSha256Hex(secret, canonical);
    const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-fh-version': CLIENT_VERSION,
        'x-fh-actor': actorId,
        'x-fh-instance': instanceId,
        'x-fh-timestamp': timestamp,
        'x-fh-nonce': nonce,
        'x-fh-signature': signature,
    };
    if (options.manageToken) headers['x-fh-manage-token'] = options.manageToken;

    const timeoutMs = Number(options.timeoutMs) > 0
        ? Number(options.timeoutMs)
        : (method === 'GET' ? 9000 : 12000);
    const fullUrl = `${baseUrl}${pathWithQuery}`;
    const preferred = preferredIpCache.get(parsedBase.hostname);
    const goodIp = preferred && preferred.expiresAt > Date.now() && ips.includes(preferred.ip) ? preferred.ip : '';

    // Fast path for GET when we have a known healthy IP (falls back to racing all IPs on error)
    if (method === 'GET' && goodIp) {
        try {
            const res = await sendHubHttpRequest(fullUrl, method, headers, rawBody, timeoutMs, goodIp);
            preferredIpCache.set(parsedBase.hostname, { ip: res.ip, expiresAt: Date.now() + GOOD_IP_TTL_MS });
            let data: any = {};
            try { data = JSON.parse(res.text); } catch { data = { ok: false, error: '云端返回格式异常' }; }
            const httpOk = res.status >= 200 && res.status < 300;
            return { ok: httpOk && data?.ok !== false, status: res.status, data };
        } catch {
            preferredIpCache.delete(parsedBase.hostname);
        }
    }

    // Race all resolved IPv4 addresses in parallel on GET so a blackholed Cloudflare IP never stalls us
    if (method === 'GET' && ips.length > 1) {
        try {
            const res = await Promise.any(
                ips.map(ip => sendHubHttpRequest(fullUrl, method, headers, rawBody, timeoutMs, ip)),
            );
            preferredIpCache.set(parsedBase.hostname, { ip: res.ip, expiresAt: Date.now() + GOOD_IP_TTL_MS });
            let data: any = {};
            try { data = JSON.parse(res.text); } catch { data = { ok: false, error: '云端返回格式异常' }; }
            const httpOk = res.status >= 200 && res.status < 300;
            return { ok: httpOk && data?.ok !== false, status: res.status, data };
        } catch (aggErr: any) {
            const firstMsg = aggErr?.errors?.[0]?.message || aggErr?.message || '网络超时';
            return {
                ok: false,
                status: 502,
                data: { ok: false, code: 'HUB_UNREACHABLE', error: `连接创意工坊失败：${firstMsg}` },
            };
        }
    }

    const orderedIps = goodIp ? [goodIp, ...ips.filter(ip => ip !== goodIp)] : ips;
    const maxAttempts = Number(options.maxAttempts) > 0
        ? Number(options.maxAttempts)
        : (method === 'GET' ? Math.max(1, Math.min(orderedIps.length, 2)) : 1);
    let lastError: any = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            const targetIp = orderedIps[attempt % orderedIps.length];
            const res = await sendHubHttpRequest(fullUrl, method, headers, rawBody, timeoutMs, targetIp);
            preferredIpCache.set(parsedBase.hostname, { ip: res.ip, expiresAt: Date.now() + GOOD_IP_TTL_MS });
            let data: any = {};
            try { data = JSON.parse(res.text); } catch { data = { ok: false, error: '云端返回格式异常' }; }
            const httpOk = res.status >= 200 && res.status < 300;
            return { ok: httpOk && data?.ok !== false, status: res.status, data };
        } catch (err) {
            lastError = err;
            preferredIpCache.delete(parsedBase.hostname);
            if (attempt + 1 < maxAttempts) await new Promise(r => setTimeout(r, 200));
        }
    }
    return {
        ok: false,
        status: 502,
        data: { ok: false, code: 'HUB_UNREACHABLE', error: `连接创意工坊失败：${lastError?.message || '网络超时'}` },
    };
}

async function refreshWorkshopCatalogAsync(actorOwnerId = 'admin', force = false): Promise<{ items: any[]; total: number; fetchedAt: number } | null> {
    if (!getHubSigningSecret()) return null;
    if (!force && workshopCatalog && Date.now() - workshopCatalog.fetchedAt <= WORKSHOP_SWR_MS) {
        return workshopCatalog;
    }
    if (workshopRefreshInFlight) {
        return workshopRefreshInFlight;
    }
    const task = (async () => {
        try {
            const firstRes = await signedHubRequest(actorOwnerId, 'GET', '/v1/layouts?sort=hot&page=1&pageSize=100', { timeoutMs: 9000, maxAttempts: 1 });
            if (!firstRes.ok || !Array.isArray(firstRes.data?.items)) {
                return null;
            }
            const items: any[] = [...firstRes.data.items];
            const total = Math.max(items.length, Number(firstRes.data.total || items.length));
            const maxPages = Math.min(3, Math.ceil(total / 100));
            for (let page = 2; page <= maxPages; page++) {
                const nextRes = await signedHubRequest(actorOwnerId, 'GET', `/v1/layouts?sort=hot&page=${page}&pageSize=100`, { timeoutMs: 9000, maxAttempts: 1 });
                if (nextRes.ok && Array.isArray(nextRes.data?.items)) {
                    items.push(...nextRes.data.items);
                } else {
                    break;
                }
            }
            const snapshot = { items, total, fetchedAt: Date.now() };
            workshopCatalog = snapshot;
            workshopHydrated = true;
            try { saveCachedWorkshopCatalog(items, total); } catch {}
            return snapshot;
        } catch {
            return null;
        } finally {
            workshopRefreshInFlight = null;
        }
    })();
    workshopRefreshInFlight = task;
    return task;
}

function scheduleStartupWarmup(): () => void {
    if (!getHubSigningSecret()) return () => {};
    ensureWorkshopHydrated();
    const initialTimer = setTimeout(() => {
        void refreshWorkshopCatalogAsync('admin', true);
    }, 1500);
    initialTimer.unref?.();
    const intervalTimer = setInterval(() => {
        void refreshWorkshopCatalogAsync('admin', true);
    }, WORKSHOP_REFRESH_INTERVAL_MS);
    intervalTimer.unref?.();
    return () => {
        clearTimeout(initialTimer);
        clearInterval(intervalTimer);
        for (const key of [...tlsAgentPool.keys()]) {
            destroyPooledAgent(key);
        }
    };
}

function warmDefaultPlazaAsync(ownerId: string): void {
    const cat = ensureWorkshopHydrated();
    if (!cat || Date.now() - cat.fetchedAt > WORKSHOP_SWR_MS) {
        void refreshWorkshopCatalogAsync(ownerId, false);
    }
}

function filterSortPaginateWorkshop(
    ownerId: string,
    rawItems: any[],
    query: Record<string, string>,
): { ok: true; items: any[]; total: number; page: number; pageSize: number } {
    const q = String(query.q || '').trim().toLowerCase();
    const sort = String(query.sort || 'hot').trim();
    const size = String(query.size || '').trim();
    const tag = String(query.tag || '').trim();
    const style = String(query.style || '').trim();
    const author = String(query.author || '').trim().toLowerCase();
    const maxWidth = Number(query.maxWidth || 0);
    const maxHeight = Number(query.maxHeight || 0);
    const page = Math.max(1, Number(query.page || 1) || 1);
    const pageSize = Math.max(1, Math.min(48, Number(query.pageSize || 12) || 12));

    const favSource = ownerCloudCache.get(ownerId)?.favorites ?? listCachedFavorites(ownerId);
    const favSet = new Set<string>((favSource || []).map((f: any) => String(f?.id || '')).filter(Boolean));
    const mySet = new Set<string>(listSubmissionTokens(ownerId).map((t: any) => String(t?.layoutId || '')).filter(Boolean));

    const filtered = rawItems.filter((item) => {
        if (size) {
            const [wStr, hStr] = size.split('x');
            if (Number(item.width) !== Number(wStr) || Number(item.height) !== Number(hStr)) return false;
        }
        if (maxWidth > 0 && Number(item.width) > maxWidth) return false;
        if (maxHeight > 0 && Number(item.height) > maxHeight) return false;
        if (style && String(item.styleCategory || '') !== style) return false;
        if (tag && !(Array.isArray(item.tags) && item.tags.includes(tag))) return false;
        if (author && !String(item.authorName || '').toLowerCase().includes(author)) return false;
        if (q) {
            const hay = [
                String(item.title || ''),
                String(item.summary || ''),
                String(item.authorName || ''),
                ...(Array.isArray(item.tags) ? item.tags.map(String) : []),
            ].join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const sorted = [...filtered].sort((a, b) => {
        if (sort === 'favorites') {
            return (Number(b.favoriteCount || 0) - Number(a.favoriteCount || 0)) || (Number(b.decorScore || 0) - Number(a.decorScore || 0));
        }
        if (sort === 'usages') {
            return (Number(b.usageCount || 0) - Number(a.usageCount || 0)) || (Number(b.favoriteCount || 0) - Number(a.favoriteCount || 0));
        }
        if (sort === 'score') {
            return (Number(b.decorScore || 0) - Number(a.decorScore || 0)) || (Number(b.favoriteCount || 0) - Number(a.favoriteCount || 0));
        }
        if (sort === 'speed') {
            const sa = Number(a.avgWaiterSteps || 9999);
            const sb = Number(b.avgWaiterSteps || 9999);
            return (sa - sb) || (Number(b.decorScore || 0) - Number(a.decorScore || 0));
        }
        if (sort === 'latest') {
            return (Number(b.createdAt || 0) - Number(a.createdAt || 0)) || (Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
        }
        const hotA = Number(a.favoriteCount || 0) * 3 + Number(a.usageCount || 0) + Number(a.decorScore || 0) / 1000;
        const hotB = Number(b.favoriteCount || 0) * 3 + Number(b.usageCount || 0) + Number(b.decorScore || 0) / 1000;
        return hotB - hotA;
    });

    const total = sorted.length;
    const start = (page - 1) * pageSize;
    const pageItems = sorted.slice(start, start + pageSize).map(item => ({
        ...item,
        favorited: favSet.has(String(item.id)),
        isMine: mySet.has(String(item.id)),
    }));
    return { ok: true, items: pageItems, total, page, pageSize };
}

function refreshOwnerCloudAsync(ownerId: string): void {
    if (ownerCloudInFlight.has(ownerId)) return;
    const task = (async () => {
        try {
            const [favRes, subRes] = await Promise.all([
                signedHubRequest(ownerId, 'GET', '/v1/my/favorites', { timeoutMs: 6000, maxAttempts: 1 }),
                signedHubRequest(ownerId, 'GET', '/v1/my/submissions', { timeoutMs: 6000, maxAttempts: 1 }),
            ]);
            const prev = ownerCloudCache.get(ownerId);
            const favorites = favRes.ok && Array.isArray(favRes.data?.items)
                ? favRes.data.items
                : (prev?.favorites ?? listCachedFavorites(ownerId));
            const submissions = subRes.ok && Array.isArray(subRes.data?.items)
                ? subRes.data.items
                : (prev?.submissions ?? []);
            const hubError = !favRes.ok && favRes.data?.error ? String(favRes.data.error) : '';
            if (favRes.ok || subRes.ok) {
                ownerCloudCache.set(ownerId, {
                    expiresAt: Date.now() + OWNER_CACHE_TTL_MS,
                    favorites,
                    submissions,
                    hubError,
                });
            }
        } catch {
            // Keep existing cache untouched on background refresh error
        } finally {
            ownerCloudInFlight.delete(ownerId);
        }
    })();
    ownerCloudInFlight.set(ownerId, task);
}

export async function getDecorHubState(ownerId: string, accountId: string, force = false) {
    const record = getUserSchemeRecord(ownerId, accountId);
    const curated = getCuratedSchemes();
    const personal = listPersonalSchemes(ownerId, accountId);
    const hubAvailable = Boolean(getHubSigningSecret());

    const cached = ownerCloudCache.get(ownerId);
    const favorites: any[] = cached?.favorites ?? listCachedFavorites(ownerId);
    const submissions: any[] = cached?.submissions ?? [];
    const hubError = cached?.hubError || '';
    let cloudSyncing = false;

    if (hubAvailable && (force || !cached || cached.expiresAt <= Date.now())) {
        refreshOwnerCloudAsync(ownerId);
        warmDefaultPlazaAsync(ownerId);
        cloudSyncing = true;
    } else if (hubAvailable) {
        warmDefaultPlazaAsync(ownerId);
    }

    return {
        hubAvailable,
        hubError,
        cloudSyncing,
        selected: {
            type: record.selectedType,
            id: record.selectedId,
            title: record.selectedTitle,
            originPlazaHash: record.originPlazaHash,
            updatedAt: record.updatedAt,
            hasPayload: Boolean(record.selectedPayload?.items?.length),
            width: record.selectedPayload?.width || 0,
            height: record.selectedPayload?.height || 0,
        },
        myScheme: record.mySchemePayload ? {
            id: 'mine',
            title: record.mySchemeTitle || DEFAULT_SCHEME_TITLE,
            width: record.mySchemePayload.width,
            height: record.mySchemePayload.height,
            tableCount: record.mySchemePayload.items.filter(i => i.itemId === 18010001).length,
            stoveCount: record.mySchemePayload.items.filter(i => i.itemId === 18020001).length,
            decorScore: estimateDecorScore(record.mySchemePayload.items),
            updatedAt: record.mySchemeUpdatedAt,
            payload: record.mySchemePayload,
            originPlazaHash: record.originPlazaHash,
        } : null,
        personalSchemes: personal.map((p: any) => ({
            id: p.schemeId,
            title: p.title,
            note: p.note,
            width: p.payload.width,
            height: p.payload.height,
            tableCount: p.payload.items.filter((i: any) => i.itemId === 18010001).length,
            stoveCount: p.payload.items.filter((i: any) => i.itemId === 18020001).length,
            decorScore: estimateDecorScore(p.payload.items),
            updatedAt: p.updatedAt,
            payload: p.payload,
        })),
        curated: curated.map((s: any) => ({
            id: s.id,
            title: s.title,
            summary: s.summary,
            stageLabel: s.stageLabel,
            styleCategory: s.styleCategory,
            tags: s.tags,
            width: s.width,
            height: s.height,
            minExpansionCount: s.minExpansionCount,
            tableCount: s.tableCount,
            stoveCount: s.stoveCount,
            decorScore: s.decorScore,
            avgWaiterSteps: s.avgWaiterSteps,
            items: s.items,
        })),
        favorites,
        submissions,
    };
}

export async function browsePlaza(ownerId: string, query: Record<string, string>) {
    const force = query.force === '1' || query.force === 'true';
    const cat = ensureWorkshopHydrated();

    if (!force && cat) {
        const result = filterSortPaginateWorkshop(ownerId, cat.items, query);
        const isStale = Date.now() - cat.fetchedAt > WORKSHOP_SWR_MS;
        if (isStale) {
            void refreshWorkshopCatalogAsync(ownerId, false);
        }
        return {
            ...result,
            cached: true,
            syncing: isStale || Boolean(workshopRefreshInFlight),
        };
    }

    const refreshed = await refreshWorkshopCatalogAsync(ownerId, force);
    if (refreshed) {
        return {
            ...filterSortPaginateWorkshop(ownerId, refreshed.items, query),
            cached: false,
            syncing: false,
        };
    }
    if (cat) {
        return {
            ...filterSortPaginateWorkshop(ownerId, cat.items, query),
            stale: true,
            cached: true,
            syncing: false,
        };
    }
    if (!getHubSigningSecret()) {
        throw Object.assign(new Error('当前为未签名开发构建，仅可浏览并使用本地精选方案；正式发布版可完整访问创意工坊'), { code: 'HUB_UNSIGNED_BUILD' });
    }
    throw Object.assign(new Error('连接创意工坊失败，请稍后重试'), { code: 'HUB_UNREACHABLE' });
}

export async function getPlazaItemDetail(ownerId: string, layoutId: string) {
    const safeId = encodeURIComponent(String(layoutId || '').trim());
    const cacheKey = String(layoutId || '').trim();
    const cached = layoutDetailCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.item;
    }
    const res = await signedHubRequest(ownerId, 'GET', `/v1/layouts/${safeId}`);
    if (!res.ok) throw Object.assign(new Error(res.data?.error || '获取方案详情失败'), { code: res.data?.code || 'HUB_ERROR' });
    const item = res.data?.item || null;
    if (item) {
        layoutDetailCache.set(cacheKey, { expiresAt: Date.now() + DETAIL_CACHE_TTL_MS, item });
    }
    return item;
}

export async function togglePlazaFavorite(ownerId: string, layoutId: string, summarySnapshot?: any) {
    const safeId = encodeURIComponent(String(layoutId || '').trim());
    const res = await signedHubRequest(ownerId, 'POST', `/v1/layouts/${safeId}/favorite`);
    if (!res.ok) throw Object.assign(new Error(res.data?.error || '收藏操作失败'), { code: res.data?.code || 'HUB_ERROR' });
    if (res.data?.favorited && summarySnapshot) {
        upsertCachedFavorite(ownerId, layoutId, { ...summarySnapshot, favorited: true, favoriteCount: res.data.favoriteCount });
    } else if (!res.data?.favorited) {
        removeCachedFavorite(ownerId, layoutId);
    }
    patchWorkshopCatalogItem(layoutId, item => ({
        ...item,
        favoriteCount: Number(res.data?.favoriteCount ?? item.favoriteCount ?? 0),
    }));
    clearOwnerCloudCache(ownerId);
    return res.data;
}

export async function usePlazaScheme(ownerId: string, accountId: string, layoutId: string) {
    const detail = await getPlazaItemDetail(ownerId, layoutId);
    if (!detail || !detail.payload) {
        throw Object.assign(new Error('未获取到有效的方案布局数据'), { code: 'HUB_ERROR' });
    }
    const safeId = encodeURIComponent(String(layoutId || '').trim());
    await signedHubRequest(ownerId, 'POST', `/v1/layouts/${safeId}/use`).catch(() => null);
    const saved = selectUserScheme(
        ownerId,
        accountId,
        'plaza',
        String(detail.id),
        String(detail.title || '工坊方案'),
        detail.payload,
        String(detail.originHash || ''),
    );
    patchWorkshopCatalogItem(layoutId, item => ({
        ...item,
        usageCount: Number(item.usageCount || 0) + 1,
    }));
    return { selected: saved, item: detail };
}

export async function reportPlazaScheme(ownerId: string, layoutId: string, reason: string) {
    const safeId = encodeURIComponent(String(layoutId || '').trim());
    const res = await signedHubRequest(ownerId, 'POST', `/v1/layouts/${safeId}/report`, { body: { reason } });
    if (!res.ok) throw Object.assign(new Error(res.data?.error || '举报提交失败'), { code: res.data?.code || 'HUB_ERROR' });
    if (res.data?.autoHidden) {
        patchWorkshopCatalogItem(layoutId, () => null);
        layoutDetailCache.delete(String(layoutId || '').trim());
    }
    void refreshWorkshopCatalogAsync(ownerId, true);
    return res.data;
}

export function selectLocalScheme(ownerId: string, accountId: string, type: 'mine' | 'curated', id: string) {
    if (type === 'curated') {
        const scheme = getCuratedSchemeById(id);
        if (!scheme) throw Object.assign(new Error('未找到对应的精选方案'), { code: 'NOT_FOUND' });
        return selectUserScheme(ownerId, accountId, 'curated', scheme.id, scheme.title, {
            width: scheme.width,
            height: scheme.height,
            items: scheme.items,
            covers: [],
        });
    }
    if (id && id !== 'mine') {
        const custom = getPersonalSchemeById(ownerId, accountId, id);
        if (!custom) throw Object.assign(new Error('未找到对应的自建方案'), { code: 'NOT_FOUND' });
        return selectUserScheme(ownerId, accountId, 'mine', custom.schemeId, custom.title, custom.payload, '');
    }
    const rec = getUserSchemeRecord(ownerId, accountId);
    return selectUserScheme(ownerId, accountId, 'mine', 'mine', rec.mySchemeTitle || DEFAULT_SCHEME_TITLE, rec.mySchemePayload, rec.originPlazaHash);
}

function sanitizePayload(payload: LayoutPayload): LayoutPayload {
    if (!payload || !Array.isArray(payload.items)) {
        throw Object.assign(new Error('布局数据无效'), { code: 'INVALID_PAYLOAD' });
    }
    return {
        width: Math.max(12, Math.min(22, Math.round(Number(payload.width) || 12))),
        height: Math.max(12, Math.min(22, Math.round(Number(payload.height) || 12))),
        items: payload.items.map(i => ({
            itemId: Math.round(Number(i.itemId) || 0),
            zoneId: Math.round(Number(i.zoneId) || 102),
            x: Math.round(Number(i.x) || 0),
            y: Math.round(Number(i.y) || 0),
            direction: Math.max(1, Math.min(4, Math.round(Number(i.direction) || 1))),
            ...(i.skinId ? { skinId: Math.round(Number(i.skinId)) } : {}),
        })).filter(i => i.itemId > 0),
        covers: Array.isArray(payload.covers) ? payload.covers.slice(0, 64) : [],
    };
}

export function savePersonalScheme(
    ownerId: string,
    accountId: string,
    payload: LayoutPayload,
    title = DEFAULT_SCHEME_TITLE,
    originPlazaHash = '',
) {
    const cleanPayload = sanitizePayload(payload);
    return saveMySchemeAndSelect(ownerId, accountId, cleanPayload, String(title || DEFAULT_SCHEME_TITLE).trim().slice(0, 24), originPlazaHash);
}

export function saveCustomPersonalScheme(
    ownerId: string,
    accountId: string,
    input: { schemeId?: string; title: string; note?: string; payload?: LayoutPayload },
) {
    const cleanTitle = String(input?.title || '').trim().slice(0, 24);
    if (!cleanTitle) throw Object.assign(new Error('请填写方案名称（1–24 字）'), { code: 'INVALID_TITLE' });
    const cleanNote = String(input?.note || '').trim().slice(0, 60);
    let payload: LayoutPayload | null = input?.payload ? sanitizePayload(input.payload) : null;
    if (!payload && input?.schemeId) {
        const existing = getPersonalSchemeById(ownerId, accountId, input.schemeId);
        if (existing) payload = existing.payload;
    }
    if (!payload) {
        const rec = getUserSchemeRecord(ownerId, accountId);
        payload = rec.mySchemePayload || { width: 12, height: 12, items: [], covers: [] };
    }
    const saved = upsertPersonalScheme(ownerId, accountId, {
        schemeId: input?.schemeId,
        title: cleanTitle,
        note: cleanNote,
        payload,
    });
    return {
        id: saved.schemeId,
        title: saved.title,
        note: saved.note,
        width: saved.payload.width,
        height: saved.payload.height,
        tableCount: saved.payload.items.filter(i => i.itemId === 18010001).length,
        stoveCount: saved.payload.items.filter(i => i.itemId === 18020001).length,
        decorScore: estimateDecorScore(saved.payload.items),
        updatedAt: saved.updatedAt,
        payload: saved.payload,
    };
}

export function removeCustomPersonalScheme(ownerId: string, accountId: string, schemeId: string) {
    const ok = deletePersonalScheme(ownerId, accountId, schemeId);
    if (!ok) throw Object.assign(new Error('未找到对应的自建方案'), { code: 'NOT_FOUND' });
    return { deleted: true, id: schemeId };
}

export async function publishToPlaza(
    ownerId: string,
    accountId: string,
    input: {
        title: string;
        summary?: string;
        authorName: string;
        styleCategory?: string;
        tags?: string[];
        sourceSchemeId?: string;
        payload?: LayoutPayload;
    },
) {
    const titleErr = validateLayoutText(input.title, '方案名称', 2, 24);
    if (titleErr) throw Object.assign(new Error(titleErr), { code: 'TEXT_REJECTED' });
    const authorErr = validateLayoutText(input.authorName, '作者署名', 1, 16);
    if (authorErr) throw Object.assign(new Error(authorErr), { code: 'TEXT_REJECTED' });
    if (input.summary) {
        const sumErr = validateLayoutText(input.summary, '方案简介', 1, 120);
        if (sumErr) throw Object.assign(new Error(sumErr), { code: 'TEXT_REJECTED' });
    }

    const record = getUserSchemeRecord(ownerId, accountId);
    let payload: LayoutPayload | null = input.payload || null;
    if (!payload && input.sourceSchemeId && input.sourceSchemeId !== 'mine') {
        const custom = getPersonalSchemeById(ownerId, accountId, input.sourceSchemeId);
        if (custom) payload = custom.payload;
    }
    if (!payload) payload = record.mySchemePayload;
    if (!payload) throw Object.assign(new Error('请先在房间编辑器中保存你的布局后再分享'), { code: 'MISSING_LAYOUT' });
    if (!isValidExpansionSize(payload.width, payload.height)) {
        throw Object.assign(new Error('当前房间尺寸须在 12×12 至 22×22 之间且宽高差不超过 1'), { code: 'INVALID_SIZE' });
    }

    // 上传前本地先跑双规则 BFS 预检
    const pathRes = validateRoomPathing(payload.width, payload.height, payload.items);
    if (!pathRes.ok) {
        const msg = pathRes.doorBlocked
            ? '门口入口被阻挡，请调整后再分享'
            : pathRes.pickupBlocked
                ? '出餐台取餐点被阻挡，请调整后再分享'
                : `存在 ${pathRes.unreachableTables.length} 张不可达桌椅（红 ! 警告），请先修正动线`;
        throw Object.assign(new Error(msg), { code: 'VALIDATION_FAILED' });
    }

    const sourceOriginHash = input.payload ? '' : record.originPlazaHash;
    const res = await signedHubRequest(ownerId, 'POST', '/v1/layouts', {
        body: {
            title: input.title.trim(),
            summary: String(input.summary || '').trim(),
            authorName: input.authorName.trim(),
            styleCategory: input.styleCategory || 'efficiency',
            tags: Array.isArray(input.tags) ? input.tags.slice(0, 4) : [],
            sourceOriginHash,
            payload,
        },
    });
    if (!res.ok) throw Object.assign(new Error(res.data?.error || '发布失败'), { code: res.data?.code || 'HUB_ERROR' });
    if (res.data?.id && res.data?.manageToken) {
        saveSubmissionToken(ownerId, String(res.data.id), String(res.data.manageToken), input.title.trim());
    }
    clearOwnerCloudCache(ownerId);
    void refreshWorkshopCatalogAsync(ownerId, true);
    return res.data;
}

export async function revisePlazaSubmission(
    ownerId: string,
    accountId: string,
    layoutId: string,
    input: { title?: string; summary?: string; styleCategory?: string; tags?: string[]; payload?: LayoutPayload },
) {
    const manageToken = getSubmissionToken(ownerId, layoutId);
    if (!manageToken) throw Object.assign(new Error('未找到本地管理凭证，无法修订此方案'), { code: 'FORBIDDEN' });
    const record = getUserSchemeRecord(ownerId, accountId);
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.summary !== undefined) body.summary = input.summary;
    if (input.styleCategory !== undefined) body.styleCategory = input.styleCategory;
    if (input.tags !== undefined) body.tags = input.tags;
    if (input.payload) body.payload = input.payload;
    else if (record.mySchemePayload) body.payload = record.mySchemePayload;

    const safeId = encodeURIComponent(String(layoutId || '').trim());
    const res = await signedHubRequest(ownerId, 'PUT', `/v1/layouts/${safeId}`, { body, manageToken });
    if (!res.ok) throw Object.assign(new Error(res.data?.error || '修订失败'), { code: res.data?.code || 'HUB_ERROR' });
    layoutDetailCache.delete(String(layoutId || '').trim());
    clearOwnerCloudCache(ownerId);
    void refreshWorkshopCatalogAsync(ownerId, true);
    return res.data;
}

export async function withdrawPlazaSubmission(ownerId: string, layoutId: string) {
    const manageToken = getSubmissionToken(ownerId, layoutId);
    if (!manageToken) throw Object.assign(new Error('未找到本地管理凭证，无法撤回此方案'), { code: 'FORBIDDEN' });
    const safeId = encodeURIComponent(String(layoutId || '').trim());
    const res = await signedHubRequest(ownerId, 'DELETE', `/v1/layouts/${safeId}`, { manageToken });
    if (!res.ok) throw Object.assign(new Error(res.data?.error || '撤回失败'), { code: res.data?.code || 'HUB_ERROR' });
    patchWorkshopCatalogItem(layoutId, () => null);
    layoutDetailCache.delete(String(layoutId || '').trim());
    clearOwnerCloudCache(ownerId);
    void refreshWorkshopCatalogAsync(ownerId, true);
    return res.data;
}

module.exports = {
    getDecorHubState,
    browsePlaza,
    getPlazaItemDetail,
    togglePlazaFavorite,
    usePlazaScheme,
    reportPlazaScheme,
    selectLocalScheme,
    savePersonalScheme,
    saveCustomPersonalScheme,
    removeCustomPersonalScheme,
    publishToPlaza,
    revisePlazaSubmission,
    withdrawPlazaSubmission,
    scheduleStartupWarmup,
};
