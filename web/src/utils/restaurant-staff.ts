export interface CandidateCountdown {
  text: string
  remainSec: number
  isSoon: boolean
}

export type CandidateStateKey = 'ready' | 'busy' | 'rest'
export type CandidateTone = 'ready' | 'soon' | 'busy' | 'rest'

export interface CandidateStatusInfo {
  stateKey: CandidateStateKey
  label: string
  tone: CandidateTone
  countdown: string
  remainSec: number
  isSoon: boolean
}

export interface StaffMarketSummary {
  total: number
  readyCount: number
  busyCount: number
  restCount: number
  soonestCandidate: {
    name: string
    countdown: string
    remainSec: number
    isSoon: boolean
  } | null
}

const SOON_THRESHOLD_SEC = 15 * 60

export function toTimestampMs(raw: unknown): number {
  const n = Number(raw || 0)
  if (!Number.isFinite(n) || n <= 0)
    return 0
  return n > 1e12 ? n : n * 1000
}

export function formatCandidateCountdown(endAt: unknown, nowMs: number): CandidateCountdown {
  const endMs = toTimestampMs(endAt)
  if (!endMs)
    return { text: '', remainSec: 0, isSoon: false }
  const remainSec = Math.max(0, Math.floor((endMs - nowMs) / 1000))
  if (remainSec <= 0)
    return { text: '', remainSec: 0, isSoon: false }
  if (remainSec >= 3600) {
    const h = Math.floor(remainSec / 3600)
    const m = Math.floor((remainSec % 3600) / 60)
    return {
      text: m > 0 ? `${h}时${m}分` : `${h}小时`,
      remainSec,
      isSoon: false,
    }
  }
  const m = Math.floor(remainSec / 60)
  const s = remainSec % 60
  return {
    text: `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
    remainSec,
    isSoon: remainSec <= SOON_THRESHOLD_SEC,
  }
}

export function describeCandidateStatus(candidate: any, nowMs: number): CandidateStatusInfo {
  const state = Number(candidate?.state || 0)
  if (state === 1) {
    return {
      stateKey: 'ready',
      label: '可雇佣',
      tone: 'ready',
      countdown: '',
      remainSec: 0,
      isSoon: false,
    }
  }
  const cd = formatCandidateCountdown(candidate?.end_at, nowMs)
  if (state === 3) {
    return {
      stateKey: 'rest',
      label: '休息中',
      tone: cd.isSoon ? 'soon' : 'rest',
      countdown: cd.text,
      remainSec: cd.remainSec,
      isSoon: cd.isSoon,
    }
  }
  return {
    stateKey: 'busy',
    label: '工作中',
    tone: cd.isSoon ? 'soon' : 'busy',
    countdown: cd.text,
    remainSec: cd.remainSec,
    isSoon: cd.isSoon,
  }
}

function maxBuffGrade(candidate: any): number {
  const buffs = Array.isArray(candidate?.buffs) ? candidate.buffs : []
  let best = 0
  for (const buff of buffs) {
    const g = Number(buff?.grade || 0)
    if (g > best)
      best = g
  }
  return best
}

export function sortStaffCandidates(candidates: any[], nowMs: number): any[] {
  return [...(Array.isArray(candidates) ? candidates : [])].sort((a, b) => {
    const sa = describeCandidateStatus(a, nowMs)
    const sb = describeCandidateStatus(b, nowMs)
    const rankA = sa.stateKey === 'ready' ? 0 : 1
    const rankB = sb.stateKey === 'ready' ? 0 : 1
    if (rankA !== rankB)
      return rankA - rankB
    if (rankA === 1) {
      const remA = sa.remainSec > 0 ? sa.remainSec : Number.POSITIVE_INFINITY
      const remB = sb.remainSec > 0 ? sb.remainSec : Number.POSITIVE_INFINITY
      if (remA !== remB)
        return remA - remB
    }
    const gradeDiff = maxBuffGrade(b) - maxBuffGrade(a)
    if (gradeDiff !== 0)
      return gradeDiff
    const srcA = Number(a?.target?.source || 1) === 2 ? 0 : 1
    const srcB = Number(b?.target?.source || 1) === 2 ? 0 : 1
    return srcA - srcB
  })
}

export function summarizeStaffMarket(candidates: any[], nowMs: number): StaffMarketSummary {
  const list = Array.isArray(candidates) ? candidates : []
  let readyCount = 0
  let busyCount = 0
  let restCount = 0
  let soonestCandidate: StaffMarketSummary['soonestCandidate'] = null

  for (const c of list) {
    const status = describeCandidateStatus(c, nowMs)
    if (status.stateKey === 'ready') {
      readyCount++
    }
    else if (status.stateKey === 'rest') {
      restCount++
    }
    else {
      busyCount++
    }
    if (status.stateKey !== 'ready' && status.remainSec > 0) {
      if (!soonestCandidate || status.remainSec < soonestCandidate.remainSec) {
        soonestCandidate = {
          name: String(c?.target?.name || `候选 #${c?.target?.gid || c?.cfg_id || 0}`),
          countdown: status.countdown,
          remainSec: status.remainSec,
          isSoon: status.isSoon,
        }
      }
    }
  }

  return {
    total: list.length,
    readyCount,
    busyCount,
    restCount,
    soonestCandidate,
  }
}
