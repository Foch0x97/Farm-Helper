const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const suiteDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-arch-boundaries-'));
const previousSuiteDataDir = process.env.FARM_DATA_DIR;
process.env.FARM_DATA_DIR = suiteDataDir;
test.after(() => {
    if (previousSuiteDataDir === undefined) delete process.env.FARM_DATA_DIR;
    else process.env.FARM_DATA_DIR = previousSuiteDataDir;
    try {
        fs.rmSync(suiteDataDir, { recursive: true, force: true });
    } catch (err) {
        if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(err?.code)) throw err;
    }
});

const { ALL_FERTILIZER_LAND_TYPES, DEFAULT_FERTILIZER_LAND_TYPES, normalizeFertilizerLandTypes } = require('../dist/config/fertilizer-land-types');
const { ranchQuietMinutesRemaining } = require('../dist/config/ranch-automation');
const { COMMERCE_PURCHASE_TASK, describeTrackedTask, isTrackedWorkerRpc, solarTaskKey } = require('../dist/config/tracked-tasks');
const { createWorkerRpcDispatcher, listWorkerRpcMethods } = require('../dist/core/worker-rpc');
const { applyConfigSnapshot, getAccountConfigSnapshot } = require('../dist/models/store/account-config');
const { globalConfig, intervalsToRuntimeMs, normalizeAccountConfig } = require('../dist/models/store/shared-state');
const { listTasks } = require('../dist/models/task-journal');
const landAnalysis = require('../dist/services/farm/land-analysis');
const visitStrategy = require('../dist/services/friend/visit-strategy');
const { createMapleRoutineCoordinator } = require('../dist/services/maple-routine');
const { currentOperationReceipt, markOperationSent } = require('../dist/utils/operation-receipt');
const quietHours = require('../dist/utils/quiet-hours');

test('every data-provider callWorkerApi method is registered in worker-rpc', () => {
    const providerSource = fs.readFileSync(
        path.resolve(__dirname, '../src/runtime/data-provider.ts'),
        'utf8',
    );
    const matches = [...providerSource.matchAll(/callWorkerApi\([^,]+,\s*'([^']+)'/g)].map(m => m[1]);
    assert.ok(matches.length >= 90, `expected >= 90 worker RPC calls, found ${matches.length}`);

    const registered = new Set(listWorkerRpcMethods());
    const missing = [...new Set(matches)].filter(method => !registered.has(method));
    assert.deepEqual(missing, [], `unregistered worker RPC methods: ${missing.join(', ')}`);
});

test('worker-rpc dispatcher enforces connection readiness, config snapshot bypass, and tracked task receipts', async (t) => {
    const rareShop = require('../dist/services/rare-shop');

    let connected = false;
    let loginReady = false;
    let appliedRev = 0;
    const dispatch = createWorkerRpcDispatcher({
        accountId: () => 'rpc-fixture',
        isConnected: () => connected,
        isLoginReady: () => loginReady,
        applyRuntimeConfig: (snapshot) => {
            appliedRev = Number(snapshot.__revision || 1);
            return appliedRev;
        },
        persistRoutineSnapshot: async () => {},
    });

    // applyRuntimeConfigSnapshot works before login
    const ack = await dispatch('applyRuntimeConfigSnapshot', [{ __revision: 7 }]);
    assert.equal(ack.error, null);
    assert.deepEqual(ack.result, { appliedRevision: 7 });

    // game RPC rejects while offline
    const offline = await dispatch('getLands', [true]);
    assert.equal(offline.result, null);
    assert.match(offline.error.message, /账号未连接/);

    connected = true;
    loginReady = true;

    const unknown = await dispatch('nonExistentRpcMethod', []);
    assert.equal(unknown.error, 'Unknown method');

    // Tracked RPC method records confirmed & uncertain receipts in task_journal
    let shouldTimeoutAfterWrite = false;
    t.mock.method(rareShop, 'buySlot', async () => {
        markOperationSent(currentOperationReceipt(), 'RareShopService', 'BuySlot');
        if (shouldTimeoutAfterWrite) throw new Error('API Timeout');
        return { bought: true };
    });

    assert.equal(isTrackedWorkerRpc('purchaseRareShop'), true);
    const okBuy = await dispatch('purchaseRareShop', [1, 1]);
    assert.equal(okBuy.error, null);
    assert.deepEqual(okBuy.result, { bought: true });
    assert.equal(listTasks('rpc-fixture')[0].state, 'confirmed');

    shouldTimeoutAfterWrite = true;
    const timedOut = await dispatch('purchaseRareShop', [1, 1]);
    assert.match(timedOut.error.message, /Timeout/);
    assert.equal(listTasks('rpc-fixture')[0].state, 'uncertain');
});

test('tracked-tasks classifies farm, solar, commerce, and ranch tasks consistently', () => {
    assert.deepEqual(describeTrackedTask(COMMERCE_PURCHASE_TASK), { label: '商城与商店购买', space: 'farm' });
    assert.deepEqual(describeTrackedTask('placeTravelItem'), { label: '派遣宠物旅行', space: 'farm' });
    assert.deepEqual(describeTrackedTask(solarTaskKey('claim', 3)), { label: '节令自动任务', space: 'farm' });
    assert.deepEqual(describeTrackedTask('ranch:upgrade'), { label: '牧场操作', space: 'ranch' });
    assert.deepEqual(describeTrackedTask('custom_unknown_op'), { label: '其他游戏操作', space: 'farm' });
});

test('quiet-hours and fertilizer-land-types share a single authoritative rule across farm, friend, store, and ranch', () => {
    // Cross-midnight window 23:00 -> 07:00
    assert.equal(quietHours.parseTimeToMinutes('23:30'), 23 * 60 + 30);
    assert.equal(quietHours.parseTimeToMinutes('25:00'), null);
    assert.equal(visitStrategy.parseTimeToMinutes, quietHours.parseTimeToMinutes);
    assert.equal(visitStrategy.inFriendQuietHours, quietHours.inFriendQuietHours);
    assert.equal(visitStrategy.inFarmQuietHours, quietHours.inFarmQuietHours);

    const ranchCfg = { ranch_quiet_start: '23:00', ranch_quiet_end: '07:00' };
    assert.equal(ranchQuietMinutesRemaining(ranchCfg, 23 * 60 + 30), quietHours.quietMinutesRemaining('23:00', '07:00', 23 * 60 + 30));
    assert.equal(ranchQuietMinutesRemaining(ranchCfg, 12 * 60), 0);
    assert.equal(quietHours.quietMinutesRemaining('01:00', '01:00', 600), Infinity);

    // Fertilizer land types shared between store & farm land-analysis
    assert.deepEqual(landAnalysis.ALL_FERTILIZER_LAND_TYPES, ALL_FERTILIZER_LAND_TYPES);
    assert.deepEqual(normalizeFertilizerLandTypes(['GOLD', 'gold', 'invalid'], DEFAULT_FERTILIZER_LAND_TYPES), ['gold']);
    assert.deepEqual(landAnalysis.normalizeFertilizerLandTypes(undefined), ALL_FERTILIZER_LAND_TYPES);
});

test('store config merge and runtime interval conversion share unified normalization and legacy migration', (t) => {
    const accountId = '__arch_config_unify__';
    t.after(() => {
        delete globalConfig.accountConfigs[accountId];
    });

    // Legacy protectDogHelpSeconds migrates identically in normalizeAccountConfig and applyConfigSnapshot
    const fromDisk = normalizeAccountConfig({ intervals: { protectDogHelpSeconds: 45, farmMin: 30, farmMax: 15 } });
    assert.equal(fromDisk.intervals.protectDogHelpMin, 45);
    assert.equal(fromDisk.intervals.protectDogHelpMax, 45);
    assert.equal(fromDisk.intervals.farmMin, 15);
    assert.equal(fromDisk.intervals.farmMax, 30);

    applyConfigSnapshot({ intervals: { protectDogHelpSeconds: 50, friendMin: 40, friendMax: 20 } }, { accountId, persist: false });
    const saved = getAccountConfigSnapshot(accountId);
    assert.equal(saved.intervals.protectDogHelpMin, 50);
    assert.equal(saved.intervals.protectDogHelpMax, 50);
    assert.equal(saved.intervals.friendMin, 20);
    assert.equal(saved.intervals.friendMax, 40);

    const runtimeMs = intervalsToRuntimeMs({ farmMin: 18, farmMax: 10, helpMin: 14, stealMin: 11, protectDogHelpSeconds: 25 });
    assert.equal(runtimeMs.farmCheckIntervalMin, 10_000);
    assert.equal(runtimeMs.farmCheckIntervalMax, 18_000);
    assert.equal(runtimeMs.friendCheckIntervalMin, 11_000);
    assert.equal(runtimeMs.protectDogHelpIntervalMin, 25_000);
});

test('maple-routine coordinator projects offline, disabled, paused, and completed daily status', async (t) => {
    const store = require('../dist/models/store');
    const network = require('../dist/utils/network');
    const activityCenter = require('../dist/services/activity-center');

    const automation = { maple_auto_share: false, maple_auto_claim_seeds: false, maple_auto_claim_commission: false };
    t.mock.method(store, 'getAutomation', () => automation);
    t.mock.method(network, 'getGatewayLoad', () => ({ connected: true, pending: 0, queued: 0 }));
    t.mock.method(activityCenter, 'runMapleMarketAutoShare', async (_canRun, _opts, report) => {
        report('已完成当日领种与分享', true);
        return true;
    });

    let ready = false;
    let paused = false;
    const coordinator = createMapleRoutineCoordinator({
        isReady: () => ready,
        isPaused: () => paused,
        generation: () => 1,
    });

    assert.equal(coordinator.projectStatus({ connected: false, paused: false, pausedUntil: 0, automation }).state, 'offline');
    ready = true;
    assert.equal(coordinator.projectStatus({ connected: true, paused: false, pausedUntil: 0, automation }).state, 'disabled');

    automation.maple_auto_share = true;
    paused = true;
    assert.equal(coordinator.projectStatus({ connected: true, paused: true, pausedUntil: 99_000, automation }).state, 'paused');

    paused = false;
    await coordinator.queue();
    const afterDone = coordinator.projectStatus({ connected: true, paused: false, pausedUntil: 0, automation });
    assert.equal(afterDone.state, 'done');
    assert.equal(afterDone.lastResult, 'confirmed');
});

test('split ranch, pet, and game-config route modules mount idempotently and preserve API contracts', async (t) => {
    const express = require('express');
    const { mountRanchRoutes } = require('../dist/controllers/admin/ranch-routes');
    const { mountPetRoutes } = require('../dist/controllers/admin/pet-routes');
    const { mountGameConfigRoutes } = require('../dist/controllers/admin/game-config-routes');
    const { mountCommerceRoutes } = require('../dist/controllers/admin/commerce-routes');
    const { mountFarmRoutes } = require('../dist/controllers/admin/farm-routes');

    const accountId = '__route_split_fixture__';
    t.after(() => {
        delete globalConfig.accountConfigs[accountId];
    });

    const app = express();
    app.use(express.json());
    let broadcasts = 0;
    const ctx = {
        adminToken: 'test-token',
        provider: {
            resolveAccountId: ref => String(ref || ''),
            getAccounts: () => ({ accounts: [{ id: accountId, name: '测试号' }] }),
            getRanchState: async () => { throw new Error('账号未运行'); },
            getPetInfo: async (id) => ({ accountId: id, dogs: [] }),
            broadcastConfig: () => { broadcasts += 1; },
        },
    };

    // Mount both explicitly (as index.ts does) and via parent compat wrappers (as legacy tests do)
    mountRanchRoutes(app, ctx);
    mountPetRoutes(app, ctx);
    mountGameConfigRoutes(app, ctx);
    mountCommerceRoutes(app, ctx);
    mountFarmRoutes(app, ctx);

    const routeCountFor = (pathname, method) => app._router.stack.filter(
        layer => layer.route && layer.route.path === pathname && layer.route.methods[method],
    ).length;
    assert.equal(routeCountFor('/api/ranch', 'get'), 1);
    assert.equal(routeCountFor('/api/pets', 'get'), 1);
    assert.equal(routeCountFor('/api/config/seeds', 'get'), 1);

    const server = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    t.after(async () => {
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = { 'content-type': 'application/json', 'x-account-id': accountId };

    // Ranch friendly offline error contract
    const ranchRes = await fetch(`${base}/api/ranch`, { headers }).then(r => r.json());
    assert.equal(ranchRes.ok, false);
    assert.equal(ranchRes.errorCode, 'ACCOUNT_OFFLINE');

    // Ranch friend blacklist toggle + broadcast
    const toggleRes = await fetch(`${base}/api/ranch-friend-blacklist/toggle`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ gid: 123456 }),
    }).then(r => r.json());
    assert.equal(toggleRes.ok, true);
    assert.deepEqual(toggleRes.data.gids, [123456]);
    assert.equal(broadcasts, 1);

    // Pet route
    const petRes = await fetch(`${base}/api/pets`, { headers }).then(r => r.json());
    assert.equal(petRes.ok, true);
    assert.equal(petRes.data.accountId, accountId);

    // Game config catalog route
    const seedsRes = await fetch(`${base}/api/config/seeds`).then(r => r.json());
    assert.equal(seedsRes.ok, true);
    assert.ok(Array.isArray(seedsRes.data) && seedsRes.data.length > 0);
});

