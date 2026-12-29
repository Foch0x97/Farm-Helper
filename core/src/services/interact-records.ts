/** 将 1.19 分离下发的访客资料按 GID 拼回事件，兼容旧版记录展示与 QQ 好友 GID 同步。 */
export function unpackInteractRecords(reply: any): any[] {
    if (!Array.isArray(reply?.events) || !reply.events.length) {
        return Array.isArray(reply?.records) ? reply.records : [];
    }

    const profiles = new Map<string, any>();
    for (const entry of reply.visitors || []) {
        if (entry?.profile) profiles.set(String(entry.gid), entry.profile);
    }

    // 新旧格式同时存在时只取一份；资料缺失时仍保留事件与 GID
    return reply.events.map((event: any) => {
        const profile = profiles.get(String(event.visitor_gid));
        const harvest = event.detail?.harvest;
        return {
            server_time: event.server_time,
            action_type: event.action_type,
            visitor_gid: event.visitor_gid,
            nick: profile?.nick,
            avatar_url: profile?.avatar_url,
            level: profile?.level,
            crop_id: harvest?.fruit_id,
            crop_count: harvest?.amount,
            times: event.detail?.interaction?.times,
        };
    });
}
