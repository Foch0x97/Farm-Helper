const assert = require('node:assert/strict');
const test = require('node:test');
const { planAction } = require('../dist/services/ranch/actions');

const first = { ranchId: '101', animalId: 1 };
const second = { ranchId: '102', animalId: 2 };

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
