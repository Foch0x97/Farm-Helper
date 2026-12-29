const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-isolation-regression-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.FARM_ADMIN_INITIAL_PASSWORD = 'AdminPassword!123';
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { panelUsers } = require('../dist/models/panel-users');
const { saveAccounts, getAccounts } = require('../dist/models/store/accounts');
const logger = require('../dist/services/logger');
const originalLogger = logger.createModuleLogger;
logger.createModuleLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });
const { mountAuthRoutes } = require('../dist/controllers/admin/auth-routes');
const { mountFarmRoutes } = require('../dist/controllers/admin/farm-routes');
const { mountRanchRoutes } = require('../dist/controllers/admin/ranch-routes');
const { mountFriendRoutes } = require('../dist/controllers/admin/friend-routes');
const { mountCommerceRoutes } = require('../dist/controllers/admin/commerce-routes');
const { mountActivityCenterRoutes } = require('../dist/controllers/admin/activity-center-routes');
const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');
const { mountGameConfigRoutes } = require('../dist/controllers/admin/game-config-routes');
const { mountOperationsRoutes } = require('../dist/controllers/admin/operations-routes');
logger.createModuleLogger = originalLogger;

test('ordinary users can access all own gameplay routes while blocked from admin routes and other accounts', async t => {
    const userA = panelUsers.create({ username: 'player_a', password: 'PlayerAPass!1', accountLimit: 2 });
    const userB = panelUsers.create({ username: 'player_b', password: 'PlayerBPass!1', accountLimit: 2 });

    saveAccounts({
        accounts: [
            { id: '1', name: 'A-Farm', platform: 'wx', ownerId: userA.id },
            { id: '2', name: 'B-Farm', platform: 'wx', ownerId: userB.id },
            { id: '3', name: 'Admin-Farm', platform: 'wx' },
        ],
        nextId: 4,
    });

    const app = express();
    app.use(express.json());
    const stubOk = async () => ({ ok: true });
    const settingsWrites = [];
    const provider = new Proxy({
        getAccounts,
        resolveAccountId: id => id,
        broadcastConfig: () => {},
        getFriends: async () => [],
        saveSettings: async (id, body) => { settingsWrites.push({ id, body }); return { saved: true, status: 'stopped' }; },
    }, {
        get(target, prop) {
            if (prop in target) return target[prop];
            return stubOk;
        },
    });
    const ctx = { tokens: new Set(['admin-iso-token']), io: null, provider };
    mountAuthRoutes(app, ctx);
    mountFarmRoutes(app, ctx);
    mountRanchRoutes(app, ctx);
    mountFriendRoutes(app, ctx);
    mountCommerceRoutes(app, ctx);
    mountActivityCenterRoutes(app, ctx);
    mountAccountRoutes(app, ctx);
    mountGameConfigRoutes(app, ctx);
    mountOperationsRoutes(app, ctx);

    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));

    const base = `http://127.0.0.1:${server.address().port}`;
    const loginA = await (await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'player_a', password: 'PlayerAPass!1' }),
    })).json();
    const tokenA = loginA.data.token;

    const asUserA = (route, method = 'GET', accountId = '1', body) => fetch(`${base}${route}`, {
        method,
        headers: {
            'x-admin-token': tokenA,
            'x-account-id': accountId,
            'content-type': 'application/json',
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const runtimePatch = { runtimeOverrides: { timeZone: 'UTC', deviceInfo: { deviceId: 'test-account-only' } }, plantingLandOverrides: { red: 20001 }, twoByTwoRegion: [1, 2, 7, 8] };
    assert.equal((await asUserA('/api/settings/save', 'POST', '1', runtimePatch)).status, 200);
    assert.deepEqual(settingsWrites, [{ id: '1', body: runtimePatch }]);
    for (const foreignId of ['2', '3']) {
        assert.equal((await asUserA('/api/settings/save', 'POST', foreignId, runtimePatch)).status, 403);
        assert.equal((await asUserA('/api/settings', 'GET', foreignId)).status, 403);
    }
    assert.equal(settingsWrites.length, 1);

    for (const [method, route] of [
        ['GET', '/api/activity-center/pet-diary'],
        ['GET', '/api/activity-center/weather'],
        ['POST', '/api/activity-center/maple-market/share'],
        ['POST', '/api/activity-center/invite-gifts/exchange'],
        ['POST', '/api/activity-center/qixi/gift'],
        ['POST', '/api/activity-center/charity-red-flower/love/donate'],
    ]) {
        const response = await fetch(`${base}${route}`, {
            method,
            headers: { 'x-admin-token': 'admin-iso-token', 'x-account-id': '3' },
        });
        assert.equal(response.status, 404, `retired route ${route}`);
    }

    // 1. Ordinary user CAN access own gameplay endpoints previously missing from allowlist
    const ownGets = [
        '/api/ranch?view=shine',
        '/api/ranch?view=shine-book',
        '/api/ranch?view=lab',
        '/api/activity-center/travel/trip',
        '/api/activity-center/travel/memory',
        '/api/activity-center/travel/invites',
        '/api/activity-center/travel/card/inbox',
        '/api/decor-state',
        '/api/pet-shop',
        '/api/pet-decor',
        '/api/steal-blacklist',
        '/api/plant-blacklist',
        '/api/user/totp',
    ];
    for (const route of ownGets) {
        const res = await asUserA(route, 'GET', '1');
        assert.equal(res.status, 200, `expected 200 for own GET ${route}, got ${res.status}`);
    }

    const ownPosts = [
        ['/api/activity-center/travel/pass/unlock', { costs: [] }],
        ['/api/activity-center/travel/card/gift', { cardId: 1, friendGid: 2 }],
        ['/api/activity-center/travel/card/request', { cardId: 1, friendGid: 2 }],
        ['/api/activity-center/travel/card/claim', { mailId: 1 }],
        ['/api/activity-center/travel/card/agree', { mailId: 1 }],
        ['/api/activity-center/travel/card/decline', { mailId: 1 }],
        ['/api/activity-center/travel/card/mark-read', { mailIds: [1] }],
        ['/api/activity-center/travel/album/claim', { albumId: 1 }],
        ['/api/decor-equip', { decorId: 1 }],
        ['/api/shop-buy', { shopId: 1, goodsId: 1, count: 1 }],
        ['/api/steal-blacklist/toggle', { gid: 12345 }],
        ['/api/plant-blacklist', { seedId: 20001 }],
        ['/api/plant-blacklist/batch', { seedIds: [20002, 20003] }],
    ];
    for (const [route, body] of ownPosts) {
        const res = await asUserA(route, 'POST', '1', body);
        assert.equal(res.status, 200, `expected 200 for own POST ${route}, got ${res.status}`);
    }
    for (const action of ['activate-lab', 'research', 'shine-place', 'shine-claim', 'shine-recall', 'open-shine-gift', 'claimIllustrated']) {
        for (const suffix of ['', '/quote']) {
            const route = `/api/ranch/${action}${suffix}`;
            const body = action === 'claimIllustrated' ? { kind: 'shine' } : {};
            assert.equal((await asUserA(route, 'POST', '1', body)).status, 200, route);
            assert.equal((await asUserA(route, 'POST', '2', body)).status, 403, route);
            assert.equal((await asUserA(route, 'POST', '3', body)).status, 403, route);
            const adminForeign = await fetch(`${base}${route}`, { method: 'POST',
                headers: { 'x-admin-token': 'admin-iso-token', 'x-account-id': '1', 'content-type': 'application/json' },
                body: JSON.stringify(body) });
            assert.equal(adminForeign.status, 403, route);
        }
    }

    assert.equal((await asUserA('/api/plant-blacklist/20001', 'DELETE', '1')).status, 200);
    assert.equal((await asUserA('/api/plant-blacklist', 'DELETE', '1')).status, 200);
    assert.equal((await asUserA('/api/logs', 'DELETE', '1')).status, 200);
    assert.equal((await fetch(`${base}/api/analytics`, { headers: { 'x-admin-token': loginA.data.token } })).status, 200);
    assert.equal((await fetch(`${base}/api/notifications/preview?kind=ledger`, { headers: { 'x-admin-token': loginA.data.token } })).status, 200);

    // 2. Ordinary user CANNOT access User B's or Admin's account on any of those routes (403)
    for (const foreignId of ['2', '3']) {
        assert.equal((await asUserA('/api/activity-center/travel/trip', 'GET', foreignId)).status, 403);
        assert.equal((await asUserA('/api/decor-state', 'GET', foreignId)).status, 403);
        assert.equal((await asUserA('/api/plant-blacklist', 'GET', foreignId)).status, 403);
        assert.equal((await asUserA('/api/plant-blacklist', 'POST', foreignId, { seedId: 20001 })).status, 403);
        assert.equal((await asUserA('/api/plant-blacklist/20001', 'DELETE', foreignId)).status, 403);
        assert.equal((await asUserA('/api/steal-blacklist/toggle', 'POST', foreignId, { gid: 1 })).status, 403);
        assert.equal((await asUserA('/api/logs', 'DELETE', foreignId)).status, 403);
        assert.equal((await asUserA(`/api/accounts/${foreignId}`, 'DELETE', '1')).status, 403);
    }

    // 3. Ordinary user CANNOT access admin-only routes (403)
    const adminOnly = [
        ['/api/admin/users', 'GET'],
        ['/api/admin/audit', 'GET'],
        ['/api/admin/vouchers', 'GET'],
        ['/api/admin/login-entry', 'GET'],
        ['/api/admin/login-entry', 'POST'],
        [`/api/admin/users/${userB.id}/reset-totp`, 'POST'],
    ];
    for (const [route, method] of adminOnly) {
        const res = await asUserA(route, method, '1', method === 'POST' ? {} : undefined);
        assert.equal(res.status, 403, `expected 403 for ordinary user on ${method} ${route}, got ${res.status}`);
    }

    // 4. Admin CANNOT access ordinary user's account via x-account-id (403)
    const adminRes = await fetch(`${base}/api/plant-blacklist`, {
        headers: { 'x-admin-token': 'admin-iso-token', 'x-account-id': '1' },
    });
    assert.equal(adminRes.status, 403);

    const store = require('../dist/models/store/account-config');
    for (const [id, preferredSeedId] of [['1', 20001], ['2', 20002], ['3', 20003]]) {
        store.ensureAccountConfig(id);
        store.applyConfigSnapshot({ ...store.getConfigSnapshot(id), preferredSeedId }, { accountId: id });
    }
    const loginB = await (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'player_b', password: 'PlayerBPass!1' }) })).json();
    for (const [token, id, seed] of [[loginA.data.token, '1', 20001], [loginB.data.token, '2', 20002], ['admin-iso-token', '3', 20003]]) {
        const headers = { 'x-admin-token': token, 'x-account-id': id };
        const read = await (await fetch(`${base}/api/settings`, { headers })).json();
        assert.equal(read.ok, true, `${id}: ${read.error}`);
        assert.equal(read.data.preferredSeed, seed);
        const own = await (await fetch(`${base}/api/accounts`, { headers })).json();
        assert.deepEqual(own.data.accounts.map(account => account.id), [id]);
        for (const other of ['1', '2', '3'].filter(value => value !== id)) {
            for (const route of ['/api/status', '/api/settings', '/api/logs', '/api/activity-center/travel/trip']) {
                assert.equal((await fetch(base + route, { headers: { ...headers, 'x-account-id': other } })).status, 403);
            }
        }
    }

    // 5. Ordinary user CAN delete their own game account (200)
    assert.equal((await asUserA('/api/accounts/1', 'DELETE', '1')).status, 200);
});
