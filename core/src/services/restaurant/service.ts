export {};

const { CONFIG } = require('../../config/config');
const { getKnownFriendGids } = require('../../models/store');
const { types } = require('../../utils/proto');
const { rpc, rpcActivity, inScene } = require('./transport');
const { getServerTimeSec, toLong, toNum } = require('../../utils/utils');
const { getUserState, sendMsgAsync, networkEvents } = require('../../utils/network');
const { dedupeFriendsByGid, extractReplyFriends, normalizeFriendGids, QQ_FRIEND_LIST_BATCH_SIZE, syncKnownFriendGidsFromRecentVisitors } = require('../friend/gid-manager');
const profileCache = require('../friend/profile-cache');
const warehouse = require('../warehouse');
const cfg = require('../../config/restaurantConfig');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
const tasksService = require('./tasks');
const mallService = require('./mall');

let lastRestaurantFriendsCount: number | null = null;
const lastOfflineSettlementByAccount = new Map<string, any>();

function currentOfflineSettlementKey(): string {
    const gid = String(getUserState?.()?.gid || '').trim();
    const envId = String(process.env.FARM_ACCOUNT_ID || '').trim();
    if (gid && gid !== '0' && envId) return `${envId}:${gid}`;
    if (gid && gid !== '0') return `gid:${gid}`;
    if (envId) return `account:${envId}`;
    return 'default';
}

function mapOfflineSettlement(raw: any): any {
    if (!raw || typeof raw !== 'object') return null;
    const offlineSeconds = toNum(raw.offline_seconds);
    const startedAtMs = toNum(raw.started_at_ms);
    const mainSoldCount = toNum(raw.main_sold_count);
    const sideSoldCount = toNum(raw.side_sold_count);
    const coin = toNum(raw.coin);
    const exp = toNum(raw.exp);
    if (offlineSeconds <= 0 && mainSoldCount <= 0 && sideSoldCount <= 0 && coin <= 0 && exp <= 0) {
        return null;
    }
    return {
        offlineSeconds,
        startedAtMs,
        mainSoldCount,
        sideSoldCount,
        coin,
        exp,
    };
}

function rememberOfflineSettlement(raw: any): any {
    const key = currentOfflineSettlementKey();
    const mapped = mapOfflineSettlement(raw);
    if (mapped) {
        const entry = { ...mapped, settledAtMs: Date.now() };
        lastOfflineSettlementByAccount.set(key, entry);
        return entry;
    }
    return lastOfflineSettlementByAccount.get(key) || null;
}
let cachedDiamondBalance: { value: number; fetchedAt: number } | null = null;
const DIAMOND_CACHE_TTL_MS = 30_000;
const READ_CACHE_TTL_MS = 20_000;
const pageInFlight = new Map<string, Promise<any>>();
const pageCache = new Map<string, { data: any; fetchedAt: number }>();

interface TimedEntry<T> {
    value: T;
    fetchedAt: number;
}
const readCache: {
    restaurant?: TimedEntry<any>;
    recipe?: TimedEntry<any>;
    employ?: TimedEntry<any>;
    staffCandidates?: TimedEntry<any>;
    study?: TimedEntry<any>;
    scene3Bag?: TimedEntry<any>;
    tasksData?: TimedEntry<any>;
    mallList8?: TimedEntry<any>;
} = {};

function getFreshCache<K extends keyof typeof readCache>(key: K): any | undefined {
    const entry = readCache[key];
    if (!entry) return undefined;
    if (Date.now() - entry.fetchedAt > READ_CACHE_TTL_MS) {
        delete readCache[key];
        return undefined;
    }
    return entry.value;
}

function setFreshCache<K extends keyof typeof readCache>(key: K, value: any): void {
    if (value === null || value === undefined) return;
    readCache[key] = { value, fetchedAt: Date.now() };
}

const FEATURE_LOCKED_TTL_MS = 30 * 60_000;
const featureLockedUntil = new Map<'staff' | 'build', { until: number; reason: string; markedAt: number }>();

function isFeatureLockedError(error: any, feature: 'staff' | 'build'): boolean {
    const text = String(error?.code || error?.message || error || '');
    if (feature === 'staff') {
        return text.includes('1054347') || text.includes('员工功能未解锁');
    }
    return text.includes('1054428') || text.includes('装修功能未解锁');
}

function getLockedFeatureReason(feature: 'staff' | 'build', allowForceProbe = false): string {
    const entry = featureLockedUntil.get(feature);
    if (!entry) return '';
    const now = Date.now();
    if (now >= entry.until) {
        featureLockedUntil.delete(feature);
        return '';
    }
    if (allowForceProbe && now - entry.markedAt >= 5_000) {
        return '';
    }
    return entry.reason;
}

function markFeatureLocked(feature: 'staff' | 'build', reason: string): void {
    const now = Date.now();
    featureLockedUntil.set(feature, {
        until: now + FEATURE_LOCKED_TTL_MS,
        reason,
        markedAt: now,
    });
}

function clearFeatureLocked(feature: 'staff' | 'build'): void {
    featureLockedUntil.delete(feature);
}

function invalidateRestaurantBagCache(): void {
    delete readCache.scene3Bag;
    delete readCache.mallList8;
    cachedDiamondBalance = null;
    pageCache.delete('items');
    pageCache.delete('mall');
    pageCache.delete('tasks');
}

function invalidateRestaurantCache(): void {
    delete readCache.restaurant;
    delete readCache.recipe;
    delete readCache.employ;
    delete readCache.staffCandidates;
    delete readCache.study;
    delete readCache.scene3Bag;
    delete readCache.tasksData;
    delete readCache.mallList8;
    cachedDiamondBalance = null;
    pageCache.clear();
}

if (networkEvents && typeof networkEvents.on === 'function') {
    networkEvents.on('disconnected', () => {
        lastRestaurantFriendsCount = null;
        cachedDiamondBalance = null;
        featureLockedUntil.clear();
        invalidateRestaurantCache();
        pageInFlight.clear();
    });
}

function getActivityCenterMod() {
    return require('../activity-center');
}

const R = (name: string) => types[`Rst${name}`];
const plain = (name: string, value: any) => {
    const type = R(name);
    if (!type || value == null) return value ?? null;
    return type.toObject(value, { longs: Number, enums: Number, defaults: true, arrays: true, objects: true });
};
const list = (value: any) => Array.isArray(value) ? value : [];
const ms = (value: any) => {
    const n = toNum(value);
    return n > 0 && n < 100_000_000_000 ? n * 1000 : n;
};

function errText(error: any): string {
    const raw = String(error?.message || error || '操作失败').trim();
    const cleaned = raw.replace(/^gamepb\.[a-zA-Z0-9_.]+\s*(?:错误[:：]\s*)?(?:code=\d+\s*)?/i, '').trim();
    return cleaned || '操作失败';
}

async function safe<T>(work: () => Promise<T>, fallback: T): Promise<T> {
    try { return await work(); } catch { return fallback; }
}

async function getRestaurantRaw(): Promise<any> {
    const reply = await rpc('getRestaurant');
    return reply?.restaurant || null;
}

async function getRecipeRaw(): Promise<any> {
    return rpc('getAllRecipeProgress');
}

async function getEmployRaw(): Promise<any> {
    return rpc('getEmployOverview');
}

async function getStudyRaw(): Promise<any> {
    return rpc('getStudyDispatches');
}

async function getStaffCandidatesRaw(): Promise<any> {
    return rpc('getStaffCandidates', {});
}

async function getBuilderRaw(existingRestaurant?: any, useCache = false): Promise<any> {
    const restaurant = existingRestaurant || await getRestaurantRaw();
    const cachedLock = getLockedFeatureReason('build', !useCache);
    if (useCache && cachedLock) {
        return { restaurant, buildLocked: true, buildLockedReason: cachedLock, layoutSet: null, layoutSetError: '', layout: null, inventory: null, decorRewards: null, limits: null };
    }
    let layoutSetError = '';
    let buildLocked = false;
    let buildLockedReason = '';
    const fetchLayoutSet = async () => {
        try {
            return await rpc('getLayoutSet');
        } catch (error: any) {
            if (isFeatureLockedError(error, 'build')) {
                buildLocked = true;
                buildLockedReason = '装修功能尚未解锁，达到对应餐厅等级后自动开启';
                markFeatureLocked('build', buildLockedReason);
                return null;
            }
            if (String(error?.code || error?.message || '').includes('1020002')) {
                await new Promise(resolve => setTimeout(resolve, 600));
                try { return await rpc('getLayoutSet'); } catch (retryErr: any) {
                    if (isFeatureLockedError(retryErr, 'build')) {
                        buildLocked = true;
                        buildLockedReason = '装修功能尚未解锁，达到对应餐厅等级后自动开启';
                        markFeatureLocked('build', buildLockedReason);
                        return null;
                    }
                    layoutSetError = errText(retryErr);
                }
            } else {
                layoutSetError = errText(error);
            }
            return null;
        }
    };
    // 严格控制在网关并发上限 <= 3：分 2 批并行读取，大幅缩短装修页首次加载耗时
    const [set, inventory] = await Promise.all([
        fetchLayoutSet(),
        safe(async () => {
            try {
                return await rpc('getBuildInventory');
            } catch (error: any) {
                if (isFeatureLockedError(error, 'build')) {
                    buildLocked = true;
                    buildLockedReason = '装修功能尚未解锁，达到对应餐厅等级后自动开启';
                    markFeatureLocked('build', buildLockedReason);
                }
                return null;
            }
        }, null),
    ]);
    if (buildLocked) {
        return { restaurant, buildLocked: true, buildLockedReason, layoutSet: null, layoutSetError: '', layout: null, inventory: null, decorRewards: null, limits: null };
    }
    if (set || inventory) clearFeatureLocked('build');
    const active = toNum(set?.layout_set?.active_layout_id) || toNum(restaurant?.layout?.layout_id) || 1;
    const [layout, decorRewards, limits] = await Promise.all([
        active > 0 ? safe(() => rpc('getLayout', { layout_id: active }), null) : Promise.resolve(null),
        safe(() => rpc('getDecorLevelRewards'), null),
        safe(() => rpc('getFurnitureLimits', {}), null),
    ]);
    return { restaurant, buildLocked: false, buildLockedReason: '', layoutSet: set, layoutSetError, layout, inventory, decorRewards, limits };
}

function flattenActivityGroups(items: any[]): any[] {
    const out: any[] = [];
    for (const item of list(items)) {
        out.push(item);
        if (Array.isArray(item?.children)) out.push(...flattenActivityGroups(item.children));
    }
    return out;
}

function taskEventsFromReply(reply: any): any[] {
    return flattenActivityGroups(reply?.activities || []).map((group: any) => {
        const content = group?.activity || {};
        const task = group?.task;
        if (!task) return null;
        return {
            id: toNum(content.activity_id),
            name: String(content.name || ''),
            type: toNum(content.type),
            beginTime: toNum(content.begin_time),
            endTime: toNum(content.end_time),
            sortOrder: toNum(content.sort_order),
            tierPoints: toNum(task.tier_points),
            tasks: list(task.tasks).map((row: any) => ({
                taskId: toNum(row.task_id),
                progress: toNum(row.progress),
                target: toNum(row.target),
                status: toNum(row.status),
                desc: String(row.desc || ''),
                unlockDay: toNum(row.unlock_day),
                rewards: list(row.reward).map((x: any) => ({ id: toNum(x.id), count: toNum(x.count) })),
            })),
            tiers: list(task.tiers).map((row: any) => ({
                tierId: toNum(row.tier_id),
                threshold: toNum(row.threshold),
                status: toNum(row.status),
                rewards: list(row.reward).map((x: any) => ({ id: toNum(x.id), count: toNum(x.count) })),
            })),
        };
    }).filter(Boolean);
}

async function getActivityListReply(options: { force?: boolean } = {}): Promise<any> {
    const center = getActivityCenterMod();
    if (center && typeof center.getSceneActivityListRaw === 'function') {
        return center.getSceneActivityListRaw(3, options);
    }
    return rpcActivity('List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
}

async function getActivityTaskEvents(): Promise<any[]> {
    const reply = await getActivityListReply({ force: true });
    return taskEventsFromReply(reply);
}

function filterValidFriends(friends: any[]): any[] {
    const selfGid = toNum(getUserState()?.gid);
    return list(friends).filter((friend: any) => {
        const gid = toNum(friend?.gid);
        if (!gid) return false;
        if (selfGid > 0 && gid === selfGid) return false;
        if (friend?.blocked || friend?.is_blocked) return false;
        return true;
    });
}

/**
 * 系统分配好友的 open_id 为短标识（短于 16 位，普通微信好友为 28 位），
 * 进场与偷师/互动接口需携带 host_type=1；普通好友使用 host_type=0。
 */
function restaurantFriendHostType(friend: any): number {
    const openId = String(friend?.open_id ?? friend?.openId ?? '').trim();
    return openId.length > 0 && openId.length < 16 ? 1 : 0;
}

function enrichFriendRow(friend: any): any {
    if (!friend || typeof friend !== 'object') return friend;
    const gid = toNum(friend.gid);
    if (!gid) return friend;
    const cached = profileCache.getFriendProfile(gid);
    const name = profileCache.getFriendDisplayName(gid, friend.name);
    const remark = String(friend.remark || '').trim() || cached?.remark || '';
    const avatarUrl = String(friend.avatar_url ?? friend.avatarUrl ?? '').trim() || cached?.avatarUrl || '';
    if (name && name !== friend.name) friend.name = name;
    if (remark && remark !== friend.remark) friend.remark = remark;
    if (avatarUrl && !friend.avatar_url) friend.avatar_url = avatarUrl;
    return friend;
}

async function fetchRestaurantFriendsReply(toPlain: boolean): Promise<any[]> {
    const mapReply = (reply: any) => {
        if (!toPlain) return extractReplyFriends(reply);
        const plainReply = types.GetAllFriendsReply.toObject(reply, { longs: Number, enums: Number, defaults: true, arrays: true, objects: true });
        return extractReplyFriends(plainReply);
    };
    const finalize = (rawFriends: any[]) => {
        const valid = filterValidFriends(rawFriends);
        profileCache.recordFriendProfiles(valid);
        lastRestaurantFriendsCount = valid.filter((friend: any) => friend?.restaurant).length;
        return valid.map(enrichFriendRow);
    };
    if (CONFIG.platform === 'qq') {
        const selfGid = toNum(getUserState()?.gid);
        let gids = normalizeFriendGids(getKnownFriendGids()).filter((gid: number) => gid !== selfGid);
        if (!gids.length) {
            await safe(() => syncKnownFriendGidsFromRecentVisitors(false, 'low'), undefined);
            gids = normalizeFriendGids(getKnownFriendGids()).filter((gid: number) => gid !== selfGid);
        }
        if (!gids.length) return [];
        const rows: any[] = [];
        for (let i = 0; i < gids.length; i += QQ_FRIEND_LIST_BATCH_SIZE) {
            const batch = gids.slice(i, i + QQ_FRIEND_LIST_BATCH_SIZE);
            const body = types.GetGameFriendsRequest.encode(types.GetGameFriendsRequest.create({
                gids: batch.map((gid: number) => toLong(gid)),
                global_scene_id: 3,
            })).finish();
            const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetGameFriends', body);
            const reply = types.GetAllFriendsReply.decode(replyBody);
            rows.push(...mapReply(reply));
        }
        return finalize(dedupeFriendsByGid(rows));
    }
    const body = types.GetAllFriendsRequest.encode(types.GetAllFriendsRequest.create({ global_scene_id: 3 })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.friendpb.FriendService', 'GetAll', body);
    const reply = types.GetAllFriendsReply.decode(replyBody);
    return finalize(mapReply(reply));
}

async function getFriendsRaw(): Promise<any[]> {
    return fetchRestaurantFriendsReply(false);
}

async function getFriendsPlain(): Promise<any[]> {
    return fetchRestaurantFriendsReply(true);
}

function levelInfo(level: number) {
    return cfg.getRestaurantLevelInfo(level) || {};
}

function recipeList(overview: any): any[] {
    const recipes = overview?.recipes || {};
    const entries = Array.isArray(recipes) ? recipes : Object.values(recipes);
    return entries.map((row: any) => row).filter(Boolean);
}

function dishCoinAmountFromText(text: any): number {
    const rows = cfg.parseRestaurantCosts(text);
    const coin = rows.find((entry: any) => Number(entry?.id) === 1034);
    return coin ? Math.max(0, toNum(coin.count)) : 0;
}

function decorateDish(row: any, progress?: any, restaurantLevel = 0) {
    const idle = cfg.getRestaurantDish(toNum(row?.dish_id));
    const isSide = idle?.dish_type === '配餐';
    const recyclePrice = dishCoinAmountFromText(idle?.recycle_price);
    const requiredLevel = toNum(String(idle?.cond || '').match(/餐厅等级\s*[:：]\s*(\d+)/)?.[1] || 0);
    // 配餐不通过试配/研发解锁，服务端 recipe_state 恒为 0；按餐厅等级换算为 2(已解锁) / 3(等级不足)
    const levelUnlocked = isSide
        ? (restaurantLevel > 0 ? (requiredLevel <= 0 || restaurantLevel >= requiredLevel) : false)
        : undefined;
    const state = isSide
        ? (levelUnlocked ? 2 : 3)
        : (progress ? toNum(progress.recipe_state) : 0);
    return {
        dishId: toNum(row?.dish_id),
        name: idle?.name || `菜品 #${toNum(row?.dish_id)}`,
        type: idle?.dish_type || '',
        cuisineId: toNum(idle?.cuisine_id),
        description: idle?.description || '',
        exp: toNum(idle?.exp),
        diningTime: toNum(idle?.dining_time),
        cookTime: toNum(idle?.cook_time),
        cond: idle?.cond || '',
        requiredLevel,
        ...(levelUnlocked !== undefined ? { levelUnlocked } : {}),
        buyPrice: idle?.buy_price || '',
        sellPrice: idle?.sell_price || '',
        recyclePrice,
        recyclable: recyclePrice > 0,
        researchCost: idle?.research_cost || '',
        ingredientCount: toNum(idle?.ingredient_count),
        candidateIngredients: String(idle?.candidate_ingredients || ''),
        hintCost: idle?.hint_cost || '',
        proficiencyCap: toNum(idle?.proficiency_cap),
        recipeState: state,
        proficiency: toNum(progress?.proficiency),
        hasRedDot: !!progress?.has_red_dot,
        learnSource: toNum(progress?.learn_source),
        researchProgress: progress?.research_progress ? {
            startAtMs: toNum(progress.research_progress.start_at_ms),
            durationMs: toNum(progress.research_progress.duration_ms),
            endAtMs: toNum(progress.research_progress.end_at_ms),
            popupUnshown: !!progress.research_progress.popup_unshown,
        } : null,
        trialProgress: progress?.trial_progress || null,
    };
}

function dishCatalog(overview: any, restaurantLevel = 0) {
    const progressMap = new Map<number, any>();
    for (const p of recipeList(overview)) progressMap.set(toNum(p.dish_id), p);
    return cfg.dishes.map((row: any) => decorateDish(row, progressMap.get(toNum(row.dish_id)), restaurantLevel));
}

function isRestaurantCreated(restaurant: any): boolean {
    if (!restaurant) return false;
    const profile = restaurant.profile || {};
    return toNum(profile.level) > 0 || String(profile.name || '').trim().length > 0;
}

async function getRecipesData(sceneRestaurant?: any, useCache = false): Promise<any> {
    const restaurant = sceneRestaurant || (useCache ? getFreshCache('restaurant') : undefined) || await getRestaurantRaw();
    setFreshCache('restaurant', restaurant);
    if (!isRestaurantCreated(restaurant)) {
        return {
            exists: false,
            overview: null,
            slots: { main_slot: [], side_slot: [] },
            cuisineId: 0,
            cuisine: null,
            cuisineChangesUsed: 0,
            settings: null,
            dishes: dishCatalog({ recipes: {} }),
            cuisines: cfg.cuisines,
            roles: cfg.roles,
        };
    }
    const overview = (useCache ? getFreshCache('recipe') : undefined) || await getRecipeRaw();
    setFreshCache('recipe', overview);
    const restaurantLevel = toNum(restaurant?.profile?.level);
    return {
        exists: true,
        overview: plain('RecipeProgressOverview', overview),
        slots: restaurant?.dish_slots ? plain('DishSlots', restaurant.dish_slots) : { main_slot: [], side_slot: [] },
        cuisineId: toNum(overview?.cuisine_id),
        cuisine: cfg.getRestaurantCuisine(toNum(overview?.cuisine_id)) || null,
        cuisineChangesUsed: toNum(overview?.cuisine_changes_used),
        settings: overview?.settings || null,
        dishes: dishCatalog(overview, restaurantLevel),
        cuisines: cfg.cuisines,
        roles: cfg.roles,
    };
}

async function getStaffData(sceneRestaurant?: any, useCache = false): Promise<any> {
    const restaurant = sceneRestaurant || (useCache ? getFreshCache('restaurant') : undefined) || await getRestaurantRaw();
    setFreshCache('restaurant', restaurant);
    if (!isRestaurantCreated(restaurant)) {
        return {
            exists: false,
            staffLocked: false,
            staffLockedReason: '',
            overview: null,
            candidates: [],
            candidatesError: '',
            records: null,
            tiers: cfg.staffTiers,
            roles: cfg.roles,
            buffs: cfg.buffs,
            cuisines: cfg.cuisines,
        };
    }
    const lockedReason = getLockedFeatureReason('staff', !useCache);
    if (useCache && lockedReason) {
        return {
            exists: true,
            staffLocked: true,
            staffLockedReason: lockedReason,
            overview: null,
            candidates: [],
            candidatesError: '',
            records: null,
            tiers: cfg.staffTiers,
            roles: cfg.roles,
            buffs: cfg.buffs,
        };
    }
    let candidatesError = '';
    let staffLocked = false;
    let staffLockedReason = '';
    const lockMsg = '员工功能尚未解锁，达到对应餐厅等级后自动开启';
    const cachedEmploy = useCache ? getFreshCache('employ') : undefined;
    const cachedCandidates = useCache ? getFreshCache('staffCandidates') : undefined;
    const [overview, candidates] = await Promise.all([
        cachedEmploy !== undefined ? Promise.resolve(cachedEmploy) : getEmployRaw().catch((error: any) => {
            if (isFeatureLockedError(error, 'staff')) {
                staffLocked = true;
                staffLockedReason = lockMsg;
                markFeatureLocked('staff', lockMsg);
            }
            return null;
        }),
        cachedCandidates !== undefined ? Promise.resolve(cachedCandidates) : getStaffCandidatesRaw().catch((error: any) => {
            if (isFeatureLockedError(error, 'staff')) {
                staffLocked = true;
                staffLockedReason = lockMsg;
                markFeatureLocked('staff', lockMsg);
            } else {
                candidatesError = errText(error);
            }
            return null;
        }),
    ]);
    if (staffLocked) {
        return {
            exists: true,
            staffLocked: true,
            staffLockedReason,
            overview: null,
            candidates: [],
            candidatesError: '',
            records: null,
            tiers: cfg.staffTiers,
            roles: cfg.roles,
            buffs: cfg.buffs,
        };
    }
    if (overview || candidates) clearFeatureLocked('staff');
    if (overview) setFreshCache('employ', overview);
    if (candidates && cachedCandidates === undefined) setFreshCache('staffCandidates', candidates);
    const records = await safe(() => rpc('getEmploymentRecords'), null);
    const overviewPlain = plain('GetEmployOverviewResponse', overview);
    const candidatesPlain = plain('GetStaffCandidatesResponse', candidates)?.candidates || [];
    for (const staff of list(overviewPlain?.employer_state?.staffs)) {
        const gid = toNum(staff?.profile?.gid);
        if (gid > 0) {
            const resolved = profileCache.getFriendDisplayName(gid, staff?.profile?.name);
            if (resolved) staff.profile.name = resolved;
        }
    }
    for (const cand of candidatesPlain) {
        const gid = toNum(cand?.target?.gid);
        if (gid > 0) {
            const resolved = profileCache.getFriendDisplayName(gid, cand?.target?.name);
            if (resolved) cand.target.name = resolved;
        }
    }
    return {
        exists: true,
        staffLocked: false,
        staffLockedReason: '',
        overview: overviewPlain,
        candidates: candidatesPlain,
        candidatesError,
        records: records ? plain('GetEmploymentRecordsResponse', records) : null,
        tiers: cfg.staffTiers,
        roles: cfg.roles,
        buffs: cfg.buffs,
    };
}

async function getBuildData(sceneRestaurant?: any, useCache = false): Promise<any> {
    const restaurant = sceneRestaurant || await getRestaurantRaw();
    if (!isRestaurantCreated(restaurant)) {
        return {
            exists: false,
            buildLocked: false,
            buildLockedReason: '',
            layoutSet: null,
            layoutSetError: '',
            layout: null,
            inventory: null,
            decorRewards: null,
            limits: null,
            score: null,
            expansion: null,
            furniture: cfg.furniture,
            furnitureSkins: cfg.furnitureSkins,
            furnitureTypeNames: cfg.FURNITURE_TYPE_NAMES,
            furnitureLevels: cfg.furnitureLevels,
            furnitureLevelNeeds: cfg.furnitureLevelNeeds,
            expansions: cfg.expansions,
            schemes: cfg.layoutSchemes,
            layoutSlots: cfg.layoutSlots,
            slots: cfg.layoutSchemes.map((row: any) => row.slot),
            cuisines: cfg.cuisines,
            roles: cfg.roles,
        };
    }
    const raw = await getBuilderRaw(restaurant, useCache);
    if (raw.buildLocked) {
        return {
            exists: true,
            buildLocked: true,
            buildLockedReason: raw.buildLockedReason || '装修功能尚未解锁，达到对应餐厅等级后自动开启',
            layoutSet: null,
            layoutSetError: '',
            layout: null,
            inventory: null,
            decorRewards: null,
            limits: null,
            score: raw.restaurant?.score ? plain('DecorScore', raw.restaurant.score) : null,
            expansion: raw.restaurant?.expansion ? plain('Expansion', raw.restaurant.expansion) : null,
            furniture: cfg.furniture,
            furnitureSkins: cfg.furnitureSkins,
            furnitureTypeNames: cfg.FURNITURE_TYPE_NAMES,
            furnitureLevels: cfg.furnitureLevels,
            furnitureLevelNeeds: cfg.furnitureLevelNeeds,
            expansions: cfg.expansions,
            schemes: cfg.layoutSchemes,
            layoutSlots: cfg.layoutSlots,
            slots: cfg.layoutSchemes.map((row: any) => row.slot),
        };
    }
    const inventory = raw.inventory ? plain('GetBuildInventoryReply', raw.inventory) : null;
    const layoutPlain = raw.layout ? plain('GetLayoutReply', raw.layout) : null;
    const layoutSetPlain = raw.layoutSet
        ? plain('GetLayoutSetReply', raw.layoutSet)
        : { layout_set: { active_layout_id: 0, briefs: [] }, products: [], expansion: null };
    const activeLayoutObj = layoutPlain?.layout || (raw.restaurant?.layout ? plain('Layout', raw.restaurant.layout) : null);
    if (activeLayoutObj && (!Array.isArray(layoutSetPlain?.layout_set?.briefs) || layoutSetPlain.layout_set.briefs.length === 0)) {
        const lid = toNum(activeLayoutObj.layout_id) || 1;
        layoutSetPlain.layout_set = {
            active_layout_id: lid,
            briefs: [{
                layout_id: lid,
                name: String(activeLayoutObj.name || `布局方案 ${lid}`),
                active: true,
                has_saved_layout: Boolean(activeLayoutObj.has_saved_layout ?? true),
                last_save_at: toNum(activeLayoutObj.last_save_at),
                version: toNum(activeLayoutObj.version) || 1,
            }],
        };
    }
    return {
        exists: true,
        buildLocked: false,
        buildLockedReason: '',
        layoutSet: layoutSetPlain,
        layoutSetError: raw.layoutSetError || '',
        layout: layoutPlain,
        inventory,
        decorRewards: raw.decorRewards ? plain('GetDecorLevelRewardsReply', raw.decorRewards) : null,
        limits: raw.limits ? plain('GetFurnitureLimitsReply', raw.limits) : null,
        score: raw.restaurant?.score ? plain('DecorScore', raw.restaurant.score) : null,
        expansion: raw.restaurant?.expansion ? plain('Expansion', raw.restaurant.expansion) : null,
        furniture: cfg.furniture,
        furnitureSkins: cfg.furnitureSkins,
        furnitureTypeNames: cfg.FURNITURE_TYPE_NAMES,
        furnitureLevels: cfg.furnitureLevels,
        furnitureLevelNeeds: cfg.furnitureLevelNeeds,
        expansions: cfg.expansions,
        schemes: cfg.layoutSchemes,
        layoutSlots: cfg.layoutSlots,
        slots: cfg.layoutSchemes.map((row: any) => row.slot),
    };
}

function enrichStudyRecords(records: any[], friends: any[], recipeOverview: any): any[] {
    const friendByGid = new Map<number, any>();
    for (const f of list(friends)) {
        const gid = toNum(f?.gid);
        if (gid > 0) friendByGid.set(gid, f);
    }
    const progressMap = new Map<number, any>();
    for (const p of recipeList(recipeOverview)) {
        const dishId = toNum(p?.dish_id);
        if (dishId > 0) progressMap.set(dishId, p);
    }
    const nowSec = getServerTimeSec();
    return list(records).map((rec: any) => {
        const hostGid = toNum(rec?.host_gid);
        const dishId = toNum(rec?.dish_id);
        const state = toNum(rec?.state);
        const friend = friendByGid.get(hostGid);
        const cached = profileCache.getFriendProfile(hostGid);
        const hostName = String(
            friend?.remark || friend?.name || profileCache.getFriendDisplayName(hostGid, rec?.host_name) || '',
        ).trim();
        const hostAvatarUrl = String(friend?.avatar_url || friend?.avatarUrl || cached?.avatarUrl || '').trim();
        const dishCfg = cfg.getRestaurantDish(dishId);
        const dishProgress = progressMap.get(dishId);
        const dishProficiency = toNum(dishProgress?.proficiency);
        const proficiencyCap = toNum(dishCfg?.proficiency_cap);
        const gained = toNum(rec?.gained_proficiency);
        const pending = toNum(rec?.pending_proficiency);
        const expected = toNum(rec?.expected_proficiency);
        const planSec = toNum(rec?.plan_study_sec);
        const startAt = toNum(rec?.start_at);
        const learnedSec = toNum(rec?.learned_sec);
        const elapsedSec = state === 1
            ? Math.min(planSec || Infinity, Math.max(learnedSec, startAt > 0 ? Math.max(0, nowSec - startAt) : learnedSec))
            : learnedSec;
        const remainingSec = state === 1 && planSec > 0 ? Math.max(0, planSec - elapsedSec) : 0;
        let liveProficiency = pending > 0 ? pending : gained;
        if (state === 1 && liveProficiency <= 0 && expected > 0 && planSec > 0) {
            liveProficiency = Math.min(expected, Math.floor((elapsedSec / planSec) * expected));
        }
        const rawAccumulated = state === 1 || state === 2
            ? dishProficiency + liveProficiency
            : Math.max(dishProficiency, gained);
        const accumulatedProficiency = proficiencyCap > 0 ? Math.min(proficiencyCap, rawAccumulated) : rawAccumulated;
        return {
            ...rec,
            hostName,
            hostAvatarUrl,
            dishProficiency,
            proficiencyCap,
            liveProficiency,
            accumulatedProficiency,
            elapsedSec: Number.isFinite(elapsedSec) ? Math.floor(elapsedSec) : 0,
            remainingSec: Math.floor(remainingSec),
        };
    });
}

function enrichHostLearners(hostLearnersPlain: any, friends: any[]): any {
    if (!hostLearnersPlain || !Array.isArray(hostLearnersPlain.learners)) return hostLearnersPlain;
    const friendByGid = new Map<number, any>();
    for (const f of list(friends)) {
        const gid = toNum(f?.gid);
        if (gid > 0) friendByGid.set(gid, f);
    }
    return {
        ...hostLearnersPlain,
        learners: hostLearnersPlain.learners.map((learner: any) => {
            const gid = toNum(learner?.learner_gid || learner?.profile?.gid);
            const friend = friendByGid.get(gid);
            const resolvedName = String(
                friend?.remark || friend?.name || profileCache.getFriendDisplayName(gid, learner?.profile?.name) || '',
            ).trim();
            if (resolvedName && learner?.profile) {
                return { ...learner, profile: { ...learner.profile, name: resolvedName } };
            }
            if (resolvedName) {
                return { ...learner, profile: { gid, name: resolvedName } };
            }
            return learner;
        }),
    };
}

function decorateFriendBuffs(buffs: any[]): Array<{ type: number; grade: number; name: string; effectValue: number; scopeRole: number }> {
    return list(buffs).map((buff: any) => {
        const type = toNum(buff?.type);
        const grade = Math.max(1, toNum(buff?.grade) || 1);
        const meta = type > 0 ? cfg.getRestaurantBuff(type) : undefined;
        const name = String(buff?.name || meta?.name || (type > 0 ? `特长 #${type}` : '')).trim();
        return {
            type,
            grade,
            name,
            effectValue: toNum(buff?.effect_value),
            scopeRole: toNum(buff?.scope_role),
        };
    }).filter((entry) => entry.name.length > 0);
}

async function getStudyData(sceneRestaurant?: any): Promise<any> {
    const restaurant = sceneRestaurant || await getRestaurantRaw();
    if (!isRestaurantCreated(restaurant)) {
        return {
            exists: false,
            records: [],
            hostLearners: null,
            friends: [],
            dishes: dishCatalog({ recipes: {} }),
            cuisines: cfg.cuisines,
            roles: cfg.roles,
        };
    }
    const cachedEmploy = getFreshCache('employ');
    const cachedCandidates = getFreshCache('staffCandidates');
    const [dispatches, hostLearners, employOverview, staffCandidates] = await Promise.all([
        safe(getStudyRaw, null),
        safe(() => rpc('getHostLearners'), null),
        cachedEmploy !== undefined ? Promise.resolve(cachedEmploy) : safe(getEmployRaw, null),
        cachedCandidates !== undefined ? Promise.resolve(cachedCandidates) : safe(getStaffCandidatesRaw, null),
    ]);
    if (employOverview && cachedEmploy === undefined) setFreshCache('employ', employOverview);
    if (staffCandidates && cachedCandidates === undefined) setFreshCache('staffCandidates', staffCandidates);
    const [friends, overview] = await Promise.all([
        safe(getFriendsPlain, []),
        safe(getRecipeRaw, null),
    ]);
    const employedByGid = new Map<number, { status: 'employed'; job: number; expireAt: number; buffs: any[] }>();
    for (const staff of list(plain('GetEmployOverviewResponse', employOverview)?.employer_state?.staffs)) {
        const gid = toNum(staff?.profile?.gid);
        if (gid > 0) {
            employedByGid.set(gid, {
                status: 'employed',
                job: toNum(staff?.job),
                expireAt: toNum(staff?.end_at ?? staff?.expire_at),
                buffs: decorateFriendBuffs(staff?.buffs),
            });
        }
    }
    const candidateByGid = new Map<number, { status: 'available' | 'working_elsewhere' | 'cooldown'; state: number; workingJob: number; buffs: any[] }>();
    for (const cand of list(plain('GetStaffCandidatesResponse', staffCandidates)?.candidates)) {
        const gid = toNum(cand?.target?.gid);
        if (gid <= 0) continue;
        const state = toNum(cand?.state);
        const status = state === 1 ? 'available' : state === 2 ? 'working_elsewhere' : 'cooldown';
        candidateByGid.set(gid, {
            status,
            state,
            workingJob: toNum(cand?.working_job),
            buffs: decorateFriendBuffs(cand?.buffs),
        });
    }
    const rawRecords = plain('GetStudyDispatchesReply', dispatches)?.records || [];
    const records = enrichStudyRecords(rawRecords, friends, overview);
    const hostLearnersPlain = hostLearners ? enrichHostLearners(plain('GetHostLearnersReply', hostLearners), friends) : null;
    return {
        exists: true,
        records,
        hostLearners: hostLearnersPlain,
        friends: friends.map((friend: any) => {
            const gid = toNum(friend.gid);
            const staffInfo = employedByGid.get(gid) || candidateByGid.get(gid) || null;
            return {
                gid,
                name: String(friend.name || ''),
                remark: String(friend.remark || ''),
                avatarUrl: String(friend.avatar_url || ''),
                hostType: restaurantFriendHostType(friend),
                staffInfo,
                restaurant: friend.restaurant ? {
                    name: friend.restaurant.restaurant?.name || '',
                    level: toNum(friend.restaurant.restaurant?.level),
                    exp: toNum(friend.restaurant.restaurant?.exp),
                    coin: toNum(friend.restaurant.restaurant?.coin),
                    canStudy: !!friend.restaurant.study?.can_study,
                    receptionFree: toNum(friend.restaurant.study?.reception_free),
                    canSocial: !!friend.restaurant.social?.can_social,
                    canMooch: !!friend.restaurant.social?.can_mooch,
                    canCleanTrash: !!friend.restaurant.social?.can_clean_trash,
                } : null,
            };
        }).filter((friend: any) => friend.restaurant),
        dishes: dishCatalog(overview, toNum(restaurant?.profile?.level)),
    };
}

function mapRewardList(items: any): any[] {
    return list(items).map((x: any) => ({
        id: toNum(x.id),
        count: toNum(x.count),
        name: getItemById(toNum(x.id))?.name || `物品 #${toNum(x.id)}`,
        image: getItemImageById(toNum(x.id)) || '',
    }));
}

function mapGrowthFundTier(tier: any, context: { groupId?: number; groupUnlocked?: boolean; fundUnlocked?: boolean } = {}): any {
    const groupId = toNum(tier?.group_id) || toNum(context.groupId);
    const state = toNum(tier?.state);
    const freeClaimed = !!tier?.free_claimed;
    const premiumClaimed = !!(tier?.premium_claimed ?? tier?.paid_claimed);
    const freeRewards = mapRewardList(tier?.free_rewards || tier?.free_reward);
    const rewards = mapRewardList(tier?.reward);
    const conditions = list(tier?.conditions).map((cond: any) => ({
        type: String(cond?.type || ''),
        current: toNum(cond?.current_value),
        target: toNum(cond?.target_value),
        reached: !!cond?.reached,
    }));
    const reached = !!tier?.reached
        || state === 2
        || state === 3
        || (conditions.length > 0 && conditions.every((c: any) => c.reached));
    const hasFreeAvailable = freeRewards.length > 0 && !freeClaimed;
    const paidUnlocked = context.groupUnlocked !== undefined ? context.groupUnlocked : !!context.fundUnlocked;
    const hasPaidAvailable = rewards.length > 0 && paidUnlocked && !premiumClaimed;
    const serverExplicitClaimable = typeof tier?.claimable === 'boolean' ? tier.claimable : null;
    const claimable = serverExplicitClaimable !== null
        ? serverExplicitClaimable
        : (state === 2 && (hasFreeAvailable || hasPaidAvailable || (!freeRewards.length && !rewards.length)));
    return {
        tierId: toNum(tier?.tier_id),
        groupId,
        groupUnlocked: paidUnlocked,
        state,
        claimable,
        freeCanClaim: claimable && hasFreeAvailable,
        paidCanClaim: claimable && hasPaidAvailable,
        reached,
        freeClaimed,
        premiumClaimed,
        conditions,
        threshold: conditions[0]?.target || 0,
        freeRewards,
        rewards,
    };
}

function mapGrowthTrackTier(tier: any, context: { groupId: number; groupUnlocked?: boolean; fundUnlocked?: boolean }): any {
    const groupId = toNum(tier?.group_id) || toNum(context.groupId);
    const freeTrack = groupId === 1 || groupId === 0;
    const state = toNum(tier?.state);
    const freeClaimed = !!tier?.free_claimed;
    const paidClaimed = !!(tier?.premium_claimed ?? tier?.paid_claimed);
    const rewardField = mapRewardList(tier?.reward);
    const freeRewardField = mapRewardList(tier?.free_rewards || tier?.free_reward);
    // 官方双轨结构：group 1(免费) 与 group 2(进阶) 均以 reward(3) 承载该轨道奖励，免费轨仅在 reward 为空时兼容旧字段 free_reward
    const trackRewards = rewardField.length ? rewardField : (freeTrack ? freeRewardField : []);
    const claimed = freeTrack ? (freeClaimed || paidClaimed) : paidClaimed;
    const conditions = list(tier?.conditions).map((cond: any) => ({
        type: String(cond?.type || ''),
        current: toNum(cond?.current_value),
        target: toNum(cond?.target_value),
        reached: !!cond?.reached,
    }));
    const reached = !!tier?.reached
        || state === 2
        || state === 3
        || (conditions.length > 0 && conditions.every((c: any) => c.reached));
    const paidUnlocked = context.groupUnlocked !== undefined ? context.groupUnlocked : !!context.fundUnlocked;
    const groupLocked = !freeTrack && !paidUnlocked;
    const canClaim = !groupLocked && reached && trackRewards.length > 0 && !claimed;
    return {
        tierId: toNum(tier?.tier_id),
        groupId,
        track: freeTrack ? 'free' : 'paid',
        groupUnlocked: freeTrack ? true : paidUnlocked,
        state,
        reached,
        freeClaimed,
        premiumClaimed: paidClaimed,
        claimed,
        trackRewards,
        freeRewards: freeTrack ? trackRewards : [],
        rewards: freeTrack ? [] : trackRewards,
        claimable: canClaim,
        freeCanClaim: freeTrack && canClaim,
        paidCanClaim: !freeTrack && canClaim,
        conditions,
        threshold: conditions[0]?.target || 0,
    };
}

function mergeGrowthTrackTiers(entries: any[]): any[] {
    const lanes = new Map<number, { free?: any; paid?: any }>();
    for (const entry of entries) {
        const tierId = toNum(entry?.tierId);
        if (!tierId) continue;
        const pair = lanes.get(tierId) || {};
        if (entry.track === 'paid') {
            if (!pair.paid) pair.paid = entry;
        } else if (!pair.free) {
            pair.free = entry;
        }
        lanes.set(tierId, pair);
    }
    return Array.from(lanes.entries()).map(([tierId, pair]) => {
        const free = pair.free;
        const paid = pair.paid;
        const ref = free || paid;
        const freeCanClaim = !!free?.claimable;
        const paidCanClaim = !!paid?.claimable;
        const claimable = freeCanClaim || paidCanClaim;
        return {
            tierId,
            groupId: free?.groupId ?? paid?.groupId ?? 0,
            groupUnlocked: paid ? !!paid.groupUnlocked : !!free?.groupUnlocked,
            state: ref?.state ?? 0,
            reached: !!(free?.reached || paid?.reached),
            freeClaimed: !!free?.claimed,
            premiumClaimed: !!paid?.claimed,
            freeRewards: free?.trackRewards || [],
            rewards: paid?.trackRewards || [],
            freeCanClaim,
            paidCanClaim,
            claimable,
            conditions: ref?.conditions || [],
            threshold: ref?.threshold || 0,
        };
    }).sort((a: any, b: any) => a.tierId - b.tierId);
}

function growthFundsFromReply(reply: any): any[] {
    return flattenActivityGroups(reply?.activities || []).map((group: any) => {
        const fund = group?.growth_fund;
        if (!fund) return null;
        const content = group.activity || {};
        const fundUnlocked = !!fund.unlocked;
        const groupUnlockedById = new Map<number, boolean>();
        const groups = list(fund.groups).map((g: any) => {
            const gid = toNum(g?.group_id);
            const unlocked = !!g?.unlocked;
            if (gid > 0) groupUnlockedById.set(gid, unlocked);
            return {
                groupId: gid,
                unlocked,
                level: toNum(g?.level),
                hasClaimable: !!g?.has_claimable_reward,
                tiers: list(g?.tiers)
                    .map((tier: any) => mapGrowthTrackTier(tier, { groupId: gid, groupUnlocked: unlocked, fundUnlocked }))
                    .sort((a: any, b: any) => a.tierId - b.tierId),
            };
        });
        const trackTiers = groups.flatMap((g: any) => g.tiers);
        const legacyTiers = list(fund.tiers).map((tier: any) => {
            const gid = toNum(tier?.group_id);
            return mapGrowthFundTier(tier, {
                groupId: gid,
                groupUnlocked: groupUnlockedById.has(gid) ? groupUnlockedById.get(gid) : undefined,
                fundUnlocked,
            });
        }).sort((a: any, b: any) => a.groupId - b.groupId || a.tierId - b.tierId);
        // 优先使用官方 groups 双轨映射，仅在服务端未返回 groups 档位时回退顶层 legacy tiers
        const tiers = trackTiers.length ? mergeGrowthTrackTiers(trackTiers) : legacyTiers;
        const freeGroup = groups.find((g: any) => g.groupId === 1) || groups[0];
        const paidUnlocked = groups.some((g: any) => g.groupId !== 1 && g.groupId !== 0 && g.unlocked);
        const scoreItemId = toNum(fund.score_item_id);
        return {
            id: toNum(content.activity_id),
            groupId: toNum(content.group_id) || toNum(content.activity_id),
            name: String(content.name || '') || '爆单计划',
            beginTime: toNum(content.begin_time),
            endTime: toNum(content.end_time),
            unlocked: fundUnlocked || paidUnlocked,
            level: freeGroup?.level || toNum(fund.level) || groups.find((g: any) => g.level > 0)?.level || 0,
            score: toNum(fund.score),
            scoreItemId,
            scoreItemName: scoreItemId ? (getItemById(scoreItemId)?.name || '') : '',
            unlockCost: list(fund.unlock_cost).map((x: any) => ({
                id: toNum(x.id),
                count: toNum(x.count),
                name: getItemById(toNum(x.id))?.name || `物品 #${toNum(x.id)}`,
                image: getItemImageById(toNum(x.id)) || '',
            })),
            groups,
            tiers,
        };
    }).filter(Boolean);
}

function inviteGiftsFromReply(reply: any): any[] {
    return flattenActivityGroups(reply?.activities || []).map((group: any) => {
        const gift = group?.invite_gift;
        if (!gift) return null;
        const content = group.activity || {};
        return {
            id: toNum(content.activity_id),
            name: String(content.name || ''),
            beginTime: toNum(content.begin_time),
            endTime: toNum(content.end_time),
            validInvites: toNum(gift.valid_invites),
            tiers: list(gift.tiers).map((tier: any) => ({
                tierId: toNum(tier.tier_id),
                requiredInvites: toNum(tier.required_invites),
                status: toNum(tier.status),
                progress: toNum(tier.progress),
                claimable: toNum(tier.status) === 1,
                rewards: list(tier.reward).map((x: any) => ({
                    id: toNum(x.id),
                    count: toNum(x.count),
                    name: getItemById(toNum(x.id))?.name || `物品 #${toNum(x.id)}`,
                    image: getItemImageById(toNum(x.id)) || '',
                })),
            })),
        };
    }).filter(Boolean);
}

async function getGrowthFundEvents(): Promise<any[]> {
    const reply = await getActivityListReply();
    return growthFundsFromReply(reply);
}

async function getInviteGiftEvents(): Promise<any[]> {
    const reply = await getActivityListReply();
    return inviteGiftsFromReply(reply);
}

async function getEventsData(): Promise<any> {
    const reply = await safe(getActivityListReply, null);
    const events = reply ? taskEventsFromReply(reply) : [];
    const growthFunds = reply ? growthFundsFromReply(reply) : [];
    const inviteEvents = reply ? inviteGiftsFromReply(reply) : [];
    const rewardsMeta = new Map<number, any>();
    for (const event of events) {
        for (const row of [...(event.tasks || []), ...(event.tiers || [])]) {
            for (const reward of row.rewards || []) {
                if (!rewardsMeta.has(reward.id)) {
                    rewardsMeta.set(reward.id, {
                        id: reward.id,
                        name: getItemById(reward.id)?.name || `物品 #${reward.id}`,
                        image: getItemImageById(reward.id) || '',
                    });
                }
            }
        }
    }
    const decorated = events.map((event: any) => ({
        ...event,
        tasks: event.tasks.map((row: any) => ({ ...row, rewards: row.rewards.map((x: any) => ({ ...x, ...rewardsMeta.get(x.id) })) })),
        tiers: event.tiers.map((row: any) => ({ ...row, rewards: row.rewards.map((x: any) => ({ ...x, ...rewardsMeta.get(x.id) })) })),
    }));
    return { events: decorated, growthFunds, inviteEvents };
}

function extractRestaurantCurrencies(items: any[]): { foodCoin: number; chefTicket: number; diamond: number; clockSeconds: number; seenIds: Set<number> } {
    let foodCoin = 0;
    let chefTicket = 0;
    let diamond = 0;
    let clockSeconds = 0;
    const seenIds = new Set<number>();
    for (const item of items) {
        const id = toNum(item?.id ?? item?.item_id);
        const count = toNum(item?.count);
        if (!id) continue;
        seenIds.add(id);
        if (id === 1034) foodCoin += count;
        else if (id === 1036) chefTicket += count;
        else if (id === 1004) diamond += count;
        else if (id === 1035) clockSeconds += count;
    }
    return { foodCoin, chefTicket, diamond, clockSeconds, seenIds };
}

async function readRestaurantCurrencies(scene3Reply?: any): Promise<{ foodCoin: number; chefTicket: number; diamond: number; clockSeconds: number }> {
    const reply = scene3Reply !== undefined ? scene3Reply : await safe(() => rpc('bag', { global_scene_id: 3 }), null);
    const scene3Items = reply
        ? [...(Array.isArray(reply.virtual_items) ? reply.virtual_items : []), ...(Array.isArray(reply.physical_items) ? reply.physical_items : [])]
        : [];
    const primary = extractRestaurantCurrencies(scene3Items);
    if (primary.seenIds.has(1004)) {
        cachedDiamondBalance = { value: primary.diamond, fetchedAt: Date.now() };
    }
    // 钻石(1004)为农牧餐共用货币；若场景 3 背包未返回 1004，优先复用 30 秒内缓存的钻石余额避免每次额外补拉农场背包
    if (!reply || !primary.seenIds.has(1004)) {
        if (reply && cachedDiamondBalance && Date.now() - cachedDiamondBalance.fetchedAt < DIAMOND_CACHE_TTL_MS) {
            return {
                foodCoin: primary.foodCoin,
                chefTicket: primary.chefTicket,
                diamond: cachedDiamondBalance.value,
                clockSeconds: primary.clockSeconds,
            };
        }
        const farmBagReply = await safe(() => warehouse.getBag(), null);
        const farmItems = farmBagReply ? warehouse.getBagItems(farmBagReply) : [];
        const fallback = extractRestaurantCurrencies(farmItems);
        if (fallback.seenIds.has(1004)) {
            cachedDiamondBalance = { value: fallback.diamond, fetchedAt: Date.now() };
        }
        if (!reply) {
            return {
                foodCoin: fallback.foodCoin,
                chefTicket: fallback.chefTicket,
                diamond: fallback.diamond,
                clockSeconds: fallback.clockSeconds,
            };
        }
        return {
            foodCoin: primary.seenIds.has(1034) ? primary.foodCoin : fallback.foodCoin,
            chefTicket: primary.seenIds.has(1036) ? primary.chefTicket : fallback.chefTicket,
            diamond: primary.seenIds.has(1004) ? primary.diamond : fallback.diamond,
            clockSeconds: primary.seenIds.has(1035) ? primary.clockSeconds : fallback.clockSeconds,
        };
    }
    return {
        foodCoin: primary.foodCoin,
        chefTicket: primary.chefTicket,
        diamond: primary.diamond,
        clockSeconds: primary.clockSeconds,
    };
}

async function getRestaurantItemBalance(itemId: number): Promise<number> {
    const targetId = toNum(itemId);
    if (!targetId) return 0;
    const reply = await safe(() => rpc('bag', { global_scene_id: 3 }), null);
    if (reply) {
        const all = [
            ...(Array.isArray(reply.virtual_items) ? reply.virtual_items : []),
            ...(Array.isArray(reply.physical_items) ? reply.physical_items : []),
        ];
        const matched = all.filter((item: any) => toNum(item?.id ?? item?.item_id) === targetId);
        if (matched.length) return matched.reduce((sum: number, item: any) => sum + toNum(item?.count), 0);
    }
    try {
        const bag = await warehouse.getBag();
        return warehouse.getBagItems(bag)
            .filter((item: any) => toNum(item.id) === targetId)
            .reduce((sum: number, item: any) => sum + toNum(item.count), 0);
    } catch {
        return 0;
    }
}

function mapRestaurantBagItems(bag: any[]): any[] {
    const useConfig = new Map<number, any>();
    for (const row of list(cfg.getRestaurantItemUseConfigs())) {
        if (String(row.scene || '').includes('餐厅')) useConfig.set(toNum(row.item_id), row);
    }
    const merged = new Map<number, any>();
    for (const item of bag) {
        const id = toNum(item?.id ?? item?.item_id);
        const count = toNum(item?.count);
        if (!id || count <= 0) continue;
        const config = useConfig.get(id);
        const info = getItemById(id);
        const scene = String(config?.scene || '');
        const canUse = Boolean(config && !scene.startsWith('好友'));
        const prev = merged.get(id);
        if (prev) {
            prev.count += count;
            continue;
        }
        merged.set(id, {
            itemId: id,
            uid: toNum(item?.uid),
            count,
            name: String(cfg.getRestaurantItemName(id, info?.name)),
            desc: String(info?.desc || ''),
            image: String(getItemImageById(id) || ''),
            useId: toNum(config?.id),
            effect: String(config?.effect || ''),
            scene,
            canUse,
        });
    }
    return [...merged.values()];
}

async function getRestaurantBagData(existingScene3Reply?: any): Promise<{ capacity: number; usedSlots: number; items: any[] }> {
    const reply = existingScene3Reply !== undefined ? existingScene3Reply : await safe(() => rpc('bag', { global_scene_id: 3 }), null);
    if (reply) {
        const physical = Array.isArray(reply.physical_items) ? reply.physical_items : [];
        const items = mapRestaurantBagItems(physical);
        return {
            capacity: toNum(reply.max_grid_num),
            usedSlots: toNum(reply.curr_grid_num) || items.length,
            items,
        };
    }
    // 兜底：若场景 3 背包接口不可用，回退过滤农场背包中的餐厅道具
    const fallbackReply = await safe(() => warehouse.getBag(), null);
    const bag = fallbackReply ? warehouse.getBagItems(fallbackReply) : [];
    const items = mapRestaurantBagItems(bag).filter((item: any) => item.useId > 0);
    return { capacity: 0, usedSlots: items.length, items };
}

async function getUsableItems(existingScene3Reply?: any): Promise<any[]> {
    const data = await getRestaurantBagData(existingScene3Reply);
    return data.items;
}

async function getOverviewData(sceneRestaurant?: any): Promise<any> {
    const restaurant = sceneRestaurant || await getRestaurantRaw();
    const created = isRestaurantCreated(restaurant);
    if (!created) {
        const [activityReply, scene3Bag] = await Promise.all([
            safe(getActivityListReply, null),
            safe(() => rpc('bag', { global_scene_id: 3 }), null),
        ]);
        const [tasksData, mallReply] = await Promise.all([
            safe(() => tasksService.getTasksData(), { growthTasks: [], dailyTasks: [], otherTasks: [], actives: [] }),
            safe(() => mallService.getMallList(8), null),
        ]);
        const currencies = await readRestaurantCurrencies(scene3Bag);
        const taskEvents = activityReply ? taskEventsFromReply(activityReply) : [];
        const growthFunds = activityReply ? growthFundsFromReply(activityReply) : [];
        const inviteEvents = activityReply ? inviteGiftsFromReply(activityReply) : [];
        const claimableEventsCount = taskEvents.reduce((sum, ev) => sum
            + ev.tasks.filter((t: any) => toNum(t.status) === 2).length
            + ev.tiers.filter((t: any) => toNum(t.status) === 2).length, 0)
            + growthFunds.reduce((sum, gf) => sum + gf.tiers.filter((t: any) => t.claimable).length, 0)
            + inviteEvents.reduce((sum, ig) => sum + ig.tiers.filter((t: any) => t.claimable).length, 0);
        const allTasks = [...(tasksData.growthTasks || []), ...(tasksData.dailyTasks || []), ...(tasksData.otherTasks || [])];
        const claimableTasksCount = allTasks.filter((t: any) => t.is_unlocked && !t.is_claimed && toNum(t.total_progress) > 0 && toNum(t.progress) >= toNum(t.total_progress)).length;
        const freeDailyGiftsCount = mallReply ? mallService.freeClaimableGoods(mallReply).length : 0;
        return {
            exists: false,
            status: toNum(restaurant?.status),
            serverTime: getServerTimeSec(),
            currencies,
            cuisines: cfg.cuisines,
            roles: cfg.roles,
            events: taskEvents.length + growthFunds.length + inviteEvents.length,
            claimableEventsCount,
            tasksSummary: {
                total: allTasks.length,
                claimable: claimableTasksCount,
            },
            freeDailyGiftsCount,
        };
    }
    // 网关前台班次安全并发上限为 3，这里按 2 路分批读取且不在概览页全量拉好友列表（改用缓存计数），将概览耗时从 12~16 步压到 4 批
    const [recipe, employ] = await Promise.all([
        safe(getRecipeRaw, null),
        safe(getEmployRaw, null),
    ]);
    const [study, activityReply] = await Promise.all([
        safe(getStudyRaw, null),
        safe(getActivityListReply, null),
    ]);
    const [scene3Bag, tasksData] = await Promise.all([
        safe(() => rpc('bag', { global_scene_id: 3 }), null),
        safe(() => tasksService.getTasksData(), { growthTasks: [], dailyTasks: [], otherTasks: [], actives: [] }),
    ]);
    const mallReply = await safe(() => mallService.getMallList(8), null);
    setFreshCache('restaurant', restaurant);
    if (recipe) setFreshCache('recipe', recipe);
    if (employ) setFreshCache('employ', employ);
    if (study) setFreshCache('study', study);
    if (scene3Bag) setFreshCache('scene3Bag', scene3Bag);
    if (tasksData) setFreshCache('tasksData', tasksData);
    if (mallReply) setFreshCache('mallList8', mallReply);
    const currencies = await readRestaurantCurrencies(scene3Bag);
    const usableItems = await safe(() => getUsableItems(scene3Bag), []);
    const taskEvents = activityReply ? taskEventsFromReply(activityReply) : [];
    const growthFunds = activityReply ? growthFundsFromReply(activityReply) : [];
    const inviteEvents = activityReply ? inviteGiftsFromReply(activityReply) : [];
    const claimableEventsCount = taskEvents.reduce((sum, ev) => sum
        + ev.tasks.filter((t: any) => toNum(t.status) === 2).length
        + ev.tiers.filter((t: any) => toNum(t.status) === 2).length, 0)
        + growthFunds.reduce((sum, gf) => sum + gf.tiers.filter((t: any) => t.claimable).length, 0)
        + inviteEvents.reduce((sum, ig) => sum + ig.tiers.filter((t: any) => t.claimable).length, 0);

    const allTasks = [...(tasksData.growthTasks || []), ...(tasksData.dailyTasks || []), ...(tasksData.otherTasks || [])];
    const claimableTasksCount = allTasks.filter((t: any) => t.is_unlocked && !t.is_claimed && toNum(t.total_progress) > 0 && toNum(t.progress) >= toNum(t.total_progress)).length;
    const freeDailyGiftsCount = mallReply ? mallService.freeClaimableGoods(mallReply).length : 0;

    const profile = restaurant.profile || {};
    const level = toNum(profile.level);
    const r = plain('Restaurant', restaurant);
    const offlineSettlement = rememberOfflineSettlement(r?.offline_settlement || restaurant?.offline_settlement);
    const friendsCount = lastRestaurantFriendsCount !== null
        ? lastRestaurantFriendsCount
        : profileCache.getCachedFriendGids().length;
    return {
        exists: true,
        status: toNum(restaurant.status),
        serverTime: getServerTimeSec(),
        restaurant: r,
        offlineSettlement,
        currencies,
        profile: {
            name: String(profile.name || ''),
            level,
            exp: toNum(profile.exp),
            nextExp: toNum(cfg.getRestaurantLevelInfo(level + 1)?.exp),
            currentExp: toNum(cfg.getRestaurantLevelInfo(level)?.exp),
            cuisineId: toNum(recipe?.cuisine_id ?? r.cuisine_id),
            cuisineName: cfg.getRestaurantCuisine(toNum(recipe?.cuisine_id ?? r.cuisine_id))?.name || '',
            characterId: toNum(profile.character_id),
            levelInfo: levelInfo(level),
            employeeLimit: toNum(levelInfo(level).employee_limit),
            baseWagePerHour: toNum(levelInfo(level).base_wage_per_hour),
        },
        recipe: recipe ? {
            cuisineId: toNum(recipe.cuisine_id),
            cuisineName: cfg.getRestaurantCuisine(toNum(recipe.cuisine_id))?.name || '',
            research: recipeList(recipe),
            dishes: dishCatalog(recipe, level),
        } : null,
        employ: employ ? plain('GetEmployOverviewResponse', employ) : null,
        study: study ? enrichStudyRecords(plain('GetStudyDispatchesReply', study).records || [], [], recipe) : [],
        events: taskEvents.length + growthFunds.length + inviteEvents.length,
        claimableEventsCount,
        tasksSummary: {
            total: allTasks.length,
            claimable: claimableTasksCount,
        },
        freeDailyGiftsCount,
        usableItemsCount: usableItems.reduce((sum: number, item: any) => sum + toNum(item.count), 0),
        friendsCount,
        dishes: dishCatalog(recipe || { recipes: {} }, level),
        staffs: r?.staffs || [],
        roles: cfg.roles,
    };
}

async function getMallData(sceneRestaurant?: any, useCache = false): Promise<any> {
    const restaurant = sceneRestaurant || (useCache ? getFreshCache('restaurant') : undefined) || await getRestaurantRaw();
    setFreshCache('restaurant', restaurant);
    const created = isRestaurantCreated(restaurant);
    const cachedBag = useCache ? getFreshCache('scene3Bag') : undefined;
    const currencies = await readRestaurantCurrencies(cachedBag);
    const balances = new Map<number, number>([
        [1034, currencies.foodCoin],
        [1036, currencies.chefTicket],
        [1004, currencies.diamond],
        [1035, currencies.clockSeconds],
    ]);
    const overview = await safe(() => mallService.getMallOverview(balances), { tabs: [] });
    return {
        exists: created,
        currencies,
        tabs: overview.tabs || [],
    };
}

function buildTasksPageData(tasksData: any, mallReply: any) {
    return {
        ...tasksData,
        freeDailyGifts: mallReply ? mallService.freeClaimableGoods(mallReply).map((g: any) => ({
            goodsId: toNum(g.goods_id),
            name: String(g.name || `礼包 #${toNum(g.goods_id)}`),
        })) : [],
    };
}

async function getPage(page: string, options: { force?: boolean } = {}): Promise<any> {
    const force = options?.force === true;
    if (force) invalidateRestaurantCache();

    // 20 秒整页与短读穿透：刚读取过的页面直接 0ms 返回（免切换场景、免排队锁）
    if (!force) {
        const cachedPage = pageCache.get(page);
        if (cachedPage && Date.now() - cachedPage.fetchedAt < READ_CACHE_TTL_MS) {
            return cachedPage.data;
        }
        if (page === 'items') {
            const cachedBag = getFreshCache('scene3Bag');
            if (cachedBag) return getRestaurantBagData(cachedBag);
        }
        if (page === 'tasks') {
            const cachedTasks = getFreshCache('tasksData');
            const cachedMall = getFreshCache('mallList8');
            if (cachedTasks && cachedMall !== undefined) return buildTasksPageData(cachedTasks, cachedMall);
        }
        if (page === 'recipes') {
            const cachedRest = getFreshCache('restaurant');
            const cachedRecipe = getFreshCache('recipe');
            if (cachedRest && (!isRestaurantCreated(cachedRest) || cachedRecipe)) {
                return getRecipesData(cachedRest, true);
            }
        }
    }

    const existing = !force ? pageInFlight.get(page) : undefined;
    if (existing) return existing;

    const task = (async () => {
        // ActivityService.List(game_scene_id=3) 无需切换至场景 3，直查可省 2 次场景切换 RPC 且与活动中心共享短时缓存
        if (page === 'events') return getEventsData();
        return inScene(async (sceneRestaurant) => {
            if (sceneRestaurant) setFreshCache('restaurant', sceneRestaurant);
            switch (page) {
                case 'overview': return getOverviewData(sceneRestaurant);
                case 'recipes': return getRecipesData(sceneRestaurant, !force);
                case 'staff': return getStaffData(sceneRestaurant, !force);
                case 'build': return getBuildData(sceneRestaurant, !force);
                case 'study': return getStudyData(sceneRestaurant);
                case 'mall': return getMallData(sceneRestaurant, !force);
                case 'items': {
                    const reply = await safe(() => rpc('bag', { global_scene_id: 3 }), null);
                    if (reply) setFreshCache('scene3Bag', reply);
                    return await getRestaurantBagData(reply ?? undefined);
                }
                case 'tasks': {
                    const [tasksData, mallReply] = await Promise.all([
                        tasksService.getTasksData(),
                        safe(() => mallService.getMallList(8), null),
                    ]);
                    setFreshCache('tasksData', tasksData);
                    if (mallReply) setFreshCache('mallList8', mallReply);
                    return buildTasksPageData(tasksData, mallReply);
                }
                default: throw Object.assign(new Error('未知餐厅页面'), { code: 'INVALID_PAGE' });
            }
        });
    })();
    pageInFlight.set(page, task);
    try {
        const data = await task;
        pageCache.set(page, { data, fetchedAt: Date.now() });
        return data;
    } finally {
        if (pageInFlight.get(page) === task) pageInFlight.delete(page);
    }
}

module.exports = {
    isRestaurantCreated, invalidateRestaurantCache, invalidateRestaurantBagCache,
    isFeatureLockedError, clearFeatureLocked,
    getRestaurantRaw, getRecipeRaw, getEmployRaw, getStudyRaw, getStaffCandidatesRaw,
    getBuilderRaw, getActivityTaskEvents, getFriendsRaw, getFriendsPlain,
    getOverviewData, getRecipesData, getStaffData, getBuildData, getStudyData, getEventsData, getRestaurantBagData, getRestaurantItemBalance, readRestaurantCurrencies, getUsableItems, getPage, getGrowthFundEvents, getInviteGiftEvents,
    flattenActivityGroups, taskEventsFromReply, growthFundsFromReply, mapOfflineSettlement, decorateDish, recipeList, plain, list, ms, toNum, cfg, errText, restaurantFriendHostType,
};
