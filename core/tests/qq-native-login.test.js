const test = require('node:test');
const assert = require('node:assert/strict');
const { createQqLoginService } = require('../dist/services/qq-login/native');

function fixture(extra = {}) {
    let at = 0, exchanges = 0;
    const http = {
        get: async url => ({ status: 200, data: url.endsWith('GetLoginCode') ? { code: 0, data: { code: 'test-qr-code' } } : { code: 0, data: { ok: 1, ticket: 'test-ticket', nick: '测试' } } }),
        post: async () => { exchanges++; return { status: 200, data: { code: 'test-game-code' } }; },
        ...extra,
    };
    return { service: createQqLoginService({ http, now: () => at, encodeQr: async () => 'data:image/png;base64,dGVzdA==' }), advance: () => { at += 180001; }, exchanges: () => exchanges };
}
test('内置 QQ 扫码按用户隔离，扫码确认后单次换码并销毁临时任务', async t => {
    const { service, exchanges } = fixture(); t.after(() => service.dispose());
    const task = await service.createLoginTask('a');
    assert.equal(task.status, 'waiting_scan');
    assert.equal('loginCode' in task, false);
    await assert.rejects(service.queryLoginStatus(task.taskId, 'b'), /失效/);
    await assert.rejects(service.getMiniappCode(task.taskId, 'a'), /先在 QQ/);
    assert.equal((await service.queryLoginStatus(task.taskId, 'a')).status, 'confirmed');
    const results = await Promise.allSettled([service.getMiniappCode(task.taskId, 'a'), service.getMiniappCode(task.taskId, 'a')]);
    assert.equal(results.filter(value => value.status === 'fulfilled').length, 1);
    assert.equal(exchanges(), 1);
    await assert.rejects(service.queryLoginStatus(task.taskId, 'a'), /失效/);
});
test('取消、到期和关闭会销毁任务，取消时正在进行的请求不能复活任务', async t => {
    const f = fixture(); t.after(() => f.service.dispose());
    const expired = await f.service.createLoginTask('a'); f.advance();
    await assert.rejects(f.service.queryLoginStatus(expired.taskId, 'a'), /失效/);
    let resolve;
    const g = fixture({ get: url => url.endsWith('GetLoginCode') ? Promise.resolve({ status: 200, data: { code: 0, data: { code: 'qr' } } }) : new Promise(done => { resolve = done; }) });
    t.after(() => g.service.dispose());
    const task = await g.service.createLoginTask('a');
    const polling = g.service.queryLoginStatus(task.taskId, 'a');
    g.service.cancelLoginTask(task.taskId, 'a');
    resolve({ status: 200, data: { code: 0, data: { ok: 1, ticket: 'ticket' } } });
    await assert.rejects(polling, /失效/);
});
test('QQ 错误响应的数字 code 不能被当成游戏授权', async t => {
  for (const code of [0, '0', '-3000', '+1000', ' 400 ']) {
    const f = fixture({ post: async () => ({ status: 200, data: { code } }) });
    t.after(() => f.service.dispose());
    const task = await f.service.createLoginTask('a');
    await f.service.queryLoginStatus(task.taskId, 'a');
    await assert.rejects(f.service.getMiniappCode(task.taskId, 'a'), /有效的游戏授权/);
    await assert.rejects(f.service.queryLoginStatus(task.taskId, 'a'), /失效/);
  }
});

test('QQ nickname response aliases are read without making a nickname mandatory', async t => {
    const f = fixture({ get: async url => ({ status: 200, data: url.endsWith('GetLoginCode') ? { code: 0, data: { code: 'qr' } } : { code: 0, data: { ok: 1, ticket: 'ticket', nickname: '测试昵称' } } }) });
    t.after(() => f.service.dispose());
    const task = await f.service.createLoginTask('a');
    await f.service.queryLoginStatus(task.taskId, 'a');
    assert.equal((await f.service.getMiniappCode(task.taskId, 'a')).nickname, '测试昵称');
});

test('QQ 换码失败保留数字状态，不暴露上游正文，并销毁已消费的任务', async t => {
    for (const response of [
        { status: 403, data: { code: -107, message: 'private-ticket-do-not-show' } },
        { status: 200, data: { code: '-3000', ticket: 'private-ticket-do-not-show' } },
        { status: 200, data: { code: { secret: 'private-ticket-do-not-show' } } },
    ]) {
        const f = fixture({ post: async (_url, _body, config) => {
            assert.equal(config.validateStatus(403), true);
            return response;
        } });
        t.after(() => f.service.dispose());
        const task = await f.service.createLoginTask('a');
        await f.service.queryLoginStatus(task.taskId, 'a');
        await assert.rejects(f.service.getMiniappCode(task.taskId, 'a'), error => {
            assert.match(error.message, new RegExp(`HTTP ${response.status}`));
            if (typeof response.data.code !== 'object') assert.match(error.message, new RegExp(`业务码 ${Number(response.data.code)}`));
            if (response.data.code === '-3000') {
                assert.match(error.message, /上游授权校验未通过/);
                assert.doesNotMatch(error.message, /请刷新二维码/);
            }
            assert.doesNotMatch(error.message, /private-ticket|使用有效 Code/);
            return true;
        });
        await assert.rejects(f.service.getMiniappCode(task.taskId, 'a'), /失效/);
    }
});

test('QQ已消费的两种扫码状态都结束任务，不能继续换码', async t => {
    for (const code of [-10001, -10003]) {
        const f = fixture({ get: async url => ({ status: 200, data: url.endsWith('GetLoginCode') ? { code: 0, data: { code: 'synthetic-qr' } } : { code } }) });
        t.after(() => f.service.dispose());
        const task = await f.service.createLoginTask('a');
        await assert.rejects(f.service.queryLoginStatus(task.taskId, 'a'), /失效/);
        await assert.rejects(f.service.getMiniappCode(task.taskId, 'a'), /失效/);
    }
});
