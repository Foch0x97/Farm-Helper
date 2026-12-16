<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import CredentialsSettings from '@/components/settings/CredentialsSettings.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

interface TotpStatus {
  enabled: boolean
  pending: boolean
  envManaged: boolean
  enabledAt: number | null
}

interface TotpSetupPayload {
  secret: string
  formattedSecret: string
  otpauthUrl: string
  qrSvg: string
  issuer: string
  accountLabel: string
}

interface AdminEntryConfig {
  enabled: boolean
  path: string
  envDisabled: boolean
}

const userStore = useUserStore()
const toast = useToastStore()
const isAdmin = computed(() => userStore.userInfo?.role === 'admin')
const requestOptions = { skipErrorToast: true }

// ==================== 二次验证（TOTP 6 位动态码） ====================
const totpLoading = ref(true)
const totpBusy = ref(false)
const totpError = ref('')
const totpStatus = ref<TotpStatus>({
  enabled: false,
  pending: false,
  envManaged: false,
  enabledAt: null,
})
const setupData = ref<TotpSetupPayload | null>(null)
const enablePassword = ref('')
const enableCode = ref('')
const showDisableForm = ref(false)
const disablePassword = ref('')
const disableCode = ref('')

const qrDataUrl = computed(() => {
  const svg = setupData.value?.qrSvg
  if (!svg)
    return ''
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
})

const totpBadge = computed(() => {
  if (totpStatus.value.envManaged)
    return { label: '环境变量托管', tone: 'info' }
  if (totpStatus.value.enabled)
    return { label: '已开启', tone: 'active' }
  return { label: '未开启', tone: 'neutral' }
})

const formattedEnabledAt = computed(() => {
  if (!totpStatus.value.enabledAt)
    return ''
  return new Date(totpStatus.value.enabledAt).toLocaleString('zh-CN', { hour12: false })
})

async function loadTotpStatus() {
  totpLoading.value = true
  totpError.value = ''
  try {
    const { data } = await api.get('/api/user/totp', requestOptions)
    if (!data.ok)
      throw new Error(data.error || '读取二次验证状态失败')
    totpStatus.value = data.data
  }
  catch (cause) {
    totpError.value = getApiErrorMessage(cause, '读取二次验证状态失败')
  }
  finally {
    totpLoading.value = false
  }
}

async function startTotpSetup() {
  if (totpBusy.value)
    return
  totpBusy.value = true
  totpError.value = ''
  try {
    const { data } = await api.post('/api/user/totp/setup', {}, requestOptions)
    if (!data.ok)
      throw new Error(data.error || '生成绑定二维码失败')
    setupData.value = data.data
    enablePassword.value = ''
    enableCode.value = ''
  }
  catch (cause) {
    totpError.value = getApiErrorMessage(cause, '生成绑定二维码失败')
  }
  finally {
    totpBusy.value = false
  }
}

function cancelTotpSetup() {
  setupData.value = null
  enablePassword.value = ''
  enableCode.value = ''
  totpError.value = ''
}

async function confirmEnableTotp() {
  if (totpBusy.value)
    return
  const code = enableCode.value.replace(/\s+/g, '')
  if (!enablePassword.value) {
    totpError.value = '请输入当前登录密码'
    return
  }
  if (!/^\d{6}$/.test(code)) {
    totpError.value = '请输入验证器中的 6 位数字验证码'
    return
  }
  totpBusy.value = true
  totpError.value = ''
  try {
    const { data } = await api.post('/api/user/totp/enable', {
      password: enablePassword.value,
      code,
    }, requestOptions)
    if (!data.ok)
      throw new Error(data.error || '开启二次验证失败')
    totpStatus.value = data.data
    setupData.value = null
    enablePassword.value = ''
    enableCode.value = ''
    toast.success('已开启二次验证，下次登录需输入 6 位动态码')
  }
  catch (cause) {
    totpError.value = getApiErrorMessage(cause, '开启二次验证失败')
  }
  finally {
    totpBusy.value = false
  }
}

function openDisableForm() {
  showDisableForm.value = true
  disablePassword.value = ''
  disableCode.value = ''
  totpError.value = ''
}

function cancelDisableForm() {
  showDisableForm.value = false
  disablePassword.value = ''
  disableCode.value = ''
  totpError.value = ''
}

async function confirmDisableTotp() {
  if (totpBusy.value)
    return
  const code = disableCode.value.replace(/\s+/g, '')
  if (!disablePassword.value) {
    totpError.value = '请输入当前登录密码'
    return
  }
  if (!/^\d{6}$/.test(code)) {
    totpError.value = '请输入验证器中的 6 位数字验证码'
    return
  }
  totpBusy.value = true
  totpError.value = ''
  try {
    const { data } = await api.post('/api/user/totp/disable', {
      password: disablePassword.value,
      code,
    }, requestOptions)
    if (!data.ok)
      throw new Error(data.error || '关闭二次验证失败')
    totpStatus.value = data.data
    showDisableForm.value = false
    disablePassword.value = ''
    disableCode.value = ''
    toast.success('已关闭二次验证')
  }
  catch (cause) {
    totpError.value = getApiErrorMessage(cause, '关闭二次验证失败')
  }
  finally {
    totpBusy.value = false
  }
}

async function copyText(text: string, successMessage: string) {
  if (!text)
    return
  try {
    await navigator.clipboard.writeText(text)
    toast.success(successMessage)
  }
  catch {
    toast.error('复制失败，请手动选中复制')
  }
}

// ==================== 管理员专属登录入口 ====================
const entryLoading = ref(false)
const entrySaving = ref(false)
const entryError = ref('')
const entryConfig = ref<AdminEntryConfig>({
  enabled: false,
  path: '',
  envDisabled: false,
})
const entryEnabledDraft = ref(false)
const entryPathDraft = ref('')

const normalizedEntryDraft = computed(() =>
  entryPathDraft.value.trim().replace(/^\/+|\/+$/g, '').toLowerCase(),
)

const fullEntryUrl = computed(() => {
  const slug = normalizedEntryDraft.value || entryConfig.value.path
  if (!slug || typeof window === 'undefined')
    return ''
  return `${window.location.origin}/${slug}`
})

const entryBadge = computed(() => {
  if (entryConfig.value.envDisabled)
    return { label: '环境变量临时停用', tone: 'info' }
  if (entryConfig.value.enabled)
    return { label: '已开启', tone: 'active' }
  return { label: '已关闭', tone: 'neutral' }
})

async function loadAdminEntry() {
  if (!isAdmin.value)
    return
  entryLoading.value = true
  entryError.value = ''
  try {
    const { data } = await api.get('/api/admin/login-entry', requestOptions)
    if (!data.ok)
      throw new Error(data.error || '读取管理员登录入口失败')
    entryConfig.value = data.data
    entryEnabledDraft.value = data.data.enabled
    entryPathDraft.value = data.data.path || ''
  }
  catch (cause) {
    entryError.value = getApiErrorMessage(cause, '读取管理员登录入口失败')
  }
  finally {
    entryLoading.value = false
  }
}

function generateRandomEntryPath() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const randomValues = new Uint8Array(10)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(randomValues)
  }
  else {
    for (let i = 0; i < randomValues.length; i++)
      randomValues[i] = Math.floor(Math.random() * 256)
  }
  let suffix = ''
  for (const byte of randomValues)
    suffix += alphabet[byte % alphabet.length]
  entryPathDraft.value = `admin-${suffix}`
  entryError.value = ''
}

async function saveAdminEntry() {
  if (entrySaving.value)
    return
  const slug = normalizedEntryDraft.value
  if (entryEnabledDraft.value && !slug) {
    entryError.value = '开启专属登录入口前，请先填写或生成一个自定义路径'
    return
  }
  entrySaving.value = true
  entryError.value = ''
  try {
    const { data } = await api.post('/api/admin/login-entry', {
      enabled: entryEnabledDraft.value,
      path: slug,
    }, requestOptions)
    if (!data.ok)
      throw new Error(data.error || '保存管理员入口设置失败')
    entryConfig.value = data.data
    entryEnabledDraft.value = data.data.enabled
    entryPathDraft.value = data.data.path || ''
    toast.success(data.data.enabled ? '已开启管理员专属登录入口，请妥善收藏入口地址' : '已关闭管理员专属登录入口')
  }
  catch (cause) {
    entryError.value = getApiErrorMessage(cause, '保存管理员入口设置失败')
  }
  finally {
    entrySaving.value = false
  }
}

onMounted(async () => {
  await Promise.all([loadTotpStatus(), loadAdminEntry()])
})
</script>

<template>
  <div class="security-stack">
    <h2 class="sr-only">
      账户安全
    </h2>
    <CredentialsSettings v-if="userStore.userInfo" />
    <!-- 二次验证（管理员与普通用户通用） -->
    <section class="feature-surface" aria-label="二次验证设置">
      <header class="security-header">
        <div class="security-title-block">
          <div class="security-title-row">
            <span class="security-title-icon i-carbon-security" aria-hidden="true" />
            <h3 class="security-title">
              二次验证（验证器动态码）
            </h3>
          </div>
          <p class="security-desc">
            支持 Google Authenticator、Microsoft Authenticator 等标准 TOTP 验证器，开启后登录需输入 6 位动态数字。
          </p>
        </div>
        <span class="status-pill" :class="`tone-${totpBadge.tone}`">
          {{ totpBadge.label }}
        </span>
      </header>

      <p v-if="totpError" role="alert" class="feature-error mt-3">
        {{ totpError }}
      </p>

      <div v-if="totpLoading" class="security-muted mt-4">
        正在读取安全状态…
      </div>

      <!-- 环境变量托管 -->
      <div v-else-if="totpStatus.envManaged" class="security-callout mt-4">
        <span class="security-callout-icon i-carbon-information" aria-hidden="true" />
        <p class="m-0">
          当前管理员二次验证由部署环境变量托管，登录时需输入验证器中的 6 位动态码。如需更换密钥，请在部署环境中更新配置后重启服务。
        </p>
      </div>

      <!-- 未开启 -> 初始引导 -->
      <div v-else-if="!totpStatus.enabled && !setupData" class="security-action-bar mt-4">
        <div class="security-summary">
          <p class="security-summary-title">
            尚未绑定验证器
          </p>
          <p class="security-summary-sub">
            点击开启后将离线生成一次性绑定二维码，扫码并输入当前密码与 6 位动态码即可生效。
          </p>
        </div>
        <BaseButton variant="primary" :loading="totpBusy" @click="startTotpSetup">
          <span class="i-carbon-qr-code mr-1.5" aria-hidden="true" />
          开启二次验证
        </BaseButton>
      </div>

      <!-- 绑定流程 -->
      <div v-else-if="setupData" class="totp-setup-grid mt-4">
        <div class="qr-column">
          <div class="qr-frame">
            <img :src="qrDataUrl" alt="验证器绑定二维码" class="qr-image" width="176" height="176">
          </div>
          <p class="qr-caption">
            使用 Google / Microsoft Authenticator 扫码添加
          </p>
        </div>

        <form class="setup-form" @submit.prevent="confirmEnableTotp">
          <div class="secret-box">
            <div class="secret-box-head">
              <span class="secret-label">无法扫码时可手动输入密钥</span>
              <BaseButton
                type="button"
                size="sm"
                variant="secondary"
                @click="copyText(setupData.secret, '已复制绑定密钥')"
              >
                <span class="i-carbon-copy mr-1" aria-hidden="true" />
                复制密钥
              </BaseButton>
            </div>
            <code class="secret-code">{{ setupData.formattedSecret }}</code>
          </div>

          <div class="setup-fields">
            <BaseInput
              id="totp-enable-password"
              v-model="enablePassword"
              label="当前登录密码"
              type="password"
              placeholder="请输入当前登录密码以确认操作"
              autocomplete="current-password"
              required
            />
            <BaseInput
              id="totp-enable-code"
              v-model="enableCode"
              label="6 位动态验证码"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="输入验证器显示的 6 位数字"
              :maxlength="6"
              required
            />
          </div>

          <div class="setup-actions">
            <BaseButton type="submit" variant="primary" :loading="totpBusy">
              验证并开启
            </BaseButton>
            <BaseButton type="button" variant="secondary" :disabled="totpBusy" @click="cancelTotpSetup">
              取消
            </BaseButton>
          </div>
        </form>
      </div>

      <!-- 已开启 -->
      <div v-else class="mt-4 space-y-4">
        <div class="security-action-bar">
          <div class="security-summary">
            <p class="security-summary-title">
              二次验证已生效
            </p>
            <p class="security-summary-sub">
              {{ formattedEnabledAt ? `启用时间：${formattedEnabledAt}。` : '' }}每次登录均需输入验证器中的 6 位动态数字。
            </p>
          </div>
          <BaseButton
            v-if="!showDisableForm"
            variant="danger"
            size="sm"
            :disabled="totpBusy"
            @click="openDisableForm"
          >
            关闭二次验证
          </BaseButton>
        </div>

        <form v-if="showDisableForm" class="disable-box" @submit.prevent="confirmDisableTotp">
          <p class="disable-box-title">
            关闭二次验证前，请确认当前登录密码与验证器中的 6 位动态码：
          </p>
          <div class="setup-fields">
            <BaseInput
              id="totp-disable-password"
              v-model="disablePassword"
              label="当前登录密码"
              type="password"
              autocomplete="current-password"
              placeholder="请输入当前登录密码"
              required
            />
            <BaseInput
              id="totp-disable-code"
              v-model="disableCode"
              label="6 位动态验证码"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="请输入当前 6 位动态码"
              :maxlength="6"
              required
            />
          </div>
          <div class="setup-actions">
            <BaseButton type="submit" variant="danger" :loading="totpBusy">
              确认关闭
            </BaseButton>
            <BaseButton type="button" variant="secondary" :disabled="totpBusy" @click="cancelDisableForm">
              取消
            </BaseButton>
          </div>
        </form>
      </div>
    </section>

    <!-- 管理员专属登录入口（仅超级管理员可见） -->
    <section v-if="isAdmin" class="feature-surface" aria-label="管理员专属登录入口">
      <header class="security-header">
        <div class="security-title-block">
          <div class="security-title-row">
            <span class="security-title-icon i-carbon-locked" aria-hidden="true" />
            <h3 class="security-title">
              管理员专属登录入口
            </h3>
          </div>
          <p class="security-desc">
            手动开启后，仅可通过自定义路径页面登录超级管理员账号；普通登录页（/login）继续供普通用户登录与注册。
          </p>
        </div>
        <span class="status-pill" :class="`tone-${entryBadge.tone}`">
          {{ entryBadge.label }}
        </span>
      </header>

      <p v-if="entryError" role="alert" class="feature-error mt-3">
        {{ entryError }}
      </p>

      <div v-if="entryLoading" class="security-muted mt-4">
        正在读取入口配置…
      </div>

      <form v-else class="mt-4 space-y-4" @submit.prevent="saveAdminEntry">
        <BaseSwitch
          v-model="entryEnabledDraft"
          label="开启管理员专属登录入口"
          hint="可随时在此页面手动开启或关闭"
          framed
          :disabled="entrySaving"
        />

        <div class="entry-path-row">
          <div class="entry-input-wrap">
            <label class="entry-label" for="admin-entry-slug">自定义入口路径</label>
            <div class="entry-prefix-box">
              <span class="entry-slash" aria-hidden="true">/</span>
              <input
                id="admin-entry-slug"
                v-model="entryPathDraft"
                type="text"
                class="entry-slug-input"
                placeholder="例如：admin-gate-2026"
                autocomplete="off"
                spellcheck="false"
                maxlength="48"
                :disabled="entrySaving"
              >
            </div>
            <p class="entry-hint">
              3–48 位字母、数字、下划线或连字符，须以字母或数字开头，不可与系统内置页面路径冲突。
            </p>
          </div>
          <div class="entry-inline-actions">
            <BaseButton type="button" variant="secondary" size="sm" :disabled="entrySaving" @click="generateRandomEntryPath">
              <span class="i-carbon-renew mr-1" aria-hidden="true" />
              随机生成
            </BaseButton>
            <BaseButton type="submit" variant="primary" size="sm" :loading="entrySaving">
              保存设置
            </BaseButton>
          </div>
        </div>

        <div v-if="fullEntryUrl" class="entry-preview-box">
          <div class="min-w-0 flex-1">
            <span class="entry-preview-label">专属登录地址预览</span>
            <code class="entry-preview-url">{{ fullEntryUrl }}</code>
          </div>
          <BaseButton
            type="button"
            variant="secondary"
            size="sm"
            @click="copyText(fullEntryUrl, '已复制管理员专属登录地址')"
          >
            <span class="i-carbon-copy mr-1" aria-hidden="true" />
            复制地址
          </BaseButton>
        </div>

        <div v-if="entryEnabledDraft || entryConfig.enabled" class="security-warning">
          <span class="security-warning-icon i-carbon-warning-alt" aria-hidden="true" />
          <p class="m-0">
            请先复制或收藏专属地址再退出登录。开启后，在常规 <code>/login</code> 页面输入管理员账号将被拒绝登录。
          </p>
        </div>
      </form>
    </section>
  </div>
</template>

<style scoped>
.security-stack {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

.security-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.security-title-block {
  min-width: 0;
  flex: 1 1 260px;
}

.security-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.security-title-icon {
  flex: none;
  color: var(--ui-primary);
  font-size: 18px;
}

.security-title {
  margin: 0;
  color: var(--ui-ink);
  font-size: 16px;
  font-weight: var(--fw-600);
  line-height: 1.35;
}

.security-desc {
  margin: 6px 0 0;
  color: var(--ui-muted);
  font-size: 13px;
  line-height: 1.55;
}

.status-pill {
  display: inline-flex;
  flex: none;
  align-items: center;
  height: 26px;
  padding: 0 11px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 12px;
  font-weight: var(--fw-600);
  white-space: nowrap;
}

.status-pill.tone-active {
  border-color: color-mix(in srgb, var(--ui-primary) 42%, transparent);
  color: var(--ui-primary);
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
}

.status-pill.tone-info {
  border-color: color-mix(in srgb, #3b82f6 35%, transparent);
  color: #2563eb;
  background: color-mix(in srgb, #3b82f6 12%, transparent);
}

.status-pill.tone-neutral {
  color: var(--ui-muted);
  background: var(--ui-surface-strong);
}

.security-muted {
  color: var(--ui-muted);
  font-size: 13px;
}

.security-action-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-strong);
}

.security-summary {
  min-width: 0;
  flex: 1 1 240px;
}

.security-summary-title {
  margin: 0;
  color: var(--ui-ink);
  font-size: 14px;
  font-weight: var(--fw-600);
}

.security-summary-sub {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}

.totp-setup-grid {
  display: grid;
  grid-template-columns: 204px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
  padding: 16px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-surface-strong);
}

.qr-column {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.qr-frame {
  display: grid;
  place-items: center;
  padding: 12px;
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 14px;
  background: #ffffff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.06);
}

.qr-image {
  display: block;
  width: 176px;
  height: 176px;
  image-rendering: pixelated;
}

.qr-caption {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.45;
  text-align: center;
}

.setup-form {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 14px;
}

.secret-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
}

.secret-box-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.secret-label {
  color: var(--ui-muted);
  font-size: 12px;
}

.secret-code {
  display: block;
  color: var(--ui-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 14px;
  font-weight: var(--fw-600);
  letter-spacing: 0.08em;
  word-break: break-all;
}

.setup-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.setup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.disable-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid color-mix(in srgb, var(--ui-danger) 28%, var(--ui-border));
  border-radius: 12px;
  background: var(--ui-danger-soft);
}

.disable-box-title {
  margin: 0;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
}

.entry-path-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.entry-input-wrap {
  min-width: 0;
  flex: 1 1 280px;
}

.entry-label {
  display: block;
  margin-bottom: 6px;
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-600);
}

.entry-prefix-box {
  display: flex;
  align-items: center;
  height: 40px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-solid);
  overflow: hidden;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.entry-prefix-box:focus-within {
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ui-primary) 16%, transparent);
}

.entry-slash {
  display: grid;
  place-items: center;
  width: 34px;
  height: 100%;
  border-right: 1px solid var(--ui-border);
  color: var(--ui-muted);
  background: var(--ui-surface-strong);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 14px;
  font-weight: var(--fw-600);
}

.entry-slug-input {
  width: 100%;
  min-width: 0;
  height: 100%;
  padding: 0 12px;
  border: 0;
  color: var(--ui-ink);
  background: transparent;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  outline: none;
}

.entry-hint {
  margin: 6px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.45;
}

.entry-inline-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding-top: 25px;
}

.entry-preview-box {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-strong);
}

.entry-preview-label {
  display: block;
  color: var(--ui-muted);
  font-size: 11px;
  margin-bottom: 3px;
}

.entry-preview-url {
  display: block;
  color: var(--ui-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  word-break: break-all;
}

.security-callout,
.security-warning {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 13px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.55;
}

.security-callout {
  border: 1px solid var(--ui-border);
  color: var(--ui-muted);
  background: var(--ui-surface-strong);
}

.security-callout-icon {
  flex: none;
  margin-top: 2px;
  color: var(--ui-primary);
  font-size: 15px;
}

.security-warning {
  border: 1px solid color-mix(in srgb, #d97706 32%, var(--ui-border));
  color: var(--ui-ink);
  background: color-mix(in srgb, #f59e0b 10%, var(--ui-surface-solid));
}

.security-warning-icon {
  flex: none;
  margin-top: 2px;
  color: #d97706;
  font-size: 15px;
}

@media (max-width: 768px) {
  .totp-setup-grid {
    grid-template-columns: 1fr;
  }

  .setup-fields {
    grid-template-columns: 1fr;
  }

  .entry-inline-actions {
    width: 100%;
    padding-top: 0;
  }
}
</style>
