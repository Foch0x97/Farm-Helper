<script setup lang="ts">
import type { Account } from '@/stores/account'
import { isAxiosError } from 'axios'
import { computed, onUnmounted, ref, watch } from 'vue'
import api from '@/api'
import StrategySettingsCard from '@/components/settings/StrategySettingsCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useToastStore } from '@/stores/toast'

interface HarvestLink {
  mainAccountId: string | null
  altAccountIds: string[]
  eligibleMainAccountIds: string[]
}

interface HarvestLinkResponse {
  ok: boolean
  data?: HarvestLink
  error?: string
}

const props = defineProps<{
  accountId: string
  accounts: Account[]
}>()

const emit = defineEmits<{
  openAccount: [accountId: string]
}>()

const toast = useToastStore()
const link = ref<HarvestLink | null>(null)
const chosenMain = ref('')
const loading = ref(false)
const saving = ref(false)
const error = ref('')
let controller: AbortController | null = null
let loadSeq = 0

const endpoint = computed(() => `/api/accounts/${encodeURIComponent(props.accountId)}/harvest-link`)
const selectableMainIds = computed(() => link.value?.eligibleMainAccountIds ?? [])
const canSave = computed(() => Boolean(link.value
  && link.value.altAccountIds.length === 0
  && chosenMain.value !== link.value.mainAccountId
  && selectableMainIds.value.includes(chosenMain.value)
  && !saving.value))

const roleSummary = computed(() => {
  if (!link.value)
    return loading.value ? '读取中' : '未关联'
  if (link.value.mainAccountId)
    return '小号'
  if (link.value.altAccountIds.length)
    return `大号 · ${link.value.altAccountIds.length} 个小号`
  return '未关联'
})

const roleActive = computed(() => Boolean(link.value?.mainAccountId || link.value?.altAccountIds.length))

function accountLabel(id: string) {
  const account = props.accounts.find(item => String(item.id) === id)
  const name = account?.name || account?.nick
  return name ? `${name} (#${id})` : `账号 #${id}`
}

function applyLink(response: HarvestLinkResponse, fallback: string) {
  if (!response.ok || !response.data)
    throw new Error(response.error || fallback)
  link.value = response.data
  chosenMain.value = response.data.mainAccountId || ''
}

function errorMessage(cause: unknown, fallback: string) {
  if (isAxiosError<HarvestLinkResponse>(cause))
    return cause.response?.data?.error || fallback
  return cause instanceof Error ? cause.message : fallback
}

async function loadLink() {
  controller?.abort()
  const seq = ++loadSeq
  const id = String(props.accountId || '').trim()
  error.value = ''
  link.value = null
  chosenMain.value = ''
  if (!id) {
    loading.value = false
    return
  }
  const currentController = new AbortController()
  controller = currentController
  loading.value = true
  try {
    const { data } = await api.get<HarvestLinkResponse>(endpoint.value, {
      skipErrorToast: true,
      signal: currentController.signal,
    } as any)
    if (seq !== loadSeq)
      return
    applyLink(data, '读取收获关联失败，请重试')
  }
  catch (cause: unknown) {
    if (seq === loadSeq && !currentController.signal.aborted)
      error.value = errorMessage(cause, '读取收获关联失败，请重试')
  }
  finally {
    if (seq === loadSeq)
      loading.value = false
  }
}

async function saveLink(mainAccountId: string | null) {
  if (mainAccountId === null ? !link.value?.mainAccountId || saving.value : !canSave.value)
    return

  const fallback = mainAccountId ? '保存关联失败，请重试' : '解除关联失败，请重试'
  saving.value = true
  error.value = ''
  try {
    const { data } = await api.put<HarvestLinkResponse>(
      endpoint.value,
      { mainAccountId },
      { skipErrorToast: true } as any,
    )
    applyLink(data, fallback)
    toast.success(mainAccountId ? '收获关联已保存' : '已解除关联，小号恢复原有收获规则')
  }
  catch (cause: unknown) {
    error.value = errorMessage(cause, fallback)
  }
  finally {
    saving.value = false
  }
}

watch(() => props.accountId, () => {
  void loadLink()
}, { immediate: true })

onUnmounted(() => {
  controller?.abort()
})
</script>

<template>
  <StrategySettingsCard
    icon="i-carbon-connection-signal"
    icon-tone="blue"
    title="大小号收获联动"
    collapsible
    :default-open="false"
    :summary="roleSummary"
    :summary-active="roleActive"
  >
    <div class="harvest-link-body">
      <p v-if="loading && !link" role="status" class="harvest-link-muted">
        正在读取收获关联…
      </p>

      <div v-if="error" class="harvest-link-error" role="alert">
        <span>{{ error }}</span>
        <BaseButton v-if="!saving" size="sm" variant="text" @click="loadLink">
          重新读取
        </BaseButton>
      </div>

      <template v-if="link">
        <div class="harvest-link-status-row">
          <span class="harvest-link-label">当前角色</span>
          <strong class="harvest-link-role">{{ roleSummary }}</strong>
        </div>

        <div v-if="link.mainAccountId" class="harvest-link-status-row">
          <span class="harvest-link-label">关联大号</span>
          <span class="harvest-link-value">{{ accountLabel(link.mainAccountId) }}</span>
        </div>

        <div v-if="link.altAccountIds.length" class="harvest-link-alts">
          <span class="harvest-link-label">已关联小号（{{ link.altAccountIds.length }}）</span>
          <div class="harvest-link-chips">
            <BaseButton
              v-for="id in link.altAccountIds"
              :key="id"
              size="sm"
              variant="secondary"
              @click="emit('openAccount', id)"
            >
              {{ accountLabel(id) }}
            </BaseButton>
          </div>
        </div>

        <form v-if="!link.altAccountIds.length" class="harvest-link-form" @submit.prevent="saveLink(chosenMain)">
          <label v-if="selectableMainIds.length" class="harvest-link-field">
            <span class="harvest-link-label">选择大号账号</span>
            <select v-model="chosenMain" :disabled="saving" class="harvest-link-select">
              <option value="" disabled>
                请选择同平台大号
              </option>
              <option v-for="id in selectableMainIds" :key="id" :value="id">
                {{ accountLabel(id) }}
              </option>
            </select>
          </label>
          <p v-else class="harvest-link-muted">
            暂无可关联的同平台大号（须归属当前面板用户、平台相同且非同一游戏账号）。
          </p>
          <div class="harvest-link-actions">
            <BaseButton v-if="selectableMainIds.length" type="submit" size="sm" variant="primary" :loading="saving" :disabled="!canSave">
              保存关联
            </BaseButton>
            <BaseButton v-if="link.mainAccountId" size="sm" variant="outline" :disabled="saving" @click="saveLink(null)">
              解除关联
            </BaseButton>
          </div>
        </form>

        <p class="harvest-link-hint">
          关联后小号成熟会优先等待大号定向偷取，再凭回执或服务端记录放行收获；小号巡查自动避开关联大号。同 IP 多账号高频联动存在风控风险，请按需开启。
        </p>
      </template>
    </div>
  </StrategySettingsCard>
</template>

<style scoped>
.harvest-link-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
}

.harvest-link-status-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ui-bg-soft) 55%, var(--ui-surface-solid));
}

.harvest-link-label {
  color: var(--ui-muted);
  font-weight: 500;
}

.harvest-link-role,
.harvest-link-value {
  color: var(--ui-ink);
  font-weight: 600;
  word-break: break-all;
}

.harvest-link-alts {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.harvest-link-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.harvest-link-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.harvest-link-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.harvest-link-select {
  width: 100%;
  max-width: 360px;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-solid);
  color: var(--ui-ink);
  font-size: 13px;
}

.harvest-link-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.harvest-link-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--ui-danger, #dc2626) 10%, transparent);
  color: var(--ui-danger, #dc2626);
}

.harvest-link-muted,
.harvest-link-hint {
  margin: 0;
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.5;
}
</style>
