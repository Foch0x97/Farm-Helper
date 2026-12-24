<script setup lang="ts">
withDefaults(defineProps<{
  collapsible?: boolean
  title: string
  icon: string
  tone?: 'green' | 'blue' | 'violet' | 'amber'
  description?: string
  summary?: string
  summaryActive?: boolean
}>(), { tone: 'green', summary: '', summaryActive: false })
</script>

<template>
  <component :is="collapsible ? 'details' : 'section'" class="strategy-card farm-card rounded-2xl p-4 space-y-4" :class="[`strategy-card--${tone}`, { 'strategy-card--collapsible': collapsible }]">
    <component :is="collapsible ? 'summary' : 'header'" class="strategy-card__heading flex items-center gap-3">
      <span class="strategy-card__icon h-9 w-9 flex shrink-0 items-center justify-center rounded-lg" aria-hidden="true">
        <span class="text-xl" :class="icon" />
      </span>
      <div class="min-w-0 flex-1">
        <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
          {{ title }}
        </h4>
        <p v-if="description" class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          {{ description }}
        </p>
      </div>
      <span v-if="collapsible && summary" class="strategy-card__pill" :class="{ 'is-active': summaryActive }">
        {{ summary }}
      </span>
      <slot v-else name="actions" />
    </component>
    <div class="min-w-0 space-y-4">
      <slot />
    </div>
  </component>
</template>

<style scoped>
.strategy-card {
  --strategy-accent: #34845c;
  --strategy-icon: #246a47;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  border-color: var(--ui-border) !important;
  padding: 24px;
}

.strategy-card:hover,
.strategy-card:focus-within {
  border-color: var(--ui-border-strong) !important;
}

.strategy-card--blue {
  --strategy-accent: #5081c0;
  --strategy-icon: #315e9c;
}

.strategy-card--violet {
  --strategy-accent: #8a70c0;
  --strategy-icon: #6948a8;
}

.strategy-card--amber {
  --strategy-accent: #b78339;
  --strategy-icon: #85561a;
}

.strategy-card__icon {
  color: var(--strategy-icon);
  background-color: color-mix(in srgb, var(--strategy-accent) 13%, transparent);
}

:global(.dark) .strategy-card__icon {
  color: color-mix(in srgb, var(--strategy-accent) 56%, white);
  background-color: color-mix(in srgb, var(--strategy-accent) 22%, transparent);
}

.strategy-card--collapsible {
  padding: 24px 28px;
}
.strategy-card--collapsible .strategy-card__heading {
  position: relative;
  min-height: 36px;
  padding-right: 28px;
  cursor: pointer;
  list-style: none;
}
.strategy-card__heading::-webkit-details-marker {
  display: none;
}
.strategy-card__heading:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 6px;
  border-radius: 4px;
}
.strategy-card__pill {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
.strategy-card__pill.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}
.strategy-card--collapsible .strategy-card__heading::after {
  content: '＋';
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  color: var(--ui-muted);
  font-size: 20px;
  line-height: 1;
}
.strategy-card--collapsible[open] .strategy-card__heading::after {
  content: '−';
}
@media (max-width: 1023px) {
  .strategy-card--collapsible {
    padding: 18px;
  }
}
@media (max-width: 639px) {
  .strategy-card--collapsible {
    padding: 16px;
    border-radius: 14px;
  }
}
</style>
