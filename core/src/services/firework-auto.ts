export async function runFireworkAutomation(config: any, overrides: any = {}) {
    if (config.firework_auto_enabled !== true) return { used: 0 };
    const deps = {
        read: () => require('./friend-interaction-items').getFriendInteractionItems(),
        use: (gid: string, item: string) => require('./friend-interaction-items').useFriendFarmInteractionItem(gid, item, true),
        quiet: () => require('../utils/quiet-hours').inFriendQuietHours(),
        blacklist: () => require('../models/store').getFriendBlacklist(),
        budget: () => require('./automatic-spending').currentAutomaticSpending(),
        log: (message: string) => require('../utils/utils').log('好友', message, { module: 'friend', event: 'firework', result: 'ok' }),
        ...overrides,
    };
    let used = 0;
    for (const gid of [...new Set<string>((config.firework_auto_gids || []).map(String))]) {
        if (!/^[1-9]\d{4,19}$/.test(gid) || deps.quiet() || deps.blacklist().map(String).includes(gid)) continue;
        const inventory = await deps.read();
        const selectedItemId = Number(config.firework_auto_item_id) || 0;
        const allowedIds = selectedItemId ? [selectedItemId].filter(id => [6001, 6002, 6011].includes(id)) : [6001, 6002];
        const items = (inventory.items || []).filter((item: any) => allowedIds.includes(Number(item.itemId))
            && Number(item.count) > Number(config.firework_auto_reserve || 0))
            .sort((a: any, b: any) => (Number(a.nearestExpireTime) || Infinity) - (Number(b.nearestExpireTime) || Infinity));
        const item = items[0];
        if (!item) break;
        try {
            await deps.budget().spend({ scope: 'firework', target: `${gid}:${item.itemId}`, costs: { firework: 1 },
                balances: { firework: Number(item.count) }, limits: { firework: Number(config.firework_auto_daily_limit || 0) },
                reserves: { firework: Number(config.firework_auto_reserve || 0) },
            }, () => deps.use(gid, String(item.itemId)));
            used++;
            deps.log(`已向好友 ${gid} 放置${item.name || '烟花'} ×1`);
        }
        catch (error: any) {
            if (error.code === 'AUTO_SPENDING_BLOCKED') break;
            throw error;
        }
    }
    return { used };
}
