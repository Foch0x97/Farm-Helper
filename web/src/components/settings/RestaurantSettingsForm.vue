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
import BaseSelect from '@/components/ui/BaseSelect.vue'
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
  'restaurant_research_priority',
  'restaurant_dish_strategy',
  'restaurant_fallback_strategy',
  'restaurant_main_dish',
  'restaurant_side_dish',
  'restaurant_allow_stock_loss',
  'restaurant_shelf_slot_mode',
  'restaurant_coin_budget_enabled',
  'restaurant_coin_daily_limit',
  'restaurant_coin_reserve',
  'restaurant_auto_buy_takeout_count',
  'restaurant_hire_hours',
  'restaurant_hire_duration_by_grade',
  'restaurant_hire_allow_no_buff',
  'restaurant_auto_dismiss',
  'restaurant_dismiss_min_grade',
  'restaurant_skin_strategy',
])

const skinStrategyOptions = [
  { label: '纯最高分优先（推荐冲档）', value: 'score' },
  { label: '同主题套装优先（美观统一）', value: 'set_first' },
]

const researchPriorityOptions = [
  { label: '高等级优先（高收益/高经验菜优先）', value: 'high' },
  { label: '低等级优先（低成本快研、清空低级菜）', value: 'low' },
]

const hireHoursOptions = [
  { label: '6 小时', value: 6 },
  { label: '12 小时', value: 12 },
  { label: '24 小时', value: 24 },
]

const dismissMinGradeOptions = [
  { label: '2 级及以上特长', value: 2 },
  { label: '仅 3 级特长', value: 3 },
]

const dishStrategyOptions = [
  { label: '收益优先（净利润最高）', value: 'profit' },
  { label: '经验优先（单份经验最高）', value: 'exp' },
  { label: '等级优先（解锁等级最高）', value: 'level' },
  { label: '指定菜品优先', value: 'preferred' },
]

const fallbackStrategyOptions = [
  { label: '收益优先', value: 'profit' },
  { label: '经验优先', value: 'exp' },
  { label: '等级优先', value: 'level' },
]

const shelfSlotModeOptions = [
  { label: '填满所有已解锁槽位（默认）', value: 'all' },
  { label: '仅维护 1 号最优槽位（其余空槽留空）', value: 'single_best' },
]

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
  'restaurant_auto_shelf',
  'restaurant_auto_recycle',
  'restaurant_auto_tasks',
  'restaurant_auto_daily_gift',
  'restaurant_auto_share',
  'restaurant_auto_clean_social',
  'restaurant_auto_friend_interact',
  'restaurant_auto_study',
  'restaurant_fast_study',
  'restaurant_auto_send_flower',
  'restaurant_flower_friend_gids',
  'restaurant_auto_buy_takeout',
  'restaurant_auto_buy_takeout_diamond',
  'restaurant_auto_buy_takeout_voucher',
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
  restaurant_auto_shelf: false,
  restaurant_auto_recycle: false,
  restaurant_dish_strategy: 'profit',
  restaurant_fallback_strategy: 'profit',
  restaurant_main_dish: 0,
  restaurant_side_dish: 0,
  restaurant_allow_stock_loss: false,
  restaurant_shelf_slot_mode: 'all',
  restaurant_auto_tasks: true,
  restaurant_auto_daily_gift: true,
  restaurant_auto_share: true,
  restaurant_auto_clean_social: true,
  restaurant_auto_friend_interact: true,
  restaurant_auto_staff_claim: true,
  restaurant_auto_trust_check: true,
  restaurant_auto_study: false,
  restaurant_fast_study: false,
  restaurant_auto_send_flower: false,
  restaurant_flower_friend_gids: [],
  restaurant_auto_buy_takeout: false,
  restaurant_auto_buy_takeout_diamond: false,
  restaurant_auto_buy_takeout_voucher: true,
  restaurant_auto_buy_takeout_count: 1,
  restaurant_auto_use_takeout: false,
  restaurant_auto_research: false,
  restaurant_research_priority: 'high',
  restaurant_auto_speed_research: false,
  restaurant_auto_hire: false,
  restaurant_hire_hours: 6,
  restaurant_hire_duration_by_grade: false,
  restaurant_hire_allow_no_buff: true,
  restaurant_auto_dismiss: false,
  restaurant_dismiss_min_grade: 2,
  restaurant_auto_build: false,
  restaurant_auto_skin: false,
  restaurant_skin_strategy: 'score',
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
  restaurant_coin_budget_enabled: false,
  restaurant_coin_daily_limit: 0,
  restaurant_coin_reserve: 0,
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

const selectedScheme = ref<{ title: string, width: number, height: number, hasPayload: boolean } | null>(null)
async function loadSelectedScheme() {
  const id = String(currentAccountId.value || '')
  if (!id || props.panel !== 'strategy') {
    selectedScheme.value = null
    return
  }
  try {
    const res = await api.get('/api/restaurant/decor-hub/state', {
      headers: { 'x-account-id': id },
      skipErrorToast: true,
    })
    const sel = res.data?.data?.selected
    if (sel && String(currentAccountId.value || '') === id) {
      selectedScheme.value = {
        title: String(sel.title || '默认方案'),
        width: Number(sel.width || 0),
        height: Number(sel.height || 0),
        hasPayload: Boolean(sel.hasPayload),
      }
    }
  }
  catch {
    if (String(currentAccountId.value || '') === id)
      selectedScheme.value = null
  }
}

watch([currentAccountId, () => props.panel], () => {
  void loadSelectedScheme()
}, { immediate: true })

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
    restaurant_skin_strategy: rawAuto.restaurant_skin_strategy === 'set_first' ? 'set_first' : 'score',
    restaurant_research_priority: rawAuto.restaurant_research_priority === 'low' ? 'low' : 'high',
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
    else if (key === 'restaurant_auto_buy_takeout_count') {
      out[key] = clampInt(auto[key], 1, 20, 1)
    }
    else if (key === 'restaurant_hire_hours') {
      const h = Number(auto[key])
      out[key] = h === 24 ? 24 : h === 12 ? 12 : 6
    }
    else if (key === 'restaurant_dismiss_min_grade') {
      out[key] = Number(auto[key]) === 3 ? 3 : 2
    }
    else if (key === 'restaurant_coin_daily_limit' || key === 'restaurant_coin_reserve'
      || key === 'restaurant_main_dish' || key === 'restaurant_side_dish') {
      const n = Number(auto[key])
      out[key] = Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0
    }
    else if (key === 'restaurant_dish_strategy' || key === 'restaurant_fallback_strategy' || key === 'restaurant_shelf_slot_mode') {
      out[key] = String(auto[key] || DEFAULTS[key])
    }
    else if (key === 'restaurant_skin_strategy') {
      out[key] = auto[key] === 'set_first' ? 'set_first' : 'score'
    }
    else if (key === 'restaurant_research_priority') {
      out[key] = auto[key] === 'low' ? 'low' : 'high'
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
          <!-- 方案 A：响应式三列 Bento 网格（6 张均衡卡片 2×3，彻底消除半屏空白） -->
          <div class="rst-bento-3">
            <StrategySettingsCard title="上架与换菜策略" icon="i-carbon-restaurant" tone="green">
              <div class="flex flex-col gap-3">
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BaseSelect
                    v-model="model.automation.restaurant_dish_strategy"
                    label="自动选菜策略"
                    :options="dishStrategyOptions"
                  />
                  <BaseSelect
                    v-model="model.automation.restaurant_shelf_slot_mode"
                    label="餐槽填充模式"
                    :options="shelfSlotModeOptions"
                  />
                </div>
                <div v-if="model.automation.restaurant_dish_strategy === 'preferred'" class="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <BaseInput
                    v-model.number="model.automation.restaurant_main_dish"
                    label="指定主餐 ID"
                    type="number"
                    min="0"
                    step="1"
                  />
                  <BaseInput
                    v-model.number="model.automation.restaurant_side_dish"
                    label="指定配餐 ID"
                    type="number"
                    min="0"
                    step="1"
                  />
                  <BaseSelect
                    v-model="model.automation.restaurant_fallback_strategy"
                    label="不可用时回退"
                    :options="fallbackStrategyOptions"
                  />
                </div>
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BaseInput
                    v-model.number="model.automation.restaurant_restock_threshold_percent"
                    label="低库存自动补货阈值（%）"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                  />
                  <BaseSelect
                    v-model="model.automation.restaurant_research_priority"
                    label="自动研发顺序"
                    :options="researchPriorityOptions"
                  />
                </div>
                <div class="rst-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.restaurant_allow_stock_loss"
                    label="未开回收旧菜时也允许带库存直接换菜"
                  />
                </div>
                <p class="m-0 text-xs text-[var(--ui-muted)]">
                  低于阈值优先给高收益菜补货，资金紧张时按余额部分补货。
                </p>
              </div>
            </StrategySettingsCard>

            <StrategySettingsCard title="金币预算与外卖限额" icon="i-carbon-currency" tone="amber">
              <div class="flex flex-col gap-3">
                <div class="rst-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.restaurant_coin_budget_enabled"
                    label="启用美食金币消费护栏"
                  />
                </div>
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BaseInput
                    v-model.number="model.automation.restaurant_coin_daily_limit"
                    label="每日美食金币上限（0 不限）"
                    type="number"
                    min="0"
                    step="100"
                    :disabled="!model.automation.restaurant_coin_budget_enabled"
                  />
                  <BaseInput
                    v-model.number="model.automation.restaurant_coin_reserve"
                    label="美食金币保底余额（0 不限）"
                    type="number"
                    min="0"
                    step="100"
                    :disabled="!model.automation.restaurant_coin_budget_enabled"
                  />
                </div>
                <BaseInput
                  v-model.number="model.automation.restaurant_auto_buy_takeout_count"
                  label="自动购买外卖每日上限（每通道 1–20 份）"
                  type="number"
                  min="1"
                  max="20"
                  step="1"
                />
                <p class="m-0 text-xs text-[var(--ui-muted)]">
                  预算护栏约束补货、研发、雇佣、扩建与家具升级消耗。
                </p>
              </div>
            </StrategySettingsCard>

            <StrategySettingsCard title="员工雇佣策略" icon="i-carbon-events" tone="green">
              <div class="flex flex-col gap-3">
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <BaseSelect
                    v-model="model.automation.restaurant_hire_hours"
                    label="默认雇佣班次时长"
                    :options="hireHoursOptions"
                    :disabled="model.automation.restaurant_hire_duration_by_grade"
                  />
                  <BaseSelect
                    v-model="model.automation.restaurant_dismiss_min_grade"
                    label="满员替换触发品阶"
                    :options="dismissMinGradeOptions"
                    :disabled="!model.automation.restaurant_auto_dismiss"
                  />
                </div>
                <div class="rst-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.restaurant_hire_duration_by_grade"
                    label="按特长品阶自动匹配班次（3级24h / 2级12h）"
                  />
                </div>
                <div class="rst-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.restaurant_hire_allow_no_buff"
                    label="空位时允许无特长候选补位"
                  />
                </div>
                <div class="rst-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.restaurant_auto_dismiss"
                    label="满员时自动替换无特长或低阶重复员工"
                  />
                </div>
              </div>
            </StrategySettingsCard>

            <StrategySettingsCard title="装修与换肤策略" icon="i-carbon-paint-brush" tone="green">
              <div class="flex flex-col gap-3">
                <BaseSelect
                  v-model="model.automation.restaurant_skin_strategy"
                  label="自动换肤策略"
                  :options="skinStrategyOptions"
                />
                <div class="rst-scheme-strip">
                  <div class="min-w-0">
                    <span class="rst-scheme-strip__label">当前跟随方案</span>
                    <div class="rst-scheme-strip__value">
                      <strong class="truncate">{{ selectedScheme?.title || '默认方案' }}</strong>
                      <span v-if="selectedScheme?.hasPayload && selectedScheme.width > 0" class="rst-scheme-strip__size">
                        {{ selectedScheme.width }}×{{ selectedScheme.height }}
                      </span>
                      <span v-else class="rst-scheme-strip__size">
                        未保存方案
                      </span>
                    </div>
                  </div>
                  <div class="rst-scheme-strip__actions">
                    <BaseButton to="/restaurant/decor?tab=layouts" variant="secondary" size="sm">
                      切换方案
                    </BaseButton>
                    <BaseButton to="/restaurant/decor?tab=layouts&sub=workshop" variant="text" size="sm">
                      逛创意工坊 →
                    </BaseButton>
                  </div>
                </div>
                <p class="m-0 text-xs text-[var(--ui-muted)]">
                  在「自动控制」开启自动装修后，将严格按当前选中方案随扩建逐步补摆，不打乱手摆布局。
                </p>
              </div>
            </StrategySettingsCard>

            <StrategySettingsCard title="操作延迟与巡查间隔" icon="i-carbon-time" tone="blue">
              <div class="flex flex-col gap-3">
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
              </div>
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
                  静默时暂停好友偷师巡查；继续自家时暂缓研发、雇佣、外卖与装修消耗。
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
.rst-bento-3 {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

.rst-bento-3 :deep(.strategy-card) {
  height: 100%;
}

@media (min-width: 760px) {
  .rst-bento-3 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1200px) {
  .rst-bento-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.rst-compact-switch :deep(.base-switch) {
  width: auto;
  flex-direction: row;
  justify-content: flex-start;
  gap: 10px;
}

.rst-scheme-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.rst-scheme-strip__label {
  display: block;
  font-size: 11.5px;
  color: var(--ui-muted);
}

.rst-scheme-strip__value {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  font-size: 13.5px;
  color: var(--ui-ink);
}

.rst-scheme-strip__size {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ui-surface);
  border: 1px solid var(--ui-border);
  font-size: 11px;
  color: var(--ui-muted);
  font-variant-numeric: tabular-nums;
}

.rst-scheme-strip__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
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
