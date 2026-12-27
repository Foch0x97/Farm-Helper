<script setup lang="ts">
import { NConfigProvider } from 'naive-ui/es/config-provider'
import { NDialogProvider } from 'naive-ui/es/dialog'
import { NGlobalStyle } from 'naive-ui/es/global-style'
import { dateZhCN, zhCN } from 'naive-ui/es/locales'
import { NMessageProvider } from 'naive-ui/es/message'
import { NNotificationProvider } from 'naive-ui/es/notification'
import { darkTheme } from 'naive-ui/es/themes'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterView } from 'vue-router'
import CursorGlowBackdrop from '@/components/CursorGlowBackdrop.vue'
import LiquidGlassFilters from '@/components/LiquidGlassFilters.vue'
import PanelStatusBanner from '@/components/PanelStatusBanner.vue'
import ToastContainer from '@/components/ToastContainer.vue'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useAppUpdateStore } from '@/stores/app-update'
import { useSettingStore } from '@/stores/setting'
import { useStatusStore } from '@/stores/status'
import { useUserStore } from '@/stores/user'
import { createNaiveThemeOverrides } from '@/ui/naive-theme'

const { isDark, themeAccent, surfaceTheme } = storeToRefs(useAppStore())
const appUpdateStore = useAppUpdateStore()
const statusStore = useStatusStore()
const userStore = useUserStore()
const sessionRevision = ref(0)
watch(() => userStore.token, () => {
  useAccountStore().resetPrivateState()
  statusStore.resetPrivateState()
  useSettingStore().resetPrivateState()
  sessionRevision.value++
}, { flush: 'sync' })
const { realtimeReconnecting, realtimeReconnectCount, serverWebBuildId } = storeToRefs(statusStore)
const themeOverrides = computed(() => createNaiveThemeOverrides(isDark.value, themeAccent.value, surfaceTheme.value))

watch([realtimeReconnecting, realtimeReconnectCount], ([reconnecting, count]) => {
  appUpdateStore.syncSocketState(reconnecting, count)
}, { immediate: true })

watch(serverWebBuildId, (buildId) => {
  if (buildId)
    appUpdateStore.observeBuildId(buildId)
}, { immediate: true })

onMounted(() => {
  appUpdateStore.startMonitoring()
})

onBeforeUnmount(() => {
  appUpdateStore.stopMonitoring()
})
</script>

<template>
  <NConfigProvider
    :theme="isDark ? darkTheme : null"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <NGlobalStyle />
    <LiquidGlassFilters />
    <CursorGlowBackdrop />
    <NMessageProvider placement="top-right" :max="4" keep-alive-on-hover>
      <NDialogProvider>
        <NNotificationProvider placement="top-right" :max="4">
          <div class="app-shell h-screen w-screen overflow-hidden">
            <RouterView :key="sessionRevision" />
            <PanelStatusBanner />
            <ToastContainer />
          </div>
        </NNotificationProvider>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>
