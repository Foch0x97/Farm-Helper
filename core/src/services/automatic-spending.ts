import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Amounts = Record<string, string | number>;
interface Spend {
    id: string;
    day: string;
    scope: string;
    target: string;
    costs: Amounts;
    state: 'pending' | 'spent';
    createdAt?: number;
    uncertain?: boolean;
}
interface Plan {
    scope: string;
    target: string;
    costs: Amounts;
    balances: Amounts;
    limits?: Amounts;
    reserves?: Amounts;
    once?: boolean;
}
const fail = (message: string) => Object.assign(new Error(message), { code: 'AUTO_SPENDING_BLOCKED' });
function amount(value: unknown): bigint {
    const text = String(value ?? '');
    if (!/^\d+$/.test(text)) throw fail('资源数量未确认，暂不自动消费');
    return BigInt(text);
}

/** 调用方只传已核对的报价。先持久化占用，再写入游戏，未知结果保留预算占用。 */
export function createAutomaticSpending(deps: { read: () => Spend[]; write: (rows: Spend[]) => void; day: () => string }) {
    let queue: Promise<unknown> = Promise.resolve();
    const usage = (scope: string, currency: string) => deps.read()
        .filter(row => row.day === deps.day() && row.scope === scope)
        .reduce((total, row) => total + amount(row.costs[currency] ?? 0), 0n);
    async function spend<T>(plan: Plan, run: () => Promise<T>, actual?: (result: T) => Amounts | null): Promise<T> {
        const work = async () => {
            const day = deps.day();
            const rows = deps.read();
            if (rows.some(row => row.scope === plan.scope && row.target === plan.target && row.state === 'pending'))
                throw fail('上次自动消费结果待核对，暂不重复购买');
            if (plan.once && rows.some(row => row.scope === plan.scope && row.target === plan.target))
                throw fail('本轮商品已完成自动兑换');
            for (const [currency, value] of Object.entries(plan.costs)) {
                const cost = amount(value);
                const balance = amount(plan.balances[currency]);
                const reserve = amount(plan.reserves?.[currency] ?? 0);
                const held = rows.filter(row => row.state === 'pending')
                    .reduce((sum, row) => sum + amount(row.costs[currency] ?? 0), 0n);
                if (cost <= 0n || balance - reserve - held < cost) throw fail('扣除保留余额后不足，跳过自动消费');
                const limit = plan.limits?.[currency];
                const used = rows.filter(row => row.day === day && row.scope === plan.scope)
                    .reduce((sum, row) => sum + amount(row.costs[currency] ?? 0), 0n);
                if (limit !== undefined && used + cost > amount(limit)) throw fail('今日自动消费预算不足');
            }
            if (!Object.keys(plan.costs).length) throw fail('缺少已确认的消费价格');
            const record: Spend = { id: randomUUID(), day, scope: plan.scope, target: plan.target, costs: plan.costs, state: 'pending', createdAt: Date.now() };
            deps.write([...rows.filter(row => row.state === 'pending' || row.day >= day.slice(0, 7)), record]);
            try {
                const result = await run();
                const costs = actual?.(result) || record.costs;
                for (const value of Object.values(costs)) amount(value);
                deps.write(deps.read().map(row => row.id === record.id ? { ...row, costs, state: 'spent' as const } : row));
                return result;
            }
            catch (error: any) {
                // 服务端明确拒绝或本地校验失败可释放占用；网络中断及回执解析异常保留。
                if (error?.confirmedRejected === true
                    || ['TRAVEL_INPUT_INVALID', 'TRAVEL_LOCKED'].includes(error?.code)) {
                    deps.write(deps.read().filter(row => row.id !== record.id));
                }
                else deps.write(deps.read().map(row => row.id === record.id ? { ...row, uncertain: true } : row));
                throw error;
            }
        };
        const task = queue.then(work, work);
        queue = task.catch(() => {});
        return task;
    }
    return { spend, usage };
}

const stores = new Map<string, ReturnType<typeof createAutomaticSpending>>();
function spendingFile(id: string) {
    if (!id) throw fail('自动消费缺少账号标识');
    const { getDataDir } = require('../config/runtime-paths');
    return join(getDataDir(), 'automatic-spending', `${createHash('sha256').update(id).digest('hex')}.json`);
}
export function pendingAutomaticSpending(accountId: string) {
    const file = spendingFile(accountId);
    const rows: Spend[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    return rows.filter(row => row.state === 'pending' && (row.uncertain || !row.createdAt || Date.now() - row.createdAt > 120000)).map(row => ({ id: row.id, scope: row.scope, day: row.day, costs: row.costs, createdAt: row.createdAt || Date.parse(`${row.day}T00:00:00+08:00`),
        label: ({ travel: '旅行食物补购', 'ranch-market': '牧场集市兑换', 'ranch-cans': '牧场罐头喂养', 'rare-shop': '稀有商店购买', firework: '烟花互动', restaurant: '餐厅经营消费' } as any)[row.scope] || '自动消费' }));
}
export function reviewAutomaticSpending(accountId: string, id: string) {
    const file = spendingFile(accountId);
    const rows: Spend[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    if (!rows.some(row => row.id === id && row.state === 'pending')) throw fail('该条待核对记录不存在或已处理');
    const row = rows.find(row => row.id === id)!;
    if (!row.uncertain && row.createdAt && Date.now() - row.createdAt < 120000) throw fail('操作仍在执行，请稍后核对');
    require('./json-db').writeJsonFileAtomic(file, rows.map(row => row.id === id ? { ...row, state: 'spent' } : row));
}
export function currentAutomaticSpending() {
    const id = process.env.FARM_ACCOUNT_ID;
    if (!id) throw fail('自动消费缺少账号标识');
    const file = spendingFile(id);
    if (!stores.has(file)) {
        const { writeJsonFileAtomic } = require('./json-db');
        const { getServerTimeSec } = require('../utils/utils');
        stores.set(file, createAutomaticSpending({
            read: () => {
                if (!existsSync(file)) return [];
                const rows = JSON.parse(readFileSync(file, 'utf8'));
                if (!Array.isArray(rows) || rows.some(row => !row.id || !row.day || !row.scope || !row.costs || !['pending', 'spent'].includes(row.state)))
                    throw fail('自动消费记录异常，已停止本轮消费');
                return rows;
            },
            write: rows => writeJsonFileAtomic(file, rows),
            day: () => new Date((getServerTimeSec() + 8 * 3600) * 1000).toISOString().slice(0, 10),
        }));
    }
    return stores.get(file)!;
}
