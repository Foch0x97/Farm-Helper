const assert = require('node:assert/strict');
const test = require('node:test');

const { CONFIG } = require('../dist/config/config');
const farm = require('../dist/services/farm/patrol');
const friend = require('../dist/services/friend/scheduler');
const ranch = require('../dist/services/ranch/automation');
const network = require('../dist/utils/network');
const store = require('../dist/models/store');

test('farm runs ahead of ranch and friends, with separate regular and guard-dog patrols', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
    const work = [];
    const original = { ...CONFIG };
    t.after(() => Object.assign(CONFIG, original));
    Object.assign(CONFIG, {
        farmCheckIntervalMin: 1_000, farmCheckIntervalMax: 1_000,
        friendCheckIntervalMin: 2_000, friendCheckIntervalMax: 2_000,
        protectDogHelpIntervalMin: 4_000, protectDogHelpIntervalMax: 4_000,
    });
    const settings = { farm: true, friend_steal: true, friend_help: true, friend_help_protect_dog_only: true };
    t.mock.method(store, 'getAutomation', () => settings);
    t.mock.method(network, 'getGatewayLoad', () => ({ connected: true, pending: 0, queued: 0 }));
    let ranchAt = 0;
    t.mock.method(ranch, 'getRoutineState', () => ({ doneToday: false, nextCheckAt: ranchAt }));
    t.mock.method(ranch, 'run', async ({ accountKey }) => {
        work.push(accountKey);
        ranchAt = Infinity;
    });
    t.mock.method(friend, 'checkFriends', async args => { work.push(args); });
    let releaseFarm;
    t.mock.method(farm, 'runFarmPatrol', async () => {
        work.push('farm');
        if (releaseFarm === undefined && work.length > 5) {
            await new Promise(resolve => { releaseFarm = resolve; });
        }
    });

    const { createPatrolCoordinator } = require('../dist/core/patrol-coordinator');
    let timer;
    const coordinator = createPatrolCoordinator({
        clear: () => { timer = undefined; },
        setTimeoutTask: (_key, _delay, callback) => { timer = callback; },
    }, { isReady: () => true, isPaused: () => false, accountKey: () => 'fixture-ranch', generation: () => 1 });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    async function advance() {
        t.mock.timers.tick(1_000);
        await timer();
        await flush();
    }
    coordinator.start();
    await advance();
    assert.deepEqual(work, ['farm']);
    await advance();
    assert.deepEqual(work, ['farm', 'farm', { runRegular: true, runProtectDogHelp: false }]);
    await advance();
    assert.deepEqual(work.slice(-2), ['farm', 'fixture-ranch']);
    // Let the following farm patrol hang so pause/resume races with its completion.
    t.mock.timers.tick(1_000);
    const inFlight = timer();
    await flush();
    assert.equal(typeof releaseFarm, 'function');
    coordinator.stop();
    t.mock.timers.tick(500);
    coordinator.start();
    const restarted = coordinator.deadlines();
    releaseFarm();
    await inFlight;
    await flush();
    assert.deepEqual(coordinator.deadlines(), restarted);
    assert.equal(work.filter(entry => entry?.runProtectDogHelp).length, 0);

    // Standalone guard-dog patrol continues when the regular automation switches are off.
    settings.friend_steal = false;
    coordinator.refresh();
    assert.equal(coordinator.deadlines().friendAt, Date.now() + 4_000);
    for (let i = 0; i < 4; i++) await advance();
    assert.deepEqual(work.at(-1), { runRegular: false, runProtectDogHelp: true });
    coordinator.stop();
    assert.equal(timer, undefined);
});
