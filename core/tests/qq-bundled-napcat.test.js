const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-bundled-napcat-test-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.FARM_NAPCAT_BUNDLED = '1';
const store = require('../dist/models/store');
test.after(() => fs.rmSync(dir, { force: true, recursive: true }));

test('内置 NapCat 模式默认开启 QQ 扫码并使用 companion 模式，显式配置优先', () => {
    const defaults = store.getLoginSettings();
    assert.equal(defaults.qqQrLogin, true);
    assert.equal(defaults.qqQrMode, 'companion');

    store.setLoginSettings({ qqQrLogin: true, qqQrMode: 'external', napCatEndpoint: 'http://127.0.0.1:8787', napCatSignature: 'secret' });
    assert.equal(store.getLoginSettings().qqQrMode, 'external');

    store.setLoginSettings({ qqQrLogin: true, qqQrMode: 'companion' });
    assert.equal(store.getLoginSettings().qqQrMode, 'companion');
    assert.equal(store.setLoginSettings({ qqQrLogin: false }).qqQrLogin, false);
    store.setLoginSettings({ qqQrLogin: true });
});

test('内置 NapCat 免登录探测、扫码前等待提示、登录失败原因透传与取码', async t => {
    const { createCompanionQqLoginService } = require('../dist/services/qq-login/companion');
    const token = 'synthetic-bundled-token-0123456789abcdef';
    let loggedIn = false;
    let pluginReady = false;
    let scanStatus = 'waiting';
    let loginError = '当前账号(1704572955)已登录,无法重复登录';

    const server = http.createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const input = body ? JSON.parse(body) : {};
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/auth/login') {
            return res.end(JSON.stringify({ code: 0, data: { Credential: 'webui-cred-bundled' } }));
        }
        if (req.url.startsWith('/api/QQLogin/')) {
            assert.equal(req.headers.authorization, 'Bearer webui-cred-bundled');
            if (req.url === '/api/QQLogin/CheckLoginStatus') {
                return res.end(JSON.stringify({
                    code: 0,
                    data: {
                        isLogin: loggedIn,
                        status: scanStatus,
                        ...(loginError ? { loginError } : {}),
                    },
                }));
            }
            if (req.url === '/api/QQLogin/RefreshQRcode') return res.end(JSON.stringify({ code: 0 }));
            if (req.url === '/api/QQLogin/GetQQLoginQrcode') {
                return res.end(JSON.stringify({ code: 0, data: { qrcode: 'https://txz.qq.com/p?k=synthetic-bundled' } }));
            }
            if (req.url === '/api/QQLogin/GetQQLoginInfo') {
                return res.end(JSON.stringify({ code: 0, data: { uin: '10001', nick: '内置测试号' } }));
            }
            if (req.url === '/api/QQLogin/SetQuickLoginQQ') return res.end(JSON.stringify({ code: 0 }));
            if (req.url === '/api/QQLogin/RestartNapCat') return res.end(JSON.stringify({ code: 0 }));
        }
        if (req.url.startsWith('/plugin/qq-miniapp-openauth/api/')) {
            if (req.url.endsWith('/status')) {
                if (!loggedIn) {
                    res.statusCode = 503;
                    return res.end(JSON.stringify({ code: -1, message: 'OneBot context not available' }));
                }
                return res.end(JSON.stringify({ ok: true, ready: pluginReady }));
            }
            if (req.url.endsWith('/miniapp')) {
                assert.equal(input.appId, '1112386029');
                return res.end(JSON.stringify({ ok: true, code: 'synthetic-bundled-code', uin: '10001', nickname: '内置测试号' }));
            }
            if (req.url.endsWith('/logout')) {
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

    assert.equal(service.companionConfigSummary().local, true);
    const probeBefore = await service.probeCompanionStatus();
    assert.equal(probeBefore.ok, true);
    assert.equal(probeBefore.pluginLoaded, false);
    assert.match(probeBefore.message, /内置 NapCat 已就绪，等待扫码登录 QQ 后自动激活授权模块/);
    assert.equal(JSON.stringify(probeBefore).includes(token), false);

    const task = await service.createLoginTask();
    assert.equal(task.status, 'waiting_scan');
    assert.match(task.qrImage, /^data:image\/svg\+xml;base64,/);
    await assert.rejects(service.createLoginTask(), /内置 NapCat 正在进行其他扫码任务/);

    const failed = await service.queryLoginStatus(task.taskId);
    assert.equal(failed.status, 'waiting_scan');
    assert.equal(failed.loginError, '当前账号(1704572955)已登录,无法重复登录');

    loginError = '';
    scanStatus = 'scanned';
    const scanned = await service.queryLoginStatus(task.taskId);
    assert.equal(scanned.status, 'scanned');
    assert.equal(scanned.loginError, undefined);

    loggedIn = true;
    pluginReady = true;
    const confirmed = await service.queryLoginStatus(task.taskId);
    assert.equal(confirmed.status, 'confirmed');
    assert.equal(confirmed.qrImage, '');
    const probeAfter = await service.probeCompanionStatus();
    assert.equal(probeAfter.ok, true);
    assert.match(probeAfter.message, /内置 NapCat 与内置 OpenAuth 插件已就绪/);

    const code = await service.getMiniappCode(task.taskId);
    assert.equal(code.code, 'synthetic-bundled-code');
    await service.cancelLoginTask(task.taskId);
});

test('QQ 登录路由将登录失败原因透传给面板', async t => {
    const routes = new Map();
    const app = { use() {}, post(url, handler) { routes.set(url, handler); } };
    const panel = require('../dist/controllers/admin/panel-user-sessions');
    t.mock.method(panel, 'getPanelUserSession', id => ({ id, accountLimit: 4, allowedPlatforms: ['qq'] }));
    store.setLoginSettings({ qqQrLogin: true, qqQrMode: 'companion' });
    require('../dist/controllers/admin/qq-login-routes').mountQqLoginRoutes(app, {
        async createLoginTask() {
            return { taskId: 'gateway-private-id', status: 'waiting_scan', qrImage: 'synthetic', expiresAt: Date.now() + 10_000, loginError: '当前账号(1704572955)已登录,无法重复登录' };
        },
        async queryLoginStatus() {
            return { status: 'waiting_scan', qrImage: 'synthetic', expiresAt: Date.now() + 10_000, loginError: '当前账号(1704572955)已登录,无法重复登录' };
        },
        async getMiniappCode() { return { code: 'synthetic-code' }; },
        async cancelLoginTask() {},
    });
    const call = async (route, taskId) => {
        let reply;
        await routes.get(`/api/qq-login/tasks${  route}`)({ panelUser: { id: 'owner' }, headers: { 'x-admin-token': 'owner' }, params: { taskId } }, { json(data) { reply = data; } });
        return reply;
    };
    const created = await call('');
    assert.equal(created.ok, true);
    assert.equal(created.data.login_error, '当前账号(1704572955)已登录,无法重复登录');
    const status = await call('/:taskId/status', created.data.task_id);
    assert.equal(status.ok, true);
    assert.equal(status.data.login_error, '当前账号(1704572955)已登录,无法重复登录');
});
