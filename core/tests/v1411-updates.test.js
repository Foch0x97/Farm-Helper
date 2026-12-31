const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { TsdkRuntime, TSDK_VERSION, TSDK_SHA256 } = require('../dist/utils/tsdk-runtime');
const {
    planShelfKind,
    findPendingReplacementSlotIds,
    selectRestockSlotIds,
    compareRestockSlotPriority,
} = require('../dist/services/restaurant/auto-shelf');
const {
    normalizeLedgerPushIntervalMinutes,
    DEFAULT_LEDGER_PUSH_INTERVAL_MINUTES,
} = require('../dist/config/notification-types');
const { normalizeRestaurantSetting } = require('../dist/config/restaurant-automation');

test('ACEVM task format executes in host interpreter and QQ TSDK matches v3.9.0.1798627191', () => {
    assert.equal(TSDK_VERSION, 'v3.9.0.1798627191');
    assert.equal(TSDK_SHA256, 'dcd8dae1247aa7f878dee6d0948bc85a2e3525804d2dbf54ad691454511ab34d');

    const runtime = new TsdkRuntime({ dataDir: path.join(os.tmpdir(), 'farm-acevm-exec-test'), platform: 'qq' });
    runtime.memory = new WebAssembly.Memory({ initial: 2 });
    const view = new Uint8Array(runtime.memory.buffer);
    const task = Buffer.from(JSON.stringify({ opcode: 'IA4', strict: 0, constants: { base: [], fixture: {} } }));
    try {
        view.set(task, 64);
        view[64 + task.length] = 0;
        assert.equal(runtime.createImports().a.e(64), 1);
        const diag = runtime.getDiagnostics();
        assert.equal(diag.lastUnsupportedAceVmTaskHash, crypto.createHash('sha256').update(task).digest('hex'));
        assert.equal(diag.lastUnsupportedAceVmTaskBytes, task.length);
        assert.equal(diag.lastUnsupportedAceVmTaskReadFailed, false);
    } finally {
        runtime.destroy();
    }
});

test('QQ SyncAll friend discovery verifies newly authorized friends via GetGameFriends without calling GetAll', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevState = network.getUserState;
    const prevGids = store.getKnownFriendGids();
    const methods = [];
    try {
        CONFIG.platform = 'qq';
        network.getUserState = () => ({ gid: 10001, globalSceneId: 1 });
        network.sendMsgAsync = async (service, method, body) => {
            methods.push(method);
            if (method === 'GetAll') throw new Error('QQ 平台不应调用 GetAll');
            if (method === 'SyncAll') {
                const SyncAllReplyType = types.SyncAllReply || types.SyncAllFriendsReply;
                return {
                    body: SyncAllReplyType.encode({
                        game_friends: [{ gid: 20003, name: '已有好友' }],
                        recommended_friends: [
                            { gid: 20002, name: '新授权好友', level: 12 },
                            { gid: 20004, name: '未校验好友' },
                        ],
                    }).finish(),
                };
            }
            if (method === 'GetGameFriends') {
                const req = types.GetGameFriendsRequest.decode(body);
                const gids = (req.gids || []).map(Number);
                const rows = [];
                if (gids.includes(20002)) rows.push({ gid: 20002, name: '新授权好友', level: 12 });
                if (gids.includes(20003)) rows.push({ gid: 20003, name: '已有好友' });
                return { body: types.GetAllFriendsReply.encode({ game_friends: rows }).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        store.applyConfigSnapshot({ knownFriendGids: [] }, { persist: false });
        delete require.cache[require.resolve('../dist/services/friend/gid-manager')];
        const gidManager = require('../dist/services/friend/gid-manager');
        const added = await gidManager.discoverQqFriendsFromSyncAll();
        assert.deepEqual(added.sort(), [20002, 20003]);
        assert.ok(methods.includes('GetGameFriends'));
        assert.ok(!methods.includes('GetAll'));
        assert.deepEqual(await gidManager.discoverQqFriendsFromSyncAll(), []);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevState;
        store.applyConfigSnapshot({ knownFriendGids: prevGids }, { persist: false });
        delete require.cache[require.resolve('../dist/services/friend/gid-manager')];
    }
});

test('free starter dish blocks invalid RecycleDish locally and exposes recyclable=false', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const service = require('../dist/services/restaurant/service');
    const free = service.decorateDish({ dish_id: 1901001 }, undefined, 10);
    const paid = service.decorateDish({ dish_id: 1901002 }, undefined, 10);
    assert.equal(free.recyclePrice, 0);
    assert.equal(free.recyclable, false);
    assert.ok(paid.recyclePrice > 0);
    assert.equal(paid.recyclable, true);

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevState = network.getUserState;
    const calls = [];
    try {
        CONFIG.platform = 'wx';
        network.getUserState = () => ({ gid: 10001, globalSceneId: 3 });
        network.sendMsgAsync = async (svc, method) => {
            calls.push(method);
            if (method === 'RecycleDish') {
                return { body: types.RstRecycleDishReply.encode({ refund: [] }).finish() };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        const actions = require('../dist/services/restaurant/actions');

        await assert.rejects(
            () => actions.execute('recycleDish', { slotId: 1, dishId: 1901001, count: 5 }),
            /回收价为 0/,
        );
        assert.equal(calls.length, 0);

        await actions.execute('recycleDish', { slotId: 1, dishId: 1901002, count: 3 });
        assert.deepEqual(calls, ['RecycleDish']);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevState;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
    }
});

test('auto-shelf pending replacement, single_best selection, and high-dish-first restock priority', () => {
    const lowDish = { dishId: 1, kind: 1, name: '低级菜', requiredLevel: 1, exp: 5, buyPrice: 0, sellPrice: 10, profit: 10, recyclePrice: 0 };
    const midDish = { dishId: 2, kind: 1, name: '中级菜', requiredLevel: 5, exp: 20, buyPrice: 50, sellPrice: 120, profit: 70, recyclePrice: 50 };
    const highDish = { dishId: 3, kind: 1, name: '高级菜', requiredLevel: 15, exp: 80, buyPrice: 200, sellPrice: 600, profit: 400, recyclePrice: 200 };
    const dishById = new Map([
        [1, lowDish],
        [2, midDish],
        [3, highDish],
    ]);

    // 1. 待换菜槽位检测：低级菜仍有余量且未开 allowStockLoss 时，应标记为待换菜，让补货跳过它
    const slots = [
        { slotId: 1, kind: 1, unlocked: true, dishId: 1, remaining: 5, capacity: 50 },
        { slotId: 2, kind: 1, unlocked: true, dishId: 2, remaining: 10, capacity: 50 },
    ];
    const pending = findPendingReplacementSlotIds({
        kind: 1,
        slots,
        candidates: [lowDish, midDish, highDish],
        occupied: new Set([1, 2]),
        strategy: 'profit',
        fallbackStrategy: 'profit',
        preferredId: 0,
        allowStockLoss: false,
        slotMode: 'all',
    }, dishById);
    assert.deepEqual([...pending], [1]);

    // 2. single_best 模式下，仅允许补货价值最高的 1 个槽位；当新解锁更优菜且最低价槽在 2 号槽时仍可替换不死锁
    const restockAllowed = selectRestockSlotIds([
        { slotId: 1, kind: 1, unlocked: true, dishId: 2, remaining: 0, capacity: 50 },
        { slotId: 2, kind: 1, unlocked: true, dishId: 1, remaining: 0, capacity: 50 },
    ], dishById, 'single_best');
    assert.deepEqual([...restockAllowed], [1]);

    const singleBestUpgrade = planShelfKind({
        kind: 1,
        slots: [
            { slotId: 1, kind: 1, unlocked: true, dishId: 2, remaining: 20, capacity: 50 },
            { slotId: 2, kind: 1, unlocked: true, dishId: 1, remaining: 0, capacity: 50 },
        ],
        candidates: [lowDish, midDish, highDish],
        occupied: new Set([1, 2]),
        strategy: 'profit',
        fallbackStrategy: 'profit',
        preferredId: 0,
        allowStockLoss: false,
        slotMode: 'single_best',
    }, dishById);
    assert.ok(singleBestUpgrade);
    assert.equal(singleBestUpgrade.slotId, 2);
    assert.equal(singleBestUpgrade.toDishId, 3);

    // 3. 补货优先级排序：高级菜排在低级菜之前
    const ordered = [{ slotId: 1, dishId: 1 }, { slotId: 2, dishId: 3 }, { slotId: 3, dishId: 2 }]
        .sort((a, b) => compareRestockSlotPriority(a, b, dishById));
    assert.deepEqual(ordered.map(s => s.dishId), [3, 2, 1]);
});

test('autoRestock prioritizes high-value dish with partial restock and skips pending replacement slots', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurantConfig');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    // 找一道免费起始菜和一道付费高价菜
    const freeDish = cfg.dishes.find(d => d.dish_type === '主餐' && cfg.parseRestaurantCosts(d.buy_price).every(c => c.count === 0));
    const expensiveDish = [...cfg.dishes]
        .filter(d => d.dish_type === '主餐')
        .sort((a, b) => (cfg.parseRestaurantCosts(b.sell_price).find(c => c.id === 1034)?.count || 0)
            - (cfg.parseRestaurantCosts(a.sell_price).find(c => c.id === 1034)?.count || 0))[0];
    assert.ok(freeDish && expensiveDish);
    const unitCost = cfg.parseRestaurantCosts(expensiveDish.buy_price).find(c => c.id === 1034).count;

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevState = network.getUserState;
    const prevGetAuto = store.getAutomation;
    const restocked = [];
    try {
        CONFIG.platform = 'wx';
        network.getUserState = () => ({ gid: 10001, globalSceneId: 3 });
        store.getAutomation = () => ({ restaurant_coin_budget_enabled: false });
        network.sendMsgAsync = async (svc, method, body) => {
            if (method === 'GetBag') {
                // 只够给高级菜补 3 份，不够补满 50 份
                return { body: types.RstGetBagReply.encode({ virtual_items: [{ id: 1034, count: unitCost * 3 + 1 }] }).finish() };
            }
            if (method === 'RestockDish') {
                const req = types.RstRestockDishRequest.decode(body);
                restocked.push({ slotId: Number(req.slot.slot_id), dishId: Number(req.slot.dish_id), count: Number(req.slot.count) });
                return { body: types.RstRestockDishReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${svc}.${method}`);
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');

        const restaurant = {
            dish_slots: {
                main_slot: [
                    // 1 号槽放低级菜并标记为待换菜，2 号槽放高级菜且空槽
                    { slot_id: 1, unlocked: true, dish_id: Number(freeDish.dish_id), remaining: 5, capacity: 50 },
                    { slot_id: 2, unlocked: true, dish_id: Number(expensiveDish.dish_id), remaining: 0, capacity: 50 },
                ],
                side_slot: [],
            },
        };
        const count = await rstAuto.autoRestock(restaurant, 20, 0, {
            pendingReplacementKeys: new Set(['1:1']),
            slotMode: 'all',
        });
        assert.equal(count, 1);
        assert.deepEqual(restocked, [{ slotId: 2, dishId: Number(expensiveDish.dish_id), count: 3 }]);
        assert.equal(restaurant.dish_slots.main_slot[1].remaining, 3);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevState;
        store.getAutomation = prevGetAuto;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});

test('system-assigned restaurant friends use host_type=1 and 1002002 maps to non-mutual error', () => {
    const service = require('../dist/services/restaurant/service');
    const rstAuto = require('../dist/services/restaurant/automation');

    assert.equal(service.restaurantFriendHostType({ open_id: '12345' }), 1);
    assert.equal(service.restaurantFriendHostType({ open_id: 'a'.repeat(28) }), 0);
    assert.equal(service.restaurantFriendHostType({}), 0);
    assert.equal(rstAuto.isNonMutualFriendError(new Error('code=1002002 不是好友无法拜访')), true);
});

test('auto-hire grade duration matching, budget downgrade, and safe dismiss replacement', () => {
    const rstAuto = require('../dist/services/restaurant/automation');

    assert.equal(rstAuto.resolveTargetHireHours({ restaurant_hire_hours: 12, restaurant_hire_duration_by_grade: false }, 3), 12);
    assert.equal(rstAuto.resolveTargetHireHours({ restaurant_hire_hours: 6, restaurant_hire_duration_by_grade: true }, 3), 24);
    assert.equal(rstAuto.resolveTargetHireHours({ restaurant_hire_hours: 6, restaurant_hire_duration_by_grade: true }, 2), 12);
    assert.equal(rstAuto.resolveTargetHireHours({ restaurant_hire_hours: 6, restaurant_hire_duration_by_grade: true }, 1), 6);

    const cand = {
        hire_costs: [
            { tier_id: 1, hire_sec: 21600, wage: 300 },
            { tier_id: 2, hire_sec: 43200, wage: 600 },
            { tier_id: 3, hire_sec: 86400, wage: 1200 },
        ],
    };
    assert.equal(rstAuto.pickBestHireCost(cand, 2000, 24, true).tier_id, 3);
    assert.equal(rstAuto.pickBestHireCost(cand, 800, 24, true).tier_id, 2);
    assert.equal(rstAuto.pickBestHireCost(cand, 400, 24, true).tier_id, 1);

    // 满员替换：只允许替换无特长员工，绝不替换拥有唯一特长的核心员工
    const overviewFull = {
        employer_state: {
            max_staffs: 2,
            staffs: [
                { employment_id: 10, job: 1, profile: { name: '核心厨师', gid: 101 }, buffs: [{ type: 5, grade: 2, scope_role: 1, scope_kind: 0, effect_value: 10 }] },
                { employment_id: 11, job: 1, profile: { name: '白板厨师', gid: 102 }, buffs: [] },
            ],
        },
    };
    const newHighCand = {
        state: 1,
        target: { source: 2, gid: 201, name: '高阶厨神' },
        buffs: [{ type: 6, grade: 3, scope_role: 1, scope_kind: 0, effect_value: 30 }],
        hire_costs: [{ tier_id: 1, hire_sec: 21600, wage: 300 }],
    };
    const plan = rstAuto.selectDismissReplacePlan(
        overviewFull,
        [newHighCand],
        { restaurant_auto_dismiss: true, restaurant_dismiss_min_grade: 2, restaurant_hire_hours: 6 },
        1000,
    );
    assert.ok(plan);
    assert.equal(plan.dismissEmploymentId, 11);
    assert.equal(plan.hire.targetId, 201);

    // 若在职员工全都有不可替代的唯一特长，必须拒绝替换返回 null
    const overviewAllCore = {
        employer_state: {
            max_staffs: 1,
            staffs: [
                { employment_id: 10, job: 1, profile: { name: '核心厨师', gid: 101 }, buffs: [{ type: 5, grade: 2, scope_role: 1, scope_kind: 0, effect_value: 10 }] },
            ],
        },
    };
    assert.equal(
        rstAuto.selectDismissReplacePlan(
            overviewAllCore,
            [newHighCand],
            { restaurant_auto_dismiss: true, restaurant_dismiss_min_grade: 2, restaurant_hire_hours: 6 },
            1000,
        ),
        null,
    );

    // 配置校验
    assert.equal(normalizeRestaurantSetting('restaurant_hire_hours', 24), 24);
    assert.throws(() => normalizeRestaurantSetting('restaurant_hire_hours', 8));
    assert.equal(normalizeRestaurantSetting('restaurant_dismiss_min_grade', 3), 3);
    assert.throws(() => normalizeRestaurantSetting('restaurant_dismiss_min_grade', 1));
});

test('ledger push interval normalization and annual report route allowlist audit', () => {
    assert.equal(DEFAULT_LEDGER_PUSH_INTERVAL_MINUTES, 60);
    assert.equal(normalizeLedgerPushIntervalMinutes(undefined), 60);
    assert.equal(normalizeLedgerPushIntervalMinutes(5), 15);
    assert.equal(normalizeLedgerPushIntervalMinutes(120), 120);
    assert.equal(normalizeLedgerPushIntervalMinutes(9999), 1440);

    const { isAnnualReportInSeason } = require('../dist/services/activity-center');
    assert.equal(isAnnualReportInSeason(Date.parse('2026-12-31T10:00:00+08:00')), true);
    assert.equal(isAnnualReportInSeason(Date.parse('2027-01-07T23:59:59+08:00')), true);
    assert.equal(isAnnualReportInSeason(Date.parse('2027-01-08T00:00:00+08:00')), false);

    // 权限双向审计：普通用户可读自己账号的 /activity-center/annual-report
    const middlewareSrc = fs.readFileSync(path.join(__dirname, '../src/controllers/admin/middleware.ts'), 'utf8');
    assert.match(middlewareSrc, /'\/activity-center\/annual-report'/);
});
