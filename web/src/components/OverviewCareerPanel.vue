<script setup lang="ts">
import type { CareerHarvestSteal as Career } from '@/components/CareerHarvestSteal.vue'
import { computed } from 'vue'

const props = defineProps<{
  career: Career | null | undefined
  title: string
  online?: boolean
}>()

function formatWan(count: number) {
  const wan = Math.max(0, count) / 10000
  const text = wan.toFixed(2).replace(/\.?0+$/, '')
  return `${text}万`
}

const isRanch = computed(() => props.career?.mature !== undefined)

const metrics = computed(() => {
  if (!props.career)
    return []
  const harvest = Math.max(0, Number(props.career.harvest) || 0)
  const steal = Math.max(0, Number(props.career.steal) || 0)
  const mature = Math.max(0, Number(props.career.mature) || 0)
  const ratio = harvest > 0
    ? `${((steal / harvest) * 100).toFixed(1).replace(/\.0$/, '')}%`
    : (isRanch.value ? '—' : (steal > 0 ? '--' : '0%'))

  if (isRanch.value) {
    return [
      { label: '累计产物', value: harvest.toLocaleString('zh-CN'), icon: 'i-farm-egg', title: '牧场生涯累计收获产物' },
      { label: '累计成熟', value: mature.toLocaleString('zh-CN'), icon: 'i-farm-paw', title: '牧场生涯累计成熟次数' },
      { label: '收取好友产物', value: steal.toLocaleString('zh-CN'), icon: 'i-carbon-shopping-bag', title: '牧场生涯收取好友产物' },
      { label: '收偷比', value: ratio, icon: 'i-carbon-chart-relationship', title: '收取好友产物 / 累计产物' },
    ]
  }
  return [
    { label: '生涯收获', value: formatWan(harvest), icon: 'i-carbon-wheat', title: '农场生涯累计收获' },
    { label: '生涯偷菜', value: formatWan(steal), icon: 'i-carbon-run', title: '农场生涯累计偷菜' },
    { label: '收偷比', value: ratio, icon: 'i-carbon-chart-relationship', title: '生涯偷菜 / 生涯收获' },
  ]
})
</script>

<template>
  <section class="ov-module" :aria-label="title">
    <header class="ov-module__head">
      <div class="ov-module__title-group">
        <h2>{{ title }}</h2>
        <span class="ov-module__meta">{{ career ? '累计历史统计' : online ? '同步中' : '离线' }}</span>
      </div>
    </header>
    <div class="ov-module__body">
      <div v-if="career" class="ov-metric-band career-band">
        <div class="ov-metric-cells" :class="{ 'ov-metric-cells--3': !isRanch }">
          <div v-for="stat in metrics" :key="stat.label" class="ov-metric-cell" :title="stat.title">
            <span class="ov-metric-cell__label">
              <span :class="stat.icon" aria-hidden="true" />
              <span>{{ stat.label }}</span>
            </span>
            <strong class="ov-metric-cell__val">{{ stat.value }}</strong>
          </div>
        </div>
      </div>
      <div v-else class="ov-list--framed ov-pane-empty">
        <span class="i-carbon-analytics ov-pane-empty__icon" aria-hidden="true" />
        <strong>{{ online ? '正在同步生涯数据' : '账号未登录' }}</strong>
        <span>上线后展示累计收获与互动摘取统计</span>
      </div>
    </div>
  </section>
</template>

<style scoped src="@/styles/overview-modules.css"></style>
<style scoped>
.career-band {
  flex: 1 1 auto;
}
.career-band .ov-metric-cells {
  flex: 1 1 auto;
}
.career-band .ov-metric-cell {
  padding: 18px 16px;
}
</style>
