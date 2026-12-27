import { randomUUID } from 'node:crypto';
import catalog from '../../activity-data/travel-2026122501.json';

export {};

/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501 / 组 2026122500，type 23）。
 *
 * 协议来自 2026-12-11 的 WebSocket 抓包，字段号见 docs/travel-protocols.md 与
 * core/src/proto/travelpb.proto。这里只做三件事：读状态、DTO 化、发动作。
 *
 * 已实测的动作：
 *   PlaceItem   出发（28B 请求，回包全量状态）
 *   SendInvite  邀请好友（uid 用 varint 字节塞进 bytes 字段）
 *   ClaimInitialItem 领初始道具（幂等）
 *
 * 同游的「接受 / 拒绝」抓包里没有出现过（当时没人邀请），方法名与参数
 * 未证实，集中放在 INVITE_ACTIONS 里，等一次真机抓包再改这一处即可。
 */



const ACTIVITY_ID = '2026122501';
const ACTIVITY_GROUP_ID = '2026122500';
const TRAVEL_SERVICE = 'gamepb.travelpb.TravelService';
const DOG_SERVICE = 'gamepb.dogpb.DogService';
/** 明信片卡册（赠送/索要额度、好友持卡、碎片解锁），见 cardbookpb.proto */
const CARD_BOOK_SERVICE = 'gamepb.cardbookpb.CardBookService';
const FRAGMENT_ITEM_ID = '1010';

/** 狗与食物的默认选择：配置表里 speed 最高的狗、level 1 的第一种食物。 */
const DEFAULT_DOG_ID = '90031';
const DEFAULT_FOOD_ID = '8010011';
const DEFAULT_TOY_ID = '70110003';

/**
 * 同游的接受 / 拒绝方法名未经抓包证实。服务端若不存在该方法会返回非 0
 * error_code，错误信息里会带上方法名，方便一次定位后回来改这里。
 */
const INVITE_ACTIONS = {
    accept: 'AcceptInvite',
    refuse: 'RefuseInvite',
};

/**
 * 好友状态位（ListSentInvites 的 entry.field 5）。
 *
 * 2026-12-11 实测：1=可邀请 / 3=好友旅行中 / 4=疲劳中 / 6=已同行。
 * 其中 4 是 16:10 那份「疲劳中.har」里抓到的：同一个好友（风筝有风 1006806548）
 * 在前一次调用里还是 1，收回宠物后变成 4，界面按钮同步变成灰色「疲劳中」，
 * 其余字段（f14/f19/f25/f26）完全没变，所以 4 就是疲劳状态而不是别的语义。
 *
 * 客户端没有「状态码 → 文案」的静态配置表（TravelBase 只有 invite_minutes=60 与
 * explore_reduce_cap=2000，TravelCity/TravelDog 等表里也没有 friend state 枚举），
 * 文案是客户端硬编码的，这里按实测值同样硬编码。
 */
const FRIEND_STATE = {
    INVITABLE: 1,   // 可邀请
    TRAVELING: 3,   // 好友自己在旅行中，按钮置灰并显示已旅行时长
    FATIGUED: 4,    // 好友的宠物疲劳中，暂不可邀请
    COMPANION: 6,   // 已经结伴同行，不能重复邀请
};

/** 出发后 60 分钟内可邀请同游：配置 TravelBase.invite_minutes=60，界面从 59:48 开始倒数。 */
const INVITE_WINDOW_SEC = 3600;

const cardById: Map<string, any> = new Map((catalog.cards || []).map((card: any) => [String(card.id), card]));
const cityById: Map<string, any> = new Map((catalog.cities || []).map((city: any) => [String(city.city_id), city]));
const foodById: Map<string, any> = new Map((catalog.foods || []).map((food: any) => [String(food.food_id), food]));
const toyById: Map<string, any> = new Map((catalog.toys || []).map((toy: any) => [String(toy.toy_id), toy]));
const dogById: Map<string, any> = new Map((catalog.dogs || []).map((dog: any) => [String(dog.dog_id), dog]));
const skillById: Map<string, any> = new Map((catalog.skills || []).map((skill: any) => [String(skill.skill_id), skill]));
const levelRows: any[] = (catalog.levels || []).slice().sort((a: any, b: any) => Number(a.level) - Number(b.level));
/** 解锁一张明信片要的碎片数集合：界面上显示「每张 10~60 个」用 */
const fragmentCosts: number[] = (catalog.cards || [])
    .map((card: any) => Number(card.cost) || 0)
    .filter((cost: number) => cost > 0);

/** 卡片归属城市：同一张卡可能被多个城市共用，这里只取第一个，用于展示。 */
const cardCityName: Map<string, string> = new Map();
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) {
        const key = String(cardId);
        if (!cardCityName.has(key)) cardCityName.set(key, String(city.name || ''));
    }
}
const allCardIds: string[] = [];
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) allCardIds.push(String(cardId));
}
const uniqueCardIds: string[] = [...new Set(allCardIds)];

function createTravelService(deps: any) {
    const {
        types, sendMsgAsync, getBag, getBagItems, getServerTimeSec,
        int64String: str, int64Number: num, itemDto, businessError,
        serializeMutation,
    } = deps;

    const fail = (message: string, code = 'TRAVEL_UNAVAILABLE') => {
        throw businessError(code, message);
    };
    const receipts = deps.travelReceipts || require('../travel-receipts').currentTravelReceipts();
    const tripReceiptKey = (data: any) => {
        const begin = [data?.trip?.begin_time, data?.trip?.field_3, data?.letters?.[0]?.begin_time].map(value => Number(num(value))).find(value => value > 0);
        const settled = settleKey(data);
        return begin ? `begin:${begin}` : settled ? `settle:${settled}` : '';
    };

    /**
     * 已领过的结算单标识（进程内缓存）。
     * 逐帧对照 5 份抓包：领完 ClaimSettle 的回包带 field_1=0x65、status 1→0；
     * 但运行日志（2026-12-11 17:54~18:50）显示服务端过一段时间仍会下发同一份结算单、
     * 却不带 0x65，此时再发 ClaimSettle 回 code=1049013「没有可领取的结算」。
     * 只靠回包标记判定会一直误判成「待领」，自动出游被「先结算再出发」永久卡住，
     * 所以额外记下结算单的稳定标识（城市 + 归家时刻），标记丢失也不再重复领。
     */
    const claimedSettleKeys = new Set<string>();
    const friendNames = new Map<string, string>();
    function rememberFriendName(uid: string, nickname: string) {
        const cleanUid = String(uid || '').trim();
        const cleanName = String(nickname || '').trim();
        if (cleanUid && cleanUid !== '0' && cleanName) friendNames.set(cleanUid, cleanName);
    }
    function unpackVarints(raw: any): number[] {
        if (!raw || typeof raw.length !== 'number' || !raw.length) return [];
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        const out: number[] = [];
        let i = 0;
        while (i < buf.length) {
            let value = 0;
            let shift = 0;
            while (i < buf.length) {
                const byte = buf[i++]!;
                value += (byte & 0x7F) * (2 ** shift);
                if ((byte & 0x80) === 0) break;
                shift += 7;
            }
            if (value > 0) out.push(value);
        }
        return out;
    }
    function settleKey(data: any): string {
        const cities = Array.isArray(data?.settle?.cities) ? data.settle.cities : [];
        if (!cities.length) return '';
        return cities.map((row: any) => `${str(row?.city_id)}:${str(row?.end_time)}:${num(row?.field_3)}`).join('|');
    }
    function markSettleClaimed(data: any) {
        const key = settleKey(data) || tripReceiptKey(data);
        if (key) claimedSettleKeys.add(key);
    }
    /** 读到「已领」特征（0x65 标记或 status=0）就记住这份结算单。 */
    function noteSettleState(data: any) {
        const settle = data?.settle;
        const cities = Array.isArray(settle?.cities) ? settle.cities : [];
        if (!cities.length) return;
        const flag = settle?.field_1;
        const claimedFlag = flag != null && Number(flag.length || 0) > 0;
        if (claimedFlag || (num(data?.status) <= 0 && !hasReturnedRewards(data))) markSettleClaimed(data);
    }

    /** uid 在协议里是「bytes 里塞 varint」，不是 int64 字段，见 SendInviteRequest 注释。 */
    function encodeUidVarint(value: any): Buffer {
        let rest = BigInt(String(value));
        if (rest <= 0n) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        const bytes: number[] = [];
        while (rest >= 128n) {
            bytes.push(Number(rest & 0x7Fn) | 0x80);
            rest >>= 7n;
        }
        bytes.push(Number(rest));
        return Buffer.from(bytes);
    }

    async function rpc(method: string, typeName: string, replyName: string, input: any = {}, tolerateDecodeError = false): Promise<any> {
        const type = types[typeName];
        if (!type) fail(`协议类型缺失: ${typeName}`, 'TRAVEL_PROTO_MISSING');
        const request = type.encode(type.fromObject(input)).finish();
        const { body, meta } = await sendMsgAsync(TRAVEL_SERVICE, method, Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            throw Object.assign(businessError('TRAVEL_REJECTED', `${method} 被服务端拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`), { confirmedRejected: true });
        }
        const replyType = types[replyName];
        if (!replyType) fail(`协议类型缺失: ${replyName}`, 'TRAVEL_PROTO_MISSING');
        try {
            return replyType.decode(body);
        } catch (error) {
            if (tolerateDecodeError) return { __decodeFailed: true };
            throw error;
        }
    }

    function plainReply(reply: any): any {
        return reply && reply.data ? reply.data : reply;
    }

    /** 读一次背包：明信片、文创藏品、卡牌碎片都要用，避免同一个接口打三次。 */
    async function readBagItems(): Promise<any[]> {
        try {
            const bag = await getBag();
            return getBagItems(bag) || [];
        } catch {
            return [];
        }
    }

    /** 背包里的卡片集合：明信片没有单独的已收录接口，用背包数量判定。 */
    function ownedCardIds(items: any[]): Set<string> {
        return new Set(items
            .filter((item: any) => cardById.has(str(item?.id)))
            .map((item: any) => str(item.id)));
    }

    /** 背包里每个道具的持有数量（id → count）。 */
    function countById(items: any[]): Map<string, number> {
        const map = new Map<string, number>();
        for (const item of items) {
            const id = str(item?.id);
            if (!id || id === '0') continue;
            map.set(id, (map.get(id) || 0) + (num(item?.count) || 0));
        }
        return map;
    }

    /**
     * 当前在农场守护的宠物犬 id。
     *
     * 旅行协议本身不带守护位，只有 DogService.GetDogInfo 的 current_dog_id 有。
     * 守护中的狗不能出游（游戏里点它会弹「守护中」），所以额外读一次 DogInfo；
     * 读失败就当作「没有守护宠物」，不阻塞旅行主流程。
     */
    async function readGuardDogId(): Promise<string> {
        try {
            const type = types.GetDogInfoRequest;
            if (!type) return '';
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'GetDogInfo', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return '';
            const reply = types.GetDogInfoReply.decode(body);
            const raw = reply?.current_dog_id;
            const id = raw == null ? '' : String(str(raw));
            return id === '0' ? '' : id;
        } catch {
            return '';
        }
    }

    /**
     * 玩家卡册里已收录的明信片（CardBookService.GetCardBook）。
     *
     * 明信片是独立卡册系统，不一定出现在 ItemService.Bag 里；只读背包会把已拥有的
     * 卡全判成未收录、界面一片灰。
     *
     * 2026-12-11「图标解锁.har」实测（卡册已有 1 张「茶馆」）：
     * 请求 4B = 08011000 = {1:book_id=1, 2:0}；
     * 回包 24B = {1:[{1:1700001, 2:1, 4:1796984502, 5:1, 6:90003, 8:90031}]}。
     * 卡册 0 张时回包是 0 字节，说明只下发已拥有的卡。
     */
    /**
     * 已领图鉴档位的进程内兜底（门槛口径 5/10/20/30/40）。
     * GetCardBook 抓包回包不下发 albums 字段，因此将本次进程内领取成功或已领取的档位缓存下来，
     * 避免面板与自动化重复把已领档位标为可领。
     */
    const claimedAlbumLocal = new Set<number>();

    /** 将服务端 album.claimed（1 起档位序号，兼容直接返回门槛的旧形态）映射为门槛集合。 */
    function claimedAlbumTargets(values: any): Set<number> {
        const rewards = catalog.collection_rewards || [];
        const targets = new Set<number>();
        for (const raw of values || []) {
            const value = Number(raw);
            if (!Number.isFinite(value) || value <= 0) continue;
            const byIndex = rewards[value - 1];
            const indexed = Number(byIndex?.target);
            if (Number.isFinite(indexed) && indexed > 0) {
                targets.add(indexed);
            } else if (rewards.some((row: any) => Number(row?.target) === value)) {
                targets.add(value);
            }
        }
        return targets;
    }

    async function readCardBookState(): Promise<{ cards: Map<string, { count: number; isNew: boolean }>; claimedAlbums: Set<number>; albumKnown: boolean }> {
        try {
            const type = types.CardBookGetCardBookReply;
            if (!type) return { cards: new Map(), claimedAlbums: new Set(claimedAlbumLocal), albumKnown: claimedAlbumLocal.size > 0 };
            // proto3 会省略默认值 0，这里按抓包原样发送 4B 请求
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetCardBook', Buffer.from('08011000', 'hex'));
            if (Number(meta?.error_code ?? 0) !== 0)
                return { cards: new Map(), claimedAlbums: new Set(claimedAlbumLocal), albumKnown: claimedAlbumLocal.size > 0 };
            const reply = type.decode(body || new Uint8Array());
            const cards = new Map<string, { count: number; isNew: boolean }>();
            for (const row of reply?.cards || []) {
                const count = num(row?.count);
                if (count > 0) {
                    cards.set(str(row?.card_id), { count, isNew: num(row?.field_3) === 1 });
                }
            }
            const albums = Array.isArray(reply?.albums) ? reply.albums : [];
            const sichuanAlbum = albums.find((row: any) => num(row?.book) === 1);
            const claimedAlbums = new Set<number>(claimedAlbumLocal);
            for (const target of claimedAlbumTargets(sichuanAlbum?.claimed)) {
                claimedAlbums.add(target);
            }
            const albumKnown = Boolean(sichuanAlbum) || claimedAlbumLocal.size > 0 || (!albums.length && cards.size > 0);
            return { cards, claimedAlbums, albumKnown };
        } catch {
            return { cards: new Map(), claimedAlbums: new Set(claimedAlbumLocal), albumKnown: claimedAlbumLocal.size > 0 };
        }
    }

    /**
     * 明信片每日赠送 / 索要次数（CardBookService.GetDailyQuota，空请求）。
     *
     * 2026-12-11「明信片索要和解锁2.har」实测回包 `{1:3, 2:1}`，与卡册界面
     * 「今日还可赠送 3 · 索要 1」完全一致 → 1=赠送剩余、2=索要剩余。
     * 卡册服务不可用时返回 null，不阻塞旅行主流程。
     */
    async function readCardQuota() {
        try {
            const type = types.CardBookGetDailyQuotaRequest;
            if (!type) return null;
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetDailyQuota', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return null;
            const reply = types.CardBookGetDailyQuotaReply.decode(body);
            return {
                giveLeft: num(reply?.give_left) || 0,
                askLeft: num(reply?.ask_left) || 0,
            };
        } catch {
            return null;
        }
    }

    /**
     * 游历日记（TravelService.GetDiaries）。
     *
     * 回包 field 1 是 repeated TravelDiary，2026-12-11「xin1.har」317B 实测一条：
     *   state=1（已查看）、created_at、content 富文本、city/dog_name、
     *   rewards 是本次全部奖励、date_text/weather、companion_name。
     * 没日记时服务端回 0 字节，这里按空列表处理。
     *
     * content 里只有 <b> 和 <color=#rrggbb> 两种标签，服务端拆成段落给前端，
     * 避免把服务端字符串直接当 HTML 塞进 v-html。
     */
    function stripRichTextTags(raw: unknown): string {
        return String(raw || '')
            .replace(/<br\s*\/?>/gi, ' ')
            .replace(/<\/?(?:[biu]|color(?:=[^>]*)?)>/gi, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function parseDiaryRichText(raw: string) {
        const segments: Array<{ text: string, color: string, bold: boolean }> = [];
        let bold = false;
        let color = '';
        const re = /<(\/?)(b|color)(?:=#([0-9a-fA-F]{6}))?>/g;
        let last = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(raw))) {
            const text = raw.slice(last, match.index);
            if (text) segments.push({ text, color, bold });
            last = re.lastIndex;
            const closing = match[1] === '/';
            if (match[2] === 'b') bold = !closing;
            else color = closing ? '' : `#${match[3] || ''}`;
        }
        const tail = raw.slice(last);
        if (tail) segments.push({ text: tail, color, bold });
        return segments;
    }

    async function readDiaries() {
        try {
            const reply = await rpc('GetDiaries', 'TravelGetDiariesRequest', 'TravelGetDiariesReply', { field_1: 0 });
            const rows: any[] = Array.isArray(reply?.diaries) ? reply.diaries : [];
            return rows
                .map((row: any) => {
                    const raw = String(row.content || '');
                    const segments = parseDiaryRichText(raw);
                    const rewards = (row.rewards || [])
                        .map((item: any) => itemDto(item))
                        .filter((item: any) => item.id && item.id !== '0');
                    return {
                        state: num(row.state) || 0,
                        createdAt: Number(str(row.created_at) || 0),
                        segments,
                        /** 去掉标签的纯文本：列表标题用（界面显示「我和【非仙】的比熊犬…」） */
                        text: segments.map(segment => segment.text).join('').trim(),
                        city: String(row.city_name || row.city || ''),
                        cityId: str(row.field_16 || row.field_8),
                        dogName: String(row.dog_name || ''),
                        dogId: str(row.dog_id),
                        rewards,
                        dateText: String(row.date_text || ''),
                        weather: String(row.weather || ''),
                        companionName: String(row.companion_name || ''),
                        /** 有同游好友时界面打「同游」标签 */
                        together: !!String(row.companion_name || '').trim(),
                    };
                })
                .filter((row: any) => row.createdAt > 0)
                .sort((a: any, b: any) => b.createdAt - a.createdAt);
        } catch {
            return [];
        }
    }

    function cardDto(cardId: string, owned: Set<string>, bookMeta?: Map<string, { count: number; isNew: boolean }>) {
        const id = String(cardId);
        const card = cardById.get(id);
        const meta = bookMeta?.get(id);
        return {
            id,
            name: String(card?.name || id),
            /** 游戏内那句文案（Card.desc，如「戏台变脸，我忍不住轻汪一声」） */
            desc: String(card?.desc || ''),
            rarity: Number(card?.rarity) || 0,
            rarityColor: String(card?.rarity_color || ''),
            /** 界面显示的星数（Card.star_level），与 ItemInfo.rarity 不是一回事 */
            star: Number(card?.star) || Number(card?.rarity) || 1,
            /** 解锁消耗的卡牌碎片数（Card.unlock_fragment_cost：10 / 20 / 60） */
            cost: Number(card?.cost) || 0,
            canExchange: card?.canExchange !== false,
            city: cardCityName.get(id) || '',
            owned: owned.has(id),
            count: meta?.count ?? (owned.has(id) ? 1 : 0),
            isNew: meta?.isNew === true,
            // 卡图来自 extraRes 的 petTravelCards/img_petTravelCard_<n>（n = ItemInfo type37 下标），
            // 前端按 /activity-assets/chuanshu/petTravelCards/<image>.png 取图。
            image: String(card?.image || ''),
        };
    }

    function hasTravelingDog(data: any): boolean {
        const states = Array.isArray(data?.trip?.dog_states) ? data.trip.dog_states : [];
        return states.some((slot: any) => num(slot?.state) === 2);
    }

    function extractPendingRewards(data: any): any[] {
        const groups = Array.isArray(data?.pending?.rewards) ? data.pending.rewards : [];
        const items: any[] = [];
        for (const group of groups) {
            for (const part of Array.isArray(group?.parts) ? group.parts : []) {
                if (!part?.item) continue;
                const dto = itemDto(part.item);
                if (dto.id && dto.id !== '0') {
                    items.push({
                        ...dto,
                        name: dto.name || String(catalog.item_names?.[dto.id] || cardById.get(dto.id)?.name || ''),
                    });
                }
            }
        }
        return items;
    }

    function hasReturnedDog(data: any): boolean {
        return (data?.trip?.dog_states || []).some((dog: any) => num(dog.state) === 3);
    }

    function hasReturnedRewards(data: any): boolean {
        return hasReturnedDog(data) && extractPendingRewards(data).length > 0;
    }

    function settleIsPending(data: any): boolean {
        if (!data || typeof data !== 'object') return false;
        if (num(data?.status) <= 0 && !hasReturnedRewards(data)) return false;
        const settle = data?.settle;
        const flag = settle?.field_1;
        const flagLen = flag == null ? 0 : Number(flag.length || 0);
        if (flagLen > 0) return false;
        const key = settleKey(data) || tripReceiptKey(data);
        if (claimedSettleKeys.has(key) || receipts.has('settle', key)) return false;
        if (hasTravelingDog(data)) return false;
        if (hasReturnedDog(data)) return true;
        const cities = Array.isArray(settle?.cities) ? settle.cities : [];
        if (cities.length > 0) return true;
        // 2026-12-12 实测：部分待结算回包省略 settle.cities，奖励落在 pending(field 5)
        const pendingRewards = Array.isArray(data?.pending?.rewards) ? data.pending.rewards : [];
        return pendingRewards.length > 0;
    }

    function tripDto(data: any) {
        const trip = data?.trip || {};
        const placement = data?.placement || {};
        // field 2 = 每只狗的状态（0 空闲 / 2 旅行中），field 1 = 已解锁的狗
        const states = trip.dog_states || [];
        const pending = settleIsPending(data);
        const traveling = states.find((slot: any) => num(slot.state) === 2)
            || (pending ? states.find((slot: any) => num(slot.state) === 3) : undefined);
        const owned = (trip.owned_dogs || []).map((slot: any) => str(slot.dog_id)).filter(Boolean);
        // str(undefined) 是 '0'（真值），不能直接 ||，这里统一过滤掉占位 0
        const pickDog = (value: any) => {
            const text = str(value);
            return text === '0' ? '' : text;
        };
        const dogId = pickDog(traveling?.dog_id) || pickDog(owned[owned.length - 1]) || DEFAULT_DOG_ID;
        const status = num(data?.status) || 0;
        // PlaceItem 回包只给 field 3/4（出发时刻），权威的 5/6（begin/end）要等下一条 GetTravelInfo。
        // 注意 int64String(缺失) 是字符串 '0'，不能用 || 做回退。
        const timeOf = (primary: any, fallback: any): number => {
            const main = Number(str(primary) || 0);
            return main > 0 ? main : Number(str(fallback) || 0);
        };
        const beginTime = timeOf(trip.begin_time, trip.field_3);
        const endTime = timeOf(trip.end_time, trip.field_4);
        const now = getServerTimeSec();
        const remainingSec = endTime > 0 ? Math.max(0, endTime - now) : 0;
        return {
            status,
            /** 归家后「游历结算」待领（ClaimSettle），前端与自动化都用这个判据 */
            settlePending: pending,
            starterKnown: data?.field_10 != null,
            starterPending: num(data?.field_10?.pending) === 1,
            pendingRewards: pending ? extractPendingRewards(data) : [],
            dogId,
            dogName: dogName(dogId),
            dogAvatar: String(itemDto({ id: dogId, count: 1 })?.image || ''),
            beginTime,
            endTime,
            remainingSec,
            travelMinutes: beginTime > 0 && endTime > beginTime ? Math.round((endTime - beginTime) / 60) : 0,
            inviteCode: String(data?.invite_code || ''),
            food: placement.food ? itemDto(placement.food) : null,
            toy: placement.toy ? itemDto(placement.toy) : null,
            remaining: (data?.remaining || []).map(itemDto),
        };
    }

    /**
     * 宠物犬显示名。
     *
     * 以前给的是「宠物犬 90002（速度 100）」，界面上一眼看不出是哪只狗在旅行；
     * 配置表 TravelPetDog 里有 name（田园犬/牧羊犬/斑点狗/柯基/护主犬/比熊犬），
     * 直接用真实名字，速度换算成百分比后由前端在卡片上显示「旅行加快 +X%」。
     */
    function dogName(dogId: string) {
        const dog = dogById.get(String(dogId));
        const name = String(dog?.name || '').trim();
        if (name)
            return name;
        return dog ? `宠物犬 ${dogId}` : `宠物犬 ${dogId}`;
    }

    function foodDto(food: any, data: any) {
        const id = str(food.food_id);
        const entry = (data?.foods || []).find((row: any) => str(row.food_id) === id);
        const remaining = (data?.remaining || []).find((row: any) => str(row.id) === id);
        const owned = remaining ? num(remaining.count) : 0;
        const rawShop = food.shop || null;
        // TravelFoodEntry.field 8 = {field_1:4, field_2:旅行等级档位}，实测 1/6/11/16/21；
        // field 14 = {title:"最低等级", value:"30"}（value 是字符串），field 3 = 10000/20 交替，即标价。
        const tier = entry?.tier || {};
        const condition = entry?.condition || {};
        // 标价 / 货币 / goods_id 以 Goods.json（MCGoods.shop_id=3）为准；
        // 协议里的 entry_id 恰好等于 Goods.id，抓包买 30001 用的就是它。
        const shop = rawShop ? {
            goodsId: str(rawShop.goods_id || entry?.entry_id || ''),
            price: Number(rawShop.price) || 0,
            currencyId: String(rawShop.currency_id || ''),
            currency: String(rawShop.currency || ''),
            cond: String(rawShop.cond || ''),
            itemCount: Number(rawShop.item_count) || 1,
            oneBuyCount: Number(rawShop.one_buy_count) || 99,
        } : null;
        const price = Number(shop?.price) || Number(str(entry?.field_3) || 0);
        return {
            ...itemDto({ id: food.food_id, count: owned }),
            name: String(food.name || ''),
            image: String(food.icon || ''),
            rarity: Number(food.rarity) || 0,
            rarityColor: String(food.rarity_color || ''),
            desc: stripRichTextTags(food.desc),
            level: Number(food.level) || 1,
            placeMax: Number(food.place_max) || 1,
            // 单份基础时长；出发时按份数线性叠加（实测 2 份宠物香肠 = 8 小时）
            travelMinutes: Number(food.food_traveltime_min) || 0,
            tag: String(food.food_tag || ''),
            effects: stripRichTextTags(food.effects),
            unlocked: entry ? num(entry.unlocked) === 1 : false,
            owned,
            /** 解锁所需旅行等级（服务端档位字段，取不到时用配置里的段位值） */
            unlockLevel: Number(str(tier.field_2) || 0) || Number(food.level) || 1,
            unlockTitle: String(condition.title || ''),
            unlockValue: String(condition.value || ''),
            /** 单份售价：0 表示不需购买（服务端标价 10000 金币 / 20 钻石） */
            price,
            currency: String(shop?.currency || ''),
            shop,
        };
    }

    /** 图鉴：把城市顺带当成「已发现」标记的来源，协议里没有显式的城市发现位。 */
    function collectionDto(
        data: any,
        owned: Set<string>,
        bookMeta?: Map<string, { count: number; isNew: boolean }>,
        claimedAlbums?: Set<number>,
        albumKnown = false,
    ) {
        const cards = uniqueCardIds.map(id => cardDto(id, owned, bookMeta));
        const ownedCount = cards.filter(card => card.owned).length;
        const rewards = (catalog.collection_rewards || []).map((row: any) => {
            const target = Number(row.target);
            const claimed = claimedAlbums?.has(target) === true;
            return {
                id: target,
                target,
                item: itemDto({ id: row.item_id, count: row.count }),
                claimed,
                state: claimed ? 'claimed' : ownedCount >= target ? 'claimable' : 'locked',
            };
        });
        return { total: cards.length, owned: ownedCount, albumKnown, cards, rewards };
    }

    function cityDto(city: any, owned: Set<string>, visited: Set<string>, visitedById?: Map<string, { visits: number; arriveAt: number }>, bookMeta?: Map<string, { count: number; isNew: boolean }>) {
        const cards = (city.card_list || []).map((id: any) => cardDto(String(id), owned, bookMeta));
        const id = str(city.city_id);
        const name = String(city.name || '');
        const mapHit = visitedById?.get(id);
        return {
            id,
            name,
            desc: String(city.desc || ''),
            hidden: !!city.is_lock_hide,
            /**
             * 地图点亮 = GetMap 实测到访、日记里去过这座城，或已经拿到该城的明信片。
             */
            discovered: !!mapHit || visited.has(name) || cards.some(card => card.owned),
            visits: mapHit?.visits ?? 0,
            arriveAt: mapHit?.arriveAt ?? 0,
            cards,
            image: String(city.icon || ''),
            position: city.city_pos || { x: 0, y: 0 },
        };
    }

    function inviteStatusText(state: number, pending: boolean): string {
        if (pending) return '已邀请，等待对方响应';
        if (state === FRIEND_STATE.INVITABLE) return '可邀请同游';
        if (state === FRIEND_STATE.COMPANION) return '已结伴同行';
        if (state === FRIEND_STATE.TRAVELING) return '好友旅行中';
        if (state === FRIEND_STATE.FATIGUED) return '好友宠物疲劳中';
        return '状态以游戏内为准';
    }

    function inviteDto(row: any) {
        const friend = row?.friend || {};
        const uid = str(friend.uid);
        const nickname = String(friend.nickname || '');
        rememberFriendName(uid, nickname);
        const state = num(row?.state) || 0;
        const pending = num(row?.pending) === 1;
        const beginTime = Number(str(row?.begin_time) || 0);
        const endTime = Number(str(row?.end_time) || 0);
        const now = getServerTimeSec();
        return {
            panelOnline: require('../travel-auto').isOnlineTravelPeer(uid),
            uid,
            nickname,
            avatar: String(friend.avatar || ''),
            level: num(friend.level) || 0,
            state,
            pending,
            statusText: inviteStatusText(state, pending),
            beginTime,
            endTime,
            // 界面「旅行中 2时44分」显示的是已经过去的时长，不是剩余时间：
            // 实测两条好友分别为 now-begin 的 164/155 分钟，与截图 2时44分 / 2时35分完全一致。
            elapsedSec: state === FRIEND_STATE.TRAVELING && beginTime > 0 ? Math.max(0, now - beginTime) : 0,
            remainingSec: state === FRIEND_STATE.TRAVELING && endTime > 0 ? Math.max(0, endTime - now) : 0,
            invitedAt: Number(str(friend.invited_at) || 0),
            gifts: (friend.gifts || []).map(itemDto),
        };
    }

    /** 收到的邀请是扁平结构：没有 friend 子消息，也没有等级字段。 */
    function receivedDto(row: any): any {
        const now = getServerTimeSec();
        const uid = str(row?.uid);
        const nickname = String(row?.nickname || '');
        rememberFriendName(uid, nickname);
        const durationMin = num(row?.duration_min) || 0;
        const durationSec = num(row?.duration_sec) || 0;
        const hours = durationSec > 0 ? Math.round(durationSec / 360) / 10 : durationMin > 0 ? Math.round(durationMin / 6) / 10 : 0;
        return {
            uid,
            nickname,
            avatar: String(row?.avatar || ''),
            level: 0,
            state: num(row?.state) || 0,
            statusText: hours > 0 ? `邀请结伴同游 · 约 ${hours} 小时` : '邀请结伴同游',
            durationSec,
            durationMin,
            panelOnline: require('../travel-auto').isOnlineTravelPeer(uid),
            inviteCode: String(row?.invite_code || ''),
            beginTime: 0,
            endTime: 0,
            elapsedSec: 0,
            remainingSec: 0,
            invitedAt: now,
            gifts: [],
        };
    }

    async function readInfo() {
        const reply = await rpc('GetTravelInfo', 'TravelGetTravelInfoReply', 'TravelGetTravelInfoReply');
        const data = plainReply(reply);
        if (!data) fail('服务端未返回旅行状态');
        // 服务端给出「已领」特征时记下结算单，后续回包丢标记也不会再判待领。
        noteSettleState(data);
        return data;
    }

    async function readInvites(serial = false) {
        let sent: PromiseSettledResult<any>;
        let received: PromiseSettledResult<any>;
        if (serial) {
            try {
                sent = { status: 'fulfilled', value: await rpc('ListSentInvites', 'TravelListSentInvitesReply', 'TravelListSentInvitesReply') };
            } catch (reason) {
                sent = { status: 'rejected', reason };
            }
            try {
                received = { status: 'fulfilled', value: await rpc('ListReceivedInvites', 'TravelListReceivedInvitesReply', 'TravelListReceivedInvitesReply') };
            } catch (reason) {
                received = { status: 'rejected', reason };
            }
        } else {
            [sent, received] = await Promise.allSettled([
                rpc('ListSentInvites', 'TravelListSentInvitesReply', 'TravelListSentInvitesReply'),
                rpc('ListReceivedInvites', 'TravelListReceivedInvitesReply', 'TravelListReceivedInvitesReply'),
            ]);
        }
        // 注意两份回包结构不同：sent 是 {friend, state, begin, end}，received 是扁平字段。
        const sentList = sent.status === 'fulfilled' ? (sent.value?.invites || []).map(inviteDto) : [];
        const receivedList = received.status === 'fulfilled' ? (received.value?.invites || []).map(receivedDto) : [];
        const degraded = sent.status === 'rejected' || received.status === 'rejected';
        // 可邀请的排前面，已同行次之，好友旅行中的垫底（与客户端列表顺序一致）
        const rank: Record<number, number> = {
            [FRIEND_STATE.INVITABLE]: 0,
            [FRIEND_STATE.COMPANION]: 1,
            [FRIEND_STATE.TRAVELING]: 2,
            [FRIEND_STATE.FATIGUED]: 3,
        };
        sentList.sort((a: any, b: any) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
        return { sent: sentList, received: receivedList, degraded };
    }

    async function buildTravelActivity(scope: 'all' | 'trip' | 'memory' = 'all') {
        const readAll = scope === 'all';
        const readTrip = readAll || scope === 'trip';
        const readMemory = readAll || scope === 'memory';
        // Keep a travel snapshot from sending a burst of reads over the game connection.
        const data = readTrip ? await readInfo() : null;
        const bagItems = await readBagItems();
        const guardDogId = readTrip ? await readGuardDogId() : '';
        const cardQuota = readMemory ? await readCardQuota() : null;
        const diaries = readAll ? await readDiaries() : [];
        const bookState = readMemory ? await readCardBookState() : { cards: new Map(), claimedAlbums: new Set<number>(), albumKnown: false };
        const mapData = readAll ? await getTravelMap() : { raw: 0, cities: [] };
        const cardInbox = readMemory ? await readCardInbox() : [];
        const bookMeta = bookState.cards;
        const claimedAlbums = bookState.claimedAlbums;
        const albumKnown = bookState.albumKnown;
        // 背包与卡册取并集：卡册是权威来源，背包对已落袋的道具再做一层兜底。
        const owned = ownedCardIds(bagItems);
        for (const id of bookMeta.keys())
            owned.add(id);
        const visitedById = new Map<string, { visits: number; arriveAt: number }>(
            (mapData?.cities || []).map((row: any) => [String(row.id), { visits: Number(row.visits) || 0, arriveAt: Number(row.arriveAt) || 0 }]),
        );
        const counts = countById(bagItems);
        const invites = readAll ? await readInvites(true) : { sent: [], received: [], degraded: false };
        const now = getServerTimeSec();
        const trip = tripDto(data);
        const windows = typeof deps.getActivityWindows === 'function' ? await deps.getActivityWindows() : [];
        const window = windows.find((entry: any) => [ACTIVITY_ID, ACTIVITY_GROUP_ID].includes(String(entry.id)));
        const beginTime = Number(window?.beginTime) || 0;
        const endTime = Number(window?.endTime) || 0;
        /** 日记里出现过的城市 = 地图上要点亮的城 */
        const visitedCities = new Set(diaries.map((row: any) => row.city).filter(Boolean));
        // 已解锁的宠物犬与各自状态：协议只在 trip 里下发这两份列表
        const ownedDogIds = new Set((data?.trip?.owned_dogs || []).map((slot: any) => str(slot.dog_id)));
        const dogStateMap = new Map((data?.trip?.dog_states || []).map((slot: any) => [str(slot.dog_id), num(slot.state)]));
        /**
         * trip.owned_dogs 的 field 2 是**休息结束时间戳**（不是 state）。
         * 2026-12-11 xin2.har：{90031, 1796998839} 配 state=3，正好对应界面「剩余 3时55分29秒」。
         */
        const restEndMap = new Map<string, number>(
            (data?.trip?.owned_dogs || []).map((slot: any) => [str(slot.dog_id), Number(str(slot.state) || 0)] as [string, number]),
        );
        /**
         * 同行好友：TravelData.field 11 是 repeated {uid,nickname,avatar,flag}
         * （2026-12-11「信.har」实测 {1:1224669173, 2:"非仙", 3:头像, 4:1}），人数 = 列表长度。
         * 服务端不发名单的旧场景，再从 ListSentInvites 的 state=6 行兜底。
         */
        const wireCompanions = (data?.companions || [])
            .map((row: any) => ({
                uid: str(row.uid),
                nickname: String(row.nickname || ''),
                avatar: String(row.avatar || ''),
            }))
            .filter((row: any) => row.uid && row.uid !== '0');
        const sentCompanions = (invites.sent || [])
            .filter((row: any) => Number(row.state) === FRIEND_STATE.COMPANION)
            .map((row: any) => ({ uid: row.uid, nickname: row.nickname, avatar: row.avatar }));
        const companions = wireCompanions.length ? wireCompanions : sentCompanions;
        const companionCount = companions.length;
        // 宠物游历等级：basic.field 1 = 等级、field 2 = 当前等级内的经验（结算 259 经验后 1→2、余 59）。
        const level = Math.max(1, num(data?.basic?.level) || 1);
        const exp = Math.max(0, num(data?.basic?.exp) || 0);
        const nextLevel = levelRows.find((row: any) => Number(row.level) === level);
        const nextLevelExp = nextLevel ? Number(nextLevel.exp) || 0 : 0;
        const inviteDeadline = trip.beginTime > 0 ? trip.beginTime + INVITE_WINDOW_SEC : 0;
        return {
            activityId: ACTIVITY_ID,
            groupId: ACTIVITY_GROUP_ID,
            title: '宠物旅行',
            available: !!data?.basic,
            serverTime: now,
            beginTime,
            endTime,
            active: beginTime > 0 && endTime > beginTime && now >= beginTime && now <= endTime,
            trip,
            /** 游历结算待领（TravelData.field 6 结算单，页面「领取」按钮与自动化共用） */
            settlePending: trip.settlePending,
            /** 宠物游历等级与经验（basic.field 1/2）；等级决定食物解锁段位 */
            level,
            exp,
            nextLevelExp,
            levelBenefits: levelRows.filter((row: any) => row.unlock_skill_ids != null).map((row: any) => ({
                level: Number(row.level), unlocked: level >= Number(row.level),
                skills: String(row.unlock_skill_ids).split(';').filter(Boolean).map((id: string) => ({ id, name: String(skillById.get(id)?.name || id), desc: stripRichTextTags(skillById.get(id)?.desc) })),
            })),
            /** 等级解锁的宠物特长（levels[].unlock_skill_ids） */
            levelSkills: (nextLevel?.unlock_skill_ids == null
                ? []
                : String(nextLevel.unlock_skill_ids).split(';').filter(Boolean))
                .map((id: string) => ({
                    id,
                    name: String(skillById.get(id)?.name || id),
                    desc: stripRichTextTags(skillById.get(id)?.desc),
                })),
            /** 当前守护中的宠物犬 id；非空时对应狗卡片要显示「守护中」并提供收回 */
            guardDogId,
            dogs: (catalog.dogs || []).map((dog: any) => {
                const id = str(dog.dog_id);
                const state = dogStateMap.get(id) ?? 0;
                const restEndTime = restEndMap.get(id) || 0;
                const pendingClaim = state === 3 && trip.settlePending;
                const resting = !pendingClaim && (restEndTime > now || (state === 3 && restEndTime === 0));
                return {
                id: str(dog.dog_id),
                name: String(dog.name || ''),
                speed: Number(dog.speed) || 0,
                skills: String(dog.skill_ids || '').split(';').filter(Boolean),
                /** 技能 id → 名称/说明（900 长见识 / 901 导航仪 / 9002101 不白来 / 9003101 伴手礼） */
                skillList: String(dog.skill_ids || '').split(';').filter(Boolean).map((id: string) => ({
                    id,
                    name: String(skillById.get(id)?.name || id),
                    desc: stripRichTextTags(skillById.get(id)?.desc),
                })),
                skillDesc: stripRichTextTags(dog.skill_desc),
                /** 界面「旅行加快 +1% / +2% / +5%」= speed / 100 */
                speedBonus: Math.round((Number(dog.speed) || 0) / 100 * 10) / 10,
                image: String(dog.icon || ''),
                /** 与「看护与喂食」统一的宠物肖像（来源同 pets.ts 的 getItemImageById） */
                avatar: String(itemDto({ id: dog.dog_id, count: 1 })?.image || ''),
                // 协议只在 trip.field 1 下发「已拥有的宠物犬」，不在列表里的就是没解锁
                unlocked: ownedDogIds.has(str(dog.dog_id)),
                state: state === 3 && !resting && !pendingClaim ? 0 : state,
                busy: state === 2,
                resting,
                restEndTime,
                restRemainingSec: Math.max(0, restEndTime - now),
                pendingClaim,
                fatigued: state === 4,
                /** 正在农场守护：必须先收回才能出游（DogService.WithdrawDog） */
                guarding: guardDogId === str(dog.dog_id),
                shop: dog.shop || null,
                };
            }),
            foods: (catalog.foods || []).map((food: any) => foodDto(food, data)),
            // 玩具库存和食物同源于 data.remaining（实测 70110003×2），
            // 之前写死 count:1 导致界面既不显示库存、也判不出没货。
            toys: (catalog.toys || []).map((toy: any) => ({
                ...itemDto({ id: toy.toy_id, count: (() => {
                    const row = (data?.remaining || []).find((item: any) => str(item?.id) === str(toy.toy_id));
                    return row ? num(row.count) : 0;
                })() }),
                name: String(toy.name || ''),
                image: String(toy.icon || ''),
                rarity: Number(toy.rarity) || 0,
                type: String(toy.toy_type || ''),
                desc: stripRichTextTags(toy.desc),
            })),
            cities: (catalog.cities || []).map((city: any) => cityDto(city, owned, visitedCities, visitedById, bookMeta)),
            /** 游历日记：界面上是「日记」本子，条目按时间倒序 */
            diaries,
            collection: collectionDto(data, owned, bookMeta, claimedAlbums, albumKnown),
            cardInbox,
            /**
             * 宠物寄回来的信（TravelData.field 9）。抓包一例：
             * {state:1, letter_id:5, created_at, rewards:[1005×20], dog_id:90003, begin_time}
             */
            letters: (data?.letters || []).map((letter: any) => {
                const dogId = str(letter.dog_id);
                return {
                    state: num(letter.state) || 0,
                    letterId: str(letter.letter_id),
                    createdAt: Number(str(letter.created_at) || 0),
                    beginTime: Number(str(letter.begin_time) || 0),
                    dogId,
                    dogName: dogName(dogId),
                    rewards: (letter.rewards || []).map((item: any) => ({
                        id: str(item.id),
                        count: num(item.count),
                        name: String(catalog.item_names?.[str(item.id)] || ''),
                    })),
                };
            }),
            /** 文创藏品（旅行纪念第二个 tab「蜀不胜数」，ItemInfo type35 组 6） */
            collections: (catalog.collections || []).map((row: any) => {
                const id = str(row.id);
                const held = counts.get(id) || 0;
                const city = String(row.city || '');
                return {
                    id,
                    name: String(row.name || ''),
                    desc: stripRichTextTags(row.desc),
                    effectDesc: stripRichTextTags(row.effect_desc),
                    rarity: Number(row.rarity) || 0,
                    rarityColor: String(row.rarity_color || ''),
                    series: String(row.series || ''),
                    // 素材在 extraRes 的 collectIcon/ 下，前端按前缀找目录
                    image: String(row.icon || ''),
                    /** 出自哪个城市：TravelCity.collect_list 里挂着这件的城（实测熊猫基地） */
                    city,
                    /** 获取途径文案：详情弹层直接用，避免前端再拼一遍 */
                    wayDesc: city ? `在川蜀·${city}旅行中有机会带回` : '川蜀旅途中随机获得',
                    owned: held > 0,
                    count: held,
                };
            }),
            /** 卡牌碎片·川蜀（ItemInfo 1010）：明信片册顶部的持有数 */
            cardChip: {
                id: str(catalog.card_chip?.id || '1010'),
                name: String(catalog.card_chip?.name || '卡牌碎片·川蜀'),
                desc: String(catalog.card_chip?.desc || ''),
                image: String(catalog.card_chip?.icon || ''),
                count: counts.get(str(catalog.card_chip?.id || '1010')) || 0,
                /** 解锁一张明信片需要的碎片区间（Card.unlock_fragment_cost：10/20/60） */
                minCost: fragmentCosts.length ? Math.min(...fragmentCosts) : 0,
                maxCost: fragmentCosts.length ? Math.max(...fragmentCosts) : 0,
            },
            /** 每日赠送 / 索要次数（CardBookService.GetDailyQuota）；读不到时为 null */
            cardQuota,
            /** 行囊购买弹层的钱包余额：1001 金币 / 1004 钻石 / 1005 金豆豆 */
            wallet: {
                gold: counts.get('1001') || 0,
                coupon: counts.get('1002') || 0,
                diamond: counts.get('1004') || 0,
                goldBean: counts.get('1005') || 0,
            },
            claimHistory: receipts.summary(),
            /**
             * 宠物寄信的信纸模板（catalog.letters），与「游历日记」不是一回事：
             * 日记是每次旅行结束生成的记录（GetDiaries），这里只是信纸样式表。
             */
            letterTemplates: (catalog.letters || []).map((letter: any) => ({
                id: str(letter.letter_id),
                content: String(letter.content || ''),
                rewards: String(letter.rewards || ''),
            })),
            invites: {
                ...invites,
                /** 正在同游的好友（TravelData.field 11，兜底用 ListSentInvites state=6） */
                companions,
                inviteCode: String(data?.invite_code || ''),
                companionCount,
                alreadyCompanion: companionCount > 0,
                inviteWindowSec: INVITE_WINDOW_SEC,
                inviteDeadline,
                // TravelData.status 是行程序号（第 2 次出发=2），不能拿来判「旅行中」；
                // 用出发/结束时刻判：正在旅行且出发未超 1 小时窗口才可邀请。
                inviteOpen: trip.beginTime > 0
                    && (trip.endTime <= 0 || now < trip.endTime)
                    && inviteDeadline > now,
            },
            capabilities: {
                place: true,
                claimInitial: true,
                invite: true,
                acceptInvite: false,
            },
        };
    }

    /**
     * 出发：食物 + 玩具（可不带）+ 狗。食物份数以已确认的行囊输入为准。
     *
     * 玩具是可选行囊位：自动化在「玩具库存全为 0」时不带玩具出发，
     * 所以这里允许 toyId 为空串 / 0 / null，空值时请求里直接省略 toy 子消息。
     */
    function normalizePlaceInput(input: any, isGuest = false) {
        const dogId = str(input?.dogId) || DEFAULT_DOG_ID;
        if (!dogById.has(dogId)) fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        if (isGuest) {
            return {
                foodId: '',
                toyId: '',
                dogId,
                foodCount: 0,
                toyCount: 0,
            };
        }
        const foodId = str(input?.foodId) || DEFAULT_FOOD_ID;
        const rawToy = input?.toyId == null ? '' : str(input.toyId);
        const toyId = rawToy === '0' ? '' : rawToy;
        if (!foodById.has(foodId)) fail('食物不存在', 'TRAVEL_INPUT_INVALID');
        if (toyId && !toyById.has(toyId)) fail('玩具不存在', 'TRAVEL_INPUT_INVALID');
        return {
            foodId,
            toyId,
            dogId,
            foodCount: Math.max(1, num(input?.foodCount) || 1),
            toyCount: toyId ? Math.max(1, num(input?.toyCount) || 1) : 0,
        };
    }

    async function placeItem(input: any) {
        // 同游做客出发只派宠物犬，不携带食物与玩具（由发起方准备行囊）。
        const rawCompanion = input?.companionUid == null ? '' : String(input.companionUid).trim();
        const companionUid = rawCompanion === '0' ? '' : rawCompanion;
        const isGuest = Boolean(companionUid);
        const picking = normalizePlaceInput(input, isGuest);
        const rawFlag = Number(input?.companionFlag);
        const companionFlag = companionUid ? (Number.isFinite(rawFlag) && rawFlag > 0 ? Math.floor(rawFlag) : 1) : 0;
        const inviteCode = companionUid ? String(input?.inviteCode || '') : '';
        if (companionUid && !/^[1-9]\d{4,19}$/.test(companionUid))
            fail('同游好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        if (companionUid && !inviteCode)
            fail('同游出发缺少邀请码', 'TRAVEL_INPUT_INVALID');
        if (isGuest && input?.buyMissingFood === true)
            fail('接受同游邀请无需补购食物，请直接选择宠物出发', 'TRAVEL_INPUT_INVALID');
        const sendPlace = () => rpc('PlaceItem', 'TravelPlaceItemRequest', 'TravelPlaceItemReply', isGuest
            ? {
                dog_id: picking.dogId,
                companion_uid: companionUid,
                companion_flag: companionFlag,
                invite_code: inviteCode,
            }
            : {
                food: { id: picking.foodId, count: picking.foodCount },
                // 没玩具就不发这个子消息：proto3 会省略 undefined，服务端按空行囊位处理。
                toy: picking.toyId ? { id: picking.toyId, count: picking.toyCount } : undefined,
                dog_id: picking.dogId,
                companion_uid: 0,
                companion_flag: 0,
                invite_code: '',
            });
        return serializeMutation(async () => {
            let supply: any = null;
            if (input?.buyMissingFood === true) {
                const state = await buildTravelActivity('trip');
                const dog = state.dogs.find((row: any) => String(row.id) === picking.dogId);
                if (state.trip.remainingSec > 0 || state.dogs.some((row: any) => row.busy) || !dog?.unlocked
                    || dog.busy || dog.resting || dog.fatigued || dog.guarding)
                    fail('当前宠物不能出发，已停止补购食物', 'TRAVEL_INPUT_INVALID');
                const food = state.foods.find((row: any) => String(row.id) === picking.foodId);
                const missing = Math.max(0, picking.foodCount - Number(food?.owned || 0));
                if (missing > 0) {
                    const shop = food?.shop;
                    const cost = require('../../config/travel-automation').travelFoodCost(food, missing);
                    const expected = input.expectedFoodCost;
                    if (!food?.unlocked || !shop || !cost || missing > shop.oneBuyCount
                        || !expected || String(expected.goodsId) !== String(shop.goodsId)
                        || Number(expected.count) !== missing || String(expected.currencyId) !== cost.id || Number(expected.total) !== cost.amount)
                        fail('食物缺口或价格已变化，请刷新后重新确认补购', 'TRAVEL_INPUT_INVALID');
                    const wallet = require('../../config/travel-automation').travelWallet(state.wallet);
                    if (wallet[cost.id] === undefined || wallet[cost.id] < cost.amount)
                        fail('补购食物的余额不足', 'TRAVEL_INPUT_INVALID');
                    await purchaseTravelFood(shop.goodsId, missing);
                    const after = await buildTravelActivity('trip');
                    if (Number(after.foods.find((row: any) => String(row.id) === picking.foodId)?.owned || 0) < picking.foodCount)
                        fail('补购结果尚未确认，已停止出发，请刷新核对库存', 'TRAVEL_SUPPLY_PENDING');
                    supply = { foodId: picking.foodId, count: missing, cost };
                }
            }
            let reply: any;
            let autoSettled = false;
            try {
                reply = await sendPlace();
            } catch (error: any) {
                // 1049003「当前不能调整行囊」常见于上一趟游历结算尚未领取，自动补领一次再重发。
                if (!/code=1049003/.test(String(error?.message || '')))
                    throw error;
                const claim = await claimSettleOnce(true);
                if (!claim.claimed) throw error;
                autoSettled = true;
                try {
                    reply = await sendPlace();
                } catch (retryError: any) {
                    if (/code=1049003/.test(String(retryError?.message || '')))
                        fail('上一趟行程的游历结算还没领取，领取后再出发', 'TRAVEL_SETTLE_PENDING');
                    throw retryError;
                }
            }
            const data = plainReply(reply);
            // TravelData.status（field 3）是行程序号不是状态枚举：第 1 次旅行中=1、
            // 领完结算=0、第 2 次出发=2。拿它判成败会把一天内的第 2 次出发
            // 误报成「出发未被服务端接受」（2026-12-12 实测，服务端已受理）。
            // 出发是否被受理看 trip 的出发/结束时刻（PlaceItem 回包写 trip field_3/4）
            // 或狗已进入旅行态；真正被拒绝时 rpc 层会抛网关错误码，走不到这里。
            const trip = data?.trip || {};
            const departed = [trip.field_3, trip.field_4, trip.begin_time, trip.end_time]
                .some((value: any) => Number(str(value) || 0) > 0)
                || (Array.isArray(trip.dog_states)
                    && trip.dog_states.some((slot: any) => num(slot?.state) === 2));
            if (!departed) fail('出发未被服务端接受，请刷新后重试', 'TRAVEL_REJECTED');
            const dto = tripDto(data);
            return { ...dto, ...(autoSettled ? { autoSettled: true } : {}), ...(supply ? { supply } : {}) };
        });
    }

    /** 回读已发邀请列表里某 uid 的行（SendInvite 异常回包时核实邀请是否实际已建立）。 */
    async function findSentInvite(target: string): Promise<{ state: number; pending: boolean } | null> {
        const reply = await rpc('ListSentInvites', 'TravelListSentInvitesReply', 'TravelListSentInvitesReply');
        const row = (reply?.invites || []).find((item: any) => str(item?.friend?.uid) === target);
        return row ? { state: num(row.state) || 0, pending: num(row.pending) === 1 } : null;
    }

    async function sendInvite(uid: any) {
        const target = str(uid);
        if (!/^[1-9]\d{4,19}$/.test(target)) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const reply = await rpc('SendInvite', 'TravelSendInviteRequest', 'TravelSendInviteReply', {
                uid: encodeUidVarint(target),
            });
            const status = num(reply?.status);
            const expires = num(reply?.expire_minutes) || 0;
            const inviteCode = String(reply?.invite_code || '');
            if (!inviteCode && (status !== 0 || expires <= 0)) {
                const row = await findSentInvite(target).catch(() => fail('同游邀请结果无法确认，请刷新邀请名单核对', 'TRAVEL_UNAVAILABLE'));
                // pending=1 或 state=2 表示邀请已发出待响应；6=已同行。
                if (row && (row.pending || row.state === 2 || row.state === FRIEND_STATE.COMPANION)) {
                    return {
                        status,
                        expireMinutes: num(reply?.expire_minutes) || 0,
                        inviteCode: String(reply?.invite_code || ''),
                        note: row.state === FRIEND_STATE.COMPANION ? '该好友已是你的结伴好友' : '邀请已在等待对方响应',
                    };
                }
                fail(`邀请未被服务端接受（status=${status}${row ? `，好友当前状态 ${row.state}` : ''}）`, 'TRAVEL_REJECTED');
            }
            return {
                status,
                expireMinutes: expires,
                inviteCode,
            };
        });
    }

    /**
     * 接受 / 拒绝同游邀请。方法名与参数未经抓包证实（见 INVITE_ACTIONS 注释），
     * 这里按 SendInvite 的同构假设发送 {uid: varint}，失败时把服务端错误原样抛出。
     */
    async function replyInvite(_uid: any, _accept: boolean) {
        fail('当前协议尚未确认同游邀请的接受与拒绝，请在游戏内操作', 'TRAVEL_CAPABILITY_UNVERIFIED');
    }

    /**
     * 收回守护中的宠物犬。
     *
     * 抓包（2026-12-11 三份 HAR 一致）：DogService.WithdrawDog 请求体为空，
     * 回包 4 字节 `08 ...` = {dog_id: 90031}，即刚收回的那只。
     * 收回后 current_dog_id 消失，宠物才能进入旅行。
     */
    async function withdrawGuardDog() {
        return serializeMutation(async () => {
            const type = types.WithdrawDogRequest;
            if (!type) fail('协议类型缺失: WithdrawDogRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'WithdrawDog', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`收回宠物被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.WithdrawDogReply ? types.WithdrawDogReply.decode(body) : {};
            const raw = reply?.dog_id;
            const withdrawn = raw == null ? '' : String(str(raw));
            return { ok: true, dogId: withdrawn === '0' ? '' : withdrawn, guardDogId: '' };
        });
    }

    /**
     * 启用守护（看护）。
     *
     * 抓包「看护和收回.har」2026-12-11：DogService.DeployDog
     *   请求 `08 af bf 05` = {dog_id: 90031}（bodyLen 4）
     *   回包 `08 af bf 05` = {dog_id: 90031}，与请求同值。
     * 守护与旅行只对「同一只狗」互斥：另一只狗在旅行时仍然可以启用这只狗看护，
     * 所以这里不检查 trip 状态，只校验狗存在。
     */
    async function deployGuardDog(dogIdInput: unknown) {
        const dogId = str(dogIdInput);
        if (!dogId || dogId === '0')
            fail('宠物犬 id 无效', 'TRAVEL_INPUT_INVALID');
        // dogById 是配置目录的本地缓存，只在已加载时做校验。
        // 目录为空时不能拦：否则目录未初始化会把合法请求挡成「宠物犬不存在」，
        // 用户只看到一句和真实原因无关的报错。是否可上场交给服务端判定。
        if (dogById.size && !dogById.has(dogId))
            fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.DeployDogRequest;
            if (!type)
                fail('协议类型缺失: DeployDogRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({ dog_id: Number(dogId) })).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'DeployDog', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`启用看护被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.DeployDogReply ? types.DeployDogReply.decode(body) : {};
            const raw = reply?.dog_id;
            const deployed = raw == null ? '' : String(str(raw));
            const guardId = deployed === '0' ? dogId : deployed;
            return { ok: true, dogId: guardId, guardDogId: guardId, name: dogName(guardId) };
        });
    }

    /**
     * 好友持有某张明信片的数量（CardBookService.GetFriendCardCounts，请求 {1:card_id}）。
     *
     * 抓包回包是 repeated {2:[{1:uid, 3:count}]}，实测 4 个好友各 1 张。
     * 索要面板用它列出「谁有这张卡」；只做只读查询，不消耗次数。
     */
    async function readFriendCardCounts(cardIdInput: unknown) {
        const cardId = str(cardIdInput);
        if (!cardId || cardId === '0')
            fail('明信片 id 无效', 'TRAVEL_INPUT_INVALID');
        if (!cardById.has(cardId))
            fail('明信片不存在', 'TRAVEL_INPUT_INVALID');
        const requestType = types.CardBookGetFriendCardCountsRequest;
        const replyType = types.CardBookGetFriendCardCountsReply;
        if (!requestType || !replyType)
            fail('协议类型缺失: GetFriendCardCounts', 'TRAVEL_PROTO_MISSING');
        const request = requestType.encode(requestType.fromObject({ card_id: Number(cardId) })).finish();
        const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetFriendCardCounts', Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`查询好友持卡失败（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
        }
        const reply = replyType.decode(body);
        return (reply.counts || [])
            .map((row: any) => {
                const uid = str(row.uid);
                return {
                    uid,
                    name: friendNames.get(uid) || '',
                    count: num(row.count) || 0,
                    tradeable: num(row.valid) === 1,
                };
            })
            .filter((row: any) => row.uid && row.uid !== '0');
    }

    async function readCardInbox() {
        try {
            const replyType = types.CardBookGetCardInboxReply;
            if (!replyType) return [];
            const requestType = types.CardBookGetCardInboxRequest;
            const request = requestType ? requestType.encode(requestType.fromObject({})).finish() : Buffer.alloc(0);
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetCardInbox', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return [];
            const reply = replyType.decode(body || new Uint8Array());
            return (reply?.messages || [])
                .map((row: any) => {
                    const uid = str(row.uid);
                    const nickname = String(row.nickname || '');
                    const cardId = str(row.card_id);
                    rememberFriendName(uid, nickname);
                    return {
                        message: String(row.message || ''),
                        kind: num(row.kind),
                        uid,
                        cardId,
                        cardName: String(cardById.get(cardId)?.name || cardId),
                        createdAt: num(row.created_at),
                        nickname,
                    };
                })
                .filter((row: any) => row.message && row.cardId && row.cardId !== '0');
        } catch {
            return [];
        }
    }

    function cardMessageId(value: unknown): string {
        const message = String(value || '');
        if (!/^[\w-]{8,192}$/.test(message)) fail('明信片消息无效，请刷新收件箱', 'TRAVEL_INPUT_INVALID');
        return message;
    }

    async function sendCardOrder(method: 'GiftCard' | 'RequestCard', uidInput: unknown, cardIdInput: unknown) {
        const label = method === 'GiftCard' ? '赠送' : '索要';
        const uid = str(uidInput);
        if (!/^[1-9]\d{4,19}$/.test(uid))
            fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        const cardId = str(cardIdInput);
        const card = cardById.get(cardId);
        if (!card)
            fail('明信片不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.CardBookCardOrderRequest;
            if (!type)
                fail('协议类型缺失: CardOrderRequest', 'TRAVEL_PROTO_MISSING');
            const request = randomUUID();
            const payload = type.encode(type.fromObject({ request, uid: Number(uid), card_id: Number(cardId) })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, method, Buffer.from(payload));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `${label}明信片被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            const replyType = method === 'GiftCard' ? types.CardBookGiftCardReply : types.CardBookRequestCardReply;
            const reply = replyType ? replyType.decode(body || new Uint8Array()) : ({} as any);
            return {
                ok: true,
                method,
                request,
                uid,
                cardId,
                name: String(card.name || ''),
                giftsLeft: method === 'GiftCard' ? num(reply?.gifts_left) : undefined,
                askLeft: method === 'RequestCard' ? num(reply?.ask_left) : undefined,
            };
        });
    }

    async function claimCardGift(messageInput: unknown) {
        const message = cardMessageId(messageInput);
        return serializeMutation(async () => {
            const type = types.CardBookClaimCardGiftRequest;
            if (!type)
                fail('协议类型缺失: ClaimCardGiftRequest', 'TRAVEL_PROTO_MISSING');
            const payload = type.encode(type.fromObject({ message })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'ClaimCardGift', Buffer.from(payload));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `收取赠卡被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            const replyType = types.CardBookClaimCardGiftReply;
            const reply = replyType ? replyType.decode(body || new Uint8Array()) : ({} as any);
            const rewards = (reply?.rewards || []).map((item: any) => {
                const dto = itemDto(item);
                return { ...dto, name: dto.name || String(catalog.item_names?.[dto.id] || cardById.get(dto.id)?.name || '') };
            });
            const cardId = str(reply?.card?.card_id);
            return {
                ok: true,
                message,
                cardId: cardId === '0' ? '' : cardId,
                name: String(cardById.get(cardId)?.name || ''),
                count: num(reply?.card?.count),
                rewards,
                fragments: rewards.some((item: any) => item.id === FRAGMENT_ITEM_ID),
            };
        });
    }

    async function agreeCardRequest(messageInput: unknown) {
        const message = cardMessageId(messageInput);
        return serializeMutation(async () => {
            const type = types.CardBookAgreeCardRequestRequest;
            if (!type)
                fail('协议类型缺失: AgreeCardRequestRequest', 'TRAVEL_PROTO_MISSING');
            const payload = type.encode(type.fromObject({ message })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'AgreeCardRequest', Buffer.from(payload));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `同意求卡被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            const replyType = types.CardBookAgreeCardRequestReply;
            const reply = replyType ? replyType.decode(body || new Uint8Array()) : ({} as any);
            const cardId = str(reply?.card?.card_id);
            return { ok: true, message, cardId, name: String(cardById.get(cardId)?.name || ''), giftsLeft: num(reply?.gifts_left) };
        });
    }

    async function declineCardRequest(messageInput: unknown) {
        const message = cardMessageId(messageInput);
        return serializeMutation(async () => {
            const type = types.CardBookRejectCardRequestRequest;
            if (!type)
                fail('协议类型缺失: RejectCardRequestRequest', 'TRAVEL_PROTO_MISSING');
            const payload = type.encode(type.fromObject({ message })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'RejectCardRequest', Buffer.from(payload));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `谢绝求卡被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            void body;
            return { ok: true, message };
        });
    }

    async function markCardsRead(idsInput: unknown) {
        const ids = (Array.isArray(idsInput) ? idsInput : [idsInput])
            .map((value: any) => str(value))
            .filter((id: string) => id && id !== '0' && cardById.has(id));
        if (!ids.length)
            fail('没有需要标记的明信片', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.CardBookClearNewCardsRequest;
            if (!type)
                fail('协议类型缺失: ClearNewCardsRequest', 'TRAVEL_PROTO_MISSING');
            const payload = type.encode(type.fromObject({ card_ids: ids.map(Number) })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'ClearNewCards', Buffer.from(payload));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `标记已读被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            void body;
            return { ok: true, ids };
        });
    }

    /**
     * 领取明信片图册收集进度奖励（CardBookService.ClaimBookProgressReward）。
     * 请求参数：field_1 为档位序号 1..5，reward 为图册 1。
     * 回包 { items: 奖励道具, album: { book: 1, claimed: [已领档位序号] } }。
     */
    async function claimTravelAlbumReward(rewardIdInput: unknown) {
        const inputVal = Math.floor(num(rewardIdInput));
        const rewardRows = catalog.collection_rewards || [];
        let tierIndex = rewardRows.findIndex((row: any) => Number(row?.target) === inputVal) + 1;
        if (tierIndex <= 0 && inputVal >= 1 && inputVal <= rewardRows.length) {
            tierIndex = inputVal;
        }
        const rewardTarget = tierIndex > 0 ? Number(rewardRows[tierIndex - 1]?.target) : 0;
        if (!Number.isFinite(tierIndex) || tierIndex <= 0 || !Number.isFinite(rewardTarget) || rewardTarget <= 0)
            fail('无效的集卡进度档位', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const replyType = types.CardBookClaimBookProgressRewardReply;
            if (!replyType)
                fail('协议类型缺失: ClaimBookProgressReward', 'TRAVEL_PROTO_MISSING');
            const payload = Buffer.from([0x08, tierIndex, 0x10, 0x01]);
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'ClaimBookProgressReward', payload);
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                if (/已领取|已领过|already\s+claimed/i.test(detail)) {
                    claimedAlbumLocal.add(rewardTarget);
                    return { ok: true, alreadyClaimed: true, tier: tierIndex, rewardId: rewardTarget, target: rewardTarget, rewards: [], claimed: [...claimedAlbumLocal] };
                }
                fail(detail || `领取集卡进度奖励被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            const reply = replyType.decode(body || new Uint8Array());
            const rewards = (reply?.items || []).map((item: any) => {
                const dto = itemDto(item);
                return { ...dto, name: dto.name || String(catalog.item_names?.[dto.id] || cardById.get(dto.id)?.name || '') };
            });
            const claimedSet = claimedAlbumTargets(reply?.album?.claimed);
            claimedSet.add(rewardTarget);
            for (const target of claimedSet) claimedAlbumLocal.add(target);
            const claimed = [...claimedSet].sort((a, b) => a - b);
            return { ok: true, alreadyClaimed: false, tier: tierIndex, rewardId: rewardTarget, target: rewardTarget, rewards, claimed };
        });
    }

    /**
     * 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment，请求 {1:card_id}）。
     *
     * 抓包实测：碎片不足时服务端回 error_code=1000019、error_message="卡牌碎片·川蜀不足"，
     * 这里把服务端原文直接抛出去，界面就能显示「还差 N 个碎片」这类可操作提示，
     * 而不是笼统的「操作失败」。成功回包没抓到，状态靠重新读背包判定。
     */
    async function unlockCardByFragment(cardIdInput: unknown) {
        const cardId = str(cardIdInput);
        if (!cardId || cardId === '0')
            fail('明信片 id 无效', 'TRAVEL_INPUT_INVALID');
        const card = cardById.get(cardId);
        if (!card)
            fail('明信片不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.CardBookUnlockCardByFragmentRequest;
            if (!type)
                fail('协议类型缺失: UnlockCardByFragmentRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({ card_id: Number(cardId) })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'UnlockCardByFragment', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `解锁被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            return {
                ok: true,
                cardId,
                name: String(card.name || ''),
                cost: Number(card.cost) || 0,
            };
        });
    }

    async function claimInitialItem() {
        return serializeMutation(async () => {
            let reply: any;
            try {
                reply = await rpc('ClaimInitialItem', 'TravelClaimInitialItemReply', 'TravelClaimInitialItemReply');
            } catch (error: any) {
                const text = String(error?.message || error || '');
                if (!/1049017|初始道具已领取/.test(text)) throw error;
                return { ok: true, alreadyClaimed: true, trip: null };
            }
            return { ok: true, alreadyClaimed: false, trip: tripDto(plainReply(reply)) };
        });
    }

    /**
     * 领取宠物寄回的信件奖励。
     *
     * 2026-12-11「信.har」：请求 `08 01` = {letter_state:1}（bodyLen 2），
     * 回包 `0a05 08 ed 07 10 14` = repeated Item：[{id:1005, count:20}]（20 金豆豆）。
     * 请求里的 1 与 TravelLetter.letter_id(5) 无关，按「领取待领信件」的标记位发。
     */
    async function claimTravelLetter() {
        return serializeMutation(async () => {
            const before = plainReply(await readInfo());
            const reply = await rpc('ClaimLetter', 'TravelClaimLetterRequest', 'TravelClaimLetterReply', { letter_state: 1 });
            const rewards = (reply?.rewards || []).map((item: any) => ({
                id: str(item.id),
                count: num(item.count),
            }));
            const rewardItems = rewards.map((item: any) => {
                const dto = itemDto(item);
                return {
                    ...dto,
                    count: item.count,
                    name: dto.name || String(catalog.item_names?.[item.id] || cardById.get(item.id)?.name || ''),
                };
            });
            const letter = (before.letters || []).find((row: any) => Number(row.state) === 1);
            if (letter) receipts.record('letter', `${tripReceiptKey(before)}:${str(letter.letter_id)}:${str(letter.created_at)}`, tripReceiptKey(before), rewardItems, getServerTimeSec());
            return { ok: true, rewards, rewardItems };
        });
    }

    async function claimSettleOnce(retryAfterRejectedDeparture = false): Promise<{ claimed: boolean; trip: any; rewards: any[] }> {
        const before = await readInfo().then(plainReply);
        const pending = settleIsPending(before);
        const beforeKey = settleKey(before) || tripReceiptKey(before);
        if (receipts.has('settle', beforeKey) || (!pending && !retryAfterRejectedDeparture)) {
            return { claimed: false, trip: tripDto(before), rewards: [] };
        }
        let reply: any;
        try {
            reply = await rpc('ClaimSettle', 'TravelClaimSettleRequest', 'TravelClaimSettleReply', {});
        } catch (error: any) {
            const text = String(error?.message || error || '');
            if (!/1049013|没有可领取的结算/.test(text)) throw error;
            let data: any = null;
            try { data = plainReply(await readInfo()); }
            catch { /* 读状态失败也不影响后续按 status / 缓存判定 */ }
            if (before) markSettleClaimed(before);
            if (data) markSettleClaimed(data);
            return { claimed: false, trip: data ? tripDto(data) : null, rewards: [] };
        }
        const data = reply?.data;
        if (!data) fail('旅行结算回执未确认，请刷新旅行状态再核对', 'TRAVEL_SETTLE_UNCONFIRMED');
        if (before) markSettleClaimed(before);
        markSettleClaimed(data);
        const confirmed = extractPendingRewards(data);
        const rewards = confirmed.length ? confirmed : pending ? extractPendingRewards(before) : [];
        receipts.record('settle', beforeKey || settleKey(data), tripReceiptKey(before) || tripReceiptKey(data), rewards, getServerTimeSec());
        return { claimed: true, trip: tripDto(data), rewards };
    }

    async function claimTravelSettle() {
        return serializeMutation(async () => {
            const result = await claimSettleOnce();
            return result.claimed
                ? { ok: true, trip: result.trip, rewards: result.rewards }
                : { ok: true, alreadyClaimed: true, trip: result.trip, rewards: [] };
        });
    }

    async function purchaseTravelFood(goodsId: unknown, count: number) {
        return rpc('BuyGoods', 'BuyGoodsRequest', 'BuyGoodsReply', { goods_id: Number(goodsId), num: count }, true);
    }

    async function buyTravelFood(goodsIdInput: unknown, countInput: unknown) {
        const goodsId = str(goodsIdInput);
        const food = (catalog.foods || []).find((row: any) => str(row.shop?.goods_id) === goodsId);
        if (!food)
            fail('商品不存在或已下架', 'TRAVEL_INPUT_INVALID');
        const maxCount = Number(food.shop?.one_buy_count) || 99;
        const count = Math.floor(num(countInput));
        if (!Number.isFinite(count) || count < 1 || count > maxCount)
            fail(`购买数量需在 1 ~ ${maxCount} 之间`, 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const reply = await purchaseTravelFood(goodsId, count);
            const decodeFailed = reply?.__decodeFailed === true;
            const gained = decodeFailed
                ? []
                : (reply?.get_items || []).map((item: any) => {
                    const dto = itemDto(item);
                    return { ...dto, name: dto.name || String(food.name || catalog.item_names?.[dto.id] || '') };
                });
            return {
                ok: true,
                goodsId,
                foodName: String(food.name || ''),
                count,
                decodeFailed,
                gained: gained.length ? gained : [{ ...itemDto({ id: food.food_id, count }), name: String(food.name || '') }],
                cost: decodeFailed ? [] : (reply?.cost_items || []).map((item: any) => itemDto(item)),
            };
        });
    }

    async function getTravelMap() {
        try {
            const reply = await rpc('GetMap', 'TravelGetMapRequest', 'TravelGetMapReply');
            const rows = Array.isArray(reply?.cities) ? reply.cities : [];
            return {
                raw: rows.length || Object.keys(reply || {}).length,
                cities: rows.map((row: any) => ({
                    id: str(row.city_id),
                    arriveAt: num(row.arrive_at),
                    visits: num(row.visits),
                    cards: unpackVarints(row.cards).map((id: number) => String(id)),
                })),
            };
        } catch {
            return { raw: 0, cities: [] };
        }
    }

    async function getTravelDiaries() {
        return readDiaries();
    }

    /** 活动列表里递归找川蜀纪行的节点（活动组下一层才是主活动）。 */
    function findEntry(activities: any[], activityId: string): any {
        const queue = [...(activities || [])];
        while (queue.length) {
            const entry = queue.shift();
            if (!entry) continue;
            if (str(entry.activity?.activity_id) === activityId) return entry;
            queue.push(...(entry.children || []));
        }
        return null;
    }

    async function readActivityEntry() {
        const request = types.ActivityListRequest.encode(types.ActivityListRequest.fromObject({ game_scene_id: 1 })).finish();
        const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) fail(`活动列表读取失败（code=${errorCode}）`, 'TRAVEL_REJECTED');
        const reply = types.ActivityListReply.decode(body);
        const entry = findEntry(reply.activities || [], ACTIVITY_ID);
        if (!entry) fail('服务端未返回川蜀纪行活动');
        return entry;
    }

    function passRewardDto(item: any) {
        const dto = itemDto(item);
        const toy = (catalog.toys || []).find((row: any) => str(row.toy_id) === dto.id);
        return { ...dto, name: dto.name || String(toy?.name || catalog.item_names?.[dto.id] || ''), travelIcon: String(toy?.icon || '') };
    }

    /** 战令：40 档「免费 / 进阶」奖励，state 1=未达成 2=可领 3=已领。 */
    async function getTravelPass() {
        const entry = await readActivityEntry();
        const fund = entry?.growth_fund || {};
        let balances: Map<string, number> | null = null;
        try { balances = countById(getBagItems(await getBag()) || []); } catch { /* A failed read is unknown, not zero. */ }
        const tiers = (fund.tiers || []).map((tier: any) => {
            const conditions = (tier.conditions || []).map((condition: any) => ({
                type: String(condition.type || ''),
                current: num(condition.current_value) || 0,
                target: num(condition.target_value) || 0,
                reached: !!condition.reached,
            }));
            const state = num(tier.state) || 0;
            const freeClaimed = !!tier.free_claimed || state === 3;
            const premiumClaimed = !!tier.premium_claimed || (!!fund.unlocked && state === 3);
            return {
                id: num(tier.tier_id) || 0,
                state,
                rewards: (tier.reward || []).map(passRewardDto),
                premiumRewards: (tier.reward || []).map(passRewardDto),
                freeRewards: (tier.free_rewards || []).map(passRewardDto),
                freeClaimed,
                premiumClaimed,
                conditions,
            };
        });
        const progress = tiers
            .flatMap((tier: any) => tier.conditions)
            .reduce((best: number, condition: any) => Math.max(best, condition.current), 0);
        return {
            activityId: ACTIVITY_ID,
            groupId: ACTIVITY_GROUP_ID,
            title: String(entry?.activity?.name || '川蜀纪行'),
            beginTime: Number(str(entry?.activity?.begin_time) || 0),
            endTime: Number(str(entry?.activity?.end_time) || 0),
            unlocked: !!fund.unlocked,
            costs: (fund.unlock_cost || []).map(itemDto),
            canUnlock: balances === null ? null : (fund.unlock_cost || []).every((item: any) => (balances?.get(str(item.id)) || 0) >= num(item.count)),
            progress: Math.max(progress, num(fund.score) || 0),
            level: Math.max(1, num(fund.level) || 1),
            expPerDiamond: num(fund.exp_per_diamond) || 0,
            tiers,
            claimable: tiers.filter((tier: any) => {
                const reached = tier.conditions.length > 0 ? tier.conditions.every((condition: any) => condition.reached) : tier.state === 2;
                const freeReady = !tier.freeClaimed && tier.freeRewards.length > 0 && (reached || tier.state === 2);
                const premiumReady = !!fund.unlocked && !tier.premiumClaimed && tier.premiumRewards.length > 0 && (tier.state === 2 || reached);
                return freeReady || premiumReady;
            }).map((tier: any) => tier.id),
        };
    }

    /** 解锁进阶：selector 75，价格和解锁状态重新读取，不按缓存表写死。 */
    async function unlockTravelPass(expectedCosts: any) {
        return serializeMutation(async () => {
            const before = await getTravelPass();
            if (before.unlocked) return { ok: true, alreadyUnlocked: true };
            const expected = Array.isArray(expectedCosts) ? expectedCosts.map((item: any) => `${str(item.id)  }:${  str(item.count)}`).sort() : [];
            const actual = before.costs.map((item: any) => `${str(item.id)  }:${  str(item.count)}`).sort();
            if (!expected.length || JSON.stringify(expected) !== JSON.stringify(actual)) fail('解锁价格已变化，请刷新后重新确认', 'TRAVEL_PRICE_CHANGED');
            if (before.canUnlock === false) fail('余额不足，无法解锁进阶奖励', 'TRAVEL_INSUFFICIENT_FUNDS');
            if (!before.costs.length) fail('解锁价格尚未同步，请刷新后重试', 'TRAVEL_NOT_READY');
            const request = types.TravelGrowthFundOperateRequest.encode(types.TravelGrowthFundOperateRequest.fromObject({ activity_id: ACTIVITY_ID, operate_type: 75 })).finish();
            const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(request));
            if (Number(meta?.error_code || 0) !== 0) fail(`进阶解锁被拒绝：${  String(meta?.error_message || meta?.error_code)}`, 'TRAVEL_REJECTED');
            types.ActivityOperateReply.decode(body);
            const after = await getTravelPass();
            if (!after.unlocked) fail('解锁结果尚未确认，请刷新活动后核对，勿重复操作', 'TRAVEL_RESULT_PENDING');
            return { ok: true, unlocked: true };
        });
    }

    /** 领取成长基金档位（operate_type 76，实测一次领掉所有可领档）。 */
    async function claimTravelPass() {
        return serializeMutation(async () => {
            const request = types.TravelGrowthFundOperateRequest.encode(types.TravelGrowthFundOperateRequest.fromObject({
                activity_id: ACTIVITY_ID,
                operate_type: 76,
            })).finish();
            const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`领取被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.ActivityOperateReply.decode(body);
            const data = reply.data || {};
            const fundAwards = Array.isArray(reply.growth_fund_claim?.awards) ? reply.growth_fund_claim.awards : [];
            const rootRewards = Array.isArray(reply.rewards) ? reply.rewards : [];
            const rawRewards = fundAwards.length ? fundAwards : rootRewards;
            const claimedIds = Array.isArray(reply.growth_fund_claim?.claimed_tier_ids) && reply.growth_fund_claim.claimed_tier_ids.length
                ? reply.growth_fund_claim.claimed_tier_ids.map((id: any) => num(id))
                : (data.growth_fund?.tiers || [])
                    .filter((tier: any) => num(tier.state) === 3 || !!tier.free_claimed)
                    .map((tier: any) => num(tier.tier_id));
            return {
                claimed: claimedIds,
                rewards: rawRewards.map(passRewardDto),
            };
        });
    }

    // 对外签名统一成 (accountId, input)：accountId 由路由层带进来，连接上下文
    // 已经在 sendMsgAsync 内部持有，这里只做参数摆位。
    return {
        getTravelActivity: () => buildTravelActivity('all'),
        getTravelTrip: () => buildTravelActivity('trip'),
        getTravelMemory: () => buildTravelActivity('memory'),
        getTravelInvites: () => readInvites(true),
        placeTravelItem: (_accountId: any, input: any) => placeItem(input),
        sendTravelInvite: (_accountId: any, uid: any) => sendInvite(uid),
        acceptTravelInvite: (_accountId: any, uid: any) => replyInvite(uid, true),
        refuseTravelInvite: (_accountId: any, uid: any) => replyInvite(uid, false),
        claimTravelInitialItem: () => claimInitialItem(),
        claimTravelLetter: (_accountId: any) => claimTravelLetter(),
        /** 领取游历结算 / 游历日记奖励（TravelService.ClaimSettle，空请求） */
        claimTravelSettle: (_accountId: any) => claimTravelSettle(),
        /** 购买行囊食物（TravelService.BuyGoods，请求 {goods_id, num}） */
        buyTravelFood: (_accountId: any, goodsId: unknown, count: unknown) => buyTravelFood(goodsId, count),
        /** 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment） */
        unlockTravelCard: (_accountId: any, cardId: unknown) => unlockCardByFragment(cardId),
        /** 好友持有该明信片的数量（索要面板用） */
        getTravelCardHolders: (cardId: unknown) => readFriendCardCounts(cardId),
        /** 明信片收件箱（赠卡 / 求卡），只读 */
        getTravelCardInbox: () => readCardInbox(),
        /** 赠送 / 索要 / 收取 / 同意 / 谢绝明信片与标记已读 */
        giftTravelCard: (_accountId: any, uid: unknown, cardId: unknown) => sendCardOrder('GiftCard', uid, cardId),
        requestTravelCard: (_accountId: any, uid: unknown, cardId: unknown) => sendCardOrder('RequestCard', uid, cardId),
        claimTravelCardGift: (_accountId: any, message: unknown) => claimCardGift(message),
        agreeTravelCardRequest: (_accountId: any, message: unknown) => agreeCardRequest(message),
        declineTravelCardRequest: (_accountId: any, message: unknown) => declineCardRequest(message),
        markTravelCardsRead: (_accountId: any, ids: unknown) => markCardsRead(ids),
        claimTravelAlbumReward: (_accountId: any, rewardId: unknown) => claimTravelAlbumReward(rewardId),
        withdrawTravelDog: (_accountId: any) => withdrawGuardDog(),
        deployTravelDog: (_accountId: any, dogId: unknown) => deployGuardDog(dogId),
        getTravelMap: () => getTravelMap(),
        getTravelDiaries: () => getTravelDiaries(),
        getTravelPass: () => getTravelPass(),
        unlockTravelPass: (_accountId: any, costs: any) => unlockTravelPass(costs),
        claimTravelPass: (_accountId: any) => claimTravelPass(),
    };
}

module.exports = { createTravelService, ACTIVITY_ID, ACTIVITY_GROUP_ID };
