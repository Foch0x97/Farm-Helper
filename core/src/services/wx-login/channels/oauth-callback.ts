import { CookieJar, httpRequest, numericCode } from './http';
import type { ChannelId } from './types';
import { ChannelExchangeError } from './types';

export interface CallbackCredential {
    openid: string;
    accessToken: string;
    refreshToken: string;
    loginType: string;
    scope: string;
    expiresIn: number;
    expiresAt: number;
    nickname: string;
}

function decode(value: string): string {
    try { return decodeURIComponent(value); } catch { return value; }
}

/** 只读取固定的 Cookie 赋值，不执行回调页面脚本。 */
function htmlCookies(text: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const match of text.matchAll(/document\.cookie\s*=\s*["']([^"']+)["']/g)) {
        const pair = match[1].split(';', 1)[0];
        const index = pair.indexOf('=');
        if (index > 0) out.set(pair.slice(0, index).trim().toLowerCase(), pair.slice(index + 1).trim());
    }
    for (const match of text.matchAll(/setCookie\(\s*["']([a-zA-Z_]+)["']\s*,\s*["']([^"']*)["']/g)) {
        out.set(match[1].toLowerCase(), match[2]);
    }
    return out;
}

export function readCallbackCredential(provider: ChannelId, body: Buffer, cookies: Map<string, string>, now = Date.now()): CallbackCredential | null {
    const text = body.toString('utf8').trim();
    let json: any = null;
    if (text.startsWith('{')) {
        try { json = JSON.parse(text); }
        catch { throw new ChannelExchangeError(provider, 'oauth_callback', '回调 JSON 无效'); }
        if (Object.hasOwn(json, 'code')) {
            const code = numericCode(json.code);
            if (code !== 0) throw new ChannelExchangeError(provider, 'oauth_callback', '授权回调业务失败', code);
        }
    }
    const merged = new Map<string, string>(htmlCookies(text));
    for (const [key, value] of cookies) {
        // 扫码初始身份包含空凭据占位，不能覆盖回调页面刚返回的真实值。
        if (value || !merged.has(key.toLowerCase())) merged.set(key.toLowerCase(), value);
    }
    const nested = json?.userInfo ?? json?.user_info ?? json;
    const read = (...keys: string[]): string => {
        for (const source of [nested, json, Object.fromEntries(merged)]) {
            for (const key of keys) {
                const raw = source?.[key];
                if (typeof raw !== 'string' || !raw.trim()) continue;
                const value = decode(raw.trim());
                if (value.length > 16384 || /[\r\n\0]/.test(value))
                    throw new ChannelExchangeError(provider, 'oauth_callback', '回调字段无效');
                return value;
            }
        }
        return '';
    };
    const openid = read('openId', 'open_id', 'openid');
    const accessToken = read('accessToken', 'access_token', 'accesstoken');
    if (!openid || !accessToken) return null;
    const scope = read('scope');
    if (scope && !scope.split(/[\s,]+/).includes('snsapi_runtime_pcsdk'))
        throw new ChannelExchangeError(provider, 'oauth_callback', '缺少小游戏运行时授权范围 (snsapi_runtime_pcsdk)');
    let expiresIn = 7200;
    for (const source of [nested, json, Object.fromEntries(merged)]) {
        let found = false;
        for (const key of ['expireTime', 'expire_time', 'expires_in', 'expiresIn', 'expiretime']) {
            const raw = source?.[key];
            if (raw === undefined || raw === null || raw === '') continue;
            const seconds = Number(raw);
            if (!['string', 'number'].includes(typeof raw) || !Number.isFinite(seconds) || seconds <= 0)
                throw new ChannelExchangeError(provider, 'oauth_callback', '回调授权有效期无效');
            expiresIn = seconds > 1e12 ? (seconds - now) / 1000 : seconds > 1e9 ? seconds - now / 1000 : seconds;
            expiresIn = Math.floor(expiresIn);
            if (expiresIn <= 0) throw new ChannelExchangeError(provider, 'oauth_callback', '回调授权已过期，请重新扫码');
            found = true;
            break;
        }
        if (found) break;
    }
    return { openid, accessToken, refreshToken: read('refreshToken', 'refresh_token', 'refreshtoken'),
        loginType: (read('loginType', 'login_type', 'logintype') || 'WX').toUpperCase(), scope,
        expiresIn, expiresAt: now + expiresIn * 1000, nickname: read('username', 'nickName', 'nickname', 'nick_name') };
}

/** 一次消费 OAuth code，逐跳读取合法成功回执；明确拒绝时停止，不换请求形态重放。 */
export async function exchangeCallback(provider: ChannelId, url: string, jar: CookieJar, headers: Record<string, string>, timeout: number, landingHost: string): Promise<CallbackCredential> {
    const host = new URL(url).hostname;
    const deadline = Date.now() + timeout;
    let current = url;
    for (let hop = 0; hop <= 5; hop++) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new ChannelExchangeError(provider, 'oauth_callback', '授权回调超时');
        const response = await httpRequest(current, jar, { timeout: remaining, followRedirects: false, headers });
        if (response.status < 200 || response.status >= 400) {
            let code: number | null = null;
            try { code = numericCode(JSON.parse(response.body.toString('utf8'))?.code); } catch { /* Do not expose response text. */ }
            throw new ChannelExchangeError(provider, 'oauth_callback', `授权回调被拒绝（HTTP ${response.status}${code !== null ? ` / ${code}` : ''}），本次登录未完成`, code);
        }
        const cookieSources = new Map([...jar.entries(host), ...jar.entries(new URL(current).hostname)]);
        const credential = readCallbackCredential(provider, response.body, cookieSources);
        if (credential) return credential;
        const location = response.headers.get('location');
        if (response.status < 300 || !location) break;
        const next = new URL(location, current);
        if (next.protocol !== 'https:' || next.username || next.password || next.port
            || ![host, landingHost].includes(next.hostname))
            throw new ChannelExchangeError(provider, 'oauth_callback', '回调跳转地址无效');
        current = next.toString();
    }
    throw new ChannelExchangeError(provider, 'oauth_callback', '回调未返回 openid 或 access token');
}
