<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'
import SettingsSectionHeader from './SettingsSectionHeader.vue'

type QqQrMode = 'companion' | 'external'

interface CompanionSummary {
  tokenPresent: boolean
  webUiUrl: string
  local?: boolean
}

interface CompanionProbe {
  ok: boolean
  tokenPresent: boolean
  webUiReachable: boolean
  pluginLoaded: boolean
  pluginReady: boolean
  loggedIn: boolean
  webUiUrl: string
  message: string
}

const toast = useToastStore()
const form = reactive<{
  qqQrLogin: boolean
  qqQrMode: QqQrMode
  napCatEndpoint: string
  napCatSignature: string
}>({
  qqQrLogin: false,
  qqQrMode: 'external',
  napCatEndpoint: '',
  napCatSignature: '',
})
const hasSignature = ref(false)
const companion = ref<CompanionSummary>({ tokenPresent: false, webUiUrl: 'http://napcat:6099/api', local: false })
const bundledLocal = computed(() => companion.value.local === true)
const probe = ref<CompanionProbe | null>(null)
const busy = ref(false)
const testing = ref(false)
const message = ref('')
const failed = ref(false)

async function load() {
  try {
    const { data } = await api.get('/api/settings/qq-gateway', { skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error || '读取失败')
    form.qqQrLogin = data.data.qqQrLogin === true
    form.qqQrMode = data.data.qqQrMode === 'companion' ? 'companion' : 'external'
    form.napCatEndpoint = data.data.napCatEndpoint || ''
    hasSignature.value = data.data.hasSignature === true
    if (data.data.companion)
      companion.value = data.data.companion
  }
  catch (e) {
    failed.value = true
    message.value = getApiErrorMessage(e, '读取失败')
  }
}

async function save() {
  busy.value = true
  message.value = ''
  failed.value = false
  try {
    const { data } = await api.post('/api/settings/qq-gateway', form, { skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error || '保存失败')
    form.qqQrMode = data.data.qqQrMode === 'companion' ? 'companion' : 'external'
    hasSignature.value = data.data.hasSignature === true
    if (data.data.companion)
      companion.value = data.data.companion
    form.napCatSignature = ''
    message.value = '已保存'
    toast.success('QQ 扫码登录配置已保存')
  }
  catch (e) {
    failed.value = true
    message.value = getApiErrorMessage(e, '保存失败')
  }
  finally {
    busy.value = false
  }
}

async function testCompanion() {
  if (testing.value)
    return
  testing.value = true
  message.value = ''
  failed.value = false
  try {
    const { data } = await api.post('/api/settings/qq-gateway/test', {}, { skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error || '检测失败')
    probe.value = data.data
    if (data.data?.ok)
      toast.success(data.data.message || (bundledLocal.value ? '内置 NapCat 连接正常' : '伴生 NapCat 连接正常'))
    else
      toast.warning(data.data?.message || '伴生 NapCat 尚未就绪')
  }
  catch (e) {
    failed.value = true
    message.value = getApiErrorMessage(e, '检测失败')
  }
  finally {
    testing.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="min-w-0 flex flex-col farm-card rounded-lg p-4 space-y-4">
    <SettingsSectionHeader
      title="QQ 扫码登录（NapCat）"
      icon="i-carbon-qr-code"
      :description="bundledLocal
        ? '已内置 NapCat（免部署，随程序自动启动），也支持外接网关，同时始终保留手动 Code 登录。'
        : '支持 Docker 伴生 NapCat（内置 OpenAuth 插件）或外接网关，同时始终保留手动 Code 登录。'"
    />

    <div class="qq-gateway-controls">
      <BaseSwitch v-model="form.qqQrLogin" label="启用 QQ 扫码登录" />

      <div
        v-liquid-pill="'999px'"
        class="segmented-pill"
        role="tablist"
        aria-label="QQ 扫码接入方式"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="form.qqQrMode === 'companion'"
          :class="{ 'is-active': form.qqQrMode === 'companion' }"
          @click="form.qqQrMode = 'companion'"
        >
          {{ bundledLocal ? '内置 NapCat（免部署）' : 'Docker 伴生容器' }}
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="form.qqQrMode === 'external'"
          :class="{ 'is-active': form.qqQrMode === 'external' }"
          @click="form.qqQrMode = 'external'"
        >
          外接 NapCat 网关
        </button>
      </div>
    </div>

    <div v-if="form.qqQrMode === 'companion'" class="qq-companion-panel">
      <div class="qq-companion-row">
        <span class="qq-companion-label">{{ bundledLocal ? '内置服务' : '共享凭据' }}</span>
        <span class="qq-companion-val" :class="companion.tokenPresent ? 'is-ok' : 'is-warn'">
          {{ bundledLocal
            ? (companion.tokenPresent ? '已随程序内置（免填地址与签名）' : '内置服务未就绪')
            : (companion.tokenPresent ? '已挂载（免填地址与签名）' : '未检测到共享凭据') }}
        </span>
      </div>
      <div v-if="!bundledLocal" class="qq-companion-row">
        <span class="qq-companion-label">启动命令</span>
        <code class="qq-companion-cmd">docker compose --profile napcat up -d --build</code>
      </div>
      <div v-else class="qq-companion-row">
        <span class="qq-companion-label">运行方式</span>
        <span class="qq-companion-val">随程序自动启动，无需 Docker 或额外部署</span>
      </div>
      <p
        v-if="probe"
        class="qq-companion-probe"
        :class="probe.ok ? 'is-ok' : 'is-warn'"
        role="status"
      >
        {{ probe.message }}
      </p>
    </div>

    <div v-else class="grid gap-3 sm:grid-cols-2">
      <BaseInput
        v-model="form.napCatEndpoint"
        label="NapCat 授权网关地址"
        placeholder="http://127.0.0.1:8787"
      />
      <BaseInput
        v-model="form.napCatSignature"
        type="password"
        label="接口签名"
        :placeholder="hasSignature ? '已配置，留空保留' : '填写网关的 API_SIGNING_SECRET'"
        autocomplete="new-password"
      />
    </div>

    <p v-if="message" :role="failed ? 'alert' : 'status'" class="text-sm" :class="{ 'text-red-500': failed }">
      {{ message }}
    </p>

    <div class="mt-auto flex flex-wrap items-center justify-end gap-2">
      <BaseButton
        v-if="form.qqQrMode === 'companion'"
        variant="outline"
        size="sm"
        :loading="testing"
        @click="testCompanion"
      >
        检测连接
      </BaseButton>
      <BaseButton variant="primary" size="sm" :loading="busy" @click="save">
        保存
      </BaseButton>
    </div>
  </section>
</template>

<style scoped>
.qq-gateway-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 14px;
}

.qq-companion-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.qq-companion-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  font-size: 13px;
  line-height: 1.45;
}

.qq-companion-row + .qq-companion-row {
  padding-top: 8px;
  border-top: 1px solid var(--ui-border);
}

.qq-companion-label {
  color: var(--ui-muted);
  flex: none;
}

.qq-companion-val {
  font-weight: var(--fw-600);
}

.qq-companion-val.is-ok {
  color: var(--ui-primary);
}

.qq-companion-val.is-warn {
  color: var(--ui-warning);
}

.qq-companion-cmd {
  padding: 2px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 6px;
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
  font-size: 12px;
  overflow-wrap: anywhere;
  word-break: normal;
}

.qq-companion-probe {
  margin: 2px 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border);
  font-size: 12.5px;
  line-height: 1.5;
}

.qq-companion-probe.is-ok {
  color: var(--ui-primary);
}

.qq-companion-probe.is-warn {
  color: var(--ui-warning);
}
</style>
