// Current-period IDs and quote-only status semantics checked against Xb-Fishing/qq-farm-evolution invite-gifts.js (2026-12-20).
export function createInviteGiftsService(deps: any) {
    const { types, sendMsgAsync, getActivityWindows, activityWindowIsActive, getBag, getBagItems, itemDto, int64String, positiveDecimal, businessError, serializeMutation } = deps;
    const rootId = '2026121600';
    const shopId = '2026121602';
    const gameItems = new Set(['80013','80033','80003','80023','80001']);
    async function getInviteGifts() {
        const windows = await getActivityWindows();
        const window = windows.find((a:any)=>[rootId,shopId].includes(String(a.id)) && activityWindowIsActive(a));
        if (!window) return null;
        const body = Buffer.from(types.GetGroupRequest.encode(types.GetGroupRequest.create({group_id:rootId})).finish());
        const response = await sendMsgAsync('gamepb.activitypb.ActivityService','GetGroup',body);
        const group = types.GetGroupReply.decode(response.body).group;
        if (!group || int64String(group.activity?.activity_id)!==rootId) throw businessError('INVITE_STATE_INVALID','活动状态尚未确认，请刷新');
        const shop = group.children?.find((a:any)=>int64String(a.activity?.activity_id)===shopId);
        const rows = shop?.catalog?.goods || [];
        const goods = rows.filter((row:any)=>gameItems.has(int64String(row.item?.item_id)) && int64String(row.cost?.item_id)==='1050').map((row:any)=>({
            id:int64String(row.goods_id), item:itemDto(row.item), price:int64String(row.cost?.count),
        })).filter((row:any)=>BigInt(row.price)>0n);
        let balance:string|null=null;
        try { balance=getBagItems(await getBag()).filter((i:any)=>int64String(i.id??i.item_id)==='1050').reduce((n:bigint,i:any)=>n+BigInt(int64String(i.count)),0n).toString(); } catch {}
        return { name:'邀友兑好礼', activityId:rootId, startTime:window.beginTime, endTime:window.endTime, balance, goods,
            rules:['每邀请一位符合条件的好友可获得活动兑换券，邀请与加赠进度以官方游戏为准。','活动兑换券在活动结束当日失效。实物商品请在官方游戏查看及兑换。'], physicalInGame:true };
    }
    async function exchangeInviteGift(idInput:unknown,countInput:unknown,priceInput:unknown) {
        return serializeMutation(async()=>{
            const id=positiveDecimal(idInput,'INVALID_GOODS','商品'); const count=positiveDecimal(countInput,'INVALID_COUNT','数量');
            const current=await getInviteGifts();
            const good=current?.goods.find((g:any)=>g.id===id);
            if(!good || good.price!==String(priceInput)) throw businessError('QUOTE_CHANGED','商品报价已变化，请刷新');
            if(current.balance===null || BigInt(current.balance)<BigInt(good.price)*BigInt(count)) throw businessError('INSUFFICIENT_TICKETS','活动兑换券不足或余额未确认');
            const body=Buffer.from(types.ExchangeShopRequest.encode(types.ExchangeShopRequest.create({activity_id:shopId,operate_type:1,exchange_shop_operate:{goods_id:id,count}})).finish());
            const response=await sendMsgAsync('gamepb.activitypb.ActivityService','Operate',body);
            const reply=types.ActivityOperateReply.decode(response.body);
            if(int64String(reply.activity_id)!==shopId || int64String(reply.operate_type)!=='1') throw businessError('RECEIPT_UNCONFIRMED','兑换回执未确认，请刷新核对，勿重复提交');
            const rewards=(reply.rewards||[]).map(itemDto);
            return {rewards, message:rewards.length?'兑换成功':'已收到兑换回执，请刷新核对背包，勿重复提交'};
        });
    }
    return {getInviteGifts,exchangeInviteGift};
}
