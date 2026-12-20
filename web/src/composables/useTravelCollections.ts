import type { Ref } from 'vue'
import { onScopeDispose, shallowRef, watch } from 'vue'
import api from '@/api'

/** 地图与纪念册共用一个藏品快照，切号和写入后丢弃旧请求。 */
export function useTravelCollections(accountId: Ref<string>) {
  const snapshot = shallowRef<Record<string, any> | null>(null)
  let generation = 0
  let pending: Promise<void> | null = null

  function invalidate() {
    generation++
    pending = null
    snapshot.value = null
  }

  watch(accountId, invalidate, { flush: 'sync' })
  onScopeDispose(invalidate)

  function refresh(force = false): Promise<void> {
    if (force) {
      generation++
      pending = null
    }
    if (pending)
      return pending
    const id = accountId.value
    if (!id)
      return Promise.resolve()
    const requestGeneration = generation
    const request = (async () => {
      try {
        const response = await api.get('/api/collections', {
          headers: { 'x-account-id': id },
          timeout: 30000,
          skipErrorToast: true,
        } as any)
        if (id === accountId.value && requestGeneration === generation && response.data?.ok)
          snapshot.value = response.data.data || null
      }
      catch { /* Keep the last confirmed snapshot on temporary read failures. */ }
    })()
    pending = request
    void request.finally(() => {
      if (pending === request)
        pending = null
    })
    return request
  }

  return { snapshot, refresh }
}
