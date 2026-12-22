<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { computed } from 'vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import SpendingLimitsForm from './SpendingLimitsForm.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

const auto = defineModel<AutomationConfig>({ required: true })
const currencies = [{ id: '7002', name: '粑粑' }, { id: '1007', name: '金券' }, { id: '1008', name: '松果' }]
const suffix: Record<string, string> = { 7002: 'poop', 1007: 'ticket', 1008: 'pinecone' }
function amounts(kind: 'daily' | 'keep') {
  return computed({
    get: () => Object.fromEntries(currencies.map(row => [row.id, Number((auto.value as any)[`ranch_market_${kind}_${suffix[row.id]}`] || 0)])),
    set: (values: Record<string, number>) => {
      for (const row of currencies) (auto.value as any)[`ranch_market_${kind}_${suffix[row.id]}`] = Number(values[row.id] || 0)
    },
  })
}
const limits = amounts('daily')
const reserves = amounts('keep')
const kinds = [{ key: 'normal', name: '普通罐头' }, { key: 'organic', name: '有机罐头' }]
const fields = [
  { key: 'daily', suffix: 'minutes', label: '每日使用上限（分钟）' },
  { key: 'keep', suffix: 'minutes', label: '桶内保留（分钟）' },
  { key: 'keep', suffix: 'items', label: '库存保留（个）' },
]
function setNumber(key: string, value: string | number | undefined) {
  (auto.value as any)[key] = Math.max(0, Math.min(1_000_000_000, Math.trunc(Number(value) || 0)))
}
</script>

<template>
  <StrategySettingsCard collapsible title="集市兑换与消费限额" icon="i-carbon-shopping-cart">
    <div class="grid gap-3 md:grid-cols-2">
      <div class="configuration-switch">
        <BaseSwitch v-model="auto.ranch_market_all_goods" label="每轮兑换所有符合条件的商品" />
      </div>
      <div class="configuration-switch">
        <BaseSwitch v-model="auto.ranch_market_ticket" label="允许使用金券兑换" />
      </div>
      <BaseInput
        v-if="auto.ranch_market_all_goods"
        :model-value="Number(auto.ranch_market_per_goods || 1)"
        type="number"
        :min="1"
        label="每件商品每轮兑换份数"
        @update:model-value="auto.ranch_market_per_goods = Math.max(1, Math.min(1_000_000_000, Math.trunc(Number($event) || 1)))"
      />
    </div>
    <SpendingLimitsForm v-model:enabled="auto.ranch_market_budget_enabled" v-model:limits="limits" v-model:reserves="reserves" :currencies="currencies" />
  </StrategySettingsCard>
  <StrategySettingsCard collapsible title="罐头使用与保留" icon="i-carbon-time" tone="amber">
    <div class="configuration-switch">
      <BaseSwitch v-model="auto.ranch_can_limits_enabled" label="限制每日罐头使用时长" />
    </div>
    <section v-for="kind in kinds" :key="kind.key" class="space-y-3">
      <h5 class="font-semibold">
        {{ kind.name }}
      </h5>
      <div class="grid gap-3 md:grid-cols-3">
        <BaseInput v-for="field in fields" :key="field.key + field.suffix" :model-value="Number((auto as any)[`ranch_can_${field.key}_${kind.key}_${field.suffix}`] || 0)" type="number" :min="0" :label="`${kind.name}${field.label}`" :disabled="field.key === 'daily' && !auto.ranch_can_limits_enabled" @update:model-value="setNumber(`ranch_can_${field.key}_${kind.key}_${field.suffix}`, $event)" />
      </div>
    </section>
    <p class="feature-muted text-xs">
      普通与有机罐头沿用各自的使用时机。按实际回执累计使用时长；预算不够完成一个目标时跳过该目标。
    </p>
  </StrategySettingsCard>
</template>
