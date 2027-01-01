import type { RanchAutomationConfig, RanchFeedStage } from '../../config/ranch-automation';
import type { RanchFriend } from './friend-roster';
import type { FriendPatrolProgress } from './friends';
import { getRanchFriendList, refreshRanchFriendStatus } from './friend-roster';
import { postToMaster } from '../friend/gid-manager';
import { openStockingRotation, selectRotatingAnimal } from './stocking-rotation';
import { getShinePanel } from './shine';
import { getLab, ranchLevel, usableLabCount, isLabBookTargetComplete, selectLabAutoAnimal, selectShineStockCub } from './lab';
import { SHINE_GIFT_ITEM_ID, SHINE_REQUIRED_LEVEL } from '../../config/ranch-shine';
export {};

const { RANCH_SWITCH_KEYS, RANCH_MARKET_ALL_KEYS, RANCH_MARKET_SWITCH_BY_CURRENCY, RANCH_MARKET_DISCOUNT_PINECONE_KEY, RANCH_NEAR_HARVEST_MS, isRanchMarketEnabled, ranchPatrolBounds, ranchQuietMinutesRemaining } = require('../../config/ranch-automation');
const { getAutomation, getRanchFriendBlacklist } = require('../../models/store');
const { inScene, isUnlocked } = require('./transport');
const { loadRaw, isPendingShed, shedAwaitingActivation, snapshot, inventory, catalog, market, readMarketRotation, balance } = require('./state');
const { cubMap, quantity, canMap } = require('./model');
const { prepareAction, operate } = require('./actions');
const { getServerTimeSec, getSystemClockMinutes, log, randomDelay } = require('../../utils/utils');
const { getShopGoodsById } = require('../../config/gameConfig');
const reservations = require('./operation-state');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const daily = require('./daily');
const interactions = require('./friends');

let nextOwnCheckAt = 0;
let nextFriendCheckAt = 0;
let resumeAt = 0;
let cycleOwn = false;
let cycleFriends = false;
let lastStockingAt = 0;
let lastStealAt = 0;
let lastCycleEndAt = 0;
let retryAt = 0;
let nextFriendIndex = 0;
let friendVisits = 0;
let pendingFriend: { gid: string; progress: FriendPatrolProgress } | null = null;
let patrolFriends: RanchFriend[] | null = null;
let patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
const DAY_SECONDS = 86_400;
const SHANGHAI_OFFSET_SECONDS = 8 * 3600;
let friendOrderDay = 0;

/** 换日时重置好友拜访顺序与昨日断点，新一天重新从牧场等级最高的好友开始抚摸。 */
function syncFriendOrderDay(): void {
    const day = Math.floor((getServerTimeSec() + SHANGHAI_OFFSET_SECONDS) / DAY_SECONDS);
    if (day === friendOrderDay) return;
    friendOrderDay = day;
    nextFriendIndex = 0;
    friendVisits = 0;
    pendingFriend = null;
    patrolFriends = null;
    patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
}
const friendRetryAt = new Map<number, number>();
let cycleStartedAt = 0;
let cycleChanged = false;
let ownRecheckUsed = false;
const completedPhases = new Set<string>();
const completedSteps = new Set<string>();
const pendingBookKinds = new Set<'normal' | 'giant'>();
/** 罐头桶满记忆：bucketId(7003 普通 / 7004 有机) -> 记满时桶内剩余秒数。
 *  桶被喂养消耗、剩余秒数下降后自动解除；未下降前跳过该桶的所有罐头，避免每轮空打 1003002。 */
const canBucketFullAt = new Map<number, bigint>();
function canBucketId(itemId: number, feedType?: string): number {
    const type = feedType || canMap?.get?.(Number(itemId))?.feed_type;
    return type === '有机罐头' ? 7004 : 7003;
}
let shedCheckPending = true;
let shedNotifyRevision = 0;
const PATROL_SLICE_MS = 5000;
const SCENE_REENTRY_MS = 20_000;
const FRIEND_STATUS_FRESH_MS = 10_000;
const FRIEND_ENTRY_RETRY_MS = 30 * 60_000;
const MARKET_EXCHANGES: Array<{
    key: string;
    currencyId: 7002 | 1008 | 1007;
    rewardPriority: number[];
    minBalance: bigint;
    discountedOnly: boolean;
}> = [
    ...[
        { currencyId: 7002 as const, rewardPriority: [80012, 80011], minBalance: 3n },
        { currencyId: 1008 as const, rewardPriority: [80013, 80012, 80011], minBalance: 1n },
        { currencyId: 1007 as const, rewardPriority: [80013, 80012, 80011], minBalance: 1n },
    ].map(exchange => ({ ...exchange, key: RANCH_MARKET_SWITCH_BY_CURRENCY[exchange.currencyId], discountedOnly: false })),
    {
        key: RANCH_MARKET_DISCOUNT_PINECONE_KEY,
        currencyId: 1008 as const,
        rewardPriority: [80013, 80012, 80011],
        minBalance: 1n,
        discountedOnly: true,
    },
];
type MarketRotation = { periodDay: string; roundIndex: number; startsAt: number; endsAt: number; present: boolean };
let marketCheckPending = true;
let marketRunId = 0;
let lastMarketRotation: MarketRotation | null = null;
const lastMarketBalances = new Map<number, bigint>();
let labAutoPausedUntilMs = 0;
let labAutoPauseSig = '';

function currentLabConfigSignature(auto: any): string {
    const animals = Array.isArray(auto?.ranch_lab_animals) ? [...auto.ranch_lab_animals].sort((a, b) => a - b).join(',') : '';
    return [
        auto?.ranch_lab_plan || 'illustrated',
        animals,
        Number(auto?.ranch_lab_animal || 0),
        auto?.ranch_lab_allow_coupon === true ? '1' : '0',
        Number(auto?.ranch_lab_coupon_limit ?? 3),
    ].join('|');
}

function resetCycle(keepFriendProgress = false): void {
    completedPhases.clear();
    completedSteps.clear();
    if (!keepFriendProgress) {
        friendVisits = 0;
        pendingFriend = null;
        patrolFriends = null;
        patrolStatusRefresh = { attempted: new Set<number>(), lastAt: 0, rejected: false };
    }
    cycleStartedAt = 0;
    resumeAt = 0;
    cycleOwn = false;
    cycleFriends = false;
    cycleChanged = false;
    ownRecheckUsed = false;
}
const FRIEND_CONTROLS: Record<string, string> = {
    steal: 'ranch_friend_steal', produceFriend: 'ranch_friend_produce', cleanFriend: 'ranch_friend_clean',
    stroke: 'ranch_stroke', putMosquito: 'ranch_friend_mosquito',
};
const enabled = (key: string) => getAutomation()[key] === true;
const feedLogState = new Map<string, string>();
function logCanFeed(canLabel: string, message: string, result: 'skipped' | 'ok'): void {
    if (result === 'skipped' && feedLogState.get(canLabel) === message) return;
    if (result === 'ok') feedLogState.delete(canLabel);
    else feedLogState.set(canLabel, message);
    log('牧场', `${canLabel}：${message}`, {
        module: 'ranch', event: 'ranch_feed', result, accountId: process.env.FARM_ACCOUNT_ID,
    });
}
const canInteract = (action: string) => getAutomation().ranch_friend_enabled !== false
    && enabled(FRIEND_CONTROLS[action]) && !interactions.getInteractionQuotaResetAt(action);

function wakeRanchCheck(key: string): void {
    if (enabled(key) && !cycleStartedAt && Date.now() >= retryAt) {
        nextOwnCheckAt = Math.min(nextOwnCheckAt, lastCycleEndAt + SCENE_REENTRY_MS);
    }
}

function noteRanchFacilities(facilities: any[]): boolean {
    if (!facilities.some(isPendingShed)) return false;
    shedNotifyRevision++;
    if (shedCheckPending) return false;
    shedCheckPending = true;
    wakeRanchCheck('ranch_activate_shed');
    return true;
}

function noteBookReward(kind: 'normal' | 'giant', available: boolean): boolean {
    if (pendingBookKinds.has(kind) === available) return false;
    if (available) {
        pendingBookKinds.add(kind);
        wakeRanchCheck('ranch_illustrated');
    } else pendingBookKinds.delete(kind);
    return true;
}

function marketRotation(raw: any): MarketRotation {
    return { periodDay: quantity(raw.period_day), roundIndex: raw.round_index, startsAt: Number(raw.shop_start_time),
        endsAt: Number(raw.shop_end_time), present: raw.present };
}

function sameMarketRound(a: Pick<MarketRotation, 'periodDay' | 'roundIndex'>, b: MarketRotation): boolean {
    return a.periodDay === b.periodDay && a.roundIndex === b.roundIndex;
}

function marketIsOpen(rotation: MarketRotation | null): rotation is MarketRotation {
    const now = getServerTimeSec();
    return !!rotation?.present && rotation.startsAt <= now && now < rotation.endsAt;
}

function requestMarketCheck(): void {
    marketCheckPending = true;
    marketRunId++;
    completedPhases.delete('market-organic');
    if (!cycleStartedAt && Date.now() >= retryAt)
        nextOwnCheckAt = Math.min(nextOwnCheckAt, lastCycleEndAt + SCENE_REENTRY_MS);
}

function noteMarketVisit(raw: any): boolean {
    const rotation = marketRotation(raw);
    const previous = lastMarketRotation;
    if (previous && sameMarketRound(previous, rotation) && previous.present === rotation.present
        && previous.startsAt === rotation.startsAt && previous.endsAt === rotation.endsAt) return false;
    lastMarketRotation = rotation;
    if (!marketIsOpen(rotation)) {
        marketRunId++;
        return false;
    }
    requestMarketCheck();
    return true;
}
const due = (state: any) => !state.doneToday && Date.now() >= (state.nextCheckAt || 0);

const FRIEND_SWITCH_KEYS = new Set(['ranch_friend_enabled', ...Object.values(FRIEND_CONTROLS)]);
const OCCASIONAL_OWN_SWITCHES = new Set([
    'ranch_task', 'ranch_illustrated', 'ranch_share', 'ranch_daily_benefit', 'ranch_activate_shed',
    'ranch_grass_buy', 'ranch_market_organic', ...RANCH_MARKET_ALL_KEYS,
]);

function quietUntil(auto: RanchAutomationConfig, now: number): number {
    if (!auto.ranch_quiet_enabled) return 0;
    const serverSeconds = getServerTimeSec();
    const remaining = ranchQuietMinutesRemaining(auto, getSystemClockMinutes(serverSeconds * 1000));
    return remaining > 0 ? now + remaining * 60_000 - serverSeconds % 60 * 1000 : 0;
}

function ownAllowed(auto: RanchAutomationConfig): boolean {
    const now = Date.now();
    return auto.ranch_quiet_continue_own || quietUntil(auto, now) <= now;
}

/** 静默时段继续自家牧场时，仅执行背包/桶内纯库存操作，暂缓商城采购、集市兑换、设施升级与培育消费。 */
function isOwnQuietInventoryOnly(auto: RanchAutomationConfig, now = Date.now()): boolean {
    return auto.ranch_quiet_continue_own === true && quietUntil(auto, now) > now;
}

function nextPatrolTime(auto: RanchAutomationConfig, friends: boolean, now: number, dueAt = Infinity): number {
    const [min, max] = ranchPatrolBounds(auto, friends);
    const interval = min + Math.floor(Math.random() * (max - min + 1));
    return Math.max(now + min * 1000, Math.min(now + interval * 1000, dueAt));
}

function getPatrolPlan(auto: RanchAutomationConfig, now: number) {
    const quietEnd = quietUntil(auto, now);
    const strokeReset = auto.ranch_stroke ? interactions.getInteractionQuotaResetAt('stroke') : 0;
    const mosquitoReset = auto.ranch_friend_mosquito ? interactions.getInteractionQuotaResetAt('putMosquito') : 0;
    const friendWork = Object.keys(FRIEND_CONTROLS).some(canInteract);
    const friendAvailableAt = auto.ranch_friend_enabled === false ? Infinity
        : friendWork ? 0 : Math.min(strokeReset || Infinity, mosquitoReset || Infinity);
    const regularOwnWork = RANCH_SWITCH_KEYS.some((key: string) => !FRIEND_SWITCH_KEYS.has(key)
        && !OCCASIONAL_OWN_SWITCHES.has(key) && auto[key as keyof RanchAutomationConfig] === true);
    const ownWork = regularOwnWork || auto.ranch_activate_shed && shedCheckPending
        || auto.ranch_illustrated && pendingBookKinds.size > 0
        || isRanchMarketEnabled(auto) && marketCheckPending;
    const dailyChecks = [];
    if (auto.ranch_task) dailyChecks.push(daily.getTaskRoutineState());
    if (auto.ranch_share) dailyChecks.push(daily.getShareRoutineState());
    if (auto.ranch_daily_benefit) dailyChecks.push(daily.getBenefitRoutineState());
    const dailyAt = Math.min(...dailyChecks.map(state => state.doneToday ? daily.getNextDailyResetAt(now) : state.nextCheckAt || 0));
    const ownAt = Math.min(ownWork ? nextOwnCheckAt : Infinity, dailyAt);
    return {
        ownAt: Math.max(ownAt, auto.ranch_quiet_continue_own ? 0 : quietEnd),
        friendAt: Math.max(nextFriendCheckAt, quietEnd, friendAvailableAt),
    };
}

function canResumeCycle(auto: RanchAutomationConfig, now: number): boolean {
    return !!cycleStartedAt && (!cycleFriends || quietUntil(auto, now) <= now) && (!cycleOwn || ownAllowed(auto));
}

function getRoutineState(): { doneToday: boolean; nextCheckAt: number } {
    if (!isUnlocked()) return { doneToday: true, nextCheckAt: Infinity };
    const now = Date.now();
    const auto = getAutomation();
    const { ownAt, friendAt } = getPatrolPlan(auto, now);
    const deadline = canResumeCycle(auto, now) ? resumeAt : Math.min(ownAt, friendAt);
    const nextCheckAt = Math.max(deadline, retryAt, lastCycleEndAt + SCENE_REENTRY_MS);
    return { doneToday: !Number.isFinite(nextCheckAt), nextCheckAt };
}

function getPatrolStatus(deferredUntil = 0) {
    if (!isUnlocked()) return null;
    const now = Date.now();
    const auto: RanchAutomationConfig = getAutomation();
    const plan = getPatrolPlan(auto, now);
    const quiet = quietUntil(auto, now) > now;
    const resumed = canResumeCycle(auto, now);
    const earliest = Math.max(deferredUntil, retryAt, lastCycleEndAt + SCENE_REENTRY_MS);
    const deadline = (planned: number, resuming: boolean) => {
        const at = Math.max(resuming ? resumeAt : planned, earliest);
        return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1000)) : null;
    };
    return {
        ownRemainSec: deadline(plan.ownAt, resumed && cycleOwn),
        friendRemainSec: deadline(plan.friendAt, resumed && cycleFriends),
        ownQuiet: quiet && !auto.ranch_quiet_continue_own,
        friendQuiet: quiet,
    };
}

function selectAnimal(goods: any[], settings: RanchAutomationConfig, kind: number, lastRotated?: number): any {
    const strategy = settings.ranch_strategy === 'bag_priority' ? settings.ranch_bag_fallback : settings.ranch_strategy;
    const preferred = kind === 1 ? settings.ranch_coop_animal : settings.ranch_shed_animal;
    const candidates = goods.filter(good => good.available && good.animal?.enable_flag
        && good.animal.husbandry_type === (kind === 1 ? '窝' : '棚') && good.price.id === 1007 && BigInt(good.price.count) > 0n);
    if (strategy === 'preferred') return candidates.find(good => good.animal.id === preferred);
    if (strategy === 'rotation') {
        const order = kind === 1 ? settings.ranch_coop_rotation : settings.ranch_shed_rotation;
        return selectRotatingAnimal(order, lastRotated, candidates, good => good.animal.id);
    }
    const level = (good: any) => Number(getShopGoodsById(Number(good.id))?.conds?.match(/:(\d+)$/)?.[1] || good.requiredLevel || 0);
    return candidates.sort((a, b) => level(b) - level(a) || b.animal.id - a.animal.id)[0];
}

async function run(options: { accountKey?: string; farmDeadline?: () => number; canContinue?: () => boolean } = {}): Promise<void> {
    const state = getRoutineState();
    const now = Date.now();
    if (state.doneToday || now < state.nextCheckAt) return;
    const auto: RanchAutomationConfig = getAutomation();
    if (!canResumeCycle(auto, now)) {
        if (cycleStartedAt) resetCycle();
        const { ownAt, friendAt } = getPatrolPlan(auto, now);
        cycleOwn = ownAt <= now;
        cycleFriends = friendAt <= now;
        cycleStartedAt = now;
    }
    const shedNotifyAtStart = shedNotifyRevision;
    try {
        if (options.canContinue?.() === false || Date.now() >= (options.farmDeadline?.() ?? Infinity)) {
            resumeAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        await inScene(async (cells: any) => {
            const startedAt = Date.now();
            let steps = 0;
            const markStep = (action?: string) => {
                steps++;
                if (action !== 'harvest' && action !== 'produce') ownRecheckUsed = false;
            };
            const shouldYield = (friendActed = false) => options.canContinue?.() === false
                || Date.now() >= (options.farmDeadline?.() ?? Infinity)
                || (steps > 0 || friendActed) && Date.now() >= startedAt + PATROL_SLICE_MS;
            const checkpoint = (checkDeadline = false) => {
                if (shouldYield(checkDeadline)) {
                    throw Object.assign(new Error('牧场巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                }
            };
            async function phase(name: string, work: () => Promise<any>): Promise<void> {
                if (completedPhases.has(name)) return;
                await work();
                completedPhases.add(name);
            }
            let stockingReadyAt = Infinity;
            let stealReadyAt = Infinity;
            let nextActionAt = Infinity;
            if (cycleOwn) {
                await phase('benefit', async () => {
                    const canSubmit = () => ownAllowed(getAutomation()) && enabled('ranch_daily_benefit')
                        && options.canContinue?.() !== false;
                    if (canSubmit() && due(daily.getBenefitRoutineState())) {
                        checkpoint();
                        await daily.claimBenefit(canSubmit);
                        markStep();
                    }
                });
                checkpoint();
                let raw = await loadRaw(cells);
                const available = (id: number) => {
                    const funds = balance(raw.bag, id);
                    return BigInt(funds.total) - BigInt(funds.locked) - BigInt(reservations.forCurrentAccount().reserved(`item:${id}`));
                };
                const updateDeadline = (reopenOwn = false) => {
                    const state = snapshot(raw);
                    const normalStage = auto.ranch_feed_normal && available(7003) > 0n && auto.ranch_feed_normal_stage;
                    const organicStage = auto.ranch_feed_organic && available(7004) > 0n && auto.ranch_feed_organic_stage;
                    const timedFeed = normalStage && normalStage !== 'any' || organicStage && organicStage !== 'any';
                    const upcoming = state.facilities.flatMap((f: any) => [
                        ...(auto.ranch_harvest || auto.ranch_produce || timedFeed ? (f.ranch?.animals || []).flatMap((a: any) =>
                            [a.nextAtMs, auto.ranch_harvest ? a.deliveringUntilMs : 0]) : []),
                        auto.ranch_upgrade && f.upgradeState ? (f.upgradeEndTime < 100_000_000_000 ? f.upgradeEndTime * 1000 : f.upgradeEndTime) : 0,
                    ]);
                    if (normalStage === 'near_harvest' || organicStage === 'near_harvest') {
                        for (const facility of raw.cells.facilities) {
                            for (const animal of facility.ranch?.animals || []) {
                                if (animal.stage !== 4 || !animal.can_feed || (organicStage !== 'near_harvest' && animal.limited_can_used)) continue;
                                const harvestAt = Number(animal.mature_ready_at_ms);
                                if (harvestAt > state.serverTime) upcoming.push(Math.max(state.serverTime + 1000, harvestAt - RANCH_NEAR_HARVEST_MS));
                            }
                        }
                    }
                    const future = upcoming.filter((at: number) => at > state.serverTime);
                    nextActionAt = future.length ? Date.now() + Math.min(...future) - state.serverTime : Infinity;
                    for (const [action, flag] of [['harvest', 'can_harvest'], ['produce', 'can_deliver']]) {
                        const ready = raw.cells.facilities.some((f: any) => f.ranch?.animals.some((a: any) => a[flag])
                            || action === 'harvest' && f.ranch?.shelves.some((s: any) => s.can_collect));
                        if (ready && enabled(action === 'harvest' ? 'ranch_harvest' : 'ranch_produce')) {
                            if (reopenOwn && completedPhases.delete(action)) {
                                completedSteps.delete(`${action}:{"all":true}`);
                                ownRecheckUsed = true;
                            }
                            nextActionAt = Math.min(nextActionAt, Date.now());
                        }
                    }
                };
                // 已完成的产出可以提前复查，随后先给本轮的其他待办一次执行机会。
                updateDeadline(!ownRecheckUsed);
                const affordable = (good: any, wanted: number) => {
                    const money = available(good.price.id);
                    const count = money > 0n ? money / BigInt(good.price.count) : 0n;
                    return Number(count < BigInt(wanted) ? count : BigInt(wanted));
                };
                async function act(key: string, action: string, input: any = {}, currency?: number, progress?: string, expectedRewardId?: number, onConfirmed?: () => void): Promise<boolean> {
                    const feedStageKey = action === 'feed'
                        ? input.bucketType === 2 ? 'ranch_feed_normal_stage' : 'ranch_feed_organic_stage'
                        : undefined;
                    const feedStage: RanchFeedStage | undefined = feedStageKey ? getAutomation()[feedStageKey] : undefined;
                    const canLabel = key === 'ranch_feed_organic' ? '有机罐头'
                        : key === 'ranch_feed_normal' ? (feedStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头') : '';
                    const isEnabled = () => ownAllowed(getAutomation()) && enabled(key) && (key !== 'ranch_grass_buy' || enabled('ranch_grass'))
                        && (!feedStageKey || getAutomation()[feedStageKey] === feedStage);
                    if (!isEnabled()) return false;
                    const stocking = (key === 'ranch_buy' || key === 'ranch_shine_stock') && (action === 'place' || action === 'buy');
                    if (stocking && Date.now() < lastStockingAt + auto.ranch_stocking_delay_seconds * 1000) {
                        stockingReadyAt = lastStockingAt + auto.ranch_stocking_delay_seconds * 1000;
                        return false;
                    }
                    const step = `${action}:${JSON.stringify(input)}${progress === undefined ? '' : `:${progress}`}`;
                    if (completedSteps.has(step)) return false;
                    checkpoint(action === 'exchange');
                    let label = action;
                    try {
                        if (action === 'feed') {
                            const policy = getAutomation();
                            const kind = input.bucketType === 2 ? 'normal' : 'organic';
                            const currency = input.bucketType === 2 ? 7003 : 7004;
                            const stock = available(currency) - BigInt(policy[`ranch_can_keep_${kind}_minutes`] || 0) * 60n;
                            const budget = policy.ranch_can_limits_enabled
                                ? BigInt(policy[`ranch_can_daily_${kind}_minutes`] || 0) * 60n
                                    - require('../automatic-spending').currentAutomaticSpending().usage('ranch-cans', String(currency)) : stock;
                            const usable = stock < budget ? stock : budget;
                            if (policy.ranch_can_limits_enabled || policy[`ranch_can_keep_${kind}_minutes`] > 0)
                                input = { ...input, maxUseSeconds: (usable > 0n ? usable : 0n).toString() };
                        }
                        const quote = await prepareAction(action, input, feedStage);
                        label = quote.label;
                        if (quote.skipped || currency && quote.costItems.some((cost: any) => cost.id !== currency)
                            || expectedRewardId !== undefined && (quote.rewards.length !== 1 || Number(quote.rewards[0].id) !== expectedRewardId)) {
                            if (canLabel) logCanFeed(canLabel, quote.message || '本轮未找到喂养目标', 'skipped');
                            completedSteps.add(step);
                            markStep(action);
                            return false;
                        }
                        if (!isEnabled()) return false;
                        checkpoint(action === 'exchange');
                        if (stocking) lastStockingAt = Date.now();
                        const parent = getAmbientSendContext();
                        const perform = () => runWithSendContext({
                            check: (service: string, method: string) => parent?.check(service, method) || (isEnabled() ? null
                                : Object.assign(new Error('牧场操作设置已变化'), { code: 'RANCH_AUTOMATION_DISABLED' })),
                            onSent: (service: string, method: string) => parent?.onSent(service, method),
                        }, () => operate(action, { ...input, expected: quote.expected }, feedStage));
                        const spending = action === 'exchange' || action === 'feed'
                            ? require('../automatic-spending').currentAutomaticSpending() : null;
                        let result: any;
                        if (spending && quote.costItems.length) {
                            const settings = getAutomation();
                            const costs = Object.fromEntries(quote.costItems.map((item: any) => [String(item.id), String(item.count)]));
                            const names: Record<string, string> = { 7002: 'poop', 1007: 'ticket', 1008: 'pinecone', 7003: 'normal', 7004: 'organic' };
                            const balances = Object.fromEntries(Object.keys(costs).map(id => [id, available(Number(id)).toString()]));
                            const reserve = (id: string) => action === 'feed'
                                ? Number(settings[`ranch_can_keep_${names[id]}_minutes`] || 0) * 60 : Number(settings[`ranch_market_keep_${names[id]}`] || 0);
                            const limit = (id: string) => action === 'feed'
                                ? Number(settings[`ranch_can_daily_${names[id]}_minutes`] || 0) * 60 : Number(settings[`ranch_market_daily_${names[id]}`] || 0);
                            const limited = action === 'feed' ? settings.ranch_can_limits_enabled : settings.ranch_market_budget_enabled;
                            const rotationKey = `${input.marketRotation?.periodDay}:${input.marketRotation?.roundIndex}:${input.goodsId}`;
                            result = await spending.spend({ scope: action === 'feed' ? 'ranch-cans' : 'ranch-market',
                                target: action === 'feed' ? `bucket:${input.bucketType}` : rotationKey,
                                once: action === 'exchange' && settings.ranch_market_all_goods === true,
                                costs, balances, reserves: Object.fromEntries(Object.keys(costs).map(id => [id, reserve(id)])),
                                limits: limited ? Object.fromEntries(Object.keys(costs).map(id => [id, limit(id)])) : undefined,
                            }, perform, (receipt: any) => Array.isArray(receipt.costs)
                                ? Object.fromEntries(receipt.costs.map((cost: any) => [String(cost.id), String(cost.count)])) : null);
                        }
                        else result = await perform();
                        completedSteps.add(step);
                        markStep(action);
                        if (result.status === 'skipped') {
                            if (canLabel) logCanFeed(canLabel, result.notice || '动物状态已变化，本轮未喂养', 'skipped');
                            return false;
                        }
                        cycleChanged = true;
                        onConfirmed?.();
                        if (canLabel) {
                            logCanFeed(canLabel, `喂养完成，目标 ${quote.count} 只，消耗 ${result.costs[0].count} 秒，桶内剩余 ${result.bucketRemainingSeconds} 秒`, 'ok');
                        } else {
                            log('牧场', `${quote.label}${result.notice ? `：${result.notice}` : '完成'}`, { module: 'ranch', event: `ranch_${action}`, result: 'ok' });
                        }
                        raw = await loadRaw();
                        updateDeadline();
                        return true;
                    } catch (error: any) {
                        // 状态或余额变化交给下一次巡查重新报价；已发出但结果未知的写入由持久账本保护。
                        const canBucketFull = action === 'useCan' && error.code === 1003002
                            && /罐头容器已(?:达到上限|满)/.test(error.errorMessage ?? error.message);
                        if (canBucketFull || ['AUTO_SPENDING_BLOCKED', 'INSUFFICIENT_BALANCE', 'RESERVE_PROTECTED', 'PENDING_CONFIRMATION', 'RANCH_OFFER_CHANGED', 'RANCH_EXCHANGE_UNAVAILABLE', 'GOODS_UNAVAILABLE', 'RANCH_STATE_CHANGED'].includes(error.code)) {
                            if (canBucketFull) {
                                const itemId = Number(input.itemId);
                                if (input.feedType || canMap?.has?.(itemId)) {
                                    const bucketId = canBucketId(itemId, input.feedType);
                                    canBucketFullAt.set(bucketId, available(bucketId));
                                }
                            }
                            if (action === 'claimIllustrated' && error.code === 'RANCH_OFFER_CHANGED') pendingBookKinds.add(input.kind);
                            completedSteps.add(step);
                            markStep(action);
                            if (canLabel) logCanFeed(canLabel, `暂未执行：${error.message}`, 'skipped');
                            else log('牧场', `${label} 暂未执行：${error.message}`, { module: 'ranch', event: `ranch_${action}`, result: 'skipped' });
                            return false;
                        }
                        throw error;
                    }
                }

                await phase('harvest', async () => {
                    if (await act('ranch_harvest', 'harvest', { all: true })) completedPhases.delete('buy');
                });
                await phase('produce', () => act('ranch_produce', 'produce', { all: true }));
                await phase('clean', () => act('ranch_clean', 'clean'));
                await phase('sell', () => act('ranch_sell', 'sell', { all: true }));

                if (isRanchMarketEnabled(auto) && marketCheckPending) completedPhases.delete('market-organic');
                await phase('market-organic', async () => {
                    if (!isRanchMarketEnabled(getAutomation()) || isOwnQuietInventoryOnly(getAutomation())) return;
                    const stockReady = MARKET_EXCHANGES.some(({ key, currencyId, minBalance }) => {
                        const stock = available(currencyId);
                        return enabled(key) && stock >= minBalance && stock > (lastMarketBalances.get(currencyId) ?? 0n);
                    });
                    if (!marketCheckPending && !stockReady && marketIsOpen(lastMarketRotation)) return;
                    checkpoint(true);
                    const runId = marketRunId;
                    const rawRotation = await readMarketRotation();
                    let rotation = rawRotation ? marketRotation(rawRotation) : null;
                    let current = null;
                    if (marketIsOpen(rotation)) {
                        checkpoint(true);
                        current = await market(raw);
                    }
                    if (current && marketIsOpen(rotation) && current.opened && current.present && sameMarketRound(current, rotation)) {
                        for (const { key, currencyId, rewardPriority, discountedOnly } of MARKET_EXCHANGES) {
                            if (!enabled(key)) continue;
                            if (discountedOnly && enabled(RANCH_MARKET_SWITCH_BY_CURRENCY[currencyId])) continue;
                            const goods = current.goods.filter((entry: any) => entry.available && Number(entry.price.id) === currencyId
                                && BigInt(entry.price.count) > 0n
                                && (discountedOnly
                                    ? entry.discounted === true && rewardPriority.includes(Number(entry.reward.id))
                                    : (getAutomation().ranch_market_all_goods || rewardPriority.includes(Number(entry.reward.id)))));
                            const priorityRank = (rewardId: number) => {
                                const idx = rewardPriority.indexOf(rewardId);
                                return idx >= 0 ? idx : rewardPriority.length;
                            };
                            goods.sort((a: any, b: any) => priorityRank(Number(a.reward.id)) - priorityRank(Number(b.reward.id)));
                            for (const good of goods) {
                                while (enabled(key) && good.remaining !== 0 && marketIsOpen(rotation)) {
                                    const stock = available(currencyId);
                                    const policy = getAutomation();
                                    const currencyName = ({ 7002: 'poop', 1007: 'ticket', 1008: 'pinecone' } as any)[currencyId];
                                    const usable = stock - BigInt(policy[`ranch_market_keep_${currencyName}`] || 0);
                                    const budget = require('../automatic-spending').currentAutomaticSpending();
                                    const remaining = policy.ranch_market_budget_enabled
                                        ? BigInt(policy[`ranch_market_daily_${currencyName}`] || 0) - budget.usage('ranch-market', String(currencyId)) : usable;
                                    const safe = usable < remaining ? usable : remaining;
                                    const affordableBudget = safe > 0n ? Number(safe / BigInt(good.price.count)) : 0;
                                    const count = Math.min(affordableBudget, affordable(good, Math.min(good.remaining ?? 2147483647,
                                        policy.ranch_market_all_goods ? policy.ranch_market_per_goods : 2147483647)));
                                    if (count < 1) break;
                                    const exchanged = await act(key, 'exchange', { goodsId: good.id, count, marketRotation: rotation },
                                        currencyId, `${runId}:${good.id}:${stock}`, Number(good.reward.id));
                                    if (!exchanged) break;
                                    if (good.remaining !== null) good.remaining = Math.max(0, good.remaining - count);
                                    if (getAutomation().ranch_market_all_goods) break;
                                }
                            }
                        }
                    } else if (current) rotation = null;
                    for (const { currencyId } of MARKET_EXCHANGES) lastMarketBalances.set(currencyId, available(currencyId));
                    // 旧一轮结束时保留执行期间收到的到访或到账待办。
                    if (runId === marketRunId) {
                        lastMarketRotation = rotation;
                        marketCheckPending = false;
                    }
                });

                if (enabled('ranch_activate_shed')) {
                    const shed = shedAwaitingActivation(raw);
                    if (shed) {
                        shedCheckPending = true;
                        if (await act('ranch_activate_shed', 'activateShed', { facilityId: quantity(shed.instance_id) })) shedCheckPending = false;
                    } else if (shedNotifyAtStart === shedNotifyRevision) shedCheckPending = false;
                }

                await phase('upgrade', async () => {
                    if (enabled('ranch_upgrade') && !isOwnQuietInventoryOnly(getAutomation())) {
                        for (const facility of snapshot(raw).facilities) {
                            const end = facility.upgradeEndTime < 100_000_000_000 ? facility.upgradeEndTime * 1000 : facility.upgradeEndTime;
                            if (facility.active && facility.upgradeState && (facility.upgradeState === 2 || end <= getServerTimeSec() * 1000)) {
                                await act('ranch_upgrade', 'completeUpgrade', { facilityId: facility.id });
                            } else if (facility.next?.available) {
                                await act('ranch_upgrade', 'upgrade', { facilityId: facility.id }, 1007);
                            }
                        }
                    }
                });

                // 成熟动物腾栏后，在补栏前核对一次。让路时保留尚未核对的图鉴。
                for (const kind of ['normal', 'giant'] as const) {
                    if (!enabled('ranch_illustrated') || !pendingBookKinds.delete(kind)) continue;
                    completedSteps.delete(`claimIllustrated:${JSON.stringify({ kind })}`);
                    try {
                        await act('ranch_illustrated', 'claimIllustrated', { kind });
                    } catch (cause: any) {
                        if (cause.outcomeUnknown || cause.code === 'RANCH_RESULT_UNKNOWN') pendingBookKinds.delete(kind);
                        else pendingBookKinds.add(kind);
                        throw cause;
                    }
                }

                await phase('shine-stock', async () => {
                    if (!ownAllowed(getAutomation()) || !enabled('ranch_shine_stock')) return;
                    const stock = inventory(raw).filter((item: any) => item.shineCub && !item.locked && available(item.id) > 0n);
                    const facilities = raw.cells.facilities.filter((row: any) => row.state === 1 && row.ranch?.animal_count < row.ranch?.capacity);
                    const currentAuto = getAutomation();
                    for (const facility of facilities) {
                        const type = facility.ranch.husbandry_type === 1 ? '窝' : '棚';
                        const cub: any = selectShineStockCub(
                            stock.filter((item: any) => available(item.id) > 0n),
                            type,
                            currentAuto,
                        );
                        if (cub) await act('ranch_shine_stock', 'place', { ranchId: quantity(facility.instance_id), itemId: cub.id, uid: cub.uid, count: 1 });
                    }
                });
                if (enabled('ranch_buy')) {
                    const bagFirst = auto.ranch_strategy === 'bag_priority';
                    const rotating = (bagFirst ? auto.ranch_bag_fallback : auto.ranch_strategy) === 'rotation';
                    const pens: any[] = raw.cells.facilities.filter((f: any) => f.state === 1 && f.ranch?.animal_count < f.ranch?.capacity);
                    const vacancies = (id: string) => {
                        const ranch = raw.cells.facilities.find((f: any) => quantity(f.instance_id) === id)?.ranch;
                        return ranch ? Math.max(0, ranch.capacity - ranch.animal_count) : 0;
                    };
                    async function placeCubs(pen: any, animalId?: number, giantOnly = false, onConfirmed?: () => void): Promise<boolean> {
                        const ranchId = quantity(pen.instance_id);
                        const isCoop = pen.ranch.husbandry_type === 1;
                        const ordered = isCoop ? auto.ranch_coop_cub_priority : auto.ranch_shed_cub_priority;
                        const ranks = new Map(ordered.map((id, index) => [id, index]));
                        const stock = inventory(raw).filter((item: any) => !item.locked && item.animalId && !item.shineCub && BigInt(item.count) > 0n
                            && cubMap.get(item.id).husbandry_type === (isCoop ? '窝' : '棚')
                            && (giantOnly ? cubMap.get(item.id).giantCubItemId > 0 : bagFirst || item.animalId === animalId));
                        stock.sort((a: any, b: any) => (bagFirst ? (ranks.get(a.id) ?? ordered.length) - (ranks.get(b.id) ?? ordered.length) : 0)
                            || b.animalId - a.animalId || a.id - b.id);
                        for (const item of stock) {
                            const room = BigInt(vacancies(ranchId));
                            if (room === 0n) break;
                            const usable = available(item.id);
                            const count = Number(room < usable ? room : usable);
                            // 库存和空位重新确认后才能续放；已有未决操作时不转去购买同一栏位。
                            if (count > 0 && !await act('ranch_buy', 'place', { ranchId, itemId: item.id, count }, undefined, `${usable}:${room}`, undefined, onConfirmed)) return false;
                        }
                        return true;
                    }

                    // 续跑也按最新空位放养。先处理两种设施的背包库存，之后才读取购买备选。
                    const purchasePens = [];
                    for (const pen of pens) {
                        if (enabled('ranch_prefer_giant_cubs') && !await placeCubs(pen, undefined, true)) continue;
                        if (vacancies(quantity(pen.instance_id)) === 0) continue;
                        if ((!bagFirst || await placeCubs(pen)) && vacancies(quantity(pen.instance_id)) > 0) purchasePens.push(pen);
                    }
                    if (purchasePens.length && !isOwnQuietInventoryOnly(getAutomation())) await phase('buy', async () => {
                        checkpoint();
                        const rotation = rotating ? openStockingRotation(options.accountKey || '') : null;
                        const shop = await catalog(raw, 5);
                        for (const pen of purchasePens) {
                            const kind = pen.ranch.husbandry_type;
                            const housing = kind === 1 ? 'coop' : 'shed';
                            const selected = selectAnimal(shop.goods, auto, kind, rotation?.last(housing));
                            if (!selected) {
                                if (rotation) log('牧场', `${kind === 1 ? '窝' : '棚'}没有可补栏的轮养动物`, { module: 'ranch', event: 'ranch_rotation', result: 'skipped' });
                                continue;
                            }
                            const onConfirmed = rotation ? () => {
                                if (rotation.last(housing) === selected.animal.id) return;
                                rotation.confirm(housing, selected.animal.id);
                                log('牧场', `${kind === 1 ? '窝' : '棚'}轮养已补栏：${selected.animal.name}`, { module: 'ranch', event: 'ranch_rotation', result: 'ok' });
                            } : undefined;
                            if (!bagFirst && !await placeCubs(pen, selected.animal.id, false, onConfirmed)) continue;
                            const id = quantity(pen.instance_id);
                            const count = affordable(selected, Math.min(vacancies(id), selected.maxCount, selected.remaining ?? Infinity));
                            if (count > 0) await act('ranch_buy', 'buy', { shopId: 5, goodsId: selected.id, count, autoPlace: true }, 1007, `${id}:${available(1007)}`, undefined, onConfirmed);
                        }
                    });
                }

                await phase('grass', async () => {
                    if (enabled('ranch_grass')) {
                        for (const original of raw.cells.facilities.filter((f: any) => f.state === 1 && f.feed_machine)) {
                            const id = quantity(original.instance_id);
                            let room = original.capacity - original.feed_machine.feed_count;
                            if (room <= 0 || original.feed_machine.feed_count * 100 > original.capacity * auto.ranch_grass_threshold_percent) continue;
                            let stock = Math.max(0, Number(available(7001)));
                            if (stock < room && enabled('ranch_grass_buy') && !isOwnQuietInventoryOnly(getAutomation())) {
                                const shop = await catalog(raw, 6);
                                const good = shop.goods.find((g: any) => g.available && g.reward.id === 7001 && g.reward.count === '1' && g.price.id === 1007 && BigInt(g.price.count) > 0n);
                                if (good) {
                                    while (stock < room) {
                                        const count = affordable(good, Math.min(room - stock, good.maxCount, good.remaining ?? Infinity));
                                        // 按已到账库存区分限购批次，续跑时重新读取缺额，沿用农场到期让路。
                                        if (count <= 0 || !await act('ranch_grass_buy', 'buy', { shopId: 6, goodsId: good.id, count }, 1007, `${id}:${stock}`)) break;
                                        if (good.remaining !== null) good.remaining -= count;
                                        const current = raw.cells.facilities.find((f: any) => quantity(f.instance_id) === id);
                                        room = current.capacity - current.feed_machine.feed_count;
                                        stock = Math.max(0, Number(available(7001)));
                                    }
                                }
                            }
                            const count = Math.min(room, Number(available(7001)));
                            if (count > 0) await act('ranch_grass', 'addGrass', { facilityId: id, count });
                        }
                    }
                });

                await phase('cans', async () => {
                    if (enabled('ranch_fill_cans')) {
                        for (const item of inventory(raw).filter((item: any) => item.can && !item.locked)) {
                            const bucketId = canBucketId(Number(item.id), item.can?.feed_type);
                            const bucketRemaining = available(bucketId);
                            const fullAt = canBucketFullAt.get(bucketId);
                            if (fullAt !== undefined) {
                                if (bucketRemaining >= fullAt) continue;
                                canBucketFullAt.delete(bucketId);
                            }
                            const kind = item.can.feed_type === '有机罐头' ? 'organic' : 'normal';
                            const sameKindIds = new Set<number>(inventory(raw).filter((row: any) => row.can && !row.locked
                                && row.can.feed_type === item.can.feed_type).map((row: any) => Number(row.id)));
                            const total = [...sameKindIds].reduce((sum, id) => sum + available(id), 0n);
                            const spare = total - BigInt(getAutomation()[`ranch_can_keep_${kind}_items`] || 0);
                            const usable = available(item.id) < spare ? available(item.id) : spare;
                            const count = Number(BigInt(item.count) < usable ? BigInt(item.count) : usable);
                            if (count > 0) await act('ranch_fill_cans', 'useCan', { uid: item.uid, count, itemId: item.id, feedType: item.can?.feed_type });
                        }
                    }
                });

                await phase('feed-normal', async () => {
                    if (!enabled('ranch_feed_normal')) return;
                    const normalStage = getAutomation().ranch_feed_normal_stage;
                    if (available(7003) <= 0n) {
                        logCanFeed(normalStage === 'longest' ? '普通罐头（仅最长阶段）' : '普通罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                        return;
                    }
                    await act('ranch_feed_normal', 'feed', { all: true, bucketType: 2 });
                });
                await phase('feed-organic', async () => {
                    if (!enabled('ranch_feed_organic')) return;
                    if (available(7004) <= 0n) {
                        logCanFeed('有机罐头', '罐头桶没有可用时长，本轮未喂养', 'skipped');
                        return;
                    }
                    await act('ranch_feed_organic', 'feed', { all: true, bucketType: 1 });
                });
                await phase('shine-research', async () => {
                    const autoNow = getAutomation();
                    if (!ownAllowed(autoNow) || !enabled('ranch_shine_research') || isOwnQuietInventoryOnly(autoNow)) return;
                    const cfgSig = currentLabConfigSignature(autoNow);
                    if (labAutoPauseSig === cfgSig && labAutoPausedUntilMs > Date.now()) return;
                    checkpoint();
                    try {
                        const allowCoupon = autoNow.ranch_lab_allow_coupon === true;
                        const couponLimit = Number(autoNow.ranch_lab_coupon_limit ?? 3);
                        const planMode = String(autoNow.ranch_lab_plan || 'illustrated');
                        const level = ranchLevel(raw);
                        if (level < SHINE_REQUIRED_LEVEL) return;

                        let shineBook: any = null;
                        if (planMode !== 'fixed') {
                            shineBook = await require('./book').getShineBook(level);
                            if (shineBook && isLabBookTargetComplete(autoNow, shineBook)) {
                                labAutoPauseSig = cfgSig;
                                labAutoPausedUntilMs = Date.now() + 24 * 3600_000;
                                log('牧场', '自动培育目标已完成：所选闪耀动物五色图鉴已全部极曜，暂停培育查询（修改方案或动物后立即重评）', {
                                    module: 'ranch',
                                    event: 'ranch_shine_research',
                                    result: 'skipped',
                                });
                                return;
                            }
                        }

                        const lab = await getLab(raw);
                        if (!lab) return;
                        const usable = usableLabCount(lab, allowCoupon, couponLimit);
                        if (usable <= 0) {
                            labAutoPauseSig = cfgSig;
                            const resetTarget = Number(lab.resetAt) > Date.now()
                                ? Number(lab.resetAt) + Math.floor(Math.random() * 5 * 60_000)
                                : Date.now() + 60 * 60_000;
                            labAutoPausedUntilMs = resetTarget;
                            const reason = !allowCoupon
                                ? '松果培育次数已用完（未允许使用点券）'
                                : couponLimit <= 0
                                    ? '松果培育次数已用完（点券上限为 0）'
                                    : '本周可用培育次数已用完';
                            log('牧场', `自动培育暂停：${reason}（松果余 ${lab.pineconeRemaining}、点券已用 ${lab.info?.coupon_used || 0}/${couponLimit}）`, {
                                module: 'ranch',
                                event: 'ranch_shine_research',
                                result: 'skipped',
                            });
                            return;
                        }

                        const choice = selectLabAutoAnimal(autoNow, lab.animals, shineBook);
                        if (!choice.target) {
                            log('牧场', `自动培育跳过：${choice.reason || '暂无可培育目标'}`, {
                                module: 'ranch',
                                event: 'ranch_shine_research',
                                result: 'skipped',
                            });
                            return;
                        }

                        const needHint = choice.need
                            ? `（最低成色 ${choice.need.minTierName}，距极曜 ${choice.need.tierGap} 档，已极曜 ${choice.need.maxedColors}/${choice.need.colors} 色）`
                            : '（固定培育）';
                        log('牧场', `自动培育：选择 ${choice.target.name}${needHint}`, {
                            module: 'ranch',
                            event: 'ranch_shine_research',
                            result: 'ok',
                            animalId: choice.target.id,
                        });
                        labAutoPausedUntilMs = 0;
                        await act(
                            'ranch_shine_research',
                            'research',
                            { animalId: choice.target.id, allowCoupon, couponLimit },
                            undefined,
                            `${lab.pineconeRemaining}:${lab.couponRemaining}:${choice.target.id}`,
                        );
                    } catch (cause: any) {
                        if (cause.code === 'RANCH_PATROL_YIELD' || cause.code === 'RANCH_RESULT_UNKNOWN' || cause.outcomeUnknown) throw cause;
                        log('牧场', `自动培育暂未执行：${cause.errorMessage || cause.message}`, { module: 'ranch', event: 'ranch_shine_research', result: 'error' });
                    }
                });
                await phase('shine-decor', async () => {
                    if (!ownAllowed(getAutomation()) || (!enabled('ranch_shine_claim') && !enabled('ranch_shine_place'))) return;
                    checkpoint();
                    try {
                        const decor = await getShinePanel(raw.bag);
                        if (!decor) return;
                        const candidates = decor.available.filter((animal: any) => animal.canPlace)
                            .sort((a: any, b: any) => b.tier - a.tier || b.score - a.score);
                        const slotsLeft = Math.max(0, decor.limit - decor.placed.length);
                        if (slotsLeft > 0 && candidates.length > 0) {
                            for (const candidate of candidates.slice(0, slotsLeft)) {
                                await act('ranch_shine_place', 'shine-place', { uid: candidate.uid });
                            }
                        }
                        for (const animal of decor.placed) {
                            if (animal.pendingGifts > 0)
                                await act('ranch_shine_claim', 'shine-claim', { slot: animal.slot });
                        }
                    } catch (cause: any) {
                        if (cause.code === 'RANCH_PATROL_YIELD' || cause.code === 'RANCH_RESULT_UNKNOWN' || cause.outcomeUnknown) throw cause;
                        log('牧场', `闪耀装扮暂未处理：${cause.errorMessage || cause.message}`, { module: 'ranch', event: 'ranch_shine_decor', result: 'error' });
                    }
                });
                await phase('open-shiny-gift', async () => {
                    if (!ownAllowed(getAutomation()) || !enabled('ranch_open_shiny_gift')) return;
                    const gifts = (raw.bag?.physical_items || []).filter((row: any) =>
                        Number(quantity(row.id)) === SHINE_GIFT_ITEM_ID && !row.is_locked && Number(quantity(row.count)) > 0);
                    for (const gift of gifts) {
                        await act('ranch_open_shiny_gift', 'open-shine-gift', {
                            uid: quantity(gift.uid),
                            count: Number(quantity(gift.count)),
                        });
                    }
                });
            }

            async function claimDailyRewards(): Promise<void> {
                if (cycleChanged && !completedPhases.has('tasks')) daily.markTasksChanged();
                await phase('tasks', async () => { if (ownAllowed(getAutomation()) && enabled('ranch_task') && due(daily.getTaskRoutineState())) { checkpoint(); await daily.claimTasks(); markStep(); } });
                await phase('share', async () => { if (ownAllowed(getAutomation()) && enabled('ranch_share') && due(daily.getShareRoutineState())) { checkpoint(); await daily.claimShare(); markStep(); } });
            }
            // 大名单会跨多个切片，到期的每日奖励在继续巡查前先执行。
            if (cycleOwn && (pendingFriend || friendVisits > 0)) await claimDailyRewards();
            if (cycleFriends) await phase('friends', async () => {
                if (Object.keys(FRIEND_CONTROLS).some(canInteract)) {
                    syncFriendOrderDay();
                    checkpoint();
                    patrolFriends ??= await getRanchFriendList(completedBatch => {
                        if (completedBatch) markStep();
                        checkpoint();
                    });
                    const blacklist = new Set(getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID));
                    const friends = patrolFriends.filter(friend => !blacklist.has(friend.gid))
                        .sort((a, b) => (Number(b.bigFarmLevel) || 0) - (Number(a.bigFarmLevel) || 0));
                    if (!friends.length) return;
                    const hasBulkWork = canInteract('steal') || canInteract('produceFriend') || canInteract('cleanFriend');
                    const times = hasBulkWork ? {} : await interactions.getInteractionTimes();
                    const wanted = (action: string) => {
                        const now = Date.now();
                        return quietUntil(getAutomation(), now) <= now && canInteract(action) && times[action] !== 0;
                    };
                    const statusDecides = () => !wanted('stroke') && !wanted('putMosquito');
                    if (Object.keys(FRIEND_CONTROLS).some(wanted)) {
                        // 沿用本轮巡查，每轮最多拜访三位，避免长期占用农牧场共用连接。
                        for (let scanned = 0; scanned < friends.length && friendVisits < Math.min(3, friends.length)
                            && Object.keys(FRIEND_CONTROLS).some(wanted); scanned++, nextFriendIndex++) {
                            checkpoint();
                            const friend = (pendingFriend && friends.find(row => String(row.gid) === pendingFriend?.gid)) || friends[nextFriendIndex % friends.length];
                            const gid = String(friend.gid);
                            const canVisit = () => !getRanchFriendBlacklist(process.env.FARM_ACCOUNT_ID).includes(friend.gid);
                            if (!canVisit() || (friendRetryAt.get(friend.gid) ?? 0) > Date.now()) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid && statusDecides() && !patrolStatusRefresh.rejected
                                && !patrolStatusRefresh.attempted.has(friend.gid) && Date.now() - friend.statusAtMs > FRIEND_STATUS_FRESH_MS) {
                                if (Date.now() - patrolStatusRefresh.lastAt < 1000) await randomDelay(500, 1000);
                                checkpoint(true);
                                try {
                                    const queried = await refreshRanchFriendStatus(friends, nextFriendIndex % friends.length);
                                    for (const id of queried) patrolStatusRefresh.attempted.add(id);
                                } catch (error: any) {
                                    if (error.name !== 'GatewayError') throw error;
                                    patrolStatusRefresh.rejected = true;
                                    log('牧场', `好友状态刷新失败，本轮进门核对：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                                patrolStatusRefresh.lastAt = Date.now();
                                markStep();
                                checkpoint();
                            }
                            if (!canVisit() || (pendingFriend?.gid !== gid && statusDecides() && Date.now() - friend.statusAtMs <= FRIEND_STATUS_FRESH_MS
                                && !(wanted('steal') && friend.canSteal) && !(wanted('produceFriend') && friend.canMidwife)
                                && !(wanted('cleanFriend') && friend.canHelp))) {
                                pendingFriend = null;
                                continue;
                            }
                            if (pendingFriend?.gid !== gid) pendingFriend = { gid, progress: {} };
                            try {
                                const result = await interactions.automateFriend(friend.gid, action => wanted(action) && canVisit(), shouldYield, (outcome: any, nickname: string) => {
                                    const confirmed = outcome.status === 'confirmed';
                                    if (confirmed) daily.markTasksChanged();
                                    ownRecheckUsed = false;
                                    log('牧场', `${nickname || friend.name}：${outcome.notice}`, {
                                        module: 'ranch', event: `ranch_${outcome.action}`, result: confirmed ? 'ok' : 'skipped',
                                    });
                                }, pendingFriend.progress, () => {
                                    const now = Date.now();
                                    const readyAt = lastStealAt + auto.ranch_steal_delay_seconds * 1000;
                                    if (now < readyAt) {
                                        stealReadyAt = readyAt;
                                        return false;
                                    }
                                    lastStealAt = now;
                                    return true;
                                });
                                Object.assign(times, result.times);
                                if (result.yielded) {
                                    throw Object.assign(new Error('牧场好友巡查让路'), { code: 'RANCH_PATROL_YIELD' });
                                }
                                friendRetryAt.delete(friend.gid);
                                markStep();
                            } catch (error: any) {
                                if (error.name !== 'GatewayError' || error.serviceName !== 'gamepb.visitpb.VisitService'
                                    || error.methodName !== 'EnterHomestead') throw error;
                                markStep();
                                friendRetryAt.set(friend.gid, Date.now() + FRIEND_ENTRY_RETRY_MS);
                                // 仅在服务端明确给出非好友原因时请求主进程持久化。
                                const nonFriend = error.code === 1002002 && /不是(?:你的)?好友|非好友|(?:没有|不存在)好友关系|\bnot (?:a |your )?friend\b/i.test(error.errorMessage);
                                if (!nonFriend || !postToMaster({ type: 'ranch_friend_blacklist_add', gid: friend.gid, friendName: friend.name })) {
                                    log('牧场', `暂不能拜访 ${friend.name}：${error.message}`, { module: 'ranch', event: 'ranch_friend', result: 'skipped' });
                                }
                            }
                            pendingFriend = null;
                            friendVisits++;
                        }
                    }
                }
            });

            if (cycleOwn) await claimDailyRewards();
            if (cycleChanged) {
                try { require('./state').invalidateRanchCache(); } catch {}
            }
            lastCycleEndAt = Date.now();
            const bookDue = enabled('ranch_illustrated') && pendingBookKinds.size > 0;
            const shedDue = enabled('ranch_activate_shed') && shedCheckPending && shedNotifyAtStart !== shedNotifyRevision;
            if (cycleOwn) {
                const dueAt = Math.min(nextActionAt, stockingReadyAt, cycleChanged ? lastCycleEndAt + 30_000 : Infinity);
                nextOwnCheckAt = bookDue || shedDue ? lastCycleEndAt : nextPatrolTime(auto, false, lastCycleEndAt, dueAt);
            }
            if (cycleFriends) nextFriendCheckAt = nextPatrolTime(auto, true, lastCycleEndAt, stealReadyAt);
            retryAt = 0;
            resetCycle();
        });
    } catch (error: any) {
        if (error.code === 'RANCH_PATROL_YIELD') {
            resumeAt = Date.now() + SCENE_REENTRY_MS;
            return;
        }
        resetCycle(pendingFriend !== null);
        if (error.code === 'RANCH_AUTOMATION_DISABLED') return;
        retryAt = Date.now() + Math.max(ranchPatrolBounds(auto)[0] * 1000, 10 * 60_000);
        log('牧场', `日常牧场巡查失败：${error.message}`, { module: 'ranch', event: 'ranch_automation', result: 'error' });
    }
}

module.exports = {
    run, getRoutineState, getPatrolStatus, selectAnimal, requestMarketCheck, noteMarketVisit, noteBookReward, noteRanchFacilities, canBucketId,
    resetSchedule: () => {
        requestMarketCheck();
        nextOwnCheckAt = 0;
        nextFriendCheckAt = 0;
        lastMarketRotation = null;
        lastMarketBalances.clear();
        friendRetryAt.clear();
        canBucketFullAt.clear();
        shedCheckPending = true;
        shedNotifyRevision++;
        retryAt = 0;
        resetCycle();
    },
};
