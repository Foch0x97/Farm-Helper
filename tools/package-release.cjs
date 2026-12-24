const { execFileSync } = require('node:child_process');
const { copyFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { dirname, join, resolve } = require('node:path');

require('../packages/session-contract/runtime.cjs').assertSupportedNodeVersion();

const core = resolve(__dirname, '../core');
const requireCore = createRequire(join(core, 'package.json'));
const pkgManifest = requireCore.resolve('@yao-pkg/pkg/package.json');
const pkgMain = resolve(dirname(pkgManifest), require(pkgManifest).bin.pkg);
const targets = {
  'node22-linux-x64': 'Farm-Helper-linux-x64',
  'node22-macos-x64': 'Farm-Helper-macos-x64',
  'node22-macos-arm64': 'Farm-Helper-macos-arm64',
};

function packageTarget(target, output, env = process.env) {
  execFileSync(process.execPath, [pkgMain, '.', '--no-bytecode', '--targets', target, '--output', output], {
    cwd: core,
    env,
    stdio: 'inherit',
  });
}

async function main() {
  const requested = process.argv.slice(2);
  for (const target of requested.length ? requested : Object.keys(targets)) {
    if (!Object.hasOwn(targets, target)) throw new Error('不支持的打包目标 ' + target);
    const output = join(core, 'dist', 'bin', targets[target]);
    packageTarget(target, output);
  }
  copyFileSync(resolve(core, '../LICENSE'), join(core, 'dist', 'bin', 'LICENSE.txt'));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
