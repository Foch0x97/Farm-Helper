import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { inPanelTransaction, insertAudit, withPanelDatabase } from './panel-database';
import { openPanelSecret, sealPanelSecret } from './panel-secrets';
import { ADMIN_OWNER_ID } from './panel-users';
import { renderQrSvg } from '../utils/qr-svg';

const { getDataFile } = require('../config/runtime-paths');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_ISSUER = '经典农场助手';
const TOTP_PERIOD_SEC = 30;
const TOTP_DIGITS = 6;

function panelDbTarget(): string {
    return getDataFile('panel-users.json');
}

function totpSealContext(actor: string): string {
    return `totp:${actor}`;
}

export function encodeBase32(bytes: Buffer): string {
    let output = '';
    let buffer = 0;
    let bits = 0;
    for (const byte of bytes) {
        buffer = (buffer << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            bits -= 5;
            output += BASE32_ALPHABET[(buffer >>> bits) & 31];
        }
    }
    if (bits > 0) {
        output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
    }
    return output;
}

export function parseBase32Key(secret: string): Buffer {
    const normalized = String(secret || '').toUpperCase().replace(/\s+/g, '').replace(/=+$/, '');
    if (!/^[A-Z2-7]{32,104}$/.test(normalized)) {
        throw new Error('TOTP 密钥格式无效');
    }
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (const char of normalized) {
        buffer = (buffer << 5) | BASE32_ALPHABET.indexOf(char);
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >>> bits) & 255);
            buffer &= (1 << bits) - 1;
        }
    }
    if (buffer !== 0 || bits >= 5) {
        throw new Error('TOTP 密钥格式无效');
    }
    return Buffer.from(bytes);
}

export function generateTotpCode(secretOrKey: string | Buffer, time = Date.now()): string {
    const key = Buffer.isBuffer(secretOrKey) ? secretOrKey : parseBase32Key(secretOrKey);
    const step = Math.floor(time / (TOTP_PERIOD_SEC * 1000));
    const movingFactor = Buffer.alloc(8);
    movingFactor.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', key).update(movingFactor).digest();
    const offset = digest[digest.length - 1] & 15;
    return ((digest.readUInt32BE(offset) & 0x7fffffff) % (10 ** TOTP_DIGITS))
        .toString()
        .padStart(TOTP_DIGITS, '0');
}

function normalizeTotpInput(input: unknown): string {
    if (typeof input !== 'string') return '';
    return input.replace(/\s+/g, '');
}

function verifyKeyWithReplay(key: Buffer, input: unknown, time = Date.now()): boolean {
    const cleaned = normalizeTotpInput(input);
    if (!/^\d{6}$/.test(cleaned)) return false;
    const counter = Math.floor(time / (TOTP_PERIOD_SEC * 1000));
    const matchingStep = [counter, counter - 1, counter + 1].find(step => {
        if (step < 0) return false;
        const movingFactor = Buffer.alloc(8);
        movingFactor.writeBigUInt64BE(BigInt(step));
        const digest = createHmac('sha1', key).update(movingFactor).digest();
        const offset = digest[digest.length - 1] & 15;
        const code = ((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
        return timingSafeEqual(Buffer.from(cleaned), Buffer.from(code));
    });
    if (matchingStep === undefined) return false;
    const scope = 'totp-step:' + createHash('sha256').update(key).digest('hex');
    return withPanelDatabase(panelDbTarget(), db => inPanelTransaction(db, () => {
        const existing = db.get('SELECT revision FROM panel_meta WHERE section = ?', [scope]);
        if (existing && Number(existing.revision) >= matchingStep) return false;
        db.run(`INSERT INTO panel_meta (section, revision, metadata) VALUES (?, ?, '{}')
            ON CONFLICT(section) DO UPDATE SET revision = excluded.revision`, [scope, matchingStep]);
        return true;
    }));
}

export function buildOtpAuthUri(accountLabel: string, secret: string): string {
    const safeLabel = String(accountLabel || 'user').trim() || 'user';
    const label = `${encodeURIComponent(TOTP_ISSUER)}:${encodeURIComponent(safeLabel)}`;
    const params = new URLSearchParams({
        secret,
        issuer: TOTP_ISSUER,
        algorithm: 'SHA1',
        digits: String(TOTP_DIGITS),
        period: String(TOTP_PERIOD_SEC),
    });
    return `otpauth://totp/${label}?${params.toString()}`;
}

export interface TotpStatus {
    enabled: boolean;
    pending: boolean;
    envManaged: boolean;
    enabledAt: number | null;
}

export interface TotpSetupPayload {
    secret: string;
    formattedSecret: string;
    otpauthUrl: string;
    qrSvg: string;
    issuer: string;
    accountLabel: string;
}

function getEnvAdminTotpSecret(): string {
    return String(process.env.FARM_ADMIN_TOTP_SECRET || '').trim();
}

export function getActorTotpStatus(actor: string): TotpStatus {
    if (actor === ADMIN_OWNER_ID && getEnvAdminTotpSecret()) {
        return { enabled: true, pending: false, envManaged: true, enabledAt: null };
    }
    return withPanelDatabase(panelDbTarget(), db => {
        const row = db.get('SELECT enabled, enabled_at FROM panel_totp WHERE actor = ?', [actor]);
        if (!row) {
            return { enabled: false, pending: false, envManaged: false, enabledAt: null };
        }
        const enabled = Number(row.enabled) === 1;
        return {
            enabled,
            pending: !enabled,
            envManaged: false,
            enabledAt: enabled && row.enabled_at ? Number(row.enabled_at) : null,
        };
    });
}

export function isActorTotpEnabled(actor: string): boolean {
    return getActorTotpStatus(actor).enabled;
}

export function listTotpEnabledActors(): Set<string> {
    const enabled = new Set<string>();
    if (getEnvAdminTotpSecret()) enabled.add(ADMIN_OWNER_ID);
    return withPanelDatabase(panelDbTarget(), db => {
        const rows = db.all('SELECT actor FROM panel_totp WHERE enabled = 1');
        for (const row of rows) {
            if (row?.actor) enabled.add(String(row.actor));
        }
        return enabled;
    });
}

export function startActorTotpSetup(actor: string, accountLabel: string): TotpSetupPayload {
    if (actor === ADMIN_OWNER_ID && getEnvAdminTotpSecret()) {
        throw Object.assign(new Error('当前管理员二次验证由环境变量托管，无需在页面重复绑定'), { code: 'TOTP_ENV_MANAGED' });
    }
    const existing = getActorTotpStatus(actor);
    if (existing.enabled) {
        throw Object.assign(new Error('当前账号已开启二次验证，如需更换请先关闭再重新绑定'), { code: 'TOTP_ALREADY_ENABLED' });
    }
    const secret = encodeBase32(randomBytes(20)); // 32-char Base32 (160-bit)
    const sealed = sealPanelSecret(secret, totpSealContext(actor));
    const now = Date.now();
    withPanelDatabase(panelDbTarget(), db => inPanelTransaction(db, () => {
        db.run(`INSERT INTO panel_totp (actor, sealed_secret, enabled, created_at, enabled_at)
            VALUES (?, ?, 0, ?, NULL)
            ON CONFLICT(actor) DO UPDATE SET sealed_secret = excluded.sealed_secret, enabled = 0, created_at = excluded.created_at, enabled_at = NULL`,
        [actor, sealed, now]);
    }));

    const otpauthUrl = buildOtpAuthUri(accountLabel, secret);
    const qrSvg = renderQrSvg(otpauthUrl);
    return {
        secret,
        formattedSecret: secret.replace(/(.{4})/g, '$1 ').trim(),
        otpauthUrl,
        qrSvg,
        issuer: TOTP_ISSUER,
        accountLabel,
    };
}

export function enableActorTotp(actor: string, code: unknown, time = Date.now()): TotpStatus {
    if (actor === ADMIN_OWNER_ID && getEnvAdminTotpSecret()) {
        throw Object.assign(new Error('当前管理员二次验证由环境变量托管'), { code: 'TOTP_ENV_MANAGED' });
    }
    const row = withPanelDatabase(panelDbTarget(), db => db.get(
        'SELECT sealed_secret, enabled FROM panel_totp WHERE actor = ?',
        [actor],
    ));
    if (!row || !row.sealed_secret) {
        throw Object.assign(new Error('请先生成绑定二维码后再验证开启'), { code: 'TOTP_NOT_INITIALIZED' });
    }
    if (Number(row.enabled) === 1) {
        throw Object.assign(new Error('二次验证已开启'), { code: 'TOTP_ALREADY_ENABLED' });
    }
    const secret = openPanelSecret(String(row.sealed_secret), totpSealContext(actor));
    const key = parseBase32Key(secret);
    if (!verifyKeyWithReplay(key, code, time)) {
        throw Object.assign(new Error('六位动态验证码无效或已过期，请核对手机时间后重试'), { code: 'TOTP_INVALID_CODE' });
    }
    const now = Date.now();
    withPanelDatabase(panelDbTarget(), db => inPanelTransaction(db, () => {
        db.run('UPDATE panel_totp SET enabled = 1, enabled_at = ? WHERE actor = ?', [now, actor]);
        insertAudit(db, { actor, action: '开启二次验证', target: actor, at: now });
    }));
    return { enabled: true, pending: false, envManaged: false, enabledAt: now };
}

export function disableActorTotp(actor: string, code: unknown, time = Date.now()): TotpStatus {
    if (actor === ADMIN_OWNER_ID && getEnvAdminTotpSecret()) {
        throw Object.assign(new Error('当前管理员二次验证由环境变量托管，请在部署环境中修改配置'), { code: 'TOTP_ENV_MANAGED' });
    }
    const row = withPanelDatabase(panelDbTarget(), db => db.get(
        'SELECT sealed_secret, enabled FROM panel_totp WHERE actor = ?',
        [actor],
    ));
    if (!row || Number(row.enabled) !== 1 || !row.sealed_secret) {
        throw Object.assign(new Error('当前账号尚未开启二次验证'), { code: 'TOTP_NOT_ENABLED' });
    }
    const secret = openPanelSecret(String(row.sealed_secret), totpSealContext(actor));
    const key = parseBase32Key(secret);
    if (!verifyKeyWithReplay(key, code, time)) {
        throw Object.assign(new Error('六位动态验证码无效，请重新输入'), { code: 'TOTP_INVALID_CODE' });
    }
    const now = Date.now();
    withPanelDatabase(panelDbTarget(), db => inPanelTransaction(db, () => {
        db.run('DELETE FROM panel_totp WHERE actor = ?', [actor]);
        insertAudit(db, { actor, action: '关闭二次验证', target: actor, at: now });
    }));
    return { enabled: false, pending: false, envManaged: false, enabledAt: null };
}

export function resetUserTotpByAdmin(userId: string, adminActor = ADMIN_OWNER_ID): boolean {
    if (!userId || userId === ADMIN_OWNER_ID) {
        throw Object.assign(new Error('仅可重置普通用户的二次验证'), { code: 'INVALID_PANEL_USER' });
    }
    const now = Date.now();
    return withPanelDatabase(panelDbTarget(), db => inPanelTransaction(db, () => {
        const existing = db.get('SELECT actor FROM panel_totp WHERE actor = ?', [userId]);
        if (!existing) return false;
        db.run('DELETE FROM panel_totp WHERE actor = ?', [userId]);
        insertAudit(db, { actor: adminActor, action: '重置用户二次验证', target: userId, at: now });
        return true;
    }));
}

export function verifyActorTotp(actor: string, input: unknown, time = Date.now()): boolean {
    if (actor === ADMIN_OWNER_ID) {
        const envSecret = getEnvAdminTotpSecret();
        if (envSecret) {
            const key = parseBase32Key(envSecret);
            return verifyKeyWithReplay(key, input, time);
        }
    }
    const row = withPanelDatabase(panelDbTarget(), db => db.get(
        'SELECT sealed_secret, enabled FROM panel_totp WHERE actor = ?',
        [actor],
    ));
    if (!row || Number(row.enabled) !== 1 || !row.sealed_secret) {
        return true;
    }
    const secret = openPanelSecret(String(row.sealed_secret), totpSealContext(actor));
    const key = parseBase32Key(secret);
    return verifyKeyWithReplay(key, input, time);
}
