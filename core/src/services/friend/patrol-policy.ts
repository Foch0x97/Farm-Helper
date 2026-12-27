import type { AutomationConfig } from '../../types/config';

type FriendSwitches = Pick<
    AutomationConfig,
    'friend_help' | 'friend_help_protect_dog_only' | 'friend_steal' | 'friend_bad' | 'friend_close_help_harvest' | 'friend_close_help_plant'
>;

export function getFriendPatrolPolicy(settings: FriendSwitches) {
    const helpEnabled = !!settings.friend_help;
    const protectDogOnly = !!settings.friend_help_protect_dog_only;
    const stealEnabled = !!settings.friend_steal;
    const badEnabled = !!settings.friend_bad;
    const closeHelpHarvestEnabled = !!settings.friend_close_help_harvest;
    const closeHelpPlantEnabled = !!settings.friend_close_help_plant;
    return {
        helpEnabled, protectDogOnly, stealEnabled, badEnabled, closeHelpHarvestEnabled, closeHelpPlantEnabled,
        regular: stealEnabled || badEnabled || closeHelpHarvestEnabled || closeHelpPlantEnabled || (helpEnabled && !protectDogOnly),
        protectDog: helpEnabled && protectDogOnly,
    };
}
