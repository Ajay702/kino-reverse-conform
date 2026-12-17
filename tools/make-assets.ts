// Builds everything the web page needs from the evaluation results:
//   public/data/summary.json   measured results on the held-out test set
//   public/data/showcase.json  a few edits with truth, engine and baseline timelines
//   public/media/...           the renders, .otio/.edl outputs and thumbnails
// Usage: node tools/make-assets.ts [test]
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { ffmpeg } from "../engine/ffmpeg.ts";
import { toOtio } from "../engine/otio.ts";
import { toEdl } from "../engine/edl.ts";
import { primaryMap } from "../engine/evaluate.ts";
import type { Segment, Timeline, LibraryManifest } from "../engine/types.ts";

const set = process.argv[2] ?? "test";
const lib: LibraryManifest = JSON.parse(readFileSync("data/library/manifest.json", "utf8"));
const clipById = new Map(lib.clips.map((c) => [c.id, c]));
const film = (id: string, f: number) => clipById.get(id)!.filmStart + f;
const summary = JSON.parse(readFileSync(`data/results/${set}/summary.json`, "utf8"));
const OUT = "public/media";
rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/thumbs`, { recursive: true });
mkdirSync("public/data", { recursive: true });

const results = readdirSync(`data/results/${set}`).filter((f) => /^E\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(`data/results/${set}/${f}`, "utf8")));

function thumb(src: string, frame: number, out: string, w: number) {
  if (existsSync(out)) return;
  ffmpeg(["-y", "-ss", (Math.max(0, frame - 0.5) / 24).toFixed(6), "-i", src, "-frames:v", "1", "-vf", `scale=${w}:-2:flags=bicubic`, "-q:v", "4", out]);
}

type Verdict = "exact" | "close" | "wrong" | "unlinked-ok" | "false-link" | "missed";

/** Judge a predicted segment against the truth at every frame it covers. */
function verdict(seg: Segment, truth: Timeline): { verdict: Verdict; offBy: number | null } {
  const ok = (t: number) => truth.segments.filter((g) => g.clipId && t >= g.renderIn && t < g.renderOut).map((g) => film(g.clipId!, g.srcIn + Math.round((t - g.renderIn) * g.speed)));
  const mid = Math.floor((seg.renderIn + seg.renderOut) / 2);
  const truthAt = ok(mid);
  if (!seg.clipId) return { verdict: truthAt.length ? "missed" : "unlinked-ok", offBy: null };
  if (!truthAt.length) return { verdict: "false-link", offBy: null };
  let worst = 0;
  for (let t = seg.renderIn; t < seg.renderOut; t++) {
    const p = film(seg.clipId, Math.round(seg.srcIn + (t - seg.renderIn) * seg.speed));
    const o = ok(t);
    if (!o.length) continue;
    worst = Math.max(worst, Math.min(...o.map((x) => Math.abs(x - p))));
  }
  const p = film(seg.clipId, Math.round(seg.srcIn + (mid - seg.renderIn) * seg.speed));
  const off = Math.min(...truthAt.map((x) => Math.abs(x - p)));
  if (off > 3) return { verdict: "wrong", offBy: off };
  return { verdict: worst === 0 ? "exact" : "close", offBy: worst };
}

// ---- showcase edits: one strong example per story beat
const wanted: { family: string; output?: string; title: string; maxFrames: number }[] = [
  { family: "mixed", title: "Mixed: grades, captions, retimes, dissolves and a title card", maxFrames: 1300 },
  { family: "reframe", output: "vertical", title: "Vertical 9:16 reframe of 16:9 footage", maxFrames: 1300 },
  { family: "retime", title: "Speed ramps from 0.5x to 2x", maxFrames: 1300 },
  { family: "slugs", title: "Inserted black, title cards and stock that is not in the library", maxFrames: 1500 },
];
const picks: any[] = [];
for (const w of wanted) {
  const cands = results
    .filter((r) => r.family === w.family && (!w.output || r.output === w.output) && r.frames <= w.maxFrames && r.frames >= 300)
    .map((r) => ({ r, acc: (r.engine.metrics.matchedCorrect + r.engine.metrics.unmatchedCorrect) / r.frames, b0: (r.b0.metrics.matchedCorrect + r.b0.metrics.unmatchedCorrect) / r.frames }))
    // a representative example, not a cherry-picked perfect one: closest to the family median accuracy, with some shots
    .filter((x) => x.r.engine.timeline.segments.length >= 6);
  if (!cands.length) continue;
  const accs = cands.map((c) => c.acc).sort((a, b) => a - b);
  const med = accs[Math.floor(accs.length / 2)];
  cands.sort((a, b) => Math.abs(a.acc - med) - Math.abs(b.acc - med));
  picks.push({ ...cands[0], title: w.title });
}

const showcase = picks.map(({ r, acc, b0, title }) => {
  const id = r.id;
  const truthFile = JSON.parse(readFileSync(`data/edits/${set}/${id}.truth.json`, "utf8"));
  const truth: Timeline = truthFile.timeline;
  copyFileSync(`data/edits/${set}/${id}.mp4`, `${OUT}/${id}.mp4`);
  // playback copy for browsers without H.264 (e.g. open-source Chromium builds); the engine only ever reads the .mp4
  ffmpeg(["-y", "-v", "error", "-i", `data/edits/${set}/${id}.mp4`, "-c:v", "libvpx-vp9", "-crf", "18", "-b:v", "0", "-row-mt", "1", "-an", `${OUT}/${id}.webm`]);
  const engine: Timeline = r.engine.timeline;
  writeFileSync(`${OUT}/${id}.otio`, JSON.stringify(toOtio(engine, clipById), null, 1));
  writeFileSync(`${OUT}/${id}.edl`, toEdl(engine));
  const tw = 240;
  const decorate = (segs: Segment[], kind: string, judge: boolean) =>
    segs.map((s, i) => {
      const mid = Math.floor((Math.max(s.renderIn, 0) + s.renderOut) / 2);
      const rt = `thumbs/${id}-r${mid}.jpg`;
      thumb(`data/edits/${set}/${id}.mp4`, mid, `${OUT}/${rt}`, tw);
      let st: string | null = null;
      if (s.clipId) {
        const f = Math.max(0, Math.min(clipById.get(s.clipId)!.frames - 1, Math.round(s.srcIn + (mid - s.renderIn) * s.speed)));
        st = `thumbs/${s.clipId}-${f}.jpg`;
        thumb(clipById.get(s.clipId)!.file, f, `${OUT}/${st}`, tw);
      }
      const v = judge ? verdict(s, truth) : { verdict: null, offBy: null };
      return {
        i, kind, renderIn: s.renderIn, renderOut: s.renderOut, clipId: s.clipId, srcIn: s.srcIn, speed: s.speed, crop: s.crop,
        transitionIn: s.transitionIn, confidence: s.confidence ?? null, note: s.note ?? null, tags: s.tags ?? null, slug: s.slug ?? null,
        renderThumb: `media/${rt}`, sourceThumb: st ? `media/${st}` : null, ...v,
      };
    });
  // per-frame correctness strip for each method (for the timeline view)
  const strip = (tl: Timeline) => {
    const pm = primaryMap(tl);
    const out: number[] = [];
    for (let t = 0; t < truth.frames; t++) {
      const okf = truth.segments.filter((g) => g.clipId && t >= g.renderIn && t < g.renderOut).map((g) => film(g.clipId!, g.srcIn + Math.round((t - g.renderIn) * g.speed)));
      const p = pm[t]?.clipId ? film(pm[t].clipId!, pm[t].frame) : null;
      out.push(okf.length ? (p !== null && okf.some((x) => Math.abs(x - p) <= 1) ? 1 : 0) : p === null ? 1 : 0);
    }
    // run-length encode: [value, length]...
    const rle: [number, number][] = [];
    for (const v of out) { const last = rle[rle.length - 1]; if (last && last[0] === v) last[1]++; else rle.push([v, 1]); }
    return rle;
  };
  return {
    id, title, family: r.family, output: truthFile.output, kbps: truthFile.kbps, width: truth.width, height: truth.height, frames: truth.frames, fps: 24,
    video: `media/${id}.mp4`, videoWebm: `media/${id}.webm`, otio: `media/${id}.otio`, edl: `media/${id}.edl`,
    accuracy: { engine: acc, b0 }, seconds: r.engine.seconds,
    truth: decorate(truth.segments, "truth", false),
    engine: decorate(engine.segments, "engine", true),
    b0: decorate(r.b0.timeline.segments, "b0", true),
    strips: { engine: strip(engine), b0: strip(r.b0.timeline) },
  };
});
writeFileSync("public/data/showcase.json", JSON.stringify({ edits: showcase }));

// ---- misses with pictures: what the render shows, what the engine linked, what the truth is
const examples: any[] = [];
const byReason = new Map<string, any[]>();
for (const m of summary.misses) {
  const k = m.reason === "falsely linked" ? "falsely linked" : m.tags.includes("short") ? "short" : m.tags.includes("retime") && m.tags.includes("crop") ? "stacked" : "other";
  if (!byReason.has(k)) byReason.set(k, []);
  byReason.get(k)!.push(m);
}
for (const [, ms] of byReason) for (const m of ms.slice(0, 2)) {
  const mid = Math.floor((m.renderIn + m.renderOut) / 2);
  const rt = `thumbs/${m.edit}-r${mid}.jpg`;
  thumb(`data/edits/${set}/${m.edit}.mp4`, mid, `${OUT}/${rt}`, 240);
  let truthThumb = null, predThumb = null;
  const truth: Timeline = JSON.parse(readFileSync(`data/edits/${set}/${m.edit}.truth.json`, "utf8")).timeline;
  const g = truth.segments.find((s) => s.renderIn === m.renderIn && s.renderOut === m.renderOut);
  if (g?.clipId) {
    const f = g.srcIn + Math.round((mid - g.renderIn) * g.speed);
    truthThumb = `thumbs/${g.clipId}-${f}.jpg`;
    thumb(clipById.get(g.clipId)!.file, f, `${OUT}/${truthThumb}`, 240);
  }
  const [pc, pf] = String(m.predicted).split(" @");
  if (pc !== "unmatched" && pf && pf !== "?") {
    predThumb = `thumbs/${pc}-${pf}.jpg`;
    thumb(clipById.get(pc)!.file, Number(pf), `${OUT}/${predThumb}`, 240);
  }
  examples.push({ ...m, renderThumb: `media/${rt}`, truthThumb: truthThumb && `media/${truthThumb}`, predThumb: predThumb && `media/${predThumb}`, truthClip: g?.clipId ?? null });
}
const slim = { ...summary, misses: undefined, missCount: summary.misses.length, missExamples: examples,
  missReasons: [...byReason.entries()].map(([k, v]) => ({ reason: k, count: v.length })),
  library: { clips: lib.clips.length, frames: lib.clips.reduce((s, c) => s + c.frames, 0) } };
writeFileSync("public/data/summary.json", JSON.stringify(slim));
console.log(`showcase: ${showcase.map((s) => `${s.id} (${s.family}, ${(s.accuracy.engine * 100).toFixed(1)}%)`).join(", ")}; ${examples.length} miss examples`);
