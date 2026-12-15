export type GameSpace = 'farm' | 'ranch';

export interface TrackedTaskMeta {
    label: string;
    space: GameSpace;
    workerRpc?: boolean;
}

export const COMMERCE_PURCHASE_TASK = 'commerce:purchase';

export const TRACKED_TASK_DEFINITIONS: Record<string, TrackedTaskMeta> = {
    [COMMERCE_PURCHASE_TASK]: { label: '商城与商店购买', space: 'farm' },
    placeTravelItem: { label: '派遣宠物旅行', space: 'farm', workerRpc: true },
    sendTravelInvite: { label: '邀请好友同游', space: 'farm', workerRpc: true },
    unlockTravelPass: { label: '解锁川蜀纪行进阶奖励', space: 'farm', workerRpc: true },
    claimTravelPass: { label: '领取川蜀纪行奖励', space: 'farm', workerRpc: true },
    claimTravelInitialItem: { label: '领取旅行初始道具', space: 'farm', workerRpc: true },
    claimTravelLetter: { label: '领取旅行信件', space: 'farm', workerRpc: true },
    claimTravelSettle: { label: '领取旅行结算', space: 'farm', workerRpc: true },
    buyTravelFood: { label: '购买旅行食物', space: 'farm', workerRpc: true },
    unlockTravelCard: { label: '解锁旅行明信片', space: 'farm', workerRpc: true },
    claimTravelAlbumReward: { label: '领取明信片集卡奖励', space: 'farm', workerRpc: true },
    giftTravelCard: { label: '赠送旅行明信片', space: 'farm', workerRpc: true },
    requestTravelCard: { label: '索要旅行明信片', space: 'farm', workerRpc: true },
    claimTravelCardGift: { label: '收取好友赠卡', space: 'farm', workerRpc: true },
    agreeTravelCardRequest: { label: '同意好友求卡', space: 'farm', workerRpc: true },
    declineTravelCardRequest: { label: '谢绝好友求卡', space: 'farm', workerRpc: true },
    withdrawTravelDog: { label: '收回守护宠物', space: 'farm', workerRpc: true },
    deployTravelDog: { label: '派遣守护宠物', space: 'farm', workerRpc: true },
    purchaseRareShop: { label: '稀有商店购买', space: 'farm', workerRpc: true },
    equipSkin: { label: '切换场景装扮', space: 'farm', workerRpc: true },
    buyShopGoods: { label: '购买装扮或宠物商品', space: 'farm', workerRpc: true },
    applyCloseFriend: { label: '申请密友', space: 'farm', workerRpc: true },
    acceptCloseFriend: { label: '接受密友申请', space: 'farm', workerRpc: true },
    rejectCloseFriend: { label: '拒绝密友申请', space: 'farm', workerRpc: true },
    dissolveCloseFriend: { label: '解除密友', space: 'farm', workerRpc: true },
    setCloseFriendRemark: { label: '修改密友称谓', space: 'farm', workerRpc: true },
    claimCloseFriendReward: { label: '领取密友奖励', space: 'farm', workerRpc: true },
};

const WORKER_TRACKED_RPC_METHODS = new Set(
    Object.entries(TRACKED_TASK_DEFINITIONS)
        .filter(([, meta]) => meta.workerRpc === true)
        .map(([method]) => method),
);

export function isTrackedWorkerRpc(method: string): boolean {
    return WORKER_TRACKED_RPC_METHODS.has(method);
}

export function solarTaskKey(kind: 'claim' | 'answer' | 'season', id: string | number): string {
    return `solar:${kind}:${id}`;
}

export function describeTrackedTask(task: string): { label: string; space: GameSpace } {
    const key = String(task || '');
    if (Object.hasOwn(TRACKED_TASK_DEFINITIONS, key)) {
        const { label, space } = TRACKED_TASK_DEFINITIONS[key];
        return { label, space };
    }
    if (key.startsWith('solar:')) {
        return { label: '节令自动任务', space: 'farm' };
    }
    if (key.startsWith('ranch:')) {
        return { label: '牧场操作', space: 'ranch' };
    }
    return { label: '其他游戏操作', space: 'farm' };
}
