<script setup lang="ts">
import { useMediaQuery, useResizeObserver } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, nextTick, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MobileBottomNav from '@/components/MobileBottomNav.vue'
import NotificationCenter from '@/components/NotificationCenter.vue'
import PageHeader from '@/components/PageHeader.vue'
import RestaurantWorkshopPromoModal from '@/components/restaurant/RestaurantWorkshopPromoModal.vue'
import PanelVoucherRedeem from '@/components/settings/PanelVoucherRedeem.vue'
import Sidebar from '@/components/Sidebar.vue'
import { useAppStore } from '@/stores/app'
import { useUserStore } from '@/stores/user'

const appStore = useAppStore()
const userStore = useUserStore()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const isRoomDesktop = useMediaQuery('(min-width: 1101px)')
const route = useRoute()
const { sidebarOpen, activityDetailOpen } = storeToRefs(appStore)
const isOrdinaryUser = computed(() => userStore.userInfo?.role === 'user')
const roomFill = computed(() =>
  isRoomDesktop.value
  && String(route.name || '') === 'restaurant-decor'
  && (!route.query.tab || String(route.query.tab) === 'room'),
)
const DemoPreviewBanner = __DEMO_MODE__
  ? defineAsyncComponent(() => import('@/demo/DemoPreviewBanner.vue'))
  : null

watch(isOrdinaryUser, (ordinary) => {
  if (!ordinary)
    appStore.voucherRedeemOpen = false
})
// 页头作为 sticky 磨砂浮层悬浮在主滚动区内部，让卡片真实穿过玻璃背后；活动详情自带标题栏，打开时隐藏通用页头。
const activityDetail = computed(() => ['activity-center', 'ranch-activity-center', 'restaurant-activity-center'].includes(String(route.name)) && activityDetailOpen.value)
const showPageHeader = computed(() => !route.meta.fullBleed && !activityDetail.value)
const scrolled = ref(false)
const scrollEl = ref<HTMLElement | null>(null)
const headerBarEl = ref<HTMLElement | null>(null)
const pageTabsTarget = ref<HTMLElement | null>(null)
provide('page-tabs-target', pageTabsTarget)
const pageFooterTarget = ref<HTMLElement | null>(null)
provide('page-footer-target', pageFooterTarget)
const pageHeaderActionsTarget = ref<HTMLElement | null>(null)
provide('page-header-actions-target', pageHeaderActionsTarget)

function measureHeader() {
  const host = scrollEl.value?.parentElement
  if (!host)
    return
  if (!showPageHeader.value || !headerBarEl.value) {
    host.style.setProperty('--sticky-top', '0px')
    return
  }
  // Sticky children inside .page-scroll already inherit its top padding, so only add header height + breathing gap.
  host.style.setProperty('--sticky-top', `${Math.ceil(headerBarEl.value.offsetHeight) + 10}px`)
}

function onPageScroll(event: Event) {
  scrolled.value = (event.target as HTMLElement).scrollTop > 2
}

watch(() => route.fullPath, async () => {
  scrolled.value = false
  await nextTick()
  scrollEl.value?.scrollTo({ top: 0 })
  measureHeader()
}, { immediate: true })
watch([showPageHeader, isDesktop], () => {
  void nextTick(measureHeader)
})
useResizeObserver(headerBarEl, measureHeader)
useResizeObserver(scrollEl, measureHeader)
</script>

<template>
  <div class="liquid-layout w-full flex overflow-hidden">
    <button
      v-if="sidebarOpen"
      type="button" aria-label="关闭导航" class="navigation-overlay fixed inset-0 z-40 lg:hidden"
      @click="appStore.closeSidebar"
    />

    <Sidebar />

    <main :inert="sidebarOpen && !isDesktop" class="app-main relative h-full min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden">
      <component :is="DemoPreviewBanner" v-if="DemoPreviewBanner" />
      <a class="skip-content" href="#workspace-content">跳到页面内容</a>
      <div class="app-content min-h-0 flex flex-1 flex-col overflow-hidden" :class="{ 'is-scrolled': scrolled }">
        <div
          id="workspace-content"
          ref="scrollEl"
          tabindex="-1"
          class="page-scroll custom-scrollbar flex flex-1 flex-col"
          :class="[
            route.meta.fullBleed
              ? 'overflow-hidden !p-0'
              : roomFill
                ? 'overflow-hidden'
                : 'overflow-y-auto',
            {
              'page-scroll--fill': activityDetail,
              'page-scroll--room-fill': roomFill,
            },
          ]"
          @scroll.passive="onPageScroll"
        >
          <div v-if="showPageHeader" ref="headerBarEl" class="page-header-bar">
            <div v-liquid-glass class="page-header-content">
              <PageHeader />
              <div ref="pageTabsTarget" class="page-tabs-host" />
            </div>
          </div>
          <RouterView v-slot="{ Component, route: currentRoute }">
            <div :key="currentRoute.path" class="page-view min-h-0 min-w-0 w-full flex flex-col">
              <component :is="Component" />
            </div>
          </RouterView>
          <div ref="pageFooterTarget" class="page-footer-host" />
        </div>
      </div>
    </main>

    <MobileBottomNav v-if="!route.meta.fullBleed" :inert="sidebarOpen && !isDesktop" />
    <NotificationCenter />
    <RestaurantWorkshopPromoModal />
    <PanelVoucherRedeem v-if="isOrdinaryUser" v-model="appStore.voucherRedeemOpen" />
  </div>
</template>

<style scoped>
.liquid-layout {
  height: 100dvh;
  background: transparent;
}

@media (prefers-reduced-motion: no-preference) {
  .page-view {
    animation: page-arrive 160ms ease-out;
  }
}
@keyframes page-arrive {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.navigation-overlay {
  background: rgba(20, 26, 22, 0.36);
  backdrop-filter: blur(4px);
}

/* Uniform 16px outer gutters with floating frosted header & pinned sidebar */
.app-content {
  --page-pad: var(--workspace-pad);
  --sticky-top: 0px;
}

.page-header-bar {
  position: sticky;
  top: 0;
  z-index: 20;
  flex: 0 0 auto;
  width: 100%;
  max-width: var(--workspace-max-width);
  margin-inline: auto;
  padding: 0;
  background: transparent;
  pointer-events: none;
}

.page-header-content {
  position: relative;
  isolation: isolate;
  width: 100%;
  padding: 8px 16px;
  border: 1px solid var(--glass-border);
  border-radius: var(--ui-radius-card);
  background: transparent;
  pointer-events: auto;
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, 0.8),
    inset 1px 0 0 rgba(255, 255, 255, 0.35),
    inset 0 -1px 0.5px rgba(0, 0, 0, 0.05),
    var(--ui-shadow-sm);
  transition:
    box-shadow 180ms ease,
    border-color 180ms ease,
    background-color 180ms ease;
}

.page-header-content::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  pointer-events: none;
  background:
    linear-gradient(
      180deg,
      rgba(255, 255, 255, 0.28) 0%,
      rgba(255, 255, 255, 0.04) 48%,
      rgba(255, 255, 255, 0.12) 100%
    ),
    var(--chrome-bg);
  backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
  -webkit-backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
}

.app-content.is-scrolled .page-header-content {
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    var(--ui-shadow-md);
}

.page-header-bar:has(.page-tabs) .page-header-content {
  padding-bottom: 8px;
}

.page-tabs-host:empty {
  display: none;
}

.page-footer-host {
  position: sticky;
  bottom: 0;
  z-index: 15;
  flex: 0 0 auto;
  width: 100%;
  max-width: var(--workspace-max-width);
  margin-inline: auto;
  padding: 12px 0 0;
  background: transparent;
  pointer-events: none;
}
.page-footer-host:empty {
  display: none;
}

.page-scroll {
  position: relative;
  z-index: 0;
  min-height: 0;
  padding: 16px var(--page-pad) 16px;
  overflow-x: clip;
  scrollbar-gutter: stable;
}

.page-scroll > .page-view {
  flex: 1 0 auto;
  width: 100%;
  max-width: var(--workspace-max-width);
  margin-block-start: var(--workspace-gap);
  margin-inline: auto;
}

.page-scroll:not(:has(.page-header-bar)) > .page-view {
  margin-block-start: 0;
}

/* 活动详情隐藏通用页头；普通详情沿用页面滚动，游戏外壳保留内部滚动。 */
.page-scroll--fill {
  padding: 16px var(--page-pad);
}

.page-scroll--fill > .page-view {
  margin-block-start: 0;
  flex: 1 1 0;
  min-height: 0;
}

.page-scroll--fill :deep(.activity-shell) {
  flex: 1 1 auto;
  min-height: 0;
}

/* 房间布置桌面端：保留通用页头与页签，禁用外层滚动并撑满剩余视口高度。 */
.page-scroll--room-fill {
  overflow: hidden;
}

.page-scroll--room-fill > .page-view {
  flex: 1 1 0;
  min-height: 0;
  height: 100%;
}

@media (min-width: 1024px) {
  .liquid-layout {
    padding: 0 0 0 16px;
    gap: 0;
  }
}

@media (max-width: 1023px) {
  .liquid-layout {
    flex-direction: column;
  }

  .app-main {
    flex: 1 1 0;
    min-height: 0;
  }

  .app-content {
    --page-pad: 12px;
  }

  .page-header-bar {
    top: 0;
  }

  .page-header-content {
    padding: 6px 10px;
    border-radius: 16px;
  }

  .page-footer-host {
    bottom: 0;
    padding-top: 8px;
  }

  .page-scroll {
    /* 底部导航已停靠为 flex 底栏，不再覆盖滚动内容。 */
    padding: 10px var(--page-pad) 14px;
    scroll-padding-bottom: 16px;
  }

  .page-scroll--fill {
    padding: 10px var(--page-pad);
  }

  .page-scroll:not(.page-scroll--fill) > .page-view {
    margin-block-start: 10px;
  }

  .page-scroll:not(:has(.page-header-bar)) > .page-view {
    margin-block-start: 0;
  }
}

@media (max-width: 480px) {
  .app-content {
    --page-pad: 12px;
  }
}
</style>
