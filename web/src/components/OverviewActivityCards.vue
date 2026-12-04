<script setup lang="ts">
import EmptyState from '@/components/ui/EmptyState.vue'

defineProps<{
  online: boolean
  patrols: Array<{ label: string, icon: string, value: string }>
  operations: Array<{ key: string, label: string, icon?: string, count: number | string }>
}>()
</script>

<template>
  <section class="flex flex-col farm-card rounded-2xl bg-white p-6 shadow-md dark:bg-gray-800">
    <h3 class="mb-4 flex items-center gap-2 text-lg font-display font-medium">
      <span class="i-carbon-time" aria-hidden="true" />下次巡查倒计时
    </h3>
    <div class="flex flex-col justify-center gap-4">
      <div v-for="item in patrols" :key="item.label" class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-gray-700 dark:text-gray-300">
          <span :class="item.icon" class="shrink-0 text-lg" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </div>
        <strong class="whitespace-nowrap text-lg tabular-nums">{{ item.value }}</strong>
      </div>
    </div>
  </section>

  <section class="farm-card rounded-2xl bg-white p-5 shadow-md dark:bg-gray-800">
    <h3 class="mb-3 flex items-center gap-2 text-lg font-display font-medium">
      <span class="i-carbon-chart-column" aria-hidden="true" />今日统计
    </h3>
    <EmptyState
      v-if="!online"
      bare
      title="账号未登录"
      description="启动账号后显示今日收获与互动统计"
      icon="i-carbon-connection-signal-off"
    />
    <div v-else class="grid grid-cols-2 gap-2 2xl:gap-3">
      <div
        v-for="item in operations" :key="item.key"
        class="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-2 transition-transform hover:scale-105 dark:bg-gray-700/30"
      >
        <span class="min-w-0 flex items-center gap-2">
          <span v-if="item.icon" :class="item.icon" class="shrink-0 select-none text-base 2xl:text-lg" aria-hidden="true" />
          <span class="text-xs text-gray-500 2xl:text-sm">{{ item.label }}</span>
        </span>
        <strong class="text-sm tabular-nums 2xl:text-base">{{ item.count }}</strong>
      </div>
    </div>
  </section>
</template>
