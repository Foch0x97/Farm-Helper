<script setup lang="ts">
import type { Ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed, inject } from 'vue'
import { useRoute } from 'vue-router'
import GameSpaceSwitch from '@/components/GameSpaceSwitch.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { allMenuRoutes } from '@/router/menu'
import { useAppStore } from '@/stores/app'
import { useNotificationStore } from '@/stores/notifications'
import { useUserStore } from '@/stores/user'

const route = useRoute()
const appStore = useAppStore()
const notificationStore = useNotificationStore()
const userStore = useUserStore()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const isOrdinaryUser = computed(() => userStore.userInfo?.role === 'user')
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const currentPage = computed(() => allMenuRoutes.find(item => item.name === route.name))
const pageTitle = computed(() => {
  if (route.meta.settingsSection === 'general')
    return isOrdinaryUser.value ? '面板设置' : '管理后台'
  return currentPage.value?.label || '经典农场助手'
})
const navigationExpanded = computed(() => isDesktop.value ? !sidebarCollapsed.value : sidebarOpen.value)
const navigationToggleLabel = computed(() => navigationExpanded.value ? '收起侧栏' : '展开侧栏')
const navigationIcon = computed(() => {
  if (!isDesktop.value)
    return 'i-carbon-menu'
  return navigationExpanded.value ? 'i-carbon-side-panel-close' : 'i-carbon-side-panel-open'
})
const pageHeaderActionsTarget = inject<Ref<HTMLElement | null>>('page-header-actions-target')

function bindHeaderActionsTarget(el: unknown) {
  if (pageHeaderActionsTarget)
    pageHeaderActionsTarget.value = el instanceof HTMLElement ? el : null
}

function toggleNavigation() {
  if (isDesktop.value)
    appStore.toggleSidebarCollapsed()
  else
    appStore.toggleSidebar()
}
</script>

<template>
  <header class="page-header">
    <div class="page-heading min-w-0">
      <GameSpaceSwitch class="page-heading__space" />
      <h1 class="page-heading__title sr-only" tabindex="-1">
        {{ pageTitle }}
      </h1>
    </div>

    <div class="page-actions">
      <div :ref="bindHeaderActionsTarget" class="page-header-actions-slot" />
      <ThemeSwitcher />
      <NButton
        quaternary
        circle
        aria-label="通知中心"
        title="通知中心"
        :aria-expanded="appStore.notificationsOpen"
        @click="appStore.notificationsOpen = true"
      >
        <span class="notification-trigger">
          <span class="i-carbon-notification text-xl" aria-hidden="true" />
          <span v-if="notificationStore.hasUnread" class="notification-unread-dot" aria-hidden="true" />
          <span v-if="notificationStore.hasUnread" class="sr-only">有未读通知</span>
        </span>
      </NButton>
      <NButton
        v-if="!isDesktop && route.meta.fullBleed"
        id="app-navigation-toggle"
        quaternary
        circle
        aria-controls="app-sidebar"
        :aria-expanded="navigationExpanded"
        :aria-label="navigationToggleLabel"
        :title="navigationToggleLabel"
        @click="toggleNavigation"
      >
        <div class="text-xl" :class="navigationIcon" />
      </NButton>
    </div>
  </header>
</template>

<style scoped>
.notification-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
}

.notification-unread-dot {
  position: absolute;
  top: 0;
  right: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-danger, #c93b42);
  box-shadow: 0 0 0 2px var(--chrome-bg);
}

.page-header {
  min-height: 46px;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
}

.page-heading {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.page-heading__space {
  flex: none;
}

.page-heading__title {
  overflow: hidden;
  margin: 0;
  color: var(--ui-ink);
  font-size: 20px;
  letter-spacing: -0.4px;
  font-weight: var(--fw-700);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.page-header-actions-slot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.page-header-actions-slot:empty {
  display: none;
}

@media (max-width: 639px) {
  .page-header {
    min-height: 40px;
    flex-wrap: nowrap;
    gap: 8px;
  }

  .page-heading {
    gap: 8px;
    flex: 1 1 auto;
  }

  .page-actions {
    width: auto;
    justify-content: flex-end;
    margin-left: 0;
  }

  .page-header-actions-slot {
    margin-right: 0;
  }
}

@media (max-width: 440px) {
  .page-heading {
    flex-wrap: wrap;
  }
}
</style>
