<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { computed } from 'vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import SpendingLimitsForm from './SpendingLimitsForm.vue'
import StrategySettingsCard from './StrategySettingsCard.vue'

withDefaults(defineProps<{ embedded?: boolean, section?: 'all' | 'market' | 'cans' }>(), { embedded: false, section: 'all' })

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
    <section v-if="section === 'all' || section === 'market'" class="ranch-group">
      <div class="ranch-group__title">
        兑换规则
      </div>
      <div class="ranch-toggle-row">
        <div class="ranch-switch-item">
          <BaseSwitch v-model="auto.ranch_market_all_goods" label="每轮兑换所有符合条件的商品" />
        </div>
        <div class="ranch-switch-item">
          <BaseSwitch v-model="auto.ranch_market_ticket" label="允许使用金券兑换" />
        </div>
      </div>
      <div class="ranch-inline-cap" :class="{ 'is-dimmed': !auto.ranch_market_all_goods }">
        <BaseInput
          :model-value="Number(auto.ranch_market_per_goods || 1)"
          type="number"
          inputmode="numeric"
          :disabled="!auto.ranch_market_all_goods"
          :min="1"
          label="每件商品每轮兑换份数"
          @update:model-value="auto.ranch_market_per_goods = Math.max(1, Math.min(1_000_000_000, Math.trunc(Number($event) || 1)))"
        />
      </div>
      <div class="ranch-group__sub">
        <div class="ranch-group__title">
          消费预算与保留
        </div>
        <SpendingLimitsForm v-model:enabled="auto.ranch_market_budget_enabled" v-model:limits="limits" v-model:reserves="reserves" :currencies="currencies" compact />
      </div>
    </section>

    <section v-if="section === 'all' || section === 'cans'" class="ranch-group">
      <div class="ranch-group__title">
        罐头限额
      </div>
      <div class="ranch-switch-item">
        <BaseSwitch v-model="auto.ranch_can_limits_enabled" label="限制每日罐头使用时长" />
      </div>
      <div class="ranch-can-table">
        <div class="ranch-can-table__head" aria-hidden="true">
          <span>罐头</span>
          <span>每日上限(分)</span>
          <span>桶内保留(分)</span>
          <span>库存保留(个)</span>
        </div>
        <div v-for="kind in canKinds" :key="kind.key" class="ranch-can-table__row">
          <span class="ranch-can-table__name">
            <span class="ranch-can-dot" :class="`ranch-can-dot--${kind.tone}`" aria-hidden="true" />
            <strong>{{ kind.name }}</strong>
          </span>
          <div class="ranch-field-cell" :class="{ 'is-dimmed': !auto.ranch_can_limits_enabled }" data-label="每日上限(分)">
            <BaseInput
              :model-value="Number((auto as any)[`ranch_can_daily_${kind.key}_minutes`] || 0)"
              type="number"
              inputmode="numeric"
              :disabled="!auto.ranch_can_limits_enabled"
              :aria-label="`${kind.name}每日上限（分钟）`"
              :min="0"
              @update:model-value="setNumber(`ranch_can_daily_${kind.key}_minutes`, $event)"
            />
          </div>
          <div class="ranch-field-cell" data-label="桶内保留(分)">
            <BaseInput
              :model-value="Number((auto as any)[`ranch_can_keep_${kind.key}_minutes`] || 0)"
              type="number"
              inputmode="numeric"
              :aria-label="`${kind.name}桶内保留（分钟）`"
              :min="0"
              @update:model-value="setNumber(`ranch_can_keep_${kind.key}_minutes`, $event)"
            />
          </div>
          <div class="ranch-field-cell" data-label="库存保留(个)">
            <BaseInput
              :model-value="Number((auto as any)[`ranch_can_keep_${kind.key}_items`] || 0)"
              type="number"
              inputmode="numeric"
              :aria-label="`${kind.name}库存保留（个）`"
              :min="0"
              @update:model-value="setNumber(`ranch_can_keep_${kind.key}_items`, $event)"
            />
          </div>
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
  gap: 14px;
  min-width: 0;
  container-type: inline-size;
}

.ranch-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.ranch-group + .ranch-group {
  padding-top: 14px;
  border-top: 1px solid var(--ui-border);
}

.ranch-group__sub {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
  min-width: 0;
}

.ranch-group__title {
  font-size: 12.5px;
  font-weight: var(--fw-650);
  color: var(--ui-muted);
  line-height: 1.3;
}

.ranch-toggle-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
}

.ranch-switch-item {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  min-width: 0;
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.ranch-switch-item :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 10px;
}

.ranch-switch-item :deep(.base-switch__label) {
  font-size: 13px;
  line-height: 1.35;
  text-align: left;
}

.ranch-inline-cap,
.ranch-field-cell {
  min-width: 0;
  transition: opacity 0.16s ease;
}

.ranch-inline-cap.is-dimmed,
.ranch-field-cell.is-dimmed {
  opacity: 0.5;
}

.ranch-can-table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  overflow: hidden;
}

.ranch-can-table__head,
.ranch-can-table__row {
  display: grid;
  grid-template-columns: 82px repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
}

.ranch-can-table__head {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ui-muted);
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-bg-soft) 60%, transparent);
}

.ranch-can-table__row + .ranch-can-table__row {
  border-top: 1px solid var(--ui-border);
}

.ranch-can-table__name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ui-ink);
  white-space: nowrap;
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
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
}

.ranch-can-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  min-width: 0;
}

.ranch-can-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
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
  gap: 8px 10px;
}

.ranch-can-card__fields.is-three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

@container (max-width: 440px) {
  .ranch-toggle-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .ranch-can-card__fields.is-three {
    grid-template-columns: minmax(0, 1fr);
  }

  .ranch-can-table__head {
    display: none;
  }

  .ranch-can-table__row {
    grid-template-columns: minmax(0, 1fr);
  }

  .ranch-can-table__row [data-label]::before {
    content: attr(data-label);
    display: block;
    margin-bottom: 4px;
    font-size: 11.5px;
    color: var(--ui-muted);
  }
}
</style>
