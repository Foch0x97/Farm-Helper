<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTabs from '@/components/PageTabs.vue'
import { provideRanchActions, useRanchUnmountReset } from '@/components/ranch/ranch-shared'
import RanchQuoteModal from '@/components/ranch/RanchQuoteModal.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useRanchStore } from '@/stores/ranch'

type Section = 'personal' | 'shine' | 'illustrated' | 'mall' | 'friends' | 'activity'
interface Tab { key: string, label: string, icon: string, panel: any, props?: Record<string, unknown>, instance?: string }

const RanchAnimalsPanel = defineAsyncComponent(() => import('@/components/ranch/RanchAnimalsPanel.vue'))
const RanchFacilitiesPanel = defineAsyncComponent(() => import('@/components/ranch/RanchFacilitiesPanel.vue'))
const RanchBagPanel = defineAsyncComponent(() => import('@/components/ranch/RanchBagPanel.vue'))
const RanchTaskPanel = defineAsyncComponent(() => import('@/components/ranch/RanchTaskPanel.vue'))
const RanchBookPanel = defineAsyncComponent(() => import('@/components/ranch/RanchBookPanel.vue'))
const RanchMallPanel = defineAsyncComponent(() => import('@/components/ranch/RanchMallPanel.vue'))
const RanchFriendsPanel = defineAsyncComponent(() => import('@/components/ranch/RanchFriendsPanel.vue'))
const RanchActivityPanel = defineAsyncComponent(() => import('@/components/ranch/RanchActivityPanel.vue'))
const RanchShinePanel = defineAsyncComponent(() => import('@/components/ranch/RanchShinePanel.vue'))
const RanchLabPanel = defineAsyncComponent(() => import('@/components/ranch/RanchLabPanel.vue'))
const RanchShineBookPanel = defineAsyncComponent(() => import('@/components/ranch/RanchShineBookPanel.vue'))

const SECTIONS: Record<Section, Tab[]> = {
  personal: [
    { key: 'animals', label: '我的动物', icon: 'i-carbon-grid', panel: RanchAnimalsPanel },
    { key: 'facilities', label: '设施与牧草', icon: 'i-carbon-home', panel: RanchFacilitiesPanel },
    { key: 'lab', label: '动物培育所', icon: 'i-carbon-chemistry', panel: RanchLabPanel },
    { key: 'bag', label: '牧场仓库', icon: 'i-carbon-box', panel: RanchBagPanel },
    { key: 'tasks', label: '任务与福利', icon: 'i-carbon-gift', panel: RanchTaskPanel },
  ],
  shine: [
    { key: 'shine', label: '闪耀装扮', icon: 'i-carbon-gem', panel: RanchShinePanel },
  ],
  illustrated: [
    { key: 'normal', label: '普通图鉴', icon: 'i-carbon-book', panel: RanchBookPanel, props: { kind: 'normal' }, instance: 'book' },
    { key: 'mutant', label: '变异图鉴', icon: 'i-carbon-gem', panel: RanchBookPanel, props: { kind: 'giant' }, instance: 'mutant-book' },
  ],
  mall: [
    { key: 'shop', label: '牧场商店', icon: 'i-carbon-shopping-bag', panel: RanchMallPanel, props: { tab: 'shop' } },
    { key: 'market', label: '仓鼠集市', icon: 'i-carbon-store', panel: RanchMallPanel, props: { tab: 'market' } },
    { key: 'cans', label: '礼包商城', icon: 'i-carbon-shopping-cart', panel: RanchMallPanel, props: { tab: 'cans' } },
  ],
  friends: [
    { key: 'friends', label: '好友牧场', icon: 'i-carbon-user-multiple', panel: RanchFriendsPanel },
  ],
  activity: [
    { key: 'activity', label: '牧场活动', icon: 'i-carbon-gift', panel: RanchActivityPanel },
  ],
}

const route = useRoute()
const router = useRouter()
const { currentAccountId } = storeToRefs(useAccountStore())
const { pending } = provideRanchActions()
const { busy } = storeToRefs(useRanchStore())
const locked = computed(() => busy.value || !!pending.value)
useRanchUnmountReset()

const section = computed<Section>(() => (route.meta.ranchSection as Section) || 'personal')

// 旧版 ?tab=shine 与 ?tab=activity 跳转至对应一级入口
watch([section, () => route.query.tab], ([sec, tab]) => {
  if (sec === 'personal' && tab === 'shine') {
    const { tab: _old, ...query } = route.query
    void router.replace({ path: '/ranch/shine', query, hash: route.hash })
  }
  else if (sec === 'friends' && tab === 'activity') {
    const { tab: _old, ...query } = route.query
    void router.replace({ path: '/ranch/activity', query, hash: route.hash })
  }
}, { immediate: true })

const tabs = computed(() => SECTIONS[section.value] || SECTIONS.personal)
const taskSub = ref<'tasks' | 'gifts'>('tasks')
const mutantSub = computed<'giant' | 'shine'>({
  get: () => route.query.tab === 'shine' ? 'shine' : 'giant',
  set: (sub) => { void router.replace({ query: { ...route.query, tab: sub } }) },
})

const currentKey = computed(() => {
  const raw = String(route.query.tab || '')
  if (section.value === 'illustrated' && (raw === 'giant' || raw === 'shine' || raw === 'mutant'))
    return 'mutant'
  return tabs.value.find(tab => tab.key === raw)?.key || tabs.value[0]!.key
})

const current = computed(() => tabs.value.find(tab => tab.key === currentKey.value) || tabs.value[0]!)

function selectTab(key: string) {
  if (key === currentKey.value || locked.value)
    return
  const nextQueryTab = section.value === 'illustrated' && key === 'mutant'
    ? 'giant'
    : (key === tabs.value[0]!.key ? undefined : key)
  void router.replace({ query: { ...route.query, tab: nextQueryTab } })
}
</script>

<template>
  <div class="page-stack ranch-page space-y-4">
    <PageTabs v-if="tabs.length > 1" :value="currentKey" @update:value="selectTab">
      <NTab v-for="tab in tabs" :key="tab.key" :name="tab.key" :disabled="locked && tab.key !== currentKey">
        <span class="inline-flex items-center gap-2"><span :class="tab.icon" />{{ tab.label }}</span>
      </NTab>
    </PageTabs>

    <EmptyState v-if="!currentAccountId" title="请先选择账号" description="在左侧选择账号后查看牧场" icon="i-carbon-user-avatar" />

    <!-- 牧场任务与福利（内部分段切换：任务 / 每日礼包） -->
    <template v-else-if="section === 'personal' && currentKey === 'tasks'">
      <RanchTaskPanel :key="`${currentAccountId}:tasks`" :mode="taskSub">
        <template #toolbar>
          <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="牧场任务与福利分类">
            <button type="button" role="tab" :aria-selected="taskSub === 'tasks'" :class="{ 'is-active': taskSub === 'tasks' }" @click="taskSub = 'tasks'">
              <span class="i-carbon-task" aria-hidden="true" />
              <span>牧场任务</span>
            </button>
            <button type="button" role="tab" :aria-selected="taskSub === 'gifts'" :class="{ 'is-active': taskSub === 'gifts' }" @click="taskSub = 'gifts'">
              <span class="i-carbon-gift" aria-hidden="true" />
              <span>每日礼包</span>
            </button>
          </div>
        </template>
      </RanchTaskPanel>
    </template>

    <!-- 牧场变异图鉴（内部分段切换：巨大图鉴 / 五色闪耀） -->
    <template v-else-if="section === 'illustrated' && currentKey === 'mutant'">
      <div class="subtab-bar">
        <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="变异图鉴分类">
          <button type="button" role="tab" :aria-selected="mutantSub === 'giant'" :class="{ 'is-active': mutantSub === 'giant' }" @click="mutantSub = 'giant'">
            <span class="i-carbon-gem" aria-hidden="true" />
            <span>巨大图鉴</span>
          </button>
          <button type="button" role="tab" :aria-selected="mutantSub === 'shine'" :class="{ 'is-active': mutantSub === 'shine' }" @click="mutantSub = 'shine'">
            <span class="i-carbon-color-palette" aria-hidden="true" />
            <span>五色闪耀</span>
          </button>
        </div>
      </div>
      <RanchShineBookPanel v-if="mutantSub === 'shine'" :key="`${currentAccountId}:shine-book`" />
      <RanchBookPanel v-else :key="`${currentAccountId}:giant-book`" kind="giant" />
    </template>

    <component :is="current.panel" v-else :key="`${currentAccountId}:${current.instance || current.key}`" v-bind="current.props" />

    <RanchQuoteModal />
  </div>
</template>

<style scoped>
.ranch-page {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

:deep(.personal-panel) {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}

:deep(.personal-panel__card) {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
