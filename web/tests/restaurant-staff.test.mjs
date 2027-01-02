import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describeCandidateStatus,
  formatCandidateCountdown,
  sortStaffCandidates,
  summarizeStaffMarket,
} from '../src/utils/restaurant-staff.ts'

test('formatCandidateCountdown formats >1h, <1h, <=15m, and expired timestamps', () => {
  const now = 1_700_000_000_000
  const twoHours = Math.floor(now / 1000) + 2 * 3600 + 15 * 60 + 20
  const fortyMin = Math.floor(now / 1000) + 42 * 60 + 8
  const tenMin = Math.floor(now / 1000) + 10 * 60 + 5
  const past = Math.floor(now / 1000) - 30

  assert.deepEqual(formatCandidateCountdown(twoHours, now), {
    text: '2时15分',
    remainSec: 2 * 3600 + 15 * 60 + 20,
    isSoon: false,
  })
  assert.deepEqual(formatCandidateCountdown(fortyMin, now), {
    text: '42:08',
    remainSec: 42 * 60 + 8,
    isSoon: false,
  })
  assert.deepEqual(formatCandidateCountdown(tenMin, now), {
    text: '10:05',
    remainSec: 10 * 60 + 5,
    isSoon: true,
  })
  assert.deepEqual(formatCandidateCountdown(past, now), {
    text: '',
    remainSec: 0,
    isSoon: false,
  })
})

test('describeCandidateStatus distinguishes ready, busy, rest, and soon tones', () => {
  const now = 1_700_000_000_000
  const ready = describeCandidateStatus({ state: 1 }, now)
  assert.equal(ready.label, '可雇佣')
  assert.equal(ready.tone, 'ready')

  const busy = describeCandidateStatus({ state: 2, end_at: Math.floor(now / 1000) + 3600 * 3 }, now)
  assert.equal(busy.label, '工作中')
  assert.equal(busy.tone, 'busy')

  const soonBusy = describeCandidateStatus({ state: 2, end_at: Math.floor(now / 1000) + 600 }, now)
  assert.equal(soonBusy.label, '工作中')
  assert.equal(soonBusy.tone, 'soon')
  assert.equal(soonBusy.isSoon, true)

  const rest = describeCandidateStatus({ state: 3, end_at: Math.floor(now / 1000) + 2400 }, now)
  assert.equal(rest.label, '休息中')
  assert.equal(rest.tone, 'rest')
})

test('sortStaffCandidates orders ready first then soonest busy and summarizes market', () => {
  const now = 1_700_000_000_000
  const nowSec = Math.floor(now / 1000)
  const items = [
    { target: { source: 2, gid: 1, name: '忙碌长' }, state: 2, end_at: nowSec + 7200, buffs: [{ grade: 3 }] },
    { target: { source: 1, gid: 0, name: '空闲NPC' }, state: 1, buffs: [{ grade: 1 }] },
    { target: { source: 2, gid: 2, name: '休息短' }, state: 3, end_at: nowSec + 300, buffs: [{ grade: 1 }] },
    { target: { source: 2, gid: 3, name: '空闲好友' }, state: 1, buffs: [{ grade: 2 }] },
  ]
  const sorted = sortStaffCandidates(items, now)
  assert.deepEqual(sorted.map(x => x.target.name), ['空闲好友', '空闲NPC', '休息短', '忙碌长'])

  const summary = summarizeStaffMarket(items, now)
  assert.equal(summary.total, 4)
  assert.equal(summary.readyCount, 2)
  assert.equal(summary.busyCount, 1)
  assert.equal(summary.restCount, 1)
  assert.equal(summary.soonestCandidate.name, '休息短')
  assert.equal(summary.soonestCandidate.isSoon, true)
})
