import type { DeviceInfo, SystemConfig } from '../types/config';

export interface AccountRuntimeOverrides {
    timeZone?: string;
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
    if (source.timeZone) {
        const zone = text(source.timeZone, 100);
        try { new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0); }
        catch { throw Object.assign(new Error('请选择有效的时区'), { code: 'INVALID_CONFIG' }); }
        out.timeZone = zone;
    }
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
    const own = normalizeAccountRuntime(input);
    const clientVersion = own.clientVersion || own.deviceInfo?.clientVersion || system.clientVersion;
    return { ...system, ...own, clientVersion, deviceInfo: { ...system.deviceInfo, ...own.deviceInfo, clientVersion } };
}
