const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { beginTask, recoverInterruptedTasks } = require('../dist/models/task-journal');
const { saveRoutineSnapshot } = require('../dist/models/routine-snapshots');
const { getTaskCenter, reviewTask } = require('../dist/services/task-center');
const { reviewAutomaticSpending } = require('../dist/services/automatic-spending');

test('task center reads offline history and ranch holds without mixing accounts', async t => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-task-center-'));
    const oldData = process.env.FARM_DATA_DIR;
    process.env.FARM_DATA_DIR = data;
    t.after(() => {
        if (oldData === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = oldData;
        fs.rmSync(data, { recursive: true, force: true });
    });
    const id = beginTask('fixture-a', 'operateRanch');
    recoverInterruptedTasks('fixture-a');
    saveRoutineSnapshot('fixture-a', {
        date: '2026-12-14',
        gifts: [{ key: 'email_rewards', doneToday: true }],
        ranch: { gifts: [{ key: 'ranch_daily_share', doneToday: false }] },
    });
    const ranchHold = {
        id: 'hold', label: '升级设施', createdAt: 5, message: '待核对',
        target: 'upgrade:1', costs: [{ resourceKey: 'item:1007', amount: '10' }], verification: { id: 'private' },
    };
    const ranchDir = path.join(data, 'ranch-operations');
    fs.mkdirSync(ranchDir);
    fs.writeFileSync(path.join(ranchDir, createHash('sha256').update('fixture-a').digest('hex') + '.json'), JSON.stringify([ranchHold]));
    const offline = async () => { throw new Error('offline'); };
    const spendingDir = path.join(data, 'automatic-spending');
    fs.mkdirSync(spendingDir);
    const spendingFile = path.join(spendingDir, createHash('sha256').update('fixture-a').digest('hex') + '.json');
    fs.writeFileSync(spendingFile, JSON.stringify([{ id: 'spend-a', scope: 'travel', target: 'food:1', day: '2026-12-17', state: 'pending', uncertain: true, costs: { 1001: 10 }, createdAt: Date.now() }]));
    const result = await getTaskCenter('fixture-a', offline);
    assert.equal(result.schedules, null);
    assert.equal(result.history[0].state, 'uncertain');
    assert.equal(result.history[0].space, 'farm');
    assert.equal(result.history[0].label, '其他游戏操作');
    assert.deepEqual(result.routines.rows.map(row => row.space), ['farm', 'ranch']);
    assert.deepEqual(result.ranchPending, [{ id: 'hold', label: '升级设施', createdAt: 5, message: '待核对' }]);
    assert.equal(result.spendingPending[0].id, 'spend-a');
    assert.equal(result.spendingPending[0].target, undefined);
    assert.throws(() => reviewAutomaticSpending('fixture-b', 'spend-a'), /不存在/);
    reviewAutomaticSpending('fixture-a', 'spend-a');
    assert.equal(JSON.parse(fs.readFileSync(spendingFile))[0].state, 'spent');
    assert.deepEqual(JSON.parse(fs.readFileSync(spendingFile))[0].costs, { 1001: 10 });
    assert.deepEqual(await getTaskCenter('fixture-b', offline), { history: [], schedules: null, routines: null, ranchPending: [], spendingPending: [] });
    reviewTask('fixture-b', id);
    assert.equal((await getTaskCenter('fixture-a', offline)).history[0].state, 'uncertain');
    reviewTask('fixture-a', id);
    const online = await getTaskCenter('fixture-a', async () => ({ worker: { rows: [] }, workerError: '', runtime: ['internal'] }));
    assert.deepEqual(online.schedules, { worker: { rows: [] }, workerError: '' });
    assert.equal(online.history[0].state, 'reviewed');
    assert.deepEqual(online.ranchPending, result.ranchPending);
});
