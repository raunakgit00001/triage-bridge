/**
 * Pure-JS ISO/IEC 18004 QR Code Generator (Byte Mode, ECC Level L, Versions 1–10).
 * Zero external dependencies, zero innerHTML, works 100% offline.
 */

(function (root) {
  "use strict";

  // [maxBytes, totalDataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
  const VERSION_SPECS = [
    null,
    [17, 19, 7, 1, 19, 0, 0],     // V1 (21x21)
    [32, 34, 10, 1, 34, 0, 0],    // V2 (25x25)
    [53, 55, 15, 1, 55, 0, 0],    // V3 (29x29)
    [78, 80, 20, 1, 80, 0, 0],    // V4 (33x33)
    [106, 108, 26, 1, 108, 0, 0], // V5 (37x37)
    [134, 136, 18, 2, 68, 0, 0],  // V6 (41x41)
    [154, 156, 20, 2, 78, 0, 0],  // V7 (45x45)
    [192, 194, 24, 2, 97, 0, 0],  // V8 (49x49)
    [230, 232, 30, 2, 116, 0, 0], // V9 (53x53)
    [271, 274, 18, 4, 68, 1, 69]  // V10 (57x57)
  ];

  const ALIGNMENT_COORDS = [
    null,
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50]
  ];

  const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

  const VERSION_INFO_BITS = {
    7: 0x07c94,
    8: 0x085bc,
    9: 0x09a99,
    10: 0x0a4d3
  };

  // Precompute GF(256) exp and log tables with primitive poly 0x11D
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let val = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = val;
      GF_LOG[val] = i;
      val <<= 1;
      if (val & 0x100) val ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncodeBlock(dataBytes, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const buf = new Uint8Array(dataBytes.length + ecLen);
    buf.set(dataBytes, 0);
    for (let i = 0; i < dataBytes.length; i++) {
      const coef = buf[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          buf[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return Array.from(buf.slice(dataBytes.length));
  }

  function encodeUtf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") {
      return Array.from(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return bytes;
  }

  function pushBits(bits, value, count) {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((value >> i) & 1);
    }
  }

  function encodeDataBits(bytes, version) {
    const spec = VERSION_SPECS[version];
    const totalDataCodewords = spec[1];
    const capacityBits = totalDataCodewords * 8;
    const bits = [];

    pushBits(bits, 0b0100, 4); // Byte mode
    pushBits(bits, bytes.length, version >= 10 ? 16 : 8);
    for (const b of bytes) pushBits(bits, b, 8);

    const terminator = Math.min(4, capacityBits - bits.length);
    for (let i = 0; i < terminator; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      codewords.push(byte);
    }

    let padToggle = 0;
    while (codewords.length < totalDataCodewords) {
      codewords.push(padToggle % 2 === 0 ? 0xec : 0x11);
      padToggle++;
    }
    return codewords;
  }

  function buildFinalBits(dataCodewords, version) {
    const [, , ecLen, g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_SPECS[version];
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let b = 0; b < g1Blocks; b++) {
      const slice = dataCodewords.slice(offset, offset + g1Data);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncodeBlock(slice, ecLen));
      offset += g1Data;
    }
    for (let b = 0; b < g2Blocks; b++) {
      const slice = dataCodewords.slice(offset, offset + g2Data);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncodeBlock(slice, ecLen));
      offset += g2Data;
    }

    const interleaved = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) interleaved.push(blk[i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const blk of ecBlocks) {
        interleaved.push(blk[i]);
      }
    }

    const finalBits = [];
    for (const cw of interleaved) pushBits(finalBits, cw, 8);
    for (let r = 0; r < REMAINDER_BITS[version]; r++) finalBits.push(0);
    return finalBits;
  }

  function computeFormatBits(maskIndex) {
    // ECC Level L = 01 (binary) -> 5-bit data = (0b01 << 3) | maskIndex
    const data = (1 << 3) | maskIndex;
    let rem = data << 10;
    const gen = 0x537;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) rem ^= gen << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function createEmptyGrid(size) {
    return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  }

  function createReservedGrid(size) {
    return Array.from({ length: size }, () => new Uint8Array(size));
  }

  function placeFinder(grid, reserved, top, left) {
    const size = grid.length;
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        grid[r][c] = inOuter && (onBorder || inCenter) ? 1 : 0;
        reserved[r][c] = 1;
      }
    }
  }

  function placeAlignment(grid, reserved, centerR, centerC) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        if (reserved[centerR + dr][centerC + dc]) return;
      }
    }
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        grid[centerR + dr][centerC + dc] = isDark ? 1 : 0;
        reserved[centerR + dr][centerC + dc] = 1;
      }
    }
  }

  function placeFunctionPatterns(grid, reserved, version) {
    const size = grid.length;
    placeFinder(grid, reserved, 0, 0);
    placeFinder(grid, reserved, 0, size - 7);
    placeFinder(grid, reserved, size - 7, 0);

    const coords = ALIGNMENT_COORDS[version];
    for (const r of coords) {
      for (const c of coords) {
        placeAlignment(grid, reserved, r, c);
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      if (!reserved[6][i]) {
        grid[6][i] = bit;
        reserved[6][i] = 1;
      }
      if (!reserved[i][6]) {
        grid[i][6] = bit;
        reserved[i][6] = 1;
      }
    }

    // Dark module
    grid[4 * version + 9][8] = 1;
    reserved[4 * version + 9][8] = 1;

    // Reserve format areas
    for (let i = 0; i <= 8; i++) {
      if (!reserved[8][i]) reserved[8][i] = 1;
      if (!reserved[i][8]) reserved[i][8] = 1;
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1;
      if (i < 7) reserved[size - 1 - i][8] = 1;
    }

    // Version info for V7+
    if (version >= 7) {
      const vBits = VERSION_INFO_BITS[version];
      for (let k = 0; k < 18; k++) {
        const bit = (vBits >> k) & 1;
        const trR = Math.floor(k / 3);
        const trC = size - 11 + (k % 3);
        grid[trR][trC] = bit;
        reserved[trR][trC] = 1;

        const blR = size - 11 + (k % 3);
        const blC = Math.floor(k / 3);
        grid[blR][blC] = bit;
        reserved[blR][blC] = 1;
      }
    }
  }

  function writeFormatBits(grid, maskIndex) {
    const size = grid.length;
    const fmt = computeFormatBits(maskIndex);

    // Strip 1 around top-left finder
    const coordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    // Strip 2 bottom-left & top-right
    const coordsB = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
      [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
      [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
    ];

    for (let i = 0; i < 15; i++) {
      const bit = (fmt >> (14 - i)) & 1;
      grid[coordsA[i][0]][coordsA[i][1]] = bit;
      grid[coordsB[i][0]][coordsB[i][1]] = bit;
    }
  }

  function maskCondition(maskIndex, r, c) {
    switch (maskIndex) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function placeDataAndMask(baseGrid, reserved, bits, maskIndex) {
    const size = baseGrid.length;
    const grid = baseGrid.map((row) => Int8Array.from(row));
    let bitIdx = 0;
    let upward = true;

    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = upward ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (reserved[r][c]) continue;
          const rawBit = bitIdx < bits.length ? bits[bitIdx++] : 0;
          grid[r][c] = rawBit ^ (maskCondition(maskIndex, r, c) ? 1 : 0);
        }
      }
      upward = !upward;
    }

    writeFormatBits(grid, maskIndex);
    return grid;
  }

  function evaluatePenalty(grid) {
    const n = grid.length;
    let penalty = 0;

    // Rule 1: 5+ consecutive same-color modules in row/col
    for (let r = 0; r < n; r++) {
      let runR = 1;
      let runC = 1;
      for (let c = 1; c < n; c++) {
        if (grid[r][c] === grid[r][c - 1]) runR++;
        else {
          if (runR >= 5) penalty += 3 + (runR - 5);
          runR = 1;
        }
        if (grid[c][r] === grid[c - 1][r]) runC++;
        else {
          if (runC >= 5) penalty += 3 + (runC - 5);
          runC = 1;
        }
      }
      if (runR >= 5) penalty += 3 + (runR - 5);
      if (runC >= 5) penalty += 3 + (runC - 5);
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 3: Finder-like 1:1:3:1:1 patterns with 4-module light margin
    const patA = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const patB = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= n - 11; j++) {
        let mRowA = true, mRowB = true, mColA = true, mColB = true;
        for (let k = 0; k < 11; k++) {
          if (grid[i][j + k] !== patA[k]) mRowA = false;
          if (grid[i][j + k] !== patB[k]) mRowB = false;
          if (grid[j + k][i] !== patA[k]) mColA = false;
          if (grid[j + k][i] !== patB[k]) mColB = false;
        }
        if (mRowA) penalty += 40;
        if (mRowB) penalty += 40;
        if (mColA) penalty += 40;
        if (mColB) penalty += 40;
      }
    }

    // Rule 4: Dark ratio deviation from 50%
    let dark = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) if (grid[r][c] === 1) dark++;
    }
    const pct = (dark * 100) / (n * n);
    const prev5 = Math.floor(pct / 5) * 5;
    const next5 = prev5 + 5;
    penalty += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

    return penalty;
  }

  /**
   * Generates a QR Code boolean matrix (1 = dark, 0 = light) for ECC Level L.
   */
  function generateMatrix(text) {
    const bytes = encodeUtf8Bytes(String(text || ""));
    let version = -1;
    for (let v = 1; v < VERSION_SPECS.length; v++) {
      if (bytes.length <= VERSION_SPECS[v][0]) {
        version = v;
        break;
      }
    }
    if (version === -1) {
      throw new Error(`Payload exceeds max QR Version 10-L capacity (271 bytes, got ${bytes.length}).`);
    }

    const size = 17 + 4 * version;
    const baseGrid = createEmptyGrid(size);
    const reserved = createReservedGrid(size);
    placeFunctionPatterns(baseGrid, reserved, version);

    const dataCodewords = encodeDataBits(bytes, version);
    const finalBits = buildFinalBits(dataCodewords, version);

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const candidate = placeDataAndMask(baseGrid, reserved, finalBits, m);
      const score = evaluatePenalty(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestGrid = candidate;
      }
    }

    return {
      version,
      size,
      matrix: bestGrid
    };
  }

  /**
   * Creates an SVG DOM Element via createElementNS (zero innerHTML).
   */
  function createSvgElement(text, quietZone = 3) {
    const { size, matrix } = generateMatrix(text);
    const total = size + quietZone * 2;
    const ns = "http://www.w3.org/2000/svg";

    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
    svg.setAttribute("width", "144");
    svg.setAttribute("height", "144");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Scannable QR code with ER handoff summary");
    svg.setAttribute("shape-rendering", "crispEdges");

    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("width", String(total));
    bg.setAttribute("height", String(total));
    bg.setAttribute("fill", "#ffffff");
    svg.appendChild(bg);

    const pathParts = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (matrix[r][c] === 1) {
          pathParts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
        }
      }
    }

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", pathParts.join(""));
    path.setAttribute("fill", "#000000");
    svg.appendChild(path);

    return svg;
  }

  const QRSvg = {
    generateMatrix,
    createSvgElement,
    rsEncodeBlock,
    computeFormatBits
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = QRSvg;
  }
  if (typeof window !== "undefined") {
    window.QRSvg = QRSvg;
  }
})(typeof window !== "undefined" ? window : globalThis);
