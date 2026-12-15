import type { Application, Request } from 'express';
import type { AdminContext } from './context';
import { createWithAccountHandler } from './account-action';
import { mountRanchRoutes } from './ranch-routes';
export {};

function mountCommerceRoutes(app: Application, ctx: AdminContext): void {
    const withAccount = createWithAccountHandler(ctx);
    mountRanchRoutes(app, ctx);

    app.post('/api/gift-code/redeem', withAccount((id, req) => ctx.provider.redeemGiftCode(id, req.body?.code)));

    app.get('/api/solar-calendar', withAccount((accountId: string) => ctx.provider.getSolarCalendar(accountId)));
    app.post('/api/solar-calendar/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateSolarCalendar(accountId, req.params.action, req.body)));
    app.post('/api/illustrated/claim', withAccount((accountId: string, req: Request) => ctx.provider.claimIllustratedRewards(accountId, req.body?.type)));
    app.post('/api/illustrated/clear-new', withAccount((accountId: string, req: Request) => ctx.provider.clearIllustratedNew(accountId, req.body?.fruitIds)));

    app.get('/api/activities/milk-tea', withAccount((accountId: string, req: Request) => ctx.provider.getMilkTeaActivity(accountId, req.query.page || 'shop', req.query)));
    app.get('/api/activities/muge', withAccount((accountId: string) => ctx.provider.getMugeActivity(accountId)));
    app.post('/api/activities/muge/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateMugeActivity(accountId, req.params.action, req.body)));
    app.post('/api/activities/milk-tea/:action', withAccount((accountId: string, req: Request) => ctx.provider.operateMilkTeaActivity(accountId, req.params.action, req.body)));

    app.get('/api/activities/share-reward/:activityId', withAccount((accountId: string, req: Request) => (
        ctx.provider.getShareRewardActivity(accountId, req.params.activityId)
    )));
    app.post('/api/activities/share-reward/:activityId/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateShareRewardActivity(accountId, req.params.activityId, req.params.action, req.body)
    )));

    app.get('/api/activities/autumn/:key', withAccount((accountId: string, req: Request) => (
        ctx.provider.getAutumnActivity(accountId, req.params.key)
    )));
    app.post('/api/activities/autumn/:key/:action', withAccount((accountId: string, req: Request) => (
        ctx.provider.operateAutumnActivity(accountId, req.params.key, req.params.action, req.body)
    )));

    app.get('/api/farm-shops', withAccount((accountId: string) => ctx.provider.getFarmShops(accountId)));
    app.post('/api/farm-shops/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseFarmShopProduct(accountId, req.body?.shopId, req.body?.goodsId, req.body?.count, req.body?.expectedOffer)
    )));
    app.get('/api/props-shop', withAccount((accountId: string) => ctx.provider.getPropsShop(accountId)));
    app.post('/api/props-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseProps(accountId, req.body?.goodsId, req.body?.count, req.body?.expectedOffer)
    )));
    app.get('/api/decor-state', withAccount((accountId: string) => ctx.provider.getDecorState(accountId)));
    app.get('/api/pet-shop', withAccount((accountId: string) => ctx.provider.getPetShop(accountId)));
    app.get('/api/pet-decor', withAccount((accountId: string) => ctx.provider.getPetDecor(accountId)));
    app.post('/api/decor-equip', withAccount((accountId: string, req: Request) => (
        ctx.provider.equipSkin(accountId, req.body?.skinId, req.body?.slotType)
    )));
    app.post('/api/shop-buy', withAccount((accountId: string, req: Request) => (
        ctx.provider.buyShopGoods(accountId, req.body?.shopId, req.body?.goodsId, req.body?.price, req.body?.count)
    )));

    app.get('/api/game-mall', withAccount((accountId: string, req: Request) => (
        ctx.provider.getMallCatalog(accountId, req.query.slotType, req.query.subSlotType)
    )));

    app.post('/api/game-mall/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseMallProduct(accountId, req.body?.goodsId, req.body?.count, req.body?.slotType, req.body?.expectedPrice)
    )));

    app.get('/api/mystery-shop', withAccount((accountId: string) => (
        ctx.provider.getMysteryShop(accountId)
    )));

    app.post('/api/mystery-shop/purchase', withAccount((accountId: string, req: Request) => (
        ctx.provider.purchaseMysteryOffer(accountId, req.body?.npcId)
    )));
}

module.exports = { mountCommerceRoutes };
