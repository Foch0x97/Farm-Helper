import type { OfflineReminderChannel } from '../types/config';
import { isPushChannelConfigured, PUSHOO_CHANNELS } from '../config/push-channels';
import { buildPushCard } from './push-format';
/**
 * 推送接口封装（基于 pushoo + 钉钉 / MeoW / 官方 QQ 机器人富文本卡片）
 */

const crypto = require('node:crypto');
const axios = require('axios').default;
const pushoo = require('pushoo').default;

const DINGTALK_WEBHOOK_PREFIX = 'https://oapi.dingtalk.com/robot/send?access_token=';
const MEOW_DEFAULT_BASE_URL = 'https://api.chuckfang.com';
const QQBOT_TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken';
const QQBOT_API_BASE = 'https://api.sgroup.qq.com/v2';
const QQBOT_APP_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const QQBOT_TARGET_RE = /^(?:(c2c|group):)?([A-Za-z0-9_-]{8,128})$/i;

const HTML_CARD_CHANNELS = new Set(['pushplus', 'pushplushxtrip', 'wxpusher']);
const MARKDOWN_CARD_CHANNELS = new Set(['serverchan', 'wecombot', 'pushdeer', 'discord']);

interface CachedQqBotToken {
    accessToken: string;
    expiresAt: number;
}
const qqBotTokenCache = new Map<string, CachedQqBotToken>();

function assertRequiredText(name: string, value: any): string {
    const text: string = String(value || '').trim();
    if (!text) {
        throw new Error(`${name} 不能为空`);
    }
    return text;
}

function parseQqBotTarget(targetInput: any): { kind: 'c2c' | 'group'; targetId: string } {
    const raw = assertRequiredText('QQ 机器人目标接收 ID', targetInput);
    const match = raw.match(QQBOT_TARGET_RE);
    if (!match) {
        throw new Error('QQ 机器人目标接收 ID 格式无效（填写私聊 openid，群聊请加 group: 前缀）');
    }
    const kind = String(match[1] || 'c2c').toLowerCase() === 'group' ? 'group' : 'c2c';
    return { kind, targetId: match[2] };
}

async function getQqBotAccessToken(appId: string, clientSecret: string, http = axios): Promise<string> {
    const cacheKey = `${appId}:${crypto.createHash('sha256').update(clientSecret).digest('hex').slice(0, 16)}`;
    const cached = qqBotTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
        return cached.accessToken;
    }
    const response = await http.post(QQBOT_TOKEN_URL, { appId, clientSecret }, {
        timeout: 10_000,
        headers: { 'Content-Type': 'application/json' },
    });
    const data = response?.data || {};
    const accessToken = String(data.access_token || '').trim();
    const expiresIn = Math.max(120, Number(data.expires_in) || 7200);
    if (!accessToken) {
        throw new Error(String(data.message || data.msg || 'QQ 机器人获取 AccessToken 失败'));
    }
    qqBotTokenCache.set(cacheKey, { accessToken, expiresAt: Date.now() + expiresIn * 1000 });
    return accessToken;
}

async function sendQqBotMessage(payload: any, http = axios): Promise<any> {
    const appId = assertRequiredText('QQ 机器人 AppID', payload.token);
    if (!QQBOT_APP_ID_RE.test(appId)) {
        throw new Error('QQ 机器人 AppID 格式无效');
    }
    const clientSecret = assertRequiredText('QQ 机器人 AppSecret', payload.secret);
    const { kind, targetId } = parseQqBotTarget(payload.endpoint);
    const title = assertRequiredText('title', payload.title);
    const content = assertRequiredText('content', payload.content);
    const card = buildPushCard(title, content);
    const accessToken = await getQqBotAccessToken(appId, clientSecret, http);
    const url = kind === 'group'
        ? `${QQBOT_API_BASE}/groups/${encodeURIComponent(targetId)}/messages`
        : `${QQBOT_API_BASE}/users/${encodeURIComponent(targetId)}/messages`;
    const headers = {
        Authorization: `QQBot ${accessToken}`,
        'Content-Type': 'application/json',
    };
    const msgSeq = Math.max(1, Math.floor(Date.now() / 1000) % 100_000);

    // 优先发送 Markdown 富文本卡片；若机器人未开通 Markdown 模板权限或被拒，自动回退纯文本。
    try {
        const mdResp = await http.post(url, {
            msg_type: 2,
            markdown: { content: card.markdown },
            msg_seq: msgSeq,
        }, { timeout: 10_000, headers, validateStatus: () => true });
        if (mdResp.status >= 200 && mdResp.status < 300 && !mdResp.data?.code) {
            return { ok: true, code: '0', msg: 'ok (markdown)', ...(mdResp.data && typeof mdResp.data === 'object' ? mdResp.data : {}) };
        }
    } catch {
        // Fall back to plain text below.
    }

    const txtResp = await http.post(url, {
        msg_type: 0,
        content: card.text,
        msg_seq: msgSeq + 1,
    }, { timeout: 10_000, headers, validateStatus: () => true });
    const data = (txtResp?.data && typeof txtResp.data === 'object') ? txtResp.data : {};
    if (txtResp.status >= 200 && txtResp.status < 300 && !data.code) {
        return { ok: true, code: '0', msg: 'ok (text)', ...data };
    }
    return {
        ok: false,
        code: String(data.code ?? txtResp.status ?? 'error'),
        msg: String(data.message || data.msg || `QQ 机器人推送失败（HTTP ${txtResp.status}）`),
        ...data,
    };
}

function createDingTalkSign(secretInput: any, timestampInput: any): string {
    const secret = assertRequiredText('钉钉加签密钥', secretInput);
    const timestamp = Math.trunc(Number(timestampInput));
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
        throw new Error('钉钉加签时间戳无效');
    }
    return crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}\n${secret}`, 'utf8')
        .digest('base64');
}

function buildDingTalkWebhook(endpointInput: any, tokenInput: any, secretInput: any = '', timestampInput: any = Date.now()): string {
    const endpoint = String(endpointInput || '').trim();
    const token = String(tokenInput || '').trim();
    const credential = assertRequiredText('钉钉 Webhook 地址', endpoint || token);
    const rawUrl = /^https?:\/\//i.test(credential)
        ? credential
        : `${DINGTALK_WEBHOOK_PREFIX}${encodeURIComponent(credential)}`;

    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error('钉钉 Webhook 地址格式无效');
    }
    const isOfficialWebhook = url.protocol === 'https:'
        && url.hostname.toLowerCase() === 'oapi.dingtalk.com'
        && url.pathname === '/robot/send'
        && !!url.searchParams.get('access_token');
    if (!isOfficialWebhook) {
        throw new Error('钉钉 Webhook 地址格式无效');
    }

    const secret = String(secretInput || '').trim();
    if (secret) {
        const timestamp = Math.trunc(Number(timestampInput));
        const sign = createDingTalkSign(secret, timestamp);
        url.searchParams.set('timestamp', String(timestamp));
        url.searchParams.set('sign', sign);
    }
    return url.toString();
}

async function sendDingTalkMessage(payload: any): Promise<any> {
    const url = buildDingTalkWebhook(payload.endpoint, payload.token, payload.secret);
    const title = assertRequiredText('title', payload.title);
    const content = assertRequiredText('content', payload.content);
    const card = buildPushCard(title, content);
    try {
        const mdResp = await axios.post(url, {
            msgtype: 'markdown',
            markdown: {
                title,
                text: card.markdown,
            },
        });
        if (mdResp?.data && Number(mdResp.data.errcode ?? 0) === 0) {
            return mdResp.data;
        }
    } catch {
        // Fall back to plain text below.
    }
    const response = await axios.post(url, {
        msgtype: 'text',
        text: {
            content: card.text,
        },
    });
    return response.data;
}

/**
 * 发送 MeoW 推送（鸿蒙 MeoW 消息推送 API）
 * @param payload
 * @param payload.token 必填 用户昵称（作为路径参数）
 * @param payload.endpoint 可选 自定义接口地址（默认 https://api.chuckfang.com）
 * @param payload.title 必填 推送标题
 * @param payload.content 必填 推送内容
 * @returns MeoW 推送结果
 */
async function sendMeowMessage(payload: any): Promise<any> {
    const nickname = assertRequiredText('MeoW 昵称', payload.token);
    const title = assertRequiredText('title', payload.title);
    const content = assertRequiredText('content', payload.content);
    const baseUrl = String(payload.endpoint || MEOW_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) {
        throw new Error('MeoW 接口地址格式无效');
    }
    const url = `${baseUrl}/${encodeURIComponent(nickname)}`;
    const response = await axios.post(url, {
        title,
        msg: content,
    });
    const data: any = (response && response.data && typeof response.data === 'object') ? response.data : {};
    const status: number = Number(data.status);
    if (Number.isFinite(status) && status !== 200) {
        // MeoW 业务状态码非 200 视为失败，转为 error 结构便于统一结果判断
        return {
            status,
            error: {
                message: String(data.msg || data.message || 'MeoW 推送失败'),
            },
        };
    }
    return data;
}

/**
 * 发送推送
 * @param payload
 * @param payload.channel 必填 推送渠道（pushoo 平台名或 qqbot）
 * @param payload.endpoint Webhook 接口地址（webhook、dingtalk、qqbot 渠道使用）
 * @param payload.token 除 webhook、dingtalk 外的渠道必填；兼容旧版钉钉 access token
 * @param payload.secret 钉钉机器人加签密钥或 QQ 机器人 AppSecret（可选）
 * @param payload.title 必填 推送标题
 * @param payload.content 必填 推送内容
 * @returns 推送结果
 */
async function sendPushooMessage(payload: any = {}): Promise<{ ok: boolean; code: string; msg: string; raw: any }> {
    const channel: string = assertRequiredText('channel', payload.channel);
    const endpoint: string = String(payload.endpoint || '').trim();
    const rawToken: string = String(payload.token || '').trim();
    const secret: string = String(payload.secret || '').trim();
    const token: string = channel === 'webhook' || channel === 'dingtalk'
        ? rawToken
        : assertRequiredText('token', rawToken);
    const title: string = assertRequiredText('title', payload.title);
    const content: string = assertRequiredText('content', payload.content);
    const card = buildPushCard(title, content);

    const options: any = {};
    if (channel === 'webhook') {
        const url: string = assertRequiredText('endpoint', endpoint);
        options.webhook = { url, method: 'POST' };
    }

    const formattedContent = HTML_CARD_CHANNELS.has(channel)
        ? card.html
        : MARKDOWN_CARD_CHANNELS.has(channel)
            ? card.markdown
            : content;

    const request: any = { title, content: formattedContent };
    if (token) request.token = token;
    if (channel === 'webhook') request.options = options;

    const result: any = channel === 'qqbot'
        ? await sendQqBotMessage({ endpoint, token, secret, title, content })
        : channel === 'dingtalk'
            ? await sendDingTalkMessage({ endpoint, token, secret, title, content })
            : channel === 'meow'
                ? await sendMeowMessage({ endpoint, token, title, content })
                : await pushoo(channel, request);

    const raw: any = (result && typeof result === 'object') ? result : { data: result };
    const hasError = Boolean(raw.error) || raw.ok === false || raw.success === false || raw.status === 'failed';
    const code = String(raw.code ?? raw.errcode ?? raw.retcode ?? raw.error_code ?? (hasError ? 'error' : 'ok'));
    const accepted = code === 'ok' || code === '0'
        || (code === '200' && ['pushplus', 'pushplushxtrip', 'bark'].includes(channel))
        || (channel === 'wxpusher' && code === '1000');
    const ok = !hasError && accepted;
    const message = String(raw.msg || raw.errmsg || raw.message || raw.description || raw.error?.message
        || (ok ? 'ok' : `推送失败（${code}）`));

    return {
        ok,
        code,
        msg: message,
        raw,
    };
}

function pushChannelError(entry: OfflineReminderChannel, required: boolean): string {
    if (!PUSHOO_CHANNELS.has(entry.channel)) return '不支持的推送渠道';
    if (entry.channel === 'qqbot') {
        if (entry.token && !QQBOT_APP_ID_RE.test(entry.token)) return 'QQ 机器人 AppID 格式无效';
        if (entry.endpoint && !QQBOT_TARGET_RE.test(entry.endpoint)) return 'QQ 机器人目标接收 ID 格式无效（填写私聊 openid，群聊请加 group: 前缀）';
        if (required && (!entry.token || !entry.secret || !entry.endpoint)) {
            return 'QQ 机器人需要完整填写 AppID、AppSecret 与目标接收 ID';
        }
        return '';
    }
    if (required && !isPushChannelConfigured(entry)) {
        if (entry.channel === 'webhook') return 'Webhook 渠道需要填写接口地址';
        if (entry.channel === 'dingtalk') return '钉钉渠道需要填写 Webhook 地址';
        return '当前推送渠道需要填写 Token';
    }
    if (entry.channel === 'dingtalk' && entry.endpoint) {
        try {
            if (!/^https:\/\//i.test(entry.endpoint)) return '钉钉 Webhook 地址格式无效';
            buildDingTalkWebhook(entry.endpoint, '');
        } catch (error: any) {
            return error.message;
        }
    }
    return '';
}

async function sendPushChannels(
    channels: OfflineReminderChannel[], message: { title: string; content: string }, send = sendPushooMessage,
) {
    return Promise.all(channels.map(async ({ channel, endpoint, token, secret }) => {
        try {
            const result = await send({ channel, endpoint, token, secret, ...message });
            return { ...result, channel };
        } catch (error) {
            return { channel, ok: false, msg: error instanceof Error ? error.message : String(error) };
        }
    }));
}

function resetQqBotTokenCacheForTest(): void {
    qqBotTokenCache.clear();
}

module.exports = {
    pushChannelError,
    sendPushChannels,
    buildDingTalkWebhook,
    createDingTalkSign,
    parseQqBotTarget,
    sendQqBotMessage,
    sendMeowMessage,
    sendPushooMessage,
    resetQqBotTokenCacheForTest,
};
