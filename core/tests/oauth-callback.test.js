const test = require('node:test');
const assert = require('node:assert/strict');
const { readCallbackCredential, exchangeCallback } = require('../dist/services/wx-login/channels/oauth-callback');
const { CookieJar } = require('../dist/services/wx-login/channels/http');
const at = 1797000000000;
const valid = { openId: 'test-openid', accessToken: 'test-access', refreshToken: 'test-refresh', scope: 'snsapi_login,snsapi_runtime_pcsdk', nickname: '测试', expiresIn: 120 };
const json = value => Buffer.from(JSON.stringify(value));

test('两个渠道共用合法 JSON、Cookie 和页面固定 Cookie 赋值解析，保留昵称及有效期', () => {
    for (const provider of ['appstore', 'gameassist']) {
        for (const body of [valid, { code: 0, userInfo: valid }, { code: '0', user_info: valid }]) {
            const result = readCallbackCredential(provider, json(body), new Map(), at);
            assert.equal(result.openid, valid.openId);
            assert.equal(result.nickname, '测试');
            assert.equal(result.expiresAt, at + 120000);
        }
        for (const body of [
            Buffer.from('document.cookie="openid=test-openid; path=/"; document.cookie="accesstoken=test-access; path=/"'),
            Buffer.from('setCookie("openid", "test-openid");setCookie("accesstoken", "test-access");'),
        ]) assert.equal(readCallbackCredential(provider, body, new Map([['openid', ''], ['accesstoken', '']]), at).accessToken, valid.accessToken);
        assert.equal(readCallbackCredential(provider, Buffer.alloc(0), new Map([['openid', valid.openId], ['accesstoken', valid.accessToken]]), at).expiresIn, 7200);
    }
});

test('明确业务失败不能被正文或 Cookie 中的凭据覆盖，错误不带上游正文', () => {
    assert.throws(() => readCallbackCredential('gameassist', json({ code: -107, userInfo: valid, message: 'secret-upstream-body' }), new Map([['openid', valid.openId], ['accesstoken', valid.accessToken]]), at), error => {
        assert.equal(error.code, -107);
        assert.doesNotMatch(error.message, /test-access|secret-upstream-body/);
        return true;
    });
    assert.throws(() => readCallbackCredential('appstore', json({ code: 'not-a-status', ...valid }), new Map(), at), /业务失败/);
});

test('准确检查运行时 scope 与授权期限，不把已过期授权延长为一秒或默认两小时', () => {
    for (const provider of ['appstore', 'gameassist']) {
        assert.throws(() => readCallbackCredential(provider, json({ ...valid, scope: 'not_snsapi_runtime_pcsdk_suffix' }), new Map(), at), /授权范围/);
        assert.throws(() => readCallbackCredential(provider, json({ ...valid, expireTime: at / 1000 - 1 }), new Map(), at), /已过期/);
        for (const expireTime of [at / 1000 + 60, at + 60000]) {
            assert.equal(readCallbackCredential(provider, json({ ...valid, expireTime }), new Map(), at).expiresIn, 60);
        }
        assert.throws(() => readCallbackCredential(provider, json({ ...valid, accessToken: 'bad\r\nvalue' }), new Map(), at), /字段无效/);
    }
});

test('HTTP403即使附带凭据也保持失败，一次性授权回调不重放', async t => {
    const original = global.fetch; let calls = 0;
    t.after(() => { global.fetch = original; });
    global.fetch = async () => {
        calls++;
        return new Response(json({ code: -107, ...valid }), { status: 403, headers: { 'set-cookie': 'openid=test-openid; Path=/' } });
    };
    await assert.rejects(exchangeCallback('appstore', 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth?code=synthetic', new CookieJar(), {}, 1000, 'pc.yyb.qq.com'), error => error.code === -107 && /HTTP 403/.test(error.message));
    assert.equal(calls, 1);
});

test('首跳302已有完整凭据即停止，不请求失败落地页；未知跳转不跟随', async t => {
    const original = global.fetch; let calls = 0;
    t.after(() => { global.fetch = original; });
    global.fetch = async () => {
        calls++;
        const headers = new Headers({ location: 'https://pc.yyb.qq.com/landing' });
        headers.append('set-cookie', 'openid=test-openid; Path=/');
        headers.append('set-cookie', 'accesstoken=test-access; Path=/');
        return new Response(null, { status: 302, headers });
    };
    assert.equal((await exchangeCallback('appstore', 'https://yybadaccess.3g.qq.com/callback', new CookieJar(), {}, 1000, 'pc.yyb.qq.com')).openid, valid.openId);
    assert.equal(calls, 1);
    for (const location of ['https://unrelated.example/callback', 'http://pc.yyb.qq.com/landing', 'https://user@pc.yyb.qq.com/landing']) {
        global.fetch = async () => new Response(null, { status: 302, headers: { location } });
        await assert.rejects(exchangeCallback('appstore', 'https://yybadaccess.3g.qq.com/callback', new CookieJar(), {}, 1000, 'pc.yyb.qq.com'), /跳转地址无效/);
    }
});
