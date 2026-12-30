<script setup lang="ts">
import { NInputNumber } from 'naive-ui/es/input-number'
import { NRadio, NRadioGroup } from 'naive-ui/es/radio'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useAccountStore } from '@/stores/account'
import { useToastStore } from '@/stores/toast'

const props = withDefaults(defineProps<{ accountId?: string, renewalOnly?: boolean, renewalNoticeId?: string, saveNewDefaults?: boolean }>(), { saveNewDefaults: true })
const emit = defineEmits<{ close: [], saved: [accountId: string] }>()
const remark = defineModel<string>('remark', { required: true })
const accountStore = useAccountStore()
const toast = useToastStore()
const authorizationSaved = ref(false)
const accountId = ref(props.accountId || '')
const channels = [{ id: 'gameassist', name: '手游助手', description: '腾讯手游助手微信授权', disabled: false }, { id: 'yyb', name: '应用宝', description: '应用宝微信授权', disabled: false }, { id: 'pcmgr', name: '腾讯电脑管家', description: '腾讯电脑管家微信授权', disabled: false }] as const
const channel = ref<'yyb' | 'pcmgr' | 'gameassist'>('pcmgr')
const channelDescription = computed(() => channels.find(item => item.id === channel.value)?.description)
const config = reactive({ enabled: true, autoReclaimOnKick: true, reconnectDelayMin: 3, reconnectMaxAttempts: 3 })
const state = ref<any>(null)
const qr = ref('')
const status = ref('正在获取二维码…')
const error = ref('')
const scanning = ref(false)
const saving = ref(false)
const retrying = ref(false)
const retryPending = ref(false)
let taskId = ''
let generation = 0
let disposed = false
let timer: ReturnType<typeof setTimeout> | undefined
let stateTimer: ReturnType<typeof setTimeout> | undefined
let controller: AbortController | undefined
const retryBlocked = computed(() => retryPending.value || ['online', 'refreshing', 'connecting'].includes(String(state.value?.phase || '')))
const connection = computed(() => {
  if (!state.value?.available)
    return '连接：-'
  const labels: Record<string, string> = { online: '在线', waiting: '等待重连', refreshing: '正在换 Code', connecting: '连接中', stopped: '已停止', failed: '重连已停止', restricted: '登录受限' }
  return `连接：${labels[state.value.phase] || '-'}${state.value.attempts ? ` · 已重连${state.value.attempts}次` : ''}`
})
function scheduleStatePoll(delayMs = 10000) {
  if (stateTimer)
    clearTimeout(stateTimer)
  if (!disposed)
    stateTimer = setTimeout(() => void pollState(), delayMs)
}
async function loadConfig(initial = false) {
  const requestedAccount = accountId.value
  const response = await api.get('/api/yyb-scan/config', { params: { accountId: requestedAccount }, skipErrorToast: true } as any)
  if (disposed || requestedAccount !== accountId.value)
    return
  state.value = response.data.data
  if (initial) {
    Object.assign(config, {
      enabled: state.value.enabled,
      autoReclaimOnKick: state.value.autoReclaimOnKick ?? true,
      reconnectDelayMin: state.value.reconnectDelayMin,
      reconnectMaxAttempts: state.value.reconnectMaxAttempts,
    })
    if (channels.some(item => item.id === state.value.authorizationChannel))
      channel.value = state.value.authorizationChannel
  }
  if (retryPending.value) {
    const phase = String(state.value?.phase || '')
    if (phase === 'online') {
      retryPending.value = false
      if (stateTimer) {
        clearTimeout(stateTimer)
        stateTimer = undefined
      }
      cancel()
      await accountStore.fetchAccounts().catch(() => undefined)
      if (!props.renewalOnly && accountId.value) {
        accountStore.selectAccount?.(accountId.value)
        emit('saved', accountId.value)
      }
      toast.success('账号已重新连接')
      emit('close')
      return
    }
    if (['failed', 'restricted'].includes(phase)) {
      retryPending.value = false
      error.value = phase === 'restricted' ? '账号登录受限，请重新扫码登录' : '重连未成功，请刷新二维码重新扫码'
    }
  }
}
async function pollState() {
  try {
    await loadConfig()
  }
  catch {}
  if (!disposed) {
    const fast = retryPending.value || ['refreshing', 'connecting'].includes(String(state.value?.phase || ''))
    scheduleStatePoll(fast ? 1200 : 10000)
  }
}
async function save() {
  if (saving.value)
    return
  saving.value = true
  error.value = ''
  try {
    const response = await api.post('/api/yyb-scan/config', { ...config, accountId: accountId.value }, { skipErrorToast: true } as any)
    if (!response.data.ok)
      throw new Error(getApiErrorMessage(response.data))
    status.value = '设置已保存'
    await loadConfig()
  }
  catch (e) { error.value = getApiErrorMessage(e, '保存失败') }
  finally { saving.value = false }
}
async function retry() {
  if (retrying.value || retryPending.value)
    return
  error.value = ''
  if (!state.value?.available) {
    error.value = '请先通过微信登录扫码授权'
    return
  }
  retrying.value = true
  try {
    const response = await api.post('/api/yyb-scan/retry', { accountId: accountId.value }, { skipErrorToast: true } as any)
    if (!response.data.ok)
      throw new Error(getApiErrorMessage(response.data))
    retryPending.value = true
    status.value = '正在重新连接…'
    await loadConfig()
    if (retryPending.value)
      scheduleStatePoll(1200)
  }
  catch (e) {
    retryPending.value = false
    error.value = getApiErrorMessage(e, '触发重连失败')
  }
  finally { retrying.value = false }
}
function cancel() {
  ++generation
  if (timer)
    clearTimeout(timer)
  controller?.abort()
  controller = undefined
  const oldTask = taskId
  taskId = ''
  if (oldTask)
    void api.delete(`/api/yyb-scan/tasks/${oldTask}`, { skipErrorToast: true } as any).catch(() => undefined)
  if (qr.value)
    URL.revokeObjectURL(qr.value)
  qr.value = ''
  scanning.value = false
}
async function poll(version: number) {
  if (version !== generation || disposed || !taskId)
    return
  controller = new AbortController()
  try {
    const response = await api.get(`/api/yyb-scan/tasks/${taskId}/status`, { signal: controller.signal, timeout: 40000, skipErrorToast: true } as any)
    if (version !== generation || disposed)
      return
    if (!response.data.ok)
      throw new Error(getApiErrorMessage(response.data, '微信扫码状态查询失败'))
    const scanStatus = response.data.data?.status
    if (scanStatus === 'authorized') {
      status.value = '手机已确认，正在登录…'
      const result = await api.post(`/api/yyb-scan/tasks/${taskId}/complete`, { ...config, remark: remark.value.trim(), ...(props.accountId ? { accountId: props.accountId } : {}) }, { signal: controller.signal, timeout: 120000, skipErrorToast: true } as any)
      if (version !== generation || disposed)
        return
      if (!result.data.ok)
        throw new Error(getApiErrorMessage(result.data))
      if (result.data.data.startup === 'identity_rejected') {
        await accountStore.fetchAccounts()
        throw new Error('微信游戏账号已存在或与原账号不一致。请从账号管理进入原账号后重新扫码。')
      }
      accountId.value = String(result.data.data.accountId)
      authorizationSaved.value = true
      scanning.value = false
      if (qr.value)
        URL.revokeObjectURL(qr.value)
      qr.value = ''
      status.value = '微信授权已保存'
      if (result.data.data.startup === 'failed') {
        error.value = '账号未能启动，可从账号列表重新启动。已开启自动重连时，也可在此点击「立即重连」。'
      }
      await accountStore.fetchAccounts().catch(() => undefined)
      if (!props.renewalOnly && accountId.value) {
        accountStore.selectAccount(accountId.value)
        emit('saved', accountId.value)
      }
      if (!props.renewalNoticeId)
        void loadConfig().catch(() => undefined)
      if (result.data.data.startup !== 'failed') {
        toast.success('微信授权已保存')
        emit('close')
      }
      return
    }
    if (['expired', 'cancelled', 'failed'].includes(scanStatus))
      throw new Error('二维码已失效，请重新获取')
    if (!['waiting', 'scanned'].includes(scanStatus))
      throw new Error('微信扫码状态返回无效，请刷新二维码重试')
    status.value = scanStatus === 'scanned' ? '已扫描，请在手机上确认…' : '请使用手机微信扫码'
    timer = setTimeout(() => void poll(version), 2500)
  }
  catch (e: any) {
    if (version !== generation || disposed || e?.code === 'ERR_CANCELED')
      return
    error.value = getApiErrorMessage(e, '扫码登录失败')
    cancel()
    status.value = '微信登录未完成，请刷新二维码重试'
  }
}
function changeChannel(value: 'yyb' | 'pcmgr' | 'gameassist') {
  if (channel.value === value || channels.find(item => item.id === value)?.disabled)
    return
  channel.value = value
  void start()
}
async function start() {
  cancel()
  const version = generation
  scanning.value = true
  error.value = ''
  status.value = '正在获取二维码…'
  controller = new AbortController()
  try {
    const payload = props.renewalOnly
      ? { renewalAccountId: props.accountId, renewalNoticeId: props.renewalNoticeId }
      : { channel: channel.value }
    const response = await api.post('/api/yyb-scan/tasks', payload, { signal: controller.signal, timeout: 60000, skipErrorToast: true } as any)
    const task = response.data.data
    if (version !== generation || disposed) {
      if (task?.taskId)
        void api.delete(`/api/yyb-scan/tasks/${task.taskId}`, { skipErrorToast: true } as any).catch(() => undefined)
      return
    }
    if (!response.data.ok || !task?.taskId || !task?.qrUrl)
      throw new Error(getApiErrorMessage(response.data, '获取二维码失败'))
    if (props.renewalOnly && channels.some(item => item.id === task.channel))
      channel.value = task.channel
    taskId = task.taskId
    const image = await api.get(task.qrUrl, { responseType: 'blob', signal: controller.signal, skipErrorToast: true } as any)
    if (version !== generation || disposed)
      return
    qr.value = URL.createObjectURL(image.data)
    status.value = '请使用手机微信扫码'
    void poll(version)
  }
  catch (e: any) {
    if (version !== generation || disposed || e?.code === 'ERR_CANCELED')
      return
    error.value = getApiErrorMessage(e, '获取二维码失败')
    cancel()
    status.value = '二维码获取失败，请重试'
  }
}
onMounted(async () => {
  if (!props.renewalNoticeId) {
    try {
      await loadConfig(true)
    }
    catch {}
  }
  if (!disposed) {
    void start()
    if (!props.renewalNoticeId)
      void pollState()
  }
})
onBeforeUnmount(() => {
  disposed = true
  cancel()
  if (stateTimer)
    clearTimeout(stateTimer)
})
</script>

<template>
  <section class="scan-login-panel" role="tabpanel" aria-label="微信登录">
    <BaseInput
      v-if="!renewalOnly"
      v-model="remark"
      label="账号备注（可留空）"
      :placeholder="accountId ? '留空时保留现有备注' : '留空时使用微信昵称'"
      :disabled="authorizationSaved"
      class="farm-input"
    />
    <NRadioGroup
      v-if="!renewalOnly"
      :value="channel"
      :disabled="authorizationSaved"
      name="wechat-authorization-channel"
      aria-label="微信授权渠道"
      @update:value="changeChannel"
    >
      <div class="flex flex-wrap gap-x-5 gap-y-2">
        <NRadio v-for="item in channels" :key="item.id" :value="item.id" :disabled="item.disabled">
          {{ item.name }}
        </NRadio>
      </div>
    </NRadioGroup>
    <p v-else class="text-sm opacity-70">
      请使用原微信账号。授权渠道沿用账号原设置。
    </p>
    <p v-if="!renewalOnly && !props.accountId && !authorizationSaved" class="text-xs opacity-70">
      同一个微信游戏账号切换渠道时，请从账号管理编辑原账号。
    </p>
    <div class="scan-login-stage flex flex-col items-center gap-3 py-2 text-center text-sm">
      <div v-if="qr" class="bg-white p-2">
        <img :src="qr" class="scan-login-qr object-contain" :alt="`${channelDescription}二维码`">
      </div>
      <div v-else-if="scanning" class="scan-login-qr flex items-center justify-center opacity-60">
        {{ status }}
      </div>
      <p v-if="qr || !scanning" role="status">
        {{ status }}
      </p>
    </div>
    <details v-if="!renewalNoticeId" class="wechat-reconnect-settings" :open="!!accountId && !!state?.available">
      <summary class="cursor-pointer py-2 text-sm">
        自动重连设置
      </summary>
      <div class="space-y-3">
        <BaseSwitch v-model="config.enabled" label="开启掉线自动重连" />
        <BaseSwitch v-model="config.autoReclaimOnKick" label="被异地登录顶下线时自动抢回" />
        <div class="grid grid-cols-2 gap-3">
          <div class="min-w-0 space-y-2">
            <p id="wechat-reconnect-delay-label" class="text-sm">
              离线多久重连（分钟）
            </p>
            <NInputNumber
              class="w-full"
              :value="config.reconnectDelayMin"
              :min="1"
              :max="10080"
              :input-props="{ 'aria-labelledby': 'wechat-reconnect-delay-label' }"
              @update:value="value => config.reconnectDelayMin = value ?? 3"
            />
          </div>
          <div class="min-w-0 space-y-2">
            <p id="wechat-reconnect-max-label" class="text-sm">
              失败几次停止
            </p>
            <NInputNumber
              class="w-full"
              :value="config.reconnectMaxAttempts"
              :min="1"
              :max="10000"
              :input-props="{ 'aria-labelledby': 'wechat-reconnect-max-label' }"
              @update:value="value => config.reconnectMaxAttempts = value ?? 3"
            />
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-sm opacity-70" role="status">{{ connection }}</span>
          <div class="flex gap-2">
            <BaseButton v-if="state?.available || saveNewDefaults" size="sm" variant="primary" :loading="saving" @click="save">
              保存
            </BaseButton>
          </div>
        </div>
        <p v-if="state?.health === 'warning' && !state?.needsScan" class="rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300" role="status">
          {{ state.lastRefreshError || '微信渠道刷新异常' }}（已连续失败 {{ state.consecutiveRefreshFailures || 1 }} 次），未判定授权过期，可稍后自动重试或手动重连。
        </p>
      </div>
    </details>
    <p v-if="error" class="text-sm text-red-500" role="alert">
      {{ error }}
    </p>
    <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
      <BaseButton v-if="!scanning && !authorizationSaved" variant="outline" @click="start">
        刷新二维码
      </BaseButton>
      <div class="inline-flex shrink-0 items-center gap-2">
        <BaseButton
          v-if="state?.available || (!!accountId && !renewalNoticeId)"
          variant="outline"
          :loading="retrying || retryPending"
          :disabled="retryBlocked || !state?.available"
          :title="!state?.available ? '当前账号尚无已保存的微信扫码授权，请先扫码登录' : '立即尝试重新连接'"
          @click="retry"
        >
          立即重连
        </BaseButton>
        <BaseButton variant="outline" @click="emit('close')">
          关闭
        </BaseButton>
      </div>
    </div>
  </section>
</template>

<style scoped src="./scan-login-layout.css"></style>

<style scoped>
.wechat-reconnect-settings {
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 9px;
}
</style>
