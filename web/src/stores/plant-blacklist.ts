import { defineStore } from 'pinia'
import { ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import { useAccountStore } from './account'

export type PlantBlacklistMode = 'blacklist' | 'whitelist'

export interface PlantBlacklistItem {
  seedId: number
  name: string
}

export const usePlantBlacklistStore = defineStore('plant-blacklist', () => {
  const blacklist = ref<number[]>([])
  const mode = ref<PlantBlacklistMode>('blacklist')
  const loading = ref(false)

  function applyResponse(data: any) {
    if (Array.isArray(data?.data))
      blacklist.value = data.data.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
    if (data?.mode === 'whitelist' || data?.mode === 'blacklist')
      mode.value = data.mode
  }

  async function fetchBlacklist() {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId) {
      blacklist.value = []
      mode.value = 'blacklist'
      return
    }
    loading.value = true
    try {
      const res = await api.get('/api/plant-blacklist', {
        headers: { 'x-account-id': accountId },
      })
      if (res.data?.ok) {
        applyResponse(res.data)
      }
    }
    catch { /* ignore */ }
    finally {
      loading.value = false
    }
  }

  async function setMode(nextMode: PlantBlacklistMode) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      throw new Error('请先选择账号')
    const res = await api.post('/api/plant-blacklist/mode', { mode: nextMode }, {
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '切换模式失败'))
    applyResponse(res.data)
    return mode.value
  }

  async function addToBlacklist(seedId: number) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      throw new Error('请先选择账号')
    const res = await api.post('/api/plant-blacklist', { seedId }, {
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '加入名单失败'))
    applyResponse(res.data)
  }

  async function removeFromBlacklist(seedId: number) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      throw new Error('请先选择账号')
    const res = await api.delete(`/api/plant-blacklist/${seedId}`, {
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '移出名单失败'))
    applyResponse(res.data)
  }

  async function toggleBlacklist(seedId: number): Promise<'added' | 'removed'> {
    if (blacklist.value.includes(seedId)) {
      await removeFromBlacklist(seedId)
      return 'removed'
    }
    await addToBlacklist(seedId)
    return 'added'
  }

  function isBlacklisted(seedId: number) {
    return blacklist.value.includes(seedId)
  }

  async function addAllToBlacklist(seedIds: number[]) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      throw new Error('请先选择账号')
    const res = await api.post('/api/plant-blacklist/batch', { seedIds, action: 'add' }, {
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '批量加入名单失败'))
    applyResponse(res.data)
  }

  async function removeBatchFromBlacklist(seedIds: number[]) {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      throw new Error('请先选择账号')
    const res = await api.post('/api/plant-blacklist/batch', { seedIds, action: 'remove' }, {
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '批量移出名单失败'))
    applyResponse(res.data)
  }

  async function clearBlacklist() {
    const accountStore = useAccountStore()
    const accountId = accountStore.currentAccountId
    if (!accountId)
      throw new Error('请先选择账号')
    const res = await api.delete('/api/plant-blacklist', {
      headers: { 'x-account-id': accountId },
    })
    if (!res.data?.ok)
      throw new Error(getApiErrorMessage(res.data, '清空名单失败'))
    blacklist.value = []
    if (res.data?.mode === 'whitelist' || res.data?.mode === 'blacklist')
      mode.value = res.data.mode
  }

  return {
    blacklist,
    mode,
    loading,
    fetchBlacklist,
    setMode,
    addToBlacklist,
    removeFromBlacklist,
    toggleBlacklist,
    isBlacklisted,
    addAllToBlacklist,
    removeBatchFromBlacklist,
    clearBlacklist,
  }
})
