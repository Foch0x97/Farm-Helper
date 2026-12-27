import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('ordinary user relogin exposes reconnect settings and manual reconnect button', () => {
  const source = readFileSync(new URL('../src/components/YybScanLogin.vue', import.meta.url), 'utf8')
  assert.ok(source.includes('<details v-if="!renewalNoticeId" class="wechat-reconnect-settings"'))
  assert.ok(source.includes('v-if="state?.available || (!!accountId && !renewalNoticeId)"'))
  assert.ok(source.includes('立即重连'))
  assert.match(source, /onMounted\(async \(\) => \{\s*if \(!props\.renewalNoticeId\)/)
  assert.match(source, /if \(!props\.renewalNoticeId\)\s*void pollState\(\)/)
  assert.match(source, /if \(!props\.renewalNoticeId\)\s*void loadConfig\(\)\.catch/)
})

test('all menu icons point to real local assets under public', () => {
  const source = readFileSync(new URL('../src/router/menu.ts', import.meta.url), 'utf8')
  const matches = [...source.matchAll(/iconImg:\s*'([^']+)'/g)].map(m => m[1])
  assert.ok(matches.length >= 14)
  for (const imgPath of matches) {
    if (imgPath.startsWith('/game-config/')) {
      const target = new URL(`../../core/src/gameConfig${imgPath.slice('/game-config'.length)}`, import.meta.url)
      assert.ok(readFileSync(target).length > 0, `missing game-config asset: ${imgPath}`)
    }
    else {
      const target = new URL(`../public${imgPath}`, import.meta.url)
      assert.ok(readFileSync(target).length > 0, `missing public asset: ${imgPath}`)
    }
  }
})
