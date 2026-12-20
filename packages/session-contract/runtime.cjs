const MIN_NODE_VERSION = '22.12.0';

function assertSupportedNodeVersion(version = process.versions.node) {
    const parts = version.replace(/^v/, '').split('.').map(Number);
    const [major, minor] = parts;
    if (parts.length !== 3 || parts.some(value => !Number.isInteger(value) || value < 0)
        || major < 22 || (major === 22 && minor < 12)) {
        throw new Error(`经典农场助手需要 Node.js ${MIN_NODE_VERSION} 或更新版本，当前为 ${version}`);
    }
}

module.exports = { MIN_NODE_VERSION, assertSupportedNodeVersion };

if (require.main === module) assertSupportedNodeVersion();
