import { randomBytes } from 'node:crypto';
import { renderQrSvg } from '../../utils/qr-svg';
import { isNumericLoginError } from '../../utils/login-code';

const axios = require('axios').default;
export const QQ_MINIAPP_APP_ID = '1112386029';
export type QqLoginTaskStatus = 'waiting_scan' | 'scanned' | 'confirmed' | 'cancelled' | 'expired' | 'failed';
export interface QqLoginTask { taskId: string; status: QqLoginTaskStatus; qrImage: string; expiresAt: number; }
export interface QqMiniappLoginResult { code: string; nickname?: string; }
interface PrivateTask extends QqLoginTask {
    actor: string; loginCode: string; ticket?: string; nickname?: string; pending?: Promise<unknown>;
}
const headers = {
    qua: 'V1_HT5_QDT_0.70.2209190_x64_0_DEV_D',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    Accept: 'application/json', 'Content-Type': 'application/json',
};
const options = { headers, timeout: 15_000 };
const origin = 'https://q.qq.com';
const unavailable = () => new Error('二维码已失效，请重新获取');

/** 只展示有界 HTTP / 数字业务状态，不回显上游正文或授权字段。 */
function exchangeFailure(response?: { status?: unknown; data?: { code?: unknown } }): Error {
    const status = response?.status;
    const code = response?.data?.code;
    const details: string[] = [];
    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599)
        details.push(`HTTP ${status}`);
    if (isNumericLoginError(code)) {
        const numeric = Number(code);
        if (Number.isSafeInteger(numeric)) details.push(`业务码 ${numeric}`);
    }
    const reason = isNumericLoginError(code) && Number(code) === -3000
        ? '，QQ 上游授权校验未通过，本次登录未完成'
        : '，请刷新二维码重新扫码';
    return new Error(`QQ 未返回有效的游戏授权${details.length ? `（${details.join('，')}）` : ''}${reason}`);
}

/** 二维码、票据只驻留内存；调用方每次操作都需检查当前用户的平台权限。 */
export function createQqLoginService({ http = axios, now = Date.now, encodeQr = async (url: string) => `data:image/svg+xml;base64,${Buffer.from(renderQrSvg(url).replace('二次验证二维码', 'QQ登录二维码')).toString('base64')}` } = {}) {
    const tasks = new Map<string, PrivateTask>();
    const creating = new Set<string>();
    let closed = false;
    function destroy(task: PrivateTask): void {
        tasks.delete(task.taskId);
        task.loginCode = ''; task.ticket = ''; task.qrImage = '';
    }
    function cleanup(): void {
        for (const task of tasks.values()) if (task.expiresAt <= now()) destroy(task);
    }
    function read(id: string, actor: string): PrivateTask {
        cleanup();
        const task = tasks.get(id);
        if (!task || task.actor !== actor || closed) throw unavailable();
        return task;
    }
    const publicTask = (task: PrivateTask): QqLoginTask => ({ taskId: task.taskId, status: task.status, qrImage: task.qrImage, expiresAt: task.expiresAt });
    async function serial<T>(id: string, actor: string, operation: (task: PrivateTask) => Promise<T>): Promise<T> {
        const task = read(id, actor);
        while (task.pending) { await task.pending.catch(() => {}); read(id, actor); }
        const pending = operation(task);
        task.pending = pending;
        try { const result = await pending; read(id, actor); return result; }
        finally { if (task.pending === pending) task.pending = undefined; }
    }
    const timer = setInterval(cleanup, 30_000); timer.unref();
    return {
        async createLoginTask(actor: string): Promise<QqLoginTask> {
            cleanup();
            if (closed || !actor) throw unavailable();
            if (creating.has(actor) || tasks.size + creating.size >= 100 || [...tasks.values()].filter(task => task.actor === actor).length >= 4)
                throw new Error('已有扫码任务，请关闭旧任务后重试');
            creating.add(actor);
            try {
                const response = await http.get(`${origin}/ide/devtoolAuth/GetLoginCode`, options);
                const loginCode = response.data?.data?.code;
                if (response.status !== 200 || Number(response.data?.code) !== 0 || typeof loginCode !== 'string' || !loginCode.trim())
                    throw new Error('QQ 二维码申请失败，请稍后重试');
                const qrImage = await encodeQr(`https://h5.qzone.qq.com/qqq/code/${encodeURIComponent(loginCode)}?_proxy=1&from=ide`);
                if (closed) throw unavailable();
                const task: PrivateTask = { actor, loginCode, taskId: randomBytes(32).toString('hex'), qrImage, status: 'waiting_scan', expiresAt: now() + 180_000 };
                tasks.set(task.taskId, task);
                return publicTask(task);
            } catch (error: any) {
                if (error?.isAxiosError) throw new Error('暂时无法连接 QQ 扫码服务，请稍后重试');
                throw error;
            } finally { creating.delete(actor); }
        },
        queryLoginStatus(id: string, actor: string): Promise<QqLoginTask> {
            return serial(id, actor, async task => {
                if (task.status !== 'waiting_scan') return publicTask(task);
                try {
                    const response = await http.get(`${origin}/ide/devtoolAuth/syncScanSateGetTicket`, { ...options, params: { code: task.loginCode } });
                    read(id, actor);
                    const data = response.data?.data;
                    if ([-10001, -10003].includes(Number(response.data?.code))) { destroy(task); throw unavailable(); }
                    if (response.status !== 200 || Number(response.data?.code) !== 0 || !data || typeof data !== 'object') throw new Error('QQ 扫码状态查询失败，请重新获取二维码');
                    if (Number(data?.ok) === 1) {
                        if (typeof data.ticket !== 'string' || !data.ticket.trim()) throw new Error('QQ 授权未完成，请重新扫码');
                        task.ticket = data.ticket;
                        task.nickname = [data.nick, data.nickname, data.nick_name].find(value => typeof value === 'string' && value.trim())?.trim().slice(0, 100) || '';
                        task.status = 'confirmed'; task.loginCode = '';
                    }
                    return publicTask(task);
                } catch (error: any) {
                    if (error?.isAxiosError) throw new Error('暂时无法查询 QQ 扫码状态，请稍后重试');
                    throw error;
                }
            });
        },
        async getMiniappCode(id: string, actor: string): Promise<QqMiniappLoginResult> {
            const result = await serial(id, actor, async task => {
                if (task.status !== 'confirmed' || !task.ticket) throw new Error('请先在 QQ 中确认扫码登录');
                const ticket = task.ticket;
                task.ticket = '';
                let response;
                try { response = await http.post(`${origin}/ide/login`, { appid: QQ_MINIAPP_APP_ID, ticket }, { ...options, validateStatus: () => true }); }
                catch { destroy(task); throw new Error('暂时无法完成 QQ 游戏授权，请刷新二维码重试'); }
                read(id, actor);
                const code = response.data?.code;
                if (response.status !== 200 || typeof code !== 'string' || !code.trim() || isNumericLoginError(code) || code.length > 4096 || /[\r\n\0]/.test(code)) {
                    destroy(task); throw exchangeFailure(response);
                }
                return { code, nickname: task.nickname };
            });
            destroy(read(id, actor));
            return result;
        },
        cancelLoginTask(id: string, actor: string): void { destroy(read(id, actor)); },
        dispose(): void { closed = true; clearInterval(timer); for (const task of tasks.values()) destroy(task); },
    };
}
