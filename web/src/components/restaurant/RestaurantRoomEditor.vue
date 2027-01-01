<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { NPopover } from 'naive-ui/es/popover'
import { NTooltip } from 'naive-ui/es/tooltip'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import {
  allowedDirectionsForSpec,
  allowedZonesForType,
  buildLayoutChangePayload,
  CHAIR_BASE_ID,
  clamp,
  computeGridMetrics,
  computeSpriteMetrics,
  defaultZoneForType,
  DIRECTION_ARROWS,
  DIRECTION_LABELS,
  DOOR_BASE_ID,
  FLOOR_BASE_ID,
  footprintForSpec,
  isPlacementValid,
  isSpriteFlipped,
  isSurfaceTypeCode,
  isWallTypeCode,
  MIN_FLOOR_COORD,
  planPresetSchemeMove,
  projectIso,
  resolveFurnitureSpec,
  resolvePointerCell,
  rotateItemPosition,
  STAGE_H,
  STAGE_W,
  tableAndChairCells,
  unprojectIso,
  validateRoomPathing,
  WALL_BASE_ID,
  WALL_ZONES,
  wallDirectionForSpec,
  ZONE_RULES,
  zoneBounds,
  type RoomItem,
  type RoomPlacementPos,
} from '@/utils/restaurant-room-engine'

interface RawPlacement {
  instance_id?: number
  item_id?: number
  level?: number
  placement?: {
    zone_id?: number
    position_x?: number
    position_y?: number
    direction?: number
  }
  skin?: {
    skin_id?: number
  }
}

const props = defineProps<{
  layoutId: number
  layoutName: string
  placedFurnitures: RawPlacement[]
  covers: any[]
  inventoryFurnitures: any[]
  ownedSkinIds: number[]
  furnitureConfigs: any[]
  furnitureLevelNeeds?: any[]
  schemes?: any[]
  expansion?: { x?: number, y?: number, x_size?: number, y_size?: number } | null
  decorScore?: { total_score?: number, decor_level?: number, next_decor_level_score?: number } | null
  busy?: boolean
  previewResult?: any
  initialSchemeId?: number | null
  activeSchemeTitle?: string
  activeSchemePayload?: { width: number, height: number, items: any[] } | null
  showPublishNudge?: boolean
}>()

const emit = defineEmits<{
  (e: 'preview', payload: { layoutId: number, change: any }): void
  (e: 'save', payload: { layoutId: number, change: any, name: string, allowDiamond?: boolean }): void
  (e: 'upgrade-furniture', item: { instance_id: number, item_id: number, level: number }): void
  (e: 'clear-preview'): void
  (e: 'clear-initial-scheme'): void
  (e: 'clear-doorway'): void
  (e: 'open-schemes'): void
  (e: 'save-as-scheme', payload: { width: number, height: number, items: any[] }): void
  (e: 'publish-to-workshop'): void
  (e: 'dismiss-publish-nudge'): void
}>()

const restaurantStore = useRestaurantStore()

const furnCfgMap = computed(() => new Map<number, any>((props.furnitureConfigs || []).map(f => [Number(f.id), f])))
const ownedSkinSet = computed(() => new Set<number>((props.ownedSkinIds || []).map(Number).filter(Boolean)))
const catalogFurnitureMap = computed(() => restaurantStore.catalog?.furniture)

function specOf(itemId: number) {
  return resolveFurnitureSpec(itemId, furnCfgMap.value, catalogFurnitureMap.value)
}

function itemName(itemId: number): string {
  return restaurantStore.catalog?.furniture.get(itemId)?.name
    || furnCfgMap.value.get(itemId)?.furniture_type
    || `家具 #${itemId}`
}

function itemType(itemId: number): string {
  return furnCfgMap.value.get(itemId)?.furniture_type
    || restaurantStore.catalog?.furniture.get(itemId)?.type
    || '摆件'
}

function itemVisualIcon(item: { itemId: number, skinId?: number }): string {
  if (item.skinId) {
    const icon = restaurantStore.skinIcon(item.skinId, item.itemId)
    if (icon)
      return icon
  }
  return restaurantStore.furnitureIcon(item.itemId)
}

function zoneLabel(zoneId: number): string {
  return ZONE_RULES[Number(zoneId)]?.name || `区域 ${zoneId}`
}

function directionLabel(dir: number): string {
  return DIRECTION_LABELS[Number(dir)] || `朝向 ${dir}`
}

function directionArrow(dir: number): string {
  return DIRECTION_ARROWS[Number(dir)] || ''
}

// ===== 房间网格与等距投影 =====
const grid = computed(() =>
  computeGridMetrics(props.expansion, props.covers || [], props.placedFurnitures || [], furnCfgMap.value, catalogFurnitureMap.value),
)

function diamondPoints(x: number, y: number, inset = 0): string {
  const g = grid.value
  const p = projectIso(g, x, y)
  const tw = g.tw - inset
  const th = g.th - inset / 2
  return `${p.x},${p.y - th} ${p.x + tw},${p.y} ${p.x},${p.y + th} ${p.x - tw},${p.y}`
}

function footprintDiamondPoints(x: number, y: number, w: number, h: number, inset = 0): string {
  const g = grid.value
  const tw = g.tw - inset
  const th = g.th - inset / 2
  const top = projectIso(g, x, y)
  const right = projectIso(g, x + w - 1, y)
  const bottom = projectIso(g, x + w - 1, y + h - 1)
  const left = projectIso(g, x, y + h - 1)
  return `${top.x},${top.y - th} ${right.x + tw},${right.y} ${bottom.x},${bottom.y + th} ${left.x - tw},${left.y}`
}

function wallSpanQuadPoints(zoneId: number, x: number, y: number, w: number, h: number): string {
  const g = grid.value
  if (zoneId === 105) {
    const p1 = projectIso(g, x, MIN_FLOOR_COORD)
    const p2 = projectIso(g, x + w - 1, MIN_FLOOR_COORD)
    const lx = p1.x
    const ly = p1.y - g.th
    const rx = p2.x + g.tw
    const ry = p2.y
    return `${lx},${ly - g.wallH} ${rx},${ry - g.wallH} ${rx},${ry} ${lx},${ly}`
  }
  const p1 = projectIso(g, MIN_FLOOR_COORD, y)
  const p2 = projectIso(g, MIN_FLOOR_COORD, y + h - 1)
  const rx = p1.x
  const ry = p1.y - g.th
  const lx = p2.x - g.tw
  const ly = p2.y
  return `${rx},${ry - g.wallH} ${lx},${ly - g.wallH} ${lx},${ly} ${rx},${ry}`
}

const walls = computed(() => {
  const g = grid.value
  const start = projectIso(g, MIN_FLOOR_COORD, MIN_FLOOR_COORD)
  const sp = { x: start.x, y: start.y - g.th }
  const endRight = projectIso(g, g.cols, MIN_FLOOR_COORD)
  const endLeft = projectIso(g, MIN_FLOOR_COORD, g.rows)
  const frontBottom = projectIso(g, g.cols, g.rows)
  const rightEnd = { x: endRight.x + g.tw, y: endRight.y }
  const leftEnd = { x: endLeft.x - g.tw, y: endLeft.y }
  const bottomEnd = { x: frontBottom.x, y: frontBottom.y + g.th }
  return {
    right: `${sp.x},${sp.y - g.wallH} ${rightEnd.x},${rightEnd.y - g.wallH} ${rightEnd.x},${rightEnd.y} ${sp.x},${sp.y}`,
    left: `${sp.x},${sp.y - g.wallH} ${leftEnd.x},${leftEnd.y - g.wallH} ${leftEnd.x},${leftEnd.y} ${sp.x},${sp.y}`,
    floorOutline: `${sp.x},${sp.y} ${rightEnd.x},${rightEnd.y} ${bottomEnd.x},${bottomEnd.y} ${leftEnd.x},${leftEnd.y}`,
  }
})

const floorCells = computed(() => {
  const g = grid.value
  // 128×128 地板菱形有效区域：x∈[2,124](宽122,中心63), y∈[33,94](高61,中心63.5)
  const fs = (2 * g.tw + 0.8) / 122
  const size = 128 * fs
  const cells: Array<{ x: number, y: number, points: string, imgX: number, imgY: number, imgSize: number }> = []
  for (let y = MIN_FLOOR_COORD; y <= g.rows; y++) {
    for (let x = MIN_FLOOR_COORD; x <= g.cols; x++) {
      const p = projectIso(g, x, y)
      cells.push({
        x,
        y,
        points: diamondPoints(x, y),
        imgX: p.x - 63 * fs,
        imgY: p.y - 63.5 * fs,
        imgSize: size,
      })
    }
  }
  return cells
})

const wallTiles = computed(() => {
  const g = grid.value
  // 128×128 墙纸切片：正面底边 (51,124)→(83,108)（宽32）
  const s = (g.tw + 0.35) / 32
  const size = 128 * s
  const left: Array<{ key: string, x: number, y: number, size: number }> = []
  const right: Array<{ key: string, x: number, y: number, size: number }> = []
  for (let y = MIN_FLOOR_COORD; y <= g.rows; y++) {
    const p = projectIso(g, MIN_FLOOR_COORD, y)
    left.push({ key: `wl-${y}`, x: p.x - 83 * s, y: (p.y - g.th) - 108 * s, size })
  }
  for (let x = MIN_FLOOR_COORD; x <= g.cols; x++) {
    const p = projectIso(g, x, MIN_FLOOR_COORD)
    right.push({ key: `wr-${x}`, x: -(p.x + 83 * s), y: (p.y - g.th) - 108 * s, size })
  }
  return { left, right }
})

const zoneOverlays = computed(() => {
  const g = grid.value
  const labelPt = (x: number, y: number) => projectIso(g, x, y)
  return {
    study: {
      points: footprintDiamondPoints(3, 3, 3, 2),
      label: labelPt(4, 3.6),
    },
    kitchen: {
      points: footprintDiamondPoints(3, 5, 3, Math.max(1, g.rows - 4)),
      label: labelPt(4, Math.min(g.rows, 8)),
    },
    serve: {
      points: footprintDiamondPoints(6, 3, 1, Math.max(1, g.rows - 2)),
      label: labelPt(6, Math.min(g.rows, 6)),
    },
    hall: {
      label: labelPt(Math.min(g.cols, 10), Math.min(g.rows, 9)),
    },
  }
})

// ===== 浏览 / 编辑双态 =====
const isEditing = ref(false)
const exitConfirmOpen = ref(false)
const exitAfterSave = ref(false)
const browseTypeFilter = ref('全部')
const browseKeyword = ref('')

// ===== 本地编辑态 =====
const localItems = ref<RoomItem[]>([])
const pendingFloorCoverSkinId = ref<number>(0)
const pendingWallCoverSkinId = ref<number>(0)
const selectedKey = ref('')
const trayTab = ref<'furniture' | 'skin'>('furniture')
const trayTypeFilter = ref('全部')
const trayKeyword = ref('')
const showZoneGuide = ref(true)
const hideFurnitureForRugs = ref(false)
const selectAllSameTypeSkins = ref(true)
const stageZoom = ref<100 | 125 | 150>(100)
const statusTip = ref('')
let previewDebounceTimer: number | null = null

const pendingInventory = ref<{ itemId: number, instanceId: number, name: string, type: string, skinId: number, direction: number } | null>(null)
const pendingSkin = ref<{ id: number, name: string, furnitureId: number, type: string, score: number, icon: string } | null>(null)
const hoverCell = ref<{ zoneId: number, x: number, y: number, w: number, h: number, valid: boolean } | null>(null)
const ghostPos = ref<RoomPlacementPos | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const dragState = ref<{ key: string, startX: number, startY: number, moved: boolean } | null>(null)
const failedIcons = ref<Record<string, boolean>>({})
let newKeySeq = 0
let lastServerSig = ''

function computeServerSignature() {
  const list = (props.placedFurnitures || []).map(f => [
    Number(f.instance_id || 0),
    Number(f.item_id || 0),
    Number(f.placement?.zone_id || 0),
    Number(f.placement?.position_x || 0),
    Number(f.placement?.position_y || 0),
    Number(f.placement?.direction || 1),
    Number(f.skin?.skin_id || 0),
  ])
  const coverSig = (props.covers || []).map(c => [Number(c?.item_id || 0), Array.isArray(c?.cell_ids) ? c.cell_ids.length : 0])
  return `${props.layoutId}:${props.expansion?.x ?? 0}x${props.expansion?.y ?? 0}:${JSON.stringify(list)}:${JSON.stringify(coverSig)}`
}

function resetFromServer() {
  lastServerSig = computeServerSignature()
  localItems.value = (props.placedFurnitures || []).map((f, idx) => {
    const instanceId = Number(f.instance_id || 0)
    const itemId = Number(f.item_id || 0)
    const spec = specOf(itemId)
    const zoneId = Number(f.placement?.zone_id || defaultZoneForType(spec.typeCode))
    const x = Number(f.placement?.position_x ?? MIN_FLOOR_COORD)
    const y = Number(f.placement?.position_y ?? MIN_FLOOR_COORD)
    const direction = Math.max(1, Math.min(4, Number(f.placement?.direction || spec.defaultDir || 1)))
    const skinId = Number(f.skin?.skin_id || 0)
    return {
      key: instanceId > 0 ? `s-${instanceId}` : `s-idx-${idx}`,
      instanceId,
      itemId,
      level: Number(f.level || 1),
      zoneId,
      x,
      y,
      direction,
      skinId,
      isNew: false,
      removed: false,
      orig: { zoneId, x, y, direction, skinId },
    }
  })
  pendingFloorCoverSkinId.value = 0
  pendingWallCoverSkinId.value = 0
  selectedKey.value = ''
  pendingInventory.value = null
  pendingSkin.value = null
  hoverCell.value = null
  ghostPos.value = null
  statusTip.value = ''
  emit('clear-preview')
}

watch(computeServerSignature, (sig) => {
  if (sig !== lastServerSig) {
    resetFromServer()
    if (exitAfterSave.value) {
      exitAfterSave.value = false
      forceExitEditMode()
    }
  }
}, { immediate: true })

// ===== 浏览态设施属性与原地升级 =====
function isLeveledFurniture(itemId: number): boolean {
  const code = specOf(itemId).typeCode
  return code === 1 || code === 2
}

function itemSkinMeta(item: RoomItem) {
  if (!item.skinId)
    return null
  return restaurantStore.catalog?.skins.get(Number(item.skinId)) || null
}

function itemScoreValue(item: RoomItem): number {
  const sk = itemSkinMeta(item)
  if (sk && Number(sk.score) > 0)
    return Number(sk.score)
  return Number(restaurantStore.catalog?.furniture.get(item.itemId)?.score || 0)
}

function formatUpgradeCostText(raw?: string): string {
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

function nextUpgradeNeedFor(item: RoomItem) {
  const curLv = Number(item.level || 1)
  return (props.furnitureLevelNeeds || []).find(n => Number(n.item_id) === item.itemId && Number(n.level) === curLv + 1) || null
}

function upgradeTooltipFor(item: RoomItem): string {
  const need = nextUpgradeNeedFor(item)
  if (!need)
    return '已达到当前最高等级或暂不支持升级'
  const parts: string[] = []
  if (need.cond)
    parts.push(`条件：${need.cond}`)
  const cost = formatUpgradeCostText(need.items_need)
  if (cost && cost !== '无')
    parts.push(`消耗：${cost}`)
  return parts.length ? parts.join(' · ') : '可立即升级'
}

function showUpgradeButtonFor(item: RoomItem): boolean {
  return isLeveledFurniture(item.itemId) || Boolean(nextUpgradeNeedFor(item))
}

function emitUpgradeItem(item: RoomItem) {
  if (!item.instanceId || !nextUpgradeNeedFor(item))
    return
  emit('upgrade-furniture', {
    instance_id: item.instanceId,
    item_id: item.itemId,
    level: Number(item.level || 1),
  })
}

const browseTypeOrder = new Map<number, number>([[1, 1], [2, 2], [7, 3], [3, 4], [9, 5], [8, 6], [10, 7], [11, 8], [6, 9]])
const browseItems = computed(() => {
  return [...visibleItems.value].sort((a, b) => {
    const oa = browseTypeOrder.get(specOf(a.itemId).typeCode) ?? 99
    const ob = browseTypeOrder.get(specOf(b.itemId).typeCode) ?? 99
    if (oa !== ob)
      return oa - ob
    if (b.level !== a.level)
      return b.level - a.level
    return a.itemId - b.itemId
  })
})

const browseTypes = computed(() => {
  const types = new Set<string>(['全部'])
  for (const it of browseItems.value)
    types.add(itemType(it.itemId))
  return [...types]
})

const filteredBrowseItems = computed(() => {
  const kw = browseKeyword.value.trim().toLowerCase()
  return browseItems.value.filter((it) => {
    const type = itemType(it.itemId)
    if (browseTypeFilter.value !== '全部' && type !== browseTypeFilter.value)
      return false
    if (!kw)
      return true
    return itemName(it.itemId).toLowerCase().includes(kw) || type.toLowerCase().includes(kw)
  })
})

const browseUpgradableCount = computed(() => browseItems.value.filter(it => Boolean(nextUpgradeNeedFor(it))).length)
const browseSkinnedCount = computed(() => browseItems.value.filter(it => Number(it.skinId) > 0).length)

function enterEditMode() {
  isEditing.value = true
  emit('dismiss-publish-nudge')
}

watch(selectedKey, (key) => {
  if (key && props.showPublishNudge)
    emit('dismiss-publish-nudge')
})

function forceExitEditMode() {
  isEditing.value = false
  exitConfirmOpen.value = false
  exitAfterSave.value = false
  pendingInventory.value = null
  pendingSkin.value = null
  ghostPos.value = null
  hoverCell.value = null
  hideFurnitureForRugs.value = false
}

function requestExitEditMode() {
  if (changeSummary.value.total === 0) {
    forceExitEditMode()
    return
  }
  exitConfirmOpen.value = true
}

function discardChangesAndExit() {
  resetFromServer()
  forceExitEditMode()
}

function saveAndExit() {
  if (conflictItems.value.length > 0) {
    exitConfirmOpen.value = false
    statusTip.value = `仍有 ${conflictItems.value.length} 处摆放冲突，请先调整后再保存`
    return
  }
  exitConfirmOpen.value = false
  exitAfterSave.value = true
  triggerSave()
}

// 墙纸/地板表面项与可见家具分层
const wallSurfaceItems = computed(() =>
  localItems.value.filter(i => !i.removed && (i.itemId === WALL_BASE_ID || specOf(i.itemId).typeCode === 5)),
)
const floorSurfaceItems = computed(() =>
  localItems.value.filter(i => !i.removed && (i.itemId === FLOOR_BASE_ID || specOf(i.itemId).typeCode === 4)),
)
const visibleItems = computed(() =>
  localItems.value.filter(i => !i.removed && !isSurfaceTypeCode(specOf(i.itemId).typeCode)),
)
const doorItems = computed(() =>
  visibleItems.value.filter(i => i.itemId === DOOR_BASE_ID || specOf(i.itemId).typeCode === 6),
)

const floorCoverRaw = computed(() =>
  (props.covers || []).find(c => String(c?.item_id || '').startsWith(String(FLOOR_BASE_ID))) || null,
)
const wallCoverRaw = computed(() =>
  (props.covers || []).find(c => String(c?.item_id || '').startsWith(String(WALL_BASE_ID))) || null,
)

const activeWallIcon = computed(() => {
  if (pendingWallCoverSkinId.value)
    return restaurantStore.skinIcon(pendingWallCoverSkinId.value, WALL_BASE_ID)
  const placed = wallSurfaceItems.value[0]
  if (placed) {
    const icon = itemVisualIcon(placed)
    if (icon)
      return icon
  }
  const coverId = Number(wallCoverRaw.value?.item_id || 0)
  if (coverId) {
    const icon = restaurantStore.skinIcon(coverId, WALL_BASE_ID)
    if (icon)
      return icon
  }
  return restaurantStore.furnitureIcon(WALL_BASE_ID) || '/restaurant/skins/180500010001.png'
})

const activeFloorIcon = computed(() => {
  if (pendingFloorCoverSkinId.value)
    return restaurantStore.skinIcon(pendingFloorCoverSkinId.value, FLOOR_BASE_ID)
  const placed = floorSurfaceItems.value[0]
  if (placed) {
    const icon = itemVisualIcon(placed)
    if (icon)
      return icon
  }
  const coverId = Number(floorCoverRaw.value?.item_id || 0)
  if (coverId) {
    const icon = restaurantStore.skinIcon(coverId, FLOOR_BASE_ID)
    if (icon)
      return icon
  }
  return restaurantStore.furnitureIcon(FLOOR_BASE_ID) || '/restaurant/skins/180400010001.png'
})

const doorWelcomeBeams = computed(() => {
  const g = grid.value
  return doorItems.value.map((door) => {
    const fp = footprintForSpec(specOf(door.itemId), door.direction)
    const pLeft = projectIso(g, door.x, MIN_FLOOR_COORD)
    const pRight = projectIso(g, door.x + fp.w - 1, MIN_FLOOR_COORD)
    const t1x = pLeft.x
    const t1y = pLeft.y - g.th
    const t2x = pRight.x + g.tw
    const t2y = pRight.y
    const b1x = t1x - g.tw * 1.45
    const b1y = t1y + g.th * 1.45
    const b2x = t2x - g.tw * 1.45
    const b2y = t2y + g.th * 1.45
    return {
      key: `beam-${door.key}`,
      points: `${t1x},${t1y} ${t2x},${t2y} ${b2x},${b2y} ${b1x},${b1y}`,
    }
  })
})

const chairSeatOverlays = computed(() => {
  const g = grid.value
  const list: Array<{ key: string, cx: number, cy: number, arrow: string, points: string }> = []
  if (hideFurnitureForRugs.value)
    return list
  for (const item of visibleItems.value) {
    const spec = specOf(item.itemId)
    if (item.itemId !== CHAIR_BASE_ID && spec.typeCode !== 1)
      continue
    const { chair } = tableAndChairCells(item)
    const p = projectIso(g, chair.x, chair.y)
    list.push({
      key: `chair-${item.key}`,
      cx: p.x,
      cy: p.y,
      arrow: directionArrow(item.direction),
      points: diamondPoints(chair.x, chair.y, 3),
    })
  }
  return list
})

const selectedItem = computed(() => localItems.value.find(i => i.key === selectedKey.value && !i.removed) || null)

function itemIsValid(item: RoomItem): boolean {
  return isPlacementValid(
    specOf(item.itemId),
    { zoneId: item.zoneId, x: item.x, y: item.y, direction: item.direction },
    visibleItems.value,
    grid.value,
    furnCfgMap.value,
    catalogFurnitureMap.value,
    item.key,
  )
}

const conflictItems = computed(() => visibleItems.value.filter(i => isDirtyItem(i) && !itemIsValid(i)))

const selectedFootprint = computed(() => {
  const item = selectedItem.value
  if (!item || isSurfaceTypeCode(specOf(item.itemId).typeCode))
    return null
  const fp = footprintForSpec(specOf(item.itemId), item.direction)
  const valid = itemIsValid(item)
  return {
    points: WALL_ZONES.has(item.zoneId)
      ? wallSpanQuadPoints(item.zoneId, item.x, item.y, fp.w, fp.h)
      : footprintDiamondPoints(item.x, item.y, fp.w, fp.h),
    valid,
  }
})

const hoverFootprintPoints = computed(() => {
  const h = hoverCell.value
  if (!h)
    return ''
  return WALL_ZONES.has(h.zoneId)
    ? wallSpanQuadPoints(h.zoneId, h.x, h.y, h.w, h.h)
    : footprintDiamondPoints(h.x, h.y, h.w, h.h)
})

function isDirtyItem(item: RoomItem): boolean {
  if (item.isNew)
    return !item.removed
  if (item.removed)
    return true
  if (!item.orig)
    return false
  return item.x !== item.orig.x
    || item.y !== item.orig.y
    || item.direction !== item.orig.direction
    || item.zoneId !== item.orig.zoneId
    || item.skinId !== item.orig.skinId
}

const pendingCoverChanges = computed(() => {
  const out: Array<{ item_id: number, cell_ids: number[] }> = []
  if (pendingFloorCoverSkinId.value > 0 && floorCoverRaw.value?.cell_ids?.length) {
    out.push({
      item_id: pendingFloorCoverSkinId.value,
      cell_ids: floorCoverRaw.value.cell_ids.map(Number).filter(Boolean),
    })
  }
  if (pendingWallCoverSkinId.value > 0 && wallCoverRaw.value?.cell_ids?.length) {
    out.push({
      item_id: pendingWallCoverSkinId.value,
      cell_ids: wallCoverRaw.value.cell_ids.map(Number).filter(Boolean),
    })
  }
  return out
})

const changeSummary = computed(() => {
  let added = 0
  let updated = 0
  let removed = 0
  for (const item of localItems.value) {
    if (item.isNew && !item.removed)
      added++
    else if (!item.isNew && item.removed)
      removed++
    else if (isDirtyItem(item))
      updated++
  }
  const covers = pendingCoverChanges.value.length
  return { added, updated, removed, covers, total: added + updated + removed + covers }
})

function buildChange() {
  return buildLayoutChangePayload(localItems.value, pendingCoverChanges.value)
}

// ===== 精灵样式与翻转 =====
function spriteStyle(item: RoomItem) {
  const m = computeSpriteMetrics(
    specOf(item.itemId),
    { zoneId: item.zoneId, x: item.x, y: item.y, direction: item.direction },
    grid.value,
  )
  return {
    'left': `${m.leftPct}%`,
    'top': `${m.topPct}%`,
    'width': `${m.widthPct}%`,
    '--anchor-y': m.anchorY,
    'zIndex': m.zIndex,
  }
}

function spriteImgStyle(item: RoomItem) {
  return isSpriteFlipped(specOf(item.itemId), item.zoneId, item.direction)
    ? { transform: 'scaleX(-1)' }
    : undefined
}

function ghostStyle(pos: RoomPlacementPos) {
  if (!pendingInventory.value)
    return {}
  const m = computeSpriteMetrics(specOf(pendingInventory.value.itemId), pos, grid.value)
  return {
    'left': `${m.leftPct}%`,
    'top': `${m.topPct}%`,
    'width': `${m.widthPct}%`,
    '--anchor-y': m.anchorY,
  }
}

function ghostImgStyle(pos: RoomPlacementPos) {
  if (!pendingInventory.value)
    return undefined
  return isSpriteFlipped(specOf(pendingInventory.value.itemId), pos.zoneId, pos.direction)
    ? { transform: 'scaleX(-1)' }
    : undefined
}

// ===== 表面换肤（整面墙 / 整片地板） =====
const pendingSkinSurface = computed<'wall' | 'floor' | null>(() => {
  const sk = pendingSkin.value
  if (!sk)
    return null
  const fid = Number(sk.furnitureId || 0)
  if (fid === WALL_BASE_ID || sk.type === '墙纸')
    return 'wall'
  if (fid === FLOOR_BASE_ID || sk.type === '地板')
    return 'floor'
  return null
})

function applySurfaceSkin(surface: 'wall' | 'floor') {
  const sk = pendingSkin.value
  if (!sk || props.busy)
    return
  const targets = surface === 'wall' ? wallSurfaceItems.value : floorSurfaceItems.value
  if (targets.length) {
    for (const t of targets)
      t.skinId = Number(sk.id)
    if (surface === 'wall')
      pendingWallCoverSkinId.value = 0
    else
      pendingFloorCoverSkinId.value = 0
  }
  else {
    const rawCover = surface === 'wall' ? wallCoverRaw.value : floorCoverRaw.value
    if (!rawCover?.cell_ids?.length) {
      statusTip.value = `当前布局缺少可替换的${surface === 'wall' ? '墙纸' : '地板'}区域数据`
      return
    }
    if (surface === 'wall')
      pendingWallCoverSkinId.value = Number(sk.id)
    else
      pendingFloorCoverSkinId.value = Number(sk.id)
  }
  pendingSkin.value = null
  statusTip.value = `已预览整面${surface === 'wall' ? '墙纸' : '地板'}换装「${sk.name}」，点击保存后生效`
  emit('clear-preview')
}

// ===== 仓库与皮肤托盘 =====
const usedNewInstanceIds = computed(() => new Set(
  localItems.value.filter(i => i.isNew && !i.removed && i.instanceId > 0).map(i => i.instanceId),
))

const trayFurnitures = computed(() => {
  const list: Array<{ instanceId: number, itemId: number, name: string, type: string, skinId: number, count: number, fpText: string }> = []
  const byId = new Map<number, typeof list[number]>()
  // 包含仓库里未摆的 + 当前草稿中已收纳的原有家具
  const pool: Array<{ instanceId: number, itemId: number, skinId: number }> = []
  for (const inv of props.inventoryFurnitures || []) {
    const instanceId = Number(inv.instance_id || 0)
    if (instanceId > 0 && usedNewInstanceIds.value.has(instanceId))
      continue
    const itemId = Number(inv.item_id || inv.id || 0)
    if (!itemId)
      continue
    pool.push({ instanceId, itemId, skinId: Number(inv.skin?.skin_id || 0) })
  }
  for (const removed of localItems.value) {
    if (!removed.isNew && removed.removed) {
      pool.push({ instanceId: removed.instanceId, itemId: removed.itemId, skinId: removed.skinId })
    }
  }

  for (const entry of pool) {
    const spec = specOf(entry.itemId)
    if (isSurfaceTypeCode(spec.typeCode))
      continue
    const prev = byId.get(entry.itemId)
    if (prev) {
      prev.count += 1
    }
    else {
      const fp = footprintForSpec(spec, spec.defaultDir)
      const row = {
        instanceId: entry.instanceId,
        itemId: entry.itemId,
        name: itemName(entry.itemId),
        type: itemType(entry.itemId),
        skinId: entry.skinId,
        count: 1,
        fpText: `${fp.w}×${fp.h}格`,
      }
      byId.set(entry.itemId, row)
      list.push(row)
    }
  }
  return list
})

const pathingReport = computed(() =>
  validateRoomPathing(visibleItems.value, grid.value, furnCfgMap.value, catalogFurnitureMap.value),
)

const unreachableByKey = computed(() => {
  const map = new Map<string, string>()
  for (const t of pathingReport.value.unreachableTables) {
    map.set(t.key, t.reason === 'both' ? '客人与服务员均不可达' : t.reason === 'guest' ? '客人无法入座' : '服务员无法送菜')
  }
  return map
})

const doorwayMarkers = computed(() => {
  const g = grid.value
  const doorP = projectIso(g, 8, 3)
  const pickupP = projectIso(g, 7, 4)
  return {
    door: { points: diamondPoints(8, 3, 2), cx: doorP.x, cy: doorP.y, blocked: pathingReport.value.doorBlocked },
    pickup: { points: diamondPoints(7, 4, 2), cx: pickupP.x, cy: pickupP.y, blocked: pathingReport.value.pickupBlocked },
  }
})

const localScoreDelta = computed(() => {
  let delta = 0
  for (const item of localItems.value) {
    const furnScore = Number(furnCfgMap.value.get(item.itemId)?.score || 0)
    const curSkinScore = item.skinId ? Number(restaurantStore.catalog?.skins.get(item.skinId)?.score || 0) : 0
    if (item.isNew && !item.removed) {
      delta += furnScore + curSkinScore
    }
    else if (!item.isNew && item.removed) {
      const origSkinScore = item.orig?.skinId ? Number(restaurantStore.catalog?.skins.get(item.orig.skinId)?.score || 0) : 0
      delta -= furnScore + origSkinScore
    }
    else if (item.orig && item.skinId !== item.orig.skinId) {
      const origSkinScore = item.orig.skinId ? Number(restaurantStore.catalog?.skins.get(item.orig.skinId)?.score || 0) : 0
      delta += curSkinScore - origSkinScore
    }
  }
  return delta
})

const hudTotalBefore = computed(() => Number(scorePreview.value?.before_total ?? props.decorScore?.total_score ?? 0))
const hudTotalAfter = computed(() => scorePreview.value ? Number(scorePreview.value.after_total || 0) : hudTotalBefore.value + localScoreDelta.value)
const hudDelta = computed(() => hudTotalAfter.value - hudTotalBefore.value)
const hudDecorLevel = computed(() => Number(props.decorScore?.decor_level || 0))

const unboughtCoinSkinsStats = computed(() => {
  const cat = restaurantStore.catalog
  if (!cat)
    return { count: 0, totalScore: 0, totalCoins: 0 }
  let count = 0
  let totalScore = 0
  let totalCoins = 0
  for (const sk of cat.skins.values()) {
    const sid = Number((sk as any).id || 0)
    if (!sid || ownedSkinSet.value.has(sid))
      continue
    const rawCost = String((sk as any).buy_costs || (sk as any).costs || '')
    if (!rawCost)
      continue
    // 严格只统计纯美食金币（1034）皮肤，排除钻石（1004）
    if (/1004:/.test(rawCost))
      continue
    const match = rawCost.match(/1034:(\d+)/)
    if (!match)
      continue
    const coin = Number(match[1] || 0)
    if (coin <= 0)
      continue
    count++
    totalCoins += coin
    totalScore += Number((sk as any).score || 0)
  }
  return { count, totalScore, totalCoins }
})

const trayOwnedSkins = computed(() => {
  const cat = restaurantStore.catalog
  if (!cat)
    return []
  const out: Array<{ id: number, name: string, furnitureId: number, type: string, score: number, icon: string }> = []
  for (const skinId of ownedSkinSet.value) {
    const meta = cat.skins.get(skinId)
    if (meta)
      out.push(meta)
  }
  return out.sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
})

const trayTypes = computed(() => {
  const set = new Set<string>(['全部'])
  const source = trayTab.value === 'furniture' ? trayFurnitures.value : trayOwnedSkins.value
  for (const row of source)
    set.add(row.type || '摆件')
  return [...set]
})

const filteredTrayFurnitures = computed(() => {
  const kw = trayKeyword.value.trim().toLowerCase()
  return trayFurnitures.value.filter((i) => {
    if (trayTypeFilter.value !== '全部' && i.type !== trayTypeFilter.value)
      return false
    if (kw && !i.name.toLowerCase().includes(kw) && !i.type.toLowerCase().includes(kw))
      return false
    return true
  })
})

const filteredTraySkins = computed(() => {
  const kw = trayKeyword.value.trim().toLowerCase()
  return trayOwnedSkins.value.filter((i) => {
    if (trayTypeFilter.value !== '全部' && i.type !== trayTypeFilter.value)
      return false
    if (kw && !i.name.toLowerCase().includes(kw) && !i.type.toLowerCase().includes(kw))
      return false
    return true
  })
})

const selectedItemOwnedSkins = computed(() => {
  const sel = selectedItem.value
  if (!sel)
    return []
  return restaurantStore.skinsForFurniture(sel.itemId).filter(s => ownedSkinSet.value.has(Number(s.id)))
})

const skinTargets = computed(() => {
  const sk = pendingSkin.value
  if (!sk)
    return []
  return visibleItems.value.filter(i => i.itemId === Number(sk.furnitureId))
})

function choosePendingFurniture(row: { instanceId: number, itemId: number, name: string, type: string, skinId: number }) {
  pendingSkin.value = null
  if (pendingInventory.value?.itemId === row.itemId) {
    pendingInventory.value = null
    ghostPos.value = null
    hoverCell.value = null
    return
  }
  const spec = specOf(row.itemId)
  const zone = defaultZoneForType(spec.typeCode)
  const dir = isWallTypeCode(spec.typeCode) ? wallDirectionForSpec(spec, zone) : spec.defaultDir
  selectedKey.value = ''
  pendingInventory.value = { ...row, direction: dir }
  statusTip.value = ''
}

function rotatePendingInventory() {
  const pending = pendingInventory.value
  if (!pending)
    return
  const spec = specOf(pending.itemId)
  const dirs = allowedDirectionsForSpec(spec)
  if (dirs.length <= 1) {
    statusTip.value = '该装饰朝向固定，无法旋转'
    return
  }
  if (spec.mask === 9)
    statusTip.value = '该装饰仅支持 2 个朝向'
  const idx = dirs.indexOf(pending.direction)
  pending.direction = dirs[(idx + 1) % dirs.length] ?? dirs[0] ?? 1
  if (ghostPos.value) {
    const nextPos = { ...ghostPos.value, direction: pending.direction }
    const fp = footprintForSpec(spec, nextPos.direction)
    ghostPos.value = nextPos
    hoverCell.value = {
      zoneId: nextPos.zoneId,
      x: nextPos.x,
      y: nextPos.y,
      w: fp.w,
      h: fp.h,
      valid: isPlacementValid(spec, nextPos, visibleItems.value, grid.value, furnCfgMap.value, catalogFurnitureMap.value),
    }
  }
}

function choosePendingSkin(skin: { id: number, name: string, furnitureId: number, type: string, score: number, icon: string }) {
  pendingInventory.value = null
  ghostPos.value = null
  hoverCell.value = null
  if (pendingSkin.value?.id === skin.id) {
    pendingSkin.value = null
    return
  }
  pendingSkin.value = skin
  statusTip.value = ''
}

function applySkinToItem(item: RoomItem, skinId: number) {
  item.skinId = skinId
  emit('clear-preview')
}

function applyPendingSkinToAll() {
  const skin = pendingSkin.value
  if (!skin)
    return
  if (pendingSkinSurface.value) {
    applySurfaceSkin(pendingSkinSurface.value)
    return
  }
  let count = 0
  for (const item of visibleItems.value) {
    if (item.itemId === Number(skin.furnitureId)) {
      item.skinId = Number(skin.id)
      count++
    }
  }
  if (count > 0) {
    statusTip.value = `已为 ${count} 件「${skin.type}」换上「${skin.name}」`
    emit('clear-preview')
    pendingSkin.value = null
  }
}

// ===== 指针拖拽与落子 =====
function pointerToIso(event: PointerEvent | MouseEvent): { fx: number, fy: number } | null {
  const el = stageRef.value
  if (!el)
    return null
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height)
    return null
  const sx = ((event.clientX - rect.left) / rect.width) * STAGE_W
  const sy = ((event.clientY - rect.top) / rect.height) * STAGE_H
  return unprojectIso(grid.value, sx, sy)
}

function onStagePointerMove(event: PointerEvent) {
  if (dragState.value)
    return
  const pending = pendingInventory.value
  if (!pending || pendingSkin.value) {
    hoverCell.value = null
    ghostPos.value = null
    return
  }
  const iso = pointerToIso(event)
  if (!iso)
    return
  const spec = specOf(pending.itemId)
  const cell = resolvePointerCell(iso.fx, iso.fy, spec, { direction: pending.direction }, grid.value)
  const fp = footprintForSpec(spec, cell.direction)
  ghostPos.value = cell
  hoverCell.value = {
    zoneId: cell.zoneId,
    x: cell.x,
    y: cell.y,
    w: fp.w,
    h: fp.h,
    valid: isPlacementValid(spec, cell, visibleItems.value, grid.value, furnCfgMap.value, catalogFurnitureMap.value),
  }
}

function onStagePointerLeave() {
  if (!dragState.value) {
    hoverCell.value = null
    ghostPos.value = null
  }
}

function onStageClick(event: MouseEvent) {
  if (pendingSkin.value)
    return
  const pending = pendingInventory.value
  if (!pending || props.busy) {
    selectedKey.value = ''
    return
  }
  const iso = pointerToIso(event)
  if (!iso)
    return
  const spec = specOf(pending.itemId)
  const cell = resolvePointerCell(iso.fx, iso.fy, spec, { direction: pending.direction }, grid.value)
  // 严格执行官方重叠矩阵与边界校验，拒绝非法重叠放置
  if (!isPlacementValid(spec, cell, visibleItems.value, grid.value, furnCfgMap.value, catalogFurnitureMap.value)) {
    statusTip.value = `无法放置「${pending.name}」：该位置 (${cell.x}, ${cell.y}) 越界或与现有家具发生非法重叠`
    return
  }
  // 若之前有从房间收起但未保存的同款原家具，优先原地恢复复用其 instanceId
  const revived = localItems.value.find(i => !i.isNew && i.removed && i.itemId === pending.itemId)
  if (revived) {
    revived.removed = false
    revived.zoneId = cell.zoneId
    revived.x = cell.x
    revived.y = cell.y
    revived.direction = cell.direction
    selectedKey.value = revived.key
    emit('clear-preview')
  }
  else {
    const unused = (props.inventoryFurnitures || []).find((inv) => {
      const iid = Number(inv.instance_id || 0)
      return Number(inv.item_id || inv.id || 0) === pending.itemId && (!iid || !usedNewInstanceIds.value.has(iid))
    })
    const instId = Number(unused?.instance_id || 0)
    const key = `new-${++newKeySeq}`
    localItems.value.push({
      key,
      instanceId: instId,
      itemId: pending.itemId,
      level: Number(unused?.level || 1),
      zoneId: cell.zoneId,
      x: cell.x,
      y: cell.y,
      direction: cell.direction,
      skinId: Number(unused?.skin?.skin_id || pending.skinId || 0),
      isNew: true,
      removed: false,
      orig: null,
    })
    selectedKey.value = key
    emit('clear-preview')
  }
  const left = trayFurnitures.value.find(r => r.itemId === pending.itemId)
  if (!left) {
    pendingInventory.value = null
    ghostPos.value = null
    hoverCell.value = null
  }
}

function onItemPointerDown(event: PointerEvent, item: RoomItem) {
  if (props.busy)
    return
  if (event.button !== undefined && event.button !== 0)
    return
  event.stopPropagation()
  if (!isEditing.value) {
    selectedKey.value = item.key
    return
  }
  if (pendingSkin.value) {
    event.preventDefault()
    if (item.itemId === Number(pendingSkin.value.furnitureId)) {
      if (selectAllSameTypeSkins.value)
        applyPendingSkinToAll()
      else
        applySkinToItem(item, Number(pendingSkin.value.id))
      selectedKey.value = item.key
    }
    return
  }
  event.preventDefault()
  selectedKey.value = item.key
  pendingInventory.value = null
  ghostPos.value = null
  const spec = specOf(item.itemId)
  if (!spec.canDrag)
    return
  const fp = footprintForSpec(spec, item.direction)
  dragState.value = { key: item.key, startX: event.clientX, startY: event.clientY, moved: false }
  hoverCell.value = {
    zoneId: item.zoneId,
    x: item.x,
    y: item.y,
    w: fp.w,
    h: fp.h,
    valid: itemIsValid(item),
  }
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerUp)
}

function onWindowPointerMove(event: PointerEvent) {
  const drag = dragState.value
  if (!drag)
    return
  if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4)
    return
  drag.moved = true
  const item = localItems.value.find(i => i.key === drag.key)
  if (!item)
    return
  const iso = pointerToIso(event)
  if (!iso)
    return
  const spec = specOf(item.itemId)
  const cell = resolvePointerCell(iso.fx, iso.fy, spec, {
    zoneId: item.zoneId,
    x: item.x,
    y: item.y,
    direction: item.direction,
  }, grid.value)
  if (item.zoneId !== cell.zoneId || item.x !== cell.x || item.y !== cell.y || item.direction !== cell.direction) {
    item.zoneId = cell.zoneId
    item.x = cell.x
    item.y = cell.y
    item.direction = cell.direction
    emit('clear-preview')
  }
  const fp = footprintForSpec(spec, item.direction)
  hoverCell.value = {
    zoneId: item.zoneId,
    x: item.x,
    y: item.y,
    w: fp.w,
    h: fp.h,
    valid: itemIsValid(item),
  }
}

function onWindowPointerUp() {
  dragState.value = null
  hoverCell.value = null
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
}

// ===== 选中项微调、旋转、收纳、预设套用 =====
function canRotate(item: RoomItem | null): boolean {
  if (!item)
    return false
  return allowedDirectionsForSpec(specOf(item.itemId)).length > 1
}

function canDrag(item: RoomItem | null): boolean {
  if (!item)
    return false
  return specOf(item.itemId).canDrag
}

function nudgeSelected(dx: number, dy: number) {
  const item = selectedItem.value
  if (!item || !canDrag(item))
    return
  const spec = specOf(item.itemId)
  const fp = footprintForSpec(spec, item.direction)
  const zb = zoneBounds(item.zoneId, grid.value)
  const nx = clamp(item.x + dx, zb.minX, Math.max(zb.minX, zb.maxX - fp.w + 1))
  const ny = clamp(item.y + dy, zb.minY, Math.max(zb.minY, zb.maxY - fp.h + 1))
  if (nx !== item.x || ny !== item.y) {
    item.x = nx
    item.y = ny
    emit('clear-preview')
  }
}

function rotateSelected() {
  const item = selectedItem.value
  if (!item || !canRotate(item))
    return
  const spec = specOf(item.itemId)
  if (spec.mask === 9)
    statusTip.value = '该装饰仅支持 2 个朝向'
  const next = rotateItemPosition(
    spec,
    { zoneId: item.zoneId, x: item.x, y: item.y, direction: item.direction },
    grid.value,
  )
  item.zoneId = next.zoneId
  item.x = next.x
  item.y = next.y
  item.direction = next.direction
  emit('clear-preview')
}

function removeSelected() {
  const item = selectedItem.value
  if (!item || !canDrag(item))
    return
  if (item.isNew)
    localItems.value = localItems.value.filter(i => i.key !== item.key)
  else
    item.removed = true
  selectedKey.value = ''
  emit('clear-preview')
}

function revertSelected() {
  const item = selectedItem.value
  if (!item || !item.orig)
    return
  item.zoneId = item.orig.zoneId
  item.x = item.orig.x
  item.y = item.orig.y
  item.direction = item.orig.direction
  item.skinId = item.orig.skinId
  emit('clear-preview')
}

function recycleAllMovable() {
  if (props.busy)
    return
  const targets = visibleItems.value.filter(i => canDrag(i))
  if (!targets.length)
    return
  if (typeof window !== 'undefined' && !window.confirm(`确定将店内 ${targets.length} 件可移动家具收回仓库吗？固定设施、墙纸与地板会保留，点击「保存布局」后生效。`))
    return
  for (const item of targets) {
    if (item.isNew)
      localItems.value = localItems.value.filter(x => x.key !== item.key)
    else
      item.removed = true
  }
  selectedKey.value = ''
  pendingInventory.value = null
  statusTip.value = `已暂存收纳 ${targets.length} 件家具，点击「保存布局」生效或点「撤销全部」恢复`
  emit('clear-preview')
}

function applyPresetScheme(scheme: any) {
  if (!scheme?.layout || props.busy)
    return
  const { movedCount, updates } = planPresetSchemeMove(
    String(scheme.layout),
    localItems.value,
    grid.value,
    furnCfgMap.value,
    catalogFurnitureMap.value,
  )
  if (!movedCount) {
    statusTip.value = `当前已摆放家具中没有可套用「${scheme.name || '预设方案'}」的同类家具`
    return
  }
  for (const item of localItems.value) {
    const next = updates.get(item.key)
    if (!next)
      continue
    item.zoneId = next.zoneId
    item.x = next.x
    item.y = next.y
    item.direction = next.direction
  }
  selectedKey.value = ''
  statusTip.value = `已按「${scheme.name || '预设方案'}」重排 ${movedCount} 件家具（含朝向），请先点击「预览评分」核对后再保存`
  emit('clear-preview')
}

watch(() => props.initialSchemeId, (schemeId) => {
  if (!schemeId || !props.schemes?.length)
    return
  const found = props.schemes.find(s => Number(s.id) === Number(schemeId))
  if (found) {
    enterEditMode()
    applyPresetScheme(found)
    emit('clear-initial-scheme')
  }
}, { immediate: true })

// 键盘快捷键：浏览态仅 Esc 清选中；编辑态支持分层取消、方向键微调、R 旋转、Delete 收纳
function onKeyDown(event: KeyboardEvent) {
  const tag = (event.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')
    return
  if (event.key === 'Escape') {
    if (isEditing.value && (pendingInventory.value || pendingSkin.value)) {
      pendingInventory.value = null
      pendingSkin.value = null
      ghostPos.value = null
      hoverCell.value = null
      return
    }
    selectedKey.value = ''
    return
  }
  if (!isEditing.value)
    return
  if (event.key === 'r' || event.key === 'R') {
    if (pendingInventory.value) {
      event.preventDefault()
      rotatePendingInventory()
    }
    else if (selectedItem.value && canRotate(selectedItem.value)) {
      event.preventDefault()
      rotateSelected()
    }
    return
  }
  if (!selectedItem.value)
    return
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    nudgeSelected(-1, 0)
  }
  else if (event.key === 'ArrowRight') {
    event.preventDefault()
    nudgeSelected(1, 0)
  }
  else if (event.key === 'ArrowUp') {
    event.preventDefault()
    nudgeSelected(0, -1)
  }
  else if (event.key === 'ArrowDown') {
    event.preventDefault()
    nudgeSelected(0, 1)
  }
  else if (event.key === 'Delete' || event.key === 'Backspace') {
    if (canDrag(selectedItem.value)) {
      event.preventDefault()
      removeSelected()
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (previewDebounceTimer !== null)
    window.clearTimeout(previewDebounceTimer)
  onWindowPointerUp()
})

// 草稿变更后 500ms 自动防抖调用官方 PreviewSaveLayout 同步真实评分与消耗
watch(() => changeSummary.value.total, (total) => {
  if (previewDebounceTimer !== null)
    window.clearTimeout(previewDebounceTimer)
  if (total <= 0 || props.busy || conflictItems.value.length > 0)
    return
  previewDebounceTimer = window.setTimeout(() => {
    emit('preview', { layoutId: props.layoutId || 1, change: buildChange() })
  }, 500)
})

// ===== 预览与保存 =====
const scorePreview = computed(() => props.previewResult?.score_preview || null)
const previewCosts = computed<Array<{ id: number, count: number }>>(() =>
  Array.isArray(props.previewResult?.costs)
    ? props.previewResult.costs.map((c: any) => ({ id: Number(c?.id || 0), count: Math.abs(Number(c?.count || 0)) })).filter((c: any) => c.id > 0 && c.count > 0)
    : [],
)

function formatCostLabel(c: { id: number, count: number }) {
  const name = c.id === 1034 ? '美食金币' : c.id === 1036 ? '厨神券' : c.id === 1004 ? '钻石' : c.id === 1035 ? '时钟' : `道具 #${c.id}`
  return `${name} ×${c.count.toLocaleString('zh-CN')}`
}

function triggerPreview() {
  if (!changeSummary.value.total)
    return
  emit('preview', { layoutId: props.layoutId || 1, change: buildChange() })
}

function triggerSave() {
  if (!changeSummary.value.total) {
    exitAfterSave.value = false
    return
  }
  const diamondCost = previewCosts.value.filter(c => c.id === 1004).reduce((s, c) => s + c.count, 0)
  let allowDiamond = false
  if (diamondCost > 0) {
    if (typeof window !== 'undefined' && !window.confirm(`本次保存布局将消耗钻石 ×${diamondCost}，确认继续保存吗？`)) {
      exitAfterSave.value = false
      return
    }
    allowDiamond = true
  }
  emit('save', {
    layoutId: props.layoutId || 1,
    change: buildChange(),
    name: props.layoutName || '',
    allowDiamond,
  })
}

function emitSaveAsScheme() {
  const items = visibleItems.value.map(i => ({
    itemId: i.itemId,
    zoneId: i.zoneId,
    x: i.x,
    y: i.y,
    direction: i.direction,
    ...(i.skinId ? { skinId: i.skinId } : {}),
  }))
  emit('save-as-scheme', {
    width: grid.value.roomCols,
    height: grid.value.roomRows,
    items,
  })
}

function allowedZonesHint(itemId: number): string {
  return allowedZonesForType(specOf(itemId).typeCode).map(z => ZONE_RULES[z]?.name || `${z}`).join(' / ')
}
</script>

<template>
  <section class="farm-card room-shell">
    <header class="room-head">
      <div class="room-head__info">
        <h3 class="room-title">
          可视化房间布置
        </h3>
        <p class="room-muted">
          {{ grid.roomCols }} × {{ grid.roomRows }} · {{ visibleItems.length }} 件
        </p>
      </div>
      <div class="room-head__actions">
        <template v-if="isEditing">
          <span v-if="changeSummary.total > 0" class="room-dirty-pill">
            待保存：
            <template v-if="changeSummary.added">新增 {{ changeSummary.added }}</template>
            <template v-if="changeSummary.updated">{{ changeSummary.added ? ' · ' : '' }}调整 {{ changeSummary.updated }}</template>
            <template v-if="changeSummary.removed">{{ (changeSummary.added || changeSummary.updated) ? ' · ' : '' }}收纳 {{ changeSummary.removed }}</template>
            <template v-if="changeSummary.covers">{{ (changeSummary.added || changeSummary.updated || changeSummary.removed) ? ' · ' : '' }}墙地换肤 {{ changeSummary.covers }}</template>
          </span>
          <BaseButton v-if="changeSummary.total > 0" variant="secondary" size="sm" :disabled="busy" @click="resetFromServer">
            撤销全部
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :disabled="busy || !visibleItems.length" @click="recycleAllMovable">
            一键回收
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :disabled="busy || !visibleItems.length" @click="emitSaveAsScheme">
            另存为方案
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :disabled="busy || !changeSummary.total" @click="triggerPreview">
            预览评分
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="busy" :disabled="!changeSummary.total" @click="triggerSave">
            保存布局
          </BaseButton>
        </template>
        <template v-else>
          <BaseButton variant="secondary" size="sm" :disabled="busy || !visibleItems.length" @click="emitSaveAsScheme">
            另存为方案
          </BaseButton>
        </template>
      </div>
    </header>

    <!-- 真实游戏同款常驻顶部 HUD：档次 / 总分 / 实时 ±Δ / 预计消耗 / 动线健康 -->
    <div class="room-hud-strip">
      <div class="room-hud-metric">
        <span class="room-hud-label">装修档次</span>
        <strong>{{ hudDecorLevel > 0 ? `${hudDecorLevel} 档` : '—' }}</strong>
      </div>
      <div class="room-hud-metric">
        <span class="room-hud-label">装修总分</span>
        <strong class="tabular-nums">{{ hudTotalAfter.toLocaleString('zh-CN') }}</strong>
        <span
          v-if="hudDelta !== 0"
          class="room-hud-delta tabular-nums"
          :class="hudDelta > 0 ? 'is-up' : 'is-down'"
        >
          {{ hudDelta > 0 ? `+${hudDelta}` : hudDelta }}
        </span>
      </div>
      <div class="room-hud-metric">
        <span class="room-hud-label">预计消耗</span>
        <strong class="tabular-nums">
          {{ previewCosts.length ? previewCosts.map(formatCostLabel).join('、') : '免费' }}
        </strong>
      </div>
      <div class="room-hud-metric">
        <span class="room-hud-label">动线体检</span>
        <strong v-if="pathingReport.ok" class="text-[var(--ui-primary)]">畅通 · 均 {{ pathingReport.avgWaiterSteps }} 步</strong>
        <button
          v-else
          type="button"
          class="room-hud-bad-btn"
          @click="emit('clear-doorway')"
        >
          {{ pathingReport.doorBlocked ? '堵门' : pathingReport.pickupBlocked ? '堵取餐' : `${pathingReport.unreachableTables.length} 桌不可达` }} · 一键移开
        </button>
      </div>
    </div>

    <!-- 快捷工具行：当前方案入口 + 铺地毯隐藏家具 + 视图控制 -->
    <div class="room-subbar">
      <div class="room-presets">
        <span class="room-muted shrink-0">当前方案：</span>
        <strong class="text-xs text-[var(--ui-ink)]">{{ props.activeSchemeTitle || '默认方案' }}</strong>
        <button type="button" class="room-chip-btn" @click="emit('open-schemes')">
          切换方案
        </button>
      </div>
      <div class="room-view-controls">
        <label v-if="isEditing" class="room-toggle-inline" title="隐藏桌椅与摆件，直接点击地板铺设地毯">
          <input v-model="hideFurnitureForRugs" type="checkbox">
          <span>隐藏家具（铺地毯）</span>
        </label>
        <label class="room-toggle-inline">
          <input v-model="showZoneGuide" type="checkbox">
          <span>分区标线</span>
        </label>
        <div v-liquid-pill="'999px'" class="room-zoom-group" role="group" aria-label="缩放比例">
          <button
            v-for="z in ([100, 125, 150] as const)"
            :key="z"
            type="button"
            class="room-zoom-btn"
            :class="{ 'is-active': stageZoom === z }"
            @click="stageZoom = z"
          >
            {{ z }}%
          </button>
        </div>
      </div>
    </div>

    <div class="room-workspace">
      <div class="room-stage-col">
        <div class="room-stage-wrap">
          <button
            type="button"
            class="room-edit-toggle"
            :class="{ 'is-editing': isEditing }"
            :disabled="busy"
            @click="isEditing ? requestExitEditMode() : enterEditMode()"
          >
            <span :class="isEditing ? 'i-carbon-close' : 'i-carbon-edit'" />
            <span>{{ isEditing ? '退出编辑' : '编辑布局' }}</span>
            <span v-if="isEditing && changeSummary.total > 0" class="room-edit-toggle__dot" aria-label="有未保存改动" />
          </button>
          <div class="room-stage-scroll custom-scrollbar" :class="{ 'is-zoomed': stageZoom > 100 }">
            <div
              ref="stageRef"
              class="room-stage"
              :class="{
                'is-editing': isEditing,
                'is-placing': isEditing && !!pendingInventory,
                'is-dragging': isEditing && !!dragState,
                'is-skinning': isEditing && !!pendingSkin,
              }"
              :style="stageZoom === 100 ? undefined : { width: `${stageZoom}%`, height: 'auto', maxHeight: 'none' }"
              @pointermove="onStagePointerMove"
              @pointerleave="onStagePointerLeave"
              @click="onStageClick"
            >
            <svg :viewBox="`0 0 ${STAGE_W} ${STAGE_H}`" class="room-svg" preserveAspectRatio="xMidYMid meet">
              <defs>
                <linearGradient id="rst-wall-left" x1="0" y1="0" x2="0.2" y2="1">
                  <stop offset="0%" stop-color="#c9d5b8" />
                  <stop offset="100%" stop-color="#9cb18d" />
                </linearGradient>
                <linearGradient id="rst-wall-right" x1="0" y1="0" x2="0.2" y2="1">
                  <stop offset="0%" stop-color="#b4c4a2" />
                  <stop offset="100%" stop-color="#8aa27b" />
                </linearGradient>
                <linearGradient id="rst-floor-base" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#f9edd3" />
                  <stop offset="100%" stop-color="#edd9b1" />
                </linearGradient>
                <linearGradient id="rst-door-beam" x1="1" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#fff4c4" stop-opacity="0.56" />
                  <stop offset="100%" stop-color="#fff4c4" stop-opacity="0" />
                </linearGradient>
              </defs>

              <!-- 墙面与地面底板 -->
              <polygon :points="walls.left" fill="url(#rst-wall-left)" stroke="rgba(96, 118, 86, 0.55)" stroke-width="1.6" />
              <polygon :points="walls.right" fill="url(#rst-wall-right)" stroke="rgba(96, 118, 86, 0.55)" stroke-width="1.6" />
              <polygon :points="walls.floorOutline" fill="url(#rst-floor-base)" />

              <!-- 128×128 官方墙纸等距平铺 -->
              <g class="room-wall-tiles">
                <image
                  v-for="tile in wallTiles.left"
                  :key="tile.key"
                  :href="activeWallIcon"
                  :x="tile.x"
                  :y="tile.y"
                  :width="tile.size"
                  :height="tile.size"
                  preserveAspectRatio="none"
                />
                <image
                  v-for="tile in wallTiles.right"
                  :key="tile.key"
                  :href="activeWallIcon"
                  :x="tile.x"
                  :y="tile.y"
                  :width="tile.size"
                  :height="tile.size"
                  transform="scale(-1, 1)"
                  preserveAspectRatio="none"
                />
                <polygon :points="walls.right" fill="rgba(48, 34, 20, 0.08)" pointer-events="none" />
              </g>

              <!-- 128×128 官方地板等距平铺 -->
              <g class="room-floor-tiles">
                <image
                  v-for="cell in floorCells"
                  :key="`ft-${cell.x}:${cell.y}`"
                  :href="activeFloorIcon"
                  :x="cell.imgX"
                  :y="cell.imgY"
                  :width="cell.imgSize"
                  :height="cell.imgSize"
                  preserveAspectRatio="none"
                />
                <polygon
                  v-for="cell in floorCells"
                  :key="`fg-${cell.x}:${cell.y}`"
                  :points="cell.points"
                  fill="none"
                  stroke="rgba(128, 92, 56, 0.13)"
                  stroke-width="0.8"
                />

                <!-- 功能分区参考线与标签 -->
                <template v-if="showZoneGuide">
                  <polygon :points="zoneOverlays.study.points" fill="rgba(79, 134, 214, 0.08)" stroke="rgba(79, 134, 214, 0.3)" stroke-width="1.1" stroke-dasharray="4 3" />
                  <polygon :points="zoneOverlays.kitchen.points" fill="rgba(224, 146, 56, 0.07)" stroke="rgba(205, 128, 42, 0.28)" stroke-width="1.1" stroke-dasharray="4 3" />
                  <polygon :points="zoneOverlays.serve.points" fill="rgba(122, 92, 62, 0.09)" stroke="rgba(122, 92, 62, 0.28)" stroke-width="1" />
                  <text :x="zoneOverlays.study.label.x" :y="zoneOverlays.study.label.y" class="room-zone-label">学艺区</text>
                  <text :x="zoneOverlays.kitchen.label.x" :y="zoneOverlays.kitchen.label.y" class="room-zone-label">厨房</text>
                  <text :x="zoneOverlays.hall.label.x" :y="zoneOverlays.hall.label.y" class="room-zone-label">大厅</text>
                </template>

                <!-- 大门入口与出餐取餐禁区标记 -->
                <g pointer-events="none">
                  <polygon
                    :points="doorwayMarkers.door.points"
                    :fill="doorwayMarkers.door.blocked ? 'rgba(216,74,58,0.42)' : 'rgba(245,158,11,0.28)'"
                    :stroke="doorwayMarkers.door.blocked ? '#d84a3a' : '#d97706'"
                    stroke-width="1.4"
                  />
                  <text :x="doorwayMarkers.door.cx" :y="doorwayMarkers.door.cy + 3" text-anchor="middle" font-size="8" font-weight="700" fill="#92400e">门</text>
                  <polygon
                    :points="doorwayMarkers.pickup.points"
                    :fill="doorwayMarkers.pickup.blocked ? 'rgba(216,74,58,0.42)' : 'rgba(16,185,129,0.26)'"
                    :stroke="doorwayMarkers.pickup.blocked ? '#d84a3a' : '#059669'"
                    stroke-width="1.4"
                  />
                  <text :x="doorwayMarkers.pickup.cx" :y="doorwayMarkers.pickup.cy + 3" text-anchor="middle" font-size="7.5" font-weight="700" fill="#065f46">取餐</text>
                </g>

                <!-- 大门迎宾光束 -->
                <polygon
                  v-for="beam in doorWelcomeBeams"
                  :key="beam.key"
                  :points="beam.points"
                  fill="url(#rst-door-beam)"
                  pointer-events="none"
                />
              </g>

              <!-- 桌椅前侧椅朝向标（dir=1 ↗ / dir=4 ↖） -->
              <g v-if="chairSeatOverlays.length" pointer-events="none">
                <g v-for="ov in chairSeatOverlays" :key="ov.key">
                  <polygon :points="ov.points" fill="rgba(255, 214, 138, 0.34)" stroke="rgba(186, 110, 32, 0.62)" stroke-width="1.2" />
                  <text :x="ov.cx" :y="ov.cy + 4" text-anchor="middle" fill="#8b4510" font-size="11" font-weight="700">
                    {{ ov.arrow }}
                  </text>
                </g>
              </g>

              <!-- 整面墙纸 / 整片地板换肤热区 -->
              <g v-if="pendingSkinSurface === 'wall'" class="room-surface-hit" @click.stop="applySurfaceSkin('wall')">
                <polygon :points="walls.left" fill="rgba(242, 179, 82, 0.18)" stroke="#e4973b" stroke-width="3" stroke-dasharray="8 6" />
                <polygon :points="walls.right" fill="rgba(242, 179, 82, 0.18)" stroke="#e4973b" stroke-width="3" stroke-dasharray="8 6" />
              </g>
              <g v-if="pendingSkinSurface === 'floor'" class="room-surface-hit" @click.stop="applySurfaceSkin('floor')">
                <polygon :points="walls.floorOutline" fill="rgba(242, 179, 82, 0.18)" stroke="#e4973b" stroke-width="3" stroke-dasharray="8 6" />
              </g>

              <!-- 选中家具真实占格高亮 -->
              <polygon
                v-if="selectedFootprint"
                :points="selectedFootprint.points"
                :fill="selectedFootprint.valid ? 'rgba(46, 148, 92, 0.24)' : 'rgba(216, 74, 58, 0.3)'"
                :stroke="selectedFootprint.valid ? '#2e945c' : '#d84a3a'"
                stroke-width="2.2"
              />

              <!-- 拖拽 / 待摆放多格预影 -->
              <polygon
                v-if="hoverFootprintPoints"
                :points="hoverFootprintPoints"
                :fill="hoverCell?.valid ? 'rgba(46, 148, 92, 0.28)' : 'rgba(216, 74, 58, 0.32)'"
                :stroke="hoverCell?.valid ? '#2e945c' : '#d84a3a'"
                stroke-width="2.4"
              />
            </svg>

            <!-- 家具立体精灵叠层（按真实占格与深度 z-index 排序） -->
            <div
              v-for="item in visibleItems"
              :key="item.key"
              class="room-sprite"
              :class="{
                'is-wall': isWallTypeCode(specOf(item.itemId).typeCode),
                'is-carpet': specOf(item.itemId).typeCode === 8,
                'is-rug-hidden': hideFurnitureForRugs && [1, 2, 9].includes(specOf(item.itemId).typeCode),
                'is-locked': !canDrag(item),
                'is-selected': item.key === selectedKey,
                'is-dirty': isDirtyItem(item),
                'is-conflict': (isDirtyItem(item) && !itemIsValid(item)) || unreachableByKey.has(item.key),
                'is-dragging': dragState?.key === item.key,
                'is-skin-target': !!pendingSkin && item.itemId === Number(pendingSkin.furnitureId),
              }"
              :style="spriteStyle(item)"
              :title="`${itemName(item.itemId)}${item.level > 0 ? ` · ${item.level}级` : ''} · ${zoneLabel(item.zoneId)} (${item.x}, ${item.y}) · ${footprintForSpec(specOf(item.itemId), item.direction).w}×${footprintForSpec(specOf(item.itemId), item.direction).h}格 · ${directionLabel(item.direction)}${unreachableByKey.has(item.key) ? ' · ' + unreachableByKey.get(item.key) : ''}`"
              @pointerdown="onItemPointerDown($event, item)"
              @click.stop
              @dblclick.stop="if (isEditing) { selectedKey = item.key; rotateSelected() }"
            >
              <img
                v-if="itemVisualIcon(item) && !failedIcons[item.key]"
                :src="itemVisualIcon(item)"
                :alt="itemName(item.itemId)"
                :style="spriteImgStyle(item)"
                draggable="false"
                @error="failedIcons = { ...failedIcons, [item.key]: true }"
              >
              <span v-else class="room-sprite__fallback">{{ itemType(item.itemId).slice(0, 2) }}</span>
              <span
                v-if="unreachableByKey.has(item.key)"
                class="room-sprite__alert-bang"
                :title="unreachableByKey.get(item.key)"
              >!</span>
              <span
                v-if="isEditing && item.key === selectedKey && canRotate(item)"
                class="room-sprite__dir-tag"
                :title="`当前朝向：${directionLabel(item.direction)}`"
              >
                {{ directionArrow(item.direction) }}
              </span>
              <span v-if="isEditing && item.key === selectedKey && item.isNew" class="room-sprite__new-tag">新</span>
            </div>

            <!-- 待摆放幽灵精灵 -->
            <div
              v-if="isEditing && ghostPos && pendingInventory"
              class="room-sprite room-sprite--ghost"
              :class="{ 'is-invalid': hoverCell && !hoverCell.valid }"
              :style="ghostStyle(ghostPos)"
            >
              <img
                v-if="itemVisualIcon(pendingInventory)"
                :src="itemVisualIcon(pendingInventory)"
                :alt="pendingInventory.name"
                :style="ghostImgStyle(ghostPos)"
                draggable="false"
              >
              <span v-else class="room-sprite__fallback">{{ pendingInventory.type.slice(0, 2) }}</span>
            </div>
            </div>
          </div>
        </div>

        <!-- 固定高度底部栏：浏览态展示设施详情与原地升级；编辑态为操作坞（零跳动） -->
        <div
          class="room-dock"
          :class="{
            'is-active': (!isEditing && !selectedItem && !!showPublishNudge) || (isEditing && (!!pendingInventory || !!pendingSkin || (!!scorePreview && !selectedItem) || (!!showPublishNudge && !selectedItem && !conflictItems.length))),
            'is-danger': isEditing && !pendingInventory && !pendingSkin && !selectedItem && conflictItems.length > 0,
          }"
        >
          <!-- A. 浏览态 -->
          <template v-if="!isEditing">
            <template v-if="selectedItem">
              <div class="room-dock__info">
                <img
                  v-if="itemVisualIcon(selectedItem)"
                  :src="itemVisualIcon(selectedItem)"
                  alt=""
                  width="34"
                  height="34"
                  class="room-dock__icon"
                  :style="spriteImgStyle(selectedItem)"
                >
                <div class="room-dock__text">
                  <div class="flex min-w-0 items-center gap-1.5">
                    <strong class="truncate">{{ itemName(selectedItem.itemId) }}</strong>
                    <span v-if="isLeveledFurniture(selectedItem.itemId) && selectedItem.level > 0" class="room-dock__badge is-primary tabular-nums">Lv.{{ selectedItem.level }}</span>
                    <span v-if="itemSkinMeta(selectedItem)" class="room-dock__badge truncate max-w-[120px]">{{ itemSkinMeta(selectedItem)?.name }}</span>
                    <span v-if="itemScoreValue(selectedItem) > 0" class="room-dock__badge tabular-nums">+{{ itemScoreValue(selectedItem) }}分</span>
                    <span v-if="unreachableByKey.has(selectedItem.key)" class="room-dock__badge is-danger">动线不可达</span>
                  </div>
                  <span class="room-dock__sub truncate">
                    {{ itemType(selectedItem.itemId) }} · {{ zoneLabel(selectedItem.zoneId) }} ({{ selectedItem.x }}, {{ selectedItem.y }}) · {{ footprintForSpec(specOf(selectedItem.itemId), selectedItem.direction).w }}×{{ footprintForSpec(specOf(selectedItem.itemId), selectedItem.direction).h }}格 · {{ directionLabel(selectedItem.direction) }}<template v-if="!canDrag(selectedItem)"> · 固定位置</template>
                  </span>
                </div>
              </div>
              <div class="room-dock__actions">
                <NTooltip v-if="showUpgradeButtonFor(selectedItem)">
                  <template #trigger>
                    <span class="inline-flex">
                      <button
                        v-if="nextUpgradeNeedFor(selectedItem)"
                        type="button"
                        class="room-upg-btn is-ready"
                        :disabled="busy || !selectedItem.instanceId"
                        @click="emitUpgradeItem(selectedItem)"
                      >
                        升级
                      </button>
                      <button
                        v-else
                        type="button"
                        class="room-upg-btn is-disabled"
                        disabled
                      >
                        不可升级
                      </button>
                    </span>
                  </template>
                  {{ upgradeTooltipFor(selectedItem) }}
                </NTooltip>
                <NButton size="tiny" secondary @click="selectedKey = ''">
                  关闭
                </NButton>
              </div>
            </template>
            <template v-else-if="showPublishNudge">
              <div class="room-dock__info">
                <span class="i-carbon-idea text-base shrink-0 text-[var(--ui-primary)]" />
                <span class="room-dock__notice truncate">布局已保存并同步至「默认方案」，分享到创意工坊让全服玩家一键复用吧</span>
              </div>
              <div class="room-dock__actions">
                <NButton size="tiny" type="primary" @click="emit('publish-to-workshop')">
                  发布到创意工坊
                </NButton>
                <NButton size="tiny" secondary @click="emit('dismiss-publish-nudge')">
                  暂不
                </NButton>
              </div>
            </template>
            <template v-else>
              <div class="room-dock__info">
                <span class="i-carbon-view text-base shrink-0 text-[var(--ui-muted)]" />
                <span class="room-dock__sub truncate">浏览模式 · 点击家具或右侧设施查看属性与等级，点击右上角「编辑布局」开始调整</span>
              </div>
              <span class="room-dock__hint shrink-0 tabular-nums">共 {{ visibleItems.length }} 件设施</span>
            </template>
          </template>

          <!-- B. 编辑态 -->
          <!-- 1. 待摆放模式 -->
          <template v-else-if="pendingInventory">
            <div class="room-dock__info">
              <img
                v-if="itemVisualIcon(pendingInventory)"
                :src="itemVisualIcon(pendingInventory)"
                alt=""
                width="34"
                height="34"
                class="room-dock__icon"
              >
              <div class="room-dock__text">
                <strong class="truncate">待摆放：{{ pendingInventory.name }}</strong>
                <span class="room-dock__sub truncate">
                  可放区域：{{ allowedZonesHint(pendingInventory.itemId) }} · 朝向 {{ directionLabel(pendingInventory.direction) }}
                </span>
              </div>
            </div>
            <div class="room-dock__actions">
              <NButton
                v-if="allowedDirectionsForSpec(specOf(pendingInventory.itemId)).length > 1"
                size="tiny"
                secondary
                @click="rotatePendingInventory"
              >
                <span class="i-carbon-rotate-clockwise mr-1" />旋转方向 (R)
              </NButton>
              <NButton size="tiny" secondary @click="pendingInventory = null; ghostPos = null; hoverCell = null">
                退出摆放
              </NButton>
            </div>
          </template>

          <!-- 2. 待换肤模式 -->
          <template v-else-if="pendingSkin">
            <div class="room-dock__info">
              <img
                v-if="pendingSkin.icon"
                :src="`/${pendingSkin.icon}`"
                alt=""
                width="34"
                height="34"
                class="room-dock__icon"
              >
              <div class="room-dock__text">
                <strong class="truncate">待换肤：{{ pendingSkin.name }}（+{{ pendingSkin.score }} 分）</strong>
                <span class="room-dock__sub truncate">
                  <template v-if="pendingSkinSurface === 'wall'">点击高亮墙面即可替换整面墙纸</template>
                  <template v-else-if="pendingSkinSurface === 'floor'">点击高亮地面即可替换整片地板</template>
                  <template v-else-if="skinTargets.length">点击高亮家具换肤，或一键应用到全部 {{ skinTargets.length }} 件</template>
                  <template v-else>当前店内暂无可换肤的「{{ pendingSkin.type }}」</template>
                </span>
              </div>
            </div>
            <div class="room-dock__actions">
              <NButton
                v-if="pendingSkinSurface || skinTargets.length"
                size="tiny"
                type="primary"
                secondary
                @click="applyPendingSkinToAll"
              >
                {{ pendingSkinSurface ? '立即替换整面' : `应用到全部 (${skinTargets.length})` }}
              </NButton>
              <NButton size="tiny" secondary @click="pendingSkin = null">
                取消
              </NButton>
            </div>
          </template>

          <!-- 3. 选中家具属性与微调 -->
          <template v-else-if="selectedItem">
            <div class="room-dock__info">
              <img
                v-if="itemVisualIcon(selectedItem)"
                :src="itemVisualIcon(selectedItem)"
                alt=""
                width="34"
                height="34"
                class="room-dock__icon"
                :style="spriteImgStyle(selectedItem)"
              >
              <div class="room-dock__text">
                <div class="flex min-w-0 items-center gap-1.5">
                  <strong class="truncate">{{ itemName(selectedItem.itemId) }}</strong>
                  <span v-if="!canDrag(selectedItem)" class="room-dock__badge">固定</span>
                  <span v-if="conflictItems.length > 0" class="room-dock__badge is-danger">{{ conflictItems.length }} 处冲突</span>
                </div>
                <span class="room-dock__sub truncate">
                  {{ zoneLabel(selectedItem.zoneId) }} · ({{ selectedItem.x }}, {{ selectedItem.y }}) · {{ footprintForSpec(specOf(selectedItem.itemId), selectedItem.direction).w }}×{{ footprintForSpec(specOf(selectedItem.itemId), selectedItem.direction).h }}格 · {{ directionLabel(selectedItem.direction) }}
                  <template v-if="selectedItem.isNew"> · 新增</template>
                </span>
              </div>
            </div>
            <div class="room-dock__actions">
              <NPopover v-if="selectedItemOwnedSkins.length" trigger="click" placement="top" :show-arrow="false">
                <template #trigger>
                  <NButton size="tiny" secondary>
                    <span class="i-carbon-paint-brush mr-1" />换肤 ({{ selectedItemOwnedSkins.length }})
                  </NButton>
                </template>
                <div class="room-skin-popover">
                  <button
                    v-for="sk in selectedItemOwnedSkins"
                    :key="sk.id"
                    type="button"
                    class="room-skin-chip"
                    :class="{ 'is-active': Number(sk.id) === Number(selectedItem.skinId) }"
                    @click="applySkinToItem(selectedItem, Number(sk.id))"
                  >
                    <img v-if="sk.icon" :src="`/${sk.icon}`" alt="" width="20" height="20" class="rounded object-contain">
                    <span>{{ sk.name }}</span>
                    <small v-if="sk.score > 0">+{{ sk.score }}</small>
                  </button>
                </div>
              </NPopover>
              <NButton size="tiny" secondary :disabled="busy || !canDrag(selectedItem)" title="X - 1" @click="nudgeSelected(-1, 0)">
                ←
              </NButton>
              <NButton size="tiny" secondary :disabled="busy || !canDrag(selectedItem)" title="X + 1" @click="nudgeSelected(1, 0)">
                →
              </NButton>
              <NButton size="tiny" secondary :disabled="busy || !canDrag(selectedItem)" title="Y - 1" @click="nudgeSelected(0, -1)">
                ↑
              </NButton>
              <NButton size="tiny" secondary :disabled="busy || !canDrag(selectedItem)" title="Y + 1" @click="nudgeSelected(0, 1)">
                ↓
              </NButton>
              <NButton
                size="tiny"
                secondary
                :disabled="busy || !canRotate(selectedItem)"
                :title="canRotate(selectedItem) ? '切换合法朝向（快捷键 R 或双击家具）' : '该家具朝向固定'"
                @click="rotateSelected"
              >
                <span class="i-carbon-rotate-clockwise mr-1" />旋转 ({{ directionArrow(selectedItem.direction) }})
              </NButton>
              <NButton v-if="!selectedItem.isNew && isDirtyItem(selectedItem)" size="tiny" secondary :disabled="busy" @click="revertSelected">
                还原
              </NButton>
              <NButton
                size="tiny"
                type="error"
                secondary
                :disabled="busy || !canDrag(selectedItem)"
                :title="canDrag(selectedItem) ? '收回到仓库（保存后生效）' : '固定设施不可收纳'"
                @click="removeSelected"
              >
                收纳
              </NButton>
            </div>
          </template>

          <!-- 4. 空闲 / 冲突 / 评分预览提示态 -->
          <template v-else-if="conflictItems.length">
            <div class="room-dock__info">
              <span class="i-carbon-warning-alt text-base shrink-0 text-[var(--ui-danger)]" />
              <span class="room-dock__notice truncate">
                有 {{ conflictItems.length }} 件家具位置越界、朝向非法或与同类设施重叠（已红框标出），请调整后再保存。
              </span>
            </div>
          </template>

          <template v-else-if="scorePreview">
            <div class="room-dock__info">
              <span class="i-carbon-checkmark-filled text-base shrink-0 text-[var(--ui-primary)]" />
              <span class="room-dock__notice truncate">
                预览校验通过 · 装修分
                <strong>{{ Number(scorePreview.before_total || 0).toLocaleString('zh-CN') }}</strong>
                →
                <strong class="text-[var(--ui-primary)]">{{ Number(scorePreview.after_total || 0).toLocaleString('zh-CN') }}</strong>
                <template v-if="Number(scorePreview.after_total || 0) !== Number(scorePreview.before_total || 0)">
                  （{{ Number(scorePreview.after_total || 0) > Number(scorePreview.before_total || 0) ? '+' : '' }}{{ Number(scorePreview.after_total || 0) - Number(scorePreview.before_total || 0) }}）
                </template>
                <template v-if="previewCosts.length">
                  · 预计消耗 {{ previewCosts.map(formatCostLabel).join('、') }}
                </template>
              </span>
            </div>
            <div class="room-dock__actions">
              <NButton size="tiny" secondary @click="emit('clear-preview')">
                关闭
              </NButton>
            </div>
          </template>

          <template v-else-if="showPublishNudge">
            <div class="room-dock__info">
              <span class="i-carbon-idea text-base shrink-0 text-[var(--ui-primary)]" />
              <span class="room-dock__notice truncate">布局已保存并同步至「默认方案」，分享到创意工坊让全服玩家一键复用吧</span>
            </div>
            <div class="room-dock__actions">
              <NButton size="tiny" type="primary" @click="emit('publish-to-workshop')">
                发布到创意工坊
              </NButton>
              <NButton size="tiny" secondary @click="emit('dismiss-publish-nudge')">
                暂不
              </NButton>
            </div>
          </template>

          <template v-else-if="statusTip">
            <div class="room-dock__info">
              <span class="i-carbon-information text-base shrink-0 text-[var(--ui-primary)]" />
              <span class="room-dock__notice truncate">{{ statusTip }}</span>
            </div>
          </template>

          <template v-else>
            <div class="room-dock__info">
              <span class="i-carbon-cursor-1 text-base shrink-0 text-[var(--ui-muted)]" />
              <span class="room-dock__sub truncate">点击家具选中或拖拽移动 · 双击 / 按 R 旋转 · 从右侧托盘选择未摆家具或皮肤</span>
            </div>
            <span class="room-dock__hint shrink-0">R 旋转 · Esc 取消</span>
          </template>
        </div>
      </div>

      <!-- 常驻右侧面板：浏览态展示店内设施汇总，编辑态切为未摆家具/皮肤托盘 -->
      <aside class="room-tray">
        <template v-if="!isEditing">
          <div class="room-browse-head">
            <strong class="text-xs text-[var(--ui-ink)] tabular-nums">店内设施 ({{ visibleItems.length }})</strong>
            <div class="flex items-center gap-1.5">
              <span v-if="browseUpgradableCount > 0" class="room-dock__badge is-primary tabular-nums">可升级 {{ browseUpgradableCount }}</span>
              <span v-if="browseSkinnedCount > 0" class="room-dock__badge tabular-nums">已换肤 {{ browseSkinnedCount }}</span>
            </div>
          </div>

          <input
            v-model="browseKeyword"
            type="search"
            class="room-tray__search"
            placeholder="搜索已摆家具名称或品类…"
          >

          <div class="room-tray__filters">
            <button
              v-for="t in browseTypes"
              :key="t"
              type="button"
              class="room-filter-chip"
              :class="{ 'is-active': browseTypeFilter === t }"
              @click="browseTypeFilter = t"
            >
              {{ t }}
            </button>
          </div>

          <div class="room-tray__list custom-scrollbar">
            <EmptyState
              v-if="!filteredBrowseItems.length"
              bare
              title="暂无匹配设施"
              description="调整筛选词或进入编辑布局添加家具"
              icon="i-carbon-box"
            />
            <button
              v-for="item in filteredBrowseItems"
              :key="item.key"
              type="button"
              class="room-tray__item"
              :class="{ 'is-active': selectedKey === item.key }"
              @click="selectedKey = item.key"
            >
              <img
                v-if="itemVisualIcon(item)"
                :src="itemVisualIcon(item)"
                alt=""
                width="34"
                height="34"
                class="room-tray__icon"
              >
              <div class="min-w-0 flex-1 text-left">
                <div class="flex min-w-0 items-center gap-1.5">
                  <strong class="truncate text-xs text-[var(--ui-ink)]">{{ itemName(item.itemId) }}</strong>
                  <span v-if="isLeveledFurniture(item.itemId) && item.level > 0" class="room-dock__badge tabular-nums">Lv.{{ item.level }}</span>
                  <span v-if="nextUpgradeNeedFor(item)" class="room-dock__badge is-primary">可升级</span>
                </div>
                <span class="room-muted block truncate">
                  {{ zoneLabel(item.zoneId) }} ({{ item.x }}, {{ item.y }})<template v-if="itemSkinMeta(item)"> · {{ itemSkinMeta(item)?.name }}</template><template v-else-if="itemScoreValue(item) > 0"> · +{{ itemScoreValue(item) }}分</template>
                </span>
              </div>
            </button>
          </div>
        </template>

        <template v-else>
          <div v-liquid-pill="'9px'" class="room-tray__tabs">
          <button
            type="button"
            class="room-tray__tab"
            :class="{ 'is-active': trayTab === 'furniture' }"
            @click="trayTab = 'furniture'; trayTypeFilter = '全部'"
          >
            未摆家具 ({{ trayFurnitures.reduce((s, r) => s + r.count, 0) }})
          </button>
          <button
            type="button"
            class="room-tray__tab"
            :class="{ 'is-active': trayTab === 'skin' }"
            @click="trayTab = 'skin'; trayTypeFilter = '全部'"
          >
            已收集皮肤 ({{ trayOwnedSkins.length }})
          </button>
        </div>

        <input
          v-model="trayKeyword"
          type="search"
          class="room-tray__search"
          :placeholder="trayTab === 'furniture' ? '搜索未摆家具名称或品类…' : '搜索皮肤名称或品类…'"
        >

        <div class="room-tray__filters">
          <button
            v-for="t in trayTypes"
            :key="t"
            type="button"
            class="room-filter-chip"
            :class="{ 'is-active': trayTypeFilter === t }"
            @click="trayTypeFilter = t"
          >
            {{ t }}
          </button>
        </div>

        <div class="room-tray__list custom-scrollbar">
          <template v-if="trayTab === 'furniture'">
            <EmptyState
              v-if="!filteredTrayFurnitures.length"
              bare
              title="暂无未摆家具"
              description="选中房间家具点「收纳」或通过商城/扩建获取更多家具"
              icon="i-carbon-box"
            />
            <button
              v-for="row in filteredTrayFurnitures"
              :key="row.itemId"
              type="button"
              class="room-tray__item"
              :class="{ 'is-active': pendingInventory?.itemId === row.itemId }"
              @click="choosePendingFurniture(row)"
            >
              <img
                v-if="itemVisualIcon(row)"
                :src="itemVisualIcon(row)"
                alt=""
                width="36"
                height="36"
                class="room-tray__icon"
              >
              <div class="min-w-0 flex-1 text-left">
                <strong class="block truncate text-xs text-[var(--ui-ink)]">{{ row.name }}</strong>
                <span class="room-muted">{{ row.type }} · {{ row.fpText }} · 余 {{ row.count }}</span>
              </div>
            </button>
          </template>
          <template v-else>
            <div class="room-skin-tools">
              <label class="room-toggle-inline">
                <input v-model="selectAllSameTypeSkins" type="checkbox">
                <span>全选同类型换肤</span>
              </label>
              <div v-if="unboughtCoinSkinsStats.count > 0" class="room-coin-skin-tip">
                未购金币皮肤 <strong>{{ unboughtCoinSkinsStats.count }}</strong> 件 · 可涨 <strong>+{{ unboughtCoinSkinsStats.totalScore }}</strong> 分 · 需 <strong>{{ unboughtCoinSkinsStats.totalCoins.toLocaleString('zh-CN') }}</strong> 美食金币（不含钻石）
              </div>
            </div>
            <EmptyState
              v-if="!filteredTraySkins.length"
              bare
              title="暂无已收集皮肤"
              description="获取家具、墙纸或地板皮肤后可在此直接点选换装"
              icon="i-carbon-paint-brush"
            />
            <button
              v-for="sk in filteredTraySkins"
              :key="sk.id"
              type="button"
              class="room-tray__item"
              :class="{ 'is-active': pendingSkin?.id === sk.id }"
              @click="choosePendingSkin(sk)"
            >
              <img
                v-if="sk.icon"
                :src="`/${sk.icon}`"
                alt=""
                width="36"
                height="36"
                class="room-tray__icon"
              >
              <div class="min-w-0 flex-1 text-left">
                <strong class="block truncate text-xs text-[var(--ui-ink)]">{{ sk.name }}</strong>
                <span class="room-muted">{{ sk.type }} · +{{ sk.score }} 分</span>
              </div>
            </button>
          </template>
        </div>
        </template>
      </aside>
    </div>

    <!-- 未保存退出编辑确认弹窗 -->
    <BaseModal
      :show="exitConfirmOpen"
      title="有未保存的布局改动"
      @close="exitConfirmOpen = false"
    >
      <p class="room-exit-desc">
        当前有 <strong>{{ changeSummary.total }}</strong> 项未保存改动（
        <template v-if="changeSummary.added">新增 {{ changeSummary.added }}</template>
        <template v-if="changeSummary.updated">{{ changeSummary.added ? ' · ' : '' }}调整 {{ changeSummary.updated }}</template>
        <template v-if="changeSummary.removed">{{ (changeSummary.added || changeSummary.updated) ? ' · ' : '' }}收纳 {{ changeSummary.removed }}</template>
        <template v-if="changeSummary.covers">{{ (changeSummary.added || changeSummary.updated || changeSummary.removed) ? ' · ' : '' }}墙地换肤 {{ changeSummary.covers }}</template>
        ），退出前请选择处理方式。
      </p>
      <div class="mt-4 flex flex-wrap justify-end gap-2">
        <BaseButton variant="secondary" size="sm" @click="exitConfirmOpen = false">
          继续编辑
        </BaseButton>
        <BaseButton variant="secondary" size="sm" @click="discardChangesAndExit">
          放弃改动并退出
        </BaseButton>
        <BaseButton variant="primary" size="sm" :loading="busy" @click="saveAndExit">
          保存并退出
        </BaseButton>
      </div>
    </BaseModal>
  </section>
</template>

<style scoped>
.room-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
}

.room-head {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}

.room-head h3 {
  margin: 0;
  font-size: var(--text-heading, 15px);
  font-weight: var(--fw-650, 650);
  color: var(--ui-ink);
}

.room-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.room-head__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.room-subbar {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.room-presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.room-chip-btn {
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--ui-ink);
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.room-chip-btn:hover:not(:disabled) {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.room-chip-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.room-view-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}

.room-toggle-inline {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--ui-muted);
  cursor: pointer;
  user-select: none;
}

.room-zoom-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: var(--ui-bg-soft);
}

.room-zoom-btn {
  padding: 3px 9px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.room-zoom-btn.is-active {
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
  font-weight: 600;
  box-shadow: inset 0 0 0 1px var(--ui-selected-border), var(--ui-selected-shadow);
}

.room-muted {
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted);
}

.room-lock-text {
  font-size: 11px;
  font-weight: 500;
  color: var(--ui-muted);
}

.room-dirty-pill {
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: var(--fw-600, 600);
}

.room-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 380px;
  gap: 14px;
  align-items: stretch;
}

@media (min-width: 1720px) {
  .room-workspace {
    grid-template-columns: minmax(0, 1fr) 420px;
  }
}

.room-stage-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}

.room-stage-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.room-edit-toggle {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 25;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 14%, var(--ui-surface));
  color: var(--ui-primary);
  font-size: 12.5px;
  font-weight: 650;
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: var(--ui-shadow-sm);
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.room-edit-toggle:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-primary) 22%, var(--ui-surface));
}

.room-edit-toggle.is-editing {
  border-color: var(--ui-border-strong);
  background: color-mix(in srgb, var(--ui-surface) 90%, transparent);
  color: var(--ui-ink);
}

.room-edit-toggle.is-editing:hover:not(:disabled) {
  background: var(--ui-selected-bg);
}

.room-edit-toggle:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.room-edit-toggle__dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ui-warning, #d97706);
}

.room-stage-scroll {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--ui-surface) 92%, #f5e6c8 8%), var(--ui-surface-soft));
}

.room-stage-scroll.is-zoomed {
  overflow: auto;
}

.room-stage {
  position: relative;
  width: min(100cqw, calc(100cqh * 920 / 560));
  height: auto;
  aspect-ratio: 920 / 560;
  flex-shrink: 0;
  margin: auto;
  user-select: none;
}

.room-stage.is-editing {
  touch-action: none;
}

@media (min-width: 1101px) {
  .room-shell {
    flex: 1 1 0;
    min-height: 0;
    height: 100%;
    overflow: hidden;
    padding: 14px 18px;
    gap: 10px;
  }

  .room-workspace {
    flex: 1 1 0;
    min-height: 0;
    height: 100%;
  }

  .room-stage-col {
    height: 100%;
    overflow: hidden;
  }

  .room-stage-wrap {
    flex: 1 1 0;
    overflow: hidden;
  }

  .room-stage-scroll {
    height: auto;
    container-type: size;
  }

  .room-tray {
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }
}

.room-stage.is-placing {
  cursor: crosshair;
}

.room-stage.is-dragging {
  cursor: grabbing;
}

.room-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.room-zone-label {
  fill: rgba(105, 76, 46, 0.56);
  font-size: 12px;
  font-weight: 600;
  text-anchor: middle;
  pointer-events: none;
}

.room-surface-hit {
  cursor: pointer;
}

.room-sprite {
  position: absolute;
  transform: translate(-50%, var(--anchor-y, -85%));
  cursor: pointer;
  transition: filter 0.14s ease, opacity 0.14s ease;
}

.room-stage.is-editing .room-sprite {
  cursor: grab;
}

.room-stage.is-editing .room-sprite.is-locked {
  cursor: pointer;
}

.room-sprite.is-carpet {
  opacity: 0.96;
}

.room-sprite img {
  display: block;
  width: 100%;
  height: auto;
  pointer-events: none;
  filter: drop-shadow(0 3px 4px rgba(34, 24, 12, 0.22));
}

.room-sprite.is-selected img {
  filter: drop-shadow(0 0 0 rgba(0, 0, 0, 0)) drop-shadow(0 0 6px color-mix(in srgb, var(--ui-primary) 75%, transparent));
}

.room-sprite.is-dirty img {
  filter: drop-shadow(0 0 5px rgba(224, 146, 46, 0.65));
}

.room-sprite.is-conflict img {
  filter: drop-shadow(0 0 6px rgba(216, 74, 58, 0.85));
}

.room-sprite.is-skin-target {
  cursor: pointer;
}

.room-sprite.is-skin-target img {
  filter: drop-shadow(0 0 7px rgba(242, 179, 82, 0.95));
}

.room-sprite.is-dragging {
  cursor: grabbing;
  opacity: 0.9;
}

.room-sprite--ghost {
  pointer-events: none;
  opacity: 0.72;
  z-index: 300;
}

.room-sprite--ghost.is-invalid img {
  filter: drop-shadow(0 0 8px rgba(216, 74, 58, 0.9));
}

.room-sprite__fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: var(--ui-primary);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}

.room-sprite__dir-tag {
  position: absolute;
  top: -6px;
  right: -4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--ui-primary);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  box-shadow: 0 2px 5px rgba(0, 0, 0, 0.25);
  pointer-events: none;
}

.room-sprite__new-tag {
  position: absolute;
  top: -6px;
  left: -4px;
  padding: 0 5px;
  border-radius: 999px;
  background: #d97706;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  line-height: 18px;
  pointer-events: none;
}

.room-dock {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 60px;
  padding: 0 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
  color: var(--ui-ink);
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.room-dock.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.room-dock.is-danger {
  border-color: color-mix(in srgb, var(--ui-danger) 42%, transparent);
  background: color-mix(in srgb, var(--ui-danger) 10%, var(--ui-surface));
  color: var(--ui-danger);
}

.room-dock__info {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.room-dock__icon {
  border-radius: 8px;
  background: var(--ui-bg-soft);
  object-fit: contain;
  flex-shrink: 0;
}

.room-dock__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.3;
}

.room-dock__sub {
  font-size: 12px;
  color: var(--ui-muted);
}

.room-dock__notice {
  font-size: 13px;
  min-width: 0;
}

.room-dock__badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.35;
}

.room-dock__badge.is-primary {
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
  color: var(--ui-primary);
}

.room-dock__badge.is-danger {
  background: color-mix(in srgb, var(--ui-danger) 14%, transparent);
  color: var(--ui-danger);
}

.room-upg-btn {
  width: 72px;
  height: 28px;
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

.room-upg-btn.is-ready {
  border: 1px solid var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-primary);
}

.room-upg-btn.is-ready:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-primary) 18%, transparent);
}

.room-upg-btn.is-disabled,
.room-upg-btn:disabled {
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  cursor: not-allowed;
}

.room-browse-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
}

.room-exit-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ui-ink);
}

.room-dock__hint {
  font-size: 11.5px;
  color: var(--ui-muted);
}

.room-dock__actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.room-skin-popover {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-width: 320px;
}

.room-skin-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--ui-ink);
  font-size: 12px;
  cursor: pointer;
}

.room-skin-chip small {
  color: var(--ui-primary);
  font-weight: var(--fw-600, 600);
}

.room-skin-chip.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.room-tray {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
  min-height: 0;
  overflow: hidden;
}

.room-tray__tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: var(--ui-bg-soft);
}

.room-tray__tab {
  padding: 6px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500, 500);
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.room-tray__tab.is-active {
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
  font-weight: var(--fw-600, 600);
  box-shadow: inset 0 0 0 1px var(--ui-selected-border), var(--ui-selected-shadow);
}

.room-tray__search {
  width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface);
  color: var(--ui-ink);
  font-size: 12px;
  outline: none;
}

.room-tray__search:focus {
  border-color: var(--ui-primary);
}

.room-tray__filters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.room-filter-chip {
  padding: 3px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface);
  color: var(--ui-muted);
  font-size: 11px;
  cursor: pointer;
}

.room-filter-chip.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-ink);
  font-weight: var(--fw-600, 600);
}

.room-tray__list {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  min-height: 0;
}

.room-tray__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface);
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.room-tray__item.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.room-tray__icon {
  border-radius: 8px;
  background: var(--ui-bg-soft);
  object-fit: contain;
  flex-shrink: 0;
}

@media (max-width: 1100px) {
  .room-workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .room-stage-scroll {
    container-type: normal;
    height: auto;
    min-height: 280px;
    aspect-ratio: 920 / 560;
    overflow: auto;
  }

  .room-stage {
    width: 100%;
    height: 100%;
  }

  .room-tray {
    height: auto;
    max-height: 440px;
  }

  .room-dock {
    height: auto;
    min-height: 54px;
    padding: 10px 12px;
    flex-wrap: wrap;
    gap: 8px;
  }

  .room-dock__actions {
    flex-wrap: wrap;
  }
}

@media (prefers-reduced-motion: reduce) {
  .room-sprite,
  .room-chip-btn,
  .room-tray__item {
    transition: none;
  }
}

.room-hud-strip {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  padding: 9px 12px;
  border-radius: 12px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-soft);
}

.room-hud-metric {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  color: var(--ui-ink);
}

.room-hud-label {
  font-size: 11px;
  color: var(--ui-muted);
}

.room-hud-delta {
  font-size: 12px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
}

.room-hud-delta.is-up {
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
}

.room-hud-delta.is-down {
  color: var(--ui-danger);
  background: color-mix(in srgb, var(--ui-danger) 14%, transparent);
}

.room-hud-bad-btn {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--ui-danger) 45%, transparent);
  background: color-mix(in srgb, var(--ui-danger) 14%, transparent);
  color: var(--ui-danger);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.room-sprite.is-rug-hidden {
  opacity: 0.14 !important;
  pointer-events: none !important;
}

.room-sprite__alert-bang {
  position: absolute;
  top: -12px;
  left: 50%;
  transform: translateX(-50%);
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: #dc2626;
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  line-height: 18px;
  text-align: center;
  box-shadow: 0 2px 6px rgba(220, 38, 38, 0.45);
  pointer-events: none;
  z-index: 30;
}

.room-skin-tools {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 6px;
}

.room-coin-skin-tip {
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  font-size: 11px;
  color: var(--ui-muted);
  line-height: 1.45;
}

@media (max-width: 900px) {
  .room-hud-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
