const test = require('node:test');
const assert = require('node:assert/strict');

test('selectShineStockCub prioritizes fixed target over goose and respects multi-select order', () => {
    const { selectShineStockCub } = require('../dist/services/ranch/lab');
    const cubs = [
        { id: 1001, animalId: 3001, husbandryType: '窝', name: '闪耀鹅幼崽' },
        { id: 1002, animalId: 3009, husbandryType: '窝', name: '闪耀火鸡幼崽' },
        { id: 1003, animalId: 4001, husbandryType: '棚', name: '闪耀羊幼崽' },
    ];

    const fixed = selectShineStockCub(cubs, '窝', {
        ranch_lab_plan: 'fixed',
        ranch_lab_animal: 3009,
    });
    assert.equal(fixed.id, 1002, '固定培育为火鸡时，应优先放养闪耀火鸡幼崽而不是闪耀鹅');

    const multi = selectShineStockCub(cubs, '窝', {
        ranch_lab_plan: 'illustrated',
        ranch_lab_animals: [3009],
    });
    assert.equal(multi.id, 1002, '多选图鉴模式仅勾选火鸡时，应优先放养火鸡');

    const wrongType = selectShineStockCub(cubs, '棚', {
        ranch_lab_plan: 'fixed',
        ranch_lab_animal: 3009,
    });
    assert.equal(wrongType.id, 1003, '棚栏位应仅筛选棚类闪耀幼崽');
});

test('data-provider deduplicates concurrent same account transitions and serializes mixed ones', async () => {
    const { createDataProvider } = require('../dist/runtime/data-provider');
    const events = [];
    let releaseStart;
    let startCalls = 0;
    let stopCalls = 0;
    const workers = {};

    const provider = createDataProvider({
        workers,
        globalLogs: [],
        accountLogs: [],
        getAccounts: () => ({ accounts: [{ id: '1', name: '测试', platform: 'wx' }] }),
        store: {},
        buildDefaultStatus: () => ({}),
        normalizeStatusForPanel: x => x,
        getSchedulerRegistrySnapshot: () => ({}),
        filterLogs: x => x,
        addAccountLog: () => {},
        nextConfigRevision: () => 1,
        broadcastConfigToWorkers: () => {},
        buildConfigSnapshotForAccount: () => ({}),
        startWorker: async () => {
            startCalls++;
            events.push('start:begin');
            await new Promise(resolve => { releaseStart = resolve; });
            workers['1'] = { stopping: false, terminalHandled: false };
            events.push('start:end');
            return true;
        },
        stopWorker: async () => {
            stopCalls++;
            events.push('stop:begin');
            delete workers['1'];
            events.push('stop:end');
        },
        restartWorker: async () => true,
    });

    const p1 = provider.startAccount('1');
    const p2 = provider.startAccount('1');
    assert.equal(p1, p2, '连续并发 startAccount 应复用同一个过渡 Promise');

    const pStop = provider.stopAccount('1');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(stopCalls, 0, 'start 尚未完成时 stop 应等待串行执行');

    releaseStart();
    const [r1, r2, rStop] = await Promise.all([p1, p2, pStop]);
    assert.equal(r1, true);
    assert.equal(r2, true);
    assert.equal(rStop, true);
    assert.equal(startCalls, 1);
    assert.equal(stopCalls, 1);
    assert.deepEqual(events, ['start:begin', 'start:end', 'stop:begin', 'stop:end']);
});

test('restaurant autoResearch reveals before trial, prioritizes higher-level dishes, and passes expectedErrorCodes 1054209', async () => {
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
    const callSeq = [];
    let trialOptions = null;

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
            restaurant_auto_restock: false,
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
            restaurant_auto_research: true,
            restaurant_check_min_seconds: 20,
            restaurant_check_max_seconds: 20,
        });

        network.sendMsgAsync = async (service, method, body, options) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 50, name: '测试餐厅' },
                            score: { decor_level: 10 },
                            dish_slots: { main_slot: [], side_slot: [] },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetAllRecipeProgress') {
                return {
                    body: types.RstRecipeProgressOverview.encode({
                        recipes: {
                            // 低等级菜放在前面，高等级菜放在后面且 can_reveal=true
                            1901001: { dish_id: 1901001, recipe_state: 1 },
                            1901005: { dish_id: 1901005, recipe_state: 1, trial_progress: { can_reveal: true } },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 9999999 }] }).finish() };
            }
            if (method === 'RevealRecipe') {
                const req = types.RstRevealRecipeRequest.decode(body);
                callSeq.push(`reveal:${Number(req.dish_id)}`);
                return { body: types.RstRevealRecipeReply.encode({ ingredient_ids: [101, 102] }).finish() };
            }
            if (method === 'TrialRecipe') {
                const req = types.RstTrialRecipeRequest.decode(body);
                trialOptions = options || null;
                callSeq.push(`trial:${Number(req.dish_id)}`);
                return { body: types.RstTrialRecipeReply.encode({ matched: true }).finish() };
            }
            if (method === 'ResearchRecipe') {
                const req = types.RstResearchRecipeRequest.decode(body);
                callSeq.push(`research:${Number(req.dish_id)}`);
                return { body: types.RstResearchRecipeReply.encode({ recipe: { dish_id: Number(req.dish_id), recipe_state: 4 } }).finish() };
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

        assert.equal(callSeq[0], 'reveal:1901005', '高等级且可揭晓菜谱应优先并先执行 revealRecipe');
        assert.equal(callSeq[1], 'trial:1901005', '揭晓后应立即使用揭示配方试配');
        assert.equal(callSeq[2], 'research:1901005', '试配匹配后应发起研发');
        assert.deepEqual(trialOptions?.expectedErrorCodes, [1054209], '试配应将 1054209 标为预期探测码以静默告警噪音');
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

test('restaurant autoHire fills multiple open slots in one cycle', async () => {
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
    const hired = [];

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
            restaurant_auto_restock: false,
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
            restaurant_auto_hire: true,
            restaurant_hire_allow_no_buff: true,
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
                            dish_slots: { main_slot: [], side_slot: [] },
                            layout: { furnitures: [{ item_id: 2001001 }, { item_id: 2001001 }] },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetEmployOverview') {
                return {
                    body: types.RstGetEmployOverviewResponse.encode({
                        employer_state: {
                            max_staffs: 2,
                            staffs: hired.map((h, i) => ({
                                employment_id: i + 1,
                                job: h.job,
                                profile: { gid: h.target_id, name: `好友${h.target_id}` },
                                buffs: [],
                            })),
                            quotas: [
                                { job: 1, limit: 2, current: hired.filter(x => x.job === 1).length },
                                { job: 2, limit: 2, current: hired.filter(x => x.job === 2).length },
                                { job: 3, limit: 1, current: hired.filter(x => x.job === 3).length },
                            ],
                        },
                    }).finish(),
                };
            }
            if (method === 'GetStaffCandidates') {
                return {
                    body: types.RstGetStaffCandidatesResponse.encode({
                        candidates: [
                            {
                                state: 1,
                                target: { source: 2, gid: 2001, name: '好友A' },
                                working_job: 1,
                                buffs: [],
                                hire_costs: [{ tier_id: 1, wage: 1000, hire_sec: 21600 }],
                            },
                            {
                                state: 1,
                                target: { source: 2, gid: 2002, name: '好友B' },
                                working_job: 2,
                                buffs: [],
                                hire_costs: [{ tier_id: 1, wage: 1000, hire_sec: 21600 }],
                            },
                        ],
                    }).finish(),
                };
            }
            if (method === 'GetBag') {
                return { body: types.RstGetBagReply.encode({ global_scene_id: 3, virtual_items: [{ id: 1034, count: 999999 }] }).finish() };
            }
            if (method === 'HireStaff') {
                const req = types.RstHireStaffRequest.decode(body);
                for (const t of req.targets) hired.push({ target_id: Number(t.target_id), job: Number(t.job) });
                return { body: types.RstHireStaffResponse.encode({}).finish() };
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

        assert.equal(hired.length, 2, '存在 2 个空位且候选充足时，单轮应一次性补满 2 个空位');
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

test('getStudyData enriches friend staffInfo and degrades gracefully when staff endpoints fail', async () => {
    const network = require('../dist/utils/network');
    const { CONFIG } = require('../dist/config/config');
    const { loadProto, types } = require('../dist/utils/proto');
    await loadProto();

    const prevSend = network.sendMsgAsync;
    const prevGetUserState = network.getUserState;
    const prevGetWs = network.getWs;
    const prevPlatform = CONFIG.platform;
    let failStaff = false;

    try {
        CONFIG.platform = 'wx';
        network.getWs = () => ({ readyState: 1 });
        network.getUserState = () => ({ gid: 10001, globalSceneId: 3, unlockedSceneIds: [1, 2, 3] });
        network.sendMsgAsync = async (_service, method) => {
            if (method === 'GetRestaurant') {
                return { body: types.RstGetRestaurantReply.encode({ restaurant: { profile: { level: 30, name: '测试' } } }).finish() };
            }
            if (method === 'GetStudyDispatches') {
                return { body: types.RstGetStudyDispatchesReply.encode({ records: [] }).finish() };
            }
            if (method === 'GetHostLearners') {
                return { body: types.RstGetHostLearnersReply.encode({ learners: [] }).finish() };
            }
            if (method === 'GetEmployOverview') {
                if (failStaff) throw new Error('locked');
                return {
                    body: types.RstGetEmployOverviewResponse.encode({
                        employer_state: {
                            staffs: [{ employment_id: 1, job: 1, profile: { gid: 2001 }, buffs: [{ type: 2, grade: 4, effect_value: 400, scope_role: 1 }] }],
                        },
                    }).finish(),
                };
            }
            if (method === 'GetStaffCandidates') {
                if (failStaff) throw new Error('locked');
                return {
                    body: types.RstGetStaffCandidatesResponse.encode({
                        candidates: [{ state: 1, target: { source: 2, gid: 2002 }, working_job: 2, buffs: [{ type: 6, grade: 3, effect_value: 300, scope_role: 2 }] }],
                    }).finish(),
                };
            }
            if (method === 'GetAll') {
                return {
                    body: types.GetAllFriendsReply.encode({
                        game_friends: [
                            { gid: 2001, name: '好友A', open_id: 'a'.repeat(28), restaurant: { restaurant: { name: '店A', level: 20 } } },
                            { gid: 2002, name: '好友B', open_id: 'b'.repeat(28), restaurant: { restaurant: { name: '店B', level: 22 } } },
                        ],
                    }).finish(),
                };
            }
            if (method === 'GetAllRecipeProgress') {
                return { body: types.RstRecipeProgressOverview.encode({ recipes: {} }).finish() };
            }
            throw new Error(`unexpected ${method}`);
        };

        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        const service = require('../dist/services/restaurant/service');
        const data1 = await service.getStudyData();
        assert.equal(data1.friends.length, 2);
        assert.equal(data1.friends.find(f => f.gid === 2001).staffInfo.status, 'employed');
        assert.equal(data1.friends.find(f => f.gid === 2002).staffInfo.status, 'available');

        failStaff = true;
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
        const service2 = require('../dist/services/restaurant/service');
        const data2 = await service2.getStudyData();
        assert.equal(data2.friends.length, 2, '员工接口失败时应安全降级且不影响好友列表展示');
        assert.equal(data2.friends[0].staffInfo, null);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getUserState = prevGetUserState;
        network.getWs = prevGetWs;
        delete require.cache[require.resolve('../dist/services/restaurant/service')];
    }
});

test('restaurant autoShelf retries RecycleDish once with fresh remaining on 1000020 and cools down when rejected persistently', async () => {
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
    const recycleCounts = [];
    let freshRem = 990;
    let alwaysFail = false;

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
            restaurant_auto_recycle: true,
            restaurant_auto_restock: false,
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
            restaurant_check_min_seconds: 20,
            restaurant_check_max_seconds: 20,
        });

        network.sendMsgAsync = async (service, method, body) => {
            if (method === 'GetRestaurant') {
                return {
                    body: types.RstGetRestaurantReply.encode({
                        restaurant: {
                            profile: { level: 8, name: '测试餐厅' },
                            score: { decor_level: 1 },
                            dish_slots: {
                                main_slot: [],
                                side_slot: [{ slot_id: 4, unlocked: true, slot_type: 2, dish_id: 1900403, remaining: freshRem, capacity: 1000 }],
                            },
                        },
                    }).finish(),
                };
            }
            if (method === 'GetAllRecipeProgress') {
                return { body: types.RstRecipeProgressOverview.encode({ recipes: {} }).finish() };
            }
            if (method === 'RecycleDish') {
                const req = types.RstRecycleDishRequest.decode(body);
                const c = Number(req.count);
                recycleCounts.push(c);
                if (alwaysFail || c > 985) {
                    freshRem = 985;
                    throw Object.assign(new Error('gamepb.restaurantpb.RestaurantRecipeService.RecycleDish 错误: code=1000020 请求参数错误'), {
                        name: 'GatewayError',
                        code: 1000020,
                    });
                }
                return { body: types.RstRecycleDishReply.encode({ refund: [{ id: 1034, count: c * 12 }] }).finish() };
            }
            if (method === 'ReplaceDish') {
                const req = types.RstReplaceDishRequest.decode(body);
                return {
                    body: types.RstReplaceDishReply.encode({
                        slot: { slot_id: Number(req.slot_id), unlocked: true, slot_type: 2, dish_id: Number(req.dish_id), remaining: 0, capacity: 1000 },
                    }).finish(),
                };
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
        assert.deepEqual(recycleCounts, [990, 985], '首次 1000020 后应拉取最新剩余库存 985 重试成功');

        // 持久拒绝时应冷却不再重复触发
        recycleCounts.length = 0;
        alwaysFail = true;
        freshRem = 985;
        rstAuto.resetSchedule();
        await rstAuto.run();
        await rstAuto.run();
        assert.equal(recycleCounts.length, 1, '持久 1000020 应进入冷却期，避免每轮重复刷错');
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
