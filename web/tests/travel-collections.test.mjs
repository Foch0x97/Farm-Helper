import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const vue = require('vue')
const ts = require('typescript')

function harness(t) {
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const account = vue.ref('a')
  const calls = []
  const api = { get: (_url, options) => new Promise((resolve, reject) => calls.push({ options, resolve, reject })) }
  const source = readFileSync(new URL('../src/composables/useTravelCollections.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(id => id === 'vue' ? vue : { default: api }, module, module.exports)
  const state = scope.run(() => module.exports.useTravelCollections(account))
  const respond = (index, value) => calls[index].resolve({ data: { ok: true, data: value } })
  return { state, account, calls, respond }
}

test('travel tabs share in-flight requests and each later visit refreshes confirmed collection state', async (t) => {
  const { state, calls, respond } = harness(t)
  const first = state.refresh()
  assert.equal(state.refresh(), first)
  assert.equal(calls.length, 1)
  respond(0, { series: [], revision: 1 })
  await first
  const next = state.refresh()
  respond(1, { series: [], revision: 2 })
  await next
  assert.equal(state.snapshot.value.revision, 2)
})

test('late reads before a mutation cannot replace its newer collection snapshot', async (t) => {
  const { state, respond } = harness(t)
  const oldRead = state.refresh()
  const afterWrite = state.refresh(true)
  respond(1, { starLevel: 2 })
  await afterWrite
  respond(0, { starLevel: 0 })
  await oldRead
  assert.equal(state.snapshot.value.starLevel, 2)
})

test('switching away and back discards earlier reads for the same account id', async (t) => {
  const { state, account, calls, respond } = harness(t)
  const oldRead = state.refresh()
  account.value = 'b'
  const other = state.refresh()
  assert.equal(calls[1].options.headers['x-account-id'], 'b')
  account.value = 'a'
  const current = state.refresh()
  respond(0, { stale: true })
  respond(1, { other: true })
  await Promise.all([oldRead, other])
  assert.equal(state.snapshot.value, null)
  respond(2, { current: true })
  await current
  assert.equal(state.snapshot.value.current, true)
})

test('temporary failures preserve confirmed data and allow retry', async (t) => {
  const { state, calls, respond } = harness(t)
  const read = state.refresh()
  respond(0, { confirmed: true })
  await read
  const failed = state.refresh()
  calls[1].reject(new Error('offline'))
  await failed
  assert.equal(state.snapshot.value.confirmed, true)
  const retry = state.refresh()
  respond(2, { confirmed: true, retried: true })
  await retry
  assert.equal(state.snapshot.value.retried, true)
})
