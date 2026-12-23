import assert from 'node:assert/strict'
import test from 'node:test'
import {
  comboSignature,
  currentDecorRank,
  DECOR_WEIGHT_PRESETS,
  decorEntryLabel,
  evaluateDecorCombo,
  formatDecorPct,
  formatDecorScore,
  planDecorReplacement,
  rankDecorCombos,
} from '../src/utils/decor-optimizer.ts'

const sample = [
  { uid: '1', slot: 1, name: '巨大火鸡', colorId: 1, tierName: '流光', score: 4105, placed: true, pendingGifts: 0 },
  { uid: '2', slot: 2, name: '闪耀兔子', colorId: 2, tierName: '耀光', score: 5200, placed: true, pendingGifts: 0 },
  { uid: '3', slot: 3, name: '闪耀鸭', colorId: 3, tierName: '微光', score: 2100, placed: true, pendingGifts: 1 },
  { uid: '4', slot: null, name: '闪耀鹅', colorId: 2, tierName: '璀璨', score: 7800, placed: false, pendingGifts: 0 },
]

test('evaluateDecorCombo computes weighted score and pct buckets', () => {
  const weights = DECOR_WEIGHT_PRESETS[2].weights // 经验冲级 (purple=3)
  const evalA = evaluateDecorCombo([sample[0], sample[1], sample[2]], weights)
  const evalB = evaluateDecorCombo([sample[0], sample[1], sample[3]], weights)
  assert.ok(evalB.score > evalA.score)
  assert.ok(evalB.pct.purple > evalA.pct.purple)
})

test('rankDecorCombos & currentDecorRank rank available combinations deterministically', () => {
  const weights = DECOR_WEIGHT_PRESETS[0].weights
  const top = rankDecorCombos(sample, weights, { slots: 3, topN: 3 })
  assert.equal(top.length, 3)
  assert.ok(top[0].score >= top[1].score)
  const rank = currentDecorRank(sample.slice(0, 3), sample, weights, { slots: 3 })
  assert.equal(rank.total, 4)
  assert.ok(rank.rank >= 1 && rank.rank <= 4)
  assert.ok(comboSignature(top[0].combo).includes('uid:'))
})

test('planDecorReplacement detects gifts blocking recall', () => {
  const plan = planDecorReplacement(sample.slice(0, 3), [sample[0], sample[1], sample[3]])
  assert.equal(plan.toRecall.length, 1)
  assert.equal(plan.toPlace.length, 1)
  assert.equal(plan.blockedByGifts.length, 1)
  assert.equal(plan.blockedByGifts[0].uid, '3')
})

test('decorEntryLabel and percentage/score formatters work', () => {
  assert.equal(decorEntryLabel(sample[0]), '巨大火鸡·黄金·流光(4105)')
  assert.equal(formatDecorPct(3.5015), '+3.50%')
  assert.equal(formatDecorPct(0), '0%')
  assert.equal(formatDecorScore(12.345), '12.35')
})
