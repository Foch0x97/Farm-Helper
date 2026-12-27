const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const { createTravelService } = require('../dist/services/activity-center/travel');

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/travel-capture.json'), 'utf8'));
const hex = (value) => Buffer.from(String(value || ''), 'hex');

const TYPE_NAMES = [
    'TravelData',
    'GetTravelInfoReply',
    'GetTravelRedDotReply',
    'ClaimInitialItemReply',
    'GetMapRequest',
    'GetMapReply',
    'GetDiariesRequest',
    'GetDiariesReply',
    'ListSentInvitesReply',
    'ListReceivedInvitesReply',
    'PlaceItemRequest',
    'PlaceItemReply',
    'SendInviteRequest',
    'SendInviteReply',
    'ClaimLetterRequest',
    'ClaimLetterReply',
    'ClaimSettleRequest',
    'ClaimSettleReply',
];

async function loadTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/travelpb.proto'),
        path.join(__dirname, '../src/proto/dogpb.proto'),
        path.join(__dirname, '../src/proto/cardbookpb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
    ], { keepCase: true });
    const types = {};
    for (const name of ['BuyGoodsRequest', 'BuyGoodsReply']) types[name] = root.lookupType(`gamepb.shoppb.${name}`);
    for (const name of TYPE_NAMES) types[`Travel${name}`] = root.lookupType(`gamepb.travelpb.${name}`);
    // 收回守护宠物用的是 DogService 的类型，key 不加 Travel 前缀
    for (const name of [
        'GetDogInfoRequest', 'GetDogInfoReply',
        'WithdrawDogRequest', 'WithdrawDogReply',
        'DeployDogRequest', 'DeployDogReply',
    ])
        types[name] = root.lookupType(`gamepb.dogpb.${name}`);
    for (const name of [
        'GetCardBookReply',
        'GetCardInboxRequest', 'GetCardInboxReply',
        'ClaimBookProgressRewardRequest', 'ClaimBookProgressRewardReply',
    ])
        types[`CardBook${name}`] = root.lookupType(`gamepb.cardbookpb.${name}`);
    return types;
}

const decode = (types, name, body) => types[`Travel${name}`].toObject(
    types[`Travel${name}`].decode(body),
    { longs: String, arrays: true },
);

/** 把 DTO 从依赖里解耦：只需要 sendMsgAsync 回放 fixture，其余给最小实现。 */
function buildHarness(types, replies, errors = {}, windows = [], overrides = {}) {
    const sent = [];
    const service = createTravelService({
        types,
        sendMsgAsync: async (serviceName, method, body) => {
            sent.push({ serviceName, method, body: Buffer.from(body) });
            const failure = errors[method];
            if (failure) return { body: Buffer.alloc(0), meta: { error_code: failure.code, error_message: failure.message || '' } };
            const body_ = replies[method];
            if (body_ === undefined) throw new Error(`fixture 缺少 ${method} 回包`);
            return { body: hex(body_), meta: { error_code: 0 } };
        },
        getBag: async () => ({ items: [] }),
        getBagItems: (bag) => bag.items || [],
        getServerTimeSec: () => 1796960000,
        getActivityWindows: async () => windows,
        int64String: (value) => (value == null ? '0' : String(value)),
        int64Number: (value) => Number(value || 0),
        itemDto: (item) => ({
            id: String(item?.id ?? '0'),
            count: String(item?.count ?? '0'),
            name: '',
            image: '',
            rarity: 0,
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: (operation) => operation(),
        ...overrides,
    });
    return { service, sent };
}

const replies = {
    GetTravelInfo: fixture.replies.GetTravelInfo,
    ListSentInvites: fixture.replies.ListSentInvites,
    ListReceivedInvites: '',
    PlaceItem: fixture.replies.PlaceItem,
    SendInvite: fixture.replies.SendInvite,
    ClaimInitialItem: fixture.replies.ClaimInitialItem,
};

test('实际来信和结算归入同一趟，零值权威时间不会挡住旧字段时间', async () => {
    const types = await loadTypes();
    const { createTravelReceipts } = require('../dist/services/travel-receipts');
    let rows = [];
    const receipts = createTravelReceipts(() => rows, value => { rows = value; });
    const encode = (type, data) => types[type].encode(types[type].fromObject(data)).finish().toString('hex');
    const trip = { begin_time: '0', field_3: '1796972487' };
    const map = { ...replies,
        GetTravelInfo: encode('TravelGetTravelInfoReply', { data: { status: 1, trip, settle: { cities: [{ city_id: 4010101, end_time: '1796979999', field_3: 1 }] }, letters: [{ state: 1, letter_id: 5, created_at: '1796978433', begin_time: '1796972487' }] } }),
        ClaimLetter: encode('TravelClaimLetterReply', { rewards: [{ id: 1005, count: 20 }] }),
        ClaimSettle: encode('TravelClaimSettleReply', { data: { trip: {}, settle: { cities: [{ city_id: 4010101, end_time: '1796979999', field_3: 1 }] }, pending: { rewards: [{ parts: [{ item: { id: 1005, count: 30 } }] }] } } }),
    };
    const h = buildHarness(types, map, {}, [], { travelReceipts: receipts });
    await h.service.claimTravelLetter();
    await h.service.claimTravelSettle();
    const groups = receipts.summary();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].trip, 'begin:1796972487');
    assert.equal(groups[0].receipts.length, 2);
    assert.equal(groups[0].rewards[0].count, '50');
});

test('pet travel availability is independent from its growth activity time window', async () => {
    const types = await loadTypes();
    const future = buildHarness(types, replies, {}, [{ id: '2026122500', beginTime: 1798000000, endTime: 1800000000 }]);
    const dto = await future.service.getTravelActivity();
    assert.equal(dto.beginTime, 1798000000);
    assert.equal(dto.endTime, 1800000000);
    assert.equal(dto.active, false);
    assert.equal(dto.available, true, 'travel data remains available outside the growth activity window');
    const absent = await buildHarness(types, replies).service.getTravelActivity();
    assert.equal(absent.beginTime, 0);
    assert.equal(absent.endTime, 0);
    assert.equal(absent.active, false);
    assert.equal(absent.available, true, 'a missing growth activity window does not close pet travel');
});

test('TravelInfo 的字段号与抓包一致', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex(fixture.replies.GetTravelInfo));
    const data = reply.data;
    assert.equal((data.foods || []).length, 10, '食物图鉴应为 10 条');
    assert.equal(String(data.foods[0].food_id), '8010011');
    assert.equal(String(data.foods[0].entry_id), '30001');
    assert.equal(String(data.foods[0].tier.field_1), '4');
    assert.equal(String(data.foods[0].tier.field_2), '1');
    // 未设置时间 = DateTime.MinValue 折成 Unix 秒，解出来是负数
    assert.equal(String(data.foods[0].field_12), '-62135596800');
    assert.deepEqual(
        { title: data.foods[0].condition.title, value: data.foods[0].condition.value },
        { title: '最低等级', value: '30' },
    );
    // proto3 不写默认值：初始状态 status=0 时字段缺失
    assert.equal(Number(data.status || 0), 0);
});

test('出发后的 TravelInfo 带 status=1、行程时间与邀请码', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex(fixture.replies['GetTravelInfo#2']));
    const data = reply.data;
    assert.equal(Number(data.status), 1);
    // field 1/2 是 repeated：拥有列表 + 每只狗的状态（0 空闲 / 2 旅行中）
    assert.deepEqual((data.trip.owned_dogs || []).map(slot => String(slot.dog_id)), ['90031']);
    const travelingDog = (data.trip.dog_states || []).find(slot => Number(slot.state) === 2);
    assert.equal(String(travelingDog && travelingDog.dog_id), '90031');
    assert.equal(Number(data.trip.begin_time), 1796959048);
    assert.equal(Number(data.trip.end_time), 1796972728);
    assert.equal(data.invite_code, 'cc29ddc1-1aa5-4d6e-976c-7222cd9c790d');
});

test('ListSentInvites 解出已完成邀请的好友', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'ListSentInvitesReply', hex(fixture.replies.ListSentInvites));
    assert.equal((reply.invites || []).length, 5);
    assert.equal(String(reply.invites[0].friend.uid), '1006806548');
    assert.equal(reply.invites[0].friend.nickname, '风筝有风');
    assert.equal(Number(reply.total), 5);
});

test('SendInvite 的 uid 必须是 bytes 里的 varint，不是 int64 字段', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, replies);
    const result = await service.sendTravelInvite(undefined, '1006806548');
    assert.equal(result.status, 1);
    assert.equal(result.expireMinutes, 30);
    assert.equal(result.inviteCode, 'cc29ddc1-1aa5-4d6e-976c-7222cd9c790d');

    const call = sent.find(entry => entry.method === 'SendInvite');
    assert.ok(call, '应发出 SendInvite 请求');
    // 抓包实测请求体 7 字节：0A 05 94 CC 8A E0 03
    assert.equal(call.body.toString('hex'), '0a0594cc8ae003');
    assert.equal(call.body.toString('hex'), fixture.requests.SendInvite, '应与抓包请求体逐字节一致');
});

test('PlaceItem 用配置 id 出发并回传行程', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, replies);
    const trip = await service.placeTravelItem(undefined, {
        foodId: '8010011',
        toyId: '70110003',
        dogId: '90031',
    });
    const call = sent.find(entry => entry.method === 'PlaceItem');
    assert.equal(call.body.toString('hex'), fixture.requests.PlaceItem, '应与抓包 28B 请求体一致');
    assert.equal(trip.status, 1);
    assert.equal(trip.dogId, '90031');
    // PlaceItem 回包的 3/4 都是出发时刻，结束时间要等下一条 GetTravelInfo
    assert.equal(trip.beginTime, 1796959048);
    assert.equal(trip.endTime, 1796959048);
    assert.equal(trip.travelMinutes, 0);
    assert.equal(trip.remaining.length, 2, '回包带扣减后的剩余库存');
});

// TravelData.status 是行程序号：第 1 次出发=1、第 2 次出发=2、领完结算=0。
// 2026-12-12 真实踩坑：拿 status!==1 判成败，把一天内第 2 次出发
// （服务端已受理、狗已在路上）误报成「出发未被服务端接受」。
test('第 2 次出发：回包 status=2（行程序号）不得误判失败', async () => {
    const types = await loadTypes();
    const PlaceItemReply = types.TravelPlaceItemReply;
    const replyBody = PlaceItemReply.encode(PlaceItemReply.fromObject({
        data: {
            status: 2,
            trip: { field_3: '1797100000' },
            remaining: [{ id: '8010011', count: '0' }],
        },
    })).finish();
    const { service } = buildHarness(types, { PlaceItem: replyBody.toString('hex') });
    const trip = await service.placeTravelItem(undefined, {
        foodId: '8010011',
        dogId: '90031',
    });
    assert.equal(trip.status, 2, '行程序号原样透传给前端');
    assert.equal(trip.beginTime, 1797100000, '出发时刻来自 trip.field_3');
});

test('PlaceItem 回包没有行程时间也没有旅行中的狗时仍判失败', async () => {
    const types = await loadTypes();
    const PlaceItemReply = types.TravelPlaceItemReply;
    const replyBody = PlaceItemReply.encode(PlaceItemReply.fromObject({
        data: { status: 0 },
    })).finish();
    const { service } = buildHarness(types, { PlaceItem: replyBody.toString('hex') });
    await assert.rejects(
        () => service.placeTravelItem(undefined, { foodId: '8010011', dogId: '90031' }),
        /出发未被服务端接受/,
    );
});

test('旅行中的 GetTravelInfo 给出完整时间窗', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.replies['GetTravelInfo#2'],
    });
    const activity = await harness.service.getTravelActivity(undefined);
    assert.equal(activity.trip.status, 1);
    assert.equal(activity.trip.beginTime, 1796959048);
    assert.equal(activity.trip.endTime, 1796972728);
    assert.equal(activity.trip.travelMinutes, 228);
    // 服务端时间 1796960000 落在行程内，剩余约 3.8 小时
    assert.equal(activity.trip.remainingSec, 12728);
    assert.equal(activity.trip.inviteCode, 'cc29ddc1-1aa5-4d6e-976c-7222cd9c790d');
});

test('活动 DTO 汇总配置表：11 城、10 食物、5 玩具、40 张明信片', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, replies);
    const activity = await service.getTravelActivity(undefined);
    assert.equal(activity.activityId, '2026122501');
    assert.equal(activity.cities.length, 11);
    assert.equal(activity.cities.filter(city => city.hidden).length, 1, '熊猫基地是隐藏地点');
    assert.equal(activity.foods.length, 10);
    assert.equal(activity.toys.length, 5);
    assert.equal(activity.collection.total, 40);
    assert.equal(activity.collection.owned, 0);
    assert.deepEqual(
        activity.collection.rewards.map(row => row.target),
        [5, 10, 20, 30, 40],
    );
    // 卡片星级来自 ItemInfo.rarity：茶馆 1★
    const teahouse = activity.collection.cards.find(card => card.name === '茶馆');
    assert.equal(teahouse.rarity, 1);
    assert.equal(teahouse.city, '成都');
    assert.equal(teahouse.owned, false);
    // 信纸模板来自 catalog.letters；真正的游记日记走 GetDiaries（夹具里未提供，为空）
    assert.equal(activity.letterTemplates.length, 20);
    assert.ok(Array.isArray(activity.diaries));
    assert.equal(activity.invites.sent.length, 5);
});

// 路由 → provider → worker 是两段手写白名单，漏一处就只会在运行时炸
// `ctx.provider[providerMethod] is not a function`（2026-12-11 真实踩过）。
// 这条用例把三处方法名钉在一起，新增路由时不用靠记性。
test('旅行路由用到的每个方法在 provider 与 worker 都有实现', () => {
    const routeSrc = fs.readFileSync(
        path.join(__dirname, '..', 'src', 'controllers', 'admin', 'activity-center', 'travel-routes.ts'),
        'utf8',
    );
    const providerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime', 'data-provider.ts'), 'utf8');
    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'worker.ts'), 'utf8');
    const { WORKER_RPC_HANDLERS } = require('../dist/core/worker-rpc');

    const names = new Set();
    for (const match of routeSrc.matchAll(/mountGet\([^,]+,\s*'([A-Za-z0-9_]+)'/g)) names.add(match[1]);
    for (const match of routeSrc.matchAll(/ctx\.provider\.([A-Za-z0-9_]+)\(/g)) names.add(match[1]);

    assert.ok(names.size >= 10, `应解析出至少 10 个方法，实际 ${names.size}`);
    assert.ok(workerSrc.includes('createWorkerRpcDispatcher'), 'worker 未接入 worker-rpc 分派器');
    const missingProvider = [...names].filter(name => !new RegExp(`\\b${name}:`).test(providerSrc));
    const missingWorker = [...names].filter(name => typeof WORKER_RPC_HANDLERS[name] !== 'function');
    assert.deepEqual(missingProvider, [], 'data-provider 缺少这些方法');
    assert.deepEqual(missingWorker, [], 'worker-rpc 缺少这些处理器');
});

// ===== 同游（2026-12-11 15:04 大小号实测，fixture.coop） =====

const coop = fixture.coop;

test('同游做客出发：PlaceItem 仅带宠物犬、邀请人 uid 与邀请码，不附带食物与玩具', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, { PlaceItem: coop.replies.PlaceItem });
    const trip = await service.placeTravelItem(undefined, {
        foodId: '8010011',
        toyId: '70110003',
        dogId: '90031',
        companionUid: '1220537209',
        inviteCode: '9c5cdb1e-3f0c-483b-8b7a-035e1e84c03b',
    });
    const call = sent.find(entry => entry.method === 'PlaceItem');
    const decoded = types.TravelPlaceItemRequest.decode(call.body);
    assert.equal(String(decoded.dog_id), '90031');
    assert.equal(String(decoded.companion_uid), '1220537209');
    assert.equal(Number(decoded.companion_flag), 1);
    assert.equal(String(decoded.invite_code), '9c5cdb1e-3f0c-483b-8b7a-035e1e84c03b');
    assert.equal(decoded.food, null, '做客同游不得附带食物');
    assert.equal(decoded.toy, null, '做客同游不得附带玩具');
    assert.equal(trip.status, 1);
});

test('同游出发缺少邀请码时直接拒绝，不发请求', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, { PlaceItem: coop.replies.PlaceItem });
    await assert.rejects(
        () => service.placeTravelItem(undefined, {
            foodId: '8010011', toyId: '70110003', dogId: '90031', companionUid: '1220537209',
        }),
        /缺少邀请码/,
    );
    assert.equal(sent.length, 0);
});

test('收到邀请是扁平结构：uid / 昵称 / 总时长 / 邀请码', async () => {
    const types = await loadTypes();
    const decoded = decode(types, 'ListReceivedInvitesReply', hex(coop.replies.ListReceivedInvites));
    const row = decoded.invites[0];
    assert.equal(String(row.uid), '1220537209');
    assert.equal(row.nickname, '沐月');
    assert.equal(String(row.duration_sec), '11952', '总秒数，界面显示「总时长 3.3时」');
    assert.equal(String(row.duration_min), '240', '与出发页「约 4 小时」一致');
    assert.equal(row.invite_code, '9c5cdb1e-3f0c-483b-8b7a-035e1e84c03b');
});

test('好友状态位：3=好友旅行中，带出发/归家时刻，顺序按可邀请优先', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, {
        GetTravelInfo: coop.replies.PlaceItem,
        ListSentInvites: coop.replies.ListSentInvites,
        ListReceivedInvites: coop.replies.ListReceivedInvites,
    });
    const activity = await service.getTravelActivity(undefined);
    const rows = activity.invites.sent;
    assert.equal(rows.length, 4);

    const traveling = rows.filter(row => row.state === 3);
    assert.equal(traveling.length, 1);
    assert.equal(traveling[0].nickname, '沐月');
    assert.equal(traveling[0].beginTime, 1796972487);
    assert.equal(traveling[0].endTime, 1796984439);

    // 可邀请的必须排在旅行中的前面（与客户端列表一致）
    const firstTraveling = rows.findIndex(row => row.state === 3);
    const lastInvitable = rows.map(row => row.state).lastIndexOf(1);
    assert.ok(firstTraveling > lastInvitable, '可邀请的好友应排在旅行中的好友之前');

    assert.equal(activity.invites.received[0].uid, '1220537209');
    assert.equal(activity.invites.received[0].durationSec, 11952);
    assert.equal(activity.invites.inviteWindowSec, 3600, 'TravelBase.invite_minutes = 60');
    assert.equal(activity.invites.inviteDeadline, activity.trip.beginTime + 3600);
});

test('旅行归来 status=2 待结算，trip 的两份狗列表都是 repeated', async () => {
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex(fixture.settle.replies.GetTravelInfo));
    const data = reply.data;
    assert.equal(Number(data.status), 2, '2 = 已归家待领取');
    assert.deepEqual((data.trip.owned_dogs || []).map(slot => String(slot.dog_id)), ['90002', '90031']);
    const traveling = (data.trip.dog_states || []).find(slot => Number(slot.state) === 2);
    assert.equal(String(traveling && traveling.dog_id), '90002', '旅行中的是牧羊犬，另一只空闲');
});


test('TravelData.basic = 宠物游历等级 + 当前等级内经验（结算 259 经验后 1→2、余 59）', async () => {
    // 2026-12-11 15:21 结算后的 GetTravelInfo：basic = {level:2, exp:59}
    //   0a 06            data
    //     0a 04          basic
    //       08 02        level 2
    //       10 3b        exp 59
    const types = await loadTypes();
    const reply = decode(types, 'GetTravelInfoReply', hex('0a060a040802103b'));
    assert.equal(Number(reply.data.basic.level), 2);
    assert.equal(Number(reply.data.basic.exp), 59);
    // 等级表：1 级升 2 级需 200 经验，259 - 200 = 59，与回包完全吻合
    assert.equal(259 - 200, Number(reply.data.basic.exp));
});

test('DTO：等级/经验、宠物特长与旅行加快百分比', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: '0a060a040802103b',
        GetDogInfo: '',
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.level, 2);
    assert.equal(dto.exp, 59);
    assert.ok(dto.nextLevelExp > 0);
    const bixiong = dto.dogs.find(dog => dog.id === '90031');
    assert.equal(bixiong.name, '比熊犬');
    assert.equal(bixiong.speedBonus, 5, '速度 500 → 旅行加快 +5%');
    assert.deepEqual(bixiong.skillList.map(skill => skill.name), ['长见识', '伴手礼']);
    const jianmei = dto.dogs.find(dog => dog.id === '90001');
    assert.deepEqual(jianmei.skillList.map(skill => skill.name), ['导航仪']);
});

test('出行宠物名用配置真名：90002 → 牧羊犬（不再拼「宠物犬 90002（速度 100）」）', async () => {
    const types = await loadTypes();
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.settle.replies.GetTravelInfo,
        GetDogInfo: '',
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.trip.dogId, '90002');
    assert.equal(dto.trip.dogName, '牧羊犬');
    assert.ok(!dto.trip.dogName.includes('速度'), '界面顶部只显示狗名，速度在卡片上以百分比展示');
});

test('启用看护：DeployDog 请求 {dog_id} 逐字节对齐抓包，另一只狗在旅行中也能启用', async () => {
    // 2026-12-11「看护和收回.har」：请求 `08 af bf 05`（bodyLen 4），回包同值 90031。
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.settle.replies.GetTravelInfo, // status=2，90002 在路上
        DeployDog: '08afbf05',
    });
    const result = await service.deployTravelDog('acc', '90031');
    const call = sent.find(item => item.method === 'DeployDog');
    assert.equal(call.serviceName, 'gamepb.dogpb.DogService');
    assert.equal(call.body.toString('hex'), '08afbf05');
    assert.equal(result.dogId, '90031');
    assert.equal(result.guardDogId, '90031');
    assert.equal(result.name, '比熊犬');
    await assert.rejects(() => service.deployTravelDog('acc', ''), /宠物犬 id 无效/);
    await assert.rejects(() => service.deployTravelDog('acc', '123456'), /宠物犬不存在/);
});

test('同行名单：ListSentInvites 的 state=6 行进入 companions（自己 + 好友一起展示）', async () => {
    const types = await loadTypes();
    const body = Buffer.from(types.TravelListSentInvitesReply.encode(
        types.TravelListSentInvitesReply.fromObject({
            invites: [
                // 已同行：服务端只给人数，名单靠这一行还原
                { friend: { uid: 1224669173, nickname: '非仙', avatar: 'https://example.test/a.png' }, state: 6 },
                { friend: { uid: 1256214995, nickname: '梦玩c' }, state: 1 },
            ],
        }),
    ).finish()).toString('hex');
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.replies.GetTravelInfo,
        ListSentInvites: body,
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.invites.companions.length, 1);
    assert.equal(dto.invites.companions[0].uid, '1224669173');
    assert.equal(dto.invites.companions[0].nickname, '非仙');
    assert.equal(dto.invites.companions[0].avatar, 'https://example.test/a.png');
});

test('收回守护宠物：WithdrawDog 请求体为空，回包 dog_id = 刚刚收回的那只', async () => {
    const types = await loadTypes();
    const { service, sent } = buildHarness(types, { ...replies, WithdrawDog: '08afbf05' });
    const result = await service.withdrawTravelDog('acc');
    const call = sent.find(item => item.method === 'WithdrawDog');
    assert.equal(call.serviceName, 'gamepb.dogpb.DogService');
    assert.equal(call.body.length, 0, '抓包三例 WithdrawDog 请求体都是空');
    assert.equal(result.dogId, '90031');
});


test('好友状态：state 4 = 疲劳中，排在可邀请/已同行/旅行中之后', async () => {
    // 2026-12-11「疲劳中.har」实测：1006806548 的状态从 1 变成 4，界面按钮变灰「疲劳中」。
    // 客户端没有状态码枚举表，这里锁住我们的排序与透传行为。
    const types = await loadTypes();
    const encode = (invites) => Buffer.from(types.TravelListSentInvitesReply.encode(
        types.TravelListSentInvitesReply.fromObject({ invites }),
    ).finish()).toString('hex');
    const body = encode([
        { friend: { uid: 1006806548, nickname: '风筝有风' }, state: 4 },
        { friend: { uid: 1256214995, nickname: '梦玩c' }, state: 1 },
        { friend: { uid: 1114274209, nickname: 'Hello' }, state: 3, begin_time: 1796962309 },
    ]);
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: fixture.replies.GetTravelInfo,
        ListSentInvites: body,
    });
    const dto = await service.getTravelActivity();
    const rows = dto.invites.sent;
    assert.deepEqual(rows.map(row => row.state), [1, 3, 4], '可邀请 → 旅行中 → 疲劳中');
    assert.equal(rows[2].nickname, '风筝有风');
});


test('信件：TravelData.field 9 解出 dog/奖励（抓包 20 金豆豆），ClaimLetter 请求 0801', async () => {
    // 2026-12-11「信.har」TravelData.field 9 =
    //   {1:1 待领取, 2:5, 3:1796978433, 4:[{1005,20}], 5:90003, 6:1796972487}
    const types = await loadTypes();
    const data = types.TravelTravelData.encode(types.TravelTravelData.fromObject({
        letters: [{
            state: 1,
            letter_id: 5,
            created_at: 1796978433,
            rewards: [{ id: 1005, count: 20 }],
            dog_id: 90003,
            begin_time: 1796972487,
        }],
    })).finish();
    // GetTravelInfoReply{ data = field 1 }
    const replyHex = Buffer.concat([Buffer.from([0x0a, data.length]), Buffer.from(data)]).toString('hex');

    const { service, sent } = buildHarness(types, {
        ...replies,
        GetTravelInfo: replyHex,
        ClaimLetter: '0a0508ed071014',
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.letters.length, 1);
    assert.equal(dto.letters[0].state, 1);
    assert.equal(dto.letters[0].letterId, '5');
    assert.equal(dto.letters[0].dogId, '90003');
    assert.equal(dto.letters[0].dogName, '斑点狗');
    assert.deepEqual(dto.letters[0].rewards, [{ id: '1005', count: 20, name: '金豆豆' }]);

    const result = await service.claimTravelLetter('acc');
    const call = sent.find(item => item.method === 'ClaimLetter');
    assert.equal(call.serviceName, 'gamepb.travelpb.TravelService');
    assert.equal(call.body.toString('hex'), '0801', '抓包请求 {letter_state:1}');
    assert.deepEqual(result.rewards, [{ id: '1005', count: 20 }]);
});

test('同行名单：TravelData.field 11 是 repeated 好友，人数 = 列表长度', async () => {
    const types = await loadTypes();
    const data = types.TravelTravelData.encode(types.TravelTravelData.fromObject({
        companions: [
            { uid: 1224669173, nickname: '非仙', avatar: 'https://example.test/f.png', flag: 1 },
        ],
    })).finish();
    const replyHex = Buffer.concat([Buffer.from([0x0a, data.length]), Buffer.from(data)]).toString('hex');
    const { service } = buildHarness(types, {
        ...replies,
        GetTravelInfo: replyHex,
    });
    const dto = await service.getTravelActivity();
    assert.equal(dto.invites.companions.length, 1);
    assert.equal(dto.invites.companions[0].nickname, '非仙');
    assert.equal(dto.invites.companionCount, 1);
    assert.equal(dto.invites.alreadyCompanion, true);
});

test('行囊购买：BuyGoodsRequest {goods_id:30001,num:1} 与抓包字节一致', async () => {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
    ], { keepCase: true });
    const request = root.lookupType('gamepb.shoppb.BuyGoodsRequest');
    const bytes = request.encode(request.fromObject({ goods_id: 30001, num: 1 })).finish();
    // 2026-12-11「购买行囊食物2.har」SEND 解密后的 6 字节真实请求体
    assert.equal(bytes.toString('hex'), '08b1ea011001');
    const decoded = request.decode(bytes);
    assert.equal(String(decoded.goods_id), '30001');
    assert.equal(String(decoded.num), '1');

    // 回包 get_items / cost_items 是 repeated corepb.Item，字段号与项目内其他奖励一致
    const reply = root.lookupType('gamepb.shoppb.BuyGoodsReply');
    const replyBytes = reply.encode(reply.fromObject({
        get_items: [{ id: 8010011, count: 1 }],
        cost_items: [{ id: 1001, count: 10000 }],
    })).finish();
    const replyDecoded = reply.decode(replyBytes);
    assert.equal(String(replyDecoded.get_items[0].id), '8010011');
    assert.equal(String(replyDecoded.cost_items[0].count), '10000');
});

// ===== 游历结算 / 不带玩具出发（2026-12-11 15:21 抓包 + 逐帧对照） =====

/** 构造一份 TravelData：settleClaimed=true 时带 0x65 已领标记。 */
function travelInfoHex(types, { settle = 'pending', status = 1, beginTime = 0, endTime = 0 } = {}) {
    const replyType = types.TravelGetTravelInfoReply;
    const settleData = settle === 'none' ? undefined : {
        field_1: settle === 'claimed' ? Buffer.from([0x65]) : Buffer.alloc(0),
        cities: [{ city_id: 4010101, end_time: 1796972728, field_3: 1, field_4: 1 }],
        field_3: Buffer.from([1]),
    };
    const bytes = replyType.encode(replyType.fromObject({
        data: {
            status,
            basic: { level: 2, exp: 59 },
            trip: {
                owned_dogs: [{ dog_id: 90031, state: 1796987128 }],
                dog_states: [{ dog_id: 90031, state: settle === 'none' ? 2 : 3 }],
                ...(beginTime > 0 ? { begin_time: String(beginTime) } : {}),
                ...(endTime > 0 ? { end_time: String(endTime) } : {}),
            },
            settle: settleData,
        },
    })).finish();
    return Buffer.from(bytes).toString('hex');
}

test('游历结算待领判据：settle.cities 非空且 field_1 没有 0x65 已领标记', async () => {
    const types = await loadTypes();
    // status 不是状态枚举（归家待结算时仍保留上一次行程序号 1），不能拿来判「旅行中」；
    // 但 status=0 表示这一程已结算完，可作为「绝不可能待领」的兜底。
    const pending = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }) });
    assert.equal((await pending.service.getTravelActivity(undefined)).settlePending, true);

    const claimed = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'claimed', status: 0 }) });
    assert.equal((await claimed.service.getTravelActivity(undefined)).settlePending, false);

    const traveling = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2 }) });
    assert.equal((await traveling.service.getTravelActivity(undefined)).settlePending, false);
});

test('同游邀请窗口：第 2 次出发（status=2）且出发未超 1 小时可邀请', async () => {
    const types = await loadTypes();
    // harness 注入的 getServerTimeSec 固定值（见 buildHarness），时间锚点必须用它
    const now = 1796960000;
    // 刚出发 2 分钟（行程序号 2）：TravelData.status 不是状态枚举，判定只能看时间窗
    const fresh = buildHarness(types, {
        ...replies,
        GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2, beginTime: now - 120, endTime: now + 3600 }),
    });
    assert.equal((await fresh.service.getTravelActivity(undefined)).invites.inviteOpen, true, '窗口内可邀请');

    // 出发已超 1 小时：窗口关闭
    const stale = buildHarness(types, {
        ...replies,
        GetTravelInfo: travelInfoHex(types, { settle: 'none', status: 2, beginTime: now - 4000, endTime: now + 3600 }),
    });
    assert.equal((await stale.service.getTravelActivity(undefined)).invites.inviteOpen, false, '超时窗口关闭');
});

test('SendInvite 回 status=3 时回读邀请列表核实，不凭单字段判死', async () => {
    const types = await loadTypes();
    const SendReply = types.TravelSendInviteReply;
    const ListReply = types.TravelListSentInvitesReply;
    const sendHex = Buffer.from(SendReply.encode(SendReply.fromObject({ status: 3, expire_minutes: 30 })).finish()).toString('hex');
    const sentHex = (state) => Buffer.from(ListReply.encode(ListReply.fromObject({
        invites: [{ friend: { uid: '1006806548', nickname: '风筝有风' }, state }],
        total: 1,
    })).finish()).toString('hex');

    // status=3 但列表显示该好友邀请已在待响应（state=2）→ 邀请实际已建立，放行
    const ok = buildHarness(types, { ...replies, SendInvite: sendHex, ListSentInvites: sentHex(2) });
    const result = await ok.service.sendTravelInvite('acc1', '1006806548');
    assert.equal(result.status, 3);
    assert.ok(result.note, '附带「等待响应」说明');

    // status=3 且列表仍是可邀请（state=1）→ 真失败，报错带上好友状态便于定位
    const bad = buildHarness(types, { ...replies, SendInvite: sendHex, ListSentInvites: sentHex(1) });
    await assert.rejects(
        () => bad.service.sendTravelInvite('acc1', '1006806548'),
        err => /status=3/.test(err.message) && /状态 1/.test(err.message),
    );
});

test('ClaimSettle 请求体为空，回包是全量 TravelData（与 GetTravelInfo 同构）', async () => {
    const types = await loadTypes();
    const replyType = types.TravelClaimSettleReply;
    const bytes = replyType.encode(replyType.fromObject({
        data: {
            status: 0,
            basic: { level: 2, exp: 59 },
            trip: { dog_states: [{ dog_id: 90031, state: 0 }] },
            settle: {
                field_1: Buffer.from([0x65]),
                cities: [{ city_id: 4010101, end_time: 1796972728 }],
            },
        },
    })).finish();
    const harness = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }), ClaimSettle: Buffer.from(bytes).toString('hex') });
    const result = await harness.service.claimTravelSettle(undefined);
    const call = harness.sent.find(entry => entry.method === 'ClaimSettle');
    assert.ok(call, '应发出 ClaimSettle');
    assert.equal(call.serviceName, 'gamepb.travelpb.TravelService');
    assert.equal(call.body.length, 0, '抓包实测请求体 0 字节');
    assert.equal(result.ok, true);
    assert.equal(result.trip.status, 0, '领完结算 status 回到 0');
});

/** 构造 ClaimSettle 回包：领成功时带 0x65 标记、status=0。 */
function claimSettleHex(types, { claimed = true, status = 0 } = {}) {
    const replyType = types.TravelClaimSettleReply;
    const bytes = replyType.encode(replyType.fromObject({
        data: {
            status,
            basic: { level: 2, exp: 59 },
            settle: {
                field_1: claimed ? Buffer.from([0x65]) : Buffer.alloc(0),
                cities: [{ city_id: 4010101, end_time: 1796972728, field_3: 1, field_4: 1 }],
                field_3: Buffer.from([1]),
            },
        },
    })).finish();
    return Buffer.from(bytes).toString('hex');
}

test('结算标记丢失不再误判待领：status=0 与已领结算单标识兜底', async () => {
    const types = await loadTypes();
    // 领完结算 status 归 0；即使结算单仍不带 0x65，也不能再领
    const settled = buildHarness(types, { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 0 }) });
    assert.equal((await settled.service.getTravelActivity(undefined)).settlePending, false);

    // 领成功后服务端又下发同一份结算单、却丢掉 0x65（运行日志里 1049013 的场景）
    const map = { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }) };
    const h = buildHarness(types, map);
    assert.equal((await h.service.getTravelActivity(undefined)).settlePending, true);
    map.ClaimSettle = claimSettleHex(types);
    await h.service.claimTravelSettle(undefined);
    map.GetTravelInfo = travelInfoHex(types, { settle: 'pending', status: 1 });
    assert.equal((await h.service.getTravelActivity(undefined)).settlePending, false, '已领结算单标识生效');
    assert.equal((await h.service.getTravelActivity(undefined)).trip.settlePending, false);
});

test('返程奖励可预览，旧结算单在重建服务后也不会重复提交', async () => {
    const types = await loadTypes();
    const { createTravelReceipts } = require('../dist/services/travel-receipts');
    let rows = [];
    const receipts = createTravelReceipts(() => rows, value => { rows = value; });
    const pending = types.TravelGetTravelInfoReply;
    const data = {
        trip: { field_3: 1796972487, dog_states: [{ dog_id: 90031, state: 3 }] },
        pending: { rewards: [{ parts: [{ item: { id: 1005, count: 30 } }] }] },
    };
    const map = { ...replies,
        GetTravelInfo: Buffer.from(pending.encode(pending.fromObject({ data })).finish()).toString('hex'),
        ClaimSettle: claimSettleHex(types),
    };
    const first = buildHarness(types, map, {}, [], { travelReceipts: receipts });
    const activity = await first.service.getTravelActivity();
    assert.equal(activity.settlePending, true);
    assert.deepEqual(activity.trip.pendingRewards.map(item => [item.id, item.count]), [['1005', '30']]);
    assert.equal((await first.service.claimTravelSettle()).rewards[0].count, '30');
    assert.equal(first.sent.filter(call => call.method === 'ClaimSettle').length, 1);
    const later = buildHarness(types, map, {}, [], { travelReceipts: receipts });
    assert.equal((await later.service.getTravelActivity()).settlePending, false);
    assert.equal((await later.service.claimTravelSettle()).alreadyClaimed, true);
    assert.equal(later.sent.filter(call => call.method === 'ClaimSettle').length, 0);
});

test('ClaimSettle 返回 1049013 视为已领：alreadyClaimed 且清除待领状态', async () => {
    const types = await loadTypes();
    const map = { ...replies, GetTravelInfo: travelInfoHex(types, { settle: 'pending', status: 1 }) };
    const h = buildHarness(types, map, { ClaimSettle: { code: 1049013, message: '没有可领取的结算' } });
    const result = await h.service.claimTravelSettle(undefined);
    assert.equal(result.ok, true);
    assert.equal(result.alreadyClaimed, true);
    assert.equal((await h.service.getTravelActivity(undefined)).settlePending, false, '服务端已领后不再重复判待领');
});

test('玩具没库存时出发请求省略 toy 子消息', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, replies);
    await harness.service.placeTravelItem(undefined, { foodId: '8010011', toyId: '', dogId: '90031' });
    const call = harness.sent.find(entry => entry.method === 'PlaceItem');
    const decoded = types.TravelPlaceItemRequest.toObject(
        types.TravelPlaceItemRequest.decode(call.body), { longs: String },
    );
    assert.equal(String(decoded.food.id), '8010011');
    assert.equal(String(decoded.dog_id), '90031');
    assert.equal(decoded.toy, undefined, '没玩具就不发 field 2');
    assert.ok(!call.body.includes(0x12), '请求体里不应有 toy 的字段键');
});

test('宠物旅行头像与看护宠物同源（avatar 来自 itemDto）且支持 1049003 自动补领结算重发', async () => {
    const types = await loadTypes();
    let placeAttempt = 0;
    const service = createTravelService({
        types,
        sendMsgAsync: async (_serviceName, method) => {
            if (method === 'PlaceItem') {
                placeAttempt++;
                if (placeAttempt === 1) {
                    return { body: Buffer.alloc(0), meta: { error_code: 1049003, error_message: '当前不能调整行囊' } };
                }
                return { body: hex(replies.PlaceItem), meta: { error_code: 0 } };
            }
            if (method === 'ClaimSettle') {
                return { body: hex(claimSettleHex(types)), meta: { error_code: 0 } };
            }
            if (method === 'GetMap') {
                const mapBytes = types.TravelGetMapReply.encode(types.TravelGetMapReply.fromObject({
                    cities: [{ city_id: 4010101, arrive_at: 1796972728, visits: 3 }],
                })).finish();
                return { body: Buffer.from(mapBytes), meta: { error_code: 0 } };
            }
            const raw = replies[method];
            return { body: raw ? hex(raw) : Buffer.alloc(0), meta: { error_code: 0 } };
        },
        getBag: async () => ({ items: [] }),
        getBagItems: (bag) => bag.items || [],
        getServerTimeSec: () => 1796960000,
        getActivityWindows: async () => [],
        int64String: (value) => (value == null ? '0' : String(value)),
        int64Number: (value) => Number(value || 0),
        itemDto: (item) => ({
            id: String(item?.id ?? '0'),
            count: String(item?.count ?? '0'),
            name: '',
            image: `/game-config/seed_images_named/seed_images/${item?.id}.png`,
            rarity: 0,
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: (operation) => operation(),
    });

    const dto = await service.getTravelActivity();
    const bixiong = dto.dogs.find(dog => dog.id === '90031');
    assert.equal(bixiong.avatar, '/game-config/seed_images_named/seed_images/90031.png');
    const chengdu = dto.cities.find(city => city.id === '4010101');
    assert.equal(chengdu.discovered, true);
    assert.equal(chengdu.visits, 3);

    const trip = await service.placeTravelItem(undefined, { foodId: '8010011', dogId: '90031' });
    assert.equal(placeAttempt, 2, '撞 1049003 应自动补领结算并重发一次');
    assert.equal(trip.autoSettled, true);
});

test('集卡进度奖励：档位写入第一字段，并将 album.claimed 序号映射回门槛且进程内兜底', async () => {
    const types = await loadTypes();
    const travelCatalog = require('../src/activity-data/travel-2026122501.json');
    const firstTenCards = (travelCatalog.cards || []).slice(0, 10).map(card => ({
        card_id: Number(card.card_id || card.id),
        count: 1,
    }));
    assert.equal(firstTenCards.length, 10, '配置表应至少包含 10 张明信片');
    // GetCardBook 回包 album.claimed 使用 1 起档位序号 [1]（对应门槛 5）
    const cardBookHex = Buffer.from(types.CardBookGetCardBookReply.encode(
        types.CardBookGetCardBookReply.fromObject({
            cards: firstTenCards,
            albums: [{ book: 1, claimed: [1] }],
        }),
    ).finish()).toString('hex');
    const claimHex = Buffer.from(types.CardBookClaimBookProgressRewardReply.encode(
        types.CardBookClaimBookProgressRewardReply.fromObject({
            items: [{ id: 1002, count: 200 }],
            album: { book: 1, claimed: [1, 2] },
        }),
    ).finish()).toString('hex');

    const { service, sent } = buildHarness(types, {
        ...replies,
        GetCardBook: cardBookHex,
        GetCardInbox: '',
        ClaimBookProgressReward: claimHex,
    });

    const memory = await service.getTravelMemory();
    assert.equal(memory.collection.albumKnown, true);
    assert.equal(memory.collection.rewards[0].id, 5);
    assert.equal(memory.collection.rewards[0].claimed, true);
    assert.equal(memory.collection.rewards[0].state, 'claimed');
    assert.equal(memory.collection.rewards[1].id, 10);
    assert.equal(memory.collection.rewards[1].claimed, false);
    assert.equal(memory.collection.rewards[1].state, 'claimable');
    assert.equal(memory.collection.rewards[2].state, 'locked');

    const result = await service.claimTravelAlbumReward('acc', 10);
    const call = sent.find(item => item.method === 'ClaimBookProgressReward');
    assert.ok(call, '应发出 ClaimBookProgressReward');
    assert.equal(call.serviceName, 'gamepb.cardbookpb.CardBookService');
    assert.equal(call.body.toString('hex'), '08021001');
    assert.equal(result.tier, 2);
    assert.deepEqual(result.claimed, [5, 10]);
    assert.equal(result.rewards[0].id, '1002');
    assert.equal(result.rewards[0].count, '200');

    // 进程内 claimedAlbumLocal 兜底：后续 GetCardBook 即使未返第 2 档也应标为已领
    const afterMemory = await service.getTravelMemory();
    assert.equal(afterMemory.collection.rewards[1].claimed, true);
    assert.equal(afterMemory.collection.rewards[1].state, 'claimed');

    await assert.rejects(() => service.claimTravelAlbumReward('acc', 99), /无效的集卡进度档位/);
});

test('五档集卡奖励使用独立档位，重新创建服务从回包恢复已领状态', async () => {
    const types = await loadTypes();
    const harness = buildHarness(types, { ...replies, ClaimBookProgressReward: '' });
    const targets = [5, 10, 20, 30, 40];
    for (const [index, target] of targets.entries()) {
        const result = await harness.service.claimTravelAlbumReward('acc', target);
        assert.equal(harness.sent.at(-1).body.toString('hex'), `080${index + 1}1001`);
        assert.equal(result.target, target);
        assert.equal(result.tier, index + 1);
    }
    const book = types.CardBookGetCardBookReply;
    const restarted = buildHarness(types, {
        ...replies,
        GetCardInbox: '',
        GetCardBook: Buffer.from(book.encode(book.fromObject({ albums: [{ book: 1, claimed: [1, 2, 3, 4, 5] }] })).finish()).toString('hex'),
    });
    const memory = await restarted.service.getTravelMemory();
    assert.deepEqual(memory.collection.rewards.map(row => row.claimed), [true, true, true, true, true]);
});

test('集卡奖励拒绝只有明确已领取才记为已领，请求繁忙和重复请求保留可重试状态', async () => {
    const types = await loadTypes();
    const replies_ = { ...replies, GetCardBook: '', GetCardInbox: '' };
    for (const message of ['请求过于频繁', '重复请求，请稍后重试', 'already processing']) {
        const harness = buildHarness(types, replies_, { ClaimBookProgressReward: { code: 1000032, message } });
        await assert.rejects(() => harness.service.claimTravelAlbumReward('acc', 10), { code: 'TRAVEL_REJECTED' });
        const memory = await harness.service.getTravelMemory();
        assert.equal(memory.collection.rewards[1].claimed, false);
    }
    const already = buildHarness(types, replies_, { ClaimBookProgressReward: { code: 123, message: '该奖励已领取' } });
    const result = await already.service.claimTravelAlbumReward('acc', 10);
    assert.equal(result.alreadyClaimed, true);
    assert.equal((await already.service.getTravelMemory()).collection.rewards[1].claimed, true);
});

test('单宠缺粮只按确认的缺口补购，做客同游禁止触发补购，购买后库存未到账或价格变化时不出发', async () => {
    const types = await loadTypes();
    const catalog = require('../src/activity-data/travel-2026122501.json');
    const food = catalog.foods[0];
    const goodsId = String(food.shop.goods_id);
    const currencyId = String(food.shop.currency_id || 1001);
    const total = Number(food.shop.price) * 2;
    const guestHarness = buildHarness(types, replies);
    await assert.rejects(
        () => guestHarness.service.placeTravelItem('acc', {
            foodId: String(food.food_id), dogId: '90031', foodCount: 3, buyMissingFood: true,
            companionUid: '1006806548', inviteCode: 'test-invite', expectedFoodCost: { goodsId, currencyId, count: 2, total },
        }),
        /接受同游邀请无需补购食物/,
    );
    const input = { foodId: String(food.food_id), dogId: '90031', foodCount: 3, buyMissingFood: true,
        expectedFoodCost: { goodsId, currencyId, count: 2, total } };
    for (const mode of ['confirmed', 'price-changed', 'not-arrived']) {
        let held = 1;
        const calls = [];
        const harness = buildHarness(types, replies, {}, [], {
            getBag: async () => ({ items: [{ id: food.food_id, count: held }, { id: Number(currencyId), count: total * 10 }] }),
            sendMsgAsync: async (_service, method, body) => {
                calls.push(method);
                if (method === 'BuyGoods') {
                    assert.equal(Number(types.BuyGoodsRequest.decode(body).num), 2);
                    if (mode === 'confirmed') held += 2;
                    return { body: Buffer.alloc(0), meta: { error_code: 0 } };
                }
                if (method === 'GetTravelInfo') {
                    const type = types.TravelGetTravelInfoReply;
                    const current = type.toObject(type.decode(hex(fixture.replies.GetTravelInfo)), { longs: String });
                    current.data.remaining = [{ id: food.food_id, count: held }];
                    current.data.foods.find(row => String(row.food_id) === String(food.food_id)).unlocked = 1;
                    return { body: Buffer.from(type.encode(type.fromObject(current)).finish()), meta: { error_code: 0 } };
                }
                return { body: hex(method === 'PlaceItem' ? fixture.replies.PlaceItem : fixture.replies.GetTravelInfo), meta: { error_code: 0 } };
            },
        });
        if (mode === 'confirmed') {
            const result = await harness.service.placeTravelItem('acc', input);
            assert.equal(result.supply.count, 2);
            assert.equal(calls.filter(method => method === 'BuyGoods').length, 1);
            assert.ok(calls.indexOf('BuyGoods') < calls.indexOf('PlaceItem'));
        }
        else {
            const body = mode === 'price-changed' ? { ...input, expectedFoodCost: { ...input.expectedFoodCost, total: total + 1 } } : input;
            await assert.rejects(harness.service.placeTravelItem('acc', body));
            assert.equal(calls.includes('PlaceItem'), false);
            if (mode === 'price-changed') assert.equal(calls.includes('BuyGoods'), false);
        }
    }
});

test('分区刷新：trip/memory 跳过无关 RPC，invites 在部分失败时标记 degraded', async () => {
    const types = await loadTypes();
    const tripHarness = buildHarness(types, { ...replies, GetDogInfo: '' });
    await tripHarness.service.getTravelTrip();
    const tripMethods = new Set(tripHarness.sent.map(item => item.method));
    assert.ok(tripMethods.has('GetTravelInfo'));
    assert.ok(!tripMethods.has('GetCardBook'), 'trip 分区不应查卡册');
    assert.ok(!tripMethods.has('ListSentInvites'), 'trip 分区不应查邀请列表');
    assert.ok(!tripMethods.has('GetMap'), 'trip 分区不应查地图');

    const memHarness = buildHarness(types, { ...replies, GetCardBook: '', GetCardInbox: '' });
    await memHarness.service.getTravelMemory();
    const memMethods = new Set(memHarness.sent.map(item => item.method));
    assert.ok(memMethods.has('GetCardBook'));
    assert.ok(!memMethods.has('GetDogInfo'), 'memory 分区不应查守护犬');
    assert.ok(!memMethods.has('ListSentInvites'), 'memory 分区不应查邀请列表');

    const degradedHarness = buildHarness(types, { ...replies, ListSentInvites: fixture.replies.ListSentInvites }, {
        ListReceivedInvites: { code: 1000032, message: '请求过于频繁' },
    });
    const invites = await degradedHarness.service.getTravelInvites();
    assert.equal(invites.degraded, true, 'ListReceivedInvites 失败时应标记 degraded');
    assert.ok(invites.sent.length > 0);
});
