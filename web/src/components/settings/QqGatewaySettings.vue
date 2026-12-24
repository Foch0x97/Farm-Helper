<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import SettingsSectionHeader from './SettingsSectionHeader.vue'

const form = reactive({ qqQrLogin: false, napCatEndpoint: '', napCatSignature: '' })
const hasSignature = ref(false)
const busy = ref(false)
const message = ref('')
const failed = ref(false)
async function load() {
  try {
    const { data } = await api.get('/api/settings/qq-gateway', { skipErrorToast: true })
    if (!data.ok)
      throw new Error(data.error || '读取失败')
    form.qqQrLogin = data.data.qqQrLogin
    form.napCatEndpoint = data.data.napCatEndpoint
    hasSignature.value = data.data.hasSignature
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
    hasSignature.value = data.data.hasSignature
    form.napCatSignature = ''
    message.value = '已保存'
  }
  catch (e) {
    failed.value = true
    message.value = getApiErrorMessage(e, '保存失败')
  }
  finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <section class="farm-card rounded-lg p-4 space-y-4">
    <SettingsSectionHeader title="本地 NapCat 扫码" icon="i-carbon-qr-code" />
    <BaseSwitch v-model="form.qqQrLogin" label="允许使用本地 NapCat 扫码" />
    <div class="grid max-w-2xl gap-3 sm:grid-cols-2">
      <BaseInput v-model="form.napCatEndpoint" label="NapCat 授权网关地址" placeholder="http://127.0.0.1:8787" />
      <BaseInput v-model="form.napCatSignature" type="password" label="接口签名" :placeholder="hasSignature ? '已配置，留空保留' : '填写网关的 API_SIGNING_SECRET'" autocomplete="new-password" />
    </div>
    <p class="text-sm opacity-70">
      开启后，获准使用 QQ 的用户可选择本地 NapCat 扫码。
    </p>
    <p v-if="message" :role="failed ? 'alert' : 'status'" class="text-sm" :class="{ 'text-red-500': failed }">
      {{ message }}
    </p>
    <div class="flex justify-end">
      <BaseButton :loading="busy" @click="save">
        保存
      </BaseButton>
    </div>
  </section>
</template>
