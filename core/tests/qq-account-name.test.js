const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { once } = require('node:events');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-qq-name-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const accounts = require('../dist/models/store/accounts');

test('QQ automatic names follow the first game profile, while explicit remarks remain unchanged', () => {
    accounts.addOrUpdateAccount({ name: 'QQ账号', autoName: true, platform: 'qq' });
    accounts.addOrUpdateAccount({ name: 'QQ账号', autoName: true, platform: 'qq' });
    let data = accounts.addOrUpdateAccount({ id: '1', nick: '测试昵称' });
    assert.equal(data.accounts[0].name, '测试昵称');
    assert.equal(data.accounts[0].autoName, undefined);
    accounts.addOrUpdateAccount({ id: '2', name: '我的备注' });
    data = accounts.addOrUpdateAccount({ id: '2', nick: '另一个昵称' });
    assert.equal(data.accounts[1].name, '我的备注');
    assert.equal(data.accounts.length, 2);
});

test('two QQ scans without a nickname create separate accounts rather than matching the temporary remark', async t => {
    accounts.saveAccounts({ accounts: [], nextId: 1 });
    const { mountAccountRoutes } = require('../dist/controllers/admin/account-routes');
    const app = express();
    app.use(express.json());
    const starts = [];
    mountAccountRoutes(app, { provider: { getAccounts: accounts.getAccounts, startAccount: async id => { starts.push(id); return true; } } });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    for (const code of ['synthetic-one', 'synthetic-two']) {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/accounts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'QQ账号', autoName: true, platform: 'qq', code }) });
        const body = await response.json();
        assert.equal(body.ok, true, body.error);
    }
    assert.deepEqual(starts, ['1', '2']);
    assert.equal(accounts.getAccounts().accounts.length, 2);
});
