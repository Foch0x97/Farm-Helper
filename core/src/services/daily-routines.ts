import { saveRoutineSnapshot } from '../models/routine-snapshots';

const { CONFIG } = require('../config/config');
const { getAutomation } = require('../models/store');
const { checkAndClaimEmails, getEmailDailyState } = require('./email');
const { buyFreeGifts, getFreeGiftDailyState } = require('./mall');
const { performDailyMonthCardGift, getMonthCardDailyState } = require('./monthcard');
const { performDailyVipGift, getVipDailyState } = require('./qqvip');
const { checkDailyShareStatus, getShareDailyState } = require('./share');
const { getTaskClaimDailyState, getTaskDailyStateLikeApp, getGrowthTaskStateLikeApp } = require('./task');
const { openCharitySettlementGiftPacksSilently } = require('./warehouse');
const ranchDaily = require('./ranch/daily');
const { getSystemDateKey, log } = require('../utils/utils');

const dailySteps: Array<(force: boolean) => Promise<unknown>> = [
    () => checkAndClaimEmails(),
    () => openCharitySettlementGiftPacksSilently(),
    checkDailyShareStatus,
    performDailyMonthCardGift,
    buyFreeGifts,
    performDailyVipGift,
];

export async function runDailyRoutines(canRun: () => boolean, force: boolean): Promise<void> {
    try {
        for (const step of dailySteps) {
            if (!canRun()) return;
            await step(force);
        }
    } catch (error) {
        log('系统', `每日任务调度失败: ${(error as Error).message}`, { module: 'system', event: '每日任务', result: 'error' });
    }
}

export async function getDailyGiftOverview(mode: 'live' | 'cached', propagateErrors = false) {
    const auto = getAutomation() || {};
    const task = mode === 'live' && getTaskDailyStateLikeApp
        ? await getTaskDailyStateLikeApp(propagateErrors)
        : (getTaskClaimDailyState ? getTaskClaimDailyState() : { doneToday: false, lastClaimAt: 0 });
    const growthTask = mode === 'live' && getGrowthTaskStateLikeApp
        ? await getGrowthTaskStateLikeApp(propagateErrors)
        : { doneToday: false, completedCount: 0, totalCount: 0, tasks: [] };
    const email = getEmailDailyState ? getEmailDailyState() : { doneToday: false, lastCheckAt: 0 };
    const free = getFreeGiftDailyState ? getFreeGiftDailyState() : { doneToday: false, lastClaimAt: 0 };
    const share = getShareDailyState ? getShareDailyState() : { doneToday: false, lastClaimAt: 0 };
    const vip = getVipDailyState ? getVipDailyState() : { doneToday: false, lastClaimAt: 0 };
    const month = getMonthCardDailyState ? getMonthCardDailyState() : { doneToday: false, lastClaimAt: 0 };

    return {
        date: getSystemDateKey(),
        timeZone: CONFIG.timeZone,
        tasks: Array.isArray(task.tasks) ? task.tasks : [],
        growth: {
            key: 'growth_task',
            label: '成长任务',
            doneToday: !!growthTask.doneToday,
            completedCount: Number(growthTask.completedCount || 0),
            totalCount: Number(growthTask.totalCount || 0),
            currentTask: growthTask.currentTask || null,
            tasks: Array.isArray(growthTask.tasks) ? growthTask.tasks : [],
        },
        ranch: ranchDaily.getOverview(!!auto.ranch_task, !!auto.ranch_share, !!auto.ranch_daily_benefit),
        gifts: [
            {
                key: 'task_claim',
                label: '每日任务',
                enabled: !!auto.task,
                doneToday: !!task.doneToday,
                lastAt: Number(task.lastClaimAt || 0),
                completedCount: Number(task.completedCount || 0),
                totalCount: Number(task.totalCount || 3),
            },
            // 以下功能默认启用，enabled 固定为 true
            {
                key: 'email_rewards',
                label: '邮箱奖励',
                enabled: true,
                doneToday: email.doneToday,
                lastAt: email.lastCheckAt,
                nextAt: email.nextCheckAt,
                scheduledHour: email.scheduledHour,
                result: email.result,
                lastError: email.lastError,
            },
            { key: 'mall_free_gifts', label: '商城免费礼包', enabled: true, doneToday: !!free.doneToday, lastAt: Number(free.lastClaimAt || 0) },
            {
                key: 'daily_share',
                label: '分享礼包',
                enabled: true,
                mode: 'auto_claim',
                doneToday: !!share.doneToday,
                checkedToday: !!share.checkedToday,
                checkStatus: String(share.checkStatus || 'unchecked'),
                canShare: typeof share.canShare === 'boolean' ? share.canShare : null,
                lastAt: Number(share.lastClaimAt || share.lastCheckAt || 0),
            },
            {
                key: 'vip_daily_gift',
                label: '会员礼包',
                enabled: true,
                doneToday: !!vip.doneToday,
                lastAt: Math.max(Number(vip.lastClaimAt || 0), Number(vip.lastCheckAt || 0)),
                isVip: typeof vip.isVip === 'boolean' ? vip.isVip : null,
                hasGift: typeof vip.hasGift === 'boolean' ? vip.hasGift : null,
                canClaim: typeof vip.canClaim === 'boolean' ? vip.canClaim : null,
                result: vip.result || '',
                lastError: vip.lastError || '',
            },
            {
                key: 'month_card_gift',
                label: '月卡礼包',
                enabled: true,
                doneToday: !!month.doneToday,
                lastAt: Number(month.lastClaimAt || month.lastCheckAt || 0),
                hasCard: Object.hasOwn(month, 'hasCard') ? !!month.hasCard : undefined,
                hasClaimable: Object.hasOwn(month, 'hasClaimable') ? !!month.hasClaimable : undefined,
                result: month.result || '',
            },
        ],
    };
}

export async function persistDailyRoutineSnapshot(accountId: string): Promise<void> {
    const snapshot = await getDailyGiftOverview('cached');
    saveRoutineSnapshot(accountId, snapshot);
}
