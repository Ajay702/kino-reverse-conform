import { describe, it, expect } from "vitest";
import { houghCandidates } from "../engine/hough.ts";
import type { Hit } from "../engine/retrieve.ts";

function hitsFor(lines: { clip: number; s: number; b: number; t0: number; t1: number }[], noise: Hit[][] = []): Hit[][] {
  const out: Hit[][] = [];
  for (let t = 0; t < 200; t += 2) {
    const hs: Hit[] = [];
    for (const l of lines) if (t >= l.t0 && t < l.t1) hs.push({ t, clip: l.clip, frame: Math.round((l.s * t + l.b) / 4) * 4 + 2, hyp: 0, score: 0.95 });
    out.push([...hs, ...(noise[t / 2] ?? [])]);
  }
  return out;
}

describe("Hough voting over (clip, speed, offset)", () => {
  it("recovers a normal-speed shot and a retimed shot", () => {
    const c = houghCandidates(hitsFor([{ clip: 0, s: 1, b: 100, t0: 0, t1: 100 }, { clip: 1, s: 1.5, b: -40, t0: 100, t1: 200 }]), 0.5, 50);
    const a = c.find((x) => x.clip === 0)!, b = c.find((x) => x.clip === 1)!;
    expect(Math.abs(a.s - 1)).toBeLessThan(0.03);
    expect(Math.abs(a.s * 50 + a.b - 150)).toBeLessThan(4);
    expect(Math.abs(b.s - 1.5)).toBeLessThan(0.05);
    expect(Math.abs(b.s * 150 + b.b - 185)).toBeLessThan(4);
  });

  it("finds a 6-frame shot between two long ones", () => {
    const c = houghCandidates(hitsFor([{ clip: 0, s: 1, b: 10, t0: 0, t1: 96 }, { clip: 2, s: 1, b: 300, t0: 96, t1: 102 }, { clip: 1, s: 1, b: 0, t0: 102, t1: 200 }]), 0.5, 50);
    expect(c.some((x) => x.clip === 2 && Math.abs(x.s * 98 + x.b - 398) < 4)).toBe(true);
  });

  it("is not swamped by a static shot that matches many source frames", () => {
    // static shot: every probe hits clip 3 at many offsets
    const noise: Hit[][] = Array.from({ length: 100 }, (_, i) => Array.from({ length: 10 }, (_, k) => ({ t: i * 2, clip: 3, frame: 40 + k * 8, hyp: 0, score: 0.96 })));
    for (let i = 60; i < 64; i++) noise[i] = noise[i].map((h) => ({ ...h, score: 0.7 }));
    const c = houghCandidates(hitsFor([{ clip: 4, s: 1, b: 500, t0: 120, t1: 128 }], noise), 0.5, 200);
    expect(c.some((x) => x.clip === 4)).toBe(true);
  });
});
