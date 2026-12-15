import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sourcePath = path.resolve(__dirname, '../src/utils/reward-toast.ts')
const source = readFileSync(sourcePath, 'utf8')
const transpiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const mod = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('exports', 'module', transpiled)(mod.exports, mod)
const { formatClaimToast, formatExchangeToast, formatPurchaseToast, formatRewardItems } = mod.exports

test('formatRewardItems merges duplicate items and formats counts with ×', () => {
  assert.equal(
    formatRewardItems([
      { id: 1001, name: '金币', count: 1000 },
      { id: 1001, name: '金币', count: 2500 },
      { id: 1005, name: '金豆豆', count: '20' },
    ]),
    '金币 ×3,500、金豆豆 ×20',
  )
})

test('formatPurchaseToast includes gained items, quantities, and optional cost', () => {
  assert.equal(
    formatPurchaseToast([{ name: '胡萝卜种子', count: 10 }]),
    '购买成功：获得 胡萝卜种子 ×10',
  )
  assert.equal(
    formatPurchaseToast(
      [{ id: 8010011, name: '宠物香肠', count: 2 }],
      { cost: { id: 1001, name: '金币', count: 20000 } },
    ),
    '购买成功：获得 宠物香肠 ×2（消耗 金币 ×20,000）',
  )
})

test('formatClaimToast and formatExchangeToast fall back cleanly when rewards are empty', () => {
  assert.equal(formatClaimToast([{ name: '卡牌碎片·川蜀', count: 15 }]), '领取成功：获得 卡牌碎片·川蜀 ×15')
  assert.equal(formatClaimToast([], { fallback: '川蜀纪行奖励已领取' }), '川蜀纪行奖励已领取')
  assert.equal(formatExchangeToast([{ name: '福气礼盒', count: 3 }]), '兑换成功：获得 福气礼盒 ×3')
})
