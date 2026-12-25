type ActivityDetailTarget = 'travel' | 'constellation' | 'shop' | 'solar' | 'qingmei' | 'winterwish';

interface ActivityGameplayContext {
    season?: any;
    shop?: any;
    solarTerms?: any;
    constellation?: any;
    qingMei?: any;
}

interface ActivityGameplayAdapter {
    gameplayKey: string;
    detailTarget: ActivityDetailTarget;
    priority: number;
    activityIds: (context: ActivityGameplayContext) => unknown[];
}

interface ActivityGameplayBinding {
    gameplayKey: string;
    detailTarget: ActivityDetailTarget;
    priority: number;
}

const GAMEPLAY_ADAPTERS: readonly ActivityGameplayAdapter[] = [
    {
        gameplayKey: 'stellar',
        detailTarget: 'travel',
        priority: 10,
        activityIds: context => [
            '2026072700',
            '2026072701',
            context.season?.pass?.activityId,
        ],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'constellation',
        priority: 20,
        activityIds: context => [context.constellation?.activityId],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'shop',
        priority: 30,
        activityIds: context => [context.shop?.activityId],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'solar',
        priority: 40,
        activityIds: context => [
            context.solarTerms?.currentConfig?.activityId,
            ...(Array.isArray(context.solarTerms?.configs)
                ? context.solarTerms.configs.map((config: any) => config?.activityId)
                : []),
        ],
    },
    {
        gameplayKey: 'qingmei',
        detailTarget: 'qingmei',
        priority: 60,
        activityIds: context => [
            '2026121700',
            '2026121701',
            '2026121702',
            context.qingMei?.dailyActivityId,
            context.qingMei?.activityId,
        ],
    },
    {
        gameplayKey: 'winterwish',
        detailTarget: 'winterwish',
        priority: 70,
        activityIds: () => [
            '2026122200',
            '2026122201',
            '2026122202',
            '2026122204',
            '2026122205',
        ],
    },
];

function isPetTravelActivity(entry: any): boolean {
    const ids = [entry?.id, ...(Array.isArray(entry?.activityIds) ? entry.activityIds : [])];
    return entry?.gameplayKey === 'pet-travel' || ids.some(value => ['2026122500', '2026122501'].includes(String(value)));
}

function normalizeActivityId(value: unknown): string {
    if (value == null) return '';
    const id = String(value).trim();
    return /^\d+$/.test(id) && id !== '0' ? id : '';
}

function buildActivityGameplayBindings(context: ActivityGameplayContext): ReadonlyMap<string, readonly ActivityGameplayBinding[]> {
    const result = new Map<string, ActivityGameplayBinding[]>();
    for (const adapter of GAMEPLAY_ADAPTERS) {
        for (const rawId of adapter.activityIds(context)) {
            const activityId = normalizeActivityId(rawId);
            if (!activityId) continue;
            const bindings = result.get(activityId) || [];
            if (!bindings.some(binding => binding.gameplayKey === adapter.gameplayKey && binding.detailTarget === adapter.detailTarget)) {
                bindings.push({
                    gameplayKey: adapter.gameplayKey,
                    detailTarget: adapter.detailTarget,
                    priority: adapter.priority,
                });
                bindings.sort((left, right) => left.priority - right.priority);
            }
            result.set(activityId, bindings);
        }
    }
    return result;
}

function resolveActivityGameplays(
    activityIds: unknown[],
    bindings: ReadonlyMap<string, readonly ActivityGameplayBinding[]>,
) {
    const matches = activityIds
        .flatMap((rawId) => bindings.get(normalizeActivityId(rawId)) || [])
        .filter((binding, index, entries) => entries.findIndex(entry => (
            entry.gameplayKey === binding.gameplayKey && entry.detailTarget === binding.detailTarget
        )) === index)
        .sort((left, right) => left.priority - right.priority);
    const gameplayKeys = Array.from(new Set(matches.map(binding => binding.gameplayKey)));
    return {
        gameplayKey: gameplayKeys[0] || null,
        gameplayKeys,
        detailTarget: matches[0]?.detailTarget || null,
        gameplayTargets: matches.map(binding => binding.detailTarget),
    };
}

module.exports = {
    isPetTravelActivity,
    buildActivityGameplayBindings,
    resolveActivityGameplays,
};
