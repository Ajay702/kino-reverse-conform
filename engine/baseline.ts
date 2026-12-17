// Baseline B0: today's manual workaround, automated. Shot boundaries from a
// content detector (a re-implementation of PySceneDetect's ContentDetector:
// mean HSV change between frames, threshold 27, minimum shot 15 frames), then
// a 64-bit DCT perceptual hash of each shot's middle frame, nearest library
// frame by Hamming distance, in-point from that one frame, speed assumed 1.0.
import { decodeRGB, probe } from "./ffmpeg.ts";
import type { Library } from "./library.ts";
import type { Segment, Timeline } from "./types.ts";

const DCT8: Float64Array = (() => {
  // first 8 rows of the 32-point DCT-II basis
  const m = new Float64Array(8 * 32);
  for (let k = 0; k < 8; k++) for (let n = 0; n < 32; n++) m[k * 32 + n] = Math.cos((Math.PI / 32) * (n + 0.5) * k);
  return m;
})();

/** imagehash-style pHash of a 32x32 grayscale image: 8x8 low DCT block > median. */
export function phash(img32: Float64Array): bigint {
  const tmp = new Float64Array(32 * 8);
  for (let y = 0; y < 32; y++) for (let k = 0; k < 8; k++) { let s = 0; for (let n = 0; n < 32; n++) s += img32[y * 32 + n] * DCT8[k * 32 + n]; tmp[y * 8 + k] = s; }
  const low = new Float64Array(64);
  for (let k2 = 0; k2 < 8; k2++) for (let k = 0; k < 8; k++) { let s = 0; for (let y = 0; y < 32; y++) s += tmp[y * 8 + k] * DCT8[k2 * 32 + y]; low[k2 * 8 + k] = s; }
  const med = [...low].sort((a, b) => a - b);
  const median = (med[31] + med[32]) / 2;
  let h = 0n;
  for (let i = 0; i < 64; i++) if (low[i] > median) h |= 1n << BigInt(i);
  return h;
}

function resize32(px: Uint8Array | Float64Array, off: number, w: number, h: number, stride = 1): Float64Array {
  const out = new Float64Array(1024);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const x0 = Math.floor((x * w) / 32), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / 32));
      const y0 = Math.floor((y * h) / 32), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / 32));
      let s = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += px[off + (yy * w + xx) * stride];
      out[y * 32 + x] = s / ((x1 - x0) * (y1 - y0));
    }
  return out;
}

const popcount = (x: bigint) => { let c = 0; while (x) { x &= x - 1n; c++; } return c; };

let libHashes: { clip: number; frame: number; hash: bigint }[] | null = null;
function libraryHashes(lib: Library) {
  if (libHashes) return libHashes;
  libHashes = [];
  for (let c = 0; c < lib.clips.length; c++)
    for (let f = 0; f < lib.clips[c].frames; f++)
      libHashes.push({ clip: c, frame: f, hash: phash(resize32(lib.pixels, (lib.start[c] + f) * lib.w * lib.h, lib.w, lib.h)) });
  return libHashes;
}

function hsv(r: number, g: number, b: number): [number, number, number] {
  // OpenCV 8-bit convention: H in [0,180), S and V in [0,255]
  const v = Math.max(r, g, b), mn = Math.min(r, g, b), d = v - mn;
  const s = v === 0 ? 0 : (255 * d) / v;
  let h = 0;
  if (d > 0) {
    if (v === r) h = (60 * (g - b)) / d;
    else if (v === g) h = 120 + (60 * (b - r)) / d;
    else h = 240 + (60 * (r - g)) / d;
    if (h < 0) h += 360;
  }
  return [h / 2, s, v];
}

export function detectShots(path: string, threshold = 27, minLen = 15): { cuts: number[]; frames: number; rgb: Uint8Array; w: number; h: number } {
  const info = probe(path);
  const w = 160, h = Math.max(2, Math.round((160 * info.height) / info.width / 2) * 2);
  const { n, data } = decodeRGB(path, `scale=${w}:${h}:flags=area`, w, h);
  const px = w * h;
  let prev: Float32Array | null = null;
  const cuts: number[] = [];
  let last = 0;
  for (let f = 0; f < n; f++) {
    const cur = new Float32Array(px * 3);
    for (let i = 0; i < px; i++) {
      const [H, S, V] = hsv(data[(f * px + i) * 3], data[(f * px + i) * 3 + 1], data[(f * px + i) * 3 + 2]);
      cur[i * 3] = H; cur[i * 3 + 1] = S; cur[i * 3 + 2] = V;
    }
    if (prev) {
      let dh = 0, ds = 0, dv = 0;
      for (let i = 0; i < px; i++) { dh += Math.abs(cur[i * 3] - prev[i * 3]); ds += Math.abs(cur[i * 3 + 1] - prev[i * 3 + 1]); dv += Math.abs(cur[i * 3 + 2] - prev[i * 3 + 2]); }
      const val = (dh + ds + dv) / (3 * px);
      if (val >= threshold && f - last >= minLen) { cuts.push(f); last = f; }
    }
    prev = cur;
  }
  return { cuts, frames: n, rgb: data, w, h };
}

export function baseline(path: string, lib: Library, maxHamming = 16): Timeline {
  const info = probe(path);
  const { cuts, frames, rgb, w, h } = detectShots(path);
  const hashes = libraryHashes(lib);
  const bounds = [0, ...cuts, frames];
  const segments: Segment[] = [];
  const full = { x: 0, y: 0, w: 1, h: 1 };
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i], b = bounds[i + 1], mid = Math.floor((a + b) / 2);
    const gray = new Float64Array(w * h);
    for (let p = 0; p < w * h; p++) { const o = (mid * w * h + p) * 3; gray[p] = 0.299 * rgb[o] + 0.587 * rgb[o + 1] + 0.114 * rgb[o + 2]; }
    const q = phash(resize32(gray, 0, w, h));
    let best = 65, bi = -1;
    for (let k = 0; k < hashes.length; k++) { const d = popcount(q ^ hashes[k].hash); if (d < best) { best = d; bi = k; } }
    if (bi < 0 || best > maxHamming) {
      segments.push({ renderIn: a, renderOut: b, clipId: null, srcIn: 0, speed: 1, crop: full, transitionIn: 0, confidence: 0, note: `nearest pHash distance ${best}` });
      continue;
    }
    const hit = hashes[bi];
    segments.push({ renderIn: a, renderOut: b, clipId: lib.clips[hit.clip].id, srcIn: hit.frame - (mid - a), speed: 1, crop: full, transitionIn: 0, confidence: 1 - best / 64, note: `pHash distance ${best}` });
  }
  return { name: path.split("/").pop()!.replace(/\.\w+$/, ""), fps: Math.round(info.fps), width: info.width, height: info.height, frames, segments };
}
