require('../packages/session-contract/runtime.cjs').assertSupportedNodeVersion()
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const CORE_DIR = path.join(ROOT, 'core')
const WEB_DIST = path.join(ROOT, 'web', 'dist')
const LAUNCHER_DIR = path.join(ROOT, 'tools', 'win-launcher')
const ICON_ICO = path.join(ROOT, 'web', 'public', 'icon.ico')
const ICON_PNG = path.join(ROOT, 'web', 'public', 'icon.png')
const RELEASES_DIR = path.join(ROOT, 'releases')
const WITH_NAPCAT = process.argv.includes('--with-napcat')
  || process.env.FARM_WITH_NAPCAT === '1'
  || Boolean(process.env.FARM_BUNDLED_NAPCAT_DIR)
const NAPCAT_SOURCE_DIR = process.env.FARM_BUNDLED_NAPCAT_DIR
  ? path.resolve(process.env.FARM_BUNDLED_NAPCAT_DIR)
  : path.join(ROOT, 'vendor', 'napcat-win')

const corePkg = JSON.parse(fs.readFileSync(path.join(CORE_DIR, 'package.json'), 'utf8'))
const webPkg = JSON.parse(fs.readFileSync(path.join(WEB_DIST, 'version.json'), 'utf8'))
const version = String(corePkg.version || '0.0.0').trim()
const webVersion = String(webPkg.appVersion || version).trim()
const outExe = path.join(RELEASES_DIR, 'Farm-Helper.exe')
const shaPath = path.join(RELEASES_DIR, `SHA256SUMS-${version}.txt`)

function findCsc() {
  const candidates = [
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
  ]
  for (const p of candidates) {
    if (fs.existsSync(p)) return p
  }
  throw new Error('未找到 .NET Framework csc.exe，无法编译 Windows 图形化启动器')
}

function compileLauncherStub(outStubPath) {
  const csc = findCsc()
  const fwDir = path.dirname(csc)
  const wpfDir = path.join(fwDir, 'WPF')
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-launcher-compile-'))
  try {
    const srcTemplate = fs.readFileSync(path.join(LAUNCHER_DIR, 'FarmHelperLauncher.cs'), 'utf8')
    const patchedSrc = srcTemplate
      .replace(/__FARM_HELPER_VERSION__/g, version)
      .replace(/__FARM_HELPER_WEB_VERSION__/g, webVersion)
    const patchedCs = path.join(tempDir, 'FarmHelperLauncher.cs')
    fs.writeFileSync(patchedCs, patchedSrc, 'utf8')

    const asmInfo = path.join(tempDir, 'AssemblyInfo.cs')
    fs.writeFileSync(asmInfo, [
      'using System.Reflection;',
      '[assembly: AssemblyTitle("经典农场助手")]',
      `[assembly: AssemblyDescription("经典农场助手 Windows 单文件图形化版本 (Core v${version} / Web v${webVersion})")]`,
      '[assembly: AssemblyProduct("经典农场助手 (Farm-Helper)")]',
      '[assembly: AssemblyCompany("https://github.com/Foch0x97/Farm-Helper")]',
      `[assembly: AssemblyInformationalVersion("${version}")]`,
      '[assembly: AssemblyVersion("1.0.0.0")]',
      '[assembly: AssemblyFileVersion("1.0.0.0")]',
    ].join('\n'), 'utf8')

    const args = [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      '/utf8output',
      `/out:${outStubPath}`,
      `/win32icon:${ICON_ICO}`,
      `/win32manifest:${path.join(LAUNCHER_DIR, 'app.manifest')}`,
      `/resource:${ICON_PNG},FarmHelper.icon.png`,
      `/r:${path.join(wpfDir, 'PresentationFramework.dll')}`,
      `/r:${path.join(wpfDir, 'PresentationCore.dll')}`,
      `/r:${path.join(wpfDir, 'WindowsBase.dll')}`,
      `/r:${path.join(fwDir, 'System.Xaml.dll')}`,
      `/r:${path.join(fwDir, 'System.Windows.Forms.dll')}`,
      `/r:${path.join(fwDir, 'System.Drawing.dll')}`,
      `/r:${path.join(fwDir, 'System.Web.Extensions.dll')}`,
      `/r:${path.join(fwDir, 'System.IO.Compression.dll')}`,
      `/r:${path.join(fwDir, 'System.IO.Compression.FileSystem.dll')}`,
      patchedCs,
      asmInfo,
    ]
    execFileSync(csc, args, { stdio: 'inherit' })
    console.log(`[launcher] 启动器壳体编译完成: ${(fs.statSync(outStubPath).size / 1024).toFixed(1)} KB`)
  }
  finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

function copyDirDereference(src, dst, filterFn) {
  fs.mkdirSync(dst, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name)
    const dstPath = path.join(dst, entry.name)
    if (filterFn && !filterFn(srcPath, entry.name)) continue
    const realPath = fs.realpathSync(srcPath)
    const stat = fs.statSync(realPath)
    if (stat.isDirectory()) {
      copyDirDereference(realPath, dstPath, filterFn)
    }
    else {
      fs.copyFileSync(realPath, dstPath)
    }
  }
}

function resolvePkgDir(pkgName, fromDir) {
  let cur = fromDir
  while (true) {
    const candidate = path.join(cur, 'node_modules', pkgName)
    if (fs.existsSync(candidate)) {
      return fs.realpathSync(candidate)
    }
    const parent = path.dirname(cur)
    if (parent === cur) return null
    cur = parent
  }
}

function copyProdDependencies(rootPkgDir, targetNodeModules) {
  fs.mkdirSync(targetNodeModules, { recursive: true })
  const copiedTopLevel = new Map()
  const visitedRealDirs = new Set()

  function copyPackageTree(pkgRealDir, destModulesDir) {
    const pkgJsonPath = path.join(pkgRealDir, 'package.json')
    if (!fs.existsSync(pkgJsonPath)) return
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
    const deps = {
      ...(pkg.dependencies || {}),
      ...(pkg.optionalDependencies || {}),
    }

    for (const depName of Object.keys(deps)) {
      const depRealDir = resolvePkgDir(depName, pkgRealDir)
      if (!depRealDir) continue

      let targetDir
      const existingTop = copiedTopLevel.get(depName)
      if (!existingTop) {
        copiedTopLevel.set(depName, depRealDir)
        targetDir = path.join(targetNodeModules, depName)
      }
      else if (existingTop === depRealDir) {
        continue
      }
      else {
        targetDir = path.join(destModulesDir, depName)
      }

      if (!fs.existsSync(targetDir)) {
        copyDirDereference(depRealDir, targetDir, (_p, name) => name !== 'node_modules' && name !== '.git' && name !== 'test' && name !== 'tests')
      }

      const visitKey = `${depRealDir}::${targetDir}`
      if (!visitedRealDirs.has(visitKey)) {
        visitedRealDirs.add(visitKey)
        copyPackageTree(depRealDir, path.join(targetDir, 'node_modules'))
      }
    }
  }

  copyPackageTree(rootPkgDir, targetNodeModules)
  console.log(`[deps] 已收集 ${copiedTopLevel.size} 个核心生产依赖`)
}

function sha256Buffer(filePath) {
  const hash = createHash('sha256')
  const fd = fs.openSync(filePath, 'r')
  const buf = Buffer.allocUnsafe(1024 * 1024)
  try {
    let bytesRead
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead))
    }
  }
  finally {
    fs.closeSync(fd)
  }
  return hash.digest()
}

function assembleSingleFileExe(stubExePath, payloadZipPath, finalExePath) {
  const stubStat = fs.statSync(stubExePath)
  const zipStat = fs.statSync(payloadZipPath)
  const zipSha = sha256Buffer(payloadZipPath)

  // 64-byte trailer: [8B magic "FHAPP001"][8B offset LE][8B length LE][32B sha256][8B reserved]
  const trailer = Buffer.alloc(64, 0)
  Buffer.from('FHAPP001', 'ascii').copy(trailer, 0)
  trailer.writeBigInt64LE(BigInt(stubStat.size), 8)
  trailer.writeBigInt64LE(BigInt(zipStat.size), 16)
  zipSha.copy(trailer, 24)

  const outFd = fs.openSync(finalExePath, 'w')
  const chunk = Buffer.allocUnsafe(1024 * 1024)
  try {
    for (const srcPath of [stubExePath, payloadZipPath]) {
      const inFd = fs.openSync(srcPath, 'r')
      try {
        let n
        while ((n = fs.readSync(inFd, chunk, 0, chunk.length, null)) > 0) {
          fs.writeSync(outFd, chunk, 0, n)
        }
      }
      finally {
        fs.closeSync(inFd)
      }
    }
    fs.writeSync(outFd, trailer, 0, trailer.length)
  }
  finally {
    fs.closeSync(outFd)
  }
}

function prepareBundledNapcat() {
  if (!process.env.FARM_BUNDLED_NAPCAT_DIR) {
    execFileSync(process.execPath, [path.join(__dirname, 'prepare-win-napcat.cjs')], { stdio: 'inherit' })
  }
  const required = [
    'node.exe',
    'index.js',
    'package.json',
    'napcat/napcat.mjs',
    'plugins/qq-miniapp-openauth/index.mjs',
    'plugins/qq-miniapp-openauth/package.json',
  ]
  const missing = required.filter(rel => !fs.existsSync(path.join(NAPCAT_SOURCE_DIR, rel)))
  if (missing.length > 0) {
    throw new Error(`内置 NapCat 目录不完整（${NAPCAT_SOURCE_DIR}），缺少: ${missing.join(', ')}。请先运行 node tools/prepare-win-napcat.cjs`)
  }
}

function main() {
  if (!fs.existsSync(path.join(CORE_DIR, 'client.js')) || !fs.existsSync(path.join(CORE_DIR, 'dist'))) {
    throw new Error('请先构建 core（core/dist 与 core/client.js 不存在）')
  }
  if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
    throw new Error('请先构建 web（web/dist/index.html 不存在）')
  }

  console.log(`[pack] 开始构建 Windows 单文件图形化版本 Farm-Helper.exe (Core v${version} / Web v${webVersion})`)
  if (WITH_NAPCAT) {
    prepareBundledNapcat()
  }
  fs.mkdirSync(RELEASES_DIR, { recursive: true })

  // Remove old multi-file portable directory / zip artifacts from releases/
  const legacyDir = path.join(RELEASES_DIR, `Farm-Helper-win-x64-${version}`)
  const legacyZip = path.join(RELEASES_DIR, `Farm-Helper-win-x64-${version}.zip`)
  fs.rmSync(legacyDir, { recursive: true, force: true })
  fs.rmSync(legacyZip, { force: true })
  fs.rmSync(outExe, { force: true })

  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-singlefile-stage-'))
  try {
    const stubExe = path.join(stageRoot, 'stub.exe')
    const appDir = path.join(stageRoot, 'app')
    const payloadZip = path.join(stageRoot, 'payload.zip')

    // 1. Compile WPF GUI stub (WINDOWS_GUI, zero console)
    compileLauncherStub(stubExe)

    // 2. Stage runtime/node.exe
    const runtimeDir = path.join(appDir, 'runtime')
    fs.mkdirSync(runtimeDir, { recursive: true })
    fs.copyFileSync(process.execPath, path.join(runtimeDir, 'node.exe'))
    console.log(`[runtime] 已内置 Node.js ${process.version}`)
    if (WITH_NAPCAT) {
      console.log('[napcat] 正在复制内置 NapCat（免部署 QQ 扫码登录）...')
      copyDirDereference(NAPCAT_SOURCE_DIR, path.join(runtimeDir, 'napcat'))
      console.log('[napcat] 已内置 NapCat Windows 运行环境与 qq-miniapp-openauth 插件')
    }

    // 3. Stage core compiled output & runtime assets
    const dstCore = path.join(appDir, 'core')
    fs.mkdirSync(dstCore, { recursive: true })
    fs.copyFileSync(path.join(CORE_DIR, 'client.js'), path.join(dstCore, 'client.js'))
    fs.copyFileSync(path.join(CORE_DIR, 'package.json'), path.join(dstCore, 'package.json'))
    copyDirDereference(path.join(CORE_DIR, 'dist'), path.join(dstCore, 'dist'), (_p, name) => name !== 'bin')
    copyDirDereference(path.join(CORE_DIR, 'src', 'proto'), path.join(dstCore, 'src', 'proto'))
    copyDirDereference(path.join(CORE_DIR, 'src', 'gameConfig'), path.join(dstCore, 'src', 'gameConfig'))
    copyDirDereference(path.join(CORE_DIR, 'src', 'activity-data'), path.join(dstCore, 'src', 'activity-data'))
    fs.mkdirSync(path.join(dstCore, 'src', 'utils'), { recursive: true })
    for (const wasm of ['tsdk.wasm', 'tsdk-wx.wasm']) {
      const srcWasm = path.join(CORE_DIR, 'src', 'utils', wasm)
      if (fs.existsSync(srcWasm)) {
        fs.copyFileSync(srcWasm, path.join(dstCore, 'src', 'utils', wasm))
      }
    }

    // 4. Stage production node_modules + @farm-helper/session-contract
    const dstModules = path.join(dstCore, 'node_modules')
    copyProdDependencies(CORE_DIR, dstModules)

    // 5. Stage web/dist
    copyDirDereference(WEB_DIST, path.join(appDir, 'web', 'dist'))

    // 6. Compress app/ into payload.zip using .NET ZipFile (fast, native, UTF-8 paths)
    console.log('[zip] 正在压缩内置运行时与资源包...')
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${appDir.replace(/'/g, "''")}', '${payloadZip.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Fastest, $false)`,
    ], { stdio: 'inherit' })
    console.log(`[zip] 内置包体积: ${(fs.statSync(payloadZip).size / 1024 / 1024).toFixed(1)} MB`)

    // 7. Assemble final single-file standalone Farm-Helper.exe
    assembleSingleFileExe(stubExe, payloadZip, outExe)
    const finalSha = sha256Buffer(outExe).toString('hex')
    fs.writeFileSync(shaPath, `${finalSha}  Farm-Helper.exe\n`, 'utf8')

    console.log('[done] Windows 单文件图形化版本构建完成：')
    console.log(`  文件: ${outExe} (${(fs.statSync(outExe).size / 1024 / 1024).toFixed(1)} MB)`)
    console.log(`  校验: ${shaPath}`)
    console.log(`  免部署 QQ 扫码登录: ${WITH_NAPCAT ? '已内置 NapCat' : '未内置（使用 Docker 伴生容器或外接网关）'}`)
  }
  finally {
    fs.rmSync(stageRoot, { recursive: true, force: true })
  }
}

main()
