<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

defineProps<{ currencies: Array<{ id: string, name: string }>, label?: string }>()
const enabled = defineModel<boolean>('enabled', { default: false })
const limits = defineModel<Record<string, number>>('limits', { default: () => ({}) })
const reserves = defineModel<Record<string, number>>('reserves', { default: () => ({}) })

const CURRENCY_TONE: Record<string, string> = {
  1001: 'gold',
  1002: 'violet',
  1004: 'blue',
  1007: 'amber',
  1008: 'green',
  7002: 'earth',
}

function update(target: 'limits' | 'reserves', id: string, value: string | number | undefined) {
  const amount = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(Number(value) || 0)))
  if (target === 'limits')
    limits.value = { ...limits.value, [id]: amount }
  else reserves.value = { ...reserves.value, [id]: amount }
}

function currencyStatus(id: string) {
  if (!enabled.value)
    return '不限日额'
  const val = Number(limits.value[id] || 0)
  return val > 0 ? `日限 ${val.toLocaleString('zh-CN')}` : '0 暂停该币'
}
</script>

<template>
  <div class="spending-panel">
    <div class="spending-panel__toggle">
      <BaseSwitch v-model="enabled" :label="label || '限制每日自动消费预算'" />
    </div>

    <div class="spending-cards">
      <section v-for="currency in currencies" :key="currency.id" class="spending-card">
        <header class="spending-card__head">
          <span class="spending-card__name">
            <span class="spending-dot" :class="`spending-dot--${CURRENCY_TONE[currency.id] || 'gold'}`" aria-hidden="true" />
            <strong>{{ currency.name }}</strong>
          </span>
          <span class="spending-card__badge" :class="{ 'is-muted': !enabled || !Number(limits[currency.id] || 0) }">
            {{ currencyStatus(currency.id) }}
          </span>
        </header>
        <div class="spending-card__fields" :class="{ 'is-single': !enabled }">
          <BaseInput
            v-if="enabled"
            type="number"
            inputmode="numeric"
            :min="0"
            :model-value="limits[currency.id] || 0"
            label="每日预算"
            @update:model-value="update('limits', currency.id, $event)"
          />
          <BaseInput
            type="number"
            inputmode="numeric"
            :min="0"
            :model-value="reserves[currency.id] || 0"
            label="保留余额"
            @update:model-value="update('reserves', currency.id, $event)"
          />
        </div>
      </section>
    </div>

    <p class="spending-panel__note">
      {{ enabled ? '开启每日预算限制后，该货币填 0 表示暂不自动消耗；每日按游戏日结算，重启后继续累计。' : '未开启每日预算限制，仅按下方「保留余额」兜底（填 0 表示不保留底线）。' }}
    </p>
  </div>
</template>

<style scoped>
.spending-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}

.spending-panel__toggle {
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

.spending-panel .spending-panel__toggle :deep(.base-switch) {
  width: 100%;
  min-width: 0;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 12px;
}

.spending-panel .spending-panel__toggle :deep(.base-switch__label) {
  min-width: 0;
  margin-right: auto;
  text-align: left;
  overflow-wrap: anywhere;
}

.spending-panel .spending-panel__toggle :deep(.n-switch) {
  flex-shrink: 0;
}

.spending-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(270px, 100%), 1fr));
  gap: 12px;
  min-width: 0;
}

.spending-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface);
  min-width: 0;
}

.spending-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.spending-card__name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--ui-ink);
}

.spending-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
  background: #d4942a;
}

.spending-dot--violet {
  background: #8a68b5;
}
.spending-dot--blue {
  background: #4b83c4;
}
.spending-dot--amber {
  background: #c9812e;
}
.spending-dot--green {
  background: #34845c;
}
.spending-dot--earth {
  background: #8e6c4e;
}

.spending-card__badge {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.spending-card__badge.is-muted {
  color: var(--ui-muted);
  background: var(--ui-surface-soft);
}

.spending-card__fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.spending-card__fields.is-single {
  grid-template-columns: minmax(0, 1fr);
}

.spending-panel__note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
}

@media (max-width: 480px) {
  .spending-card__fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
