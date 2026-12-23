<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUserStore } from '@/stores/user'
import AnnouncementEditor from './AnnouncementEditor.vue'
import PersonalChannels from './PersonalChannels.vue'

const AdminNotificationSettings = defineAsyncComponent(() => import('./AdminNotificationSettings.vue'))
const user = useUserStore()
const isAdmin = computed(() => user.userInfo?.role === 'admin')
const options = [{ key: 'offline', label: '下线与重新授权' }, { key: 'activityDeadline', label: '活动截止' }, { key: 'dailyReport', label: '运行日报' }, { key: 'mysteryArrival', label: '商人到货' }, { key: 'mysteryPurchase', label: '商人购买' }] as const
const preferences = ref<any>({ notificationTypes: {} })
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const ready = ref(false)
async function load() {
  try {
    const response = await api.get('/api/user/notifications', { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data.preferences
    ready.value = true
  }
  catch (cause) { error.value = getApiErrorMessage(cause) }
  finally { loading.value = false }
}
async function savePreference(key: string, value: boolean) {
  if (!ready.value || busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const response = await api.patch('/api/user/notifications/preferences', key === 'announcementPush' ? { announcementPush: value } : { notificationTypes: { [key]: value } }, { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data
  }
  catch (cause) { error.value = getApiErrorMessage(cause) }
  finally { busy.value = false }
}
onMounted(() => {
  if (!isAdmin.value)
    void load()
})
</script>

<template>
  <div class="min-w-0 space-y-4">
    <p v-if="isAdmin && error" role="alert" class="feature-error">
      {{ error }}
    </p>
    <AdminNotificationSettings v-if="isAdmin" />
    <AnnouncementEditor v-if="isAdmin" />
    <section v-else class="feature-surface" aria-label="通知设置">
      <SettingsSectionHeader title="通知设置" icon="i-carbon-notification" />
      <p v-if="error" role="alert" class="feature-error">
        {{ error }}
      </p>
      <div class="grid grid-cols-1 gap-3 lg:grid-cols-3 sm:grid-cols-2">
        <BaseSwitch :model-value="preferences.announcementPush === true" :disabled="loading || busy || !ready" framed label="推送公告" @update:model-value="savePreference('announcementPush', $event === true)" />
        <BaseSwitch v-for="option in options" :key="option.key" :model-value="preferences.notificationTypes?.[option.key] !== false" :disabled="loading || busy || !ready" framed :label="option.label" @update:model-value="savePreference(option.key, $event === true)" />
      </div>
    </section>
    <PersonalChannels v-if="!isAdmin" />
  </div>
</template>
