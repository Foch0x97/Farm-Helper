import { mountTravelActivityRoutes } from './travel-routes';
import type { Application } from 'express';
import type { AdminContext } from '../context';
import { createActivityRouteContext } from './context';
import { mountActivityOverviewRoutes } from './overview-routes';
import { mountQingMeiActivityRoutes } from './qingmei-routes';
import { mountStellarActivityRoutes } from './stellar-routes';

function mountActivityCenterRoutes(app: Application, ctx: AdminContext): void {
    const routes = createActivityRouteContext(app, ctx);
    mountActivityOverviewRoutes(routes);
    mountStellarActivityRoutes(routes);
    mountQingMeiActivityRoutes(routes);
    mountTravelActivityRoutes(routes);
}

module.exports = { mountActivityCenterRoutes };
