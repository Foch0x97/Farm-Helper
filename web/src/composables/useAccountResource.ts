import { computed, ref, shallowRef, watch } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from '@/stores/account'

export interface AccountActionOptions {
  reload?: boolean | (() => Promise<void>)
}

/** Discard stale responses when the selected account changes, including writes. */
export function useAccountResource<T>(url: string) {
  const accounts = useAccountStore()
  const accountId = computed(() => String(accounts.currentAccountId || ''))
  const data = shallowRef<T | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  const errorCode = ref('')
  let revision = 0
  async function load() {
    const id = accountId.value
    const request = ++revision
    if (!id) {
      data.value = null
      errorCode.value = ''
      return
    }
    loading.value = true
    error.value = ''
    errorCode.value = ''
    try {
      const response = await api.get(url, { headers: { 'x-account-id': id }, timeout: 90000, skipErrorToast: true })
      if (request !== revision || id !== accountId.value)
        return
      if (!response.data.ok) {
        const err = Object.assign(new Error(response.data.error || '读取失败'), {
          errorCode: String(response.data.errorCode || response.data.code || ''),
        })
        throw err
      }
      data.value = response.data.data
    }
    catch (e: any) {
      if (request === revision) {
        error.value = getApiErrorMessage(e)
        errorCode.value = String(e?.errorCode || e?.response?.data?.errorCode || e?.response?.data?.code || '')
      }
    }
    finally {
      if (request === revision)
        loading.value = false
    }
  }
  async function act(path: string, body: unknown = {}, options: AccountActionOptions = {}) {
    if (!accountId.value || busy.value)
      return
    const id = accountId.value
    const reload = options.reload ?? true
    busy.value = true
    error.value = ''
    errorCode.value = ''
    try {
      const response = await api.post(path, body, { headers: { 'x-account-id': id }, timeout: 90000 })
      if (!response.data.ok) {
        const err = Object.assign(new Error(response.data.error || '操作失败'), {
          errorCode: String(response.data.errorCode || response.data.code || ''),
        })
        throw err
      }
      if (id === accountId.value) {
        if (typeof reload === 'function')
          await reload()
        else if (reload)
          await load()
      }
      return response.data.data
    }
    catch (e: any) {
      if (id === accountId.value) {
        error.value = getApiErrorMessage(e)
        errorCode.value = String(e?.errorCode || e?.response?.data?.errorCode || e?.response?.data?.code || '')
      }
      throw e
    }
    finally {
      busy.value = false
    }
  }
  watch(accountId, () => {
    data.value = null
    errorCode.value = ''
    void load()
  }, { immediate: true })
  return { accountId, data, loading, busy, error, errorCode, load, act }
}
