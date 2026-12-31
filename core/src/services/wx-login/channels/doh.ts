import dns from 'node:dns';
import net from 'node:net';
import https from 'node:https';
const { logWarn } = require('../../../utils/utils');

const DEFAULT_DOH_ENDPOINTS = [
    'https://dns.alidns.com/resolve',
    'https://doh.pub/dns-query',
];

const DOH_CACHE_TTL_MS = 60_000;
const DOH_MIN_TTL_MS = 15_000;
const DOH_MAX_TTL_MS = 300_000;
const DOH_REQUEST_TIMEOUT_MS = 5_000;
const FALLBACK_LOG_DEDUP_MS = 60 * 60_000;

interface CacheEntry {
    ips: string[];
    expiresAt: number;
}

const dohCache = new Map<string, CacheEntry>();
const fallbackLogAt = new Map<string, number>();

export function isDoHFallbackEnabled(): boolean {
    const raw = String(process.env.YYB_DOH_FALLBACK ?? 'on').trim().toLowerCase();
    return !['0', 'false', 'no', 'off'].includes(raw);
}

export function getDoHEndpoints(): string[] {
    const raw = String(process.env.YYB_DOH_ENDPOINTS || '').trim();
    if (!raw) return DEFAULT_DOH_ENDPOINTS;
    const list = raw
        .split(/[,;\s]+/)
        .map(item => item.trim())
        .filter(item => item.startsWith('https://'))
        .slice(0, 4);
    return list.length ? list : DEFAULT_DOH_ENDPOINTS;
}

/**
 * 判断解析出的 IP 是否为路由器/广告过滤（如 AdGuard Home ||snowflake.qq.com^）
 * 或代理 fake-IP 注入的不可直连地址。保留 127.0.0.1 以便本地回环调试。
 */
export function isUnusableIp(ip: string): boolean {
    const clean = String(ip || '').trim().toLowerCase();
    if (!clean) return true;
    const version = net.isIP(clean);
    if (version === 4) {
        const parts = clean.split('.').map(Number);
        if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
        // 0.0.0.0/8（含 0.0.0.0、0.0.0.1）
        if (parts[0] === 0) return true;
        // 169.254.0.0/16 链路本地
        if (parts[0] === 169 && parts[1] === 254) return true;
        // 198.18.0.0/15 Clash/mihomo fake-IP 段
        if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true;
        // 224.0.0.0/4 组播及保留段
        if (parts[0] >= 224) return true;
        return false;
    }
    if (version === 6) {
        if (clean === '::' || clean === '0:0:0:0:0:0:0:0') return true;
        if (clean.startsWith('fe80:') || clean.startsWith('ff')) return true;
        return false;
    }
    return true;
}

function queryDoHEndpoint(endpoint: string, host: string, timeoutMs: number): Promise<{ ips: string[]; ttlSec: number }> {
    return new Promise((resolve, reject) => {
        let target: URL;
        try {
            target = new URL(endpoint);
            target.searchParams.set('name', host);
            target.searchParams.set('type', 'A');
        } catch (error) {
            reject(error);
            return;
        }
        const req = https.request(target, {
            method: 'GET',
            headers: {
                Accept: 'application/dns-json',
                'User-Agent': 'FarmHelper-DoH/1.0',
            },
            timeout: timeoutMs,
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
            res.on('end', () => {
                if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
                    reject(new Error(`DoH HTTP ${res.statusCode}`));
                    return;
                }
                try {
                    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                    const answers = Array.isArray(parsed?.Answer) ? parsed.Answer : [];
                    const ips: string[] = [];
                    let minTtl = Math.floor(DOH_CACHE_TTL_MS / 1000);
                    for (const row of answers) {
                        if (Number(row?.type) !== 1) continue;
                        const data = String(row?.data || '').trim();
                        if (net.isIP(data) === 4 && !isUnusableIp(data) && !ips.includes(data)) {
                            ips.push(data);
                            const ttl = Number(row?.TTL);
                            if (Number.isFinite(ttl) && ttl > 0) minTtl = Math.min(minTtl, ttl);
                        }
                    }
                    resolve({ ips, ttlSec: minTtl });
                } catch (error) {
                    reject(error);
                }
            });
        });
        req.on('timeout', () => req.destroy(new Error('DoH request timeout')));
        req.on('error', reject);
        req.end();
    });
}

export async function lookupDoHIpv4(host: string, timeoutMs = DOH_REQUEST_TIMEOUT_MS): Promise<string[]> {
    const clean = String(host || '').trim().toLowerCase();
    if (!clean || net.isIP(clean) !== 0) return clean ? [clean] : [];
    const now = Date.now();
    const cached = dohCache.get(clean);
    if (cached && cached.expiresAt > now && cached.ips.length) {
        return [...cached.ips];
    }
    const endpoints = getDoHEndpoints();
    for (const endpoint of endpoints) {
        try {
            const { ips, ttlSec } = await queryDoHEndpoint(endpoint, clean, timeoutMs);
            if (ips.length) {
                const ttlMs = Math.max(DOH_MIN_TTL_MS, Math.min(DOH_MAX_TTL_MS, ttlSec * 1000));
                dohCache.set(clean, { ips, expiresAt: Date.now() + ttlMs });
                return [...ips];
            }
        } catch {
            // 尝试下一个 DoH 端点
        }
    }
    return [];
}

function logDoHFallbackOnce(host: string, reason: string, resolvedIp: string): void {
    const now = Date.now();
    const prev = fallbackLogAt.get(host) || 0;
    if (now - prev < FALLBACK_LOG_DEDUP_MS) return;
    fallbackLogAt.set(host, now);
    logWarn('扫码', `yyb-doh: ${host} 本地 DNS 异常（${reason}），已通过 DoH 回退解析到 ${resolvedIp}`);
}

/**
 * 检查系统 DNS 解析是否被污染/拦截；正常情况直接返回 null（走原路径），
 * 仅在系统 DNS 失败或返回 0.0.0.0/::/198.18.x.x 等不可用地址时通过 DoH 回退解析真实 IPv4。
 */
export async function resolveHostFallbackIp(host: string): Promise<string | null> {
    const clean = String(host || '').trim().toLowerCase();
    if (!clean || net.isIP(clean) !== 0 || !isDoHFallbackEnabled()) return null;
    try {
        const records = await dns.promises.lookup(clean, { all: true });
        const usable = records.filter(row => !isUnusableIp(row.address));
        if (usable.length > 0) return null;
        const badSummary = records.map(r => r.address).join(',') || 'empty';
        const dohIps = await lookupDoHIpv4(clean);
        if (dohIps.length) {
            logDoHFallbackOnce(clean, `返回不可用地址 ${badSummary}`, dohIps[0]);
            return dohIps[0];
        }
    } catch (error: any) {
        const dohIps = await lookupDoHIpv4(clean);
        if (dohIps.length) {
            logDoHFallbackOnce(clean, error?.code || error?.message || 'lookup failed', dohIps[0]);
            return dohIps[0];
        }
    }
    return null;
}

export function clearDoHCache(): void {
    dohCache.clear();
    fallbackLogAt.clear();
}
