<script setup lang="ts">
import type { Ref } from 'vue'
import { inject, ref } from 'vue'

const target = inject<Ref<HTMLElement | null>>('page-footer-target', ref(null))
</script>

<template>
  <Teleport :to="target || 'body'" :disabled="!target">
    <div v-liquid-glass class="settings-save-bar" role="region" aria-label="保存设置">
      <slot />
    </div>
  </Teleport>
</template>

<style scoped>
.settings-save-bar {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
  width: 100%;
  min-height: 60px;
  max-width: var(--workspace-max-width);
  margin-inline: auto;
  padding: 10px 16px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: transparent;
  pointer-events: auto;
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.8),
    inset 1px 0 0 rgba(255, 255, 255, 0.32),
    inset 0 -1px 0.5px rgba(0, 0, 0, 0.05),
    var(--ui-shadow-md);
}
.settings-save-bar::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  pointer-events: none;
  background:
    linear-gradient(
      180deg,
      rgba(255, 255, 255, 0.28) 0%,
      rgba(255, 255, 255, 0.04) 48%,
      rgba(255, 255, 255, 0.12) 100%
    ),
    var(--chrome-bg);
  backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
  -webkit-backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
}
.settings-save-bar :deep(.base-button),
.settings-save-bar :deep(.n-button) {
  height: 38px !important;
  min-height: 38px !important;
  padding-inline: 16px !important;
  border-radius: 10px !important;
  font-size: 13.5px !important;
}

@media (max-width: 600px) {
  .settings-save-bar {
    gap: 8px;
    min-height: 54px;
    padding: 8px 10px;
    border-radius: 14px;
  }
  .settings-save-bar :deep(button),
  .settings-save-bar :deep(.base-button),
  .settings-save-bar :deep(.n-button) {
    flex: 1;
    height: 38px !important;
    min-height: 38px !important;
    padding-inline: 10px !important;
    font-size: 13px !important;
  }
}
</style>
