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

test('Docker 伴生 NapCat 模式免填外部网关、保留已有外接配置并完成全流程与登出清理', async t => {
    const crypto = require('node:crypto');
    const { createCompanionQqLoginService } = require('../dist/services/qq-login/companion');

    // 保存外接配置后切到 companion 模式，应允许免填外部地址且保留原外接凭据
    store.setLoginSettings({
        qqQrLogin: true,
        qqQrMode: 'external',
        napCatEndpoint: 'http://127.0.0.1:8787',
        napCatSignature: 'preserved-secret',
    });
    const companionCfg = store.setLoginSettings({ qqQrLogin: true, qqQrMode: 'companion' });
    assert.equal(companionCfg.qqQrMode, 'companion');
    assert.equal(companionCfg.qqQrLogin, true);
    assert.equal(companionCfg.napCatEndpoint, 'http://127.0.0.1:8787');
    assert.equal(companionCfg.napCatSignature, 'preserved-secret');

    const token = 'synthetic-companion-token-0123456789abcdef';
    const expectedHash = crypto.createHash('sha256').update(`${token}.napcat`).digest('hex');
    let loggedIn = false;
    let scanPhase = 'waiting';
    let pluginReady = false;
    let logoutCalled = 0;
    let quickLoginCleared = 0;

    const server = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const input = body ? JSON.parse(body) : {};
        res.setHeader('Content-Type', 'application/json');

        if (req.url === '/api/auth/login') {
            assert.equal(input.hash, expectedHash);
            return res.end(JSON.stringify({ code: 0, data: { Credential: 'webui-cred-1' } }));
        }
        if (req.url.startsWith('/api/QQLogin/')) {
            assert.equal(req.headers.authorization, 'Bearer webui-cred-1');
            if (req.url === '/api/QQLogin/CheckLoginStatus') {
                return res.end(JSON.stringify({
                    code: 0,
                    data: { isLogin: loggedIn, status: scanPhase === 'scanned' ? 'scanned' : 'waiting' },
                }));
            }
            if (req.url === '/api/QQLogin/RefreshQRcode') {
                return res.end(JSON.stringify({ code: 0 }));
            }
            if (req.url === '/api/QQLogin/GetQQLoginQrcode') {
                return res.end(JSON.stringify({ code: 0, data: { qrcode: 'https://xui.ptlogin2.qq.com/qr/synthetic-test' } }));
            }
            if (req.url === '/api/QQLogin/GetQQLoginInfo') {
                return res.end(JSON.stringify({ code: 0, data: { uin: '10001', nick: '测试QQ' } }));
            }
            if (req.url === '/api/QQLogin/SetQuickLoginQQ') {
                if (input.uin === '') quickLoginCleared++;
                return res.end(JSON.stringify({ code: 0 }));
            }
        }
        if (req.url.startsWith('/plugin/qq-miniapp-openauth/api/')) {
            assert.equal(req.headers.authorization, `Bearer ${token}`);
            if (req.url.endsWith('/status')) {
                return res.end(JSON.stringify({ ok: true, ready: pluginReady }));
            }
            if (req.url.endsWith('/miniapp')) {
                assert.equal(input.appId, '1112386029');
                return res.end(JSON.stringify({ ok: true, code: 'synthetic-companion-code', uin: '10001', nickname: '测试QQ' }));
            }
            if (req.url.endsWith('/logout')) {
                logoutCalled++;
                loggedIn = false;
                return res.end(JSON.stringify({ ok: true, loggedOut: true }));
            }
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;

    const service = createCompanionQqLoginService({
        readToken: () => token,
        webUiUrl: () => `${base}/api`,
        openAuthUrl: () => `${base}/plugin/qq-miniapp-openauth/api`,
        sleep: async () => {},
    });

    const probeBefore = await service.probeCompanionStatus();
    assert.equal(probeBefore.ok, true);
    assert.equal(probeBefore.pluginLoaded, true);
    assert.equal(probeBefore.pluginReady, false);
    assert.equal(JSON.stringify(probeBefore).includes(token), false);

    const task = await service.createLoginTask();
    assert.equal(task.status, 'waiting_scan');
    assert.match(task.qrImage, /^data:image\/svg\+xml;base64,/);

    scanPhase = 'scanned';
    assert.equal((await service.queryLoginStatus(task.taskId)).status, 'scanned');

    loggedIn = true;
    pluginReady = true;
    const confirmed = await service.queryLoginStatus(task.taskId);
    assert.equal(confirmed.status, 'confirmed');
    assert.equal(confirmed.qrImage, '');

    const codeResult = await service.getMiniappCode(task.taskId);
    assert.equal(codeResult.code, 'synthetic-companion-code');
    assert.equal(codeResult.nickname, '测试QQ');

    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(quickLoginCleared >= 1);
    assert.ok(logoutCalled >= 1);
});

test('内置 OpenAuth 插件鉴权、QQ 9.9.x loginWithAppId 取码与跨号 uin 守卫', async t => {
    const { pathToFileURL } = require('node:url');
    const pluginPath = path.resolve(__dirname, '../../napcat/plugins/qq-miniapp-openauth/index.mjs');
    const { plugin_init } = await import(pathToFileURL(pluginPath).href);

    const tmpCfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-openauth-plugin-'));
    t.after(() => fs.rmSync(tmpCfgDir, { force: true, recursive: true }));
    const cfgPath = path.join(tmpCfgDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ token: 'plugin-secret-token' }));

    const handlers = new Map();
    let currentUin = '123456';
    let loginResult = { errCode: 0, result: 'synthetic-ntqq-code' };
    let offlineCalls = 0;

    await plugin_init({
        configPath: cfgPath,
        logger: { info() {} },
        router: {
            getNoAuth(p, fn) { handlers.set(`GET ${p}`, fn); },
            postNoAuth(p, fn) { handlers.set(`POST ${p}`, fn); },
        },
        core: {
            dataPath: tmpCfgDir,
            selfInfo: { get uin() { return currentUin; }, nickname: '测试号' },
            context: {
                session: {
                    getNodeMiscService: () => ({
                        loginWithAppId: async () => loginResult,
                    }),
                    offLine: async () => { offlineCalls++; return { ok: true }; },
                },
            },
        },
    });

    async function invoke(key, headers = {}, body = {}) {
        let status = 200;
        let payload;
        const res = {
            status(code) { status = code; return this; },
            json(data) { payload = data; },
        };
        await handlers.get(key)({ headers, body }, res);
        return { status, payload };
    }

    assert.equal((await invoke('GET /status')).status, 401);
    const authHeaders = { authorization: 'Bearer plugin-secret-token' };
    const statusRes = await invoke('GET /status', authHeaders);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.payload.ready, true);
    assert.equal(statusRes.payload.logoutAvailable, true);

    assert.equal((await invoke('POST /miniapp', authHeaders, { appId: 'bad' })).status, 400);
    const mismatch = await invoke('POST /miniapp', authHeaders, { appId: '1112386029', uin: '999999' });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.payload.needsRescan, true);

    const okRes = await invoke('POST /miniapp', authHeaders, { appId: '1112386029', uin: '123456' });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.payload.ok, true);
    assert.equal(okRes.payload.code, 'synthetic-ntqq-code');
    assert.equal(okRes.payload.uin, '123456');

    loginResult = { errCode: -3000, result: 'should-ignore-on-error' };
    const failedRes = await invoke('POST /miniapp', authHeaders, { appId: '1112386029' });
    assert.equal(failedRes.payload.ok, false);
    assert.equal(failedRes.payload.code, undefined);

    const logoutRes = await invoke('POST /logout', authHeaders);
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.payload.loggedOut, true);
    assert.equal(offlineCalls, 1);
});

test('伴生 NapCat 未登录时插件尚未加载视为就绪，并向前端透传 loginError 详情', async t => {
    const { createCompanionQqLoginService } = require('../dist/services/qq-login/companion');
    const token = 'companion-login-error-token';
    const expectedHash = require('node:crypto').createHash('sha256').update(`${token}.napcat`).digest('hex');
    let loginError = '';
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const input = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/auth/login') {
            assert.equal(input.hash, expectedHash);
            return res.end(JSON.stringify({ code: 0, data: { Credential: 'cred-err-test' } }));
        }
        if (req.url === '/api/QQLogin/CheckLoginStatus') {
            return res.end(JSON.stringify({ code: 0, data: { isLogin: false, isOffline: false, loginError } }));
        }
        if (req.url === '/api/QQLogin/RefreshQRcode') {
            return res.end(JSON.stringify({ code: 0, data: {} }));
        }
        if (req.url === '/api/QQLogin/GetQQLoginQrcode') {
            return res.end(JSON.stringify({ code: 0, data: { qrcode: 'https://xui.ptlogin2.qq.com/qr-err' } }));
        }
        if (req.url.startsWith('/plugin/qq-miniapp-openauth/api/')) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ ok: false }));
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}`;

    const service = createCompanionQqLoginService({
        readToken: () => token,
        webUiUrl: () => `${base}/api`,
        openAuthUrl: () => `${base}/plugin/qq-miniapp-openauth/api`,
        sleep: async () => {},
    });

    const probe = await service.probeCompanionStatus();
    assert.equal(probe.ok, true);
    assert.equal(probe.pluginLoaded, false);
    assert.equal(probe.loggedIn, false);

    const task = await service.createLoginTask();
    loginError = '当前账号(123456)已登录,无法重复登录';
    const polled = await service.queryLoginStatus(task.taskId);
    assert.equal(polled.loginError, '当前账号(123456)已登录,无法重复登录');
});
