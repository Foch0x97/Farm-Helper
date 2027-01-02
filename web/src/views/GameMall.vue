<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DecorShopPanel from '@/components/commerce/DecorShopPanel.vue'
import MallCatalogPanel from '@/components/commerce/MallCatalogPanel.vue'
import MysteryShopPanel from '@/components/commerce/MysteryShopPanel.vue'
import RareShopPanel from '@/components/commerce/RareShopPanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import { useCommerceStore } from '@/stores/commerce'

type RawMallTab = 'mall' | 'svip' | 'mystery' | 'limited' | 'props' | 'shops' | 'rare' | 'decor'
type PrimaryGroup = 'shop' | 'mall' | 'decor' | 'mystery'

const route = useRoute()
const router = useRouter()
const { purchasingGoodsId, mysteryPurchasing } = storeToRefs(useCommerceStore())
const purchasing = computed(() => purchasingGoodsId.value !== null || mysteryPurchasing.value)

watch(() => route.query.tab, (tab) => {
  if (tab === 'pet-decor') {
    const { tab: _old, ...query } = route.query
    void router.replace({ path: '/pets', query: { ...query, petTab: 'decor' }, hash: route.hash })
  }
}, { immediate: true })

const shopSubTabs: Array<{ key: RawMallTab, label: string, icon: string }> = [
  { key: 'shops', label: '种子商店', icon: 'i-carbon-sprout' },
  { key: 'props', label: '道具商店', icon: 'i-carbon-tool-box' },
  { key: 'rare', label: '稀有商店', icon: 'i-carbon-gem' },
  { key: 'limited', label: '限时商店', icon: 'i-carbon-timer' },
]

const mallSubTabs: Array<{ key: RawMallTab, label: string, icon: string }> = [
  { key: 'mall', label: '礼包商城', icon: 'i-carbon-shopping-bag' },
  { key: 'svip', label: 'SVIP 专属', icon: 'i-carbon-diamond-outline' },
]

const activeRawTab = computed<RawMallTab>(() => {
  const t = String(route.query.tab || '')
  if (['mall', 'svip', 'mystery', 'limited', 'props', 'shops', 'rare', 'decor'].includes(t))
    return t as RawMallTab
  return 'shops'
})

const activeGroup = computed<PrimaryGroup>(() => {
  const t = activeRawTab.value
  if (t === 'shops' || t === 'props' || t === 'rare' || t === 'limited')
    return 'shop'
  if (t === 'mall' || t === 'svip')
    return 'mall'
  return t
})

function selectRawTab(tab: RawMallTab) {
  if (purchasing.value || tab === activeRawTab.value)
    return
  void router.replace({ query: { ...route.query, tab }, hash: route.hash })
}

function selectGroup(group: PrimaryGroup) {
  if (purchasing.value || group === activeGroup.value)
    return
  if (group === 'shop')
    selectRawTab('shops')
  else if (group === 'mall')
    selectRawTab('mall')
  else
    selectRawTab(group)
}
</script>

<template>
  <div class="mall-page page-stack space-y-4">
    <PageTabs :value="activeGroup" @update:value="selectGroup">
      <NTab name="shop" :disabled="purchasing && activeGroup !== 'shop'">
        <span class="inline-flex items-center gap-2">
          <span class="i-carbon-store" aria-hidden="true" />
          日常商店
        </span>
      </NTab>
      <NTab name="mall" :disabled="purchasing && activeGroup !== 'mall'">
        <span class="inline-flex items-center gap-2">
          <span class="i-carbon-shopping-bag" aria-hidden="true" />
          福利商城
        </span>
      </NTab>
      <NTab name="decor" :disabled="purchasing && activeGroup !== 'decor'">
        <span class="inline-flex items-center gap-2">
          <span class="i-carbon-paint-brush" aria-hidden="true" />
          场景装扮
        </span>
      </NTab>
      <NTab name="mystery" :disabled="purchasing && activeGroup !== 'mystery'">
        <span class="inline-flex items-center gap-2">
          <span class="i-carbon-user-identification" aria-hidden="true" />
          神秘商人
        </span>
      </NTab>
    </PageTabs>

    <div v-if="activeGroup === 'shop'" key="shop-sub" class="subtab-bar">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="日常商店分类">
        <button
          v-for="sub in shopSubTabs"
          :key="sub.key"
          type="button"
          role="tab"
          :aria-selected="activeRawTab === sub.key"
          :class="{ 'is-active': activeRawTab === sub.key }"
          :disabled="purchasing && activeRawTab !== sub.key"
          @click="selectRawTab(sub.key)"
        >
          <span :class="sub.icon" aria-hidden="true" />
          <span>{{ sub.label }}</span>
        </button>
      </div>
    </div>

    <div v-else-if="activeGroup === 'mall'" key="mall-sub" class="subtab-bar">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="福利商城分类">
        <button
          v-for="sub in mallSubTabs"
          :key="sub.key"
          type="button"
          role="tab"
          :aria-selected="activeRawTab === sub.key"
          :class="{ 'is-active': activeRawTab === sub.key }"
          :disabled="purchasing && activeRawTab !== sub.key"
          @click="selectRawTab(sub.key)"
        >
          <span :class="sub.icon" aria-hidden="true" />
          <span>{{ sub.label }}</span>
        </button>
      </div>
    </div>

    <RareShopPanel v-if="activeRawTab === 'rare'" />
    <MysteryShopPanel v-else-if="activeRawTab === 'mystery'" />
    <DecorShopPanel v-else-if="activeRawTab === 'decor'" />
    <MallCatalogPanel
      v-else
      :slot-type="activeRawTab === 'svip' ? 4 : activeRawTab === 'limited' ? 5 : 1"
      :shop="activeRawTab === 'shops' ? 'shops' : activeRawTab === 'props' ? 'props' : undefined"
    />
  </div>
</template>

<style scoped>
.mall-page {
  min-height: 100%;
  color: var(--ui-ink);
}

@media (max-width: 767px) {
  .mall-page .subtab-bar .segmented-pill {
    display: flex;
    flex-wrap: nowrap;
    width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .mall-page .subtab-bar .segmented-pill::-webkit-scrollbar {
    display: none;
  }

  .mall-page .subtab-bar .segmented-pill > button {
    flex: none;
  }
}
</style>
