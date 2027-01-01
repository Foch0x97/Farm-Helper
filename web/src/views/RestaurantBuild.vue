<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { NTooltip } from 'naive-ui/es/tooltip'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import PageTabs from '@/components/PageTabs.vue'
import DecorSchemesPanel from '@/components/restaurant/DecorSchemesPanel.vue'
import RestaurantGate from '@/components/restaurant/RestaurantGate.vue'
import RestaurantRoomEditor from '@/components/restaurant/RestaurantRoomEditor.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { resolveRoomDimensions } from '@/utils/restaurant-room-engine'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const restaurantStore = useRestaurantStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected: isOnline } = storeToRefs(statusStore)

type TabKey = 'room' | 'layouts' | 'assets'
const activeTab = computed<TabKey>({
  get() {
    const q = String(route.query.tab || '')
    if (q === 'layouts')
      return 'layouts'
    if (q === 'assets' || q === 'upgrade' || q === 'inventory')
      return 'assets'
    return 'room'
  },
  set(tab) {
    if (tab !== activeTab.value) {
      void router.replace({
        query: {
          ...route.query,
          tab: tab === 'room' ? undefined : tab,
          ...(tab === 'layouts' ? {} : { sub: undefined }),
        },
      })
    }
  },
})

const data = computed(() => restaurantStore.pages.build || null)
const loading = computed(() => Boolean(restaurantStore.loadingPages.build))
const busy = computed(() => restaurantStore.busy)

const furnitureTypeFilter = ref('all')
const furnitureKeyword = ref('')
const activeSchemeTitle = ref('默认方案')
const schemesPanelRef = ref<InstanceType<typeof DecorSchemesPanel> | null>(null)
const justSavedPublishNudge = ref(false)

const saveAsModalOpen = ref(false)
const saveAsBusy = ref(false)
const saveAsTitle = ref('')
const saveAsNote = ref('')
const saveAsPayload = ref<{ width: number, height: number, items: any[] } | null>(null)

async function refresh(silent = false, force = false) {
  const id = String(currentAccountId.value || '')
  if (!id || !isOnline.value)
    return
  await restaurantStore.loadPage(id, 'build', { silent, force })
}

watch([currentAccountId, isOnline], ([id, online]) => {
  if (id && online)
    void refresh(false, false)
}, { immediate: true })

watch(currentAccountId, () => {
  justSavedPublishNudge.value = false
})

watch(activeTab, (tab) => {
  if (tab !== 'room')
    justSavedPublishNudge.value = false
})

const expansion = computed(() => data.value?.expansion || null)
const roomDims = computed(() => resolveRoomDimensions(expansion.value, layoutCovers.value))
const expansionText = computed(() => `${roomDims.value.width} × ${roomDims.value.height}`)

const expansions = computed<any[]>(() => data.value?.expansions || [])
const nextExpansion = computed(() => {
  const nextTimes = Number(expansion.value?.count || 0) + 1
  return expansions.value.find(e => Number(e.times) === nextTimes) || null
})

const score = computed(() => data.value?.score || null)
const scorePercent = computed(() => {
  const total = Number(score.value?.total_score || 0)
  const next = Number(score.value?.next_decor_level_score || 0)
  if (next <= 0)
    return 100
  return Math.min(100, Math.max(0, (total / next) * 100))
})

const furnitureConfigMap = computed(() => new Map<number, any>((data.value?.furniture || []).map((f: any) => [Number(f.id), f])))
const levelNeeds = computed<any[]>(() => data.value?.furnitureLevelNeeds || [])
const placedFurnitures = computed<any[]>(() => data.value?.layout?.layout?.furnitures || data.value?.layout?.furnitures || [])
const layoutCovers = computed<any[]>(() => data.value?.layout?.layout?.covers || data.value?.layout?.covers || [])
const ownedSkinIds = computed<number[]>(() => (data.value?.inventory?.skin_ids || []).map(Number).filter(Boolean))
const activeLayoutName = computed(() => String(data.value?.layout?.layout?.name || layoutBriefs.value.find((b: any) => Number(b.layout_id) === activeLayoutId.value)?.name || ''))
const roomPreviewResult = ref<any>(null)
const pendingApplySchemeId = ref<number | null>(null)

const layoutSet = computed(() => data.value?.layoutSet?.layout_set || null)
const layoutBriefs = computed<any[]>(() => layoutSet.value?.briefs || [])
const presetSchemes = computed<any[]>(() => data.value?.schemes || [])
const decorRewardLevels = computed<any[]>(() => data.value?.decorRewards?.levels || [])
const activeLayoutId = computed(() => Number(layoutSet.value?.active_layout_id || data.value?.layout?.layout?.layout_id || 0))

const FURNITURE_TYPE_NAMES_FALLBACK: Record<number, string> = {
  1: '桌椅',
  2: '灶台',
  3: '出餐台',
  4: '地板',
  5: '墙纸',
  6: '门',
  7: '学艺台',
  8: '地毯',
  9: '摆件',
  10: '墙饰',
  11: '招牌',
}

const inventoryFurnitures = computed<any[]>(() => data.value?.inventory?.furnitures || data.value?.inventory?.items || [])
const inventorySkinCount = computed(() => (data.value?.inventory?.skin_ids || []).length)

const furnitureLimitRows = computed(() => {
  const owned = data.value?.inventory?.owned_by_furniture_type || {}
  const limit = data.value?.inventory?.limit_by_furniture_type || {}
  const typeNames: Record<string, string> = { ...FURNITURE_TYPE_NAMES_FALLBACK, ...(data.value?.furnitureTypeNames || {}) }
  const keys = [...new Set([...Object.keys(owned), ...Object.keys(limit)])]
    .sort((a, b) => Number(a) - Number(b))
  return keys.map(k => ({
    key: k,
    type: typeNames[k] || FURNITURE_TYPE_NAMES_FALLBACK[Number(k)] || `家具品类 #${k}`,
    owned: Number(owned[k] || 0),
    limit: Number(limit[k] || 0),
  }))
})

const groupedInventoryFurnitures = computed(() => {
  const map = new Map<number, { itemId: number, name: string, type: string, count: number }>()
  for (const inv of inventoryFurnitures.value) {
    const itemId = Number(inv.item_id || inv.id || 0)
    if (!itemId)
      continue
    const qty = Math.max(1, Number(inv.count || 1))
    const prev = map.get(itemId)
    if (prev) {
      prev.count += qty
    }
    else {
      map.set(itemId, {
        itemId,
        name: furnitureLabel(itemId),
        type: furnitureType(itemId),
        count: qty,
      })
    }
  }
  return [...map.values()]
})

const PLACEABLE_FURNITURE_TYPES = new Set(['桌椅', '灶台', '出餐台', '学艺台'])
const idleTableCount = computed(() =>
  groupedInventoryFurnitures.value.filter(item => PLACEABLE_FURNITURE_TYPES.has(item.type)).reduce((sum, item) => sum + item.count, 0),
)

function furnitureLabel(itemId: number) {
  const catalogName = restaurantStore.catalog?.furniture.get(Number(itemId))?.name
  if (catalogName)
    return catalogName
  return furnitureConfigMap.value.get(Number(itemId))?.furniture_type || `家具 #${itemId}`
}

function furnitureType(itemId: number) {
  return furnitureConfigMap.value.get(Number(itemId))?.furniture_type || '摆件'
}

function formatCostText(raw?: string) {
  if (!raw)
    return '无'
  return String(raw)
    .split(';')
    .map((seg) => {
      const [idStr, cntStr] = seg.split(':')
      const id = Number(idStr || 0)
      const cnt = Number(cntStr || 0)
      if (!id || !cnt)
        return ''
      const name = restaurantStore.catalog?.currencies.get(id)?.name
        || restaurantStore.catalog?.props.get(id)?.name
        || `道具 #${id}`
      return `${name}×${cnt.toLocaleString('zh-CN')}`
    })
    .filter(Boolean)
    .join('、') || '无'
}

function nextUpgradeNeed(item: any) {
  const curLv = Number(item.level || 1)
  const itemId = Number(item.item_id || 0)
  return levelNeeds.value.find(n => Number(n.item_id) === itemId && Number(n.level) === curLv + 1) || null
}

function upgradeTooltipText(item: any): string {
  const need = nextUpgradeNeed(item)
  if (!need)
    return '已达到当前最高等级或暂不支持升级'
  const parts: string[] = []
  if (need.cond)
    parts.push(`条件：${need.cond}`)
  const cost = formatCostText(need.items_need)
  if (cost && cost !== '无')
    parts.push(`消耗：${cost}`)
  return parts.length ? parts.join(' · ') : '可立即升级'
}

function isSurfacePlacement(item: any): boolean {
  const id = Number(item?.item_id || 0)
  if (id >= 18040000 && id < 18060000)
    return true
  const type = furnitureType(id)
  return type === '地板' || type === '墙纸'
}

const upgradeTypeOrder = new Map<string, number>([['桌椅', 1], ['灶台', 2], ['学艺台', 3], ['出餐台', 4], ['摆件', 5], ['地毯', 6], ['墙饰', 7], ['招牌', 8], ['门', 9]])

const upgradeablePlacedFurnitures = computed(() =>
  placedFurnitures.value.filter(f => !isSurfacePlacement(f)),
)

const upgradableCount = computed(() =>
  upgradeablePlacedFurnitures.value.filter(f => Boolean(nextUpgradeNeed(f))).length,
)

const furnitureTypeOptions = computed(() => {
  const types = [...new Set(upgradeablePlacedFurnitures.value.map(f => furnitureType(Number(f.item_id || 0))))]
  return [{ label: '全部品类', value: 'all' }, ...types.map(t => ({ label: t, value: t }))]
})

const filteredFurnitures = computed(() => {
  const kw = furnitureKeyword.value.trim().toLowerCase()
  return upgradeablePlacedFurnitures.value.filter((f) => {
    const id = Number(f.item_id || 0)
    const type = furnitureType(id)
    if (furnitureTypeFilter.value !== 'all' && type !== furnitureTypeFilter.value)
      return false
    if (!kw)
      return true
    return furnitureLabel(id).toLowerCase().includes(kw) || type.toLowerCase().includes(kw)
  }).sort((a, b) => {
    const aReady = nextUpgradeNeed(a) ? 0 : 1
    const bReady = nextUpgradeNeed(b) ? 0 : 1
    if (aReady !== bReady)
      return aReady - bReady
    const oa = upgradeTypeOrder.get(furnitureType(Number(a.item_id || 0))) ?? 99
    const ob = upgradeTypeOrder.get(furnitureType(Number(b.item_id || 0))) ?? 99
    if (oa !== ob)
      return oa - ob
    return Number(b.level || 1) - Number(a.level || 1)
  })
})

const roomWidth = computed(() => roomDims.value.width)
const roomHeight = computed(() => roomDims.value.height)

const currentLayoutPayload = computed(() => ({
  width: roomWidth.value,
  height: roomHeight.value,
  items: placedFurnitures.value.map((f: any) => ({
    itemId: Number(f.item_id || 0),
    zoneId: Number(f.placement?.zone_id || 102),
    x: Number(f.placement?.position_x ?? 0),
    y: Number(f.placement?.position_y ?? 0),
    direction: Number(f.placement?.direction || 1),
    ...(f.skin?.skin_id ? { skinId: Number(f.skin.skin_id) } : {}),
  })).filter((i: any) => i.itemId > 0),
  covers: layoutCovers.value || [],
}))

function formatBuffs(buffs?: unknown) {
  if (Array.isArray(buffs)) {
    const parts = buffs
      .map((entry: any) => {
        const type = Number(entry?.type ?? entry?.id ?? 0)
        const val = Number(entry?.effect_value ?? entry?.value ?? 0)
        if (!type || !val)
          return ''
        const pct = val / 100
        if (type === 1)
          return `美食金币 +${pct}%`
        if (type === 2)
          return `餐厅经验 +${pct}%`
        return `加成 #${type} +${pct}%`
      })
      .filter(Boolean)
    return parts.join(' · ') || '基础档位'
  }
  if (!buffs)
    return '基础档位'
  return String(buffs)
    .split(';')
    .map((seg) => {
      const [id, val] = seg.split(':')
      if (!id || !val)
        return ''
      const pct = Number(val) / 100
      if (id === '1')
        return `美食金币 +${pct}%`
      if (id === '2')
        return `餐厅经验 +${pct}%`
      return `加成 #${id} +${pct}%`
    })
    .filter(Boolean)
    .join(' · ') || '基础档位'
}

async function expand(axis: 'x' | 'y') {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'expand', { axis }, ['build', 'overview'])
  if (res.ok)
    toast.success(`餐厅${axis === 'x' ? '横向' : '纵向'}扩建成功`)
  else
    toast.error(res.error || '扩建失败')
}

async function upgradeFurniture(item: any) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const instanceId = Number(item.instance_id || 0)
  if (!instanceId) {
    toast.warning('该家具缺少实例 ID，暂无法直接升级')
    return
  }
  const res = await restaurantStore.runAction(id, 'upgradeFurniture', { instanceId }, ['build', 'overview'])
  if (res.ok)
    toast.success(`${furnitureLabel(Number(item.item_id))} 已升级`)
  else
    toast.error(res.error || '升级家具失败')
}

async function equipBestSkins() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'autoEquipBestSkins', {}, ['build', 'overview'])
  if (res.ok)
    toast.success(`已装备 ${Number(res.data?.updatedCount ?? res.data?.equipped ?? 0)} 件高分皮肤`)
  else
    toast.error(res.error || '自动换肤失败')
}

async function placeIdleTables() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'autoPlaceTables', {}, ['build', 'overview'])
  if (res.ok) {
    const placed = Number(res.data?.placedCount ?? res.data?.placed ?? 0)
    if (placed > 0)
      toast.success(`已摆放 ${placed} 件空闲家具`)
    else
      toast.info(res.data?.message || '当前无可摆放的空闲家具或场地已满')
  }
  else {
    toast.error(res.error || '自动摆放家具失败')
  }
}

async function handleRoomPreview(payload: { layoutId: number, change: any }) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'previewSaveLayout', payload)
  if (res.ok) {
    roomPreviewResult.value = res.data || null
    toast.success('评分预览已更新')
  }
  else {
    roomPreviewResult.value = null
    toast.error(res.error || '评分预览失败，请检查家具摆放是否合法')
  }
}

async function handleClearDoorway() {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'clearDoorwayBlockers', {}, ['build', 'overview'])
  if (res.ok)
    toast.success(res.data?.message || '已完成动线检查与调整')
  else
    toast.error(res.error || '一键移开堵门家具失败')
}

async function handleRoomSave(payload: { layoutId: number, change: any, name: string, allowDiamond?: boolean }) {
  const id = String(currentAccountId.value || '')
  if (!id)
    return
  const res = await restaurantStore.runAction(id, 'saveLayout', payload, ['build', 'overview'])
  if (res.ok) {
    roomPreviewResult.value = null
    justSavedPublishNudge.value = true
    toast.success('餐厅布局已保存，并同步至「默认方案」')
    void api.post('/api/restaurant/decor-hub/my-scheme', {
      title: '默认方案',
      payload: currentLayoutPayload.value,
    }, { headers: { 'x-account-id': id } }).catch(() => null)
  }
  else {
    toast.error(res.error || '保存布局失败，请检查家具坐标、朝向或冲突')
  }
}

async function handlePublishFromRoom() {
  justSavedPublishNudge.value = false
  activeTab.value = 'layouts'
  await nextTick()
  schemesPanelRef.value?.openPublishModal()
}

function handleSaveAsScheme(payload: { width: number, height: number, items: any[] }) {
  saveAsPayload.value = payload
  saveAsTitle.value = ''
  saveAsNote.value = ''
  saveAsModalOpen.value = true
}

async function submitSaveAsScheme() {
  const id = String(currentAccountId.value || '')
  const title = saveAsTitle.value.trim()
  if (!id || !title) {
    toast.warning('请填写方案名称')
    return
  }
  saveAsBusy.value = true
  try {
    const res = await api.post('/api/restaurant/decor-hub/personal-schemes', {
      title,
      note: saveAsNote.value.trim().slice(0, 60),
      payload: saveAsPayload.value || currentLayoutPayload.value,
    }, { headers: { 'x-account-id': id } })
    if (!res.data?.ok) {
      toast.error(res.data?.error || '保存方案失败')
      return
    }
    toast.success(`已另存为「${title}」`)
    saveAsModalOpen.value = false
    void schemesPanelRef.value?.refreshState(true)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '保存方案失败'))
  }
  finally {
    saveAsBusy.value = false
  }
}
</script>

<template>
  <div class="rst-page" :class="{ 'is-room-fill': activeTab === 'room' }">
    <PageTabs v-model:value="activeTab">
      <NTab name="room">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-floorplan" />房间布置</span>
      </NTab>
      <NTab name="layouts">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-grid" />装修方案</span>
      </NTab>
      <NTab name="assets">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-paint-brush" />资产与建设</span>
      </NTab>
      <template #suffix>
        <RefreshButton :loading="loading" title="刷新装修与布局" @click="refresh(false, true)" />
      </template>
    </PageTabs>

    <!-- 装修方案：离线也可浏览自建、精选与广场 -->
    <template v-if="activeTab === 'layouts'">
      <section class="farm-card rst-panel">
        <DecorSchemesPanel
          ref="schemesPanelRef"
          :account-id="String(currentAccountId || '')"
          :room-width="roomWidth"
          :room-height="roomHeight"
          :current-layout-payload="currentLayoutPayload"
          @scheme-changed="(s) => { activeSchemeTitle = s.title || '默认方案' }"
        />
      </section>
    </template>

    <RestaurantGate v-else page="build" subject="餐厅装修与布局" @retry="refresh(false)" @created="refresh(false)">
      <template v-if="activeTab === 'room'">
        <RestaurantRoomEditor
          :layout-id="activeLayoutId || 1"
          :layout-name="activeLayoutName"
          :placed-furnitures="placedFurnitures"
          :covers="layoutCovers"
          :inventory-furnitures="inventoryFurnitures"
          :owned-skin-ids="ownedSkinIds"
          :furniture-configs="data?.furniture || []"
          :furniture-level-needs="levelNeeds"
          :schemes="presetSchemes"
          :expansion="expansion"
          :decor-score="score"
          :busy="busy"
          :preview-result="roomPreviewResult"
          :initial-scheme-id="pendingApplySchemeId"
          :active-scheme-title="activeSchemeTitle"
          :show-publish-nudge="justSavedPublishNudge"
          @preview="handleRoomPreview"
          @save="handleRoomSave"
          @upgrade-furniture="upgradeFurniture"
          @clear-preview="roomPreviewResult = null"
          @clear-doorway="handleClearDoorway"
          @clear-initial-scheme="pendingApplySchemeId = null"
          @open-schemes="activeTab = 'layouts'"
          @save-as-scheme="handleSaveAsScheme"
          @publish-to-workshop="handlePublishFromRoom"
          @dismiss-publish-nudge="justSavedPublishNudge = false"
        />
      </template>

      <!-- 合并后的「资产与建设」：扩建评分与等级加成 + 库存管理 + 家具升级 -->
      <template v-else>
        <div class="rst-bento-2">
          <!-- 左卡：扩建、装修评分与等级加成 -->
          <section class="farm-card rst-panel">
            <header class="rst-panel__head">
              <div>
                <h3>扩建与装修评分</h3>
                <p class="rst-muted">
                  {{ expansionText }}（已扩建 {{ expansion?.count || 0 }} 次）
                  <template v-if="nextExpansion">
                    · 下次：{{ nextExpansion.conds || '无条件' }} · {{ formatCostText(nextExpansion.items) }}
                  </template>
                </p>
              </div>
              <div v-if="nextExpansion" class="rst-actions">
                <BaseButton variant="secondary" size="sm" :disabled="busy" @click="expand('x')">
                  横扩 (+{{ nextExpansion.size || 1 }})
                </BaseButton>
                <BaseButton variant="primary" size="sm" :disabled="busy" @click="expand('y')">
                  纵扩 (+{{ nextExpansion.size || 1 }})
                </BaseButton>
              </div>
            </header>

            <div v-if="score" class="rst-score-grid">
              <div class="rst-metric">
                <span class="rst-muted">装修等级</span>
                <strong class="rst-kpi">Lv.{{ score.decor_level || 1 }}</strong>
              </div>
              <div class="rst-metric">
                <span class="rst-muted">总装修分</span>
                <strong class="rst-kpi">{{ Number(score.total_score || 0).toLocaleString('zh-CN') }}</strong>
              </div>
              <div class="rst-metric">
                <span class="rst-muted">家具 / 皮肤</span>
                <strong class="rst-kpi">{{ Number(score.furniture_score || 0).toLocaleString('zh-CN') }} / {{ Number(score.skin_score || 0).toLocaleString('zh-CN') }}</strong>
              </div>
              <div class="rst-metric">
                <span class="rst-muted">下级所需</span>
                <strong class="rst-kpi">{{ score.next_decor_level_score ? Number(score.next_decor_level_score).toLocaleString('zh-CN') : '满级' }}</strong>
              </div>
            </div>
            <div v-if="score" class="rst-bar">
              <div class="rst-bar__fill" :style="{ width: `${scorePercent}%` }" />
            </div>

            <div v-if="decorRewardLevels.length" class="rst-tier-block">
              <div class="rst-subhead">
                <strong>装修等级加成</strong>
              </div>
              <div class="rst-tier-grid">
                <div
                  v-for="lv in decorRewardLevels.slice(0, 12)"
                  :key="lv.level"
                  class="rst-tier-item"
                  :class="{ 'is-active': Number(lv.level) === Number(score?.decor_level || 1) }"
                >
                  <div class="rst-tier-item__top">
                    <strong>Lv.{{ lv.level }}</strong>
                    <span class="rst-num">{{ Number(lv.required_score || 0).toLocaleString('zh-CN') }}</span>
                  </div>
                  <span class="rst-muted">{{ formatBuffs(lv.buffs) }}</span>
                </div>
              </div>
            </div>
          </section>

          <!-- 右卡：家具与皮肤库存 -->
          <section class="farm-card rst-panel">
            <header class="rst-panel__head">
              <div>
                <h3>家具与皮肤库存</h3>
                <p class="rst-muted">
                  皮肤 {{ inventorySkinCount }} 款 · 仓库未摆 {{ inventoryFurnitures.length }} 件
                </p>
              </div>
              <div class="rst-actions">
                <BaseButton variant="secondary" size="sm" :disabled="busy || inventorySkinCount === 0" @click="equipBestSkins">
                  一键换最高分皮肤
                </BaseButton>
                <BaseButton v-if="idleTableCount > 0" variant="primary" size="sm" :disabled="busy" @click="placeIdleTables">
                  一键摆空闲 ({{ idleTableCount }})
                </BaseButton>
              </div>
            </header>

            <EmptyState v-if="!furnitureLimitRows.length && !groupedInventoryFurnitures.length" bare title="暂无库存家具" icon="i-carbon-box" />
            <template v-else>
              <div v-if="furnitureLimitRows.length" class="rst-cap-grid">
                <div v-for="row in furnitureLimitRows" :key="row.key" class="rst-cap-item">
                  <div class="rst-tier-item__top">
                    <span>{{ row.type }}</span>
                    <span class="rst-num">{{ row.owned }} / {{ row.limit || '∞' }}</span>
                  </div>
                  <div v-if="row.limit > 0" class="rst-bar">
                    <div class="rst-bar__fill" :style="{ width: `${Math.min(100, (row.owned / row.limit) * 100)}%` }" />
                  </div>
                </div>
              </div>

              <div v-if="groupedInventoryFurnitures.length" class="rst-inv-chips">
                <span v-for="inv in groupedInventoryFurnitures.slice(0, 60)" :key="inv.itemId" class="rst-inv-chip">
                  <img
                    v-if="restaurantStore.furnitureIcon(inv.itemId)"
                    :src="restaurantStore.furnitureIcon(inv.itemId)"
                    alt=""
                    width="18"
                    height="18"
                    class="rst-inv-chip__icon"
                  >
                  <span>{{ inv.name }} ×{{ inv.count }}</span>
                </span>
              </div>
            </template>
          </section>
        </div>

        <!-- 底部全宽卡：已摆放家具升级（等宽按钮 + 悬浮显示升级要求） -->
        <section class="farm-card rst-panel">
          <header class="rst-panel__head">
            <div>
              <h3>已摆放家具升级</h3>
              <p class="rst-muted">
                共 {{ upgradeablePlacedFurnitures.length }} 件<template v-if="upgradableCount > 0"> · 可升级 {{ upgradableCount }} 件</template>
              </p>
            </div>
            <div class="rst-filter-inputs">
              <BaseSelect v-model="furnitureTypeFilter" :options="furnitureTypeOptions" class="rst-select" />
              <BaseInput v-model="furnitureKeyword" placeholder="搜索家具名称或品类" clearable class="rst-search" />
            </div>
          </header>

          <EmptyState v-if="!filteredFurnitures.length" bare title="暂无匹配家具" icon="i-carbon-paint-brush" />
          <div v-else class="rst-card-grid">
            <article v-for="item in filteredFurnitures" :key="item.instance_id || item.item_id" class="rst-sub-card">
              <div class="rst-sub-card__top">
                <div class="rst-furn-info">
                  <img
                    v-if="restaurantStore.furnitureIcon(Number(item.item_id))"
                    :src="restaurantStore.furnitureIcon(Number(item.item_id))"
                    alt=""
                    width="34"
                    height="34"
                    class="rst-furn-icon"
                  >
                  <div class="min-w-0">
                    <strong class="block truncate">{{ furnitureLabel(Number(item.item_id)) }}</strong>
                    <span class="rst-muted">{{ furnitureType(Number(item.item_id)) }} · Lv.{{ item.level || 1 }}</span>
                  </div>
                </div>
                <NTooltip>
                  <template #trigger>
                    <span class="rst-upg-wrap">
                      <button
                        v-if="nextUpgradeNeed(item)"
                        type="button"
                        class="rst-upg-btn is-ready"
                        :disabled="busy || !item.instance_id"
                        @click="upgradeFurniture(item)"
                      >
                        升级
                      </button>
                      <button
                        v-else
                        type="button"
                        class="rst-upg-btn is-disabled"
                        disabled
                      >
                        不可升级
                      </button>
                    </span>
                  </template>
                  {{ upgradeTooltipText(item) }}
                </NTooltip>
              </div>
            </article>
          </div>
        </section>
      </template>
    </RestaurantGate>

    <!-- 从房间布置页「另存为方案」弹窗 -->
    <BaseModal :show="saveAsModalOpen" title="另存为自建方案" max-width="460px" @close="saveAsModalOpen = false">
      <div class="flex flex-col gap-3">
        <BaseInput
          v-model="saveAsTitle"
          label="方案名称"
          placeholder="例如：15×15 日常高翻台"
          maxlength="24"
        />
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-xs text-[var(--ui-muted)]">
            <span>备注（选填）</span>
            <span class="tabular-nums">{{ saveAsNote.length }} / 60</span>
          </div>
          <BaseTextarea
            v-model="saveAsNote"
            placeholder="记录适用阶段、动线亮点或备忘"
            :maxlength="60"
            :rows="2"
          />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <BaseButton variant="secondary" size="sm" @click="saveAsModalOpen = false">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="saveAsBusy" @click="submitSaveAsScheme">
            保存方案
          </BaseButton>
        </div>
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

@media (min-width: 1101px) {
  .rst-page.is-room-fill {
    flex: 1 1 0;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .rst-page.is-room-fill:not(:has(.room-shell)) {
    overflow-y: auto;
  }
}

.rst-bento-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: stretch;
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

.rst-score-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.rst-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.rst-kpi {
  font-size: var(--text-kpi, 16px);
  font-weight: var(--fw-700, 700);
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.rst-tier-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
}

.rst-subhead {
  font-size: 13px;
  color: var(--ui-ink);
}

.rst-tier-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.rst-tier-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
}

.rst-tier-item.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.rst-tier-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ui-ink);
}

.rst-cap-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.rst-cap-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
}

.rst-filter-inputs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.rst-select {
  width: 140px;
}

.rst-search {
  width: 200px;
}

.rst-filter-inputs :deep(.n-base-selection),
.rst-filter-inputs :deep(.n-input) {
  --n-height: 36px !important;
  height: 36px !important;
  min-height: 36px !important;
  display: flex;
  align-items: center;
}

.rst-filter-inputs :deep(.n-base-selection-label) {
  height: 34px !important;
  line-height: 34px !important;
}

.rst-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 10px;
}

.rst-sub-card {
  padding: 10px 12px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.rst-sub-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: var(--text-body, 13.5px);
  color: var(--ui-ink);
}

.rst-furn-info {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.rst-furn-icon {
  border-radius: 8px;
  object-fit: contain;
  background: var(--ui-bg-soft);
  flex-shrink: 0;
}

.rst-upg-wrap {
  display: inline-flex;
  flex-shrink: 0;
}

.rst-upg-btn {
  width: 78px;
  height: 30px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.rst-upg-btn.is-ready {
  border: 1px solid var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-primary);
}

.rst-upg-btn.is-ready:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-primary) 18%, transparent);
}

.rst-upg-btn.is-disabled,
.rst-upg-btn:disabled {
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  cursor: not-allowed;
}

.rst-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rst-inv-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rst-inv-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  font-size: 12px;
  font-weight: 600;
}

.rst-inv-chip__icon {
  border-radius: 4px;
  object-fit: contain;
}

.rst-muted {
  margin: 0;
  font-size: var(--text-caption, 12px);
  color: var(--ui-muted);
}

.rst-num {
  font-size: 12px;
  font-weight: 600;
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

@media (max-width: 1199px) {
  .rst-bento-2 {
    grid-template-columns: minmax(0, 1fr);
  }

  .rst-score-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .rst-tier-grid,
  .rst-cap-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .rst-select,
  .rst-search {
    width: 100%;
  }
}
</style>
