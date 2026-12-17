// Per-segment refinement: continuous crop window by coordinate ascent, then
// speed and offset by an exhaustive search around the Hough line. Together
// these snap each segment to the exact source frame.
import type { Crop } from "./types.ts";
import type { Scorer, State } from "./align.ts";

function clampCrop(c: Crop): Crop {
  const w = Math.min(1, Math.max(0.08, c.w)), h = Math.min(1, Math.max(0.08, c.h));
  return { x: Math.min(1 - w, Math.max(0, c.x)), y: Math.min(1 - h, Math.max(0, c.y)), w, h };
}

function sampleTimes(t0: number, t1: number, n: number): number[] {
  const L = t1 - t0;
  if (L <= n) return Array.from({ length: L }, (_, i) => t0 + i);
  return Array.from({ length: n }, (_, i) => t0 + Math.floor(((i + 0.5) * L) / n));
}

export function refineCrop(sc: Scorer, st: State, t0: number, t1: number, startStep = 0.04, samples = 10): Crop {
  const ts = sampleTimes(t0, t1, samples);
  const obj = (c: Crop) => {
    let s = 0, n = 0;
    for (const t of ts) {
      const v = sc.score(t, st.clip, Math.round(st.s * t + st.b), c);
      if (!Number.isNaN(v)) { s += v; n++; }
    }
    return n ? s / n : -1;
  };
  let best = clampCrop(st.crop);
  let bestV = obj(best);
  if (bestV > 0.995) return best;
  const aspect = best.w / best.h;
  for (let step = startStep; step > 0.003; step /= 2) {
    let improved = true;
    while (improved) {
      improved = false;
      const moves: Crop[] = [];
      for (const d of [-step, step]) {
        moves.push({ ...best, x: best.x + d });
        moves.push({ ...best, y: best.y + d });
        // zoom about the window centre, keeping the aspect
        const nw = best.w * (1 + d), nh = nw / aspect;
        moves.push({ x: best.x - (nw - best.w) / 2, y: best.y - (nh - best.h) / 2, w: nw, h: nh });
        // small aspect correction (renders scaled to a slightly different shape)
        moves.push({ ...best, w: best.w * (1 + d / 4), x: best.x - (best.w * d) / 8 });
      }
      for (const m of moves) {
        const c = clampCrop(m);
        const v = obj(c);
        if (v > bestV + 1e-4) { bestV = v; best = c; improved = true; }
      }
    }
  }
  return best;
}

const MOTION_WEIGHT = 0.5;

/** Search speed and offset that maximise the summed score over [t0, t1). */
export function refineLine(sc: Scorer, st: State, t0: number, t1: number): { s: number; b: number; score: number } {
  const L = t1 - t0;
  const tm = (t0 + t1 - 1) / 2;
  const f0 = st.s * tm + st.b; // keep the line pivot at the segment centre
  const speeds: number[] = [];
  const sRange = L >= 12 ? 0.06 : 0.02;
  const sStep = L >= 48 ? 0.002 : 0.005;
  for (let s = st.s - sRange; s <= st.s + sRange + 1e-9; s += sStep) speeds.push(s);
  speeds.push(1, 0.5, 2);
  const cand = [...new Set(speeds.map((s) => +s.toFixed(4)))].filter((s) => s > 0.4 && s < 2.3 && (Math.abs(s - st.s) <= sRange + 1e-9 || s === 1));
  let best = { s: st.s, b: st.b, score: -Infinity };
  const ties: { s: number; b: number }[] = [];
  const memo = new Map<number, number>();
  const at = (t: number, f: number) => {
    const k = t * 100000 + f;
    let v = memo.get(k);
    if (v === undefined) {
      v = sc.score(t, st.clip, f, st.crop);
      memo.set(k, v);
    }
    return v;
  };
  const mmemo = new Map<number, number>();
  const mot = (t: number, f: number, f2: number) => {
    const k = (t * 100000 + f) * 8 + (f2 - f + 4);
    let v = mmemo.get(k);
    if (v === undefined) {
      v = Math.abs(f2 - f) <= 3 ? sc.motion(t, st.clip, f, f2, st.crop) : 0;
      mmemo.set(k, v);
    }
    return v;
  };
  // the Hough speed of a short or ambiguous run can be far off: also try normal speed over a wider offset range
  const combos: [number, number][] = [];
  for (const s of cand) for (let db = -4; db <= 4; db += s === 1 ? 0.5 : 0.25) combos.push([s, f0 + db - s * tm]);
  if (Math.abs(st.s - 1) > 0.04) for (let db = -24; db <= 24; db += 1) combos.push([1, f0 + db - tm]);
  const evalCombo = (s: number, b: number) => {
    let sum = 0;
    for (let t = t0; t < t1; t++) {
      const f = Math.round(s * t + b);
      const v = at(t, f);
      sum += Number.isNaN(v) ? -1 : v;
      if (t + 1 < t1) sum += MOTION_WEIGHT * mot(t, f, Math.round(s * (t + 1) + b));
    }
    return sum;
  };
  const consider = (s: number, b: number) => {
    const sum = evalCombo(s, b);
    if (sum > best.score + 1e-6) { best = { s, b, score: sum }; ties.length = 0; ties.push({ s, b }); }
    else if (Math.abs(sum - best.score) <= 1e-6) ties.push({ s, b });
  };
  for (const [s, b] of combos) consider(s, b);
  // second stage: the rounding phase of a retime needs sub-frame offset steps
  const c0 = best;
  if (Math.abs(c0.s - 1) > 1e-9) {
    for (let ds = -0.012; ds <= 0.0121; ds += 0.002)
      for (let db = -0.5; db <= 0.501; db += 0.05) consider(+(c0.s + ds).toFixed(4), c0.b + db - ds * tm);
  }
  // identical frame sequences: prefer normal speed, then the middle of the tied offsets
  const one = ties.filter((x) => Math.abs(x.s - 1) < 1e-9);
  const pool = one.length ? one : ties.filter((x) => Math.abs(x.s - ties[0].s) < 1e-9);
  pool.sort((a, b) => a.b - b.b);
  const mid = pool[Math.floor(pool.length / 2)];
  return { s: mid.s, b: mid.b, score: best.score };
}
