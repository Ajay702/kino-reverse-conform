import { describe, it, expect } from "vitest";
import { syntheticLibrary, texture, W, H } from "./synthetic.ts";
import { IntegralCache } from "../engine/library.ts";
import { integral, fineDescriptor, gridFor, type Fine } from "../engine/image.ts";
import { Scorer, srcFrame, type State } from "../engine/align.ts";
import { refineCrop, refineLine } from "../engine/refine.ts";
import { detectDissolve } from "../engine/dissolve.ts";
import { cropHypotheses } from "../engine/hypotheses.ts";

const lib = syntheticLibrary(3, 140);
const [gx, gy] = gridFor(426 / 190, 240);

/** Build render descriptors from a list of (clip, frame, crop) or blends. */
function render(frames: ((x: number, y: number) => number)[], rw = W, rh = H): Fine[] {
  return frames.map((pix) => {
    const img = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) img[y * rw + x] = Math.max(0, Math.min(255, Math.round(pix(x, y))));
    return fineDescriptor(integral(img, 0, rw, rh), rw, rh, { x: 0, y: 0, w: 1, h: 1 }, gx, gy);
  });
}
const src = (c: number, f: number) => { const t = texture(c, f); return (x: number, y: number) => t[Math.min(H - 1, Math.floor(y)) * W + Math.min(W - 1, Math.floor(x))]; };

describe("alignment refinement", () => {
  it("snaps speed and in-point exactly for a retimed shot", () => {
    // render frames t=0..39 show clip 1 at f = 20 + round(1.37 t), graded
    const speed = 1.37;
    const fr = Array.from({ length: 40 }, (_, t) => { const s = src(1, 20 + Math.round(t * speed)); return (x: number, y: number) => s(x, y) * 0.8 + 20; });
    const sc = new Scorer(lib, new IntegralCache(lib), render(fr), gx, gy);
    const st: State = { clip: 1, s: 1.33, b: 22, crop: { x: 0, y: 0, w: 1, h: 1 }, tLo: 0, tHi: 39, origin: "hough" };
    const line = refineLine(sc, st, 0, 40);
    const exact = { ...st, s: line.s, b: line.b };
    let ok = 0;
    for (let t = 0; t < 40; t++) if (srcFrame(exact, t) === 20 + Math.round(t * speed)) ok++;
    expect(ok).toBeGreaterThanOrEqual(38);
    expect(Math.abs(line.s - speed)).toBeLessThan(0.02);
  });

  it("recovers a crop window from a nearby hypothesis", () => {
    const crop = { x: 0.21, y: 0.12, w: 0.7, h: 0.7 };
    const fr = Array.from({ length: 12 }, (_, t) => { const s = src(0, 30 + t); return (x: number, y: number) => s(crop.x * W + (x * crop.w * W) / W, crop.y * H + (y * crop.h * H) / H); });
    const sc = new Scorer(lib, new IntegralCache(lib), render(fr), gx, gy);
    const hyps = cropHypotheses(426 / 190, 426 / 190);
    const near = hyps.reduce((a, h) => (Math.abs(h.x - crop.x) + Math.abs(h.w - crop.w) < Math.abs(a.x - crop.x) + Math.abs(a.w - crop.w) ? h : a));
    const st: State = { clip: 0, s: 1, b: 30, crop: near, tLo: 0, tHi: 11, origin: "hough" };
    const c = refineCrop(sc, st, 0, 12);
    expect(Math.abs(c.x - crop.x)).toBeLessThan(0.02);
    expect(Math.abs(c.w - crop.w)).toBeLessThan(0.03);
  });

  it("detects a dissolve and measures its length", () => {
    // A: clip 0 from frame 10, B: clip 2 from frame 50, 12-frame dissolve starting at t=30
    const D = 12, start = 30;
    const fr = Array.from({ length: 70 }, (_, t) => {
      const a = src(0, 10 + t), b = src(2, 50 + (t - start));
      if (t < start) return a;
      if (t >= start + D) return b;
      const al = (t - start + 1) / (D + 1);
      return (x: number, y: number) => a(x, y) * (1 - al) + b(x, y) * al;
    });
    const sc = new Scorer(lib, new IntegralCache(lib), render(fr), gx, gy);
    const A: State = { clip: 0, s: 1, b: 10, crop: { x: 0, y: 0, w: 1, h: 1 }, tLo: 0, tHi: 69, origin: "refined" };
    const B: State = { clip: 2, s: 1, b: 50 - start, crop: { x: 0, y: 0, w: 1, h: 1 }, tLo: 0, tHi: 69, origin: "refined" };
    const fit = detectDissolve(sc, A, B, 20, 50)!;
    expect(fit).not.toBeNull();
    expect(Math.abs(fit.start - start)).toBeLessThanOrEqual(1);
    expect(Math.abs(fit.length - D)).toBeLessThanOrEqual(1);
  });

  it("crop hypotheses cover every 9:16 reframe position", () => {
    const hyps = cropHypotheses(108 / 192, 426 / 190);
    for (let x = 0; x <= 0.75; x += 0.01) {
      const best = Math.min(...hyps.filter((h) => h.h === 1).map((h) => Math.abs(h.x - x)));
      expect(best).toBeLessThanOrEqual(0.1 * hyps[0].w + 1e-9);
    }
  });
});
