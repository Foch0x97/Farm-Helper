<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUserStore } from '@/stores/user'
import PersonalChannels from './PersonalChannels.vue'
import PushCardPreviewModal from './PushCardPreviewModal.vue'

const AdminNotificationSettings = defineAsyncComponent(() => import('./AdminNotificationSettings.vue'))
const user = useUserStore()
const isAdmin = computed(() => user.userInfo?.role === 'admin')
const options = [
  { key: 'offline', label: '下线与重新授权' },
  { key: 'activityDeadline', label: '活动截止' },
  { key: 'dailyReport', label: '运行日报' },
  { key: 'mysteryArrival', label: '商人到货' },
  { key: 'mysteryPurchase', label: '商人购买' },
  { key: 'ledger', label: '收支流水' },
] as const

const LEDGER_INTERVAL_OPTIONS = [
  { label: '每 30 分钟合并', value: 30 },
  { label: '每 1 小时合并（推荐）', value: 60 },
  { label: '每 2 小时合并', value: 120 },
  { label: '每 4 小时合并', value: 240 },
  { label: '每 12 小时合并', value: 720 },
  { label: '每天汇总（24 小时）', value: 1440 },
]

const preferences = ref<any>({ notificationTypes: {}, ledgerPushIntervalMinutes: 60 })
const ledgerIntervalDraft = ref<number>(60)
const loading = shallowRef(true)
const busy = shallowRef(false)
const error = shallowRef('')
const ready = shallowRef(false)
const previewOpen = shallowRef(false)

async function load() {
  try {
    const response = await api.get('/api/user/notifications', { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data.preferences
    ledgerIntervalDraft.value = Number(preferences.value?.ledgerPushIntervalMinutes || 60)
    ready.value = true
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
  }
  finally {
    loading.value = false
  }
}

async function savePreference(key: string, value: boolean) {
  if (!ready.value || busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const response = await api.patch(
      '/api/user/notifications/preferences',
      key === 'announcementPush' ? { announcementPush: value } : { notificationTypes: { [key]: value } },
      { skipErrorToast: true },
    )
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data
    ledgerIntervalDraft.value = Number(preferences.value?.ledgerPushIntervalMinutes || 60)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
  }
  finally {
    busy.value = false
  }
}

async function saveLedgerInterval(minutes: number) {
  if (!ready.value || busy.value)
    return
  const mins = Math.round(Number(minutes))
  if (!Number.isInteger(mins) || mins < 15 || mins > 1440) {
    error.value = '收支流水合并推送间隔需在 15–1440 分钟之间'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const response = await api.patch(
      '/api/user/notifications/preferences',
      { ledgerPushIntervalMinutes: mins },
      { skipErrorToast: true },
    )
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data
    ledgerIntervalDraft.value = Number(preferences.value?.ledgerPushIntervalMinutes || mins)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause)
  }
  finally {
    busy.value = false
  }
}

onMounted(() => {
  if (!isAdmin.value)
    void load()
})
</script>

<template>
  <div class="min-w-0">
    <p v-if="isAdmin && error" role="alert" class="feature-error mb-3">
      {{ error }}
    </p>
    <AdminNotificationSettings v-if="isAdmin" />

    <div v-else class="user-notif-layout">
      <section class="feature-surface user-notif-card" aria-label="通知偏好">
        <SettingsSectionHeader title="通知偏好" icon="i-carbon-notification">
          <span v-if="busy" class="user-notif-sync" role="status">保存中…</span>
          <BaseButton variant="ghost" size="sm" @click="previewOpen = true">
            卡片预览
          </BaseButton>
        </SettingsSectionHeader>

        <p v-if="error" role="alert" class="feature-error">
          {{ error }}
        </p>

        <div class="user-notif-switches">
          <div class="user-notif-item ui-subcard">
            <BaseSwitch
              :model-value="preferences.announcementPush === true"
              :disabled="loading || busy || !ready"
              label="推送公告"
              @update:model-value="savePreference('announcementPush', $event === true)"
            />
          </div>
          <div
            v-for="option in options"
            :key="option.key"
            class="user-notif-item ui-subcard"
          >
            <BaseSwitch
              :model-value="option.key === 'ledger' ? preferences.notificationTypes?.ledger === true : preferences.notificationTypes?.[option.key] !== false"
              :disabled="loading || busy || !ready"
              :label="option.label"
              @update:model-value="savePreference(option.key, $event === true)"
            />
          </div>
        </div>

        <div v-if="preferences.notificationTypes?.ledger === true" class="user-notif-ledger">
          <BaseSelect
            :model-value="LEDGER_INTERVAL_OPTIONS.some(o => o.value === ledgerIntervalDraft) ? ledgerIntervalDraft : 0"
            label="收支流水合并周期"
            :options="[...LEDGER_INTERVAL_OPTIONS, { label: '自定义分钟', value: 0 }]"
            :disabled="loading || busy || !ready"
            @update:model-value="v => { if (Number(v) >= 15) { ledgerIntervalDraft = Number(v); void saveLedgerInterval(Number(v)) } }"
          />
          <div class="user-notif-ledger__custom">
            <BaseInput
              v-model.number="ledgerIntervalDraft"
              label="自定义间隔 (15–1440 分)"
              type="number"
              inputmode="numeric"
              min="15"
              max="1440"
              step="15"
              :disabled="loading || busy || !ready"
              @blur="saveLedgerInterval(ledgerIntervalDraft)"
              @keyup.enter="saveLedgerInterval(ledgerIntervalDraft)"
            />
          </div>
        </div>
      </section>

      <PersonalChannels />
    </div>

    <PushCardPreviewModal v-model:show="previewOpen" />
  </div>
</template>

<style scoped>
.user-notif-layout {
  display: grid;
  grid-template-columns: minmax(300px, 420px) minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

.user-notif-layout > :deep(*) {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.user-notif-sync {
  color: var(--ui-muted);
  font-size: var(--text-caption, 12px);
}

.user-notif-switches {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.user-notif-item {
  padding: 9px 12px;
  display: flex;
  align-items: center;
  min-width: 0;
}

.user-notif-item :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 10px;
}

.user-notif-item :deep(.base-switch__label) {
  font-size: var(--text-body, 13.5px);
  line-height: 1.35;
  text-align: left;
}

.user-notif-ledger {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.user-notif-ledger__custom {
  min-width: 0;
}

@media (max-width: 960px) {
  .user-notif-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 480px) {
  .user-notif-switches,
  .user-notif-ledger {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
