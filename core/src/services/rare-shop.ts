import { recordAccountReceipt } from './account-ledger';
/** 稀有商店。读写串行化，广告刷新按服务端换架结果确认。 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');

const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const IAA_SERVICE = 'gamepb.iaapb.IaaService';
const RARE_SHOP_ID = 8;
const AD_UNIT_ID = 10002;
const AD_PERIOD_USED_CODE = 1004019;
const AD_NOT_COMPLETED_CODE = 1044006;
const BUY_SOURCE = 1;

let operationTail: Promise<void> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = operationTail.then(operation, operation);
    operationTail = result.then(() => undefined, () => undefined);
    return result;
}

function businessError(code: string, message: string): Error {
    return Object.assign(new Error(message), { code });
}

function mapAdError(error: any): never {
    const code = Number(error?.code);
    if (code === AD_PERIOD_USED_CODE) {
        throw businessError('RARE_SHOP_AD_PERIOD_USED', '本周期看广告刷新次数已用完，下一轮货架刷新后再试');
    }
    if (code === AD_NOT_COMPLETED_CODE) {
        throw businessError('RARE_SHOP_AD_NOT_COMPLETED', '广告未观看完成，无法刷新稀有商店；请手动观看广告');
    }
    throw error;
}

function decodeShop(reply: any): any {
    const goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
    return {
        status: toNum(reply?.status),
        goods: goods.map((item: any) => ({
            index: toNum(item?.index),
            itemId: toNum(item?.item_id),
            // 抓包（2026-12-04 22:34）：item_count 是这一格**剩余可买颗数**（买完变 0），
            // bought_count 是该格**限购总颗数**（买前买后都不变），price 是**单颗单价**。
            // 例：紫薇 item_count=3 / bought_count=3 / price=40000，整格买完扣 120000。
            remaining: toNum(item?.item_count),
            totalLimit: toNum(item?.bought_count),
            priceId: toNum(item?.price_id),
            price: toNum(item?.price),
            discount: String(item?.discount || ''),
        })),
        refreshOptions: (Array.isArray(reply?.refresh_options) ? reply.refresh_options : []).map((option: any) => ({
            id: toNum(option?.id),
            count: toNum(option?.count),
            costId: toNum(option?.cost?.id),
            costCount: toNum(option?.cost?.count),
        })),
        nextRefreshTime: toNum(reply?.rotation?.next_refresh_time),
        adRemaining: toNum(reply?.ad_remaining),
        adUnitId: toNum(reply?.ad_unit_id) || AD_UNIT_ID,
    };
}

async function getShopInfo(): Promise<any> {
    const body = types.RefreshShopInfoRequest.encode(types.RefreshShopInfoRequest.create({
        shop_id: toLong(RARE_SHOP_ID),
    })).finish();
    const { body: replyBody } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopInfo', body);
    return decodeShop(types.RefreshShopInfoReply.decode(replyBody));
}

async function requestAd(): Promise<string> {
    const body = types.RequestAdRequest.encode(types.RequestAdRequest.create({
        ad_unit_id: toLong(AD_UNIT_ID),
        scene: 1,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(IAA_SERVICE, 'RequestAd', body);
    const reply = types.RequestAdReply.decode(replyBody);
    const token = String(reply?.token || '');
    if (!token) throw businessError('RARE_SHOP_AD_TOKEN_MISSING', '广告凭据为空，无法刷新稀有商店');
    return token;
}

async function reportAd(token: string): Promise<void> {
    const body = types.ReportAdRequest.encode(types.ReportAdRequest.create({
        token,
        result: 0,
    })).finish();
    const { body: replyBody } = await sendMsgAsync(IAA_SERVICE, 'ReportAd', body);
    const reply = types.ReportAdReply.decode(replyBody);
    if (reply?.success !== true) throw businessError('RARE_SHOP_AD_REPORT_FAILED', '广告观看未确认，稀有商店尚未刷新');
}

/** 广告刷新在服务端确认货架变更后返回，结果不明时提示重新读取。 */
async function refreshWithAd(): Promise<any> {
    return serialize(async () => {
        const before = await getShopInfo();
        if (before.adRemaining <= 0) throw businessError('RARE_SHOP_AD_PERIOD_USED', '本轮刷新次数已用完');
        let token: string;
        try { token = await requestAd(); }
        catch (error: any) { mapAdError(error); }
        try { await reportAd(token); }
        catch (error: any) { mapAdError(error); }
        const deadline = Date.now() + 12_000;
        do {
            const after = await getShopInfo();
            if (after.status !== before.status || after.nextRefreshTime !== before.nextRefreshTime
                || JSON.stringify(after.goods) !== JSON.stringify(before.goods)) return after;
            await new Promise(resolve => setTimeout(resolve, 500));
        } while (Date.now() < deadline);
        throw businessError('RARE_SHOP_AD_NOT_CONFIRMED', '刷新结果尚未确认，请稍后重新读取货架，勿重复提交');
    });
}

/**
 * 购买指定货架位。expected 用于购买前复核，抓包中的货架很便宜，
 * 一旦价格/物品/数量与页面展示不一致就拒绝下单。
 */
async function buySlot(indexInput: unknown, countInput: unknown, expected?: any, maySubmit?: () => boolean): Promise<any> {
    const index = Number(indexInput);
    const count = Number(countInput);
    if (!Number.isSafeInteger(index) || index <= 0) throw businessError('INVALID_RARE_SHOP_SLOT', '货架位无效');
    if (!Number.isSafeInteger(count) || count <= 0 || count > 999) throw businessError('INVALID_RARE_SHOP_COUNT', '购买数量无效');

    return serialize(async () => {
        const before = await getShopInfo();
        const rejected = (code: string, message: string) => Object.assign(businessError(code, message), { confirmedRejected: true });
        const slot = before.goods.find((item: any) => item.index === index);
        if (!slot) throw rejected('RARE_SHOP_SLOT_STALE', '稀有种子已下架，请刷新后重试');
        if (expected) {
            if (expected.nextRefreshTime !== undefined && before.nextRefreshTime !== expected.nextRefreshTime)
                throw rejected('RARE_SHOP_SLOT_STALE', '货架已进入下一轮，请刷新');
            if (Number.isFinite(expected.remaining) && expected.remaining !== slot.remaining) throw rejected('RARE_SHOP_SLOT_STALE', '库存已变化，请刷新并确认上次购买结果');
            const wantedItemId = Number(expected.itemId ?? expected.item_id);
            const wantedPriceId = Number(expected.priceId ?? expected.price_id);
            const wantedPrice = Number(expected.price);
            if (wantedItemId > 0 && wantedItemId !== slot.itemId) throw rejected('RARE_SHOP_SLOT_STALE', '稀有种子已变化，请刷新后重试');
            if (wantedPriceId > 0 && wantedPriceId !== slot.priceId) throw rejected('RARE_SHOP_PRICE_CHANGED', '币种已变化，请刷新后重试');
            if (Number.isFinite(wantedPrice) && wantedPrice >= 0 && wantedPrice !== slot.price) throw rejected('RARE_SHOP_PRICE_CHANGED', '价格已变化，请刷新后重试');
        }
        if (slot.remaining <= 0 || slot.priceId <= 0 || slot.price < 0 || slot.itemId <= 0) {
            throw businessError(slot.remaining <= 0 && slot.itemId > 0 ? 'RARE_SHOP_SOLD_OUT' : 'RARE_SHOP_SLOT_INVALID',
                slot.remaining <= 0 && slot.itemId > 0 ? '该稀有种子已售罄' : '货架数据不完整，请刷新后重试');
        }
        // 每次购买 1 颗种子，可买数量以「剩余库存」为准；限购总数只作上限兜底。
        if (count > slot.remaining) {
            throw businessError('RARE_SHOP_LIMIT_EXCEEDED', `该稀有种子仅剩 ${slot.remaining} 颗`);
        }
        if (slot.totalLimit > 0 && count > slot.totalLimit) {
            throw businessError('RARE_SHOP_LIMIT_EXCEEDED', `该稀有种子限购 ${slot.totalLimit} 颗`);
        }

        const body = types.RefreshShopBuyRequest.encode(types.RefreshShopBuyRequest.create({
            shop_id: toLong(RARE_SHOP_ID),
            source: toLong(before.status > 0 ? before.status : BUY_SOURCE),
            index: toLong(index),
            count: toLong(count),
        })).finish();
        if (maySubmit && !maySubmit()) throw rejected('RARE_SHOP_DISABLED', '自动购买已暂停');
        const { body: replyBody } = await sendMsgAsync(SHOP_SERVICE, 'RefreshShopBuy', body).catch((cause: any) => {
            if (cause?.name === 'GatewayError') cause.confirmedRejected = true;
            throw cause;
        });
        const reply = types.RefreshShopBuyReply.decode(replyBody);
        const got = reply?.get_item || {};
        const costId = toNum(reply?.cost_item?.id);
        const costCount = toNum(reply?.cost_item?.count);
        if (Number(got.id) !== slot.itemId || toNum(got.count) !== count
            || costCount !== slot.price * count || (costCount > 0 && costId !== slot.priceId)) {
            throw businessError('RARE_SHOP_BUY_MISMATCH', '购买结果与货架不符，请打开背包确认');
        }
        recordAccountReceipt('稀有商店购买', [got], costCount > 0 ? [{ id: costId, count: costCount }] : []);
        return {
            goods: {
                index: toNum(reply?.goods?.index),
                itemId: toNum(reply?.goods?.item_id),
                remaining: toNum(reply?.goods?.item_count),
                totalLimit: toNum(reply?.goods?.bought_count),
                priceId: toNum(reply?.goods?.price_id),
                price: toNum(reply?.goods?.price),
            },
            itemId: toNum(got.id),
            itemCount: toNum(got.count),
            costId,
            costCount,
            nextRefreshTime: toNum(reply?.rotation?.next_refresh_time),
        };
    });
}

module.exports = {
    RARE_SHOP_ID,
    AD_UNIT_ID,
    AD_PERIOD_USED_CODE,
    AD_NOT_COMPLETED_CODE,
    GOLD_ITEM_ID: 1001,
    DIAMOND_ITEM_ID: 1004,
    BUY_SOURCE,
    decodeShop,
    getShopInfo,
    requestAd,
    reportAd,
    refreshWithAd,
    buySlot,
};
