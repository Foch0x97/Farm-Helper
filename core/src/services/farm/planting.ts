export {};
/**
 * 种植引擎 - 种植策略、种子选择、自动种植、按配置施肥
 */

const protobuf = require('protobufjs');
const { performance } = require('node:perf_hooks');
const { getPlantNameBySeedId, formatGrowTime, getPlantGrowTime, getAllSeeds, getPlantBySeedId } = require('../../config/gameConfig');
const { getPreferredSeed, getAutomation, getPlantingStrategy, getBagSeedPriority, getBagSeedMultiLandReservationEnabled, getBagSeedLandTypes, getBagSeedFallbackStrategy, getPlantDelaySeconds } = require('../../models/store');
const { getUserState, getWsErrorState, sendMsgAsync } = require('../../utils/network');
const { toNum, getServerTimeSec, log, logWarn, sleep } = require('../../utils/utils');
const { types } = require('../../utils/proto');
const readPlantingOverrides = () => require('../../models/store').getConfigSnapshot?.() || {};
const reservationLogState = new Map<number, string>();
function configuredMultiTargets(ids: number[], size: number, map: Map<number, string>) {
    if (size <= 1) return ids;
    const settings = readPlantingOverrides();
    if (Object.keys(settings.plantingLandOverrides || {}).length && !map.size) return [];
    return require('../../config/planting-overrides').multiLandTargets(ids, map,
        settings.plantingLandOverrides || {}, settings.twoByTwoRegion || []);
}
const { getPlantRankings } = require('../analytics');
const { getActiveActivitySeedIds } = require('../../config/activity-seed-priority');
const { recordOperation } = require('../stats');
const { getBagSeeds } = require('../warehouse');
const { getCareerInfoOrNull } = require('../career');
const { getAllLands, buyGoods, removePlant, getLivingPlantRemovalRemaining, fertilizeOne, decodeChangedLands } = require('./api');
const { isRipeningOnlyMode, runRipeningFertilizer } = require('./ripening');
const {
    selectFutureLayoutReservation,
    getRegisteredLayout,
    registerLayout,
    isReservationExpired,
    getReservationMaxWaitMinutes,
    clearRegisteredLayout,
} = require('./layout-reservation');
const {
    ALL_FERTILIZER_LAND_TYPES,
    buildLandDetail,
    buildFarmSocialEventDetails,
    analyzeLands,
    buildLandMap,
    summarizeLandDetails,
    getOrganicFertilizerTargetsFromLands,
    filterLandIdsForNormalFertilizer,
    normalizeFertilizerLandTypes,
    formatFertilizerLandTypes,
    filterLandIdsByTypes,
    getLandTypeByLevel,
    buildPlantingLayouts,
    selectNonOverlappingLayouts,
    resolveOccupiedLandIds,
} = require('./land-analysis');

interface PlantingLayout {
    anchorLandId: number;
    landIds: number[];
}

/** 同一轮种植跨种子、背包和商店共用，避免切换种子跳过间隔。 */
interface PlantingPacing {
    lastPlantAt: number | null;
    delaySeconds?: number;
    defer?: boolean;
    deferred?: boolean;
    shopSeed?: { seedId: number; strategy: string; remaining: number };
}

function getRemainingPlantDelayMs(pacing: PlantingPacing): number {
    if (pacing.lastPlantAt === null) return 0;
    return Math.max(0, Math.max(50, (pacing.delaySeconds ?? getPlantDelaySeconds()) * 1000)
        - (performance.now() - pacing.lastPlantAt));
}

function isSlicedPlanting(pacing: PlantingPacing): boolean {
    return !!pacing.defer && (pacing.delaySeconds ?? getPlantDelaySeconds()) > 0;
}

interface PlantSeedsResult {
    planted: number;
    plantedLandIds: number[];
    occupiedLandIds: number[];
    reservedLandIds: number[];
    uncertain: boolean;
}

const NORMAL_FERTILIZER_ID: number = 1011;
const ORGANIC_FERTILIZER_ID: number = 1012;

function confirmsPlantedFootprint(
    expectedLandIds: Set<number>,
    masterLandId: number,
    occupiedLandIds: number[],
    lands: any[],
): boolean {
    if (![...expectedLandIds].every(id => occupiedLandIds.includes(id))) return false;
    const landsMap = buildLandMap(lands);
    const master = landsMap.get(masterLandId);
    return !!(master && master.plant);
}

// ============ 种植 ============

function getPlantSizeBySeedId(seedId: number | string): number {
    const plantCfg = getPlantBySeedId(toNum(seedId));
    return Math.max(1, toNum(plantCfg && plantCfg.size) || 1);
}

/**
 * 相邻种植请求按账号设置间隔；0 秒保留原有 50ms 最小请求间隔。
 * 多格作物必须传入预先选好的布局；回复占地不完整时会补拉全量土地确认。
 */
async function plantSeeds(seedId: number | string, landIds: number[], options: {
    maxPlantCount?: number;
    layouts?: PlantingLayout[];
    propagateErrors?: boolean;
    pacing?: PlantingPacing;
} = {}): Promise<PlantSeedsResult> {
    const pacing = options.pacing || { lastPlantAt: null };
    const normalizedLandIds = (Array.isArray(landIds) ? landIds : []).map((id: any) => toNum(id)).filter(Boolean);
    const maxPlantCount: number = Math.max(0, toNum(options.maxPlantCount) || 0) || Number.POSITIVE_INFINITY;
    const suppliedLayouts: PlantingLayout[] = Array.isArray(options.layouts) ? options.layouts : [];
    const layouts: PlantingLayout[] = suppliedLayouts.length > 0
        ? suppliedLayouts
            .map((layout: any) => ({
                anchorLandId: toNum(layout && layout.anchorLandId),
                landIds: [...new Set<number>((Array.isArray(layout && layout.landIds) ? layout.landIds : [])
                    .map((id: any) => toNum(id)).filter((id: number) => id > 0))],
            }))
            .filter((layout: PlantingLayout) => layout.anchorLandId > 0 && layout.landIds.length > 0)
        : normalizedLandIds.map((id: number) => ({ anchorLandId: id, landIds: [id] }));
    const requestedLayouts = layouts.slice(0, maxPlantCount);
    const selectedLayouts = isSlicedPlanting(pacing) ? requestedLayouts.slice(0, 1) : requestedLayouts;
    const plantedLandIds: number[] = [];
    const occupiedLandIds = new Set<number>();
    const reservedLandIds = new Set<number>();
    let uncertain = false;

    for (let index = 0; index < selectedLayouts.length; index++) {
        const layout = selectedLayouts[index];
        const landId = layout.anchorLandId;
        if (pacing.lastPlantAt !== null) {
            const remainingMs = getRemainingPlantDelayMs(pacing);
            if (remainingMs > 0 && isSlicedPlanting(pacing)) {
                pacing.deferred = true;
                break;
            }
            if (remainingMs > 0) await sleep(remainingMs);
        }
        let rpcSucceeded = false;
        let resolvedMasterId = 0;
        let resolvedOccupiedIds: number[] = [];
        try {
            const body = encodePlantRequest(seedId, layout.landIds);
            const { body: replyBody } = await sendMsgAsync('gamepb.plantpb.PlantService', 'Plant', body);
            pacing.lastPlantAt = performance.now();
            rpcSucceeded = true;
            const reply = decodeChangedLands(types.PlantReply, replyBody);
            const changedLands = Array.isArray(reply && reply.land) ? reply.land : [];
            let resolved = resolveOccupiedLandIds(landId, changedLands);
            resolvedMasterId = toNum(resolved.masterLandId) || landId;
            resolvedOccupiedIds = (Array.isArray(resolved.occupiedLandIds) ? resolved.occupiedLandIds : [])
                .map((id: any) => toNum(id)).filter(Boolean);

            const expectedIds = new Set(layout.landIds);
            let confirmed = confirmsPlantedFootprint(expectedIds, resolvedMasterId, resolvedOccupiedIds, changedLands);
            if (!confirmed) {
                try {
                    const latest = await getAllLands();
                    const latestLands = Array.isArray(latest && latest.lands) ? latest.lands : [];
                    resolved = resolveOccupiedLandIds(landId, latestLands);
                    resolvedMasterId = toNum(resolved.masterLandId) || landId;
                    resolvedOccupiedIds = (Array.isArray(resolved.occupiedLandIds) ? resolved.occupiedLandIds : [])
                        .map((id: any) => toNum(id)).filter(Boolean);
                    confirmed = confirmsPlantedFootprint(expectedIds, resolvedMasterId, resolvedOccupiedIds, latestLands);
                } catch (e: any) {
                    uncertain = true;
                    logWarn('种植', `土地#${landId} 种植成功但补拉占地失败 ${e.message}`, {
                        module: 'farm', event: '种植种子', result: 'footprint_uncertain', seedId: toNum(seedId), landId
                    });
                    if (options.propagateErrors) throw e;
                }
            }

            if (!confirmed) {
                uncertain = true;
                // RPC 已成功但服务端状态无法确认：保留预期占地，避免继续请求重叠土地，
                // 但不能将其计为成功种植或交给施肥。
                for (const expectedId of layout.landIds) reservedLandIds.add(expectedId);
                logWarn('种植', `土地#${landId} 无法确认完整占地 (${resolvedOccupiedIds.join(',') || '无'})`, {
                    module: 'farm', event: '种植种子', result: 'footprint_uncertain', seedId: toNum(seedId), landId,
                    expectedLandIds: layout.landIds,
                });
                break;
            }

            plantedLandIds.push(resolvedMasterId);
            for (const occupiedId of resolvedOccupiedIds) occupiedLandIds.add(occupiedId);
            for (const expectedId of layout.landIds) reservedLandIds.add(expectedId);
        } catch (e: any) {
            uncertain = true;
            const id = toNum(seedId);
            logWarn('种植', `土地#${landId} 播种${getPlantNameBySeedId(id)}(${id})失败，${e.message}`, {
                module: 'farm', event: '种植种子', result: 'rpc_uncertain', seedId: id, landId
            });
            if (options.propagateErrors) throw e;
            break;
        }
        if (!rpcSucceeded) break;
    }
    if (!uncertain && plantedLandIds.length > 0 && selectedLayouts.length < requestedLayouts.length) {
        pacing.deferred = true;
    }
    return {
        planted: plantedLandIds.length,
        plantedLandIds: [...new Set(plantedLandIds)],
        occupiedLandIds: [...occupiedLandIds],
        reservedLandIds: [...reservedLandIds],
        uncertain,
    };
}

function encodePlantRequest(seedId: number | string, landIds: number[]): Uint8Array {
    const writer = protobuf.Writer.create();
    const itemWriter = writer.uint32(18).fork();
    itemWriter.uint32(8).int64(seedId);
    const idsWriter = itemWriter.uint32(18).fork();
    for (const id of landIds) {
        idsWriter.int64(id);
    }
    idsWriter.ldelim();
    itemWriter.ldelim();
    return writer.finish();
}

const PLANTING_STRATEGY_LABELS: Record<string, string> = {
    preferred: '优先种植种子',
    level: '最高等级作物',
    max_exp: '最大经验时',
    max_fert_exp: '最大普通肥经验/时',
    max_profit: '最大净利润/时',
    max_fert_profit: '最大普通肥净利润/时',
    bag_priority: '背包种子优先',
    bag_smart: '背包智能比较（活动>经验>金币）',
};

function getPlantingStrategyLabel(strategy: string): string {
    return PLANTING_STRATEGY_LABELS[strategy] || strategy;
}

function sortBagSeedsForPlanting(bagSeeds: any[], priorityList: any[] | undefined | null): any[] {
    const indexMap = new Map<number, number>();
    const priority: any[] = Array.isArray(priorityList) ? priorityList : [];
    priority.forEach((seedId: any, index: number) => {
        const id = Number(seedId);
        if (id > 0) indexMap.set(id, index);
    });

    return [...(Array.isArray(bagSeeds) ? bagSeeds : [])].sort((a: any, b: any) => {
        const aIndex = indexMap.has(a.seedId) ? indexMap.get(a.seedId)! : Number.MAX_SAFE_INTEGER;
        const bIndex = indexMap.has(b.seedId) ? indexMap.get(b.seedId)! : Number.MAX_SAFE_INTEGER;
        if (aIndex !== bIndex) return aIndex - bIndex;

        const aLevel = Number(a.requiredLevel || 0);
        const bLevel = Number(b.requiredLevel || 0);
        if (aLevel !== bLevel) return bLevel - aLevel;

        return Number(a.seedId || 0) - Number(b.seedId || 0);
    });
}

/**
 * 该种子允许种植的土地类型；null 表示不限制。
 * 缺配置、空数组、勾满全部类型三者等价于不限制。
 */
function resolveSeedLandTypes(bagSeedLandTypes: any, seedId: any): string[] | null {
    const raw = bagSeedLandTypes && bagSeedLandTypes[String(toNum(seedId))];
    if (!Array.isArray(raw)) return null;
    const types: string[] = normalizeFertilizerLandTypes(raw);
    if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) return null;
    return types;
}

async function plantFromBagSeeds(landsToPlant: any[], landTypeById?: Map<number, string>, options: {
    ignoreLandTypes?: boolean;
    propagateErrors?: boolean;
    allUnlockedLandIds?: number[];
    pacing?: PlantingPacing;
    taskNeeds?: Map<number, number>;
    priorityList?: number[];
    allowedSeedIds?: number[];
    strategyLabel?: string;
} = {}): Promise<{
    remainingLandIds: number[];
    fallbackAllowed: boolean;
    plantedLandIds: number[];
    totalPlanted: number;
    occupiedCount: number;
    deferredLandIds: number[];
}> {
    const pacing = options.pacing || { lastPlantAt: null };
    const targetLandIds: number[] = [...new Set((Array.isArray(landsToPlant) ? landsToPlant : [])
        .map((id: any) => toNum(id)).filter(Boolean))];
    if (targetLandIds.length === 0) {
        return { remainingLandIds: [], fallbackAllowed: false, plantedLandIds: [], totalPlanted: 0, occupiedCount: 0, deferredLandIds: [] };
    }

    const bagSeeds = await getBagSeeds();
    const state = getUserState();
    const priorityList = Array.isArray(options.priorityList) ? options.priorityList : getBagSeedPriority();
    const allowedSeedIds = new Set<number>((Array.isArray(options.allowedSeedIds) ? options.allowedSeedIds : [])
        .map((seedId: any) => toNum(seedId))
        .filter((seedId: number) => seedId > 0));
    const strategyLabel = options.strategyLabel || 'bag_priority';
    const multiLandReservationEnabled = getBagSeedMultiLandReservationEnabled();
    const explicitPrioritySeedIds = new Set<number>((Array.isArray(priorityList) ? priorityList : [])
        .map((seedId: any) => toNum(seedId))
        .filter((seedId: number) => seedId > 0));
    const allUnlockedLandIds = [...new Set<number>((Array.isArray(options.allUnlockedLandIds) ? options.allUnlockedLandIds : [])
        .map((id: any) => toNum(id))
        .filter((id: number) => id > 0))];
    const bagSeedLandTypes = getBagSeedLandTypes() || {};
    const landTypeAvailable = !options.ignoreLandTypes && !!(landTypeById && landTypeById.size > 0);
    const allBagSeeds = (Array.isArray(bagSeeds) ? bagSeeds : []);
    
    const stateLevel = toNum(state && state.level);
    const normalizedSeeds = allBagSeeds.map((seed: any) => ({
        seedId: seed.seedId,
        name: seed.name,
        count: Math.min(toNum(seed && seed.count), options.taskNeeds ? options.taskNeeds.get(toNum(seed.seedId)) ?? 0 : Infinity),
        requiredLevel: toNum(seed && seed.requiredLevel),
        plantSize: Math.max(1, toNum(seed && seed.plantSize) || getPlantSizeBySeedId(seed && seed.seedId)),
        // 拿不到土地类型时按不限制处理，避免整轮种不下去。
        landTypes: landTypeAvailable ? resolveSeedLandTypes(bagSeedLandTypes, seed && seed.seedId) : null,
    }));
    // log('种植', `背包种子原始: ${normalizedSeeds.map((s: any) => `${s.name}(${s.seedId})x${s.count},lv${s.requiredLevel},size${s.plantSize}`).join('; ')}`, {
    //     module: 'farm', event: '种植种子', result: 'bag_raw', priority: priorityList, stateLevel,
    // });

    // 背包已有种子按优先级选取，种植资格由服务端校验。
    const skippedSeeds: any[] = [];
    const usableSeeds = sortBagSeedsForPlanting(
        normalizedSeeds.filter((seed: any) => {
            if (allowedSeedIds.size > 0 && !allowedSeedIds.has(toNum(seed.seedId))) return false;
            if (options.taskNeeds && !options.taskNeeds.has(toNum(seed.seedId))) return false;
            if (seed.count <= 0) {
                skippedSeeds.push({ seedId: seed.seedId, name: seed.name, reason: 'count_zero', count: seed.count });
                return false;
            }
            if (seed.plantSize < 1) {
                skippedSeeds.push({ seedId: seed.seedId, name: seed.name, reason: 'invalid_size', plantSize: seed.plantSize });
                return false;
            }
            return true;
        }),
        priorityList,
    );

    if (skippedSeeds.length > 0) {
        log('种植', `背包种子不可种植: ${skippedSeeds.map((s: any) => `${s.name}(${s.seedId}) ${s.reason}`).join('; ')}`, {
            module: 'farm', event: '种植种子', result: 'bag_seed_skip', strategy: strategyLabel, skipped: skippedSeeds,
        });
    }
    // 严格按优先级列表顺序种植；限制种子无可用地块时跳过，等待下一轮。
    const plantingOrder: any[] = usableSeeds;

    if (plantingOrder.length > 0) {
        const orderedSeeds = plantingOrder.map((seed: any, index: number) => {
            const scope = seed.landTypes ? `[仅${formatFertilizerLandTypes(seed.landTypes).join('/')}]` : '';
            return `${index + 1}.${seed.name}(${seed.seedId})x${toNum(seed && seed.count)}${scope}`;
        }).join(' -> ');
        log('种植', `背包种子执行顺序: ${orderedSeeds}`, {
            module: 'farm', event: '种植种子', result: 'bag_priority_order', strategy: 'bag_priority',
            priority: priorityList, seedIds: plantingOrder.map((seed: any) => seed.seedId),
        });
    }

    if (usableSeeds.length === 0) {
        if (!options.taskNeeds && strategyLabel === 'bag_priority') {
            log('种植', '背包种子已用完，准备按第二优先策略补种', {
                module: 'farm', event: '种植种子', result: 'fallback_ready', strategy: 'bag_priority'
            });
        }
        return { remainingLandIds: targetLandIds, fallbackAllowed: true, plantedLandIds: [], totalPlanted: 0, occupiedCount: 0, deferredLandIds: [] };
    }

    let remainingLandIds: number[] = [...targetLandIds];
    let fallbackAllowed = true;
    let totalPlanted = 0;
    const occupiedIds = new Set<number>();
    const plantedLandIds: number[] = [];
    const usedSeedLogs: string[] = [];
    const deferredLandIds = new Set<number>();
    // 每个种子每轮最多预留一组布局；各种子预留的整组目标布局互不重叠。
    const reservedSeedIds = new Set<number>();
    const claimedLayoutLandIds = new Set<number>();

    for (const seed of plantingOrder) {
        if (remainingLandIds.length === 0 || !fallbackAllowed || pacing.deferred) break;

        const plantSize = Math.max(1, toNum(seed && seed.plantSize) || getPlantSizeBySeedId(seed.seedId));
        // 受限种子只在命中类型的空地上装箱；未命中的空地留给后续种子或第二优先策略。
        const allowedLandIds: number[] = seed.landTypes
            ? filterLandIdsByTypes(remainingLandIds, landTypeById, seed.landTypes)
            : remainingLandIds;
        const allLayouts: PlantingLayout[] = buildPlantingLayouts(configuredMultiTargets(allowedLandIds, plantSize, landTypeById || new Map()), plantSize);
        const layouts: PlantingLayout[] = selectNonOverlappingLayouts(allLayouts, toNum(seed.count));
        if (layouts.length) reservationLogState.delete(Number(seed.seedId));
        const scopeLog = seed.landTypes ? ` 限${formatFertilizerLandTypes(seed.landTypes).join('/')}=${allowedLandIds.length}` : '';
        log('种植', `背包种子 ${seed.name}(${seed.seedId}) size=${plantSize} count=${seed.count} 剩余=${remainingLandIds.length}${scopeLog} allLayouts=${allLayouts.length} selected=${layouts.length}`, {
            module: 'farm', event: '种植种子', result: 'layout_check', strategy: 'bag_priority',
            seedId: seed.seedId, plantSize, count: seed.count, emptyCount: remainingLandIds.length,
            landTypes: seed.landTypes || null, allowedCount: allowedLandIds.length,
            allLayouts: allLayouts.length, selectedLayouts: layouts.length, remainingLandIds,
        });
        if (layouts.length === 0) {
            const reason = seed.landTypes && allowedLandIds.length === 0
                ? `无${formatFertilizerLandTypes(seed.landTypes).join('/')}空地`
                : `无合法${plantSize}x${plantSize} 布局`;
            const allEligibleLandIds = seed.landTypes
                ? filterLandIdsByTypes(allUnlockedLandIds, landTypeById, seed.landTypes)
                : allUnlockedLandIds;
            const reservation = multiLandReservationEnabled
                && !reservedSeedIds.has(toNum(seed.seedId))
                && plantSize > 1
                && explicitPrioritySeedIds.has(toNum(seed.seedId))
                ? selectFutureLayoutReservation(allowedLandIds, configuredMultiTargets(allEligibleLandIds, plantSize, landTypeById || new Map()), plantSize, {
                    registered: getRegisteredLayout(seed.seedId),
                    excludeLandIds: claimedLayoutLandIds,
                })
                : null;
            if (reservation && isReservationExpired(seed.seedId, reservation.layout)) {
                clearRegisteredLayout(seed.seedId);
                const maxWaitMin = getReservationMaxWaitMinutes();
                log('种植', `背包种子 ${seed.name} ${plantSize}x${plantSize} 预留等待超过 ${maxWaitMin} 分钟仍未清空，释放地块改种普通作物: ${reservation.layout.landIds.join(',')}`, {
                    module: 'farm', event: '种植种子', result: 'reserve_expired', strategy: 'bag_priority',
                    seedId: seed.seedId, plantSize, waitMinutes: maxWaitMin,
                    targetLandIds: reservation.layout.landIds,
                });
            } else if (reservation) {
                registerLayout(seed.seedId, reservation.layout);
                reservation.layout.landIds.forEach((id: number) => claimedLayoutLandIds.add(toNum(id)));
                reservedSeedIds.add(toNum(seed.seedId));
                reservation.reservedLandIds.forEach((id: number) => deferredLandIds.add(id));
                const reserved = new Set(reservation.reservedLandIds);
                remainingLandIds = remainingLandIds.filter(id => !reserved.has(id));
                const reservationState = JSON.stringify([reason, reservation.reservedLandIds, reservation.layout.landIds]);
                if (reservationLogState.get(Number(seed.seedId)) !== reservationState) log('种植', `背包种子 ${seed.name} ${reason}，已预留空地 ${reservation.reservedLandIds.join(',')}，等待布局 ${reservation.layout.landIds.join(',')}`, {
                    module: 'farm', event: '种植种子', result: 'reserve_future_layout', strategy: 'bag_priority',
                    seedId: seed.seedId, plantSize, emptyCount: remainingLandIds.length + reservation.reservedLandIds.length,
                    landTypes: seed.landTypes || null, allowedCount: allowedLandIds.length,
                    reservedLandIds: reservation.reservedLandIds,
                    targetLandIds: reservation.layout.landIds,
                });
                reservationLogState.set(Number(seed.seedId), reservationState);
            } else {
                clearRegisteredLayout(seed.seedId);
                log('种植', `背包种子 ${seed.name} ${reason}，已跳过`, {
                    module: 'farm', event: '种植种子', result: 'skip_no_layout', strategy: 'bag_priority',
                    seedId: seed.seedId, plantSize, emptyCount: remainingLandIds.length,
                    landTypes: seed.landTypes || null, allowedCount: allowedLandIds.length,
                });
            }
            continue;
        }

        clearRegisteredLayout(seed.seedId);
        const result = await plantSeeds(seed.seedId, layouts.map(layout => layout.anchorLandId), {
            maxPlantCount: layouts.length,
            layouts,
            propagateErrors: options.propagateErrors,
            pacing,
        });
        const consumed = new Set<number>([
            ...(Array.isArray(result.reservedLandIds) ? result.reservedLandIds : []),
            ...(Array.isArray(result.occupiedLandIds) ? result.occupiedLandIds : []),
        ].map((id: any) => toNum(id)).filter(Boolean));
        consumed.forEach(id => occupiedIds.add(id));
        remainingLandIds = remainingLandIds.filter(id => !consumed.has(id));

        if (result.planted > 0) {
            if (options.taskNeeds) {
                const seedId = toNum(seed.seedId);
                options.taskNeeds.set(seedId, Math.max(0, (options.taskNeeds.get(seedId) ?? 0) - result.planted));
            }
            totalPlanted += result.planted;
            plantedLandIds.push(...result.plantedLandIds);
            usedSeedLogs.push(`${seed.name}x${result.planted}`);
            if (!result.uncertain && remainingLandIds.length > 0 && isSlicedPlanting(pacing)) pacing.deferred = true;
        }
        
        if (result.uncertain && (options.taskNeeds || seed.requiredLevel <= stateLevel)) {
            fallbackAllowed = false;
            logWarn('种植', `背包种子 ${seed.name} 的种植或占地状态不确定，为避免误购商店种子，本轮不执行第二优先策略`, {
                module: 'farm', event: '种植种子', result: 'bag_plant_uncertain', seedId: seed.seedId,
                requested: layouts.length, planted: result.planted
            });
        }
    }

    if (usedSeedLogs.length > 0) {
        log('种植', `已按背包优先策略种植: ${usedSeedLogs.join('，')}`, {
            module: 'farm', event: '种植种子', result: 'ok', strategy: 'bag_priority', count: totalPlanted
        });
    }

    return {
        remainingLandIds,
        fallbackAllowed,
        plantedLandIds: [...new Set(plantedLandIds)],
        totalPlanted,
        occupiedCount: occupiedIds.size,
        deferredLandIds: [...deferredLandIds],
    };
}

async function findBestSeed(overrideStrategy?: string): Promise<any[]> {
    const SEED_SHOP_ID: number = 2;
    const { getShopInfo } = require('./api');
    const shopReply = await getShopInfo(SEED_SHOP_ID);
    if (!shopReply.goods_list || shopReply.goods_list.length === 0) {
        logWarn('商店', '种子商店无商品');
        return [];
    }

    const state = getUserState();
    const available: any[] = [];
    for (const goods of shopReply.goods_list) {
        if (!goods.unlocked) continue;

        let meetsConditions: boolean = true;
        let requiredLevel: number = 0;
        const conds: any[] = goods.conds || [];
        for (const cond of conds) {
            if (toNum(cond.type) === 1) {
                requiredLevel = toNum(cond.param);
                if (state.level < requiredLevel) {
                    meetsConditions = false;
                    break;
                }
            }
        }
        if (!meetsConditions) continue;

        const limitCount = toNum(goods.limit_count);
        const boughtNum = toNum(goods.bought_num);
        if (limitCount > 0 && boughtNum >= limitCount) continue;

        const price = toNum(goods.price);
        if (!price || price <= 0) continue;

        available.push({
            goods,
            goodsId: toNum(goods.id),
            seedId: toNum(goods.item_id),
            price: toNum(goods.price),
            requiredLevel,
            unitItemCount: Math.max(1, toNum(goods.item_count) || 1),
            maxPurchaseCount: limitCount > 0 ? Math.max(0, limitCount - boughtNum) : Number.POSITIVE_INFINITY,
        });
    }

    if (available.length === 0) {
        logWarn('商店', '没有可购买的种子');
        return [];
    }

    // 返回完整候选序列，让调用方能按剩余土地布局逐个尝试。
    const strategy: string = overrideStrategy || getPlantingStrategy();
    const byLevelAndId = (a: any, b: any): number =>
        (b.requiredLevel - a.requiredLevel) || (a.seedId - b.seedId);
    const analyticsSortByMap: Record<string, string> = {
        max_exp: 'exp',
        max_fert_exp: 'fert',
        max_profit: 'profit',
        max_fert_profit: 'fert_profit',
    };
    const analyticsSortBy = analyticsSortByMap[strategy];
    if (analyticsSortBy) {
        try {
            const rankings = getPlantRankings(analyticsSortBy);
            const rankingBySeedId = new Map<number, number>();
            rankings.forEach((row: any, index: number) => {
                const seedId = toNum(row && row.seedId);
                const level = Number(row && row.level);
                if (seedId > 0 && (!Number.isFinite(level) || level <= state.level) && !rankingBySeedId.has(seedId)) {
                    rankingBySeedId.set(seedId, index);
                }
            });
            return available.sort((a: any, b: any) => {
                const aRank = rankingBySeedId.get(a.seedId) ?? Number.MAX_SAFE_INTEGER;
                const bRank = rankingBySeedId.get(b.seedId) ?? Number.MAX_SAFE_INTEGER;
                return (aRank - bRank) || byLevelAndId(a, b);
            });
        } catch (e: any) {
            logWarn('商店', `策略 ${strategy} 计算失败: ${e.message}，回退最高等级`);
        }
    }

    available.sort(byLevelAndId);
    if (strategy === 'preferred') {
        const preferred = getPreferredSeed();
        if (preferred > 0) {
            const index = available.findIndex((candidate: any) => candidate.seedId === preferred);
            if (index >= 0) available.unshift(...available.splice(index, 1));
            else logWarn('商店', `优先种子 ${preferred} 当前不可购买，回退自动选择`);
        }
    }
    return available;
}

async function purchaseSeed(goodsIdInput: unknown, countInput: unknown): Promise<any> {
    const goodsId = Math.floor(Number(goodsIdInput));
    const count = Math.floor(Number(countInput));
    if (!Number.isSafeInteger(goodsId) || goodsId <= 0) throw new Error('种子商品无效，请刷新后重试');
    if (!Number.isSafeInteger(count) || count <= 0 || count > 9999) throw new Error('购买数量必须是 1 到 9999 的整数');

    const { getShopInfo, buyGoods } = require('./api');
    const shopReply = await getShopInfo(2);
    const goods = (Array.isArray(shopReply.goods_list) ? shopReply.goods_list : []).find((entry: any) => toNum(entry.id) === goodsId);
    if (!goods) throw new Error('种子商品已下架，请刷新后重试');
    const state = getUserState();
    let requiredLevel = 0;
    for (const condition of goods.conds || []) {
        if (toNum(condition.type) === 1) requiredLevel = toNum(condition.param);
        if (toNum(condition.type) === 2) throw new Error('该种子需要解锁卡，暂不支持直接购买');
    }
    if (!goods.unlocked || state.level < requiredLevel) throw new Error(requiredLevel ? '未达到种子解锁等级' : '种子尚未解锁');
    const limit = toNum(goods.limit_count);
    const remaining = limit > 0 ? limit - toNum(goods.bought_num) : Number.POSITIVE_INFINITY;
    if (remaining <= 0) throw new Error('该种子已达到限购数量');
    if (count > remaining) throw new Error('购买数量超过剩余限购数量');
    const price = toNum(goods.price);
    if (price <= 0 || toNum(state.gold) < price * count) throw new Error('金币不足或商品价格无效');
    const reply = await buyGoods(goodsId, count, price);
    for (const item of reply.cost_items || []) {
        if (toNum(item.id) === 1001) state.gold = Math.max(0, toNum(state.gold) - toNum(item.count));
    }
    return reply;
}

async function getAvailableSeeds(propagateErrors: boolean = false): Promise<any[]> {
    const SEED_SHOP_ID: number = 2;
    const { getShopInfo } = require('./api');
    const state = getUserState();
    let list: any[] = [];

    try {
        const shopReply = await getShopInfo(SEED_SHOP_ID);
        if (shopReply.goods_list) {
            for (const goods of shopReply.goods_list) {
                // 不再过滤不可用的种子，而是返回给前端展示状态
                let requiredLevel: number = 0;
                let requiresUnlockCard = false;
                for (const cond of goods.conds || []) {
                    if (toNum(cond.type) === 1) requiredLevel = toNum(cond.param);
                    if (toNum(cond.type) === 2) requiresUnlockCard = true;
                }

                const limitCount = toNum(goods.limit_count);
                const boughtNum = toNum(goods.bought_num);
                const isSoldOut: boolean = limitCount > 0 && boughtNum >= limitCount;

                list.push({
                    seedId: toNum(goods.item_id),
                    goodsId: toNum(goods.id),
                    name: getPlantNameBySeedId(toNum(goods.item_id)),
                    price: toNum(goods.price),
                    itemCount: Math.max(1, toNum(goods.item_count) || 1),
                    remainingPurchaseCount: limitCount > 0 ? Math.max(0, limitCount - boughtNum) : null,
                    requiredLevel,
                    requiresUnlockCard,
                    locked: !goods.unlocked || state.level < requiredLevel,
                    soldOut: isSoldOut,
                });
            }
        }
    } catch (e: any) {
        const wsErr = getWsErrorState();
        if (!wsErr || Number(wsErr.code) !== 400) {
            logWarn('商店', `获取商店失败: ${e.message}，使用本地备选列表`);
        }
        if (propagateErrors) throw e;
    }

    // 如果商店请求失败或为空，使用本地配置
    if (list.length === 0) {
        const allSeeds = getAllSeeds();
        list = allSeeds.map((s: any) => ({
            ...s,
            goodsId: 0,
            price: null, // 未知价格
            requiredLevel: s.requiredLevel, // 使用本地配置等级
            requiresUnlockCard: false,
            unknownMeta: true,
            locked: false,
            soldOut: false,
        }));
    }
    return list.map((row: any) => ({ ...row, plantSize: getPlantSizeBySeedId(row.seedId) })).sort((a: any, b: any) => {
        const av = a.requiredLevel ?? 9999;
        const bv = b.requiredLevel ?? 9999;
        return av - bv;
    });
}

async function getLandsDetail(propagateErrors: boolean = false): Promise<{ lands: any[]; summary: any; socialEvents: any[]; career: any }> {
    let lands: any[] = [];
    let summary: any = {};
    let socialEvents: any[] = [];
    try {
        const landsReply = await getAllLands();
        socialEvents = buildFarmSocialEventDetails(landsReply);
        if (landsReply.lands) {
            const nowSec: number = getServerTimeSec();
            const landsMap = buildLandMap(landsReply.lands);
            lands = landsReply.lands.map((land: any) => buildLandDetail(land, {
                friendMode: false,
                landsMap,
                nowSec,
            }));
            summary = { ...summarizeLandDetails(lands), livingRemovalRemaining: getLivingPlantRemovalRemaining(landsReply.operation_limits) };
        }
    } catch (e) {
        if (propagateErrors) throw e;
        lands = [];
        summary = {};
        socialEvents = [];
    }

    return {
        lands,
        summary,
        socialEvents,
        career: await getCareerInfoOrNull(getUserState().gid, propagateErrors),
    };
}

/**
 * 解析 landId -> 土地类型。仅在配置了土地限制时才解析，未配置的账号不额外请求土地。
 * 解析不出来时返回 undefined，调用方按不限制处理。
 */
async function resolveLandTypeMapForBagSeeds(knownLands: any[]): Promise<Map<number, string> | undefined> {
    if (Object.keys(getBagSeedLandTypes() || {}).length === 0
        && Object.keys(readPlantingOverrides().plantingLandOverrides || {}).length === 0) return undefined;

    let lands: any[] = Array.isArray(knownLands) ? knownLands : [];
    if (lands.length === 0) {
        try {
            const latest = await getAllLands();
            lands = Array.isArray(latest && latest.lands) ? latest.lands : [];
        } catch (e: any) {
            logWarn('种植', `获取土地类型失败，本轮忽略背包种子的土地限制: ${e.message}`, {
                module: 'farm', event: '种植种子', result: 'land_type_error', strategy: 'bag_priority',
            });
            return undefined;
        }
    }

    const landTypeById = new Map<number, string>();
    for (const land of lands) {
        const landId = toNum(land && land.id);
        if (!landId) continue;
        landTypeById.set(landId, getLandTypeByLevel(land.level));
    }
    if (landTypeById.size === 0) {
        logWarn('种植', '无法确认土地类型，本轮忽略背包种子的土地限制', {
            module: 'farm', event: '种植种子', result: 'land_type_empty', strategy: 'bag_priority',
        });
    }
    return landTypeById;
}

async function autoPlantEmptyLands(deadLandIds: number[], emptyLandIds: number[], options: {
    propagateErrors?: boolean;
    knownLands?: any[];
    pacing?: PlantingPacing;
    automatic?: boolean;
} = {}): Promise<any> {
    const pacing: PlantingPacing = options.pacing || { lastPlantAt: null };
    pacing.deferred = false;
    if ((deadLandIds.length > 0 || emptyLandIds.length > 0) && isSlicedPlanting(pacing) && getRemainingPlantDelayMs(pacing) > 0) {
        pacing.deferred = true;
        return { plantedLands: [] };
    }
    let landsToPlant: number[] = [...new Set<number>((Array.isArray(emptyLandIds) ? emptyLandIds : [])
        .map((id: any) => toNum(id)).filter((id: number) => id > 0))];
    let latestLands: any[] = Array.isArray(options.knownLands) ? options.knownLands : [];
    const state = getUserState();

    // 1. 铲除枯死/收获残留植物（一键操作），随后以服务端最新状态确认可用土地。
    if (Array.isArray(deadLandIds) && deadLandIds.length > 0) {
        try {
            await removePlant(deadLandIds);
            log('铲除', `已铲除${deadLandIds.length} 块(${deadLandIds.join(',')})`, {
                module: 'farm', event: '铲除植物', result: 'ok', count: deadLandIds.length
            });
            try {
                const latest = await getAllLands();
                latestLands = Array.isArray(latest && latest.lands) ? latest.lands : [];
                landsToPlant = analyzeLands(latestLands).empty;
            } catch (e: any) {
                logWarn('铲除', `铲除后确认土地失败，保留原有空地且不使用枯死地块: ${e.message}`, {
                    module: 'farm', event: '铲除植物', result: 'confirm_error'
                });
                if (options.propagateErrors) throw e;
            }
        } catch (e: any) {
            logWarn('铲除', `批量铲除失败: ${e.message}`, {
                module: 'farm', event: '铲除植物', result: 'error'
            });
            if (options.propagateErrors) throw e;
        }
    }

    if (landsToPlant.length === 0) return { plantedLands: [] };

    const accountStrategy = String(getPlantingStrategy() || '').trim();
    const taskPlanted: number[] = [];
    const specified = readPlantingOverrides().plantingLandOverrides || {};
    if (options.automatic && Object.keys(specified).length) {
        const landTypes = await resolveLandTypeMapForBagSeeds(latestLands) || new Map<number, string>();
        for (const [type, seed] of Object.entries(specified)) {
            if (getPlantSizeBySeedId(Number(seed)) !== 1) continue;
            const targets = landsToPlant.filter(id => landTypes.get(id) === type);
            if (!targets.length) continue;
            const needs = new Map<number, number>([[Number(seed), targets.length]]);
            const bag = await plantFromBagSeeds(targets, landTypes, { ...options, pacing, taskNeeds: needs, ignoreLandTypes: true });
            const planted = [...bag.plantedLandIds];
            if (!bag.fallbackAllowed && bag.remainingLandIds.length) {
                taskPlanted.push(...planted);
                return { plantedLands: taskPlanted };
            }
            if (!pacing.deferred && bag.remainingLandIds.length) {
                const shop = await plantFromShop(bag.remainingLandIds, state, 'level', { ...options, pacing, taskNeeds: needs });
                planted.push(...shop.plantedLands);
                if (shop.uncertain) return { plantedLands: [...taskPlanted, ...planted] };
            }
            taskPlanted.push(...planted);
            const used = new Set(planted);
            landsToPlant = landsToPlant.filter(id => !used.has(id));
            if (pacing.deferred) return { plantedLands: taskPlanted };
        }
    }
    if (options.automatic && getAutomation().farm_growth_task_planting === true) {
        const needs: Map<number, number> = await require('../task').getCurrentGrowthPlantingNeeds().catch((error: Error) => {
            logWarn('种植', `成长任务读取失败，继续按常规策略：${error.message}`, {
                module: 'farm', event: '任务优先种植', result: 'task_read_failed',
            });
            return new Map();
        });
        if (needs.size) {
            const landTypeById = await resolveLandTypeMapForBagSeeds(latestLands);
            const bag = await plantFromBagSeeds(landsToPlant, landTypeById, { ...options, pacing, taskNeeds: needs });
            taskPlanted.push(...bag.plantedLandIds);
            landsToPlant = bag.remainingLandIds;
            let uncertain = !bag.fallbackAllowed;
            if (!uncertain && !pacing.deferred && landsToPlant.length && [...needs.values()].some(count => count > 0)) {
                const stock: any[] | null = await getBagSeeds().catch(() => null);
                if (!stock) {
                    uncertain = true;
                } else {
                    // If a task seed remains in the bag, its available layouts were already
                    // tried under the user's land filters. Wait before buying more of it.
                    for (const item of stock) {
                        const id = toNum(item.seedId);
                        if (needs.has(id) && toNum(item.count) > 0) needs.set(id, 0);
                    }
                    if ([...needs.values()].some(count => count > 0)) {
                        const shop = await plantFromShop(landsToPlant, state, 'level', { ...options, pacing, taskNeeds: needs });
                        taskPlanted.push(...shop.plantedLands);
                        landsToPlant = shop.remainingLandIds;
                        uncertain = shop.uncertain;
                    }
                }
            }
            if (taskPlanted.length) {
                log('种植', `已优先种植成长任务作物 ${taskPlanted.length} 株`, {
                    module: 'farm', event: '任务优先种植', result: 'ok', count: taskPlanted.length,
                });
            }
            if (uncertain || pacing.deferred || !landsToPlant.length) {
                if (taskPlanted.length) await runFertilizerByConfig(taskPlanted, options);
                return { plantedLands: taskPlanted };
            }
        }
    }

    // 背包智能比较策略（bag_smart）：活动种子 > 经验/时 > 金币/时；低于商店最佳则留在背包并改买商店种子
    if (accountStrategy === 'bag_smart') {
        let bagResult: any;
        try {
            const landTypeById = await resolveLandTypeMapForBagSeeds(latestLands);
            const allUnlockedLandIds = latestLands
                .filter((land: any) => !!(land && land.unlocked))
                .map((land: any) => toNum(land.id))
                .filter((id: number) => id > 0);
            bagResult = await plantFromBagSmart(landsToPlant, landTypeById, {
                propagateErrors: options.propagateErrors,
                allUnlockedLandIds,
                pacing,
            });
        } catch (e: any) {
            logWarn('种植', `背包智能选种失败，本轮跳过补购以避免误购: ${e.message}`, {
                module: 'farm',
                event: '种植种子',
                result: 'bag_smart_error',
            });
            if (options.propagateErrors) throw e;
            if (taskPlanted.length) await runFertilizerByConfig(taskPlanted, options);
            return { plantedLands: taskPlanted };
        }

        const plantedLands: number[] = [...taskPlanted, ...(bagResult.plantedLandIds || [])];
        if (bagResult.fallbackAllowed && bagResult.remainingLandIds.length > 0 && !pacing.deferred) {
            const shopResult = await plantFromShop(bagResult.remainingLandIds, state, 'max_exp', { ...options, pacing });
            plantedLands.push(...(shopResult.plantedLands || []));
        }
        if (plantedLands.length > 0) {
            await runFertilizerByConfig(plantedLands, options);
        }
        return {
            plantedLands: [...new Set(plantedLands)],
            deferredLandIds: bagResult.deferredLandIds || [],
        };
    }

    // 背包种子优先策略
    if (accountStrategy === 'bag_priority') {
        let bagResult: any;
        try {
            const landTypeById = await resolveLandTypeMapForBagSeeds(latestLands);
            const allUnlockedLandIds = latestLands
                .filter((land: any) => !!(land && land.unlocked))
                .map((land: any) => toNum(land.id))
                .filter((id: number) => id > 0);
            bagResult = await plantFromBagSeeds(landsToPlant, landTypeById, {
                propagateErrors: options.propagateErrors,
                allUnlockedLandIds,
                pacing,
            });
        } catch (e: any) {
            logWarn('种植', `读取背包种子失败，本轮跳过第二优先策略以避免误购: ${e.message}`, {
                module: 'farm',
                event: '种植种子',
                result: 'bag_load_error',
            });
            if (options.propagateErrors) throw e;
            if (taskPlanted.length) await runFertilizerByConfig(taskPlanted, options);
            return { plantedLands: taskPlanted };
        }

        const plantedLands: number[] = [...taskPlanted, ...(bagResult.plantedLandIds || [])];

        // 如果允许回退且有剩余空地，使用第二优先策略补种
        if (bagResult.fallbackAllowed && bagResult.remainingLandIds.length > 0 && !pacing.deferred) {
            const fallbackStrategy = getBagSeedFallbackStrategy() || 'level';
            log('种植', `开始按第二优先策略"${getPlantingStrategyLabel(fallbackStrategy)}"补种剩余空地`, {
                module: 'farm',
                event: '种植种子',
                result: 'fallback_start',
                strategy: fallbackStrategy,
                remainingCount: bagResult.remainingLandIds.length,
            });
            const shopResult = await plantFromShop(bagResult.remainingLandIds, state, fallbackStrategy, { ...options, pacing });
            plantedLands.push(...(shopResult.plantedLands || []));
        }

        // 施肥
        if (plantedLands.length > 0) {
            await runFertilizerByConfig(plantedLands, options);
        }
        return {
            plantedLands: [...new Set(plantedLands)],
            deferredLandIds: bagResult.deferredLandIds || [],
        };
    }

    // 优先种植策略：先消耗背包中对应的优先种子（支持活动/稀有等非商店种子），不足时再尝试商店购买或回退
    if (accountStrategy === 'preferred') {
        const preferredSeedId = getPreferredSeed();
        if (preferredSeedId > 0) {
            try {
                const landTypeById = await resolveLandTypeMapForBagSeeds(latestLands);
                const bagResult = await plantFromBagSeeds(landsToPlant, landTypeById, {
                    ignoreLandTypes: true,
                    propagateErrors: options.propagateErrors,
                    pacing,
                    allowedSeedIds: [preferredSeedId],
                    strategyLabel: 'preferred',
                });
                taskPlanted.push(...(bagResult.plantedLandIds || []));
                landsToPlant = bagResult.remainingLandIds;
                if (!bagResult.fallbackAllowed || pacing.deferred || landsToPlant.length === 0) {
                    const plantedLands = [...new Set(taskPlanted)];
                    if (plantedLands.length > 0) {
                        await runFertilizerByConfig(plantedLands, options);
                    }
                    return {
                        plantedLands,
                        deferredLandIds: bagResult.deferredLandIds || [],
                    };
                }
            } catch (e: any) {
                logWarn('种植', `检查背包优先种子失败，继续按商店策略种植: ${e.message}`, {
                    module: 'farm',
                    event: '种植种子',
                    result: 'preferred_bag_error',
                    seedId: preferredSeedId,
                });
                if (options.propagateErrors) throw e;
            }
        }
    }

    // 其他策略：从商店购买种植
    const shopResult = await plantFromShop(landsToPlant, state, undefined, { ...options, pacing });
    const plantedLands = [...new Set([...taskPlanted, ...(shopResult.plantedLands || [])])];
    if (plantedLands.length > 0) {
        await runFertilizerByConfig(plantedLands, options);
    }
    return { ...shopResult, plantedLands };
}

async function plantFromShop(landsToPlant: number[], state: any, overrideStrategy?: string, options: {
    propagateErrors?: boolean; pacing?: PlantingPacing; taskNeeds?: Map<number, number>;
} = {}): Promise<any> {
    const pacing = options.pacing || { lastPlantAt: null };
    const config = readPlantingOverrides();
    const landTypes: Map<number, string> = Object.keys(config.plantingLandOverrides || {}).length
        ? await resolveLandTypeMapForBagSeeds([]) || new Map() : new Map();
    if (pacing.deferred || (isSlicedPlanting(pacing) && getRemainingPlantDelayMs(pacing) > 0)) {
        pacing.deferred = true;
        return { plantedLands: [], remainingLandIds: [...landsToPlant], uncertain: false };
    }
    let remainingLandIds: number[] = [...new Set<number>((Array.isArray(landsToPlant) ? landsToPlant : [])
        .map((id: any) => toNum(id)).filter((id: number) => id > 0))];
    const plantedLands: number[] = [];
    let uncertain = false;
    const strategyKey = options.taskNeeds ? 'growth-task' : `${getPlantingStrategy()}:${overrideStrategy || ''}:${getPreferredSeed()}`;
    if (pacing.shopSeed?.strategy !== strategyKey) delete pacing.shopSeed;
    // 分次种植可能留下已购的一包种子。即使商品已售罄，也先核对背包后使用余量。
    if (pacing.shopSeed) {
        const seedId = pacing.shopSeed.seedId;
        const bag = await getBagSeeds();
        const count = Math.min(pacing.shopSeed.remaining, toNum(bag.find((seed: any) => toNum(seed.seedId) === seedId)?.count),
            options.taskNeeds ? options.taskNeeds.get(seedId) ?? 0 : Infinity);
        const layouts = selectNonOverlappingLayouts(buildPlantingLayouts(configuredMultiTargets(remainingLandIds, getPlantSizeBySeedId(seedId), landTypes), getPlantSizeBySeedId(seedId)), count);
        if (layouts.length > 0) {
            const result = await plantSeeds(seedId, layouts.map((layout: PlantingLayout) => layout.anchorLandId), {
                layouts, pacing, propagateErrors: options.propagateErrors,
            });
            plantedLands.push(...result.plantedLandIds);
            const consumed = new Set([...result.reservedLandIds, ...result.occupiedLandIds]);
            remainingLandIds = remainingLandIds.filter(id => !consumed.has(id));
            if (options.taskNeeds) options.taskNeeds.set(seedId, (options.taskNeeds.get(seedId) ?? 0) - result.planted);
            pacing.shopSeed.remaining = count - result.planted;
            if (result.uncertain || pacing.shopSeed.remaining <= 0) delete pacing.shopSeed;
            if (result.uncertain || remainingLandIds.length === 0) return { plantedLands, remainingLandIds, uncertain: result.uncertain };
            if (isSlicedPlanting(pacing) || pacing.deferred) {
                pacing.deferred = true;
                return { plantedLands, remainingLandIds, uncertain: false };
            }
        }
        delete pacing.shopSeed;
    }
    let candidates: any[] = [];
    try {
        candidates = await findBestSeed(overrideStrategy);
    } catch (e: any) {
        logWarn('商店', `查询失败: ${e.message}`);
        if (options.propagateErrors) throw e;
        return { plantedLands, remainingLandIds, uncertain: true };
    }
    if (candidates.length === 0) return { plantedLands, remainingLandIds, uncertain: false };

    for (const candidate of candidates) {
        if (remainingLandIds.length === 0 || uncertain || pacing.deferred) break;
        const taskLimit = options.taskNeeds ? options.taskNeeds.get(candidate.seedId) ?? 0 : Infinity;
        if (taskLimit <= 0) continue;
        const seedName = getPlantNameBySeedId(candidate.seedId);
        const plantCfg = getPlantBySeedId(candidate.seedId);
        const plantSize = getPlantSizeBySeedId(candidate.seedId);
        const growTime = plantCfg ? getPlantGrowTime(plantCfg.id) : 0;
        const growTimeStr = growTime > 0 ? ` 生长${formatGrowTime(growTime)}` : '';
        const allLayouts: PlantingLayout[] = buildPlantingLayouts(configuredMultiTargets(remainingLandIds, plantSize, landTypes), plantSize);
        let layouts: PlantingLayout[] = selectNonOverlappingLayouts(allLayouts, Math.min(allLayouts.length, taskLimit));
        if (layouts.length === 0) {
            log('种植', `${seedName} 无合法${plantSize}x${plantSize} 布局，继续下一候选`, {
                module: 'farm', event: '种植种子', result: 'skip_no_layout', seedId: candidate.seedId,
                plantSize, emptyCount: remainingLandIds.length
            });
            continue;
        }

        if (isSlicedPlanting(pacing)) layouts = layouts.slice(0, 1);

        const unitItemCount = Math.max(1, toNum(candidate.unitItemCount) || 1);
        const requiredSeedCount = layouts.length;
        const requiredPurchaseUnits = Math.ceil(requiredSeedCount / unitItemCount);
        const maxPurchaseUnits = Number(candidate.maxPurchaseCount);
        const affordablePurchaseUnits = Math.floor(Math.max(0, toNum(state && state.gold)) / candidate.price);
        const purchaseUnits = Math.min(
            requiredPurchaseUnits,
            Number.isFinite(maxPurchaseUnits) ? maxPurchaseUnits : requiredPurchaseUnits,
            affordablePurchaseUnits,
        );
        if (purchaseUnits <= 0) {
            logWarn('商店', `金币或限购额度不足，无法购买 ${seedName} 种子，继续下一候选`, {
                module: 'farm', event: '购买种子跳过', result: 'insufficient_gold_or_limit',
                seedId: candidate.seedId, price: candidate.price, current: toNum(state && state.gold)
            });
            continue;
        }
        let needCount = Math.min(requiredSeedCount, purchaseUnits * unitItemCount);
        layouts = layouts.slice(0, needCount);
        if (needCount < requiredSeedCount) {
            log('商店', plantSize > 1
                ? `金币或限购额度有限，只尝试种植${needCount} 组${plantSize}x${plantSize} 作物`
                : `金币或限购额度有限，只种 ${needCount} 块地`);
        }

        log('商店', `选择种子: ${seedName} (${candidate.seedId}) 价格=${candidate.price}金币${growTimeStr}`, {
            module: 'warehouse', event: '选择种子', seedId: candidate.seedId, price: candidate.price,
            count: needCount, purchaseUnits, unitItemCount
        });

        let actualSeedId = candidate.seedId;
        let receivedSeedCount = purchaseUnits * unitItemCount;
        try {
            const buyReply = await buyGoods(candidate.goodsId, purchaseUnits, candidate.price);
            if (buyReply.get_items && buyReply.get_items.length > 0) {
                const gotItem = buyReply.get_items[0];
                const gotId = toNum(gotItem && gotItem.id);
                const gotCount = toNum(gotItem && gotItem.count);
                if (gotId > 0) actualSeedId = gotId;
                if (gotCount > 0) receivedSeedCount = gotCount;
                if (gotCount > 0 && gotCount < needCount) {
                    needCount = gotCount;
                    layouts = layouts.slice(0, needCount);
                }
            }
            if (buyReply.cost_items) {
                for (const item of buyReply.cost_items) state.gold -= toNum(item.count);
            }
            log('购买', `已购买${getPlantNameBySeedId(actualSeedId)}种子 x${purchaseUnits * unitItemCount}, 花费 ${candidate.price * purchaseUnits} 金币`, {
                module: 'warehouse', event: '购买种子', result: 'ok', seedId: actualSeedId,
                count: purchaseUnits * unitItemCount, purchaseUnits, cost: candidate.price * purchaseUnits
            });
        } catch (e: any) {
            logWarn('购买', `${seedName} 购买结果不确定，停止后续购买: ${e.message}`, {
                module: 'warehouse', event: '购买种子', result: 'purchase_uncertain', seedId: candidate.seedId
            });
            if (options.propagateErrors) throw e;
            uncertain = true;
            break;
        }

        if (options.taskNeeds && actualSeedId !== candidate.seedId) {
            logWarn('种植', '任务种子购买回执与请求不一致，本轮停止补种', { module: 'farm', event: '任务优先种植', result: 'unexpected_seed' });
            uncertain = true;
            break;
        }
        const result = await plantSeeds(actualSeedId, layouts.map(layout => layout.anchorLandId), {
            maxPlantCount: needCount,
            layouts,
            propagateErrors: options.propagateErrors,
            pacing,
        });
        plantedLands.push(...result.plantedLandIds);
        if (options.taskNeeds) options.taskNeeds.set(actualSeedId, Math.max(0, taskLimit - result.planted));
        const consumed = new Set<number>([
            ...result.reservedLandIds,
            ...result.occupiedLandIds,
        ].map((id: any) => toNum(id)).filter((id: number) => id > 0));
        remainingLandIds = remainingLandIds.filter(id => !consumed.has(id));
        log('种植', plantSize > 1
            ? `已种植${result.planted} 组${plantSize}x${plantSize} 作物，占用${result.occupiedLandIds.length} 块地 (${result.occupiedLandIds.join(',')})`
            : `已在 ${result.planted} 块地种植 (${result.plantedLandIds.join(',')})`, {
            module: 'farm', event: '种植种子', result: result.uncertain ? 'uncertain' : 'ok',
            seedId: actualSeedId, count: result.planted, occupiedCount: result.occupiedLandIds.length
        });
        if (result.uncertain) {
            uncertain = true;
            logWarn('种植', `${seedName} 种植或占地状态不确定，停止后续购买`, {
                module: 'farm', event: '种植种子', result: 'plant_uncertain', seedId: actualSeedId
            });
        } else if (pacing.defer) {
            if (receivedSeedCount > result.planted) pacing.shopSeed = { seedId: actualSeedId, strategy: strategyKey, remaining: receivedSeedCount - result.planted };
            if (isSlicedPlanting(pacing) && result.planted > 0 && remainingLandIds.length > 0) pacing.deferred = true;
        }
    }

    return { plantedLands: [...new Set(plantedLands)], remainingLandIds, uncertain };
}

async function runFertilizerByConfig(plantedLands: any[] = [], options: { skipNormal?: boolean; reason?: string; propagateErrors?: boolean } = {}): Promise<{ normal: number; organic: number }> {
    const { fertilize, fertilizeOrganicLoop } = require('./api');
    const automation = getAutomation() || {};
    const fertilizerConfig = automation.fertilizer || 'none';
    if (isRipeningOnlyMode(fertilizerConfig)) return { normal: 0, organic: 0 };
    const { skipNormal = false } = options;
    if (skipNormal && fertilizerConfig === 'smart') {
        return { normal: 0, organic: await runRipeningFertilizer(automation, undefined, options.propagateErrors) };
    }
    const reason = String(options.reason || '').trim().toLowerCase() === 'multi_season' ? 'multi_season' : 'normal';
    const reasonLabel = reason === 'multi_season' ? '多季补肥' : '常规施肥';
    const eventName = reason === 'multi_season' ? '多季节施肥' : '常规施肥';
    const selectedLandTypes = normalizeFertilizerLandTypes(automation.fertilizer_land_types);
    const selectedLandTypeNames = formatFertilizerLandTypes(selectedLandTypes);
    const planted: number[] = [...new Set((Array.isArray(plantedLands) ? plantedLands : []).map((v: any) => toNum(v)).filter(Boolean))];

    if (selectedLandTypes.length === 0) {
        log('施肥', `${reasonLabel}：未勾选施肥范围，跳过本轮施肥`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            scope: 'none',
        });
        return { normal: 0, organic: 0 };
    }

    if (fertilizerConfig === 'none') {
        log('施肥', `${reasonLabel}：当前施肥策略为不施肥，跳过`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            type: 'none',
        });
        return { normal: 0, organic: 0 };
    }

    if (planted.length === 0 && fertilizerConfig !== 'organic' && fertilizerConfig !== 'both' && fertilizerConfig !== 'smart') {
        log('施肥', `${reasonLabel}：没有可施肥地块，跳过`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            count: 0,
        });
        return { normal: 0, organic: 0 };
    }
    let latestLands: any[] = [];
    const landTypeById = new Map<number, string>();
    try {
        const latest = await getAllLands();
        latestLands = Array.isArray(latest && latest.lands) ? latest.lands : [];
        for (const land of latestLands) {
            if (!land) continue;
            const landId = toNum(land.id);
            if (!landId) continue;
            landTypeById.set(landId, getLandTypeByLevel(land.level));
        }
    } catch (e: any) {
        logWarn('施肥', `${reasonLabel}：获取土地信息失败，按已知地块继续 ${e.message}`, {
            module: 'farm',
            event: eventName,
            result: 'error',
            reason,
        });
        if (options.propagateErrors) throw e;
    }

    const isAllLandTypesSelected: boolean = selectedLandTypes.length === ALL_FERTILIZER_LAND_TYPES.length;
    if (landTypeById.size === 0 && !isAllLandTypesSelected) {
        logWarn('施肥', `${reasonLabel}：无法确认土地类型，已跳过本轮施肥`, {
            module: 'farm',
            event: eventName,
            result: 'skip',
            reason,
            landTypes: selectedLandTypes,
        });
        return { normal: 0, organic: 0 };
    }

    let normalTargets: number[] = planted;
    if (landTypeById.size > 0) {
        normalTargets = filterLandIdsByTypes(planted, landTypeById, selectedLandTypes);
    }
    if (latestLands.length > 0 && normalTargets.length > 0) {
        const filtered = filterLandIdsForNormalFertilizer(normalTargets, latestLands);
        if (filtered.length !== normalTargets.length) {
            log('施肥', `${reasonLabel}：按普通肥剩余次数筛掉 ${normalTargets.length - filtered.length} 块（还可施 ${filtered.length} 块）`, {
                module: 'farm',
                event: eventName,
                result: 'skip',
                reason,
                type: 'normal',
                count: filtered.length,
                skipped: normalTargets.length - filtered.length,
            });
        }
        normalTargets = filtered;
    }

    let fertilizedNormal: number = 0;
    let fertilizedOrganic: number = 0;

    if (!skipNormal && (fertilizerConfig === 'normal' || fertilizerConfig === 'both' || fertilizerConfig === 'smart')) {
        if (normalTargets.length === 0) {
            log('施肥', `${reasonLabel}：普通化肥目标为空（传入 ${planted.length} 块，范围: ${selectedLandTypeNames.join('、')}），跳过普通施肥`, {
                module: 'farm',
                event: eventName,
                result: 'skip',
                reason,
                type: 'normal',
                count: 0,
                landTypes: selectedLandTypes,
            });
        } else {
        fertilizedNormal = await fertilize(normalTargets, NORMAL_FERTILIZER_ID, options.propagateErrors);
        if (fertilizedNormal > 0) {
            log('施肥', `${reasonLabel}：已为${fertilizedNormal}/${normalTargets.length} 块地施普通化肥（范围: ${selectedLandTypeNames.join('、')}）`, {
            module: 'farm',
            event: eventName,
            result: 'ok',
            reason,
            type: 'normal',
            count: fertilizedNormal,
            landTypes: selectedLandTypes,
        });
            recordOperation('fertilize', fertilizedNormal);
            } else {
                log('施肥', `${reasonLabel}：普通化肥施肥 0/${normalTargets.length} 块（可能化肥不足或地块不可施）`, {
                    module: 'farm',
                    event: eventName,
                    result: 'skip',
                    reason,
                    type: 'normal',
                    count: 0,
                    landTypes: selectedLandTypes,
                });
            }
        }
    }

    if (fertilizerConfig === 'organic' || fertilizerConfig === 'both') {
        let organicTargets: number[] = planted;

        if (latestLands.length > 0) {
            organicTargets = getOrganicFertilizerTargetsFromLands(latestLands);
        }
        if (reason === 'multi_season' && planted.length > 0) {
            const plantedSet = new Set(planted);
            organicTargets = organicTargets.filter(id => plantedSet.has(id));
        }
        if (landTypeById.size > 0) {
            organicTargets = filterLandIdsByTypes(organicTargets, landTypeById, selectedLandTypes);
            }

        fertilizedOrganic = await fertilizeOrganicLoop(organicTargets, options.propagateErrors);
        if (fertilizedOrganic > 0) {
            log('施肥', `${reasonLabel}：有机化肥循环施肥完成，共施 ${fertilizedOrganic} 次（范围: ${selectedLandTypeNames.join('、')}）`, {
                module: 'farm',
                event: eventName,
                result: 'ok',
                reason,
                type: 'organic',
                count: fertilizedOrganic,
                landTypes: selectedLandTypes,
            });
            recordOperation('fertilize', fertilizedOrganic);
        }
    }
    else if (fertilizerConfig === 'smart') {
        try {
            const snapshot = normalTargets.length === 0 && latestLands.length > 0 ? latestLands : undefined;
            fertilizedOrganic = await runRipeningFertilizer(automation, snapshot, options.propagateErrors);
        } catch (e: any) {
            logWarn('施肥', `临熟催熟失败: ${e.message}`);
            if (options.propagateErrors) throw e;
        }
    }

    return { normal: fertilizedNormal, organic: fertilizedOrganic };
}

async function fertilizeOwnLand(landIdInput: unknown, fertilizerTypeInput: unknown): Promise<any> {
    const landId = toNum(landIdInput);
    if (!landId || landId <= 0) {
        throw new Error('地块编号无效');
    }

    const fertilizerType = String(fertilizerTypeInput || '').trim().toLowerCase();
    if (fertilizerType !== 'normal' && fertilizerType !== 'organic') {
        throw new Error('化肥类型必须是 normal 或 organic');
    }

    const fertilizerId = fertilizerType === 'organic' ? ORGANIC_FERTILIZER_ID : NORMAL_FERTILIZER_ID;
    const typeName = fertilizerType === 'organic' ? '有机化肥' : '普通化肥';
    let reply: any;
    try {
        reply = await fertilizeOne(landId, fertilizerId);
    }
    catch (error: any) {
        if (error?.name === 'GatewayError'
            || typeof error?.errorMessage === 'string'
            || typeof error?.error_message === 'string'
            || /^(?:[\w-]+\.)+[\w-]+(?:\s+.*?)?\bcode=\d+(?:\s|$)/.test(String(error?.message || '').trim())) {
            throw error;
        }
        const message = String(error?.message || '').trim() || `${typeName}使用失败`;
        throw new Error(message);
    }
    const replyLands = Array.isArray(reply && reply.land) ? reply.land : [];
    const updatedRaw = replyLands.find((land: any) => toNum(land?.id) === landId) || replyLands[0] || null;
    const nowSec = getServerTimeSec();
    const landsMap = updatedRaw ? buildLandMap([updatedRaw]) : new Map();
    const updatedLand = updatedRaw
        ? buildLandDetail(updatedRaw, { friendMode: false, landsMap, nowSec })
        : null;
    const fertilizerRemainingSec = toNum(reply?.fertilizer?.count);

    recordOperation('fertilize', 1);
    log('施肥', `手动施肥：第 ${landId} 块地已施${typeName}`, {
        module: 'farm',
        event: '手动施肥',
        result: 'ok',
        type: fertilizerType,
        landId,
        remainingSec: fertilizerRemainingSec,
    });

    return {
        landId,
        fertilizerType,
        fertilizerRemainingSec,
        updatedLand,
    };
}

/**
 * 背包智能比较选种（纯函数）：
 * 1) 活动窗口内的活动种子永远最优先；
 * 2) 其余背包种子与当前金币买得起的最佳商店种子比较经验/时；低于商店则留在背包；
 * 3) 同经验时比较金币收益（背包按毛收益/时，商店按扣种子成本后的净收益/时）；
 * 4) 入选背包种子按 活动 > 经验/时 > 金币/时 排序。
 */
function selectBagSmartPlan(bagSeeds: any[], shopCandidates: any[], rankings: any[], activitySeedIds: any[], state: any): {
    bagSeedIds: number[];
    bagSeeds: any[];
    skipped: any[];
    bestShop: any | null;
    bestShopExpPerHour: number | null;
} {
    const metrics = new Map<number, { expPerHour: number; goldPerHour: number; profitPerHour: number }>();
    for (const row of (Array.isArray(rankings) ? rankings : [])) {
        const id = Number(row && row.seedId);
        if (!(id > 0) || metrics.has(id)) continue;
        metrics.set(id, {
            expPerHour: Number(row && row.expPerHour) || 0,
            goldPerHour: Number(row && row.goldPerHour) || 0,
            profitPerHour: Number(row && row.profitPerHour) || 0,
        });
    }
    const activity = new Set<number>((Array.isArray(activitySeedIds) ? activitySeedIds : []).map((x: any) => Number(x)).filter((x: number) => x > 0));
    const gold = Number(state && state.gold) || 0;
    const shopRanked = (Array.isArray(shopCandidates) ? shopCandidates : [])
        .filter((c: any) => c && Number(c.price) > 0 && gold >= Number(c.price))
        .map((c: any) => {
            const m = metrics.get(Number(c.seedId)) || { expPerHour: 0, goldPerHour: 0, profitPerHour: 0 };
            return { ...c, expPerHour: m.expPerHour, profitPerHour: m.profitPerHour };
        })
        .sort((a: any, b: any) => (b.expPerHour - a.expPerHour) || (b.profitPerHour - a.profitPerHour) || (Number(a.price) - Number(b.price)) || (Number(a.seedId) - Number(b.seedId)));
    const bestShop = shopRanked[0] || null;
    const bestShopExp = bestShop ? Number(bestShop.expPerHour) : null;
    const bagRanked: any[] = [];
    const skipped: any[] = [];
    for (const seed of (Array.isArray(bagSeeds) ? bagSeeds : [])) {
        if (!seed || Number(seed.count) <= 0) continue;
        const id = Number(seed.seedId);
        if (!(id > 0)) continue;
        const m = metrics.get(id) || { expPerHour: 0, goldPerHour: 0, profitPerHour: 0 };
        const isActivity = activity.has(id);
        const item = {
            seedId: id,
            name: String(seed.name || ''),
            count: Number(seed.count) || 0,
            requiredLevel: Number(seed.requiredLevel) || 0,
            plantSize: Math.max(1, Number(seed.plantSize) || 1),
            expPerHour: m.expPerHour,
            goldPerHour: m.goldPerHour,
            profitPerHour: m.profitPerHour,
            isActivity,
        };
        if (isActivity) { bagRanked.push(item); continue; }
        if (bestShop) {
            const expDiff = m.expPerHour - Number(bestShopExp);
            if (expDiff < -1e-9) {
                skipped.push({ ...item, reason: 'exp_below_shop_best', shopSeedId: Number(bestShop.seedId), shopExpPerHour: Number(bestShopExp) });
                continue;
            }
            if (Math.abs(expDiff) <= 1e-9 && m.goldPerHour < Number(bestShop.profitPerHour) - 1e-9) {
                skipped.push({ ...item, reason: 'gold_below_shop_best_on_equal_exp', shopSeedId: Number(bestShop.seedId), shopGoldPerHour: Number(bestShop.profitPerHour) });
                continue;
            }
        }
        bagRanked.push(item);
    }
    bagRanked.sort((a: any, b: any) => (Number(b.isActivity) - Number(a.isActivity)) || (b.expPerHour - a.expPerHour) || (b.goldPerHour - a.goldPerHour) || (a.seedId - b.seedId));
    return {
        bagSeedIds: bagRanked.map((x: any) => x.seedId),
        bagSeeds: bagRanked,
        skipped,
        bestShop: bestShop ? {
            seedId: Number(bestShop.seedId),
            goodsId: Number(bestShop.goodsId),
            price: Number(bestShop.price),
            expPerHour: Number(bestShop.expPerHour),
            profitPerHour: Number(bestShop.profitPerHour),
        } : null,
        bestShopExpPerHour: bestShopExp,
    };
}

async function plantFromBagSmart(landsToPlant: any[], landTypeById?: Map<number, string>, options: {
    propagateErrors?: boolean;
    allUnlockedLandIds?: number[];
    pacing?: PlantingPacing;
} = {}): Promise<{
    remainingLandIds: number[];
    fallbackAllowed: boolean;
    plantedLandIds: number[];
    totalPlanted: number;
    occupiedCount: number;
    deferredLandIds: number[];
}> {
    const bagSeeds = await getBagSeeds();
    const state = getUserState();
    let shopCandidates: any[] = [];
    try {
        shopCandidates = await findBestSeed('max_exp');
    } catch (e: any) {
        logWarn('种植', `背包智能比较：读取商店候选失败，本轮先按背包种子处理: ${e.message}`, {
            module: 'farm', event: '种植种子', result: 'bag_smart_shop_error', strategy: 'bag_smart',
        });
        shopCandidates = [];
    }
    const rankings = getPlantRankings('exp') || [];
    const activityIds = getActiveActivitySeedIds();
    const plan = selectBagSmartPlan(bagSeeds, shopCandidates, rankings, activityIds, state);
    const activityText = plan.bagSeeds.filter((s: any) => s.isActivity).map((s: any) => `${s.name}(${s.seedId})`).join('、') || '无';
    const bestShopText = plan.bestShop
        ? `${getPlantNameBySeedId(plan.bestShop.seedId)}(${plan.bestShop.seedId}) exp=${plan.bestShop.expPerHour}/h 净收益=${plan.bestShop.profitPerHour}/h 价格=${plan.bestShop.price}`
        : '无可买商店种子';
    const bagText = plan.bagSeeds.map((s: any) => `${s.name}(${s.seedId}) exp=${s.expPerHour}/h 金币=${s.goldPerHour}/h${s.isActivity ? ' [活动]' : ''}`).join('、') || '无';
    const skipText = plan.skipped.map((s: any) => `${s.name}(${s.seedId}) exp=${s.expPerHour}/h${s.reason === 'gold_below_shop_best_on_equal_exp' ? ` 金币=${s.goldPerHour}/h` : ''} < 商店${s.shopSeedId} exp=${s.shopExpPerHour}/h`).join('、') || '无';
    log('种植', `背包智能选种: 活动种子[${activityText}]；商店最佳[${bestShopText}]；背包入选[${bagText}]；留在背包[${skipText}]`, {
        module: 'farm', event: '种植种子', result: 'bag_smart_plan', strategy: 'bag_smart',
        activitySeedIds: activityIds, bestShop: plan.bestShop, bagSeedIds: plan.bagSeedIds,
    });
    if (plan.bagSeedIds.length === 0) {
        return { remainingLandIds: [...landsToPlant], fallbackAllowed: true, plantedLandIds: [], totalPlanted: 0, occupiedCount: 0, deferredLandIds: [] };
    }
    return await plantFromBagSeeds(landsToPlant, landTypeById, {
        ...options,
        priorityList: plan.bagSeedIds,
        allowedSeedIds: plan.bagSeedIds,
        strategyLabel: 'bag_smart',
    });
}

module.exports = {
    getRemainingPlantDelayMs,
    getPlantSizeBySeedId,
    plantSeeds,
    getPlantingStrategyLabel,
    sortBagSeedsForPlanting,
    resolveSeedLandTypes,
    plantFromBagSeeds,
    selectBagSmartPlan,
    plantFromBagSmart,
    findBestSeed,
    getAvailableSeeds,
    purchaseSeed,
    getLandsDetail,
    autoPlantEmptyLands,
    plantFromShop,
    runFertilizerByConfig,
    fertilizeOwnLand,
};
