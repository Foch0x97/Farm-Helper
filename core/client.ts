export {};
/**
 * 主程序 - 进程管理器
 * 负责启动 Web 面板，并管理多个 Bot 子进程
 */
const path = require('node:path');
const fs = require('node:fs');
require('@farm-helper/session-contract').assertSupportedNodeVersion();

// tsx/bun 直接跑 client.ts 时用 src，避免 stale dist 缺新路由。
// node client.js / 打包产物仍优先加载已编译的 dist。
const runningFromSource = /\.[cm]?tsx?$/.test(__filename);
const distDir = path.join(__dirname, 'dist');
const baseDir = !runningFromSource && fs.existsSync(distDir) ? './dist' : './src';

// 打包后 worker 由当前可执行文件以 --worker 模式启动
const isWorkerProcess: boolean = process.env.FARM_WORKER === '1';
if (isWorkerProcess) {
    require(`${baseDir}/core/worker`);
} else {
    const { randomUUID } = require('node:crypto');
    const { acquireExclusiveLock } = require('@farm-helper/session-contract');
    const { getRuntimePaths, getDataDir } = require(`${baseDir}/config/runtime-paths`);
    const { cleanupStaleSqliteLocks } = require(`${baseDir}/models/panel-database`);
    const { runtimeDir } = getRuntimePaths();
    const instanceId = randomUUID();
    process.env.FARM_BACKEND_INSTANCE_ID = instanceId;
    const writer = acquireExclusiveLock(path.join(runtimeDir, 'backend-writer.lock'), {
        role: 'backend', instanceId, nonce: randomUUID(), releaseId: process.env.FARM_RELEASE_ID || 'dev',
    }, { childRegistryPath: path.join(runtimeDir, 'backend-children.json') });
    process.once('exit', () => writer.release());
    cleanupStaleSqliteLocks(getDataDir());

    const {
        startAdminServer, stopAdminServer,
        emitRealtimeStatus,
        emitRealtimeLog,
        emitRealtimeAccountLog,
    } = require(`${baseDir}/controllers/admin`);
    const { createRuntimeEngine } = require(`${baseDir}/runtime/runtime-engine`);
    const { createModuleLogger } = require(`${baseDir}/services/logger`);
    const { startBundledNapCat, stopBundledNapCat } = require(`${baseDir}/services/qq-login/local-napcat-runtime`);
    const mainLogger = createModuleLogger('main');
    const runtimeEngine = createRuntimeEngine({
        processRef: process,
        mainEntryPath: __filename,
        startAdminServer,
        onStatusSync: (accountId: string, status: any) => {
            emitRealtimeStatus(accountId, status);
        },
        onLog: (entry: any, accountId?: string) => {
            // 确保日志条目包含 accountId
            if (accountId && entry) {
                entry.accountId = accountId;
            }
            emitRealtimeLog(entry);
        },
        onAccountLog: (entry: any) => {
            emitRealtimeAccountLog(entry);
        },
    });

    let closing = false;
    const shutdown = async (exitCode = 0) => {
        if (closing) return;
        closing = true;
        try { await Promise.all([stopAdminServer(), runtimeEngine.detachAllWorkers(), stopBundledNapCat()]); }
        finally { process.exit(exitCode); }
    };
    process.once('SIGINT', () => { void shutdown(); });
    process.once('SIGTERM', () => { void shutdown(); });
    if (process.env.FARM_LAUNCHER_MANAGED === '1' && process.stdin) {
        let stdinBuf = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', (chunk: string) => {
            stdinBuf += chunk;
            if (/\bshutdown\b/i.test(stdinBuf)) {
                void shutdown(0);
            }
        });
        process.stdin.once('end', () => { void shutdown(0); });
        process.stdin.resume();
    }

    void (async () => {
        // Windows 单文件版本内置 NapCat：启动面板前先等它就绪（最多 10 秒），失败/超时不阻塞主程序。
        // FARM_RUNTIME_DIR 指向可写的用户运行目录，不一定包含打包时内置的 NapCat；
        // 内置运行时始终相对本文件所在的应用目录解析（<app>/core -> <app>/runtime）。
        const bundledNapCatStartup = startBundledNapCat({ runtimeDir: path.join(__dirname, '..', 'runtime'), dataDir: getDataDir() }).catch((err: any) => {
            mainLogger.error('bundled NapCat bootstrap failed', { error: err && err.message ? err.message : String(err) });
            return false;
        });
        const bundledNapCatTimeout = new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), 10_000);
            timer.unref?.();
        });
        await Promise.race([bundledNapCatStartup, bundledNapCatTimeout]);

        await runtimeEngine.start({
            startAdminServer: true,
            autoStartAccounts: process.env.FARM_AUTO_START_ACCOUNTS !== '0',
        });
    })().catch((err: any) => {
        mainLogger.error('runtime bootstrap failed', { error: err && err.message ? err.message : String(err) });
        void shutdown(1);
    });
}
