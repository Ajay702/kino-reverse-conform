// Candidate retrieval: a flat index of coarse descriptors for every
// (library frame, crop hypothesis) pair, searched exhaustively by dot product
// (all vectors are zero-mean / unit-norm, so dot = normalised correlation).
import type { Crop } from "./types.ts";
import type { Library } from "./library.ts";
import { IntegralCache } from "./library.ts";
import { cells, normalize, dot } from "./image.ts";

/** Fraction of the window height used by retrieval descriptors (skips the caption band). */
export const RETRIEVAL_ROWS = 0.78;

export interface Index {
  hyps: Crop[];
  gx: number;
  gy: number;
  D: number;
  n: number;
  vecs: Float32Array;
  clip: Int32Array;
  frame: Int32Array;
  hyp: Int16Array;
}

export function buildIndex(lib: Library, cache: IntegralCache, hyps: Crop[], gx: number, gy: number, stride: number): Index {
  const D = gx * gy;
  const entries: [number, number, number][] = [];
  for (let c = 0; c < lib.clips.length; c++)
    for (let f = Math.floor(stride / 2); f < lib.clips[c].frames; f += stride)
      for (let h = 0; h < hyps.length; h++) entries.push([c, f, h]);
  const vecs = new Float32Array(entries.length * D);
  const clip = new Int32Array(entries.length), frame = new Int32Array(entries.length), hyp = new Int16Array(entries.length);
  let n = 0;
  for (const [c, f, h] of entries) {
    const ii = cache.get(c, f);
    cells(ii, lib.w, lib.h, hyps[h], gx, gy, RETRIEVAL_ROWS, vecs, n * D);
    const std = normalize(vecs, n * D, D);
    if (std < 3) continue; // flat window: never a useful match
    clip[n] = c; frame[n] = f; hyp[n] = h;
    n++;
  }
  return { hyps, gx, gy, D, n, vecs: vecs.subarray(0, n * D), clip, frame, hyp };
}

export interface Hit {
  t: number;
  clip: number;
  frame: number;
  hyp: number;
  score: number;
}

/**
 * Top hits for one query descriptor. Hits are de-duplicated per clip and
 * 12-frame bucket so one long static shot cannot crowd out every alternative.
 */
export function search(index: Index, q: Float32Array, t: number, k: number, minScore: number): Hit[] {
  const { D, n, vecs } = index;
  const pool = 6 * k;
  const best = new Float32Array(pool).fill(-2);
  const bestI = new Int32Array(pool).fill(-1);
  let worst = -2, worstPos = 0;
  for (let i = 0; i < n; i++) {
    const s = dot(q, 0, vecs, i * D, D);
    if (s <= worst || s < minScore) continue;
    best[worstPos] = s; bestI[worstPos] = i;
    worst = 2;
    for (let j = 0; j < pool; j++) if (best[j] < worst) { worst = best[j]; worstPos = j; }
  }
  const order = Array.from({ length: pool }, (_, j) => j).filter((j) => bestI[j] >= 0).sort((a, b) => best[b] - best[a]);
  const seen = new Set<number>();
  const hits: Hit[] = [];
  for (const j of order) {
    const i = bestI[j];
    const key = index.clip[i] * 10000 + Math.floor(index.frame[i] / 12);
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ t, clip: index.clip[i], frame: index.frame[i], hyp: index.hyp[i], score: best[j] });
    if (hits.length >= k) break;
  }
  return hits;
}
