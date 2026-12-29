const test = require('node:test');
const assert = require('node:assert/strict');

test('restaurant protos load cleanly and expose key RestaurantService and ActivityService types', async () => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    for (const key of [
        'RestaurantSceneExtData',
        'RstGetRestaurantRequest',
        'RstGetRestaurantReply',
        'RstProcessOrdersRequest',
        'RstRestockDishRequest',
        'RstResearchRecipeRequest',
        'RstHireStaffRequest',
        'RstDispatchStudyRequest',
        'RstMoochDishRequest',
        'RstExpandLayoutRequest',
        'RstUpgradeFurnitureRequest',
        'OperateRequest',
        'OperateReply',
        'ActivityBodyTask',
        'ActivityBodyInviteGift',
    ]) {
        assert.ok(types[key], `missing proto type: ${key}`);
    }
});

test('restaurantConfig loads dishes, cuisines, levels, furniture, and parses cost/condition strings', () => {
    const cfg = require('../dist/config/restaurantConfig');
    assert.ok(cfg.dishes.length >= 400);
    assert.equal(cfg.cuisines.length, 8);
    assert.ok(cfg.levels.length >= 100);
    assert.ok(cfg.furniture.length >= 50);
    assert.deepEqual(cfg.parseRestaurantCosts('1034:500;1002:10'), [
        { id: 1034, count: 500 },
        { id: 1002, count: 10 },
    ]);
    assert.deepEqual(cfg.parseRestaurantCondition('餐厅等级:12;餐厅装修等级:4'), {
        restaurantLevel: 12,
        decorLevel: 4,
    });
});

test('restaurant automation defaults keep spending actions opt-in and clamp numeric bounds', () => {
    const { getAutomation } = require('../dist/models/store');
    const auto = getAutomation();
    assert.equal(auto.restaurant_auto_orders, true);
    assert.equal(auto.restaurant_auto_restock, true);
    assert.equal(auto.restaurant_auto_tasks, true);
    assert.equal(auto.restaurant_auto_daily_gift, true);
    assert.equal(auto.restaurant_event_claim, true);
    assert.equal(auto.restaurant_auto_staff_claim, true);
    // Spending / item-consuming switches default to opt-in (false)
    assert.equal(auto.restaurant_auto_research, false);
    assert.equal(auto.restaurant_auto_hire, false);
    assert.equal(auto.restaurant_auto_use_takeout, false);
    assert.equal(auto.restaurant_auto_build, false);
    assert.equal(auto.restaurant_auto_skin, false);
    assert.equal(auto.restaurant_check_minutes, 5);
    assert.equal(auto.restaurant_check_seconds, 300);
    assert.equal(auto.restaurant_restock_threshold_percent, 20);
});

test('restaurant furniture type mapping, skins catalog, and seconds patrol interval work cleanly', () => {
    const cfg = require('../dist/config/restaurantConfig');
    const rstAuto = require('../dist/services/restaurant/automation');
    assert.equal(cfg.FURNITURE_TYPE_NAMES[1], '桌椅');
    assert.equal(cfg.FURNITURE_TYPE_NAMES[2], '灶台');
    assert.equal(cfg.FURNITURE_TYPE_NAMES[3], '出餐台');
    assert.equal(cfg.FURNITURE_TYPE_NAMES[7], '学艺台');
    assert.equal(cfg.FURNITURE_TYPE_NAMES[11], '招牌');
    assert.ok(Array.isArray(cfg.furnitureSkins) && cfg.furnitureSkins.length > 0);
    assert.ok(rstAuto.SWITCH_KEYS.includes('restaurant_auto_skin'));
    assert.equal(rstAuto.getCheckIntervalMs({ restaurant_check_seconds: 90 }), 90_000);
    assert.equal(rstAuto.getCheckIntervalMs({ restaurant_check_seconds: 10 }), 30_000);
    assert.equal(rstAuto.getCheckIntervalMs({ restaurant_check_seconds: 9999 }), 3_600_000);
    assert.equal(rstAuto.getCheckIntervalMs({ restaurant_check_minutes: 4 }), 240_000);
    const utils = require('../dist/utils/utils');
    const tags = [];
    utils.setLogHook(tag => tags.push(tag));
    try {
        utils.log('餐厅', '测试餐厅日志', { module: 'restaurant' });
        utils.log('活动', '测试活动日志', { module: 'activity' });
    } finally {
        utils.setLogHook(null);
    }
    assert.deepEqual(tags, ['餐厅', '活动']);
});

test('hosted gateway-worker accepts PlayerSceneLogin for restaurant scene 3 (restaurant_scene_ext_data)', async () => {
    const EventEmitter = require('node:events');
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const port = new EventEmitter();
    const posted = [];
    port.postMessage = msg => posted.push(msg);
    const userState = { globalSceneId: 1 };
    const code = fs.readFileSync(path.join(__dirname, '../dist/session/gateway-worker.js'), 'utf8');
    const mocks = {
        'node:worker_threads': { parentPort: port },
        './ipc': { wireError: err => ({ message: err?.message || String(err) }) },
        '../utils/proto': { loadProto: async () => {}, types },
        '../config/config': { updateRuntimeConfig() {} },
        '../utils/network': {
            networkEvents: new EventEmitter(),
            getUserState: () => userState,
            getSessionTelemetry: () => ({ load: 0 }),
            sendMsgAsync: async (_service, _method, reqBody, options) => {
                options?.onSent?.();
                const req = types.PlayerSceneLoginRequest.decode(reqBody);
                const payload = req.global_scene_id === 3
                    ? { global_scene_id: 3, restaurant_scene_ext_data: Buffer.from([10, 2, 8, 1]) }
                    : req.global_scene_id === 2
                        ? { global_scene_id: 2, big_farm_scene_ext_data: Buffer.from([8, 1]) }
                        : { global_scene_id: 1, farm_scene_ext_data: Buffer.from([8, 1]) };
                return { body: types.PlayerSceneLoginReply.encode(payload).finish(), meta: {} };
            },
        },
    };
    vm.runInNewContext(`(function(require, module, exports){${code}\n})`, { Buffer, setTimeout, clearTimeout, process })(
        id => mocks[id] ?? require(id),
        { exports: {} },
        {},
    );

    port.emit('message', { op: 'bind', epoch: 1 });
    const reqBuf = types.PlayerSceneLoginRequest.encode({ global_scene_id: 3 }).finish();
    port.emit('message', {
        id: 42,
        op: 'request',
        epoch: 1,
        params: {
            service: 'gamepb.globalscenepb.GlobalSceneService',
            method: 'PlayerSceneLogin',
            body: Buffer.from(reqBuf).toString('base64'),
            options: {},
        },
    });
    await new Promise(resolve => setImmediate(resolve));
    const reply = posted.find(m => m.id === 42);
    assert.ok(reply, 'gateway-worker should reply to PlayerSceneLogin scene 3');
    assert.equal(reply.ok, true, `expected ok=true, got error: ${reply.error?.message}`);
    assert.equal(userState.globalSceneId, 3);
});

test('QQ 平台餐厅好友读取不调用 FriendService.GetAll，优先使用 GetGameFriends 且空 GID 返回空列表', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevState = network.getUserState;
    const prevGids = store.getKnownFriendGids();
    const calls = [];

    try {
        CONFIG.platform = 'qq';
        network.getUserState = () => ({ gid: 10001, globalSceneId: 3 });
        network.sendMsgAsync = async (service, method, body) => {
            calls.push({ service, method, body });
            if (method === 'GetGameFriends') {
                const req = types.GetGameFriendsRequest.decode(body);
                assert.equal(Number(req.global_scene_id), 3);
                return {
                    body: types.GetAllFriendsReply.encode({
                        game_friends: [{ gid: 20002, name: '测试餐厅好友' }],
                    }).finish(),
                };
            }
            throw new Error(`unexpected rpc: ${service}.${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        const rstService = require('../dist/services/restaurant/service');

        store.applyConfigSnapshot({ knownFriendGids: [] }, { persist: false });
        const empty = await rstService.getFriendsPlain();
        assert.deepEqual(empty, []);
        assert.equal(calls.length, 0);

        store.applyConfigSnapshot({ knownFriendGids: [20002] }, { persist: false });
        const friends = await rstService.getFriendsPlain();
        assert.equal(friends.length, 1);
        assert.equal(Number(friends[0].gid), 20002);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].method, 'GetGameFriends');
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevState;
        store.applyConfigSnapshot({ knownFriendGids: prevGids }, { persist: false });
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
    }
});

test('filterLogs 完整支持餐厅/宠物/密友/商城/通知模块与农场英文-中文事件别名', () => {
    const { createRuntimeState } = require('../dist/runtime/runtime-state');
    const state = createRuntimeState({
        store: { getAutomation: () => ({}), getPreferredSeed: () => 0 },
        operationKeys: [],
    });
    const sampleLogs = [
        { ts: 1, tag: '餐厅', msg: '自动处理：上菜/结账2', meta: { module: 'restaurant', event: 'restaurant_auto' } },
        { ts: 2, tag: '餐厅', msg: '仅标签餐厅日志', meta: {} },
        { ts: 3, tag: '农场', msg: '收获作物', meta: { module: 'farm', event: '收获作物' } },
        { ts: 4, tag: '宠物', msg: '护主犬喂食', meta: { module: 'dog', event: 'dog_feed' } },
        { ts: 5, tag: '密友', msg: '密友自动巡查', meta: { module: 'close-friend', event: 'close_friend_auto' } },
        { ts: 6, tag: '商城', msg: '神秘商人采购', meta: { module: 'shop', event: 'mystery_shop' } },
        { ts: 7, tag: '通知', msg: '收支流水推送成功', meta: { module: 'notification', event: 'notification_push' } },
    ];
    assert.equal(state.filterLogs(sampleLogs, { module: 'restaurant' }).length, 2);
    assert.equal(state.filterLogs(sampleLogs, { module: 'farm,friend,close-friend,warehouse,activity,dog,shop' }).length, 4);
    assert.equal(state.filterLogs(sampleLogs, { module: 'notification' }).length, 1);
    assert.equal(state.filterLogs(sampleLogs, { event: 'harvest_crop' }).length, 1);
});

test('餐厅单条领任务分享倍率被拒时自动回退 1 倍领取并写入日志', async () => {
    const network = require('../dist/utils/network');
    const utils = require('../dist/utils/utils');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const calls = [];
    const logged = [];
    utils.setLogHook((tag, msg, _isWarn, meta) => logged.push({ tag, msg, meta }));
    try {
        network.sendMsgAsync = async (_service, method, body) => {
            const req = types.ClaimTaskRewardRequest.decode(body);
            calls.push({ method, id: Number(req.id), doShared: !!req.do_shared });
            if (req.do_shared) throw new Error('share rejected');
            return {
                body: types.ClaimTaskRewardReply.encode({
                    items: [{ id: 1034, count: 3500 }],
                }).finish(),
            };
        };
        delete require.cache[require.resolve('../dist/services/restaurant/tasks')];
        const rstTasks = require('../dist/services/restaurant/tasks');
        await rstTasks.claimOne(8801, true, { desc: '掌握11级主菜', shareMultiple: 3 });
        assert.deepEqual(calls, [
            { method: 'ClaimTaskReward', id: 8801, doShared: true },
            { method: 'ClaimTaskReward', id: 8801, doShared: false },
        ]);
        assert.ok(logged.some(entry => entry.tag === '餐厅' && entry.meta?.event === 'restaurant_task_claim' && entry.msg.includes('掌握11级主菜')));
    } finally {
        utils.setLogHook(null);
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/tasks')];
    }
});
