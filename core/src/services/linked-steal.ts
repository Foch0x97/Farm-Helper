export {};

function cropStamp(plant: any): string {
    const started = plant?.phases?.[0]?.begin_time;
    if (![plant?.id, started].every(value => Number.isSafeInteger(Number(value)) && Number(value) > 0)) return '';
    return [String(plant.id), String(plant.season || 0), String(started)].join('/');
}

function positiveId(value: unknown): boolean {
    return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

function parseReadyCrops(message: any): Map<number, string> {
    const map = new Map<number, string>();
    const landIds = Array.isArray(message?.landIds) ? message.landIds : [];
    const crops = (message?.crops && typeof message.crops === 'object') ? message.crops : {};
    for (const raw of landIds) {
        const id = Number(raw);
        if (!positiveId(id)) continue;
        const stamp = String(crops[id] ?? crops[String(id)] ?? '').trim();
        if (!stamp) continue;
        map.set(id, stamp);
    }
    return map;
}

function pickTargetLands(lands: any[], wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const { getCurrentPhase } = require('./farm/land-analysis');
    const { PlantPhase } = require('../config/config');
    const targets: number[] = [];
    for (const land of lands || []) {
        const id = Number(land?.id);
        if (!positiveId(id)) continue;
        const stamp = wanted.get(id);
        if (!stamp) continue;
        const plant = land?.plant;
        if (!plant) continue;
        if (cropStamp(plant) !== stamp) continue;
        if (parseStealerGids(plant.stealers).includes(String(myGid))) continue;
        const phase = getCurrentPhase(plant.phases, false, '', Number(plant.id) || 0)?.phase;
        if (phase !== PlantPhase.MATURE) continue;
        if (plant.stealable === false) continue;
        targets.push(id);
    }
    return targets;
}

function pickAlreadyStolenLands(lands: any[], wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const ids: number[] = [];
    const myGidText = String(myGid);
    for (const land of lands || []) {
        const id = Number(land?.id);
        if (!positiveId(id)) continue;
        const stamp = wanted.get(id);
        if (!stamp) continue;
        const plant = land?.plant;
        if (!plant) continue;
        if (cropStamp(plant) !== stamp) continue;
        if (!parseStealerGids(plant.stealers).includes(myGidText)) continue;
        ids.push(id);
    }
    return ids;
}

function collectHarvested(requested: number[], reply: any, wanted: Map<number, string>, myGid: number): number[] {
    const { parseStealerGids } = require('./farm/stealers');
    const returned = new Map<number, any>();
    for (const land of (reply?.land || [])) {
        const id = Number(land?.id);
        if (positiveId(id)) returned.set(id, land);
    }
    const harvested: number[] = [];
    for (const id of requested) {
        const after = returned.get(id);
        if (!after) continue;
        const plant = after?.plant;
        const emptied = !plant || plant.id === undefined || Number(plant.id) <= 0;
        const recorded = plant ? parseStealerGids(plant.stealers).includes(String(myGid)) : false;
        if (emptied || recorded) harvested.push(id);
    }
    return harvested;
}

function buildActorMessage(params: {
    smallId: string;
    smallGid: number;
    mainGid: number;
    linkId: string;
    landIds: number[];
    crops: Map<number, string>;
    at: number;
    sourceEpoch: string;
}): any {
    const crops: Record<string, string> = {};
    for (const id of params.landIds) {
        const stamp = params.crops.get(id);
        if (stamp) crops[String(id)] = stamp;
    }
    return {
        type: 'linked_harvest_actor',
        smallId: String(params.smallId),
        smallGid: Number(params.smallGid),
        mainGid: Number(params.mainGid),
        linkId: String(params.linkId),
        landIds: [...params.landIds],
        crops,
        at: params.at,
        sourceEpoch: String(params.sourceEpoch || ''),
    };
}

module.exports = {
    cropStamp,
    parseReadyCrops,
    pickTargetLands,
    pickAlreadyStolenLands,
    collectHarvested,
    buildActorMessage,
};
