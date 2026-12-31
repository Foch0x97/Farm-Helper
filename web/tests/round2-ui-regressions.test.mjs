import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')

test('RuntimeMonitorPanel isolates farm, ranch, and restaurant spending scopes with labels', () => {
  const sfc = readFileSync(path.resolve(webRoot, 'src/components/settings/RuntimeMonitorPanel.vue'), 'utf8')
  const match = sfc.match(/function scopeSpace[\s\S]*?\n\}/)
  assert.ok(match, 'RuntimeMonitorPanel should define scopeSpace')

  const transpiled = ts.transpileModule(`${match[0]}\nmodule.exports = { scopeSpace }`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('exports', 'module', transpiled)(mod.exports, mod)
  const { scopeSpace } = mod.exports

  assert.equal(scopeSpace('restaurant'), 'restaurant')
  assert.equal(scopeSpace('restaurant-hire'), 'restaurant')
  assert.equal(scopeSpace('ranch-market'), 'ranch')
  assert.equal(scopeSpace('ranch-cans'), 'ranch')
  assert.equal(scopeSpace('travel'), 'farm')
  assert.equal(scopeSpace('rare-shop'), 'farm')
  assert.equal(scopeSpace('firework'), 'farm')
  assert.equal(scopeSpace('close-friend-item'), 'farm')

  assert.match(sfc, /'restaurant':\s*'餐厅自动经营支出'/)
  assert.match(sfc, /'rare-shop':\s*'稀有商店抢购'/)
  assert.match(sfc, /'close-friend-item':\s*'密友道具互动'/)
})

test('demo mock-server blocks qq-login task endpoints', () => {
  const src = readFileSync(path.resolve(webRoot, 'src/demo/mock-server.ts'), 'utf8')
  assert.match(src, /path\.startsWith\('\/api\/qq-login\/tasks'\)/)
})

test('RestaurantFriends renders staffInfo status and buff badges', () => {
  const sfc = readFileSync(path.resolve(webRoot, 'src/views/RestaurantFriends.vue'), 'utf8')
  assert.match(sfc, /v-if="friend\.staffInfo"/)
  assert.match(sfc, /staffStatusLabel\(friend\.staffInfo\)/)
  assert.match(sfc, /friendBuffBadges\(friend\.staffInfo\)/)
  assert.match(sfc, /本店在职/)
  assert.match(sfc, /可雇佣/)
  assert.match(sfc, /别处打工中/)
})

test('account store and Settings.vue guard start/stop transitions against rapid double clicks', () => {
  const storeSrc = readFileSync(path.resolve(webRoot, 'src/stores/account.ts'), 'utf8')
  assert.match(storeSrc, /transitioningIds/)
  assert.match(storeSrc, /getAccountTransition/)
  assert.match(storeSrc, /if \(!key \|\| transitioningIds\.value\[key\]\)\s*\n\s*return/)

  const settingsSrc = readFileSync(path.resolve(webRoot, 'src/views/Settings.vue'), 'utf8')
  assert.match(settingsSrc, /:disabled="!!accountStore\.getAccountTransition\(String\(acc\.id\)\)"/)
  assert.match(settingsSrc, /启动中…/)
  assert.match(settingsSrc, /停止中…/)
})
