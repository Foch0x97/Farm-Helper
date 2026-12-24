const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CORE_DIR = path.resolve(__dirname, '..');

test('v98 雪乡围炉 data, mutant 19, pedestal 610314, and all PNG assets exist', () => {
    const items = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/ItemInfo.json'), 'utf8'));
    const mcItems = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/ranch/MCItemInfo.json'), 'utf8'));
    const mutants = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/MutantEffect.json'), 'utf8'));
    const pedestals = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'src/gameConfig/collections/CollectionPedestal.json'), 'utf8'));

    const expectedIds = [
        200000, 610314, 101628, 1059, 10024, 10025, 2170, 401014, 501001,
        201014, 202014, 203014, 204014, 205014, 206014, 207014, 208014, 209003,
        1055, 1056,
    ];
    for (const id of expectedIds) {
        assert.ok(items.some(x => Number(x.id) === id), `ItemInfo missing ${id}`);
        assert.ok(mcItems.some(x => Number(x.id) === id), `MCItemInfo missing ${id}`);
        const png = path.join(CORE_DIR, 'src/gameConfig/seed_images_named/seed_images', `${id}.png`);
        assert.ok(fs.existsSync(png) && fs.statSync(png).size > 100, `Missing image ${id}.png`);
    }
    const snowMutant = mutants.find(m => Number(m.id) === 19);
    assert.ok(snowMutant && snowMutant.name === '雪乡', 'Mutant 19 雪乡 missing');
    assert.ok(fs.existsSync(path.join(CORE_DIR, 'src/gameConfig/seed_images_named/mutant/19.png')));
    assert.ok(pedestals.some(p => Number(p.pedestal_id) === 610314), 'Pedestal 610314 missing');
});

test('stealers decoder parses packed varints and rejects malformed bytes', () => {
    const { parseStealerGids, hasStealer } = require('../dist/services/farm/stealers');
    // Encode two GIDs: 2000000001 and 2000000002 as packed varints
    function encodeVarint(n) {
        let v = BigInt(n);
        const out = [];
        while (v >= 0x80n) { out.push(Number((v & 0x7fn) | 0x80n)); v >>= 7n; }
        out.push(Number(v));
        return Buffer.from(out);
    }
    const buf = Buffer.concat([encodeVarint(2000000001), encodeVarint(2000000002)]);
    assert.deepEqual(parseStealerGids(buf), ['2000000001', '2000000002']);
    assert.equal(hasStealer(buf, 2000000002), true);
    assert.equal(hasStealer(buf, 9999999999), false);
    // Tiny implausible values (e.g. 1, 8) must return empty
    assert.deepEqual(parseStealerGids(Buffer.from([1, 8])), []);
});

test('harvest-links enforces multi-user owner isolation, allows multi-alt per main, and blocks role conflicts', () => {
    const { normalizeHarvestLinks } = require('../dist/models/store/harvest-links');
    const accounts = [
        { id: '1', ownerId: 'admin', platform: 'wx', wxid: 'wx-main' },
        { id: '2', ownerId: 'admin', platform: 'wx', wxid: 'wx-alt-1' },
        { id: '3', ownerId: 'admin', platform: 'wx', wxid: 'wx-alt-2' },
        { id: '4', ownerId: 'user-a', platform: 'wx', wxid: 'wx-user-a' },
        { id: '5', ownerId: 'admin', platform: 'qq', uin: '10001' },
    ];
    const links = normalizeHarvestLinks([
        { altAccountId: '2', mainAccountId: '1', linkId: 'l1' }, // valid
        { altAccountId: '3', mainAccountId: '1', linkId: 'l2' }, // valid second alt -> same main
        { altAccountId: '4', mainAccountId: '1', linkId: 'l3' }, // cross-owner -> MUST be dropped
        { altAccountId: '5', mainAccountId: '1', linkId: 'l4' }, // cross-platform -> MUST be dropped
        { altAccountId: '1', mainAccountId: '2', linkId: 'l5' }, // main cannot also be alt -> MUST be dropped
    ], accounts);
    assert.deepEqual(links.map(l => l.linkId), ['l1', 'l2']);
});

test('linked-steal picks mature stealable lands and detects already-stolen deadlock lands', () => {
    const { cropStamp, pickTargetLands, pickAlreadyStolenLands } = require('../dist/services/linked-steal');
    const nowSec = Math.floor(Date.now() / 1000);
    const makePlant = (id, stealers) => ({
        id,
        season: 1,
        stealable: true,
        stealers,
        phases: [
            { phase: 6, begin_time: nowSec - 60 },
        ],
    });
    const plant1 = makePlant(20001, []);
    const plant2 = makePlant(20001, [1234567890]);
    const stamp1 = cropStamp(plant1);
    const stamp2 = cropStamp(plant2);
    const wanted = new Map([[1, stamp1], [2, stamp2]]);
    const lands = [{ id: 1, plant: plant1 }, { id: 2, plant: plant2 }];
    assert.deepEqual(pickTargetLands(lands, wanted, 1234567890), [1]);
    assert.deepEqual(pickAlreadyStolenLands(lands, wanted, 1234567890), [2]);
});

test('YybScanReconnect surfaces sustained renewal failure warning separately from expiry and re-arms on recovery', async () => {
    const { YybScanReconnect } = require('../dist/runtime/yyb-scan-reconnect');
    const notices = [];
    let shouldFail = true;
    const auth = {
        session: 's1',
        enabled: true,
        reconnectDelayMin: 1,
        reconnectMaxAttempts: 5,
        needsScan: false,
        credentials: { provider: 'gameassist', openid: 'o1', accessToken: 't1', refreshToken: 'r1' },
        updatedAt: Date.now(),
    };
    const vault = {
        matches: () => true,
        get: () => auth,
        update: (_id, _sess, patch) => { Object.assign(auth, patch); return true; },
    };
    const timers = [];
    const reconnect = new YybScanReconnect({
        getAccount: () => ({ id: '1', platform: 'wx', code: 'old' }),
        hasWorker: () => false,
        isOnline: () => false,
        startWorker: () => true,
        saveCode: () => {},
        log: () => {},
        notify: (_id, reason) => notices.push(reason),
        vault,
        refresh: async () => {
            if (shouldFail) throw new Error('upstream 503');
            return auth.credentials;
        },
        loginBuffer: async () => 'buf',
        issueCode: async () => 'new-code',
        setTimer: (fn) => { timers.push(fn); return { unref() {} }; },
        clearTimer: () => {},
    });

    try {
        // 1st manual start -> refresh fails (consecutive=1, warning status, no alert yet)
        reconnect.startManually('1');
        await new Promise(r => setTimeout(r, 20));
        let st = reconnect.status('1');
        assert.equal(st.health, 'warning');
        assert.equal(st.needsScan, false);
        assert.equal(st.consecutiveRefreshFailures, 1);
        assert.deepEqual(notices, []);

        // 2nd manual start -> refresh fails again (consecutive=2 -> wx_renewal_degraded alert!)
        reconnect.disconnected('1', { source: 'ws_close' });
        reconnect.startManually('1');
        await new Promise(r => setTimeout(r, 20));
        st = reconnect.status('1');
        assert.equal(st.health, 'warning');
        assert.equal(st.consecutiveRefreshFailures, 2);
        assert.deepEqual(notices, ['wx_renewal_degraded']);

        // Online recovery clears warning health and re-arms alert
        shouldFail = false;
        reconnect.online('1');
        st = reconnect.status('1');
        assert.equal(st.health, 'healthy');
        assert.equal(st.consecutiveRefreshFailures, 0);
    } finally {
        reconnect.close();
    }
});

test('/api/config/seeds returns full seed catalog including activity and type=5 non-shop seeds', async () => {
    const express = require('express');
    const http = require('node:http');
    const { loadConfigs } = require('../dist/config/gameConfig');
    const { mountGameConfigRoutes } = require('../dist/controllers/admin/game-config-routes');
    loadConfigs();
    const app = express();
    mountGameConfigRoutes(app);
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const { port } = server.address();
        const res = await fetch(`http://127.0.0.1:${port}/api/config/seeds`);
        const json = await res.json();
        assert.equal(json.ok, true);
        assert.ok(Array.isArray(json.data) && json.data.length >= 255, `expected >= 255 seeds, got ${json.data?.length}`);
        const blackPlum = json.data.find(s => Number(s.seedId) === 20017);
        assert.ok(blackPlum && blackPlum.name === '黑布林' && blackPlum.isActivity === true, '黑布林 activity seed missing');
        const pinkRose = json.data.find(s => Number(s.seedId) === 20111);
        assert.ok(pinkRose && pinkRose.name === '粉玫瑰', 'type=5 non-Plant seed 粉玫瑰 missing');
    } finally {
        server.close();
    }
});

test('ordinary user allowlist includes /activity-center/group and worker-rpc exposes getActivityGroupDetail', () => {
    const middlewareSrc = fs.readFileSync(path.join(CORE_DIR, 'src/controllers/admin/middleware.ts'), 'utf8');
    assert.match(middlewareSrc, /'\/activity-center\/group'/);
    const rpcSrc = fs.readFileSync(path.join(CORE_DIR, 'src/core/worker-rpc.ts'), 'utf8');
    assert.match(rpcSrc, /getActivityGroupDetail:/);
});
