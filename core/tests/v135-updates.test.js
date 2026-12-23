const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('BigFarmLevel.json covers ranch levels 1 to 90 strictly increasing', () => {
    const levels = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/gameConfig/ranch/BigFarmLevel.json'), 'utf8'));
    assert.equal(levels.length, 90);
    assert.equal(levels[0].level, 1);
    assert.equal(levels[89].level, 90);
    assert.equal(levels[89].exp, 13023100);
    for (let i = 1; i < levels.length; i++) {
        assert.equal(levels[i].level, levels[i - 1].level + 1);
        assert.ok(levels[i].exp > levels[i - 1].exp, `level ${levels[i].level} exp should increase`);
    }
});

test('request-priority paces background classes at 200ms without throttling critical or foreground', () => {
    const rp = require('../dist/utils/request-priority');
    assert.equal(rp.BACKGROUND_PACING_MS, 200);
    assert.equal(rp.isBackgroundPacedClass('farm'), true);
    assert.equal(rp.isBackgroundPacedClass('friend'), true);
    assert.equal(rp.isBackgroundPacedClass('background'), true);
    assert.equal(rp.isBackgroundPacedClass('foreground'), false);
    assert.equal(rp.isBackgroundPacedClass('critical'), false);

    assert.equal(rp.backgroundPacingWaitMs('farm', 1000, 1050), 150);
    assert.equal(rp.backgroundPacingWaitMs('friend', 1000, 1200), 0);
    assert.equal(rp.backgroundPacingWaitMs('foreground', 1000, 1010), 0);
    assert.equal(rp.backgroundPacingWaitMs('critical', 1000, 1010), 0);
});

test('ranch shine recognizes both normal and giant shine adults', () => {
    const { isShineAdult } = require('../dist/services/ranch/shine');
    assert.equal(isShineAdult({
        id: 2060004,
        item_detail: { ranch_product: { shine: { active: 2 }, src_animal_id: 60004, shine_cub_item_id: 67004 } },
    }), true);
    assert.equal(isShineAdult({
        id: 2065004,
        item_detail: { ranch_product: { shine: { active: 2 }, src_animal_id: 60004, shine_cub_item_id: 65004 } },
    }), true);
    assert.equal(isShineAdult({
        id: 2065004,
        item_detail: { ranch_product: { shine: { active: 1 }, src_animal_id: 60004, shine_cub_item_id: 65004 } },
    }), false);
});

test('farm social event cleanup separates non-firework props from fireworks', () => {
    const { getCleanableFarmSocialEventItemIds, buildFarmSocialEventDetails } = require('../dist/services/farm/land-analysis');
    const reply = {
        social_events: [
            { item_id: 5005, visitor_gid: 1, timestamp: 100 },
            { item_id: 6011, visitor_gid: 2, timestamp: 101 },
            { item_id: 6012, visitor_gid: 3, timestamp: 102 },
            { item_id: 6001, visitor_gid: 4, timestamp: 103 },
            { item_id: 6002, visitor_gid: 5, timestamp: 104 },
        ],
    };
    assert.deepEqual(getCleanableFarmSocialEventItemIds(reply), [5005, 6011, 6012]);
    assert.deepEqual(getCleanableFarmSocialEventItemIds(reply, { onlyFireworks: true }), [6001, 6002]);
    assert.deepEqual(getCleanableFarmSocialEventItemIds(reply, { includeFireworks: true }), [5005, 6011, 6012, 6001, 6002]);
    const details = buildFarmSocialEventDetails(reply);
    assert.equal(details.filter((d) => d.isFirework).length, 2);
});

test('bag_smart prioritizes activity seeds, then exp/h, then gold/h and skips inferior bag seeds', () => {
    const { selectBagSmartPlan } = require('../dist/services/farm/planting');
    const bagSeeds = [
        { seedId: 20017, name: '黑布林', count: 5, plantSize: 1 },
        { seedId: 20001, name: '低经验果', count: 10, plantSize: 1 },
        { seedId: 20002, name: '高经验果', count: 4, plantSize: 1 },
    ];
    const shopCandidates = [
        { seedId: 20003, goodsId: 3, price: 100 },
    ];
    const rankings = [
        { seedId: 20017, expPerHour: 10, goldPerHour: 50, profitPerHour: 40 },
        { seedId: 20001, expPerHour: 28, goldPerHour: 100, profitPerHour: 90 },
        { seedId: 20002, expPerHour: 120, goldPerHour: 60, profitPerHour: 50 },
        { seedId: 20003, expPerHour: 81, goldPerHour: 90, profitPerHour: 70 },
    ];
    const plan = selectBagSmartPlan(bagSeeds, shopCandidates, rankings, [20017], { gold: 500 });
    assert.deepEqual(plan.bagSeedIds, [20017, 20002]);
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.skipped[0].seedId, 20001);
    assert.equal(plan.bestShop.seedId, 20003);
});

test('mystery shop policy filters by item type, seed tier, and specific seed ids + insufficient notice', async () => {
    const { evaluateMysteryOffer } = require('../dist/config/mystery-shop-policy');
    const { createMysteryShopAutoState, checkMysteryShopTick, mysteryShopConfigChanged } = require('../dist/services/mystery-shop-auto');

    // 301101 = 黄金虫
    const bugOffer = { reward: { id: 301101, name: '黄金虫', count: 1 }, price: { id: 1001, name: '金币', count: 5000, balance: 10000 } };
    assert.equal(evaluateMysteryOffer(bugOffer, { mystery_shop_buy_types: ['golden_bug'], mystery_shop_allow_gold: true }).eligible, true);
    assert.equal(evaluateMysteryOffer(bugOffer, { mystery_shop_buy_types: ['seed'], mystery_shop_allow_gold: true }).skipBuyReason, 'type_not_allowed');

    assert.equal(mysteryShopConfigChanged(
        { mystery_shop_seed_ids: [20017] },
        { mystery_shop_seed_ids: [20017, 20018] },
    ), true);

    const state = createMysteryShopAutoState();
    const lowBalanceShop = {
        active: true,
        activeTime: 1000,
        expireTime: Date.now() + 3600_000,
        npc: { id: 1, reward: { id: 301101, name: '黄金虫', count: 1 }, price: { id: 1001, name: '金币', count: 5000, balance: 100 } },
    };
    const first = await checkMysteryShopTick({
        getAutomation: () => ({ mystery_shop_auto_buy: true, mystery_shop_buy_types: ['golden_bug'], mystery_shop_allow_gold: true }),
        getShop: async () => lowBalanceShop,
        buy: async () => { throw new Error('should not buy'); },
        state,
    });
    assert.equal(first.bought, false);
    assert.equal(first.push.title, '神秘商人余额不足');
    const second = await checkMysteryShopTick({
        getAutomation: () => ({ mystery_shop_auto_buy: true, mystery_shop_buy_types: ['golden_bug'], mystery_shop_allow_gold: true }),
        getShop: async () => lowBalanceShop,
        buy: async () => { throw new Error('should not buy'); },
        state,
    });
    assert.equal(second.push, undefined);
});

test('qingmei daily seed automation claims once per game day when enabled', async () => {
    const { runQingMeiDailySeedAutomation, resetQingMeiDailySeedState } = require('../dist/services/qingmei-auto');
    resetQingMeiDailySeedState();
    let claims = 0;
    const disabled = await runQingMeiDailySeedAutomation(() => ({ qingmei_auto_daily_seed: false }), () => true);
    assert.equal(disabled.status, 'disabled');

    const first = await runQingMeiDailySeedAutomation(
        () => ({ qingmei_auto_daily_seed: true }),
        () => true,
        {
            getCurrent: async () => ({ dailySeed: { claimed: false } }),
            claim: async () => { claims++; return { rewards: [{ name: '黑布林种子', count: 2 }] }; },
            getDateKey: () => '2026-12-23',
        },
    );
    assert.equal(first.status, 'claimed');
    assert.equal(claims, 1);

    const again = await runQingMeiDailySeedAutomation(
        () => ({ qingmei_auto_daily_seed: true }),
        () => true,
        {
            getCurrent: async () => ({ dailySeed: { claimed: false } }),
            claim: async () => { claims++; return {}; },
            getDateKey: () => '2026-12-23',
        },
    );
    assert.equal(again.status, 'done_today');
    assert.equal(claims, 1);
});

test('rare shop auto treats daily gold budget 0 as unlimited', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/services/rare-shop-auto.ts'), 'utf8');
    assert.ok(src.includes('limits: dailyGoldLimit > 0 ? { \'1001\': dailyGoldLimit } : undefined'));
    assert.ok(!src.includes('每日金币预算为 0，暂不自动购买'));
});
