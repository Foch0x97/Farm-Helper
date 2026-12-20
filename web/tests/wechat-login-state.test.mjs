import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const ts = require('typescript'), vue = require('vue')
const { parse } = require('vue/compiler-sfc')

function harness(statusResponse, completionFails = false) {
  const source = parse(readFileSync(new URL('../src/components/YybScanLogin.vue', import.meta.url), 'utf8')).descriptor.scriptSetup.content
  const { outputText } = ts.transpileModule(source + '\nmodule.exports={start,status,qr,error,scanning,cancel}', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const module = { exports: {} }, deleted = [], saved = [], events = []
  const api = {
    get: async url => url.endsWith('/status') ? statusResponse : { data: new Blob(['synthetic-qr']) },
    post: async url => {
      if (url.endsWith('/complete')) { saved.push(url); if (completionFails) throw new Error('授权回调被拒绝（HTTP 403 / -107）') }
      return { data: { ok: true, data: { taskId: 'test-task', qrUrl: '/test-qr' } } }
    },
    delete: async url => { deleted.push(url) },
  }
  const imports = {
    vue: { ...vue, onMounted: () => {}, onBeforeUnmount: () => {} },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (e, fallback) => e?.error || e?.message || fallback },
    '@/stores/account': { useAccountStore: () => ({ fetchAccounts: async () => {} }) },
    '@/stores/toast': { useToastStore: () => ({ success: () => {} }) },
  }
  new Function('require', 'module', 'exports', 'defineProps', 'withDefaults', 'defineEmits', 'defineModel', outputText)(
    id => imports[id] || {}, module, module.exports, () => ({}), (p, defaults) => ({ ...defaults, ...p }), () => (...args) => events.push(args), () => vue.ref('测试'),
  )
  return { ...module.exports, deleted, saved, events }
}

for (const [name, response, complete, expected] of [
  ['微信回调拒绝', { data: { ok: true, data: { status: 'authorized' } } }, true, /403/],
  ['状态接口业务失败', { data: { ok: false, error: '状态服务不可用' } }, false, /状态服务不可用/],
  ['未知状态', { data: { ok: true, data: { status: 'unexpected-state' } } }, false, /状态返回无效/],
]) {
  test(`${name}停止扫码并清除旧二维码，保留具体错误`, async () => {
    const h = harness(response, complete)
    await h.start()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(h.scanning.value, false)
    assert.equal(h.qr.value, '')
    assert.match(h.status.value, /登录未完成/)
    assert.match(h.error.value, expected)
    assert.deepEqual(h.deleted, ['/api/yyb-scan/tasks/test-task'])
    assert.equal(h.saved.length, complete ? 1 : 0)
    assert.equal(h.events.length, 0)
  })
}
