/**
 * 雪乡围炉预算托管服务：
 * - 免费领取「有福同享」每日奖励与已达标福气档位奖励；
 * - 按每日祈愿券预算与背包保留量执行单抽（10 券）或十连（100 券）；
 * - 按雪乡星尘保留量自动兑换指定商品（每轮最多兑换 1 件）。
 */
export {};

const { getAutomation } = require('../models/store');
const { runExclusiveAutomationTask } = require('./automation-lock');
const { runWithRequestClass } = require('../utils/request-context');
const { getSystemDateKey, log, logWarn, sleep } = require('../utils/utils');

const WINTER_WISH_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const WINTER_WISH_INITIAL_DELAY_MS = 115_000;
const WINTER_WISH_AFTER_SAVE_DELAY_MS = 3_000;
const STEP_SPACER_MS = 800;
const TICKET_COST_PER_WISH = 10;

let budgetDay = '';
let dailyUsedTickets = 0;

function syncBudgetDay(): void {
    const today = getSystemDateKey();
    if (today !== budgetDay) {
        budgetDay = today;
        dailyUsedTickets = 0;
    }
}

export function isWinterWishAutomationEnabled(automation: any = {}): boolean {
    if (!automation || typeof automation !== 'object') return false;
    return automation.winter_wish_auto_claim === true
        || automation.winter_wish_auto_draw === 1
        || automation.winter_wish_auto_draw === 10
        || Boolean(String(automation.winter_wish_auto_exchange_id || '').trim());
}

export function winterWishConfigChanged(prev: any = {}, next: any = {}): boolean {
    const keys = [
        'winter_wish_auto_claim',
        'winter_wish_auto_draw',
        'winter_wish_auto_max_tickets',
        'winter_wish_auto_reserve_tickets',
        'winter_wish_auto_exchange_id',
        'winter_wish_auto_reserve_stardust',
    ];
    return keys.some(key => prev?.[key] !== next?.[key]);
}

export function resetWinterWishAutoState(): void {
    budgetDay = '';
    dailyUsedTickets = 0;
}

export async function runWinterWishAutomation(
    automation: any,
    deps: {
        getWinterWishActivity: () => Promise<any>;
        drawWinterWish: (count: 1 | 10) => Promise<any>;
        exchangeWinterWishGoods: (goodsId: string, count: number) => Promise<any>;
        operateWinterWishShare: (action: string, input?: any) => Promise<any>;
        sleep?: (ms: number) => Promise<void>;
        log?: (...args: any[]) => void;
        logWarn?: (...args: any[]) => void;
    },
): Promise<{ claimedDaily: boolean; claimedMilestones: boolean; drawnCount: number; exchangedCount: number; skippedReason?: string }> {
    const result = { claimedDaily: false, claimedMilestones: false, drawnCount: 0, exchangedCount: 0 } as any;
    if (!isWinterWishAutomationEnabled(automation)) {
        return { ...result, skippedReason: 'disabled' };
    }
    syncBudgetDay();
    const pause = deps.sleep || sleep;
    const writeLog = deps.log || log;
    const writeWarn = deps.logWarn || logWarn;

    let state: any;
    try {
        state = await deps.getWinterWishActivity();
    } catch (error: any) {
        if (error?.code === 'WINTER_WISH_UNAVAILABLE') {
            return { ...result, skippedReason: 'unavailable' };
        }
        writeWarn('活动', `雪乡围炉状态读取失败: ${error?.message || error}`, {
            module: 'activity', event: '雪乡围炉自动', result: 'error',
        });
        return { ...result, skippedReason: 'read-error' };
    }

    if (!state?.active) {
        return { ...result, skippedReason: 'inactive' };
    }

    // 1. 免费领取有福同享每日奖励与福气里程碑
    if (automation.winter_wish_auto_claim === true) {
        if (state.share?.canClaimDaily) {
            try {
                const res = await deps.operateWinterWishShare('daily', {});
                result.claimedDaily = true;
                if (res?.activity) state = res.activity;
                writeLog('活动', '雪乡围炉自动领取有福同享每日奖励完成', {
                    module: 'activity', event: '雪乡围炉自动', result: 'ok', action: 'daily',
                });
                await pause(STEP_SPACER_MS);
            } catch (error: any) {
                writeWarn('活动', `雪乡围炉领取每日奖励失败: ${error?.message || error}`, {
                    module: 'activity', event: '雪乡围炉自动', result: 'error', action: 'daily',
                });
            }
        }
        if (state.share?.canClaimMilestones) {
            try {
                const res = await deps.operateWinterWishShare('milestones', {});
                result.claimedMilestones = true;
                if (res?.activity) state = res.activity;
                writeLog('活动', '雪乡围炉自动领取福气值档位奖励完成', {
                    module: 'activity', event: '雪乡围炉自动', result: 'ok', action: 'milestones',
                });
                await pause(STEP_SPACER_MS);
            } catch (error: any) {
                writeWarn('活动', `雪乡围炉领取福气档位失败: ${error?.message || error}`, {
                    module: 'activity', event: '雪乡围炉自动', result: 'error', action: 'milestones',
                });
            }
        }
    }

    // 2. 按预算与保留量执行围炉祈愿（单轮最多执行 1 次单抽或十连）
    const drawMode = automation.winter_wish_auto_draw === 10 ? 10 : (automation.winter_wish_auto_draw === 1 ? 1 : 0);
    if ((drawMode === 1 || drawMode === 10) && state.wish) {
        const ticketCost = drawMode * TICKET_COST_PER_WISH;
        const maxTickets = Math.max(ticketCost, Math.min(3000, Math.floor(Number(automation.winter_wish_auto_max_tickets) || 100)));
        const reserveTickets = Math.max(0, Math.floor(Number(automation.winter_wish_auto_reserve_tickets) || 0));
        const balance = Math.max(0, Number(state.wish.ticketBalance || 0));
        const canDrawByLimit = state.wish.dailyLimit <= 0
            || Number(state.wish.dailyRemaining ?? 0) >= drawMode;
        if (canDrawByLimit
            && balance >= ticketCost
            && balance - ticketCost >= reserveTickets
            && dailyUsedTickets + ticketCost <= maxTickets) {
            try {
                const res = await deps.drawWinterWish(drawMode);
                dailyUsedTickets += ticketCost;
                result.drawnCount = drawMode;
                if (res?.activity) state = res.activity;
                writeLog('活动', `雪乡围炉自动祈愿 ${drawMode} 次（消耗祈愿券 ×${ticketCost}，今日托管已用 ${dailyUsedTickets}/${maxTickets}）`, {
                    module: 'activity', event: '雪乡围炉自动', result: 'ok', action: 'draw', count: drawMode,
                });
                await pause(STEP_SPACER_MS);
            } catch (error: any) {
                writeWarn('活动', `雪乡围炉自动祈愿失败: ${error?.message || error}`, {
                    module: 'activity', event: '雪乡围炉自动', result: 'error', action: 'draw',
                });
            }
        }
    }

    // 3. 按星尘保留量自动兑换指定商品（单轮最多兑换 1 件）
    const exchangeId = String(automation.winter_wish_auto_exchange_id || '').trim();
    if (exchangeId && Array.isArray(state.shop?.goods)) {
        const goods = state.shop.goods.find((row: any) => String(row.id) === exchangeId);
        const reserveDust = Math.max(0, Math.floor(Number(automation.winter_wish_auto_reserve_stardust) || 0));
        const dustBalance = Math.max(0, Number(state.wish?.stardustBalance || 0));
        const dustCost = (goods?.costs || [])
            .filter((cost: any) => String(cost.id) === '1055')
            .reduce((sum: number, cost: any) => sum + Number(cost.count || 0), 0);
        if (goods?.exchangeable && goods?.affordable && dustBalance - dustCost >= reserveDust) {
            try {
                const res = await deps.exchangeWinterWishGoods(exchangeId, 1);
                result.exchangedCount = 1;
                if (res?.activity) state = res.activity;
                writeLog('活动', `雪乡围炉自动兑换「${goods.name}」×1（消耗星尘 ×${dustCost}）`, {
                    module: 'activity', event: '雪乡围炉自动', result: 'ok', action: 'exchange', goodsId: exchangeId,
                });
            } catch (error: any) {
                writeWarn('活动', `雪乡围炉自动兑换失败: ${error?.message || error}`, {
                    module: 'activity', event: '雪乡围炉自动', result: 'error', action: 'exchange', goodsId: exchangeId,
                });
            }
        }
    }

    return result;
}

export function stopWinterWishTimer(scheduler: any): void {
    scheduler.clear('winter_wish_auto_initial');
    scheduler.clear('winter_wish_auto_interval');
    scheduler.clear('winter_wish_auto_after_save');
}

export function startWinterWishTimer(
    scheduler: any,
    canRun: () => boolean,
    options: { afterSave?: boolean } = {},
): void {
    if (!isWinterWishAutomationEnabled(getAutomation())) {
        stopWinterWishTimer(scheduler);
        return;
    }
    const tick = async () => {
        if (!canRun() || !isWinterWishAutomationEnabled(getAutomation())) return;
        await runExclusiveAutomationTask('winter_wish_auto', async () => {
            if (!canRun()) return;
            const auto = getAutomation();
            if (!isWinterWishAutomationEnabled(auto)) return;
            const activityCenter = require('./activity-center');
            await runWithRequestClass('farm', () => runWinterWishAutomation(auto, {
                getWinterWishActivity: () => activityCenter.getWinterWishActivity(),
                drawWinterWish: (count: 1 | 10) => activityCenter.drawWinterWish(count),
                exchangeWinterWishGoods: (goodsId: string, count: number) => activityCenter.exchangeWinterWishGoods(goodsId, count),
                operateWinterWishShare: (action: string, input?: any) => activityCenter.operateWinterWishShare(action, input),
            }));
        }, { detached: true });
    };
    stopWinterWishTimer(scheduler);
    const delayMs = options.afterSave ? WINTER_WISH_AFTER_SAVE_DELAY_MS : WINTER_WISH_INITIAL_DELAY_MS;
    scheduler.setTimeoutTask(options.afterSave ? 'winter_wish_auto_after_save' : 'winter_wish_auto_initial', delayMs, () => {
        tick().catch(() => null);
    });
    scheduler.setIntervalTask('winter_wish_auto_interval', WINTER_WISH_CHECK_INTERVAL_MS, () => {
        tick().catch(() => null);
    });
}
