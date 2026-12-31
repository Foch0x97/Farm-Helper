import crypto from 'node:crypto';
import { httpRequest, numericCode, parseJson } from './http';
import { exchangeCallback } from './oauth-callback';
import { newAppStoreGuid, resolveAppstoreQimei, subscribeOpener } from './appstore';
import type { LoginBufferIdentity } from './appstore';
import { isPcQimei36 } from './appstore-device';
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
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError, loginBufferHostAppId } from './types';

const OAUTH_APP_ID = 'wxef99873dbfab493c';
/** 手游助手是 Androws 重编译产物，宿主身份与应用宝相同。 */
const HOST_APP_ID = 'wxd44977328b36e647';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/syzslogin/syzs_oauth';
const CALLBACK_HOST = new URL(CALLBACK_URL).hostname;
/** 手游助手专用 WebSocket 激活端点：扫码与回调期间必须保持订阅登记与心跳在线，否则 syzs_oauth 返回 403 / -107。 */
export const SYZS_SUBSCRIBE_URL = 'wss://yybadaccessuse.3g.qq.com/syzs/subscribe';
const SCOPE = 'snsapi_login,snsapi_runtime_pcsdk';
const GUID_REGISTER_TIMEOUT_MS = 15_000;

/** 官方手游助手客户端版本与分发渠道号。 */
export const SYZS_CLIENT_VERSION = '6.10.7110.598';
export const SYZS_CLIENT_CHANNEL = '1000282146';
/** 官方手游助手客户端请求头。 */
export const SYZS_CLIENT_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0 CefView/1.0 (Windows; en-us) SYZSAppClient/${SYZS_CLIENT_VERSION} Safari/537.36`;
export const SYZS_QR_REFERER = 'https://pc.syzs.qq.com/';
export const SYZS_AUTH_REFERER = 'https://open.weixin.qq.com/';
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';

function deriveDeviceBytes(guid: string, label: string, length: number): Buffer {
    const clean = String(guid || '').trim().toLowerCase();
    const chunks: Buffer[] = [];
    let total = 0;
    for (let counter = 0; total < length; counter++) {
        const digest = crypto
            .createHash('sha256')
            .update(`yyb:gameassist-device:v1:${clean}:${label}:${counter}`)
            .digest();
        chunks.push(digest);
        total += digest.length;
    }
    return Buffer.concat(chunks, total).subarray(0, length);
}

function deriveDeviceHex(guid: string, label: string, chars: number): string {
    return deriveDeviceBytes(guid, label, Math.ceil(chars / 2)).toString('hex').slice(0, chars);
}

function deriveDeviceUuid(guid: string, label: string): string {
    const b = Buffer.from(deriveDeviceBytes(guid, label, 16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const hex = b.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** 按 guid 确定性派生手游助手官方 .qq.com 设备 Cookie 集合，避免回调 403 / -107 设备校验拒绝。 */
export function buildGameAssistDeviceCookies(guid: string, qimei36: string): Record<string, string> {
    const cleanGuid = String(guid || '').trim().toLowerCase();
    const cleanQimei = String(qimei36 || '').trim().toLowerCase();
    const out: Record<string, string> = {
        'yybClient-id': deriveDeviceUuid(cleanGuid, 'client-id'),
        nutty_uuid: deriveDeviceUuid(cleanGuid, 'nutty-uuid'),
        pgv_pvid: deriveDeviceHex(cleanGuid, 'pgv-pvid', 16),
        _qimei_uuid42: deriveDeviceHex(cleanGuid, 'qimei-uuid42', 42),
        _qimei_fingerprint: deriveDeviceHex(cleanGuid, 'qimei-fp', 32),
        _qimei_h38: deriveDeviceHex(cleanGuid, 'qimei-h38', 38),
        appid: OAUTH_APP_ID,
        login_from: 'platform_login',
        login_method: 'fast_login',
        channel: SYZS_CLIENT_CHANNEL,
        wx_sdk_version: '1.0.0.0',
        androws_version: SYZS_CLIENT_VERSION,
    };
    if (cleanGuid) {
        out.guid = cleanGuid;
        out.syzs_guid = cleanGuid;
        out.pcyyb_guid = cleanGuid;
    }
    if (cleanQimei) {
        out.qimei36 = cleanQimei;
    }
    return out;
}

function cleanCookieValue(value: unknown): string {
    return String(value || '').replace(/[\r\n;]/g, '');
}

/**
 * 手游助手专用 loginBuffer 换取：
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
        // 与应用宝共用 yybadaccess 网关：必须为独立 guid 经 snowflake cpt=1 实签 PC 3000 型 qimei36，
        // 否则 syzs_oauth 回调会被网关以 HTTP 403 / -105 拒绝。
        const guid = newAppStoreGuid();
        const qimei36 = await resolveAppstoreQimei(guid, GUID_REGISTER_TIMEOUT_MS, 'gameassist');
        const keepAlive = await subscribeOpener.current(
            SYZS_SUBSCRIBE_URL,
            guid,
            SYZS_CLIENT_UA,
            GUID_REGISTER_TIMEOUT_MS,
            'gameassist',
            qimei36,
        );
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
            cookies: buildGameAssistDeviceCookies(guid, qimei36),
            cookieDomain: CALLBACK_HOST,
            keepAlive,
        };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const guid = ctx.jar.get(CALLBACK_HOST, 'guid') || newAppStoreGuid();
        let qimei36 = String(ctx.jar.get(CALLBACK_HOST, 'qimei36') || '').trim().toLowerCase();
        if (!isPcQimei36(qimei36)) {
            qimei36 = await resolveAppstoreQimei(guid, Math.min(timeout, GUID_REGISTER_TIMEOUT_MS), 'gameassist');
        }
        const deviceCookies = buildGameAssistDeviceCookies(guid, qimei36);
        const existingCookies = ctx.jar.entries(CALLBACK_HOST);
        for (const [name, value] of Object.entries(deviceCookies)) {
            if (!existingCookies.has(name) || name === 'guid' || name === 'syzs_guid' || name === 'pcyyb_guid' || name === 'qimei36') {
                ctx.jar.set(CALLBACK_HOST, name, value);
            }
        }

        const params = new URLSearchParams({
            login_type: 'wx',
            domain: '1',
            syzs_prefix: '',
            code,
            state: ctx.state,
        });
        const officialHeaders: Record<string, string> = {
            'User-Agent': SYZS_CLIENT_UA,
            'Referer': SYZS_AUTH_REFERER,
            'Accept': BROWSER_ACCEPT,
            'Accept-Language': 'en-US,en;q=0.9',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Ch-Ua': '"Not(A:Brand";v="8", "Chromium";v="144"',
            'Sec-Ch-Ua-Mobile': '?0',
            'Sec-Ch-Ua-Platform': '"Windows"',
            'Sec-Fetch-Dest': 'iframe',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'same-site',
            'Priority': 'u=0, i',
        };

        // 回调前确保手游助手 /syzs/subscribe 订阅连接在线；若扫码期间断链则即时重连并在回调后关闭。
        let localKeepAlive: WsKeepAlive | undefined;
        if (!ctx.keepAlive?.isOpen()) {
            localKeepAlive = await subscribeOpener.current(
                SYZS_SUBSCRIBE_URL,
                guid,
                SYZS_CLIENT_UA,
                Math.min(timeout, GUID_REGISTER_TIMEOUT_MS),
                'gameassist',
                qimei36,
            );
        }

        let credential;
        try {
            credential = await exchangeCallback('gameassist', `${CALLBACK_URL}?${params.toString()}`, ctx.jar, officialHeaders, timeout, 'pc.syzs.qq.com');
        } finally {
            localKeepAlive?.close();
        }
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
            providerData: { guid, qimei36, scope: credential.scope },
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
        const renewed = accessToken !== credential.accessToken || refreshToken !== credential.refreshToken || tokens.expiresInProvided;
        const rotated: ChannelCredential = {
            ...credential,
            accessToken,
            refreshToken,
            loginType: 'WX',
            expiresIn: renewed ? tokens.expiresIn : credential.expiresIn,
            expiresAt: renewed ? Date.now() + tokens.expiresIn * 1000 : credential.expiresAt,
            observedAt: renewed ? Date.now() : credential.observedAt,
            providerData: { ...(credential.providerData || {}), refreshBusiness: SYZS_BUSINESS_ID },
        };
        if (renewed && ctx.onRotated) await ctx.onRotated(rotated);
        if (ctx.skipLoginBuffer) return rotated;
        const { loginBuffer, hostAppId } = await requestSyzsLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        return { ...rotated, loginBuffer, hostAppId };
    },
};
