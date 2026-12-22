import type { LoginChannel } from '../services/wx-login/credentials';

const ENABLED_WECHAT_SCAN_CHANNELS = new Set<LoginChannel>(['yyb', 'pcmgr', 'gameassist']);

export function requireWechatScanChannel(channel: LoginChannel): void {
    if (!ENABLED_WECHAT_SCAN_CHANNELS.has(channel)) {
        throw new Error('不支持的微信扫码渠道');
    }
}
