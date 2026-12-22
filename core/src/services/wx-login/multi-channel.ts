import crypto from 'node:crypto';
import { appstoreChannel } from './channels/appstore';
import { seedDeviceCookies } from './channels/device-identity';
import { gameassistChannel } from './channels/gameassist';
import { CookieJar, httpRequest } from './channels/http';
import { request, WxLoginService } from './service';
import type { WxLoginSession } from './service';
import { fetchWxLoginBuffer, normalizeLoginChannel } from './credentials';
import { exchangePCMgrCode, PCMGR_HOST_APP_ID, PCMgrRejected } from './pcmgr';

const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';

function isValidJpeg(body: Buffer): boolean {
    return body.length >= 100 && body[0] === 0xFF && body[1] === 0xD8;
}

export class MultiChannelLoginService extends WxLoginService {
    async createQrSession(value?: unknown): Promise<{ session: WxLoginSession; qr: Buffer }> {
        const channel = normalizeLoginChannel(value);
        if (channel === 'yyb' || channel === 'gameassist') {
            const impl = channel === 'yyb' ? appstoreChannel : gameassistChannel;
            const oauth = await impl.buildOAuth();
            try {
                const jar = new CookieJar();
                if (oauth.cookies) {
                    if (oauth.cookieDomain) {
                        for (const [name, value] of Object.entries(oauth.cookies)) {
                            jar.set(oauth.cookieDomain, name, value);
                        }
                    } else {
                        seedDeviceCookies(jar, oauth.cookies);
                    }
                }
                const page = await httpRequest(oauth.url, jar, { headers: oauth.headers });
                const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
                if (page.status !== 200 || !uuid) {
                    throw new Error(`${impl.label}二维码生成失败（HTTP ${page.status}）`);
                }
                const image = await httpRequest(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, jar, { headers: oauth.headers });
                if (image.status !== 200 || !isValidJpeg(image.body)) {
                    throw new Error(`${impl.label}二维码图片无效`);
                }
                return {
                    session: {
                        channel,
                        cookies: new Map<string, string>(),
                        jar,
                        uuid,
                        oauthState: oauth.state,
                        requestHeaders: oauth.headers,
                        keepAlive: oauth.keepAlive,
                    },
                    qr: image.body,
                };
            } catch (error) {
                oauth.keepAlive?.close();
                throw error;
            }
        }
        const params = new URLSearchParams({
            appid: PCMGR_HOST_APP_ID,
            redirect_uri: 'https://security.guanjia.qq.com/login',
            response_type: 'code',
            scope: 'snsapi_login,snsapi_runtime_pcsdk',
            state: '233',
            self_redirect: 'true',
        });
        const cookies = new Map<string, string>();
        const page = await request(`https://open.weixin.qq.com/connect/qrconnect?${params}`, cookies);
        const uuid = /\/connect\/qrcode\/([^"'>\s]+)/.exec(page.body.toString('utf8'))?.[1];
        if (page.status !== 200 || !uuid) throw new Error('PCMgr 二维码生成失败');
        const image = await request(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, cookies);
        if (image.status !== 200 || !isValidJpeg(image.body)) throw new Error('PCMgr 二维码图片无效');
        return { session: { channel, clientGuid: crypto.randomBytes(16).toString('hex'), cookies, uuid }, qr: image.body };
    }

    async confirm(session: WxLoginSession): Promise<{ openid: string; loginBuffer: string }> {
        if (session.openid && session.loginBuffer) {
            return { openid: session.openid, loginBuffer: session.loginBuffer };
        }
        const channel = normalizeLoginChannel(session.channel);
        if (channel === 'yyb') {
            const oauthCode = session.oauthCode;
            if (!oauthCode) throw new Error('请先扫码并在手机上确认');
            // 一次性 OAuth code 在发起回调前即清空，防止重复提交被网关判失效。
            session.oauthCode = undefined;
            try {
                const credential = await appstoreChannel.exchange(oauthCode, {
                    jar: session.jar || new CookieJar(),
                    state: session.oauthState || '',
                    timeoutMs: 35_000,
                    keepAlive: session.keepAlive,
                });
                session.credentials = {
                    provider: 'yyb',
                    openid: credential.openid,
                    accessToken: credential.accessToken,
                    refreshToken: credential.refreshToken,
                };
                session.nickname = credential.nickname || undefined;
                session.openid = credential.openid;
                session.loginBuffer = credential.loginBuffer;
                session.cookies.clear();
                session.jar?.clear();
                return { openid: session.openid, loginBuffer: session.loginBuffer };
            } finally {
                session.keepAlive?.close();
                session.keepAlive = undefined;
            }
        }
        if (channel === 'gameassist') {
            const oauthCode = session.oauthCode;
            if (!oauthCode) throw new Error('请先扫码并在手机上确认');
            session.oauthCode = undefined;
            try {
                const credential = await gameassistChannel.exchange(oauthCode, {
                    jar: session.jar || new CookieJar(),
                    state: session.oauthState || '',
                    timeoutMs: 35_000,
                    keepAlive: session.keepAlive,
                });
                session.credentials = {
                    provider: 'gameassist',
                    openid: credential.openid,
                    accessToken: credential.accessToken,
                    refreshToken: credential.refreshToken,
                    gameassist: credential,
                };
                session.nickname = credential.nickname || undefined;
                session.openid = credential.openid;
                session.loginBuffer = credential.loginBuffer;
                session.cookies.clear();
                session.jar?.clear();
                return { openid: session.openid, loginBuffer: session.loginBuffer };
            } finally {
                session.keepAlive?.close();
                session.keepAlive = undefined;
            }
        }
        if (!session.oauthCode) throw new Error('请先扫码并在手机上确认');
        if (!session.credentials) {
            const pc = await exchangePCMgrCode(session.oauthCode, session.clientGuid!);
            session.credentials = { provider: 'pcmgr', openid: `pcmgr:${pc.accountId}`, accessToken: '', refreshToken: '', pcmgr: pc };
            session.nickname = pc.nickname;
        }
        // PCMgr newly issued keys may need a short propagation delay. Keep the
        // already issued credentials and retry only transient 20138/6, never OAuth.
        const deadline = Date.now() + 60000;
        for (;;) {
            try { session.loginBuffer = await fetchWxLoginBuffer(session.credentials); break; }
            catch (e) { if (channel !== 'pcmgr' || !(e instanceof PCMgrRejected) || e.command !== 20138 || e.code !== 6 || Date.now() >= deadline) throw e; await new Promise(resolve => setTimeout(resolve, 5000)); }
        }
        session.openid = session.credentials.openid; session.cookies.clear(); session.oauthCode = undefined;
        return { openid: session.openid, loginBuffer: session.loginBuffer! };
    }
}
