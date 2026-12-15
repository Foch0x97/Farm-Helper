import crypto from 'node:crypto';
import { httpRequest, numericCode, parseJson } from './http';
import { subscribeOpener } from './appstore';
import type { LoginBufferIdentity } from './appstore';
import type { WsKeepAlive } from './ws';
import {
    requestTokenRefresh,
    signBody,
    SYZS_ACCESS_KEY,
    SYZS_AUTH_ACCESS_KEY,
    SYZS_AUTH_BUSINESS_ID,
    SYZS_BUSINESS_ID,
    SYZS_CHECK_LOGIN_URL,
    SYZS_LOGIN_BUFFER_URL,
    SYZS_REFRESH_URL,
} from './credentials';
import { getDeviceGuid, getGameassistDeviceCookies, seedDeviceCookies } from './device-identity';
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';

const OAUTH_APP_ID = 'wxef99873dbfab493c';
/** 手游助手是 Androws 重编译产物，宿主身份与应用宝相同。 */
const HOST_APP_ID = 'wxd44977328b36e647';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/syzslogin/syzs_oauth';
/** 手游助手专用 WebSocket 激活端点：扫码与回调期间必须保持 PING 连接在线，否则 syzs_oauth 返回 403 / -107。 */
export const SYZS_SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/syzs/subscribe';
const SCOPE = 'snsapi_login,snsapi_runtime_pcsdk';
const DEFAULT_EXPIRES_IN_SECONDS = 7200;
const GUID_REGISTER_TIMEOUT_MS = 12_000;
const MAX_CALLBACK_HOPS = 5;

/** 官方手游助手客户端请求头（2026-12-15 抓包对齐）。 */
export const SYZS_CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) SYZSAppClient/6.10.7110.578 Safari/537.36';
export const SYZS_QR_REFERER = 'https://pc.syzs.qq.com/';
export const SYZS_AUTH_REFERER = 'https://open.weixin.qq.com/';
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';

interface CallbackCredential {
    openid: string;
    accessToken: string;
    refreshToken: string;
    loginType: string;
    scope: string;
    expiresIn: number;
    expiresAt: number;
    nickname: string;
}

function decodeCookieValue(raw: string): string {
    if (!raw.includes('%')) return raw;
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

function pick(source: any, ...keys: string[]): string {
    if (!source || typeof source !== 'object') return '';
    for (const key of keys) {
        const value = source[key];
        if (typeof value === 'string' && value.trim()) return decodeCookieValue(value.trim());
    }
    return '';
}

function pickNumber(source: any, ...keys: string[]): number {
    if (!source || typeof source !== 'object') return 0;
    for (const key of keys) {
        const parsed = Number(source[key]);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
}

/** expireTime 可能是绝对时间（秒/毫秒）或相对秒数，统一折算成相对秒。 */
function toRelativeSeconds(value: number, now: number): number {
    if (!value) return 0;
    if (value > 1e12) return Math.max(1, Math.round((value - now) / 1000));
    if (value > 1e9) return Math.max(1, Math.round(value - now / 1000));
    return Math.round(value);
}

function parseCookieText(raw: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const piece of String(raw || '').split(';')) {
        const index = piece.indexOf('=');
        if (index <= 0) continue;
        out.set(piece.slice(0, index).trim().toLowerCase(), decodeCookieValue(piece.slice(index + 1).trim()));
    }
    return out;
}

/** 从页面内联脚本里抠出 document.cookie = "..." 的赋值，兼容单双引号。 */
function cookiesFromHtml(html: string): Map<string, string> {
    const out = new Map<string, string>();
    const pattern = /document\.cookie\s*=\s*["']([^"']+)["']/g;
    for (const match of html.matchAll(pattern)) {
        for (const [name, value] of parseCookieText(match[1])) out.set(name, value);
    }
    return out;
}

function buildCallbackCredential(source: Map<string, string>, json: any, now: number): CallbackCredential {
    const merged: Record<string, string> = {};
    for (const [key, value] of source) merged[key.toLowerCase()] = decodeCookieValue(value);
    const nested = (json && typeof json === 'object' && (json.userInfo || json.user_info)) || json;
    const read = (...keys: string[]) => pick(nested, ...keys) || pick(json, ...keys) || pick(merged, ...keys) || '';
    const expiresRaw = pickNumber(nested, 'expireTime', 'expires_in', 'expiresIn')
        || pickNumber(json, 'expireTime', 'expires_in', 'expiresIn')
        || Number(pick(merged, 'expiretime', 'expires_in') || 0);
    const expiresIn = toRelativeSeconds(expiresRaw, now) || DEFAULT_EXPIRES_IN_SECONDS;
    return {
        openid: read('openId', 'open_id', 'openid'),
        accessToken: read('accessToken', 'access_token', 'accesstoken'),
        refreshToken: read('refreshToken', 'refresh_token', 'refreshtoken'),
        loginType: (read('loginType', 'login_type', 'logintype') || 'WX').toUpperCase(),
        scope: read('scope'),
        expiresIn,
        expiresAt: now + expiresIn * 1000,
        nickname: read('username', 'nickName', 'nickname', 'nick_name'),
    };
}

function assertScope(scope: string): void {
    if (scope && !scope.includes('snsapi_runtime_pcsdk')) {
        // 少了运行时授权只能拿到普通登录态，换 loginBuffer 会被上游以 10002 拒绝。
        throw new ChannelExchangeError('gameassist', 'oauth_callback', '缺少小游戏运行时授权范围 (snsapi_runtime_pcsdk)');
    }
}

function cleanCookieValue(value: unknown): string {
    return String(value || '').replace(/[\r\n;]/g, '');
}

function extractBizCode(body: Buffer): number | null {
    const text = body.toString('utf8').trim();
    if (!text.startsWith('{')) return null;
    try {
        const parsed = JSON.parse(text);
        return numericCode(parsed?.code);
    } catch {
        return null;
    }
}

/**
 * 手游助手专用 loginBuffer 换取（对齐 YYB-Go-Enhanced v0.3.19）：
 * /v3/syzs_get_wx_login_buffer_auth，业务 syzslogin_auth，user_type=1。
 */
export async function requestSyzsLoginBuffer(
    identity: LoginBufferIdentity,
    timeoutMs: number,
): Promise<{ loginBuffer: string; hostAppId: string }> {
    const payload = JSON.stringify({
        extInfo: {
            listS: {
                unionid: { value: [identity.openid] },
                user_id: { value: [identity.openid] },
                access_token: { value: [identity.accessToken] },
            },
            listI: { user_type: { value: [1] } },
        },
    });
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(1000, 10000));
    const response = await httpRequest(SYZS_LOGIN_BUFFER_URL, null, {
        method: 'POST',
        body: payload,
        timeout: timeoutMs,
        headers: {
            'Content-Type': 'application/json',
            'Ual-Access-Businessid': SYZS_AUTH_BUSINESS_ID,
            'Ual-Access-Timestamp': timestamp,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Signature': signBody(payload, nonce, timestamp, SYZS_AUTH_ACCESS_KEY),
            'Cookie': `openid=${cleanCookieValue(identity.openid)}; accesstoken=${cleanCookieValue(identity.accessToken)}; refreshtoken=${cleanCookieValue(identity.refreshToken || '')}`,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new ChannelExchangeError('gameassist', 'login_buffer', `HTTP ${response.status}`);
    }
    let data: any;
    try {
        data = parseJson(response.body);
    } catch {
        throw new ChannelExchangeError('gameassist', 'login_buffer', 'invalid JSON response');
    }
    const code = numericCode(data?.code);
    if (code !== 0) {
        throw new ChannelExchangeError('gameassist', 'login_buffer', 'credential response rejected', code);
    }
    const candidates = [
        data?.ext_info?.list_s?.login_buffer?.value,
        data?.extInfo?.listS?.login_buffer?.value,
        data?.extInfo?.list_s?.login_buffer?.value,
        data?.ext_info?.listS?.login_buffer?.value,
        data?.extInfo?.listS?.loginBuffer?.value,
    ];
    let loginBuffer = '';
    for (const candidate of candidates) {
        if (Array.isArray(candidate) && typeof candidate[0] === 'string' && candidate[0].trim()) {
            loginBuffer = candidate[0].trim();
            break;
        }
    }
    if (!loginBuffer) throw new ChannelExchangeError('gameassist', 'login_buffer', 'missing login buffer');
    const hostAppId = loginBufferHostAppId(loginBuffer);
    if (!hostAppId) throw new ChannelExchangeError('gameassist', 'login_buffer', 'unreadable login buffer');
    return { loginBuffer, hostAppId };
}

export const gameassistChannel: ScanChannel = {
    id: 'gameassist',
    label: '腾讯手游助手',
    description: '微信扫码 · 与应用宝同宿主',
    hostAppId: HOST_APP_ID,
    canRefresh: true,

    async buildOAuth(): Promise<OAuthSpec> {
        // 网关要求 state 为官方形状的数字浮点串（100 * Math.random()），大整数已不被接受。
        const state = (Math.random() * 100).toFixed(14);
        const guid = getDeviceGuid();
        const keepAlive = await subscribeOpener.current(SYZS_SUBSCRIBE_URL, guid, SYZS_CLIENT_UA, GUID_REGISTER_TIMEOUT_MS, 'gameassist');
        const redirect = `${CALLBACK_URL}?login_type=wx&domain=1&syzs_prefix=`;
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: redirect,
            response_type: 'code',
            scope: SCOPE,
            state,
            fast_login: '1',
            self_redirect: 'true',
            style: 'black',
        });
        return {
            url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`,
            state,
            headers: {
                'User-Agent': SYZS_CLIENT_UA,
                'Referer': SYZS_QR_REFERER,
                'Accept': BROWSER_ACCEPT,
            },
            cookies: getGameassistDeviceCookies(),
            keepAlive,
        };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const host = new URL(CALLBACK_URL).hostname;
        if (!ctx.jar.get(host, 'qimei36')) {
            seedDeviceCookies(ctx.jar, getGameassistDeviceCookies());
        }
        const guid = ctx.jar.get(host, 'guid') || getDeviceGuid();
        ctx.jar.set('qq.com', 'guid', guid, 'qq.com');

        const params = new URLSearchParams({
            login_type: 'wx',
            domain: '1',
            syzs_prefix: '',
            code,
            state: ctx.state,
        });
        const officialHeaders: Record<string, string> = {
            'sec-ch-ua': '"Not(A:Brand";v="8", "Chromium";v="144"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            'upgrade-insecure-requests': '1',
            'User-Agent': SYZS_CLIENT_UA,
            'Accept': BROWSER_ACCEPT,
            'Referer': SYZS_AUTH_REFERER,
            'Accept-Language': 'en-US,en;q=0.9',
            'Sec-Fetch-Site': 'same-site',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Dest': 'iframe',
            'Priority': 'u=0, i',
        };

        // 回调前确保手游助手 /syzs/subscribe 的 PING 连接在线；若扫码期间断链则即时重连并在回调后关闭。
        let localKeepAlive: WsKeepAlive | undefined;
        if (!ctx.keepAlive?.isOpen()) {
            localKeepAlive = await subscribeOpener.current(
                SYZS_SUBSCRIBE_URL,
                guid,
                SYZS_CLIENT_UA,
                Math.min(timeout, GUID_REGISTER_TIMEOUT_MS),
                'gameassist',
            );
        }

        // 单次逐跳跟随，每跳检查 Cookie / JSON / HTML，既不漏掉中间 302 Set-Cookie，也不重放一次性 code。
        let currentUrl = `${CALLBACK_URL}?${params.toString()}`;
        let lastStatus = 0;
        let lastBizCode: number | null = null;
        let credential: CallbackCredential | null = null;

        try {
            for (let hop = 0; hop <= MAX_CALLBACK_HOPS; hop++) {
                const response = await httpRequest(currentUrl, ctx.jar, {
                    timeout,
                    followRedirects: false,
                    headers: officialHeaders,
                });
                lastStatus = response.status;
                const text = response.body.toString('utf8');
                let json: any = null;
                if (text.trim().startsWith('{')) {
                    try {
                        json = JSON.parse(text);
                    } catch {
                        json = null;
                    }
                }
                const fromHtml = json ? new Map<string, string>() : cookiesFromHtml(text);
                const fromJar = ctx.jar.entries(host);
                const candidate = buildCallbackCredential(
                    new Map([...fromHtml, ...fromJar]),
                    json,
                    Date.now(),
                );
                if (candidate.openid && candidate.accessToken) {
                    credential = candidate;
                    break;
                }
                const location = response.headers.get('location');
                if (response.status >= 300 && response.status < 400 && location) {
                    currentUrl = new URL(location, currentUrl).toString();
                    continue;
                }
                if (response.status < 200 || response.status >= 400) {
                    lastBizCode = extractBizCode(response.body);
                    console.warn('[wx-login-diag] gameassist oauth_callback rejected', {
                        hop,
                        status: response.status,
                        bizCode: lastBizCode,
                        wsOnline: Boolean(localKeepAlive?.isOpen() || ctx.keepAlive?.isOpen()),
                        cookieNames: [...ctx.jar.entries(host).keys()],
                    });
                }
                break;
            }
        } finally {
            localKeepAlive?.close();
        }

        if (!credential) {
            if (lastStatus < 200 || lastStatus >= 400) {
                if (lastBizCode === -107 || lastStatus === 403) {
                    throw new ChannelExchangeError(
                        'gameassist',
                        'oauth_callback',
                        `手游助手授权回调被拒绝（HTTP ${lastStatus}${lastBizCode !== null ? ` / ${lastBizCode}` : ''}），请刷新二维码重试；若持续出现可运行 tools/wx-import-identity.cjs 导入本机官方抓包`,
                        lastBizCode,
                    );
                }
                throw new ChannelExchangeError('gameassist', 'oauth_callback', `HTTP ${lastStatus}`, lastBizCode);
            }
            throw new ChannelExchangeError('gameassist', 'oauth_callback', '回调未返回 openid 或 access token');
        }

        assertScope(credential.scope);
        const { loginBuffer, hostAppId } = await requestSyzsLoginBuffer(
            { openid: credential.openid, accessToken: credential.accessToken, refreshToken: credential.refreshToken },
            timeout,
        );
        return {
            provider: 'gameassist',
            openid: credential.openid,
            unionid: '',
            nickname: credential.nickname,
            loginBuffer,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: credential.loginType,
            expiresAt: credential.expiresAt,
            expiresIn: credential.expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { scope: credential.scope },
        };
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        if (!credential.refreshToken) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        const normalized = {
            openid: credential.openid,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: (credential.loginType || 'WX').toUpperCase(),
        };
        let tokens = await requestTokenRefresh(normalized, SYZS_REFRESH_URL, SYZS_BUSINESS_ID, SYZS_ACCESS_KEY, timeout);
        if (tokens.code === -109) {
            // -109 只是外层包装，check_login 可能拿到真实结论或直接轮换成功。
            tokens = await requestTokenRefresh(normalized, SYZS_CHECK_LOGIN_URL, SYZS_BUSINESS_ID, SYZS_ACCESS_KEY, timeout);
        }
        if (tokens.code !== 0) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'credential response rejected', tokens.code);
        }
        // 官方客户端在 syzs 刷新时只推进过期时间并保留原 token。
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        const rotated: ChannelCredential = {
            ...credential,
            accessToken,
            refreshToken,
            loginType: 'WX',
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
            providerData: { ...(credential.providerData || {}), refreshBusiness: SYZS_BUSINESS_ID },
        };
        if (ctx.onRotated) await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await requestSyzsLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        return { ...rotated, loginBuffer, hostAppId };
    },
};
