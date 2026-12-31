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
    recyclePrice?: number;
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

    // 仅维护 1 号最优槽位模式且历史上已占用了多个槽时：
    // 若已有槽位上架了不弱于候选菜的菜品（或已上架指定菜品），则不再往其余槽位换入次优菜，让旧低价槽自然卖空；
    // 若候选菜严格优于所有已上架菜品（或指定菜品尚未上架），仍允许替换服务端指定的最低售价槽，避免换菜死锁。
    if (slotMode === 'single_best' && !managedSlots.some(slot => slot.slotId === lowestPriceSlot.slotId)) {
        if (preferredCandidate) {
            if (allOccupiedSlots.some(slot => slot.dishId === preferredCandidate.dishId)) return null;
        } else {
            const bestOccupied = [...allOccupiedSlots]
                .map(slot => dishById.get(slot.dishId))
                .filter((dish): dish is ShelfDish => Boolean(dish))
                .sort((a, b) => compareShelfDish(b, a, metric))[0];
            if (bestOccupied && compareShelfDish(bestCandidate, bestOccupied, metric) <= 0) {
                return null;
            }
        }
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

/**
 * 找出「已满足更优菜品替换条件，但因为余量 > 0 且未开自动回收/允许带库存换菜而暂缓替换」的槽位 ID。
 * 自动补货应跳过这些待换菜槽位，让其卖空归零，避免 20% 就补满导致旧低级菜永远换不掉。
 */
export function findPendingReplacementSlotIds(options: PlanShelfOptions, dishById: Map<number, ShelfDish>): Set<number> {
    const pending = new Set<number>();
    if (options.allowStockLoss) return pending;
    const plan = planShelfKind({ ...options, allowStockLoss: true }, dishById);
    if (plan && plan.fromDishId > 0) {
        const slot = options.slots.find(s => s.slotId === plan.slotId);
        if (slot && slot.remaining > 0) {
            pending.add(plan.slotId);
        }
    }
    return pending;
}

/**
 * 计算单类餐槽允许自动补货的槽位集合：
 * - all 模式：全部已解锁且已上架菜品的槽位；
 * - single_best 模式：仅补货当前价值最高的那 1 个已上架槽位，其余历史低级槽不再补货，让其自然卖空。
 */
export function selectRestockSlotIds(
    slots: ShelfSlot[],
    dishById: Map<number, ShelfDish>,
    slotMode: ShelfSlotMode = 'all',
): Set<number> {
    const active = slots.filter(slot => slot.unlocked && slot.slotId > 0 && slot.dishId > 0);
    if (slotMode !== 'single_best' || active.length <= 1) {
        return new Set(active.map(slot => slot.slotId));
    }
    const sorted = [...active].sort((a, b) => compareRestockSlotPriority(a, b, dishById));
    return new Set([sorted[0].slotId]);
}

/** 自动补货优先级：优先给高利润、高售价、高等级菜品补货，避免低级便宜菜抢占资金或触发整轮中断。 */
export function compareRestockSlotPriority(
    a: { slotId: number; dishId: number },
    b: { slotId: number; dishId: number },
    dishById: Map<number, ShelfDish>,
): number {
    const da = dishById.get(a.dishId);
    const db = dishById.get(b.dishId);
    const profitDiff = (db?.profit ?? 0) - (da?.profit ?? 0);
    if (profitDiff !== 0) return profitDiff;
    const sellDiff = (db?.sellPrice ?? 0) - (da?.sellPrice ?? 0);
    if (sellDiff !== 0) return sellDiff;
    const levelDiff = (db?.requiredLevel ?? 0) - (da?.requiredLevel ?? 0);
    if (levelDiff !== 0) return levelDiff;
    const expDiff = (db?.exp ?? 0) - (da?.exp ?? 0);
    if (expDiff !== 0) return expDiff;
    return a.slotId - b.slotId;
}
