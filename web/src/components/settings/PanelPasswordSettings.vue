<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useToastStore } from '@/stores/toast'
import { useUserStore } from '@/stores/user'

const userStore = useUserStore()
const toast = useToastStore()
const form = ref({ old: '', next: '', confirm: '' })
const busy = ref(false)
const error = ref('')

const mismatch = computed(() => !!form.value.confirm && form.value.next !== form.value.confirm)
const canSubmit = computed(() => !!form.value.old && !!form.value.next && !!form.value.confirm && !mismatch.value)

async function submit() {
  if (busy.value || !canSubmit.value)
    return
  busy.value = true
  error.value = ''
  try {
    const data = await userStore.changePanelPassword(form.value.old, form.value.next)
    if (!data.ok)
      throw new Error(data.error || '修改失败')
    form.value = { old: '', next: '', confirm: '' }
    toast.success('登录密码已更新')
  }
  catch (cause: any) {
    error.value = String(cause?.response?.data?.error || cause?.message || '修改失败')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="farm-card rounded-lg p-4">
    <h3 class="mb-1 text-lg text-gray-900 font-bold dark:text-gray-100">
      修改登录密码
    </h3>
    <p class="mb-3 text-sm text-gray-500">
      当前账号：{{ userStore.username || '普通用户' }}。修改后其他设备上的登录不受影响。
    </p>
    <form class="space-y-3" @submit.prevent="submit()">
      <BaseInput
        id="panel-password-old" v-model="form.old" type="password" label="原密码"
        autocomplete="current-password" :disabled="busy"
      />
      <BaseInput
        id="panel-password-new" v-model="form.next" type="password" label="新密码"
        autocomplete="new-password" :disabled="busy"
      />
      <BaseInput
        id="panel-password-confirm" v-model="form.confirm" type="password" label="确认新密码"
        autocomplete="new-password" :disabled="busy"
      />
      <p v-if="mismatch" role="alert" class="text-sm text-red-600 dark:text-red-400">
        两次输入的新密码不一致
      </p>
      <p v-else-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">
        {{ error }}
      </p>
      <BaseButton type="submit" size="sm" :loading="busy" :disabled="!canSubmit">
        保存新密码
      </BaseButton>
    </form>
  </section>
</template>
