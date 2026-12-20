const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-gateway-test-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
const store = require('../dist/models/store');
const gateway = require('../dist/services/qq-login/service');
test.after(() => fs.rmSync(dir, { force: true, recursive: true }));

test('管理员网关配置保存、留空保留签名及任务全流程', async t => {
    let used = false;
    let status = 'scanned';
    let includeImage = true;
    const server = http.createServer(async (req, res) => {
        assert.equal(req.headers['x-api-signature'], 'synthetic-signature');
        let body = ''; for await (const chunk of req) body += chunk;
        const input = JSON.parse(body);
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/qq/miniapp/code') {
            assert.equal(input.appId, '1112386029');
            return res.end(JSON.stringify({ ok: true, code: used ? '-3000' : 'synthetic-game-code', nickname: '测试' }));
        }
        if (req.url === '/api/qq/logout') return res.end(JSON.stringify({ ok: true }));
        res.end(JSON.stringify({ ok: true, task: { id: 'synthetic-task', status: req.url.endsWith('qrcode') ? 'waiting_scan' : status, ...(req.url.endsWith('qrcode') && includeImage ? { qrImage: 'data:image/png;base64,dGVzdA==' } : {}), expiresAt: Date.now() + 120000 } }));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    store.setLoginSettings({ qqQrLogin: true, napCatEndpoint: `http://127.0.0.1:${server.address().port}`, napCatSignature: 'synthetic-signature' });
    store.setLoginSettings({ qqQrLogin: true, napCatEndpoint: store.getLoginSettings().napCatEndpoint, napCatSignature: '' });
    assert.equal(store.getLoginSettings().napCatSignature, 'synthetic-signature');
    const task = await gateway.createLoginTask();
    assert.equal(task.status, 'waiting_scan');
    assert.ok(task.qrImage);
    assert.equal((await gateway.queryLoginStatus(task.taskId)).status, 'scanned');
    status = 'confirmed';
    const confirmed = await gateway.queryLoginStatus(task.taskId);
    assert.equal(confirmed.status, 'confirmed');
    assert.equal(confirmed.qrImage, '');
    assert.equal((await gateway.getMiniappCode(task.taskId)).code, 'synthetic-game-code');
    used = true;
    await assert.rejects(gateway.getMiniappCode(task.taskId), /授权 Code/);
    await gateway.cancelLoginTask(task.taskId);
    status = 'expired';
    assert.equal((await gateway.queryLoginStatus(task.taskId)).status, 'expired');
    includeImage = false;
    await assert.rejects(gateway.createLoginTask(), /未返回登录二维码/);
    assert.throws(() => store.setLoginSettings({ napCatEndpoint: 'file:///tmp/test' }), /HTTP/);
});

test('NapCat permission, task ownership and disabling the method are enforced server-side', async t => {
    const routes = new Map();
    const app = { use() {}, post(url, handler) { routes.set(url, handler); } };
    const panel = require('../dist/controllers/admin/panel-user-sessions');
    t.mock.method(panel, 'getPanelUserSession', id => ({ id, accountLimit: 4, allowedPlatforms: id === 'wx' ? ['wx'] : ['qq'] }));
    const codeCalls = [];
    require('../dist/controllers/admin/qq-login-routes').mountQqLoginRoutes(app, {
        async createLoginTask() { return { taskId: 'gateway-private-id', status: 'waiting_scan', qrImage: 'synthetic', expiresAt: Date.now() + 10_000 }; },
        async queryLoginStatus() { return { status: 'confirmed', qrImage: '' }; },
        async getMiniappCode(id) { codeCalls.push(id); return { code: 'synthetic-code' }; },
        async cancelLoginTask() {},
    });
    const call = async (route, owner, id) => {
        let reply;
        await routes.get('/api/qq-login/tasks' + route)({ panelUser: { id: owner }, headers: { 'x-admin-token': owner }, params: { taskId: id } }, { json(data) { reply = data; } });
        return reply;
    };
    assert.equal((await call('', 'wx')).ok, false);
    const created = await call('', 'a');
    assert.equal(created.ok, true);
    const task = created.data.task_id;
    assert.match(task, /^[a-f0-9]{64}$/);
    assert.equal((await call('/:taskId/code', 'b', task)).ok, false);
    assert.equal((await call('/:taskId/status', 'a', task)).data.status, 'confirmed');
    assert.equal((await call('/:taskId/code', 'a', task)).data.code, 'synthetic-code');
    assert.equal((await call('/:taskId/code', 'a', task)).ok, false);
    assert.deepEqual(codeCalls, ['gateway-private-id']);
    store.setLoginSettings({ qqQrLogin: false, napCatEndpoint: store.getLoginSettings().napCatEndpoint });
    assert.equal((await call('', 'a')).ok, false);
    assert.equal((await call('/:taskId/status', 'a', task)).ok, false);
});
