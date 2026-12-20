import { ADMIN_OWNER_ID, panelUsers } from '../models/panel-users';
import { resolveAccountRuntime } from './account-runtime';
const { getDefaultSystemConfig, getRuntimeConfig } = require('./config');

/** 用户默认值优先于旧账号覆盖；未设置的字段继续兼容原有账号配置。 */
export function runtimeForOwner(ownerId = ADMIN_OWNER_ID, legacyOverrides?: unknown) {
    const base = ownerId === ADMIN_OWNER_ID ? getRuntimeConfig() : getDefaultSystemConfig();
    if (ownerId === ADMIN_OWNER_ID && require('../models/store').getSystemConfig()?.runtimeScope === 'owner') return base;
    const legacy = resolveAccountRuntime(base, legacyOverrides);
    return ownerId === ADMIN_OWNER_ID ? legacy : resolveAccountRuntime(legacy, panelUsers.getRuntimeOverrides(ownerId));
}
