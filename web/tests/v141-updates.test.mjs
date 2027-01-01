import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => fs.readFileSync(path.join(webRoot, rel), 'utf8')

test('Issue #11: 农场日志筛选包含 activity 宠物旅行与活动日志', () => {
  const filters = read('src/constants/log-filters.ts')
  assert.match(filters, /farm:\s*'farm,friend,close-friend,warehouse,activity,dog,shop'/)
  assert.match(filters, /value:\s*'activity'/)
  assert.match(filters, /value:\s*'宠物旅行自动'/)
  assert.match(filters, /module === 'activity'/)
})

test('Issue #10: 闪耀装扮允许带锁放置，牧场背包批量锁定支持全选与全选闪耀', () => {
  const shine = read('src/components/ranch/RanchShinePanel.vue')
  assert.doesNotMatch(shine, /已锁定，请先在牧场背包解锁/)
  assert.match(shine, /已锁保护/)

  const bag = read('src/components/ranch/RanchBagPanel.vue')
  assert.match(bag, /toggleSelectAllLockable/)
  assert.match(bag, /全选当前/)
  assert.match(bag, /selectAllShineLockable/)
  assert.match(bag, /CAN_BUCKET_CAPACITY/)
})

test('农场概览接入理论时均 farmRate 回退链', () => {
  const dash = read('src/views/Dashboard.vue')
  assert.match(dash, /status\.value\?\.farmRate/)
  assert.match(dash, /理论时均/)
})

test('餐厅独立空间承载全部实服玩法与离线图鉴，农场图鉴工具不再混入餐厅标签', () => {
  const illustrated = read('src/views/Illustrated.vue')
  assert.doesNotMatch(illustrated, /RestaurantCatalogPanel/)
  assert.doesNotMatch(illustrated, /name="restaurant"/)

  const restaurantView = read('src/views/RestaurantIllustrated.vue')
  assert.match(restaurantView, /RestaurantCatalogPanel/)

  const switcher = read('src/components/GameSpaceSwitch.vue')
  assert.match(switcher, /id:\s*'restaurant'/)
  assert.match(switcher, /label:\s*'餐厅'/)

  const sidebar = read('src/components/Sidebar.vue')
  assert.match(sidebar, /餐厅日常/)

  const panel = read('src/components/RestaurantCatalogPanel.vue')
  assert.match(panel, /\/restaurant\/restaurant\.json/)
  assert.match(panel, /餐厅图鉴/)
  assert.doesNotMatch(panel, /离线图鉴 · 8 菜系全量收录|实服|协议|等待适配/)

  const settingsView = read('src/views/Settings.vue')
  assert.match(settingsView, /RestaurantSettingsForm/)
  assert.match(settingsView, /inRestaurant/)

  const rstStore = read('src/stores/restaurant.ts')
  assert.match(rstStore, /\/api\/restaurant\/page/)
  assert.match(rstStore, /\/api\/restaurant\/action/)
  assert.match(rstStore, /\/api\/restaurant\/events\/claim/)

  const dir = read('src/views/activity-center/ActivityDirectoryPage.vue')
  assert.match(dir, /\/api\/activity-center\/restaurant-activities/)
  assert.match(dir, /classifyActivitySpace/)

  const jsonPath = path.join(webRoot, 'public/restaurant/restaurant.json')
  assert.equal(fs.existsSync(jsonPath), true)
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  assert.equal(data.cuisines.length, 8)
  assert.equal(data.dishes.length, 450)
  assert.equal(data.ingredients.length, 78)
  assert.equal(data.levels.length, 100)
  for (const ing of data.ingredients) {
    assert.ok(ing.icon && fs.existsSync(path.join(webRoot, 'public', ing.icon)), `缺少食材图标: ${ing.id} ${ing.name}`)
    assert.ok(!ing.missingImage, `食材不应再标记 missingImage: ${ing.id} ${ing.name}`)
  }
})

test('餐厅商店、详情页自动领奖开关、统一标签顺序与秒级巡查已对齐', () => {
  const rstActivity = read('src/views/RestaurantActivity.vue')
  assert.doesNotMatch(rstActivity, /活动奖励速领/)
  assert.match(rstActivity, /ActivityCenter space="restaurant"/)

  const groupDetail = read('src/views/activity-center/ActivityGroupDetailPage.vue')
  assert.match(groupDetail, /自动领取餐厅活动奖励/)
  assert.match(groupDetail, /restaurant_event_claim/)
  assert.match(groupDetail, /claimEventTask/)

  const autoForm = read('src/components/settings/AutomationSettingsForm.vue')
  assert.doesNotMatch(autoForm, /'restaurant_event_claim'/)
  assert.match(autoForm, /'restaurant_auto_skin'/)

  const rstSettings = read('src/components/settings/RestaurantSettingsForm.vue')
  assert.match(rstSettings, /restaurant_check_min_seconds/)
  assert.match(rstSettings, /restaurant_check_max_seconds/)
  assert.match(rstSettings, /restaurant_friend_check_min_seconds/)
  assert.match(rstSettings, /restaurant_friend_check_max_seconds/)
  assert.match(rstSettings, /restaurant_quiet_enabled/)
  assert.match(rstSettings, /restaurant_quiet_continue_own/)
  assert.match(rstSettings, /restaurant_action_delay_seconds/)
  assert.match(rstSettings, /restaurant_study_delay_seconds/)
  assert.doesNotMatch(rstSettings, /'restaurant_event_claim'/)

  const rstPersonal = read('src/views/RestaurantPersonal.vue')
  const itemsIdx = rstPersonal.indexOf('name="items"')
  const tasksIdx = rstPersonal.indexOf('name="tasks"')
  assert.ok(itemsIdx > 0 && tasksIdx > itemsIdx, '餐厅仓库应在任务与福利之前')

  const rstBuild = read('src/views/RestaurantBuild.vue')
  assert.match(rstBuild, /autoEquipBestSkins/)
  assert.match(rstBuild, /autoPlaceTables/)
  assert.match(rstBuild, /桌椅/)
  assert.doesNotMatch(rstBuild, /layoutSetError/)
  assert.equal((rstBuild.match(/一键换最高分皮肤/g) || []).length, 1, '一键换最高分皮肤按钮不应重复')

  const rstMall = read('src/views/RestaurantMall.vue')
  assert.match(rstMall, /buyMallGoods/)
  assert.match(rstMall, /厨神券/)
  assert.match(rstMall, /时钟/)
  assert.doesNotMatch(rstMall, /金豆豆|点券/)

  const rstOverview = read('src/views/RestaurantOverview.vue')
  assert.match(rstOverview, /class="ov-module ov-module--log"[\s\S]*?<RunLogPanel default-module="restaurant" :max-logs="200"/)
  assert.match(rstOverview, /厨神券/)
  assert.match(rstOverview, /时钟/)
  assert.match(rstOverview, /钻石/)
  assert.doesNotMatch(rstOverview, /金豆豆|label: '点券'|label: '金币'/)

  assert.match(autoForm, /'restaurant_auto_speed_research'/)
  assert.match(autoForm, /'restaurant_auto_trust_check'/)
  assert.match(rstBuild, /RestaurantRoomEditor/)
  assert.match(rstBuild, /房间布置/)
  assert.match(rstPersonal, /rst-bag-toolbar/)
  assert.match(read('src/views/Personal.vue'), /农场仓库/)
  assert.match(read('src/components/BagPanel.vue'), /农场仓库/)
  assert.match(read('src/components/ranch/RanchBagPanel.vue'), /牧场仓库/)

  const routerSrc = read('src/router/index.ts')
  assert.match(routerSrc, /reloadForStaleChunk/)
  assert.match(routerSrc, /router\.onError/)
  assert.match(routerSrc, /vite:preloadError/)

  const friendStoreSrc = read('src/stores/friend.ts')
  assert.match(friendStoreSrc, /interactRequestSequence/)
  assert.match(friendStoreSrc, /reqSeq !== interactRequestSequence/)

  assert.match(rstSettings, /'restaurant_auto_speed_research'/)
  assert.match(rstSettings, /'restaurant_auto_trust_check'/)
  assert.match(rstBuild, /房间布置/)
  assert.doesNotMatch(rstBuild, /rst-beta-badge/)
  const roomEditorSrc = read('src/components/restaurant/RestaurantRoomEditor.vue')
  assert.match(roomEditorSrc, /可视化房间布置/)
  assert.doesNotMatch(roomEditorSrc, /room-beta-badge/)
})
