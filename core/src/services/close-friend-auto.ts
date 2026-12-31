/**
 * 密友自动化服务：自动领取密友互动奖励 & 向选定好友农场放置农场级互动道具。
 *
 * 安全约束：
 * - 主开关默认关闭；放道具仅对用户显式勾选的 GID 执行，绝不自动遍历全部好友。
 * - 领奖按 (gid, eventType, createdAt) 去重，单轮上限 12 条。
 * - 放道具前先查每周亲密度额度，额度为 0 跳过，单轮上限 8 条，步间隔 800ms。
 */
export {};

const { getSystemDateKey, log, sleep } = require('../utils/utils');

const CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_DEFAULT = 30;
const CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_MIN = 5;
const CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_MAX = 1440;
const CLOSE_FRIEND_AUTO_STEP_SPACER_MS = 800;
const CLOSE_FRIEND_AUTO_MAX_PLACEMENTS_PER_RUN = 8;
const CLOSE_FRIEND_AUTO_MAX_CLAIMS_PER_RUN = 12;
const CLOSE_FRIEND_INITIAL_DELAY_MS = 95_000;

const CLOSE_FRIEND_AUTO_KEYS = [
    'close_friend_auto_enabled',
    'close_friend_auto_place_item',
    'close_friend_auto_claim_reward',
    'close_friend_auto_item_id',
    'close_friend_auto_daily_limit',
    'close_friend_auto_reserve',
] as const;

const claimedKeys = new Map<string, number>();
let lastSkipLogDay = '';
let lastSkipLogKey = '';
let lastScheduledIntervalMs = 0;

export function normalizeIntervalMinutes(automation: any = {}): number {
    const raw = Number(automation?.close_friend_auto_interval_minutes);
    if (!Number.isFinite(raw) || raw <= 0) return CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_DEFAULT;
    return Math.max(
        CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_MIN,
        Math.min(CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_MAX, Math.floor(raw)),
    );
}

export function isCloseFriendAutomationEnabled(automation: any = {}): boolean {
    if (automation?.firework_auto_enabled === true) return true;
    if (automation?.close_friend_auto_enabled !== true) return false;
    return automation?.close_friend_auto_place_item === true || automation?.close_friend_auto_claim_reward === true;
}

export function closeFriendAutoIntervalMs(automation: any = {}): number {
    return normalizeIntervalMinutes(automation) * 60 * 1000;
}

export function selectedGids(automation: any = {}): string[] {
    const list = Array.isArray(automation?.close_friend_auto_gids) ? automation.close_friend_auto_gids : [];
    const seen = new Set<string>();
    for (const entry of list) {
        const gid = String(entry ?? '').trim();
        if (/^[1-9]\d*$/.test(gid)) seen.add(gid);
    }
    return [...seen];
}

function sameGidList(a: any, b: any): boolean {
    const left = (Array.isArray(a) ? a : []).map(item => String(item)).sort();
    const right = (Array.isArray(b) ? b : []).map(item => String(item)).sort();
    if (left.length !== right.length) return false;
    return left.every((item, index) => item === right[index]);
}

const CLOSE_FRIEND_AUTO_NUMERIC_KEYS = new Set<string>([
    'close_friend_auto_item_id',
    'close_friend_auto_daily_limit',
    'close_friend_auto_reserve',
]);

export function closeFriendAutoConfigChanged(prevAutomation: any = {}, nextAutomation: any = {}): boolean {
    if (JSON.stringify(Object.entries(prevAutomation).filter(([key]) => key.startsWith('firework_')))
        !== JSON.stringify(Object.entries(nextAutomation).filter(([key]) => key.startsWith('firework_')))) return true;
    for (const key of CLOSE_FRIEND_AUTO_KEYS) {
        if (CLOSE_FRIEND_AUTO_NUMERIC_KEYS.has(key)) {
            if (Number(prevAutomation?.[key] || 0) !== Number(nextAutomation?.[key] || 0)) return true;
        } else if (Boolean(prevAutomation?.[key]) !== Boolean(nextAutomation?.[key])) {
            return true;
        }
    }
    if (normalizeIntervalMinutes(prevAutomation) !== normalizeIntervalMinutes(nextAutomation)) return true;
    return !sameGidList(prevAutomation?.close_friend_auto_gids, nextAutomation?.close_friend_auto_gids);
}

function cfLog(message: string, result: string, meta: any = {}): void {
    log('密友', message, { module: 'close-friend', event: 'close_friend_auto', result, ...meta });
}

function skipOnce(key: string, message: string): void {
    const day = getSystemDateKey();
    if (day === lastSkipLogDay && key === lastSkipLogKey) return;
    lastSkipLogDay = day;
    lastSkipLogKey = key;
    cfLog(message, 'skip', { action: key });
}

function claimKeyOf(interaction: any): string {
    return [
        String(interaction?.gid ?? ''),
        String(interaction?.eventType ?? ''),
        String(interaction?.createdAt ?? ''),
    ].join(':');
}

function pruneClaimedKeys(): void {
    if (claimedKeys.size <= 200) return;
    const cutoff = Date.now() - 7 * 24 * 3600_000;
    for (const [key, at] of claimedKeys) {
        if (at < cutoff) claimedKeys.delete(key);
    }
}

export function resetCloseFriendAutoState(): void {
    claimedKeys.clear();
    lastSkipLogDay = '';
    lastSkipLogKey = '';
    lastScheduledIntervalMs = 0;
}

function isInteractionLimitErrorLike(errorOrResult: any): boolean {
    const text = String(errorOrResult?.message || errorOrResult?.error || errorOrResult || '');
    return /上限|已满|limit|同时存在|最多/i.test(text);
}

function resolveDeps(overrides: any = {}): any {
    const closeFriend = require('./close-friend');
    const interactionItems = require('./friend-interaction-items');
    return {
        fetchInteractions: overrides.fetchInteractions || closeFriend.fetchInteractions,
        fetchWeeklyIntimacy: overrides.fetchWeeklyIntimacy || closeFriend.fetchWeeklyIntimacy,
        claimReward: overrides.claimReward || closeFriend.claimCloseFriendReward,
        getFriendInteractionItems: overrides.getFriendInteractionItems || interactionItems.getFriendInteractionItems,
        placeItem: overrides.placeItem || interactionItems.useFriendFarmInteractionItem,
        isInteractionLimitError: overrides.isInteractionLimitError || isInteractionLimitErrorLike,
        budget: overrides.budget,
        log: overrides.log || cfLog,
        sleep: overrides.sleep || sleep,
    };
}

export interface CloseFriendAutoSummary {
    skipped: boolean;
    reason?: string;
    claimed: number;
    placed: number;
    skippedClaims: number;
    skippedPlacements: number;
    errors: number;
}

export async function checkCloseFriendTick(automation: any = {}, overrides: any = {}): Promise<CloseFriendAutoSummary> {
    const deps = resolveDeps(overrides);
    const pause = typeof deps.sleep === 'function' ? deps.sleep : sleep;
    const summary: CloseFriendAutoSummary = {
        skipped: false,
        claimed: 0,
        placed: 0,
        skippedClaims: 0,
        skippedPlacements: 0,
        errors: 0,
    };

    if (!isCloseFriendAutomationEnabled(automation)) {
        skipOnce('disabled', '密友自动化未开启，跳过本轮');
        return { ...summary, skipped: true, reason: 'disabled' };
    }

    if (automation?.close_friend_auto_enabled === true && automation?.close_friend_auto_claim_reward === true) {
        let interactions: any[] = [];
        try {
            const result = await deps.fetchInteractions();
            interactions = Array.isArray(result?.interactions) ? result.interactions : [];
        } catch (error: any) {
            summary.errors++;
            deps.log(`密友互动记录读取失败：${error?.message || error}`, 'error', { action: 'read-interactions' });
        }

        for (const interaction of interactions.slice(0, CLOSE_FRIEND_AUTO_MAX_CLAIMS_PER_RUN * 2)) {
            if (summary.claimed >= CLOSE_FRIEND_AUTO_MAX_CLAIMS_PER_RUN) break;
            const gid = String(interaction?.gid ?? '');
            if (!/^[1-9]\d*$/.test(gid)) continue;
            const eventType = Math.max(1, Number(interaction?.eventType) || 1);
            const key = claimKeyOf(interaction);
            if (claimedKeys.has(key)) {
                summary.skippedClaims++;
                continue;
            }
            try {
                await deps.claimReward(gid, eventType);
                claimedKeys.set(key, Date.now());
                summary.claimed++;
                deps.log(
                    `已领取密友「${interaction?.name || `GID:${gid}`}」的奖励（事件 ${eventType}）`,
                    'success',
                    { gid, action: 'claim-reward' },
                );
                await pause(CLOSE_FRIEND_AUTO_STEP_SPACER_MS);
            } catch (error: any) {
                summary.errors++;
                deps.log(
                    `密友奖励领取失败（GID ${gid}，事件 ${eventType}）：${error?.message || error}`,
                    'error',
                    { gid, action: 'claim-reward' },
                );
                break;
            }
        }
        pruneClaimedKeys();
    }

    if (automation?.close_friend_auto_enabled === true && automation?.close_friend_auto_place_item === true) {
        const gids = selectedGids(automation);
        if (gids.length === 0) {
            skipOnce('no-targets', '密友自动化未选定好友，跳过放道具');
        } else {
            const selectedItemId = Number(automation?.close_friend_auto_item_id) || 0;
            const dailyLimit = Math.max(0, Math.floor(Number(automation?.close_friend_auto_daily_limit) || 0));
            const reserve = Math.max(0, Math.floor(Number(automation?.close_friend_auto_reserve) || 0));
            const getBudget = () => (typeof deps.budget === 'function'
                ? deps.budget()
                : require('./automatic-spending').currentAutomaticSpending());
            let items: any[] = [];
            try {
                const inventory = await deps.getFriendInteractionItems();
                items = (Array.isArray(inventory?.items) ? inventory.items : [])
                    .filter((item: any) => ![6001, 6002].includes(Number(item.itemId))
                        && String(item?.targetKind || '') === 'farm'
                        && /^[1-9]\d*$/.test(String(item?.itemId ?? ''))
                        && (!selectedItemId || Number(item.itemId) === selectedItemId))
                    .sort((a: any, b: any) => (Number(a.nearestExpireTime) || Infinity) - (Number(b.nearestExpireTime) || Infinity));
            } catch (error: any) {
                summary.errors++;
                deps.log(`互动道具库存读取失败：${error?.message || error}`, 'error', { action: 'read-items' });
            }

            const remainingStock = new Map<string, number>(
                items.map((item: any) => [String(item.itemId), Number(item?.count ?? 1)]),
            );

            let dailyLimitHit = false;
            for (const gid of gids) {
                if (dailyLimitHit || summary.placed >= CLOSE_FRIEND_AUTO_MAX_PLACEMENTS_PER_RUN) break;
                for (const item of items) {
                    if (dailyLimitHit || summary.placed >= CLOSE_FRIEND_AUTO_MAX_PLACEMENTS_PER_RUN) break;
                    const itemId = String(item.itemId);
                    const itemName = String(item?.name || itemId);
                    const currentStock = remainingStock.get(itemId) ?? 0;
                    if (currentStock <= reserve) {
                        summary.skippedPlacements++;
                        skipOnce(`reserve-${itemId}`, `「${itemName}」库存 ${currentStock} 未高于保留数 ${reserve}，跳过放置`);
                        continue;
                    }

                    try {
                        const weekly = await deps.fetchWeeklyIntimacy(gid, itemId);
                        if (Number(weekly?.remaining) <= 0) {
                            summary.skippedPlacements++;
                            skipOnce(`weekly-${gid}-${itemId}`, `GID ${gid} 的「${itemName}」本周亲密度额度已用完，跳过`);
                            continue;
                        }
                    } catch (error: any) {
                        skipOnce(
                            `weekly-check-${gid}-${itemId}`,
                            `GID ${gid} 的亲密度额度查询失败（${error?.message || error}），本轮仍尝试放置，由服务端判定`,
                        );
                    }

                    try {
                        const runPlace = () => deps.placeItem(gid, itemId, true);
                        const result = dailyLimit > 0
                            ? await getBudget().spend({
                                scope: 'close-friend-item',
                                target: `${gid}:${itemId}`,
                                costs: { item: 1 },
                                balances: { item: currentStock },
                                limits: { item: dailyLimit },
                                reserves: { item: reserve },
                            }, runPlace)
                            : await runPlace();
                        if (Number(result?.successCount) > 0 || result?.ok === true) {
                            summary.placed++;
                            remainingStock.set(itemId, Math.max(0, currentStock - 1));
                            deps.log(`已在 GID ${gid} 的农场放置「${itemName}」`, 'success', {
                                gid, itemId, action: 'place-item',
                            });
                        } else if (deps.isInteractionLimitError(result)) {
                            summary.skippedPlacements++;
                            skipOnce(`limit-${gid}-${itemId}`, `GID ${gid} 的农场这类道具已达同时在场上限，跳过`);
                        } else {
                            summary.errors++;
                            deps.log(
                                `GID ${gid} 放置「${itemName}」未确认：${result?.message || '未知结果'}`,
                                'error',
                                { gid, itemId, action: 'place-item' },
                            );
                        }
                        await pause(CLOSE_FRIEND_AUTO_STEP_SPACER_MS);
                    } catch (error: any) {
                        if (error?.code === 'AUTO_SPENDING_BLOCKED') {
                            dailyLimitHit = true;
                            summary.skippedPlacements++;
                            skipOnce('daily-limit', `密友互动道具已达每日放置上限（${dailyLimit} 个），今日暂不再放置`);
                            break;
                        }
                        if (deps.isInteractionLimitError(error)) {
                            summary.skippedPlacements++;
                            skipOnce(`limit-${gid}-${itemId}`, `GID ${gid} 的农场这类道具已达同时在场上限，跳过`);
                        } else {
                            summary.errors++;
                            deps.log(
                                `GID ${gid} 放置「${itemName}」失败：${error?.message || error}`,
                                'error',
                                { gid, itemId, action: 'place-item' },
                            );
                        }
                    }
                }
            }
        }
    }

    cfLog(
        `密友自动化本轮结束：领奖 ${summary.claimed}、放道具 ${summary.placed}、跳过 ${summary.skippedClaims + summary.skippedPlacements}、异常 ${summary.errors}`,
        summary.errors ? 'error' : 'ok',
        summary,
    );
    return summary;
}

async function runCloseFriendScheduledTick(scheduler: any, isReady: () => boolean): Promise<void> {
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const automation = getAutomation() || {};
    if (!isCloseFriendAutomationEnabled(automation)) {
        stopCloseFriendTimer(scheduler);
        return;
    }
    await runExclusiveAutomationTask('close_friend', async () => {
        if (!isReady()) return;
        try {
            await checkCloseFriendTick(getAutomation() || {});
            await require('./firework-auto').runFireworkAutomation(getAutomation() || {});
        } catch (error: any) {
            cfLog(`密友自动化执行异常：${error?.message || error}`, 'error', { action: 'tick' });
        }
    });
}

export function stopCloseFriendTimer(scheduler: any): void {
    if (!scheduler) return;
    scheduler.clear('close_friend_initial');
    scheduler.clear('close_friend_interval');
    lastScheduledIntervalMs = 0;
}

export function startCloseFriendTimer(scheduler: any, isReady: () => boolean, forceReset = false): void {
    if (!scheduler) return;
    const { getAutomation } = require('../models/store');
    const automation = getAutomation() || {};
    if (!isReady() || !isCloseFriendAutomationEnabled(automation)) {
        stopCloseFriendTimer(scheduler);
        return;
    }
    const intervalMs = closeFriendAutoIntervalMs(automation);
    if (!forceReset && lastScheduledIntervalMs === intervalMs && typeof scheduler.has === 'function' && scheduler.has('close_friend_interval')) {
        return;
    }
    stopCloseFriendTimer(scheduler);
    lastScheduledIntervalMs = intervalMs;
    scheduler.setTimeoutTask('close_friend_initial', CLOSE_FRIEND_INITIAL_DELAY_MS, () => {
        runCloseFriendScheduledTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('close_friend_interval', intervalMs, () => {
        runCloseFriendScheduledTick(scheduler, isReady).catch(() => null);
    });
}

module.exports = {
    CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_DEFAULT,
    CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_MIN,
    CLOSE_FRIEND_AUTO_INTERVAL_MINUTES_MAX,
    CLOSE_FRIEND_AUTO_MAX_PLACEMENTS_PER_RUN,
    CLOSE_FRIEND_AUTO_MAX_CLAIMS_PER_RUN,
    isCloseFriendAutomationEnabled,
    closeFriendAutoIntervalMs,
    closeFriendAutoConfigChanged,
    normalizeIntervalMinutes,
    selectedGids,
    checkCloseFriendTick,
    resetCloseFriendAutoState,
    startCloseFriendTimer,
    stopCloseFriendTimer,
};
