/**
 * 宠物旅行 & 川蜀纪行自动化引擎。
 *
 * 严格遵循协议边界与安全约束：
 * - 仅执行已验证协议动作（初始道具、来信、游历结算、川蜀纪行战令、集卡进度奖励、好友赠卡收取、自动出发、看护换岗、按货币买食物、白名单同游邀请）；
 * - 不调用未经抓包证实的 AcceptInvite；
 * - 单轮串行、步间隔 800ms，纳入全局 automation-lock；
 * - 每次写操作后重读最新状态，不拿过期快照做二次写入；
 * - 白名单为空一律当「不邀请任何人」，绝不群发；邀请列表限流降级时立即跳过本轮邀请。
 */
export {};

const {
    normalizeTravelDogPriority,
    normalizeTravelFoodStrategy,
    normalizeTravelFoodPriority,
    normalizeTravelFoodCount,
    normalizeTravelFoodShortage,
    normalizeTravelToyStrategy,
    normalizeTravelToyPriority,
    normalizeTravelToyReserve,
    normalizeTravelGuardProtectMin,
    getTravelCatalog,
    travelFoodCost,
    travelWallet,
} = require('../config/travel-automation');

const TRAVEL_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const TRAVEL_CHECK_PHASE_MS = 3 * 60 * 1000;
const TRAVEL_INITIAL_DELAY_MS = 170_000;
const TRAVEL_AFTER_SAVE_DELAY_MS = 3_000;
const STEP_SPACER_MS = 800;
const MAX_LETTER_CLAIMS_PER_TICK = 5;
const MAX_CARD_CLAIMS_PER_TICK = 5;
const MAX_ALBUM_CLAIMS_PER_TICK = 5;
const MAX_COLLECTION_ACTIVATIONS_PER_TICK = 6;
const COLLECT_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const MAX_INVITES_PER_TICK = 3;
let onlinePeerGids = new Set<string>();
export function setOnlineTravelPeers(gids: unknown): void {
    onlinePeerGids = new Set(travelWhiteList(gids));
}
export function isOnlineTravelPeer(gid: unknown): boolean { return onlinePeerGids.has(String(gid)); }

const CURRENCY_SWITCH: Record<string, string> = {
    1001: 'travel_auto_buy_allow_gold',
    1002: 'travel_auto_buy_allow_coupon',
    1004: 'travel_auto_buy_allow_diamond',
};
const CURRENCY_NAME_SWITCH: Record<string, string> = {
    金币: 'travel_auto_buy_allow_gold',
    点券: 'travel_auto_buy_allow_coupon',
    钻石: 'travel_auto_buy_allow_diamond',
};

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function number(value: unknown): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

/** 同游邀请白名单：只保留 5~20 位合法数字 UID，去重。空列表一律视为「不邀请任何人」。 */
export function travelWhiteList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
        const uid = String(item ?? '').trim();
        if (!/^[1-9]\d{4,19}$/.test(uid) || out.includes(uid)) continue;
        out.push(uid);
    }
    return out;
}

export function isPetTravelAutoEnabled(automation: any = {}): boolean {
    return automation?.travel_auto_enabled === true;
}

export function isTravelDepartEnabled(automation: any = {}): boolean {
    return automation?.travel_auto_depart !== false;
}

export function isJourneyPassAutoEnabled(automation: any = {}): boolean {
    if (typeof automation?.journey_auto_claim_pass === 'boolean') {
        return automation.journey_auto_claim_pass === true;
    }
    return automation?.travel_auto_enabled === true && automation?.travel_auto_claim_pass === true;
}

export function isTravelAutomationEnabled(automation: any = {}): boolean {
    return isPetTravelAutoEnabled(automation) || isJourneyPassAutoEnabled(automation);
}

export function isTraveling(state: any): boolean {
    const remainingSec = number(state?.trip?.remainingSec);
    if (remainingSec > 0) return true;
    const settlePending = state?.settlePending === true || state?.trip?.settlePending === true;
    return (state?.dogs || []).some((dog: any) => {
        if (settlePending && dog?.pendingClaim === true) return false;
        return dog?.busy === true || number(dog?.state) === 2;
    });
}

export function rankTravelDogs(dogs: any[], priority: unknown = []): any[] {
    const order = new Map<string, number>(normalizeTravelDogPriority(priority).map((id: string, index: number) => [id, index]));
    const rank = (dog: any) => order.get(String(dog.id)) ?? order.size;
    return (Array.isArray(dogs) ? dogs : [])
        .filter(dog => dog && dog.unlocked === true)
        .slice()
        .sort((a: any, b: any) =>
            rank(a) - rank(b)
            || number(b.speedBonus) - number(a.speedBonus)
            || number(b.speed) - number(a.speed)
            || number(b.id) - number(a.id));
}

export function canTravel(dog: any): boolean {
    if (!dog || dog.unlocked !== true) return false;
    if (dog.busy === true || dog.pendingClaim === true || number(dog.state) === 2) return false;
    if (dog.resting === true || number(dog.state) === 3 || number(dog.restRemainingSec) > 0) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    if (dog.guarding === true) return false;
    return number(dog.state) === 0;
}

export function canGuard(dog: any, tripDogId: string): boolean {
    if (!dog || dog.unlocked !== true || String(dog.id) === String(tripDogId)) return false;
    if (dog.guarding === true) return false;
    if (dog.busy === true || dog.pendingClaim === true || number(dog.state) === 2) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    return true;
}

function tripSpeedScore(dog: any): number {
    const bonus = number(dog?.speedBonus);
    return bonus > 0 ? bonus : number(dog?.speed) / 100;
}

export function pickTripDog(
    dogs: any[],
    allowGuardSwap = false,
    priority: unknown = [],
    strategy: unknown = 'priority',
    randomFn: () => number = Math.random,
    strictPriority = false,
): { dog: any; needWithdraw: boolean } | null {
    const mode = String(strategy || 'priority').trim();
    if (mode === 'smart' || mode === 'random' || mode === 'fastest') {
        const list = (Array.isArray(dogs) ? dogs : []).filter((dog: any) => dog && dog.unlocked === true);
        const idle = list.filter((dog: any) => canTravel(dog));
        const pool = idle.length > 0
            ? idle.map((dog: any) => ({ dog, needWithdraw: false }))
            : (allowGuardSwap
                ? list.filter((dog: any) => dog.guarding === true && canTravel({ ...dog, guarding: false }))
                    .map((dog: any) => ({ dog, needWithdraw: true }))
                : []);
        if (!pool.length) return null;
        if (mode === 'random') {
            const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(randomFn() * pool.length)));
            return pool[idx];
        }
        const bestSpeed = Math.max(...pool.map(item => tripSpeedScore(item.dog)));
        const top = pool
            .filter(item => tripSpeedScore(item.dog) === bestSpeed)
            .sort((a, b) => number(b.dog.speed) - number(a.dog.speed) || number(b.dog.id) - number(a.dog.id));
        if (mode === 'fastest') return top[0];
        const idx = Math.min(top.length - 1, Math.max(0, Math.floor(randomFn() * top.length)));
        return top[idx];
    }
    const normalizedPriority = normalizeTravelDogPriority(priority);
    const allowedIds = strictPriority && normalizedPriority.length > 0 ? new Set(normalizedPriority) : null;
    for (const dog of rankTravelDogs(dogs, normalizedPriority)) {
        if (allowedIds && !allowedIds.has(String(dog.id))) continue;
        if (canTravel(dog)) return { dog, needWithdraw: false };
        if (allowGuardSwap && dog.guarding === true && canTravel({ ...dog, guarding: false }))
            return { dog, needWithdraw: true };
    }
    return null;
}

export function guardDogIdOf(state: any): string {
    const id = String(state?.guardDogId ?? '');
    if (id && id !== '0') return id;
    const row = rankTravelDogs(state?.dogs).find((dog: any) => dog.guarding === true);
    return row ? String(row.id) : '';
}

export interface TravelSmartProgress {
    visits?: Record<string, number>;
    ownedCardIds?: Set<string> | string[];
    ownedCollectionIds?: Set<string> | string[];
    collectionsKnown?: boolean;
}

function toStringSet(input: Set<string> | string[] | undefined): Set<string> {
    if (!input) return new Set();
    return input instanceof Set ? input : new Set(input.map(x => String(x)));
}

export function extractTravelSmartProgress(memoryState: any, mapState?: any): TravelSmartProgress {
    const visits: Record<string, number> = {};
    for (const city of (memoryState?.cities || [])) {
        const id = String(city?.id || city?.city_id || '');
        if (!id) continue;
        const v = number(city?.visits) || (city?.visited ? 1 : 0);
        if (v > 0) visits[id] = Math.max(visits[id] || 0, v);
    }
    for (const city of (mapState?.cities || [])) {
        const id = String(city?.id || city?.city_id || '');
        if (!id) continue;
        const v = number(city?.visits) || (number(city?.arriveAt) > 0 ? 1 : 0);
        if (v > 0) visits[id] = Math.max(visits[id] || 0, v);
    }
    const ownedCardIds = new Set<string>();
    for (const card of (memoryState?.collection?.cards || [])) {
        if (card?.owned === true || number(card?.count) > 0) {
            const id = String(card?.id || '');
            if (id) ownedCardIds.add(id);
        }
    }
    for (const city of (mapState?.cities || [])) {
        for (const cid of (city?.cards || [])) {
            const id = String(cid || '');
            if (id) ownedCardIds.add(id);
        }
    }
    const collections = Array.isArray(memoryState?.collections) ? memoryState.collections : [];
    const ownedCollectionIds = new Set<string>();
    for (const item of collections) {
        if (item?.owned === true || number(item?.count) > 0) {
            const id = String(item?.id || '');
            if (id) ownedCollectionIds.add(id);
        }
    }
    return {
        visits,
        ownedCardIds,
        ownedCollectionIds,
        collectionsKnown: collections.length > 0,
    };
}

function canBuyTravelFood(food: any, missing: number, state: any, automation: any): boolean {
    if (automation?.travel_auto_buy_food !== true) return false;
    if (!food?.shop?.goodsId) return false;
    const switchKey = CURRENCY_SWITCH[String(food.shop?.currencyId || food.shop?.currency_id || '')]
        || CURRENCY_NAME_SWITCH[String(food.currency || food.shop?.currency || '')];
    if (!switchKey || automation[switchKey] !== true) return false;
    if (missing > number(food.shop?.oneBuyCount || 99)) return false;
    const cost = travelFoodCost(food, missing);
    const balance = cost && travelWallet(state?.wallet)[cost.id];
    if (!cost || balance === undefined || balance - number(automation.travel_auto_reserves?.[cost.id]) < cost.amount) return false;
    if (automation.travel_auto_budget_enabled && cost.amount > number(automation.travel_auto_limits?.[cost.id])) return false;
    return true;
}

function sortFoodsByHighestLevel(list: any[]): any[] {
    return list.slice().sort((a: any, b: any) =>
        number(b.level) - number(a.level)
        || number(b.unlockLevel) - number(a.unlockLevel)
        || number(b.rarity) - number(a.rarity)
        || number(b.id) - number(a.id));
}

function isGoldTravelFood(food: any): boolean {
    const cid = String(food?.shop?.currencyId || food?.shop?.currency_id || food?.currencyId || '');
    const cur = String(food?.currency || food?.shop?.currency || '');
    return cid === '1001' || cur === '金币';
}

export function pickTravelFood(state: any, automation: any = {}, requiredMinutes = 0, progress?: TravelSmartProgress): any | null {
    const strategy = normalizeTravelFoodStrategy(automation?.travel_auto_food_strategy);
    const configuredCount = normalizeTravelFoodCount(automation?.travel_auto_food_count);
    const shortage = normalizeTravelFoodShortage(automation?.travel_auto_food_shortage);
    const priorityIds = normalizeTravelFoodPriority(automation?.travel_auto_food_priority);

    const unlocked = (state?.foods || []).filter((food: any) => food && food.unlocked === true);
    const candidates: any[] = [];
    for (const food of unlocked) {
        const travelMinutes = Math.max(1, number(food.travelMinutes) || number(food.food_traveltime_min) || 240);
        const placeMax = Math.max(1, number(food.placeMax) || number(food.place_max) || 9);
        const companionReq = requiredMinutes > 0 ? Math.ceil(requiredMinutes / travelMinutes) : 0;
        if (companionReq > placeMax) continue;
        const targetCount = Math.min(placeMax, Math.max(configuredCount, companionReq));
        if (!Number.isSafeInteger(targetCount) || targetCount < 1 || targetCount > 99) continue;
        const owned = Math.max(0, number(food.owned));

        if (owned >= targetCount) {
            candidates.push({ ...food, tripFoodCount: targetCount });
        } else if (canBuyTravelFood(food, targetCount - owned, state, automation)) {
            candidates.push({ ...food, tripFoodCount: targetCount });
        } else if (companionReq === 0 && shortage === 'downgrade' && owned >= 1) {
            candidates.push({ ...food, tripFoodCount: Math.min(owned, targetCount) });
        }
    }
    if (!candidates.length) return null;

    if (strategy === 'gold_first') {
        const goldOnly = sortFoodsByHighestLevel(candidates.filter(isGoldTravelFood));
        return goldOnly[0] || null;
    }

    if (strategy === 'priority' && priorityIds.length > 0) {
        const byId = new Map(candidates.map(item => [String(item.id), item]));
        for (const id of priorityIds) {
            const hit = byId.get(id);
            if (hit) return hit;
        }
        return null;
    }

    if (strategy === 'smart') {
        const catalog = getTravelCatalog();
        const visits = progress?.visits || {};
        const ownedCards = toStringSet(progress?.ownedCardIds);
        const cityDemand = new Map<string, number>();
        let totalUnvisited = 0;
        let totalMissingCards = 0;
        for (const city of catalog.cities) {
            if (city.isHidden) continue;
            const visitedCount = number(visits[city.id]);
            const missingCards = city.cardIds.filter((cid: string) => !ownedCards.has(cid)).length;
            if (visitedCount === 0) totalUnvisited++;
            totalMissingCards += missingCards;
            const demand = (visitedCount === 0 ? 100 : 0) + missingCards * 12 + (visitedCount > 0 ? 6 / (1 + visitedCount) : 0);
            cityDemand.set(city.id, demand);
        }
        if (totalUnvisited === 0 && totalMissingCards === 0) {
            return sortFoodsByHighestLevel(candidates)[0] || null;
        }
        const foodCatalogMap = new Map<string, any>(catalog.foods.map((f: any) => [String(f.id), f]));
        return candidates.slice().sort((a: any, b: any) => {
            const scoreOf = (item: any) => {
                const cat = foodCatalogMap.get(String(item.id));
                const weights = cat?.cityWeights || [];
                const weighted = weights.reduce((acc: number, cw: any) => acc + cw.weight * (cityDemand.get(cw.cityId) || 0), 0);
                const stockBonus = number(item.owned) >= number(item.tripFoodCount) ? 5 : 0;
                return weighted + stockBonus;
            };
            return scoreOf(b) - scoreOf(a)
                || number(b.level) - number(a.level)
                || number(a.id) - number(b.id);
        })[0] || null;
    }

    return sortFoodsByHighestLevel(candidates)[0] || null;
}

export function pickTravelToy(state: any, automation: any = {}, chosenFood: any = null, progress?: TravelSmartProgress): any | null {
    const strategy = normalizeTravelToyStrategy(automation?.travel_auto_toy_strategy);
    if (strategy === 'none') return null;
    const reserve = normalizeTravelToyReserve(automation?.travel_auto_toy_reserve);
    const eligible = (state?.toys || []).filter((toy: any) => toy && number(toy.count) > reserve);
    if (!eligible.length) return null;

    const byHighestRarity = () => eligible
        .slice()
        .sort((a: any, b: any) => number(b.rarity) - number(a.rarity) || number(b.id) - number(a.id))[0] || null;

    if (strategy === 'priority') {
        const priorityIds = normalizeTravelToyPriority(automation?.travel_auto_toy_priority);
        if (!priorityIds.length) return byHighestRarity();
        const byId = new Map(eligible.map((toy: any) => [String(toy.id), toy]));
        for (const id of priorityIds) {
            const hit = byId.get(id);
            if (hit) return hit;
        }
        return null;
    }

    if (strategy === 'smart') {
        const catalog = getTravelCatalog();
        const ownedCards = toStringSet(progress?.ownedCardIds);
        const ownedCollections = toStringSet(progress?.ownedCollectionIds);
        const toyCatMap = new Map<string, any>(catalog.toys.map((t: any) => [String(t.id), t]));
        const cityMap = new Map<string, any>(catalog.cities.map((c: any) => [String(c.id), c]));
        const foodCat = chosenFood ? catalog.foods.find((f: any) => String(f.id) === String(chosenFood.id)) : null;
        const targetCityWeights = foodCat?.cityWeights?.length
            ? foodCat.cityWeights
            : catalog.cities.filter((c: any) => !c.isHidden).map((c: any) => ({ cityId: c.id, weight: 10 }));

        let bestNormal: { toy: any; score: number } | null = null;
        for (const toy of eligible) {
            const cat = toyCatMap.get(String(toy.id));
            if (!cat || cat.isCollectionBoost) continue;
            const evWeights = cat.eventWeights || {};
            let score = 0;
            for (const cw of targetCityWeights) {
                const city = cityMap.get(cw.cityId);
                if (!city) continue;
                for (const cardId of city.cardIds) {
                    if (ownedCards.has(cardId)) continue;
                    const cidNum = Number(cardId);
                    if (cidNum >= 1700001 && cidNum <= 1700020) {
                        const evId = String(cidNum - 1000000);
                        const w = number(evWeights[evId]);
                        if (w > 0) score += cw.weight * w;
                    }
                }
            }
            if (score > 0 && (!bestNormal || score > bestNormal.score || (score === bestNormal.score && number(toy.id) < number(bestNormal.toy.id)))) {
                bestNormal = { toy, score };
            }
        }
        if (bestNormal) return bestNormal.toy;

        const hasMissingCollection = progress?.collectionsKnown === true
            ? catalog.collections.some((c: any) => !ownedCollections.has(String(c.id)))
            : catalog.collections.length > 0 && ownedCollections.size < catalog.collections.length;
        if (hasMissingCollection) {
            const special = eligible.find((toy: any) => toyCatMap.get(String(toy.id))?.isCollectionBoost === true);
            if (special) return special;
        }
        return null;
    }

    return byHighestRarity();
}

const skipLogged = new Map<string, string>();

function diagnoseTravelFoodShortage(state: any, automation: any = {}): string {
    const unlocked = (state?.foods || []).filter((food: any) => food && food.unlocked === true);
    if (!unlocked.length) return '尚未解锁任何可用的旅行食物，跳过出发';
    const strategy = normalizeTravelFoodStrategy(automation?.travel_auto_food_strategy);
    const configuredCount = normalizeTravelFoodCount(automation?.travel_auto_food_count);
    const allowBuy = automation?.travel_auto_buy_food === true;
    if (strategy === 'gold_first') {
        return allowBuy
            ? `「金币优先」策略下暂无满足 ${configuredCount} 份的金币食物（可能受金币开关、每日预算或保留余额限制），跳过出发`
            : `「金币优先」策略下金币食物库存不足 ${configuredCount} 份且未开启自动买粮，跳过出发`;
    }
    if (strategy === 'priority' && normalizeTravelFoodPriority(automation?.travel_auto_food_priority).length > 0) {
        return allowBuy
            ? `「优先食物列表」内暂无满足 ${configuredCount} 份或可购买的食物（请检查库存、币种开关及预算/保留余额），跳过出发`
            : `「优先食物列表」内食物库存不足 ${configuredCount} 份且未开启自动买粮，跳过出发`;
    }
    return allowBuy
        ? `行囊食物不足 ${configuredCount} 份，且受自动买粮币种开关、每日预算或保留余额限制无法补购，跳过出发`
        : `行囊食物不足 ${configuredCount} 份且未开启自动买粮，跳过出发`;
}

async function startTrip(automation: any, deps: any, initialState: any, ctx: any): Promise<void> {
    const { summary, tlog, skip, run, pause, refresh, getState } = ctx;
    let state = initialState;
    const allowGuardSwap = automation.travel_auto_guard_swap === true;
    let clearedGuardId = '';
    const effectiveDogs = (s: any): any[] => {
        const dogs = Array.isArray(s?.dogs) ? s.dogs : [];
        return clearedGuardId
            ? dogs.map((row: any) => String(row.id) === clearedGuardId ? { ...row, guarding: false } : row)
            : dogs;
    };
    const guardPresent = (s: any): boolean => {
        const id = guardDogIdOf(s);
        return Boolean(id && id !== clearedGuardId);
    };
    let withdrawnDogId = '';
    const restoreWithdrawnGuard = async (why: string): Promise<void> => {
        if (!withdrawnDogId || !deps.deployTravelDog) return;
        const dogIdToRestore = withdrawnDogId;
        withdrawnDogId = '';
        if (guardPresent(state)) return;
        const row = rankTravelDogs(effectiveDogs(state)).find((item: any) => String(item.id) === String(dogIdToRestore));
        const restored = await run('恢复守护位', 'restore-guard', () => deps.deployTravelDog(dogIdToRestore));
        if (restored) {
            tlog(`${why}，已让「${row?.name || dogIdToRestore}」恢复看护`, 'info', {
                action: 'restore-guard', dogId: dogIdToRestore,
            });
        }
    };

    const describeDog = (row: any): string => {
        const name = row?.name || row?.id;
        const guardTag = row?.guarding === true ? '（在看守）' : '';
        if (row?.busy === true || number(row?.state) === 2) return `${name} 旅行中`;
        if (row?.resting === true || number(row?.state) === 3 || number(row?.restRemainingSec) > 0)
            return `${name} 休息剩余 ${Math.ceil(number(row?.restRemainingSec) / 60)} 分钟${guardTag}`;
        if (row?.fatigued === true || number(row?.state) === 4) return `${name} 疲劳中`;
        if (row?.guarding === true) return `${name} 守护中`;
        return `${name} 状态 ${number(row?.state)}`;
    };

    const strictDogPriority = automation.travel_auto_dog_strict === true;
    const protectMin = normalizeTravelGuardProtectMin(automation.travel_auto_guard_protect_min);
    let pick = pickTripDog(effectiveDogs(state), allowGuardSwap, automation.travel_auto_dog_priority, automation.travel_auto_dog_strategy, undefined, strictDogPriority);
    if (pick?.needWithdraw && protectMin > 0 && automation.pet_maturity_guard === true) {
        const hasReplacementGuard = effectiveDogs(state).some((row: any) => canGuard(row, pick!.dog.id));
        if (!hasReplacementGuard) {
            const nextMatureSec = typeof deps.getNextPetGuardMaturitySec === 'function' ? deps.getNextPetGuardMaturitySec() : null;
            if (typeof nextMatureSec === 'number' && Number.isFinite(nextMatureSec) && nextMatureSec <= protectMin * 60) {
                const fallbackIdle = pickTripDog(effectiveDogs(state), false, automation.travel_auto_dog_priority, automation.travel_auto_dog_strategy, undefined, strictDogPriority);
                if (fallbackIdle) {
                    pick = fallbackIdle;
                } else {
                    const minsLeft = Math.max(0, Math.ceil(nextMatureSec / 60));
                    skip('guard-protect-maturity', `作物预计 ${minsLeft} 分钟内成熟且无替补看护犬，保护看护犬暂不出发`);
                    return;
                }
            }
        }
    }
    if (pick?.needWithdraw) {
        const target = pick.dog;
        const result = await run('收回守护中的宠物犬', 'withdraw-guard', () => deps.withdrawTravelDog());
        if (!result) return;
        tlog(`已收回守护中的「${target.name || target.id}」，准备出发旅行`, 'success', { action: 'withdraw-guard', dogId: target.id });
        await pause(STEP_SPACER_MS);
        try {
            state = await refresh();
        } catch (error: any) {
            summary.errors++;
            tlog(`收回后刷新状态失败: ${error?.message || error}，本轮不出发`, 'error', { action: 'refresh' });
            return;
        }
        const withdrawnId = String(result.dogId || target.id);
        withdrawnDogId = withdrawnId;
        if (guardDogIdOf(state) === withdrawnId) clearedGuardId = withdrawnId;
        pick = pickTripDog(effectiveDogs(state), false, automation.travel_auto_dog_priority, automation.travel_auto_dog_strategy, undefined, strictDogPriority);
    }

    if (!pick) {
        await restoreWithdrawnGuard('本轮无合适出游宠物');
        const ranked = rankTravelDogs(effectiveDogs(state));
        const guarding = ranked.filter((row: any) => row?.guarding === true);
        let reason = ranked.length
            ? `没有可出游的宠物犬（${ranked.map(describeDog).join('、')}）`
            : '没有可出游的宠物犬（都在旅行、守护或未解锁）';
        if (guarding.length && !allowGuardSwap)
            reason += `；${guarding.map((row: any) => row.name || row.id).join('、')} 在守护中，开启「看护换岗」后可召回出游`;
        skip('no-dog', reason);
        return;
    }
    const dog = pick.dog;

    const companion = ctx.companion;
    let trip: any = null;
    if (companion) {
        // 做客同游由邀请方准备行囊，受邀方只需派遣空闲宠物犬，不消耗自身食物与玩具，也不触发补购。
        trip = await run('接受同游邀请出发', 'place-item', () => deps.placeTravelItem({
            dogId: dog.id,
            companionUid: companion.uid,
            inviteCode: companion.inviteCode,
        }));
        if (!trip) {
            await restoreWithdrawnGuard('结伴出发失败');
            return;
        }
        summary.trip++;
        if (trip.autoSettled)
            tlog('出发前发现上一趟游历结算未领，已自动领取并重新出发', 'success', { action: 'auto-settle', dogId: dog.id });
        tlog(`已接受「${companion.nickname || companion.uid}」同游邀请，派「${dog.name || dog.id}」结伴出发（不消耗自身食物与玩具）`, 'success', {
            action: 'place-item', dogId: dog.id, companionUid: companion.uid, guest: true,
        });
    } else {
        const remainingLimits = automation.travel_auto_budget_enabled && deps.spendingUsage
            ? Object.fromEntries(['1001', '1002', '1004'].map(id => [id, Math.max(0, number(automation.travel_auto_limits?.[id]) - Number(deps.spendingUsage('travel', id)))]))
            : automation.travel_auto_limits;
        let food = pickTravelFood(state, { ...automation, travel_auto_limits: remainingLimits }, 0, ctx.progress);
        if (!food) {
            await restoreWithdrawnGuard('没有可用行囊食物');
            skip('no-food', diagnoseTravelFoodShortage(state, { ...automation, travel_auto_limits: remainingLimits }));
            return;
        }
        const foodCount = Number(food.tripFoodCount || 1);
        if (number(food.owned) < foodCount) {
            if (automation.travel_auto_buy_food !== true || !food.shop?.goodsId) {
                await restoreWithdrawnGuard('行囊食物库存不足');
                skip('no-food', '食物库存不足且未允许自动购买，跳过出发');
                return;
            }
            const missing = foodCount - number(food.owned);
            const cost = travelFoodCost(food, missing);
            const bought = await run(`购买「${food.name || food.id}」`, 'buy-food', async () => {
                if (!cost) throw new Error('旅行食物价格或币种尚未确认');
                const plan = { scope: 'travel', target: `food:${food.id}`, costs: { [cost.id]: cost.amount },
                    balances: travelWallet(state.wallet), limits: automation.travel_auto_budget_enabled ? automation.travel_auto_limits : undefined,
                    reserves: automation.travel_auto_reserves };
                if (deps.spend) return deps.spend(plan, () => deps.buyTravelFood(food.shop.goodsId, missing));
                if (automation.travel_auto_budget_enabled) throw new Error('旅行消费记录未就绪');
                return deps.buyTravelFood(food.shop.goodsId, missing);
            });
            if (!bought) {
                await restoreWithdrawnGuard('购买行囊食物失败');
                return;
            }
            summary.bought++;
            tlog(`已购买「${food.name || food.id}」×${missing}（${food.currency || food.shop?.currency || ''} ${cost?.amount || 0}）`, 'success', {
                action: 'buy-food', goodsId: food.shop.goodsId,
            });
            await pause(STEP_SPACER_MS);
            try {
                state = await refresh();
            } catch (error: any) {
                summary.errors++;
                tlog(`购买食物后刷新状态失败: ${error?.message || error}，本轮不出发`, 'error', { action: 'refresh' });
                await restoreWithdrawnGuard('购买食物后刷新失败');
                return;
            }
            const fresh = (state?.foods || []).find((row: any) => String(row.id) === String(food.id));
            if (!fresh || number(fresh.owned) < foodCount) {
                summary.errors++;
                tlog(`购买后「${food.name || food.id}」库存未达到 ${foodCount} 份，本轮不出发`, 'error', { action: 'buy-food' });
                await restoreWithdrawnGuard('购买后食物库存未增加');
                return;
            }
            food = fresh;
            if (!rankTravelDogs(effectiveDogs(state)).some((row: any) => String(row.id) === String(dog.id) && canTravel(row))) {
                await restoreWithdrawnGuard('宠物犬状态变化');
                skip('dog-state-changed', '购买后宠物犬状态变化，留到下一轮重选');
                return;
            }
        }

        const toy = pickTravelToy(state, automation, food, ctx.progress);
        trip = await run('自动出发', 'place-item', () => deps.placeTravelItem({
            foodId: food.id,
            toyId: toy ? toy.id : '',
            dogId: dog.id,
            foodCount,
            toyCount: 1,
        }));
        if (!trip) {
            await restoreWithdrawnGuard('自动出发失败');
            return;
        }
        summary.trip++;
        if (trip.autoSettled)
            tlog('出发前发现上一趟游历结算未领，已自动领取并重新出发', 'success', { action: 'auto-settle', dogId: dog.id });
        tlog(`已出发：「${dog.name || dog.id}」携带「${food.name || food.id}」×${foodCount}${toy ? ` + 「${toy.name || toy.id}」×1` : '（不带玩具）'}`, 'success', {
            action: 'place-item', dogId: dog.id, foodId: food.id, toyId: toy ? toy.id : '',
        });
    }

    if (!allowGuardSwap) return;
    await pause(STEP_SPACER_MS);
    try {
        state = await refresh();
    } catch (error: any) {
        summary.errors++;
        tlog(`出发后刷新状态失败: ${error?.message || error}，本轮不换岗`, 'error', { action: 'refresh' });
        return;
    }
    const after = getState() || state;
    if (guardPresent(after)) {
        skip('guard-exists', '出发后已有宠物犬在看护，无需补位');
        return;
    }
    const guard = rankTravelDogs(effectiveDogs(after)).find((row: any) => canGuard(row, dog.id));
    if (!guard) {
        skip('no-guard', '出发后没有可接替看护的宠物犬');
        return;
    }
    const deployed = await run('启用宠物犬看护', 'deploy-guard', () => deps.deployTravelDog(guard.id));
    if (!deployed) return;
    summary.guard++;
    tlog(`已让「${guard.name || guard.id}」接替看护农场`, 'success', { action: 'deploy-guard', dogId: guard.id });
}

export async function runTravelAutomation(automation: any, deps: any): Promise<any> {
    const {
        getTravelTrip,
        getTravelMemory,
        getTravelActivity,
        getTravelPass,
        claimTravelInitialItem,
        claimTravelLetter,
        claimTravelSettle,
        claimTravelPass,
        claimTravelAlbumReward,
        placeTravelItem,
        getTravelCardInbox,
        claimTravelCardGift,
        getCollectionActivationCandidates,
        activateCollection,
        collectCheckState,
        featureLockState,
        getTravelInvites,
        sendTravelInvite,
        getServerTimeSec,
        log = () => {},
        initialClaimState,
        skipLogStore = skipLogged,
        sleep: pause = sleep,
    } = deps;

    const readTripState = getTravelTrip || getTravelActivity;
    const todayKey = () => new Date((number(getServerTimeSec?.()) + 8 * 3600) * 1000).toISOString().slice(0, 10);
    const tlog = (message: string, result: string, meta: any = {}) => {
        log('活动', message, { module: 'activity', event: '宠物旅行自动', result, ...meta });
    };
    const skip = (key: string, message: string, meta: any = {}) => {
        const day = todayKey();
        if (skipLogStore.get(key) === day) return;
        skipLogStore.set(key, day);
        tlog(message, 'skip', { action: key, ...meta });
    };
    const summary: any = {
        initial: 0,
        letters: 0,
        settle: 0,
        pass: 0,
        albums: 0,
        collections: 0,
        cards: 0,
        invited: 0,
        bought: 0,
        trip: 0,
        guard: 0,
        errors: 0,
    };
    const run = async (title: string, action: string, fn: () => Promise<any>) => {
        try {
            return await fn();
        } catch (error: any) {
            summary.errors++;
            tlog(`${title}失败: ${error?.message || error}`, 'error', { action });
            return null;
        }
    };

    const petTravelEnabled = isPetTravelAutoEnabled(automation);
    const journeyPassEnabled = isJourneyPassAutoEnabled(automation);

    if (!petTravelEnabled && !journeyPassEnabled) {
        skip('disabled', '宠物旅行与川蜀纪行自动化开关均未开启，跳过本轮');
        return { ...summary, skipped: true, reason: 'disabled' };
    }

    let state: any = null;
    const refresh = async () => {
        state = await readTripState();
        return state;
    };

    if (petTravelEnabled) {
        if (featureLockState && Number(featureLockState.lockedUntil || 0) > Date.now()) {
            if (!journeyPassEnabled) {
                return { skipped: true, reason: 'feature-locked', ...summary };
            }
        } else {
            try {
                state = await readTripState();
                if (featureLockState) featureLockState.lockedUntil = 0;
            } catch (error: any) {
                const text = String(error?.message || error || '');
                const notOpen = Number(error?.code) === 1000026
                    || /\bcode=1000026\b|功能未开启|尚未解锁/.test(text);
                if (notOpen) {
                    if (featureLockState) featureLockState.lockedUntil = Date.now() + 60 * 60_000;
                    skip('feature-locked', '当前账号宠物旅行功能尚未解锁，暂缓 60 分钟后再检查');
                    if (!journeyPassEnabled) {
                        return { skipped: true, reason: 'feature-locked', ...summary };
                    }
                } else {
                    tlog(`旅行状态读取失败: ${error?.message || error}`, 'error', { action: 'read-state' });
                    if (!journeyPassEnabled) {
                        return { skipped: true, reason: 'read-failed', ...summary, errors: 1 };
                    }
                    summary.errors++;
                }
            }
        }
    }

    // 0) 自动领初始道具（见面礼）
    if (petTravelEnabled && state && automation.travel_auto_claim_initial === true && claimTravelInitialItem) {
        const starterPending = state?.trip?.starterPending === true || state?.starterPending === true;
        const starterKnown = state?.trip?.starterKnown === true || state?.starterKnown === true;
        if (starterKnown && !starterPending) {
            skip('initial-claimed', '服务端已标记初始行囊领取完毕，跳过');
        } else if (!starterKnown && initialClaimState?.done === true) {
            skip('initial-done', '出行初始道具本进程已领取，跳过');
        } else {
            const result = await run('领取初始道具', 'claim-initial', () => claimTravelInitialItem());
            if (result) {
                if (initialClaimState) initialClaimState.done = true;
                if (result.alreadyClaimed === true) {
                    skip('initial-already-claimed', '出行初始道具服务端已领取，跳过');
                } else {
                    summary.initial++;
                    tlog('已领取出行初始道具（见面礼）', 'success', { action: 'claim-initial' });
                    await pause(STEP_SPACER_MS);
                    try { await refresh(); }
                    catch (error: any) {
                        summary.errors++;
                        tlog(`领取初始道具后刷新状态失败: ${error?.message || error}`, 'error', { action: 'refresh' });
                    }
                }
            }
        }
    }

    // 1) 自动领宠物来信
    if (petTravelEnabled && state && automation.travel_auto_claim_letter === true && claimTravelLetter) {
        for (let i = 0; i < MAX_LETTER_CLAIMS_PER_TICK; i++) {
            const pending = (state?.letters || []).filter((letter: any) => number(letter?.state) === 1);
            if (!pending.length) {
                if (i === 0) skip('no-letter', '当前没有待领取的宠物来信');
                break;
            }
            const result = await run('领取信件奖励', 'claim-letter', () => claimTravelLetter());
            if (!result) break;
            const list = Array.isArray(result.rewardItems) && result.rewardItems.length ? result.rewardItems : (result.rewards || []);
            const rewards = list.map((item: any) => `${item.name || item.id} ×${item.count}`).join('、');
            summary.letters++;
            tlog(`已领取宠物来信${rewards ? `，获得 ${rewards}` : ''}`, 'success', { action: 'claim-letter' });
            await pause(STEP_SPACER_MS);
            try { await refresh(); }
            catch (error: any) {
                summary.errors++;
                tlog(`领信后刷新状态失败: ${error?.message || error}，剩余领取留到下一轮`, 'error', { action: 'refresh' });
                return { skipped: true, reason: 'refresh-failed', ...summary };
            }
        }
    }

    // 2) 自动领游历结算
    let settleClearedThisTick = false;
    if (petTravelEnabled && state && automation.travel_auto_claim_settle === true && claimTravelSettle) {
        if (state?.settlePending === true || state?.trip?.settlePending === true) {
            const result = await run('领取游历结算', 'claim-settle', () => claimTravelSettle());
            if (result) {
                if (result.alreadyClaimed === true) {
                    tlog('游历结算服务端已领取，刷新状态后继续', 'skip', { action: 'settle-already-claimed' });
                } else {
                    summary.settle++;
                    tlog('已领取游历结算奖励', 'success', { action: 'claim-settle' });
                }
                settleClearedThisTick = true;
                await pause(STEP_SPACER_MS);
                try { await refresh(); }
                catch (error: any) {
                    summary.errors++;
                    tlog(`结算后刷新状态失败: ${error?.message || error}，本轮不再出发`, 'error', { action: 'refresh' });
                    return { skipped: true, reason: 'refresh-failed', ...summary };
                }
            }
        } else {
            skip('no-settle', '当前没有待领取的游历结算');
        }
    }

    // 3) 自动领川蜀纪行战令（限时活动独立开关，不依赖宠物旅行总开关）
    if (journeyPassEnabled && getTravelPass && claimTravelPass) {
        const pass = await run('读取川蜀纪行战令', 'read-pass', () => getTravelPass());
        if (pass?.claimable?.length) {
            const result = await run('领取川蜀纪行战令', 'claim-pass', () => claimTravelPass());
            if (result) {
                summary.pass++;
                const rewards = (result.rewards || []).map((item: any) => `${item.name || item.id} ×${item.count}`).join('、');
                const count = (result.claimed || []).length || (result.rewards || []).length;
                tlog(`已领取川蜀纪行奖励（${count} 档）${rewards ? `：${rewards}` : ''}`, 'success', { action: 'claim-pass' });
                await pause(STEP_SPACER_MS);
            }
        } else if (pass) {
            skip('no-pass', '川蜀纪行当前没有可领取的战令档位');
        }
    }

    // 4) 自动领明信片集卡里程碑奖励 + 文创藏品自动激活（共用 30 分钟低频节流，避免频繁打 GetCardBook / GetCollections）
    const wantAlbum = petTravelEnabled && automation.travel_auto_claim_album === true && claimTravelAlbumReward;
    const wantActivateCollection = petTravelEnabled && automation.travel_auto_activate_collection === true && getCollectionActivationCandidates && activateCollection;
    if (wantAlbum || wantActivateCollection) {
        const nowMs = Date.now();
        const lastCheck = number(collectCheckState?.lastAt);
        if (collectCheckState && lastCheck > 0 && nowMs - lastCheck < COLLECT_CHECK_INTERVAL_MS) {
            skip('collect-throttled', '明信片集卡与文创藏品距上次检查不足 30 分钟，跳过本轮');
        } else {
            if (collectCheckState) collectCheckState.lastAt = nowMs;
            if (wantAlbum) {
                const memoryReader = getTravelMemory || getTravelActivity;
                for (let i = 0; i < MAX_ALBUM_CLAIMS_PER_TICK; i++) {
                    const mem = memoryReader ? await run('读取明信片进度', 'read-album', () => memoryReader()) : state;
                    const collection = mem?.collection;
                    if (!collection || collection.albumKnown !== true) {
                        if (i === 0) skip('album-unknown', '明信片图册已领状态未确认，跳过集卡奖励自动领取');
                        break;
                    }
                    const ready = (collection.rewards || []).find((row: any) => row.state === 'claimable' && !row.claimed && number(row.target || row.id) > 0);
                    if (!ready) {
                        if (i === 0) skip('no-album-reward', '当前没有可领取的明信片集卡进度奖励');
                        break;
                    }
                    const targetValue = number(ready.target || ready.id);
                    const result = await run(`领取 ${ready.target} 张集卡奖励`, 'claim-album', () => claimTravelAlbumReward(targetValue));
                    if (!result) break;
                    if (result.alreadyClaimed !== true) summary.albums++;
                    const rewards = (result.rewards || []).map((item: any) => `${item.name || item.id} ×${item.count}`).join('、');
                    tlog(`已领取明信片 ${ready.target} 张进度奖励${rewards ? `：${rewards}` : ''}${result.alreadyClaimed ? '（服务端已领）' : ''}`, 'success', {
                        action: 'claim-album', rewardId: targetValue,
                    });
                    await pause(STEP_SPACER_MS);
                }
            }
            if (wantActivateCollection) {
                const candidates = await run('读取文创藏品激活候选', 'read-collection-candidates', () => getCollectionActivationCandidates());
                const list = (Array.isArray(candidates) ? candidates : []).slice(0, MAX_COLLECTION_ACTIVATIONS_PER_TICK);
                if (!list.length) {
                    skip('no-collection-activate', '文创藏品暂无收集到且未激活的项目');
                } else {
                    for (const item of list) {
                        const result = await run(`激活文创藏品「${item.name || item.id}」`, 'activate-collection', () => activateCollection({
                            collectionId: item.id,
                            expectedStarLevel: 0,
                            expectedCosts: item.expectedCosts,
                        }));
                        if (!result) break;
                        summary.collections++;
                        tlog(`已激活文创藏品「${item.name || item.id}」`, 'success', {
                            action: 'activate-collection', collectionId: String(item.id),
                        });
                        await pause(STEP_SPACER_MS);
                    }
                }
            }
        }
    }

    // 5) 自动收取好友赠卡（仅 kind=1 赠卡；kind=2 求卡保留手动决定）
    if (petTravelEnabled && automation.travel_auto_claim_card === true && getTravelCardInbox && claimTravelCardGift) {
        for (let i = 0; i < MAX_CARD_CLAIMS_PER_TICK; i++) {
            const read = await run('读取明信片收件箱', 'read-card-inbox', () => getTravelCardInbox());
            const inbox = Array.isArray(read) ? read : (read?.messages || []);
            const gifts = inbox.filter((row: any) => number(row?.kind) === 1 && String(row?.message || ''));
            if (!gifts.length) {
                if (i === 0) skip('no-card-gift', '明信片收件箱没有待收取的赠卡');
                break;
            }
            const target = gifts[0];
            const result = await run('收取好友赠卡', 'claim-card-gift', () => claimTravelCardGift(target.message));
            if (!result) break;
            summary.cards++;
            tlog(`已收取「${target.nickname || target.uid}」赠送的明信片${result.name ? `「${result.name}」` : ''}${result.fragments ? '（重复卡已折成碎片）' : ''}`, 'success', {
                action: 'claim-card-gift', uid: String(target.uid || ''), cardId: String(result.cardId || target.cardId || ''),
            });
            await pause(STEP_SPACER_MS);
        }
    }

    // 6) 自动出发旅行
    if (petTravelEnabled && state) {
        if (!isTravelDepartEnabled(automation)) {
            skip('depart-disabled', '已关闭自动派遣宠物出发，本轮仅执行领奖与巡查');
        } else if (!settleClearedThisTick && (state?.settlePending === true || state?.trip?.settlePending === true)) {
            skip('settle-pending', '游历结算待领取，请开启自动领取结算或先手动结算后再出发');
        } else if (isTraveling(state)) {
            const left = number(state?.trip?.remainingSec);
            skip('traveling', `已有宠物犬在旅行中${left > 0 ? `（剩余 ${Math.ceil(left / 60)} 分钟）` : ''}，跳过出发`);
        } else if (placeTravelItem) {
            let companion: any = null;
            if (automation.travel_auto_join === true && getTravelInvites) {
                const invitations = await run('读取同游邀请', 'read-join-invites', () => getTravelInvites());
                if (invitations && !invitations.degraded) {
                    const allowed = new Set(travelWhiteList(automation.travel_auto_invite_uids));
                    companion = (invitations.received || []).filter((row: any) => allowed.has(String(row.uid))
                        && Number(row.state) === 1 && row.inviteCode && (number(row.durationMin) > 0 || number(row.durationSec) > 0))
                        .sort((a: any, b: any) => Number(isOnlineTravelPeer(b.uid)) - Number(isOnlineTravelPeer(a.uid)))[0] || null;
                }
            }
            let progress: TravelSmartProgress | undefined;
            const needSmartProgress = normalizeTravelFoodStrategy(automation.travel_auto_food_strategy) === 'smart'
                || normalizeTravelToyStrategy(automation.travel_auto_toy_strategy) === 'smart';
            if (needSmartProgress) {
                const memReader = getTravelMemory || getTravelActivity;
                const memState = memReader ? await run('读取旅行图鉴进度', 'read-smart-progress', () => memReader()) : state;
                const mapState = deps.getTravelMap ? await run('读取游历地图进度', 'read-map-progress', () => deps.getTravelMap()) : undefined;
                progress = extractTravelSmartProgress(memState || state, mapState);
            }
            await startTrip(automation, deps, state, {
                companion,
                progress,
                summary,
                tlog,
                skip,
                run,
                pause,
                refresh: async () => {
                    state = await refresh();
                    return state;
                },
                getState: () => state,
            });
        }
    }

    // 7) 白名单自动邀请同游（仅出发 60 分钟窗口内，名单降级直接跳过防重复发）
    if (petTravelEnabled && state && automation.travel_auto_invite === true && sendTravelInvite && getTravelInvites) {
        const allow = travelWhiteList(automation.travel_auto_invite_uids);
        if (!allow.length) {
            skip('invite-no-list', '已开启自动邀请同游，但白名单为空（不会邀请任何人）');
        } else if (!isTraveling(state)) {
            skip('invite-not-traveling', '当前没有宠物犬在旅行，暂无同游邀请窗口');
        } else if (state?.invites?.inviteOpen !== true) {
            skip('invite-closed', '同游邀请窗口未开启（出发已超过 60 分钟或已归来）');
        } else {
            const fresh = await run('读取同游名单', 'read-invites', () => getTravelInvites());
            if (!fresh) {
                skip('invite-read-failed', '同游名单读取失败，本轮不邀请');
            } else if (fresh?.degraded === true) {
                skip('invite-degraded', '同游名单读取受限，本轮不邀请以免重复发送');
            } else {
                const sent = fresh?.sent || [];
                const targets = allow
                    .map(uid => sent.find((row: any) => String(row?.uid || '') === uid))
                    .filter((row: any) => row && number(row.state) === 1 && row.pending !== true && String(row.uid || ''))
                    .sort((a: any, b: any) => Number(isOnlineTravelPeer(b.uid)) - Number(isOnlineTravelPeer(a.uid)));
                if (!targets.length) {
                    skip('invite-no-candidate', '白名单好友当前均不可邀请（已同行 / 旅行中 / 疲劳中 / 已邀请待响应）');
                } else {
                    for (const row of targets.slice(0, MAX_INVITES_PER_TICK)) {
                        let rejected = false;
                        const result = await run(`邀请「${row.nickname || row.uid}」同游`, 'send-invite', async () => {
                            try {
                                return await sendTravelInvite(row.uid);
                            } catch (error: any) {
                                rejected = error?.code === 'TRAVEL_REJECTED';
                                throw error;
                            }
                        });
                        if (!result) {
                            if (!rejected) break;
                            await pause(STEP_SPACER_MS);
                            const verified = await run('复核同游窗口', 'verify-invite-window', () => readTripState());
                            if (!isTraveling(verified) || verified.invites?.inviteOpen !== true) break;
                            continue;
                        }
                        summary.invited++;
                        tlog(`已邀请「${row.nickname || row.uid}」同游${result.note ? `（${result.note}）` : ''}`, 'success', {
                            action: 'send-invite', uid: String(row.uid || ''),
                        });
                        await pause(STEP_SPACER_MS);
                    }
                }
            }
        }
    }

    tlog(
        `宠物旅行自动化本轮完成：初始 ${summary.initial}、领信 ${summary.letters}、结算 ${summary.settle}、战令 ${summary.pass}、集卡 ${summary.albums}、藏品激活 ${summary.collections}、收赠卡 ${summary.cards}、邀请 ${summary.invited}、买粮 ${summary.bought}、出发 ${summary.trip}、换岗 ${summary.guard}、异常 ${summary.errors}`,
        summary.errors ? 'error' : 'ok',
        summary,
    );
    return { skipped: false, ...summary };
}

let travelAutomationRunner: ((config: any) => Promise<any>) | null = null;
const initialClaimState = { done: false };
const collectCheckState = { lastAt: 0 };
const featureLockState = { lockedUntil: 0 };

async function runTravelTick(scheduler: any, isReady: () => boolean): Promise<void> {
    const { log, getServerTimeSec } = require('../utils/utils');
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    const automation = getAutomation() || {};
    if (!isTravelAutomationEnabled(automation)) {
        stopTravelTimer(scheduler);
        return;
    }
    if (!travelAutomationRunner) {
        const service = require('./activity-center');
        travelAutomationRunner = (config: any) => runTravelAutomation(config, {
            getTravelTrip: () => service.getTravelTrip(),
            getTravelMemory: () => service.getTravelMemory(),
            getTravelMap: () => service.getTravelMap(),
            getTravelActivity: () => service.getTravelActivity(),
            getNextPetGuardMaturitySec: () => require('./farm/scheduler').getNextPetGuardMaturitySec(),
            getTravelPass: () => service.getTravelPass(),
            claimTravelInitialItem: () => service.claimTravelInitialItem(),
            initialClaimState,
            claimTravelLetter: () => service.claimTravelLetter(),
            claimTravelSettle: () => service.claimTravelSettle(),
            claimTravelPass: () => service.claimTravelPass(),
            claimTravelAlbumReward: (rewardId: unknown) => service.claimTravelAlbumReward(undefined, rewardId),
            buyTravelFood: (goodsId: unknown, count: unknown) => service.buyTravelFood(undefined, goodsId, count),
            spend: (plan: any, run: () => Promise<any>) => require('./automatic-spending').currentAutomaticSpending().spend(plan, run),
            spendingUsage: (scope: string, currency: string) => require('./automatic-spending').currentAutomaticSpending().usage(scope, currency),
            placeTravelItem: (input: any) => service.placeTravelItem(undefined, input),
            withdrawTravelDog: () => service.withdrawTravelDog(),
            deployTravelDog: (dogId: unknown) => service.deployTravelDog(undefined, dogId),
            getTravelCardInbox: () => service.getTravelCardInbox(),
            claimTravelCardGift: (message: unknown) => service.claimTravelCardGift(undefined, message),
            getCollectionActivationCandidates: () => {
                const collections = require('./collections');
                return collections.getActivationCandidates();
            },
            activateCollection: (input: any) => {
                const collections = require('./collections');
                return collections.operateCollections('upgrade', input);
            },
            collectCheckState,
            featureLockState,
            getTravelInvites: () => service.getTravelInvites(),
            sendTravelInvite: (uid: unknown) => service.sendTravelInvite(undefined, uid),
            getServerTimeSec,
            log,
        });
    }
    await runExclusiveAutomationTask('travel', async () => {
        if (!isReady()) return;
        try {
            await travelAutomationRunner!(getAutomation() || {});
        } catch (error: any) {
            log('活动', `宠物旅行自动化本轮异常: ${error?.message || error}`, {
                module: 'activity', event: '宠物旅行自动', result: 'error',
            });
        }
    });
}

export function stopTravelTimer(scheduler: any): void {
    if (!scheduler) return;
    scheduler.clear('travel_initial');
    scheduler.clear('travel_interval');
}

export function travelAutoConfigChanged(prevAuto: any = {}, nextAuto: any = {}): boolean {
    const keys = new Set<string>([
        ...Object.keys(prevAuto || {}).filter(k => k.startsWith('travel_auto_') || k.startsWith('journey_auto_')),
        ...Object.keys(nextAuto || {}).filter(k => k.startsWith('travel_auto_') || k.startsWith('journey_auto_')),
    ]);
    for (const key of keys) {
        if (JSON.stringify(prevAuto?.[key]) !== JSON.stringify(nextAuto?.[key])) return true;
    }
    return false;
}

export function startTravelTimer(scheduler: any, isReady: () => boolean, forceReset = false): void {
    if (!scheduler) return;
    const { getAutomation } = require('../models/store');
    if (!isReady() || !isTravelAutomationEnabled(getAutomation())) {
        stopTravelTimer(scheduler);
        return;
    }
    if (!forceReset && typeof scheduler.has === 'function' && scheduler.has('travel_interval')) return;
    if (forceReset) {
        skipLogged.clear();
        featureLockState.lockedUntil = 0;
    }
    stopTravelTimer(scheduler);
    const delayMs = forceReset ? TRAVEL_AFTER_SAVE_DELAY_MS : TRAVEL_INITIAL_DELAY_MS;
    scheduler.setTimeoutTask('travel_initial', delayMs, () => {
        runTravelTick(scheduler, isReady).catch(() => null);
    });
    scheduler.setIntervalTask('travel_interval', TRAVEL_CHECK_INTERVAL_MS, () => {
        runTravelTick(scheduler, isReady).catch(() => null);
    }, { phaseMs: TRAVEL_CHECK_PHASE_MS });
}

module.exports = {
    setOnlineTravelPeers,
    isOnlineTravelPeer,
    runTravelAutomation,
    travelAutoConfigChanged,
    startTravelTimer,
    stopTravelTimer,
    isTravelAutomationEnabled,
    isPetTravelAutoEnabled,
    isTravelDepartEnabled,
    isJourneyPassAutoEnabled,
    extractTravelSmartProgress,
    rankTravelDogs,
    canTravel,
    canGuard,
    pickTripDog,
    guardDogIdOf,
    travelWhiteList,
    pickTravelFood,
    pickTravelToy,
    isTraveling,
    TRAVEL_CHECK_INTERVAL_MS,
    TRAVEL_CHECK_PHASE_MS,
    TRAVEL_INITIAL_DELAY_MS,
    CURRENCY_SWITCH,
};
