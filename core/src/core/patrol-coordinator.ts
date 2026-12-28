import type { Scheduler } from '../services/scheduler';
import { getFriendPatrolPolicy } from '../services/friend/patrol-policy';
import { runFarmPatrol } from '../services/farm/patrol';
import { checkFriends } from '../services/friend/scheduler';

const { CONFIG } = require('../config/config');
const { getAutomation } = require('../models/store');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const ranchAutomation = require('../services/ranch/automation');
const restaurantAutomation = require('../services/restaurant/automation');
const { isGatewayHealthyForBusiness, isGatewayIdleForLowPriority, nextBusinessBackoffMs } = require('../utils/low-priority-gate');
const { getGatewayLoad } = require('../utils/network');
const { runWithRequestClass } = require('../utils/request-context');
const { getSystemDateKey, log, logWarn } = require('../utils/utils');
const { getDailyStaggerUntilMs, getDailyStaggerOffsetMs, formatStaggerDuration } = require('../services/daily-stagger');

interface PatrolLifecycle {
    isReady: () => boolean;
    isPaused: () => boolean;
    generation: () => number;
    accountKey: () => string;
}

// Owns patrol deadlines, gateway backoff and the farm/friend/ranch handoff for one worker.
export function createPatrolCoordinator(timer: Pick<Scheduler, 'clear' | 'setTimeoutTask'>, lifecycle: PatrolLifecycle) {
    let unifiedSchedulerRunning: boolean = false;
    let currentRun = 0;
    let activeTick: number | null = null;
    let farmTaskRunning: boolean = false;
    let nextFarmRunAt: number = 0;
    let friendTaskRunning: boolean = false;
    let nextFriendRunAt: number = 0;
    let nextProtectDogRunAt = Number.POSITIVE_INFINITY;
    // 网关卡住时各定时任务的退避时长（毫秒），0 表示按正常间隔跑
    const businessBackoffMs = { farm: 0, friend: 0, ranch: 0, restaurant: 0 };
    let ranchRoutineQueued = false;
    let restaurantRoutineQueued = false;
    let initialFarmCheckDone = false;
    let initialFriendCheckDone = false;
    let ranchDeferredUntil = 0;
    let restaurantDeferredUntil = 0;
    let lastDailyStaggerNoticeDate = '';

    function dailyStaggerUntilMs(nowMs: number = Date.now()): number {
        return getDailyStaggerUntilMs(process.env.FARM_ACCOUNT_ID || '', nowMs);
    }

    function logDailyStaggerOnce(reason: string, nowMs: number = Date.now()): void {
        const today = getSystemDateKey(nowMs);
        if (lastDailyStaggerNoticeDate === today) return;
        lastDailyStaggerNoticeDate = today;
        const offsetMs = getDailyStaggerOffsetMs(process.env.FARM_ACCOUNT_ID || '');
        if (offsetMs <= 0) return;
        log('系统', `每日错峰：本账号新一天任务延后 ${formatStaggerDuration(offsetMs)} 执行，当前先跳过${reason}`, {
            module: 'system',
            event: '每日任务错峰',
            result: 'defer',
            delayMs: offsetMs,
        });
    }

    function isCurrent(run: number, generation: number): boolean {
        return unifiedSchedulerRunning && run === currentRun && generation === lifecycle.generation();
    }

    function ranchNextRunAt(): number {
        // 首轮农场和好友巡查先完成；长好友轮次的访问间隔也不插入场景切换。
        if (!unifiedSchedulerRunning || ranchRoutineQueued || restaurantRoutineQueued || farmTaskRunning || friendTaskRunning
            || !initialFarmCheckDone || (!initialFriendCheckDone && Number.isFinite(nextFriendDeadline()))) return Infinity;
        const state = ranchAutomation.getRoutineState();
        const now = Date.now();
        const staggerUntil = dailyStaggerUntilMs(now);
        if (staggerUntil > now && state.nextCheckAt <= now) logDailyStaggerOnce('牧场巡查', now);
        return Math.max(state.nextCheckAt, ranchDeferredUntil, staggerUntil);
    }

    function restaurantNextRunAt(): number {
        if (!unifiedSchedulerRunning || restaurantRoutineQueued || ranchRoutineQueued || farmTaskRunning || friendTaskRunning
            || !initialFarmCheckDone || (!initialFriendCheckDone && Number.isFinite(nextFriendDeadline()))) return Infinity;
        const state = restaurantAutomation.getRoutineState();
        if (state.doneToday) return Infinity;
        const now = Date.now();
        const staggerUntil = dailyStaggerUntilMs(now);
        if (staggerUntil > now && state.nextCheckAt <= now) logDailyStaggerOnce('餐厅巡查', now);
        return Math.max(state.nextCheckAt, restaurantDeferredUntil, staggerUntil);
    }

    function runRestaurantRoutine(detached = false): Promise<void> {
        if (!lifecycle.isReady() || Date.now() < restaurantNextRunAt()) return Promise.resolve();
        const generation = lifecycle.generation();
        const run = currentRun;
        restaurantRoutineQueued = true;
        return runExclusiveAutomationTask('restaurant_routine', async () => {
            if (!lifecycle.isReady() || lifecycle.isPaused() || !isCurrent(run, generation)) return;
            if (ranchRoutineQueued || farmTaskRunning || friendTaskRunning || Date.now() >= Math.min(nextFarmRunAt, nextFriendDeadline())) return;
            const deferMs = nextBusinessTickDeferMs('restaurant');
            if (deferMs > 0) {
                restaurantDeferredUntil = Date.now() + deferMs;
                return;
            }
            if (!isGatewayIdleForLowPriority(getGatewayLoad())) {
                restaurantDeferredUntil = Date.now() + 1000;
                return;
            }
            const state = restaurantAutomation.getRoutineState();
            if (state.doneToday || Date.now() < state.nextCheckAt) return;
            await runWithRequestClass('friend', () => restaurantAutomation.run());
        }, { detached }).finally(() => {
            restaurantRoutineQueued = false;
            scheduleUnifiedNextTick();
        });
    }

    function runRanchRoutine(detached = false): Promise<void> {
        if (!lifecycle.isReady() || Date.now() < ranchNextRunAt()) return Promise.resolve();
        const generation = lifecycle.generation();
        const run = currentRun;
        ranchRoutineQueued = true;
        return runExclusiveAutomationTask('ranch_routine', async () => {
            if (!lifecycle.isReady() || lifecycle.isPaused() || !isCurrent(run, generation)) return;
            // 排队期间农场可能已到期，拿到锁后重新判断，避免空切一次牧场。
            if (farmTaskRunning || friendTaskRunning || Date.now() >= Math.min(nextFarmRunAt, nextFriendDeadline())) return;
            const deferMs = nextBusinessTickDeferMs('ranch');
            if (deferMs > 0) {
                ranchDeferredUntil = Date.now() + deferMs;
                return;
            }
            if (!isGatewayIdleForLowPriority(getGatewayLoad())) {
                ranchDeferredUntil = Date.now() + 1000;
                return;
            }
            const state = ranchAutomation.getRoutineState();
            if (state.doneToday || Date.now() < state.nextCheckAt) return;
            await runWithRequestClass('farm', () => ranchAutomation.run({
                accountKey: lifecycle.accountKey(),
                farmDeadline: () => Math.min(nextFarmRunAt, friendTaskRunning ? Date.now() : nextFriendDeadline()),
                canContinue: () => lifecycle.isReady() && !lifecycle.isPaused() && isCurrent(run, generation) && isGatewayHealthyForBusiness(getGatewayLoad()),
            }));
        }, { detached }).finally(() => {
            ranchRoutineQueued = false;
            scheduleUnifiedNextTick();
        });
    }
    function randomIntervalMs(minMs: number, maxMs: number): number {
        const minSec = Math.max(1, Math.floor(Math.max(1000, Number(minMs) || 1000) / 1000));
        const maxSec = Math.max(minSec, Math.floor(Math.max(1000, Number(maxMs) || minSec * 1000) / 1000));
        if (maxSec === minSec) return minSec * 1000;
        const sec = minSec + Math.floor(Math.random() * (maxSec - minSec + 1));
        return sec * 1000;
    }

    function randomProtectDogHelpIntervalMs(): number {
        return randomIntervalMs(
            CONFIG.protectDogHelpIntervalMin || 30000,
            CONFIG.protectDogHelpIntervalMax || 30000,
        );
    }

    function nextFriendDeadline(): number {
        return Math.min(nextFriendRunAt, nextProtectDogRunAt);
    }

    function resetUnifiedSchedule(): void {
        const farmMs = farmIntervalMs();
        const friendMs = friendIntervalMs();
        const now = Date.now();
        nextFarmRunAt = now + farmMs;
        const friend = getFriendPatrolPolicy(getAutomation());
        nextFriendRunAt = friend.regular ? now + friendMs : Infinity;
        nextProtectDogRunAt = friend.protectDog ? now + randomProtectDogHelpIntervalMs() : Infinity;
        businessBackoffMs.farm = 0;
        businessBackoffMs.friend = 0;
    }

    const BUSINESS_TICK_LABEL = { farm: '农场定时任务', friend: '好友定时任务', ranch: '牧场定时任务', restaurant: '餐厅定时任务' };

    function describeGatewayStall(load: any): string {
        const parts: string[] = [];
        const misses = Number(load && load.heartbeatMisses) || 0;
        const oldest = Number(load && load.oldestPendingAgeMs) || 0;
        if (misses > 0) parts.push(`心跳漏 ${misses} 次`);
        if (oldest > 0) parts.push(`最老在途 ${(oldest / 1000).toFixed(1)}s`);
        parts.push(`pending=${Number(load && load.pending) || 0}`);
        parts.push(`queued=${Number(load && load.queued) || 0}`);
        return parts.join(', ');
    }

    /**
     * 网关卡住（心跳漏拍或有在途请求超过 5 秒没回包）时定时任务整轮让路，把连接留给心跳和 ACE 上报。
     * 返回本轮需要推迟的毫秒数，0 表示可以正常跑。日志只在进入/退出退避时各打一次，避免刷屏。
     */
    function nextBusinessTickDeferMs(kind: keyof typeof BUSINESS_TICK_LABEL): number {
        const load = getGatewayLoad();
        if (isGatewayHealthyForBusiness(load)) {
            if (businessBackoffMs[kind] > 0) {
                businessBackoffMs[kind] = 0;
                log('系统', `网关已恢复，${BUSINESS_TICK_LABEL[kind]}回到正常间隔`, {
                    module: 'system',
                    event: '网关退避',
                    result: 'resume',
                    requestClass: kind,
                });
            }
            return 0;
        }

        const firstDefer = businessBackoffMs[kind] === 0;
        const backoffMs = nextBusinessBackoffMs(businessBackoffMs[kind]);
        businessBackoffMs[kind] = backoffMs;
        if (firstDefer) {
            logWarn('系统', `网关无回包，${BUSINESS_TICK_LABEL[kind]}退避 ${Math.round(backoffMs / 1000)}s (${describeGatewayStall(load)})`, {
                module: 'system',
                event: '网关退避',
                result: 'defer',
                requestClass: kind,
                backoffMs,
            });
        }
        return backoffMs;
    }

    async function runFarmTick(auto: Parameters<typeof runFarmPatrol>[0], run: number, generation: number): Promise<void> {
        if (farmTaskRunning) return;
        const farmDeferMs = nextBusinessTickDeferMs('farm');
        if (farmDeferMs > 0) {
            nextFarmRunAt = Date.now() + farmDeferMs;
            return;
        }
        farmTaskRunning = true;
        const farmMs = farmIntervalMs();
        const now = Date.now();
        const deferredDaily = dailyStaggerUntilMs(now) > now;
        if (deferredDaily) logDailyStaggerOnce('每日任务领取', now);
        try {
            // 自己农场的定时任务统一挂在 farm 班次：优先级高于好友任务，低于用户前台操作。
            await runWithRequestClass('farm', () => runFarmPatrol(auto, { deferDailyTasks: deferredDaily }));
        } catch {
            // ignore
        } finally {
            if (isCurrent(run, generation)) {
                nextFarmRunAt = Date.now() + farmMs;
                farmTaskRunning = false;
                initialFarmCheckDone = true;
            }
        }
    }

    // ============ 好友统一任务：偷菜、帮助、放虫放草 ============
    async function runFriendTick(run: number, generation: number): Promise<void> {
        const now = Date.now();
        const runRegular = now >= nextFriendRunAt;
        const runProtectDogHelp = now >= nextProtectDogRunAt;
        if (friendTaskRunning) return;
        const staggerUntil = dailyStaggerUntilMs(now);
        if (staggerUntil > now) {
            if (runRegular) nextFriendRunAt = Math.max(nextFriendRunAt, staggerUntil);
            if (runProtectDogHelp) nextProtectDogRunAt = Math.max(nextProtectDogRunAt, staggerUntil);
            initialFriendCheckDone = true;
            logDailyStaggerOnce('好友巡查', now);
            return;
        }
        const friendMs = friendIntervalMs();
        const friendDeferMs = nextBusinessTickDeferMs('friend');
        if (friendDeferMs > 0) {
            if (runRegular) nextFriendRunAt = Date.now() + friendDeferMs;
            if (runProtectDogHelp) nextProtectDogRunAt = Date.now() + friendDeferMs;
            return;
        }

        friendTaskRunning = true;
        try {
            // checkFriends 内部保留各自开关、经验上限、黑名单和每日捣乱次数判断。
            // 好友农场任务排在自己农场之后，前台操作永远优先于它。
            await runWithRequestClass('friend', () => checkFriends({ runRegular, runProtectDogHelp }));
        } catch (e: any) {
            log('系统', `好友统一任务执行失败: ${e.message}`, { module: 'system', event: '好友统一任务', result: 'error' });
        } finally {
            if (isCurrent(run, generation)) {
                const latest = getFriendPatrolPolicy(getAutomation());
                if (runRegular && Number.isFinite(nextFriendRunAt)) nextFriendRunAt = Date.now() + friendMs;
                if (runProtectDogHelp && latest.protectDog) {
                    nextProtectDogRunAt = Date.now() + randomProtectDogHelpIntervalMs();
                }
                friendTaskRunning = false;
                initialFriendCheckDone = true;
                scheduleUnifiedNextTick();
            }
        }
    }

    async function runUnifiedTick(run: number, generation: number): Promise<void> {
        if (!lifecycle.isReady()) return;
        const now = Date.now();
        const dueFarm = now >= nextFarmRunAt;
        const dueFriend = now >= nextFriendDeadline();
        if (!dueFarm && !dueFriend && now < ranchNextRunAt() && now < restaurantNextRunAt()) return;

        const auto = getAutomation();
        // 好友按单次访问持锁，等待间隔不阻塞后续农场巡查。
        if (dueFarm) await runExclusiveAutomationTask('farm_tick', async () => {
            if (isCurrent(run, generation) && !lifecycle.isPaused()) await runFarmTick(auto, run, generation);
        });
        if (!isCurrent(run, generation) || !lifecycle.isReady()) return;
        if (dueFriend && !friendTaskRunning) void runFriendTick(run, generation);
        void runRanchRoutine(true).catch((error: any) => logWarn('牧场', `牧场例程失败：${error.message}`));
        void runRestaurantRoutine(true).catch((error: any) => logWarn('餐厅', `餐厅例程失败：${error.message}`));
    }

    function scheduleUnifiedNextTick(): void {
        if (!unifiedSchedulerRunning) return;
        // 牧场离场可提前唤醒，但正在等待连接的农场巡查不能再排一轮。
        const run = currentRun;
        if (activeTick === run) return;
        timer.clear('unified_next_tick');
        if (!lifecycle.isReady()) return;

        const now = Date.now();
        const nextAt = Math.min(
            farmTaskRunning ? Number.POSITIVE_INFINITY : (Number(nextFarmRunAt) || (now + 1000)),
            friendTaskRunning ? Number.POSITIVE_INFINITY : (nextFriendDeadline() || (now + 1000)),
            ranchNextRunAt(),
            restaurantNextRunAt(),
        );
        if (!Number.isFinite(nextAt)) return;
        const delayMs = Math.max(1000, nextAt - now); // 最低 1 秒

        const generation = lifecycle.generation();
        timer.setTimeoutTask('unified_next_tick', delayMs, async () => {
            if (!isCurrent(run, generation) || activeTick === run) return;
            activeTick = run;
            try {
                await runUnifiedTick(run, generation);
            } finally {
                if (activeTick === run) activeTick = null;
                if (isCurrent(run, generation)) scheduleUnifiedNextTick();
            }
        });
    }

    function startUnifiedScheduler(): void {
        if (unifiedSchedulerRunning) return;
        initialFarmCheckDone = false;
        initialFriendCheckDone = false;
        ranchDeferredUntil = 0;
        restaurantDeferredUntil = 0;
        businessBackoffMs.ranch = 0;
        businessBackoffMs.restaurant = 0;
        unifiedSchedulerRunning = true;
        resetUnifiedSchedule();
        scheduleUnifiedNextTick();
    }

    function stopUnifiedScheduler(): void {
        unifiedSchedulerRunning = false;
        currentRun += 1;
        farmTaskRunning = false;
        friendTaskRunning = false;
        timer.clear('unified_next_tick');
    }

    function farmIntervalMs(): number {
        return randomIntervalMs(
            CONFIG.farmCheckIntervalMin || CONFIG.farmCheckInterval || 2000,
            CONFIG.farmCheckIntervalMax || CONFIG.farmCheckInterval || 2000,
        );
    }

    function friendIntervalMs(): number {
        return randomIntervalMs(CONFIG.friendCheckIntervalMin || 12000, CONFIG.friendCheckIntervalMax || 15000);
    }

    return {
        start: startUnifiedScheduler,
        stop: stopUnifiedScheduler,
        wake: scheduleUnifiedNextTick,
        refresh: () => {
            resetUnifiedSchedule();
            scheduleUnifiedNextTick();
        },
        isRunning: () => unifiedSchedulerRunning,
        deadlines: () => ({ farmAt: nextFarmRunAt, friendAt: nextFriendDeadline() }),
        ranchStatus: () => ranchAutomation.getPatrolStatus(ranchDeferredUntil),
        restaurantStatus: () => restaurantAutomation.getPatrolStatus(restaurantDeferredUntil),
    };
}
