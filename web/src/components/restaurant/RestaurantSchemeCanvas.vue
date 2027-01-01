<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ensureRestaurantStaticCatalog, useRestaurantStore } from '@/stores/restaurant'
import {
  computeGridMetrics,
  computeSpriteMetrics,
  DOOR_BASE_ID,
  FLOOR_BASE_ID,
  isSpriteFlipped,
  MIN_FLOOR_COORD,
  projectIso,
  resolveFurnitureSpec,
  STAGE_H,
  STAGE_W,
  validateRoomPathing,
  WALL_BASE_ID,
} from '@/utils/restaurant-room-engine'

export interface SchemeRenderItem {
  itemId: number
  zoneId: number
  x: number
  y: number
  direction: number
  skinId?: number
}

type RenderTuple = [number, number, number, number, number]

const props = withDefaults(defineProps<{
  width: number
  height: number
  items?: SchemeRenderItem[]
  renderTiles?: RenderTuple[]
  previewSvg?: string
  layerMode?: 'full' | 'rugs' | 'pathing'
  compact?: boolean
}>(), {
  layerMode: 'full',
  compact: false,
})

const restaurantStore = useRestaurantStore()
const catalogReady = ref(Boolean(restaurantStore.catalog))
const failedIcons = ref<Record<string, boolean>>({})

onMounted(async () => {
  if (!restaurantStore.catalog) {
    await ensureRestaurantStaticCatalog()
    catalogReady.value = Boolean(restaurantStore.catalog)
  }
})

const normalizedItems = computed<SchemeRenderItem[]>(() => {
  if (props.items?.length)
    return props.items
  if (props.renderTiles?.length) {
    return props.renderTiles.map(t => ({
      itemId: Number(t[0] || 0),
      zoneId: Number(t[1] || 102),
      x: Number(t[2] || 3),
      y: Number(t[3] || 3),
      direction: Math.max(1, Math.min(4, Number(t[4] || 1))),
    })).filter(i => i.itemId > 0)
  }
  return []
})

const canRenderSprites = computed(() => normalizedItems.value.length > 0 && catalogReady.value)
const catalogFurnitureMap = computed(() => restaurantStore.catalog?.furniture)
const emptyCfgMap = new Map<number, any>()

const roomW = computed(() => Math.max(12, Math.min(22, Math.round(Number(props.width) || 12))))
const roomH = computed(() => Math.max(12, Math.min(22, Math.round(Number(props.height) || 12))))

// 与 RestaurantRoomEditor.vue 保持 100% 相同的坐标系与朝向
const grid = computed(() => computeGridMetrics(
  { x: MIN_FLOOR_COORD + roomW.value - 1, y: MIN_FLOOR_COORD + roomH.value - 1 },
  [{ item_id: FLOOR_BASE_ID, cellCount: roomW.value * roomH.value }],
  [],
  emptyCfgMap,
  catalogFurnitureMap.value,
))

function diamondPoints(x: number, y: number, inset = 0): string {
  const g = grid.value
  const p = projectIso(g, x, y)
  const tw = g.tw - inset
  const th = g.th - inset / 2
  return `${p.x},${p.y - th} ${p.x + tw},${p.y} ${p.x},${p.y + th} ${p.x - tw},${p.y}`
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

const floorIcon = computed(() => restaurantStore.furnitureIcon(FLOOR_BASE_ID))
const wallIcon = computed(() => restaurantStore.furnitureIcon(WALL_BASE_ID))

const floorCells = computed(() => {
  const g = grid.value
  const fs = (2 * g.tw + 0.8) / 122
  const size = 128 * fs
  const cells: Array<{ key: string, x: number, y: number, points: string, imgX: number, imgY: number, imgSize: number }> = []
  for (let y = MIN_FLOOR_COORD; y <= g.rows; y++) {
    for (let x = MIN_FLOOR_COORD; x <= g.cols; x++) {
      const p = projectIso(g, x, y)
      cells.push({ key: `${x}-${y}`, x, y, points: diamondPoints(x, y), imgX: p.x - 63 * fs, imgY: p.y - 63.5 * fs, imgSize: size })
    }
  }
  return cells
})

const wallTiles = computed(() => {
  const g = grid.value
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

const sceneSprites = computed(() => {
  const list: Array<{ key: string, itemId: number, icon: string, style: Record<string, string | number>, imgStyle: Record<string, string>, faded: boolean, zIndex: number }> = []
  const all: SchemeRenderItem[] = [...normalizedItems.value]
  // 默认门（8,2,1）与出餐台（x=6, y=3..maxY）补齐实景表现
  const hasDoor = all.some(i => Math.floor((i.itemId - 18000000) / 10000) === 6)
  if (!hasDoor)
    all.push({ itemId: DOOR_BASE_ID, zoneId: 105, x: 8, y: 2, direction: 1 })
  const hasCounter = all.some(i => Math.floor((i.itemId - 18000000) / 10000) === 3)
  if (!hasCounter) {
    for (let y = MIN_FLOOR_COORD; y <= MIN_FLOOR_COORD + roomH.value - 1; y++)
      all.push({ itemId: 18030001, zoneId: 103, x: 6, y, direction: 1 })
  }

  for (let idx = 0; idx < all.length; idx++) {
    const item = all[idx]!
    const spec = resolveFurnitureSpec(item.itemId, emptyCfgMap, catalogFurnitureMap.value)
    if (spec.typeCode === 4 || spec.typeCode === 5)
      continue
    const icon = item.skinId
      ? (restaurantStore.skinIcon(item.skinId, item.itemId) || restaurantStore.furnitureIcon(item.itemId))
      : restaurantStore.furnitureIcon(item.itemId)
    if (!icon)
      continue
    const m = computeSpriteMetrics(spec, item, grid.value)
    const flipped = isSpriteFlipped(spec, item.zoneId, item.direction)
    const faded = props.layerMode === 'rugs' && [1, 2, 9].includes(spec.typeCode)
    list.push({
      key: `${item.itemId}-${item.x}-${item.y}-${idx}`,
      itemId: item.itemId,
      icon,
      zIndex: m.zIndex,
      faded,
      style: {
        left: `${m.leftPct}%`,
        top: `${m.topPct}%`,
        width: `${m.widthPct}%`,
        zIndex: m.zIndex,
        '--anchor-y': m.anchorY,
      } as Record<string, string | number>,
      imgStyle: {
        transform: flipped ? 'scaleX(-1)' : 'none',
      },
    })
  }
  return list.sort((a, b) => a.zIndex - b.zIndex)
})

const pathingOverlay = computed(() => {
  if (props.layerMode !== 'pathing' || !normalizedItems.value.length)
    return null
  const report = validateRoomPathing(
    normalizedItems.value.map((i, idx) => ({
      key: `p-${idx}`,
      instanceId: 0,
      itemId: i.itemId,
      level: 1,
      zoneId: i.zoneId,
      x: i.x,
      y: i.y,
      direction: i.direction,
      skinId: 0,
      isNew: false,
      removed: false,
      orig: null,
    })),
    grid.value,
    emptyCfgMap,
    catalogFurnitureMap.value,
  )
  const doorPt = projectIso(grid.value, 8, 3)
  const pickupPt = projectIso(grid.value, 7, 4)
  return {
    waiter: [...report.waiterCells].map(k => {
      const [x, y] = k.split(',').map(Number)
      return { k, points: diamondPoints(x!, y!, 1) }
    }),
    guest: [...report.guestCells].filter(k => !report.waiterCells.has(k)).map(k => {
      const [x, y] = k.split(',').map(Number)
      return { k, points: diamondPoints(x!, y!, 1) }
    }),
    door: { x: doorPt.x, y: doorPt.y, points: diamondPoints(8, 3, 1.5) },
    pickup: { x: pickupPt.x, y: pickupPt.y, points: diamondPoints(7, 4, 1.5) },
  }
})
</script>

<template>
  <div class="rsc-root" :class="{ 'is-compact': compact }">
    <div v-if="canRenderSprites" class="rsc-stage">
      <svg :viewBox="`0 0 ${STAGE_W} ${STAGE_H}`" class="rsc-svg" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="rsc-wl" x1="0" y1="0" x2="0.2" y2="1">
            <stop offset="0%" stop-color="#c9d5b8" />
            <stop offset="100%" stop-color="#9cb18d" />
          </linearGradient>
          <linearGradient id="rsc-wr" x1="0" y1="0" x2="0.2" y2="1">
            <stop offset="0%" stop-color="#b4c4a2" />
            <stop offset="100%" stop-color="#8aa27b" />
          </linearGradient>
          <linearGradient id="rsc-fl" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#f9edd3" />
            <stop offset="100%" stop-color="#edd9b1" />
          </linearGradient>
        </defs>

        <polygon :points="walls.left" fill="url(#rsc-wl)" stroke="rgba(96, 118, 86, 0.45)" stroke-width="1.2" />
        <polygon :points="walls.right" fill="url(#rsc-wr)" stroke="rgba(96, 118, 86, 0.45)" stroke-width="1.2" />
        <polygon :points="walls.floorOutline" fill="url(#rsc-fl)" />

        <g v-if="wallIcon">
          <image
            v-for="t in wallTiles.left" :key="t.key" :href="wallIcon"
            :x="t.x" :y="t.y" :width="t.size" :height="t.size" preserveAspectRatio="none"
          />
          <image
            v-for="t in wallTiles.right" :key="t.key" :href="wallIcon"
            :x="t.x" :y="t.y" :width="t.size" :height="t.size" transform="scale(-1, 1)" preserveAspectRatio="none"
          />
          <polygon :points="walls.right" fill="rgba(48, 34, 20, 0.08)" pointer-events="none" />
        </g>

        <g v-if="floorIcon">
          <image
            v-for="c in floorCells" :key="c.key" :href="floorIcon"
            :x="c.imgX" :y="c.imgY" :width="c.imgSize" :height="c.imgSize" preserveAspectRatio="none"
          />
        </g>

        <g v-if="pathingOverlay" pointer-events="none">
          <polygon v-for="c in pathingOverlay.waiter" :key="`w-${c.k}`" :points="c.points" fill="rgba(16, 185, 129, 0.34)" />
          <polygon v-for="c in pathingOverlay.guest" :key="`g-${c.k}`" :points="c.points" fill="rgba(59, 130, 246, 0.32)" />
          <polygon :points="pathingOverlay.door.points" fill="rgba(245, 158, 11, 0.42)" stroke="#d97706" stroke-width="1.4" />
          <polygon :points="pathingOverlay.pickup.points" fill="rgba(16, 185, 129, 0.42)" stroke="#059669" stroke-width="1.4" />
        </g>
      </svg>

      <div
        v-for="sp in sceneSprites"
        :key="sp.key"
        class="rsc-sprite"
        :class="{ 'is-faded': sp.faded }"
        :style="sp.style"
      >
        <img
          v-if="!failedIcons[sp.key]"
          :src="sp.icon"
          :style="sp.imgStyle"
          alt=""
          draggable="false"
          @error="failedIcons = { ...failedIcons, [sp.key]: true }"
        >
      </div>
    </div>
    <div v-else-if="previewSvg" class="rsc-fallback-svg" v-html="previewSvg" />
    <div v-else class="rsc-empty">
      暂无布局预览
    </div>
  </div>
</template>

<style scoped>
.rsc-root {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.rsc-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 920 / 560;
  pointer-events: none;
  user-select: none;
}

.rsc-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.rsc-sprite {
  position: absolute;
  transform: translate(-50%, var(--anchor-y, -85%));
}

.rsc-sprite.is-faded {
  opacity: 0.14;
}

.rsc-sprite img {
  display: block;
  width: 100%;
  height: auto;
  pointer-events: none;
}

.rsc-root:not(.is-compact) .rsc-sprite img {
  filter: drop-shadow(0 2px 3px rgba(34, 24, 12, 0.18));
}

.rsc-fallback-svg {
  width: 100%;
  aspect-ratio: 920 / 560;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rsc-fallback-svg :deep(svg) {
  width: 100%;
  height: 100%;
  display: block;
}

.rsc-empty {
  width: 100%;
  aspect-ratio: 920 / 560;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--ui-muted);
}
</style>
