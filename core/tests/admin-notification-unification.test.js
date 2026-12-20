const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-admin-notifications-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { mergeAdminPushChannels } = require('../dist/config/push-channels');
const personal = require('../dist/models/personal-channels');
const { ADMIN_OWNER_ID } = require('../dist/models/panel-users');
const { createReloginReminderService } = require('../dist/runtime/relogin-reminder');
const { createPanelNotificationStore } = require('../dist/models/panel-notifications');

test('administrator channels merge once; existing disabled targets win and ordinary users remain private', () => {
    personal.savePersonalChannels(ADMIN_OWNER_ID, [
        {channel:'pushplus', enabled:true, token:'synthetic-admin-token'},
        {channel:'telegram', enabled:true, token:'123:synthetic#456', qrImages:true},
    ]);
    personal.savePersonalChannels('member', [{channel:'bark', enabled:true, token:'synthetic-member'}]);
    const shared = require('../dist/models/store/shared-state');
    shared.globalConfig.offlineReminder = {channels:[{channel:'pushplus',enabled:false,token:'original-admin-token',endpoint:'',secret:''}]};
    const store = require('../dist/models/store');
    const config = store.getOfflineReminder();
    assert.equal(config.adminChannelsUnified, true);
    assert.deepEqual(config.channels.map(c=>c.channel), ['pushplus','telegram']);
    assert.equal(config.channels[0].enabled, false);
    assert.equal(config.channels[0].token, 'original-admin-token');
    assert.equal(config.channels[1].qrImages, true);
    assert.equal(personal.readPersonalChannels('member')[0].token, 'synthetic-member');
    store.setOfflineReminder({channels:[]});
    assert.deepEqual(store.getOfflineReminder().channels, []);
    assert.equal(require('../dist/services/renewal-qr').hasQrPush(ADMIN_OWNER_ID), false);
    assert.equal(mergeAdminPushChannels([], [{channel:'wecombot',enabled:true,endpoint:'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic',qrImages:true}])[0].token, 'synthetic');
});

test('administrator event, offline and renewal receipts use one channel path and respect inbox preferences', async () => {
    const inbox = createPanelNotificationStore(path.join(dir,'inbox.json'));
    const sent = [];
    const account={id:'admin-game',ownerId:ADMIN_OWNER_ID,createdAt:3,name:'测试'};
    const notificationTypes={offline:true,dailyReport:true};
    const store={getAccounts:()=>({accounts:[account]}),getOfflineReminder:()=>({notificationTypes,title:'下线提醒',msg:'账号已下线',channels:[{channel:'pushplus',enabled:true,token:'canonical-token',endpoint:'',secret:''}]})};
    const service=createReloginReminderService({store,inbox,log(){},personalPush(){assert.fail('administrator must not use retired personal delivery');},async sendPushooMessage(payload){sent.push(payload);return{ok:true};}});
    await service.sendConfiguredPush({accountId:account.id,candidates:[{type:'dailyReport',dedupeKey:'daily:1',title:'运行日报',content:'测试日报'}]});
    assert.equal(sent.length,1);
    await service.sendConfiguredPush({accountId:account.id,candidates:[{type:'dailyReport',dedupeKey:'daily:1',title:'运行日报',content:'测试日报'}]});
    assert.equal(sent.length,1);
    await service.triggerOfflineReminder({accountId:account.id,reason:'disconnected'});
    assert.equal(sent.length,2);
    await service.triggerOfflineReminder({accountId:account.id,reason:'disconnected'});
    assert.equal(sent.length,2);
    notificationTypes.offline=false;
    notificationTypes.dailyReport=false;
    await service.sendConfiguredPush({accountId:account.id,candidates:[{type:'dailyReport',title:'被关闭的日报',content:'测试日报'}]});
    await service.triggerOfflineReminder({accountId:account.id,reason:'wx_authorization_expired'});
    assert.equal(sent.length,2);
    notificationTypes.offline=true;
    await service.triggerOfflineReminder({accountId:account.id,reason:'wx_authorization_expired'});
    assert.equal(sent.length,3);
    assert.ok(sent.every(p=>p.token==='canonical-token'));
});

test('legacy administrator channel endpoints edit the canonical configuration without changing ordinary users', () => {
    const store = require('../dist/models/store');
    store.setOfflineReminder({channels:[
        {channel:'telegram',enabled:true,token:'123:synthetic#456',endpoint:'',secret:'',qrImages:true},
        {channel:'webhook',enabled:false,token:'',endpoint:'https://example.test/push',secret:''},
    ]});
    const routes = new Map();
    const app={get:(p,h)=>routes.set('GET '+p,h),post:(p,h)=>routes.set('POST '+p,h),patch:(p,h)=>routes.set('PATCH '+p,h)};
    require('../dist/controllers/admin/operations-routes').mountOperationsRoutes(app,{});
    const call=(method,req)=>{
        let body,status=200;
        const res={json:b=>{body=b;return res;},status:n=>{status=n;return res;}};
        routes.get(method+' /api/user/notifications/channels')(req,res);
        return {status,body};
    };
    const read=call('GET',{});
    assert.equal(read.body.ok,true);
    assert.equal(JSON.stringify(read.body).includes('synthetic#'),false);
    const admin=call('PATCH',{body:{channels:[{channel:'telegram',enabled:false,token:'',qrImages:true}]}});
    assert.equal(admin.body.ok,true);
    assert.equal(store.getOfflineReminder().channels.find(c=>c.channel==='telegram').enabled,false);
    assert.equal(store.getOfflineReminder().channels.find(c=>c.channel==='telegram').token,'123:synthetic#456');
    assert.ok(store.getOfflineReminder().channels.some(c=>c.channel==='webhook'));
    assert.equal(personal.readPersonalChannels(ADMIN_OWNER_ID).find(c=>c.channel==='pushplus').token,'synthetic-admin-token');
    const before=JSON.stringify(store.getOfflineReminder());
    const member=call('PATCH',{panelUser:{id:'member'},body:{channels:[{channel:'bark',enabled:true,token:'member-new-token'}]}});
    assert.equal(member.body.ok,true);
    assert.equal(JSON.stringify(store.getOfflineReminder()),before);
    assert.equal(personal.readPersonalChannels('member')[0].token,'member-new-token');
});
