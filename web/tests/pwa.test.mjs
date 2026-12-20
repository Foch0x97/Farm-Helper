import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

test('home screen manifest uses project branding and a correctly sized local image', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'))
  assert.equal(manifest.name, '经典农场助手')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  for (const icon of manifest.icons) {
    const bytes = readFileSync(new URL(`../public${icon.src}`, import.meta.url))
    assert.equal(icon.sizes, `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`)
  }
})

test('installed app requests current pages from network and does not intercept account APIs', async () => {
  const handlers = new Map()
  const fetched = []
  const self = { addEventListener: (event, handler) => handlers.set(event, handler), location: { origin: 'https://farm.test' } }
  vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self, URL, fetch: async request => { fetched.push(request); return 'current-page' },
  })
  let response
  const navigation = { mode: 'navigate', url: 'https://farm.test/pets' }
  handlers.get('fetch')({ request: navigation, respondWith: result => { response = result } })
  assert.equal(await response, 'current-page')
  handlers.get('fetch')({ request: { mode: 'cors', url: 'https://farm.test/api/accounts' }, respondWith: () => assert.fail('API interception') })
  assert.deepEqual(fetched, [navigation])
})
