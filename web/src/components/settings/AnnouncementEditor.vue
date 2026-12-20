<script setup lang="ts">
import { ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import SettingsSectionHeader from './SettingsSectionHeader.vue'

const title = ref('')
const text = ref('')
const busy = ref(false)
const result = ref('')
const requestId = ref('')
watch([title, text], () => {
  requestId.value = ''
}, { flush: 'sync' })
async function publish() {
  if (busy.value)
    return
  busy.value = true
  result.value = ''
  requestId.value ||= `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
  try {
    const response = await api.post('/api/admin/announcements', { title: title.value, text: text.value, requestId: requestId.value }, { skipErrorToast: true })
    if (!response.data.ok)
      throw new Error(response.data.error)
    result.value = `公告已发送给 ${response.data.data.recipients} 名用户${response.data.data.pushFailures ? `，${response.data.data.pushFailures} 名用户的外部推送失败` : ''}`
    title.value = ''
    text.value = ''
    requestId.value = ''
  }
  catch (error) { result.value = getApiErrorMessage(error) }
  finally { busy.value = false }
}
</script>

<template>
  <section class="feature-surface space-y-4">
    <SettingsSectionHeader title="公告" icon="i-carbon-bullhorn" />
    <BaseInput v-model="title" label="公告标题" :maxlength="160" :disabled="busy" />
    <label class="block space-y-2"><span class="text-sm">公告内容</span><textarea v-model="text" class="block min-h-32 w-full border farm-input rounded-xl p-3" maxlength="1200" :disabled="busy" /></label>
    <p v-if="result" role="status" class="text-sm">
      {{ result }}
    </p>
    <div class="flex justify-end">
      <BaseButton :loading="busy" :disabled="!title.trim() || !text.trim()" @click="publish">
        发布公告
      </BaseButton>
    </div>
  </section>
</template>
