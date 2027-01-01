import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

type RanchFeedStage = 'any' | 'longest' | 'to_production' | 'near_harvest'

export interface AutomationConfig {
  travel_auto_join?: boolean
  travel_auto_budget_enabled?: boolean
  travel_auto_limits?: Record<string, number>
  travel_auto_reserves?: Record<string, number>
  firework_auto_enabled?: boolean
  firework_auto_gids?: string[]
  firework_auto_item_id?: number
  firework_auto_daily_limit?: number
  firework_auto_reserve?: number
  ranch_market_all_goods?: boolean
  ranch_market_ticket?: boolean
  ranch_market_per_goods?: number
  ranch_market_budget_enabled?: boolean
  ranch_market_daily_poop?: number
  ranch_market_daily_ticket?: number
  ranch_market_daily_pinecone?: number
  ranch_market_keep_poop?: number
  ranch_market_keep_ticket?: number
  ranch_market_keep_pinecone?: number
  ranch_can_limits_enabled?: boolean
  ranch_can_daily_normal_minutes?: number
  ranch_can_daily_organic_minutes?: number
  ranch_can_keep_normal_minutes?: number
  ranch_can_keep_organic_minutes?: number
  ranch_can_keep_normal_items?: number
  ranch_can_keep_organic_items?: number
  ranch_friend_enabled?: boolean
  ranch_harvest?: boolean
  ranch_produce?: boolean
  ranch_buy?: boolean
  ranch_upgrade?: boolean
  ranch_activate_shed?: boolean
  ranch_sell?: boolean
  ranch_prefer_giant_cubs?: boolean
  ranch_market_organic?: boolean
  ranch_market_organic_poop?: boolean
  ranch_market_organic_pinecone?: boolean
  ranch_market_discount_pinecone?: boolean
  ranch_grass?: boolean
  ranch_grass_buy?: boolean
  ranch_grass_threshold_percent?: number
  ranch_fill_cans?: boolean
  ranch_feed_normal?: boolean
  ranch_feed_normal_stage?: RanchFeedStage
  ranch_feed_organic?: boolean
  ranch_feed_organic_stage?: RanchFeedStage
  ranch_clean?: boolean
  ranch_stroke?: boolean
  ranch_friend_steal?: boolean
  ranch_friend_produce?: boolean
  ranch_friend_clean?: boolean
  ranch_friend_mosquito?: boolean
  ranch_task?: boolean
  ranch_illustrated?: boolean
  ranch_share?: boolean
  ranch_shine_research?: boolean
  ranch_lab_allow_coupon?: boolean
  ranch_lab_coupon_limit?: number
  ranch_lab_plan?: 'illustrated' | 'fixed'
  ranch_lab_animals?: number[]
  ranch_lab_animal?: number
  ranch_shine_stock?: boolean
  ranch_shine_place?: boolean
  ranch_shine_claim?: boolean
  ranch_open_shiny_gift?: boolean
  ranch_daily_benefit?: boolean
  ranch_check_minutes?: number
  ranch_check_min_seconds?: number
  ranch_check_max_seconds?: number
  ranch_friend_check_min_seconds?: number
  ranch_friend_check_max_seconds?: number
  ranch_quiet_enabled?: boolean
  ranch_quiet_start?: string
  ranch_quiet_end?: string
  ranch_quiet_continue_own?: boolean
  ranch_stocking_delay_seconds?: number
  ranch_steal_delay_seconds?: number
  ranch_strategy?: string
  ranch_bag_fallback?: string
  ranch_coop_animal?: number
  ranch_shed_animal?: number
  ranch_coop_rotation?: number[]
  ranch_shed_rotation?: number[]
  ranch_coop_cub_priority?: number[]
  ranch_shed_cub_priority?: number[]
  farm?: boolean
  farm_harvest_tiangong?: boolean
  farm_push?: boolean
  farm_growth_task_planting?: boolean
  farm_auto_illustrated?: boolean
  solar_auto_claim?: boolean
  solar_auto_answer?: boolean
  activity_deadline_notify?: boolean
  daily_report?: boolean
  daily_report_hour?: number
  farm_auto_collection_rewards?: boolean
  pet_maturity_guard?: boolean
  pet_guard_dog_id?: number
  pet_guard_lead_seconds?: number
  pet_auto_feed?: boolean
  pet_feed_keep_days?: number
  pet_guard_max_seconds?: number
  pet_guard_recall_seconds?: number
  pet_auto_buy_food?: boolean
  pet_buy_food_min_count?: number
  pet_buy_food_count?: number
  pet_buy_food_item_id?: number
  land_upgrade?: boolean
  friend_auto_accept?: boolean
  task?: boolean
  sell?: boolean
  sell_gold_fruits?: boolean
  fertilizer?: string
  fertilizer_multi_season?: boolean
  fertilizer_land_types?: string[]
  fertilizer_smart_seconds?: number
  friend_steal?: boolean
  friend_help?: boolean
  friend_bad?: boolean
  friend_help_exp_limit?: boolean
  friend_help_protect_dog_only?: boolean
  friend_help_protect_dog_ignore_exp_limit?: boolean
  friend_close_help_harvest?: boolean
  friend_close_help_plant?: boolean
  fertilizer_gift?: boolean
  open_companion_gift?: boolean
  fertilizer_buy_organic?: boolean
  fertilizer_buy_normal?: boolean
  mystery_shop_auto_buy?: boolean
  mystery_shop_buy_types?: ('seed' | 'fertilizer' | 'golden_bug')[]
  mystery_shop_seed_tiers?: number[]
  mystery_shop_seed_ids?: number[]
  mystery_shop_allow_gold?: boolean
  mystery_shop_allow_coupon?: boolean
  mystery_shop_allow_gold_bean?: boolean
  mystery_shop_allow_diamond?: boolean
  mystery_shop_arrival_notify?: boolean
  mystery_shop_purchase_notify?: boolean
  rare_shop_auto_buy?: boolean
  rare_shop_only_uncollected?: boolean
  rare_shop_daily_gold?: number
  skip_own_weed_bug?: boolean
  farm_auto_clean_interaction_items?: boolean
  farm_auto_ignite_fireworks?: boolean
  show_manual_fertilizer?: boolean
  travel_auto_enabled?: boolean
  travel_auto_depart?: boolean
  travel_auto_claim_initial?: boolean
  travel_auto_claim_letter?: boolean
  travel_auto_claim_settle?: boolean
  travel_auto_claim_pass?: boolean
  journey_auto_claim_pass?: boolean
  travel_auto_claim_album?: boolean
  travel_auto_activate_collection?: boolean
  travel_auto_claim_card?: boolean
  travel_auto_guard_swap?: boolean
  travel_auto_guard_protect_min?: number
  travel_auto_dog_strategy?: 'priority' | 'smart' | 'random' | 'fastest'
  travel_auto_dog_priority?: string[]
  travel_auto_dog_strict?: boolean
  travel_auto_food_strategy?: 'smart' | 'priority' | 'gold_first' | 'highest_level'
  travel_auto_food_priority?: string[]
  travel_auto_food_count?: number
  travel_auto_food_shortage?: 'strict' | 'downgrade'
  travel_auto_toy_strategy?: 'none' | 'smart' | 'priority' | 'highest_rarity'
  travel_auto_toy_priority?: string[]
  travel_auto_toy_reserve?: number
  travel_auto_buy_food?: boolean
  travel_auto_buy_allow_gold?: boolean
  travel_auto_buy_allow_coupon?: boolean
  travel_auto_buy_allow_diamond?: boolean
  travel_auto_invite?: boolean
  travel_auto_invite_uids?: string[]
  close_friend_auto_enabled?: boolean
  close_friend_auto_interval_minutes?: number
  close_friend_auto_place_item?: boolean
  close_friend_auto_claim_reward?: boolean
  close_friend_auto_gids?: string[]
  close_friend_auto_item_id?: number
  close_friend_auto_daily_limit?: number
  close_friend_auto_reserve?: number
  winter_wish_auto_claim?: boolean
  winter_wish_auto_draw?: 0 | 1 | 10
  winter_wish_auto_max_tickets?: number
  winter_wish_auto_reserve_tickets?: number
  winter_wish_auto_exchange_id?: string
  winter_wish_auto_reserve_stardust?: number
  restaurant_auto_orders?: boolean
  restaurant_auto_restock?: boolean
  restaurant_auto_clean_trash?: boolean
  restaurant_auto_shelf?: boolean
  restaurant_auto_recycle?: boolean
  restaurant_dish_strategy?: 'level' | 'exp' | 'profit' | 'preferred'
  restaurant_fallback_strategy?: 'level' | 'exp' | 'profit'
  restaurant_main_dish?: number
  restaurant_side_dish?: number
  restaurant_allow_stock_loss?: boolean
  restaurant_shelf_slot_mode?: 'all' | 'single_best'
  restaurant_auto_research?: boolean
  restaurant_research_priority?: 'high' | 'low'
  restaurant_auto_speed_research?: boolean
  restaurant_auto_study?: boolean
  restaurant_fast_study?: boolean
  restaurant_auto_send_flower?: boolean
  restaurant_flower_friend_gids?: string[]
  restaurant_auto_staff_claim?: boolean
  restaurant_auto_hire?: boolean
  restaurant_hire_hours?: 6 | 12 | 24
  restaurant_hire_duration_by_grade?: boolean
  restaurant_hire_allow_no_buff?: boolean
  restaurant_auto_dismiss?: boolean
  restaurant_dismiss_min_grade?: 2 | 3
  restaurant_auto_trust_check?: boolean
  restaurant_auto_buy_takeout?: boolean
  restaurant_auto_buy_takeout_diamond?: boolean
  restaurant_auto_buy_takeout_voucher?: boolean
  restaurant_auto_buy_takeout_count?: number
  restaurant_auto_use_takeout?: boolean
  restaurant_event_claim?: boolean
  restaurant_auto_tasks?: boolean
  restaurant_auto_daily_gift?: boolean
  restaurant_auto_share?: boolean
  restaurant_auto_clean_social?: boolean
  restaurant_auto_friend_interact?: boolean
  restaurant_auto_build?: boolean
  restaurant_auto_skin?: boolean
  restaurant_check_minutes?: number
  restaurant_check_seconds?: number
  restaurant_check_min_seconds?: number
  restaurant_check_max_seconds?: number
  restaurant_friend_check_min_seconds?: number
  restaurant_friend_check_max_seconds?: number
  restaurant_quiet_enabled?: boolean
  restaurant_quiet_start?: string
  restaurant_quiet_end?: string
  restaurant_quiet_continue_own?: boolean
  restaurant_action_delay_seconds?: number
  restaurant_study_delay_seconds?: number
  restaurant_restock_threshold_percent?: number
  restaurant_coin_budget_enabled?: boolean
  restaurant_coin_daily_limit?: number
  restaurant_coin_reserve?: number
}

export interface IntervalsConfig {
  farm?: number
  friend?: number
  farmMin?: number
  farmMax?: number
  friendMin?: number
  protectDogHelpMin?: number
  protectDogHelpMax?: number
  protectDogHelpSeconds?: number
  friendMax?: number
  helpMin?: number
  helpMax?: number
  stealMin?: number
  stealMax?: number
}

export interface FriendQuietHoursConfig {
  enabled?: boolean
  start?: string
  end?: string
  continueFarm?: boolean
}

export interface FriendStealQuietHoursConfig {
  enabled?: boolean
  start?: string
  end?: string
}

export interface PushChannelOption {
  label: string
  value: string
  docUrl: string
}

export const PUSH_CHANNEL_OPTIONS: PushChannelOption[] = [
  { label: 'QQ 机器人（官方）', value: 'qqbot', docUrl: 'https://bot.q.qq.com/wiki/' },
  { label: 'Webhook(自定义接口)', value: 'webhook', docUrl: '' },
  { label: 'Qmsg 酱', value: 'qmsg', docUrl: 'https://qmsg.zendee.cn/' },
  { label: 'Server 酱', value: 'serverchan', docUrl: 'https://sct.ftqq.com/' },
  { label: 'Push Plus', value: 'pushplus', docUrl: 'https://www.pushplus.plus/' },
  { label: 'Push Plus Hxtrip', value: 'pushplushxtrip', docUrl: 'https://pushplus.hxtrip.com/' },
  { label: '钉钉', value: 'dingtalk', docUrl: 'https://open.dingtalk.com/document/orgapp/customize-robot-security-settings' },
  { label: '企业微信', value: 'wecom', docUrl: 'https://guole.fun/posts/626/' },
  { label: 'Bark', value: 'bark', docUrl: 'https://github.com/Finb/Bark' },
  { label: 'Go-cqhttp', value: 'gocqhttp', docUrl: 'https://docs.go-cqhttp.org/api/' },
  { label: 'OneBot', value: 'onebot', docUrl: 'https://docs.go-cqhttp.org/api/' },
  { label: 'Atri', value: 'atri', docUrl: 'https://blog.tianli0.top/' },
  { label: 'PushDeer', value: 'pushdeer', docUrl: 'https://www.pushdeer.com/' },
  { label: 'iGot', value: 'igot', docUrl: 'https://push.hellyw.com/' },
  { label: 'Telegram', value: 'telegram', docUrl: 'https://core.telegram.org/bots' },
  { label: '飞书', value: 'feishu', docUrl: 'https://www.feishu.cn/hc/zh-CN/articles/360024984973' },
  { label: 'IFTTT', value: 'ifttt', docUrl: 'https://ifttt.com/maker_webhooks' },
  { label: '企业微信群机器人', value: 'wecombot', docUrl: 'https://developer.work.weixin.qq.com/document/path/91770' },
  { label: 'Discord', value: 'discord', docUrl: 'https://discord.com/developers/docs/resources/webhook#execute-webhook' },
  { label: 'WxPusher', value: 'wxpusher', docUrl: 'https://wxpusher.zjiecode.com/docs/#/' },
  { label: 'MeoW', value: 'meow', docUrl: 'https://www.chuckfang.com/MeoW/api_doc.html' },
]

export interface OfflineChannelConfig {
  qrImages?: boolean
  channel: string
  enabled: boolean
  endpoint: string
  token: string
  secret: string
}

export type PushChannelChange = Pick<OfflineChannelConfig, 'channel' | 'enabled'> & Partial<OfflineChannelConfig>

export interface OfflineConfig {
  notificationTypes?: {
    activityDeadline?: boolean
    dailyReport?: boolean
    offline: boolean
    mysteryArrival: boolean
    mysteryPurchase: boolean
    ledger?: boolean
    systemUpdate?: boolean
  }
  channel: string
  endpoint: string
  token: string
  secret: string
  channels: OfflineChannelConfig[]
  title: string
  msg: string
  offlineDeleteSec: number
  ledgerPushIntervalMinutes?: number
}

const VALID_PUSH_CHANNELS = new Set(PUSH_CHANNEL_OPTIONS.map(item => item.value))

export function getPushChannelLabel(channel: string): string {
  const key = String(channel || '').trim().toLowerCase()
  return PUSH_CHANNEL_OPTIONS.find(item => item.value === key)?.label || key || '未知渠道'
}

export function getPushChannelDocUrl(channel: string): string {
  const key = String(channel || '').trim().toLowerCase()
  return PUSH_CHANNEL_OPTIONS.find(item => item.value === key)?.docUrl || ''
}

export function isPushChannelConfigured(input?: Partial<OfflineChannelConfig>): boolean {
  if (!input)
    return false
  const channel = String(input.channel || '').trim().toLowerCase()
  if (!VALID_PUSH_CHANNELS.has(channel))
    return false
  const endpoint = String(input.endpoint || '').trim()
  const token = String(input.token || '').trim()
  const secret = String(input.secret || '').trim()
  if (channel === 'qqbot')
    return token.length > 0 && secret.length > 0 && endpoint.length > 0
  if (channel === 'webhook')
    return endpoint.length > 0
  if (channel === 'dingtalk')
    return endpoint.length > 0 || token.length > 0
  return token.length > 0
}

export function validateQqBotConfig(tokenInput: string, secretInput: string, endpointInput: string): string {
  const token = String(tokenInput || '').trim()
  const secret = String(secretInput || '').trim()
  const endpoint = String(endpointInput || '').trim()
  if (token && !/^[A-Za-z0-9_-]{4,64}$/.test(token))
    return 'QQ 机器人 AppID 格式无效'
  if (endpoint && !/^(?:(?:c2c|group):)?[A-Za-z0-9_-]{8,128}$/i.test(endpoint))
    return '目标接收 ID 格式无效（填写私聊 openid，群聊请加 group: 前缀）'
  if (!token || !secret || !endpoint)
    return '请完整填写 AppID、AppSecret 与目标接收 ID'
  return ''
}

export function validateDingTalkWebhook(endpointInput: string): string {
  const endpoint = String(endpointInput || '').trim()
  if (!endpoint)
    return '请填写钉钉机器人设置页提供的完整 Webhook 地址'
  try {
    const url = new URL(endpoint)
    const isOfficialWebhook = url.protocol === 'https:'
      && url.hostname.toLowerCase() === 'oapi.dingtalk.com'
      && url.pathname === '/robot/send'
      && !!url.searchParams.get('access_token')
    if (!isOfficialWebhook)
      return '钉钉 Webhook 地址格式不正确，请从群机器人设置页重新复制'
  }
  catch {
    return '钉钉 Webhook 地址格式不正确，请从群机器人设置页重新复制'
  }
  return ''
}

export function normalizeChannelEntry(raw: Partial<OfflineChannelConfig> | null | undefined): OfflineChannelConfig | null {
  if (!raw || typeof raw !== 'object')
    return null
  const channel = String(raw.channel || '').trim().toLowerCase()
  if (!VALID_PUSH_CHANNELS.has(channel))
    return null
  let endpoint = String(raw.endpoint || '').trim()
  let token = String(raw.token || '').trim()
  const secret = String(raw.secret || '').trim()

  if (channel === 'dingtalk') {
    if (!endpoint && token) {
      endpoint = /^https?:\/\//i.test(token)
        ? token
        : `https://oapi.dingtalk.com/robot/send?access_token=${encodeURIComponent(token)}`
    }
    token = ''
  }

  const configured = isPushChannelConfigured({ channel, endpoint, token, secret })
  if (!configured && !endpoint && !token && !secret)
    return null

  return {
    channel,
    enabled: raw.enabled === true && configured,
    qrImages: raw.qrImages === true,
    endpoint,
    token,
    secret,
  }
}

export function normalizeOfflineConfig(config?: Partial<OfflineConfig>): OfflineConfig {
  const rawChannel = String(config?.channel || 'webhook').trim().toLowerCase()
  let channel = VALID_PUSH_CHANNELS.has(rawChannel) ? rawChannel : 'webhook'
  let endpoint = String(config?.endpoint ?? '').trim()
  let token = String(config?.token ?? '').trim()
  let secret = String(config?.secret ?? '').trim()

  const hasExplicitChannels = Array.isArray(config?.channels)
  const channels: OfflineChannelConfig[] = []
  if (hasExplicitChannels) {
    const map = new Map<string, OfflineChannelConfig>()
    for (const item of config!.channels!) {
      const normalized = normalizeChannelEntry(item)
      if (!normalized)
        continue
      if (map.has(normalized.channel))
        map.delete(normalized.channel)
      map.set(normalized.channel, normalized)
    }
    channels.push(...map.values())
  }
  else {
    const migrated = normalizeChannelEntry({ channel, endpoint, token, secret, enabled: true })
    if (migrated && isPushChannelConfigured(migrated))
      channels.push(migrated)
  }

  const primary = channels.find(c => c.enabled)
  if (primary) {
    channel = primary.channel
    endpoint = primary.endpoint
    token = primary.token
    secret = primary.secret
  }
  else if (hasExplicitChannels) {
    channel = 'webhook'
    endpoint = ''
    token = ''
    secret = ''
  }

  const parsedDeleteSec = Number.parseInt(String(config?.offlineDeleteSec ?? 0), 10)
  const parsedLedgerInterval = Number.parseInt(String(config?.ledgerPushIntervalMinutes ?? 60), 10)
  const ledgerPushIntervalMinutes = Number.isFinite(parsedLedgerInterval) && parsedLedgerInterval > 0
    ? Math.max(15, Math.min(1440, parsedLedgerInterval))
    : 60
  return {
    channel,
    endpoint,
    token,
    secret,
    channels,
    notificationTypes: config?.notificationTypes
      ? {
          ...config.notificationTypes,
          ledger: config.notificationTypes.ledger === true,
          systemUpdate: config.notificationTypes.systemUpdate === true,
        }
      : undefined,
    title: typeof config?.title === 'string' ? config.title : '账号下线提醒',
    msg: typeof config?.msg === 'string' ? config.msg : '账号下线',
    offlineDeleteSec: Number.isFinite(parsedDeleteSec) && parsedDeleteSec >= 0 ? parsedDeleteSec : 0,
    ledgerPushIntervalMinutes,
  }
}

export interface UIConfig {
  theme?: string
}

export interface SettingsState {
  plantingLandOverrides: Record<string, number>
  twoByTwoRegion: number[]
  plantingStrategy: string
  preferredSeedId: number
  bagSeedPriority: number[]
  bagSeedMultiLandReservationEnabled: boolean
  bagSeedLandTypes: Record<string, string[]>
  bagSeedFallbackStrategy: string
  intervals: IntervalsConfig
  friendQuietHours: FriendQuietHoursConfig
  friendStealQuietHours?: FriendStealQuietHoursConfig
  automation: AutomationConfig
  ui: UIConfig
  offlineReminder: OfflineConfig
  stealDelaySeconds: number
  plantOrderRandom: boolean
  plantDelaySeconds: number
  fertilizerBuyOrganicCount: number
  fertilizerBuyOrganicThresholdHours: number
  fertilizerBuyNormalCount: number
  fertilizerBuyNormalThresholdHours: number
  fertilizerBuyCheckIntervalMinutes: number
  emailClaimHour: number
  automationPausedUntil: number
  autoAcceptFriendMinLevel: number
  autoAcceptRequireOwnLevel: boolean
  autoAcceptHarvestStealEnabled: boolean
  autoAcceptHarvestStealHarvest: number
  autoAcceptHarvestStealSteal: number
}

type SaveableSettingsKey
  = | 'plantingStrategy'
    | 'preferredSeedId'
    | 'bagSeedPriority'
    | 'bagSeedMultiLandReservationEnabled'
    | 'plantingLandOverrides'
    | 'twoByTwoRegion'
    | 'bagSeedLandTypes'
    | 'bagSeedFallbackStrategy'
    | 'intervals'
    | 'friendQuietHours'
    | 'friendStealQuietHours'
    | 'automation'
    | 'stealDelaySeconds'
    | 'plantOrderRandom'
    | 'plantDelaySeconds'
    | 'fertilizerBuyOrganicCount'
    | 'fertilizerBuyOrganicThresholdHours'
    | 'fertilizerBuyNormalCount'
    | 'fertilizerBuyNormalThresholdHours'
    | 'fertilizerBuyCheckIntervalMinutes'
    | 'emailClaimHour'
    | 'automationPausedUntil'
    | 'autoAcceptFriendMinLevel'
    | 'autoAcceptRequireOwnLevel'
    | 'autoAcceptHarvestStealEnabled'
    | 'autoAcceptHarvestStealHarvest'
    | 'autoAcceptHarvestStealSteal'

export type SettingsSavePayload = Partial<Pick<SettingsState, SaveableSettingsKey>>

const SAVEABLE_SETTINGS_KEYS: SaveableSettingsKey[] = [
  'plantingStrategy',
  'preferredSeedId',
  'bagSeedPriority',
  'bagSeedMultiLandReservationEnabled',
  'plantingLandOverrides',
  'twoByTwoRegion',
  'bagSeedLandTypes',
  'bagSeedFallbackStrategy',
  'intervals',
  'friendQuietHours',
  'friendStealQuietHours',
  'automation',
  'stealDelaySeconds',
  'plantOrderRandom',
  'plantDelaySeconds',
  'fertilizerBuyOrganicCount',
  'fertilizerBuyOrganicThresholdHours',
  'fertilizerBuyNormalCount',
  'fertilizerBuyNormalThresholdHours',
  'fertilizerBuyCheckIntervalMinutes',
  'emailClaimHour',
  'automationPausedUntil',
  'autoAcceptFriendMinLevel',
  'autoAcceptRequireOwnLevel',
  'autoAcceptHarvestStealEnabled',
  'autoAcceptHarvestStealHarvest',
  'autoAcceptHarvestStealSteal',
]

function createDefaultSettings(): SettingsState {
  return {
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    plantingLandOverrides: {},
    twoByTwoRegion: [],
    bagSeedFallbackStrategy: 'level',
    intervals: {},
    friendQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
    friendStealQuietHours: { enabled: false, start: '23:00', end: '07:00' },
    automation: {},
    ui: {},
    offlineReminder: normalizeOfflineConfig(),
    stealDelaySeconds: 0,
    plantOrderRandom: false,
    plantDelaySeconds: 0,
    fertilizerBuyOrganicCount: 10,
    fertilizerBuyOrganicThresholdHours: 10,
    fertilizerBuyNormalCount: 10,
    fertilizerBuyNormalThresholdHours: 10,
    fertilizerBuyCheckIntervalMinutes: 30,
    emailClaimHour: 10,
    automationPausedUntil: 0,
    autoAcceptFriendMinLevel: 0,
    autoAcceptRequireOwnLevel: false,
    autoAcceptHarvestStealEnabled: true,
    autoAcceptHarvestStealHarvest: 8,
    autoAcceptHarvestStealSteal: 1,
  }
}

function cloneValue<T>(value: T): T {
  if (value === undefined || value === null)
    return value
  return JSON.parse(JSON.stringify(value))
}

export const useSettingStore = defineStore('setting', () => {
  const settings = ref<SettingsState>(createDefaultSettings())
  const supportsPushChannels = ref<boolean | null>(null)
  const loading = ref(false)
  const loadedAccountId = ref('')
  let pendingRequests = 0
  let fetchRevision = 0
  let latestRequestedAccountId = ''
  let sessionRevision = 0

  function resetPrivateState() {
    sessionRevision++
    fetchRevision++
    latestRequestedAccountId = ''
    loadedAccountId.value = ''
    settings.value = createDefaultSettings()
    supportsPushChannels.value = null
    loading.value = false
    pendingRequests = 0
  }

  function beginRequest() {
    pendingRequests++
    loading.value = true
  }

  function endRequest() {
    pendingRequests = Math.max(0, pendingRequests - 1)
    loading.value = pendingRequests > 0
  }

  function applyFetchedSettings(data: any) {
    supportsPushChannels.value = Array.isArray(data.offlineReminder?.channels)
    const defaults = createDefaultSettings()
    settings.value = {
      plantingStrategy: data.strategy || defaults.plantingStrategy,
      preferredSeedId: data.preferredSeed || defaults.preferredSeedId,
      bagSeedPriority: cloneValue(data.bagSeedPriority ?? defaults.bagSeedPriority),
      bagSeedMultiLandReservationEnabled: data.bagSeedMultiLandReservationEnabled ?? defaults.bagSeedMultiLandReservationEnabled,
      bagSeedLandTypes: cloneValue(data.bagSeedLandTypes ?? defaults.bagSeedLandTypes),
      plantingLandOverrides: cloneValue(data.plantingLandOverrides ?? {}),
      twoByTwoRegion: cloneValue(data.twoByTwoRegion ?? []),
      bagSeedFallbackStrategy: data.bagSeedFallbackStrategy ?? defaults.bagSeedFallbackStrategy,
      intervals: cloneValue(data.intervals || defaults.intervals),
      friendQuietHours: {
        ...defaults.friendQuietHours,
        ...(cloneValue(data.friendQuietHours) || {}),
      },
      friendStealQuietHours: {
        ...defaults.friendStealQuietHours,
        ...(cloneValue(data.friendStealQuietHours) || {}),
      },
      automation: cloneValue(data.automation || defaults.automation),
      ui: cloneValue(data.ui || defaults.ui),
      offlineReminder: normalizeOfflineConfig(data.offlineReminder),
      stealDelaySeconds: data.stealDelaySeconds ?? defaults.stealDelaySeconds,
      plantOrderRandom: data.plantOrderRandom ?? defaults.plantOrderRandom,
      plantDelaySeconds: data.plantDelaySeconds ?? defaults.plantDelaySeconds,
      fertilizerBuyOrganicCount: data.fertilizerBuyOrganicCount ?? defaults.fertilizerBuyOrganicCount,
      fertilizerBuyOrganicThresholdHours: data.fertilizerBuyOrganicThresholdHours ?? defaults.fertilizerBuyOrganicThresholdHours,
      fertilizerBuyNormalCount: data.fertilizerBuyNormalCount ?? defaults.fertilizerBuyNormalCount,
      fertilizerBuyNormalThresholdHours: data.fertilizerBuyNormalThresholdHours ?? defaults.fertilizerBuyNormalThresholdHours,
      fertilizerBuyCheckIntervalMinutes: data.fertilizerBuyCheckIntervalMinutes ?? defaults.fertilizerBuyCheckIntervalMinutes,
      emailClaimHour: data.emailClaimHour ?? defaults.emailClaimHour,
      automationPausedUntil: data.automationPausedUntil ?? defaults.automationPausedUntil,
      autoAcceptFriendMinLevel: data.autoAcceptFriendMinLevel ?? defaults.autoAcceptFriendMinLevel,
      autoAcceptRequireOwnLevel: data.autoAcceptRequireOwnLevel ?? defaults.autoAcceptRequireOwnLevel,
      autoAcceptHarvestStealEnabled: data.autoAcceptHarvestStealEnabled ?? defaults.autoAcceptHarvestStealEnabled,
      autoAcceptHarvestStealHarvest: data.autoAcceptHarvestStealHarvest ?? defaults.autoAcceptHarvestStealHarvest,
      autoAcceptHarvestStealSteal: data.autoAcceptHarvestStealSteal ?? defaults.autoAcceptHarvestStealSteal,
    }
  }

  function applySavedSettings(payload: SettingsSavePayload, data: any) {
    const normalized = data && typeof data === 'object' ? data : {}
    for (const key of SAVEABLE_SETTINGS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) {
        if (key === 'automation' && payload.automation && typeof payload.automation === 'object') {
          settings.value.automation = {
            ...(settings.value.automation || {}),
            ...cloneValue(payload.automation),
          }
        }
        else {
          (settings.value as any)[key] = cloneValue(payload[key])
        }
      }
      if (Object.prototype.hasOwnProperty.call(normalized, key))
        (settings.value as any)[key] = cloneValue(normalized[key])
    }

    if (normalized.strategy !== undefined)
      settings.value.plantingStrategy = normalized.strategy || 'max_exp'
    if (normalized.preferredSeed !== undefined)
      settings.value.preferredSeedId = normalized.preferredSeed || 0
  }

  async function fetchSettings(accountId: string) {
    const session = sessionRevision
    const requestRevision = ++fetchRevision
    latestRequestedAccountId = accountId
    loadedAccountId.value = ''
    beginRequest()
    try {
      const { data } = await api.get('/api/settings', {
        headers: { 'x-account-id': accountId },
      })
      if (requestRevision !== fetchRevision)
        return false
      if (data && data.ok && data.data) {
        applyFetchedSettings(data.data)
        loadedAccountId.value = accountId
        return true
      }
      return false
    }
    finally {
      if (session === sessionRevision)
        endRequest()
    }
  }

  async function saveSettings(accountId: string, newSettings: SettingsSavePayload) {
    const session = sessionRevision
    if (!accountId)
      return { ok: false, error: '未选择账号' }

    const payload: SettingsSavePayload = {}
    for (const key of SAVEABLE_SETTINGS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(newSettings, key))
        (payload as any)[key] = cloneValue(newSettings[key])
    }

    if (Object.keys(payload).length === 0)
      return { ok: false, error: '没有需要保存的设置' }

    beginRequest()
    try {
      const { data } = await api.post('/api/settings/save', payload, {
        headers: { 'x-account-id': accountId },
        timeout: 15000,
      })
      if (session !== sessionRevision)
        return { ok: false, error: '登录用户已变更，请重新读取配置' }
      if (!data?.ok) {
        if (data?.saved && (!latestRequestedAccountId || latestRequestedAccountId === accountId)) {
          loadedAccountId.value = accountId
          applySavedSettings(payload, data.data)
        }
        return {
          ok: false,
          saved: !!data?.saved,
          unconfirmed: !!data?.unconfirmed,
          data: data?.data,
          error: getApiErrorMessage(data, '保存失败'),
        }
      }

      if (!latestRequestedAccountId || latestRequestedAccountId === accountId) {
        loadedAccountId.value = accountId
        applySavedSettings(payload, data.data)
      }
      return { ok: true, data: data.data }
    }
    catch (error: any) {
      return { ok: false, error: getApiErrorMessage(error, '保存失败') }
    }
    finally {
      if (session === sessionRevision)
        endRequest()
    }
  }

  async function saveOfflineConfig(config: Partial<OfflineConfig> & { enabled?: boolean }) {
    const session = sessionRevision
    beginRequest()
    try {
      let payload = cloneValue(config)
      if (supportsPushChannels.value === false && config.enabled !== undefined) {
        const { channel = 'webhook', endpoint = '', token = '', secret = '' } = config
        payload = config.enabled ? { channel, endpoint, token, secret } : { channel: 'webhook', endpoint: '', token: '', secret: '' }
      }
      const { data } = await api.post('/api/settings/offline-reminder', payload)
      if (session !== sessionRevision)
        return { ok: false, error: '登录用户已变更，请重新读取配置' }
      if (data && data.ok) {
        supportsPushChannels.value = Array.isArray(data.data?.channels)
        settings.value.offlineReminder = normalizeOfflineConfig(data.data)
        return { ok: true }
      }
      return { ok: false, error: '保存失败' }
    }
    catch (error: any) {
      return { ok: false, error: error?.response?.data?.error || error?.message || '保存失败' }
    }
    finally {
      if (session === sessionRevision)
        endRequest()
    }
  }

  return { settings, loading, loadedAccountId, supportsPushChannels, fetchSettings, saveSettings, saveOfflineConfig, resetPrivateState }
})
