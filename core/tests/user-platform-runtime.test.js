const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-platform-runtime-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.FARM_ADMIN_INITIAL_PASSWORD = 'AdminTestPass!123';
const { panelUsers } = require('../dist/models/panel-users');
const store = require('../dist/models/store');
const { saveAccounts } = require('../dist/models/store/accounts');
const { runtimeForOwner } = require('../dist/config/user-runtime');
const { mountAuthRoutes } = require('../dist/controllers/admin/auth-routes');
const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('用户的平台授权、手动登录、添加账号及运行环境双向隔离', async t => {
    const a = panelUsers.create({ username: 'test_wx', password: 'TestPassword!123', accountLimit: 3 });
    const b = panelUsers.create({ username: 'test_qq', password: 'TestPassword!123', allowedPlatforms: ['qq'], accountLimit: 3 });
    assert.deepEqual(a.allowedPlatforms, ['wx']);
    assert.throws(() => panelUsers.change(a.id, { allowedPlatforms: [] }), /请选择/);
    assert.throws(() => panelUsers.change(a.id, { allowedPlatforms: ['other'] }), /请选择/);
    saveAccounts({ accounts: [{ id: '1', name: '测试', platform: 'wx', ownerId: a.id }, { id: '2', name: '测试', platform: 'qq', ownerId: b.id }], nextId: 3 });
    const broadcasts = [];
    const ctx = { tokens: new Set(['admin-test']), io: null, provider: {
        getAccounts: store.getAccounts, broadcastConfig: id => broadcasts.push(id),
        startAccount: async () => {}, isAccountRunning: () => false,
    } };
    const app = express(); app.use(express.json()); mountAuthRoutes(app, ctx); mountAccountRoutes(app, ctx);
    const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    async function request(token, route, method = 'GET', body, account = '') {
        const res = await fetch(base + '/api' + route, { method, headers: { 'x-admin-token': token, 'x-account-id': account, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: res.status, ...(await res.json()) };
    }
    const loginA = await request('', '/login', 'POST', { username: 'test_wx', password: 'TestPassword!123' });
    const loginB = await request('', '/login', 'POST', { username: 'test_qq', password: 'TestPassword!123' });
    const ta = loginA.data.token, tb = loginB.data.token;
    assert.equal((await request(ta, '/settings/qq-gateway')).status, 403);
    assert.equal((await request(tb, '/settings/qq-gateway', 'POST', { qqQrLogin: true })).status, 403);
    assert.equal((await request(ta, '/settings/qq-gateway/test', 'POST', {})).status, 403);
    assert.equal((await request(tb, '/settings/qq-gateway/test', 'POST', {})).status, 403);
    const gateway = await request('admin-test', '/settings/qq-gateway', 'POST', { qqQrLogin: true, napCatEndpoint: 'http://127.0.0.1:8787', napCatSignature: 'synthetic-signature' });
    assert.equal(gateway.ok, true);
    assert.equal(gateway.data.qqQrMode, 'external');
    assert.equal(gateway.data.hasSignature, true);
    assert.equal('napCatSignature' in gateway.data, false);
    assert.deepEqual((await request(ta, '/settings/login-config')).data, { wechatQrLogin: true, qqCodeLogin: false });
    assert.deepEqual((await request(tb, '/settings/login-config')).data, { wechatQrLogin: false, qqCodeLogin: true, qqQrLogin: true });
    const companionSwitch = await request('admin-test', '/settings/qq-gateway', 'POST', { qqQrLogin: true, qqQrMode: 'companion' });
    assert.equal(companionSwitch.ok, true);
    assert.equal(companionSwitch.data.qqQrMode, 'companion');
    assert.deepEqual((await request(tb, '/settings/login-config')).data, { wechatQrLogin: false, qqCodeLogin: true, qqQrLogin: true });
    assert.equal((await request('admin-test', '/settings/qq-gateway', 'POST', { qqQrLogin: false, napCatEndpoint: 'http://127.0.0.1:8787' })).ok, true);
    assert.deepEqual((await request(tb, '/settings/login-config')).data, { wechatQrLogin: false, qqCodeLogin: true });
    const forbidden = await request(ta, '/accounts', 'POST', { name: '测试QQ', code: 'fake', platform: 'qq' });
    assert.equal(forbidden.status, 403);
    const added = await request(tb, '/accounts', 'POST', { name: '测试QQ', code: 'fake', platform: 'qq', ownerId: a.id });
    const invalid = await request(tb, '/accounts', 'POST', { name: '错误授权', code: '-3000', platform: 'qq' });
    assert.equal(invalid.ok, false);
    assert.equal(store.getAccounts().accounts.some(account => account.name === '错误授权'), false);
    assert.equal(added.ok, true);
    assert.equal(store.getAccounts().accounts.at(-1).ownerId, b.id);
    assert.equal((await request(ta, '/accounts', 'POST', { id: '2', name: '越权' })).status, 404);
    assert.equal((await request(tb, '/settings/system-config', 'POST', { timeZone: 'UTC', deviceInfo: { deviceId: 'test-b-device' }, serverUrl: 'wss://ignored.invalid' })).ok, true);
    assert.deepEqual(broadcasts, ['2', '3']);
    assert.equal(runtimeForOwner(b.id).timeZone, 'Asia/Shanghai');
    assert.equal(runtimeForOwner(b.id).deviceInfo.deviceId, 'test-b-device');
    assert.notEqual(runtimeForOwner(a.id).deviceInfo.deviceId, 'test-b-device');
    assert.notEqual(runtimeForOwner('admin').deviceInfo.deviceId, 'test-b-device');
    assert.notEqual(runtimeForOwner(b.id).serverUrl, 'wss://ignored.invalid');
    assert.equal(panelUsers.list().some(user => 'runtimeOverrides' in user), false);
    const ownBefore = runtimeForOwner(a.id);
    await request('admin-test', '/settings/system-config', 'POST', { platform: 'wx', clientVersion: 'admin-custom', timeZone: 'UTC', deviceInfo: { deviceId: 'admin-only-device', clientVersion: 'admin-custom' } });
    assert.equal(store.getSystemConfig().timeZone, 'Asia/Shanghai');
    assert.equal(Object.hasOwn((await request(ta, '/settings/system-config')).data, 'timeZones'), false);
    assert.equal(Object.hasOwn(store.getSystemConfig(), 'platform'), false);
    assert.equal(runtimeForOwner(a.id).deviceInfo.deviceId, ownBefore.deviceInfo.deviceId);
    assert.equal(runtimeForOwner('admin', { deviceInfo: { deviceId: 'legacy-admin-device' } }).deviceInfo.deviceId, 'admin-only-device');
    const presets = (await request(ta, '/settings/device-presets')).data;
    assert.ok(presets.every(preset => preset.deviceInfo.clientVersion !== 'admin-custom'));
    assert.equal((await request(ta, '/settings/system-config')).data.current.deviceInfo.deviceId, runtimeForOwner(a.id).deviceInfo.deviceId);
    assert.equal((await request(ta, '/admin/users')).status, 403);
    panelUsers.change(b.id, { allowedPlatforms: ['wx'] });
    await request(tb, '/settings/system-config/reset', 'POST', {});
    assert.notEqual(runtimeForOwner(b.id).deviceInfo.deviceId, 'test-b-device');
    panelUsers.change(a.id, { allowedPlatforms: ['wx', 'qq'] });
    const sameName = await request(ta, '/accounts', 'POST', { name: '测试', platform: 'qq', code: 'another-test-code' });
    assert.equal(sameName.ok, true);
    assert.equal(store.getAccounts().accounts.find(account => account.id === '1').platform, 'wx');
    assert.equal(store.getAccounts().accounts.at(-1).ownerId, a.id);
    assert.equal(store.getAccounts().accounts.at(-1).platform, 'qq');
});

test('普通用户历史默认版本号自动跟随升级，自定义版本号保持不变', () => {
    const { DEFAULT_CLIENT_VERSION, DEFAULT_WX_CLIENT_VERSION } = require('../dist/config/config');
    const user = panelUsers.create({ username: 'test_legacy_ver', password: 'TestPassword!123', accountLimit: 2 });
    panelUsers.setRuntimeOverrides(user.id, {
        clientVersion: '1.18.1.20_20261210',
        wxClientVersion: '1.18.1.20_20261210',
        deviceInfo: { clientVersion: '1.18.1.20_20261210' },
    });
    const upgraded = runtimeForOwner(user.id);
    assert.equal(upgraded.clientVersion, DEFAULT_CLIENT_VERSION);
    assert.equal(upgraded.wxClientVersion, DEFAULT_WX_CLIENT_VERSION);
    assert.equal(upgraded.deviceInfo.clientVersion, DEFAULT_CLIENT_VERSION);

    panelUsers.setRuntimeOverrides(user.id, {
        clientVersion: '1.99.0.1_custom',
        wxClientVersion: '1.99.0.2_custom',
    });
    const custom = runtimeForOwner(user.id);
    assert.equal(custom.clientVersion, '1.99.0.1_custom');
    assert.equal(custom.wxClientVersion, '1.99.0.2_custom');
});
