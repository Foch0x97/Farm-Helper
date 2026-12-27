export interface AuditEntryRecord {
  id: number
  actor: string
  action: string
  target?: string | null
  details?: string | null
  at: number
}

export type AuditOutcome = 'accepted' | 'rejected' | 'info'

export interface ParsedAuditDetails {
  ip: string
  status: number | null
  outcome: AuditOutcome
  durationMs: number | null
  note: string
}

export interface PresentedAuditEntry {
  id: number
  at: number
  actionLabel: string
  actionMeta: string
  outcome: AuditOutcome
  outcomeLabel: string
  statusCode: number | null
  actorLabel: string
  actorIsAdmin: boolean
  actorIsAnonymous: boolean
  actorRaw: string
  targetLabel: string
  targetRaw: string
  ip: string
  durationLabel: string
  note: string
}

const EXACT_ACTION_LABELS: Record<string, string> = {
  'panel.login': '面板登录',
  'panel.logout': '退出登录',
  'panel.register': '注册面板用户',
}

const ROUTE_ACTION_RULES: Array<[RegExp, string]> = [
  [/^POST \/api\/login$/i, '面板登录'],
  [/^POST \/api\/logout$/i, '退出登录'],
  [/^POST \/api\/settings\/offline-reminder\/test$/i, '测试推送通知'],
  [/^POST \/api\/settings\/offline-reminder$/i, '保存通知设置'],
  [/^POST \/api\/settings\/save$/i, '保存账号配置'],
  [/^POST \/api\/settings\/qq-gateway\/test$/i, '检测伴生 NapCat 连接'],
  [/^POST \/api\/settings\/qq-gateway$/i, '保存 NapCat 扫码配置'],
  [/^PATCH \/api\/user\/notifications\/preferences$/i, '更新推送偏好'],
  [/^PATCH \/api\/user\/notifications\/channels$/i, '保存个人推送渠道'],
  [/^POST \/api\/user\/notifications\/read$/i, '标记通知已读'],
  [/^POST \/api\/admin\/announcements$/i, '发布全员公告'],
  [/^POST \/api\/admin\/vouchers\/[^/]+\/void$/i, '作废卡密'],
  [/^POST \/api\/admin\/vouchers$/i, '生成卡密'],
  [/^POST \/api\/admin\/free-voucher-pools\/[^/]+\/close$/i, '结束免费领卡'],
  [/^POST \/api\/admin\/free-voucher-pools$/i, '创建免费领卡批次'],
  [/^POST \/api\/admin\/users\/disable-batch$/i, '批量停用用户'],
  [/^POST \/api\/admin\/users\/delete-batch$/i, '批量删除用户'],
  [/^POST \/api\/admin\/users\/[^/]+\/revoke-sessions$/i, '注销用户会话'],
  [/^POST \/api\/admin\/users\/[^/]+\/reset-totp$/i, '重置用户二次验证'],
  [/^PATCH \/api\/admin\/users\/[^/]+$/i, '更新用户配置'],
  [/^PATCH \/api\/admin\/runtime$/i, '更新运行诊断模式'],
  [/^POST \/api\/admin\/resources\/check$/i, '检查官方资源更新'],
  [/^POST \/api\/admin\/resources\/install$/i, '安装官方资源'],
  [/^POST \/api\/admin\/resources\/rollback$/i, '回滚官方资源'],
  [/^POST \/api\/accounts\/[^/]+\/start$/i, '启动游戏账号'],
  [/^POST \/api\/accounts\/[^/]+\/stop$/i, '停止游戏账号'],
  [/^DELETE \/api\/accounts\/[^/]+$/i, '删除游戏账号'],
  [/^POST \/api\/accounts$/i, '保存游戏账号'],
  [/^POST \/api\/security\/totp\/setup$/i, '发起二次验证绑定'],
  [/^POST \/api\/security\/totp\/enable$/i, '开启二次验证'],
  [/^POST \/api\/security\/totp\/disable$/i, '关闭二次验证'],
  [/^POST \/api\/admin\/security\/entry$/i, '更新管理员专属入口'],
  [/^PUT \/api\/system\/update\/backup-setting$/i, '更新版本备份策略'],
  [/^POST \/api\/system\/update\/rollback$/i, '回滚系统版本'],
  [/^POST \/api\/system\/update\/releases\/delete$/i, '清理历史版本备份'],
]

export function parseAuditDetails(raw: string | null | undefined): ParsedAuditDetails {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text)
    return { ip: '', status: null, outcome: 'info', durationMs: null, note: '' }

  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>
      const ip = typeof parsed.ip === 'string' ? parsed.ip.trim() : ''
      const status = typeof parsed.status === 'number' && Number.isFinite(parsed.status) ? parsed.status : null
      const rawOutcome = typeof parsed.outcome === 'string' ? parsed.outcome.toLowerCase() : ''
      let outcome: AuditOutcome = 'info'
      if (rawOutcome === 'accepted' || (status !== null && status >= 200 && status < 400))
        outcome = 'accepted'
      else if (rawOutcome === 'rejected' || (status !== null && status >= 400))
        outcome = 'rejected'
      const durationMs = typeof parsed.durationMs === 'number' && Number.isFinite(parsed.durationMs) ? Math.max(0, Math.round(parsed.durationMs)) : null
      const extraKeys = Object.entries(parsed).filter(([key]) => !['ip', 'status', 'outcome', 'durationMs'].includes(key))
      const note = extraKeys
        .map(([key, val]) => `${key}: ${typeof val === 'string' ? val : JSON.stringify(val)}`)
        .join(' · ')
      return { ip, status, outcome, durationMs, note }
    }
    catch {
      return { ip: '', status: null, outcome: 'info', durationMs: null, note: text }
    }
  }

  return { ip: '', status: null, outcome: 'info', durationMs: null, note: text }
}

export function describeAuditAction(action: string): { label: string, meta: string } {
  const trimmed = String(action || '').trim()
  if (!trimmed)
    return { label: '系统操作', meta: '' }
  if (EXACT_ACTION_LABELS[trimmed])
    return { label: EXACT_ACTION_LABELS[trimmed], meta: '' }
  for (const [pattern, label] of ROUTE_ACTION_RULES) {
    if (pattern.test(trimmed))
      return { label, meta: trimmed }
  }
  const httpMatch = trimmed.match(/^(POST|PATCH|PUT|DELETE)\s+(\/api\/.+)$/i)
  if (httpMatch) {
    const verbMap: Record<string, string> = {
      POST: '提交请求',
      PATCH: '更新配置',
      PUT: '保存配置',
      DELETE: '删除资源',
    }
    return { label: verbMap[httpMatch[1]!.toUpperCase()] || '接口请求', meta: trimmed }
  }
  return { label: trimmed, meta: '' }
}

export function resolveAuditActor(actor: string, usersById: ReadonlyMap<string, string>): { label: string, isAdmin: boolean, isAnonymous: boolean } {
  const raw = String(actor || '').trim()
  if (!raw || raw === 'anonymous')
    return { label: '未登录访客', isAdmin: false, isAnonymous: true }
  if (raw === 'admin')
    return { label: '超级管理员', isAdmin: true, isAnonymous: false }
  const mapped = usersById.get(raw)
  if (mapped)
    return { label: mapped, isAdmin: false, isAnonymous: false }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw))
    return { label: `用户 ${raw.slice(0, 8)}`, isAdmin: false, isAnonymous: false }
  return { label: raw, isAdmin: false, isAnonymous: false }
}

export function resolveAuditTarget(target: string | null | undefined, usersById: ReadonlyMap<string, string>): string {
  const raw = String(target || '').trim()
  if (!raw)
    return '系统'
  if (raw === 'admin')
    return '超级管理员'
  const mapped = usersById.get(raw)
  if (mapped)
    return mapped
  if (/^\d+$/.test(raw))
    return `游戏账号 #${raw}`
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw))
    return `用户 ${raw.slice(0, 8)}`
  return raw
}

export function formatAuditTimestamp(at: number): string {
  if (!Number.isFinite(at) || at <= 0)
    return '—'
  const date = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatAuditFullTimestamp(at: number): string {
  if (!Number.isFinite(at) || at <= 0)
    return '—'
  return new Date(at).toLocaleString()
}

export function presentAuditEntry(entry: AuditEntryRecord, usersById: ReadonlyMap<string, string>): PresentedAuditEntry {
  const action = describeAuditAction(entry.action)
  const details = parseAuditDetails(entry.details)
  const actor = resolveAuditActor(entry.actor, usersById)
  const targetRaw = String(entry.target || '').trim()
  const outcomeLabel = details.outcome === 'accepted'
    ? '成功'
    : details.outcome === 'rejected'
      ? (details.status ? `拒绝 · ${details.status}` : '已拒绝')
      : '已记录'
  return {
    id: entry.id,
    at: entry.at,
    actionLabel: action.label,
    actionMeta: action.meta,
    outcome: details.outcome,
    outcomeLabel,
    statusCode: details.status,
    actorLabel: actor.label,
    actorIsAdmin: actor.isAdmin,
    actorIsAnonymous: actor.isAnonymous,
    actorRaw: String(entry.actor || ''),
    targetLabel: resolveAuditTarget(targetRaw, usersById),
    targetRaw,
    ip: details.ip,
    durationLabel: details.durationMs !== null ? `${details.durationMs} ms` : '',
    note: details.note,
  }
}
