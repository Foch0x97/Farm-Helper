import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Account } from '../types/account';
import { ADMIN_OWNER_ID } from '../models/panel-users';
import { readAccountLedger } from './account-ledger';
import { normalizeLedgerPushIntervalMinutes, normalizeNotificationTypes } from '../config/notification-types';

const { getRuntimePaths } = require('../config/runtime-paths');
const { writeJsonFileAtomic } = require('./json-db');
const { getItemById } = require('../config/gameConfig');
const { getSystemDateKey } = require('../utils/utils');
const { accountSessionKey } = require('../session/ipc');

export interface LedgerItem {
    id: number;
    count: string;
}

export interface LedgerEntry {
    time: string;
    action: string;
    income: LedgerItem[];
    expense: LedgerItem[];
}

export interface LedgerPushWatermark {
    day: string;
    lastTime: string;
    seenCount: number;
    lastSentAt?: number;
}

const CURRENCY_LABELS: Record<number, string> = {
    1001: '金币',
    1002: '点券',
    1004: '钻石',
    1005: '金豆豆',
    1007: '金券',
    1008: '松果',
    1034: '美食金币',
    1036: '厨神券',
};

const TRACKED_CURRENCY_IDS = new Set<number>(Object.keys(CURRENCY_LABELS).map(Number));

function currencyName(id: number): string {
    return CURRENCY_LABELS[id] || String(getItemById?.(id)?.name || `资产#${id}`);
}

function formatBigInt(value: bigint): string {
    const neg = value < 0n;
    const digits = (neg ? -value : value).toString();
    const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return neg ? `-${grouped}` : grouped;
}

function localTimeHm(isoTime: string): string {
    const ms = Date.parse(isoTime);
    if (!Number.isFinite(ms)) return '--:--';
    const d = new Date(ms + 8 * 3600_000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function currencyOnly(items: LedgerItem[]): LedgerItem[] {
    return (Array.isArray(items) ? items : []).filter(item => TRACKED_CURRENCY_IDS.has(Number(item?.id)));
}

export function summarizeLedgerEntries(entries: LedgerEntry[], intervalMinutes?: number): { content: string; receiptCount: number } | null {
    const totals = new Map<number, { income: bigint; expense: bigint }>();
    const relevant: Array<{ entry: LedgerEntry; income: LedgerItem[]; expense: LedgerItem[] }> = [];

    for (const entry of entries) {
        const income = currencyOnly(entry.income);
        const expense = currencyOnly(entry.expense);
        if (!income.length && !expense.length) continue;
        relevant.push({ entry, income, expense });
        for (const item of income) {
            const cur = totals.get(item.id) || { income: 0n, expense: 0n };
            cur.income += BigInt(item.count);
            totals.set(item.id, cur);
        }
        for (const item of expense) {
            const cur = totals.get(item.id) || { income: 0n, expense: 0n };
            cur.expense += BigInt(item.count);
            totals.set(item.id, cur);
        }
    }

    if (!relevant.length || !totals.size) return null;

    const windowHint = intervalMinutes && intervalMinutes > 0
        ? (intervalMinutes % 60 === 0 ? `近 ${intervalMinutes / 60} 小时` : `近 ${intervalMinutes} 分钟`)
        : '';
    const lines: string[] = [windowHint ? `【收支汇总（${windowHint}）】` : '【收支汇总】'];
    const orderedIds = [...totals.keys()].sort((a, b) => a - b);
    for (const id of orderedIds) {
        const { income, expense } = totals.get(id)!;
        const name = currencyName(id);
        if (income > 0n && expense > 0n) {
            const net = income - expense;
            const netLabel = net >= 0n ? `+${formatBigInt(net)}` : formatBigInt(net);
            lines.push(`${name}：+${formatBigInt(income)} / -${formatBigInt(expense)}（净变动 ${netLabel}）`);
        } else if (income > 0n) {
            lines.push(`${name}：+${formatBigInt(income)}`);
        } else {
            lines.push(`${name}：-${formatBigInt(expense)}`);
        }
    }

    lines.push(`【最近明细（共 ${relevant.length} 笔）】`);
    // readAccountLedger 返回倒序（最新在前），展示最近 8 笔。
    for (const { entry, income, expense } of relevant.slice(0, 8)) {
        const parts = [
            ...income.map(item => `+${formatBigInt(BigInt(item.count))} ${currencyName(item.id)}`),
            ...expense.map(item => `-${formatBigInt(BigInt(item.count))} ${currencyName(item.id)}`),
        ];
        lines.push(`- ${localTimeHm(entry.time)} ${entry.action}：${parts.join('、')}`);
    }

    return { content: lines.join('\n'), receiptCount: relevant.length };
}

export interface LedgerPushServiceOptions {
    store: any;
    sendConfiguredPush: (payload: any, expected?: Account) => Promise<void>;
    readLedger?: typeof readAccountLedger;
    stateFile?: string;
    inbox?: { inbox: (ownerId: string) => { preferences?: { notificationTypes?: Record<string, boolean>; ledgerPushIntervalMinutes?: number } } };
    now?: () => number;
    intervalMs?: number;
}

export function createLedgerPushService(options: LedgerPushServiceOptions) {
    const {
        store,
        sendConfiguredPush,
        readLedger = readAccountLedger,
        stateFile = join(getRuntimePaths().runtimeDir, 'ledger-push-state.json'),
        inbox = require('../models/panel-notifications').panelNotifications,
        now = Date.now,
        intervalMs = 60_000,
    } = options;

    let state: Record<string, LedgerPushWatermark> = loadState();
    let timer: ReturnType<typeof setInterval> | null = null;
    let running = false;

    function loadState(): Record<string, LedgerPushWatermark> {
        try {
            const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                return raw as Record<string, LedgerPushWatermark>;
            }
        } catch {
            // First run or unreadable state: start cleanly without backfilling history.
        }
        return {};
    }

    function saveState(): void {
        try {
            writeJsonFileAtomic(stateFile, state);
        } catch {
            // Do not crash runtime on transient disk write failures.
        }
    }

    function getLedgerConfigForOwner(ownerId: string): { enabled: boolean; intervalMinutes: number } {
        if (ownerId === ADMIN_OWNER_ID) {
            const cfg = store.getOfflineReminder ? store.getOfflineReminder() : null;
            return {
                enabled: normalizeNotificationTypes(cfg?.notificationTypes).ledger === true,
                intervalMinutes: normalizeLedgerPushIntervalMinutes(cfg?.ledgerPushIntervalMinutes),
            };
        }
        try {
            const prefs = inbox?.inbox?.(ownerId)?.preferences;
            return {
                enabled: normalizeNotificationTypes(prefs?.notificationTypes).ledger === true,
                intervalMinutes: normalizeLedgerPushIntervalMinutes(prefs?.ledgerPushIntervalMinutes),
            };
        } catch {
            return { enabled: false, intervalMinutes: normalizeLedgerPushIntervalMinutes(undefined) };
        }
    }

    async function flushOnce(): Promise<number> {
        if (running) return 0;
        running = true;
        let sentCount = 0;
        let stateDirty = false;
        try {
            const accounts: Account[] = store.getAccounts?.()?.accounts || [];
            const currentMs = now();
            const day = getSystemDateKey(currentMs);
            const activeKeys = new Set<string>();

            for (const account of accounts) {
                if (!account?.id) continue;
                const key = accountSessionKey(account);
                activeKeys.add(key);

                let ledger: { entries: LedgerEntry[] };
                try {
                    ledger = readLedger(key, day);
                } catch {
                    continue;
                }
                const entries = Array.isArray(ledger?.entries) ? ledger.entries : [];
                const newestTime = entries[0]?.time || '';
                const prev = state[key];

                // 首次见到该账号：记录起点水位线避免历史回放刷屏。
                if (!prev) {
                    state[key] = { day, lastTime: newestTime, seenCount: entries.length, lastSentAt: currentMs };
                    stateDirty = true;
                    continue;
                }

                const ownerId = account.ownerId || ADMIN_OWNER_ID;
                const { enabled, intervalMinutes } = getLedgerConfigForOwner(ownerId);

                // 开关关闭时始终推进水位线，确保日后打开不会补推历史记录。
                if (!enabled) {
                    if (prev.day !== day || prev.lastTime !== newestTime || prev.seenCount !== entries.length) {
                        state[key] = { day, lastTime: newestTime, seenCount: entries.length, lastSentAt: currentMs };
                        stateDirty = true;
                    }
                    continue;
                }

                let freshEntries: LedgerEntry[];
                if (prev.day !== day) {
                    freshEntries = entries;
                } else if (entries.length === prev.seenCount && newestTime === prev.lastTime) {
                    continue;
                } else {
                    freshEntries = prev.lastTime
                        ? entries.filter(entry => entry.time > prev.lastTime)
                        : entries;
                    // 若同一毫秒追加了新条数导致 time 相同，退化按新增条数截取。
                    if (!freshEntries.length && entries.length > prev.seenCount) {
                        freshEntries = entries.slice(0, entries.length - prev.seenCount);
                    }
                }

                if (!freshEntries.length) {
                    if (prev.day !== day || prev.lastTime !== newestTime || prev.seenCount !== entries.length) {
                        state[key] = { day, lastTime: newestTime, seenCount: entries.length, lastSentAt: prev.lastSentAt ?? currentMs };
                        stateDirty = true;
                    }
                    continue;
                }

                // 未到用户配置的合并推送间隔时暂不发送也不推进水位线，让本周期内的流水继续累积后一次合并发出。
                const intervalWindowMs = intervalMinutes * 60_000;
                const lastSentAt = Number(prev.lastSentAt || 0);
                if (lastSentAt > 0 && currentMs - lastSentAt < intervalWindowMs) {
                    continue;
                }

                state[key] = { day, lastTime: newestTime, seenCount: entries.length, lastSentAt: currentMs };
                stateDirty = true;

                const summary = summarizeLedgerEntries(freshEntries, intervalMinutes);
                if (!summary) continue;

                const accountName = String(account.name || account.nick || '').trim();
                const dedupeKey = `ledger:${day}:${newestTime}:${entries.length}`;
                try {
                    await sendConfiguredPush({
                        accountId: String(account.id),
                        accountName,
                        logLabel: '收支流水推送',
                        candidates: [{
                            type: 'ledger',
                            dedupeKey,
                            title: ownerId === ADMIN_OWNER_ID ? '收支流水汇总' : `${accountName || `账号 ${account.id}`} · 收支流水汇总`,
                            content: summary.content,
                        }],
                    }, account);
                    sentCount++;
                } catch {
                    // Best-effort delivery; watermark already advanced to avoid duplicate spam loops.
                }
            }

            // 清理已删除账号的旧水位线
            for (const key of Object.keys(state)) {
                if (!activeKeys.has(key)) {
                    delete state[key];
                    stateDirty = true;
                }
            }
            if (stateDirty) saveState();
            return sentCount;
        } finally {
            running = false;
        }
    }

    function start(): void {
        if (timer) return;
        // 启动时先记录当前水位线（不补发历史），随后按周期推送新增流水。
        void flushOnce().catch(() => undefined);
        timer = setInterval(() => {
            void flushOnce().catch(() => undefined);
        }, Math.max(15_000, intervalMs));
        timer.unref?.();
    }

    function stop(): void {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
    }

    return { start, stop, flushOnce };
}
