import { describe, it, expect } from "vitest";
import { toOtio } from "../engine/otio.ts";
import { toEdl } from "../engine/edl.ts";
import { evaluate } from "../engine/evaluate.ts";
import { wilson, bootstrapRatio } from "../engine/summary.ts";
import type { Timeline } from "../engine/types.ts";

const full = { x: 0, y: 0, w: 1, h: 1 };
const tl: Timeline = {
  name: "T1", fps: 24, width: 426, height: 190, frames: 100,
  segments: [
    { renderIn: 0, renderOut: 40, clipId: "A001", srcIn: 10, speed: 1, crop: full, transitionIn: 0, confidence: 0.9 },
    { renderIn: 34, renderOut: 70, clipId: "A002", srcIn: 200, speed: 1.5, crop: full, transitionIn: 6, confidence: 0.8 },
    { renderIn: 70, renderOut: 100, clipId: null, srcIn: 0, speed: 1, crop: full, transitionIn: 0, note: "title card" },
  ],
};
const clips = [
  { id: "A001", file: "a.mp4", filmStart: 0, frames: 500 },
  { id: "A002", file: "b.mp4", filmStart: 1000, frames: 500 },
  { id: "A003", file: "c.mp4", filmStart: 1100, frames: 500 }, // overlaps A002 by 400 frames
];

describe("timeline writers", () => {
  it("writes OTIO with a dissolve, a retime and an unmatched gap", () => {
    const o = toOtio(tl, new Map(clips.map((c) => [c.id, c]))) as any;
    const items = o.tracks.children[0].children;
    expect(items.map((i: any) => i.OTIO_SCHEMA)).toEqual(["Clip.2", "Transition.1", "Clip.2", "Gap.1"]);
    expect(items[1].in_offset.value + items[1].out_offset.value).toBe(6);
    expect(items[2].effects[0].time_scalar).toBe(1.5);
    // track durations add up to the render length
    const dur = items.filter((i: any) => i.source_range).reduce((s: number, i: any) => s + i.source_range.duration.value, 0);
    expect(dur).toBe(100);
  });

  it("writes a CMX3600 EDL with D and M2 events", () => {
    const e = toEdl(tl);
    expect(e).toMatch(/^002 {2}A002 {5}V {5}D {4}006 /m);
    expect(e).toMatch(/^M2 {3}A002 +036\.0/m);
    expect(e).toContain("* UNMATCHED: title card");
  });
});

describe("evaluation", () => {
  it("scores a perfect prediction at 100% and accepts the same footage from an overlapping clip", () => {
    const m = evaluate(tl, tl, clips);
    expect(m.matchedCorrect).toBe(m.matchedFrames);
    expect(m.unmatchedCorrect).toBe(m.unmatchedFrames);
    const viaDuplicate: Timeline = { ...tl, segments: tl.segments.map((s) => (s.clipId === "A002" ? { ...s, clipId: "A003", srcIn: s.srcIn - 100 } : s)) };
    const d = evaluate(tl, viaDuplicate, clips);
    expect(d.matchedCorrect).toBe(d.matchedFrames);
    expect(d.segmentsStrictClip).toBe(1);
  });

  it("counts a linked slug as a false link", () => {
    const pred: Timeline = { ...tl, segments: [...tl.segments.slice(0, 2), { ...tl.segments[2], clipId: "A001", srcIn: 300 }] };
    const m = evaluate(tl, pred, clips);
    expect(m.slugsLeftUnlinked).toBe(0);
    expect(m.misses.some((x) => x.reason === "falsely linked")).toBe(true);
  });

  it("intervals behave", () => {
    const [lo, hi] = wilson(95, 100);
    expect(lo).toBeGreaterThan(0.88);
    expect(hi).toBeLessThan(0.99);
    const [a, b] = bootstrapRatio([9, 10, 8], [10, 10, 10]);
    expect(a).toBeLessThanOrEqual(0.9);
    expect(b).toBeGreaterThanOrEqual(0.9);
  });
});
