const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const protobuf = require('protobufjs');

const root = new protobuf.Root().loadSync([
    path.join(__dirname, '../src/proto/corepb.proto'),
    path.join(__dirname, '../src/proto/itempb.proto'),
], { keepCase: true });
const types = Object.fromEntries(
    ['BagRequest', 'BagReply', 'SellRequest', 'SellReply']
        .map(name => [name, root.lookupType(`gamepb.itempb.${name}`)])
);

const { getEffectiveSellInfo, getItemById } = require('../dist/config/gameConfig');

function mockModule(relPath, exports) {
    const id = require.resolve(`../dist/${relPath}`);
    require.cache[id] = { id, filename: id, loaded: true, exports };
}

function createWarehouseHarness(bagItems) {
    const warehousePath = require.resolve('../dist/services/warehouse');
    const saved = new Map();
    const deps = ['utils/network', 'utils/proto', 'services/stats', 'services/logger'];
    for (const rel of deps) {
        const id = require.resolve(`../dist/${rel}`);
        saved.set(id, require.cache[id]);
    }
    delete require.cache[warehousePath];

    const calls = [];
    const encodedBag = types.BagReply.encode(types.BagReply.create({
        item_bag: { items: bagItems },
    })).finish();
    const encodedSell = types.SellReply.encode(types.SellReply.create({
        get_items: [{ id: 1001, count: 80000 }],
    })).finish();

    mockModule('utils/network', {
        sendMsgAsync: async (service, method, body) => {
            calls.push({ service, method, body });
            if (method === 'Bag') return { body: encodedBag };
            if (method === 'Sell') return { body: encodedSell };
            throw new Error(`unexpected method: ${service}.${method}`);
        },
        getUserState: () => ({ gid: 1, level: 50, gold: 1000 }),
        networkEvents: { emit() {}, on() {}, off() {} },
    });
    const realLogger = require('../dist/services/logger');
    mockModule('utils/proto', { types });
    mockModule('services/stats', { recordOperation() {} });
    mockModule('services/logger', { ...realLogger, log() {}, logWarn() {} });

    const { sellItems } = require('../dist/services/warehouse');
    const restore = () => {
        delete require.cache[warehousePath];
        for (const [id, entry] of saved) {
            if (entry) require.cache[id] = entry;
            else delete require.cache[id];
        }
    };
    return { calls, sellItems, restore };
}

test('初/中/高级挑战书开放单卖且定价正确', () => {
    const basic = getEffectiveSellInfo(80101);
    assert.equal(basic.sellable, true);
    assert.equal(basic.status, 'available');
    assert.deepEqual(basic.sells, [{ currencyId: 1001, price: 20000 }]);
    assert.equal(getItemById(80101).name, '初级挑战书');

    const intermediate = getEffectiveSellInfo(80102);
    assert.equal(intermediate.sellable, true);
    assert.equal(intermediate.status, 'available');
    assert.deepEqual(intermediate.sells, [{ currencyId: 1001, price: 60000 }]);
    assert.equal(getItemById(80102).name, '中级挑战书');

    const advanced = getEffectiveSellInfo(80103);
    assert.equal(advanced.sellable, true);
    assert.equal(advanced.status, 'available');
    assert.deepEqual(advanced.sells, [{ currencyId: 1002, price: 6 }]);
    assert.equal(getItemById(80103).name, '高级挑战书');
});

test('其它「拥有物品:」条件道具（头像框、铭牌等）仍保持不可出售', () => {
    for (const id of [2140, 2166, 401009, 401012]) {
        const info = getEffectiveSellInfo(id);
        assert.equal(info.sellable, false, `${id} 不应被误开放出售`);
        assert.equal(info.status, 'conditional');
    }
});

test('出售初/中/高级挑战书发送 ItemService.Sell 请求并携带 id/count/uid', async () => {
    const harness = createWarehouseHarness([
        { id: '80101', uid: '11', count: '2' },
        { id: '80102', uid: '22', count: '3' },
        { id: '80103', uid: '33', count: '1' },
    ]);
    try {
        const reply = await harness.sellItems([
            { id: 80101, count: 2, uid: 11 },
            { id: 80102, count: 3, uid: 22 },
            { id: 80103, count: 1, uid: 33 },
        ]);
        assert.equal(reply.get_items[0].count.toString(), '80000');
        const sellCall = harness.calls.find(c => c.method === 'Sell');
        assert.ok(sellCall);
        const sent = types.SellRequest.decode(sellCall.body);
        assert.deepEqual(sent.items.map(it => [it.id.toString(), it.count.toString(), it.uid.toString()]), [
            ['80101', '2', '11'],
            ['80102', '3', '22'],
            ['80103', '1', '33'],
        ]);
    } finally {
        harness.restore();
    }
});

test('出售头像框等其它条件道具仍被拒绝且不发送 Sell 请求', async () => {
    const harness = createWarehouseHarness([{ id: '2140', uid: '44', count: '1' }]);
    try {
        await assert.rejects(
            () => harness.sellItems([{ id: 2140, count: 1, uid: 44 }]),
            /当前不可出售/,
        );
        assert.equal(harness.calls.some(c => c.method === 'Sell'), false);
    } finally {
        harness.restore();
    }
});
