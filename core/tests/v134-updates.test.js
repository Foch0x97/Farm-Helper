const assert = require('node:assert/strict');
const test = require('node:test');

const {
    DEFAULT_CLIENT_VERSION,
    DEFAULT_CLIENT_VERSION_UPDATED_AT,
    DEFAULT_WX_CLIENT_VERSION,
    DEFAULT_WX_CLIENT_VERSION_UPDATED_AT,
    normalizeUserAgent,
    resolveClientVersion,
} = require('../dist/config/config');
const {
    RANCH_AUTOMATION_DEFAULTS,
    isRanchMarketEnabled,
    isRanchMarketCurrencyEnabled,
    normalizeRanchSetting,
} = require('../dist/config/ranch-automation');
const { SLOT_LABELS } = require('../dist/services/skin-shop');
const { normalizeTravelDogStrategy } = require('../dist/config/travel-automation');
const { pickTripDog } = require('../dist/services/travel-auto');
const { refreshWxCredentials, WxAuthorizationExpired } = require('../dist/services/wx-login/credentials');

test('default QQ and WeChat client versions upgrade to 1.19.0.10_20261228 and normalize NetType/VPN', () => {
    assert.equal(DEFAULT_CLIENT_VERSION, '1.19.0.10_20261228');
    assert.equal(DEFAULT_WX_CLIENT_VERSION, '1.19.0.10_20261228');
    assert.equal(DEFAULT_CLIENT_VERSION_UPDATED_AT, 1798703206000);
    assert.equal(DEFAULT_WX_CLIENT_VERSION_UPDATED_AT, 1798703206000);

    // Users with previous default timestamps or legacy default versions automatically upgrade
    const upgradedQq = resolveClientVersion('1.19.0.8_20261228', 1798703206000 + 5000, 'qq');
    const upgradedWx = resolveClientVersion('1.19.0.2_20261228', 1798397400000, 'wx');
    assert.equal(upgradedQq.clientVersion, '1.19.0.10_20261228');
    assert.equal(upgradedWx.clientVersion, '1.19.0.10_20261228');

    // Explicit user override with newer timestamp is still respected
    const custom = resolveClientVersion('1.19.1.0_20270101', 1798703206000 + 1000, 'wx');
    assert.equal(custom.clientVersion, '1.19.1.0_20270101');

    // UA NetType/VPN is normalized to NetType/WIFI
    assert.equal(
        normalizeUserAgent('MicroMessenger/8.0.54 NetType/VPN Language/zh_CN'),
        'MicroMessenger/8.0.54 NetType/WIFI Language/zh_CN',
    );
});

test('ranch_market_discount_pinecone defaults false and enables market checks only for pinecones', () => {
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_market_discount_pinecone, false);
    assert.equal(normalizeRanchSetting('ranch_market_discount_pinecone', true), true);

    const onlyDiscount = {
        ranch_market_organic: false,
        ranch_market_organic_poop: false,
        ranch_market_organic_pinecone: false,
        ranch_market_ticket: false,
        ranch_market_discount_pinecone: true,
    };
    assert.equal(isRanchMarketEnabled(onlyDiscount), true);
    assert.equal(isRanchMarketCurrencyEnabled(onlyDiscount, 1008), true);
    assert.equal(isRanchMarketCurrencyEnabled(onlyDiscount, 7002), false);
    assert.equal(isRanchMarketCurrencyEnabled(onlyDiscount, 1007), false);
});

test('skin-shop SLOT_LABELS match official SkinTypeCfg 1..9', () => {
    assert.deepEqual(SLOT_LABELS, {
        1: '小屋',
        2: '木牌',
        3: '栅栏',
        4: '盆栽',
        5: '狗屋',
        6: '仓库',
        7: '街道',
        8: '围栏',
        9: '远山',
    });
});

test('travel pickTripDog supports priority, smart, random, and fastest strategies without disturbing guard dog when swap is off', () => {
    assert.equal(normalizeTravelDogStrategy('smart'), 'smart');
    assert.equal(normalizeTravelDogStrategy('random'), 'random');
    assert.equal(normalizeTravelDogStrategy('fastest'), 'fastest');
    assert.equal(normalizeTravelDogStrategy('invalid'), 'priority');

    const dogs = [
        { id: 90001, unlocked: true, state: 0, speedBonus: 10, speed: 100, guarding: false },
        { id: 90002, unlocked: true, state: 0, speedBonus: 30, speed: 300, guarding: false },
        { id: 90003, unlocked: true, state: 0, speedBonus: 30, speed: 300, guarding: false },
        { id: 90021, unlocked: true, state: 0, speedBonus: 50, speed: 500, guarding: true },
    ];

    // smart: picks randomly within fastest non-guard tier (90002 / 90003), never 90001 or guarding 90021
    assert.equal(pickTripDog(dogs, false, [], 'smart', () => 0.0).dog.id, 90003);
    assert.equal(pickTripDog(dogs, false, [], 'smart', () => 0.99).dog.id, 90002);

    // random: can pick 90001 among all idle non-guard dogs
    assert.equal(pickTripDog(dogs, false, [], 'random', () => 0.0).dog.id, 90001);

    // fastest: deterministic top speed (90003 beats 90002 on id tie-break)
    assert.equal(pickTripDog(dogs, false, ['90001'], 'fastest').dog.id, 90003);

    // priority: respects explicit priority list
    assert.equal(pickTripDog(dogs, false, ['90001'], 'priority').dog.id, 90001);
});

test('WeChat credential refresh preserves saved credentials on transient HTTP 403 and expires on HTTP 401', async t => {
    const oldFetch = global.fetch;
    t.after(() => { global.fetch = oldFetch; });
    const creds = { provider: 'yyb', openid: 'oid', accessToken: 'at', refreshToken: 'rt' };

    global.fetch = async () => new Response('gateway blocked', { status: 403 });
    await assert.rejects(refreshWxCredentials(creds), err => !(err instanceof WxAuthorizationExpired) && /HTTP 403/.test(err.message));

    global.fetch = async () => new Response('unauthorized', { status: 401 });
    await assert.rejects(refreshWxCredentials(creds), err => err instanceof WxAuthorizationExpired);
});

test('travelAutoConfigChanged detects travel settings updates and startTravelTimer forceReset uses short delay', () => {
    const { travelAutoConfigChanged, startTravelTimer, TRAVEL_INITIAL_DELAY_MS } = require('../dist/services/travel-auto');
    const store = require('../dist/models/store');
    assert.equal(travelAutoConfigChanged(
        { travel_auto_enabled: true, travel_auto_dog_strategy: 'priority' },
        { travel_auto_enabled: true, travel_auto_dog_strategy: 'smart' },
    ), true);
    assert.equal(travelAutoConfigChanged(
        { travel_auto_enabled: true, farm: true },
        { travel_auto_enabled: true, farm: false },
    ), false);

    const prevGet = store.getAutomation;
    store.getAutomation = () => ({ travel_auto_enabled: true });
    try {
        const scheduled = new Map();
        const scheduler = {
            has: name => scheduled.has(name),
            clear: name => scheduled.delete(name),
            setTimeoutTask: (name, ms) => scheduled.set(name, ms),
            setIntervalTask: (name, ms) => scheduled.set(name, ms),
        };
        startTravelTimer(scheduler, () => true, false);
        assert.equal(scheduled.get('travel_initial'), TRAVEL_INITIAL_DELAY_MS);
        startTravelTimer(scheduler, () => true, true);
        assert.ok(scheduled.get('travel_initial') <= 5000, 'forceReset should schedule a short after-save check');
    } finally {
        store.getAutomation = prevGet;
    }
});
