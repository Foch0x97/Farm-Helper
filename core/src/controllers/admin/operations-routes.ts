import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
import { mountTaskCenterRoutes } from './task-center-routes';
import { insertAudit, withPanelDatabase } from '../../models/panel-database';
const { getAccId, handleApiError, panelActorId, getClientIp } = require('./middleware');
const { getDataFile } = require('../../config/runtime-paths');
export function mountOperationsRoutes(app: Application, ctx: AdminContext) {
    const stopped=()=>!(ctx.provider.getAccounts().accounts||[]).some((a:any)=>a.running);
    app.get('/api/admin/resources',(_req,res)=>{try{res.json({ok:true,data:require('../../services/official-resources').resourceStatus()});}catch(error){handleApiError(res,error);}});
    app.post('/api/admin/resources/check',async(req,res)=>{try{res.json({ok:true,data:await require('../../services/official-resources').checkOfficialResources(req.body?.bundleVersion)});}catch(error){handleApiError(res,error);}});
    app.post('/api/admin/resources/install',async(req,res)=>{try{res.json({ok:true,data:await require('../../services/official-resources').installOfficialResources(req.body?.bundleVersion,req.body?.version,stopped)});}catch(error){handleApiError(res,error);}});
    app.post('/api/admin/resources/rollback',(req,res)=>{try{res.json({ok:true,data:require('../../services/official-resources').rollbackOfficialResources(stopped)});}catch(error){handleApiError(res,error);}});
    app.get('/api/admin/runtime',(_req,res)=>{
        try { const data=ctx.provider.getAccounts();res.json({ok:true,data:{preferences:require('../../models/runtime-preferences').readRuntimePreferences(),memory:process.memoryUsage(),uptime:process.uptime(),nodeVersion:process.version,runningAccounts:(data.accounts||[]).filter((a:any)=>a.running).length}}); }catch(error){handleApiError(res,error);}
    });
    app.patch('/api/admin/runtime',(req,res)=>{try{res.json({ok:true,data:require('../../models/runtime-preferences').saveRuntimePreferences(req.body)});}catch(error){res.status(400).json({ok:false,error:(error as Error).message});}});
    app.get('/api/game-reference', (_req, res) => {
        try { res.json({ok:true,data:require('../../services/game-reference').getGameReference()}); }
        catch(error) { handleApiError(res,error); }
    });
    app.get('/api/user/notifications/channels',(req,res)=>{
 try {
     const owner=panelActorId(req);
     const channels=require('../../models/personal-channels');
     if (owner === require('../../models/panel-users').ADMIN_OWNER_ID) {
         const configured = require('../../models/store').getOfflineReminder().channels;
         return res.json({ok:true,data:configured.filter((c:any)=>channels.PERSONAL_CHANNELS.includes(c.channel)).map((c:any)=>({channel:c.channel,enabled:c.enabled,configured:!!(c.token||c.endpoint),qrImages:c.qrImages===true,hasSecret:!!c.secret}))});
     }
     channels.migrateLegacyPersonalChannel(owner,require('../../models/panel-notifications').panelNotifications.getPushplusToken(owner));
     res.json({ok:true,data:channels.personalChannelSummary(owner)});
 }catch(error){handleApiError(res,error);}
 });
 app.patch('/api/user/notifications/channels',(req,res)=>{
 try {
     const owner = panelActorId(req);
     const personal = require('../../models/personal-channels');
     if (owner === require('../../models/panel-users').ADMIN_OWNER_ID) {
         // Keep old clients on the same canonical configuration; never revive the retired admin path.
         const store = require('../../models/store');
         const saved = store.getOfflineReminder();
         const incoming = req.body?.channels;
         if (!Array.isArray(incoming)) throw new Error('推送渠道配置无效');
         // Reuse the personal-provider validator, retaining canonical credentials for blank fields.
         const canonical = saved.channels.filter((c:any)=>personal.PERSONAL_CHANNELS.includes(c.channel)).map((c:any)=>({...c,endpoint:c.endpoint || (['wecombot','feishu'].includes(c.channel)?c.token:'')}));
         const channels = personal.normalizePersonalChannels(incoming,canonical);
         store.setOfflineReminder({channels:[...saved.channels.filter((c:any)=>!personal.PERSONAL_CHANNELS.includes(c.channel)),...channels]});
         return res.json({ok:true,data:channels.map((c:any)=>({channel:c.channel,enabled:c.enabled,configured:!!(c.token||c.endpoint),qrImages:c.qrImages===true,hasSecret:!!c.secret}))});
     }
     res.json({ok:true,data:personal.savePersonalChannels(owner,req.body?.channels)});
 }catch(error){res.status(400).json({ok:false,error:(error as Error).message});}
 });
    mountTaskCenterRoutes(app, ctx);
}
export function installOperationAudit(app: Application, ctx: AdminContext) {
    app.use('/api', (req: Request, res: Response, next: () => void) => {
        if (!['POST','PATCH','DELETE','PUT'].includes(req.method)) return next();
        const started = Date.now();
        const action = `${req.method} ${req.path.replace(/[a-f0-9]{64}/g, '[task]')}`.slice(0,160);
        const actor = panelActorId(req);
        const ip = getClientIp(req);
        // Never log request bodies, query strings, headers, session credentials or QR payloads.
        let outcome = 'unknown';
        const json = res.json.bind(res);
        res.json = ((body: any) => { outcome = body?.ok === false ? 'rejected' : 'accepted'; return json(body); }) as any;
        res.once('finish', () => {
            try { withPanelDatabase(getDataFile('panel-users.json'), db => insertAudit(db, {
                actor, action, target: getAccId(ctx, req) || '', at: started,
                details: JSON.stringify({ip,status:res.statusCode,outcome,durationMs:Date.now()-started}),
            })); } catch { /* Audit storage errors must not retry completed game actions. */ }
        });
        next();
    });
}
