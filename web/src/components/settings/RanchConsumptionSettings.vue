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

const canKinds = [
  { key: 'normal', name: '普通罐头', tone: 'amber' },
  { key: 'organic', name: '有机罐头', tone: 'green' },
] as const

function setNumber(key: string, value: string | number | undefined) {
  (auto.value as any)[key] = Math.max(0, Math.min(1_000_000_000, Math.trunc(Number(value) || 0)))
}
</script>

<template>
  <StrategySettingsCard
    collapsible
    title="集市兑换与消费限额"
    icon="i-carbon-shopping-cart"
    :summary="auto.ranch_market_budget_enabled ? '已开启限额' : (auto.ranch_market_all_goods ? '全商品兑换' : '常规兑换')"
    :summary-active="!!(auto.ranch_market_budget_enabled || auto.ranch_market_all_goods)"
  >
    <div class="ranch-consume-grid">
      <div class="configuration-switch">
        <BaseSwitch v-model="auto.ranch_market_all_goods" label="每轮兑换所有符合条件的商品" />
      </div>
      <div class="configuration-switch">
        <BaseSwitch v-model="auto.ranch_market_ticket" label="允许使用金券兑换" />
      </div>
    </div>
    <div v-if="auto.ranch_market_all_goods" class="ranch-inline-cap">
      <BaseInput
        :model-value="Number(auto.ranch_market_per_goods || 1)"
        type="number"
        inputmode="numeric"
        :min="1"
        label="每件商品每轮兑换份数"
        @update:model-value="auto.ranch_market_per_goods = Math.max(1, Math.min(1_000_000_000, Math.trunc(Number($event) || 1)))"
      />
    </div>
    <SpendingLimitsForm v-model:enabled="auto.ranch_market_budget_enabled" v-model:limits="limits" v-model:reserves="reserves" :currencies="currencies" />
  </StrategySettingsCard>

  <StrategySettingsCard
    collapsible
    title="罐头使用与保留"
    icon="i-carbon-time"
    tone="amber"
    :summary="auto.ranch_can_limits_enabled ? '按日限时长' : '不限每日时长'"
    :summary-active="!!auto.ranch_can_limits_enabled"
  >
    <div class="ranch-can-panel">
      <div class="ranch-can-toggle">
        <BaseSwitch v-model="auto.ranch_can_limits_enabled" label="限制每日罐头使用时长" />
      </div>

      <div class="ranch-can-cards">
        <section v-for="kind in canKinds" :key="kind.key" class="ranch-can-card">
          <header class="ranch-can-card__head">
            <span class="ranch-can-dot" :class="`ranch-can-dot--${kind.tone}`" aria-hidden="true" />
            <strong>{{ kind.name }}</strong>
          </header>
          <div class="ranch-can-card__fields" :class="{ 'is-three': auto.ranch_can_limits_enabled }">
            <BaseInput
              v-if="auto.ranch_can_limits_enabled"
              :model-value="Number((auto as any)[`ranch_can_daily_${kind.key}_minutes`] || 0)"
              type="number"
              inputmode="numeric"
              :min="0"
              label="每日上限（分钟）"
              @update:model-value="setNumber(`ranch_can_daily_${kind.key}_minutes`, $event)"
            />
            <BaseInput
              :model-value="Number((auto as any)[`ranch_can_keep_${kind.key}_minutes`] || 0)"
              type="number"
              inputmode="numeric"
              :min="0"
              label="桶内保留（分钟）"
              @update:model-value="setNumber(`ranch_can_keep_${kind.key}_minutes`, $event)"
            />
            <BaseInput
              :model-value="Number((auto as any)[`ranch_can_keep_${kind.key}_items`] || 0)"
              type="number"
              inputmode="numeric"
              :min="0"
              label="库存保留（个）"
              @update:model-value="setNumber(`ranch_can_keep_${kind.key}_items`, $event)"
            />
          </div>
        </section>
      </div>

      <p class="feature-muted m-0 text-xs">
        普通与有机罐头沿用各自的使用时机。按实际回执累计使用时长；预算不够完成一个目标时跳过该目标。
      </p>
    </div>
  </StrategySettingsCard>
</template>

<style scoped>
.ranch-consume-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 10px 16px;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}

.ranch-consume-grid :deep(.base-switch) {
  min-width: 0;
}

.ranch-consume-grid :deep(.base-switch__label) {
  min-width: 0;
  overflow-wrap: anywhere;
}

.ranch-consume-grid :deep(.n-switch) {
  flex-shrink: 0;
}

.ranch-inline-cap {
  max-width: 320px;
}

.ranch-can-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.ranch-can-toggle {
  display: flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  padding: 10px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.ranch-can-toggle :deep(.base-switch) {
  width: 100%;
  min-width: 0;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 12px;
}

.ranch-can-toggle :deep(.base-switch__label) {
  min-width: 0;
  text-align: left;
  overflow-wrap: anywhere;
}

.ranch-can-toggle :deep(.n-switch) {
  flex-shrink: 0;
}

.ranch-can-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
  gap: 12px;
}

.ranch-can-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface);
  min-width: 0;
}

.ranch-can-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--ui-ink);
}

.ranch-can-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}

.ranch-can-dot--amber {
  background: #c9812e;
}
.ranch-can-dot--green {
  background: #34845c;
}

.ranch-can-card__fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.ranch-can-card__fields.is-three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

@media (max-width: 640px) {
  .ranch-can-card__fields,
  .ranch-can-card__fields.is-three {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
