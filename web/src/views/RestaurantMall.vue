<script setup lang="ts">
import type { MallGoodsDto } from '@/stores/commerce'
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import PageTabs from '@/components/PageTabs.vue'
import RestaurantGate from '@/components/restaurant/RestaurantGate.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import { useAccountStore } from '@/stores/account'
import { useRestaurantStore } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'
import { getMallLimitLabel } from '@/utils/mall-purchase'
import { canBuyRestaurantMallItem, toRestaurantPurchaseDialogGoods } from '@/utils/restaurant-mall'
import { formatClaimToast, formatPurchaseToast } from '@/utils/reward-toast'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const statusStore = useStatusStore()
const restaurantStore = useRestaurantStore()
const toast = useToastStore()

const { currentAccountId } = storeToRefs(accountStore)
const { currentAccountConnected: isOnline } = storeToRefs(statusStore)

const data = computed(() => restaurantStore.pages.mall || null)
const loading = computed(() => Boolean(restaurantStore.loadingPages.mall))
const busy = computed(() => restaurantStore.busy)
const buyingId = ref(0)
const selectedGoodsId = ref<number | null>(null)

const tabs = computed<Array<{ slotType: number, label: string, refreshCountdown: number, products: any[] }>>(() => {
  const list = Array.isArray(data.value?.tabs) ? data.value.tabs : []
  if (list.length)
    return list
  return [{ slotType: 8, label: '餐厅礼包', refreshCountdown: 0, products: [] }]
})

const activeSlot = computed<string>({
  get() {
    const q = String(route.query.tab || '')
    if (tabs.value.some(t => String(t.slotType) === q))
      return q
    return String(tabs.value[0]?.slotType || 8)
  },
  set(val) {
    if (val !== activeSlot.value)
      void router.replace({ query: { ...route.query, tab: val } })
  },
})

const currentTab = computed(() => tabs.value.find(t => String(t.slotType) === activeSlot.value) || tabs.value[0]!)
const products = computed<any[]>(() => currentTab.value?.products || [])
const currencies = computed(() => data.value?.currencies || { foodCoin: 0, chefTicket: 0, diamond: 0, clockSeconds: 0 })
const headerCurrencies = computed(() => [
  { id: 1034, name: '美食金币', image: restaurantStore.currencyIcon(1034), amount: Number(currencies.value.foodCoin || 0) },
  { id: 1036, name: '厨神券', image: restaurantStore.currencyIcon(1036), amount: Number(currencies.value.chefTicket || 0) },
  { id: 1004, name: '钻石', image: restaurantStore.currencyIcon(1004), amount: Number(currencies.value.diamond || 0) },
  { id: 1035, name: '时钟', image: restaurantStore.currencyIcon(1035), amount: Number(currencies.value.clockSeconds || 0), displayAmount: restaurantStore.formatClockDuration(currencies.value.clockSeconds) },
])

const selectedItem = computed<any | null>(() => {
  if (selectedGoodsId.value == null)
    return null
  return products.value.find(p => Number(p.goodsId) === selectedGoodsId.value) || null
})
const selectedDialogGoods = computed<MallGoodsDto | null>(() => {
  if (!selectedItem.value)
    return null
  return toRestaurantPurchaseDialogGoods(selectedItem.value, currencies.value, {
    itemIcon: (id, fallback) => restaurantStore.itemIcon(id, fallback),
    formatClockDuration: seconds => restaurantStore.formatClockDuration(seconds),
    canBuy,
  })
})
const selectedLimitLabel = computed(() => (selectedItem.value?.limitCount > 0 ? getMallLimitLabel(selectedItem.value.limitType) : undefined))

async function refresh(silent = false, force = false) {
  const id = String(currentAccountId.value || '')
  if (!id || !isOnline.value)
    return
  await restaurantStore.loadPage(id, 'mall', { silent, force })
}

watch([currentAccountId, activeSlot], () => {
  selectedGoodsId.value = null
})

watch([currentAccountId, isOnline], ([id, online]) => {
  if (id && online)
    void refresh(false, false)
}, { immediate: true })

function canBuy(item: any) {
  return canBuyRestaurantMallItem(item)
}

function actionLabel(item: any) {
  if (item.unavailableReason)
    return item.unavailableReason
  if (item.soldOut)
    return '已售罄'
  if (item.isOwned)
    return '已拥有'
  if (item.adOnly)
    return '需观看广告'
  if (item.shareOnly)
    return '需先分享'
  if (item.insufficientBalance)
    return '余额不足'
  if (!item.isAvailable)
    return '暂不可购'
  return item.isFree ? '免费领取' : '立即购买'
}

function effectivePriceValue(item: any): number {
  return item?.discountPrice != null && Number(item.discountPrice) > 0
    ? Number(item.discountPrice)
    : Number(item?.price?.count || 0)
}

function originalPriceValue(item: any): number | null {
  if (item?.isFree)
    return null
  const raw = Number(item?.price?.count || 0)
  const discount = item?.discountPrice != null && Number(item.discountPrice) > 0 ? Number(item.discountPrice) : null
  return discount !== null && raw > discount ? raw : null
}

function primaryThumb(item: any) {
  const firstReward = item?.rewards?.[0]
  if (firstReward)
    return restaurantStore.itemIcon(Number(firstReward.id), firstReward.image)
  return '/restaurant/ui/icon_rt_coin.png'
}

function priceIcon(item: any) {
  return restaurantStore.itemIcon(Number(item?.price?.id || 0), item?.price?.image) || '/restaurant/ui/icon_rt_coin.png'
}

function onImgError(event: Event) {
  const img = event.currentTarget as HTMLImageElement | null
  if (img && !img.src.endsWith('/restaurant/ui/icon_rt_coin.png'))
    img.src = '/restaurant/ui/icon_rt_coin.png'
}

function openPurchase(item: any) {
  if (!canBuy(item) || busy.value)
    return
  selectedGoodsId.value = Number(item.goodsId)
}

async function confirmPurchase(count: number) {
  const item = selectedItem.value
  const id = String(currentAccountId.value || '')
  if (!id || !item || !canBuy(item) || busy.value)
    return
  const goodsId = Number(item.goodsId)
  buyingId.value = goodsId
  try {
    const res = await restaurantStore.runAction(id, 'buyMallGoods', { goodsId, count }, ['mall', 'overview'])
    if (res.ok) {
      const gained = Array.isArray(res.data?.rewards) && res.data.rewards.length
        ? res.data.rewards
        : (Array.isArray(item?.rewards) ? item.rewards.map((r: any) => ({ ...r, count: Number(r.count || 0) * count })) : [])
      selectedGoodsId.value = null
      if (item.isFree) {
        toast.success(formatClaimToast(gained, { fallback: `已领取「${item.name}」` }))
      }
      else {
        const unitPrice = effectivePriceValue(item)
        const totalCost = unitPrice * count
        const cost = totalCost > 0 ? { id: item.price?.id, name: item.price?.name, count: totalCost } : null
        toast.success(formatPurchaseToast(gained, { cost, fallback: `已购买「${item.name}」×${count}` }))
      }
    }
    else {
      toast.error(res.error || '购买失败')
    }
  }
  finally {
    buyingId.value = 0
  }
}
</script>

<template>
  <div class="shop-page">
    <PageTabs v-model:value="activeSlot">
      <NTab v-for="tab in tabs" :key="tab.slotType" :name="String(tab.slotType)">
        <span class="inline-flex items-center gap-2">
          <span :class="tab.slotType === 8 ? 'i-carbon-gift' : 'i-carbon-shopping-bag'" />
          {{ tab.label }} ({{ tab.products.length }})
        </span>
      </NTab>
      <template #suffix>
        <RefreshButton :loading="loading" title="刷新餐厅商店" @click="refresh(false, true)" />
      </template>
    </PageTabs>

    <RestaurantGate page="mall" subject="餐厅商店" @retry="refresh(false)" @created="refresh(false)">
      <section class="farm-card shop-panel">
        <CommerceShopBar
          :title="currentTab?.label || '餐厅商店'"
          subtitle="查看餐厅每日免费礼包与精选商品，支持选择数量领取或购买"
          :currencies="headerCurrencies"
          :show-refresh="false"
        />

        <EmptyState
          v-if="!products.length"
          bare
          title="当前分类暂无商品"
          description="可切换其他商店分类或稍后刷新查看最新上架商品"
          icon="i-carbon-shopping-cart"
        />
        <div v-else class="shop-grid">
          <article
            v-for="item in products"
            :key="item.goodsId"
            class="shop-card goods-card"
            :class="{ 'is-soldout': item.soldOut, 'is-unavailable': !canBuy(item) && !item.soldOut }"
          >
            <div class="shop-card__head">
              <div class="shop-card__thumb">
                <img :src="primaryThumb(item)" alt="" width="36" height="36" @error="onImgError">
              </div>
              <div class="min-w-0 flex-1">
                <div class="shop-card__title-row">
                  <strong class="block truncate">{{ item.name }}</strong>
                  <span v-if="item.discountText" class="goods-price__badge">{{ item.discountText }}</span>
                  <span v-else-if="item.isFree" class="shop-pill is-ready">免费</span>
                </div>
                <p class="shop-card__meta">
                  <template v-if="item.limitCount > 0">
                    <span>限购 {{ item.boughtCount }} / {{ item.limitCount }}</span>
                  </template>
                  <span v-else>不限购</span>
                </p>
              </div>
            </div>

            <div v-if="(item.rewards || []).length" class="shop-card__rewards">
              <span v-for="r in item.rewards" :key="`${item.goodsId}-${r.id}`" class="shop-reward-tag">
                {{ Number(r.id) === 1035 ? `${r.name} ${restaurantStore.formatClockDuration(r.count)}` : `${r.name} ×${Number(r.count || 0).toLocaleString('zh-CN')}` }}
              </span>
            </div>

            <div class="shop-card__foot">
              <div class="shop-price-wrap">
                <span v-if="item.isFree" class="shop-price is-free">免费</span>
                <template v-else>
                  <span class="shop-price" :class="{ 'is-discounted': Boolean(originalPriceValue(item)) }">
                    <img :src="priceIcon(item)" :alt="item.price?.name || ''" width="16" height="16" @error="onImgError">
                    <span>{{ item.price?.name || '消耗' }} ×{{ effectivePriceValue(item).toLocaleString('zh-CN') }}</span>
                  </span>
                  <del v-if="originalPriceValue(item)" class="goods-price__orig">
                    {{ Number(originalPriceValue(item)).toLocaleString('zh-CN') }}
                  </del>
                </template>
              </div>
              <BaseButton
                :variant="item.isFree && canBuy(item) ? 'primary' : 'secondary'"
                size="sm"
                :loading="buyingId === Number(item.goodsId)"
                :disabled="busy || !canBuy(item)"
                @click="openPurchase(item)"
              >
                {{ actionLabel(item) }}
              </BaseButton>
            </div>
          </article>
        </div>
      </section>
    </RestaurantGate>

    <PurchaseDialog
      :open="!!selectedDialogGoods"
      :goods="selectedDialogGoods"
      :limit-label="selectedLimitLabel"
      :pending="selectedItem != null && buyingId === Number(selectedItem.goodsId)"
      @close="selectedGoodsId = null"
      @confirm="confirmPurchase"
    />
  </div>
</template>
