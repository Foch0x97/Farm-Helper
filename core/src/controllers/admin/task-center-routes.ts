import type { Application } from 'express';
import type { AdminContext } from './context';
import { getTaskCenter, reviewTask } from '../../services/task-center';

const { getAccId, handleApiError } = require('./middleware');

export function mountTaskCenterRoutes(app: Application, ctx: AdminContext): void {
    app.get('/api/task-center', async (req, res) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: '请选择账号' });
        try {
            const data = await getTaskCenter(id, accountId => ctx.provider.getSchedulerStatus(accountId));
            return res.json({ ok: true, data });
        } catch (error) { handleApiError(res, error); }
    });

    app.post('/api/task-center/review', (req, res) => {
        const id = getAccId(ctx, req);
        if (!id) return res.status(400).json({ ok: false, error: '请选择账号' });
        try {
            if (req.body?.kind === 'automatic-spending') require('../../services/automatic-spending').reviewAutomaticSpending(id, String(req.body?.id || ''));
            else reviewTask(id, req.body?.id);
            return res.json({ ok: true });
        } catch (error) { handleApiError(res, error); }
    });
}
