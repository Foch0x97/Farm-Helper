export const LAND_SEED_TYPES = ['normal', 'red', 'black', 'gold', 'purple-gold', 'blue-crystal'];
export function normalizePlantingOverrides(input: unknown): Record<string, number> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    return Object.fromEntries(Object.entries(input).filter(([key, value]) => LAND_SEED_TYPES.includes(key)
        && Number.isSafeInteger(value) && Number(value) > 0));
}
export function normalizePlantingRegion(input: unknown): number[] {
    return Array.isArray(input) ? [...new Set(input.map(Number).filter(id => Number.isSafeInteger(id) && id > 0 && id <= 999))] : [];
}
export function multiLandTargets(ids: number[], types: Map<number, string>, overrides: Record<string, number>, region: number[]): number[] {
    const selected = new Set(region);
    return ids.filter(id => (!selected.size || selected.has(id)) && !overrides[types.get(id) || '']);
}
