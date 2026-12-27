<script setup lang="ts">
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { NModal } from 'naive-ui/es/modal'
import { storeToRefs } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import PanelNotifications from '@/components/settings/PanelNotifications.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useAppStore } from '@/stores/app'
import { useNotificationStore } from '@/stores/notifications'

const { notificationsOpen } = storeToRefs(useAppStore())
const route = useRoute()
const router = useRouter()
const renewalNotice = shallowRef('')
const notificationStore = useNotificationStore()
const announcement = computed(() => notificationStore.unreadAnnouncement)
const acknowledging = ref(false)
const announcementError = ref('')
function dismissAnnouncement(show = false) {
  if (!show && announcement.value && !acknowledging.value)
    notificationStore.dismissAnnouncement(announcement.value.id)
}
async function acknowledgeAnnouncement() {
  if (!announcement.value || acknowledging.value)
    return
  acknowledging.value = true
  announcementError.value = ''
  try {
    await api.post('/api/user/notifications/read', { id: announcement.value.id })
    if (!await notificationStore.refresh(true, true))
      throw new Error('读取通知失败，请重试')
  }
  catch { announcementError.value = '确认失败，请重试' }
  finally { acknowledging.value = false }
}
const visibility = useDocumentVisibility()
useIntervalFn(() => {
  if (visibility.value === 'visible')
    void notificationStore.refresh(true)
}, 30000)
watch(visibility, (value) => {
  if (value === 'visible')
    void notificationStore.refresh(true)
})

watch(() => route.query.renewalNotice, (value) => {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value))
    return
  renewalNotice.value = value
  notificationsOpen.value = true
  const { renewalNotice: _notice, ...query } = route.query
  void router.replace({ query })
}, { immediate: true })
</script>

<template>
  <PanelNotifications v-model="notificationsOpen" :renewal-notice="renewalNotice" @notice-handled="renewalNotice = ''" />
  <NModal :show="!!announcement" preset="card" :closable="!acknowledging" :mask-closable="!acknowledging" :close-on-esc="!acknowledging" style="width: min(480px, calc(100vw - 32px))" @update:show="dismissAnnouncement">
    <template #header>
      <div class="flex items-center gap-2 text-[var(--ui-ink)]">
        <span class="h-7 w-7 flex shrink-0 items-center justify-center rounded-lg bg-[var(--ui-blue-soft)] text-base text-[var(--ui-blue)]" aria-hidden="true">
          <span class="i-carbon-bullhorn" />
        </span>
        <span class="min-w-0 truncate font-semibold">{{ announcement?.title || '系统公告' }}</span>
      </div>
    </template>
    <p class="whitespace-pre-wrap break-words text-sm text-[var(--ui-ink)]">
      {{ announcement?.text }}
    </p>
    <p v-if="announcementError" role="alert" class="feature-error">
      {{ announcementError }}
    </p>
    <template #footer>
      <div class="flex justify-end gap-2">
        <BaseButton variant="secondary" :disabled="acknowledging" @click="dismissAnnouncement()">
          稍后查看
        </BaseButton>
        <BaseButton :loading="acknowledging" @click="acknowledgeAnnouncement">
          标为已读
        </BaseButton>
      </div>
    </template>
  </NModal>
</template>
