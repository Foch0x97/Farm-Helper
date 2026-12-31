import { recordAccountReceipt } from '../account-ledger';
export {};

const { rpc, rpcActivity, inScene, withFriendRestaurant } = require('./transport');
const { types } = require('../../utils/proto');
const { getServerTimeSec, log, toNum } = require('../../utils/utils');
const { getUserState, sendMsgAsync } = require('../../utils/network');
const { getItemById } = require('../../config/gameConfig');
const cfg = require('../../config/restaurantConfig');

function toPlainMessage(message: any): any {
    if (!message) return null;
    if (typeof message.$type?.toObject === 'function') {
        return message.$type.toObject(message, { longs: Number, enums: Number, defaults: true, arrays: true, objects: true });
    }
    return message;
}

function toStrictInt(value: any): number {
    const n = Number(toNum(value));
    return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function normalizePlacedFurnitureList(rows: any): any[] {
    if (!Array.isArray(rows)) return [];
    return rows.map((row: any) => {
        const pos = row?.placement || row?.pos || {};
        const instanceId = toStrictInt(row?.instance_id ?? row?.instanceId);
        const itemId = toStrictInt(row?.item_id ?? row?.itemId ?? row?.furnitureCfgId);
        const skinId = toStrictInt(row?.skin?.skin_id ?? row?.skinId ?? row?.skin_id);
        const entry: Record<string, any> = {
            placement: {
                zone_id: toStrictInt(pos.zone_id ?? pos.zoneId) || 102,
                position_x: toStrictInt(pos.position_x ?? pos.positionX ?? pos.x),
                position_y: toStrictInt(pos.position_y ?? pos.positionY ?? pos.y),
                direction: Math.max(1, Math.min(4, toStrictInt(pos.direction) || 1)),
            },
        };
        if (instanceId > 0) entry.instance_id = instanceId;
        if (itemId > 0) entry.item_id = itemId;
        if (skinId > 0) entry.skin = { skin_id: skinId };
        return entry;
    });
}

function normalizeLayoutCovers(rows: any): any[] {
    if (!Array.isArray(rows)) return [];
    return rows
        .map((row: any) => {
            const itemId = toStrictInt(row?.item_id ?? row?.itemId);
            const cellIds = Array.isArray(row?.cell_ids ?? row?.cellIds)
                ? (row?.cell_ids ?? row?.cellIds).map(toStrictInt).filter((n: number) => n > 0)
                : [];
            if (!itemId || !cellIds.length) return null;
            return { item_id: itemId, cell_ids: cellIds };
        })
        .filter(Boolean);
}

function normalizeLayoutChangePayload(rawChange: any) {
    const src = rawChange || {};
    const removedRaw = src.removed_instance_ids ?? src.removedInstanceIds;
    return {
        added: normalizePlacedFurnitureList(src.added),
        updated: normalizePlacedFurnitureList(src.updated),
        removed_instance_ids: Array.isArray(removedRaw) ? removedRaw.map(toStrictInt).filter((n: number) => n > 0) : [],
        covers: normalizeLayoutCovers(src.covers),
    };
}

function sumDiamondCost(costs: any): number {
    if (!Array.isArray(costs)) return 0;
    return costs.reduce((sum: number, item: any) => {
        const id = toNum(item?.id ?? item?.item_id ?? item?.itemId);
        if (id !== 1004) return sum;
        return sum + Math.abs(toNum(item?.count ?? item?.amount));
    }, 0);
}

async function autoEquipBestSkins(): Promise<{ updatedCount: number; scoreGain: number }> {
    const restReply = await rpc('getRestaurant');
    const restaurant = restReply?.restaurant;
    const layoutId = toNum(restaurant?.layout?.layout_id) || 1;
    const layoutReply = await rpc('getLayout', { layout_id: layoutId });
    const layout = layoutReply?.layout || restaurant?.layout;
    if (!layout || !Array.isArray(layout.furnitures)) return { updatedCount: 0, scoreGain: 0 };
    const invReply = await rpc('getBuildInventory');
    const ownedSkins = new Set<number>((invReply?.skin_ids || []).map((id: any) => toNum(id)).filter(Boolean));
    if (!ownedSkins.size) return { updatedCount: 0, scoreGain: 0 };

    const updated: any[] = [];
    let scoreGain = 0;
    for (const f of layout.furnitures) {
        const itemId = toNum(f?.item_id);
        const instanceId = toNum(f?.instance_id);
        if (!itemId || !instanceId) continue;
        const candidates = cfg.getRestaurantFurnitureSkins(itemId).filter((s: any) => ownedSkins.has(toNum(s.id)));
        if (!candidates.length) continue;
        candidates.sort((a: any, b: any) => toNum(b.score) - toNum(a.score));
        const best = candidates[0];
        const curSkinId = toNum(f?.skin?.skin_id);
        const curScore = curSkinId ? toNum(cfg.getRestaurantFurnitureSkin(curSkinId)?.score) : 0;
        const bestScore = toNum(best.score);
        if (bestScore > curScore && toNum(best.id) !== curSkinId) {
            updated.push({
                instance_id: instanceId,
                item_id: itemId,
                placement: f.placement ? {
                    zone_id: toNum(f.placement.zone_id),
                    position_x: toNum(f.placement.position_x),
                    position_y: toNum(f.placement.position_y),
                    direction: toNum(f.placement.direction),
                } : undefined,
                skin: { skin_id: toNum(best.id) },
            });
            scoreGain += bestScore - curScore;
        }
    }
    if (!updated.length) return { updatedCount: 0, scoreGain: 0 };
    // 服务端要求先预览再保存，直接调用 SaveLayout 会报 1054410（缺少有效预览或版本不匹配）
    await rpc('previewSaveLayout', { layout_id: layoutId, change: { updated } });
    await rpc('saveLayout', { layout_id: layoutId, change: { updated }, name: String(layout.name || '') }, true);
    return { updatedCount: updated.length, scoreGain };
}

async function autoPlaceTables(): Promise<{ placedCount: number; message?: string }> {
    const restReply = await rpc('getRestaurant');
    const restaurant = restReply?.restaurant;
    const layoutId = toNum(restaurant?.layout?.layout_id) || 1;
    const layoutReply = await rpc('getLayout', { layout_id: layoutId });
    const layout = layoutReply?.layout || restaurant?.layout;
    const invReply = await rpc('getBuildInventory');
    if (!layout || !invReply) return { placedCount: 0, message: '未读取到布局与家具库存' };

    const invFurnitures = Array.isArray(invReply.furnitures) ? invReply.furnitures : [];
    const PLACEABLE_TYPES = ['桌椅', '灶台', '出餐台', '学艺台'];
    const FALLBACK_ZONE: Record<string, number> = { 桌椅: 102, 灶台: 101, 出餐台: 103, 学艺台: 107 };
    const typeNameById = cfg.FURNITURE_TYPE_NAMES || {};
    const typeIdByName: Record<string, number> = {};
    for (const key of Object.keys(typeNameById)) typeIdByName[String(typeNameById[key])] = Number(key);
    const limitByType = (typeId: number): number => {
        const raw = invReply?.limit_by_furniture_type;
        if (!raw) return 0;
        if (raw[typeId] !== undefined) return toNum(raw[typeId]);
        if (raw[String(typeId)] !== undefined) return toNum(raw[String(typeId)]);
        for (const key of Object.keys(raw)) {
            if (toNum(key) === typeId) return toNum(raw[key]);
        }
        return 0;
    };
    const placedFurnitures = Array.isArray(layout.furnitures) ? layout.furnitures : [];
    const idle = invFurnitures.filter((f: any) => {
        const meta = cfg.getRestaurantFurniture(toNum(f?.item_id));
        return !!meta && PLACEABLE_TYPES.includes(meta.furniture_type);
    });
    if (!idle.length) return { placedCount: 0, message: '仓库中没有可自动摆放的功能家具' };

    const footprintOf = (itemId: number, dir: number) => {
        const meta = cfg.getRestaurantFurniture(itemId);
        const rawW = Math.max(1, toNum(meta?.grid_size?.width) || 1);
        const rawH = Math.max(1, toNum(meta?.grid_size?.height) || 1);
        return (dir === 2 || dir === 4) ? { w: rawH, h: rawW } : { w: rawW, h: rawH };
    };
    const occupied = new Set<string>();
    const markOccupied = (fx: number, fy: number, w: number, h: number) => {
        for (let dx = 0; dx < Math.max(1, w); dx++) {
            for (let dy = 0; dy < Math.max(1, h); dy++) {
                occupied.add(`${fx + dx},${fy + dy}`);
            }
        }
    };
    for (const f of placedFurnitures) {
        const p = f?.placement;
        if (!p) continue;
        const meta = cfg.getRestaurantFurniture(toNum(f.item_id));
        if (meta?.furniture_type === '地毯' || meta?.furniture_type === '地板' || meta?.furniture_type === '墙纸') continue;
        const fp = footprintOf(toNum(f.item_id), toNum(p.direction) || 1);
        markOccupied(toNum(p.position_x), toNum(p.position_y), fp.w, fp.h);
    }

    const expX = toNum(restaurant?.expansion?.x) || toNum(layoutReply?.expansion?.x) || 0;
    const expY = toNum(restaurant?.expansion?.y) || toNum(layoutReply?.expansion?.y) || 0;
    const maxX = expX > 0 && expX <= 10 ? 14 + expX : Math.max(14, expX || 14);
    const maxY = expY > 0 && expY <= 10 ? 14 + expY : Math.max(14, expY || 14);
    const zoneRect = (zoneId: number) => {
        if (zoneId === 101) return { minX: 3, maxX: 5, minY: 5, maxY };
        if (zoneId === 102) return { minX: 7, maxX, minY: 3, maxY };
        if (zoneId === 103) return { minX: 6, maxX: 6, minY: 3, maxY };
        if (zoneId === 107) return { minX: 3, maxX: 5, minY: 3, maxY: 4 };
        return { minX: 3, maxX, minY: 3, maxY };
    };

    const added: any[] = [];
    let lastPreviewError = '';
    for (const type of PLACEABLE_TYPES) {
        const idleOfType = idle.filter((f: any) => cfg.getRestaurantFurniture(toNum(f?.item_id))?.furniture_type === type);
        if (!idleOfType.length) continue;
        const placedOfType = placedFurnitures.filter((f: any) => cfg.getRestaurantFurniture(toNum(f?.item_id))?.furniture_type === type);
        const template = placedOfType[0];
        const zoneId = toNum(template?.placement?.zone_id) || FALLBACK_ZONE[type] || 0;
        if (!zoneId) continue;
        const zb = zoneRect(zoneId);
        const direction = toNum(template?.placement?.direction) || (type === '桌椅' ? 2 : 1);
        const limit = limitByType(typeIdByName[type] || 0);
        if (limit > 0 && placedOfType.length >= limit) continue;
        const maxPlace = Math.min(idleOfType.length, 3, limit > 0 ? Math.max(0, limit - placedOfType.length) : 3);

        const candidates: Array<{ x: number; y: number }> = [];
        const candidateKeys = new Set<string>();
        const pushCandidate = (x: number, y: number) => {
            if (x < zb.minX || y < zb.minY || x > zb.maxX || y > zb.maxY) return;
            const key = `${x},${y}`;
            if (candidateKeys.has(key)) return;
            candidateKeys.add(key);
            candidates.push({ x, y });
        };
        const tx = toNum(template?.placement?.position_x);
        const ty = toNum(template?.placement?.position_y);
        if (tx && ty) {
            for (let radius = 1; radius <= 5; radius++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    for (let dy = -radius; dy <= radius; dy++) {
                        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                        pushCandidate(tx + dx, ty + dy);
                    }
                }
            }
        }
        for (let y = zb.minY; y <= zb.maxY; y++) {
            for (let x = zb.minX; x <= zb.maxX; x++) pushCandidate(x, y);
        }

        for (let idx = 0; idx < maxPlace; idx++) {
            const furniture = idleOfType[idx];
            const fp = footprintOf(toNum(furniture.item_id), direction);
            let chosen: any = null;
            let attempts = 0;
            for (const pos of candidates) {
                if (attempts >= 12 || chosen) break;
                if (pos.x + fp.w - 1 > zb.maxX || pos.y + fp.h - 1 > zb.maxY) continue;
                let fits = true;
                for (let dx = 0; dx < fp.w && fits; dx++) {
                    for (let dy = 0; dy < fp.h && fits; dy++) {
                        const key = `${pos.x + dx},${pos.y + dy}`;
                        if (occupied.has(key)) { fits = false; break; }
                    }
                }
                if (!fits) continue;
                attempts++;
                const candidate = {
                    instance_id: toNum(furniture.instance_id),
                    item_id: toNum(furniture.item_id),
                    placement: { zone_id: zoneId, position_x: pos.x, position_y: pos.y, direction },
                    skin: furniture.skin ? { skin_id: toNum(furniture.skin.skin_id) } : undefined,
                };
                try {
                    await rpc(
                        'previewSaveLayout',
                        { layout_id: layoutId, change: { added: [...added, candidate] } },
                        false,
                        { expectedErrorCodes: [1054405, 1054406, 1054407, 1054408] },
                    );
                    chosen = candidate;
                    markOccupied(pos.x, pos.y, fp.w, fp.h);
                } catch (error: any) {
                    lastPreviewError = String(error?.message || error || '');
                    if (/1020002|网络繁忙/.test(lastPreviewError)) throw error;
                }
            }
            if (chosen) added.push(chosen);
            else break;
        }
    }
    if (!added.length) {
        return { placedCount: 0, message: lastPreviewError ? `未找到合法的家具摆放坐标：${lastPreviewError}` : '未找到可用的空闲摆放坐标，请先扩建餐厅或调整布局' };
    }
    await rpc('previewSaveLayout', { layout_id: layoutId, change: { added } });
    await rpc('saveLayout', { layout_id: layoutId, change: { added }, name: String(layout.name || '') }, true);
    return { placedCount: added.length };
}

async function restockAllSlots(): Promise<{ restockedCount: number; failedCount: number }> {
    const restReply = await rpc('getRestaurant');
    const restaurant = restReply?.restaurant;
    const slots = [
        ...(restaurant?.dish_slots?.main_slot || []),
        ...(restaurant?.dish_slots?.side_slot || []),
    ];
    let restockedCount = 0;
    let failedCount = 0;
    let lastError: any = null;
    for (const slot of slots) {
        if (!slot || slot.unlocked === false) continue;
        const slotId = toNum(slot.slot_id);
        const dishId = toNum(slot.dish_id);
        const capacity = toNum(slot.capacity);
        const remaining = toNum(slot.remaining);
        if (!slotId || !dishId || capacity <= 0 || remaining >= capacity) continue;
        try {
            await rpc('restockDish', { slot: { slot_id: slotId, dish_id: dishId, count: capacity - remaining } }, true);
            restockedCount++;
        } catch (error) {
            failedCount++;
            lastError = error;
        }
    }
    if (!restockedCount && lastError) throw lastError;
    return { restockedCount, failedCount };
}

async function execute(action: string, input: any = {}): Promise<any> {
    const data = input || {};
    switch (action) {
        case 'getRestaurant': return rpc('getRestaurant');
        case 'createRestaurant': return rpc('createRestaurant', { name: String(data.name || ''), cuisine_id: toNum(data.cuisineId), character_id: toNum(data.characterId) }, true);
        case 'renameRestaurant': return rpc('renameRestaurant', { name: String(data.name || '') }, true);
        case 'setCharacter': return rpc('setRestaurantCharacter', { character_id: toNum(data.characterId) }, true);
        case 'processOrders': {
            const orders = Array.isArray(data.orders) ? data.orders.map((row: any) => ({ place_id: toNum(row.place_id ?? row.placeId), client_order_id: toNum(row.client_order_id ?? row.clientOrderId) })) : [];
            const checkout_order_ids = Array.isArray(data.checkoutOrderIds)
                ? data.checkoutOrderIds.map(toNum)
                : Array.isArray(data.checkout_order_ids)
                    ? data.checkout_order_ids.map(toNum)
                    : [];
            return rpc('processOrders', { orders, checkout_order_ids, timestamp: toNum(data.timestamp) || getServerTimeSec() * 1000 }, true);
        }
        case 'restockDish': {
            if (data.all) return restockAllSlots();
            return rpc('restockDish', { slot: { slot_id: toNum(data.slotId ?? data.slot_id), dish_id: toNum(data.dishId ?? data.dish_id), count: toNum(data.count) } }, true);
        }
        case 'restockAll': return restockAllSlots();
        case 'researchRecipe': return rpc('researchRecipe', { dish_id: toNum(data.dishId ?? data.dish_id) }, true);
        case 'speedUpResearch': return rpc('speedUpRecipeResearch', { dish_id: toNum(data.dishId ?? data.dish_id), count: toNum(data.count) || 1 }, true);
        case 'selectCuisine': return rpc('selectCuisine', { cuisine_id: toNum(data.cuisineId ?? data.cuisine_id) }, true);
        case 'trialRecipe': {
            const expectedErrorCodes = Array.isArray(data.expectedErrorCodes)
                ? data.expectedErrorCodes.map(toNum).filter((n: number) => n > 0)
                : [];
            return rpc(
                'trialRecipe',
                { dish_id: toNum(data.dishId ?? data.dish_id), ingredient_ids: (data.ingredientIds || data.ingredient_ids || []).map(toNum) },
                true,
                expectedErrorCodes.length ? { expectedErrorCodes } : {},
            );
        }
        case 'revealRecipe': return rpc('revealRecipe', { dish_id: toNum(data.dishId ?? data.dish_id) }, true);
        case 'replaceDish': return rpc('replaceDish', { slot_id: toNum(data.slotId ?? data.slot_id), dish_id: toNum(data.dishId ?? data.dish_id) }, true);
        case 'recycleDish': {
            const slotId = toNum(data.slotId ?? data.slot_id);
            const dishId = toNum(data.dishId ?? data.dish_id);
            const count = toNum(data.count);
            if (slotId <= 0 || dishId <= 0 || count <= 0) {
                throw Object.assign(new Error('回收参数无效：需要有效的槽位、菜品与数量'), { code: 'INVALID_CONFIG' });
            }
            // 免费起始菜回收价为 0，服务端 RecycleDish 会返回 1000020 请求参数错误；直接换菜即可，无需回收。
            const dish = cfg.getRestaurantDish(dishId);
            const recycleCoin = cfg.parseRestaurantCosts(dish?.recycle_price).find((row: any) => toNum(row?.id) === 1034);
            if (!recycleCoin || toNum(recycleCoin.count) <= 0) {
                throw Object.assign(new Error('该菜品回收价为 0，无需回收，可直接换菜'), { code: 'RECYCLE_NOT_AVAILABLE' });
            }
            return rpc('recycleDish', { slot_id: slotId, dish_id: dishId, count }, true);
        }
        case 'expandLayout': return rpc('expandLayout', { x_cells: toNum(data.xCells ?? data.x_cells), y_cells: toNum(data.yCells ?? data.y_cells) }, true);
        case 'upgradeFurniture': return rpc('upgradeFurniture', { instance_id: toNum(data.instanceId ?? data.instance_id) }, true);
        case 'switchLayout': return rpc('switchLayout', { layout_id: toNum(data.layoutId ?? data.layout_id) }, true);
        case 'buyLayout': return rpc('buyLayout', { layout_id: toNum(data.layoutId ?? data.layout_id), expected_costs: Array.isArray(data.expectedCosts) ? data.expectedCosts.map((row: any) => ({ id: toNum(row.id), count: toNum(row.count) })) : [] }, true);
        case 'renameLayout': return rpc('renameLayout', { layout_id: toNum(data.layoutId ?? data.layout_id), name: String(data.name || '') }, true);
        case 'saveLayout': {
            const layoutId = toNum(data.layoutId ?? data.layout_id) || 1;
            const change = normalizeLayoutChangePayload(data.change);
            if (data.skipPreview !== true) {
                const previewReply = await rpc('previewSaveLayout', { layout_id: layoutId, change });
                const diamondCost = sumDiamondCost(previewReply?.costs);
                if (diamondCost > 0 && data.allowDiamond !== true) {
                    throw Object.assign(
                        new Error(`本次保存布局将消耗钻石 ×${diamondCost}，请先预览确认后再保存`),
                        { code: 'LAYOUT_DIAMOND_PROTECTED', diamondCost },
                    );
                }
            }
            return rpc('saveLayout', { layout_id: layoutId, change, name: String(data.name || '') }, true);
        }
        case 'previewSaveLayout': {
            const layoutId = toNum(data.layoutId ?? data.layout_id) || 1;
            const change = normalizeLayoutChangePayload(data.change);
            return rpc('previewSaveLayout', { layout_id: layoutId, change });
        }
        case 'getLayoutSet': return rpc('getLayoutSet');
        case 'getLayout': return rpc('getLayout', { layout_id: toNum(data.layoutId ?? data.layout_id) });
        case 'getBuildInventory': return rpc('getBuildInventory');
        case 'getDecorLevelRewards': return rpc('getDecorLevelRewards');
        case 'getFurnitureLimits': return rpc('getFurnitureLimits', { type: toNum(data.type), start_level: toNum(data.startLevel), end_level: toNum(data.endLevel) });
        case 'hireStaff': {
            const targets = Array.isArray(data.targets)
                ? data.targets
                : [{ source: toNum(data.source), target_id: toNum(data.targetId ?? data.target_id), tier_id: toNum(data.tierId ?? data.tier_id), job: toNum(data.job), ark_token: String(data.arkToken || ''), cfg_id: toNum(data.cfgId ?? data.cfg_id) }];
            return rpc('hireStaff', { targets }, true);
        }
        case 'changeStaffJob': return rpc('changeStaffJob', { employment_id: toNum(data.employmentId ?? data.employment_id), job: toNum(data.job) }, true);
        case 'previewDismissStaff': return rpc('previewDismissStaff', { employment_id: toNum(data.employmentId ?? data.employment_id) });
        case 'dismissStaff': return rpc('dismissStaff', { employment_id: toNum(data.employmentId ?? data.employment_id) }, true);
        case 'claimWage': {
            const reply = await rpc('claimWage', { employment_ids: (data.employmentIds || data.employment_ids || [toNum(data.employmentId ?? data.employment_id)]).map(toNum).filter(Boolean) }, true);
            const rewards = normalizeRestaurantRewards(reply?.rewards);
            recordRestaurantRewards('领取兼职工资', rewards);
            return { ...toPlainMessage(reply), rewards };
        }
        case 'claimEmploymentReward': {
            const reply = await rpc('claimEmploymentReward', { employment_ids: (data.employmentIds || data.employment_ids || [toNum(data.employmentId ?? data.employment_id)]).map(toNum).filter(Boolean) }, true);
            const rewards = normalizeRestaurantRewards(reply?.rewards);
            recordRestaurantRewards('领取雇佣奖励', rewards);
            return { ...toPlainMessage(reply), rewards };
        }
        case 'resignEmployment': return rpc('resignEmployment', { employment_id: toNum(data.employmentId ?? data.employment_id) }, true);
        case 'previewResignEmployment': return rpc('previewResignEmployment', { employment_id: toNum(data.employmentId ?? data.employment_id) });
        case 'getEmploymentRecords': return rpc('getEmploymentRecords');
        case 'getStaffCandidates': return rpc('getStaffCandidates', { ark_sharer_gid: toNum(data.arkSharerGid ?? data.ark_sharer_gid), ark_token: String(data.arkToken || data.ark_token || '') });
        case 'getEmployOverview': return rpc('getEmployOverview');
        case 'getVisitorView': {
            const hostGid = toNum(data.hostGid ?? data.host_gid);
            const hostType = toNum(data.hostType ?? data.host_type);
            return withFriendRestaurant(hostGid, hostType, () => rpc('getRestaurantVisitorView', { host_gid: hostGid, host_type: hostType }));
        }
        case 'claimTasks': return require('./tasks').claimAllDetailed();
        case 'claimTask': return require('./tasks').claimOne(
            toNum(data.taskId ?? data.task_id),
            !!data.doShared,
            { desc: String(data.desc || ''), shareMultiple: toNum(data.shareMultiple ?? data.share_multiple) },
        );
        case 'claimDailyGift': return require('./mall').claimDailyGiftDetailed();
        case 'claimShareGift': return require('./mall').claimRestaurantShareGiftDetailed(!!data.force);
        case 'buyMallGoods': return require('./mall').purchaseGoods(toNum(data.goodsId ?? data.goods_id), Math.max(1, toNum(data.count) || 1));
        case 'claimEventTask': {
            const reply = await executeActivity('Operate', { id: toNum(data.activityId ?? data.id), cmd: 82, task_claim: { task_id: toNum(data.taskId ?? data.task_id) } });
            const rewards = normalizeRestaurantRewards([
                ...(Array.isArray(reply?.task_claim?.awards) ? reply.task_claim.awards : []),
                ...(Array.isArray(reply?.rewards) ? reply.rewards : []),
                ...(Array.isArray(reply?.items) ? reply.items : []),
            ]);
            recordRestaurantRewards('领取餐厅活动任务', rewards);
            return { ...toPlainMessage(reply), rewards };
        }
        case 'claimEventTier': {
            const reply = await executeActivity('Operate', { id: toNum(data.activityId ?? data.id), cmd: 83, task_tier_claim: { tier_id: toNum(data.tierId ?? data.tier_id) } });
            const rewards = normalizeRestaurantRewards([
                ...(Array.isArray(reply?.task_tier_claim?.awards) ? reply.task_tier_claim.awards : []),
                ...(Array.isArray(reply?.rewards) ? reply.rewards : []),
                ...(Array.isArray(reply?.items) ? reply.items : []),
            ]);
            recordRestaurantRewards('领取餐厅活动档位', rewards);
            return { ...toPlainMessage(reply), rewards };
        }
        case 'claimGrowthFundTier': {
            const reply = await executeActivity('Operate', { id: toNum(data.activityId ?? data.id), cmd: 76, growth_fund_claim: { tier_id: toNum(data.tierId ?? data.tier_id) } });
            const rewards = normalizeRestaurantRewards([
                ...(Array.isArray(reply?.growth_fund_claim?.awards) ? reply.growth_fund_claim.awards : []),
                ...(Array.isArray(reply?.rewards) ? reply.rewards : []),
                ...(Array.isArray(reply?.items) ? reply.items : []),
            ]);
            recordRestaurantRewards('领取爆单计划奖励', rewards);
            return { ...toPlainMessage(reply), rewards };
        }
        case 'claimInviteTier': {
            const tierIds = Array.isArray(data.tierIds ?? data.tier_ids)
                ? (data.tierIds ?? data.tier_ids).map(toNum).filter(Boolean)
                : [toNum(data.tierId ?? data.tier_id)].filter(Boolean);
            const reply = await executeActivity('Operate', { id: toNum(data.activityId ?? data.id), cmd: 110, invite_gift_claim_all: { tier_ids: tierIds } });
            const rewards = normalizeRestaurantRewards([
                ...(Array.isArray(reply?.invite_gift_claim_all?.awards) ? reply.invite_gift_claim_all.awards : []),
                ...(Array.isArray(reply?.rewards) ? reply.rewards : []),
                ...(Array.isArray(reply?.items) ? reply.items : []),
            ]);
            recordRestaurantRewards('领取餐厅相聚奖励', rewards);
            return { ...toPlainMessage(reply), rewards };
        }
        case 'autoEquipBestSkins': return autoEquipBestSkins();
        case 'autoPlaceTables': return autoPlaceTables();
        case 'getStudyCandidates': {
            const hostGid = toNum(data.hostGid ?? data.host_gid);
            const hostType = toNum(data.hostType ?? data.host_type);
            return withFriendRestaurant(hostGid, hostType, () => rpc('getStudyCandidates', { host_gid: hostGid, host_type: hostType }));
        }
        case 'dispatchStudy': {
            const hostGid = toNum(data.hostGid ?? data.host_gid);
            const hostType = toNum(data.hostType ?? data.host_type);
            return withFriendRestaurant(hostGid, hostType, () => rpc('dispatchStudy', { host_gid: hostGid, dish_id: toNum(data.dishId ?? data.dish_id), host_type: hostType }, true));
        }
        case 'recallStudy': return rpc('recallStudy', { dispatch_id: toNum(data.dispatchId ?? data.dispatch_id) }, true);
        case 'payStudyTuition': {
            const dispatchId = toNum(data.dispatchId ?? data.dispatch_id);
            const allowDiamond = data.allowDiamond === true;
            let tuitionItemId = toNum(data.tuitionItemId ?? data.tuition_item_id);
            if (!allowDiamond && !tuitionItemId && dispatchId > 0) {
                try {
                    const dispatches = await rpc('getStudyDispatches');
                    const matched = (Array.isArray(dispatches?.records) ? dispatches.records : [])
                        .find((row: any) => toNum(row?.dispatch_id) === dispatchId);
                    tuitionItemId = toNum(matched?.tuition?.id);
                } catch {}
            }
            if (!allowDiamond && tuitionItemId === 1004) {
                throw Object.assign(
                    new Error('该偷师待缴学费需消耗钻石，未确认的操作已拦截；请在好友偷师页手动确认支付'),
                    { code: 'STUDY_TUITION_DIAMOND_BLOCKED' },
                );
            }
            return rpc('payStudyTuition', { dispatch_id: dispatchId }, true);
        }
        case 'getStudyDispatches': return rpc('getStudyDispatches');
        case 'getHostLearners': return rpc('getHostLearners');
        case 'previewEvictLearner': return rpc('previewEvictLearner', { learner_gid: toNum(data.learnerGid ?? data.learner_gid), dispatch_id: toNum(data.dispatchId ?? data.dispatch_id) });
        case 'evictLearner': return rpc('evictLearner', { learner_gid: toNum(data.learnerGid ?? data.learner_gid), dispatch_id: toNum(data.dispatchId ?? data.dispatch_id), preview_token: String(data.previewToken || data.preview_token || '') }, true);
        case 'exposeLearner': return rpc('exposeLearner', { host_gid: toNum(data.hostGid ?? data.host_gid), learner_gid: toNum(data.learnerGid ?? data.learner_gid), dispatch_id: toNum(data.dispatchId ?? data.dispatch_id) }, true);
        case 'cleanTrash': {
            const hostGid = toNum(data.hostGid ?? data.host_gid);
            let trashIds = (data.trashIds || data.trash_ids || []).map(toNum).filter(Boolean);
            return withFriendRestaurant(hostGid, 0, async () => {
                if (hostGid > 0 && !trashIds.length) {
                    const view = await rpc('getRestaurantVisitorView', { host_gid: hostGid, host_type: 0 });
                    const trashes = view?.restaurant?.social?.trashes || [];
                    trashIds = trashes.map((t: any) => toNum(t?.trash_id)).filter(Boolean);
                }
                return rpc('cleanTrash', { host_gid: hostGid, trash_ids: trashIds }, true);
            });
        }
        case 'cleanSocialItems': return rpc('cleanSocialItems', { instance_ids: (data.instanceIds || data.instance_ids || []).map(toNum) }, true);
        case 'moochDish': {
            const hostGid = toNum(data.hostGid ?? data.host_gid);
            return withFriendRestaurant(hostGid, 0, () => rpc('moochDish', { host_gid: hostGid }, true));
        }
        case 'trustCheckStart': return rpc('trustCheckStart', { employment_id: toNum(data.employmentId ?? data.employment_id), option: toNum(data.option) }, true);
        case 'trustCheckDecide': return rpc('trustCheckDecide', { employment_id: toNum(data.employmentId ?? data.employment_id), check_id: toNum(data.checkId ?? data.check_id), option: toNum(data.option) }, true);
        case 'trustCheckMarkViewed': return rpc('trustCheckMarkViewed', { employment_id: toNum(data.employmentId ?? data.employment_id), check_id: toNum(data.checkId ?? data.check_id) }, true);
        case 'useItem': {
            const itemId = toNum(data.itemId ?? data.item_id);
            const count = Math.max(1, toNum(data.count) || 1);
            const metadata = getItemById(itemId);
            let uid = toNum(data.uid ?? data.itemUid);
            if (!uid && itemId > 0) {
                // 官方 ItemService.Use 对餐厅外卖与放置类道具要求携带背包条目 uid，未传时自动补查场景 3 背包
                const bagReply = await rpc('bag', { global_scene_id: 3 }).catch(() => null);
                const pool = [
                    ...(Array.isArray(bagReply?.physical_items) ? bagReply.physical_items : []),
                    ...(Array.isArray(bagReply?.virtual_items) ? bagReply.virtual_items : []),
                    ...(Array.isArray(bagReply?.item_bag?.items) ? bagReply.item_bag.items : []),
                ];
                const matched = pool.find((entry: any) => toNum(entry?.id ?? entry?.item_id) === itemId && toNum(entry?.uid) > 0);
                if (matched) uid = toNum(matched.uid);
            }
            const hostGid = toNum(data.hostGid ?? data.host_gid);
            const useConfigId = toNum(data.useConfigId ?? data.use_config_id);
            const hasTarget = !!(hostGid || useConfigId || data.useConfigId !== undefined || data.use_config_id !== undefined);
            const effectiveHostGid = hostGid || toNum(getUserState().gid);
            const itemPayload: Record<string, any> = uid > 0 ? { id: itemId, count, uid } : { id: itemId, count };
            const targetCandidates: Array<Record<string, any> | undefined> = [];
            if (hasTarget) {
                targetCandidates.push({ host_gid: effectiveHostGid, use_config_id: useConfigId });
                if (useConfigId === 0) {
                    targetCandidates.push({ host_gid: effectiveHostGid });
                } else if (hostGid > 0) {
                    targetCandidates.push({ host_gid: effectiveHostGid, use_config_id: 0 });
                    targetCandidates.push({ host_gid: effectiveHostGid });
                }
            } else {
                targetCandidates.push(undefined);
                if (effectiveHostGid > 0) {
                    targetCandidates.push({ host_gid: effectiveHostGid, use_config_id: 0 });
                }
            }
            let reply: any = null;
            let lastError: any = null;
            for (const target of targetCandidates) {
                try {
                    const request = types.UseRequest.create({ item: itemPayload, target });
                    const body = types.UseRequest.encode(request).finish();
                    const { body: replyBody } = await sendMsgAsync('gamepb.itempb.ItemService', 'Use', body);
                    reply = types.UseReply.decode(replyBody);
                    break;
                } catch (cause: any) {
                    lastError = cause;
                    const errText = `${cause?.code ?? ''} ${cause?.message || cause || ''}`;
                    if (!errText.includes('1000020')) throw cause;
                }
            }
            if (!reply) throw lastError;
            return { reply, metadata };
        }
        default: throw Object.assign(new Error(`未知餐厅操作: ${action}`), { code: 'INVALID_ACTION' });
    }
}

async function executeActivity(method: 'List' | 'Operate', input: any = {}): Promise<any> {
    if (method === 'List') return rpcActivity('List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
    try {
        return await rpcActivity('Operate', 'OperateRequest', 'OperateReply', input);
    } finally {
        const center = require('../activity-center');
        if (center && typeof center.invalidateSceneActivityCache === 'function') {
            center.invalidateSceneActivityCache(3);
        }
    }
}

const MANUAL_LOG_META: Record<string, { label: string; event: string }> = {
    createRestaurant: { label: '开设餐厅', event: 'restaurant_manual' },
    renameRestaurant: { label: '修改餐厅名称', event: 'restaurant_manual' },
    setCharacter: { label: '切换店长形象', event: 'restaurant_manual' },
    processOrders: { label: '手动上菜/结账', event: 'restaurant_manual' },
    restockDish: { label: '单槽补货', event: 'restaurant_manual' },
    restockAll: { label: '一键补货', event: 'restaurant_manual' },
    researchRecipe: { label: '开始研发菜谱', event: 'restaurant_research' },
    speedUpResearch: { label: '加速菜谱研发', event: 'restaurant_research' },
    selectCuisine: { label: '选择主菜系', event: 'restaurant_research' },
    trialRecipe: { label: '试菜研发', event: 'restaurant_research' },
    revealRecipe: { label: '揭晓菜谱配方', event: 'restaurant_research' },
    replaceDish: { label: '替换在售菜品', event: 'restaurant_manual' },
    recycleDish: { label: '回收菜品', event: 'restaurant_manual' },
    expandLayout: { label: '扩建餐厅', event: 'restaurant_build' },
    upgradeFurniture: { label: '升级家具', event: 'restaurant_build' },
    switchLayout: { label: '切换布局方案', event: 'restaurant_build' },
    buyLayout: { label: '解锁布局方案', event: 'restaurant_build' },
    renameLayout: { label: '重命名布局方案', event: 'restaurant_build' },
    saveLayout: { label: '保存装修布局', event: 'restaurant_build' },
    autoEquipBestSkins: { label: '一键装备最高分皮肤', event: 'restaurant_skin' },
    autoPlaceTables: { label: '一键摆放空闲桌椅', event: 'restaurant_build' },
    hireStaff: { label: '雇佣员工', event: 'restaurant_staff' },
    changeStaffJob: { label: '调整员工岗位', event: 'restaurant_staff' },
    dismissStaff: { label: '解雇员工', event: 'restaurant_staff' },
    claimWage: { label: '领取兼职工资', event: 'restaurant_staff' },
    claimEmploymentReward: { label: '领取雇佣奖励', event: 'restaurant_staff' },
    resignEmployment: { label: '辞去兼职', event: 'restaurant_staff' },
    dispatchStudy: { label: '派遣偷师学艺', event: 'restaurant_study' },
    recallStudy: { label: '召回偷师', event: 'restaurant_study' },
    payStudyTuition: { label: '缴纳偷师学费', event: 'restaurant_study' },
    evictLearner: { label: '驱赶偷师者', event: 'restaurant_study' },
    exposeLearner: { label: '揭穿偷师者', event: 'restaurant_study' },
    cleanTrash: { label: '打扫餐厅垃圾', event: 'restaurant_social' },
    cleanSocialItems: { label: '清理社交道具', event: 'restaurant_social' },
    moochDish: { label: '好友餐厅蹭饭', event: 'restaurant_social' },
    trustCheckStart: { label: '发起兼职互动', event: 'restaurant_staff' },
    trustCheckDecide: { label: '处理兼职互动', event: 'restaurant_staff' },
    buyMallGoods: { label: '餐厅商城购买', event: 'restaurant_daily_gift' },
    claimShareGift: { label: '领取餐厅分享礼包', event: 'restaurant_daily_share' },
    claimEventTask: { label: '领取餐厅活动任务', event: 'restaurant_event' },
    claimEventTier: { label: '领取餐厅活动档位', event: 'restaurant_event' },
    claimGrowthFundTier: { label: '领取爆单计划奖励', event: 'restaurant_event' },
    claimInviteTier: { label: '领取餐厅相聚奖励', event: 'restaurant_event' },
    useItem: { label: '使用餐厅道具', event: 'restaurant_manual' },
};

function normalizeRestaurantRewards(items: any): Array<{ id: number; name: string; count: number }> {
    const merged = new Map<number, { id: number; name: string; count: number }>();
    for (const item of Array.isArray(items) ? items : []) {
        const id = toNum(item?.id ?? item?.item_id);
        const count = toNum(item?.count);
        if (!id || count <= 0) continue;
        const prev = merged.get(id);
        if (prev) prev.count += count;
        else merged.set(id, { id, name: String(cfg.getRestaurantItemName(id, getItemById(id)?.name)), count });
    }
    return Array.from(merged.values());
}

function recordRestaurantRewards(label: string, rewards: any): void {
    const normalized = normalizeRestaurantRewards(rewards);
    if (!normalized.length) return;
    recordAccountReceipt(
        `餐厅 · ${label}`,
        normalized.map((item) => ({ id: item.id, count: String(item.count) })),
    );
}

async function manual(action: string, input: any = {}): Promise<any> {
    let result: any;
    try {
        result = await inScene(async () => execute(action, input));
    } finally {
        const svc = require('./service');
        if (svc && typeof svc.invalidateRestaurantCache === 'function') svc.invalidateRestaurantCache();
    }
    const plain = result?.reply ? { ...toPlainMessage(result.reply), metadata: result.metadata || null } : toPlainMessage(result);
    const logMeta = MANUAL_LOG_META[action];
    if (logMeta) {
        const rewards = normalizeRestaurantRewards(plain?.rewards);
        const rewardSuffix = rewards.length
            ? ` → ${rewards.map((item) => `${item.name} ×${item.count.toLocaleString('zh-CN')}`).join('、')}`
            : '';
        const extra = action === 'autoEquipBestSkins' && plain?.updatedCount !== undefined
            ? `（更新 ${toNum(plain.updatedCount)} 件）`
            : action === 'autoPlaceTables' && plain?.placedCount !== undefined
                ? `（摆放 ${toNum(plain.placedCount)} 件）`
                : action === 'useItem' && plain?.metadata?.name
                    ? `（${plain.metadata.name} ×${Math.max(1, toNum(input?.count) || 1)}）`
                    : rewardSuffix;
        log('餐厅', `${logMeta.label}${extra}`, {
            module: 'restaurant',
            event: logMeta.event,
            result: 'ok',
            action,
        });
    }
    return plain;
}

module.exports = { execute, executeActivity, manual, toPlainMessage, normalizeRestaurantRewards, normalizeLayoutChangePayload };
