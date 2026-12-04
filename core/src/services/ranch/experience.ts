import { ranchQuietMinutesRemaining } from '../../config/ranch-automation';
import { animalMap } from '../../config/ranch-animals';
import type { RanchAutomationConfig } from '../../config/ranch-automation';

const { getServerTimeSec, getSystemClockMinutes } = require('../../utils/utils');

let baseline: { exp: number; at: number } | null = null;

export function beginRanchExperience(exp?: number): void {
    baseline = typeof exp === 'number' && Number.isFinite(exp) && exp >= 0 ? { exp, at: Date.now() } : null;
}

export function calculateRanchForecast(
    animals: any[], now: number, remainingExp: number, hourlyRate: number | null, automatic: boolean,
) {
    const events = animals.flatMap(animal => {
        const exp = animalMap.get(Number(animal.animal_id))?.harvest_exp ?? 0;
        if (exp <= 0) return [];
        if (animal.can_harvest) return [{ at: now, exp }];
        // 只统计已经进入成熟期且服务端给出成熟时间的动物，后续生产和随机加成尚未确认。
        const matureAt = Number(animal.mature_ready_at_ms);
        if (animal.stage !== 4 || animal.grass_blocked || !Number.isFinite(matureAt) || matureAt <= now) return [];
        return [{ at: matureAt, exp }];
    }).sort((a, b) => a.at - b.at);
    const scheduledExp = events.reduce((sum, item) => sum + item.exp, 0);
    const base = {
        generatedAt: now, remainingExp, scheduledExp, animalCount: events.length, automatic,
        estimatedAt: null as number | null, source: 'unavailable',
    };
    if (remainingExp <= 0) return base;
    let earned = 0;
    for (const event of events) {
        earned += event.exp;
        if (earned >= remainingExp)
            return { ...base, estimatedAt: event.at, source: event.at === now ? 'ready' : 'planted' };
    }
    if (!hourlyRate || !automatic) return base;
    const last = events.at(-1)?.at ?? now;
    return {
        ...base, estimatedAt: last + Math.ceil((remainingExp - scheduledExp) * 3_600_000 / hourlyRate),
        source: events.length ? 'mixed' : 'history',
    };
}

export function ranchExperienceOverview(
    animals: any[], progress: { exp: number; currentExp: number; neededExp: number | null }, automation: RanchAutomationConfig,
) {
    if (!baseline || progress.exp < baseline.exp) beginRanchExperience(progress.exp);
    const elapsedMs = baseline ? Date.now() - baseline.at : 0;
    const expPerHour = baseline && elapsedMs >= 60_000 ? (progress.exp - baseline.exp) * 3_600_000 / elapsedMs : null;
    const now = getServerTimeSec() * 1000;
    const quiet = automation.ranch_quiet_enabled && !automation.ranch_quiet_continue_own
        && ranchQuietMinutesRemaining(automation, getSystemClockMinutes(now)) > 0;
    const forecast = progress.neededExp === null ? null
        : calculateRanchForecast(animals, now, Math.max(0, progress.neededExp - progress.currentExp), expPerHour,
            automation.ranch_harvest && !quiet);
    return { expPerHour, forecast };
}
