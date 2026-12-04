import { createPrivateKey, createPublicKey, randomInt, sign, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { openPanelSecret, sealPanelSecret } from './panel-secrets';

const { getDataFile } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('../services/json-db');

const API_BASE = 'https://api.bot.qq.com';
const SECRET_CONTEXT = 'qqbot:clientSecret';
const BIND_CODE_TTL_MS = 10 * 60_000;
const MAX_CONTENT = 1500;
const PER_OPENID_MIN_INTERVAL_MS = 3000;
const PER_OPENID_DAILY_LIMIT = 900;
const QR_PATTERN = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const QR_MAX_LENGTH = 1_200_000;
// Ed25519 私钥的 PKCS#8 前缀，QQ 开放平台用 AppSecret 派生回调验签密钥
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

interface QqBotConfig {
    appId?: string;
    botQQ?: string;
    sealedSecret?: string;
    enabled?: boolean;
    qr?: string;
}
interface QqBotBinding {
    openid: string;
    boundAt: number;
    nickname: string;
}
interface QqBotPending {
    ownerId: string;
    expiresAt: number;
}
interface QqBotStats {
    day?: string;
    perOpenid?: Record<string, number>;
}
interface QqBotData {
    config: QqBotConfig;
    bindings: Record<string, QqBotBinding>;
    pending: Record<string, QqBotPending>;
    stats: QqBotStats;
}
interface QqBotConfigInput {
    appId?: string;
    botQQ?: string;
    clientSecret?: string;
    enabled?: boolean;
}
interface QqBotSendOptions {
    msgId?: string;
    msgSeq?: number;
    eventId?: string;
}

export interface QqBotPublicConfig {
    appId: string;
    botQQ: string;
    enabled: boolean;
    hasSecret: boolean;
    configured: boolean;
    hasQr: boolean;
}
export interface QqBotStatus {
    configured: boolean;
    enabled: boolean;
    botQQ: string;
    hasQr: boolean;
    bound: boolean;
    openidMasked: string;
    boundAt: number;
    pendingCode: string;
    pendingExpiresAt: number;
}
export interface QqBotSendResult {
    ok: boolean;
    skipped?: boolean;
    reason?: string;
    errCode?: number;
    message?: string;
    id?: string;
}
export interface QqBotEventResult {
    openid: string;
    reply: { content: string; msgId?: string } | null;
}

function botError(message: string, code: string): Error {
    return Object.assign(new Error(message), { code });
}

export function createQqBot(filePath = getDataFile('qq-bot.json'), now = Date.now) {
    let tokenCache = { token: '', expiresAt: 0, appId: '' };
    const lastSentAt = new Map<string, number>();

    function read(): QqBotData {
        const data = readJsonFileStrict(filePath, () => ({ config: {}, bindings: {}, pending: {}, stats: {} }));
        if (!data || typeof data !== 'object') throw new Error('QQ 机器人配置格式无效');
        data.config = data.config && typeof data.config === 'object' ? data.config : {};
        data.bindings = data.bindings && typeof data.bindings === 'object' ? data.bindings : {};
        data.pending = data.pending && typeof data.pending === 'object' ? data.pending : {};
        data.stats = data.stats && typeof data.stats === 'object' ? data.stats : {};
        return data as QqBotData;
    }

    function write(data: QqBotData): void {
        writeJsonFileAtomic(filePath, data);
    }

    function secretOf(config: QqBotConfig): string {
        const sealed = String(config.sealedSecret || '');
        if (!sealed) return '';
        try { return openPanelSecret(sealed, SECRET_CONTEXT); }
        catch { return ''; }
    }

    function publicConfig(data: QqBotData = read()): QqBotPublicConfig {
        const config = data.config;
        const secret = secretOf(config);
        return {
            appId: String(config.appId || ''),
            botQQ: String(config.botQQ || ''),
            enabled: config.enabled !== false,
            hasSecret: !!secret,
            configured: !!String(config.appId || '') && !!secret,
            hasQr: !!String(config.qr || ''),
        };
    }

    function isConfigured(): boolean {
        return publicConfig().configured;
    }

    // ---------- Ed25519 签名（回调验签 / 回调地址验证） ----------
    function deriveKeys(secret: string): { privateKey: KeyObject; publicKey: KeyObject } | null {
        let seed = String(secret || '');
        if (!seed) return null;
        while (Buffer.byteLength(seed, 'utf8') < 32) seed += seed;
        const seedBuf = Buffer.from(seed, 'utf8').subarray(0, 32);
        const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, seedBuf]), format: 'der', type: 'pkcs8' });
        return { privateKey, publicKey: createPublicKey(privateKey) };
    }

    function verifySignature(timestamp: string, rawBody: Buffer | string, signatureHex: string): boolean {
        const keys = deriveKeys(secretOf(read().config));
        if (!keys) return false;
        const sig = Buffer.from(String(signatureHex || ''), 'hex');
        if (sig.length !== 64) return false;
        const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
        const message = Buffer.concat([Buffer.from(String(timestamp || ''), 'utf8'), body]);
        try { return verify(null, message, keys.publicKey, sig); }
        catch { return false; }
    }

    function signValidation(plainToken: string, eventTs: string): string {
        const keys = deriveKeys(secretOf(read().config));
        if (!keys) throw new Error('尚未配置机器人 AppSecret');
        const message = Buffer.from(`${String(eventTs || '')}${String(plainToken || '')}`, 'utf8');
        return sign(null, message, keys.privateKey).toString('hex');
    }

    // ---------- 绑定码 / openid 绑定 ----------
    function prunePending(data: QqBotData): void {
        const time = now();
        for (const [code, entry] of Object.entries(data.pending)) {
            if (!entry || Number(entry.expiresAt || 0) < time) delete data.pending[code];
        }
    }

    function createBindCode(ownerId: string): { code: string; expiresAt: number } {
        if (!ownerId) throw new Error('缺少用户标识');
        const data = read();
        prunePending(data);
        for (const [code, entry] of Object.entries(data.pending)) {
            if (entry.ownerId === ownerId) delete data.pending[code];
        }
        let code = '';
        do { code = String(randomInt(100000, 1000000)); }
        while (data.pending[code]);
        data.pending[code] = { ownerId, expiresAt: now() + BIND_CODE_TTL_MS };
        write(data);
        return { code, expiresAt: data.pending[code].expiresAt };
    }

    function consumeBindCode(code: string, openid: string, nickname = ''): string | null {
        const data = read();
        prunePending(data);
        const key = String(code || '');
        const entry = data.pending[key];
        if (!entry) return null;
        delete data.pending[key];
        data.bindings[entry.ownerId] = {
            openid: String(openid || ''),
            boundAt: now(),
            nickname: String(nickname || '').slice(0, 60),
        };
        write(data);
        return entry.ownerId;
    }

    function getBinding(ownerId: string): QqBotBinding | null {
        const binding = read().bindings[ownerId];
        if (!binding || !binding.openid) return null;
        return {
            openid: String(binding.openid),
            boundAt: Number(binding.boundAt || 0),
            nickname: String(binding.nickname || ''),
        };
    }

    function unbind(ownerId: string): boolean {
        const data = read();
        const existed = !!data.bindings[ownerId];
        delete data.bindings[ownerId];
        write(data);
        return existed;
    }

    function maskOpenid(openid: string): string {
        const value = String(openid || '');
        if (value.length <= 8) return value;
        return `${value.slice(0, 4)}****${value.slice(-4)}`;
    }

    function statusFor(ownerId: string): QqBotStatus {
        const config = publicConfig();
        const binding = ownerId ? getBinding(ownerId) : null;
        const data = read();
        prunePending(data);
        const pending = Object.entries(data.pending).find(([, entry]) => entry.ownerId === ownerId);
        return {
            configured: config.configured,
            enabled: config.enabled,
            botQQ: config.botQQ,
            hasQr: config.hasQr,
            bound: !!binding,
            openidMasked: binding ? maskOpenid(binding.openid) : '',
            boundAt: binding ? binding.boundAt : 0,
            pendingCode: pending ? pending[0] : '',
            pendingExpiresAt: pending ? pending[1].expiresAt : 0,
        };
    }

    // ---------- 机器人二维码（管理员上传，供普通用户扫码加好友） ----------
    function setQr(input: string): string {
        const value = String(input || '');
        const data = read();
        if (!value) {
            delete data.config.qr;
            write(data);
            return '';
        }
        if (!QR_PATTERN.test(value)) throw botError('二维码图片格式无效，请上传 png / jpg / webp 图片', 'INVALID_QR');
        if (value.length > QR_MAX_LENGTH) throw botError('二维码图片过大，请压缩到 800KB 以内', 'QR_TOO_LARGE');
        data.config.qr = value;
        write(data);
        return value;
    }

    function getQr(): string {
        return String(read().config.qr || '');
    }

    // ---------- 发送单聊消息 ----------
    async function accessToken(): Promise<string> {
        const data = read();
        const appId = String(data.config.appId || '');
        const clientSecret = secretOf(data.config);
        if (!appId || !clientSecret) throw new Error('管理员尚未配置 QQ 机器人');
        const time = now();
        if (tokenCache.token && tokenCache.appId === appId && tokenCache.expiresAt > time) return tokenCache.token;
        const response = await fetch(`${API_BASE}/app/getAppAccessToken`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appId, clientSecret }),
        });
        const payload: any = await response.json().catch(() => ({}));
        const token = String(payload?.access_token || '');
        if (!token) throw new Error(`获取机器人凭证失败：${payload?.message || payload?.err_code || response.status}`);
        const expiresIn = Number(payload?.expires_in || 7200);
        tokenCache = { token, appId, expiresAt: time + Math.max(60, expiresIn - 120) * 1000 };
        return token;
    }

    function quotaOk(data: QqBotData, openid: string): boolean {
        const day = new Date(now()).toISOString().slice(0, 10);
        if (data.stats.day !== day) {
            data.stats.day = day;
            data.stats.perOpenid = {};
        }
        const used = Number(data.stats.perOpenid?.[openid] || 0);
        if (used >= PER_OPENID_DAILY_LIMIT) return false;
        const last = Number(lastSentAt.get(openid) || 0);
        return now() - last >= PER_OPENID_MIN_INTERVAL_MS;
    }

    async function sendC2C(openid: string, content: string, options: QqBotSendOptions = {}): Promise<QqBotSendResult> {
        const target = String(openid || '').trim();
        if (!target) throw new Error('缺少接收人 openid');
        const data = read();
        if (!quotaOk(data, target)) {
            lastSentAt.set(target, now());
            return { ok: false, skipped: true, reason: 'rate_limited' };
        }
        const token = await accessToken();
        const body: Record<string, unknown> = { content: String(content || '').slice(0, MAX_CONTENT), msg_type: 0 };
        if (options.msgId) {
            body.msg_id = String(options.msgId);
            body.msg_seq = Number(options.msgSeq || 1);
        }
        if (options.eventId) body.event_id = String(options.eventId);
        const response = await fetch(`${API_BASE}/v2/users/${encodeURIComponent(target)}/messages`, {
            method: 'POST',
            headers: { Authorization: `QQBot ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
            body: JSON.stringify(body),
        });
        const payload: any = await response.json().catch(() => ({}));
        lastSentAt.set(target, now());
        const errCode = Number(payload?.err_code || 0);
        const ok = response.ok && !errCode;
        if (ok) {
            const fresh = read();
            const day = new Date(now()).toISOString().slice(0, 10);
            if (fresh.stats.day !== day) {
                fresh.stats.day = day;
                fresh.stats.perOpenid = {};
            }
            fresh.stats.perOpenid = { ...(fresh.stats.perOpenid || {}) };
            fresh.stats.perOpenid[target] = Number(fresh.stats.perOpenid[target] || 0) + 1;
            write(fresh);
        }
        return { ok, errCode, message: String(payload?.message || ''), id: String(payload?.id || '') };
    }

    async function sendToOwner(ownerId: string, title: string, text: string): Promise<QqBotSendResult> {
        const binding = getBinding(ownerId);
        if (!binding) return { ok: false, skipped: true, reason: 'not_bound' };
        if (!publicConfig().enabled) return { ok: false, skipped: true, reason: 'disabled' };
        const content = [String(title || '').trim(), String(text || '').trim()].filter(Boolean).join('\n');
        return sendC2C(binding.openid, content);
    }

    // ---------- 事件处理 ----------
    function handleEvent(payload: any): QqBotEventResult {
        const type = String(payload?.t || '');
        const data = payload?.d || {};
        if (type === 'C2C_MESSAGE_CREATE') {
            const author = data.author || {};
            const openid = String(author.user_openid || author.id || '');
            const content = String(data.content || '').trim();
            const msgId = String(data.id || '');
            if (!openid) return { openid: '', reply: null };
            const match = content.match(/\b(\d{6})\b/);
            if (match) {
                const ownerId = consumeBindCode(match[1], openid, String(author.username || ''));
                if (ownerId) {
                    return { openid, reply: { content: '✅ 绑定成功，之后你的农场通知会通过我推送给你。', msgId } };
                }
                return { openid, reply: { content: '⚠️ 绑定码无效或已过期，请回到面板「通用设置 → 消息通知」重新生成。', msgId } };
            }
            return { openid, reply: { content: '请发送面板「通用设置 → 消息通知」里生成的 6 位绑定码完成绑定。', msgId } };
        }
        if (type === 'FRIEND_ADD') {
            const openid = String(data.user_openid || data.openid || data.author?.user_openid || '');
            return {
                openid,
                reply: openid ? { content: '你好！请发送面板「通用设置 → 消息通知」里生成的 6 位绑定码完成绑定。' } : null,
            };
        }
        return { openid: '', reply: null };
    }

    function saveConfig(input: QqBotConfigInput): QqBotPublicConfig {
        const data = read();
        const config: QqBotConfig = { ...data.config };
        if (input.appId !== undefined) config.appId = String(input.appId || '').trim();
        if (input.botQQ !== undefined) {
            const value = String(input.botQQ || '').trim();
            if (value && !/^\d{5,12}$/.test(value)) throw botError('机器人 QQ 号格式无效，请填写 5–12 位数字', 'INVALID_BOT_QQ');
            config.botQQ = value;
        }
        if (input.clientSecret !== undefined) {
            const value = String(input.clientSecret || '').trim();
            config.sealedSecret = value ? sealPanelSecret(value, SECRET_CONTEXT) : '';
        }
        if (input.enabled !== undefined) config.enabled = input.enabled !== false;
        data.config = config;
        tokenCache = { token: '', expiresAt: 0, appId: '' };
        write(data);
        return publicConfig(data);
    }

    return {
        read,
        publicConfig,
        isConfigured,
        saveConfig,
        verifySignature,
        signValidation,
        createBindCode,
        consumeBindCode,
        getBinding,
        unbind,
        statusFor,
        sendC2C,
        sendToOwner,
        handleEvent,
        setQr,
        getQr,
    };
}

export const qqBot = createQqBot();
