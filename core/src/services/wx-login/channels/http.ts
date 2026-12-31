import http from 'node:http';
import https from 'node:https';
import { isDoHFallbackEnabled, lookupDoHIpv4, resolveHostFallbackIp } from './doh';

export {};

const DEFAULT_UA = 'Mozilla/5.0';
const MAX_REDIRECTS = 5;

export interface HttpResult {
    status: number;
    body: Buffer;
    headers: Headers;
    url: string;
}

/**
 * 按域名分组的 cookie 罐。扫码会话横跨 open.weixin.qq.com 与各渠道自己的
 * 回调域名，简单按名覆盖会把同名 cookie 串在一起，因此这里保留 Domain 属性
 * 并按父域匹配；没有 Domain 的按写入时的 host 精确匹配。
 */
export class CookieJar {
    private byDomain = new Map<string, Map<string, string>>();

    private domainKey(raw?: string | null): string {
        return String(raw || '').trim().toLowerCase().replace(/^\./, '');
    }

    set(host: string, name: string, value: string, domain?: string | null): void {
        const key = domain ? this.domainKey(domain) : this.domainKey(host);
        if (!key) return;
        let bucket = this.byDomain.get(key);
        if (!bucket) {
            bucket = new Map();
            this.byDomain.set(key, bucket);
        }
        bucket.set(name, value);
    }

    get(host: string, name: string): string | undefined {
        return this.entries(host).get(name);
    }

    /** 读取所有匹配该 host 的 cookie，父域先写入、更精确的子域后覆盖同名项。 */
    entries(host: string): Map<string, string> {
        const target = this.domainKey(host);
        const matched: Array<[string, Map<string, string>]> = [];
        for (const [domain, bucket] of this.byDomain) {
            if (target === domain || target.endsWith(`.${domain}`)) {
                matched.push([domain, bucket]);
            }
        }
        matched.sort((a, b) => a[0].length - b[0].length);
        const out = new Map<string, string>();
        for (const [, bucket] of matched) {
            for (const [name, value] of bucket) out.set(name, value);
        }
        return out;
    }

    header(rawUrl: string): string {
        let host = '';
        try {
            host = new URL(rawUrl).hostname;
        } catch {
            return '';
        }
        return Array.from(this.entries(host), ([name, value]) => `${name}=${value}`).join('; ');
    }

    absorb(rawUrl: string, headers: Headers): void {
        let host = '';
        try {
            host = new URL(rawUrl).hostname;
        } catch {
            return;
        }
        const values = typeof (headers as any).getSetCookie === 'function'
            ? (headers as any).getSetCookie()
            : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
        for (const raw of values as string[]) {
            const parts = String(raw || '').split(';');
            const pair = parts.shift() || '';
            const separator = pair.indexOf('=');
            if (separator <= 0) continue;
            const name = pair.slice(0, separator).trim();
            // 回调会下发带双引号的值（如 scope="snsapi_login,..."），先去外层引号再入库。
            const value = pair.slice(separator + 1).trim().replace(/^"([^"]*)"$/, '$1');
            let domain: string | null = null;
            for (const attribute of parts) {
                const index = attribute.indexOf('=');
                if (index > 0 && attribute.slice(0, index).trim().toLowerCase() === 'domain') {
                    domain = attribute.slice(index + 1).trim();
                }
            }
            this.set(host, name, value, domain);
        }
    }

    clear(): void {
        this.byDomain.clear();
    }

    clone(): CookieJar {
        const copy = new CookieJar();
        for (const [domain, bucket] of this.byDomain) {
            copy.byDomain.set(domain, new Map(bucket));
        }
        return copy;
    }
}

export interface RequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer | Uint8Array;
    timeout?: number;
    /** 传给 fetch 的 redirect 策略，默认手动跟随并记录 cookie。 */
    followRedirects?: boolean;
}

function headersToObject(headers: Headers): Record<string, string> {
    const out: Record<string, string> = {};
    headers.forEach((value, key) => { out[key] = value; });
    return out;
}

function requestViaDirectIp(
    rawUrl: string,
    ip: string,
    method: string,
    headersObj: Record<string, string>,
    body: string | Buffer | Uint8Array | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
): Promise<HttpResult> {
    if (signal?.aborted) {
        return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('HTTP request aborted'));
    }
    return new Promise((resolve, reject) => {
        const parsed = new URL(rawUrl);
        const isHttps = parsed.protocol === 'https:';
        const mod = isHttps ? https : http;
        let settled = false;
        const cleanup = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
        };
        const finishResolve = (result: HttpResult) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
        };
        const finishReject = (err: unknown) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err instanceof Error ? err : new Error(String(err || 'HTTP request failed')));
        };
        const req = mod.request(parsed, {
            method,
            headers: headersObj,
            timeout: timeoutMs,
            ...(isHttps ? { servername: parsed.hostname } : {}),
            lookup: ((_hostname: string, opts: any, cb: any) => {
                const callback = typeof opts === 'function' ? opts : cb;
                if (opts && typeof opts === 'object' && opts.all) {
                    callback(null, [{ address: ip, family: 4 }]);
                } else {
                    callback(null, ip, 4);
                }
            }) as any,
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
            res.on('error', finishReject);
            res.on('aborted', () => finishReject(new Error('HTTP response aborted')));
            res.on('end', () => {
                const responseHeaders = new Headers();
                for (const [key, val] of Object.entries(res.headers)) {
                    if (val === undefined) continue;
                    if (Array.isArray(val)) {
                        for (const item of val) responseHeaders.append(key, item);
                    } else {
                        responseHeaders.set(key, String(val));
                    }
                }
                finishResolve({
                    status: res.statusCode || 0,
                    body: Buffer.concat(chunks),
                    headers: responseHeaders,
                    url: rawUrl,
                });
            });
        });
        const onAbort = () => {
            const err = signal?.reason instanceof Error ? signal.reason : new Error('HTTP request aborted');
            req.destroy(err);
            finishReject(err);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        req.on('timeout', () => req.destroy(new Error('HTTP request timeout')));
        req.on('error', finishReject);
        if (body !== undefined) req.write(body);
        req.end();
    });
}

async function performSingleHop(
    currentUrl: string,
    jar: CookieJar | null,
    method: string,
    rawHeaders: Record<string, string> | undefined,
    body: string | Buffer | Uint8Array | undefined,
    signal: AbortSignal,
    timeoutMs: number,
): Promise<HttpResult> {
    const headers = new Headers(rawHeaders);
    if (!headers.has('User-Agent')) headers.set('User-Agent', DEFAULT_UA);
    const cookie = jar ? jar.header(currentUrl) : '';
    if (cookie) headers.set('Cookie', cookie);

    const hasExplicitProxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
    let hostname = '';
    try { hostname = new URL(currentUrl).hostname; } catch {}

    // 仅在未配置全局代理且开启 DoH 回退时检测系统 DNS 是否被广告过滤/fake-IP 污染
    const preFallbackIp = (!hasExplicitProxy && hostname) ? await resolveHostFallbackIp(hostname) : null;
    if (preFallbackIp) {
        const res = await requestViaDirectIp(currentUrl, preFallbackIp, method, headersToObject(headers), body, timeoutMs, signal);
        if (jar) jar.absorb(currentUrl, res.headers);
        return res;
    }

    try {
        const response = await fetch(currentUrl, { method, body: body as any, headers, redirect: 'manual', signal });
        if (jar) jar.absorb(currentUrl, response.headers);
        return {
            status: response.status,
            body: Buffer.from(await response.arrayBuffer()),
            headers: response.headers,
            url: currentUrl,
        };
    } catch (error) {
        if (!hasExplicitProxy && hostname && isDoHFallbackEnabled() && !signal.aborted) {
            const dohIps = await lookupDoHIpv4(hostname).catch(() => []);
            if (dohIps.length) {
                const res = await requestViaDirectIp(currentUrl, dohIps[0], method, headersToObject(headers), body, timeoutMs, signal);
                if (jar) jar.absorb(currentUrl, res.headers);
                return res;
            }
        }
        throw error;
    }
}

/**
 * 发一个请求并按需跟随重定向。返回最终状态码与原始字节，
 * 让调用方自己判断业务码，不要把 4xx 当成网络失败。
 */
export async function httpRequest(
    url: string,
    jar: CookieJar | null,
    options: RequestOptions = {},
): Promise<HttpResult> {
    const timeout = options.timeout ?? 35_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        let currentUrl = url;
        let method = options.method || 'GET';
        let body = options.body;
        if (options.followRedirects === false) {
            return await performSingleHop(currentUrl, jar, method, options.headers, body, controller.signal, timeout);
        }
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            const result = await performSingleHop(currentUrl, jar, method, options.headers, body, controller.signal, timeout);
            const location = result.headers.get('location');
            if (result.status < 300 || result.status >= 400 || !location) {
                return result;
            }
            const next = new URL(location, currentUrl).toString();
            if (result.status === 303 || ((result.status === 301 || result.status === 302) && method === 'POST')) {
                method = 'GET';
                body = undefined;
            }
            currentUrl = next;
        }
        throw new Error('Too many redirects');
    } finally {
        clearTimeout(timer);
    }
}

export function parseJson(body: Buffer): any {
    const text = body.toString('utf8').trim();
    if (!text) throw new Error('empty response body');
    return JSON.parse(text);
}

/** 只保留数字业务码，避免把服务端回显的凭据写进日志。 */
export function numericCode(value: unknown): number | null {
    if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
        const parsed = Number(value.trim());
        return Number.isSafeInteger(parsed) ? parsed : null;
    }
    return null;
}
