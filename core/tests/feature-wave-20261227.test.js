const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { DEFAULT_ACCOUNT_CONFIG, normalizeAccountConfig } = require('../dist/models/store/shared-state');
const { getFriendPatrolPolicy } = require('../dist/services/friend/patrol-policy');
const { buildFriendVisitPlan } = require('../dist/services/friend/visit-plan');
const { runTravelAutomation } = require('../dist/services/travel-auto');
const { runWinterWishAutomation, resetWinterWishAutoState } = require('../dist/services/winter-wish-auto');
const { WxCredentialStageError, extractWxErrorDiagnostics } = require('../dist/services/wx-login/credentials');
const { verifyShineAction } = require('../dist/services/ranch/shine');

test('protobuf schema exposes updated winter wish, close friend, plant help, and ranch friend level fields', () => {
    const root = new protobuf.Root();
    root.loadSync(
        [
            'corepb.proto',
            'avatarframepb.proto',
            'weatherpb.proto',
            'friendpb.proto',
            'closefriendpb.proto',
            'plantpb.proto',
            'activitypb.proto',
        ].map(file => path.join(__dirname, '../src/proto', file)),
        { keepCase: true },
    );

    const gameFriend = root.lookupType('gamepb.friendpb.GameFriend');
    assert.equal(gameFriend.fields.big_farm_level.id, 25);

    const closeFriend = root.lookupType('gamepb.closefriendpb.CloseFriend');
    assert.equal(closeFriend.fields.remark.id, 5);
    assert.equal(closeFriend.fields.relation_level.id, 6);
    assert.equal(closeFriend.fields.privilege_setting.id, 15);
    assert.ok(root.lookupType('gamepb.closefriendpb.SetCloseFriendPrivilegeSettingRequest'));

    assert.ok(root.lookupType('gamepb.plantpb.CheckCanHelpRequest'));
    assert.ok(root.lookupType('gamepb.plantpb.CheckCanHelpReply'));
    assert.equal(root.lookupType('gamepb.plantpb.HarvestRequest').fields.mode.id, 6);
    assert.equal(root.lookupType('gamepb.plantpb.PlantRequest').fields.mode.id, 3);

    const operateReq = root.lookupType('gamepb.activitypb.WinterWishOperateRequest');
    const operateReply = root.lookupType('gamepb.activitypb.ActivityOperateReply');
    const shareReq = root.lookupType('gamepb.activitypb.ShareRewardShareReq');
    assert.equal(operateReq.fields.wish_do.id, 231);
    assert.equal(operateReq.fields.wish_get_history.id, 232);
    assert.equal(operateReply.fields.wish_do.id, 231);
    assert.equal(operateReply.fields.wish_get_history.id, 232);
    assert.equal(shareReq.fields.item_uid.id, 1);
    assert.equal(shareReq.fields.item_id.id, 2);
});

test('automation defaults and normalization cover gifts, close-friend Lv4 help, and winter wish budget', () => {
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.open_companion_gift, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.ranch_open_shiny_gift, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.friend_close_help_harvest, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.friend_close_help_plant, true);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.winter_wish_auto_claim, false);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.winter_wish_auto_draw, 0);

    const normalized = normalizeAccountConfig({
        automation: {
            open_companion_gift: false,
            ranch_open_shiny_gift: false,
            friend_close_help_harvest: false,
            friend_close_help_plant: true,
            winter_wish_auto_claim: true,
            winter_wish_auto_draw: 10,
            winter_wish_auto_max_tickets: 255,
            winter_wish_auto_reserve_tickets: 30,
            winter_wish_auto_exchange_id: '412',
            winter_wish_auto_reserve_stardust: 50,
        },
    });
    assert.equal(normalized.automation.open_companion_gift, false);
    assert.equal(normalized.automation.ranch_open_shiny_gift, false);
    assert.equal(normalized.automation.friend_close_help_harvest, false);
    assert.equal(normalized.automation.friend_close_help_plant, true);
    assert.equal(normalized.automation.winter_wish_auto_claim, true);
    assert.equal(normalized.automation.winter_wish_auto_draw, 10);
    assert.equal(normalized.automation.winter_wish_auto_max_tickets, 250);
    assert.equal(normalized.automation.winter_wish_auto_reserve_tickets, 30);
    assert.equal(normalized.automation.winter_wish_auto_exchange_id, '412');
    assert.equal(normalized.automation.winter_wish_auto_reserve_stardust, 50);
});

test('close-friend Lv4 help activates regular friend patrol and enters visit plan without steal/help flags', () => {
    const policy = getFriendPatrolPolicy({
        friend_help: false,
        friend_help_protect_dog_only: false,
        friend_steal: false,
        friend_bad: false,
        friend_close_help_harvest: true,
        friend_close_help_plant: false,
    });
    assert.equal(policy.regular, true);

    const plan = buildFriendVisitPlan({
        friends: [{ gid: 2001, name: '密友甲', level: 80, plant: null }],
        myGid: 1000,
        blacklist: new Set(),
        stealEnabled: false,
        helpEnabled: false,
        badEnabled: false,
        helpAllowedForAll: false,
        protectDogBypassEnabled: false,
        getDogState: () => 'none',
        badBudget: 0,
        maxBadOnlyVisits: 0,
        closeFriendHelp: new Map([[2001, { harvest: true, plant: true }]]),
    });
    assert.equal(plan.visits.length, 1);
    assert.equal(plan.closeHelpCount, 1);
    assert.equal(plan.visits[0].wantCloseHelpHarvest, true);
    assert.equal(plan.visits[0].wantCloseHelpPlant, true);
});

test('pet travel guest trip dispatches dog only even with empty food inventory and no buy permission', async () => {
    const placed = [];
    const bought = [];
    const summary = await runTravelAutomation(
        {
            travel_auto_enabled: true,
            travel_auto_depart: true,
            travel_auto_join: true,
            travel_auto_invite_uids: ['888888'],
            travel_auto_buy_food: false,
        },
        {
            getTravelTrip: async () => ({
                dogs: [{ id: '90031', name: '比熊犬', unlocked: true, state: 0, speedBonus: 15 }],
                foods: [{ id: '8010011', name: '香肠', unlocked: true, owned: 0, level: 1, placeMax: 9, travelMinutes: 240 }],
                toys: [],
                letters: [],
                trip: { remainingSec: 0 },
                wallet: { gold: 0 },
            }),
            getTravelInvites: async () => ({
                degraded: false,
                received: [{ uid: '888888', nickname: '好友A', state: 1, inviteCode: 'INV_CODE_1', durationMin: 240 }],
            }),
            buyTravelFood: async (...args) => { bought.push(args); },
            placeTravelItem: async payload => { placed.push(payload); return { ok: true }; },
            getServerTimeSec: () => 1_800_000_000,
            sleep: async () => {},
            skipLogStore: new Map(),
        },
    );
    assert.equal(summary.trip, 1);
    assert.equal(bought.length, 0);
    assert.equal(placed.length, 1);
    assert.deepEqual(placed[0], {
        dogId: '90031',
        companionUid: '888888',
        inviteCode: 'INV_CODE_1',
    });
});

test('winter wish automation obeys daily ticket budget, ticket reserve, and stardust reserve', async () => {
    resetWinterWishAutoState();
    const calls = [];
    let state = {
        active: true,
        wish: {
            ticketBalance: 25,
            stardustBalance: 120,
            dailyLimit: 50,
            dailyWishCount: 0,
            dailyRemaining: 50,
        },
        share: {
            canClaimDaily: true,
            canClaimMilestones: true,
        },
        shop: {
            goods: [{
                id: '412',
                name: '雪乡装饰',
                exchangeable: true,
                affordable: true,
                costs: [{ id: '1055', count: 80 }],
            }],
        },
    };
    const res = await runWinterWishAutomation(
        {
            winter_wish_auto_claim: true,
            winter_wish_auto_draw: 1,
            winter_wish_auto_max_tickets: 10,
            winter_wish_auto_reserve_tickets: 10,
            winter_wish_auto_exchange_id: '412',
            winter_wish_auto_reserve_stardust: 50, // 120 - 80 = 40 < 50 → must skip exchange!
        },
        {
            getWinterWishActivity: async () => state,
            operateWinterWishShare: async action => {
                calls.push(`share:${action}`);
                if (action === 'daily') state = { ...state, share: { ...state.share, canClaimDaily: false } };
                if (action === 'milestones') state = { ...state, share: { ...state.share, canClaimMilestones: false } };
                return { activity: state };
            },
            drawWinterWish: async count => {
                calls.push(`draw:${count}`);
                state = { ...state, wish: { ...state.wish, ticketBalance: state.wish.ticketBalance - count * 10 } };
                return { activity: state };
            },
            exchangeWinterWishGoods: async (id, count) => {
                calls.push(`exchange:${id}:${count}`);
                return { activity: state };
            },
            sleep: async () => {},
            log: () => {},
            logWarn: () => {},
        },
    );
    assert.equal(res.claimedDaily, true);
    assert.equal(res.claimedMilestones, true);
    assert.equal(res.drawnCount, 1);
    assert.equal(res.exchangedCount, 0);
    assert.deepEqual(calls, ['share:daily', 'share:milestones', 'draw:1']);

    // Second run on same day must stop drawing because daily budget 10 is exhausted
    const res2 = await runWinterWishAutomation(
        {
            winter_wish_auto_claim: false,
            winter_wish_auto_draw: 1,
            winter_wish_auto_max_tickets: 10,
            winter_wish_auto_reserve_tickets: 0,
            winter_wish_auto_exchange_id: '412',
            winter_wish_auto_reserve_stardust: 40, // 120 - 80 = 40 >= 40 → allowed!
        },
        {
            getWinterWishActivity: async () => state,
            operateWinterWishShare: async () => ({ activity: state }),
            drawWinterWish: async () => { calls.push('draw:unexpected'); return { activity: state }; },
            exchangeWinterWishGoods: async (id, count) => { calls.push(`exchange:${id}:${count}`); return { activity: state }; },
            sleep: async () => {},
            log: () => {},
            logWarn: () => {},
        },
    );
    assert.equal(res2.drawnCount, 0);
    assert.equal(res2.exchangedCount, 1);
    assert.equal(calls.includes('draw:unexpected'), false);
    assert.equal(calls.includes('exchange:412:1'), true);
});

test('giant shine gift claim verification checks itemId and uid consistency', () => {
    const plan = {
        marker: { slot: 1, count: 2, itemId: 77001, uid: '99901', animalId: 5001 },
        expectedRewards: [{ id: 300001, count: 2 }],
    };
    const validReply = {
        claimed_slot: { slot_index: 1, count: 2 },
        rewards: [{ id: 300001, count: 2 }],
        updated_panel: {
            entries: [{ slot_index: 1, item_id: 77001, item_uid: '99901', drop: { pending_count: 0 } }],
        },
    };
    assert.ok(verifyShineAction('shine-claim', validReply, plan));

    const mismatchedUidReply = {
        ...validReply,
        updated_panel: {
            entries: [{ slot_index: 1, item_id: 77001, item_uid: '88888', drop: { pending_count: 0 } }],
        },
    };
    assert.equal(verifyShineAction('shine-claim', mismatchedUidReply, plan), null);
});

test('WxCredentialStageError preserves stage and code diagnostics for login_buffer -101', () => {
    const err = new WxCredentialStageError('login_buffer rejected', 'login_buffer', -101);
    const diag = extractWxErrorDiagnostics(err);
    assert.equal(diag.stage, 'login_buffer');
    assert.equal(diag.code, -101);
});
