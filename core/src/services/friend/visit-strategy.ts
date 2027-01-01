/**
 * 拜访好友策略 - 访问逻辑、好友分析、错误处理、安静时段
 */

const { CONFIG, PlantPhase } = require('../../config/config');
const { getPlantName, getPlantById } = require('../../config/gameConfig');
const {
    isAutomationOn,
    getFriendBlacklist,
    getStealBlacklist,
    getPlantBlacklist,
    getPlantBlacklistMode,
    getFriendsListCacheTtlSec,
    getBagSeedPriority,
} = require('../../models/store');
const { getUserState, networkEvents } = require('../../utils/network');
const { isGatewayYieldError } = require('../../utils/low-priority-gate');
const { toNum, getServerTimeSec, log, logWarn, sleep, randomDelay } = require('../../utils/utils');
const { parseTimeToMinutes, inFriendQuietHours, inFriendStealQuietHours, inFarmQuietHours } = require('../../utils/quiet-hours');

const {
    getCurrentPhase,
    buildLandMap,
    buildLandDetail,
    getPlantStatusFlags,
    isOccupiedSlaveLand,
} = require('../farm');
const { getCareerInfoOrNull } = require('../career');
const { recordOperation } = require('../stats');
const { sellAllFruits } = require('../warehouse');
const {
    getAllFriends,
    delFriend,
    enterFriendFarm,
    leaveFriendFarm,
    helpFarming,
    stealHarvest,
    canStealFromFriend,
    checkCanHelp,
    helpHarvest,
    helpPlant,
    putInsects,
    putWeeds,
    putInsectsDetailed,
    putWeedsDetailed,
} = require('./api');
const {
    extractReplyFriends,
    parseRpcErrorCode,
    isInvalidFriendAccessError,
    getInvalidKnownFriendGidSet,
    getEffectiveKnownQqFriendGids,
    hasDueFriendSummary,
    postToMaster,
    addKnownFriendGids,
    removeKnownFriendGid,
} = require('./gid-manager');
const { PROTECT_DOG_ID, getFriendDogState, getFriendDogId } = require('./pet-cache');
const { getItemById, getItemImageById } = require('../../config/gameConfig');

// 延迟引用 scheduler 模块，避免循环依赖
let _scheduler: any = null;
function schedulerRef(): any {
    if (!_scheduler) _scheduler = require('./scheduler');
    return _scheduler;
}

// 放虫/放草为逐块发送的写请求，限制单轮单好友次数并增加冷却，避免高频写触发服务端风控断流。
const MAX_BAD_OPERATIONS_PER_VISIT = 3;
const BAD_OPERATION_FRIEND_COOLDOWN_MS = 10 * 60_000;
const badOperationLastAt = new Map<string, number>();

// ============ 内部状态 ============
let friendsListCache: any[] | null = null;
let friendsListCacheTime = 0;
let friendsListPartial = false;
let friendsListGeneration = 0;
const friendLastSeenAt = new Map<number, number>();
networkEvents.on('disconnected', () => {
    badOperationLastAt.clear();
    clearFriendsListCache();
});
networkEvents.on('friendAdded', (payload: any) => {
    const currentAccountId = String(process.env.FARM_ACCOUNT_ID || '');
    const state = getUserState();
    const selfGid = toNum(state.gid);
    if (!payload || !Array.isArray(payload.friends) || payload.friends.length === 0) return;
    if (payload.accountId && currentAccountId && String(payload.accountId) !== currentAccountId) return;
    if (payload.selfGid && selfGid && toNum(payload.selfGid) !== selfGid) return;
    const blacklist = new Set<number>(getFriendBlacklist(currentAccountId).map((id: any) => toNum(id)));
    const incoming = payload.friends
        .filter((f: any) => f && toNum(f.gid) > 0 && toNum(f.gid) !== selfGid && !blacklist.has(toNum(f.gid)));
    if (incoming.length === 0) return;
    if (CONFIG.platform === 'qq') {
        addKnownFriendGids(incoming.map((f: any) => toNum(f.gid)), currentAccountId);
    }
    if (Array.isArray(friendsListCache)) {
        const merged = new Map<number, any>(friendsListCache.map((f: any) => [toNum(f.gid), f]));
        const now = Date.now();
        for (const f of incoming) {
            const gid = toNum(f.gid);
            if (!merged.has(gid)) {
                merged.set(gid, {
                    gid,
                    name: f.remark || f.name || `GID:${gid}`,
                    avatarUrl: String(f.avatar_url || '').trim(),
                    level: toNum(f.level),
                    gold: toNum(f.gold),
                    goldKnown: Object.hasOwn(f, 'gold'),
                    plant: null,
                    weather: null,
                });
                friendLastSeenAt.set(gid, now);
            }
        }
        friendsListCache = [...merged.values()].sort((a: any, b: any) => {
            const byName = String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
            return byName !== 0 ? byName : Number(a.gid || 0) - Number(b.gid || 0);
        });
    }
});

function isProtectDog(dogInfo: any): boolean {
    return toNum(dogInfo && (dogInfo.dog_id ?? dogInfo.dogId)) === PROTECT_DOG_ID;
}

function canBypassHelpExpLimitForProtectDog(enterReply: any): boolean {
    return !!isAutomationOn('friend_help_protect_dog_ignore_exp_limit')
        && isProtectDog(enterReply && (enterReply.brief_dog_info ?? enterReply.briefDogInfo));
}

interface FarmingOutcome {
    effect: 'confirmed' | 'noop' | 'uncertain';
    operationCount: number;
    landCount: number;
    landIds: number[];
    operationLimits: any[];
    dogSkillGiftCount: number;
    code?: number;
}

interface RecentHelpEntry {
    state: 'in_flight' | 'confirmed' | 'noop';
    snapshotKey: string;
    expiresAt: number;
}

const recentHelp = new Map<string, RecentHelpEntry>();
const HELP_IN_FLIGHT_TTL_MS = 15000;
const HELP_RESULT_TTL_MS = 30000;
const HELP_CACHE_MAX = 2048;

function getHelpKey(hostGid: number, landId: number): string {
    return `${hostGid}:${landId}`;
}

function pruneRecentHelp(now: number = Date.now()): void {
    for (const [key, entry] of recentHelp) {
        if (entry.expiresAt <= now) recentHelp.delete(key);
    }
    while (recentHelp.size > HELP_CACHE_MAX) {
        const oldestKey = recentHelp.keys().next().value;
        if (!oldestKey) break;
        recentHelp.delete(oldestKey);
    }
}

function getHelpSnapshotKey(lands: any[]): string {
    return (Array.isArray(lands) ? lands : []).map((land: any) => {
        const plant: any = land && land.plant;
        const phase: any = plant && Array.isArray(plant.phases) ? getCurrentPhase(plant.phases, false, '', toNum(plant && plant.id)) : null;
        const weeds: string = (plant && Array.isArray(plant.weed_owners) ? plant.weed_owners : []).map(toNum).join(',');
        const insects: string = (plant && Array.isArray(plant.insect_owners) ? plant.insect_owners : []).map(toNum).join(',');
        return [
            toNum(land && land.id),
            toNum(plant && plant.id),
            toNum(phase && phase.phase),
            toNum(plant && plant.dry_num),
            weeds,
            insects,
        ].join(':');
    }).join('|');
}

function filterRecentHelp(hostGid: number, landIds: number[], snapshotKey: string): number[] {
    const now = Date.now();
    pruneRecentHelp(now);
    return [...new Set<number>(landIds.map((id: any) => toNum(id)).filter((id: number) => id > 0))].filter((landId: number) => {
        const key = getHelpKey(hostGid, landId);
        const entry = recentHelp.get(key);
        if (!entry || entry.expiresAt <= now) return true;
        if (entry.snapshotKey !== snapshotKey) {
            recentHelp.delete(key);
            return true;
        }
        return false;
    });
}

function markRecentHelp(hostGid: number, landIds: number[], state: RecentHelpEntry['state'], ttlMs: number, snapshotKey: string): void {
    const expiresAt = Date.now() + ttlMs;
    for (const landId of landIds) recentHelp.set(getHelpKey(hostGid, landId), { state, snapshotKey, expiresAt });
    pruneRecentHelp();
}

function releaseRecentHelp(hostGid: number, landIds: number[]): void {
    for (const landId of landIds) recentHelp.delete(getHelpKey(hostGid, landId));
}

function getFriendsListCacheTtlMs(): number {
    const sec: number = Number(getFriendsListCacheTtlSec ? getFriendsListCacheTtlSec() : 0);
    if (!Number.isFinite(sec) || sec <= 0) return 60 * 1000;
    return Math.max(10 * 1000, sec * 1000);
}

// ============ 错误处理 ============

function addFriendToBlacklist(friendGid: any, friendName: string, reason: string = ''): boolean {
    const gid: number = toNum(friendGid);
    if (!gid) return false;
    const accountId: string = process.env.FARM_ACCOUNT_ID || '';
    const currentList: any = getFriendBlacklist(accountId);
    const current: number[] = Array.isArray(currentList) ? currentList : [];
    if (current.includes(gid)) return false;

    const sent: boolean = postToMaster({
        type: 'friend_blacklist_add',
        gid,
        friendName: friendName || `GID:${gid}`,
        reason: String(reason || ''),
    });
    if (!sent) return false;

    logWarn('好友', `检测到封禁好友，已自动加入黑名单: ${friendName || `GID:${gid}`}`, {
        module: 'friend',
        event: '加黑名单',
        result: 'auto_blocked',
        friendName: friendName || `GID:${gid}`,
        friendGid: gid,
        reason: String(reason || ''),
    });
    return true;
}

export function handleFriendAccessError(friendGid: any, friendName: string, error: any, entered = false): { handled: boolean; kind: string } {
    const gid: number = toNum(friendGid);
    const displayName: string = String(friendName || '').trim() || `GID:${gid}`;
    const reason: string = String((error && error.message) || error || '');
    if (!entered && parseRpcErrorCode(error) === 1002003) {
        addFriendToBlacklist(gid, displayName, reason);
        return { handled: true, kind: 'blacklist' };
    }
    if (isInvalidFriendAccessError(error, entered)) {
        removeKnownFriendGid(gid, displayName, reason);
        removeFriendFromFriendsListCache(gid);
        return { handled: true, kind: 'invalid_removed' };
    }
    return { handled: false, kind: 'error' };
}

// ============ 安静时段（统一由 utils/quiet-hours 维护，保留原导出兼容） ============

export { inFarmQuietHours, inFriendQuietHours, inFriendStealQuietHours, parseTimeToMinutes };

// ============ 好友土地分析 ============

interface AnalyzeResult {
    stealable: number[];
    stealableInfo: any[];
    needWater: number[];
    needWeed: number[];
    needBug: number[];
    canPutWeed: number[];
    canPutBug: number[];
}

interface AnalyzeOptions {
    plantBlacklist?: number[] | null;
    plantBlacklistMode?: 'blacklist' | 'whitelist';
}

export function analyzeFriendLands(lands: any[], myGid: number, friendName: string = '', options: AnalyzeOptions = {}): AnalyzeResult {
    const { plantBlacklist = null, plantBlacklistMode = 'blacklist' } = options;
    const result: AnalyzeResult = {
        stealable: [],   // 可偷
        stealableInfo: [],  // 可偷植物信息 { landId, plantId, name }
        needWater: [],   // 需要浇水
        needWeed: [],    // 需要除草
        needBug: [],     // 需要除虫
        canPutWeed: [],  // 可以放草
        canPutBug: [],   // 可以放虫
    };
    const landsMap: any = buildLandMap(lands);

    for (const land of lands) {
        const id: number = toNum(land.id);
        if (isOccupiedSlaveLand(land, landsMap)) {
            continue;
        }
        const plant: any = land.plant;

        if (!plant || !plant.phases || plant.phases.length === 0) {
            continue;
        }

        const currentPhase: any = getCurrentPhase(plant.phases, false, `[${friendName}]土地#${id}`, toNum(plant.id));
        if (!currentPhase) {
            continue;
        }
        const phaseVal: number = currentPhase.phase;

        if (phaseVal === PlantPhase.MATURE) {
            if (plant.stealable) {
                const plantId: number = toNum(plant.id);
                const plantName: string = getPlantName(plantId) || plant.name || '未知';

                // 获取种子ID用于黑名单检查（前端黑名单使用seedId）
                const plantCfg: any = getPlantById(plantId);
                const seedId: number = plantCfg ? toNum(plantCfg.seed_id) : 0;

                // 偷菜作物名单过滤（黑名单模式：命中跳过；白名单模式：未命中跳过）
                if (plantBlacklistMode === 'whitelist') {
                    if (!plantBlacklist || seedId <= 0 || !plantBlacklist.includes(seedId)) {
                        continue;
                    }
                } else if (plantBlacklist && seedId > 0 && plantBlacklist.includes(seedId)) {
                    continue;
                }
                result.stealable.push(id);
                result.stealableInfo.push({ landId: id, plantId, name: plantName });
            }
            continue;
        }

        if (phaseVal === PlantPhase.DEAD) continue;

        // 帮助操作
        const statusFlags = getPlantStatusFlags(plant, currentPhase);
        if (statusFlags.needWater) result.needWater.push(id);
        if (statusFlags.needWeed) result.needWeed.push(id);
        if (statusFlags.needBug) result.needBug.push(id);

        // 捣乱操作: 检查是否可以放草/放虫
        // 条件: 植物未成熟 + 没有草/虫且我没放过 + 每块地最多2个草/虫
        if (phaseVal !== PlantPhase.MATURE) {
            const weedOwners: number[] = plant.weed_owners || [];
            const insectOwners: number[] = plant.insect_owners || [];
            const iAlreadyPutWeed: boolean = weedOwners.some((gid: number) => toNum(gid) === myGid);
            const iAlreadyPutBug: boolean = insectOwners.some((gid: number) => toNum(gid) === myGid);

            // 每块地最多2个草/虫，且我没放过
            if (weedOwners.length < 2 && !iAlreadyPutWeed) {
                result.canPutWeed.push(id);
            }
            if (insectOwners.length < 2 && !iAlreadyPutBug) {
                result.canPutBug.push(id);
            }
        }
    }
    return result;
}

// ============ 好友列表与土地详情 ============

export type FriendPetState = 'protect' | 'other' | 'none' | 'unknown';

/**
 * 好友上场宠物的展示信息，数据全部来自按天缓存（进好友农场时顺手写入 + 每日同步补齐），
 * 为了展示不会额外发任何 RPC；当天还没确认过的好友是 unknown，交由每日同步补齐。
 */
export function buildFriendPetView(friendGid: any): { petState: FriendPetState; pet: any } {
    if (getFriendDogState(friendGid) === 'unknown') return { petState: 'unknown', pet: null };
    const dogId: number = getFriendDogId(friendGid);
    // 当天确认过但没有上场狗，同样是有效结论
    if (dogId <= 0) return { petState: 'none', pet: null };
    const metadata: any = getItemById(dogId);
    return {
        petState: dogId === PROTECT_DOG_ID ? 'protect' : 'other',
        pet: {
            id: String(dogId),
            name: String(metadata?.name || `宠物 ${dogId}`),
            image: getItemImageById(dogId) || '',
        },
    };
}

let _closeFriendService: any = null;
function closeFriendRef(): any {
    if (!_closeFriendService) _closeFriendService = require('../close-friend');
    return _closeFriendService;
}

// 宠物结论随时会被 Enter 回包刷新，所以不写进好友列表缓存，只在返回前附加
function withFriendPetView(list: any[]): any[] {
    return (Array.isArray(list) ? list : []).map((friend: any) => ({ ...friend, ...buildFriendPetView(friend.gid) }));
}

function withCloseFriendView(list: any[]): any[] {
    const map: Map<number, any> = closeFriendRef().getCachedCloseFriendMap();
    return (Array.isArray(list) ? list : []).map((friend: any) => {
        const info: any = map.get(toNum(friend && friend.gid));
        if (!info) {
            return {
                ...friend,
                closeFriend: null,
                closeFriendLevel: 0,
                closeFriendType: 0,
                closeFriendTypeName: '',
                closeFriendRemark: '',
                closeFriendPrivilegeSetting: null,
                closeFriendCanHelpHarvest: false,
                closeFriendCanHelpPlant: false,
            };
        }
        return {
            ...friend,
            closeFriend: {
                relationType: toNum(info.relationType),
                relationTypeName: String(info.relationTypeName || ''),
                relationLevel: toNum(info.relationLevel),
                remark: String(info.remark || ''),
                privilegeSetting: info.privilegeSetting || null,
            },
            closeFriendLevel: toNum(info.relationLevel),
            closeFriendType: toNum(info.relationType),
            closeFriendTypeName: String(info.relationTypeName || ''),
            closeFriendRemark: String(info.remark || ''),
            closeFriendPrivilegeSetting: info.privilegeSetting || null,
            closeFriendCanHelpHarvest: !!info.canHelpHarvest,
            closeFriendCanHelpPlant: !!info.canHelpPlant,
        };
    });
}

/**
 * 获取好友列表 (供面板)
 */
export function cacheFriendsListFromReply(reply: any): any[] {
    const selfGid: number = getUserState().gid;
    const invalid = getInvalidKnownFriendGidSet();
    const result: any[] = extractReplyFriends(reply)
        .filter((f: any) => {
            const gid = toNum(f.gid);
            return gid > 0 && gid !== selfGid && !invalid.has(gid);
        })
        .map((f: any) => ({
            gid: toNum(f.gid),
            name: f.remark || f.name || `GID:${toNum(f.gid)}`,
            avatarUrl: String(f.avatar_url || '').trim(),
            level: toNum(f.level),
            gold: toNum(f.gold),
            goldKnown: Object.hasOwn(f, 'gold'),
            plant: f.plant ? {
                stealNum: toNum(f.plant.steal_plant_num),
                dryNum: toNum(f.plant.dry_num),
                weedNum: toNum(f.plant.weed_num),
                insectNum: toNum(f.plant.insect_num),
            } : null,
            weather: f.weather ? {
                type: toNum(f.weather.weather_type),
                status: toNum(f.weather.status),
                beginTime: toNum(f.weather.begin_time),
                endTime: toNum(f.weather.end_time),
                source: toNum(f.weather.source),
                field8: toNum(f.weather.field_8),
                friendMarker: toNum(f.weather.field_9),
            } : null,
        }))
        .sort((a: any, b: any) => {
            // 固定顺序：先按名称，再按 GID，避免刷新时顺序抖动
            const an: string = String(a.name || '');
            const bn: string = String(b.name || '');
            const byName: number = an.localeCompare(bn, 'zh-CN');
            if (byName !== 0) return byName;
            return Number(a.gid || 0) - Number(b.gid || 0);
        });

    // 部分回包保留已确认的详情；实时巡查仍单独按摘要时效更新状态。
    if (reply?.partial) {
        const known = new Set<number>(getEffectiveKnownQqFriendGids());
        const merged = new Map((friendsListCache || []).filter(friend => known.has(friend.gid)).map(friend => [friend.gid, friend]));
        for (const friend of result) merged.set(friend.gid, friend);
        friendsListCache = [...merged.values()];
    } else {
        friendsListCache = result;
        friendLastSeenAt.clear();
    }
    friendsListCacheTime = Date.now();
    for (const friend of result) friendLastSeenAt.set(friend.gid, friendsListCacheTime);
    friendsListPartial = !!reply?.partial;
    return friendsListCache;
}

export async function getFriendsList(forceSync: boolean = false, priority: 'low' | 'normal' = 'normal', propagateErrors: boolean = false): Promise<any[]> {
    const generation = friendsListGeneration;
    try {
        try {
            await closeFriendRef().ensureCloseFriendViewMap(forceSync);
        } catch { /* 密友读取失败不影响好友列表 */ }
        // 检查缓存
        const now: number = Date.now();
        if (!forceSync && friendsListCache && (now - friendsListCacheTime) < getFriendsListCacheTtlMs() && !hasDueFriendSummary()) {
            return withCloseFriendView(withFriendPetView(friendsListCache));
        }

        log('好友', '开始获取好友列表', {
            module: 'friend',
            event: '获取好友列表',
        });
        const reply: any = await getAllFriends(forceSync, priority);
        if (generation !== friendsListGeneration) return getFriendsListCacheOnly();
        const result: any[] = cacheFriendsListFromReply(reply);

        log('好友', `获取好友列表成功，共 ${result.length} 位好友`, {
            module: 'friend',
            event: '获取好友列表',
            result: 'ok',
            count: result.length,
        });
        return withCloseFriendView(withFriendPetView(result));
    } catch (e: any) {
        log('好友', `获取好友列表失败: ${e.message}`, {
            module: 'friend',
            event: '获取好友列表',
            result: 'error',
            error: e.message,
        });
        if (propagateErrors) throw e;
        return getFriendsListCacheOnly();
    }
}

export function getFriendsListCacheOnly(): any[] {
    if (!Array.isArray(friendsListCache)) return [];
    return withCloseFriendView(withFriendPetView(friendsListCache));
}

export function isFriendsListPartial(): boolean { return friendsListPartial; }

export function getFreshConfirmedFriends(): { friends: any[]; partial: boolean } | null {
    const cutoff = Date.now() - getFriendsListCacheTtlMs();
    if (!friendsListCache || friendsListCacheTime <= cutoff || hasDueFriendSummary()) return null;
    const friends = friendsListPartial
        ? friendsListCache.filter(friend => (friendLastSeenAt.get(friend.gid) ?? 0) > cutoff)
        : friendsListCache;
    return { friends, partial: friendsListPartial };
}

/**
 * 获取指定好友的农田详情 (进入-获取-离开)
 */
export async function getFriendLandsDetail(friendGid: number, propagateErrors: boolean = false): Promise<any> {
    let entered = false;
    try {
        const enterReply: any = await enterFriendFarm(friendGid);
        entered = true;
        const lands: any[] = enterReply.lands || [];
        const state: any = getUserState();
        const plantBlacklist: number[] = getPlantBlacklist(state.accountId);
        const plantBlacklistMode = getPlantBlacklistMode ? getPlantBlacklistMode(state.accountId) : 'blacklist';
        const analyzed: AnalyzeResult = analyzeFriendLands(lands, state.gid, '', { plantBlacklist, plantBlacklistMode });

        const nowSec: number = getServerTimeSec();
        const landsMap: any = buildLandMap(lands);
        const landsList: any[] = lands.map((land: any) => buildLandDetail(land, {
            friendMode: true,
            landsMap,
            nowSec,
        }));

        return {
            lands: landsList,
            summary: analyzed,
            career: await getCareerInfoOrNull(friendGid, propagateErrors),
        };
    } catch (error) {
        if (!entered) handleFriendAccessError(friendGid, `GID:${friendGid}`, error);
        throw error;
    } finally {
        if (entered) await leaveFriendFarm(friendGid);
    }
}

// ============ 批量操作与面板操作 ============

export async function runBatchWithFallback(
    ids: number[],
    batchFn: (ids: number[]) => Promise<any>,
    singleFn: (ids: number[]) => Promise<any>,
    propagateErrors: boolean = false,
): Promise<number> {
    const target: number[] = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (target.length === 0) return 0;
    try {
        await batchFn(target);
        return target.length;
    } catch (error) {
        if (propagateErrors || isInvalidFriendAccessError(error, true)) throw error;
        let ok: number = 0;
        for (const landId of target) {
            try {
                await singleFn([landId]);
                ok++;
            } catch (error) {
                if (propagateErrors || isInvalidFriendAccessError(error, true)) throw error;
                /* ignore */
            }
            await sleep(100);
        }
        return ok;
    }
}

function emptyFarmingOutcome(effect: FarmingOutcome['effect'] = 'noop'): FarmingOutcome {
    return { effect, operationCount: 0, landCount: 0, landIds: [], operationLimits: [], dogSkillGiftCount: 0 };
}

function mergeFarmingOutcomes(outcomes: FarmingOutcome[]): FarmingOutcome {
    const confirmed = outcomes.filter((outcome: FarmingOutcome) => outcome.effect === 'confirmed');
    const landIds = [...new Set(confirmed.flatMap((outcome: FarmingOutcome) => outcome.landIds || []))];
    const operationLimits = confirmed.flatMap((outcome: FarmingOutcome) => outcome.operationLimits || []);
    return {
        effect: confirmed.length > 0 ? 'confirmed' : (outcomes.some((outcome: FarmingOutcome) => outcome.effect === 'uncertain') ? 'uncertain' : 'noop'),
        operationCount: confirmed.reduce((sum: number, outcome: FarmingOutcome) => sum + (Number(outcome.operationCount) || 0), 0),
        landCount: landIds.length,
        landIds,
        operationLimits,
        dogSkillGiftCount: outcomes.reduce((sum: number, outcome: FarmingOutcome) => sum + (Number(outcome.dogSkillGiftCount) || 0), 0),
    };
}

async function runFarmingWithFallback(
    hostGid: number,
    ids: number[],
    stopWhenExpLimit: boolean = false,
    snapshotKey: string = '',
    propagateErrors: boolean = false,
): Promise<FarmingOutcome> {
    const target: number[] = filterRecentHelp(hostGid, Array.isArray(ids) ? ids : [], snapshotKey);
    if (target.length === 0) return emptyFarmingOutcome();
    markRecentHelp(hostGid, target, 'in_flight', HELP_IN_FLIGHT_TTL_MS, snapshotKey);
    try {
        const batch: FarmingOutcome = await helpFarming(hostGid, target, stopWhenExpLimit);
        if (batch.effect === 'noop') {
            markRecentHelp(hostGid, target, 'noop', HELP_RESULT_TTL_MS, snapshotKey);
            return batch;
        }
        if (batch.effect === 'confirmed') {
            markRecentHelp(hostGid, batch.landIds, 'confirmed', HELP_RESULT_TTL_MS, snapshotKey);
        }
        const unconfirmed = target.filter((landId: number) => !batch.landIds.includes(landId));
        releaseRecentHelp(hostGid, unconfirmed);
        return batch;
    } catch (error) {
        releaseRecentHelp(hostGid, target);
        if (propagateErrors || isInvalidFriendAccessError(error, true)) throw error;
        const outcomes: FarmingOutcome[] = [];
        for (const landId of target) {
            markRecentHelp(hostGid, [landId], 'in_flight', HELP_IN_FLIGHT_TTL_MS, snapshotKey);
            try {
                const outcome: FarmingOutcome = await helpFarming(hostGid, [landId], stopWhenExpLimit);
                outcomes.push(outcome);
                if (outcome.effect === 'noop') markRecentHelp(hostGid, [landId], 'noop', HELP_RESULT_TTL_MS, snapshotKey);
                else if (outcome.effect === 'confirmed') markRecentHelp(hostGid, outcome.landIds, 'confirmed', HELP_RESULT_TTL_MS, snapshotKey);
                else releaseRecentHelp(hostGid, [landId]);
            } catch (error) {
                releaseRecentHelp(hostGid, [landId]);
                if (propagateErrors || isInvalidFriendAccessError(error, true)) throw error;
            }
            await sleep(100);
        }
        return mergeFarmingOutcomes(outcomes);
    }
}

/**
 * 面板手动好友操作（单个好友）
 * opType: 'steal' | 'water' | 'weed' | 'bug' | 'bad'
 */
export async function doFriendOperation(friendGid: any, opType: string, propagateErrors: boolean = false): Promise<any> {
    const gid: number = toNum(friendGid);
    if (!gid) return { ok: false, message: '无效好友ID', opType };
    if (opType === 'steal' && !canStealFromFriend(gid)) {
        return { ok: false, opType, count: 0, reason: 'FRIEND_STEAL_BLOCKED', message: '该好友已禁止偷取或处于偷取静默时段' };
    }
    if (opType === 'bad' && schedulerRef().isBadOperationLimitReached()) {
        return {
            ok: true,
            opType,
            count: 0,
            bugCount: 0,
            weedCount: 0,
            message: '今日放虫/放草次数已达上限',
        };
    }

    let enterReply: any;
    try {
        enterReply = await enterFriendFarm(gid);
    } catch (e: any) {
        const handled: { handled: boolean; kind: string } = handleFriendAccessError(gid, `GID:${gid}`, e);
        if (handled.handled && handled.kind === 'blacklist') {
            return { ok: true, opType, count: 0, message: '好友已自动加入黑名单' };
        }
        if (handled.handled && handled.kind === 'invalid_removed') {
            return { ok: false, opType, count: 0, reason: handled.kind, message: '好友关系已失效，已从扫描名单移除' };
        }
        if (propagateErrors) throw e;
        return { ok: false, message: `进入好友农场失败: ${e.message}`, opType };
    }

    try {
        const lands: any[] = enterReply.lands || [];
        const state: any = getUserState();
        const plantBlacklist: number[] = getPlantBlacklist(state.accountId);
        const plantBlacklistMode = getPlantBlacklistMode ? getPlantBlacklistMode(state.accountId) : 'blacklist';
        const status: AnalyzeResult = analyzeFriendLands(lands, state.gid, '', { plantBlacklist, plantBlacklistMode });
        let count: number = 0;

        if (opType === 'steal') {
            if (!status.stealable.length) return { ok: true, opType, count: 0, message: '没有可偷取土地' };
            const target: number[] = status.stealable;
            count = await runBatchWithFallback(target, (ids: number[]) => stealHarvest(gid, ids), (ids: number[]) => stealHarvest(gid, ids), propagateErrors);
            if (count > 0) {
                recordOperation('steal', count);
                // 手动偷取成功后立即尝试出售一次果实
                try {
                    await sellAllFruits();
                } catch (e: any) {
                    logWarn('仓库', `手动偷取后自动出售失败: ${e.message}`, {
                        module: 'warehouse',
                        event: '偷菜后出售',
                        result: 'error',
                        mode: 'manual',
                    });
                }
            }
            return { ok: true, opType, count, message: `偷取完成 ${count} 块` };
        }

        if (opType === 'farming' || opType === 'water' || opType === 'weed' || opType === 'bug') {
            const landIds: number[] = opType === 'farming'
                ? [...new Set([...status.needWeed, ...status.needBug, ...status.needWater])]
                : opType === 'water' ? status.needWater
                : opType === 'weed' ? status.needWeed
                : status.needBug;
            if (!landIds.length) return { ok: true, opType, count: 0, message: '没有需要照顾的土地' };
            const outcome: FarmingOutcome = await runFarmingWithFallback(gid, landIds, false, getHelpSnapshotKey(lands), propagateErrors);
            count = outcome.landCount;
            if (outcome.operationCount > 0) recordOperation('helpFarming', outcome.operationCount);
            return {
                ok: true,
                opType,
                count,
                landCount: outcome.landCount,
                operationCount: outcome.operationCount,
                dogSkillGiftCount: outcome.dogSkillGiftCount,
                message: `一键务农完成 ${outcome.landCount} 块 / ${outcome.operationCount} 项操作${outcome.dogSkillGiftCount > 0 ? `，自动获得同气连枝礼包 x${outcome.dogSkillGiftCount}` : ''}`,
            };
        }

        if (opType === 'bad') {
            let bugCount: number = 0;
            let weedCount: number = 0;
            if (!status.canPutBug.length && !status.canPutWeed.length) {
                return { ok: true, opType, count: 0, bugCount: 0, weedCount: 0, message: '没有可捣乱土地' };
            }

            // 手动捣乱不依赖预检查，逐块执行（与 terminal-farm-main 保持一致）
            let failDetails: string[] = [];
            if (status.canPutWeed.length) {
                const weedRet: { ok: number; failed: any[]; limitReached?: boolean } = await putWeedsDetailed(gid, status.canPutWeed, propagateErrors);
                weedCount = weedRet.ok;
                failDetails = failDetails.concat((weedRet.failed || []).map((f: any) => `放草#${f.landId}:${f.reason}`));
                if (weedCount > 0) recordOperation('weed', weedCount);
            }
            if (!schedulerRef().isBadOperationLimitReached() && status.canPutBug.length) {
                const bugRet: { ok: number; failed: any[]; limitReached?: boolean } = await putInsectsDetailed(gid, status.canPutBug, propagateErrors);
                bugCount = bugRet.ok;
                failDetails = failDetails.concat((bugRet.failed || []).map((f: any) => `放虫#${f.landId}:${f.reason}`));
                if (bugCount > 0) recordOperation('bug', bugCount);
            }
            count = bugCount + weedCount;
            if (schedulerRef().isBadOperationLimitReached()) {
                return {
                    ok: true,
                    opType,
                    count,
                    bugCount,
                    weedCount,
                    message: '今日放虫/放草次数已达上限',
                };
            }
            if (count <= 0) {
                const reasonPreview: string = failDetails.slice(0, 2).join(' | ');
                return {
                    ok: true,
                    opType,
                    count: 0,
                    bugCount,
                    weedCount,
                    message: reasonPreview ? `捣乱失败: ${reasonPreview}` : '捣乱失败或今日次数已用完'
                };
            }
            return { ok: true, opType, count, bugCount, weedCount, message: `捣乱完成 虫${bugCount}/草${weedCount}` };
        }

        if (opType === 'helpHarvest' || opType === 'helpPlant') {
            let canHelp: { canHelpPlant: boolean; canHelpHarvest: boolean };
            try {
                canHelp = await checkCanHelp(gid);
            } catch (e: any) {
                if (propagateErrors || isInvalidFriendAccessError(e)) throw e;
                return { ok: false, opType, count: 0, message: `查询帮收/帮种资格失败: ${e.message}` };
            }
            if (opType === 'helpHarvest') {
                if (!canHelp.canHelpHarvest) {
                    return { ok: true, opType, count: 0, message: '密友等级未达到4级，或对方已关闭帮收权限' };
                }
                const target: number[] = collectHelpHarvestLandIds(lands);
                if (target.length === 0) return { ok: true, opType, count: 0, message: '没有可帮收的成熟作物' };
                try {
                    await helpHarvest(gid, target);
                    count = target.length;
                } catch (e: any) {
                    if (propagateErrors || isInvalidFriendAccessError(e)) throw e;
                    for (const landId of target) {
                        try {
                            await helpHarvest(gid, [landId]);
                            count++;
                        } catch (singleErr: any) {
                            if (propagateErrors || isInvalidFriendAccessError(singleErr)) throw singleErr;
                        }
                        await sleep(100);
                    }
                }
                return { ok: true, opType, count, message: `帮收完成 ${count} 块` };
            }
            if (!canHelp.canHelpPlant) {
                return { ok: true, opType, count: 0, message: '密友等级未达到4级，或对方已关闭帮种权限' };
            }
            const emptyIds: number[] = collectHelpPlantLandIds(lands);
            if (emptyIds.length === 0) return { ok: true, opType, count: 0, message: '没有可帮种空地' };
            const plantPlans: Array<{ seedId: number; landIds: number[] }> = await buildHelpPlantLayouts(emptyIds);
            if (plantPlans.length === 0) return { ok: true, opType, count: 0, message: '背包没有可用种子' };
            for (const plan of plantPlans) {
                await helpPlant(gid, plan.seedId, plan.landIds);
                count += plan.landIds.length;
                if (count < MAX_CLOSE_HELP_PLANT_LAYOUTS) await randomDelay(220, 380);
            }
            return { ok: true, opType, count, message: `帮种完成 ${count} 块` };
        }

        return { ok: false, opType, count: 0, message: '未知操作类型' };
    } catch (e: any) {
        const handled = handleFriendAccessError(gid, `GID:${gid}`, e, true);
        if (handled.handled) return { ok: false, opType, count: 0, reason: handled.kind, message: '好友关系已失效，已从扫描名单移除' };
        if (propagateErrors) throw e;
        return { ok: false, opType, count: 0, message: e.message || '操作失败' };
    } finally {
        try { await leaveFriendFarm(gid); } catch { /* ignore */ }
    }
}

// ============ 密友 4 级帮收 / 帮种 ============

const MAX_CLOSE_HELP_PLANT_LAYOUTS = 12;

function collectHelpHarvestLandIds(lands: any[]): number[] {
    const landMap: any = buildLandMap(lands);
    const ids: number[] = [];
    for (const land of Array.isArray(lands) ? lands : []) {
        const id: number = toNum(land && land.id);
        if (id <= 0 || !land.unlocked || isOccupiedSlaveLand(land, landMap)) continue;
        const plant: any = land.plant;
        if (!plant || !Array.isArray(plant.phases) || plant.phases.length === 0) continue;
        const phase: any = getCurrentPhase(plant.phases, false, '', toNum(plant.id));
        if (!phase || toNum(phase.phase) !== toNum(PlantPhase.MATURE)) continue;
        ids.push(id);
    }
    return [...new Set<number>(ids)];
}

function collectHelpPlantLandIds(lands: any[]): number[] {
    const landMap: any = buildLandMap(lands);
    const ids: number[] = [];
    for (const land of Array.isArray(lands) ? lands : []) {
        const id: number = toNum(land && land.id);
        if (id <= 0 || !land.unlocked || land.is_shared || isOccupiedSlaveLand(land, landMap)) continue;
        if (land.plant && toNum(land.plant.id) > 0) continue;
        ids.push(id);
    }
    return [...new Set<number>(ids)].sort((a, b) => a - b);
}

async function buildHelpPlantLayouts(emptyLandIds: number[]): Promise<Array<{ seedId: number; landIds: number[] }>> {
    if (!Array.isArray(emptyLandIds) || emptyLandIds.length === 0) return [];
    try {
        const { getBagSeeds } = require('../warehouse');
        const { sortBagSeedsForPlanting } = require('../farm/planting');
        const { buildPlantingLayouts, selectNonOverlappingLayouts } = require('../farm/land-analysis');
        const bagSeeds: any[] = await getBagSeeds();
        const sortedSeeds: any[] = sortBagSeedsForPlanting(
            (Array.isArray(bagSeeds) ? bagSeeds : []).filter((seed: any) => toNum(seed && seed.count) > 0),
            getBagSeedPriority ? getBagSeedPriority() : [],
        );
        const remaining: number[] = [...new Set<number>(emptyLandIds)];
        const plans: Array<{ seedId: number; landIds: number[] }> = [];
        for (const seed of sortedSeeds) {
            if (remaining.length === 0 || plans.length >= MAX_CLOSE_HELP_PLANT_LAYOUTS) break;
            const seedId: number = toNum(seed && seed.seedId);
            const count: number = toNum(seed && seed.count);
            if (seedId <= 0 || count <= 0) continue;
            const plantSize: number = Math.max(1, toNum(seed && seed.plantSize) || 1);
            const layouts: any[] = selectNonOverlappingLayouts(
                buildPlantingLayouts(remaining, plantSize),
                Math.min(count, MAX_CLOSE_HELP_PLANT_LAYOUTS - plans.length),
            );
            for (const layout of layouts) {
                const landIds: number[] = (layout.landIds || []).map((id: any) => toNum(id)).filter((id: number) => id > 0);
                if (landIds.length === 0) continue;
                plans.push({ seedId, landIds });
                const used: Set<number> = new Set(landIds);
                for (let index = remaining.length - 1; index >= 0; index--) {
                    if (used.has(remaining[index])) remaining.splice(index, 1);
                }
            }
        }
        return plans;
    } catch (e: any) {
        logWarn('密友', `读取背包种子准备帮种失败: ${e && e.message ? e.message : e}`, {
            module: 'close-friend', event: '帮种读取种子', result: 'error',
        });
        return [];
    }
}

// ============ 拜访好友 ============

interface VisitResult {
    acted: boolean;
    entered: boolean;
    status?: 'helped' | 'skipped_exp_limit' | 'protect_dog_bypass' | 'no_action' | 'enter_failed';
    protectDogBypass?: boolean;
    stealSkippedByFilter?: boolean;
    badNoTarget?: boolean;
}

/** 单次访问要做哪几件事；默认全做，保持老调用方的行为不变。 */
export interface VisitFriendOptions {
    allowSteal?: boolean;
    allowHelp?: boolean;
    allowBad?: boolean;
    ignoreExpLimit?: boolean;
    allowCloseHelpHarvest?: boolean;
    allowCloseHelpPlant?: boolean;
}

/**
 * 进一次好友农场，把 帮助（除草/除虫/浇水）+ 偷菜 + 捣乱（放草/放虫）一次做完。
 * 三件事都不需要做时连 Enter 都不发——省下的就是以前那一屏 Enter/Leave 超时日志。
 */
export async function visitFriend(
    friend: any,
    totalActions: any,
    myGid: number,
    accountId: string,
    options: VisitFriendOptions = {},
): Promise<VisitResult> {
    const { gid, name } = friend;
    const allowSteal: boolean = options.allowSteal !== false;
    const allowBad: boolean = options.allowBad !== false;
    const ignoreExpLimit: boolean = !!options.ignoreExpLimit;

    const { isTargetGidProtectedForAccount } = require('../friend-protection');
    const protection = isTargetGidProtectedForAccount(accountId, gid);
    const stealEnabled: boolean = !protection.protected && allowSteal && !!isAutomationOn('friend_steal') && canStealFromFriend(gid);
    const badEnabled: boolean = !protection.protected && allowBad && !!isAutomationOn('friend_bad');
    if (protection.protected && (allowSteal && isAutomationOn('friend_steal') || allowBad && isAutomationOn('friend_bad'))) {
        log('好友', `好友 ${name || gid} 已在全局保护列表，本次跳过偷菜与捣乱（保留正面帮忙）`, { module: 'friend', event: 'friend_protected_skip', result: 'skip' });
    }
    const protectDogOnly = !!isAutomationOn('friend_help_protect_dog_only');
    const stopWhenExpLimit: boolean = !protectDogOnly && !!isAutomationOn('friend_help_exp_limit') && !ignoreExpLimit;
    if (!stopWhenExpLimit && !protectDogOnly) schedulerRef().setCanGetHelpExp(true);
    const protectDogBypassEnabled: boolean = !!isAutomationOn('friend_help_protect_dog_ignore_exp_limit');
    const expLimitReachedBeforeVisit: boolean = stopWhenExpLimit && !schedulerRef().getCanGetHelpExp();
    // 经验满之后唯一还值得帮忙的对象是挂着护主犬的好友（同气连枝礼包）。
    // 护主犬只能从 Enter 回包读到，所以这里只查当天缓存，不再逐个进农场试探；
    // 缓存还没结论的好友交给 pet-sync 的每日同步补齐。
    const helpBlockedByExpLimit: boolean = expLimitReachedBeforeVisit
        && (!protectDogBypassEnabled || getFriendDogState(gid) !== 'protect');
    const helpEnabled: boolean = options.allowHelp !== false
        && !!isAutomationOn('friend_help')
        && !helpBlockedByExpLimit
        && (!protectDogOnly || getFriendDogState(gid) === 'protect');
    const closeHelpHarvestEnabled: boolean = !!options.allowCloseHelpHarvest
        && !!isAutomationOn('friend_close_help_harvest');
    const closeHelpPlantEnabled: boolean = !!options.allowCloseHelpPlant
        && !!isAutomationOn('friend_close_help_plant');
    const badOnCooldown: boolean = badEnabled
        && Date.now() - (badOperationLastAt.get(String(gid)) || 0) < BAD_OPERATION_FRIEND_COOLDOWN_MS;

    if (!stealEnabled && !helpEnabled && !closeHelpHarvestEnabled && !closeHelpPlantEnabled && (!badEnabled || badOnCooldown)) {
        // 这一轮对这位好友无事可做：一个请求都不发
        return {
            acted: false,
            entered: false,
            status: helpBlockedByExpLimit ? 'skipped_exp_limit' : 'no_action',
        };
    }

    let enterReply: any;
    try {
        enterReply = await enterFriendFarm(gid);
    } catch (e: any) {
        // 连接异常交给整轮巡查处理，不能当作单个好友失败后继续扫名单。
        if (isGatewayYieldError(e) || String(e.message).includes('stage=pending')) throw e;
        const handled: { handled: boolean; kind: string } = handleFriendAccessError(gid, name, e);
        if (handled.handled) {
            return { acted: false, entered: false };
        }
        logWarn('好友', `进入 ${name} 农场失败: ${e.message}`, {
            module: 'friend', event: '进入农场', result: 'error', friendName: name, friendGid: gid
        });
        return { acted: false, entered: false };
    }

    try {
        const lands: any[] = enterReply.lands || [];
        if (lands.length === 0) {
            return { acted: false, entered: true };
        }

        const plantBlacklist: number[] = getPlantBlacklist(accountId);
        const plantBlacklistMode = getPlantBlacklistMode ? getPlantBlacklistMode(accountId) : 'blacklist';
        const status: AnalyzeResult = analyzeFriendLands(lands, myGid, name, { plantBlacklist, plantBlacklistMode });

        // 执行操作
        const actions: string[] = [];

        // 1. 帮助操作 (除草/除虫/浇水)
        const protectDogBypass: boolean = protectDogBypassEnabled && canBypassHelpExpLimitForProtectDog(enterReply);
        const effectiveStopWhenExpLimit: boolean = stopWhenExpLimit && !protectDogBypass;
        const hasProtectDog = isProtectDog(enterReply.brief_dog_info ?? enterReply.briefDogInfo);
        const helpModeChanged = protectDogOnly !== !!isAutomationOn('friend_help_protect_dog_only');
        if (!helpEnabled || !isAutomationOn('friend_help') || helpModeChanged || (protectDogOnly && !hasProtectDog)) {
            // 宠物可能在缓存确认后被收回，按本次访问回执复核。
        } else if (effectiveStopWhenExpLimit && !schedulerRef().getCanGetHelpExp()) {
            // 今日已达到经验上限后停止帮忙
        } else {
            const allHelpLandIds: number[] = [...new Set([...status.needWeed, ...status.needBug, ...status.needWater])];
            const allExpIds: number[] = [10005, 10006, 10007];
            const allowByExp: boolean = (!effectiveStopWhenExpLimit) || (schedulerRef().canGetExpByCandidates(allExpIds) && schedulerRef().getCanGetHelpExp());
            if (allHelpLandIds.length > 0 && allowByExp) {
                const outcome: FarmingOutcome = await runFarmingWithFallback(gid, allHelpLandIds, effectiveStopWhenExpLimit, getHelpSnapshotKey(lands));
                if (outcome.landCount > 0) {
                    const parts: string[] = [];
                    if (status.needWeed.length) parts.push(`草${status.needWeed.length}`);
                    if (status.needBug.length) parts.push(`虫${status.needBug.length}`);
                    if (status.needWater.length) parts.push(`水${status.needWater.length}`);
                    actions.push(`一键务农${outcome.landCount}块/${outcome.operationCount}项(${parts.join('/')})`);
                    if (outcome.dogSkillGiftCount > 0) actions.push(`同气连枝礼包x${outcome.dogSkillGiftCount}(自动获得)`);
                    totalActions.farming += outcome.landCount;
                    recordOperation('helpFarming', outcome.operationCount);
                }
            }
        }

        // 1.5 密友 4 级特权：进入好友农场后先确认服务端资格，再帮收成熟作物。
        let closeHelpPermission: { canHelpPlant: boolean; canHelpHarvest: boolean } | null = null;
        if (closeHelpHarvestEnabled || closeHelpPlantEnabled) {
            try {
                closeHelpPermission = await checkCanHelp(gid);
            } catch (error: any) {
                if (isGatewayYieldError(error) || String(error.message).includes('stage=pending')) throw error;
                if (isInvalidFriendAccessError(error)) throw error;
                logWarn('密友', `查询帮收/帮种资格失败: ${name}: ${error && error.message ? error.message : error}`, {
                    module: 'close-friend', event: '查询帮收帮种资格', result: 'error', friendName: name, friendGid: gid,
                });
            }
        }

        if (closeHelpHarvestEnabled && closeHelpPermission?.canHelpHarvest) {
            const harvestLandIds: number[] = collectHelpHarvestLandIds(lands);
            if (harvestLandIds.length > 0) {
                const harvestedIds: number[] = [];
                try {
                    await helpHarvest(gid, harvestLandIds);
                    harvestedIds.push(...harvestLandIds);
                } catch (error: any) {
                    if (isGatewayYieldError(error) || String(error.message).includes('stage=pending')) throw error;
                    if (isInvalidFriendAccessError(error)) throw error;
                    for (const landId of harvestLandIds) {
                        try {
                            await helpHarvest(gid, [landId]);
                            harvestedIds.push(landId);
                        } catch (singleError: any) {
                            if (isGatewayYieldError(singleError) || String(singleError.message).includes('stage=pending')) throw singleError;
                            if (isInvalidFriendAccessError(singleError)) throw singleError;
                        }
                        await randomDelay(150, 260);
                    }
                }
                if (harvestedIds.length > 0) {
                    const done: Set<number> = new Set(harvestedIds);
                    status.stealable = status.stealable.filter((id: number) => !done.has(id));
                    status.stealableInfo = status.stealableInfo.filter((item: any) => !done.has(toNum(item && item.landId)));
                    actions.push(`帮收${harvestedIds.length}块`);
                    totalActions.closeHarvest = (totalActions.closeHarvest || 0) + harvestedIds.length;
                    await randomDelay(200, 350);
                }
            }
        }

        // 2. 偷菜操作（独立偷菜静默时段与不偷名单仅跳过自动偷菜，不影响帮忙）
        let stealAllowedNow = stealEnabled && !inFriendStealQuietHours();
        if (stealAllowedNow) {
            try {
                if (typeof getStealBlacklist === 'function' && getStealBlacklist().includes(gid)) {
                    stealAllowedNow = false;
                }
            } catch {
                stealAllowedNow = false;
            }
        }
        let stealSkippedByFilter = false;
        let badNoTarget = false;
        if (stealAllowedNow && status.stealable.length === 0 && toNum(friend?.stealNum) > 0) {
            stealSkippedByFilter = true;
        }
        if (stealAllowedNow && status.stealable.length > 0) {
            const targetLands: number[] = status.stealable;

            let ok: number = 0;
            const stolenPlants: string[] = [];

            // 尝试批量偷取
            try {
                await stealHarvest(gid, targetLands);
                ok = targetLands.length;
                targetLands.forEach((id: number) => {
                    const info: any = status.stealableInfo.find((x: any) => x.landId === id);
                    if (info) stolenPlants.push(info.name);
                });
            } catch (error) {
                if (isInvalidFriendAccessError(error, true)) throw error;
                // 批量失败，降级为单个
                for (const landId of targetLands) {
                    try {
                        await stealHarvest(gid, [landId]);
                        ok++;
                        const info: any = status.stealableInfo.find((x: any) => x.landId === landId);
                        if (info) stolenPlants.push(info.name);
                    } catch (error) {
                        if (isInvalidFriendAccessError(error, true)) throw error;
                    }
                    await randomDelay(500, 800);
                }
            }

            if (ok > 0) {
                const plantNames: string = [...new Set(stolenPlants)].join('/');
                actions.push(`偷${ok}${plantNames ? `(${  plantNames  })` : ''}`);
                totalActions.steal += ok;
                recordOperation('steal', ok);
                await randomDelay(200, 350);
            }
        }

        // 2.5 密友帮种：用自己背包里的种子给密友空地播种
        if (closeHelpPlantEnabled && closeHelpPermission?.canHelpPlant) {
            const emptyLandIds: number[] = collectHelpPlantLandIds(lands);
            const plantPlans: Array<{ seedId: number; landIds: number[] }> = await buildHelpPlantLayouts(emptyLandIds);
            let plantedLandCount: number = 0;
            for (const plan of plantPlans) {
                if (plantedLandCount >= MAX_CLOSE_HELP_PLANT_LAYOUTS) break;
                try {
                    await helpPlant(gid, plan.seedId, plan.landIds);
                    plantedLandCount += plan.landIds.length;
                } catch (error: any) {
                    if (isGatewayYieldError(error) || String(error.message).includes('stage=pending')) throw error;
                    if (isInvalidFriendAccessError(error)) throw error;
                    logWarn('密友', `帮种失败: ${name}: ${error && error.message ? error.message : error}`, {
                        module: 'close-friend', event: '帮种', result: 'error', friendName: name, friendGid: gid,
                    });
                    break;
                }
                await randomDelay(220, 380);
            }
            if (plantedLandCount > 0) {
                actions.push(`帮种${plantedLandCount}块`);
                totalActions.closePlant = (totalActions.closePlant || 0) + plantedLandCount;
            }
        }

        // 3. 捣乱操作 (放虫/放草)：限制单轮数量与好友冷却，避免逐块写请求刷屏触发风控
        const badKey = String(gid);
        const badReady = Date.now() - (badOperationLastAt.get(badKey) || 0) >= BAD_OPERATION_FRIEND_COOLDOWN_MS;
        if (badEnabled && badReady && !schedulerRef().isBadOperationLimitReached()) {
            if (status.canPutWeed.length === 0 && status.canPutBug.length === 0) {
                badNoTarget = true;
            }
            let badBudget = MAX_BAD_OPERATIONS_PER_VISIT;
            let badDone = 0;
            if (status.canPutWeed.length > 0) {
                const remaining: number = schedulerRef().getRemainingBadOperationTimes();
                const toProcess: number[] = status.canPutWeed.slice(0, Math.min(1, remaining, badBudget));
                const ok: number = await putWeeds(gid, toProcess);
                if (ok > 0) { actions.push(`放草${ok}`); totalActions.putWeed += ok; badDone += ok; badBudget -= ok; }
                if (!schedulerRef().isBadOperationLimitReached() && badBudget > 0) await randomDelay(900, 1400);
            }

            if (badBudget > 0 && !schedulerRef().isBadOperationLimitReached() && status.canPutBug.length > 0) {
                const remaining: number = schedulerRef().getRemainingBadOperationTimes();
                const toProcess: number[] = status.canPutBug.slice(0, Math.min(1, remaining, badBudget));
                const ok: number = await putInsects(gid, toProcess);
                if (ok > 0) { actions.push(`放虫${ok}`); totalActions.putBug += ok; badDone += ok; badBudget -= ok; }
            }
            if (badDone > 0) badOperationLastAt.set(badKey, Date.now());
        }

        if (actions.length > 0) {
            log('好友', `${name}: ${actions.join('/')}`, {
                module: 'friend', event: '照顾好友', result: 'ok', friendName: name, friendGid: gid, actions
            });
        }

        return { acted: actions.length > 0, entered: true, stealSkippedByFilter, badNoTarget };
    } catch (error) {
        if (handleFriendAccessError(gid, name, error, true).handled) return { acted: false, entered: true };
        throw error;
    } finally {
        await leaveFriendFarm(gid);
    }
}

// ============ 缓存管理 ============

export function clearFriendsListCache(): void {
    friendsListGeneration++;
    friendsListCache = null;
    friendsListCacheTime = 0;
    friendsListPartial = false;
    friendLastSeenAt.clear();
    recentHelp.clear();
}

export function removeFriendFromFriendsListCache(friendGid: any): void {
    const gid: number = toNum(friendGid);
    if (!gid) return;
    friendLastSeenAt.delete(gid);
    if (!Array.isArray(friendsListCache)) return;
    const next: any[] = friendsListCache.filter((friend: any) => toNum(friend.gid) !== gid);
    if (next.length !== friendsListCache.length) {
        friendsListCache = next;
    }
}

export async function deleteFriend(friendGid: any): Promise<{ ok: true; gid: number }> {
    const gid: number = toNum(friendGid);
    if (!gid) throw new Error('无效的好友 GID');

    const cached: any = Array.isArray(friendsListCache)
        ? friendsListCache.find((friend: any) => toNum(friend.gid) === gid)
        : null;
    const name: string = String((cached && cached.name) || '').trim() || `GID:${gid}`;

    await delFriend(gid);
    removeFriendFromFriendsListCache(gid);
    removeKnownFriendGid(gid, name, '手动删除好友');
    addFriendToBlacklist(gid, name, '手动删除好友');

    log('好友', `已删除好友: ${name}`, {
        module: 'friend',
        event: '删除好友',
        result: 'ok',
        friendName: name,
        friendGid: gid,
    });
    return { ok: true, gid };
}

