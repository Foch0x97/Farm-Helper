const DEMO_AVATAR = '/icon.png'

const DEMO_FURNITURE_CONFIGS = [
  { id: 18010001, furniture_type: '桌椅', score: 56, default_direction: '右下', direction_mask: 15, canDrag: true, place_layer: 1, grid_size: { width: 1, height: 2 } },
  { id: 18020001, furniture_type: '灶台', score: 44, default_direction: '右上', direction_mask: 15, canDrag: true, place_layer: 6, grid_size: { width: 1, height: 1 } },
  { id: 18030001, furniture_type: '出餐台', score: 0, default_direction: '右上', direction_mask: 1, canDrag: false, place_layer: 7, grid_size: { width: 1, height: 1 } },
  { id: 18040001, furniture_type: '地板', score: 0, default_direction: '右上', direction_mask: 1, canDrag: false, place_layer: 4, grid_size: { width: 1, height: 1 } },
  { id: 18050001, furniture_type: '墙纸', score: 0, default_direction: '右上', direction_mask: 3, canDrag: false, place_layer: 2, grid_size: { width: 1, height: 1 } },
  { id: 18060001, furniture_type: '门', score: 0, default_direction: '右上', direction_mask: 1, canDrag: false, place_layer: 3, grid_size: { width: 2, height: 1 } },
  { id: 18070001, furniture_type: '学艺台', score: 0, default_direction: '右上', direction_mask: 1, canDrag: false, place_layer: 6, grid_size: { width: 1, height: 1 } },
  { id: 18080010, furniture_type: '地毯', score: 48, default_direction: '左上', direction_mask: 9, canDrag: true, place_layer: 5, grid_size: { width: 2, height: 1 } },
  { id: 18080019, furniture_type: '地毯', score: 96, default_direction: '右上', direction_mask: 9, canDrag: true, place_layer: 5, grid_size: { width: 2, height: 2 } },
  { id: 18090003, furniture_type: '摆件', score: 62, default_direction: '右上', direction_mask: 9, canDrag: true, place_layer: 1, grid_size: { width: 1, height: 1 } },
  { id: 18090004, furniture_type: '摆件', score: 88, default_direction: '左上', direction_mask: 9, canDrag: true, place_layer: 1, grid_size: { width: 2, height: 1 } },
  { id: 18100014, furniture_type: '墙饰', score: 75, default_direction: '右上', direction_mask: 3, canDrag: true, place_layer: 3, grid_size: { width: 2, height: 1 } },
  { id: 18110001, furniture_type: '招牌', score: 120, default_direction: '右上', direction_mask: 6, canDrag: true, place_layer: 3, grid_size: { width: 2, height: 1 } },
]

const DEMO_LAYOUT_SCHEMES = [
  {
    id: 1,
    name: '单桌布局',
    mapId: 1002,
    slot: 0,
    layout: '10:4:2:1;2:5:5:1;2:5:7:1;2:5:9:1;2:5:11:1;1:8:7:2;1:8:9:2;1:8:11:2;1:11:7:2;1:11:9:2;1:11:11:2',
  },
  {
    id: 2,
    name: '对桌布局',
    mapId: 1002,
    slot: 0,
    layout: '10:4:2:1;2:5:5:1;2:5:7:1;2:5:9:1;2:5:11:1;1:8:7:2;1:8:9:2;1:8:11:2;1:10:7:4;1:10:9:4;1:10:11:4',
  },
  {
    id: 3,
    name: '双桌布局',
    mapId: 1002,
    slot: 0,
    layout: '10:4:2:1;2:5:5:1;2:5:7:1;2:5:9:1;2:5:11:1;1:8:7:2;1:8:8:2;1:8:10:2;1:10:7:4;1:10:8:4;1:10:10:4',
  },
  {
    id: 4,
    name: '大桌布局',
    mapId: 1002,
    slot: 0,
    layout: '10:4:2:1;2:5:5:1;2:5:7:1;2:5:9:1;2:5:11:1;1:8:5:2;1:8:6:2;1:8:7:2;1:10:5:4;1:10:6:4;1:10:7:4',
  },
]

const DEMO_CROPS = [
  { seedId: 20003, plantId: 10003, name: '白萝卜', img: '/game-config/seed_images_named/seed_images/20003.png', phase: '成熟' },
  { seedId: 20007, plantId: 10007, name: '草莓', img: '/game-config/seed_images_named/seed_images/20007.png', phase: '成熟' },
  { seedId: 20015, plantId: 10015, name: '蓝莓', img: '/game-config/seed_images_named/seed_images/20015.png', phase: '生长中' },
  { seedId: 20022, plantId: 10022, name: '向日葵', img: '/game-config/seed_images_named/seed_images/20022.png', phase: '生长中' },
  { seedId: 20031, plantId: 10031, name: '金桔', img: '/game-config/seed_images_named/seed_images/20031.png', phase: '结果期' },
  { seedId: 20042, plantId: 10042, name: '仙桃', img: '/game-config/seed_images_named/seed_images/20042.png', phase: '成熟' },
]

function buildDemoLands(accountIdx: number) {
  const lands: any[] = []
  const now = Math.floor(Date.now() / 1000)
  for (let i = 1; i <= 24; i++) {
    const unlocked = accountIdx === 0 ? true : i <= 18
    const soilLevel = i <= 6 ? 4 : i <= 12 ? 3 : i <= 18 ? 2 : 1
    const crop = DEMO_CROPS[(i + accountIdx * 2) % DEMO_CROPS.length]!
    const isMature = unlocked && (i % 4 === 1 || i % 5 === 0)
    const isEmpty = unlocked && i === 24
    const isDead = unlocked && i === 17 && accountIdx === 0
    const status = !unlocked
      ? 'locked'
      : isEmpty
        ? 'empty'
        : isDead
          ? 'dead'
          : isMature
            ? 'harvestable'
            : 'growing'
    const matureInSec = status === 'growing' ? 180 + (i * 137) % 3400 : 0
    lands.push({
      id: i,
      unlocked,
      level: soilLevel,
      soilLevel,
      landLevel: soilLevel,
      couldUnlock: !unlocked && i === 19,
      couldUpgrade: unlocked && soilLevel < 4 && i % 6 === 0,
      status,
      plantName: status === 'locked' || status === 'empty' ? '' : crop.name,
      seedId: status === 'locked' || status === 'empty' ? 0 : crop.seedId,
      plantId: status === 'locked' || status === 'empty' ? 0 : crop.plantId,
      seedImage: status === 'locked' || status === 'empty' ? '' : crop.img,
      phaseName: status === 'harvestable' ? '已成熟' : status === 'dead' ? '已枯萎' : status === 'empty' ? '空闲' : status === 'locked' ? '未开垦' : crop.phase,
      matureInSec,
      matureAt: matureInSec > 0 ? now + matureInSec : 0,
      needWater: status === 'growing' && i % 6 === 2,
      needWeed: status === 'growing' && i % 7 === 3,
      needBug: status === 'growing' && i % 9 === 4,
      stealable: false,
      season: 1,
      totalSeason: 2,
      leftInorcFertTimes: status === 'growing' ? 1 : 0,
      interactionEffects: [],
    })
  }
  return lands
}

function summarizeLands(lands: any[]) {
  return {
    total: lands.length,
    unlocked: lands.filter(l => l.unlocked).length,
    harvestable: lands.filter(l => l.status === 'harvestable').length,
    growing: lands.filter(l => l.status === 'growing').length,
    empty: lands.filter(l => l.status === 'empty').length,
    dead: lands.filter(l => l.status === 'dead').length,
    needWater: lands.filter(l => l.needWater).length,
    needWeed: lands.filter(l => l.needWeed).length,
    needBug: lands.filter(l => l.needBug).length,
    harvestableInfo: lands.filter(l => l.status === 'harvestable').map(l => ({ id: l.id, name: l.plantName })),
  }
}

function buildDemoRestaurantLayout() {
  return {
    layout_id: 1,
    name: '经典对桌布局',
    active: true,
    has_saved_layout: true,
    last_save_at: Math.floor(Date.now() / 1000) - 3600,
    version: 6,
    furnitures: [
      // 固定设施：大门、学艺台、出餐台（x=6）
      { instance_id: 101, item_id: 18060001, level: 3, placement: { zone_id: 105, position_x: 9, position_y: 2, direction: 1 }, skin: { skin_id: 180600010001 } },
      { instance_id: 102, item_id: 18070001, level: 2, placement: { zone_id: 107, position_x: 4, position_y: 3, direction: 1 }, skin: { skin_id: 180700010001 } },
      { instance_id: 103, item_id: 18030001, level: 3, placement: { zone_id: 103, position_x: 6, position_y: 5, direction: 1 }, skin: { skin_id: 180300010001 } },
      { instance_id: 104, item_id: 18030001, level: 3, placement: { zone_id: 103, position_x: 6, position_y: 6, direction: 1 }, skin: { skin_id: 180300010001 } },
      { instance_id: 105, item_id: 18030001, level: 3, placement: { zone_id: 103, position_x: 6, position_y: 7, direction: 1 }, skin: { skin_id: 180300010001 } },
      // 墙纸与地板表面项
      { instance_id: 106, item_id: 18050001, level: 1, placement: { zone_id: 105, position_x: 3, position_y: 2, direction: 1 }, skin: { skin_id: 180500010001 } },
      { instance_id: 107, item_id: 18040001, level: 1, placement: { zone_id: 102, position_x: 3, position_y: 3, direction: 1 }, skin: { skin_id: 180400010001 } },
      // 厨房 3 座灶台（zone 101）
      { instance_id: 201, item_id: 18020001, level: 5, placement: { zone_id: 101, position_x: 5, position_y: 5, direction: 1 }, skin: { skin_id: 180200010005 } },
      { instance_id: 202, item_id: 18020001, level: 5, placement: { zone_id: 101, position_x: 5, position_y: 7, direction: 1 }, skin: { skin_id: 180200010005 } },
      { instance_id: 203, item_id: 18020001, level: 4, placement: { zone_id: 101, position_x: 5, position_y: 9, direction: 1 }, skin: { skin_id: 180200010001 } },
      // 大厅 6 套桌椅（zone 102，对桌朝向 dir=2 与 dir=4）
      { instance_id: 301, item_id: 18010001, level: 5, placement: { zone_id: 102, position_x: 8, position_y: 6, direction: 2 }, skin: { skin_id: 180100010009 } },
      { instance_id: 302, item_id: 18010001, level: 5, placement: { zone_id: 102, position_x: 10, position_y: 6, direction: 4 }, skin: { skin_id: 180100010009 } },
      { instance_id: 303, item_id: 18010001, level: 5, placement: { zone_id: 102, position_x: 8, position_y: 8, direction: 2 }, skin: { skin_id: 180100010009 } },
      { instance_id: 304, item_id: 18010001, level: 4, placement: { zone_id: 102, position_x: 10, position_y: 8, direction: 4 }, skin: { skin_id: 180100010009 } },
      { instance_id: 305, item_id: 18010001, level: 4, placement: { zone_id: 102, position_x: 8, position_y: 10, direction: 2 }, skin: { skin_id: 180100010010 } },
      { instance_id: 306, item_id: 18010001, level: 4, placement: { zone_id: 102, position_x: 10, position_y: 10, direction: 4 }, skin: { skin_id: 180100010010 } },
      // 地毯、摆件与墙饰
      { instance_id: 401, item_id: 18080019, level: 1, placement: { zone_id: 102, position_x: 9, position_y: 7, direction: 1 }, skin: { skin_id: 0 } },
      { instance_id: 402, item_id: 18090003, level: 1, placement: { zone_id: 102, position_x: 13, position_y: 4, direction: 1 }, skin: { skin_id: 0 } },
      { instance_id: 403, item_id: 18100014, level: 1, placement: { zone_id: 105, position_x: 5, position_y: 2, direction: 1 }, skin: { skin_id: 0 } },
      { instance_id: 404, item_id: 18110001, level: 1, placement: { zone_id: 106, position_x: 2, position_y: 6, direction: 2 }, skin: { skin_id: 0 } },
    ],
    covers: [
      { item_id: 18040001, cell_ids: Array.from({ length: 144 }, (_, idx) => (3 + Math.floor(idx / 12)) * 10000 + (3 + (idx % 12))) },
      { item_id: 18050001, cell_ids: Array.from({ length: 24 }, (_, idx) => 20003 + idx) },
    ],
  }
}

export function createInitialDemoState() {
  const nowSec = Math.floor(Date.now() / 1000)
  const nowMs = Date.now()
  const lands1 = buildDemoLands(0)
  const lands2 = buildDemoLands(1)

  const accounts = [
    {
      id: 'demo-wx-1',
      name: '测试',
      nick: '测试',
      uin: 100001,
      avatar: DEMO_AVATAR,
      platform: 'wx',
      loginSource: 'yyb',
      running: true,
      remark: '测试',
    },
    {
      id: 'demo-qq-2',
      name: '测试 · 备用号',
      nick: '测试',
      uin: 100002,
      avatar: DEMO_AVATAR,
      platform: 'qq',
      loginSource: 'code',
      running: true,
      remark: '测试 · 备用号',
    },
  ]

  const statuses: Record<string, any> = {
    'demo-wx-1': {
      accountId: 'demo-wx-1',
      connection: { connected: true, state: 'connected' },
      status: {
        name: '测试',
        nick: '测试',
        avatarUrl: DEMO_AVATAR,
        level: 128,
        exp: 4862400,
        gold: 18426500,
        coupon: 12840,
        diamond: 3680,
        platform: 'wx',
      },
      levelProgress: { current: 182400, needed: 260000 },
      uptime: 54210,
      operations: { harvest: 142, water: 36, weed: 18, bug: 14, fertilize: 64, steal: 58, help: 31 },
      sessionExpGained: 148200,
      sessionGoldGained: 624800,
      sessionCouponGained: 320,
      nextChecks: { farmRemainSec: 42, friendRemainSec: 118, ranchRemainSec: 65, restaurantRemainSec: 28 },
      limits: {
        steal: { count: 58, max: 300 },
        helpWater: { count: 22, max: 100 },
        helpWeed: { count: 14, max: 100 },
        helpBug: { count: 9, max: 100 },
      },
      preferredSeed: { seedId: 20042, name: '仙桃' },
      bagSummary: { normalFertSec: 43200, organicFertSec: 28800, normalFertHours: 12, organicFertHours: 8, collectionPoints: 18420 },
      petGuard: { active: true, dogName: '拉布拉多', remainSec: 14200, foodDays: 14 },
    },
    'demo-qq-2': {
      accountId: 'demo-qq-2',
      connection: { connected: true, state: 'connected' },
      status: {
        name: '测试',
        nick: '测试',
        avatarUrl: DEMO_AVATAR,
        level: 76,
        exp: 1298000,
        gold: 6482100,
        coupon: 4290,
        diamond: 920,
        platform: 'qq',
      },
      levelProgress: { current: 64200, needed: 110000 },
      uptime: 21840,
      operations: { harvest: 68, water: 19, weed: 9, bug: 7, fertilize: 28, steal: 24, help: 16 },
      sessionExpGained: 58400,
      sessionGoldGained: 214500,
      sessionCouponGained: 140,
      nextChecks: { farmRemainSec: 75, friendRemainSec: 210, ranchRemainSec: 90, restaurantRemainSec: 54 },
      limits: { steal: { count: 24, max: 300 }, helpWater: { count: 11, max: 100 } },
      preferredSeed: { seedId: 20007, name: '草莓' },
      bagSummary: { normalFertSec: 21600, organicFertSec: 10800, normalFertHours: 6, organicFertHours: 3, collectionPoints: 7340 },
      petGuard: { active: false, dogName: '中华田园犬', remainSec: 0, foodDays: 7 },
    },
  }

  const landsByAccount: Record<string, any[]> = {
    'demo-wx-1': lands1,
    'demo-qq-2': lands2,
  }

  const logs: any[] = [
    { ts: nowMs - 240_000, time: new Date(nowMs - 240_000).toTimeString().slice(0, 8), tag: '农场', level: 'info', msg: '巡田完成：收获 6 块成熟作物，补种仙桃 ×6（演示数据）', meta: { module: 'farm', event: 'harvest' } },
    { ts: nowMs - 180_000, time: new Date(nowMs - 180_000).toTimeString().slice(0, 8), tag: '牧场', level: 'info', msg: '牧场巡查完成：收取产物 4 份，补充牧草至 100%', meta: { module: 'ranch', event: 'harvest' } },
    { ts: nowMs - 120_000, time: new Date(nowMs - 120_000).toTimeString().slice(0, 8), tag: '餐厅', level: 'info', msg: '餐厅巡查完成：结账 3 单（美食金币 +4,680，餐厅经验 +920）', meta: { module: 'restaurant', event: 'restaurant_order' } },
    { ts: nowMs - 60_000, time: new Date(nowMs - 60_000).toTimeString().slice(0, 8), tag: '餐厅', level: 'info', msg: '员工按灶台智能配岗核验完成：3 厨师 / 2 服务员 / 1 保安（与 3 座灶台匹配）', meta: { module: 'restaurant', event: 'restaurant_staff' } },
    { ts: nowMs - 20_000, time: new Date(nowMs - 20_000).toTimeString().slice(0, 8), tag: '系统', level: 'info', msg: '在线交互预览已就绪：可自由切换三空间、拖拽房间家具、调整自动控制开关与玻璃材质主题', meta: { module: 'system', event: 'demo_ready' } },
  ]

  const restaurantLayout = buildDemoRestaurantLayout()
  const restaurantInventory = {
    furnitures: [
      { instance_id: 901, item_id: 18010001, level: 1, skin: { skin_id: 180100010001 } },
      { instance_id: 902, item_id: 18010001, level: 1, skin: { skin_id: 180100010001 } },
      { instance_id: 903, item_id: 18020001, level: 1, skin: { skin_id: 180200010001 } },
      { instance_id: 904, item_id: 18080010, level: 1, skin: { skin_id: 0 } },
      { instance_id: 905, item_id: 18090004, level: 1, skin: { skin_id: 0 } },
      { instance_id: 906, item_id: 18100014, level: 1, skin: { skin_id: 0 } },
    ],
    skin_ids: [
      180100010001, 180100010009, 180100010010, 180100010016,
      180200010001, 180200010005, 180200010011,
      180400010001, 180400010005,
      180500010001, 180500010005,
    ],
    owned_by_furniture_type: { 1: 8, 2: 4, 3: 3, 8: 2, 9: 2, 10: 2, 11: 1 },
    limit_by_furniture_type: { 1: 12, 2: 5, 3: 5, 8: 8, 9: 10, 10: 8, 11: 2 },
  }

  const restaurantDishes = [
    { dishId: 1901001, name: '酸辣土豆丝', type: '主餐', cuisineId: 1, cuisineName: '川菜', level: 1, sell: 10, buy: 0, exp: 100, cookSec: 10, diningSec: 25, researchCost: 100, recipeState: 2, proficiency: 1, profCap: 1, unlocked: true, levelUnlocked: true, researchable: false },
    { dishId: 1901015, name: '回锅肉', type: '主餐', cuisineId: 1, cuisineName: '川菜', level: 29, sell: 290, buy: 122, exp: 174, cookSec: 16, diningSec: 25, researchCost: 263900, recipeState: 2, proficiency: 6, profCap: 6, unlocked: true, levelUnlocked: true, researchable: false },
    { dishId: 1901027, name: '毛血旺', type: '主餐', cuisineId: 1, cuisineName: '川菜', level: 53, sell: 592, buy: 235, exp: 280, cookSec: 21, diningSec: 25, researchCost: 2275600, recipeState: 2, proficiency: 14, profCap: 19, unlocked: true, levelUnlocked: true, researchable: false },
    { dishId: 1901029, name: '酸菜鱼', type: '主餐', cuisineId: 1, cuisineName: '川菜', level: 57, sell: 645, buy: 253, exp: 303, cookSec: 21, diningSec: 25, researchCost: 3435400, recipeState: 1, proficiency: 0, profCap: 22, unlocked: false, levelUnlocked: true, researchable: true, researchProgress: { start_at_ms: nowMs - 1200_000, duration_ms: 3600_000, end_at_ms: nowMs + 2400_000 } },
    { dishId: 1900402, name: '冰镇酸梅汤', type: '配餐', cuisineId: 0, cuisineName: '通用', level: 5, sell: 85, buy: 30, exp: 65, cookSec: 8, diningSec: 15, researchCost: 5000, recipeState: 2, proficiency: 5, profCap: 5, unlocked: true, levelUnlocked: true, researchable: false },
    { dishId: 1900410, name: '桂花酒酿丸子', type: '配餐', cuisineId: 0, cuisineName: '通用', level: 35, sell: 240, buy: 92, exp: 140, cookSec: 12, diningSec: 18, researchCost: 120000, recipeState: 2, proficiency: 8, profCap: 10, unlocked: true, levelUnlocked: true, researchable: false },
  ]

  const restaurantState = {
    name: '测试小馆',
    level: 58,
    exp: 142600,
    currentExp: 128000,
    nextExp: 165000,
    cuisineId: 1,
    cuisineName: '川菜',
    currencies: { foodCoin: 864200, chefTicket: 3420, diamond: 3680, clockSeconds: 18400 },
    score: { total_score: 4820, furniture_score: 2680, expansion_score: 400, skin_score: 1740, decor_level: 5, next_decor_level_score: 6000, buffs: [{ type: 1, effect_value: 1500 }, { type: 2, effect_value: 1200 }] },
    expansion: { x: 14, y: 14, count: 2 },
    layout: restaurantLayout,
    inventory: restaurantInventory,
    dishes: restaurantDishes,
    dish_slots: {
      main_slot: [
        { slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1901027, remaining: 38, capacity: 60 },
        { slot_id: 2, unlocked: true, slot_type: 1, dish_id: 1901015, remaining: 52, capacity: 60 },
        { slot_id: 3, unlocked: true, slot_type: 1, dish_id: 1901001, remaining: 44, capacity: 60 },
      ],
      side_slot: [
        { slot_id: 101, unlocked: true, slot_type: 2, dish_id: 1900410, remaining: 29, capacity: 45 },
        { slot_id: 102, unlocked: true, slot_type: 2, dish_id: 1900402, remaining: 40, capacity: 45 },
      ],
    },
    open_orders: [
      { order_id: 8001, place_id: 301, main_dish_id: 1901027, side_dish_id: 1900410, created_at_ms: nowMs - 45_000, checkout_at_ms: nowMs - 5_000 },
      { order_id: 8002, place_id: 302, main_dish_id: 1901015, side_dish_id: 1900402, created_at_ms: nowMs - 15_000, checkout_at_ms: nowMs + 18_000 },
      { order_id: 8003, place_id: 303, main_dish_id: 1901027, side_dish_id: 0, created_at_ms: nowMs - 3_000, checkout_at_ms: 0 },
    ],
    offlineSettlement: {
      offlineSeconds: 7420,
      startedAtMs: nowMs - 7420_000,
      mainSoldCount: 94,
      sideSoldCount: 62,
      coin: 64280,
      exp: 12840,
      hasContent: true,
    },
    staffs: [
      { staff_id: 1, employment_id: 5001, job: 1, can_change_job: true, end_at: nowSec + 24000, profile: { gid: 2001, name: '测试好友 A', avatar_url: DEMO_AVATAR }, buffs: [{ type: 1, grade: 4, effect_value: 400, name: '厨艺精通 +4%', scope_role: 1 }] },
      { staff_id: 2, employment_id: 5002, job: 1, can_change_job: true, end_at: nowSec + 18200, profile: { gid: 2002, name: '测试好友 B', avatar_url: DEMO_AVATAR }, buffs: [{ type: 2, grade: 3, effect_value: 300, name: '火候加速 +3%', scope_role: 1 }] },
      { staff_id: 3, employment_id: 5003, job: 1, can_change_job: true, end_at: nowSec + 15000, profile: { gid: 9001, name: '特级大厨 NPC', avatar_url: DEMO_AVATAR }, buffs: [{ type: 1, grade: 3, effect_value: 300, name: '出餐提速 +3%', scope_role: 1 }] },
      { staff_id: 4, employment_id: 5004, job: 2, can_change_job: true, end_at: nowSec + 21000, profile: { gid: 2003, name: '测试好友 C', avatar_url: DEMO_AVATAR }, buffs: [{ type: 3, grade: 4, effect_value: 400, name: '迎宾收益 +4%', scope_role: 2 }] },
      { staff_id: 5, employment_id: 5005, job: 2, can_change_job: true, end_at: nowSec + 19500, profile: { gid: 2004, name: '测试好友 D', avatar_url: DEMO_AVATAR }, buffs: [{ type: 4, grade: 3, effect_value: 300, name: '结账经验 +3%', scope_role: 2 }] },
      { staff_id: 6, employment_id: 5006, job: 3, can_change_job: true, end_at: nowSec + 26000, profile: { gid: 2005, name: '测试好友 E', avatar_url: DEMO_AVATAR }, buffs: [{ type: 5, grade: 4, effect_value: 400, name: '门禁巡防 +4%', scope_role: 3 }] },
    ],
    studyRecords: [
      {
        dispatch_id: 7101,
        state: 1,
        host_gid: 2002,
        hostName: '测试好友 B',
        dish_id: 1901027,
        dishName: '毛血旺',
        start_at: nowSec - 1800,
        learned_sec: 1800,
        plan_study_sec: 1800,
        expected_proficiency: 2,
        pending_proficiency: 2,
        recall_ready_at: nowSec - 60,
        tuition: { id: 1034, count: 0 },
      },
    ],
    tasksClaimed: new Set<number>(),
    growthClaimed: new Set<string>(),
    mallTabs: [
      {
        slotType: 8,
        label: '餐厅礼包',
        refreshCountdown: 3600 * 6,
        products: [
          {
            goodsId: 9001,
            slotType: 8,
            name: '每日免费美食礼包',
            isFree: true,
            isAvailable: true,
            isOwned: false,
            adOnly: false,
            shareOnly: false,
            insufficientBalance: false,
            unavailableReason: '',
            discountText: '',
            isDiscounted: false,
            price: { id: 1034, count: 0, name: '美食金币', image: '/restaurant/ui/icon_rt_coin.png' },
            discountPrice: null,
            limitType: 1,
            boughtCount: 0,
            limitCount: 1,
            soldOut: false,
            rewards: [{ id: 1034, count: 8000, name: '美食金币', image: '/restaurant/ui/icon_rt_coin.png' }],
          },
          {
            goodsId: 9002,
            slotType: 8,
            name: '大份外卖礼包',
            isFree: false,
            isAvailable: true,
            isOwned: false,
            adOnly: false,
            shareOnly: false,
            insufficientBalance: false,
            unavailableReason: '',
            discountText: '',
            isDiscounted: false,
            price: { id: 1036, count: 120, name: '厨神券', image: '/restaurant/ui/icon_rt_cash.png' },
            discountPrice: null,
            limitType: 1,
            boughtCount: 0,
            limitCount: 5,
            soldOut: false,
            rewards: [{ id: 80043, count: 1, name: '大份外卖', image: '/restaurant/ui/takeout_80043.png' }],
          },
          {
            goodsId: 9003,
            slotType: 8,
            name: '时钟（1小时）',
            isFree: false,
            isAvailable: true,
            isOwned: false,
            adOnly: false,
            shareOnly: false,
            insufficientBalance: false,
            unavailableReason: '',
            discountText: '',
            isDiscounted: false,
            price: { id: 1036, count: 80, name: '厨神券', image: '/restaurant/ui/icon_rt_cash.png' },
            discountPrice: null,
            limitType: 0,
            boughtCount: 0,
            limitCount: 0,
            soldOut: false,
            rewards: [{ id: 1035, count: 3600, name: '时钟', image: '/restaurant/ui/icon_rt_time.png' }],
          },
        ],
      },
      {
        slotType: 9,
        label: '精选特惠',
        refreshCountdown: 3600 * 12,
        products: [
          {
            goodsId: 9101,
            slotType: 9,
            name: '满堂红鲜花礼盒',
            isFree: false,
            isAvailable: true,
            isOwned: false,
            adOnly: false,
            shareOnly: false,
            insufficientBalance: false,
            unavailableReason: '',
            discountText: '8折',
            isDiscounted: true,
            price: { id: 1036, count: 150, name: '厨神券', image: '/restaurant/ui/icon_rt_cash.png' },
            discountPrice: 120,
            limitType: 1,
            boughtCount: 1,
            limitCount: 5,
            soldOut: false,
            rewards: [{ id: 80032, count: 1, name: '满堂红', image: '/restaurant/ui/icon_rt_coin.png' }],
          },
        ],
      },
    ],
  }

  const ranchState = {
    unlocked: true,
    level: 46,
    currentExp: 42800,
    neededExp: 65000,
    currencies: [
      { id: 1007, name: '金券', count: '18420' },
      { id: 1002, name: '点券', count: '12840' },
      { id: 1005, name: '金豆豆', count: '6420' },
      { id: 1008, name: '松果', count: '3260' },
    ],
    experience: { expPerHour: 1860 },
    grass: { current: 260, max: 300, percent: 87 },
    cans: { normalSeconds: 18000, organicSeconds: 9600 },
    facilities: [
      {
        id: 1,
        type: 'coop',
        name: '牧场窝棚',
        level: 8,
        capacity: 6,
        ranch: {
          animals: [
            { id: 'an-1', animalId: 1001, name: '白羽鸡', stage: '生产期', state: 'harvestable', canHarvest: true, mature: true, remainSec: 0, outputCount: 6, grassBlocked: false, shiny: false },
            { id: 'an-2', animalId: 1002, name: '闪耀兔子', stage: '生产期', state: 'producing', canHarvest: false, mature: false, remainSec: 1840, outputCount: 4, grassBlocked: false, shiny: true, colorName: '耀光' },
            { id: 'an-3', animalId: 1003, name: '灰羽鸭', stage: '成长期', state: 'growing', canHarvest: false, mature: false, remainSec: 3620, outputCount: 0, grassBlocked: false, shiny: false },
          ],
        },
      },
      {
        id: 2,
        type: 'shed',
        name: '牧场大棚',
        level: 7,
        capacity: 6,
        ranch: {
          animals: [
            { id: 'an-4', animalId: 2001, name: '奶牛', stage: '生产期', state: 'harvestable', canHarvest: true, mature: true, remainSec: 0, outputCount: 5, grassBlocked: false, shiny: false },
            { id: 'an-5', animalId: 2002, name: '绵羊', stage: '生产期', state: 'producing', canHarvest: false, mature: false, remainSec: 2740, outputCount: 3, grassBlocked: false, shiny: false },
            { id: 'an-6', animalId: 2003, name: '闪耀梅花鹿', stage: '生产期', state: 'harvestable', canHarvest: true, mature: true, remainSec: 0, outputCount: 7, grassBlocked: false, shiny: true, colorName: '璀璨' },
          ],
        },
      },
    ],
    tasks: [
      { id: 1, desc: '收取牧场产物 5 次', progress: 5, totalProgress: 5, isUnlocked: true, isClaimed: false, rewards: [{ id: 1007, name: '金券', count: '600' }] },
      { id: 2, desc: '安抚小动物 3 次', progress: 3, totalProgress: 3, isUnlocked: true, isClaimed: true, rewards: [{ id: 1008, name: '松果', count: '120' }] },
    ],
  }

  const friends = [
    { gid: '2001', uin: 2001, name: '测试好友 A', avatarUrl: DEMO_AVATAR, level: 132, plant: { stealNum: 4, dryNum: 2, weedNum: 1, insectNum: 0 }, canSteal: true, canHelp: true, protectDog: false },
    { gid: '2002', uin: 2002, name: '测试好友 B', avatarUrl: DEMO_AVATAR, level: 118, plant: { stealNum: 2, dryNum: 0, weedNum: 2, insectNum: 1 }, canSteal: true, canHelp: true, protectDog: true },
    { gid: '2003', uin: 2003, name: '测试好友 C', avatarUrl: DEMO_AVATAR, level: 96, plant: { stealNum: 0, dryNum: 3, weedNum: 0, insectNum: 2 }, canSteal: false, canHelp: true, protectDog: false },
    { gid: '2004', uin: 2004, name: '测试好友 D', avatarUrl: DEMO_AVATAR, level: 88, plant: { stealNum: 3, dryNum: 1, weedNum: 1, insectNum: 0 }, canSteal: true, canHelp: true, protectDog: false },
    { gid: '2005', uin: 2005, name: '测试好友 E', avatarUrl: DEMO_AVATAR, level: 141, plant: { stealNum: 0, dryNum: 0, weedNum: 0, insectNum: 0 }, canSteal: false, canHelp: false, protectDog: true },
  ]

  const settings: any = {
    plantingStrategy: 'preferred',
    preferredSeedId: 20042,
    intervals: { farmMin: 30, farmMax: 60, friendMin: 60, friendMax: 120 },
    friendQuietHours: { enabled: true, start: '23:00', end: '07:00' },
    friendStealQuietHours: { enabled: false, start: '00:00', end: '06:00' },
    automation: {
      farm: true,
      farm_push: true,
      farm_auto_illustrated: true,
      task: true,
      sell: true,
      fertilizer: 'smart',
      friend_steal: true,
      friend_help: true,
      friend_bad: false,
      pet_maturity_guard: true,
      pet_auto_feed: true,
      ranch_harvest: true,
      ranch_produce: true,
      ranch_grass: true,
      ranch_clean: true,
      ranch_stroke: true,
      ranch_task: true,
      ranch_daily_benefit: true,
      ranch_shine_research: true,
      ranch_lab_plan: 'illustrated',
      ranch_lab_animals: [1002, 2003],
      ranch_lab_allow_coupon: false,
      ranch_lab_coupon_limit: 1,
      restaurant_enabled: true,
      restaurant_auto_orders: true,
      restaurant_auto_restock: true,
      restaurant_auto_shelf: true,
      restaurant_auto_recycle: false,
      restaurant_dish_strategy: 'exp_efficiency',
      restaurant_shelf_slot_mode: 'all',
      restaurant_auto_clean_trash: true,
      restaurant_auto_hire: true,
      restaurant_hire_hours: 6,
      restaurant_hire_duration_by_grade: false,
      restaurant_hire_allow_no_buff: true,
      restaurant_auto_dismiss: false,
      restaurant_dismiss_min_grade: 2,
      restaurant_auto_claim_wage: true,
      restaurant_auto_trust_check: true,
      restaurant_auto_tasks: true,
      restaurant_auto_events: true,
      restaurant_auto_daily_gift: true,
      restaurant_auto_study: true,
      restaurant_study_speed_mode: true,
      restaurant_auto_friend_interact: true,
      restaurant_coin_budget_enabled: true,
      restaurant_coin_daily_limit: 500000,
      restaurant_coin_reserve: 100000,
      restaurant_auto_buy_takeout: false,
      restaurant_auto_buy_takeout_voucher: true,
      restaurant_auto_buy_takeout_diamond: false,
      restaurant_auto_buy_takeout_limit: 3,
      restaurant_auto_use_takeout: false,
    },
    offlineReminder: { channel: 'webhook', enabled: false, endpoint: '', title: '经典农场助手提醒' },
    plantBlacklistMode: 'blacklist',
    plantBlacklist: [20003],
    friendBlacklist: ['2005'],
    stealBlacklist: ['2002'],
  }

  return {
    role: 'admin' as 'admin' | 'user',
    accounts,
    statuses,
    landsByAccount,
    summarizeLands,
    logs,
    friends,
    ranchState,
    restaurantState,
    restaurantFurnitureConfigs: DEMO_FURNITURE_CONFIGS,
    restaurantLayoutSchemes: DEMO_LAYOUT_SCHEMES,
    settings,
    users: [
      { username: 'admin', role: 'admin', accountLimit: 20, enabled: true, expiresAt: null, platforms: ['wx', 'qq'], createdAt: nowMs - 86400_000 * 30 },
      { username: 'demo-user', role: 'user', accountLimit: 3, enabled: true, expiresAt: nowMs + 86400_000 * 90, platforms: ['wx'], createdAt: nowMs - 86400_000 * 7 },
    ],
    cards: [
      { code: 'DEMO-CARD-0001', days: 30, accountLimit: 3, usedBy: 'demo-user', usedAt: nowMs - 86400_000 * 7, createdAt: nowMs - 86400_000 * 10 },
      { code: 'DEMO-CARD-0002', days: 90, accountLimit: 5, usedBy: '', usedAt: null, createdAt: nowMs - 86400_000 * 2 },
    ],
    notifications: [
      { id: 'n-1', title: '在线预览已就绪', content: '当前页面运行于纯前端模拟环境，所有界面均可自由点击交互（刷新恢复初始状态）。', read: false, createdAt: nowMs - 60_000, level: 'info' },
    ],
  }
}

export type DemoState = ReturnType<typeof createInitialDemoState>
