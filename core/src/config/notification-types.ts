export interface NotificationTypes {
    activityDeadline: boolean;
    dailyReport: boolean;
    offline: boolean;
    mysteryArrival: boolean;
    mysteryPurchase: boolean;
    ledger?: boolean;
    systemUpdate?: boolean;
}

export interface PushNotification {
    type: keyof NotificationTypes;
    dedupeKey?: string;
    title: string;
    content: string;
}

export const DEFAULT_LEDGER_PUSH_INTERVAL_MINUTES = 60;
export const MIN_LEDGER_PUSH_INTERVAL_MINUTES = 15;
export const MAX_LEDGER_PUSH_INTERVAL_MINUTES = 1440;

export function normalizeLedgerPushIntervalMinutes(input: unknown): number {
    const n = Number(input);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_LEDGER_PUSH_INTERVAL_MINUTES;
    return Math.max(MIN_LEDGER_PUSH_INTERVAL_MINUTES, Math.min(MAX_LEDGER_PUSH_INTERVAL_MINUTES, Math.round(n)));
}

// 旧配置只在账号内选择商人提醒，全局默认放行以保留原有选择；收支流水与版本更新推送默认关闭，按需开启。
export function normalizeNotificationTypes(input?: Partial<NotificationTypes>): NotificationTypes {
    return {
        offline: input?.offline !== false,
        activityDeadline: input?.activityDeadline !== false,
        dailyReport: input?.dailyReport !== false,
        mysteryArrival: input?.mysteryArrival !== false,
        mysteryPurchase: input?.mysteryPurchase !== false,
        ledger: input?.ledger === true,
        systemUpdate: input?.systemUpdate === true,
    };
}
