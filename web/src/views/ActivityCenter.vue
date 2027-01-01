<script setup lang="ts">
import type { ActivityTab } from '@/components/activity/BottomNav.vue'
import type { ActivityDirectoryItemDto, ActivityGameplayKey } from '@/stores/activity-center'
import { storeToRefs } from 'pinia'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { resolveActivityGameplay } from '@/components/activity/gameplays'
import PetJourneyPanel from '@/components/PetJourneyPanel.vue'
import { useAccountStore } from '@/stores/account'
import { useActivityCenterStore } from '@/stores/activity-center'
import { useAppStore } from '@/stores/app'
import { useToastStore } from '@/stores/toast'
import ActivityDirectoryPage from './activity-center/ActivityDirectoryPage.vue'
import ActivityGroupDetailPage from './activity-center/ActivityGroupDetailPage.vue'
import StellarActivityPage from './activity-center/StellarActivityPage.vue'
import WinterWishPage from './activity-center/WinterWishPage.vue'

const props = withDefaults(defineProps<{ space?: 'farm' | 'ranch' | 'restaurant' }>(), { space: 'farm' })
const router = useRouter()
const route = useRoute()
const journeyOpen = computed(() => props.space === 'farm' && route.query.activity === 'pet-journey')
function closeJourney() {
  const { activity: _activity, ...query } = route.query
  void router.replace({ query, hash: route.hash })
}
const toast = useToastStore()
const accountStore = useAccountStore()
const activityStore = useActivityCenterStore()
const { currentAccountId } = storeToRefs(accountStore)
const { season, shop, solarTerms, constellation, notice, actionError } = storeToRefs(activityStore)
const selectedActivity = ref<ActivityGameplayKey | null>(null)
const selectedGroupActivity = ref<{ activity: ActivityDirectoryItemDto, icon: string } | null>(null)
const appStore = useAppStore()
watch(selectedActivity, (value) => {
  appStore.activityDetailOpen = value === 'stellar'
}, { immediate: true })
const stellarEntryTab = ref<ActivityTab>('travel')
const stellarDetailsAvailable = computed(() => !!(season.value || shop.value || constellation.value || solarTerms.value))

function accountId() {
  return String(currentAccountId.value || '')
}

async function openActivity(activity: ActivityDirectoryItemDto, icon = '') {
  const gameplay = resolveActivityGameplay(activity)
  if (!gameplay) {
    selectedActivity.value = null
    selectedGroupActivity.value = { activity, icon }
    return
  }
  selectedGroupActivity.value = null
  if (gameplay.module.key === 'stellar')
    stellarEntryTab.value = gameplay.entryTab as ActivityTab

  selectedActivity.value = gameplay.module.key
  if (gameplay.module.key === 'stellar')
    await activityStore.loadDetails(accountId())
}

function goBack() {
  if (selectedGroupActivity.value) {
    selectedGroupActivity.value = null
    return
  }
  if (selectedActivity.value) {
    selectedActivity.value = null
    return
  }
  router.back()
}

watch(currentAccountId, () => {
  selectedActivity.value = null
  selectedGroupActivity.value = null
  if (props.space === 'farm')
    activityStore.refresh(accountId())
}, { flush: 'post' })

watch([notice, actionError], ([successMessage, failureMessage]) => {
  if (!selectedActivity.value)
    return

  if (failureMessage)
    toast.error(failureMessage, 5000)
  else if (successMessage)
    toast.success(successMessage, 3500)
  else
    return

  activityStore.clearActionMessages()
})

watch(stellarDetailsAvailable, (available) => {
  if (selectedActivity.value === 'stellar' && !available)
    selectedActivity.value = null
})

onMounted(() => {
  if (props.space === 'farm')
    activityStore.lazyLoad(accountId())
})
onUnmounted(() => {
  appStore.activityDetailOpen = false
})
</script>

<template>
  <PetJourneyPanel v-if="journeyOpen" @back="closeJourney" />
  <ActivityGroupDetailPage
    v-else-if="selectedGroupActivity"
    :activity="selectedGroupActivity.activity"
    :icon="selectedGroupActivity.icon"
    :space="space"
    @back="goBack"
  />
  <ActivityDirectoryPage
    v-else-if="!selectedActivity"
    :space="space"
    @back="goBack"
    @open="openActivity"
  />
  <WinterWishPage v-else-if="selectedActivity === 'winterwish'" @back="goBack" />
  <StellarActivityPage
    v-else-if="selectedActivity === 'stellar'"
    :entry-tab="stellarEntryTab"
    @back="goBack"
  />
</template>

<style>
.activity-center {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.activity-content {
  position: absolute;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  overflow-x: hidden;
  overflow-y: auto;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(67, 141, 99, 0.35) transparent;
}

.activity-message {
  position: absolute;
  z-index: 25;
  top: calc(102px + env(safe-area-inset-top));
  right: 36px;
  left: 272px;
  min-height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border: 1px solid rgba(201, 95, 102, 0.2);
  border-radius: 10px;
  color: #9a4048;
  background: rgba(250, 233, 234, 0.94);
  font-size: 10px;
}

.activity-message.success {
  border-color: rgba(67, 141, 99, 0.2);
  color: #2e714b;
  background: rgba(228, 241, 231, 0.94);
}

.activity-message button {
  flex: none;
  padding: 3px 8px;
  border: 1px solid currentcolor;
  border-radius: 8px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}

.activity-state {
  position: absolute;
  z-index: 5;
  inset: calc(110px + env(safe-area-inset-top)) 24px 24px 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--ui-ink);
  text-align: center;
}

.activity-state strong {
  margin-top: 12px;
  font-size: 16px;
}

.activity-state span {
  margin-top: 4px;
  color: var(--ui-muted);
  font-size: 11px;
}

.activity-spinner {
  width: 43px;
  height: 43px;
  border: 3px solid rgba(67, 141, 99, 0.18);
  border-top-color: var(--ui-primary);
  border-radius: 50%;
  animation: spin 0.85s linear infinite;
}

.gameplay-content {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  border: 0;
  border-radius: 0;
  background: transparent;
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
}

.detail-state {
  inset: calc(86px + env(safe-area-inset-top)) 0 0;
  border-radius: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 900px) {
  .activity-content,
  .activity-state {
    inset: calc(136px + env(safe-area-inset-top)) 10px 10px;
    border-radius: var(--ui-radius-card);
  }

  .activity-content--travel {
    overflow: hidden;
  }

  .activity-message {
    top: calc(128px + env(safe-area-inset-top));
    right: 18px;
    left: 18px;
  }

  .gameplay-content,
  .detail-state {
    inset: calc(72px + env(safe-area-inset-top)) 0 0;
    border-radius: 0;
  }
}
</style>
