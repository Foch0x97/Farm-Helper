#!/usr/bin/env node
/**
 * 为 Windows 免部署单文件包准备内置 NapCat（QQNT Shell + OpenAuth 插件）。
 *
 * 默认下载固定版本的 NapCat Shell Windows Node 包并校验 SHA-256，
 * 解压到 vendor/napcat-win/，拷贝仓库自带的 qq-miniapp-openauth 插件，
 * 并把该插件加入 NapCat 官方插件白名单。
 */
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')

const ROOT = path.resolve(__dirname, '..')
const VENDOR_DIR = path.join(ROOT, 'vendor')
const CACHE_DIR = path.join(VENDOR_DIR, '.cache', 'napcat')
const PREPARED_DIR = path.join(VENDOR_DIR, 'napcat-win')
const MARKER_PATH = path.join(CACHE_DIR, 'prepared.json')
const PLUGIN_SRC = path.join(ROOT, 'napcat', 'plugins', 'qq-miniapp-openauth')

// 上游 NapCatQQ 仓库已清理历史 release，这里固定使用社区镜像的 Windows Node 版；
// SHA-256 与 NapCatQQ-M 发布说明中的校验值一致，下载后必须通过校验才会解压。
const NAPCAT_VERSION = '4.18.42'
const NAPCAT_ZIP_NAME = 'NapCat.Shell.Windows.Node.zip'
const NAPCAT_ZIP_URL = `https://github.com/juju114514/napcat-mirror/releases/download/v${NAPCAT_VERSION}/${NAPCAT_ZIP_NAME}`
const NAPCAT_ZIP_SHA256 = '77397ac38d66f46383e48f08f35d5f9d37ec575c22069f62d6c600e73b4521ed'
const NAPCAT_ZIP_PATH = path.join(CACHE_DIR, `NapCat.Shell.Windows.Node-${NAPCAT_VERSION}.zip`)
const REQUIRED_FILES = [
  'node.exe',
  'index.js',
  'package.json',
  'napcat/napcat.mjs',
]

function sha256File(filePath) {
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
  return hash.digest('hex')
}

async function download() {
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const tempPath = `${NAPCAT_ZIP_PATH}.part`
  console.log(`[napcat] 正在下载 NapCat ${NAPCAT_VERSION} Windows Node 版...`)
  console.log(`[napcat] ${NAPCAT_ZIP_URL}`)
  const response = await fetch(NAPCAT_ZIP_URL, { redirect: 'follow' })
  if (!response.ok || !response.body) {
    throw new Error(`NapCat 下载失败: HTTP ${response.status} ${response.statusText}`)
  }
  try {
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(tempPath))
    const actual = sha256File(tempPath)
    if (actual !== NAPCAT_ZIP_SHA256) {
      throw new Error(`NapCat 压缩包校验失败\n  期望: ${NAPCAT_ZIP_SHA256}\n  实际: ${actual}`)
    }
    fs.renameSync(tempPath, NAPCAT_ZIP_PATH)
    console.log(`[napcat] 下载完成并通过 SHA-256 校验: ${actual}`)
  }
  finally {
    fs.rmSync(tempPath, { force: true })
  }
}

function ensureZip() {
  if (fs.existsSync(NAPCAT_ZIP_PATH)) {
    const actual = sha256File(NAPCAT_ZIP_PATH)
    if (actual === NAPCAT_ZIP_SHA256) {
      console.log(`[napcat] 使用已缓存压缩包: ${NAPCAT_ZIP_PATH}`)
      return
    }
    console.warn(`[napcat] 缓存压缩包校验不一致，将重新下载（实际 ${actual}）`)
    fs.rmSync(NAPCAT_ZIP_PATH, { force: true })
  }
  return download()
}

function extractZip(zipPath, destination) {
  const psQuote = value => value.replace(/'/g, "''")
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${psQuote(zipPath)}', '${psQuote(destination)}')`,
  ], { stdio: 'inherit' })
}

function copyPlugin() {
  const dst = path.join(PREPARED_DIR, 'plugins', 'qq-miniapp-openauth')
  fs.rmSync(dst, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.cpSync(PLUGIN_SRC, dst, { recursive: true })
  console.log('[napcat] 已放入内置 qq-miniapp-openauth 插件')
}

function patchWhitelist() {
  const napcatMjs = path.join(PREPARED_DIR, 'napcat', 'napcat.mjs')
  const source = fs.readFileSync(napcatMjs, 'utf8')
  const blockPattern = /const\s+xO\s*=\s*MF\(import\.meta\.url\),\s*dve\s*=\s*\/\*\s*@__PURE__\s*\*\/\s*new Set\(\[([\s\S]*?)\]\),\s*pve\s*=\s*\[/
  const match = source.match(blockPattern)
  if (!match) {
    throw new Error(`NapCat ${NAPCAT_VERSION} 的插件白名单结构与预期不符，无法启用内置 OpenAuth 插件`)
  }
  if (match[1].includes('"qq-miniapp-openauth"')) {
    console.log('[napcat] 插件白名单已包含 qq-miniapp-openauth')
    return
  }
  if (!match[0].includes('"napcat-plugin-qce"')) {
    throw new Error(`NapCat ${NAPCAT_VERSION} 的插件白名单中缺少 napcat-plugin-qce 锚点`)
  }
  const patchedBlock = match[0].replace('"napcat-plugin-qce"', '"napcat-plugin-qce",\n  "qq-miniapp-openauth"')
  const patched = source.slice(0, match.index) + patchedBlock + source.slice(match.index + match[0].length)
  fs.writeFileSync(napcatMjs, patched, 'utf8')
  console.log('[napcat] 已将 qq-miniapp-openauth 加入插件白名单')
}

function validatePrepared() {
  for (const rel of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(PREPARED_DIR, rel))) return false
  }
  if (!fs.existsSync(path.join(PREPARED_DIR, 'plugins', 'qq-miniapp-openauth', 'index.mjs'))) return false
  const marker = readMarker()
  return Boolean(marker && marker.version === NAPCAT_VERSION && marker.zipSha256 === NAPCAT_ZIP_SHA256)
}

function readMarker() {
  try {
    return JSON.parse(fs.readFileSync(MARKER_PATH, 'utf8'))
  }
  catch {
    return null
  }
}

async function main() {
  const force = process.argv.includes('--force')
  if (!force && validatePrepared()) {
    copyPlugin()
    patchWhitelist()
    console.log(`[napcat] 已就绪: ${PREPARED_DIR}`)
    return
  }

  await ensureZip()
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const stagingDir = path.join(VENDOR_DIR, `napcat-win-staging-${process.pid}`)
  fs.rmSync(stagingDir, { recursive: true, force: true })
  fs.mkdirSync(stagingDir, { recursive: true })
  console.log('[napcat] 正在解压 NapCat Windows 运行包...')
  try {
    extractZip(NAPCAT_ZIP_PATH, stagingDir)
    for (const rel of REQUIRED_FILES) {
      if (!fs.existsSync(path.join(stagingDir, rel))) {
        throw new Error(`解压后的 NapCat 缺少文件: ${rel}`)
      }
    }
    fs.rmSync(PREPARED_DIR, { recursive: true, force: true })
    fs.renameSync(stagingDir, PREPARED_DIR)
  }
  finally {
    fs.rmSync(stagingDir, { recursive: true, force: true })
  }
  copyPlugin()
  patchWhitelist()
  fs.writeFileSync(MARKER_PATH, JSON.stringify({
    version: NAPCAT_VERSION,
    zipSha256: NAPCAT_ZIP_SHA256,
    source: NAPCAT_ZIP_URL,
  }, null, 2), 'utf8')
  console.log(`[napcat] 已就绪: ${PREPARED_DIR}`)
}

main().catch((error) => {
  console.error(`[napcat] 准备失败: ${error?.message || error}`)
  process.exitCode = 1
})
