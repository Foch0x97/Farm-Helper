import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';

const { handleApiError } = require('./middleware');
const mountedApps = new WeakSet<Application>();

export function mountGameConfigRoutes(app: Application, _ctx?: AdminContext): void {
    if (mountedApps.has(app)) return;
    mountedApps.add(app);

    app.get('/api/analytics', async (req: Request, res: Response) => {
        try {
            const sortBy = req.query.sort || 'exp';
            const { getPlantRankings } = require('../../services/analytics');
            const data = getPlantRankings(sortBy);
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/config/travel-catalog', async (_req: Request, res: Response) => {
        try {
            const { getTravelCatalog } = require('../../config/travel-automation');
            res.json({ ok: true, data: getTravelCatalog() });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/config/seeds', async (_req: Request, res: Response) => {
        try {
            const { getAllSeeds, getItemById, getItemsByType, getItemImageById, parseSells } = require('../../config/gameConfig');
            const seeds = getAllSeeds();
            const seenIds = new Set<number>();
            const isActivityItem = (item: any) => Boolean(
                item && (
                    Number(item.activity_id) > 0
                    || (item.sell_cond && String(item.sell_cond).includes('活动'))
                ),
            );
            const data = seeds.map((s: any) => {
                const seedId = Number(s.seedId) || 0;
                seenIds.add(seedId);
                const item = getItemById(seedId);
                const sellsList = item ? parseSells(item.sells) : [];
                const priceId = sellsList.length > 0 ? sellsList[0].currencyId : 0;
                return {
                    ...s,
                    priceId,
                    plantSize: Math.max(1, Number(s.size) || 1),
                    isActivity: isActivityItem(item),
                };
            });
            for (const item of getItemsByType(5)) {
                const seedId = Number(item?.id) || 0;
                if (seedId <= 0 || seenIds.has(seedId)) continue;
                seenIds.add(seedId);
                const sellsList = parseSells(item.sells);
                const condList = sellsList.length > 0 ? sellsList : parseSells(item.cond_sells);
                const rawName = String(item.name || '').trim();
                const cleanName = rawName.length > 2 && rawName.endsWith('种子') ? rawName.slice(0, -2) : (rawName || `种子${seedId}`);
                data.push({
                    seedId,
                    name: cleanName,
                    requiredLevel: Number(item.level) || 0,
                    price: condList.length > 0 ? condList[0].price : 0,
                    priceId: condList.length > 0 ? condList[0].currencyId : 0,
                    image: getItemImageById(seedId) || '',
                    seasons: 1,
                    exp: 0,
                    growPhases: '',
                    growTime: 0,
                    size: 1,
                    plantSize: 1,
                    harvestCount: 0,
                    isActivity: isActivityItem(item),
                });
            }
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/config/fruits', async (_req: Request, res: Response) => {
        try {
            const { getAllFruits, getPlantByFruitId, getItemImageById, parseSells } = require('../../config/gameConfig');
            const fruits = getAllFruits();
            const data = fruits.map((fruit: any) => {
                const plant = getPlantByFruitId(fruit.id);
                const sellsList = parseSells(fruit.sells);
                const effectiveList = sellsList.length > 0 ? sellsList : parseSells(fruit.cond_sells);
                return {
                    id: fruit.id,
                    name: fruit.name,
                    type: fruit.type,
                    price: effectiveList.length > 0 ? effectiveList[0].price : 0,
                    priceId: effectiveList.length > 0 ? effectiveList[0].currencyId : 0,
                    sellCond: fruit.sell_cond || null,
                    condSells: fruit.cond_sells || null,
                    level: Number(fruit.level) || 0,
                    assetName: fruit.asset_name || '',
                    desc: fruit.desc || '',
                    effectDesc: fruit.effectDesc || '',
                    rarity: Number(fruit.rarity) || 0,
                    maxCount: Number(fruit.max_count) || 9999,
                    maxOwn: Number(fruit.max_own) || 9999,
                    plantId: plant ? plant.id : null,
                    seedId: plant ? plant.seed_id : null,
                    plantName: plant ? plant.name : null,
                    image: getItemImageById(fruit.id) || '',
                };
            });
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/config/items', async (req: Request, res: Response) => {
        try {
            const { getAllItems, getItemsByType, getItemImageById, parseSells } = require('../../config/gameConfig');
            const typeFilter = req.query.type ? Number(req.query.type) : null;
            const items = typeFilter ? getItemsByType(typeFilter) : getAllItems();
            const data = items.map((item: any) => {
                const sellsList = parseSells(item.sells);
                return {
                    id: item.id,
                    type: item.type,
                    name: item.name,
                    interactionType: item.interaction_type || '',
                    priceId: sellsList.length > 0 ? sellsList[0].currencyId : 0,
                    price: sellsList.length > 0 ? sellsList[0].price : 0,
                    sellCond: item.sell_cond || null,
                    condSells: item.cond_sells || null,
                    level: Number(item.level) || 0,
                    assetName: item.asset_name || '',
                    iconRes: item.icon_res || '',
                    maxCount: Number(item.max_count) || 9999,
                    maxOwn: Number(item.max_own) || 9999,
                    canUse: Number(item.can_use) || 0,
                    desc: item.desc || '',
                    effectDesc: item.effectDesc || '',
                    traitId: Number(item.trait_id) || 0,
                    layer: Number(item.layer) || 0,
                    rarity: Number(item.rarity) || 0,
                    rarityColor: item.rarity_color || '',
                    jumps: item.jumps || '',
                    image: getItemImageById(item.id) || '',
                };
            });
            res.json({ ok: true, data });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });
}
