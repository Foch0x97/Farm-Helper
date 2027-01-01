/**
 * 构建期注入占位模块。公开仓库内不保存任何真实签名密钥；
 * 正式发布构建与隔离测试环境通过环境变量 FARM_HUB_SIGNING_SECRET 或构建期注入提供。
 */
export const INJECTED_HUB_SIGNING_SECRET = '';
export const DEFAULT_DECOR_HUB_URL = 'https://farm-hub.vfochnet.xyz';

export function getDecorHubUrl(): string {
    const custom = String(process.env.FARM_DECOR_HUB_URL || '').trim().replace(/\/+$/, '');
    return custom || DEFAULT_DECOR_HUB_URL;
}

export function getHubSigningSecret(): string {
    return String(process.env.FARM_HUB_SIGNING_SECRET || INJECTED_HUB_SIGNING_SECRET || '').trim();
}

module.exports = {
    INJECTED_HUB_SIGNING_SECRET,
    DEFAULT_DECOR_HUB_URL,
    getDecorHubUrl,
    getHubSigningSecret,
};
