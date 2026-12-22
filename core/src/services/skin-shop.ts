/**
 * 场景装扮 + 宠物商店 + 宠物装扮服务。
 *
 * 协议来源（均已实包验证）：
 * - gamepb.skinpb.SkinService.{SkinsOwned, SkinsEquipped, Equip}
 * - gamepb.shoppb.ShopService.{ShopInfo(3/4), BuyGoods}
 *
 * 写操作均在 worker 内做写前状态与价格复核，避免过期快照误购或重复装备。
 */
export {};

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { getItemById, getItemImageById, getShopGoodsById, getItemsByType } = require('../config/gameConfig');
const { toLong, toNum, getServerTimeSec } = require('../utils/utils');

const SHOP_SERVICE = 'gamepb.shoppb.ShopService';
const SKIN_SERVICE = 'gamepb.skinpb.SkinService';
const PET_SHOP_ID = 3;
const PROPS_SHOP_ID = 4;

// 与官方 SkinTypeCfg.json 一致：1 小屋、2 木牌、3 栅栏、4 盆栽、5 狗屋、6 仓库、7 街道、8 围栏、9 远山。
const SLOT_LABELS: Record<number, string> = {
    1: '小屋',
    2: '木牌',
    3: '栅栏',
    4: '盆栽',
    5: '狗屋',
    6: '仓库',
    7: '街道',
    8: '围栏',
    9: '远山',
};

const CURRENCY_META: Record<number, { name: string }> = {
    1001: { name: '金币' },
    1002: { name: '点券' },
    1004: { name: '钻石' },
    1005: { name: '金豆豆' },
    1007: { name: '牧场币' },
    1008: { name: '活动币' },
};

function num(v: unknown): number {
    const n = Number(toNum(v));
    return Number.isFinite(n) ? n : 0;
}

function enc(typeName: string, obj: any): Buffer {
    const T = types[typeName];
    if (!T) throw new Error(`proto type not loaded: ${typeName}`);
    return Buffer.from(T.encode(T.create(obj)).finish());
}

function dec(typeName: string, buf: Buffer): any {
    const T = types[typeName];
    if (!T) throw new Error(`proto type not loaded: ${typeName}`);
    return T.toObject(T.decode(buf), { longs: String, bytes: String, defaults: false, arrays: true, objects: true });
}

function currencyDto(priceId: number) {
    const meta = CURRENCY_META[priceId] || { name: `货币 ${priceId}` };
    return {
        id: priceId,
        name: meta.name,
        image: priceId > 0 ? getItemImageById(priceId) : '',
    };
}

function priceIdOf(goodsId: number): number {
    const cfg = getShopGoodsById(goodsId);
    return num(cfg?.price_id);
}

function rarityOf(itemId: number): { rarity: number; rarityColor: string } {
    const item = getItemById(itemId);
    const color = String(item?.rarity_color || '').trim();
    return {
        rarity: Math.max(0, num(item?.rarity)),
        rarityColor: /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : '',
    };
}

function effectiveOfferPrice(goods: any, nowSec: number): { price: number; originalPrice: number } {
    const basePrice = num(goods?.price);
    const discountPrice = num(goods?.discount_price);
    const start = num(goods?.discount_start_time);
    const end = num(goods?.discount_end_time);
    const discountActive = discountPrice > 0
        && (start > 0 || end > 0)
        && (start <= 0 || nowSec >= start)
        && (end <= 0 || nowSec <= end);
    const price = discountActive ? discountPrice : basePrice;
    return {
        price,
        originalPrice: price < basePrice ? basePrice : 0,
    };
}

function activityMetaOf(item: any): { source: string; acquire: string; activityOnly: boolean } {
    const desc = String(item?.desc || '');
    const noise = new Set(['装扮', '商店', '功能', '活动', '商城']);
    let source = '';
    for (const match of desc.matchAll(/【([^】]{1,20})】/g)) {
        const word = match[1].trim();
        if (word && !noise.has(word)) {
            source = word;
            break;
        }
    }
    let acquire = '';
    if (/SVIP/.test(desc)) acquire = 'SVIP 特权';
    else if (/联动/.test(desc)) acquire = '联动限定';
    else if (/活动限定/.test(desc)) acquire = '活动限定';
    else if (/活动获得/.test(desc)) acquire = '活动获得';
    else if (/限时/.test(desc)) acquire = '限时获取';
    else if (/商城/.test(desc)) acquire = '商城售卖';
    else if (/活动/.test(desc)) acquire = '活动获取';
    const activityOnly = /SVIP|联动|活动限定|活动获得|限时|萌宠活动/.test(desc);
    return { source, acquire, activityOnly };
}

function buildActivityDecor(ownedIds: Set<number>, equippedIds: Set<number>, onSaleIds: Set<number>): any[] {
    const all = getItemsByType(18) || [];
    const list: any[] = [];
    for (const item of all) {
        const itemId = num(item?.id);
        if (!itemId) continue;
        const meta = activityMetaOf(item);
        if (!meta.acquire && !meta.source) continue;
        list.push({
            itemId,
            skinId: itemId,
            name: item?.name || `装扮 ${itemId}`,
            image: getItemImageById(itemId),
            ...rarityOf(itemId),
            source: meta.source,
            acquire: meta.acquire,
            activityOnly: meta.activityOnly,
            owned: ownedIds.has(itemId),
            equipped: equippedIds.has(itemId),
            onSale: onSaleIds.has(itemId),
            desc: String(item?.desc || ''),
        });
    }
    list.sort((a, b) => {
        const av = (a.owned || a.onSale ? 0 : 1) - (b.owned || b.onSale ? 0 : 1);
        return av || b.rarity - a.rarity || a.itemId - b.itemId;
    });
    return list;
}

function buildActivityPets(onSaleItemIds: Set<number>): any[] {
    const skins = getItemsByType(30) || [];
    const dogs = getItemsByType(8) || [];
    const list: any[] = [];
    for (const item of [...skins, ...dogs]) {
        const itemId = num(item?.id);
        if (!itemId || onSaleItemIds.has(itemId)) continue;
        const meta = activityMetaOf(item);
        if (!meta.acquire && !meta.source) continue;
        const kind = num(item?.type) === 8 ? 'dog' : 'skin';
        list.push({
            itemId,
            kind,
            name: item?.name || `宠物 ${itemId}`,
            image: getItemImageById(itemId),
            ...rarityOf(itemId),
            source: meta.source,
            acquire: meta.acquire,
            activityOnly: meta.activityOnly,
            desc: String(item?.desc || ''),
        });
    }
    list.sort((a, b) => b.rarity - a.rarity || a.itemId - b.itemId);
    return list;
}

function mapShopGood(g: any, nowSec: number) {
    const goodsId = num(g.id);
    const itemId = num(g.item_id);
    const item = getItemById(itemId);
    const bought = num(g.bought_num);
    const priceId = priceIdOf(goodsId);
    const { price, originalPrice } = effectiveOfferPrice(g, nowSec);
    return {
        id: goodsId,
        goodsId,
        itemId,
        name: item?.name || `商品 ${itemId}`,
        image: getItemImageById(itemId),
        type: num(item?.type),
        ...rarityOf(itemId),
        priceId,
        currency: priceId ? currencyDto(priceId) : null,
        price,
        originalPrice,
        bought,
        owned: Boolean(g.owned) || bought > 0,
        unlocked: Boolean(g.unlocked),
        limitCount: num(g.limit_count),
        itemCount: num(g.item_count) || 1,
        conds: (g.conds || []).map((c: any) => ({ type: num(c.type), param: num(c.param) })),
        showConds: (g.show_conds || []).map((c: any) => ({ type: String(c.type || ''), params: String(c.params || '') })),
    };
}

export async function getDecorState(): Promise<any> {
    const ownedReply = dec('SkinsOwnedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsOwned', enc('SkinsOwnedRequest', {}))).body);
    let equippedReply: any = null;
    try {
        equippedReply = dec('SkinsEquippedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsEquipped', enc('SkinsEquippedRequest', {}))).body);
    } catch { /* Equipped read failure does not discard owned skins. */ }

    const owned = (ownedReply.skins || []).map((s: any) => {
        const id = num(s.skin_id);
        const slotType = num(s.slot_type);
        const item = getItemById(id);
        return {
            skinId: id,
            slotType,
            slotLabel: SLOT_LABELS[slotType] || `槽位 ${slotType}`,
            name: item?.name || `装扮 ${id}`,
            image: getItemImageById(id),
            ...rarityOf(id),
            isNew: Boolean(s.is_new),
        };
    });
    const equipped = new Map<number, number>();
    for (const s of (equippedReply?.skins || []))
        equipped.set(num(s.slot_type), num(s.skin_id));

    const slots: Record<string, any[]> = {};
    for (const d of owned) {
        const key = String(d.slotType);
        (slots[key] ||= []).push({ ...d, equipped: equipped.get(d.slotType) === d.skinId });
    }

    let shopDecor: any[] = [];
    const onSaleDecorIds = new Set<number>();
    const ownedIds = new Set<number>(owned.map((o: any) => o.skinId));
    const nowSec = getServerTimeSec();
    try {
        const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(PROPS_SHOP_ID) }))).body);
        shopDecor = (reply.goods_list || [])
            .map((g: any) => {
                const mapped = mapShopGood(g, nowSec);
                if (mapped.type !== 18) return null;
                onSaleDecorIds.add(mapped.itemId);
                return {
                    ...mapped,
                    skinId: mapped.itemId,
                    shopId: PROPS_SHOP_ID,
                    owned: ownedIds.has(mapped.itemId) || mapped.owned,
                };
            })
            .filter(Boolean);
    } catch { /* Props shop failure does not hide owned skins. */ }

    const equippedIds = new Set<number>(Array.from(equipped.values()).map(v => num(v)));
    const activityDecor = buildActivityDecor(ownedIds, equippedIds, onSaleDecorIds);
    const activityGroups: Record<string, any[]> = {};
    for (const d of activityDecor) {
        const key = d.source || d.acquire || '其他';
        (activityGroups[key] ||= []).push(d);
    }
    return {
        shopId: PROPS_SHOP_ID,
        owned,
        equipped: Array.from(equipped.entries()).map(([slotType, skinId]) => ({
            slotType,
            slotLabel: SLOT_LABELS[slotType] || `槽位 ${slotType}`,
            skinId,
        })),
        slots,
        shopDecor,
        activityDecor,
        activityGroups,
    };
}

export async function getPetShop(): Promise<any> {
    const nowSec = getServerTimeSec();
    const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(PET_SHOP_ID) }))).body);
    const goods = (reply.goods_list || []).map((g: any) => mapShopGood(g, nowSec));
    const dogs = goods.filter((g: any) => g.type === 8);
    const skins = goods.filter((g: any) => g.type === 30);
    const foods = goods.filter((g: any) => g.type === 9 || g.type === 38);
    const onSaleItemIds = new Set<number>(goods.map((g: any) => num(g.itemId)));
    const activityPets = buildActivityPets(onSaleItemIds);
    return { shopId: PET_SHOP_ID, goods, dogs, skins, foods, activityPets };
}

export async function getPetDecor(): Promise<any> {
    const nowSec = getServerTimeSec();
    const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(PET_SHOP_ID) }))).body);
    const goods = (reply.goods_list || []).map((g: any) => mapShopGood(g, nowSec));
    const skins = goods.filter((g: any) => g.type === 30);
    const onSaleItemIds = new Set<number>(goods.map((g: any) => num(g.itemId)));
    const fashion = buildActivityPets(onSaleItemIds).filter((p: any) => p.kind === 'skin');
    return { shopId: PET_SHOP_ID, skins, fashion };
}

export async function equipSkin(skinId: number, slotType: number): Promise<any> {
    const sid = num(skinId);
    const st = num(slotType);
    if (!sid || !st) throw new Error('缺少 skinId 或 slotType');
    const ownedReply = dec('SkinsOwnedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsOwned', enc('SkinsOwnedRequest', {}))).body);
    const match = (ownedReply.skins || []).find((s: any) => num(s.skin_id) === sid);
    if (!match) throw new Error('该装扮尚未拥有，无法装备');
    const actualSlot = num(match.slot_type) || st;
    await sendMsgAsync(SKIN_SERVICE, 'Equip', enc('EquipSkinRequest', { skin_id: toLong(sid), slot_type: toLong(actualSlot) }));
    const fresh = dec('SkinsEquippedReply', (await sendMsgAsync(SKIN_SERVICE, 'SkinsEquipped', enc('SkinsEquippedRequest', {}))).body);
    const item = getItemById(sid);
    return {
        ok: true,
        skinId: sid,
        slotType: actualSlot,
        name: item?.name || `装扮 ${sid}`,
        equipped: (fresh.skins || []).map((s: any) => ({ skinId: num(s.skin_id), slotType: num(s.slot_type) })),
    };
}

export async function buyShopGoods(shopId: number, goodsId: number, price: number, buyCount: number): Promise<any> {
    const sid = num(shopId);
    const gid = num(goodsId);
    const expectedPrice = num(price);
    const count = Math.max(1, num(buyCount) || 1);
    if (!sid || !gid) throw new Error('缺少 shopId 或 goodsId');
    const nowSec = getServerTimeSec();
    const reply = dec('ShopInfoReply', (await sendMsgAsync(SHOP_SERVICE, 'ShopInfo', enc('ShopInfoRequest', { shop_id: toLong(sid) }))).body);
    const goods = (reply.goods_list || []).find((g: any) => num(g.id) === gid);
    if (!goods) throw new Error('商品已不在商店中，请刷新');
    if (!goods.unlocked) throw new Error('商品尚未解锁');
    const { price: currentPrice } = effectiveOfferPrice(goods, nowSec);
    if (expectedPrice !== currentPrice) throw new Error('商品价格已变化，请刷新后重试');
    const limit = num(goods.limit_count);
    const bought = num(goods.bought_num);
    if (limit > 0 && bought + count > limit) throw new Error('超过限购数量');
    const buyReply = dec('BuyGoodsReply', (await sendMsgAsync(SHOP_SERVICE, 'BuyGoods', enc('BuyGoodsRequest', {
        goods_id: toLong(gid),
        num: toLong(count),
        price: toLong(currentPrice),
        auto_add: true,
    }))).body);
    const getItems = (buyReply.get_items || []).map((it: any) => {
        const id = num(it.id);
        return { id, count: num(it.count), name: getItemById(id)?.name || `物品 ${id}`, image: getItemImageById(id) };
    });
    const costItems = (buyReply.cost_items || []).map((it: any) => {
        const id = num(it.id);
        return { id, count: num(it.count), name: id ? currencyDto(id).name : `物品 ${id}` };
    });
    return { ok: true, shopId: sid, goodsId: gid, count, getItems, costItems };
}

module.exports = {
    PET_SHOP_ID,
    PROPS_SHOP_ID,
    SLOT_LABELS,
    getDecorState,
    getPetShop,
    getPetDecor,
    equipSkin,
    buyShopGoods,
    effectiveOfferPrice,
};
