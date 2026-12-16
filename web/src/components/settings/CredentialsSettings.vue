<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useUserStore } from '@/stores/user'

const route = useRoute()
const userStore = useUserStore()
const section = ref<HTMLElement | null>(null)
const username = ref('')
const oldPassword = ref('')
const newPassword = ref('')
const confirmation = ref('')
const saving = ref(false)
const loginPath = ref('')
const error = ref('')
const isAdmin = computed(() => userStore.userInfo?.role === 'admin')
const mustChangePassword = computed(() => isAdmin.value && userStore.userInfo?.mustChangePassword)
const dirty = computed(() => Boolean(username.value || oldPassword.value || newPassword.value || confirmation.value))

useUnsavedEditGuard(dirty)
watch([section, () => route.hash], ([element, hash]) => {
  if (element && (hash === '#admin-credentials' || hash === '#login-credentials'))
    element.scrollIntoView({ block: 'start' })
}, { flush: 'post' })

async function save() {
  if (saving.value || loginPath.value)
    return
  const newUsername = username.value.trim()
  error.value = ''
  if (!oldPassword.value || (!newUsername && !newPassword.value)) {
    error.value = '请输入当前密码，并填写需要修改的用户名或新密码。'
    section.value?.querySelector<HTMLInputElement>(oldPassword.value ? '[name="new-username"]' : '[name="current-password"]')?.focus()
    return
  }
  if (mustChangePassword.value && !newPassword.value) {
    error.value = '请先设置新密码。'
    section.value?.querySelector<HTMLInputElement>('[name="new-password"]')?.focus()
    return
  }
  if (newPassword.value !== confirmation.value) {
    error.value = '两次输入的新密码不一致。'
    section.value?.querySelector<HTMLInputElement>('[name="confirm-password"]')?.focus()
    return
  }

  saving.value = true
  try {
    const result = isAdmin.value
      ? await userStore.changeAdminCredentials(oldPassword.value, newPassword.value, newUsername)
      : await userStore.changeOwnCredentials(oldPassword.value, newPassword.value, newUsername)
    if (!result.ok) {
      error.value = result.error || '保存失败，请稍后重试。'
      return
    }
    username.value = ''
    oldPassword.value = ''
    newPassword.value = ''
    confirmation.value = ''
    loginPath.value = result.loginPath || '/login'
    userStore.clearSession()
    window.location.replace(loginPath.value)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '保存失败，请稍后重试。')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <section id="login-credentials" ref="section" class="feature-surface credentials-card" aria-labelledby="login-credentials-title">
    <header class="credentials-heading">
      <span class="credentials-icon i-carbon-password" aria-hidden="true" />
      <div class="min-w-0">
        <h3 id="login-credentials-title" class="credentials-title">
          用户名与密码
        </h3>
        <p class="credentials-detail">
          当前用户名 <strong>{{ userStore.username }}</strong>
        </p>
      </div>
    </header>

    <p v-if="mustChangePassword" class="credentials-detail">
      当前使用默认密码，请先设置新密码。
    </p>

    <form class="credentials-form" autocomplete="on" @submit.prevent="save">
      <div class="credentials-fields">
        <BaseInput v-model="username" label="新用户名" :input-props="{ name: 'new-username', autocomplete: 'username', spellcheck: false, autocapitalize: 'none' }" placeholder="留空则保留当前用户名" />
        <BaseInput v-model="oldPassword" label="当前密码" type="password" :input-props="{ name: 'current-password', autocomplete: 'current-password' }" />
        <BaseInput v-model="newPassword" label="新密码" type="password" :input-props="{ name: 'new-password', autocomplete: 'new-password' }" placeholder="留空则保留当前密码" />
        <BaseInput v-model="confirmation" label="确认新密码" type="password" :input-props="{ name: 'confirm-password', autocomplete: 'new-password' }" />
      </div>

      <p v-if="error" class="feature-error" role="alert">
        {{ error }}
      </p>

      <footer class="credentials-footer">
        <p class="credentials-detail">
          保存后需重新登录。
        </p>
        <BaseButton type="submit" variant="primary" :loading="saving" :disabled="Boolean(loginPath)">
          保存登录信息
        </BaseButton>
      </footer>
    </form>
  </section>
</template>

<style scoped>
.credentials-card {
  scroll-margin-top: 1.25rem;
}

.credentials-heading {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.credentials-icon {
  flex: none;
  margin-block-start: 0.15rem;
  color: var(--ui-primary);
  font-size: 1.25rem;
}

.credentials-title {
  margin: 0 0 0.25rem;
  color: var(--ui-ink);
  font-size: 1rem;
  font-weight: var(--fw-650, 650);
}

.credentials-detail {
  margin: 0;
  color: var(--ui-muted);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

.credentials-detail strong {
  color: var(--ui-ink);
}

.credentials-form,
.credentials-fields {
  display: grid;
  gap: 0.875rem;
}

.credentials-fields {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.credentials-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-top: 0.875rem;
  border-top: 1px solid var(--ui-border);
}

@media (max-width: 640px) {
  .credentials-fields {
    grid-template-columns: 1fr;
  }

  .credentials-footer .base-button {
    width: 100%;
    min-height: 44px;
  }
}
</style>
