export {};

interface LinkedStealDeps {
    accountId: string;
    getGid: () => number;
    isAlive: () => boolean;
    getAutomation: () => any;
    enterFriendFarm: (gid: number) => Promise<any>;
    leaveFriendFarm: (gid: number) => Promise<void>;
    stealHarvest: (gid: number, landIds: number[]) => Promise<any>;
    log: (...args: any[]) => void;
    logWarn: (...args: any[]) => void;
    sendToMaster: (message: any) => void;
}

async function onLinkedHarvestReady(msg: any, deps: LinkedStealDeps): Promise<void> {
    const linkedSteal = require('./linked-steal');
    const linked = require('./linked-harvest');

    const accountId = deps.accountId;
    const gid = Number(deps.getGid()) || 0;
    if (!deps.isAlive() || !gid) return;
    if (String(accountId) !== String(msg?.mainId || '')) return;
    if (gid === Number(msg?.smallGid)) return;

    const wanted = linkedSteal.parseReadyCrops(msg);
    if (!wanted.size) return;
    if (!linked.isCurrentLink(String(msg.smallId || ''), accountId, String(msg.linkId || ''))) return;
    if (!linked.currentReadyDelivery(msg, accountId)) return;

    const automation = deps.getAutomation() || {};
    const friendStealEnabled = automation.friend !== false && automation.friend_steal !== false;
    deps.log('账号联动', `小号 #${msg.smallId} 有 ${wanted.size} 块成熟土地待偷取${friendStealEnabled ? '' : '（未开启自动偷菜，请手动前往）'}`, {
        module: 'friend', event: '小号成熟提醒', landIds: [...wanted.keys()],
    });

    if (!friendStealEnabled) return;

    let lands: any[] = [];
    try {
        const enterReply = await deps.enterFriendFarm(Number(msg.smallGid));
        lands = Array.isArray(enterReply?.lands) ? enterReply.lands : [];
    } catch (error: any) {
        deps.logWarn('账号联动', `进入小号 #${msg.smallId} 农场失败：${String(error?.message || error)}`, {
            module: 'friend', event: '联动巡查', result: 'error',
        });
        return;
    }

    try {
        const targets = linkedSteal.pickTargetLands(lands, wanted, gid);
        const alreadyStolen = linkedSteal.pickAlreadyStolenLands(lands, wanted, gid);
        if (!targets.length) {
            if (alreadyStolen.length) {
                deps.sendToMaster(linkedSteal.buildActorMessage({
                    smallId: String(msg.smallId),
                    smallGid: Number(msg.smallGid),
                    mainGid: gid,
                    linkId: String(msg.linkId),
                    landIds: alreadyStolen,
                    crops: wanted,
                    at: Date.now(),
                    sourceEpoch: String(process.env.FARM_SESSION_EPOCH || ''),
                }));
                deps.log('账号联动', `小号 #${msg.smallId} 的 ${alreadyStolen.length} 块地大号已偷过，补发回执放行小号收获`, {
                    module: 'friend', event: '联动巡查', result: 'restored', landIds: alreadyStolen,
                });
            } else {
                deps.log('账号联动', `小号 #${msg.smallId} 的成熟地块已无可偷内容`, {
                    module: 'friend', event: '联动巡查', result: 'skipped',
                });
            }
            return;
        }
        let reply: any = null;
        try {
            reply = await deps.stealHarvest(Number(msg.smallGid), targets);
        } catch (error: any) {
            deps.logWarn('账号联动', `偷取小号 #${msg.smallId} 的土地失败：${String(error?.message || error)}`, {
                module: 'friend', event: '联动巡查', result: 'error',
            });
        }
        const harvested = reply ? linkedSteal.collectHarvested(targets, reply, wanted, gid) : [];
        if (!harvested.length) {
            deps.log('账号联动', `小号 #${msg.smallId} 的 ${targets.length} 块地未确认偷到`, {
                module: 'friend', event: '联动巡查', result: 'empty',
            });
            return;
        }
        deps.sendToMaster(linkedSteal.buildActorMessage({
            smallId: String(msg.smallId),
            smallGid: Number(msg.smallGid),
            mainGid: gid,
            linkId: String(msg.linkId),
            landIds: harvested,
            crops: wanted,
            at: Date.now(),
            sourceEpoch: String(process.env.FARM_SESSION_EPOCH || ''),
        }));
        deps.log('账号联动', `已偷取小号 #${msg.smallId} 的 ${harvested.length} 块成熟土地`, {
            module: 'friend', event: '联动巡查', result: 'ok', landIds: harvested,
        });
    } finally {
        try { await deps.leaveFriendFarm(Number(msg.smallGid)); } catch { /* ignore */ }
    }
}

module.exports = { onLinkedHarvestReady };
