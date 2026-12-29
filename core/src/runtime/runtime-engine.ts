import { YybScanReconnect } from './yyb-scan-reconnect';
import { ADMIN_OWNER_ID, panelUsers } from '../models/panel-users';
import { canUseGamePlatform } from '../config/game-platforms';
import type { Account } from '../types/account';
export {};
const { fork } = require('node:child_process');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const store = require('../models/store');
const { updateRuntimeConfig } = require('../config/config');
const { sendPushooMessage } = require('../services/push');
const { createDataProvider } = require('./data-provider');
const { createReloginReminderService } = require('./relogin-reminder');
const { createLedgerPushService } = require('../services/ledger-push');
const { createRuntimeState } = require('./runtime-state');
const { createWorkerManager } = require('./worker-manager');

const { accountSessionKey, listHostedSessions, findAccountSession } = require('../session/ipc');

const OPERATION_KEYS = ['harvest', 'farming', 'fertilize', 'plant', 'steal', 'helpFarming', 'taskClaim', 'sell', 'upgrade'];

interface RuntimeEngineOptions {
    processRef?: any;
    mainEntryPath?: string;
    workerScriptPath?: string;
    runtimeMode?: string;
    onStatusSync?: (accountId: string, status: any, accountName?: string) => void;
    onLog?: (entry: any, accountId?: string, accountName?: string) => void;
    onAccountLog?: (entry: any) => void;
    startAdminServer?: (dataProvider: any) => void;
}

function createRuntimeEngine(options: RuntimeEngineOptions = {}) {
    const processRef = options.processRef || process;
    // Detect if running from source (tsx) or compiled (node)
    const isRunningFromSource = __dirname.includes(`${path.sep}src${path.sep}`);
    const fileExt = isRunningFromSource ? '.ts' : '.js';
    const mainEntryPath = options.mainEntryPath || path.join(__dirname, `../../client${fileExt}`);
    const workerScriptPath = options.workerScriptPath || path.join(__dirname, `../core/worker${fileExt}`);
    const runtimeMode = String(options.runtimeMode || processRef.env.FARM_RUNTIME_MODE || 'thread').toLowerCase();
    const onStatusSync = typeof options.onStatusSync === 'function' ? options.onStatusSync : null;
    const onLog = typeof options.onLog === 'function' ? options.onLog : null;
    const onAccountLog = typeof options.onAccountLog === 'function' ? options.onAccountLog : null;
    const startAdminServer = typeof options.startAdminServer === 'function' ? options.startAdminServer : null;

    const runtimeState = createRuntimeState({
        store,
        operationKeys: OPERATION_KEYS,
    });
    const {
        workers,
        globalLogs: GLOBAL_LOGS,
        accountLogs: ACCOUNT_LOGS,
        runtimeEvents,
        nextConfigRevision,
        buildConfigSnapshotForAccount,
        log,
        addAccountLog,
        normalizeStatusForPanel,
        buildDefaultStatus,
        filterLogs,
    } = runtimeState;

    const reloginReminder = createReloginReminderService({
        store,
        sendPushooMessage,
        log,
    });

    const {
        getOfflineAutoDeleteMs,
        triggerOfflineReminder,
        sendConfiguredPush,
        notifyRanchAdBenefit,
    } = reloginReminder;

    const ledgerPush = createLedgerPushService({
        store,
        sendConfiguredPush,
    });

    let yybScan: YybScanReconnect;
    let entitlementTimer: ReturnType<typeof setInterval> | null = null;
    const pendingEntitlementStops = new Set<string>();
    const retryEntitlementStops = new Set<string>();
    const confirmedEntitlementStops = new Set<string>();
    const pendingHostedStarts = new Map<string, symbol>();
    const lookupAccount = (id: string): Account | undefined =>
        store.getAccounts().accounts.find((account: Account) => account.id === id);

    function ownerIsActive(user: ReturnType<typeof panelUsers.get>, now = Date.now()): boolean {
        return !!user && user.enabled && (user.expiresAt === null || user.expiresAt > now);
    }

    function canStartGameWorker(account: Account): boolean {
        try {
            const current = lookupAccount(String(account?.id || ''));
            if (!current || current.createdAt !== account.createdAt || pendingEntitlementStops.has(String(account.id))
                || (retryEntitlementStops.size > 0 && retryEntitlementStops.has(accountSessionKey(current)))) return false;
            const user = current.ownerId && current.ownerId !== ADMIN_OWNER_ID ? panelUsers.get(current.ownerId) : null;
            return !current.ownerId || current.ownerId === ADMIN_OWNER_ID || (ownerIsActive(user) && canUseGamePlatform(user, current.platform));
        } catch {
            return false;
        }
    }

    const ENTITLEMENT_BASE_INTERVAL_MS = 5000;
    const ENTITLEMENT_MAX_BACKOFF_MS = 60_000;
    let entitlementFailureCount = 0;
    let entitlementTimerActive = false;

    function formatErrorCause(error: unknown): string {
        const err = error as any;
        const cause = err?.cause;
        const causeMsg = cause ? String(cause?.message || cause) : '';
        const baseMsg = String(err?.message || error || '未知错误');
        return causeMsg && causeMsg !== baseMsg ? `${baseMsg} (${causeMsg})` : baseMsg;
    }

    function scheduleNextEntitlementRecheck(): void {
        if (!entitlementTimerActive) return;
        if (entitlementTimer) clearTimeout(entitlementTimer);
        const delayMs = entitlementFailureCount > 0
            ? Math.min(ENTITLEMENT_MAX_BACKOFF_MS, ENTITLEMENT_BASE_INTERVAL_MS * (2 ** Math.min(entitlementFailureCount, 4)))
            : ENTITLEMENT_BASE_INTERVAL_MS;
        entitlementTimer = setTimeout(() => {
            entitlementTimer = null;
            recheckPanelEntitlements();
            scheduleNextEntitlementRecheck();
        }, delayMs);
        entitlementTimer.unref?.();
    }

    function recheckPanelEntitlements(): void {
        let accounts: Account[];
        let users: Map<string, ReturnType<typeof panelUsers.get>>;
        try {
            accounts = store.getAccounts().accounts;
            users = accounts.some(account => account.ownerId && account.ownerId !== ADMIN_OWNER_ID)
                ? new Map(panelUsers.list().map(user => [user.id, user]))
                : new Map();
            entitlementFailureCount = 0;
        } catch (error) {
            entitlementFailureCount = Math.min(entitlementFailureCount + 1, 8);
            const nextDelaySec = Math.round(Math.min(ENTITLEMENT_MAX_BACKOFF_MS, ENTITLEMENT_BASE_INTERVAL_MS * (2 ** Math.min(entitlementFailureCount, 4))) / 1000);
            log('系统', `暂时无法检查用户有效期（${formatErrorCause(error)}），将在 ${nextDelaySec} 秒后重试`);
            return;
        }

        const now = Date.now();
        const existingKeys = new Set(accounts.map(account => accountSessionKey(account)));
        for (const key of retryEntitlementStops) if (!existingKeys.has(key)) retryEntitlementStops.delete(key);
        for (const key of confirmedEntitlementStops) if (!existingKeys.has(key)) confirmedEntitlementStops.delete(key);
        for (const account of accounts) {
            const key = accountSessionKey(account);
            const user = account.ownerId ? users.get(account.ownerId) : null;
            const ownerActive = !account.ownerId || account.ownerId === ADMIN_OWNER_ID || (ownerIsActive(user ?? null, now) && canUseGamePlatform(user, account.platform));
            if (ownerActive) confirmedEntitlementStops.delete(key);
            if (ownerActive && !retryEntitlementStops.has(key)) continue;
            cancelPendingStart(account.id);
            if (pendingEntitlementStops.has(account.id)) continue;
            const worker = workers[account.id];
            // A hosted game connection can outlive its panel worker. Stop it once per inactive period.
            const hostedStopRequired = processRef.env.FARM_SESSION_SOCKET && !confirmedEntitlementStops.has(key);
            if (!hostedStopRequired && !retryEntitlementStops.has(key) && (!worker || worker.stopping)) continue;

            pendingEntitlementStops.add(account.id);
            void rawStopAccountWorker(account).then(() => {
                retryEntitlementStops.delete(key);
                confirmedEntitlementStops.add(key);
                addAccountLog('owner_inactive', '归属用户已到期或停用，挂机已停止', account.id, account.name);
            }).catch(() => {
                retryEntitlementStops.add(key);
                log('系统', '未能停止已到期或停用用户的挂机，将再次尝试', { accountId: account.id });
            }).finally(() => pendingEntitlementStops.delete(account.id));
        }
    }

    function stopEntitlementTimer(): void {
        entitlementTimerActive = false;
        if (entitlementTimer) clearTimeout(entitlementTimer);
        entitlementTimer = null;
    }
    const { startWorker: rawStartWorker, stopWorker: rawStopWorker, restartWorker: rawRestartWorker, callWorkerApi, waitForWxIdentity, startAccountWorker: rawStartAccountWorker, stopAccountWorker: rawStopAccountWorker, detachAllWorkers: rawDetachAllWorkers } = createWorkerManager({
        fork,
        WorkerThread: Worker,
        runtimeMode,
        processRef,
        mainEntryPath,
        workerScriptPath,
        workers,
        globalLogs: GLOBAL_LOGS,
        log,
        addAccountLog,
        normalizeStatusForPanel,
        buildConfigSnapshotForAccount,
        getOfflineAutoDeleteMs,
        triggerOfflineReminder,
        sendConfiguredPush,
        notifyRanchAdBenefit,
        addOrUpdateAccount: store.addOrUpdateAccount,
        deleteAccount: store.deleteAccount,
        canStartAccount: canStartGameWorker,
        verifyWxIdentity: (id, gid) => {
            const account = lookupAccount(id);
            if (!account || account.platform !== 'wx' || !canStartGameWorker(account)) return false;
            const sameRole = (store.getAccounts().accounts as Account[]).find(other => other.id !== id && other.platform === 'wx' && other.gameGid === gid);
            if (sameRole || (account.gameGid && account.gameGid !== gid)) {
                const ownerMatches = sameRole?.ownerId === account.ownerId;
                const note = sameRole
                    ? ownerMatches ? '该微信游戏角色已有账号记录，请在原账号重新扫码' : '该微信游戏角色已绑定到其他面板账号'
                    : '扫码登录的微信游戏角色与原账号不一致';
                addAccountLog('wx_identity_rejected', note, ownerMatches ? sameRole!.id : id, ownerMatches ? sameRole!.name : account.name);
                if (account.pendingWxIdentity && sameRole) store.deleteAccount(id);
                return false;
            }
            if (account.gameGid !== gid || account.pendingWxIdentity) {
                store.addOrUpdateAccount({ id, gameGid: gid, pendingWxIdentity: false });
            }
            return true;
        },
        isYybScan: (id: string) => yybScan?.owns(id) || false,
        onDisconnect: (id: string, reason: any) => yybScan?.disconnected(id, reason) || false,
        onOnline: (id: string) => yybScan?.online(id),
        onWorkerExit: (id: string) => yybScan?.idle(id),
        onStatusSync: (accountId: string, status: any, accountName?: string) => {
            runtimeEvents.emit('status', { accountId, status, accountName });
            if (onStatusSync) onStatusSync(accountId, status, accountName);
        },
        onWorkerLog: (entry: any, accountId: string, accountName?: string) => {
            runtimeEvents.emit('worker_log', { entry, accountId, accountName });
            if (onLog) onLog(entry, accountId, accountName);
        },
    });
    yybScan = new YybScanReconnect({
        getAccount: lookupAccount,
        canReconnect: (id: string) => {
            try {
                const account = lookupAccount(id);
                return !!account && canStartGameWorker(account);
            } catch {
                return false;
            }
        },
        hasWorker: (id: string) => !!workers[id],
        isOnline: (id: string) => !!workers[id]?.status?.connection?.connected && !workers[id]?.stopping,
        isConnecting: (id: string) => !!workers[id] && !workers[id].stopping && !workers[id].terminalHandled,
        startWorker: rawStartWorker,
        saveCode: (id: string, code: string) => store.addOrUpdateAccount({ id, code }),
        log: (id: string, message: string) => addAccountLog('yyb_scan', message, id),
        notify: (id: string, reason: string) => triggerOfflineReminder({ accountId: id, reason, offlineMs: 0 }),
    });
    function startWorker(account: Account, sessionId?: string): boolean {
        if (!canStartGameWorker(account)) return false;
        yybScan.resume(account.id);
        return rawStartWorker(account, sessionId);
    }
    function cancelPendingStart(id: string): void {
        pendingHostedStarts.delete(id);
        yybScan.cancel(id);
    }
    function stopWorker(id: string): void { cancelPendingStart(id); rawStopWorker(id); }
    async function restartWorker(account: Account): Promise<boolean> {
        if (!canStartGameWorker(account)) throw new Error('账号归属用户不可用，请检查用户有效期与启用状态');
        pendingHostedStarts.delete(account.id);
        yybScan.resume(account.id);
        return rawRestartWorker(account);
    }
    async function startAccountWorker(account: Account, refreshWechat = false): Promise<boolean> {
        if (!canStartGameWorker(account)) throw new Error('账号归属用户不可用，请检查用户有效期与启用状态');
        const id = account.id;
        if (refreshWechat && workers[id]) return false;
        if (refreshWechat && yybScan.owns(id)) {
            if (processRef.env.FARM_SESSION_SOCKET) {
                if (pendingHostedStarts.has(id)) return false;
                const request = Symbol();
                pendingHostedStarts.set(id, request);
                try {
                    const session = findAccountSession(await listHostedSessions(), account);
                    if (pendingHostedStarts.get(id) !== request || workers[id]) return false;
                    if (lookupAccount(id)?.ownerId !== account.ownerId) return false;
                    if (!canStartGameWorker(account)) throw new Error('账号归属用户不可用，请检查用户有效期与启用状态');
                    if (session) return startWorker(account, session.sessionId);
                } finally {
                    if (pendingHostedStarts.get(id) === request) pendingHostedStarts.delete(id);
                }
            }
            yybScan.startManually(id);
            return true;
        }
        pendingHostedStarts.delete(id);
        yybScan.resume(id);
        return rawStartAccountWorker(account);
    }
    async function stopAccountWorker(account: any): Promise<void> { cancelPendingStart(String(account.id)); return rawStopAccountWorker(account); }
    async function detachAllWorkers(): Promise<void> {
        stopEntitlementTimer();
        pendingHostedStarts.clear();
        yybScan.close();
        return rawDetachAllWorkers();
    }
    const dataProvider = createDataProvider({
        workers,
        globalLogs: GLOBAL_LOGS,
        accountLogs: ACCOUNT_LOGS,
        store,
        getAccounts: store.getAccounts,
        callWorkerApi,
        buildDefaultStatus,
        normalizeStatusForPanel,
        filterLogs,
        addAccountLog,
        nextConfigRevision,
        broadcastConfigToWorkers,
        buildConfigSnapshotForAccount,
        broadcastGameConfigReload,
        startWorker: startAccountWorker,
        stopWorker: stopAccountWorker,
        restartWorker,
        waitForWxIdentity,
        yybScan,
        recheckPanelEntitlements,
    });

    runtimeEvents.on('log', (entry: any) => {
        if (onLog) onLog(entry, entry && entry.accountId ? entry.accountId : '', entry && entry.accountName ? entry.accountName : '');
    });
    runtimeEvents.on('account_log', (entry: any) => {
        if (onAccountLog) onAccountLog(entry);
    });

    function broadcastConfigToWorkers(targetAccountId = ''): void {
        const targetId = String(targetAccountId || '').trim();
        for (const [accId, worker] of Object.entries(workers)) {
            if (targetId && String(accId) !== targetId) continue;
            const snapshot = buildConfigSnapshotForAccount(accId);
            try {
                (worker as any).process.send({ type: 'config_sync', config: snapshot });
            } catch {
                // ignore IPC failures for exited workers
            }
        }
    }

    function broadcastGameConfigReload(): void {
        for (const worker of Object.values(workers)) {
            try {
                (worker as any).process.send({ type: 'reload_config' });
            } catch {
                // ignore IPC failures for exited workers
            }
        }
    }

    function autoStartAccount(account: Account): boolean {
        if (!account || !account.id || !canStartGameWorker(account)) return false;
        if (yybScan.owns?.(account.id)) {
            log('系统', `正在刷新微信授权并启动账号: ${account.name}`, { accountId: String(account.id), accountName: account.name });
            yybScan.startManually(account.id);
            return true;
        }
        return startWorker(account);
    }

    function startAllAccounts(): void {
        const accounts = (store.getAccounts().accounts || []);
        if (accounts.length > 0) {
            log('系统', `发现 ${accounts.length} 个账号，正在启动...`);
            accounts.forEach((acc: any) => autoStartAccount(acc));
        } else {
            log('系统', '未发现账号，请访问管理面板添加账号');
        }
    }

    async function start(options: { startAdminServer?: boolean; autoStartAccounts?: boolean } = {}): Promise<void> {
        const shouldStartAdminServer = options.startAdminServer !== false;
        const shouldAutoStartAccounts = options.autoStartAccounts !== false;

        const savedSystemConfig = store.getSystemConfig();
        if (savedSystemConfig) {
            updateRuntimeConfig(savedSystemConfig);
            log('系统', `已加载系统配置: serverUrl=${savedSystemConfig.serverUrl}, clientVersion=${savedSystemConfig.clientVersion}, platform=${savedSystemConfig.platform}`);
        }

        if (shouldStartAdminServer && startAdminServer) {
            startAdminServer(dataProvider);
        }

        if (!entitlementTimerActive) {
            entitlementTimerActive = true;
            scheduleNextEntitlementRecheck();
        }
        ledgerPush.start();

        if (processRef.env.FARM_SESSION_SOCKET) {
            const sessions = await listHostedSessions();
            recheckPanelEntitlements();
            for (const account of store.getAccounts().accounts) {
                const session = findAccountSession(sessions, account);
                if (session) startWorker(account, session.sessionId);
                else if (shouldAutoStartAccounts) autoStartAccount(account);
            }
        } else if (shouldAutoStartAccounts) {
            startAllAccounts();
        }
    }

    function stopAllAccounts(): void {
        stopEntitlementTimer();
        ledgerPush.stop();
        pendingHostedStarts.clear();
        yybScan.close();
        for (const accountId of Object.keys(workers)) {
            stopWorker(accountId);
        }
    }

    return {
        store,
        runtimeEvents,
        workers,
        dataProvider,
        start,
        startAllAccounts,
        stopAllAccounts,
        detachAllWorkers,
        broadcastConfigToWorkers,
        broadcastGameConfigReload,
        startWorker,
        stopWorker,
        restartWorker,
        callWorkerApi,
        log,
        addAccountLog,
    };
}

module.exports = {
    createRuntimeEngine,
};
