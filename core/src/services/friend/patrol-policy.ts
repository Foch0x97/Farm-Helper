import type { AutomationConfig } from '../../types/config';

type FriendSwitches = Pick<AutomationConfig, 'friend_help' | 'friend_help_protect_dog_only' | 'friend_steal' | 'friend_bad'>;

export function getFriendPatrolPolicy(settings: FriendSwitches) {
    const helpEnabled = !!settings.friend_help;
    const protectDogOnly = !!settings.friend_help_protect_dog_only;
    const stealEnabled = !!settings.friend_steal;
    const badEnabled = !!settings.friend_bad;
    return {
        helpEnabled, protectDogOnly, stealEnabled, badEnabled,
        regular: stealEnabled || badEnabled || (helpEnabled && !protectDogOnly),
        protectDog: helpEnabled && protectDogOnly,
    };
}
