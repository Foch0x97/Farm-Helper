const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { MultiChannelLoginService } = require('../dist/services/wx-login/multi-channel');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const {
    subscribeOpener,
    APPSTORE_SUBSCRIBE_URL,
    YYB_CLIENT_UA,
    YYB_QR_REFERER,
    WEIXIN_REFERER,
    APPSTORE_APP_ID,
} = require('../dist/services/wx-login/channels/appstore');
const {
    appstoreQimeiMinter,
    isPcQimei36,
    openAppstoreSubscribe,
    openSyzsSubscribe,
} = require('../dist/services/wx-login/channels/appstore-device');
const { WebSocketServer } = require('ws');
const {
    gameassistChannel,
    SYZS_SUBSCRIBE_URL,
    SYZS_CLIENT_UA,
    SYZS_QR_REFERER,
    SYZS_AUTH_REFERER,
} = require('../dist/services/wx-login/channels/gameassist');
const {
    SYZS_ACCESS_KEY,
    SYZS_AUTH_ACCESS_KEY,
    SYZS_AUTH_BUSINESS_ID,
    SYZS_BUSINESS_ID,
    signBody,
} = require('../dist/services/wx-login/channels/credentials');
const { resetDeviceIdentityCache } = require('../dist/services/wx-login/channels/device-identity');
const { pcBytes } = require('../dist/services/wx-login/pcmgr');

const FAKE_JPEG = Buffer.from([0xFF, 0xD8, ...Array.from({length: 120}).fill(0x11)]);

function makeLoginBuffer(hostAppId = APPSTORE_APP_ID) {
    return Buffer.concat([
        pcBytes(1, Buffer.from('synthetic-ticket')),
        pcBytes(2, Buffer.from('synthetic-device')),
        pcBytes(3, Buffer.from(hostAppId)),
    ]).toString('base64');
}

test('手游助手仅确认登录而未轮换凭据或返回有效期时，不延后原刷新计划', async t => {
    const loginBuffer = makeLoginBuffer();
    mockFetch(t, async url => ({ status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(JSON.stringify(
        new URL(url).pathname === '/v3/syzs_refresh_token' ? { code: 0 } : { code: 0, extInfo: { listS: { login_buffer: { value: [loginBuffer] } } } },
    )) }));
    const original = { openid: 'test-openid', accessToken: 'test-access', refreshToken: 'test-refresh', loginType: 'WX', expiresIn: 7200, expiresAt: 1797000000000, observedAt: 1796992800000 };
    let rotated = 0;
    const result = await gameassistChannel.refresh(original, { jar: new CookieJar(), state: '', timeoutMs: 1000, onRotated: () => { rotated++; } });
    assert.equal(result.expiresAt, original.expiresAt);
    assert.equal(result.observedAt, original.observedAt);
    assert.equal(result.loginBuffer, loginBuffer);
    assert.equal(rotated, 0);
});

function withIsolatedIdentity(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-wx-id-'));
    const prevEnv = process.env.WX_DEVICE_IDENTITY_FILE;
    process.env.WX_DEVICE_IDENTITY_FILE = path.join(dir, 'wx-device-identity.json');
    resetDeviceIdentityCache();
    t.after(() => {
        if (prevEnv === undefined) delete process.env.WX_DEVICE_IDENTITY_FILE;
        else process.env.WX_DEVICE_IDENTITY_FILE = prevEnv;
        resetDeviceIdentityCache();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    return process.env.WX_DEVICE_IDENTITY_FILE;
}

function mockFetch(t, handler) {
    const original = globalThis.fetch;
    globalThis.fetch = handler;
    t.after(() => { globalThis.fetch = original; });
}

function stubQimeiMinter(t, qimei36 = '11223344556677889900aabb3000ccddeeff') {
    const original = appstoreQimeiMinter.current;
    const minted = [];
    appstoreQimeiMinter.current = async (guid) => {
        minted.push({ guid, qimei36 });
        return { guid, qimei36 };
    };
    t.after(() => { appstoreQimeiMinter.current = original; });
    return minted;
}

function stubSubscribeOpener(t, onOpen) {
    const original = subscribeOpener.current;
    const handles = [];
    subscribeOpener.current = async (url, guid, ua, timeoutMs, provider, qimei36) => {
        let open = true;
        const handle = {
            url,
            guid,
            ua,
            provider,
            qimei36,
            closedCount: 0,
            isOpen: () => open,
            close: () => {
                if (open) handle.closedCount++;
                open = false;
            },
            drop: () => { open = false; },
        };
        handles.push(handle);
        if (onOpen) await onOpen(handle);
        return handle;
    };
    t.after(() => { subscribeOpener.current = original; });
    return handles;
}

test('CookieJar prefers specific host cookies over parent domain placeholders and isolates open.weixin.qq.com', () => {
    const jar = new CookieJar();
    jar.set('qq.com', 'openid', '', 'qq.com');
    jar.set('qq.com', 'guid', 'abc123', 'qq.com');
    jar.set('open.weixin.qq.com', 'wx_session', 'wx-only');
    jar.set('yybadaccess.3g.qq.com', 'openid', 'real-openid');

    assert.equal(jar.get('yybadaccess.3g.qq.com', 'openid'), 'real-openid');
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'guid'), 'abc123');
    assert.equal(jar.get('yybadaccess.3g.qq.com', 'wx_session'), undefined);
    const header = jar.header('https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth');
    assert.ok(header.includes('guid=abc123'));
    assert.ok(!header.includes('wx_session=wx-only'));
});

test('Appstore QR mints PC qimei36, keeps /pcyyb/subscribe alive across pcyyb_oauth callback, and isolates cookies', async t => {
    withIsolatedIdentity(t);
    const minted = stubQimeiMinter(t);
    const subs = stubSubscribeOpener(t);

    const calls = [];
    let wsOpenDuringCallback = false;
    const loginBuffer = makeLoginBuffer(APPSTORE_APP_ID);
    mockFetch(t, async (url, init = {}) => {
        const parsed = new URL(String(url));
        const headers = new Headers(init.headers);
        calls.push({ url: parsed, headers, method: init.method || 'GET', body: init.body });

        if (parsed.hostname === 'open.weixin.qq.com' && parsed.pathname === '/connect/qrconnect') {
            const resHeaders = new Headers();
            resHeaders.append('set-cookie', 'wx_page_cookie=should-not-leak; Path=/');
            return {
                status: 200,
                headers: resHeaders,
                arrayBuffer: async () => Buffer.from('<img src="/connect/qrcode/test-uuid-yyb">'),
            };
        }
        if (parsed.pathname === '/connect/qrcode/test-uuid-yyb') {
            return { status: 200, headers: new Headers(), arrayBuffer: async () => FAKE_JPEG };
        }
        if (parsed.hostname === 'lp.open.weixin.qq.com') {
            const hasLast = parsed.searchParams.get('last');
            const body = hasLast === '404'
                ? "window.wx_errcode=405;window.wx_code='synthetic-yyb-code';"
                : 'window.wx_errcode=404;';
            return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(body) };
        }
        if (parsed.pathname === '/pc_yyb/pcyyb_oauth') {
            wsOpenDuringCallback = subs.some(s => s.isOpen());
            const resHeaders = new Headers({ location: 'https://pc.yyb.qq.com/should-not-follow-403' });
            resHeaders.append('set-cookie', 'openid=oYybReal; Path=/');
            resHeaders.append('set-cookie', 'accesstoken=1_access_yyb; Path=/');
            resHeaders.append('set-cookie', 'refreshtoken=1_refresh_yyb; Path=/');
            resHeaders.append('set-cookie', 'logintype=WX; Path=/');
            resHeaders.append('set-cookie', 'expires_in=7200; Path=/');
            return { status: 302, headers: resHeaders, arrayBuffer: async () => Buffer.alloc(0) };
        }
        if (parsed.pathname === '/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth') {
            return {
                status: 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [loginBuffer] } } } })),
            };
        }
        if (parsed.pathname === '/pc_yyb/pcyyb_get_user_info') {
            return {
                status: 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify({ code: 0, nick_name: '应用宝玩家' })),
            };
        }
        throw new Error(`unexpected fetch: ${url}`);
    });

    const service = new MultiChannelLoginService();
    const { session } = await service.createQrSession('yyb');
    assert.equal(minted.length, 1);
    assert.equal(subs.length, 1);
    assert.equal(subs[0].url, APPSTORE_SUBSCRIBE_URL);
    assert.equal(subs[0].isOpen(), true);
    assert.match(subs[0].guid, /^[0-9a-f]{32}$/);
    assert.equal(subs[0].qimei36, minted[0].qimei36);
    assert.equal(session.oauthState, subs[0].guid);

    const qrPageCall = calls[0];
    assert.equal(qrPageCall.headers.get('user-agent'), YYB_CLIENT_UA);
    assert.equal(qrPageCall.headers.get('referer'), YYB_QR_REFERER);
    assert.equal(qrPageCall.url.searchParams.get('state'), subs[0].guid);
    assert.equal(qrPageCall.headers.get('cookie'), null);

    assert.equal(await service.poll(session), 'scanned');
    assert.equal(calls.at(-1).url.searchParams.get('last'), null);
    assert.equal(await service.poll(session), 'authorized');
    assert.equal(calls.at(-1).url.searchParams.get('last'), '404');
    assert.equal(calls.at(-1).headers.get('referer'), WEIXIN_REFERER);

    const confirmed = await service.confirm(session);
    assert.equal(wsOpenDuringCallback, true);
    assert.equal(subs[0].isOpen(), false);
    assert.equal(subs[0].closedCount, 1);
    assert.equal(confirmed.openid, 'oYybReal');
    assert.equal(confirmed.loginBuffer, loginBuffer);
    assert.equal(session.nickname, '应用宝玩家');
    assert.equal(session.credentials.provider, 'yyb');

    const callbackCall = calls.find(c => c.url.pathname === '/pc_yyb/pcyyb_oauth');
    assert.equal(callbackCall.headers.get('user-agent'), YYB_CLIENT_UA);
    assert.equal(callbackCall.headers.get('referer'), WEIXIN_REFERER);
    assert.equal(callbackCall.headers.get('ual-access-guid'), null);
    const cbCookie = callbackCall.headers.get('cookie') || '';
    assert.ok(cbCookie.includes(`guid=${subs[0].guid}`));
    assert.ok(cbCookie.includes('qimei36='));
    assert.ok(!cbCookie.includes('wx_page_cookie'));
    // Must not follow the 302 landing page once tokens are already in Set-Cookie.
    assert.ok(!calls.some(c => c.url.pathname.includes('should-not-follow')));

    // Repeated confirm is idempotent and never replays OAuth code.
    const countBefore = calls.length;
    assert.deepEqual(await service.confirm(session), confirmed);
    assert.equal(calls.length, countBefore);
});

test('Appstore 403 -107 reconnects dropped keepAlive, clears one-time oauthCode, and closes socket', async t => {
    withIsolatedIdentity(t);
    stubQimeiMinter(t);
    const subs = stubSubscribeOpener(t);
    let callbackCalls = 0;
    let wsOpenAtCallback = false;
    mockFetch(t, async url => {
        const parsed = new URL(String(url));
        if (parsed.pathname === '/pc_yyb/pcyyb_oauth') {
            callbackCalls++;
            wsOpenAtCallback = subs.some(s => s.isOpen());
            return {
                status: 403,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify({ code: -107, msg: 'RC_NO_AUTH_ERR' })),
            };
        }
        throw new Error(`unexpected fetch: ${url}`);
    });

    const service = new MultiChannelLoginService();
    const session = { channel: 'yyb', cookies: new Map(), jar: new CookieJar(), uuid: 'u', oauthState: 'a'.repeat(32), oauthCode: 'one-time-code' };
    await assert.rejects(() => service.confirm(session), err => {
        assert.match(err.message, /HTTP 403/);
        assert.match(err.message, /-107/);
        assert.match(err.message, /本次登录未完成/);
        assert.doesNotMatch(err.message, /wx-import-identity\.cjs/);
        return true;
    });
    assert.equal(subs.length, 1);
    assert.equal(wsOpenAtCallback, true);
    assert.equal(subs[0].isOpen(), false);
    assert.equal(session.oauthCode, undefined);
    await assert.rejects(() => service.confirm(session), /请先扫码/);
    assert.equal(callbackCalls, 1);
});

test('GameAssist keeps /syzs/subscribe PING alive across syzs_oauth callback, reconnects if dropped, and supports v3 login_buffer/refresh', async t => {
    withIsolatedIdentity(t);
    const minted = stubQimeiMinter(t);
    const subs = stubSubscribeOpener(t);

    const calls = [];
    let wsOpenDuringCallback = false;
    const loginBuffer = makeLoginBuffer(APPSTORE_APP_ID);
    mockFetch(t, async (url, init = {}) => {
        const parsed = new URL(String(url));
        const headers = new Headers(init.headers);
        calls.push({ url: parsed, headers, method: init.method || 'GET', body: init.body });

        if (parsed.pathname === '/connect/qrconnect') {
            return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from('<img src="/connect/qrcode/test-uuid-syzs">') };
        }
        if (parsed.pathname === '/connect/qrcode/test-uuid-syzs') {
            return { status: 200, headers: new Headers(), arrayBuffer: async () => FAKE_JPEG };
        }
        if (parsed.pathname === '/syzslogin/syzs_oauth') {
            wsOpenDuringCallback = subs.some(s => s.url === SYZS_SUBSCRIBE_URL && s.isOpen());
            const resHeaders = new Headers({ location: 'https://pc.syzs.qq.com/login_result.html' });
            resHeaders.append('set-cookie', 'openid=oSyzsReal; Domain=.qq.com; Path=/');
            resHeaders.append('set-cookie', 'accesstoken=1_access_syzs; Domain=.qq.com; Path=/');
            resHeaders.append('set-cookie', 'refreshtoken=1_refresh_syzs; Domain=.qq.com; Path=/');
            resHeaders.append('set-cookie', 'logintype=wx; Domain=.qq.com; Path=/');
            resHeaders.append('set-cookie', 'scope=snsapi_login%2Csnsapi_runtime_pcsdk; Domain=.qq.com; Path=/');
            resHeaders.append('set-cookie', 'expires_in=7200; Domain=.qq.com; Path=/');
            return { status: 302, headers: resHeaders, arrayBuffer: async () => Buffer.alloc(0) };
        }
        if (parsed.pathname === '/v3/syzs_get_wx_login_buffer_auth') {
            const body = String(init.body || '');
            const ts = headers.get('ual-access-timestamp');
            const nonce = headers.get('ual-access-nonce');
            assert.equal(headers.get('ual-access-businessid'), SYZS_AUTH_BUSINESS_ID);
            assert.equal(headers.get('ual-access-signature'), signBody(body, nonce, ts, SYZS_AUTH_ACCESS_KEY));
            assert.equal(JSON.parse(body).extInfo.listI.user_type.value[0], 1);
            return {
                status: 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify({ code: 0, extInfo: { listS: { login_buffer: { value: [loginBuffer] } } } })),
            };
        }
        if (parsed.pathname === '/v3/syzs_refresh_token') {
            const body = String(init.body || '');
            const ts = headers.get('ual-access-timestamp');
            const nonce = headers.get('ual-access-nonce');
            assert.equal(headers.get('ual-access-businessid'), SYZS_BUSINESS_ID);
            assert.equal(headers.get('ual-access-signature'), signBody(body, nonce, ts, SYZS_ACCESS_KEY));
            assert.equal(JSON.parse(body).userInfo.loginType, 'WX');
            return {
                status: 200,
                headers: new Headers(),
                arrayBuffer: async () => Buffer.from(JSON.stringify({ code: 0, userInfo: { expiresIn: '7200', loginType: 'WX' } })),
            };
        }
        throw new Error(`unexpected fetch: ${url}`);
    });

    const service = new MultiChannelLoginService();
    const { session } = await service.createQrSession('gameassist');
    assert.equal(minted.length, 1);
    assert.equal(subs.length, 1);
    assert.equal(subs[0].url, SYZS_SUBSCRIBE_URL);
    assert.equal(subs[0].isOpen(), true);
    assert.match(subs[0].guid, /^[0-9a-f]{32}$/);
    assert.equal(subs[0].qimei36, minted[0].qimei36);
    assert.match(session.oauthState, /^\d{1,2}\.\d{14}$/);
    assert.equal(calls[0].headers.get('user-agent'), SYZS_CLIENT_UA);
    assert.equal(calls[0].headers.get('referer'), SYZS_QR_REFERER);
    assert.equal(calls[0].headers.get('cookie'), null);

    // Simulate transient drop before confirm -> exchange must reconnect /syzs/subscribe automatically.
    subs[0].drop();
    session.oauthCode = 'synthetic-syzs-code';
    const confirmed = await service.confirm(session);
    assert.equal(subs.length, 2);
    assert.equal(subs[1].url, SYZS_SUBSCRIBE_URL);
    assert.equal(subs[1].guid, subs[0].guid);
    assert.equal(subs[1].qimei36, subs[0].qimei36);
    assert.equal(wsOpenDuringCallback, true);
    assert.equal(subs[1].isOpen(), false);
    assert.equal(confirmed.openid, 'oSyzsReal');
    assert.equal(confirmed.loginBuffer, loginBuffer);
    assert.equal(session.credentials.provider, 'gameassist');
    assert.equal(session.credentials.gameassist.loginType, 'WX');

    const cbCall = calls.find(c => c.url.pathname === '/syzslogin/syzs_oauth');
    assert.equal(cbCall.headers.get('user-agent'), SYZS_CLIENT_UA);
    assert.equal(cbCall.headers.get('referer'), SYZS_AUTH_REFERER);
    assert.equal(cbCall.url.searchParams.get('state'), session.oauthState);
    const cbCookie = cbCall.headers.get('cookie') || '';
    assert.ok(cbCookie.includes(`guid=${subs[0].guid}`));
    assert.ok(cbCookie.includes(`syzs_guid=${subs[0].guid}`));
    assert.ok(cbCookie.includes(`pcyyb_guid=${subs[0].guid}`));
    assert.ok(cbCookie.includes(`qimei36=${subs[0].qimei36}`));

    const refreshed = await gameassistChannel.refresh(session.credentials.gameassist, { jar: new CookieJar(), state: '', timeoutMs: 5000 });
    assert.equal(refreshed.loginBuffer, loginBuffer);
    assert.equal(refreshed.loginType, 'WX');
});

test('应用宝和手游助手合法 JSON/HTML 回调可完成换buffer，不重放OAuth或丢掉昵称', async t => {
    for (const channel of ['yyb', 'gameassist']) await t.test(channel, async t => {
        withIsolatedIdentity(t);
        stubQimeiMinter(t);
        const subs = stubSubscribeOpener(t), calls = [];
        const loginBuffer = makeLoginBuffer();
        mockFetch(t, async url => {
            const parsed = new URL(String(url)); calls.push(parsed.pathname);
            if (parsed.pathname.endsWith('_oauth')) {
                const payload = channel === 'yyb'
                    ? JSON.stringify({ code: 0, userInfo: { openId: 'test-openid', accessToken: 'test-access', refreshToken: 'test-refresh', nickname: '测试昵称', expiresIn: 600, scope: 'snsapi_runtime_pcsdk' } })
                    : 'setCookie("openid", "test-openid");setCookie("accesstoken", "test-access");setCookie("nickname", "测试昵称");';
                return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(payload) };
            }
            if (parsed.pathname.endsWith('get_wx_login_buffer_auth'))
                return { status: 200, headers: new Headers(), arrayBuffer: async () => Buffer.from(JSON.stringify({ code: 0, ext_info: { list_s: { login_buffer: { value: [loginBuffer] } } } })) };
            throw new Error('Unexpected test request');
        });
        const session = { channel, cookies: new Map(), jar: new CookieJar(), uuid: 'test-uuid', oauthState: channel === 'yyb' ? 'a'.repeat(32) : '23.5', oauthCode: 'one-time-code' };
        const service = new MultiChannelLoginService();
        assert.equal((await service.confirm(session)).loginBuffer, loginBuffer);
        assert.equal(session.nickname, '测试昵称');
        assert.equal(calls.length, 2);
        assert.equal(subs[0].isOpen(), false);
        await service.confirm(session);
        assert.equal(calls.length, 2);
    });
});

test('isPcQimei36 仅接受 PC 3000 型并拒绝旧拉黑共享值', () => {
    assert.equal(isPcQimei36('11223344556677889900aabb3000ccddeeff'), true);
    assert.equal(isPcQimei36('40c13e04ccc4ffd286e095a9300015718618'), false);
    assert.equal(isPcQimei36('11223344556677889900aabb1000ccddeeff'), false);
    assert.equal(isPcQimei36('short'), false);
});

test('openAppstoreSubscribe 按 type=1 -> ack -> PING(type=2) + type=5 -> PONG 完成设备登记', async t => {
    const guid = '0123456789abcdef0123456789abcdef';
    const qimei36 = '11223344556677889900aabb3000ccddeeff';
    const seen = { cookie: '', ua: '', texts: [], pings: [] };
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise(resolve => wss.once('listening', resolve));
    t.after(() => new Promise(resolve => wss.close(resolve)));

    wss.on('connection', (ws, req) => {
        seen.cookie = String(req.headers.cookie || '');
        seen.ua = String(req.headers['user-agent'] || '');
        ws.on('message', (data) => {
            const parsed = JSON.parse(data.toString('utf8'));
            seen.texts.push(parsed);
            if (parsed.type === 1) {
                ws.send(JSON.stringify({ Ret: 0, Msg: 'ok' }));
            }
        });
        ws.on('ping', (data) => {
            seen.pings.push(JSON.parse(data.toString('utf8')));
            ws.pong(data);
        });
    });

    const port = wss.address().port;
    const handle = await openAppstoreSubscribe(`ws://127.0.0.1:${port}/pcyyb/subscribe`, guid, qimei36, YYB_CLIENT_UA, 5000, { keepAliveIntervalMs: 0 });
    t.after(() => handle.close());
    assert.equal(handle.isOpen(), true);
    assert.equal(seen.cookie, `guid=${guid}; qimei36=${qimei36}`);
    assert.equal(seen.ua, YYB_CLIENT_UA);
    assert.deepEqual(seen.texts[0], { guid, type: 1, qimei36 });
    assert.deepEqual(seen.pings[0], { guid, type: 2 });
    // Wait briefly so the type=5 attribute frame sent right after ping arrives on the server.
    const deadline = Date.now() + 1000;
    while (seen.texts.length < 2 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(seen.texts[1].type, 5);
    assert.equal(seen.texts[1].guid, guid);
    assert.equal(seen.texts[1].attr.env_info.qimei, qimei36);
    handle.close();
    assert.equal(handle.isOpen(), false);
});

test('openSyzsSubscribe 按 type=1 -> ack -> PING(type=2) + type=5(手游助手画像) -> PONG 完成设备登记', async t => {
    const guid = 'fedcba9876543210fedcba9876543210';
    const qimei36 = '00112233445566778899aabbccddeeff0011';
    const seen = { cookie: '', ua: '', texts: [], pings: [] };
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise(resolve => wss.once('listening', resolve));
    t.after(() => new Promise(resolve => wss.close(resolve)));

    wss.on('connection', (ws, req) => {
        seen.cookie = String(req.headers.cookie || '');
        seen.ua = String(req.headers['user-agent'] || '');
        ws.on('message', (data) => {
            const parsed = JSON.parse(data.toString('utf8'));
            seen.texts.push(parsed);
            if (parsed.type === 1) {
                ws.send(JSON.stringify({ Ret: 0, Msg: 'ok' }));
            }
        });
        ws.on('ping', (data) => {
            seen.pings.push(JSON.parse(data.toString('utf8')));
            ws.pong(data);
        });
    });

    const port = wss.address().port;
    const handle = await openSyzsSubscribe(`ws://127.0.0.1:${port}/syzs/subscribe`, guid, qimei36, SYZS_CLIENT_UA, 5000, { keepAliveIntervalMs: 0 });
    t.after(() => handle.close());
    assert.equal(handle.isOpen(), true);
    assert.equal(seen.cookie, `guid=${guid}; qimei36=${qimei36}`);
    assert.equal(seen.ua, SYZS_CLIENT_UA);
    assert.deepEqual(seen.texts[0], { guid, type: 1, qimei36 });
    assert.deepEqual(seen.pings[0], { guid, type: 2 });
    const deadline = Date.now() + 1000;
    while (seen.texts.length < 2 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(seen.texts[1].type, 5);
    assert.equal(seen.texts[1].guid, guid);
    assert.equal(seen.texts[1].attr.env_info.androws_version, '6.10.7110.578');
    assert.equal(seen.texts[1].attr.env_info.qimei, qimei36);
    handle.close();
    assert.equal(handle.isOpen(), false);
});
