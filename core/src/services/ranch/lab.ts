import { SHINE_REQUIRED_LEVEL, shineCandidates } from '../../config/ranch-shine';

const { rpc } = require('./transport');
const { itemDto, itemMap, error, levelInfo, positiveCount, positiveId, quantity, signature } = require('./model');

function labFacility(raw: any) {
    return raw.cells.facilities.find((row: any) => row.module_type === 10 && row.facility_id === 8001001);
}

function ranchLevel(raw: any) {
    const experience = [...raw.bag.virtual_items, ...raw.bag.physical_items]
        .filter((item: any) => Number(item.id) === 1102)
        .reduce((total, item) => total + Number(item.count), 0);
    return levelInfo(experience).level;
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
    if (!lab || !animal?.available || (input.pineconeOnly === true && lab.pineconeRemaining === 0))
        throw error('RANCH_STATE_CHANGED', '培育次数、动物等级或费用尚未确认');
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
