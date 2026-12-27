import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const src = readFileSync(path.resolve(__dirname, '../src/utils/travel-automation.ts'), 'utf8')
const { outputText } = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})
const mod = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('exports', 'module', outputText)(mod.exports, mod)
const {
  buildTravelPackPreview,
  formatTravelFoodCities,
  formatTravelFoodPrice,
  formatTravelHours,
  travelToyEffectTag,
} = mod.exports

const mockCatalog = {
  dogs: [
    { id: '90021', name: '护主犬', speed: 500, speedBonus: 5, skillNames: ['导航仪', '不白来'], skillDesc: '', icon: 'icon_petTravel_dog_4' },
  ],
  foods: [
    {
      id: '8010031',
      name: '大鸡腿',
      level: 3,
      travelMinutes: 240,
      placeMax: 9,
      rarity: 1,
      icon: 'img_petTrevelIcon_food8',
      desc: '',
      currencyId: '1001',
      currency: '金币',
      price: 10000,
      goodsId: '30009',
      oneBuyCount: 99,
      cityWeights: [
        { cityId: '4010301', cityName: '广元', weight: 70 },
        { cityId: '4010302', cityName: '南充', weight: 30 },
      ],
    },
  ],
  toys: [
    { id: '70110008', name: '火把', toyType: '普通玩具', rarity: 4, icon: 'img_petTrevelIcon_play4', desc: '', eventWeights: {}, isCollectionBoost: false },
    { id: '70110000', name: '绣花', toyType: '特殊玩具', rarity: 4, icon: 'img_petTrevelIcon_play5', desc: '', eventWeights: {}, isCollectionBoost: true },
  ],
  cities: [],
  collections: [],
}

test('travel-automation UI helpers format duration, price, cities, toy effects, and live recipe preview', () => {
  assert.equal(formatTravelHours(1), '4 小时')
  assert.equal(formatTravelHours(3), '12 小时')
  assert.equal(formatTravelHours(99), '36 小时')
  assert.equal(formatTravelFoodPrice({ price: 10000, currency: '金币' }), '1万金币')
  assert.equal(formatTravelFoodPrice({ price: 20, currency: '钻石' }), '20钻石')
  assert.equal(formatTravelFoodCities(mockCatalog.foods[0]), '广元 / 南充')
  assert.equal(travelToyEffectTag(mockCatalog.toys[0]), 'A 城独占事件 +100')
  assert.equal(travelToyEffectTag(mockCatalog.toys[1]), '文创藏品概率提升')

  const preview = buildTravelPackPreview({
    travel_auto_dog_strategy: 'priority',
    travel_auto_dog_priority: ['90021'],
    travel_auto_dog_strict: true,
    travel_auto_guard_swap: true,
    travel_auto_guard_protect_min: 30,
    travel_auto_food_strategy: 'priority',
    travel_auto_food_priority: ['8010031'],
    travel_auto_food_count: 3,
    travel_auto_food_shortage: 'downgrade',
    travel_auto_buy_food: true,
    travel_auto_toy_strategy: 'none',
  }, mockCatalog)

  assert.equal(preview.dogLabel, '护主犬')
  assert.match(preview.dogSub, /仅限列表/)
  assert.match(preview.dogSub, /30m 保护/)
  assert.equal(preview.foodLabel, '大鸡腿 ×3')
  assert.match(preview.foodSub, /基础 12 小时/)
  assert.match(preview.foodSub, /广元 \/ 南充/)
  assert.match(preview.foodSub, /不足降级/)
  assert.equal(preview.toyLabel, '不携带玩具')
})

test('TravelAutoSettings and PetTravelPanel wire auto-pack controls and deep-link quick entry', () => {
  const autoUi = readFileSync(path.resolve(__dirname, '../src/components/settings/TravelAutoSettings.vue'), 'utf8')
  const travelPanel = readFileSync(path.resolve(__dirname, '../src/components/PetTravelPanel.vue'), 'utf8')
  const form = readFileSync(path.resolve(__dirname, '../src/components/settings/AutomationSettingsForm.vue'), 'utf8')

  assert.match(autoUi, /\/api\/config\/travel-catalog/)
  assert.match(autoUi, /travel_auto_food_count/)
  assert.match(autoUi, /travel_auto_toy_reserve/)
  assert.match(autoUi, /travel_auto_guard_protect_min/)
  assert.match(autoUi, /下次出发配方预览/)
  assert.match(travelPanel, /宠物托管设置/)
  assert.match(travelPanel, /\/farm\/config\?tab=automation&section=pet/)
  assert.match(form, /'travel':\s*'pet'/)
  assert.match(form, /route\.query\.section/)
})
