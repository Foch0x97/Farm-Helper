import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { mountGameConfigRoutes } from './game-config-routes';
import { mountPetRoutes } from './pet-routes';
export {};

/**
 * Farm-related routes: status, automation, fertilizer, lands, seeds, bag,
 * daily-gifts, accounts start/stop, farm operate, analytics, plant-blacklist.
 */

const { getLevelExpProgress, getItemById } = require('../../config/gameConfig');
const store = require('../../models/store');
const { readAccountLedger } = require('../../services/account-ledger');
const { accountSessionKey } = require('../../session/ipc');
const { formatSystemDateTime24 } = require('../../utils/utils');

const {
    getAccId,
    getAccountList,
    handleApiError,
    resolveAccId,
    panelActorId,
    userOwnsAccount,
} = require('./middleware');

function mountFarmRoutes(app: Application, ctx: AdminContext): void {

    app.get('/api/account-ledger', (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        const account = getAccountList(ctx).find((entry: { id: string }) => String(entry.id) === id);
        if (!account) return res.status(404).json({ ok: false, error: '账号不存在' });

        const day = req.query.day;
        if (day !== undefined && (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
            || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) {
            return res.status(400).json({ ok: false, error: '日期格式无效' });
        }
        try {
            res.set('Cache-Control', 'no-store');
            const ledger = readAccountLedger(accountSessionKey(account), day);
            const withName = (item: { id: number; count: string }) => ({ ...item, name: getItemById(item.id)?.name || '' });
            const entries = ledger.entries.map(entry => ({
                ...entry, localTime: formatSystemDateTime24(Date.parse(entry.time)),
                income: entry.income.map(withName), expense: entry.expense.map(withName),
            }));
            return res.json({ ok: true, data: { ...ledger, entries } });
        } catch (error: any) {
            return handleApiError(res, error);
        }
    });

    // API: 完整状态
    app.get('/api/status', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = ctx.provider.getStatus(id);
            if (data && data.status) {
                const { level, exp } = data.status;
                const progress = getLevelExpProgress(level, exp);
                data.levelProgress = progress;
            }
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/diamond', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const diamond = await ctx.provider.getDiamondBalance(id);
            res.json({ ok: true, data: { diamond: Math.max(0, Number(diamond) || 0) } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/automation', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }

        try {
            let lastData = null;
            for (const [k, v] of Object.entries(req.body)) {
                lastData = await ctx.provider.setAutomation(id, k, v);
            }
            res.json({ ok: true, data: lastData || {} });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/fertilizer/buy', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }

        try {
            const type = String(req.body?.type || 'organic');
            const count = Number(req.body?.count) || 0;
            const bought = await ctx.provider.buyFertilizer(id, type, count);
            res.json({ ok: true, bought });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 检测化肥容器并自动购买
    app.post('/api/fertilizer/check-and-buy', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) {
            return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        }

        try {
            const buyOrganic = req.body?.buyOrganic ?? false;
            const buyNormal = req.body?.buyNormal ?? false;
            const organicCount = Number(req.body?.organicCount) || 0;
            const organicThresholdHours = Number(req.body?.organicThresholdHours) || 0;
            const normalCount = Number(req.body?.normalCount) || 0;
            const normalThresholdHours = Number(req.body?.normalThresholdHours) || 0;

            const result = await ctx.provider.checkAndBuyFertilizer(id, {
                buyOrganic,
                buyNormal,
                organicCount,
                organicThresholdHours,
                normalCount,
                normalThresholdHours,
            });
            res.json({ ok: true, ...result });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 农田详情
    app.get('/api/lands', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getLands(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 背包中当前可对自己农场使用的特殊互动道具。
    app.get('/api/farm/interaction-items', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getSelfInteractionItems(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 在自己农场按地块编号顺序使用特殊互动道具。
    app.post('/api/farm/interaction-items/use-batch', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.useSelfInteractionItemBatch(id, req.body?.itemId, req.body?.landIds);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 偷菜作物名单（支持黑名单 / 白名单模式）
    app.get('/api/plant-blacklist', (req: Request, res: Response) => {
        try {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing accountId' });

            const list = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const mode = store.getPlantBlacklistMode ? store.getPlantBlacklistMode(accountId) : 'blacklist';
            res.json({ ok: true, data: list, mode });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/plant-blacklist/mode', (req: Request, res: Response) => {
        try {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing accountId' });

            const rawMode = String((req.body || {}).mode || '').trim();
            if (rawMode !== 'blacklist' && rawMode !== 'whitelist') {
                return res.status(400).json({ ok: false, error: 'Invalid mode' });
            }

            const mode = store.setPlantBlacklistMode ? store.setPlantBlacklistMode(accountId, rawMode) : rawMode;
            if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') {
                ctx.provider.broadcastConfig(accountId);
            }

            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            res.json({ ok: true, data: saved, mode });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/plant-blacklist', (req: Request, res: Response) => {
        try {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing accountId' });

            const seedId = Number((req.body || {}).seedId);
            if (!seedId) return res.status(400).json({ ok: false, error: 'Missing seedId' });

            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];

            if (!current.includes(seedId)) {
                const next = [...current, seedId];
                if (store.setPlantBlacklist) {
                    store.setPlantBlacklist(accountId, next);
                }
            }

            if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') {
                ctx.provider.broadcastConfig(accountId);
            }

            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const mode = store.getPlantBlacklistMode ? store.getPlantBlacklistMode(accountId) : 'blacklist';
            res.json({ ok: true, data: saved, mode });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.delete('/api/plant-blacklist/:seedId', (req: Request, res: Response) => {
        try {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing accountId' });

            const seedId = Number(req.params.seedId);
            if (!seedId) return res.status(400).json({ ok: false, error: 'Missing seedId' });

            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const next = current.filter((id: number) => id !== seedId);

            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, next);
            }

            if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') {
                ctx.provider.broadcastConfig(accountId);
            }

            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const mode = store.getPlantBlacklistMode ? store.getPlantBlacklistMode(accountId) : 'blacklist';
            res.json({ ok: true, data: saved, mode });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 批量添加或移出偷菜作物名单
    app.post('/api/plant-blacklist/batch', (req: Request, res: Response) => {
        try {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing accountId' });

            const seedIds = (req.body || {}).seedIds || [];
            if (!Array.isArray(seedIds)) {
                return res.status(400).json({ ok: false, error: 'seedIds must be an array' });
            }
            const action = String((req.body || {}).action || 'add').trim();
            if (action !== 'add' && action !== 'remove') {
                return res.status(400).json({ ok: false, error: 'Invalid batch action' });
            }

            const normalizedIds = seedIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
            const current = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const next = action === 'remove'
                ? current.filter((id: number) => !normalizedIds.includes(id))
                : [...new Set([...current, ...normalizedIds])];

            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, next);
            }

            if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') {
                ctx.provider.broadcastConfig(accountId);
            }

            const saved = store.getPlantBlacklist ? store.getPlantBlacklist(accountId) : [];
            const mode = store.getPlantBlacklistMode ? store.getPlantBlacklistMode(accountId) : 'blacklist';
            res.json({ ok: true, data: saved, mode });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 清空偷菜作物名单
    app.delete('/api/plant-blacklist', (req: Request, res: Response) => {
        try {
            const accountId = getAccId(ctx, req);
            if (!accountId) return res.status(400).json({ ok: false, error: 'Missing accountId' });

            if (store.setPlantBlacklist) {
                store.setPlantBlacklist(accountId, []);
            }

            if (ctx.provider && typeof ctx.provider.broadcastConfig === 'function') {
                ctx.provider.broadcastConfig(accountId);
            }

            const mode = store.getPlantBlacklistMode ? store.getPlantBlacklistMode(accountId) : 'blacklist';
            res.json({ ok: true, data: [], mode });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 种子列表
    app.get('/api/seeds', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getSeeds(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 背包物品
    app.get('/api/bag', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getBag(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 使用背包物品
    app.post('/api/bag/use', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const { itemId, count, uid } = req.body;
            if (!itemId) return res.status(400).json({ ok: false, error: '缺少 itemId' });
            const data = await ctx.provider.useItem(id, Number(itemId), Math.max(1, Number(count) || 1), Number(uid) || 0);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 出售背包物品
    app.post('/api/bag/sell', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const { items } = req.body;
            if (!Array.isArray(items) || items.length === 0) {
                return res.status(400).json({ ok: false, error: '缺少出售物品列表' });
            }
            const data = await ctx.provider.sellItems(id, items);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/seeds/purchase', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            const data = await ctx.provider.purchaseSeed(id, req.body?.goodsId, req.body?.count);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/illustrated', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getIllustratedSnapshot(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/collections', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.getCollectionsSnapshot(id) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/collections/:action', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        try {
            res.json({ ok: true, data: await ctx.provider.operateCollections(id, String(req.params.action), req.body) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/illustrated/mutations', (_req: Request, res: Response) => {
        res.json({ ok: true, data: require('../../services/collections').getMutationCatalog() });
    });

    // API: 批量锁定/解锁果实、超变果实和种子。
    app.post('/api/bag/lock', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const { itemUids, locked } = req.body || {};
            if (!Array.isArray(itemUids) || itemUids.length === 0) {
                return res.status(400).json({ ok: false, error: '缺少物品 UID 列表' });
            }
            if (typeof locked !== 'boolean') {
                return res.status(400).json({ ok: false, error: 'locked 必须为布尔值' });
            }
            const data = await ctx.provider.setItemsLocked(id, itemUids, locked);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    mountPetRoutes(app, ctx);

    // API: 获取背包种子列表
    app.get('/api/bag/seeds', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.getBagSeeds(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 每日礼包状态总览
    app.get('/api/daily-gifts', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const data = await ctx.provider.getDailyGifts(id);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 启动账号
    app.post('/api/accounts/:id/start', async (req: Request, res: Response) => {
        try {
            const accountId = resolveAccId(ctx, req.params.id);
            if (!userOwnsAccount(ctx, panelActorId(req), accountId)) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }

            const ok = await ctx.provider.startAccount(accountId, true);
            if (!ok) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }
            res.json({ ok: true });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 停止账号
    app.post('/api/accounts/:id/stop', async (req: Request, res: Response) => {
        try {
            const accountId = resolveAccId(ctx, req.params.id);
            if (!userOwnsAccount(ctx, panelActorId(req), accountId)) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }

            const ok = await ctx.provider.stopAccount(accountId);
            if (!ok) {
                return res.status(404).json({ ok: false, error: 'Account not found' });
            }
            res.json({ ok: true });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 对自己农场的指定地块手动施一次化肥。
    app.post('/api/farm/fertilize', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });

        try {
            const data = await ctx.provider.fertilizeOwnLand(id, req.body?.landId, req.body?.fertilizerType);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/farm/fertilize-all', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: 'Missing x-account-id' });
        if (!['normal', 'organic'].includes(req.body?.fertilizerType)) {
            return res.status(400).json({ ok: false, error: '化肥类型必须是 normal 或 organic' });
        }
        try {
            // landIds 可选：只给勾选的土地施肥。
            const landIds = Array.isArray(req.body?.landIds) ? req.body.landIds : undefined;
            const data = await ctx.provider.fertilizeAllOwnLands(id, req.body.fertilizerType, landIds);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    // API: 农场一键操作
    app.post('/api/farm/operate', async (req: Request, res: Response) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false });

        try {
            const { opType, landId, landIds } = req.body;
            const targets = opType === 'remove' ? landIds ?? landId : landId;
            const data = await ctx.provider.doFarmOp(id, opType, targets);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    mountGameConfigRoutes(app, ctx);
}

module.exports = { mountFarmRoutes };
