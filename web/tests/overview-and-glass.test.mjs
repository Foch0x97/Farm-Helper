import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function load(file, dependencies = {}) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(id => dependencies[id], module, module.exports)
  return module.exports
}

const layoutMod = load('../src/composables/useOverviewLayout.ts', { vue: {} })
const palettes = load('../src/ui/theme-palette.ts')

const DEFS = [
  { id: 'hero', label: '账号与资产', defaultSpan: 12, defaultVisible: true },
  { id: 'patrol', label: '下次巡查', defaultSpan: 4, defaultVisible: true },
  { id: 'logs', label: '运行日志', defaultSpan: 8, defaultVisible: true },
  { id: 'career', label: '生涯', defaultSpan: 4, defaultVisible: false },
]

test('overview layout sanitization handles corrupt data, duplicates, invalid spans and new modules', () => {
  const fromNull = layoutMod.sanitizeStoredLayout(null, DEFS)
  assert.deepEqual(fromNull.map(i => [i.id, i.span, i.visible]), [
    ['hero', 12, true],
    ['patrol', 4, true],
    ['logs', 8, true],
    ['career', 4, false],
  ])

  const fromCorrupt = layoutMod.sanitizeStoredLayout([
    { id: 'logs', span: 5, height: 355, visible: true },
    { id: 'logs', span: 12, visible: false },
    { id: 'removed_legacy', span: 4, visible: true },
    { id: 'patrol', span: 99, height: 120, visible: 'bad' },
    { id: 'hero', span: 'oops', height: 999, visible: true },
    null,
  ], DEFS)
  assert.deepEqual(fromCorrupt.map(i => [i.id, i.span, i.height, i.visible]), [
    ['logs', 5, 360, true],
    ['patrol', 12, 180, true],
    ['hero', 12, 760, true],
    ['career', 4, null, false],
  ])
})

test('glass optical token computation clamps ranges and guarantees popover legibility', () => {
  assert.equal(palettes.resolveSurfaceTheme('unknown'), 'frost')
  assert.equal(palettes.resolveSurfaceTheme('mist'), 'frost')
  assert.equal(palettes.resolveSurfaceTheme('sky'), 'sky')
  assert.equal(palettes.resolveSurfaceTheme('slate'), 'slate')
  assert.equal(palettes.resolveBackdropStyle('invalid'), 'mesh')
  assert.equal(palettes.resolveBackdropStyle('grid'), 'grid')
  assert.equal(palettes.resolveBackdropStyle('aurora'), 'aurora')

  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.alpha, 0.25)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.blur, 5)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.sat, 140)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.meshAlpha, 0.9)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.cursorGlowAlpha, 0.6)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.cursorGlowSize, 200)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.refraction, 40)
  assert.equal(palettes.DEFAULT_GLASS_SETTINGS.bgStyle, 'mesh')

  const clamped = palettes.clampGlassSettings({ alpha: -0.2, blur: 99, sat: 500, meshAlpha: -1, cursorGlowAlpha: 2, cursorGlowSize: 1200, refraction: 99, bgStyle: 'bokeh' })
  assert.equal(clamped.alpha, 0)
  assert.equal(clamped.blur, 40)
  assert.equal(clamped.sat, 220)
  assert.equal(clamped.meshAlpha, 0)
  assert.equal(clamped.cursorGlowAlpha, 1)
  assert.equal(clamped.cursorGlowSize, 960)
  assert.equal(clamped.refraction, 40)
  assert.equal(clamped.bgStyle, 'bokeh')

  const vars = palettes.computeGlassVariables('frost', clamped, false)
  assert.equal(vars['--glass-alpha'], '0')
  assert.equal(vars['--glass-t1-alpha'], '0')
  assert.equal(vars['--glass-t2-alpha'], '0')
  assert.equal(vars['--chrome-bg'], vars['--glass-card'])
  assert.equal(vars['--lp-goo-color'], '#ffffff')
  assert.equal(vars['--glass-filter'], 'blur(40px) saturate(220%)')
  assert.equal(vars['--glass-refraction'], '40')
  assert.ok(vars['--glass-chrome-filter'].includes('url(#liquid-glass-edge)'))
  assert.equal(vars['--cursor-glow-alpha'], '1')
  assert.equal(vars['--cursor-glow-size'], '960px')
  assert.ok(Number(vars['--glass-popover-alpha']) >= 0.92, 'modal and popover opacity must be >= 0.92 for crisp legibility')
  assert.equal(vars['--ui-modal-bg'], vars['--glass-elevated'])
  assert.ok(vars['--ui-modal-mask'], 'modal mask token must be emitted')
  assert.equal(vars['--lp-stage-opacity'], vars['--ui-selected-alpha'])

  const std = palettes.computeGlassVariables('frost', palettes.glassPresets.standard, false)
  assert.ok(Number(std['--glass-t2-alpha']) < Number(std['--glass-t1-alpha']))
  assert.ok(Number(std['--glass-t1-alpha']) < Number(std['--ui-selected-alpha']))
  assert.ok(Number(std['--ui-selected-alpha']) < Number(std['--glass-t4-alpha']))
  assert.equal(std['--glass-t4-alpha'], '0.92')
  assert.equal(std['--chrome-bg'], std['--glass-card'])

  const off = palettes.computeGlassVariables('twilight', palettes.glassPresets.off, true)
  assert.equal(off['--glass-filter'], 'none')
  assert.equal(off['--glass-chrome-filter'], 'none')
  assert.equal(off['--glass-alpha'], '1')
})

test('scheme B gooey water-bridge filters, three-blob spring engine, and opaque mobile fill stay wired', () => {
  const filtersSrc = readFileSync(new URL('../src/components/LiquidGlassFilters.vue', import.meta.url), 'utf8')
  assert.match(filtersSrc, /id="liquid-goo-bridge"/)
  assert.match(filtersSrc, /id="liquid-goo-bridge-sm"/)
  assert.match(filtersSrc, /feGaussianBlur/)
  assert.match(filtersSrc, /feColorMatrix/)
  assert.match(filtersSrc, /operator="atop"/)

  const directiveSrc = readFileSync(new URL('../src/directives/liquid-pill.ts', import.meta.url), 'utf8')
  assert.match(directiveSrc, /liquid-pill-blob--lead/)
  assert.match(directiveSrc, /liquid-pill-blob--bridge/)
  assert.match(directiveSrc, /liquid-pill-blob--tail/)
  assert.match(directiveSrc, /stepSpring/)
  assert.match(directiveSrc, /liquid-pill-goo--sm/)

  const styleSrc = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  assert.match(styleSrc, /url\(#liquid-goo-bridge\)/)
  assert.match(styleSrc, /url\(#liquid-goo-bridge-sm\)/)
  assert.match(styleSrc, /\.mobile-bottom-nav\.liquid-pill-host\s*\{[^}]*--lp-goo-color:\s*#ffffff/)
})

test('scheme 4A convex squircle Snell refraction engine math and global directive mounts stay intact', () => {
  const engine = load('../src/utils/liquid-glass-engine.ts')

  // Convex squircle height boundaries and strict monotonicity
  assert.equal(engine.convexSquircleHeight(0), 0)
  assert.equal(engine.convexSquircleHeight(1), 1)
  assert.ok(engine.convexSquircleHeight(0.25) < engine.convexSquircleHeight(0.5))
  assert.ok(engine.convexSquircleHeight(0.5) < engine.convexSquircleHeight(0.85))

  // Analytical rounded-rectangle SDF outward normals are exact unit vectors at corners and edges
  // With hw=100, hh=60, r=20: inner box ends at (80, 40), so (94, 54) is strictly inside the bottom-right corner arc
  const cornerN = engine.exactRoundRectNormal(94, 54, 100, 60, 20)
  assert.ok(Math.abs(Math.hypot(cornerN.ox, cornerN.oy) - 1) < 1e-5)
  assert.ok(cornerN.ox > 0 && cornerN.oy > 0)

  const edgeN = engine.exactRoundRectNormal(0, -58, 100, 60, 20)
  assert.ok(Math.abs(edgeN.ox) < 1e-5 && Math.abs(edgeN.oy + 1) < 1e-5)

  // Snell LUT returns positive peak deflection and clean zero endpoints
  const lut = engine.computeSnellSquircleLut(20, 18, 1.5, 128)
  assert.ok(lut.maxAbs > 0.5)
  assert.equal(lut.lut[0], 0)
  assert.equal(lut.lut[lut.lut.length - 1], 0)

  // Core floating glass surfaces mount v-liquid-glass
  for (const rel of [
    '../src/layouts/DefaultLayout.vue',
    '../src/components/settings/SettingsSaveBar.vue',
    '../src/components/MobileBottomNav.vue',
    '../src/views/Login.vue',
    '../src/components/Sidebar.vue',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.match(src, /v-liquid-glass/, `${rel} must mount v-liquid-glass`)
  }

  const styleSrc = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  assert.match(styleSrc, /\.lg-fresnel-rim/)
})

test('card headers, sticky toolbars, and catalog first columns stay transparent instead of solid white bands', () => {
  const farmPanelSrc = readFileSync(new URL('../src/components/FarmPanel.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(farmPanelSrc, /\.farm-head\s*\{[^}]*--ui-surface-solid/)
  assert.match(farmPanelSrc, /\.farm-head\s*\{[^}]*background:\s*transparent/)

  const configSrc = readFileSync(new URL('../src/views/ConfigManage.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(configSrc, /\.catalog-table\s+td:first-child\s*\{[^}]*--ui-surface-solid/)

  const styleSrc = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  assert.match(styleSrc, /\.panel-sticky\s*\{[^}]*background:\s*transparent/)
})

test('sidebar dropdown stacking stays unbroken, segmented controls use concentric 999px capsules, and space switch is instant', () => {
  const sidebarSrc = readFileSync(new URL('../src/components/Sidebar.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(sidebarSrc, /\.app-sidebar\s*>\s*\*\s*\{[^}]*z-index:\s*1/)

  const switchSrc = readFileSync(new URL('../src/components/GameSpaceSwitch.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(switchSrc, /MIN_HOLD_MS|SPACE_LEAVE_MS|waitForDestination/)

  const pageTabsSrc = readFileSync(new URL('../src/components/PageTabs.vue', import.meta.url), 'utf8')
  assert.match(pageTabsSrc, /\[\[vLiquidPill,\s*'999px'\]\]/)
  assert.match(pageTabsSrc, /\.page-tabs\s*\{[^}]*border-radius:\s*999px/)

  const dashboardSrc = readFileSync(new URL('../src/views/Dashboard.vue', import.meta.url), 'utf8')
  const ranchOverviewSrc = readFileSync(new URL('../src/views/RanchOverview.vue', import.meta.url), 'utf8')
  assert.match(dashboardSrc, /OverviewHeroCard/)
  assert.match(ranchOverviewSrc, /OverviewHeroCard/)
  assert.match(dashboardSrc, /OverviewLayoutTrigger/)
  assert.match(ranchOverviewSrc, /OverviewLayoutTrigger/)
  assert.match(sidebarSrc, /--ui-selected-bg/)

  const themeSrc = readFileSync(new URL('../src/components/ThemeSwitcher.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(themeSrc, /OverviewLayoutPanel|外观与首页/)
  assert.match(themeSrc, /title="外观设置"/)

  const styleSrc = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  assert.match(styleSrc, /\.liquid-pill-host\[data-lp-goo='1'\]\s+\.liquid-pill-goo/)

  const autoSrc = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
  const socialBlock = autoSrc.slice(autoSrc.indexOf(`activeFarmModule === 'social'`), autoSrc.indexOf(`activeFarmModule === 'pet'`))
  assert.match(socialBlock, /friend_close_help_harvest/)
  assert.match(socialBlock, /friend_close_help_plant/)
  assert.match(socialBlock, /close_friend_auto_enabled/)
  assert.match(socialBlock, /FireworkSettings/)

  const petBlock = autoSrc.slice(autoSrc.indexOf(`activeFarmModule === 'pet'`), autoSrc.indexOf(`</template>\n      </div>`))
  assert.match(petBlock, /PetCareAutoSettings/)
  assert.match(petBlock, /TravelAutoSettings/)
  assert.match(autoSrc, /class="auto-grid-3"/)
  assert.match(autoSrc, /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/)

  const menuSrc = readFileSync(new URL('../src/router/menu.ts', import.meta.url), 'utf8')
  assert.match(menuSrc, /label:\s*'农场概览'[\s\S]*?iconImg:\s*'\/nav-icons\/farm-home\.svg'/)
  assert.match(menuSrc, /label:\s*'闪耀装扮'[\s\S]*?iconImg:\s*'\/nav-icons\/ranch-shine\.svg'/)
  assert.match(menuSrc, /label:\s*'牧场图鉴'[\s\S]*?iconImg:\s*'\/nav-icons\/ranch-book\.svg'/)

  const mobileNavSrc = readFileSync(new URL('../src/components/MobileBottomNav.vue', import.meta.url), 'utf8')
  assert.match(mobileNavSrc, /\/nav-icons\/nav-menu\.svg/)
  assert.match(switchSrc, /\/nav-icons\/farm-home\.svg/)
  assert.match(switchSrc, /\/nav-icons\/ranch-home\.svg/)

  const widgetDefsSrc = readFileSync(new URL('../src/composables/overview-widget-defs.ts', import.meta.url), 'utf8')
  assert.match(widgetDefsSrc, /\/nav-icons\/op-log\.svg/)

  for (const svg of ['farm-home.svg', 'nav-menu.svg', 'ranch-book.svg', 'ranch-shine.svg', 'op-log.svg', 'activity-archive.svg', 'activity-lotus.svg', 'activity-shop.svg']) {
    assert.equal(existsSync(new URL(`../public/nav-icons/${svg}`, import.meta.url)), true, `${svg} must exist`)
  }

  const activityCenterSrc = readFileSync(new URL('../src/views/ActivityCenter.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(activityCenterSrc, /\.activity-picker\s*\{/, 'ActivityCenter must not wrap ActivityDirectoryPage in a legacy outer card cage')
  const activityPickerSrc = readFileSync(new URL('../src/views/activity-center/ActivityDirectoryPage.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(activityPickerSrc, /i-carbon-calendar/, 'ActivityDirectoryPage must use illustrated icons rather than monochrome calendar wireframes')

  for (const removed of [
    '../src/components/OverviewActivityCards.vue',
    '../src/components/OverviewInventory.vue',
    '../src/components/SpaceTransition.vue',
    '../src/styles/overview.css',
    '../src/views/TaskCenter.vue',
    '../../core/src/services/qq-login/native.ts',
  ]) {
    assert.equal(existsSync(new URL(removed, import.meta.url)), false, `removed orphan file must stay deleted: ${removed}`)
  }

  // Cross-space Farm/Ranch & glass card unification assertions
  const ranchFriendsSrc = readFileSync(new URL('../src/components/ranch/RanchFriendsPanel.vue', import.meta.url), 'utf8')
  assert.match(ranchFriendsSrc, /panel-sticky/)
  const ranchShineBookSrc = readFileSync(new URL('../src/components/ranch/RanchShineBookPanel.vue', import.meta.url), 'utf8')
  assert.match(ranchShineBookSrc, /var\(--progress-fill\)/)
  assert.match(ranchShineBookSrc, /var\(--glass-card\)/)
  const farmLandCardSrc = readFileSync(new URL('../src/components/FarmLandCard.vue', import.meta.url), 'utf8')
  const ranchAnimalCardSrc = readFileSync(new URL('../src/components/ranch/RanchAnimalCard.vue', import.meta.url), 'utf8')
  assert.match(farmLandCardSrc, /var\(--progress-fill\)/)
  assert.match(ranchAnimalCardSrc, /var\(--progress-fill\)/)
  const friendsSrc = readFileSync(new URL('../src/views/Friends.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(friendsSrc, /farm-card rounded-2xl bg-white/)
  assert.doesNotMatch(dashboardSrc, /class="overview-button"/)
  assert.match(dashboardSrc, /<BaseButton/)

  const launcherSrc = readFileSync(new URL('../../tools/win-launcher/FarmHelperLauncher.cs', import.meta.url), 'utf8')
  assert.match(launcherSrc, /CornerRadius'\s+Value='20'/)
  assert.match(launcherSrc, /surfaceTheme/)
  assert.match(launcherSrc, /twilight/)

  const refreshSrc = readFileSync(new URL('../src/components/ui/RefreshButton.vue', import.meta.url), 'utf8')
  assert.match(refreshSrc, /iconOnly:\s*true/)
  assert.match(styleSrc, /\.segmented-pill\s*>\s*button\s*\{[^}]*height:\s*34px/)
  assert.match(pageTabsSrc, /\.page-tabs-scroll\.is-compact\s+\.page-tabs\s+:deep\(\.page-tab\)\s*\{[^}]*height:\s*34px/)

  const petPanelSrc = readFileSync(new URL('../src/components/PetPanel.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(petPanelSrc, /PetMaturityGuard/)
  assert.match(petPanelSrc, /\/farm\/config\?tab=automation&section=pet/)

  const friendMgmtSrc = readFileSync(new URL('../src/components/FriendManagementPanel.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(friendMgmtSrc, /QuietHoursFields/)
  assert.match(friendMgmtSrc, /\/farm\/config\?tab=strategy/)

  const settingsSrc = readFileSync(new URL('../src/views/Settings.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(settingsSrc, /!key\.startsWith\('pet_'\)/)
  assert.match(settingsSrc, /!key\.startsWith\('winter_wish_'\)/)

  // Large-module unified overview, Scheme B everywhere, query-only tab switch without NProgress, and voucher quota
  assert.equal(layoutMod.MIN_SPAN, 4)
  assert.match(dashboardSrc, /overview-modules\.css/)
  assert.match(ranchOverviewSrc, /overview-modules\.css/)
  assert.doesNotMatch(dashboardSrc, /fert-mini-grid/, 'fertilizer must not be duplicated across two overview cards')

  const pillSrc = readFileSync(new URL('../src/directives/liquid-pill.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(pillSrc, /flowMode === 'elastic'/)
  assert.match(pillSrc, /stepSpring\(state\.tail, state\.targetX, tailK, tailD/)

  const routerSrc = readFileSync(new URL('../src/router/index.ts', import.meta.url), 'utf8')
  assert.match(routerSrc, /isQueryOnlySwitch/)
  assert.match(routerSrc, /if \(!isQueryOnlySwitch\)\s*\r?\n\s*NProgress\.start\(\)/)

  const ranchSrc = readFileSync(new URL('../src/views/Ranch.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(ranchSrc, /:tasks:\$\{taskSub\}/)

  const voucherSrc = readFileSync(new URL('../src/components/settings/PanelVoucherSettings.vue', import.meta.url), 'utf8')
  assert.match(voucherSrc, /panel-voucher-quota/)
  assert.match(voucherSrc, /初始账号额度/)

  assert.doesNotMatch(petPanelSrc, /已获得.*只宠物/)
  const activityDirSrc = readFileSync(new URL('../src/views/activity-center/ActivityDirectoryPage.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(activityDirSrc, /pickerSummary/)

  const layoutSrc = readFileSync(new URL('../src/layouts/DefaultLayout.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(layoutSrc, /offsetHeight\)\s*\+\s*topOffset\s*\+\s*10/, '--sticky-top must not double-count .page-scroll top padding')
  assert.match(layoutSrc, /scrollbar-gutter:\s*stable/, '.page-scroll must reserve scrollbar gutter so tab switches never jerk width')
  assert.match(pillSrc, /pendingAnimate/, 'ResizeObserver must never overwrite a pending animated tab switch')

  const mallSrc = readFileSync(new URL('../src/views/GameMall.vue', import.meta.url), 'utf8')
  assert.match(mallSrc, /key="shop-sub"/)
  assert.match(mallSrc, /key="mall-sub"/)

  const filtersSrc = readFileSync(new URL('../src/components/LiquidGlassFilters.vue', import.meta.url), 'utf8')
  assert.match(filtersSrc, /id="liquid-goo-bridge-wide"/)
  assert.match(pillSrc, /liquid-pill-goo--wide/)
  assert.match(activityDirSrc, /\.past-grid\s*\{/)
  assert.match(activityDirSrc, /\.activity-picker\s+\.ov-module\s*\{[^}]*height:\s*auto/)

  const qqGatewaySrc = readFileSync(new URL('../src/components/settings/QqGatewaySettings.vue', import.meta.url), 'utf8')
  assert.match(qqGatewaySrc, /Docker 伴生容器/)
  assert.match(qqGatewaySrc, /外接 NapCat 网关/)
  assert.match(qqGatewaySrc, /\/api\/settings\/qq-gateway\/test/)
  assert.match(qqGatewaySrc, /v-liquid-pill/)

  const accountModalSrc = readFileSync(new URL('../src/components/AccountModal.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(accountModalSrc, /value="native" disabled/)
})
