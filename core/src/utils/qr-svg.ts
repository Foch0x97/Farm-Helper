/**
 * Pure TypeScript ISO/IEC 18004 QR Code (Byte mode, ECC Level M, Versions 1–10)
 * SVG generator for offline TOTP authenticator provisioning.
 * No external network requests or third-party QR libraries required.
 */

interface VersionSpec {
    version: number;
    totalCodewords: number;
    ecPerBlock: number;
    group1Blocks: number;
    group1DataCodewords: number;
    group2Blocks: number;
    group2DataCodewords: number;
    alignmentCoords: number[];
    versionBits?: number;
}

// ISO/IEC 18004 Tables 9 & E.1 — ECC Level M (15% recovery), Versions 1–14.
const VERSION_SPECS: VersionSpec[] = [
    { version: 1, totalCodewords: 26, ecPerBlock: 10, group1Blocks: 1, group1DataCodewords: 16, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [] },
    { version: 2, totalCodewords: 44, ecPerBlock: 16, group1Blocks: 1, group1DataCodewords: 28, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 18] },
    { version: 3, totalCodewords: 70, ecPerBlock: 26, group1Blocks: 1, group1DataCodewords: 44, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 22] },
    { version: 4, totalCodewords: 100, ecPerBlock: 18, group1Blocks: 2, group1DataCodewords: 32, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 26] },
    { version: 5, totalCodewords: 134, ecPerBlock: 24, group1Blocks: 2, group1DataCodewords: 43, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 30] },
    { version: 6, totalCodewords: 172, ecPerBlock: 16, group1Blocks: 4, group1DataCodewords: 27, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 34] },
    { version: 7, totalCodewords: 196, ecPerBlock: 18, group1Blocks: 4, group1DataCodewords: 31, group2Blocks: 0, group2DataCodewords: 0, alignmentCoords: [6, 22, 38] },
    { version: 8, totalCodewords: 242, ecPerBlock: 22, group1Blocks: 2, group1DataCodewords: 38, group2Blocks: 2, group2DataCodewords: 39, alignmentCoords: [6, 24, 42] },
    { version: 9, totalCodewords: 292, ecPerBlock: 22, group1Blocks: 3, group1DataCodewords: 36, group2Blocks: 2, group2DataCodewords: 37, alignmentCoords: [6, 26, 46] },
    { version: 10, totalCodewords: 346, ecPerBlock: 26, group1Blocks: 4, group1DataCodewords: 43, group2Blocks: 1, group2DataCodewords: 44, alignmentCoords: [6, 28, 50] },
    { version: 11, totalCodewords: 404, ecPerBlock: 30, group1Blocks: 1, group1DataCodewords: 50, group2Blocks: 4, group2DataCodewords: 51, alignmentCoords: [6, 30, 54] },
    { version: 12, totalCodewords: 466, ecPerBlock: 22, group1Blocks: 6, group1DataCodewords: 36, group2Blocks: 2, group2DataCodewords: 37, alignmentCoords: [6, 32, 58] },
    { version: 13, totalCodewords: 532, ecPerBlock: 22, group1Blocks: 8, group1DataCodewords: 37, group2Blocks: 1, group2DataCodewords: 38, alignmentCoords: [6, 34, 62] },
    { version: 14, totalCodewords: 581, ecPerBlock: 24, group1Blocks: 4, group1DataCodewords: 40, group2Blocks: 5, group2DataCodewords: 41, alignmentCoords: [6, 26, 46, 66] },
];

function computeVersionBits(version: number): number {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
        if ((rem >>> i) & 1) {
            rem ^= 0x1f25 << (i - 12);
        }
    }
    return (version << 12) | rem;
}

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a: number, b: number): number {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
        const factor = data[i] ^ rem[0];
        for (let j = 0; j < ecCount - 1; j++) {
            rem[j] = rem[j + 1];
        }
        rem[ecCount - 1] = 0;
        if (factor !== 0) {
            for (let j = 0; j < ecCount; j++) {
                rem[j] ^= gfMul(gen[j + 1], factor);
            }
        }
    }
    return rem;
}

function selectVersion(byteLength: number): VersionSpec {
    for (const spec of VERSION_SPECS) {
        const dataCapacity = spec.group1Blocks * spec.group1DataCodewords + spec.group2Blocks * spec.group2DataCodewords;
        const countBits = spec.version <= 9 ? 8 : 16;
        const requiredBits = 4 + countBits + byteLength * 8;
        if (requiredBits <= dataCapacity * 8) {
            return spec;
        }
    }
    throw new Error('QR payload exceeds supported Version 10 ECC-M capacity');
}

function buildDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
    const dataCapacity = spec.group1Blocks * spec.group1DataCodewords + spec.group2Blocks * spec.group2DataCodewords;
    const bitCapacity = dataCapacity * 8;
    const bits: number[] = [];
    const pushBits = (val: number, len: number) => {
        for (let i = len - 1; i >= 0; i--) {
            bits.push((val >>> i) & 1);
        }
    };

    // Mode indicator: Byte mode = 0100
    pushBits(0b0100, 4);
    // Character count indicator
    pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
    // Payload bytes
    for (let i = 0; i < bytes.length; i++) {
        pushBits(bytes[i], 8);
    }
    // Terminator (up to 4 zero bits)
    const terminatorLen = Math.min(4, bitCapacity - bits.length);
    pushBits(0, terminatorLen);
    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = new Uint8Array(dataCapacity);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let b = 0; b < 8; b++) {
            byte = (byte << 1) | bits[i + b];
        }
        codewords[idx++] = byte;
    }
    // Pad codewords alternating 0xEC, 0x11
    let padToggle = 0;
    while (idx < dataCapacity) {
        codewords[idx++] = padToggle === 0 ? 0xec : 0x11;
        padToggle ^= 1;
    }
    return codewords;
}

function buildFinalCodewords(dataCodewords: Uint8Array, spec: VersionSpec): Uint8Array {
    const dataBlocks: Uint8Array[] = [];
    const ecBlocks: Uint8Array[] = [];
    let offset = 0;

    for (let i = 0; i < spec.group1Blocks; i++) {
        const block = dataCodewords.subarray(offset, offset + spec.group1DataCodewords);
        offset += spec.group1DataCodewords;
        dataBlocks.push(block);
        ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
    }
    for (let i = 0; i < spec.group2Blocks; i++) {
        const block = dataCodewords.subarray(offset, offset + spec.group2DataCodewords);
        offset += spec.group2DataCodewords;
        dataBlocks.push(block);
        ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
    }

    const result = new Uint8Array(spec.totalCodewords);
    let outIdx = 0;
    const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
    for (let col = 0; col < maxDataLen; col++) {
        for (const block of dataBlocks) {
            if (col < block.length) result[outIdx++] = block[col];
        }
    }
    for (let col = 0; col < spec.ecPerBlock; col++) {
        for (const block of ecBlocks) {
            result[outIdx++] = block[col];
        }
    }
    return result;
}

function computeFormatBits(mask: number): number {
    // ECC Level M = 00 (2 bits), mask = 3 bits
    const data = (0b00 << 3) | (mask & 0b111);
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
        if ((rem >>> i) & 1) {
            rem ^= 0x537 << (i - 10);
        }
    }
    return ((data << 10) | rem) ^ 0x5412;
}

function applyMaskCondition(mask: number, row: number, col: number): boolean {
    switch (mask) {
        case 0: return (row + col) % 2 === 0;
        case 1: return row % 2 === 0;
        case 2: return col % 3 === 0;
        case 3: return (row + col) % 3 === 0;
        case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
        case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
        case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
        case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
        default: return false;
    }
}

function scorePenalty(modules: boolean[][], size: number): number {
    let penalty = 0;

    // Rule 1: 5+ consecutive same-color modules in row or column
    for (let r = 0; r < size; r++) {
        let runColor = modules[r][0];
        let runLen = 1;
        for (let c = 1; c < size; c++) {
            if (modules[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
        let runColor = modules[0][c];
        let runLen = 1;
        for (let r = 1; r < size; r++) {
            if (modules[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = modules[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // Rule 2: 2x2 blocks of same color
    for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
            const v = modules[r][c];
            if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
                penalty += 3;
            }
        }
    }

    // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
    const checkFinderLike = (line: boolean[]) => {
        for (let i = 0; i <= line.length - 11; i++) {
            const p1 = line[i] && !line[i + 1] && line[i + 2] && line[i + 3] && line[i + 4] && !line[i + 5] && line[i + 6]
                && !line[i + 7] && !line[i + 8] && !line[i + 9] && !line[i + 10];
            const p2 = !line[i] && !line[i + 1] && !line[i + 2] && !line[i + 3]
                && line[i + 4] && !line[i + 5] && line[i + 6] && line[i + 7] && line[i + 8] && !line[i + 9] && line[i + 10];
            if (p1 || p2) penalty += 40;
        }
    };
    for (let r = 0; r < size; r++) checkFinderLike(modules[r]);
    for (let c = 0; c < size; c++) {
        const col: boolean[] = [];
        for (let r = 0; r < size; r++) col.push(modules[r][c]);
        checkFinderLike(col);
    }

    // Rule 4: Dark/light balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (modules[r][c]) dark++;
        }
    }
    const total = size * size;
    const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
    penalty += k * 10;

    return penalty;
}

export function encodeQrMatrix(text: string): boolean[][] {
    const bytes = Buffer.from(String(text || ''), 'utf8');
    const spec = selectVersion(bytes.length);
    const size = spec.version * 4 + 17;
    const dataCodewords = buildDataCodewords(bytes, spec);
    const finalCodewords = buildFinalCodewords(dataCodewords, spec);

    const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
    const isFunction: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

    const setFunctionModule = (r: number, c: number, dark: boolean) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        modules[r][c] = dark;
        isFunction[r][c] = true;
    };

    // 1. Finder patterns + separators (top-left, top-right, bottom-left)
    const drawFinder = (top: number, left: number) => {
        for (let dy = -1; dy <= 7; dy++) {
            for (let dx = -1; dx <= 7; dx++) {
                const r = top + dy;
                const c = left + dx;
                if (r < 0 || c < 0 || r >= size || c >= size) continue;
                const dist = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
                const dark = dist !== 2 && dist !== 4;
                setFunctionModule(r, c, dark);
            }
        }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // 2. Timing patterns
    for (let i = 8; i < size - 8; i++) {
        setFunctionModule(6, i, i % 2 === 0);
        setFunctionModule(i, 6, i % 2 === 0);
    }

    // 3. Alignment patterns
    const coords = spec.alignmentCoords;
    for (let i = 0; i < coords.length; i++) {
        for (let j = 0; j < coords.length; j++) {
            const isCorner = (i === 0 && j === 0)
                || (i === 0 && j === coords.length - 1)
                || (i === coords.length - 1 && j === 0);
            if (isCorner) continue;
            const cr = coords[i];
            const cc = coords[j];
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    const dist = Math.max(Math.abs(dy), Math.abs(dx));
                    setFunctionModule(cr + dy, cc + dx, dist !== 1);
                }
            }
        }
    }

    // 4. Reserve format info areas & dark module
    const drawFormatInfo = (mask: number) => {
        const bits = computeFormatBits(mask);
        // Around top-left finder
        for (let i = 0; i <= 5; i++) setFunctionModule(8, i, ((bits >>> (14 - i)) & 1) === 1);
        setFunctionModule(8, 7, ((bits >>> 8) & 1) === 1);
        setFunctionModule(8, 8, ((bits >>> 7) & 1) === 1);
        setFunctionModule(7, 8, ((bits >>> 6) & 1) === 1);
        for (let i = 9; i < 15; i++) setFunctionModule(14 - i, 8, ((bits >>> (14 - i)) & 1) === 1);

        // Bottom-left & top-right
        for (let i = 0; i < 7; i++) setFunctionModule(size - 1 - i, 8, ((bits >>> (14 - i)) & 1) === 1);
        setFunctionModule(size - 8, 8, true); // Dark module
        for (let i = 7; i < 15; i++) setFunctionModule(8, size - 15 + i, ((bits >>> (14 - i)) & 1) === 1);
    };
    drawFormatInfo(0);

    // 5. Version info blocks (Version >= 7)
    if (spec.version >= 7) {
        const vBits = computeVersionBits(spec.version);
        for (let i = 0; i < 18; i++) {
            const dark = ((vBits >>> i) & 1) === 1;
            const a = Math.floor(i / 3);
            const b = size - 11 + (i % 3);
            setFunctionModule(a, b, dark);
            setFunctionModule(b, a, dark);
        }
    }

    // 6. Place codeword bits in zigzag scan
    let bitIndex = 0;
    const totalBits = finalCodewords.length * 8;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < size; step++) {
            const row = upward ? size - 1 - step : step;
            for (let dx = 0; dx < 2; dx++) {
                const col = right - dx;
                if (isFunction[row][col]) continue;
                let dark = false;
                if (bitIndex < totalBits) {
                    dark = ((finalCodewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) === 1;
                    bitIndex++;
                }
                modules[row][col] = dark;
            }
        }
        upward = !upward;
    }

    // 7. Select optimal mask (0..7)
    let bestMask = 0;
    let bestPenalty = Number.POSITIVE_INFINITY;
    let bestMatrix: boolean[][] = modules;

    for (let mask = 0; mask < 8; mask++) {
        const candidate = modules.map((row, r) => row.map((val, c) => (
            isFunction[r][c] ? val : (applyMaskCondition(mask, r, c) ? !val : val)
        )));
        // Write candidate format bits
        const bits = computeFormatBits(mask);
        for (let i = 0; i <= 5; i++) candidate[8][i] = ((bits >>> (14 - i)) & 1) === 1;
        candidate[8][7] = ((bits >>> 8) & 1) === 1;
        candidate[8][8] = ((bits >>> 7) & 1) === 1;
        candidate[7][8] = ((bits >>> 6) & 1) === 1;
        for (let i = 9; i < 15; i++) candidate[14 - i][8] = ((bits >>> (14 - i)) & 1) === 1;
        for (let i = 0; i < 7; i++) candidate[size - 1 - i][8] = ((bits >>> (14 - i)) & 1) === 1;
        candidate[size - 8][8] = true;
        for (let i = 7; i < 15; i++) candidate[8][size - 15 + i] = ((bits >>> (14 - i)) & 1) === 1;

        const penalty = scorePenalty(candidate, size);
        if (penalty < bestPenalty) {
            bestPenalty = penalty;
            bestMask = mask;
            bestMatrix = candidate;
        }
    }

    void bestMask;
    return bestMatrix;
}

export function renderQrSvg(text: string, quietZone = 4): string {
    const matrix = encodeQrMatrix(text);
    const size = matrix.length;
    const total = size + quietZone * 2;
    const parts: string[] = [];

    for (let r = 0; r < size; r++) {
        let c = 0;
        while (c < size) {
            if (!matrix[r][c]) {
                c++;
                continue;
            }
            const start = c;
            while (c < size && matrix[r][c]) c++;
            const run = c - start;
            parts.push(`M${start + quietZone},${r + quietZone}h${run}v1h-${run}z`);
        }
    }

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="二次验证二维码">`,
        `<rect width="${total}" height="${total}" fill="#ffffff"/>`,
        `<path fill="#111827" d="${parts.join('')}"/>`,
        '</svg>',
    ].join('');
}
