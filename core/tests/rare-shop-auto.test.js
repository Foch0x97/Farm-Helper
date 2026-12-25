const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createAutomaticSpending } = require('../dist/services/automatic-spending');

test('稀有商店自动购买仅使用金币、按超变图鉴筛选，轮次和每日预算跨调度保留', async () => {
    const settings = { rare_shop_auto_buy: true, rare_shop_only_uncollected: true, rare_shop_daily_gold: 40_000 };
    let ledger = [];
    let nextRefreshTime = 2000;
    let tick;
    let inFlight;
    let online = true;
    const orders = [];
    const spending = createAutomaticSpending({ read: () => ledger, write: rows => { ledger = rows; }, day: () => '2026-12-21' });
    const module = { exports: {} };
    const deps = {
        './automatic-spending': { currentAutomaticSpending: () => spending },
        '../models/store': { getAutomation: () => ({ ...settings }) },
        './illustrated': { getIllustratedSnapshot: async () => ({ mutant: { items: [
            { seedId: 20201, unlocked: false }, { seedId: 20202, unlocked: true }, { seedId: 20203, unlocked: false },
        ] } }) },
        './rare-shop': {
            GOLD_ITEM_ID: 1001,
            getShopInfo: async () => ({ nextRefreshTime, goods: [
                { index: 1, itemId: 20201, remaining: 3, priceId: 1001, price: 30_000 },
                { index: 2, itemId: 20202, remaining: 3, priceId: 1001, price: 1000 },
                { index: 3, itemId: 20203, remaining: 3, priceId: 1004, price: 20 },
            ] }),
            buySlot: async (index, count, offer, canSubmit) => {
                assert.equal(canSubmit(), true);
                orders.push([index, count, offer.nextRefreshTime]);
                return { itemId: offer.itemId, costCount: offer.price };
            },
        },
        './warehouse': { getBag: async () => [{ id: 1001, count: 500_000 }], getBagItems: rows => rows, isItemLocked: () => false },
        '../utils/utils': { getServerTimeSec: () => 1000, log() {} },
    };
    vm.runInNewContext(readFileSync(require.resolve('../dist/services/rare-shop-auto'), 'utf8'), {
        module, exports: module.exports, require: key => deps[key],
    });
    const scheduler = { clear() {}, setIntervalTask: (_name, _interval, task) => { tick = task; } };
    module.exports.startRareShopTimer(scheduler, () => online, work => (inFlight = work()));
    tick();
    await inFlight;
    tick();
    await inFlight;
    nextRefreshTime = 3000;
    tick();
    await inFlight;
    online = false;
    tick();
    await inFlight;
    assert.deepEqual(orders, [[1, 1, 2000]]);
    assert.equal(spending.usage('rare-shop', '1001'), 30_000n);
});

test('稀有商店每日预算为 0（不限）时按档位剩余库存全量购买', async () => {
    const settings = { rare_shop_auto_buy: true, rare_shop_only_uncollected: false, rare_shop_daily_gold: 0 };
    let ledger = [];
    const orders = [];
    const spending = createAutomaticSpending({ read: () => ledger, write: rows => { ledger = rows; }, day: () => '2026-12-25' });
    const module = { exports: {} };
    const deps = {
        './automatic-spending': { currentAutomaticSpending: () => spending },
        '../models/store': { getAutomation: () => ({ ...settings }) },
        './illustrated': { getIllustratedSnapshot: async () => ({ mutant: { items: [] } }) },
        './rare-shop': {
            GOLD_ITEM_ID: 1001,
            getShopInfo: async () => ({ nextRefreshTime: 4000, goods: [
                { index: 1, itemId: 20201, remaining: 5, priceId: 1001, price: 30_000 },
                { index: 2, itemId: 20202, remaining: 2, priceId: 1001, price: 20_000 },
            ] }),
            buySlot: async (index, count, offer, canSubmit) => {
                assert.equal(canSubmit(), true);
                orders.push([index, count, offer.nextRefreshTime]);
                return { itemId: offer.itemId, costCount: offer.price * count };
            },
        },
        './warehouse': { getBag: async () => [{ id: 1001, count: 500_000 }], getBagItems: rows => rows, isItemLocked: () => false },
        '../utils/utils': { getServerTimeSec: () => 1000, log() {} },
    };
    vm.runInNewContext(readFileSync(require.resolve('../dist/services/rare-shop-auto'), 'utf8'), {
        module, exports: module.exports, require: key => deps[key],
    });
    await module.exports.checkRareShop(() => true);
    assert.deepEqual(orders, [[1, 5, 4000], [2, 2, 4000]]);
    assert.equal(spending.usage('rare-shop', '1001'), 190_000n);
});
