const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const config = require('../dist/config/ranch-automation');
const { RANCH_AUTOMATION_DEFAULTS, RANCH_SWITCH_KEYS, ranchPatrolBounds, migrateRanchAutomation } = config;

function patrolHarness(overrides, friends = [], dailyOverrides = {}, fixture = () => ({})) {
    const automation = {
        ...RANCH_AUTOMATION_DEFAULTS,
        ...Object.fromEntries(RANCH_SWITCH_KEYS.map(key => [key, false])),
        ranch_friend_enabled: true,
        ...overrides,
    };
    const clock = { now: Date.UTC(2026, 10, 29, 22, 30) };
    const calls = [];
    const raw = { cells: { facilities: [] } };
    const routine = () => ({ doneToday: true, nextCheckAt: Infinity });
    const stubs = {
        '../../config/ranch-automation': config,
        '../../models/store': { getAutomation: () => automation, getRanchFriendBlacklist: () => [] },
        './transport': { isUnlocked: () => true, inScene: work => work(raw.cells) },
        './friend-roster': { getRanchFriendList: async () => {
            calls.push('friends');
            return friends;
        } },
        './state': {
            loadRaw: async () => { calls.push('own'); return raw; },
            snapshot: () => ({ facilities: [], serverTime: clock.now }),
        },
        './actions': { prepareAction: async action => ({ label: action, skipped: true }) },
        './daily': { getTaskRoutineState: routine, getShareRoutineState: routine, getBenefitRoutineState: routine, ...dailyOverrides },
        './friends': {
            getInteractionQuotaResetAt: () => 0,
            automateFriend: async (gid, enabled, _yield, _report, _progress, beforeSteal) => {
                if (enabled('steal') && beforeSteal()) calls.push(`steal:${gid}`);
                if (enabled('cleanFriend')) calls.push(`clean:${gid}`);
                return { times: {} };
            },
        },
        '../../utils/utils': {
            log(_section, detail, meta) { if (meta?.result === 'error') throw new Error(detail); },
            getServerTimeSec: () => Math.floor(clock.now / 1000),
            getSystemClockMinutes: timestamp => {
                const date = new Date(timestamp);
                return date.getUTCHours() * 60 + date.getUTCMinutes();
            },
        },
    };
    Object.assign(stubs, fixture({ raw, clock, calls, automation }));
    class ClockDate extends Date {
        static now() { return clock.now; }
    }
    const module = { exports: {} };
    const filename = path.resolve(__dirname, '../dist/services/ranch/automation.js');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, exports: module.exports, Date: ClockDate, process: { env: {} },
        Math: Object.assign(Object.create(Math), { random: () => 0.5 }),
        require: name => stubs[name] || {},
    }, { filename });
    return { ranch: module.exports, clock, calls, automation };
}

test('集市逐件兑换受每日预算和保留余额限制，本轮已确认商品不重复购买', async () => {
    const { createAutomaticSpending } = require('../dist/services/automatic-spending');
    let rows = [], funds = 10;
    const budget = createAutomaticSpending({ read: () => structuredClone(rows), write: value => { rows = value; }, day: () => '2026-12-17' });
    const exchanges = [];
    const { ranch, automation } = patrolHarness({ ranch_market_organic_poop: true, ranch_market_all_goods: true, ranch_market_per_goods: 2,
        ranch_market_budget_enabled: true, ranch_market_daily_poop: 9, ranch_market_keep_poop: 2 }, [], {}, ({ raw, clock, calls }) => {
        const goods = [{ id: 'a', available: true, price: { id: 7002, count: '3' }, reward: { id: 80011 }, remaining: 10 },
            { id: 'b', available: true, price: { id: 7002, count: '2' }, reward: { id: 80012 }, remaining: 10 }];
        return {
            './state': { loadRaw: async () => { calls.push('own'); return raw; }, snapshot: () => ({ facilities: [], serverTime: clock.now }),
                balance: (_bag, id) => ({ total: String(id === 7002 ? funds : 0), locked: '0' }), inventory: () => [],
                readMarketRotation: async () => ({ period_day: '20261217', round_index: 1, shop_start_time: 0, shop_end_time: Math.floor(clock.now / 1000) + 3600, present: true }),
                market: async () => ({ opened: true, present: true, periodDay: '20261217', roundIndex: 1, goods: structuredClone(goods) }) },
            './operation-state': { forCurrentAccount: () => ({ reserved: () => 0 }) },
            './daily': { getTaskRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }), getShareRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }), getBenefitRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }), markTasksChanged() {} },
            './model': { quantity: String },
            './context': { getAmbientSendContext: () => ({}), runWithSendContext: (_ctx, run) => run() },
            '../automatic-spending': { currentAutomaticSpending: () => budget },
            './actions': {
                prepareAction: async (action, input) => {
                    assert.equal(action, 'exchange'); const good = goods.find(row => row.id === input.goodsId);
                    return { label: '测试兑换', expected: {}, costItems: [{ id: 7002, count: String(Number(good.price.count) * input.count) }], rewards: [{ id: good.reward.id }], count: input.count };
                },
                operate: async (_action, input) => {
                    const good = goods.find(row => row.id === input.goodsId), cost = Number(good.price.count) * input.count;
                    exchanges.push([input.goodsId, input.count]); funds -= cost;
                    return { status: 'confirmed', costs: [{ id: 7002, count: String(cost) }] };
                },
            },
        };
    });
    await ranch.run();
    assert.deepEqual(exchanges, [['b', 2], ['a', 1]]);
    assert.equal(funds, 3);
    assert.equal(budget.usage('ranch-market', '7002'), 7n);
    automation.ranch_market_budget_enabled = false; funds = 100;
    ranch.resetSchedule(); await ranch.run();
    assert.equal(exchanges.length, 2, '本轮已确认兑换即使余额增加也不能重复购买');
});

test('罐头库存按普通和有机总量保留，不会为每种规格重复保留', async () => {
    const stock = [{ id: 11, uid: '101', count: '3', can: { feed_type: '普通罐头' } },
        { id: 12, uid: '102', count: '3', can: { feed_type: '普通罐头' } },
        { id: 13, uid: '103', count: '4', can: { feed_type: '有机罐头' } }];
    const used = [];
    const { ranch } = patrolHarness({ ranch_fill_cans: true, ranch_can_keep_normal_items: 2, ranch_can_keep_organic_items: 1 }, [], {}, ({ raw, clock }) => ({
        './state': { loadRaw: async () => raw, snapshot: () => ({ facilities: [], serverTime: clock.now }), inventory: () => stock.filter(row => Number(row.count) > 0),
            balance: (_bag, id) => ({ total: stock.find(row => row.id === id)?.count || '0', locked: '0' }) },
        './operation-state': { forCurrentAccount: () => ({ reserved: () => 0 }) },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_ctx, run) => run() },
        './daily': { getTaskRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }), getShareRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }), getBenefitRoutineState: () => ({ doneToday: true, nextCheckAt: Infinity }), markTasksChanged() {} },
        './actions': {
            prepareAction: async (action, input) => ({ label: action, expected: {}, costItems: [], rewards: [], count: input.count }),
            operate: async (action, input) => { assert.equal(action, 'useCan'); used.push([input.uid, input.count]); const row = stock.find(row => row.uid === input.uid); row.count = String(Number(row.count) - input.count); return { status: 'confirmed', costs: [], rewards: [] }; },
        },
    }));
    await ranch.run();
    assert.deepEqual(used, [['101', 3], ['102', 1], ['103', 3]]);
    assert.deepEqual(stock.map(row => row.count), ['0', '2', '1']);
});

test('牧场好友总开关暂停整组巡查，重新开启保留各子项并继续执行', async () => {
    const { ranch, calls, automation } = patrolHarness({
        ranch_friend_enabled: false, ranch_friend_steal: true, ranch_friend_clean: false,
    }, [{ gid: 10001, can_steal: true }]);
    await ranch.run();
    assert.equal(calls.includes('friends'), false);
    assert.equal(calls.some(call => call.startsWith('steal:')), false);
    assert.equal(automation.ranch_friend_steal, true);
    automation.ranch_friend_enabled = true;
    await ranch.run();
    assert.ok(calls.includes('friends'));
    assert.equal(automation.ranch_friend_clean, false);
});

test('旧牧场设置迁移到两套独立间隔，并拒绝反向区间', () => {
    const migrated = migrateRanchAutomation({ ranch_check_minutes: 7, ranch_friend_check_max_seconds: 900 });
    assert.deepEqual(ranchPatrolBounds(migrated), [420, 420]);
    assert.deepEqual(ranchPatrolBounds(migrated, true), [420, 900]);
    assert.throws(() => config.assertRanchPatrolIntervals({
        ...migrated, ranch_friend_check_min_seconds: 901,
    }), { code: 'INVALID_CONFIG' });
});

test('自家和好友按各自的区间巡查，好友轮次不调用自家巡查', async () => {
    const { ranch, clock, calls } = patrolHarness({
        ranch_clean: true, ranch_friend_steal: true,
        ranch_check_min_seconds: 40, ranch_check_max_seconds: 60,
        ranch_friend_check_min_seconds: 120, ranch_friend_check_max_seconds: 140,
    });
    const start = clock.now;
    await ranch.run();
    assert.deepEqual(calls, ['own', 'friends']);
    assert.equal(ranch.getRoutineState().nextCheckAt, start + 50_000);
    clock.now = start + 49_999;
    await ranch.run();
    assert.deepEqual(calls, ['own', 'friends']);
    clock.now = start + 50_000;
    await ranch.run();
    assert.deepEqual(calls, ['own', 'friends', 'own']);
    clock.now = start + 130_000;
    await ranch.run();
    assert.deepEqual(calls, ['own', 'friends', 'own', 'own', 'friends']);

    const friendOnly = patrolHarness({ ranch_friend_steal: true });
    await friendOnly.ranch.run();
    assert.deepEqual(friendOnly.calls, ['friends']);
});

test('跨午夜静默可保留自家巡查，好友从静默结束时恢复', async () => {
    const { ranch, clock, calls, automation } = patrolHarness({
        ranch_clean: true, ranch_friend_steal: true,
        ranch_quiet_enabled: true, ranch_quiet_start: '22:00', ranch_quiet_end: '06:00',
    });
    await ranch.run();
    assert.deepEqual(calls, ['own']);
    automation.ranch_quiet_continue_own = false;
    const end = Date.UTC(2026, 10, 30, 6);
    assert.equal(ranch.getRoutineState().nextCheckAt, end);
    clock.now = end - 1;
    await ranch.run();
    assert.deepEqual(calls, ['own']);
    clock.now = end;
    await ranch.run();
    assert.deepEqual(calls, ['own', 'own', 'friends']);
    automation.ranch_quiet_end = '22:00';
    assert.equal(ranch.getRoutineState().nextCheckAt, Infinity);
});

test('偷取间隔只阻止再次偷取，好友清理仍可继续', async () => {
    const now = Date.UTC(2026, 10, 29, 22, 30);
    const friends = [1, 2].map(gid => ({ gid, statusAtMs: now, canSteal: true, canHelp: true }));
    const { ranch, calls } = patrolHarness({
        ranch_friend_steal: true, ranch_friend_clean: true, ranch_steal_delay_seconds: 45,
        ranch_friend_check_min_seconds: 20, ranch_friend_check_max_seconds: 300,
    }, friends);
    await ranch.run();
    assert.deepEqual(calls, ['friends', 'steal:1', 'clean:1', 'clean:2']);
    assert.equal(ranch.getRoutineState().nextCheckAt, now + 45_000);
});

test('只开启每日福利时，也会按复查时间调度并优先尝试领取', async () => {
    let plan = { doneToday: false, nextCheckAt: 0 };
    const { ranch, clock, calls } = patrolHarness({ ranch_daily_benefit: true }, [], {
        getBenefitRoutineState: () => plan,
        getNextDailyResetAt: () => clock.now + 86_400_000,
        claimBenefit: async canSubmit => {
            assert.equal(canSubmit(), true);
            calls.push('benefit');
            plan = { doneToday: false, nextCheckAt: clock.now + 600_000 };
        },
    });
    const start = clock.now;
    await ranch.run();
    assert.deepEqual(calls, ['benefit', 'own']);
    assert.equal(ranch.getRoutineState().nextCheckAt, start + 600_000);
    clock.now = start + 600_000;
    plan = { doneToday: false, nextCheckAt: clock.now };
    await ranch.run();
    assert.deepEqual(calls, ['benefit', 'own', 'benefit', 'own']);
    plan = { doneToday: true, nextCheckAt: 0 };
    assert.equal(ranch.getRoutineState().nextCheckAt, clock.now + 86_400_000);
});
