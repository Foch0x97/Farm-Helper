import type { NextFunction, Request, Response } from 'express';
import type { AdminContext } from './context';
import { ADMIN_OWNER_ID } from '../../models/panel-users';
import { getPanelUserSession } from './panel-user-sessions';
import { canUseGamePlatform } from '../../config/game-platforms';
export {};

const crypto = require('node:crypto');
const store = require('../../models/store');
const { normalizeAccountRef, resolveAccountId } = require('../../services/account-resolver');

interface AuthenticatedRequest extends Request {
    adminToken?: string;
    panelUser?: NonNullable<ReturnType<typeof getPanelUserSession>>;
}

function getClientIp(req: Request): string {
    const address = req.ip || (req as any).connection?.remoteAddress || req.socket?.remoteAddress;
    return String(address || 'unknown').replace(/^::ffff:/, '');
}

const issueToken = (): string => crypto.randomBytes(24).toString('hex');

function createAuthRequired(ctx: AdminContext) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
        const token = String(req.headers['x-admin-token'] || '');
        if (!token || !ctx.tokens.has(token)) {
            res.status(401).json({ ok: false, error: 'Unauthorized' });
            return;
        }
        req.adminToken = token;
        next();
    };
}

function panelActorId(req: Request): string {
    return (req as AuthenticatedRequest).panelUser?.id ?? ADMIN_OWNER_ID;
}

function getOwnedAccounts(ctx: AdminContext, req: Request): any[] {
    return getAccountList(ctx).filter(account => (account.ownerId || ADMIN_OWNER_ID) === panelActorId(req));
}

function userOwnsAccount(ctx: AdminContext, userId: string, accountId: string): boolean {
    return !!accountId && getAccountList(ctx).some(account => String(account.id) === accountId
        && (account.ownerId || ADMIN_OWNER_ID) === userId);
}

const userAccountReads = new Set([
    '/friends/rankings',
    '/friends/management',
    '/task-center',
    '/activity-center/travel',
    '/activity-center/travel/trip',
    '/activity-center/travel/memory',
    '/activity-center/travel/invites',
    '/activity-center/travel/map',
    '/activity-center/travel/diaries',
    '/activity-center/travel/pass',
    '/activity-center/travel/card/holders',
    '/activity-center/travel/card/inbox',
    '/activity-center/winter-wish',
    '/activity-center/season',
    '/activity-center/stellar',
    '/activity-center/shop',
    '/activity-center/solar-terms',
    '/close-friend',
    '/rare-shop',
    '/decor-state',
    '/pet-shop',
    '/pet-decor',
    '/steal-blacklist',
    '/plant-blacklist',
    '/account-ledger', '/status', '/diamond', '/lands', '/bag', '/bag/seeds', '/seeds', '/daily-gifts', '/settings', '/settings/strategy-template',
    '/pets', '/pets/protect-logs', '/dog/skill-gifts', '/collections', '/illustrated', '/farm/interaction-items',
    '/friends', '/friends/cache', '/interact-records', '/friend-interaction-items', '/friend-blacklist', '/friend-known-gids',
    '/ranch', '/ranch-friend-blacklist', '/restaurant/page',
    '/restaurant/decor-hub/state', '/restaurant/decor-hub/plaza',
    '/solar-calendar', '/farm-shops', '/props-shop', '/game-mall', '/mystery-shop',
    '/activity-center/activities', '/activity-center/ranch-activities', '/activity-center/restaurant-activities', '/activity-center/snapshot', '/activity-center/group', '/activity-center/annual-report',
]);
const userAccountWrites = new Set([
    '/friends/rankings/careers',
    '/friends/management',
    '/task-center/review',
    '/activity-center/travel/pass/unlock',
    '/activity-center/travel/pass/claim',
    '/activity-center/travel/place',
    '/activity-center/travel/invite/send',
    '/activity-center/travel/initial/claim',
    '/activity-center/travel/letter/claim',
    '/activity-center/travel/settle/claim',
    '/activity-center/travel/food/buy',
    '/activity-center/travel/dog/withdraw',
    '/activity-center/travel/dog/deploy',
    '/activity-center/travel/card/unlock',
    '/activity-center/travel/card/gift',
    '/activity-center/travel/card/request',
    '/activity-center/travel/card/claim',
    '/activity-center/travel/card/agree',
    '/activity-center/travel/card/decline',
    '/activity-center/travel/card/mark-read',
    '/activity-center/travel/album/claim',
    '/activity-center/winter-wish/draw',
    '/activity-center/winter-wish/exchange',
    '/activity-center/winter-wish/share/daily',
    '/activity-center/winter-wish/share/share',
    '/activity-center/winter-wish/share/milestones',
    '/activity-center/winter-wish/share/logs',
    '/activity-center/winter-wish/share/resolve',
    '/activity-center/pass/claim',
    '/activity-center/constellation/light',
    '/activity-center/shop/exchange',
    '/close-friend/apply',
    '/close-friend/accept',
    '/close-friend/reject',
    '/close-friend/dissolve',
    '/close-friend/remark',
    '/close-friend/claim',
    '/rare-shop/purchase',
    '/rare-shop/refresh',
    '/decor-equip',
    '/shop-buy',
    '/steal-blacklist/toggle',
    '/plant-blacklist',
    '/plant-blacklist/batch',
    '/plant-blacklist/mode',
    '/settings/save', '/automation', '/farm/operate', '/farm/fertilize', '/farm/fertilize-all', '/farm/interaction-items/use-batch',
    '/fertilizer/buy', '/fertilizer/check-and-buy', '/bag/use', '/bag/sell', '/bag/lock', '/seeds/purchase',
    '/pets/deploy', '/pets/withdraw', '/pets/activate', '/pets/food/use', '/pets/auto-feed/run',
    '/dog/skill-gifts/claim', '/illustrated/claim', '/illustrated/clear-new',
    '/friends/clear-cache', '/friend-blacklist/toggle', '/friend-known-gids', '/friend-known-gids/remove',
    '/friend-known-gids/batch-add', '/friend-known-gids/batch-remove',
    '/ranch/illustrated/clear-new', '/ranch-friend-blacklist/toggle',
    '/restaurant/action', '/restaurant/events/claim',
    '/restaurant/decor-hub/select', '/restaurant/decor-hub/my-scheme', '/restaurant/decor-hub/personal-schemes', '/restaurant/decor-hub/plaza',
    '/farm-shops/purchase', '/props-shop/purchase', '/game-mall/purchase', '/mystery-shop/purchase', '/gift-code/redeem',
]);
const userGeneralReads = new Set([
    '/settings/system-config', '/settings/device-presets',
    '/game-reference',
    '/notifications/preview',
    '/user/notifications/channels',
    '/user/totp',
    '/close-friend/options',
    '/accounts', '/account-logs', '/settings/login-config', '/yyb-scan/config', '/auth/validate', '/user/me', '/user/vouchers', '/user/vouchers/free', '/user/notifications', '/ping',
    '/config/seeds', '/config/fruits', '/config/items', '/config/travel-catalog', '/analytics', '/ranch/automation-options', '/pets/skills', '/illustrated/mutations',
]);
const accountIndependentReads = new Set(['/accounts', '/auth/validate', '/user/me', '/user/totp', '/settings/system-config', '/settings/device-presets', '/settings/login-config']);

function createPanelAuth(ctx: AdminContext) {
    const adminAuth = createAuthRequired(ctx);
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
        const token = String(req.headers['x-admin-token'] || '');
        try {
            if (token && ctx.tokens.has(token)) {
                const ref = normalizeAccountRef(req.headers['x-account-id']);
                const ignoresAccount = (req.method === 'GET' && (accountIndependentReads.has(req.path) || req.path === '/admin/login-entry'))
                    || (req.method === 'POST' && (req.path === '/logout'
                        || req.path === '/admin/login-entry'
                        || req.path === '/user/totp/setup'
                        || req.path === '/user/totp/enable'
                        || req.path === '/user/totp/disable'));
                if (!ignoresAccount && ref && ref !== 'all' && !userOwnsAccount(ctx, ADMIN_OWNER_ID, resolveAccId(ctx, ref))) {
                    return res.status(403).json({ ok: false, error: '无权访问此账号' });
                }
                return adminAuth(req, res, next);
            }
            const user = getPanelUserSession(token);
            if (!user) return res.status(401).json({ ok: false, error: 'Unauthorized' });
            req.panelUser = user;
            if ((req.method === 'GET' && userGeneralReads.has(req.path))
                || (req.method === 'POST' && (req.path === '/logout' || req.path === '/user/vouchers/redeem'
                    || req.path === '/accounts' || req.path === '/settings/system-config' || req.path === '/settings/system-config/reset'
                    || req.path === '/user/totp/setup' || req.path === '/user/totp/enable' || req.path === '/user/totp/disable'
                    || req.path === '/user/credentials'
                    || req.path === '/user/notifications/read' || req.path === '/user/notifications/channels/test' || req.path === '/yyb-scan/config'
                    || req.path === '/yyb-scan/retry' || req.path === '/account/remark' || req.path === '/accounts/batch'
                    || req.path === '/settings/strategy-template/apply'
                    || /^\/user\/vouchers\/free\/[0-9a-f-]{36}\/claim$/.test(req.path)))) return next();
            if (req.method === 'PATCH' && (req.path === '/user/notifications/channels' || req.path === '/user/notifications/preferences' || req.path === '/user/notifications/pushplus')) return next();
            if (req.method === 'GET' && /^\/user\/notifications\/[a-f0-9-]{36}\/renewal$/.test(req.path)) return next();
            if (req.method === 'POST' && (req.path === '/qq-login/tasks' || /^\/qq-login\/tasks\/[a-f0-9]{64}\/(?:status|code|cancel)$/.test(req.path))) return next();
            if ((req.method === 'POST' && req.path === '/yyb-scan/tasks')
                || (req.method === 'GET' && /^\/yyb-scan\/tasks\/[a-f0-9]{64}\/(?:qr|status)$/.test(req.path))
                || (req.method === 'POST' && /^\/yyb-scan\/tasks\/[a-f0-9]{64}\/complete$/.test(req.path))
                || (req.method === 'DELETE' && /^\/yyb-scan\/tasks\/[a-f0-9]{64}$/.test(req.path))) return next();

            const action = req.method === 'POST' && /^\/accounts\/([1-9]\d*)\/(?:start|stop)$/.exec(req.path);
            const deleteAccount = req.method === 'DELETE' && /^\/accounts\/([1-9]\d*)$/.exec(req.path);
            const harvestLink = (req.method === 'GET' || req.method === 'PUT') && /^\/accounts\/([1-9]\d*)\/harvest-link$/.exec(req.path);
            const accountId = action ? action[1] : deleteAccount ? deleteAccount[1] : harvestLink ? harvestLink[1] : normalizeAccountRef(req.headers['x-account-id']);
            const queryId = req.query.accountId;
            const scopedLog = req.method === 'GET' && req.path === '/logs'
                && (queryId === undefined || queryId === accountId);
            const read = (req.method === 'GET' && (userAccountReads.has(req.path)
                || /^\/friend\/\d+\/lands$/.test(req.path)
                || /^\/restaurant\/decor-hub\/plaza\/[a-zA-Z0-9_-]+$/.test(req.path)))
                || (req.method === 'GET' && !!harvestLink);
            const ranchAction = req.method === 'POST' && /^\/ranch\/([A-Za-z-]+)(?:\/quote)?$/.exec(req.path);
            const write = (req.method === 'POST' && (userAccountWrites.has(req.path)
                || /^\/friend\/\d+\/(?:op|delete|interaction-items\/(?:use-batch|use-farm))$/.test(req.path)
                || /^\/restaurant\/decor-hub\/plaza\/[a-zA-Z0-9_-]+\/(?:favorite|use|report)$/.test(req.path)
                || (ranchAction && (ranchAction[1] === 'acknowledge' || require('../../services/ranch/contract').ACTIONS.includes(ranchAction[1])))
                || /^\/(?:solar-calendar|collections)\/[a-z-]+$/.test(req.path)
                || /^\/activity-center\/solar-terms\/[^/]+\/claim$/.test(req.path)))
                || (req.method === 'PUT' && (!!harvestLink || /^\/restaurant\/decor-hub\/plaza\/[a-zA-Z0-9_-]+$/.test(req.path)));
            const remove = req.method === 'DELETE'
                && (req.path === '/logs' || !!deleteAccount || req.path === '/plant-blacklist' || /^\/plant-blacklist\/\d+$/.test(req.path)
                    || /^\/restaurant\/decor-hub\/(?:plaza|personal-schemes)\/[a-zA-Z0-9_-]+$/.test(req.path));
            if ((action || scopedLog || read || write || remove) && userOwnsAccount(ctx, user.id, accountId)) {
                const account = getAccountList(ctx).find(entry => String(entry.id) === accountId);
                const requiresPlatformPermission = write || (action && req.path.endsWith('/start'))
                    || (remove && !deleteAccount && req.path !== '/logs');
                if (requiresPlatformPermission && !canUseGamePlatform(user, account?.platform))
                    return res.status(403).json({ ok: false, error: '管理员尚未允许此用户使用该平台' });
                return next();
            }
            return res.status(403).json({ ok: false, error: '无权访问此功能或账号' });
        } catch (error) {
            return handleApiError(res, error);
        }
    };
}

function getAccountList(ctx: AdminContext): any[] {
    try {
        if (ctx.provider && typeof ctx.provider.getAccounts === 'function') {
            const data = ctx.provider.getAccounts();
            if (Array.isArray(data?.accounts)) return data.accounts;
        }
    } catch {
        // Fall back to persistent storage.
    }
    const data = store.getAccounts ? store.getAccounts() : { accounts: [] };
    return Array.isArray(data.accounts) ? data.accounts : [];
}

const isSoftRuntimeError = (err: any): boolean => {
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    return ['账号未运行', '账号已离线', '账号未连接', '当前账号未连接', '连接未打开', '账号尚未登录', 'API Timeout'].includes(message);
};

function isGatewayProtocolError(err: any): boolean {
    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    return String(err?.name || '') === 'GatewayError'
        || typeof err?.errorMessage === 'string'
        || typeof err?.error_message === 'string'
        || /^(?:[\w-]+\.)+[\w-]+(?:\s+.*?)?\bcode=\d+(?:\s|$)/.test(message);
}

function getProtocolErrorMessage(err: any): string {
    const direct = String(err?.errorMessage || err?.error_message || '').trim();
    if (direct) return direct;

    const message = String(typeof err === 'string' ? err : err?.message || '').trim();
    if (!isGatewayProtocolError(err)) return '';
    return message.match(/\bcode=\d+\b\s*(.*)$/)?.[1]?.trim() || '';
}

function handleApiError(res: Response, err: any): void {
    const protocolMessage = getProtocolErrorMessage(err);
    const payload: any = {
        ok: false,
        error: protocolMessage || (typeof err === 'string' ? err : err?.message) || 'Unknown error',
    };
    if (protocolMessage) payload.errorMessage = protocolMessage;
    const errorCode = Number(err?.code);
    if (Number.isFinite(errorCode) && errorCode !== 0) payload.errorCode = errorCode;
    if (isSoftRuntimeError(err) || isGatewayProtocolError(err)) {
        res.json(payload);
        return;
    }
    if (err?.code === 'INVALID_CONFIG' || err?.code === 'INVALID_INPUT' || err?.code === 'INVALID_PUSHPLUS_TOKEN') {
        res.status(400).json(payload);
        return;
    }
    res.status(500).json(payload);
}

function resolveAccId(ctx: AdminContext, rawRef: any): string {
    const input = normalizeAccountRef(rawRef);
    if (!input) return '';
    if (ctx.provider && typeof ctx.provider.resolveAccountId === 'function') {
        const resolvedByProvider = normalizeAccountRef(ctx.provider.resolveAccountId(input));
        if (resolvedByProvider) return resolvedByProvider;
    }
    return resolveAccountId(getAccountList(ctx), input) || input;
}

function getAccId(ctx: AdminContext, req: Request): string {
    if ((req as AuthenticatedRequest).panelUser) return normalizeAccountRef(req.headers['x-account-id']);
    const ref = normalizeAccountRef(req.headers['x-account-id']);
    return ref === 'all' ? '' : resolveAccId(ctx, ref);
}

function buildKnownFriendGidSettings(accountId: string): {
    knownFriendGids: any[];
    knownFriendGidSyncCooldownSec: number;
    friendsListCacheTtlSec: number;
} {
    return {
        knownFriendGids: store.getKnownFriendGids(accountId),
        knownFriendGidSyncCooldownSec: store.getKnownFriendGidSyncCooldownSec(accountId),
        friendsListCacheTtlSec: store.getFriendsListCacheTtlSec(accountId),
    };
}

module.exports = {
    getClientIp,
    issueToken,
    createAuthRequired,
    createPanelAuth,
    userOwnsAccount,
    getAccountList,
    getOwnedAccounts,
    panelActorId,
    isSoftRuntimeError,
    isGatewayProtocolError,
    getProtocolErrorMessage,
    handleApiError,
    resolveAccId,
    getAccId,
    buildKnownFriendGidSettings,
};
