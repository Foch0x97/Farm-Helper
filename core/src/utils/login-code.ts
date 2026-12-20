/** QQ 授权接口可能把业务错误码作为字符串返回，不能当作游戏授权。 */
export function isNumericLoginError(value: unknown): boolean {
    return typeof value === 'number' || (typeof value === 'string' && /^[-+]?\d+$/.test(value.trim()));
}
