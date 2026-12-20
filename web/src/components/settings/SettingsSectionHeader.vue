<script setup lang="ts">
defineProps<{ title: string, icon: string, description?: string, titleId?: string }>()
</script>

<template>
  <div class="settings-section-header">
    <div class="settings-section-header__heading">
      <span class="settings-section-header__icon" :class="icon" aria-hidden="true" />
      <div class="min-w-0">
        <h3 :id="titleId">
          {{ title }}
        </h3>
        <p v-if="description">
          {{ description }}
        </p>
      </div>
    </div>
    <div v-if="$slots.default" class="settings-section-header__actions">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.settings-section-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}
.settings-section-header__heading {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.settings-section-header__icon {
  flex: none;
  width: 20px;
  height: 20px;
  color: var(--ui-primary);
}
.settings-section-header h3 {
  margin: 0;
  color: var(--ui-ink);
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
}
.settings-section-header p {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.6;
}
.settings-section-header__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
