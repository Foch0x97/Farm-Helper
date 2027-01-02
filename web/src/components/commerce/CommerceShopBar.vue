<script setup lang="ts">
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'

// 农牧餐三空间共用的商店面板头（以餐厅商店为基准）：左侧标题与说明/状态，右侧货币余额胶囊与动作/刷新。
withDefaults(defineProps<{
  title?: string
  subtitle?: string
  status?: string
  statusTone?: 'muted' | 'violet' | 'warning'
  statusIcon?: string
  currencies?: Array<{ id: number | string, name: string, image: string, amount: number | null, displayAmount?: string }>
  loading?: boolean
  disabled?: boolean
  refreshLabel?: string
  showRefresh?: boolean
}>(), {
  title: '',
  subtitle: '',
  status: '',
  statusTone: 'muted',
  statusIcon: 'i-carbon-time',
  currencies: () => [],
  loading: false,
  disabled: false,
  refreshLabel: '刷新',
  showRefresh: true,
})

defineEmits<{ refresh: [] }>()
</script>

<template>
  <header class="shop-panel__head">
    <div class="shop-panel__title">
      <h3 v-if="title">
        {{ title }}
      </h3>
      <p v-if="subtitle" class="shop-muted">
        {{ subtitle }}
      </p>
      <p v-if="status" class="shop-status" :class="`is-${statusTone}`">
        <span :class="statusIcon" aria-hidden="true" />
        <span>{{ status }}</span>
      </p>
    </div>

    <div class="shop-panel__end">
      <div v-if="currencies.length" class="shop-balances">
        <span
          v-for="currency in currencies"
          :key="currency.id"
          class="shop-balance-chip"
          :title="`${currency.name}：${currency.displayAmount ?? (currency.amount === null ? '余额未确认' : currency.amount.toLocaleString('zh-CN'))}`"
        >
          <CommerceItemImage :src="currency.image" :alt="currency.name" size="sm" />
          <span>{{ currency.name }} {{ currency.displayAmount ?? (currency.amount === null ? '--' : currency.amount.toLocaleString('zh-CN')) }}</span>
        </span>
      </div>
      <slot name="actions" />
      <RefreshButton v-if="showRefresh" icon-only :loading="loading" :disabled="disabled" :title="refreshLabel" @click="$emit('refresh')" />
    </div>
  </header>
</template>

<style scoped>
.shop-status {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 5px;
  margin: 0;
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
  font-variant-numeric: tabular-nums;
}

.shop-status span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shop-status.is-violet {
  color: var(--ui-violet);
  font-weight: var(--fw-600, 600);
}

.shop-status.is-warning {
  color: var(--ui-warning);
  font-weight: var(--fw-600, 600);
}
</style>
