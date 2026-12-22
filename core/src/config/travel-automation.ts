export const TRAVEL_DOG_STRATEGIES = ['priority', 'smart', 'random', 'fastest'] as const;
export type TravelDogStrategy = typeof TRAVEL_DOG_STRATEGIES[number];

export function normalizeTravelDogStrategy(input: unknown): TravelDogStrategy {
    const value = String(input ?? '').trim();
    return (TRAVEL_DOG_STRATEGIES as readonly string[]).includes(value) ? value as TravelDogStrategy : 'priority';
}

/** 宠物优先级按账号保存，未指定的宠物继续使用速度排序。 */
export function normalizeTravelDogPriority(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    return [...new Set(input.map(value => String(value ?? '').trim())
        .filter(value => /^[1-9]\d{0,15}$/.test(value)))].slice(0, 100);
}

export function normalizeTravelAmounts(input: unknown): Record<string, number> {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
    return Object.fromEntries(['1001', '1002', '1004'].map(id => {
        const value = Number(source[id]);
        return [id, Number.isSafeInteger(value) && value >= 0 ? value : 0];
    }));
}

export function travelFoodCost(food: any, count: number) {
    const id = String(food?.shop?.currencyId || food?.shop?.currency_id || '');
    const price = Number(food?.shop?.price ?? food?.price);
    if (!['1001', '1002', '1004'].includes(id) || !Number.isSafeInteger(count) || count < 1
        || !Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(price * count)) return null;
    return { id, amount: price * count };
}

export function travelWallet(wallet: any): Record<string, number> {
    const keys: Record<string, string> = { 1001: 'gold', 1002: 'coupon', 1004: 'diamond' };
    return Object.fromEntries(Object.entries(keys).flatMap(([id, key]) => {
        const value = Number(wallet?.[id] ?? wallet?.[key]);
        return Number.isSafeInteger(value) && value >= 0 ? [[id, value]] : [];
    }));
}
