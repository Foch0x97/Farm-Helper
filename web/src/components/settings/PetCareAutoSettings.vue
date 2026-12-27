<script setup lang="ts">
import type { AutomationConfig } from '@/stores/setting'
import { storeToRefs } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { usePetStore } from '@/stores/pet'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  accountId: string
  connected: boolean
}>()

const automation = defineModel<AutomationConfig>({ required: true })
const petStore = usePetStore()
const toast = useToastStore()
const { dogs } = storeToRefs(petStore)

const catalogDogs = shallowRef<Array<{ id: number, name: string }>>([])
const feeding = ref(false)
const feedResult = ref('')
let feedSeq = 0

const foodOptions = [
  { value: 90004, label: '1 天狗粮' },
  { value: 90005, label: '3 天狗粮' },
  { value: 90006, label: '5 天狗粮' },
]

async function loadCatalogFallback() {
  if (catalogDogs.value.length)
    return
  try {
    const res = await api.get('/api/config/travel-catalog', { skipErrorToast: true } as any)
    const list = res.data?.ok && Array.isArray(res.data?.data?.dogs) ? res.data.data.dogs : []
    catalogDogs.value = list
      .map((d: any) => ({ id: Number(d.id) || 0, name: String(d.name || '').trim() }))
      .filter((d: { id: number, name: string }) => d.id > 0 && d.name)
  }
  catch { /* Static fallback optional. */ }
}

void loadCatalogFallback()

watch([() => props.accountId, () => props.connected], ([id, online]) => {
  feedResult.value = ''
  if (!id || !online)
    return
  if (petStore.accountId !== id || !dogs.value.length)
    void petStore.fetchPetInfo(id)
}, { immediate: true })

const dogOptions = computed(() => {
  const owned = petStore.accountId === props.accountId
    ? dogs.value.filter(dog => dog.owned).map(dog => ({ value: dog.id, label: dog.name }))
    : []
  const options = owned.length
    ? [...owned]
    : catalogDogs.value.map(dog => ({ value: dog.id, label: dog.name }))
  const savedId = Number(automation.value.pet_guard_dog_id || 0)
  if (savedId > 0 && !options.some(opt => opt.value === savedId))
    options.push({ value: savedId, label: `已保存的宠物 #${savedId}` })
  return options
})

const guardEnabled = computed<boolean>({
  get: () => automation.value.pet_maturity_guard === true,
  set: (v) => { automation.value.pet_maturity_guard = v },
})

const guardDogId = computed<number | undefined>({
  get: () => {
    const id = Number(automation.value.pet_guard_dog_id || 0)
    return id > 0 ? id : undefined
  },
  set: (v) => { automation.value.pet_guard_dog_id = Number(v) || 0 },
})

const autoFeed = computed<boolean>({
  get: () => automation.value.pet_auto_feed === true,
  set: (v) => { automation.value.pet_auto_feed = v },
})

const buyFood = computed<boolean>({
  get: () => automation.value.pet_auto_buy_food === true,
  set: (v) => { automation.value.pet_auto_buy_food = v },
})

const buyFoodItem = computed<number>({
  get: () => {
    const id = Number(automation.value.pet_buy_food_item_id || 90004)
    return [90004, 90005, 90006].includes(id) ? id : 90004
  },
  set: (v) => { automation.value.pet_buy_food_item_id = Number(v) || 90004 },
})

const careSummary = computed(() => {
  const parts: string[] = []
  if (guardEnabled.value)
    parts.push('资本模式')
  if (autoFeed.value)
    parts.push('自动喂食')
  if (buyFood.value)
    parts.push('自动购粮')
  return parts.length ? parts.join(' · ') : '已关闭'
})

async function runFeedCheck() {
  const id = props.accountId
  if (!id || !props.connected || feeding.value)
    return
  const seq = ++feedSeq
  feeding.value = true
  feedResult.value = ''
  try {
    const { data } = await api.post('/api/pets/auto-feed/run', {}, {
      headers: { 'x-account-id': id },
      timeout: 30000,
      skipErrorToast: true,
    } as any)
    if (seq !== feedSeq || id !== props.accountId)
      return
    if (!data?.ok)
      throw new Error(data?.error || '自动喂食检查失败')
    const msg = data.data?.message || '已检查狗粮'
    feedResult.value = msg
    if (data.data?.fed || data.data?.bought) {
      toast.success(msg)
      void petStore.fetchPetInfo(id)
    }
  }
  catch (cause) {
    if (seq === feedSeq && id === props.accountId)
      feedResult.value = getApiErrorMessage(cause, '自动喂食检查失败')
  }
  finally {
    if (seq === feedSeq)
      feeding.value = false
  }
}
</script>

<template>
  <section class="pet-care farm-card">
    <header class="pet-care__head">
      <div class="pet-care__identity">
        <span class="pet-care__icon" aria-hidden="true">
          <span class="i-carbon-security" />
        </span>
        <h4 class="pet-care__title">宠物看护与自动喂食</h4>
      </div>
      <span class="pet-care__pill" :class="{ 'is-active': guardEnabled || autoFeed || buyFood }">
        {{ careSummary }}
      </span>
    </header>

    <div class="pet-care__body">
      <section class="pet-group pet-group--first">
        <div class="pet-group__title">
          资本模式
        </div>
        <div class="pet-switch-tile">
          <BaseSwitch v-model="guardEnabled" label="开启资本模式（成熟自动上场守护）" />
        </div>
        <div class="pet-fields" :class="{ 'is-dimmed': !guardEnabled }">
          <BaseSelect
            v-model="guardDogId"
            label="守护宠物"
            placeholder="选择已获得的宠物"
            :disabled="!guardEnabled"
            :options="dogOptions"
          />
          <BaseInput
            v-model.number="automation.pet_guard_lead_seconds"
            label="提前上场（秒）"
            type="number"
            inputmode="numeric"
            :disabled="!guardEnabled"
            :min="5"
            :max="300"
            :step="1"
          />
          <BaseInput
            v-model.number="automation.pet_guard_max_seconds"
            label="最长守护（秒）"
            type="number"
            inputmode="numeric"
            :disabled="!guardEnabled"
            :min="1"
            :max="3600"
            :step="1"
          />
          <BaseInput
            v-model.number="automation.pet_guard_recall_seconds"
            label="延迟收回（秒）"
            type="number"
            inputmode="numeric"
            :disabled="!guardEnabled"
            :min="0"
            :max="300"
            :step="1"
          />
        </div>
        <p class="pet-meta">
          作物快成熟时自动上场，按设置在收获后或达到最长守护时间时收回。
        </p>
      </section>

      <section class="pet-group">
        <div class="pet-group__title">
          自动喂食
        </div>
        <div class="pet-feed-row">
          <div class="pet-switch-tile">
            <BaseSwitch v-model="autoFeed" label="自动喂食狗粮" />
          </div>
          <div class="pet-inline-field" :class="{ 'is-dimmed': !autoFeed }">
            <BaseInput
              v-model.number="automation.pet_feed_keep_days"
              label="保持守护时长（天）"
              type="number"
              inputmode="numeric"
              :disabled="!autoFeed"
              :min="1"
              :max="30"
              :step="1"
            />
          </div>
        </div>
        <p class="pet-meta">
          登录后和每 15 分钟检查狗粮；资本模式上场前剩余不足 60 秒时也会检查补粮。
        </p>
      </section>

      <section class="pet-group">
        <div class="pet-group__title">
          自动购粮
        </div>
        <div class="pet-switch-tile">
          <BaseSwitch v-model="buyFood" label="狗粮不足时自动购买" />
        </div>
        <div class="pet-fields pet-fields--buy" :class="{ 'is-dimmed': !buyFood }">
          <div class="pet-field-span">
            <BaseSelect
              v-model="buyFoodItem"
              label="购买规格"
              :disabled="!buyFood"
              :options="foodOptions"
            />
          </div>
          <BaseInput
            v-model.number="automation.pet_buy_food_min_count"
            label="库存低于（份）"
            type="number"
            inputmode="numeric"
            :disabled="!buyFood"
            :min="1"
            :max="100"
            :step="1"
          />
          <BaseInput
            v-model.number="automation.pet_buy_food_count"
            label="每次最多购买（份）"
            type="number"
            inputmode="numeric"
            :disabled="!buyFood"
            :min="1"
            :max="100"
            :step="1"
          />
        </div>
        <p class="pet-meta">
          按商城实时价格花费钻石，受余额和限购约束。
        </p>
      </section>

      <div class="pet-action-row">
        <BaseButton
          variant="secondary"
          size="sm"
          :loading="feeding"
          :disabled="!connected || !accountId"
          @click="runFeedCheck"
        >
          立即检查狗粮
        </BaseButton>
        <span v-if="feedResult" class="pet-meta" role="status">{{ feedResult }}</span>
        <span v-else class="pet-meta">按当前已保存配置立即执行一次补粮检查</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pet-care {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  padding: 16px 18px 18px;
  border-radius: var(--ui-radius-card);
  container-type: inline-size;
}

.pet-care__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-border);
}

.pet-care__identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.pet-care__icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
  font-size: 16px;
  color: #246a47;
  background: rgba(52, 132, 92, 0.13);
}

:global(.dark) .pet-care__icon {
  color: #7cd4a6;
  background: rgba(52, 132, 92, 0.24);
}

.pet-care__title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--fw-650);
  letter-spacing: -0.2px;
  color: var(--ui-ink);
}

.pet-care__pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.pet-care__pill.is-active {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.pet-care__body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  padding-top: 12px;
}

.pet-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 0;
  border-top: 1px solid var(--ui-border);
  min-width: 0;
}

.pet-group--first {
  padding-top: 2px;
  border-top: none;
}

.pet-group__title {
  font-size: 12.5px;
  font-weight: var(--fw-650);
  color: var(--ui-muted);
  line-height: 1.3;
}

.pet-switch-tile {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 38px;
  min-width: 0;
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.pet-switch-tile :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 10px;
}

.pet-switch-tile :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.38;
  text-align: left;
}

.pet-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
  align-items: end;
  transition: opacity 0.16s ease;
}

.pet-fields.is-dimmed,
.pet-inline-field.is-dimmed {
  opacity: 0.52;
}

.pet-field-span {
  grid-column: 1 / -1;
}

.pet-feed-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(130px, 165px);
  gap: 10px 12px;
  align-items: end;
}

.pet-inline-field {
  min-width: 0;
  transition: opacity 0.16s ease;
}

.pet-action-row {
  margin-top: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ui-border);
}

.pet-meta {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ui-muted);
}

@container (max-width: 420px) {
  .pet-fields,
  .pet-feed-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 639px) {
  .pet-care {
    padding: 14px;
    border-radius: 16px;
  }

  .pet-switch-tile {
    min-height: 44px;
    background: var(--ui-surface-solid);
  }
}
</style>
