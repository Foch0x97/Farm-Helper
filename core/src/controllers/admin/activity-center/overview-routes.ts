import type { ActivityRouteContext } from './types';

export function mountActivityOverviewRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity-center/activities', 'getActivityDirectorySnapshot');
    mountGet('/api/activity-center/ranch-activities', 'getRanchActivityDirectorySnapshot');
    mountGet('/api/activity-center/restaurant-activities', 'getRestaurantActivityDirectorySnapshot');
    mountGet('/api/activity-center/snapshot', 'getActivityCenterSnapshot');
    app.get('/api/activity-center/group', withAccount((accountId, req) => {
        const groupId = String(req.query.groupId || '').trim();
        const rawScene = Number(req.query.scene || 1);
        const sceneId = rawScene === 3 ? 3 : rawScene === 2 ? 2 : 1;
        return ctx.provider.getActivityGroupDetail(accountId, groupId, sceneId);
    }));
    app.get('/api/activity-center/annual-report', withAccount((accountId, req) => {
        const force = req.query.force === '1' || req.query.force === 'true';
        return ctx.provider.getAnnualReportStatus(accountId, force);
    }));
}
