export {};
/**
 * 活动种子映射：活动窗口内这些种子视为“活动种子”，在种植策略 bag_smart 中优先于所有其他种子。
 * 窗口结束后自动降级为普通背包种子。
 */
interface ActivitySeedRule {
    activity: string;
    seedIds: number[];
    isActive: (nowSec?: number) => boolean;
}

const ACTIVITY_SEED_RULES: ActivitySeedRule[] = [];

/** 返回当前活动窗口内生效的活动种子 ID（去重，按登记顺序）。 */
function getActiveActivitySeedIds(nowSec: number = Date.now() / 1000): number[] {
    const out: number[] = [];
    for (const rule of ACTIVITY_SEED_RULES) {
        let active = false;
        try { active = rule.isActive(nowSec) === true; } catch { active = false; }
        if (!active) continue;
        for (const id of rule.seedIds) {
            const n = Number(id);
            if (Number.isFinite(n) && n > 0 && !out.includes(n)) out.push(n);
        }
    }
    return out;
}

module.exports = {
    getActiveActivitySeedIds,
    ACTIVITY_SEED_RULES,
};
