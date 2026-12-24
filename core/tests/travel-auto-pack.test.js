const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    normalizeTravelFoodStrategy,
    normalizeTravelFoodPriority,
    normalizeTravelFoodCount,
    normalizeTravelFoodShortage,
    normalizeTravelToyStrategy,
    normalizeTravelToyPriority,
    normalizeTravelToyReserve,
    normalizeTravelGuardProtectMin,
    getTravelCatalog,
} = require('../dist/config/travel-automation');

const {
    pickTripDog,
    pickTravelFood,
    pickTravelToy,
    runTravelAutomation,
} = require('../dist/services/travel-auto');

function makeCatalogFoods(overrides = {}) {
    const catalog = getTravelCatalog();
    return catalog.foods.map(f => ({
        id: f.id,
        name: f.name,
        level: f.level,
        unlockLevel: f.level,
        travelMinutes: f.travelMinutes,
        placeMax: f.placeMax,
        rarity: f.rarity,
        unlocked: true,
        owned: 0,
        currency: f.currency,
        shop: {
            goodsId: f.goodsId,
            currencyId: f.currencyId,
            currency: f.currency,
            price: f.price,
            oneBuyCount: f.oneBuyCount,
        },
        ...(overrides[f.id] || {}),
    }));
}

function makeCatalogToys(counts = {}) {
    const catalog = getTravelCatalog();
    return catalog.toys.map(t => ({
        id: t.id,
        name: t.name,
        rarity: t.rarity,
        count: counts[t.id] ?? 0,
    }));
}

test('travel-automation normalizers clamp bounds and catalog exposes official weights', () => {
    assert.equal(normalizeTravelFoodStrategy('smart'), 'smart');
    assert.equal(normalizeTravelFoodStrategy('invalid'), 'highest_level');
    assert.deepEqual(normalizeTravelFoodPriority(['8010011', 'bad', '8010011', '8010031']), ['8010011', '8010031']);
    assert.equal(normalizeTravelFoodCount(0), 1);
    assert.equal(normalizeTravelFoodCount(15), 9);
    assert.equal(normalizeTravelFoodCount(4), 4);
    assert.equal(normalizeTravelFoodShortage('downgrade'), 'downgrade');
    assert.equal(normalizeTravelFoodShortage('other'), 'strict');
    assert.equal(normalizeTravelToyStrategy('none'), 'none');
    assert.equal(normalizeTravelToyStrategy('unknown'), 'highest_rarity');
    assert.deepEqual(normalizeTravelToyPriority(['70110008', '70110008', 'x']), ['70110008']);
    assert.equal(normalizeTravelToyReserve(-5), 0);
    assert.equal(normalizeTravelToyReserve(120), 99);
    assert.equal(normalizeTravelGuardProtectMin(-1), 0);
    assert.equal(normalizeTravelGuardProtectMin(300), 180);

    const catalog = getTravelCatalog();
    assert.equal(catalog.foods.length, 10);
    assert.equal(catalog.toys.length, 5);
    assert.equal(catalog.dogs.length, 6);
    assert.equal(catalog.collections.length, 6);
    const sausage = catalog.foods.find(f => f.id === '8010011');
    assert.equal(sausage.cityWeights[0].cityId, '4010101');
    assert.equal(sausage.cityWeights[0].weight, 70);
    const special = catalog.toys.find(t => t.id === '70110000');
    assert.equal(special.isCollectionBoost, true);
});

test('pickTravelFood supports priority, gold_first, count, strict vs downgrade shortage, and companion floor', () => {
    const state = {
        wallet: { 1001: 500000, 1002: 0, 1004: 200 },
        foods: makeCatalogFoods({
            8010011: { owned: 2 }, // Lv1 宠物香肠 (金币)
            8010031: { owned: 1 }, // Lv3 大鸡腿 (金币)
            8010054: { owned: 5 }, // Lv5 回锅肉 (钻石)
        }),
    };

    // Priority order with strict shortage (buy off): 8010031 only owns 1 < 2 -> falls through to 8010011 (owns 2)
    const pStrict = pickTravelFood(state, {
        travel_auto_food_strategy: 'priority',
        travel_auto_food_priority: ['8010031', '8010011'],
        travel_auto_food_count: 2,
        travel_auto_food_shortage: 'strict',
        travel_auto_buy_food: false,
    });
    assert.equal(pStrict.id, '8010011');
    assert.equal(pStrict.tripFoodCount, 2);

    // Priority order with downgrade shortage: 8010031 owns 1 -> departs with 1 instead of skipping
    const pDowngrade = pickTravelFood(state, {
        travel_auto_food_strategy: 'priority',
        travel_auto_food_priority: ['8010031'],
        travel_auto_food_count: 3,
        travel_auto_food_shortage: 'downgrade',
        travel_auto_buy_food: false,
    });
    assert.equal(pDowngrade.id, '8010031');
    assert.equal(pDowngrade.tripFoodCount, 1);

    // gold_first never picks diamond food even when diamond food has higher level and stock
    const goldOnly = pickTravelFood(state, {
        travel_auto_food_strategy: 'gold_first',
        travel_auto_food_count: 1,
        travel_auto_buy_food: false,
    });
    assert.equal(goldOnly.id, '8010031');

    // Companion duration (720 min = 3 portions) overrides lower configured count (1)
    const companionPick = pickTravelFood(state, {
        travel_auto_food_strategy: 'priority',
        travel_auto_food_priority: ['8010011'],
        travel_auto_food_count: 1,
        travel_auto_food_shortage: 'downgrade',
        travel_auto_buy_food: true,
        travel_auto_buy_allow_gold: true,
    }, 720);
    assert.equal(companionPick.id, '8010011');
    assert.equal(companionPick.tripFoodCount, 3);
});

test('pickTravelFood smart mode targets unvisited / missing-card cities using 70:30 weights', () => {
    const catalog = getTravelCatalog();
    const allCardsExceptMianyang = catalog.cities
        .filter(c => c.id !== '4010401')
        .flatMap(c => c.cardIds);
    const visits = Object.fromEntries(catalog.cities.filter(c => !c.isHidden && c.id !== '4010401').map(c => [c.id, 3]));
    const state = {
        wallet: { 1001: 100000, 1002: 0, 1004: 0 },
        foods: makeCatalogFoods({
            8010011: { owned: 5 },
            8010041: { owned: 5 }, // 奶酪: 绵阳 +70 / 康定 +30
            8010051: { owned: 5 }, // 肉干: 稻城 +70 / 攀枝花 +30
        }),
    };

    const smartPick = pickTravelFood(state, {
        travel_auto_food_strategy: 'smart',
        travel_auto_food_count: 2,
    }, 0, { visits, ownedCardIds: allCardsExceptMianyang });
    assert.equal(smartPick.id, '8010041');
    assert.equal(smartPick.tripFoodCount, 2);

    // When all cities visited and all cards owned, falls back cleanly to highest unlocked available food (8010051)
    const allCards = catalog.cities.flatMap(c => c.cardIds);
    const allVisits = Object.fromEntries(catalog.cities.filter(c => !c.isHidden).map(c => [c.id, 5]));
    const completePick = pickTravelFood(state, {
        travel_auto_food_strategy: 'smart',
        travel_auto_food_count: 1,
    }, 0, { visits: allVisits, ownedCardIds: allCards });
    assert.equal(completePick.id, '8010051');
});

test('pickTravelToy supports none, reserve, priority, and official event_weights smart matching', () => {
    const toysAll = makeCatalogToys({
        70110001: 2, // 茶杯 (B 城独占事件 +100)
        70110003: 3, // 小铜锅 (共用事件 +30)
        70110004: 2, // 麻将 (共用事件 +100)
        70110008: 2, // 火把 (A 城独占事件 +100)
        70110000: 2, // 绣花 (藏品概率提升)
    });
    const state = { toys: toysAll };
    const sausage = { id: '8010011' }; // 成都(A)+70 / 都江堰(B)+30; cards: 1700001(茶馆A), 1700002(变脸AB), 1700003(火锅AB), 1700004(麻将B)

    // none -> null
    assert.equal(pickTravelToy(state, { travel_auto_toy_strategy: 'none' }, sausage), null);

    // reserve = 2 filters out toys with count <= 2, leaves only 小铜锅(3)
    const reserved = pickTravelToy(state, { travel_auto_toy_strategy: 'highest_rarity', travel_auto_toy_reserve: 2 }, sausage);
    assert.equal(reserved.id, '70110003');

    // priority selects exact user order and respects reserve
    const pri = pickTravelToy(state, {
        travel_auto_toy_strategy: 'priority',
        travel_auto_toy_priority: ['70110001', '70110008'],
        travel_auto_toy_reserve: 1,
    }, sausage);
    assert.equal(pri.id, '70110001');

    // smart: only A-city exclusive card 1700001 missing -> picks 火把 (70110008)
    const smartA = pickTravelToy(state, { travel_auto_toy_strategy: 'smart' }, sausage, {
        ownedCardIds: ['1700002', '1700003', '1700004'],
        ownedCollectionIds: ['730011', '730012', '730013', '730014', '730015', '730016'],
        collectionsKnown: true,
    });
    assert.equal(smartA.id, '70110008');

    // smart: only B-city exclusive card 1700004 missing -> picks 茶杯 (70110001)
    const smartB = pickTravelToy(state, { travel_auto_toy_strategy: 'smart' }, sausage, {
        ownedCardIds: ['1700001', '1700002', '1700003'],
        ownedCollectionIds: ['730011', '730012', '730013', '730014', '730015', '730016'],
        collectionsKnown: true,
    });
    assert.equal(smartB.id, '70110001');

    // smart: only shared card 1700002 missing -> picks 麻将 (+100) over 小铜锅 (+30)
    const smartShared = pickTravelToy(state, { travel_auto_toy_strategy: 'smart' }, sausage, {
        ownedCardIds: ['1700001', '1700003', '1700004'],
        ownedCollectionIds: ['730011', '730012', '730013', '730014', '730015', '730016'],
        collectionsKnown: true,
    });
    assert.equal(smartShared.id, '70110004');

    // smart: all event cards owned, 1 collection missing -> picks 绣花 (70110000)
    const smartCol = pickTravelToy(state, { travel_auto_toy_strategy: 'smart' }, sausage, {
        ownedCardIds: ['1700001', '1700002', '1700003', '1700004'],
        ownedCollectionIds: ['730011', '730012', '730013', '730014', '730015'],
        collectionsKnown: true,
    });
    assert.equal(smartCol.id, '70110000');

    // smart: all event cards AND all 6 collections complete -> returns null to save toys
    const smartDone = pickTravelToy(state, { travel_auto_toy_strategy: 'smart' }, sausage, {
        ownedCardIds: ['1700001', '1700002', '1700003', '1700004'],
        ownedCollectionIds: ['730011', '730012', '730013', '730014', '730015', '730016'],
        collectionsKnown: true,
    });
    assert.equal(smartDone, null);
});

test('pickTripDog strictPriority and runTravelAutomation depart=false + guard maturity protection', async () => {
    const dogs = [
        { id: '90021', name: '护主犬', unlocked: true, state: 0, guarding: true, speed: 500 },
        { id: '90001', name: '田园犬', unlocked: true, state: 0, guarding: false, speed: 100 },
    ];
    // Strict mode with only 90031 listed skips unlisted idle dogs
    assert.equal(pickTripDog(dogs, false, ['90031'], 'priority', undefined, true), null);
    assert.equal(pickTripDog(dogs, false, ['90031'], 'priority', undefined, false).dog.id, '90001');

    // depart=false claims letters without departing
    let placed = 0;
    let letterClaimed = 0;
    const baseState = {
        dogs: [{ id: '90001', name: '田园犬', unlocked: true, state: 0, guarding: false, speed: 100 }],
        foods: makeCatalogFoods({ 8010011: { owned: 3 } }),
        toys: makeCatalogToys({ 70110008: 1 }),
        letters: [{ state: 1, letter_id: 1 }],
        trip: { remainingSec: 0 },
        wallet: { 1001: 100000 },
    };
    const resNoDepart = await runTravelAutomation({
        travel_auto_enabled: true,
        travel_auto_depart: false,
        travel_auto_claim_letter: true,
    }, {
        getTravelTrip: async () => letterClaimed ? { ...baseState, letters: [] } : baseState,
        claimTravelLetter: async () => { letterClaimed++; return { rewards: [] }; },
        placeTravelItem: async () => { placed++; return { ok: true }; },
        getServerTimeSec: () => Math.floor(Date.now() / 1000),
        sleep: async () => {},
        skipLogStore: new Map(),
    });
    assert.equal(resNoDepart.letters, 1);
    assert.equal(placed, 0);

    // Guard maturity protection blocks withdrawing sole guarding dog when crop matures within threshold
    let withdrew = 0;
    const guardOnlyState = {
        ...baseState,
        letters: [],
        dogs: [{ id: '90021', name: '护主犬', unlocked: true, state: 0, guarding: true, speed: 500 }],
        guardDogId: '90021',
    };
    await runTravelAutomation({
        travel_auto_enabled: true,
        travel_auto_depart: true,
        travel_auto_guard_swap: true,
        travel_auto_guard_protect_min: 30,
        pet_maturity_guard: true,
    }, {
        getTravelTrip: async () => guardOnlyState,
        getNextPetGuardMaturitySec: () => 600, // 10 min < 30 min protect window
        withdrawTravelDog: async () => { withdrew++; return { dogId: '90021' }; },
        placeTravelItem: async () => { placed++; return { ok: true }; },
        getServerTimeSec: () => Math.floor(Date.now() / 1000),
        sleep: async () => {},
        skipLogStore: new Map(),
    });
    assert.equal(withdrew, 0);
    assert.equal(placed, 0);
});

test('ordinary user general reads allowlist includes /config/travel-catalog', () => {
    const mw = fs.readFileSync(path.resolve(__dirname, '../src/controllers/admin/middleware.ts'), 'utf8');
    assert.match(mw, /'\/config\/travel-catalog'/);
    const routes = fs.readFileSync(path.resolve(__dirname, '../src/controllers/admin/game-config-routes.ts'), 'utf8');
    assert.match(routes, /app\.get\('\/api\/config\/travel-catalog'/);
});
