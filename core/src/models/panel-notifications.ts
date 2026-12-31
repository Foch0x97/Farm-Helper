import { randomUUID } from 'node:crypto';
import { normalizeLedgerPushIntervalMinutes, normalizeNotificationTypes } from '../config/notification-types';
import type {NotificationTypes} from '../config/notification-types';
import type { Account } from '../types/account';
import { ADMIN_OWNER_ID } from './panel-users';
import { openPanelSecret, sealPanelSecret } from './panel-secrets';

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../services/json-db');

type NotificationType = 'offline' | 'renewal' | 'event';
interface NotificationInput {
    announcement?: boolean;
    eventType?: keyof NotificationTypes;
    type: NotificationType;
    accountId: string;
    accountCreatedAt?: number;
    dedupeKey?: string;
    title: string;
    text: string;
}
interface Notification extends NotificationInput {
    id: string;
    ownerId: string;
    createdAt: number;
    readAt: number | null;
}
interface Preferences { offline: boolean; event: boolean; announcementPush?: boolean; notificationTypes?: NotificationTypes; ledgerPushIntervalMinutes?: number; }
interface Inbox {
    announcements?: Array<{ requestId: string; title: string; text: string; recipients: string[] }>;
    activityReminders?: Record<string, number>;
    notifications: Notification[];
    preferences: Record<string, Preferences>;
    pushplus?: Record<string, string>;
    sealedPushplus?: Record<string, string>;
}
const DEFAULT_PREFERENCES = { offline: true, event: true };
const MAX_PER_OWNER = 100;

export function createPanelNotificationStore(filePath = getDataFile('panel-notifications.json'), now = Date.now) {
    function read(): Inbox {
        const data = readJsonFileStrict(filePath, () => ({ notifications: [], preferences: {} }));
        if (!Array.isArray(data?.notifications) || !data.preferences || typeof data.preferences !== 'object') {
            throw new Error('通知记录格式无效');
        }
        if (data.pushplus) {
            const sealed = { ...data.sealedPushplus };
            for (const [owner, token] of Object.entries(data.pushplus)) {
                if (typeof token === 'string' && token && !Object.hasOwn(sealed, owner)) {
                    Object.defineProperty(sealed, owner, {
                        value: sealPanelSecret(token, `pushplus:${owner}`), enumerable: true, writable: true, configurable: true,
                    });
                }
            }
            data.sealedPushplus = sealed;
            delete data.pushplus;
            writeJsonFileAtomic(filePath, data);
        }
        return data;
    }

    function preferences(data: Inbox, ownerId: string): Preferences {
        const saved: Preferences = Object.hasOwn(data.preferences, ownerId) ? data.preferences[ownerId] : DEFAULT_PREFERENCES;
        const base = { ...DEFAULT_PREFERENCES, ...saved };
        return {
            ...base,
            notificationTypes: normalizeNotificationTypes(saved.notificationTypes || {
                offline: base.offline,
                activityDeadline: base.event, dailyReport: base.event, mysteryArrival: base.event, mysteryPurchase: base.event,
            }),
            ledgerPushIntervalMinutes: normalizeLedgerPushIntervalMinutes(saved.ledgerPushIntervalMinutes),
        };

    }

    return {
        publishAnnouncement(owners: string[], title: string, text: string, requestId?: string) {
            if (!title.trim() || title.length > 160 || !text.trim() || text.length > 1200) throw new Error('请填写公告标题与内容，标题最多160字，内容最多1200字');
            const data = read();
            if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId))) throw new Error('公告请求编号无效');
            const previous = requestId ? data.announcements?.find(entry => entry.requestId === requestId) : undefined;
            if (previous) {
                if (previous.title !== title.trim() || previous.text !== text.trim()) throw new Error('公告请求已用于其他内容，请重新发布');
                return { recipients: previous.recipients, published: false };
            }
            const recipients = [...new Set(owners)].filter(owner => owner && owner !== ADMIN_OWNER_ID);
            const createdAt = now();
            for (const ownerId of recipients) {
                const owned = data.notifications.filter(item => item.ownerId === ownerId);
                const evicted = new Set(owned.slice(0, Math.max(0, owned.length - MAX_PER_OWNER + 1)).map(item => item.id));
                data.notifications = data.notifications.filter(item => !evicted.has(item.id));
                data.notifications.push({ id: randomUUID(), ownerId, announcement: true, accountId: '', type: 'event', title: title.trim(), text: text.trim(), createdAt, readAt: null });
            }
            if (requestId) data.announcements = [...(data.announcements || []).slice(-199), { requestId, title: title.trim(), text: text.trim(), recipients }];
            writeJsonFileAtomic(filePath, data);
            return { recipients, published: true };
        },
        deleteOwner(ownerId: string): void {
            const data = read();
            data.notifications = data.notifications.filter(item => item.ownerId !== ownerId);
            delete data.preferences[ownerId];
            if (data.sealedPushplus) delete data.sealedPushplus[ownerId];
            writeJsonFileAtomic(filePath, data);
        },
        inbox(ownerId: string) {
            const data = read();
            return {
                preferences: preferences(data, ownerId),
                pushplusConfigured: !!data.sealedPushplus && Object.hasOwn(data.sealedPushplus, ownerId),
                notifications: data.notifications.filter(item => item.ownerId === ownerId)
                    .reverse().map(({ ownerId: _owner, accountCreatedAt: _accountCreatedAt, dedupeKey: _dedupeKey, ...item }) => item),
            };
        },
        getPushplusToken(ownerId: string): string {
            const tokens = read().sealedPushplus;
            return tokens && Object.hasOwn(tokens, ownerId) ? openPanelSecret(tokens[ownerId], `pushplus:${ownerId}`) : '';
        },
        setPushplusToken(ownerId: string, input: unknown): boolean {
            if (typeof input !== 'string' || (input && !/^[a-z0-9]{16,128}$/i.test(input))) {
                throw Object.assign(new Error('PushPlus Token 格式无效'), { code: 'INVALID_PUSHPLUS_TOKEN' });
            }
            const data = read();
            data.sealedPushplus = { ...(data.sealedPushplus || {}) };
            if (input) Object.defineProperty(data.sealedPushplus, ownerId, {
                value: sealPanelSecret(input, `pushplus:${ownerId}`), enumerable: true, writable: true, configurable: true,
            });
            else delete data.sealedPushplus[ownerId];
            writeJsonFileAtomic(filePath, data);
            return !!input;
        },
        getRenewalNotice(ownerId: string, id: string) {
            const time = now();
            return read().notifications.find(item => item.ownerId === ownerId && item.id === id
                && item.type === 'renewal' && item.createdAt <= time && time - item.createdAt < 15 * 60_000) ?? null;
        },
        setPreferences(ownerId: string, input: Record<string, unknown>) {
            const data = read();
            const result = preferences(data, ownerId);
            for (const key of ['offline', 'event'] as const) {
                if (typeof input[key] === 'boolean') result[key] = input[key];
            }
            if (typeof input.announcementPush === 'boolean') result.announcementPush = input.announcementPush;
            if (typeof input.offline === 'boolean') result.notificationTypes = { ...normalizeNotificationTypes(result.notificationTypes), offline: input.offline };
            if (typeof input.event === 'boolean') result.notificationTypes = { ...normalizeNotificationTypes(result.notificationTypes), activityDeadline:input.event, dailyReport:input.event, mysteryArrival:input.event, mysteryPurchase:input.event };
            if (input.notificationTypes && typeof input.notificationTypes === 'object' && !Array.isArray(input.notificationTypes)) {
                const patch = input.notificationTypes as Partial<NotificationTypes>;
                if (Object.values(patch).some(value => typeof value !== 'boolean')) {
                    throw Object.assign(new Error('通知类型设置无效'), { code: 'INVALID_CONFIG' });
                }
                result.notificationTypes = normalizeNotificationTypes({ ...result.notificationTypes, ...patch });
            }
            if (Object.hasOwn(input, 'ledgerPushIntervalMinutes')) {
                const mins = Number(input.ledgerPushIntervalMinutes);
                if (!Number.isInteger(mins) || mins < 15 || mins > 1440) {
                    throw Object.assign(new Error('收支流水合并推送间隔需为 15–1440 的整数分钟'), { code: 'INVALID_CONFIG' });
                }
                result.ledgerPushIntervalMinutes = mins;
            }
            Object.defineProperty(data.preferences, ownerId, { value: result, enumerable: true, configurable: true, writable: true });
            writeJsonFileAtomic(filePath, data);
            return result;
        },
        add(ownerId: string, input: NotificationInput) {
            if (!ownerId) return null;
            const data = read();
            const option = input.type === 'event' ? 'event' : 'offline';
            const prefs = preferences(data, ownerId);
            if (input.eventType) {
                if (ownerId !== ADMIN_OWNER_ID && !prefs.notificationTypes?.[input.eventType]) return null;
            } else if (!prefs[option]) return null;
            const title = String(input.title).slice(0, 160);
            const text = String(input.text).slice(0, 1200);
            const time = now();
            const activityKey = input.eventType === 'activityDeadline'
                ? JSON.stringify([ownerId, input.dedupeKey || text]) : '';
            if (activityKey) {
                const last = data.activityReminders?.[activityKey]
                    ?? [...data.notifications].reverse().find(item => item.ownerId === ownerId
                        && item.eventType === 'activityDeadline' && (input.dedupeKey ? item.dedupeKey === input.dedupeKey : item.text === text))?.createdAt;
                if (last !== undefined && time - last < 4 * 60 * 60_000) return null;
            }
            if (input.dedupeKey && data.notifications.some(item => item.ownerId === ownerId
                && item.type === input.type && item.accountId === input.accountId
                && item.accountCreatedAt === input.accountCreatedAt && item.dedupeKey === input.dedupeKey
                && !activityKey)) return null;
            if (input.type !== 'event' && data.notifications.some(item => item.ownerId === ownerId
                && item.type === input.type && item.accountId === input.accountId
                && item.accountCreatedAt === input.accountCreatedAt && item.text === text
                && time - item.createdAt < 60_000)) return null;
            const owned = data.notifications.filter(item => item.ownerId === ownerId);
            if (owned.length >= MAX_PER_OWNER) {
                const evicted = new Set(owned.slice(0, owned.length - MAX_PER_OWNER + 1).map(item => item.id));
                data.notifications = data.notifications.filter(item => !evicted.has(item.id));
            }
            const item = {
                id: randomUUID(), ownerId, accountId: input.accountId, title, text,
                type: input.type, eventType: input.eventType, createdAt: time, readAt: null,
                accountCreatedAt: input.accountCreatedAt, dedupeKey: input.dedupeKey,
            };
            data.notifications.push(item);
            if (activityKey) {
                data.activityReminders = Object.fromEntries(Object.entries(data.activityReminders || {})
                    .filter(([, sentAt]) => time - sentAt < 4 * 60 * 60_000));
                data.activityReminders[activityKey] = time;
            }
            writeJsonFileAtomic(filePath, data);
            return item.id;
        },
        markRead(ownerId: string, id?: string) {
            const data = read();
            const time = now();
            let marked = 0;
            for (const item of data.notifications) {
                if (item.ownerId !== ownerId || item.readAt !== null || (id !== undefined && item.id !== id)) continue;
                item.readAt = time;
                marked++;
            }
            if (marked) writeJsonFileAtomic(filePath, data);
            return marked;
        },
    };
}

export const panelNotifications = createPanelNotificationStore();

export function findRenewalNoticeAccount(ownerId: string, noticeId: string, accounts: Account[]): Account | undefined {
    if (!/^[a-f0-9-]{36}$/.test(noticeId)) return undefined;
    const notice = panelNotifications.getRenewalNotice(ownerId, noticeId);
    if (!notice) return undefined;
    return accounts.find(account => account.id === notice.accountId && account.platform === 'wx'
        && (account.ownerId || ADMIN_OWNER_ID) === ownerId
        && (notice.accountCreatedAt === undefined ? account.createdAt <= notice.createdAt : account.createdAt === notice.accountCreatedAt));
}
