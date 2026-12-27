const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeAccountRuntime, resolveAccountRuntime } = require('../dist/config/account-runtime');
const { onlineTravelPeerGids } = require('../dist/runtime/account-peers');
const { multiLandTargets, normalizePlantingOverrides, normalizePlantingRegion } = require('../dist/config/planting-overrides');
const { createTravelReceipts } = require('../dist/services/travel-receipts');
const { runFireworkAutomation } = require('../dist/services/firework-auto');
const { createAutomaticSpending } = require('../dist/services/automatic-spending');

test('账号运行环境只覆盖支持的设备参数，继承值和另一个账号保持独立', () => {
    const system = { timeZone: 'Asia/Shanghai', clientVersion: '1.0', wxClientVersion: '8.0', serverUrl: 'wss://official.test', deviceInfo: { os: 'Windows', deviceId: 'default', clientVersion: '1.0' } };
    const first = resolveAccountRuntime(system, { timeZone: 'UTC', clientVersion: '2.0', deviceInfo: { deviceId: 'test-a' }, serverUrl: 'wss://ignored.test' });
    assert.equal(first.serverUrl, system.serverUrl);
    assert.equal(first.timeZone, 'Asia/Shanghai');
    assert.equal(first.deviceInfo.clientVersion, '2.0');
    assert.equal(first.deviceInfo.deviceId, 'test-a');
    assert.equal(resolveAccountRuntime(system, {}).deviceInfo.deviceId, 'default');
    assert.equal(system.timeZone, 'Asia/Shanghai');
    assert.deepEqual(normalizeAccountRuntime({ timeZone: 'bad/timezone' }), {});
});
test('同游在线账号只来自当前用户，离线、其他用户和自身不纳入', () => {
    const accounts = [{ id: 'a', ownerId: 'user1' }, { id: 'b', ownerId: 'user1', gameGid: 10001 }, { id: 'c', ownerId: 'user2', gameGid: 10002 }, { id: 'd', ownerId: 'user1', gameGid: 10003 }];
    const workers = { b: { status: { connection: { connected: true } } }, c: { status: { connection: { connected: true } } }, d: { status: { connection: { connected: false } } } };
    assert.deepEqual(onlineTravelPeerGids('a', accounts, workers), ['10001']);
    assert.deepEqual(onlineTravelPeerGids('missing', accounts, workers), []);
});
test('2×2 候选只保留指定区域，排除已指定单格种子的土地', () => {
    const types = new Map([[1, 'red'], [2, 'normal'], [3, 'normal'], [4, 'normal'], [5, 'normal']]);
    assert.deepEqual(multiLandTargets([1, 2, 3, 4, 5], types, { red: 1001 }, [1, 2, 3, 4]), [2, 3, 4]);
    assert.deepEqual(normalizePlantingRegion([1, 1, -1, '2', null]), [1, 2]);
    assert.deepEqual(normalizePlantingOverrides({ red: 1001, invalid: 123, normal: -1 }), { red: 1001 });
});
test('旅行奖励按每趟实际领取记录汇总，重复回执和日记描述不重复入账', () => {
    let rows = [];
    const store = createTravelReceipts(() => structuredClone(rows), value => { rows = value; });
    store.record('letter', 'letter-a', 'trip-a', [{ id: '1001', count: 10, image: '/test.png' }], 1);
    store.record('letter', 'letter-a', 'trip-a', [{ id: '1001', count: 10 }], 1);
    store.record('settle', 'settle-a', 'trip-a', [{ id: '1001', count: 20 }], 2);
    const restarted = createTravelReceipts(() => rows, value => { rows = value; });
    assert.equal(restarted.summary()[0].receipts.length, 2);
    assert.equal(restarted.summary()[0].rewards[0].count, '30');
    assert.equal(restarted.summary()[0].rewards[0].image, '/test.png');
});
test('自动烟花默认不使用，指定好友/每日额度/库存保留/静默时段都生效', async () => {
    let rows = [], used = [];
    const budget = createAutomaticSpending({ read: () => rows, write: value => { rows = value; }, day: () => '2026-12-17' });
    const deps = { quiet: () => false, blacklist: () => [], budget: () => budget, log: () => {},
        read: async () => ({ items: [{ itemId: '6001', count: 3, nearestExpireTime: 100 }, { itemId: '6002', count: 5, nearestExpireTime: 200 }] }),
        use: async (gid, item) => { used.push([gid, item]); return {}; } };
    await runFireworkAutomation({}, deps);
    assert.equal(used.length, 0);
    const config = { firework_auto_enabled: true, firework_auto_gids: ['10001', '10002'], firework_auto_daily_limit: 1, firework_auto_reserve: 1 };
    await runFireworkAutomation(config, deps);
    assert.deepEqual(used, [['10001', '6001']]);
    await runFireworkAutomation(config, { ...deps, quiet: () => true });
    assert.equal(used.length, 1);
});
