<script lang="ts">
const SCOPED_DIR_FRESH_MS = 30_000
const scopedDirectoryCache = new Map<string, { items: any[], clockOffset: number, fetchedAt: number }>()
</script>

<script setup lang="ts">
import type { ActivityDirectoryItemDto } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import { activityHasGameplay } from '@/components/activity/gameplays'
import PetJourneyEntry from '@/components/PetJourneyEntry.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { normalizeActivityDirectory, useActivityCenterStore } from '@/stores/activity-center'
import { useActivityClock } from './useActivityClock'

const props = withDefaults(defineProps<{ space?: 'farm' | 'ranch' | 'restaurant' }>(), { space: 'farm' })
const emit = defineEmits<{
  back: []
  open: [activity: ActivityDirectoryItemDto, icon?: string]
}>()

const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { activities: farmActivities, season, shop, solarTerms, constellation, loading: farmLoading, error: farmError, loadedAccountId: farmLoadedAccountId, serverClockOffset: farmClockOffset } = storeToRefs(activityStore)
const { serverNow: farmNow } = useActivityClock()
const scopedDirectory = ref<ActivityDirectoryItemDto[]>([])
const scopedLoading = ref(false)
const scopedError = ref('')
const scopedLoadedAccountId = ref('')
const scopedClockOffset = ref(0)
let directorySequence = 0
const isScopedSpace = computed(() => props.space === 'ranch' || props.space === 'restaurant')
const activities = computed(() => isScopedSpace.value ? scopedDirectory.value : farmActivities.value)
const loading = computed(() => isScopedSpace.value ? scopedLoading.value : farmLoading.value)
const error = computed(() => isScopedSpace.value ? scopedError.value : farmError.value)
const loadedAccountId = computed(() => isScopedSpace.value ? scopedLoadedAccountId.value : farmLoadedAccountId.value)
const serverNow = computed(() => isScopedSpace.value ? farmNow.value - farmClockOffset.value + scopedClockOffset.value : farmNow.value)

type ActivityStatus = 'active' | 'upcoming' | 'ended'
type ActivitySpace = 'farm' | 'ranch' | 'restaurant'

interface ArchivedActivity {
  name: string
  ids: [string, ...string[]]
  startTime?: number
  endTime?: number
  icon?: string
  space?: ActivitySpace
}

const archivedActivities: ArchivedActivity[] = [
  {
    name: '琼酿换万金',
    ids: ['2026121700', '2026121701', '2026121702'],
    startTime: Date.parse('2026-12-18T14:00:00+08:00'),
    endTime: Date.parse('2026-12-25T23:59:59+08:00'),
    icon: '/activity-assets/archive/liqueur.png',
  },
  {
    name: '邀友兑好礼',
    ids: ['2026121600', '2026121601', '2026121602', '2026121603'],
    startTime: Date.parse('2026-12-18T00:00:00+08:00'),
    endTime: Date.parse('2026-12-20T23:59:59+08:00'),
    icon: '/activity-assets/friend-recall/icon.png',
  },
  {
    name: '以薯换福',
    ids: ['2026111707', '2026111708'],
    startTime: Date.parse('2026-11-25T00:00:00+08:00'),
    endTime: Date.parse('2026-12-09T23:59:59+08:00'),
    icon: '/activity-assets/maple-market/entry.png',
  },
  {
    name: '牧歌初启',
    ids: ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705'],
    startTime: Date.parse('2026-11-17T10:00:00+08:00'),
    endTime: Date.parse('2026-11-30T23:59:59+08:00'),
    icon: '/activity-assets/muge/icon.png',
    space: 'ranch',
  },
  {
    name: '故友重逢',
    ids: ['2026111800', '2026111801'],
    startTime: Date.parse('2026-11-16T10:00:00+08:00'),
    endTime: Date.parse('2026-11-23T23:59:59+08:00'),
    icon: '/activity-assets/friend-recall/icon.png',
  },
  {
    name: '奶茶热销中',
    ids: ['2026110100', '2026110101', '2026110102', '2026110103'],
    startTime: Date.parse('2026-10-15T10:00:00+08:00'),
    endTime: Date.parse('2026-11-16T23:59:59+08:00'),
    icon: '/activity-assets/milk-tea/logo.png',
  },
  {
    name: '快乐不独享',
    ids: ['2026110104'],
    startTime: Date.parse('2026-10-15T00:00:00+08:00'),
    endTime: Date.parse('2026-11-16T23:59:59+08:00'),
    icon: '/activity-assets/autumn/happy.png',
  },
  {
    name: '萌宠日记',
    ids: ['2026090100', '2026090101', '2026090102', '2026090103'],
    icon: '/activity-assets/archive/pet-diary.png',
    startTime: 1789005600000,
    endTime: 1791820799000,
  },
  {
    name: '秋祈良愿',
    ids: ['2026092400', '2026092401'],
    startTime: 1790179200000,
    endTime: 1791388799000,
    icon: '/activity-assets/autumn/wish.png',
  },
  {
    name: '快乐不独享',
    ids: ['2026092500', '2026092501'],
    startTime: Date.parse('2026-09-24T00:00:00+08:00'),
    endTime: Date.parse('2026-10-12T23:59:59+08:00'),
    icon: '/activity-assets/autumn/happy.png',
  },
  {
    name: '公益小红花',
    ids: ['2026090900', '2026090901'],
    startTime: Date.parse('2026-09-01T00:00:00+08:00'),
    endTime: Date.parse('2026-09-09T23:59:59+08:00'),
    icon: '/activity-assets/archive/red-flower.png',
  },
  {
    name: '雨落成诗',
    ids: ['2026070300', '2026070301', '2026070302', '2026070303', '2026070304', '2026070305'],
    icon: '/activity-assets/archive/weather-bottle.png',
    startTime: Date.parse('2026-08-26T00:00:00+08:00'),
    endTime: Date.parse('2026-09-08T23:59:59+08:00'),
  },
  {
    name: '鹊桥寄情',
    ids: ['2026081800', '2026081801', '2026081802'],
    startTime: Date.parse('2026-08-18T00:00:00+08:00'),
    endTime: Date.parse('2026-08-22T23:59:59+08:00'),
    icon: '/activity-assets/archive/qixi.png',
  },
  {
    name: '青酿换万金',
    ids: ['2026081200', '2026081201', '2026081202'],
    startTime: Date.parse('2026-08-12T00:00:00+08:00'),
    endTime: Date.parse('2026-08-16T23:59:59+08:00'),
    icon: '/activity-assets/archive/liqueur.png',
  },
]

function archivedActivity(activity: ActivityDirectoryItemDto) {
  return archivedActivities.find(entry => entry.ids.includes(activity.id) || activity.activityIds.some(id => entry.ids.includes(id)))
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const accountDataLoaded = computed(() => {
  if (!currentAccountId.value)
    return false
  return isScopedSpace.value
    ? loadedAccountId.value === `${props.space}:${String(currentAccountId.value)}`
    : loadedAccountId.value === String(currentAccountId.value)
})
const stellarDetailEntry = computed<ActivityDirectoryItemDto | null>(() => {
  if (props.space !== 'farm' || !(season.value || shop.value || constellation.value || solarTerms.value))
    return null
  const detail = season.value?.pass ? season.value : constellation.value || shop.value || season.value
  const id = season.value?.pass?.activityId || constellation.value?.activityId || shop.value?.activityId || season.value?.id || '2026072700'
  return {
    id,
    activityIds: [id],
    name: detail?.title || '千星游记',
    startTime: detail?.startTime ?? null,
    endTime: detail?.endTime ?? null,
    gameplayKey: 'stellar',
    gameplayTargets: ['travel', 'constellation', 'shop', 'solar'],
    detailTarget: season.value?.pass ? 'travel' : constellation.value ? 'constellation' : shop.value ? 'shop' : 'solar',
  }
})
function isInternalTestActivity(activity: ActivityDirectoryItemDto) {
  const name = String(activity.name || '').trim()
  return /服务器.*测试|测试活动/.test(name)
}

const RANCH_ID_PREFIXES = ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705', '20261226']
const RESTAURANT_ID_PREFIXES = ['20261228', '20261229', '20261230', '20261231']

function classifyActivitySpace(activity: ActivityDirectoryItemDto): ActivitySpace {
  const ids = [activity.id, ...(activity.activityIds || [])]
  const name = String(activity.name || '').trim()
  if (ids.some(id => RESTAURANT_ID_PREFIXES.some(prefix => id.startsWith(prefix))) || /餐厅|开业大吉|爆单计划|新手红包|美食节|厨神/.test(name))
    return 'restaurant'
  if (ids.some(id => RANCH_ID_PREFIXES.some(prefix => id.startsWith(prefix))) || /牧场|牧歌/.test(name))
    return 'ranch'
  return 'farm'
}

const displayActivities = computed<ActivityDirectoryItemDto[]>(() => {
  const entries = activities.value.filter((activity) => {
    if (archivedActivity(activity) || isInternalTestActivity(activity))
      return false
    if (props.space === 'farm')
      return classifyActivitySpace(activity) === 'farm'
    return true
  })
  const stellar = stellarDetailEntry.value
  if (stellar) {
    const match = entries.findIndex(item => item.activityIds.includes(stellar.id))
    if (match >= 0) {
      const entry = entries[match]!
      entries[match] = {
        ...entry,
        startTime: validActivityTime(entry.startTime) ?? stellar.startTime,
        endTime: validActivityTime(entry.endTime) ?? stellar.endTime,
      }
    }
    else if (!entries.some(item => item.gameplayKey === 'stellar' && activityStatus(item) === 'active'
      && (validActivityTime(item.startTime) !== null || validActivityTime(item.endTime) !== null))) {
      entries.push(stellar)
    }
  }

  const statusRank: Record<ActivityStatus, number> = { active: 0, upcoming: 1, ended: 2 }
  // 游戏时间目录可能保留已下线但没有时间的条目。
  const scheduledEntries = entries.filter(activity => isNewbieActivity(activity) || isUndatedStellar(activity)
    || validActivityTime(activity.startTime) !== null
    || validActivityTime(activity.endTime) !== null)
  return scheduledEntries.sort((left, right) => {
    const leftStatus = activityStatus(left)
    const rightStatus = activityStatus(right)
    if (leftStatus !== rightStatus)
      return statusRank[leftStatus] - statusRank[rightStatus]
    if (leftStatus === 'ended') {
      const leftTime = validActivityTime(left.endTime) ?? validActivityTime(left.startTime) ?? 0
      const rightTime = validActivityTime(right.endTime) ?? validActivityTime(right.startTime) ?? 0
      return rightTime - leftTime
    }
    const leftStart = validActivityTime(left.startTime) ?? validActivityTime(left.endTime) ?? 0
    const rightStart = validActivityTime(right.startTime) ?? validActivityTime(right.endTime) ?? 0
    return rightStart - leftStart
  })
})
const journeyAvailable = ref(false)
const journeyPeriod = ref<{ startTime: number, endTime: number }>({ startTime: 0, endTime: 0 })
watch(currentAccountId, () => {
  journeyAvailable.value = false
  journeyPeriod.value = { startTime: 0, endTime: 0 }
})
const hasActivities = computed(() => displayActivities.value.length > 0 || journeyAvailable.value)

function accountId() {
  return String(currentAccountId.value || '')
}
async function load(force = false) {
  if (isScopedSpace.value) {
    const id = accountId()
    const space = props.space
    const cacheKey = `${space}:${id}`
    const version = ++directorySequence
    if (!id) {
      scopedDirectory.value = []
      scopedLoadedAccountId.value = ''
      scopedLoading.value = false
      return false
    }
    const cached = scopedDirectoryCache.get(cacheKey)
    if (cached) {
      scopedDirectory.value = cached.items
      scopedClockOffset.value = cached.clockOffset
      scopedLoadedAccountId.value = cacheKey
      if (!force && Date.now() - cached.fetchedAt < SCOPED_DIR_FRESH_MS) {
        scopedError.value = ''
        scopedLoading.value = false
        return true
      }
    }
    else if (scopedLoadedAccountId.value !== cacheKey) {
      scopedDirectory.value = []
    }
    scopedError.value = ''
    scopedLoading.value = !cached || force
    const endpoint = space === 'restaurant' ? '/api/activity-center/restaurant-activities' : '/api/activity-center/ranch-activities'
    const fallbackError = space === 'restaurant' ? '读取餐厅活动失败' : '读取牧场活动失败'
    try {
      const response = await api.get(endpoint, { headers: { 'x-account-id': id }, skipErrorToast: true } as any)
      if (version !== directorySequence || id !== accountId() || space !== props.space)
        return false
      if (!response.data?.ok)
        throw new Error(response.data?.error || fallbackError)
      const items = normalizeActivityDirectory(response.data.data.activities)
      const clockOffset = response.data.data.serverTime * 1000 - Date.now()
      scopedDirectory.value = items
      scopedClockOffset.value = clockOffset
      scopedLoadedAccountId.value = cacheKey
      scopedDirectoryCache.set(cacheKey, { items, clockOffset, fetchedAt: Date.now() })
      return true
    }
    catch (cause: any) {
      if (version === directorySequence && id === accountId() && space === props.space)
        scopedError.value = cause?.message || fallbackError
      return false
    }
    finally {
      if (version === directorySequence && id === accountId() && space === props.space)
        scopedLoading.value = false
    }
  }
  return force ? activityStore.refresh(accountId()) : activityStore.lazyLoad(accountId())
}

watch([currentAccountId, () => props.space], () => {
  if (isScopedSpace.value)
    void load(false)
}, { immediate: true })
onUnmounted(() => directorySequence++)
function validActivityTime(value: number | null): number | null {
  return value !== null && value > 0 && Number.isFinite(new Date(value).getTime()) ? value : null
}
function activityStatus(activity: ActivityDirectoryItemDto): ActivityStatus {
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  if (endTime !== null && serverNow.value >= endTime)
    return 'ended'
  if (startTime !== null && serverNow.value < startTime)
    return 'upcoming'
  return 'active'
}
function activityStatusLabel(activity: ActivityDirectoryItemDto) {
  return { active: '进行中', upcoming: '未开始', ended: '已结束' }[activityStatus(activity)]
}
function isNewbieActivity(activity: ActivityDirectoryItemDto) {
  return activity.activityIds.some(id => id === '2026092200' || id === '2026092201')
}
function isUndatedStellar(activity: ActivityDirectoryItemDto) {
  const stellar = stellarDetailEntry.value
  return !!stellar && activity.gameplayKey === 'stellar' && activity.activityIds.includes(stellar.id)
    && validActivityTime(activity.startTime) === null && validActivityTime(activity.endTime) === null
}
const LONG_TERM_MS = 365 * 24 * 60 * 60 * 1000
/**
 * 常驻条目：新手福利，或开放期超过一年且工具没有对应玩法的条目。
 * 目录里的日期只是全局开放期，不代表账号有资格，所以不和限时活动混排，也不显示“进行中”。
 */
function isStandingActivity(activity: ActivityDirectoryItemDto) {
  if (props.space === 'restaurant')
    return false
  if (activityStatus(activity) === 'ended')
    return false
  if (isNewbieActivity(activity) || isUndatedStellar(activity))
    return true
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  return !activityHasGameplay(activity) && startTime !== null && endTime !== null && endTime - startTime > LONG_TERM_MS
}
const timedActivities = computed(() => displayActivities.value.filter(activity => !isStandingActivity(activity)))
const standingActivities = computed(() => displayActivities.value.filter(isStandingActivity))
/** 进行中与即将开始的限时活动用大卡片；已结束的折叠到往期列表。 */
const currentActivities = computed(() => timedActivities.value.filter(activity => activityStatus(activity) !== 'ended'))
const currentCardOrders = computed(() => {
  const items: Array<{ key: string, statusRank: number, sortTime: number }> = currentActivities.value.map((activity) => {
    const status = activityStatus(activity)
    return {
      key: `activity:${activity.id}`,
      statusRank: status === 'active' ? 0 : 1,
      sortTime: validActivityTime(activity.startTime) ?? validActivityTime(activity.endTime) ?? 0,
    }
  })
  if (journeyAvailable.value) {
    // 服务端若未返回川蜀纪行开始时间，按其上线日期 2026-12-11 兜底参与新到旧排序
    const journeyStart = validActivityTime(journeyPeriod.value.startTime)
      ?? Date.parse('2026-12-11T00:00:00+08:00')
    items.push({
      key: 'journey',
      statusRank: 0,
      sortTime: journeyStart,
    })
  }
  items.sort((left, right) => (left.statusRank - right.statusRank) || (right.sortTime - left.sortTime))
  return new Map(items.map((item, index) => [item.key, index]))
})
interface PastActivityRow { key: string, name: string, activity: ActivityDirectoryItemDto, ids: string[] }
/** 同名同时间的往期条目（同一活动的多个子 ID）合并成一行。顺序沿用目录排序：结束越晚越靠前。 */
const pastActivities = computed(() => {
  const rows = new Map<string, PastActivityRow>()
  const archivedRows = archivedActivities
    .filter(entry => (entry.space ?? 'farm') === props.space)
    .map((entry) => {
      const reported = activities.value.filter(activity => archivedActivity(activity) === entry
        && activityStatus(activity) === 'ended')
      const starts = reported.flatMap(activity => validActivityTime(activity.startTime) ?? [])
      const ends = reported.flatMap(activity => validActivityTime(activity.endTime) ?? [])
      const activity: ActivityDirectoryItemDto = {
        id: entry.ids[0],
        activityIds: entry.ids,
        name: entry.name,
        startTime: starts.length ? Math.min(...starts) : entry.startTime ?? null,
        endTime: ends.length ? Math.max(...ends) : entry.endTime ?? null,
        gameplayKey: null,
        gameplayTargets: [],
        detailTarget: null,
      }
      return { key: activity.id, name: activity.name, activity, ids: entry.ids }
    })
  for (const activity of timedActivities.value) {
    if (activityStatus(activity) !== 'ended')
      continue
    const name = activity.name
    const key = `${name}|${activity.startTime ?? ''}|${activity.endTime ?? ''}`
    const row = rows.get(key)
    if (row)
      row.ids.push(...activity.activityIds.filter(id => !row.ids.includes(id)))
    else
      rows.set(key, { key, name, activity, ids: [...activity.activityIds] })
  }
  return [...archivedRows, ...rows.values()].sort((left, right) => {
    const leftTime = validActivityTime(left.activity.endTime) ?? validActivityTime(left.activity.startTime) ?? 0
    const rightTime = validActivityTime(right.activity.endTime) ?? validActivityTime(right.activity.startTime) ?? 0
    return rightTime - leftTime
  })
})
/**
 * 同名活动通常是同一玩法在不同时期复办。按“名称 + 起止时间”去重后统计期数，
 * 只统计当前目录里能看到的期次（包括进行中的那一期）。
 */
const editionCounts = computed(() => {
  const periods = new Map<string, Set<string>>()
  for (const { key, name } of pastActivities.value) {
    const set = periods.get(name) || new Set<string>()
    set.add(key)
    periods.set(name, set)
  }
  for (const activity of currentActivities.value) {
    const set = periods.get(activity.name) || new Set<string>()
    set.add(`${activity.startTime ?? ''}|${activity.endTime ?? ''}`)
    periods.set(activity.name, set)
  }
  return new Map([...periods].map(([name, set]) => [name, set.size]))
})
/** 同名复办活动按起止时间由旧到新编排期号（第 1 期、第 2 期…），避免每行都重复显示“共 N 期”。 */
const editionNumbers = computed(() => {
  const grouped = new Map<string, Array<{ key: string, id: string, sortTime: number }>>()
  for (const row of pastActivities.value) {
    const list = grouped.get(row.name) || []
    list.push({
      key: row.key,
      id: row.activity.id,
      sortTime: validActivityTime(row.activity.startTime) ?? validActivityTime(row.activity.endTime) ?? 0,
    })
    grouped.set(row.name, list)
  }
  const map = new Map<string, number>()
  for (const [name, list] of grouped.entries()) {
    if ((editionCounts.value.get(name) || 0) <= 1)
      continue
    list.sort((a, b) => (a.sortTime - b.sortTime) || a.id.localeCompare(b.id))
    list.forEach((item, index) => map.set(item.key, index + 1))
  }
  return map
})
const pastOpen = ref(true)
const FALLBACK_ACTIVITY_ICON = '/nav-icons/activity-archive.svg'
const ACTIVITY_ICON_OVERRIDES: Array<{ ids?: string[], names?: string[], keywords?: string[], gameplayKey?: string, icon: string }> = [
  { ids: ['2026121700', '2026121701', '2026121702'], names: ['琼酿换万金', '青酿换万金'], keywords: ['琼酿', '青酿'], icon: '/activity-assets/archive/liqueur.png' },
  { ids: ['2026121600', '2026121601', '2026121602', '2026121603'], names: ['邀友兑好礼', '故友重逢', '邀好友领红包'], keywords: ['邀友', '故友', '邀好友'], icon: '/activity-assets/friend-recall/icon.png' },
  { ids: ['2026092200', '2026092201'], names: ['开启新田园'], keywords: ['新田园'], icon: '/nav-icons/farm-activity.svg' },
  { names: ['雪乡祈愿', '冬日祈愿'], keywords: ['祈愿'], icon: '/activity-assets/snow-hearth/wish-ticket.png' },
  { names: ['有福同享'], keywords: ['有福同享', '福同享'], icon: '/activity-assets/snow-hearth/bless.png' },
  { names: ['雪乡围炉', '梦幻雪乡', '雪乡奇遇'], keywords: ['雪乡', '围炉', '冰雪', '雪落'], icon: '/activity-assets/snow-hearth/icon.png' },
  { names: ['千星游记'], keywords: ['千星'], gameplayKey: 'stellar', icon: '/activity-center/stellar/star-sand.png' },
  { names: ['川蜀纪行'], keywords: ['川蜀'], icon: '/activity-assets/chuanshu/journey-icon.png' },
  { names: ['牧歌初启'], keywords: ['牧歌'], icon: '/activity-assets/muge/icon.png' },
  { names: ['开业大吉'], keywords: ['开业大吉'], icon: '/nav-icons/restaurant-home.svg' },
  { names: ['餐厅相聚'], keywords: ['餐厅相聚', '餐厅'], icon: '/nav-icons/restaurant-hall.svg' },
  { names: ['爆单计划'], keywords: ['爆单'], icon: '/nav-icons/farm-activity.svg' },
  { names: ['年度报告'], keywords: ['年度报告'], icon: '/nav-icons/farm-book.svg' },
  { names: ['新手红包'], keywords: ['新手红包'], icon: '/nav-icons/farm-activity.svg' },
  { names: ['以薯换福'], keywords: ['以薯换福', '红薯'], icon: '/activity-assets/maple-market/entry.png' },
  { names: ['奶茶热销中'], keywords: ['奶茶'], icon: '/activity-assets/milk-tea/logo.png' },
  { names: ['萌宠日记'], keywords: ['萌宠日记'], icon: '/activity-assets/archive/pet-diary.png' },
  { names: ['秋祈良愿'], keywords: ['秋祈'], icon: '/activity-assets/autumn/wish.png' },
  { names: ['快乐不独享'], keywords: ['快乐不独享'], icon: '/activity-assets/autumn/happy.png' },
  { names: ['公益小红花'], keywords: ['小红花'], icon: '/activity-assets/archive/red-flower.png' },
  { names: ['雨落成诗'], keywords: ['雨落成诗'], icon: '/activity-assets/archive/weather-bottle.png' },
  { names: ['鹊桥寄情'], keywords: ['鹊桥', '七夕'], icon: '/activity-assets/archive/qixi.png' },
  { names: ['荷风十里蝉初鸣', '奇遇礼莲', '荷露商店'], keywords: ['荷风', '礼莲', '荷露'], icon: '/nav-icons/activity-lotus.svg' },
  { names: ['社区农场', '清明春耕纪'], keywords: ['社区农场', '春耕'], icon: '/nav-icons/farm-land.svg' },
  { names: ['随机商店', '兑换商店'], keywords: ['随机商店', '兑换商店'], icon: '/nav-icons/activity-shop.svg' },
]

function activityIconSrc(activity: ActivityDirectoryItemDto) {
  const allIds = [activity.id, ...(activity.activityIds || [])]
  const name = String(activity.name || '')
  const override = ACTIVITY_ICON_OVERRIDES.find(entry => (
    (entry.gameplayKey && activity.gameplayKey === entry.gameplayKey)
    || entry.ids?.some(id => allIds.includes(id))
    || entry.names?.includes(name)
    || entry.keywords?.some(keyword => name.includes(keyword))
  ))
  if (override)
    return override.icon
  return archivedActivities.find(entry => entry.ids.some(id => allIds.includes(id)) || entry.name === name)?.icon ?? FALLBACK_ACTIVITY_ICON
}
const shortDateFormatter = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' })
const currentCardCount = computed(() => currentActivities.value.length + Number(journeyAvailable.value))
const currentCardLayout = computed(() => {
  if (currentCardCount.value <= 1)
    return 'single'
  if (currentCardCount.value === 2)
    return 'pair'
  return 'multi'
})
function formatPastPeriod(activity: ActivityDirectoryItemDto) {
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  if (startTime !== null && endTime !== null) {
    const startDate = new Date(startTime)
    const endDate = new Date(endTime)
    const sameYear = startDate.getFullYear() === endDate.getFullYear()
    return sameYear
      ? `${dateFormatter.format(startTime)} – ${shortDateFormatter.format(endTime)}`
      : `${dateFormatter.format(startTime)} – ${dateFormatter.format(endTime)}`
  }
  if (endTime !== null)
    return `${dateFormatter.format(endTime)} 结束`
  if (startTime !== null)
    return `${dateFormatter.format(startTime)} 开始`
  return '日期未记录'
}
function standingDescription(activity: ActivityDirectoryItemDto) {
  if (isUndatedStellar(activity))
    return '查看已读取的千星游记内容'
  return isNewbieActivity(activity) ? '新手开园福利：签到、开园特权与引导奖励' : '长期开放的常驻内容'
}
function standingPeriod(activity: ActivityDirectoryItemDto) {
  if (isUndatedStellar(activity))
    return '开放时间未公布'
  const endTime = validActivityTime(activity.endTime)
  if (activityStatus(activity) === 'active' && (endTime === null || endTime - serverNow.value > LONG_TERM_MS))
    return '长期开放'
  return formatActivityPeriod(activity)
}
function activityCanOpen(activity: ActivityDirectoryItemDto) {
  if (isStandingActivity(activity))
    return activityHasGameplay(activity) && activityStatus(activity) === 'active'
  return activityStatus(activity) === 'active'
}
function formatActivityPeriod(activity: ActivityDirectoryItemDto) {
  const startTime = validActivityTime(activity.startTime)
  const endTime = validActivityTime(activity.endTime)
  const start = startTime === null ? '' : dateFormatter.format(startTime)
  const end = endTime === null ? '' : dateFormatter.format(endTime)
  if (start && end)
    return `${start} - ${end}`
  if (start)
    return `${start} 开始`
  if (end)
    return `${end} 结束`
  return '活动时间待定'
}
function openActivity(activity: ActivityDirectoryItemDto) {
  if (activityCanOpen(activity))
    emit('open', activity, activityIconSrc(activity))
}
</script>

<template>
  <section class="activity-picker page-stack">
    <div v-if="!currentAccountId" class="ov-module picker-state">
      <div class="i-carbon-user-avatar" />
      <strong>请先选择账号</strong>
      <span>选择账号后查看当前活动</span>
    </div>
    <div v-else-if="loading && !accountDataLoaded" class="ov-module picker-state">
      <div class="activity-spinner picker-spinner" />
      <strong>正在加载活动</strong>
    </div>
    <div v-else-if="error && !hasActivities" class="ov-module picker-state">
      <div class="i-carbon-warning-alt" />
      <strong>活动加载失败</strong>
      <span>{{ error }}</span>
      <button type="button" :disabled="loading" @click="load(true)">
        重新加载
      </button>
    </div>
    <div v-if="currentAccountId && !(error && !hasActivities) && !(loading && !accountDataLoaded)" class="picker-sections">
      <section class="ov-module picker-section" aria-labelledby="current-activities-title">
        <header class="ov-module__head">
          <div class="ov-module__title-group">
            <h2 id="current-activities-title">
              当前活动
            </h2>
            <span class="ov-module__meta">共 {{ currentCardCount }} 项</span>
          </div>
          <RefreshButton :loading="loading" :disabled="!currentAccountId" @click="load(true)" />
        </header>
        <div class="picker-list" :data-layout="currentCardLayout">
          <PetJourneyEntry
            v-if="space === 'farm'"
            :style="{ order: currentCardOrders.get('journey') ?? 0 }"
            @available="journeyAvailable = $event"
            @period="journeyPeriod = $event"
          />
          <button
            v-for="activity in currentActivities"
            :key="activity.id"
            type="button"
            class="activity-entry"
            :class="[`activity-entry--${activityStatus(activity)}`, { 'activity-entry--supported': activityCanOpen(activity) }]"
            :style="{ order: currentCardOrders.get(`activity:${activity.id}`) ?? 0 }"
            :title="`${activity.name} · 编号 ${activity.id}`"
            :disabled="!activityCanOpen(activity)"
            @click="openActivity(activity)"
          >
            <span class="activity-entry__icon"><img :src="activityIconSrc(activity)" alt="" width="36" height="36" style="object-fit: contain"></span>
            <span class="activity-entry__body">
              <span class="activity-entry__head">
                <strong>{{ activity.name }}</strong>
                <span class="activity-entry__status">{{ activityStatusLabel(activity) }}</span>
              </span>
              <span class="activity-entry__meta">
                <span class="activity-entry__period">{{ formatActivityPeriod(activity) }}</span>
              </span>
            </span>
            <span class="activity-entry__action">
              <template v-if="activityCanOpen(activity)">查看详情 <span class="i-carbon-arrow-right" /></template>
              <template v-else-if="activityStatus(activity) === 'upcoming'">活动未开始 <span class="i-carbon-locked" /></template>
              <template v-else>等待活动适配 <span class="i-carbon-locked" /></template>
            </span>
          </button>
        </div>
        <p v-if="!loading && !currentActivities.length && !journeyAvailable" class="picker-section__empty">
          当前没有进行中的限时活动
        </p>

        <!-- 常驻条目：统一为与当前活动一致的柔和玻璃条带，全宽均衡排布。 -->
        <div v-if="standingActivities.length" class="standing-strip" aria-label="常驻福利">
          <component
            :is="activityCanOpen(activity) ? 'button' : 'div'"
            v-for="activity in standingActivities"
            :key="activity.id"
            :type="activityCanOpen(activity) ? 'button' : undefined"
            class="standing-row"
            :class="{ 'standing-row--supported': activityCanOpen(activity) }"
            @click="activityCanOpen(activity) && openActivity(activity)"
          >
            <span class="standing-row__icon">
              <img :src="activityIconSrc(activity)" alt="" width="24" height="24">
            </span>
            <span class="standing-row__main">
              <span class="standing-row__tag">常驻</span>
              <strong>{{ activity.name }}</strong>
              <span class="standing-row__desc">{{ standingDescription(activity) }}</span>
            </span>
            <span class="standing-row__meta">
              <span>{{ standingPeriod(activity) }}</span>
              <span v-if="activityCanOpen(activity)" class="i-carbon-arrow-right" aria-hidden="true" />
            </span>
          </component>
        </div>
      </section>
    </div>

    <section v-if="currentAccountId && !(error && !hasActivities) && !(loading && !accountDataLoaded)" class="ov-module picker-section past-section" aria-labelledby="past-activities-title">
      <button
        v-if="pastActivities.length"
        id="past-activities-title"
        type="button"
        class="ov-module__head picker-section__toggle"
        :class="{ 'is-collapsed': !pastOpen }"
        :aria-expanded="pastOpen"
        aria-controls="past-activities-list"
        @click="pastOpen = !pastOpen"
      >
        <span class="ov-module__title-group">
          <h2>往期活动</h2>
          <span class="ov-module__meta">共 {{ pastActivities.length }} 期</span>
        </span>
        <span class="picker-section__chevron i-carbon-chevron-down" :class="{ 'is-open': pastOpen }" aria-hidden="true" />
      </button>
      <header v-else class="ov-module__head">
        <div class="ov-module__title-group">
          <h2 id="past-activities-title">
            往期活动
          </h2>
          <span class="ov-module__meta">共 0 期</span>
        </div>
      </header>
      <div v-if="pastActivities.length && pastOpen" id="past-activities-list" class="past-grid">
        <div
          v-for="row in pastActivities"
          :key="row.key"
          class="past-cell"
          :title="`${row.name} · ${row.ids.join('、')}`"
        >
          <span class="past-row__icon"><img :src="activityIconSrc(row.activity)" alt=""></span>
          <span class="past-row__name">
            <strong>{{ row.name }}</strong>
            <span v-if="editionNumbers.get(row.key)" class="past-row__edition" :title="`同名活动共记录 ${editionCounts.get(row.name)} 期`">第 {{ editionNumbers.get(row.key) }} 期</span>
          </span>
          <span class="past-row__period">{{ formatPastPeriod(row.activity) }}</span>
        </div>
      </div>
      <p v-else-if="!pastActivities.length" class="picker-section__empty">
        暂无往期活动
      </p>
    </section>
  </section>
</template>

<style scoped src="@/styles/overview-modules.css"></style>
<style scoped>
.activity-picker {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  color: var(--ui-ink);
  gap: 16px;
}

.activity-picker .ov-module {
  height: auto;
}

.picker-sections {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 16px;
}

.past-section {
  margin-top: 0;
}

.picker-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.picker-section__title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
}

.picker-section__title small {
  color: var(--ui-subtle);
  font-size: 12px;
  font-weight: var(--fw-400);
  font-variant-numeric: tabular-nums;
}

.picker-section__empty {
  margin: 0;
  padding: 18px 16px;
  border: 1px dashed var(--ui-border-strong);
  border-radius: var(--ui-radius-card);
  color: var(--ui-muted);
  font-size: 13px;
  text-align: center;
}

.standing-strip {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.standing-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 11px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
  text-align: left;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.standing-row--supported {
  cursor: pointer;
}

.standing-row--supported:hover {
  border-color: color-mix(in srgb, var(--ui-primary) 42%, var(--ui-border));
  background: var(--ui-surface);
}

.standing-row:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.standing-row__icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex: none;
  place-items: center;
  border-radius: 10px;
  border: 1px solid var(--glass-border);
  background: var(--ui-surface-strong);
}

.standing-row__icon img {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.standing-row__main {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

.standing-row__tag {
  flex: none;
  padding: 1px 7px;
  border-radius: 6px;
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
  font-size: 11px;
  font-weight: var(--fw-600);
  line-height: 18px;
}

.standing-row__main strong {
  flex: none;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
}

.standing-row__desc {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-muted);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.standing-row__meta {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--ui-subtle);
  font-size: 12px;
  white-space: nowrap;
}

.standing-row--supported .standing-row__meta {
  color: var(--ui-primary);
  font-weight: var(--fw-600);
}

.picker-section__toggle {
  width: 100%;
  border-left: 0;
  border-right: 0;
  border-top: 0;
  padding-inline: 0;
  padding-top: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.picker-section__toggle.is-collapsed {
  border-bottom: 0;
  padding-bottom: 0;
}

.picker-section__toggle:hover h2 {
  color: var(--ui-primary);
}

.picker-section__toggle:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
  border-radius: 6px;
}

.picker-section__chevron {
  color: var(--ui-muted);
  font-size: 16px;
  transition: transform 180ms ease;
}

.picker-section__chevron.is-open {
  transform: rotate(180deg);
}

/* 往期活动：统一等高多列网格，按结束时间倒序排列，零参差空白。 */
.past-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
  overflow: hidden;
}

.past-cell {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 11px 18px;
  color: var(--ui-muted);
  font-size: 12.5px;
  border-bottom: 1px solid var(--ui-border);
  transition: background-color 140ms ease;
}

.past-cell:hover {
  background: color-mix(in srgb, var(--ui-surface) 72%, transparent);
}

.past-cell:last-child {
  border-bottom: 0;
}

@media (min-width: 860px) {
  .past-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .past-cell {
    border-right: 1px solid var(--ui-border);
  }

  .past-cell:nth-child(2n) {
    border-right: 0;
  }

  .past-cell:nth-last-child(-n + 2) {
    border-bottom: 0;
  }
}

@media (min-width: 1440px) {
  .past-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .past-cell:nth-child(2n) {
    border-right: 1px solid var(--ui-border);
  }

  .past-cell:nth-child(3n) {
    border-right: 0;
  }

  .past-cell:nth-last-child(-n + 2) {
    border-bottom: 1px solid var(--ui-border);
  }

  .past-cell:nth-last-child(-n + 3) {
    border-bottom: 0;
  }
}

.past-row__icon {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 8px;
  color: var(--ui-subtle);
  background: var(--ui-surface-strong);
  border: 1px solid var(--glass-border);
  font-size: 13px;
}

.past-row__icon img {
  width: 22px;
  height: 22px;
  object-fit: contain;
}

.past-row__name {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.past-row__edition {
  flex: none;
  padding: 0 6px;
  border-radius: 5px;
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
  font-size: 10.5px;
  line-height: 17px;
}

.past-cell strong {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 13.5px;
  font-weight: var(--fw-600);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.past-row__period {
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.picker-list {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  margin: 0;
}

@media (min-width: 900px) {
  .picker-list[data-layout='pair'],
  .picker-list[data-layout='multi'] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1440px) {
  .picker-list[data-layout='multi'] {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.picker-state {
  width: 100%;
  min-height: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 0 auto;
  padding: 36px 24px;
  color: var(--ui-muted);
  text-align: center;
}

.picker-state > div {
  font-size: 38px;
}

.picker-state strong {
  color: var(--ui-ink);
  font-size: 18px;
}

.picker-state span {
  max-width: 420px;
  color: var(--ui-muted);
  font-size: 12.5px;
}

.picker-state button {
  min-height: 36px;
  margin-top: 8px;
  padding: 0 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  color: var(--ui-primary);
  background: var(--ui-surface);
  font-weight: var(--fw-600);
  cursor: pointer;
}

.picker-state button:disabled {
  opacity: 0.55;
  cursor: wait;
}

.picker-state .picker-spinner {
  width: 42px;
  height: 42px;
  font-size: 0;
}

.picker-list :deep(.activity-entry),
.activity-entry {
  position: relative;
  min-height: 88px;
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  overflow: hidden;
  padding: 16px 20px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  color: var(--ui-ink);
  text-align: left;
  background: var(--ui-surface-soft);
  box-shadow: none;
  cursor: pointer;
  appearance: none;
  transition: border-color 150ms ease, background-color 150ms ease, transform 150ms ease;
}

.picker-list :deep(.activity-entry--supported:hover),
.activity-entry--supported:hover {
  border-color: color-mix(in srgb, var(--ui-primary) 42%, var(--ui-border));
  background: var(--ui-surface);
  transform: translateY(-1px);
}

.activity-entry--upcoming {
  border-color: rgba(186, 125, 27, 0.3);
}

.activity-entry--ended {
  border-color: rgba(89, 102, 97, 0.18);
  background: color-mix(in srgb, var(--ui-surface-soft) 70%, transparent);
}

.activity-entry:disabled {
  cursor: default;
  opacity: 1;
}

.picker-list :deep(.activity-entry__icon),
.activity-entry__icon {
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  color: var(--ui-primary);
  background: var(--ui-surface-strong);
  border: 1px solid var(--glass-border);
  flex: none;
}

.picker-list :deep(.activity-entry__icon > span),
.activity-entry__icon > span {
  font-size: 20px;
}

.picker-list :deep(.activity-entry__body),
.activity-entry__body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.picker-list :deep(.activity-entry__head),
.activity-entry__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.picker-list :deep(.activity-entry__head > strong),
.activity-entry__head > strong {
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 16.5px;
  font-weight: var(--fw-700);
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-list :deep(.activity-entry__status),
.activity-entry__status {
  flex: none;
  padding: 2px 9px;
  border: 1px solid rgba(67, 141, 99, 0.2);
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  font-size: 11.5px;
  font-weight: var(--fw-600);
  line-height: 18px;
}

.activity-entry--upcoming .activity-entry__icon,
.activity-entry--upcoming .activity-entry__status {
  color: var(--ui-warning);
  background: var(--ui-warning-soft);
}

.activity-entry--ended .activity-entry__icon,
.activity-entry--ended .activity-entry__status {
  color: var(--ui-muted);
  background: var(--ui-bg-soft);
}

.picker-list :deep(.activity-entry__meta),
.activity-entry__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
  color: var(--ui-muted);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.picker-list :deep(.activity-entry__meta small),
.activity-entry__meta small {
  color: var(--ui-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.picker-list :deep(.activity-entry__action),
.activity-entry__action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  color: var(--ui-muted);
  font-size: 13px;
  font-weight: var(--fw-600);
  white-space: nowrap;
}

.picker-list :deep(.activity-entry--supported .activity-entry__action),
.activity-entry--supported .activity-entry__action {
  color: var(--ui-primary);
}

.picker-list :deep(.activity-entry__action .i-carbon-arrow-right),
.picker-list :deep(.activity-entry__action .i-carbon-locked),
.activity-entry__action .i-carbon-arrow-right,
.activity-entry__action .i-carbon-locked {
  font-size: 14px;
}

@media (max-width: 620px) {
  .standing-row {
    flex-wrap: wrap;
    padding: 12px 14px;
    gap: 8px 10px;
  }

  .standing-row__desc {
    flex-basis: 100%;
    white-space: normal;
  }

  .standing-row__meta {
    margin-left: auto;
  }

  .picker-list :deep(.activity-entry),
  .activity-entry {
    grid-template-columns: 42px minmax(0, 1fr);
    padding: 14px 16px;
    gap: 10px 12px;
  }

  .picker-list :deep(.activity-entry__icon),
  .activity-entry__icon {
    width: 42px;
    height: 42px;
  }

  .picker-list :deep(.activity-entry__action),
  .activity-entry__action {
    grid-column: 1 / -1;
    justify-content: flex-end;
    padding-top: 8px;
    border-top: 1px solid var(--ui-border);
  }
}
</style>
