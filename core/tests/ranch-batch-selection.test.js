const assert = require('node:assert/strict');
const test = require('node:test');
const { planAction } = require('../dist/services/ranch/actions');
const { animalMap } = require('../dist/services/ranch/model');

const first = { ranchId: '101', animalId: 1 };
const second = { ranchId: '102', animalId: 2 };

test('普通和有机罐头只选择预算可覆盖的完整目标，不超过本轮保留后时长', async () => {
    const [id, config] = [...animalMap].find(([, row]) => row.infant_sec > 0);
    const upper = BigInt(config.infant_sec);
    const raw = { bag: { virtual_items: [{ id: 7003, count: '99999999' }, { id: 7004, count: '99999999' }], physical_items: [] }, cells: { facilities: [{ ranch: { animals: [1, 2].map(index => ({ animal_id: id, ranch_inst_id: '101', animal_inst_id: index, can_feed: true, stage: 1, limited_can_used: false, infant_ready_at_ms: 0 })) } }] } };
    for (const bucketType of [1, 2]) {
        const one = await planAction('feed', { all: true, bucketType, maxUseSeconds: upper.toString() }, raw);
        assert.equal(one.count, 1);
        assert.equal(one.payload.targets.length, 1);
        assert.equal(one.costItems[0].count, upper.toString());
        const none = await planAction('feed', { all: true, bucketType, maxUseSeconds: (upper - 1n).toString() }, raw);
        assert.equal(none.count, 0);
        assert.deepEqual(none.costItems, []);
        raw.cells.facilities[0].ranch.animals[0].limited_can_used = true;
        const next = await planAction('feed', { all: true, bucketType, maxUseSeconds: upper.toString() }, raw);
        assert.equal(next.payload.targets[0].animal_inst_id, bucketType === 2 ? 2 : 1);
        raw.cells.facilities[0].ranch.animals[0].limited_can_used = false;
    }
});

function snapshot() {
    return { cells: { facilities: [
        { instance_id: '101', ranch: { animals: [
            { ranch_inst_id: '101', animal_inst_id: 1, can_harvest: true, can_deliver: true },
            { ranch_inst_id: '101', animal_inst_id: 9, can_harvest: true, can_deliver: true },
        ], shelves: [{ can_collect: true, slot_index: 1 }] } },
        { instance_id: '102', ranch: { animals: [
            { ranch_inst_id: '102', animal_inst_id: 2, can_harvest: true, can_deliver: true },
        ], shelves: [] } },
    ] } };
}

test('牧场批量收获仅使用选中的动物，去重并排除货架', async () => {
    const result = await planAction('harvest', { animals: [first, second, first] }, snapshot());
    assert.deepEqual(result.payload, { op: 4, animals: [
        { ranch_inst_id: '101', animal_inst_id: 1 }, { ranch_inst_id: '102', animal_inst_id: 2 },
    ] });
    assert.equal(result.count, 2);
    assert.deepEqual(result.marker.shelves, []);
    assert.equal((await planAction('harvest', { all: true }, snapshot())).count, 4);
});

test('牧场批量生产拒绝空列表、混用一键操作和已变化的动物', async () => {
    const raw = snapshot();
    const result = await planAction('produce', { animals: [first, second] }, raw);
    assert.equal(result.payload.targets.length, 2);
    await assert.rejects(planAction('produce', { animals: [] }, raw), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(planAction('produce', { all: true, animals: [first] }, raw), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(planAction('produce', { animals: [first, { ...second, ranchId: '101' }] }, raw), { code: 'RANCH_STATE_CHANGED' });
    await assert.rejects(planAction('release', { animals: [first, second] }, raw), { code: 'INVALID_ARGUMENT' });
});

test('牧场一键出售全部产物在背包顺序抖动时保持稳定签名（避免误报状态变化）', async () => {
    const { itemMap } = require('../dist/services/ranch/model');
    const sellableProducts = [...itemMap.values()]
        .filter(row => [106, 107].includes(row.type))
        .slice(0, 3);
    assert.ok(sellableProducts.length >= 2, '应至少有 2 种牧场产物配置');
    const physical = sellableProducts.map((row, index) => ({
        id: row.id,
        uid: String(90001 + index),
        count: String(2 + index),
        is_locked: false,
        show: {
            sell_cond: [],
            sells: [{ id: 1001, count: String(100 + index * 50) }],
        },
    }));
    const rawA = { bag: { virtual_items: [], physical_items: physical }, cells: { facilities: [] } };
    const rawB = { bag: { virtual_items: [], physical_items: [...physical].reverse() }, cells: { facilities: [] } };

    const quoteA = await planAction('sell', { all: true }, rawA);
    const quoteB = await planAction('sell', { all: true }, rawB);
    assert.equal(quoteA.count, physical.length);
    assert.equal(quoteA.signature, quoteB.signature);
    assert.deepEqual(quoteA.payload.items, quoteB.payload.items);
    assert.deepEqual(quoteA.costItems, quoteB.costItems);
    assert.deepEqual(quoteA.expectedRewards, quoteB.expectedRewards);
});

test('QQ 账号无已知好友 GID 时牧场好友巡查不调用 FriendService.GetAll 且平稳返回空列表', async () => {
    const { CONFIG } = require('../dist/config/config');
    const network = require('../dist/utils/network');
    const store = require('../dist/models/store');

    const prevPlatform = CONFIG.platform;
    const prevSend = network.sendMsgAsync;
    const prevWs = network.getWs;
    const prevState = network.getUserState;
    const prevGids = store.getKnownFriendGids();
    let getAllCalled = 0;

    try {
        CONFIG.platform = 'qq';
        store.applyConfigSnapshot({ knownFriendGids: [] }, { persist: false });
        const fakeWs = { readyState: 1 };
        network.getWs = () => fakeWs;
        network.getUserState = () => ({ gid: 10001, globalSceneId: 2 });
        network.sendMsgAsync = async (_service, method) => {
            if (method === 'GetAll') getAllCalled++;
            throw new Error(`unexpected rpc: ${method}`);
        };
        delete require.cache[require.resolve('../dist/services/ranch/friend-roster')];
        const roster = require('../dist/services/ranch/friend-roster');
        const friends = await roster.getRanchFriendList(undefined, true);
        assert.deepEqual(friends, []);
        assert.equal(getAllCalled, 0);
    } finally {
        CONFIG.platform = prevPlatform;
        network.sendMsgAsync = prevSend;
        network.getWs = prevWs;
        network.getUserState = prevState;
        store.applyConfigSnapshot({ knownFriendGids: prevGids }, { persist: false });
        delete require.cache[require.resolve('../dist/services/ranch/friend-roster')];
    }
});
