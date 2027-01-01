'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    rotateTableAroundCenter,
    tableAndChairCells,
    isPlacementValid,
    validateRoomPathing,
    isValidExpansionSize,
    validateLayoutText,
} = require('../dist/services/restaurant/layout-engine');
const { getCuratedSchemes } = require('../dist/services/restaurant/curated-schemes');

test('rotates dining table strictly around tableCell pivot across all 4 directions', () => {
    const start = { x: 9, y: 5, direction: 4 };
    const orig = tableAndChairCells(start);
    assert.deepEqual(orig.table, { x: 9, y: 5 });
    for (const d of [1, 2, 3, 4]) {
        const rot = rotateTableAroundCenter(start.x, start.y, start.direction, d);
        const after = tableAndChairCells(rot);
        assert.deepEqual(after.table, orig.table, `table pivot drifted for dir=${d}`);
    }
});

test('accepts official odd expansion sizes with axis diff <= 1', () => {
    assert.equal(isValidExpansionSize(12, 12), true);
    assert.equal(isValidExpansionSize(13, 12), true);
    assert.equal(isValidExpansionSize(15, 15), true);
    assert.equal(isValidExpansionSize(22, 22), true);
    assert.equal(isValidExpansionSize(12, 14), false);
    assert.equal(isValidExpansionSize(11, 11), false);
    assert.equal(isValidExpansionSize(24, 24), false);
});

test('enforces official overlap matrix (rug under table allowed, rug-on-rug blocked)', () => {
    const table = { itemId: 18010001, zoneId: 102, x: 9, y: 5, direction: 4 };
    const rug1 = { itemId: 18080010, zoneId: 102, x: 9, y: 5, direction: 1 };
    const rug2 = { itemId: 18080011, zoneId: 102, x: 9, y: 5, direction: 1 };
    assert.equal(isPlacementValid(rug1, [table], 14, 14).ok, true);
    assert.equal(isPlacementValid(rug2, [table, rug1], 14, 14).ok, false);
});

test('supports U-shape trapped-waiter split in dual-rule BFS', () => {
    const items = [
        { itemId: 18020001, zoneId: 101, x: 5, y: 5, direction: 1 },
        { itemId: 18010001, zoneId: 102, x: 9, y: 5, direction: 4 },
        { itemId: 18010001, zoneId: 102, x: 9, y: 6, direction: 4 },
        { itemId: 18010001, zoneId: 102, x: 7, y: 7, direction: 1 },
        { itemId: 18010001, zoneId: 102, x: 8, y: 7, direction: 1 },
    ];
    const res = validateRoomPathing(12, 12, items);
    assert.equal(res.ok, true);
    assert.equal(res.doorBlocked, false);
    assert.equal(res.pickupBlocked, false);
    assert.equal(res.unreachableTables.length, 0);
});

test('blocks promotional WeChat/URL/QQ text in layout titles', () => {
    assert.ok(validateLayoutText('加vx领攻略', '方案名称', 2, 24));
    assert.ok(validateLayoutText('www.demo.com', '方案名称', 2, 24));
    assert.ok(validateLayoutText('扣扣12345678', '方案名称', 2, 24));
    assert.equal(validateLayoutText('U型圈养秒取·冲3档', '方案名称', 2, 24), null);
});

test('all 8 curated schemes pass overlap matrix and dual-rule BFS', () => {
    const schemes = getCuratedSchemes();
    assert.equal(schemes.length, 8);
    for (const s of schemes) {
        const maxX = 3 + s.width - 1;
        const maxY = 3 + s.height - 1;
        for (const it of s.items) {
            assert.equal(isPlacementValid(it, s.items, maxX, maxY).ok, true, `${s.id} invalid item ${it.itemId}@${it.x},${it.y}`);
        }
        const path = validateRoomPathing(s.width, s.height, s.items);
        assert.equal(path.ok, true, `${s.id} failed pathing: ${JSON.stringify(path.unreachableTables)}`);
    }
});

test('friend protection enforces block, admin exemption, fail-closed unknown account, harvest-link exemption, and absent-field cache', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const runtimePaths = require('../dist/config/runtime-paths');
    const store = require('../dist/models/store');
    const { ADMIN_OWNER_ID } = require('../dist/models/panel-users');
    const fpPath = require.resolve('../dist/services/friend-protection');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-fp-test-'));
    const storeFile = path.join(tmpDir, 'store.json');
    const origGetDataFile = runtimePaths.getDataFile;
    const origGetAccounts = store.getAccounts;
    const origGetHarvestLink = store.getHarvestLink;
    const origGetFriendProtection = store.getFriendProtection;

    const writeStore = (obj, mtimeOffsetMs) => {
        fs.writeFileSync(storeFile, JSON.stringify(obj), 'utf8');
        const ts = new Date(Date.now() + mtimeOffsetMs);
        fs.utimesSync(storeFile, ts, ts);
    };

    try {
        runtimePaths.getDataFile = name => (name === 'store.json' ? storeFile : origGetDataFile(name));
        store.getAccounts = () => ({
            accounts: [
                { id: '1', ownerId: ADMIN_OWNER_ID, gameGid: 1001 },
                { id: '2', ownerId: 'user-a', gameGid: 2002 },
                { id: '3', ownerId: 'user-a', gameGid: 9009 },
            ],
        });
        store.getHarvestLink = id => {
            if (id === '2') return { mainAccountId: '3', altAccountIds: [] };
            if (id === '3') return { mainAccountId: null, altAccountIds: ['2'] };
            return null;
        };
        store.getFriendProtection = () => ({ protectedGids: [9999], exemptAdminAccounts: true, exemptHarvestLinked: true });

        delete require.cache[fpPath];
        const { isTargetGidProtectedForAccount } = require('../dist/services/friend-protection');

        // Protected GID blocks ordinary user and fails closed when accountId is unknown
        writeStore({ friendProtection: { protectedGids: [9009, 8888], exemptAdminAccounts: true, exemptHarvestLinked: true } }, 1000);
        assert.equal(isTargetGidProtectedForAccount('2', 8888).protected, true);
        assert.equal(isTargetGidProtectedForAccount('999', 8888).protected, true);

        // Exempts admin account when exemptAdminAccounts: true
        assert.equal(isTargetGidProtectedForAccount('1', 8888).protected, false);

        // Exempts bidirectional harvest-linked account when exemptHarvestLinked: true
        assert.equal(isTargetGidProtectedForAccount('2', 9009).protected, false);

        // Blocks admin account when exemptAdminAccounts: false
        writeStore({ friendProtection: { protectedGids: [9009, 8888], exemptAdminAccounts: false, exemptHarvestLinked: false } }, 2000);
        assert.equal(isTargetGidProtectedForAccount('1', 8888).protected, true);
        assert.equal(isTargetGidProtectedForAccount('2', 9009).protected, true);

        // Removing friendProtection on disk clears protection instead of falling back to stale store.getFriendProtection()
        writeStore({}, 3000);
        assert.equal(isTargetGidProtectedForAccount('2', 9999).protected, false);
    } finally {
        runtimePaths.getDataFile = origGetDataFile;
        store.getAccounts = origGetAccounts;
        store.getHarvestLink = origGetHarvestLink;
        store.getFriendProtection = origGetFriendProtection;
        delete require.cache[fpPath];
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
