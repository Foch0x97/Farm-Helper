import { useStorage } from '@vueuse/core'
import axios from 'axios'
import NProgress from 'nprogress'
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import { useAppUpdateStore } from '@/stores/app-update'
import { allMenuRoutes, legacyFeatureRedirects, legacyManagementRoutes } from './menu'
import { legacyConfigurationRoute } from './settings-tabs'
import 'nprogress/nprogress.css'

NProgress.configure({ showSpinner: false })

type TokenCheckResult = 'valid' | 'unauthorized' | 'unavailable'

const adminToken = useStorage('admin_token', '')
let validatedToken = ''
let validatedAdminToken = ''
let validatingPromise: Promise<TokenCheckResult> | null = null

async function ensureTokenValid(): Promise<TokenCheckResult> {
  const token = String(adminToken.value || '').trim()
  if (!token)
    return 'unauthorized'

  if (validatedToken && validatedToken === token)
    return 'valid'

  if (validatingPromise)
    return validatingPromise

  validatingPromise = axios.get('/api/auth/validate', {
    headers: { 'x-admin-token': token },
    timeout: 6000,
  }).then((res): TokenCheckResult => {
    const ok = !!(res.data && res.data.ok)
    if (ok) {
      validatedToken = token
      useAppUpdateStore().notifyBackendReachable()
      return 'valid'
    }
    return 'unauthorized'
  }).catch((err: any): TokenCheckResult => {
    const status = Number(err?.response?.status || 0)
    if (status === 401 || status === 403)
      return 'unauthorized'
    useAppUpdateStore().notifyBackendUnavailable()
    return 'unavailable'
  }).finally(() => {
    validatingPromise = null
  })

  return validatingPromise
}

const router = createRouter({
  history: __DEMO_MODE__ ? createWebHashHistory(import.meta.env.BASE_URL) : createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('@/layouts/DefaultLayout.vue'),
      children: [...allMenuRoutes.map(route => (
        route.meta?.disabled
          ? {
              path: route.path,
              name: route.name,
              meta: route.meta,
              redirect: { name: 'restaurant-illustrated' },
            }
          : {
              path: route.path,
              name: route.name,
              component: route.component,
              meta: route.meta,
            }
      )), ...legacyManagementRoutes.map(route => ({
        path: route.path,
        name: route.name,
        redirect: (to: any) => ({ name: route.target, query: { ...to.query, tab: route.tab }, hash: to.hash }),
      })), ...legacyFeatureRedirects.map(route => ({
        path: route.path,
        name: route.name,
        redirect: (to: any) => ({ name: route.target, query: { ...to.query, tab: route.tab }, hash: to.hash }),
      }))],
    },
    {
      path: '/ranch/strategy',
      redirect: to => ({ name: 'ranch-Configuration', query: { ...to.query, tab: 'strategy' }, hash: to.hash }),
    },
    {
      path: '/mystery-shop',
      name: 'mystery-shop',
      redirect: to => ({ name: 'game-mall', query: { ...to.query, tab: 'mystery' }, hash: to.hash }),
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/Login.vue'),
    },
    {
      path: '/:adminEntry([a-zA-Z0-9_-]{3,48})',
      name: 'admin-entry-login',
      component: () => import('@/views/Login.vue'),
    },
  ],
})

router.beforeEach(async (to, from) => {
  if (__DEMO_MODE__ && !adminToken.value) {
    adminToken.value = localStorage.getItem('admin_token') || 'demo-admin-token'
  }
  const currentToken = String(adminToken.value || '').trim()
  const isQueryOnlySwitch = Boolean(
    from.name
    && to.name === from.name
    && to.path === from.path
    && currentToken
    && validatedToken === currentToken,
  )
  if (!isQueryOnlySwitch)
    NProgress.start()

  const notice = to.query.renewalNotice
  const renewalQuery = typeof notice === 'string' && /^[a-f0-9-]{36}$/.test(notice) ? { renewalNotice: notice } : {}

  const configurationRoute = legacyConfigurationRoute(to.name, to.query.tab)
  if (configurationRoute)
    return { name: configurationRoute, query: to.query, hash: to.hash, replace: true }

  if (to.name === 'login' || to.name === 'admin-entry-login') {
    if (adminToken.value) {
      const result = await ensureTokenValid()
      if (result === 'valid')
        return { name: 'dashboard', query: renewalQuery }
      if (result === 'unauthorized') {
        adminToken.value = ''
        validatedToken = ''
        validatedAdminToken = ''
      }
    }
    else {
      validatedToken = ''
      validatedAdminToken = ''
    }

    if (to.name === 'admin-entry-login') {
      const slug = String(to.params.adminEntry || '').trim()
      try {
        const res = await axios.get('/api/login-entry/check', {
          params: { entry: slug },
          timeout: 6000,
        })
        if (res.data?.ok && res.data?.data?.isAdminEntry === true)
          return true
      }
      catch {
        // Fall through to standard login redirect without leaking entry existence.
      }
      return { name: 'login', query: renewalQuery, replace: true }
    }
    return true
  }

  if (!adminToken.value) {
    validatedToken = ''
    validatedAdminToken = ''
    return { name: 'login', query: renewalQuery }
  }

  const result = await ensureTokenValid()
  if (result === 'unauthorized') {
    adminToken.value = ''
    validatedToken = ''
    validatedAdminToken = ''
    return { name: 'login', query: renewalQuery }
  }

  if (to.meta.adminOnly) {
    if (isQueryOnlySwitch && validatedAdminToken === currentToken)
      return true
    try {
      const response = await axios.get('/api/user/me', { headers: { 'x-admin-token': adminToken.value } })
      if (!response.data.ok || response.data.data?.role !== 'admin') {
        validatedAdminToken = ''
        return { name: 'dashboard' }
      }
      validatedAdminToken = currentToken
    }
    catch {
      validatedAdminToken = ''
      return { name: 'dashboard' }
    }
  }
  return true
})

const routeChunkRetryKey = 'route-chunk-retried'
const asyncChunkRetryKey = 'async-chunk-retried'
const routeChunkLoadError = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i

function reloadForStaleChunk(error: unknown, retryKey: string, targetPath?: string): boolean {
  if (typeof window === 'undefined' || !navigator.onLine)
    return false
  const message = String((error as any)?.message || error || '')
  if (!routeChunkLoadError.test(message))
    return false
  try {
    if (window.sessionStorage.getItem(retryKey))
      return false
    window.sessionStorage.setItem(retryKey, '1')
  }
  catch {
    return false
  }
  const href = targetPath ? router.resolve(targetPath).href : ''
  const { pathname, search, hash } = window.location
  if (!href || href === `${pathname}${search}${hash}`)
    window.location.reload()
  else
    window.location.replace(href)
  return true
}

router.afterEach((_to, _from, failure) => {
  if (NProgress.isStarted())
    NProgress.done()
  if (!failure && typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(routeChunkRetryKey)
    }
    catch {
      // 禁用会话存储时忽略
    }
  }
})

router.onError((error, to) => {
  if (NProgress.isStarted())
    NProgress.done()
  console.error(error)
  reloadForStaleChunk(error, routeChunkRetryKey, to?.fullPath)
})

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event: any) => {
    if (reloadForStaleChunk(event?.payload, asyncChunkRetryKey))
      event.preventDefault()
  })
}

export default router
