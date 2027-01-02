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
    assert.equal(rstAuto.getCheckIntervalMs({ restaurant_check_seconds: 10 }), 20_000);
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

test('餐厅自家与好友巡查区间、静默时段与操作延迟校验及旧配置迁移', () => {
    const cfg = require('../dist/config/restaurant-automation');

    // 旧版单值 restaurant_check_seconds 自动迁移至自家与好友最小/最大
    const migrated = cfg.migrateRestaurantAutomation({ restaurant_check_seconds: 180 });
    assert.equal(migrated.restaurant_check_min_seconds, 180);
    assert.equal(migrated.restaurant_check_max_seconds, 180);
    assert.equal(migrated.restaurant_friend_check_min_seconds, 180);
    assert.equal(migrated.restaurant_friend_check_max_seconds, 180);
    assert.deepEqual(cfg.restaurantPatrolBounds(migrated, false), [180, 180]);
    assert.deepEqual(cfg.restaurantPatrolBounds(migrated, true), [180, 180]);

    // 最小不能大于最大
    assert.throws(() => cfg.assertRestaurantPatrolIntervals({
        restaurant_check_min_seconds: 240,
        restaurant_check_max_seconds: 120,
    }), /最小秒数不能大于最大秒数/);
    assert.throws(() => cfg.assertRestaurantPatrolIntervals({
        restaurant_friend_check_min_seconds: 300,
        restaurant_friend_check_max_seconds: 60,
    }), /好友餐厅巡查最小秒数不能大于最大秒数/);

    // 边界与时间格式校验
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_check_min_seconds', 20), 20);
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_action_delay_seconds', 15), 15);
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_study_delay_seconds', 120), 120);
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_quiet_start', '01:00'), '01:00');
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_check_min_seconds', 10), /20–3600/);
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_action_delay_seconds', 99), /0–60/);
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_study_delay_seconds', 400), /0–300/);
    assert.throws(() => cfg.normalizeRestaurantSetting('restaurant_quiet_start', '25:99'), /HH:mm/);

    // 静默时段 getPatrolStatus 正确反映自家与好友静默状态
    const store = require('../dist/models/store');
    const prevGetAuto = store.getAutomation;
    try {
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: true,
            restaurant_auto_study: true,
            restaurant_quiet_enabled: true,
            restaurant_quiet_start: '00:00',
            restaurant_quiet_end: '00:00', // 起止相同=全天静默
            restaurant_quiet_continue_own: true,
        });
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        const st1 = rstAuto.getPatrolStatus(0);
        assert.equal(st1.ownQuiet, false);
        assert.equal(st1.friendQuiet, true);
        assert.ok(typeof st1.ownRemainSec === 'number');
        assert.equal(st1.friendRemainSec, null);

        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: true,
            restaurant_auto_study: true,
            restaurant_quiet_enabled: true,
            restaurant_quiet_start: '00:00',
            restaurant_quiet_end: '00:00',
            restaurant_quiet_continue_own: false,
        });
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto2 = require('../dist/services/restaurant/automation');
        const st2 = rstAuto2.getPatrolStatus(0);
        assert.equal(st2.ownQuiet, true);
        assert.equal(st2.friendQuiet, true);
        assert.equal(st2.ownRemainSec, null);
    } finally {
        store.getAutomation = prevGetAuto;
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});

test('好友餐厅偷师与互动先通过 VisitService.EnterScene 进入场景 3，结束后总是 LeaveScene 离开', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const calls = [];
    try {
        network.sendMsgAsync = async (service, method, body) => {
            calls.push(`${service}.${method}`);
            if (method === 'EnterScene') {
                const req = types.RstEnterSceneRequest.decode(body);
                assert.equal(Number(req.host_gid), 556677);
                assert.equal(Number(req.global_scene_id), 3);
                assert.equal(Number(req.reason), 2);
                return { body: types.RstEnterSceneReply.encode({ global_scene_id: 3 }).finish() };
            }
            if (method === 'GetStudyCandidates') {
                return { body: types.RstGetStudyCandidatesReply.encode({ candidates: [] }).finish() };
            }
            if (method === 'LeaveScene') {
                const req = types.RstLeaveSceneRequest.decode(body);
                assert.equal(Number(req.host_gid), 556677);
                assert.equal(Number(req.global_scene_id), 3);
                return { body: types.RstLeaveSceneReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        const actions = require('../dist/services/restaurant/actions');
        const reply = await actions.execute('getStudyCandidates', { hostGid: 556677, hostType: 0 });
        assert.deepEqual(reply.candidates, []);
        assert.deepEqual(calls, [
            'gamepb.visitpb.VisitService.EnterScene',
            'gamepb.restaurantpb.RestaurantStudyService.GetStudyCandidates',
            'gamepb.visitpb.VisitService.LeaveScene',
        ]);
    } finally {
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
    }
});

test('餐厅仓库通过 ItemService.GetBag(global_scene_id=3) 读取全部实体道具、格子上限与可用状态', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    try {
        network.sendMsgAsync = async (service, method, body) => {
            assert.equal(service, 'gamepb.itempb.ItemService');
            assert.equal(method, 'GetBag');
            const req = types.RstGetBagRequest.decode(body);
            assert.equal(Number(req.global_scene_id), 3);
            return {
                body: types.RstGetBagReply.encode({
                    global_scene_id: 3,
                    max_grid_num: 210,
                    curr_grid_num: 4,
                    physical_items: [
                        { id: 80041, count: 124 },
                        { id: 390001, count: 10 },
                        { id: 6021, count: 2 },
                        { id: 390003, count: 2 },
                    ],
                }).finish(),
            };
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        const rstService = require('../dist/services/restaurant/service');
        const bag = await rstService.getRestaurantBagData();
        assert.equal(bag.capacity, 210);
        assert.equal(bag.usedSlots, 4);
        assert.equal(bag.items.length, 4);
        const takeout = bag.items.find(x => x.itemId === 80041);
        const trash = bag.items.find(x => x.itemId === 390001);
        const flower = bag.items.find(x => x.itemId === 6021);
        const phone = bag.items.find(x => x.itemId === 390003);
        assert.equal(takeout.count, 124);
        assert.equal(takeout.canUse, true);
        assert.equal(takeout.effect, '餐厅外卖');
        assert.equal(trash.canUse, false);
        assert.equal(flower.canUse, true);
        assert.equal(phone.canUse, false);
    } finally {
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
    }
});

test('餐厅货币总览从场景 3 背包读取美食金币(1034)、厨神券(1036)、钻石(1004)与时钟(1035)，不混入农场点券/金豆豆', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    try {
        network.sendMsgAsync = async (service, method) => {
            assert.equal(service, 'gamepb.itempb.ItemService');
            assert.equal(method, 'GetBag');
            return {
                body: types.RstGetBagReply.encode({
                    global_scene_id: 3,
                    max_grid_num: 210,
                    curr_grid_num: 4,
                    virtual_items: [
                        { id: 1034, count: 59944 },
                        { id: 1036, count: 356 },
                        { id: 1004, count: 12 },
                        { id: 1035, count: 3600 },
                    ],
                    physical_items: [],
                }).finish(),
            };
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        const rstService = require('../dist/services/restaurant/service');
        const currencies = await rstService.readRestaurantCurrencies();
        assert.deepEqual(currencies, {
            foodCoin: 59944,
            chefTicket: 356,
            diamond: 12,
            clockSeconds: 3600,
        });
    } finally {
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
    }
});

test('餐厅一键换肤必须先调用 PreviewSaveLayout 再调用 SaveLayout，且商城余额校验正确', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const calls = [];
    try {
        network.sendMsgAsync = async (service, method) => {
            calls.push(`${service}.${method}`);
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { layout: { layout_id: 1 } } }).finish() };
            }
            if (method === 'GetLayout') {
                return {
                    body: types.RstGetLayoutReply.encode({
                        layout: {
                            layout_id: 1,
                            name: '默认方案',
                            furnitures: [{
                                instance_id: 101,
                                item_id: 18010001,
                                placement: { zone_id: 102, position_x: 5, position_y: 5, direction: 2 },
                                skin: { skin_id: 180100010001 },
                            }],
                        },
                    }).finish(),
                };
            }
            if (method === 'GetBuildInventory') {
                return {
                    body: types.RstGetBuildInventoryReply.encode({
                        skin_ids: [180100010001, 180100010009],
                    }).finish(),
                };
            }
            if (method === 'PreviewSaveLayout') {
                return { body: types.RstPreviewSaveLayoutReply.encode({}).finish() };
            }
            if (method === 'SaveLayout') {
                return { body: types.RstSaveLayoutReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        const actions = require('../dist/services/restaurant/actions');
        const res = await actions.execute('autoEquipBestSkins');
        assert.equal(res.updatedCount, 1);
        assert.equal(res.scoreGain, 350);
        const previewIdx = calls.indexOf('gamepb.restaurantpb.RestaurantBuildService.PreviewSaveLayout');
        const saveIdx = calls.indexOf('gamepb.restaurantpb.RestaurantBuildService.SaveLayout');
        assert.ok(previewIdx > 0 && saveIdx === previewIdx + 1, 'SaveLayout 前必须先 PreviewSaveLayout');
    } finally {
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
    }

    const mall = require('../dist/services/restaurant/mall');
    const balances = new Map([[1036, 100], [1004, 0]]);
    const affordable = mall.mapMallProduct({
        goods_id: 1, name: '10份小份外卖', price: { id: 1036, count: 84 }, is_free: false, is_available: false,
    }, 9, balances);
    assert.equal(affordable.isAvailable, true);
    assert.equal(affordable.price.name, '厨神券');
    assert.equal(affordable.price.balance, 100);
    assert.equal(affordable.remaining, null);
    const limited = mall.mapMallProduct({
        goods_id: 3, name: '限购外卖包', price: { id: 1036, count: 50 }, is_free: false, is_available: true,
        purchase_limit: { limit_type: 1, bought_count: 2, limit_count: 5 },
    }, 8, balances);
    assert.equal(limited.remaining, 3);
    assert.equal(limited.price.balance, 100);
    const poor = mall.mapMallProduct({
        goods_id: 2, name: '钻石商品', price: { id: 1004, count: 10 }, is_free: false, is_available: false,
    }, 9, balances);
    assert.equal(poor.isAvailable, false);
    assert.equal(poor.unavailableReason, '余额不足');
    assert.equal(poor.price.balance, 0);

    // 校验 purchaseGoods 数量透传与边界拦截
    const sentRequests = [];
    const prevSendForMall = network.sendMsgAsync;
    const mallPath = require.resolve('../dist/services/restaurant/mall');
    try {
        network.sendMsgAsync = async (service, method, body) => {
            assert.equal(service, 'gamepb.mallpb.MallService');
            assert.equal(method, 'Purchase');
            const req = types.PurchaseRequest.decode(body);
            sentRequests.push({ goods_id: Number(req.goods_id), count: Number(req.count) });
            return {
                body: types.PurchaseResponse.encode(types.PurchaseResponse.create({
                    success: true,
                    goods_id: req.goods_id,
                    reward_items: [{ id: 80043, count: Number(req.count) }],
                })).finish(),
            };
        };
        delete require.cache[mallPath];
        const mallFresh = require('../dist/services/restaurant/mall');
        const res = await mallFresh.purchaseGoods(9002, 5);
        assert.equal(res.success, true);
        assert.deepEqual(sentRequests, [{ goods_id: 9002, count: 5 }]);
        assert.deepEqual(res.rewards.map(r => ({ id: r.id, count: r.count })), [{ id: 80043, count: 5 }]);

        for (const badCount of [0, -1, 1.5, 10000, Number.NaN]) {
            await assert.rejects(() => mallFresh.purchaseGoods(9002, badCount), (err) => err && err.code === 'INVALID_PURCHASE_COUNT');
        }
        for (const badGoodsId of [0, -2, 1.2, Number.NaN]) {
            await assert.rejects(() => mallFresh.purchaseGoods(badGoodsId, 1), (err) => err && err.code === 'INVALID_GOODS_ID');
        }
    } finally {
        network.sendMsgAsync = prevSendForMall;
        delete require.cache[mallPath];
    }
});

test('餐厅好友互动采用短切片非阻塞调度：大延迟不锁内 sleep、无垃圾不调 CleanTrash、蹭饭 1054605/1054606 不中断清垃圾', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const { CONFIG } = require('../dist/config/config');
    const cfg = require('../dist/config/restaurant-automation');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const prevPlatform = CONFIG.platform;
    const calls = [];
    const fakeWs = { readyState: 1 };
    const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };

    try {
        CONFIG.platform = 'wx';
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => {
            calls.push(`LoginScene:${id}`);
            fakeUser.globalSceneId = id;
            return { global_scene_id: id };
        };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_study: false,
            restaurant_auto_friend_interact: true,
            restaurant_friend_check_min_seconds: 300,
            restaurant_friend_check_max_seconds: 300,
            restaurant_study_delay_seconds: 10,
        });
        network.sendMsgAsync = async (service, method) => {
            calls.push(`${service}.${method}`);
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { profile: { level: 10, name: '测试餐厅' } } }).finish() };
            }
            if (method === 'GetAll') {
                return {
                    body: types.GetAllFriendsReply.encode({
                        game_friends: [
                            { gid: 2001, name: '好友A', restaurant: { social: { can_mooch: true, can_clean_trash: true } } },
                            { gid: 2002, name: '好友B', restaurant: { social: { can_mooch: false, can_clean_trash: true } } },
                        ],
                    }).finish(),
                };
            }
            if (method === 'EnterScene') {
                return { body: types.RstEnterSceneReply.encode({ global_scene_id: 3 }).finish() };
            }
            if (method === 'LeaveScene') {
                return { body: types.RstLeaveSceneReply.encode({}).finish() };
            }
            if (method === 'MoochDish') {
                const err = new Error('gamepb.restaurantpb.RestaurantSocialService.MoochDish 错误: code=1054606 TA 的餐厅已经被蹭光了');
                err.code = 1054606;
                throw err;
            }
            if (method === 'GetRestaurantVisitorView') {
                return { body: types.RstGetRestaurantVisitorViewReply.encode({ restaurant: { social: { trashes: [] } } }).finish() };
            }
            if (method === 'CleanTrash') {
                throw new Error('不应在 trashes 为空时调用 CleanTrash');
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        rstAuto.resetSchedule();

        const startedAt = Date.now();
        await rstAuto.run();
        const elapsedMs = Date.now() - startedAt;

        assert.ok(elapsedMs < 3000, `大延迟下必须立即切片释放锁，实际耗时 ${elapsedMs}ms`);
        assert.equal(calls.filter(c => c.endsWith('.EnterScene')).length, 1, '大延迟下每次切片最多拜访 1 位好友');
        assert.equal(calls.filter(c => c.endsWith('.CleanTrash')).length, 0, '无垃圾时绝不调用 CleanTrash');
        assert.equal(fakeUser.globalSceneId, 1, '切片结束后必须恢复到场景 1');
        const nextRemainSec = rstAuto.getPatrolStatus(0).friendRemainSec;
        assert.ok(nextRemainSec !== null && nextRemainSec <= 12, `应按偷师延迟排程短续跑，实际 ${nextRemainSec}s`);
    } finally {
        CONFIG.platform = prevPlatform;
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

test('餐厅接口超时白名单、普通模式场景 3 回包放宽与 LeaveScene 超时豁免均已到位', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const wmSrc = fs.readFileSync(path.join(__dirname, '../src/runtime/worker-manager.ts'), 'utf8');
    assert.match(wmSrc, /getRestaurantPage:\s*60000/);
    assert.match(wmSrc, /operateRestaurant:\s*60000/);
    const netSrc = fs.readFileSync(path.join(__dirname, '../src/utils/network.ts'), 'utf8');
    assert.match(netSrc, /globalSceneId !== 3 && !data\?\.length/);
    assert.match(netSrc, /\[场景登录\] 回包不完整/);
    assert.match(netSrc, /methodName !== 'LeaveScene'/);
    assert.match(netSrc, /methodName !== 'LeaveHomestead'/);
    const gwSrc = fs.readFileSync(path.join(__dirname, '../src/session/gateway-worker.ts'), 'utf8');
    assert.match(gwSrc, /\[场景登录\] 回包不完整/);
});

test('餐厅 useItem 未传 uid 时自动补查场景 3 背包 uid，遇到 1000020 降级重试参数组合', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const prevUser = network.getUserState;
    const useReqs = [];
    try {
        network.getUserState = () => ({ gid: 9001, globalSceneId: 3, unlockedSceneIds: [1, 2, 3] });
        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetBag') {
                return {
                    body: types.RstGetBagReply.encode({
                        global_scene_id: 3,
                        physical_items: [{ id: 80041, count: 5, uid: 778899 }],
                    }).finish(),
                };
            }
            if (method === 'Use') {
                const req = types.UseRequest.decode(body);
                useReqs.push({
                    id: Number(req.item?.id || 0),
                    uid: Number(req.item?.uid || 0),
                    hasTarget: !!req.target,
                    useConfigId: req.target ? Number(req.target.use_config_id || 0) : null,
                });
                if (useReqs.length === 1) {
                    const err = new Error('code=1000020 请求参数错误');
                    err.code = 1000020;
                    throw err;
                }
                return { body: types.UseReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        const actions = require('../dist/services/restaurant/actions');
        const res = await actions.execute('useItem', { itemId: 80041, count: 1, hostGid: 9001, useConfigId: 0 });
        assert.ok(res.reply);
        assert.equal(useReqs.length, 2);
        assert.equal(useReqs[0].uid, 778899);
        assert.equal(useReqs[1].uid, 778899);
    } finally {
        network.sendMsgAsync = prevSend;
        network.getUserState = prevUser;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
    }
});

test('餐厅自动偷师跳过上次派驻好友、遇 1054105 立即收手，且自家垃圾清理独立于 can_clean_trash', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurant-automation');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const enteredHosts = [];
    let cleanTrashCalls = 0;

    try {
        CONFIG.platform = 'wx';
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => {
            fakeUser.globalSceneId = id;
            return { global_scene_id: id };
        };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: true,
            restaurant_auto_study: true,
            restaurant_auto_friend_interact: false,
            restaurant_check_min_seconds: 300,
            restaurant_check_max_seconds: 300,
            restaurant_friend_check_min_seconds: 300,
            restaurant_friend_check_max_seconds: 300,
            restaurant_study_delay_seconds: 0,
        });
        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 10, name: '测试餐厅' },
                            social: { can_clean_trash: false, trashes: [{ trash_id: 1 }], social_items: [] },
                        },
                    }).finish(),
                };
            }
            if (method === 'CleanTrash') {
                cleanTrashCalls++;
                return { body: types.RstCleanTrashReply.encode({ cleaned_count: 1 }).finish() };
            }
            if (method === 'GetStudyDispatches') {
                return {
                    body: types.RstGetStudyDispatchesReply.encode({
                        records: [{ dispatch_id: 9, host_gid: 3001, state: 3, end_at_ms: Date.now() - 60_000 }],
                    }).finish(),
                };
            }
            if (method === 'GetAll') {
                return {
                    body: types.GetAllFriendsReply.encode({
                        game_friends: [
                            { gid: 3001, name: '上次好友', restaurant: { study: { can_study: true } } },
                            { gid: 3002, name: '好友2', restaurant: { study: { can_study: true } } },
                            { gid: 3003, name: '好友3', restaurant: { study: { can_study: true } } },
                        ],
                    }).finish(),
                };
            }
            if (method === 'EnterScene') {
                const req = types.RstEnterSceneRequest.decode(body);
                enteredHosts.push(Number(req.host_gid));
                return { body: types.RstEnterSceneReply.encode({ global_scene_id: 3 }).finish() };
            }
            if (method === 'LeaveScene') {
                return { body: types.RstLeaveSceneReply.encode({}).finish() };
            }
            if (method === 'GetStudyCandidates') {
                return {
                    body: types.RstGetStudyCandidatesReply.encode({
                        candidates: [{ dish_id: 1901003, total_proficiency: 0, proficiency_cap: 100 }],
                    }).finish(),
                };
            }
            if (method === 'DispatchStudy') {
                const err = new Error('code=1054105 已在其他好友餐厅偷师');
                err.code = 1054105;
                throw err;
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

        assert.equal(cleanTrashCalls, 1, 'can_clean_trash 为 false 时仍应按 restaurant_auto_clean_trash 清理自家垃圾');
        assert.deepEqual(enteredHosts, [3002], '应跳过上次偷师好友 3001，且在 3002 收到 1054105 后立刻停止不再探访 3003');
    } finally {
        CONFIG.platform = prevPlatform;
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

test('餐厅自动研发遇 1054209 自动探测正确食材种类数并完成研发', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurant-automation');
    const rstCfg = require('../dist/config/restaurantConfig');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const sampleDish = rstCfg.dishes.find(d => String(d.candidate_ingredients || '').split(/[;，,|]/).filter(Boolean).length >= 3);
    assert.ok(sampleDish, '应找到至少含 3 种候选食材的菜谱');
    const dishId = Number(sampleDish.dish_id);

    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const triedLengths = [];
    let researchedId = 0;

    try {
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_research: true,
            restaurant_auto_study: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_check_min_seconds: 300,
            restaurant_check_max_seconds: 300,
        });
        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { profile: { level: 99, name: '测试餐厅' }, score: { decor_level: 99 } } }).finish() };
            }
            if (method === 'GetAllRecipeProgress') {
                return { body: types.RstRecipeProgressOverview.encode({ recipes: { [dishId]: { dish_id: dishId, recipe_state: 1 } } }).finish() };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 9999999 }] }).finish() };
            }
            if (method === 'TrialRecipe') {
                const req = types.RstTrialRecipeRequest.decode(body);
                const len = (req.ingredient_ids || []).length;
                triedLengths.push(len);
                // 刻意让初始食材数触发 1054209，换到另一种数量（3 或 2）即成功
                const expectedLen = Number(sampleDish.ingredient_count) === 3 ? 2 : 3;
                if (len !== expectedLen) {
                    const err = new Error('code=1054209 试配食材种类数错误');
                    err.code = 1054209;
                    throw err;
                }
                return { body: types.RstTrialRecipeReply.encode({ matched: true }).finish() };
            }
            if (method === 'ResearchRecipe') {
                const req = types.RstResearchRecipeRequest.decode(body);
                researchedId = Number(req.dish_id);
                return { body: types.RstResearchRecipeReply.encode({ recipe: { dish_id: researchedId, recipe_state: 4 } }).finish() };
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

        assert.ok(triedLengths.length >= 2, `遇 1054209 后应尝试切换食材数量，实际尝试 ${JSON.stringify(triedLengths)}`);
        assert.equal(researchedId, dishId, '探测出正确食材数量后应成功发起研发');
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

test('餐厅自动雇佣识别 max=0 空位、兼容 NPC(gid=0) 与好友并按岗位对口与品阶智能排班', async () => {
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
    const hiredTargets = [];

    try {
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_hire: true,
            restaurant_auto_study: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_check_min_seconds: 300,
            restaurant_check_max_seconds: 300,
        });
        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { profile: { level: 20, name: '测试餐厅' } } }).finish() };
            }
            if (method === 'GetEmployOverview') {
                return {
                    body: types.RstGetEmployOverviewResponse.encode({
                        employer_state: {
                            max_staffs: 4,
                            staffs: [{ staff_id: 1, job: 3, cfg_id: 901 }],
                            // 关键：服务员(1)与厨师(2)的 max=0 代表无单岗上限，安保(3) max=1 已满
                            quotas: [
                                { job: 1, count: 0, max: 0 },
                                { job: 2, count: 0, max: 0 },
                                { job: 3, count: 1, max: 1 },
                            ],
                        },
                    }).finish(),
                };
            }
            if (method === 'GetStaffCandidates') {
                return {
                    body: types.RstGetStaffCandidatesResponse.encode({
                        candidates: [
                            // 低品阶好友（非厨师特长）
                            {
                                target: { source: 2, gid: 5001, name: '普通好友' },
                                state: 1,
                                buffs: [{ grade: 1, effect_value: 10, scope_role: 1 }],
                                hire_costs: [{ tier_id: 1, wage: 100, hire_sec: 3600 }],
                            },
                            // 高品阶厨师 NPC（gid=0，岗位 2 对口 + 品阶 5）
                            {
                                target: { source: 1, gid: 0, name: '特级大厨NPC' },
                                state: 1,
                                working_job: 2,
                                cfg_id: 802,
                                buffs: [{ grade: 5, effect_value: 500, scope_role: 2 }],
                                hire_costs: [{ tier_id: 2, wage: 200, hire_sec: 7200 }],
                            },
                        ],
                    }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 5000 }] }).finish() };
            }
            if (method === 'HireStaff') {
                const req = types.RstHireStaffRequest.decode(body);
                if (req.targets?.[0]) hiredTargets.push(req.targets[0]);
                return { body: types.RstHireStaffResponse.encode({ results: [{ source: 1, code: 0 }] }).finish() };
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

        const hiredTarget = hiredTargets[0] || null;
        assert.ok(hiredTarget, '应成功雇佣候选员工');
        assert.equal(Number(hiredTarget.source), 1);
        assert.equal(Number(hiredTarget.cfg_id), 802, '应优先选择高品阶岗位对口大厨 NPC');
        assert.equal(Number(hiredTarget.job), 2, '应排到对口的厨师岗位(max=0 不被误判为无空位)');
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

test('爆单计划解码支持 groups 分组轨道档位与条件进度，且不误判未解锁进阶已领免费档为可领', async () => {
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();
    const rstService = require('../dist/services/restaurant/service');

    const encoded = types.ActivityListReply.encode({
        activities: [{
            activity: { activity_id: 222, group_id: 200, name: '爆单计划' },
            growth_fund: {
                unlocked: false,
                level: 6,
                score: 320,
                groups: [{
                    group_id: 1,
                    unlocked: false,
                    level: 6,
                    has_claimable_reward: true,
                    tiers: [
                        {
                            tier_id: 1,
                            group_id: 1,
                            state: 2,
                            free_claimed: true,
                            premium_claimed: false,
                            reached: true,
                            claimable: false,
                            conditions: [{ type: 'level', current_value: 6, target_value: 2, reached: true }],
                            free_rewards: [{ id: 1034, count: 500 }],
                            reward: [{ id: 1036, count: 20 }],
                        },
                        {
                            tier_id: 2,
                            group_id: 1,
                            state: 2,
                            free_claimed: false,
                            premium_claimed: false,
                            reached: true,
                            claimable: true,
                            conditions: [{ type: 'level', current_value: 6, target_value: 5, reached: true }],
                            free_rewards: [{ id: 1034, count: 1000 }],
                            reward: [{ id: 1036, count: 50 }],
                        },
                    ],
                }],
            },
        }],
    }).finish();
    const decoded = types.ActivityListReply.decode(encoded);
    const funds = rstService.growthFundsFromReply(decoded);
    assert.equal(funds.length, 1);
    assert.equal(funds[0].level, 6);
    assert.equal(funds[0].score, 320);
    assert.equal(funds[0].tiers.length, 2);
    assert.equal(funds[0].tiers[0].claimable, false);
    assert.equal(funds[0].tiers[0].freeClaimed, true);
    assert.equal(funds[0].tiers[0].conditions[0].target, 2);
    assert.equal(funds[0].tiers[1].claimable, true);
});

test('餐厅极速偷师优先选择主餐，再按熟练度缺口与时长排序', () => {
    const cfg = require('../dist/config/restaurantConfig');
    const rstAuto = require('../dist/services/restaurant/automation');
    const mainDishes = cfg.dishes.filter(d => d.dish_type === '主餐');
    const sideDish = cfg.dishes.find(d => d.dish_type === '配餐');
    assert.ok(mainDishes.length >= 2 && sideDish, '应包含主餐与配餐配置');

    const candidates = [
        // 配餐缺口最小（1），极速模式下仍应排在主餐后面
        { dish_id: sideDish.dish_id, total_proficiency: 9, proficiency_cap: 10, preview: { plan_study_sec: 60 } },
        // 主餐 A 缺口 8
        { dish_id: mainDishes[0].dish_id, total_proficiency: 2, proficiency_cap: 10, preview: { plan_study_sec: 120 } },
        // 主餐 B 缺口 3（极速模式应居首）
        { dish_id: mainDishes[1].dish_id, total_proficiency: 7, proficiency_cap: 10, preview: { plan_study_sec: 180 } },
    ];
    const fastSorted = [...candidates].sort((a, b) => rstAuto.compareStudyCandidate(a, b, true));
    assert.equal(fastSorted[0].dish_id, mainDishes[1].dish_id);
    assert.equal(fastSorted[1].dish_id, mainDishes[0].dish_id);
    assert.equal(fastSorted[2].dish_id, sideDish.dish_id);

    // 普通模式保持高缺口优先
    const normalSorted = [...candidates].sort((a, b) => rstAuto.compareStudyCandidate(a, b, false));
    assert.equal(normalSorted[0].dish_id, mainDishes[0].dish_id);
});

test('餐厅好友互动按好友人数动态调整冷却并跨批次轮转游标，cleaned_count=0 不误计成功', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurant-automation');
    const { CONFIG } = require('../dist/config/config');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const visitedHosts = [];
    const cleanedHosts = [];

    try {
        CONFIG.platform = 'wx';
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_study: false,
            restaurant_auto_send_flower: false,
            restaurant_auto_friend_interact: true,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_event_claim: false,
            restaurant_friend_check_min_seconds: 20,
            restaurant_friend_check_max_seconds: 20,
        });

        const friendList = [4001, 4002, 4003, 4004, 4005].map(gid => ({
            gid,
            name: `好友${gid}`,
            restaurant: { social: { can_mooch: false, can_clean_trash: true } },
        }));

        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { profile: { level: 10, name: '测试餐厅' } } }).finish() };
            }
            if (method === 'GetAll') {
                return { body: types.GetAllFriendsReply.encode({ game_friends: friendList }).finish() };
            }
            if (method === 'EnterScene') {
                const req = types.RstEnterSceneRequest.decode(body);
                visitedHosts.push(Number(req.host_gid));
                return { body: types.RstEnterSceneReply.encode({}).finish() };
            }
            if (method === 'LeaveScene') {
                return { body: types.RstLeaveSceneReply.encode({}).finish() };
            }
            if (method === 'GetRestaurantVisitorView') {
                return {
                    body: types.RstGetRestaurantVisitorViewReply.encode({
                        restaurant: { social: { trashes: [{ trash_id: 901 }] } },
                    }).finish(),
                };
            }
            if (method === 'CleanTrash') {
                const req = types.RstCleanTrashRequest.decode(body);
                const hostGid = Number(req.host_gid);
                cleanedHosts.push(hostGid);
                // 4001 模拟服务端返回 cleaned_count=0（未实际清掉），其余返回 1
                return { body: types.RstCleanTrashReply.encode({ cleaned_count: hostGid === 4001 ? 0 : 1 }).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');

        // 验证按好友人数动态缩放的冷却公式
        assert.equal(rstAuto.computeFriendInteractCooldownMs(30, true), 20 * 60_000);
        assert.equal(rstAuto.computeFriendInteractCooldownMs(30, false), 45 * 60_000);
        assert.ok(rstAuto.computeFriendInteractCooldownMs(300, true) > 30 * 60_000, '300 位好友时冷却应高于 30 分钟');
        assert.ok(rstAuto.computeFriendInteractCooldownMs(500, true) > rstAuto.computeFriendInteractCooldownMs(300, true));
        assert.equal(rstAuto.computeFriendInteractCooldownMs(2000, true), 90 * 60_000, '正常冷却封顶 90 分钟');
        assert.equal(rstAuto.computeFriendInteractCooldownMs(2000, false), 120 * 60_000, '空扫冷却封顶 120 分钟');

        rstAuto.resetSchedule();
        // 第一批：应只扫前 3 位 [4001, 4002, 4003] 并排 10 秒接力
        await rstAuto.run();
        assert.deepEqual(visitedHosts, [4001, 4002, 4003]);
        assert.deepEqual(cleanedHosts, [4001, 4002, 4003]);

        // 模拟 10 秒接力到期：利用 Date.now 前进 11 秒跑第二批，应沿着游标扫 [4004, 4005] 而不回扫 4001..4003
        const realNow = Date.now;
        Date.now = () => realNow() + 11_000;
        try {
            await rstAuto.run();
        } finally {
            Date.now = realNow;
        }
        assert.deepEqual(visitedHosts, [4001, 4002, 4003, 4004, 4005]);
    } finally {
        CONFIG.platform = prevPlatform;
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

test('餐厅自动摆放家具无合法空位时自动冷却 60 分钟，避免每轮刷屏 PreviewSaveLayout 1054405', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const decorHubModel = require('../dist/models/decor-hub');
    const cfg = require('../dist/config/restaurant-automation');
    const rstCfg = require('../dist/config/restaurantConfig');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const sampleTable = rstCfg.furniture.find(f => f.furniture_type === '桌椅');
    assert.ok(sampleTable, '应包含桌椅家具配置');
    const tableTypeId = Object.keys(rstCfg.FURNITURE_TYPE_NAMES).find(k => rstCfg.FURNITURE_TYPE_NAMES[k] === '桌椅');

    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const prevGetScheme = decorHubModel.getUserSchemeRecord;
    const prevAccountIdEnv = process.env.FARM_ACCOUNT_ID;
    let previewCalls = 0;
    const seenExpectedCodes = [];

    try {
        process.env.FARM_ACCOUNT_ID = '999';
        decorHubModel.getUserSchemeRecord = () => ({
            selectedType: 'curated',
            selectedId: 'test_scheme',
            selectedTitle: '测试方案',
            selectedPayload: {
                width: 12,
                height: 12,
                items: [{ itemId: Number(sampleTable.id), zoneId: 102, x: 9, y: 6, direction: 4 }],
            },
        });
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_study: false,
            restaurant_auto_send_flower: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_event_claim: false,
            restaurant_auto_build: true,
            restaurant_check_min_seconds: 20,
            restaurant_check_max_seconds: 20,
        });

        network.sendMsgAsync = async (service, method, _body, options) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 5, name: '测试餐厅' },
                            score: { decor_level: 1 },
                            layout: { layout_id: 1, furnitures: [] },
                            expansion: { count: 99 },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetLayout') {
                return {
                    body: types.RstGetLayoutReply.encode({
                        layout: { layout_id: 1, name: '默认布局', furnitures: [], covers: [] },
                    }).finish(),
                };
            }
            if (method === 'GetBuildInventory') {
                return {
                    body: types.RstGetBuildInventoryReply.encode({
                        furnitures: [{ instance_id: 101, item_id: Number(sampleTable.id) }],
                        limit_by_furniture_type: { [Number(tableTypeId)]: 10 },
                    }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 0 }] }).finish() };
            }
            if (method === 'PreviewSaveLayout') {
                previewCalls++;
                if (options?.expectedErrorCodes) seenExpectedCodes.push(...options.expectedErrorCodes);
                const err = new Error('code=1054405 家具占格不符合该类型的摆放范围');
                err.code = 1054405;
                throw err;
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
        const firstRoundCalls = previewCalls;
        assert.ok(firstRoundCalls > 0, '首轮应试探 PreviewSaveLayout');
        assert.ok(seenExpectedCodes.includes(1054405), '试探 PreviewSaveLayout 应将 1054405 标为预期错误码');

        // 模拟 5 分钟后第二轮巡查：应命中 60 分钟冷却，不再发送 PreviewSaveLayout
        const realNow = Date.now;
        Date.now = () => realNow() + 5 * 60_000;
        try {
            await rstAuto.run();
        } finally {
            Date.now = realNow;
        }
        assert.equal(previewCalls, firstRoundCalls, '冷却期内不应再次试探 PreviewSaveLayout');
    } finally {
        network.sendMsgAsync = prevSend;
        network.loginGameScene = prevLoginScene;
        network.getUserState = prevGetUserState;
        network.getWs = prevGetWs;
        store.getAutomation = prevGetAuto;
        decorHubModel.getUserSchemeRecord = prevGetScheme;
        if (prevAccountIdEnv === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = prevAccountIdEnv;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});

test('偷师待缴钻石学费(1004)自动拦截防扣钻，遇 1054111 冷却防空转', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const cfg = require('../dist/config/restaurant-automation');
    const { CONFIG } = require('../dist/config/config');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    let payCalls = 0;

    try {
        CONFIG.platform = 'wx';
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_study: true,
            restaurant_auto_send_flower: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_event_claim: false,
            restaurant_friend_check_min_seconds: 20,
            restaurant_friend_check_max_seconds: 20,
        });
        network.sendMsgAsync = async (service, method) => {
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { profile: { level: 10, name: '测试餐厅' } } }).finish() };
            }
            if (method === 'GetStudyDispatches') {
                return {
                    body: types.RstGetStudyDispatchesReply.encode({
                        records: [{ dispatch_id: 7788, state: 2, host_gid: 3001, dish_id: 1901001, tuition: { id: 1004, count: 50 } }],
                    }).finish(),
                };
            }
            if (method === 'PayStudyTuition') {
                payCalls++;
                return { body: types.RstPayStudyTuitionReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${service}.${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        const rstActions = require('../dist/services/restaurant/actions');
        rstAuto.resetSchedule();

        await rstAuto.run();
        assert.equal(payCalls, 0, '自动偷师不得自动支付钻石(1004)学费');

        // 手动调用未显式 allowDiamond 也必须被拦截
        await assert.rejects(
            () => rstActions.execute('payStudyTuition', { dispatchId: 7788 }),
            err => err.code === 'STUDY_TUITION_DIAMOND_BLOCKED',
        );
        assert.equal(payCalls, 0);

        // 用户确认后传入 allowDiamond: true 才放行
        await rstActions.execute('payStudyTuition', { dispatchId: 7788, allowDiamond: true });
        assert.equal(payCalls, 1);
    } finally {
        CONFIG.platform = prevPlatform;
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

test('自动偷师按好友菜系与餐厅等级剪枝，该等级下菜谱已全满熟练度时跳过，升级后自动恢复', () => {
    const rstCfg = require('../dist/config/restaurantConfig');
    const rstAuto = require('../dist/services/restaurant/automation');

    const cuisineId = Number(rstCfg.cuisines[0].cuisine_id);
    const lowLevelDishes = rstCfg.dishes.filter(d =>
        Number(d.cuisine_id) === cuisineId
        && Number(d.proficiency_cap) > 0
        && (rstCfg.parseRestaurantCondition(d.cond).restaurantLevel || 0) <= 3,
    );
    const higherDish = rstCfg.dishes.find(d =>
        Number(d.cuisine_id) === cuisineId
        && Number(d.proficiency_cap) > 0
        && (rstCfg.parseRestaurantCondition(d.cond).restaurantLevel || 0) > 3,
    );
    assert.ok(lowLevelDishes.length > 0 && higherDish, '应找到同菜系低等级与高等级菜谱');

    // 将 3 级及以下全部菜品设为满熟练度，高等级菜品设为 0
    const myProf = new Map();
    for (const d of lowLevelDishes) myProf.set(Number(d.dish_id), Number(d.proficiency_cap));
    myProf.set(Number(higherDish.dish_id), 0);

    assert.equal(rstAuto.hasUnmasteredDishForCuisineLevel(cuisineId, 3, myProf), false, '好友 3 级时该菜系低级菜已全满，应直接剪枝跳过');
    const highLevel = rstCfg.parseRestaurantCondition(higherDish.cond).restaurantLevel;
    assert.equal(rstAuto.hasUnmasteredDishForCuisineLevel(cuisineId, highLevel, myProf), true, '好友升级解锁新菜后应自动恢复查看');
});

test('restaurant_research_priority 默认 high 并正确归一化 low 与非法值', () => {
    const cfg = require('../dist/config/restaurant-automation');
    assert.equal(cfg.RESTAURANT_AUTOMATION_DEFAULTS.restaurant_research_priority, 'high');
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_research_priority', 'low'), 'low');
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_research_priority', 'high'), 'high');
    assert.equal(cfg.normalizeRestaurantSetting('restaurant_research_priority', 'invalid'), 'high');
    assert.equal('restaurant_auto_place_decor' in cfg.RESTAURANT_AUTOMATION_DEFAULTS, false);
    assert.equal('restaurant_auto_replace_low_decor' in cfg.RESTAURANT_AUTOMATION_DEFAULTS, false);
    assert.equal(cfg.RESTAURANT_OWN_SWITCH_KEYS.includes('restaurant_auto_place_decor'), false);
    assert.equal(cfg.RESTAURANT_OWN_SWITCH_KEYS.includes('restaurant_auto_replace_low_decor'), false);
});

test('applySelectedScheme 重排已摆家具、补摆空闲件、统计超界 deferredCount 并拦截钻石消耗', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const decorHubModel = require('../dist/models/decor-hub');
    const { types } = require('../dist/utils/proto');
    const prevSend = network.sendMsgAsync;
    const prevGetScheme = decorHubModel.getUserSchemeRecord;
    const prevAccountIdEnv = process.env.FARM_ACCOUNT_ID;
    const prevGetAuto = store.getAutomation;

    let savedChange = null;
    let diamondMode = false;
    try {
        process.env.FARM_ACCOUNT_ID = 'test-apply-scheme';
        store.getAutomation = () => ({});
        decorHubModel.getUserSchemeRecord = () => ({
            selectedType: 'curated',
            selectedId: 'curated_test',
            selectedTitle: '测试方案',
            updatedAt: 1000,
            selectedPayload: {
                width: 14,
                height: 14,
                items: [
                    // 边界内：已摆桌椅 #1 需要从 (10,6) 移到 (9,6)
                    { itemId: 18010001, zoneId: 102, x: 9, y: 6, direction: 4 },
                    // 边界内：仓库空闲桌椅 #2 需要补摆到 (9,8)
                    { itemId: 18010001, zoneId: 102, x: 9, y: 8, direction: 4 },
                    // 超出 12×12 边界（maxX=14）：应计入 deferredCount
                    { itemId: 18010001, zoneId: 102, x: 15, y: 6, direction: 4 },
                ],
            },
        });
        network.sendMsgAsync = async (_service, method, body) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 5, name: '测试餐厅' },
                            score: { decor_level: 1 },
                            layout: { layout_id: 1, furnitures: [] },
                            expansion: { x_size: 12, y_size: 12 },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetLayout') {
                return {
                    body: types.RstGetLayoutReply.encode({
                        layout: {
                            layout_id: 1,
                            name: '默认布局',
                            furnitures: [
                                {
                                    instance_id: 1,
                                    item_id: 18010001,
                                    placement: { zone_id: 102, position_x: 10, position_y: 6, direction: 4 },
                                },
                            ],
                            covers: [],
                        },
                    }).finish(),
                };
            }
            if (method === 'GetBuildInventory') {
                return {
                    body: types.RstGetBuildInventoryReply.encode({
                        furnitures: [{ instance_id: 2, item_id: 18010001 }],
                        limit_by_furniture_type: { 1: 5 },
                        owned_by_furniture_type: { 1: 2 },
                    }).finish(),
                };
            }
            if (method === 'PreviewSaveLayout') {
                return {
                    body: types.RstPreviewSaveLayoutReply.encode({
                        costs: diamondMode ? [{ id: 1004, count: 10 }] : [],
                    }).finish(),
                };
            }
            if (method === 'SaveLayout') {
                savedChange = types.RstSaveLayoutRequest.decode(body).change;
                return { body: types.RstSaveLayoutReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        const rstActions = require('../dist/services/restaurant/actions');

        // 1) 产生钻石消耗时必须拦截保存
        diamondMode = true;
        const blocked = await rstActions.execute('applySelectedScheme', {});
        assert.equal(blocked.totalApplied, 0);
        assert.equal(savedChange, null);
        assert.match(blocked.message, /钻石/);

        // 2) 零钻石时正常移动 + 补摆 + 统计超界点位
        diamondMode = false;
        const applied = await rstActions.execute('applySelectedScheme', {});
        assert.equal(applied.movedCount, 1);
        assert.equal(applied.placedCount, 1);
        assert.equal(applied.removedCount, 0);
        assert.equal(applied.deferredCount, 1);
        assert.ok(savedChange, '应提交 SaveLayout');
        assert.equal(savedChange.updated.length, 1);
        assert.equal(savedChange.added.length, 1);
    } finally {
        network.sendMsgAsync = prevSend;
        decorHubModel.getUserSchemeRecord = prevGetScheme;
        store.getAutomation = prevGetAuto;
        if (prevAccountIdEnv === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = prevAccountIdEnv;
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
    }
});

test('autoPlaceTables 支持升级解锁新桌椅名额后零钻石金币补摆且指纹变化立即清冷却', async () => {
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');
    const decorHubModel = require('../dist/models/decor-hub');
    const cfg = require('../dist/config/restaurant-automation');
    const { types } = require('../dist/utils/proto');
    const prevSend = network.sendMsgAsync;
    const prevLoginScene = network.loginGameScene;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevGetAuto = store.getAutomation;
    const prevGetScheme = decorHubModel.getUserSchemeRecord;
    const prevAccountIdEnv = process.env.FARM_ACCOUNT_ID;

    let schemeUpdatedAt = 1000;
    let level = 5;
    let saveCalls = 0;
    try {
        process.env.FARM_ACCOUNT_ID = 'test-auto-buy-slot';
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 1, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_orders: false,
            restaurant_auto_restock: false,
            restaurant_auto_clean_social: false,
            restaurant_auto_study: false,
            restaurant_auto_send_flower: false,
            restaurant_auto_friend_interact: false,
            restaurant_auto_tasks: false,
            restaurant_auto_daily_gift: false,
            restaurant_auto_share: false,
            restaurant_auto_staff_claim: false,
            restaurant_auto_trust_check: false,
            restaurant_event_claim: false,
            restaurant_auto_build: true,
            restaurant_check_min_seconds: 20,
            restaurant_check_max_seconds: 20,
        });
        decorHubModel.getUserSchemeRecord = () => ({
            selectedType: 'curated',
            selectedId: 'curated_auto',
            selectedTitle: '自动补摆方案',
            updatedAt: schemeUpdatedAt,
            selectedPayload: {
                width: 12,
                height: 12,
                items: [{ itemId: 18010001, zoneId: 102, x: 9, y: 6, direction: 4 }],
            },
        });
        network.sendMsgAsync = async (_service, method, body) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level, name: '测试餐厅' },
                            score: { decor_level: 1 },
                            layout: { layout_id: 1, furnitures: [] },
                            expansion: { x_size: 12, y_size: 12 },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetLayout') {
                return { body: types.RstGetLayoutReply.encode({ layout: { layout_id: 1, name: '默认布局', furnitures: [], covers: [] } }).finish() };
            }
            if (method === 'GetBuildInventory') {
                // 5 级时上限 0，6 级时上限 1 且仓库无空闲件，需金币直购落位
                return {
                    body: types.RstGetBuildInventoryReply.encode({
                        furnitures: [],
                        limit_by_furniture_type: { 1: level >= 6 ? 1 : 0 },
                        owned_by_furniture_type: { 1: 0 },
                    }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 5000 }] }).finish() };
            }
            if (method === 'PreviewSaveLayout') {
                const req = types.RstPreviewSaveLayoutRequest.decode(body);
                const cnt = req.change?.added?.length || 0;
                return {
                    body: types.RstPreviewSaveLayoutReply.encode({
                        costs: cnt > 0 ? [{ id: 1034, count: 500 * cnt }] : [],
                    }).finish(),
                };
            }
            if (method === 'SaveLayout') {
                saveCalls++;
                return { body: types.RstSaveLayoutReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        rstAuto.resetSchedule();

        // 第 1 轮（5 级无上限）：应跳过且不保存，进入 60 分钟冷却
        await rstAuto.run();
        assert.equal(saveCalls, 0);

        // 模拟餐厅升至 6 级（指纹变化）：5 分钟后应立刻清冷却并金币补摆新桌椅
        level = 6;
        const realNow = Date.now;
        Date.now = () => realNow() + 5 * 60_000;
        try {
            await rstAuto.run();
        } finally {
            Date.now = realNow;
        }
        assert.equal(saveCalls, 1, '升级后应立刻解除冷却并按方案自动购摆新桌椅');
    } finally {
        network.sendMsgAsync = prevSend;
        network.loginGameScene = prevLoginScene;
        network.getUserState = prevGetUserState;
        network.getWs = prevGetWs;
        store.getAutomation = prevGetAuto;
        decorHubModel.getUserSchemeRecord = prevGetScheme;
        if (prevAccountIdEnv === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = prevAccountIdEnv;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});

test('ranch getState 命中 15s 读缓存并在 invalidateRanchCache 后回源', async () => {
    const network = require('../dist/utils/network');
    const ranchState = require('../dist/services/ranch/state');
    const { types } = require('../dist/utils/proto');
    const prevSend = network.sendMsgAsync;
    const prevLogin = network.loginGameScene;
    const prevState = network.getUserState;
    const prevWs = network.getWs;
    const prevAccountId = process.env.FARM_ACCOUNT_ID;
    let cellsCalls = 0;
    try {
        process.env.FARM_ACCOUNT_ID = 'test-ranch-cache';
        ranchState.invalidateRanchCache();
        const fakeWs = { readyState: 1 };
        network.getWs = () => fakeWs;
        network.getUserState = () => ({ gid: 10001, globalSceneId: 2, unlockedSceneIds: [1, 2] });
        network.loginGameScene = async () => null;
        network.sendMsgAsync = async (_service, method) => {
            if (method === 'AllCells') {
                cellsCalls++;
                return { body: types.RanchAllCellsReply.encode({ facilities: [] }).finish() };
            }
            if (method === 'GetBag') {
                return { body: types.RanchGetBagReply.encode({ global_scene_id: 2, physical_items: [], virtual_items: [] }).finish() };
            }
            throw new Error(`unexpected ${method}`);
        };
        await ranchState.getState('animals');
        assert.equal(cellsCalls, 1);
        await ranchState.getState('animals');
        assert.equal(cellsCalls, 1, '第二次读取应命中短期读缓存');
        ranchState.invalidateRanchCache();
        await ranchState.getState('animals');
        assert.equal(cellsCalls, 2, '失效缓存后应重新回源');
    } finally {
        ranchState.invalidateRanchCache();
        if (prevAccountId === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = prevAccountId;
        network.sendMsgAsync = prevSend;
        network.loginGameScene = prevLogin;
        network.getUserState = prevState;
        network.getWs = prevWs;
    }
});

test('autoHire 支持一轮补满 9 个空位、实习 NPC 跨岗位补位、自动刷新候选并跳过失败候选', async () => {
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

    const hiredStaffs = [];
    const attemptedCalls = [];
    let candidateCalls = 0;

    const makeNpc = (cfgId, name, workingJob = 1) => ({
        target: { source: 1, gid: 0, name },
        state: 1,
        working_job: workingJob,
        cfg_id: cfgId,
        buffs: [],
        hire_costs: [{ tier_id: 1, wage: 100, hire_sec: 21600 }],
    });

    // 模拟服务端分批下发：第 1 批含 1 个会返回业务拒码的 NPC + 5 个正常 NPC；第 2 批补齐剩余 4 个 NPC
    const batch1 = [
        makeNpc(901, '拒雇NPC', 1),
        makeNpc(902, '厨师A', 1),
        makeNpc(903, '厨师B', 1),
        makeNpc(904, '实习C', 1),
        makeNpc(905, '实习D', 1),
        makeNpc(906, '实习E', 1),
    ];
    const batch2 = [
        makeNpc(907, '实习F', 1),
        makeNpc(908, '实习G', 1),
        makeNpc(909, '实习H', 1),
        makeNpc(910, '实习I', 1),
    ];

    try {
        const fakeWs = { readyState: 1 };
        const fakeUser = { gid: 10001, globalSceneId: 3, unlockedSceneIds: [1, 2, 3] };
        network.getWs = () => fakeWs;
        network.getUserState = () => fakeUser;
        network.loginGameScene = async (id) => { fakeUser.globalSceneId = id; return { global_scene_id: id }; };
        store.getAutomation = () => ({
            ...cfg.RESTAURANT_AUTOMATION_DEFAULTS,
            restaurant_auto_hire: true,
            restaurant_hire_allow_no_buff: true,
        });
        network.sendMsgAsync = async (_service, method, body) => {
            if (method === 'GetEmployOverview') {
                return {
                    body: types.RstGetEmployOverviewResponse.encode({
                        employer_state: {
                            max_staffs: 9,
                            staffs: hiredStaffs,
                            quotas: [
                                { job: 1, count: hiredStaffs.filter(s => s.job === 1).length, max: 0 },
                                { job: 2, count: hiredStaffs.filter(s => s.job === 2).length, max: 0 },
                                { job: 3, count: hiredStaffs.filter(s => s.job === 3).length, max: 1 },
                            ],
                        },
                    }).finish(),
                };
            }
            if (method === 'GetStaffCandidates') {
                candidateCalls++;
                const pool = candidateCalls === 1 ? batch1 : batch2;
                return {
                    body: types.RstGetStaffCandidatesResponse.encode({ candidates: pool }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 99999 }] }).finish() };
            }
            if (method === 'HireStaff') {
                const req = types.RstHireStaffRequest.decode(body);
                const t = req.targets[0];
                attemptedCalls.push({ cfgId: Number(t.cfg_id), job: Number(t.job) });
                if (Number(t.cfg_id) === 901) {
                    return {
                        body: types.RstHireStaffResponse.encode({
                            results: [{ source: 1, gid: 0, code: 1054302 }],
                        }).finish(),
                    };
                }
                hiredStaffs.push({
                    staff_id: Number(t.cfg_id),
                    employment_id: Number(t.cfg_id) + 1000,
                    cfg_id: Number(t.cfg_id),
                    job: Number(t.job),
                    profile: { gid: 0, name: `NPC${t.cfg_id}` },
                });
                return {
                    body: types.RstHireStaffResponse.encode({
                        results: [{ source: 1, gid: 0, code: 0 }],
                        total_cost: { id: 1034, count: 100 },
                    }).finish(),
                };
            }
            throw new Error(`unexpected ${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstAuto = require('../dist/services/restaurant/automation');
        rstAuto.resetSchedule();

        const restaurant = {
            profile: { level: 20, name: '测试餐厅' },
            layout: {
                furnitures: [
                    { item_id: 18020001 },
                    { item_id: 18020001 },
                ],
            },
        };
        const count = await rstAuto.autoHire(0, restaurant);
        assert.equal(count, 9, '应一轮补满全部 9 个空位（突破旧 6 人上限并跳过拒雇候选）');
        assert.equal(hiredStaffs.length, 9);
        assert.ok(candidateCalls >= 2, '首轮候选不足时应自动刷新候补列表');
        assert.equal(hiredStaffs.filter(s => s.job === 1).length, 2, '厨师应按 2 个灶台严格上限 2 人');
        assert.equal(hiredStaffs.filter(s => s.job === 3).length, 1, '保安应补齐 1 人');
        assert.equal(hiredStaffs.filter(s => s.job === 2).length, 6, '其余 6 个空位应由 working_job=1 的实习 NPC 补齐为服务员');
        assert.ok(attemptedCalls.some(c => c.cfgId === 901), '应尝试并跳过返回非 0 错误码的候选 901');
        assert.ok(!hiredStaffs.some(s => s.cfg_id === 901), '返回错误码的候选不应被计为已雇佣');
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

test('getStaffData 遇 1054347 缓存未解锁态 30 分钟，避免低等级账号重复 RPC 或红字报错', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    let staffRpcCount = 0;

    try {
        network.sendMsgAsync = async (_service, method) => {
            if (method === 'GetEmployOverview' || method === 'GetStaffCandidates') {
                staffRpcCount++;
                const err = new Error('code=1054347 员工功能未解锁');
                err.code = 1054347;
                throw err;
            }
            if (method === 'GetEmploymentRecords') {
                return { body: types.RstGetEmploymentRecordsResponse.encode({}).finish() };
            }
            throw new Error(`unexpected ${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        const rstService = require('../dist/services/restaurant/service');
        const restaurant = { profile: { level: 3, name: '新手餐厅' } };

        const first = await rstService.getStaffData(restaurant, true);
        assert.equal(first.staffLocked, true);
        assert.equal(first.candidatesError, '');
        assert.ok(staffRpcCount >= 1);

        const afterFirst = staffRpcCount;
        const second = await rstService.getStaffData(restaurant, true);
        assert.equal(second.staffLocked, true);
        assert.equal(second.candidatesError, '');
        assert.equal(staffRpcCount, afterFirst, '30 分钟缓存期内再次读取不应重复发送员工 RPC');
    } finally {
        network.sendMsgAsync = prevSend;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
    }
});

test('餐厅 useItem 失效背包缓存且 autoUseTakeout 在单轮内按消耗实时扣减库存', async () => {
    const network = require('../dist/utils/network');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const prevGetUserState = network.getUserState;
    let bagCalls = 0;
    let useCalls = 0;

    try {
        network.getUserState = () => ({ gid: 10001, globalSceneId: 3, unlockedSceneIds: [1, 2, 3] });
        network.sendMsgAsync = async (_service, method) => {
            if (method === 'GetBag') {
                bagCalls++;
                return {
                    body: types.RstGetBagReply.encode({
                        global_scene_id: 3,
                        physical_items: [{ id: 80043, uid: 55, count: 1 }],
                    }).finish(),
                };
            }
            if (method === 'Use') {
                useCalls++;
                return { body: types.UseReply.encode({}).finish() };
            }
            throw new Error(`unexpected ${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
        const rstService = require('../dist/services/restaurant/service');
        const rstAuto = require('../dist/services/restaurant/automation');
        rstAuto.resetSchedule();

        const used1 = await rstAuto.autoUseTakeout(0);
        assert.equal(used1, 1);
        assert.equal(useCalls, 1);
        assert.equal(bagCalls, 1);

        // 即使服务端仍返回 stale count=1，同轮消耗账本也应扣减到 0 不再重复使用
        const used2 = await rstAuto.autoUseTakeout(0);
        assert.equal(used2, 0);
        assert.equal(useCalls, 1);
        assert.equal(bagCalls, 2, 'useItem 后应已失效 scene3Bag 缓存并触发下次重查');
        assert.ok(rstService);
    } finally {
        network.sendMsgAsync = prevSend;
        network.getUserState = prevGetUserState;
        delete require.cache[require.resolve('../dist/services/restaurant/transport')];
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        delete require.cache[require.resolve('../dist/services/restaurant/actions')];
        delete require.cache[require.resolve('../dist/services/restaurant/automation')];
    }
});
