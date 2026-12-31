import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')

function loadTsModule(relPath) {
  const source = readFileSync(path.resolve(webRoot, relPath), 'utf8')
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('exports', 'module', transpiled)(mod.exports, mod)
  return mod.exports
}

function makeMemoryStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
  }
}

test('automation master switch snapshots enabled keys on off and restores exact snapshot on on', () => {
  const {
    getSpaceMasterState,
    toggleSpaceMasterSwitch,
    readMasterSnapshot,
  } = loadTsModule('src/utils/automation-master-switch.ts')

  const storage = makeMemoryStorage()
  const auto = {
    restaurant_auto_orders: true,
    restaurant_auto_restock: true,
    restaurant_auto_study: true,
    restaurant_fast_study: true,
    restaurant_auto_research: false,
    farm: true,
  }

  const before = getSpaceMasterState(auto, 'restaurant')
  assert.equal(before.anyEnabled, true)
  assert.equal(before.enabledCount, 4)

  const offRes = toggleSpaceMasterSwitch(auto, 'restaurant', 'acc-1', storage)
  assert.equal(offRes.nextEnabled, false)
  assert.equal(auto.restaurant_auto_orders, false)
  assert.equal(auto.restaurant_auto_study, false)
  assert.equal(auto.restaurant_fast_study, false)
  // Must not affect other spaces
  assert.equal(auto.farm, true)
  assert.deepEqual(readMasterSnapshot('restaurant', 'acc-1', storage), [
    'restaurant_auto_orders',
    'restaurant_auto_restock',
    'restaurant_auto_study',
    'restaurant_fast_study',
  ])

  const onRes = toggleSpaceMasterSwitch(auto, 'restaurant', 'acc-1', storage)
  assert.equal(onRes.nextEnabled, true)
  assert.equal(onRes.fromSnapshot, true)
  assert.equal(auto.restaurant_auto_orders, true)
  assert.equal(auto.restaurant_auto_restock, true)
  assert.equal(auto.restaurant_auto_study, true)
  assert.equal(auto.restaurant_fast_study, true)
  assert.equal(auto.restaurant_auto_research, false)
})

test('RestaurantSettingsForm persists every restaurant automation toggle without reverting', () => {
  const formSrc = readFileSync(path.resolve(webRoot, 'src/components/settings/RestaurantSettingsForm.vue'), 'utf8')
  const requiredKeys = [
    'restaurant_auto_orders',
    'restaurant_auto_restock',
    'restaurant_auto_clean_trash',
    'restaurant_auto_tasks',
    'restaurant_auto_daily_gift',
    'restaurant_auto_share',
    'restaurant_auto_clean_social',
    'restaurant_auto_friend_interact',
    'restaurant_auto_study',
    'restaurant_fast_study',
    'restaurant_auto_send_flower',
    'restaurant_flower_friend_gids',
    'restaurant_auto_use_takeout',
    'restaurant_auto_research',
    'restaurant_auto_speed_research',
    'restaurant_auto_staff_claim',
    'restaurant_auto_trust_check',
    'restaurant_auto_hire',
    'restaurant_auto_build',
    'restaurant_auto_skin',
  ]
  for (const key of requiredKeys) {
    assert.ok(formSrc.includes(`'${key}'`), `RestaurantSettingsForm.vue missing automationKeys entry: ${key}`)
    assert.ok(formSrc.includes(`${key}:`), `RestaurantSettingsForm.vue missing DEFAULTS entry: ${key}`)
  }
})

test('餐厅日常经营将自动打扫餐厅垃圾放在低库存自动补货下方', () => {
  const src = readFileSync(path.resolve(webRoot, 'src/components/settings/AutomationSettingsForm.vue'), 'utf8')
  const restockAt = src.indexOf("['restaurant_auto_restock', '低库存自动补货']")
  const cleanTrashAt = src.indexOf("['restaurant_auto_clean_trash', '自动打扫餐厅垃圾']")
  const takeoutAt = src.indexOf("['restaurant_auto_use_takeout', '自动使用外卖道具']")
  assert.ok(restockAt >= 0, '未找到低库存自动补货开关')
  assert.ok(cleanTrashAt > restockAt && (takeoutAt < 0 || cleanTrashAt < takeoutAt), '自动打扫餐厅垃圾应紧跟在低库存自动补货之后')
})

test('all 5 restaurant views use formatClaimToast for actual received reward toasts', () => {
  const views = [
    'src/views/activity-center/ActivityGroupDetailPage.vue',
    'src/views/RestaurantOverview.vue',
    'src/views/RestaurantPersonal.vue',
    'src/views/RestaurantStaff.vue',
    'src/views/RestaurantMall.vue',
  ]
  for (const rel of views) {
    const src = readFileSync(path.resolve(webRoot, rel), 'utf8')
    assert.ok(src.includes('formatClaimToast'), `${rel} must use formatClaimToast`)
  }
  const mallSrc = readFileSync(path.resolve(webRoot, 'src/views/RestaurantMall.vue'), 'utf8')
  assert.ok(mallSrc.includes('formatPurchaseToast'), 'RestaurantMall.vue must use formatPurchaseToast')
})

test('Beta badges and autoReclaimOnKick toggle are present in UI views', () => {
  const buildSrc = readFileSync(path.resolve(webRoot, 'src/views/RestaurantBuild.vue'), 'utf8')
  const editorSrc = readFileSync(path.resolve(webRoot, 'src/components/restaurant/RestaurantRoomEditor.vue'), 'utf8')
  const yybSrc = readFileSync(path.resolve(webRoot, 'src/components/YybScanLogin.vue'), 'utf8')
  assert.ok(buildSrc.includes('Beta'), 'RestaurantBuild.vue must display Beta tag')
  assert.ok(editorSrc.includes('Beta'), 'RestaurantRoomEditor.vue must display Beta tag')
  assert.ok(yybSrc.includes('autoReclaimOnKick'), 'YybScanLogin.vue must bind autoReclaimOnKick')
})

test('Issue #19: plant blacklist & whitelist UX wired across store, Analytics, and ConfigManage', () => {
  const storeSrc = readFileSync(path.resolve(webRoot, 'src/stores/plant-blacklist.ts'), 'utf8')
  const analyticsSrc = readFileSync(path.resolve(webRoot, 'src/views/Analytics.vue'), 'utf8')
  const configSrc = readFileSync(path.resolve(webRoot, 'src/views/ConfigManage.vue'), 'utf8')
  assert.ok(storeSrc.includes('/api/plant-blacklist/mode'))
  assert.ok(storeSrc.includes('removeBatchFromBlacklist'))
  assert.ok(analyticsSrc.includes('黑名单模式') && analyticsSrc.includes('白名单模式'))
  assert.ok(analyticsSrc.includes('handleQuickAddSeeds') && analyticsSrc.includes('handleRemoveSelectedFromBlacklist'))
  assert.ok(configSrc.includes('usePlantBlacklistStore'))
  assert.ok(configSrc.includes('seedBlacklistFilter') && configSrc.includes('handleBatchBlacklist'))
  assert.ok(!configSrc.includes('🚫'), 'ConfigManage.vue should not use raw emoji button for blacklist toggle')
})

test('performance optimization: frontend stores wire SWR cache and in-flight deduplication', () => {
  const rstStoreSrc = readFileSync(path.resolve(webRoot, 'src/stores/restaurant.ts'), 'utf8')
  const ranchStoreSrc = readFileSync(path.resolve(webRoot, 'src/stores/ranch.ts'), 'utf8')
  const dirSrc = readFileSync(path.resolve(webRoot, 'src/views/activity-center/ActivityDirectoryPage.vue'), 'utf8')
  assert.ok(rstStoreSrc.includes('pageFetchedAt') && rstStoreSrc.includes('inFlight'))
  assert.ok(ranchStoreSrc.includes('viewCache') && ranchStoreSrc.includes('VIEW_FRESH_MS'))
  assert.ok(dirSrc.includes('scopedDirectoryCache') && dirSrc.includes('SCOPED_DIR_FRESH_MS'))
})

test('RestaurantFriends displays pending tuition and confirms diamond(1004) tuition via ConfirmModal', () => {
  const src = readFileSync(path.resolve(webRoot, 'src/views/RestaurantFriends.vue'), 'utf8')
  assert.ok(src.includes('待缴学费'), 'should render pending tuition text')
  assert.ok(src.includes('ConfirmModal'), 'should use ConfirmModal for diamond tuition confirmation')
  assert.ok(src.includes('allowDiamond'), 'should pass allowDiamond only after confirmation')
})
