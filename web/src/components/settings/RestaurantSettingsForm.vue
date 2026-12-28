<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import AutomationSettingsForm from '@/components/settings/AutomationSettingsForm.vue'
import SettingsSaveBar from '@/components/settings/SettingsSaveBar.vue'
import StrategySettingsCard from '@/components/settings/StrategySettingsCard.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { saveSettingsToAllAccounts } from '@/utils/bulk-account-settings'

const props = defineProps<{
  panel: 'strategy' | 'automation'
}>()

const strategyKeys = new Set([
  'restaurant_check_seconds',
  'restaurant_restock_threshold_percent',
])

const automationKeys = new Set([
  'restaurant_auto_orders',
  'restaurant_auto_restock',
  'restaurant_auto_tasks',
  'restaurant_auto_daily_gift',
  'restaurant_auto_study',
  'restaurant_auto_use_takeout',
  'restaurant_auto_research',
  'restaurant_auto_staff_claim',
  'restaurant_auto_hire',
  'restaurant_auto_build',
  'restaurant_auto_skin',
])

const DEFAULTS: Record<string, boolean | number> = {
  restaurant_auto_orders: true,
  restaurant_auto_restock: true,
  restaurant_auto_tasks: true,
  restaurant_auto_daily_gift: true,
  restaurant_auto_staff_claim: true,
  restaurant_auto_study: false,
  restaurant_auto_use_takeout: false,
  restaurant_auto_research: false,
  restaurant_auto_hire: false,
  restaurant_auto_build: false,
  restaurant_auto_skin: false,
  restaurant_check_seconds: 300,
  restaurant_check_minutes: 5,
  restaurant_restock_threshold_percent: 20,
}

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()

const { accounts, currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected } = storeToRefs(useStatusStore())
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

const model = ref<any>({ automation: { ...DEFAULTS } })
const saving = ref(false)
const bulkSaving = ref(false)
const showBulkConfirm = ref(false)
const error = ref('')

const canBulkSaveAccounts = computed(() => (accounts.value || []).length > 1)
const ready = computed(() => !!currentAccountId.value && loadedAccountId.value === currentAccountId.value)

function syncFromStore() {
  if (!settings.value) {
    model.value = { automation: { ...DEFAULTS } }
    return
  }
  const next = JSON.parse(JSON.stringify(settings.value))
  const rawAuto = next.automation || {}
  const fallbackSeconds = Number(rawAuto.restaurant_check_seconds) > 0
    ? Number(rawAuto.restaurant_check_seconds)
    : Math.max(30, Math.min(3600, Math.round((Number(rawAuto.restaurant_check_minutes) || 5) * 60)))
  next.automation = { ...DEFAULTS, ...rawAuto, restaurant_check_seconds: fallbackSeconds }
  model.value = next
}

function buildPatch() {
  const keys = props.panel === 'strategy' ? strategyKeys : automationKeys
  const auto = model.value?.automation || {}
  const out: Record<string, any> = {}
  for (const key of keys) {
    if (key === 'restaurant_check_seconds') {
      const sec = Math.max(30, Math.min(3600, Math.round(Number(auto[key]) || 300)))
      out.restaurant_check_seconds = sec
      out.restaurant_check_minutes = Math.max(1, Math.min(60, Math.round(sec / 60)))
    }
    else if (key === 'restaurant_restock_threshold_percent') {
      out[key] = Math.max(1, Math.min(100, Math.round(Number(auto[key]) || 20)))
    }
    else {
      out[key] = Boolean(auto[key])
    }
  }
  return out
}

async function load() {
  error.value = ''
  const accountId = currentAccountId.value
  if (!accountId)
    return
  try {
    const ok = await settingStore.fetchSettings(accountId)
    if (accountId !== currentAccountId.value)
      return
    if (!ok)
      throw new Error('餐厅设置读取失败')
    syncFromStore()
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '餐厅设置读取失败')
  }
}

watch([ready, settings], ([loaded]) => {
  if (loaded && !saving.value)
    syncFromStore()
}, { immediate: true })

async function save() {
  const accountId = currentAccountId.value
  if (!accountId || saving.value || !ready.value)
    return
  saving.value = true
  error.value = ''
  try {
    const result = await settingStore.saveSettings(accountId, { automation: buildPatch() })
    if (accountId !== currentAccountId.value)
      return
    if (result.ok || result.saved)
      syncFromStore()
    if (result.unconfirmed && result.saved)
      toast.warning(result.error || '设置已保存，等待运行中的账号确认')
    else if (result.ok)
      toast.success(props.panel === 'strategy' ? '餐厅策略设置已保存' : '餐厅自动控制已保存')
    else
      throw new Error(result.error || '保存失败')
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '餐厅设置保存失败')
  }
  finally {
    saving.value = false
  }
}

async function confirmSaveAll() {
  if (bulkSaving.value || saving.value || !ready.value)
    return
  const list = accounts.value || []
  if (!list.length) {
    showBulkConfirm.value = false
    return
  }
  bulkSaving.value = true
  error.value = ''
  try {
    const summary = await saveSettingsToAllAccounts(api, list, { automation: buildPatch() })
    showBulkConfirm.value = false
    if (currentAccountId.value)
      await settingStore.fetchSettings(currentAccountId.value)
    if (summary.failed.length === 0)
      toast.success(`已将餐厅${props.panel === 'strategy' ? '策略设置' : '自动控制'}保存到全部 ${summary.succeeded.length} 个账号`)
    else
      toast.warning(`已保存 ${summary.succeeded.length}/${summary.total} 个账号，${summary.failed.length} 个失败`)
  }
  catch (cause) {
    error.value = getApiErrorMessage(cause, '批量保存餐厅设置失败')
  }
  finally {
    bulkSaving.value = false
  }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-4">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后配置餐厅自动化与巡查策略" icon="i-carbon-user-avatar" />
    <template v-else>
      <p v-if="error" class="text-sm text-[var(--ui-danger)]" role="alert">
        {{ error }}
      </p>
      <p v-if="settingsLoading && !ready" class="py-8 text-center text-sm text-[var(--ui-muted)]" role="status">
        <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
        加载中...
      </p>
      <BaseButton v-else-if="!ready" variant="secondary" size="sm" @click="load">
        重新读取餐厅设置
      </BaseButton>

      <template v-else>
        <div v-if="props.panel === 'strategy'" class="rst-strategy-pair">
          <StrategySettingsCard title="巡查间隔" icon="i-carbon-time" tone="blue">
            <BaseInput
              v-model.number="model.automation.restaurant_check_seconds"
              label="餐厅巡查间隔（秒）"
              type="number"
              min="30"
              max="3600"
              step="10"
            />
            <p class="m-0 text-xs text-[var(--ui-muted)]">
              每隔指定秒数自动进入餐厅场景执行已启用的经营与领奖任务（30–3600 秒），建议设为 180–300 秒。
            </p>
          </StrategySettingsCard>

          <StrategySettingsCard title="补货阈值" icon="i-carbon-restaurant" tone="amber">
            <BaseInput
              v-model.number="model.automation.restaurant_restock_threshold_percent"
              label="低库存自动补货阈值（%）"
              type="number"
              min="1"
              max="100"
              step="1"
            />
            <p class="m-0 text-xs text-[var(--ui-muted)]">
              任意已上架餐槽余量低于该百分比时自动补满；配合「低库存自动补货」开关生效。
            </p>
          </StrategySettingsCard>
        </div>

        <AutomationSettingsForm
          v-else
          v-model="model"
          in-restaurant
          panel="automation"
          hide-save
          :account-id="currentAccountId"
          :connected="currentAccountConnected"
          :saving="saving"
        >
          <template v-if="$slots['rail-footer']" #rail-footer>
            <slot name="rail-footer" />
          </template>
        </AutomationSettingsForm>

        <SettingsSaveBar>
          <BaseButton
            v-if="canBulkSaveAccounts"
            variant="secondary"
            size="md"
            :loading="bulkSaving"
            :disabled="saving || bulkSaving"
            @click="showBulkConfirm = true"
          >
            保存到所有账号
          </BaseButton>
          <BaseButton variant="primary" size="md" :loading="saving" :disabled="bulkSaving" @click="save">
            {{ props.panel === 'strategy' ? '保存策略设置' : '保存自动控制' }}
          </BaseButton>
        </SettingsSaveBar>
      </template>
    </template>

    <ConfirmModal
      :show="showBulkConfirm"
      :title="props.panel === 'strategy' ? '批量保存餐厅策略到所有账号' : '批量保存餐厅自动控制到所有账号'"
      :message="`确定将当前餐厅${props.panel === 'strategy' ? '策略设置' : '自动控制'}同步保存到全部 ${(accounts || []).length} 个账号吗？会覆盖其他账号的同类配置。`"
      confirm-text="确定保存"
      :loading="bulkSaving"
      @cancel="showBulkConfirm = false"
      @confirm="confirmSaveAll"
    />
  </div>
</template>

<style scoped>
.rst-strategy-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: stretch;
}

@media (max-width: 1099px) {
  .rst-strategy-pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
