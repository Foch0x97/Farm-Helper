const runtime = require('../runtime.cjs') as {
    MIN_NODE_VERSION: string;
    assertSupportedNodeVersion: (version?: string) => void;
};

export const MIN_NODE_VERSION = runtime.MIN_NODE_VERSION;
export const assertSupportedNodeVersion = runtime.assertSupportedNodeVersion;
