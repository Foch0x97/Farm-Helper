import { createPatrolCoordinator } from './patrol-coordinator';
import { createWorkerRpcDispatcher } from './worker-rpc';
import { persistDailyRoutineSnapshot, runDailyRoutines } from '../services/daily-routines';
import { startRareShopTimer } from '../services/rare-shop-auto';
/**
 * 子进程 Worker - 负责运行单个账号的挂机逻辑
 */
const { parentPort, workerData } = require('node:worker_threads');

const { CONFIG, updateRuntimeConfig } = require('../config/config');
const { getLevelExpProgress, loadConfigs } = require('../config/gameConfig');
const { getAutomation, getPreferredSeed, getConfigSnapshot, applyConfigSnapshot, intervalsToRuntimeMs } = require('../models/store');
const { checkAndClaimEmails, configureEmailClaim, getEmailDailyState } = require('../services/email');
const { startFarmCheckLoop, stopFarmCheckLoop, refreshFarmCheckLoop, runFertilizerByConfig } = require('../services/farm');
const { startFriendCheckLoop, stopFriendCheckLoop } = require('../services/friend');
const { processInviteCodes } = require('../services/invite');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const ranchAutomation = require('../services/ranch/automation');
const restaurantAutomation = require('../services/restaurant/automation');
const { isRanchMarketEnabled, isRanchMarketCurrencyEnabled } = require('../config/ranch-automation');
const { createScheduler } = require('../services/scheduler');
const { refreshActivityWindows } = require('../services/activity-windows');
const { resetSessionGains, recordOperation, initStatsWithPersistence, saveStats } = require('../services/stats');
const { initStatusBar, setStatusPlatform, statusData } = require('../services/status');
const { setRecordGoldExpHook } = require('../services/status');
const { cleanupTaskSystem, checkAndClaimTasks } = require('../services/task');
const {
    sellAllFruits,
    getBag,
    getBagItems,
    openFertilizerGiftPacksSilently,
} = require('../services/warehouse');
const { checkAndClaimDogSkillGifts } = require('../services/dog-skill-gifts');
const { isGatewayHealthyForBusiness, isGatewayYieldError } = require('../utils/low-priority-gate');
const { connect, cleanup, configureHostedSession, activateHostedSession, detachHostedSession, getWs, getUserState, networkEvents, getGatewayLoad } = require('../utils/network');
const { loadProto } = require('../utils/proto');
const { runWithRequestClass } = require('../utils/request-context');
const { configureAccountLedger } = require('../services/account-ledger');
const { setLogHook, log, logWarn, toNum, getSystemDateKey, formatSystemDateTime24 } = require('../utils/utils');
const { getDailyStaggerUntilMs, getDailyStaggerOffsetMs, formatStaggerDuration } = require('../services/daily-stagger');

// Extend CONFIG with the unified friend-task interval used by this worker.
interface WorkerRuntimeConfig {
    friendCheckIntervalMin: number;
    friendCheckIntervalMax: number;
    protectDogHelpIntervalMin: number;
    protectDogHelpIntervalMax: number;
    [key: string]: any;
}

const workerConfig = CONFIG as WorkerRuntimeConfig;

if (parentPort && workerData && workerData.accountId && !process.env.FARM_ACCOUNT_ID) {
    process.env.FARM_ACCOUNT_ID = String(workerData.accountId);
}

function sendToMaster(payload: Record<string, any>): void {
    if (process.send) {
        if (process.connected) process.send(payload);
        return;
    }
    if (parentPort) {
        parentPort.postMessage(payload);
    }
}

function onMasterMessage(handler: (msg: any) => void): void {
    if (process.send) {
        process.on('message', handler);
    }
    if (parentPort) {
        parentPort.on('message', handler);
    }
}

function exitWorker(code: number = 0): void {
    if (parentPort) {
        try {
            parentPort.close();
        } catch {}
        return;
    }
    process.exit(code);
}

// 捕获日志发送给主进程
setLogHook((tag: string, msg: string, isWarn: boolean, meta: any) => {
    sendToMaster({
        type: 'log',
        data: {
            time: formatSystemDateTime24(),
            tag,
            msg,
            isWarn,
            meta: meta || {},
        }
    });
});

// 捕获金币经验变化
setRecordGoldExpHook((gold: number, exp: number) => {
    // 更新内部统计
    const { recordGoldExp } = require('../services/stats');
    recordGoldExp(gold, exp);

    // 发送给主进程
    sendToMaster({ type: 'stat_update', data: { gold, exp } });
});

let isRunning: boolean = false;
let loginReady: boolean = false;
let appliedConfigRevision: number = 0;
let lastStatusHash: string = '';
let lastStatusSentAt: number = 0;
let onSellGain: ((deltaGold: any) => void) | null = null;
let onFarmHarvested: (() => Promise<void>) | null = null;
let onDogSkillGiftPending: ((count: any) => void) | null = null;
let harvestSellRunning: boolean = false;
let onWsError: ((payload: any) => void) | null = null;
let onDisconnected: ((payload: any) => void) | null = null;
let wsErrorHandledAt: number = 0;
let shutdownStarted: boolean = false;
let runtimeGeneration: number = 0;
let lastDailyRunDate: string = '';
let lastDailyStaggerNoticeDate: string = '';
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
let farmRewardTask: Promise<void> | null = null;
let nextFarmRewardCheckAt = 0;
let farmRewardCheckedAt = 0;
let automationPausedUntil = 0;
let ranchAccountKey = '';
let businessLoopsReady = false;

const workerScheduler = createScheduler('worker');
const patrols = createPatrolCoordinator(workerScheduler, {
    isReady: () => loginReady,
    isPaused: automationIsPaused,
    generation: () => runtimeGeneration,
    accountKey: () => ranchAccountKey,
});

function wakeRanchMarketExchange({ id }: { id: 7002 | 1008 }): void {
    if (!loginReady) return;
    const auto = getAutomation();
    if (!isRanchMarketCurrencyEnabled(auto, id)) return;
    ranchAutomation.requestMarketCheck();
    patrols.wake();
}

function onRanchMarketVisitChanged(rotation: any): void {
    if (!loginReady || !isRanchMarketEnabled(getAutomation())) return;
    if (ranchAutomation.noteMarketVisit(rotation)) patrols.wake();
}

function onRanchBookReward(kind: 'normal' | 'giant', available: boolean): void {
    if (ranchAutomation.noteBookReward(kind, available) && loginReady && getAutomation().ranch_illustrated) patrols.wake();
}

function onRanchFacilitiesChanged(facilities: any[]): void {
    if (!loginReady || !getAutomation().ranch_activate_shed) return;
    if (ranchAutomation.noteRanchFacilities(facilities)) patrols.wake();
}

function queueFarmRewardClaims(): void {
    const generation = runtimeGeneration;
    const canRun = () => loginReady && businessLoopsReady && !automationIsPaused()
        && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad());
    const automation = getAutomation();
    const now = Date.now();
    if (farmRewardTask || now < nextFarmRewardCheckAt
        || (!automation.farm_auto_illustrated && !automation.farm_auto_collection_rewards) || !canRun()) return;

    farmRewardCheckedAt = now;
    nextFarmRewardCheckAt = now + 5 * 60_000;
    const request = runExclusiveAutomationTask('farm_book_rewards', () => runWithRequestClass('farm', async () => {
        const illustrated = require('../services/illustrated');
        const collections = require('../services/collections');
        const steps = [
            { label: '作物图鉴', key: 'farm_auto_illustrated', claim: (allowed: () => boolean) => illustrated.claimIllustratedRewards(1, allowed) },
            { label: '变异图鉴', key: 'farm_auto_illustrated', claim: (allowed: () => boolean) => illustrated.claimIllustratedRewards(2, allowed) },
            { label: '藏品', key: 'farm_auto_collection_rewards', claim: collections.claimCollectionRewards },
        ] as const;
        for (const step of steps) {
            const allowed = () => canRun() && getAutomation()[step.key] === true;
            if (!allowed()) continue;
            try {
                const result = await step.claim(allowed);
                if (!result || result.skipped || generation !== runtimeGeneration) continue;
                const items = result.rewards.map((item: any) => `${item.name} ×${item.count}`).join('、');
                log('任务', `已领取${step.label}奖励${items ? `：${items}` : ''}`, { module: 'task', event: '自动领取图鉴和藏品奖励', result: 'ok' });
            } catch (error) {
                if (!canRun()) break;
                if (isGatewayYieldError(error)) {
                    nextFarmRewardCheckAt = Date.now() + 30_000;
                    break;
                }
                const detail = error instanceof Error ? error.message : String(error || '');
                logWarn('任务', `${step.label}奖励暂未确认${detail ? `（${detail}）` : ''}，请查看图鉴状态`, { module: 'task', event: '自动领取图鉴和藏品奖励', result: 'error' });
            }
        }
    }), { detached: true });
    farmRewardTask = request;
    void request.catch(() => {}).finally(() => {
        if (farmRewardTask === request) farmRewardTask = null;
    });
}

function onFarmRewardRedDot(notify: any): void {
    if (!loginReady || automationIsPaused() || !getAutomation().farm_auto_illustrated
        || (!notify?.normal_reward_available && !notify?.premium_reward_available)) return;
    const dueAt = Math.max(Date.now() + 1000, farmRewardCheckedAt + 15_000);
    nextFarmRewardCheckAt = Math.min(nextFarmRewardCheckAt, dueAt);
    workerScheduler.setTimeoutTask('farm_reward_notify', dueAt - Date.now(), queueFarmRewardClaims);
}

function stopDailyRoutineTimer(): void {
    workerScheduler.clear('daily_routine_interval');
    workerScheduler.clear('farm_reward_notify');
}

let noticeQueued=false;
let nextNoticeAt=0;
let nextSolarCheckAt = 0;
let solarQueued = false;
function queueSolarAutomation(): void {
 const generation = runtimeGeneration;
 const canRun = () => loginReady && businessLoopsReady && !automationIsPaused() && generation === runtimeGeneration && isGatewayHealthyForBusiness(getGatewayLoad());
 if (solarQueued || Date.now() < nextSolarCheckAt || !(getAutomation().solar_auto_claim || getAutomation().solar_auto_answer) || !canRun()) return;
 solarQueued = true; nextSolarCheckAt = Date.now() + 5 * 60_000;
 void runExclusiveAutomationTask('solar_calendar', () => runWithRequestClass('farm', () => require('../services/solar-calendar-auto').runSolarAutomation(getAutomation,canRun)), {detached:true})
 .catch(() => logWarn('任务','节令自动任务未确认，请在任务中心和日历核对',{module:'task',event:'节令自动任务'})).finally(()=>{solarQueued=false;});
}
function startDailyRoutineTimer(runImmediately: boolean = true): void {
    stopDailyRoutineTimer();
    lastDailyRunDate = getSystemDateKey();
    // 登录时检查日常任务，邮箱仍遵守配置的领取时间。
    if (runImmediately) runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(() => loginReady && !automationIsPaused(), true)).catch(() => null);
    workerScheduler.setIntervalTask('daily_routine_interval', 30 * 1000, () => {
        if (!loginReady) return;
        queueFarmRewardClaims();
        queueSolarAutomation();
        const today = getSystemDateKey();
        if (today === lastDailyRunDate) {
            const email = getEmailDailyState();
            if (!email.doneToday && email.result !== 'running' && Date.now() >= email.nextCheckAt) {
                runExclusiveAutomationTask('email_claim', async () => {
                    if (loginReady && !automationIsPaused()) await checkAndClaimEmails();
                }).catch(() => null);
            }
            return;
        }
        const now = Date.now();
        if (dailyStaggerUntilMs(now) > now) {
            logDailyStaggerOnce('每日礼包与日常任务', now);
            return;
        }
        lastDailyRunDate = today;
        runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(() => loginReady && !automationIsPaused(), true)).catch(() => null);
    });
}

function applyIntervalsToRuntime(intervals: any): void {
    if (typeof intervalsToRuntimeMs === 'function') {
        Object.assign(workerConfig, intervalsToRuntimeMs(intervals));
    }
}

function stopMysteryShopTimer(): void {
    workerScheduler.clear('mystery_shop_initial');
    workerScheduler.clear('mystery_shop_interval');
    workerScheduler.clear('mystery_shop_after_save');
}


/**
 * 登录完成后的启动序列。
 *
 * 以前这里是四个错峰定时器（2s / 8s / 45s / 60s），结果每日礼包和任务要等到登录一分钟后
 * 才领，而且那时农场和好友循环已经在跑，几件事叠在一起反而把连接打满。
 * 现在改成登录动作一结束就**串行**跑完：串行意味着同一时刻只有一个业务请求在飞，
 * 既领得及时，也不会和心跳抢连接。
 */
async function runStartupSequence(canContinue: () => boolean = () => loginReady): Promise<void> {
    if (!loginReady || !canContinue()) return;

    // 这个序列跑在登录初始化的 await 链上（心跳和 ACE 此时已经启动），
    // 抛出去会被 network.ts 当成「登录初始化失败」直接掐掉连接，所以整段自己兜住异常。
    try {
        // 登录期要领的东西按 farm 班次串行跑完：邮件 / 每日分享 / 月卡 / 免费礼包 / VIP → 任务。
        await runWithRequestClass('farm', async () => {
            if (!loginReady || !canContinue() || automationIsPaused()) return;
            await runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(() => loginReady && !automationIsPaused(), true));

            if (!loginReady || !canContinue() || automationIsPaused()) return;
            try {
                await checkAndClaimTasks();
            } catch (e: any) {
                log('系统', `登录后领取任务失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
            }
        });

        if (!loginReady || !canContinue()) return;
        // 登录串行部分跑完，才挂上主循环和后续周期性定时器，避免启动期任务叠跑。
        startBusinessLoops();
    } catch (e: any) {
        log('系统', `登录启动序列执行失败: ${e.message}`, { module: 'system', event: '启动序列', result: 'error' });
    }
}

function automationIsPaused(): boolean {
    return automationPausedUntil > Date.now();
}

function scheduleAutomationResume(): void {
    workerScheduler.clear('automation_resume');
    if (!businessLoopsReady || !loginReady || !automationIsPaused()) return;
    const delay = Math.min(automationPausedUntil - Date.now(), 2_147_483_647);
    workerScheduler.setTimeoutTask('automation_resume', delay, () => {
        if (automationIsPaused()) {
            scheduleAutomationResume();
            return;
        }
        if (loginReady && businessLoopsReady) resumeBusinessLoops();
    });
}

function suspendBusinessLoops(): void {
    patrols.stop();
    stopFarmCheckLoop({ preservePetGuard: true });
    stopFriendCheckLoop();
    stopDailyRoutineTimer();
    stopMysteryShopTimer();
    workerScheduler.clear('rare_shop_interval');
    require('../services/travel-auto').stopTravelTimer(workerScheduler);
    require('../services/close-friend-auto').stopCloseFriendTimer(workerScheduler);
    require('../services/winter-wish-auto').stopWinterWishTimer(workerScheduler);
    workerScheduler.clear('pet_auto_feed');
    workerScheduler.clear('fertilizer_immediate_after_save');
    scheduleAutomationResume();
}

function resumeBusinessLoops(): void {
    startBusinessLoops();
    runExclusiveAutomationTask('daily_routines', () => runDailyRoutines(() => loginReady && !automationIsPaused(), true)).catch(() => null);
}

function startBusinessLoops(): void {
    businessLoopsReady = true;
    if (automationIsPaused()) {
        scheduleAutomationResume();
        return;
    }
    startFarmCheckLoop({ externalScheduler: true });
    startFriendCheckLoop({ externalScheduler: true });
    patrols.start();
    startDailyRoutineTimer(false);
    nextFarmRewardCheckAt = 0;
    queueFarmRewardClaims();
    startMysteryShopTimer();
    scheduleRareShop();
    require('../services/travel-auto').startTravelTimer(workerScheduler, () => loginReady && !automationIsPaused());
    require('../services/close-friend-auto').startCloseFriendTimer(workerScheduler, () => loginReady && !automationIsPaused());
    require('../services/winter-wish-auto').startWinterWishTimer(workerScheduler, () => loginReady && !automationIsPaused());
    const generation = runtimeGeneration;
    const feedPet = () => {
        const isCurrent = () => loginReady && !automationIsPaused() && generation === runtimeGeneration;
        const config = getAutomation();
        if (!isCurrent() || (!config.pet_auto_feed && !config.pet_auto_buy_food)) return;
        const { runPetAutoFeed } = require('../services/pet-auto-feed');
        return runExclusiveAutomationTask('pet_auto_feed',
            () => runWithRequestClass('farm', () => runPetAutoFeed(isCurrent)), { detached: true }).catch((error: any) => {
            logWarn('宠物', `自动喂食失败: ${error.message}`, { module: 'dog', event: '自动喂食', result: 'error' });
        });
    };
    workerScheduler.setIntervalTask('pet_auto_feed', 15 * 60 * 1000, feedPet, { runImmediately: true });
}

function runMysteryShopTick(): Promise<void> {
    if (!loginReady || automationIsPaused()) return Promise.resolve();
    const {
        isMysteryShopWatchEnabled,
        checkMysteryShopTick,
    } = require('../services/mystery-shop-auto');
    if (!isMysteryShopWatchEnabled(getAutomation())) return Promise.resolve();
    return checkMysteryShopTick().then((result: any) => {
        if (result.notifications?.length) {
            sendToMaster({ type: 'push_notify', candidates: result.notifications });
        }
    });
}

function scheduleRareShop() {
    startRareShopTimer(workerScheduler, () => loginReady && !automationIsPaused(),
        work => runExclusiveAutomationTask('rare_shop', work));
}

function startMysteryShopTimer(options: { forceReset?: boolean; afterSave?: boolean } = {}): void {
    const {
        isMysteryShopWatchEnabled,
        AUTO_BUY_CHECK_INTERVAL_MS,
    } = require('../services/mystery-shop-auto');
    if (!loginReady || !isMysteryShopWatchEnabled(getAutomation())) {
        stopMysteryShopTimer();
        return;
    }
    if (!options.forceReset && workerScheduler.has('mystery_shop_interval')) return;
    stopMysteryShopTimer();
    const initialDelayMs = options.afterSave ? 2000 : 15_000;
    workerScheduler.setTimeoutTask(options.afterSave ? 'mystery_shop_after_save' : 'mystery_shop_initial', initialDelayMs, () => {
        runExclusiveAutomationTask('mystery_shop', runMysteryShopTick).catch(() => null);
    });
    workerScheduler.setIntervalTask('mystery_shop_interval', AUTO_BUY_CHECK_INTERVAL_MS, () => {
        runExclusiveAutomationTask('mystery_shop', () => runWithRequestClass('farm', runMysteryShopTick)).catch(() => null);
    });
}

function applyRuntimeConfig(snapshot: any, syncNow: boolean = false): number {
    if (snapshot?.travelOnlinePeerGids) require('../services/travel-auto').setOnlineTravelPeers(snapshot.travelOnlinePeerGids);
    const rev = Number((snapshot || {}).__revision || 0);
    if (rev > 0 && rev < appliedConfigRevision) {
        if (syncNow) syncStatus();
        return appliedConfigRevision;
    }

    const prevAuto = getAutomation();
    const accountId = process.env.FARM_ACCOUNT_ID || '';
    if (!loginReady && snapshot && snapshot.systemServerUrl !== undefined) {
        updateRuntimeConfig({ serverUrl: String(snapshot.systemServerUrl || '') });
    }
    if (!loginReady && snapshot?.systemDeviceInfo) {
        updateRuntimeConfig({ deviceInfo: snapshot.systemDeviceInfo });
    }
    if (!loginReady && snapshot?.systemWxClientVersion !== undefined) {
        updateRuntimeConfig({ wxClientVersion: String(snapshot.systemWxClientVersion || '') });
    }
    if (!loginReady && snapshot && snapshot.systemClientVersion !== undefined) {
        updateRuntimeConfig({ clientVersion: String(snapshot.systemClientVersion || '') });
    }
    const wasPaused = automationPausedUntil !== 0 && !patrols.isRunning();
    const appliedSnapshot = applyConfigSnapshot(snapshot || {}, { persist: false, accountId });
    if (snapshot && snapshot.protectedFriendGids !== undefined) {
        try { require('../services/linked-harvest').setProtectedGids(snapshot.protectedFriendGids); } catch { /* noop */ }
    }
    automationPausedUntil = appliedSnapshot.automationPausedUntil ?? 0;
    if (loginReady && businessLoopsReady) {
        if (automationIsPaused()) {
            if (patrols.isRunning()) suspendBusinessLoops();
            else scheduleAutomationResume();
        }
        else if (wasPaused) {
            workerScheduler.clear('automation_resume');
            resumeBusinessLoops();
        }
    }
    configureEmailClaim({ hour: appliedSnapshot.emailClaimHour, accountId });
    const nextRanchAuto = getAutomation();
    const ranchChanged = Object.keys(nextRanchAuto).some(key => key.startsWith('ranch_')
        && JSON.stringify(nextRanchAuto[key]) !== JSON.stringify(prevAuto[key]));
    if (ranchChanged) ranchAutomation.resetSchedule();
    const restaurantChanged = Object.keys(nextRanchAuto).some(key => key.startsWith('restaurant_')
        && JSON.stringify(nextRanchAuto[key]) !== JSON.stringify(prevAuto[key]));
    if (restaurantChanged) restaurantAutomation.resetSchedule();
    if (rev > appliedConfigRevision) appliedConfigRevision = rev;

    // 优先使用本次下发的间隔，避免 worker 内部 store 漂移导致回退默认值
    const incomingIntervals = (snapshot && snapshot.intervals && typeof snapshot.intervals === 'object')
        ? snapshot.intervals
        : null;
    if (incomingIntervals) {
        applyIntervalsToRuntime(incomingIntervals);
    }

    if (loginReady && !automationIsPaused()) {
        refreshFarmCheckLoop(200);
        patrols.refresh();

        const hasAutomationPayload = !!(snapshot && snapshot.automation && typeof snapshot.automation === 'object');
        if (hasAutomationPayload) {
            const nextAuto = getAutomation();
            if (['farm_auto_illustrated', 'farm_auto_collection_rewards'].some(key => prevAuto[key] !== true && nextAuto[key] === true)) {
                nextFarmRewardCheckAt = 0;
                workerScheduler.setTimeoutTask('farm_reward_after_save', 1500, queueFarmRewardClaims);
            }
            if (['solar_auto_claim', 'solar_auto_answer'].some(key => prevAuto[key] !== true && nextAuto[key] === true)) {
                nextSolarCheckAt = 0;
                workerScheduler.setTimeoutTask('solar_auto_after_save', 3000, queueSolarAutomation);
            }
            if (prevAuto.daily_report !== nextAuto.daily_report
                || prevAuto.daily_report_hour !== nextAuto.daily_report_hour
                || prevAuto.activity_deadline_notify !== nextAuto.activity_deadline_notify) {
                nextNoticeAt = 0;
            }

            const prevFertilizerMode = String(prevAuto && prevAuto.fertilizer ? prevAuto.fertilizer : '').toLowerCase();
            const nextFertilizerMode = String(nextAuto && nextAuto.fertilizer ? nextAuto.fertilizer : '').toLowerCase();
            const fertilizerChanged = prevFertilizerMode !== nextFertilizerMode;
            if (fertilizerChanged && (nextFertilizerMode === 'both' || nextFertilizerMode === 'organic' || nextFertilizerMode === 'smart')) {
                workerScheduler.setTimeoutTask('fertilizer_immediate_after_save', 600, async () => {
                    if (!loginReady || automationIsPaused()) return;
                    try {
                        await runExclusiveAutomationTask('fertilizer_immediate', async () => {
                            if (!automationIsPaused()) await runFertilizerByConfig([], { skipNormal: true });
                        });
                    } catch (e: any) {
                        log('施肥', `保存配置后立即施肥失败: ${e.message}`, {
                            module: 'farm',
                            event: '施肥',
                            result: 'error',
                        });
                    }
                });
            }

            const mysteryShopAuto = require('../services/mystery-shop-auto');
            const mysteryChanged = typeof mysteryShopAuto.mysteryShopConfigChanged === 'function'
                ? mysteryShopAuto.mysteryShopConfigChanged(prevAuto, nextAuto)
                : true;
            startMysteryShopTimer({ forceReset: mysteryChanged, afterSave: mysteryChanged });
            const rareShopChanged = prevAuto.rare_shop_auto_buy !== nextAuto.rare_shop_auto_buy
                || prevAuto.rare_shop_only_uncollected !== nextAuto.rare_shop_only_uncollected
                || Number(prevAuto.rare_shop_daily_gold || 0) !== Number(nextAuto.rare_shop_daily_gold || 0);
            if (rareShopChanged) scheduleRareShop();
            const travelAuto = require('../services/travel-auto');
            const travelChanged = typeof travelAuto.travelAutoConfigChanged === 'function'
                ? travelAuto.travelAutoConfigChanged(prevAuto, nextAuto)
                : false;
            travelAuto.startTravelTimer(workerScheduler, () => loginReady && !automationIsPaused(), travelChanged);
            const closeFriendAuto = require('../services/close-friend-auto');
            closeFriendAuto.startCloseFriendTimer(
                workerScheduler,
                () => loginReady && !automationIsPaused(),
                closeFriendAuto.closeFriendAutoConfigChanged(prevAuto, nextAuto),
            );
            const winterWishAuto = require('../services/winter-wish-auto');
            if (winterWishAuto.winterWishConfigChanged(prevAuto, nextAuto)) {
                winterWishAuto.startWinterWishTimer(
                    workerScheduler,
                    () => loginReady && !automationIsPaused(),
                    { afterSave: true },
                );
            }
        }
    }

    if (syncNow) syncStatus();
    return appliedConfigRevision;
}

let wxIdentityReply: ((accepted: boolean) => void) | undefined;

function verifyWxIdentity(): Promise<boolean> {
    if (!process.send && !parentPort) return Promise.resolve(true);
    return new Promise(resolve => {
        const timer = setTimeout(() => wxIdentityReply?.(false), 8000);
        wxIdentityReply = accepted => {
            clearTimeout(timer);
            wxIdentityReply = undefined;
            resolve(accepted);
        };
        sendToMaster({ type: 'wx_identity', gid: getUserState().gid });
    });
}

// 接收主进程指令
onMasterMessage(async (msg: any) => {
    try {
        if (msg.type === 'start') {
            process.env.FARM_SESSION_EPOCH = String(msg.sessionEpoch || '');
            await startBot(msg.config);
        } else if (msg.type === 'stop' || msg.type === 'detach') {
            await stopBot(msg.type === 'detach');
        } else if (msg.type === 'wx_identity_result') {
            wxIdentityReply?.(msg.accepted === true);
        } else if (msg.type === 'api_call') {
            handleApiCall(msg);
        } else if (msg.type === 'linked_harvest_ready') {
            const { onLinkedHarvestReady } = require('../services/linked-steal-runner');
            const friendApi = require('../services/friend/api');
            await onLinkedHarvestReady(msg, {
                accountId: String(process.env.FARM_ACCOUNT_ID || ''),
                getGid: () => Number(getUserState()?.gid) || 0,
                isAlive: () => Boolean(loginReady && isRunning),
                getAutomation,
                enterFriendFarm: (gid: number) => friendApi.enterFriendFarm(gid),
                leaveFriendFarm: (gid: number) => friendApi.leaveFriendFarm(gid),
                stealHarvest: (gid: number, landIds: number[]) => friendApi.stealHarvest(gid, landIds),
                log,
                logWarn,
                sendToMaster,
            });
        } else if (msg.type === 'linked_harvest_actor') {
            const linked = require('../services/linked-harvest');
            linked.rememberProtectedGid(msg?.mainGid);
            const accepted = linked.linkedHarvest.acceptActor(
                String(process.env.FARM_ACCOUNT_ID || ''),
                Number(getUserState()?.gid) || 0,
                msg,
                (reason: string) => log('账号联动', `大号偷取回执未采纳：${reason}`, {
                    module: 'friend', event: '联动回执', result: 'rejected',
                    accountId: String(process.env.FARM_ACCOUNT_ID || ''),
                    linkId: String(msg?.linkId || ''),
                    landIds: Array.isArray(msg?.landIds) ? msg.landIds : [],
                }),
            );
            if (accepted) {
                log('账号联动', `已采纳大号偷取回执（${Array.isArray(msg?.landIds) ? msg.landIds.length : 0} 块）`, {
                    module: 'friend', event: '联动回执', result: 'ok',
                    accountId: String(process.env.FARM_ACCOUNT_ID || ''),
                    landIds: Array.isArray(msg?.landIds) ? msg.landIds : [],
                });
            }
        } else if (msg.type === 'config_sync') {
            applyRuntimeConfig(msg.config || {}, true);
        } else if (msg.type === 'travel_online_peers') {
            require('../services/travel-auto').setOnlineTravelPeers(msg.gids);
        } else if (msg.type === 'reload_config') {
            if (typeof loadConfigs === 'function') loadConfigs();
        }
    } catch (e: any) {
        sendToMaster({
            type: 'error',
            error: {
                message: String(e?.message || e || 'Worker error'),
                code: e?.code,
                errorMessage: e?.errorMessage ?? e?.error_message,
                name: String(e?.name || 'Error'),
            },
        });
    }
});

async function startBot(config: any): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    shutdownStarted = false;
    runtimeGeneration += 1;

    const { code, platform, systemServerUrl, systemClientVersion, systemWxClientVersion, systemDeviceInfo } = config;
    ranchAccountKey = String(config.accountKey || config.accountId || '');
    configureAccountLedger(String(config.accountKey || ''));

    if (systemServerUrl !== undefined) updateRuntimeConfig({ serverUrl: String(systemServerUrl || '') });
    if (systemDeviceInfo) updateRuntimeConfig({ deviceInfo: systemDeviceInfo });
    if (systemWxClientVersion !== undefined) updateRuntimeConfig({ wxClientVersion: String(systemWxClientVersion || '') });
    if (systemClientVersion !== undefined) updateRuntimeConfig({ clientVersion: String(systemClientVersion || '') });
    CONFIG.platform = platform || 'qq';
    // 注意：间隔配置由 applyIntervalsToRuntime 统一处理，不要在这里覆盖

    await loadProto();

    log('系统', '正在连接服务器...');

    // 加载保存的配置
    applyRuntimeConfig(getConfigSnapshot(), false);

    initStatusBar();
    setStatusPlatform(CONFIG.platform);

    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    onWsError = (payload: any) => {
        if ((Number(payload?.code) || 0) !== 400) return;
        const now = Date.now();
        if (now - wsErrorHandledAt < 4000) return;
        wsErrorHandledAt = now;
        log('系统', '连接被拒绝，可能需要更新 Code');
        sendToMaster({
            type: 'ws_error',
            code: 400,
            message: payload?.message || '',
        });
        if (isRunning) {
            handleTerminalDisconnect({
                source: 'ws_error',
                code: 400,
                reason: payload?.message || '连接被拒绝',
                phase: 'connecting',
            });
        }
    };
    networkEvents.on('ws_error', onWsError);

    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
    }
    onDisconnected = (payload: any) => {
        handleTerminalDisconnect(payload);
    };
    networkEvents.on('disconnected', onDisconnected);
    networkEvents.on('kickout', onKickout);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.on('ranchBookReward', onRanchBookReward);
    networkEvents.on('illustratedRewardRedDot', onFarmRewardRedDot);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    networkEvents.on('ranchFacilitiesChanged', onRanchFacilitiesChanged);

    const generation = runtimeGeneration;
    const canContinueLogin = (): boolean => isRunning && !shutdownStarted && generation === runtimeGeneration;
    let verifyingIdentity = false;
    const onLoginSuccess = async (): Promise<void> => {
        if (!canContinueLogin() || loginReady || verifyingIdentity) return;
        if (config.platform === 'wx') {
            verifyingIdentity = true;
            const verified = await verifyWxIdentity();
            verifyingIdentity = false;
            if (!canContinueLogin()) return;
            if (!verified) { await stopBot(); return; }
        }
        loginReady = true;
        ranchAutomation.resetSchedule();
        if (onSellGain) {
            networkEvents.off('sell', onSellGain);
        }
        onSellGain = (deltaGold: any) => {
            const delta = Number(deltaGold || 0);
            if (!Number.isFinite(delta) || delta <= 0) return;
            recordOperation('sell', 1);
        };
        networkEvents.on('sell', onSellGain);

        if (onFarmHarvested) {
            networkEvents.off('farmHarvested', onFarmHarvested);
        }
        onFarmHarvested = async () => {
            if (harvestSellRunning || automationIsPaused()) return;
            if (!getAutomation().sell) return;
            harvestSellRunning = true;
            try {
                await runExclusiveAutomationTask('harvest_sell', async () => {
                    if (!automationIsPaused()) await sellAllFruits();
                });
            } catch (e: any) {
                log('仓库', `收获后自动出售失败: ${e.message}`, { module: 'warehouse', event: '收获后出售', result: 'error' });
            } finally {
                harvestSellRunning = false;
            }
        };
        networkEvents.on('farmHarvested', onFarmHarvested);

        networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.on('ranchMarketStockReady', wakeRanchMarketExchange);
        networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
        networkEvents.on('ranchMarketVisitChanged', onRanchMarketVisitChanged);

        if (onDogSkillGiftPending) {
            networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        }
        onDogSkillGiftPending = (count: any) => {
            const pendingCount = Math.max(0, toNum(count));
            if (pendingCount <= 0 || !loginReady || automationIsPaused()) return;
            runExclusiveAutomationTask('dog_skill_gifts', async () => {
                if (!automationIsPaused()) await checkAndClaimDogSkillGifts(pendingCount);
            }).catch(() => null);
        };
        networkEvents.on('dogSkillGiftPending', onDogSkillGiftPending);

        try {
            await runExclusiveAutomationTask('activity_windows_refresh', refreshActivityWindows);
        } catch (e: any) {
            logWarn('仓库', `活动时间初始化失败: ${e?.message || e}`);
        }
        if (!canContinueLogin()) return;

        // 登录后用同一次背包读取初始化货币与牧场经验基线。
        let ranchExp: number | undefined;
        try {
            const bagReply = await runExclusiveAutomationTask('login_bag_init', getBag);
            const items = getBagItems(bagReply);
            let coupon = 0;
            let goldBean = 0;
            for (const it of (items || [])) {
                const id = toNum(it && it.id);
                if (id === 1002) {
                    coupon = toNum(it.count);
                } else if (id === 1005) {
                    goldBean = toNum(it.count);
                } else if (id === 1102) {
                    ranchExp = toNum(it.count);
                }
            }
            const state = getUserState();
            state.coupon = Math.max(0, coupon);
            state.goldBean = Math.max(0, goldBean);
        } catch {
            // ignore
        }
        // 登录成功后，以当前金币/经验/点券作为统计基线，并清空会话增量
        const latest = getUserState();
        const accountId = process.env.FARM_ACCOUNT_ID || '';
        initStatsWithPersistence(accountId, Number(latest.gold || 0), Number(latest.exp || 0), Number(latest.coupon || 0));
        if (!canContinueLogin()) return;
        require('../services/ranch/experience').beginRanchExperience(ranchExp);
        if (config.sessionId) {
            startBusinessLoops();
            syncStatus();
            await activateHostedSession();
            return;
        }
        resetSessionGains();
        await activateHostedSession();

        // 登录成功后启动各模块
        await runExclusiveAutomationTask('invite_codes', async () => {
            if (!automationIsPaused()) await processInviteCodes();
        });
        if (!canContinueLogin()) return;
        if (!automationIsPaused() && getAutomation().fertilizer_gift) {
            await runExclusiveAutomationTask('fertilizer_gifts_login', async () => {
                if (!automationIsPaused()) await openFertilizerGiftPacksSilently();
            }).catch(() => null);
            if (!canContinueLogin()) return;
        }

        if (!canContinueLogin()) return;
        // 立即发送一次状态，再串行跑启动序列（不阻塞状态上报）
        syncStatus();
        await runExclusiveAutomationTask('startup_sequence', () => runStartupSequence(canContinueLogin));
    };

    configureHostedSession(config);
    connect(code, onLoginSuccess);

    // 启动定时状态同步
    workerScheduler.setIntervalTask('status_sync', 3000, syncStatus, { preventOverlap: true });
}

function detachRuntimeListeners(): void {
    networkEvents.off('illustratedRewardRedDot', onFarmRewardRedDot);
    networkEvents.off('kickout', onKickout);
    if (onDisconnected) {
        networkEvents.off('disconnected', onDisconnected);
        onDisconnected = null;
    }
    if (onWsError) {
        networkEvents.off('ws_error', onWsError);
        onWsError = null;
    }
    if (onSellGain) {
        networkEvents.off('sell', onSellGain);
        onSellGain = null;
    }
    if (onFarmHarvested) {
        networkEvents.off('farmHarvested', onFarmHarvested);
        onFarmHarvested = null;
    }
    networkEvents.off('ranchMarketStockReady', wakeRanchMarketExchange);
    networkEvents.off('ranchMarketVisitChanged', onRanchMarketVisitChanged);
    networkEvents.off('ranchBookReward', onRanchBookReward);
    networkEvents.off('ranchFacilitiesChanged', onRanchFacilitiesChanged);
    if (onDogSkillGiftPending) {
        networkEvents.off('dogSkillGiftPending', onDogSkillGiftPending);
        onDogSkillGiftPending = null;
    }
}

function quiesceBot(reason: string, detach = false): void | Promise<void> {
    shutdownStarted = true;
    farmRewardTask = null;
    runtimeGeneration += 1;
    isRunning = false;
    loginReady = false;
    businessLoopsReady = false;
    patrols.stop();
    stopFarmCheckLoop();
    stopFriendCheckLoop();
    stopDailyRoutineTimer();
    cleanupTaskSystem();
    workerScheduler.clearAll();
    detachRuntimeListeners();
    const done = detach ? detachHostedSession() : cleanup(reason);
    syncStatus(true);
    return done;
}

if (process.send) process.once('disconnect', () => { void stopBot(true); });

async function stopBot(detach = false): Promise<void> {
    if (!shutdownStarted) {
        saveStats();
        try { await quiesceBot(detach ? '后端更新' : '主动停止', detach); }
        finally { exitWorker(0); }
        return;
    }
    exitWorker(0);
}

function handleTerminalDisconnect(payload: any): void {
    if (shutdownStarted) return;
    const source = String(payload?.source || 'ws_close');
    const code = Number(payload?.code) || 0;
    const reason = String(payload?.reason || '连接已断开');
    const phase = String(payload?.phase || 'unknown');
    log('系统', `连接已断开，不再使用旧 Code 重连 (source=${source}, code=${code}, phase=${phase})`, {
        source, disconnectCode: code, reason, phase, diagnostics: payload?.diagnostics || null,
    });
    saveStats();
    void Promise.resolve(quiesceBot(`连接断开: ${source}`, true)).catch((err: Error) => logWarn('连接', err.message));
    sendToMaster({
        type: 'account_disconnected',
        source,
        code,
        reason,
        phase,
        connectionId: Number(payload?.connectionId) || 0,
        diagnostics: payload?.diagnostics || null,
        at: Number(payload?.at) || Date.now(),
    });
    setTimeout(exitWorker, 300, 0);
}

function onKickout(payload: any): void {
    if (shutdownStarted) return;
    const reason = payload && payload.reason ? payload.reason : '未知';
    const reasonCode = Number(payload?.reasonCode) || 0;
    const diagnostics = payload?.diagnostics || null;
    log('系统', `检测到踢下线，准备自动停止账号。原因: ${reason} (${reasonCode})`, { reasonCode, diagnostics });
    saveStats();
    void Promise.resolve(quiesceBot(`踢下线: ${reason}`)).catch((err: Error) => logWarn('连接', err.message));
    sendToMaster({ type: 'account_kicked', reason, reasonCode, diagnostics });
    setTimeout(exitWorker, 300, 0);
}

// 处理来自 Admin 面板的直接调用请求 (如: 购买种子、开关设置等)
const taskJournal = require('../models/task-journal');
taskJournal.recoverInterruptedTasks(process.env.FARM_ACCOUNT_ID || '');
const dispatchWorkerRpc = typeof createWorkerRpcDispatcher === 'function'
    ? createWorkerRpcDispatcher({
        accountId: () => process.env.FARM_ACCOUNT_ID || '',
        isConnected: () => isRunning && !shutdownStarted && loginReady,
        isLoginReady: () => loginReady && !shutdownStarted,
        applyRuntimeConfig,
        persistRoutineSnapshot,
    })
    : null;

async function handleApiCall(msg: any): Promise<void> {
    const { id, method, args } = msg;
    if (!dispatchWorkerRpc) {
        sendToMaster({ type: 'api_response', id, result: null, error: 'RPC dispatcher unavailable' });
        return;
    }
    const { result, error } = await dispatchWorkerRpc(method, args);
    sendToMaster({ type: 'api_response', id, result, error });
}

let nextRoutineSnapshotAt = 0;
async function persistRoutineSnapshot(): Promise<void> {
    if (!loginReady || !process.env.FARM_ACCOUNT_ID) return;
    await persistDailyRoutineSnapshot(process.env.FARM_ACCOUNT_ID);
}

function pollRoutineSideEffects(connected: boolean, fullStats: any): void {
    if (!connected) return;
    const now = Date.now();
    if (!noticeQueued && now >= nextNoticeAt && (getAutomation().daily_report || getAutomation().activity_deadline_notify)) {
        noticeQueued = true;
        nextNoticeAt = now + 10 * 60_000;
        const generation = runtimeGeneration;
        void require('../services/routine-notices').buildRoutineNotices(getAutomation(), fullStats)
            .then((candidates: any[]) => {
                if (!loginReady || generation !== runtimeGeneration) return;
                const options = getAutomation();
                for (const candidate of candidates) {
                    if (candidate.type === 'dailyReport' && !options.daily_report) continue;
                    if (candidate.type === 'activityDeadline' && !options.activity_deadline_notify) continue;
                    sendToMaster({ type: 'push_notify', candidates: [candidate] });
                }
            })
            .catch(() => {})
            .finally(() => { noticeQueued = false; });
    }
    if (now >= nextRoutineSnapshotAt) {
        nextRoutineSnapshotAt = now + 30_000;
        void persistRoutineSnapshot().catch(() => logWarn('任务', '日常任务状态保存失败，请检查本地数据库', { module: 'task', event: '任务状态保存' }));
    }
}

function syncStatus(force: boolean = false): void {
    if (!process.send && !parentPort) return;

    const userState = getUserState();
    const ws = getWs();
    const connected = !!(loginReady && ws && ws.readyState === 1);

    let expProgress: any = null;
    const level = (userState.level ?? statusData.level ?? 0);
    const exp = (userState.exp ?? statusData.exp ?? 0);

    if (level > 0 && exp >= 0) {
        expProgress = getLevelExpProgress(level, exp);
    }

    const limits = require('../services/friend').getOperationLimits();
    const fullStats = require('../services/stats').getStats(statusData, userState, connected, limits);
    const nowMs = Date.now();
    const { farmAt, friendAt } = patrols.deadlines();
    const farmRemainSec = Math.max(0, Math.ceil((Number(farmAt || 0) - nowMs) / 1000));
    const friendDeadline = friendAt;
    const friendRemainSec = Number.isFinite(friendDeadline) ? Math.max(0, Math.ceil((friendDeadline - nowMs) / 1000)) : 0;
    const quietHours = require('../utils/quiet-hours');
    const friendQuiet = typeof quietHours.inFriendQuietHours === 'function' ? !!quietHours.inFriendQuietHours() : false;
    const farmQuiet = typeof quietHours.inFarmQuietHours === 'function' ? !!quietHours.inFarmQuietHours() : false;
    fullStats.nextChecks = {
        farmRemainSec,
        helpRemainSec: friendRemainSec,
        stealRemainSec: friendRemainSec,
        friendRemainSec,
        farmQuiet,
        friendQuiet,
        helpQuiet: friendQuiet,
        stealQuiet: friendQuiet,
    };

    fullStats.ranchNextChecks = connected ? patrols.ranchStatus() : null;
    fullStats.restaurantNextChecks = connected ? patrols.restaurantStatus() : null;
    fullStats.automation = getAutomation();
    const paused = automationIsPaused();
    fullStats.automationPausedUntil = paused ? automationPausedUntil : 0;
    fullStats.preferredSeed = getPreferredSeed();
    fullStats.levelProgress = expProgress;
    const levelForecastService = require('../services/level-forecast');
    fullStats.levelForecast = levelForecastService.getLevelForecast(
        userState, expProgress, fullStats, fullStats.automation, farmQuiet,
    );
    fullStats.farmRate = levelForecastService.getTheoreticalFarmRate(userState);
    pollRoutineSideEffects(connected, fullStats);
    fullStats.configRevision = appliedConfigRevision;
    if (!force && require('../models/runtime-preferences').readRuntimePreferences().lowMemory && Date.now() - lastStatusSentAt < 30_000) return;
    const hash = JSON.stringify(fullStats);
    const now = Date.now();
    if (force || hash !== lastStatusHash || now - lastStatusSentAt > 8000) {
        lastStatusHash = hash;
        lastStatusSentAt = now;
        sendToMaster({ type: 'status_sync', data: fullStats });
    }
}
