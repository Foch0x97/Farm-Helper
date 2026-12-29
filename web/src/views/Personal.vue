<script setup lang="ts">
import { NTab } from 'naive-ui/es/tabs'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AccountLedgerPanel from '@/components/AccountLedgerPanel.vue'
import BagPanel from '@/components/BagPanel.vue'
import FarmPanel from '@/components/FarmPanel.vue'
import GiftCodePanel from '@/components/GiftCodePanel.vue'
import PageTabs from '@/components/PageTabs.vue'
import TaskPanel from '@/components/TaskPanel.vue'

type PersonalTab = 'farm' | 'bag' | 'task' | 'ledger'

const route = useRoute()
const router = useRouter()

const tabPanels: Record<PersonalTab, any> = {
  farm: FarmPanel,
  bag: BagPanel,
  task: TaskPanel,
  ledger: AccountLedgerPanel,
}

const currentTab = computed<PersonalTab>({
  get: () => {
    const raw = String(route.query.tab || '')
    if (raw === 'gift-code' || raw === 'ledger')
      return 'ledger'
    if (raw === 'bag' || raw === 'task')
      return raw
    return 'farm'
  },
  set: (tab) => { void router.replace({ query: { ...route.query, tab: tab === 'farm' ? undefined : tab } }) },
})

const taskSub = ref<'tasks' | 'gifts'>('tasks')
const ledgerSub = computed<'gift-code' | 'ledger'>({
  get: () => route.query.tab === 'gift-code' ? 'gift-code' : 'ledger',
  set: (sub) => { void router.replace({ query: { ...route.query, tab: sub } }) },
})

watch(() => route.query.tab, (tab) => {
  if (tab === 'pet' || tab === 'travel') {
    const { tab: oldTab, petTab, ...query } = route.query
    if (petTab === 'journey')
      void router.replace({ path: '/activity', query: { ...query, activity: 'pet-journey' }, hash: route.hash })
    else
      void router.replace({ path: '/pets', query: { ...query, petTab: oldTab === 'travel' ? 'travel' : petTab }, hash: route.hash })
  }
}, { immediate: true })

const visitedTabs = ref<PersonalTab[]>([currentTab.value])
watch(currentTab, (tab) => {
  if (!visitedTabs.value.includes(tab))
    visitedTabs.value.push(tab)
})
</script>

<template>
  <div class="page-stack flex flex-col space-y-4">
    <PageTabs v-model:value="currentTab">
      <NTab name="farm">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-sprout" />土地</span>
      </NTab>
      <NTab name="bag">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-box" />农场仓库</span>
      </NTab>
      <NTab name="task">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-gift" />任务与福利</span>
      </NTab>
      <NTab name="ledger">
        <span class="inline-flex items-center gap-2"><span class="i-carbon-document" />口令与收支</span>
      </NTab>
    </PageTabs>

    <div class="min-w-0">
      <div v-for="tab in visitedTabs" v-show="tab === currentTab" :key="tab">
        <component :is="tabPanels[tab]" v-if="tab === 'farm' || tab === 'bag'" />
        <div v-else-if="tab === 'task'" class="min-w-0 space-y-4">
          <TaskPanel :mode="taskSub">
            <template #toolbar>
              <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="任务与福利分类">
                <button type="button" role="tab" :aria-selected="taskSub === 'tasks'" :class="{ 'is-active': taskSub === 'tasks' }" @click="taskSub = 'tasks'">
                  <span class="i-carbon-task" aria-hidden="true" />
                  <span>每日任务</span>
                </button>
                <button type="button" role="tab" :aria-selected="taskSub === 'gifts'" :class="{ 'is-active': taskSub === 'gifts' }" @click="taskSub = 'gifts'">
                  <span class="i-carbon-gift" aria-hidden="true" />
                  <span>每日礼包</span>
                </button>
              </div>
            </template>
          </TaskPanel>
        </div>
        <div v-else class="min-w-0 space-y-4">
          <div class="subtab-bar">
            <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist" aria-label="口令与收支分类">
              <button type="button" role="tab" :aria-selected="ledgerSub === 'ledger'" :class="{ 'is-active': ledgerSub === 'ledger' }" @click="ledgerSub = 'ledger'">
                <span class="i-carbon-document" aria-hidden="true" />
                <span>收支记录</span>
              </button>
              <button type="button" role="tab" :aria-selected="ledgerSub === 'gift-code'" :class="{ 'is-active': ledgerSub === 'gift-code' }" @click="ledgerSub = 'gift-code'">
                <span class="i-carbon-ticket" aria-hidden="true" />
                <span>口令兑换</span>
              </button>
            </div>
          </div>
          <GiftCodePanel v-if="ledgerSub === 'gift-code'" />
          <AccountLedgerPanel v-else />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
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

:deep(.personal-panel__scroll) {
  min-width: 0;
}

@media (max-width: 640px) {
  :deep(.personal-panel) {
    gap: 12px;
  }
}
</style>
