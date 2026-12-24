export {};
/**
 * 偷菜人（stealers）解析：支持 repeated int64、packed varint 与 StealPlayer 子消息。
 * 严格解析，任一字节错位即返回空数组，避免误放行小号提前收获。
 */

const MIN_PLAUSIBLE_GID = 1000n;

function normalizeGid(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'bigint') return value > 0n ? value.toString() : '';
    if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : '';
    if (typeof value === 'string') {
        const text = value.trim();
        if (!/^\d+$/.test(text)) return '';
        const parsed = BigInt(text);
        return parsed > 0n ? parsed.toString() : '';
    }
    if (typeof value === 'object' && typeof (value as any).toString === 'function') {
        const text = String((value as any).toString()).trim();
        if (/^\d+$/.test(text)) {
            const parsed = BigInt(text);
            return parsed > 0n ? parsed.toString() : '';
        }
    }
    return '';
}

function toBuffer(value: unknown): Buffer | null {
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return Buffer.from(value);
    return null;
}

function readVarint(buffer: Buffer, cursor: number): { value: bigint; next: number } | null {
    let value = 0n;
    let shift = 0n;
    let index = cursor;
    while (index < buffer.length) {
        const byte = buffer[index];
        index += 1;
        value |= BigInt(byte & 0x7F) << shift;
        if ((byte & 0x80) === 0) return { value, next: index };
        shift += 7n;
        if (shift > 63n) return null;
    }
    return null;
}

function plausible(gids: string[]): boolean {
    if (!gids.length) return false;
    return gids.every((gid) => {
        try {
            return BigInt(gid) >= MIN_PLAUSIBLE_GID;
        } catch {
            return false;
        }
    });
}

function decodePackedVarints(buffer: Buffer): string[] | null {
    const gids: string[] = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const item = readVarint(buffer, cursor);
        if (!item) return null;
        cursor = item.next;
        const gid = normalizeGid(item.value);
        if (!gid) return null;
        gids.push(gid);
    }
    return gids.length ? gids : null;
}

function decodeStealPlayerMessages(buffer: Buffer): string[] | null {
    const gids: string[] = [];
    let cursor = 0;
    while (cursor < buffer.length) {
        const tag = readVarint(buffer, cursor);
        if (!tag) return null;
        const fieldNo = tag.value >> 3n;
        const wire = tag.value & 7n;
        if (wire !== 0n) return null;
        if (fieldNo === 1n) {
            const gidVarint = readVarint(buffer, tag.next);
            if (!gidVarint) return null;
            const gid = normalizeGid(gidVarint.value);
            if (!gid) return null;
            gids.push(gid);
            cursor = gidVarint.next;
        } else if (fieldNo === 2n) {
            const countVarint = readVarint(buffer, tag.next);
            if (!countVarint) return null;
            cursor = countVarint.next;
        } else {
            return null;
        }
    }
    return gids.length ? gids : null;
}

export function parseStealerGids(value: unknown): string[] {
    if (value === null || value === undefined) return [];
    if (Array.isArray(value)) {
        const gids = value.map(normalizeGid).filter(Boolean);
        return [...new Set(gids)];
    }
    const buffer = toBuffer(value);
    if (!buffer || buffer.length === 0) return [];
    const packed = decodePackedVarints(buffer);
    if (packed && plausible(packed)) return [...new Set(packed)];
    const players = decodeStealPlayerMessages(buffer);
    if (players && plausible(players)) return [...new Set(players)];
    return [];
}

export function hasStealer(value: unknown, gid: unknown): boolean {
    const target = normalizeGid(gid);
    if (!target) return false;
    return parseStealerGids(value).includes(target);
}

module.exports = { parseStealerGids, hasStealer };
