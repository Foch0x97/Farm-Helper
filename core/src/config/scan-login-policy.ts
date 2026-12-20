import type { LoginChannel } from '../services/wx-login/credentials';

export function requireWechatScanChannel(channel: LoginChannel): void {
    if (channel === 'yyb') throw new Error('应用宝扫码登录已停用');
    if (channel === 'gameassist') throw new Error('手游助手扫码登录已停用');
}
