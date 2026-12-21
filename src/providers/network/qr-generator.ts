/**
 * Zero-dependency Local QR Code Generator (ISO/IEC 18004, Byte Mode, EC Level M).
 * Supports Versions 1–6 (up to 106 UTF-8 bytes) — ideal for LAN URLs such as
 * http://192.168.1.42:3000 with zero external API calls or dependencies.
 */

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecCodewordsPerBlock: number;
  readonly numBlocks: number;
  readonly alignmentCenters: readonly number[];
}

// ISO/IEC 18004 EC Level M parameters for Versions 1 to 6
const VERSION_SPECS: readonly QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, ecCodewordsPerBlock: 10, numBlocks: 1, alignmentCenters: [] },
  { version: 2, size: 25, dataCodewords: 28, ecCodewordsPerBlock: 16, numBlocks: 1, alignmentCenters: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, ecCodewordsPerBlock: 26, numBlocks: 1, alignmentCenters: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, ecCodewordsPerBlock: 18, numBlocks: 2, alignmentCenters: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, ecCodewordsPerBlock: 24, numBlocks: 2, alignmentCenters: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, ecCodewordsPerBlock: 16, numBlocks: 4, alignmentCenters: [6, 34] },
];

// GF(256) arithmetic tables (primitive polynomial 0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGfTables() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = (data[i]! ^ rem[0]!) & 0xff;
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1]!;
    }
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
      }
    }
  }
  return rem;
}

function selectSpec(byteLength: number): QrVersionSpec {
  // Byte mode overhead: 4-bit mode + 8-bit length + 4-bit terminator = 16 bits = 2 bytes
  for (const spec of VERSION_SPECS) {
    if (byteLength + 2 <= spec.dataCodewords) {
      return spec;
    }
  }
  throw new Error('Texto muito longo para o gerador local de QR Code (max 106 bytes).');
}

function encodeDataCodewords(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte mode (0100)
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for versions 1-9)
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i]!, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const out = new Uint8Array(spec.dataCodewords);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b]!;
    }
    out[i] = val;
  }

  // Pad bytes alternating 0xEC, 0x11
  let padToggle = true;
  for (let i = usedBytes; i < spec.dataCodewords; i++) {
    out[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return out;
}

function interleaveCodewords(data: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const blockLen = spec.dataCodewords / spec.numBlocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  for (let b = 0; b < spec.numBlocks; b++) {
    const slice = data.subarray(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeRemainder(slice, spec.ecCodewordsPerBlock));
  }

  const totalLen = spec.dataCodewords + spec.numBlocks * spec.ecCodewordsPerBlock;
  const result = new Uint8Array(totalLen);
  let pos = 0;

  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < spec.numBlocks; b++) {
      result[pos++] = dataBlocks[b]![i]!;
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i++) {
    for (let b = 0; b < spec.numBlocks; b++) {
      result[pos++] = ecBlocks[b]![i]!;
    }
  }

  return result;
}

function drawFinderPattern(
  modules: Uint8Array,
  isFunc: Uint8Array,
  size: number,
  cx: number,
  cy: number,
): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || x >= size || y < 0 || y >= size) continue;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const dark = dist !== 2 && dist !== 4;
      modules[y * size + x] = dark ? 1 : 0;
      isFunc[y * size + x] = 1;
    }
  }
}

function drawAlignmentPattern(
  modules: Uint8Array,
  isFunc: Uint8Array,
  size: number,
  cx: number,
  cy: number,
): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      modules[y * size + x] = dist !== 1 ? 1 : 0;
      isFunc[y * size + x] = 1;
    }
  }
}

function computeFormatBits(mask: number): number {
  // EC Level M = 00
  const data = (0b00 << 3) | (mask & 0x7);
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFormatInfo(modules: Uint8Array, isFunc: Uint8Array, size: number, mask: number): void {
  const bits = computeFormatBits(mask);

  // Copy 1: around top-left finder
  for (let i = 0; i <= 5; i++) {
    modules[i * size + 8] = (bits >>> i) & 1;
    isFunc[i * size + 8] = 1;
  }
  modules[7 * size + 8] = (bits >>> 6) & 1;
  isFunc[7 * size + 8] = 1;
  modules[8 * size + 8] = (bits >>> 7) & 1;
  isFunc[8 * size + 8] = 1;
  modules[8 * size + 7] = (bits >>> 8) & 1;
  isFunc[8 * size + 7] = 1;
  for (let i = 9; i < 15; i++) {
    modules[8 * size + (14 - i)] = (bits >>> i) & 1;
    isFunc[8 * size + (14 - i)] = 1;
  }

  // Copy 2: bottom-left & top-right
  for (let i = 0; i < 8; i++) {
    modules[8 * size + (size - 1 - i)] = (bits >>> i) & 1;
    isFunc[8 * size + (size - 1 - i)] = 1;
  }
  for (let i = 8; i < 15; i++) {
    modules[(size - 15 + i) * size + 8] = (bits >>> i) & 1;
    isFunc[(size - 15 + i) * size + 8] = 1;
  }
  // Dark module
  modules[(size - 8) * size + 8] = 1;
  isFunc[(size - 8) * size + 8] = 1;
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: runs of 5+ same color in rows and columns
  for (let y = 0; y < size; y++) {
    let runColor = modules[y * size]!;
    let runLen = 1;
    for (let x = 1; x < size; x++) {
      const c = modules[y * size + x]!;
      if (c === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }
  for (let x = 0; x < size; x++) {
    let runColor = modules[x]!;
    let runLen = 1;
    for (let y = 1; y < size; y++) {
      const c = modules[y * size + x]!;
      if (c === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = modules[y * size + x]!;
      if (
        c === modules[y * size + x + 1] &&
        c === modules[(y + 1) * size + x] &&
        c === modules[(y + 1) * size + x + 1]
      ) {
        score += 3;
      }
    }
  }
  return score;
}

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  readonly modules: Uint8Array;
}

export function generateQrMatrix(text: string): QrMatrix {
  const bytes = Buffer.from(text, 'utf8');
  const spec = selectSpec(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const allCodewords = interleaveCodewords(dataCodewords, spec);

  const size = spec.size;
  const baseModules = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);

  // Timing patterns
  for (let i = 0; i < size; i++) {
    const bit = i % 2 === 0 ? 1 : 0;
    baseModules[6 * size + i] = bit;
    isFunc[6 * size + i] = 1;
    baseModules[i * size + 6] = bit;
    isFunc[i * size + 6] = 1;
  }

  // Finder patterns
  drawFinderPattern(baseModules, isFunc, size, 3, 3);
  drawFinderPattern(baseModules, isFunc, size, size - 4, 3);
  drawFinderPattern(baseModules, isFunc, size, 3, size - 4);

  // Alignment patterns
  const centers = spec.alignmentCenters;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === centers.length - 1) || (i === centers.length - 1 && j === 0)) {
        continue;
      }
      drawAlignmentPattern(baseModules, isFunc, size, centers[i]!, centers[j]!);
    }
  }

  // Reserve format info cells
  drawFormatInfo(baseModules, isFunc, size, 0);

  // Place data bits in zig-zag order
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunc[y * size + x]) {
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (allCodewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          baseModules[y * size + x] = dark;
        }
      }
    }
  }

  // Try all 8 masks and pick the lowest penalty score
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = baseModules;

  for (let m = 0; m < 8; m++) {
    const candidate = new Uint8Array(baseModules);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!isFunc[y * size + x] && maskBit(m, x, y)) {
          candidate[y * size + x] = candidate[y * size + x]! ^ 1;
        }
      }
    }
    drawFormatInfo(candidate, new Uint8Array(size * size), size, m);
    const sc = penaltyScore(candidate, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = m;
      bestModules = candidate;
    }
  }

  void bestMask;
  return { version: spec.version, size, modules: bestModules };
}

export function generateQrCodeSvg(
  text: string,
  options?: { fg?: string; bg?: string; quietZone?: number },
): string {
  const { size, modules } = generateQrMatrix(text);
  const quiet = options?.quietZone ?? 4;
  const total = size + quiet * 2;
  const fg = options?.fg ?? '#0a0d0a';
  const bg = options?.bg ?? '#F2E8D5';

  const parts: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y * size + x]) {
        parts.push(`M${x + quiet},${y + quiet}h1v1h-1z`);
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code Wi-Fi">` +
    `<rect width="100%" height="100%" fill="${bg}"/>` +
    `<path d="${parts.join('')}" fill="${fg}"/>` +
    `</svg>`
  );
}
