import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

const { getAccId, panelActorId } = require('./middleware');
const decorHub = require('../../services/restaurant/decor-hub');

const ERROR_MESSAGES: Record<string, string> = {
    RESTAURANT_LOCKED: '餐厅尚未解锁，请先在游戏中开启餐厅',
    INVALID_ACTION: '未知的餐厅操作',
    INVALID_PAGE: '未知的餐厅页面',
};

function friendlyError(error: any): { code: string; message: string } {
    const raw = String(error?.message || error || '操作失败');
    const code = String(error?.code || raw.match(/\bcode=(\d+)\b/)?.[1] || 'RESTAURANT_OPERATION_FAILED');
    if (ERROR_MESSAGES[code]) return { code, message: ERROR_MESSAGES[code] };
    const protocolMessage = String(error?.errorMessage || '').trim() || raw.match(/\bcode=\d+\b(.*)$/)?.[1]?.trim();
    if (protocolMessage) return { code, message: protocolMessage };
    if (raw.includes('账号未运行') || raw.includes('账号已离线') || raw.includes('连接未打开') || raw.includes('账号尚未登录')) {
        return { code: 'ACCOUNT_OFFLINE', message: '当前账号尚未运行，请启动账号后重试' };
    }
    if (raw.includes('请求超时') || raw === 'API Timeout') {
        return { code: 'RESTAURANT_TIMEOUT', message: '游戏服务响应超时，请稍后重试' };
    }
    return { code, message: raw || '操作失败，请刷新后重试' };
}

export function mountRestaurantRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = (handler: (accountId: string, req: Request) => Promise<any>) => async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await handler(accountId, req);
            return res.json({ ok: true, data });
        } catch (error: any) {
            const result = friendlyError(error);
            return res.json({ ok: false, error: result.message, errorMessage: result.message, errorCode: result.code });
        }
    };

    app.get('/api/restaurant/page', withAccount((accountId: string, req: Request) => (
        ctx.provider.getRestaurantPage(
            accountId,
            String(req.query.page || 'overview'),
            req.query.force === '1' || req.query.force === 'true',
        )
    )));
    app.post('/api/restaurant/action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateRestaurant(accountId, String(req.body?.action || ''), req.body?.input || {})
    )));
    app.post('/api/restaurant/events/claim', withAccount((accountId: string) => (
        ctx.provider.claimRestaurantEvents(accountId)
    )));

    // 装修方案 / 装修广场（管理员与普通用户平等访问，按 ownerId + accountId 严格隔离）
    const withHub = (handler: (ownerId: string, accountId: string, req: Request) => Promise<any> | any) => async (req: Request, res: Response) => {
        const accountId = getAccId(ctx, req);
        if (!accountId) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await handler(panelActorId(req), accountId, req);
            return res.json({ ok: true, data });
        } catch (error: any) {
            const result = friendlyError(error);
            return res.json({ ok: false, error: result.message, errorMessage: result.message, errorCode: result.code });
        }
    };

    app.get('/api/restaurant/decor-hub/state', withHub((ownerId, accountId) => (
        decorHub.getDecorHubState(ownerId, accountId)
    )));
    app.post('/api/restaurant/decor-hub/select', withHub((ownerId, accountId, req) => (
        decorHub.selectLocalScheme(ownerId, accountId, req.body?.type === 'curated' ? 'curated' : 'mine', String(req.body?.id || 'mine'))
    )));
    app.post('/api/restaurant/decor-hub/my-scheme', withHub((ownerId, accountId, req) => (
        decorHub.savePersonalScheme(ownerId, accountId, req.body?.payload, req.body?.title, String(req.body?.originPlazaHash || ''))
    )));
    app.post('/api/restaurant/decor-hub/personal-schemes', withHub((ownerId, accountId, req) => (
        decorHub.saveCustomPersonalScheme(ownerId, accountId, req.body || {})
    )));
    app.delete('/api/restaurant/decor-hub/personal-schemes/:id', withHub((ownerId, accountId, req) => (
        decorHub.removeCustomPersonalScheme(ownerId, accountId, String(req.params.id || ''))
    )));
    app.get('/api/restaurant/decor-hub/plaza', withHub((ownerId, _accountId, req) => {
        const query: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.query || {})) {
            if (v !== undefined && v !== null) query[k] = String(v);
        }
        return decorHub.browsePlaza(ownerId, query);
    }));
    app.get('/api/restaurant/decor-hub/plaza/:id', withHub((ownerId, _accountId, req) => (
        decorHub.getPlazaItemDetail(ownerId, String(req.params.id || ''))
    )));
    app.post('/api/restaurant/decor-hub/plaza', withHub((ownerId, accountId, req) => (
        decorHub.publishToPlaza(ownerId, accountId, req.body || {})
    )));
    app.put('/api/restaurant/decor-hub/plaza/:id', withHub((ownerId, accountId, req) => (
        decorHub.revisePlazaSubmission(ownerId, accountId, String(req.params.id || ''), req.body || {})
    )));
    app.delete('/api/restaurant/decor-hub/plaza/:id', withHub((ownerId, _accountId, req) => (
        decorHub.withdrawPlazaSubmission(ownerId, String(req.params.id || ''))
    )));
    app.post('/api/restaurant/decor-hub/plaza/:id/favorite', withHub((ownerId, _accountId, req) => (
        decorHub.togglePlazaFavorite(ownerId, String(req.params.id || ''), req.body?.summary)
    )));
    app.post('/api/restaurant/decor-hub/plaza/:id/use', withHub((ownerId, accountId, req) => (
        decorHub.usePlazaScheme(ownerId, accountId, String(req.params.id || ''))
    )));
    app.post('/api/restaurant/decor-hub/plaza/:id/report', withHub((ownerId, _accountId, req) => (
        decorHub.reportPlazaScheme(ownerId, String(req.params.id || ''), String(req.body?.reason || ''))
    )));
}

module.exports = { mountRestaurantRoutes };
