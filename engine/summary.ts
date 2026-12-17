// Aggregates per-edit metrics with honest uncertainty: a cluster bootstrap over
// edits for frame-level rates (frames inside one edit are not independent) and
// Wilson intervals for per-segment counts.
import { Rng } from "./rng.ts";
import type { EditMetrics } from "./evaluate.ts";

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** Ratio-of-sums bootstrap over clusters (edits). */
export function bootstrapRatio(num: number[], den: number[], iters = 2000, seed = 7): [number, number] {
  const rng = new Rng(seed);
  const n = num.length;
  const vals: number[] = [];
  for (let i = 0; i < iters; i++) {
    let a = 0, b = 0;
    for (let j = 0; j < n; j++) { const k = Math.floor(rng.next() * n); a += num[k]; b += den[k]; }
    vals.push(b ? a / b : 0);
  }
  vals.sort((x, y) => x - y);
  return [vals[Math.floor(0.025 * iters)], vals[Math.floor(0.975 * iters) - 1]];
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

interface EditResult {
  id: string; family: string; output: string; bitrate: string; frames: number;
  engine: { seconds: number; metrics: EditMetrics };
  b0: { seconds: number; metrics: EditMetrics } | null;
}

function methodSummary(rs: EditResult[], pick: (r: EditResult) => { seconds: number; metrics: EditMetrics } | null) {
  const ms = rs.map(pick).filter((x): x is { seconds: number; metrics: EditMetrics } => !!x);
  const M = ms.map((x) => x.metrics);
  const sum = (f: (m: EditMetrics) => number) => M.reduce((s, m) => s + f(m), 0);
  const matchedCorrect = sum((m) => m.matchedCorrect), matchedFrames = sum((m) => m.matchedFrames);
  const allCorrect = sum((m) => m.matchedCorrect + m.unmatchedCorrect), frames = sum((m) => m.frames);
  const segs = sum((m) => m.segments), ident = sum((m) => m.segmentsIdentified), strict = sum((m) => m.segmentsStrictClip);
  const inErr = M.flatMap((m) => m.inPointErrors);
  const spErr = M.flatMap((m) => m.speedErrors);
  const bt = sum((m) => m.boundaries.truth), bp = sum((m) => m.boundaries.predicted), bh = sum((m) => m.boundaries.hits);
  const prec = bp ? bh / bp : 0, rec = bt ? bh / bt : 0;
  const slugs = sum((m) => m.slugs), slugsOk = sum((m) => m.slugsLeftUnlinked);
  const unmatchedFrames = sum((m) => m.unmatchedFrames), unmatchedCorrect = sum((m) => m.unmatchedCorrect);
  const pu = sum((m) => m.predUnmatchedFrames), put = sum((m) => m.predUnmatchedTrue);
  const seconds = ms.reduce((s, x) => s + x.seconds, 0);
  const tags: Record<string, { frames: number; correct: number; rate: number; ci: [number, number] }> = {};
  for (const tag of new Set(M.flatMap((m) => Object.keys(m.byTag)))) {
    const num = M.map((m) => m.byTag[tag]?.correct ?? 0), den = M.map((m) => m.byTag[tag]?.frames ?? 0);
    const f = den.reduce((a, b) => a + b, 0), c = num.reduce((a, b) => a + b, 0);
    const keep = den.map((d, i) => (d > 0 ? i : -1)).filter((i) => i >= 0);
    tags[tag] = { frames: f, correct: c, rate: f ? c / f : 0, ci: bootstrapRatio(keep.map((i) => num[i]), keep.map((i) => den[i])) };
  }
  return {
    edits: M.length,
    frameAccuracyMatched: { rate: matchedCorrect / matchedFrames, ci: bootstrapRatio(M.map((m) => m.matchedCorrect), M.map((m) => m.matchedFrames)), frames: matchedFrames },
    frameAccuracyAll: { rate: allCorrect / frames, ci: bootstrapRatio(M.map((m) => m.matchedCorrect + m.unmatchedCorrect), M.map((m) => m.frames)), frames },
    segmentsIdentified: { k: ident, n: segs, rate: ident / segs, ci: wilson(ident, segs) },
    strictClip: { k: strict, n: segs, rate: strict / segs, ci: wilson(strict, segs) },
    inPointError: { median: quantile(inErr, 0.5), p95: quantile(inErr, 0.95), exact: inErr.filter((e) => e === 0).length, within1: inErr.filter((e) => e <= 1).length, n: inErr.length },
    speedError: { median: quantile(spErr, 0.5), p95: quantile(spErr, 0.95), n: spErr.length },
    boundaries: { precision: prec, recall: rec, f1: prec + rec ? (2 * prec * rec) / (prec + rec) : 0, truth: bt, predicted: bp, hits: bh },
    slugsLeftUnlinked: { k: slugsOk, n: slugs, rate: slugs ? slugsOk / slugs : null, ci: wilson(slugsOk, slugs) },
    unmatchedFrames: { truth: unmatchedFrames, correct: unmatchedCorrect, falselyLinked: unmatchedFrames - unmatchedCorrect },
    unmatchedFlagPrecision: { k: put, n: pu, rate: pu ? put / pu : null },
    secondsPerRenderMinute: seconds / (frames / 24 / 60),
    byTag: tags,
  };
}

export function summarize(rs: EditResult[]) {
  const engine = methodSummary(rs, (r) => r.engine);
  const b0 = methodSummary(rs, (r) => r.b0);
  const families = [...new Set(rs.map((r) => r.family))];
  const byFamily = families.map((f) => {
    const sub = rs.filter((r) => r.family === f);
    const e = methodSummary(sub, (r) => r.engine), b = methodSummary(sub, (r) => r.b0);
    return { family: f, edits: sub.length, engine: e.frameAccuracyMatched, b0: b.frameAccuracyMatched, engineSegments: e.segmentsIdentified, b0Segments: b.segmentsIdentified, engineInPoint: e.inPointError };
  });
  const misses = rs.flatMap((r) => r.engine.metrics.misses.map((m) => ({ edit: r.id, family: r.family, ...m })));
  const perEdit = rs.map((r) => ({
    id: r.id, family: r.family, output: r.output, bitrate: r.bitrate, frames: r.frames,
    engine: (r.engine.metrics.matchedCorrect + r.engine.metrics.unmatchedCorrect) / r.engine.metrics.frames,
    b0: r.b0 ? (r.b0.metrics.matchedCorrect + r.b0.metrics.unmatchedCorrect) / r.b0.metrics.frames : null,
    segments: r.engine.metrics.segments + r.engine.metrics.slugs, seconds: r.engine.seconds,
  }));
  return {
    headline: {
      edits: rs.length,
      frames: engine.frameAccuracyAll.frames,
      engineFrameAccuracy: engine.frameAccuracyMatched,
      b0FrameAccuracy: b0.frameAccuracyMatched,
      engineSegments: engine.segmentsIdentified,
      b0Segments: b0.segmentsIdentified,
      engineInPoint: engine.inPointError,
      b0InPoint: b0.inPointError,
      engineBoundaryF1: engine.boundaries.f1,
      b0BoundaryF1: b0.boundaries.f1,
      engineSlugs: engine.slugsLeftUnlinked,
      b0Slugs: b0.slugsLeftUnlinked,
      engineSecPerMin: engine.secondsPerRenderMinute,
    },
    engine, b0, byFamily, perEdit, misses,
  };
}
