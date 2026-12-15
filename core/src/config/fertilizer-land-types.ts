import type { FertilizerLandType } from '../types/config';

export const DEFAULT_FERTILIZER_LAND_TYPES: FertilizerLandType[] = [
    'purple-gold',
    'gold',
    'black',
    'red',
    'normal',
];

export const ALL_FERTILIZER_LAND_TYPES: FertilizerLandType[] = [
    'blue-crystal',
    ...DEFAULT_FERTILIZER_LAND_TYPES,
];

export const FERTILIZER_LAND_TYPE_SET: Set<string> = new Set(ALL_FERTILIZER_LAND_TYPES);

export const FERTILIZER_LAND_TYPE_LABELS: Record<string, string> = {
    'blue-crystal': '蓝晶土地',
    'purple-gold': '紫金土地',
    gold: '金土地',
    black: '黑土地',
    red: '红土地',
    normal: '普通土地',
};

export function normalizeFertilizerLandTypes(
    input: unknown,
    fallback: readonly FertilizerLandType[] = ALL_FERTILIZER_LAND_TYPES,
): FertilizerLandType[] {
    const source: readonly unknown[] = Array.isArray(input) ? input : fallback;
    const normalized: FertilizerLandType[] = [];
    for (const item of source) {
        const value = String(item || '').trim().toLowerCase();
        if (!FERTILIZER_LAND_TYPE_SET.has(value)) continue;
        if (normalized.includes(value as FertilizerLandType)) continue;
        normalized.push(value as FertilizerLandType);
    }
    return normalized;
}
