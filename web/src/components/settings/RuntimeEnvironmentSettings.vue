<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'
import SettingsSectionHeader from './SettingsSectionHeader.vue'

const userStore = useUserStore()
const toast = useToastStore()
function showAlert(message: string, tone = 'primary') {
  if (tone === 'danger')
    toast.error(message)
  else
    toast.success(message)
}
const systemConfigSaving = ref(false)
const systemConfigLoading = ref(false)
const savedSystemConfigSnapshot = ref('')

const defaultDeviceInfo = {
  os: 'Windows',
  clientVersion: '',
  sysSoftware: 'Windows 10',
  network: 'wifi',
  memory: '16384',
  deviceId: 'DESKTOP-PC<WPC>',
  userAgent: '',
}

const localSystemConfig = ref({
  serverUrl: '',
  clientVersion: '',
  wxClientVersion: '',
  os: 'Windows',
  deviceInfo: { ...defaultDeviceInfo },
})
const defaultSystemConfig = ref({
  serverUrl: '',
  clientVersion: '',
  wxClientVersion: '',
  os: 'Windows',
  deviceInfo: { ...defaultDeviceInfo },
})
const devicePresets = ref<any[]>([])
const selectedPresetId = ref('')

function inferOsFromSysSoftware(sysSoftware: string, fallback: string): string {
  const text = String(sysSoftware || '').toLowerCase()
  if (text.includes('ios') || text.includes('iphone') || text.includes('ipad'))
    return 'iOS'
  if (text.includes('android'))
    return 'Android'
  if (text.includes('win'))
    return 'Windows'
  return fallback || 'Windows'
}

function normalizeSystemConfig(source: any, fallback: any) {
  return {
    serverUrl: source?.serverUrl || fallback.serverUrl || '',
    clientVersion: source?.clientVersion || fallback.clientVersion || '',
    wxClientVersion: source?.wxClientVersion || fallback.wxClientVersion || '',
    os: source?.os || 'Windows',
    deviceInfo: source?.deviceInfo ? { ...fallback.deviceInfo, ...source.deviceInfo } : { ...fallback.deviceInfo },
  }
}

async function loadDevicePresets() {
  try {
    const { data } = await api.get('/api/settings/device-presets')
    if (data?.ok && Array.isArray(data.data))
      devicePresets.value = data.data
  }
  catch (e) {
    console.error('加载设备预设失败:', e)
  }
}

function applyDevicePreset(presetId: string) {
  const preset = devicePresets.value.find(item => item.id === presetId)
  if (!preset)
    return
  const deviceInfo = { ...defaultDeviceInfo, ...(preset.deviceInfo || {}) }
  localSystemConfig.value = {
    ...localSystemConfig.value,
    os: deviceInfo.os || 'Windows',
    clientVersion: deviceInfo.clientVersion || '',
    deviceInfo,
  }
  selectedPresetId.value = presetId
}

async function loadSystemConfig() {
  systemConfigLoading.value = true
  try {
    const { data } = await api.get('/api/settings/system-config')
    if (data?.ok) {
      defaultSystemConfig.value = normalizeSystemConfig(data.data.default, defaultSystemConfig.value)
      localSystemConfig.value = normalizeSystemConfig(data.data.current || data.data.default, defaultSystemConfig.value)
      savedSystemConfigSnapshot.value = JSON.stringify(localSystemConfig.value)
    }
  }
  catch (e) {
    console.error('加载系统配置失败:', e)
  }
  finally {
    systemConfigLoading.value = false
  }
}

async function handleSaveSystemConfig() {
  systemConfigSaving.value = true
  try {
    const inferredOs = inferOsFromSysSoftware(localSystemConfig.value.deviceInfo.sysSoftware, localSystemConfig.value.deviceInfo.os || localSystemConfig.value.os)
    localSystemConfig.value.deviceInfo.os = inferredOs
    localSystemConfig.value.clientVersion = localSystemConfig.value.deviceInfo.clientVersion
    localSystemConfig.value.os = inferredOs
    const { data } = await api.post('/api/settings/system-config', localSystemConfig.value)
    if (data?.ok)
      savedSystemConfigSnapshot.value = JSON.stringify(localSystemConfig.value)
    showAlert(data?.ok ? '系统配置已保存，连接参数在下次登录时生效' : getApiErrorMessage(data, '保存失败'), data?.ok ? 'primary' : 'danger')
  }
  catch (e: any) {
    showAlert(`保存失败: ${getApiErrorMessage(e, '未知错误')}`, 'danger')
  }
  finally {
    systemConfigSaving.value = false
  }
}

async function handleResetSystemConfig() {
  systemConfigSaving.value = true
  try {
    const { data } = await api.post('/api/settings/system-config/reset')
    if (data?.ok) {
      localSystemConfig.value = normalizeSystemConfig(data.data.current || data.data.saved, defaultSystemConfig.value)
      selectedPresetId.value = ''
      savedSystemConfigSnapshot.value = JSON.stringify(localSystemConfig.value)
      showAlert('系统配置已重置，连接参数在下次登录时生效', 'primary')
    }
    else {
      showAlert(getApiErrorMessage(data, '重置失败'), 'danger')
    }
  }
  catch (e: any) {
    showAlert(`重置失败: ${getApiErrorMessage(e, '未知错误')}`, 'danger')
  }
  finally {
    systemConfigSaving.value = false
  }
}

const dirty = computed(() => Boolean(savedSystemConfigSnapshot.value) && JSON.stringify(localSystemConfig.value) !== savedSystemConfigSnapshot.value)
useUnsavedEditGuard(dirty)
onMounted(() => Promise.all([loadSystemConfig(), loadDevicePresets()]))
</script>

<template>
  <section class="ui-card rounded-xl p-4 sm:p-5">
    <SettingsSectionHeader title="运行环境" icon="i-carbon-settings-adjust" description="此面板用户的连接与设备参数，重新连接后生效" />

    <div v-if="systemConfigLoading" class="py-8 text-center text-[var(--ui-muted)]">
      <span class="i-svg-spinners-90-ring-with-bg inline-block text-2xl" />
    </div>
    <div v-else class="space-y-4">
      <div
        v-if="userStore.userInfo?.role === 'admin' || devicePresets.length"
        class="grid grid-cols-1 items-stretch gap-4"
        :class="{ 'lg:grid-cols-2': userStore.userInfo?.role === 'admin' && devicePresets.length }"
      >
        <div v-if="userStore.userInfo?.role === 'admin'" class="ui-subcard flex flex-col justify-between gap-3 p-4">
          <BaseInput
            v-model="localSystemConfig.serverUrl"
            label="服务器地址"
            type="text"
            placeholder="wss://..."
          />
          <p class="m-0 text-xs text-[var(--ui-muted)] leading-relaxed">
            游戏网关连接地址，通常保持默认即可。
          </p>
        </div>

        <div v-if="devicePresets.length" class="ui-subcard flex flex-col justify-between gap-3 p-4">
          <div>
            <label class="mb-2 block text-sm text-[var(--ui-ink)] font-medium">设备预设</label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="preset in devicePresets"
                :key="preset.id"
                type="button"
                class="preset-chip"
                :class="{ 'is-selected': selectedPresetId === preset.id }"
                :aria-pressed="selectedPresetId === preset.id"
                :title="preset.description"
                @click="applyDevicePreset(preset.id)"
              >
                {{ preset.name }}
              </button>
            </div>
          </div>
          <p class="m-0 text-xs text-[var(--ui-muted)] leading-relaxed">
            选择预设会自动同步平台、系统版本、设备标识与 User-Agent。
          </p>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <BaseInput
          v-model="localSystemConfig.deviceInfo.clientVersion"
          label="QQ 客户端版本"
          type="text"
          :placeholder="defaultSystemConfig.deviceInfo.clientVersion || '从服务器加载中...'"
        />
        <BaseInput
          v-model="localSystemConfig.wxClientVersion"
          label="微信客户端版本"
          type="text"
          :placeholder="defaultSystemConfig.wxClientVersion || '从服务器加载中...'"
        />
        <BaseInput
          v-model="localSystemConfig.deviceInfo.sysSoftware"
          label="系统版本"
          type="text"
          placeholder="Windows 10"
        />
        <BaseInput
          v-model="localSystemConfig.deviceInfo.deviceId"
          label="设备标识"
          type="text"
          placeholder="DESKTOP-PC<WPC>"
        />
        <BaseInput
          v-model="localSystemConfig.deviceInfo.memory"
          label="内存 (MB)"
          type="text"
          placeholder="16384"
        />
        <BaseInput
          v-model="localSystemConfig.deviceInfo.network"
          label="网络"
          type="text"
          placeholder="wifi"
        />
        <BaseInput
          v-model="localSystemConfig.deviceInfo.userAgent"
          class="sm:col-span-2"
          label="User-Agent"
          type="text"
          placeholder="Mozilla/5.0 ..."
        />
      </div>

      <div class="flex justify-end gap-2 border-t border-[var(--ui-border)] pt-3">
        <BaseButton variant="secondary" size="sm" :loading="systemConfigSaving" @click="handleResetSystemConfig">
          重置
        </BaseButton>
        <BaseButton variant="primary" size="sm" :loading="systemConfigSaving" @click="handleSaveSystemConfig">
          保存运行环境
        </BaseButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
.preset-chip {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--glass-input);
  color: var(--ui-ink);
  font-size: 12.5px;
  font-weight: var(--fw-500);
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease,
    color 140ms ease;
}

.preset-chip:hover:not(.is-selected) {
  border-color: var(--ui-border-strong);
  background: var(--ui-surface-strong);
}

.preset-chip.is-selected {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
  font-weight: var(--fw-600);
}
</style>
