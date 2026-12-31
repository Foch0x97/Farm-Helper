export type ShelfStrategy = 'level' | 'exp' | 'profit' | 'preferred';
export type ShelfFallbackStrategy = 'level' | 'exp' | 'profit';
export type ShelfSlotMode = 'all' | 'single_best';

export interface ShelfSlot {
    slotId: number;
    kind: 1 | 2;
    unlocked: boolean;
    dishId: number;
    remaining: number;
    capacity: number;
}

export interface ShelfDish {
    dishId: number;
    kind: 1 | 2;
    name: string;
    requiredLevel: number;
    exp: number;
    buyPrice: number;
    sellPrice: number;
    profit: number;
}

export interface ShelfPlan {
    kind: 1 | 2;
    slotId: number;
    fromDishId: number;
    toDishId: number;
    reason: string;
}

export interface PlanShelfOptions {
    kind: 1 | 2;
    slots: ShelfSlot[];
    candidates: ShelfDish[];
    occupied: Set<number>;
    strategy: ShelfStrategy;
    fallbackStrategy: ShelfFallbackStrategy;
    preferredId: number;
    allowStockLoss: boolean;
    slotMode?: ShelfSlotMode;
}

export function parseDishCoinAmount(text: string | null | undefined, parseCosts: (raw?: string | null) => Array<{ id: number; count: number }>): number {
    const rows = parseCosts(text);
    const coin = rows.find(entry => entry.id === 1034);
    return coin ? Math.max(0, Number(coin.count) || 0) : Math.max(0, Number(rows[0]?.count) || 0);
}

export function compareShelfDish(a: ShelfDish, b: ShelfDish, metric: ShelfFallbackStrategy): number {
    if (metric === 'exp') {
        if (a.exp !== b.exp) return a.exp - b.exp;
        if (a.profit !== b.profit) return a.profit - b.profit;
        if (a.requiredLevel !== b.requiredLevel) return a.requiredLevel - b.requiredLevel;
        return a.dishId - b.dishId;
    }
    if (metric === 'profit') {
        if (a.profit !== b.profit) return a.profit - b.profit;
        if (a.sellPrice !== b.sellPrice) return a.sellPrice - b.sellPrice;
        if (a.exp !== b.exp) return a.exp - b.exp;
        return a.dishId - b.dishId;
    }
    if (a.requiredLevel !== b.requiredLevel) return a.requiredLevel - b.requiredLevel;
    if (a.profit !== b.profit) return a.profit - b.profit;
    if (a.exp !== b.exp) return a.exp - b.exp;
    return a.dishId - b.dishId;
}

/**
 * 为单类（主餐=1 / 配餐=2）规划最多一条上架/换菜指令：
 * - 服务端 ReplaceDish 规则：对已占用槽位，只允许替换售价最低的那个槽位；
 * - slotMode === 'single_best' 时，仅维护 1 号主槽（不向 2/3 号空槽填菜，避免稀释客人点单到低收益菜）；
 * - 空槽优先上架排名最高的未占用候选菜；
 * - 已占用槽仅在目标严格更优（或 preferred 尚未上架）且无库存/允许换菜时替换。
 */
export function planShelfKind(options: PlanShelfOptions, dishById: Map<number, ShelfDish>): ShelfPlan | null {
    const unlockedSlots = options.slots
        .filter(slot => slot.unlocked && slot.slotId > 0)
        .sort((a, b) => a.slotId - b.slotId);
    if (!unlockedSlots.length) return null;

    const slotMode: ShelfSlotMode = options.slotMode === 'single_best' ? 'single_best' : 'all';
    const managedSlots = slotMode === 'single_best'
        ? [unlockedSlots.find(s => s.slotId === 1) || unlockedSlots[0]]
        : unlockedSlots;

    const metric: ShelfFallbackStrategy = options.strategy === 'preferred'
        ? (options.fallbackStrategy || 'profit')
        : options.strategy;

    const availableCandidates = options.candidates
        .filter(dish => dish.kind === options.kind && dish.dishId > 0 && !options.occupied.has(dish.dishId));
    if (!availableCandidates.length) return null;

    const sortedCandidates = [...availableCandidates].sort((a, b) => compareShelfDish(b, a, metric));
    const preferredCandidate = options.strategy === 'preferred' && options.preferredId > 0
        ? availableCandidates.find(dish => dish.dishId === options.preferredId) || null
        : null;
    const bestCandidate = preferredCandidate || sortedCandidates[0];
    if (!bestCandidate) return null;

    const emptySlot = managedSlots.find(slot => slot.dishId <= 0);
    if (emptySlot) {
        return {
            kind: options.kind,
            slotId: emptySlot.slotId,
            fromDishId: 0,
            toDishId: bestCandidate.dishId,
            reason: preferredCandidate ? '空槽上架指定菜品' : '空槽上架最优菜品',
        };
    }

    // 所有受管槽均已占用：服务端只允许替换全类已占用槽中售价最低的那个槽
    const allOccupiedSlots = unlockedSlots.filter(slot => slot.dishId > 0);
    if (!allOccupiedSlots.length) return null;
    const lowestPriceSlot = [...allOccupiedSlots].sort((a, b) => {
        const da = dishById.get(a.dishId);
        const db = dishById.get(b.dishId);
        const pa = da?.sellPrice ?? Number.MAX_SAFE_INTEGER;
        const pb = db?.sellPrice ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.slotId - b.slotId;
    })[0];

    if (!managedSlots.some(slot => slot.slotId === lowestPriceSlot.slotId)) {
        return null;
    }
    if (lowestPriceSlot.remaining > 0 && !options.allowStockLoss) {
        return null;
    }

    const currentDish = dishById.get(lowestPriceSlot.dishId);
    if (preferredCandidate && lowestPriceSlot.dishId !== preferredCandidate.dishId) {
        return {
            kind: options.kind,
            slotId: lowestPriceSlot.slotId,
            fromDishId: lowestPriceSlot.dishId,
            toDishId: preferredCandidate.dishId,
            reason: '替换为指定菜品',
        };
    }

    if (!currentDish || compareShelfDish(bestCandidate, currentDish, metric) > 0) {
        return {
            kind: options.kind,
            slotId: lowestPriceSlot.slotId,
            fromDishId: lowestPriceSlot.dishId,
            toDishId: bestCandidate.dishId,
            reason: metric === 'exp' ? '替换为更高经验菜品' : metric === 'level' ? '替换为更高等级菜品' : '替换为更高收益菜品',
        };
    }
    return null;
}
