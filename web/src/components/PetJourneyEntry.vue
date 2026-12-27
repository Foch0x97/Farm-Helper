<script setup lang="ts">
import { computed, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'

const emit = defineEmits<{
  available: [value: boolean]
  period: [value: { startTime: number, endTime: number }]
}>()
const { data: pass, loading, error, errorCode, load } = useAccountResource<any>('/api/activity-center/travel/pass')
const visible = computed(() => !!pass.value?.tiers?.length)
const suppressedError = computed(() => ['TRAVEL_ACTIVITY_NOT_OPEN', 'ACCOUNT_OFFLINE', '1000026'].includes(errorCode.value))
const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const displayId = computed(() => String(pass.value?.groupId || pass.value?.activityId || '2026122500'))
const periodText = computed(() => {
  const begin = Number(pass.value?.beginTime || 0)
  const end = Number(pass.value?.endTime || 0)
  if (begin > 0 && end > 0)
    return `${dateFormatter.format(begin * 1000)} - ${dateFormatter.format(end * 1000)}`
  if (end > 0)
    return `${dateFormatter.format(end * 1000)} 结束`
  return '活动时间待定'
})
watch(visible, value => emit('available', value), { immediate: true })
watch(pass, (value) => {
  const startTime = Number(value?.beginTime || 0) * 1000
  const endTime = Number(value?.endTime || 0) * 1000
  emit('period', { startTime, endTime })
}, { immediate: true })
</script>

<template>
  <RouterLink v-if="visible" to="/activity?activity=pet-journey" class="activity-entry activity-entry--supported journey-entry" :title="`川蜀纪行 · 编号 ${displayId}`">
    <span class="activity-entry__icon"><img src="/activity-assets/chuanshu/journey-icon.png" alt="" width="36" height="36" style="object-fit: contain"></span>
    <span class="activity-entry__body">
      <span class="activity-entry__head">
        <strong>川蜀纪行</strong>
        <span class="activity-entry__status">进行中</span>
      </span>
      <span class="activity-entry__meta">
        <span class="activity-entry__period">{{ periodText }}</span>
      </span>
    </span>
    <span class="activity-entry__action">查看详情 <span class="i-carbon-arrow-right" /></span>
  </RouterLink>
  <div v-else-if="error && !suppressedError" class="journey-unavailable" role="status">
    川蜀纪行状态暂未获取（{{ error }}）。<BaseButton variant="text" :loading="loading" @click="load">
      重试
    </BaseButton>
  </div>
</template>

<style scoped>
.journey-entry {
  text-decoration: none;
}

.journey-entry :deep(.activity-entry__meta small),
.journey-entry .activity-entry__meta small {
  font-variant-numeric: tabular-nums;
}

.journey-unavailable {
  font-size: 13px;
  color: var(--ui-muted);
}
</style>
