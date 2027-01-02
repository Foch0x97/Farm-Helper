import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { getApiErrorMessage } from '@/api'
import { vLiquidGlass } from '@/directives/liquid-glass'
import { vLiquidPill } from '@/directives/liquid-pill'
import { useToastStore } from '@/stores/toast'
import App from './App.vue'
import router from './router'
import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'
import './style.css'
import './styles/commerce-shop.css'

async function initApp() {
  if (__DEMO_MODE__) {
    const { bootstrapDemoMode } = await import('@/demo/bootstrap')
    bootstrapDemoMode()
  }

  const app = createApp(App)
  const pinia = createPinia()

  app.use(pinia)
  app.use(router)
  app.directive('liquid-pill', vLiquidPill)
  app.directive('liquid-glass', vLiquidGlass)

  // Global Error Handling
  const toast = useToastStore()

  app.config.errorHandler = (err: any, _instance, info) => {
    console.error('全局 Vue 错误:', err, info)
    const message = getApiErrorMessage(err, String(err))
    if (message.includes('ResizeObserver loop'))
      return
    toast.error(`应用错误: ${message}`)
  }

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    if (reason && typeof reason === 'object' && 'isAxiosError' in reason)
      return

    console.error('Unhandled Rejection:', reason)
    const message = getApiErrorMessage(reason, String(reason))
    toast.error(`异步错误: ${message}`)
  })

  window.onerror = (message, _source, _lineno, _colno, error) => {
    console.error('Global Error:', message, error)
    const text = String(message)
    if (text.includes('Script error') || text.includes('ResizeObserver loop'))
      return
    toast.error(`系统错误: ${getApiErrorMessage(error || message, text)}`)
  }

  app.mount('#app')
}

void initApp()

if (!__DEMO_MODE__ && import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  // 不阻塞首屏，也不触发自动刷新。原有新版提示继续负责页面更新。
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {})
}
