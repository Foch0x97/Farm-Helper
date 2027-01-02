<script setup lang="ts">
import type { GameSpace } from '@/components/space-transition'
import { useIntervalFn, useMediaQuery, useNow } from '@vueuse/core'
import { NButton } from 'naive-ui/es/button'
import { NTooltip } from 'naive-ui/es/tooltip'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api from '@/api'
import AccountBatchModal from '@/components/AccountBatchModal.vue'
import AccountModal from '@/components/AccountModal.vue'
import RemarkModal from '@/components/RemarkModal.vue'
import BrandMark from '@/components/ui/BrandMark.vue'
import UserEntitlementStrip from '@/components/UserEntitlementStrip.vue'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { getSpaceMenu } from '@/router/menu'
import { getAccountLoginLabel, getPlatformClass, useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useAppUpdateStore } from '@/stores/app-update'
import { useStatusStore } from '@/stores/status'
import { useUserStore } from '@/stores/user'
import { formatUserEntitlement } from '@/utils/user-entitlement'

const accountStore = useAccountStore()
const statusStore = useStatusStore()
const appStore = useAppStore()
const appUpdateStore = useAppUpdateStore()
const userStore = useUserStore()
const isOrdinaryUser = computed(() => userStore.userInfo?.role === 'user')
const userRoleLabel = computed(() => isOrdinaryUser.value ? '普通用户' : '超级管理员')
const route = useRoute()
const router = useRouter()
const isDesktop = useMediaQuery('(min-width: 1024px)')
const { accounts, currentAccount } = storeToRefs(accountStore)
const { status, realtimeConnected, realtimeReconnectCount } = storeToRefs(statusStore)
const { reconnecting: panelReconnecting } = storeToRefs(appUpdateStore)
const { sidebarOpen, sidebarCollapsed } = storeToRefs(appStore)
const isSidebarCollapsed = computed(() => isDesktop.value && sidebarCollapsed.value)
const editIconClass = 'i-carbon-edit'
const sidebarTooltipTheme = {
  color: 'rgba(31, 43, 35, 0.94)',
  textColor: '#ffffff',
  borderRadius: '9px',
  boxShadow: '0 8px 24px rgba(30, 45, 35, 0.18)',
  padding: '8px 10px',
}

const showAccountDropdown = ref(false)
const showTokenDropdown = ref(false)
const showAccountModal = ref(false)
const showAccountBatchModal = ref(false)
const showRemarkModal = ref(false)
useUnsavedEditGuard(computed(() => showAccountModal.value || showRemarkModal.value))
const tokenVisible = ref(false)
const { copied: tokenCopied, copy: copyText } = useCopyFeedback()
const accountToEdit = ref<any>(null)
const wsErrorNotifiedAt = ref<Record<string, number>>({})
const accountAvatarErrors = ref<Set<string>>(new Set())
const userAvatar = computed(() => userStore.userInfo?.role === 'admin' ? '/icon.png?v=radish-20261212' : String(userStore.avatar || '').trim())
const failedUserAvatar = ref('')

function handleUserAvatarError(event: Event) {
  const failedSource = (event.target as HTMLImageElement).getAttribute('src')
  if (failedSource === userAvatar.value)
    failedUserAvatar.value = failedSource
}

const systemConnected = ref(true)
const serverUptimeBase = ref(0)
const serverVersion = ref('')
const lastPingTime = ref(Date.now())
const now = useNow({ interval: 1000 })
const userEntitlement = computed(() => formatUserEntitlement({
  expiresAt: userStore.userInfo?.expiresAt,
  accountLimit: userStore.userInfo?.accountLimit,
  accountCount: accounts.value.length,
}, now.value.getTime()))

async function checkConnection() {
  try {
    const res = await api.get('/api/ping', { skipErrorToast: true } as any)
    systemConnected.value = true
    if (res.data.ok && res.data.data) {
      if (res.data.data.uptime) {
        serverUptimeBase.value = res.data.data.uptime
        lastPingTime.value = Date.now()
      }
      if (res.data.data.version) {
        serverVersion.value = res.data.data.version
      }
    }
    const accountRef = currentAccount.value?.id || currentAccount.value?.uin
    if (accountRef) {
      statusStore.connectRealtime(String(accountRef))
    }
  }
  catch {
    systemConnected.value = false
  }
}

async function refreshStatusFallback() {
  if (realtimeConnected.value)
    return

  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  if (accountRef) {
    await statusStore.fetchStatus(String(accountRef))
  }
}

async function handleAccountSaved(savedId?: string) {
  await accountStore.fetchAccounts()
  if (savedId)
    accountStore.selectAccount(savedId)
  await refreshStatusFallback()
  showAccountModal.value = false
  showRemarkModal.value = false
}

function openRemarkModal(acc: any) {
  accountToEdit.value = acc
  showRemarkModal.value = true
  showAccountDropdown.value = false
}

onMounted(() => {
  accountStore.fetchAccounts()
  checkConnection()
  // 获取当前用户信息
  userStore.fetchUserInfo()
})

onBeforeUnmount(() => {
  statusStore.disconnectRealtime()
})

const platform = computed(() => getAccountLoginLabel(currentAccount.value))

function getAccountAvatar(account: any) {
  if (!account)
    return ''
  const accountId = String(account.id || '')
  const liveAccountId = String(status.value?.accountId || '')
  const liveAvatar = accountId && accountId === liveAccountId
    ? String(status.value?.status?.avatarUrl || '').trim()
    : ''
  return liveAvatar || String(account.avatar || '').trim()
}

function toggleAccountDropdown() {
  showAccountDropdown.value = !showAccountDropdown.value
  if (showAccountDropdown.value)
    showTokenDropdown.value = false
}

function toggleTokenDropdown() {
  showTokenDropdown.value = !showTokenDropdown.value
  if (showTokenDropdown.value)
    showAccountDropdown.value = false
}

function closeFlyouts() {
  showAccountDropdown.value = false
  showTokenDropdown.value = false
}

function canShowAccountAvatar(account: any) {
  const accountId = String(account?.id || '')
  return !!getAccountAvatar(account) && !accountAvatarErrors.value.has(accountId)
}

function handleAccountAvatarError(account: any) {
  const accountId = String(account?.id || '')
  if (accountId)
    accountAvatarErrors.value.add(accountId)
}

useIntervalFn(checkConnection, 30000)
useIntervalFn(refreshStatusFallback, 10000)

watch(() => currentAccount.value?.id || currentAccount.value?.uin || '', () => {
  const accountRef = currentAccount.value?.id || currentAccount.value?.uin
  statusStore.connectRealtime(String(accountRef || ''))
  refreshStatusFallback()
}, { immediate: true })

watch(
  () => [status.value?.accountId, status.value?.status?.avatarUrl] as const,
  ([accountId, avatar]) => {
    const normalizedId = String(accountId || '')
    const normalizedAvatar = String(avatar || '').trim()
    if (!normalizedId || !normalizedAvatar)
      return
    accountStore.syncAccountAvatar(normalizedId, normalizedAvatar)
    accountAvatarErrors.value.delete(normalizedId)
  },
)

watch(() => status.value?.wsError, (wsError: any) => {
  if (!wsError || Number(wsError.code) !== 400 || !currentAccount.value)
    return

  const errAt = Number(wsError.at) || 0
  const accId = String(currentAccount.value.id || currentAccount.value.uin || '')
  const lastNotified = wsErrorNotifiedAt.value[accId] || 0
  if (errAt <= lastNotified)
    return

  wsErrorNotifiedAt.value[accId] = errAt
  accountToEdit.value = currentAccount.value
  showAccountModal.value = true
}, { deep: true })

const uptime = computed(() => {
  const diff = Math.floor(serverUptimeBase.value + (now.value.getTime() - lastPingTime.value) / 1000)
  const h = Math.floor(diff / 3600)
  const m = Math.floor((diff % 3600) / 60)
  const s = diff % 60
  return `${h}h ${m}m ${s}s`
})

const displayName = computed(() => {
  const acc = currentAccount.value
  if (!acc)
    return '选择账号'

  // 1. 优先显示实时状态中的昵称 (如果有且不是未登录)
  const liveName = status.value?.status?.name
  if (liveName && liveName !== '未登录') {
    // 如果有备注，显示为"昵称（备注）"
    if (acc.name && acc.name !== liveName) {
      return `${liveName} (${acc.name})`
    }
    return liveName
  }

  // 2. 其次显示账号存储的备注名称 (name)
  if (acc.name) {
    // 如果有同步的昵称，显示为"昵称（备注）"
    if (acc.nick && acc.nick !== acc.name) {
      return `${acc.nick} (${acc.name})`
    }
    return acc.name
  }

  // 3. 显示同步的昵称 (nick)
  if (acc.nick)
    return acc.nick

  // 4. 最后显示UIN
  return acc.uin
})

watch(realtimeReconnectCount, (count) => {
  if (count <= 0)
    return
  void checkConnection()
  void accountStore.fetchAccounts()
})

const connectionStatus = computed(() => {
  if (panelReconnecting.value) {
    return {
      text: '正在重连',
      color: 'bg-amber-500',
      pulse: true,
    }
  }

  if (!systemConnected.value) {
    return {
      text: '系统离线',
      color: 'bg-red-500',
      pulse: false,
    }
  }

  if (!currentAccount.value?.id) {
    return {
      text: '请添加账号',
      color: 'bg-gray-400',
      pulse: false,
    }
  }

  const isConnected = status.value?.connection?.connected
  if (isConnected) {
    return {
      text: '运行中',
      color: 'bg-green-500',
      pulse: true,
    }
  }

  return {
    text: '未连接',
    color: 'bg-gray-400', // Or red? Old version uses gray/offline class which is gray usually
    pulse: false,
  }
})

const currentSpace = computed<GameSpace>(() => (
  route.meta.gameSpace === 'ranch'
    ? 'ranch'
    : route.meta.gameSpace === 'restaurant'
      ? 'restaurant'
      : 'farm'
))

const settingsRouteName = computed(() => (
  currentSpace.value === 'ranch'
    ? 'ranch-Settings'
    : currentSpace.value === 'restaurant'
      ? 'restaurant-Settings'
      : 'Settings'
))

const navItems = computed(() => {
  return getSpaceMenu(currentSpace.value)
    .filter(item => !item.meta?.adminOnly || userStore.userInfo?.role === 'admin')
    .map((item) => {
      const group = item.meta?.navGroup || (item.meta?.settingsSection === 'configuration' ? 'automation' : item.meta?.settingsSection === 'general' ? 'account' : 'game')
      const isPrefs = item.meta?.settingsSection === 'general' && isOrdinaryUser.value
      const label = isPrefs ? '面板设置' : item.label
      return {
        path: item.path ? `/${item.path}` : '/',
        label,
        icon: item.icon,
        iconImg: isPrefs ? '/nav-icons/nav-prefs.svg' : item.iconImg,
        group,
        component: item.component,
        disabled: Boolean(item.meta?.disabled),
        disabledHint: item.meta?.disabledHint || '等待适配',
      }
    })
})

const navGroups = computed(() => [
  {
    key: 'game',
    label: currentSpace.value === 'ranch' ? '牧场日常' : currentSpace.value === 'restaurant' ? '餐厅日常' : '农场日常',
    items: navItems.value.filter(item => item.group === 'game'),
  },
  { key: 'automation', label: '自动托管', items: navItems.value.filter(item => item.group === 'automation') },
  { key: 'account', label: isOrdinaryUser.value ? '个人设置' : '系统管理', items: navItems.value.filter(item => item.group === 'account') },
].filter(group => group.items.length > 0))

function selectAccount(acc: any) {
  accountStore.setCurrentAccount(acc)
  showAccountDropdown.value = false
}

const version = __APP_VERSION__

watch(
  () => route.path,
  () => {
    // Close sidebar on route change (mobile only)
    if (window.innerWidth < 1024)
      appStore.closeSidebar()
  },
)

watch(isSidebarCollapsed, closeFlyouts)
watch(sidebarOpen, async (open) => {
  if (isDesktop.value)
    return
  await nextTick()
  const target = open ? '#app-sidebar button' : '#app-navigation-toggle'
  document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
})

async function handleLogout() {
  await userStore.logout()
  router.push('/login')
}

async function copyToken() {
  const tokenValue = userStore.token
  if (!tokenValue)
    return

  try {
    await copyText(tokenValue)
  }
  catch (e) {
    console.error('复制失败', e)
  }
}

const prefetchedChunks = new Set<string>()
function prefetchNavChunk(item: { path?: string, component?: () => Promise<any>, disabled?: boolean }) {
  if (!item || item.disabled || !item.path || typeof item.component !== 'function')
    return
  if (prefetchedChunks.has(item.path))
    return
  prefetchedChunks.add(item.path)
  void item.component().catch(() => { prefetchedChunks.delete(item.path!) })
}
</script>

<template>
  <aside
    id="app-sidebar"
    v-liquid-glass
    class="app-sidebar fixed inset-y-0 left-0 z-50 h-full w-[216px] flex shrink-0 flex-col lg:static lg:translate-x-0"
    :class="[
      sidebarOpen ? 'translate-x-0' : '-translate-x-full',
      { 'is-collapsed': isSidebarCollapsed },
    ]"
    aria-label="主导航"
    :inert="!isDesktop && !sidebarOpen"
    @keydown.esc.stop="closeFlyouts"
    @keydown.esc="appStore.closeSidebar"
  >
    <!-- Brand -->
    <div class="sidebar-brand h-15 flex items-center justify-between px-4">
      <button v-if="isSidebarCollapsed" type="button" class="sidebar-brand-toggle" aria-label="展开侧栏" title="展开侧栏" aria-controls="app-sidebar" :aria-expanded="false" @click="appStore.toggleSidebarCollapsed()">
        <BrandMark class="sidebar-brand-toggle__logo" :size="32" />
        <span class="sidebar-brand-toggle__expand i-carbon-side-panel-open" aria-hidden="true" />
      </button>
      <NTooltip v-else :disabled="!isSidebarCollapsed" placement="right" :show-arrow="false" :theme-overrides="sidebarTooltipTheme">
        <template #trigger>
          <a
            class="sidebar-brand__identity min-w-0 flex items-center gap-2.5"
            href="https://github.com/Foch0x97/Farm-Helper"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="经典农场助手项目主页（新标签页打开）"
          >
            <BrandMark class="brand-mark" :size="32" />
            <span v-show="!isSidebarCollapsed" class="min-w-0 truncate text-sm font-display font-semibold">
              经典农场助手
            </span>
          </a>
        </template>
        经典农场助手项目主页
      </NTooltip>
      <NTooltip v-if="isDesktop && !isSidebarCollapsed" :disabled="!isSidebarCollapsed" placement="right" :show-arrow="false" :theme-overrides="sidebarTooltipTheme">
        <template #trigger>
          <NButton class="sidebar-collapse sidebar-square" quaternary aria-controls="app-sidebar" :aria-expanded="!isSidebarCollapsed" :aria-label="isSidebarCollapsed ? '展开侧栏' : '收起侧栏'" :title="isSidebarCollapsed ? '展开侧栏' : '收起侧栏'" @click="appStore.toggleSidebarCollapsed()">
            <span :class="isSidebarCollapsed ? 'i-carbon-side-panel-open' : 'i-carbon-side-panel-close'" aria-hidden="true" />
          </NButton>
        </template>
        展开侧栏
      </NTooltip>
      <!-- Mobile Close Button -->
      <NButton
        class="sidebar-square lg:hidden"
        quaternary
        aria-label="关闭侧栏"
        @click="appStore.closeSidebar"
      >
        <div class="i-carbon-close text-xl" />
      </NButton>
    </div>

    <!-- Account Selector -->
    <div class="sidebar-section border-b border-gray-200/40 p-4 dark:border-gray-700/40">
      <div class="group relative">
        <NTooltip
          :disabled="!isSidebarCollapsed || showAccountDropdown"
          placement="right"
          :show-arrow="false"
          :theme-overrides="sidebarTooltipTheme"
        >
          <template #trigger>
            <button
              type="button"
              class="sidebar-control w-full flex items-center justify-between px-3 py-2.5 outline-none transition-colors duration-150"
              aria-haspopup="true"
              :aria-expanded="showAccountDropdown"
              :aria-label="isSidebarCollapsed ? `农场账号：${displayName}` : undefined"
              @click="toggleAccountDropdown"
            >
              <div class="flex items-center gap-3 overflow-hidden">
                <div class="h-8 w-8 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 shadow-sm ring-2 ring-green-300/50 dark:bg-gray-600 dark:ring-green-700/50">
                  <img
                    v-if="canShowAccountAvatar(currentAccount)"
                    alt=""
                    :src="getAccountAvatar(currentAccount)"
                    class="h-full w-full object-cover"
                    @error="handleAccountAvatarError(currentAccount)"
                  >
                  <div v-else class="i-carbon-user text-gray-400" />
                </div>
                <div v-show="!isSidebarCollapsed" class="min-w-0 flex flex-col items-start">
                  <span class="font-body w-full truncate text-left text-sm font-medium">
                    {{ displayName }}
                  </span>
                  <div class="mt-0.5 flex items-center gap-1.5">
                    <span
                      v-if="platform"
                      class="rounded-lg px-1.5 py-0.2 text-[10px] leading-tight font-medium"
                      :class="getPlatformClass(currentAccount?.platform)"
                    >
                      {{ platform }}
                    </span>
                  </div>
                </div>
              </div>
              <div
                v-show="!isSidebarCollapsed"
                class="i-carbon-chevron-down text-gray-400 transition-transform duration-200"
                :class="{ 'rotate-180': showAccountDropdown }"
              />
            </button>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>{{ displayName }}</strong>
            <span>{{ platform || '未选择平台' }}</span>
          </div>
        </NTooltip>

        <!-- Dropdown Menu -->
        <div
          v-if="showAccountDropdown"
          class="sidebar-dropdown absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden py-1"
        >
          <div class="custom-scrollbar max-h-60 overflow-y-auto px-1">
            <template v-if="accounts.length > 0">
              <div
                v-for="acc in accounts"
                :key="acc.id || acc.uin"
                class="sidebar-account-row flex items-center rounded-xl pr-1 transition-colors"
                :class="{ 'is-selected': currentAccount?.id === acc.id }"
              >
                <button class="min-w-0 flex flex-1 items-center gap-3 px-3 py-2" @click="selectAccount(acc)">
                  <div class="h-6 w-6 flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 shadow-sm dark:bg-gray-600">
                    <img
                      v-if="canShowAccountAvatar(acc)"
                      alt=""
                      :src="getAccountAvatar(acc)"
                      class="h-full w-full object-cover"
                      @error="handleAccountAvatarError(acc)"
                    >
                    <div v-else class="i-carbon-user text-gray-400" />
                  </div>
                  <div class="min-w-0 flex flex-1 flex-col items-start">
                    <span class="w-full truncate text-left text-sm font-medium">
                      {{ acc.nick && acc.name && acc.nick !== acc.name ? `${acc.nick} (${acc.name})` : acc.name || acc.nick || acc.uin }}
                    </span>
                    <div class="flex items-center gap-1.5">
                      <span
                        v-if="getAccountLoginLabel(acc)"
                        class="rounded-lg px-1.5 py-0.2 text-[10px] leading-tight font-medium"
                        :class="getPlatformClass(acc.platform)"
                      >
                        {{ getAccountLoginLabel(acc) }}
                      </span>
                    </div>
                  </div>
                  <div v-if="currentAccount?.id === acc.id" class="i-carbon-checkmark" :style="{ color: 'var(--theme-primary)' }" />
                </button>
                <NButton quaternary circle size="tiny" title="修改备注" aria-label="修改备注" @click="openRemarkModal(acc)">
                  <div :class="editIconClass" />
                </NButton>
              </div>
            </template>
            <div v-else class="px-4 py-3 text-center text-sm text-gray-400">
              暂无账号
            </div>
          </div>
          <div class="mt-1 border-t border-gray-100/60 px-1 pt-1 dark:border-gray-700/60">
            <NButton
              class="sidebar-menu-button"

              quaternary block
              type="primary"
              @click="accountToEdit = null; showAccountModal = true; showAccountDropdown = false"
            >
              <div class="i-carbon-add" />
              <span>添加账号</span>
              <span
                v-if="isOrdinaryUser && userEntitlement.quotaKnown"
                class="account-quota-tag"
                :class="`is-${userEntitlement.quotaTone}`"
              >
                {{ userEntitlement.quotaText }}
              </span>
            </NButton>
            <NButton
              v-if="accounts.length > 1"
              class="sidebar-menu-button"
              quaternary block
              @click="showAccountBatchModal = true; showAccountDropdown = false"
            >
              <div class="i-carbon-list-checked" />
              <span>批量操作</span>
            </NButton>
            <router-link
              :to="{ name: settingsRouteName, query: { tab: 'account' } }"
              class="account-dropdown-action"
              @click="showAccountDropdown = false"
            >
              <div class="i-carbon-user-admin" aria-hidden="true" />
              <span>管理账号</span>
            </router-link>
          </div>
        </div>
      </div>

      <!-- Re-login prompt when account is stopped/disconnected -->
      <NTooltip
        v-if="currentAccount && connectionStatus.text === '未连接'"
        :disabled="!isSidebarCollapsed"
        placement="right"
        :show-arrow="false"
        :theme-overrides="sidebarTooltipTheme"
      >
        <template #trigger>
          <button
            type="button"
            class="sidebar-relogin-btn mt-2 w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors font-medium"
            :aria-label="isSidebarCollapsed ? '重新登录当前账号' : undefined"
            @click="accountToEdit = currentAccount; showAccountModal = true; showAccountDropdown = false"
          >
            <span class="i-carbon-renew shrink-0 text-base" aria-hidden="true" />
            <span v-show="!isSidebarCollapsed">重新登录</span>
          </button>
        </template>
        重新登录当前账号
      </NTooltip>
    </div>

    <!-- Navigation -->
    <nav class="sidebar-nav overflow-y-auto" aria-label="工作空间与配置导航">
      <section v-for="group in navGroups" :key="group.key" class="sidebar-nav-group" :aria-label="group.label">
        <h2 v-show="!isSidebarCollapsed" class="sidebar-group-label">
          {{ group.label }}
        </h2>
        <NTooltip
          v-for="item in group.items"
          :key="item.path"
          :disabled="!isSidebarCollapsed && !item.disabled"
          placement="right"
          :show-arrow="false"
          :theme-overrides="sidebarTooltipTheme"
        >
          <template #trigger>
            <div
              v-if="item.disabled"
              class="sidebar-nav__link sidebar-nav__link--disabled group flex items-center gap-3 rounded-lg px-3 py-2.5"
              aria-disabled="true"
              :data-nav="item.path"
              data-disabled="true"
              :aria-label="isSidebarCollapsed ? `${item.label}（${item.disabledHint}）` : undefined"
            >
              <img v-if="item.iconImg" :src="item.iconImg" alt="" width="20" height="20" class="nav-icon-img" aria-hidden="true">
              <span v-else class="nav-icon" :class="item.icon" />
              <span v-show="!isSidebarCollapsed" class="font-body whitespace-nowrap">{{ item.label }}</span>
            </div>
            <router-link
              v-else
              :to="item.path"
              class="sidebar-nav__link group flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors duration-150"
              :active-class="item.path === '/' ? '' : 'font-medium'"
              :data-nav="item.path"
              :aria-label="isSidebarCollapsed ? item.label : undefined"
              @mouseenter="prefetchNavChunk(item)"
              @focus="prefetchNavChunk(item)"
            >
              <img v-if="item.iconImg" :src="item.iconImg" alt="" width="20" height="20" class="nav-icon-img" aria-hidden="true">
              <span v-else class="nav-icon" :class="item.icon" />
              <span v-show="!isSidebarCollapsed" class="font-body whitespace-nowrap">{{ item.label }}</span>
            </router-link>
          </template>
          <template v-if="item.disabled">
            {{ isSidebarCollapsed ? `${item.label} · ${item.disabledHint}` : item.disabledHint }}
          </template>
          <template v-else>
            {{ item.label }}
          </template>
        </NTooltip>
      </section>
    </nav>

    <!-- User Info & Direct Logout -->
    <div class="sidebar-user sidebar-section">
      <div class="sidebar-user__row">
        <NTooltip
          :disabled="!isSidebarCollapsed"
          placement="right"
          :show-arrow="false"
          :theme-overrides="sidebarTooltipTheme"
        >
          <template #trigger>
            <div
              class="sidebar-user__identity"
              :tabindex="isSidebarCollapsed ? 0 : undefined"
              :aria-label="isSidebarCollapsed ? `${userStore.username || '未登录'} · ${userRoleLabel} · ${connectionStatus.text}` : undefined"
            >
              <div class="farm-avatar-ring relative h-9 w-9 shrink-0 overflow-hidden rounded-full">
                <div
                  class="admin-avatar h-full w-full flex items-center justify-center overflow-hidden rounded-full bg-gray-200 dark:bg-gray-600"
                  :class="{ 'is-admin-brand': userStore.userInfo?.role === 'admin' }"
                >
                  <img
                    v-if="userAvatar && userAvatar !== failedUserAvatar"
                    :key="userAvatar"
                    :src="userAvatar"
                    alt=""
                    class="h-full w-full object-cover"
                    :class="{ 'is-admin-brand': userStore.userInfo?.role === 'admin' }"
                    @error="handleUserAvatarError"
                  >
                  <span v-else class="i-carbon-user-avatar text-xl text-gray-500 dark:text-gray-300" aria-hidden="true" />
                </div>
                <span
                  v-if="isSidebarCollapsed"
                  class="sidebar-user__status-dot"
                  :class="[connectionStatus.color, { 'animate-pulse': connectionStatus.pulse }]"
                  aria-hidden="true"
                />
              </div>
              <div v-show="!isSidebarCollapsed" class="min-w-0 flex flex-col items-start">
                <span class="font-body w-full truncate text-left text-sm font-medium">
                  {{ userStore.username || '未登录' }}
                </span>
                <div class="mt-0.5 flex items-center gap-1.5">
                  <span class="admin-badge text-[10px] leading-tight font-medium">
                    {{ userRoleLabel }}
                  </span>
                </div>
              </div>
            </div>
          </template>
          <div class="sidebar-tooltip-content">
            <strong>{{ userStore.username || '未登录' }} · {{ userRoleLabel }}</strong>
            <template v-if="isOrdinaryUser">
              <span>有效期：{{ userEntitlement.expiryLabel }}（{{ userEntitlement.expirySubtext }}）</span>
              <span>账号额度：{{ userEntitlement.quotaText }}（{{ userEntitlement.quotaSubtext }}）</span>
            </template>
            <span>{{ connectionStatus.text }} · 运行 {{ uptime }}</span>
            <span>Web v{{ version }}<template v-if="serverVersion"> · Core v{{ serverVersion }}</template></span>
          </div>
        </NTooltip>

        <div class="sidebar-user__actions">
          <NTooltip
            v-if="isOrdinaryUser && isSidebarCollapsed"
            placement="right"
            :show-arrow="false"
            :theme-overrides="sidebarTooltipTheme"
          >
            <template #trigger>
              <NButton
                class="sidebar-user__action relative"
                quaternary
                circle
                :aria-label="userEntitlement.ariaLabel"
                title="兑换卡密"
                @click="appStore.voucherRedeemOpen = true"
              >
                <span class="i-carbon-ticket" aria-hidden="true" />
                <span
                  v-if="userEntitlement.overallTone !== 'normal'"
                  class="sidebar-user__action-dot"
                  :class="`is-${userEntitlement.overallTone}`"
                  aria-hidden="true"
                />
              </NButton>
            </template>
            <div class="sidebar-tooltip-content">
              <strong>兑换卡密</strong>
              <span>有效期：{{ userEntitlement.expiryLabel }}</span>
              <span>账号额度：{{ userEntitlement.quotaText }}</span>
            </div>
          </NTooltip>

          <NTooltip
            :disabled="!isSidebarCollapsed"
            placement="right"
            :show-arrow="false"
            :theme-overrides="sidebarTooltipTheme"
          >
            <template #trigger>
              <NButton
                class="sidebar-user__logout"
                quaternary
                circle
                aria-label="退出登录"
                title="退出登录"
                @click="handleLogout"
              >
                <span class="i-carbon-logout" aria-hidden="true" />
              </NButton>
            </template>
            退出登录
          </NTooltip>
        </div>
      </div>
      <UserEntitlementStrip
        v-if="isOrdinaryUser && !isSidebarCollapsed"
        variant="sidebar"
        @redeem="appStore.voucherRedeemOpen = true"
      />
    </div>

    <!-- Token Display (All Users) -->
    <div v-if="userStore.token" class="sidebar-token relative border-t border-gray-200/40 px-3 py-2 dark:border-gray-700/40">
      <NTooltip
        :disabled="!isSidebarCollapsed || showTokenDropdown"
        placement="right"
        :show-arrow="false"
        :theme-overrides="sidebarTooltipTheme"
      >
        <template #trigger>
          <button
            type="button"
            class="sidebar-token__trigger w-full flex items-center justify-between rounded-xl px-3 py-2 transition-colors hover:bg-gray-100/50 dark:hover:bg-gray-700/50"
            aria-haspopup="true"
            :aria-expanded="showTokenDropdown"
            :aria-label="isSidebarCollapsed ? '我的 Token' : undefined"
            @click="toggleTokenDropdown"
          >
            <div class="flex items-center gap-2">
              <div class="i-carbon-password text-base" :style="{ color: 'var(--theme-primary)' }" />
              <span v-show="!isSidebarCollapsed" class="text-xs text-gray-500 font-medium dark:text-gray-400">我的 Token</span>
            </div>
            <div
              v-show="!isSidebarCollapsed"
              class="i-carbon-chevron-down text-gray-400 transition-transform duration-200"
              :class="{ 'rotate-180': showTokenDropdown }"
            />
          </button>
        </template>
        我的 Token · 点击查看
      </NTooltip>
      <div
        v-show="showTokenDropdown"
        class="sidebar-token__details px-1 pt-2"
      >
        <div class="token-field" :class="{ 'is-revealed': tokenVisible }">
          <code class="token-field__value">
            {{ tokenVisible ? userStore.token : '••••••••••••••••' }}
          </code>
          <button
            type="button"
            class="token-field__action"
            :title="tokenVisible ? '隐藏 Token' : '显示 Token'"
            :aria-label="tokenVisible ? '隐藏 Token' : '显示 Token'"
            @click="tokenVisible = !tokenVisible"
          >
            <span :class="tokenVisible ? 'i-carbon-view-off' : 'i-carbon-view'" />
          </button>
          <button
            type="button"
            class="token-field__action"
            :class="{ 'is-done': tokenCopied }"
            :title="tokenCopied ? '已复制' : '复制 Token'"
            :aria-label="tokenCopied ? '已复制' : '复制 Token'"
            @click="copyToken"
          >
            <span :class="tokenCopied ? 'i-carbon-checkmark' : 'i-carbon-copy'" />
          </button>
        </div>
      </div>
    </div>

    <!-- Footer Status (expanded only; collapsed rail integrates status & version into the user avatar tooltip) -->
    <div v-if="!isSidebarCollapsed" class="sidebar-footer relative p-4">
      <div class="mb-2 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <div class="flex items-center gap-1.5">
          <div
            class="h-2 w-2 rounded-full"
            :class="[connectionStatus.color, { 'animate-pulse': connectionStatus.pulse }]"
          />
          <span>{{ connectionStatus.text }}</span>
        </div>
        <span>{{ uptime }}</span>
      </div>
      <div class="mt-1 flex items-center justify-between gap-2 text-[11px] text-gray-400 font-mono opacity-65">
        <span class="whitespace-nowrap">Web {{ version }}</span>
        <span v-if="serverVersion" class="whitespace-nowrap">Core {{ serverVersion }}</span>
      </div>
    </div>
  </aside>

  <!-- Overlay for closing open flyouts -->
  <div
    v-if="showAccountDropdown || showTokenDropdown"
    class="fixed inset-0 z-40 bg-transparent"
    @click="closeFlyouts"
  />

  <AccountBatchModal v-model="showAccountBatchModal" />

  <AccountModal
    :show="showAccountModal"
    :edit-data="accountToEdit"
    @close="showAccountModal = false; accountToEdit = null"
    @saved="handleAccountSaved"
  />

  <RemarkModal
    :show="showRemarkModal"
    :account="accountToEdit"
    @close="showRemarkModal = false"
    @saved="handleAccountSaved"
  />
</template>

<style scoped>
.sidebar-brand-toggle,
.sidebar-square {
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  border-radius: 9px;
}
.sidebar-brand-toggle {
  display: grid;
  place-items: center;
  position: relative;
  border: 0;
  background: transparent;
  color: var(--ui-text);
  cursor: pointer;
}
.sidebar-brand-toggle__expand {
  position: absolute;
  font-size: 22px;
  opacity: 0;
}
.sidebar-brand-toggle:hover,
.sidebar-brand-toggle:focus-visible {
  background: var(--ui-surface-soft);
}
.sidebar-brand-toggle:hover .sidebar-brand-toggle__logo,
.sidebar-brand-toggle:focus-visible .sidebar-brand-toggle__logo {
  opacity: 0;
}
.sidebar-brand-toggle:hover .sidebar-brand-toggle__expand,
.sidebar-brand-toggle:focus-visible .sidebar-brand-toggle__expand {
  opacity: 1;
}
.sidebar-brand-toggle:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
.app-sidebar {
  color: var(--ui-ink);
  border-right: 1px solid var(--glass-border);
  background: var(--ui-modal-bg, var(--glass-elevated));
  backdrop-filter: var(--ui-modal-filter, blur(26px) saturate(160%));
  -webkit-backdrop-filter: var(--ui-modal-filter, blur(26px) saturate(160%));
  box-shadow: var(--ui-shadow-md);
  transition:
    transform 0.2s ease,
    width 0.22s cubic-bezier(0.4, 0, 0.2, 1),
    background-color 0.18s ease;
}

.sidebar-brand,
.sidebar-section,
.sidebar-token,
.sidebar-footer {
  flex-shrink: 0;
}

.sidebar-brand {
  min-height: 54px;
  gap: 6px;
  padding-inline: 14px;
  border: 0;
}

.brand-mark {
  flex: none;
}

.sidebar-brand__identity {
  min-height: 44px;
  gap: 8px;
  color: inherit;
  text-decoration: none;
  border-radius: 8px;
  touch-action: manipulation;
  transition: color 0.15s ease;
}

.sidebar-brand__identity > span {
  font-size: 13px;
}

.sidebar-brand__identity:hover {
  color: var(--ui-primary);
}

.sidebar-brand__identity:focus-visible,
.sidebar-control:focus-visible,
.sidebar-token__trigger:focus-visible,
.sidebar-nav__link:focus-visible,
.sidebar-user__identity:focus-visible,
.sidebar-relogin-btn:focus-visible,
.token-field__action:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ui-primary) 55%, transparent);
  outline-offset: 2px;
}

.sidebar-collapse,
.sidebar-user__action,
.sidebar-user__logout {
  flex: none;
}

.sidebar-user__logout {
  color: var(--ui-muted);
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.sidebar-user__logout:hover {
  color: var(--ui-danger);
  background: var(--ui-danger-soft);
}

.sidebar-section {
  border: 0;
  padding: 0 14px 6px;
}

.sidebar-control {
  border: 0;
  border-radius: 10px;
  color: var(--ui-ink);
  background: transparent;
  min-height: 48px;
  transition: background-color 0.15s ease;
}

.sidebar-control:hover {
  background: var(--ui-surface-solid);
}

.sidebar-dropdown {
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  color: var(--ui-ink);
  background: var(--ui-modal-bg, var(--glass-elevated));
  backdrop-filter: var(--ui-modal-filter, blur(26px) saturate(160%));
  -webkit-backdrop-filter: var(--ui-modal-filter, blur(26px) saturate(160%));
  box-shadow: var(--ui-shadow-lg);
}

.sidebar-dropdown span.rounded-lg,
.sidebar-control span.rounded-lg {
  white-space: nowrap;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sidebar-dropdown .min-w-0 > .flex {
  flex-wrap: nowrap;
  min-width: 0;
}

.sidebar-nav {
  min-height: 0;
  flex: 1 1 auto;
  padding: 0 12px 10px;
}

.sidebar-group-label {
  margin: 0;
  padding: 6px 12px 4px;
  color: var(--ui-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
}

.sidebar-nav-group + .sidebar-nav-group {
  margin-top: 8px;
}

.sidebar-account-row {
  border: 1px solid transparent;
}

.sidebar-account-row:hover:not(.is-selected) {
  background: var(--ui-surface-soft);
}

.sidebar-account-row.is-selected {
  border-color: var(--ui-selected-border);
  background: var(--ui-selected-bg);
}

.sidebar-nav__link {
  min-height: 34px;
  padding: 6px 12px;
  font-size: 13px;
  margin-bottom: 2px;
  color: var(--ui-muted);
  border: 1px solid transparent;
}

.sidebar-nav__link--disabled {
  color: var(--ui-muted);
  opacity: 0.46;
  cursor: not-allowed;
  user-select: none;
}

.sidebar-nav__link--disabled .nav-icon-img,
.sidebar-nav__link--disabled .nav-icon {
  filter: grayscale(1);
  opacity: 0.72;
}

nav a:hover:not(.router-link-active):not(.router-link-exact-active) {
  color: var(--ui-ink);
  background: var(--ui-surface-soft);
}

.nav-icon {
  width: 20px;
  height: 20px;
  flex: none;
  color: var(--ui-muted);
}

.nav-icon-img {
  width: 20px;
  height: 20px;
  flex: none;
  object-fit: contain;
  border-radius: 5px;
}

.router-link-active,
.router-link-exact-active {
  border-color: var(--ui-selected-border) !important;
  background: var(--ui-selected-bg) !important;
  color: var(--ui-selected-ink) !important;
  font-weight: var(--fw-650);
  box-shadow: var(--ui-selected-shadow) !important;
  border-radius: 10px;
  opacity: 1 !important;
}

.router-link-active .nav-icon,
.router-link-exact-active .nav-icon {
  color: var(--ui-selected-ink);
}

.sidebar-user {
  padding: 10px 14px;
  border-top: 1px solid var(--ui-border);
}

.sidebar-user__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 48px;
  padding: 4px 2px 4px 6px;
}

.sidebar-user__identity {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  border-radius: 10px;
}

.sidebar-user__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.sidebar-user__action-dot {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #d97706;
  box-shadow: 0 0 0 2px var(--ui-bg-soft);
}

.sidebar-user__action-dot.is-danger {
  background: #dc2626;
}

.account-quota-tag {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}

.account-quota-tag.is-warning {
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
}

:global(.dark) .account-quota-tag.is-warning {
  color: #fbbf24;
}

.sidebar-user__status-dot {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 9px;
  height: 9px;
  border: 2px solid var(--ui-bg-soft);
  border-radius: 999px;
}

.sidebar-user .farm-avatar-ring {
  padding: 0;
  box-shadow: none;
  overflow: visible;
}

.admin-avatar {
  background: var(--ui-surface-soft);
}

.admin-avatar.is-admin-brand {
  background: #52c07b;
}

.admin-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.admin-avatar img.is-admin-brand {
  transform: scale(1.38);
}

.admin-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border: 1px solid var(--ui-violet-border);
  border-radius: 999px;
  color: var(--ui-violet-ink);
  background: var(--ui-violet-soft);
}

.sidebar-token {
  border: 0;
  padding: 0 12px 4px;
}

.token-field {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 36px;
  padding: 3px 3px 3px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-control);
  background: var(--ui-surface-solid);
}

.token-field__value {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--ui-muted);
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 11px;
  letter-spacing: 0.04em;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.token-field.is-revealed .token-field__value {
  color: var(--ui-ink);
  letter-spacing: 0;
  white-space: normal;
  word-break: break-all;
}

.token-field__action {
  width: 28px;
  height: 28px;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  border-radius: 7px;
  color: var(--ui-muted);
  font-size: 14px;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.token-field__action:hover {
  color: var(--ui-primary);
  background: var(--ui-primary-soft);
}

.token-field__action.is-done {
  color: var(--ui-primary);
}

.sidebar-footer {
  padding: 10px 20px 16px;
  background: transparent;
  border-top: 0;
}

.sidebar-tooltip-content {
  min-width: 144px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-block: 1px;
  line-height: 1.4;
}

.sidebar-tooltip-content strong {
  font-size: 12px;
  font-weight: var(--fw-600);
}

.sidebar-tooltip-content span {
  font-size: 11px;
  opacity: 0.82;
}

.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.3);
  border-radius: 2px;
}
.custom-scrollbar:hover::-webkit-scrollbar-thumb {
  background-color: rgba(156, 163, 175, 0.5);
}

.sidebar-relogin-btn {
  color: #b45309;
  background: rgba(251, 191, 36, 0.12);
  border: 1px solid rgba(251, 191, 36, 0.3);
}

.sidebar-relogin-btn:hover {
  background: rgba(251, 191, 36, 0.22);
}

.dark .sidebar-relogin-btn {
  color: #fbbf24;
  background: rgba(251, 191, 36, 0.1);
  border-color: rgba(251, 191, 36, 0.25);
}

.sidebar-menu-button {
  width: 100%;
  min-height: 34px;
  padding: 8px 12px;
  border-radius: 10px;
}

.sidebar-menu-button :deep(.n-button__content) {
  width: 100%;
  justify-content: flex-start;
  gap: 8px;
}

.account-dropdown-action {
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  color: var(--theme-primary);
  font-size: 14px;
  text-align: left;
  transition: background-color 0.15s ease;
}

.account-dropdown-action:hover {
  background: rgba(107, 114, 128, 0.08);
}

@media (max-height: 800px) {
  .sidebar-brand {
    min-height: 58px;
  }
  .sidebar-footer {
    padding-bottom: 10px;
  }
}

@media (max-width: 1023px) {
  .sidebar-nav__link {
    min-height: 44px;
  }
  .sidebar-nav-group + .sidebar-nav-group {
    margin-top: 8px;
  }
}

@media (min-width: 1024px) {
  .app-sidebar {
    position: relative;
    isolation: isolate;
    height: calc(100dvh - 32px);
    max-height: calc(100dvh - 32px);
    align-self: stretch;
    margin-block: 16px;
    border: 1px solid var(--glass-border);
    border-radius: var(--ui-radius-card);
    width: 236px;
    background: transparent;
    box-shadow:
      inset 0 1px 0.5px rgba(255, 255, 255, 0.78),
      inset 1px 0 0 rgba(255, 255, 255, 0.32),
      inset 0 -1px 0.5px rgba(0, 0, 0, 0.05),
      var(--ui-shadow-sm);
  }
  .app-sidebar::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    pointer-events: none;
    background:
      linear-gradient(
        180deg,
        rgba(255, 255, 255, 0.24) 0%,
        rgba(255, 255, 255, 0.02) 45%,
        rgba(255, 255, 255, 0.08) 100%
      ),
      var(--chrome-bg);
    backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
    -webkit-backdrop-filter: var(--lg-element-filter, var(--glass-chrome-filter, var(--glass-filter)));
  }

  /* Collapsed desktop precision tool rail */
  .app-sidebar.is-collapsed {
    width: 68px;
  }

  .app-sidebar.is-collapsed .sidebar-brand {
    height: auto;
    min-height: 0;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 14px 0 10px;
    position: relative;
  }

  .app-sidebar.is-collapsed .sidebar-brand::after {
    content: '';
    width: 24px;
    height: 1px;
    margin-top: 2px;
    background: var(--ui-border);
  }

  .app-sidebar.is-collapsed .sidebar-brand__identity {
    min-height: 36px;
    width: 36px;
    justify-content: center;
  }

  .app-sidebar.is-collapsed .sidebar-section {
    padding: 6px 12px 8px;
  }

  .app-sidebar.is-collapsed .sidebar-control {
    width: 44px;
    height: 44px;
    min-height: 44px;
    margin-inline: auto;
    justify-content: center;
    padding: 0;
    border-radius: 12px;
  }

  .app-sidebar.is-collapsed .sidebar-control > div {
    justify-content: center;
    gap: 0;
  }

  .app-sidebar.is-collapsed .sidebar-relogin-btn {
    width: 40px;
    height: 36px;
    margin: 8px auto 0;
    padding: 0;
    justify-content: center;
    border-radius: 10px;
  }

  .app-sidebar.is-collapsed .sidebar-dropdown {
    width: 280px;
    right: auto;
    left: calc(100% + 10px);
    top: 0;
    margin-top: 0;
  }

  .app-sidebar.is-collapsed .sidebar-nav {
    padding: 6px 12px 12px;
    scrollbar-width: none;
  }

  .app-sidebar.is-collapsed .sidebar-nav::-webkit-scrollbar {
    width: 0;
  }

  .app-sidebar.is-collapsed .sidebar-nav-group + .sidebar-nav-group {
    position: relative;
    margin-top: 14px;
    padding-top: 14px;
  }

  .app-sidebar.is-collapsed .sidebar-nav-group + .sidebar-nav-group::before {
    content: '';
    position: absolute;
    top: 0;
    left: 50%;
    width: 24px;
    height: 1px;
    transform: translateX(-50%);
    background: var(--ui-border);
  }

  .app-sidebar.is-collapsed .sidebar-nav__link {
    width: 40px;
    height: 40px;
    min-height: 40px;
    margin: 0 auto 4px;
    justify-content: center;
    gap: 0;
    padding: 0;
    border-radius: 10px;
  }

  .app-sidebar.is-collapsed .nav-icon {
    width: 20px;
    height: 20px;
  }

  .app-sidebar.is-collapsed .sidebar-user {
    padding: 10px 0 8px;
    border-top: 1px solid var(--ui-border);
  }

  .app-sidebar.is-collapsed .sidebar-user__row {
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 0;
    padding: 0;
  }

  .app-sidebar.is-collapsed .sidebar-user__identity {
    flex: none;
    justify-content: center;
    padding: 2px;
  }

  .app-sidebar.is-collapsed .sidebar-user__actions {
    flex-direction: column;
    gap: 4px;
  }

  .app-sidebar.is-collapsed .sidebar-token {
    padding: 0 0 12px;
  }

  .app-sidebar.is-collapsed .sidebar-token__trigger {
    width: 36px;
    height: 36px;
    min-height: 36px;
    margin-inline: auto;
    justify-content: center;
    padding: 0;
    border-radius: 10px;
  }

  .app-sidebar.is-collapsed .sidebar-token__details {
    position: absolute;
    z-index: 50;
    width: 280px;
    left: calc(100% + 10px);
    bottom: 8px;
    padding: 12px;
    border: 1px solid var(--glass-border);
    border-radius: 14px;
    color: var(--ui-ink);
    background: rgba(var(--glass-rgb, 255, 253, 249), var(--glass-popover-alpha, 0.95));
    backdrop-filter: blur(26px) saturate(160%);
    -webkit-backdrop-filter: blur(26px) saturate(160%);
    box-shadow: var(--ui-shadow-lg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .app-sidebar {
    transition: none;
  }
}
</style>
