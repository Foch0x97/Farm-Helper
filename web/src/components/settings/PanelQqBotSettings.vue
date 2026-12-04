<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

const toast = useToastStore()
const options = { skipErrorToast: true }
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const appId = ref('')
const clientSecret = ref('')
const botQQ = ref('')
const enabled = ref(true)
const hasSecret = ref(false)
const configured = ref(false)
const hasQr = ref(false)
const callbackPath = ref('/api/qqbot/callback')
const qrPreview = ref('')

const callbackUrl = computed(() => `${window.location.origin}${callbackPath.value}`)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const { data } = await api.get('/api/settings/qqbot', options)
    if (!data.ok)
      throw new Error(data.error)
    appId.value = data.data.appId || ''
    botQQ.value = data.data.botQQ || ''
    enabled.value = data.data.enabled !== false
    hasSecret.value = !!data.data.hasSecret
    configured.value = !!data.data.configured
    hasQr.value = !!data.data.hasQr
    callbackPath.value = data.data.callbackPath || '/api/qqbot/callback'
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取机器人配置失败')
  }
  finally {
    loading.value = false
  }
}

async function save() {
  if (saving.value)
    return
  saving.value = true
  error.value = ''
  try {
    const body: Record<string, unknown> = { appId: appId.value.trim(), botQQ: botQQ.value.trim(), enabled: enabled.value }
    if (clientSecret.value.trim())
      body.clientSecret = clientSecret.value.trim()
    const { data } = await api.post('/api/settings/qqbot', body, options)
    if (!data.ok)
      throw new Error(data.error)
    clientSecret.value = ''
    hasSecret.value = !!data.data.hasSecret
    configured.value = !!data.data.configured
    toast.success('机器人配置已保存')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '保存机器人配置失败')
  }
  finally {
    saving.value = false
  }
}

async function uploadQr(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || saving.value)
    return
  saving.value = true
  error.value = ''
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('读取图片失败'))
      reader.readAsDataURL(file)
    })
    const { data } = await api.post('/api/settings/qqbot/qr', { dataUrl }, options)
    if (!data.ok)
      throw new Error(data.error)
    hasQr.value = !!data.data.hasQr
    qrPreview.value = ''
    toast.success('二维码已上传')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '上传二维码失败')
  }
  finally {
    saving.value = false
    ;(event.target as HTMLInputElement).value = ''
  }
}

async function removeQr() {
  if (saving.value)
    return
  saving.value = true
  error.value = ''
  try {
    const { data } = await api.delete('/api/settings/qqbot/qr', options)
    if (!data.ok)
      throw new Error(data.error)
    hasQr.value = false
    qrPreview.value = ''
    toast.success('二维码已移除')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '移除二维码失败')
  }
  finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="surface-panel rounded-xl p-4 space-y-3">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-lg font-semibold">
        <span class="i-carbon-bot mr-2" aria-hidden="true" />QQ 机器人通知
      </h3>
      <BaseButton size="sm" variant="secondary" :disabled="loading || saving" @click="load">
        刷新
      </BaseButton>
    </header>
    <p class="text-sm text-gray-500">
      配置后普通用户可在「通知中心」扫码添加机器人并发送绑定码，之后其个人通知由机器人单聊推送。
    </p>
    <p class="text-sm text-gray-500">
      在 QQ 开放平台（q.qq.com）为机器人开启「单聊消息」权限、订阅事件
      <code class="font-mono">C2C_MESSAGE_CREATE</code> 与 <code class="font-mono">FRIEND_ADD</code>，回调地址填：
      <b class="break-all">{{ callbackUrl }}</b>
    </p>
    <p v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">
      {{ error }}
    </p>
    <form class="space-y-3" @submit.prevent="save">
      <div class="grid gap-3 sm:grid-cols-3">
        <BaseInput id="qqbot-appid" v-model="appId" label="AppID" autocomplete="off" :disabled="saving" />
        <BaseInput
          id="qqbot-secret" v-model="clientSecret" type="password" label="AppSecret"
          :placeholder="hasSecret ? '已配置，留空表示不修改' : '填写 AppSecret'" autocomplete="off" :disabled="saving"
        />
        <BaseInput id="qqbot-qq" v-model="botQQ" label="机器人 QQ 号（展示给用户）" autocomplete="off" :disabled="saving" />
      </div>
      <BaseSwitch v-model="enabled" label="启用机器人推送" framed :disabled="saving" />
      <div class="flex flex-wrap items-center gap-2">
        <BaseButton type="submit" size="sm" :loading="saving">
          保存配置
        </BaseButton>
        <span class="text-sm text-gray-500">{{ configured ? '已配置可用' : '尚未配置完整' }}</span>
      </div>
    </form>
    <div class="border-t border-[var(--ui-border)] pt-3 space-y-2">
      <h4 class="text-sm font-medium">
        机器人二维码（供普通用户扫码加好友）
      </h4>
      <p class="text-sm text-gray-500">
        支持 png / jpg / webp，建议压缩到 800KB 以内。
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" :disabled="saving" @change="uploadQr">
        <BaseButton v-if="hasQr" size="sm" variant="secondary" :disabled="saving" @click="removeQr">
          移除二维码
        </BaseButton>
        <span v-if="hasQr" class="text-sm text-gray-500">已上传</span>
      </div>
      <img v-if="qrPreview" :src="qrPreview" alt="二维码预览" class="h-40 w-40 border border-[var(--ui-border)] rounded-lg">
    </div>
  </section>
</template>
