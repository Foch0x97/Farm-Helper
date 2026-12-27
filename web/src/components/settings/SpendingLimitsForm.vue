<script setup lang="ts">
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

withDefaults(defineProps<{ currencies: Array<{ id: string, name: string }>, label?: string, compact?: boolean, disabled?: boolean }>(), { compact: false, disabled: false })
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
  <div class="spending-panel" :class="{ 'is-compact': compact, 'is-disabled': disabled }">
    <div class="spending-panel__toggle">
      <BaseSwitch v-model="enabled" :disabled="disabled" :label="label || '限制每日自动消费预算'" />
    </div>

    <!-- 紧凑表格形态（3 列卡片内使用，避免 3 张纵向大卡拉高整行产生留白） -->
    <div v-if="compact" class="spending-table">
      <div class="spending-table__head" aria-hidden="true">
        <span>币种</span>
        <span>每日预算</span>
        <span>保留余额</span>
      </div>
      <div v-for="currency in currencies" :key="currency.id" class="spending-table__row">
        <span class="spending-table__currency">
          <span class="spending-dot" :class="`spending-dot--${CURRENCY_TONE[currency.id] || 'gold'}`" aria-hidden="true" />
          <strong>{{ currency.name }}</strong>
        </span>
        <div class="spending-card__field" :class="{ 'is-dimmed': !enabled }" data-label="每日预算">
          <BaseInput
            type="number"
            inputmode="numeric"
            :min="0"
            :disabled="disabled || !enabled"
            :aria-label="`${currency.name}每日预算`"
            :model-value="limits[currency.id] || 0"
            @update:model-value="update('limits', currency.id, $event)"
          />
        </div>
        <div class="spending-card__field" data-label="保留余额">
          <BaseInput
            type="number"
            inputmode="numeric"
            :min="0"
            :disabled="disabled"
            :aria-label="`${currency.name}保留余额`"
            :model-value="reserves[currency.id] || 0"
            @update:model-value="update('reserves', currency.id, $event)"
          />
        </div>
      </div>
    </div>

    <div v-else class="spending-cards">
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
        <div class="spending-card__fields">
          <div class="spending-card__field" :class="{ 'is-dimmed': !enabled }">
            <BaseInput
              type="number"
              inputmode="numeric"
              :min="0"
              :disabled="disabled || !enabled"
              :model-value="limits[currency.id] || 0"
              label="每日预算"
              @update:model-value="update('limits', currency.id, $event)"
            />
          </div>
          <BaseInput
            type="number"
            inputmode="numeric"
            :min="0"
            :disabled="disabled"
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
  gap: 10px;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  container-type: inline-size;
  transition: opacity 0.16s ease;
}

.spending-panel.is-disabled {
  opacity: 0.52;
}

.spending-table {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
  overflow: hidden;
}

.spending-table__head,
.spending-table__row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  gap: 8px 10px;
  padding: 7px 10px;
}

.spending-table__head {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ui-muted);
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-bg-soft) 60%, transparent);
}

.spending-table__row + .spending-table__row {
  border-top: 1px solid var(--ui-border);
}

.spending-table__currency {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--ui-ink);
  white-space: nowrap;
}

@container (max-width: 380px) {
  .spending-table__head {
    display: none;
  }

  .spending-table__row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .spending-table__currency {
    grid-column: 1 / -1;
  }

  .spending-table__row [data-label]::before {
    content: attr(data-label);
    display: block;
    margin-bottom: 4px;
    font-size: 11.5px;
    color: var(--ui-muted);
  }
}

.spending-panel__toggle {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.spending-panel .spending-panel__toggle :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  min-width: 0;
  gap: 10px;
}

.spending-panel .spending-panel__toggle :deep(.base-switch__label) {
  min-width: 0;
  font-size: 13.5px;
  line-height: 1.38;
  text-align: left;
}

.spending-panel .spending-panel__toggle :deep(.n-switch) {
  flex-shrink: 0;
}

.spending-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 300px));
  gap: 10px;
  min-width: 0;
}

.spending-panel.is-compact .spending-cards {
  grid-template-columns: minmax(0, 1fr);
}

.spending-card__field {
  min-width: 0;
  transition: opacity 0.16s ease;
}

.spending-card__field.is-dimmed {
  opacity: 0.5;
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
