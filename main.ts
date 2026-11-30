// main.ts — Cutest Cat Picture Showdown entry (make.fun program/v1).
//
// "Mochi": an orange tabby kitten caught mid-yawn, wedged into a cardboard
// box that is far too small for her. One front paw drapes over the box edge,
// a yarn ball waits beside the box. Warm morning light, minimal background.
//
// The picture is drawn procedurally, pixel by pixel, by this program alone:
// a tiny signed-distance rasterizer (circles, ellipses, rounded rects,
// capsules, polygons, bezier strokes, a 5x7 bitmap font) plus a minimal PNG
// encoder built on node:zlib. No network, no downloaded image, no clock,
// no randomness: two runs produce byte-identical output.
//
// Output: $MAKEFUN_OUTPUT_DIR/entry.png (default /output/entry.png),
// 1024x1024 RGBA PNG, file mode 0644, well under the 1 MiB gate.
//
// Run: node main.ts            (grader: Node 22.23.4, cwd is the repo dir)
// Test locally: MAKEFUN_OUTPUT_DIR=out node main.ts

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const px = new Uint8ClampedArray(W * H * 4);

type RGBA = [number, number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Source-over blend of a single pixel (straight alpha).
function put(x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 4;
  if (a >= 1) {
    px[i] = r;
    px[i + 1] = g;
    px[i + 2] = b;
    px[i + 3] = 255;
    return;
  }
  const da = px[i + 3] / 255;
  const oa = a + da * (1 - a);
  if (oa <= 0) return;
  px[i] = Math.round((r * a + px[i] * da * (1 - a)) / oa);
  px[i + 1] = Math.round((g * a + px[i + 1] * da * (1 - a)) / oa);
  px[i + 2] = Math.round((b * a + px[i + 2] * da * (1 - a)) / oa);
  px[i + 3] = Math.round(oa * 255);
}

// Coverage from a signed distance (negative = inside), 1px anti-aliased edge.
function cov(d: number): number {
  return clamp(0.5 - d, 0, 1);
}

function fillCircle(cx: number, cy: number, r: number, c: RGBA): void {
  const x0 = Math.max(0, Math.floor(cx - r - 1));
  const x1 = Math.min(W - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1));
  const y1 = Math.min(H - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy) - r;
      const k = cov(d);
      if (k > 0) put(x, y, c[0], c[1], c[2], c[3] * k);
    }
  }
}

function fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGBA, rot = 0): void {
  const co = Math.cos(rot);
  const si = Math.sin(rot);
  const rad = Math.max(rx, ry) + 1;
  const x0 = Math.max(0, Math.floor(cx - rad - 1));
  const x1 = Math.min(W - 1, Math.ceil(cx + rad + 1));
  const y0 = Math.max(0, Math.floor(cy - rad - 1));
  const y1 = Math.min(H - 1, Math.ceil(cy + rad + 1));
  const m = Math.min(rx, ry);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const ux = dx * co + dy * si;
      const uy = -dx * si + dy * co;
      const q = Math.sqrt((ux / rx) * (ux / rx) + (uy / ry) * (uy / ry));
      const d = (q - 1) * m;
      const k = cov(d);
      if (k > 0) put(x, y, c[0], c[1], c[2], c[3] * k);
    }
  }
}

// Soft ellipse: alpha falls off radially (glow, blush, floor shadow).
function softEllipse(cx: number, cy: number, rx: number, ry: number, c: RGBA): void {
  const x0 = Math.max(0, Math.floor(cx - rx - 1));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx + 1));
  const y0 = Math.max(0, Math.floor(cy - ry - 1));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry + 1));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const q = dx * dx + dy * dy;
      if (q >= 1) continue;
      const a = c[3] * (1 - q) * (1 - q);
      if (a > 0.004) put(x, y, c[0], c[1], c[2], a);
    }
  }
}

function fillRoundRect(x: number, y: number, w: number, h: number, r: number, c: RGBA): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hx = w / 2 - r;
  const hy = h / 2 - r;
  const x0 = Math.max(0, Math.floor(x - 1));
  const x1 = Math.min(W - 1, Math.ceil(x + w + 1));
  const y0 = Math.max(0, Math.floor(y - 1));
  const y1 = Math.min(H - 1, Math.ceil(y + h + 1));
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const dx = Math.abs(xx + 0.5 - cx) - hx;
      const dy = Math.abs(yy + 0.5 - cy) - hy;
      const ox = Math.max(dx, 0);
      const oy = Math.max(dy, 0);
      const d = Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(dx, dy), 0) - r;
      const k = cov(d);
      if (k > 0) put(xx, yy, c[0], c[1], c[2], c[3] * k);
    }
  }
}

// Distance from a point to a segment.
function segDist(px0: number, py0: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px0 - x1) * dx + (py0 - y1) * dy) / len2;
  t = clamp(t, 0, 1);
  const qx = px0 - (x1 + t * dx);
  const qy = py0 - (y1 + t * dy);
  return Math.sqrt(qx * qx + qy * qy);
}

function capsule(x1: number, y1: number, x2: number, y2: number, r: number, c: RGBA): void {
  const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - r - 1));
  const x1b = Math.min(W - 1, Math.ceil(Math.max(x1, x2) + r + 1));
  const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - r - 1));
  const y1b = Math.min(H - 1, Math.ceil(Math.max(y1, y2) + r + 1));
  for (let y = y0; y <= y1b; y++) {
    for (let x = x0; x <= x1b; x++) {
      const d = segDist(x + 0.5, y + 0.5, x1, y1, x2, y2) - r;
      const k = cov(d);
      if (k > 0) put(x, y, c[0], c[1], c[2], c[3] * k);
    }
  }
}

// Quadratic bezier stroke, drawn as a chain of small circles.
function bezier(x1: number, y1: number, cx: number, cy: number, x2: number, y2: number, r: number, c: RGBA): void {
  const len = Math.hypot(x2 - x1, y2 - y1) + Math.hypot(cx - x1, cy - y1);
  const steps = Math.max(8, Math.ceil(len / 3));
  let px0 = x1;
  let py0 = y1;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * x1 + 2 * mt * t * cx + t * t * x2;
    const y = mt * mt * y1 + 2 * mt * t * cy + t * t * y2;
    capsule(px0, py0, x, y, r, c);
    px0 = x;
    py0 = y;
  }
}

function pointInPoly(x: number, y: number, pts: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Polygon fill with 2x2 supersampling for smooth edges.
function fillPoly(pts: Array<[number, number]>, c: RGBA): void {
  let minX = W;
  let maxX = 0;
  let minY = H;
  let maxY = 0;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const x0 = Math.max(0, Math.floor(minX));
  const x1 = Math.min(W - 1, Math.ceil(maxX));
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  const offs = [0.25, 0.75];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let hits = 0;
      for (const oy of offs) {
        for (const ox of offs) {
          if (pointInPoly(x + ox, y + oy, pts)) hits++;
        }
      }
      if (hits > 0) put(x, y, c[0], c[1], c[2], c[3] * (hits / 4));
    }
  }
}

function fillRectSolid(x: number, y: number, w: number, h: number, c: RGBA): void {
  const x0 = Math.max(0, Math.floor(x));
  const x1 = Math.min(W - 1, Math.ceil(x + w) - 1);
  const y0 = Math.max(0, Math.floor(y));
  const y1 = Math.min(H - 1, Math.ceil(y + h) - 1);
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      put(xx, yy, c[0], c[1], c[2], c[3]);
    }
  }
}

// ---- 5x7 bitmap font (only the glyphs the caption needs) ----
const FONT: Record<string, Array<string>> = {
  "M": ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  "o": [".....", ".###.", "#...#", "#...#", "#...#", "#...#", ".###."],
  "c": [".....", ".###.", "#...#", "#....", "#....", "#...#", ".###."],
  "h": ["#....", "#....", "#.##.", "##..#", "#...#", "#...#", "#...#"],
  "i": [".....", "..#..", ".....", ".##..", "..#..", "..#..", ".###."],
  "m": [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#.#.#", "#.#.#"],
  "d": ["....#", "....#", "..#.#", ".#..#", "#...#", "#...#", ".####"],
  "-": [".....", ".....", ".....", ".###.", ".....", ".....", "....."],
  "y": [".....", "#...#", "#...#", ".###.", "..#..", "..#..", ".##.."],
  "a": [".....", ".....", ".###.", "....#", ".####", "#...#", ".####"],
  "w": [".....", ".....", "#...#", "#.#.#", "#.#.#", "#.#.#", ".#.#."],
  "n": [".....", ".....", "#.##.", "##..#", "#...#", "#...#", "#...#"],
  "b": ["#....", "#....", "#.##.", "##..#", "#...#", "#...#", "####."],
  "x": [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  "t": ["..#..", "..#..", ".###.", "..#..", "..#..", "..#..", ".##.."],
  "s": [".....", ".....", ".####", "#....", ".###.", "....#", "####."],
  "l": [".##..", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  ",": [".....", ".....", ".....", ".....", "..#..", "..#..", ".#..."],
  "—": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

function drawText(text: string, cx: number, y: number, scale: number, c: RGBA): void {
  const adv = 6 * scale;
  const totalW = text.length * adv - scale;
  let x = Math.round(cx - totalW / 2);
  for (const ch of text) {
    const g = FONT[ch] ?? FONT[" "];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (g[row][col] === "#") {
          fillRectSolid(x + col * scale, y + row * scale, scale, scale, c);
        }
      }
    }
    x += adv;
  }
}

// ---- palette ----
const BG_TOP: RGBA = [255, 239, 214, 1];
const BG_BOT: RGBA = [255, 220, 174, 1];
const GLOW: RGBA = [255, 247, 232, 0.85];
const BOX: RGBA = [217, 168, 108, 1];
const BOX_DARK: RGBA = [185, 138, 82, 1];
const BOX_OPEN: RGBA = [122, 74, 38, 1];
const ORANGE: RGBA = [246, 168, 92, 1];
const STRIPE: RGBA = [224, 123, 46, 1];
const CREAM: RGBA = [255, 243, 223, 1];
const PINK_EAR: RGBA = [255, 179, 193, 1];
const NOSE: RGBA = [242, 125, 141, 1];
const DARK: RGBA = [74, 46, 26, 1];
const IRIS: RGBA = [217, 138, 43, 1];
const PUPIL: RGBA = [36, 20, 16, 1];
const MOUTH: RGBA = [110, 47, 36, 1];
const MOUTH_DEEP: RGBA = [85, 32, 25, 1];
const TONGUE: RGBA = [245, 138, 148, 1];
const WHISKER: RGBA = [138, 109, 75, 0.75];
const YARN: RGBA = [232, 93, 93, 1];
const YARN_DARK: RGBA = [194, 62, 62, 1];
const INK: RGBA = [107, 66, 38, 1];

function drawScene(): void {
  // 1. Warm background gradient (direct writes, opaque).
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const r = Math.round(BG_TOP[0] + (BG_BOT[0] - BG_TOP[0]) * t);
    const g = Math.round(BG_TOP[1] + (BG_BOT[1] - BG_TOP[1]) * t);
    const b = Math.round(BG_TOP[2] + (BG_BOT[2] - BG_TOP[2]) * t);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
      px[i + 3] = 255;
    }
  }

  // 2. Soft glow behind the cat + faint bokeh dots.
  softEllipse(512, 430, 430, 400, GLOW);
  fillCircle(180, 180, 46, [255, 255, 255, 0.1]);
  fillCircle(850, 150, 34, [255, 255, 255, 0.1]);
  fillCircle(880, 330, 26, [255, 255, 255, 0.12]);
  fillCircle(150, 390, 30, [255, 255, 255, 0.08]);
  fillCircle(830, 500, 22, [255, 255, 255, 0.08]);

  // 3. Floor shadow under the box.
  softEllipse(512, 966, 340, 20, [201, 143, 78, 0.35]);

  // 4. Tail tip peeking out from behind the box, left side — a gentle droop.
  capsule(214, 768, 172, 848, 22, ORANGE);
  capsule(188, 812, 204, 794, 9, STRIPE);
  fillCircle(170, 850, 20, CREAM);

  // 5. Box back panel + dark opening.
  fillRoundRect(212, 660, 600, 300, 16, BOX_DARK);
  fillEllipse(512, 672, 235, 24, BOX_OPEN);

  // 6. Cat chest (cream) rising out of the box.
  fillEllipse(512, 705, 155, 105, CREAM);

  // 7. Ears (outer first, then inner pink), drawn before the head.
  // Wide, soft triangles — no ball on the tip.
  fillPoly(
    [
      [345, 205],
      [350, 330],
      [480, 295],
    ],
    ORANGE,
  );
  fillCircle(350, 330, 14, ORANGE);
  fillCircle(480, 295, 14, ORANGE);
  fillPoly(
    [
      [679, 205],
      [674, 330],
      [544, 295],
    ],
    ORANGE,
  );
  fillCircle(674, 330, 14, ORANGE);
  fillCircle(544, 295, 14, ORANGE);
  fillPoly(
    [
      [360, 232],
      [368, 312],
      [446, 288],
    ],
    PINK_EAR,
  );
  fillCircle(360, 232, 8, PINK_EAR);
  fillCircle(368, 312, 8, PINK_EAR);
  fillCircle(446, 288, 8, PINK_EAR);
  fillPoly(
    [
      [664, 232],
      [656, 312],
      [578, 288],
    ],
    PINK_EAR,
  );
  fillCircle(664, 232, 8, PINK_EAR);
  fillCircle(656, 312, 8, PINK_EAR);
  fillCircle(578, 288, 8, PINK_EAR);

  // 8. Head.
  fillEllipse(512, 480, 232, 205, ORANGE);

  // Forehead stripes.
  bezier(512, 296, 512, 318, 512, 344, 7, STRIPE);
  bezier(468, 302, 462, 322, 454, 344, 7, STRIPE);
  bezier(556, 302, 562, 322, 570, 344, 7, STRIPE);
  // Cheek stripes.
  capsule(306, 470, 336, 486, 7, STRIPE);
  capsule(718, 470, 688, 486, 7, STRIPE);

  // 9. Eyes: big amber, wide open, gazing up — the cute part.
  for (const ex of [418, 606]) {
    fillCircle(ex, 468, 56, DARK);
    fillCircle(ex, 468, 50, IRIS);
    fillCircle(ex, 462, 24, PUPIL);
    fillCircle(ex - 16, 444, 13, [255, 255, 255, 1]);
    fillCircle(ex + 14, 486, 6, [255, 255, 255, 0.9]);
    // Upper lash line, arched.
    bezier(ex - 52, 436, ex, 402, ex + 52, 436, 5, DARK);
  }

  // 10. Blush cheeks.
  softEllipse(362, 560, 42, 26, [255, 158, 158, 0.45]);
  softEllipse(662, 560, 42, 26, [255, 158, 158, 0.45]);

  // 11. Nose + philtrum: upside-down triangle (wide top, point down), like a real cat nose.
  fillPoly(
    [
      [484, 540],
      [540, 540],
      [512, 570],
    ],
    NOSE,
  );
  capsule(512, 570, 512, 586, 3, [198, 93, 110, 1]);

  // 12. The yawn: wide open mouth with tongue.
  fillEllipse(512, 628, 60, 48, MOUTH);
  fillEllipse(512, 620, 40, 26, MOUTH_DEEP);
  fillEllipse(512, 648, 36, 22, TONGUE);
  fillEllipse(505, 642, 14, 8, [255, 179, 186, 0.8]);

  // 13. Whiskers.
  bezier(398, 556, 340, 540, 282, 516, 2, WHISKER);
  bezier(398, 566, 336, 566, 274, 566, 2, WHISKER);
  bezier(398, 576, 342, 592, 288, 612, 2, WHISKER);
  bezier(626, 556, 684, 540, 742, 516, 2, WHISKER);
  bezier(626, 566, 688, 566, 750, 566, 2, WHISKER);
  bezier(626, 576, 682, 592, 736, 612, 2, WHISKER);

  // 14. Box front face (covers the chest below the rim).
  fillRoundRect(212, 712, 600, 248, 16, BOX);
  // Cardboard tape strip down the middle.
  fillRectSolid(500, 712, 24, 248, [201, 155, 106, 1]);
  // Rim highlight along the top edge.
  fillRoundRect(212, 712, 600, 10, 5, [232, 186, 128, 1]);

  // 15. Yarn strand from the right paw to the ball, then the ball.
  bezier(676, 728, 740, 800, 838, 892, 3, YARN_DARK);
  fillCircle(878, 918, 48, YARN);
  bezier(836, 896, 878, 930, 920, 900, 3, YARN_DARK);
  bezier(840, 940, 880, 906, 916, 936, 3, YARN_DARK);
  bezier(878, 872, 900, 910, 884, 962, 3, YARN_DARK);
  fillCircle(862, 900, 12, [255, 255, 255, 0.35]);

  // 16. Front paws draped over the box edge.
  for (const pawX of [382, 642]) {
    fillEllipse(pawX, 712, 60, 40, [232, 201, 160, 1]);
    fillEllipse(pawX, 712, 56, 36, CREAM);
    capsule(pawX - 14, 730, pawX - 14, 748, 2, [217, 185, 140, 1]);
    capsule(pawX + 14, 730, pawX + 14, 748, 2, [217, 185, 140, 1]);
  }

  // 17. Caption pill: the little story, in words.
  fillRoundRect(196, 962, 632, 42, 21, [255, 248, 236, 0.94]);
  drawText("Mochi — mid-yawn, box too small", 512, 973, 3, INK);

  // 18. Gentle vignette.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x + 0.5 - 512) / 724;
      const dy = (y + 0.5 - 512) / 724;
      const d = Math.sqrt(dx * dx + dy * dy);
      const t = smoothstep(0.62, 1.0, d);
      if (t > 0) {
        const i = (y * W + x) * 4;
        const f = 1 - 0.1 * t;
        px[i] = Math.round(px[i] * f);
        px[i + 1] = Math.round(px[i + 1] * f);
        px[i + 2] = Math.round(px[i + 2] * f);
      }
    }
  }
}

// ---- minimal PNG encoder (filter 0, zlib level 9) ----
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR
    ? resolve(process.env.MAKEFUN_OUTPUT_DIR)
    : "/output";
  drawScene();
  const png = encodePng();
  mkdirSync(outDir, { recursive: true });
  const outPath = resolve(outDir, "entry.png");
  writeFileSync(outPath, png, { mode: 0o644 });
  chmodSync(outPath, 0o644);
  const sha = createHash("sha256").update(png).digest("hex");
  console.log(`wrote ${outPath} 1024x1024 ${png.length} bytes sha256=${sha}`);
}

main();
