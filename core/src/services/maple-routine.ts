const store = require('../models/store');
const { runExclusiveAutomationTask } = require('./automation-lock');
const { isGatewayHealthyForBusiness, isGatewayYieldError } = require('../utils/low-priority-gate');
const network = require('../utils/network');
const { runWithRequestClass } = require('../utils/request-context');
const { getSystemDateKey, log, logWarn } = require('../utils/utils');

export const MAPLE_AUTOMATION_KEYS = [
    'maple_auto_share',
    'maple_auto_claim_seeds',
    'maple_auto_claim_commission',
] as const;

export interface MapleRoutineLifecycle {
    isReady: () => boolean;
    isPaused: () => boolean;
    generation: () => number;
}

export interface MapleTaskRuntimeState {
    lastStartedAt: number;
    lastFinishedAt: number;
    lastSuccessAt: number;
    lastResult: 'pending' | 'confirmed' | 'deferred' | 'failed';
    reasons: string[];
}

export function createMapleRoutineCoordinator(lifecycle: MapleRoutineLifecycle) {
    let lastMapleShareDate = '';
    let mapleDiagnosticDate = '';
    const mapleReportedReasons = new Set<string>();
    let nextMapleShareCheckAt = 0;
    let mapleShareQueued = false;
    const status: MapleTaskRuntimeState = {
        lastStartedAt: 0,
        lastFinishedAt: 0,
        lastSuccessAt: 0,
        lastResult: 'pending',
        reasons: [],
    };

    function queue(): Promise<void> {
        const day = getSystemDateKey();
        const auto = store.getAutomation();
        const share = auto.maple_auto_share === true;
        const claimSeeds = auto.maple_auto_claim_seeds === true;
        const claimCommission = auto.maple_auto_claim_commission === true;
        if (!lifecycle.isReady() || lifecycle.isPaused() || (!share && !claimSeeds && !claimCommission)
            || mapleShareQueued || (lastMapleShareDate === day && !claimCommission) || Date.now() < nextMapleShareCheckAt
            || !isGatewayHealthyForBusiness(network.getGatewayLoad())) return Promise.resolve();

        mapleShareQueued = true;
        nextMapleShareCheckAt = Date.now() + 5 * 60 * 1000;
        if (mapleDiagnosticDate !== day) {
            mapleDiagnosticDate = day;
            mapleReportedReasons.clear();
        }
        const generation = lifecycle.generation();
        const canRun = () => lifecycle.isReady() && !lifecycle.isPaused() && generation === lifecycle.generation()
            && (store.getAutomation().maple_auto_share === true) === share
            && (store.getAutomation().maple_auto_claim_seeds === true) === claimSeeds
            && (store.getAutomation().maple_auto_claim_commission === true) === claimCommission
            && isGatewayHealthyForBusiness(network.getGatewayLoad()) && getSystemDateKey() === day;

        return runExclusiveAutomationTask('maple_daily_share', async () => {
            if (generation !== lifecycle.generation()) return;
            status.lastStartedAt = Date.now();
            const reasons: string[] = [];
            let success = false;
            const done = await runWithRequestClass('farm',
                () => require('./activity-center').runMapleMarketAutoShare(
                    canRun, { share, claimSeeds, claimCommission }, (reason: string, confirmed: boolean) => {
                        reasons.push(reason);
                        success ||= confirmed === true;
                    },
                ));
            if (done && canRun()) lastMapleShareDate = day;
            else if (!canRun() && generation === lifecycle.generation()) nextMapleShareCheckAt = Date.now() + 30_000;
            if (generation !== lifecycle.generation()) return;
            status.lastFinishedAt = Date.now();
            if (success) status.lastSuccessAt = status.lastFinishedAt;
            status.lastResult = success ? 'confirmed' : 'deferred';
            status.reasons = reasons;
            const nextCheckAt = done && !claimCommission ? null : nextMapleShareCheckAt;
            for (const reason of reasons) {
                if (mapleReportedReasons.has(reason)) continue;
                mapleReportedReasons.add(reason);
                log('任务', `以薯换福自动任务：${reason}`, { module: 'task', event: '以薯换福自动任务', nextCheckAt });
            }
        }, { detached: true }).catch((error: Error) => {
            if (generation !== lifecycle.generation()) return;
            const gatewayDeferred = isGatewayYieldError(error) || /会话宿主连接已关闭/.test(error.message);
            if (gatewayDeferred) {
                // 下一轮仍先查询服务端的当日分享状态。回执丢失时也不会直接重发操作。
                nextMapleShareCheckAt = Date.now() + 30_000;
            }
            status.lastFinishedAt = Date.now();
            status.lastResult = gatewayDeferred ? 'deferred' : 'failed';
            status.reasons = [gatewayDeferred ? '等待游戏连接恢复' : '请求失败，请查看活动日志'];
            logWarn('任务', `以薯换福自动任务未完成：${error.message}`, { module: 'task', event: '以薯换福自动任务', nextCheckAt: nextMapleShareCheckAt });
        }).finally(() => {
            mapleShareQueued = false;
        });
    }

    function resetNextCheck(): void {
        nextMapleShareCheckAt = 0;
    }

    function onAutomationUpdated(prevAuto: Record<string, any>, nextAuto: Record<string, any>): void {
        if (MAPLE_AUTOMATION_KEYS.some(key => prevAuto[key] !== true && nextAuto[key] === true)) {
            lastMapleShareDate = '';
            mapleReportedReasons.clear();
            nextMapleShareCheckAt = 0;
            queue();
        }
    }

    function projectStatus(input: {
        connected: boolean;
        paused: boolean;
        pausedUntil: number;
        automation: Record<string, any>;
    }) {
        const enabled = MAPLE_AUTOMATION_KEYS.some(key => input.automation[key] === true);
        const doneToday = lastMapleShareDate === getSystemDateKey() && input.automation.maple_auto_claim_commission !== true;
        return {
            ...status,
            state: !input.connected ? 'offline'
                : !enabled ? 'disabled'
                    : input.paused ? 'paused'
                        : mapleShareQueued ? 'running'
                            : doneToday ? 'done' : 'waiting',
            nextCheckAt: !input.connected || !enabled ? null
                : input.paused ? input.pausedUntil
                    : doneToday || !nextMapleShareCheckAt ? null : nextMapleShareCheckAt,
        };
    }

    return {
        queue,
        resetNextCheck,
        onAutomationUpdated,
        projectStatus,
    };
}
