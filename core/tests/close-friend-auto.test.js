const assert = require('node:assert/strict');
const test = require('node:test');

const {
    isCloseFriendAutomationEnabled,
    normalizeIntervalMinutes,
    closeFriendAutoConfigChanged,
    selectedGids,
    checkCloseFriendTick,
    resetCloseFriendAutoState,
} = require('../dist/services/close-friend-auto');

const noopSleep = async () => {};

test('密友自动化开关、间隔钳制与配置变更检测', () => {
    assert.equal(isCloseFriendAutomationEnabled({ close_friend_auto_enabled: false, close_friend_auto_claim_reward: true }), false);
    assert.equal(isCloseFriendAutomationEnabled({ close_friend_auto_enabled: true, close_friend_auto_claim_reward: false, close_friend_auto_place_item: false }), false);
    assert.equal(isCloseFriendAutomationEnabled({ close_friend_auto_enabled: true, close_friend_auto_claim_reward: true }), true);

    assert.equal(normalizeIntervalMinutes({ close_friend_auto_interval_minutes: 1 }), 5);
    assert.equal(normalizeIntervalMinutes({ close_friend_auto_interval_minutes: 9999 }), 1440);
    assert.equal(normalizeIntervalMinutes({}), 30);

    assert.deepEqual(selectedGids({ close_friend_auto_gids: ['1001', 'abc', '0', '1001', '2002'] }), ['1001', '2002']);
    assert.equal(
        closeFriendAutoConfigChanged(
            { close_friend_auto_enabled: true, close_friend_auto_gids: ['1001'] },
            { close_friend_auto_enabled: true, close_friend_auto_gids: ['1001', '2002'] },
        ),
        true,
    );
});

test('密友自动化：领奖去重、仅向选定好友放道具且校验每周额度', async () => {
    resetCloseFriendAutoState();
    const claimed = [];
    const placed = [];

    const auto = {
        close_friend_auto_enabled: true,
        close_friend_auto_claim_reward: true,
        close_friend_auto_place_item: true,
        close_friend_auto_gids: ['1001', '1002'],
    };

    const deps = {
        sleep: noopSleep,
        log: () => {},
        fetchInteractions: async () => ({
            interactions: [
                { gid: '1001', name: '好友甲', eventType: 1, createdAt: 1700000100 },
                { gid: '1002', name: '好友乙', eventType: 2, createdAt: 1700000200 },
            ],
        }),
        claimReward: async (gid, eventType) => {
            claimed.push(`${gid}:${eventType}`);
            return { ok: true };
        },
        getFriendInteractionItems: async () => ({
            items: [
                { itemId: '5001', name: '青蛙使坏瓶', targetKind: 'farm', count: 2 },
                { itemId: '5002', name: '地块道具', targetKind: 'land', count: 3 },
            ],
        }),
        fetchWeeklyIntimacy: async (gid) => ({
            remaining: gid === '1001' ? 10 : 0,
        }),
        placeItem: async (gid, itemId) => {
            placed.push(`${gid}:${itemId}`);
            return { ok: true, successCount: 1 };
        },
    };

    const first = await checkCloseFriendTick(auto, deps);
    assert.equal(first.skipped, false);
    assert.equal(first.claimed, 2);
    assert.equal(first.placed, 1, '仅给额度 > 0 的 1001 放置 farm 级道具');
    assert.equal(first.skippedPlacements, 1, '1002 额度为 0 跳过');
    assert.deepEqual(claimed, ['1001:1', '1002:2']);
    assert.deepEqual(placed, ['1001:5001']);

    // 第二轮同一互动记录不重复领奖
    const second = await checkCloseFriendTick(auto, deps);
    assert.equal(second.claimed, 0);
    assert.equal(second.skippedClaims, 2);
});

test('密友自动化：未勾选好友时绝不放道具', async () => {
    resetCloseFriendAutoState();
    let placedCount = 0;
    const res = await checkCloseFriendTick({
        close_friend_auto_enabled: true,
        close_friend_auto_claim_reward: false,
        close_friend_auto_place_item: true,
        close_friend_auto_gids: [],
    }, {
        sleep: noopSleep,
        log: () => {},
        getFriendInteractionItems: async () => ({ items: [{ itemId: '5001', targetKind: 'farm' }] }),
        placeItem: async () => { placedCount++; return { ok: true }; },
    });
    assert.equal(res.placed, 0);
    assert.equal(placedCount, 0);
});

test('密友自动化：支持指定道具、每日上限与库存保留', async () => {
    resetCloseFriendAutoState();
    const placed = [];
    let spentToday = 0;
    const budget = {
        spend: async (opts, fn) => {
            if (opts.limits?.item > 0 && spentToday >= opts.limits.item) {
                throw Object.assign(new Error('daily limit reached'), { code: 'AUTO_SPENDING_BLOCKED' });
            }
            spentToday += 1;
            return fn();
        },
    };
    const res = await checkCloseFriendTick({
        close_friend_auto_enabled: true,
        close_friend_auto_claim_reward: false,
        close_friend_auto_place_item: true,
        close_friend_auto_gids: ['1001', '1002', '1003'],
        close_friend_auto_item_id: 6011,
        close_friend_auto_daily_limit: 2,
        close_friend_auto_reserve: 1,
    }, {
        sleep: noopSleep,
        log: () => {},
        budget: () => budget,
        getFriendInteractionItems: async () => ({
            items: [
                { itemId: '5005', name: '足球', targetKind: 'farm', count: 5 },
                { itemId: '6011', name: '小兔子', targetKind: 'farm', count: 2 },
            ],
        }),
        fetchWeeklyIntimacy: async () => ({ remaining: 10 }),
        placeItem: async (gid, itemId) => {
            placed.push(`${gid}:${itemId}`);
            return { ok: true, successCount: 1 };
        },
    });
    // 库存 2、保留 1 -> 最多只放 1 个 6011，不会误放 5005
    assert.deepEqual(placed, ['1001:6011']);
    assert.equal(res.placed, 1);
});
