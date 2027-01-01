import { SHINE_GIFT_ITEM_ID, shineAnimalById, shineCubs } from '../../config/ranch-shine';

const { rpc } = require('./transport');
const { animalMap, itemDto, error, positiveCount, positiveId, quantity, signature } = require('./model');

const PANEL_TYPE = 3;
const PLACEMENT_LIMIT = 3;
export const SHINE_COLORS = ['黄金', '紫晶', '蓝晶', '白晶', '黑晶'];
export const SHINE_TIERS: Record<number, string> = {
    1: '微光',
    2: '流光',
    3: '星耀',
    4: '璀璨',
    5: '极曜',
};
const EFFECTS = ['金券加成', '牧场经验加成', '生长时间缩减', '产物数量', '变异概率'];

export function mapRanchBagShine(item: any): { colorId: number; colorName: string; tier: number; tierName: string; score: number } | null {
    const shine = item?.item_detail?.ranch_product?.shine;
    if (Number(shine?.active) !== 2 || !shine?.color) return null;
    const colorId = Number(shine.color.color) || 0;
    const tier = Number(shine.color.tier) || 0;
    const score = Math.max(0, Number(shine.color.score) || 0);
    if (!colorId && !tier && !score) return null;
    return {
        colorId,
        colorName: SHINE_COLORS[colorId - 1] || '未知',
        tier,
        tierName: SHINE_TIERS[tier] || '未知',
        score,
    };
}

function parsePanel(panel: any) {
    const rows = panel.entries.map((entry: any) => {
        const boxItem = entry.data?.items?.[0];
        const animal = boxItem?.detail?.animals?.[0];
        const color = animal?.shine?.color;
        const outerItemId = Number(entry.item_id) || Number(boxItem?.id) || 0;
        const item = itemDto({ id: outerItemId, count: 1 });
        const config = animalMap.get(Number(animal?.animal_id));
        const shineConfig = shineAnimalById.get(Number(animal?.animal_id));
        const isGiant = Boolean(shineConfig && shineConfig.giantProductItemId > 0 && item.id === shineConfig.giantProductItemId);
        const outerUid = quantity(entry.item_uid);
        const innerUid = quantity(boxItem?.uid);
        const resolvedUid = outerUid !== '0' ? outerUid : innerUid;
        return {
            slot: Number(entry.slot_index),
            uid: resolvedUid,
            itemId: item.id,
            animalId: Number(animal?.animal_id || 0),
            isGiant,
            name: `${isGiant ? '巨大' : ''}${config?.name || item.name}`,
            image: item.image || (config ? itemDto({ id: config.product_item.id, count: 1 }).image : ''),
            color: Number(color?.color || 0),
            score: Number(color?.score || 0),
            tier: Number(color?.tier || 0),
            pendingGifts: Number(entry.drop?.pending_count || 0),
            nextDropAt: Number(entry.drop?.next_drop_at_ms || 0),
            fromPanel: true,
        };
    });
    return {
        limit: PLACEMENT_LIMIT,
        placed: rows.filter((entry: any) => entry.slot > 0),
        available: rows.filter((entry: any) => entry.slot === 0 && entry.uid !== '0'),
        colors: SHINE_COLORS.map((name, index) => {
            const color = index + 1;
            const slot = panel.slots.find((row: any) => row.color_index === color);
            return { color, name, effect: EFFECTS[index], count: slot?.count ?? null, percent: slot ? slot.total_value / 100 : null };
        }),
    };
}

export async function getShinePanel(bag: any) {
    const reply = await rpc('shinePanel', { panel_type: 1 });
    const panel = reply.panels.find((entry: any) => entry.panel_type === PANEL_TYPE);
    if (!panel) return null;
    const state = parsePanel(panel);
    const stocks = new Map<string, any>(bag.physical_items.map((item: any) => [quantity(item.uid), item]));
    const listed = new Set(state.available.map((entry: any) => entry.uid));
    for (const [uid, item] of stocks) {
        if (uid === '0' || listed.has(uid) || !isShineAdult(item)) continue;
        const product = item.item_detail.ranch_product;
        const dto = itemDto(item);
        state.available.push({
            slot: 0, uid, itemId: dto.id, animalId: Number(product.src_animal_id || 0), name: dto.name, image: dto.image,
            color: product.shine.color?.color ?? 0, score: product.shine.color?.score ?? 0, tier: product.shine.color?.tier ?? 0,
            pendingGifts: 0, nextDropAt: 0, fromPanel: false,
        });
    }
    state.available = state.available.map((entry: any) => {
        const item = stocks.get(entry.uid);
        const locked = Boolean(item?.is_locked);
        // 官方游戏支持带锁闪耀动物直接放置与收回（锁定防误卖，自动出售也会排除闪耀成体）
        const inBagUsable = !!item && BigInt(quantity(item.count)) > 0n
            && (Number(item.id) === entry.itemId || entry.fromPanel === true || isShineAdult(item));
        const canPlace = item ? inBagUsable : entry.fromPanel === true;
        const { fromPanel: _fromPanel, ...rest } = entry;
        return { ...rest, locked, canPlace };
    });
    return state;
}

export function isShineAdult(item: any) {
    const product = item?.item_detail?.ranch_product;
    if (product?.shine?.active !== 2) return false;
    const srcAnimalId = Number(product?.src_animal_id);
    const cubId = Number(product?.shine_cub_item_id);
    const cub = shineCubs.get(cubId) || shineAnimalById.get(srcAnimalId);
    if (!cub || srcAnimalId !== cub.id) return false;
    const validCubIds = new Set([cub.shineCubItemId, cub.cub_item_id, cub.giantCubItemId].filter(id => id > 0));
    if (cubId > 0 && !validCubIds.has(cubId)) return false;
    const itemId = Number(item.id);
    return itemId === cub.product_item.id || (cub.giantProductItemId > 0 && itemId === cub.giantProductItemId);
}

export async function planShineAction(action: string, input: any, bag: any) {
    const state = await getShinePanel(bag);
    if (!state) throw error('RANCH_STATE_CHANGED', '闪耀装扮尚未开放');
    if (action === 'shine-place') {
        const uid = positiveId(input.uid, '闪耀动物批次');
        const animal = state.available.find((entry: any) => entry.uid === uid && entry.canPlace);
        if (!animal || state.placed.length >= state.limit) throw error('RANCH_STATE_CHANGED', '动物不可放置或装扮位已满');
        return {
            label: `放置${animal.name}`, route: 'shinePlace', payload: { item_uid: uid, panel_type: 1 },
            marker: { uid, itemId: animal.itemId, animalId: animal.animalId || 0, slots: state.placed.map((entry: any) => entry.slot) },
        };
    }
    const slot = positiveCount(input.slot);
    const animal = state.placed.find((entry: any) => entry.slot === slot);
    if (!animal) throw error('RANCH_STATE_CHANGED', '装扮位已变化，请重新刷新');
    if (action === 'shine-claim') {
        const count = animal.pendingGifts;
        if (count <= 0) throw error('RANCH_STATE_CHANGED', '这个装扮位暂无可领取的礼包');
        return {
            label: '领取闪耀礼包', route: 'shineClaim', payload: { slot_index: [slot] },
            marker: { slot, count, itemId: animal.itemId, uid: animal.uid, animalId: animal.animalId || 0 },
            expectedRewards: [itemDto({ id: SHINE_GIFT_ITEM_ID, count })],
        };
    }
    return {
        label: `收回${animal.name}`, route: 'shineRecall', payload: { slot_index: slot },
        marker: { slot, itemId: animal.itemId },
        message: animal.pendingGifts > 0 ? '这个装扮位还有待领礼包，请先领取。' : '收回将减少对应颜色的光环加成。',
        count: animal.pendingGifts > 0 ? 0 : 1,
    };
}

export function verifyShineAction(action: string, reply: any, plan: any): any[] | null {
    const { marker } = plan;
    if (action === 'shine-claim') {
        const claim = reply.claimed_slot;
        const slot = reply.updated_panel?.entries?.find((entry: any) => entry.slot_index === marker.slot);
        const slotItemId = Number(slot?.item_id) || Number(slot?.data?.items?.[0]?.id) || 0;
        const slotUid = quantity(slot?.item_uid) !== '0' ? quantity(slot?.item_uid) : quantity(slot?.data?.items?.[0]?.uid);
        const uidOk = !marker.uid || marker.uid === '0' || slotUid === '0' || slotUid === marker.uid;
        if (claim?.slot_index !== marker.slot || claim.count !== marker.count
            || signature(reply.rewards) !== signature(plan.expectedRewards)
            || !slot || slotItemId !== marker.itemId || !uidOk || Number(slot.drop?.pending_count || 0) >= marker.count) return null;
        return reply.rewards;
    }
    if (action === 'shine-place') {
        const created = reply.entries.find((entry: any) => {
            if (entry.slot_index <= 0 || marker.slots.includes(entry.slot_index)) return false;
            const entryUid = quantity(entry.item_uid);
            if (entryUid !== '0' && entryUid === marker.uid) return true;
            if (Number(entry.item_id) === marker.itemId && (!Number(entry.item_uid) || entryUid === marker.uid)) return true;
            const entryAnimalId = Number(entry.data?.items?.[0]?.detail?.animals?.[0]?.animal_id || 0);
            return marker.animalId > 0 && entryAnimalId === marker.animalId;
        });
        return created ? [] : null;
    }
    const recalled = reply.recalled.find((item: any) => Number(item.id) === marker.itemId && quantity(item.uid) !== '0');
    const stillPlaced = reply.updated_panel?.entries?.some((entry: any) => entry.slot_index === marker.slot);
    return recalled && stillPlaced === false ? [] : null;
}
