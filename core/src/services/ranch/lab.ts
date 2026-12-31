import { SHINE_REQUIRED_LEVEL, shineCandidates } from '../../config/ranch-shine';
import { RANCH_LAB_COUPON_LIMIT_MAX, RANCH_LAB_MAX_TIER } from '../../config/ranch-automation';

const { rpc } = require('./transport');
const { itemDto, itemMap, error, levelInfo, positiveCount, positiveId, quantity, signature } = require('./model');

const SHINE_TIER_NAMES = ['未收录', '微光', '流光', '辉光', '璀璨', '极曜'];

function labFacility(raw: any) {
    return raw.cells.facilities.find((row: any) => row.module_type === 10 && row.facility_id === 8001001);
}

export function ranchLevel(raw: any) {
    const experience = [...raw.bag.virtual_items, ...raw.bag.physical_items]
        .filter((item: any) => Number(item.id) === 1102)
        .reduce((total, item) => total + Number(item.count), 0);
    return levelInfo(experience).level;
}

export function usableLabCount(
    lab: { pineconeRemaining?: number; couponRemaining?: number; info?: { coupon_used?: number } } | null | undefined,
    allowCoupon: boolean,
    couponLimit = RANCH_LAB_COUPON_LIMIT_MAX,
): number {
    if (!lab) return 0;
    const pinecone = Math.max(0, Number(lab.pineconeRemaining) || 0);
    if (!allowCoupon) return pinecone;
    const cap = Math.max(0, Math.min(RANCH_LAB_COUPON_LIMIT_MAX, Math.trunc(Number(couponLimit) || 0)));
    const usedCoupon = Math.max(0, Number(lab.info?.coupon_used) || 0);
    const couponAllowedLeft = Math.max(0, cap - usedCoupon);
    const coupon = Math.min(Math.max(0, Number(lab.couponRemaining) || 0), couponAllowedLeft);
    return pinecone + coupon;
}

export interface LabAnimalNeed {
    animalId: number;
    minTier: number;
    minTierName: string;
    tierGap: number;
    maxedColors: number;
    colors: number;
    complete: boolean;
}

export function describeLabAnimalNeed(animalId: number, shineBook: { entries?: any[] } | null | undefined): LabAnimalNeed {
    const candidate = shineCandidates.find(c => c.animalId === Number(animalId));
    const productId = candidate?.config?.product_item?.id;
    const entry = Array.isArray(shineBook?.entries)
        ? shineBook!.entries.find((row: any) => Number(row?.id) === Number(productId))
        : null;
    const colorRows = Array.isArray(entry?.colors) && entry.colors.length
        ? entry.colors
        : Array.from({ length: 5 }, () => ({ tier: 0 }));
    let minTier = RANCH_LAB_MAX_TIER;
    let tierGap = 0;
    let maxedColors = 0;
    for (const cell of colorRows) {
        const tier = Math.max(0, Math.min(RANCH_LAB_MAX_TIER, Math.trunc(Number(cell?.tier) || 0)));
        if (tier < minTier) minTier = tier;
        if (tier >= RANCH_LAB_MAX_TIER) maxedColors++;
        else tierGap += RANCH_LAB_MAX_TIER - tier;
    }
    return {
        animalId: Number(animalId),
        minTier,
        minTierName: SHINE_TIER_NAMES[minTier] || `档位 ${minTier}`,
        tierGap,
        maxedColors,
        colors: colorRows.length,
        complete: tierGap === 0,
    };
}

export function selectShineStockCub<T extends { id: number; animalId?: number; husbandryType?: string }>(
    cubs: T[],
    husbandryType: string,
    auto: { ranch_lab_plan?: string; ranch_lab_animals?: number[]; ranch_lab_animal?: number } | null | undefined,
    shineBook?: { entries?: any[] } | null,
): T | null {
    const pool = (Array.isArray(cubs) ? cubs : []).filter(item => item.husbandryType === husbandryType);
    if (!pool.length) return null;

    const fixedId = auto?.ranch_lab_plan === 'fixed' ? Number(auto?.ranch_lab_animal || 0) : 0;
    const selectedSet = Array.isArray(auto?.ranch_lab_animals) && auto.ranch_lab_animals.length
        ? new Set(auto.ranch_lab_animals.map(Number).filter(id => id > 0))
        : null;

    const ranked = [...pool].sort((a, b) => {
        const aId = Number(a.animalId || 0);
        const bId = Number(b.animalId || 0);
        if (fixedId > 0) {
            const aFixed = aId === fixedId ? 0 : 1;
            const bFixed = bId === fixedId ? 0 : 1;
            if (aFixed !== bFixed) return aFixed - bFixed;
        }
        if (selectedSet) {
            const aSel = selectedSet.has(aId) ? 0 : 1;
            const bSel = selectedSet.has(bId) ? 0 : 1;
            if (aSel !== bSel) return aSel - bSel;
            if (aSel === 0 && shineBook) {
                const needA = describeLabAnimalNeed(aId, shineBook);
                const needB = describeLabAnimalNeed(bId, shineBook);
                if (needA.complete !== needB.complete) return Number(needA.complete) - Number(needB.complete);
                if (needA.minTier !== needB.minTier) return needA.minTier - needB.minTier;
                if (needA.tierGap !== needB.tierGap) return needB.tierGap - needA.tierGap;
            }
        }
        return bId - aId || Number(a.id || 0) - Number(b.id || 0);
    });
    return ranked[0] || null;
}

export function isLabBookTargetComplete(
    auto: { ranch_lab_plan?: string; ranch_lab_animals?: number[] },
    shineBook: { entries?: any[] } | null | undefined,
    availableAnimalIds?: number[],
): boolean {
    if (auto?.ranch_lab_plan === 'fixed') return false;
    const selected = Array.isArray(auto?.ranch_lab_animals) && auto.ranch_lab_animals.length
        ? auto.ranch_lab_animals.map(Number).filter(id => id > 0)
        : (availableAnimalIds && availableAnimalIds.length ? availableAnimalIds : shineCandidates.map(c => c.animalId));
    if (!selected.length) return false;
    return selected.every(id => describeLabAnimalNeed(id, shineBook).complete);
}

export function selectLabAutoAnimal(
    auto: { ranch_lab_plan?: string; ranch_lab_animals?: number[]; ranch_lab_animal?: number },
    labAnimals: Array<{ id: number; name: string; available: boolean; requiredLevel: number }>,
    shineBook: { entries?: any[] } | null | undefined,
): { target: { id: number; name: string; available: boolean; requiredLevel: number } | null; reason?: string; need?: LabAnimalNeed } {
    const available = (Array.isArray(labAnimals) ? labAnimals : []).filter(entry => entry.available);
    if (!available.length) return { target: null, reason: '当前没有满足等级与费用的可培育闪耀动物' };

    if (auto?.ranch_lab_plan === 'fixed') {
        const fixedId = Number(auto.ranch_lab_animal || 0);
        if (!fixedId) return { target: null, reason: '固定培育模式尚未选择目标闪耀动物' };
        const matched = available.find(entry => entry.id === fixedId);
        if (!matched) return { target: null, reason: `指定的闪耀动物 #${fixedId} 暂不可培育（等级不足或无可用次数）` };
        return { target: matched };
    }

    const selectedSet = Array.isArray(auto?.ranch_lab_animals) && auto.ranch_lab_animals.length
        ? new Set(auto.ranch_lab_animals.map(Number))
        : null;
    const pool = selectedSet ? available.filter(entry => selectedSet.has(entry.id)) : available;
    if (!pool.length) return { target: null, reason: '已勾选的闪耀动物当前均暂不可培育' };

    const ranked = pool
        .map(entry => ({ entry, need: describeLabAnimalNeed(entry.id, shineBook) }))
        .filter(item => !item.need.complete)
        .sort((a, b) =>
            a.need.minTier - b.need.minTier
            || b.need.tierGap - a.need.tierGap
            || a.need.maxedColors - b.need.maxedColors
            || b.entry.requiredLevel - a.entry.requiredLevel
            || a.entry.id - b.entry.id,
        );
    if (!ranked.length) return { target: null, reason: '所选闪耀动物五色图鉴已全部极曜' };
    return { target: ranked[0].entry, need: ranked[0].need };
}

export function labActivation(raw: any) {
    const facility = labFacility(raw);
    return facility?.state === 3 && ranchLevel(raw) >= SHINE_REQUIRED_LEVEL ? quantity(facility.instance_id) : '';
}

export function planLabActivation(input: any, raw: any) {
    const id = positiveId(input.facilityId, '培育所');
    if (id !== labActivation(raw)) throw error('RANCH_STATE_CHANGED', '培育所的启用条件已变化');
    return { route: 'activateShed', payload: { instance_id: id }, marker: id };
}

export function isActiveLab(facility: any, id: string) {
    return facility?.state === 1 && facility.module_type === 10 && facility.facility_id === 8001001 && quantity(facility.instance_id) === id;
}

export function labActivationConfirmed(raw: any, id: string) {
    return !!raw && isActiveLab(labFacility(raw), id);
}

export async function getLab(raw: any) {
    const level = ranchLevel(raw);
    if (level < SHINE_REQUIRED_LEVEL || labFacility(raw)?.state !== 1) return null;
    const reply = await rpc('labInfo');
    const info = reply.info[0];
    if (!info) return null;
    const pineconeRemaining = Math.max(0, info.pinecone_limit - info.pinecone_used);
    const couponRemaining = Math.max(0, info.coupon_limit - info.coupon_used);
    const nextCurrency = pineconeRemaining > 0 ? { id: 1008, count: 1000 }
        : couponRemaining > 0 && info.coupon_price > 0 ? { id: 1002, count: info.coupon_price } : null;
    const animals = shineCandidates.map(candidate => {
        const product = itemMap.get(candidate.config.product_item.id);
        const price = String(product?.sells || '').split(';').map(part => part.split(':')).find(([id]) => id === '1007');
        const ticketCost = Math.floor(Number(price?.[1]) / 2);
        const costs = nextCurrency && Number.isSafeInteger(ticketCost) && ticketCost > 0
            ? [itemDto(nextCurrency), itemDto({ id: 1007, count: ticketCost })] : [];
        return {
            id: candidate.animalId, name: candidate.config.name, cub: itemDto({ id: candidate.cubId, count: 1 }),
            available: level >= candidate.level && costs.length > 0, requiredLevel: candidate.level, costs,
        };
    });
    return { pineconeRemaining, couponRemaining, resetAt: Number(info.reset_time_ms), info, animals };
}

export async function planResearch(input: any, raw: any) {
    const id = positiveCount(input.animalId);
    const lab = await getLab(raw);
    const animal = lab?.animals.find(entry => entry.id === id);
    const allowCoupon = input.pineconeOnly === true
        ? false
        : (input.allowCoupon !== undefined ? input.allowCoupon === true : true);
    const couponLimit = input.couponLimit !== undefined
        ? Math.max(0, Math.min(RANCH_LAB_COUPON_LIMIT_MAX, Math.trunc(Number(input.couponLimit) || 0)))
        : RANCH_LAB_COUPON_LIMIT_MAX;
    const usesCoupon = (lab?.pineconeRemaining || 0) <= 0;
    const couponDenied = usesCoupon && (!allowCoupon || (lab?.info?.coupon_used || 0) >= couponLimit);
    if (!lab || !animal?.available || couponDenied)
        throw error('RANCH_STATE_CHANGED', '培育次数、动物等级或点券上限尚未满足');
    return {
        label: `培育${animal.name}`, route: 'labResearch', payload: { animal_id: id },
        costItems: animal.costs, expectedRewards: [animal.cub],
        marker: { pinecone: lab.info.pinecone_used, coupon: lab.info.coupon_used, resetAt: quantity(lab.info.reset_time_ms) },
    };
}

export function verifyResearch(reply: any, plan: any) {
    const info = reply.info;
    const usesPinecones = plan.costItems.some((entry: any) => entry.id === 1008);
    return info && info.pinecone_used === plan.marker.pinecone + Number(usesPinecones)
        && info.coupon_used === plan.marker.coupon + Number(!usesPinecones)
        && quantity(info.reset_time_ms) === plan.marker.resetAt
        && signature(reply.items) === signature(plan.expectedRewards);
}
