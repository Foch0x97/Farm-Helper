export {};
const { parseStealerGids } = require('./farm/stealers');
const { ADMIN_OWNER_ID } = require('../models/panel-users');
const RETRY_MS = 30_000;
const MAX_MESSAGE_AGE_MS = 30_000;
const NOTICE_RESEND_MS = 120_000;

const protectedGids = new Set<string>();

function ownerOf(account: any): string {
    return String(account?.ownerId || ADMIN_OWNER_ID).trim() || ADMIN_OWNER_ID;
}

function rememberProtectedGid(gid: unknown): boolean {
    const text = String(gid ?? '').trim();
    if (!/^\d+$/.test(text) || Number(text) <= 0) return false;
    protectedGids.add(text);
    return true;
}

function setProtectedGids(gids: unknown): void {
    protectedGids.clear();
    if (Array.isArray(gids)) for (const gid of gids) rememberProtectedGid(gid);
}

function getProtectedGids(): number[] {
    return [...protectedGids].map(Number).filter(Number.isFinite);
}

function positiveId(value: unknown): boolean {
    return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

function cropStamp(plant: any): string {
    const started = plant?.phases?.[0]?.begin_time;
    if (![plant?.id, started].every(value => Number.isSafeInteger(Number(value)) && Number(value) > 0)) return '';
    return [String(plant.id), String(plant.season || 0), String(started)].join('/');
}

function isFresh(message: any, now = Date.now()): boolean {
    const at = Number(message?.at);
    return Number.isFinite(at) && at <= now && now - at <= MAX_MESSAGE_AGE_MS;
}

function isCurrentLink(smallId: string, mainId: string, linkId: string): boolean {
    if (!smallId || !mainId || !linkId) return false;
    try {
        const link = require('../models/store').getHarvestLink(smallId);
        return link?.linkId === linkId && String(link?.mainAccountId || '') === String(mainId);
    } catch {
        return false;
    }
}

function isWorkerAlive(worker: any): boolean {
    if (!worker || !worker.process) return false;
    if (worker.stopping || worker.terminalHandled) return false;
    const exitCode = worker.process.exitCode;
    if (exitCode !== undefined && exitCode !== null) return false;
    if (typeof worker.process.connected === 'boolean' && worker.process.connected === false) return false;
    return true;
}

function relayLinkedHarvest(sourceId: string, message: any, workers: Record<string, any>, diag?: (reason: string) => void): boolean {
    const drop = (reason: string): boolean => { if (diag) diag(reason); return false; };
    const ready = message?.type === 'linked_harvest_ready';
    const actor = message?.type === 'linked_harvest_actor';
    if (!ready && !actor) return drop('bad type');
    if (!isFresh(message)) return drop(`stale at=${message?.at} now=${Date.now()}`);
    if (!positiveId(message.smallGid)) return drop('bad smallGid');
    const smallId = String(ready ? sourceId : message.smallId || '');
    const mainId = String(ready ? message.mainId || '' : sourceId);
    if (!isCurrentLink(smallId, mainId, String(message.linkId || ''))) return drop(`link mismatch ${smallId}->${mainId} ${message.linkId}`);
    const source = workers[String(sourceId)];
    const targetId = ready ? mainId : smallId;
    const target = workers[targetId];
    if (!isWorkerAlive(source)) return drop(`source ${sourceId} dead`);
    if (!isWorkerAlive(target)) return drop(`target ${targetId} dead`);
    if (Number(message.at) < Number(source.startedAt || 0)) return drop('message before worker start');
    if (String(message.sourceEpoch || '') !== String(source.sessionEpoch || '')) return drop(`epoch ${message.sourceEpoch} != ${source.sessionEpoch}`);
    const liveGid = source.status?.status?.gid || source.status?.userState?.gid;
    const expectedGid = ready ? message.smallGid : message.mainGid;
    if (!positiveId(liveGid) || String(liveGid) !== String(expectedGid)) return drop(`gid ${liveGid} != ${expectedGid}`);
    const link = require('../models/store').getHarvestLink(smallId);
    if (!link || link.linkId !== message.linkId || String(link.mainAccountId) !== mainId) return drop('link re-read mismatch');
    const accounts = require('../models/store').getAccounts().accounts || [];
    const accountById = (id: string) => accounts.find((row: any) => String(row.id) === id);
    const smallAccount = accountById(smallId);
    const mainAccount = accountById(mainId);
    if (!smallAccount || !mainAccount) return drop('account missing');
    if (ownerOf(smallAccount) !== ownerOf(mainAccount)) return drop('owner mismatch');
    const forwarded = {
        ...message,
        smallId,
        mainId,
        targetEpoch: target.sessionEpoch,
        smallGeneration: String(smallAccount.sessionGeneration || ''),
        mainGeneration: String(mainAccount.sessionGeneration || ''),
    };
    try {
        target.process.send(forwarded);
        return true;
    } catch (error: any) {
        return drop(`send failed: ${String(error?.message || error)}`);
    }
}

function checkDelivery(message: any, accountId: string, now = Date.now()): string | null {
    if (!isFresh(message, now)) return `stale at=${message?.at} now=${now}`;
    if (String(message.targetEpoch || '') !== String(process.env.FARM_SESSION_EPOCH || '')) {
        return `targetEpoch ${message.targetEpoch || ''} != ${process.env.FARM_SESSION_EPOCH || ''}`;
    }
    if (String(message.smallId || '') !== String(accountId)) return `smallId ${message.smallId} != ${accountId}`;
    try {
        const accounts = require('../models/store').getAccounts().accounts || [];
        const link = require('../models/store').getHarvestLink(accountId);
        if (!link || link.linkId !== message.linkId || String(link.mainAccountId || '') !== String(message.mainId || '')) {
            return `link mismatch ${link?.linkId} != ${message.linkId}`;
        }
        for (const [id, generation] of [[message.smallId, message.smallGeneration], [message.mainId, message.mainGeneration]]) {
            const match = accounts.some((row: any) => String(row.id) === String(id)
                && String(row.sessionGeneration || '') === String(generation || ''));
            if (!match) return `generation mismatch ${id}: ${generation || ''}`;
        }
        return null;
    } catch (error: any) {
        return `delivery error: ${String(error?.message || error)}`;
    }
}

function currentDelivery(message: any, accountId: string, now = Date.now()): boolean {
    return checkDelivery(message, accountId, now) === null;
}

function currentReadyDelivery(message: any, accountId: string, now = Date.now()): boolean {
    if (!isFresh(message, now) || String(message.targetEpoch || '') !== String(process.env.FARM_SESSION_EPOCH || '')) return false;
    if (String(message.mainId || '') !== String(accountId)) return false;
    try {
        const accounts = require('../models/store').getAccounts().accounts || [];
        const link = require('../models/store').getHarvestLink(message.smallId);
        if (!link || link.linkId !== message.linkId || String(link.mainAccountId || '') !== String(message.mainId || '')) return false;
        return [[message.smallId, message.smallGeneration], [message.mainId, message.mainGeneration]].every(([id, generation]) =>
            accounts.some((row: any) => String(row.id) === String(id)
                && String(row.sessionGeneration || '') === String(generation || '')));
    } catch {
        return false;
    }
}

function createLinkedHarvest(deps: {
    getLink?: (id: string) => any;
    now?: () => number;
    send?: (message: any) => void;
    diag?: (reason: string, waitingIds: number[]) => void;
} = {}) {
    const getLink = deps.getLink || ((id: string) => require('../models/store').getHarvestLink(id));
    const now = deps.now || (() => Date.now());
    let send = deps.send || ((message: any) => sendToMaster(message));
    const createDiag = deps.diag;
    let actor: any = null;
    const retryAt = new Map<number, number>();
    let lastNoticeKey = '';
    let lastNoticeAt = 0;
    let lastDiagKey = '';
    let lastDiagAt = 0;

    async function select(accountId: string, ownGid: unknown, landIds: number[], getLands: () => Promise<any>, isMature: (plant: any) => boolean, log: (...args: any[]) => void, diag?: (reason: string, waitingIds: number[]) => void) {
        const link = getLink(accountId);
        if (!link?.mainAccountId) {
            retryAt.clear();
            actor = null;
            lastNoticeKey = '';
            lastNoticeAt = 0;
            return { ids: landIds, linked: false };
        }
        const ids = [...new Set((Array.isArray(landIds) ? landIds : []).map(Number).filter(positiveId))];
        const due = ids.filter(id => !(retryAt.get(id)! > now()));
        if (!due.length) return { ids: [], linked: true, linkId: link.linkId, mainAccountId: link.mainAccountId, waitingIds: [] };
        due.forEach(id => retryAt.set(id, now() + RETRY_MS));
        const snapshot = await getLands();
        const current = getLink(accountId);
        if (current?.linkId !== link.linkId || String(current?.mainAccountId || '') !== String(link.mainAccountId)) {
            return { ids: [], linked: true, linkId: link.linkId, mainAccountId: link.mainAccountId, waitingIds: [] };
        }
        if (!actor || actor.linkId !== current.linkId) {
            actor = readActorFile(accountId);
        }
        const lands = new Map<number, any>(
            (snapshot?.lands || []).map((row: any) => [Number(row.id), row] as [number, any]),
        );
        const allowed: number[] = [];
        const waiting: number[] = [];
        const crops: Record<number, string> = {};
        let blockReason = '';
        for (const id of due) {
            const plant = lands.get(id)?.plant;
            if (!plant || !isMature(plant)) continue;
            const stamp = cropStamp(plant);
            if (stamp) crops[id] = stamp;
            const stealers = parseStealerGids(plant.stealers);
            const actorApproved = Boolean(stamp && actor && actor.linkId === current.linkId && actor.ownGid === String(ownGid)
                && positiveId(actor.mainGid) && actor.crops?.[String(id)] === stamp
                && stealers.includes(String(actor.mainGid)));
            const serverApproved = Boolean(stamp && getProtectedGids().some(gid =>
                String(gid) !== String(ownGid) && stealers.includes(String(gid))));
            if (actorApproved || serverApproved) {
                allowed.push(id);
            } else {
                waiting.push(id);
                if (diag && !blockReason) {
                    if (!stamp) blockReason = '作物证据缺失';
                    else if (!actor) blockReason = '无大号回执且服务端 stealers 无关联大号';
                    else if (actor.linkId !== current.linkId) blockReason = '回执 linkId 不符';
                    else if (actor.ownGid !== String(ownGid)) blockReason = '回执 ownGid 不符';
                    else if (!positiveId(actor.mainGid)) blockReason = '回执 mainGid 无效';
                    else if (actor.crops?.[String(id)] !== stamp) {
                        blockReason = `回执季次不符 (回执=${actor.crops?.[String(id)] || '无'} 现=${stamp})`;
                    } else blockReason = `服务端 stealers 无大号 ${actor.mainGid}`;
                }
            }
        }
        const reportDiag = diag || createDiag;
        if (blockReason && reportDiag) {
            const key = `${current.linkId}|${blockReason}`;
            if (key !== lastDiagKey || now() - lastDiagAt >= NOTICE_RESEND_MS) {
                lastDiagKey = key;
                lastDiagAt = now();
                reportDiag(blockReason, waiting);
            }
        }
        if (waiting.length && positiveId(ownGid)) {
            const ready = waiting.filter(id => crops[id]);
            const key = JSON.stringify([current.linkId, ready.map(id => [id, crops[id]])]);
            if (lastNoticeKey !== key || now() - lastNoticeAt >= NOTICE_RESEND_MS) {
                lastNoticeKey = key;
                lastNoticeAt = now();
                send({
                    type: 'linked_harvest_ready',
                    mainId: String(current.mainAccountId),
                    linkId: current.linkId,
                    at: now(),
                    sourceEpoch: String(process.env.FARM_SESSION_EPOCH || ''),
                    smallGid: Number(ownGid),
                    landIds: ready,
                    crops: Object.fromEntries(ready.map(id => [id, crops[id]])),
                });
                log('账号联动', `等待大号确认偷取 ${ready.length} 块成熟土地`, { module: 'friend', event: '联动收菜', result: 'waiting', landIds: ready });
            }
        } else {
            lastNoticeKey = '';
            lastNoticeAt = 0;
        }
        return { ids: allowed, linked: true, linkId: link.linkId, mainAccountId: link.mainAccountId, crops, waitingIds: waiting };
    }

    function acceptActor(accountId: string, ownGid: unknown, message: any, actorDiag?: (reason: string) => void): boolean {
        const reject = (reason: string): boolean => { if (actorDiag) actorDiag(reason); return false; };
        const deliveryError = checkDelivery(message, accountId, now());
        if (deliveryError) return reject(`delivery: ${deliveryError}`);
        if (String(message.smallGid) !== String(ownGid)) return reject(`smallGid ${message.smallGid} != ${ownGid}`);
        if (!positiveId(message.mainGid) || String(message.mainGid) === String(ownGid)) return reject(`bad mainGid ${message.mainGid}`);
        const link = getLink(accountId);
        const crops = message.crops && typeof message.crops === 'object' ? message.crops : {};
        if (link?.linkId !== message.linkId || String(link?.mainAccountId || '') !== String(message.mainId || '')) {
            return reject(`link mismatch ${link?.linkId} != ${message.linkId}`);
        }
        const landIds = Array.isArray(message.landIds) ? message.landIds.map(Number).filter(positiveId) : [];
        if (!landIds.length) return reject('empty landIds');
        const boundCrops: Record<string, string> = {};
        for (const id of landIds) {
            const stamp = String(crops[id] ?? crops[String(id)] ?? '');
            if (!stamp) return reject(`missing crop stamp for land ${id}`);
            boundCrops[String(id)] = stamp;
        }
        const certificate = {
            linkId: link.linkId,
            ownGid: String(ownGid),
            mainGid: String(message.mainGid),
            crops: boundCrops,
            at: now(),
        };
        writeActorFile(accountId, certificate);
        actor = certificate;
        return true;
    }

    return {
        select,
        acceptActor,
        clearConfirmed: (ids: number[]) => ids.forEach(id => retryAt.delete(Number(id))),
        bind: (sender: (message: any) => void) => { send = sender; },
    };
}

function actorFile(accountId: string): string | null {
    const key = require('node:crypto').createHash('sha256').update(String(accountId)).digest('hex');
    const paths = require('../config/runtime-paths');
    if (typeof paths.getDataFile !== 'function') return null;
    return paths.getDataFile(`linked-harvest/${key}.json`);
}

function readActorFile(accountId: string): any {
    const file = actorFile(accountId);
    if (!file) return null;
    return require('../services/json-db').readJsonFile(file, () => null);
}

function writeActorFile(accountId: string, certificate: any): void {
    const file = actorFile(accountId);
    if (!file) return;
    require('../services/json-db').writeJsonFileAtomic(file, certificate);
}

function sendToMaster(message: any): void {
    if (process.send) process.send(message);
    else {
        const { parentPort } = require('node:worker_threads');
        if (parentPort) parentPort.postMessage(message);
    }
}

const linkedHarvest = createLinkedHarvest();
module.exports = {
    RETRY_MS, cropStamp, isFresh, isCurrentLink, isWorkerAlive, relayLinkedHarvest,
    checkDelivery, currentDelivery, currentReadyDelivery, createLinkedHarvest, linkedHarvest,
    rememberProtectedGid, setProtectedGids, getProtectedGids,
};
