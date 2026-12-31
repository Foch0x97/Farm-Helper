import { animalMap, cubMap } from './ranch-animals';
import { shineCandidates } from './ranch-shine';
import { quietMinutesRemaining } from '../utils/quiet-hours';

const RANCH_FEED_STAGES = ['any', 'longest', 'to_production', 'near_harvest'] as const;
export type RanchFeedStage = typeof RANCH_FEED_STAGES[number];
export const RANCH_NEAR_HARVEST_MS = 10 * 60_000;
export const RANCH_LAB_PLANS = ['illustrated', 'fixed'] as const;
export type RanchLabPlan = typeof RANCH_LAB_PLANS[number];
export const RANCH_LAB_MAX_TIER = 5;
export const RANCH_LAB_COUPON_LIMIT_MAX = 3;

export const RANCH_AUTOMATION_DEFAULTS = {
    ranch_market_all_goods: false,
    ranch_market_ticket: false,
    ranch_market_per_goods: 1,
    ranch_market_budget_enabled: false,
    ranch_market_daily_poop: 0,
    ranch_market_daily_ticket: 0,
    ranch_market_daily_pinecone: 0,
    ranch_market_keep_poop: 0,
    ranch_market_keep_ticket: 0,
    ranch_market_keep_pinecone: 0,
    ranch_can_limits_enabled: false,
    ranch_can_daily_normal_minutes: 0,
    ranch_can_daily_organic_minutes: 0,
    ranch_can_keep_normal_minutes: 0,
    ranch_can_keep_organic_minutes: 0,
    ranch_can_keep_normal_items: 0,
    ranch_can_keep_organic_items: 0,
    ranch_harvest: true,
    ranch_produce: true,
    ranch_buy: true,
    ranch_prefer_giant_cubs: false,
    ranch_activate_shed: true,
    ranch_upgrade: true,
    ranch_sell: true,
    // 旧总开关仅用于兼容旧配置；运行时分别检查两种货币开关。
    ranch_market_organic: true,
    ranch_market_organic_poop: true,
    ranch_market_organic_pinecone: true,
    // 只买「正在打折」的松果换化肥（折后价严格低于原价且在有效期内）；默认关闭。
    ranch_market_discount_pinecone: false,
    ranch_grass: true,
    ranch_grass_buy: true,
    ranch_grass_threshold_percent: 20,
    ranch_fill_cans: true,
    ranch_feed_normal: true,
    ranch_feed_normal_stage: 'longest' as RanchFeedStage,
    ranch_feed_organic: true,
    ranch_feed_organic_stage: 'near_harvest' as RanchFeedStage,
    ranch_clean: true,
    ranch_stroke: true,
    ranch_friend_enabled: true,
    ranch_friend_steal: true,
    ranch_friend_produce: false,
    ranch_friend_clean: true,
    ranch_friend_mosquito: true,
    ranch_task: true,
    ranch_illustrated: true,
    ranch_share: true,
    ranch_daily_benefit: true,
    ranch_shine_research: false,
    ranch_lab_allow_coupon: false,
    ranch_lab_coupon_limit: 3,
    ranch_lab_plan: 'illustrated' as RanchLabPlan,
    ranch_lab_animals: [] as number[],
    ranch_lab_animal: 0,
    ranch_shine_stock: false,
    ranch_shine_place: false,
    ranch_shine_claim: false,
    // 自动打开牧场背包中的闪耀礼包（300001）。
    ranch_open_shiny_gift: true,
    ranch_check_minutes: 5, // 兼容旧配置
    ranch_check_min_seconds: 300,
    ranch_check_max_seconds: 300,
    ranch_friend_check_min_seconds: 300,
    ranch_friend_check_max_seconds: 300,
    ranch_quiet_enabled: false,
    ranch_quiet_start: '01:00',
    ranch_quiet_end: '07:30',
    ranch_quiet_continue_own: true,
    ranch_stocking_delay_seconds: 0,
    ranch_steal_delay_seconds: 0,
    ranch_strategy: 'level' as 'level' | 'preferred' | 'rotation' | 'bag_priority',
    ranch_bag_fallback: 'level' as 'level' | 'preferred' | 'rotation',
    ranch_coop_animal: 0,
    ranch_shed_animal: 0,
    ranch_coop_rotation: [] as number[],
    ranch_shed_rotation: [] as number[],
    ranch_coop_cub_priority: [] as number[],
    ranch_shed_cub_priority: [] as number[],
};

export type RanchAutomationConfig = typeof RANCH_AUTOMATION_DEFAULTS;
export const RANCH_SWITCH_KEYS = Object.keys(RANCH_AUTOMATION_DEFAULTS).filter(key =>
    !key.startsWith('ranch_quiet_') && !['ranch_market_all_goods', 'ranch_market_budget_enabled', 'ranch_can_limits_enabled', 'ranch_lab_allow_coupon'].includes(key)
    && typeof RANCH_AUTOMATION_DEFAULTS[key as keyof RanchAutomationConfig] === 'boolean');

const PATROL_INTERVAL_FIELDS = [
    ['ranch_check_min_seconds', 'ranch_check_max_seconds'],
    ['ranch_friend_check_min_seconds', 'ranch_friend_check_max_seconds'],
] as const;

export function ranchPatrolBounds(auto: Partial<RanchAutomationConfig>, friends = false): [number, number] {
    const [min, max] = PATROL_INTERVAL_FIELDS[friends ? 1 : 0];
    const legacy = (auto.ranch_check_minutes ?? 5) * 60;
    return [auto[min] ?? legacy, auto[max] ?? legacy];
}

export function ranchQuietMinutesRemaining(auto: RanchAutomationConfig, clockMinutes: number): number {
    return quietMinutesRemaining(auto.ranch_quiet_start, auto.ranch_quiet_end, clockMinutes);
}

export function assertRanchPatrolIntervals(auto: Partial<RanchAutomationConfig>): void {
    for (const friends of [false, true]) {
        const [min, max] = ranchPatrolBounds(auto, friends);
        if (min > max)
            throw Object.assign(new Error(`${friends ? '好友牧场' : '牧场'}巡查最小秒数不能大于最大秒数`), { code: 'INVALID_CONFIG' });
    }
}
export const RANCH_ANIMAL_OPTIONS = [...animalMap.values()].filter(animal => animal.enable_flag).map(animal => ({ value: animal.id, label: animal.name, kind: animal.husbandry_type }));
export const RANCH_LAB_ANIMAL_OPTIONS = shineCandidates.map(candidate => ({
    value: candidate.animalId,
    label: candidate.config.name,
    requiredLevel: candidate.level,
}));

export function normalizeRanchSetting(key: string, value: unknown): boolean | number | string | number[] {
    if (key === 'ranch_lab_plan') {
        const plan = String(value || '').trim() as RanchLabPlan;
        if (!RANCH_LAB_PLANS.includes(plan)) {
            throw Object.assign(new Error('请选择有效的闪耀培育方案'), { code: 'INVALID_CONFIG' });
        }
        return plan;
    }
    if (key === 'ranch_lab_animals') {
        if (!Array.isArray(value) || value.some(id => !RANCH_LAB_ANIMAL_OPTIONS.some(animal => animal.value === Number(id)))) {
            throw Object.assign(new Error('参与自动培育的动物只能包含可培育的闪耀动物'), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value.map(Number))].sort((a, b) => a - b);
    }
    if (key === 'ranch_lab_animal') {
        const id = Number(value);
        if (!Number.isInteger(id) || (id !== 0 && !RANCH_LAB_ANIMAL_OPTIONS.some(animal => animal.value === id))) {
            throw Object.assign(new Error('请选择可培育的闪耀动物'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_lab_coupon_limit') {
        const number = value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(number) || number < 0 || number > RANCH_LAB_COUPON_LIMIT_MAX) {
            throw Object.assign(new Error(`每周点券培育次数上限必须是 0–${RANCH_LAB_COUPON_LIMIT_MAX} 的整数`), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (/^ranch_(?:market_(?:per_goods|daily_\w+|keep_\w+)|can_(?:daily|keep)_\w+)$/.test(key)) {
        const number = Number(value);
        if (!Number.isSafeInteger(number) || number < (key === 'ranch_market_per_goods' ? 1 : 0) || number > 1_000_000_000)
            throw Object.assign(new Error('消费限额与保留数量需为有效的非负整数'), { code: 'INVALID_CONFIG' });
        return number;
    }
    if (key === 'ranch_feed_normal_stage' || key === 'ranch_feed_organic_stage') {
        if (typeof value !== 'string' || !RANCH_FEED_STAGES.includes(value as RanchFeedStage)) {
            throw Object.assign(new Error('请选择有效的罐头使用时机'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'ranch_strategy' || key === 'ranch_bag_fallback') {
        const allowed = key === 'ranch_strategy' ? ['level', 'preferred', 'rotation', 'bag_priority'] : ['level', 'preferred', 'rotation'];
        if (!allowed.includes(String(value))) throw Object.assign(new Error('请选择有效的养殖策略'), { code: 'INVALID_CONFIG' });
        return String(value);
    }
    if (key === 'ranch_coop_rotation' || key === 'ranch_shed_rotation') {
        const housing = key === 'ranch_coop_rotation' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => !RANCH_ANIMAL_OPTIONS.some(animal => animal.kind === housing && animal.value === id))) {
            throw Object.assign(new Error(`${housing}的轮养顺序包含不适用的动物`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (key === 'ranch_coop_animal' || key === 'ranch_shed_animal') {
        const id = Number(value);
        if (id !== 0 && !RANCH_ANIMAL_OPTIONS.some(animal => animal.value === id && animal.kind === (key === 'ranch_coop_animal' ? '窝' : '棚'))) {
            throw Object.assign(new Error('所选动物不适用于当前窝或棚'), { code: 'INVALID_CONFIG' });
        }
        return id;
    }
    if (key === 'ranch_coop_cub_priority' || key === 'ranch_shed_cub_priority') {
        const housing = key === 'ranch_coop_cub_priority' ? '窝' : '棚';
        if (!Array.isArray(value) || value.some(id => cubMap.get(id)?.husbandry_type !== housing)) {
            throw Object.assign(new Error(`${housing}的背包顺序只能包含适用于${housing}的幼崽`), { code: 'INVALID_CONFIG' });
        }
        return [...new Set<number>(value)];
    }
    if (PATROL_INTERVAL_FIELDS.some(pair => (pair as readonly string[]).includes(key))
        || key === 'ranch_stocking_delay_seconds' || key === 'ranch_steal_delay_seconds') {
        const number = value === null || value === '' ? Number.NaN : Number(value);
        const patrol = key.endsWith('_max_seconds') || key.endsWith('_min_seconds');
        const min = patrol ? 20 : 0;
        const max = patrol ? 3600 : key === 'ranch_stocking_delay_seconds' ? 60 : 300;
        if (!Number.isInteger(number) || number < min || number > max)
            throw Object.assign(new Error(`${patrol ? '牧场巡查间隔' : '牧场操作延迟'}必须是 ${min}–${max} 的整数秒`), { code: 'INVALID_CONFIG' });
        return number;
    }
    if (key === 'ranch_quiet_start' || key === 'ranch_quiet_end') {
        if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
            throw Object.assign(new Error('牧场静默时间必须为 HH:mm'), { code: 'INVALID_CONFIG' });
        return value;
    }
    if (key === 'ranch_check_minutes') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 60) {
            throw Object.assign(new Error('牧场巡查间隔必须是 1–60 的整数分钟'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'ranch_grass_threshold_percent') {
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('牧草补充阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') throw Object.assign(new Error('牧场开关必须为布尔值'), { code: 'INVALID_CONFIG' });
    return value;
}

export const RANCH_MARKET_SWITCH_BY_CURRENCY = {
    7002: 'ranch_market_organic_poop',
    1008: 'ranch_market_organic_pinecone',
    1007: 'ranch_market_ticket',
} as const;
export const RANCH_MARKET_SWITCH_KEYS = Object.values(RANCH_MARKET_SWITCH_BY_CURRENCY);
export const RANCH_MARKET_DISCOUNT_PINECONE_KEY = 'ranch_market_discount_pinecone' as const;
export const RANCH_MARKET_ALL_KEYS = [...RANCH_MARKET_SWITCH_KEYS, RANCH_MARKET_DISCOUNT_PINECONE_KEY] as const;

export function migrateRanchAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    if (result.ranch_check_minutes !== undefined) {
        const seconds = Number(normalizeRanchSetting('ranch_check_minutes', result.ranch_check_minutes)) * 60;
        for (const field of PATROL_INTERVAL_FIELDS.flat())
            result[field] ??= seconds;
    }
    if (typeof result.ranch_market_organic === 'boolean') {
        for (const key of RANCH_MARKET_SWITCH_KEYS) {
            if (key !== 'ranch_market_ticket' && result[key] === undefined) result[key] = result.ranch_market_organic;
        }
    }
    return result;
}

export function isRanchMarketEnabled(input: Partial<RanchAutomationConfig>): boolean {
    if (input[RANCH_MARKET_DISCOUNT_PINECONE_KEY] === true) return true;
    return RANCH_MARKET_SWITCH_KEYS.some(key => (input[key] ?? (key === 'ranch_market_ticket' ? false : input.ranch_market_organic)) === true);
}

export function isRanchMarketCurrencyEnabled(input: Partial<RanchAutomationConfig>, currencyId: 7002 | 1008 | 1007): boolean {
    const key = RANCH_MARKET_SWITCH_BY_CURRENCY[currencyId];
    if ((input[key] ?? (currencyId === 1007 ? false : input.ranch_market_organic)) === true) return true;
    return currencyId === 1008 && input[RANCH_MARKET_DISCOUNT_PINECONE_KEY] === true;
}
