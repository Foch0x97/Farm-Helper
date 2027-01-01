<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import ConfirmModal from '@/components/ConfirmModal.vue'
import AutomationSettingsForm from '@/components/settings/AutomationSettingsForm.vue'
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
import SettingsSaveBar from './SettingsSaveBar.vue'

const props = defineProps<{
  panel: 'strategy' | 'automation'
  fertilizerLandTypeOptions: Array<{ label: string, value: string }>
  fertilizerOptions: Array<{ label: string, value: string }>
}>()

const strategyKeys = new Set([
  'ranch_strategy',
  'ranch_bag_fallback',
  'ranch_coop_animal',
  'ranch_shed_animal',
  'ranch_coop_cub_priority',
  'ranch_shed_cub_priority',
  'ranch_coop_rotation',
  'ranch_shed_rotation',
  'ranch_lab_plan',
  'ranch_lab_animals',
  'ranch_lab_animal',
  'ranch_lab_allow_coupon',
  'ranch_lab_coupon_limit',
  'ranch_check_min_seconds',
  'ranch_check_max_seconds',
  'ranch_friend_check_min_seconds',
  'ranch_friend_check_max_seconds',
  'ranch_quiet_enabled',
  'ranch_quiet_start',
  'ranch_quiet_end',
  'ranch_quiet_continue_own',
  'ranch_stocking_delay_seconds',
  'ranch_steal_delay_seconds',
])

const labPlanOptions = [
  { label: '补全极曜图鉴（优先最低成色与最大缺口）', value: 'illustrated' },
  { label: '固定培育一种闪耀动物', value: 'fixed' },
]

const labAnimalChoices = [
  { value: 60002, label: '鸭（3 级）' },
  { value: 60003, label: '鹅（9 级）' },
  { value: 60004, label: '兔子（11 级）' },
  { value: 60005, label: '火鸡（14 级）' },
]

const labFixedAnimalOptions = [
  { value: 0, label: '请选择目标闪耀动物' },
  ...labAnimalChoices,
]

function toggleLabAnimal(animalId: number) {
  const cur: number[] = Array.isArray(model.value?.automation?.ranch_lab_animals)
    ? [...model.value.automation.ranch_lab_animals]
    : []
  const idx = cur.indexOf(animalId)
  if (idx >= 0)
    cur.splice(idx, 1)
  else
    cur.push(animalId)
  model.value.automation.ranch_lab_animals = cur.sort((a, b) => a - b)
}

const patrolFields = [
  { key: 'ranch_check_min_seconds', label: '巡查最小（秒）' },
  { key: 'ranch_check_max_seconds', label: '巡查最大（秒）' },
  { key: 'ranch_friend_check_min_seconds', label: '好友巡查最小（秒）' },
  { key: 'ranch_friend_check_max_seconds', label: '好友巡查最大（秒）' },
] as const

const accountStore = useAccountStore()
const settingStore = useSettingStore()
const toast = useToastStore()
const { accounts, currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected } = storeToRefs(useStatusStore())
const { settings, loading: settingsLoading, loadedAccountId } = storeToRefs(settingStore)

const model = ref<any>({})
const ranchAnimalOptions = ref<Array<{ value: number, label: string, kind: string }>>([])
const animalOptionsLoading = ref(false)
const animalOptionsError = ref('')
const saving = ref(false)
const bulkSaving = ref(false)
const showBulkConfirm = ref(false)
const error = ref('')
const canBulkSaveAccounts = computed(() => (accounts.value || []).length > 1)

const ready = computed(() => !!currentAccountId.value && loadedAccountId.value === currentAccountId.value)
const needsAnimalOptions = computed(() => {
  const auto = model.value.automation
  const strategy = auto?.ranch_strategy === 'bag_priority' ? auto.ranch_bag_fallback : auto?.ranch_strategy
  return props.panel === 'strategy' && (strategy === 'preferred' || strategy === 'rotation')
})
const waitingForAnimalOptions = computed(() => needsAnimalOptions.value && !ranchAnimalOptions.value.length)

function ranchSettingsPatch(automation: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(automation).filter(([key]) => key.startsWith('ranch_')
    && key !== 'ranch_check_minutes' && strategyKeys.has(key) === (props.panel === 'strategy')))
}

function syncFromStore() {
  if (!settings.value) {
    model.value = {}
    return
  }
  const next = JSON.parse(JSON.stringify(settings.value))
  next.automation = { ...next.automation }
  model.value = next
}

function showError(cause: unknown, fallback: string) {
  error.value = getApiErrorMessage(cause, fallback)
}

async function load() {
  error.value = ''
  const accountId = currentAccountId.value
  if (!accountId)
    return
  try {
    const loaded = await settingStore.fetchSettings(accountId)
    if (accountId !== currentAccountId.value)
      return
    if (!loaded)
      throw new Error('牧场策略读取失败')
    syncFromStore()
  }
  catch (cause) {
    showError(cause, '牧场策略读取失败')
  }
}

watch([ready, settings], ([loaded]) => {
  if (loaded && !saving.value)
    syncFromStore()
}, { immediate: true })

watch(needsAnimalOptions, (needed) => {
  if (needed && !ranchAnimalOptions.value.length)
    void loadAnimalOptions()
}, { immediate: true })

async function loadAnimalOptions() {
  if (animalOptionsLoading.value)
    return
  animalOptionsLoading.value = true
  animalOptionsError.value = ''
  try {
    const { data } = await api.get('/api/ranch/automation-options', { skipErrorToast: true } as any)
    if (!data?.ok || !Array.isArray(data.data) || !data.data.length)
      throw new Error(getApiErrorMessage(data, '牧场动物选项读取失败'))
    ranchAnimalOptions.value = data.data
  }
  catch (cause) {
    animalOptionsError.value = getApiErrorMessage(cause, '牧场动物选项读取失败')
  }
  finally {
    animalOptionsLoading.value = false
  }
}

async function save() {
  const accountId = currentAccountId.value
  if (!accountId || saving.value || !ready.value || waitingForAnimalOptions.value)
    return
  saving.value = true
  error.value = ''
  try {
    const result = await settingStore.saveSettings(accountId, { automation: ranchSettingsPatch(model.value.automation) })
    if (accountId !== currentAccountId.value)
      return
    if (result.ok || result.saved)
      syncFromStore()
    if (result.unconfirmed && result.saved)
      toast.warning(result.error || '设置已保存，等待运行中的账号确认')
    else if (result.ok)
      toast.success(props.panel === 'strategy' ? '牧场策略设置已保存' : '牧场自动控制已保存')
    else
      throw new Error(result.error || '保存失败')
  }
  catch (cause) {
    showError(cause, '牧场设置保存失败')
  }
  finally {
    saving.value = false
  }
}

async function confirmSaveAll() {
  if (bulkSaving.value || saving.value || !ready.value || waitingForAnimalOptions.value)
    return
  const list = accounts.value || []
  if (!list.length) {
    showBulkConfirm.value = false
    return
  }
  bulkSaving.value = true
  error.value = ''
  try {
    const patch = { automation: ranchSettingsPatch(model.value.automation) }
    const summary = await saveSettingsToAllAccounts(api, list, patch)
    showBulkConfirm.value = false
    if (currentAccountId.value)
      await settingStore.fetchSettings(currentAccountId.value)
    if (summary.failed.length === 0)
      toast.success(`已将牧场${props.panel === 'strategy' ? '策略设置' : '自动控制'}保存到全部 ${summary.succeeded.length} 个账号`)
    else
      toast.warning(`已保存 ${summary.succeeded.length}/${summary.total} 个账号，${summary.failed.length} 个失败`)
  }
  catch (cause) {
    showError(cause, '批量保存牧场设置失败')
  }
  finally {
    bulkSaving.value = false
  }
}
</script>

<template>
  <div class="page-stack flex flex-col gap-4">
    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后配置牧场自动化与养殖策略" icon="i-carbon-user-avatar" />
    <template v-else>
      <p v-if="error" class="text-sm text-red-600 dark:text-red-400" role="alert">
        {{ error }}
      </p>
      <p v-if="settingsLoading && !ready" class="py-8 text-center text-sm text-gray-500 dark:text-gray-400" role="status">
        <span class="i-carbon-circle-dash mx-auto mb-2 inline-block animate-spin text-2xl" />
        加载中...
      </p>
      <BaseButton v-else-if="!ready" variant="secondary" size="sm" @click="load">
        重新读取牧场设置
      </BaseButton>
      <template v-else>
        <div
          v-if="props.panel === 'strategy'"
          class="ranch-strategy-pair ranch-strategy-pair--top"
          :class="{ 'ranch-strategy-pair--single': model.automation?.ranch_strategy === 'bag_priority' }"
        >
          <AutomationSettingsForm
            v-model="model"
            in-ranch
            :panel="props.panel"
            hide-save
            :ranch-animal-options="ranchAnimalOptions"
            :ranch-animal-options-loading="animalOptionsLoading"
            :ranch-animal-options-error="animalOptionsError"
            :account-id="currentAccountId"
            :connected="currentAccountConnected"
            :saving="saving"
            :fertilizer-land-type-options="props.fertilizerLandTypeOptions"
            :fertilizer-options="props.fertilizerOptions"
            @reload-animals="loadAnimalOptions"
          />
          <StrategySettingsCard title="操作延迟" icon="i-carbon-timer" tone="amber">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <BaseInput v-model.number="model.automation.ranch_stocking_delay_seconds" label="补栏间隔（秒）" type="number" min="0" max="60" step="1" />
              <BaseInput v-model.number="model.automation.ranch_steal_delay_seconds" label="偷取产物间隔（秒）" type="number" min="0" max="300" step="1" />
            </div>
            <p class="m-0 text-xs text-[var(--ui-muted)]">
              操作间隔用于两次连续的自动补栏或偷取产物，设为 0 时关闭额外间隔。
            </p>
          </StrategySettingsCard>
        </div>
        <AutomationSettingsForm
          v-else
          v-model="model"
          in-ranch
          :panel="props.panel"
          hide-save
          :ranch-animal-options="ranchAnimalOptions"
          :ranch-animal-options-loading="animalOptionsLoading"
          :ranch-animal-options-error="animalOptionsError"
          :account-id="currentAccountId"
          :connected="currentAccountConnected"
          :saving="saving"
          :fertilizer-land-type-options="props.fertilizerLandTypeOptions"
          :fertilizer-options="props.fertilizerOptions"
          @reload-animals="loadAnimalOptions"
          @save="save"
        >
          <template v-if="$slots['rail-footer']" #rail-footer>
            <slot name="rail-footer" />
          </template>
        </AutomationSettingsForm>
        <template v-if="props.panel === 'strategy'">
          <div class="ranch-bento-3">
          <StrategySettingsCard title="闪耀培育与极曜图鉴方案" icon="i-carbon-chemistry" tone="violet">
            <div class="flex flex-col gap-3">
              <BaseSelect
                v-model="model.automation.ranch_lab_plan"
                label="培育方案"
                :options="labPlanOptions"
              />
              <BaseSelect
                v-if="model.automation.ranch_lab_plan === 'fixed'"
                v-model="model.automation.ranch_lab_animal"
                label="固定培育动物"
                :options="labFixedAnimalOptions"
              />
              <div v-else class="flex flex-col gap-1.5">
                <span class="text-xs font-medium text-[var(--ui-ink)]">参与补图鉴的闪耀动物（不选表示全部）</span>
                <div class="flex flex-wrap gap-2">
                  <button
                    v-for="opt in labAnimalChoices"
                    :key="opt.value"
                    type="button"
                    class="ranch-lab-chip"
                    :class="{ 'is-selected': (model.automation.ranch_lab_animals || []).includes(opt.value) }"
                    @click="toggleLabAnimal(opt.value)"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>
              <div class="flex flex-col gap-2">
                <div class="ranch-compact-switch">
                  <BaseSwitch
                    v-model="model.automation.ranch_lab_allow_coupon"
                    label="松果用完后允许使用点券培育"
                  />
                </div>
                <BaseInput
                  v-model.number="model.automation.ranch_lab_coupon_limit"
                  label="每周点券培育次数上限（0–3）"
                  type="number"
                  min="0"
                  max="3"
                  step="1"
                  :disabled="!model.automation.ranch_lab_allow_coupon"
                />
              </div>
              <p class="m-0 text-xs text-[var(--ui-muted)]">
                配合「自动控制 → 自动培育闪耀幼崽」生效；补图鉴模式会自动跳过已全部五色极曜的动物，并在本周可用次数用完后暂停至下次刷新。
              </p>
            </div>
          </StrategySettingsCard>

          <div class="ranch-strategy-pair">
            <StrategySettingsCard title="巡查间隔" icon="i-carbon-time" tone="blue">
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <BaseInput
                  v-for="field in patrolFields" :key="field.key"
                  v-model.number="model.automation[field.key]"
                  :label="field.label" type="number" min="20" max="3600" step="1"
                />
              </div>
            </StrategySettingsCard>

            <StrategySettingsCard title="静默时段" icon="i-carbon-moon" tone="violet">
              <div class="flex flex-col gap-3">
                <div class="ranch-compact-switch">
                  <BaseSwitch v-model="model.automation.ranch_quiet_enabled" label="启用静默时段" />
                </div>
                <QuietHoursFields
                  v-model:start="model.automation.ranch_quiet_start"
                  v-model:end="model.automation.ranch_quiet_end"
                  :disabled="!model.automation.ranch_quiet_enabled"
                />
                <div class="ranch-compact-switch">
                  <BaseSwitch v-model="model.automation.ranch_quiet_continue_own" label="静默时继续自家巡查" :disabled="!model.automation.ranch_quiet_enabled" />
                </div>
                <p class="m-0 text-xs text-[var(--ui-muted)]">
                  静默时暂停好友巡查。起止时间相同表示全天静默，以北京时间为准。
                </p>
              </div>
            </StrategySettingsCard>
          </div>
          </div>
        </template>
        <SettingsSaveBar>
          <BaseButton
            v-if="canBulkSaveAccounts"
            variant="secondary"
            size="md"
            :loading="bulkSaving"
            :disabled="saving || bulkSaving || waitingForAnimalOptions"
            @click="showBulkConfirm = true"
          >
            保存到所有账号
          </BaseButton>
          <BaseButton variant="primary" size="md" :loading="saving" :disabled="waitingForAnimalOptions || bulkSaving" @click="save">
            {{ props.panel === 'strategy' ? '保存策略设置' : '保存自动控制' }}
          </BaseButton>
        </SettingsSaveBar>
      </template>
    </template>
    <ConfirmModal
      :show="showBulkConfirm"
      :title="props.panel === 'strategy' ? '批量保存牧场策略到所有账号' : '批量保存牧场自动控制到所有账号'"
      :message="`确定将当前牧场${props.panel === 'strategy' ? '策略设置' : '自动控制'}同步保存到全部 ${(accounts || []).length} 个账号吗？会覆盖其他账号的同类配置。`"
      confirm-text="确定保存"
      :loading="bulkSaving"
      @cancel="showBulkConfirm = false"
      @confirm="confirmSaveAll"
    />
  </div>
</template>

<style scoped>
.ranch-bento-3 {
  display: contents;
}

@media (min-width: 1200px) {
  .ranch-bento-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
    align-items: stretch;
  }

  .ranch-bento-3 > .ranch-strategy-pair {
    display: contents;
  }

  .ranch-bento-3 :deep(.strategy-card) {
    height: 100%;
  }
}

.ranch-strategy-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: stretch;
}

.ranch-strategy-pair--top {
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
}

.ranch-strategy-pair--single {
  grid-template-columns: minmax(0, 1fr);
}

.ranch-strategy-pair--top :deep(.auto-console),
.ranch-strategy-pair--top :deep(.auto-ranch-strategy),
.ranch-strategy-pair--top :deep(.strategy-card) {
  height: 100%;
}

@media (max-width: 1099px) {
  .ranch-strategy-pair {
    grid-template-columns: minmax(0, 1fr);
  }
}

.ranch-compact-switch :deep(.base-switch) {
  width: auto;
  flex-direction: row;
  justify-content: flex-start;
  gap: 10px;
}

.ranch-lab-chip {
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface-soft);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
}

.ranch-lab-chip.is-selected {
  border-color: var(--ui-primary);
  background: var(--ui-primary-soft, rgba(16, 185, 129, 0.14));
  color: var(--ui-primary);
  font-weight: 600;
}

@media (max-width: 639px) {
  .ranch-compact-switch :deep(.base-switch) {
    width: 100%;
    flex-direction: row-reverse;
    justify-content: space-between;
    min-height: 40px;
  }
}
</style>
