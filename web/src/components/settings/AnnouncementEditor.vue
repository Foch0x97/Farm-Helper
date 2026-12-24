<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { computed, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'

const show = defineModel<boolean>('show', { default: false })

const toast = useToastStore()
const title = shallowRef('')
const text = shallowRef('')
const busy = shallowRef(false)
const result = shallowRef('')
const resultError = shallowRef(false)
const requestId = shallowRef('')

const canPublish = computed(() => Boolean(title.value.trim() && text.value.trim()) && !busy.value)

watch([title, text], () => {
  requestId.value = ''
}, { flush: 'sync' })

watch(show, (visible) => {
  if (visible) {
    result.value = ''
    resultError.value = false
  }
})

function closeModal() {
  if (!busy.value)
    show.value = false
}

async function publish() {
  if (!canPublish.value)
    return
  busy.value = true
  result.value = ''
  resultError.value = false
  requestId.value ||= `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
  try {
    const response = await api.post(
      '/api/admin/announcements',
      { title: title.value.trim(), text: text.value.trim(), requestId: requestId.value },
      { skipErrorToast: true },
    )
    if (!response.data.ok)
      throw new Error(response.data.error)
    const msg = `公告已发送给 ${response.data.data.recipients} 名用户${response.data.data.pushFailures ? `，${response.data.data.pushFailures} 名用户的外部推送失败` : ''}`
    result.value = msg
    toast.success(msg)
    title.value = ''
    text.value = ''
    requestId.value = ''
  }
  catch (error) {
    resultError.value = true
    result.value = getApiErrorMessage(error)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!busy"
    :close-on-esc="!busy"
    @update:show="val => { if (!val) closeModal() }"
  >
    <NCard
      class="announcement-modal"
      role="dialog"
      aria-modal="true"
      aria-label="发布全员公告"
      title="发布全员公告"
      :bordered="false"
      size="medium"
      :closable="!busy"
      @close="closeModal"
    >
      <div class="announcement-form">
        <p class="announcement-form__hint">
          推送给所有普通用户；用户登录时将在站内弹出，已开启公告推送的渠道会同步收到提醒。
        </p>

        <BaseInput
          v-model="title"
          label="公告标题"
          placeholder="输入公告标题…"
          autocomplete="off"
          :maxlength="160"
          :disabled="busy"
        />

        <div class="announcement-field">
          <div class="announcement-field__head">
            <label for="announcement-body" class="announcement-field__label">公告内容</label>
            <span class="announcement-field__count">{{ text.length }} / 1200</span>
          </div>
          <textarea
            id="announcement-body"
            v-model="text"
            class="announcement-textarea farm-input"
            placeholder="输入公告正文…"
            rows="6"
            maxlength="1200"
            :disabled="busy"
          />
        </div>

        <p
          v-if="result"
          :role="resultError ? 'alert' : 'status'"
          aria-live="polite"
          class="announcement-feedback"
          :class="resultError ? 'announcement-feedback--error' : 'announcement-feedback--ok'"
        >
          {{ result }}
        </p>
      </div>

      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <BaseButton variant="secondary" size="sm" :disabled="busy" @click="closeModal">
            关闭
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="busy" :disabled="!canPublish" @click="publish">
            发布公告
          </BaseButton>
        </div>
      </template>
    </NCard>
  </NModal>
</template>

<style scoped>
.announcement-modal {
  width: min(540px, calc(100vw - 32px));
  overscroll-behavior: contain;
}

.announcement-form {
  display: grid;
  gap: 14px;
}

.announcement-form__hint {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12.5px;
  line-height: 1.55;
}

.announcement-field {
  display: grid;
  gap: 6px;
}

.announcement-field__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.announcement-field__label {
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: 500;
}

.announcement-field__count {
  color: var(--ui-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.announcement-textarea {
  display: block;
  width: 100%;
  min-height: 132px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  font-size: 13.5px;
  line-height: 1.6;
  resize: vertical;
}

.announcement-textarea:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 1px;
}

.announcement-feedback {
  margin: 0;
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.5;
}

.announcement-feedback--ok {
  background: color-mix(in srgb, var(--ui-primary) 12%, transparent);
  color: var(--ui-primary);
}

.announcement-feedback--error {
  background: color-mix(in srgb, #dc2626 12%, transparent);
  color: var(--color-error, #b42318);
}
</style>
