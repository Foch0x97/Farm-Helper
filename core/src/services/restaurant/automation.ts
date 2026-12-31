export {};

const { getAutomation } = require('../../models/store');
const { toNum, log, getServerTimeSec, getSystemClockMinutes, getSystemDateKey } = require('../../utils/utils');
const {
    RESTAURANT_OWN_SWITCH_KEYS,
    RESTAURANT_FRIEND_SWITCH_KEYS,
    RESTAURANT_SWITCH_KEYS,
    restaurantPatrolBounds,
    restaurantQuietMinutesRemaining,
} = require('../../config/restaurant-automation');
const { rpc, inScene, rpcActivity, withFriendRestaurant } = require('./transport');
const { execute, executeActivity, normalizeRestaurantRewards } = require('./actions');
const service = require('./service');
const cfg = require('../../config/restaurantConfig');
const tasks = require('./tasks');
const mall = require('./mall');
const { currentAutomaticSpending } = require('../automatic-spending');
const { planShelfKind, parseDishCoinAmount } = require('./auto-shelf');
import type { ShelfDish, ShelfPlan, ShelfSlot, ShelfSlotMode, ShelfStrategy, ShelfFallbackStrategy } from './auto-shelf';

let nextOwnCheckAt = 0;
let nextFriendCheckAt = 0;
let lastRunAt = 0;
let busyUntil = 0;
let lastBusyLogAt = 0;
let lastOwnActionAt = 0;
let lastStudyActionAt = 0;
let friendInteractCursorGid = 0;
let studyCursorGid = 0;
const blockedResearch = new Map<number, number>();
const blockedSpeedResearch = new Map<number, number>();
const studyBlocked = new Map<number, number>();
const studyTuitionBlocked = new Map<number, number>();
const studyEmptyAtLevel = new Map<number, { level: number; expiresAt: number }>();
const friendInteractBlocked = new Map<number, number>();
const friendMoochBlocked = new Map<number, number>();
const flowerFriendBlocked = new Map<number, number>();
const flowerBlockedDate = new Map<number, string>();
const FLOWER_ITEM_IDS = [6021, 6022, 6023];
const researchTrials = new Map<number, { guess: number[]; tried: Array<Set<number>>; requiredCount: number; triedCounts: Set<number> }>();
const featureBlockedUntil = new Map<string, number>();
const spendingNoticeAt = new Map<string, number>();
const wageClaimCooldown = new Map<number, number>();
const wageClaimSeen = new Set<number>();
const wageClaimBlocked = new Map<number, number>();
let takeoutBuyDate = '';
let takeoutBuyCounts: Record<string, number> = {};
const takeoutBuyBlockedUntil = new Map<string, number>();

const TAKEOUT_ITEM_IDS = [80043, 80042, 80041];
const TAKEOUT_CURRENCY_VOUCHER = 1036;
const TAKEOUT_CURRENCY_DIAMOND = 1004;
const TAKEOUT_MALL_SLOTS = { gift: 8, limited: 9 } as const;
const WAGE_NO_CLAIMABLE_CODE = 1054321;
const WAGE_SETTLE_BUFFER_SEC = 60;
const WAGE_RETRY_COOLDOWN_MS = 30 * 60_000;
const WAGE_TERMINAL_AFTER_END_MS = 2 * 3600_000;
const WAGE_BLOCKED_TTL_MS = 7 * 86400_000;

const MAX_STUDY_PROBE_PER_CYCLE = 3;
const MAX_FRIEND_INTERACT_PER_CYCLE = 3;
const PATROL_SLICE_MS = 5000;
const MAX_IN_LOCK_DELAY_MS = 1200;

const SWITCH_KEYS = [...RESTAURANT_SWITCH_KEYS];

function sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isBusyError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1020002') || text.includes('网络繁忙');
}

function isLockedError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054347') || text.includes('员工功能未解锁')
        || text.includes('1054428') || text.includes('装修功能未解锁');
}

function isNotOpenError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1000026') || text.includes('功能未开启');
}

function isNonMutualFriendError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1002002') || text.includes('1054102')
        || text.includes('不是好友') || text.includes('非双向好友') || text.includes('已拉黑');
}

function isStudyAlreadyDispatchedError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054105') || text.includes('已在其他好友餐厅偷师');
}

function isStudyHostUnavailableError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054106') || text.includes('1054108')
        || text.includes('接待位已满') || text.includes('连续两次');
}

function isStudyTuitionPendingError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054111') || /待缴学费|未结清学费|先缴纳学费/.test(text);
}

function isResearchInProgressError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054218') || text.includes('当前已有菜品正在研发');
}

function isInvalidTrialCountError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054209') || text.includes('试配食材种类数错误');
}

function isInsufficientFoodCoinError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1000019') || text.includes('美食金币不足');
}

function isMoochClosedError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054605') || text.includes('当前阶段不开放蹭饭');
}

function isMoochEmptyError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return text.includes('1054606') || text.includes('已经被蹭光了');
}

function isFeatureBlocked(key: string): boolean {
    return (featureBlockedUntil.get(key) || 0) > Date.now();
}

function blockFeature(key: string, message: string, minutes: number = 30): void {
    const durationMin = Math.max(1, minutes);
    const now = Date.now();
    const prev = featureBlockedUntil.get(key) || 0;
    featureBlockedUntil.set(key, now + durationMin * 60_000);
    if (prev <= now) {
        log('餐厅', `${message}（${durationMin} 分钟后重试）`, { module: 'restaurant', event: 'restaurant_locked', result: 'warn' });
    }
}

function restaurantCoinBudget(): { enabled: boolean; dailyLimit: number; reserve: number } {
    const auto: any = getAutomation();
    return {
        enabled: auto?.restaurant_coin_budget_enabled === true,
        dailyLimit: Math.max(0, Math.trunc(toNum(auto?.restaurant_coin_daily_limit))),
        reserve: Math.max(0, Math.trunc(toNum(auto?.restaurant_coin_reserve))),
    };
}

function foodCoinCost(text: string | null | undefined): number {
    const row = cfg.parseRestaurantCosts(text).find((entry: any) => entry.id === 1034);
    return row ? Math.max(0, toNum(row.count)) : 0;
}

function isSpendingBlockedError(error: any): boolean {
    return error?.code === 'AUTO_SPENDING_BLOCKED';
}

function canSpendUnpricedFoodCoin(): boolean {
    const budget = restaurantCoinBudget();
    if (!budget.enabled || budget.dailyLimit <= 0) return true;
    return Number(currentAutomaticSpending().usage('restaurant', '1034')) < budget.dailyLimit;
}

async function spendFoodCoin<T>(target: string, cost: number, balance: number, run: () => Promise<T>): Promise<T> {
    const budget = restaurantCoinBudget();
    if (!budget.enabled || !(cost > 0) || balance < 0) return run();
    return currentAutomaticSpending().spend({
        scope: 'restaurant',
        target,
        costs: { 1034: cost },
        balances: { 1034: balance },
        limits: budget.dailyLimit > 0 ? { 1034: budget.dailyLimit } : undefined,
        reserves: { 1034: budget.reserve },
    }, run);
}

async function spendFoodCoinByReceipt<T>(target: string, run: () => Promise<T>, actual: (result: T) => number): Promise<T> {
    const budget = restaurantCoinBudget();
    if (!budget.enabled) return run();
    if (!canSpendUnpricedFoodCoin()) throw Object.assign(new Error('今日自动消费预算不足'), { code: 'AUTO_SPENDING_BLOCKED' });
    const balance = await getItemBalance(1034).catch(() => -1);
    if (balance < 0) return run();
    return currentAutomaticSpending().spend({
        scope: 'restaurant',
        target,
        costs: { 1034: 1 },
        balances: { 1034: balance },
        limits: budget.dailyLimit > 0 ? { 1034: budget.dailyLimit } : undefined,
        reserves: { 1034: budget.reserve },
    }, run, result => ({ 1034: Math.max(0, Math.trunc(actual(result))) }));
}

function noteSpendingBlock(label: string, error: any): void {
    const message = String(error?.message || '今日预算不足');
    const key = `${label}:${message}`;
    const now = Date.now();
    if ((spendingNoticeAt.get(key) || 0) > now) return;
    spendingNoticeAt.set(key, now + 30 * 60_000);
    log('餐厅', `${label}已按美食金币预算跳过：${message}`, { module: 'restaurant', event: 'restaurant_budget', result: 'skip' });
}

function isNoClaimableWageError(error: any): boolean {
    if (Number(error?.code) === WAGE_NO_CLAIMABLE_CODE) return true;
    const text = String(error?.message || error || '');
    return /\bcode=1054321\b/.test(text) || text.includes('无待领工资');
}

function noteBusy(label: string): void {
    const now = Date.now();
    busyUntil = Math.max(busyUntil, now + 30_000);
    if (now - lastBusyLogAt >= 30_000) {
        lastBusyLogAt = now;
        log('餐厅', `${label}触发服务器繁忙（1020002），已暂停餐厅巡查 30 秒`, { module: 'restaurant', event: 'restaurant_busy', result: 'warn' });
    }
}

function quietUntil(auto: any, now: number): number {
    if (!auto?.restaurant_quiet_enabled) return 0;
    const serverSeconds = getServerTimeSec();
    const remaining = restaurantQuietMinutesRemaining(auto, getSystemClockMinutes(serverSeconds * 1000));
    return remaining > 0 ? now + remaining * 60_000 - (serverSeconds % 60) * 1000 : 0;
}

function isOwnQuietNonSpending(auto: any, now = Date.now()): boolean {
    return auto?.restaurant_quiet_continue_own === true && quietUntil(auto, now) > now;
}

function getCheckIntervalMs(auto: any, friends = false): number {
    const [min, max] = restaurantPatrolBounds(auto || {}, friends);
    const low = Math.max(20, Math.min(3600, Math.round(min)));
    const high = Math.max(low, Math.min(3600, Math.round(max)));
    const intervalSec = low + Math.floor(Math.random() * (high - low + 1));
    return intervalSec * 1000;
}

function getActionDelayMs(auto: any): number {
    const sec = Number(auto?.restaurant_action_delay_seconds);
    return Number.isFinite(sec) && sec > 0 ? Math.min(60, Math.floor(sec)) * 1000 : 0;
}

function getStudyDelayMs(auto: any): number {
    const sec = Number(auto?.restaurant_study_delay_seconds);
    return Number.isFinite(sec) && sec > 0 ? Math.min(300, Math.floor(sec)) * 1000 : 0;
}

async function waitOwnDelay(delayMs: number): Promise<void> {
    if (delayMs <= 0) return;
    const wait = lastOwnActionAt + delayMs - Date.now();
    // 绝不在全局场景排他锁内长时间 sleep，避免阻塞农牧场与前台接口
    if (wait > 0) await sleep(Math.min(wait, MAX_IN_LOCK_DELAY_MS));
    lastOwnActionAt = Date.now();
}

function studyDelayRemainingMs(delayMs: number, now = Date.now()): number {
    if (delayMs <= 0 || lastStudyActionAt <= 0) return 0;
    return Math.max(0, lastStudyActionAt + delayMs - now);
}

function enabled(key: string): boolean {
    const auto: any = getAutomation();
    return auto?.[key] === true;
}

function getPatrolPlan(auto: any, now: number) {
    const quietEnd = quietUntil(auto, now);
    const ownWork = RESTAURANT_OWN_SWITCH_KEYS.some((key: string) => auto?.[key] === true);
    const friendWork = RESTAURANT_FRIEND_SWITCH_KEYS.some((key: string) => auto?.[key] === true);
    const ownAt = ownWork ? Math.max(nextOwnCheckAt, auto?.restaurant_quiet_continue_own ? 0 : quietEnd) : Infinity;
    const friendAt = friendWork ? Math.max(nextFriendCheckAt, quietEnd) : Infinity;
    return { ownWork, friendWork, ownAt, friendAt, quietEnd };
}

function getRoutineState(): { doneToday: boolean; nextCheckAt: number } {
    const now = Date.now();
    const auto: any = getAutomation();
    const { ownAt, friendAt } = getPatrolPlan(auto, now);
    const deadline = Math.min(ownAt, friendAt);
    const nextCheckAt = Number.isFinite(deadline) ? Math.max(deadline, busyUntil) : Infinity;
    return { doneToday: !Number.isFinite(nextCheckAt), nextCheckAt };
}

function resetSchedule(): void {
    nextOwnCheckAt = 0;
    nextFriendCheckAt = 0;
    busyUntil = 0;
    lastBusyLogAt = 0;
    lastOwnActionAt = 0;
    lastStudyActionAt = 0;
    friendInteractCursorGid = 0;
    studyCursorGid = 0;
    blockedResearch.clear();
    blockedSpeedResearch.clear();
    studyBlocked.clear();
    studyTuitionBlocked.clear();
    studyEmptyAtLevel.clear();
    friendInteractBlocked.clear();
    friendMoochBlocked.clear();
    flowerFriendBlocked.clear();
    flowerBlockedDate.clear();
    researchTrials.clear();
    featureBlockedUntil.clear();
    spendingNoticeAt.clear();
    wageClaimCooldown.clear();
    wageClaimSeen.clear();
    wageClaimBlocked.clear();
    takeoutBuyDate = '';
    takeoutBuyCounts = {};
    takeoutBuyBlockedUntil.clear();
    if (typeof mall.resetShareGiftState === 'function') mall.resetShareGiftState();
}

function getPatrolStatus(deferredUntil: number = 0): {
    enabled: boolean;
    nextCheckAt: number;
    lastRunAt: number;
    ownRemainSec: number | null;
    friendRemainSec: number | null;
    ownQuiet: boolean;
    friendQuiet: boolean;
} {
    const now = Date.now();
    const auto: any = getAutomation();
    const plan = getPatrolPlan(auto, now);
    const quiet = plan.quietEnd > now;
    const earliest = Math.max(deferredUntil, busyUntil);
    const remain = (planned: number) => {
        if (!Number.isFinite(planned)) return null;
        return Math.max(0, Math.ceil((Math.max(planned, earliest) - now) / 1000));
    };
    const state = getRoutineState();
    return {
        enabled: !state.doneToday,
        nextCheckAt: state.doneToday ? 0 : Math.max(state.nextCheckAt, deferredUntil),
        lastRunAt,
        ownRemainSec: remain(plan.ownAt),
        friendRemainSec: remain(plan.friendAt),
        ownQuiet: quiet && !auto?.restaurant_quiet_continue_own,
        friendQuiet: quiet,
    };
}

function nextRunAt(): number {
    const state = getRoutineState();
    if (state.doneToday) return Number.POSITIVE_INFINITY;
    return state.nextCheckAt || 0;
}

function noteError(label: string, error: any): void {
    if (isBusyError(error)) {
        noteBusy(label);
        return;
    }
    log('餐厅', `${label}失败：${error?.message || error}`, { module: 'restaurant', event: label, result: 'error' });
}

function orderWork(restaurant: any) {
    const now = Date.now();
    const open = restaurant?.open_orders || [];
    const orders = open
        .filter((row: any) => toNum(row.order_id) === 0 && toNum(row.place_id) > 0 && toNum(row.client_order_id) > 0)
        .map((row: any) => ({ place_id: toNum(row.place_id), client_order_id: toNum(row.client_order_id) }));
    const checkouts = open
        .filter((row: any) => {
            const id = toNum(row.order_id);
            const checkoutAt = toNum(row.checkout_at_ms);
            return id > 0 && checkoutAt > 0 && checkoutAt <= now + 1000;
        })
        .map((row: any) => toNum(row.order_id));
    return { orders, checkouts };
}

async function autoOrders(restaurant: any, delayMs = 0): Promise<number> {
    const work = orderWork(restaurant);
    if (!work.orders.length && !work.checkouts.length) return 0;
    await waitOwnDelay(delayMs);
    await execute('processOrders', { orders: work.orders, checkoutOrderIds: work.checkouts, timestamp: Date.now() });
    return work.orders.length + work.checkouts.length;
}

async function autoRestock(restaurant: any, thresholdPercent: number, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('restock')) return 0;
    const slots = [...(restaurant?.dish_slots?.main_slot || []), ...(restaurant?.dish_slots?.side_slot || [])];
    const budgetOn = restaurantCoinBudget().enabled;
    let balance = budgetOn ? await getItemBalance(1034).catch(() => -1) : -1;
    let count = 0;
    for (const slot of slots) {
        if (busyUntil > Date.now()) break;
        if (!slot || slot.unlocked === false || toNum(slot.dish_id) <= 0 || toNum(slot.slot_id) <= 0) continue;
        const capacity = toNum(slot.capacity);
        const remaining = toNum(slot.remaining);
        if (capacity <= 0 || remaining > Math.ceil(capacity * thresholdPercent / 100)) continue;
        const need = Math.max(1, capacity - remaining);
        const unitCost = budgetOn ? foodCoinCost(cfg.getRestaurantDish(toNum(slot.dish_id))?.buy_price) : 0;
        const cost = unitCost * need;
        try {
            await waitOwnDelay(delayMs);
            await spendFoodCoin(
                `restock:${toNum(slot.slot_id)}:${toNum(slot.dish_id)}`,
                cost,
                balance,
                () => execute('restockDish', { slotId: toNum(slot.slot_id), dishId: toNum(slot.dish_id), count: need }),
            );
            if (budgetOn && balance >= 0 && cost > 0) balance = Math.max(0, balance - cost);
            count++;
        } catch (error) {
            if (isSpendingBlockedError(error)) {
                noteSpendingBlock('补货', error);
                break;
            }
            if (isNotOpenError(error)) {
                blockFeature('restock', '餐厅补货功能暂未开启，暂停自动补货', 10);
                break;
            }
            if (isInsufficientFoodCoinError(error)) {
                blockFeature('restock', '美食金币不足，暂缓自动补货', 10);
                break;
            }
            noteError('补货', error);
        }
    }
    return count;
}

async function recycleSlotStock(plan: ShelfPlan, remaining: number, delayMs: number): Promise<boolean> {
    const fromName = cfg.getRestaurantDish(plan.fromDishId)?.name || String(plan.fromDishId);
    try {
        await waitOwnDelay(delayMs);
        const reply: any = await execute('recycleDish', { slotId: plan.slotId, dishId: plan.fromDishId, count: remaining });
        const refund = normalizeRestaurantRewards(reply?.refund || reply?.rewards || reply?.items);
        if (refund.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 回收菜品', refund.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
        const refundText = refund.map((item: any) => `${item.name} ×${item.count.toLocaleString('zh-CN')}`).join('、');
        log('餐厅', `自动回收旧菜：槽${plan.slotId} ${fromName} ×${remaining}${refundText ? ` → ${refundText}` : ''}`, {
            module: 'restaurant',
            event: 'restaurant_auto_recycle',
            result: 'ok',
            slotId: plan.slotId,
            dishId: plan.fromDishId,
            count: remaining,
        });
        return true;
    } catch (error) {
        if (isBusyError(error)) { noteBusy('回收菜品'); return false; }
        if (isNotOpenError(error)) {
            blockFeature('recycle', '餐厅回收旧菜暂未开启，暂停自动回收', 30);
            return false;
        }
        noteError('回收菜品', error);
        return false;
    }
}

async function autoShelf(restaurant: any, auto: any, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('shelf')) return 0;
    const slotsRaw = restaurant?.dish_slots || {};
    const mapSlot = (row: any, kind: 1 | 2): ShelfSlot => ({
        slotId: toNum(row?.slot_id),
        kind,
        unlocked: row?.unlocked !== false,
        dishId: toNum(row?.dish_id),
        remaining: toNum(row?.remaining),
        capacity: toNum(row?.capacity),
    });
    const mainSlots: ShelfSlot[] = (Array.isArray(slotsRaw.main_slot) ? slotsRaw.main_slot : []).map((r: any) => mapSlot(r, 1));
    const sideSlots: ShelfSlot[] = (Array.isArray(slotsRaw.side_slot) ? slotsRaw.side_slot : []).map((r: any) => mapSlot(r, 2));
    const allSlots = [...mainSlots, ...sideSlots];
    if (!allSlots.some(s => s.unlocked)) return 0;

    const level = toNum(restaurant?.profile?.level);
    const decorLevel = toNum(restaurant?.score?.decor_level);
    const statusById = new Map<number, number>();
    try {
        const overview = await service.getRecipeRaw();
        for (const row of service.recipeList(overview)) {
            const id = toNum(row?.dish_id);
            if (id > 0) statusById.set(id, toNum(row?.recipe_state));
        }
    } catch {
        return 0;
    }

    const dishById = new Map<number, ShelfDish>();
    const candidates: ShelfDish[] = [];
    for (const raw of (Array.isArray(cfg.dishes) ? cfg.dishes : [])) {
        const dishId = toNum(raw?.dish_id);
        if (!dishId) continue;
        const kind: 1 | 2 = raw?.dish_type === '配餐' ? 2 : 1;
        const buyPrice = parseDishCoinAmount(raw?.buy_price, cfg.parseRestaurantCosts);
        const sellPrice = parseDishCoinAmount(raw?.sell_price, cfg.parseRestaurantCosts);
        const parsedCond = cfg.parseRestaurantCondition(raw?.cond);
        const info: ShelfDish = {
            dishId,
            kind,
            name: String(raw?.name || `菜品 #${dishId}`),
            requiredLevel: toNum(parsedCond?.restaurantLevel),
            exp: toNum(raw?.exp),
            buyPrice,
            sellPrice,
            profit: Math.max(0, sellPrice - buyPrice),
        };
        dishById.set(dishId, info);
        // 主餐需已掌握（recipe_state === 2），配餐按餐厅等级条件解锁即可直接上架
        const unlocked = kind === 2
            ? conditionMet(raw?.cond, level, decorLevel)
            : statusById.get(dishId) === 2;
        if (unlocked) candidates.push(info);
    }
    if (!candidates.length) return 0;

    const occupied = new Set<number>(allSlots.filter(s => s.dishId > 0).map(s => s.dishId));
    const strategy = String(auto?.restaurant_dish_strategy || 'profit') as ShelfStrategy;
    const fallbackStrategy = String(auto?.restaurant_fallback_strategy || 'profit') as ShelfFallbackStrategy;
    const slotMode = String(auto?.restaurant_shelf_slot_mode || 'all') as ShelfSlotMode;
    const allowStockLoss = auto?.restaurant_allow_stock_loss === true;
    const autoRecycle = auto?.restaurant_auto_recycle === true && !isFeatureBlocked('recycle');
    const mainPreferred = toNum(auto?.restaurant_main_dish);
    const sidePreferred = toNum(auto?.restaurant_side_dish);

    const plans: ShelfPlan[] = [];
    for (const kind of [1, 2] as const) {
        const plan = planShelfKind({
            kind,
            slots: kind === 1 ? mainSlots : sideSlots,
            candidates,
            occupied,
            strategy,
            fallbackStrategy,
            preferredId: kind === 1 ? mainPreferred : sidePreferred,
            allowStockLoss: allowStockLoss || autoRecycle,
            slotMode,
        }, dishById);
        if (plan) {
            plans.push(plan);
            occupied.add(plan.toDishId);
        }
    }
    if (!plans.length) return 0;

    let count = 0;
    for (const plan of plans) {
        if (busyUntil > Date.now()) break;
        const slot = allSlots.find(s => s.kind === plan.kind && s.slotId === plan.slotId);
        const remaining = toNum(slot?.remaining);
        if (remaining > 0) {
            if (!autoRecycle && !allowStockLoss) continue;
            if (autoRecycle && !(await recycleSlotStock(plan, remaining, delayMs))) continue;
        }
        const toName = dishById.get(plan.toDishId)?.name || String(plan.toDishId);
        const fromName = plan.fromDishId ? (dishById.get(plan.fromDishId)?.name || String(plan.fromDishId)) : '';
        try {
            await waitOwnDelay(delayMs);
            await execute('replaceDish', { slotId: plan.slotId, dishId: plan.toDishId });
            count++;
            log('餐厅', `自动上架：${plan.kind === 1 ? '主餐' : '配餐'}槽${plan.slotId} ${fromName ? `${fromName} → ` : ''}${toName}（${plan.reason}）`, {
                module: 'restaurant',
                event: 'restaurant_auto_shelf',
                result: 'ok',
                slotId: plan.slotId,
                fromDishId: plan.fromDishId,
                toDishId: plan.toDishId,
            });
        } catch (error) {
            if (isBusyError(error)) { noteBusy('自动上架'); break; }
            if (isNotOpenError(error)) {
                blockFeature('shelf', '餐厅自动上架/换菜暂未开启，暂停自动上架', 30);
                break;
            }
            noteError('自动上架', error);
        }
    }
    return count;
}

function parseResearchCandidates(dish: any): number[] {
    return String(dish?.candidate_ingredients || '')
        .split(/[;，,|]/)
        .map(part => Number(String(part).trim()))
        .filter(id => Number.isInteger(id) && id > 0);
}

function revealedResearchIds(row: any): number[] {
    const ids = row?.trial_progress?.ingredient_ids;
    return (Array.isArray(ids) ? ids : []).map((id: any) => toNum(id)).filter((id: number) => id > 0);
}

/**
 * 自动研发：服务端要求先通过 TrialRecipe 试配成功才允许 ResearchRecipe（直接研发会报 1054208）。
 * 按 trial_progress 已揭示食材或候选食材试配，按槽位 match 结果迭代，达到 can_reveal 时自动揭示配方再试配。
 */
async function autoResearch(restaurant: any, delayMs = 0): Promise<string> {
    if (isFeatureBlocked('research')) return '';
    const overview = await service.getRecipeRaw();
    const recipes = service.recipeList(overview);
    const now = Date.now();
    // 已有菜品正在研发中时直接跳过，避免重复试菜与触发 1054218
    if (recipes.some((row: any) => toNum(row?.recipe_state) === 4 || toNum(row?.research_progress?.end_at_ms) > now)) {
        return '';
    }
    const balance = await service.getRestaurantItemBalance(1034);
    const level = toNum(restaurant?.profile?.level);
    const decorLevel = toNum(restaurant?.score?.decor_level);

    for (const row of recipes) {
        if (toNum(row.recipe_state) !== 1) continue;
        const dishId = toNum(row.dish_id);
        if ((blockedResearch.get(dishId) || 0) > now) continue;
        const dish = cfg.getRestaurantDish(dishId);
        if (!dish) continue;
        if (!conditionMet(dish.cond, level, decorLevel)) continue;
        const costs = cfg.parseRestaurantCosts(dish.research_cost);
        const cost = costs.find((entry: any) => entry.id === 1034)?.count || 0;
        if (cost > balance) continue;

        const candidates = parseResearchCandidates(dish);
        if (!candidates.length) continue;
        const maxCount = Math.min(4, candidates.length);
        const revealedInit = revealedResearchIds(row);
        const initialCount = revealedInit.length >= 1 && revealedInit.length <= maxCount
            ? revealedInit.length
            : Math.min(Math.max(1, toNum(dish.ingredient_count) || 2), maxCount);
        const trialProgress = row.trial_progress || {};
        let canReveal = !!trialProgress.can_reveal;
        let state = researchTrials.get(dishId);
        if (!state || state.requiredCount < 1 || state.requiredCount > maxCount || state.guess.length !== state.requiredCount) {
            const k = initialCount;
            state = {
                guess: revealedInit.length >= k ? revealedInit.slice(0, k) : candidates.slice(0, k),
                tried: Array.from({ length: k }, () => new Set<number>()),
                requiredCount: k,
                triedCounts: new Set<number>(),
            };
            researchTrials.set(dishId, state);
        }

        let k = state.requiredCount;
        let { guess } = state;
        let matched = false;
        let fatal = false;
        for (let attempt = 0; attempt < 8 && !matched && !fatal; attempt++) {
            let reply: any;
            try {
                await waitOwnDelay(delayMs);
                reply = await execute('trialRecipe', { dishId, ingredientIds: guess });
            } catch (error) {
                if (isBusyError(error)) { noteBusy('试配'); return ''; }
                if (isLockedError(error)) { blockedResearch.set(dishId, now + 30 * 60_000); return ''; }
                if (isInvalidTrialCountError(error)) {
                    // 服务端报 1054209（试配食材种类数错误）时自动在 1..maxCount 范围内探测实际所需食材数
                    state.triedCounts.add(k);
                    const probeOrder = [2, 3, 4, 1].filter(n => n <= maxCount && !state!.triedCounts.has(n));
                    const nextCount = probeOrder[0];
                    if (nextCount) {
                        k = nextCount;
                        state.requiredCount = nextCount;
                        guess = candidates.slice(0, nextCount);
                        state.guess = guess;
                        state.tried = Array.from({ length: nextCount }, () => new Set<number>());
                        continue;
                    }
                    blockedResearch.set(dishId, now + 30 * 60_000);
                    noteError('试配', error);
                    fatal = true;
                    break;
                }
                blockedResearch.set(dishId, now + 10 * 60_000);
                noteError('试配', error);
                fatal = true;
                break;
            }
            if (reply?.matched) { matched = true; break; }
            if (reply?.trial_progress?.can_reveal) canReveal = true;
            if (canReveal) {
                let revealed: number[] = [];
                try {
                    const rev = await execute('revealRecipe', { dishId });
                    revealed = (Array.isArray(rev?.ingredient_ids) ? rev.ingredient_ids : []).map((id: any) => toNum(id)).filter((id: number) => id > 0);
                } catch (error) {
                    if (isBusyError(error)) { noteBusy('揭示配方'); return ''; }
                    try {
                        const fresh = await service.getRecipeRaw();
                        const freshRow = service.recipeList(fresh).find((item: any) => toNum(item.dish_id) === dishId);
                        revealed = revealedResearchIds(freshRow);
                    } catch {}
                }
                if (revealed.length >= 1 && revealed.length <= maxCount) {
                    k = revealed.length;
                    state.requiredCount = k;
                    guess = revealed.slice(0, k);
                    state.guess = guess;
                    state.tried = Array.from({ length: k }, () => new Set<number>());
                    canReveal = false;
                    continue;
                }
                blockedResearch.set(dishId, now + 15 * 60_000);
                fatal = true;
                break;
            }
            const slots = Array.isArray(reply?.slots) ? reply.slots : [];
            const used = new Set<number>();
            const nextGuess: number[] = new Array(k).fill(0);
            for (let i = 0; i < k; i++) {
                const cur = guess[i];
                if (slots[i]?.match) { nextGuess[i] = cur; used.add(cur); state.tried[i].add(cur); }
            }
            for (let i = 0; i < k; i++) {
                if (nextGuess[i]) continue;
                state.tried[i].add(guess[i]);
                const next = candidates.find(c => !used.has(c) && !state.tried[i].has(c));
                nextGuess[i] = next || guess[i];
                used.add(nextGuess[i]);
            }
            if (nextGuess.every((value, index) => value === guess[index])) {
                state.tried = Array.from({ length: k }, () => new Set<number>());
                blockedResearch.set(dishId, now + 60_000);
                fatal = true;
                break;
            }
            guess = nextGuess;
            state.guess = guess;
            await sleep(250);
        }
        if (!matched) continue;
        try {
            await waitOwnDelay(delayMs);
            const reply: any = await spendFoodCoin(
                `research:${dishId}`,
                cost,
                balance,
                () => execute('researchRecipe', { dishId }),
            );
            const stateCode = toNum(reply?.recipe?.recipe_state);
            researchTrials.delete(dishId);
            log('餐厅', `开始研发 ${dish.name}${stateCode && stateCode !== 4 ? `（状态 ${stateCode}）` : ''}`, { module: 'restaurant', event: 'restaurant_research', result: 'ok' });
            return dish.name;
        } catch (error) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('研发', error); return ''; }
            if (isBusyError(error)) { noteBusy('研发'); return ''; }
            if (isResearchInProgressError(error)) {
                blockFeature('research', '当前已有菜品正在研发，暂缓自动研发', 5);
                return '';
            }
            blockedResearch.set(dishId, now + 10 * 60_000);
            noteError('研发', error);
        }
    }
    return '';
}

function isMainDish(dishId: number): boolean {
    const type = String(cfg.getRestaurantDish(dishId)?.dish_type || '').trim();
    return type === '主餐' || type === '主菜' || type === 'main';
}

function compareStudyCandidate(a: any, b: any, fastStudy = false): number {
    const gapA = toNum(a?.proficiency_cap) - toNum(a?.total_proficiency);
    const gapB = toNum(b?.proficiency_cap) - toNum(b?.total_proficiency);
    if (!fastStudy) return gapB - gapA;
    // 极速偷师优先主餐，再按剩余熟练度缺口最小、学艺耗时最短排序，加快核心主菜毕业。
    const mainRank = Number(isMainDish(toNum(b?.dish_id))) - Number(isMainDish(toNum(a?.dish_id)));
    return mainRank
        || (gapA - gapB)
        || (toNum(a?.preview?.plan_study_sec) - toNum(b?.preview?.plan_study_sec));
}

function computeStudyEmptyCooldownMs(friendCount: number): number {
    const total = Math.max(1, Math.trunc(Number(friendCount) || 1));
    const fullSweepMs = Math.ceil(total / MAX_STUDY_PROBE_PER_CYCLE) * 15_000;
    return Math.max(30 * 60_000, Math.min(120 * 60_000, Math.ceil(fullSweepMs * 1.5)));
}

/**
 * 按好友菜系与餐厅等级剪枝：若该菜系在对方当前等级下可解锁的所有菜谱咱们均已满熟练度，
 * 无需进入对方餐厅查候选（对方升级后自动重新放行）。
 */
function hasUnmasteredDishForCuisineLevel(cuisineId: number, friendLevel: number, myProficiencyByDish: Map<number, number>): boolean {
    if (cuisineId <= 0 || friendLevel <= 0 || !myProficiencyByDish || myProficiencyByDish.size === 0) return true;
    const allDishes: any[] = Array.isArray(cfg.dishes) ? cfg.dishes : [];
    const matching = allDishes.filter((d: any) => {
        if (toNum(d?.cuisine_id) !== cuisineId) return false;
        const cap = toNum(d?.proficiency_cap);
        if (cap <= 0) return false;
        const reqLevel = cfg.parseRestaurantCondition(d?.cond).restaurantLevel || 0;
        return reqLevel <= friendLevel;
    });
    if (!matching.length) return true;
    return matching.some((d: any) => (myProficiencyByDish.get(toNum(d.dish_id)) || 0) < toNum(d.proficiency_cap));
}

async function settleStudyTuition(record: any, isRecallFirst = false): Promise<{ settled: boolean; label: string }> {
    const dispatchId = toNum(record?.dispatch_id);
    if (!dispatchId) return { settled: false, label: '' };
    const now = Date.now();
    if ((studyTuitionBlocked.get(dispatchId) || 0) > now) return { settled: false, label: '' };

    const tuitionId = toNum(record?.tuition?.id);
    const tuitionCount = toNum(record?.tuition?.count);

    // 严禁自动消耗钻石（1004）结清偷师学费
    if (tuitionId === 1004 && tuitionCount > 0) {
        studyTuitionBlocked.set(dispatchId, now + 6 * 60 * 60_000);
        log('餐厅', `偷师待缴学费需消耗钻石 ×${tuitionCount}，已拦截自动扣钻，请前往「餐厅 → 好友与偷师」手动确认`, {
            module: 'restaurant',
            event: 'restaurant_study',
            result: 'warn',
        });
        return { settled: false, label: '' };
    }

    if (isRecallFirst) {
        try {
            await execute('recallStudy', { dispatchId });
            if (tuitionCount <= 0) return { settled: true, label: '完成偷师' };
        } catch (error) {
            if (isBusyError(error)) { noteBusy('召回偷师'); return { settled: false, label: '' }; }
            if (!isStudyTuitionPendingError(error)) {
                studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
                noteError('召回偷师', error);
                return { settled: false, label: '' };
            }
        }
    }

    if (tuitionId === 1034 && tuitionCount > 0) {
        const balance = await service.getRestaurantItemBalance(1034);
        if (balance < tuitionCount) {
            studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
            log('餐厅', `美食金币不足（需 ${tuitionCount}，当前 ${balance}），暂缓自动结清偷师学费（30 分钟后重试）`, {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'warn',
            });
            return { settled: false, label: '' };
        }
    }

    try {
        await execute('payStudyTuition', { dispatchId, tuitionItemId: tuitionId });
        studyTuitionBlocked.delete(dispatchId);
        return { settled: true, label: '完成偷师' };
    } catch (error: any) {
        if (isBusyError(error)) { noteBusy('结清偷师学费'); return { settled: false, label: '' }; }
        if (error?.code === 'STUDY_TUITION_DIAMOND_BLOCKED') {
            studyTuitionBlocked.set(dispatchId, now + 6 * 60 * 60_000);
            log('餐厅', '偷师待缴学费需消耗钻石，已拦截自动扣钻，请手动确认支付', {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'warn',
            });
            return { settled: false, label: '' };
        }
        if (isInsufficientFoodCoinError(error)) {
            studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
            log('餐厅', '美食金币不足，暂缓自动结清偷师学费（30 分钟后重试）', {
                module: 'restaurant',
                event: 'restaurant_study',
                result: 'warn',
            });
            return { settled: false, label: '' };
        }
        if (!isRecallFirst) {
            // 若服务端要求先 recall 再结算，做一次降级尝试
            try {
                await execute('recallStudy', { dispatchId });
                studyTuitionBlocked.delete(dispatchId);
                return { settled: true, label: '完成偷师' };
            } catch (recallErr) {
                if (isStudyTuitionPendingError(recallErr)) {
                    studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
                    log('餐厅', '偷师存在待缴学费阻塞（1054111），已暂停自动重试 30 分钟', {
                        module: 'restaurant',
                        event: 'restaurant_study',
                        result: 'warn',
                    });
                    return { settled: false, label: '' };
                }
            }
        }
        studyTuitionBlocked.set(dispatchId, now + 30 * 60_000);
        noteError('结清偷师学费', error);
        return { settled: false, label: '' };
    }
}

async function autoStudy(studyDelayMs = 0, sliceDeadline = Date.now() + PATROL_SLICE_MS, fastStudy = false): Promise<{ label: string; resumeAt?: number }> {
    const effectiveDelayMs = fastStudy ? 0 : studyDelayMs;
    const dispatchReply = await execute('getStudyDispatches');
    const records = Array.isArray(dispatchReply?.records) ? dispatchReply.records : [];
    const activeRecord = records.find((row: any) => toNum(row.state) === 1);
    if (activeRecord) {
        if (fastStudy) {
            // 极速偷师：若当前进行中的偷师已达到满熟练度且允许召回，立刻召回并按预算保护结算，提前腾出下一轮学艺槽
            const nowSec = getServerTimeSec();
            const recallReadyAt = toNum(activeRecord.recall_ready_at);
            const pending = toNum(activeRecord.pending_proficiency);
            const dishCfg = cfg.getRestaurantDish(toNum(activeRecord.dish_id));
            const cap = toNum(dishCfg?.proficiency_cap);
            if (cap > 0 && pending > 0 && (recallReadyAt <= 0 || nowSec >= recallReadyAt)) {
                const recipeOverview = await service.getRecipeRaw().catch(() => null);
                const progress = service.recipeList(recipeOverview).find((p: any) => toNum(p?.dish_id) === toNum(activeRecord.dish_id));
                const currentProf = toNum(progress?.proficiency);
                if (currentProf + pending >= cap) {
                    const res = await settleStudyTuition(activeRecord, true);
                    if (res.settled) {
                        log('餐厅', `极速偷师：${dishCfg?.name || activeRecord.dish_id} 熟练度已满（${currentProf}+${pending}/${cap}），自动提前结业`, {
                            module: 'restaurant',
                            event: 'restaurant_study',
                            result: 'ok',
                        });
                        return { label: '极速结业' };
                    }
                }
            }
        }
        return { label: '' };
    }
    const done = records.find((row: any) => toNum(row.state) === 2);
    if (done) {
        const dispatchId = toNum(done.dispatch_id);
        if ((studyTuitionBlocked.get(dispatchId) || 0) > Date.now()) return { label: '' };
        const waitMs = studyDelayRemainingMs(effectiveDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) return { label: '', resumeAt: Date.now() + waitMs };
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        const res = await settleStudyTuition(done, false);
        return { label: res.settled ? res.label : '' };
    }
    if (isFeatureBlocked('study_tuition')) return { label: '' };
    const now = Date.now();
    // 服务端不允许连续两次在同一好友处偷师（1054108），按最近一次派驻记录提前跳过上次店主
    const lastStudyHostGid = toNum(
        [...records]
            .sort((a: any, b: any) => (toNum(b?.end_at_ms) || toNum(b?.start_at_ms) || toNum(b?.dispatch_id))
                - (toNum(a?.end_at_ms) || toNum(a?.start_at_ms) || toNum(a?.dispatch_id)))[0]?.host_gid,
    );
    const friends = await service.getFriendsPlain();
    if (!friends.length) return { label: '' };

    // 读取自身菜谱熟练度，用于按好友菜系与餐厅等级剪枝，跳过已全学满的好友
    const myProficiencyByDish = new Map<number, number>();
    const myRecipeOverview = await service.getRecipeRaw().catch(() => null);
    for (const row of service.recipeList(myRecipeOverview)) {
        const did = toNum(row?.dish_id);
        if (did > 0) myProficiencyByDish.set(did, toNum(row?.proficiency));
    }

    let startIndex = 0;
    if (studyCursorGid > 0) {
        const idx = friends.findIndex((item: any) => toNum(item?.gid) === studyCursorGid);
        if (idx >= 0) startIndex = (idx + 1) % friends.length;
    }
    const emptyCooldownMs = computeStudyEmptyCooldownMs(friends.length);
    let probed = 0;
    for (let step = 0; step < friends.length; step++) {
        if (busyUntil > Date.now()) break;
        const friend = friends[(startIndex + step) % friends.length];
        if (!friend?.restaurant?.study?.can_study) continue;
        const hostGid = toNum(friend.gid);
        if (!hostGid || (lastStudyHostGid > 0 && hostGid === lastStudyHostGid) || (studyBlocked.get(hostGid) || 0) > now) continue;
        const friendBrief = friend?.restaurant?.restaurant || {};
        const friendLevel = toNum(friendBrief.level);
        const friendCuisineId = toNum(friendBrief.cuisine_id);
        const emptyMark = studyEmptyAtLevel.get(hostGid);
        if (emptyMark && emptyMark.expiresAt > now && (friendLevel <= 0 || friendLevel <= emptyMark.level)) continue;
        if (!hasUnmasteredDishForCuisineLevel(friendCuisineId, friendLevel, myProficiencyByDish)) continue;

        if (probed >= MAX_STUDY_PROBE_PER_CYCLE || Date.now() >= sliceDeadline) {
            return { label: '', resumeAt: Math.max(Date.now() + 10_000, lastStudyActionAt + effectiveDelayMs) };
        }
        const waitMs = studyDelayRemainingMs(effectiveDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) {
            return { label: '', resumeAt: Date.now() + waitMs };
        }
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        probed++;
        studyCursorGid = hostGid;
        const hostType = service.restaurantFriendHostType(friend);
        try {
            const dispatched = await withFriendRestaurant(hostGid, hostType, async () => {
                const reply = await rpc('getStudyCandidates', { host_gid: hostGid, host_type: hostType });
                const candidates = (Array.isArray(reply?.candidates) ? reply.candidates : [])
                    .filter((row: any) => toNum(row.dish_id) > 0 && toNum(row.total_proficiency) < toNum(row.proficiency_cap))
                    .sort((a: any, b: any) => compareStudyCandidate(a, b, fastStudy));
                const candidate = candidates[0];
                if (!candidate) return null;
                await rpc('dispatchStudy', { host_gid: hostGid, dish_id: toNum(candidate.dish_id), host_type: hostType }, true);
                return candidate;
            });
            if (!dispatched) {
                studyEmptyAtLevel.set(hostGid, { level: friendLevel, expiresAt: Date.now() + emptyCooldownMs });
                continue;
            }
            studyEmptyAtLevel.delete(hostGid);
            const dish = cfg.getRestaurantDish(toNum(dispatched.dish_id));
            log('餐厅', `${fastStudy ? '极速偷师' : '开始偷师'} ${dish?.name || dispatched.dish_id}（${friend.name || hostGid}）`, { module: 'restaurant', event: 'restaurant_study', result: 'ok' });
            return { label: dish?.name || String(dispatched.dish_id) };
        } catch (error) {
            if (isBusyError(error)) {
                noteBusy('偷师');
                return { label: '' };
            }
            if (isStudyAlreadyDispatchedError(error)) {
                // 账号级已派驻中，换其他好友同样会被拒，本轮直接结束
                return { label: '' };
            }
            if (isStudyTuitionPendingError(error)) {
                blockFeature('study_tuition', '存在待缴学费的偷师记录（1054111），暂缓自动派遣偷师', 30);
                return { label: '' };
            }
            if (isStudyHostUnavailableError(error)) {
                studyBlocked.set(hostGid, Date.now() + 30 * 60_000);
                continue;
            }
            if (isNonMutualFriendError(error)) {
                studyBlocked.set(hostGid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            studyBlocked.set(hostGid, Date.now() + 10 * 60_000);
            noteError('偷师', error);
        }
    }
    return { label: '' };
}

function isFlowerLimitError(error: any): boolean {
    const text = String(error?.code || error?.message || error || '');
    return /上限|已满|最多|今日|亲密度|次数不足|1000018/.test(text);
}

async function autoSendFlower(auto: any, studyDelayMs = 0, sliceDeadline = Date.now() + PATROL_SLICE_MS): Promise<{ count: number; resumeAt?: number }> {
    if (isFeatureBlocked('flower')) return { count: 0 };
    const rawTargets = Array.isArray(auto?.restaurant_flower_friend_gids) ? auto.restaurant_flower_friend_gids : [];
    const targets = rawTargets.map(toNum).filter((gid: number) => gid > 0);
    if (!targets.length) return { count: 0 };

    const today = getSystemDateKey();
    const now = Date.now();
    const pendingTargets = targets.filter((gid: number) =>
        flowerBlockedDate.get(gid) !== today && (flowerFriendBlocked.get(gid) || 0) <= now,
    );
    if (!pendingTargets.length) return { count: 0 };

    const usable = await service.getUsableItems();
    const flowers = FLOWER_ITEM_IDS
        .map(id => usable.find((item: any) => toNum(item?.itemId) === id && toNum(item?.count) > 0))
        .filter(Boolean)
        .map((item: any) => ({ ...item, count: toNum(item.count) }));
    if (!flowers.length) {
        blockFeature('flower', '餐厅仓库暂无可用鲜花道具（大麦/满堂红/彩蝶迎宾），暂停自动送花', 30);
        return { count: 0 };
    }

    let sent = 0;
    let visited = 0;
    let resumeAt: number | undefined;
    for (const hostGid of pendingTargets) {
        if (busyUntil > Date.now()) break;
        const flower = flowers.find((item: any) => item.count > 0);
        if (!flower) break;
        if (visited >= MAX_FRIEND_INTERACT_PER_CYCLE || Date.now() >= sliceDeadline) {
            resumeAt = Math.max(Date.now() + 10_000, lastStudyActionAt + studyDelayMs);
            break;
        }
        const waitMs = studyDelayRemainingMs(studyDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) {
            resumeAt = Date.now() + waitMs;
            break;
        }
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        visited++;
        try {
            await withFriendRestaurant(hostGid, 0, async () => {
                await execute('useItem', {
                    itemId: flower.itemId,
                    uid: flower.uid,
                    count: 1,
                    hostGid,
                    useConfigId: flower.useId || 0,
                });
            });
            flower.count -= 1;
            sent++;
            flowerFriendBlocked.set(hostGid, Date.now() + 10 * 60_000);
            const friendLabel = require('../friend/profile-cache').getFriendDisplayName(hostGid) || `好友 ${hostGid}`;
            log('餐厅', `自动送花：向「${friendLabel}」摆放 ${flower.name} ×1`, {
                module: 'restaurant',
                event: 'restaurant_send_flower',
                result: 'ok',
                hostGid,
                itemId: flower.itemId,
            });
        } catch (error) {
            if (isBusyError(error)) { noteBusy('自动送花'); break; }
            if (isFlowerLimitError(error)) {
                flowerBlockedDate.set(hostGid, today);
                const friendLabel = require('../friend/profile-cache').getFriendDisplayName(hostGid) || `好友 ${hostGid}`;
                log('餐厅', `自动送花：好友「${friendLabel}」今日亲密度或摆放已达上限，当日跳过避免浪费鲜花`, {
                    module: 'restaurant',
                    event: 'restaurant_send_flower',
                    result: 'skip',
                    hostGid,
                });
                continue;
            }
            if (isNonMutualFriendError(error)) {
                flowerFriendBlocked.set(hostGid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            if (isNotOpenError(error) || isLockedError(error)) {
                blockFeature('flower', '好友餐厅送花暂不可用，暂停自动送花', 30);
                break;
            }
            flowerFriendBlocked.set(hostGid, Date.now() + 30 * 60_000);
            noteError('自动送花', error);
        }
        if (studyDelayMs > MAX_IN_LOCK_DELAY_MS) {
            resumeAt = lastStudyActionAt + studyDelayMs;
            break;
        }
    }
    return { count: sent, resumeAt };
}

async function autoCleanTrash(restaurant: any, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('clean_trash')) return 0;
    const trashes = Array.isArray(restaurant?.social?.trashes) ? restaurant.social.trashes : [];
    const trashIds = trashes.map((row: any) => toNum(row?.trash_id)).filter((id: number) => id > 0);
    if (!trashIds.length) return 0;
    await waitOwnDelay(delayMs);
    try {
        // 自家餐厅 GetRestaurant 返回的 social.can_clean_trash 为好友视角字段，可能恒为 false，直接按 trashes 清理
        const reply = await execute('cleanTrash', { hostGid: 0, trashIds });
        const cleaned = reply && reply.cleaned_count !== undefined ? toNum(reply.cleaned_count) : trashIds.length;
        if (cleaned > 0) {
            log('餐厅', `自动打扫自家餐厅垃圾 ×${cleaned}`, { module: 'restaurant', event: 'restaurant_clean_trash', result: 'ok' });
            return cleaned;
        }
        // 服务端返回实际清理 0 时短冷却 10 分钟，避免无效垃圾 ID 每轮反复空扫
        featureBlockedUntil.set('clean_trash', Date.now() + 10 * 60_000);
        return 0;
    } catch (error) {
        if (isBusyError(error)) { noteBusy('打扫餐厅垃圾'); return 0; }
        if (isNotOpenError(error)) {
            blockFeature('clean_trash', '餐厅打扫垃圾暂未开启，暂停自动打扫', 10);
            return 0;
        }
        throw error;
    }
}

async function autoCleanSocial(restaurant: any, delayMs = 0): Promise<number> {
    const items = Array.isArray(restaurant?.social?.social_items) ? restaurant.social.social_items : [];
    const ids = items.map((row: any) => toNum(row?.instance_id)).filter((id: number) => id > 0);
    if (!ids.length) return 0;
    await waitOwnDelay(delayMs);
    const reply = await execute('cleanSocialItems', { instanceIds: ids });
    const cleaned = toNum(reply?.cleaned_count) || ids.length;
    log('餐厅', `自动清理餐厅社交物品 ×${cleaned}`, { module: 'restaurant', event: 'restaurant_clean_social', result: 'ok' });
    return cleaned;
}

/**
 * 按好友总人数动态计算餐厅好友互动冷却时长：
 * 每批处理 3 位好友、接力间隔约 15 秒，确保完整扫完一遍大好友列表前，列表前排好友不会提前解冻导致重复扫同一批人。
 */
function computeFriendInteractCooldownMs(friendCount: number, touched: boolean): number {
    const total = Math.max(1, Math.trunc(Number(friendCount) || 1));
    const fullSweepMs = Math.ceil(total / MAX_FRIEND_INTERACT_PER_CYCLE) * 15_000;
    if (touched) {
        return Math.max(20 * 60_000, Math.min(90 * 60_000, Math.ceil(fullSweepMs * 1.5)));
    }
    return Math.max(45 * 60_000, Math.min(120 * 60_000, Math.ceil(fullSweepMs * 2)));
}

async function autoFriendInteract(studyDelayMs = 0, sliceDeadline = Date.now() + PATROL_SLICE_MS): Promise<{ label: string; resumeAt?: number }> {
    if (isFeatureBlocked('friends')) return { label: '' };
    const friends = await service.getFriendsPlain();
    if (!friends.length) return { label: '' };
    const now = Date.now();
    const touchedCooldownMs = computeFriendInteractCooldownMs(friends.length, true);
    const emptyCooldownMs = computeFriendInteractCooldownMs(friends.length, false);
    const moochCooldownMs = Math.max(30 * 60_000, touchedCooldownMs);
    let startIndex = 0;
    if (friendInteractCursorGid > 0) {
        const cursorIndex = friends.findIndex((item: any) => toNum(item?.gid) === friendInteractCursorGid);
        if (cursorIndex >= 0) startIndex = (cursorIndex + 1) % friends.length;
    }
    let mooch = 0;
    let clean = 0;
    let visited = 0;
    let resumeAt: number | undefined;
    const touchedNames: string[] = [];
    for (let step = 0; step < friends.length; step++) {
        if (busyUntil > Date.now()) break;
        const friend = friends[(startIndex + step) % friends.length];
        const social = friend?.restaurant?.social;
        const gid = toNum(friend?.gid);
        if (!social || !gid) continue;
        if ((friendInteractBlocked.get(gid) || 0) > now) continue;
        const doMooch = !!social.can_mooch && !isFeatureBlocked('mooch') && (friendMoochBlocked.get(gid) || 0) <= now;
        const doClean = !!social.can_clean_trash;
        if (!doMooch && !doClean) continue;
        if (visited >= MAX_FRIEND_INTERACT_PER_CYCLE || Date.now() >= sliceDeadline) {
            // 达到本切片好友上限或时间片上限，立刻释放全局场景锁，让路给农牧场与前台
            resumeAt = Math.max(Date.now() + 10_000, lastStudyActionAt + studyDelayMs);
            break;
        }
        const waitMs = studyDelayRemainingMs(studyDelayMs);
        if (waitMs > MAX_IN_LOCK_DELAY_MS) {
            // 大延迟绝不在锁内 sleep，记录唤醒时刻后立刻退出释放锁
            resumeAt = Date.now() + waitMs;
            break;
        }
        if (waitMs > 0) await sleep(waitMs);
        lastStudyActionAt = Date.now();
        visited++;
        friendInteractCursorGid = gid;
        try {
            await withFriendRestaurant(gid, 0, async () => {
                let touched = false;
                if (doMooch) {
                    try {
                        await rpc('moochDish', { host_gid: gid }, true);
                        mooch++;
                        touched = true;
                        friendMoochBlocked.set(gid, Date.now() + moochCooldownMs);
                        await sleep(200);
                    } catch (moochErr) {
                        if (isMoochClosedError(moochErr)) {
                            blockFeature('mooch', '当前阶段暂不开放好友蹭饭，暂停自动蹭饭', 30);
                        } else if (isMoochEmptyError(moochErr)) {
                            friendMoochBlocked.set(gid, Date.now() + moochCooldownMs);
                        } else {
                            throw moochErr;
                        }
                    }
                }
                if (doClean) {
                    const view = await rpc('getRestaurantVisitorView', { host_gid: gid, host_type: 0 });
                    const trashes = view?.restaurant?.social?.trashes || [];
                    const trashIds = trashes.map((t: any) => toNum(t?.trash_id)).filter(Boolean);
                    if (trashIds.length > 0) {
                        const cleanReply = await rpc('cleanTrash', { host_gid: gid, trash_ids: trashIds }, true);
                        const cleanedCount = cleanReply && cleanReply.cleaned_count !== undefined
                            ? toNum(cleanReply.cleaned_count)
                            : trashIds.length;
                        if (cleanedCount > 0) {
                            clean++;
                            touched = true;
                            await sleep(200);
                        }
                    }
                    // 无论是否清到垃圾都记录按人数动态缩放的冷却，实际清 0 时采用更长冷却杜绝反复空扫
                    friendInteractBlocked.set(gid, Date.now() + (touched ? touchedCooldownMs : emptyCooldownMs));
                } else if (touched) {
                    friendInteractBlocked.set(gid, Date.now() + touchedCooldownMs);
                }
                if (touched) {
                    const label = String(friend?.remark || friend?.name || '').trim()
                        || require('../friend/profile-cache').getFriendDisplayName(gid)
                        || String(gid);
                    if (label) touchedNames.push(label);
                }
            });
        } catch (error) {
            if (isBusyError(error)) { noteBusy('好友餐厅互动'); break; }
            if (isNonMutualFriendError(error)) {
                friendInteractBlocked.set(gid, Date.now() + 6 * 60 * 60_000);
                continue;
            }
            if (isNotOpenError(error) || isLockedError(error)) {
                blockFeature('friends', '餐厅好友互动暂不可用，暂停好友餐厅互动');
                break;
            }
            friendInteractBlocked.set(gid, Date.now() + emptyCooldownMs);
            noteError('好友餐厅互动', error);
        }
        // 若配置的延迟超过锁内短停阈值，每完成 1 位好友立刻退出释放场景锁
        if (studyDelayMs > MAX_IN_LOCK_DELAY_MS) {
            resumeAt = lastStudyActionAt + studyDelayMs;
            break;
        }
    }
    if (!mooch && !clean) return { label: '', resumeAt };
    const parts: string[] = [];
    if (mooch) parts.push(`蹭饭 ${mooch}`);
    if (clean) parts.push(`帮清垃圾 ${clean}`);
    const text = parts.join('、');
    const nameHint = touchedNames.length ? `（${touchedNames.slice(0, 3).join('、')}）` : '';
    log('餐厅', `好友餐厅互动：${text}${nameHint}`, { module: 'restaurant', event: 'restaurant_friend_interact', result: 'ok' });
    return { label: text, resumeAt };
}

/**
 * 自动加速研发：仅对已在研发中且尚未完成的菜品生效，每次巡查最多使用 1 个加速道具；
 * 不主动发起新研发，道具不足或不可用时冷却 30 分钟。
 */
async function autoSpeedResearch(delayMs = 0): Promise<string> {
    if (isFeatureBlocked('speed_research')) return '';
    const overview = await service.getRecipeRaw();
    const rows = service.recipeList(overview);
    const now = Date.now();
    for (const row of rows) {
        if (toNum(row?.recipe_state) !== 4) continue;
        const dishId = toNum(row?.dish_id);
        if (!dishId || (blockedSpeedResearch.get(dishId) || 0) > now) continue;
        const endAt = toNum(row?.research_progress?.end_at_ms);
        if (!(endAt > now)) continue;
        try {
            await waitOwnDelay(delayMs);
            const reply: any = await spendFoodCoinByReceipt(
                `speed-research:${dishId}`,
                () => execute('speedUpResearch', { dishId, count: 1 }),
                (result: any) => toNum((Array.isArray(result?.costs) ? result.costs : []).find((c: any) => toNum(c?.id) === 1034)?.count),
            );
            const name = cfg.getRestaurantDish(dishId)?.name || String(dishId);
            const costs = (Array.isArray(reply?.costs) ? reply.costs : [])
                .filter((c: any) => toNum(c?.count) > 0)
                .map((c: any) => `${cfg.getRestaurantItemName(toNum(c.id))}×${toNum(c.count)}`)
                .join('、');
            log('餐厅', `自动加速研发：${name}${costs ? `（消耗 ${costs}）` : ''}`, { module: 'restaurant', event: 'restaurant_speed_research', result: 'ok' });
            return name;
        } catch (error: any) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('研发加速', error); return ''; }
            if (isBusyError(error)) { noteBusy('研发加速'); return ''; }
            blockedSpeedResearch.set(dishId, now + 30 * 60_000);
            const text = String(error?.message || error || '');
            if (text.includes('不足') || text.includes('未解锁') || text.includes('未开启') || text.includes('上限')) {
                blockFeature('speed_research', '研发加速道具不足或暂不可用，暂停自动加速研发', 30);
            } else {
                noteError('研发加速', error);
            }
            return '';
        }
    }
    return '';
}

/**
 * 自动应答员工信任检查：仅回应对方已发起、接收方尚未选择的检查，
 * 按服务端下发的 outcomes 收益表为接收方选择最优选项，并自动标记已读历史结果；不主动发起、不耗道具。
 */
async function autoTrustCheck(delayMs = 0): Promise<number> {
    if (isFeatureBlocked('trust_check') || isFeatureBlocked('staff')) return 0;
    let overview: any;
    try {
        overview = await execute('getEmployOverview');
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }
    const active = Array.isArray(overview?.employee_state?.active) ? overview.employee_state.active : [];
    const nowSec = Math.floor(Date.now() / 1000);
    let handled = 0;
    for (const emp of active) {
        const employmentId = toNum(emp?.employment_id);
        if (!employmentId) continue;
        const checks = Array.isArray(emp?.trust_checks) ? emp.trust_checks : [];
        for (const check of checks) {
            const checkId = toNum(check?.check_id);
            if (!checkId) continue;
            if (check?.has_unread_result) {
                try { await execute('trustCheckMarkViewed', { employmentId, checkId }); } catch (error) { if (isBusyError(error)) throw error; }
            }
            const senderOption = toNum(check?.sender_option);
            const receiverOption = toNum(check?.receiver_option);
            if (!senderOption || receiverOption > 0) continue;
            const deadlineAt = toNum(check?.deadline_at);
            if (deadlineAt > 0 && deadlineAt <= nowSec) continue;
            const outcomes = Array.isArray(check?.outcomes) ? check.outcomes : [];
            let bestOption = 0;
            let bestScore = -Infinity;
            for (const outcome of outcomes) {
                if (toNum(outcome?.sender_option) !== senderOption) continue;
                const option = toNum(outcome?.receiver_option);
                if (option <= 0) continue;
                const result = outcome?.result || {};
                const win = toNum(result.receiver_win);
                const lose = toNum(result.receiver_lose);
                const score = (win - lose) * 1_000_000 + win;
                if (score > bestScore) { bestScore = score; bestOption = option; }
            }
            if (!bestOption) continue;
            try {
                await waitOwnDelay(delayMs);
                await execute('trustCheckDecide', { employmentId, checkId, option: bestOption });
                handled++;
                log('餐厅', `信任检查自动应答：选择选项 ${bestOption}`, { module: 'restaurant', event: 'restaurant_trust_check', result: 'ok' });
            } catch (error: any) {
                if (isBusyError(error)) throw error;
                noteError('信任检查应答', error);
            }
        }
    }
    return handled;
}

async function autoStaffClaim(delayMs = 0): Promise<number> {
    if (isFeatureBlocked('staff')) return 0;
    let reply: any;
    try {
        reply = await execute('getEmployOverview');
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }
    const active = Array.isArray(reply?.employee_state?.active) ? reply.employee_state.active : [];
    const nowMs = Date.now();
    const nowSec = getServerTimeSec();
    const candidates = active.filter((row: any) => {
        const id = toNum(row?.employment_id);
        if (id <= 0 || toNum(row?.status) !== 2) return false;
        if ((wageClaimBlocked.get(id) || 0) > nowMs) return false;
        if ((wageClaimCooldown.get(id) || 0) > nowMs) return false;
        const endAt = toNum(row?.end_at);
        // 刚到期的兼职记录预留 60 秒结算缓冲期，避免提前撞上 1054321
        if (endAt > 0 && endAt + WAGE_SETTLE_BUFFER_SEC > nowSec) return false;
        return true;
    });
    if (!candidates.length) return 0;

    let claimed = 0;
    for (const row of candidates) {
        if (busyUntil > Date.now()) break;
        const id = toNum(row.employment_id);
        try {
            await waitOwnDelay(delayMs);
            await execute('claimWage', { employmentIds: [id] });
            wageClaimCooldown.delete(id);
            wageClaimSeen.delete(id);
            wageClaimBlocked.delete(id);
            claimed++;
        } catch (error) {
            if (isBusyError(error)) { noteBusy('领取兼职工资'); break; }
            if (isNoClaimableWageError(error)) {
                const endAt = toNum(row?.end_at);
                const endMs = endAt > 0 ? endAt * 1000 : 0;
                const pastSettleWindow = endMs > 0 && (nowSec * 1000 - endMs) >= WAGE_TERMINAL_AFTER_END_MS;
                if (wageClaimSeen.has(id) || pastSettleWindow) {
                    wageClaimBlocked.set(id, Date.now() + WAGE_BLOCKED_TTL_MS);
                    wageClaimCooldown.delete(id);
                    wageClaimSeen.delete(id);
                    log('餐厅', `兼职记录 #${id} 无待领工资（code=1054321），已跳过后续自动领取`, {
                        module: 'restaurant',
                        event: 'restaurant_staff_claim',
                        result: 'skip',
                        employmentId: id,
                    });
                } else {
                    wageClaimCooldown.set(id, Date.now() + WAGE_RETRY_COOLDOWN_MS);
                    wageClaimSeen.add(id);
                    log('餐厅', `兼职记录 #${id} 暂未结算或无待领工资（code=1054321），30 分钟后复查一次`, {
                        module: 'restaurant',
                        event: 'restaurant_staff_claim',
                        result: 'skip',
                        employmentId: id,
                    });
                }
                continue;
            }
            noteError('员工工资', error);
        }
    }
    return claimed;
}

const STAFF_JOB_NAMES: Record<number, string> = { 1: '厨师', 2: '服务员', 3: '保安' };
type StaffJobId = 1 | 2 | 3;
const STAFF_JOB_IDS: readonly StaffJobId[] = [1, 2, 3];

export interface RoleTargets {
    1: number;
    2: number;
    3: number;
    stoveCount: number;
}

export interface StaffRebalanceStep {
    employmentId: number;
    name: string;
    from: StaffJobId;
    to: StaffJobId;
}

/** 统计餐厅当前布局中已摆放的灶台数量；未读取到布局时返回 null。 */
function countRestaurantStoves(restaurant: any): number | null {
    const furnitures = Array.isArray(restaurant?.layout?.furnitures) ? restaurant.layout.furnitures : [];
    if (!furnitures.length) return null;
    let count = 0;
    for (const item of furnitures) {
        const itemId = toNum(item?.item_id);
        const fCfg = cfg.getRestaurantFurniture(itemId);
        const type = String(fCfg?.furniture_type || '');
        if (type === '灶台' || itemId === 18020001) {
            count++;
        }
    }
    return count > 0 ? count : null;
}

function quotaMaxOfJob(quotas: any[], job: StaffJobId): number {
    const row = Array.isArray(quotas) ? quotas.find((q: any) => toNum(q?.job) === job) : null;
    if (!row) return 0;
    const raw = toNum(row?.max);
    return raw > 0 ? raw : 0;
}

/**
 * 按餐厅当前灶台数严格计算各岗位目标人数：
 * - 厨师(1) <= 灶台数（1 个灶台最多配 1 名厨师，避免闲置厨师白领工资）
 * - 保安(3) = 1 人（总编制 >= 2 且服务端配额允许时）
 * - 服务员(2) = 剩余全部名额（同时预留厨师与保安空位，防止服务员挤占）
 */
function computeHireRoleTargets(overview: any, restaurant: any, forRebalance = false): RoleTargets | null {
    const employer = overview?.employer_state || {};
    const capacity = toNum(employer.max_staffs);
    if (capacity <= 0) return null;
    const stoveCount = countRestaurantStoves(restaurant);
    if (stoveCount === null) return null;

    const staffs = Array.isArray(employer.staffs) ? employer.staffs : [];
    const quotas = Array.isArray(employer.quotas) ? employer.quotas : [];
    const curChef = staffs.filter((s: any) => toNum(s?.job) === 1).length;
    const curGuard = staffs.filter((s: any) => toNum(s?.job) === 3).length;

    const guardMax = quotaMaxOfJob(quotas, 3);
    const guardTarget = capacity >= 2 ? (guardMax > 0 ? Math.min(1, guardMax) : 1) : 0;
    const reservedGuard = forRebalance ? guardTarget : Math.max(curGuard, guardTarget);

    const chefMax = quotaMaxOfJob(quotas, 1);
    let chefTarget = Math.min(stoveCount, Math.max(0, capacity - reservedGuard));
    if (chefMax > 0) chefTarget = Math.min(chefTarget, chefMax);
    const reservedChef = forRebalance ? chefTarget : Math.max(curChef, chefTarget);

    const waiterMax = quotaMaxOfJob(quotas, 2);
    let waiterTarget = Math.max(0, capacity - reservedChef - reservedGuard);
    if (waiterMax > 0) waiterTarget = Math.min(waiterTarget, waiterMax);

    return { 1: chefTarget, 2: waiterTarget, 3: guardTarget, stoveCount };
}

/**
 * 服务端 StaffQuota.max === 0 表示该岗位（如厨师/服务员）无单岗硬上限，仅受总人数 max_staffs 限制；
 * 只有 max > 0（如保安 max=1）才受单岗配额限制。
 * 若已读取到灶台目标配比 targets，则严格卡死单岗人数不超过 targets[job]。
 */
function getOpenJobs(overview: any, targets: RoleTargets | null = null): StaffJobId[] {
    const employer = overview?.employer_state || {};
    const staffs = Array.isArray(employer.staffs) ? employer.staffs : [];
    const maxStaffs = toNum(employer.max_staffs);
    if (maxStaffs > 0 && staffs.length >= maxStaffs) return [];
    const quotas = Array.isArray(employer.quotas) ? employer.quotas : [];
    const open: StaffJobId[] = [];
    for (const job of STAFF_JOB_IDS) {
        const quota = quotas.find((row: any) => toNum(row?.job) === job);
        const current = staffs.filter((row: any) => toNum(row?.job) === job).length;
        const max = quota ? toNum(quota.max) : 0;
        if (quota && max > 0 && current >= max) continue;
        if (targets && current >= targets[job]) continue;
        open.push(job);
    }
    return open;
}

function getJobPriorityTierMap(overview: any, openJobs: StaffJobId[], stoveCount = 0): Map<number, number> {
    const tiers = new Map<number, number>();
    if (!openJobs.length) return tiers;
    const employer = overview?.employer_state || {};
    const staffs = Array.isArray(employer.staffs) ? employer.staffs : [];
    const maxStaffs = toNum(employer.max_staffs);
    const chefs = staffs.filter((s: any) => toNum(s?.job) === 1).length;
    const waiters = staffs.filter((s: any) => toNum(s?.job) === 2).length;
    const guards = staffs.filter((s: any) => toNum(s?.job) === 3).length;

    const buckets: StaffJobId[][] = [];
    const assigned = new Set<StaffJobId>();
    const addBucket = (jobs: StaffJobId[]) => {
        const valid = jobs.filter(j => openJobs.includes(j) && !assigned.has(j));
        if (valid.length) {
            buckets.push(valid);
            for (const j of valid) assigned.add(j);
        }
    };

    const zeroCore: StaffJobId[] = [];
    if (chefs === 0) zeroCore.push(1);
    if (waiters === 0) zeroCore.push(2);
    if (zeroCore.length) addBucket(zeroCore);

    if (guards === 0 && (maxStaffs === 0 || maxStaffs >= 2)) {
        addBucket([3]);
    }

    if (waiters < chefs) {
        addBucket([2]);
        addBucket([1]);
    } else if (chefs < waiters) {
        addBucket([1]);
        addBucket([2]);
    } else if (stoveCount > 0 && chefs >= stoveCount) {
        addBucket([2]);
        addBucket([1]);
    } else {
        addBucket([1, 2]);
    }

    addBucket([3]);
    addBucket([...openJobs]);

    buckets.forEach((group, tier) => {
        for (const job of group) tiers.set(job, tier);
    });
    return tiers;
}

function prioritizeOpenJobs(overview: any, openJobs: StaffJobId[], stoveCount = 0): StaffJobId[] {
    const tiers = getJobPriorityTierMap(overview, openJobs, stoveCount);
    return [...openJobs].sort((a, b) => (tiers.get(a) ?? 99) - (tiers.get(b) ?? 99) || a - b);
}

function roleSpecificBuffScore(buffs: any[], job: StaffJobId): number {
    let score = 0;
    for (const b of Array.isArray(buffs) ? buffs : []) {
        const scopeRole = toNum(b?.scope_role);
        const scopeKind = toNum(b?.scope_kind);
        if (scopeKind === 1 || scopeRole !== job) continue;
        const grade = Math.max(1, toNum(b?.grade) || 1);
        const effect = Math.max(0, toNum(b?.effect_value));
        score += grade * 1_000_000 + Math.min(effect, 999_999);
    }
    return score;
}

/**
 * 为在职员工规划无损调岗方案（仅调整可换岗的在职员工，不解雇不扣违约金）：
 * 1. 先消除超出灶台配比上限的岗位（例如厨师人数 > 灶台数时，优先把最不带厨师特长/更适合目标岗位的员工调去服务员或保安）；
 * 2. 调入顺序遵守服务端单岗配额上限，避免目标岗满员时先调入后调出。
 */
function planStaffRoleRebalance(overview: any, restaurant: any): StaffRebalanceStep[] {
    const targets = computeHireRoleTargets(overview, restaurant, true);
    if (!targets) return [];
    const employer = overview?.employer_state || {};
    const staffs = Array.isArray(employer.staffs) ? employer.staffs : [];
    const quotas = Array.isArray(employer.quotas) ? employer.quotas : [];
    if (!staffs.length) return [];

    interface StaffItem {
        employmentId: number;
        name: string;
        original: StaffJobId;
        assigned: StaffJobId;
        movable: boolean;
        scores: Record<StaffJobId, number>;
    }
    const counts: Record<StaffJobId, number> = { 1: 0, 2: 0, 3: 0 };
    const items: StaffItem[] = [];
    for (const s of staffs) {
        const job = toNum(s?.job) as StaffJobId;
        if (job !== 1 && job !== 2 && job !== 3) continue;
        counts[job]++;
        const employmentId = toNum(s?.employment_id);
        items.push({
            employmentId,
            name: String(s?.profile?.name || `员工 #${employmentId || s?.staff_id || 0}`),
            original: job,
            assigned: job,
            movable: employmentId > 0 && s?.can_change_job !== false,
            scores: {
                1: roleSpecificBuffScore(s?.buffs, 1),
                2: roleSpecificBuffScore(s?.buffs, 2),
                3: roleSpecificBuffScore(s?.buffs, 3),
            },
        });
    }
    if (!items.some(i => i.movable)) return [];

    // 1. 消除超标岗位（尤其是厨师 > 灶台数）
    for (const overRole of STAFF_JOB_IDS) {
        while (counts[overRole] > targets[overRole]) {
            const underRoles = STAFF_JOB_IDS.filter(r => counts[r] < targets[r]);
            if (!underRoles.length) break;
            const candidates = items.filter(i => i.movable && i.assigned === overRole);
            if (!candidates.length) break;
            let bestMove: { item: StaffItem; to: StaffJobId; delta: number } | null = null;
            for (const item of candidates) {
                for (const to of underRoles) {
                    const delta = item.scores[to] - item.scores[overRole];
                    if (!bestMove || delta > bestMove.delta) {
                        bestMove = { item, to, delta };
                    }
                }
            }
            if (!bestMove) break;
            counts[overRole]--;
            counts[bestMove.to]++;
            bestMove.item.assigned = bestMove.to;
        }
    }

    // 2. 在维持目标人数的情况下，交换岗位特长更对口的两名可换岗员工
    for (let pass = 0; pass < 6; pass++) {
        let improved = false;
        for (let i = 0; i < items.length; i++) {
            const a = items[i];
            if (!a.movable) continue;
            for (let j = i + 1; j < items.length; j++) {
                const b = items[j];
                if (!b.movable || a.assigned === b.assigned) continue;
                const before = a.scores[a.assigned] + b.scores[b.assigned];
                const after = a.scores[b.assigned] + b.scores[a.assigned];
                if (after > before) {
                    const tmp = a.assigned;
                    a.assigned = b.assigned;
                    b.assigned = tmp;
                    improved = true;
                }
            }
        }
        if (!improved) break;
    }

    // 3. 按单岗配额排序输出可执行换岗步骤（优先执行目标岗位尚有空余的步骤）
    const pending = items.filter(i => i.assigned !== i.original);
    if (!pending.length) return [];
    const simCounts: Record<StaffJobId, number> = { 1: 0, 2: 0, 3: 0 };
    for (const item of items) simCounts[item.original]++;
    const ordered: StaffRebalanceStep[] = [];
    const remaining = [...pending];
    while (remaining.length) {
        const idx = remaining.findIndex(item => {
            const qMax = quotaMaxOfJob(quotas, item.assigned);
            return qMax === 0 || simCounts[item.assigned] < qMax;
        });
        if (idx < 0) break;
        const [step] = remaining.splice(idx, 1);
        simCounts[step.original]--;
        simCounts[step.assigned]++;
        ordered.push({
            employmentId: step.employmentId,
            name: step.name,
            from: step.original,
            to: step.assigned,
        });
    }
    return ordered;
}

function collectActiveBuffsByType(overview: any): Map<number, { grade: number; effectValue: number }> {
    const active = new Map<number, { grade: number; effectValue: number }>();
    const record = (buff: any) => {
        const type = toNum(buff?.type);
        if (type <= 0) return;
        const grade = Math.max(0, toNum(buff?.grade));
        const effectValue = Math.max(0, toNum(buff?.effect_value));
        const prev = active.get(type);
        if (!prev || grade > prev.grade || (grade === prev.grade && effectValue > prev.effectValue)) {
            active.set(type, { grade, effectValue });
        }
    };
    for (const b of Array.isArray(overview?.active_buffs) ? overview.active_buffs : []) record(b);
    for (const s of Array.isArray(overview?.employer_state?.staffs) ? overview.employer_state.staffs : []) {
        const job = toNum(s?.job);
        for (const b of Array.isArray(s?.buffs) ? s.buffs : []) {
            const scopeRole = toNum(b?.scope_role);
            const scopeKind = toNum(b?.scope_kind);
            if (scopeKind === 1 || scopeRole === 0 || scopeRole === job) record(b);
        }
    }
    return active;
}

function scoreCandidateForJob(
    candidate: any,
    job: number,
    activeBuffs?: Map<number, { grade: number; effectValue: number }>,
): { score: number; matchedSpecialty: boolean; bestGrade: number } {
    const workingJob = toNum(candidate?.working_job);
    const buffs = Array.isArray(candidate?.buffs) ? candidate.buffs : [];
    let matchedSpecialty = workingJob > 0 && workingJob === job;
    let bestGrade = 0;
    let newTypeBonus = 0;
    let gradeGainBonus = 0;
    let roleBuffBonus = 0;
    let fallbackBuffBonus = 0;

    for (const buff of buffs) {
        const type = toNum(buff?.type);
        const grade = Math.max(1, toNum(buff?.grade) || 1);
        const effect = Math.max(0, toNum(buff?.effect_value));
        const scopeRole = toNum(buff?.scope_role);
        const scopeKind = toNum(buff?.scope_kind);
        const isUniversal = scopeKind === 1 || scopeRole === 0;
        const isExactRole = !isUniversal && scopeRole === job;
        if (!isUniversal && !isExactRole) continue;

        if (grade > bestGrade) bestGrade = grade;
        if (isExactRole) matchedSpecialty = true;

        // 同类型增益在游戏内取最高值不叠加：优先能补新特长类型或提升现有最高品阶的候选人
        const existing = activeBuffs && type > 0 ? activeBuffs.get(type) : undefined;
        if (!existing) {
            newTypeBonus += 30_000;
            gradeGainBonus += grade * 12_000 + effect;
            if (isExactRole) roleBuffBonus += 25_000 + grade * 1000;
        } else if (grade > existing.grade) {
            gradeGainBonus += (grade - existing.grade) * 12_000 + effect;
            if (isExactRole) roleBuffBonus += 15_000 + (grade - existing.grade) * 800;
        } else if (grade === existing.grade && effect > existing.effectValue) {
            gradeGainBonus += 3000 + (effect - existing.effectValue);
        } else {
            // 已有同类型同阶/更高阶增益时仅保留微弱兜底分，避免压过能带来新增益的好友
            fallbackBuffBonus += grade * 150 + (isExactRole ? 500 : 0);
        }
    }

    const source = toNum(candidate?.target?.source) || 1;
    let score = 0;
    if (workingJob > 0) {
        score += workingJob === job ? 100_000 : -20_000;
    }
    if (matchedSpecialty) score += 20_000;
    score += newTypeBonus + gradeGainBonus + roleBuffBonus + fallbackBuffBonus;
    if (source === 2) score += 1000;
    return { score, matchedSpecialty, bestGrade };
}

function pickBestHireCost(candidate: any, balance: number): any {
    const costs = (Array.isArray(candidate?.hire_costs) ? candidate.hire_costs : [])
        .filter((row: any) => toNum(row?.tier_id) > 0 && toNum(row?.wage) >= 0)
        .sort((a: any, b: any) => toNum(a.wage) - toNum(b.wage) || toNum(b.hire_sec) - toNum(a.hire_sec));
    if (!costs.length) return null;
    const affordable = costs.find((row: any) => toNum(row.wage) === 0 || balance < 0 || toNum(row.wage) <= balance);
    return affordable || null;
}

async function autoHire(delayMs = 0, restaurant: any = null): Promise<number> {
    if (isFeatureBlocked('staff')) return 0;
    let overview: any;
    try {
        overview = await execute('getEmployOverview');
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return 0; }
        throw error;
    }

    // 1. 先按灶台配比对已在职的可换岗员工做无损调岗纠偏（例如厨师超灶台数时自动转服务员/保安）
    let rebalanced = 0;
    if (restaurant) {
        const moves = planStaffRoleRebalance(overview, restaurant);
        for (const step of moves) {
            if (busyUntil > Date.now()) break;
            try {
                await waitOwnDelay(delayMs);
                await execute('changeStaffJob', { employmentId: step.employmentId, job: step.to });
                rebalanced++;
                log('餐厅', `自动调岗：${step.name} ${STAFF_JOB_NAMES[step.from]} → ${STAFF_JOB_NAMES[step.to]}（按灶台配比纠偏）`, {
                    module: 'restaurant',
                    event: 'restaurant_staff',
                    result: 'ok',
                    employmentId: step.employmentId,
                    from: step.from,
                    to: step.to,
                });
            } catch (error) {
                if (isBusyError(error)) { noteBusy('员工调岗'); break; }
                noteError('员工调岗', error);
                break;
            }
        }
        if (rebalanced > 0) {
            try {
                overview = await execute('getEmployOverview');
            } catch {
                return rebalanced;
            }
        }
    }

    // 2. 按灶台数硬控各岗位上限，过滤出真正还有缺口的岗位
    const roleTargets = restaurant ? computeHireRoleTargets(overview, restaurant, false) : null;
    const openJobs = getOpenJobs(overview, roleTargets);
    if (!openJobs.length) return rebalanced;
    const stoveCount = roleTargets?.stoveCount ?? (countRestaurantStoves(restaurant) || 0);
    const jobTierMap = getJobPriorityTierMap(overview, openJobs, stoveCount);
    const prioritizedJobs = prioritizeOpenJobs(overview, openJobs, stoveCount);
    const activeBuffs = collectActiveBuffsByType(overview);

    let reply: any;
    try {
        reply = await execute('getStaffCandidates', {});
    } catch (error) {
        if (isLockedError(error)) { blockFeature('staff', '员工功能未解锁，暂停自动雇佣与领工资'); return rebalanced; }
        throw error;
    }
    const staffs = Array.isArray(overview?.employer_state?.staffs) ? overview.employer_state.staffs : [];
    const hiredCfgIds = new Set<number>(staffs.map((s: any) => toNum(s?.cfg_id)).filter((id: number) => id > 0));
    const hiredFriendGids = new Set<number>(staffs.map((s: any) => toNum(s?.profile?.gid)).filter((gid: number) => gid > 0));
    const balance = await service.getRestaurantItemBalance(1034).catch(() => -1);

    const candidates = Array.isArray(reply?.candidates) ? reply.candidates : [];
    const plans: Array<{
        candidate: any;
        job: number;
        tier: any;
        score: number;
        jobRank: number;
        bestGrade: number;
        source: number;
        targetId: number;
        cfgId: number;
    }> = [];

    for (const row of candidates) {
        if (toNum(row?.state) !== 1) continue;
        const source = toNum(row?.target?.source) || (toNum(row?.target?.gid) > 0 ? 2 : 1);
        const targetId = source === 2 ? toNum(row?.target?.gid) : 0;
        const cfgId = toNum(row?.cfg_id);
        if (source === 2) {
            if (!targetId || hiredFriendGids.has(targetId)) continue;
        } else if (source === 1) {
            if (!cfgId || hiredCfgIds.has(cfgId)) continue;
        } else {
            continue;
        }
        const tier = pickBestHireCost(row, balance);
        if (!tier) continue;
        const workingJob = toNum(row?.working_job);
        const candidateJobs = source === 1 && workingJob > 0
            ? prioritizedJobs.filter(j => j === workingJob)
            : prioritizedJobs;
        for (const job of candidateJobs) {
            const evalRes = scoreCandidateForJob(row, job, activeBuffs);
            const jobRank = jobTierMap.get(job) ?? 99;
            plans.push({
                candidate: row,
                job,
                tier,
                score: evalRes.score,
                jobRank,
                bestGrade: evalRes.bestGrade,
                source,
                targetId,
                cfgId,
            });
        }
    }

    if (!plans.length) return rebalanced;
    plans.sort((a, b) => a.jobRank - b.jobRank || b.score - a.score || toNum(a.tier.wage) - toNum(b.tier.wage));
    const best = plans[0];
    const target = {
        source: best.source,
        target_id: best.targetId,
        tier_id: toNum(best.tier.tier_id),
        job: best.job,
        ark_token: '',
        cfg_id: best.cfgId,
    };
    await waitOwnDelay(delayMs);
    try {
        await spendFoodCoin(
            `hire:${best.source}:${best.targetId || best.cfgId}:${best.job}`,
            Math.max(0, toNum(best.tier.wage)),
            balance,
            () => execute('hireStaff', { targets: [target] }),
        );
    } catch (error) {
        if (isSpendingBlockedError(error)) { noteSpendingBlock('雇佣', error); return rebalanced; }
        throw error;
    }
    const name = String(best.candidate?.target?.name || (best.source === 2 ? `好友 ${best.targetId}` : `员工 #${best.cfgId}`));
    log('餐厅', `自动雇佣 ${name} 担任${STAFF_JOB_NAMES[best.job] || `岗位${best.job}`}${best.bestGrade > 0 ? `（品阶 ${best.bestGrade}）` : ''}`, {
        module: 'restaurant',
        event: 'restaurant_staff',
        result: 'ok',
    });
    return rebalanced + 1;
}

function clampTakeoutBuyCount(value: unknown): number {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(20, n)) : 1;
}

/**
 * 自动购买餐厅外卖道具：
 * - 按用户货币开关分别放行「厨神券买小份 80041」与「钻石优先买大份无人机 80043 → 中份 80042 → 小份 80041」；
 * - 每个通道受每日限额（restaurant_auto_buy_takeout_count，1–20）约束；
 * - 余额不足/限购/已下架安静跳过，异常冷却 30 分钟。
 */
async function autoBuyTakeout(auto: any, delayMs = 0): Promise<string> {
    if (isFeatureBlocked('buy_takeout')) return '';
    const allowDiamond = auto?.restaurant_auto_buy_takeout_diamond === true;
    const allowVoucher = auto?.restaurant_auto_buy_takeout_voucher !== false;
    if (!allowDiamond && !allowVoucher) return '';

    const today = getSystemDateKey();
    if (takeoutBuyDate !== today) {
        takeoutBuyDate = today;
        takeoutBuyCounts = {};
    }
    const limitPerChannel = clampTakeoutBuyCount(auto?.restaurant_auto_buy_takeout_count);
    const targets: Array<{ key: string; label: string; slot: number; currency: number; itemIds: number[] }> = [];
    if (allowDiamond) {
        targets.push(
            { key: 'gift_diamond', label: '礼包商店钻石外卖', slot: TAKEOUT_MALL_SLOTS.gift, currency: TAKEOUT_CURRENCY_DIAMOND, itemIds: [80043, 80042, 80041] },
            { key: 'limited_diamond', label: '限时商店钻石外卖', slot: TAKEOUT_MALL_SLOTS.limited, currency: TAKEOUT_CURRENCY_DIAMOND, itemIds: [80043, 80042, 80041] },
        );
    }
    if (allowVoucher) {
        targets.push(
            { key: 'gift_voucher', label: '礼包商店厨神券外卖', slot: TAKEOUT_MALL_SLOTS.gift, currency: TAKEOUT_CURRENCY_VOUCHER, itemIds: [80041] },
        );
    }

    const slotGoods = new Map<number, any[]>();
    const bought: string[] = [];
    for (const target of targets) {
        if (busyUntil > Date.now()) break;
        const now = Date.now();
        if ((takeoutBuyBlockedUntil.get(target.key) || 0) > now) continue;
        if (limitPerChannel - (takeoutBuyCounts[target.key] || 0) <= 0) continue;

        let goods = slotGoods.get(target.slot);
        if (!goods) {
            try {
                const reply = await mall.getMallList(target.slot, false);
                goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
                slotGoods.set(target.slot, goods);
            } catch (error: any) {
                takeoutBuyBlockedUntil.set(target.key, now + 30 * 60_000);
                log('餐厅', `${target.label}读取商城失败：${error?.message || error}`, { module: 'restaurant', event: 'restaurant_buy_takeout', result: 'warn' });
                continue;
            }
        }
        const rankOf = (g: any) => {
            const rewards = Array.isArray(g?.reward_items) ? g.reward_items : [];
            const hit = rewards.find((r: any) => target.itemIds.includes(toNum(r?.id)));
            return hit ? target.itemIds.indexOf(toNum(hit.id)) : 99;
        };
        const candidates = goods.filter((g: any) => {
            if (!g || !toNum(g?.goods_id) || g.is_free || g.ad_only) return false;
            if (g.share?.share_only && toNum(g.share?.share_status) !== 2) return false;
            if (g.is_available === false) return false;
            if (toNum(g?.price?.id) !== target.currency || toNum(g?.price?.count) <= 0) return false;
            const limit = g?.purchase_limit;
            const limitCount = toNum(limit?.limit_count);
            if (limitCount > 0 && toNum(limit?.bought_count) >= limitCount) return false;
            const rewards = Array.isArray(g?.reward_items) ? g.reward_items : [];
            return rewards.some((r: any) => target.itemIds.includes(toNum(r?.id)));
        }).sort((a: any, b: any) => rankOf(a) - rankOf(b));
        if (!candidates.length) continue;

        let balance = await service.getRestaurantItemBalance(target.currency);
        let boughtHere = 0;
        for (const g of candidates) {
            const remainingQuota = limitPerChannel - (takeoutBuyCounts[target.key] || 0);
            if (remainingQuota <= 0) break;
            const priceCount = toNum(g?.price?.count);
            if (priceCount <= 0 || balance < priceCount) continue;
            const limit = g?.purchase_limit;
            const limitCount = toNum(limit?.limit_count);
            const limitLeft = limitCount > 0 ? limitCount - toNum(limit?.bought_count) : remainingQuota;
            const times = Math.min(remainingQuota, Math.max(0, limitLeft));
            for (let i = 0; i < times; i++) {
                try {
                    await waitOwnDelay(delayMs);
                    await execute('buyMallGoods', { goodsId: toNum(g.goods_id), count: 1 });
                    balance -= priceCount;
                    takeoutBuyCounts[target.key] = (takeoutBuyCounts[target.key] || 0) + 1;
                    boughtHere++;
                    const reward = (Array.isArray(g.reward_items) ? g.reward_items : []).find((r: any) => target.itemIds.includes(toNum(r?.id)));
                    bought.push(`${g.name || `商品 #${toNum(g.goods_id)}`}${reward && toNum(reward.count) > 1 ? `×${toNum(reward.count)}` : ''}`);
                } catch (error: any) {
                    if (isBusyError(error)) { noteBusy('购买外卖'); break; }
                    const text = String(error?.message || error || '');
                    if (/不足|限购|上限|下架|不可购买|已售/.test(text)) break;
                    takeoutBuyBlockedUntil.set(target.key, Date.now() + 30 * 60_000);
                    noteError('购买外卖', error);
                    break;
                }
                await sleep(300);
            }
            if (boughtHere > 0) break;
        }
    }
    if (!bought.length) return '';
    log('餐厅', `自动购买外卖：${bought.join('、')}`, { module: 'restaurant', event: 'restaurant_buy_takeout', result: 'ok' });
    return `购买外卖${bought.length}`;
}

/** 按大份无人机(80043) → 中份(80042) → 小份(80041) 优先使用，每次巡查每种最多使用 1 个，避免一次吞空库存。 */
async function autoUseTakeout(delayMs = 0): Promise<number> {
    const items = await service.getUsableItems();
    const takeouts = items
        .filter((usable: any) => usable.effect === '餐厅外卖' && toNum(usable.count) > 0)
        .sort((a: any, b: any) => {
            const ra = TAKEOUT_ITEM_IDS.indexOf(toNum(a.itemId));
            const rb = TAKEOUT_ITEM_IDS.indexOf(toNum(b.itemId));
            return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
        });
    let used = 0;
    for (const usable of takeouts.slice(0, 3)) {
        if (busyUntil > Date.now()) break;
        try {
            await waitOwnDelay(delayMs);
            await execute('useItem', { itemId: toNum(usable.itemId), uid: usable.uid, count: 1, useConfigId: usable.useId });
            used++;
            await sleep(250);
        } catch (error) {
            if (isBusyError(error)) { noteBusy('使用外卖道具'); break; }
            noteError('使用外卖道具', error);
            break;
        }
    }
    return used;
}

async function getItemBalance(itemId: number): Promise<number> {
    return service.getRestaurantItemBalance(itemId);
}

function conditionMet(cond: string | undefined, level: number, decorLevel: number): boolean {
    const parsed = cfg.parseRestaurantCondition(cond);
    return (!parsed.restaurantLevel || level >= parsed.restaurantLevel)
        && (!parsed.decorLevel || decorLevel >= parsed.decorLevel);
}

async function autoSkin(delayMs = 0): Promise<number> {
    if (isFeatureBlocked('build')) return 0;
    try {
        await waitOwnDelay(delayMs);
        const result = await execute('autoEquipBestSkins');
        const count = toNum(result?.updatedCount);
        if (count > 0) {
            log('餐厅', `自动装备最高分家具皮肤 ×${count}（+${toNum(result?.scoreGain)} 装修分）`, { module: 'restaurant', event: 'restaurant_skin', result: 'ok' });
        }
        return count;
    } catch (error) {
        if (isLockedError(error)) { blockFeature('build', '装修功能未解锁，暂停自动装修与换肤'); return 0; }
        throw error;
    }
}

async function autoBuild(restaurant: any, delayMs = 0): Promise<number> {
    if (isFeatureBlocked('build')) return 0;
    if (!isFeatureBlocked('place_tables')) {
        try {
            await waitOwnDelay(delayMs);
            const placed = await execute('autoPlaceTables');
            if (toNum(placed?.placedCount) > 0) {
                log('餐厅', `自动摆放空闲功能家具 ×${toNum(placed.placedCount)}`, { module: 'restaurant', event: 'restaurant_build', result: 'ok' });
                return toNum(placed.placedCount);
            }
            // 无空闲家具或无合法摆放格时冷却 60 分钟，避免每轮巡查反复试探 10 次 PreviewSaveLayout
            featureBlockedUntil.set('place_tables', Date.now() + 60 * 60_000);
        } catch (error) {
            if (isLockedError(error)) { blockFeature('build', '装修功能未解锁，暂停自动装修与换肤'); return 0; }
            if (isBusyError(error)) throw error;
            featureBlockedUntil.set('place_tables', Date.now() + 30 * 60_000);
        }
    }
    const level = toNum(restaurant?.profile?.level);
    const decorLevel = toNum(restaurant?.score?.decor_level);
    const balance = await getItemBalance(1034);
    const expansion = restaurant?.expansion || {};
    const nextExpansion = cfg.getRestaurantExpansion(toNum(expansion.count) + 1);
    if (nextExpansion && !isFeatureBlocked('expand') && conditionMet(nextExpansion.conds, level, decorLevel)) {
        const cost = cfg.parseRestaurantCosts(nextExpansion.items).find((row: any) => row.id === 1034)?.count || 0;
        if (cost <= balance) {
            const size = Math.max(1, toNum(nextExpansion.size) || 1);
            for (const cells of [{ xCells: size, yCells: 0 }, { xCells: 0, yCells: size }]) {
                try {
                    await waitOwnDelay(delayMs);
                    await spendFoodCoin(
                        `expand:${toNum(expansion.count) + 1}:${size}`,
                        cost,
                        balance,
                        () => execute('expandLayout', cells),
                    );
                    featureBlockedUntil.delete('place_tables');
                    log('餐厅', `自动扩建餐厅 ×${size}`, { module: 'restaurant', event: 'restaurant_build', result: 'ok' });
                    return 1;
                } catch (error) {
                    if (isSpendingBlockedError(error)) { noteSpendingBlock('扩建', error); break; }
                    if (isBusyError(error)) throw error;
                    const text = String((error as any)?.message || error || '');
                    if (text.includes('1054429') || text.includes('扩建所需餐厅等级不足') || text.includes('等级不足') || isLockedError(error)) {
                        blockFeature('expand', '餐厅等级不足，暂停自动扩建', 60);
                        break;
                    }
                    if (isNotOpenError(error)) {
                        blockFeature('expand', '餐厅扩建暂未开放，暂停自动扩建', 60);
                        break;
                    }
                }
            }
        }
    }
    const furnitures = Array.isArray(restaurant?.layout?.furnitures) ? restaurant.layout.furnitures : [];
    for (const item of furnitures) {
        const config = cfg.getRestaurantFurniture(toNum(item.item_id));
        if (!config) continue;
        const currentLevel = toNum(item.level) || 1;
        const nextLevel = currentLevel + 1;
        if (!cfg.getRestaurantFurnitureLevel(config.furniture_type, nextLevel)) continue;
        const sameType = furnitures.filter((other: any) => cfg.getRestaurantFurniture(toNum(other.item_id))?.furniture_type === config.furniture_type);
        const upgraded = sameType.filter((other: any) => toNum(other.level) >= nextLevel).length;
        const needs = cfg.getRestaurantFurnitureUpgradeNeeds(config.furniture_type, nextLevel);
        const need = needs.find((row: any) => toNum(row.count) === upgraded + 1) || needs[upgraded] || needs[0];
        if (!need || !conditionMet(need.cond, level, decorLevel)) continue;
        const cost = cfg.parseRestaurantCosts(need.items_need).find((row: any) => row.id === 1034)?.count || 0;
        if (cost > balance) continue;
        try {
            await waitOwnDelay(delayMs);
            await spendFoodCoin(
                `furniture:${toNum(item.instance_id)}:${nextLevel}`,
                cost,
                balance,
                () => execute('upgradeFurniture', { instanceId: toNum(item.instance_id) }),
            );
            log('餐厅', `自动升级家具 ${config.furniture_type} Lv.${currentLevel}→${nextLevel}`, { module: 'restaurant', event: 'restaurant_build', result: 'ok' });
            return 1;
        } catch (error) {
            if (isSpendingBlockedError(error)) { noteSpendingBlock('家具升级', error); return 0; }
            if (isLockedError(error)) { blockFeature('build', '装修功能未解锁，暂停自动装修与换肤'); return 0; }
            if (isBusyError(error)) throw error;
        }
    }
    return 0;
}

function collectOperateAwards(reply: any, subKey: 'task_claim' | 'task_tier_claim' | 'growth_fund_claim' | 'invite_gift_claim_all'): Array<{ id: number; name: string; count: number }> {
    const actionsMod = require('./actions');
    const normalize = typeof actionsMod.normalizeRestaurantRewards === 'function'
        ? actionsMod.normalizeRestaurantRewards
        : (() => []);
    return normalize([
        ...(Array.isArray(reply?.[subKey]?.awards) ? reply[subKey].awards : []),
        ...(Array.isArray(reply?.rewards) ? reply.rewards : []),
        ...(Array.isArray(reply?.items) ? reply.items : []),
    ]);
}

function formatRewardBrief(rewards: Array<{ id: number; name: string; count: number }>): string {
    return rewards.map((item) => `${item.name} ×${item.count.toLocaleString('zh-CN')}`).join('、');
}

async function claimGrowthFunds(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    const reply = await rpcActivity('List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
    const funds = service.growthFundsFromReply(reply);
    let total = 0;
    const rawRewards: Array<{ id: number; name: string; count: number }> = [];
    for (const fund of funds) {
        const id = toNum(fund?.id);
        if (!id) continue;
        const claimedIds = new Set<number>();
        for (const tier of fund.tiers || []) {
            const tierId = toNum(tier?.tierId);
            if (!tierId || claimedIds.has(tierId) || tier?.claimable !== true) continue;
            claimedIds.add(tierId);
            // 免费/进阶双轨均在同一 tierId 可领时，逐轨调用一次领奖
            const tracks = Math.max(1, (tier.freeCanClaim ? 1 : 0) + (tier.paidCanClaim ? 1 : 0));
            for (let t = 0; t < tracks; t++) {
                try {
                    const opReply = await rpcActivity('Operate', 'OperateRequest', 'OperateReply', {
                        id,
                        cmd: 76,
                        growth_fund_claim: { tier_id: tierId },
                    });
                    const rewards = collectOperateAwards(opReply, 'growth_fund_claim');
                    if (rewards.length) rawRewards.push(...rewards);
                    total++;
                } catch (error) {
                    if (t > 0) break;
                    noteError('成长基金领奖', error);
                    break;
                }
            }
        }
    }
    const actionsMod = require('./actions');
    const merged = typeof actionsMod.normalizeRestaurantRewards === 'function' ? actionsMod.normalizeRestaurantRewards(rawRewards) : rawRewards;
    if (total > 0) {
        const text = formatRewardBrief(merged);
        log('餐厅', `领取爆单计划奖励 ×${total}${text ? ` → ${text}` : ''}`, { module: 'restaurant', event: 'restaurant_event', result: 'ok' });
        if (merged.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 领取爆单计划奖励', merged.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
    }
    return { claimed: total, rewards: merged };
}

async function claimInviteGifts(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    const reply = await rpcActivity('List', 'ActivityListRequest', 'ActivityListReply', { game_scene_id: 3 });
    const groups = service.flattenActivityGroups(reply?.activities || []);
    let total = 0;
    const rawRewards: Array<{ id: number; name: string; count: number }> = [];
    for (const group of groups) {
        const gift = group?.invite_gift;
        const id = toNum(group?.activity?.activity_id);
        if (!gift || !id) continue;
        const tierIds = (gift.tiers || [])
            .filter((tier: any) => toNum(tier?.status) === 1)
            .map((tier: any) => toNum(tier.tier_id))
            .filter(Boolean);
        if (!tierIds.length) continue;
        try {
            const opReply = await rpcActivity('Operate', 'OperateRequest', 'OperateReply', {
                id,
                cmd: 110,
                invite_gift_claim_all: { tier_ids: tierIds },
            });
            const rewards = collectOperateAwards(opReply, 'invite_gift_claim_all');
            if (rewards.length) rawRewards.push(...rewards);
            total += tierIds.length;
        } catch (error) {
            noteError('餐厅相聚领奖', error);
        }
    }
    const actionsMod = require('./actions');
    const merged = typeof actionsMod.normalizeRestaurantRewards === 'function' ? actionsMod.normalizeRestaurantRewards(rawRewards) : rawRewards;
    if (total > 0) {
        const text = formatRewardBrief(merged);
        log('餐厅', `领取餐厅相聚奖励 ×${total}${text ? ` → ${text}` : ''}`, { module: 'restaurant', event: 'restaurant_event', result: 'ok' });
        if (merged.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 领取餐厅相聚奖励', merged.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
    }
    return { claimed: total, rewards: merged };
}

async function claimEventsDetailed(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    let total = 0;
    let taskAndTierClaimed = 0;
    const taskAndTierRewards: Array<{ id: number; name: string; count: number }> = [];
    const allRewards: Array<{ id: number; name: string; count: number }> = [];
    const attempted = new Set<string>();
    for (let pass = 0; pass < 5; pass++) {
        const events = await service.getActivityTaskEvents();
        let claimed = 0;
        for (const event of events) {
            if (!event?.id) continue;
            for (const task of event.tasks || []) {
                if (toNum(task.status) !== 2) continue;
                const key = `${event.id}:task:${task.taskId}`;
                if (attempted.has(key)) continue;
                attempted.add(key);
                try {
                    const opReply = await executeActivity('Operate', { id: event.id, cmd: 82, task_claim: { task_id: task.taskId } });
                    const rewards = collectOperateAwards(opReply, 'task_claim');
                    if (rewards.length) {
                        taskAndTierRewards.push(...rewards);
                        allRewards.push(...rewards);
                    }
                    total++;
                    taskAndTierClaimed++;
                    claimed++;
                } catch (error) {
                    noteError('活动任务领奖', error);
                }
            }
            for (const tier of event.tiers || []) {
                if (toNum(tier.status) !== 2) continue;
                const key = `${event.id}:tier:${tier.tierId}`;
                if (attempted.has(key)) continue;
                attempted.add(key);
                try {
                    const opReply = await executeActivity('Operate', { id: event.id, cmd: 83, task_tier_claim: { tier_id: tier.tierId } });
                    const rewards = collectOperateAwards(opReply, 'task_tier_claim');
                    if (rewards.length) {
                        taskAndTierRewards.push(...rewards);
                        allRewards.push(...rewards);
                    }
                    total++;
                    taskAndTierClaimed++;
                    claimed++;
                } catch (error) {
                    noteError('活动档位领奖', error);
                }
            }
        }
        if (!claimed) break;
        await sleep(300);
    }
    const actionsMod = require('./actions');
    const normalize = typeof actionsMod.normalizeRestaurantRewards === 'function'
        ? actionsMod.normalizeRestaurantRewards
        : ((list: any[]) => list);
    if (taskAndTierClaimed > 0) {
        const mergedTaskRewards = normalize(taskAndTierRewards);
        const text = formatRewardBrief(mergedTaskRewards);
        log('餐厅', `领取餐厅活动任务与档位 ×${taskAndTierClaimed}${text ? ` → ${text}` : ''}`, { module: 'restaurant', event: 'restaurant_event', result: 'ok' });
        if (mergedTaskRewards.length) {
            const { recordAccountReceipt } = require('../account-ledger');
            recordAccountReceipt('餐厅 · 领取餐厅活动任务与档位', mergedTaskRewards.map((item: any) => ({ id: item.id, count: String(item.count) })));
        }
    }
    try {
        const gf = await claimGrowthFunds();
        total += gf.claimed;
        if (gf.rewards.length) allRewards.push(...gf.rewards);
    } catch (error) {
        noteError('成长基金领奖', error);
    }
    try {
        const ig = await claimInviteGifts();
        total += ig.claimed;
        if (ig.rewards.length) allRewards.push(...ig.rewards);
    } catch (error) {
        noteError('餐厅相聚领奖', error);
    }
    return { claimed: total, rewards: normalize(allRewards) };
}

async function claimEventsManual(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    try {
        return await claimEventsDetailed();
    } finally {
        const center = require('../activity-center');
        if (center && typeof center.invalidateSceneActivityCache === 'function') {
            center.invalidateSceneActivityCache(3);
        }
    }
}

async function claimEvents(): Promise<number> {
    const res = await claimEventsDetailed();
    return res.claimed;
}

async function run(): Promise<void> {
    const now = Date.now();
    if (busyUntil > now) return;
    const auto: any = getAutomation();
    const plan = getPatrolPlan(auto, now);
    const ownDue = plan.ownWork && now >= plan.ownAt;
    const friendDue = plan.friendWork && now >= plan.friendAt;
    if (!ownDue && !friendDue) return;

    if (ownDue) nextOwnCheckAt = now + getCheckIntervalMs(auto, false);
    if (friendDue) nextFriendCheckAt = now + getCheckIntervalMs(auto, true);
    lastRunAt = now;

    const ownDelayMs = getActionDelayMs(auto);
    const studyDelayMs = getStudyDelayMs(auto);
    const quietNonSpending = isOwnQuietNonSpending(auto, now);

    try {
        await inScene(async (sceneRestaurant) => {
            const sliceDeadline = Date.now() + PATROL_SLICE_MS;
            const restaurant = sceneRestaurant || await execute('getRestaurant').then((reply: any) => reply?.restaurant || null);
            if (!service.isRestaurantCreated(restaurant)) return;
            const actions: string[] = [];

            if (ownDue) {
                if (enabled('restaurant_auto_orders')) {
                    try { const n = await autoOrders(restaurant, ownDelayMs); if (n) actions.push(`上菜/结账${n}`); } catch (error) { noteError('上菜', error); }
                }
                if (busyUntil > Date.now()) return;
                if (enabled('restaurant_auto_shelf')) {
                    try { const n = await autoShelf(restaurant, auto, ownDelayMs); if (n) actions.push(`上架换菜${n}`); } catch (error) { noteError('自动上架', error); }
                }
                if (enabled('restaurant_auto_restock')) {
                    try { const n = await autoRestock(restaurant, Number(auto?.restaurant_restock_threshold_percent) || 20, ownDelayMs); if (n) actions.push(`补货${n}`); } catch (error) { noteError('补货', error); }
                }
                if (enabled('restaurant_auto_clean_trash')) {
                    try { const n = await autoCleanTrash(restaurant, ownDelayMs); if (n) actions.push(`打扫垃圾${n}`); } catch (error) { noteError('打扫餐厅垃圾', error); }
                }
                if (enabled('restaurant_auto_clean_social')) {
                    try { const n = await autoCleanSocial(restaurant, ownDelayMs); if (n) actions.push(`清理社交${n}`); } catch (error) { noteError('清理社交物品', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_research')) {
                    try { const n = await autoResearch(restaurant, ownDelayMs); if (n) actions.push(`研发${n}`); } catch (error) { noteError('研发', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_speed_research')) {
                    try { const n = await autoSpeedResearch(ownDelayMs); if (n) actions.push(`加速研发${n}`); } catch (error) { noteError('研发加速', error); }
                }
                if (enabled('restaurant_auto_staff_claim')) {
                    try { const n = await autoStaffClaim(ownDelayMs); if (n) actions.push(`领工资${n}`); } catch (error) { noteError('员工工资', error); }
                }
                if (enabled('restaurant_auto_trust_check')) {
                    try { const n = await autoTrustCheck(ownDelayMs); if (n) actions.push(`信任应答${n}`); } catch (error) { noteError('信任检查应答', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_hire')) {
                    try { const n = await autoHire(ownDelayMs, restaurant); if (n) actions.push(`雇佣${n}`); } catch (error) { noteError('雇佣', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_buy_takeout')) {
                    try { const msg = await autoBuyTakeout(auto, ownDelayMs); if (msg) actions.push(msg); } catch (error) { noteError('购买外卖', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_use_takeout')) {
                    try { const n = await autoUseTakeout(ownDelayMs); if (n) actions.push(`使用外卖${n}`); } catch (error) { noteError('使用外卖', error); }
                }
                if (enabled('restaurant_event_claim')) {
                    try { const n = await claimEvents(); if (n) actions.push(`活动领奖${n}`); } catch (error) { noteError('活动领奖', error); }
                }
                if (enabled('restaurant_auto_tasks')) {
                    try { const n = await tasks.claimAll(); if (n) actions.push(`任务领奖${n}`); } catch (error) { noteError('任务领奖', error); }
                }
                if (enabled('restaurant_auto_daily_gift')) {
                    try { const n = await mall.claimDailyGift(); if (n) actions.push(`每日礼包${n}`); } catch (error) { noteError('每日礼包', error); }
                }
                if (enabled('restaurant_auto_share')) {
                    try { const n = await mall.claimRestaurantShareGift(); if (n) actions.push(`分享礼包${n}`); } catch (error) { noteError('分享礼包', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_build')) {
                    try { const n = await autoBuild(restaurant, ownDelayMs); if (n) actions.push(`装修推进${n}`); } catch (error) { noteError('自动装修', error); }
                }
                if (!quietNonSpending && enabled('restaurant_auto_skin')) {
                    try { const n = await autoSkin(ownDelayMs); if (n) actions.push(`装备皮肤${n}`); } catch (error) { noteError('自动皮肤', error); }
                }
            }

            if (friendDue && busyUntil <= Date.now()) {
                let friendResumeAt = 0;
                if (Date.now() >= sliceDeadline) {
                    // 自家经营已消耗较多时间，将好友巡查顺延至下一短切片，先释放锁给农牧场与前台
                    friendResumeAt = Date.now() + 5000;
                } else {
                    if (enabled('restaurant_auto_study')) {
                        try {
                            const res = await autoStudy(studyDelayMs, sliceDeadline, enabled('restaurant_fast_study'));
                            if (res.label) actions.push(`偷师${res.label}`);
                            if (res.resumeAt) friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, res.resumeAt) : res.resumeAt;
                        } catch (error) { noteError('偷师', error); }
                    }
                    if (busyUntil <= Date.now() && !quietNonSpending && enabled('restaurant_auto_send_flower')) {
                        if (Date.now() >= sliceDeadline) {
                            const nextAt = Math.max(Date.now() + 5000, lastStudyActionAt + studyDelayMs);
                            friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, nextAt) : nextAt;
                        } else {
                            try {
                                const res = await autoSendFlower(auto, studyDelayMs, sliceDeadline);
                                if (res.count) actions.push(`送花${res.count}`);
                                if (res.resumeAt) friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, res.resumeAt) : res.resumeAt;
                            } catch (error) { noteError('自动送花', error); }
                        }
                    }
                    if (busyUntil <= Date.now() && enabled('restaurant_auto_friend_interact')) {
                        if (Date.now() >= sliceDeadline) {
                            const nextAt = Math.max(Date.now() + 5000, lastStudyActionAt + studyDelayMs);
                            friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, nextAt) : nextAt;
                        } else {
                            try {
                                const res = await autoFriendInteract(studyDelayMs, sliceDeadline);
                                if (res.label) actions.push(`好友互动(${res.label})`);
                                if (res.resumeAt) friendResumeAt = friendResumeAt ? Math.min(friendResumeAt, res.resumeAt) : res.resumeAt;
                            } catch (error) { noteError('好友餐厅互动', error); }
                        }
                    }
                }
                if (friendResumeAt > 0) {
                    nextFriendCheckAt = Math.min(nextFriendCheckAt, friendResumeAt);
                }
            }

            if (actions.length) {
                if (typeof service.invalidateRestaurantCache === 'function') service.invalidateRestaurantCache();
                log('餐厅', `自动处理：${actions.join('，')}`, { module: 'restaurant', event: 'restaurant_auto', result: 'ok' });
            }
        });
    } catch (error: any) {
        if (error?.code === 'RESTAURANT_LOCKED') {
            const backoff = Date.now() + 30 * 60_000;
            if (ownDue) nextOwnCheckAt = backoff;
            if (friendDue) nextFriendCheckAt = backoff;
            return;
        }
        noteError('自动巡查', error);
    }
}

module.exports = {
    getRoutineState,
    resetSchedule,
    getPatrolStatus,
    nextRunAt,
    run,
    isNonMutualFriendError,
    claimEvents,
    claimEventsManual,
    getCheckIntervalMs,
    compareStudyCandidate,
    computeFriendInteractCooldownMs,
    computeStudyEmptyCooldownMs,
    hasUnmasteredDishForCuisineLevel,
    prioritizeOpenJobs,
    countRestaurantStoves,
    computeHireRoleTargets,
    planStaffRoleRebalance,
    collectActiveBuffsByType,
    scoreCandidateForJob,
    SWITCH_KEYS,
};
