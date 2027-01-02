import { recordAccountReceipt } from '../account-ledger';
export {};

const { sendMsgAsync } = require('../../utils/network');
const { types } = require('../../utils/proto');
const { toNum, log, getSystemDateKey } = require('../../utils/utils');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
const cfg = require('../../config/restaurantConfig');
const share = require('../share');

let shareGiftDoneDate = '';
let shareGiftLastTryAt = 0;

async function getMallList(slotType: number = 8, manualOpen: boolean = false): Promise<any> {
    const body = types.GetMallListBySlotTypeRequest.encode(types.GetMallListBySlotTypeRequest.create({
        slot_type: slotType,
        is_manual_open: manualOpen,
        global_scene_id: 3,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.mallpb.MallService', 'GetMallListBySlotType', body);
    return types.GetMallListBySlotTypeResponse.decode(replyBody);
}

function mapMallRewards(items: any[]): Array<{ id: number; name: string; count: number }> {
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

async function purchaseGoods(goodsId: number, count: number = 1): Promise<any> {
    const id = Number(goodsId);
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw Object.assign(new Error('商品编号无效'), { code: 'INVALID_GOODS_ID' });
    }
    const qty = Number(count);
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 9999) {
        throw Object.assign(new Error('购买数量需为 1 ~ 9999 之间的整数'), { code: 'INVALID_PURCHASE_COUNT' });
    }
    const body = types.PurchaseRequest.encode(types.PurchaseRequest.create({ goods_id: id, count: qty })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.mallpb.MallService', 'Purchase', body);
    const reply = types.PurchaseResponse.decode(replyBody);
    if (reply.success !== true) throw new Error('商城未确认购买成功');
    const rewards = mapMallRewards(reply?.reward_items || []);
    if (rewards.length) {
        recordAccountReceipt(`餐厅 · 商城购买（#${id}）`, rewards.map((item) => ({ id: item.id, count: String(item.count) })));
    }
    const plain = typeof reply?.$type?.toObject === 'function'
        ? reply.$type.toObject(reply, { longs: Number, enums: Number, defaults: true, arrays: true, objects: true })
        : reply;
    return { ...plain, rewards };
}

function mapMallProduct(g: any, slotType: number, balances: Map<number, number> | null = null) {
    const priceId = toNum(g?.price?.id);
    const priceCount = toNum(g?.price?.count);
    const discountPrice = toNum(g?.discount_price);
    const effectivePrice = discountPrice > 0 ? discountPrice : priceCount;
    const limit = g?.purchase_limit || null;
    const limitCount = toNum(limit?.limit_count);
    const boughtCount = toNum(limit?.bought_count);
    const rewards = Array.isArray(g?.reward_items) ? g.reward_items.map((item: any) => {
        const id = toNum(item?.id);
        return {
            id,
            count: toNum(item?.count),
            name: String(cfg.getRestaurantItemName(id, getItemById(id)?.name)),
            image: String(getItemImageById(id) || ''),
        };
    }) : [];
    const limitType = toNum(limit?.limit_type);
    const hasLimit = limitType > 0 && limitCount > 0;
    const soldOut = hasLimit && boughtCount >= limitCount;
    const adOnly = !!g?.ad_only;
    const shareOnly = !!g?.share?.share_only && toNum(g?.share?.share_status) !== 2;
    const isOwned = !!g?.is_owned;
    const isFree = g?.is_free === true || effectivePrice === 0;
    const insufficientBalance = !isFree && !!balances && priceId > 0 && effectivePrice > 0
        && (balances.get(priceId) || 0) < effectivePrice;

    let unavailableReason = '';
    if (soldOut) unavailableReason = '已售罄';
    else if (isOwned) unavailableReason = '已拥有';
    else if (shareOnly) unavailableReason = '需先分享';
    else if (adOnly) unavailableReason = '需观看广告';
    else if (insufficientBalance) unavailableReason = '余额不足';
    // 不限购商品回包可能省略 is_available，仅在有限购标记且服务端明确不可购时拦截
    if (!unavailableReason && g?.is_available === false && hasLimit) {
        unavailableReason = '暂不可购';
    }
    const isAvailable = !unavailableReason;
    return {
        goodsId: toNum(g?.goods_id),
        slotType,
        name: String(g?.name || rewards[0]?.name || `商品 #${toNum(g?.goods_id)}`),
        isFree,
        isAvailable,
        isOwned,
        adOnly,
        shareOnly,
        insufficientBalance,
        unavailableReason,
        discountText: String(g?.discount_text || ''),
        isDiscounted: !!g?.is_discounted,
        price: {
            id: priceId,
            count: priceCount,
            name: String(cfg.getRestaurantItemName(priceId, getItemById(priceId)?.name)),
            image: String(getItemImageById(priceId) || ''),
            balance: balances && priceId > 0 && balances.has(priceId) ? Number(balances.get(priceId)) : null,
        },
        discountPrice: discountPrice > 0 ? discountPrice : null,
        limitType,
        boughtCount,
        limitCount,
        remaining: hasLimit ? Math.max(0, limitCount - boughtCount) : null,
        soldOut,
        rewards,
    };
}

async function getMallOverview(balances: Map<number, number> | null = null): Promise<{ tabs: Array<{ slotType: number; label: string; refreshCountdown: number; products: any[] }> }> {
    const slotDefs = [
        { slotType: 8, label: '餐厅礼包' },
        { slotType: 9, label: '精选特惠' },
    ];
    const tabs: Array<{ slotType: number; label: string; refreshCountdown: number; products: any[] }> = [];
    for (const def of slotDefs) {
        try {
            const reply = await getMallList(def.slotType, true);
            const rawList = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
            const products = rawList.filter((g: any) => g && toNum(g.goods_id) > 0).map((g: any) => mapMallProduct(g, def.slotType, balances));
            if (products.length || def.slotType === 8) {
                tabs.push({
                    slotType: def.slotType,
                    label: def.label,
                    refreshCountdown: toNum(reply?.refresh_countdown),
                    products,
                });
            }
        } catch {}
    }
    return { tabs };
}

function freeClaimableGoods(reply: any): any[] {
    const goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
    return goods.filter((g: any) => {
        if (!g || !toNum(g.goods_id)) return false;
        if (g.is_free !== true && toNum(g.price?.count) !== 0) return false;
        if (g.ad_only || g.share?.share_only || /分享/.test(String(g.name || ''))) return false;
        if (g.is_available === false) return false;
        const limit = g.purchase_limit;
        if (limit && toNum(limit.limit_count) > 0 && toNum(limit.bought_count) >= toNum(limit.limit_count)) return false;
        return true;
    });
}

async function claimDailyGiftDetailed(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    try {
        const reply = await getMallList(8);
        const free = freeClaimableGoods(reply);
        let bought = 0;
        const collected: Array<{ id: number; name: string; count: number }> = [];
        for (const g of free) {
            try {
                const res = await purchaseGoods(toNum(g.goods_id), 1);
                if (Array.isArray(res?.rewards) && res.rewards.length) collected.push(...res.rewards);
                else if (Array.isArray(g?.reward_items)) collected.push(...mapMallRewards(g.reward_items));
                bought++;
            } catch (error: any) {
                log('餐厅', `每日礼包领取失败：${g.name || g.goods_id} ${error?.message || error}`, {
                    module: 'restaurant',
                    event: 'restaurant_daily_gift',
                    result: 'error',
                    goodsId: toNum(g.goods_id),
                });
            }
        }
        const rewards = mapMallRewards(collected);
        if (bought > 0) {
            const rewardText = rewards.map(r => `${r.name}×${r.count}`).join('、');
            log('餐厅', `领取餐厅商城每日礼包${rewardText ? ` → ${rewardText}` : ` ×${bought}`}`, {
                module: 'restaurant',
                event: 'restaurant_daily_gift',
                result: 'ok',
                count: bought,
            });
        }
        return { claimed: bought, rewards };
    } catch (error: any) {
        log('餐厅', `读取餐厅商城失败：${error?.message || error}`, {
            module: 'restaurant',
            event: 'restaurant_daily_gift',
            result: 'error',
        });
        return { claimed: 0, rewards: [] };
    }
}

async function claimDailyGift(): Promise<number> {
    const res = await claimDailyGiftDetailed();
    return res.claimed;
}

async function claimRestaurantShareGiftDetailed(force: boolean = false): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    const today = getSystemDateKey();
    if (!force && shareGiftDoneDate === today) return { claimed: 0, rewards: [] };
    if (!force && Date.now() - shareGiftLastTryAt < 60_000) return { claimed: 0, rewards: [] };
    shareGiftLastTryAt = Date.now();
    let claimed = 0;
    let handled = false;
    const collected: Array<{ id: number; name: string; count: number }> = [];
    try {
        try {
            await share.reportShareById(204, 3001);
        } catch (error: any) {
            if (!String(error?.message || error).includes('1009001')) {
                log('餐厅', `餐厅每日分享上报失败：${error?.message || error}`, { module: 'restaurant', event: 'restaurant_daily_share', result: 'error' });
            }
        }
        try {
            const reward = await share.claimShareRewardById(204);
            const rewards = mapMallRewards(reward?.rewards || []);
            if (rewards.length) {
                collected.push(...rewards);
                claimed += rewards.length;
                handled = true;
                recordAccountReceipt('餐厅 · 每日分享奖励', rewards.map((item) => ({ id: item.id, count: String(item.count) })));
                log('餐厅', `领取餐厅每日分享奖励 → ${rewards.map(r => `${r.name}×${r.count}`).join('、')}`, { module: 'restaurant', event: 'restaurant_daily_share', result: 'ok' });
            }
        } catch (error: any) {
            if (String(error?.message || error).includes('1009001')) {
                handled = true;
            } else {
                log('餐厅', `餐厅每日分享奖励领取失败：${error?.message || error}`, { module: 'restaurant', event: 'restaurant_daily_share', result: 'error' });
            }
        }
        const reply = await getMallList(8);
        const goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
        const shareGoods = goods.filter((g: any) => {
            if (!g || !toNum(g.goods_id) || g.is_owned) return false;
            if (!g.share?.share_only || toNum(g.share?.share_status) !== 2) return false;
            const limit = g.purchase_limit;
            if (limit && toNum(limit.limit_count) > 0 && toNum(limit.bought_count) >= toNum(limit.limit_count)) return false;
            return g.is_available !== false;
        });
        for (const g of shareGoods) {
            try {
                const res = await purchaseGoods(toNum(g.goods_id), 1);
                const got = Array.isArray(res?.rewards) && res.rewards.length ? res.rewards : mapMallRewards(g?.reward_items || []);
                collected.push(...got);
                claimed++;
                const rewardText = got.map((r: any) => `${r.name}×${r.count}`).join('、');
                log('餐厅', `领取餐厅分享礼包：${g.name || g.goods_id}${rewardText ? ` → ${rewardText}` : ''}`, { module: 'restaurant', event: 'restaurant_daily_share', result: 'ok', goodsId: toNum(g.goods_id) });
            } catch (error: any) {
                log('餐厅', `分享礼包领取失败：${g.name || g.goods_id} ${error?.message || error}`, { module: 'restaurant', event: 'restaurant_daily_share', result: 'error', goodsId: toNum(g.goods_id) });
            }
        }
        if (claimed > 0 || handled) shareGiftDoneDate = today;
        return { claimed, rewards: mapMallRewards(collected) };
    } catch (error: any) {
        log('餐厅', `餐厅每日分享礼包失败：${error?.message || error}`, { module: 'restaurant', event: 'restaurant_daily_share', result: 'error' });
        return { claimed: 0, rewards: [] };
    }
}

async function claimRestaurantShareGift(force: boolean = false): Promise<number> {
    const res = await claimRestaurantShareGiftDetailed(force);
    return res.claimed;
}

function resetShareGiftState(): void {
    shareGiftDoneDate = '';
    shareGiftLastTryAt = 0;
}

module.exports = {
    getMallList, getMallOverview, mapMallProduct, purchaseGoods, freeClaimableGoods,
    claimDailyGift, claimDailyGiftDetailed, claimRestaurantShareGift, claimRestaurantShareGiftDetailed, resetShareGiftState,
};
