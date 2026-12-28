import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia, setActivePinia } = require('pinia')
const { effectScope, ref } = require('vue')
const { compileScript, parse } = require('vue/compiler-sfc')
const ts = require('typescript')

function loadSource(relativePath, imports) {
  const file = new URL(relativePath, import.meta.url)
  const source = readFileSync(file, 'utf8')
  const script = file.pathname.endsWith('.vue')
    ? compileScript(parse(source, { filename: file.pathname }).descriptor, { id: 'activity-pages-test' }).content
    : source
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const module = { exports: {} }
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', outputText)(id => {
    if (Object.hasOwn(imports, id)) return imports[id]
    if (id.endsWith('.vue') || id.startsWith('naive-ui/')) return {}
    return require(id)
  }, module, module.exports)
  return module.exports
}

test('general settings and configuration have independent tabs and legacy links keep their space', () => {
  const { resolveSettingsTab, legacyConfigurationRoute } = loadSource('../src/router/settings-tabs.ts', {})
  assert.equal(resolveSettingsTab('general', 'strategy', 'automation', true), 'account')
  assert.equal(resolveSettingsTab('general', 'system', 'account', true), 'system')
  assert.equal(resolveSettingsTab('configuration', 'account', 'system'), 'strategy')
  assert.equal(resolveSettingsTab('configuration', undefined, 'automation'), 'automation')
  assert.equal(legacyConfigurationRoute('Settings', 'strategy'), 'Configuration')
  assert.equal(legacyConfigurationRoute('ranch-Settings', 'automation'), 'ranch-Configuration')
  assert.equal(legacyConfigurationRoute('ranch-Settings', 'account'), undefined)
  assert.equal(legacyConfigurationRoute('Configuration', 'strategy'), undefined)
})

test('ranch strategy and automation tabs save only their own account settings', async () => {
  const account = { accounts: ref([{ id: 'ranch-account' }]), currentAccountId: ref('ranch-account') }
  const initial = {
    ranch_strategy: 'bag_priority', ranch_bag_fallback: 'level',
    ranch_check_min_seconds: 40, ranch_check_max_seconds: 60,
    ranch_friend_check_min_seconds: 80, ranch_friend_check_max_seconds: 100,
    ranch_quiet_enabled: true, ranch_stocking_delay_seconds: 2, ranch_steal_delay_seconds: 4,
    ranch_check_minutes: 5, ranch_harvest: false, farm: true,
  }
  const requests = []
  const settings = ref({ automation: initial })
  const settingStore = {
    settings, loadedAccountId: ref('ranch-account'), loading: ref(false),
    async saveSettings(accountId, payload) {
      requests.push({ accountId, ...payload })
      settings.value = { automation: { ...settings.value.automation, ...payload.automation } }
      return { ok: true }
    },
  }
  const page = loadSource('../src/components/settings/RanchSettingsForm.vue', {
    '@/api': { getApiErrorMessage: error => error.message },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/setting': { useSettingStore: () => settingStore },
    '@/stores/status': { useStatusStore: () => ({ currentAccountConnected: ref(false) }) },
    '@/stores/toast': { useToastStore: () => ({ success() {}, warning() {} }) },
    '@/utils/bulk-account-settings': loadSource('../src/utils/bulk-account-settings.ts', {}),
  }).default
  async function savePanel(panel, field, value) {
    const scope = effectScope()
    try {
      const state = scope.run(() => page.setup({ panel }, { expose() {} }))
      state.model.value.automation[field] = value
      await state.save()
    }
    finally {
      scope.stop()
    }
  }
  await savePanel('strategy', 'ranch_check_min_seconds', 50)
  await savePanel('automation', 'ranch_harvest', true)
  assert.equal(requests[0].accountId, 'ranch-account')
  assert.equal(requests[0].automation.ranch_check_min_seconds, 50)
  assert.equal(requests[0].automation.ranch_bag_fallback, 'level')
  assert.equal('ranch_harvest' in requests[0].automation, false)
  assert.equal('ranch_check_minutes' in requests[0].automation, false)
  assert.deepEqual(requests[1].automation, { ranch_harvest: true })
})

test('activity directory sorts events and preserves a verified undated detail entry without reviving old records', () => {
  const now = Date.UTC(2026, 11, 21, 7)
  const serverNow = ref(now)
  const entries = [
    { id: 'old', startTime: now - 5000, endTime: now + 1000 },
    { id: '2026030200', startTime: null, endTime: null },
    { id: '2026110102', startTime: now - 12000, endTime: now + 20000 },
    { id: '2026111707', startTime: now - 50000, endTime: now + 90000 },
    { id: 'legacy-invite', activityIds: ['2026121602'], startTime: now - 50000, endTime: now + 90000 },
    { id: 'later', startTime: now + 9000, endTime: now + 10000 },
    { id: 'past', startTime: now - 9000, endTime: now - 1000 },
    { id: 'server-qa', name: '纯服务器活动测试', startTime: now - 90000, endTime: now - 50000 },
    { id: '2026122600', name: '牧歌初启', startTime: now - 5000, endTime: now + 90000000000 },
    { id: '2026122800', name: '开业大吉', startTime: now - 5000, endTime: now + 90000000000 },
    { id: '2026122900', name: '餐厅相聚', startTime: now - 5000, endTime: now + 9000 },
    { id: '2026123000', name: '爆单计划', startTime: now - 5000, endTime: now + 9000 },
    { id: '2026123100', name: '新手红包', startTime: now - 5000, endTime: now + 9000 },
    { id: 'new', startTime: now - 1000, endTime: now + 8000 },
    { id: 'soon', startTime: now + 2000, endTime: now + 7000 },
  ].map(item => ({ ...item, name: item.name ?? item.id, activityIds: item.activityIds ?? [item.id] }))
  const page = loadSource('../src/views/activity-center/ActivityDirectoryPage.vue', {
    '@/api': {},
    '@/components/activity/gameplays': { activityHasGameplay: () => true },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('first') }) },
    '@/stores/activity-center': {
      useActivityCenterStore: () => ({
        activities: ref(entries),
        season: ref({ id: 'stellar-season', title: '千星游记', startTime: null, endTime: null }),
        shop: ref(null), solarTerms: ref(null), constellation: ref(null),
      }),
    },
    './useActivityClock': { useActivityClock: () => ({ serverNow }) },
    vue: { ...require('vue'), onUnmounted() {} },
  }).default
  const scope = effectScope()
  try {
    const state = scope.run(() => page.setup({ space: 'farm' }, { emit() {}, expose() {} }))
    assert.deepEqual(state.currentActivities.value.map(activity => activity.id), ['new', 'old', 'later', 'soon'])
    assert.equal(state.pastActivities.value[0].activity.id, '2026121700')
    assert.equal(state.pastActivities.value[0].activity.gameplayKey, null)
    assert.equal(state.pastActivities.value[1].activity.id, 'past')
    assert.equal(state.pastActivities.value.filter(row => row.name === '奶茶热销中').length, 1)
    assert.equal(state.pastActivities.value.find(row => row.name === '奶茶热销中').activity.gameplayKey, null)
    assert.equal(state.pastActivities.value.find(row => row.name === '奶茶热销中').ids.includes('2026110102'), true)
    assert.equal(state.pastActivities.value.some(row => row.name === '萌宠日记'), true)
    for (const name of ['琼酿换万金', '邀友兑好礼', '以薯换福']) {
      const rows = state.pastActivities.value.filter(row => row.name === name)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].activity.gameplayKey, null)
    }
    assert.equal(state.pastActivities.value.some(row => row.name === '牧歌初启'), false)
    assert.equal(state.editionCounts.value.get('快乐不独享'), 2)
    assert.equal(state.pastActivities.value.some(row => row.name === '纯服务器活动测试'), false)
    assert.deepEqual(
      state.pastActivities.value.filter(row => row.name === '快乐不独享').map(row => state.editionNumbers.value.get(row.key)),
      [2, 1],
    )
    assert.deepEqual(state.standingActivities.value.map(activity => activity.id), ['stellar-season'])
    assert.equal(state.pickerSummary, undefined)

    serverNow.value = now + 1000
    assert.deepEqual(state.currentActivities.value.map(activity => activity.id), ['new', 'later', 'soon'])
    assert.deepEqual(state.pastActivities.value.slice(0, 3).map(row => row.activity.id), ['2026121700', 'old', 'past'])
    const ranch = scope.run(() => page.setup({ space: 'ranch' }, { emit() {}, expose() {} }))
    assert.deepEqual(ranch.pastActivities.value.map(row => row.name), ['牧歌初启'])
  }
  finally {
    scope.stop()
  }
})
