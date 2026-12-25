import { currentAutomaticSpending } from './automatic-spending';

const { getAutomation } = require('../models/store');
const { getShopInfo, buySlot, GOLD_ITEM_ID } = require('./rare-shop');
const { getIllustratedSnapshot } = require('./illustrated');
const { getBag, getBagItems, isItemLocked } = require('./warehouse');
const { getServerTimeSec, log } = require('../utils/utils');

/** 未知临时错误连续失败上限与退避时长；换轮次或成功后自动清零。 */
const RARE_SHOP_MAX_CONSECUTIVE_FAILURES = 3;
const RARE_SHOP_FAILURE_BACKOFF_MS = [60 * 60 * 1000, 4 * 60 * 60 * 1000];
const NON_RETRYABLE_AD_CODES = new Set(['RARE_SHOP_AD_NOT_COMPLETED', 'RARE_SHOP_AD_PERIOD_USED']);

let failureCycleKey = '';
let consecutiveFailures = 0;
let nextRetryAtMs = 0;

export function resetRareShopFailureState() {
    failureCycleKey = '';
    consecutiveFailures = 0;
    nextRetryAtMs = 0;
}

export function startRareShopTimer(scheduler: any, canRun: () => boolean, exclusive: (work: () => Promise<void>) => Promise<unknown>) {
    scheduler.clear('rare_shop_interval');
    resetRareShopFailureState();
    if (!getAutomation().rare_shop_auto_buy) return;
    scheduler.setIntervalTask('rare_shop_interval', 10 * 60 * 1000, () => {
        void exclusive(() => checkRareShop(canRun)).catch((cause: Error) => {
            log('商城', `稀有商店检查未完成：${cause.message}`, { module: 'shop', event: '稀有商店', result: 'error' });
        });
    }, { runImmediately: true });
}

export async function checkRareShop(canRun: () => boolean, nowMs: number = Date.now()) {
    const settings = getAutomation();
    const active = () => {
        const current = getAutomation();
        return canRun() && current.rare_shop_auto_buy === true && current.rare_shop_daily_gold === settings.rare_shop_daily_gold
            && current.rare_shop_only_uncollected === settings.rare_shop_only_uncollected;
    };
    if (!active()) return;
    const dailyGoldLimit = Math.max(0, Number(settings.rare_shop_daily_gold) || 0);
    const spending = currentAutomaticSpending();
    if (dailyGoldLimit > 0 && spending.usage('rare-shop', '1001') >= BigInt(dailyGoldLimit)) return;
    const shop = await getShopInfo();
    if (shop.nextRefreshTime <= getServerTimeSec()) return;
    const cycleKey = String(shop.nextRefreshTime || '');
    if (cycleKey && cycleKey !== failureCycleKey) {
        failureCycleKey = cycleKey;
        consecutiveFailures = 0;
        nextRetryAtMs = 0;
    }
    if (consecutiveFailures >= RARE_SHOP_MAX_CONSECUTIVE_FAILURES || nextRetryAtMs > nowMs) return;
    const goods = shop.goods.filter((item: any) => item.priceId === GOLD_ITEM_ID && item.price > 0 && item.remaining > 0);
    if (!goods.length) return;
    const eligible = settings.rare_shop_only_uncollected
        ? new Set((await getIllustratedSnapshot()).mutant.items.filter((item: any) => !item.unlocked).map((item: any) => item.seedId))
        : null;
    for (const item of goods) {
        if (!active() || shop.nextRefreshTime <= getServerTimeSec()) return;
        if (eligible && !eligible.has(item.itemId)) continue;
        const balance = getBagItems(await getBag())
            .filter((entry: any) => Number(entry.id) === GOLD_ITEM_ID && !isItemLocked(entry))
            .reduce((sum: bigint, entry: any) => sum + BigInt(String(entry.count)), 0n);
        const unitPrice = BigInt(item.price);
        let maxAffordable = unitPrice > 0n ? Number(balance / unitPrice) : 0;
        if (dailyGoldLimit > 0) {
            const remainingBudget = BigInt(dailyGoldLimit) - spending.usage('rare-shop', '1001');
            if (remainingBudget <= 0n) return;
            maxAffordable = Math.min(maxAffordable, Number(remainingBudget / unitPrice));
        }
        const buyCount = Math.min(Number(item.remaining) || 0, maxAffordable);
        if (buyCount < 1) continue;
        const totalCost = unitPrice * BigInt(buyCount);
        try {
            await spending.spend({
                scope: 'rare-shop',
                once: buyCount >= Number(item.remaining),
                target: `${shop.nextRefreshTime}:${item.index}:${item.itemId}:${item.remaining}`,
                costs: { '1001': totalCost.toString() },
                balances: { '1001': balance.toString() },
                limits: dailyGoldLimit > 0 ? { '1001': dailyGoldLimit } : undefined,
            }, () => buySlot(item.index, buyCount, { ...item, nextRefreshTime: shop.nextRefreshTime }, active));
            consecutiveFailures = 0;
            nextRetryAtMs = 0;
            log('商城', `已自动购买 ${buyCount} 颗稀有种子`, { module: 'shop', event: '稀有商店', result: 'ok' });
        } catch (cause: any) {
            if (cause.code === 'AUTO_SPENDING_BLOCKED' || cause.confirmedRejected === true) continue;
            if (NON_RETRYABLE_AD_CODES.has(String(cause.code || ''))) {
                consecutiveFailures = RARE_SHOP_MAX_CONSECUTIVE_FAILURES;
                nextRetryAtMs = 0;
                log('商城', `稀有商店本轮不再重试：${cause.message}`, { module: 'shop', event: '稀有商店', result: 'skipped' });
                return;
            }
            consecutiveFailures = Math.min(RARE_SHOP_MAX_CONSECUTIVE_FAILURES, consecutiveFailures + 1);
            const backoff = RARE_SHOP_FAILURE_BACKOFF_MS[consecutiveFailures - 1] || 0;
            nextRetryAtMs = consecutiveFailures < RARE_SHOP_MAX_CONSECUTIVE_FAILURES && backoff > 0 ? nowMs + backoff : 0;
            throw cause;
        }
    }
}
