export type GamePlatform = 'wx' | 'qq';

/** 老用户延续微信权限，新权限只能由管理员授予。 */
export function normalizeGamePlatforms(value: unknown): GamePlatform[] {
    if (value === undefined) return ['wx'];
    if (!Array.isArray(value) || !value.length || value.some(item => item !== 'wx' && item !== 'qq'))
        throw new Error('请选择微信、QQ或两者');
    return (['wx', 'qq'] as const).filter(item => value.includes(item));
}

export function canUseGamePlatform(user: { allowedPlatforms?: unknown } | null | undefined, platform: unknown): boolean {
    return !!user && (platform === 'wx' || platform === 'qq') && normalizeGamePlatforms(user.allowedPlatforms).includes(platform);
}
