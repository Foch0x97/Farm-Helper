import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function load(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  new Function('module', 'exports', outputText)(module, module.exports)
  return module.exports
}

const tabs = load('../src/router/settings-tabs.ts')
const menu = load('../src/router/menu.ts')
const presentation = load('../src/utils/task-presentation.ts')

test('management tabs stay admin-only through query and remembered tab selection', () => {
  for (const key of ['official-resources', 'runtime-diagnostics', 'security-audit']) {
    assert.equal(tabs.resolveSettingsTab('general', key, null, true), key === 'security-audit' ? key : 'system')
    assert.equal(tabs.resolveSettingsTab('general', key, key, false), 'personal')
    assert.equal(tabs.resolveSettingsTab('configuration', key, key, true), 'strategy')
  }
})

test('both spaces follow the 3-layer IA and preserve legacy management and feature redirects', () => {
  for (const routes of [menu.menuRoutes, menu.ranchMenuRoutes]) {
    assert.equal(routes.some(route => /official-resources|runtime-diagnostics|security-audit|task-center/.test(route.name)), false)
  }
  assert.equal(menu.legacyManagementRoutes.length, 9)
  for (const route of menu.legacyManagementRoutes) {
    const expected = route.path.startsWith('ranch/')
      ? 'ranch-Settings'
      : route.path.startsWith('restaurant/')
        ? 'restaurant-Settings'
        : 'Settings'
    assert.equal(route.target, expected)
    assert.ok(tabs.visibleSettingsTabs('general', true).some(tab => tab.key === tabs.resolveSettingsTab('general', route.tab, null, true)))
  }
  const redirects = Object.fromEntries(menu.legacyFeatureRedirects.map(r => [r.path, `${r.target}:${r.tab}`]))
  assert.equal(redirects['solar-calendar'], 'illustrated:solar-calendar')
  assert.equal(redirects.analytics, 'illustrated:analytics')
  assert.equal(redirects['task-center'], 'Configuration:monitor')
  assert.equal(redirects['ranch/task-center'], 'ranch-Configuration:monitor')
  assert.equal(redirects['restaurant/task-center'], 'restaurant-Configuration:monitor')
})

test('scheduler presentation handles unknown tasks and invalid times without leaking internal identifiers', () => {
  assert.equal(presentation.describeScheduledTask('worker', 'status_sync').label, '面板数据更新')
  const unknown = presentation.describeScheduledTask('private-internal', 'unmapped_task')
  assert.equal(unknown.label, '其他后台任务')
  for (const value of [undefined, Number.NaN, Infinity, 0, -1, 'bad', 1e20])
    assert.equal(presentation.scheduledTaskTime(value), '等待安排')
  assert.ok(!presentation.scheduledTaskTime(Date.now()).includes('Invalid'))
})

test('ordinary users get account management and personal preferences while admins get full system settings and monitor tab is shared', () => {
  assert.deepEqual(tabs.visibleSettingsTabs('general', false).map(tab => tab.key), ['account', 'personal'])
  assert.equal(tabs.visibleSettingsTabs('general', false)[0].label, '账号管理')
  assert.equal(tabs.visibleSettingsTabs('general', false)[1].label, '面板设置')
  assert.equal(tabs.visibleSettingsTabs('general', false).some(tab => ['users', 'security-audit', 'system'].includes(tab.key)), false)
  assert.equal(tabs.resolveSettingsTab('general', 'account', null, false), 'account')
  assert.equal(tabs.resolveSettingsTab('general', 'system', 'account', false), 'personal')
  assert.equal(tabs.resolveSettingsTab('general', 'users', 'account', false), 'personal')
  assert.equal(tabs.resolveSettingsTab('general', 'security-audit', 'account', false), 'personal')
  assert.equal(tabs.resolveSettingsTab('general', 'security', null, false), 'personal')
  assert.equal(tabs.resolveSettingsTab('general', undefined, 'account', false), 'account')
  assert.equal(tabs.visibleSettingsTabs('general', true).at(-1).key, 'system')
  assert.ok(tabs.visibleSettingsTabs('general', true).some(tab => tab.key === 'notifications'))
  assert.ok(tabs.visibleSettingsTabs('general', true).some(tab => tab.key === 'security'))
  assert.deepEqual(tabs.visibleSettingsTabs('configuration', false).map(tab => tab.key), ['strategy', 'automation', 'monitor'])
  assert.equal(tabs.legacyConfigurationRoute('Settings', 'monitor'), 'Configuration')
  assert.equal(tabs.legacyConfigurationRoute('ranch-Settings', 'monitor'), 'ranch-Configuration')
  assert.equal(tabs.legacyConfigurationRoute('restaurant-Settings', 'monitor'), 'restaurant-Configuration')
})

test('system tools share the system settings page and legacy entry points remain valid', () => {
  for (const key of ['runtime-diagnostics', 'official-resources']) {
    assert.equal(tabs.resolveSettingsTab('general', key, null, true), 'system')
    assert.equal(tabs.resolveSettingsTab('general', key, null, false), 'personal')
  }
  assert.equal(tabs.resolveSettingsTab('general', 'notifications', 'official-resources', true), 'notifications')
  assert.equal(tabs.visibleSettingsTabs('general', true).some(tab => ['official-resources', 'runtime-diagnostics'].includes(tab.key)), false)
})

test('farm, ranch, and restaurant navigation follow the native 3-layer workflow with standalone entries', () => {
  const farm = menu.getSpaceMenu(false).map(item => item.name)
  const ranch = menu.getSpaceMenu(true).map(item => item.name.replace(/^ranch-/, ''))
  const restaurant = menu.getSpaceMenu('restaurant').map(item => item.name.replace(/^restaurant-/, ''))
  assert.deepEqual(farm, ['dashboard', 'personal', 'friends', 'pets', 'activity-center', 'game-mall', 'illustrated', 'Configuration', 'Settings'])
  assert.deepEqual(ranch, ['dashboard', 'personal', 'friends', 'shine', 'activity-center', 'game-mall', 'illustrated', 'Configuration', 'Settings'])
  assert.deepEqual(restaurant, ['dashboard', 'personal', 'friends', 'recipes', 'staff', 'decor', 'activity-center', 'game-mall', 'illustrated', 'Configuration', 'Settings'])
  assert.equal(menu.menuRoutes.find(route => route.name === 'activity-center').label, '农场活动')
  assert.equal(menu.ranchMenuRoutes.find(route => route.name === 'ranch-activity-center').label, '牧场活动')
  assert.equal(menu.restaurantMenuRoutes.find(route => route.name === 'restaurant-activity-center').label, '餐厅活动')
  assert.equal(menu.restaurantMenuRoutes.find(route => route.name === 'restaurant-game-mall').label, '餐厅商店')
  assert.equal(menu.ranchMenuRoutes.find(route => route.name === 'ranch-shine').label, '闪耀装扮')
  assert.ok(menu.menuRoutes.every(route => route.label.length === 4 && !route.label.includes('与')))
  assert.ok(menu.ranchMenuRoutes.every(route => route.label.length === 4 && !route.label.includes('与')))
  assert.ok(menu.restaurantMenuRoutes.every(route => route.label.length === 4 && !route.label.includes('与')))
  const enabledRestaurant = menu.restaurantMenuRoutes.filter(route => !route.meta?.disabled).map(route => route.name)
  assert.equal(enabledRestaurant.length, 11)
  assert.equal(menu.restaurantMenuRoutes.some(route => route.meta?.disabled), false)
})

test('farm and ranch schedules stay isolated while shared maintenance remains visible', () => {
  for (const [namespace, name] of [['farm', 'farm_push_check'], ['friend', 'friend_check_loop'], ['task', 'task_claim_debounce'], ['worker', 'pet_auto_feed'], ['worker', 'daily_routine_interval']]) {
    assert.equal(presentation.taskMatchesSpace(namespace, name, 'farm'), true)
    assert.equal(presentation.taskMatchesSpace(namespace, name, 'ranch'), false)
  }
  assert.equal(presentation.taskMatchesSpace('ranch', 'ranch_check', 'ranch'), true)
  assert.equal(presentation.taskMatchesSpace('ranch', 'ranch_check', 'farm'), false)
  assert.equal(presentation.taskMatchesSpace('restaurant', 'restaurant_patrol', 'restaurant'), true)
  assert.equal(presentation.taskMatchesSpace('restaurant', 'restaurant_patrol', 'farm'), false)
  for (const space of ['farm', 'ranch', 'restaurant'])
    assert.equal(presentation.taskMatchesSpace('worker', 'status_sync', space), true)
  assert.equal(menu.ranchMenuRoutes.find(route => route.name === 'ranch-dashboard').label, '牧场概览')
})
