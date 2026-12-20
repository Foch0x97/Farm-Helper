<script setup lang="ts">
import type { Ref } from 'vue'
import { inject, ref } from 'vue'

const target = inject<Ref<HTMLElement | null>>('page-footer-target', ref(null))
</script>

<template>
  <Teleport :to="target || 'body'" :disabled="!target">
    <div class="settings-save-bar" role="region" aria-label="保存设置">
      <slot />
    </div>
  </Teleport>
</template>

<style scoped>
.settings-save-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
  width: 100%;
  max-width: 1320px;
  margin-inline: auto;
}
@media (max-width: 600px) {
  .settings-save-bar {
    gap: 8px;
  }
  .settings-save-bar :deep(button) {
    flex: 1;
    min-height: 44px;
  }
}
</style>
