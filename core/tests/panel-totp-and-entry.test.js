const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-totp-entry-'));
process.env.FARM_DATA_DIR = path.join(dir, 'data');
process.env.FARM_RUNTIME_DIR = path.join(dir, 'runtime');
process.env.FARM_ADMIN_INITIAL_PASSWORD = 'AdminPassword!123';
delete process.env.FARM_ADMIN_TOTP_SECRET;
delete process.env.FARM_DISABLE_ADMIN_ENTRY;
delete process.env.FARM_PANEL_KEY_FILE;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { encodeQrMatrix, renderQrSvg } = require('../dist/utils/qr-svg');
const { generateTotpCode, buildOtpAuthUri } = require('../dist/models/panel-totp');
const { validateAdminEntryPath, normalizeAdminEntryPath } = require('../dist/models/admin-entry');
const { panelUsers } = require('../dist/models/panel-users');
const { getAccounts } = require('../dist/models/store/accounts');
const logger = require('../dist/services/logger');
const originalLogger = logger.createModuleLogger;
logger.createModuleLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });
const { mountAuthRoutes } = require('../dist/controllers/admin/auth-routes');
logger.createModuleLogger = originalLogger;

test('QR SVG generator produces valid ISO 18004 finder patterns for otpauth URIs', () => {
    const uri = buildOtpAuthUri('alice_test', 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
    const matrix = encodeQrMatrix(uri);
    const size = matrix.length;
    assert.ok(size >= 29 && (size - 17) % 4 === 0, `unexpected QR size ${size}`);
    // Top-left 7x7 finder pattern outer border is dark, inner ring is light, 3x3 center is dark
    for (let i = 0; i < 7; i++) {
        assert.equal(matrix[0][i], true);
        assert.equal(matrix[6][i], true);
        assert.equal(matrix[i][0], true);
        assert.equal(matrix[i][6], true);
    }
    assert.equal(matrix[1][1], false);
    assert.equal(matrix[3][3], true);
    // Dark module at (size - 8, 8)
    assert.equal(matrix[size - 8][8], true);

    const svg = renderQrSvg(uri);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(svg.includes('<path fill="#111827" d="'));
    assert.ok(svg.endsWith('</svg>'));
});

test('admin entry path validation blocks reserved routes and invalid slugs', () => {
    assert.equal(normalizeAdminEntryPath(' /My-Admin_Gate/ '), 'my-admin_gate');
    assert.equal(validateAdminEntryPath('login').ok, false);
    assert.equal(validateAdminEntryPath('settings').ok, false);
    assert.equal(validateAdminEntryPath('api').ok, false);
    assert.equal(validateAdminEntryPath('ab').ok, false);
    assert.equal(validateAdminEntryPath('bad/path').ok, false);
    const valid = validateAdminEntryPath('Admin-Gate_99');
    assert.equal(valid.ok, true);
    assert.equal(valid.path, 'admin-gate_99');
});

test('dual-role 6-digit TOTP 2FA and toggleable admin login entry work end-to-end', async t => {
    const app = express();
    app.use(express.json());
    const ctx = { tokens: new Set(), io: null, provider: { getAccounts } };
    mountAuthRoutes(app, ctx);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));

    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (url, method = 'GET', body, token) => fetch(`${base}${url}`, {
        method,
        headers: {
            'content-type': 'application/json',
            ...(token ? { 'x-admin-token': token } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // 1. Admin logs in normally before entry path or 2FA is enabled
    const adminLogin1 = await (await call('/api/login', 'POST', {
        username: 'admin',
        password: 'AdminPassword!123',
    })).json();
    assert.equal(adminLogin1.ok, true);
    const adminToken = adminLogin1.data.token;

    // 2. Admin configures dedicated entry path
    const entrySaved = await (await call('/api/admin/login-entry', 'POST', {
        enabled: true,
        path: 'gate-2026-alpha',
    }, adminToken)).json();
    assert.equal(entrySaved.ok, true);
    assert.equal(entrySaved.data.enabled, true);
    assert.equal(entrySaved.data.path, 'gate-2026-alpha');

    // Public check never leaks path, only boolean match
    const checkWrong = await (await call('/api/login-entry/check?entry=wrong-gate')).json();
    assert.deepEqual(checkWrong, { ok: true, data: { isAdminEntry: false } });
    const checkRight = await (await call('/api/login-entry/check?entry=gate-2026-alpha')).json();
    assert.deepEqual(checkRight, { ok: true, data: { isAdminEntry: true } });

    // Admin login on normal /login (without adminEntry) is rejected with generic invalid_credentials
    const rejectedNormal = await call('/api/login', 'POST', {
        username: 'admin',
        password: 'AdminPassword!123',
    });
    assert.equal(rejectedNormal.status, 401);
    const rejectedNormalBody = await rejectedNormal.json();
    assert.equal(rejectedNormalBody.errorType, 'invalid_credentials');

    // Admin login via dedicated entry succeeds
    const acceptedEntry = await (await call('/api/login', 'POST', {
        username: 'admin',
        password: 'AdminPassword!123',
        adminEntry: 'gate-2026-alpha',
    })).json();
    assert.equal(acceptedEntry.ok, true);

    // 3. Create an ordinary user and test ordinary user login still works on normal /login
    const member = panelUsers.create({ username: 'totp_member', password: 'UserPass!123', accountLimit: 2 });
    const memberLogin1 = await (await call('/api/login', 'POST', {
        username: 'totp_member',
        password: 'UserPass!123',
    })).json();
    assert.equal(memberLogin1.ok, true);
    const memberToken = memberLogin1.data.token;

    // Ordinary user CANNOT view or modify admin login entry
    assert.equal((await call('/api/admin/login-entry', 'GET', undefined, memberToken)).status, 403);
    assert.equal((await call('/api/admin/login-entry', 'POST', { enabled: false }, memberToken)).status, 403);

    const olderMemberLogin = await (await call('/api/login', 'POST', {
        username: 'totp_member',
        password: 'UserPass!123',
    })).json();
    assert.equal(olderMemberLogin.ok, true);
    const [registration] = panelUsers.createVouchers({ type: 'registration', amount: 1, count: 1 });
    const register = (username, password) => call('/api/register', 'POST', { username, password, code: registration.code });
    assert.equal((await register(' TOTP_MEMBER ', 'Registration!53')).status, 409);
    assert.equal((await register(' AdMin ', 'Registration!53')).status, 400);
    assert.equal((await register('first_registration', '123456')).status, 400);
    const registered = await register('First_Registration', 'Registration!53');
    assert.equal(registered.status, 201);
    const otherToken = (await registered.json()).data.token;

    // Start a new login rate-limit window after the registration checks.
    const attemptsFile = path.join(process.env.FARM_DATA_DIR, 'login-attempts.json');
    fs.unlinkSync(attemptsFile);

    // 4. Ordinary user enables 6-digit TOTP 2FA
    const setupRes = await (await call('/api/user/totp/setup', 'POST', {}, memberToken)).json();
    assert.equal(setupRes.ok, true);
    assert.match(setupRes.data.secret, /^[A-Z2-7]{32}$/);
    assert.ok(setupRes.data.qrSvg.startsWith('<svg '));

    // Secret must be encrypted at rest in panel.sqlite
    const sqliteRaw = fs.readFileSync(path.join(process.env.FARM_DATA_DIR, 'panel.sqlite'));
    assert.equal(sqliteRaw.includes(setupRes.data.secret), false);

    // Wrong password rejected when enabling
    const now = Date.now();
    const firstCode = generateTotpCode(setupRes.data.secret, now - 30_000);
    const badPwdRes = await call('/api/user/totp/enable', 'POST', {
        password: 'WrongPassword!',
        code: firstCode,
    }, memberToken);
    assert.equal(badPwdRes.status, 400);

    // Correct password + valid 6-digit code enables TOTP
    const enableRes = await (await call('/api/user/totp/enable', 'POST', {
        password: 'UserPass!123',
        code: firstCode,
    }, memberToken)).json();
    assert.equal(enableRes.ok, true);
    assert.equal(enableRes.data.enabled, true);
    assert.equal((await call('/api/user/me', 'GET', undefined, olderMemberLogin.data.token)).status, 401);
    assert.equal((await call('/api/user/me', 'GET', undefined, memberToken)).status, 200);
    const otherStatus = await (await call('/api/user/totp', 'GET', undefined, otherToken)).json();
    assert.equal(otherStatus.data.enabled, false);

    // Admin user list shows totpEnabled: true for member
    const usersList = await (await call('/api/admin/users', 'GET', undefined, adminToken)).json();
    const listedMember = usersList.data.find(u => u.id === member.id);
    assert.equal(listedMember.totpEnabled, true);

    // Ordinary user login without TOTP now requires totp_required
    const needTotp = await call('/api/login', 'POST', {
        username: 'totp_member',
        password: 'UserPass!123',
    });
    assert.equal(needTotp.status, 401);
    assert.equal((await needTotp.json()).errorType, 'totp_required');

    // Ordinary user login with fresh 6-digit TOTP succeeds, and immediate replay is rejected
    const loginCode = generateTotpCode(setupRes.data.secret, now);
    const memberLogin2 = await (await call('/api/login', 'POST', {
        username: 'totp_member',
        password: 'UserPass!123',
        totp: loginCode,
    })).json();
    assert.equal(memberLogin2.ok, true);
    assert.equal(memberLogin2.data.role, 'user');

    const replayLogin = await call('/api/login', 'POST', {
        username: 'totp_member',
        password: 'UserPass!123',
        totp: loginCode,
    });
    assert.equal(replayLogin.status, 401);
    assert.equal((await replayLogin.json()).errorType, 'totp_required');

    // 5. Ordinary user CANNOT reset another user's 2FA
    assert.equal((await call(`/api/admin/users/${member.id}/reset-totp`, 'POST', {}, memberToken)).status, 403);

    // Self-service changes require the current password and cannot target another user.
    const change = (body, token = memberToken) => call('/api/user/credentials', 'POST', body, token);
    assert.equal((await change({ oldPassword: 'wrong', newUsername: 'totp_renamed' })).status, 400);
    assert.equal((await change({ oldPassword: 'UserPass!123', newUsername: 'admin' })).status, 400);
    assert.equal((await change({ oldPassword: 'UserPass!123', newUsername: 'totp_renamed', userId: 'other' })).status, 400);
    assert.equal((await change({ oldPassword: 'AdminPassword!123', newUsername: 'admin_renamed' }, adminToken)).status, 403);
    assert.equal((await call('/api/admin/credentials', 'POST', { oldPassword: 'AdminPassword!123', newUsername: 'x-admin' }, memberToken)).status, 401);

    const renamed = await change({ oldPassword: 'UserPass!123', newUsername: 'totp_renamed' });
    assert.equal(renamed.status, 200);
    assert.equal(panelUsers.get(member.id).username, 'totp_renamed');
    assert.equal((await call('/api/user/me', 'GET', undefined, otherToken)).status, 200);
    assert.equal((await call('/api/user/me', 'GET', undefined, memberToken)).status, 401);
    assert.equal((await call('/api/user/me', 'GET', undefined, memberLogin2.data.token)).status, 401);
    assert.equal((await call('/api/user/me', 'GET', undefined, adminToken)).status, 200);
    const renamedLogin = await call('/api/login', 'POST', {
        username: 'totp_renamed',
        password: 'UserPass!123',
    });
    assert.equal((await renamedLogin.json()).errorType, 'totp_required');

    // Admin CAN reset ordinary user's 2FA (and revokes old sessions)
    const resetRes = await (await call(`/api/admin/users/${member.id}/reset-totp`, 'POST', {}, adminToken)).json();
    assert.equal(resetRes.ok, true);
    assert.equal(resetRes.data.reset, true);
    assert.equal((await call('/api/user/me', 'GET', undefined, memberLogin2.data.token)).status, 401);

    // Ordinary user can now log in again without TOTP
    const memberLogin3 = await (await call('/api/login', 'POST', {
        username: 'totp_renamed',
        password: 'UserPass!123',
    })).json();
    assert.equal(memberLogin3.ok, true);
    assert.equal((await change({ oldPassword: 'UserPass!123', newPassword: 'ReplacementPass!4' }, memberLogin3.data.token)).status, 200);
    assert.equal(panelUsers.authenticate('totp_renamed', 'UserPass!123'), null);
    assert.equal(panelUsers.authenticate('totp_renamed', 'ReplacementPass!4').user.id, member.id);

    // 6. Admin enables and disables own 6-digit TOTP 2FA (reset per-IP test window cleanly)
    if (fs.existsSync(attemptsFile)) fs.unlinkSync(attemptsFile);
    const adminNow = Date.now();
    const adminSetup = await (await call('/api/user/totp/setup', 'POST', {}, adminToken)).json();
    assert.equal(adminSetup.ok, true);
    const adminEnableCode = generateTotpCode(adminSetup.data.secret, adminNow - 30_000);
    const adminEnable = await (await call('/api/user/totp/enable', 'POST', {
        password: 'AdminPassword!123',
        code: adminEnableCode,
    }, adminToken)).json();
    assert.equal(adminEnable.ok, true);
    assert.equal(adminEnable.data.enabled, true);
    assert.equal((await call('/api/user/me', 'GET', undefined, acceptedEntry.data.token)).status, 401);
    assert.equal((await call('/api/user/me', 'GET', undefined, adminToken)).status, 200);
    assert.equal((await call('/api/user/me', 'GET', undefined, otherToken)).status, 200);

    const adminNeedTotp = await call('/api/login', 'POST', {
        username: 'admin',
        password: 'AdminPassword!123',
        adminEntry: 'gate-2026-alpha',
    });
    assert.equal(adminNeedTotp.status, 401);
    assert.equal((await adminNeedTotp.json()).errorType, 'totp_required');

    const adminLoginCode = generateTotpCode(adminSetup.data.secret, adminNow);
    const adminLoginWithTotp = await (await call('/api/login', 'POST', {
        username: 'admin',
        password: 'AdminPassword!123',
        adminEntry: 'gate-2026-alpha',
        totp: adminLoginCode,
    })).json();
    assert.equal(adminLoginWithTotp.ok, true);

    const adminDisableCode = generateTotpCode(adminSetup.data.secret, adminNow + 30_000);
    const adminDisable = await (await call('/api/user/totp/disable', 'POST', {
        password: 'AdminPassword!123',
        code: adminDisableCode,
    }, adminToken)).json();
    assert.equal(adminDisable.ok, true);
    assert.equal(adminDisable.data.enabled, false);

    // 7. Admin disables dedicated entry path -> normal /login accepts admin again
    const entryOff = await (await call('/api/admin/login-entry', 'POST', {
        enabled: false,
    }, adminToken)).json();
    assert.equal(entryOff.ok, true);
    assert.equal(entryOff.data.enabled, false);

    const adminLoginAfterDisable = await (await call('/api/login', 'POST', {
        username: 'admin',
        password: 'AdminPassword!123',
    })).json();
    assert.equal(adminLoginAfterDisable.ok, true);
    const reopened = await call('/api/admin/login-entry', 'POST', { enabled: true, path: 'gate-2026-alpha' }, adminToken);
    assert.equal(reopened.status, 200);
    const adminChanged = await (await call('/api/admin/credentials', 'POST', {
        oldPassword: 'AdminPassword!123',
        newUsername: 'admin_updated',
    }, adminToken)).json();
    assert.equal(adminChanged.ok, true);
    assert.equal(adminChanged.loginPath, '/gate-2026-alpha');
    assert.equal((await call('/api/user/me', 'GET', undefined, adminToken)).status, 401);

    const ownSetup = await (await call('/api/user/totp/setup', 'POST', {}, otherToken)).json();
    assert.equal(ownSetup.ok, true);
    const otherNow = Date.now();
    const ownEnable = await call('/api/user/totp/enable', 'POST', {
        password: 'Registration!53',
        code: generateTotpCode(ownSetup.data.secret, otherNow - 30_000),
    }, otherToken);
    assert.equal((await ownEnable.json()).data.enabled, true);
    const ownDisableCode = generateTotpCode(ownSetup.data.secret, otherNow);
    assert.equal((await call('/api/user/totp/disable', 'POST', { password: 'WrongPassword!', code: ownDisableCode }, otherToken)).status, 400);
    const ownDisable = await call('/api/user/totp/disable', 'POST', {
        password: 'Registration!53',
        code: ownDisableCode,
    }, otherToken);
    assert.equal((await ownDisable.json()).data.enabled, false);

    fs.unlinkSync(attemptsFile);
    for (let i = 0; i < 10; i++) {
        const denied = await change({ oldPassword: 'WrongPassword!', newUsername: 'other_new' }, otherToken);
        assert.equal(denied.status, 400);
    }
    assert.equal((await change({ oldPassword: 'Registration!53', newUsername: 'other_new' }, otherToken)).status, 429);
    assert.equal((await call('/api/user/me', 'GET', undefined, otherToken)).status, 200);
});
