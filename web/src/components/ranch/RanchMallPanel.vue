<script setup lang="ts">
import type { MallGoodsDto } from '@/stores/commerce'
import type { RanchItem } from '@/stores/ranch'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import { formatCount, formatRanchReward, useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import RanchGate from '@/components/ranch/RanchGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'
import { useToastStore } from '@/stores/toast'
import { purchaseMaxCount } from '@/utils/purchase-count'
import { formatDiscountLabel } from '@/utils/ranch-discount'

const props = defineProps<{ tab: 'shop' | 'market' | 'cans' }>()
const { state, loading } = storeToRefs(useRanchStore())
const { currentAccountId } = storeToRefs(useAccountStore())
const { disabled, request } = useRanchActions()
const toast = useToastStore()

const shopId = ref(5)
const canSlot = ref(6)
const shelf = ref<number | 'all'>('all')
const autoPlace = ref(false)
const { refresh } = useRanchLoader(props.tab === 'cans' ? 'mall' : props.tab, () => ({ shopId: props.tab === 'shop' ? shopId.value : props.tab === 'cans' ? canSlot.value : undefined }))

const ACTION = { shop: 'buy', market: 'exchange', cans: 'buyMall' } as const
const VERB = { shop: '购买', market: '兑换', cans: '购买' } as const

const panelTitle = computed(() => {
  if (props.tab === 'market')
    return '仓鼠集市'
  if (props.tab === 'cans')
    return canSlot.value === 7 ? '特惠商城' : '礼包商城'
  return shopId.value === 6 ? '饲料商店' : '幼崽商店'
})

const segments = computed(() => {
  if (props.tab === 'shop')
    return [{ key: 5, label: '幼崽' }, { key: 6, label: '饲料' }]
  if (props.tab === 'cans')
    return [{ key: 6, label: '礼包商城' }, { key: 7, label: '特惠商城' }]
  const shelves = [...(state.value?.market?.shelves || [])].sort((a: any, b: any) => a.sort - b.sort)
  return [{ key: 'all' as const, label: '全部' }, ...shelves.map((s: any) => ({ key: s.id as number, label: s.name }))]
})
const segment = computed(() => props.tab === 'shop' ? shopId.value : props.tab === 'cans' ? canSlot.value : shelf.value)
function selectSegment(key: number | 'all') {
  if (props.tab === 'shop')
    shopId.value = key as number
  else if (props.tab === 'cans')
    canSlot.value = key as number
  else shelf.value = key
}

interface RanchGood {
  id: string
  name?: string
  reward: RanchItem
  rewards?: RanchItem[]
  price: RanchItem & { balance?: string | null }
  originalPrice?: RanchItem | null
  discounted?: boolean
  discountStartTime?: number
  discountEndTime?: number
  available: boolean
  free?: boolean
  adRequired?: boolean
  maxCount?: number
  remaining?: number | null
  requiredLevel?: string | null
  shelfId?: number
  animal?: { husbandry_type: string } | null
}

const allGoods = computed<RanchGood[]>(() => {
  if (props.tab === 'shop')
    return state.value?.shop?.goods || []
  if (props.tab === 'cans')
    return state.value?.mall?.goods || []
  return state.value?.market?.goods || []
})
const goods = computed(() => props.tab === 'market' && shelf.value !== 'all' ? allGoods.value.filter(g => g.shelfId === shelf.value) : allGoods.value)

const status = computed(() => {
  if (props.tab === 'market') {
    const market = state.value?.market
    if (!market)
      return { text: '', tone: 'muted' as const }
    return market.present ? { text: '仓鼠驿站今日到访，可用便便或松果兑换', tone: 'muted' as const } : { text: '仓鼠驿站当前未到访', tone: 'warning' as const }
  }
  return { text: '点击商品选择数量操作，实时校验余额与限购', tone: 'muted' as const }
})

/** 余额栏只列当前商品实际用到的货币。 */
const currencies = computed(() => {
  const result = new Map<number, { id: number, name: string, image: string, amount: number | null }>()
  for (const good of allGoods.value) {
    const id = Number(good.price?.id)
    if (good.free || !id || result.has(id))
      continue
    const owned = state.value?.currencies?.find((c: any) => Number(c.id) === id)
    const balance = good.price.balance ?? owned?.count
    result.set(id, { id, name: good.price.name, image: good.price.image, amount: balance === null || balance === undefined ? null : Number(balance) })
  }
  return [...result.values()]
})

function balanceOf(good: RanchGood) {
  return good.price.balance ?? state.value?.currencies?.find((c: any) => Number(c.id) === Number(good.price.id))?.count
}

function maxCount(good: RanchGood) {
  return purchaseMaxCount({
    cap: Number(good.maxCount ?? 999),
    limitRemaining: good.remaining ?? null,
    costs: good.free ? [] : [{ count: good.price.count, balance: balanceOf(good) }],
  })
}

function unavailableReason(good: RanchGood) {
  if (good.available)
    return ''
  if (good.remaining === 0)
    return good.adRequired ? '今日次数已用完' : '已售罄'
  if (good.adRequired)
    return '请在游戏内观看广告领取'
  if (good.requiredLevel && Number(state.value?.level) < Number(good.requiredLevel))
    return `需牧场 ${good.requiredLevel} 级`
  if (props.tab === 'market' && !state.value?.market?.present)
    return '未到访'
  return '暂不可购买'
}

function discountTag(good: RanchGood | null): string {
  if (!good || good.free || good.adRequired || !good.discounted || !good.originalPrice)
    return ''
  return formatDiscountLabel(good.originalPrice.count, good.price?.count)
}

const activeId = ref<string | null>(null)
const active = computed(() => allGoods.value.find(good => good.id === activeId.value) ?? null)
const activeVerb = computed(() => active.value?.free ? '确认领取' : `确认${VERB[props.tab]}`)
const activeExtraNote = computed(() => {
  if (autoPlace.value && props.tab === 'shop' && active.value?.animal)
    return `购买后自动放养至${active.value.animal.husbandry_type}`
  return ''
})

const activeDialogGoods = computed<MallGoodsDto | null>(() => {
  const good = active.value
  if (!good)
    return null
  const balanceRaw = balanceOf(good)
  const balance = balanceRaw === null || balanceRaw === undefined ? null : Number(balanceRaw)
  const rewards = (good.rewards && good.rewards.length ? good.rewards : [good.reward]).map(r => ({
    id: Number(r.id || 0),
    count: Number(r.count || 0),
    displayCount: formatRanchReward(r),
    name: String(r.name || ''),
    image: String(r.image || ''),
    rarity: 0,
  }))
  const hasLimit = good.remaining !== null && good.remaining !== undefined
  const orig = good.originalPrice && Number(good.originalPrice.count) > Number(good.price.count)
    ? Number(good.originalPrice.count)
    : null
  return {
    id: Number(good.id) || 0,
    name: String(good.name || good.reward.name || ''),
    type: shopId.value,
    rewards,
    price: {
      id: Number(good.price?.id || 0),
      count: Number(good.price?.count || 0),
      name: String(good.price?.name || ''),
      image: String(good.price?.image || ''),
      rarity: 0,
      balance,
    },
    originalPrice: orig,
    isFree: Boolean(good.free),
    limit: hasLimit
      ? {
          type: 1,
          bought: 0,
          max: Number(good.remaining || 0),
          remaining: Math.max(0, Number(good.remaining || 0)),
        }
      : null,
    isLimited: hasLimit,
    batchMax: Number(good.maxCount ?? 999),
    discountText: discountTag(good),
    isDiscounted: Boolean(discountTag(good)),
    discountEndTime: Number(good.discountEndTime || 0),
    available: Boolean(good.available),
    purchasable: Boolean(good.available),
  }
})

watch([currentAccountId, segment], () => activeId.value = null)

function input(good: RanchGood, count: number) {
  const place = props.tab === 'shop' && shopId.value === 5 && !!good.animal && autoPlace.value
  return { goodsId: good.id, count, shopId: shopId.value, slotType: canSlot.value, autoPlace: place }
}

function buy(good: RanchGood) {
  if (disabled.value || !good.available)
    return
  if (maxCount(good) < 1) {
    const balance = balanceOf(good)
    if (balance == null) {
      toast.error('余额未确认，请刷新商品')
    }
    else {
      toast.error(`${good.price.name}不足：需要 ${formatCount(good.price.count)} ${good.price.name}，当前仅 ${formatCount(balance)} ${good.price.name}`)
    }
    return
  }
  activeId.value = good.id
}

function scaled(item: RanchItem, count: number): RanchItem {
  return { ...item, count: (BigInt(item.count) * BigInt(count)).toString() }
}

function submit(count: number) {
  const good = active.value
  if (!good?.available || disabled.value || count > maxCount(good))
    return
  activeId.value = null
  void request(ACTION[props.tab], input(good, count), {
    costItems: good.free ? [] : [scaled(good.price, count)],
    rewards: (good.rewards || [good.reward]).map(reward => scaled(reward, count)),
  })
}
</script>

<template>
  <div class="shop-page">
    <RanchGate @retry="refresh">
      <section class="farm-card shop-panel" aria-live="polite">
        <CommerceShopBar
          :title="panelTitle"
          :status="status.text"
          :status-tone="status.tone"
          status-icon="i-carbon-store"
          :currencies="currencies"
          :loading="loading"
          refresh-label="刷新商品"
          @refresh="refresh"
        />

        <div class="shop-toolbar" aria-label="商品分类">
          <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="商品分类">
            <button
              v-for="entry in segments"
              :key="entry.key"
              type="button"
              role="tab"
              :aria-selected="segment === entry.key"
              :class="{ 'is-active': segment === entry.key }"
              :disabled="disabled && segment !== entry.key"
              @click="selectSegment(entry.key)"
            >
              <span>{{ entry.label }}</span>
            </button>
          </div>
          <BaseSwitch v-if="tab === 'shop' && shopId === 5" v-model="autoPlace" label="购买后自动放养" :disabled="disabled" />
        </div>

        <EmptyState v-if="!goods.length && !loading" bare :title="tab === 'market' ? '集市暂无商品' : '暂无商品'" :description="tab === 'market' ? '仓鼠驿站到访时会上架新的商品' : '换个分类看看'" icon="i-carbon-store" />

        <div v-else class="shop-grid">
          <article v-for="good in goods" :key="good.id" class="shop-card goods-card" :class="{ 'is-unavailable': !good.available }">
            <div class="shop-card__head">
              <div class="shop-card__thumb">
                <CommerceItemImage :src="good.reward.image" :alt="good.reward.name" size="sm" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="shop-card__title-row">
                  <strong class="block truncate" :title="good.name || good.reward.name">{{ good.name || good.reward.name }}</strong>
                  <span v-if="discountTag(good)" class="goods-price__badge">{{ discountTag(good) }}</span>
                  <span v-else-if="good.animal?.husbandry_type" class="shop-pill" :class="good.animal.husbandry_type === '棚' ? 'is-warn' : 'is-ready'">
                    {{ good.animal.husbandry_type }}
                  </span>
                  <span v-else-if="good.free" class="shop-pill is-ready">免费</span>
                </div>
                <p class="shop-card__meta">
                  <span v-if="good.remaining !== null && good.remaining !== undefined">剩余 {{ good.remaining }}</span>
                  <span v-if="!good.available" class="is-warn">{{ unavailableReason(good) }}</span>
                  <span v-else-if="good.requiredLevel && Number(good.requiredLevel) > 1">牧场 {{ good.requiredLevel }} 级</span>
                  <span v-else-if="good.remaining === null || good.remaining === undefined">不限购</span>
                </p>
              </div>
            </div>

            <div class="shop-card__rewards">
              <template v-if="good.rewards && good.rewards.length > 1">
                <span v-for="reward in good.rewards" :key="reward.id" class="shop-reward-tag" :title="reward.name">
                  {{ reward.name }} {{ formatRanchReward(reward) }}
                </span>
              </template>
              <span v-else class="shop-reward-tag">
                {{ good.reward.name }} {{ formatRanchReward(good.reward) }}
              </span>
            </div>

            <div class="shop-card__foot goods-card__buy">
              <div class="shop-price-wrap">
                <span v-if="good.adRequired" class="shop-price is-free">广告福利</span>
                <span v-else-if="good.free" class="shop-price is-free">免费</span>
                <template v-else>
                  <span class="shop-price" :class="{ 'is-discounted': Boolean(discountTag(good)) }">
                    <CommerceItemImage :src="good.price.image" :alt="good.price.name" size="sm" />
                    <span>{{ good.price.name }} ×{{ formatCount(good.price.count) }}</span>
                  </span>
                  <del v-if="discountTag(good) && good.originalPrice" class="goods-price__orig" :aria-label="`原价 ${formatCount(good.originalPrice.count)}`">{{ formatCount(good.originalPrice.count) }}</del>
                </template>
              </div>
              <BaseButton
                size="sm"
                :variant="good.free && maxCount(good) > 0 && good.available ? 'primary' : 'secondary'"
                :disabled="disabled || !good.available"
                :aria-disabled="good.available && maxCount(good) < 1 ? 'true' : undefined"
                @click="buy(good)"
              >
                {{ good.adRequired ? '游戏内领取' : good.free ? '免费领取' : VERB[tab] }}
              </BaseButton>
            </div>
          </article>
        </div>
      </section>
    </RanchGate>

    <PurchaseDialog
      :open="!!activeDialogGoods"
      :goods="activeDialogGoods"
      :limit-label="tab === 'market' ? '本轮限购' : '限购'"
      :confirm-label="activeVerb"
      :extra-note="activeExtraNote"
      :pending="disabled"
      @close="activeId = null"
      @confirm="submit"
    />
  </div>
</template>
