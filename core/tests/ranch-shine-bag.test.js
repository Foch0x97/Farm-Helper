const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const protoDir = path.join(__dirname, '../src/proto');

async function loadBagType() {
    const root = new protobuf.Root();
    await root.load([
        path.join(protoDir, 'corepb.proto'),
        path.join(protoDir, 'ranchpb.proto'),
    ], { keepCase: true });
    return root.lookupType('gamepb.ranchpb.GetBagReply');
}

test('牧场背包 ItemRanchProduct 解码闪耀色系、成色值与档位', async () => {
    const BagReply = await loadBagType();
    const payload = {
        global_scene_id: 2,
        physical_items: [{
            id: 69002,
            count: 1,
            uid: 1234567,
            is_locked: true,
            tab_id: 8,
            item_detail: {
                ranch_product: {
                    src_item_id: 2060002,
                    src_animal_id: 60002,
                    shine: { active: 2, color: { color: 4, score: 8775, tier: 4 } },
                },
            },
            show: { sells: [], sell_cond: [] },
        }],
    };
    const decoded = BagReply.decode(BagReply.encode(BagReply.fromObject(payload)).finish());
    const item = decoded.physical_items[0];
    assert.equal(item.is_locked, true);
    const shine = item.item_detail.ranch_product.shine;
    assert.equal(Number(shine.active), 2);
    assert.equal(Number(shine.color.color), 4);
    assert.equal(Number(shine.color.score), 8775);
    assert.equal(Number(shine.color.tier), 4);
});

test('背包锁定的闪耀动物保留色系·档位与成色值，普通产物为 null', () => {
    const state = require('../dist/services/ranch/state');
    const raw = {
        bag: {
            physical_items: [
                {
                    id: 69002, count: 1, uid: '1234567', is_locked: true, tab_id: 8,
                    item_detail: {
                        ranch_product: {
                            src_item_id: 2060002,
                            src_animal_id: 60002,
                            weight_x10: 0, tier: 0, price_rate: 0,
                            shine: { active: 2, color: { color: 4, score: 8775, tier: 4 } },
                        },
                    },
                    show: { sells: [], sell_cond: [] },
                },
                {
                    id: 69003, count: 2, uid: '7654321', is_locked: false, tab_id: 8,
                    item_detail: {
                        ranch_product: {
                            src_item_id: 2060003,
                            src_animal_id: 60003,
                            weight_x10: 150, tier: 1, price_rate: 100,
                        },
                    },
                    show: { sells: [], sell_cond: [] },
                },
            ],
        },
    };
    const [shineItem, normalItem] = state.inventory(raw);
    assert.equal(shineItem.locked, true);
    assert.deepEqual(shineItem.shine, {
        colorId: 4,
        colorName: '白晶',
        tier: 4,
        tierName: '璀璨',
        score: 8775,
    });
    assert.equal(normalItem.shine, null);
});
