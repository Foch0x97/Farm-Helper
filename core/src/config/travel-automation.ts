import fs from 'node:fs';

export const TRAVEL_DOG_STRATEGIES = ['priority', 'smart', 'random', 'fastest'] as const;
export type TravelDogStrategy = typeof TRAVEL_DOG_STRATEGIES[number];

export const TRAVEL_FOOD_STRATEGIES = ['smart', 'priority', 'gold_first', 'highest_level'] as const;
export type TravelFoodStrategy = typeof TRAVEL_FOOD_STRATEGIES[number];

export const TRAVEL_FOOD_SHORTAGES = ['strict', 'downgrade'] as const;
export type TravelFoodShortage = typeof TRAVEL_FOOD_SHORTAGES[number];

export const TRAVEL_TOY_STRATEGIES = ['none', 'smart', 'priority', 'highest_rarity'] as const;
export type TravelToyStrategy = typeof TRAVEL_TOY_STRATEGIES[number];

export const TRAVEL_FOOD_COUNT_MIN = 1;
export const TRAVEL_FOOD_COUNT_MAX = 9;
export const TRAVEL_TOY_RESERVE_MAX = 99;
export const TRAVEL_GUARD_PROTECT_MAX_MIN = 180;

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

export function normalizeTravelFoodStrategy(input: unknown): TravelFoodStrategy {
    const value = String(input ?? '').trim();
    return (TRAVEL_FOOD_STRATEGIES as readonly string[]).includes(value) ? value as TravelFoodStrategy : 'highest_level';
}

export function normalizeTravelFoodPriority(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    return [...new Set(input.map(value => String(value ?? '').trim())
        .filter(value => /^[1-9]\d{0,15}$/.test(value)))].slice(0, 50);
}

export function normalizeTravelFoodCount(input: unknown): number {
    const n = Math.floor(Number(input));
    if (!Number.isFinite(n)) return 1;
    return Math.max(TRAVEL_FOOD_COUNT_MIN, Math.min(TRAVEL_FOOD_COUNT_MAX, n));
}

export function normalizeTravelFoodShortage(input: unknown): TravelFoodShortage {
    const value = String(input ?? '').trim();
    return value === 'downgrade' ? 'downgrade' : 'strict';
}

export function normalizeTravelToyStrategy(input: unknown): TravelToyStrategy {
    const value = String(input ?? '').trim();
    return (TRAVEL_TOY_STRATEGIES as readonly string[]).includes(value) ? value as TravelToyStrategy : 'highest_rarity';
}

export function normalizeTravelToyPriority(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    return [...new Set(input.map(value => String(value ?? '').trim())
        .filter(value => /^[1-9]\d{0,15}$/.test(value)))].slice(0, 30);
}

export function normalizeTravelToyReserve(input: unknown): number {
    const n = Math.floor(Number(input));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(TRAVEL_TOY_RESERVE_MAX, n);
}

export function normalizeTravelGuardProtectMin(input: unknown): number {
    const n = Math.floor(Number(input));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(TRAVEL_GUARD_PROTECT_MAX_MIN, n);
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

export interface TravelCatalogCityWeight {
    cityId: string;
    cityName: string;
    weight: number;
}

export interface TravelCatalogFood {
    id: string;
    name: string;
    level: number;
    travelMinutes: number;
    placeMax: number;
    rarity: number;
    icon: string;
    desc: string;
    currencyId: string;
    currency: string;
    price: number;
    goodsId: string;
    oneBuyCount: number;
    cityWeights: TravelCatalogCityWeight[];
}

export interface TravelCatalogToy {
    id: string;
    name: string;
    toyType: string;
    rarity: number;
    icon: string;
    desc: string;
    eventWeights: Record<string, number>;
    isCollectionBoost: boolean;
}

export interface TravelCatalogDog {
    id: string;
    name: string;
    speed: number;
    speedBonus: number;
    skillNames: string[];
    skillDesc: string;
    icon: string;
}

export interface TravelCatalogCity {
    id: string;
    name: string;
    isHidden: boolean;
    cardIds: string[];
}

export interface TravelCatalog {
    foods: TravelCatalogFood[];
    toys: TravelCatalogToy[];
    dogs: TravelCatalogDog[];
    cities: TravelCatalogCity[];
    collections: Array<{ id: string; name: string }>;
}

let cachedCatalog: TravelCatalog | null = null;

function parseCityWeights(effects: unknown, cityNames: Map<string, string>): TravelCatalogCityWeight[] {
    const text = String(effects || '');
    const out: TravelCatalogCityWeight[] = [];
    for (const part of text.split(';')) {
        const segs = part.trim().split(':');
        if (segs.length >= 3 && segs[0] === '城市加权') {
            const cityId = String(segs[1] || '').trim();
            const weight = Number(segs[2]) || 0;
            if (cityId && weight > 0) {
                out.push({ cityId, cityName: cityNames.get(cityId) || cityId, weight });
            }
        }
    }
    return out.sort((a, b) => b.weight - a.weight);
}

function parseEventWeights(raw: unknown): Record<string, number> {
    const text = String(raw || '');
    const out: Record<string, number> = {};
    for (const part of text.split(';')) {
        const [id, weight] = part.trim().split(':');
        const n = Number(weight);
        if (id && Number.isFinite(n) && n > 0) out[id] = n;
    }
    return out;
}

export function getTravelCatalog(): TravelCatalog {
    if (cachedCatalog) return cachedCatalog;
    const { getResourcePath } = require('./runtime-paths');
    const raw = JSON.parse(fs.readFileSync(getResourcePath('activity-data', 'travel-2026122501.json'), 'utf8'));
    const cityNames = new Map<string, string>();
    const cities: TravelCatalogCity[] = (raw.cities || []).map((c: any) => {
        const id = String(c.city_id);
        const name = String(c.name || id);
        cityNames.set(id, name);
        return {
            id,
            name,
            isHidden: c.is_lock_hide === true,
            cardIds: (Array.isArray(c.card_list) ? c.card_list : []).map((x: any) => String(x)),
        };
    });
    const skillMap = new Map<string, string>();
    for (const s of (raw.skills || [])) {
        skillMap.set(String(s.skill_id), String(s.name || ''));
    }
    const foods: TravelCatalogFood[] = (raw.foods || []).map((f: any) => ({
        id: String(f.food_id),
        name: String(f.name || f.food_id),
        level: Number(f.level) || 1,
        travelMinutes: Number(f.food_traveltime_min) || 240,
        placeMax: Number(f.place_max) || 9,
        rarity: Number(f.rarity) || 1,
        icon: String(f.icon || ''),
        desc: String(f.desc || ''),
        currencyId: String(f.shop?.currency_id || ''),
        currency: String(f.shop?.currency || ''),
        price: Number(f.shop?.price) || 0,
        goodsId: String(f.shop?.goods_id || ''),
        oneBuyCount: Number(f.shop?.one_buy_count) || 99,
        cityWeights: parseCityWeights(f.effects, cityNames),
    }));
    const toys: TravelCatalogToy[] = (raw.toys || []).map((t: any) => {
        const eventWeights = parseEventWeights(t.event_weights);
        const isSpecial = String(t.toy_type || '').includes('特殊') || String(t.toy_id) === '70110000';
        return {
            id: String(t.toy_id),
            name: String(t.name || t.toy_id),
            toyType: String(t.toy_type || '普通玩具'),
            rarity: Number(t.rarity) || 1,
            icon: String(t.icon || ''),
            desc: String(t.desc || ''),
            eventWeights,
            isCollectionBoost: isSpecial && Object.keys(eventWeights).length === 0,
        };
    });
    const dogs: TravelCatalogDog[] = (raw.dogs || []).map((d: any) => {
        const speed = Number(d.speed) || 0;
        const skillIds = String(d.skill_ids ?? '').split(';').map(s => s.trim()).filter(Boolean);
        const skillNames = skillIds.map(id => skillMap.get(id)).filter((n): n is string => Boolean(n));
        return {
            id: String(d.dog_id),
            name: String(d.name || d.dog_id),
            speed,
            speedBonus: speed / 100,
            skillNames,
            skillDesc: String(d.skill_desc || ''),
            icon: String(d.icon || ''),
        };
    });
    const collections = (raw.collections || []).map((c: any) => ({
        id: String(c.id),
        name: String(c.name || c.id),
    }));
    cachedCatalog = { foods, toys, dogs, cities, collections };
    return cachedCatalog;
}
