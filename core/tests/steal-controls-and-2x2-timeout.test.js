const assert = require('node:assert/strict');
const test = require('node:test');

const {
    applyConfigSnapshot,
    getConfigSnapshot,
    getFriendStealQuietHours,
    getStealBlacklist,
    setStealBlacklist,
} = require('../dist/models/store/account-config');
const { globalConfig } = require('../dist/models/store/shared-state');
const {
    registerLayout,
    isReservationExpired,
    clearRegisteredLayout,
    resetRegisteredLayouts,
} = require('../dist/services/farm/layout-reservation');
const { effectiveOfferPrice } = require('../dist/services/skin-shop');

test('偷菜独立静默时段与好友不偷名单按账号独立持久化和去重', () => {
    const accountId = '__steal_controls_test__';
    try {
        applyConfigSnapshot({
            friendStealQuietHours: { enabled: true, start: '22:30', end: '06:45' },
            stealBlacklist: [1001, 1002, 1001, -5],
        }, { accountId, persist: false });

        const quiet = getFriendStealQuietHours(accountId);
        assert.deepEqual(quiet, { enabled: true, start: '22:30', end: '06:45' });
        assert.deepEqual(getStealBlacklist(accountId), [1001, 1002]);
        assert.deepEqual(getConfigSnapshot(accountId).stealBlacklist, [1001, 1002]);

        const updated = setStealBlacklist(accountId, [2003, 2003, 0]);
        assert.deepEqual(updated, [2003]);
        assert.deepEqual(getStealBlacklist(accountId), [2003]);
    } finally {
        delete globalConfig.accountConfigs[accountId];
    }
});

test('2x2 多格预留超时 30 分钟后自动释放，未超时或上限为 0 时继续保留', () => {
    resetRegisteredLayouts();
    const layout = { anchorLandId: 1, landIds: [1, 2, 5, 6] };
    const t0 = 1_700_000_000_000;

    registerLayout(20099, layout, t0);
    assert.equal(isReservationExpired(20099, layout, t0 + 15 * 60 * 1000, 30), false);
    assert.equal(isReservationExpired(20099, layout, t0 + 31 * 60 * 1000, 30), true);
    assert.equal(isReservationExpired(20099, layout, t0 + 120 * 60 * 1000, 0), false, '上限设为 0 表示不限制');

    clearRegisteredLayout(20099);
    assert.equal(isReservationExpired(20099, layout, t0 + 60 * 60 * 1000, 30), false);
});

test('装扮商店限时折扣价按服务器时间窗生效，过期后回退原价', () => {
    const goods = {
        price: 1000,
        discount_price: 700,
        discount_start_time: 1000,
        discount_end_time: 2000,
    };
    assert.deepEqual(effectiveOfferPrice(goods, 1500), { price: 700, originalPrice: 1000 });
    assert.deepEqual(effectiveOfferPrice(goods, 2500), { price: 1000, originalPrice: 0 });
    assert.deepEqual(effectiveOfferPrice(goods, 500), { price: 1000, originalPrice: 0 });
});
