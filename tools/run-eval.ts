// Runs the conform engine and baseline B0 on every edit of a set and scores them.
//   node tools/run-eval.ts test|dev [--jobs 8] [--only E001] [--engine-only]
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { loadLibrary } from "../engine/library.ts";
import { conform } from "../engine/conform.ts";
import { baseline } from "../engine/baseline.ts";
import { evaluate } from "../engine/evaluate.ts";
import { summarize } from "../engine/summary.ts";

const args = process.argv.slice(2);
const set = args[0] ?? "test";
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const dir = `data/edits/${set}`;
const out = `data/results/${set}`;
mkdirSync(out, { recursive: true });

function runOne(id: string) {
  const lib = loadLibrary("data/library/manifest.json");
  const truth = JSON.parse(readFileSync(`${dir}/${id}.truth.json`, "utf8"));
  const t0 = performance.now();
  const r = conform(`${dir}/${id}.mp4`, lib);
  const engineSec = (performance.now() - t0) / 1000;
  const engineM = evaluate(truth.timeline, r.timeline, lib.clips);
  let b0 = null, b0M = null, b0Sec = 0;
  if (!args.includes("--engine-only")) {
    const t1 = performance.now();
    b0 = baseline(`${dir}/${id}.mp4`, lib);
    b0Sec = (performance.now() - t1) / 1000;
    b0M = evaluate(truth.timeline, b0, lib.clips);
  }
  writeFileSync(`${out}/${id}.json`, JSON.stringify({ id, family: truth.family, output: truth.output, bitrate: truth.bitrate, kbps: truth.kbps, frames: truth.timeline.frames,
    engine: { seconds: engineSec, stats: r.stats, metrics: engineM, timeline: r.timeline }, b0: b0 ? { seconds: b0Sec, metrics: b0M, timeline: b0 } : null }));
  const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : "-");
  console.log(`${id} ${truth.family.padEnd(9)} engine ${pct(engineM.matchedCorrect + engineM.unmatchedCorrect, engineM.frames).padStart(5)}%  b0 ${b0M ? pct(b0M.matchedCorrect + b0M.unmatchedCorrect, b0M.frames).padStart(5) : "  -  "}%  segs ${engineM.segmentsIdentified}/${engineM.segments}  ${engineSec.toFixed(1)}s`);
}

const only = opt("--only");
if (only) runOne(only);
else {
  const ids = readdirSync(dir).filter((f) => f.endsWith(".truth.json")).map((f) => f.replace(".truth.json", "")).sort();
  const jobs = Number(opt("--jobs") ?? 8);
  let next = 0, running = 0;
  await new Promise<void>((resolve) => {
    const launch = () => {
      while (running < jobs && next < ids.length) {
        const id = ids[next++];
        running++;
        const p = spawn(process.execPath, [process.argv[1], set, "--only", id, ...(args.includes("--engine-only") ? ["--engine-only"] : [])], { stdio: "inherit" });
        p.on("exit", () => { running--; if (next >= ids.length && running === 0) resolve(); else launch(); });
      }
    };
    launch();
  });
  const results = ids.filter((id) => existsSync(`${out}/${id}.json`)).map((id) => JSON.parse(readFileSync(`${out}/${id}.json`, "utf8")));
  const summary = summarize(results);
  writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary.headline, null, 1));
}
