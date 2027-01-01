import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'

export type RanchView = 'overview' | 'mall' | 'animals' | 'facilities' | 'shop' | 'market' | 'bag' | 'tasks' | 'illustrated' | 'friends' | 'activities' | 'cans' | 'shine' | 'lab' | 'shine-book'
export interface RanchItem { id: number, name: string, count: string, image: string }
export interface RanchQuote {
  action: string
  label: string
  costs: Array<{ resourceKey: string, amount: string }>
  costItems: RanchItem[]
  rewards: RanchItem[]
  expected: { signature: string }
  skipped: boolean
  count: number
  message?: string
}

export interface RanchOperationResult {
  status: 'confirmed' | 'skipped'
  snapshot?: any
  notice?: string
  completed?: number
  bucketRemainingSeconds?: string
  autoProduced?: number
  autoProductionNotice?: string
  refreshRequired?: boolean
  sceneRestored?: boolean
}

export const useRanchStore = defineStore('ranch', () => {
  const state = ref<any>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  const notice = ref('')
  const receivedAt = ref(0)
  let generation = 0
  let owner = ''
  // 记录最近一次读取的页面参数，操作确认后按原视图刷新。
  let lastQuery: { accountId: string, view: RanchView, shopId?: number, hostGid?: string } | null = null
  const viewCache = new Map<string, { data: any, fetchedAt: number }>()
  const VIEW_FRESH_MS = 30_000
  const current = (id: string, version: number) => id === owner && version === generation
    && String(localStorage.getItem('current_account_id') || '') === id

  function cacheKeyOf(accountId: string, view: RanchView, shopId?: number, hostGid?: string) {
    return `${accountId}:${view}:${shopId ?? ''}:${hostGid ?? ''}`
  }

  function reset(accountId = '') {
    generation++
    owner = accountId
    lastQuery = null
    viewCache.clear()
    state.value = null
    loading.value = false
    busy.value = false
    error.value = ''
    notice.value = ''
  }

  async function load(accountId: string, view: RanchView, shopId?: number, hostGid?: string, options?: { force?: boolean }) {
    if (owner !== accountId)
      reset(accountId)
    const force = options?.force === true
    const key = cacheKeyOf(accountId, view, shopId, hostGid)
    const cached = viewCache.get(key)
    lastQuery = { accountId, view, shopId, hostGid }
    if (cached) {
      state.value = cached.data
      receivedAt.value = cached.fetchedAt
      if (!force && Date.now() - cached.fetchedAt < VIEW_FRESH_MS) {
        error.value = ''
        loading.value = false
        return
      }
    }
    else {
      // 首次访问未缓存的新视图时不复用旧视图字段，避免子面板误判「尚未开放」
      state.value = null
    }
    const version = ++generation
    loading.value = !cached || force
    error.value = ''
    try {
      const response = await api.get('/api/ranch', { params: { view, shopId, hostGid, ...(force ? { force: 1 } : {}) }, headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '牧场数据读取失败')
      if (current(accountId, version)) {
        const now = Date.now()
        state.value = response.data.data
        receivedAt.value = now
        viewCache.set(key, { data: response.data.data, fetchedAt: now })
      }
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '牧场数据读取失败')
    }
    finally {
      if (current(accountId, version))
        loading.value = false
    }
  }

  async function reload(accountId: string, overrides?: { hostGid?: string }) {
    const query = lastQuery
    if (query && query.accountId === accountId) {
      viewCache.clear()
      await load(query.accountId, query.view, query.shopId, overrides?.hostGid ?? query.hostGid, { force: true })
    }
  }

  async function quote(accountId: string, action: string, input: Record<string, unknown>): Promise<RanchQuote | null> {
    if (busy.value || loading.value || owner !== accountId)
      return null
    const version = generation
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      const response = await api.post(`/api/ranch/${action}/quote`, input, { headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '操作条件读取失败')
      return current(accountId, version) ? response.data.data : null
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '操作条件读取失败')
      return null
    }
    finally {
      if (current(accountId, version))
        busy.value = false
    }
  }

  /** quiet：后台上报类操作只确认结果，不弹出完成提示。 */
  async function submit(accountId: string, action: string, input: Record<string, unknown>, confirmation: { expected: RanchQuote['expected'] } | { direct: true }, options: { quiet?: boolean }): Promise<RanchOperationResult | null> {
    if (busy.value || owner !== accountId)
      return null
    const version = generation
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      const response = await api.post(`/api/ranch/${action}`, { ...input, ...confirmation }, { headers: { 'x-account-id': accountId }, timeout: 45000, skipErrorToast: true } as any)
      if (!response.data?.ok)
        throw new Error(response.data?.error || '牧场操作未完成')
      if (!current(accountId, version))
        return null
      const result: RanchOperationResult = response.data.data
      viewCache.clear()
      if (result.snapshot) {
        state.value = { ...state.value, ...result.snapshot }
        receivedAt.value = Date.now()
      }
      if (!options.quiet)
        notice.value = result.notice || (result.status === 'skipped' ? '当前没有可操作项目' : '操作完成')
      return result
    }
    catch (cause) {
      if (current(accountId, version))
        error.value = getApiErrorMessage(cause, '牧场操作未完成，请刷新核对')
      return null
    }
    finally {
      if (current(accountId, version))
        busy.value = false
    }
  }

  async function execute(accountId: string, action: string, input: Record<string, unknown>, expected: RanchQuote['expected'], options: { quiet?: boolean } = {}) {
    return !!(await submit(accountId, action, input, { expected }, options))
  }

  function executeDirect(accountId: string, action: string, input: Record<string, unknown>) {
    return submit(accountId, action, input, { direct: true }, { quiet: true })
  }

  return { state, loading, busy, error, notice, receivedAt, load, reload, quote, execute, executeDirect, reset }
})
