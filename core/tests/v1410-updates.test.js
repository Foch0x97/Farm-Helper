const test = require('node:test');
const assert = require('node:assert/strict');

test('餐厅爆单计划按 groups 双轨映射免费/进阶奖励，不被顶层 legacy tiers 覆盖', () => {
    const { growthFundsFromReply } = require('../dist/services/restaurant/service');
    const funds = growthFundsFromReply({
        activities: [{
            activity: { activity_id: 222, name: '爆单计划', begin_time: 1, end_time: 2 },
            growth_fund: {
                unlocked: false,
                level: 0,
                score: 30,
                tiers: [
                    { tier_id: 1, group_id: 1, state: 2, reached: true, reward: [{ id: 1036, count: 50 }] },
                    { tier_id: 2, group_id: 1, state: 2, reached: true, reward: [{ id: 80041, count: 1 }] },
                ],
                groups: [
                    {
                        group_id: 1,
                        unlocked: true,
                        level: 3,
                        tiers: [
                            { tier_id: 1, group_id: 1, state: 2, reached: true, reward: [{ id: 1036, count: 50 }] },
                            { tier_id: 2, group_id: 1, state: 3, reached: true, free_claimed: true, reward: [{ id: 80041, count: 1 }] },
                        ],
                    },
                    {
                        group_id: 2,
                        unlocked: false,
                        tiers: [
                            { tier_id: 1, group_id: 2, state: 1, reward: [{ id: 101673, count: 1 }] },
                            { tier_id: 2, group_id: 2, state: 1, reward: [{ id: 6022, count: 1 }] },
                        ],
                    },
                ],
            },
        }],
    });
    assert.equal(funds.length, 1);
    const gf = funds[0];
    assert.equal(gf.level, 3);
    assert.equal(gf.unlocked, false);
    assert.equal(gf.tiers.length, 2);
    assert.deepEqual(gf.tiers[0].freeRewards.map(r => [r.id, r.count]), [[1036, 50]]);
    assert.deepEqual(gf.tiers[0].rewards.map(r => [r.id, r.count]), [[101673, 1]]);
    assert.equal(gf.tiers[0].freeCanClaim, true);
    assert.equal(gf.tiers[0].paidCanClaim, false);
    assert.equal(gf.tiers[0].claimable, true);
    assert.equal(gf.tiers[1].freeClaimed, true);
    assert.equal(gf.tiers[1].claimable, false);
});

test('餐厅配餐按餐厅等级判断解锁状态而非 recipe_state', () => {
    const { decorateDish, cfg } = require('../dist/services/restaurant/service');
    const sideDish = cfg.dishes.find(d => d.dish_type === '配餐');
    assert.ok(sideDish, '配置中应存在配餐');
    const locked = decorateDish(sideDish, undefined, 0);
    assert.equal(locked.levelUnlocked, false);
    assert.equal(locked.recipeState, 3);
    const unlocked = decorateDish(sideDish, undefined, 99);
    assert.equal(unlocked.levelUnlocked, true);
    assert.equal(unlocked.recipeState, 2);
});

test('餐厅离线结算摘要正确解析非空结算并过滤全零数据', () => {
    const { mapOfflineSettlement } = require('../dist/services/restaurant/service');
    assert.equal(mapOfflineSettlement({ offline_seconds: 0, main_sold_count: 0, side_sold_count: 0, coin: 0, exp: 0 }), null);
    const parsed = mapOfflineSettlement({
        offline_seconds: 3660,
        started_at_ms: 1700000000000,
        main_sold_count: 12,
        side_sold_count: 5,
        coin: 4800,
        exp: 320,
    });
    assert.deepEqual(parsed, {
        offlineSeconds: 3660,
        startedAtMs: 1700000000000,
        mainSoldCount: 12,
        sideSoldCount: 5,
        coin: 4800,
        exp: 320,
    });
});

test('餐厅自动上架与换菜支持单槽最优模式与无损换菜判定', () => {
    const { planShelfKind } = require('../dist/services/restaurant/auto-shelf');
    const dishA = { dishId: 101, kind: 1, name: '初级菜', requiredLevel: 1, exp: 10, buyPrice: 10, sellPrice: 20, profit: 10 };
    const dishB = { dishId: 102, kind: 1, name: '高级菜', requiredLevel: 5, exp: 50, buyPrice: 30, sellPrice: 90, profit: 60 };
    const dishById = new Map([[101, dishA], [102, dishB]]);

    // single_best 模式：1 号槽已有最优菜，2 号空槽保持留空不填
    const singlePlan = planShelfKind({
        kind: 1,
        slots: [
            { slotId: 1, kind: 1, unlocked: true, dishId: 102, remaining: 50, capacity: 100 },
            { slotId: 2, kind: 1, unlocked: true, dishId: 0, remaining: 0, capacity: 100 },
        ],
        candidates: [dishA, dishB],
        occupied: new Set([102]),
        strategy: 'profit',
        fallbackStrategy: 'profit',
        preferredId: 0,
        allowStockLoss: true,
        slotMode: 'single_best',
    }, dishById);
    assert.equal(singlePlan, null);

    // all 模式：2 号空槽自动上架次优菜
    const allPlan = planShelfKind({
        kind: 1,
        slots: [
            { slotId: 1, kind: 1, unlocked: true, dishId: 102, remaining: 50, capacity: 100 },
            { slotId: 2, kind: 1, unlocked: true, dishId: 0, remaining: 0, capacity: 100 },
        ],
        candidates: [dishA, dishB],
        occupied: new Set([102]),
        strategy: 'profit',
        fallbackStrategy: 'profit',
        preferredId: 0,
        allowStockLoss: false,
        slotMode: 'all',
    }, dishById);
    assert.ok(allPlan);
    assert.equal(allPlan.slotId, 2);
    assert.equal(allPlan.toDishId, 101);

    // 有未售库存且未开启回收/允许损耗时不替换，开启后替换为更高收益菜
    const blockedReplace = planShelfKind({
        kind: 1,
        slots: [{ slotId: 1, kind: 1, unlocked: true, dishId: 101, remaining: 10, capacity: 100 }],
        candidates: [dishA, dishB],
        occupied: new Set([101]),
        strategy: 'profit',
        fallbackStrategy: 'profit',
        preferredId: 0,
        allowStockLoss: false,
        slotMode: 'all',
    }, dishById);
    assert.equal(blockedReplace, null);

    const allowedReplace = planShelfKind({
        kind: 1,
        slots: [{ slotId: 1, kind: 1, unlocked: true, dishId: 101, remaining: 10, capacity: 100 }],
        candidates: [dishA, dishB],
        occupied: new Set([101]),
        strategy: 'profit',
        fallbackStrategy: 'profit',
        preferredId: 0,
        allowStockLoss: true,
        slotMode: 'all',
    }, dishById);
    assert.ok(allowedReplace);
    assert.equal(allowedReplace.fromDishId, 101);
    assert.equal(allowedReplace.toDishId, 102);
});

test('餐厅新增配置项归一化与持久化校验', () => {
    const { normalizeRestaurantSetting } = require('../dist/config/restaurant-automation');
    const { DEFAULT_ACCOUNT_CONFIG, mergeAccountConfigPatch } = require('../dist/models/store/shared-state');

    assert.equal(normalizeRestaurantSetting('restaurant_auto_clean_trash', true), true);
    assert.equal(normalizeRestaurantSetting('restaurant_dish_strategy', 'exp'), 'exp');
    assert.equal(normalizeRestaurantSetting('restaurant_shelf_slot_mode', 'single_best'), 'single_best');
    assert.equal(normalizeRestaurantSetting('restaurant_coin_daily_limit', 5000), 5000);
    assert.equal(normalizeRestaurantSetting('restaurant_auto_buy_takeout_count', 3), 3);
    assert.throws(() => normalizeRestaurantSetting('restaurant_coin_reserve', -1), /非负整数/);
    assert.throws(() => normalizeRestaurantSetting('restaurant_shelf_slot_mode', 'invalid'), /槽位上架模式/);
    assert.throws(() => normalizeRestaurantSetting('restaurant_auto_buy_takeout_count', 25), /1–20/);

    const cfg = JSON.parse(JSON.stringify(DEFAULT_ACCOUNT_CONFIG));
    mergeAccountConfigPatch(cfg, {
        automation: {
            restaurant_auto_clean_trash: false,
            restaurant_auto_shelf: true,
            restaurant_auto_recycle: true,
            restaurant_shelf_slot_mode: 'single_best',
            restaurant_coin_budget_enabled: true,
            restaurant_coin_daily_limit: 8000,
            restaurant_coin_reserve: 2000,
            restaurant_auto_buy_takeout: true,
            restaurant_auto_buy_takeout_count: 2,
        },
    });
    assert.equal(cfg.automation.restaurant_auto_clean_trash, false);
    assert.equal(cfg.automation.restaurant_auto_shelf, true);
    assert.equal(cfg.automation.restaurant_auto_recycle, true);
    assert.equal(cfg.automation.restaurant_shelf_slot_mode, 'single_best');
    assert.equal(cfg.automation.restaurant_coin_daily_limit, 8000);
    assert.equal(cfg.automation.restaurant_auto_buy_takeout_count, 2);
});

test('牧场自动培育闪耀幼崽与极曜图鉴选型与点券上限校验', () => {
    const { normalizeRanchSetting } = require('../dist/config/ranch-automation');
    const { usableLabCount, selectLabAutoAnimal, isLabBookTargetComplete } = require('../dist/services/ranch/lab');
    const { shineCandidates } = require('../dist/config/ranch-shine');

    assert.equal(normalizeRanchSetting('ranch_lab_plan', 'illustrated'), 'illustrated');
    assert.equal(normalizeRanchSetting('ranch_lab_coupon_limit', 2), 2);
    assert.deepEqual(normalizeRanchSetting('ranch_lab_animals', [60003, 60002]), [60002, 60003]);
    assert.throws(() => normalizeRanchSetting('ranch_lab_coupon_limit', 5), /0–3/);

    const lab = { pineconeRemaining: 0, couponRemaining: 3, info: { coupon_used: 1 } };
    assert.equal(usableLabCount(lab, false, 3), 0);
    assert.equal(usableLabCount(lab, true, 2), 1);
    assert.equal(usableLabCount(lab, true, 1), 0);

    const duckProd = shineCandidates.find(c => c.animalId === 60002).config.product_item.id;
    const gooseProd = shineCandidates.find(c => c.animalId === 60003).config.product_item.id;
    const shineBook = {
        entries: [
            { id: duckProd, colors: [{ tier: 5 }, { tier: 5 }, { tier: 5 }, { tier: 5 }, { tier: 5 }] },
            { id: gooseProd, colors: [{ tier: 5 }, { tier: 2 }, { tier: 1 }, { tier: 5 }, { tier: 5 }] },
        ],
    };
    const labAnimals = [
        { id: 60002, name: '鸭', available: true, requiredLevel: 3 },
        { id: 60003, name: '鹅', available: true, requiredLevel: 9 },
    ];
    assert.equal(isLabBookTargetComplete({ ranch_lab_plan: 'illustrated', ranch_lab_animals: [60002] }, shineBook), true);
    assert.equal(isLabBookTargetComplete({ ranch_lab_plan: 'illustrated', ranch_lab_animals: [60002, 60003] }, shineBook), false);

    const pick = selectLabAutoAnimal({ ranch_lab_plan: 'illustrated', ranch_lab_animals: [60002, 60003] }, labAnimals, shineBook);
    assert.equal(pick.target?.id, 60003);
    assert.equal(pick.need?.minTier, 1);
    assert.equal(pick.need?.tierGap, 7);

    const fixedPick = selectLabAutoAnimal({ ranch_lab_plan: 'fixed', ranch_lab_animal: 60002 }, labAnimals, shineBook);
    assert.equal(fixedPick.target?.id, 60002);
});

test('手游助手设备 Cookie 确定性生成与 DoH 不可用 IP 过滤', () => {
    const { buildGameAssistDeviceCookies, SYZS_CLIENT_UA, SYZS_CLIENT_VERSION } = require('../dist/services/wx-login/channels/gameassist');
    const { isUnusableIp } = require('../dist/services/wx-login/channels/doh');

    const guid = 'aaaaaaaa000040008000000000000001';
    const qimei = 'cccccccccccccccccccccccc3000cccc';
    const a = buildGameAssistDeviceCookies(guid, qimei);
    const b = buildGameAssistDeviceCookies(guid.toUpperCase(), qimei);
    assert.deepEqual(a, b);
    assert.match(a['yybClient-id'], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.match(a.nutty_uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(a._qimei_uuid42.length, 42);
    assert.equal(a._qimei_fingerprint.length, 32);
    assert.equal(a._qimei_h38.length, 38);
    assert.equal(a.androws_version, SYZS_CLIENT_VERSION);
    assert.ok(SYZS_CLIENT_UA.includes(`SYZSAppClient/${SYZS_CLIENT_VERSION}`));

    assert.equal(isUnusableIp('0.0.0.0'), true);
    assert.equal(isUnusableIp('0.0.0.1'), true);
    assert.equal(isUnusableIp('::'), true);
    assert.equal(isUnusableIp('198.18.0.1'), true);
    assert.equal(isUnusableIp('127.0.0.1'), false);
    assert.equal(isUnusableIp('119.29.29.29'), false);
});

test('餐厅自动雇佣按灶台硬上限、自动无损调岗与同类增益去重智能排班', () => {
    const {
        countRestaurantStoves,
        computeHireRoleTargets,
        planStaffRoleRebalance,
        collectActiveBuffsByType,
        scoreCandidateForJob,
    } = require('../dist/services/restaurant/automation');

    const restaurant2Stoves = {
        layout: {
            furnitures: [
                { item_id: 18020001 },
                { item_id: 18020001 },
                { item_id: 18010001 },
            ],
        },
    };
    assert.equal(countRestaurantStoves(restaurant2Stoves), 2);

    // 2 灶台、5 名额：精确目标 2 厨师 + 2 服务员 + 1 保安
    const targets5 = computeHireRoleTargets({
        employer_state: { max_staffs: 5, staffs: [], quotas: [{ job: 1, max: 0 }, { job: 2, max: 0 }, { job: 3, max: 1 }] },
    }, restaurant2Stoves);
    assert.deepEqual(targets5, { 1: 2, 2: 2, 3: 1, stoveCount: 2 });

    // 店里被旧逻辑雇成 4 个厨师（2 灶台、4 名额，目标 2 厨师 + 1 服务员 + 1 保安）：自动把多余 2 名厨师无损调岗
    const moves = planStaffRoleRebalance({
        employer_state: {
            max_staffs: 4,
            quotas: [{ job: 1, max: 0 }, { job: 2, max: 0 }, { job: 3, max: 1 }],
            staffs: [
                { employment_id: 101, job: 1, can_change_job: true, profile: { name: '厨师A' }, buffs: [{ scope_role: 1, grade: 3, effect_value: 300 }] },
                { employment_id: 102, job: 1, can_change_job: true, profile: { name: '厨师B' }, buffs: [{ scope_role: 1, grade: 2, effect_value: 200 }] },
                { employment_id: 103, job: 1, can_change_job: true, profile: { name: '服务特长C' }, buffs: [{ scope_role: 2, grade: 3, effect_value: 300 }] },
                { employment_id: 104, job: 1, can_change_job: true, profile: { name: '保安特长D' }, buffs: [{ scope_role: 3, grade: 3, effect_value: 300 }] },
            ],
        },
    }, restaurant2Stoves);
    assert.equal(moves.length, 2);
    assert.deepEqual(
        moves.map(m => [m.employmentId, m.from, m.to]).sort((a, b) => a[0] - b[0]),
        [[103, 1, 2], [104, 1, 3]],
        '应优先保留厨师特长员工，将多余厨师按特长精准调去服务员与保安',
    );

    // 同类增益去重：已有 type=1 品阶 3 时，能补新类型 type=4 的好友应高于重复 type=1 品阶 2 的好友
    const active = collectActiveBuffsByType({
        active_buffs: [{ type: 1, grade: 3, effect_value: 300, scope_role: 0 }],
        employer_state: { staffs: [] },
    });
    const dupScore = scoreCandidateForJob({ target: { source: 2 }, buffs: [{ type: 1, grade: 2, effect_value: 200, scope_role: 0 }] }, 2, active).score;
    const newTypeScore = scoreCandidateForJob({ target: { source: 2 }, buffs: [{ type: 4, grade: 2, effect_value: 200, scope_role: 0 }] }, 2, active).score;
    assert.ok(newTypeScore > dupScore, '补新特长类型的候选人得分应高于重复已有特长的候选人');
});

test('v1.4.10: 餐厅布局变更规范化完整保留家具朝向、区域、皮肤与墙地铺装 covers', () => {
    const { normalizeLayoutChangePayload } = require('../dist/services/restaurant/actions');
    const normalized = normalizeLayoutChangePayload({
        added: [
            {
                item_id: 18010001,
                placement: { zone_id: 102, position_x: 10, position_y: 7, direction: 4 },
                skin: { skin_id: 180100010009 },
            },
        ],
        updated: [
            {
                instanceId: 88,
                itemId: 18100014,
                pos: { zoneId: 106, x: 2, y: 6, direction: 2 },
            },
        ],
        removed_instance_ids: [12, 0, '15'],
        covers: [
            { item_id: 180400010005, cell_ids: [30003, 30004] },
            { item_id: 0, cell_ids: [30005] },
        ],
    });
    assert.equal(normalized.added.length, 1);
    assert.deepEqual(normalized.added[0].placement, { zone_id: 102, position_x: 10, position_y: 7, direction: 4 });
    assert.deepEqual(normalized.added[0].skin, { skin_id: 180100010009 });
    assert.equal(normalized.updated.length, 1);
    assert.equal(normalized.updated[0].instance_id, 88);
    assert.deepEqual(normalized.updated[0].placement, { zone_id: 106, position_x: 2, position_y: 6, direction: 2 });
    assert.deepEqual(normalized.removed_instance_ids, [12, 15]);
    assert.deepEqual(normalized.covers, [{ item_id: 180400010005, cell_ids: [30003, 30004] }]);
});
