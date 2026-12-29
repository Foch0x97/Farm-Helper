const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');

const {
    buildDingTalkWebhook,
    createDingTalkSign,
} = require('../dist/services/push');

test('buildDingTalkWebhook converts a legacy access token to an official webhook', () => {
    const url = new URL(buildDingTalkWebhook('', 'legacy-token'));

    assert.equal(url.origin, 'https://oapi.dingtalk.com');
    assert.equal(url.pathname, '/robot/send');
    assert.equal(url.searchParams.get('access_token'), 'legacy-token');
});

test('buildDingTalkWebhook keeps a complete webhook address', () => {
    const endpoint = 'https://oapi.dingtalk.com/robot/send?access_token=complete-token';

    assert.equal(buildDingTalkWebhook(endpoint, ''), endpoint);
});

test('buildDingTalkWebhook appends the documented timestamp and signature', () => {
    const endpoint = 'https://oapi.dingtalk.com/robot/send?access_token=signed-token';
    const secret = 'SEC-test-secret';
    const timestamp = 1_700_000_000_000;
    const expectedSign = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}\n${secret}`, 'utf8')
        .digest('base64');
    const url = new URL(buildDingTalkWebhook(endpoint, '', secret, timestamp));

    assert.equal(createDingTalkSign(secret, timestamp), expectedSign);
    assert.equal(url.searchParams.get('timestamp'), String(timestamp));
    assert.equal(url.searchParams.get('sign'), expectedSign);
});

test('buildDingTalkWebhook rejects non-DingTalk endpoints', () => {
    assert.throws(
        () => buildDingTalkWebhook('https://example.com/robot/send?access_token=test', ''),
        /钉钉 Webhook 地址格式无效/,
    );
});

test('buildPushCard formats text, markdown, and XSS-safe HTML cards', () => {
    const { buildPushCard, buildSamplePushCard } = require('../dist/services/push-format');
    const card = buildPushCard('收支流水汇总 <script>alert(1)</script>', [
        '【收支汇总】',
        '金币：+12,000 / -2,000（净变动 +10,000）',
        '- 10:15 农场 · 出售果实：+12,000 金币',
    ].join('\n'), Date.parse('2026-12-29T02:15:00Z'));

    assert.match(card.markdown, /^### 收支流水汇总/);
    assert.match(card.markdown, /\*\*收支汇总\*\*/);
    assert.match(card.markdown, /- \*\*金币\*\*：\+12,000/);
    assert.equal(card.html.includes('<script>'), false);
    assert.equal(card.html.includes('&lt;script&gt;'), true);
    assert.match(card.html, /收支流水/);

    for (const kind of ['event', 'ledger', 'offline']) {
        const sample = buildSamplePushCard(kind);
        assert.ok(sample.title && sample.markdown && sample.html && sample.text);
    }
});

test('QQ 机器人目标校验、Markdown 卡片优先及无权限自动回退纯文本', async () => {
    const {
        parseQqBotTarget,
        sendQqBotMessage,
        pushChannelError,
        resetQqBotTokenCacheForTest,
    } = require('../dist/services/push');
    const { normalizePersonalChannels } = require('../dist/models/personal-channels');

    assert.deepEqual(parseQqBotTarget('ABCDEF12345678'), { kind: 'c2c', targetId: 'ABCDEF12345678' });
    assert.deepEqual(parseQqBotTarget('group:GRP_12345678'), { kind: 'group', targetId: 'GRP_12345678' });
    assert.throws(() => parseQqBotTarget('../evil/path'), /目标接收 ID 格式无效/);
    assert.equal(pushChannelError({ channel: 'qqbot', enabled: true, token: '102030405', secret: 'sec-123', endpoint: 'ABCDEF12345678' }, true), '');
    assert.match(pushChannelError({ channel: 'qqbot', enabled: true, token: '102030405', secret: '', endpoint: 'ABCDEF12345678' }, true), /完整填写/);

    const personal = normalizePersonalChannels([{
        channel: 'qqbot',
        enabled: true,
        qrImages: false,
        token: '102030405',
        secret: 'sec-personal',
        endpoint: 'group:GRP_98765432',
    }], []);
    assert.equal(personal.length, 1);
    assert.equal(personal[0].channel, 'qqbot');

    resetQqBotTokenCacheForTest();
    const calls = [];
    const mockHttp = {
        async post(url, body) {
            calls.push({ url, body });
            if (url === 'https://bots.qq.com/app/getAppAccessToken') {
                return { status: 200, data: { access_token: 'tok-xyz', expires_in: 7200 } };
            }
            if (body.msg_type === 2) {
                return { status: 403, data: { code: 304023, message: 'markdown not allowed' } };
            }
            return { status: 200, data: { id: 'msg-1' } };
        },
    };
    const res = await sendQqBotMessage({
        token: '102030405',
        secret: 'sec-test',
        endpoint: 'ABCDEF12345678',
        title: '收支流水汇总',
        content: '金币：+5,000',
    }, mockHttp);
    assert.equal(res.ok, true);
    assert.equal(res.msg, 'ok (text)');
    assert.equal(calls.length, 3);
    assert.equal(calls[1].url, 'https://api.sgroup.qq.com/v2/users/ABCDEF12345678/messages');
    assert.equal(calls[1].body.msg_type, 2);
    assert.equal(calls[2].body.msg_type, 0);
});
