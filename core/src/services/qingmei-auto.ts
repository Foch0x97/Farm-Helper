export {};
/**
 * 琼酿换万金：每日自动领取免费黑布林种子。
 */
const { getSystemDateKey, log, logWarn } = require('../utils/utils');

let doneDateKey = '';

export function resetQingMeiDailySeedState(): void {
    doneDateKey = '';
}

export async function runQingMeiDailySeedAutomation(
    readAutomation: () => any,
    canRun: () => boolean,
    deps: {
        getCurrent?: () => Promise<any>;
        claim?: () => Promise<any>;
        getDateKey?: () => string;
    } = {},
): Promise<{ status: 'disabled' | 'done_today' | 'inactive' | 'claimed' | 'already_claimed' }> {
    const automation = readAutomation() || {};
    if (automation.qingmei_auto_daily_seed !== true || !canRun()) {
        return { status: 'disabled' };
    }
    const today = (deps.getDateKey || getSystemDateKey)();
    if (doneDateKey === today) {
        return { status: 'done_today' };
    }
    const activityCenter = require('./activity-center');
    const getCurrent = deps.getCurrent || activityCenter.getCurrentQingMeiActivity;
    const claim = deps.claim || activityCenter.claimQingMeiDailySeed;

    const current = await getCurrent();
    if (!current) {
        return { status: 'inactive' };
    }
    if (current.dailySeed?.claimed) {
        doneDateKey = today;
        return { status: 'already_claimed' };
    }
    if (!canRun() || readAutomation()?.qingmei_auto_daily_seed !== true) {
        return { status: 'disabled' };
    }
    try {
        const result = await claim();
        doneDateKey = today;
        const rewards = Array.isArray(result?.rewards)
            ? result.rewards.map((item: any) => `${item.name || '黑布林种子'} ×${item.count || 1}`).join('、')
            : '';
        log('活动', rewards ? `琼酿换万金已自动领取每日种子：${rewards}` : (result?.message || '琼酿换万金已自动领取每日黑布林种子'), {
            module: 'activity',
            event: '琼酿每日领种',
            result: 'ok',
        });
        return { status: 'claimed' };
    } catch (error: any) {
        logWarn('活动', `琼酿换万金自动领取每日种子失败：${error?.message || error}`, {
            module: 'activity',
            event: '琼酿每日领种',
            result: 'error',
        });
        throw error;
    }
}
