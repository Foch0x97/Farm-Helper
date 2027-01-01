<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ConfirmModal from '@/components/ConfirmModal.vue'
import PageTabs from '@/components/PageTabs.vue'
import RestaurantGate from '@/components/restaurant/RestaurantGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const restaurantStore = useRestaurantStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected: isOnline } = storeToRefs(statusStore)

type TabKey = 'friends' | 'study'
const activeTab = computed<TabKey>({
  get() {
    return String(route.query.tab || '') === 'study' ? 'study' : 'friends'
  },
  set(tab) {
    if (tab !== activeTab.value)
      void router.replace({ query: { ...route.query, tab } })
  },
})

const data = computed(() => restaurantStore.pages.study || null)
const loading = computed(() => Boolean(restaurantStore.loadingPages.study))
const busy = computed(() => restaurantStore.busy)

const keyword = ref('')
const filterMode = ref<'all' | 'study' | 'mooch' | 'clean'>('all')
const studyModalFriend = ref<any>(null)
const studyCandidates = ref<any[]>([])
const loadingCandidates = ref(false)

async function refresh(silent = false, force = false) {
  const id = String(currentAccountId.value || '')
  if (!id || !isOnline.value)
    return
  await restaurantStore.loadPage(id, 'study', { silent, force })
}

watch([currentAccountId, isOnline], ([id, online]) => {
  if (id && online)
    void refresh(false, false)
}, { immediate: true })

const friends = computed<any[]>(() => data.value?.friends || [])
const records = computed<any[]>(() => data.value?.records || [])
const studyClockNow = ref(Date.now())
const studyClockBase = ref(Date.now())
const activeStudyByHost = computed(() => {
  const map = new Map<string, any>()
  for (const rec of records.value) {
    const state = Number(rec?.state)
    if (state !== 1 && state !== 2)
      continue
    const key = `${Number(rec?.host_gid)}:${Number(rec?.host_type || 0)}`
    const prev = map.get(key)
    if (!prev || (state === 1 && Number(prev.state) !== 1))
      map.set(key, rec)
  }
  return map
})
watch(records, () => {
  studyClockBase.value = Date.now()
}, { immediate: true })
useIntervalFn(() => {
  studyClockNow.value = Date.now()
}, 1000)

function studyRecordFor(friend: any) {
  return activeStudyByHost.value.get(`${Number(friend?.gid)}:${Number(friend?.hostType || 0)}`) || null
}

function studyRemainingSec(rec: any) {
  if (Number(rec?.state) !== 1)
    return 0
  const base = Math.max(0, Number(rec?.remainingSec) || 0)
  const elapsed = Math.max(0, Math.floor((studyClockNow.value - studyClockBase.value) / 1000))
  return Math.max(0, base - elapsed)
}

function studyProficiencyProgress(rec: any) {
  const cap = Number(rec?.proficiencyCap || 0)
  if (cap <= 0)
    return 0
  const accumulated = Number(rec?.accumulatedProficiency ?? rec?.dishProficiency ?? 0)
  return Math.min(100, Math.max(0, (accumulated / cap) * 100))
}

function formatStudyCountdown(sec: unknown) {
  const total = Math.max(0, Math.ceil(Number(sec) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function studyCountdownLabel(rec: any) {
  if (Number(rec?.state) === 2)
    return '已完成 · 待召回'
  const remaining = studyRemainingSec(rec)
  return remaining > 0 ? `剩余 ${formatStudyCountdown(remaining)}` : '已完成 · 待召回'
}

function studyCountdownTone(rec: any) {
  const completed = Number(rec?.state) === 2 || studyRemainingSec(rec) <= 0
  return completed ? 'is-done' : 'is-working'
}

const hostLearners = computed<any[]>(() => data.value?.hostLearners?.learners || [])
const dailyTuitionEarned = computed(() => Number(data.value?.hostLearners?.daily_tuition_earned?.count || 0))
const dailyTuitionCap = computed(() => Number(data.value?.hostLearners?.daily_tuition_cap?.count || 0))
const dishMetaMap = computed(() => {
  const map = new Map<number, { name: string, cuisineName: string, type: string, level: number }>()
  const staticDishes = restaurantStore.catalog?.dishes
  if (staticDishes) {
    for (const [id, d] of staticDishes.entries()) {
      map.set(Number(id), {
        name: String(d.name || `菜品 #${id}`),
        cuisineName: String(d.cuisineName || ''),
        type: String(d.type || ''),
        level: Number(d.level || 0),
      })
    }
  }
  for (const d of data.value?.dishes || []) {
    const id = Number(d.dishId)
    const prev = map.get(id)
    map.set(id, {
      name: String(d.name || prev?.name || `菜品 #${id}`),
      cuisineName: String(d.cuisineName || prev?.cuisineName || ''),
      type: String(d.type || prev?.type || ''),
      level: Number(d.level || prev?.level || 0),
    })
  }
  return map
})

function dishMeta(dishId: unknown) {
  const id = Number(dishId)
  return dishMetaMap.value.get(id) || { name: `菜品 #${id}`, cuisineName: '', type: '', level: 0 }
}

function dishBriefTag(dishId: unknown) {
  const m = dishMeta(dishId)
  return [m.level > 0 ? `Lv.${m.level}` : '', m.cuisineName, m.type].filter(Boolean).join(' · ')
}

function formatStudyDuration(sec: unknown) {
  const total = Math.max(0, Math.round(Number(sec) || 0))
  if (total <= 0)
    return ''
  if (total < 60)
    return `${total}秒`
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  if (h > 0)
    return m > 0 ? `${h}小时${m}分` : `${h}小时`
  return `${m}分钟`
}

const sortedStudyCandidates = computed(() =>
  [...studyCandidates.value].sort((a, b) => {
    const aFull = Number(a.proficiency_cap || 0) > 0 && Number(a.total_proficiency || 0) >= Number(a.proficiency_cap || 0) ? 1 : 0
    const bFull = Number(b.proficiency_cap || 0) > 0 && Number(b.total_proficiency || 0) >= Number(b.proficiency_cap || 0) ? 1 : 0
    if (aFull !== bFull)
      return aFull - bFull
    const aLv = dishMeta(a.dish_id).level
    const bLv = dishMeta(b.dish_id).level
    if (aLv !== bLv)
      return bLv - aLv
    return Number(b.proficiency_cap || 0) - Number(a.proficiency_cap || 0)
  }),
)

const filteredFriends = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const matched = friends.value.filter((f) => {
    const r = f.restaurant || {}
    if (filterMode.value === 'study' && !r.canStudy && !studyRecordFor(f))
      return false
    if (filterMode.value === 'mooch' && !r.canMooch)
      return false
    if (filterMode.value === 'clean' && !r.canCleanTrash)
      return false
    if (kw) {
      const text = `${f.name || ''} ${f.remark || ''} ${r.name || ''}`.toLowerCase()
      if (!text.includes(kw))
        return false
    }
    return true
  })
  return matched.map(friend => ({ ...friend, activeStudy: studyRecordFor(friend) }))
})

const STAFF_JOB_NAMES: Record<number, string> = { 1: '厨师', 2: '服务员', 3: '保安' }

function staffStatusLabel(staffInfo: any) {
  if (!staffInfo)
    return ''
  if (staffInfo.status === 'employed')
    return `本店在职 · ${STAFF_JOB_NAMES[Number(staffInfo.job)] || '员工'}`
  if (staffInfo.status === 'available')
    return '可雇佣'
  if (staffInfo.status === 'working_elsewhere')
    return '别处打工中'
  return '暂不可雇'
}

function staffStatusTone(staffInfo: any) {
  if (staffInfo?.status === 'employed')
    return 'is-done'
  if (staffInfo?.status === 'available')
    return 'is-available'
  if (staffInfo?.status === 'working_elsewhere')
    return 'is-working'
  return ''
}

function friendBuffBadges(staffInfo: any): Array<{ text: string, grade: number }> {
  const buffs = Array.isArray(staffInfo?.buffs) ? staffInfo.buffs : []
  return buffs
    .filter((b: any) => b && (b.name || Number(b.type || 0) > 0))
    .slice(0, 2)
    .map((b: any) => {
      const grade = Math.max(1, Number(b.grade || 1))
      const name = String(b.name || `特长 #${b.type || 0}`)
      return { text: `${name} · ${grade}级`, grade }
    })
}

function safeAvatar(url?: string) {
  const s = String(url || '').trim()
  return (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('/')) ? s : '/icon.png'
}

function onAvatarError(event: Event) {
  const img = event.currentTarget as HTMLImageElement | null
  if (img && !img.src.endsWith('/icon.png'))
    img.src = '/icon.png'
}

function studyStateLabel(state: number) {
  if (state === 1)
    return '偷师中'
  if (state === 2)
    return '已完成，待召回'
  if (state === 3)
    return '已完成'
  return '已结束'
}

async function openStudyModal(friend: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  studyModalFriend.value = friend
  studyCandidates.value = []
  loadingCandidates.value = true
  try {
    const res = await restaurantStore.runAction(id, 'getStudyCandidates', { hostGid: Number(friend.gid), hostType: Number(friend.hostType || 0) })
    if (res.ok)
      studyCandidates.value = res.data?.candidates || []
    else
      toast.error(res.error || '获取可偷师菜谱失败')
  }
  finally {
    loadingCandidates.value = false
  }
}

async function dispatchStudy(candidate: any) {
  const id = String(currentAccountId.value || '')
  const friend = studyModalFriend.value
  if (!id || !friend)
    return
  const dishId = Number(candidate.dish_id)
  const res = await restaurantStore.runAction(id, 'dispatchStudy', { hostGid: Number(friend.gid), dishId, hostType: Number(friend.hostType || 0) }, ['study', 'overview'])
  if (res.ok) {
    toast.success(`已派遣偷师「${dishMeta(dishId).name}」`)
    studyModalFriend.value = null
  }
  else {
    toast.error(res.error || '派遣偷师失败')
  }
}

async function moochDish(friend: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'moochDish', { hostGid: Number(friend.gid) }, ['study'])
  if (res.ok)
    toast.success(`已在「${friend.restaurant?.name || friend.name}」蹭饭`)
  else
    toast.error(res.error || '蹭饭失败')
}

async function cleanTrash(friend: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'cleanTrash', { hostGid: Number(friend.gid), trashIds: [] }, ['study'])
  if (res.ok)
    toast.success(`已帮「${friend.restaurant?.name || friend.name}」打扫卫生`)
  else
    toast.error(res.error || '打扫失败')
}

const pendingDiamondTuitionRecord = ref<any | null>(null)

function tuitionCurrencyLabel(itemId: number): string {
  if (itemId === 1004)
    return '钻石'
  if (itemId === 1034)
    return '美食金币'
  if (itemId === 1036)
    return '厨神券'
  return `道具 #${itemId}`
}

async function submitPayTuition(record: any, allowDiamond = false) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'payStudyTuition', {
    dispatchId: Number(record.dispatch_id),
    tuitionItemId: Number(record?.tuition?.id || 0),
    allowDiamond,
  }, ['study', 'overview'])
  if (res.ok)
    toast.success('已支付学费并结算熟练度')
  else
    toast.error(res.error || '支付学费失败')
}

async function payTuition(record: any) {
  if (Number(record?.tuition?.id || 0) === 1004 && Number(record?.tuition?.count || 0) > 0) {
    pendingDiamondTuitionRecord.value = record
    return
  }
  await submitPayTuition(record, false)
}

async function confirmDiamondTuition() {
  const rec = pendingDiamondTuitionRecord.value
  pendingDiamondTuitionRecord.value = null
  if (rec)
    await submitPayTuition(rec, true)
}

async function recallStudy(record: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'recallStudy', { dispatchId: Number(record.dispatch_id) }, ['study', 'overview'])
  if (res.ok)
    toast.success('已召回偷师分身')
  else
    toast.error(res.error || '召回失败')
}

async function exposeLearner(learner: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'exposeLearner', {
    hostGid: Number(learner.host_gid || 0),
    learnerGid: Number(learner.learner_gid || learner.profile?.gid || 0),
    dispatchId: Number(learner.dispatch_id),
  }, ['study'])
  if (res.ok)
    toast.success('已举报偷师食客')
  else
    toast.error(res.error || '举报失败')
}

async function evictLearner(learner: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const preview = await restaurantStore.runAction(id, 'previewEvictLearner', {
    learnerGid: Number(learner.learner_gid),
    dispatchId: Number(learner.dispatch_id),
  })
  const token = preview.ok ? String(preview.data?.preview_token || '') : ''
  const res = await restaurantStore.runAction(id, 'evictLearner', {
    learnerGid: Number(learner.learner_gid),
    dispatchId: Number(learner.dispatch_id),
    previewToken: token,
  }, ['study'])
  if (res.ok)
    toast.success('已驱逐店内偷师食客')
  else
    toast.error(res.error || '驱逐失败')
}
</script>

<template>
  <div class="rst-page">
    <PageTabs v-model:value="activeTab">
      <NTab name="friends">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-user-multiple" />好友餐厅 ({{ friends.length }})</span>
      </NTab>
      <NTab name="study">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-education" />偷师与访客 ({{ records.length }})</span>
      </NTab>
      <template #suffix>
        <RefreshButton :loading="loading" title="刷新好友餐厅" @click="refresh(false, true)" />
      </template>
    </PageTabs>

    <RestaurantGate page="study" subject="好友餐厅" @retry="refresh(false)" @created="refresh(false)">
      <template v-if="activeTab === 'friends'">
        <section class="farm-card rst-panel">
          <div class="rst-filter-bar">
            <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="好友餐厅筛选">
              <button type="button" role="tab" :aria-selected="filterMode === 'all'" :class="{ 'is-active': filterMode === 'all' }" @click="filterMode = 'all'">
                <span>全部</span>
              </button>
              <button type="button" role="tab" :aria-selected="filterMode === 'study'" :class="{ 'is-active': filterMode === 'study' }" @click="filterMode = 'study'">
                <span>可偷师</span>
              </button>
              <button type="button" role="tab" :aria-selected="filterMode === 'mooch'" :class="{ 'is-active': filterMode === 'mooch' }" @click="filterMode = 'mooch'">
                <span>可蹭饭</span>
              </button>
              <button type="button" role="tab" :aria-selected="filterMode === 'clean'" :class="{ 'is-active': filterMode === 'clean' }" @click="filterMode = 'clean'">
                <span>可打扫</span>
              </button>
            </div>
            <BaseInput v-model="keyword" placeholder="搜索好友昵称或餐厅名" clearable class="rst-search" />
          </div>

          <EmptyState v-if="!filteredFriends.length" title="暂无匹配的好友餐厅" description="调整筛选条件或稍后刷新好友列表" icon="i-carbon-user-multiple" />
          <div v-else class="rst-card-grid">
            <article v-for="friend in filteredFriends" :key="friend.gid" class="rst-sub-card">
              <div class="rst-sub-card__top">
                <div class="rst-friend-id">
                  <img
                    :src="safeAvatar(friend.avatarUrl)"
                    alt=""
                    width="34"
                    height="34"
                    class="rst-avatar"
                    @error="onAvatarError"
                  >
                  <div class="min-w-0">
                    <strong class="block truncate">{{ friend.remark || friend.name || `好友 #${friend.gid}` }}</strong>
                    <span class="rst-muted block truncate">{{ friend.restaurant?.name || '未命名餐厅' }} · Lv.{{ friend.restaurant?.level || 0 }}</span>
                  </div>
                </div>
                <span
                  v-if="friend.activeStudy"
                  class="rst-state"
                  :class="studyCountdownTone(friend.activeStudy)"
                >
                  {{ studyCountdownLabel(friend.activeStudy) }}
                </span>
              </div>
              <div v-if="friend.staffInfo" class="rst-staff-tags">
                <span class="rst-state" :class="staffStatusTone(friend.staffInfo)">
                  {{ staffStatusLabel(friend.staffInfo) }}
                </span>
                <span
                  v-for="(badge, idx) in friendBuffBadges(friend.staffInfo)"
                  :key="idx"
                  class="rst-pill rst-buff-pill"
                  :data-grade="badge.grade"
                >
                  {{ badge.text }}
                </span>
              </div>
              <div v-if="friend.activeStudy" class="rst-prof rst-friend-study">
                <div class="rst-prof__row">
                  <span>已获得熟练度</span>
                  <span v-if="Number(friend.activeStudy.proficiencyCap || 0) > 0" class="rst-num">
                    {{ Number(friend.activeStudy.accumulatedProficiency ?? friend.activeStudy.dishProficiency ?? 0) }} / {{ Number(friend.activeStudy.proficiencyCap) }}
                  </span>
                  <span v-else class="rst-num">{{ friend.activeStudy.gained_proficiency || 0 }}</span>
                </div>
                <div
                  class="rst-bar"
                  role="progressbar"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  :aria-valuenow="Math.round(studyProficiencyProgress(friend.activeStudy))"
                >
                  <div class="rst-bar__fill" :style="{ width: `${studyProficiencyProgress(friend.activeStudy)}%` }" />
                </div>
                <div class="rst-friend-study__foot">
                  <span class="rst-muted min-w-0 truncate">
                    偷师：{{ dishMeta(friend.activeStudy.dish_id).name }}<template v-if="dishBriefTag(friend.activeStudy.dish_id)"> · {{ dishBriefTag(friend.activeStudy.dish_id) }}</template>
                  </span>
                  <BaseButton
                    variant="primary"
                    size="sm"
                    :disabled="busy"
                    @click="recallStudy(friend.activeStudy)"
                  >
                    召回
                  </BaseButton>
                </div>
              </div>
              <div
                v-if="friend.activeStudy ? (friend.restaurant?.canStudy || friend.restaurant?.canMooch || friend.restaurant?.canCleanTrash) : true"
                class="rst-actions"
              >
                <BaseButton
                  v-if="friend.restaurant?.canStudy"
                  variant="primary"
                  size="sm"
                  :disabled="busy"
                  @click="openStudyModal(friend)"
                >
                  偷师
                </BaseButton>
                <BaseButton
                  v-if="friend.restaurant?.canMooch"
                  variant="secondary"
                  size="sm"
                  :disabled="busy"
                  @click="moochDish(friend)"
                >
                  蹭饭
                </BaseButton>
                <BaseButton
                  v-if="friend.restaurant?.canCleanTrash"
                  variant="secondary"
                  size="sm"
                  :disabled="busy"
                  @click="cleanTrash(friend)"
                >
                  打扫
                </BaseButton>
                <span v-if="!friend.activeStudy && !friend.restaurant?.canStudy && !friend.restaurant?.canMooch && !friend.restaurant?.canCleanTrash" class="rst-muted">
                  暂无可互动项
                </span>
              </div>
            </article>
          </div>
        </section>
      </template>

      <template v-else>
        <section class="farm-card rst-panel">
          <header class="rst-panel__head">
            <h3>我的偷师派遣</h3>
            <span class="rst-muted">{{ records.length }} 条记录</span>
          </header>

          <EmptyState v-if="!records.length" title="暂无偷师记录" description="在好友餐厅列表中选择可偷师好友派遣分身学习菜谱" icon="i-carbon-education" />
          <div v-else class="rst-list">
            <article v-for="rec in records" :key="rec.dispatch_id" class="rst-row">
              <div class="min-w-0 flex-1">
                <div class="rst-sub-card__top">
                  <div class="min-w-0 flex flex-wrap items-center gap-1.5">
                    <strong>{{ dishMeta(rec.dish_id).name }}</strong>
                    <span v-if="dishBriefTag(rec.dish_id)" class="rst-muted">{{ dishBriefTag(rec.dish_id) }}</span>
                    <span v-if="rec.hostName || rec.host_gid" class="rst-muted">· 在「{{ rec.hostName || `好友 #${rec.host_gid}` }}」</span>
                  </div>
                  <span class="rst-pill">{{ studyStateLabel(Number(rec.state)) }}</span>
                </div>
                <p class="rst-muted mt-1">
                  <template v-if="Number(rec.proficiencyCap || 0) > 0">
                    累计熟练度 {{ Number(rec.accumulatedProficiency ?? rec.dishProficiency ?? 0) }} / {{ Number(rec.proficiencyCap) }}
                  </template>
                  <template v-else>
                    已获得熟练度 {{ rec.gained_proficiency || 0 }}
                  </template>
                  <template v-if="Number(rec.state) === 1">
                    · 本次预计 +{{ Number(rec.liveProficiency || rec.pending_proficiency || 0) }}<template v-if="Number(rec.expected_proficiency || 0) > 0"> / {{ Number(rec.expected_proficiency) }}</template>
                    · {{ studyCountdownLabel(rec) }}
                  </template>
                  <template v-else>
                    · 待结熟练度 {{ rec.pending_proficiency || 0 }}
                    <template v-if="Number(rec.tuition?.id || 0) > 0 && Number(rec.tuition?.count || 0) > 0">
                      · 待缴学费 {{ tuitionCurrencyLabel(Number(rec.tuition.id)) }} ×{{ Number(rec.tuition.count).toLocaleString('zh-CN') }}
                    </template>
                  </template>
                </p>
                <div v-if="Number(rec.proficiencyCap || 0) > 0" class="rst-study-bar mt-1.5">
                  <div
                    class="rst-study-bar__fill"
                    :style="{ width: `${studyProficiencyProgress(rec)}%` }"
                  />
                </div>
              </div>
              <div class="rst-actions">
                <BaseButton v-if="Number(rec.state) === 2" variant="primary" size="sm" :disabled="busy" @click="payTuition(rec)">
                  付学费结算
                </BaseButton>
                <BaseButton v-if="Number(rec.state) === 1 || Number(rec.state) === 2" variant="secondary" size="sm" :disabled="busy" @click="recallStudy(rec)">
                  召回
                </BaseButton>
              </div>
            </article>
          </div>
        </section>

        <section class="farm-card rst-panel">
          <header class="rst-panel__head">
            <div>
              <h3>来店偷师访客</h3>
              <p v-if="dailyTuitionCap > 0" class="rst-muted">
                今日学费收益：{{ dailyTuitionEarned.toLocaleString('zh-CN') }} / {{ dailyTuitionCap.toLocaleString('zh-CN') }} 美食金币
              </p>
            </div>
            <span class="rst-muted">{{ hostLearners.length }} 位</span>
          </header>
          <EmptyState v-if="!hostLearners.length" title="店内暂无偷师食客" description="有好友派分身来店偷师时会在这里显示" icon="i-carbon-view" />
          <div v-else class="rst-list">
            <article v-for="learner in hostLearners" :key="learner.dispatch_id" class="rst-row">
              <div class="min-w-0 flex-1">
                <strong>{{ learner.profile?.name || `访客 #${learner.learner_gid || learner.profile?.gid}` }}</strong>
                <p class="rst-muted">
                  正在偷师：{{ dishMeta(learner.dish_id).name }}<template v-if="dishBriefTag(learner.dish_id)">（{{ dishBriefTag(learner.dish_id) }}）</template>
                </p>
              </div>
              <div class="rst-actions">
                <BaseButton v-if="learner.can_expose" variant="secondary" size="sm" :disabled="busy" @click="exposeLearner(learner)">
                  举报
                </BaseButton>
                <BaseButton variant="secondary" size="sm" :disabled="busy" @click="evictLearner(learner)">
                  驱逐
                </BaseButton>
              </div>
            </article>
          </div>
        </section>
      </template>
    </RestaurantGate>

    <BaseModal :show="!!studyModalFriend" :title="`向「${studyModalFriend?.restaurant?.name || studyModalFriend?.name || '好友'}」偷师`" @close="studyModalFriend = null">
      <div class="space-y-3">
        <div v-if="loadingCandidates" class="py-6 text-center text-sm text-[var(--ui-muted)]">
          正在读取可偷师菜品...
        </div>
        <EmptyState v-else-if="!studyCandidates.length" title="暂无可偷师菜品" description="该好友当前没有可学习的菜谱" icon="i-carbon-book" />
        <div v-else class="rst-cand-list">
          <button
            v-for="cand in sortedStudyCandidates"
            :key="cand.dish_id"
            type="button"
            class="rst-cand-row"
            :disabled="busy"
            @click="dispatchStudy(cand)"
          >
            <img
              v-if="restaurantStore.dishIcon(Number(cand.dish_id))"
              :src="restaurantStore.dishIcon(Number(cand.dish_id))"
              alt=""
              width="36"
              height="36"
              class="rst-dish-icon"
            >
            <div class="min-w-0 flex-1 text-left">
              <div class="flex flex-wrap items-center gap-1.5">
                <strong class="truncate">{{ dishMeta(cand.dish_id).name }}</strong>
                <span v-if="dishMeta(cand.dish_id).level > 0" class="rst-pill">Lv.{{ dishMeta(cand.dish_id).level }}</span>
                <span v-if="dishMeta(cand.dish_id).cuisineName" class="rst-pill">{{ dishMeta(cand.dish_id).cuisineName }}</span>
                <span v-if="dishMeta(cand.dish_id).type" class="rst-muted">{{ dishMeta(cand.dish_id).type }}</span>
              </div>
              <span class="rst-muted mt-0.5 block">
                熟练度 {{ cand.total_proficiency || 0 }} / {{ cand.proficiency_cap || 0 }}
                <template v-if="Number(cand.preview?.plan_study_sec || 0) > 0">
                  · 预计 {{ formatStudyDuration(cand.preview.plan_study_sec) }}
                </template>
                <template v-if="Number(cand.preview?.max_tuition?.count || 0) > 0">
                  · 学费上限 {{ Number(cand.preview.max_tuition.count).toLocaleString('zh-CN') }} 美食金币
                </template>
              </span>
            </div>
            <span class="rst-pill">派遣偷师</span>
          </button>
        </div>
      </div>
    </BaseModal>
    <ConfirmModal
      :show="!!pendingDiamondTuitionRecord"
      title="确认消耗钻石结清偷师学费"
      :message="`该偷师记录待缴学费需消耗钻石 ×${Number(pendingDiamondTuitionRecord?.tuition?.count || 0).toLocaleString('zh-CN')}，确认支付并结算熟练度吗？`"
      confirm-text="确认支付"
      :loading="busy"
      @cancel="pendingDiamondTuitionRecord = null"
      @confirm="confirmDiamondTuition"
    />
  </div>
</template>

<style scoped>
.rst-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.rst-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}

.rst-panel__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}

.rst-panel__head h3 {
  margin: 0;
  font-size: var(--text-heading, 15px);
  font-weight: var(--fw-650, 650);
  color: var(--ui-ink);
}

.rst-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.rst-search {
  width: 220px;
}

.rst-card-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rst-sub-card,
.rst-row {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.rst-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rst-row {
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: 10px;
}

.rst-sub-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-body, 13.5px);
  color: var(--ui-ink);
}

.rst-friend-id {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 10px;
}

.rst-avatar {
  border-radius: 999px;
  object-fit: cover;
  flex-shrink: 0;
}

.rst-dish-icon {
  border-radius: 8px;
  object-fit: contain;
  background: var(--ui-bg-soft);
  flex-shrink: 0;
}

.rst-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rst-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-weight: var(--fw-600, 600);
  white-space: nowrap;
}

.rst-muted {
  margin: 0;
  font-size: var(--text-caption, 12px);
  color: var(--ui-muted);
}

.rst-study-bar {
  height: 5px;
  width: 100%;
  max-width: 320px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--progress-track, var(--ui-bg-soft));
}

.rst-study-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: var(--progress-fill, var(--ui-primary));
  transition: width 0.25s ease;
}

.rst-state {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: var(--fw-600, 600);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.rst-state.is-done {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.rst-state.is-working {
  background: var(--ui-warning-soft);
  color: var(--ui-warning);
}

.rst-state.is-available {
  background: color-mix(in srgb, var(--ui-info, #3b82f6) 14%, transparent);
  color: var(--ui-info, #2563eb);
}

.rst-staff-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.rst-buff-pill {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.rst-buff-pill[data-grade='4'],
.rst-buff-pill[data-grade='5'] {
  background: color-mix(in srgb, var(--ui-warning, #f59e0b) 16%, transparent);
  color: var(--ui-warning, #b45309);
}

.rst-buff-pill[data-grade='3'] {
  background: color-mix(in srgb, #8b5cf6 16%, transparent);
  color: #7c3aed;
}

:global(.dark) .rst-state.is-available {
  color: #60a5fa;
}

:global(.dark) .rst-buff-pill[data-grade='4'],
:global(.dark) .rst-buff-pill[data-grade='5'] {
  color: #fbbf24;
}

:global(.dark) .rst-buff-pill[data-grade='3'] {
  color: #c4b5fd;
}

.rst-prof {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rst-prof__row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-caption, 12px);
  color: var(--ui-muted);
}

.rst-num {
  flex-shrink: 0;
  font-size: var(--text-caption, 12px);
  font-weight: var(--fw-600, 600);
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.rst-bar {
  height: 6px;
  width: 100%;
  overflow: hidden;
  border-radius: 999px;
  background: var(--progress-track, var(--ui-bg-soft));
}

.rst-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: var(--progress-fill, var(--ui-primary));
  transition: width 0.25s ease;
}

.rst-friend-study {
  gap: 6px;
}

.rst-friend-study__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rst-cand-list {
  display: flex;
  max-height: 55vh;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
}

.rst-cand-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  cursor: pointer;
}

@media (max-width: 1199px) {
  .rst-card-grid,
  .rst-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .rst-card-grid,
  .rst-list {
    grid-template-columns: minmax(0, 1fr);
  }

  .rst-search {
    width: 100%;
  }
}
</style>
