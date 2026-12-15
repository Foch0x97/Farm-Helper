import { isTrackedWorkerRpc } from '../config/tracked-tasks';
import { getDailyGiftOverview } from '../services/daily-routines';

const { getAutomation } = require('../models/store');
const { runExclusiveAutomationTask } = require('../services/automation-lock');
const { getSchedulerRegistrySnapshot } = require('../services/scheduler');

export interface WorkerRpcContext {
    accountId: () => string;
    isConnected: () => boolean;
    isLoginReady: () => boolean;
    applyRuntimeConfig: (snapshot: any, syncNow: boolean) => number;
    persistRoutineSnapshot: () => Promise<void>;
}

type RpcHandler = (args: any[], ctx: WorkerRpcContext) => Promise<any> | any;

function defineDomainHandlers(...groups: Array<Record<string, RpcHandler>>): Record<string, RpcHandler> {
    const merged: Record<string, RpcHandler> = Object.create(null);
    for (const group of groups) {
        for (const [method, handler] of Object.entries(group)) {
            if (Object.hasOwn(merged, method)) {
                throw new Error(`Duplicate worker RPC handler registered: ${method}`);
            }
            merged[method] = handler;
        }
    }
    return merged;
}

const ranchHandlers: Record<string, RpcHandler> = {
    // 打包版的 fork 使用 JSON IPC，会把缺省的好友 GID 编码成 null。
    getRanchState: args => require('../services/ranch').getRanchState(args[0], args[1], args[2] ?? undefined),
    clearRanchIllustratedNew: () => require('../services/ranch/book').clearGiantBookNew(),
    prepareRanchAction: args => require('../services/ranch').prepareRanchAction(args[0], args[1]),
    operateRanch: args => require('../services/ranch').operateRanch(args[0], args[1]),
};

const farmHandlers: Record<string, RpcHandler> = {
    getLands: args => require('../services/farm').getLandsDetail(args[0] === true),
    getSeeds: args => require('../services/farm').getAvailableSeeds(args[0] === true),
    purchaseSeed: args => require('../services/farm').purchaseSeed(args[0], args[1]),
    setAutomation: (args, ctx) => {
        const payload = args && args[0] ? args[0] : {};
        ctx.applyRuntimeConfig({ automation: { [payload.key]: payload.value } }, true);
        return getAutomation();
    },
    doFarmOp: args => runExclusiveAutomationTask('manual_farm_operation', () => (args[0] === 'remove'
        ? require('../services/farm/remove').removeSelectedFarmPlants(args[1])
        : require('../services/farm').runFarmOperation(args[0], args[1], args[2] === true))),
    fertilizeOwnLand: args => require('../services/farm').fertilizeOwnLand(args[0], args[1]),
    fertilizeAllOwnLands: args => require('../services/farm').fertilizeAllOwnLands(args[0], args[1]),
    buyFertilizer: args => require('../services/mall').autoBuyFertilizer(
        true,
        args[0] || 'organic',
        Number(args[1]) || 0,
        args[2] === true,
    ),
    checkAndBuyFertilizer: args => require('../services/mall').checkAndBuyFertilizerBoth(args[0] || {}, args[1] === true),
    getAnalytics: args => require('../services/analytics').getPlantRankings(args[0]),
    getSelfInteractionItems: args => require('../services/friend-interaction-items').getSelfInteractionItems(args[0] === true),
    useSelfInteractionItemBatch: args => require('../services/friend-interaction-items').useSelfInteractionItemBatch(args[0], args[1], args[2] === true),
};

const catalogAndDailyHandlers: Record<string, RpcHandler> = {
    getIllustratedSnapshot: () => require('../services/illustrated').getIllustratedSnapshot(),
    claimIllustratedRewards: args => require('../services/illustrated').claimIllustratedRewards(args[0]),
    clearIllustratedNew: args => require('../services/illustrated').clearIllustratedNew(args[0]),
    getCollectionsSnapshot: () => require('../services/collections').getCollectionsSnapshot(),
    operateCollections: args => require('../services/collections').operateCollections(args[0], args[1]),
    getSolarCalendar: () => require('../services/solar-calendar').getSolarCalendar(),
    operateSolarCalendar: args => require('../services/solar-calendar').operateSolarCalendar(args[0], args[1]),
    getDailyGiftOverview: args => getDailyGiftOverview('live', args[0] === true),
    redeemGiftCode: args => require('../services/gift-code').redeemGiftCode(args[0]),
};

const friendAndSocialHandlers: Record<string, RpcHandler> = {
    getFriends: async (args) => {
        const friend = require('../services/friend');
        const list = await friend.getFriendsList(args[0] === true, 'normal', args[1] === true);
        return args[2] ? { data: list, partial: friend.isFriendsListPartial() } : list;
    },
    getFriendsCache: (args) => {
        const friend = require('../services/friend');
        const list = friend.getFriendsListCacheOnly();
        return args[0] ? { data: list, partial: friend.isFriendsListPartial() } : list;
    },
    clearFriendsCache: () => {
        require('../services/friend').clearFriendsListCache();
        return { ok: true };
    },
    getInteractRecords: () => require('../services/interact').getInteractRecords(),
    getFriendLands: args => require('../services/friend').getFriendLandsDetail(args[0], args[1] === true),
    getFriendInteractionItems: args => require('../services/friend-interaction-items').getFriendInteractionItems(args[0] === true),
    useFriendInteractionItemBatch: args => require('../services/friend-interaction-items').useFriendInteractionItemBatch(args[0], args[1], args[2], args[3] === true),
    useFriendFarmInteractionItem: args => require('../services/friend-interaction-items').useFriendFarmInteractionItem(args[0], args[1], args[2] === true),
    doFriendOp: args => require('../services/friend').doFriendOperation(args[0], args[1], args[2] === true),
    delFriend: args => require('../services/friend').deleteFriend(args[0]),
    getCloseFriendOverview: args => require('../services/close-friend').getCloseFriendOverview({ force: args[0] === true }),
    applyCloseFriend: args => require('../services/close-friend').applyCloseFriend(...args),
    acceptCloseFriend: args => require('../services/close-friend').acceptCloseFriend(...args),
    rejectCloseFriend: args => require('../services/close-friend').rejectCloseFriend(...args),
    dissolveCloseFriend: args => require('../services/close-friend').dissolveCloseFriend(...args),
    setCloseFriendRemark: args => require('../services/close-friend').setCloseFriendRemark(...args),
    claimCloseFriendReward: args => require('../services/close-friend').claimCloseFriendReward(...args),
    markCloseFriendInteractionsViewed: args => require('../services/close-friend').markInteractionsViewed(...args),
    markCloseFriendApplicationsViewed: args => require('../services/close-friend').markApplicationsViewed(...args),
    getFriendRankings: () => require('../services/friend-rankings').getFriendRankings(),
    readNextRankingCareers: () => require('../services/friend-rankings').readNextRankingCareers(),
};

const warehouseHandlers: Record<string, RpcHandler> = {
    getBag: () => require('../services/warehouse').getBagDetail(),
    getBagSeeds: () => require('../services/warehouse').getBagSeeds(),
    getDiamondBalance: () => require('../services/pay').getDiamondBalance(),
    useItem: (args) => {
        const { useItem } = require('../services/warehouse');
        const itemId = Number(args[0]) || 0;
        const count = Math.max(1, Number(args[1]) || 1);
        const uid = Number(args[2]) || 0;
        return useItem(itemId, count, [], uid);
    },
    sellItems: (args) => {
        const { sellItems } = require('../services/warehouse');
        const sellList = Array.isArray(args[0]) ? args[0] : [];
        return sellItems(sellList.map((it: any) => ({
            id: it.id,
            count: it.count,
            uid: it.uid || 0,
            expire_time: it.expireTime ?? it.expire_time,
        })));
    },
    setItemsLocked: args => require('../services/warehouse').setItemsLocked(args[0], args[1] === true),
};

const petHandlers: Record<string, RpcHandler> = {
    getDogSkillGiftStatus: async () => {
        const dogGifts = require('../services/dog-skill-gifts');
        const info = await dogGifts.getDogInfo();
        return { pendingCount: dogGifts.getPendingGiftCount(info) };
    },
    claimDogSkillGifts: () => require('../services/dog-skill-gifts').checkAndClaimDogSkillGifts(undefined, true),
    getPetInfo: () => require('../services/pets').getPetInfo(),
    activateDog: args => require('../services/pets').activateDog(args[0]),
    deployDog: async (args) => {
        const result = await require('../services/pets').deployDog(args[0]);
        require('../services/farm').releasePetGuard();
        return result;
    },
    withdrawDog: async () => {
        const result = await require('../services/pets').withdrawDog();
        require('../services/farm').releasePetGuard();
        return result;
    },
    runPetAutoFeed: (_args, ctx) => require('../services/pet-auto-feed').runPetAutoFeed(() => ctx.isLoginReady()),
    useDogFood: args => require('../services/pets').useDogFood(args[0], args[1], args[2]),
    getPetProtectLogs: () => require('../services/pets').getProtectLogs(),
};

const commerceHandlers: Record<string, RpcHandler> = {
    getFarmShops: () => require('../services/commerce').getFarmShops(),
    purchaseFarmShopProduct: args => require('../services/commerce').purchaseFarmShopProduct(args[0], args[1], args[2], args[3]),
    getPropsShop: () => require('../services/commerce').getPropsShop(),
    purchaseProps: args => require('../services/commerce').purchaseProps(args[0], args[1], args[2]),
    getDecorState: () => require('../services/skin-shop').getDecorState(),
    getPetShop: () => require('../services/skin-shop').getPetShop(),
    getPetDecor: () => require('../services/skin-shop').getPetDecor(),
    equipSkin: args => require('../services/skin-shop').equipSkin(args[0], args[1]),
    buyShopGoods: args => require('../services/skin-shop').buyShopGoods(args[0], args[1], args[2], args[3]),
    getMallCatalog: args => require('../services/commerce').getMallCatalog(args[0], args[1]),
    purchaseMallProduct: args => require('../services/commerce').purchaseMallProduct(args[0], args[1], args[2], args[3]),
    getMysteryShop: () => require('../services/commerce').getMysteryShop(),
    purchaseMysteryOffer: args => require('../services/commerce').purchaseMysteryOffer(args[0]),
    getRareShop: args => require('../services/rare-shop').getShopInfo(...args),
    purchaseRareShop: args => require('../services/rare-shop').buySlot(...args),
};

const activityHandlers: Record<string, RpcHandler> = {
    getRanchActivityDirectorySnapshot: () => require('../services/activity-center').getRanchActivityDirectorySnapshot(),
    getActivityDirectorySnapshot: () => require('../services/activity-center').getActivityDirectorySnapshot(),
    getMapleMarketOverview: () => require('../services/activity-center').getMapleMarketOverview(),
    getMapleMarketPurchaseRecords: () => require('../services/activity-center').getMapleMarketPurchaseRecords(),
    getMapleFriendShopQuotes: args => require('../services/activity-center').getMapleFriendShopQuotes(args[0]),
    sellMapleMarketPotatoes: args => require('../services/activity-center').sellMapleMarketPotatoes(args[0], args[1], args[2]),
    claimMapleMarketCommission: () => require('../services/activity-center').claimMapleMarketCommission(),
    claimMapleMarketSeeds: () => require('../services/activity-center').claimMapleMarketSeeds(),
    shareMapleMarketQuote: () => require('../services/activity-center').shareMapleMarketQuote(),
    exchangeMapleMarketGoods: args => require('../services/activity-center').exchangeMapleMarketGoods(args[0], args[1], args[2], args[3]),
    getActivityCenterSnapshot: () => require('../services/activity-center').getActivityCenterSnapshot(),
    getCurrentSeasonEvent: () => require('../services/activity-center').getCurrentSeasonEvent(),
    getCurrentStellarActivity: () => require('../services/activity-center').getCurrentStellarActivity(),
    getCurrentStarSandShop: () => require('../services/activity-center').getCurrentStarSandShop(),
    getCurrentSolarTerms: () => require('../services/activity-center').getCurrentSolarTerms(),
    getCurrentQixiActivity: () => require('../services/activity-center').getCurrentQixiActivity(),
    getCurrentCharityRedFlowerActivity: () => require('../services/activity-center').getCurrentCharityRedFlowerActivity(),
    getPetDiary: () => require('../services/activity-center').getPetDiary(),
    operatePetDiary: args => require('../services/activity-center').operatePetDiary(args[0], args[1]),
    getPetDiaryRecords: args => require('../services/activity-center').getPetDiaryRecords(args[0]),
    getPetDiaryFriend: args => require('../services/activity-center').getPetDiaryFriend(args[0]),
    claimCharityRedFlowerSeeds: () => require('../services/activity-center').claimCharityRedFlowerSeeds(),
    donateCharityRedFlowerLove: () => require('../services/activity-center').donateCharityRedFlowerLove(),
    claimCharityRedFlowerDailyGift: () => require('../services/activity-center').claimCharityRedFlowerDailyGift(),
    claimCharityRedFlowerProgressReward: args => require('../services/activity-center').claimCharityRedFlowerProgressReward(args[0]),
    getCurrentWeatherActivity: () => require('../services/activity-center').getCurrentWeatherActivity(),
    buyWeatherBottle: args => require('../services/activity-center').buyWeatherBottle(args[0]),
    collectWeatherBottle: args => require('../services/activity-center').collectWeatherBottle(args[0]),
    lightWeatherResearch: args => require('../services/activity-center').lightWeatherResearch(args[0]),
    summonWeatherRain: () => require('../services/activity-center').summonWeatherRain(),
    claimBattlePassRewards: () => require('../services/activity-center').claimBattlePassRewards(),
    exchangeStarSandGoods: args => require('../services/activity-center').exchangeStarSandGoods(args[0], args[1]),
    lightConstellation: () => require('../services/activity-center').lightConstellation(),
    claimSolarTerm: args => require('../services/activity-center').claimSolarTerm(String(args[0] || '')),
    getCurrentQingMeiActivity: () => require('../services/activity-center').getCurrentQingMeiActivity(),
    claimQingMeiDailySeed: () => require('../services/activity-center').claimQingMeiDailySeed(),
    startQingMeiBrew: args => require('../services/activity-center').startQingMeiBrew(args[0]),
    continueQingMeiBrew: () => require('../services/activity-center').continueQingMeiBrew(),
    settleQingMeiBrew: () => require('../services/activity-center').settleQingMeiBrew(),
    claimQixiBridgeRewards: () => require('../services/activity-center').claimQixiBridgeRewards(),
    giftQixiSachet: args => require('../services/activity-center').giftQixiSachet(args[0], args[1]),
    exchangeWeatherCollectorBottle: () => require('../services/activity-center').exchangeWeatherCollectorBottle(),
    getWeatherFriends: () => require('../services/activity-center').getWeatherFriends(),
    scanWeatherFriends: args => require('../services/activity-center').scanWeatherFriends(args[0]),
    useWeatherCollectorBottle: args => require('../services/activity-center').useWeatherCollectorBottle(args[0]),
    useWeatherSummonBottle: () => require('../services/activity-center').useWeatherSummonBottle(),
    useWeatherFrogBottle: args => require('../services/activity-center').useWeatherFrogBottle(args[0]),
    useWeatherCloudBottle: args => require('../services/activity-center').useWeatherCloudBottle(args[0], args[1]),
    advanceWeatherResearch: args => require('../services/activity-center').advanceWeatherResearch(args[0]),
    getAutumnActivity: args => require('../services/autumn-activities').getAutumnActivity(args[0]),
    operateAutumnActivity: args => require('../services/autumn-activities').operateAutumnActivity(args[0], args[1], args[2]),
    getMugeActivity: () => require('../services/muge-activity').getMugeActivity(),
    operateMugeActivity: args => require('../services/muge-activity').operateMugeActivity(args[0], args[1]),
    getMilkTeaActivity: args => require('../services/milk-tea').getMilkTeaActivity(args[0], args[1]),
    operateMilkTeaActivity: args => require('../services/milk-tea').operateMilkTeaActivity(args[0], args[1]),
    getShareRewardActivity: args => require('../services/share-reward-activity').getShareRewardActivity(args[0]),
    operateShareRewardActivity: args => require('../services/share-reward-activity').operateShareRewardActivity(args[0], args[1], args[2]),
    getTravelActivity: () => require('../services/activity-center').getTravelActivity(),
    getTravelTrip: () => require('../services/activity-center').getTravelTrip(),
    getTravelMemory: () => require('../services/activity-center').getTravelMemory(),
    getTravelInvites: () => require('../services/activity-center').getTravelInvites(),
    getTravelMap: () => require('../services/activity-center').getTravelMap(),
    getTravelDiaries: () => require('../services/activity-center').getTravelDiaries(),
    getTravelPass: () => require('../services/activity-center').getTravelPass(),
    getTravelCardHolders: args => require('../services/activity-center').getTravelCardHolders(...args),
    getTravelCardInbox: () => require('../services/activity-center').getTravelCardInbox(),
    giftTravelCard: (args, ctx) => require('../services/activity-center').giftTravelCard(ctx.accountId(), ...args),
    requestTravelCard: (args, ctx) => require('../services/activity-center').requestTravelCard(ctx.accountId(), ...args),
    claimTravelCardGift: (args, ctx) => require('../services/activity-center').claimTravelCardGift(ctx.accountId(), ...args),
    agreeTravelCardRequest: (args, ctx) => require('../services/activity-center').agreeTravelCardRequest(ctx.accountId(), ...args),
    declineTravelCardRequest: (args, ctx) => require('../services/activity-center').declineTravelCardRequest(ctx.accountId(), ...args),
    markTravelCardsRead: (args, ctx) => require('../services/activity-center').markTravelCardsRead(ctx.accountId(), ...args),
    claimTravelAlbumReward: (args, ctx) => require('../services/activity-center').claimTravelAlbumReward(ctx.accountId(), ...args),
    unlockTravelPass: (args, ctx) => require('../services/activity-center').unlockTravelPass(ctx.accountId(), ...args),
    claimTravelPass: (args, ctx) => require('../services/activity-center').claimTravelPass(ctx.accountId(), ...args),
    placeTravelItem: (args, ctx) => require('../services/activity-center').placeTravelItem(ctx.accountId(), ...args),
    sendTravelInvite: (args, ctx) => require('../services/activity-center').sendTravelInvite(ctx.accountId(), ...args),
    claimTravelInitialItem: (args, ctx) => require('../services/activity-center').claimTravelInitialItem(ctx.accountId(), ...args),
    claimTravelLetter: (args, ctx) => require('../services/activity-center').claimTravelLetter(ctx.accountId(), ...args),
    claimTravelSettle: (args, ctx) => require('../services/activity-center').claimTravelSettle(ctx.accountId(), ...args),
    buyTravelFood: (args, ctx) => require('../services/activity-center').buyTravelFood(ctx.accountId(), ...args),
    unlockTravelCard: (args, ctx) => require('../services/activity-center').unlockTravelCard(ctx.accountId(), ...args),
    withdrawTravelDog: (args, ctx) => require('../services/activity-center').withdrawTravelDog(ctx.accountId(), ...args),
    deployTravelDog: (args, ctx) => require('../services/activity-center').deployTravelDog(ctx.accountId(), ...args),
};

const diagnosticHandlers: Record<string, RpcHandler> = {
    getSchedulers: async (_args, ctx) => {
        await ctx.persistRoutineSnapshot();
        return getSchedulerRegistrySnapshot();
    },
};

export const WORKER_RPC_HANDLERS = defineDomainHandlers(
    ranchHandlers,
    farmHandlers,
    catalogAndDailyHandlers,
    friendAndSocialHandlers,
    warehouseHandlers,
    petHandlers,
    commerceHandlers,
    activityHandlers,
    diagnosticHandlers,
);

export function listWorkerRpcMethods(): string[] {
    return ['applyRuntimeConfigSnapshot', ...Object.keys(WORKER_RPC_HANDLERS)];
}

export function createWorkerRpcDispatcher(ctx: WorkerRpcContext) {
    return async function dispatchWorkerRpc(method: string, rawArgs: any[] = []): Promise<{
        result: any;
        error: { message: string; code?: string | number; errorMessage?: string; name?: string } | string | null;
    }> {
        const args = Array.isArray(rawArgs) ? rawArgs : [];
        let result: any = null;
        let error: { message: string; code?: string | number; errorMessage?: string; name?: string } | string | null = null;

        try {
            if (method === 'applyRuntimeConfigSnapshot') {
                const appliedRevision = ctx.applyRuntimeConfig((args && args[0]) || {}, true);
                result = { appliedRevision };
            } else {
                if (!ctx.isConnected()) {
                    throw new Error('账号未连接');
                }
                const handler = WORKER_RPC_HANDLERS[method];
                const executeApi = async () => {
                    if (!ctx.isLoginReady() || !ctx.isConnected()) throw new Error('账号未连接');
                    if (!handler) {
                        error = 'Unknown method';
                        return;
                    }
                    result = await handler(args, ctx);
                };
                await runExclusiveAutomationTask(`api:${method}`, () => (isTrackedWorkerRpc(method)
                    ? require('../utils/operation-receipt').runTrackedTask(ctx.accountId(), method, executeApi)
                    : executeApi()));
            }
        } catch (e: any) {
            error = {
                message: String(e?.message || e || 'Worker API error'),
                code: e?.code,
                errorMessage: e?.errorMessage ?? e?.error_message,
                name: String(e?.name || 'Error'),
            };
        }

        return { result, error };
    };
}
