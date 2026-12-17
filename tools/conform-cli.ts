// CLI: node tools/conform-cli.ts <render.mp4> [--library data/library/manifest.json] [--out dir]
// Writes <name>.otio, <name>.edl and <name>.conform.json.
import { writeFileSync, mkdirSync } from "node:fs";
import { loadLibrary } from "../engine/library.ts";
import { conform } from "../engine/conform.ts";
import { toOtio } from "../engine/otio.ts";
import { toEdl } from "../engine/edl.ts";

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const render = args.find((a) => !a.startsWith("--") && !args[args.indexOf(a) - 1]?.startsWith("--"));
if (!render) { console.error("usage: node tools/conform-cli.ts <render.mp4> [--library manifest.json] [--out dir]"); process.exit(1); }
const lib = loadLibrary(opt("--library", "data/library/manifest.json"));
const out = opt("--out", "out");
mkdirSync(out, { recursive: true });
const t0 = performance.now();
const r = conform(render, lib);
const secs = (performance.now() - t0) / 1000;
const name = r.timeline.name;
writeFileSync(`${out}/${name}.otio`, JSON.stringify(toOtio(r.timeline, new Map(lib.clips.map((c) => [c.id, c]))), null, 1));
writeFileSync(`${out}/${name}.edl`, toEdl(r.timeline));
writeFileSync(`${out}/${name}.conform.json`, JSON.stringify(r.timeline, null, 1));
console.log(`${name}: ${r.timeline.segments.length} segments, ${r.timeline.frames} frames in ${secs.toFixed(1)} s  ${JSON.stringify(r.stats.ms)}`);
for (const s of r.timeline.segments)
  console.log(`  ${String(s.renderIn).padStart(5)}-${String(s.renderOut).padEnd(5)} ${(s.clipId ?? "UNMATCHED").padEnd(9)} in ${s.srcIn.toFixed(1).padStart(7)} x${s.speed.toFixed(3)} conf ${(s.confidence ?? 0).toFixed(2)} ${s.transitionIn ? `dissolve ${s.transitionIn}` : ""} ${s.note ?? ""}`);
