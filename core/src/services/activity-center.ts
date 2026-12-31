/** 活动中心公共 DTO、快照编排与分活动服务聚合。 */

import type Long from 'long';
import shareRewardInstances from '../activity-data/share-reward-instances.json';
import pendingContent from '../activity-data/pending-content.json';

const LongModule = require('long');
const { sendMsgAsync, GatewayError, networkEvents } = require('../utils/network');
const { types } = require('../utils/proto');
const { getItemById, getItemImageById, getMutantEffectsByIds } = require('../config/gameConfig');
const { getServerTimeSec, getSystemDateKey } = require('../utils/utils');
const { getBag, getBagItems } = require('./warehouse');
const { getActivityWindows } = require('./activity-windows');
const { buildActivityGameplayBindings, resolveActivityGameplays, isPetTravelActivity } = require('./activity-gameplay-registry');
const { reportActivityShare } = require('./share');
const { createStellarActivityService } = require('./activity-center/stellar');
const { createWinterWishActivityService } = require('./activity-center/winter-wish');
const {
    mergeConstellationStates,
    stateRecordKey,
    loadConstellationState,
    persistConstellationState,
    stateFromDynamicNodes,
    stateWithNoClaimableDay,
} = require('./activity-center-state');

const MAX_SIGNED_INT64 = 9223372036854775807n;

type Int64Like = Long | number | string | null | undefined;
type SettledEntry = PromiseSettledResult<any>;

class ActivityBusinessError extends Error {
    code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'ActivityBusinessError';
        this.code = code;
    }
}

function businessError(code: string, message: string): ActivityBusinessError {
    return new ActivityBusinessError(code, message);
}

function positiveDecimal(value: unknown, code: string, fieldName: string): string {
    let normalized = '';
    if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
        normalized = value;
    } else if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
        normalized = String(value);
    }
    if (!normalized || normalized.length > 19 || BigInt(normalized) > MAX_SIGNED_INT64) {
        throw businessError(code, `${fieldName} 必须是 int64 范围内的正十进制整数`);
    }
    return normalized;
}

let mutationTail: Promise<void> = Promise.resolve();
let pendingSnapshotRequest: Promise<any> | null = null;

// 按 game_scene_id 缓存短时 ActivityService.List 回包（8 秒）并合并并发在途请求，
// 使活动目录页 → 活动详情页 → 餐厅活动页共享同一份回包，消除重复 RPC，任意写操作或断线立即失效。
const SCENE_ACTIVITY_CACHE_TTL_MS = 8_000;
const sceneActivityListCache = new Map<number, { reply: any; fetchedAt: number }>();
const sceneActivityListInFlight = new Map<number, Promise<any>>();

function invalidateSceneActivityCache(gameSceneId?: number): void {
    if (gameSceneId === undefined) {
        sceneActivityListCache.clear();
        return;
    }
    sceneActivityListCache.delete(Number(gameSceneId));
}

if (networkEvents && typeof networkEvents.on === 'function') {
    networkEvents.on('disconnected', () => {
        sceneActivityListCache.clear();
        sceneActivityListInFlight.clear();
    });
}

async function getSceneActivityListRaw(gameSceneId: number, options: { force?: boolean } = {}): Promise<any> {
    const scene = Number(gameSceneId) === 3 ? 3 : Number(gameSceneId) === 2 ? 2 : 1;
    const now = Date.now();
    if (!options.force) {
        const cached = sceneActivityListCache.get(scene);
        if (cached && now - cached.fetchedAt < SCENE_ACTIVITY_CACHE_TTL_MS) {
            return cached.reply;
        }
        const pending = sceneActivityListInFlight.get(scene);
        if (pending) return pending;
    }
    const reqPromise = (async () => {
        const body = types.ActivityListRequest.encode({ game_scene_id: scene }).finish();
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', body);
        const reply = types.ActivityListReply.decode(response.body);
        sceneActivityListCache.set(scene, { reply, fetchedAt: Date.now() });
        return reply;
    })();
    sceneActivityListInFlight.set(scene, reqPromise);
    try {
        return await reqPromise;
    } finally {
        if (sceneActivityListInFlight.get(scene) === reqPromise) {
            sceneActivityListInFlight.delete(scene);
        }
    }
}

function int64String(value: Int64Like): string {
    if (value == null) return '0';
    if (LongModule.isLong(value)) return (value as Long).toString();
    if (typeof value === 'string') return /^-?\d+$/.test(value) ? value : '0';
    return Number.isSafeInteger(value) ? String(value) : '0';
}

function int64Number(value: Int64Like): number {
    const parsed = Number(int64String(value));
    return Number.isSafeInteger(parsed) ? parsed : 0;
}

function compareInt64(left: Int64Like, right: Int64Like): number {
    const leftValue = BigInt(int64String(left));
    const rightValue = BigInt(int64String(right));
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function bytesToText(value: Uint8Array | Buffer | string | null | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') return value;
    const buffer = Buffer.from(value);
    const utf8 = buffer.toString('utf8');
    if (!utf8.includes('�')) return utf8;
    try {
        return new TextDecoder('gb18030').decode(buffer);
    } catch {
        return utf8;
    }
}

function plainText(value: unknown): string {
    return String(value || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .trim();
}

function findStrings(value: unknown, output: string[]): void {
    if (typeof value === 'string') {
        const text = plainText(value);
        if (text) output.push(text);
        return;
    }
    if (Array.isArray(value)) {
        value.forEach(entry => findStrings(entry, output));
        return;
    }
    if (value && typeof value === 'object') {
        Object.values(value as Record<string, unknown>).forEach(entry => findStrings(entry, output));
    }
}

function textContent(value: Uint8Array | Buffer | string | null | undefined): { title: string; paragraphs: string[] } {
    const text = bytesToText(value).trim();
    if (!text) return { title: '', paragraphs: [] };
    try {
        const parsed = JSON.parse(text);
        const tips = parsed && typeof parsed === 'object' ? parsed.tips : null;
        const rawParagraphs = tips && Array.isArray(tips.txt) ? tips.txt : [];
        const paragraphs = rawParagraphs
            .filter((entry: unknown): entry is string => typeof entry === 'string')
            .map(plainText)
            .filter(Boolean);
        if (paragraphs.length) {
            return { title: typeof tips?.title === 'string' ? plainText(tips.title) : '', paragraphs };
        }
        const allText: string[] = [];
        findStrings(parsed, allText);
        return { title: '', paragraphs: Array.from(new Set(allText)) };
    } catch {
        return { title: '', paragraphs: [plainText(text)].filter(Boolean) };
    }
}

function parseJsonText(value: Uint8Array | Buffer | string | null | undefined): unknown {
    const text = bytesToText(value).trim();
    if (!text) return null;
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function parseNestedJsonValue(value: unknown, depth = 0): unknown {
    if (depth >= 6) return value;
    if (Array.isArray(value)) return value.map(entry => parseNestedJsonValue(entry, depth + 1));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>)
            .map(([key, entry]) => [key, parseNestedJsonValue(entry, depth + 1)]));
    }
    if (typeof value !== 'string') return value;

    const text = value.trim();
    if (!text) return value;
    try {
        return parseNestedJsonValue(JSON.parse(text), depth + 1);
    } catch {
        // 抓包中的 activity.extra 会在 JSON 属性内再次嵌套 Base64 JSON。
    }

    let encoded = text;
    for (let nesting = 0; nesting < 3; nesting += 1) {
        if (encoded.length < 4 || encoded.length % 4 === 1 || !/^[A-Z0-9+/]+={0,2}$/i.test(encoded)) break;
        const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=');
        const decoded = Buffer.from(padded, 'base64').toString('utf8').trim();
        if (!decoded || decoded.includes('�')) break;
        try {
            return parseNestedJsonValue(JSON.parse(decoded), depth + 1);
        } catch {
            encoded = decoded;
        }
    }
    return value;
}

function parseActivityExtra(value: Uint8Array | Buffer | string | null | undefined): unknown {
    const parsed = parseJsonText(value);
    return parseNestedJsonValue(parsed);
}

function itemDto(item: any) {
    const rawId = item?.item_id ?? item?.itemId ?? item?.id;
    const id = int64String(rawId);
    const numericId = int64Number(rawId);
    const metadata = numericId > 0 ? getItemById(numericId) : undefined;
    return {
        id,
        count: int64String(item?.count),
        name: metadata?.name || bytesToText(item?.name),
        image: numericId > 0 ? getItemImageById(numericId) : '',
        rarity: Number(metadata?.rarity) || 0,
    };
}

function activityDto(activity: any) {
    return {
        id: int64String(activity?.activity_id),
        typeCode: int64String(activity?.type),
        name: bytesToText(activity?.name),
        startTime: int64String(activity?.begin_time),
        endTime: int64String(activity?.end_time),
        extra: parseActivityExtra(activity?.extra),
    };
}

function activityWindowIsActive(activity: any, serverTime = getServerTimeSec()): boolean {
    const beginTime = int64Number(activity?.begin_time ?? activity?.beginTime);
    const endTime = int64Number(activity?.end_time ?? activity?.endTime);
    return (beginTime <= 0 || serverTime >= beginTime) && (endTime <= 0 || serverTime <= endTime);
}

const {
    querySeason,
    querySolarTerms,
    normalizeSeason,
    normalizeSolarTerms,
    queryShopFromSeason,
    buildActions,
    constellationFromSeasonReply,
    getCurrentSeasonEvent,
    getCurrentStarSandShop,
    getCurrentSolarTerms,
    getCurrentStellarActivity,
    claimBattlePassRewards,
    exchangeStarSandGoods,
    lightConstellation,
    claimSolarTerm,
} = createStellarActivityService({
    types,
    sendMsgAsync,
    GatewayError,
    getBag,
    getServerTimeSec,
    mergeConstellationStates,
    stateRecordKey,
    loadConstellationState,
    persistConstellationState,
    stateFromDynamicNodes,
    stateWithNoClaimableDay,
    int64String,
    int64Number,
    compareInt64,
    bytesToText,
    textContent,
    parseJsonText,
    activityDto,
    itemDto,
    businessError,
    positiveDecimal,
    readBagBalances,
    settleRequest,
    settledValue,
    settledError,
    serializeMutation,
    getActivityCenterSnapshot,
});


function readBagBalances(bagReply: any, currencyIds: string[]): Map<string, string> {
    const requestedIds = new Set(currencyIds);
    const balances = new Map<string, bigint>(currencyIds.map(id => [id, 0n]));
    for (const item of getBagItems(bagReply)) {
        const id = int64String(item?.id ?? item?.item_id);
        if (!requestedIds.has(id)) continue;
        const count = BigInt(int64String(item?.count));
        balances.set(id, (balances.get(id) || 0n) + (count > 0n ? count : 0n));
    }
    return new Map(Array.from(balances, ([id, count]) => [id, count.toString()]));
}

function settledValue(entry: SettledEntry): any | null {
    return entry.status === 'fulfilled' ? entry.value : null;
}

function settledError(entry: SettledEntry): string | null {
    if (entry.status === 'fulfilled') return null;
    return String(entry.reason?.message || entry.reason || '未知错误');
}

async function settleRequest(operation: () => Promise<any>): Promise<SettledEntry> {
    try {
        return { status: 'fulfilled', value: await operation() };
    } catch (reason) {
        return { status: 'rejected', reason };
    }
}

type ActivitySpace = 'farm' | 'ranch' | 'restaurant';
const SCENE_ID_TO_SPACE: Record<number, ActivitySpace> = { 1: 'farm', 2: 'ranch', 3: 'restaurant' };
const liveActivitySpaceHints = new Map<string, ActivitySpace>();
const RANCH_ACTIVITY_ID_PREFIXES = ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705', '20261226'];
const RESTAURANT_ACTIVITY_ID_PREFIXES = ['20261228', '20261229', '20261230', '20261231'];
const RANCH_ACTIVITY_NAME_RE = /牧场|牧歌/;
const RESTAURANT_ACTIVITY_NAME_RE = /餐厅|开业大吉|爆单计划|新手红包|美食节|厨神/;

function classifyActivitySpace(
    entry: { id?: string; activityIds?: string[]; name?: string },
    sceneHints: ReadonlyMap<string, ActivitySpace> = liveActivitySpaceHints,
): ActivitySpace {
    const ids = Array.from(new Set([
        String(entry?.id || '').trim(),
        ...(Array.isArray(entry?.activityIds) ? entry.activityIds.map(id => String(id || '').trim()) : []),
    ].filter(Boolean)));
    for (const id of ids) {
        const hinted = sceneHints.get(id);
        if (hinted) return hinted;
    }
    const name = String(entry?.name || '').trim();
    if (ids.some(id => RESTAURANT_ACTIVITY_ID_PREFIXES.some(prefix => id.startsWith(prefix))) || RESTAURANT_ACTIVITY_NAME_RE.test(name)) {
        return 'restaurant';
    }
    if (ids.some(id => RANCH_ACTIVITY_ID_PREFIXES.some(prefix => id.startsWith(prefix))) || RANCH_ACTIVITY_NAME_RE.test(name)) {
        return 'ranch';
    }
    return 'farm';
}

function recordSceneActivityHints(activities: any[], space: ActivitySpace): any[] {
    const flattened = (Array.isArray(activities) ? activities : []).flatMap((group: any) => [group, ...(Array.isArray(group?.children) ? group.children : [])]);
    const windows: any[] = [];
    for (const entry of flattened) {
        const id = int64String(entry?.activity?.activity_id);
        if (!id || id === '0') continue;
        liveActivitySpaceHints.set(id, space);
        windows.push({
            id,
            name: bytesToText(entry?.activity?.name),
            beginTime: int64Number(entry?.activity?.begin_time),
            endTime: int64Number(entry?.activity?.end_time),
        });
    }
    return windows;
}

function decodeGlobalActivityWindows(reply: any): any[] {
    return (Array.isArray(reply?.activity_windows) ? reply.activity_windows : [])
        .map((row: any) => ({
            id: int64String(row?.id),
            name: bytesToText(row?.name),
            beginTime: int64Number(row?.begin_time),
            endTime: int64Number(row?.end_time),
        }))
        .filter((row: any) => row.id && row.id !== '0');
}

function mergeSceneAndGlobalWindows(sceneWindows: any[], globalWindows: any[], space: ActivitySpace): any[] {
    const merged = new Map<string, any>();
    for (const win of sceneWindows) {
        if (win?.id) merged.set(win.id, win);
    }
    for (const win of globalWindows) {
        if (!win?.id || merged.has(win.id)) continue;
        if (classifyActivitySpace(win) === space) {
            merged.set(win.id, win);
        }
    }
    return Array.from(merged.values());
}

function buildActivityDirectory(windows: any[], season: any, shop: any, solarTerms: any, constellation: any, spaceFilter?: ActivitySpace) {
    const gameplayBindings = buildActivityGameplayBindings({ season, shop, solarTerms, constellation });
    const groups: any[] = [];
    for (const window of windows) {
        const id = String(window?.id || '').trim();
        if (!id || isPetTravelActivity(window)) continue;
        const shareInstance = shareRewardInstances.find(entry => entry.activityId === id);
        if ((shareInstance as any)?.hideInDirectory) continue;
        const placeholder = pendingContent.activities.find(entry => entry.activityIds.includes(id));
        const name = shareInstance?.title || String(window?.name || '').trim() || placeholder?.name || `活动 ${id}`;
        const startTime = Number(window?.beginTime) || 0;
        const endTime = Number(window?.endTime) || 0;
        const group = groups.find((entry: any) => (
            (!shareInstance || entry.id === id)
            && (!shareRewardInstances.some(instance => entry.activityIds.includes(instance.activityId)) || entry.id === id)
            && entry.name === name
            && (entry.endTime <= 0 || startTime <= 0 || entry.endTime >= startTime)
            && (endTime <= 0 || entry.startTime <= 0 || endTime >= entry.startTime)
        ));
        if (group) {
            group.activityIds.push(id);
            group.startTime = group.startTime > 0 && startTime > 0 ? Math.min(group.startTime, startTime) : Math.max(group.startTime, startTime);
            group.endTime = Math.max(group.endTime, endTime);
            if (!group.id.endsWith('00') && id.endsWith('00')) group.id = id;
            continue;
        }
        groups.push({
            id,
            name,
            startTime,
            endTime,
            activityIds: [id],
        });
    }
    const built = groups.map(group => ({
        ...group,
        instanceId: shareRewardInstances.find(entry => group.activityIds.includes(entry.activityId))?.activityId || null,
        name: group.activityIds.some((id: string) => ['2026090100', '2026090101', '2026090102', '2026090103'].includes(id)) ? '萌宠成长日记' : group.name,
        ...resolveActivityGameplays(group.activityIds, gameplayBindings),
    }));
    return spaceFilter ? built.filter(entry => classifyActivitySpace(entry) === spaceFilter) : built;
}

async function buildActivityCenterSnapshot(shopOverride: any = null) {
    // 星座 type=21 是写操作，读取快照只能使用赛季发现信息和最近一次写操作回包。
    // Gateway calls are intentionally serial. The game connection can stop
    // responding when activity metadata and bag reads are sent as one burst.
    const seasonResult = await settleRequest(querySeason);
    const solarResult = await settleRequest(querySolarTerms);
    const activityListResult = await settleRequest(getActivityWindows);
    const rawSeason = settledValue(seasonResult);
    const season = rawSeason ? normalizeSeason(rawSeason) : null;
    const solarTerms = solarResult.status === 'fulfilled' ? normalizeSolarTerms(solarResult.value) : null;

    let shopResult: SettledEntry;
    if (shopOverride) {
        shopResult = { status: 'fulfilled', value: shopOverride };
    } else if (rawSeason) {
        shopResult = await settleRequest(() => queryShopFromSeason(rawSeason));
    } else {
        shopResult = { status: 'rejected', reason: new Error('赛季查询失败，无法发现活动商店 ID') };
    }
    const shop = settledValue(shopResult);
    const constellation = rawSeason ? constellationFromSeasonReply(rawSeason) : null;
    const actions = {
        ...buildActions(season, solarTerms, constellation, shop),
    };
    const activityWindows = settledValue(activityListResult) || [];
    return {
        serverTime: getServerTimeSec(),
        activities: buildActivityDirectory(activityWindows, season, shop, solarTerms, constellation, 'farm'),
        season,
        constellation,
        shop,
        solarTerms,
        capabilities: {
            claimPass: actions.claimPass.supported,
            lightConstellation: actions.lightConstellation.supported,
            claimSolar: actions.claimSolar.supported,
            exchange: actions.exchange.supported,
        },
        actions,
        errors: {
            season: settledError(seasonResult),
            shop: settledError(shopResult),
            solarTerms: settledError(solarResult),
            activities: settledError(activityListResult),
        },
    };
}

function getActivityCenterSnapshot(shopOverride: any = null) {
    if (shopOverride) return buildActivityCenterSnapshot(shopOverride);
    if (pendingSnapshotRequest) return pendingSnapshotRequest;

    const request = buildActivityCenterSnapshot();
    pendingSnapshotRequest = request;
    request.then(() => {
        if (pendingSnapshotRequest === request) pendingSnapshotRequest = null;
    }, () => {
        if (pendingSnapshotRequest === request) pendingSnapshotRequest = null;
    });
    return request;
}

async function getSceneActivityDirectorySnapshot(gameSceneId: 2 | 3) {
    const space = SCENE_ID_TO_SPACE[gameSceneId] || 'farm';
    let sceneWindows: any[] = [];
    let globalWindows: any[] = [];
    try {
        const reply = await getSceneActivityListRaw(gameSceneId);
        sceneWindows = recordSceneActivityHints(reply?.activities, space);
        globalWindows = decodeGlobalActivityWindows(reply);
    } catch (error) {
        if (gameSceneId === 2) throw error;
        // 餐厅场景列表若暂未开启则回退公共时间目录按餐厅规则筛选
    }
    if (globalWindows.length === 0) {
        try {
            globalWindows = Array.from(await getActivityWindows());
        } catch {
            globalWindows = [];
        }
    }
    const mergedWindows = mergeSceneAndGlobalWindows(sceneWindows, globalWindows, space);
    return {
        serverTime: getServerTimeSec(),
        activities: buildActivityDirectory(mergedWindows, null, null, null, null, space),
    };
}

async function getRanchActivityDirectorySnapshot() {
    return getSceneActivityDirectorySnapshot(2);
}

async function getRestaurantActivityDirectorySnapshot() {
    return getSceneActivityDirectorySnapshot(3);
}

const SNOW_HEARTH_ITEM_IDS = [
    1055, 1056, 1059, 10024, 10025, 101628,
    200000, 2170, 401014, 501001, 610314,
    201014, 202014, 203014, 204014, 205014, 206014, 207014, 208014, 209003,
];

function serializeActivityNode(entry: any) {
    const activity = entry?.activity || {};
    const id = int64String(activity.activity_id);
    const groupId = int64String(activity.group_id);
    const catalogGoods = Array.isArray(entry?.catalog?.goods) ? entry.catalog.goods : [];
    const growthFund = entry?.growth_fund || null;
    const growthGroups = Array.isArray(growthFund?.groups) ? growthFund.groups : [];
    const growthTiers = Array.isArray(growthFund?.tiers) && growthFund.tiers.length
        ? growthFund.tiers
        : growthGroups.flatMap((g: any) => Array.isArray(g?.tiers) ? g.tiers : []);
    return {
        id,
        groupId: groupId !== '0' ? groupId : id,
        typeCode: int64String(activity.type),
        name: bytesToText(activity.name) || `活动 ${id}`,
        startTime: int64Number(activity.begin_time),
        endTime: int64Number(activity.end_time),
        settleStartTime: int64Number(activity.settle_start_time),
        rules: textContent(activity.extra),
        goods: catalogGoods.map((goods: any) => {
            const firstItem = Array.isArray(goods.item) ? (goods.item[0] || null) : goods.item;
            const firstCost = Array.isArray(goods.cost) ? (goods.cost[0] || null) : goods.cost;
            return {
                goodsId: int64String(goods.goods_id),
                name: bytesToText(goods.name) || itemDto(firstItem).name,
                item: itemDto(firstItem),
                cost: itemDto(firstCost),
                owned: Boolean(goods.blocked_by_ownership) || Number(int64String(goods.owned)) > 0,
                status: int64String(goods.status),
            };
        }),
        tiers: growthTiers.map((tier: any) => ({
            id: int64Number(tier.tier_id),
            state: int64Number(tier.state),
            freeClaimed: !!tier.free_claimed,
            premiumClaimed: !!tier.premium_claimed,
            freeRewards: (Array.isArray(tier.free_rewards) ? tier.free_rewards : []).map(itemDto),
            premiumRewards: (Array.isArray(tier.reward) ? tier.reward : []).map(itemDto),
        })),
        children: (Array.isArray(entry?.children) ? entry.children : []).map(serializeActivityNode),
    };
}

function findMatchingActivityGroup(activities: any[], targetId: string): any | null {
    const prefix = targetId.length >= 8 ? targetId.slice(0, 8) : targetId;
    for (const group of activities || []) {
        const gid = int64String(group?.activity?.activity_id);
        const parentGroupId = int64String(group?.activity?.group_id);
        if (gid === targetId || parentGroupId === targetId) return group;
        const children = Array.isArray(group?.children) ? group.children : [];
        if (children.some((child: any) => int64String(child?.activity?.activity_id) === targetId || int64String(child?.activity?.group_id) === targetId)) {
            return group;
        }
    }
    for (const group of activities || []) {
        const gid = int64String(group?.activity?.activity_id);
        if (gid && prefix.length >= 8 && gid.startsWith(prefix)) return group;
    }
    return null;
}

async function getActivityGroupDetail(groupIdInput: string, gameSceneIdInput = 1) {
    const groupId = positiveDecimal(String(groupIdInput || '').trim(), 'ACTIVITY_INVALID_ID', '活动 ID');
    const parsedScene = Number(gameSceneIdInput);
    const gameSceneId = parsedScene === 3 ? 3 : parsedScene === 2 ? 2 : 1;
    let activities: any[] = [];
    let windows: any[] = [];
    try {
        const listReply = await getSceneActivityListRaw(gameSceneId);
        activities = Array.isArray(listReply?.activities) ? listReply.activities : [];
        windows = Array.isArray(listReply?.activity_windows) ? listReply.activity_windows : [];
    } catch {
        // 场景列表不可用时回退 GetGroup 与已缓存时间窗口。
    }

    let matched = findMatchingActivityGroup(activities, groupId);
    if (!matched) {
        try {
            const groupBody = types.GetGroupRequest.encode({ group_id: groupId }).finish();
            const groupResponse = await sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', groupBody);
            const groupReply = types.GetGroupReply.decode(groupResponse.body);
            if (groupReply?.group?.activity) matched = groupReply.group;
        } catch {
            // GetGroup 不可用时继续使用 ActivityList 的时间窗口与静态物品目录。
        }
    }

    const prefix = groupId.length >= 8 ? groupId.slice(0, 8) : groupId;
    const relatedWindows = windows
        .map((row: any) => ({
            id: int64String(row?.id),
            name: String(row?.name || '').trim(),
            startTime: int64Number(row?.begin_time),
            endTime: int64Number(row?.end_time),
        }))
        .filter((row: any) => row.id === groupId || (prefix.length >= 8 && row.id.startsWith(prefix)));

    const serialized = matched ? serializeActivityNode(matched) : null;
    const primaryWindow = relatedWindows.find((row: any) => row.id === groupId) || relatedWindows[0] || null;
    const title = serialized?.name || primaryWindow?.name || `活动 ${groupId}`;
    const startTime = serialized?.startTime || primaryWindow?.startTime || 0;
    const endTime = serialized?.endTime || primaryWindow?.endTime || 0;

    const isSnowHearth = groupId.startsWith('20261222') || title.includes('雪乡');
    let showcaseItems: any[] = [];
    if (isSnowHearth) {
        let bagCounts = new Map<string, string>();
        try {
            const bagReply = await getBag();
            bagCounts = readBagBalances(bagReply, SNOW_HEARTH_ITEM_IDS.map(String));
        } catch {
            // 背包读取失败时仍展示物品清单，持有量记为未知
        }
        showcaseItems = SNOW_HEARTH_ITEM_IDS
            .map((itemId) => {
                const meta = getItemById(itemId);
                if (!meta) return null;
                const count = bagCounts.get(String(itemId)) ?? null;
                return {
                    id: String(itemId),
                    name: String(meta.name || `物品 ${itemId}`),
                    type: Number(meta.type) || 0,
                    rarity: Number(meta.rarity) || 0,
                    desc: String(meta.desc || ''),
                    image: getItemImageById(itemId) || '',
                    count,
                    owned: count !== null && BigInt(count) > 0n,
                };
            })
            .filter(Boolean);
    }

    const isAnnualReport = groupId === ANNUAL_REPORT_GROUP_ID
        || groupId === ANNUAL_REPORT_CHILD_ID
        || title.includes('年度报告');

    return {
        id: serialized?.id || groupId,
        groupId,
        sceneId: gameSceneId,
        name: title,
        startTime,
        endTime,
        settleStartTime: serialized?.settleStartTime || 0,
        serverTime: getServerTimeSec(),
        rules: serialized?.rules || { title: '', paragraphs: [] },
        goods: serialized?.goods || [],
        tiers: serialized?.tiers || [],
        children: serialized?.children || [],
        windows: relatedWindows,
        showcaseItems,
        ...(isAnnualReport ? {
            annualReport: {
                isAnnualReport: true,
                inSeason: isAnnualReportInSeason(),
                entry: inspectAnnualReportNodes(activities),
                hint: '个人年度报告仅在小游戏客户端内展示，请在微信/QQ 小游戏内的「年度报告」活动入口查看。',
            },
        } : {}),
        readOnly: true,
    };
}

const ANNUAL_REPORT_GROUP_ID = '2027010100';
const ANNUAL_REPORT_CHILD_ID = '2027010101';
const ANNUAL_REPORT_START_MS = Date.parse('2026-12-31T10:00:00+08:00');
const ANNUAL_REPORT_END_MS = Date.parse('2027-01-08T00:00:00+08:00');

function isAnnualReportInSeason(nowMs = Date.now()): boolean {
    return nowMs >= ANNUAL_REPORT_START_MS && nowMs < ANNUAL_REPORT_END_MS;
}

function inspectAnnualReportNodes(activities: any[]): 'listed' | 'hidden' | 'absent' | 'incomplete' {
    const flat: Array<{ id: string; parentId: string; type: number; name: string; visible: boolean; payload: any }> = [];
    const walk = (nodes: any[], parentId: string) => {
        for (const node of Array.isArray(nodes) ? nodes : []) {
            const act = node?.activity || node;
            const id = int64String(act?.activity_id ?? act?.id);
            if (id && id !== '0') {
                flat.push({
                    id,
                    parentId: parentId || int64String(act?.group_id),
                    type: int64Number(act?.type),
                    name: bytesToText(act?.name),
                    visible: act?.visible !== false && node?.visible !== false,
                    payload: parseActivityExtra(act?.extra),
                });
            }
            if (Array.isArray(node?.children) && node.children.length) {
                walk(node.children, id || parentId);
            }
        }
    };
    walk(activities, '0');
    const roots = flat.filter(row => row.id === ANNUAL_REPORT_GROUP_ID);
    const children = flat.filter(row => row.id === ANNUAL_REPORT_CHILD_ID);
    if (!roots.length && !children.length) return 'absent';
    if (roots.length !== 1 || children.length !== 1) return 'incomplete';
    return roots[0].visible && children[0].visible ? 'listed' : 'hidden';
}

async function getAnnualReportStatus(force = false) {
    const nowMs = Date.now();
    const inSeason = isAnnualReportInSeason(nowMs);
    if (!inSeason) {
        return {
            active: false,
            inSeason: false,
            groupId: ANNUAL_REPORT_GROUP_ID,
            childId: ANNUAL_REPORT_CHILD_ID,
            title: '年度报告',
            startTime: Math.floor(ANNUAL_REPORT_START_MS / 1000),
            endTime: Math.floor(ANNUAL_REPORT_END_MS / 1000) - 1,
            readAt: nowMs,
            entry: 'absent' as const,
        };
    }
    const reply = await getSceneActivityListRaw(1, { force });
    const activities = Array.isArray(reply?.activities) ? reply.activities : [];
    const readAt = Date.now();
    return {
        active: isAnnualReportInSeason(readAt),
        inSeason: true,
        groupId: ANNUAL_REPORT_GROUP_ID,
        childId: ANNUAL_REPORT_CHILD_ID,
        title: '年度报告',
        startTime: Math.floor(ANNUAL_REPORT_START_MS / 1000),
        endTime: Math.floor(ANNUAL_REPORT_END_MS / 1000) - 1,
        readAt,
        entry: inspectAnnualReportNodes(activities),
    };
}

async function getActivityDirectorySnapshot() {
    const activityWindows = await getActivityWindows();
    return {
        serverTime: getServerTimeSec(),
        activities: buildActivityDirectory(activityWindows, null, null, null, null, 'farm')
            .filter((entry: any) => !isPetTravelActivity(entry)),
    };
}

function serializeMutation<T>(operation: () => Promise<T>): Promise<T> {
    const run = async () => {
        try {
            return await operation();
        } finally {
            invalidateSceneActivityCache();
        }
    };
    const result = mutationTail.then(run, run);
    mutationTail = result.then(() => undefined, () => undefined);
    return result;
}


const winterWishService = createWinterWishActivityService();

const travelService = require('./activity-center/travel').createTravelService({
    types, sendMsgAsync, getBag, getBagItems, getServerTimeSec, getActivityWindows,
    int64String, int64Number, itemDto, businessError, serializeMutation,
});

module.exports = {
    ...travelService,
    ...winterWishService,
    classifyActivitySpace,
    buildActivityDirectory,
    getActivityDirectorySnapshot,
    getRanchActivityDirectorySnapshot,
    getRestaurantActivityDirectorySnapshot,
    getSceneActivityListRaw,
    invalidateSceneActivityCache,
    getActivityGroupDetail,
    isAnnualReportInSeason,
    getAnnualReportStatus,
    getActivityCenterSnapshot,
    getCurrentSeasonEvent,
    getCurrentStellarActivity,
    getCurrentStarSandShop,
    getCurrentSolarTerms,
    claimBattlePassRewards,
    exchangeStarSandGoods,
    lightConstellation,
    claimSolarTerm,
};
