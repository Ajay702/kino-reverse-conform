// End to end on a real generated edit (skipped when the data has not been built).
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { loadLibrary } from "../engine/library.ts";
import { conform } from "../engine/conform.ts";
import { evaluate } from "../engine/evaluate.ts";

const edit = "data/edits/dev/D010";
const have = existsSync(`${edit}.mp4`) && existsSync("data/library/manifest.json");

describe.skipIf(!have)("conform on a generated edit", () => {
  it("recovers a re-encoded edit exactly and never links the black slug", () => {
    const lib = loadLibrary("data/library/manifest.json");
    const truth = JSON.parse(readFileSync(`${edit}.truth.json`, "utf8")).timeline;
    const r = conform(`${edit}.mp4`, lib);
    const m = evaluate(truth, r.timeline, lib.clips);
    expect(m.matchedCorrect / m.matchedFrames).toBeGreaterThan(0.99);
    expect(m.segmentsIdentified).toBe(m.segments);
    expect(m.unmatchedFrames - m.unmatchedCorrect).toBe(0);
  }, 120_000);
});
