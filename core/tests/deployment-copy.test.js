const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { copyDeployment } = require('../../tools/copy-deployment.cjs');

test('relocated dependencies keep their own versions after the staging directory is removed', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-deploy-links-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const source = path.join(dir, 'source');
    const target = path.join(dir, 'target');
    const modules = path.join(source, 'node_modules');
    const paths = ['.pnpm/a/node_modules/a', '.pnpm/b1/node_modules/b', '.pnpm/b2/node_modules/b'];
    for (const name of paths) fs.mkdirSync(path.join(modules, name), { recursive: true });
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'test-app' }));
    fs.writeFileSync(path.join(modules, paths[0], 'index.js'), "module.exports = require('b');");
    fs.writeFileSync(path.join(modules, paths[1], 'index.js'), "module.exports = 'one';");
    fs.writeFileSync(path.join(modules, paths[2], 'index.js'), "module.exports = 'two';");
    fs.symlinkSync(path.join(modules, paths[0]), path.join(modules, 'a'), 'junction');
    fs.symlinkSync(path.join(modules, paths[1]), path.join(modules, '.pnpm/a/node_modules/b'), 'junction');
    fs.symlinkSync(path.join(modules, paths[2]), path.join(modules, 'b'), 'junction');
    copyDeployment(source, target);
    fs.rmSync(source, { recursive: true, force: true });
    assert.equal(require(path.join(target, 'node_modules/a')), 'one');
    assert.equal(require(path.join(target, 'node_modules/b')), 'two');
});
