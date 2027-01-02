import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function loadTs(relPath) {
  const source = readFileSync(new URL(relPath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(require, mod, mod.exports)
  return mod.exports
}

const { toRestaurantPurchaseDialogGoods } = loadTs('../src/utils/restaurant-mall.ts')
const { purchaseMaxCount } = loadTs('../src/utils/purchase-count.ts')

const helpers = {
  itemIcon: (id, fallback) => fallback || `/icon/${id}.png`,
  formatClockDuration: (seconds) => {
    const s = Math.max(0, Math.floor(Number(seconds) || 0))
    const h = Math.floor(s / 3600)
    return h > 0 ? `${h}时0分0秒` : `${s}秒`
  },
}

test('free limited restaurant mall item maps to single-claim dialog dto', () => {
  const dto = toRestaurantPurchaseDialogGoods({
    goodsId: 9001,
    slotType: 8,
    name: '每日免费美食礼包',
    isFree: true,
    isAvailable: true,
    limitType: 1,
    boughtCount: 0,
    limitCount: 1,
    price: { id: 1034, count: 0, name: '美食金币' },
    rewards: [{ id: 1034, count: 8000, name: '美食金币' }],
  }, { foodCoin: 50000 }, helpers)

  assert.equal(dto.isFree, true)
  assert.equal(dto.purchasable, true)
  assert.deepEqual(dto.limit, { type: 1, bought: 0, max: 1, remaining: 1 })
  assert.equal(purchaseMaxCount({ cap: dto.batchMax, limitRemaining: dto.limit?.remaining ?? null, costs: [] }), 1)
})

test('paid limited restaurant mall item falls back to currencies and respects remaining limit vs balance', () => {
  const dto = toRestaurantPurchaseDialogGoods({
    goodsId: 9002,
    slotType: 8,
    name: '大份外卖礼包',
    isFree: false,
    isAvailable: true,
    limitType: 1,
    boughtCount: 2,
    limitCount: 5,
    price: { id: 1036, count: 120, name: '厨神券' },
    rewards: [{ id: 80043, count: 1, name: '大份外卖' }],
  }, { chefTicket: 300 }, helpers)

  assert.equal(dto.price.balance, 300)
  assert.equal(dto.limit?.remaining, 3)
  assert.equal(purchaseMaxCount({
    cap: dto.batchMax,
    limitRemaining: dto.limit?.remaining ?? null,
    costs: [{ id: dto.price.id, count: dto.price.count, balance: dto.price.balance }],
  }), 2)
})

test('unlimited clock item formats clock duration and computes affordable max count', () => {
  const dto = toRestaurantPurchaseDialogGoods({
    goodsId: 9003,
    slotType: 8,
    name: '时钟（1小时）',
    isFree: false,
    isAvailable: true,
    limitType: 0,
    boughtCount: 0,
    limitCount: 0,
    price: { id: 1036, count: 80, name: '厨神券', balance: 500 },
    rewards: [{ id: 1035, count: 3600, name: '时钟' }],
  }, { chefTicket: 100 }, helpers)

  assert.equal(dto.limit, null)
  assert.equal(dto.batchMax, 999)
  assert.equal(dto.price.balance, 500) // direct balance takes priority
  assert.equal(dto.rewards[0].displayCount, '1时0分0秒')
  assert.equal(purchaseMaxCount({
    cap: dto.batchMax,
    limitRemaining: null,
    costs: [{ id: dto.price.id, count: dto.price.count, balance: dto.price.balance }],
  }), 6)
})

test('discounted item maps discountPrice as unit price and keeps originalPrice', () => {
  const dto = toRestaurantPurchaseDialogGoods({
    goodsId: 9101,
    slotType: 9,
    name: '满堂红鲜花礼盒',
    isFree: false,
    isAvailable: true,
    isDiscounted: true,
    discountText: '8折',
    price: { id: 1036, count: 150, name: '厨神券' },
    discountPrice: 120,
    limitType: 1,
    boughtCount: 1,
    limitCount: 5,
    rewards: [{ id: 80032, count: 1, name: '满堂红' }],
  }, { chefTicket: 480 }, helpers)

  assert.equal(dto.price.count, 120)
  assert.equal(dto.originalPrice, 150)
  assert.equal(dto.isDiscounted, true)
  assert.equal(dto.discountText, '8折')
  assert.equal(purchaseMaxCount({
    cap: dto.batchMax,
    limitRemaining: dto.limit?.remaining ?? null,
    costs: [{ id: dto.price.id, count: dto.price.count, balance: dto.price.balance }],
  }), 4)
})

test('all three space shops share CommerceShopBar, PurchaseDialog, and unified modal opacity tokens', () => {
  const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8')
  for (const rel of [
    '../src/views/RestaurantMall.vue',
    '../src/components/commerce/MallCatalogPanel.vue',
    '../src/components/commerce/RareShopPanel.vue',
    '../src/components/ranch/RanchMallPanel.vue',
  ]) {
    const src = read(rel)
    assert.match(src, /CommerceShopBar/, `${rel} must use CommerceShopBar`)
    assert.match(src, /PurchaseDialog/, `${rel} must use PurchaseDialog`)
    assert.match(src, /shop-grid/, `${rel} must use unified shop-grid`)
    assert.match(src, /shop-card/, `${rel} must use unified shop-card`)
  }
  const purchaseDialog = read('../src/components/commerce/PurchaseDialog.vue')
  const mysteryPanel = read('../src/components/commerce/MysteryShopPanel.vue')
  const dialogBlock = src => (src.match(/\.purchase-dialog\s*\{[^}]*\}/) || [''])[0]
  assert.match(purchaseDialog, /--ui-modal-bg/)
  assert.match(purchaseDialog, /--ui-modal-mask/)
  assert.doesNotMatch(dialogBlock(purchaseDialog), /--ui-surface-strong/)
  assert.match(mysteryPanel, /--ui-modal-bg/)
  assert.match(mysteryPanel, /--ui-modal-mask/)
  assert.doesNotMatch(dialogBlock(mysteryPanel), /--ui-surface-strong/)
})
