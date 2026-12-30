const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    RESTAURANT_AUTOMATION_DEFAULTS,
    RESTAURANT_FRIEND_SWITCH_KEYS,
    normalizeRestaurantSetting,
} = require('../dist/config/restaurant-automation');
const { createCompanionQqLoginService } = require('../dist/services/qq-login/companion');
const { ScanStore, normalizeScanConfig } = require('../dist/services/yyb-scan-store');
const { YybScanReconnect } = require('../dist/runtime/yyb-scan-reconnect');

test('friend profile cache persists nicknames and ignores numeric placeholders', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-profile-cache-'));
    const prevDataDir = process.env.FARM_DATA_DIR;
    const prevAccountId = process.env.FARM_ACCOUNT_ID;
    process.env.FARM_DATA_DIR = tmpDir;
    process.env.FARM_ACCOUNT_ID = 'profile-cache-test-acc';
    try {
        const cache = require('../dist/services/friend/profile-cache');
        cache.resetFriendProfileCacheMemory();

        const recorded = cache.recordFriendProfiles([
            { gid: 10001, name: '小王', remark: '隔壁王老板', avatar_url: 'https://example.com/a.png' },
            { gid: 10002, name: '10002', remark: '', avatar_url: '' },
            { gid: 10003, name: '好友 10003', remark: '', avatar_url: '' },
        ]);
        assert.equal(recorded, 1);
        cache.flushFriendProfileCacheNow();
        cache.resetFriendProfileCacheMemory();

        const reloaded = cache.getFriendProfile(10001);
        assert.ok(reloaded);
        assert.equal(reloaded.name, '小王');
        assert.equal(reloaded.remark, '隔壁王老板');
        assert.equal(reloaded.avatarUrl, 'https://example.com/a.png');
        assert.equal(cache.getFriendDisplayName(10001, ''), '隔壁王老板');
        assert.equal(cache.getFriendDisplayName(10001, '10001'), '隔壁王老板');
        assert.equal(cache.getFriendProfile(10002), null);
        assert.equal(cache.getFriendProfile(10003), null);
    } finally {
        const cache = require('../dist/services/friend/profile-cache');
        cache.resetFriendProfileCacheMemory();
        if (prevDataDir === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = prevDataDir;
        if (prevAccountId === undefined) delete process.env.FARM_ACCOUNT_ID;
        else process.env.FARM_ACCOUNT_ID = prevAccountId;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('restaurant automation config normalizes fast study and flower friend gids', () => {
    assert.equal(RESTAURANT_AUTOMATION_DEFAULTS.restaurant_fast_study, false);
    assert.equal(RESTAURANT_AUTOMATION_DEFAULTS.restaurant_auto_send_flower, false);
    assert.deepEqual(RESTAURANT_AUTOMATION_DEFAULTS.restaurant_flower_friend_gids, []);
    assert.ok(RESTAURANT_FRIEND_SWITCH_KEYS.includes('restaurant_auto_send_flower'));

    assert.equal(normalizeRestaurantSetting('restaurant_fast_study', true), true);
    assert.equal(normalizeRestaurantSetting('restaurant_auto_send_flower', true), true);
    assert.deepEqual(
        normalizeRestaurantSetting('restaurant_flower_friend_gids', '10001, 10002，abc, 0, 10001 10003'),
        ['10001', '10002', '10003'],
    );
});

test('companion QQ login guards against stale OpenAuth sessions and passes expected uin', async () => {
    const calls = [];
    let staleOpenAuth = true;
    const http = {
        async post(url, body) {
            calls.push({ method: 'POST', url, body });
            if (url.endsWith('/auth/login')) return { status: 200, data: { code: 0, data: { Credential: 'cred-1' } } };
            if (url.endsWith('/QQLogin/CheckLoginStatus')) return { status: 200, data: { code: 0, data: { isLogin: false } } };
            if (url.endsWith('/QQLogin/SetQuickLoginQQ')) return { status: 200, data: { code: 0 } };
            if (url.endsWith('/logout')) {
                staleOpenAuth = false;
                return { status: 200, data: { ok: true, loggedOut: true } };
            }
            if (url.endsWith('/QQLogin/RefreshQRcode')) return { status: 200, data: { code: 0 } };
            if (url.endsWith('/QQLogin/GetQQLoginQrcode')) return { status: 200, data: { code: 0, data: { qrcode: 'https://example.com/qr' } } };
            if (url.endsWith('/miniapp')) return { status: 409, data: { ok: false, needsRescan: true } };
            return { status: 200, data: { code: 0 } };
        },
        async get(url) {
            calls.push({ method: 'GET', url });
            if (url.endsWith('/status')) {
                return { status: 200, data: { ok: true, ready: staleOpenAuth, uin: staleOpenAuth ? '123456' : '' } };
            }
            return { status: 200, data: { ok: true } };
        },
    };
    const svc = createCompanionQqLoginService({
        http,
        readToken: () => 'test-token',
        webUiUrl: () => 'http://napcat:6099/api',
        openAuthUrl: () => 'http://napcat:6099/plugin/qq-miniapp-openauth/api',
        sleep: async () => undefined,
        encodeQr: (s) => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`,
    });

    const task = await svc.createLoginTask();
    assert.ok(task.taskId);
    assert.ok(calls.some(c => c.url.endsWith('/logout')), 'stale OpenAuth session must trigger /logout before creating new QR');
});

test('yyb scan reconnect respects per-account autoReclaimOnKick setting', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-yyb-kick-'));
    try {
        const vault = new ScanStore(tmpDir);
        const cfg = normalizeScanConfig({ enabled: true, autoReclaimOnKick: false, reconnectDelayMin: 3, reconnectMaxAttempts: 3 });
        assert.equal(cfg.autoReclaimOnKick, false);

        const account = { id: 'wx-1', platform: 'wx', code: 'code-abc' };
        vault.set('wx-1', cfg, 'code-abc', {
            provider: 'yyb',
            openid: 'o1',
            accessToken: 'a1',
            refreshToken: 'r1',
            expiresAt: Date.now() + 3600_000,
        });

        const logs = [];
        const reconnect = new YybScanReconnect({
            vault,
            getAccount: () => account,
            hasWorker: () => false,
            startWorker: () => true,
            saveCode: () => undefined,
            log: (_id, msg) => logs.push(msg),
            notify: () => undefined,
            setTimer: () => ({ unref() {} }),
            clearTimer: () => undefined,
        });

        assert.equal(reconnect.config('wx-1').autoReclaimOnKick, false);
        const scheduled = reconnect.disconnected('wx-1', { kicked: true });
        assert.equal(scheduled, false, 'kick must NOT auto-reclaim when autoReclaimOnKick is false');
        assert.ok(logs.some(m => m.includes('关闭被踢自动抢回')));

        reconnect.configure('wx-1', { autoReclaimOnKick: true });
        assert.equal(reconnect.config('wx-1').autoReclaimOnKick, true);
        const scheduledAfterEnable = reconnect.disconnected('wx-1', { kicked: true });
        assert.equal(scheduledAfterEnable, true, 'kick should schedule recovery when autoReclaimOnKick is true');
        reconnect.close();
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('Issue #19: NapCat entrypoint supports launcher.sh fallback and compose enables init: true', () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const entrypoint = fs.readFileSync(path.join(repoRoot, 'napcat/docker-entrypoint.sh'), 'utf8');
    const compose = fs.readFileSync(path.join(repoRoot, 'docker-compose.yml'), 'utf8');
    assert.match(entrypoint, /\/app\/launcher\.sh/);
    assert.match(entrypoint, /\/app\/entrypoint\.sh/);
    assert.match(compose, /napcat:\r?\n\s+init:\s*true/);
});

test('Issue #19: analyzeFriendLands supports both plant blacklist and whitelist modes', () => {
    const { loadConfigs, getAllPlants } = require('../dist/config/gameConfig');
    loadConfigs();
    const { analyzeFriendLands } = require('../dist/services/friend/visit-strategy');
    const plants = getAllPlants().filter(p => Number(p.seed_id) > 0).slice(0, 2);
    assert.equal(plants.length, 2);
    const [p1, p2] = plants;
    const lands = [
        { id: 1, plant: { id: p1.id, stealable: true, phases: [{ phase: 6, begin_time: 1 }] } },
        { id: 2, plant: { id: p2.id, stealable: true, phases: [{ phase: 6, begin_time: 1 }] } },
    ];

    const blacklistRes = analyzeFriendLands(lands, 999, '测试好友', {
        plantBlacklist: [Number(p1.seed_id)],
        plantBlacklistMode: 'blacklist',
    });
    assert.deepEqual(blacklistRes.stealable, [2]);

    const whitelistRes = analyzeFriendLands(lands, 999, '测试好友', {
        plantBlacklist: [Number(p1.seed_id)],
        plantBlacklistMode: 'whitelist',
    });
    assert.deepEqual(whitelistRes.stealable, [1]);

    const emptyWhitelistRes = analyzeFriendLands(lands, 999, '测试好友', {
        plantBlacklist: [],
        plantBlacklistMode: 'whitelist',
    });
    assert.deepEqual(emptyWhitelistRes.stealable, []);
});

test('Issue #19: ordinary user middleware allows /plant-blacklist/mode on own account', () => {
    const middlewareSrc = fs.readFileSync(path.resolve(__dirname, '../src/controllers/admin/middleware.ts'), 'utf8');
    assert.ok(middlewareSrc.includes("'/plant-blacklist/mode'"));
});

test('performance optimization: ranch foreground reads prioritize scene lock and restaurant events bypass inScene', () => {
    const ranchTransportSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/ranch/transport.ts'), 'utf8');
    const ranchStateSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/ranch/state.ts'), 'utf8');
    const rstServiceSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/restaurant/service.ts'), 'utf8');
    const activityCenterSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/activity-center.ts'), 'utf8');
    assert.match(ranchTransportSrc, /priority:\s*options\?\.priority\s*===\s*true/);
    assert.match(ranchStateSrc, /ranchStateInFlight/);
    assert.match(ranchStateSrc, /\{\s*priority:\s*true\s*\}/);
    assert.match(rstServiceSrc, /if\s*\(page\s*===\s*'events'\)\s*return\s+getEventsData\(\)/);
    assert.match(rstServiceSrc, /pageInFlight/);
    assert.match(activityCenterSrc, /getSceneActivityListRaw/);
    assert.match(activityCenterSrc, /invalidateSceneActivityCache/);
});
