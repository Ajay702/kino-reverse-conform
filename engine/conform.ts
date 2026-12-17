// conform(render, library) -> timeline
//
//  1. fingerprint: small grayscale frames -> grid descriptors (crop-aware on the
//     library side: one descriptor per crop hypothesis)
//  2. retrieve:    top library hits for every 2nd render frame
//  3. vote:        Hough over (clip, speed, offset) -> alignment candidates
//  4. segment:     Viterbi over candidates + "unmatched" with a cut penalty
//  5. refine:      exact crop, speed and offset per segment, then segment again
//  6. dissolves, confidence, and flagging of segments that do not belong to
//     the library
import { decodeGray, probe } from "./ffmpeg.ts";
import { integral, cells, normalize, fineDescriptor, gridFor, type Fine } from "./image.ts";
import { IntegralCache, THUMB_H, type Library } from "./library.ts";
import { cropHypotheses } from "./hypotheses.ts";
import { buildIndex, search, RETRIEVAL_ROWS, type Index, type Hit } from "./retrieve.ts";
import { houghCandidates } from "./hough.ts";
import { viterbi, runs, type Run } from "./viterbi.ts";
import { Scorer, srcFrame, type State } from "./align.ts";
import { refineCrop, refineLine } from "./refine.ts";
import { detectDissolve } from "./dissolve.ts";
import type { Segment, Timeline } from "./types.ts";

export interface ConformOptions {
  /** Coarse pass: NCC above which a frame counts as evidence for a match. */
  tauCoarse: number;
  /** Fine pass: same, on the exact (refined) crop. */
  tau: number;
  /** Viterbi cost of a cut, in units of NCC-above-tau. */
  penalty: number;
  probeStride: number;
  libraryStride: number;
  topK: number;
  maxCandidates: number;
  /** Segments below this confidence are reported as unmatched. */
  minConfidence: number;
}

export const DEFAULTS: ConformOptions = {
  tauCoarse: 0.72,
  tau: 0.8,
  penalty: 1.0,
  probeStride: 2,
  libraryStride: 4,
  topK: 16,
  maxCandidates: 2000,
  minConfidence: 0.25,
};

export interface ConformResult {
  timeline: Timeline;
  /** Per render frame: chosen clip index (-1 unmatched) and source frame. */
  frameMap: { clip: Int32Array; frame: Int32Array };
  stats: { candidates: number; states: number; probes: number; ms: Record<string, number> };
  debug?: { hough: State[]; coarseLabels: Int32Array; coarseRows: Float32Array[]; hitsByT: Hit[][] };
}

const indexCache = new Map<string, Index>();

export function conform(renderPath: string, lib: Library, opt: Partial<ConformOptions> = {}): ConformResult {
  const o = { ...DEFAULTS, ...opt };
  const ms: Record<string, number> = {};
  let clock = performance.now();
  const lap = (k: string) => { const n = performance.now(); ms[k] = Math.round(n - clock); clock = n; };

  // 1. decode the render small, keeping its aspect
  const info = probe(renderPath);
  const aspect = info.width / info.height;
  const rh = THUMB_H, rw = Math.max(8, Math.round((rh * aspect) / 2) * 2);
  const g = decodeGray(renderPath, rw, rh);
  const T = g.n;
  const [fgx, fgy] = gridFor(aspect, 240);
  const [egx, egy] = gridFor(aspect, 60);
  const [dgx, dgy] = gridFor(aspect, 720);
  const [cgx, cgy] = gridFor(aspect / RETRIEVAL_ROWS, 60);
  const render: Fine[] = [];
  const renderCoarse: Fine[] = [];
  const renderDetail: Fine[] = [];
  const probes: Float32Array[] = [];
  const probeT: number[] = [];
  const full = { x: 0, y: 0, w: 1, h: 1 };
  for (let t = 0; t < T; t++) {
    const ii = integral(g.data, t * rw * rh, rw, rh);
    render.push(fineDescriptor(ii, rw, rh, full, fgx, fgy));
    renderCoarse.push(fineDescriptor(ii, rw, rh, full, egx, egy));
    renderDetail.push(fineDescriptor(ii, rw, rh, full, dgx, dgy));
    if (t % o.probeStride === 0) {
      const q = new Float32Array(cgx * cgy);
      cells(ii, rw, rh, full, cgx, cgy, RETRIEVAL_ROWS, q, 0);
      if (normalize(q, 0, q.length) >= 4) { probes.push(q); probeT.push(t); }
    }
  }
  lap("decode");

  // 2. retrieval
  const cache = new IntegralCache(lib);
  const hyps = cropHypotheses(aspect, lib.aspect);
  const key = `${hyps.length}|${cgx}x${cgy}|${o.libraryStride}|${aspect.toFixed(2)}`;
  let index = indexCache.get(key);
  if (!index) {
    index = buildIndex(lib, cache, hyps, cgx, cgy, o.libraryStride);
    indexCache.set(key, index);
  }
  lap("index");
  const hitsByT: Hit[][] = probes.map((q, i) => search(index!, q, probeT[i], o.topK, 0.5));
  lap("retrieve");

  // 3. Hough candidates -> states
  const cands = houghCandidates(hitsByT, 0.5, o.maxCandidates);
  const margin = 40;
  let states: State[] = cands.map((c) => ({ clip: c.clip, s: c.s, b: c.b, crop: hyps[c.hyp], tLo: c.tMin - margin, tHi: c.tMax + margin, origin: "hough" as const }));
  // coarse scorer tolerates the crop-hypothesis grid being a little off
  const coarse = new Scorer(lib, cache, renderCoarse, egx, egy);
  const detail = new Scorer(lib, cache, renderDetail, dgx, dgy);
  const sc = new Scorer(lib, cache, render, fgx, fgy);
  const unmatched = new Float32Array(T); // score 0; matched frames score ncc - tau
  const segmentPass = (rs: Float32Array[], tau: number) => {
    const em = rs.map((r) => r.map((v) => (Number.isNaN(v) ? NaN : v - tau)));
    return viterbi(em, unmatched, o.penalty);
  };
  // candidates whose crop hypothesis is visibly off get a quick crop fit on the coarse grid
  for (const st of states) {
    const t0 = Math.max(0, st.tLo + margin), t1 = Math.min(T, st.tHi - margin + 1);
    if (t1 - t0 < 1) continue;
    let sm = 0, k = 0;
    for (let t = t0; t < t1; t += Math.max(1, Math.floor((t1 - t0) / 6))) { const v = coarse.score(t, st.clip, srcFrame(st, t), st.crop); if (!Number.isNaN(v)) { sm += v; k++; } }
    if (k && sm / k < 0.93 && sm / k > 0.3) st.crop = refineCrop(coarse, st, t0, t1, 0.06, 6);
  }
  const hough = states;
  const coarseRows = hough.map((s) => coarse.row(s));
  let labels = segmentPass(coarseRows, o.tauCoarse);
  const coarseLabels = labels.slice();
  lap("vote");

  // 4-5. refine the coarse pass: for every matched run, the winner and the best
  // alternatives on the same frames get an exact crop and line; then segment
  // again on fine + detail scores, which separate neighbouring moments of a scene
  const refined: State[] = [];
  const seen = new Set<string>();
  for (const r of runs(labels)) {
    if (r.label < 0 || r.end - r.start < 2) continue;
    const L = r.end - r.start;
    const ranked: { m: number; v: number }[] = [];
    for (let m = 0; m < hough.length; m++) {
      let sm = 0, k = 0;
      for (let t = r.start; t < r.end; t++) { const v = coarseRows[m][t]; if (!Number.isNaN(v)) { sm += v; k++; } }
      if (k >= L * 0.6) ranked.push({ m, v: sm / k });
    }
    ranked.sort((a, b) => b.v - a.v);
    const pick = [r.label, ...ranked.filter((x) => x.m !== r.label && x.v > o.tauCoarse).slice(0, L < 48 ? 3 : 1).map((x) => x.m)];
    for (const m of pick) {
      const st = hough[m];
      let cur: State = { ...st, crop: refineCrop(sc, st, r.start, r.end) };
      const line = refineLine(sc, cur, r.start, r.end);
      cur = { ...cur, s: line.s, b: line.b };
      cur = { ...cur, crop: refineCrop(sc, cur, r.start, r.end) };
      const line2 = refineLine(sc, cur, r.start, r.end);
      const fin: State = { ...cur, s: line2.s, b: line2.b, tLo: r.start - margin, tHi: r.end - 1 + margin, origin: "refined" };
      const key = `${r.start}|${fin.clip}|${Math.round(fin.s * r.start + fin.b)}|${fin.s.toFixed(3)}`;
      if (process.env.CONFORM_TRACE) console.error(`run ${r.start}-${r.end} cand ${lib.clips[st.clip].id} s${st.s.toFixed(3)} f${(st.s * r.start + st.b).toFixed(1)} -> s${fin.s.toFixed(3)} f${(fin.s * r.start + fin.b).toFixed(1)} crop ${JSON.stringify(fin.crop)} line ${line.score.toFixed(1)}/${line2.score.toFixed(1)}`);
      if (seen.has(key)) continue;
      seen.add(key);
      refined.push(fin);
    }
  }
  states = refined;
  const rows = refined.map((st) => {
    const a = sc.row(st), d = detail.row(st);
    for (let t = 0; t < T; t++) if (!Number.isNaN(a[t])) a[t] = 0.5 * (a[t] + (Number.isNaN(d[t]) ? a[t] : d[t]));
    return a;
  });
  labels = segmentPass(rows, o.tau);
  if (process.env.CONFORM_TRACE) for (const r of runs(labels)) console.error(`pass2 ${r.start}-${r.end} ${r.label < 0 ? "U" : lib.clips[states[r.label].clip].id} ` + (r.label >= 0 ? "" : states.map((st, m) => [m, rows[m][Math.floor((r.start + r.end) / 2)]]).filter((x) => !Number.isNaN(x[1])).map((x) => `${lib.clips[states[x[0]].clip].id}:${x[1].toFixed(2)}`).join(" ")));
  lap("segment");

  // clean up: very short runs go to the better neighbour
  let rs = runs(labels);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i];
      if (r.end - r.start >= 3) continue;
      const cands2 = [rs[i - 1]?.label, rs[i + 1]?.label].filter((x) => x !== undefined) as number[];
      let best = -1, bestV = 0;
      for (const m of cands2) {
        if (m < 0) continue;
        let v = 0, ok = true;
        for (let t = r.start; t < r.end; t++) { const e = rows[m][t]; if (Number.isNaN(e)) { ok = false; break; } v += e - o.tau; }
        if (ok && v > bestV) { bestV = v; best = m; }
      }
      for (let t = r.start; t < r.end; t++) labels[t] = best;
    }
    rs = runs(labels);
  }

  // 6. dissolves between neighbouring matched runs (possibly with a short unmatched gap)
  const dissolveAt = new Map<number, number>(); // run index of B -> dissolve length
  for (let i = 1; i < rs.length; i++) {
    const A = rs[i - 1], gap = rs[i].label < 0 ? rs[i] : null, B = gap ? rs[i + 1] : rs[i];
    if (!B || A.label < 0 || B.label < 0 || A.label === B.label) continue;
    if (gap && gap.end - gap.start > 24) continue;
    const lo = (gap ? gap.start : B.start) - 14, hi = (gap ? gap.end : B.start) + 13;
    const fit = detectDissolve(sc, states[A.label], states[B.label], Math.max(lo, A.start), Math.min(hi, B.end - 1));
    if (!fit || fit.length < 3 || fit.start < A.start + 1 || fit.start + fit.length > B.end - 1) continue;
    // primary label inside the dissolve: whichever side dominates
    for (let t = fit.start; t < fit.start + fit.length; t++) labels[t] = (t - fit.start + 1) / (fit.length + 1) < 0.5 ? A.label : B.label;
    dissolveAt.set(fit.start, fit.length);
  }
  rs = runs(labels);
  lap("dissolve");

  // 7. segments, confidence, flagging
  const segments: Segment[] = [];
  const clipOf = (m: number) => lib.clips[states[m].clip].id;
  for (let i = 0; i < rs.length; i++) {
    const r = rs[i];
    if (r.label < 0) {
      segments.push({ renderIn: r.start, renderOut: r.end, clipId: null, srcIn: 0, speed: 1, crop: full, transitionIn: 0, confidence: 0, note: describeUnmatched(sc, r) });
      continue;
    }
    const st = states[r.label];
    const conf = confidence(sc, detail, rows, states, r, o.tau, hough, coarseRows);
    const seg: Segment = {
      renderIn: r.start, renderOut: r.end, clipId: clipOf(r.label), srcIn: st.s * r.start + st.b, speed: +st.s.toFixed(4), crop: st.crop,
      transitionIn: 0, confidence: +conf.value.toFixed(3), detail: +conf.detail.toFixed(3), quality: +conf.mean.toFixed(3), note: conf.alsoIn.length ? `same footage also in ${conf.alsoIn.map((m) => lib.clips[hough[m].clip].id).join(", ")}` : undefined,
    };
    if (conf.value < o.minConfidence) {
      seg.clipId = null;
      seg.note = conf.mean < o.tau + 0.08 ? "weak match, left unlinked" : "ambiguous between clips, left unlinked";
      for (let t = r.start; t < r.end; t++) labels[t] = -1;
    }
    segments.push(seg);
  }
  // attach dissolves: B starts at the dissolve start; A extends to its end
  for (const [start, len] of dissolveAt) {
    const bi = segments.findIndex((s) => s.renderIn <= start + Math.floor(len / 2) && s.renderOut > start + Math.floor(len / 2) && s.renderIn > start - 1);
    if (bi <= 0) continue;
    const A = segments[bi - 1], B = segments[bi];
    if (!A.clipId || !B.clipId) continue;
    const shiftB = B.renderIn - start;
    B.srcIn -= shiftB * B.speed;
    B.renderIn = start;
    A.renderOut = start + len;
    B.transitionIn = len;
  }
  // merge neighbours that continue the same source line (a split shot)
  const merged: Segment[] = [];
  for (const s of segments) {
    const p = merged[merged.length - 1];
    if (p && p.clipId && s.clipId === p.clipId && s.transitionIn === 0 && Math.abs(p.speed - s.speed) < 0.02 &&
        Math.abs(p.srcIn + (s.renderIn - p.renderIn) * p.speed - s.srcIn) <= 1.01) {
      p.renderOut = s.renderOut;
      p.confidence = Math.min(p.confidence ?? 1, s.confidence ?? 1);
      continue;
    }
    if (p && !p.clipId && !s.clipId) { p.renderOut = s.renderOut; continue; }
    merged.push({ ...s });
  }
  lap("finish");

  const fm = { clip: new Int32Array(T).fill(-1), frame: new Int32Array(T).fill(-1) };
  for (let t = 0; t < T; t++) {
    const m = labels[t];
    if (m >= 0) { fm.clip[t] = states[m].clip; fm.frame[t] = srcFrame(states[m], t); }
  }
  const timeline: Timeline = { name: renderPath.split("/").pop()!.replace(/\.\w+$/, ""), fps: Math.round(info.fps), width: info.width, height: info.height, frames: T, segments: merged };
  return { timeline, frameMap: fm, stats: { candidates: cands.length, states: states.length, probes: probes.length, ms },
    debug: process.env.CONFORM_DEBUG ? { hough, coarseLabels, coarseRows, hitsByT } : undefined };
}

const DETAIL_FLOOR = 0.6;

function describeUnmatched(sc: Scorer, r: Run): string {
  let flat = 0;
  for (let t = r.start; t < r.end; t++) flat += sc.flat[t];
  if (flat > (r.end - r.start) / 2) return "flat frames (black or solid colour)";
  return "no matching footage in the library";
}

/**
 * Confidence = match quality x distinctiveness. Quality is the mean NCC over
 * the segment on the exact crop. Distinctiveness is the margin over the best
 * alternative from a different clip: the strongest coarse candidates of other
 * clips are refined on the same frames and scored the same way. An alternative
 * that is frame-for-frame identical is the same footage held in two clips (it
 * is reported as "also in", not counted against the match).
 */
function confidence(sc: Scorer, detail: Scorer, rows: Float32Array[], states: State[], r: Run, tau: number, hough: State[], coarseRows: Float32Array[]): { value: number; mean: number; detail: number; alsoIn: number[] } {
  const me = rows[r.label];
  const L = r.end - r.start;
  let s = 0, n = 0;
  for (let t = r.start; t < r.end; t++) if (!Number.isNaN(me[t])) { s += me[t]; n++; }
  const mean = n ? s / n : 0;
  const myClip = states[r.label].clip;
  // detail check at ~3x the resolution: different text or fine structure shows up here
  let ds = 0, dn = 0;
  const stp = Math.max(1, Math.floor(L / 8));
  for (let t = r.start; t < r.end; t += stp) {
    const v = detail.score(t, myClip, srcFrame(states[r.label], t), states[r.label].crop);
    if (!Number.isNaN(v)) { ds += v; dn++; }
  }
  const det = dn ? ds / dn : 0;
  // rank other-clip candidates by coarse score on these frames
  const alts: { m: number; v: number }[] = [];
  for (let m = 0; m < hough.length; m++) {
    if (hough[m].clip === myClip) continue;
    let sm = 0, k = 0;
    for (let t = r.start; t < r.end; t++) { const v = coarseRows[m][t]; if (!Number.isNaN(v)) { sm += v; k++; } }
    if (k >= L * 0.6) alts.push({ m, v: sm / k });
  }
  alts.sort((a, b) => b.v - a.v);
  // own coarse score on the same frames: alternatives clearly below it cannot be close calls
  let own = 0, on = 0;
  for (let m = 0; m < hough.length; m++) {
    if (hough[m].clip !== myClip) continue;
    let sm = 0, k = 0;
    for (let t = r.start; t < r.end; t++) { const v = coarseRows[m][t]; if (!Number.isNaN(v)) { sm += v; k++; } }
    if (k >= L * 0.6 && sm / k > own) { own = sm / k; on = 1; }
  }
  const bar = on ? own - 0.08 : -1;
  let runner = -1;
  const alsoIn: number[] = [];
  const seenClip = new Set<number>();
  for (const { m, v } of alts) {
    if (v < bar) { if (runner < v - 0.05) runner = v - 0.05; break; }
    if (seenClip.has(hough[m].clip)) continue;
    seenClip.add(hough[m].clip);
    if (seenClip.size > 4) break;
    let alt: State = { ...hough[m], crop: refineCrop(sc, hough[m], r.start, r.end) };
    const line = refineLine(sc, alt, r.start, r.end);
    alt = { ...alt, s: line.s, b: line.b };
    let sm = 0, k = 0, diff = 0;
    for (let t = r.start; t < r.end; t++) {
      const v = sc.score(t, alt.clip, srcFrame(alt, t), alt.crop);
      if (Number.isNaN(v) || Number.isNaN(me[t])) continue;
      sm += v; k++; diff += Math.abs(v - me[t]);
    }
    if (k < L * 0.6) continue;
    const mm = sm / k;
    if (diff / k < 0.03 && mm > mean - 0.015) { alsoIn.push(m); continue; }
    if (mm > runner) runner = mm;
  }
  const quality = Math.min(1, Math.max(0, (mean - tau) / (0.97 - tau)));
  const distinct = Math.min(1, Math.max(0, (mean - runner) / 0.06));
  const len = Math.min(1, 0.5 + L / 24);
  const verified = Math.min(1, Math.max(0, (det - DETAIL_FLOOR) / 0.15));
  return { value: Math.sqrt(quality * distinct) * len * verified, mean, detail: det, alsoIn };
}
