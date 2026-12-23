<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { nextTick, watch } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  show: boolean
  title?: string
  message?: string
  confirmText?: string
  cancelText?: string
  type?: 'danger' | 'primary'
  isAlert?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

let previousFocus: HTMLElement | null = null

watch(() => props.show, async (visible, wasVisible) => {
  if (visible && !wasVisible) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  else if (!visible && wasVisible) {
    const target = previousFocus
    previousFocus = null
    await nextTick()
    if (target && target.isConnected && (document.activeElement === document.body || !document.activeElement)) {
      target.focus({ preventScroll: true })
    }
  }
})

function handleShowChange(show: boolean) {
  if (!show && !props.loading)
    emit('cancel')
}
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading"
    :close-on-esc="!loading"
    :auto-focus="false"
    class="confirm-modal-host"
    @update:show="handleShowChange"
  >
    <NCard
      class="confirm-card"
      role="dialog"
      aria-modal="true"
      :bordered="false"
      :title="title || '确认操作'"
      size="medium"
    >
      <div class="confirm-card__body">
        <p v-if="message !== ''" class="confirm-card__message">
          {{ message ?? '确定要执行此操作吗？' }}
        </p>
        <slot />
      </div>
      <template #footer>
        <div class="confirm-card__actions">
          <BaseButton
            v-if="!isAlert"
            variant="secondary"
            :disabled="loading"
            @click="emit('cancel')"
          >
            {{ cancelText || '取消' }}
          </BaseButton>
          <BaseButton
            :variant="type === 'danger' ? 'danger' : 'primary'"
            :loading="loading"
            @click="emit('confirm')"
          >
            {{ confirmText || '确定' }}
          </BaseButton>
        </div>
      </template>
    </NCard>
  </NModal>
</template>

<style scoped>
.confirm-card {
  width: min(420px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}

.confirm-card__body {
  min-height: 0;
  max-height: min(56dvh, 420px);
  overflow-y: auto;
  overscroll-behavior-y: contain;
}

.confirm-card__message {
  margin: 0;
  white-space: pre-line;
  overflow-wrap: anywhere;
  color: var(--n-text-color);
  line-height: 1.65;
}

.confirm-card__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

@media (max-width: 1023px) {
  .confirm-card {
    margin-bottom: calc(64px + env(safe-area-inset-bottom));
    max-height: calc(100dvh - 96px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  }
}
</style>
