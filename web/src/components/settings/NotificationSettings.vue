<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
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

const preferences = ref<any>({ notificationTypes: {} })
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

@media (max-width: 960px) {
  .user-notif-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 480px) {
  .user-notif-switches {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
