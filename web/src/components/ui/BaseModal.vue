<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'

defineProps<{
  show: boolean
  title?: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

function handleShowChange(visible: boolean) {
  if (!visible)
    emit('close')
}
</script>

<template>
  <NModal
    :show="show"
    mask-closable
    close-on-esc
    :auto-focus="false"
    @update:show="handleShowChange"
  >
    <NCard
      class="base-modal-card"
      role="dialog"
      aria-modal="true"
      closable
      :bordered="false"
      :title="title || ''"
      size="medium"
      @close="emit('close')"
    >
      <slot />
    </NCard>
  </NModal>
</template>

<style scoped>
.base-modal-card {
  width: min(520px, calc(100vw - 32px));
  border-radius: var(--ui-radius-card, 20px);
}
</style>
