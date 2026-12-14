import {esc} from './dom.js';

// ISO/IEC 18004 Model 2 (Byte mode, ECC Level M, Versions 1–12).
type BlockSpec = readonly [ecPerBlock: number, g1Count: number, g1Data: number, g2Count: number, g2Data: number];

const LEVEL_M_SPECS: readonly BlockSpec[] = [
    [10, 1, 16, 0, 0],
    [16, 1, 28, 0, 0],
    [26, 1, 44, 0, 0],
    [18, 2, 32, 0, 0],
    [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0],
    [18, 4, 31, 0, 0],
    [22, 2, 38, 2, 39],
    [22, 3, 36, 2, 37],
    [26, 4, 43, 1, 44],
    [30, 1, 50, 4, 51],
    [22, 6, 36, 2, 37]
];

const ALIGNMENT_COORDS: readonly (readonly number[])[] = [
    [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58]
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
}

function gfMul(a: number, b: number) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree: number) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        const root = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], root);
        }
        poly = next;
    }
    return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number) {
    const gen = rsGenerator(ecCount);
    const work = new Uint8Array(data.length + ecCount);
    work.set(data);
    for (let i = 0; i < data.length; i++) {
        const factor = work[i];
        if (!factor) continue;
        for (let j = 0; j < gen.length; j++) work[i + j] ^= gfMul(gen[j], factor);
    }
    return work.slice(data.length);
}

function bchRemainder(value: number, poly: number, polyBits: number) {
    let rem = value;
    const msb = (n: number) => 32 - Math.clz32(n);
    while (msb(rem) >= polyBits) rem ^= poly << (msb(rem) - polyBits);
    return rem;
}

function encodeBytes(bytes: Uint8Array) {
    let version = 0, spec: BlockSpec | null = null, dataCodewords = 0;
    for (let v = 1; v <= LEVEL_M_SPECS.length; v++) {
        const candidate = LEVEL_M_SPECS[v - 1];
        const totalData = candidate[1] * candidate[2] + candidate[3] * candidate[4];
        const headerBytes = v >= 10 ? 3 : 2;
        if (bytes.length <= totalData - headerBytes) {
            version = v;
            spec = candidate;
            dataCodewords = totalData;
            break;
        }
    }
    if (!spec) throw new Error('Text is too long for QR encoding.');
    const bits: number[] = [];
    const pushBits = (value: number, width: number) => {
        for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, version >= 10 ? 16 : 8);
    for (const byte of bytes) pushBits(byte, 8);
    const maxBits = dataCodewords * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const codewords = new Uint8Array(dataCodewords);
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
        codewords[i >> 3] = byte;
    }
    for (let i = bits.length >> 3, pad = 0; i < dataCodewords; i++, pad ^= 1) {
        codewords[i] = pad ? 0x11 : 0xec;
    }
    const [ecPerBlock, g1Count, g1Data, g2Count, g2Data] = spec;
    const dataBlocks: Uint8Array[] = [];
    const ecBlocks: Uint8Array[] = [];
    let offset = 0;
    for (let i = 0; i < g1Count + g2Count; i++) {
        const len = i < g1Count ? g1Data : g2Data;
        const block = codewords.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(block);
        ecBlocks.push(rsRemainder(block, ecPerBlock));
    }
    const interleaved: number[] = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let col = 0; col < maxDataLen; col++) {
        for (const block of dataBlocks) if (col < block.length) interleaved.push(block[col]);
    }
    for (let col = 0; col < ecPerBlock; col++) {
        for (const block of ecBlocks) interleaved.push(block[col]);
    }
    return { version, codewords: Uint8Array.from(interleaved) };
}

function buildMatrix(version: number, codewords: Uint8Array) {
    const size = version * 4 + 17;
    const grid = new Uint8Array(size * size);
    const reserved = new Uint8Array(size * size);
    const set = (r: number, c: number, dark: boolean, lock = true) => {
        const idx = r * size + c;
        grid[idx] = dark ? 1 : 0;
        if (lock) reserved[idx] = 1;
    };
    const placeFinder = (row: number, col: number) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = row + dr, c = col + dc;
                if (r < 0 || r >= size || c < 0 || c >= size) continue;
                const dark = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (
                    dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
                    (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
                );
                set(r, c, dark);
            }
        }
    };
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    const coords = ALIGNMENT_COORDS[version - 1];
    for (const r of coords) {
        for (const c of coords) {
            if (reserved[r * size + c]) continue;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
                    set(r + dr, c + dc, dark);
                }
            }
        }
    }

    for (let i = 8; i < size - 8; i++) {
        if (!reserved[6 * size + i]) set(6, i, i % 2 === 0);
        if (!reserved[i * size + 6]) set(i, 6, i % 2 === 0);
    }
    set(size - 8, 8, true);

    for (let i = 0; i <= 8; i++) {
        if (i !== 6) {
            reserved[8 * size + i] = 1;
            reserved[i * size + 8] = 1;
        }
        if (i < 8) reserved[8 * size + (size - 1 - i)] = 1;
        if (i < 7) reserved[(size - 1 - i) * size + 8] = 1;
    }
    if (version >= 7) {
        const verBits = (version << 12) | bchRemainder(version << 12, 0x1f25, 13);
        for (let i = 0; i < 18; i++) {
            const dark = ((verBits >>> i) & 1) === 1;
            set(Math.floor(i / 3), size - 11 + (i % 3), dark);
            set(size - 11 + (i % 3), Math.floor(i / 3), dark);
        }
    }

    let bitIndex = 0;
    let upward = true;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right > 0; right -= 2) {
        if (right === 6) right--;
        for (let step = 0; step < size; step++) {
            const r = upward ? size - 1 - step : step;
            for (const c of [right, right - 1]) {
                if (reserved[r * size + c]) continue;
                const bit = bitIndex < totalBits ? (codewords[bitIndex >> 3] >>> (7 - (bitIndex & 7))) & 1 : 0;
                bitIndex++;
                grid[r * size + c] = bit;
            }
        }
        upward = !upward;
    }
    return { size, grid, reserved };
}

const MASK_FNS: readonly ((r: number, c: number) => boolean)[] = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0
];

function applyFormat(grid: Uint8Array, size: number, maskId: number) {
    // EC Level M indicator is 00.
    const raw = maskId;
    const bits = ((raw << 10) | bchRemainder(raw << 10, 0x537, 11)) ^ 0x5412;
    for (let i = 0; i <= 5; i++) grid[8 * size + i] = (bits >>> (14 - i)) & 1;
    grid[8 * size + 7] = (bits >>> 8) & 1;
    grid[8 * size + 8] = (bits >>> 7) & 1;
    grid[7 * size + 8] = (bits >>> 6) & 1;
    for (let i = 0; i <= 5; i++) grid[(5 - i) * size + 8] = (bits >>> (5 - i)) & 1;
    for (let i = 0; i < 7; i++) grid[(size - 1 - i) * size + 8] = (bits >>> (14 - i)) & 1;
    for (let i = 0; i < 8; i++) grid[8 * size + (size - 8 + i)] = (bits >>> (7 - i)) & 1;
}

function penalty(grid: Uint8Array, size: number) {
    let score = 0, darkCount = 0;
    const linePenalty = (rowWise: boolean) => {
        for (let a = 0; a < size; a++) {
            let prev = -1, run = 0;
            for (let b = 0; b < size; b++) {
                const v = grid[rowWise ? a * size + b : b * size + a];
                if (rowWise && v) darkCount++;
                if (v === prev) {
                    run++;
                    if (run === 5) score += 3;
                    else if (run > 5) score += 1;
                } else {
                    prev = v;
                    run = 1;
                }
                if (b + 10 < size) {
                    const at = (k: number) => grid[rowWise ? a * size + b + k : (b + k) * size + a];
                    if (at(0) === 1 && at(1) === 0 && at(2) === 1 && at(3) === 1 && at(4) === 1 && at(5) === 0 && at(6) === 1 &&
                        at(7) === 0 && at(8) === 0 && at(9) === 0 && at(10) === 0) score += 40;
                    if (at(0) === 0 && at(1) === 0 && at(2) === 0 && at(3) === 0 && at(4) === 1 && at(5) === 0 && at(6) === 1 &&
                        at(7) === 1 && at(8) === 1 && at(9) === 0 && at(10) === 1) score += 40;
                }
            }
        }
    };
    linePenalty(true);
    linePenalty(false);
    for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
            const sum = grid[r * size + c] + grid[r * size + c + 1] + grid[(r + 1) * size + c] + grid[(r + 1) * size + c + 1];
            if (sum === 0 || sum === 4) score += 3;
        }
    }
    const percent = (darkCount * 100) / (size * size);
    const prev5 = Math.floor(Math.abs(percent - 50) / 5);
    return score + prev5 * 10;
}

export function qrMatrix(text: string) {
    const bytes = new TextEncoder().encode(text);
    const { version, codewords } = encodeBytes(bytes);
    const { size, grid, reserved } = buildMatrix(version, codewords);
    let bestGrid: Uint8Array = grid;
    let bestScore = Infinity;
    for (let maskId = 0; maskId < MASK_FNS.length; maskId++) {
        const candidate = grid.slice();
        const flip = MASK_FNS[maskId];
        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
                const idx = r * size + c;
                if (!reserved[idx] && flip(r, c)) candidate[idx] ^= 1;
            }
        }
        applyFormat(candidate, size, maskId);
        const score = penalty(candidate, size);
        if (score < bestScore) {
            bestScore = score;
            bestGrid = candidate;
        }
    }
    return { size, modules: bestGrid };
}

export function qrSvg(text: string, label = 'QR code') {
    const quiet = 4;
    const { size, modules } = qrMatrix(text);
    const total = size + quiet * 2;
    const paths: string[] = [];
    for (let r = 0; r < size; r++) {
        let c = 0;
        while (c < size) {
            if (!modules[r * size + c]) { c++; continue; }
            const start = c;
            while (c < size && modules[r * size + c]) c++;
            paths.push(`M${start + quiet},${r + quiet}h${c - start}v1h-${c - start}z`);
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}"><rect width="100%" height="100%" fill="#ffffff"/><path fill="#151515" d="${paths.join('')}"/></svg>`;
}
