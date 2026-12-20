const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'farm-december-activities-'));
process.env.FARM_DATA_DIR=path.join(temporary,'data');
process.env.FARM_RUNTIME_DIR=path.join(temporary,'runtime');
test.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
const {types,loadProto}=require('../dist/utils/proto');
const {createQingMeiActivityService}=require('../dist/services/activity-center/qingmei');
const {createInviteGiftsService}=require('../dist/services/activity-center/invite-gifts');
test.before(loadProto);
const str=x=>String(x??0),num=x=>Number(x||0),error=(code,message)=>Object.assign(new Error(message),{code});
function dependencies(){
 const calls=[];let active=true;
 const itemDto=i=>({id:str(i?.id??i?.item_id),name:'测试道具',count:str(i?.count),image:''});
 const deps={types,int64String:str,int64Number:num,itemDto,positiveDecimal:(x)=>{if(!/^[1-9]\d*$/.test(String(x)))throw error('INVALID','数量无效');return String(x);},businessError:error,
  getActivityWindows:async()=>active?[{id:'2026121700',beginTime:1,endTime:9999999999},{id:'2026121600',beginTime:1,endTime:9999999999}]:[],activityWindowIsActive:()=>true,
  getBag:async()=>({items:[{id:40017,count:10,uid:7},{id:1050,count:5}]}),getBagItems:b=>b.items,getMutantEffectsByIds:()=>[],getSystemDateKey:()=> '2026-12-20',reportActivityShare:async()=>{},bytesToText:x=>Buffer.isBuffer(x)?x.toString():String(x||''),textContent:()=>({paragraphs:[]}),serializeMutation:f=>f(),getActivityCenterSnapshot:async()=>({}),GatewayError:class extends Error{},
  sendMsgAsync:async(service,method,body)=>{
   const input=(method==='GetGroup'?types.GetGroupRequest:types.QueryActivityRequest).decode(body);calls.push({method,id:str(input.activity_id??input.group_id),input});
   if(method==='GetGroup'){
    const root=str(input.group_id);
    const children=root==='2026121700'?[{activity:{activity_id:'2026121701'},qingmei_daily_seed:{claimed:true,grant:{grant_id:5,item:{item_id:20017,count:24}}}}]:[{activity:{activity_id:'2026121602'},catalog:{goods:[{goods_id:2,item:{item_id:80013,count:1},cost:{item_id:1050,count:2},status:0}]}}];
    return {body:types.GetGroupReply.encode({group:{activity:{activity_id:root},children}}).finish()};
   }
   return {body:types.ActivityOperateReply.encode({activity_id:input.activity_id,operate_type:input.operate_type,data:{activity:{activity_id:'2026121702'},qingmei_brew:{current_round:1,max_rounds:3,base_gold:100}}}).finish()};
  }};
 return {deps,calls,disable:()=>{active=false;}};
}
test('December brewing uses new material and GetGroup daily seed state without old query writes',async()=>{
 const {deps,calls,disable}=dependencies();const service=createQingMeiActivityService(deps);
 const data=await service.getCurrentQingMeiActivity();assert.equal(data.activityId,'2026121702');assert.equal(data.ingredient.id,'40017');assert.equal(data.dailySeed.claimed,true);assert.equal(data.dailySeed.reward.count,'24');
 assert.deepEqual(calls.map(c=>c.id),['2026121702','2026121700']);
 disable();await assert.rejects(service.claimQingMeiDailySeed(),{code:'QINGMEI_INACTIVE'});assert.equal(calls.length,2);
});
test('invite exchange rereads quote and balance, rejects stale prices and writes once',async()=>{
 const {deps,calls,disable}=dependencies();const service=createInviteGiftsService(deps);
 const data=await service.getInviteGifts();assert.equal(data.balance,'5');assert.equal(data.goods[0].price,'2');assert.equal(data.goods[0].item.id,'80013');
 await assert.rejects(service.exchangeInviteGift('2','1','9'),{code:'QUOTE_CHANGED'});assert.equal(calls.filter(c=>c.method==='Operate').length,0);
 await assert.rejects(service.exchangeInviteGift('2','3','2'),{code:'INSUFFICIENT_TICKETS'});
 await service.exchangeInviteGift('2','2','2');assert.equal(calls.filter(c=>c.method==='Operate').length,1);
 disable();await assert.rejects(service.exchangeInviteGift('2','1','2'),{code:'QUOTE_CHANGED'});assert.equal(calls.filter(c=>c.method==='Operate').length,1);
});
