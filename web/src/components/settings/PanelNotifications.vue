<script setup lang="ts">
import { NModal } from 'naive-ui/es/modal'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import YybScanLogin from '@/components/YybScanLogin.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'

interface Message {
  id: string
  accountId: string
  type: 'offline' | 'renewal' | 'event'
  title: string
  text: string
  createdAt: number
  readAt: number | null
}

const show = defineModel<boolean>({ default: false })
const props = defineProps<{ renewalNotice?: string }>()
const emit = defineEmits<{ noticeHandled: [] }>()
const renewalAccount = ref('')
const openedRenewalNotice = ref('')
const renewalRemark = ref('')
const messages = ref<Message[]>([])
const preferences = ref({ offline: true, event: true })
const loading = ref(false)
const busy = ref(false)
const pushplusConfigured = ref(false)
const pushplusToken = ref('')
const error = ref('')
const unread = computed(() => messages.value.filter(message => message.readAt === null).length)
const options = { skipErrorToast: true }

async function load() {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/user/notifications', options)
    if (!data.ok)
      throw new Error(data.error)
    messages.value = data.data.notifications
    preferences.value = data.data.preferences
    pushplusConfigured.value = !!data.data.pushplusConfigured
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取通知失败')
  }
  finally {
    loading.value = false
  }
}

async function markRead(id?: string) {
  if (busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.post('/api/user/notifications/read', id ? { id } : {}, options)
    if (!data.ok)
      throw new Error(data.error)
    await load()
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '标记通知失败')
  }
  finally {
    busy.value = false
  }
}

async function savePreference(key: 'offline' | 'event', value: boolean) {
  if (busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.patch('/api/user/notifications/preferences', { [key]: value }, options)
    if (!data.ok)
      throw new Error(data.error)
    preferences.value = data.data
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '保存提醒设置失败')
  }
  finally {
    busy.value = false
  }
}

async function openRenewal(id: string) {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get(`/api/user/notifications/${encodeURIComponent(id)}/renewal`, options)
    if (!data.ok)
      throw new Error(data.error)
    if (show.value) {
      openedRenewalNotice.value = id
      renewalAccount.value = data.data.accountId
    }
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '重新授权链接已失效')
  }
  finally {
    loading.value = false
  }
}

async function savePushplus(clear = false) {
  if (busy.value)
    return
  busy.value = true
  error.value = ''
  try {
    const { data } = await api.patch('/api/user/notifications/pushplus', { token: clear ? '' : pushplusToken.value.trim() }, options)
    if (!data.ok)
      throw new Error(data.error)
    pushplusConfigured.value = data.data.configured
    pushplusToken.value = ''
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '保存个人推送失败')
  }
  finally {
    busy.value = false
  }
}

watch(() => [show.value, props.renewalNotice] as const, async ([visible, notice]) => {
  renewalAccount.value = ''
  pushplusToken.value = ''
  if (!visible)
    return
  await load()
  if (show.value && notice && props.renewalNotice === notice)
    await openRenewal(notice)
}, { immediate: true })
watch(show, (visible) => { if (!visible && props.renewalNotice) emit('noticeHandled') })
</script>

<template>
  <NModal v-model:show="show" preset="card" title="通知中心" class="max-w-[min(92vw,34rem)]">
    <YybScanLogin
      v-if="renewalAccount" :key="renewalAccount" v-model:remark="renewalRemark"
      :account-id="renewalAccount" :renewal-notice-id="openedRenewalNotice" renewal-only @close="renewalAccount = ''"
    />
    <template v-else>
    <div class="flex flex-wrap gap-4 border-b border-[var(--ui-border)] pb-3">
      <BaseSwitch :model-value="preferences.offline" :disabled="loading || busy" label="下线与重新授权提醒" @update:model-value="savePreference('offline', $event === true)" />
      <BaseSwitch :model-value="preferences.event" :disabled="loading || busy" label="账号事件通知" @update:model-value="savePreference('event', $event === true)" />
    </div>
    <form class="my-3 flex flex-wrap items-end gap-2" @submit.prevent="savePushplus()">
      <BaseInput id="personal-pushplus-token" v-model="pushplusToken" type="password" label="个人 PushPlus Token" :placeholder="pushplusConfigured ? '已配置，可填入新 Token' : '填入自己的 Token'" autocomplete="off" />
      <BaseButton type="submit" size="sm" :disabled="busy || !pushplusToken.trim()">保存</BaseButton>
      <BaseButton v-if="pushplusConfigured" size="sm" variant="secondary" :disabled="busy" @click="savePushplus(true)">移除</BaseButton>
    </form>
    <div class="my-3 flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>{{ unread }} 条未读</span>
      <div class="flex gap-2">
        <BaseButton size="sm" variant="secondary" :disabled="loading || busy" @click="load">刷新</BaseButton>
        <BaseButton size="sm" variant="secondary" :disabled="!unread || loading || busy" @click="markRead()">全部已读</BaseButton>
      </div>
    </div>
    <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ error }}</p>
    <p v-else-if="loading" class="text-sm text-gray-500">正在读取通知</p>
    <p v-else-if="!messages.length" class="text-sm text-gray-500">暂无通知</p>
    <ul v-else class="max-h-[50vh] divide-y divide-[var(--ui-border)] overflow-y-auto">
      <li v-for="message in messages" :key="message.id" class="space-y-1 py-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-medium">{{ message.title }}</h3>
          <BaseButton v-if="message.readAt === null" size="sm" variant="text" :disabled="busy" @click="markRead(message.id)">标为已读</BaseButton>
        </div>
        <p class="whitespace-pre-line text-sm">{{ message.text }}</p>
        <BaseButton v-if="message.type === 'renewal' && message.accountId" size="sm" variant="secondary" :disabled="loading" @click="openRenewal(message.id)">
          重新授权
        </BaseButton>
        <time class="text-xs text-gray-500">{{ new Date(message.createdAt).toLocaleString() }}</time>
      </li>
    </ul>
    </template>
  </NModal>
</template>
