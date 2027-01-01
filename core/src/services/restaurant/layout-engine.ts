export {};

const fs = require('node:fs');
const path = require('node:path');
const { getResourcePath } = require('../../config/runtime-paths');

export interface LayoutItem {
    itemId: number;
    zoneId: number;
    x: number;
    y: number;
    direction: number;
    skinId?: number;
    instanceId?: number;
}

export interface LayoutCover {
    itemId: number;
    zoneId?: number;
    skinId?: number;
    cellIds?: string[];
}

export interface LayoutPayload {
    width: number;
    height: number;
    items: LayoutItem[];
    covers?: LayoutCover[];
}

export interface UnreachableTable {
    key: string;
    instanceId?: number;
    x: number;
    y: number;
    tableCell: { x: number; y: number };
    chairCell: { x: number; y: number };
    reason: 'guest' | 'waiter' | 'both';
}

export interface PathingValidation {
    ok: boolean;
    doorBlocked: boolean;
    pickupBlocked: boolean;
    unreachableTables: UnreachableTable[];
    unreachableStoves: Array<{ x: number; y: number; instanceId?: number }>;
    avgWaiterSteps: number;
    guestReachableCells: string[];
    waiterReachableCells: string[];
}

export interface FurnitureMeta {
    id: number;
    typeCode: number;
    typeName: string;
    w: number;
    h: number;
    defaultDir: number;
    mask: number;
    score: number;
    blockMask: number;
    layer: number;
    canDrag: boolean;
}

export const MIN_FLOOR_COORD = 3;
export const DOOR_CELLS = [{ x: 8, y: 2 }, { x: 9, y: 2 }];
export const DOOR_ENTRY = { x: 8, y: 3 };
export const PICKUP_CELL = { x: 7, y: 4 };

export const TYPE_NAME_TO_CODE: Record<string, number> = {
    桌椅: 1,
    灶台: 2,
    出餐台: 3,
    地板: 4,
    墙纸: 5,
    门: 6,
    学艺台: 7,
    地毯: 8,
    摆件: 9,
    墙饰: 10,
    招牌: 11,
};

const DIR_NAME_TO_NUM: Record<string, number> = {
    右上: 1,
    右下: 2,
    左下: 3,
    左上: 4,
};

export const ZONE_RULES: Record<number, { name: string; types: number[]; dirMask: number }> = {
    101: { name: '厨房', types: [2, 4, 8, 9], dirMask: 15 },
    102: { name: '大厅', types: [1, 4, 8, 9], dirMask: 15 },
    103: { name: '出餐区', types: [3, 4], dirMask: 15 },
    105: { name: '东北墙', types: [5, 6, 10, 11], dirMask: 5 },
    106: { name: '西北墙', types: [5, 10, 11], dirMask: 10 },
    107: { name: '学艺区', types: [4, 7, 8], dirMask: 15 },
};

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

let cachedMeta: Map<number, FurnitureMeta> | null = null;
let cachedOverlap: Map<number, Set<number>> | null = null;
let cachedSkinScore: Map<number, number> | null = null;

function readRstJson(name: string): any[] {
    const file = getResourcePath('gameConfig', path.join('rstconfig', name));
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function getFurnitureMetaMap(): Map<number, FurnitureMeta> {
    if (cachedMeta) return cachedMeta;
    const rows = readRstJson('RSTRestaurantFurniture.json');
    const map = new Map<number, FurnitureMeta>();
    for (const r of rows) {
        const typeName = String(r.furniture_type || '');
        const typeCode = TYPE_NAME_TO_CODE[typeName] || 9;
        map.set(Number(r.id), {
            id: Number(r.id),
            typeCode,
            typeName,
            w: Math.max(1, Number(r.grid_size?.width) || 1),
            h: Math.max(1, Number(r.grid_size?.height) || 1),
            defaultDir: DIR_NAME_TO_NUM[String(r.default_direction || '')] || (typeCode === 1 ? 2 : 1),
            mask: Number(r.direction_mask) > 0 ? Number(r.direction_mask) : (typeCode === 8 ? 9 : 1),
            score: Number(r.score) || 0,
            blockMask: Number(r.default_block_mask) || 2,
            layer: Number(r.place_layer) || 1,
            canDrag: r.canDrag !== false,
        });
    }
    cachedMeta = map;
    return map;
}

export function getOverlapAllowMap(): Map<number, Set<number>> {
    if (cachedOverlap) return cachedOverlap;
    const rows = readRstJson('RSTRestaurantFurnitureOverlap.json');
    const map = new Map<number, Set<number>>();
    for (const r of rows) {
        const tc = TYPE_NAME_TO_CODE[String(r.furniture_type || '')];
        if (!tc) continue;
        const allowed = new Set<number>();
        if (r.allowed_overlap_types) {
            for (const part of String(r.allowed_overlap_types).split(';')) {
                const other = TYPE_NAME_TO_CODE[part.trim()];
                if (other) allowed.add(other);
            }
        }
        map.set(tc, allowed);
    }
    cachedOverlap = map;
    return map;
}

function getSkinScoreMap(): Map<number, number> {
    if (cachedSkinScore) return cachedSkinScore;
    const rows = readRstJson('RSTRestaurantFurnitureSkin.json');
    const map = new Map<number, number>();
    for (const r of rows) map.set(Number(r.id), Number(r.score) || 0);
    cachedSkinScore = map;
    return map;
}

export function canTypesOverlap(typeA: number, typeB: number): boolean {
    const map = getOverlapAllowMap();
    return Boolean(map.get(typeA)?.has(typeB) || map.get(typeB)?.has(typeA));
}

export function footprintForItem(itemId: number, direction: number): { w: number; h: number } {
    const meta = getFurnitureMetaMap().get(Number(itemId));
    const rawW = meta ? meta.w : 1;
    const rawH = meta ? meta.h : 1;
    return direction === 2 || direction === 4 ? { w: rawH, h: rawW } : { w: rawW, h: rawH };
}

/**
 * 桌椅占格：table 与 chair 相对偏移（遵循 RSTRestaurantFurniture.json points="7:3:0:0;6:3:0:1"）
 */
export function tableAndChairCells(item: Pick<LayoutItem, 'x' | 'y' | 'direction'>): {
    table: { x: number; y: number };
    chair: { x: number; y: number };
} {
    const d = Number(item.direction) || 2;
    if (d === 1) return { table: { x: item.x, y: item.y }, chair: { x: item.x, y: item.y + 1 } };
    if (d === 2) return { table: { x: item.x + 1, y: item.y }, chair: { x: item.x, y: item.y } };
    if (d === 3) return { table: { x: item.x, y: item.y + 1 }, chair: { x: item.x, y: item.y } };
    return { table: { x: item.x, y: item.y }, chair: { x: item.x + 1, y: item.y } };
}

/**
 * 以桌面 tableCell 为旋转中心旋转桌椅方向
 */
export function rotateTableAroundCenter(
    x: number,
    y: number,
    currentDir: number,
    nextDir: number,
): { x: number; y: number; direction: number } {
    const { table } = tableAndChairCells({ x, y, direction: currentDir });
    const d = ((Math.round(nextDir) - 1 + 4) % 4) + 1;
    if (d === 1) return { x: table.x, y: table.y, direction: 1 };
    if (d === 2) return { x: table.x - 1, y: table.y, direction: 2 };
    if (d === 3) return { x: table.x, y: table.y - 1, direction: 3 };
    return { x: table.x, y: table.y, direction: 4 };
}

export function resolveRoomDimensions(
    expansion: { x?: number | string; y?: number | string; x_size?: number | string; y_size?: number | string } | null | undefined,
    floorCellCount = 0,
): { width: number; height: number; maxX: number; maxY: number; expansionCount: number } {
    const expX = Math.round(Number(expansion?.x ?? expansion?.x_size) || 0);
    const expY = Math.round(Number(expansion?.y ?? expansion?.y_size) || 0);
    let width = 12;
    let height = 12;
    if (expX > 0 && expX <= 10 && expY > 0 && expY <= 10) {
        width = 12 + expX;
        height = 12 + expY;
    } else if (expX >= 12 && expY >= 12) {
        if (floorCellCount > 0 && floorCellCount === expX * expY) {
            width = expX;
            height = expY;
        } else {
            width = expX - MIN_FLOOR_COORD + 1;
            height = expY - MIN_FLOOR_COORD + 1;
        }
    }
    width = Math.max(12, Math.min(22, width));
    height = Math.max(12, Math.min(22, height));
    return {
        width,
        height,
        maxX: MIN_FLOOR_COORD + width - 1,
        maxY: MIN_FLOOR_COORD + height - 1,
        expansionCount: Math.max((width - 12) + (height - 12), 0),
    };
}

export function isValidExpansionSize(width: number, height: number): boolean {
    const w = Math.round(Number(width) || 0);
    const h = Math.round(Number(height) || 0);
    return w >= 12 && w <= 22 && h >= 12 && h <= 22 && Math.abs(w - h) <= 1;
}

export function zoneBounds(zoneId: number, maxX: number, maxY: number) {
    switch (zoneId) {
        case 101: return { minX: 3, maxX: 5, minY: 5, maxY };
        case 102: return { minX: 7, maxX, minY: 3, maxY };
        case 103: return { minX: 6, maxX: 6, minY: 3, maxY };
        case 105: return { minX: 3, maxX, minY: 2, maxY: 2 };
        case 106: return { minX: 2, maxX: 2, minY: 3, maxY };
        case 107: return { minX: 3, maxX: 5, minY: 3, maxY: 4 };
        default: return { minX: 3, maxX, minY: 3, maxY };
    }
}

export function isPlacementValid(
    candidate: LayoutItem,
    existing: LayoutItem[],
    maxX: number,
    maxY: number,
): { ok: boolean; reason?: string } {
    const metaMap = getFurnitureMetaMap();
    const meta = metaMap.get(Number(candidate.itemId));
    if (!meta) return { ok: false, reason: `未识别的家具 ID: ${candidate.itemId}` };
    const zoneRule = ZONE_RULES[candidate.zoneId];
    if (!zoneRule || !zoneRule.types.includes(meta.typeCode)) {
        return { ok: false, reason: `「${meta.typeName}」不能放置在区域 ${candidate.zoneId}` };
    }
    const fp = footprintForItem(candidate.itemId, candidate.direction);
    const zb = zoneBounds(candidate.zoneId, maxX, maxY);
    if (candidate.x < zb.minX || candidate.y < zb.minY || candidate.x + fp.w - 1 > zb.maxX || candidate.y + fp.h - 1 > zb.maxY) {
        return { ok: false, reason: `超出「${zoneRule.name}」边界` };
    }
    if (meta.blockMask === 3) {
        for (let dx = 0; dx < fp.w; dx++) {
            for (let dy = 0; dy < fp.h; dy++) {
                const cx = candidate.x + dx;
                const cy = candidate.y + dy;
                if (cx === DOOR_ENTRY.x && cy === DOOR_ENTRY.y) return { ok: false, reason: '不能堵住餐厅门口入口 (8,3)' };
                if (cx === PICKUP_CELL.x && cy === PICKUP_CELL.y) return { ok: false, reason: '不能堵住出餐台取餐点 (7,4)' };
            }
        }
    }
    for (const other of existing) {
        if (other === candidate || (candidate.instanceId && other.instanceId === candidate.instanceId)) continue;
        if (other.zoneId !== candidate.zoneId) continue;
        const oMeta = metaMap.get(Number(other.itemId));
        if (!oMeta || oMeta.typeCode === 4 || oMeta.typeCode === 5) continue;
        const oFp = footprintForItem(other.itemId, other.direction);
        const overlaps =
            candidate.x < other.x + oFp.w
            && candidate.x + fp.w > other.x
            && candidate.y < other.y + oFp.h
            && candidate.y + fp.h > other.y;
        if (overlaps && !canTypesOverlap(meta.typeCode, oMeta.typeCode)) {
            return { ok: false, reason: `与现有「${oMeta.typeName}」重叠` };
        }
    }
    return { ok: true };
}

function runBfs(
    start: { x: number; y: number },
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    solid: Set<string>,
): Map<string, number> {
    const dist = new Map<string, number>();
    const startKey = `${start.x},${start.y}`;
    if (solid.has(startKey)) return dist;
    dist.set(startKey, 0);
    const queue: Array<{ x: number; y: number; d: number }> = [{ x: start.x, y: start.y, d: 0 }];
    for (let i = 0; i < queue.length; i++) {
        const cur = queue[i];
        for (const [dx, dy] of DIRS) {
            const nx = cur.x + dx;
            const ny = cur.y + dy;
            if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
            const key = `${nx},${ny}`;
            if (dist.has(key) || solid.has(key)) continue;
            dist.set(key, cur.d + 1);
            queue.push({ x: nx, y: ny, d: cur.d + 1 });
        }
    }
    return dist;
}

/**
 * 双规则 BFS 寻路校验（支持“U 型圈养服务员”内外分区，不要求门口与取餐点互相连通）
 */
export function validateRoomPathing(width: number, height: number, items: LayoutItem[]): PathingValidation {
    const metaMap = getFurnitureMetaMap();
    const maxX = MIN_FLOOR_COORD + width - 1;
    const maxY = MIN_FLOOR_COORD + height - 1;
    const solid = new Set<string>();
    const tables: LayoutItem[] = [];
    const stoves: LayoutItem[] = [];

    for (const item of items) {
        const meta = metaMap.get(Number(item.itemId));
        if (!meta) continue;
        if (meta.blockMask === 3) {
            const fp = footprintForItem(item.itemId, item.direction);
            for (let dx = 0; dx < fp.w; dx++) {
                for (let dy = 0; dy < fp.h; dy++) {
                    solid.add(`${item.x + dx},${item.y + dy}`);
                }
            }
        }
        if (meta.typeCode === 1) tables.push(item);
        if (meta.typeCode === 2) stoves.push(item);
    }

    const doorBlocked = solid.has(`${DOOR_ENTRY.x},${DOOR_ENTRY.y}`);
    const pickupBlocked = solid.has(`${PICKUP_CELL.x},${PICKUP_CELL.y}`);

    for (let y = MIN_FLOOR_COORD; y <= maxY; y++) solid.add(`6,${y}`);
    for (const d of DOOR_CELLS) solid.delete(`${d.x},${d.y}`);

    const guestDist = runBfs(DOOR_ENTRY, 7, maxX, MIN_FLOOR_COORD, maxY, solid);
    const waiterDist = runBfs(PICKUP_CELL, 7, maxX, MIN_FLOOR_COORD, maxY, solid);

    const unreachableTables: UnreachableTable[] = [];
    let stepSum = 0;
    let reachableCount = 0;
    for (const tbl of tables) {
        const { table, chair } = tableAndChairCells(tbl);
        const guestOk = DIRS.some(([dx, dy]) => guestDist.has(`${chair.x + dx},${chair.y + dy}`));
        let waiterBest: number | null = null;
        for (const [dx, dy] of DIRS) {
            const d = waiterDist.get(`${table.x + dx},${table.y + dy}`);
            if (d !== undefined && (waiterBest === null || d < waiterBest)) waiterBest = d;
        }
        const waiterOk = waiterBest !== null;
        if (waiterBest !== null) {
            stepSum += waiterBest;
            reachableCount++;
        }
        if (!guestOk || !waiterOk) {
            unreachableTables.push({
                key: `${tbl.instanceId || 0}:${tbl.x},${tbl.y},${tbl.direction}`,
                instanceId: tbl.instanceId,
                x: tbl.x,
                y: tbl.y,
                tableCell: table,
                chairCell: chair,
                reason: !guestOk && !waiterOk ? 'both' : !guestOk ? 'guest' : 'waiter',
            });
        }
    }

    const unreachableStoves: Array<{ x: number; y: number; instanceId?: number }> = [];
    for (const st of stoves) {
        const standX = st.x - 1;
        const standY = st.y;
        const blocked = standX >= 3 && standX <= 5 && standY >= 5 && standY <= maxY
            ? solid.has(`${standX},${standY}`)
            : (solid.has(`${st.x + 1},${st.y}`) && solid.has(`${st.x},${st.y - 1}`) && solid.has(`${st.x},${st.y + 1}`));
        if (blocked) unreachableStoves.push({ x: st.x, y: st.y, instanceId: st.instanceId });
    }

    return {
        ok: !doorBlocked && !pickupBlocked && unreachableTables.length === 0 && unreachableStoves.length === 0,
        doorBlocked,
        pickupBlocked,
        unreachableTables,
        unreachableStoves,
        avgWaiterSteps: reachableCount > 0 ? Math.round((stepSum / reachableCount) * 100) / 100 : 0,
        guestReachableCells: [...guestDist.keys()],
        waiterReachableCells: [...waiterDist.keys()],
    };
}

export function estimateDecorScore(items: LayoutItem[]): number {
    const metaMap = getFurnitureMetaMap();
    const skinMap = getSkinScoreMap();
    let total = 0;
    for (const item of items) {
        total += metaMap.get(Number(item.itemId))?.score || 0;
        if (item.skinId) total += skinMap.get(Number(item.skinId)) || 0;
    }
    return total;
}

export function validateLayoutText(text: string, label: string, minLen: number, maxLen: number): string | null {
    const trimmed = String(text || '').trim();
    if (trimmed.length < minLen || trimmed.length > maxLen) {
        return `${label}长度须在 ${minLen} 至 ${maxLen} 个字符之间`;
    }
    const normalized = trimmed
        .normalize('NFKC')
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
        .replace(/[\s\-_.*·•|+\\/（）()【】[\]{}<>~^`'"，。！？：；]/g, '')
        .toLowerCase();
    const patterns = [
        /https?:\/\//i,
        /www\./i,
        /\.(com|cn|net|org|xyz|cc|top|me|gg|io|vip|icu|shop|link|ly|tv)\b/i,
        /(vx|wx|wechat|qq|q群|tg|telegram|discord|line|v信|威信|微芯|薇信|加v|加微|扣扣|企鹅群|公众号|小程序)/i,
        /(微信|加群|代练|外挂|脚本|卡密|售价|出号|卖号|私聊|联系我|引流|推广|刷分|淘宝|拼多多|闲鱼|小红书号|抖音号|关注我|主页看)/i,
        /\d{7,}/,
    ];
    for (const re of patterns) {
        if (re.test(trimmed) || re.test(normalized)) {
            return `${label}包含不允许的联系方式、链接或推广内容`;
        }
    }
    return null;
}

module.exports = {
    MIN_FLOOR_COORD,
    DOOR_CELLS,
    DOOR_ENTRY,
    PICKUP_CELL,
    TYPE_NAME_TO_CODE,
    ZONE_RULES,
    getFurnitureMetaMap,
    getOverlapAllowMap,
    canTypesOverlap,
    footprintForItem,
    tableAndChairCells,
    rotateTableAroundCenter,
    resolveRoomDimensions,
    isValidExpansionSize,
    zoneBounds,
    isPlacementValid,
    validateRoomPathing,
    estimateDecorScore,
    validateLayoutText,
};
