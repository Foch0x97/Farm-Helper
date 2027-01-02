import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const discountSource = readFileSync(path.resolve(__dirname, '../src/utils/ranch-discount.ts'), 'utf8')
const transpiled = ts.transpileModule(discountSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const mod = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('exports', 'module', transpiled)(mod.exports, mod)
const { formatDiscountLabel } = mod.exports

test('formatDiscountLabel formats valid discounts and rejects invalid/non-discounted prices', () => {
  assert.equal(formatDiscountLabel(10, 8), '8折')
  assert.equal(formatDiscountLabel('100', '75'), '7.5折')
  assert.equal(formatDiscountLabel(20, 10), '5折')
  assert.equal(formatDiscountLabel(10, 10), '')
  assert.equal(formatDiscountLabel(10, 12), '')
  assert.equal(formatDiscountLabel(0, 8), '')
  assert.equal(formatDiscountLabel(10, 0), '')
  assert.equal(formatDiscountLabel(undefined, 8), '')
})

test('RanchMallPanel renders discount badge and strikethrough original price using theme tokens', () => {
  const mall = readFileSync(path.resolve(__dirname, '../src/components/ranch/RanchMallPanel.vue'), 'utf8')
  const shopCss = readFileSync(path.resolve(__dirname, '../src/styles/commerce-shop.css'), 'utf8')
  assert.match(mall, /formatDiscountLabel/)
  assert.match(mall, /goods-price__badge/)
  assert.match(mall, /<del[\s\S]*?class="goods-price__orig"/)
  assert.match(shopCss, /--ui-danger/)
  assert.doesNotMatch(mall, /:global\(\.dark\)\s+\.goods-price/)
})

test('AutomationSettingsForm and Settings wire ranch_market_discount_pinecone and travel_auto_dog_strategy', () => {
  const form = readFileSync(path.resolve(__dirname, '../src/components/settings/AutomationSettingsForm.vue'), 'utf8')
  const travelForm = readFileSync(path.resolve(__dirname, '../src/components/settings/TravelAutoSettings.vue'), 'utf8')
  const settingsView = readFileSync(path.resolve(__dirname, '../src/views/Settings.vue'), 'utf8')
  const store = readFileSync(path.resolve(__dirname, '../src/stores/setting.ts'), 'utf8')

  assert.match(form, /ranch_market_discount_pinecone/)
  assert.match(form, /集市只买折扣松果化肥/)
  assert.match(form, /TravelAutoSettings/)
  assert.match(travelForm, /travel_auto_dog_strategy/)
  assert.match(travelForm, /选宠策略/)
  assert.match(settingsView, /travel_auto_dog_strategy/)
  assert.match(store, /ranch_market_discount_pinecone\?: boolean/)
  assert.match(store, /travel_auto_dog_strategy\?:/)
})
