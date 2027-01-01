import type { GlobalConfig, OfflineReminder, SavedSystemConfig, UIConfig } from '../../types/config';
import { normalizeLedgerPushIntervalMinutes, normalizeNotificationTypes } from '../../config/notification-types';
import { isPushChannelConfigured, mergeAdminPushChannels, readPushChannels, singlePushChannel } from '../../config/push-channels';
export {};

const { DEFAULT_CLIENT_VERSION, DEFAULT_WX_CLIENT_VERSION, DEFAULT_TIME_ZONE, resolveClientVersionUpdatedAt } = require('../../config/config');

const sharedState = require('./shared-state');

const {
    DEFAULT_OFFLINE_REMINDER,
    globalConfig,
    normalizeAccountConfig,
    cloneAccountConfig,
    DEFAULT_ACCOUNT_CONFIG,
} = sharedState;

function normalizeOfflineReminder(input: unknown): OfflineReminder {
    const src: Record<string, any> = (input && typeof input === 'object') ? input as Record<string, any> : {};
    let offlineDeleteSec = Number.parseInt(src.offlineDeleteSec, 10);
    if (!Number.isFinite(offlineDeleteSec) || offlineDeleteSec < 0) {
        offlineDeleteSec = DEFAULT_OFFLINE_REMINDER.offlineDeleteSec;
    }
    const channels = readPushChannels(src);
    const primary = channels.find(entry => entry.enabled);
    const title = (src.title !== undefined && src.title !== null)
        ? String(src.title).trim()
        : DEFAULT_OFFLINE_REMINDER.title;
    const msg = (src.msg !== undefined && src.msg !== null)
        ? String(src.msg).trim()
        : DEFAULT_OFFLINE_REMINDER.msg;
    return {
        adminChannelsUnified: src.adminChannelsUnified === true,
        adminNotificationTypesUnified: src.adminNotificationTypesUnified === true,
        notificationTypes: normalizeNotificationTypes(src.notificationTypes),
        channels,
        channel: primary?.channel ?? DEFAULT_OFFLINE_REMINDER.channel,
        endpoint: primary?.endpoint ?? '',
        token: primary?.token ?? '',
        secret: primary?.secret ?? '',
        title,
        msg,
        offlineDeleteSec,
        ledgerPushIntervalMinutes: normalizeLedgerPushIntervalMinutes(src.ledgerPushIntervalMinutes),
    };
}

function saveGlobalConfig(changes: Partial<GlobalConfig> = {}): void {
    const next = { ...globalConfig, ...changes };
    const fallback = normalizeAccountConfig(next.defaultAccountConfig, DEFAULT_ACCOUNT_CONFIG);
    next.defaultAccountConfig = cloneAccountConfig(fallback);
    // Publish memory only after persistence succeeds. Account documents have their
    // own write path, so a global setting never scans or serializes all accounts.
    sharedState.configStorage.saveGlobal(next);
    Object.assign(globalConfig, next);
    sharedState.accountFallbackConfig = fallback;
}

function getUI(): UIConfig {
    return { ...globalConfig.ui };
}

function setUITheme(theme: unknown): UIConfig {
    const t = String(theme || '').toLowerCase();
    const next: UIConfig['theme'] = (t === 'light') ? 'light' : 'dark';
    saveGlobalConfig({ ui: { ...globalConfig.ui, theme: next } });
    return getUI();
}

function getOfflineReminder(): OfflineReminder {
    const current = normalizeOfflineReminder(globalConfig.offlineReminder);
    if (current.adminChannelsUnified && current.adminNotificationTypesUnified) return current;
    const personal = require('../personal-channels');
    const { ADMIN_OWNER_ID } = require('../panel-users');
    const channels = current.adminChannelsUnified ? [] : personal.readPersonalChannels(ADMIN_OWNER_ID);
    if (!current.adminChannelsUnified && !personal.hasPersonalChannelConfiguration(ADMIN_OWNER_ID)) {
        const token = require('../panel-notifications').panelNotifications.getPushplusToken(ADMIN_OWNER_ID);
        if (token) channels.push({ channel: 'pushplus', token, endpoint: '', secret: '', enabled: true });
    }
    const legacy = require('../panel-notifications').panelNotifications.inbox(ADMIN_OWNER_ID).preferences;
    const notificationTypes = current.adminNotificationTypesUnified ? current.notificationTypes : {
        ...current.notificationTypes,
        offline: current.notificationTypes.offline && legacy.offline !== false,
        ...legacy.event === false ? { activityDeadline: false, dailyReport: false, mysteryArrival: false, mysteryPurchase: false } : {},
    };
    const next = normalizeOfflineReminder({ ...current, notificationTypes, adminChannelsUnified: true, adminNotificationTypesUnified: true, channels: mergeAdminPushChannels(current.channels, channels) });
    saveGlobalConfig({ offlineReminder: next });
    return next;
}

function setOfflineReminder(cfg: Partial<Omit<OfflineReminder, 'notificationTypes'>> & {
    notificationTypes?: Partial<OfflineReminder['notificationTypes']>;
    enabled?: boolean;
} = {}): OfflineReminder {
    const current = getOfflineReminder();
    let channels = cfg.channels ?? current.channels;
    if (!cfg.channels && cfg.enabled !== undefined) {
        const selected = singlePushChannel(current, cfg);
        const byName = new Map(current.channels.map(entry => [entry.channel, entry]));
        if (selected.endpoint || selected.token || selected.secret) byName.set(selected.channel, selected);
        else byName.delete(selected.channel);
        channels = [...byName.values()];
    } else if (!cfg.channels && ['channel', 'endpoint', 'token', 'secret'].some(key => Object.hasOwn(cfg, key))) {
        const selected = singlePushChannel(current, cfg);
        // 单渠道表单只替换原先选中的渠道，保留 App 另行启用的渠道。
        const configured = isPushChannelConfigured(selected);
        const changed = selected.channel !== current.channel || selected.endpoint !== current.endpoint
            || selected.token !== current.token || selected.secret !== current.secret;
        if (changed) {
            channels = current.channels.filter(entry => entry.channel !== selected.channel);
            if (selected.channel !== current.channel && configured) {
                channels = channels.map(entry => entry.channel === current.channel ? { ...entry, enabled: false } : entry);
            }
            if (configured) channels.unshift(selected);
        }
    }
    const next = normalizeOfflineReminder({
        ...current, ...cfg, channels,
        notificationTypes: { ...current.notificationTypes, ...cfg.notificationTypes },
    });
    saveGlobalConfig({ offlineReminder: next });
    return getOfflineReminder();
}

function getSystemConfig(): SavedSystemConfig | null {
    return globalConfig.systemConfig ? { ...globalConfig.systemConfig } : null;
}

function setSystemConfig(config: Partial<SavedSystemConfig> | undefined): SavedSystemConfig | null {
    if (!config || typeof config !== 'object') return null;
    const DEFAULT_DEVICE_INFO = {
        os: 'Windows',
        clientVersion: DEFAULT_CLIENT_VERSION,
        sysSoftware: 'Windows',
        network: 'wifi',
        memory: '16384',
        deviceId: 'DESKTOP-PC<WPC>',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13)',
    };
    const current = globalConfig.systemConfig;
    const srcDevice = {
        ...(current?.deviceInfo || {}),
        ...((config.deviceInfo && typeof config.deviceInfo === 'object') ? config.deviceInfo : {}),
    };
    const topVersion = String(config.clientVersion || '').trim();
    const deviceVersion = String(config.deviceInfo?.clientVersion || '').trim();
    const requestedVersion = deviceVersion || topVersion || current?.clientVersion;
    const clientVersion = requestedVersion || DEFAULT_DEVICE_INFO.clientVersion;
    const currentVersion = String(globalConfig.systemConfig?.clientVersion || DEFAULT_DEVICE_INFO.clientVersion).trim();
    const currentUpdatedAt = Number(globalConfig.systemConfig?.clientVersionUpdatedAt);
    const clientVersionUpdatedAt = resolveClientVersionUpdatedAt(
        clientVersion,
        currentVersion,
        currentUpdatedAt,
        config.clientVersionUpdatedAt,
    );
    // Older API clients may omit the new field; never copy the QQ version into it.
    const currentWxVersion = globalConfig.systemConfig?.wxClientVersion || DEFAULT_WX_CLIENT_VERSION;
    const wxClientVersion = config.wxClientVersion === undefined
        ? currentWxVersion : (String(config.wxClientVersion || '').trim() || DEFAULT_WX_CLIENT_VERSION);
    const wxClientVersionUpdatedAt = resolveClientVersionUpdatedAt(
        wxClientVersion, currentWxVersion, globalConfig.systemConfig?.wxClientVersionUpdatedAt,
        config.wxClientVersionUpdatedAt, Date.now(), 'wx',
    );
    const deviceInfo = {
        os: String((srcDevice as any).os || DEFAULT_DEVICE_INFO.os).trim(),
        clientVersion,
        sysSoftware: String((srcDevice as any).sysSoftware || DEFAULT_DEVICE_INFO.sysSoftware).trim(),
        network: String((srcDevice as any).network || DEFAULT_DEVICE_INFO.network).trim(),
        memory: String((srcDevice as any).memory || DEFAULT_DEVICE_INFO.memory).trim(),
        deviceId: String((srcDevice as any).deviceId || DEFAULT_DEVICE_INFO.deviceId).trim(),
        userAgent: String((srcDevice as any).userAgent || DEFAULT_DEVICE_INFO.userAgent).trim(),
    };
    const next: SavedSystemConfig = {
        ...((config.runtimeScope || current?.runtimeScope) === 'owner' ? { runtimeScope: 'owner' as const } : {}),
        serverUrl: String(config.serverUrl ?? current?.serverUrl ?? '').trim(),
        clientVersion: deviceInfo.clientVersion,
        clientVersionUpdatedAt,
        wxClientVersion,
        wxClientVersionUpdatedAt,
        os: deviceInfo.os,
        timeZone: DEFAULT_TIME_ZONE,
        deviceInfo,
    };
    saveGlobalConfig({ systemConfig: next });
    return { ...globalConfig.systemConfig };
}

// Initialize on load
const { loadGlobalConfig } = sharedState;
loadGlobalConfig();
// Apply offlineReminder normalization after load
globalConfig.offlineReminder = normalizeOfflineReminder(globalConfig.offlineReminder);
if (sharedState.systemConfigMigrated && !process.env.FARM_ACCOUNT_ID) {
    saveGlobalConfig();
    sharedState.systemConfigMigrated = false;
}

function normalizeQqQrMode(value: unknown): 'external' | 'companion' {
    return value === 'companion' ? 'companion' : 'external';
}
function getLoginSettings() {
    const saved = globalConfig.loginSettings || {};
    return {
        wechatQrLogin: true,
        qqQrLogin: false,
        napCatEndpoint: '',
        napCatSignature: '',
        ...saved,
        qqQrMode: normalizeQqQrMode(saved.qqQrMode),
    };
}
function setLoginSettings(input: any) {
    const current = getLoginSettings();
    const qqQrMode = input.qqQrMode !== undefined ? normalizeQqQrMode(input.qqQrMode) : current.qqQrMode;
    const napCatEndpoint = input.napCatEndpoint !== undefined
        ? String(input.napCatEndpoint || '').trim()
        : current.napCatEndpoint;
    const next = {
        ...current,
        qqQrLogin: input.qqQrLogin === true,
        qqQrMode,
        napCatEndpoint,
    };
    if (input.napCatSignature) next.napCatSignature = String(input.napCatSignature).trim();
    if (next.napCatEndpoint) {
        const url = new URL(next.napCatEndpoint);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('请输入有效的 HTTP/HTTPS 网关地址');
        next.napCatEndpoint = next.napCatEndpoint.replace(/\/+$/, '');
    }
    if (next.qqQrLogin && next.qqQrMode === 'external' && (!next.napCatEndpoint || !next.napCatSignature)) {
        throw new Error('请填写网关地址和接口签名');
    }
    saveGlobalConfig({ loginSettings: next });
    return getLoginSettings();
}
export interface FriendProtectionConfig {
    protectedGids: number[];
    exemptAdminAccounts: boolean;
    exemptHarvestLinked: boolean;
}

function normalizeFriendProtection(input: any): FriendProtectionConfig {
    const src = input && typeof input === 'object' ? input : {};
    const rawList = Array.isArray(src.protectedGids) ? src.protectedGids : [];
    const seen = new Set<number>();
    const protectedGids: number[] = [];
    for (const item of rawList) {
        const n = Number.parseInt(String(item || '').trim(), 10);
        if (Number.isSafeInteger(n) && n > 0 && !seen.has(n)) {
            seen.add(n);
            protectedGids.push(n);
        }
    }
    return {
        protectedGids,
        exemptAdminAccounts: src.exemptAdminAccounts !== false,
        exemptHarvestLinked: src.exemptHarvestLinked !== false,
    };
}

function getFriendProtection(): FriendProtectionConfig {
    return normalizeFriendProtection((globalConfig as any).friendProtection);
}

function setFriendProtection(input: Partial<FriendProtectionConfig>): FriendProtectionConfig {
    const current = getFriendProtection();
    const next = normalizeFriendProtection({
        ...current,
        ...(input || {}),
    });
    saveGlobalConfig({ friendProtection: next } as any);
    return next;
}

module.exports = {
    getLoginSettings,
    setLoginSettings,
    getFriendProtection,
    setFriendProtection,
    saveGlobalConfig,
    getUI,
    setUITheme,
    getOfflineReminder,
    setOfflineReminder,
    getSystemConfig,
    setSystemConfig,
};
