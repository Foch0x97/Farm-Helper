const assert = require('node:assert/strict');
const test = require('node:test');

const { buildActivityDirectory } = require('../dist/services/activity-center');
const { runFireworkAutomation } = require('../dist/services/firework-auto');
const { createSystemUpdateService } = require('../dist/services/system-update');

test('snow village share sub-activity is hidden and main entry binds winterwish gameplay', () => {
    const windows = [
        { id: '2026122200', name: '雪乡围炉', beginTime: 100, endTime: 200 },
        { id: '2026122204', name: '雪乡围炉-有福同享', beginTime: 100, endTime: 200 },
    ];
    const directory = buildActivityDirectory(windows, null, null, null, null);
    const winter = directory.filter(entry => entry.gameplayKey === 'winterwish');
    assert.equal(winter.length, 1);
    assert.equal(winter[0].id, '2026122200');
    assert.equal(winter[0].detailTarget, 'winterwish');
    assert.equal(directory.some(entry => entry.activityIds.includes('2026122204')), false);
});

test('firework automation supports explicit 6011 rabbit selection without breaking firework default', async () => {
    const used = [];
    const budget = {
        spend: async (_opts, fn) => fn(),
    };
    const deps = {
        read: async () => ({
            items: [
                { itemId: '6011', name: '小兔子', count: 3, nearestExpireTime: 1000 },
                { itemId: '6001', name: '烟花·玉兔望月', count: 2, nearestExpireTime: 2000 },
            ],
        }),
        use: async (gid, itemId) => { used.push([gid, itemId]); },
        quiet: () => false,
        blacklist: () => [],
        budget: () => budget,
        log: () => {},
    };

    // Default (0) prioritizes fireworks only
    await runFireworkAutomation({
        firework_auto_enabled: true,
        firework_auto_gids: ['100001'],
        firework_auto_item_id: 0,
        firework_auto_daily_limit: 5,
        firework_auto_reserve: 0,
    }, deps);
    assert.deepEqual(used, [['100001', '6001']]);

    // Explicit 6011 places rabbit
    used.length = 0;
    await runFireworkAutomation({
        firework_auto_enabled: true,
        firework_auto_gids: ['100001'],
        firework_auto_item_id: 6011,
        firework_auto_daily_limit: 5,
        firework_auto_reserve: 0,
    }, deps);
    assert.deepEqual(used, [['100001', '6011']]);
});

test('system-update service exposes offline version info and handles unreachable mirrors gracefully', async () => {
    const offlineSvc = createSystemUpdateService({
        isDocker: true,
        fetchReleaseJson: async () => { throw new Error('ETIMEDOUT'); },
        now: () => 1798150000000,
    });
    const before = await offlineSvc.getStatus();
    assert.equal(before.mode, 'docker');
    assert.equal(before.canCheck, true);
    assert.ok(before.versionInfo.releaseVersion);
    assert.ok(before.versionInfo.coreVersion);

    const afterOffline = await offlineSvc.checkForUpdates();
    assert.equal(afterOffline.releaseCheck.status, 'offline');
    assert.equal(afterOffline.releaseCheck.hasUpdate, false);
    assert.match(afterOffline.releaseCheck.message, /暂无法连接更新源/);

    const inboxItems = [];
    const pushedPayloads = [];
    let pushOn = false;
    const seenKeys = new Set();
    const updateSvc = createSystemUpdateService({
        isDocker: true,
        fetchReleaseJson: async (url) => {
            if (url.includes('cdn.jsdelivr.net')) throw new Error('blocked');
            return { version: '9.9.9' };
        },
        now: () => 1798150000000,
        notifyDeps: {
            getOfflineReminder: () => ({
                notificationTypes: { systemUpdate: pushOn },
                channels: [{ channel: 'webhook', enabled: true, endpoint: 'https://example.com/hook' }],
            }),
            addAdminInbox: (item) => {
                if (seenKeys.has(item.dedupeKey)) return null;
                seenKeys.add(item.dedupeKey);
                inboxItems.push(item);
                return 'id-1';
            },
            sendChannels: async (_channels, payload) => {
                pushedPayloads.push(payload);
                return [{ ok: true }];
            },
        },
    });
    // 开关关闭：写入通知中心，不发送外部推送
    const afterFound = await updateSvc.checkForUpdates();
    assert.equal(afterFound.releaseCheck.status, 'update_available');
    assert.equal(afterFound.releaseCheck.hasUpdate, true);
    assert.equal(afterFound.releaseCheck.latestVersion, 'v9.9.9');
    assert.equal(afterFound.releaseCheck.source, 'Fastly CDN');
    assert.equal(inboxItems.length, 1);
    assert.equal(pushedPayloads.length, 0);

    // 开关开启且发现新版本（不同版本号）：写入通知中心并发送推送；同版本重复检查不重复推送
    pushOn = true;
    const pushSvc = createSystemUpdateService({
        isDocker: true,
        fetchReleaseJson: async () => ({ version: '9.9.10' }),
        now: () => 1798150000000,
        notifyDeps: {
            getOfflineReminder: () => ({
                notificationTypes: { systemUpdate: true },
                channels: [{ channel: 'webhook', enabled: true, endpoint: 'https://example.com/hook' }],
            }),
            addAdminInbox: (item) => {
                if (seenKeys.has(item.dedupeKey)) return null;
                seenKeys.add(item.dedupeKey);
                inboxItems.push(item);
                return 'id-2';
            },
            sendChannels: async (_channels, payload) => {
                pushedPayloads.push(payload);
                return [{ ok: true }];
            },
        },
    });
    await pushSvc.checkForUpdates();
    await pushSvc.checkForUpdates();
    assert.equal(inboxItems.length, 2);
    assert.equal(pushedPayloads.length, 1);
});
