// Alignment states and their per-frame scores.
import type { Crop } from "./types.ts";
import type { Library } from "./library.ts";
import { IntegralCache } from "./library.ts";
import { fineDescriptor, ncc, type Fine } from "./image.ts";

export interface State {
  clip: number;
  s: number;
  b: number;
  crop: Crop;
  tLo: number;
  tHi: number; // inclusive
  origin: "hough" | "refined";
}

export const srcFrame = (st: State, t: number) => Math.round(st.s * t + st.b);

/** Scores render frames against library frames under a crop, with caching. */
export class Scorer {
  readonly lib: Library;
  readonly cache: IntegralCache;
  readonly render: Fine[];
  readonly flat: Uint8Array;
  readonly gx: number;
  readonly gy: number;
  private memo = new Map<string, Fine>();
  constructor(lib: Library, cache: IntegralCache, render: Fine[], gx: number, gy: number) {
    this.lib = lib;
    this.cache = cache;
    this.render = render;
    this.gx = gx;
    this.gy = gy;
    this.flat = new Uint8Array(render.length);
    render.forEach((r, i) => (this.flat[i] = r.std < 4 ? 1 : 0));
  }
  source(clip: number, f: number, crop: Crop): Fine {
    const k = `${clip}|${f}|${crop.x.toFixed(4)}|${crop.y.toFixed(4)}|${crop.w.toFixed(4)}|${crop.h.toFixed(4)}`;
    let d = this.memo.get(k);
    if (!d) {
      if (this.memo.size > 200000) this.memo.clear();
      d = fineDescriptor(this.cache.get(clip, f), this.lib.w, this.lib.h, crop, this.gx, this.gy);
      this.memo.set(k, d);
    }
    return d;
  }
  /** NCC of render frame t against clip frame f, or NaN if f is outside the clip. */
  score(t: number, clip: number, f: number, crop: Crop): number {
    if (f < 0 || f >= this.lib.clips[clip].frames) return NaN;
    if (this.flat[t]) return -1;
    const src = this.source(clip, f, crop);
    if (src.std < 4) return 0;
    return ncc(this.render[t], src);
  }
  /**
   * Motion agreement: correlation between the render's frame difference
   * (t -> t+1) and the source's difference (f -> f2) under the same crop.
   * Appearance alone cannot tell neighbouring frames of a slow shot apart;
   * the pattern of change between them can. 0 when either side is still.
   */
  motion(t: number, clip: number, f: number, f2: number, crop: Crop): number {
    if (t + 1 >= this.render.length || f === f2) return 0;
    const n = this.lib.clips[clip].frames;
    if (f < 0 || f2 < 0 || f >= n || f2 >= n) return 0;
    const a0 = this.render[t].v, a1 = this.render[t + 1].v;
    const b0 = this.source(clip, f, crop).v, b1 = this.source(clip, f2, crop).v;
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    const m = a0.length;
    for (let i = 0; i < m; i++) {
      const x = a1[i] - a0[i], y = b1[i] - b0[i];
      sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
    }
    const va = saa - (sa * sa) / m, vb = sbb - (sb * sb) / m;
    // ignore near-still pairs (compression noise only)
    if (va < m * 0.25 || vb < m * 0.25) return 0;
    return (sab - (sa * sb) / m) / Math.sqrt(va * vb);
  }
  /** Emission row for a state: NCC per render frame, NaN where invalid. */
  row(st: State): Float32Array {
    const T = this.render.length;
    const r = new Float32Array(T).fill(NaN);
    for (let t = Math.max(0, st.tLo); t <= Math.min(T - 1, st.tHi); t++) r[t] = this.score(t, st.clip, srcFrame(st, t), st.crop);
    return r;
  }
}
