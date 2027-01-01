import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export type RestaurantPageKey = 'overview' | 'recipes' | 'staff' | 'build' | 'study' | 'events' | 'mall' | 'items' | 'tasks'

interface RestaurantStaticCatalog {
  dishes: Map<number, { icon: string, name: string, type: string, cuisineName: string, level: number, sell: number, exp: number, cookSec: number, candidates: number[] }>
  ingredients: Map<number, { icon: string, name: string, typeName: string }>
  furniture: Map<number, { icon: string, name: string, type: string, score: number, w?: number, h?: number }>
  skins: Map<number, { id: number, name: string, furnitureId: number, type: string, score: number, icon: string }>
  cuisines: Map<number, { banner: string, name: string, desc: string, recommendNames: string[] }>
  currencies: Map<number, { icon: string, name: string }>
  props: Map<number, { icon: string, name: string, desc: string }>
}

const staticCatalog = shallowRef<RestaurantStaticCatalog | null>(null)
let staticCatalogPromise: Promise<RestaurantStaticCatalog | null> | null = null

export async function ensureRestaurantStaticCatalog(): Promise<RestaurantStaticCatalog | null> {
  if (staticCatalog.value)
    return staticCatalog.value
  if (staticCatalogPromise)
    return staticCatalogPromise
  staticCatalogPromise = (async () => {
    try {
      const res = await fetch('/restaurant/restaurant.json')
      if (!res.ok)
        return null
      const json = await res.json()
      const dishes = new Map<number, any>()
      for (const row of json.dishes || [])
        dishes.set(Number(row.id), row)
      const ingredients = new Map<number, any>()
      for (const row of json.ingredients || [])
        ingredients.set(Number(row.id), row)
      const furniture = new Map<number, any>()
      for (const row of json.furniture || [])
        furniture.set(Number(row.id), row)
      const skins = new Map<number, any>()
      for (const row of json.skins || [])
        skins.set(Number(row.id), row)
      const cuisines = new Map<number, any>()
      for (const row of json.cuisines || [])
        cuisines.set(Number(row.id), row)
      const currencies = new Map<number, any>()
      for (const row of json.currencies || [])
        currencies.set(Number(row.id), row)
      const props = new Map<number, any>()
      for (const row of [...(json.takeout || []), ...(json.props || [])])
        props.set(Number(row.id), row)
      staticCatalog.value = { dishes, ingredients, furniture, skins, cuisines, currencies, props }
      return staticCatalog.value
    }
    catch {
      return null
    }
    finally {
      staticCatalogPromise = null
    }
  })()
  return staticCatalogPromise
}

export function normalizeAssetUrl(path?: string | null): string {
  if (!path)
    return ''
  return path.startsWith('/') || path.startsWith('http') ? path : `/${path}`
}

export const useRestaurantStore = defineStore('restaurant', () => {
  const accountId = ref('')
  const pages = reactive<Partial<Record<RestaurantPageKey, any>>>({})
  const pageFetchedAt = reactive<Partial<Record<RestaurantPageKey, number>>>({})
  const loadingPages = reactive<Partial<Record<RestaurantPageKey, boolean>>>({})
  const errors = reactive<Partial<Record<RestaurantPageKey, string>>>({})
  const errorCodes = reactive<Partial<Record<RestaurantPageKey, string>>>({})
  const busy = ref(false)
  const requestSeq: Partial<Record<RestaurantPageKey, number>> = {}
  const inFlight = new Map<string, Promise<any>>()
  const DEFAULT_PAGE_FRESH_MS = 30_000

  const catalog = computed(() => staticCatalog.value)

  function clear() {
    inFlight.clear()
    for (const key of Object.keys(pages) as RestaurantPageKey[])
      delete pages[key]
    for (const key of Object.keys(pageFetchedAt) as RestaurantPageKey[])
      delete pageFetchedAt[key]
    for (const key of Object.keys(loadingPages) as RestaurantPageKey[])
      delete loadingPages[key]
    for (const key of Object.keys(errors) as RestaurantPageKey[])
      delete errors[key]
    for (const key of Object.keys(errorCodes) as RestaurantPageKey[])
      delete errorCodes[key]
  }

  function syncAccount(nextId: string) {
    const normalized = String(nextId || '').trim()
    if (normalized !== accountId.value) {
      accountId.value = normalized
      clear()
    }
  }

  async function loadPage(
    targetAccountId: string,
    page: RestaurantPageKey,
    options?: { silent?: boolean, force?: boolean, maxAgeMs?: number },
  ) {
    const id = String(targetAccountId || '').trim()
    syncAccount(id)
    void ensureRestaurantStaticCatalog()
    if (!id) {
      errors[page] = ''
      errorCodes[page] = ''
      return null
    }
    const force = options?.force === true
    const maxAgeMs = options?.maxAgeMs ?? DEFAULT_PAGE_FRESH_MS
    const hasCached = pages[page] !== undefined
    const age = Date.now() - (pageFetchedAt[page] || 0)
    if (!force && hasCached && age < maxAgeMs) {
      return pages[page]
    }
    const flightKey = `${id}:${page}`
    if (!force && inFlight.has(flightKey)) {
      return inFlight.get(flightKey)!
    }

    const seq = (requestSeq[page] || 0) + 1
    requestSeq[page] = seq
    if (!options?.silent && (!hasCached || force))
      loadingPages[page] = true
    errors[page] = ''
    errorCodes[page] = ''
    let reqPromise: Promise<any> | undefined
    reqPromise = (async () => {
      try {
        const { data } = await api.get('/api/restaurant/page', {
          params: force ? { page, force: '1' } : { page },
          headers: { 'x-account-id': id },
          timeout: 65000,
          skipErrorToast: true,
        } as any)
        if (accountId.value !== id || requestSeq[page] !== seq)
          return null
        if (!data?.ok) {
          const msg = getApiErrorMessage(data, '餐厅数据读取失败')
          errors[page] = msg
          errorCodes[page] = String(data?.code || '')
          return null
        }
        pages[page] = data.data
        pageFetchedAt[page] = Date.now()
        return data.data
      }
      catch (cause: any) {
        if (accountId.value !== id || requestSeq[page] !== seq)
          return null
        errors[page] = getApiErrorMessage(cause, '餐厅数据读取失败')
        errorCodes[page] = String(cause?.response?.data?.code || cause?.code || '')
        return null
      }
      finally {
        if (accountId.value === id && requestSeq[page] === seq)
          loadingPages[page] = false
        if (inFlight.get(flightKey) === reqPromise)
          inFlight.delete(flightKey)
      }
    })()
    inFlight.set(flightKey, reqPromise)
    return reqPromise!
  }

  async function runAction(
    targetAccountId: string,
    action: string,
    input: Record<string, any> = {},
    refreshPages: RestaurantPageKey[] = [],
  ): Promise<{ ok: boolean, data?: any, error?: string }> {
    const id = String(targetAccountId || '').trim()
    if (!id)
      return { ok: false, error: '请先选择账号' }
    busy.value = true
    try {
      const { data } = await api.post('/api/restaurant/action', { action, input }, {
        headers: { 'x-account-id': id },
        timeout: 65000,
        skipErrorToast: true,
      } as any)
      if (!data?.ok) {
        return { ok: false, error: getApiErrorMessage(data, '操作失败') }
      }
      if (refreshPages.length) {
        for (const p of refreshPages)
          delete pageFetchedAt[p]
        await Promise.all(refreshPages.map(p => loadPage(id, p, { silent: true, force: true })))
      }
      return { ok: true, data: data.data }
    }
    catch (cause: any) {
      return { ok: false, error: getApiErrorMessage(cause, '操作失败') }
    }
    finally {
      busy.value = false
    }
  }

  async function claimEvents(
    targetAccountId: string,
    refreshPages: RestaurantPageKey[] = ['events', 'overview'],
  ): Promise<{ ok: boolean, claimed: number, rewards: any[], error?: string }> {
    const id = String(targetAccountId || '').trim()
    if (!id)
      return { ok: false, claimed: 0, rewards: [], error: '请先选择账号' }
    busy.value = true
    try {
      const { data } = await api.post('/api/restaurant/events/claim', {}, {
        headers: { 'x-account-id': id },
        timeout: 65000,
        skipErrorToast: true,
      } as any)
      if (!data?.ok) {
        return { ok: false, claimed: 0, rewards: [], error: getApiErrorMessage(data, '活动领奖失败') }
      }
      if (refreshPages.length) {
        for (const p of refreshPages)
          delete pageFetchedAt[p]
        await Promise.all(refreshPages.map(p => loadPage(id, p, { silent: true, force: true })))
      }
      const payload = data?.data
      const claimed = typeof payload === 'number' ? payload : Number(payload?.claimed || 0)
      const rewards = Array.isArray(payload?.rewards) ? payload.rewards : []
      return { ok: true, claimed, rewards }
    }
    catch (cause: any) {
      return { ok: false, claimed: 0, rewards: [], error: getApiErrorMessage(cause, '活动领奖失败') }
    }
    finally {
      busy.value = false
    }
  }

  function dishIcon(dishId: number): string {
    return normalizeAssetUrl(staticCatalog.value?.dishes.get(Number(dishId))?.icon)
  }

  function furnitureIcon(furnitureId: number): string {
    return normalizeAssetUrl(staticCatalog.value?.furniture.get(Number(furnitureId))?.icon)
  }

  function skinIcon(skinId: number, fallbackFurnitureId = 0): string {
    const icon = staticCatalog.value?.skins.get(Number(skinId))?.icon
    if (icon)
      return normalizeAssetUrl(icon)
    return fallbackFurnitureId ? furnitureIcon(fallbackFurnitureId) : ''
  }

  function skinsForFurniture(furnitureId: number) {
    const targetId = Number(furnitureId)
    if (!targetId || !staticCatalog.value)
      return []
    const out: Array<{ id: number, name: string, furnitureId: number, type: string, score: number, icon: string }> = []
    for (const skin of staticCatalog.value.skins.values()) {
      if (Number(skin.furnitureId) === targetId)
        out.push(skin)
    }
    return out.sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
  }

  function cuisineBanner(cuisineId: number): string {
    return normalizeAssetUrl(staticCatalog.value?.cuisines.get(Number(cuisineId))?.banner)
  }

  function currencyIcon(currencyId: number): string {
    const id = Number(currencyId)
    const fromCatalog = staticCatalog.value?.currencies.get(id)?.icon
    if (fromCatalog)
      return normalizeAssetUrl(fromCatalog)
    if (id === 1034)
      return '/restaurant/ui/icon_rt_coin.png'
    if (id === 1036)
      return '/restaurant/ui/icon_rt_cash.png'
    if (id === 1035)
      return '/restaurant/ui/icon_rt_time.png'
    if (id === 1004 || id === 1001 || id === 1002 || id === 1005)
      return `/game-config/seed_images_named/seed_images/${id}.png`
    return '/nav-icons/restaurant-home.svg'
  }

  function formatClockDuration(seconds: unknown): string {
    const total = Math.max(0, Math.floor(Number(seconds) || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    if (h > 0)
      return `${h}时${m}分${s}秒`
    if (m > 0)
      return `${m}分${s}秒`
    return `${s}秒`
  }

  function itemIcon(itemId: number, fallback = ''): string {
    const fromCatalog = staticCatalog.value?.props.get(Number(itemId))?.icon
      || staticCatalog.value?.ingredients.get(Number(itemId))?.icon
      || staticCatalog.value?.currencies.get(Number(itemId))?.icon
    if (fromCatalog)
      return normalizeAssetUrl(fromCatalog)
    return normalizeAssetUrl(fallback)
  }

  return {
    accountId,
    pages,
    loadingPages,
    errors,
    errorCodes,
    busy,
    catalog,
    clear,
    syncAccount,
    loadPage,
    runAction,
    claimEvents,
    dishIcon,
    furnitureIcon,
    skinIcon,
    skinsForFurniture,
    cuisineBanner,
    currencyIcon,
    formatClockDuration,
    itemIcon,
  }
})
