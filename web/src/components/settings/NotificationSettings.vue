<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useUserStore } from '@/stores/user'
import PersonalChannels from './PersonalChannels.vue'

const AdminNotificationSettings = defineAsyncComponent(() => import('./AdminNotificationSettings.vue'))
const user = useUserStore()
const isAdmin = computed(() => user.userInfo?.role === 'admin')
const options = [
  { key: 'offline', label: '下线与重新授权' },
  { key: 'activityDeadline', label: '活动截止' },
  { key: 'dailyReport', label: '运行日报' },
  { key: 'mysteryArrival', label: '商人到货' },
  { key: 'mysteryPurchase', label: '商人购买' },
] as const

const preferences = ref<any>({ notificationTypes: {} })
const loading = shallowRef(true)
const busy = shallowRef(false)
const error = shallowRef('')
const ready = shallowRef(false)

async function load() {
  try {
    const response = await api.get('/api/user/notifications', { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    preferences.value = response.data.data.preferences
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
        </SettingsSectionHeader>

        <p v-if="error" role="alert" class="feature-error">
          {{ error }}
        </p>

        <div class="user-notif-switches">
          <BaseSwitch
            :model-value="preferences.announcementPush === true"
            :disabled="loading || busy || !ready"
            label="推送公告"
            @update:model-value="savePreference('announcementPush', $event === true)"
          />
          <BaseSwitch
            v-for="option in options"
            :key="option.key"
            :model-value="preferences.notificationTypes?.[option.key] !== false"
            :disabled="loading || busy || !ready"
            :label="option.label"
            @update:model-value="savePreference(option.key, $event === true)"
          />
        </div>
      </section>

      <PersonalChannels />
    </div>
  </div>
</template>

<style scoped>
.user-notif-layout {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  gap: 16px;
  align-items: start;
}

.user-notif-card {
  gap: 0;
}

.user-notif-card :deep(.settings-section-header) {
  margin-bottom: 14px;
}

.user-notif-sync {
  color: var(--ui-muted);
  font-size: 12px;
}

.user-notif-switches {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 20px;
}

.user-notif-switches :deep(.base-switch) {
  width: fit-content;
  max-width: 100%;
  gap: 10px;
  min-height: 28px;
}

.user-notif-switches :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.4;
  text-align: left;
}

@media (max-width: 1080px) {
  .user-notif-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 639px) {
  .user-notif-switches {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .user-notif-switches :deep(.base-switch) {
    width: 100%;
    min-height: 44px;
    padding: 8px 0;
    flex-direction: row-reverse;
    justify-content: space-between;
    border-bottom: 1px solid color-mix(in srgb, var(--ui-border) 72%, transparent);
  }

  .user-notif-switches :deep(.base-switch:last-child) {
    border-bottom: none;
  }
}
</style>
