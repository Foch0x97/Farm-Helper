<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NInputNumber } from 'naive-ui/es/input-number'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
import { formatClaimToast } from '@/utils/reward-toast'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const restaurantStore = useRestaurantStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected: isOnline } = storeToRefs(statusStore)

type TabKey = 'slots' | 'tasks' | 'items'
const activeTab = computed<TabKey>({
  get() {
    const q = String(route.query.tab || '')
    return q === 'tasks' || q === 'items' ? q : 'slots'
  },
  set(tab) {
    if (tab !== activeTab.value)
      void router.replace({ query: { ...route.query, tab } })
  },
})

const overview = computed(() => restaurantStore.pages.overview || null)
const tasksData = computed(() => restaurantStore.pages.tasks || null)
const itemsData = computed(() => restaurantStore.pages.items || null)
const busy = computed(() => restaurantStore.busy)
const loading = computed(() => Boolean(
  restaurantStore.loadingPages.overview
  || (activeTab.value === 'tasks' && restaurantStore.loadingPages.tasks)
  || (activeTab.value === 'items' && restaurantStore.loadingPages.items),
))

async function loadActive(silent = false, force = false) {
  const id = String(currentAccountId.value || '')
  if (!id || !isOnline.value)
    return
  const tasks: Promise<any>[] = []
  if (activeTab.value === 'slots') {
    tasks.push(restaurantStore.loadPage(id, 'overview', { silent, force }))
  }
  else if (activeTab.value === 'tasks') {
    tasks.push(restaurantStore.loadPage(id, 'tasks', { silent, force }))
    if (!overview.value)
      tasks.push(restaurantStore.loadPage(id, 'overview', { silent: true }))
  }
  else if (activeTab.value === 'items') {
    tasks.push(restaurantStore.loadPage(id, 'items', { silent, force }))
    if (!overview.value)
      tasks.push(restaurantStore.loadPage(id, 'overview', { silent: true }))
  }
  await Promise.all(tasks)
}

watch([currentAccountId, isOnline, activeTab], ([id, online]) => {
  if (id && online)
    void loadActive(false, false)
}, { immediate: true })

const profile = computed(() => overview.value?.profile || null)
const restaurant = computed(() => overview.value?.restaurant || null)
const dishes = computed<any[]>(() => overview.value?.dishes || [])
const dishMap = computed(() => new Map(dishes.value.map(d => [Number(d.dishId), d])))
const masteredDishes = computed(() => dishes.value.filter(d => Number(d.recipeState) === 2))
// 免费起始菜（回收价为 0）服务端不支持回收，界面隐藏回收按钮
function dishRecyclable(dishId: unknown): boolean {
  const dish: any = dishMap.value.get(Number(dishId))
  return Number(dish?.recyclePrice ?? 0) > 0
}

const mainSlots = computed<any[]>(() => restaurant.value?.dish_slots?.main_slot || [])
const sideSlots = computed<any[]>(() => restaurant.value?.dish_slots?.side_slot || [])
const openOrders = computed<any[]>(() => restaurant.value?.open_orders || [])
const currentStudyRecord = computed<any>(() => {
  const list = Array.isArray(overview.value?.study) ? overview.value.study : []
  return list.find((r: any) => Number(r.state) === 2) || list.find((r: any) => Number(r.state) === 1) || null
})
const currentStudyLabel = computed(() => {
  const rec = currentStudyRecord.value
  if (!rec)
    return ''
  const dishName = dishMap.value.get(Number(rec.dish_id))?.name || `菜品 #${rec.dish_id}`
  const cap = Number(rec.proficiencyCap || 0)
  const acc = Number(rec.accumulatedProficiency ?? rec.dishProficiency ?? 0)
  const prefix = Number(rec.state) === 2 ? '偷师完成待召回' : '偷师中'
  return cap > 0 ? `${prefix}：${dishName}（${acc}/${cap}）` : `${prefix}：${dishName}`
})

async function recallCurrentStudy() {
  const id = String(currentAccountId.value || '')
  const rec = currentStudyRecord.value
  if (!id || !rec?.dispatch_id)
    return
  const res = await restaurantStore.runAction(id, 'recallStudy', {
    dispatchId: Number(rec.dispatch_id),
    early: Number(rec.state) === 1,
  }, ['overview', 'study'])
  if (res.ok)
    toast.success('已召回偷师分身')
  else
    toast.error(res.error || '召回偷师失败')
}

const renameOpen = ref(false)
const renameDraft = ref('')
const roleOpen = ref(false)
const selectedRoleId = ref(1)
const replaceSlotTarget = ref<{ slotId: number, slotType: '主餐' | '副餐', currentDishId: number } | null>(null)
const roles = computed<any[]>(() => overview.value?.roles || [])

function openRename() {
  renameDraft.value = String(profile.value?.name || '')
  renameOpen.value = true
}

function openRolePicker() {
  selectedRoleId.value = Number(profile.value?.characterId || roles.value[0]?.ID || 1)
  roleOpen.value = true
}

async function submitRole() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'setCharacter', { characterId: selectedRoleId.value }, ['overview'])
  if (res.ok) {
    toast.success('已切换店长形象')
    roleOpen.value = false
  }
  else {
    toast.error(res.error || '切换形象失败')
  }
}

async function submitRename() {
  const id = String(currentAccountId.value || '')
  const name = renameDraft.value.trim()
  if (!id || !name)
    return
  const res = await restaurantStore.runAction(id, 'renameRestaurant', { name }, ['overview'])
  if (res.ok) {
    toast.success(`餐厅已更名为「${name}」`)
    renameOpen.value = false
  }
  else {
    toast.error(res.error || '改名失败')
  }
}

async function processOrders() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const now = Date.now()
  const orders = openOrders.value
    .filter(r => Number(r.order_id) === 0 && Number(r.place_id) > 0 && Number(r.client_order_id) > 0)
    .map(r => ({ place_id: Number(r.place_id), client_order_id: Number(r.client_order_id) }))
  const checkoutOrderIds = openOrders.value
    .filter(r => Number(r.order_id) > 0 && Number(r.checkout_at_ms) > 0 && Number(r.checkout_at_ms) <= now + 1000)
    .map(r => Number(r.order_id))
  if (!orders.length && !checkoutOrderIds.length) {
    toast.info('当前暂无可上菜或可结账的订单')
    return
  }
  const res = await restaurantStore.runAction(id, 'processOrders', { orders, checkoutOrderIds }, ['overview'])
  if (res.ok)
    toast.success(`已处理 ${orders.length + checkoutOrderIds.length} 笔订单`)
  else
    toast.error(res.error || '处理订单失败')
}

async function restockAll() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'restockAll', {}, ['overview'])
  if (res.ok)
    toast.success('已完成全部餐槽补货')
  else
    toast.error(res.error || '补货失败')
}

async function restockSlot(slot: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const need = Math.max(1, Number(slot.capacity || 0) - Number(slot.remaining || 0))
  const res = await restaurantStore.runAction(id, 'restockDish', {
    slotId: Number(slot.slot_id),
    dishId: Number(slot.dish_id),
    count: need,
  }, ['overview'])
  if (res.ok)
    toast.success(`槽位 #${slot.slot_id} 已补货 ${need} 份`)
  else
    toast.error(res.error || '单槽补货失败')
}

async function recycleSlot(slot: any) {
  const id = String(currentAccountId.value || '')
  const count = Number(slot.remaining || 0)
  if (!id || count <= 0)
    return
  const res = await restaurantStore.runAction(id, 'recycleDish', {
    slotId: Number(slot.slot_id),
    dishId: Number(slot.dish_id),
    count,
  }, ['overview'])
  if (res.ok)
    toast.success(`已回收槽位 #${slot.slot_id} 剩余菜品`)
  else
    toast.error(res.error || '回收失败')
}

const replaceCandidates = computed(() => {
  if (!replaceSlotTarget.value)
    return []
  const wantSide = replaceSlotTarget.value.slotType === '副餐'
  return masteredDishes.value
    .filter((d) => {
      const t = String(d.type || '')
      if (!t)
        return true
      const isSide = t.includes('副') || t.includes('配')
      return wantSide ? isSide : !isSide
    })
    .sort((a, b) => Number(b.exp || 0) - Number(a.exp || 0) || Number(a.dishId || 0) - Number(b.dishId || 0))
})

async function confirmReplaceDish(dishId: number) {
  const id = String(currentAccountId.value || '')
  const target = replaceSlotTarget.value
  if (!id || !target)
    return
  const res = await restaurantStore.runAction(id, 'replaceDish', { slotId: target.slotId, dishId }, ['overview'])
  if (res.ok) {
    toast.success(`槽位 #${target.slotId} 已更换菜品`)
    replaceSlotTarget.value = null
  }
  else {
    toast.error(res.error || '更换菜品失败')
  }
}

const taskGroups = computed(() => {
  const d = tasksData.value
  if (!d)
    return []
  return [
    { key: 'daily', title: '每日任务', rows: d.dailyTasks || [] },
    { key: 'growth', title: '成长任务', rows: d.growthTasks || [] },
    { key: 'other', title: '其他任务', rows: d.otherTasks || [] },
  ].filter(g => g.rows.length > 0)
})

const freeDailyGifts = computed<any[]>(() => tasksData.value?.freeDailyGifts || [])
const usableItems = computed<any[]>(() => itemsData.value?.items || [])
const bagCapacity = computed(() => Number(itemsData.value?.capacity || 0))
const bagUsedSlots = computed(() => Number(itemsData.value?.usedSlots ?? usableItems.value.length))

type RstBagCategory = 'all' | 'takeout' | 'interact' | 'other'
const RST_BAG_CATEGORIES: Array<{ value: RstBagCategory, label: string, icon: string }> = [
  { value: 'all', label: '全部', icon: 'i-carbon-list-boxes' },
  { value: 'takeout', label: '外卖', icon: 'i-carbon-delivery' },
  { value: 'interact', label: '互动道具', icon: 'i-carbon-gift' },
  { value: 'other', label: '其他', icon: 'i-carbon-box' },
]
const RST_BAG_SHORT: Record<Exclude<RstBagCategory, 'all'>, string> = {
  takeout: '外卖',
  interact: '互动',
  other: '物品',
}
const bagCategory = ref<RstBagCategory>('all')
const bagImgFailed = ref<Record<number, boolean>>({})
const useDialogItem = ref<any | null>(null)
const useDialogCount = ref(1)

function bagCategoryOf(item: any): Exclude<RstBagCategory, 'all'> {
  if (String(item?.effect || '').includes('外卖'))
    return 'takeout'
  if (String(item?.scene || '').includes('好友') || (item?.canUse !== false && Number(item?.useId || 0) > 0))
    return 'interact'
  return 'other'
}

const bagCategoryCounts = computed(() => {
  const counts: Record<RstBagCategory, number> = { all: usableItems.value.length, takeout: 0, interact: 0, other: 0 }
  for (const item of usableItems.value)
    counts[bagCategoryOf(item)]++
  return counts
})

const filteredBagItems = computed(() => {
  if (bagCategory.value === 'all')
    return usableItems.value
  return usableItems.value.filter(item => bagCategoryOf(item) === bagCategory.value)
})

function formatBagCount(value: unknown) {
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '0'
}

function openUseDialog(item: any) {
  useDialogItem.value = item
  useDialogCount.value = 1
}

async function confirmUseDialog() {
  const item = useDialogItem.value
  if (!item)
    return
  const maxCount = Math.max(1, Number(item.count || 1))
  const count = Math.max(1, Math.min(Math.trunc(Number(useDialogCount.value) || 1), maxCount))
  const ok = await useItem(item, count)
  if (ok)
    useDialogItem.value = null
}

function itemDesc(item: any) {
  return String(item?.desc || restaurantStore.catalog?.props.get(Number(item?.itemId))?.desc || '')
}

function canClaimTask(task: any) {
  return !!task.is_unlocked && !task.is_claimed && Number(task.total_progress) > 0 && Number(task.progress) >= Number(task.total_progress)
}

async function claimAllTasks() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'claimTasks', {}, ['tasks', 'overview'])
  if (res.ok) {
    const rewards = Array.isArray(res.data?.rewards) ? res.data.rewards : []
    const claimed = Number(res.data?.claimed ?? (typeof res.data === 'number' ? res.data : 0))
    if (rewards.length)
      toast.success(formatClaimToast(rewards))
    else
      toast.success(claimed > 0 ? `已领取 ${claimed} 项任务` : '当前暂无可领任务')
  }
  else {
    toast.error(res.error || '任务领取失败')
  }
}

async function claimOneTask(task: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const shareMultiple = Number(task.share_multiple || 0)
  const doShared = shareMultiple > 1
  const res = await restaurantStore.runAction(id, 'claimTask', {
    taskId: Number(task.id),
    doShared,
    desc: String(task.desc || ''),
    shareMultiple,
  }, ['tasks', 'overview'])
  if (res.ok) {
    const items = Array.isArray(res.data?.rewards) && res.data.rewards.length ? res.data.rewards : (task?.rewards || [])
    toast.success(formatClaimToast(items, { fallback: '领取成功' }))
  }
  else {
    toast.error(res.error || '领取失败')
  }
}

async function claimDailyGift() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'claimDailyGift', {}, ['tasks', 'overview'])
  if (res.ok) {
    const rewards = Array.isArray(res.data?.rewards) ? res.data.rewards : []
    const claimed = Number(res.data?.claimed ?? (typeof res.data === 'number' ? res.data : 0))
    if (rewards.length)
      toast.success(formatClaimToast(rewards))
    else
      toast.success(claimed > 0 ? `已领取 ${claimed} 项每日礼包` : '今日每日免费礼包已领完')
  }
  else {
    toast.error(res.error || '领取失败')
  }
}

async function claimShareGift() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'claimShareGift', { force: true }, ['tasks', 'overview'])
  if (res.ok) {
    const rewards = Array.isArray(res.data?.rewards) ? res.data.rewards : []
    const claimed = Number(res.data?.claimed ?? (typeof res.data === 'number' ? res.data : 0))
    if (rewards.length)
      toast.success(formatClaimToast(rewards))
    else
      toast.success(claimed > 0 ? `已领取 ${claimed} 项分享礼包` : '今日分享礼包已领取或暂不可用')
  }
  else {
    toast.error(res.error || '领取分享礼包失败')
  }
}

async function useItem(item: any, count: number): Promise<boolean> {
  const id = String(currentAccountId.value || '')
  if (!id)
    return false
  const res = await restaurantStore.runAction(id, 'useItem', {
    itemId: Number(item.itemId),
    uid: Number(item.uid || 0),
    count,
    useConfigId: Number(item.useId || 0),
  }, ['items', 'overview'])
  if (res.ok) {
    toast.success(`已使用 ${item.name} ×${count}`)
    return true
  }
  toast.error(res.error || '使用道具失败')
  return false
}

function slotPct(slot: any) {
  const cap = Number(slot.capacity || 0)
  return cap > 0 ? Math.min(100, Math.max(0, (Number(slot.remaining || 0) / cap) * 100)) : 0
}
</script>

<template>
  <div class="rst-page">
    <PageTabs v-model:value="activeTab">
      <NTab name="slots">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-restaurant" />餐槽与经营</span>
      </NTab>
      <NTab name="items">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-box" />餐厅仓库</span>
      </NTab>
      <NTab name="tasks">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-gift" />任务与福利</span>
      </NTab>
      <template #suffix>
        <RefreshButton :loading="loading" title="刷新餐厅数据" @click="loadActive(false, true)" />
      </template>
    </PageTabs>

    <RestaurantGate page="overview" subject="我的餐厅" @retry="loadActive(false, true)" @created="loadActive(false, true)">
      <template v-if="activeTab === 'slots'">
        <section class="farm-card rst-banner">
          <div class="rst-banner__info">
            <img src="/nav-icons/restaurant-hall.svg" alt="" width="24" height="24">
            <div>
              <div class="rst-banner__title-row">
                <h3>{{ profile?.name || '我的餐厅' }}</h3>
                <span class="rst-pill">Lv.{{ profile?.level ?? 0 }}</span>
                <span v-if="profile?.cuisineName" class="rst-pill">{{ profile.cuisineName }}</span>
              </div>
              <p class="rst-muted">
                当前在桌订单 {{ openOrders.length }} 桌 · 美食金币 {{ Number(overview?.currencies?.foodCoin || 0).toLocaleString('zh-CN') }}
                <template v-if="currentStudyLabel">
                  · {{ currentStudyLabel }}
                </template>
              </p>
            </div>
          </div>
          <div class="rst-banner__actions">
            <BaseButton v-if="currentStudyRecord" variant="secondary" size="sm" :disabled="busy" @click="recallCurrentStudy">
              {{ Number(currentStudyRecord.state) === 2 ? '收取偷师' : '召回偷师' }}
            </BaseButton>
            <BaseButton v-if="roles.length > 1" variant="secondary" size="sm" :disabled="busy" @click="openRolePicker">
              切换形象
            </BaseButton>
            <BaseButton variant="secondary" size="sm" :disabled="busy" @click="openRename">
              餐厅改名
            </BaseButton>
            <BaseButton variant="secondary" size="sm" :disabled="busy" @click="restockAll">
              一键补货
            </BaseButton>
            <BaseButton variant="primary" size="sm" :disabled="busy" @click="processOrders">
              处理上菜/结账
            </BaseButton>
          </div>
        </section>

        <div class="rst-slot-sections">
          <section class="farm-card rst-panel">
            <header class="rst-panel__head">
              <h3>主餐槽位</h3>
              <span class="rst-muted">{{ mainSlots.length }} 个槽位</span>
            </header>
            <div class="rst-cards">
              <article v-for="slot in mainSlots" :key="`m-${slot.slot_id}`" class="rst-slot-card">
                <div class="rst-slot-card__top">
                  <div class="rst-slot-card__dish">
                    <img
                      v-if="Number(slot.dish_id) > 0 && restaurantStore.dishIcon(Number(slot.dish_id))"
                      :src="restaurantStore.dishIcon(Number(slot.dish_id))"
                      alt=""
                      width="36"
                      height="36"
                      class="rst-dish-icon"
                    >
                    <div class="min-w-0">
                      <strong class="block truncate">{{ Number(slot.dish_id) > 0 ? (dishMap.get(Number(slot.dish_id))?.name || `菜品 #${slot.dish_id}`) : (slot.unlocked === false ? '未解锁' : '空槽位') }}</strong>
                      <span class="rst-muted">
                        主餐 #{{ slot.slot_id }}<template v-if="Number(slot.dish_id) > 0 && dishMap.get(Number(slot.dish_id))?.exp"> · 经验 {{ dishMap.get(Number(slot.dish_id))?.exp }}</template>
                      </span>
                    </div>
                  </div>
                  <span class="rst-num">{{ slot.unlocked === false ? '未解锁' : `${slot.remaining || 0} / ${slot.capacity || 0}` }}</span>
                </div>
                <div class="rst-bar">
                  <div class="rst-bar__fill" :style="{ width: `${slotPct(slot)}%` }" />
                </div>
                <div v-if="slot.unlocked !== false" class="rst-slot-card__actions">
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :disabled="busy || Number(slot.dish_id) <= 0 || Number(slot.remaining) >= Number(slot.capacity)"
                    @click="restockSlot(slot)"
                  >
                    补满
                  </BaseButton>
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :disabled="busy"
                    @click="replaceSlotTarget = { slotId: Number(slot.slot_id), slotType: '主餐', currentDishId: Number(slot.dish_id) }"
                  >
                    换菜
                  </BaseButton>
                  <BaseButton
                    v-if="Number(slot.remaining) > 0 && dishRecyclable(slot.dish_id)"
                    variant="text"
                    size="sm"
                    :disabled="busy"
                    @click="recycleSlot(slot)"
                  >
                    回收
                  </BaseButton>
                </div>
              </article>
            </div>
          </section>

          <section class="farm-card rst-panel">
            <header class="rst-panel__head">
              <h3>副餐槽位</h3>
              <span class="rst-muted">{{ sideSlots.length }} 个槽位</span>
            </header>
            <div class="rst-cards">
              <article v-for="slot in sideSlots" :key="`s-${slot.slot_id}`" class="rst-slot-card">
                <div class="rst-slot-card__top">
                  <div class="rst-slot-card__dish">
                    <img
                      v-if="Number(slot.dish_id) > 0 && restaurantStore.dishIcon(Number(slot.dish_id))"
                      :src="restaurantStore.dishIcon(Number(slot.dish_id))"
                      alt=""
                      width="36"
                      height="36"
                      class="rst-dish-icon"
                    >
                    <div class="min-w-0">
                      <strong class="block truncate">{{ Number(slot.dish_id) > 0 ? (dishMap.get(Number(slot.dish_id))?.name || `菜品 #${slot.dish_id}`) : (slot.unlocked === false ? '未解锁' : '空槽位') }}</strong>
                      <span class="rst-muted">
                        副餐 #{{ slot.slot_id }}<template v-if="Number(slot.dish_id) > 0 && dishMap.get(Number(slot.dish_id))?.exp"> · 经验 {{ dishMap.get(Number(slot.dish_id))?.exp }}</template>
                      </span>
                    </div>
                  </div>
                  <span class="rst-num">{{ slot.unlocked === false ? '未解锁' : `${slot.remaining || 0} / ${slot.capacity || 0}` }}</span>
                </div>
                <div class="rst-bar">
                  <div class="rst-bar__fill" :style="{ width: `${slotPct(slot)}%` }" />
                </div>
                <div v-if="slot.unlocked !== false" class="rst-slot-card__actions">
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :disabled="busy || Number(slot.dish_id) <= 0 || Number(slot.remaining) >= Number(slot.capacity)"
                    @click="restockSlot(slot)"
                  >
                    补满
                  </BaseButton>
                  <BaseButton
                    variant="secondary"
                    size="sm"
                    :disabled="busy"
                    @click="replaceSlotTarget = { slotId: Number(slot.slot_id), slotType: '副餐', currentDishId: Number(slot.dish_id) }"
                  >
                    换菜
                  </BaseButton>
                  <BaseButton
                    v-if="Number(slot.remaining) > 0 && dishRecyclable(slot.dish_id)"
                    variant="text"
                    size="sm"
                    :disabled="busy"
                    @click="recycleSlot(slot)"
                  >
                    回收
                  </BaseButton>
                </div>
              </article>
            </div>
          </section>
        </div>

        <section class="farm-card rst-panel">
          <header class="rst-panel__head">
            <div>
              <h3>在桌顾客订单</h3>
              <p class="rst-muted">
                当前共 {{ openOrders.length }} 桌用餐或待上菜订单
              </p>
            </div>
            <BaseButton variant="secondary" size="sm" :disabled="busy || !openOrders.length" @click="processOrders">
              上菜 / 结账
            </BaseButton>
          </header>
          <EmptyState v-if="!openOrders.length" bare title="暂无在桌订单" description="顾客到店下单后会实时显示在此处" icon="i-carbon-receipt" />
          <div v-else class="rst-item-grid">
            <article v-for="order in openOrders" :key="order.order_id || `${order.place_id}-${order.client_order_id}`" class="rst-slot-card">
              <div class="rst-slot-card__top">
                <strong>座位 #{{ order.place_id }}</strong>
                <span class="rst-pill">
                  {{ Number(order.order_id) === 0 ? '待上菜' : (Number(order.checkout_at_ms) > 0 && Number(order.checkout_at_ms) <= Date.now() ? '可结账' : '用餐中') }}
                </span>
              </div>
              <p class="rst-muted">
                主餐：{{ dishMap.get(Number(order.main_dish_id))?.name || (order.main_dish_id ? `菜品 #${order.main_dish_id}` : '—') }}
                <template v-if="order.side_dish_id">
                  · 副餐：{{ dishMap.get(Number(order.side_dish_id))?.name || `菜品 #${order.side_dish_id}` }}
                </template>
              </p>
            </article>
          </div>
        </section>
      </template>

      <template v-else-if="activeTab === 'tasks'">
        <section class="farm-card rst-panel">
          <header class="rst-panel__head">
            <div>
              <h3>每日免费礼包与分享福利</h3>
              <p class="rst-muted">
                餐厅商城每日可免费领取的福利礼包与每日分享礼包
              </p>
            </div>
            <div class="rst-banner__actions">
              <BaseButton variant="secondary" size="sm" :disabled="busy" @click="claimShareGift">
                领取分享礼包
              </BaseButton>
              <BaseButton variant="primary" size="sm" :disabled="busy || !freeDailyGifts.length" @click="claimDailyGift">
                {{ freeDailyGifts.length ? `一键领取 (${freeDailyGifts.length})` : '今日已领完' }}
              </BaseButton>
            </div>
          </header>
          <div v-if="freeDailyGifts.length" class="rst-inline-chips">
            <span v-for="gift in freeDailyGifts" :key="gift.goodsId" class="rst-pill">{{ gift.name }}</span>
          </div>
        </section>

        <section class="farm-card rst-panel">
          <header class="rst-panel__head">
            <div>
              <h3>餐厅日常与成长任务</h3>
              <p class="rst-muted">
                支持自动按任务分享倍率领取奖励
              </p>
            </div>
            <BaseButton variant="primary" size="sm" :disabled="busy" @click="claimAllTasks">
              一键领取全部可领
            </BaseButton>
          </header>

          <EmptyState v-if="!taskGroups.length" title="暂无餐厅任务" description="当前账号暂无可展示的餐厅任务" icon="i-carbon-task-complete" />
          <div v-else class="rst-task-groups">
            <div v-for="group in taskGroups" :key="group.key" class="rst-task-group">
              <h4>{{ group.title }}</h4>
              <div class="rst-task-list">
                <article v-for="task in group.rows" :key="task.id" class="rst-task-row">
                  <div class="rst-task-row__top">
                    <strong class="min-w-0 flex-1 truncate">
                      {{ task.desc || `任务 #${task.id}` }}
                      <span v-if="Number(task.share_multiple || 0) > 1" class="ml-1.5 text-xs font-semibold text-[var(--ui-primary)]">分享 {{ Number(task.share_multiple) }}倍</span>
                    </strong>
                    <span class="rst-num">{{ task.progress || 0 }} / {{ task.total_progress || 0 }}</span>
                  </div>
                  <div class="rst-bar">
                    <div
                      class="rst-bar__fill"
                      :style="{ width: `${Number(task.total_progress) > 0 ? Math.min(100, (Number(task.progress || 0) / Number(task.total_progress)) * 100) : 0}%` }"
                    />
                  </div>
                  <div class="rst-task-row__foot">
                    <span class="rst-pill" :class="{ 'is-ready': canClaimTask(task) }">
                      {{ canClaimTask(task) ? '可领取' : (task.is_claimed ? '已领取' : '进行中') }}
                    </span>
                    <BaseButton
                      v-if="canClaimTask(task)"
                      variant="primary"
                      size="sm"
                      :disabled="busy"
                      @click="claimOneTask(task)"
                    >
                      {{ Number(task.share_multiple || 0) > 1 ? `领 ${Number(task.share_multiple)} 倍` : '领取' }}
                    </BaseButton>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>
      </template>

      <template v-else>
        <div class="rst-bag-panel">
          <div class="flex shrink-0 items-center justify-between gap-3">
            <h2 class="m-0 flex items-center gap-2 text-lg font-bold">
              <span class="i-carbon-box" /> 餐厅仓库
            </h2>
            <div class="flex items-center gap-2">
              <span v-if="bagCapacity > 0 || usableItems.length" class="text-sm text-gray-500">
                <template v-if="bagCapacity > 0">格子 {{ bagUsedSlots }} / {{ bagCapacity }} · </template>共 {{ usableItems.length }} 种物品
              </span>
            </div>
          </div>

          <EmptyState v-if="!usableItems.length" title="餐厅仓库是空的" description="获得外卖道具、互动道具或清理垃圾拾取物品后会显示在这里" icon="i-carbon-box" />

          <div v-else class="rst-bag-card farm-card rounded-2xl">
            <div class="rst-bag-toolbar panel-sticky">
              <div class="rst-bag-categories" role="group" aria-label="餐厅仓库分类">
                <NButton
                  v-for="cat in RST_BAG_CATEGORIES"
                  :key="cat.value"
                  size="small"
                  :type="bagCategory === cat.value ? 'primary' : 'default'"
                  :secondary="bagCategory !== cat.value"
                  :aria-pressed="bagCategory === cat.value"
                  @click="bagCategory = cat.value"
                >
                  <span :class="cat.icon" class="mr-1.5" />{{ cat.label }}<span class="ml-1 text-xs opacity-70">({{ bagCategoryCounts[cat.value] }})</span>
                </NButton>
              </div>
              <span v-if="bagCapacity > 0" class="text-xs text-[var(--ui-muted)]">
                格子上限 {{ bagUsedSlots }} / {{ bagCapacity }}
              </span>
            </div>

            <EmptyState v-if="!filteredBagItems.length" bare title="这个分类暂无物品" icon="i-carbon-box" />
            <div v-else class="rst-bag-grid">
              <article v-for="item in filteredBagItems" :key="item.itemId" class="rst-bag-item" :title="itemDesc(item)">
                <div class="rst-bag-item__thumb">
                  <img
                    v-if="restaurantStore.itemIcon(item.itemId, item.image) && !bagImgFailed[item.itemId]"
                    :src="restaurantStore.itemIcon(item.itemId, item.image)"
                    :alt="item.name"
                    loading="lazy"
                    @error="bagImgFailed[item.itemId] = true"
                  >
                  <span v-else class="rst-bag-item__fallback">{{ (item.name || '物').slice(0, 1) }}</span>
                </div>
                <strong class="rst-bag-item__name" :title="item.name">{{ item.name }}</strong>
                <div class="rst-bag-item__meta">
                  <span class="rst-bag-type" :class="`rst-bag-type--${bagCategoryOf(item)}`">{{ RST_BAG_SHORT[bagCategoryOf(item)] }}</span>
                  <span v-if="item.effect && item.effect !== '餐厅外卖'">{{ item.effect }}</span>
                  <span v-else-if="item.scene">{{ item.scene }}</span>
                </div>
                <div class="rst-bag-item__ids">
                  #{{ item.itemId }}
                </div>
                <footer class="rst-bag-item__foot">
                  <span class="rst-bag-item__qty"><small>×</small>{{ formatBagCount(item.count) }}</span>
                  <div class="rst-bag-item__actions">
                    <NButton
                      v-if="item.canUse !== false && item.useId > 0"
                      attr-type="button"
                      size="tiny"
                      type="primary"
                      secondary
                      :disabled="busy || item.count <= 0"
                      @click="openUseDialog(item)"
                    >
                      使用
                    </NButton>
                  </div>
                </footer>
              </article>
            </div>
          </div>
        </div>
      </template>
    </RestaurantGate>

    <BaseModal :show="!!useDialogItem" :title="`使用 ${useDialogItem?.name || '道具'}`" @close="useDialogItem = null">
      <div v-if="useDialogItem" class="space-y-4">
        <div class="flex items-center gap-3">
          <div class="rst-bag-item__thumb rst-bag-item__thumb--sm">
            <img
              v-if="restaurantStore.itemIcon(useDialogItem.itemId, useDialogItem.image)"
              :src="restaurantStore.itemIcon(useDialogItem.itemId, useDialogItem.image)"
              :alt="useDialogItem.name"
            >
            <span v-else class="rst-bag-item__fallback">{{ (useDialogItem.name || '物').slice(0, 1) }}</span>
          </div>
          <div class="min-w-0 flex-1">
            <strong class="block truncate text-[var(--ui-ink)]">{{ useDialogItem.name }}</strong>
            <p class="rst-muted mt-0.5">
              持有 {{ formatBagCount(useDialogItem.count) }} 个
              <template v-if="itemDesc(useDialogItem)">
                · {{ itemDesc(useDialogItem) }}
              </template>
            </p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-sm text-[var(--ui-muted)]">使用数量</span>
          <NInputNumber
            v-model:value="useDialogCount"
            :min="1"
            :max="Math.max(1, Number(useDialogItem.count || 1))"
            size="small"
            class="w-32"
          />
          <NButton size="small" secondary @click="useDialogCount = 1">
            1 个
          </NButton>
          <NButton size="small" secondary @click="useDialogCount = Math.max(1, Number(useDialogItem.count || 1))">
            全部 ({{ formatBagCount(useDialogItem.count) }})
          </NButton>
        </div>
        <div class="flex justify-end gap-2">
          <BaseButton variant="secondary" size="sm" @click="useDialogItem = null">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="busy" @click="confirmUseDialog">
            确认使用
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <BaseModal :show="roleOpen" title="切换店长形象" @close="roleOpen = false">
      <div class="space-y-4">
        <div class="flex flex-wrap gap-2">
          <button
            v-for="role in roles"
            :key="role.ID"
            type="button"
            class="rst-picker-row"
            :class="{ 'is-current': Number(role.ID) === selectedRoleId }"
            @click="selectedRoleId = Number(role.ID)"
          >
            {{ role.name || `形象 #${role.ID}` }}
          </button>
        </div>
        <div class="flex justify-end gap-2">
          <BaseButton variant="secondary" size="sm" @click="roleOpen = false">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="busy" @click="submitRole">
            确认切换
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <BaseModal :show="renameOpen" title="修改餐厅名称" @close="renameOpen = false">
      <div class="space-y-4">
        <BaseInput v-model="renameDraft" label="新餐厅名称" placeholder="输入新的餐厅名字" maxlength="16" />
        <div class="flex justify-end gap-2">
          <BaseButton variant="secondary" size="sm" @click="renameOpen = false">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="busy" @click="submitRename">
            确认修改
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <BaseModal :show="!!replaceSlotTarget" :title="`更换${replaceSlotTarget?.slotType || ''}槽位 #${replaceSlotTarget?.slotId || ''}`" @close="replaceSlotTarget = null">
      <div class="rst-picker-list">
        <EmptyState v-if="!replaceCandidates.length" title="暂无已掌握菜品" description="请先在菜谱研发中掌握对应类型的菜品" icon="i-carbon-book" />
        <button
          v-for="dish in replaceCandidates"
          :key="dish.dishId"
          type="button"
          class="rst-picker-row"
          :class="{ 'is-current': dish.dishId === replaceSlotTarget?.currentDishId }"
          :disabled="busy"
          @click="confirmReplaceDish(dish.dishId)"
        >
          <img
            v-if="restaurantStore.dishIcon(dish.dishId)"
            :src="restaurantStore.dishIcon(dish.dishId)"
            alt=""
            width="32"
            height="32"
            class="rst-dish-icon"
          >
          <div class="min-w-0 flex-1 text-left">
            <strong class="block truncate">{{ dish.name }}</strong>
            <span class="rst-muted">售价 {{ dish.sellPrice || '—' }} · 经验 {{ dish.exp || 0 }}</span>
          </div>
          <span class="rst-pill">{{ dish.dishId === replaceSlotTarget?.currentDishId ? '在售' : '上架' }}</span>
        </button>
      </div>
    </BaseModal>
  </div>
</template>

<style scoped>
.rst-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.rst-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 18px 20px;
}

.rst-banner__info {
  display: flex;
  align-items: center;
  gap: 12px;
}

.rst-banner__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rst-banner__title-row h3 {
  margin: 0;
  font-size: var(--text-heading, 15px);
  font-weight: var(--fw-700, 700);
  color: var(--ui-ink);
}

.rst-banner__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rst-slot-sections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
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

.rst-cards {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rst-slot-card,
.rst-task-row,
.rst-item-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.rst-task-row {
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: 10px;
}

.rst-task-row__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rst-pill.is-ready {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.rst-slot-card__top,
.rst-item-card__top,
.rst-task-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.rst-slot-card__dish {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
  font-size: var(--text-body, 13.5px);
  color: var(--ui-ink);
}

.rst-slot-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rst-dish-icon {
  border-radius: 10px;
  object-fit: contain;
  background: var(--ui-bg-soft);
  flex-shrink: 0;
}

.rst-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-weight: var(--fw-600, 600);
}

.rst-inline-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rst-muted {
  margin: 0;
  font-size: var(--text-caption, 12px);
  color: var(--ui-muted);
}

.rst-num {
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
  background: var(--progress-track);
}

.rst-bar__fill {
  height: 100%;
  border-radius: 999px;
  background: var(--progress-fill);
}

.rst-task-groups {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.rst-task-group h4 {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: var(--fw-600, 600);
  color: var(--ui-muted);
}

.rst-task-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rst-item-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rst-bag-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.rst-bag-card {
  --bag-pad: 16px;
  padding: var(--bag-pad);
}

@media (min-width: 640px) {
  .rst-bag-card {
    --bag-pad: 20px;
  }
}

.rst-bag-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: calc(-1 * var(--bag-pad)) calc(-1 * var(--bag-pad)) 14px;
  padding: 12px var(--bag-pad);
  border-radius: var(--ui-radius-card) var(--ui-radius-card) 0 0;
  background: var(--ui-table-head);
  box-shadow: 0 1px 0 var(--ui-border);
}

.rst-bag-categories {
  display: flex;
  min-width: 0;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.rst-bag-categories :deep(.n-button) {
  flex: none;
}

.rst-bag-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  grid-auto-rows: 1fr;
  gap: 14px;
}

.rst-bag-item {
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 16px 12px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-sm);
  text-align: center;
}

.rst-bag-item__thumb {
  position: relative;
  display: grid;
  width: 72px;
  height: 72px;
  margin-bottom: 8px;
  place-items: center;
  border-radius: 18px;
  background: var(--ui-surface-soft);
}

.rst-bag-item__thumb--sm {
  width: 52px;
  height: 52px;
  margin-bottom: 0;
  border-radius: 14px;
  flex-shrink: 0;
}

.rst-bag-item__thumb img {
  max-width: 56px;
  max-height: 56px;
  object-fit: contain;
}

.rst-bag-item__thumb--sm img {
  max-width: 40px;
  max-height: 40px;
}

.rst-bag-item__fallback {
  color: var(--ui-subtle);
  font-size: 24px;
  font-weight: var(--fw-700);
}

.rst-bag-item__name {
  width: 100%;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-650);
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rst-bag-item__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 8px;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 18px;
}

.rst-bag-item__ids {
  color: var(--ui-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.rst-bag-type {
  padding: 0 6px;
  border-radius: 5px;
  font-weight: var(--fw-600);
}

.rst-bag-type--takeout {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.rst-bag-type--interact {
  color: var(--ui-blue);
  background: var(--ui-blue-soft);
}

.rst-bag-type--other {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.rst-bag-item__foot {
  display: flex;
  width: 100%;
  min-height: 34px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px dashed var(--ui-border);
}

.rst-bag-item__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  margin-inline-start: auto;
}

.rst-bag-item__qty {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-700);
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.rst-bag-item__qty small {
  margin-right: 1px;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600);
}

@media (max-width: 520px) {
  .rst-bag-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
}

.rst-picker-list {
  display: flex;
  max-height: 55vh;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
}

.rst-picker-row {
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

.rst-picker-row.is-current {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

@media (max-width: 1199px) {
  .rst-slot-sections {
    grid-template-columns: minmax(0, 1fr);
  }

  .rst-task-list,
  .rst-item-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .rst-task-list,
  .rst-item-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
