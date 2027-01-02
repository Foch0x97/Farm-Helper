<script setup lang="ts">
import type { MallGoodsDto } from '@/stores/commerce'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'
import { getMallLimitLabel, getMallPurchaseAction } from '@/utils/mall-purchase'

type FilterKey = 'all' | 'free' | 'discount' | 'fertilizer' | 'pet' | 'activity' | 'seed-shop' | 'pet-shop' | 'props-shop'

const { slotType, shop } = defineProps<{ slotType: 1 | 4 | 5, shop?: 'shops' | 'props' }>()

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { mall, mallLoading, purchasingGoodsId, error, notice } = storeToRefs(commerceStore)
const selected = ref<MallGoodsDto | null>(null)
const filter = ref<FilterKey>('all')
const query = ref('')
const clock = ref(Date.now())
let timer: number | undefined

const ACTIVITY_ITEM_IDS = new Set([1050, 20017, 40017, 1028, 1029, 1030, 80101, 80102, 80103, 90031, 90032, 90033, 90034, 90041, 29004, 29005, 101305, 101613, 101618, 101619, 6001, 6002, 26030, 90042])

const panelTitle = computed(() => {
  if (shop === 'shops')
    return '种子商店'
  if (shop === 'props')
    return '道具商店'
  if (slotType === 4)
    return 'SVIP 专属'
  if (slotType === 5)
    return '限时商店'
  return '礼包商城'
})

const filters = computed<Array<{ key: FilterKey, label: string }>>(() => {
  if (shop === 'shops') {
    return [
      { key: 'all', label: '全部' },
      { key: 'seed-shop', label: '种子' },
      { key: 'pet-shop', label: '宠物' },
      { key: 'props-shop', label: '道具' },
    ]
  }
  const entries: Array<{ key: FilterKey, label: string }> = [
    { key: 'all', label: '全部' },
    { key: 'free', label: '免费' },
    { key: 'discount', label: '折扣' },
  ]
  if (!shop) {
    entries.push(
      { key: 'fertilizer', label: '化肥' },
      { key: 'pet', label: '狗粮' },
      { key: 'activity', label: '活动限定' },
    )
  }
  return entries
})

const filteredGoods = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return (mall.value?.goods || []).filter((goods) => {
    const names = [goods.name, ...goods.rewards.map(item => item.name)].join(' ').toLowerCase()
    if (keyword && !names.includes(keyword) && !String(goods.id).includes(keyword))
      return false
    if (filter.value === 'seed-shop')
      return goods.type === 2
    if (filter.value === 'pet-shop')
      return goods.type === 3
    if (filter.value === 'props-shop')
      return goods.type === 4
    if (filter.value === 'free')
      return goods.isFree
    if (filter.value === 'discount')
      return goods.isDiscounted || !!goods.discountText
    if (filter.value === 'fertilizer')
      return names.includes('化肥')
    if (filter.value === 'pet')
      return names.includes('狗粮')
    if (filter.value === 'activity')
      return goods.isDiscounted || goods.rewards.some(item => ACTIVITY_ITEM_IDS.has(Number(item.id)))
    return true
  }).map(goods => ({ ...goods, action: getMallPurchaseAction(goods, slotType === 4 ? mall.value?.membership : null) }))
})

function formatDuration(seconds: number) {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0)
    return `${days}天${hours}小时`
  if (hours > 0)
    return `${hours}小时${minutes}分`
  return `${Math.max(1, minutes)}分钟`
}

const shopStatus = computed(() => {
  if (!mall.value)
    return ''
  if (shop)
    return '点击商品选择数量购买，实时校验余额与限购'
  if (slotType === 4 && mall.value.membership) {
    return mall.value.membership.isSvip
      ? `SVIP 生效中 · 剩余 ${mall.value.membership.remainingDays} 天`
      : '当前账号不是 SVIP，可浏览专属商品'
  }
  const refreshAt = mall.value.serverTime + mall.value.refreshCountdown * 1000
  const seconds = Math.max(0, Math.floor((refreshAt - clock.value) / 1000))
  return `${formatDuration(seconds)}后刷新`
})

const currencies = computed(() => (mall.value?.currencies || []).map(currency => ({
  id: currency.id,
  name: currency.name,
  image: currency.image,
  amount: currency.balanceKnown ? currency.count : null,
})))

function limitLabel(goods: MallGoodsDto) {
  return shop ? '限购' : getMallLimitLabel(goods.limit?.type)
}

function discountRemaining(goods: MallGoodsDto) {
  if (!goods.discountEndTime)
    return ''
  const end = goods.discountEndTime > 1e12 ? goods.discountEndTime : goods.discountEndTime * 1000
  const seconds = Math.floor((end - clock.value) / 1000)
  return seconds > 0 ? `剩 ${formatDuration(seconds)}` : ''
}

function load() {
  commerceStore.fetchMall(String(currentAccountId.value || ''), slotType, shop)
}

function choose(goods: MallGoodsDto) {
  if (getMallPurchaseAction(goods, slotType === 4 ? mall.value?.membership : null).enabled)
    selected.value = goods
}

async function purchase(count: number) {
  if (!selected.value)
    return
  const goods = selected.value
  const succeeded = await commerceStore.purchaseMall(String(currentAccountId.value || ''), goods, count)
  if (succeeded) {
    toast.success(notice.value || `购买成功：${goods.name} ×${count}`)
    selected.value = null
  }
  else {
    toast.error(error.value || `购买失败：${goods.name}`)
  }
}

watch(() => [slotType, shop], () => {
  selected.value = null
  filter.value = 'all'
  load()
})
watch(currentAccountId, () => {
  selected.value = null
  load()
})
watch(mall, () => {
  if (selected.value)
    selected.value = mall.value?.goods.find(goods => goods.id === selected.value?.id && goods.type === selected.value?.type) || null
})
onMounted(() => {
  load()
  timer = window.setInterval(() => clock.value = Date.now(), 1000)
})
onUnmounted(() => {
  if (timer)
    window.clearInterval(timer)
})
</script>

<template>
  <section class="farm-card shop-panel" aria-live="polite">
    <CommerceShopBar
      :title="panelTitle"
      :status="shopStatus"
      :status-tone="slotType === 4 && mall?.membership?.isSvip ? 'violet' : 'muted'"
      :currencies="currencies"
      :loading="mallLoading"
      :disabled="!currentAccountId"
      refresh-label="刷新商城"
      @refresh="load"
    />

    <div v-if="(error && mall) || notice" class="shop-message" :class="{ 'is-success': !!notice && !error }" role="status">
      <span>{{ error || notice }}</span>
      <button type="button" title="关闭消息" aria-label="关闭消息" @click="commerceStore.clearMessages">
        <span class="i-carbon-close" />
      </button>
    </div>

    <div v-if="mall?.unavailableShops?.length" class="shop-message" role="status">
      <span>{{ mall.unavailableShops.join('、') }}分类暂时读取失败，可刷新重试。</span>
    </div>

    <div v-if="mall" class="shop-toolbar" aria-label="商品筛选">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="商品分类">
        <button
          v-for="entry in filters"
          :key="entry.key"
          type="button"
          role="tab"
          :aria-selected="filter === entry.key"
          :class="{ 'is-active': filter === entry.key }"
          @click="filter = entry.key"
        >
          <span>{{ entry.label }}</span>
        </button>
      </div>
      <label class="shop-search">
        <span class="i-carbon-search" aria-hidden="true" />
        <input v-model="query" type="search" placeholder="搜索商品或内容" aria-label="搜索商品">
      </label>
    </div>

    <EmptyState v-if="!currentAccountId" bare title="请先选择账号" description="商城商品与余额按当前账号读取" icon="i-carbon-user-avatar" />
    <div v-else-if="mallLoading && !mall" class="shop-loading">
      <span class="i-svg-spinners-90-ring-with-bg" />
    </div>
    <EmptyState v-else-if="!mall && error" bare tone="error" title="商城读取失败" :description="error" icon="i-carbon-warning-alt">
      <NButton secondary @click="load">
        重新读取
      </NButton>
    </EmptyState>
    <EmptyState v-else-if="filteredGoods.length === 0" bare title="没有匹配的商品" description="换个分类或关键词试试" icon="i-carbon-search-locate" />

    <div v-else class="shop-grid">
      <article
        v-for="goods in filteredGoods"
        :key="`${goods.type}:${goods.id}`"
        class="shop-card goods-card"
        :class="{ 'is-unavailable': !goods.action.enabled }"
      >
        <div class="shop-card__head">
          <div class="shop-card__thumb">
            <CommerceItemImage :src="goods.rewards[0]?.image" :alt="goods.rewards[0]?.name || goods.name" size="sm" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="shop-card__title-row">
              <strong class="block truncate" :title="`${goods.name} #${goods.id}`">{{ goods.name }}</strong>
              <span v-if="!goods.isFree && goods.discountText" class="goods-price__badge">{{ goods.discountText }}</span>
              <span v-else-if="goods.isFree" class="shop-pill is-ready">免费</span>
            </div>
            <p class="shop-card__meta">
              <span v-if="goods.limit">{{ limitLabel(goods) }} {{ goods.limit.bought }} / {{ goods.limit.max }}</span>
              <span v-else>不限购</span>
              <span v-if="discountRemaining(goods)" class="is-warn">{{ discountRemaining(goods) }}</span>
            </p>
          </div>
        </div>

        <div v-if="goods.rewards.length" class="shop-card__rewards">
          <span v-for="reward in goods.rewards" :key="reward.id" class="shop-reward-tag">
            {{ reward.name }} ×{{ reward.count.toLocaleString('zh-CN') }}
          </span>
        </div>

        <div class="shop-card__foot goods-card__buy">
          <div class="shop-price-wrap">
            <span v-if="goods.isFree" class="shop-price is-free">免费</span>
            <template v-else>
              <span class="shop-price" :class="{ 'is-discounted': Boolean(goods.originalPrice && goods.originalPrice > goods.price.count) }">
                <CommerceItemImage :src="goods.price.image" :alt="goods.price.name" size="sm" />
                <span>{{ goods.price.name }} ×{{ goods.price.count.toLocaleString('zh-CN') }}</span>
              </span>
              <del v-if="goods.originalPrice && goods.originalPrice > goods.price.count" class="goods-price__orig">
                {{ goods.originalPrice.toLocaleString('zh-CN') }}
              </del>
            </template>
          </div>
          <BaseButton
            size="sm"
            :variant="goods.isFree && goods.action.enabled ? 'primary' : 'secondary'"
            :title="goods.action.reason"
            :disabled="!goods.action.enabled || purchasingGoodsId !== null"
            @click="choose(goods)"
          >
            {{ goods.action.label }}
          </BaseButton>
        </div>
      </article>
    </div>

    <PurchaseDialog
      :open="!!selected"
      :goods="selected"
      :limit-label="selected ? limitLabel(selected) : undefined"
      :pending="purchasingGoodsId === selected?.id"
      @close="selected = null"
      @confirm="purchase"
    />
  </section>
</template>
