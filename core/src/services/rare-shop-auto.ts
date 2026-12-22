import { currentAutomaticSpending } from './automatic-spending';

const { getAutomation } = require('../models/store');
const { getShopInfo, buySlot, GOLD_ITEM_ID } = require('./rare-shop');
const { getIllustratedSnapshot } = require('./illustrated');
const { getBag, getBagItems, isItemLocked } = require('./warehouse');
const { getServerTimeSec, log } = require('../utils/utils');

let zeroBudgetLogged = false;

export function startRareShopTimer(scheduler: any, canRun: () => boolean, exclusive: (work: () => Promise<void>) => Promise<unknown>) {
    scheduler.clear('rare_shop_interval');
    zeroBudgetLogged = false;
    if (!getAutomation().rare_shop_auto_buy) return;
    scheduler.setIntervalTask('rare_shop_interval', 10 * 60 * 1000, () => {
        void exclusive(() => checkRareShop(canRun)).catch((cause: Error) => {
            log('商城', `稀有商店检查未完成：${cause.message}`, { module: 'shop', event: '稀有商店', result: 'error' });
        });
    }, { runImmediately: true });
}

async function checkRareShop(canRun: () => boolean) {
    const settings = getAutomation();
    const active = () => {
        const current = getAutomation();
        return canRun() && current.rare_shop_auto_buy === true && current.rare_shop_daily_gold === settings.rare_shop_daily_gold
            && current.rare_shop_only_uncollected === settings.rare_shop_only_uncollected;
    };
    if (!active()) return;
    if (!settings.rare_shop_daily_gold) {
        if (!zeroBudgetLogged) {
            zeroBudgetLogged = true;
            log('商城', '稀有商店自动购买已开启，但每日金币预算为 0，暂不自动购买', { module: 'shop', event: '稀有商店', result: 'skipped' });
        }
        return;
    }
    zeroBudgetLogged = false;
    const spending = currentAutomaticSpending();
    if (spending.usage('rare-shop', '1001') >= BigInt(settings.rare_shop_daily_gold)) return;
    const shop = await getShopInfo();
    if (shop.nextRefreshTime <= getServerTimeSec()) return;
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
        try {
            await spending.spend({
                scope: 'rare-shop', once: true, target: `${shop.nextRefreshTime}:${item.index}:${item.itemId}`,
                costs: { '1001': item.price }, balances: { '1001': balance.toString() }, limits: { '1001': settings.rare_shop_daily_gold },
            }, () => buySlot(item.index, 1, { ...item, nextRefreshTime: shop.nextRefreshTime }, active));
            log('商城', '已自动购买 1 颗稀有种子', { module: 'shop', event: '稀有商店', result: 'ok' });
        } catch (cause: any) {
            if (cause.code !== 'AUTO_SPENDING_BLOCKED' && cause.confirmedRejected !== true) throw cause;
        }
    }
}
