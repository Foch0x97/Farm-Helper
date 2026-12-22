import assert from 'node:assert/strict'
import test from 'node:test'
import { formatUserEntitlement } from '../src/utils/user-entitlement.ts'

const BASE_NOW = new Date('2026-12-23T01:00:00+08:00').getTime()
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

test('长期有效且仍有可用额度时返回正常态与剩余数量', () => {
  const result = formatUserEntitlement({ expiresAt: null, accountLimit: 3, accountCount: 1 }, BASE_NOW)
  assert.equal(result.expiryLabel, '长期有效')
  assert.equal(result.expiryTone, 'normal')
  assert.equal(result.quotaKnown, true)
  assert.equal(result.quotaText, '1 / 3')
  assert.equal(result.quotaRemaining, 2)
  assert.equal(result.quotaSubtext, '还可加 2 个')
  assert.equal(result.quotaTone, 'normal')
  assert.equal(result.overallTone, 'normal')
})

test('有效期剩余 7 天以内触发 warning，且账号已满时同步提示上限', () => {
  const result = formatUserEntitlement({
    expiresAt: BASE_NOW + 5 * DAY_MS,
    accountLimit: 2,
    accountCount: 2,
  }, BASE_NOW)
  assert.equal(result.expiryLabel, '剩 5 天')
  assert.equal(result.expiryTone, 'warning')
  assert.equal(result.quotaText, '2 / 2')
  assert.equal(result.quotaSubtext, '已达上限')
  assert.equal(result.quotaTone, 'warning')
  assert.equal(result.overallTone, 'warning')
})

test('有效期不足 24 小时或已到期触发 danger', () => {
  const soon = formatUserEntitlement({
    expiresAt: BASE_NOW + 6 * HOUR_MS,
    accountLimit: 5,
    accountCount: 1,
  }, BASE_NOW)
  assert.equal(soon.expiryLabel, '剩 6 小时')
  assert.equal(soon.expiryTone, 'danger')
  assert.equal(soon.overallTone, 'danger')

  const expired = formatUserEntitlement({
    expiresAt: BASE_NOW - 1000,
    accountLimit: 5,
    accountCount: 1,
  }, BASE_NOW)
  assert.equal(expired.expiryLabel, '已到期')
  assert.equal(expired.expiryTone, 'danger')
  assert.equal(expired.overallTone, 'danger')
})

test('缺少 accountLimit 时降级展示且不报错', () => {
  const result = formatUserEntitlement({ expiresAt: undefined, accountLimit: undefined, accountCount: 0 }, BASE_NOW)
  assert.equal(result.quotaKnown, false)
  assert.equal(result.quotaText, '-')
  assert.equal(result.quotaSubtext, '读取中…')
})
