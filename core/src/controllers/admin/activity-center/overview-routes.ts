import type { ActivityRouteContext } from './types';

export function mountActivityOverviewRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/activities', 'getActivityDirectorySnapshot');
    mountGet('/api/activity-center/ranch-activities', 'getRanchActivityDirectorySnapshot');
    mountGet('/api/activity-center/snapshot', 'getActivityCenterSnapshot');
    app.get('/api/activity-center/group', withAccount((accountId, req) => {
        const groupId = String(req.query.groupId || '').trim();
        const sceneId = Number(req.query.scene || 1) === 2 ? 2 : 1;
        return ctx.provider.getActivityGroupDetail(accountId, groupId, sceneId);
    }));
}
