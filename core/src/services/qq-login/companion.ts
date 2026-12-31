import crypto from 'node:crypto';
import fs from 'node:fs';
import { isNumericLoginError } from '../../utils/login-code';
import { renderQrSvg } from '../../utils/qr-svg';
import type { QqLoginTask, QqLoginTaskStatus, QqMiniappLoginResult } from './service';

const axios = require('axios').default;

export const QQ_MINIAPP_APP_ID = '1112386029';
const DEFAULT_TOKEN_FILE = '/app/napcat-auth/token';
const DEFAULT_WEBUI_URL = 'http://napcat:6099/api';
const DEFAULT_OPENAUTH_URL = 'http://napcat:6099/plugin/qq-miniapp-openauth/api';
const REQUEST_TIMEOUT_MS = 30_000;
const TASK_TTL_MS = 180_000;

export interface CompanionProbeResult {
    ok: boolean;
    tokenPresent: boolean;
    webUiReachable: boolean;
    pluginLoaded: boolean;
    pluginReady: boolean;
    loggedIn: boolean;
    webUiUrl: string;
    message: string;
}

interface InternalTask {
    id: string;
    status: QqLoginTaskStatus | 'cleaning' | 'cleanup_failed';
    qrImage: string;
    expiresAt: number;
    user?: { uin?: string; nickname?: string };
    result?: QqMiniappLoginResult;
    loginError?: string;
    cleanupPromise?: Promise<void>;
    codePromise?: Promise<QqMiniappLoginResult>;
}

interface CompanionDeps {
    http?: any;
    readToken?: () => string;
    webUiUrl?: () => string;
    openAuthUrl?: () => string;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    encodeQr?: (payload: string) => string;
}

function defaultReadToken(): string {
    const tokenFile = String(process.env.NAPCAT_TOKEN_FILE || DEFAULT_TOKEN_FILE).trim();
    if (!tokenFile) return '';
    try {
        return fs.readFileSync(tokenFile, 'utf8').trim();
    } catch {
        return '';
    }
}

function defaultWebUiUrl(): string {
    return String(process.env.NAPCAT_WEBUI_URL || DEFAULT_WEBUI_URL).trim().replace(/\/+$/, '');
}

function defaultOpenAuthUrl(): string {
    return String(process.env.NAPCAT_OPENAUTH_URL || DEFAULT_OPENAUTH_URL).trim().replace(/\/+$/, '');
}

function defaultEncodeQr(payload: string): string {
    const svg = renderQrSvg(payload).replace('二次验证二维码', 'QQ登录二维码');
    return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function normalizePayload(value: any): any {
    if (!value || typeof value !== 'object') return {};
    return {
        ...value,
        ...(value.data && typeof value.data === 'object' ? value.data : {}),
        ...(value.result && typeof value.result === 'object' ? value.result : {}),
        ...(value.data?.result && typeof value.data.result === 'object' ? value.data.result : {}),
    };
}

function hasQqSession(state: any): boolean {
    return state?.isLogin === true || state?.isOffline === true;
}

function formatQrImage(raw: unknown, encodeQr: (payload: string) => string): string {
    const value = String(raw || '').trim();
    if (!value) return '';
    if (/^data:image\/(?:png|jpeg|jpg|webp|svg\+xml);base64,/i.test(value)) return value;
    if (/^[a-z0-9+/]+={0,2}$/i.test(value) && value.length > 128) return `data:image/png;base64,${value}`;
    return encodeQr(value);
}

export function createCompanionQqLoginService(deps: CompanionDeps = {}) {
    const http = deps.http || axios;
    const readToken = deps.readToken || defaultReadToken;
    const getWebUiUrl = deps.webUiUrl || defaultWebUiUrl;
    const getOpenAuthUrl = deps.openAuthUrl || defaultOpenAuthUrl;
    const now = deps.now || Date.now;
    const sleep = deps.sleep || ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    const encodeQr = deps.encodeQr || defaultEncodeQr;

    let webUiCredential = '';
    let activeTask: InternalTask | undefined;
    let creatingTask = false;

    function requireToken(): string {
        const token = String(readToken() || '').trim();
        if (!token) {
            throw new Error('未检测到 Docker 伴生 NapCat 共享凭据，请先通过 docker compose --profile napcat up -d --build 启动伴生容器');
        }
        return token;
    }

    async function webUiLogin(force = false): Promise<string> {
        if (webUiCredential && !force) return webUiCredential;
        const token = requireToken();
        const hash = crypto.createHash('sha256').update(`${token}.napcat`).digest('hex');
        let response;
        try {
            response = await http.post(`${getWebUiUrl()}/auth/login`, { hash }, {
                timeout: REQUEST_TIMEOUT_MS,
                maxRedirects: 0,
                validateStatus: (s: number) => s >= 200 && s < 500,
                headers: { 'Content-Type': 'application/json' },
            });
        } catch {
            throw new Error('无法连接 Docker 伴生 NapCat 容器，请确认容器已运行且在同一 Docker 网络');
        }
        const body = normalizePayload(response?.data);
        const credential = String(body.Credential || body.credential || '').trim();
        if (response?.status !== 200 || !credential) {
            throw new Error('Docker 伴生 NapCat WebUI 认证失败，请检查共享凭据是否同步');
        }
        webUiCredential = credential;
        return credential;
    }

    async function requestWebUI(endpointPath: string, body: Record<string, unknown> = {}, allowRetry = true): Promise<any> {
        const credential = await webUiLogin(false);
        let response;
        try {
            response = await http.post(`${getWebUiUrl()}${endpointPath}`, body, {
                timeout: REQUEST_TIMEOUT_MS,
                maxRedirects: 0,
                validateStatus: (s: number) => s >= 200 && s < 500,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${credential}`,
                },
            });
        } catch {
            throw new Error('无法连接 Docker 伴生 NapCat 容器，请检查容器状态');
        }

        const data = response?.data;
        const msg = String(data?.message || data?.error || '');
        if ((response?.status === 401 || /unauthorized|credential|凭证|认证/i.test(msg)) && allowRetry) {
            webUiCredential = '';
            await webUiLogin(true);
            return requestWebUI(endpointPath, body, false);
        }
        if (response?.status !== 200 || (data?.code !== undefined && Number(data.code) !== 0)) {
            throw new Error(msg || 'Docker 伴生 NapCat 接口返回异常');
        }
        return normalizePayload(data);
    }

    async function restartNapCatAndWait(): Promise<void> {
        await requestWebUI('/QQLogin/RestartNapCat', {}).catch(() => undefined);
        for (let i = 0; i < 20; i++) {
            await sleep(i === 0 ? 800 : 250);
            try {
                const state = await requestWebUI('/QQLogin/CheckLoginStatus', {});
                if (!hasQqSession(state)) return;
            } catch {
                // Container is restarting.
            }
        }
    }

    async function isOpenAuthSessionActive(): Promise<boolean> {
        const token = String(readToken() || '').trim();
        if (!token) return false;
        try {
            const health = await http.get(`${getOpenAuthUrl()}/status`, {
                timeout: 5_000,
                maxRedirects: 0,
                validateStatus: () => true,
                headers: { Authorization: `Bearer ${token}` },
            });
            if (health?.status === 200 && health.data?.ok === true) {
                return Boolean(health.data?.ready === true || String(health.data?.uin || '').trim());
            }
        } catch {
            // OpenAuth plugin may not be loaded prior to login.
        }
        return false;
    }

    async function logoutSession(): Promise<void> {
        const token = String(readToken() || '').trim();
        await requestWebUI('/QQLogin/SetQuickLoginQQ', { uin: '' }).catch(() => undefined);
        if (token) {
            try {
                await http.post(`${getOpenAuthUrl()}/logout`, {}, {
                    timeout: 10_000,
                    maxRedirects: 0,
                    validateStatus: () => true,
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                    },
                });
            } catch {
                // Fallback to status check / restart below.
            }
        }
        await sleep(250);
        try {
            const state = await requestWebUI('/QQLogin/CheckLoginStatus', {});
            if (!hasQqSession(state) && !(await isOpenAuthSessionActive())) return;
        } catch {
            // Continue to restart fallback.
        }
        await restartNapCatAndWait();
    }

    async function clearStaleSession(): Promise<void> {
        let hadSession = false;
        try {
            const state = await requestWebUI('/QQLogin/CheckLoginStatus', {});
            hadSession = hasQqSession(state);
        } catch (error: any) {
            if (/QQ Is Logined/i.test(String(error?.message || ''))) {
                hadSession = true;
            }
        }
        if (!hadSession) {
            hadSession = await isOpenAuthSessionActive();
        }
        if (!hadSession) return;

        await logoutSession();
        // 二次核验：防止旧 QQ 会话未彻底注销导致连续扫码误登上一位 QQ
        let stillLoggedIn = false;
        try {
            const verify = await requestWebUI('/QQLogin/CheckLoginStatus', {});
            stillLoggedIn = hasQqSession(verify);
        } catch (error: any) {
            if (/QQ Is Logined/i.test(String(error?.message || ''))) stillLoggedIn = true;
        }
        if (!stillLoggedIn) {
            stillLoggedIn = await isOpenAuthSessionActive();
        }
        if (stillLoggedIn) {
            throw new Error('上一位 QQ 会话尚未注销完成，为避免串号请稍后重试');
        }
    }

    function toPublicTask(task: InternalTask): QqLoginTask {
        const publicStatus: QqLoginTaskStatus = (task.status === 'cleaning' || task.status === 'cleanup_failed')
            ? 'confirmed'
            : task.status;
        return {
            taskId: task.id,
            status: publicStatus,
            qrImage: task.qrImage,
            expiresAt: task.expiresAt,
            ...(task.loginError ? { loginError: task.loginError } : {}),
        };
    }

    async function createLoginTask(): Promise<QqLoginTask> {
        requireToken();
        if (creatingTask) {
            throw new Error('伴生 NapCat 正在创建二维码，请稍后重试');
        }
        creatingTask = true;
        try {
            if (activeTask) {
                if (activeTask.status === 'cleaning') {
                    if (activeTask.cleanupPromise) {
                        await Promise.race([activeTask.cleanupPromise, sleep(8_000)]);
                    }
                    if (activeTask && activeTask.status === 'cleaning') {
                        throw new Error('上一位 QQ 会话正在清理，请稍后再试');
                    }
                }
                if (activeTask && activeTask.status === 'cleanup_failed') {
                    await restartNapCatAndWait();
                    activeTask = undefined;
                } else if (activeTask && activeTask.expiresAt > now() && (activeTask.status === 'waiting_scan' || activeTask.status === 'scanned')) {
                    throw new Error('伴生 NapCat 正在进行其他扫码任务，请稍后重试');
                }
            }

            webUiCredential = '';
            await clearStaleSession();

            await requestWebUI('/QQLogin/RefreshQRcode', {}).catch(() => undefined);
            await sleep(250);

            let result;
            try {
                result = await requestWebUI('/QQLogin/GetQQLoginQrcode', {});
            } catch (error: any) {
                if (/QQ Is Logined/i.test(String(error?.message || ''))) {
                    await logoutSession();
                    await requestWebUI('/QQLogin/RefreshQRcode', {}).catch(() => undefined);
                    await sleep(250);
                    result = await requestWebUI('/QQLogin/GetQQLoginQrcode', {});
                } else {
                    throw error;
                }
            }

            const rawQr = result.qrcode || result.qrCode || result.qrUrl || result.qr_url || result.image || result.base64;
            const qrImage = formatQrImage(rawQr, encodeQr);
            if (!qrImage) {
                throw new Error('Docker 伴生 NapCat 未返回登录二维码');
            }

            const task: InternalTask = {
                id: crypto.randomBytes(24).toString('hex'),
                status: 'waiting_scan',
                qrImage,
                expiresAt: now() + TASK_TTL_MS,
            };
            activeTask = task;
            return toPublicTask(task);
        } finally {
            creatingTask = false;
        }
    }

    async function queryLoginStatus(taskId: string): Promise<QqLoginTask> {
        const id = String(taskId || '').trim();
        if (!id || !activeTask || activeTask.id !== id || activeTask.expiresAt <= now()) {
            throw new Error('二维码已失效，请重新获取');
        }
        if (activeTask.result || activeTask.status === 'confirmed') {
            return { ...toPublicTask(activeTask), qrImage: '' };
        }

        const state = await requestWebUI('/QQLogin/CheckLoginStatus', {});
        const text = `${state.status || ''} ${state.message || ''}`.toLowerCase();

        if (state.isLogin === true) {
            activeTask.loginError = undefined;
            activeTask.status = 'confirmed';
            try {
                const info = await requestWebUI('/QQLogin/GetQQLoginInfo', {});
                const nickname = String(info.nick || info.nickname || info.nickName || '').trim().slice(0, 100);
                const uin = String(info.uin || info.user_id || info.qq || '').trim();
                activeTask.user = { uin, nickname };
            } catch {
                // Profile lookup is optional.
            }
            return { ...toPublicTask(activeTask), qrImage: '' };
        }
        const loginError = String(state.loginError || state.login_error || '').trim().replace(/\s+/g, ' ').slice(0, 300);
        activeTask.loginError = loginError || undefined;
        if (/scanned|待确认|等待确认/.test(text)) {
            activeTask.status = 'scanned';
        } else if (/expired|timeout|过期|失效/.test(text)) {
            activeTask.status = 'expired';
        }
        return { ...toPublicTask(activeTask), qrImage: '' };
    }

    async function getMiniappCode(taskId: string): Promise<QqMiniappLoginResult> {
        const id = String(taskId || '').trim();
        if (!id || !activeTask || activeTask.id !== id || activeTask.expiresAt <= now()) {
            throw new Error('二维码已失效，请重新获取');
        }
        if (activeTask.result) return activeTask.result;
        if (activeTask.codePromise) return activeTask.codePromise;
        if (activeTask.status !== 'confirmed') {
            throw new Error('QQ 登录尚未确认，请先完成扫码确认');
        }

        const current = activeTask;
        const requestPromise = (async (): Promise<QqMiniappLoginResult> => {
            const token = requireToken();
            const openAuthBase = getOpenAuthUrl();

            let ready = false;
            for (let i = 0; i < 30; i++) {
                try {
                    const health = await http.get(`${openAuthBase}/status`, {
                        timeout: 5_000,
                        maxRedirects: 0,
                        validateStatus: () => true,
                        headers: { Authorization: `Bearer ${token}` },
                    });
                    if (health?.status === 200 && health.data?.ok === true && health.data?.ready === true) {
                        ready = true;
                        break;
                    }
                } catch {
                    // Wait for NTQQ NodeMiscService readiness after QR confirmation.
                }
                await sleep(400);
            }

            if (!ready) {
                throw new Error('QQ 已确认登录，但伴生 NapCat OpenAuth 插件尚未就绪，请稍后重试');
            }

            let response;
            try {
                const miniappPayload: Record<string, unknown> = {
                    appId: QQ_MINIAPP_APP_ID,
                    interactive: true,
                };
                const expectedUin = String(current.user?.uin || '').trim();
                if (expectedUin) miniappPayload.uin = expectedUin;
                response = await http.post(`${openAuthBase}/miniapp`, miniappPayload, {
                    timeout: REQUEST_TIMEOUT_MS,
                    maxRedirects: 0,
                    validateStatus: () => true,
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                    },
                });
            } catch {
                throw new Error('伴生 NapCat OpenAuth 取码请求失败，请检查容器状态');
            }

            const data = response?.data;
            if (response?.status === 409 || data?.needsRescan === true) {
                throw new Error('NapCat 登录会话与本次扫码账号不一致，请重新获取二维码扫码');
            }
            const code = String(data?.code || '').trim();
            if (response?.status !== 200 || data?.ok !== true || !code || isNumericLoginError(code) || code.length > 4096 || /[\r\n\0]/.test(code)) {
                throw new Error('伴生 NapCat 未返回有效的小程序授权 Code');
            }

            const nickname = String(data?.nickname || current.user?.nickname || '').trim().slice(0, 100);
            const result: QqMiniappLoginResult = nickname ? { code, nickname } : { code };
            current.result = result;

            // Tear down temporary QQ session asynchronously so the single companion slot is clean for subsequent logins.
            current.status = 'cleaning';
            current.cleanupPromise = logoutSession()
                .then(() => {
                    if (activeTask === current) activeTask = undefined;
                })
                .catch(() => {
                    current.status = 'cleanup_failed';
                });

            return result;
        })();

        current.codePromise = requestPromise;
        try {
            return await requestPromise;
        } finally {
            current.codePromise = undefined;
        }
    }

    async function cancelLoginTask(taskId: string): Promise<void> {
        const id = String(taskId || '').trim();
        if (!id || !activeTask || activeTask.id !== id) return;
        const current = activeTask;
        if (current.status === 'cleaning') {
            if (current.cleanupPromise) await current.cleanupPromise.catch(() => undefined);
            return;
        }
        const shouldLogout = current.status === 'confirmed' || current.status === 'scanned' || current.status === 'cleanup_failed';
        if (!shouldLogout) {
            activeTask = undefined;
            return;
        }
        current.status = 'cleaning';
        current.cleanupPromise = logoutSession()
            .then(() => {
                if (activeTask === current) activeTask = undefined;
            })
            .catch(() => {
                current.status = 'cleanup_failed';
            });
        await current.cleanupPromise;
    }

    async function probeCompanionStatus(): Promise<CompanionProbeResult> {
        const webUiUrl = getWebUiUrl();
        const token = String(readToken() || '').trim();
        if (!token) {
            return {
                ok: false,
                tokenPresent: false,
                webUiReachable: false,
                pluginLoaded: false,
                pluginReady: false,
                loggedIn: false,
                webUiUrl,
                message: '未检测到共享凭据文件，请先使用 docker compose --profile napcat up -d --build 启动伴生容器',
            };
        }

        let loggedIn = false;
        try {
            webUiCredential = '';
            const state = await requestWebUI('/QQLogin/CheckLoginStatus', {});
            loggedIn = state?.isLogin === true;
        } catch (error: any) {
            return {
                ok: false,
                tokenPresent: true,
                webUiReachable: false,
                pluginLoaded: false,
                pluginReady: false,
                loggedIn: false,
                webUiUrl,
                message: String(error?.message || '无法连接伴生 NapCat WebUI'),
            };
        }

        let pluginLoaded = false;
        let pluginReady = false;
        try {
            const pluginResp = await http.get(`${getOpenAuthUrl()}/status`, {
                timeout: 5_000,
                maxRedirects: 0,
                validateStatus: () => true,
                headers: { Authorization: `Bearer ${token}` },
            });
            if (pluginResp?.status === 200 && pluginResp.data?.ok === true) {
                pluginLoaded = true;
                pluginReady = pluginResp.data.ready === true;
            }
        } catch {
            pluginLoaded = false;
        }

        // NapCat 在扫码登录成功后才初始化 OneBot 适配器并加载插件；扫码前插件尚未加载属于正常状态。
        if (!pluginLoaded && !loggedIn) {
            return {
                ok: true,
                tokenPresent: true,
                webUiReachable: true,
                pluginLoaded: false,
                pluginReady: false,
                loggedIn: false,
                webUiUrl,
                message: '伴生 NapCat 已就绪，等待扫码登录 QQ 后自动激活授权模块',
            };
        }

        if (!pluginLoaded) {
            return {
                ok: false,
                tokenPresent: true,
                webUiReachable: true,
                pluginLoaded: false,
                pluginReady: false,
                loggedIn,
                webUiUrl,
                message: '伴生 NapCat 已连接，但内置 OpenAuth 插件未加载，请确认使用项目自带 napcat/Dockerfile 构建镜像',
            };
        }

        return {
            ok: true,
            tokenPresent: true,
            webUiReachable: true,
            pluginLoaded: true,
            pluginReady,
            loggedIn,
            webUiUrl,
            message: pluginReady
                ? '伴生 NapCat 与内置 OpenAuth 插件已就绪'
                : '伴生 NapCat 与内置 OpenAuth 插件已连接，等待扫码登录 QQ 后激活授权模块',
        };
    }

    function companionConfigSummary() {
        return {
            tokenPresent: Boolean(String(readToken() || '').trim()),
            webUiUrl: getWebUiUrl(),
        };
    }

    function resetForTest(): void {
        webUiCredential = '';
        activeTask = undefined;
    }

    return {
        createLoginTask,
        queryLoginStatus,
        getMiniappCode,
        cancelLoginTask,
        probeCompanionStatus,
        companionConfigSummary,
        resetForTest,
    };
}

export const defaultCompanionQqLoginService = createCompanionQqLoginService();
