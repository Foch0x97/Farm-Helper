const assert = require('node:assert/strict');
const test = require('node:test');
const { createAutomaticSpending } = require('../dist/services/automatic-spending');
function harness() {
    let rows = [], day = '2026-12-17';
    const deps = { read: () => structuredClone(rows), write: value => { rows = structuredClone(value); }, day: () => day };
    return { deps, store: createAutomaticSpending(deps), nextDay: () => { day = '2026-12-18'; } };
}
const plan = { scope: 'travel', target: 'food:1', costs: { 1001: 20 }, balances: { 1001: 100 }, limits: { 1001: 30 }, reserves: { 1001: 70 } };
test('预算和余额保留在重建服务后仍生效，跨日恢复预算', async () => {
    const h = harness(); let sent = 0;
    await h.store.spend(plan, async () => ++sent);
    const restarted = createAutomaticSpending(h.deps);
    await assert.rejects(restarted.spend(plan, async () => ++sent), /预算不足/);
    h.nextDay();
    await restarted.spend(plan, async () => ++sent);
    assert.equal(sent, 2);
    await assert.rejects(restarted.spend({ ...plan, reserves: { 1001: 90 } }, async () => ++sent), /保留余额/);
});
test('明确拒绝释放占用，未知结果跨日保留且不重复发送', async () => {
    const h = harness();
    await assert.rejects(h.store.spend(plan, async () => { throw Object.assign(new Error('拒绝'), { name: 'GatewayError', confirmedRejected: true }); }));
    assert.equal(h.store.usage('travel', '1001'), 0n);
    await assert.rejects(h.store.spend(plan, async () => { throw new Error('timeout'); }));
    h.nextDay();
    await assert.rejects(h.store.spend(plan, async () => assert.fail('不能重发')), /待核对/);
});

test('消费后的读取被拒绝仍保留预算，不能把任意GatewayError视为消费失败', async () => {
    const h = harness();
    await assert.rejects(h.store.spend(plan, async () => { throw Object.assign(new Error('后续库存读取失败'), { name: 'GatewayError' }); }));
    assert.equal(h.store.usage('travel', '1001'), 20n);
    assert.equal(h.deps.read()[0].uncertain, true);
    await assert.rejects(h.store.spend(plan, async () => assert.fail('不能重复消费')), /待核对/);
});
test('同账号并发消费串行核对，记录写入失败时不发送游戏操作', async () => {
    const h = harness(); let sends = 0;
    const result = await Promise.allSettled([h.store.spend(plan, async () => ++sends), h.store.spend({ ...plan, target: 'food:2' }, async () => ++sends)]);
    assert.equal(result.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(sends, 1);
    const broken = createAutomaticSpending({ ...h.deps, write: () => { throw new Error('disk full'); } });
    await assert.rejects(broken.spend({ ...plan, limits: undefined }, async () => assert.fail('磁盘失败不得发送')), /disk full/);
});
