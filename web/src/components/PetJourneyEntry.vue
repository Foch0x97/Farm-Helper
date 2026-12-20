<script setup lang="ts">
import { computed, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAccountResource } from '@/composables/useAccountResource'

const emit = defineEmits<{ available: [value: boolean] }>()
const { data: pass, loading, error, load } = useAccountResource<any>('/api/activity-center/travel/pass')
const visible = computed(() => !!pass.value?.tiers?.length)
watch(visible, value => emit('available', value), { immediate: true })
</script>

<template>
  <RouterLink v-if="visible" to="/activity?activity=pet-journey" class="activity-entry activity-entry--supported journey-entry">
    <span class="journey-entry__top"><img src="/activity-assets/chuanshu/journey-icon.png" alt="" width="36" height="36"><span class="journey-entry__status">进行中</span></span>
    <strong>川蜀纪行</strong>
    <span class="journey-entry__period">{{ pass.endTime ? `${new Date(pass.endTime * 1000).toLocaleDateString()} 结束` : '活动时间待定' }}</span>
    <span class="journey-entry__footer"><small>当前进度 {{ pass.progress }}</small><span>查看详情 <span class="i-carbon-arrow-right" /></span></span>
  </RouterLink>
  <div v-else-if="error" class="journey-unavailable" role="status">
    川蜀纪行状态暂未获取。<BaseButton variant="text" :loading="loading" @click="load">
      重试
    </BaseButton>
  </div>
</template>

<style scoped>
.journey-entry {
  text-decoration: none;
}
.journey-entry > strong {
  width: 100%;
  font-size: 17px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.journey-entry__top,
.journey-entry__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.journey-entry__top {
  width: 100%;
  margin-bottom: 17px;
}
.journey-entry__top img {
  object-fit: contain;
}
.journey-entry__status {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
  border-radius: 20px;
  padding: 3px 8px;
  font-size: 11px;
}
.journey-entry__period {
  font-size: 11px;
  color: var(--ui-muted);
  margin-top: 5px;
}
.journey-entry__footer {
  width: 100%;
  padding-top: 15px;
  margin-top: auto;
  font-size: 10px;
  color: var(--ui-muted);
}
.journey-entry__footer > span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.journey-unavailable {
  font-size: 13px;
  color: var(--ui-muted);
}
</style>
