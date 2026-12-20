<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

defineProps<{ currencies: Array<{ id: string, name: string }>, label?: string }>()
const enabled = defineModel<boolean>('enabled', { default: false })
const limits = defineModel<Record<string, number>>('limits', { default: () => ({}) })
const reserves = defineModel<Record<string, number>>('reserves', { default: () => ({}) })
function update(target: 'limits' | 'reserves', id: string, value: string | number | undefined) {
  const amount = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(Number(value) || 0)))
  if (target === 'limits')
    limits.value = { ...limits.value, [id]: amount }
  else reserves.value = { ...reserves.value, [id]: amount }
}
</script>

<template>
  <div class="space-y-3">
    <div class="configuration-switch">
      <BaseSwitch v-model="enabled" :label="label || '限制每日自动消费预算'" />
    </div>
    <div v-for="currency in currencies" :key="currency.id" class="spending-row">
      <strong>{{ currency.name }}</strong>
      <BaseInput type="number" :min="0" :disabled="!enabled" :model-value="limits[currency.id] || 0" :label="`${currency.name}每日预算`" @update:model-value="update('limits', currency.id, $event)" />
      <BaseInput type="number" :min="0" :model-value="reserves[currency.id] || 0" :label="`${currency.name}保留余额`" @update:model-value="update('reserves', currency.id, $event)" />
    </div>
    <p class="feature-muted text-xs">
      开启预算限制后，0 表示不自动消费该货币。每日按游戏日结算，重启后继续累计。
    </p>
  </div>
</template>

<style scoped>
.spending-row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  align-items: end;
}
.spending-row > strong {
  align-self: center;
}
@media (max-width: 560px) {
  .spending-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .spending-row > strong {
    grid-column: 1 / -1;
  }
}
</style>
