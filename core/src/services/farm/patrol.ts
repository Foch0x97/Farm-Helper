const { checkFarm } = require('./index');
const { checkAndClaimTasks } = require('../task');
const { openFertilizerGiftPacksSilently } = require('../warehouse');

interface FarmPatrolSettings {
    farm?: boolean;
    task?: boolean;
    fertilizer_gift?: boolean;
}

export async function runFarmPatrol(settings: FarmPatrolSettings): Promise<void> {
    if (settings.farm) await checkFarm();
    if (settings.task) await checkAndClaimTasks();
    if (settings.fertilizer_gift) await openFertilizerGiftPacksSilently();
}
