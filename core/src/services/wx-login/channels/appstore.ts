import crypto from 'node:crypto';
import { httpRequest, numericCode, parseJson } from './http';
import {
    AUTH_ACCESS_KEY,
    requestTokenRefresh,
    SYZS_CHECK_LOGIN_URL,
    YYB_CHECK_LOGIN_URL,
    YYB_REFRESH_TOKEN_URL,
} from './credentials';
import { getAppstoreDeviceCookies, getDeviceGuid, getDeviceIdentity, seedDeviceCookies } from './device-identity';
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';
import type { WsKeepAlive } from './ws';
import { openWsPingKeepAlive } from './ws';

/** 应用宝宿主与小游戏运行时身份。 */
export const APPSTORE_APP_ID = 'wxd44977328b36e647';
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
const CALLBACK_URL = `${YYB_HOST}/pc_yyb/pcyyb_oauth`;
const LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
const USER_INFO_URL = `${YYB_HOST}/pc_yyb/pcyyb_get_user_info`;
/** 桌面客户端的 WebSocket 激活端点：扫码与回调期间必须保持 PING 连接在线，断链即返回 403 / -107。
 *  wss 主机是 yybadaccessuse（多一个 use），与 HTTP 的 yybadaccess 不是同一个主机。 */
export const APPSTORE_SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
/** 官方应用宝客户端请求头（2026-12-15 抓包 + YYB-Go-Enhanced v0.3.22 对齐）。 */
export const YYB_CLIENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) YYBAppClient/5.10.8100.6910 Safari/537.36';
export const YYB_QR_REFERER = 'https://pc.yyb.qq.com/';
export const WEIXIN_REFERER = 'https://open.weixin.qq.com/';
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
/** 官方二维码页内嵌样式（与官方客户端 qrconnect 请求参数一致）。 */
const QR_EMBED_HREF = `data:text/css;base64,${  Buffer.from(
    '\n.impowerBox .qrcode {width: 160px;margin-top:25px}\n'
    + '.impowerBox .title {display: none;}\n'
    + '.impowerBox .info {width: 206px;}\n'
    + '.status_icon {display: none}\n'
    + '.impowerBox .status {text-align: center;}\n'
    + '.js_quick_login {margin-top: 20px}\n',
).toString('base64')}`;
/** 官方网页脚本里的 Ual-Access 签名口令，非用户凭据。 */
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const DEFAULT_EXPIRES_IN_SECONDS = 7200;
const GUID_REGISTER_TIMEOUT_MS = 12_000;
const MAX_CALLBACK_HOPS = 5;

/** 32 位小写十六进制 UUIDv4 guid，与桌面客户端形态一致。 */
export function newAppStoreGuid(): string {
    const bytes = crypto.randomBytes(16);
    bytes[6] = (bytes[6] & 0x0F) | 0x40;
    bytes[8] = (bytes[8] & 0x3F) | 0x80;
    return bytes.toString('hex');
}

/**
 * 建立并持续保活 subscribe WebSocket：握手带官方 CEF UA，发送 PING 帧（opcode 0x09，
 * 负载 {"guid":"<guid>","type":2}）并等待服务端 PONG 后保持在线。失败自动重试一次（间隔 300ms）。
 */
export async function openChannelSubscribe(
    url: string,
    guid: string,
    ua: string,
    timeoutMs = GUID_REGISTER_TIMEOUT_MS,
    provider: 'appstore' | 'gameassist' = 'appstore',
): Promise<WsKeepAlive> {
    const payload = JSON.stringify({ guid, type: 2 });
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            return await openWsPingKeepAlive(url, payload, timeoutMs, { 'User-Agent': ua });
        } catch (error) {
            lastError = error;
            if (attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, 300));
            }
        }
    }
    const label = provider === 'gameassist' ? '手游助手' : '应用宝';
    const reason = /timed out|timeout/i.test(String((lastError as any)?.message || lastError))
        ? `${label}设备 guid 保活注册超时，请检查网络后重试`
        : `${label}设备 guid 保活注册失败: ${String((lastError as any)?.message || lastError).slice(0, 120)}`;
    throw new ChannelExchangeError(provider, 'guid_register', reason);
}

/** 可注入的 subscribe 建链入口：运行时走真实 PING 保活 WebSocket，测试里替换成桩。 */
export const subscribeOpener: {
    current: (
        url: string,
        guid: string,
        ua: string,
        timeoutMs?: number,
        provider?: 'appstore' | 'gameassist',
    ) => Promise<WsKeepAlive>;
} = {
    current: (url, guid, ua, timeoutMs, provider) => openChannelSubscribe(url, guid, ua, timeoutMs, provider),
};

export function buildOAuthUrl(appId: string, redirectUri: string, state: string, extra: Record<string, string> = {}): OAuthSpec {
    const params = new URLSearchParams({
        appid: appId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'snsapi_login,snsapi_runtime_pcsdk',
        state,
        ...extra,
    });
    return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
}

function accessSignature(payload: string, timestamp: string, nonce: string): string {
    return crypto.createHash('md5').update(`${payload}${timestamp}${LOGIN_BUFFER_ACCESS_KEY}${nonce}`).digest('hex');
}

function cookieHeaderValue(value: unknown): string {
    return String(value || '').replace(/[\r\n;]/g, '');
}

export interface LoginBufferIdentity {
    openid: string;
    accessToken: string;
    refreshToken?: string;
}

/**
 * 用 openid + access_token 换应用宝 loginBuffer。
 */
export async function requestLoginBuffer(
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
            listI: { user_type: { value: [0] } },
        },
    });
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(1000, 10000));
    const response = await httpRequest(LOGIN_BUFFER_URL, null, {
        method: 'POST',
        body: payload,
        timeout: timeoutMs,
        headers: {
            'Content-Type': 'application/json',
            'Ual-Access-Businessid': 'pc_yyb_auth',
            'Ual-Access-Timestamp': timestamp,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Signature': accessSignature(payload, timestamp, nonce),
            'Cookie': `openid=${cookieHeaderValue(identity.openid)}; accesstoken=${cookieHeaderValue(identity.accessToken)}; refreshtoken=${cookieHeaderValue(identity.refreshToken || '')}`,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new ChannelExchangeError('appstore', 'login_buffer', `HTTP ${response.status}`);
    }
    let data: any;
    try {
        data = parseJson(response.body);
    } catch {
        throw new ChannelExchangeError('appstore', 'login_buffer', 'invalid JSON response');
    }
    const code = numericCode(data?.code);
    if (code !== 0) {
        throw new ChannelExchangeError('appstore', 'login_buffer', 'credential response rejected', code);
    }
    const source = data || {};
    const snake = source?.ext_info?.list_s?.login_buffer?.value;
    const camel = source?.extInfo?.listS?.loginBuffer?.value;
    const value = (Array.isArray(snake) ? snake[0] : undefined) || (Array.isArray(camel) ? camel[0] : undefined) || '';
    const loginBuffer = typeof value === 'string' ? value.trim() : '';
    if (!loginBuffer) throw new ChannelExchangeError('appstore', 'login_buffer', 'missing login buffer');
    const hostAppId = loginBufferHostAppId(loginBuffer);
    if (!hostAppId) throw new ChannelExchangeError('appstore', 'login_buffer', 'unreadable login buffer');
    return { loginBuffer, hostAppId };
}

export async function fetchNickname(openid: string, accessToken: string, guid: string, timeoutMs: number): Promise<string> {
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(0, 10000));
    const requestId = String(crypto.randomInt(1000, 10000));
    const signature = crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    try {
        const response = await httpRequest(USER_INFO_URL, null, {
            timeout: timeoutMs,
            headers: {
                'Ual-Access-Access-Token': accessToken,
                'Ual-Access-Login-Type': '2',
                'Ual-Access-Openid': openid,
                'Ual-Access-Businessid': 'pc_yyb',
                'Ual-Access-Guid': guid || 'web',
                'Ual-Access-Nonce': nonce,
                'Ual-Access-Requestid': requestId,
                'Ual-Access-Signature': signature,
                'Ual-Access-Timestamp': timestamp,
            },
        });
        if (response.status < 200 || response.status >= 300) return '';
        const data = parseJson(response.body);
        for (const key of ['nick_name', 'nickname', 'nickName']) {
            const value = data?.[key];
            if (typeof value === 'string' && value.trim()) return value.trim();
        }
    } catch {
        // 资料查询是 best effort，失败不影响取码。
    }
    return '';
}

function positiveSeconds(value: unknown, fallback = DEFAULT_EXPIRES_IN_SECONDS): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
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
 * 应用宝渠道：
 * 1. 从本机持久化设备身份取 32 位 UUIDv4 guid，经 subscribe 通道发送 TEXT 帧登记；
 * 2. 二维码页、轮询与 OAuth 回调全程携带官方完整 CEF UA、对应 Referer 与 qq.com 设备 Cookie；
 * 3. 回调单次逐跳检查 302 Set-Cookie，拿到 openid/accesstoken 即完成，不重放一次性 code。
 */
export const appstoreChannel: ScanChannel = {
    id: 'appstore',
    label: '应用宝',
    description: '微信扫码 · 需小游戏权限',
    hostAppId: APPSTORE_APP_ID,
    canRefresh: true,

    async buildOAuth(): Promise<OAuthSpec> {
        const guid = getDeviceGuid();
        const keepAlive = await subscribeOpener.current(APPSTORE_SUBSCRIBE_URL, guid, YYB_CLIENT_UA, GUID_REGISTER_TIMEOUT_MS, 'appstore');
        const params = new URLSearchParams({
            appid: APPSTORE_APP_ID,
            fast_login: '1',
            href: QR_EMBED_HREF,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            self_redirect: 'true',
            state: guid,
        });
        return {
            url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`,
            state: guid,
            headers: {
                'User-Agent': YYB_CLIENT_UA,
                'Referer': YYB_QR_REFERER,
                'Accept': BROWSER_ACCEPT,
            },
            cookies: getAppstoreDeviceCookies(),
            keepAlive,
        };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const identity = getDeviceIdentity();
        const guid = ctx.state || identity.guid;
        const host = new URL(YYB_HOST).hostname;
        // 确保 .qq.com 设备 Cookie 完整且 guid 与 state 一致（不携带 open.weixin.qq.com 作用域 Cookie）。
        if (!ctx.jar.get(host, 'qimei36')) {
            seedDeviceCookies(ctx.jar, getAppstoreDeviceCookies());
        }
        ctx.jar.set('qq.com', 'guid', guid, 'qq.com');

        const params = new URLSearchParams({ login_type: 'WX', code, state: guid });
        const officialHeaders: Record<string, string> = {
            'sec-ch-ua': '"Not(A:Brand";v="8", "Chromium";v="144"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
            'upgrade-insecure-requests': '1',
            'User-Agent': YYB_CLIENT_UA,
            'Accept': BROWSER_ACCEPT,
            'Referer': WEIXIN_REFERER,
            'Accept-Language': 'en-US,en;q=0.9',
            'Sec-Fetch-Site': 'same-site',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Dest': 'iframe',
            'Priority': 'u=0, i',
        };

        // 回调前确保该 guid 的 subscribe PING 连接处于在线状态；若等待扫码期间断开则即时重连并在回调后释放。
        let localKeepAlive: WsKeepAlive | undefined;
        if (!ctx.keepAlive?.isOpen()) {
            localKeepAlive = await subscribeOpener.current(
                APPSTORE_SUBSCRIBE_URL,
                guid,
                YYB_CLIENT_UA,
                Math.min(timeout, GUID_REGISTER_TIMEOUT_MS),
                'appstore',
            );
        }

        // 单次逐跳跟随：pcyyb_oauth 成功时在首跳 302 Set-Cookie 里直接下发凭据，
        // 立刻提取可避免后续落地页返回 403 导致误失败，同时绝不重复消费一次性 OAuth code。
        let currentUrl = `${CALLBACK_URL}?${params.toString()}`;
        let lastStatus = 0;
        let lastBizCode: number | null = null;
        let openid = '';
        let accessToken = '';
        try {
            for (let hop = 0; hop <= MAX_CALLBACK_HOPS; hop++) {
                const response = await httpRequest(currentUrl, ctx.jar, {
                    timeout,
                    followRedirects: false,
                    headers: officialHeaders,
                });
                lastStatus = response.status;
                openid = ctx.jar.get(host, 'openid') || '';
                accessToken = ctx.jar.get(host, 'accesstoken') || '';
                if (openid && accessToken) break;
                const location = response.headers.get('location');
                if (response.status >= 300 && response.status < 400 && location) {
                    currentUrl = new URL(location, currentUrl).toString();
                    continue;
                }
                if (response.status < 200 || response.status >= 400) {
                    lastBizCode = extractBizCode(response.body);
                    console.warn('[wx-login-diag] appstore oauth_callback rejected', {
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

        if (!openid || !accessToken) {
            if (lastStatus < 200 || lastStatus >= 400) {
                if (lastBizCode === -107 || lastStatus === 403) {
                    throw new ChannelExchangeError(
                        'appstore',
                        'oauth_callback',
                        `应用宝授权回调被拒绝（HTTP ${lastStatus}${lastBizCode !== null ? ` / ${lastBizCode}` : ''}），请刷新二维码重试；若持续出现可运行 tools/wx-import-identity.cjs 导入本机官方抓包`,
                        lastBizCode,
                    );
                }
                throw new ChannelExchangeError('appstore', 'oauth_callback', `HTTP ${lastStatus}`, lastBizCode);
            }
            if (!openid) throw new ChannelExchangeError('appstore', 'oauth_callback', '回调未返回 openid');
            throw new ChannelExchangeError('appstore', 'oauth_callback', '回调未返回 access token');
        }

        const refreshToken = ctx.jar.get(host, 'refreshtoken') || '';
        const loginType = (ctx.jar.get(host, 'logintype') || 'WX').toUpperCase();
        const expiresIn = positiveSeconds(ctx.jar.get(host, 'expires_in'));
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid, accessToken, refreshToken }, timeout);
        const nickname = await fetchNickname(openid, accessToken, guid, timeout);
        return {
            provider: 'appstore',
            openid,
            unionid: '',
            nickname,
            loginBuffer,
            accessToken,
            refreshToken,
            loginType,
            expiresAt: Date.now() + expiresIn * 1000,
            expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { guid, qimei36: identity.qimei36 },
        };
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        if (!credential.refreshToken) {
            throw new ChannelExchangeError('appstore', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        const previous = {
            openid: credential.openid,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: (credential.loginType || 'WX').toUpperCase(),
        };
        let tokens = await requestTokenRefresh(previous, YYB_REFRESH_TOKEN_URL, 'pc_yyb_auth', AUTH_ACCESS_KEY, timeout);
        if (tokens.code === -109) {
            // -109 只是外层包装，官方 check_login 可能给出真实结论或直接轮换。
            tokens = await requestTokenRefresh(previous, YYB_CHECK_LOGIN_URL, 'pc_yyb', '', timeout);
        }
        if (tokens.code === -109) {
            tokens = await requestTokenRefresh(previous, SYZS_CHECK_LOGIN_URL, 'syzslogin', 'syzslogin', timeout);
        }
        if (tokens.code !== 0) {
            throw new ChannelExchangeError('appstore', 'refresh_token', 'credential response rejected', tokens.code);
        }
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        if (!accessToken) throw new ChannelExchangeError('appstore', 'refresh_token', 'response missing access_token');
        const rotated: ChannelCredential = {
            ...credential,
            accessToken,
            refreshToken,
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
        };
        if (ctx.onRotated) await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        return { ...rotated, loginBuffer, hostAppId };
    },
};
