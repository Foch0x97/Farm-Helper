import type { Account } from '../types/account';
import type { PushNotification } from '../config/notification-types';
import { normalizeNotificationTypes } from '../config/notification-types';
import { readPushChannels } from '../config/push-channels';
import { ADMIN_OWNER_ID } from '../models/panel-users';
import { panelNotifications } from '../models/panel-notifications';
import { qqBot } from '../models/qq-bot';
import { renewalNoticeUrl } from '../services/personal-push';
const { sendPushChannels } = require('../services/push');

interface ReloginReminderOptions {
    store: any;
    sendPushooMessage: (payload: any) => Promise<any>;
    log: (tag: string, msg: string, extra?: any) => void;
    inbox?: Pick<typeof panelNotifications, 'add'>;
    bot?: Pick<typeof qqBot, 'sendToOwner'>;
}

interface OfflineReminderPayload {
    accountId?: string;
    accountName?: string;
    reason?: string;
    offlineMs?: number;
}

function createReloginReminderService(options: ReloginReminderOptions) {
    const { store, sendPushooMessage, log, inbox = panelNotifications, bot = qqBot } = options;

    function findAccount(accountId: string) {
        return accountId ? store.getAccounts?.()?.accounts?.find((account: any) => String(account.id) === accountId) : null;
    }

    function matchesDeliveryAccount(current: Account | null | undefined, expected: Account): boolean {
        return !!current && current.createdAt === expected.createdAt
            && (current.ownerId || ADMIN_OWNER_ID) === (expected.ownerId || ADMIN_OWNER_ID);
    }

    function logDelivery(accountId: string, event: string, message: string, failed = false): void {
        log('通知', message, { accountId, isWarn: failed, meta: { module: 'notification', event } });
    }

    function addInbox(ownerId: string, notification: Parameters<typeof panelNotifications.add>[1]): string | null {
        try {
            const id = inbox.add(ownerId, notification);
            if (id) logDelivery(notification.accountId, 'notification_inbox', `已写入面板通知：${notification.type === 'renewal' ? '微信重新授权' : notification.type === 'offline' ? '账号下线' : '活动或商城提醒'}`);
            return id;
        } catch {
            logDelivery(notification.accountId, 'notification_inbox', '写入面板通知失败', true);
            return null;
        }
    }

    async function pushToOwner(ownerId: string, expected: Account, title: string, content: string): Promise<void> {
        if (!matchesDeliveryAccount(findAccount(expected.id), expected)) return;
        try {
            const result = await bot.sendToOwner(ownerId, title, content);
            if (result.skipped) return;
            if (result.ok) {
                logDelivery(expected.id, 'notification_push', '个人通知发送成功（QQ 机器人）');
                return;
            }
            const code = result.errCode ? ` ${result.errCode}` : '';
            logDelivery(expected.id, 'notification_push', `个人通知发送失败（QQ 机器人${code}）`, true);
        } catch {
            logDelivery(expected.id, 'notification_push', '个人通知发送异常（QQ 机器人）', true);
        }
    }

    function getOfflineAutoDeleteMs(accountId: string): number {
        const account = findAccount(accountId);
        if (!account || (account.ownerId || ADMIN_OWNER_ID) !== ADMIN_OWNER_ID) return Infinity;
        const cfg = store.getOfflineReminder ? store.getOfflineReminder() : null;
        const sec = Math.max(0, Number.parseInt(cfg?.offlineDeleteSec, 10) || 0);
        return sec === 0 ? Infinity : sec * 1000;
    }

    async function sendConfiguredPush(payload: { candidates?: PushNotification[]; title?: string; content?: string; accountId?: string; accountName?: string; logLabel?: string } = {}, expected?: Account): Promise<void> {
        const accountId = String(payload.accountId || '').trim();
        const account = findAccount(accountId);
        if ((accountId && !account) || (expected && !matchesDeliveryAccount(account, expected))) return;
        const ownerId = account?.ownerId || ADMIN_OWNER_ID;
        if (ownerId !== ADMIN_OWNER_ID) {
            const candidate = payload.candidates ? payload.candidates[0] : payload;
            if (candidate?.title && candidate.content) {
                const id = addInbox(ownerId, { accountId, type: 'event', title: candidate.title, text: candidate.content });
                if (id) await pushToOwner(ownerId, account, candidate.title, candidate.content);
            }
            return;
        }
        const cfg = store.getOfflineReminder();
        const enabled = normalizeNotificationTypes(cfg?.notificationTypes);
        // 同一轮仅发送第一条允许的提醒，优先保留原有的合并购买消息。
        const notification = payload.candidates ? payload.candidates.find(item => item && enabled[item.type] === true) : payload;
        if (!notification) return;
        const accountName = String(payload.accountName || '').trim();
        const baseTitle = String(notification.title || '').trim();
        const content = String(notification.content || '').trim();
        const title = accountName ? `${baseTitle} ${accountName}` : baseTitle;
        if (payload.candidates && title && content) {
            const id = addInbox(ownerId, { accountId, type: 'event', title, text: content });
            if (id && account) await pushToOwner(ownerId, account, title, content);
        }
        if (account && !matchesDeliveryAccount(findAccount(accountId), account)) return;
        const logLabel = String(payload.logLabel || '事件提醒').trim() || '事件提醒';
        try {
            const targets = readPushChannels(cfg || {}).filter(entry => entry.enabled);
            if (!targets.length) {
                logDelivery(accountId, 'notification_push', '未启用已配置的推送渠道');
                return;
            }
            if (!title || !content) {
                logDelivery(accountId, 'notification_push', '推送标题或内容为空', true);
                return;
            }
            const results = await sendPushChannels(targets, { title, content }, sendPushooMessage);
            for (const result of results) {
                const suffix = targets.length > 1 ? `（${result.channel}）` : '';
                logDelivery(accountId, 'notification_push', `${logLabel}发送${result.ok ? '成功' : '失败'}${suffix}`, !result.ok);
            }
        } catch (e: any) {
            logDelivery(accountId, 'notification_push', `${logLabel}发送异常`, true);
        }
    }

    async function triggerOfflineReminder(payload: OfflineReminderPayload = {}): Promise<void> {
        try {
            const accountId = String(payload.accountId || '').trim();
            const reason = String(payload.reason || 'unknown');
            const account = findAccount(accountId);
            if (!account) return;
            const accountName = String(payload.accountName || account.name || '').trim();
            const ownerId = account.ownerId || ADMIN_OWNER_ID;
            const renewal = reason === 'wx_authorization_expired' || reason === 'wx_reconnect_exhausted';
            const text = reason === 'wx_authorization_expired' ? '微信授权已失效，请在面板重新扫码。'
                : reason === 'wx_reconnect_exhausted' ? '微信自动重连次数已用完，请在面板检查账号状态。'
                    : '游戏账号已断开连接，请在面板查看状态。';
            const title = `${accountName || `账号 ${accountId}`} · ${renewal ? '微信重新授权' : '下线提醒'}`;
            const noticeId = addInbox(ownerId, { accountId, accountCreatedAt: account.createdAt, type: renewal ? 'renewal' : 'offline', text, title });
            const link = renewal && noticeId ? renewalNoticeUrl(noticeId) : null;
            if (noticeId) {
                await pushToOwner(ownerId, account, title, link ? `${text}\n${link}` : text);
            }
            if (ownerId !== ADMIN_OWNER_ID || !matchesDeliveryAccount(findAccount(accountId), account)) return;

            const cfg = store.getOfflineReminder ? store.getOfflineReminder() : null;
            if (!cfg) {
                logDelivery(accountId, 'notification_push', '未找到下线提醒配置');
                return;
            }

            if (cfg.notificationTypes?.offline === false) return;
            logDelivery(accountId, 'notification_offline', '已触发下线提醒');
            const baseTitle = String(cfg.title || '').trim();
            const content = String(cfg.msg || '').trim();
            if (!baseTitle || !content) {
                logDelivery(accountId, 'notification_push', '下线提醒配置不完整');
                return;
            }

            await sendConfiguredPush({ title: baseTitle, content: link ? `${content}\n${link}` : content, accountId, accountName, logLabel: '下线提醒' }, account);
        } catch (e: any) {
            logDelivery(String(payload.accountId || ''), 'notification_offline', '下线提醒处理异常', true);
        }
    }

    return { getOfflineAutoDeleteMs, triggerOfflineReminder, sendConfiguredPush };
}

module.exports = { createReloginReminderService };
