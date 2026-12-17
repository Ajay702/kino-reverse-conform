// Cuts the Tears of Steel transcode into ~30 overlapping "source clips" that play
// the role of a footage library, and records the exact film frame range of each.
// Some film ranges are held out of the library: they become "unknown stock"
// inserts in the test edits (real footage the engine must refuse to link).
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { ffmpeg } from "../engine/ffmpeg.ts";
import { Rng } from "../engine/rng.ts";

const FPS = 24;
const SRC = "data/source/tears_of_steel_240p.webm";
const OUT = "data/library";
mkdirSync(OUT, { recursive: true });

// Film content runs from ~8 s to ~620 s (credits after). Held-out ranges, in seconds:
const HELD_OUT: [number, number][] = [[150, 172], [468, 490], [588, 606]];
const ALLOWED: [number, number][] = [[8, 150], [172, 468], [490, 588], [606, 619]];

const rng = new Rng(20261217);
interface Clip { id: string; file: string; filmStart: number; frames: number }
const clips: Clip[] = [];
for (const [a, b] of ALLOWED) {
  let t = a;
  while (t < b - 6) {
    const len = Math.min(b - t, rng.range(12, 34));
    if (len < 6) break;
    clips.push({ id: "", file: "", filmStart: Math.round(t * FPS), frames: Math.round(len * FPS) });
    // overlap the next clip with this one by 0-5 s about half of the time
    const overlap = rng.chance(0.5) ? rng.range(1, 5) : 0;
    t = t + len - overlap;
  }
}
// a few "second copies" of already covered footage, like a duplicated take or a re-export
for (let i = 0; i < 3; i++) {
  const c = rng.pick(clips);
  const start = c.filmStart + Math.round(rng.range(0.2, 0.5) * c.frames);
  clips.push({ id: "", file: "", filmStart: start, frames: Math.round(rng.range(10, 16) * FPS) });
}
clips.sort((x, y) => x.filmStart - y.filmStart);
clips.forEach((c, i) => {
  c.id = `A${String(i + 1).padStart(3, "0")}`;
  c.file = `${OUT}/${c.id}_tos.mp4`;
});

// One ffmpeg pass: split the decoded film and trim by exact frame numbers.
const n = clips.length;
const parts = [`[0:v]split=${n}${clips.map((_, i) => `[s${i}]`).join("")}`];
clips.forEach((c, i) => parts.push(`[s${i}]trim=start_frame=${c.filmStart}:end_frame=${c.filmStart + c.frames},setpts=PTS-STARTPTS[o${i}]`));
const args = ["-y", "-i", SRC, "-filter_complex", parts.join(";")];
clips.forEach((c, i) => args.push("-map", `[o${i}]`, "-an", "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-g", "24", "-r", String(FPS), "-pix_fmt", "yuv420p", c.file));
if (!existsSync(clips[clips.length - 1].file) || process.argv.includes("--force")) ffmpeg(args);

const manifest = {
  fps: FPS,
  source: "Tears of Steel (CC BY 3.0, Blender Foundation | mango.blender.org), Wikimedia Commons 240p VP9 transcode",
  width: 426,
  height: 190,
  heldOutSeconds: HELD_OUT,
  clips,
};
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 2));
console.log(`${clips.length} clips, ${clips.reduce((s, c) => s + c.frames, 0)} frames`);
