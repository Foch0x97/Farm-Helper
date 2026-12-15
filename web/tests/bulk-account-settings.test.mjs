import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sourcePath = path.resolve(__dirname, '../src/utils/bulk-account-settings.ts')
const source = readFileSync(sourcePath, 'utf8')
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const mod = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('exports', 'module', transpiled)(mod.exports, mod)
const { saveSettingsToAllAccounts } = mod.exports

test('saveSettingsToAllAccounts saves payload to all accounts and isolates partial failures', async () => {
  const calls = []
  const fakeApi = {
    async post(url, body, config) {
      calls.push({ url, body, accountId: config.headers['x-account-id'] })
      if (config.headers['x-account-id'] === 'acc-2')
        return { data: { ok: false, error: '账号离线保存失败' } }
      return { data: { ok: true, data: {} } }
    },
  }

  const summary = await saveSettingsToAllAccounts(
    fakeApi,
    [
      { id: 'acc-1', name: '大号' },
      { id: 'acc-2', name: '小号' },
      { id: 'acc-3', nick: '备用号' },
    ],
    { plantingStrategy: 'max_exp', automation: { farm: true } },
  )

  assert.equal(summary.total, 3)
  assert.equal(summary.succeeded.length, 2)
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].accountId, 'acc-2')
  assert.equal(summary.failed[0].error, '账号离线保存失败')
  assert.deepEqual(calls.map(c => c.accountId), ['acc-1', 'acc-2', 'acc-3'])
})
