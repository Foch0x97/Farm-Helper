import type { Application, Request } from 'express';
import type { AdminContext } from './context';
import { createQqLoginService, QQ_MINIAPP_APP_ID } from '../../services/qq-login/native';
import { canUseGamePlatform } from '../../config/game-platforms';
import { ADMIN_OWNER_ID } from '../../models/panel-users';
import { getPanelUserSession } from './panel-user-sessions';
const { panelActorId } = require('./middleware');
const store = require('../../models/store');

export function mountNativeQqLoginRoutes(app: Application, _ctx: AdminContext, service = createQqLoginService()): () => void {
    app.use('/api/qq-native-login', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    function actor(req: Request): string {
        const id = panelActorId(req);
        if (id !== ADMIN_OWNER_ID) {
            const user = getPanelUserSession(String(req.headers['x-admin-token'] || ''));
            if (!user || user.id !== id || !canUseGamePlatform(user, 'qq')) throw new Error('管理员尚未允许此用户使用 QQ');
        }
        return id;
    }
    function publicTask(task: any) { return { task_id: task.taskId, status: task.status, qr_image: task.qrImage, expires_at: task.expiresAt }; }
    app.post('/api/qq-native-login/tasks', async (req, res) => {
        let task;
        let owner = '';
        try {
            owner = actor(req);
            const own = store.getAccounts().accounts.filter((entry: any) => (entry.ownerId || ADMIN_OWNER_ID) === owner);
            const renewal = req.body?.accountId && own.some((entry: any) => entry.id === String(req.body.accountId) && entry.platform === 'qq');
            if (owner !== ADMIN_OWNER_ID && !renewal && own.length >= (req as any).panelUser.accountLimit)
                throw new Error('已达到账号配额，请先增加配额');
            task = await service.createLoginTask(owner);
            actor(req);
            res.json({ ok: true, data: publicTask(task) });
        } catch (error: any) {
            if (task) { try { service.cancelLoginTask(task.taskId, owner); } catch { /* Already expired or disposed. */ } }
            res.json({ ok: false, error: error.message || 'QQ 二维码创建失败' });
        }
    });
    for (const action of ['status', 'code', 'cancel'] as const) {
        app.post(`/api/qq-native-login/tasks/:taskId/${action}`, async (req, res) => {
            try {
                const owner = actor(req);
                const id = String(req.params.taskId || '');
                const result: any = action === 'status' ? await service.queryLoginStatus(id, owner)
                    : action === 'code' ? await service.getMiniappCode(id, owner) : service.cancelLoginTask(id, owner);
                actor(req);
                res.json({ ok: true, data: action === 'status' ? publicTask(result) : action === 'code' ? { ...result, app_id: QQ_MINIAPP_APP_ID } : undefined });
            } catch (error: any) { res.json({ ok: false, error: error.message || 'QQ 扫码操作失败' }); }
        });
    }
    return () => service.dispose();
}
