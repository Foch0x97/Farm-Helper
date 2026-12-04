const assert = require('node:assert/strict');
const test = require('node:test');
const { calculateRanchForecast } = require('../dist/services/ranch/experience');

const now = Date.UTC(2026, 10, 29, 12);

test('牧场升级预测只使用可收获和已知成熟时间的动物', () => {
    const result = calculateRanchForecast([
        { animal_id: 60001, can_harvest: true },
        { animal_id: 60002, stage: 4, mature_ready_at_ms: now + 60_000 },
        { animal_id: 60002, stage: 3, mature_ready_at_ms: now + 30_000 },
        { animal_id: 60002, stage: 4, grass_blocked: true, mature_ready_at_ms: now + 15_000 },
        { animal_id: 60002, stage: 4, mature_ready_at_ms: now - 10_000 },
    ], now, 200, null, true);
    assert.equal(result.animalCount, 2);
    assert.equal(result.scheduledExp, 361);
    assert.equal(result.estimatedAt, now + 60_000);
    assert.equal(result.source, 'planted');
});

test('已知的成熟排期之后才用实测速度估算剩余经验', () => {
    const animals = [{ animal_id: 60002, stage: 4, mature_ready_at_ms: now + 90_000 }];
    const estimate = calculateRanchForecast(animals, now, 720, 360, true);
    assert.equal(estimate.source, 'mixed');
    assert.equal(estimate.estimatedAt, now + 90_000 + 3_600_000);
    assert.equal(calculateRanchForecast(animals, now, 720, 360, false).estimatedAt, null);
    assert.equal(calculateRanchForecast([], now, 720, null, true).estimatedAt, null);
});
