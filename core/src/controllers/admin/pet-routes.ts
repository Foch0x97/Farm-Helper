import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';

const { getAccId, handleApiError } = require('./middleware');
const mountedApps = new WeakSet<Application>();

export function mountPetRoutes(app: Application, ctx: AdminContext): void {
    if (mountedApps.has(app)) return;
    mountedApps.add(app);

    app.get('/api/dog/skill-gifts', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await ctx.provider.getDogSkillGiftStatus(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/dog/skill-gifts/claim', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await ctx.provider.claimDogSkillGifts(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/pets', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await ctx.provider.getPetInfo(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/pets/skills', (_req: Request, res: Response) => {
        try {
            const data = require('../../services/pets').getPetSkillCatalog();
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/pets/auto-feed/run', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.runPetAutoFeed(id) });
        } catch (error: any) {
            handleApiError(res, error);
        }
    });

    app.post('/api/pets/food/use', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const itemId = Number(req.body?.itemId) || 0;
            const count = Math.max(1, Math.trunc(Number(req.body?.count) || 1));
            const uid = Math.max(0, Number(req.body?.uid) || 0);
            if (!itemId) return res.status(400).json({ ok: false, error: '缺少 itemId' });
            const data = await ctx.provider.useDogFood(id, itemId, count, uid);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/pets/activate', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const dogId = Math.max(0, Number(req.body?.dogId) || 0);
            if (!dogId) return res.status(400).json({ ok: false, error: '缺少 dogId' });
            res.json({ ok: true, data: await ctx.provider.activateDog(id, dogId) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/pets/deploy', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const dogId = Math.max(0, Number(req.body?.dogId) || 0);
            if (!dogId) return res.status(400).json({ ok: false, error: '缺少 dogId' });
            res.json({ ok: true, data: await ctx.provider.deployDog(id, dogId) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/pets/withdraw', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.withdrawDog(id) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/pets/protect-logs', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.getPetProtectLogs(id) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });
}
