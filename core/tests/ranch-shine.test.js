const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadProto, types } = require('../dist/utils/proto');
const network = require('../dist/utils/network');
const { getShinePanel, isShineAdult, planShineAction, verifyShineAction } = require('../dist/services/ranch/shine');
const { getLab, labActivation, planLabActivation, planResearch, verifyResearch } = require('../dist/services/ranch/lab');
const { getShineBook, prepareBookClaim, claimBook } = require('../dist/services/ranch/book');

test('闪耀装扮允许带锁成体直接放置防误卖，礼包与装扮位按真实回包字段确认', async t => {
    await loadProto();
    const entry = { slot_index: 4, item_id: 2067002, drop: { pending_count: 2 } };
    const panel = {
        panel_type: 3,
        entries: [entry, { item_uid: '9007199254740997', item_id: 2067002 }, { item_uid: 6, item_id: 2067003 }],
        slots: [{ color_index: 1, count: 1, total_value: 300 }],
    };
    const adult = { id: 2060002, uid: 7, count: 1, item_detail: {
        ranch_product: { src_animal_id: 60002, shine_cub_item_id: 67002, shine: { active: 2, color: { color: 1, tier: 2 } } },
    } };
    assert.equal(isShineAdult(adult), true);
    assert.equal(isShineAdult({ ...adult, id: 2060003 }), false);
    const bag = { physical_items: [{ uid: '9007199254740997', id: 2067002, count: 1, is_locked: false },
        { uid: 6, id: 2067003, count: 1, is_locked: true }, adult] };
    t.mock.method(network, 'sendMsgAsync', async (service, method, body) => {
        assert.equal(service, 'gamepb.ranchdecorpb.RanchDecorService');
        assert.equal(method, 'GetRanchDecorPanel');
        assert.equal(types.RanchGetRanchDecorPanelRequest.decode(body).panel_type, 1);
        const type = types.RanchGetRanchDecorPanelReply;
        return { body: type.encode(type.fromObject({ panels: [panel] })).finish() };
    });
    const view = await getShinePanel(bag);
    assert.equal(view.colors[0].percent, 3);
    assert.deepEqual(view.available.map(animal => animal.canPlace), [true, true, true]);
    assert.deepEqual(view.available.map(animal => animal.locked), [false, true, false]);
    // 面板返回的未放置成体即使带锁、item_id 与背包物品 ID 不同或未在背包中出现，只要库存大于 0 均可直接放置
    const bagMismatch = { physical_items: [{ uid: '9007199254740997', id: 2060002, count: 1, is_locked: false },
        { uid: 6, id: 2067003, count: 0, is_locked: true }] };
    const viewMismatch = await getShinePanel(bagMismatch);
    assert.deepEqual(viewMismatch.available.map(animal => animal.canPlace), [true, false]);
    const viewPanelOnly = await getShinePanel({ physical_items: [] });
    assert.deepEqual(viewPanelOnly.available.map(animal => animal.canPlace), [true, true]);
    await assert.rejects(planShineAction('shine-place', { uid: 6 }, bagMismatch), /不可放置/);
    const lockedPlace = await planShineAction('shine-place', { uid: 6 }, bag);
    assert.equal(lockedPlace.payload.item_uid, '6');
    const place = await planShineAction('shine-place', { uid: '9007199254740997' }, bag);
    assert.equal(place.payload.item_uid, '9007199254740997');
    const blockedRecall = await planShineAction('shine-recall', { slot: 4 }, bag);
    assert.equal(blockedRecall.count, 0);

    const plan = await planShineAction('shine-claim', { slot: 4 }, bag);
    const request = types.RanchClaimDecorRewardsRequest;
    assert.equal(Buffer.from(request.encode(request.fromObject(plan.payload)).finish()).toString('hex'), '0a0104');
    const result = {
        claimed_slot: { slot_index: 4, count: 2 },
        rewards: [{ id: 300001, count: 2 }],
        updated_panel: { entries: [{ ...entry, drop: { pending_count: 0 } }] },
    };
    const type = types.RanchClaimDecorRewardsReply;
    const decoded = type.decode(type.encode(type.fromObject(result)).finish());
    assert.equal(String(verifyShineAction('shine-claim', decoded, plan)[0].count), '2');
    assert.equal(verifyShineAction('shine-claim', { ...decoded, claimed_slot: { slot_index: 5, count: 2 } }, plan), null);
});

test('培育验证次数与真实扣费档位；松果自动策略到上限后不会改用点券', async t => {
    await loadProto();
    const raw = {
        cells: { facilities: [{ module_type: 10, facility_id: 8001001, state: 1 }] },
        bag: { physical_items: [], virtual_items: [{ id: 1102, count: 5_000_000 }] },
    };
    const info = { pinecone_used: 2, pinecone_limit: 3, coupon_used: 0, coupon_limit: 3, coupon_price: 30, reset_time_ms: 1797990000000 };
    t.mock.method(network, 'sendMsgAsync', async (service, method) => {
        assert.equal(service, 'gamepb.ranchlabpb.RanchLabService');
        assert.equal(method, 'GetLabInfo');
        const type = types.RanchGetLabInfoReply;
        return { body: type.encode(type.fromObject({ info: [info] })).finish() };
    });
    const lab = await getLab(raw);
    assert.equal(lab.pineconeRemaining, 1);
    const input = { animalId: 60005, pineconeOnly: true };
    const plan = await planResearch(input, raw);
    assert.deepEqual(plan.costItems.map(item => [item.id, item.count]), [[1008, '1000'], [1007, '5640']]);
    assert.deepEqual(plan.expectedRewards.map(item => item.id), [67005]);
    assert.equal(verifyResearch({ info: { ...info, pinecone_used: 3 }, items: [{ id: 67005, count: 1 }] }, plan), true);
    assert.equal(verifyResearch({ info: { ...info, coupon_used: 1 }, items: [{ id: 67005, count: 1 }] }, plan), false);
    info.pinecone_used = 3;
    await assert.rejects(planResearch(input, raw), /培育次数/);
    const paid = await planResearch({ animalId: 60005 }, raw);
    assert.deepEqual(paid.costItems.map(item => [item.id, item.count]), [[1002, '30'], [1007, '5640']]);
    raw.cells.facilities[0].state = 3;
    raw.cells.facilities[0].instance_id = '800000000001';
    assert.equal(labActivation(raw), '800000000001');
    assert.equal(planLabActivation({ facilityId: '800000000001' }, raw).payload.instance_id, '800000000001');
    assert.throws(() => planLabActivation({ facilityId: '800000000002' }, raw), /启用条件/);
});

test('五色图鉴使用独立历史收录、积分及礼包回执；缺少颜色明细不写成零', async t => {
    await loadProto();
    let claimed = false;
    const rewards = [{ id: 1008, count: 150 }];
    function encoded(type, row) {
        return { body: type.encode(type.fromObject(row)).finish() };
    }
    t.mock.method(network, 'sendMsgAsync', async (_service, method, body) => {
        if (method === 'GetIllustratedListV2') {
            assert.equal(types.RanchGetIllustratedListV2Request.decode(body).type, 102);
            return encoded(types.RanchGetIllustratedListV2Reply, {
                type: 102, total_progress: 200, current_level: 2, next_level_progress: 300, has_claimable_reward: !claimed,
                list: [{ fruit_id: 2060002, shine: { collected_colors: 2, colors: [{ color: 1, count: 3, tier: 2 }] } }],
            });
        }
        if (method === 'GetIllustratedLevelListV2') {
            assert.equal(types.GetIllustratedLevelListV2Request.decode(body).type, 102);
            return encoded(types.GetIllustratedLevelListV2Reply, {
                current_level: 2, total_progress: 200,
                level_list: [{ level: 2, can_claim: true, point_condition: 200, rewards }],
            });
        }
        assert.equal(method, 'ClaimAllRewardsV2');
        assert.equal(types.RanchClaimAllRewardsV2Request.decode(body).type, 102);
        claimed = true;
        return encoded(types.RanchClaimAllRewardsV2Reply, { total_rewards: rewards, claimed_level_ids: [2], current_level: 2 });
    });
    assert.equal(await getShineBook(25), null);
    const book = await getShineBook(26);
    assert.equal(book.claimable, true);
    assert.equal(book.entries[0].incomplete, true);
    assert.equal(book.entries[0].colors[0].count, 3);
    assert.equal(book.entries[0].colors[1].count, null);
    const plan = await prepareBookClaim('shine');
    assert.deepEqual(plan.ids, [2]);
    assert.equal((await claimBook(plan)).completed, 1);
    assert.equal((await getShineBook(26)).claimable, false);
});
