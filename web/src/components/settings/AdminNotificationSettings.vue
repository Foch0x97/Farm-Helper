<script setup lang="ts">
import type { PushChannelChange } from '@/stores/setting'
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { getPushChannelLabel, normalizeOfflineConfig } from '@/stores/setting'
import { useToastStore } from '@/stores/toast'
import PushChannelsManager from './PushChannelsManager.vue'

const localOffline = ref(normalizeOfflineConfig())
const supportsChannels = ref<boolean | null>(null)
const offlineSaving = ref(false)
const offlineTesting = ref(false)
const error = ref('')
const saved = ref('')
const hasActivePushChannel = computed(() => localOffline.value.channels.some(row => row.enabled))
function generalSnapshot() {
  const { title, msg, offlineDeleteSec, notificationTypes } = localOffline.value
  return JSON.stringify({ title, msg, offlineDeleteSec, notificationTypes })
}
const dirty = computed(() => Boolean(saved.value) && generalSnapshot() !== saved.value)
useUnsavedEditGuard(dirty)
function applyConfig(raw: any, preserveDraft = false) {
  supportsChannels.value = Array.isArray(raw?.channels)
  const next = normalizeOfflineConfig(raw)
  if (preserveDraft && dirty.value) {
    localOffline.value = { ...localOffline.value, channels: next.channels, channel: next.channel, endpoint: next.endpoint, token: next.token, secret: next.secret }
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
  catch (cause) { error.value = getApiErrorMessage(cause) }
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
  finally { offlineSaving.value = false }
}
async function handleSaveOffline() {
  offlineSaving.value = true
  error.value = ''
  try {
    const { title, msg, offlineDeleteSec, notificationTypes } = localOffline.value
    await saveConfig({ title, msg, offlineDeleteSec, notificationTypes })
    useToastStore().success('通知设置已保存')
  }
  catch (cause) { error.value = getApiErrorMessage(cause) }
  finally { offlineSaving.value = false }
}
async function handleTestOffline() {
  offlineTesting.value = true
  error.value = ''
  try {
    const response = await api.post('/api/settings/offline-reminder/test', { title: localOffline.value.title, msg: localOffline.value.msg })
    if (!response.data.ok)
      throw new Error(getApiErrorMessage(response.data))
    const failed = Array.isArray(response.data.data) ? response.data.data.filter((row: any) => !row.ok) : []
    if (failed.length)
      throw new Error(failed.map((row: any) => `${getPushChannelLabel(row.channel)}：${row.msg}`).join('；'))
    useToastStore().success(response.data.message || '测试消息已发送')
  }
  catch (cause) { error.value = getApiErrorMessage(cause) }
  finally { offlineTesting.value = false }
}
onMounted(load)
</script>

<template>
  <div class="min-w-0">
    <p v-if="error" role="alert" class="feature-error mb-4">
      {{ error }}
    </p>
    <section class="farm-card rounded-lg p-4">
      <SettingsSectionHeader title="通知设置" icon="i-carbon-notification" />

      <fieldset v-if="localOffline.notificationTypes" class="mb-4 min-w-0">
        <legend class="notification-type-label mb-3">
          推送类型
        </legend>
        <div class="notification-types-row flex flex-wrap gap-3">
          <BaseSwitch v-model="localOffline.notificationTypes.offline" label="下线与重新授权" framed />
          <BaseSwitch v-model="localOffline.notificationTypes.activityDeadline" label="活动截止" framed />
          <BaseSwitch v-model="localOffline.notificationTypes.dailyReport" label="运行日报" framed />
          <BaseSwitch v-model="localOffline.notificationTypes.mysteryArrival" label="商人到货" framed />
          <BaseSwitch v-model="localOffline.notificationTypes.mysteryPurchase" label="商人购买" framed />
        </div>
      </fieldset>
      <PushChannelsManager
        :config="localOffline"
        :saving="offlineSaving || supportsChannels === null"
        :supports-channels="supportsChannels !== false"
        @save-channel="handleSaveChannel"
      />

      <div class="grid grid-cols-1 mt-3 gap-3 sm:grid-cols-2">
        <BaseInput
          v-model="localOffline.title"
          label="下线通知标题"
          type="text"
          placeholder="提醒标题"
        />
        <BaseInput
          v-model.number="localOffline.offlineDeleteSec"
          label="离线删除账号 (秒)"
          type="number"
          min="0"
          placeholder="0 表示不删除"
        />
        <BaseInput
          v-model="localOffline.msg"
          label="下线通知内容"
          type="text"
          placeholder="提醒内容"
          class="sm:col-span-2"
        />
      </div>

      <div class="mt-3 flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
        <BaseButton
          variant="secondary"
          size="sm"
          :loading="offlineTesting"
          :disabled="offlineSaving || !hasActivePushChannel"
          @click="handleTestOffline"
        >
          测试已启用渠道
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          :loading="offlineSaving"
          :disabled="offlineTesting || supportsChannels === null"
          @click="handleSaveOffline"
        >
          保存通知设置
        </BaseButton>
      </div>
    </section>
  </div>
</template>
