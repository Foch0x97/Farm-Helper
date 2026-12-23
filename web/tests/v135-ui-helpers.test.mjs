import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_MYSTERY_SHOP_BUY_TYPES,
  DEFAULT_MYSTERY_SHOP_SEED_TIERS,
  mysteryShopSeedTierBadge,
  mysteryShopSelectionSummary,
  normalizeMysteryShopBuyTypes,
  normalizeMysteryShopSeedIds,
  normalizeMysteryShopSeedTiers,
  parseMysteryShopSeedIdsText,
} from '../src/utils/mystery-shop.ts'

test('mystery shop normalizers deduplicate and sort cleanly', () => {
  assert.deepEqual(normalizeMysteryShopBuyTypes(['golden_bug', 'seed', 'invalid', 'seed']), ['seed', 'golden_bug'])
  assert.deepEqual(normalizeMysteryShopSeedTiers([4, 2, 99, 4]), [2, 4])
  assert.deepEqual(normalizeMysteryShopSeedIds([20017, -1, 20002, 20017]), [20002, 20017])
  assert.deepEqual(parseMysteryShopSeedIdsText('20017, 29007，20017 abc'), [20017, 29007])
  assert.equal(mysteryShopSeedTierBadge(4), '4星天工')
})

test('mysteryShopSelectionSummary reflects selected types, tiers, and currencies', () => {
  const summary = mysteryShopSelectionSummary({
    mystery_shop_buy_types: DEFAULT_MYSTERY_SHOP_BUY_TYPES,
    mystery_shop_seed_tiers: DEFAULT_MYSTERY_SHOP_SEED_TIERS,
    mystery_shop_seed_ids: [20017],
    mystery_shop_allow_gold: true,
    mystery_shop_allow_coupon: true,
  })
  assert.match(summary, /种子、化肥、黄金虫/)
  assert.match(summary, /指定种子 1 种/)
  assert.match(summary, /金币、点券/)

  const emptySummary = mysteryShopSelectionSummary({
    mystery_shop_buy_types: [],
    mystery_shop_allow_gold: true,
  })
  assert.match(emptySummary, /请至少勾选一种商品类型/)
})
