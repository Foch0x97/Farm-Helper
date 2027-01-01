import { quietMinutesRemaining } from '../utils/quiet-hours';

export const RESTAURANT_DISH_STRATEGIES = ['level', 'exp', 'profit', 'preferred'] as const;
export type RestaurantDishStrategy = typeof RESTAURANT_DISH_STRATEGIES[number];
export const RESTAURANT_FALLBACK_STRATEGIES = ['level', 'exp', 'profit'] as const;
export type RestaurantFallbackStrategy = typeof RESTAURANT_FALLBACK_STRATEGIES[number];
export const RESTAURANT_SHELF_SLOT_MODES = ['all', 'single_best'] as const;
export type RestaurantShelfSlotMode = typeof RESTAURANT_SHELF_SLOT_MODES[number];
export const RESTAURANT_HIRE_HOURS_OPTIONS = [6, 12, 24] as const;
export type RestaurantHireHours = typeof RESTAURANT_HIRE_HOURS_OPTIONS[number];
export const RESTAURANT_DISMISS_MIN_GRADES = [2, 3] as const;
export type RestaurantDismissMinGrade = typeof RESTAURANT_DISMISS_MIN_GRADES[number];
export const RESTAURANT_SKIN_STRATEGIES = ['score', 'set_first'] as const;
export type RestaurantSkinStrategy = typeof RESTAURANT_SKIN_STRATEGIES[number];
export const RESTAURANT_RESEARCH_PRIORITIES = ['high', 'low'] as const;
export type RestaurantResearchPriority = typeof RESTAURANT_RESEARCH_PRIORITIES[number];

export const RESTAURANT_AUTOMATION_DEFAULTS = {
    restaurant_auto_orders: true,
    restaurant_auto_restock: true,
    restaurant_auto_clean_trash: true,
    restaurant_auto_shelf: false,
    restaurant_auto_recycle: false,
    restaurant_dish_strategy: 'profit' as RestaurantDishStrategy,
    restaurant_fallback_strategy: 'profit' as RestaurantFallbackStrategy,
    restaurant_main_dish: 0,
    restaurant_side_dish: 0,
    restaurant_allow_stock_loss: false,
    restaurant_shelf_slot_mode: 'all' as RestaurantShelfSlotMode,
    restaurant_auto_research: false,
    restaurant_research_priority: 'high' as RestaurantResearchPriority,
    restaurant_auto_speed_research: false,
    restaurant_auto_study: false,
    restaurant_fast_study: false,
    restaurant_auto_send_flower: false,
    restaurant_flower_friend_gids: [] as string[],
    restaurant_auto_staff_claim: true,
    restaurant_auto_hire: false,
    restaurant_hire_hours: 6 as RestaurantHireHours,
    restaurant_hire_duration_by_grade: false,
    restaurant_hire_allow_no_buff: true,
    restaurant_auto_dismiss: false,
    restaurant_dismiss_min_grade: 2 as RestaurantDismissMinGrade,
    restaurant_auto_trust_check: true,
    restaurant_auto_buy_takeout: false,
    restaurant_auto_buy_takeout_diamond: false,
    restaurant_auto_buy_takeout_voucher: true,
    restaurant_auto_buy_takeout_count: 1,
    restaurant_auto_use_takeout: false,
    restaurant_event_claim: true,
    restaurant_auto_tasks: true,
    restaurant_auto_daily_gift: true,
    restaurant_auto_share: true,
    restaurant_auto_clean_social: true,
    restaurant_auto_friend_interact: true,
    restaurant_auto_build: false,
    restaurant_auto_place_decor: false,
    restaurant_auto_replace_low_decor: false,
    restaurant_auto_skin: false,
    restaurant_skin_strategy: 'score' as RestaurantSkinStrategy,
    restaurant_check_seconds: 300, // 兼容旧配置
    restaurant_check_minutes: 5, // 兼容旧配置
    restaurant_check_min_seconds: 300,
    restaurant_check_max_seconds: 300,
    restaurant_friend_check_min_seconds: 300,
    restaurant_friend_check_max_seconds: 300,
    restaurant_quiet_enabled: false,
    restaurant_quiet_start: '01:00',
    restaurant_quiet_end: '07:30',
    restaurant_quiet_continue_own: true,
    restaurant_action_delay_seconds: 0,
    restaurant_study_delay_seconds: 0,
    restaurant_restock_threshold_percent: 20,
    restaurant_coin_budget_enabled: false,
    restaurant_coin_daily_limit: 0,
    restaurant_coin_reserve: 0,
};

export type RestaurantAutomationConfig = typeof RESTAURANT_AUTOMATION_DEFAULTS;

const PATROL_INTERVAL_FIELDS = [
    ['restaurant_check_min_seconds', 'restaurant_check_max_seconds'],
    ['restaurant_friend_check_min_seconds', 'restaurant_friend_check_max_seconds'],
] as const;

export const RESTAURANT_OWN_SWITCH_KEYS = [
    'restaurant_auto_orders',
    'restaurant_auto_restock',
    'restaurant_auto_clean_trash',
    'restaurant_auto_shelf',
    'restaurant_auto_recycle',
    'restaurant_auto_research',
    'restaurant_auto_speed_research',
    'restaurant_auto_staff_claim',
    'restaurant_auto_hire',
    'restaurant_auto_trust_check',
    'restaurant_auto_buy_takeout',
    'restaurant_auto_use_takeout',
    'restaurant_event_claim',
    'restaurant_auto_tasks',
    'restaurant_auto_daily_gift',
    'restaurant_auto_share',
    'restaurant_auto_clean_social',
    'restaurant_auto_build',
    'restaurant_auto_place_decor',
    'restaurant_auto_replace_low_decor',
    'restaurant_auto_skin',
] as const;

export const RESTAURANT_FRIEND_SWITCH_KEYS = [
    'restaurant_auto_study',
    'restaurant_auto_friend_interact',
    'restaurant_auto_send_flower',
] as const;

export const RESTAURANT_SWITCH_KEYS = [
    ...RESTAURANT_OWN_SWITCH_KEYS,
    ...RESTAURANT_FRIEND_SWITCH_KEYS,
] as const;

function legacyFallbackSeconds(auto: Partial<RestaurantAutomationConfig>): number {
    const rawSec = Number(auto.restaurant_check_seconds);
    if (Number.isFinite(rawSec) && rawSec > 0) {
        return Math.max(20, Math.min(3600, Math.round(rawSec)));
    }
    const rawMin = Number(auto.restaurant_check_minutes);
    if (Number.isFinite(rawMin) && rawMin > 0) {
        return Math.max(20, Math.min(3600, Math.round(rawMin * 60)));
    }
    return 300;
}

export function restaurantPatrolBounds(auto: Partial<RestaurantAutomationConfig>, friends = false): [number, number] {
    const [minKey, maxKey] = PATROL_INTERVAL_FIELDS[friends ? 1 : 0];
    const fallback = legacyFallbackSeconds(auto);
    const rawMin = auto[minKey];
    const rawMax = auto[maxKey];
    const min = typeof rawMin === 'number' && Number.isFinite(rawMin) ? rawMin : fallback;
    const max = typeof rawMax === 'number' && Number.isFinite(rawMax) ? rawMax : fallback;
    return [min, max];
}

export function restaurantQuietMinutesRemaining(auto: Partial<RestaurantAutomationConfig>, clockMinutes: number): number {
    return quietMinutesRemaining(auto.restaurant_quiet_start || '01:00', auto.restaurant_quiet_end || '07:30', clockMinutes);
}

export function assertRestaurantPatrolIntervals(auto: Partial<RestaurantAutomationConfig>): void {
    for (const friends of [false, true]) {
        const [min, max] = restaurantPatrolBounds(auto, friends);
        if (min > max) {
            throw Object.assign(new Error(`${friends ? '好友餐厅' : '餐厅'}巡查最小秒数不能大于最大秒数`), { code: 'INVALID_CONFIG' });
        }
    }
}

export function normalizeRestaurantFlowerGids(value: unknown): string[] {
    const rawList = Array.isArray(value)
        ? value
        : typeof value === 'string'
            ? value.split(/[\s,，;；]+/)
            : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of rawList) {
        const gid = String(item ?? '').trim();
        if (!/^[1-9]\d*$/.test(gid) || seen.has(gid)) continue;
        seen.add(gid);
        out.push(gid);
        if (out.length >= 50) break;
    }
    return out;
}

export function normalizeRestaurantSetting(key: string, value: unknown): boolean | number | string | string[] {
    if (key === 'restaurant_flower_friend_gids') {
        return normalizeRestaurantFlowerGids(value);
    }
    if (PATROL_INTERVAL_FIELDS.some(pair => (pair as readonly string[]).includes(key))
        || key === 'restaurant_action_delay_seconds'
        || key === 'restaurant_study_delay_seconds') {
        const number = value === null || value === '' ? Number.NaN : Number(value);
        const patrol = key.endsWith('_min_seconds') || key.endsWith('_max_seconds');
        const min = patrol ? 20 : 0;
        const max = patrol ? 3600 : key === 'restaurant_action_delay_seconds' ? 60 : 300;
        if (!Number.isInteger(number) || number < min || number > max) {
            throw Object.assign(new Error(`${patrol ? '餐厅巡查间隔' : '餐厅操作延迟'}必须是 ${min}–${max} 的整数秒`), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'restaurant_quiet_start' || key === 'restaurant_quiet_end') {
        if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
            throw Object.assign(new Error('餐厅静默时间必须为 HH:mm'), { code: 'INVALID_CONFIG' });
        }
        return value;
    }
    if (key === 'restaurant_check_seconds') {
        const number = Number(value);
        return Math.max(20, Math.min(3600, Math.floor(Number.isFinite(number) && number > 0 ? number : 300)));
    }
    if (key === 'restaurant_check_minutes') {
        const number = Number(value);
        return Math.max(1, Math.min(60, Math.floor(Number.isFinite(number) && number > 0 ? number : 5)));
    }
    if (key === 'restaurant_restock_threshold_percent') {
        const number = value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 100) {
            throw Object.assign(new Error('餐厅低库存补货阈值必须是 1–100 的整数百分比'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'restaurant_auto_buy_takeout_count') {
        const number = value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isInteger(number) || number < 1 || number > 20) {
            throw Object.assign(new Error('餐厅每日外卖购买上限必须是 1–20 的整数'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'restaurant_coin_daily_limit' || key === 'restaurant_coin_reserve') {
        const number = value === null || value === '' ? Number.NaN : Number(value);
        if (!Number.isSafeInteger(number) || number < 0) {
            throw Object.assign(new Error('餐厅美食金币预算必须是非负整数'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'restaurant_dish_strategy' || key === 'restaurant_fallback_strategy') {
        const allowed = key === 'restaurant_fallback_strategy'
            ? RESTAURANT_FALLBACK_STRATEGIES
            : RESTAURANT_DISH_STRATEGIES;
        const text = String(value || '').trim();
        if (!(allowed as readonly string[]).includes(text)) {
            throw Object.assign(new Error('请选择有效的餐厅选菜策略'), { code: 'INVALID_CONFIG' });
        }
        return text;
    }
    if (key === 'restaurant_shelf_slot_mode') {
        const text = String(value || '').trim();
        if (!(RESTAURANT_SHELF_SLOT_MODES as readonly string[]).includes(text)) {
            throw Object.assign(new Error('请选择有效的餐厅槽位上架模式'), { code: 'INVALID_CONFIG' });
        }
        return text;
    }
    if (key === 'restaurant_skin_strategy') {
        const text = String(value || '').trim();
        if ((RESTAURANT_SKIN_STRATEGIES as readonly string[]).includes(text)) {
            return text;
        }
        return 'score';
    }
    if (key === 'restaurant_research_priority') {
        return String(value || '').trim() === 'low' ? 'low' : 'high';
    }
    if (key === 'restaurant_main_dish' || key === 'restaurant_side_dish') {
        if (value === null || value === undefined || value === '') return 0;
        const number = Number(value);
        if (!Number.isSafeInteger(number) || number < 0) {
            throw Object.assign(new Error('餐厅指定菜品编号必须是非负整数'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'restaurant_hire_hours') {
        const number = Number(value);
        if (!RESTAURANT_HIRE_HOURS_OPTIONS.includes(number as RestaurantHireHours)) {
            throw Object.assign(new Error('餐厅自动雇佣班次时长仅支持 6、12 或 24 小时'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (key === 'restaurant_dismiss_min_grade') {
        const number = Number(value);
        if (!RESTAURANT_DISMISS_MIN_GRADES.includes(number as RestaurantDismissMinGrade)) {
            throw Object.assign(new Error('满员替换最低特长品阶仅支持 2 级或 3 级'), { code: 'INVALID_CONFIG' });
        }
        return number;
    }
    if (typeof value !== 'boolean') {
        return !!value;
    }
    return value;
}

export function migrateRestaurantAutomation(input: Record<string, any>): Record<string, any> {
    const result = { ...input };
    const hasLegacy = result.restaurant_check_seconds !== undefined || result.restaurant_check_minutes !== undefined;
    if (hasLegacy) {
        const seconds = legacyFallbackSeconds(result);
        for (const field of PATROL_INTERVAL_FIELDS.flat()) {
            result[field] ??= seconds;
        }
    }
    return result;
}
