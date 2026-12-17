// Grid descriptors over arbitrary (crop) windows of small grayscale frames.
// A summed-area table makes any window cheap, so the same source frame can be
// described under many crop hypotheses without resampling the image.
import type { Crop } from "./types.ts";

/** Summed-area table, (w+1) x (h+1), exact in int32 for 8-bit pixels. */
export function integral(px: Uint8Array, off: number, w: number, h: number, out?: Int32Array): Int32Array {
  const W1 = w + 1;
  const ii = out ?? new Int32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    const src = off + y * w;
    const dst = (y + 1) * W1;
    for (let x = 0; x < w; x++) {
      row += px[src + x];
      ii[dst + x + 1] = ii[dst - W1 + x + 1] + row;
    }
  }
  return ii;
}

/** Bilinear lookup into the summed-area table at fractional pixel coordinates. */
function at(ii: Int32Array, W1: number, w: number, h: number, x: number, y: number): number {
  if (x < 0) x = 0; else if (x > w) x = w;
  if (y < 0) y = 0; else if (y > h) y = h;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = x0 < w ? x0 + 1 : x0, y1 = y0 < h ? y0 + 1 : y0;
  const fx = x - x0, fy = y - y0;
  const a = ii[y0 * W1 + x0], b = ii[y0 * W1 + x1], c = ii[y1 * W1 + x0], d = ii[y1 * W1 + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * Mean intensity of gx * gy cells tiling the window `r` (normalised coords),
 * restricted to the top `rows` fraction of the window. Writes into out[off..].
 */
export function cells(ii: Int32Array, w: number, h: number, r: Crop, gx: number, gy: number, rows: number, out: Float32Array, off = 0): void {
  const W1 = w + 1;
  const x0 = r.x * w, y0 = r.y * h, cw = (r.w * w) / gx, chh = (r.h * h * rows) / gy;
  const area = cw * chh;
  for (let j = 0; j < gy; j++) {
    const ya = y0 + j * chh, yb = ya + chh;
    for (let i = 0; i < gx; i++) {
      const xa = x0 + i * cw, xb = xa + cw;
      const s = at(ii, W1, w, h, xb, yb) - at(ii, W1, w, h, xa, yb) - at(ii, W1, w, h, xb, ya) + at(ii, W1, w, h, xa, ya);
      out[off + j * gx + i] = s / area;
    }
  }
}

/** Zero-mean, unit-norm in place; returns the standard deviation before normalising. */
export function normalize(v: Float32Array, off: number, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += v[off + i];
  const m = s / n;
  let q = 0;
  for (let i = 0; i < n; i++) {
    const d = v[off + i] - m;
    v[off + i] = d;
    q += d * d;
  }
  const std = Math.sqrt(q / n);
  const inv = q > 1e-9 ? 1 / Math.sqrt(q) : 0;
  for (let i = 0; i < n; i++) v[off + i] *= inv;
  return std;
}

export function dot(a: Float32Array, ao: number, b: Float32Array, bo: number, n: number): number {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  let i = 0;
  for (; i + 3 < n; i += 4) {
    s0 += a[ao + i] * b[bo + i];
    s1 += a[ao + i + 1] * b[bo + i + 1];
    s2 += a[ao + i + 2] * b[bo + i + 2];
    s3 += a[ao + i + 3] * b[bo + i + 3];
  }
  for (; i < n; i++) s0 += a[ao + i] * b[bo + i];
  return s0 + s1 + s2 + s3;
}

/**
 * Fine descriptor used for alignment scores: raw cell means, with stats for
 * the whole window and for its top part, so a burned-in caption at the bottom
 * can be ignored by taking the better of the two correlations.
 */
export interface Fine {
  v: Float32Array;
  gx: number;
  gy: number;
  gyTop: number;
  std: number;
}

export function fineDescriptor(ii: Int32Array, w: number, h: number, r: Crop, gx: number, gy: number): Fine {
  const v = new Float32Array(gx * gy);
  cells(ii, w, h, r, gx, gy, 1, v, 0);
  let s = 0, q = 0;
  for (let i = 0; i < v.length; i++) { s += v[i]; q += v[i] * v[i]; }
  const m = s / v.length;
  return { v, gx, gy, gyTop: Math.round(gy * 0.75), std: Math.sqrt(Math.max(0, q / v.length - m * m)) };
}

function corr(a: Float32Array, b: Float32Array, from: number, to: number): number {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = from; i < to; i++) {
    const x = a[i], y = b[i];
    sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  const n = to - from;
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  if (va < 1e-6 || vb < 1e-6) return 0;
  return (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}

/** Normalised cross-correlation, robust to a caption band at the bottom. */
export function ncc(a: Fine, b: Fine): number {
  const full = corr(a.v, b.v, 0, a.v.length);
  const top = corr(a.v, b.v, 0, a.gyTop * a.gx);
  return full > top ? full : top;
}

/** Plain NCC over the whole window (used by the dissolve model). */
export function nccFull(a: Fine, b: Fine): number {
  return corr(a.v, b.v, 0, a.v.length);
}

/** Pick a cells grid with roughly square cells for a window of the given pixel aspect. */
export function gridFor(aspect: number, cellsTarget: number): [number, number] {
  const gy = Math.max(3, Math.round(Math.sqrt(cellsTarget / aspect)));
  const gx = Math.max(3, Math.round(cellsTarget / gy));
  return [gx, gy];
}
