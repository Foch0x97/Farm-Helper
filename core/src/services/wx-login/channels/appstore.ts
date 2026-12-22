import crypto from 'node:crypto';
import { httpRequest, numericCode, parseJson } from './http';
import { exchangeCallback } from './oauth-callback';
import {
    AUTH_ACCESS_KEY,
    requestTokenRefresh,
    SYZS_CHECK_LOGIN_URL,
    YYB_CHECK_LOGIN_URL,
    YYB_REFRESH_TOKEN_URL,
} from './credentials';
import {
    APPSTORE_REFERER,
    APPSTORE_USER_AGENT,
    appstoreQimeiMinter,
    isPcQimei36,
    openAppstoreSubscribe,
    openSyzsSubscribe,
    resolveEnvAppstoreQimei36,
} from './appstore-device';
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';
import type { WsKeepAlive } from './ws';
import { openWsPingKeepAlive } from './ws';

/** 应用宝宿主与小游戏运行时身份。 */
export const APPSTORE_APP_ID = 'wxd44977328b36e647';
const YYB_HOST = 'https://yybadaccess.3g.qq.com';
const YYB_HOSTNAME = new URL(YYB_HOST).hostname;
const CALLBACK_URL = `${YYB_HOST}/pc_yyb/pcyyb_oauth`;
const LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
const USER_INFO_URL = `${YYB_HOST}/pc_yyb/pcyyb_get_user_info`;
/** 桌面客户端的 WebSocket 激活端点：扫码与回调期间必须保持订阅登记与心跳在线，否则返回 403 / -105 或 -107。
 *  wss 主机是 yybadaccessuse（多一个 use），与 HTTP 的 yybadaccess 不是同一个主机。 */
export const APPSTORE_SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe';
/** 官方应用宝客户端请求头（对齐 YYB-Go-Enhanced v0.3.26+）。 */
export const YYB_CLIENT_UA = APPSTORE_USER_AGENT;
export const YYB_QR_REFERER = 'https://pc.yyb.qq.com/';
export const WEIXIN_REFERER = APPSTORE_REFERER;
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
/** 官方网页脚本里的 Ual-Access 签名口令，非用户凭据。 */
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';
const GUID_REGISTER_TIMEOUT_MS = 15_000;

/** 32 位小写十六进制 UUIDv4 guid，与桌面客户端形态一致。 */
export function newAppStoreGuid(): string {
    const bytes = crypto.randomBytes(16);
    bytes[6] = (bytes[6] & 0x0F) | 0x40;
    bytes[8] = (bytes[8] & 0x3F) | 0x80;
    return bytes.toString('hex');
}

export async function resolveAppstoreQimei(
    guid: string,
    timeoutMs = GUID_REGISTER_TIMEOUT_MS,
    provider: 'appstore' | 'gameassist' = 'appstore',
): Promise<string> {
    const envQimei = resolveEnvAppstoreQimei36();
    if (envQimei) return envQimei;
    try {
        const minted = await appstoreQimeiMinter.current(guid, timeoutMs);
        if (!isPcQimei36(minted?.qimei36)) {
            throw new Error('snowflake 未返回有效的 PC 型 qimei36');
        }
        return minted.qimei36;
    } catch (error) {
        const reason = String((error as any)?.message || error).slice(0, 140);
        throw new ChannelExchangeError(provider, 'qimei_mint', reason);
    }
}

/**
 * 建立并持续保活 subscribe WebSocket：
 * - 应用宝携带 guid + PC 型 qimei36，按 type=1 登记 -> PING(type=2) + type=5 属性上报 -> PONG 建链；
 * - 手游助手继续沿用原有 PING 保活握手。
 */
export async function openChannelSubscribe(
    url: string,
    guid: string,
    ua: string,
    timeoutMs = GUID_REGISTER_TIMEOUT_MS,
    provider: 'appstore' | 'gameassist' = 'appstore',
    qimei36?: string,
): Promise<WsKeepAlive> {
    const payload = JSON.stringify({ guid, type: 2 });
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            if (provider === 'appstore' && qimei36) {
                return await openAppstoreSubscribe(url, guid, qimei36, ua, timeoutMs);
            }
            if (provider === 'gameassist' && qimei36) {
                return await openSyzsSubscribe(url, guid, qimei36, ua, timeoutMs);
            }
            return await openWsPingKeepAlive(url, payload, timeoutMs, { 'User-Agent': ua });
        } catch (error) {
            lastError = error;
            if (attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, 300));
            }
        }
    }
    const label = provider === 'gameassist' ? '手游助手' : '应用宝';
    const reason = /timed out|timeout|超时/i.test(String((lastError as any)?.message || lastError))
        ? `${label}设备 guid 保活注册超时，请检查网络后重试`
        : `${label}设备 guid 保活注册失败: ${String((lastError as any)?.message || lastError).slice(0, 120)}`;
    throw new ChannelExchangeError(provider, 'guid_register', reason);
}

/** 可注入的 subscribe 建链入口：运行时走真实订阅登记保活，测试里替换成桩。 */
export const subscribeOpener: {
    current: (
        url: string,
        guid: string,
        ua: string,
        timeoutMs?: number,
        provider?: 'appstore' | 'gameassist',
        qimei36?: string,
    ) => Promise<WsKeepAlive>;
} = {
    current: (url, guid, ua, timeoutMs, provider, qimei36) => openChannelSubscribe(url, guid, ua, timeoutMs, provider, qimei36),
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

/**
 * 应用宝渠道（对齐 YYB-Go-Enhanced v0.3.26+）：
 * 1. 每次扫码生成独立 32 位 UUIDv4 guid，经 snowflake cpt=1 签发绑定该 guid 的 PC 型 qimei36；
 * 2. 经 wss://yybadaccessuse.3g.qq.com/pcyyb/subscribe 完成 type=1 登记、PING(type=2) 与 type=5 设备属性上报并持续保活；
 * 3. 回调首跳只向 yybadaccess.3g.qq.com 发送官方 YYBAppClient UA、Referer 与 guid/qimei36 Cookie，不向微信页或 302 跳转泄漏设备 Cookie。
 */
export const appstoreChannel: ScanChannel = {
    id: 'appstore',
    label: '应用宝',
    description: '微信扫码 · 需小游戏权限',
    hostAppId: APPSTORE_APP_ID,
    canRefresh: true,

    async buildOAuth(): Promise<OAuthSpec> {
        const guid = newAppStoreGuid();
        const qimei36 = await resolveAppstoreQimei(guid, GUID_REGISTER_TIMEOUT_MS);
        const keepAlive = await subscribeOpener.current(
            APPSTORE_SUBSCRIBE_URL,
            guid,
            YYB_CLIENT_UA,
            GUID_REGISTER_TIMEOUT_MS,
            'appstore',
            qimei36,
        );
        const params = new URLSearchParams({
            appid: APPSTORE_APP_ID,
            redirect_uri: `${CALLBACK_URL}?login_type=WX`,
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            response_type: 'code',
            state: guid,
            fast_login: '1',
            self_redirect: 'true',
        });
        return {
            url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`,
            state: guid,
            headers: {
                'User-Agent': YYB_CLIENT_UA,
                'Referer': YYB_QR_REFERER,
                'Accept': BROWSER_ACCEPT,
            },
            cookies: { guid, qimei36 },
            cookieDomain: YYB_HOSTNAME,
            keepAlive,
        };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const guid = ctx.state || newAppStoreGuid();
        let qimei36 = ctx.jar.get(YYB_HOSTNAME, 'qimei36') || '';
        if (!isPcQimei36(qimei36)) {
            qimei36 = await resolveAppstoreQimei(guid, Math.min(timeout, GUID_REGISTER_TIMEOUT_MS));
        }
        // 只在 yybadaccess.3g.qq.com 精确域名写入 guid 与 qimei36，避免跨到 302 跳转目标域。
        ctx.jar.set(YYB_HOSTNAME, 'guid', guid);
        ctx.jar.set(YYB_HOSTNAME, 'qimei36', qimei36);

        const params = new URLSearchParams({ login_type: 'WX', code, state: guid });
        const officialHeaders: Record<string, string> = {
            'User-Agent': YYB_CLIENT_UA,
            'Referer': WEIXIN_REFERER,
            'Accept': BROWSER_ACCEPT,
            'Accept-Language': 'en-US,en;q=0.9',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'cross-site',
            'Sec-Fetch-User': '?1',
        };

        // 回调前确保该 guid+qimei36 的 subscribe 订阅连接在线；若等待扫码期间断开则即时重连并在回调后释放。
        let localKeepAlive: WsKeepAlive | undefined;
        if (!ctx.keepAlive?.isOpen()) {
            localKeepAlive = await subscribeOpener.current(
                APPSTORE_SUBSCRIBE_URL,
                guid,
                YYB_CLIENT_UA,
                Math.min(timeout, GUID_REGISTER_TIMEOUT_MS),
                'appstore',
                qimei36,
            );
        }

        let credential;
        try {
            credential = await exchangeCallback('appstore', `${CALLBACK_URL}?${params.toString()}`, ctx.jar, officialHeaders, timeout, 'pc.yyb.qq.com');
        } finally {
            localKeepAlive?.close();
        }
        const { openid, accessToken, refreshToken, loginType, expiresIn, expiresAt } = credential;
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid, accessToken, refreshToken }, timeout);
        const nickname = credential.nickname || await fetchNickname(openid, accessToken, guid, timeout);
        return {
            provider: 'appstore',
            openid,
            unionid: '',
            nickname,
            loginBuffer,
            accessToken,
            refreshToken,
            loginType,
            expiresAt,
            expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { guid, qimei36, scope: credential.scope },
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
