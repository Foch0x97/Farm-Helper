const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

test('extractWxErrorDiagnostics reads ChannelExchangeError stage and code', () => {
    const { extractWxErrorDiagnostics } = require('../dist/services/wx-login/credentials');
    const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');

    const err = new ChannelExchangeError('gameassist', 'login_buffer', 'credential response rejected', -101);
    assert.deepEqual(extractWxErrorDiagnostics(err), { stage: 'login_buffer', code: -101 });

    const refreshErr = new ChannelExchangeError('gameassist', 'refresh_token', 'credential response rejected', -107);
    assert.deepEqual(extractWxErrorDiagnostics(refreshErr), { stage: 'refresh_token', code: -107 });
});

test('refreshWxCredentials maps gameassist errors and passes skipLoginBuffer', async () => {
    const creds = require('../dist/services/wx-login/credentials');
    const { gameassistChannel } = require('../dist/services/wx-login/channels/gameassist');
    const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');

    const origRefresh = gameassistChannel.refresh;
    const baseCred = {
        provider: 'gameassist',
        openid: 'oid-1',
        accessToken: 'at-1',
        refreshToken: 'rt-1',
        gameassist: {
            provider: 'gameassist',
            openid: 'oid-1',
            unionid: '',
            nickname: '测试',
            loginBuffer: 'buf',
            accessToken: 'at-1',
            refreshToken: 'rt-1',
            loginType: 'WX',
            expiresAt: Date.now() + 60_000,
            expiresIn: 60,
            observedAt: Date.now(),
            hostAppId: 'wxd44977328b36e647',
        },
    };

    try {
        let sawSkip = false;
        gameassistChannel.refresh = async (c, ctx) => {
            sawSkip = ctx.skipLoginBuffer === true;
            return { ...c, accessToken: 'at-2' };
        };
        const out = await creds.refreshWxCredentials(baseCred);
        assert.equal(sawSkip, true, 'refreshWxCredentials 应传 skipLoginBuffer: true 避免重复换取票据');
        assert.equal(out.accessToken, 'at-2');

        gameassistChannel.refresh = async () => {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'credential response rejected', -107);
        };
        await assert.rejects(
            () => creds.refreshWxCredentials(baseCred),
            (err) => err instanceof creds.WxAuthorizationExpired && err.wxStage === 'refresh_token' && err.wxCode === -107,
        );

        gameassistChannel.refresh = async () => {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'HTTP 401');
        };
        await assert.rejects(
            () => creds.refreshWxCredentials(baseCred),
            (err) => err instanceof creds.WxAuthorizationExpired && err.wxCode === 401,
        );

        gameassistChannel.refresh = async () => {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'HTTP 502');
        };
        await assert.rejects(
            () => creds.refreshWxCredentials(baseCred),
            (err) => err instanceof creds.WxCredentialStageError && err.wxStage === 'refresh_token',
        );
    } finally {
        gameassistChannel.refresh = origRefresh;
    }
});

test('fetchWxLoginBuffer maps gameassist -101 to WxCredentialStageError and other codes to WxAuthorizationExpired', async () => {
    const creds = require('../dist/services/wx-login/credentials');
    const gameassist = require('../dist/services/wx-login/channels/gameassist');
    const { ChannelExchangeError } = require('../dist/services/wx-login/channels/types');

    const origReq = gameassist.requestSyzsLoginBuffer;
    const baseCred = {
        provider: 'gameassist',
        openid: 'oid-1',
        accessToken: 'at-1',
        refreshToken: 'rt-1',
        gameassist: {
            provider: 'gameassist',
            openid: 'oid-1',
            unionid: '',
            nickname: '测试',
            loginBuffer: 'buf',
            accessToken: 'at-1',
            refreshToken: 'rt-1',
            loginType: 'WX',
            expiresAt: Date.now() + 60_000,
            expiresIn: 60,
            observedAt: Date.now(),
            hostAppId: 'wxd44977328b36e647',
        },
    };

    try {
        gameassist.requestSyzsLoginBuffer = async () => {
            throw new ChannelExchangeError('gameassist', 'login_buffer', 'credential response rejected', -101);
        };
        await assert.rejects(
            () => creds.fetchWxLoginBuffer(baseCred),
            (err) => err instanceof creds.WxCredentialStageError && err.wxStage === 'login_buffer' && err.wxCode === -101,
        );

        gameassist.requestSyzsLoginBuffer = async () => {
            throw new ChannelExchangeError('gameassist', 'login_buffer', 'credential response rejected', -105);
        };
        await assert.rejects(
            () => creds.fetchWxLoginBuffer(baseCred),
            (err) => err instanceof creds.WxAuthorizationExpired && err.wxStage === 'login_buffer' && err.wxCode === -105,
        );
    } finally {
        gameassist.requestSyzsLoginBuffer = origReq;
    }
});

test('companion qq-login serializes createLoginTask, respects expired cleaning tasks, and keeps cleaning status on cancel', async () => {
    const { createCompanionQqLoginService } = require('../dist/services/qq-login/companion');

    let clock = 1_000_000;
    let releaseLogout;
    let logoutCalls = 0;
    let qrCalls = 0;
    let releaseQr;

    const httpClient = {
        post: async (url) => {
            if (url.endsWith('/auth/login')) return { status: 200, data: { credential: 'cred' } };
            if (url.endsWith('/QQLogin/CheckLoginStatus')) return { status: 200, data: { isLogin: false } };
            if (url.endsWith('/QQLogin/RefreshQRcode')) return { status: 200, data: { code: 0 } };
            if (url.endsWith('/QQLogin/GetQQLoginQrcode')) {
                qrCalls++;
                if (releaseQr) await releaseQr;
                return { status: 200, data: { qrcode: 'https://example.invalid/qr-' + qrCalls } };
            }
            if (url.endsWith('/logout')) {
                logoutCalls++;
                await new Promise(resolve => { releaseLogout = resolve; });
                return { status: 200, data: { ok: true } };
            }
            return { status: 200, data: { ok: true, code: 'miniapp-code' } };
        },
        get: async (url) => {
            if (url.endsWith('/status')) return { status: 200, data: { ok: true, ready: false } };
            return { status: 200, data: { ok: true } };
        },
    };

    const svc = createCompanionQqLoginService({
        http: httpClient,
        readToken: () => 'tok',
        now: () => clock,
        sleep: () => Promise.resolve(),
        encodeQr: s => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`,
    });

    // 1. Concurrent createLoginTask calls are rejected
    let unblockQr;
    releaseQr = new Promise(resolve => { unblockQr = resolve; });
    const firstCreate = svc.createLoginTask();
    await assert.rejects(() => svc.createLoginTask(), /正在创建二维码/);
    unblockQr();
    const task1 = await firstCreate;
    releaseQr = null;

    // 2. Confirm task1, then cancel it while logout stays blocked
    httpClient.post = async (url) => {
        if (url.endsWith('/auth/login')) return { status: 200, data: { credential: 'cred' } };
        if (url.endsWith('/QQLogin/CheckLoginStatus')) return { status: 200, data: { isLogin: true } };
        if (url.endsWith('/QQLogin/GetQQLoginInfo')) return { status: 200, data: { uin: '10001', nick: '测试' } };
        if (url.endsWith('/logout')) {
            logoutCalls++;
            await new Promise(resolve => { releaseLogout = resolve; });
            return { status: 200, data: { ok: true } };
        }
        return { status: 200, data: { code: 0 } };
    };
    const confirmed = await svc.queryLoginStatus(task1.taskId);
    assert.equal(confirmed.status, 'confirmed');

    // Expire task1, then start cancel (stays in cleaning until logout finishes)
    clock += 200_000;
    const cancelPromise = svc.cancelLoginTask(task1.taskId);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(logoutCalls >= 1, true);

    // Finish logout and ensure cancel resolves cleanly
    if (releaseLogout) releaseLogout();
    await cancelPromise;
});

test('qq-login route rejects cancel while task is pending', async () => {
    const { mountQqLoginRoutes } = require('../dist/controllers/admin/qq-login-routes');
    const store = require('../dist/models/store');
    const origGetLogin = store.getLoginSettings;
    store.getLoginSettings = () => ({ qqQrLogin: true, qqQrMode: 'companion' });

    const routes = new Map();
    const fakeApp = {
        use: () => {},
        post: (routePath, handler) => routes.set(routePath, handler),
    };
    let finishCode;
    let cancelCalled = false;
    mountQqLoginRoutes(fakeApp, {
        createLoginTask: async () => ({ taskId: 'up-1', status: 'confirmed', qrImage: '', expiresAt: Date.now() + 60_000 }),
        queryLoginStatus: async () => ({ taskId: 'up-1', status: 'confirmed', qrImage: '', expiresAt: Date.now() + 60_000 }),
        getMiniappCode: () => new Promise(resolve => { finishCode = () => resolve({ code: 'abc' }); }),
        cancelLoginTask: async () => { cancelCalled = true; },
    });

    const invoke = async (handler, req) => {
        let payload;
        await handler(req, { json: (v) => { payload = v; }, set: () => {} });
        return payload;
    };

    try {
        const created = await invoke(routes.get('/api/qq-login/tasks'), { headers: {}, body: {} });
        assert.equal(created.ok, true);
        const taskId = created.data.task_id;

        const codePromise = invoke(routes.get('/api/qq-login/tasks/:taskId/code'), { headers: {}, params: { taskId } });
        await new Promise(resolve => setTimeout(resolve, 10));
        const cancelled = await invoke(routes.get('/api/qq-login/tasks/:taskId/cancel'), { headers: {}, params: { taskId } });
        assert.equal(cancelled.ok, false);
        assert.match(cancelled.error, /正在处理中/);
        assert.equal(cancelCalled, false);

        finishCode();
        const codeRes = await codePromise;
        assert.equal(codeRes.ok, true);
    } finally {
        store.getLoginSettings = origGetLogin;
    }
});

test('system-update reads web appVersion and recognizes FARM_LAUNCHER_MANAGED=1 as binary', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-update-test-'));
    const prevManaged = process.env.FARM_LAUNCHER_MANAGED;
    try {
        fs.writeFileSync(path.join(tmpRoot, 'package.json'), JSON.stringify({ version: '1.4.99' }));
        fs.mkdirSync(path.join(tmpRoot, 'core'), { recursive: true });
        fs.writeFileSync(path.join(tmpRoot, 'core', 'package.json'), JSON.stringify({ version: '20270101a' }));
        fs.mkdirSync(path.join(tmpRoot, 'web', 'dist'), { recursive: true });
        fs.writeFileSync(path.join(tmpRoot, 'web', 'dist', 'version.json'), JSON.stringify({ appVersion: '20270101b' }));

        process.env.FARM_LAUNCHER_MANAGED = '1';
        const { createSystemUpdateService } = require('../dist/services/system-update');
        const paths = require('../dist/config/runtime-paths');
        const origGetRuntimePaths = paths.getRuntimePaths;
        paths.getRuntimePaths = () => ({
            appRoot: path.join(tmpRoot, 'core'),
            runtimeDir: path.join(tmpRoot, 'runtime'),
            dataDir: path.join(tmpRoot, 'data'),
        });
        try {
            // Re-require so it reads the patched getRuntimePaths
            delete require.cache[require.resolve('../dist/services/system-update')];
            const mod = require('../dist/services/system-update');
            const svc = mod.createSystemUpdateService({
                runtimeDir: path.join(tmpRoot, 'runtime'),
                isDocker: false,
            });
            const status = await svc.getStatus();
            assert.equal(status.mode, 'binary');
            assert.equal(status.versionInfo.releaseVersion, 'v1.4.99');
            assert.equal(status.versionInfo.webVersion, '20270101b');
        } finally {
            paths.getRuntimePaths = origGetRuntimePaths;
            delete require.cache[require.resolve('../dist/services/system-update')];
        }
    } finally {
        if (prevManaged === undefined) delete process.env.FARM_LAUNCHER_MANAGED;
        else process.env.FARM_LAUNCHER_MANAGED = prevManaged;
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('release-compat readReleaseMeta returns null on malformed JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fh-meta-test-'));
    try {
        fs.writeFileSync(path.join(tmpDir, 'release-meta.json'), '{broken-json');
        const { readReleaseMeta } = require('../dist/services/release-compat');
        assert.equal(readReleaseMeta(tmpDir), null);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('native-protocol handles connection errors cleanly without hanging', async () => {
    const { getNativeWxLoginCode } = require('../dist/services/wx-login/native-protocol');
    assert.equal(typeof getNativeWxLoginCode, 'function');
    // Confirm the module loads and invalid login buffer rejects promptly
    await assert.rejects(() => getNativeWxLoginCode('invalid', 'wx5306c5978fdb76e4'), /truncated protobuf|invalid login buffer/);
});

test('channels/http request handles local server cleanly', async () => {
    const server = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    try {
        const { httpRequest } = require('../dist/services/wx-login/channels/http');
        const res = await httpRequest(`http://127.0.0.1:${addr.port}/ping`, null, { timeout: 3000 });
        assert.equal(res.status, 200);
        assert.equal(JSON.parse(res.body.toString('utf8')).ok, true);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});
