import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const WEB_DIR = path.resolve(import.meta.dirname, '..')

test('all activity icon overrides in ActivityDirectoryPage point to real public assets including v98 snow-hearth', () => {
  const source = fs.readFileSync(path.join(WEB_DIR, 'src/views/activity-center/ActivityDirectoryPage.vue'), 'utf8')
  const icons = [...source.matchAll(/icon:\s*'(\/[^']+)'/g)].map(m => m[1])
  assert.ok(icons.length >= 16, `expected >= 16 mapped activity icons, got ${icons.length}`)
  for (const iconPath of new Set(icons)) {
    const file = path.join(WEB_DIR, 'public', iconPath.replace(/^\//, ''))
    assert.ok(fs.existsSync(file) && fs.statSync(file).size > 100, `Missing public activity icon: ${iconPath}`)
  }
  assert.ok(icons.includes('/activity-assets/snow-hearth/icon.png'), 'Missing snow-hearth icon override')
  assert.ok(icons.includes('/activity-assets/snow-hearth/bless.png'), 'Missing snow-hearth bless icon override')
  assert.ok(icons.includes('/activity-center/stellar/star-sand.png'), 'Missing stellar star-sand icon override')
})

test('theme store persists independent light and dark accent pairs and PetTravelPanel forwards companionFlag', () => {
  const appStoreSrc = fs.readFileSync(path.join(WEB_DIR, 'src/stores/app.ts'), 'utf8')
  assert.match(appStoreSrc, /theme_accent_light/)
  assert.match(appStoreSrc, /theme_accent_dark/)
  assert.match(appStoreSrc, /function resetTheme\(/)

  const travelSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/PetTravelPanel.vue'), 'utf8')
  assert.match(travelSrc, /companionFlag:\s*Number\.isFinite/)
  assert.match(travelSrc, /body\.companionFlag\s*=\s*selectedCompanion\.value\.companionFlag/)
})

test('RunLogPanel flex scroll prevents vertical overflow, shop icons are distinct, Analytics syncs bag_smart, and preferred seed options include activity/other seeds', async () => {
  const runLogSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/RunLogPanel.vue'), 'utf8')
  assert.match(runLogSrc, /\.run-log-list\s*\{[^}]*height:\s*360px;[^}]*min-height:\s*360px;[^}]*max-height:\s*360px;[^}]*overflow:\s*hidden;/)
  assert.match(runLogSrc, /\.run-log-scroll\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/)

  const autoSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/settings/AutomationSettingsForm.vue'), 'utf8')
  const mysteryBlock = autoSrc.slice(autoSrc.indexOf('<!-- 5. 神秘商人 -->'), autoSrc.indexOf('稀有商店') + 40)
  assert.match(mysteryBlock, /i-carbon-store[\s\S]*神秘商人/)
  assert.match(mysteryBlock, /i-carbon-gem[\s\S]*稀有商店/)

  const analyticsSrc = fs.readFileSync(path.join(WEB_DIR, 'src/views/Analytics.vue'), 'utf8')
  assert.match(analyticsSrc, /getPlantingStrategyLabel/)
  assert.match(analyticsSrc, /currentStrategy === 'bag_smart'/)

  const helper = await import('../src/utils/planting-strategy.ts')
  assert.equal(helper.getPlantingStrategyLabel('bag_smart'), '背包智能比较（活动>经验>金币）')
  assert.equal(helper.getPlantingStrategyLabel('max_exp'), '最大经验/时')
  const options = helper.buildPreferredSeedOptions(
    [{ seedId: 20002, name: '白萝卜', requiredLevel: 1, price: 1, locked: false, soldOut: false }],
    [
      { seedId: 20002, name: '白萝卜', requiredLevel: 1, price: 1, plantSize: 1, isActivity: false },
      { seedId: 20017, name: '黑布林', requiredLevel: 41, price: 1000, plantSize: 1, isActivity: true },
      { seedId: 20111, name: '粉玫瑰', requiredLevel: 41, price: 0, plantSize: 1, isActivity: false },
    ],
    [{ seedId: 20017, name: '黑布林', count: 24, requiredLevel: 41, plantSize: 1 }],
    0,
  )
  assert.deepEqual(options.map(o => o.value), [0, 20002, 20017, 20111])
  assert.equal(options[1].label, '1级 白萝卜 (1金)')
  assert.equal(options[2].label, '黑布林')
  assert.equal(options[2].disabled, false)
  assert.equal(options[3].label, '41级 粉玫瑰')
  assert.equal(options[3].disabled, false)

  const backBarSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/activity/ActivityBackBar.vue'), 'utf8')
  assert.ok(backBarSrc.indexOf('activity-back-bar__identity') < backBarSrc.indexOf('activity-back-btn'), 'ActivityBackBar back button should be on the right')
  const actHeaderSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/activity/ActivityHeader.vue'), 'utf8')
  assert.ok(actHeaderSrc.indexOf('activity-header__title') < actHeaderSrc.indexOf('activity-header__back'), 'ActivityHeader back button should be on the right')
  const journeyEntrySrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/PetJourneyEntry.vue'), 'utf8')
  assert.match(journeyEntrySrc, /2026122500/)
  assert.doesNotMatch(journeyEntrySrc, /当前进度/)
  const entitlementSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/UserEntitlementStrip.vue'), 'utf8')
  assert.doesNotMatch(entitlementSrc, /套餐与额度/)
  assert.match(entitlementSrc, /entitlement-sidebar__rows/)
  const groupDetailSrc = fs.readFileSync(path.join(WEB_DIR, 'src/views/activity-center/ActivityGroupDetailPage.vue'), 'utf8')
  assert.doesNotMatch(groupDetailSrc, /活动概览/)
  assert.doesNotMatch(groupDetailSrc, /按当前账号背包实时核对/)
  const accountModalSrc = fs.readFileSync(path.join(WEB_DIR, 'src/components/AccountModal.vue'), 'utf8')
  const tabsSlice = accountModalSrc.slice(accountModalSrc.indexOf('<NTabs'), accountModalSrc.indexOf('</NTabs>'))
  assert.ok(tabsSlice.indexOf('name="wx_qr"') < tabsSlice.indexOf('name="code"'), 'WeChat login tab should precede Code tab')
  assert.ok(tabsSlice.indexOf('name="qq_qr"') < tabsSlice.indexOf('name="code"'), 'QQ QR tab should precede Code tab')
})
