import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const source = readFileSync(new URL('../src/utils/travel-cards.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const module = { exports: {} }
new Function('require', 'module', 'exports', outputText)(require, module, module.exports)
const { cardOrderReason, holderRequestReason } = module.exports

test('postcard gifting keeps one collected card and respects daily gift/request quotas', () => {
  assert.ok(cardOrderReason('gift', { count: 1 }, { giveLeft: 3 }))
  assert.equal(cardOrderReason('gift', { count: 2 }, { giveLeft: 3 }), '')
  assert.ok(cardOrderReason('gift', { count: 2 }, { giveLeft: 0 }))
  assert.ok(cardOrderReason('request', { owned: false }, { askLeft: 0 }))
  assert.ok(cardOrderReason('request', { owned: true }, { askLeft: 1 }))
  assert.equal(cardOrderReason('request', { owned: false }, { askLeft: 1 }), '')
})

test('friend holder rows require a positive count and respect server tradeability', () => {
  assert.ok(holderRequestReason({ count: 0, tradeable: true }))
  assert.ok(holderRequestReason({ count: 2, tradeable: false }))
  assert.equal(holderRequestReason({ count: 2, tradeable: true }), '')
})
