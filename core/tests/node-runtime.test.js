const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { assertSupportedNodeVersion, MIN_NODE_VERSION } = require('@qq-farm-bot/session-contract');

test('runtime entry points reject unsupported versions and accept the supported boundary', () => {
    for (const version of ['18.20.8', '20.19.6', '22.11.0', '22.12', 'invalid']) {
        assert.throws(() => assertSupportedNodeVersion(version), /需要 Node.js/);
    }
    for (const version of ['22.12.0', '22.24.0', '24.24.0']) {
        assert.doesNotThrow(() => assertSupportedNodeVersion(version));
    }
});

test('all workspace packages publish the shared runtime floor', () => {
    const root = path.resolve(__dirname, '../..');
    for (const relative of ['package.json', 'core/package.json', 'web/package.json', 'packages/session-contract/package.json']) {
        const manifest = JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
        assert.equal(manifest.engines.node, `>=${MIN_NODE_VERSION}`);
    }
});
