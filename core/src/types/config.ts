import type { NotificationTypes } from '../config/notification-types';
import type { RanchAutomationConfig } from '../config/ranch-automation';
export {};
export type PlantingStrategy =
  | 'preferred'
  | 'level'
  | 'max_exp'
  | 'max_fert_exp'
  | 'max_profit'
  | 'max_fert_profit'
  | 'bag_priority'
  | 'bag_smart';

export type BagSeedFallbackStrategy = Exclude<PlantingStrategy, 'bag_priority' | 'bag_smart'>;

export type FertilizerMode = 'both' | 'normal' | 'organic' | 'smart' | 'none' | 'normal_ripen' | 'organic_ripen';

export type FertilizerLandType = 'blue-crystal' | 'purple-gold' | 'gold' | 'black' | 'red' | 'normal';

export interface AutomationConfig extends RanchAutomationConfig {
  farm: boolean;
  farm_harvest_tiangong: boolean;
  farm_push: boolean;
  farm_growth_task_planting: boolean;
  farm_auto_illustrated: boolean;
  solar_auto_claim: boolean;
  solar_auto_answer: boolean;
  activity_deadline_notify?: boolean;
  daily_report?: boolean;
  daily_report_hour?: number;
  farm_auto_collection_rewards: boolean;
  pet_maturity_guard: boolean;
  pet_guard_dog_id: number;
  pet_guard_lead_seconds: number;
  pet_auto_feed: boolean;
  pet_feed_keep_days: number;
  pet_guard_max_seconds: number;
  pet_guard_recall_seconds: number;
  pet_auto_buy_food: boolean;
  pet_buy_food_min_count: number;
  pet_buy_food_count: number;
  pet_buy_food_item_id: number;
  land_upgrade: boolean;
  friend_auto_accept: boolean;
  friend_help_exp_limit: boolean;
  friend_steal: boolean;
  friend_help: boolean;
  friend_bad: boolean;
  friend_help_protect_dog_only: boolean
  friend_help_protect_dog_ignore_exp_limit: boolean;
  /** 密友关系等级 >= 4 且对方未关闭权限时，巡查好友顺带帮收成熟作物 */
  friend_close_help_harvest: boolean;
  /** 密友关系等级 >= 4 且对方未关闭权限时，巡查好友用自己背包种子帮种空地 */
  friend_close_help_plant: boolean;
  task: boolean;
  fertilizer_gift: boolean;
  /** 每日自动打开同气连枝礼包（101351，农场侧）。 */
  open_companion_gift: boolean;
  fertilizer_buy_organic: boolean;
  fertilizer_buy_normal: boolean;
  mystery_shop_auto_buy: boolean;
  mystery_shop_buy_types?: ('seed' | 'fertilizer' | 'golden_bug')[];
  mystery_shop_seed_tiers?: number[];
  mystery_shop_seed_ids?: number[];
  mystery_shop_allow_gold: boolean;
  mystery_shop_allow_coupon: boolean;
  mystery_shop_allow_gold_bean: boolean;
  mystery_shop_allow_diamond: boolean;
  mystery_shop_arrival_notify: boolean;
  mystery_shop_purchase_notify: boolean;
  rare_shop_auto_buy: boolean;
  rare_shop_only_uncollected: boolean;
  rare_shop_daily_gold: number;
  sell: boolean;
  sell_gold_fruits: boolean;
  fertilizer: FertilizerMode;
  fertilizer_multi_season: boolean;
  fertilizer_land_types: FertilizerLandType[];
  fertilizer_smart_seconds: number;
  skip_own_weed_bug: boolean;
  farm_auto_clean_interaction_items?: boolean;
  farm_auto_ignite_fireworks?: boolean;
  show_manual_fertilizer: boolean;
  travel_auto_enabled?: boolean;
  travel_auto_depart?: boolean;
  travel_auto_claim_initial?: boolean;
  travel_auto_claim_letter?: boolean;
  travel_auto_claim_settle?: boolean;
  travel_auto_claim_pass?: boolean;
  journey_auto_claim_pass?: boolean;
  travel_auto_claim_album?: boolean;
  travel_auto_activate_collection?: boolean;
  travel_auto_claim_card?: boolean;
  travel_auto_guard_swap?: boolean;
  travel_auto_guard_protect_min?: number;
  travel_auto_dog_priority?: string[];
  travel_auto_dog_strategy?: 'priority' | 'smart' | 'random' | 'fastest';
  travel_auto_dog_strict?: boolean;
  travel_auto_food_strategy?: 'smart' | 'priority' | 'gold_first' | 'highest_level';
  travel_auto_food_priority?: string[];
  travel_auto_food_count?: number;
  travel_auto_food_shortage?: 'strict' | 'downgrade';
  travel_auto_toy_strategy?: 'none' | 'smart' | 'priority' | 'highest_rarity';
  travel_auto_toy_priority?: string[];
  travel_auto_toy_reserve?: number;
  travel_auto_budget_enabled?: boolean;
  travel_auto_limits?: Record<string, number>;
  travel_auto_reserves?: Record<string, number>;
  firework_auto_enabled?: boolean;
  firework_auto_gids?: string[];
  firework_auto_item_id?: number;
  firework_auto_daily_limit?: number;
  firework_auto_reserve?: number;
  travel_auto_buy_food?: boolean;
  travel_auto_buy_allow_gold?: boolean;
  travel_auto_buy_allow_coupon?: boolean;
  travel_auto_buy_allow_diamond?: boolean;
  travel_auto_invite?: boolean;
  travel_auto_join?: boolean;
  travel_auto_invite_uids?: string[];
  close_friend_auto_enabled?: boolean;
  close_friend_auto_interval_minutes?: number;
  close_friend_auto_place_item?: boolean;
  close_friend_auto_claim_reward?: boolean;
  close_friend_auto_gids?: string[];
  close_friend_auto_item_id?: number;
  close_friend_auto_daily_limit?: number;
  close_friend_auto_reserve?: number;
  winter_wish_auto_claim?: boolean;
  winter_wish_auto_draw?: 0 | 1 | 10;
  winter_wish_auto_max_tickets?: number;
  winter_wish_auto_reserve_tickets?: number;
  winter_wish_auto_exchange_id?: string;
  winter_wish_auto_reserve_stardust?: number;
  restaurant_auto_orders?: boolean;
  restaurant_auto_restock?: boolean;
  restaurant_auto_clean_trash?: boolean;
  restaurant_auto_shelf?: boolean;
  restaurant_auto_recycle?: boolean;
  restaurant_dish_strategy?: 'level' | 'exp' | 'profit' | 'preferred';
  restaurant_fallback_strategy?: 'level' | 'exp' | 'profit';
  restaurant_main_dish?: number;
  restaurant_side_dish?: number;
  restaurant_allow_stock_loss?: boolean;
  restaurant_shelf_slot_mode?: 'all' | 'single_best';
  restaurant_auto_research?: boolean;
  restaurant_auto_speed_research?: boolean;
  restaurant_auto_study?: boolean;
  restaurant_fast_study?: boolean;
  restaurant_auto_send_flower?: boolean;
  restaurant_flower_friend_gids?: string[];
  restaurant_auto_staff_claim?: boolean;
  restaurant_auto_hire?: boolean;
  restaurant_hire_hours?: 6 | 12 | 24;
  restaurant_hire_duration_by_grade?: boolean;
  restaurant_hire_allow_no_buff?: boolean;
  restaurant_auto_dismiss?: boolean;
  restaurant_dismiss_min_grade?: 2 | 3;
  restaurant_auto_trust_check?: boolean;
  restaurant_auto_buy_takeout?: boolean;
  restaurant_auto_buy_takeout_diamond?: boolean;
  restaurant_auto_buy_takeout_voucher?: boolean;
  restaurant_auto_buy_takeout_count?: number;
  restaurant_auto_use_takeout?: boolean;
  restaurant_event_claim?: boolean;
  restaurant_auto_tasks?: boolean;
  restaurant_auto_daily_gift?: boolean;
  restaurant_auto_share?: boolean;
  restaurant_auto_clean_social?: boolean;
  restaurant_auto_friend_interact?: boolean;
  restaurant_auto_build?: boolean;
  restaurant_auto_skin?: boolean;
  restaurant_check_seconds?: number;
  restaurant_check_minutes?: number;
  restaurant_check_min_seconds?: number;
  restaurant_check_max_seconds?: number;
  restaurant_friend_check_min_seconds?: number;
  restaurant_friend_check_max_seconds?: number;
  restaurant_quiet_enabled?: boolean;
  restaurant_quiet_start?: string;
  restaurant_quiet_end?: string;
  restaurant_quiet_continue_own?: boolean;
  restaurant_action_delay_seconds?: number;
  restaurant_study_delay_seconds?: number;
  restaurant_restock_threshold_percent?: number;
  restaurant_coin_budget_enabled?: boolean;
  restaurant_coin_daily_limit?: number;
  restaurant_coin_reserve?: number;
}

export interface IntervalConfig {
  farm: number;
  farmMin: number;
  farmMax: number;
  friendMin: number;
  protectDogHelpMin: number
  protectDogHelpMax: number
  friendMax: number;
  helpMin: number;
  helpMax: number;
  stealMin: number;
  stealMax: number;
  [key: string]: number;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
  continueFarm: boolean;
}

export interface StealQuietHoursConfig {
  enabled: boolean;
  start: string;
  end: string;
}

export interface AccountConfig {
  runtimeOverrides?: import('../config/account-runtime').AccountRuntimeOverrides;
  plantingLandOverrides?: Record<string, number>;
  twoByTwoRegion?: number[];
  automation: AutomationConfig;
  plantingStrategy: PlantingStrategy;
  preferredSeedId: number;
  intervals: IntervalConfig;
  friendQuietHours: QuietHoursConfig;
  friendStealQuietHours?: StealQuietHoursConfig;
  knownFriendGids: number[];
  knownFriendGidSyncCooldownSec: number;
  friendsListCacheTtlSec: number;
  friendBlacklist: number[];
  stealBlacklist?: number[];
  ranchFriendBlacklist: number[];
  plantBlacklist: number[];
  plantBlacklistMode?: 'blacklist' | 'whitelist';
  stealDelaySeconds: number;
  plantOrderRandom: boolean;
  plantDelaySeconds: number;
  fertilizerBuyOrganicCount: number;
  fertilizerBuyOrganicThresholdHours: number;
  fertilizerBuyNormalCount: number;
  fertilizerBuyNormalThresholdHours: number;
  fertilizerBuyCheckIntervalMinutes: number;
  /** 每天检查邮箱奖励的时间（0-23 点，默认 10 点）；到点后每天只触发一次。 */
  emailClaimHour: number;
  automationPausedUntil: number;
  bagSeedPriority: number[];
  /** 是否为明确排在前面的多格背包种子保留尚未连成布局的空地。 */
  bagSeedMultiLandReservationEnabled: boolean;
  /** seedId -> 允许种植的土地类型。缺 key 视为不限制。 */
  bagSeedLandTypes: Record<string, FertilizerLandType[]>;
  bagSeedFallbackStrategy: BagSeedFallbackStrategy;
  autoAcceptFriendMinLevel: number;
  autoAcceptRequireOwnLevel: boolean;
  autoAcceptHarvestStealEnabled: boolean;
  autoAcceptHarvestStealHarvest: number;
  autoAcceptHarvestStealSteal: number;
}

export interface OfflineReminderChannel {
  qrImages?: boolean;
  channel: string;
  enabled: boolean;
  endpoint: string;
  token: string;
  secret: string;
}

export interface OfflineReminder {
  adminChannelsUnified?: boolean;
  adminNotificationTypesUnified?: boolean;
  notificationTypes: NotificationTypes;
  channels: OfflineReminderChannel[];
  channel: string;
  endpoint: string;
  token: string;
  secret: string;
  title: string;
  msg: string;
  offlineDeleteSec: number;
  ledgerPushIntervalMinutes?: number;
}

export interface UIConfig {
  theme: 'light' | 'dark';
}

export interface DeviceInfo {
  os: string;
  clientVersion: string;
  sysSoftware: string;
  network: string;
  memory: string;
  deviceId: string;
  userAgent: string;
}

export interface SystemConfig {
  runtimeScope?: 'owner';
  serverUrl: string;
  clientVersion: string;
  clientVersionUpdatedAt?: number;
  wxClientVersion: string;
  wxClientVersionUpdatedAt?: number;
  platform: string;
  os: string;
  timeZone: string;
  deviceInfo: DeviceInfo;
}

export type SavedSystemConfig = Omit<SystemConfig, 'platform'>;

export type QqQrLoginMode = 'external' | 'companion';

export interface LoginSettings {
  wechatQrLogin: boolean;
  qqQrLogin: boolean;
  qqQrMode?: QqQrLoginMode;
  napCatEndpoint: string;
  napCatSignature: string;
}

export interface GlobalConfig {
  loginSettings?: LoginSettings;
  accountConfigs: Record<string, AccountConfig>;
  defaultAccountConfig: AccountConfig;
  ui: UIConfig;
  offlineReminder: OfflineReminder;
  systemConfig: SavedSystemConfig | null;
}
