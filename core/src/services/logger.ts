export {};
const fs = require('node:fs');
const path = require('node:path');
const { ensureDataDir } = require('../config/runtime-paths');

let winston: any = null;
try {
    winston = require('winston');
} catch {
    winston = null;
}

function systemLogTimestamp(): string {
    const timeZone = 'Asia/Shanghai';
    return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date()) + ' [' + timeZone + ']';
}

const DIAGNOSTIC_CODE_KEY_RE = /^(?:disconnect|close|error|http|status|exit|reason)Code$/i;
const SENSITIVE_KEY_RE = /code|token|password|passwd|auth|ticket|cookie|session/i;

const ANSI_ESCAPE_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;

function stripAnsi(input: any): string {
    return String(input ?? '').replace(ANSI_ESCAPE_RE, '').replace(/\u0000/g, '');
}

function shouldColorizeConsole(): boolean {
    if (process.env.LOG_COLOR === '1') return true;
    if (process.env.NO_COLOR || process.env.LOG_COLOR === '0' || process.env.FARM_LAUNCHER_MANAGED === '1') {
        return false;
    }
    return Boolean(process.stdout && process.stdout.isTTY);
}

function redactString(input: any): string {
    let text = stripAnsi(input);
    text = text.replace(/([?&](?:code|token|ticket|password)=)[^&\s]+/gi, '$1[REDACTED]');
    text = text.replace(/(Bearer\s+)[\w.-]+/gi, '$1[REDACTED]');
    return text;
}

function sanitizeMeta(value: any, depth = 0): any {
    if (depth > 4) return '[Truncated]';
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return redactString(value);
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(v => sanitizeMeta(v, depth + 1));

    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
        if (DIAGNOSTIC_CODE_KEY_RE.test(k) && typeof v === 'number' && Number.isSafeInteger(v)) {
            out[k] = v;
        } else if (SENSITIVE_KEY_RE.test(String(k))) {
            out[k] = '[REDACTED]';
        } else {
            out[k] = sanitizeMeta(v, depth + 1);
        }
    }
    return out;
}

let fallbackLogDir: string | null = null;

function ensureFallbackLogDir(): string {
    if (fallbackLogDir) return fallbackLogDir;
    const dataDir = ensureDataDir();
    const dir = path.join(dataDir, 'logs');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fallbackLogDir = dir;
    return fallbackLogDir;
}

function appendFallbackLog(level: string, moduleName: string, message: string, meta: any): void {
    try {
        const dir = ensureFallbackLogDir();
        const payload = {
            ts: systemLogTimestamp(),
            level,
            module: moduleName,
            message: redactString(message),
            meta: sanitizeMeta(meta || {}),
        };
        const line = `${JSON.stringify(payload)}\n`;
        fs.appendFileSync(path.join(dir, 'combined.log'), line, 'utf8');
        if (level === 'error') {
            fs.appendFileSync(path.join(dir, 'error.log'), line, 'utf8');
        }
    } catch {
        // ignore file write errors in fallback mode
    }
}

interface ModuleLogger {
    info: (message: string, meta?: any) => void;
    warn: (message: string, meta?: any) => void;
    error: (message: string, meta?: any) => void;
    debug: (message: string, meta?: any) => void;
}

function createConsoleFallback(moduleName: string): ModuleLogger {
    const write = (level: string, message: string, meta: any) => {
        const ts = systemLogTimestamp();
        const safeMsg = redactString(message);
        const safeMeta = sanitizeMeta(meta);
        appendFallbackLog(level, moduleName, safeMsg, safeMeta);
        if (safeMeta && Object.keys(safeMeta).length > 0) {
            console.warn(`[${ts}] [${level}] [${moduleName}] ${safeMsg} ${JSON.stringify(safeMeta)}`);
        } else {
            console.warn(`[${ts}] [${level}] [${moduleName}] ${safeMsg}`);
        }
    };
    return {
        info: (message: string, meta?: any) => write('info', message, meta),
        warn: (message: string, meta?: any) => write('warn', message, meta),
        error: (message: string, meta?: any) => write('error', message, meta),
        debug: (message: string, meta?: any) => write('debug', message, meta),
    };
}

let rootLogger: any = null;

function getRootLogger(): any {
    if (rootLogger) return rootLogger;

    if (!winston) {
        rootLogger = null;
        return rootLogger;
    }

    const dataDir = ensureDataDir();
    const logDir = path.join(dataDir, 'logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });

    const level = String(process.env.LOG_LEVEL || 'info').toLowerCase();
    const { combine, timestamp, errors, json, colorize, printf } = winston.format;

    const systemTimestamp = () => timestamp({ format: systemLogTimestamp });

    const consoleFormats = [
        ...(shouldColorizeConsole() ? [colorize()] : []),
        systemTimestamp(),
        errors({ stack: true }),
        printf((info: any) => {
            const moduleName = info.module ? `[${info.module}] ` : '';
            const msg = redactString(info.message || '');
            const meta = { ...info };
            delete meta.level;
            delete meta.message;
            delete meta.timestamp;
            delete meta.app;
            delete meta.module;
            const safeMeta = sanitizeMeta(meta);
            const hasMeta = safeMeta && Object.keys(safeMeta).length > 0;
            return `${info.timestamp} [${info.level}] ${moduleName}${msg}${hasMeta ? ` ${JSON.stringify(safeMeta)}` : ''}`;
        }),
    ];

    rootLogger = winston.createLogger({
        level,
        defaultMeta: { app: 'farm-helper' },
        transports: [
            new winston.transports.Console({
                format: combine(...consoleFormats),
            }),
            new winston.transports.File({
                filename: path.join(logDir, 'combined.log'),
                format: combine(systemTimestamp(), errors({ stack: true }), json()),
            }),
            new winston.transports.File({
                filename: path.join(logDir, 'error.log'),
                level: 'error',
                format: combine(systemTimestamp(), errors({ stack: true }), json()),
            }),
        ],
    });

    return rootLogger;
}

function createModuleLogger(moduleName = 'app'): ModuleLogger {
    const moduleTag = String(moduleName || 'app');
    const root = getRootLogger();
    if (!root) return createConsoleFallback(moduleTag);

    const child = root.child({ module: moduleTag });
    return {
        info(message: string, meta = {}) {
            child.info(redactString(message), sanitizeMeta(meta));
        },
        warn(message: string, meta = {}) {
            child.warn(redactString(message), sanitizeMeta(meta));
        },
        error(message: string, meta = {}) {
            child.error(redactString(message), sanitizeMeta(meta));
        },
        debug(message: string, meta = {}) {
            child.debug(redactString(message), sanitizeMeta(meta));
        },
    };
}

module.exports = {
    createModuleLogger,
    sanitizeMeta,
    redactString,
    stripAnsi,
    shouldColorizeConsole,
};
