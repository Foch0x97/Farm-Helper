export {};

const {
    validateRoomPathing,
    isPlacementValid,
    estimateDecorScore,
    footprintForItem,
} = require('./layout-engine');
import type { LayoutItem } from './layout-engine';

export interface CuratedScheme {
    id: string;
    title: string;
    summary: string;
    stageLabel: string;
    styleCategory: 'efficiency' | 'starter' | 'score' | 'aesthetic';
    tags: string[];
    width: number;
    height: number;
    minExpansionCount: number;
    tableCount: number;
    stoveCount: number;
    decorScore: number;
    avgWaiterSteps: number;
    seedToPlaza: boolean;
    items: LayoutItem[];
}

const TABLE = 18010001;
const STOVE = 18020001;

// 高性价比地毯 / 墙饰 / 摆件 ID（官方 RSTRestaurantFurniture.json 实证）
const RUG_RABBIT = 18080027;     // 2x1, 48
const RUG_STAR_CLOUD = 18080010; // 2x1, 48
const RUG_TOAST = 18080011;      // 2x1, 48
const RUG_BOWL = 18080016;       // 2x1, 18
const RUG_SAKURA = 18080015;     // 2x1, 14
const RUG_CAT_ROUND = 18080019;  // 2x2, 36
const RUG_WHALE = 18080009;      // 3x3, 63
const RUG_COLOR_SQ = 18080024;   // 4x4, 304
const RUG_CANG = 18080026;       // 3x3, 216

const WALL_STAR_WIN = 18100014;  // 2x1, 48
const WALL_STAR_LAMP = 18100015; // 2x1, 48
const WALL_RABBIT_WIN = 18100013;// 1x1, 24
const WALL_VASE = 18100030;      // 1x1, 9
const WALL_GARLAND = 18100032;   // 1x1, 13

const ORN_CART = 18090006;       // 2x1, 14
const ORN_COFFEE = 18090007;     // 2x1, 18
const ORN_DESSERT = 18090008;    // 2x1, 22
const ORN_VASE = 18090018;       // 1x1, 7
const ORN_FLOWER_SHELF = 18090017;// 1x1, 5
const ORN_WHALE_POT = 18090012;  // 2x2, 96
const ORN_MONSTERA = 18090020;   // 1x1, 13

function t(x: number, y: number, dir: number): LayoutItem {
    return { itemId: TABLE, zoneId: 102, x, y, direction: dir };
}
function s(x: number, y: number): LayoutItem {
    return { itemId: STOVE, zoneId: 101, x, y, direction: 1 };
}
function r(itemId: number, x: number, y: number, dir = 1, zoneId = 102): LayoutItem {
    return { itemId, zoneId, x, y, direction: dir };
}
function o(itemId: number, x: number, y: number, dir = 1, zoneId = 102): LayoutItem {
    return { itemId, zoneId, x, y, direction: dir };
}
function w(itemId: number, x: number, y: number, zoneId: 105 | 106): LayoutItem {
    return { itemId, zoneId, x, y, direction: zoneId === 105 ? 1 : 2 };
}

function packWallDecor(maxX: number, maxY: number, item2: number, item1: number): LayoutItem[] {
    const out: LayoutItem[] = [];
    // 东北墙 zone=105, y=2；避开门 (8,2)-(9,2)
    for (let x = 3; x <= 6; x += 2) {
        if (x + 1 <= 7) out.push(w(item2, x, 2, 105));
    }
    for (let x = 10; x + 1 <= maxX; x += 2) {
        out.push(w(item2, x, 2, 105));
    }
    if ((maxX - 9) % 2 === 1 && maxX >= 10) out.push(w(item1, maxX, 2, 105));
    // 西北墙 zone=106, x=2；y=3..maxY
    for (let y = 3; y <= maxY; y++) {
        out.push(w(item1, 2, y, 106));
    }
    return out;
}

function fillNonOverlappingRugs(
    items: LayoutItem[],
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    rugCandidates: Array<{ id: number; dir: number }>,
    zoneId = 102,
): void {
    const used = new Set<string>();
    for (const it of items) {
        if (it.zoneId !== zoneId) continue;
        if (it.itemId >= 18080001 && it.itemId <= 18080099) {
            const fp = footprintForItem(it.itemId, it.direction);
            for (let dx = 0; dx < fp.w; dx++) {
                for (let dy = 0; dy < fp.h; dy++) used.add(`${it.x + dx},${it.y + dy}`);
            }
        }
    }
    for (const cand of rugCandidates) {
        const fp = footprintForItem(cand.id, cand.dir);
        for (let y = minY; y + fp.h - 1 <= maxY; y++) {
            for (let x = minX; x + fp.w - 1 <= maxX; x++) {
                let free = true;
                for (let dx = 0; dx < fp.w && free; dx++) {
                    for (let dy = 0; dy < fp.h && free; dy++) {
                        if (used.has(`${x + dx},${y + dy}`)) free = false;
                    }
                }
                if (!free) continue;
                const item: LayoutItem = { itemId: cand.id, zoneId, x, y, direction: cand.dir };
                items.push(item);
                for (let dx = 0; dx < fp.w; dx++) {
                    for (let dy = 0; dy < fp.h; dy++) used.add(`${x + dx},${y + dy}`);
                }
            }
        }
    }
}

function finalize(
    raw: Omit<CuratedScheme, 'tableCount' | 'stoveCount' | 'decorScore' | 'avgWaiterSteps' | 'minExpansionCount'>,
): CuratedScheme {
    const maxX = 3 + raw.width - 1;
    const maxY = 3 + raw.height - 1;
    const kept: LayoutItem[] = [];
    for (const item of raw.items) {
        if (isPlacementValid(item, kept, maxX, maxY).ok) {
            kept.push(item);
        }
    }
    const path = validateRoomPathing(raw.width, raw.height, kept);
    return {
        ...raw,
        items: kept,
        minExpansionCount: Math.max((raw.width - 12) + (raw.height - 12), 0),
        tableCount: kept.filter(i => i.itemId === TABLE).length,
        stoveCount: kept.filter(i => i.itemId === STOVE).length,
        decorScore: estimateDecorScore(kept),
        avgWaiterSteps: path.avgWaiterSteps,
    };
}

function buildCuratedSchemes(): CuratedScheme[] {
    // 1. U 型圈养秒取·翻台王（12×12，出餐台 (6,3)-(6,4) 取餐点 (7,4) 被 U 形桌面围绕，椅子全部朝外）
    const uTrapItems: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9),
        // 右侧竖排（桌面在左 x=9 朝内廊 x=7..8，椅子在右 x=10 朝外客区）
        t(9, 5, 4), t(9, 6, 4), t(9, 7, 4), t(9, 8, 4),
        // 下侧横排（桌面在上 y=9 朝内廊，椅子在下 y=10 朝外）
        t(7, 9, 1), t(8, 9, 1),
        // 外圈右列增桌（背靠右墙留 x=11..12 宽敞主通道，桌朝右/椅朝左面向通道）
        t(12, 5, 2), t(12, 6, 2), t(12, 8, 2), t(12, 9, 2),
        // 门厅右侧与底部氛围点缀（横放 dir=1 紧贴顶墙 y=3，不伸出至 y=4）
        o(ORN_COFFEE, 13, 3, 1),
        o(ORN_VASE, 14, 14, 1),
        ...packWallDecor(14, 14, WALL_STAR_WIN, WALL_VASE),
    ];

    // 2. 2厨3服9桌·新手十字分流（12×12，门口与出餐台全通宽十字动线）
    const starterItems: LayoutItem[] = [
        s(5, 5), s(5, 7),
        // 左列靠出餐台下沿（留 x=7, y=3..6 宽敞通道）
        t(7, 7, 1), t(7, 10, 1),
        // 中列双排面对面（绝不拼成 3×2）
        t(9, 6, 4), t(9, 7, 4),
        t(9, 10, 4), t(9, 11, 4),
        // 右列
        t(12, 6, 2), t(12, 7, 2), t(12, 10, 2),
        // 少量新手花架与基础地毯
        r(RUG_SAKURA, 8, 5, 4),
        r(RUG_SAKURA, 11, 5, 4),
        o(ORN_FLOWER_SHELF, 13, 3, 1),
        w(WALL_RABBIT_WIN, 11, 2, 105),
        w(WALL_VASE, 2, 4, 106),
    ];

    // 3. 双廊 2×2 满客·后期 30 桌（20×20 -> x=3..22, y=3..22）
    const dual30Items: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9), s(5, 11), s(5, 13), s(5, 15),
    ];
    // 严格遵守 2×2 对组（每次占 2 列×2 行或 4 列×1 行），中间留 1-2 格服务员/客人双廊
    const colPairs = [8, 12, 16]; // 每组 x..x+3? 用 dir=4 (table x, chair x+1) 和 dir=2 (chair x, table x+1)
    for (const yBase of [6, 9, 12, 15, 18]) {
        // 左侧单列 2 桌（椅朝 x=8 通道）
        dual30Items.push(t(7, yBase, 4));
        dual30Items.push(t(7, yBase + 1, 4));
        // 中间与右侧按面对面 2×2 布局，留足 x=9, x=14, x=19 通道
        dual30Items.push(t(10, yBase, 2), t(10, yBase + 1, 2));
        dual30Items.push(t(12, yBase, 4), t(12, yBase + 1, 4));
        dual30Items.push(t(15, yBase, 2), t(15, yBase + 1, 2));
        dual30Items.push(t(17, yBase, 4), t(17, yBase + 1, 4));
    }
    // 保持 30 桌整洁并加边角装饰
    const dual30Trimmed = dual30Items.filter((_, idx) => idx < 6 + 30);
    // 补充高分地毯垫在桌下（不阻挡任何动线）
    fillNonOverlappingRugs(dual30Trimmed, 7, 22, 6, 22, [{ id: RUG_COLOR_SQ, dir: 1 }, { id: RUG_CANG, dir: 1 }]);
    dual30Trimmed.push(o(ORN_DESSERT, 20, 3, 4), o(ORN_COFFEE, 16, 3, 4), o(ORN_CART, 12, 3, 4));
    dual30Trimmed.push(...packWallDecor(22, 22, WALL_STAR_WIN, WALL_VASE));
    void colPairs;

    // 4. 0 氪冲 2 档·清爽实用版（14×14 -> x=3..16, y=3..16）
    const tier2Items: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9), s(5, 11),
        t(9, 5, 4), t(9, 6, 4), t(9, 7, 4),
        t(7, 8, 1), t(8, 8, 1),
        t(12, 5, 2), t(12, 6, 2), t(12, 8, 2), t(12, 9, 2),
        t(9, 11, 4), t(9, 12, 4), t(12, 11, 2), t(12, 12, 2),
        // 轻量高性价比地毯与边缘摆件
        r(RUG_WHALE, 7, 5, 1),
        r(RUG_WHALE, 10, 5, 1),
        r(RUG_WHALE, 13, 5, 1),
        r(RUG_RABBIT, 7, 10, 4),
        r(RUG_STAR_CLOUD, 9, 10, 4),
        r(RUG_TOAST, 11, 10, 4),
        o(ORN_CART, 13, 3, 4),
        o(ORN_VASE, 16, 3, 1),
        o(ORN_VASE, 16, 15, 1),
        ...packWallDecor(16, 16, WALL_STAR_WIN, WALL_RABBIT_WIN),
    ];

    // 5. 0 氪冲 3 档·12000 分秒取版（15×15 -> x=3..17, y=3..17，对标实测 3 档高分组合）
    const tier3Items: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9), s(5, 11), s(5, 13),
        // 内圈秒取 U 型阵（服务员锁在 (7,4)-(8,7) 秒取秒送）
        t(9, 5, 4), t(9, 6, 4), t(9, 7, 4),
        t(7, 8, 1), t(8, 8, 1),
        // 外圈双通道高翻台组（严守 2×2 规则，杜绝 3×2 死角）
        t(12, 5, 2), t(12, 6, 2),
        t(14, 5, 4), t(14, 6, 4),
        t(9, 11, 4), t(9, 12, 4), t(12, 11, 2), t(12, 12, 2),
        t(14, 11, 4), t(14, 12, 4),
        // 靠墙餐具推车 & 花瓶阵（横放 dir=1 紧贴顶/底墙，留出 y=4 黄金横廊）
        o(ORN_CART, 14, 3, 1),
        o(ORN_VASE, 17, 3, 1),
        o(ORN_VASE, 17, 17, 1),
        o(ORN_CART, 7, 17, 1),
        o(ORN_CART, 9, 17, 1),
        o(ORN_CART, 11, 17, 1),
        o(ORN_CART, 13, 17, 1),
        o(ORN_CART, 15, 17, 1),
        // 满铺高分地毯（零占地，覆盖大厅与厨房）
        ...packWallDecor(17, 17, WALL_STAR_LAMP, WALL_RABBIT_WIN),
    ];
    fillNonOverlappingRugs(tier3Items, 7, 17, 3, 16, [
        { id: RUG_COLOR_SQ, dir: 1 },
        { id: RUG_CANG, dir: 1 },
        { id: RUG_WHALE, dir: 1 },
        { id: RUG_RABBIT, dir: 4 },
        { id: RUG_SAKURA, dir: 4 },
    ]);
    fillNonOverlappingRugs(tier3Items, 3, 5, 5, 17, [{ id: RUG_RABBIT, dir: 4 }, { id: RUG_SAKURA, dir: 4 }], 101);

    // 6. 0 氪冲 4 档·15500 分满铺版（18×18 -> x=3..20, y=3..20）
    const tier4Items: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9), s(5, 11), s(5, 13), s(5, 15),
        // U 型内廊秒取核心
        t(9, 5, 4), t(9, 6, 4), t(9, 7, 4),
        t(7, 8, 1), t(8, 8, 1),
        // 2×2 整齐双廊拓展（严守 2×2 规则，留足 y=7, y=13 走廊，杜绝 3×2 死角）
        t(12, 5, 2), t(12, 6, 2),
        t(14, 5, 4), t(14, 6, 4),
        t(17, 5, 2), t(17, 6, 2),
        t(9, 11, 4), t(9, 12, 4),
        t(12, 11, 2), t(12, 12, 2),
        t(14, 11, 4), t(14, 12, 4),
        t(17, 11, 2), t(17, 12, 2),
        t(9, 15, 4), t(9, 16, 4),
        t(12, 15, 2), t(12, 16, 2),
        t(14, 15, 4), t(14, 16, 4),
        t(17, 15, 2), t(17, 16, 2),
        // 沿顶/底/右墙咖啡台与粉绿花瓶阵（横放 dir=1 紧贴墙面，留出 y=4 黄金通道）
        o(ORN_COFFEE, 14, 3, 1), o(ORN_COFFEE, 16, 3, 1), o(ORN_COFFEE, 18, 3, 1),
        o(ORN_WHALE_POT, 19, 19, 1),
        o(ORN_COFFEE, 7, 20, 1), o(ORN_COFFEE, 9, 20, 1), o(ORN_COFFEE, 11, 20, 1), o(ORN_COFFEE, 13, 20, 1), o(ORN_COFFEE, 15, 20, 1),
        o(ORN_VASE, 17, 20, 1), o(ORN_VASE, 18, 20, 1),
        o(ORN_VASE, 20, 5, 1), o(ORN_VASE, 20, 6, 1), o(ORN_VASE, 20, 8, 1), o(ORN_VASE, 20, 10, 1),
        o(ORN_VASE, 20, 12, 1), o(ORN_VASE, 20, 14, 1), o(ORN_VASE, 20, 16, 1), o(ORN_VASE, 20, 17, 1),
        ...packWallDecor(20, 20, WALL_STAR_WIN, WALL_GARLAND),
    ];
    fillNonOverlappingRugs(tier4Items, 7, 20, 3, 19, [
        { id: RUG_COLOR_SQ, dir: 1 },
        { id: RUG_CANG, dir: 1 },
        { id: RUG_CAT_ROUND, dir: 1 },
        { id: RUG_BOWL, dir: 4 },
        { id: RUG_RABBIT, dir: 4 },
    ]);
    fillNonOverlappingRugs(tier4Items, 3, 5, 5, 20, [{ id: RUG_STAR_CLOUD, dir: 4 }, { id: RUG_TOAST, dir: 4 }], 101);

    // 7. 复式假两层·经典视差布局（16×16 -> x=3..18, y=3..18，中间斜向花架楼梯营造双层视差）
    const faux2fItems: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9), s(5, 11),
        // 一层前厅就餐区（靠近出餐台 y=5..9）
        t(9, 5, 4), t(9, 6, 4),
        t(12, 5, 2), t(12, 6, 2),
        t(7, 8, 1), t(8, 8, 1),
        // 中间矮隔断与“斜向阶梯花架”视差楼梯（保留 x=10..11 和 x=15..16 上下通行！）
        o(ORN_FLOWER_SHELF, 12, 10, 1),
        o(ORN_FLOWER_SHELF, 13, 10, 1),
        o(ORN_FLOWER_SHELF, 14, 10, 1),
        o(ORN_MONSTERA, 15, 9, 1),
        o(ORN_MONSTERA, 15, 11, 1),
        o(ORN_FLOWER_SHELF, 7, 11, 1),
        o(ORN_FLOWER_SHELF, 8, 11, 1),
        // 二层高台景观区（y=12..16，与一层留开明亮色块地毯分层）
        t(9, 13, 4), t(9, 14, 4),
        t(12, 13, 2), t(12, 14, 2),
        t(15, 13, 4), t(15, 14, 4),
        // 二层露台绿植与展示台
        o(ORN_WHALE_POT, 17, 17, 1),
        o(ORN_DESSERT, 13, 3, 4),
        o(ORN_VASE, 18, 3, 1),
        // 分层地毯制造一/二层地板色差
        r(RUG_CAT_ROUND, 7, 12, 1), r(RUG_CAT_ROUND, 9, 12, 1), r(RUG_CAT_ROUND, 11, 12, 1), r(RUG_CAT_ROUND, 13, 12, 1), r(RUG_CAT_ROUND, 15, 12, 1),
        r(RUG_CAT_ROUND, 7, 14, 1), r(RUG_CAT_ROUND, 9, 14, 1), r(RUG_CAT_ROUND, 11, 14, 1), r(RUG_CAT_ROUND, 13, 14, 1), r(RUG_CAT_ROUND, 15, 14, 1),
        ...packWallDecor(18, 18, WALL_STAR_WIN, WALL_RABBIT_WIN),
    ];

    // 8. 假两层 3 档·颜值冲分双吃（18×18 -> x=3..20, y=3..20，复式视差 + 满铺高分地毯 + 满墙挂饰）
    const faux2fTier3Items: LayoutItem[] = [
        s(5, 5), s(5, 7), s(5, 9), s(5, 11), s(5, 13),
        // 一层秒取迎宾区
        t(9, 5, 4), t(9, 6, 4), t(9, 7, 4),
        t(12, 5, 2), t(12, 6, 2), t(12, 7, 2),
        t(15, 5, 4), t(15, 6, 4),
        // 视差栏杆与楼梯留口（留 x=7..8, x=10..11, x=17..20 宽敞通道）
        o(ORN_MONSTERA, 12, 9, 1), o(ORN_MONSTERA, 13, 9, 1), o(ORN_MONSTERA, 14, 9, 1),
        o(ORN_FLOWER_SHELF, 15, 9, 1),
        o(ORN_FLOWER_SHELF, 7, 9, 1), o(ORN_FLOWER_SHELF, 8, 9, 1),
        // 二层高台双廊包厢
        t(9, 12, 4), t(9, 13, 4), t(9, 14, 4),
        t(12, 12, 2), t(12, 13, 2), t(12, 14, 2),
        t(15, 12, 4), t(15, 13, 4), t(15, 14, 4),
        t(18, 12, 2), t(18, 13, 2),
        // 顶墙与底墙高分摆件
        o(ORN_DESSERT, 11, 3, 4), o(ORN_COFFEE, 13, 3, 4), o(ORN_DESSERT, 15, 3, 4),
        o(ORN_WHALE_POT, 19, 19, 1), o(ORN_WHALE_POT, 7, 19, 1),
        o(ORN_COFFEE, 10, 20, 4), o(ORN_COFFEE, 12, 20, 4), o(ORN_DESSERT, 14, 20, 4),
        ...packWallDecor(20, 20, WALL_STAR_LAMP, WALL_RABBIT_WIN),
    ];
    fillNonOverlappingRugs(faux2fTier3Items, 7, 20, 11, 18, [
        { id: RUG_COLOR_SQ, dir: 1 },
        { id: RUG_CANG, dir: 1 },
        { id: RUG_RABBIT, dir: 4 },
    ]);
    fillNonOverlappingRugs(faux2fTier3Items, 7, 20, 3, 8, [
        { id: RUG_WHALE, dir: 1 },
        { id: RUG_STAR_CLOUD, dir: 4 },
        { id: RUG_TOAST, dir: 4 },
    ]);

    return [
        finalize({
            id: 'curated_u_trap_speed',
            title: 'U型圈养秒取·翻台王',
            summary: '出餐台黄金内廊围成 U 型桌椅，服务员 1–2 步秒取秒送，翻台效率拉满。',
            stageLabel: '12×12 起步',
            styleCategory: 'efficiency',
            tags: ['圈养秒取', '效率'],
            width: 12,
            height: 12,
            seedToPlaza: true,
            items: uTrapItems,
        }),
        finalize({
            id: 'curated_starter_cross',
            title: '2厨3服9桌·新手十字分流',
            summary: '门口宽敞十字主通道，绝不卡客、低步数、零氪轻松起步。',
            stageLabel: '12×12 新手',
            styleCategory: 'starter',
            tags: ['新手', '效率', '零氪'],
            width: 12,
            height: 12,
            seedToPlaza: false,
            items: starterItems,
        }),
        finalize({
            id: 'curated_dual_corridor_30',
            title: '双廊2×2满客·后期30桌',
            summary: '双排 2×2 面对面组合杜绝 3×2 死角，双主廊贯穿全场高周转。',
            stageLabel: '20×20 后期',
            styleCategory: 'efficiency',
            tags: ['满客', '双廊', '效率'],
            width: 20,
            height: 20,
            seedToPlaza: true,
            items: dual30Trimmed,
        }),
        finalize({
            id: 'curated_tier2_fresh',
            title: '0氪冲2档·清爽实用版',
            summary: '轻量化鲸鱼与兔子高性价比地毯叠分，保留宽敞客道，轻松冲 2 档。',
            stageLabel: '14×14 冲2档',
            styleCategory: 'score',
            tags: ['冲2档', '冲分', '零氪'],
            width: 14,
            height: 14,
            seedToPlaza: false,
            items: tier2Items,
        }),
        finalize({
            id: 'curated_tier3_12k_speed',
            title: '0氪冲3档·12000分秒取版',
            summary: '内圈 U 型秒取 + 满铺零占地高分地毯 + 沿墙推车花瓶，冲 3 档兼顾效率。',
            stageLabel: '15×15 冲3档',
            styleCategory: 'score',
            tags: ['冲3档', '圈养秒取', '零氪'],
            width: 15,
            height: 15,
            seedToPlaza: true,
            items: tier3Items,
        }),
        finalize({
            id: 'curated_tier4_15k_full',
            title: '0氪冲4档·15500分满铺版',
            summary: '高扩建阶段满铺彩石方毯与仓兜兜地毯，沿墙咖啡台阵，稳冲 4 档高分。',
            stageLabel: '18×18 冲4档',
            styleCategory: 'score',
            tags: ['冲4档', '冲分', '零氪'],
            width: 18,
            height: 18,
            seedToPlaza: true,
            items: tier4Items,
        }),
        finalize({
            id: 'curated_faux_2f_classic',
            title: '复式假两层·经典视差布局',
            summary: '绿植花架模拟二层楼梯与矮栏杆，上下地毯撞色营造立体复式餐厅视差。',
            stageLabel: '16×16 颜值',
            styleCategory: 'aesthetic',
            tags: ['假两层', '颜值'],
            width: 16,
            height: 16,
            seedToPlaza: true,
            items: faux2fItems,
        }),
        finalize({
            id: 'curated_faux_2f_tier3',
            title: '假两层3档·颜值冲分双吃',
            summary: '保留复式双层立体视觉，同时底层隐藏高分地毯与满墙灯饰，颜值分数兼得。',
            stageLabel: '18×18 双吃',
            styleCategory: 'aesthetic',
            tags: ['假两层', '冲3档', '颜值'],
            width: 18,
            height: 18,
            seedToPlaza: false,
            items: faux2fTier3Items,
        }),
    ];
}

let cachedSchemes: CuratedScheme[] | null = null;

export function getCuratedSchemes(): CuratedScheme[] {
    if (!cachedSchemes) cachedSchemes = buildCuratedSchemes();
    return cachedSchemes;
}

export function getCuratedSchemeById(id: string): CuratedScheme | undefined {
    return getCuratedSchemes().find(s => s.id === id);
}

module.exports = { getCuratedSchemes, getCuratedSchemeById };
