import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function load(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  new Function('module', 'exports', outputText)(module, module.exports)
  return module.exports
}

const audit = load('../src/utils/audit-presentation.ts')

test('presentAuditEntry translates panel.login, resolves UUID usernames, and parses JSON details cleanly', () => {
  const users = new Map([['0c53aaf4-e65b-4524-a457-1eb0f7be905e', 'test_wx']])
  const row = audit.presentAuditEntry({
    id: 1,
    actor: '0c53aaf4-e65b-4524-a457-1eb0f7be905e',
    action: 'panel.login',
    target: '',
    at: Date.UTC(2026, 11, 24, 14, 52, 33),
    details: '{"ip":"127.0.0.1","status":200,"outcome":"accepted"}',
  }, users)

  assert.equal(row.actionLabel, '面板登录')
  assert.equal(row.outcome, 'accepted')
  assert.equal(row.outcomeLabel, '成功')
  assert.equal(row.actorLabel, 'test_wx')
  assert.equal(row.targetLabel, '系统')
  assert.equal(row.ip, '127.0.0.1')
  assert.equal(row.note, '')
})

test('presentAuditEntry formats rejected HTTP operations and numeric account targets clearly', () => {
  const users = new Map()
  const row = audit.presentAuditEntry({
    id: 2,
    actor: 'admin',
    action: 'POST /api/settings/offline-reminder',
    target: '7',
    at: Date.UTC(2026, 11, 24, 15, 0, 0),
    details: '{"ip":"192.168.0.4","status":403,"outcome":"rejected","durationMs":14}',
  }, users)

  assert.equal(row.actionLabel, '保存通知设置')
  assert.equal(row.actionMeta, 'POST /api/settings/offline-reminder')
  assert.equal(row.outcome, 'rejected')
  assert.equal(row.outcomeLabel, '拒绝 · 403')
  assert.equal(row.actorLabel, '超级管理员')
  assert.equal(row.actorIsAdmin, true)
  assert.equal(row.targetLabel, '游戏账号 #7')
  assert.equal(row.ip, '192.168.0.4')
  assert.equal(row.durationLabel, '14 ms')
})

test('presentAuditEntry preserves plain-text details and handles unknown UUIDs gracefully', () => {
  const row = audit.presentAuditEntry({
    id: 3,
    actor: 'anonymous',
    action: '重置用户二次验证',
    target: '8560a3ea-bfd2-4861-8485-e7f0ff4cd3dc',
    at: Date.UTC(2026, 11, 24, 15, 1, 0),
    details: '管理员手动重置',
  }, new Map())

  assert.equal(row.actionLabel, '重置用户二次验证')
  assert.equal(row.outcome, 'info')
  assert.equal(row.outcomeLabel, '已记录')
  assert.equal(row.actorLabel, '未登录访客')
  assert.equal(row.actorIsAnonymous, true)
  assert.equal(row.targetLabel, '用户 8560a3ea')
  assert.equal(row.note, '管理员手动重置')
})
