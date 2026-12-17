// Scores a predicted timeline against ground truth. Correctness is judged on
// the underlying film frame, so linking a shot to a different library clip
// that holds the same frames (overlapping clips) still counts as correct;
// strict clip-id accuracy is reported separately.
import type { Segment, Timeline, LibraryClip } from "./types.ts";

export interface FrameRef { clipId: string | null; frame: number }

/** Primary source per render frame (inside a dissolve: the dominant side). */
export function primaryMap(tl: Timeline): FrameRef[] {
  const out: FrameRef[] = Array.from({ length: tl.frames }, () => ({ clipId: null, frame: -1 }));
  for (const s of tl.segments) {
    for (let t = Math.max(0, s.renderIn); t < Math.min(tl.frames, s.renderOut); t++) {
      if (s.transitionIn > 0 && t < s.renderIn + s.transitionIn && (t - s.renderIn + 1) / (s.transitionIn + 1) < 0.5) continue;
      out[t] = s.clipId ? { clipId: s.clipId, frame: Math.round(s.srcIn + (t - s.renderIn) * s.speed) } : { clipId: null, frame: -1 };
    }
  }
  return out;
}

export interface EditMetrics {
  frames: number;
  matchedFrames: number;
  matchedCorrect: number;
  unmatchedFrames: number;
  unmatchedCorrect: number;
  segments: number;
  segmentsIdentified: number;
  segmentsStrictClip: number;
  inPointErrors: number[];
  speedErrors: number[];
  boundaries: { truth: number; predicted: number; hits: number };
  slugs: number;
  slugsLeftUnlinked: number;
  predUnmatchedFrames: number;
  predUnmatchedTrue: number;
  byTag: Record<string, { frames: number; correct: number }>;
  misses: { renderIn: number; renderOut: number; tags: string[]; clipId: string | null; reason: string; predicted: string }[];
}

function boundaries(tl: Timeline): { t: number; tol: number }[] {
  const out: { t: number; tol: number }[] = [];
  const segs = tl.segments;
  for (let i = 1; i < segs.length; i++) {
    const d = segs[i].transitionIn;
    out.push(d > 0 ? { t: segs[i].renderIn + d / 2, tol: Math.max(1, d / 2 + 1) } : { t: segs[i].renderIn, tol: 1 });
  }
  return out;
}

export function evaluate(truth: Timeline, pred: Timeline, clips: LibraryClip[]): EditMetrics {
  const film = new Map(clips.map((c) => [c.id, c.filmStart]));
  const filmOf = (r: FrameRef) => (r.clipId ? film.get(r.clipId)! + r.frame : null);
  const T = truth.frames;
  const pm = primaryMap(pred);
  // acceptable film frames per render frame
  const ok: number[][] = Array.from({ length: T }, () => []);
  const tagsAt: Set<string>[] = Array.from({ length: T }, () => new Set());
  for (const s of truth.segments)
    for (let t = s.renderIn; t < s.renderOut; t++) {
      if (s.clipId) ok[t].push(film.get(s.clipId)! + s.srcIn + Math.round((t - s.renderIn) * s.speed));
      for (const g of s.tags ?? []) tagsAt[t].add(g);
    }
  const m: EditMetrics = {
    frames: T, matchedFrames: 0, matchedCorrect: 0, unmatchedFrames: 0, unmatchedCorrect: 0, segments: 0, segmentsIdentified: 0, segmentsStrictClip: 0,
    inPointErrors: [], speedErrors: [], boundaries: { truth: 0, predicted: 0, hits: 0 }, slugs: 0, slugsLeftUnlinked: 0,
    predUnmatchedFrames: 0, predUnmatchedTrue: 0, byTag: {}, misses: [],
  };
  const correct = new Uint8Array(T);
  for (let t = 0; t < T; t++) {
    const f = t < pm.length ? filmOf(pm[t]) : null;
    if (f === null) { m.predUnmatchedFrames++; if (ok[t].length === 0) m.predUnmatchedTrue++; }
    if (ok[t].length) {
      m.matchedFrames++;
      if (f !== null && ok[t].some((x) => Math.abs(x - f) <= 1)) { m.matchedCorrect++; correct[t] = 1; }
    } else {
      m.unmatchedFrames++;
      if (f === null) { m.unmatchedCorrect++; correct[t] = 1; }
    }
    for (const g of tagsAt[t]) {
      const b = (m.byTag[g] ??= { frames: 0, correct: 0 });
      b.frames++;
      b.correct += correct[t];
    }
  }
  // segments
  for (const s of truth.segments) {
    if (!s.clipId) {
      m.slugs++;
      let unl = 0;
      for (let t = s.renderIn; t < s.renderOut; t++) if (filmOf(pm[t]) === null) unl++;
      if (unl >= 0.9 * (s.renderOut - s.renderIn)) m.slugsLeftUnlinked++;
      else m.misses.push({ renderIn: s.renderIn, renderOut: s.renderOut, tags: s.tags ?? [], clipId: null, reason: "falsely linked", predicted: describe(pm, s) });
      continue;
    }
    m.segments++;
    const prev = truth.segments[truth.segments.indexOf(s) - 1];
    const next = truth.segments[truth.segments.indexOf(s) + 1];
    const c0 = s.renderIn + s.transitionIn, c1 = s.renderOut - (next?.transitionIn ?? 0);
    void prev;
    let good = 0;
    for (let t = c0; t < c1; t++) good += correct[t];
    const identified = good > (c1 - c0) / 2;
    if (identified) {
      m.segmentsIdentified++;
      const mid = pm[Math.floor((c0 + c1) / 2)];
      if (mid.clipId === s.clipId) m.segmentsStrictClip++;
      // predicted segment with the largest correct overlap -> in-point and speed
      let best: Segment | null = null, bestN = 0;
      for (const p of pred.segments) {
        if (!p.clipId) continue;
        let n = 0;
        for (let t = Math.max(c0, p.renderIn); t < Math.min(c1, p.renderOut); t++) if (correct[t] && pm[t].clipId === p.clipId) n++;
        if (n > bestN) { bestN = n; best = p; }
      }
      if (best) {
        const predIn = film.get(best.clipId!)! + Math.round(best.srcIn + (s.renderIn - best.renderIn) * best.speed);
        m.inPointErrors.push(Math.abs(predIn - (film.get(s.clipId)! + s.srcIn)));
        if (s.speed !== 1 || best.speed !== 1) m.speedErrors.push(Math.abs(best.speed - s.speed));
      }
    } else {
      m.misses.push({ renderIn: s.renderIn, renderOut: s.renderOut, tags: s.tags ?? [], clipId: s.clipId, reason: good === 0 ? "not found" : "partly wrong", predicted: describe(pm, s) });
    }
  }
  // boundaries
  const tb = boundaries(truth), pb = boundaries(pred).map((b) => b.t);
  m.boundaries.truth = tb.length;
  m.boundaries.predicted = pb.length;
  const used = new Set<number>();
  for (const b of tb) {
    let bi = -1, bd = Infinity;
    pb.forEach((p, i) => { const d = Math.abs(p - b.t); if (!used.has(i) && d <= b.tol && d < bd) { bd = d; bi = i; } });
    if (bi >= 0) { used.add(bi); m.boundaries.hits++; }
  }
  return m;
}

function describe(pm: FrameRef[], s: Segment): string {
  const counts = new Map<string, number>();
  for (let t = s.renderIn; t < s.renderOut; t++) {
    const k = pm[t].clipId ?? "unmatched";
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const mid = pm[Math.floor((s.renderIn + s.renderOut) / 2)];
  return top[0] === "unmatched" ? "unmatched" : `${top[0]} @${mid.clipId === top[0] ? mid.frame : "?"}`;
}
