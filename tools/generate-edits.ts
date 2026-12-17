// Generates randomized test edits from the footage library, each with an exact
// ground-truth timeline. Usage:
//   node tools/generate-edits.ts test|dev [--only E007] [--jobs 8]
// Every shot is rendered by ffmpeg (exact-frame seek, crop, scale, eq grade);
// retimes, captions and dissolves are applied to raw RGB frames here so the
// truth is exact to the frame; the result is re-encoded with libx264 at a low,
// mid or high bitrate.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { ffmpeg, encodeRGB, decodeGray } from "../engine/ffmpeg.ts";
import { Rng } from "../engine/rng.ts";
import type { Segment, Timeline, LibraryManifest, SlugKind, Crop } from "../engine/types.ts";
import { toOtio } from "../engine/otio.ts";
import { drawText, shadeBox, textWidth } from "./font.ts";

const FPS = 24;
const SW = 426, SH = 190;
const FILM = "data/source/tears_of_steel_240p.webm";
const lib: LibraryManifest = JSON.parse(readFileSync("data/library/manifest.json", "utf8"));
const libManifestRaw = JSON.parse(readFileSync("data/library/manifest.json", "utf8"));
const HELD: [number, number][] = libManifestRaw.heldOutSeconds;

type OutputKind = "same" | "down" | "up" | "vertical" | "wide";
const OUTPUTS: Record<OutputKind, [number, number]> = { same: [426, 190], down: [284, 126], up: [640, 286], vertical: [108, 192], wide: [338, 190] };

interface Family {
  name: string;
  outputs: OutputKind[];
  pCrop: number; pGrade: number; pCaption: number; pRetime: number; pDissolve: number;
  slugs: [number, number];
}
export const FAMILIES: Family[] = [
  { name: "reencode", outputs: ["same", "down", "up"], pCrop: 0, pGrade: 0, pCaption: 0, pRetime: 0, pDissolve: 0, slugs: [0, 0] },
  { name: "grade", outputs: ["same", "down"], pCrop: 0, pGrade: 0.9, pCaption: 0, pRetime: 0, pDissolve: 0, slugs: [0, 0] },
  { name: "captions", outputs: ["same", "up"], pCrop: 0, pGrade: 0.4, pCaption: 0.85, pRetime: 0, pDissolve: 0, slugs: [0, 0] },
  { name: "crop", outputs: ["same", "down"], pCrop: 0.85, pGrade: 0, pCaption: 0, pRetime: 0, pDissolve: 0, slugs: [0, 0] },
  { name: "reframe", outputs: ["vertical", "wide"], pCrop: 0.3, pGrade: 0, pCaption: 0, pRetime: 0, pDissolve: 0, slugs: [0, 0] },
  { name: "retime", outputs: ["same"], pCrop: 0, pGrade: 0, pCaption: 0, pRetime: 0.75, pDissolve: 0, slugs: [0, 0] },
  { name: "dissolve", outputs: ["same"], pCrop: 0, pGrade: 0, pCaption: 0, pRetime: 0, pDissolve: 0.6, slugs: [0, 0] },
  { name: "slugs", outputs: ["same", "down"], pCrop: 0, pGrade: 0.3, pCaption: 0, pRetime: 0, pDissolve: 0, slugs: [1, 4] },
  { name: "mixed", outputs: ["same", "down", "up", "vertical"], pCrop: 0.35, pGrade: 0.5, pCaption: 0.35, pRetime: 0.35, pDissolve: 0.3, slugs: [0, 3] },
];

const CAPTIONS = [
  "WE HAVE TO MOVE", "NOT THIS TIME", "WHERE IS SHE?", "HOLD THE LINE", "TEN SECONDS", "DID YOU SEE THAT?",
  "STAY WITH ME", "IT IS NOT SAFE", "KEEP GOING", "LOOK UP", "THIS IS IT", "ONE MORE TRY", "I REMEMBER NOW",
  "TURN IT OFF", "GET DOWN!", "SHE IS BACK", "ALL UNITS, GO", "WAIT FOR IT", "NOW!", "TRUST ME",
];
const TITLES = ["CHAPTER TWO", "SIX MONTHS LATER", "AMSTERDAM", "PART 3: THE LAB", "BEHIND THE SCENES", "THANKS FOR WATCHING", "SUBSCRIBE", "EPISODE 4"];

const BITRATE: Record<string, number> = { low: 140, mid: 320, high: 800 };

// --- flatness of library frames: never start a shot on a black/flat frame ---
const flatCache = new Map<string, Float32Array>();
function frameStd(clipFile: string): Float32Array {
  let s = flatCache.get(clipFile);
  if (s) return s;
  const g = decodeGray(clipFile, 32, 16);
  s = new Float32Array(g.n);
  for (let f = 0; f < g.n; f++) {
    let a = 0, b = 0;
    for (let i = 0; i < 512; i++) { const x = g.data[f * 512 + i]; a += x; b += x * x; }
    const m = a / 512; s[f] = Math.sqrt(Math.max(0, b / 512 - m * m));
  }
  flatCache.set(clipFile, s);
  return s;
}

function grade(rng: Rng): { vf: string; label: string } {
  const kind = rng.pick(["eq", "eq", "warm", "teal", "bw", "crush"]);
  if (kind === "bw") return { vf: `eq=saturation=0:contrast=${rng.range(1.0, 1.3).toFixed(2)}`, label: "black and white" };
  if (kind === "warm") return { vf: `colorbalance=rs=${rng.range(0.1, 0.25).toFixed(2)}:bs=${(-rng.range(0.1, 0.25)).toFixed(2)},eq=gamma=${rng.range(0.85, 1.2).toFixed(2)}`, label: "warm balance" };
  if (kind === "teal") return { vf: `colorbalance=rs=${(-rng.range(0.1, 0.2)).toFixed(2)}:bs=${rng.range(0.1, 0.2).toFixed(2)}:rh=${rng.range(0.05, 0.15).toFixed(2)},eq=saturation=${rng.range(1.1, 1.5).toFixed(2)}`, label: "teal and orange" };
  if (kind === "crush") return { vf: `eq=contrast=${rng.range(1.3, 1.6).toFixed(2)}:brightness=${rng.range(-0.12, -0.04).toFixed(2)}:gamma=${rng.range(0.75, 0.95).toFixed(2)}`, label: "crushed blacks" };
  return {
    vf: `eq=brightness=${rng.range(-0.12, 0.12).toFixed(2)}:contrast=${rng.range(0.75, 1.35).toFixed(2)}:saturation=${rng.range(0.4, 1.6).toFixed(2)}:gamma=${rng.range(0.75, 1.3).toFixed(2)}`,
    label: "exposure and contrast",
  };
}

function rawFrames(input: string[], vf: string, n: number, W: number, H: number): Uint8Array {
  const out = ffmpeg([...input, "-frames:v", String(n), "-an", "-vf", `${vf},format=rgb24`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const need = n * W * H * 3;
  if (out.length < need) throw new Error(`short read: wanted ${n} frames, got ${out.length / (W * H * 3)} (${input.join(" ")})`);
  return new Uint8Array(out.buffer, out.byteOffset, need);
}

const seekArg = (frame: number) => ["-ss", (Math.max(0, frame - 0.5) / FPS).toFixed(6)];

function captionOverlay(frames: Uint8Array, n: number, W: number, H: number, text: string, middle: boolean) {
  let scale = Math.max(1, Math.round(H / 64));
  while (scale > 1 && textWidth(text, scale) > W * 0.92) scale--;
  const words = text.split(" ");
  const lines = textWidth(text, scale) > W * 0.92 ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")] : [text];
  const lh = 9 * scale;
  const y0 = Math.round(middle ? H * 0.45 : H * 0.92 - lines.length * lh);
  const sz = W * H * 3;
  for (let f = 0; f < n; f++) {
    const fr = frames.subarray(f * sz, (f + 1) * sz);
    const bw = Math.max(...lines.map((l) => textWidth(l, scale)));
    shadeBox(fr, W, H, Math.round((W - bw) / 2) - 2 * scale, y0 - 2 * scale, Math.round((W + bw) / 2) + 2 * scale, y0 + lines.length * lh, 0.55);
    lines.forEach((l, i) => drawText(fr, W, H, l, Math.round((W - textWidth(l, scale)) / 2), y0 + i * lh, scale, [255, 255, 240]));
  }
}

interface Plan { seg: Segment; build: () => Uint8Array }

export function planEdit(id: string, seed: number, fam: Family) {
  const rng = new Rng(seed);
  const outputKind = rng.pick(fam.outputs);
  const [W, H] = OUTPUTS[outputKind];
  const rate = rng.pick(["low", "mid", "high"] as const);
  const kbps = Math.round(BITRATE[rate] * Math.max(0.5, (W * H) / (SW * SH)));
  const nShots = rng.logInt(3, 61);
  let lens = Array.from({ length: nShots }, () => rng.logInt(6, 240));
  const total = lens.reduce((a, b) => a + b, 0);
  const cap = 1700;
  if (total > cap) lens = lens.map((l) => Math.max(6, Math.round((l * cap) / total)));
  const nSlugs = rng.int(fam.slugs[0], fam.slugs[1]);
  const slugAt = new Set<number>();
  while (slugAt.size < Math.min(nSlugs, nShots - 1)) slugAt.add(rng.int(0, nShots - 1));
  const isNative = outputKind === "same" || outputKind === "down" || outputKind === "up";
  const sz = W * H * 3;

  const plans: Plan[] = [];
  let t = 0;
  for (let i = 0; i < nShots; i++) {
    const L = lens[i];
    const tags: string[] = ["reencode", outputKind];
    if (slugAt.has(i)) {
      const kind: SlugKind = rng.pick(["black", "color", "title", "generated", "unknown_stock", "unknown_stock"] as const);
      const len = Math.max(6, Math.min(L, rng.logInt(8, 72)));
      const seg: Segment = { renderIn: t, renderOut: t + len, clipId: null, srcIn: 0, speed: 1, crop: { x: 0, y: 0, w: 1, h: 1 }, transitionIn: 0, slug: kind, tags: ["slug", kind], note: kind };
      const r2 = new Rng(seed * 31 + i);
      const build = (): Uint8Array => {
        if (kind === "black") return new Uint8Array(len * sz);
        if (kind === "color" || kind === "title") {
          const c = [r2.int(10, 200), r2.int(10, 200), r2.int(10, 200)];
          const fr = new Uint8Array(len * sz);
          for (let p = 0; p < len * W * H; p++) { fr[p * 3] = c[0]; fr[p * 3 + 1] = c[1]; fr[p * 3 + 2] = c[2]; }
          if (kind === "title") {
            const text = r2.pick(TITLES);
            let sc = Math.max(1, Math.round(H / 40));
            while (sc > 1 && textWidth(text, sc) > W * 0.9) sc--;
            for (let f = 0; f < len; f++) drawText(fr.subarray(f * sz, (f + 1) * sz), W, H, text, Math.round((W - textWidth(text, sc)) / 2), Math.round(H / 2 - 3.5 * sc), sc, [250, 250, 250]);
          }
          return fr;
        }
        if (kind === "generated") {
          const src = r2.pick([`mandelbrot=s=${W}x${H}:r=${FPS}:start_scale=${r2.range(0.5, 3).toFixed(2)}`, `life=s=${W}x${H}:r=${FPS}:mold=10:ratio=0.${r2.int(1, 4)}:death_color=#203040:life_color=#e0c080`, `cellauto=s=${W}x${H}:r=${FPS}:rule=${r2.pick([18, 30, 110, 150])}`, `perlin=s=${W}x${H}:r=${FPS}:octaves=4:persistence=0.6`]);
          return rawFrames(["-f", "lavfi", "-i", src], "null", len, W, H);
        }
        // unknown stock: real film footage that is NOT in the library
        const [a, b] = r2.pick(HELD);
        // keep 2 s away from the edges: the library clips next door continue the same shots
        const start = Math.round(r2.range(a + 2, b - 2 - len / FPS) * FPS);
        const cw = isNative ? SW : Math.round((SH * W) / H / 2) * 2;
        const ch = isNative ? SH : SH;
        return rawFrames([...seekArg(start), "-i", FILM], `crop=${cw}:${ch}:${Math.floor((SW - cw) / 2)}:0,scale=${W}:${H}:flags=bicubic`, len, W, H);
      };
      plans.push({ seg, build });
      t += len;
      continue;
    }
    // --- a real shot from the library ---
    const retime = rng.chance(fam.pRetime);
    let speed = 1;
    if (retime) {
      do speed = Math.exp(rng.range(Math.log(0.5), Math.log(2))); while (Math.abs(Math.log(speed)) < 0.08);
      speed = +speed.toFixed(3);
      tags.push("retime");
    }
    const span = Math.round((L - 1) * speed) + 1;
    let clip = rng.pick(lib.clips), srcIn = 0, tries = 0;
    for (;;) {
      clip = rng.pick(lib.clips);
      if (clip.frames <= span + 2) { if (++tries > 200) throw new Error("no clip long enough"); continue; }
      srcIn = rng.int(0, clip.frames - span - 1);
      const st = frameStd(clip.file);
      // no black / near-flat frames inside a shot: they are indistinguishable from a black slug
      let minStd = Infinity;
      for (let k = srcIn; k < srcIn + span; k++) minStd = Math.min(minStd, st[k]);
      if (minStd > 7 || ++tries > 400) break;
    }
    // crop window in source pixels
    let cw: number, ch: number;
    if (isNative) {
      const zoom = rng.chance(fam.pCrop) ? rng.range(0.6, 0.92) : 1;
      cw = Math.round((SW * zoom) / 2) * 2; ch = Math.round((SH * zoom) / 2) * 2;
      if (zoom < 1) tags.push("crop");
    } else {
      const zoom = rng.chance(fam.pCrop) ? rng.range(0.75, 0.95) : 1;
      ch = Math.round((SH * zoom) / 2) * 2;
      cw = Math.min(SW, Math.round((ch * W) / H / 2) * 2);
      tags.push("reframe");
      if (zoom < 1) tags.push("crop");
    }
    const cx = rng.int(0, SW - cw), cy = rng.int(0, SH - ch);
    const crop: Crop = { x: cx / SW, y: cy / SH, w: cw / SW, h: ch / SH };
    const g = rng.chance(fam.pGrade) ? grade(rng) : null;
    if (g) tags.push("grade");
    const cap = rng.chance(fam.pCaption) ? { text: rng.pick(CAPTIONS), middle: rng.chance(0.25) } : null;
    if (cap) tags.push("caption");
    if (L < 24) tags.push("short");
    const seg: Segment = { renderIn: t, renderOut: t + L, clipId: clip.id, srcIn, speed, crop, transitionIn: 0, tags, note: [g?.label, cap ? `caption "${cap.text}"` : null].filter(Boolean).join(", ") || undefined };
    const file = clip.file;
    const build = (): Uint8Array => {
      const vf = [`crop=${cw}:${ch}:${cx}:${cy}`, `scale=${W}:${H}:flags=bicubic`, g?.vf].filter(Boolean).join(",");
      const src = rawFrames([...seekArg(srcIn), "-i", file], vf, span, W, H);
      const out = new Uint8Array(L * sz);
      for (let k = 0; k < L; k++) {
        const s = Math.round(k * speed);
        out.set(src.subarray(s * sz, (s + 1) * sz), k * sz);
      }
      if (cap) captionOverlay(out, L, W, H, cap.text, cap.middle);
      return out;
    };
    plans.push({ seg, build });
    t += L;
  }
  // dissolves between consecutive library shots
  for (let i = 1; i < plans.length; i++) {
    const a = plans[i - 1].seg, b = plans[i].seg;
    if (!a.clipId || !b.clipId || !rng.chance(fam.pDissolve)) continue;
    const la = a.renderOut - a.renderIn, lb = b.renderOut - b.renderIn;
    const d = Math.min(rng.int(6, 18), la - 6 - a.transitionIn, lb - 6);
    if (d < 4) continue;
    b.transitionIn = d;
  }
  // lay out render times (a dissolve pulls the next shot back by d frames)
  let pos = 0;
  for (const p of plans) {
    const L = p.seg.renderOut - p.seg.renderIn;
    p.seg.renderIn = pos - p.seg.transitionIn;
    p.seg.renderOut = p.seg.renderIn + L;
    pos = p.seg.renderOut;
    if (p.seg.transitionIn > 0) p.seg.tags!.push("dissolve");
  }
  plans.forEach((p, i) => { if (plans[i + 1]?.seg.transitionIn && !p.seg.tags!.includes("dissolve")) p.seg.tags!.push("dissolve"); });
  const timeline: Timeline = { name: id, fps: FPS, width: W, height: H, frames: pos, segments: plans.map((p) => p.seg) };
  return { timeline, plans, W, H, kbps, rate, outputKind, family: fam.name };
}

function renderEdit(id: string, seed: number, fam: Family, dir: string) {
  const { timeline, plans, W, H, kbps, rate, outputKind } = planEdit(id, seed, fam);
  const sz = W * H * 3;
  const out = new Uint8Array(timeline.frames * sz);
  for (const p of plans) {
    const fr = p.build();
    const d = p.seg.transitionIn;
    const L = p.seg.renderOut - p.seg.renderIn;
    for (let k = 0; k < L; k++) {
      const dst = (p.seg.renderIn + k) * sz;
      const src = fr.subarray(k * sz, (k + 1) * sz);
      if (k < d) {
        const a = (k + 1) / (d + 1);
        for (let i = 0; i < sz; i++) out[dst + i] = Math.round(out[dst + i] * (1 - a) + src[i] * a);
      } else out.set(src, dst);
    }
  }
  encodeRGB(out, W, H, FPS, `${dir}/${id}.mp4`, kbps);
  const clipMap = new Map(lib.clips.map((c) => [c.id, c]));
  writeFileSync(`${dir}/${id}.truth.json`, JSON.stringify({ id, seed, family: fam.name, output: outputKind, bitrate: rate, kbps, timeline }, null, 1));
  writeFileSync(`${dir}/${id}.truth.otio`, JSON.stringify(toOtio(timeline, clipMap, "../../"), null, 1));
  console.log(`${id} ${fam.name.padEnd(9)} ${outputKind.padEnd(8)} ${String(timeline.segments.length).padStart(2)} shots ${String(timeline.frames).padStart(5)} frames ${kbps} kbps`);
}

// ---------------------------------------------------------------- main
export function editList(set: string): { id: string; seed: number; fam: Family }[] {
  const perFam = set === "test" ? 7 : 2;
  const base = set === "test" ? 1000 : 9000;
  const list: { id: string; seed: number; fam: Family }[] = [];
  let n = 0;
  for (let r = 0; r < perFam; r++)
    for (const fam of FAMILIES) {
      n++;
      list.push({ id: `${set === "test" ? "E" : "D"}${String(n).padStart(3, "0")}`, seed: base + n, fam });
    }
  return list;
}

if (import.meta.main) {
  const set = process.argv[2] ?? "test";
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  const jobs = process.argv.includes("--jobs") ? Number(process.argv[process.argv.indexOf("--jobs") + 1]) : 6;
  const dir = `data/edits/${set}`;
  mkdirSync(dir, { recursive: true });
  const list = editList(set).filter((e) => (only ? e.id === only : true));
  if (only) {
    for (const e of list) renderEdit(e.id, e.seed, e.fam, dir);
  } else {
    const todo = list.filter((e) => !existsSync(`${dir}/${e.id}.truth.json`) || process.argv.includes("--force"));
    let next = 0, running = 0;
    await new Promise<void>((resolve) => {
      const launch = () => {
        while (running < jobs && next < todo.length) {
          const e = todo[next++];
          running++;
          const p = spawn(process.execPath, [process.argv[1], set, "--only", e.id], { stdio: "inherit" });
          p.on("exit", (code) => { if (code) console.error(`${e.id} failed`); running--; if (next >= todo.length && running === 0) resolve(); else launch(); });
        }
        if (todo.length === 0) resolve();
      };
      launch();
    });
  }
}
