const { checkFarm } = require('./index');
const { checkAndClaimTasks } = require('../task');
const { openFertilizerGiftPacksSilently, openCompanionGiftPacksSilently } = require('../warehouse');

interface FarmPatrolSettings {
    farm?: boolean;
    task?: boolean;
    fertilizer_gift?: boolean;
    open_companion_gift?: boolean;
}

interface FarmPatrolOptions {
    deferDailyTasks?: boolean;
}

export async function runFarmPatrol(settings: FarmPatrolSettings, options: FarmPatrolOptions = {}): Promise<void> {
    if (settings.farm) await checkFarm();
    if (!options.deferDailyTasks) {
        if (settings.task) await checkAndClaimTasks();
        if (settings.fertilizer_gift) await openFertilizerGiftPacksSilently();
        if (settings.open_companion_gift) await openCompanionGiftPacksSilently();
    }
}
