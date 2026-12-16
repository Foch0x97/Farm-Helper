const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    cleanupStaleSqliteLock,
    cleanupStaleSqliteLocks,
    withPanelDatabase,
} = require('../dist/models/panel-database');

test('cleanupStaleSqliteLocks removes orphaned empty .sqlite.lock directories and preserves non-empty ones', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-lock-'));
    try {
        const emptyLock = path.join(dir, 'panel.sqlite.lock');
        const nonEmptyLock = path.join(dir, 'other.sqlite.lock');
        fs.mkdirSync(emptyLock);
        fs.mkdirSync(nonEmptyLock);
        fs.writeFileSync(path.join(nonEmptyLock, 'keep.txt'), 'do-not-delete', 'utf8');

        const removed = cleanupStaleSqliteLocks(dir);
        assert.deepEqual(removed, [emptyLock]);
        assert.equal(fs.existsSync(emptyLock), false);
        assert.equal(fs.existsSync(nonEmptyLock), true);
        assert.equal(fs.existsSync(path.join(nonEmptyLock, 'keep.txt')), true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('withPanelDatabase recovers cleanly when an orphaned empty panel.sqlite.lock exists on startup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-recover-'));
    try {
        const legacyFile = path.join(dir, 'panel-users.json');
        const lockDir = path.join(dir, 'panel.sqlite.lock');
        fs.mkdirSync(lockDir);

        const row = withPanelDatabase(legacyFile, db => {
            db.run("INSERT OR REPLACE INTO panel_meta(section, revision, metadata) VALUES('probe', 1, '{}')");
            return db.get("SELECT revision FROM panel_meta WHERE section = 'probe'");
        });

        assert.equal(Number(row.revision), 1);
        assert.equal(fs.existsSync(lockDir), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('cleanupStaleSqliteLock respects staleMs age threshold when forceEmpty is false', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-sqlite-age-'));
    try {
        const dbFile = path.join(dir, 'panel.sqlite');
        const lockDir = `${dbFile}.lock`;
        fs.mkdirSync(lockDir);

        const freshTime = fs.statSync(lockDir).mtimeMs;
        assert.equal(cleanupStaleSqliteLock(dbFile, { forceEmpty: false, staleMs: 10_000, now: freshTime + 2_000 }), false);
        assert.equal(fs.existsSync(lockDir), true);

        assert.equal(cleanupStaleSqliteLock(dbFile, { forceEmpty: false, staleMs: 10_000, now: freshTime + 15_000 }), true);
        assert.equal(fs.existsSync(lockDir), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
