const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-qqbot-key-'));
process.env.FARM_RUNTIME_DIR = runtime;
test.after(() => fs.rmSync(runtime, { recursive: true, force: true }));
const { createQqBot } = require('../dist/models/qq-bot');

function tempBot(t, now = () => 1000) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-qqbot-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'qq-bot.json');
    return { file, bot: createQqBot(file, now) };
}

test('the app secret stays sealed on disk and is never returned to the panel', t => {
    const { file, bot } = tempBot(t);
    assert.equal(bot.isConfigured(), false);
    const config = bot.saveConfig({ appId: '1234567890', clientSecret: 'synthetic-secret-value', botQQ: '12345' });
    assert.equal(config.configured, true);
    assert.equal(config.hasSecret, true);
    assert.equal(Object.hasOwn(config, 'clientSecret'), false);
    assert.equal(fs.readFileSync(file, 'utf8').includes('synthetic-secret-value'), false);
    assert.throws(() => bot.saveConfig({ botQQ: 'not-a-number' }), { code: 'INVALID_BOT_QQ' });
    // 留空表示不修改
    assert.equal(bot.saveConfig({ appId: '1234567890' }).hasSecret, true);
    // 显式清空才会移除
    assert.equal(bot.saveConfig({ clientSecret: '' }).configured, false);
});

test('callback signatures only verify for the configured secret', t => {
    const { bot } = tempBot(t);
    bot.saveConfig({ appId: '1234567890', clientSecret: 'synthetic-secret-value' });
    const signature = bot.signValidation('plain-token', '1700000000');
    assert.equal(bot.verifySignature('1700000000', 'plain-token', signature), true);
    assert.equal(bot.verifySignature('1700000000', 'tampered', signature), false);
    assert.equal(bot.verifySignature('1700000001', 'plain-token', signature), false);
});

test('bind codes are owner scoped, single use and expire', t => {
    let time = 1000;
    const { bot } = tempBot(t, () => time);
    bot.saveConfig({ appId: '1234567890', clientSecret: 'synthetic-secret-value' });
    const first = bot.createBindCode('owner-1');
    assert.match(first.code, /^\d{6}$/);
    assert.equal(bot.statusFor('owner-1').pendingCode, first.code);
    // 同一用户重新生成会作废旧码
    const second = bot.createBindCode('owner-1');
    assert.notEqual(second.code, first.code);
    assert.equal(bot.consumeBindCode(first.code, 'openid-a'), null);
    assert.equal(bot.consumeBindCode(second.code, 'openid-abcdef123456', '测试用户'), 'owner-1');
    assert.equal(bot.consumeBindCode(second.code, 'openid-other'), null);
    const status = bot.statusFor('owner-1');
    assert.equal(status.bound, true);
    assert.equal(status.openidMasked, 'open****3456');
    assert.equal(status.pendingCode, '');
    // 过期绑定码不可用
    const expiring = bot.createBindCode('owner-2');
    time += 11 * 60_000;
    assert.equal(bot.consumeBindCode(expiring.code, 'openid-b'), null);
    assert.equal(bot.unbind('owner-1'), true);
    assert.equal(bot.statusFor('owner-1').bound, false);
});

test('incoming events turn a bind code into a binding and reply to the sender', t => {
    const { bot } = tempBot(t);
    bot.saveConfig({ appId: '1234567890', clientSecret: 'synthetic-secret-value' });
    const { code } = bot.createBindCode('owner-1');
    const bound = bot.handleEvent({
        t: 'C2C_MESSAGE_CREATE',
        d: { id: 'm1', content: `绑定码 ${code}`, author: { user_openid: 'openid-abcdef123456', username: '测试用户' } },
    });
    assert.equal(bound.openid, 'openid-abcdef123456');
    assert.match(bound.reply.content, /绑定成功/);
    assert.equal(bot.statusFor('owner-1').bound, true);
    const unknown = bot.handleEvent({
        t: 'C2C_MESSAGE_CREATE',
        d: { id: 'm2', content: '你好', author: { user_openid: 'openid-abcdef123456' } },
    });
    assert.match(unknown.reply.content, /6 位绑定码/);
    const friend = bot.handleEvent({ t: 'FRIEND_ADD', d: { user_openid: 'openid-new' } });
    assert.equal(friend.openid, 'openid-new');
    assert.equal(bot.handleEvent({ t: 'GROUP_AT_MESSAGE_CREATE', d: {} }).reply, null);
});

test('only bound owners receive a single chat push and rate limits apply', async t => {
    // 使用真实量级的时间戳，避免首次发送落在最小间隔内被限流
    const { bot } = tempBot(t, () => 1_700_000_000_000);
    bot.saveConfig({ appId: '1234567890', clientSecret: 'synthetic-secret-value' });
    const { code } = bot.createBindCode('owner-1');
    bot.handleEvent({ t: 'C2C_MESSAGE_CREATE', d: { id: 'm1', content: code, author: { user_openid: 'openid-abcdef123456' } } });

    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        calls.push({ url: String(url), init });
        if (String(url).includes('/app/getAppAccessToken'))
            return { ok: true, status: 200, json: async () => ({ access_token: 'token-1', expires_in: 7200 }) };
        return { ok: true, status: 200, json: async () => ({ id: 'msg-1' }) };
    });

    const sent = await bot.sendToOwner('owner-1', '标题', '内容');
    assert.equal(sent.ok, true);
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /\/v2\/users\/openid-abcdef123456\/messages$/);
    assert.equal(calls[1].init.headers.Authorization, 'QQBot token-1');
    assert.deepEqual(JSON.parse(calls[1].init.body).content, '标题\n内容');

    const limited = await bot.sendToOwner('owner-1', '标题', '内容');
    assert.equal(limited.skipped, true);
    assert.equal(limited.reason, 'rate_limited');

    const unbound = await bot.sendToOwner('owner-2', '标题', '内容');
    assert.equal(unbound.reason, 'not_bound');

    bot.saveConfig({ enabled: false });
    const disabled = await bot.sendToOwner('owner-1', '标题', '内容');
    assert.equal(disabled.reason, 'disabled');
});

test('the bot QR code only accepts small base64 images', t => {
    const { bot } = tempBot(t);
    assert.throws(() => bot.setQr('https://example.test/qr.png'), { code: 'INVALID_QR' });
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    assert.equal(bot.setQr(dataUrl), dataUrl);
    assert.equal(bot.getQr(), dataUrl);
    assert.equal(bot.publicConfig().hasQr, true);
    assert.equal(bot.setQr(''), '');
    assert.equal(bot.publicConfig().hasQr, false);
});
