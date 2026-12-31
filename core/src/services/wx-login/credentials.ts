import { gameassistChannel } from './channels/gameassist';
import { ChannelExchangeError, type ChannelCredential } from './channels/types';
import { CookieJar } from './channels/http';
import crypto from 'node:crypto';
import { fetchPCMgrBuffer, renewPCMgr, validatePCMgr } from './pcmgr';
import type { PCMgrCredentials } from './pcmgr';

export type LoginChannel = 'yyb' | 'pcmgr' | 'gameassist';
export function normalizeLoginChannel(value?: unknown): LoginChannel {
    if (value === undefined || value === '' || value === 'yyb') return 'yyb';
    if (value === 'pcmgr' || value === 'gameassist') return value;
    throw new Error('不支持的微信授权渠道');
}

export interface WxCredentials {
    provider?: LoginChannel;
    pcmgr?: PCMgrCredentials;
    gameassist?: ChannelCredential;
    openid: string;
    accessToken: string;
    refreshToken: string;
}

export class WxAuthorizationExpired extends Error {
    wxStage?: string;
    wxCode: number | null;
    constructor(message = '微信授权已失效，请重新扫码', details: { wxStage?: string; wxCode?: number | null } = {}) {
        super(message);
        this.name = 'WxAuthorizationExpired';
        this.wxStage = details.wxStage;
        this.wxCode = details.wxCode ?? null;
    }
}

export class WxCredentialStageError extends Error {
    wxStage: string;
    wxCode: number | null;
    constructor(message: string, wxStage: string, wxCode: number | null = null) {
        super(message);
        this.name = 'WxCredentialStageError';
        this.wxStage = wxStage;
        this.wxCode = wxCode;
    }
}

export function extractWxErrorDiagnostics(error: unknown): { stage: string | null; code: number | null } {
    const source = (error && typeof error === 'object') ? error as any : {};
    const rawStage = source.wxStage ?? source.stage;
    const stage = typeof rawStage === 'string' && rawStage ? rawStage.toLowerCase() : null;
    const rawCode = source.wxCode ?? source.code;
    let code: number | null = (typeof rawCode === 'number' || (typeof rawCode === 'string' && /^-?\d+$/.test(rawCode)))
        && Number.isSafeInteger(Number(rawCode)) ? Number(rawCode) : null;
    if (code === null) {
        const msg = String(source.message ?? error ?? '');
        const match = msg.match(/(?:code\s*=|代码\s*)(-?\d+)\b/i);
        if (match) code = Number(match[1]);
    }
    return { stage, code };
}

function mapChannelError(error: unknown, fallbackStage: string): Error {
    if (error instanceof WxAuthorizationExpired || error instanceof WxCredentialStageError) {
        return error;
    }
    if (error instanceof ChannelExchangeError) {
        const stage = error.stage || fallbackStage;
        if (error.code !== null && Number.isFinite(error.code) && error.code !== 0) {
            if (stage === 'login_buffer' && error.code === -101) {
                return new WxCredentialStageError(`换取登录票据被拒（代码 ${error.code}）`, 'login_buffer', error.code);
            }
            return new WxAuthorizationExpired(`微信授权已失效（代码 ${error.code}），请重新扫码`, { wxStage: stage, wxCode: error.code });
        }
        if (/HTTP\s+401\b/i.test(error.message)) {
            return new WxAuthorizationExpired('微信授权已失效，请重新扫码', { wxStage: stage, wxCode: 401 });
        }
        if (/empty token/i.test(error.message)) {
            return new WxAuthorizationExpired('微信授权已失效，请重新扫码', { wxStage: stage, wxCode: null });
        }
        return new WxCredentialStageError(error.message || '微信授权服务暂时不可用', stage, null);
    }
    return new WxCredentialStageError(error instanceof Error ? error.message : '微信授权服务暂时无法连接', fallbackStage, null);
}

export function hasSavedAuthorization(c?: WxCredentials): boolean {
    if (!c) return false;
    if (c.provider === 'gameassist') return !!c.gameassist && c.gameassist.provider === 'gameassist' && c.gameassist.openid === c.openid && !!c.gameassist.accessToken && !!c.gameassist.refreshToken;
    if (c.provider === 'pcmgr') { try { validatePCMgr(c.pcmgr!); return c.openid === `pcmgr:${c.pcmgr!.accountId}`; } catch { return false; } }
    return (!c.provider || c.provider === 'yyb') && !!c.openid && !!c.accessToken && !!c.refreshToken;
}

const BASE = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/';
const ACCESS_KEY = 'wgrdg373hy26ww2';

// This uses the same YYB endpoints already used by the upstream QR login flow.
// Never include response bodies/tokens in errors: errors can reach panel logs.
async function signedRequest(endpoint: string, value: unknown, cookies?: WxCredentials, stage = 'refresh_token'): Promise<any> {
    const body = JSON.stringify(value);
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(1000, 10000));
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Ual-Access-Businessid': 'pc_yyb_auth',
        'Ual-Access-Timestamp': timestamp,
        'Ual-Access-Nonce': nonce,
        'Ual-Access-Signature': crypto.createHash('md5').update(`${body}${timestamp}${ACCESS_KEY}${nonce}`).digest('hex'),
    };
    if (cookies) headers.Cookie = `openid=${cookies.openid}; accesstoken=${cookies.accessToken}; refreshtoken=${cookies.refreshToken}`;
    let response: Response;
    try {
        response = await fetch(BASE + endpoint, { method: 'POST', body, headers, redirect: 'error', signal: AbortSignal.timeout(35000) });
    } catch { throw new WxCredentialStageError('微信授权服务暂时无法连接', stage, null); }
    // HTTP 403 可能是上游临时风控/网关拒绝，不直接注销已保存凭据；仅 401 或明确业务拒绝视为授权失效。
    if (response.status === 401) throw new WxAuthorizationExpired('微信授权已失效，请重新扫码', { wxStage: stage, wxCode: 401 });
    if (!response.ok) throw new WxCredentialStageError(`微信授权服务暂时不可用 (HTTP ${response.status})`, stage, response.status);
    let data: any;
    try { data = await response.json(); } catch { throw new WxCredentialStageError('微信授权服务响应格式异常', stage, null); }
    if (data.code === undefined || !Number.isFinite(Number(data.code))) throw new WxCredentialStageError('微信授权服务响应缺少状态码', stage, null);
    const code = Number(data.code);
    if (code !== 0) {
        // login_buffer 阶段的 -101 可能是令牌刚轮换后的瞬时拒绝，保留结构化诊断交由上层累计三次再升级为要求重扫。
        if (stage === 'login_buffer' && code === -101) {
            throw new WxCredentialStageError(`换取登录票据被拒（代码 ${code}）`, 'login_buffer', code);
        }
        throw new WxAuthorizationExpired(`微信授权已失效（代码 ${code}），请重新扫码`, { wxStage: stage, wxCode: code });
    }
    return data;
}

export async function refreshWxCredentials(credentials: WxCredentials, onRotated?: (value: WxCredentials) => Promise<void> | void): Promise<WxCredentials> {
    if (credentials.provider === 'gameassist') {
        if (!hasSavedAuthorization(credentials)) throw new WxAuthorizationExpired();
        try {
            const refreshed = await gameassistChannel.refresh!(credentials.gameassist!, {
                jar: new CookieJar(),
                state: '',
                timeoutMs: 35000,
                skipLoginBuffer: true,
                onRotated: onRotated ? value => onRotated({ ...credentials, gameassist: value, accessToken: value.accessToken, refreshToken: value.refreshToken }) : undefined,
            });
            return { ...credentials, gameassist: refreshed, accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken };
        } catch (error) {
            throw mapChannelError(error, 'refresh_token');
        }
    }
    if (credentials.provider === 'pcmgr') {
        if (!hasSavedAuthorization(credentials)) throw new WxAuthorizationExpired();
        return { ...credentials, pcmgr: await renewPCMgr(credentials.pcmgr!) };
    }
    normalizeLoginChannel(credentials.provider);
    if (!credentials.openid || !credentials.accessToken || !credentials.refreshToken) throw new WxAuthorizationExpired();
    const data = await signedRequest('pcyyb_refresh_token_auth', {
        userInfo: { openId: credentials.openid, refreshToken: credentials.refreshToken, accessToken: credentials.accessToken, loginType: 'WX' },
    }, undefined, 'refresh_token');
    const info = data.user_info;
    if (typeof info?.access_token !== 'string' || !info.access_token) throw new Error('微信授权刷新未返回有效凭据');
    return { ...credentials, accessToken: info.access_token, refreshToken: info.refresh_token || credentials.refreshToken };
}

export async function fetchWxLoginBuffer(credentials: WxCredentials): Promise<string> {
    if (credentials.provider === 'gameassist') {
        if (!hasSavedAuthorization(credentials)) throw new WxAuthorizationExpired();
        const { requestSyzsLoginBuffer } = await import('./channels/gameassist');
        try {
            return (await requestSyzsLoginBuffer(credentials.gameassist!, 35000)).loginBuffer;
        } catch (error) {
            throw mapChannelError(error, 'login_buffer');
        }
    }
    if (credentials.provider === 'pcmgr') {
        if (!hasSavedAuthorization(credentials)) throw new WxAuthorizationExpired();
        return fetchPCMgrBuffer(credentials.pcmgr!);
    }
    normalizeLoginChannel(credentials.provider);
    const data = await signedRequest('pcyyb_get_wx_login_buffer_auth', {
        extInfo: {
            listS: { unionid: { value: [credentials.openid] }, user_id: { value: [credentials.openid] }, access_token: { value: [credentials.accessToken] } },
            listI: { user_type: { value: [0] } },
        },
    }, credentials, 'login_buffer');
    const buffer = data?.ext_info?.list_s?.login_buffer?.value?.[0];
    if (typeof buffer !== 'string' || !buffer) throw new Error('微信授权刷新未返回登录状态');
    return buffer;
}
