const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { summarizeLedgerEntries, createLedgerPushService } = require('../dist/services/ledger-push');
const { discoverWxTargets } = require('../dist/services/wx-login/native-protocol');

test('summarizeLedgerEntries merges currencies and ignores non-currency receipts', () => {
    const summary = summarizeLedgerEntries([
        {
            time: '2026-12-29T02:15:00.000Z',
            action: '牧场 · 出售牧场产物',
            income: [{ id: 1007, count: '1200' }, { id: 1036, count: '20' }],
            expense: [],
        },
        {
            time: '2026-12-29T02:14:00.000Z',
            action: '农场 · 购买种子',
            income: [{ id: 20001, count: '5' }],
            expense: [{ id: 1001, count: '3000' }],
        },
        {
            time: '2026-12-29T02:13:00.000Z',
            action: '农场 · 出售果实',
            income: [{ id: 1001, count: '10000' }],
            expense: [],
        },
    ]);
    assert.ok(summary);
    assert.equal(summary.receiptCount, 3);
    assert.match(summary.content, /金币：\+10,000 \/ -3,000（净变动 \+7,000）/);
    assert.match(summary.content, /厨神券：\+20/);
    assert.match(summary.content, /金券：\+1,200/);

    assert.equal(summarizeLedgerEntries([
        { time: '2026-12-29T02:15:00.000Z', action: '开箱', income: [{ id: 20001, count: '1' }], expense: [] },
    ]), null);
});

test('createLedgerPushService skips historical backfill, merges within configured interval, and enforces admin vs user isolation', async t => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-ledger-push-'));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const stateFile = path.join(tmpDir, 'ledger-push-state.json');

    const adminAcc = { id: '1', name: '管理员号', ownerId: 'admin', createdAt: 1000 };
    const userAcc = { id: '2', name: '用户号', ownerId: 'user-a', createdAt: 2000 };

    const ledgers = new Map();
    const setEntries = (acc, entries) => {
        const { accountSessionKey } = require('../dist/session/ipc');
        ledgers.set(accountSessionKey(acc), entries);
    };

    setEntries(adminAcc, [
        { time: '2026-12-29T01:00:00.000Z', action: '历史出售', income: [{ id: 1001, count: '500' }], expense: [] },
    ]);
    setEntries(userAcc, [
        { time: '2026-12-29T01:00:00.000Z', action: '历史出售', income: [{ id: 1001, count: '800' }], expense: [] },
    ]);

    let clockMs = Date.parse('2026-12-29T02:00:00.000Z');
    const sent = [];
    const service = createLedgerPushService({
        stateFile,
        now: () => clockMs,
        store: {
            getAccounts: () => ({ accounts: [adminAcc, userAcc] }),
            getOfflineReminder: () => ({ notificationTypes: { ledger: false }, ledgerPushIntervalMinutes: 60 }),
        },
        inbox: {
            inbox: owner => ({
                preferences: {
                    notificationTypes: { ledger: owner === 'user-a' },
                    ledgerPushIntervalMinutes: 30,
                },
            }),
        },
        readLedger: key => ({ day: '2026-12-29', entries: ledgers.get(key) || [], truncated: false, incomplete: false }),
        sendConfiguredPush: async (payload, expected) => {
            sent.push({ payload, ownerId: expected?.ownerId });
        },
    });

    // 首次仅建立水位线，不补推历史
    assert.equal(await service.flushOnce(), 0);
    assert.equal(sent.length, 0);

    // 5 分钟后产生第一笔流水：未到 30 分钟合并间隔，暂不推送且不吞掉水位线
    clockMs = Date.parse('2026-12-29T02:05:00.000Z');
    setEntries(adminAcc, [
        { time: '2026-12-29T02:01:00.000Z', action: '农场 · 出售果实', income: [{ id: 1001, count: '9000' }], expense: [] },
        { time: '2026-12-29T01:00:00.000Z', action: '历史出售', income: [{ id: 1001, count: '500' }], expense: [] },
    ]);
    setEntries(userAcc, [
        { time: '2026-12-29T02:01:00.000Z', action: '农场 · 出售果实', income: [{ id: 1001, count: '4200' }], expense: [] },
        { time: '2026-12-29T01:00:00.000Z', action: '历史出售', income: [{ id: 1001, count: '800' }], expense: [] },
    ]);
    assert.equal(await service.flushOnce(), 0);
    assert.equal(sent.length, 0);

    // 20 分钟后追加第二笔流水：仍在 30 分钟间隔内，继续累积
    clockMs = Date.parse('2026-12-29T02:20:00.000Z');
    setEntries(userAcc, [
        { time: '2026-12-29T02:18:00.000Z', action: '餐厅 · 自动结账', income: [{ id: 1034, count: '1500' }], expense: [] },
        { time: '2026-12-29T02:01:00.000Z', action: '农场 · 出售果实', income: [{ id: 1001, count: '4200' }], expense: [] },
        { time: '2026-12-29T01:00:00.000Z', action: '历史出售', income: [{ id: 1001, count: '800' }], expense: [] },
    ]);
    assert.equal(await service.flushOnce(), 0);

    // 到达 30 分钟合并间隔：仅 user-a 开启了 ledger，两笔流水合并为 1 条推送发出
    clockMs = Date.parse('2026-12-29T02:31:00.000Z');
    assert.equal(await service.flushOnce(), 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].ownerId, 'user-a');
    assert.equal(sent[0].payload.candidates[0].type, 'ledger');
    assert.match(sent[0].payload.candidates[0].content, /近 30 分钟/);
    assert.match(sent[0].payload.candidates[0].content, /金币：\+4,200/);
    assert.match(sent[0].payload.candidates[0].content, /美食金币：\+1,500/);

    // 再次 flush 无新流水时不重复推送
    clockMs = Date.parse('2026-12-29T03:05:00.000Z');
    assert.equal(await service.flushOnce(), 0);
});

test('discoverWxTargets uses HTTPS, retries once on UND_ERR_SOCKET, and falls back to default IPs', async () => {
    const urls = [];
    let attempt = 0;
    const targets = await discoverWxTargets('long', async (url) => {
        urls.push(String(url));
        attempt++;
        if (attempt === 1) {
            const err = new Error('other side closed');
            err.cause = { code: 'UND_ERR_SOCKET' };
            throw err;
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({
                dns: {
                    domainlist: [{
                        name: 'longcloud.weixin.com',
                        iplist: [{ ip: '1.2.3.4' }],
                        protocollist: [{ name: 'mmtlsovertcp', portlist: [443] }],
                    }],
                },
            }),
        };
    });
    assert.equal(urls.length, 2);
    assert.ok(urls.every(u => u.startsWith('https://aedns.weixin.qq.com/')));
    assert.deepEqual(targets, [{ ip: '1.2.3.4', port: 443 }]);

    const fallback = await discoverWxTargets('short', async () => {
        throw new Error('network down');
    });
    assert.deepEqual(fallback, [{ ip: '120.241.131.173', port: 80 }]);
});
