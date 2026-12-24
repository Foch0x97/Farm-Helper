<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { computed } from 'vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import SpendingLimitsForm from './SpendingLimitsForm.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false })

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
  <div v-if="embedded" class="ranch-embedded">
    <section class="ranch-split">
      <div class="ranch-split__aside">
        <div class="ranch-split__title">
          集市兑换
        </div>
      </div>
      <div class="ranch-split__main">
        <div class="ranch-toggle-row">
          <BaseSwitch v-model="auto.ranch_market_all_goods" label="每轮兑换所有符合条件的商品" />
          <BaseSwitch v-model="auto.ranch_market_ticket" label="允许使用金券兑换" />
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
      </div>
    </section>

    <section class="ranch-split">
      <div class="ranch-split__aside">
        <div class="ranch-split__title">
          罐头限额
        </div>
      </div>
      <div class="ranch-split__main">
        <div class="ranch-toggle-row">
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
      </div>
    </section>
  </div>

  <template v-else>
    <StrategySettingsCard
      collapsible
      title="集市兑换与消费限额"
      icon="i-carbon-shopping-cart"
      :summary="auto.ranch_market_budget_enabled ? '已开启限额' : (auto.ranch_market_all_goods ? '全商品兑换' : '常规兑换')"
      :summary-active="!!(auto.ranch_market_budget_enabled || auto.ranch_market_all_goods)"
    >
      <div class="ranch-toggle-row">
        <BaseSwitch v-model="auto.ranch_market_all_goods" label="每轮兑换所有符合条件的商品" />
        <BaseSwitch v-model="auto.ranch_market_ticket" label="允许使用金券兑换" />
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
        <div class="ranch-toggle-row">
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
      </div>
    </StrategySettingsCard>
  </template>
</template>

<style scoped>
.ranch-embedded {
  display: flex;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}

.ranch-split {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 10px 20px;
  padding: 16px 0;
  align-items: start;
}

.ranch-split:first-child {
  padding-top: 4px;
}

.ranch-split + .ranch-split {
  border-top: 1px solid var(--ui-border);
}

.ranch-split__aside {
  min-width: 0;
}

.ranch-split__title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ui-ink);
}

.ranch-split__desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-muted);
}

.ranch-split__main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.ranch-toggle-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 28px;
}

.ranch-toggle-row :deep(.base-switch) {
  width: auto;
  gap: 10px;
}

.ranch-inline-cap {
  max-width: 260px;
}

.ranch-can-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.ranch-can-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr));
  gap: 12px;
  min-width: 0;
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
  font-size: 13.5px;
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

@media (max-width: 820px) {
  .ranch-split {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

@media (max-width: 560px) {
  .ranch-can-card__fields,
  .ranch-can-card__fields.is-three {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
