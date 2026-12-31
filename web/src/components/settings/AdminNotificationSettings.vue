<script setup lang="ts">
import type { PushChannelChange } from '@/stores/setting'
import { computed, onMounted, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { getPushChannelLabel, normalizeOfflineConfig } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'
import PushCardPreviewModal from './PushCardPreviewModal.vue'
import PushChannelsManager from './PushChannelsManager.vue'

const NOTIFICATION_TYPE_OPTIONS = [
  { key: 'offline', label: '下线与重新授权' },
  { key: 'activityDeadline', label: '活动截止' },
  { key: 'dailyReport', label: '运行日报' },
  { key: 'mysteryArrival', label: '商人到货' },
  { key: 'mysteryPurchase', label: '商人购买' },
  { key: 'ledger', label: '收支流水' },
  { key: 'systemUpdate', label: '版本更新' },
] as const

const LEDGER_INTERVAL_PRESETS = [
  { label: '每 30 分钟合并一次', value: 30 },
  { label: '每 1 小时合并一次（推荐）', value: 60 },
  { label: '每 2 小时合并一次', value: 120 },
  { label: '每 4 小时合并一次', value: 240 },
  { label: '每 12 小时合并一次', value: 720 },
  { label: '每天汇总一次（24 小时）', value: 1440 },
]

const localOffline = ref(normalizeOfflineConfig())
const supportsChannels = shallowRef<boolean | null>(null)
const offlineSaving = shallowRef(false)
const offlineTesting = shallowRef(false)
const previewOpen = shallowRef(false)
const error = shallowRef('')
const saved = shallowRef('')

const hasActivePushChannel = computed(() => localOffline.value.channels.some(row => row.enabled))
const ledgerPresetValue = computed({
  get() {
    const val = Number(localOffline.value.ledgerPushIntervalMinutes || 60)
    return LEDGER_INTERVAL_PRESETS.some(opt => opt.value === val) ? val : 0
  },
  set(v: number) {
    if (v >= 15 && v <= 1440)
      localOffline.value.ledgerPushIntervalMinutes = v
  },
})

function generalSnapshot() {
  const { title, msg, offlineDeleteSec, notificationTypes, ledgerPushIntervalMinutes } = localOffline.value
  return JSON.stringify({ title, msg, offlineDeleteSec, notificationTypes, ledgerPushIntervalMinutes })
}

const dirty = computed(() => Boolean(saved.value) && generalSnapshot() !== saved.value)
useUnsavedEditGuard(dirty)

function applyConfig(raw: any, preserveDraft = false) {
  supportsChannels.value = Array.isArray(raw?.channels)
  const next = normalizeOfflineConfig(raw)
  if (preserveDraft && dirty.value) {
    localOffline.value = {
      ...localOffline.value,
      channels: next.channels,
      channel: next.channel,
      endpoint: next.endpoint,
      token: next.token,
      secret: next.secret,
    }
  }
  else {
    localOffline.value = next
    saved.value = generalSnapshot()
  }
}

async function load() {
  error.value = ''
  try {
    const response = await api.get('/api/settings')
    if (!response.data.ok)
      throw new Error(response.data.error)
    applyConfig(response.data.data.offlineReminder)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
  }
}

async function saveConfig(payload: any, preserveDraft = false) {
  const response = await api.post('/api/settings/offline-reminder', payload)
  if (!response.data.ok)
    throw new Error(response.data.error)
  applyConfig(response.data.data, preserveDraft)
}

async function handleSaveChannel(change: PushChannelChange, onDone: (ok: boolean) => void) {
  offlineSaving.value = true
  error.value = ''
  try {
    await saveConfig(change, true)
    onDone(true)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
    onDone(false)
  }
  finally {
    offlineSaving.value = false
  }
}

async function handleSaveOffline() {
  offlineSaving.value = true
  error.value = ''
  try {
    const { title, msg, offlineDeleteSec, notificationTypes, ledgerPushIntervalMinutes } = localOffline.value
    const mins = Math.round(Number(ledgerPushIntervalMinutes ?? 60))
    if (!Number.isInteger(mins) || mins < 15 || mins > 1440)
      throw new Error('收支流水合并推送间隔需在 15–1440 分钟之间')
    await saveConfig({ title, msg, offlineDeleteSec, notificationTypes, ledgerPushIntervalMinutes: mins })
    useToastStore().success('通知设置已保存')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
  }
  finally {
    offlineSaving.value = false
  }
}

async function handleTestOffline() {
  offlineTesting.value = true
  error.value = ''
  try {
    const response = await api.post('/api/settings/offline-reminder/test', {
      title: localOffline.value.title,
      msg: localOffline.value.msg,
    })
    if (!response.data.ok)
      throw new Error(getApiErrorMessage(response.data))
    const failed = Array.isArray(response.data.data) ? response.data.data.filter((row: any) => !row.ok) : []
    if (failed.length)
      throw new Error(failed.map((row: any) => `${getPushChannelLabel(row.channel)}：${row.msg}`).join('；'))
    useToastStore().success(response.data.message || '测试消息已发送')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
  }
  finally {
    offlineTesting.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="min-w-0 space-y-4">
    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>

    <div class="notif-layout">
      <!-- 左栏：推送规则与下线提醒 -->
      <section class="feature-surface notif-card notif-card--rules" aria-label="推送规则与下线提醒">
        <SettingsSectionHeader title="推送规则与提醒" icon="i-carbon-notification">
          <span v-if="dirty" class="notif-dirty-pill" role="status">
            未保存
          </span>
        </SettingsSectionHeader>

        <div v-if="localOffline.notificationTypes" class="notif-group">
          <div class="notif-group__label">
            推送类型
          </div>
          <div class="notif-switch-grid">
            <BaseSwitch
              v-for="item in NOTIFICATION_TYPE_OPTIONS"
              :key="item.key"
              v-model="localOffline.notificationTypes[item.key]"
              :label="item.label"
            />
          </div>
          <div class="notif-ledger-row">
            <BaseSelect
              v-model="ledgerPresetValue"
              label="收支流水合并周期"
              :options="[...LEDGER_INTERVAL_PRESETS, { label: '自定义分钟数', value: 0 }]"
              :disabled="!localOffline.notificationTypes.ledger"
            />
            <BaseInput
              v-model.number="localOffline.ledgerPushIntervalMinutes"
              label="推送间隔 (15–1440 分钟)"
              type="number"
              inputmode="numeric"
              min="15"
              max="1440"
              step="15"
              :disabled="!localOffline.notificationTypes.ledger"
              autocomplete="off"
            />
          </div>
        </div>

        <div class="notif-group notif-group--divided">
          <div class="notif-group__label">
            下线提醒文案
          </div>
          <div class="notif-reminder-grid">
            <BaseInput
              v-model="localOffline.title"
              label="下线通知标题"
              type="text"
              placeholder="例如：账号下线提醒…"
              autocomplete="off"
            />
            <BaseInput
              v-model.number="localOffline.offlineDeleteSec"
              label="离线删除账号 (秒)"
              type="number"
              inputmode="numeric"
              min="0"
              placeholder="0 表示不删除"
              autocomplete="off"
            />
            <BaseInput
              v-model="localOffline.msg"
              label="下线通知内容"
              type="text"
              placeholder="例如：账号已离线，请及时处理…"
              autocomplete="off"
              class="notif-reminder-grid__wide"
            />
          </div>
        </div>

        <footer class="notif-card__foot">
          <BaseButton
            variant="primary"
            size="sm"
            :loading="offlineSaving"
            :disabled="offlineTesting || supportsChannels === null"
            @click="handleSaveOffline"
          >
            保存通知设置
          </BaseButton>
        </footer>
      </section>

      <!-- 右栏：推送渠道与连通测试 -->
      <section class="feature-surface notif-card notif-card--channels" aria-label="推送渠道">
        <PushChannelsManager
          card-mode
          :config="localOffline"
          :saving="offlineSaving || supportsChannels === null"
          :supports-channels="supportsChannels !== false"
          @save-channel="handleSaveChannel"
        />

        <footer class="notif-card__foot">
          <BaseButton
            variant="ghost"
            size="sm"
            @click="previewOpen = true"
          >
            卡片样式预览
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            :loading="offlineTesting"
            :disabled="offlineSaving || !hasActivePushChannel"
            @click="handleTestOffline"
          >
            测试已启用渠道
          </BaseButton>
        </footer>
      </section>
    </div>

    <PushCardPreviewModal v-model:show="previewOpen" />
  </div>
</template>

<style scoped>
.notif-layout {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  gap: 16px;
  align-items: start;
}

.notif-card {
  gap: 0;
}

.notif-card :deep(.settings-section-header) {
  margin-bottom: 16px;
}

.notif-dirty-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, #d97706 14%, transparent);
  color: #b45309;
  font-size: 12px;
  font-weight: 500;
}

:global(.dark) .notif-dirty-pill {
  color: #fbbf24;
}

.notif-group {
  display: grid;
  gap: 12px;
}

.notif-group--divided {
  margin-top: 18px;
  padding-top: 18px;
  border-top: 1px solid var(--ui-border);
}

.notif-group__label {
  color: var(--ui-muted);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.4;
}

.notif-switch-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 18px;
}

.notif-switch-grid :deep(.base-switch) {
  width: fit-content;
  max-width: 100%;
  gap: 10px;
  min-height: 28px;
}

.notif-switch-grid :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.4;
  text-align: left;
}

.notif-reminder-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 186px;
  gap: 12px 14px;
}

.notif-ledger-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 186px;
  gap: 12px 14px;
  margin-top: 4px;
}

.notif-reminder-grid__wide {
  grid-column: 1 / -1;
}

.notif-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--ui-border);
}

@media (max-width: 1120px) {
  .notif-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 767px) {
  .notif-switch-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 639px) {
  .notif-switch-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .notif-switch-grid :deep(.base-switch) {
    width: 100%;
    min-height: 44px;
    padding: 8px 0;
    flex-direction: row-reverse;
    justify-content: space-between;
    border-bottom: 1px solid color-mix(in srgb, var(--ui-border) 72%, transparent);
  }

  .notif-switch-grid :deep(.base-switch:last-child) {
    border-bottom: none;
  }

  .notif-reminder-grid,
  .notif-ledger-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .notif-card__foot > :deep(button) {
    width: 100%;
  }
}
</style>
