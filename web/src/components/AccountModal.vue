<script setup lang="ts">
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { NRadio, NRadioGroup } from 'naive-ui/es/radio'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import YybScanLogin from '@/components/YybScanLogin.vue'
import { useAccountStore } from '@/stores/account'
import { useUserStore } from '@/stores/user'

const props = defineProps<{
  show: boolean
  editData?: any
}>()

const emit = defineEmits<{
  close: []
  saved: [accountId?: string]
}>()
const accountStore = useAccountStore()
const userStore = useUserStore()
const ordinaryUser = computed(() => userStore.userInfo?.role === 'user')

const loading = ref(false)
const errorMessage = ref('')
const activeLoginTab = ref<'code' | 'wx_qr' | 'qq_qr'>('code')
const loginSettingsLoaded = ref(false)
const loginSettings = ref({
  wechatQrLogin: true,
  qqQrLogin: false,
  qqCodeLogin: false,
})
let loginSettingsRequestVersion = 0
const qqTaskId = ref('')
const qqStatus = ref('')
const qqError = ref('')
const qqLoading = ref(false)
const qqQrUrl = ref('')
let qqPollTimer: ReturnType<typeof setTimeout> | undefined
let qqFlowVersion = 0
const qqTaskEndpoint = '/api/qq-login/tasks'
let qqPollController: AbortController | undefined
let qqPollInFlight: Promise<void> | undefined
let qqPollKey = ''
let qqPendingCode = ''
let qqAutoName = false
let qrNameSubmitTimer: ReturnType<typeof setTimeout> | undefined

const wechatQrLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.wechatQrLogin && (!props.editData || props.editData.platform === 'wx'))
const qqCodeLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.qqCodeLogin)
const qqQrTabVisible = computed(() => qqCodeLoginEnabled.value && (!props.editData || props.editData.platform === 'qq'))
const qqQrLoginEnabled = computed(() => loginSettingsLoaded.value && loginSettings.value.qqQrLogin && (!props.editData || props.editData.platform === 'qq'))

function resolveDefaultLoginTab(): 'wx_qr' | 'qq_qr' | 'code' {
  if (wechatQrLoginEnabled.value)
    return 'wx_qr'
  if (qqQrTabVisible.value)
    return 'qq_qr'
  return 'code'
}

const isQqTab = computed(() => activeLoginTab.value === 'qq_qr')

// 表单数据
const form = reactive({
  name: '',
  code: '',
  platform: 'qq' as 'qq' | 'wx',
})

// 添加账号
async function addAccount(data: any, isRelogin = false) {
  const name = String(data?.name || '').trim()
  if (!isRelogin && !name) {
    errorMessage.value = '请输入账号备注'
    return false
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const id = isRelogin ? props.editData?.id : undefined
    const res = await api.post('/api/accounts', { ...data, ...(id ? { id } : {}), name })
    if (res.data.ok) {
      const savedId = String(res.data?.data?.accountId || id || res.data?.data?.accounts?.at(-1)?.id || '')
      await accountStore.fetchAccounts()
      if (savedId)
        accountStore.selectAccount(savedId)
      emit('saved', savedId || undefined)
      close()
      return true
    }
    else {
      errorMessage.value = `保存失败: ${getApiErrorMessage(res.data, '请求失败')}`
    }
  }
  catch (e: any) {
    errorMessage.value = `保存失败: ${getApiErrorMessage(e, '请求失败')}`
  }
  finally {
    loading.value = false
  }

  return false
}

function clearQrNameSubmitTimer() {
  if (qrNameSubmitTimer) {
    clearTimeout(qrNameSubmitTimer)
    qrNameSubmitTimer = undefined
  }
}

async function addQqQrAccount(code: string, nickname: string) {
  qqPendingCode = code
  qqAutoName = !form.name.trim() && !props.editData?.name && !nickname
  const name = form.name.trim() || props.editData?.name || nickname || 'QQ账号'
  form.name = name
  await submitPendingQqAccount()
}

async function submitPendingQqAccount() {
  const name = form.name.trim() || props.editData?.name || ''
  const code = qqPendingCode
  if (!name || !code || loading.value || !props.show || !isQqTab.value)
    return

  qqPendingCode = ''
  qqError.value = ''
  qqStatus.value = props.editData ? '正在重新登录...' : '正在添加账号...'
  const saved = await addAccount({ name, code, autoName: qqAutoName, platform: 'qq', loginType: 'manual' }, !!props.editData)
  if (!saved && props.show && isQqTab.value) {
    qqStatus.value = '本次授权已提交，请刷新二维码后重试'
    qqError.value = '请重新扫码，已提交的授权不会再次使用'
  }
}

async function loadLoginSettings() {
  const requestVersion = ++loginSettingsRequestVersion
  loginSettingsLoaded.value = false
  try {
    const response = await api.get('/api/settings/login-config', { skipErrorToast: true } as any)
    if (requestVersion !== loginSettingsRequestVersion)
      return
    const data = response.data?.data
    loginSettings.value = {
      wechatQrLogin: typeof data?.wechatQrLogin === 'boolean' ? data.wechatQrLogin : true,
      qqQrLogin: data?.qqQrLogin === true,
      qqCodeLogin: data?.qqCodeLogin === true,
    }
  }
  catch {
    if (requestVersion !== loginSettingsRequestVersion)
      return
    loginSettings.value = {
      wechatQrLogin: !ordinaryUser.value,
      qqQrLogin: false,
      qqCodeLogin: !ordinaryUser.value,
    }
  }
  finally {
    if (requestVersion === loginSettingsRequestVersion) {
      loginSettingsLoaded.value = true
      activeLoginTab.value = resolveDefaultLoginTab()
      if (!props.editData && !loginSettings.value.qqCodeLogin && loginSettings.value.wechatQrLogin)
        form.platform = 'wx'
      if (isQqTab.value && qqQrLoginEnabled.value && !qqTaskId.value)
        void startQqLogin()
    }
  }
}

// 手动提交
async function submitManual() {
  errorMessage.value = ''
  if (!props.editData && !form.name.trim()) {
    errorMessage.value = '请输入账号备注'
    return
  }
  if (!form.code) {
    errorMessage.value = '请输入Code'
    return
  }
  form.name = form.name.trim()
  clearQrNameSubmitTimer()

  let code = form.code.trim()
  const match = code.match(/[?&]code=([^&]+)/i)
  if (match && match[1]) {
    code = decodeURIComponent(match[1])
    form.code = code
  }

  const payload: any = {
    name: form.name,
    code,
    platform: props.editData ? (props.editData.platform || 'qq') : form.platform,
    loginType: 'manual',
  }

  await addAccount(payload, !!props.editData)
}

function stopQqPolling() {
  if (qqPollTimer) {
    clearTimeout(qqPollTimer)
    qqPollTimer = undefined
  }
  qqPollController?.abort()
  qqPollController = undefined
}

function resetQqLogin() {
  const taskId = qqTaskId.value
  qqFlowVersion += 1
  stopQqPolling()
  if (taskId)
    void cancelQqLoginTask(taskId)
  qqTaskId.value = ''
  qqStatus.value = ''
  qqError.value = ''
  qqQrUrl.value = ''
  qqLoading.value = false
  qqPendingCode = ''
  clearQrNameSubmitTimer()
}

function isQqFlowActive(taskId: string, flowVersion: number) {
  return flowVersion === qqFlowVersion && taskId === qqTaskId.value
}

function ensureQqApiOk(response: any, fallback: string) {
  const payload = response?.data
  if (payload?.ok === false)
    throw new Error(getApiErrorMessage(payload, fallback))
  return payload
}

async function getQqCodeAndAdd(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return
  qqLoading.value = true
  qqStatus.value = '正在获取小程序授权 Code…'
  try {
    const response = await api.post(`${qqTaskEndpoint}/${taskId}/code`, undefined, { timeout: 120000, skipErrorToast: true } as any)
    if (!isQqFlowActive(taskId, flowVersion))
      return
    const payload = ensureQqApiOk(response, '获取小程序授权 Code 失败')
    const code = String(payload?.data?.code || '').trim()
    const nickname = String(payload?.data?.nickname || '').trim()
    if (!code)
      throw new Error('未获取到登录 Code')
    await addQqQrAccount(code, nickname)
  }
  catch (error: any) {
    if (isQqFlowActive(taskId, flowVersion)) {
      qqError.value = getApiErrorMessage(error, '获取小程序授权 Code 失败')
      qqStatus.value = 'QQ 登录未完成'
      qqQrUrl.value = ''
    }
  }
  finally {
    if (isQqFlowActive(taskId, flowVersion))
      qqLoading.value = false
  }
}

async function cancelQqLoginTask(taskId: string, endpoint = qqTaskEndpoint) {
  if (!taskId)
    return
  try {
    const response = await api.post(`${endpoint}/${taskId}/cancel`, undefined, {
      timeout: 120000,
      skipErrorToast: true,
    } as any)
    ensureQqApiOk(response, 'QQ 登录任务取消失败')
  }
  catch {}
}

async function pollQqLoginRequest(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return

  const controller = new AbortController()
  qqPollController = controller
  try {
    const response = await api.post(`${qqTaskEndpoint}/${taskId}/status`, undefined, {
      timeout: 120000,
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (!isQqFlowActive(taskId, flowVersion))
      return

    const payload = ensureQqApiOk(response, 'QQ 登录状态检查失败')
    const task = payload?.data
    if (!task)
      throw new Error('QQ 登录状态返回无效')
    const status = String(task?.status || '').trim()
    const qrImage = String(task?.qr_image || '').trim()
    if (qrImage)
      qqQrUrl.value = qrImage
    const loginError = String(task?.login_error || '').trim()
    if (loginError) {
      qqError.value = loginError
      qqStatus.value = 'QQ 登录未完成，请重新获取二维码'
      qqQrUrl.value = ''
      return
    }

    if (status === 'waiting_scan') {
      qqStatus.value = '等待 QQ 扫码'
    }
    else if (status === 'scanned') {
      qqStatus.value = '已扫码，请在手机上确认'
    }
    else if (status === 'confirmed') {
      stopQqPolling()
      await getQqCodeAndAdd(taskId, flowVersion)
      return
    }
    else if (['cancelled', 'expired', 'failed'].includes(status)) {
      qqError.value = '二维码已失效，请重新获取'
      qqStatus.value = 'QQ 登录已停止，请刷新二维码重试'
      qqQrUrl.value = ''
      return
    }
    if (!['waiting_scan', 'scanned'].includes(status)) {
      qqError.value = 'QQ 登录状态异常，请重新获取二维码'
      qqStatus.value = 'QQ 登录已停止，请刷新二维码重试'
      qqQrUrl.value = ''
      return
    }
    qqPollTimer = setTimeout(() => void pollQqLogin(taskId, flowVersion), 1200)
  }
  catch (error: any) {
    if (!isQqFlowActive(taskId, flowVersion) || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED')
      return
    qqError.value = getApiErrorMessage(error, 'QQ 登录状态检查失败')
    qqStatus.value = 'QQ 登录未完成'
    qqQrUrl.value = ''
  }
  finally {
    if (qqPollController === controller)
      qqPollController = undefined
  }
}

async function pollQqLogin(taskId: string, flowVersion: number) {
  if (!isQqFlowActive(taskId, flowVersion))
    return

  const previous = qqPollInFlight
  const previousKey = qqPollKey
  if (previous) {
    await previous.catch(() => undefined)
    if (!isQqFlowActive(taskId, flowVersion))
      return
    if (previousKey === `${taskId}:${flowVersion}`)
      return
  }

  const current = pollQqLoginRequest(taskId, flowVersion)
  qqPollInFlight = current
  qqPollKey = `${taskId}:${flowVersion}`
  try {
    await current
  }
  finally {
    if (qqPollInFlight === current) {
      qqPollInFlight = undefined
      qqPollKey = ''
    }
  }
}

async function startQqLogin() {
  if (qqLoading.value)
    return
  if (!isQqTab.value || !qqQrLoginEnabled.value)
    return
  resetQqLogin()
  errorMessage.value = ''
  const flowVersion = qqFlowVersion
  const endpoint = qqTaskEndpoint
  qqLoading.value = true
  try {
    const response = await api.post(endpoint, { accountId: props.editData?.id }, { skipErrorToast: true } as any)
    const payload = ensureQqApiOk(response, 'QQ 登录二维码获取失败')
    const task = payload?.data
    const taskId = String(task?.task_id || '')
    const qrImage = String(task?.qr_image || '')
    if (!taskId || !qrImage)
      throw new Error('未创建 QQ 登录任务')
    if (flowVersion !== qqFlowVersion) {
      void cancelQqLoginTask(taskId, endpoint)
      return
    }
    qqTaskId.value = taskId
    qqQrUrl.value = qrImage
    qqStatus.value = '等待 QQ 扫码'
    void pollQqLogin(taskId, flowVersion)
  }
  catch (error: any) {
    if (flowVersion === qqFlowVersion)
      qqError.value = getApiErrorMessage(error, 'QQ 登录二维码获取失败')
  }
  finally {
    if (flowVersion === qqFlowVersion)
      qqLoading.value = false
  }
}

function close() {
  resetQqLogin()
  emit('close')
}

watch(() => props.show, (newVal) => {
  if (newVal) {
    errorMessage.value = ''
    activeLoginTab.value = 'code'
    void loadLoginSettings()
    if (props.editData) {
      form.name = props.editData.name || ''
      form.code = ''
      form.platform = props.editData.platform || 'qq'
    }
    else {
      form.name = ''
      form.code = ''
      form.platform = 'qq'
    }
  }
})

watch(activeLoginTab, (tab) => {
  resetQqLogin()
  if (tab === 'wx_qr' && !wechatQrLoginEnabled.value) {
    activeLoginTab.value = 'code'
  }
  else if (isQqTab.value && qqQrLoginEnabled.value) {
    void startQqLogin()
  }
})

watch(() => form.name, (name) => {
  clearQrNameSubmitTimer()
  if (!name.trim())
    return
  if (!isQqTab.value || !qqPendingCode)
    return
  qrNameSubmitTimer = setTimeout(() => void submitPendingQqAccount(), 800)
})

onBeforeUnmount(() => {
  resetQqLogin()
})
</script>

<template>
  <NModal
    :show="show"
    :mask-closable="!loading && !qqLoading"
    :close-on-esc="!loading && !qqLoading"
    @update:show="value => !value && close()"
  >
    <NCard
      class="account-modal-card"
      :title="editData ? '编辑账号' : '添加账号'"
      :bordered="false"
      :closable="!loading && !qqLoading"
      @close="close"
    >
      <div class="account-modal-content dialog-scroll overflow-y-auto">
        <!-- 错误信息 -->
        <div v-if="errorMessage" class="account-modal-error mb-4 rounded-xl p-3 text-sm" role="alert">
          {{ errorMessage }}
        </div>

        <div v-if="loginSettingsLoaded" v-liquid-pill="'999px'" class="segmented-pill mb-4" role="tablist" aria-label="账号登录方式">
          <button
            v-if="wechatQrLoginEnabled"
            type="button"
            role="tab"
            :aria-selected="activeLoginTab === 'wx_qr'"
            :class="{ 'is-active': activeLoginTab === 'wx_qr' }"
            @click="activeLoginTab = 'wx_qr'"
          >
            微信登录
          </button>
          <button
            v-if="qqQrTabVisible"
            type="button"
            role="tab"
            :aria-selected="activeLoginTab === 'qq_qr'"
            :class="{ 'is-active': activeLoginTab === 'qq_qr' }"
            @click="activeLoginTab = 'qq_qr'"
          >
            QQ 扫码登录
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeLoginTab === 'code'"
            :class="{ 'is-active': activeLoginTab === 'code' }"
            @click="activeLoginTab = 'code'"
          >
            输入 Code 登录
          </button>
        </div>

        <div v-if="loginSettingsLoaded && activeLoginTab === 'code'" class="space-y-4">
          <BaseInput
            v-if="!editData"
            v-model="form.name"
            label="账号备注（必填）"
            placeholder="请输入账号备注"
            class="farm-input"
          />

          <BaseTextarea
            v-model="form.code"
            label="Code"
            :placeholder="editData ? '请输入新的登录 Code' : '请输入登录 Code'"
            :rows="3"
            class="farm-input"
          />

          <NRadioGroup v-if="!editData" v-model:value="form.platform" name="account-platform">
            <div class="flex gap-5">
              <NRadio v-if="qqCodeLoginEnabled" value="qq">
                QQ 小程序
              </NRadio>
              <NRadio v-if="wechatQrLoginEnabled" value="wx">
                微信小程序
              </NRadio>
            </div>
          </NRadioGroup>

          <div class="flex justify-end gap-2 pt-4">
            <BaseButton variant="outline" @click="close">
              关闭
            </BaseButton>
            <BaseButton variant="primary" :loading="loading" @click="submitManual">
              {{ editData ? '保存' : '添加' }}
            </BaseButton>
          </div>
        </div>
        <YybScanLogin
          v-else-if="show && activeLoginTab === 'wx_qr' && wechatQrLoginEnabled"
          v-model:remark="form.name"
          :account-id="editData?.id ? String(editData.id) : undefined"
          :renewal-only="ordinaryUser && !!editData"
          :save-new-defaults="!ordinaryUser"
          @saved="savedId => emit('saved', savedId)"
          @close="close"
        />

        <div v-else-if="isQqTab" class="scan-login-panel" role="tabpanel" aria-label="QQ 扫码登录">
          <BaseInput
            v-if="qqQrLoginEnabled"
            v-model="form.name"
            label="账号备注（可留空）"
            :placeholder="props.editData ? '留空时保留现有备注' : '留空时使用 QQ 昵称'"
            class="farm-input"
          />
          <div v-if="qqQrLoginEnabled" class="scan-login-stage flex flex-col items-center gap-3 py-2 text-center text-sm">
            <div v-if="qqQrUrl" class="bg-white p-2">
              <img :src="qqQrUrl" alt="QQ登录二维码" class="scan-login-qr object-contain">
            </div>
            <div v-else-if="qqLoading" class="scan-login-qr flex items-center justify-center opacity-60">
              {{ qqStatus || '正在获取二维码…' }}
            </div>
            <p v-if="qqQrUrl || (!qqLoading && qqStatus)" role="status">
              {{ qqStatus }}
            </p>
          </div>
          <p v-else class="text-sm leading-relaxed opacity-75">
            当前未启用 QQ 扫码登录。可直接切换「输入 Code 登录」，或由管理员在「系统设置 → QQ 扫码登录（NapCat）」中启用 Docker 伴生容器或外接网关。
          </p>
          <p v-if="qqError" class="account-modal-inline-error text-sm" role="alert">
            {{ qqError }}
          </p>
          <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
            <BaseButton v-if="qqQrLoginEnabled" variant="outline" :loading="qqLoading" @click="startQqLogin">
              刷新二维码
            </BaseButton>
            <BaseButton variant="outline" @click="close">
              取消
            </BaseButton>
          </div>
        </div>
      </div>
    </NCard>
  </NModal>
</template>

<style scoped src="./scan-login-layout.css"></style>

<style scoped>
.account-modal-card {
  --account-qr-size: 208px;
  width: min(448px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  margin: 16px auto;
  display: flex;
  flex-direction: column;
}

.account-modal-content {
  max-height: calc(100dvh - 100px);
  min-height: 0;
  overscroll-behavior: contain;
  padding-inline: 0;
  scrollbar-gutter: stable both-edges;
}
.account-modal-error {
  background: var(--ui-danger-soft);
  color: var(--ui-danger);
}
.account-modal-inline-error {
  color: var(--ui-danger);
}
.account-modal-card :deep(.n-card-header) {
  flex: none;
}
.account-modal-card :deep(.n-card__content) {
  min-height: 0;
}
@media (max-height: 800px) {
  .account-modal-card {
    --account-qr-size: 176px;
  }
}
@media (max-height: 660px) {
  .account-modal-card {
    --account-qr-size: 144px;
  }
  .account-modal-card :deep(.n-card-header) {
    padding: 14px 20px;
  }
  .account-modal-card :deep(.n-card__content) {
    padding: 0 20px 14px;
  }
  .account-modal-content {
    max-height: calc(100dvh - 84px);
  }
}
</style>
