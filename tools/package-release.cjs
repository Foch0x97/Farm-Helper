const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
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
  const hubSecret = String(env.FARM_HUB_SIGNING_SECRET || '').trim();
  const secretFile = join(core, 'dist', 'config', 'hub-release-secret.js');
  const origSecretContent = (hubSecret && fs.existsSync(secretFile)) ? fs.readFileSync(secretFile, 'utf8') : null;
  try {
    if (origSecretContent !== null) {
      const patched = origSecretContent.replace("INJECTED_HUB_SIGNING_SECRET = ''", `INJECTED_HUB_SIGNING_SECRET = ${JSON.stringify(hubSecret)}`);
      if (patched !== origSecretContent) {
        fs.writeFileSync(secretFile, patched, 'utf8');
      }
    }
    execFileSync(process.execPath, [pkgMain, '.', '--no-bytecode', '--public', '--public-packages', '*', '--targets', target, '--output', output], {
      cwd: core,
      env,
      stdio: 'inherit',
    });
  }
  finally {
    if (origSecretContent !== null) {
      fs.writeFileSync(secretFile, origSecretContent, 'utf8');
    }
  }
}

async function main() {
  const requested = process.argv.slice(2);
  for (const target of requested.length ? requested : Object.keys(targets)) {
    if (!Object.hasOwn(targets, target)) throw new Error('不支持的打包目标 ' + target);
    const output = join(core, 'dist', 'bin', targets[target]);
    packageTarget(target, output);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
