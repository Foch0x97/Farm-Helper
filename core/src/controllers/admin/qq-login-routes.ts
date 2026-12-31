import { randomBytes } from 'node:crypto';
import type { Application, Request } from 'express';
import { canUseGamePlatform } from '../../config/game-platforms';
import { ADMIN_OWNER_ID } from '../../models/panel-users';
import * as gateway from '../../services/qq-login/service';
import { getPanelUserSession } from './panel-user-sessions';

const { panelActorId } = require('./middleware');
const store = require('../../models/store');

type Gateway = Pick<typeof gateway, 'createLoginTask' | 'queryLoginStatus' | 'getMiniappCode' | 'cancelLoginTask'>;
interface Task {
    owner: string;
    upstreamId: string;
    mode: 'external' | 'companion';
    expiresAt: number;
    pending: boolean;
    consumed: boolean;
}

function mountQqLoginRoutes(app: Application, service: Gateway = gateway): void {
    const tasks = new Map<string, Task>();
    const creating = new Set<string>();
    app.use('/api/qq-login', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

    function allowedOwner(req: Request): string {
        if (!store.getLoginSettings().qqQrLogin) throw new Error('NapCat 扫码登录未开启');
        const owner = panelActorId(req);
        if (owner !== ADMIN_OWNER_ID) {
            const user = getPanelUserSession(String(req.headers['x-admin-token'] || ''));
            if (user?.id !== owner || !canUseGamePlatform(user, 'qq')) throw new Error('管理员尚未允许此用户使用 QQ');
        }
        return owner;
    }

    function currentMode(): 'external' | 'companion' {
        return store.getLoginSettings().qqQrMode === 'companion' ? 'companion' : 'external';
    }

    function publicTask(id: string, task: gateway.QqLoginTask, expiresAt: number) {
        return {
            task_id: id,
            status: task.status,
            qr_image: task.qrImage,
            expires_at: expiresAt,
            ...(task.loginError ? { login_error: task.loginError } : {}),
        };
    }

    app.post('/api/qq-login/tasks', async (req, res) => {
        let owner: string | undefined;
        let upstream: gateway.QqLoginTask | undefined;
        try {
            const currentOwner = allowedOwner(req);
            const mode = currentMode();
            if (creating.has(currentOwner)) throw new Error('已有二维码正在生成');
            for (const [id, task] of tasks) {
                if (!task.pending && task.expiresAt <= Date.now()) tasks.delete(id);
            }
            if (tasks.size + creating.size >= 100) throw new Error('扫码任务过多，请稍后重试');
            if (currentOwner !== ADMIN_OWNER_ID) {
                const user = getPanelUserSession(String(req.headers['x-admin-token'] || ''))!;
                const owned = store.getAccounts().accounts.filter((account: { ownerId?: string }) => account.ownerId === currentOwner);
                const editing = owned.some((account: { id: string; platform: string }) => account.id === String(req.body?.accountId || '') && account.platform === 'qq');
                if (!editing && owned.length >= user.accountLimit) throw new Error('已达到账号配额，请先增加配额');
            }
            owner = currentOwner;
            creating.add(owner);
            upstream = await service.createLoginTask();
            allowedOwner(req);
            if (currentMode() !== mode) throw new Error('QQ 扫码方式已变更，请重新获取二维码');
            const id = randomBytes(32).toString('hex');
            const expiresAt = Math.min(upstream.expiresAt || Infinity, Date.now() + 180_000);
            tasks.set(id, { owner, upstreamId: upstream.taskId, mode, expiresAt, pending: false, consumed: false });
            res.json({ ok: true, data: publicTask(id, upstream, expiresAt) });
        } catch (error) {
            if (upstream) void service.cancelLoginTask(upstream.taskId).catch(() => undefined);
            res.json({ ok: false, error: error instanceof Error ? error.message : 'NapCat 二维码创建失败' });
        } finally {
            if (owner) creating.delete(owner);
        }
    });

    for (const action of ['status', 'code', 'cancel'] as const) {
        app.post(`/api/qq-login/tasks/:taskId/${action}`, async (req, res) => {
            let active: Task | undefined;
            try {
                const id = String(req.params.taskId || '');
                const owner = allowedOwner(req);
                const task = tasks.get(id);
                if (!task || task.owner !== owner || task.expiresAt <= Date.now() || task.mode !== currentMode()) {
                    throw new Error('二维码已失效，请重新获取');
                }
                if (action === 'cancel') {
                    if (task.pending) throw new Error('该扫码任务正在处理中，请稍后再取消');
                    tasks.delete(id);
                    await service.cancelLoginTask(task.upstreamId);
                    return res.json({ ok: true });
                }
                if (task.pending || task.consumed) throw new Error('该扫码任务正在处理或已完成');
                task.pending = true;
                active = task;
                const status = action === 'status' ? await service.queryLoginStatus(task.upstreamId) : null;
                const result = action === 'code' ? await service.getMiniappCode(task.upstreamId) : null;
                if (result) task.consumed = true;
                if (tasks.get(id) !== task || task.expiresAt <= Date.now() || allowedOwner(req) !== owner || task.mode !== currentMode())
                    throw new Error('扫码任务已失效');
                res.json({ ok: true, data: status ? publicTask(id, status, task.expiresAt) : { ...result, app_id: gateway.QQ_MINIAPP_APP_ID } });
            } catch (error) {
                res.json({ ok: false, error: error instanceof Error ? error.message : 'NapCat 扫码操作失败' });
            } finally {
                if (active) active.pending = false;
            }
        });
    }
}

module.exports = { mountQqLoginRoutes };
