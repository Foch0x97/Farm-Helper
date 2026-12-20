import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import test from 'node:test'
const require=createRequire(import.meta.url),vue=require('vue'),pinia=require('pinia'),ts=require('typescript')
function load(file,mocks) {
 const source=readFileSync(new URL('../src/stores/'+file+'.ts',import.meta.url),'utf8')
 const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}})
 const module={exports:{}}
 new Function('require','module','exports',outputText)(id=>Object.hasOwn(mocks,id)?mocks[id]:require(id),module,module.exports)
 return module.exports
}
function harness() {
 pinia.setActivePinia(pinia.createPinia())
 const calls=[],api={get:(url)=>new Promise(resolve=>calls.push({url,resolve})),post:(url)=>new Promise(resolve=>calls.push({url,resolve}))}
 const mocks={'@/api':{__esModule:true,default:api,getApiErrorMessage:e=>e?.error||'error'},'@vueuse/core':{useStorage:()=>vue.ref('')}}
 const accounts=load('account',mocks).useAccountStore()
 const status=load('status',{...mocks,'socket.io-client':{io:()=>{throw Error('not expected')}},'@/constants/log-filters':{LOG_CACHE_LIMIT:100},'@/stores/account':{useAccountStore:()=>accounts}}).useStatusStore()
 const settings=load('setting',mocks).useSettingStore()
 return {accounts,status,settings,calls}
}
test('ending a user session clears private account/status/gift data and ignores late reads',async()=>{
 const h=harness()
 h.accounts.accounts=[{id:'old',name:'旧用户'}];h.accounts.currentAccountId='old';h.status.status={status:{name:'旧用户'}};h.status.dailyGifts={items:[1]}
 const accountsRead=h.accounts.fetchAccounts(),statusRead=h.status.fetchStatus('old'),logsRead=h.status.fetchLogs('old')
 h.accounts.resetPrivateState();h.status.resetPrivateState()
 h.calls[0].resolve({data:{ok:true,data:{accounts:[{id:'old',name:'旧用户'}]}}})
 h.calls[1].resolve({data:{ok:true,data:{status:{name:'旧用户'}}}})
 h.calls[2].resolve({data:{ok:true,data:[{message:'旧用户日志'}]}})
 await Promise.all([accountsRead,statusRead,logsRead])
 assert.deepEqual(h.accounts.accounts,[]);assert.equal(h.accounts.currentAccountId,'');assert.equal(h.status.status,null);assert.equal(h.status.dailyGifts,null);assert.deepEqual(h.status.logs,[])
})
test('late settings writes cannot replace another user configuration or complete its loading state',async()=>{
 const h=harness(),oldSave=h.settings.saveSettings('old',{preferredSeedId:123})
 h.settings.resetPrivateState()
 const newRead=h.settings.fetchSettings('new')
 h.calls[0].resolve({data:{ok:true,data:{preferredSeed:123}}});await oldSave
 assert.equal(h.settings.loadedAccountId,'');assert.equal(h.settings.loading,true)
 h.calls[1].resolve({data:{ok:true,data:{preferredSeed:456,automation:{},offlineReminder:{}}}});await newRead
 assert.equal(h.settings.loadedAccountId,'new');assert.equal(h.settings.loading,false);assert.equal(h.settings.settings.preferredSeedId,456)
})


test('unread announcements return on login until acknowledged and stay in the inbox afterwards', async () => {
  pinia.setActivePinia(pinia.createPinia())
  const user = vue.reactive({ token: 'first-session' })
  const records = [{ id: 'notice-1', announcement: true, title: '测试公告', text: '测试', createdAt: 1, readAt: null }]
  const api = { get: async () => ({ data: { ok: true, data: { notifications: records.map(row => ({ ...row })) } } }) }
  const store = load('notifications', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: error => error.message },
    '@/stores/user': { useUserStore: () => user },
  }).useNotificationStore()
  await store.refresh(true)
  assert.equal(store.unreadAnnouncement.id, 'notice-1')
  store.dismissAnnouncement('notice-1')
  await store.refresh(true)
  assert.equal(store.unreadAnnouncement, null)
  assert.equal(store.messages[0].readAt, null)
  user.token = ''
  user.token = 'next-session'
  await store.refresh(true)
  assert.equal(store.unreadAnnouncement.id, 'notice-1')
  records[0].readAt = 2
  await store.refresh(true)
  assert.equal(store.unreadAnnouncement, null)
  assert.equal(store.messages.length, 1)
  user.token = ''
  user.token = 'later-session'
  await store.refresh(true)
  assert.equal(store.unreadAnnouncement, null)
  assert.equal(store.messages[0].readAt, 2)
  store.$dispose()
})
