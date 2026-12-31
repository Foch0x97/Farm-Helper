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
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import QuietHoursFields from '@/components/ui/QuietHoursFields.vue'
import { useAccountStore } from '@/stores/account'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { saveSettingsToAllAccounts } from '@/utils/bulk-account-settings'

const props = defineProps<{
  panel: 'strategy' | 'automation'
}>()

const strategyKeys = new Set([
  'restaurant_check_min_seconds',
  'restaurant_check_max_seconds',
  'restaurant_friend_check_min_seconds',
  'restaurant_friend_check_max_seconds',
  'restaurant_quiet_enabled',
  'restaurant_quiet_start',
  'restaurant_quiet_end',
  'restaurant_quiet_continue_own',
  'restaurant_action_delay_seconds',
  'restaurant_study_delay_seconds',
  'restaurant_restock_threshold_percent',
])

const patrolFields = [
  { key: 'restaurant_check_min_seconds', label: '巡查最小（秒）' },
  { key: 'restaurant_check_max_seconds', label: '巡查最大（秒）' },
  { key: 'restaurant_friend_check_min_seconds', label: '好友巡查最小（秒）' },
  { key: 'restaurant_friend_check_max_seconds', label: '好友巡查最大（秒）' },
] as const

const automationKeys = new Set([
  'restaurant_auto_orders',
  'restaurant_auto_restock',
  'restaurant_auto_clean_trash',
  'restaurant_auto_tasks',
  'restaurant_auto_daily_gift',
  'restaurant_auto_share',
  'restaurant_auto_clean_social',
  'restaurant_auto_friend_interact',
  'restaurant_auto_study',
  'restaurant_fast_study',
  'restaurant_auto_send_flower',
  'restaurant_flower_friend_gids',
  'restaurant_auto_use_takeout',
  'restaurant_auto_research',
  'restaurant_auto_speed_research',
  'restaurant_auto_staff_claim',
  'restaurant_auto_trust_check',
  'restaurant_auto_hire',
  'restaurant_auto_build',
  'restaurant_auto_skin',
])

const DEFAULTS: Record<string, boolean | number | string | string[]> = {
  restaurant_auto_orders: true,
  restaurant_auto_restock: true,
  restaurant_auto_clean_trash: true,
  restaurant_auto_tasks: true,
  restaurant_auto_daily_gift: true,
  restaurant_auto_share: true,
  restaurant_auto_clean_social: true,
  restaurant_auto_friend_interact: false,
  restaurant_auto_staff_claim: true,
  restaurant_auto_trust_check: true,
  restaurant_auto_study: false,
  restaurant_fast_study: false,
  restaurant_auto_send_flower: false,
  restaurant_flower_friend_gids: [],
  restaurant_auto_use_takeout: false,
  restaurant_auto_research: false,
  restaurant_auto_speed_research: false,
  restaurant_auto_hire: false,
  restaurant_auto_build: false,
  restaurant_auto_skin: false,
  restaurant_check_seconds: 300,
  restaurant_check_minutes: 5,
  restaurant_check_min_seconds: 300,
  restaurant_check_max_seconds: 300,
  restaurant_friend_check_min_seconds: 300,
  restaurant_friend_check_max_seconds: 300,
  restaurant_quiet_enabled: false,
  restaurant_quiet_start: '01:00',
  restaurant_quiet_end: '07:30',
  restaurant_quiet_continue_own: true,
  restaurant_action_delay_seconds: 0,
  restaurant_study_delay_seconds: 0,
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
  const legacySec = Number(rawAuto.restaurant_check_seconds) > 0
    ? Math.max(20, Math.min(3600, Math.round(Number(rawAuto.restaurant_check_seconds))))
    : Math.max(20, Math.min(3600, Math.round((Number(rawAuto.restaurant_check_minutes) || 5) * 60)))
  next.automation = {
    ...DEFAULTS,
    ...rawAuto,
    restaurant_check_min_seconds: Number(rawAuto.restaurant_check_min_seconds) > 0 ? Number(rawAuto.restaurant_check_min_seconds) : legacySec,
    restaurant_check_max_seconds: Number(rawAuto.restaurant_check_max_seconds) > 0 ? Number(rawAuto.restaurant_check_max_seconds) : legacySec,
    restaurant_friend_check_min_seconds: Number(rawAuto.restaurant_friend_check_min_seconds) > 0 ? Number(rawAuto.restaurant_friend_check_min_seconds) : legacySec,
    restaurant_friend_check_max_seconds: Number(rawAuto.restaurant_friend_check_max_seconds) > 0 ? Number(rawAuto.restaurant_friend_check_max_seconds) : legacySec,
  }
  model.value = next
}

function clampInt(val: unknown, min: number, max: number, fallback: number) {
  const n = Number(val)
  if (!Number.isFinite(n))
    return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function buildPatch() {
  const keys = props.panel === 'strategy' ? strategyKeys : automationKeys
  const auto = model.value?.automation || {}
  const out: Record<string, any> = {}
  for (const key of keys) {
    if (key === 'restaurant_check_min_seconds' || key === 'restaurant_check_max_seconds'
      || key === 'restaurant_friend_check_min_seconds' || key === 'restaurant_friend_check_max_seconds') {
      out[key] = clampInt(auto[key], 20, 3600, 300)
    }
    else if (key === 'restaurant_action_delay_seconds') {
      out[key] = clampInt(auto[key], 0, 60, 0)
    }
    else if (key === 'restaurant_study_delay_seconds') {
      out[key] = clampInt(auto[key], 0, 300, 0)
    }
    else if (key === 'restaurant_restock_threshold_percent') {
      out[key] = clampInt(auto[key], 1, 100, 20)
    }
    else if (key === 'restaurant_quiet_start' || key === 'restaurant_quiet_end') {
      out[key] = String(auto[key] || (key === 'restaurant_quiet_start' ? '01:00' : '07:30'))
    }
    else if (key === 'restaurant_flower_friend_gids') {
      out[key] = Array.isArray(auto[key])
        ? auto[key].map((v: unknown) => String(v ?? '').trim()).filter((v: string) => /^[1-9]\d*$/.test(v))
        : []
    }
    else {
      out[key] = Boolean(auto[key])
    }
  }
  if (props.panel === 'strategy') {
    if (out.restaurant_check_min_seconds > out.restaurant_check_max_seconds)
      throw new Error('餐厅巡查最小秒数不能大于最大秒数')
    if (out.restaurant_friend_check_min_seconds > out.restaurant_friend_check_max_seconds)
      throw new Error('好友餐厅巡查最小秒数不能大于最大秒数')
    out.restaurant_check_seconds = out.restaurant_check_min_seconds
    out.restaurant_check_minutes = Math.max(1, Math.min(60, Math.round(out.restaurant_check_min_seconds / 60)))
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
    const patch = { automation: buildPatch() }
    const summary = await saveSettingsToAllAccounts(api, list, patch)
    showBulkConfirm.value = false
    if (currentAccountId.value)
      await settingStore.fetchSettings(currentAccountId.value)
    if (summary.failed.length === 0)
      toast.success(`已将餐厅${props.panel === 'strategy' ? '策略设置' : '自动控制'}保存到全部 ${summary.succeeded.length} 个账号`)
    else
      toast.warning(`已保存 ${summary.succeeded.length}/${summary.total} 个账号，${summary.failed.length} 个失败`)
  }
  catch (cause) {
    showBulkConfirm.value = false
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
        <template v-if="props.panel === 'strategy'">
          <div class="rst-strategy-pair">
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

            <StrategySettingsCard title="操作延迟" icon="i-carbon-timer" tone="amber">
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput
                  v-model.number="model.automation.restaurant_action_delay_seconds"
                  label="自家操作间隔（秒）"
                  type="number"
                  min="0"
                  max="60"
                  step="1"
                />
                <BaseInput
                  v-model.number="model.automation.restaurant_study_delay_seconds"
                  label="好友偷师间隔（秒）"
                  type="number"
                  min="0"
                  max="300"
                  step="1"
                />
              </div>
              <p class="m-0 text-xs text-[var(--ui-muted)]">
                操作间隔用于连续的餐厅补货/经营动作或好友偷师巡查，设为 0 时关闭额外间隔。
              </p>
            </StrategySettingsCard>
          </div>

          <div class="rst-strategy-pair">
            <StrategySettingsCard title="巡查间隔" icon="i-carbon-time" tone="blue">
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput
                  v-for="field in patrolFields" :key="field.key"
                  v-model.number="model.automation[field.key]"
                  :label="field.label"
                  type="number"
                  min="20"
                  max="3600"
                  step="1"
                />
              </div>
              <p class="m-0 text-xs text-[var(--ui-muted)]">
                自家与好友巡查在最小与最大秒数之间随机间隔执行（20–3600 秒），最小与最大一致即为固定间隔。
              </p>
            </StrategySettingsCard>

            <StrategySettingsCard title="静默时段" icon="i-carbon-moon" tone="violet">
              <div class="flex flex-col gap-3">
                <div class="rst-compact-switch">
                  <BaseSwitch v-model="model.automation.restaurant_quiet_enabled" label="启用静默时段" />
                </div>
                <QuietHoursFields
                  v-model:start="model.automation.restaurant_quiet_start"
                  v-model:end="model.automation.restaurant_quiet_end"
                  :disabled="!model.automation.restaurant_quiet_enabled"
                />
                <div class="rst-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.restaurant_quiet_continue_own"
                    label="静默时继续自家巡查"
                    :disabled="!model.automation.restaurant_quiet_enabled"
                  />
                </div>
                <p class="m-0 text-xs text-[var(--ui-muted)]">
                  静默时暂停好友偷师巡查；继续自家时暂缓研发、雇佣、使用外卖与装修消耗。起止时间相同表示全天静默，以北京时间为准。
                </p>
              </div>
            </StrategySettingsCard>
          </div>
        </template>

        <AutomationSettingsForm
          v-else
          v-model="model"
          in-restaurant
          panel="automation"
          hide-save
          :account-id="currentAccountId"
          :connected="currentAccountConnected"
          :saving="saving"
          @save="save"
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

.rst-strategy-pair :deep(.strategy-card) {
  height: 100%;
}

@media (max-width: 1099px) {
  .rst-strategy-pair {
    grid-template-columns: minmax(0, 1fr);
  }
}

.rst-compact-switch :deep(.base-switch) {
  width: auto;
  flex-direction: row;
  justify-content: flex-start;
  gap: 10px;
}

@media (max-width: 639px) {
  .rst-compact-switch :deep(.base-switch) {
    width: 100%;
    flex-direction: row-reverse;
    justify-content: space-between;
    min-height: 40px;
  }
}
</style>
