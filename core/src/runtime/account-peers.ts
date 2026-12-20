/** 只把同一面板用户的在线游戏角色标识交给该用户的 Worker。 */
export function onlineTravelPeerGids(accountId: string, accounts: any[], workers: Record<string, any>): string[] {
    const current = accounts.find(row => String(row.id) === String(accountId));
    if (!current) return [];
    const owner = current.ownerId || 'admin';
    return [...new Set<string>(accounts.filter(row => String(row.id) !== String(accountId)
        && (row.ownerId || 'admin') === owner && workers[row.id]?.status?.connection?.connected === true)
        .map(row => String(workers[row.id]?.status?.status?.gid || row.gameGid || ''))
        .filter(gid => /^[1-9]\d{4,19}$/.test(gid)))];
}
