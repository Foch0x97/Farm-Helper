export {};
const sharedState = require('./shared-state');
const globalConfig = require('./global-config');
const accountConfig = require('./account-config');
const accounts = require('./accounts');
const harvestLinks = require('./harvest-links');

module.exports = {
    // Account config
    getConfigSnapshot: accountConfig.getConfigSnapshot,
    applyConfigSnapshot: accountConfig.applyConfigSnapshot,
    getAutomation: accountConfig.getAutomation,
    setAutomation: accountConfig.setAutomation,
    isAutomationOn: accountConfig.isAutomationOn,
    getPreferredSeed: accountConfig.getPreferredSeed,
    getPlantingStrategy: accountConfig.getPlantingStrategy,
    getBagSeedPriority: accountConfig.getBagSeedPriority,
    getBagSeedMultiLandReservationEnabled: accountConfig.getBagSeedMultiLandReservationEnabled,
    getBagSeedLandTypes: accountConfig.getBagSeedLandTypes,
    getBagSeedFallbackStrategy: accountConfig.getBagSeedFallbackStrategy,
    getIntervals: accountConfig.getIntervals,
    intervalsToRuntimeMs: sharedState.intervalsToRuntimeMs,
    getFriendQuietHours: accountConfig.getFriendQuietHours,
    getFriendStealQuietHours: accountConfig.getFriendStealQuietHours,
    getKnownFriendGids: accountConfig.getKnownFriendGids,
    setKnownFriendGids: accountConfig.setKnownFriendGids,
    getKnownFriendGidSyncCooldownSec: accountConfig.getKnownFriendGidSyncCooldownSec,
    setKnownFriendGidSyncCooldownSec: accountConfig.setKnownFriendGidSyncCooldownSec,
    getFriendsListCacheTtlSec: accountConfig.getFriendsListCacheTtlSec,
    setFriendsListCacheTtlSec: accountConfig.setFriendsListCacheTtlSec,
    getFriendBlacklist: accountConfig.getFriendBlacklist,
    setFriendBlacklist: accountConfig.setFriendBlacklist,
    addFriendToBlacklist: accountConfig.addFriendToBlacklist,
    getStealBlacklist: accountConfig.getStealBlacklist,
    setStealBlacklist: accountConfig.setStealBlacklist,
    getRanchFriendBlacklist: accountConfig.getRanchFriendBlacklist,
    setRanchFriendBlacklist: accountConfig.setRanchFriendBlacklist,
    addRanchFriendToBlacklist: accountConfig.addRanchFriendToBlacklist,
    getStealDelaySeconds: accountConfig.getStealDelaySeconds,
    getPlantOrderRandom: accountConfig.getPlantOrderRandom,
    getPlantDelaySeconds: accountConfig.getPlantDelaySeconds,
    getFertilizerBuyOrganicCount: accountConfig.getFertilizerBuyOrganicCount,
    getFertilizerBuyOrganicThresholdHours: accountConfig.getFertilizerBuyOrganicThresholdHours,
    getFertilizerBuyNormalCount: accountConfig.getFertilizerBuyNormalCount,
    getFertilizerBuyNormalThresholdHours: accountConfig.getFertilizerBuyNormalThresholdHours,
    getFertilizerBuyCheckIntervalMinutes: accountConfig.getFertilizerBuyCheckIntervalMinutes,
    getAutoAcceptFriendMinLevel: accountConfig.getAutoAcceptFriendMinLevel,
    getAutoAcceptRequireOwnLevel: accountConfig.getAutoAcceptRequireOwnLevel,
    getAutoAcceptHarvestStealEnabled: accountConfig.getAutoAcceptHarvestStealEnabled,
    getAutoAcceptHarvestStealHarvest: accountConfig.getAutoAcceptHarvestStealHarvest,
    getAutoAcceptHarvestStealSteal: accountConfig.getAutoAcceptHarvestStealSteal,
    getPlantBlacklist: accountConfig.getPlantBlacklist,
    setPlantBlacklist: accountConfig.setPlantBlacklist,
    getPlantBlacklistMode: accountConfig.getPlantBlacklistMode,
    setPlantBlacklistMode: accountConfig.setPlantBlacklistMode,
    getDefaultAccountConfig: accountConfig.getDefaultAccountConfig,

    getLoginSettings: globalConfig.getLoginSettings,
    setLoginSettings: globalConfig.setLoginSettings,
    getFriendProtection: globalConfig.getFriendProtection,
    setFriendProtection: globalConfig.setFriendProtection,
    // Global config
    getUI: globalConfig.getUI,
    setUITheme: globalConfig.setUITheme,
    getOfflineReminder: globalConfig.getOfflineReminder,
    setOfflineReminder: globalConfig.setOfflineReminder,

    // Accounts
    getAccounts: accounts.getAccounts,
    addOrUpdateAccount: accounts.addOrUpdateAccount,
    deleteAccount: accounts.deleteAccount,

    // Harvest links (大小号收获联动)
    getHarvestLink: harvestLinks.getHarvestLink,
    getHarvestLinkSettings: harvestLinks.getHarvestLinkSettings,
    setHarvestLink: harvestLinks.setHarvestLink,
    removeHarvestLinksForAccount: harvestLinks.removeHarvestLinksForAccount,
    clearHarvestLinkIfIdentityChanged: harvestLinks.clearHarvestLinkIfIdentityChanged,
    normalizeHarvestLinks: harvestLinks.normalizeHarvestLinks,

    // System config
    getSystemConfig: globalConfig.getSystemConfig,
    setSystemConfig: globalConfig.setSystemConfig,
};
