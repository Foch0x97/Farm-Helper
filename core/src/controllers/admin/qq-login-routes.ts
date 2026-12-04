import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { cancelLoginTask, createLoginTask, getMiniappCode, QQ_MINIAPP_APP_ID, queryLoginStatus } from '../../services/qq-login/service';
export {};

const { createPanelAuth } = require('./middleware');
const { ADMIN_OWNER_ID } = require('../../models/panel-users');

// 记录扫码任务归属：普通用户只能查询、取消自己创建的任务，
// 否则可凭 taskId 读取他人小程序授权 Code（等同账号凭据）。
const taskOwners = new Map<string, string>();
const MAX_TRACKED_TASKS = 500;

function ownerOf(req: Request): string {
    return (req as any).panelUser?.id || ADMIN_OWNER_ID;
}

function trackTask(taskId: string, owner: string): void {
    if (!taskId) return;
    if (taskOwners.size >= MAX_TRACKED_TASKS) {
        const oldest = taskOwners.keys().next().value;
        if (oldest) taskOwners.delete(oldest);
    }
    taskOwners.set(taskId, owner);
}

/** 管理员可管理所有任务；普通用户只能访问自己创建的任务，未登记的任务一律拒绝。 */
function canAccessTask(req: Request, taskId: string): boolean {
    if (!(req as any).panelUser) return true;
    const owner = taskOwners.get(taskId);
    return !!owner && owner === ownerOf(req);
}

function publicTask(task: any) {
    return {
        task_id: task.taskId,
        status: task.status,
        qr_image: task.qrImage,
        expires_at: task.expiresAt,
    };
}

function sendError(res: Response, error: any, fallback: string): void {
    res.json({
        ok: false,
        error: String(error?.message || '').trim() || fallback,
    });
}

function mountQqLoginRoutes(app: Application, ctx: AdminContext): void {
    app.use('/api/qq-login', createPanelAuth(ctx));

    app.post('/api/qq-login/tasks', async (req: Request, res: Response) => {
        try {
            // 管理员可按用户关闭 QQ 扫码登录
            if ((req as any).panelUser?.allowQQ === false) {
                res.status(403).json({ ok: false, error: '管理员未为你开启 QQ 扫码登录' });
                return;
            }
            const task = await createLoginTask();
            trackTask(String(task.taskId || ''), ownerOf(req));
            res.json({ ok: true, data: publicTask(task) });
        }
        catch (error: any) {
            sendError(res, error, 'QQ 登录任务创建失败');
        }
    });

    app.post('/api/qq-login/tasks/:taskId/status', async (req: Request, res: Response) => {
        const taskId = String(req.params.taskId || '');
        if (!canAccessTask(req, taskId)) {
            res.status(404).json({ ok: false, error: '登录任务不存在或已过期' });
            return;
        }
        try {
            const task = await queryLoginStatus(taskId);
            res.json({ ok: true, data: publicTask(task) });
        }
        catch (error: any) {
            sendError(res, error, 'QQ 登录状态查询失败');
        }
    });

    app.post('/api/qq-login/tasks/:taskId/code', async (req: Request, res: Response) => {
        const taskId = String(req.params.taskId || '');
        if (!canAccessTask(req, taskId)) {
            res.status(404).json({ ok: false, error: '登录任务不存在或已过期' });
            return;
        }
        try {
            const result = await getMiniappCode(taskId);
            res.json({ ok: true, data: { code: result.code, nickname: result.nickname || '', app_id: QQ_MINIAPP_APP_ID } });
        }
        catch (error: any) {
            sendError(res, error, 'QQ 小程序授权 Code 获取失败');
        }
    });

    app.post('/api/qq-login/tasks/:taskId/cancel', async (req: Request, res: Response) => {
        const taskId = String(req.params.taskId || '');
        if (!canAccessTask(req, taskId)) {
            res.status(404).json({ ok: false, error: '登录任务不存在或已过期' });
            return;
        }
        try {
            await cancelLoginTask(taskId);
            taskOwners.delete(taskId);
            res.json({ ok: true });
        }
        catch (error: any) {
            sendError(res, error, 'QQ 登录任务取消失败');
        }
    });
}

module.exports = { mountQqLoginRoutes };
