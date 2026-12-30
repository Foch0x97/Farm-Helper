import type { DeviceInfo, SystemConfig } from '../types/config';

export interface AccountRuntimeOverrides {
    clientVersion?: string;
    wxClientVersion?: string;
    deviceInfo?: Partial<DeviceInfo>;
}
const deviceKeys = ['os', 'clientVersion', 'sysSoftware', 'network', 'memory', 'deviceId', 'userAgent'] as const;
export function normalizeAccountRuntime(input: unknown): AccountRuntimeOverrides {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const source = input as Record<string, any>;
    const out: AccountRuntimeOverrides = {};
    const text = (value: unknown, max = 256) => {
        if (typeof value !== 'string' || value.length > max || /[\r\n\0]/.test(value))
            throw Object.assign(new Error('运行环境参数格式无效'), { code: 'INVALID_CONFIG' });
        return value.trim();
    };
    for (const key of ['clientVersion', 'wxClientVersion'] as const) {
        if (source[key]) out[key] = text(source[key], 80);
    }
    if (source.deviceInfo && typeof source.deviceInfo === 'object' && !Array.isArray(source.deviceInfo)) {
        const device: Partial<DeviceInfo> = {};
        for (const key of deviceKeys) if (source.deviceInfo[key]) device[key] = text(source.deviceInfo[key], key === 'userAgent' ? 1024 : 256);
        if (Object.keys(device).length) out.deviceInfo = device;
    }
    return out;
}

/** 只覆盖 Worker 内可独立使用的参数，共享网关和服务监听配置不接受账号覆盖。 */
export function resolveAccountRuntime(system: SystemConfig, input: unknown): SystemConfig {
    const { isLegacyDefaultClientVersion } = require('./config');
    const own = normalizeAccountRuntime(input);
    // 若用户/旧账号保存的是历史默认版本号（如 1.18.1.20_20261210），升级后自动跟随系统最新默认版本。
    const ownClientVersion = own.clientVersion && !isLegacyDefaultClientVersion(own.clientVersion, 'qq') ? own.clientVersion : '';
    const ownDeviceClientVersion = own.deviceInfo?.clientVersion && !isLegacyDefaultClientVersion(own.deviceInfo.clientVersion, 'qq') ? own.deviceInfo.clientVersion : '';
    const ownWxClientVersion = own.wxClientVersion && !isLegacyDefaultClientVersion(own.wxClientVersion, 'wx') ? own.wxClientVersion : '';
    const clientVersion = ownClientVersion || ownDeviceClientVersion || system.clientVersion;
    const wxClientVersion = ownWxClientVersion || system.wxClientVersion;
    return {
        ...system,
        ...own,
        clientVersion,
        wxClientVersion,
        deviceInfo: { ...system.deviceInfo, ...own.deviceInfo, clientVersion },
    };
}
