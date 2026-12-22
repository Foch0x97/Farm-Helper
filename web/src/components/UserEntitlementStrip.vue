<script setup lang="ts">
import { useNow } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useUserStore } from '@/stores/user'
import { formatUserEntitlement } from '@/utils/user-entitlement'

const { variant = 'sidebar' } = defineProps<{
  variant?: 'sidebar' | 'header' | 'modal'
}>()

const emit = defineEmits<{
  redeem: []
}>()

const userStore = useUserStore()
const accountStore = useAccountStore()
const { accounts } = storeToRefs(accountStore)
const now = useNow({ interval: 60_000 })

const summary = computed(() => formatUserEntitlement({
  expiresAt: userStore.userInfo?.expiresAt,
  accountLimit: userStore.userInfo?.accountLimit,
  accountCount: accounts.value.length,
}, now.value.getTime()))

const toneClass = computed(() => `is-${summary.value.overallTone}`)
</script>

<template>
  <button
    v-if="variant === 'sidebar'"
    type="button"
    class="entitlement-sidebar"
    :class="toneClass"
    :aria-label="summary.ariaLabel"
    :title="`${summary.expiryFullText} · 点击兑换卡密`"
    @click="emit('redeem')"
  >
    <span class="entitlement-sidebar__head">
      <span class="entitlement-sidebar__title">套餐与额度</span>
      <span class="entitlement-sidebar__cta">
        <span class="i-carbon-ticket" aria-hidden="true" />
        <span>兑换卡密</span>
      </span>
    </span>
    <span class="entitlement-sidebar__grid">
      <span class="entitlement-cell">
        <span class="entitlement-cell__label">有效期</span>
        <span class="entitlement-cell__value" :class="`is-${summary.expiryTone}`">
          {{ summary.expiryLabel }}
        </span>
        <span class="entitlement-cell__sub">{{ summary.expirySubtext }}</span>
      </span>
      <span class="entitlement-cell">
        <span class="entitlement-cell__label">账号额度</span>
        <span class="entitlement-cell__value" :class="`is-${summary.quotaTone}`">
          {{ summary.quotaText }}
        </span>
        <span class="entitlement-cell__sub">{{ summary.quotaSubtext }}</span>
      </span>
    </span>
  </button>

  <button
    v-else-if="variant === 'header'"
    type="button"
    class="entitlement-pill"
    :class="toneClass"
    :aria-label="summary.ariaLabel"
    :title="`${summary.expiryFullText} · 点击兑换卡密`"
    @click="emit('redeem')"
  >
    <span class="entitlement-pill__icon i-carbon-ticket" aria-hidden="true" />
    <span class="entitlement-pill__metric" :class="`is-${summary.expiryTone}`">{{ summary.expiryLabel }}</span>
    <span class="entitlement-pill__divider" aria-hidden="true" />
    <span class="entitlement-pill__metric" :class="`is-${summary.quotaTone}`">额度 {{ summary.quotaText }}</span>
  </button>

  <dl v-else class="entitlement-modal" :class="toneClass">
    <div class="entitlement-modal__item">
      <dt class="entitlement-modal__label">
        有效期
      </dt>
      <dd class="entitlement-modal__value" :class="`is-${summary.expiryTone}`">
        {{ summary.expiryLabel }}
      </dd>
      <dd class="entitlement-modal__sub">
        {{ summary.expiryFullText === summary.expiryLabel ? summary.expirySubtext : summary.expiryFullText }}
      </dd>
    </div>
    <div class="entitlement-modal__item">
      <dt class="entitlement-modal__label">
        账号额度
      </dt>
      <dd class="entitlement-modal__value" :class="`is-${summary.quotaTone}`">
        {{ summary.quotaText }}
      </dd>
      <dd class="entitlement-modal__sub">
        {{ summary.quotaSubtext }}
      </dd>
    </div>
  </dl>
</template>

<style scoped>
.entitlement-sidebar {
  width: 100%;
  margin-top: 8px;
  padding: 8px 10px 9px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.entitlement-sidebar:hover {
  border-color: var(--ui-primary-border, var(--ui-primary));
  background: color-mix(in srgb, var(--ui-primary-soft) 55%, var(--ui-surface-solid));
}

.entitlement-sidebar:focus-visible,
.entitlement-pill:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.entitlement-sidebar.is-warning {
  border-color: rgba(217, 119, 6, 0.34);
  background: color-mix(in srgb, rgba(245, 158, 11, 0.1) 60%, var(--ui-surface-solid));
}

.entitlement-sidebar.is-danger {
  border-color: rgba(220, 38, 38, 0.36);
  background: color-mix(in srgb, rgba(220, 38, 38, 0.08) 65%, var(--ui-surface-solid));
}

.entitlement-sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.entitlement-sidebar__title {
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
}

.entitlement-sidebar__cta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
}

.entitlement-sidebar__grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: 8px;
  align-items: start;
}

.entitlement-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.entitlement-cell + .entitlement-cell {
  padding-left: 8px;
  border-left: 1px solid var(--ui-border);
}

.entitlement-cell__label {
  color: var(--ui-muted);
  font-size: 10px;
  line-height: 1.3;
}

.entitlement-cell__value {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entitlement-cell__sub {
  color: var(--ui-muted);
  font-size: 10px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entitlement-pill {
  min-height: 32px;
  max-width: 100%;
  padding: 5px 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.entitlement-pill:hover {
  border-color: var(--ui-primary-border, var(--ui-primary));
  background: color-mix(in srgb, var(--ui-primary-soft) 50%, var(--ui-surface-solid));
}

.entitlement-pill.is-warning {
  border-color: rgba(217, 119, 6, 0.36);
  background: color-mix(in srgb, rgba(245, 158, 11, 0.1) 65%, var(--ui-surface-solid));
}

.entitlement-pill.is-danger {
  border-color: rgba(220, 38, 38, 0.38);
  background: color-mix(in srgb, rgba(220, 38, 38, 0.1) 65%, var(--ui-surface-solid));
}

.entitlement-pill__icon {
  flex: none;
  font-size: 14px;
  color: var(--ui-primary);
}

.entitlement-pill__metric {
  min-width: 0;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.entitlement-pill__divider {
  width: 1px;
  height: 11px;
  flex: none;
  background: var(--ui-border);
}

.entitlement-modal {
  margin: 0;
  padding: 10px 12px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-bg-soft);
}

.entitlement-modal.is-warning {
  border-color: rgba(217, 119, 6, 0.34);
}

.entitlement-modal.is-danger {
  border-color: rgba(220, 38, 38, 0.36);
}

.entitlement-modal__item {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.entitlement-modal__item + .entitlement-modal__item {
  padding-left: 12px;
  border-left: 1px solid var(--ui-border);
}

.entitlement-modal__label {
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.3;
}

.entitlement-modal__value {
  margin: 0;
  color: var(--ui-ink);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}

.entitlement-modal__sub {
  margin: 0;
  color: var(--ui-muted);
  font-size: 11px;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  word-break: break-word;
}

.is-warning.entitlement-cell__value,
.is-warning.entitlement-pill__metric,
.is-warning.entitlement-modal__value {
  color: #b45309;
}

.is-danger.entitlement-cell__value,
.is-danger.entitlement-pill__metric,
.is-danger.entitlement-modal__value {
  color: #b91c1c;
}

:global(.dark) .is-warning.entitlement-cell__value,
:global(.dark) .is-warning.entitlement-pill__metric,
:global(.dark) .is-warning.entitlement-modal__value {
  color: #fbbf24;
}

:global(.dark) .is-danger.entitlement-cell__value,
:global(.dark) .is-danger.entitlement-pill__metric,
:global(.dark) .is-danger.entitlement-modal__value {
  color: #f87171;
}

@media (prefers-reduced-motion: reduce) {
  .entitlement-sidebar,
  .entitlement-pill {
    transition: none;
  }
}
</style>
