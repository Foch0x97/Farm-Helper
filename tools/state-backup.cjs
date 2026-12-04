const fs = require('node:fs/promises');
const { constants, createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

const BACKUP_FORMAT = 1;
const DATA_EXCLUDES = new Set(['logs', 'admin-sessions.json', 'login-attempts.json']);
const RUNTIME_INCLUDES = new Set(['account-ledger', 'session-host-data', 'panel-storage.key']);
const HOST_EXCLUDES = new Set(['logs']);

async function statIfPresent(target) {
    try {
        return await fs.lstat(target);
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return null;
    }
}

async function realParent(target) {
    const full = path.resolve(target);
    if (full === path.parse(full).root) throw new Error('不能使用文件系统根目录');
    return path.join(await fs.realpath(path.dirname(full)), path.basename(full));
}

function contains(parent, child) {
    const relative = path.relative(parent, child);
    return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

function requireSeparate(paths) {
    for (const [i, left] of paths.entries()) {
        for (const right of paths.slice(i + 1)) {
            if (contains(left, right) || contains(right, left)) throw new Error('数据目录、运行目录和备份目录必须相互独立');
        }
    }
}

async function requireNew(target) {
    if (await statIfPresent(target)) throw new Error(`目标已存在，请使用新目录：${target}`);
}

async function copyTree(source, target, include = () => true) {
    const info = await fs.lstat(source);
    if (info.isDirectory()) {
        await fs.mkdir(target, { mode: 0o700 });
        for (const entry of await fs.readdir(source)) {
            if (include(entry)) await copyTree(path.join(source, entry), path.join(target, entry));
        }
        return;
    }
    if (!info.isFile()) throw new Error(`存在符号链接或特殊文件：${source}`);
    await fs.copyFile(source, target, constants.COPYFILE_EXCL);
    await fs.chmod(target, 0o600);
}

async function collectEntries(root, relative) {
    const target = path.join(root, ...relative.split('/'));
    const info = await fs.lstat(target);
    if (info.isDirectory()) {
        const files = [{ path: relative, type: 'directory' }];
        for (const name of (await fs.readdir(target)).sort()) {
            files.push(...await collectEntries(root, `${relative}/${name}`));
        }
        return files;
    }
    if (!info.isFile()) throw new Error(`备份包含符号链接或特殊文件：${relative}`);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(target)) hash.update(chunk);
    return [{ path: relative, type: 'file', size: info.size, sha256: hash.digest('hex') }];
}

async function snapshotEntries(root) {
    const directories = ['data', 'runtime'];
    const contents = (await fs.readdir(root)).filter(name => name !== 'manifest.json').sort();
    if (JSON.stringify(contents) !== JSON.stringify(directories)) throw new Error('备份目录布局无效');
    const entries = [];
    for (const name of directories) {
        if (!(await fs.lstat(path.join(root, name))).isDirectory()) throw new Error(`备份缺少目录：${name}`);
        entries.push(...await collectEntries(root, name));
    }
    return entries;
}

async function copyRuntime(source, target) {
    await fs.mkdir(target, { mode: 0o700 });
    const info = await statIfPresent(source);
    if (!info) return;
    if (!info.isDirectory()) throw new Error('运行目录必须是普通目录');
    for (const name of RUNTIME_INCLUDES) {
        const child = path.join(source, name);
        const stat = await statIfPresent(child);
        if (!stat) continue;
        if (name === 'panel-storage.key' ? !stat.isFile() : !stat.isDirectory()) {
            throw new Error(`运行数据类型无效：${name}`);
        }
        await copyTree(child, path.join(target, name), entry => name !== 'session-host-data' || !HOST_EXCLUDES.has(entry));
    }
}

async function verifySnapshot(root) {
    if (!(await fs.lstat(root)).isDirectory()) throw new Error('备份必须是普通目录');
    const manifestPath = path.join(root, 'manifest.json');
    const manifestInfo = await fs.lstat(manifestPath);
    if (!manifestInfo.isFile() || manifestInfo.size > 16 * 1024 * 1024) throw new Error('备份清单无效');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    if (manifest.format !== BACKUP_FORMAT || !Array.isArray(manifest.entries)) throw new Error('备份格式不受支持');
    const actual = await snapshotEntries(root);
    if (JSON.stringify(manifest.entries) !== JSON.stringify(actual)) throw new Error('备份文件与校验清单不一致');
    return actual;
}

async function createBackup(bundle, data, runtime) {
    requireSeparate([bundle, data, runtime]);
    await requireNew(bundle);
    if (!(await fs.lstat(data)).isDirectory()) throw new Error('数据目录必须是普通目录');
    const stage = await fs.mkdtemp(path.join(path.dirname(bundle), '.farm-backup-'));
    try {
        await copyTree(data, path.join(stage, 'data'), entry => !DATA_EXCLUDES.has(entry));
        await copyRuntime(runtime, path.join(stage, 'runtime'));
        const entries = await snapshotEntries(stage);
        await fs.writeFile(path.join(stage, 'manifest.json'), JSON.stringify({
            format: BACKUP_FORMAT, createdAt: new Date().toISOString(), entries,
        }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        await verifySnapshot(stage);
        await requireNew(bundle);
        await fs.rename(stage, bundle);
        return entries;
    } finally {
        await fs.rm(stage, { recursive: true, force: true });
    }
}

async function restoreBackup(bundle, data, runtime) {
    requireSeparate([bundle, data, runtime]);
    await requireNew(data);
    await requireNew(runtime);
    const entries = await verifySnapshot(bundle);
    const stages = [];
    const published = [];
    try {
        for (const [name, target] of [['data', data], ['runtime', runtime]]) {
            const stage = await fs.mkdtemp(path.join(path.dirname(target), '.farm-restore-'));
            stages.push({ stage, target, name });
            await copyTree(path.join(bundle, name), path.join(stage, name));
            const expected = entries.filter(entry => entry.path === name || entry.path.startsWith(name + '/'));
            if (JSON.stringify(await collectEntries(stage, name)) !== JSON.stringify(expected)) throw new Error(`恢复副本校验失败：${name}`);
        }
        for (const item of stages) {
            await requireNew(item.target);
            await fs.rename(path.join(item.stage, item.name), item.target);
            published.push(item);
        }
        return entries;
    } catch (error) {
        for (const item of published.reverse()) {
            try {
                await fs.rename(item.target, path.join(item.stage, item.name));
            } catch {
                throw new Error(`恢复中断，已写入的目录未能移回：${item.target}。请保持服务停止并检查原备份。`, { cause: error });
            }
        }
        throw error;
    } finally {
        for (const item of stages) await fs.rm(item.stage, { recursive: true, force: true });
    }
}

async function main(args) {
    const [action, bundleArg, dataArg, runtimeArg] = args;
    const valid = action === 'check' && args.length === 2 || ['create', 'restore'].includes(action) && args.length === 4;
    if (!valid) throw new Error('用法：state-backup.cjs create|restore <备份目录> <数据目录> <运行目录> 或 check <备份目录>');
    const bundle = await realParent(bundleArg);
    let entries;
    if (action === 'check') {
        entries = await verifySnapshot(bundle);
    } else {
        const [data, runtime] = await Promise.all([realParent(dataArg), realParent(runtimeArg)]);
        entries = await (action === 'create' ? createBackup : restoreBackup)(bundle, data, runtime);
    }
    const labels = { create: '已创建备份', check: '备份校验通过', restore: '已恢复备份到新目录' };
    console.log(`${labels[action]}。文件数 ${entries.filter(entry => entry.type === 'file').length}。`);
}

if (require.main === module) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
