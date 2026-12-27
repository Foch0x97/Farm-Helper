const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-travel-config-'));
process.env.FARM_DATA_DIR = dir;
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { normalizeAccountConfig, mergeAccountConfigPatch } = require('../dist/models/store/shared-state');
const { createConfigStorage } = require('../dist/models/store/config-storage');

test('旅行优先级和牧场好友开关分别持久化，重读后不混入另一个账号', () => {
    const first = normalizeAccountConfig({});
    const second = normalizeAccountConfig({});
    mergeAccountConfigPatch(first, { automation: { travel_auto_dog_priority: ['90002', '90031', '90002'], ranch_friend_enabled: false } });
    assert.deepEqual(first.automation.travel_auto_dog_priority, ['90002', '90031']);
    assert.deepEqual(second.automation.travel_auto_dog_priority, []);
    assert.equal(second.automation.ranch_friend_enabled, true);
    assert.equal(first.automation.ranch_friend_steal, true, '暂停整组不能清除子项');
    const file = path.join(dir, 'store.json');
    const storage = createConfigStorage(file);
    storage.load();
    storage.saveAccount('10001', first);
    storage.saveAccount('10002', second);
    const restored = createConfigStorage(file).load();
    assert.deepEqual(restored.accountConfigs['10001'].automation.travel_auto_dog_priority, ['90002', '90031']);
    assert.equal(restored.accountConfigs['10001'].automation.ranch_friend_enabled, false);
    assert.deepEqual(restored.accountConfigs['10002'].automation.travel_auto_dog_priority, []);
});

test('本轮新增策略、预算和运行环境完整持久化，嵌套数据不跨账号共享', () => {
    const first = normalizeAccountConfig({});
    const second = normalizeAccountConfig({});
    mergeAccountConfigPatch(first, { runtimeOverrides: { clientVersion: '2.0.0', deviceInfo: { deviceId: 'test-device' } },
        plantingLandOverrides: { red: 20001 }, twoByTwoRegion: [1, 2, 7, 8], automation: {
            travel_auto_join: true, travel_auto_limits: { 1001: 25000 }, travel_auto_reserves: { 1001: 10000 },
            firework_auto_gids: ['10001'], firework_auto_daily_limit: 3,
            ranch_market_daily_poop: 9, ranch_market_all_goods: true,
            ranch_can_daily_normal_minutes: 120, ranch_can_keep_normal_items: 2,
        } });
    const storage = createConfigStorage(path.join(dir, 'next-settings.json'));
    storage.load(); storage.saveAccount('first', first); storage.saveAccount('second', second);
    const restored = createConfigStorage(path.join(dir, 'next-settings.json')).load().accountConfigs;
    assert.equal(restored.first.runtimeOverrides.clientVersion, '2.0.0');
    assert.equal(restored.first.runtimeOverrides.deviceInfo.deviceId, 'test-device');
    assert.deepEqual(restored.first.twoByTwoRegion, [1, 2, 7, 8]);
    assert.equal(restored.first.automation.travel_auto_limits['1001'], 25000);
    assert.equal(restored.first.automation.ranch_can_keep_normal_items, 2);
    assert.equal(restored.first.automation.ranch_market_all_goods, true);
    assert.deepEqual(restored.second.runtimeOverrides, {});
    assert.deepEqual(restored.second.plantingLandOverrides, {});
    assert.equal(restored.second.automation.travel_auto_join, false);
    assert.equal(restored.second.automation.firework_auto_enabled, false);
    assert.equal(restored.second.automation.ranch_market_all_goods, false);
    assert.equal(restored.second.automation.travel_auto_limits['1001'], 0);
    first.automation.travel_auto_limits['1001'] = 1;
    assert.equal(second.automation.travel_auto_limits['1001'], 0);
});
