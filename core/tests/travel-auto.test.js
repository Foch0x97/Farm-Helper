const assert = require('node:assert/strict');
const test = require('node:test');

const {
    runTravelAutomation,
    rankTravelDogs,
    canTravel,
    canGuard,
    pickTripDog,
    travelWhiteList,
    pickTravelFood,
} = require('../dist/services/travel-auto');

const noopSleep = async () => {};
const { createAutomaticSpending } = require('../dist/services/automatic-spending');
const { setOnlineTravelPeers } = require('../dist/services/travel-auto');

test('自动同游只接受白名单，优先同用户在线账号且不消耗/补购食物；单宠出发按预算补购准确缺口并跨重启保留预算', async () => {
    let rows = [], state = baseTripState({
        foods: [{ id: '8010011', name: '测试食物', unlocked: true, owned: 1, level: 1, travelMinutes: 240, price: 10000,
            shop: { goodsId: '30001', price: 10000, currencyId: '1001', oneBuyCount: 99 } }],
    });
    const config = { travel_auto_enabled: true, travel_auto_join: true, travel_auto_invite_uids: ['10001', '10002'],
        travel_auto_food_count: 2,
        travel_auto_buy_food: true, travel_auto_buy_allow_gold: true, travel_auto_budget_enabled: true,
        travel_auto_limits: { 1001: 10000 }, travel_auto_reserves: { 1001: 10000 } };
    const createBudget = () => createAutomaticSpending({ read: () => structuredClone(rows), write: value => { rows = value; }, day: () => '2026-12-17' });
    const calls = [];
    let budget = createBudget();
    const deps = { sleep: noopSleep, log: () => {}, getTravelTrip: async () => state,
        getTravelInvites: async () => ({ received: [
            { uid: '99999', inviteCode: 'not-allowed', state: 1, durationMin: 480 },
            { uid: '10001', inviteCode: 'friend', state: 1, durationMin: 480 },
            { uid: '10002', inviteCode: 'online-peer', state: 1, durationMin: 480 },
        ] }),
        spend: (...args) => budget.spend(...args),
        buyTravelFood: async (id, count) => { calls.push(['buy', id, count]); state.foods[0].owned += count; return { ok: true }; },
        placeTravelItem: async body => { calls.push(['place', body]); return { ok: true }; },
    };
    setOnlineTravelPeers(['10002']);
    try {
        // 1) 同游做客：直接派宠物出发，不触发食物补购，也不传 foodId/foodCount
        const first = await runTravelAutomation(config, deps);
        assert.equal(first.trip, 1);
        assert.deepEqual(calls[0], ['place', { dogId: '90031', companionUid: '10002', inviteCode: 'online-peer' }]);

        // 2) 关闭自动同游后走单宠出发：缺 1 份食物按预算补购 1 份并出发
        const solo = await runTravelAutomation({ ...config, travel_auto_join: false }, deps);
        assert.equal(solo.trip, 1);
        assert.deepEqual(calls[1], ['buy', '30001', 1]);
        assert.equal(calls[2][1].companionUid, undefined);
        assert.equal(calls[2][1].foodCount, 2);

        // 3) 重启后单宠今日金币预算已满，不再购买或出发
        state.foods[0].owned = 1;
        budget = createBudget();
        await runTravelAutomation({ ...config, travel_auto_join: false }, deps);
        assert.equal(calls.length, 3, '重启后预算已满，不再购买或出发');
    } finally { setOnlineTravelPeers([]); }
});

test('自动补购回执成功但接口库存未到账时不出发', async () => {
    let placed = 0;
    const state = baseTripState();
    const result = await runTravelAutomation({ travel_auto_enabled: true, travel_auto_buy_food: true, travel_auto_buy_allow_gold: true }, {
        sleep: noopSleep, log: () => {}, getTravelTrip: async () => state,
        buyTravelFood: async () => ({ ok: true }), placeTravelItem: async () => { placed++; },
    });
    assert.equal(placed, 0);
    assert.ok(result.errors > 0);
});

function baseTripState(overrides = {}) {
    return {
        available: true,
        active: true,
        serverTime: 1796960000,
        settlePending: false,
        guardDogId: '',
        trip: { beginTime: 0, endTime: 0, remainingSec: 0, settlePending: false },
        dogs: [
            { id: '90031', name: '比熊犬', unlocked: true, state: 0, busy: false, resting: false, fatigued: false, guarding: false, speedBonus: 5 },
            { id: '90002', name: '牧羊犬', unlocked: true, state: 0, busy: false, resting: false, fatigued: false, guarding: false, speedBonus: 1 },
        ],
        foods: [
            {
                id: '8010011',
                name: '狗粮',
                unlocked: true,
                owned: 0,
                price: 10000,
                currency: '金币',
                level: 1,
                shop: { goodsId: '30001', currencyId: '1001', currency: '金币' },
            },
            {
                id: '8010012',
                name: '高级罐头',
                unlocked: true,
                owned: 0,
                price: 20,
                currency: '钻石',
                level: 2,
                shop: { goodsId: '30002', currencyId: '1004', currency: '钻石' },
            },
        ],
        toys: [
            { id: '70110001', name: '竹蜻蜓', count: 2, rarity: 2 },
        ],
        letters: [],
        wallet: { '1001': 50000, '1002': 0, '1004': 100 },
        invites: { inviteOpen: false, sent: [], received: [] },
        ...overrides,
    };
}

test('辅助筛选：宠物排序、白名单校验、食物币种门控', () => {
    const dogs = [
        { id: '90001', name: '普通犬', unlocked: true, state: 0, speedBonus: 1, guarding: false },
        { id: '90031', name: '比熊犬', unlocked: true, state: 0, speedBonus: 5, guarding: true },
        { id: '90003', name: '斑点狗', unlocked: false, state: 0, speedBonus: 10, guarding: false },
    ];
    assert.deepEqual(rankTravelDogs(dogs).map(d => d.id), ['90031', '90001']);
    assert.equal(canTravel(dogs[0]), true);
    assert.equal(canTravel(dogs[1]), false, '守护中的狗默认不能直接出发');
    assert.equal(canGuard(dogs[0], '90031'), true);
    assert.equal(canGuard(dogs[0], '90001'), false);

    assert.equal(pickTripDog(dogs, false).dog.id, '90001');
    assert.deepEqual(
        { id: pickTripDog(dogs, true).dog.id, needWithdraw: pickTripDog(dogs, true).needWithdraw },
        { id: '90031', needWithdraw: true },
    );

    assert.deepEqual(
        travelWhiteList([' 10001 ', 'abc', '012345', '10001', '99999999']),
        ['10001', '99999999'],
    );
    assert.deepEqual(travelWhiteList([]), []);

    const picked = pickTravelFood(
        baseTripState(),
        { travel_auto_buy_food: true, travel_auto_buy_allow_gold: true, travel_auto_buy_allow_diamond: false },
    );
    assert.equal(picked.id, '8010011', '禁止钻石时应只选金币食物');
});

test('总开关关闭时不发起任何协议请求', async () => {
    let called = 0;
    const res = await runTravelAutomation({ travel_auto_enabled: false }, {
        getTravelTrip: async () => { called++; return baseTripState(); },
        sleep: noopSleep,
    });
    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'disabled');
    assert.equal(called, 0);
});

test('账号的宠物优先顺序保留状态过滤与看护换岗，未配置沿用速度排序', () => {
    const dogs = baseTripState().dogs;
    assert.equal(pickTripDog(dogs, false, ['90002']).dog.id, '90002');
    assert.equal(pickTripDog(dogs, false).dog.id, '90031');
    for (const state of [2, 3, 4]) {
        const busyDogs = dogs.map(dog => dog.id === '90002' ? { ...dog, state } : dog);
        assert.equal(pickTripDog(busyDogs, true, ['90002']).dog.id, '90031');
    }
    const guardingDogs = dogs.map(dog => dog.id === '90002' ? { ...dog, guarding: true } : dog);
    assert.equal(pickTripDog(guardingDogs, false, ['90002']).dog.id, '90031');
    assert.equal(pickTripDog(guardingDogs, true, ['90002']).needWithdraw, true);
    assert.deepEqual(rankTravelDogs(dogs, ['missing', '90002', '90002', null]).map(dog => dog.id), ['90002', '90031']);
});

test('出游顺序的配置输入去重，不接受对象并保持账号数组独立', () => {
    const { normalizeTravelDogPriority } = require('../dist/config/travel-automation');
    const input = ['90002', 90031, '90002', {}, '-1', null];
    const first = normalizeTravelDogPriority(input);
    const second = normalizeTravelDogPriority(input);
    first.reverse();
    assert.deepEqual(second, ['90002', '90031']);
    assert.deepEqual(normalizeTravelDogPriority(true), []);
});

test('完整自动巡查：初始道具、来信、结算、战令、集卡奖励、收赠卡、换岗买粮出发与白名单邀请', async () => {
    const calls = [];
    let tripState = baseTripState({
        settlePending: true,
        guardDogId: '90031',
        dogs: [
            { id: '90031', name: '比熊犬', unlocked: true, state: 0, busy: false, resting: false, fatigued: false, guarding: true, speedBonus: 5 },
            { id: '90002', name: '牧羊犬', unlocked: true, state: 0, busy: false, resting: false, fatigued: false, guarding: false, speedBonus: 1 },
        ],
        letters: [{ state: 1, letterId: '5', dogName: '比熊犬' }],
    });
    let passClaimable = [1, 2];
    let albumRewards = [
        { id: 5, target: 5, state: 'claimed', claimed: true, item: { id: '1001', count: 1000, name: '金币' } },
        { id: 10, target: 10, state: 'claimable', claimed: false, item: { id: '1002', count: 50, name: '点券' } },
    ];
    let inbox = [
        { message: 'gift-msg-0001', kind: 1, uid: '12200001', nickname: '好友A', cardId: '70011001' },
        { message: 'ask-msg-0002', kind: 2, uid: '12200002', nickname: '好友B', cardId: '70011002' },
    ];

    const res = await runTravelAutomation({
        travel_auto_enabled: true,
        travel_auto_claim_initial: true,
        travel_auto_claim_letter: true,
        travel_auto_claim_settle: true,
        travel_auto_claim_pass: true,
        travel_auto_claim_album: true,
        travel_auto_activate_collection: true,
        travel_auto_claim_card: true,
        travel_auto_guard_swap: true,
        travel_auto_buy_food: true,
        travel_auto_buy_allow_gold: true,
        travel_auto_buy_allow_coupon: false,
        travel_auto_buy_allow_diamond: false,
        travel_auto_invite: true,
        travel_auto_invite_uids: ['12200001', '12200099'],
    }, {
        sleep: noopSleep,
        log: () => {},
        initialClaimState: { done: false },
        getTravelTrip: async () => tripState,
        getTravelMemory: async () => ({
            collection: { albumKnown: true, rewards: albumRewards },
        }),
        getTravelPass: async () => ({ claimable: passClaimable }),
        claimTravelInitialItem: async () => {
            calls.push('initial');
            return { ok: true, items: [{ id: '8010011', count: 1 }] };
        },
        claimTravelLetter: async () => {
            calls.push('letter');
            tripState = { ...tripState, letters: [] };
            return { ok: true, rewards: [{ id: '1005', count: 20 }] };
        },
        claimTravelSettle: async () => {
            calls.push('settle');
            tripState = { ...tripState, settlePending: false };
            return { ok: true, rewards: [{ id: '1001', count: 500 }] };
        },
        claimTravelPass: async () => {
            calls.push('pass');
            passClaimable = [];
            return { claimed: [1, 2], rewards: [{ id: '1001', count: 1000 }] };
        },
        claimTravelAlbumReward: async (rewardId) => {
            calls.push(`album:${rewardId}`);
            albumRewards = albumRewards.map(r => (r.target === rewardId ? { ...r, claimed: true, state: 'claimed' } : r));
            return { ok: true, rewards: [{ id: '1002', count: 50, name: '点券' }] };
        },
        getCollectionActivationCandidates: async () => ([
            { id: 9001, name: '三星堆青铜面具', starLevel: 0, expectedCosts: [{ itemId: 9001, count: 1 }] },
        ]),
        activateCollection: async (input) => {
            calls.push(`collect:${input.collectionId}`);
            return { ok: true };
        },
        getTravelCardInbox: async () => inbox,
        claimTravelCardGift: async (message) => {
            calls.push(`card:${message}`);
            inbox = inbox.filter(row => row.message !== message);
            return { ok: true, cardId: '70011001', name: '宽窄巷子' };
        },
        buyTravelFood: async (goodsId, count) => {
            calls.push(`buy:${goodsId}x${count}`);
            tripState = {
                ...tripState,
                foods: tripState.foods.map(f => (f.shop?.goodsId === goodsId ? { ...f, owned: 1 } : f)),
            };
            return { ok: true };
        },
        withdrawTravelDog: async () => {
            calls.push('withdraw');
            tripState = {
                ...tripState,
                guardDogId: '',
                dogs: tripState.dogs.map(d => ({ ...d, guarding: false })),
            };
            return { ok: true, dogId: '90031' };
        },
        placeTravelItem: async (input) => {
            calls.push(`place:${input.dogId}:${input.foodId}:${input.toyId}`);
            tripState = {
                ...tripState,
                trip: { beginTime: 1796960000, endTime: 1796974400, remainingSec: 14400 },
                dogs: tripState.dogs.map(d => (d.id === input.dogId ? { ...d, busy: true, state: 2 } : d)),
                invites: { inviteOpen: true, sent: [], received: [] },
            };
            return { ok: true };
        },
        deployTravelDog: async (dogId) => {
            calls.push(`deploy:${dogId}`);
            return { ok: true, dogId };
        },
        getTravelInvites: async () => ({
            degraded: false,
            sent: [
                { uid: '12200001', nickname: '好友A', state: 1, pending: false },
                { uid: '12200088', nickname: '陌生人', state: 1, pending: false },
            ],
            received: [],
        }),
        sendTravelInvite: async (uid) => {
            calls.push(`invite:${uid}`);
            return { ok: true, note: '已发' };
        },
    });

    assert.equal(res.skipped, false);
    assert.equal(res.initial, 1);
    assert.equal(res.letters, 1);
    assert.equal(res.settle, 1);
    assert.equal(res.pass, 1);
    assert.equal(res.albums, 1);
    assert.equal(res.collections, 1);
    assert.equal(res.cards, 1, '只收 kind=1 赠卡，不自动处理 kind=2 求卡');
    assert.equal(res.bought, 1);
    assert.equal(res.trip, 1);
    assert.equal(res.guard, 1);
    assert.equal(res.invited, 1);
    assert.equal(res.errors, 0);
    assert.deepEqual(calls, [
        'initial',
        'letter',
        'settle',
        'pass',
        'album:10',
        'collect:9001',
        'card:gift-msg-0001',
        'withdraw',
        'buy:30001x1',
        'place:90031:8010011:70110001',
        'deploy:90002',
        'invite:12200001',
    ]);
});

test('安全边界：白名单为空或邀请接口降级时绝不发邀请；换岗出发失败自动恢复原看护犬', async () => {
    const invited = [];
    const deployed = [];
    const travelingState = baseTripState({
        trip: { beginTime: 1796960000, endTime: 1796974400, remainingSec: 14400 },
        dogs: [{ id: '90031', name: '比熊犬', unlocked: true, state: 2, busy: true }],
        invites: { inviteOpen: true, sent: [], received: [] },
    });

    // 1) 白名单为空
    await runTravelAutomation({
        travel_auto_enabled: true,
        travel_auto_invite: true,
        travel_auto_invite_uids: [],
    }, {
        sleep: noopSleep,
        log: () => {},
        getTravelTrip: async () => travelingState,
        getTravelInvites: async () => ({ degraded: false, sent: [{ uid: '12200001', state: 1 }] }),
        sendTravelInvite: async (uid) => { invited.push(uid); return { ok: true }; },
    });
    assert.equal(invited.length, 0, '白名单为空绝不能发送邀请');

    // 2) 邀请列表降级
    await runTravelAutomation({
        travel_auto_enabled: true,
        travel_auto_invite: true,
        travel_auto_invite_uids: ['12200001'],
    }, {
        sleep: noopSleep,
        log: () => {},
        getTravelTrip: async () => travelingState,
        getTravelInvites: async () => ({ degraded: true, sent: [{ uid: '12200001', state: 1 }] }),
        sendTravelInvite: async (uid) => { invited.push(uid); return { ok: true }; },
    });
    assert.equal(invited.length, 0, '接口降级时必须跳过邀请');

    // 3) 换岗收回后出发失败 -> 恢复原看护犬
    let guardState = baseTripState({
        guardDogId: '90031',
        dogs: [
            { id: '90031', name: '比熊犬', unlocked: true, state: 0, guarding: true, speedBonus: 5 },
        ],
        foods: [{ id: '8010011', goodsId: '30001', name: '狗粮', unlocked: true, owned: 2, level: 1 }],
    });
    const res = await runTravelAutomation({
        travel_auto_enabled: true,
        travel_auto_guard_swap: true,
    }, {
        sleep: noopSleep,
        log: () => {},
        getTravelTrip: async () => guardState,
        withdrawTravelDog: async () => {
            guardState = { ...guardState, guardDogId: '', dogs: [{ ...guardState.dogs[0], guarding: false }] };
            return { ok: true, dogId: '90031' };
        },
        placeTravelItem: async () => { throw new Error('模拟出发被拒绝'); },
        deployTravelDog: async (dogId) => { deployed.push(dogId); return { ok: true, dogId }; },
    });
    assert.equal(res.trip, 0);
    assert.equal(res.errors, 1);
    assert.deepEqual(deployed, ['90031'], '出发失败必须恢复原看护犬');
});

test('川蜀纪行限时自动领取与宠物旅行自动巡查完全独立', async () => {
    let tripReads = 0;
    let passClaims = 0;

    // 1) 仅开启川蜀纪行自动领取，关闭宠物旅行：不读旅行行程，只领战令
    const onlyJourney = await runTravelAutomation({
        travel_auto_enabled: false,
        journey_auto_claim_pass: true,
    }, {
        sleep: noopSleep,
        log: () => {},
        getTravelTrip: async () => { tripReads++; return baseTripState(); },
        getTravelPass: async () => ({ claimable: [1] }),
        claimTravelPass: async () => { passClaims++; return { claimed: [1], rewards: [{ id: '1001', count: 500 }] }; },
    });
    assert.equal(onlyJourney.skipped, false);
    assert.equal(onlyJourney.pass, 1);
    assert.equal(tripReads, 0, '仅开启川蜀纪行时不应调用宠物旅行行程接口');
    assert.equal(passClaims, 1);

    // 2) 仅开启宠物旅行，显式关闭川蜀纪行：不领川蜀纪行战令
    passClaims = 0;
    const onlyPet = await runTravelAutomation({
        travel_auto_enabled: true,
        journey_auto_claim_pass: false,
        travel_auto_claim_pass: true,
    }, {
        sleep: noopSleep,
        log: () => {},
        getTravelTrip: async () => { tripReads++; return baseTripState(); },
        getTravelPass: async () => ({ claimable: [1] }),
        claimTravelPass: async () => { passClaims++; return { claimed: [1], rewards: [] }; },
    });
    assert.equal(onlyPet.skipped, false);
    assert.equal(onlyPet.pass, 0);
    assert.equal(tripReads, 1);
    assert.equal(passClaims, 0, '川蜀纪行关闭时宠物旅行巡查不应领取战令');
});

test('同游邀请在明确拒绝后继续，回执不明时停止本轮', async () => {
    const targets = ['12200001', '12200002', '12200003'];
    for (const code of ['TRAVEL_REJECTED', 'TIMEOUT']) {
        const attempted = [];
        const result = await runTravelAutomation({
            travel_auto_enabled: true,
            travel_auto_invite: true,
            travel_auto_invite_uids: targets,
        }, {
            sleep: noopSleep,
            log() {},
            getTravelTrip: async () => baseTripState({
                trip: { remainingSec: 14400 },
                dogs: [{ id: '90031', busy: true }],
                invites: { inviteOpen: true },
            }),
            getTravelInvites: async () => ({ sent: targets.map(uid => ({ uid, state: 1 })) }),
            sendTravelInvite: async uid => {
                attempted.push(uid);
                if (uid === targets[0]) throw Object.assign(new Error('模拟邀请失败'), { code });
                return { inviteCode: 'synthetic' };
            },
        });
        assert.deepEqual(attempted, code === 'TRAVEL_REJECTED' ? targets : targets.slice(0, 1));
        assert.equal(result.invited, code === 'TRAVEL_REJECTED' ? 2 : 0);
        assert.equal(result.errors, 1);
    }
});
