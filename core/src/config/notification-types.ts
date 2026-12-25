export interface NotificationTypes {
    activityDeadline: boolean;
    dailyReport: boolean;
    offline: boolean;
    mysteryArrival: boolean;
    mysteryPurchase: boolean;
    systemUpdate?: boolean;
}

export interface PushNotification {
    type: keyof NotificationTypes;
    dedupeKey?: string;
    title: string;
    content: string;
}

// 旧配置只在账号内选择商人提醒，全局默认放行以保留原有选择；版本更新推送默认关闭，关闭时仅在通知中心展示。
export function normalizeNotificationTypes(input?: Partial<NotificationTypes>): NotificationTypes {
    return {
        offline: input?.offline !== false,
        activityDeadline: input?.activityDeadline !== false,
        dailyReport: input?.dailyReport !== false,
        mysteryArrival: input?.mysteryArrival !== false,
        mysteryPurchase: input?.mysteryPurchase !== false,
        systemUpdate: input?.systemUpdate === true,
    };
}
