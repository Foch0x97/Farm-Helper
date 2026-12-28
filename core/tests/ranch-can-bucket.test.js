const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadAutomation(overrides = {}) {
    const canMap = new Map([
        [80021, { feed_type: '无机罐头', speed_up_secs: 3600 }],
        [80022, { feed_type: '无机罐头', speed_up_secs: 14400 }],
        [80031, { feed_type: '有机罐头', speed_up_secs: 3600 }],
        [80032, { feed_type: '有机罐头', speed_up_secs: 14400 }],
    ]);
    const filename = require.resolve('../dist/services/ranch/automation');
    const realRequire = createRequire(filename);
    const modules = {
        '../../config/ranch-automation': {
            RANCH_SWITCH_KEYS: ['ranch_fill_cans'],
            RANCH_MARKET_ALL_KEYS: [],
            RANCH_MARKET_SWITCH_BY_CURRENCY: { 7002: 'ranch_market_organic_poop', 1008: 'ranch_market_organic_pinecone', 1007: 'ranch_market_ticket' },
            RANCH_MARKET_DISCOUNT_PINECONE_KEY: 'ranch_market_discount_pinecone',
            RANCH_NEAR_HARVEST_MS: 0,
            isRanchMarketEnabled: () => false,
            ranchPatrolBounds: () => [300, 300],
            ranchQuietMinutesRemaining: () => 0,
        },
        '../../models/store': { getAutomation: () => ({}), getRanchFriendBlacklist: () => [] },
        './transport': { isUnlocked: () => true, inScene: async () => {} },
        './state': {
            loadRaw: async () => ({ cells: { facilities: [] }, bag: { physical_items: [] } }),
            isPendingShed: false, shedAwaitingActivation: null, snapshot: () => ({ facilities: [] }),
            inventory: () => [], catalog: async () => ({ goods: [] }), market: async () => ({}),
            readMarketRotation: async () => null, balance: () => ({ total: '0', locked: '0' }),
        },
        './model': { cubMap: new Map(), quantity: v => String(v), canMap },
        './actions': { prepareAction: async () => ({ skipped: true }), operate: async () => ({ status: 'skipped' }) },
        './context': { getAmbientSendContext: () => null, runWithSendContext: (_context, fn) => fn() },
        './daily': {
            getTaskRoutineState: () => ({ doneToday: true }), getShareRoutineState: () => ({ doneToday: true }),
            getBenefitRoutineState: () => ({ doneToday: true }), claimTasks: async () => {},
            claimShare: async () => {}, claimBenefit: async () => {}, markTasksChanged: () => {},
        },
        './friends': { getInteractionQuotaResetAt: () => 0, getInteractionTimes: async () => ({}), automateFriend: async () => {} },
        './operation-state': { forCurrentAccount: () => ({ reserved: () => 0 }) },
        './friend-roster': { getRanchFriendList: async () => [], refreshRanchFriendStatus: async () => [] },
        '../friend/gid-manager': { postToMaster: () => false },
        './stocking-rotation': { openStockingRotation: () => null, selectRotatingAnimal: () => null },
        './shine': { getShinePanel: async () => null },
        './lab': { getLab: async () => null },
        '../../config/ranch-shine': { SHINE_GIFT_ITEM_ID: 100999 },
        '../../utils/utils': { getServerTimeSec: () => 1_800_000_000, getSystemClockMinutes: () => 600, log: () => {}, randomDelay: async () => {} },
        '../../config/gameConfig': { getShopGoodsById: () => null },
        ...overrides,
    };
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module: mod, exports: mod.exports, process: { env: { FARM_ACCOUNT_ID: '1' } },
        require: key => Object.hasOwn(modules, key) ? modules[key] : realRequire(key),
    }, { filename });
    return mod.exports;
}

test('罐头归类：无机罐头→普通桶 7003，有机罐头→有机桶 7004', () => {
    const mod = loadAutomation();
    assert.equal(mod.canBucketId(80021), 7003, '1 小时无机罐头归普通桶');
    assert.equal(mod.canBucketId(80022), 7003, '4 小时无机罐头归普通桶');
    assert.equal(mod.canBucketId(80031), 7004, '1 小时有机罐头归有机桶');
    assert.equal(mod.canBucketId(80032), 7004, '4 小时有机罐头归有机桶');
});
