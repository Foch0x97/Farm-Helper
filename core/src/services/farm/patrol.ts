const { checkFarm } = require('./index');
const { checkAndClaimTasks } = require('../task');
const { openCharitySettlementGiftPacksSilently, openFertilizerGiftPacksSilently } = require('../warehouse');

interface FarmPatrolSettings {
    farm?: boolean;
    task?: boolean;
    email?: boolean;
    fertilizer_gift?: boolean;
}

export async function runFarmPatrol(settings: FarmPatrolSettings): Promise<void> {
    if (settings.farm) await checkFarm();
    if (settings.task) await checkAndClaimTasks();
    if (settings.email !== false) await openCharitySettlementGiftPacksSilently();
    if (settings.fertilizer_gift) await openFertilizerGiftPacksSilently();
}
