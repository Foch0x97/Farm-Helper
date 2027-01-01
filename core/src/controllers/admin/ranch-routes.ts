import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { createWithAccountHandler } from './account-action';

const store = require('../../models/store');
const mountedApps = new WeakSet<Application>();

export function mountRanchRoutes(app: Application, ctx: AdminContext): void {
    if (mountedApps.has(app)) return;
    mountedApps.add(app);

    const withAccount = createWithAccountHandler(ctx);

    app.get('/api/ranch/automation-options', (_req: Request, res: Response) => (
        res.json({ ok: true, data: require('../../config/ranch-automation').RANCH_ANIMAL_OPTIONS })
    ));

    app.get('/api/ranch', withAccount((accountId: string, req: Request) => (
        ctx.provider.getRanchState(
            accountId,
            String(req.query.view || 'animals'),
            req.query.shopId === undefined ? undefined : Number(req.query.shopId),
            req.query.hostGid === undefined ? undefined : String(req.query.hostGid),
            req.query.force === '1' || req.query.force === 'true',
        )
    )));

    app.post('/api/ranch/illustrated/clear-new', withAccount((accountId: string) => (
        ctx.provider.clearRanchIllustratedNew(accountId)
    )));

    app.post('/api/ranch/:action/quote', withAccount((accountId: string, req: Request) => {
        const action = String(req.params.action);
        if ((action === 'steal' || action === 'putMosquito') && req.body?.hostGid) {
            const { isTargetGidProtectedForAccount } = require('../../services/friend-protection');
            const prot = isTargetGidProtectedForAccount(accountId, req.body.hostGid);
            if (prot.protected) {
                throw Object.assign(new Error(prot.reason || '该好友已被管理员设为全局保护'), { code: 'FRIEND_PROTECTED', status: 403 });
            }
        }
        return ctx.provider.prepareRanchAction(accountId, action, req.body);
    }));

    app.post('/api/ranch/:action', withAccount((accountId: string, req: Request) => {
        const action = String(req.params.action);
        if ((action === 'steal' || action === 'putMosquito') && req.body?.hostGid) {
            const { isTargetGidProtectedForAccount } = require('../../services/friend-protection');
            const prot = isTargetGidProtectedForAccount(accountId, req.body.hostGid);
            if (prot.protected) {
                throw Object.assign(new Error(prot.reason || '该好友已被管理员设为全局保护'), { code: 'FRIEND_PROTECTED', status: 403 });
            }
        }
        return ctx.provider.operateRanch(accountId, action, req.body);
    }));

    // 牧场拜访黑名单：非好友（服务端拒绝拜访）等不再巡查与展示。
    app.get('/api/ranch-friend-blacklist', withAccount(async (accountId: string) => ({
        gids: store.getRanchFriendBlacklist(accountId),
    })));

    app.post('/api/ranch-friend-blacklist/toggle', withAccount(async (accountId: string, req: Request) => {
        const { gid: rawGid, blacklisted } = req.body || {};
        const gid = Number(rawGid);
        if (!Number.isSafeInteger(gid) || gid <= 0) throw Object.assign(new Error('缺少有效的 gid'), { code: 'MISSING_GID' });
        if (blacklisted !== undefined && typeof blacklisted !== 'boolean') {
            throw Object.assign(new Error('无效的黑名单状态'), { code: 'INVALID_ARGUMENT' });
        }
        const current = store.getRanchFriendBlacklist(accountId);
        const alreadyBlacklisted = current.includes(gid);
        const wanted = blacklisted ?? !alreadyBlacklisted;
        if (wanted === alreadyBlacklisted) return { gids: current, blacklisted: wanted };
        const next = store.setRanchFriendBlacklist(accountId, wanted ? [...current, gid] : current.filter((item: number) => item !== gid));
        if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') ctx.provider.broadcastConfig(accountId);
        return { gids: next, blacklisted: wanted };
    }));
}
