<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, defineAsyncComponent, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CollectionsPanel from '@/components/CollectionsPanel.vue'
import EncyclopediaPanel from '@/components/EncyclopediaPanel.vue'
import IllustratedPanel from '@/components/IllustratedPanel.vue'
import MutationCatalogPanel from '@/components/MutationCatalogPanel.vue'
import PageTabs from '@/components/PageTabs.vue'

type RawBookTab = 'crop' | 'mutant' | 'collection' | 'catalog' | 'encyclopedia' | 'solar-calendar' | 'analytics'
type PrimaryGroup = 'crop' | 'collection' | 'solar-calendar' | 'analytics'

const SolarCalendarView = defineAsyncComponent(() => import('@/views/SolarCalendar.vue'))
const AnalyticsView = defineAsyncComponent(() => import('@/views/Analytics.vue'))

const route = useRoute()
const router = useRouter()

watch(() => route.query.tab, (tab) => {
  if (tab === 'restaurant')
    void router.replace({ name: 'restaurant-illustrated' })
}, { immediate: true })

const activeRawTab = computed<RawBookTab>(() => {
  const raw = String(route.query.tab || '')
  if (['crop', 'mutant', 'collection', 'catalog', 'encyclopedia', 'solar-calendar', 'analytics'].includes(raw))
    return raw as RawBookTab
  return 'crop'
})

const activeGroup = computed<PrimaryGroup>(() => {
  const t = activeRawTab.value
  if (t === 'crop' || t === 'mutant')
    return 'crop'
  if (t === 'collection' || t === 'catalog' || t === 'encyclopedia')
    return 'collection'
  return t
})

function setRawTab(tab: RawBookTab) {
  if (tab === activeRawTab.value)
    return
  void router.replace({ query: { ...route.query, tab: tab === 'crop' ? undefined : tab } })
}

function setGroup(group: PrimaryGroup) {
  if (group === activeGroup.value)
    return
  setRawTab(group)
}
</script>

<template>
  <div class="page-stack space-y-4">
    <PageTabs :value="activeGroup" @update:value="setGroup">
      <NTab name="crop">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-sprout" />作物图鉴</span>
      </NTab>
      <NTab name="collection">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-trophy" />珍藏与宝典</span>
      </NTab>
      <NTab name="solar-calendar">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-calendar" />节令日历</span>
      </NTab>
      <NTab name="analytics">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-chart-line" />收益分析</span>
      </NTab>
    </PageTabs>

    <div v-if="activeGroup === 'crop'" key="crop-sub" class="subtab-bar">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="作物图鉴分类">
        <button type="button" role="tab" :aria-selected="activeRawTab === 'crop'" :class="{ 'is-active': activeRawTab === 'crop' }" @click="setRawTab('crop')">
          <span class="i-carbon-sprout" aria-hidden="true" />
          <span>普通作物</span>
        </button>
        <button type="button" role="tab" :aria-selected="activeRawTab === 'mutant'" :class="{ 'is-active': activeRawTab === 'mutant' }" @click="setRawTab('mutant')">
          <span class="i-carbon-gem" aria-hidden="true" />
          <span>超变图鉴</span>
        </button>
      </div>
    </div>

    <div v-else-if="activeGroup === 'collection'" key="collection-sub" class="subtab-bar">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="珍藏与宝典分类">
        <button type="button" role="tab" :aria-selected="activeRawTab === 'collection'" :class="{ 'is-active': activeRawTab === 'collection' }" @click="setRawTab('collection')">
          <span class="i-carbon-trophy" aria-hidden="true" />
          <span>珍藏室</span>
        </button>
        <button type="button" role="tab" :aria-selected="activeRawTab === 'catalog'" :class="{ 'is-active': activeRawTab === 'catalog' }" @click="setRawTab('catalog')">
          <span class="i-carbon-catalog" aria-hidden="true" />
          <span>变异宝典</span>
        </button>
        <button type="button" role="tab" :aria-selected="activeRawTab === 'encyclopedia'" :class="{ 'is-active': activeRawTab === 'encyclopedia' }" @click="setRawTab('encyclopedia')">
          <span class="i-carbon-building" aria-hidden="true" />
          <span>装扮与建筑</span>
        </button>
      </div>
    </div>

    <SolarCalendarView v-if="activeRawTab === 'solar-calendar'" />
    <AnalyticsView v-else-if="activeRawTab === 'analytics'" embedded />
    <EncyclopediaPanel v-else-if="activeRawTab === 'encyclopedia'" />
    <CollectionsPanel v-else-if="activeRawTab === 'collection'" />
    <MutationCatalogPanel v-else-if="activeRawTab === 'catalog'" />
    <IllustratedPanel v-else :book-type="activeRawTab" />
  </div>
</template>
