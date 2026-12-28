import type { ChildProcess } from 'node:child_process';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

/**
 * 内置 NapCat 运行时：随 Farm-Helper 一起启动，接管 companion 模式所需的
 * WebUI / OpenAuth 插件。所有可变数据放在 <dataDir>/napcat 下，随用户数据目录持久化。
 *
 * 只有打包时内置了 runtime/napcat（Windows 单文件图形化版本）才会启用；
 * Linux/macOS 与源码运行保持原有 Docker 伴生 / 外接网关行为。
 */

const BUNDLED_FLAG = 'FARM_NAPCAT_BUNDLED';
const NAPCAT_ENV_KEYS = ['NAPCAT_TOKEN_FILE', 'NAPCAT_WEBUI_URL', 'NAPCAT_OPENAUTH_URL'] as const;
const WEBUI_START_PORT = 6099;
const WEBUI_PORT_RANGE = 100;
const LOG_ROTATE_BYTES = 5 * 1024 * 1024;

interface BundledNapCatState {
    child: ChildProcess | null;
    port: number;
    ready: Promise<boolean>;
    logStream: fs.WriteStream;
}

interface BundledNapCatOptions {
    runtimeDir?: string;
    dataDir?: string;
}

const runtimeState: {
    state: BundledNapCatState | null;
    logPath: string;
    exitHandlerRegistered: boolean;
} = {
    state: null,
    logPath: '',
    exitHandlerRegistered: false,
};

export function isBundledLocalNapCat(): boolean {
    return process.env[BUNDLED_FLAG] === '1';
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function ensureDir(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
}

function appendLog(line: string): void {
    if (!runtimeState.logPath) return;
    try {
        fs.appendFileSync(runtimeState.logPath, `[${new Date().toISOString()}] [farm-helper] ${line}\r\n`, 'utf8');
    } catch {
        // ignore logging failures
    }
}

function writeJson(file: string, value: unknown): void {
    ensureDir(path.dirname(file));
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
}

function readJson(file: string, fallback: Record<string, any>): Record<string, any> {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
        // ignore invalid/missing config
    }
    return fallback;
}

function canListen(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const server = net.createServer();
        server.unref();
        server.once('error', () => resolve(false));
        server.listen(port, '127.0.0.1', () => {
            server.close(() => resolve(true));
        });
    });
}

async function findFreePort(startPort = WEBUI_START_PORT, endPort = startPort + WEBUI_PORT_RANGE): Promise<number> {
    for (let port = startPort; port <= endPort; port += 1) {
        if (await canListen(port)) return port;
    }
    throw new Error(`no free local port in range ${startPort}-${endPort}`);
}

function waitForPort(port: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
        const attempt = (): void => {
            if (Date.now() > deadline) {
                reject(new Error(`timed out waiting for 127.0.0.1:${port}`));
                return;
            }
            const socket = net.createConnection({ host: '127.0.0.1', port });
            let settled = false;
            socket.setTimeout(800);
            const fail = (): void => {
                if (settled) return;
                settled = true;
                socket.destroy();
                setTimeout(attempt, 250);
            };
            socket.once('connect', () => {
                if (settled) return;
                settled = true;
                socket.end();
                resolve();
            });
            socket.once('error', fail);
            socket.once('timeout', fail);
        };
        attempt();
    });
}

function httpPostJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status?: number; body?: any }> {
    return new Promise((resolve, reject) => {
        const payload = Buffer.from(JSON.stringify(body || {}), 'utf8');
        const req = http.request(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': payload.length,
                ...headers,
            },
            timeout: 3000,
        }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
                let parsed: any = null;
                try {
                    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                } catch {
                    // ignore non-JSON
                }
                resolve({ status: res.statusCode, body: parsed });
            });
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('http request timeout')));
        req.end(payload);
    });
}

async function waitForQrReady(port: number, token: string, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    const hash = crypto.createHash('sha256').update(`${token}.napcat`).digest('hex');
    let credential = '';
    while (Date.now() < deadline) {
        try {
            if (!credential) {
                const login = await httpPostJson(`http://127.0.0.1:${port}/api/auth/login`, { hash });
                const body = login.body || {};
                const value = String((body.data && body.data.Credential) || body.Credential || '').trim();
                if (login.status === 200 && value) {
                    credential = value;
                } else {
                    await sleep(400);
                    continue;
                }
            }
            const qr = await httpPostJson(`http://127.0.0.1:${port}/api/QQLogin/GetQQLoginQrcode`, {}, {
                Authorization: `Bearer ${credential}`,
            });
            if (qr.status === 200 && qr.body && Number(qr.body.code) === 0 && qr.body.data && qr.body.data.qrcode) {
                return true;
            }
        } catch {
            // NapCat still starting / network not ready yet
        }
        await sleep(400);
    }
    return false;
}

function killTreeSync(child: ChildProcess | null): void {
    if (!child || !child.pid) return;
    if (process.platform === 'win32') {
        try {
            spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
                windowsHide: true,
                stdio: 'ignore',
                timeout: 8000,
            });
        } catch {
            // ignore
        }
        return;
    }
    try {
        child.kill('SIGTERM');
    } catch {
        // ignore
    }
}

function clearLocalNapCatEnv(): void {
    for (const key of NAPCAT_ENV_KEYS) {
        delete process.env[key];
    }
}

/**
 * 启动内置 NapCat。同步完成配置/环境变量准备后启动子进程，返回就绪 Promise。
 * 失败不会阻止 Farm-Helper 主程序启动，仅记录日志。
 */
export async function startBundledNapCat(options: BundledNapCatOptions = {}): Promise<boolean> {
    if (runtimeState.state) return runtimeState.state.ready;
    if (String(process.env.FARM_LOCAL_NAPCAT || '1') === '0') return false;
    // 显式指定了外部 NapCat 网关（自行部署场景）时不启动内置运行时。
    if (NAPCAT_ENV_KEYS.some(key => Boolean(process.env[key]))) return false;

    const runtimeDir = options.runtimeDir || path.resolve(__dirname, '..', '..', '..', '..', 'runtime');
    const napcatDir = path.join(runtimeDir, 'napcat');
    const nodeExe = path.join(napcatDir, 'node.exe');
    const indexJs = path.join(napcatDir, 'index.js');
    if (!fs.existsSync(nodeExe) || !fs.existsSync(indexJs)) return false;

    const dataDir = options.dataDir || path.resolve(process.cwd(), 'data');
    const napcatDataDir = path.join(dataDir, 'napcat');
    const configDir = path.join(napcatDataDir, 'config');
    const pluginsDir = path.join(napcatDataDir, 'plugins');
    const pluginConfigDir = path.join(configDir, 'plugins', 'qq-miniapp-openauth');
    const tmpDir = path.join(napcatDataDir, 'tmp');
    const logDir = path.join(dataDir, 'logs');
    ensureDir(logDir);
    ensureDir(configDir);
    ensureDir(pluginsDir);
    ensureDir(pluginConfigDir);
    ensureDir(tmpDir);
    ensureDir(path.join(napcatDataDir, 'logs'));

    runtimeState.logPath = path.join(logDir, 'napcat.log');
    try {
        const stat = fs.statSync(runtimeState.logPath);
        if (stat.size > LOG_ROTATE_BYTES) {
            const old = path.join(logDir, 'napcat.log.1');
            try { fs.rmSync(old, { force: true }); } catch { /* ignore */ }
            fs.renameSync(runtimeState.logPath, old);
        }
    } catch {
        // no existing log
    }

    const tokenFile = path.join(napcatDataDir, 'token.txt');
    let token = '';
    try {
        token = fs.readFileSync(tokenFile, 'utf8').trim();
    } catch {
        token = '';
    }
    if (!token) {
        token = `fh_${crypto.randomBytes(32).toString('hex')}`;
        fs.writeFileSync(tokenFile, token, 'utf8');
    }

    const port = await findFreePort();

    const pluginSrc = path.join(napcatDir, 'plugins', 'qq-miniapp-openauth');
    const pluginDst = path.join(pluginsDir, 'qq-miniapp-openauth');
    ensureDir(pluginDst);
    for (const file of ['index.mjs', 'package.json']) {
        const src = path.join(pluginSrc, file);
        if (fs.existsSync(src)) {
            try {
                fs.copyFileSync(src, path.join(pluginDst, file));
            } catch {
                // ignore copy failure; plugin may still exist from previous run
            }
        }
    }

    writeJson(path.join(configDir, 'webui.json'), {
        host: '127.0.0.1',
        port,
        token,
        loginRate: 10,
    });
    const napcatConfigPath = path.join(configDir, 'napcat.json');
    if (!fs.existsSync(napcatConfigPath)) {
        writeJson(napcatConfigPath, {
            packetBackend: 'auto',
            fileLogLevel: 'info',
            consoleLog: true,
            o3HookMode: 1,
            consoleLogLevel: 'info',
            fileLog: true,
        });
    }
    const pluginConfigFile = path.join(pluginConfigDir, 'config.json');
    const pluginConfig = readJson(pluginConfigFile, {});
    if (pluginConfig.token !== token) {
        writeJson(pluginConfigFile, { ...pluginConfig, token });
    }
    const pluginsStatePath = path.join(configDir, 'plugins.json');
    const pluginsState = readJson(pluginsStatePath, {});
    if (pluginsState['qq-miniapp-openauth'] !== true) {
        writeJson(pluginsStatePath, { ...pluginsState, 'qq-miniapp-openauth': true });
    }

    // 让现有 companion（原 Docker 伴生）登录实现直接指向本地内置 NapCat。
    process.env[BUNDLED_FLAG] = '1';
    process.env.NAPCAT_TOKEN_FILE = tokenFile;
    process.env.NAPCAT_WEBUI_URL = `http://127.0.0.1:${port}/api`;
    process.env.NAPCAT_OPENAUTH_URL = `http://127.0.0.1:${port}/plugin/qq-miniapp-openauth/api`;

    const logStream = fs.createWriteStream(runtimeState.logPath, { flags: 'a' });
    logStream.on('error', () => { /* ignore log stream failures */ });
    const childEnv = {
        ...process.env,
        NAPCAT_WEBUI_SECRET_KEY: token,
        NAPCAT_WEBUI_PREFERRED_PORT: String(port),
        NAPCAT_WORKDIR: napcatDataDir,
        TEMP: tmpDir,
        TMP: tmpDir,
    };

    appendLog(`starting bundled NapCat on 127.0.0.1:${port} (cwd=${napcatDir})`);
    let child: ChildProcess;
    try {
        child = spawn(nodeExe, ['index.js'], {
            cwd: napcatDir,
            env: childEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });
    } catch (err: any) {
        appendLog(`spawn failed: ${err && err.message ? err.message : String(err)}`);
        logStream.end();
        clearLocalNapCatEnv();
        delete process.env[BUNDLED_FLAG];
        return false;
    }
    if (child.stdout) {
        child.stdout.on('data', (chunk: Buffer) => {
            try { logStream.write(chunk); } catch { /* ignore */ }
        });
    }
    if (child.stderr) {
        child.stderr.on('data', (chunk: Buffer) => {
            try { logStream.write(chunk); } catch { /* ignore */ }
        });
    }
    child.once('error', (err) => {
        appendLog(`NapCat process error: ${err && err.message ? err.message : String(err)}`);
    });
    child.once('exit', (code, signal) => {
        appendLog(`NapCat process exited code=${code} signal=${signal}`);
        if (runtimeState.state && runtimeState.state.child === child) {
            runtimeState.state.child = null;
        }
    });

    if (!runtimeState.exitHandlerRegistered) {
        runtimeState.exitHandlerRegistered = true;
        process.once('exit', () => {
            if (runtimeState.state && runtimeState.state.child) {
                killTreeSync(runtimeState.state.child);
            }
        });
    }

    const state: BundledNapCatState = { child, port, ready: null as unknown as Promise<boolean>, logStream };
    runtimeState.state = state;
    state.ready = waitForPort(port, 30_000)
        .then(async () => {
            appendLog(`bundled NapCat WebUI is listening on 127.0.0.1:${port}`);
            const qrReady = await waitForQrReady(port, token, 20_000);
            appendLog(qrReady ? 'bundled NapCat QR login service is ready' : 'bundled NapCat QR login service not ready yet');
            return qrReady;
        })
        .catch((err: any) => {
            appendLog(`bundled NapCat not ready: ${err && err.message ? err.message : String(err)}`);
            return false;
        });
    state.ready.catch(() => {});
    return state.ready;
}

export async function stopBundledNapCat(): Promise<void> {
    const state = runtimeState.state;
    if (!state) return;
    runtimeState.state = null;
    appendLog('stopping bundled NapCat');
    killTreeSync(state.child);
    try {
        await Promise.race([state.ready, sleep(1500)]);
    } catch {
        // ignore
    }
    try {
        state.logStream.end();
    } catch {
        // ignore
    }
    clearLocalNapCatEnv();
}
