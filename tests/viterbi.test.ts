import { describe, it, expect } from "vitest";
import { viterbi, runs } from "../engine/viterbi.ts";

describe("joint segmentation", () => {
  const T = 40;
  const row = (f: (t: number) => number) => Float32Array.from({ length: T }, (_, t) => f(t));

  it("cuts where the best alignment changes and pays a penalty per cut", () => {
    const a = row((t) => (t < 20 ? 0.3 : -0.4));
    const b = row((t) => (t >= 20 ? 0.3 : -0.4));
    const labels = viterbi([a, b], new Float32Array(T), 1);
    expect(runs(labels).map((r) => [r.label, r.start, r.end])).toEqual([[0, 0, 20], [1, 20, 40]]);
  });

  it("does not flicker on a single noisy frame", () => {
    const a = row(() => 0.2);
    const b = row((t) => (t === 10 ? 0.3 : -0.5));
    const labels = viterbi([a, b], new Float32Array(T), 1);
    expect(runs(labels)).toHaveLength(1);
  });

  it("leaves frames unmatched when no state beats the threshold", () => {
    const a = row((t) => (t < 30 ? 0.3 : -0.3));
    const labels = viterbi([a], new Float32Array(T), 0.5);
    expect(runs(labels).map((r) => r.label)).toEqual([0, -1]);
  });

  it("respects states that are only valid for part of the render", () => {
    const a = row((t) => (t < 25 ? 0.3 : NaN));
    const b = row((t) => (t >= 15 ? 0.25 : NaN));
    const labels = viterbi([a, b], new Float32Array(T), 1);
    expect(labels[0]).toBe(0);
    expect(labels[T - 1]).toBe(1);
  });
});
