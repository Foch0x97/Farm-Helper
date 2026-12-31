import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, FertilizerLandType, FertilizerMode, GlobalConfig, IntervalConfig, OfflineReminder, PlantingStrategy, QuietHoursConfig } from '../../types/config';
import { DEFAULT_LEDGER_PUSH_INTERVAL_MINUTES, normalizeNotificationTypes } from '../../config/notification-types';
import { PUSHOO_CHANNELS } from '../../config/push-channels';
export {};

const { DEFAULT_TIME_ZONE, resolveClientVersion } = require('../../config/config');
const { getDataFile, ensureDataDir } = require('../../config/runtime-paths');
const { createConfigStorage } = require('./config-storage');
const { storageError } = require('../../services/json-db');
const { parseHourOfDay } = require('../../utils/hour-of-day');
const { RANCH_AUTOMATION_DEFAULTS, normalizeRanchSetting, migrateRanchAutomation, assertRanchPatrolIntervals } = require('../../config/ranch-automation');
const {
    RESTAURANT_AUTOMATION_DEFAULTS,
    normalizeRestaurantSetting,
    migrateRestaurantAutomation,
    assertRestaurantPatrolIntervals,
} = require('../../config/restaurant-automation');
const {
    ALL_FERTILIZER_LAND_TYPES,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    normalizeFertilizerLandTypes: normalizeSharedFertilizerLandTypes,
} = require('../../config/fertilizer-land-types');

const STORE_FILE: string = getDataFile('store.json');
const ACCOUNTS_FILE: string = getDataFile('accounts.json');
const configStorage = createConfigStorage(STORE_FILE);
const KNOWN_FRIEND_GIDS_DIR: string = getDataFile('known_friend_gids');

const ALLOWED_PLANTING_STRATEGIES: PlantingStrategy[] = ['preferred', 'level', 'max_exp', 'max_fert_exp', 'max_profit', 'max_fert_profit', 'bag_priority', 'bag_smart'];
const ALLOWED_BAG_SEED_FALLBACK_STRATEGIES: BagSeedFallbackStrategy[] = ALLOWED_PLANTING_STRATEGIES.filter((s): s is BagSeedFallbackStrategy => s !== 'bag_priority' && s !== 'bag_smart');
const FERTILIZER_MODES = new Set<FertilizerMode>(['both', 'normal', 'organic', 'smart', 'none', 'normal_ripen', 'organic_ripen']);
const INTERVAL_MAX_SEC: number = 86400;
const DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC: number = 300;
const DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC: number = 60;
let systemConfigMigrated: boolean = false;
let accountFallbackConfig: AccountConfig;

const DEFAULT_OFFLINE_REMINDER: OfflineReminder = {
    notificationTypes: normalizeNotificationTypes(),
    channels: [],
    channel: 'webhook',
    endpoint: '',
    token: '',
    secret: '',
    title: '账号下线提醒',
    msg: '账号下线',
    offlineDeleteSec: 0,
    ledgerPushIntervalMinutes: DEFAULT_LEDGER_PUSH_INTERVAL_MINUTES,
};


const DEFAULT_ACCOUNT_CONFIG: AccountConfig = {
    runtimeOverrides: {},
    plantingLandOverrides: {},
    twoByTwoRegion: [],
    automation: {
        ...RANCH_AUTOMATION_DEFAULTS,
        farm: true,
        farm_harvest_tiangong: true,
        farm_push: true,
        farm_growth_task_planting: false,
        farm_auto_illustrated: false,
        solar_auto_claim: false,
        solar_auto_answer: false,
        activity_deadline_notify: false,
        daily_report: false,
        daily_report_hour: 21,
        farm_auto_collection_rewards: false,
        pet_maturity_guard: false,
        pet_guard_dog_id: 0,
        pet_guard_lead_seconds: 10,
        pet_auto_feed: false,
        pet_feed_keep_days: 10,
        pet_guard_max_seconds: 120,
        pet_guard_recall_seconds: 5,
        pet_auto_buy_food: false,
        pet_buy_food_min_count: 1,
        pet_buy_food_count: 1,
        pet_buy_food_item_id: 90004,
        land_upgrade: true,
        friend_auto_accept: true,
        friend_help_exp_limit: true,
        friend_steal: true,
        friend_help: true,
        friend_help_protect_dog_only: false,
        friend_bad: true,
        friend_help_protect_dog_ignore_exp_limit: true,
        friend_close_help_harvest: true,
        friend_close_help_plant: true,
        task: true,
        fertilizer_gift: false,
        // 每日自动打开同气连枝礼包（101351）：带 5 分钟检查冷却，开启成功后当日不再重复查询。
        open_companion_gift: true,
        fertilizer_buy_organic: false,
        fertilizer_buy_normal: false,
        mystery_shop_auto_buy: false,
        mystery_shop_buy_types: ['seed', 'fertilizer', 'golden_bug'],
        mystery_shop_seed_tiers: [2, 3, 4],
        mystery_shop_seed_ids: [],
        mystery_shop_allow_gold: true,
        mystery_shop_allow_coupon: false,
        mystery_shop_allow_gold_bean: false,
        mystery_shop_allow_diamond: false,
        mystery_shop_arrival_notify: false,
        mystery_shop_purchase_notify: false,
        rare_shop_auto_buy: false,
        rare_shop_only_uncollected: false,
        rare_shop_daily_gold: 0,
        sell: true,
        sell_gold_fruits: true,
        fertilizer: 'none',
        fertilizer_multi_season: true,
        fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES],
        fertilizer_smart_seconds: 300,
        skip_own_weed_bug: true,
        farm_auto_clean_interaction_items: false,
        farm_auto_ignite_fireworks: false,
        show_manual_fertilizer: true,
        travel_auto_enabled: false,
        travel_auto_depart: true,
        travel_auto_claim_initial: true,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: false,
        journey_auto_claim_pass: false,
        travel_auto_claim_album: true,
        travel_auto_activate_collection: true,
        travel_auto_claim_card: false,
        travel_auto_guard_swap: false,
        travel_auto_guard_protect_min: 0,
        travel_auto_dog_priority: [],
        travel_auto_dog_strategy: 'priority',
        travel_auto_dog_strict: false,
        travel_auto_food_strategy: 'highest_level',
        travel_auto_food_priority: [],
        travel_auto_food_count: 1,
        travel_auto_food_shortage: 'strict',
        travel_auto_toy_strategy: 'highest_rarity',
        travel_auto_toy_priority: [],
        travel_auto_toy_reserve: 0,
        travel_auto_budget_enabled: false,
        travel_auto_limits: { 1001: 0, 1002: 0, 1004: 0 },
        travel_auto_reserves: { 1001: 0, 1002: 0, 1004: 0 },
        firework_auto_enabled: false,
        firework_auto_gids: [],
        firework_auto_item_id: 0,
        firework_auto_daily_limit: 1,
        firework_auto_reserve: 0,
        travel_auto_buy_food: false,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_coupon: false,
        travel_auto_buy_allow_diamond: false,
        travel_auto_invite: false,
        travel_auto_join: false,
        travel_auto_invite_uids: [],
        close_friend_auto_enabled: false,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_place_item: false,
        close_friend_auto_claim_reward: true,
        close_friend_auto_gids: [],
        close_friend_auto_item_id: 0,
        close_friend_auto_daily_limit: 0,
        close_friend_auto_reserve: 0,
        winter_wish_auto_claim: false,
        winter_wish_auto_draw: 0,
        winter_wish_auto_max_tickets: 100,
        ...RESTAURANT_AUTOMATION_DEFAULTS,
        winter_wish_auto_reserve_tickets: 0,
        winter_wish_auto_exchange_id: '',
        winter_wish_auto_reserve_stardust: 0,
    },
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    intervals: {
        farm: 2,
        farmMin: 20,
        farmMax: 25,
        friendMin: 20,
        friendMax: 25,
        protectDogHelpMin: 30,
        protectDogHelpMax: 30,
        helpMin: 20,
        helpMax: 25,
        stealMin: 20,
        stealMax: 25,
    },
    friendQuietHours: {
        enabled: false,
        start: '01:00',
        end: '07:30',
        continueFarm: true,
    },
    friendStealQuietHours: {
        enabled: false,
        start: '23:00',
        end: '07:00',
    },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    friendBlacklist: [],
    stealBlacklist: [],
    ranchFriendBlacklist: [],
    plantBlacklist: [
        20002,
        20003,
        20059,
        20065,
        20064,
        20060,
        20061,
    ],
    plantBlacklistMode: 'blacklist',
    stealDelaySeconds: 1,
    plantOrderRandom: true,
    plantDelaySeconds: 2,
    fertilizerBuyOrganicCount: 1,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 1,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 60,
    emailClaimHour: 10,
    automationPausedUntil: 0,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedFallbackStrategy: 'level',
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
};

const ALLOWED_AUTOMATION_KEYS: Set<string> = new Set(Object.keys(DEFAULT_ACCOUNT_CONFIG.automation));

// ============ Normalization Helpers ============

function normalizeKnownFriendGids(input: unknown, fallback: number[] = []): number[] {
    const source: unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: number[] = [];
    for (const item of source) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

function normalizeKnownFriendGidSyncCooldownSec(input: unknown, fallback: number = DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(30, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeFriendsListCacheTtlSec(input: unknown, fallback: number = DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(10, Math.min(INTERVAL_MAX_SEC, base));
}

function normalizeEmailClaimHour(input: unknown, fallback: number = DEFAULT_ACCOUNT_CONFIG.emailClaimHour): number {
    return parseHourOfDay(input) ?? parseHourOfDay(fallback) ?? DEFAULT_ACCOUNT_CONFIG.emailClaimHour;
}

function normalizeAutoAcceptFriendMinLevel(input: unknown, fallback: number = 0): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(200, base));
}

function normalizeAutoAcceptHarvestStealHarvest(input: unknown, fallback: number = 8): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(0, Math.min(9999, base));
}

function normalizeAutoAcceptHarvestStealSteal(input: unknown, fallback: number = 1): number {
    const value = Number.parseInt(input as string, 10);
    const base = Number.isFinite(value) ? value : fallback;
    return Math.max(1, Math.min(9999, base));
}

function normalizeBagSeedPriority(input: unknown): number[] {
    if (!Array.isArray(input)) return [];
    const normalized: number[] = [];
    for (const item of input) {
        const value = Number.parseInt(item as string, 10);
        if (!Number.isFinite(value) || value <= 0) continue;
        if (normalized.includes(value)) continue;
        normalized.push(value);
    }
    return normalized;
}

/**
 * seedId -> 允许的土地类型。缺 key、空数组、全类型三者等价于不限制，统一省略该 key。
 */
function normalizeBagSeedLandTypes(input: unknown): Record<string, FertilizerLandType[]> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const normalized: Record<string, FertilizerLandType[]> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
        const seedId = Number.parseInt(key, 10);
        if (!Number.isFinite(seedId) || seedId <= 0) continue;
        if (!Array.isArray(value)) continue;
        const types: FertilizerLandType[] = [];
        for (const item of value) {
            const type = String(item || '').trim().toLowerCase();
            if (!FERTILIZER_LAND_TYPE_SET.has(type)) continue;
            if (types.includes(type as FertilizerLandType)) continue;
            types.push(type as FertilizerLandType);
        }
        if (types.length === 0 || types.length === ALL_FERTILIZER_LAND_TYPES.length) continue;
        normalized[String(seedId)] = types;
    }
    return normalized;
}

function normalizeBagSeedFallbackStrategy(input: unknown, fallback: BagSeedFallbackStrategy = 'level'): BagSeedFallbackStrategy {
    const strategy = String(input || '').trim();
    if (ALLOWED_BAG_SEED_FALLBACK_STRATEGIES.includes(strategy as BagSeedFallbackStrategy)) return strategy as BagSeedFallbackStrategy;
    return fallback;
}

function normalizeFertilizerLandTypes(input: unknown, fallback: FertilizerLandType[] = DEFAULT_FERTILIZER_LAND_TYPES): FertilizerLandType[] {
    return normalizeSharedFertilizerLandTypes(input, fallback);
}

function normalizeIntervalRangeSec(minSec: unknown, maxSec: unknown, fallbackSec: unknown): { min: number; max: number } {
    const fallback = Math.max(1, Number.parseInt(String(fallbackSec), 10) || 1);
    let min = Math.max(1, Number.parseInt(String(minSec), 10) || fallback);
    let max = Math.max(1, Number.parseInt(String(maxSec), 10) || fallback);
    if (min > max) [min, max] = [max, min];
    return { min, max };
}

function intervalsToRuntimeMs(intervals: Record<string, any> | undefined) {
    const data = (intervals && typeof intervals === 'object') ? intervals : {};
    const farmLegacy = Math.max(1, Number.parseInt(data.farm, 10) || 2);
    const farmRange = normalizeIntervalRangeSec(data.farmMin, data.farmMax, farmLegacy);

    const helpMin = Number.parseInt(data.helpMin, 10) || 12;
    const helpMax = Number.parseInt(data.helpMax, 10) || 15;
    const stealMin = Number.parseInt(data.stealMin, 10) || 12;
    const stealMax = Number.parseInt(data.stealMax, 10) || 15;
    const friendMin = data.friendMin ?? Math.min(helpMin, stealMin);
    const friendMax = data.friendMax ?? Math.min(helpMax, stealMax);
    const friendRange = normalizeIntervalRangeSec(friendMin, friendMax, 12);
    const protectDogRange = normalizeIntervalRangeSec(
        data.protectDogHelpMin,
        data.protectDogHelpMax,
        data.protectDogHelpSeconds || 30,
    );

    return {
        farmCheckIntervalMin: farmRange.min * 1000,
        farmCheckIntervalMax: farmRange.max * 1000,
        farmCheckInterval: farmRange.min * 1000,
        friendCheckIntervalMin: friendRange.min * 1000,
        friendCheckIntervalMax: friendRange.max * 1000,
        protectDogHelpIntervalMin: protectDogRange.min * 1000,
        protectDogHelpIntervalMax: protectDogRange.max * 1000,
    };
}

function normalizeTimeString(v: unknown, fallback: string): string {
    const s = String(v || '').trim();
    const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
    if (!m) return fallback;
    const hh = Math.max(0, Math.min(23, Number.parseInt(m[1], 10)));
    const mm = Math.max(0, Math.min(59, Number.parseInt(m[2], 10)));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeIntervals(intervals: Partial<IntervalConfig> | undefined): IntervalConfig {
    const src = (intervals && typeof intervals === 'object') ? intervals as Record<string, any> : {};
    const toSec = (v: unknown, d: number): number => Math.max(1, Number.parseInt(v as string, 10) || d);
    const farm = toSec(src.farm, 2);
    const farmRange = normalizeIntervalRangeSec(src.farmMin, src.farmMax, farm);
    const helpRange = normalizeIntervalRangeSec(src.helpMin, src.helpMax, 10);
    const stealRange = normalizeIntervalRangeSec(src.stealMin, src.stealMax, 10);

    // 新配置使用统一好友任务间隔；旧账号自动取帮助/偷菜两组间隔中较快的一组。
    let friendMin = toSec(src.friendMin, Math.min(helpRange.min, stealRange.min));
    let friendMax = toSec(src.friendMax, Math.min(helpRange.max, stealRange.max));
    if (friendMin > friendMax) [friendMin, friendMax] = [friendMax, friendMin];

    const legacyProtectDogFallback = src.protectDogHelpSeconds !== undefined ? toSec(src.protectDogHelpSeconds, 30) : 30;
    const protectDogRange = normalizeIntervalRangeSec(src.protectDogHelpMin, src.protectDogHelpMax, legacyProtectDogFallback);

    return {
        ...src,
        farm,
        farmMin: farmRange.min,
        farmMax: farmRange.max,
        friendMin,
        friendMax,
        protectDogHelpMin: protectDogRange.min,
        protectDogHelpMax: protectDogRange.max,
        helpMin: helpRange.min,
        helpMax: helpRange.max,
        stealMin: stealRange.min,
        stealMax: stealRange.max,
    } as IntervalConfig;
}

function cloneAccountConfig(base: Partial<AccountConfig> = DEFAULT_ACCOUNT_CONFIG): AccountConfig {
    const srcAutomation = (base && base.automation && typeof base.automation === 'object')
        ? migrateRestaurantAutomation(migrateRanchAutomation(base.automation))
        : {} as Partial<AutomationConfig>;
    const automation: AutomationConfig = { ...DEFAULT_ACCOUNT_CONFIG.automation };
    for (const key of Object.keys(automation) as Array<keyof AutomationConfig>) {
        if (key === 'fertilizer_land_types') {
            automation[key] = normalizeFertilizerLandTypes(srcAutomation[key], DEFAULT_FERTILIZER_LAND_TYPES);
            continue;
        }
        if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority'
            || key === 'ranch_coop_rotation' || key === 'ranch_shed_rotation') {
            automation[key] = [...(srcAutomation[key] ?? automation[key])];
            continue;
        }
        if (key === 'travel_auto_invite_uids') {
            automation[key] = normalizeTravelInviteUids(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_dog_priority') {
            automation[key] = require('../../config/travel-automation').normalizeTravelDogPriority(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_dog_strategy') {
            automation[key] = require('../../config/travel-automation').normalizeTravelDogStrategy(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_guard_protect_min') {
            automation[key] = require('../../config/travel-automation').normalizeTravelGuardProtectMin(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_food_strategy') {
            automation[key] = require('../../config/travel-automation').normalizeTravelFoodStrategy(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_food_priority') {
            automation[key] = require('../../config/travel-automation').normalizeTravelFoodPriority(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_food_count') {
            automation[key] = require('../../config/travel-automation').normalizeTravelFoodCount(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_food_shortage') {
            automation[key] = require('../../config/travel-automation').normalizeTravelFoodShortage(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_toy_strategy') {
            automation[key] = require('../../config/travel-automation').normalizeTravelToyStrategy(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_toy_priority') {
            automation[key] = require('../../config/travel-automation').normalizeTravelToyPriority(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_toy_reserve') {
            automation[key] = require('../../config/travel-automation').normalizeTravelToyReserve(srcAutomation[key]);
            continue;
        }
        if (key === 'travel_auto_limits' || key === 'travel_auto_reserves') {
            automation[key] = require('../../config/travel-automation').normalizeTravelAmounts(srcAutomation[key]);
            continue;
        }
        if (key === 'close_friend_auto_gids') {
            automation[key] = normalizeCloseFriendAutoGids(srcAutomation[key]);
            continue;
        }
        if (key === 'mystery_shop_buy_types') {
            const { MYSTERY_SHOP_BUY_TYPES, normalizeMysteryShopBuyTypes } = require('../../config/mystery-shop-policy');
            automation[key] = srcAutomation[key] === undefined ? [...MYSTERY_SHOP_BUY_TYPES] : normalizeMysteryShopBuyTypes(srcAutomation[key]);
            continue;
        }
        if (key === 'mystery_shop_seed_tiers') {
            const { MYSTERY_SHOP_SEED_TIERS, normalizeMysteryShopSeedTiers } = require('../../config/mystery-shop-policy');
            automation[key] = srcAutomation[key] === undefined ? [...MYSTERY_SHOP_SEED_TIERS] : normalizeMysteryShopSeedTiers(srcAutomation[key]);
            continue;
        }
        if (key === 'mystery_shop_seed_ids') {
            const { normalizeMysteryShopSeedIds } = require('../../config/mystery-shop-policy');
            automation[key] = normalizeMysteryShopSeedIds(srcAutomation[key]);
            continue;
        }
        if (key === 'firework_auto_gids') {
            automation[key] = normalizeCloseFriendAutoGids(srcAutomation[key]);
            continue;
        }
        if (key === 'restaurant_flower_friend_gids') {
            automation[key] = normalizeRestaurantSetting(key, srcAutomation[key]);
            continue;
        }
        if (key === 'ranch_lab_animals') {
            automation[key] = Array.isArray(srcAutomation[key]) ? [...srcAutomation[key]] : [];
            continue;
        }
        if (key === 'close_friend_auto_interval_minutes') {
            automation[key] = normalizeCloseFriendAutoInterval(srcAutomation[key]);
            continue;
        }
        if (srcAutomation[key] !== undefined) (automation as any)[key] = (srcAutomation as any)[key];
    }

    const rawBlacklist: number[] = Array.isArray(base.friendBlacklist) ? base.friendBlacklist : [];
    const rawStealBlacklist: number[] = Array.isArray(base.stealBlacklist) ? base.stealBlacklist : [];
    const rawRanchFriendBlacklist: number[] = Array.isArray(base.ranchFriendBlacklist) ? base.ranchFriendBlacklist : [];

    const knownFriendGids = normalizeKnownFriendGids(base.knownFriendGids);
    const knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(base.knownFriendGidSyncCooldownSec);
    const friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(base.friendsListCacheTtlSec);

    const rawPlantBlacklist: number[] = Array.isArray(base.plantBlacklist) ? base.plantBlacklist : [];

    return {
        ...DEFAULT_ACCOUNT_CONFIG,
        ...base,
        runtimeOverrides: require('../../config/account-runtime').normalizeAccountRuntime(base.runtimeOverrides),
        plantingLandOverrides: require('../../config/planting-overrides').normalizePlantingOverrides(base.plantingLandOverrides),
        twoByTwoRegion: require('../../config/planting-overrides').normalizePlantingRegion(base.twoByTwoRegion),
        automation,
        intervals: { ...(base.intervals || DEFAULT_ACCOUNT_CONFIG.intervals) },
        friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours, ...(base.friendQuietHours || {}) },
        friendStealQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendStealQuietHours!, ...(base.friendStealQuietHours || {}) },
        knownFriendGids,
        knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec,
        friendBlacklist: rawBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        stealBlacklist: [...new Set(rawStealBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0))],
        ranchFriendBlacklist: rawRanchFriendBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantingStrategy: ALLOWED_PLANTING_STRATEGIES.includes(String(base.plantingStrategy || '') as PlantingStrategy)
            ? String(base.plantingStrategy) as PlantingStrategy
            : DEFAULT_ACCOUNT_CONFIG.plantingStrategy,
        preferredSeedId: Math.max(0, Number.parseInt(String(base.preferredSeedId), 10) || 0),
        plantBlacklist: rawPlantBlacklist.map(Number).filter(n => Number.isFinite(n) && n > 0),
        plantBlacklistMode: base.plantBlacklistMode === 'whitelist' ? 'whitelist' : 'blacklist',
        stealDelaySeconds: Math.max(0, Math.min(300, Number(base.stealDelaySeconds) || 0)),
        plantOrderRandom: !!(base.plantOrderRandom),
        plantDelaySeconds: Math.max(0, Math.min(60, Number(base.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(base.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(base.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(base.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(base.emailClaimHour, DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        automationPausedUntil: typeof base.automationPausedUntil === 'number' && Number.isSafeInteger(base.automationPausedUntil)
            ? Math.max(0, Math.min(base.automationPausedUntil, 8_640_000_000_000_000))
            : 0,
        bagSeedPriority: normalizeBagSeedPriority(base.bagSeedPriority),
        bagSeedMultiLandReservationEnabled: base.bagSeedMultiLandReservationEnabled !== undefined
            ? !!base.bagSeedMultiLandReservationEnabled
            : DEFAULT_ACCOUNT_CONFIG.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: normalizeBagSeedLandTypes(base.bagSeedLandTypes),
        bagSeedFallbackStrategy: normalizeBagSeedFallbackStrategy(base.bagSeedFallbackStrategy),
        autoAcceptFriendMinLevel: normalizeAutoAcceptFriendMinLevel(base.autoAcceptFriendMinLevel, DEFAULT_ACCOUNT_CONFIG.autoAcceptFriendMinLevel),
        autoAcceptRequireOwnLevel: !!base.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: base.autoAcceptHarvestStealEnabled !== undefined
            ? !!base.autoAcceptHarvestStealEnabled
            : DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: normalizeAutoAcceptHarvestStealHarvest(base.autoAcceptHarvestStealHarvest, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealHarvest),
        autoAcceptHarvestStealSteal: normalizeAutoAcceptHarvestStealSteal(base.autoAcceptHarvestStealSteal, DEFAULT_ACCOUNT_CONFIG.autoAcceptHarvestStealSteal),
    };
}

function normalizeFertilizerMode(value: unknown, fallback: FertilizerMode): FertilizerMode {
    return FERTILIZER_MODES.has(value as FertilizerMode) ? value as FertilizerMode : fallback;
}

const PET_AUTOMATION_RANGES = {
    pet_guard_lead_seconds: [5, 300],
    pet_feed_keep_days: [1, 30],
    pet_guard_max_seconds: [1, 3600],
    pet_guard_recall_seconds: [0, 300],
    pet_buy_food_min_count: [1, 100],
    pet_buy_food_count: [1, 100],
} as const;

function normalizeTravelInviteUids(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
        const uid = String(item ?? '').trim();
        if (!/^[1-9]\d{4,19}$/.test(uid) || out.includes(uid)) continue;
        out.push(uid);
    }
    return out;
}

function normalizeCloseFriendAutoGids(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
        const gid = String(item ?? '').trim();
        if (!/^[1-9]\d*$/.test(gid) || out.includes(gid)) continue;
        out.push(gid);
    }
    return out;
}

function normalizeCloseFriendAutoInterval(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 30;
    return Math.max(5, Math.min(1440, Math.floor(n)));
}

function normalizePetAutomationSetting(key: string, value: unknown): boolean | number {
    if (key === 'pet_maturity_guard' || key === 'pet_auto_feed' || key === 'pet_auto_buy_food') return value === true;
    const amount = Number(value);
    if (key === 'pet_guard_dog_id') return Number.isSafeInteger(amount) && amount > 0 ? amount : 0;
    if (key === 'pet_buy_food_item_id') return [90004, 90005, 90006].includes(amount)
        ? amount : DEFAULT_ACCOUNT_CONFIG.automation.pet_buy_food_item_id;
    const field = key as keyof typeof PET_AUTOMATION_RANGES;
    const [min, max] = PET_AUTOMATION_RANGES[field];
    if (value === '' || value == null || !Number.isFinite(amount)) return DEFAULT_ACCOUNT_CONFIG.automation[field];
    return Math.max(min, Math.min(max, Math.trunc(amount)));
}

interface AccountConfigMergeOptions {
    strict?: boolean;
    migrateLegacyMasterSwitches?: boolean;
}

function applyAutomationPatch(target: AutomationConfig, rawAutomation: Record<string, any>, options: AccountConfigMergeOptions = {}): void {
    if (options.migrateLegacyMasterSwitches
        && rawAutomation.ranch_activate_shed === undefined
        && rawAutomation.ranch_upgrade === false
        && rawAutomation.ranch_buy === false) {
        target.ranch_activate_shed = false;
    }
    for (const [k, v] of Object.entries(migrateRestaurantAutomation(migrateRanchAutomation(rawAutomation)))) {
        if (!ALLOWED_AUTOMATION_KEYS.has(k)) continue;
        if (k === 'daily_report_hour') {
            (target as any)[k] = Math.min(23, Math.max(0, Math.floor(Number(v) || 0)));
        } else if (k === 'rare_shop_daily_gold') {
            target.rare_shop_daily_gold = Math.min(1_000_000_000, Math.max(0, Math.trunc(Number(v) || 0)));
        } else if (k === 'fertilizer') {
            target.fertilizer = normalizeFertilizerMode(v, target.fertilizer);
        } else if (k === 'fertilizer_land_types') {
            target.fertilizer_land_types = normalizeFertilizerLandTypes(v, target.fertilizer_land_types);
        } else if (k.startsWith('ranch_')) {
            (target as any)[k] = normalizeRanchSetting(k, v);
        } else if (k.startsWith('restaurant_')) {
            (target as any)[k] = normalizeRestaurantSetting(k, v);
        } else if (k.startsWith('pet_')) {
            (target as any)[k] = normalizePetAutomationSetting(k, v);
        } else if (k === 'fertilizer_smart_seconds') {
            target.fertilizer_smart_seconds = Math.max(30, Math.min(3600, Number(v) || 300));
        } else if (k === 'travel_auto_invite_uids') {
            target.travel_auto_invite_uids = normalizeTravelInviteUids(v);
        } else if (k === 'travel_auto_dog_priority') {
            target.travel_auto_dog_priority = require('../../config/travel-automation').normalizeTravelDogPriority(v);
        } else if (k === 'travel_auto_dog_strategy') {
            target.travel_auto_dog_strategy = require('../../config/travel-automation').normalizeTravelDogStrategy(v);
        } else if (k === 'travel_auto_guard_protect_min') {
            target.travel_auto_guard_protect_min = require('../../config/travel-automation').normalizeTravelGuardProtectMin(v);
        } else if (k === 'travel_auto_food_strategy') {
            target.travel_auto_food_strategy = require('../../config/travel-automation').normalizeTravelFoodStrategy(v);
        } else if (k === 'travel_auto_food_priority') {
            target.travel_auto_food_priority = require('../../config/travel-automation').normalizeTravelFoodPriority(v);
        } else if (k === 'travel_auto_food_count') {
            target.travel_auto_food_count = require('../../config/travel-automation').normalizeTravelFoodCount(v);
        } else if (k === 'travel_auto_food_shortage') {
            target.travel_auto_food_shortage = require('../../config/travel-automation').normalizeTravelFoodShortage(v);
        } else if (k === 'travel_auto_toy_strategy') {
            target.travel_auto_toy_strategy = require('../../config/travel-automation').normalizeTravelToyStrategy(v);
        } else if (k === 'travel_auto_toy_priority') {
            target.travel_auto_toy_priority = require('../../config/travel-automation').normalizeTravelToyPriority(v);
        } else if (k === 'travel_auto_toy_reserve') {
            target.travel_auto_toy_reserve = require('../../config/travel-automation').normalizeTravelToyReserve(v);
        } else if (k === 'travel_auto_limits' || k === 'travel_auto_reserves') {
            target[k] = require('../../config/travel-automation').normalizeTravelAmounts(v);
        } else if (k === 'close_friend_auto_gids') {
            target.close_friend_auto_gids = normalizeCloseFriendAutoGids(v);
        } else if (k === 'mystery_shop_buy_types') {
            target.mystery_shop_buy_types = require('../../config/mystery-shop-policy').normalizeMysteryShopBuyTypes(v);
        } else if (k === 'mystery_shop_seed_tiers') {
            target.mystery_shop_seed_tiers = require('../../config/mystery-shop-policy').normalizeMysteryShopSeedTiers(v);
        } else if (k === 'mystery_shop_seed_ids') {
            target.mystery_shop_seed_ids = require('../../config/mystery-shop-policy').normalizeMysteryShopSeedIds(v);
        } else if (k === 'firework_auto_gids') {
            target.firework_auto_gids = normalizeCloseFriendAutoGids(v);
        } else if (['firework_auto_item_id', 'firework_auto_daily_limit', 'firework_auto_reserve'].includes(k)) {
            const value = Number(v);
            if (!Number.isSafeInteger(value) || value < 0 || value > (k === 'firework_auto_daily_limit' ? 20 : 1_000_000)
                || k === 'firework_auto_item_id' && ![0, 6001, 6002, 6011].includes(value))
                throw Object.assign(new Error('烟花自动互动设置无效'), { code: 'INVALID_CONFIG' });
            (target as any)[k] = value;
        } else if (['close_friend_auto_item_id', 'close_friend_auto_daily_limit', 'close_friend_auto_reserve'].includes(k)) {
            const value = Number(v);
            if (!Number.isSafeInteger(value) || value < 0 || value > (k === 'close_friend_auto_daily_limit' ? 50 : 1_000_000)
                || k === 'close_friend_auto_item_id' && ![0, 5005, 6011].includes(value))
                throw Object.assign(new Error('密友互动道具设置无效'), { code: 'INVALID_CONFIG' });
            (target as any)[k] = value;
        } else if (k === 'close_friend_auto_interval_minutes') {
            target.close_friend_auto_interval_minutes = normalizeCloseFriendAutoInterval(v);
        } else if (k === 'winter_wish_auto_draw') {
            const draw = Number(v);
            target.winter_wish_auto_draw = draw === 10 ? 10 : (draw === 1 ? 1 : 0);
        } else if (k === 'winter_wish_auto_max_tickets') {
            const raw = Math.max(10, Math.min(3000, Math.floor(Number(v) || 100)));
            target.winter_wish_auto_max_tickets = Math.max(10, Math.floor(raw / 10) * 10);
        } else if (k === 'winter_wish_auto_reserve_tickets' || k === 'winter_wish_auto_reserve_stardust') {
            const raw = Number(v);
            (target as any)[k] = Number.isFinite(raw) ? Math.max(0, Math.min(9_999_999, Math.floor(raw))) : 0;
        } else if (k === 'winter_wish_auto_exchange_id') {
            const raw = String(v ?? '').trim();
            target.winter_wish_auto_exchange_id = /^[1-9]\d*$/.test(raw) ? raw : '';
        } else {
            (target as any)[k] = !!v;
        }
    }
    if (options.migrateLegacyMasterSwitches && rawAutomation.friend === false) {
        target.friend_steal = false;
        target.friend_help = false;
        target.friend_bad = false;
    }
    if (options.strict) {
        assertRanchPatrolIntervals(target);
        assertRestaurantPatrolIntervals(target);
    }
}

function mergeAccountConfigPatch(cfg: AccountConfig, src: Record<string, any>, options: AccountConfigMergeOptions = {}): AccountConfig {
    if (Object.hasOwn(src, 'plantingLandOverrides')) cfg.plantingLandOverrides = require('../../config/planting-overrides').normalizePlantingOverrides(src.plantingLandOverrides);
    if (Object.hasOwn(src, 'twoByTwoRegion')) cfg.twoByTwoRegion = require('../../config/planting-overrides').normalizePlantingRegion(src.twoByTwoRegion);
    if (Object.hasOwn(src, 'runtimeOverrides')) cfg.runtimeOverrides = require('../../config/account-runtime').normalizeAccountRuntime(src.runtimeOverrides);
    if (src.automation && typeof src.automation === 'object') {
        applyAutomationPatch(cfg.automation, src.automation, options);
    }

    if (src.plantingStrategy && ALLOWED_PLANTING_STRATEGIES.includes(src.plantingStrategy)) {
        cfg.plantingStrategy = src.plantingStrategy;
    }

    if (src.preferredSeedId !== undefined && src.preferredSeedId !== null) {
        cfg.preferredSeedId = Math.max(0, Number.parseInt(src.preferredSeedId, 10) || 0);
    }

    if (src.intervals && typeof src.intervals === 'object') {
        // 旧配置只保存一个固定间隔，把它作为新区间的两端。
        const legacyProtectDogSeconds = src.intervals.protectDogHelpSeconds;
        if (legacyProtectDogSeconds !== undefined && src.intervals.protectDogHelpMin === undefined && src.intervals.protectDogHelpMax === undefined) {
            const legacySeconds = Math.max(1, Number.parseInt(legacyProtectDogSeconds, 10) || 30);
            cfg.intervals.protectDogHelpMin = legacySeconds;
            cfg.intervals.protectDogHelpMax = legacySeconds;
        }
        for (const [type, sec] of Object.entries(src.intervals)) {
            if (!Object.hasOwn(cfg.intervals, type) || cfg.intervals[type] === undefined) continue;
            cfg.intervals[type] = Math.max(1, Number.parseInt(sec as string, 10) || cfg.intervals[type] || 1);
        }
        cfg.intervals = normalizeIntervals(cfg.intervals);
    } else {
        cfg.intervals = normalizeIntervals(cfg.intervals);
    }

    if (src.friendQuietHours && typeof src.friendQuietHours === 'object') {
        const old: Partial<QuietHoursConfig> = cfg.friendQuietHours || {};
        cfg.friendQuietHours = {
            enabled: src.friendQuietHours.enabled !== undefined ? !!src.friendQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendQuietHours.end, old.end || '07:00'),
            continueFarm: src.friendQuietHours.continueFarm !== undefined
                ? !!src.friendQuietHours.continueFarm
                : (old.continueFarm !== undefined ? !!old.continueFarm : true),
        };
    }

    if (src.friendStealQuietHours && typeof src.friendStealQuietHours === 'object') {
        const old = cfg.friendStealQuietHours || { enabled: false, start: '23:00', end: '07:00' };
        cfg.friendStealQuietHours = {
            enabled: src.friendStealQuietHours.enabled !== undefined ? !!src.friendStealQuietHours.enabled : !!old.enabled,
            start: normalizeTimeString(src.friendStealQuietHours.start, old.start || '23:00'),
            end: normalizeTimeString(src.friendStealQuietHours.end, old.end || '07:00'),
        };
    }

    if (Array.isArray(src.friendBlacklist)) {
        cfg.friendBlacklist = src.friendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (Array.isArray(src.stealBlacklist)) {
        cfg.stealBlacklist = [...new Set(src.stealBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0))];
    }

    if (Array.isArray(src.ranchFriendBlacklist)) {
        cfg.ranchFriendBlacklist = src.ranchFriendBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.knownFriendGids !== undefined) {
        cfg.knownFriendGids = normalizeKnownFriendGids(src.knownFriendGids, cfg.knownFriendGids);
    }

    if (src.knownFriendGidSyncCooldownSec !== undefined) {
        cfg.knownFriendGidSyncCooldownSec = normalizeKnownFriendGidSyncCooldownSec(
            src.knownFriendGidSyncCooldownSec,
            cfg.knownFriendGidSyncCooldownSec,
        );
    }

    if (src.friendsListCacheTtlSec !== undefined) {
        cfg.friendsListCacheTtlSec = normalizeFriendsListCacheTtlSec(
            src.friendsListCacheTtlSec,
            cfg.friendsListCacheTtlSec,
        );
    }

    if (Array.isArray(src.plantBlacklist)) {
        cfg.plantBlacklist = src.plantBlacklist.map(Number).filter((n: number) => Number.isFinite(n) && n > 0);
    }

    if (src.plantBlacklistMode === 'whitelist' || src.plantBlacklistMode === 'blacklist') {
        cfg.plantBlacklistMode = src.plantBlacklistMode;
    }

    if (src.stealDelaySeconds !== undefined && src.stealDelaySeconds !== null) {
        cfg.stealDelaySeconds = Math.max(0, Math.min(300, Number(src.stealDelaySeconds) || 0));
    }

    if (src.plantOrderRandom !== undefined && src.plantOrderRandom !== null) {
        cfg.plantOrderRandom = !!src.plantOrderRandom;
    }

    if (src.plantDelaySeconds !== undefined && src.plantDelaySeconds !== null) {
        cfg.plantDelaySeconds = Math.max(0, Math.min(60, Number(src.plantDelaySeconds) || 0));
    }

    if (src.fertilizerBuyOrganicCount !== undefined && src.fertilizerBuyOrganicCount !== null) {
        cfg.fertilizerBuyOrganicCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyOrganicCount) || 0));
    }

    if (src.fertilizerBuyOrganicThresholdHours !== undefined && src.fertilizerBuyOrganicThresholdHours !== null) {
        cfg.fertilizerBuyOrganicThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyOrganicThresholdHours) || 0));
    }

    if (src.fertilizerBuyNormalCount !== undefined && src.fertilizerBuyNormalCount !== null) {
        cfg.fertilizerBuyNormalCount = Math.max(0, Math.min(10000, Number(src.fertilizerBuyNormalCount) || 0));
    }

    if (src.fertilizerBuyNormalThresholdHours !== undefined && src.fertilizerBuyNormalThresholdHours !== null) {
        cfg.fertilizerBuyNormalThresholdHours = Math.max(0, Math.min(990, Number(src.fertilizerBuyNormalThresholdHours) || 0));
    }

    if (src.fertilizerBuyCheckIntervalMinutes !== undefined && src.fertilizerBuyCheckIntervalMinutes !== null) {
        cfg.fertilizerBuyCheckIntervalMinutes = Math.max(1, Math.min(1440, Number(src.fertilizerBuyCheckIntervalMinutes) || 30));
    }

    if (src.emailClaimHour !== undefined && src.emailClaimHour !== null) {
        cfg.emailClaimHour = normalizeEmailClaimHour(src.emailClaimHour, cfg.emailClaimHour);
    }
    if (src.automationPausedUntil !== undefined) {
        if (options.strict) {
            if (!Number.isSafeInteger(src.automationPausedUntil) || src.automationPausedUntil < 0
                || src.automationPausedUntil > 8_640_000_000_000_000) {
                throw Object.assign(new Error('自动任务暂停时间无效'), { code: 'INVALID_CONFIG' });
            }
            cfg.automationPausedUntil = src.automationPausedUntil;
        } else if (typeof src.automationPausedUntil === 'number') {
            cfg.automationPausedUntil = src.automationPausedUntil;
        }
    }

    if (src.bagSeedPriority !== undefined && src.bagSeedPriority !== null) {
        cfg.bagSeedPriority = normalizeBagSeedPriority(src.bagSeedPriority);
    }

    if (src.bagSeedMultiLandReservationEnabled !== undefined && src.bagSeedMultiLandReservationEnabled !== null) {
        cfg.bagSeedMultiLandReservationEnabled = !!src.bagSeedMultiLandReservationEnabled;
    }

    if (src.bagSeedLandTypes !== undefined && src.bagSeedLandTypes !== null) {
        cfg.bagSeedLandTypes = normalizeBagSeedLandTypes(src.bagSeedLandTypes);
    }

    if (src.bagSeedFallbackStrategy !== undefined && src.bagSeedFallbackStrategy !== null) {
        cfg.bagSeedFallbackStrategy = normalizeBagSeedFallbackStrategy(src.bagSeedFallbackStrategy, cfg.bagSeedFallbackStrategy);
    }

    if (src.autoAcceptFriendMinLevel !== undefined && src.autoAcceptFriendMinLevel !== null) {
        cfg.autoAcceptFriendMinLevel = normalizeAutoAcceptFriendMinLevel(src.autoAcceptFriendMinLevel, cfg.autoAcceptFriendMinLevel);
    }

    if (src.autoAcceptRequireOwnLevel !== undefined && src.autoAcceptRequireOwnLevel !== null) {
        cfg.autoAcceptRequireOwnLevel = !!src.autoAcceptRequireOwnLevel;
    }

    if (src.autoAcceptHarvestStealEnabled !== undefined && src.autoAcceptHarvestStealEnabled !== null) {
        cfg.autoAcceptHarvestStealEnabled = !!src.autoAcceptHarvestStealEnabled;
    }

    if (src.autoAcceptHarvestStealHarvest !== undefined && src.autoAcceptHarvestStealHarvest !== null) {
        cfg.autoAcceptHarvestStealHarvest = normalizeAutoAcceptHarvestStealHarvest(src.autoAcceptHarvestStealHarvest, cfg.autoAcceptHarvestStealHarvest);
    }

    if (src.autoAcceptHarvestStealSteal !== undefined && src.autoAcceptHarvestStealSteal !== null) {
        cfg.autoAcceptHarvestStealSteal = normalizeAutoAcceptHarvestStealSteal(src.autoAcceptHarvestStealSteal, cfg.autoAcceptHarvestStealSteal);
    }

    return cfg;
}

function normalizeAccountConfig(input: unknown, fallback: AccountConfig = accountFallbackConfig): AccountConfig {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    const cfg = cloneAccountConfig(fallback || DEFAULT_ACCOUNT_CONFIG);
    return mergeAccountConfigPatch(cfg, src, { migrateLegacyMasterSwitches: true, strict: false });
}

// ============ Global Config (mutable shared state) ============

accountFallbackConfig = {
    ...DEFAULT_ACCOUNT_CONFIG,
    automation: { ...DEFAULT_ACCOUNT_CONFIG.automation, fertilizer_land_types: [...DEFAULT_FERTILIZER_LAND_TYPES] },
    intervals: { ...DEFAULT_ACCOUNT_CONFIG.intervals },
    friendQuietHours: { ...DEFAULT_ACCOUNT_CONFIG.friendQuietHours },
    knownFriendGids: [],
    knownFriendGidSyncCooldownSec: DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    friendsListCacheTtlSec: DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
};

const globalConfig: GlobalConfig = {
    accountConfigs: {},
    defaultAccountConfig: cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG),
    ui: {
        theme: 'light',
    },
    offlineReminder: { ...DEFAULT_OFFLINE_REMINDER },
    systemConfig: null,
};

function resolveAccountId(accountId: unknown): string {
    const direct = (accountId !== undefined && accountId !== null) ? String(accountId).trim() : '';
    if (direct) return direct;
    const envId = String((process as any).env.FARM_ACCOUNT_ID || '').trim();
    return envId;
}

function loadGlobalConfig(): void {
    try {
        ensureDataDir();
        const data: any = configStorage.load({ migrate: !process.env.FARM_ACCOUNT_ID });
        if (data && typeof data === 'object') {
            accountFallbackConfig = cloneAccountConfig(DEFAULT_ACCOUNT_CONFIG);
            globalConfig.defaultAccountConfig = cloneAccountConfig(accountFallbackConfig);

            const cfgMap = (data.accountConfigs && typeof data.accountConfigs === 'object')
                ? data.accountConfigs
                : {};
            globalConfig.accountConfigs = Object.create(null);
            for (const [id, cfg] of Object.entries(cfgMap)) {
                const sid = String(id || '').trim();
                if (!sid) continue;
                globalConfig.accountConfigs[sid] = normalizeAccountConfig(cfg, DEFAULT_ACCOUNT_CONFIG);
            }
            if (data.loginSettings && typeof data.loginSettings === 'object') globalConfig.loginSettings = data.loginSettings;
            globalConfig.ui = { ...globalConfig.ui, ...(data.ui || {}) };
            const theme = String(globalConfig.ui.theme || '').toLowerCase();
            globalConfig.ui.theme = theme === 'light' ? 'light' : 'dark';

            // offlineReminder normalization done in global-config
            if (data.offlineReminder && typeof data.offlineReminder === 'object') {
                globalConfig.offlineReminder = data.offlineReminder;
            }


            if (data.systemConfig && typeof data.systemConfig === 'object') {
                const srcDevice = (data.systemConfig.deviceInfo && typeof data.systemConfig.deviceInfo === 'object')
                    ? data.systemConfig.deviceInfo : {};
                const deviceOs = String(srcDevice.os || data.systemConfig.os || 'Windows').trim();
                const savedTopVersion = String(data.systemConfig.clientVersion || '').trim();
                const savedDeviceVersion = String(srcDevice.clientVersion || '').trim();
                const savedVersion = savedDeviceVersion || savedTopVersion;
                const savedVersionUpdatedAt = Number(data.systemConfig.clientVersionUpdatedAt);
                const {
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                } = resolveClientVersion(savedVersion, savedVersionUpdatedAt);
                const wxVersion = resolveClientVersion(data.systemConfig.wxClientVersion, data.systemConfig.wxClientVersionUpdatedAt, 'wx');
                const normalizedSystemConfig = {
                    serverUrl: String(data.systemConfig.serverUrl || '').trim(),
                    clientVersion: deviceClientVersion,
                    clientVersionUpdatedAt: deviceClientVersionUpdatedAt,
                    wxClientVersion: wxVersion.clientVersion,
                    wxClientVersionUpdatedAt: wxVersion.clientVersionUpdatedAt,
                    os: deviceOs,
                    timeZone: DEFAULT_TIME_ZONE,
                    deviceInfo: {
                        os: deviceOs,
                        clientVersion: deviceClientVersion,
                        sysSoftware: String(srcDevice.sysSoftware || 'Windows').trim(),
                        network: String(srcDevice.network || 'wifi').trim(),
                        memory: String(srcDevice.memory || '16384').trim(),
                        deviceId: String(srcDevice.deviceId || 'DESKTOP-PC<WPC>').trim(),
                        userAgent: String(srcDevice.userAgent || '').trim(),
                    },
                };
                systemConfigMigrated = savedTopVersion !== deviceClientVersion
                    || savedDeviceVersion !== deviceClientVersion
                    || Number(data.systemConfig.clientVersionUpdatedAt) !== deviceClientVersionUpdatedAt
                    || data.systemConfig.wxClientVersion !== wxVersion.clientVersion
                    || Number(data.systemConfig.wxClientVersionUpdatedAt) !== wxVersion.clientVersionUpdatedAt
                    || data.systemConfig.timeZone !== normalizedSystemConfig.timeZone;
                globalConfig.systemConfig = normalizedSystemConfig;
            }
        }
    } catch (e: any) {
        console.error('加载配置失败:', e.message);
        throw storageError('读取', STORE_FILE, e);
    }
}

module.exports = {
    // File paths
    STORE_FILE,
    configStorage,
    ACCOUNTS_FILE,
    KNOWN_FRIEND_GIDS_DIR,
    // Constants
    ALLOWED_PLANTING_STRATEGIES,
    ALLOWED_BAG_SEED_FALLBACK_STRATEGIES,
    PUSHOO_CHANNELS,
    DEFAULT_FERTILIZER_LAND_TYPES,
    FERTILIZER_LAND_TYPE_SET,
    INTERVAL_MAX_SEC,
    DEFAULT_KNOWN_FRIEND_GID_SYNC_COOLDOWN_SEC,
    DEFAULT_FRIENDS_LIST_CACHE_TTL_SEC,
    DEFAULT_OFFLINE_REMINDER,
    DEFAULT_ACCOUNT_CONFIG,
    ALLOWED_AUTOMATION_KEYS,
    // Mutable shared state (by reference)
    globalConfig,
    get accountFallbackConfig() { return accountFallbackConfig; },
    set accountFallbackConfig(v: AccountConfig) { accountFallbackConfig = v; },
    get systemConfigMigrated() { return systemConfigMigrated; },
    set systemConfigMigrated(v: boolean) { systemConfigMigrated = !!v; },
    // Helpers
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedPriority,
    normalizeBagSeedLandTypes,
    normalizeBagSeedFallbackStrategy,
    normalizeFertilizerMode,
    normalizeFertilizerLandTypes,
    normalizeTimeString,
    normalizeIntervals,
    normalizeIntervalRangeSec,
    intervalsToRuntimeMs,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
    mergeAccountConfigPatch,
    normalizeAccountConfig,
    normalizePetAutomationSetting,
    cloneAccountConfig,
    resolveAccountId,
    loadGlobalConfig,
};
