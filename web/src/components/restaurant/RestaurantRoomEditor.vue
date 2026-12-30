<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRestaurantStore } from '@/stores/restaurant'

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

interface LocalItem {
  key: string
  instanceId: number
  itemId: number
  level: number
  zoneId: number
  x: number
  y: number
  direction: number
  skinId: number
  isNew: boolean
  removed: boolean
  orig: { zoneId: number, x: number, y: number, direction: number, skinId: number } | null
}

const props = defineProps<{
  layoutId: number
  layoutName: string
  placedFurnitures: RawPlacement[]
  covers: any[]
  inventoryFurnitures: any[]
  ownedSkinIds: number[]
  furnitureConfigs: any[]
  expansion?: { x?: number, y?: number, x_size?: number, y_size?: number } | null
  busy?: boolean
  previewResult?: any
}>()

const emit = defineEmits<{
  (e: 'preview', payload: { layoutId: number, change: any }): void
  (e: 'save', payload: { layoutId: number, change: any, name: string }): void
  (e: 'clear-preview'): void
}>()

const restaurantStore = useRestaurantStore()

const STAGE_W = 960
const STAGE_H = 620
const CENTER_X = 480
const CENTER_Y = 336

const FALLBACK_ZONE: Record<string, number> = {
  灶台: 101,
  桌椅: 102,
  出餐台: 103,
  门: 104,
  墙饰: 106,
  招牌: 106,
  学艺台: 107,
  摆件: 102,
  地毯: 102,
}

const furnCfgMap = computed(() => new Map<number, any>((props.furnitureConfigs || []).map(f => [Number(f.id), f])))
const ownedSkinSet = computed(() => new Set<number>((props.ownedSkinIds || []).map(Number).filter(Boolean)))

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

function itemFootprint(itemId: number, direction: number): { w: number, h: number } {
  const cfg = furnCfgMap.value.get(itemId)
  const cat = restaurantStore.catalog?.furniture.get(itemId)
  const rawW = Math.max(1, Number(cfg?.grid_size?.width ?? cat?.w ?? 1))
  const rawH = Math.max(1, Number(cfg?.grid_size?.height ?? cat?.h ?? 1))
  return direction === 2 || direction === 4 ? { w: rawH, h: rawW } : { w: rawW, h: rawH }
}

function itemVisualIcon(item: { itemId: number, skinId?: number }): string {
  if (item.skinId) {
    const icon = restaurantStore.skinIcon(item.skinId, item.itemId)
    if (icon)
      return icon
  }
  return restaurantStore.furnitureIcon(item.itemId)
}

// 解析地面铺装格子：cell_id = y * 10000 + x
const floorCellSet = computed(() => {
  let best = new Set<string>()
  for (const cover of props.covers || []) {
    const ids = Array.isArray(cover?.cell_ids) ? cover.cell_ids : []
    const next = new Set<string>()
    for (const raw of ids) {
      const cell = Number(raw)
      if (cell > 0)
        next.add(`${cell % 10000},${Math.floor(cell / 10000)}`)
    }
    if (next.size > best.size)
      best = next
  }
  return best
})

const grid = computed(() => {
  let maxX = Math.max(8, Number(props.expansion?.x ?? props.expansion?.x_size ?? 14))
  let maxY = Math.max(8, Number(props.expansion?.y ?? props.expansion?.y_size ?? 14))
  for (const key of floorCellSet.value) {
    const [cx = 0, cy = 0] = key.split(',').map(Number)
    if (cx > maxX)
      maxX = cx
    if (cy > maxY)
      maxY = cy
  }
  for (const p of props.placedFurnitures || []) {
    const px = Number(p.placement?.position_x || 0)
    const py = Number(p.placement?.position_y || 0)
    if (px > maxX)
      maxX = px
    if (py > maxY)
      maxY = py
  }
  const cols = Math.min(28, maxX)
  const rows = Math.min(28, maxY)
  const span = Math.max(1, cols + rows - 2)
  const tw = Math.min(34, (STAGE_W - 140) / Math.max(cols, rows))
  const th = tw * 0.5
  const mid = (2 + cols + rows) / 2
  const wallH = Math.min(96, th * 5.2)
  return { cols, rows, span, tw, th, mid, wallH }
})

function cellToIso(x: number, y: number): { px: number, py: number } {
  const g = grid.value
  const px = CENTER_X + (x - y) * (g.tw / 2)
  const py = CENTER_Y + (x + y - g.mid) * (g.th / 2)
  return { px, py }
}

function isoToCell(svgX: number, svgY: number): { x: number, y: number } {
  const g = grid.value
  const a = (svgX - CENTER_X) / (g.tw / 2) // x - y
  const b = (svgY - CENTER_Y) / (g.th / 2) + g.mid // x + y
  const x = Math.max(1, Math.min(g.cols, Math.round((a + b) / 2)))
  const y = Math.max(1, Math.min(g.rows, Math.round((b - a) / 2)))
  return { x, y }
}

function cellDiamond(x: number, y: number): string {
  const g = grid.value
  const { px, py } = cellToIso(x, y)
  const hw = g.tw / 2
  const hh = g.th / 2
  return `${px},${py - hh} ${px + hw},${py} ${px},${py + hh} ${px - hw},${py}`
}

function footprintDiamond(x: number, y: number, w: number, h: number): string {
  const g = grid.value
  const hw = g.tw / 2
  const hh = g.th / 2
  const top = cellToIso(x, y)
  const right = cellToIso(x + w - 1, y)
  const bottom = cellToIso(x + w - 1, y + h - 1)
  const left = cellToIso(x, y + h - 1)
  return `${top.px},${top.py - hh} ${right.px + hw},${right.py} ${bottom.px},${bottom.py + hh} ${left.px - hw},${left.py}`
}

const roomFloorPolygon = computed(() => {
  const g = grid.value
  const hw = g.tw / 2
  const hh = g.th / 2
  const top = cellToIso(1, 1)
  const right = cellToIso(g.cols, 1)
  const bottom = cellToIso(g.cols, g.rows)
  const left = cellToIso(1, g.rows)
  return `${top.px},${top.py - hh} ${right.px + hw},${right.py} ${bottom.px},${bottom.py + hh} ${left.px - hw},${left.py}`
})

const leftWallPolygon = computed(() => {
  const g = grid.value
  const hw = g.tw / 2
  const hh = g.th / 2
  const top = cellToIso(1, 1)
  const left = cellToIso(1, g.rows)
  return `${left.px - hw},${left.py} ${top.px},${top.py - hh} ${top.px},${top.py - hh - g.wallH} ${left.px - hw},${left.py - g.wallH}`
})

const rightWallPolygon = computed(() => {
  const g = grid.value
  const hw = g.tw / 2
  const hh = g.th / 2
  const top = cellToIso(1, 1)
  const right = cellToIso(g.cols, 1)
  return `${top.px},${top.py - hh} ${right.px + hw},${right.py} ${right.px + hw},${right.py - g.wallH} ${top.px},${top.py - hh - g.wallH}`
})

const gridLines = computed(() => {
  const g = grid.value
  const hw = g.tw / 2
  const hh = g.th / 2
  const lines: Array<{ x1: number, y1: number, x2: number, y2: number }> = []
  for (let x = 1; x <= g.cols; x++) {
    const a = cellToIso(x, 1)
    const b = cellToIso(x, g.rows)
    lines.push({ x1: a.px, y1: a.py - hh, x2: b.px - hw, y2: b.py })
  }
  for (let y = 1; y <= g.rows; y++) {
    const a = cellToIso(1, y)
    const b = cellToIso(g.cols, y)
    lines.push({ x1: a.px - hw, y1: a.py, x2: b.px, y2: b.py + hh })
  }
  return lines
})

const floorPolygons = computed(() => {
  const list: Array<{ key: string, points: string }> = []
  for (const key of floorCellSet.value) {
    const [x = 0, y = 0] = key.split(',').map(Number)
    if (x >= 1 && y >= 1 && x <= grid.value.cols && y <= grid.value.rows)
      list.push({ key, points: cellDiamond(x, y) })
  }
  return list
})

// 本地编辑态
const localItems = ref<LocalItem[]>([])
const selectedKey = ref('')
const trayTab = ref<'furniture' | 'skin'>('furniture')
const trayTypeFilter = ref('全部')
const pendingInventory = ref<{ itemId: number, instanceId: number, name: string, type: string, skinId: number } | null>(null)
const pendingSkin = ref<{ id: number, name: string, furnitureId: number, type: string, score: number, icon: string } | null>(null)
const hoverCell = ref<{ x: number, y: number } | null>(null)
const svgRef = ref<SVGSVGElement | null>(null)
const dragState = ref<{ key: string, startX: number, startY: number, moved: boolean } | null>(null)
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
  return `${props.layoutId}:${JSON.stringify(list)}`
}

function resetFromServer() {
  lastServerSig = computeServerSignature()
  localItems.value = (props.placedFurnitures || []).map((f, idx) => {
    const instanceId = Number(f.instance_id || 0)
    const itemId = Number(f.item_id || 0)
    const zoneId = Number(f.placement?.zone_id || FALLBACK_ZONE[itemType(itemId)] || 102)
    const x = Math.max(1, Number(f.placement?.position_x || 1))
    const y = Math.max(1, Number(f.placement?.position_y || 1))
    const direction = Math.max(1, Number(f.placement?.direction || 1))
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
  selectedKey.value = ''
  pendingInventory.value = null
  pendingSkin.value = null
  hoverCell.value = null
  emit('clear-preview')
}

watch(computeServerSignature, (sig) => {
  if (sig !== lastServerSig)
    resetFromServer()
}, { immediate: true })

const visibleItems = computed(() =>
  localItems.value
    .filter(item => !item.removed)
    .sort((a, b) => (a.x + a.y) - (b.x + b.y) || a.x - b.x),
)

const selectedItem = computed(() => localItems.value.find(i => i.key === selectedKey.value && !i.removed) || null)

function isDirtyItem(item: LocalItem): boolean {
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
  return { added, updated, removed, total: added + updated + removed }
})

function buildLayoutChange() {
  const added: any[] = []
  const updated: any[] = []
  const removedIds: number[] = []
  for (const item of localItems.value) {
    if (item.isNew) {
      if (item.removed)
        continue
      added.push({
        instance_id: item.instanceId || undefined,
        item_id: item.itemId,
        placement: {
          zone_id: item.zoneId,
          position_x: item.x,
          position_y: item.y,
          direction: item.direction,
        },
        skin: item.skinId ? { skin_id: item.skinId } : undefined,
      })
    }
    else if (item.removed) {
      if (item.instanceId > 0)
        removedIds.push(item.instanceId)
    }
    else if (isDirtyItem(item)) {
      updated.push({
        instance_id: item.instanceId,
        item_id: item.itemId,
        placement: {
          zone_id: item.zoneId,
          position_x: item.x,
          position_y: item.y,
          direction: item.direction,
        },
        skin: item.skinId ? { skin_id: item.skinId } : undefined,
      })
    }
  }
  return {
    added,
    updated,
    removed_instance_ids: removedIds,
  }
}

function occupiesCells(itemId: number, x: number, y: number, direction: number, excludeKey = ''): boolean {
  const g = grid.value
  const { w, h } = itemFootprint(itemId, direction)
  if (x < 1 || y < 1 || x + w - 1 > g.cols || y + h - 1 > g.rows)
    return true
  const useFloor = floorCellSet.value.size > 0
  const occupied = new Set<string>()
  for (const other of visibleItems.value) {
    if (other.key === excludeKey)
      continue
    const fp = itemFootprint(other.itemId, other.direction)
    for (let dx = 0; dx < fp.w; dx++) {
      for (let dy = 0; dy < fp.h; dy++)
        occupied.add(`${other.x + dx},${other.y + dy}`)
    }
  }
  for (let dx = 0; dx < w; dx++) {
    for (let dy = 0; dy < h; dy++) {
      const key = `${x + dx},${y + dy}`
      if (occupied.has(key))
        return true
      if (useFloor && !floorCellSet.value.has(key))
        return true
    }
  }
  return false
}

// 仓库未摆家具（排除已经放入画布中的临时新增实例）
const usedNewInstanceIds = computed(() => new Set(
  localItems.value.filter(i => i.isNew && !i.removed && i.instanceId > 0).map(i => i.instanceId),
))

const trayFurnitures = computed(() => {
  const list: Array<{ instanceId: number, itemId: number, name: string, type: string, skinId: number, count: number }> = []
  const byId = new Map<number, { instanceId: number, itemId: number, name: string, type: string, skinId: number, count: number }>()
  for (const inv of props.inventoryFurnitures || []) {
    const instanceId = Number(inv.instance_id || 0)
    if (instanceId > 0 && usedNewInstanceIds.value.has(instanceId))
      continue
    const itemId = Number(inv.item_id || inv.id || 0)
    if (!itemId)
      continue
    const skinId = Number(inv.skin?.skin_id || 0)
    const prev = byId.get(itemId)
    if (prev) {
      prev.count += 1
    }
    else {
      const row = {
        instanceId,
        itemId,
        name: itemName(itemId),
        type: itemType(itemId),
        skinId,
        count: 1,
      }
      byId.set(itemId, row)
      list.push(row)
    }
  }
  return list
})

const trayOwnedSkins = computed(() => {
  const cat = restaurantStore.catalog
  if (!cat)
    return []
  const out: Array<{ id: number, name: string, furnitureId: number, type: string, score: number, icon: string }> = []
  for (const skinId of ownedSkinSet.value) {
    const meta = cat.skins.get(skinId)
    if (!meta)
      continue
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

const filteredTrayFurnitures = computed(() =>
  trayTypeFilter.value === '全部'
    ? trayFurnitures.value
    : trayFurnitures.value.filter(i => i.type === trayTypeFilter.value),
)

const filteredTraySkins = computed(() =>
  trayTypeFilter.value === '全部'
    ? trayOwnedSkins.value
    : trayOwnedSkins.value.filter(i => i.type === trayTypeFilter.value),
)

const selectedItemOwnedSkins = computed(() => {
  const sel = selectedItem.value
  if (!sel)
    return []
  return restaurantStore.skinsForFurniture(sel.itemId).filter(s => ownedSkinSet.value.has(Number(s.id)))
})

function resolveZoneIdFor(itemId: number): number {
  const fType = itemType(itemId)
  const same = visibleItems.value.find(i => itemType(i.itemId) === fType)
  if (same)
    return same.zoneId
  return FALLBACK_ZONE[fType] || 102
}

function choosePendingFurniture(row: { instanceId: number, itemId: number, name: string, type: string, skinId: number }) {
  pendingSkin.value = null
  if (pendingInventory.value?.itemId === row.itemId) {
    pendingInventory.value = null
    return
  }
  selectedKey.value = ''
  pendingInventory.value = { ...row }
}

function choosePendingSkin(skin: { id: number, name: string, furnitureId: number, type: string, score: number, icon: string }) {
  pendingInventory.value = null
  if (pendingSkin.value?.id === skin.id) {
    pendingSkin.value = null
    return
  }
  pendingSkin.value = skin
}

function applySkinToItem(item: LocalItem, skinId: number) {
  item.skinId = skinId
  emit('clear-preview')
}

function applyPendingSkinToAll() {
  const skin = pendingSkin.value
  if (!skin)
    return
  let count = 0
  for (const item of visibleItems.value) {
    if (item.itemId === Number(skin.furnitureId)) {
      item.skinId = Number(skin.id)
      count++
    }
  }
  if (count > 0) {
    emit('clear-preview')
    pendingSkin.value = null
  }
}

function pointerToSvg(event: PointerEvent | MouseEvent): { x: number, y: number } | null {
  const svg = svgRef.value
  if (!svg)
    return null
  const rect = svg.getBoundingClientRect()
  if (!rect.width || !rect.height)
    return null
  const sx = ((event.clientX - rect.left) / rect.width) * STAGE_W
  const sy = ((event.clientY - rect.top) / rect.height) * STAGE_H
  return isoToCell(sx, sy)
}

function onStagePointerMove(event: PointerEvent) {
  if (dragState.value)
    return
  if (!pendingInventory.value) {
    hoverCell.value = null
    return
  }
  hoverCell.value = pointerToSvg(event)
}

function onStageClick(event: MouseEvent) {
  if (pendingSkin.value)
    return
  const pending = pendingInventory.value
  if (!pending || props.busy) {
    selectedKey.value = ''
    return
  }
  const cell = pointerToSvg(event)
  if (!cell)
    return
  const dir = pending.type === '桌椅' ? 2 : 1
  // 从仓库找到一个尚未被临时放置的该类家具实例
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
    zoneId: resolveZoneIdFor(pending.itemId),
    x: cell.x,
    y: cell.y,
    direction: dir,
    skinId: Number(unused?.skin?.skin_id || pending.skinId || 0),
    isNew: true,
    removed: false,
    orig: null,
  })
  selectedKey.value = key
  emit('clear-preview')
  // 如果同款已经没有剩余库存则退出待摆模式
  const left = trayFurnitures.value.find(r => r.itemId === pending.itemId)
  if (!left)
    pendingInventory.value = null
}

function onItemPointerDown(event: PointerEvent, item: LocalItem) {
  if (props.busy)
    return
  if (event.button !== undefined && event.button !== 0)
    return
  event.stopPropagation()
  if (pendingSkin.value) {
    event.preventDefault()
    if (item.itemId === Number(pendingSkin.value.furnitureId)) {
      applySkinToItem(item, Number(pendingSkin.value.id))
      selectedKey.value = item.key
    }
    return
  }
  event.preventDefault()
  selectedKey.value = item.key
  pendingInventory.value = null
  dragState.value = { key: item.key, startX: event.clientX, startY: event.clientY, moved: false }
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
  const cell = pointerToSvg(event)
  if (!cell)
    return
  const item = localItems.value.find(i => i.key === drag.key)
  if (!item)
    return
  if (item.x !== cell.x || item.y !== cell.y) {
    item.x = cell.x
    item.y = cell.y
    emit('clear-preview')
  }
}

function onWindowPointerUp() {
  dragState.value = null
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
}

onBeforeUnmount(() => {
  onWindowPointerUp()
})

function nudgeSelected(dx: number, dy: number) {
  const item = selectedItem.value
  if (!item)
    return
  const g = grid.value
  item.x = Math.max(1, Math.min(g.cols, item.x + dx))
  item.y = Math.max(1, Math.min(g.rows, item.y + dy))
  emit('clear-preview')
}

function rotateSelected() {
  const item = selectedItem.value
  if (!item)
    return
  item.direction = (item.direction % 4) + 1
  emit('clear-preview')
}

function removeSelected() {
  const item = selectedItem.value
  if (!item)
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

function triggerPreview() {
  if (!changeSummary.value.total)
    return
  emit('preview', { layoutId: props.layoutId || 1, change: buildLayoutChange() })
}

function triggerSave() {
  if (!changeSummary.value.total)
    return
  emit('save', { layoutId: props.layoutId || 1, change: buildLayoutChange(), name: props.layoutName || '' })
}

const scorePreview = computed(() => props.previewResult?.score_preview || null)
const ghostValid = computed(() => {
  if (!pendingInventory.value || !hoverCell.value)
    return false
  const dir = pendingInventory.value.type === '桌椅' ? 2 : 1
  return !occupiesCells(pendingInventory.value.itemId, hoverCell.value.x, hoverCell.value.y, dir)
})
const ghostDiamond = computed(() => {
  if (!pendingInventory.value || !hoverCell.value)
    return ''
  const dir = pendingInventory.value.type === '桌椅' ? 2 : 1
  const fp = itemFootprint(pendingInventory.value.itemId, dir)
  return footprintDiamond(hoverCell.value.x, hoverCell.value.y, fp.w, fp.h)
})
</script>

<template>
  <section class="farm-card room-shell">
    <header class="room-head">
      <div>
        <h3 class="room-title">
          可视化房间布置
          <span class="room-beta-badge">Beta</span>
        </h3>
        <p class="room-muted">
          拖拽家具直接移动位置，点选右侧仓库家具落子摆放，或选皮肤点家具换装（{{ grid.cols }} × {{ grid.rows }} 格）
        </p>
      </div>
      <div class="room-head__actions">
        <span v-if="changeSummary.total > 0" class="room-dirty-pill">
          待保存：
          <template v-if="changeSummary.added">新增 {{ changeSummary.added }}</template>
          <template v-if="changeSummary.updated">{{ changeSummary.added ? ' · ' : '' }}调整 {{ changeSummary.updated }}</template>
          <template v-if="changeSummary.removed">{{ (changeSummary.added || changeSummary.updated) ? ' · ' : '' }}收纳 {{ changeSummary.removed }}</template>
        </span>
        <BaseButton v-if="changeSummary.total > 0" variant="secondary" size="sm" :disabled="busy" @click="resetFromServer">
          撤销全部
        </BaseButton>
        <BaseButton variant="secondary" size="sm" :disabled="busy || !changeSummary.total" @click="triggerPreview">
          预览评分
        </BaseButton>
        <BaseButton variant="primary" size="sm" :loading="busy" :disabled="!changeSummary.total" @click="triggerSave">
          保存布局
        </BaseButton>
      </div>
    </header>

    <div v-if="scorePreview" class="room-preview-bar">
      <span class="i-carbon-checkmark-filled text-[var(--ui-primary)]" />
      <span>
        预览校验通过 · 装修分
        <strong>{{ Number(scorePreview.before_total || 0).toLocaleString('zh-CN') }}</strong>
        →
        <strong class="text-[var(--ui-primary)]">{{ Number(scorePreview.after_total || 0).toLocaleString('zh-CN') }}</strong>
        <template v-if="Number(scorePreview.after_total || 0) !== Number(scorePreview.before_total || 0)">
          （{{ Number(scorePreview.after_total || 0) > Number(scorePreview.before_total || 0) ? '+' : '' }}{{ Number(scorePreview.after_total || 0) - Number(scorePreview.before_total || 0) }}）
        </template>
      </span>
    </div>

    <div v-if="pendingInventory" class="room-mode-bar">
      <span>待摆放：<strong>{{ pendingInventory.name }}</strong>（点击房间绿色空位放置）</span>
      <NButton size="tiny" secondary @click="pendingInventory = null">
        退出摆放
      </NButton>
    </div>

    <div v-else-if="pendingSkin" class="room-mode-bar">
      <span>待换肤：<strong>{{ pendingSkin.name }}</strong>（+{{ pendingSkin.score }} 分，点击高亮同类家具即可换肤）</span>
      <div class="flex items-center gap-2">
        <NButton size="tiny" type="primary" secondary @click="applyPendingSkinToAll">
          应用到全部同类
        </NButton>
        <NButton size="tiny" secondary @click="pendingSkin = null">
          取消
        </NButton>
      </div>
    </div>

    <div class="room-workspace">
      <div class="room-stage-col">
        <div class="room-stage-box">
          <svg
            ref="svgRef"
            :viewBox="`0 0 ${STAGE_W} ${STAGE_H}`"
            class="room-svg"
            :class="{ 'is-placing': !!pendingInventory, 'is-dragging': !!dragState }"
            @pointermove="onStagePointerMove"
            @pointerleave="hoverCell = null"
            @click="onStageClick"
          >
            <!-- 左/右立体墙面 -->
            <polygon :points="leftWallPolygon" class="room-wall room-wall--left" />
            <polygon :points="rightWallPolygon" class="room-wall room-wall--right" />
            <!-- 房间整体底板 -->
            <polygon :points="roomFloorPolygon" class="room-floor-base" />
            <!-- 已铺装可摆地面格 -->
            <polygon
              v-for="fp in floorPolygons"
              :key="fp.key"
              :points="fp.points"
              class="room-floor-tile"
            />
            <!-- 等距辅助网格线 -->
            <line
              v-for="(ln, i) in gridLines"
              :key="`gl-${i}`"
              :x1="ln.x1"
              :y1="ln.y1"
              :x2="ln.x2"
              :y2="ln.y2"
              class="room-grid-line"
            />

            <!-- 待摆放幽灵预影 -->
            <polygon
              v-if="ghostDiamond"
              :points="ghostDiamond"
              class="room-ghost"
              :class="ghostValid ? 'is-valid' : 'is-invalid'"
            />

            <!-- 已摆放家具精灵 -->
            <g
              v-for="item in visibleItems"
              :key="item.key"
              class="room-item-group"
              :class="{
                'is-selected': item.key === selectedKey,
                'is-dirty': isDirtyItem(item),
                'is-skin-target': !!pendingSkin && item.itemId === Number(pendingSkin.furnitureId),
              }"
              @pointerdown="onItemPointerDown($event, item)"
              @click.stop
            >
              <polygon
                :points="footprintDiamond(item.x, item.y, itemFootprint(item.itemId, item.direction).w, itemFootprint(item.itemId, item.direction).h)"
                class="room-item-footprint"
                :class="{ 'is-conflict': occupiesCells(item.itemId, item.x, item.y, item.direction, item.key) }"
              />
              <image
                v-if="itemVisualIcon(item)"
                :href="itemVisualIcon(item)"
                :x="cellToIso(item.x, item.y).px - 22"
                :y="cellToIso(item.x, item.y).py - 34"
                width="44"
                height="44"
                preserveAspectRatio="xMidYMid meet"
                class="room-item-sprite"
              />
              <circle
                v-else
                :cx="cellToIso(item.x, item.y).px"
                :cy="cellToIso(item.x, item.y).py - 8"
                r="10"
                class="room-item-fallback"
              />
              <title>{{ itemName(item.itemId) }} ({{ item.x }}, {{ item.y }}) · 朝向 {{ item.direction }}</title>
            </g>
          </svg>
        </div>

        <!-- 选中家具属性与微调栏 -->
        <div v-if="selectedItem" class="room-inspector">
          <div class="room-inspector__head">
            <div class="flex min-w-0 items-center gap-2.5">
              <img
                v-if="itemVisualIcon(selectedItem)"
                :src="itemVisualIcon(selectedItem)"
                alt=""
                width="36"
                height="36"
                class="room-inspector__icon"
              >
              <div class="min-w-0">
                <strong class="block truncate text-sm text-[var(--ui-ink)]">{{ itemName(selectedItem.itemId) }}</strong>
                <span class="room-muted">
                  {{ itemType(selectedItem.itemId) }} · 坐标 ({{ selectedItem.x }}, {{ selectedItem.y }}) · 朝向 {{ selectedItem.direction }}
                  <template v-if="selectedItem.isNew"> · 新增待保存</template>
                </span>
              </div>
            </div>
            <div class="room-inspector__btns">
              <NButton size="tiny" secondary :disabled="busy" title="向左移" @click="nudgeSelected(-1, 0)">
                ←
              </NButton>
              <NButton size="tiny" secondary :disabled="busy" title="向右移" @click="nudgeSelected(1, 0)">
                →
              </NButton>
              <NButton size="tiny" secondary :disabled="busy" title="向上移" @click="nudgeSelected(0, -1)">
                ↑
              </NButton>
              <NButton size="tiny" secondary :disabled="busy" title="向下移" @click="nudgeSelected(0, 1)">
                ↓
              </NButton>
              <NButton size="tiny" secondary :disabled="busy" @click="rotateSelected">
                <span class="i-carbon-rotate-clockwise mr-1" />旋转
              </NButton>
              <NButton v-if="!selectedItem.isNew && isDirtyItem(selectedItem)" size="tiny" secondary :disabled="busy" @click="revertSelected">
                还原
              </NButton>
              <NButton size="tiny" type="error" secondary :disabled="busy" @click="removeSelected">
                收纳
              </NButton>
            </div>
          </div>

          <div v-if="selectedItemOwnedSkins.length" class="room-skin-strip">
            <span class="room-muted shrink-0">已收集皮肤：</span>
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
        </div>
      </div>

      <!-- 右侧物料托盘：未摆家具 / 已收集皮肤 -->
      <aside class="room-tray">
        <div class="room-tray__tabs">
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
            <EmptyState v-if="!filteredTrayFurnitures.length" bare title="暂无未摆家具" description="可先选中房间家具点「收纳」或扩建解锁更多家具" icon="i-carbon-box" />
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
                width="34"
                height="34"
                class="room-tray__icon"
              >
              <div class="min-w-0 flex-1 text-left">
                <strong class="block truncate text-xs text-[var(--ui-ink)]">{{ row.name }}</strong>
                <span class="room-muted">{{ row.type }} · 余 {{ row.count }}</span>
              </div>
            </button>
          </template>
          <template v-else>
            <EmptyState v-if="!filteredTraySkins.length" bare title="暂无已收集皮肤" description="获取家具皮肤后可在此直接点选换装" icon="i-carbon-paint-brush" />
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
                width="34"
                height="34"
                class="room-tray__icon"
              >
              <div class="min-w-0 flex-1 text-left">
                <strong class="block truncate text-xs text-[var(--ui-ink)]">{{ sk.name }}</strong>
                <span class="room-muted">{{ sk.type }} · +{{ sk.score }} 分</span>
              </div>
            </button>
          </template>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.room-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}

.room-head {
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

.room-beta-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.35;
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-primary) 30%, transparent);
}

.room-head__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.room-muted {
  margin: 0;
  font-size: 12px;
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

.room-preview-bar,
.room-mode-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 12px;
  border: 1px solid var(--ui-selected-border);
  background: var(--ui-selected-bg);
  font-size: 13px;
  color: var(--ui-ink);
}

.room-preview-bar {
  justify-content: flex-start;
}

.room-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 16px;
  align-items: start;
}

.room-stage-col {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.room-stage-box {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--glass-border);
  border-radius: 16px;
  background: var(--ui-surface-soft);
}

.room-svg {
  display: block;
  width: 100%;
  height: auto;
  user-select: none;
  touch-action: none;
}

.room-svg.is-placing {
  cursor: crosshair;
}

.room-svg.is-dragging {
  cursor: grabbing;
}

.room-wall {
  stroke: var(--ui-border);
  stroke-width: 1;
}

.room-wall--left {
  fill: color-mix(in srgb, var(--ui-surface-strong) 84%, var(--ui-primary) 6%);
}

.room-wall--right {
  fill: color-mix(in srgb, var(--ui-surface) 90%, var(--ui-primary) 4%);
}

.room-floor-base {
  fill: color-mix(in srgb, var(--ui-bg-soft) 92%, transparent);
  stroke: var(--ui-border);
  stroke-width: 1.2;
}

.room-floor-tile {
  fill: color-mix(in srgb, var(--ui-primary) 10%, var(--ui-surface) 90%);
  stroke: color-mix(in srgb, var(--ui-border) 55%, transparent);
  stroke-width: 0.6;
}

.room-grid-line {
  stroke: color-mix(in srgb, var(--ui-border) 55%, transparent);
  stroke-width: 0.7;
  pointer-events: none;
}

.room-ghost.is-valid {
  fill: color-mix(in srgb, var(--ui-primary) 34%, transparent);
  stroke: var(--ui-primary);
  stroke-width: 1.8;
  pointer-events: none;
}

.room-ghost.is-invalid {
  fill: color-mix(in srgb, var(--ui-danger) 30%, transparent);
  stroke: var(--ui-danger);
  stroke-width: 1.8;
  pointer-events: none;
}

.room-item-group {
  cursor: grab;
}

.room-item-footprint {
  fill: color-mix(in srgb, var(--ui-primary) 14%, transparent);
  stroke: color-mix(in srgb, var(--ui-primary) 45%, transparent);
  stroke-width: 1;
  transition: fill 0.15s ease, stroke 0.15s ease;
}

.room-item-group:hover .room-item-footprint,
.room-item-group.is-selected .room-item-footprint {
  fill: color-mix(in srgb, var(--ui-primary) 32%, transparent);
  stroke: var(--ui-primary);
  stroke-width: 2;
}

.room-item-group.is-dirty .room-item-footprint {
  stroke-dasharray: 4 2;
}

.room-item-group.is-skin-target .room-item-footprint {
  fill: color-mix(in srgb, var(--ui-warning) 32%, transparent);
  stroke: var(--ui-warning);
  stroke-width: 2;
}

.room-item-footprint.is-conflict {
  fill: color-mix(in srgb, var(--ui-danger) 30%, transparent) !important;
  stroke: var(--ui-danger) !important;
  stroke-width: 2 !important;
}

.room-item-sprite {
  pointer-events: none;
  filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.18));
}

.room-item-fallback {
  fill: var(--ui-primary);
  opacity: 0.7;
  pointer-events: none;
}

.room-inspector {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.room-inspector__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.room-inspector__icon {
  border-radius: 10px;
  background: var(--ui-bg-soft);
  object-fit: contain;
  flex-shrink: 0;
}

.room-inspector__btns {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.room-skin-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--ui-border);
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
  max-height: 540px;
}

.room-tray__tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.room-tray__tab {
  padding: 6px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-600, 600);
  cursor: pointer;
}

.room-tray__tab.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-ink);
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
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  min-height: 160px;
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

  .room-tray {
    max-height: 360px;
  }
}
</style>
