<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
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
  timeZone: 'Asia/Shanghai',
  deviceInfo: { ...defaultDeviceInfo },
})
const defaultSystemConfig = ref({
  serverUrl: '',
  clientVersion: '',
  wxClientVersion: '',
  os: 'Windows',
  timeZone: 'Asia/Shanghai',
  deviceInfo: { ...defaultDeviceInfo },
})
const devicePresets = ref<any[]>([])
const selectedPresetId = ref('')
const timeZoneOptions = ref([
  { label: '北京时间 / 上海（UTC+8）', value: 'Asia/Shanghai' },
])
const osOptions = [
  { label: 'Windows', value: 'Windows' },
  { label: 'iOS', value: 'iOS' },
  { label: 'Android', value: 'Android' },
]

function normalizeSystemConfig(source: any, fallback: any) {
  return {
    serverUrl: source?.serverUrl || fallback.serverUrl || '',
    clientVersion: source?.clientVersion || fallback.clientVersion || '',
    wxClientVersion: source?.wxClientVersion || fallback.wxClientVersion || '',
    os: source?.os || 'Windows',
    timeZone: source?.timeZone || fallback.timeZone || 'Asia/Shanghai',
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
      if (Array.isArray(data.data.timeZones) && data.data.timeZones.length) {
        timeZoneOptions.value = data.data.timeZones.map((option: any) => ({
          label: String(option.label || option.value || ''),
          value: String(option.value || 'Asia/Shanghai'),
        }))
      }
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
    localSystemConfig.value.clientVersion = localSystemConfig.value.deviceInfo.clientVersion
    localSystemConfig.value.os = localSystemConfig.value.deviceInfo.os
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
  <section class="farm-card rounded-lg p-4">
    <SettingsSectionHeader title="运行环境" icon="i-carbon-settings-adjust" description="此面板用户的时区与设备参数，重新连接后生效" />

    <div v-if="systemConfigLoading" class="py-8 text-center text-gray-500">
      <span class="i-svg-spinners-90-ring-with-bg inline-block text-2xl" />
    </div>
    <div v-else class="space-y-3">
      <div v-if="devicePresets.length" class="border border-gray-200 rounded-lg bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/30">
        <label class="mb-2 block text-sm text-gray-700 font-medium dark:text-gray-300">设备预设</label>
        <div class="flex flex-wrap gap-2">
          <NButton
            v-for="preset in devicePresets"
            :key="preset.id"
            size="small"
            :type="selectedPresetId === preset.id ? 'primary' : 'default'"
            :secondary="selectedPresetId !== preset.id"
            :title="preset.description"
            @click="applyDevicePreset(preset.id)"
          >
            {{ preset.name }}
          </NButton>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <BaseInput
          v-if="userStore.userInfo?.role === 'admin'"
          v-model="localSystemConfig.serverUrl"
          label="服务器地址"
          type="text"
          placeholder="wss://..."
        />
        <div>
          <BaseSelect
            v-model="localSystemConfig.timeZone"
            label="系统时区"
            :options="timeZoneOptions"
          />
          <p class="mt-1 text-xs text-gray-500 leading-relaxed dark:text-gray-400">
            礼包、任务、安静时段和日志均以此时区为准。
          </p>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3">
        <div class="border border-gray-200 rounded-lg bg-gray-50/70 p-3 dark:border-gray-700 dark:bg-gray-900/30">
          <label class="mb-2 block text-sm text-gray-700 font-medium dark:text-gray-300">系统</label>
          <div class="flex flex-wrap gap-2">
            <NButton
              v-for="option in osOptions"
              :key="option.value"
              size="small"
              :type="localSystemConfig.deviceInfo.os === option.value ? 'primary' : 'default'"
              :secondary="localSystemConfig.deviceInfo.os !== option.value"
              @click="localSystemConfig.deviceInfo.os = option.value; localSystemConfig.os = option.value"
            >
              {{ option.label }}
            </NButton>
          </div>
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

      <div class="flex justify-end gap-2 border-t pt-3 dark:border-gray-700">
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
