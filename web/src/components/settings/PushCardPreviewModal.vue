<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'

type PreviewKind = 'event' | 'ledger' | 'offline'
type PreviewFormat = 'html' | 'markdown'

interface PushCardPreview {
  title: string
  text: string
  markdown: string
  html: string
}

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
}>()

const KIND_OPTIONS: Array<{ value: PreviewKind, label: string }> = [
  { value: 'event', label: '事件提醒' },
  { value: 'ledger', label: '收支流水' },
  { value: 'offline', label: '下线提醒' },
]

const FORMAT_OPTIONS: Array<{ value: PreviewFormat, label: string }> = [
  { value: 'html', label: '卡片效果' },
  { value: 'markdown', label: 'Markdown 源码' },
]

const kind = ref<PreviewKind>('event')
const format = ref<PreviewFormat>('html')
const loading = shallowRef(false)
const error = shallowRef('')
const preview = ref<PushCardPreview | null>(null)
const cache = new Map<PreviewKind, PushCardPreview>()

async function fetchPreview(targetKind: PreviewKind) {
  const cached = cache.get(targetKind)
  if (cached) {
    preview.value = cached
    error.value = ''
    return
  }
  loading.value = true
  error.value = ''
  try {
    const response = await api.get('/api/notifications/preview', {
      params: { kind: targetKind },
      skipErrorToast: true,
    } as any)
    if (!response.data?.ok || !response.data?.data)
      throw new Error(response.data?.error || '预览加载失败')
    cache.set(targetKind, response.data.data)
    if (kind.value === targetKind)
      preview.value = response.data.data
  }
  catch (cause) {
    if (kind.value === targetKind)
      error.value = getApiErrorMessage(cause, '预览加载失败')
  }
  finally {
    if (kind.value === targetKind)
      loading.value = false
  }
}

watch(() => props.show, (visible) => {
  if (visible)
    void fetchPreview(kind.value)
})

watch(kind, (next) => {
  if (props.show)
    void fetchPreview(next)
})
</script>

<template>
  <NModal :show="show" @update:show="emit('update:show', $event)">
    <NCard
      class="card-preview-modal"
      role="dialog"
      aria-modal="true"
      aria-label="推送卡片样式预览"
      title="推送卡片样式预览"
      :bordered="false"
      size="medium"
      closable
      @close="emit('update:show', false)"
    >
      <div class="card-preview-body">
        <div class="card-preview-toolbar">
          <div class="card-preview-seg" role="tablist" aria-label="消息场景">
            <button
              v-for="item in KIND_OPTIONS"
              :key="item.value"
              type="button"
              role="tab"
              class="card-preview-seg__btn"
              :class="{ 'is-active': kind === item.value }"
              :aria-selected="kind === item.value"
              @click="kind = item.value"
            >
              {{ item.label }}
            </button>
          </div>

          <div class="card-preview-seg" role="tablist" aria-label="展示格式">
            <button
              v-for="item in FORMAT_OPTIONS"
              :key="item.value"
              type="button"
              role="tab"
              class="card-preview-seg__btn"
              :class="{ 'is-active': format === item.value }"
              :aria-selected="format === item.value"
              @click="format = item.value"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <p v-if="error" role="alert" class="feature-error">
          {{ error }}
        </p>

        <div v-else-if="loading && !preview" class="card-preview-loading">
          正在生成示例卡片…
        </div>

        <template v-else-if="preview">
          <iframe
            v-if="format === 'html'"
            class="card-preview-frame"
            sandbox=""
            title="推送卡片 HTML 预览"
            :srcdoc="`<!doctype html><html><body style='margin:0;padding:12px;background:transparent;'>${preview.html}</body></html>`"
          />
          <pre v-else class="card-preview-code">{{ preview.markdown }}</pre>
        </template>

        <p class="card-preview-note">
          PushPlus / WxPusher 自动发送 HTML 卡片；QQ 机器人 / 钉钉 / Server 酱 / 企业微信机器人优先发送 Markdown 卡片（无权限时自动回退纯文本）。
        </p>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped>
.card-preview-modal {
  width: min(600px, calc(100vw - 24px));
}

.card-preview-body {
  display: grid;
  gap: 14px;
}

.card-preview-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.card-preview-seg {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-surface-strong) 70%, transparent);
  border: 1px solid var(--ui-border);
  gap: 2px;
}

.card-preview-seg__btn {
  padding: 5px 11px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-muted);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease;
}

.card-preview-seg__btn:hover {
  color: var(--ui-ink);
}

.card-preview-seg__btn.is-active {
  background: var(--ui-selected-bg, var(--ui-surface));
  color: var(--ui-ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.card-preview-loading {
  padding: 40px 16px;
  text-align: center;
  color: var(--ui-muted);
  font-size: 13px;
}

.card-preview-frame {
  width: 100%;
  height: 350px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: #f8fafc;
}

.card-preview-code {
  margin: 0;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-surface-strong) 55%, transparent);
  color: var(--ui-ink);
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 350px;
  overflow-y: auto;
  font-variant-numeric: tabular-nums;
}

.card-preview-note {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.55;
}
</style>
