const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

test('新版网页暂存失败不切换，指针写入失败恢复原状态，成功后可以恢复旧版', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-update-recovery-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stageWebRelease, activateReleases } = await import(pathToFileURL(path.resolve(__dirname, '../../tools/service-control.mjs')).href);
    // 管理脚本经软链接或 Windows 目录联接启动时也必须执行入口；只运行 --help，不启动或修改服务。
    const linked = path.join(root, 'linked-tools');
    fs.symlinkSync(path.resolve(__dirname, '../../tools'), linked, process.platform === 'win32' ? 'junction' : 'dir');
    const help = spawnSync(process.execPath, [path.join(linked, 'service-control.mjs'), '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: service-control/);
    const runtime = path.join(root, 'runtime'), releases = path.join(root, 'releases');
    const cfg = { repoRoot: root, runtimeDir: runtime, releasesDir: releases, activeReleasesPath: path.join(runtime, 'active-releases.json'),
        activeWebPath: path.join(runtime, 'active-web.json'), webReleasesDir: path.join(releases, 'web'), backendReleasesDir: path.join(releases, 'backend') };
    const old = path.join(cfg.webReleasesDir, 'web-old'), source = path.join(root, 'candidate');
    for (const dir of [runtime, old, source]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(old, 'index.html'), 'old-page');
    const previous = { host: { active: null, previous: null, history: [] }, backend: { active: null, previous: null, history: [] }, web: { active: 'web-old', previous: null, history: ['web-old'] } };
    fs.writeFileSync(cfg.activeReleasesPath, JSON.stringify(previous));
    fs.writeFileSync(cfg.activeWebPath, JSON.stringify({ releaseId: 'web-old', webRoot: old, fallbackRoots: [] }));
    await assert.rejects(stageWebRelease(cfg, { stageFrom: source, releaseId: 'web-invalid' }), /missing index/);
    assert.equal(fs.existsSync(path.join(cfg.webReleasesDir, 'web-invalid')), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfg.activeReleasesPath)), previous);
    fs.writeFileSync(path.join(source, 'index.html'), 'new-page');
    const candidate = await stageWebRelease(cfg, { stageFrom: source, releaseId: 'web-new' });
    const blocked = path.join(runtime, 'blocked-pointer');
    fs.mkdirSync(blocked);
    assert.throws(() => activateReleases({ ...cfg, activeWebPath: blocked }, { web: candidate }));
    assert.deepEqual(JSON.parse(fs.readFileSync(cfg.activeReleasesPath)), previous);
    assert.equal(fs.readFileSync(path.join(old, 'index.html'), 'utf8'), 'old-page');
    assert.equal(fs.readFileSync(path.join(candidate.dir, 'index.html'), 'utf8'), 'new-page');
    activateReleases(cfg, { web: candidate });
    assert.equal(JSON.parse(fs.readFileSync(cfg.activeWebPath)).releaseId, 'web-new');
    activateReleases(cfg, { web: { releaseId: 'web-old', dir: old, previousDir: candidate.dir }, restoring: true });
    assert.equal(JSON.parse(fs.readFileSync(cfg.activeWebPath)).releaseId, 'web-old');
    assert.equal(JSON.parse(fs.readFileSync(cfg.activeReleasesPath)).web.active, 'web-old');
});
