// Hough voting over (clip, speed, offset): a shot played at speed s maps render
// frame t to source frame f = s*t + b. Voting runs in overlapping time windows
// so a 6-frame shot competes only with its neighbours, not with the whole
// render. Inside a window, peaks are extracted one at a time and the hits they
// explain are removed (sequential RANSAC style). Candidates from neighbouring
// windows that lie on the same line are merged.
import type { Hit } from "./retrieve.ts";

export interface Candidate {
  clip: number;
  s: number;
  b: number;
  hyp: number;
  tMin: number;
  tMax: number;
  weight: number;
  support: number;
}

export const SPEEDS: number[] = (() => {
  const out: number[] = [];
  for (let s = 0.45; s <= 2.101; s += 0.05) out.push(+s.toFixed(3));
  if (!out.includes(1)) out.push(1);
  return out.sort((a, b) => a - b);
})();

const BIN = 3; // offset bin width, frames
const TOL = 4; // a hit supports a line if it is within this many source frames

interface Line { clip: number; s: number; b: number; hits: Hit[] }

function fitLine(hits: Hit[], floor: number, s0: number): { s: number; b: number } {
  let sw = 0, st = 0, sf = 0, stt = 0, stf = 0;
  for (const h of hits) {
    const w = h.score - floor;
    sw += w; st += w * h.t; sf += w * h.frame; stt += w * h.t * h.t; stf += w * h.t * h.frame;
  }
  const ts = hits.map((h) => h.t);
  let s = s0;
  if (Math.max(...ts) - Math.min(...ts) >= 12) {
    const det = sw * stt - st * st;
    const s2 = det > 1e-6 ? (sw * stf - st * sf) / det : s0;
    if (s2 > 0.42 && s2 < 2.2) s = s2;
  }
  return { s, b: (sf - s * st) / sw };
}

function peaksInWindow(hits: Hit[], floor: number, tc: number, maxPeaks: number): Line[] {
  let pool = hits.filter((h) => h.score > floor);
  const out: Line[] = [];
  const nS = SPEEDS.length;
  // probe times already explained by an extracted line count for less, so a
  // short shot next to a long (or static) one still surfaces as a peak
  const explained = new Set<number>();
  while (out.length < maxPeaks && pool.length >= 2) {
    const acc = new Map<number, number>();
    const byT = new Map<number, Map<number, number>>();
    for (const h of pool) {
      const w = (h.score - floor) * (explained.has(h.t) ? 0.2 : 1);
      let local = byT.get(h.t);
      if (!local) byT.set(h.t, (local = new Map()));
      for (let si = 0; si < nS; si++) {
        const bi = Math.round((h.frame - SPEEDS[si] * (h.t - tc)) / BIN);
        const k = (h.clip * nS + si) * 100000 + bi + 50000;
        const prev = local.get(k);
        if (prev === undefined || prev < w) local.set(k, w);
      }
    }
    // one vote per probe time per bin
    for (const local of byT.values()) for (const [k, w] of local) acc.set(k, (acc.get(k) ?? 0) + w);
    let bestK = -1, bestW = 0;
    // ties (common for short shots, where every speed fits) go to normal speed
    for (const [k, w] of acc) {
      const sp = SPEEDS[Math.floor(k / 100000) % nS];
      const v = w - 1e-3 * Math.abs(sp - 1);
      if (v > bestW) { bestW = v; bestK = k; }
    }
    if (bestK < 0 || bestW < 0.15) break;
    const clip = Math.floor(bestK / 100000 / nS);
    const s0 = SPEEDS[Math.floor(bestK / 100000) % nS];
    const b0 = ((bestK % 100000) - 50000) * BIN - s0 * tc;
    let sup = pool.filter((h) => h.clip === clip && Math.abs(h.frame - (s0 * h.t + b0)) <= TOL + 1);
    if (new Set(sup.map((h) => h.t)).size < 2) {
      // a single probe: remove it and continue
      pool = pool.filter((h) => !sup.includes(h));
      if (!sup.length) break;
      continue;
    }
    let { s, b } = fitLine(sup, floor, s0);
    sup = pool.filter((h) => h.clip === clip && Math.abs(h.frame - (s * h.t + b)) <= TOL);
    if (new Set(sup.map((h) => h.t)).size >= 2) ({ s, b } = fitLine(sup, floor, s));
    out.push({ clip, s, b, hits: sup });
    for (const h of sup) explained.add(h.t);
    const used = new Set(sup);
    // remove what this line explains (same clip, near the line), keep the rest
    pool = pool.filter((h) => !used.has(h) && !(h.clip === clip && Math.abs(h.frame - (s * h.t + b)) <= TOL + 2));
  }
  return out;
}

export function houghCandidates(hitsByT: Hit[][], floor: number, maxCandidates: number, window = 48, maxPeaks = 12): Candidate[] {
  const all = hitsByT.flat();
  if (!all.length) return [];
  const T = Math.max(...all.map((h) => h.t)) + 1;
  const lines: Line[] = [];
  for (let w0 = 0; w0 < T; w0 += window / 2) {
    const hs = all.filter((h) => h.t >= w0 && h.t < w0 + window);
    lines.push(...peaksInWindow(hs, floor, w0 + window / 2, maxPeaks));
  }
  // merge lines that agree (same clip, within TOL across both spans)
  lines.sort((a, b) => b.hits.length - a.hits.length);
  const merged: Line[] = [];
  for (const l of lines) {
    const lo = Math.min(...l.hits.map((h) => h.t)), hi = Math.max(...l.hits.map((h) => h.t));
    const m = merged.find((o) => {
      if (o.clip !== l.clip) return false;
      const olo = Math.min(...o.hits.map((h) => h.t)), ohi = Math.max(...o.hits.map((h) => h.t));
      if (lo > ohi + window || hi < olo - window) return false; // not adjacent in time
      return [lo, hi, olo, ohi].every((t) => Math.abs(o.s * t + o.b - (l.s * t + l.b)) <= TOL);
    });
    if (m) {
      const ids = new Set(m.hits);
      for (const h of l.hits) if (!ids.has(h)) m.hits.push(h);
      const f = fitLine(m.hits, floor, m.s);
      m.s = f.s; m.b = f.b;
    } else merged.push({ ...l, hits: [...l.hits] });
  }
  const out: Candidate[] = merged.map((l) => {
    const hypW = new Map<number, number>();
    let weight = 0;
    for (const h of l.hits) { hypW.set(h.hyp, (hypW.get(h.hyp) ?? 0) + h.score - floor); weight += h.score - floor; }
    const ts = l.hits.map((h) => h.t);
    return { clip: l.clip, s: l.s, b: l.b, hyp: [...hypW.entries()].sort((x, y) => y[1] - x[1])[0][0], tMin: Math.min(...ts), tMax: Math.max(...ts), weight, support: new Set(ts).size };
  });
  return out.sort((a, b) => b.weight - a.weight).slice(0, maxCandidates);
}
