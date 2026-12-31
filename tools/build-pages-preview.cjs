#!/usr/bin/env node
/**
 * 构建用于 GitHub Pages 的纯前端静态在线交互预览站点（VITE_DEMO_MODE=1）。
 * 正式版 Docker / Windows / Linux / macOS 构建绝不调用本脚本，彻底隔离演示逻辑。
 */
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const rootDir = path.resolve(__dirname, '..')
const webDir = path.join(rootDir, 'web')
const distDir = path.join(webDir, 'dist')
const gameConfigSrc = path.join(rootDir, 'core', 'src', 'gameConfig')
const gameConfigDest = path.join(distDir, 'game-config')
const basePath = process.env.VITE_BASE_PATH || '/Farm-Helper/'

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name)
    const destPath = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath)
    }
    else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath)
    }
  }
}

console.log(`[pages-preview] Building static interactive preview (base=${basePath})...`)
const pnpmBin = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
execFileSync(pnpmBin, ['-C', webDir, 'run', 'build:demo'], {
  cwd: rootDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    VITE_DEMO_MODE: '1',
    VITE_BASE_PATH: basePath,
  },
})

console.log('[pages-preview] Copying static gameConfig assets into web/dist/game-config ...')
copyDir(gameConfigSrc, gameConfigDest)

// 移除演示站点的 Service Worker，避免访客在版本更新后命中旧缓存
const swPath = path.join(distDir, 'sw.js')
if (fs.existsSync(swPath))
  fs.unlinkSync(swPath)

// GitHub Pages 禁用 Jekyll 处理，并提供 404.html 回退
fs.writeFileSync(path.join(distDir, '.nojekyll'), '', 'utf8')
const indexHtml = path.join(distDir, 'index.html')
if (fs.existsSync(indexHtml)) {
  fs.copyFileSync(indexHtml, path.join(distDir, '404.html'))
}

console.log('[pages-preview] Done. Output ready at:', distDir)
