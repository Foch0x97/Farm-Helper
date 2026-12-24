<script setup lang="ts">
const {
  backLabel = '返回农场活动',
  icon = '',
  title = '',
  subtitle = '',
  showRefresh = false,
  loading = false,
  refreshDisabled = false,
} = defineProps<{
  backLabel?: string
  icon?: string
  title?: string
  subtitle?: string
  showRefresh?: boolean
  loading?: boolean
  refreshDisabled?: boolean
}>()

const emit = defineEmits<{
  back: []
  refresh: []
}>()
</script>

<template>
  <header class="activity-back-bar">
    <div class="activity-back-bar__lead">
      <div v-if="icon || title || subtitle" class="activity-back-bar__identity">
        <img v-if="icon" :src="icon" alt="" width="34" height="34" class="activity-back-bar__icon">
        <div class="activity-back-bar__heading">
          <h2 v-if="title" class="activity-back-bar__title">
            {{ title }}
          </h2>
          <p v-if="subtitle" class="activity-back-bar__subtitle">
            {{ subtitle }}
          </p>
        </div>
      </div>
    </div>

    <div class="activity-back-bar__actions">
      <slot name="actions" />
      <button
        v-if="showRefresh"
        type="button"
        class="activity-refresh-btn"
        :disabled="loading || refreshDisabled"
        title="刷新活动数据"
        aria-label="刷新活动数据"
        @click="emit('refresh')"
      >
        <span class="i-carbon-renew" :class="{ 'animate-spin': loading }" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="activity-back-btn"
        :aria-label="backLabel"
        @click="emit('back')"
      >
        <span class="activity-back-btn__icon i-carbon-arrow-left" aria-hidden="true" />
        <span class="activity-back-btn__text">{{ backLabel }}</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.activity-back-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 12px 16px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-sm);
}

.activity-back-bar__lead {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  min-width: 0;
  flex: 1;
}

.activity-back-bar__identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.activity-back-bar__icon {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  object-fit: contain;
}

.activity-back-bar__heading {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
}

.activity-back-bar__title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ui-ink);
  line-height: 1.3;
}

.activity-back-bar__subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.activity-back-bar__actions {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-left: auto;
}

.activity-refresh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex: none;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 15px;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    color 150ms ease,
    border-color 150ms ease,
    background-color 150ms ease;
}

.activity-refresh-btn:hover:not(:disabled) {
  color: var(--ui-ink);
  border-color: var(--ui-border-strong);
  background: var(--ui-surface);
}

.activity-refresh-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.activity-refresh-btn:focus-visible,
.activity-back-btn:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.activity-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  min-height: 34px;
  padding: 0 14px 0 11px;
  border: 1px solid color-mix(in srgb, var(--ui-primary) 28%, var(--ui-border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-primary) 10%, var(--ui-surface));
  color: var(--ui-primary);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.activity-back-btn:hover {
  background: color-mix(in srgb, var(--ui-primary) 16%, var(--ui-surface));
  border-color: color-mix(in srgb, var(--ui-primary) 46%, var(--ui-border));
}

.activity-back-btn__icon {
  font-size: 15px;
  flex: none;
}

@media (max-width: 560px) {
  .activity-back-bar {
    padding: 10px 12px;
  }

  .activity-back-bar__title {
    font-size: 16px;
  }
}
</style>
