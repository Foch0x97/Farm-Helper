const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

test('restaurant autoRestock skips full slots even at threshold 100% and autoShelf syncs ReplaceDishReply.slot', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurant-automation');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const restockCalls = [];
    const replaceCalls = [];

    try {
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_shelf: true,
            restaurant_auto_restock: true,
            restaurant_auto_clean_trash: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_study: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_event_claim: false,
            restaurant_restock_threshold_percent: 100,
            restaurant_check_min_seconds: 20,
            restaurant_check_max_seconds: 20,
        });

        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 30, name: '测试餐厅' },
                            score: { decor_level: 10 },
                            dish_slots: {
                                main_slot: [
                                    // Slot 1 is empty -> ReplaceDish returns server-filled stock 50/50
                                    { slot_id: 1, unlocked: true, slot_type: 1, dish_id: 0, remaining: 0, capacity: 50 },
                                    // Slot 2 is already 100% full (40/40) -> even at threshold=100%, MUST NOT restock!
                                    { slot_id: 2, unlocked: true, slot_type: 1, dish_id: 1901001, remaining: 40, capacity: 40 },
                                ],
                                side_slot: [],
                            },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetAllRecipeProgress') {
                return {
                    body: types.RstRecipeProgressOverview.encode({
                        recipes: {
                            1901001: { dish_id: 1901001, recipe_state: 2 },
                            1901002: { dish_id: 1901002, recipe_state: 2 },
                        },
                    }).finish(),
                };
            }
            if (method === 'ReplaceDish') {
                const req = types.RstReplaceDishRequest.decode(body);
                replaceCalls.push({ slotId: Number(req.slot_id), dishId: Number(req.dish_id) });
                return {
                    body: types.RstReplaceDishReply.encode({
                        slot: {
                            slot_id: Number(req.slot_id),
                            unlocked: true,
                            slot_type: 1,
                            dish_id: Number(req.dish_id),
                            remaining: 50,
                            capacity: 50,
                        },
                    }).finish(),
                };
            }
            if (method === 'RestockDish') {
                restockCalls.push(types.RstRestockDishRequest.decode(body));
                return { body: types.RstRestockDishReply.encode({ slots: [] }).finish() };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 999999 }] }).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        rstAuto.resetSchedule();
        await rstAuto.run();

        assert.equal(replaceCalls.length, 1, '空槽1应上架最优主菜');
        assert.equal(restockCalls.length, 0, 'ReplaceDish 返回满库存且槽2已满时，即使阈值为 100% 也不应发起超容补货');
    } finally {
        network.sendMsgAsync = prevSend;
        network.loginGameScene = prevLoginScene;
        network.getUserState = prevGetUserState;
        network.getWs = prevGetWs;
        store.getAutomation = prevGetAuto;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});

test('restaurant transport marks writing GatewayError as confirmedRejected so automatic-spending releases pending lock', async () => {
    const network = require('../dist/utils/network');
    const { loadProto } = require('../dist/utils/proto');
    const { createAutomaticSpending } = require('../dist/services/automatic-spending');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    let rows = [];
    const spending = createAutomaticSpending({
        read: () => structuredClone(rows),
        write: (next) => { rows = structuredClone(next); },
        day: () => '2027-01-01',
    });

    try {
        network.sendMsgAsync = async () => {
            const err = new Error('gamepb.restaurantpb.RestaurantRecipeService.RestockDish 错误: code=1054213 补货后超出餐槽容量');
            err.name = 'GatewayError';
            err.code = 1054213;
            throw err;
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        const transport = require('../dist/services/restaurant/transport');

        await assert.rejects(
            () => spending.spend(
                {
                    scope: 'restaurant',
                    target: 'restock:1:1906001',
                    costs: { 1034: 500 },
                    balances: { 1034: 10000 },
                    limits: { 1034: 5000 },
                },
                () => transport.rpc('restockDish', { slot: { slot_id: 1, dish_id: 1906001, count: 10 } }, true),
            ),
            (err) => err.name === 'GatewayError' && err.confirmedRejected === true,
        );
        assert.equal(rows.length, 0, '写请求被网关明确拒绝后必须释放 pending 占用');
        assert.equal(spending.usage('restaurant', '1034'), 0n);
    } finally {
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
    }
});

test('isRanchMarketEnabled does not treat undefined ranch_market_ticket as true when legacy ranch_market_organic is true', () => {
    const { isRanchMarketEnabled } = require('../dist/config/ranch-automation');
    assert.equal(isRanchMarketEnabled({
        ranch_market_organic: true,
        ranch_market_organic_poop: false,
        ranch_market_organic_pinecone: false,
        ranch_market_discount_pinecone: false,
        ranch_market_ticket: undefined,
    }), false);
    assert.equal(isRanchMarketEnabled({
        ranch_market_organic: false,
        ranch_market_organic_poop: false,
        ranch_market_organic_pinecone: false,
        ranch_market_discount_pinecone: false,
        ranch_market_ticket: true,
    }), true);
});

test('closeFriendAutoConfigChanged detects numeric changes on item_id, daily_limit, and reserve', () => {
    const { closeFriendAutoConfigChanged } = require('../dist/services/close-friend-auto');
    const base = {
        close_friend_auto_enabled: true,
        close_friend_auto_place_item: true,
        close_friend_auto_claim_reward: true,
        close_friend_auto_item_id: 5005,
        close_friend_auto_daily_limit: 2,
        close_friend_auto_reserve: 1,
        close_friend_auto_interval_minutes: 30,
        close_friend_auto_gids: ['10001'],
    };
    assert.equal(closeFriendAutoConfigChanged(base, { ...base }), false);
    assert.equal(closeFriendAutoConfigChanged(base, { ...base, close_friend_auto_item_id: 6011 }), true);
    assert.equal(closeFriendAutoConfigChanged(base, { ...base, close_friend_auto_daily_limit: 5 }), true);
    assert.equal(closeFriendAutoConfigChanged(base, { ...base, close_friend_auto_reserve: 3 }), true);
});

test('travel automation handles code=1000026 feature-not-open with backoff and zero error count', async () => {
    const { runTravelAutomation } = require('../dist/services/travel-auto');
    const lockState = { lockedUntil: 0 };
    let readCalls = 0;
    const logs = [];

    const first = await runTravelAutomation(
        { travel_auto_enabled: true, journey_auto_claim_pass: false },
        {
            getTravelTrip: async () => {
                readCalls++;
                const err = new Error('gamepb.travelpb.TravelService.GetTravelInfo 错误: code=1000026 功能未开启');
                err.code = 1000026;
                throw err;
            },
            featureLockState: lockState,
            skipLogStore: new Map(),
            getServerTimeSec: () => Math.floor(Date.now() / 1000),
            log: (_tag, msg, meta) => logs.push({ msg, meta }),
        },
    );
    assert.equal(first.skipped, true);
    assert.equal(first.reason, 'feature-locked');
    assert.equal(first.errors, 0);
    assert.equal(readCalls, 1);
    assert.ok(lockState.lockedUntil > Date.now(), '遇到 1000026 后应进入冷却');

    // Second call during backoff must not hit gateway at all
    const second = await runTravelAutomation(
        { travel_auto_enabled: true, journey_auto_claim_pass: false },
        {
            getTravelTrip: async () => {
                readCalls++;
                return {};
            },
            featureLockState: lockState,
            skipLogStore: new Map(),
            getServerTimeSec: () => Math.floor(Date.now() / 1000),
            log: () => {},
        },
    );
    assert.equal(second.skipped, true);
    assert.equal(second.reason, 'feature-locked');
    assert.equal(readCalls, 1, '冷却期内不应再次请求 GetTravelInfo');
});

test('handleApiError returns HTTP 400 for INVALID_CONFIG and panelNotifications throws INVALID_CONFIG', () => {
    const { handleApiError } = require('../dist/controllers/admin/middleware');
    const { createPanelNotificationStore } = require('../dist/models/panel-notifications');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-qa-notif-'));
    try {
        const store = createPanelNotificationStore(path.join(dir, 'notif.json'));
        assert.throws(
            () => store.setPreferences('u1', { ledgerPushIntervalMinutes: 5 }),
            (err) => err.code === 'INVALID_CONFIG',
        );
        let statusCode = 200;
        let body = null;
        const fakeRes = {
            status(code) { statusCode = code; return this; },
            json(payload) { body = payload; return this; },
        };
        handleApiError(fakeRes, Object.assign(new Error('无效参数'), { code: 'INVALID_CONFIG' }));
        assert.equal(statusCode, 400);
        assert.equal(body?.ok, false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('strategy template exports and reads friendStealQuietHours', () => {
    const { exportStrategyTemplate, readStrategyTemplate } = require('../dist/config/strategy-template');
    const tpl = exportStrategyTemplate({
        plantingStrategy: 'max_exp',
        emailClaimHour: 18,
        friendStealQuietHours: { enabled: true, start: '22:00', end: '06:00' },
    });
    assert.deepEqual(tpl.settings.friendStealQuietHours, { enabled: true, start: '22:00', end: '06:00' });
    assert.equal(tpl.settings.emailClaimHour, 18);
    const parsed = readStrategyTemplate(tpl);
    assert.deepEqual(parsed.friendStealQuietHours, { enabled: true, start: '22:00', end: '06:00' });
});

test('GET /api/settings returns saved emailClaimHour and friendStealQuietHours without resetting to defaults', async () => {
    const express = require('express');
    const store = require('../dist/models/store');
    const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');
    const accountId = 'qa-settings-roundtrip-acc';
    const prevSnapshot = store.getConfigSnapshot(accountId);
    try {
        store.applyConfigSnapshot({
            emailClaimHour: 18,
            friendStealQuietHours: { enabled: true, start: '22:30', end: '06:30' },
        }, { persist: false, accountId });

        const app = express();
        app.use(express.json());
        mountAccountRoutes(app, {
            tokens: new Set(['test-token']),
            provider: { getAccounts: () => ({ accounts: [{ id: accountId, name: '测试', platform: 'wx' }] }) },
        });
        const server = await new Promise((resolve) => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });
        try {
            const { port } = server.address();
            const res = await fetch(`http://127.0.0.1:${port}/api/settings`, {
                headers: { 'x-account-id': accountId },
            });
            const body = await res.json();
            assert.equal(res.status, 200);
            assert.equal(body.ok, true);
            assert.equal(body.data.emailClaimHour, 18);
            assert.deepEqual(body.data.friendStealQuietHours, { enabled: true, start: '22:30', end: '06:30' });
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    } finally {
        store.applyConfigSnapshot(prevSnapshot, { persist: false, accountId });
    }
});

test('restaurant autoRestock preserves scarce coins for high-value dish even when remaining > 0 below threshold', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurant-automation');
    const rstCfg = require('../dist/config/restaurantConfig');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const paidMains = rstCfg.dishes
        .filter(d => d.dish_type !== '配餐')
        .map(d => {
            const buy = rstCfg.parseRestaurantCosts(d.buy_price).find(c => c.id === 1034)?.count || 0;
            const sell = rstCfg.parseRestaurantCosts(d.sell_price).find(c => c.id === 1034)?.count || 0;
            return { id: Number(d.dish_id), buy, profit: Math.max(0, sell - buy) };
        })
        .filter(d => d.buy > 0 && d.profit > 0)
        .sort((a, b) => a.buy - b.buy);
    const lowDish = paidMains[0];
    const highDish = paidMains.find(d => d.buy > lowDish.buy * 3 && d.profit > lowDish.profit);
    assert.ok(lowDish && highDish, '应找到低价菜与高价高利菜');

    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const restockedIds = [];

    try {
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_shelf: false,
            restaurant_auto_restock: true,
            restaurant_auto_clean_trash: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_study: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_event_claim: false,
            restaurant_restock_threshold_percent: 20,
            restaurant_check_min_seconds: 20,
            restaurant_check_max_seconds: 20,
        });

        // 余额刚好够买低级菜，但买不起 1 份高级菜；高级菜剩余 1/50（已触发 20% 阈值但未归零）
        const tightBalance = Math.min(highDish.buy - 1, lowDish.buy * 2);
        assert.ok(tightBalance >= lowDish.buy && tightBalance < highDish.buy);

        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 50, name: '测试餐厅' },
                            score: { decor_level: 10 },
                            dish_slots: {
                                main_slot: [
                                    { slot_id: 1, unlocked: true, slot_type: 1, dish_id: lowDish.id, remaining: 0, capacity: 50 },
                                    { slot_id: 2, unlocked: true, slot_type: 1, dish_id: highDish.id, remaining: 1, capacity: 50 },
                                ],
                                side_slot: [],
                            },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: tightBalance }] }).finish() };
            }
            if (method === 'RestockDish') {
                const req = types.RstRestockDishRequest.decode(body);
                restockedIds.push(Number(req.slot?.dish_id));
                return { body: types.RstRestockDishReply.encode({ slots: [] }).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        rstAuto.resetSchedule();
        await rstAuto.run();

        assert.deepEqual(restockedIds, [], '高级菜低于补货阈值且买不起 1 份时，即使余量 > 0 也不得把金币花给低级付费菜');
    } finally {
        network.sendMsgAsync = prevSend;
        network.loginGameScene = prevLoginScene;
        network.getUserState = prevGetUserState;
        network.getWs = prevGetWs;
        store.getAutomation = prevGetAuto;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});
