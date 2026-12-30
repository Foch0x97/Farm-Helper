import type { AccountConfig, AutomationConfig, BagSeedFallbackStrategy, FertilizerLandType, IntervalConfig, PlantingStrategy, QuietHoursConfig } from '../../types/config';
export {};

const sharedState = require('./shared-state');
const { assertEmailClaimHour } = require('../../utils/hour-of-day');
const { readKnownFriendGidsCache, writeKnownFriendGidsCache } = require('./gid-cache');

const {
    globalConfig,
    mergeAccountConfigPatch,
    normalizeAccountConfig,
    cloneAccountConfig,
    normalizeFertilizerLandTypes,
    normalizeKnownFriendGids,
    normalizeKnownFriendGidSyncCooldownSec,
    normalizeFriendsListCacheTtlSec,
    normalizeEmailClaimHour,
    normalizeBagSeedFallbackStrategy,
    normalizeAutoAcceptFriendMinLevel,
    normalizeAutoAcceptHarvestStealHarvest,
    normalizeAutoAcceptHarvestStealSteal,
} = sharedState;

function cloneBagSeedLandTypes(input: Record<string, FertilizerLandType[]> | undefined): Record<string, FertilizerLandType[]> {
    const cloned: Record<string, FertilizerLandType[]> = {};
    for (const [seedId, types] of Object.entries(input || {})) {
        cloned[seedId] = [...(types || [])];
    }
    return cloned;
}

function getAccountConfigSnapshot(accountId?: unknown): AccountConfig {
    const id = sharedState.resolveAccountId(accountId);
    if (!id) return cloneAccountConfig(sharedState.accountFallbackConfig);
    return normalizeAccountConfig(globalConfig.accountConfigs[id], sharedState.accountFallbackConfig);
}

function setAccountConfigSnapshot(accountId: unknown, nextConfig: Partial<AccountConfig>, persist: boolean = true): AccountConfig {
    if (Object.hasOwn(nextConfig, 'emailClaimHour')) assertEmailClaimHour(nextConfig.emailClaimHour);
    // Initialization must happen before changing memory; a first direct call can
    // otherwise reload old data over the configuration it is about to save.
    const persistence = persist ? require('./global-config') : null;
    const id = sharedState.resolveAccountId(accountId);
    const next = normalizeAccountConfig(nextConfig, sharedState.accountFallbackConfig);
    if (!id) {
        if (persist) persistence.saveGlobalConfig({ defaultAccountConfig: next });
        else {
            sharedState.accountFallbackConfig = next;
            globalConfig.defaultAccountConfig = cloneAccountConfig(next);
        }
        return cloneAccountConfig(sharedState.accountFallbackConfig);
    }
    if (persist) sharedState.configStorage.saveAccount(id, next);
    globalConfig.accountConfigs[id] = next;
    return cloneAccountConfig(globalConfig.accountConfigs[id]);
}

function removeAccountConfig(accountId: unknown): void {
    require('./global-config');
    const id = sharedState.resolveAccountId(accountId);
    if (!id) return;
    if (globalConfig.accountConfigs[id]) {
        sharedState.configStorage.removeAccount(id);
        delete globalConfig.accountConfigs[id];
    }
}

function ensureAccountConfig(accountId: unknown, options: { persist?: boolean } = {}): AccountConfig | null {
    if (options.persist !== false) require('./global-config');
    const id = sharedState.resolveAccountId(accountId);
    if (!id) return null;
    if (globalConfig.accountConfigs[id]) {
        return cloneAccountConfig(globalConfig.accountConfigs[id]);
    }
    const next = cloneAccountConfig(sharedState.DEFAULT_ACCOUNT_CONFIG);
    if (options.persist !== false) sharedState.configStorage.saveAccount(id, next);
    globalConfig.accountConfigs[id] = next;
    return cloneAccountConfig(globalConfig.accountConfigs[id]);
}

function getAutomation(accountId?: unknown): AutomationConfig {
    const automation = { ...getAccountConfigSnapshot(accountId).automation };
    automation.fertilizer_land_types = normalizeFertilizerLandTypes(automation.fertilizer_land_types);
    return automation;
}

function getConfigSnapshot(accountId?: unknown): AccountConfig & { ui: typeof globalConfig.ui } {
    const cfg = getAccountConfigSnapshot(accountId);
    return {
        automation: { ...cfg.automation },
        runtimeOverrides: require('../../config/account-runtime').normalizeAccountRuntime(cfg.runtimeOverrides),
        plantingLandOverrides: { ...(cfg.plantingLandOverrides || {}) },
        twoByTwoRegion: [...(cfg.twoByTwoRegion || [])],
        plantingStrategy: cfg.plantingStrategy,
        preferredSeedId: cfg.preferredSeedId,
        intervals: { ...cfg.intervals },
        friendQuietHours: { ...cfg.friendQuietHours },
        friendStealQuietHours: { ...(cfg.friendStealQuietHours || { enabled: false, start: '23:00', end: '07:00' }) },
        knownFriendGids: [...(cfg.knownFriendGids || [])],
        knownFriendGidSyncCooldownSec: cfg.knownFriendGidSyncCooldownSec,
        friendsListCacheTtlSec: cfg.friendsListCacheTtlSec,
        friendBlacklist: [...(cfg.friendBlacklist || [])],
        stealBlacklist: [...(cfg.stealBlacklist || [])],
        ranchFriendBlacklist: [...(cfg.ranchFriendBlacklist || [])],
        plantBlacklist: [...(cfg.plantBlacklist || [])],
        plantBlacklistMode: cfg.plantBlacklistMode === 'whitelist' ? 'whitelist' : 'blacklist',
        stealDelaySeconds: Math.max(0, Math.min(300, Number(cfg.stealDelaySeconds) || 0)),
        plantOrderRandom: !!cfg.plantOrderRandom,
        plantDelaySeconds: Math.max(0, Math.min(60, Number(cfg.plantDelaySeconds) || 0)),
        fertilizerBuyOrganicCount: Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyOrganicCount) || 0)),
        fertilizerBuyOrganicThresholdHours: Math.max(0, Math.min(990, Number(cfg.fertilizerBuyOrganicThresholdHours) || 0)),
        fertilizerBuyNormalCount: Math.max(0, Math.min(10000, Number(cfg.fertilizerBuyNormalCount) || 0)),
        fertilizerBuyNormalThresholdHours: Math.max(0, Math.min(990, Number(cfg.fertilizerBuyNormalThresholdHours) || 0)),
        fertilizerBuyCheckIntervalMinutes: Math.max(1, Math.min(1440, Number(cfg.fertilizerBuyCheckIntervalMinutes) || 30)),
        emailClaimHour: normalizeEmailClaimHour(cfg.emailClaimHour, sharedState.DEFAULT_ACCOUNT_CONFIG.emailClaimHour),
        automationPausedUntil: cfg.automationPausedUntil,
        bagSeedPriority: [...(cfg.bagSeedPriority || [])],
        bagSeedMultiLandReservationEnabled: !!cfg.bagSeedMultiLandReservationEnabled,
        bagSeedLandTypes: cloneBagSeedLandTypes(cfg.bagSeedLandTypes),
        bagSeedFallbackStrategy: cfg.bagSeedFallbackStrategy,
        autoAcceptFriendMinLevel: cfg.autoAcceptFriendMinLevel,
        autoAcceptRequireOwnLevel: !!cfg.autoAcceptRequireOwnLevel,
        autoAcceptHarvestStealEnabled: !!cfg.autoAcceptHarvestStealEnabled,
        autoAcceptHarvestStealHarvest: cfg.autoAcceptHarvestStealHarvest,
        autoAcceptHarvestStealSteal: cfg.autoAcceptHarvestStealSteal,
        ui: { ...globalConfig.ui },
    } as any;
}

interface ApplyConfigSnapshotOptions {
    persist?: boolean;
    accountId?: unknown;
}

function applyConfigSnapshot(snapshot: Record<string, any> | undefined, options: ApplyConfigSnapshotOptions = {}): ReturnType<typeof getConfigSnapshot> {
    const cfg: Record<string, any> = snapshot || {};
    if (Object.hasOwn(cfg, 'emailClaimHour')) assertEmailClaimHour(cfg.emailClaimHour);
    const persist = options.persist !== false;
    const accountId = options.accountId;
    if (persist) require('./global-config');

    const current = getAccountConfigSnapshot(accountId);
    const next = mergeAccountConfigPatch(
        normalizeAccountConfig(current, sharedState.accountFallbackConfig),
        cfg,
        { strict: true, migrateLegacyMasterSwitches: false },
    );

    setAccountConfigSnapshot(accountId, next, persist);
    const theme = String(cfg.ui?.theme || '').toLowerCase();
    if ((theme === 'dark' || theme === 'light') && globalConfig.ui.theme !== theme) {
        if (persist) require('./global-config').setUITheme(theme);
        else globalConfig.ui.theme = theme;
    }
    if (cfg.knownFriendGids !== undefined && accountId) writeKnownFriendGidsCache(accountId, next.knownFriendGids);
    return getConfigSnapshot(accountId);
}

function setAutomation(key: string, value: unknown, accountId?: unknown): ReturnType<typeof applyConfigSnapshot> {
    return applyConfigSnapshot({ automation: { [key]: value } }, { accountId });
}

function isAutomationOn(key: string, accountId?: unknown): boolean {
    return !!(getAccountConfigSnapshot(accountId).automation as any)[key];
}

function getPreferredSeed(accountId?: unknown): number {
    return getAccountConfigSnapshot(accountId).preferredSeedId;
}

function getPlantingStrategy(accountId?: unknown): PlantingStrategy {
    return getAccountConfigSnapshot(accountId).plantingStrategy;
}

function getBagSeedPriority(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).bagSeedPriority || [])];
}

function getBagSeedMultiLandReservationEnabled(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).bagSeedMultiLandReservationEnabled;
}

function getBagSeedLandTypes(accountId?: unknown): Record<string, FertilizerLandType[]> {
    return cloneBagSeedLandTypes(getAccountConfigSnapshot(accountId).bagSeedLandTypes);
}

function getBagSeedFallbackStrategy(accountId?: unknown): BagSeedFallbackStrategy {
    return normalizeBagSeedFallbackStrategy(getAccountConfigSnapshot(accountId).bagSeedFallbackStrategy);
}

function getIntervals(accountId?: unknown): IntervalConfig {
    return { ...getAccountConfigSnapshot(accountId).intervals };
}

function getFriendQuietHours(accountId?: unknown): QuietHoursConfig {
    return { ...getAccountConfigSnapshot(accountId).friendQuietHours };
}

function getFriendStealQuietHours(accountId?: unknown) {
    const cfg = getAccountConfigSnapshot(accountId).friendStealQuietHours;
    return { enabled: Boolean(cfg?.enabled), start: cfg?.start || '23:00', end: cfg?.end || '07:00' };
}

function getKnownFriendGids(accountId?: unknown): number[] {
    const config = getAccountConfigSnapshot(accountId);
    const configGids = config.knownFriendGids || [];

    if (configGids.length > 0) {
        return [...configGids];
    }

    const cachedGids = readKnownFriendGidsCache(accountId);
    if (cachedGids && cachedGids.length > 0) {
        return [...cachedGids];
    }

    return [];
}

function setKnownFriendGids(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    const normalizedGids = normalizeKnownFriendGids(list, next.knownFriendGids);
    next.knownFriendGids = normalizedGids;
    setAccountConfigSnapshot(accountId, next);

    writeKnownFriendGidsCache(accountId, normalizedGids);

    return [...normalizedGids];
}

function getKnownFriendGidSyncCooldownSec(accountId?: unknown): number {
    return normalizeKnownFriendGidSyncCooldownSec(getAccountConfigSnapshot(accountId).knownFriendGidSyncCooldownSec);
}

function setKnownFriendGidSyncCooldownSec(accountId: unknown, sec: unknown): number {
    const current = getAccountConfigSnapshot(accountId);
    const normalized = normalizeKnownFriendGidSyncCooldownSec(sec, current.knownFriendGidSyncCooldownSec);
    const next = normalizeAccountConfig({
        ...current,
        knownFriendGidSyncCooldownSec: normalized,
    }, sharedState.accountFallbackConfig);
    setAccountConfigSnapshot(accountId, next, true);
    return next.knownFriendGidSyncCooldownSec;
}

function getFriendsListCacheTtlSec(accountId?: unknown): number {
    return normalizeFriendsListCacheTtlSec(getAccountConfigSnapshot(accountId).friendsListCacheTtlSec);
}

function setFriendsListCacheTtlSec(accountId: unknown, sec: unknown): number {
    const current = getAccountConfigSnapshot(accountId);
    const normalized = normalizeFriendsListCacheTtlSec(sec, current.friendsListCacheTtlSec);
    const next = normalizeAccountConfig({
        ...current,
        friendsListCacheTtlSec: normalized,
    }, sharedState.accountFallbackConfig);
    setAccountConfigSnapshot(accountId, next, true);
    return next.friendsListCacheTtlSec;
}

function getFriendBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).friendBlacklist || [])];
}

function getStealBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).stealBlacklist || [])];
}

function setStealBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.stealBlacklist = Array.isArray(list)
        ? [...new Set(list.map(Number).filter(n => Number.isFinite(n) && n > 0))]
        : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.stealBlacklist];
}

function setFriendBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.friendBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.friendBlacklist];
}

function addFriendToBlacklist(accountId: unknown, gid: unknown): boolean {
    const gidNum = Number(gid);
    if (!gidNum || gidNum <= 0) return false;
    const current = getFriendBlacklist(accountId);
    if (current.includes(gidNum)) return false;
    const newList = [...current, gidNum];
    setFriendBlacklist(accountId, newList);
    return true;
}

function getRanchFriendBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).ranchFriendBlacklist || [])];
}

function setRanchFriendBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.ranchFriendBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.ranchFriendBlacklist];
}

function addRanchFriendToBlacklist(accountId: unknown, gid: unknown): boolean {
    const gidNum = Number(gid);
    if (!gidNum || gidNum <= 0) return false;
    const current = getRanchFriendBlacklist(accountId);
    if (current.includes(gidNum)) return false;
    setRanchFriendBlacklist(accountId, [...current, gidNum]);
    return true;
}

function getStealDelaySeconds(accountId?: unknown): number {
    return Math.max(0, Math.min(300, Number(getAccountConfigSnapshot(accountId).stealDelaySeconds) || 0));
}

function getPlantOrderRandom(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).plantOrderRandom;
}

function getPlantDelaySeconds(accountId?: unknown): number {
    return Math.max(0, Math.min(60, Number(getAccountConfigSnapshot(accountId).plantDelaySeconds) || 0));
}

function getFertilizerBuyOrganicCount(accountId?: unknown): number {
    return Math.max(0, Math.min(10000, Number(getAccountConfigSnapshot(accountId).fertilizerBuyOrganicCount) || 0));
}

function getFertilizerBuyOrganicThresholdHours(accountId?: unknown): number {
    return Math.max(0, Math.min(990, Number(getAccountConfigSnapshot(accountId).fertilizerBuyOrganicThresholdHours) || 0));
}

function getFertilizerBuyNormalCount(accountId?: unknown): number {
    return Math.max(0, Math.min(10000, Number(getAccountConfigSnapshot(accountId).fertilizerBuyNormalCount) || 0));
}

function getFertilizerBuyNormalThresholdHours(accountId?: unknown): number {
    return Math.max(0, Math.min(990, Number(getAccountConfigSnapshot(accountId).fertilizerBuyNormalThresholdHours) || 0));
}

function getFertilizerBuyCheckIntervalMinutes(accountId?: unknown): number {
    return Math.max(1, Math.min(1440, Number(getAccountConfigSnapshot(accountId).fertilizerBuyCheckIntervalMinutes) || 30));
}

function getAutoAcceptFriendMinLevel(accountId?: unknown): number {
    return normalizeAutoAcceptFriendMinLevel(getAccountConfigSnapshot(accountId).autoAcceptFriendMinLevel);
}

function getAutoAcceptRequireOwnLevel(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).autoAcceptRequireOwnLevel;
}

function getAutoAcceptHarvestStealEnabled(accountId?: unknown): boolean {
    return !!getAccountConfigSnapshot(accountId).autoAcceptHarvestStealEnabled;
}

function getAutoAcceptHarvestStealHarvest(accountId?: unknown): number {
    return normalizeAutoAcceptHarvestStealHarvest(getAccountConfigSnapshot(accountId).autoAcceptHarvestStealHarvest);
}

function getAutoAcceptHarvestStealSteal(accountId?: unknown): number {
    return normalizeAutoAcceptHarvestStealSteal(getAccountConfigSnapshot(accountId).autoAcceptHarvestStealSteal);
}

function getPlantBlacklist(accountId?: unknown): number[] {
    return [...(getAccountConfigSnapshot(accountId).plantBlacklist || [])];
}

function setPlantBlacklist(accountId: unknown, list: unknown[]): number[] {
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.plantBlacklist = Array.isArray(list) ? list.map(Number).filter(n => Number.isFinite(n) && n > 0) : [];
    setAccountConfigSnapshot(accountId, next);
    return [...next.plantBlacklist];
}

function getPlantBlacklistMode(accountId?: unknown): 'blacklist' | 'whitelist' {
    return getAccountConfigSnapshot(accountId).plantBlacklistMode === 'whitelist' ? 'whitelist' : 'blacklist';
}

function setPlantBlacklistMode(accountId: unknown, mode: unknown): 'blacklist' | 'whitelist' {
    const normalized = mode === 'whitelist' ? 'whitelist' : 'blacklist';
    const current = getAccountConfigSnapshot(accountId);
    const next = normalizeAccountConfig(current, sharedState.accountFallbackConfig);
    next.plantBlacklistMode = normalized;
    setAccountConfigSnapshot(accountId, next);
    return normalized;
}

function getDefaultAccountConfig(): AccountConfig {
    return cloneAccountConfig(sharedState.DEFAULT_ACCOUNT_CONFIG);
}

module.exports = {
    getAccountConfigSnapshot,
    setAccountConfigSnapshot,
    removeAccountConfig,
    ensureAccountConfig,
    getConfigSnapshot,
    applyConfigSnapshot,
    getAutomation,
    setAutomation,
    isAutomationOn,
    getPreferredSeed,
    getPlantingStrategy,
    getBagSeedPriority,
    getBagSeedMultiLandReservationEnabled,
    getBagSeedLandTypes,
    getBagSeedFallbackStrategy,
    getIntervals,
    getFriendQuietHours,
    getFriendStealQuietHours,
    getKnownFriendGids,
    setKnownFriendGids,
    getKnownFriendGidSyncCooldownSec,
    setKnownFriendGidSyncCooldownSec,
    getFriendsListCacheTtlSec,
    setFriendsListCacheTtlSec,
    getFriendBlacklist,
    setFriendBlacklist,
    addFriendToBlacklist,
    getStealBlacklist,
    setStealBlacklist,
    getRanchFriendBlacklist,
    setRanchFriendBlacklist,
    addRanchFriendToBlacklist,
    getStealDelaySeconds,
    getPlantOrderRandom,
    getPlantDelaySeconds,
    getFertilizerBuyOrganicCount,
    getFertilizerBuyOrganicThresholdHours,
    getFertilizerBuyNormalCount,
    getFertilizerBuyNormalThresholdHours,
    getFertilizerBuyCheckIntervalMinutes,
    getAutoAcceptFriendMinLevel,
    getAutoAcceptRequireOwnLevel,
    getAutoAcceptHarvestStealEnabled,
    getAutoAcceptHarvestStealHarvest,
    getAutoAcceptHarvestStealSteal,
    getPlantBlacklist,
    setPlantBlacklist,
    getPlantBlacklistMode,
    setPlantBlacklistMode,
    getDefaultAccountConfig,
};
