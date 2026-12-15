import type { AxiosInstance } from 'axios'

export interface BulkAccountSaveItem {
  accountId: string
  name: string
  ok: boolean
  error?: string
}

export interface BulkAccountSaveSummary {
  total: number
  succeeded: BulkAccountSaveItem[]
  failed: BulkAccountSaveItem[]
}

function cloneValue<T>(value: T): T {
  if (Array.isArray(value))
    return value.map(cloneValue) as T
  if (value && typeof value === 'object') {
    const copy: Record<string, any> = {}
    for (const [key, nested] of Object.entries(value))
      copy[key] = cloneValue(nested)
    return copy as T
  }
  return value
}

/**
 * 将当前页面编辑的策略或自动控制配置批量保存到指定账号清单。
 * 每个账号独立提交并记录成败，单个账号失败不会中断其他账号保存。
 */
export async function saveSettingsToAllAccounts(
  api: Pick<AxiosInstance, 'post'>,
  accounts: ReadonlyArray<{ id: string, name?: string, nick?: string }>,
  payload: Record<string, any>,
): Promise<BulkAccountSaveSummary> {
  const succeeded: BulkAccountSaveItem[] = []
  const failed: BulkAccountSaveItem[] = []
  const body = cloneValue(payload)

  for (const account of accounts) {
    const accountId = String(account?.id || '').trim()
    if (!accountId)
      continue
    const name = String(account?.name || account?.nick || accountId)
    try {
      const response = await api.post('/api/settings/save', body, {
        headers: { 'x-account-id': accountId },
        skipErrorToast: true,
      } as any)
      if (response?.data?.ok) {
        succeeded.push({ accountId, name, ok: true })
      }
      else {
        failed.push({
          accountId,
          name,
          ok: false,
          error: String(response?.data?.error || '保存失败'),
        })
      }
    }
    catch (cause: any) {
      failed.push({
        accountId,
        name,
        ok: false,
        error: String(cause?.response?.data?.error || cause?.message || '网络请求失败'),
      })
    }
  }

  return {
    total: succeeded.length + failed.length,
    succeeded,
    failed,
  }
}
