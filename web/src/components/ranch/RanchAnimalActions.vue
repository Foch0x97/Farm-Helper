<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import RanchFeedMenu from '@/components/ranch/RanchFeedMenu.vue'

defineProps<{
  buckets: ReadonlyArray<{ id: number, name: string, seconds?: number | string }>
  normalCanUsed: boolean
  cleanHint?: string
  feedHint?: string
  produceHint?: string
  harvestHint?: string
}>()

const emit = defineEmits<{
  clean: []
  feed: [bucketType: 1 | 2, produceAfterFeed: boolean]
  produce: []
  harvest: []
}>()
</script>

<template>
  <div class="ranch-quick-actions">
    <NButton :disabled="!!cleanHint" :title="cleanHint" @click="emit('clean')">
      <span class="i-carbon-clean" aria-hidden="true" />一键清理
    </NButton>
    <RanchFeedMenu :buckets="buckets" :limited-can-used="normalCanUsed" :disabled="!!feedHint" @feed="(type, produce) => emit('feed', type, produce)">
      <NButton aria-haspopup="menu" :disabled="!!feedHint" :title="feedHint">
        <span class="i-carbon-time" aria-hidden="true" />一键喂养
      </NButton>
    </RanchFeedMenu>
    <NButton :disabled="!!produceHint" :title="produceHint" @click="emit('produce')">
      <span class="i-carbon-circle-dash" aria-hidden="true" />一键生产
    </NButton>
    <NButton type="primary" :disabled="!!harvestHint" :title="harvestHint" @click="emit('harvest')">
      <span class="i-carbon-flash" aria-hidden="true" />一键收获
    </NButton>
  </div>
</template>

<style scoped>
.ranch-quick-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ranch-quick-actions :deep(.n-button__content) {
  gap: 4px;
}
</style>
