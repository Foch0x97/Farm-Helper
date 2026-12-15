<script setup lang="ts">
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import { travelAsset } from '@/utils/travel-assets'

defineProps<{ rewards: any[], state: string }>()
</script>

<template>
  <div class="journey-rewards">
    <div v-if="rewards.length" class="journey-rewards__items">
      <div v-for="(reward, index) in rewards" :key="reward.id || index" class="journey-rewards__item">
        <CommerceItemImage :src="reward.image || travelAsset(reward.travelIcon)" :alt="reward.name || ''" size="sm" />
        <span class="journey-rewards__name">{{ reward.name || `道具 ${reward.id}` }} ×{{ Number(reward.count || 0).toLocaleString('zh-CN') }}</span>
      </div>
    </div>
    <span class="journey-rewards__state">{{ state }}</span>
  </div>
</template>

<style scoped>
.journey-rewards {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}
.journey-rewards__items {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-width: 0;
}
.journey-rewards__item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.journey-rewards__name {
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-ink);
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.journey-rewards__state {
  color: var(--ui-muted);
  font-size: 12px;
}
</style>
