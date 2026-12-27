<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import api from '@/api'

interface OpRow {
  key: string
  label: string
  icon?: string
  image?: string
  count: number
}

interface DayPoint {
  day: string
  label: string
  currency: number
  count: number
}

const props = withDefaults(defineProps<{
  space: 'farm' | 'ranch'
  accountId: string
  online: boolean
  operations: OpRow[]
  todayCurrencyDelta?: number
}>(), {
  todayCurrencyDelta: 0,
})

const viewMode = ref<'actions' | 'trend'>('actions')
const trendMetric = ref<'currency' | 'count'>('currency')
const loadingTrend = ref(false)
const rawPoints = ref<DayPoint[]>([])
const hovered = ref<{ idx: number, x: number, y: number, label: string, valueText: string } | null>(null)
const trendWrapRef = ref<HTMLElement | null>(null)
const chartWidth = ref(720)
const chartHeight = ref(208)
useResizeObserver(trendWrapRef, (entries) => {
  const rect = entries[0]?.contentRect
  if (!rect)
    return
  if (rect.width > 120) {
    const nextW = Math.round(rect.width)
    if (Math.abs(nextW - chartWidth.value) >= 2)
      chartWidth.value = nextW
  }
  if (rect.height > 120) {
    const nextH = Math.round(Math.min(520, Math.max(168, rect.height)))
    if (Math.abs(nextH - chartHeight.value) >= 2)
      chartHeight.value = nextH
  }
})
const gradId = computed(() => `ov-area-grad-${props.space}`)

const currencyId = computed(() => props.space === 'ranch' ? 1007 : 1001)
const currencyUnit = computed(() => props.space === 'ranch' ? '金券' : '金币')

const normalizedOps = computed(() => {
  const fallback: OpRow[] = props.space === 'ranch'
    ? [
        { key: 'harvest', label: '收获', image: '/nav-icons/op-egg.svg', count: 0 },
        { key: 'produce', label: '生产', image: '/nav-icons/op-produce.svg', count: 0 },
        { key: 'helpFarming', label: '帮忙', image: '/activity-assets/friend-recall/icon.png', count: 0 },
        { key: 'steal', label: '偷取', image: '/nav-icons/op-steal.svg', count: 0 },
      ]
    : [
        { key: 'harvest', label: '收获', image: '/nav-icons/op-harvest.svg', count: 0 },
        { key: 'farming', label: '务农', image: '/game-config/seed_images_named/seed_images/10007.png', count: 0 },
        { key: 'fertilize', label: '施肥', image: '/game-config/seed_images_named/seed_images/80001.png', count: 0 },
        { key: 'plant', label: '种植', image: '/nav-icons/farm-land.svg', count: 0 },
        { key: 'steal', label: '偷菜', image: '/nav-icons/op-steal.svg', count: 0 },
        { key: 'helpFarming', label: '帮务农', image: '/activity-assets/friend-recall/icon.png', count: 0 },
        { key: 'taskClaim', label: '任务', image: '/nav-icons/op-task.svg', count: 0 },
        { key: 'sell', label: '出售', image: '/game-config/seed_images_named/seed_images/1001.png', count: 0 },
      ]
  if (!props.operations.length)
    return fallback
  return props.operations.map(item => ({
    ...item,
    count: Number.isFinite(Number(item.count)) ? Math.max(0, Number(item.count)) : 0,
  }))
})

const totalOps = computed(() => normalizedOps.value.reduce((sum, item) => sum + item.count, 0))
const maxOpCount = computed(() => Math.max(1, ...normalizedOps.value.map(item => item.count)))

function formatDateKey(date: Date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function buildRecentDays(): Array<{ day: string, label: string }> {
  const result: Array<{ day: string, label: string }> = []
  const now = new Date()
  for (let offset = 6; offset >= 0; offset--) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)
    result.push({
      day: formatDateKey(dt),
      label: offset === 0 ? '今日' : `${dt.getMonth() + 1}/${dt.getDate()}`,
    })
  }
  return result
}

const seedZeroPoints = () => buildRecentDays().map(d => ({ ...d, currency: 0, count: 0 }))

watch(
  [() => props.accountId, () => props.space, currencyId],
  async ([id], _, onCleanup) => {
    hovered.value = null
    const days = buildRecentDays()
    if (!id) {
      rawPoints.value = seedZeroPoints()
      loadingTrend.value = false
      return
    }
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    loadingTrend.value = true
    try {
      const settled = await Promise.allSettled(
        days.map(d =>
          api.get('/api/account-ledger', {
            headers: { 'x-account-id': id },
            params: { day: d.day },
            signal: controller.signal,
            skipErrorToast: true,
          }),
        ),
      )
      if (controller.signal.aborted)
        return
      rawPoints.value = settled.map((res, idx) => {
        const meta = days[idx]!
        if (res.status !== 'fulfilled' || !res.value?.data?.ok)
          return { ...meta, currency: 0, count: 0 }
        const entries: any[] = Array.isArray(res.value.data.data?.entries) ? res.value.data.data.entries : []
        let income = 0
        for (const entry of entries) {
          for (const row of entry.income || []) {
            if (Number(row.id) === currencyId.value)
              income += Number(row.count) || 0
          }
        }
        return { ...meta, currency: Math.max(0, Math.round(income)), count: entries.length }
      })
    }
    catch {
      if (!controller.signal.aborted)
        rawPoints.value = seedZeroPoints()
    }
    finally {
      if (!controller.signal.aborted)
        loadingTrend.value = false
    }
  },
  { immediate: true },
)

const displayPoints = computed<DayPoint[]>(() => {
  const list = rawPoints.value.length ? rawPoints.value : seedZeroPoints()
  return list.map((pt, idx) => {
    if (idx === list.length - 1) {
      return {
        ...pt,
        currency: Math.max(pt.currency, Math.max(0, Math.round(props.todayCurrencyDelta || 0))),
        count: Math.max(pt.count, totalOps.value),
      }
    }
    return pt
  })
})

const hasTrendData = computed(() =>
  displayPoints.value.some(pt => (trendMetric.value === 'currency' ? pt.currency : pt.count) > 0),
)

function formatAxisValue(value: number): string {
  const n = Math.max(0, Math.round(value))
  if (n >= 100_000_000)
    return `${(n / 100_000_000).toFixed(n % 100_000_000 === 0 ? 0 : 1)}亿`
  if (n >= 10_000)
    return `${(n / 10_000).toFixed(n % 10_000 === 0 ? 0 : 1)}万`
  return n.toLocaleString('zh-CN')
}

function niceStep(rawMax: number): number {
  const target = Math.max(1, rawMax) / 3
  const exp = Math.floor(Math.log10(target))
  const mag = 10 ** exp
  const norm = target / mag
  if (norm <= 1)
    return 1 * mag
  if (norm <= 2)
    return 2 * mag
  if (norm <= 2.5)
    return 2.5 * mag
  if (norm <= 5)
    return 5 * mag
  return 10 * mag
}

const chartGeometry = computed(() => {
  const W = Math.max(280, chartWidth.value)
  const H = Math.max(168, chartHeight.value)
  const compact = W < 440
  const padL = compact ? 44 : 56
  const padR = compact ? 16 : 24
  const padT = 26
  const padB = 34
  const values = displayPoints.value.map(p => (trendMetric.value === 'currency' ? p.currency : p.count))
  const rawMax = Math.max(...values, 0)
  const flat = rawMax === 0
  const step = flat ? 10 : niceStep(rawMax)
  const max = flat ? 30 : step * 3
  const min = 0
  const plotW = Math.max(120, W - padL - padR)
  const plotH = H - padT - padB
  const maxIdx = values.reduce((best, val, idx) => (val >= values[best]! ? idx : best), 0)

  const pts = displayPoints.value.map((p, i) => {
    const v = trendMetric.value === 'currency' ? p.currency : p.count
    const x = padL + (i * plotW) / Math.max(1, values.length - 1)
    const y = flat ? H - padB : padT + (1 - (v - min) / (max - min)) * plotH
    const showVal = !flat && v > 0 && (!compact || i === maxIdx || i === values.length - 1)
    return { x, y, v, label: p.label, day: p.day, showVal, valLabel: formatAxisValue(v) }
  })
  let line = `M ${pts[0]!.x} ${pts[0]!.y}`
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!
    const curr = pts[i]!
    const cx = (prev.x + curr.x) / 2
    line += ` C ${cx} ${prev.y}, ${cx} ${curr.y}, ${curr.x} ${curr.y}`
  }
  const area = `${line} L ${pts[pts.length - 1]!.x} ${H - padB} L ${pts[0]!.x} ${H - padB} Z`
  const ticks = [0, 1, 2, 3].map((k) => {
    const value = k * step
    return {
      value,
      label: formatAxisValue(value),
      y: padT + (1 - k / 3) * plotH,
    }
  })
  return { W, H, padL, padR, padT, padB, pts, line, area, ticks }
})

function onPointEnter(pt: { x: number, y: number, v: number, label: string }, idx: number) {
  hovered.value = {
    idx,
    x: pt.x,
    y: pt.y,
    label: pt.label,
    valueText: trendMetric.value === 'currency'
      ? `${pt.v.toLocaleString('zh-CN')} ${currencyUnit.value}`
      : `${pt.v.toLocaleString('zh-CN')} 次`,
  }
}

const barPct = (count: number) => {
  if (count <= 0)
    return 0
  return Math.max(6, Math.round((count / maxOpCount.value) * 100))
}
</script>

<template>
  <section class="ov-module stats-card" aria-label="今日统计与趋势">
    <header class="ov-module__head">
      <div class="ov-module__title-group">
        <h2>今日统计与趋势</h2>
        <span class="ov-module__meta" :class="{ 'is-live': online }">
          <i class="ov-status-dot" :class="{ 'is-live': online }" aria-hidden="true" />
          {{ online ? `今日累计 ${totalOps} 次` : '离线 · 待同步' }}
        </span>
      </div>
      <div class="stats-head__controls">
        <div v-if="viewMode === 'trend'" v-liquid-pill="'999px'" class="mini-seg" role="tablist" aria-label="趋势指标">
          <button
            type="button"
            role="tab"
            :aria-selected="trendMetric === 'currency'"
            :class="{ 'is-active': trendMetric === 'currency' }"
            @click="trendMetric = 'currency'"
          >
            {{ currencyUnit }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="trendMetric === 'count'"
            :class="{ 'is-active': trendMetric === 'count' }"
            @click="trendMetric = 'count'"
          >
            次数
          </button>
        </div>
        <div v-liquid-pill="'999px'" class="mini-seg" role="tablist" aria-label="统计视图">
          <button
            type="button"
            role="tab"
            :aria-selected="viewMode === 'actions'"
            :class="{ 'is-active': viewMode === 'actions' }"
            @click="viewMode = 'actions'"
          >
            动作分布
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="viewMode === 'trend'"
            :class="{ 'is-active': viewMode === 'trend' }"
            @click="viewMode = 'trend'"
          >
            近 7 日趋势
          </button>
        </div>
      </div>
    </header>

    <div v-if="viewMode === 'actions'" class="ops-bars-band" :class="{ 'is-four': normalizedOps.length <= 4 }">
      <div v-for="op in normalizedOps" :key="op.key" class="op-bar-cell">
        <div class="op-bar-row__top">
          <span class="op-bar-row__label">
            <span v-if="op.image" class="ov-row__chip">
              <img :src="op.image" alt="" width="18" height="18" loading="lazy">
            </span>
            <span v-else-if="op.icon" :class="op.icon" aria-hidden="true" />
            <span>{{ op.label }}</span>
          </span>
          <strong>{{ op.count.toLocaleString('zh-CN') }}</strong>
        </div>
        <div class="ov-bar-track" aria-hidden="true">
          <i :style="{ width: `${barPct(op.count)}%` }" />
        </div>
      </div>
    </div>

    <div v-else class="trend-wrap" @mouseleave="hovered = null">
      <div ref="trendWrapRef" class="trend-svg-stage">
        <svg
          class="trend-svg"
          width="100%"
          height="100%"
          :viewBox="`0 0 ${chartGeometry.W} ${chartGeometry.H}`"
          preserveAspectRatio="none"
          role="img"
          :aria-label="`近 7 日${trendMetric === 'currency' ? currencyUnit : '动作次数'}趋势图`"
        >
        <defs>
          <linearGradient :id="gradId" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--ui-primary-fill)" stop-opacity="0.3" />
            <stop offset="100%" stop-color="var(--ui-primary-fill)" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <g v-for="tick in chartGeometry.ticks" :key="tick.value">
          <line
            :x1="chartGeometry.padL"
            :y1="tick.y"
            :x2="chartGeometry.W - chartGeometry.padR"
            :y2="tick.y"
            stroke="var(--glass-border)"
            :stroke-dasharray="tick.value === 0 ? undefined : '4 4'"
          />
          <text
            :x="chartGeometry.padL - 8"
            :y="tick.y + 4"
            text-anchor="end"
            fill="var(--ui-muted)"
            font-size="11"
            class="trend-axis-label"
          >{{ tick.label }}</text>
        </g>
        <line
          v-if="hovered"
          :x1="hovered.x"
          :y1="chartGeometry.padT"
          :x2="hovered.x"
          :y2="chartGeometry.H - chartGeometry.padB"
          stroke="var(--ui-primary)"
          stroke-opacity="0.35"
          stroke-dasharray="3 3"
        />
        <path :d="chartGeometry.area" :fill="`url(#${gradId})`" />
        <path
          :d="chartGeometry.line"
          fill="none"
          stroke="var(--ui-primary-fill)"
          stroke-width="2.5"
          stroke-linecap="round"
        />
        <g v-for="(pt, idx) in chartGeometry.pts" :key="pt.day">
          <text
            v-if="pt.showVal && hovered?.idx !== idx"
            :x="pt.x"
            :y="Math.max(13, pt.y - 10)"
            text-anchor="middle"
            fill="var(--ui-muted)"
            font-size="11"
            class="trend-value-label"
          >{{ pt.valLabel }}</text>
          <circle
            class="trend-point"
            :cx="pt.x"
            :cy="pt.y"
            :r="hovered?.idx === idx ? 6.5 : 4.5"
            fill="var(--ui-surface-strong)"
            stroke="var(--ui-primary-fill)"
            stroke-width="2.5"
            @mouseenter="onPointEnter(pt, idx)"
          />
          <circle
            class="trend-hit"
            :cx="pt.x"
            :cy="pt.y"
            r="14"
            fill="transparent"
            @mouseenter="onPointEnter(pt, idx)"
          />
          <text
            :x="pt.x"
            :y="chartGeometry.H - 10"
            text-anchor="middle"
            fill="var(--ui-muted)"
            font-size="11.5"
          >{{ pt.label }}</text>
        </g>
      </svg>

        <div
          v-if="hovered"
          class="trend-tooltip"
          :style="{ left: `${(hovered.x / chartGeometry.W) * 100}%`, top: `${Math.max(8, (hovered.y / chartGeometry.H) * 100 - 16)}%` }"
        >
          <span>{{ hovered.label }}</span>
          <strong>{{ hovered.valueText }}</strong>
        </div>
      </div>

      <p v-if="!loadingTrend && !hasTrendData" class="trend-empty-caption">
        暂无近 7 日收支记录，账号运行后自动汇总
      </p>
    </div>
  </section>
</template>

<style scoped src="@/styles/overview-modules.css"></style>
<style scoped>
.stats-head__controls {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.mini-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: var(--ui-bg-soft);
}

.mini-seg > button {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: var(--fw-500);
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

@media (hover: hover) and (pointer: fine) {
  .mini-seg > button:hover:not(.is-active):not([aria-selected='true']):not(:disabled) {
    color: var(--ui-ink);
    background: rgba(255, 255, 255, 0.34);
  }
  :global(.dark) .mini-seg > button:hover:not(.is-active):not([aria-selected='true']):not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
  }
}

.mini-seg > button.is-active {
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
  font-weight: var(--fw-600);
  box-shadow: inset 0 0 0 1px var(--ui-selected-border), var(--ui-selected-shadow);
}

.ops-bars-band {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: minmax(58px, 1fr);
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.op-bar-cell {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 7px;
  padding: 10px 15px;
  border-bottom: 1px solid var(--ui-border);
}

.op-bar-cell:nth-child(even) {
  border-left: 1px solid var(--ui-border);
}

.op-bar-cell:last-child,
.op-bar-cell:nth-last-child(2):nth-child(odd) {
  border-bottom: 0;
}

@container widget (max-width: 400px) {
  .ops-bars-band {
    grid-template-columns: minmax(0, 1fr);
    grid-auto-rows: minmax(50px, 1fr);
  }
  .op-bar-cell:nth-child(even) {
    border-left: 0;
  }
  .op-bar-cell:nth-last-child(2):nth-child(odd) {
    border-bottom: 1px solid var(--ui-border);
  }
}

@container widget (min-width: 880px) {
  .ops-bars-band:not(.is-four) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-auto-rows: minmax(68px, 1fr);
  }
  .ops-bars-band:not(.is-four) .op-bar-cell {
    border-left: 1px solid var(--ui-border);
    border-bottom: 1px solid var(--ui-border);
  }
  .ops-bars-band:not(.is-four) .op-bar-cell:nth-child(4n + 1) {
    border-left: 0;
  }
  .ops-bars-band:not(.is-four) .op-bar-cell:nth-last-child(-n + 4) {
    border-bottom: 0;
  }
}

@container widget (min-width: 1320px) {
  .ops-bars-band.is-four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    grid-auto-rows: minmax(84px, 1fr);
  }
  .ops-bars-band.is-four .op-bar-cell {
    border-left: 1px solid var(--ui-border);
    border-bottom: 0;
  }
  .ops-bars-band.is-four .op-bar-cell:first-child {
    border-left: 0;
  }
}

@media (max-width: 639px) {
  .ops-bars-band {
    grid-template-columns: minmax(0, 1fr);
  }
  .op-bar-cell:nth-child(even) {
    border-left: 0;
  }
  .op-bar-cell:nth-last-child(2):nth-child(odd) {
    border-bottom: 1px solid var(--ui-border);
  }
}

.op-bar-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.op-bar-row__label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted);
}

.op-bar-row__top strong {
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-700);
  font-variant-numeric: tabular-nums;
}

.trend-wrap {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  min-height: 224px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-soft);
}

.trend-svg-stage {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  min-height: 192px;
  max-height: 520px;
}

.trend-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  overflow: visible;
}

.trend-axis-label,
.trend-value-label {
  font-variant-numeric: tabular-nums;
}

.trend-point,
.trend-hit {
  cursor: pointer;
  transition: r 150ms ease;
}

.trend-tooltip {
  position: absolute;
  transform: translate(-50%, -100%);
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: rgba(var(--glass-rgb, 255, 253, 249), 0.96);
  box-shadow: var(--ui-shadow-md);
  font-size: 12px;
  white-space: nowrap;
}

.trend-tooltip span {
  color: var(--ui-muted);
}

.trend-tooltip strong {
  color: var(--ui-ink);
  font-variant-numeric: tabular-nums;
}

.trend-empty-caption {
  margin: 4px 0 0;
  text-align: center;
  font-size: 12px;
  color: var(--ui-muted);
}
</style>
