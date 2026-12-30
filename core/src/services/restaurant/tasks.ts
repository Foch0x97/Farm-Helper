import { recordAccountReceipt } from '../account-ledger';
export {};

const { sendMsgAsync } = require('../../utils/network');
const { types } = require('../../utils/proto');
const { toLong, toNum, log, sleep } = require('../../utils/utils');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
const cfg = require('../../config/restaurantConfig');

function mapTaskRewards(items: any[]): Array<{ id: number; name: string; count: number }> {
    const merged = new Map<number, { id: number; name: string; count: number }>();
    for (const item of Array.isArray(items) ? items : []) {
        const id = toNum(item?.id ?? item?.item_id);
        const count = toNum(item?.count);
        if (!id || count <= 0) continue;
        const prev = merged.get(id);
        if (prev) prev.count += count;
        else merged.set(id, { id, name: String(cfg.getRestaurantItemName(id, getItemById(id)?.name)), count });
    }
    return Array.from(merged.values());
}

async function getTaskInfoRaw(): Promise<any> {
    const body = types.TaskInfoRequest.encode(types.TaskInfoRequest.create({ global_scene_id: 3 })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'TaskInfo', body);
    return types.TaskInfoReply.decode(replyBody);
}

async function getTasksData(): Promise<any> {
    const reply = await getTaskInfoRaw();
    const plain = types.TaskInfoReply.toObject(reply, { longs: Number, enums: Number, defaults: true, arrays: true, objects: true });
    const enrich = (list: any[]) => (Array.isArray(list) ? list : []).map((task: any) => ({
        ...task,
        rewards: (Array.isArray(task.rewards) ? task.rewards : []).map((reward: any) => ({
            ...reward,
            name: getItemById(toNum(reward.id))?.name || `物品 #${toNum(reward.id)}`,
            image: getItemImageById(toNum(reward.id)) || '',
        })).concat((Array.isArray(task.extra_rewards) ? task.extra_rewards : []).map((reward: any) => ({
            ...reward,
            name: getItemById(toNum(reward.id))?.name || `物品 #${toNum(reward.id)}`,
            image: getItemImageById(toNum(reward.id)) || '',
        }))),
    }));
    return plain.task_info ? {
        growthTasks: enrich(plain.task_info.growth_tasks),
        dailyTasks: enrich(plain.task_info.daily_tasks),
        otherTasks: enrich(plain.task_info.tasks),
        actives: plain.task_info.actives || [],
    } : { growthTasks: [], dailyTasks: [], otherTasks: [], actives: [] };
}

async function sendClaimTask(taskId: number, doShared: boolean): Promise<any> {
    const body = types.ClaimTaskRewardRequest.encode(types.ClaimTaskRewardRequest.create({
        id: toLong(taskId),
        do_shared: doShared,
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.taskpb.TaskService', 'ClaimTaskReward', body);
    return types.ClaimTaskRewardReply.decode(replyBody);
}

async function claimOne(
    taskId: number,
    doShared: boolean = false,
    meta: { desc?: string; shareMultiple?: number } = {},
): Promise<any> {
    let usedShare = !!doShared;
    let result: any;
    try {
        result = await sendClaimTask(taskId, usedShare);
    } catch (error) {
        if (!usedShare) throw error;
        // 分享倍率被服务端拒收时自动回退 1 倍基础领取，避免卡死成长任务序列。
        usedShare = false;
        result = await sendClaimTask(taskId, false);
    }
    const rewards = mapTaskRewards(Array.isArray(result?.items) ? result.items : []);
    const rewardNames = rewards
        .map((item) => `${item.name} ×${item.count.toLocaleString('zh-CN')}`)
        .join('、');
    const multipleText = usedShare
        ? `（分享${toNum(meta.shareMultiple) > 1 ? ` ${toNum(meta.shareMultiple)} 倍` : '翻倍'}）`
        : '';
    log('餐厅', `领取任务奖励：${meta.desc || `#${taskId}`}${multipleText}${rewardNames ? ` → ${rewardNames}` : ''}`, {
        module: 'restaurant',
        event: 'restaurant_task_claim',
        result: 'ok',
        taskId,
        shared: usedShare,
    });
    if (rewards.length) {
        recordAccountReceipt(
            `餐厅 · 任务奖励（${meta.desc || `#${taskId}`}）`,
            rewards.map((item) => ({ id: item.id, count: String(item.count) })),
        );
    }
    const plain = typeof result?.$type?.toObject === 'function'
        ? result.$type.toObject(result, { longs: Number, enums: Number, defaults: true, arrays: true, objects: true })
        : (result || {});
    return { ...plain, rewards };
}

function taskList(info: any): any[] {
    return [
        ...(Array.isArray(info?.growth_tasks) ? info.growth_tasks : []),
        ...(Array.isArray(info?.daily_tasks) ? info.daily_tasks : []),
        ...(Array.isArray(info?.tasks) ? info.tasks : []),
    ];
}

async function claimAllDetailed(): Promise<{ claimed: number; rewards: Array<{ id: number; name: string; count: number }> }> {
    let total = 0;
    const rawRewards: Array<{ id: number; name: string; count: number }> = [];
    const attempted = new Set<number>();
    for (let pass = 0; pass < 5; pass++) {
        const reply = await getTaskInfoRaw();
        const info = reply?.task_info;
        if (!info) break;
        const claimable = taskList(info).filter((task: any) => {
            const id = toNum(task?.id);
            if (id <= 0 || attempted.has(id)) return false;
            if ([4, 5].includes(toNum(task?.task_type))) return false;
            if (!task?.is_unlocked || task?.is_claimed) return false;
            const progress = toNum(task?.progress);
            const target = toNum(task?.total_progress);
            return target > 0 && progress >= target;
        });
        if (!claimable.length) break;
        let claimedThisPass = 0;
        for (const task of claimable) {
            const id = toNum(task.id);
            attempted.add(id);
            try {
                const shareMultiple = toNum(task.share_multiple);
                const res = await claimOne(id, shareMultiple > 1, { desc: task.desc || String(id), shareMultiple });
                if (Array.isArray(res?.rewards)) rawRewards.push(...res.rewards);
                total++;
                claimedThisPass++;
                await sleep(250);
            } catch (error: any) {
                log('餐厅', `领取任务奖励失败：${task.desc || id} ${error?.message || error}`, {
                    module: 'restaurant',
                    event: 'restaurant_task_claim',
                    result: 'error',
                    taskId: id,
                });
            }
        }
        if (!claimedThisPass) break;
    }
    return { claimed: total, rewards: mapTaskRewards(rawRewards) };
}

async function claimAll(): Promise<number> {
    const res = await claimAllDetailed();
    return res.claimed;
}

module.exports = { getTaskInfoRaw, getTasksData, claimOne, claimAll, claimAllDetailed, taskList };
