import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface TravelReceipt { id: string; trip: string; kind: 'letter' | 'settle'; at: number; rewards: any[] }
export function createTravelReceipts(read: () => TravelReceipt[], write: (rows: TravelReceipt[]) => void) {
    const receiptId = (kind: TravelReceipt['kind'], identity: string) =>
        createHash('sha256').update(`${kind}:${identity}`).digest('hex');

    function has(kind: TravelReceipt['kind'], identity: string): boolean {
        return !!identity && read().some(row => row.id === receiptId(kind, identity));
    }

    function record(kind: TravelReceipt['kind'], identity: string, trip: string, rewards: any[], at: number) {
        if (!identity || !rewards.length) return;
        const id = receiptId(kind, identity);
        const previous = read();
        if (previous.some(row => row.id === id)) return;
        write([{ id, trip: trip || `${kind}:${identity}`, kind, at, rewards }, ...previous].slice(0, 300));
    }
    function summary() {
        const receipts = read();
        const trips = new Map<string, any>();
        for (const row of receipts) {
            const group = trips.get(row.trip) || { trip: row.trip, at: row.at, receipts: [], rewards: [] };
            group.receipts.push(row);
            group.at = Math.max(group.at, row.at);
            for (const item of row.rewards) {
                const target = group.rewards.find((entry: any) => String(entry.id) === String(item.id));
                if (target) {
                    target.count = (BigInt(target.count) + BigInt(item.count)).toString();
                    target.image ||= item.image;
                    target.name ||= item.name;
                }
                else group.rewards.push({ ...item, count: String(item.count) });
            }
            trips.set(row.trip, group);
        }
        return [...trips.values()].sort((a, b) => b.at - a.at);
    }
    return { has, record, summary };
}
export function currentTravelReceipts() {
    const account = process.env.FARM_ACCOUNT_ID;
    if (!account) return createTravelReceipts(() => [], () => {});
    const { getDataDir } = require('../config/runtime-paths');
    const { writeJsonFileAtomic } = require('./json-db');
    const file = join(getDataDir(), 'travel-receipts', `${createHash('sha256').update(account).digest('hex')}.json`);
    return createTravelReceipts(() => {
        if (!existsSync(file)) return [];
        const rows = JSON.parse(readFileSync(file, 'utf8'));
        if (!Array.isArray(rows) || rows.some(row => !row.id || !row.trip || !['letter', 'settle'].includes(row.kind)
            || !Number.isFinite(row.at) || !Array.isArray(row.rewards) || row.rewards.some((item: any) => !item.id || !/^\d+$/.test(String(item.count)))))
            throw new Error('旅行领奖记录异常，请先核对记录文件');
        return rows.slice(0, 300);
    }, rows => writeJsonFileAtomic(file, rows));
}
