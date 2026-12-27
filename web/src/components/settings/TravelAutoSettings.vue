<script setup lang="ts">
import type { TravelCatalog } from '@/utils/travel-automation'
import { computed, shallowRef, watch } from 'vue'
import api from '@/api'
import SpendingLimitsForm from '@/components/settings/SpendingLimitsForm.vue'
import TravelPetPriority from '@/components/settings/TravelPetPriority.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { travelAsset } from '@/utils/travel-assets'
import {
  buildTravelPackPreview,
  clampTravelInt,
  formatTravelFoodCities,
  formatTravelFoodPrice,
  formatTravelHours,
  normalizeTravelDogStrategy,
  normalizeTravelFoodShortage,
  normalizeTravelFoodStrategy,
  normalizeTravelIdList,
  normalizeTravelToyStrategy,
  TRAVEL_DOG_STRATEGY_OPTIONS,
  TRAVEL_FOOD_SHORTAGE_OPTIONS,
  TRAVEL_FOOD_STRATEGY_OPTIONS,
  TRAVEL_TOY_STRATEGY_OPTIONS,
  travelToyEffectTag,
} from '@/utils/travel-automation'

const { accountId, connected, section = 'all' } = defineProps<{
  accountId: string
  connected: boolean
  section?: 'all' | 'core' | 'pack'
}>()

const automation = defineModel<Record<string, any>>({ required: true })

const cachedCatalog = shallowRef<TravelCatalog | null>(null)
const catalogLoading = shallowRef(false)
const liveFoodStock = shallowRef<Record<string, { owned: number, unlocked: boolean }>>({})
const liveToyStock = shallowRef<Record<string, number>>({})
const selectedFoodToAdd = shallowRef<string | number | undefined>(undefined)
const selectedToyToAdd = shallowRef<string | number | undefined>(undefined)

async function ensureCatalog() {
  if (cachedCatalog.value || catalogLoading.value)
    return
  catalogLoading.value = true
  try {
    const res = await api.get('/api/config/travel-catalog', { skipErrorToast: true } as any)
    if (res.data?.ok && res.data.data)
      cachedCatalog.value = res.data.data
  }
  catch { /* Static catalog fallback stays empty gracefully. */ }
  finally {
    catalogLoading.value = false
  }
}

void ensureCatalog()

watch([() => accountId, () => connected], async ([id, isOnline], _, onCleanup) => {
  liveFoodStock.value = {}
  liveToyStock.value = {}
  if (!id || !isOnline)
    return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const res = await api.get('/api/activity-center/travel', {
      headers: { 'x-account-id': id },
      signal: controller.signal,
      skipErrorToast: true,
    } as any)
    if (controller.signal.aborted || !res.data?.ok || !res.data.data)
      return
    const foodMap: Record<string, { owned: number, unlocked: boolean }> = {}
    for (const f of (res.data.data.foods || []))
      foodMap[String(f.id)] = { owned: Number(f.owned || 0), unlocked: f.unlocked !== false }
    const toyMap: Record<string, number> = {}
    for (const t of (res.data.data.toys || []))
      toyMap[String(t.id)] = Number(t.count || 0)
    liveFoodStock.value = foodMap
    liveToyStock.value = toyMap
  }
  catch { /* Online stock overlay is optional; static catalog works offline. */ }
}, { immediate: true })

const departEnabled = computed<boolean>({
  get: () => automation.value.travel_auto_depart !== false,
  set: (v) => { automation.value.travel_auto_depart = v },
})

const dogStrategy = computed({
  get: () => normalizeTravelDogStrategy(automation.value.travel_auto_dog_strategy),
  set: (v) => { automation.value.travel_auto_dog_strategy = v },
})

const guardProtectMin = computed<number>({
  get: () => clampTravelInt(automation.value.travel_auto_guard_protect_min, 0, 0, 180),
  set: (v) => { automation.value.travel_auto_guard_protect_min = clampTravelInt(v, 0, 0, 180) },
})

const foodStrategy = computed({
  get: () => normalizeTravelFoodStrategy(automation.value.travel_auto_food_strategy),
  set: (v) => { automation.value.travel_auto_food_strategy = v },
})

const foodCount = computed<number>({
  get: () => clampTravelInt(automation.value.travel_auto_food_count, 1, 1, 9),
  set: (v) => { automation.value.travel_auto_food_count = clampTravelInt(v, 1, 1, 9) },
})

const foodShortage = computed({
  get: () => normalizeTravelFoodShortage(automation.value.travel_auto_food_shortage),
  set: (v) => { automation.value.travel_auto_food_shortage = v },
})

const foodPriority = computed<string[]>({
  get: () => normalizeTravelIdList(automation.value.travel_auto_food_priority, 50),
  set: (v) => { automation.value.travel_auto_food_priority = normalizeTravelIdList(v, 50) },
})

const toyStrategy = computed({
  get: () => normalizeTravelToyStrategy(automation.value.travel_auto_toy_strategy),
  set: (v) => { automation.value.travel_auto_toy_strategy = v },
})

const toyReserve = computed<number>({
  get: () => clampTravelInt(automation.value.travel_auto_toy_reserve, 0, 0, 99),
  set: (v) => { automation.value.travel_auto_toy_reserve = clampTravelInt(v, 0, 0, 99) },
})

const toyPriority = computed<string[]>({
  get: () => normalizeTravelIdList(automation.value.travel_auto_toy_priority, 30),
  set: (v) => { automation.value.travel_auto_toy_priority = normalizeTravelIdList(v, 30) },
})

const catalogFoods = computed(() => cachedCatalog.value?.foods || [])
const catalogToys = computed(() => cachedCatalog.value?.toys || [])
const catalogDogs = computed(() => cachedCatalog.value?.dogs || [])

const foodById = computed(() => new Map(catalogFoods.value.map(f => [f.id, f])))
const toyById = computed(() => new Map(catalogToys.value.map(t => [t.id, t])))

const foodSelectOptions = computed(() => catalogFoods.value
  .filter(f => !foodPriority.value.includes(f.id))
  .map((f) => {
    const cities = formatTravelFoodCities(f)
    const price = formatTravelFoodPrice(f)
    const stock = liveFoodStock.value[f.id]
    const stockText = stock !== undefined ? ` · 库存 ${stock.owned}` : ''
    return {
      value: f.id,
      label: `Lv.${f.level} ${f.name}（${cities} · ${price}${stockText}）`,
    }
  }))

const foodPriorityRows = computed(() => foodPriority.value.map((id) => {
  const f = foodById.value.get(id)
  const stock = liveFoodStock.value[id]
  return {
    id,
    name: f?.name || `食物 #${id}`,
    level: f?.level || 0,
    icon: f?.icon ? travelAsset(f.icon) : '',
    cities: f ? formatTravelFoodCities(f) : '',
    price: f ? formatTravelFoodPrice(f) : '',
    isDiamond: f?.currencyId === '1004',
    owned: stock?.owned,
  }
}))

const toySelectOptions = computed(() => catalogToys.value
  .filter(t => !toyPriority.value.includes(t.id))
  .map((t) => {
    const owned = liveToyStock.value[t.id]
    const stockText = owned !== undefined ? ` · 库存 ${owned}` : ''
    return {
      value: t.id,
      label: `${t.name}（${travelToyEffectTag(t)}${stockText}）`,
    }
  }))

const toyPriorityRows = computed(() => toyPriority.value.map((id) => {
  const t = toyById.value.get(id)
  return {
    id,
    name: t?.name || `玩具 #${id}`,
    icon: t?.icon ? travelAsset(t.icon) : '',
    effect: t ? travelToyEffectTag(t) : '',
    owned: liveToyStock.value[id],
  }
}))

function addFood(value: string | number) {
  const id = String(value)
  if (id && !foodPriority.value.includes(id))
    foodPriority.value = [...foodPriority.value, id]
  selectedFoodToAdd.value = undefined
}

function moveFood(index: number, offset: number) {
  const next = [...foodPriority.value]
  const target = index + offset
  if (target < 0 || target >= next.length)
    return
  const moved = next.splice(index, 1)[0]!
  next.splice(target, 0, moved)
  foodPriority.value = next
}

function addToy(value: string | number) {
  const id = String(value)
  if (id && !toyPriority.value.includes(id))
    toyPriority.value = [...toyPriority.value, id]
  selectedToyToAdd.value = undefined
}

function moveToy(index: number, offset: number) {
  const next = [...toyPriority.value]
  const target = index + offset
  if (target < 0 || target >= next.length)
    return
  const moved = next.splice(index, 1)[0]!
  next.splice(target, 0, moved)
  toyPriority.value = next
}

function parseInviteUids(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const token of String(raw || '').split(/[\s,，;；]+/)) {
    const uid = token.trim()
    if (!/^[1-9]\d{4,19}$/.test(uid) || seen.has(uid))
      continue
    seen.add(uid)
    out.push(uid)
  }
  return out
}

const inviteUidsText = shallowRef('')
watch(() => automation.value.travel_auto_invite_uids, (uids) => {
  const normalized = Array.isArray(uids) ? uids.map(u => String(u).trim()).filter(Boolean) : []
  if (JSON.stringify(parseInviteUids(inviteUidsText.value)) !== JSON.stringify(normalized))
    inviteUidsText.value = normalized.join(', ')
}, { immediate: true })

function updateInviteUids(value: string | number | undefined) {
  inviteUidsText.value = String(value || '')
  automation.value.travel_auto_invite_uids = parseInviteUids(inviteUidsText.value)
}

const whitelistCount = computed(() => (automation.value.travel_auto_invite_uids || []).length)
const recipePreview = computed(() => buildTravelPackPreview(automation.value, cachedCatalog.value))
const baseDurationText = computed(() => formatTravelHours(foodCount.value))

const buyCurrencySwitches = [
  { key: 'travel_auto_buy_allow_gold', label: '金币' },
  { key: 'travel_auto_buy_allow_coupon', label: '点券' },
  { key: 'travel_auto_buy_allow_diamond', label: '钻石' },
] as const
</script>

<template>
  <div class="travel-auto" :class="{ 'travel-auto--column': section !== 'all' }">
    <!-- 1. 总控与配方预览 -->
    <section v-if="section === 'all' || section === 'core'" class="travel-split travel-split--first">
      <div class="travel-split__aside">
        <div class="travel-split__title">
          巡查总控
        </div>
      </div>

      <div class="travel-split__main">
        <div class="travel-switch-row">
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_enabled" label="开启宠物旅行自动巡查" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="departEnabled" label="自动派遣出发（关仅领奖）" />
          </div>
        </div>

        <div class="travel-recipe" :class="{ 'is-dimmed': !departEnabled }" aria-live="polite">
          <div class="travel-recipe__bar">
            <span class="travel-recipe__title">下次出发配方预览</span>
            <span class="travel-recipe__duration">基础 {{ baseDurationText }}</span>
          </div>
          <div class="travel-recipe__slots">
            <div class="travel-recipe__slot">
              <img
                v-if="recipePreview.dogIcon"
                :src="travelAsset(recipePreview.dogIcon)"
                alt=""
                width="26"
                height="26"
                class="travel-recipe__img"
              >
              <span v-else class="travel-recipe__glyph i-carbon-compass" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="travel-recipe__k">
                  出游宠物
                </div>
                <div class="travel-recipe__v">
                  {{ recipePreview.dogLabel }}
                </div>
                <div class="travel-recipe__s">
                  {{ recipePreview.dogSub }}
                </div>
              </div>
            </div>

            <div class="travel-recipe__slot">
              <img
                v-if="recipePreview.foodIcon"
                :src="travelAsset(recipePreview.foodIcon)"
                alt=""
                width="26"
                height="26"
                class="travel-recipe__img"
              >
              <span v-else class="travel-recipe__glyph i-carbon-restaurant" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="travel-recipe__k">
                  携带食物
                </div>
                <div class="travel-recipe__v">
                  {{ recipePreview.foodLabel }}
                </div>
                <div class="travel-recipe__s">
                  {{ recipePreview.foodSub }}
                </div>
              </div>
            </div>

            <div class="travel-recipe__slot">
              <img
                v-if="recipePreview.toyIcon"
                :src="travelAsset(recipePreview.toyIcon)"
                alt=""
                width="26"
                height="26"
                class="travel-recipe__img"
              >
              <span v-else class="travel-recipe__glyph i-carbon-gift" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="travel-recipe__k">
                  携带玩具
                </div>
                <div class="travel-recipe__v">
                  {{ recipePreview.toyLabel }}
                </div>
                <div class="travel-recipe__s">
                  {{ recipePreview.toySub }}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 2. 出游宠物 -->
    <section v-if="section === 'all' || section === 'core'" class="travel-split" :class="{ 'is-dimmed': !departEnabled }">
      <div class="travel-split__aside">
        <div class="travel-split__title">
          出游宠物
        </div>
      </div>

      <div class="travel-split__main">
        <div class="travel-field-row">
          <div class="travel-field travel-field--md">
            <BaseSelect
              v-model="dogStrategy"
              label="选宠策略"
              :disabled="!departEnabled"
              :options="[...TRAVEL_DOG_STRATEGY_OPTIONS]"
            />
          </div>
          <div class="travel-field travel-field--switch-inline">
            <BaseSwitch v-model="automation.travel_auto_guard_swap" label="允许收回看护犬出发" :disabled="!departEnabled" />
          </div>
          <div class="travel-field travel-field--stepper" :class="{ 'is-dimmed': !departEnabled || !automation.travel_auto_guard_swap }">
            <span class="travel-field__label">成熟前保护（分）</span>
            <div class="travel-stepper-wrap">
              <div class="travel-stepper">
                <button
                  type="button"
                  class="travel-stepper__btn"
                  :disabled="!departEnabled || !automation.travel_auto_guard_swap || guardProtectMin <= 0"
                  aria-label="减少保护分钟数"
                  @click="guardProtectMin = Math.max(0, guardProtectMin - 10)"
                >
                  <span class="i-carbon-subtract" aria-hidden="true" />
                </button>
                <input
                  v-model.number="guardProtectMin"
                  type="number"
                  inputmode="numeric"
                  autocomplete="off"
                  min="0"
                  max="180"
                  :disabled="!departEnabled || !automation.travel_auto_guard_swap"
                  aria-label="作物临近成熟保护分钟数"
                  class="travel-stepper__input"
                >
                <button
                  type="button"
                  class="travel-stepper__btn"
                  :disabled="!departEnabled || !automation.travel_auto_guard_swap || guardProtectMin >= 180"
                  aria-label="增加保护分钟数"
                  @click="guardProtectMin = Math.min(180, guardProtectMin + 10)"
                >
                  <span class="i-carbon-add" aria-hidden="true" />
                </button>
              </div>
              <span class="travel-stepper-note">{{ guardProtectMin > 0 ? `${guardProtectMin}分内不撤` : '0 不限' }}</span>
            </div>
          </div>
        </div>

        <div v-if="dogStrategy === 'priority'" class="travel-order-pane">
          <div class="travel-order-pane__bar">
            <span class="travel-order-pane__title">出游宠物优先顺序</span>
            <div class="travel-order-pane__switch">
              <BaseSwitch v-model="automation.travel_auto_dog_strict" label="仅派列表内宠物" :disabled="!departEnabled" />
            </div>
          </div>
          <TravelPetPriority
            v-model="automation.travel_auto_dog_priority"
            :account-id="accountId"
            :connected="connected"
            :catalog-dogs="catalogDogs"
            compact
          />
        </div>
      </div>
    </section>

    <!-- 3. 携带食物 -->
    <section v-if="section === 'all' || section === 'pack'" class="travel-split" :class="{ 'travel-split--first': section === 'pack', 'is-dimmed': !departEnabled }">
      <div class="travel-split__aside">
        <div class="travel-split__title">
          携带食物
        </div>
      </div>

      <div class="travel-split__main">
        <div class="travel-field-row">
          <div class="travel-field travel-field--md">
            <BaseSelect
              v-model="foodStrategy"
              label="食物策略"
              :disabled="!departEnabled"
              :options="[...TRAVEL_FOOD_STRATEGY_OPTIONS]"
            />
          </div>

          <div class="travel-field travel-field--stepper">
            <span class="travel-field__label">单趟份数（1~9）</span>
            <div class="travel-stepper-wrap">
              <div class="travel-stepper">
                <button
                  type="button"
                  class="travel-stepper__btn"
                  :disabled="!departEnabled || foodCount <= 1"
                  aria-label="减少食物份数"
                  @click="foodCount = Math.max(1, foodCount - 1)"
                >
                  <span class="i-carbon-subtract" aria-hidden="true" />
                </button>
                <input
                  v-model.number="foodCount"
                  type="number"
                  inputmode="numeric"
                  autocomplete="off"
                  min="1"
                  max="9"
                  :disabled="!departEnabled"
                  aria-label="单趟携带食物份数"
                  class="travel-stepper__input"
                >
                <button
                  type="button"
                  class="travel-stepper__btn"
                  :disabled="!departEnabled || foodCount >= 9"
                  aria-label="增加食物份数"
                  @click="foodCount = Math.min(9, foodCount + 1)"
                >
                  <span class="i-carbon-add" aria-hidden="true" />
                </button>
              </div>
              <span class="travel-stepper-note">{{ baseDurationText }}</span>
            </div>
          </div>

          <div class="travel-field travel-field--md">
            <BaseSelect
              v-model="foodShortage"
              label="库存不足份数时"
              :disabled="!departEnabled"
              :options="[...TRAVEL_FOOD_SHORTAGE_OPTIONS]"
            />
          </div>
        </div>

        <div v-if="foodStrategy === 'priority'" class="travel-order-pane">
          <div class="travel-order-pane__bar">
            <span class="travel-order-pane__title">优先携带食物顺序</span>
            <span class="travel-order-pane__note">留空自动回落最高等级</span>
          </div>
          <BaseSelect
            v-model="selectedFoodToAdd"
            aria-label="添加优先携带的食物"
            :options="foodSelectOptions"
            :disabled="catalogLoading && !foodSelectOptions.length"
            :placeholder="foodSelectOptions.length ? '选择食物加入优先顺序…' : '已添加全部食物'"
            @change="addFood"
          />
          <ol v-if="foodPriorityRows.length" class="travel-item-list" aria-label="优先携带食物顺序">
            <li v-for="(item, index) in foodPriorityRows" :key="item.id" class="travel-item-row">
              <span class="travel-item-row__rank">{{ index + 1 }}</span>
              <img
                v-if="item.icon"
                :src="item.icon"
                :alt="item.name"
                width="24"
                height="24"
                loading="lazy"
                class="travel-item-row__icon"
              >
              <div class="travel-item-row__main">
                <div class="travel-item-row__title">
                  <span>{{ item.name }}</span>
                  <span v-if="item.level" class="travel-tag">Lv.{{ item.level }}</span>
                  <span v-if="item.price" class="travel-tag" :class="{ 'travel-tag--diamond': item.isDiamond }">
                    {{ item.price }}
                  </span>
                  <span v-if="item.owned !== undefined" class="travel-tag travel-tag--stock">
                    库存 {{ item.owned }}
                  </span>
                  <span v-if="item.cities" class="travel-item-row__cities">{{ item.cities }}</span>
                </div>
              </div>
              <div class="travel-item-row__actions">
                <BaseButton size="sm" variant="secondary" :disabled="index === 0" :aria-label="`上移${item.name}`" @click="moveFood(index, -1)">
                  <span class="i-carbon-arrow-up" aria-hidden="true" />
                </BaseButton>
                <BaseButton size="sm" variant="secondary" :disabled="index === foodPriorityRows.length - 1" :aria-label="`下移${item.name}`" @click="moveFood(index, 1)">
                  <span class="i-carbon-arrow-down" aria-hidden="true" />
                </BaseButton>
                <BaseButton size="sm" variant="text" :aria-label="`移除${item.name}`" @click="foodPriority = foodPriority.filter(fid => fid !== item.id)">
                  移除
                </BaseButton>
              </div>
            </li>
          </ol>
        </div>

        <div class="travel-subblock">
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_buy_food" label="库存不足时自动购买目标旅行食物" :disabled="!departEnabled" />
          </div>
          <div class="travel-currency-bar" :class="{ 'is-dimmed': !departEnabled || !automation.travel_auto_buy_food }">
            <span class="travel-currency-bar__label">允许消耗币种</span>
            <div class="travel-currency-pills">
              <button
                v-for="item in buyCurrencySwitches"
                :key="item.key"
                type="button"
                class="travel-currency-pill"
                :class="{ 'is-active': !!automation[item.key] }"
                :disabled="!departEnabled || !automation.travel_auto_buy_food"
                :aria-pressed="!!automation[item.key]"
                @click="automation[item.key] = !automation[item.key]"
              >
                <span :class="automation[item.key] ? 'i-carbon-checkmark' : 'i-carbon-add'" aria-hidden="true" />
                {{ item.label }}
              </button>
            </div>
          </div>
          <div v-if="section !== 'all' || automation.travel_auto_buy_food" class="travel-budget-box">
            <SpendingLimitsForm
              v-model:enabled="automation.travel_auto_budget_enabled"
              v-model:limits="automation.travel_auto_limits"
              v-model:reserves="automation.travel_auto_reserves"
              :currencies="[{ id: '1001', name: '金币' }, { id: '1002', name: '点券' }, { id: '1004', name: '钻石' }]"
              :compact="section !== 'all'"
              :disabled="!departEnabled || !automation.travel_auto_buy_food"
            />
          </div>
        </div>
      </div>
    </section>

    <!-- 4. 携带玩具 -->
    <section v-if="section === 'all' || section === 'pack'" class="travel-split" :class="{ 'is-dimmed': !departEnabled }">
      <div class="travel-split__aside">
        <div class="travel-split__title">
          携带玩具
        </div>
      </div>

      <div class="travel-split__main">
        <div class="travel-field-row">
          <div class="travel-field travel-field--md">
            <BaseSelect
              v-model="toyStrategy"
              label="玩具策略"
              :disabled="!departEnabled"
              :options="[...TRAVEL_TOY_STRATEGY_OPTIONS]"
            />
          </div>
          <div class="travel-field travel-field--stepper" :class="{ 'is-dimmed': !departEnabled || toyStrategy === 'none' }">
            <span class="travel-field__label">每种库存保留</span>
            <div class="travel-stepper-wrap">
              <div class="travel-stepper">
                <button
                  type="button"
                  class="travel-stepper__btn"
                  :disabled="!departEnabled || toyStrategy === 'none' || toyReserve <= 0"
                  aria-label="减少玩具保留数量"
                  @click="toyReserve = Math.max(0, toyReserve - 1)"
                >
                  <span class="i-carbon-subtract" aria-hidden="true" />
                </button>
                <input
                  v-model.number="toyReserve"
                  type="number"
                  inputmode="numeric"
                  autocomplete="off"
                  min="0"
                  max="99"
                  :disabled="!departEnabled || toyStrategy === 'none'"
                  aria-label="每种玩具库存保留数量"
                  class="travel-stepper__input"
                >
                <button
                  type="button"
                  class="travel-stepper__btn"
                  :disabled="!departEnabled || toyStrategy === 'none' || toyReserve >= 99"
                  aria-label="增加玩具保留数量"
                  @click="toyReserve = Math.min(99, toyReserve + 1)"
                >
                  <span class="i-carbon-add" aria-hidden="true" />
                </button>
              </div>
              <span class="travel-stepper-note">{{ toyReserve > 0 ? `≤ ${toyReserve} 跳过` : '0 不保留' }}</span>
            </div>
          </div>
        </div>

        <div v-if="toyStrategy === 'priority'" class="travel-order-pane">
          <div class="travel-order-pane__bar">
            <span class="travel-order-pane__title">优先携带玩具顺序</span>
            <span class="travel-order-pane__note">每趟最多带 1 件，不足时不带</span>
          </div>
          <BaseSelect
            v-model="selectedToyToAdd"
            aria-label="添加优先携带的玩具"
            :options="toySelectOptions"
            :disabled="catalogLoading && !toySelectOptions.length"
            :placeholder="toySelectOptions.length ? '选择玩具加入优先顺序…' : '已添加全部玩具'"
            @change="addToy"
          />
          <ol v-if="toyPriorityRows.length" class="travel-item-list" aria-label="优先携带玩具顺序">
            <li v-for="(item, index) in toyPriorityRows" :key="item.id" class="travel-item-row">
              <span class="travel-item-row__rank">{{ index + 1 }}</span>
              <img
                v-if="item.icon"
                :src="item.icon"
                :alt="item.name"
                width="24"
                height="24"
                loading="lazy"
                class="travel-item-row__icon"
              >
              <div class="travel-item-row__main">
                <div class="travel-item-row__title">
                  <span>{{ item.name }}</span>
                  <span v-if="item.owned !== undefined" class="travel-tag travel-tag--stock">
                    库存 {{ item.owned }}
                  </span>
                  <span v-if="item.effect" class="travel-item-row__cities">{{ item.effect }}</span>
                </div>
              </div>
              <div class="travel-item-row__actions">
                <BaseButton size="sm" variant="secondary" :disabled="index === 0" :aria-label="`上移${item.name}`" @click="moveToy(index, -1)">
                  <span class="i-carbon-arrow-up" aria-hidden="true" />
                </BaseButton>
                <BaseButton size="sm" variant="secondary" :disabled="index === toyPriorityRows.length - 1" :aria-label="`下移${item.name}`" @click="moveToy(index, 1)">
                  <span class="i-carbon-arrow-down" aria-hidden="true" />
                </BaseButton>
                <BaseButton size="sm" variant="text" :aria-label="`移除${item.name}`" @click="toyPriority = toyPriority.filter(tid => tid !== item.id)">
                  移除
                </BaseButton>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </section>

    <!-- 5. 自动领奖 -->
    <section v-if="section === 'all' || section === 'core'" class="travel-split">
      <div class="travel-split__aside">
        <div class="travel-split__title">
          自动领奖
        </div>
      </div>

      <div class="travel-split__main">
        <div class="travel-toggle-grid">
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_claim_initial" label="自动领取初始道具" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_claim_letter" label="自动领取旅行来信" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_claim_settle" label="自动领取游历结算" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_claim_album" label="自动领取集卡进度奖励" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_activate_collection" label="自动激活文创藏品（30分节流）" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_claim_card" label="自动收取好友赠卡" />
          </div>
        </div>
      </div>
    </section>

    <!-- 6. 好友同游 -->
    <section v-if="section === 'all' || section === 'pack'" class="travel-split">
      <div class="travel-split__aside">
        <div class="travel-split__title">
          好友同游
        </div>
      </div>

      <div class="travel-split__main">
        <div class="travel-switch-row">
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_invite" label="出发后邀请白名单同游" />
          </div>
          <div class="travel-switch-item">
            <BaseSwitch v-model="automation.travel_auto_join" label="自动接受白名单邀请" />
          </div>
        </div>
        <div class="travel-whitelist" :class="{ 'is-dimmed': !automation.travel_auto_invite && !automation.travel_auto_join }">
          <BaseInput
            :model-value="inviteUidsText"
            label="同游好友 UID 白名单"
            placeholder="输入 5~20 位 UID，逗号或空格分隔…"
            autocomplete="off"
            :spellcheck="false"
            :disabled="!automation.travel_auto_invite && !automation.travel_auto_join"
            @update:model-value="updateInviteUids"
          />
          <p class="travel-split__desc">
            已识别 <strong>{{ whitelistCount }}</strong> 个有效 UID；留空不自动同游。
          </p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.travel-auto {
  display: flex;
  flex-direction: column;
  min-width: 0;
  max-width: 100%;
  container-type: inline-size;
}

.travel-split {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 10px 20px;
  padding: 16px 0;
  border-top: 1px solid var(--ui-border);
  align-items: start;
  transition: opacity 0.16s ease;
}

.travel-auto--column .travel-split {
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 14px 0;
}

.travel-auto--column .travel-split--first {
  padding-top: 2px;
  border-top: none;
}

.travel-auto--column .travel-split__aside {
  padding-top: 0;
}

.travel-auto--column .travel-split__title {
  font-size: 12.5px;
  font-weight: var(--fw-650);
  color: var(--ui-muted);
}

.travel-auto--column .travel-switch-row,
.travel-auto--column .travel-toggle-grid,
.travel-auto--column .travel-field-row {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
}

.travel-auto--column .travel-whitelist {
  max-width: none;
}

.travel-auto--column .travel-subblock > .travel-switch-item {
  width: 100%;
  align-self: stretch;
}

.travel-budget-box {
  width: 100%;
  min-width: 0;
}

.travel-split.is-dimmed,
.travel-recipe.is-dimmed,
.travel-field.is-dimmed,
.travel-currency-bar.is-dimmed,
.travel-whitelist.is-dimmed {
  opacity: 0.52;
}

.travel-currency-pill:disabled {
  cursor: not-allowed;
}

@container (max-width: 440px) {
  .travel-auto--column .travel-switch-row,
  .travel-auto--column .travel-toggle-grid,
  .travel-auto--column .travel-field-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

.travel-split--first {
  padding-top: 2px;
  border-top: none;
}

.travel-split__aside {
  min-width: 0;
  padding-top: 2px;
}

.travel-split__title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ui-ink);
  line-height: 1.35;
}

.travel-split__desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ui-muted);
}

.travel-split__main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

/* 桌面端：规整定宽开关格子，不盲目拉伸通屏 */
.travel-switch-row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 285px));
  align-items: center;
  gap: 8px 10px;
}

.travel-toggle-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 285px));
  gap: 8px 10px;
}

.travel-switch-item {
  display: flex;
  align-items: center;
  min-height: 38px;
  min-width: 0;
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.travel-switch-item :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 10px;
}

.travel-switch-item :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.4;
  text-align: left;
}

/* 配方预览条 */
.travel-recipe {
  width: 100%;
  max-width: 900px;
  padding: 12px 16px;
  border: 1px solid var(--ui-selected-border);
  border-radius: 12px;
  background: var(--ui-surface-soft);
}

.travel-recipe__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.travel-recipe__title {
  font-size: 12px;
  font-weight: 700;
  color: var(--ui-ink);
}

.travel-recipe__duration {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.travel-recipe__slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
}

.travel-recipe__slot {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.travel-recipe__slot + .travel-recipe__slot {
  padding-left: 12px;
  border-left: 1px solid color-mix(in srgb, var(--ui-primary) 18%, var(--ui-border));
}

.travel-recipe__slot:not(:last-child) {
  padding-right: 12px;
}

.travel-recipe__img {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  object-fit: contain;
  flex-shrink: 0;
}

.travel-recipe__glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 0.95rem;
  flex-shrink: 0;
}

.travel-recipe__k {
  font-size: 11px;
  color: var(--ui-muted);
  line-height: 1.25;
}

.travel-recipe__v {
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-ink);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.travel-recipe__s {
  font-size: 11px;
  color: var(--ui-muted);
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 规整定宽字段行（220–285px），不盲目拉伸通屏 */
.travel-field-row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 285px));
  align-items: end;
  gap: 12px 14px;
}

.travel-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.travel-field--md {
  min-width: 0;
}

.travel-field--stepper {
  min-width: 0;
}

.travel-field--switch-inline {
  min-height: 38px;
  justify-content: center;
  padding: 6px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.travel-field--switch-inline :deep(.base-switch) {
  width: 100%;
  flex-direction: row-reverse;
  justify-content: space-between;
  gap: 10px;
}

.travel-field--switch-inline :deep(.base-switch__label) {
  font-size: 13.5px;
  line-height: 1.4;
  text-align: left;
}

.travel-field__label {
  font-size: 13px;
  font-weight: 500;
  color: var(--ui-muted);
  line-height: 1.4;
}

.travel-stepper-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
}

.travel-stepper {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-solid);
  overflow: hidden;
  flex-shrink: 0;
}

.travel-stepper:focus-within {
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ui-primary) 22%, transparent);
}

.travel-stepper__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 36px;
  border: none;
  background: transparent;
  color: var(--ui-ink);
  cursor: pointer;
  touch-action: manipulation;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.travel-stepper__btn:hover:not(:disabled) {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

.travel-stepper__btn:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: -2px;
}

.travel-stepper__btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.travel-stepper__input {
  width: 42px;
  height: 36px;
  border: none;
  border-inline: 1px solid var(--ui-border);
  background: transparent;
  color: var(--ui-ink);
  text-align: center;
  font-size: 13.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  -moz-appearance: textfield;
}

.travel-stepper__input::-webkit-inner-spin-button,
.travel-stepper__input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.travel-stepper__input:focus {
  outline: none;
}

.travel-stepper-note {
  font-size: 12px;
  color: var(--ui-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

/* 优先顺序面板 */
.travel-order-pane {
  width: 100%;
  max-width: 900px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-surface-soft);
}

.travel-order-pane__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.travel-order-pane__switch :deep(.base-switch) {
  width: auto;
  flex-direction: row-reverse;
  gap: 8px;
}

.travel-order-pane__title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ui-ink);
}

.travel-order-pane__note {
  font-size: 12px;
  color: var(--ui-muted);
}

.travel-item-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.travel-item-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-surface-solid);
}

.travel-item-row__rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.travel-item-row__icon {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  object-fit: contain;
  flex-shrink: 0;
}

.travel-item-row__main {
  min-width: 0;
  flex: 1 1 180px;
}

.travel-item-row__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ui-ink);
}

.travel-item-row__cities {
  font-size: 12px;
  font-weight: 400;
  color: var(--ui-muted);
}

.travel-item-row__actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.travel-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-muted) 14%, transparent);
  color: var(--ui-ink);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.travel-tag--diamond {
  background: color-mix(in srgb, #3b82f6 15%, transparent);
  color: #1d4ed8;
}

:global(.dark) .travel-tag--diamond {
  background: color-mix(in srgb, #3b82f6 26%, transparent);
  color: #bfdbfe;
}

.travel-tag--stock {
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}

/* 缺粮补购子区 */
.travel-subblock {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
}

.travel-subblock > .travel-switch-item {
  align-self: flex-start;
  min-width: min(300px, 100%);
}

.travel-child-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-left: 14px;
  border-left: 2px solid color-mix(in srgb, var(--ui-primary) 35%, var(--ui-border));
}

.travel-currency-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
}

.travel-currency-bar__label {
  font-size: 12.5px;
  color: var(--ui-muted);
}

.travel-currency-pills {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}

.travel-currency-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--ui-surface-solid);
  color: var(--ui-muted);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease;
}

.travel-currency-pill:hover {
  border-color: var(--ui-primary);
  color: var(--ui-ink);
}

.travel-currency-pill:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.travel-currency-pill.is-active {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
  color: var(--ui-selected-ink);
}

.travel-whitelist {
  width: 100%;
  max-width: 560px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

@container (max-width: 780px) {
  .travel-toggle-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* 中窄容器自适应：左说明自然收至上方 */
@container (max-width: 720px) {
  .travel-split {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

@container (max-width: 540px) {
  .travel-recipe__slots {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  .travel-recipe__slot + .travel-recipe__slot {
    padding-left: 0;
    padding-top: 8px;
    border-left: none;
    border-top: 1px solid color-mix(in srgb, var(--ui-primary) 16%, var(--ui-border));
  }

  .travel-recipe__slot:not(:last-child) {
    padding-right: 0;
  }
}

/* 移动端（<= 639px，iPhone 14）：回归顺手单手拇指右置开关 + 44px 触控行高 */
@media (max-width: 639px) {
  .travel-switch-row,
  .travel-toggle-grid {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    max-width: none;
    gap: 0;
    border: 1px solid var(--ui-border);
    border-radius: 10px;
    overflow: hidden;
  }

  .travel-switch-item {
    min-height: 44px;
    padding: 8px 12px;
    border: none;
    border-radius: 0;
    background: var(--ui-surface-solid);
  }

  .travel-switch-item + .travel-switch-item {
    border-top: 1px solid var(--ui-border);
  }

  .travel-switch-item :deep(.base-switch),
  .travel-field--switch-inline :deep(.base-switch) {
    width: 100%;
    flex-direction: row-reverse;
    justify-content: space-between;
  }

  .travel-field--md,
  .travel-field--switch-inline {
    width: 100%;
    max-width: none;
  }

  .travel-subblock > .travel-switch-item {
    align-self: stretch;
    border: 1px solid var(--ui-border);
    border-radius: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .travel-stepper__btn,
  .travel-currency-pill {
    transition: none;
  }
}
</style>
