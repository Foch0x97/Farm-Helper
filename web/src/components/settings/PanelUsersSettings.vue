<script setup lang="ts">
import { NSwitch } from 'naive-ui/es/switch'
import { computed, onMounted, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import AnnouncementEditor from '@/components/settings/AnnouncementEditor.vue'
import PanelAuditSettings from '@/components/settings/PanelAuditSettings.vue'
import PanelFreeVoucherSettings from '@/components/settings/PanelFreeVoucherSettings.vue'
import PanelVoucherSettings from '@/components/settings/PanelVoucherSettings.vue'
import ProtectedGidsSettings from '@/components/settings/ProtectedGidsSettings.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseDateTimeInput from '@/components/ui/BaseDateTimeInput.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useToastStore } from '@/stores/toast'
import SettingsSectionHeader from './SettingsSectionHeader.vue'

interface PanelUser {
  id: string
  username: string
  enabled: boolean
  expiresAt: number | null
  accountLimit: number
  accountCount: number
  totpEnabled?: boolean
  allowedPlatforms?: Array<'wx' | 'qq'>
}

const users = ref<PanelUser[]>([])
const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const showEditor = ref(false)
const editingUserId = ref('')
const username = ref('')
const accountLimit = ref<string | number>(1)
const expiry = ref<number | null>(null)
const allowWechat = ref(true)
const allowQq = ref(false)
const deleteIds = ref<string[]>([])
const search = ref('')
const statusFilter = ref('all')
const page = ref(1)
const selectedUsers = ref<string[]>([])
const confirmDisable = ref(false)
const showAnnouncementModal = ref(false)
const resetTotpTarget = ref<PanelUser | null>(null)
const options = { skipErrorToast: true }
const pageSize = 30
const statusOptions = [
  { label: '全部状态', value: 'all' },
  { label: '已启用', value: 'active' },
  { label: '七天内到期', value: 'expiring' },
  { label: '已到期', value: 'expired' },
  { label: '已停用', value: 'disabled' },
]

const filteredUsers = computed(() => {
  const term = search.value.trim().toLowerCase()
  const now = Date.now()
  return users.value.filter((user) => {
    if (term && !user.username.includes(term))
      return false
    if (statusFilter.value === 'all')
      return true
    if (!user.enabled)
      return statusFilter.value === 'disabled'
    if (user.expiresAt !== null && user.expiresAt <= now)
      return statusFilter.value === 'expired'
    return statusFilter.value === 'active'
      || (statusFilter.value === 'expiring' && user.expiresAt !== null && user.expiresAt - now <= 7 * 86_400_000)
  })
})
const pageCount = computed(() => Math.max(1, Math.ceil(filteredUsers.value.length / pageSize)))
const pageUsers = computed(() => filteredUsers.value.slice((page.value - 1) * pageSize, page.value * pageSize))
watch([search, statusFilter], () => {
  page.value = 1
})
watch(pageCount, (count) => {
  page.value = Math.min(page.value, count)
})

async function loadUsers() {
  loading.value = true
  error.value = ''
  try {
    const userResponse = await api.get('/api/admin/users', options)
    if (!userResponse.data.ok)
      throw new Error('读取用户失败')
    users.value = userResponse.data.data
    selectedUsers.value = selectedUsers.value.filter(id => users.value.some(user => user.id === id))
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '读取用户管理失败')
  }
  finally {
    loading.value = false
  }
}

function editUser(user: PanelUser) {
  editingUserId.value = user.id
  username.value = user.username
  accountLimit.value = user.accountLimit
  allowWechat.value = (user.allowedPlatforms || ['wx']).includes('wx')
  allowQq.value = (user.allowedPlatforms || ['wx']).includes('qq')
  expiry.value = user.expiresAt
  showEditor.value = true
}

async function submit(action: () => Promise<{ data: { ok?: boolean, error?: string } }>, message: string, onSuccess?: () => void) {
  if (saving.value)
    return
  saving.value = true
  try {
    const { data } = await action()
    if (!data.ok)
      throw new Error(data.error || '保存失败')
    onSuccess?.()
    toast.success(message)
    await loadUsers()
  }
  catch (cause) {
    toast.error(getApiErrorMessage(cause, '保存失败'))
  }
  finally {
    saving.value = false
  }
}

function saveUser() {
  const id = editingUserId.value
  const limit = Number(accountLimit.value)
  const expiresAt = expiry.value
  if (accountLimit.value === '' || !Number.isSafeInteger(limit) || limit < 0 || (expiresAt !== null && !Number.isFinite(expiresAt))) {
    toast.error('请填写有效的账号额度和到期时间')
    return
  }
  const allowedPlatforms = [allowWechat.value && 'wx', allowQq.value && 'qq'].filter(Boolean)
  if (!allowedPlatforms.length) {
    toast.error('至少允许一个游戏平台')
    return
  }
  const data = { accountLimit: limit, expiresAt, allowedPlatforms }
  void submit(
    () => api.patch(`/api/admin/users/${encodeURIComponent(id)}`, data, options),
    '已更新用户',
    () => { showEditor.value = false },
  )
}

function revokeSessions(id: string) {
  void submit(() => api.post(`/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`, {}, options), '已注销该用户的面板会话')
}

function confirmResetTotp() {
  const target = resetTotpTarget.value
  if (!target)
    return
  void submit(
    () => api.post(`/api/admin/users/${encodeURIComponent(target.id)}/reset-totp`, {}, options),
    `已重置 ${target.username} 的二次验证并注销其会话`,
    () => { resetTotpTarget.value = null },
  )
}

function disableSelectedUsers() {
  void submit(() => api.post('/api/admin/users/disable-batch', { ids: selectedUsers.value }, options), '已停用所选用户', () => {
    selectedUsers.value = []
    confirmDisable.value = false
  })
}

function toggleUser(user: PanelUser, value: boolean) {
  void submit(() => api.patch(`/api/admin/users/${encodeURIComponent(user.id)}`, { enabled: value }, options), value ? '已启用用户' : '已停用用户')
}
function deleteUsers() {
  const ids = [...deleteIds.value]
  void submit(() => api.post('/api/admin/users/delete-batch', { ids }, options), '已删除用户及其游戏账号', () => {
    deleteIds.value = []
    selectedUsers.value = selectedUsers.value.filter(id => !ids.includes(id))
    if (ids.includes(editingUserId.value))
      showEditor.value = false
  })
}
onMounted(loadUsers)
</script>

<template>
  <div class="space-y-4">
    <section class="surface-panel rounded-xl p-4">
      <SettingsSectionHeader title="用户管理" icon="i-carbon-user-multiple">
        <div class="flex flex-wrap items-center gap-2">
          <BaseButton size="sm" variant="secondary" @click="showAnnouncementModal = true">
            <span class="i-carbon-bullhorn mr-1" aria-hidden="true" />
            发布公告
          </BaseButton>
          <RefreshButton :loading="loading" @click="loadUsers" />
        </div>
      </SettingsSectionHeader>
      <div class="mt-3 flex flex-wrap items-end gap-2">
        <BaseInput v-model="search" label="搜索用户" />
        <BaseSelect v-model="statusFilter" label="状态" :options="statusOptions" />
        <BaseButton class="user-toolbar-action" variant="secondary" :disabled="!selectedUsers.length || saving" @click="confirmDisable = true">
          停用所选（{{ selectedUsers.length }}）
        </BaseButton>
        <BaseButton class="user-toolbar-action sm:ml-auto" variant="danger" :disabled="!selectedUsers.length || saving" @click="deleteIds = [...selectedUsers]">
          删除所选（{{ selectedUsers.length }}）
        </BaseButton>
      </div>
      <p v-if="error" role="alert" class="mt-3 text-sm text-red-600 dark:text-red-400">
        {{ error }}
      </p>
      <p v-else-if="loading" class="mt-3 text-sm text-gray-500">
        正在读取用户
      </p>
      <p v-else-if="!users.length" class="mt-3 text-sm text-gray-500">
        暂无普通用户
      </p>
      <p v-else-if="!filteredUsers.length" class="mt-3 text-sm text-gray-500">
        没有符合条件的用户
      </p>
      <div v-else class="mt-3">
        <div class="sm:hidden space-y-3">
          <article v-for="user in pageUsers" :key="user.id" class="border border-[var(--ui-border)] rounded-xl p-3 text-sm" :aria-label="`用户 ${user.username}`">
            <div class="min-w-0 flex items-center gap-3">
              <input v-model="selectedUsers" type="checkbox" :value="user.id" :aria-label="`选择 ${user.username}`" :disabled="saving || (selectedUsers.length >= 50 && !selectedUsers.includes(user.id))">
              <NSwitch :value="user.enabled" :loading="saving" :disabled="saving" :aria-label="`启用 ${user.username}`" @update:value="value => toggleUser(user, value)" />
              <span class="min-w-0 break-all font-semibold">{{ user.username }}</span>
              <span v-if="user.totpEnabled" class="text-xs text-[var(--ui-muted)]">2FA</span>
            </div>
            <dl class="grid grid-cols-2 mt-3 gap-3 text-xs">
              <div>
                <dt class="text-[var(--ui-muted)]">
                  到期时间
                </dt><dd class="mt-1">
                  {{ user.expiresAt ? new Date(user.expiresAt).toLocaleString() : '长期有效' }}
                </dd>
              </div>
              <div>
                <dt class="text-[var(--ui-muted)]">
                  游戏账号
                </dt><dd class="mt-1">
                  {{ user.accountCount }} / {{ user.accountLimit }}
                </dd>
              </div>
            </dl>
            <div class="mt-3 flex flex-wrap gap-2 border-t border-[var(--ui-border)] pt-3">
              <BaseButton size="sm" variant="secondary" :disabled="saving" @click="editUser(user)">
                编辑
              </BaseButton>
              <BaseButton size="sm" variant="secondary" :disabled="saving" @click="revokeSessions(user.id)">
                注销会话
              </BaseButton>
              <BaseButton v-if="user.totpEnabled" size="sm" variant="secondary" :disabled="saving" @click="resetTotpTarget = user">
                重置 2FA
              </BaseButton>
              <BaseButton size="sm" variant="danger" :disabled="saving" class="ml-auto" @click="deleteIds = [user.id]">
                删除
              </BaseButton>
            </div>
          </article>
        </div>
        <div class="hidden overflow-x-auto sm:block">
          <table class="min-w-[720px] w-full text-left text-sm">
            <thead>
              <tr>
                <th class="p-2">
                  选择
                </th><th class="p-2">
                  启用
                </th><th class="p-2">
                  用户名
                </th><th class="p-2">
                  到期时间
                </th><th class="p-2">
                  游戏账号
                </th><th class="p-2">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="user in pageUsers" :key="user.id" class="border-t border-[var(--ui-border)]">
                <td class="p-2">
                  <input
                    v-model="selectedUsers" type="checkbox" :value="user.id" :aria-label="`选择 ${user.username}`"
                    :disabled="saving || (selectedUsers.length >= 50 && !selectedUsers.includes(user.id))"
                  >
                </td>
                <td class="p-2">
                  <NSwitch :value="user.enabled" :loading="saving" :disabled="saving" :aria-label="`启用 ${user.username}`" @update:value="value => toggleUser(user, value)" />
                </td>
                <td class="p-2 font-medium">
                  <div class="inline-flex items-center gap-1.5">
                    <span>{{ user.username }}</span>
                    <span
                      v-if="user.totpEnabled"
                      class="inline-flex items-center border border-emerald-500/35 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[11px] text-emerald-700 font-semibold dark:text-emerald-300"
                      title="已开启二次验证"
                    >2FA</span>
                  </div>
                </td>
                <td class="whitespace-nowrap p-2">
                  {{ user.expiresAt ? new Date(user.expiresAt).toLocaleString() : '长期有效' }}
                </td>
                <td class="p-2">
                  {{ user.accountCount }} / {{ user.accountLimit }}
                </td>
                <td class="p-2">
                  <div class="flex flex-wrap gap-2">
                    <BaseButton size="sm" variant="secondary" :disabled="saving" @click="editUser(user)">
                      编辑
                    </BaseButton>
                    <BaseButton size="sm" variant="secondary" :disabled="saving" @click="revokeSessions(user.id)">
                      注销会话
                    </BaseButton>
                    <BaseButton size="sm" variant="danger" :disabled="saving" @click="deleteIds = [user.id]">
                      删除
                    </BaseButton>
                    <BaseButton v-if="user.totpEnabled" size="sm" variant="secondary" :disabled="saving" @click="resetTotpTarget = user">
                      重置 2FA
                    </BaseButton>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="pageCount > 1" class="mt-3 flex items-center justify-end gap-2 text-sm">
          <BaseButton size="sm" variant="secondary" :disabled="page <= 1" @click="page--">
            上一页
          </BaseButton>
          <span>{{ page }} / {{ pageCount }}</span>
          <BaseButton size="sm" variant="secondary" :disabled="page >= pageCount" @click="page++">
            下一页
          </BaseButton>
        </div>
      </div>
    </section>

    <form v-if="showEditor" class="surface-panel rounded-xl p-4 space-y-3" @submit.prevent="saveUser">
      <SettingsSectionHeader :title="`编辑 ${username}`" icon="i-carbon-user-profile" />
      <div class="grid gap-3 sm:grid-cols-2">
        <BaseInput id="panel-quota" v-model="accountLimit" type="number" :min="0" label="游戏账号额度" />
        <BaseDateTimeInput v-model="expiry" label="到期时间（可留空，使用浏览器时区）" :disabled="saving" />
      </div>
      <fieldset class="space-y-2">
        <legend class="text-sm font-medium">
          允许的游戏平台
        </legend>
        <div class="user-platform-switches">
          <BaseSwitch v-model="allowWechat" label="微信" :disabled="saving" />
          <BaseSwitch v-model="allowQq" label="QQ" :disabled="saving" />
        </div>
      </fieldset>
      <div class="flex gap-2">
        <BaseButton type="submit" size="sm" :loading="saving">
          保存
        </BaseButton>
        <BaseButton size="sm" variant="secondary" :disabled="saving" @click="showEditor = false">
          取消
        </BaseButton>
      </div>
    </form>

    <ConfirmModal :show="deleteIds.length > 0" title="删除用户" :message="`将永久删除 ${deleteIds.length} 个用户及其游戏账号、专属配置和通知。此操作无法撤销。`" confirm-text="删除" type="danger" :loading="saving" @confirm="deleteUsers" @cancel="deleteIds = []" />
    <AnnouncementEditor v-model:show="showAnnouncementModal" />
    <PanelVoucherSettings />
    <PanelFreeVoucherSettings />
    <ProtectedGidsSettings />
    <PanelAuditSettings :users="users" />
    <ConfirmModal
      :show="confirmDisable" title="停用选中的用户"
      :message="`将停用 ${selectedUsers.length} 个用户，注销面板会话并停止其挂机。`"
      confirm-text="停用" type="danger" :loading="saving" @confirm="disableSelectedUsers" @cancel="confirmDisable = false"
    />
    <ConfirmModal
      :show="!!resetTotpTarget" title="重置用户二次验证"
      :message="resetTotpTarget ? `将清除用户「${resetTotpTarget.username}」的二次验证绑定并注销其当前会话，用户下次登录时可重新绑定验证器。` : ''"
      confirm-text="确认重置" type="danger" :loading="saving" @confirm="confirmResetTotp" @cancel="resetTotpTarget = null"
    />
  </div>
</template>

<style scoped>
.user-toolbar-action {
  height: 40px;
  min-height: 40px;
}

.user-platform-switches {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 28px;
}

.user-platform-switches :deep(.base-switch) {
  width: fit-content;
  gap: 10px;
}

@media (max-width: 639px) {
  .user-platform-switches {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  .user-platform-switches :deep(.base-switch) {
    width: 100%;
    min-height: 44px;
    flex-direction: row-reverse;
    justify-content: space-between;
  }
}
</style>
