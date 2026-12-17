import { describe, it, expect } from "vitest";
import { integral, cells, normalize, fineDescriptor, ncc, gridFor } from "../engine/image.ts";
import { texture, W, H } from "./synthetic.ts";

describe("summed-area descriptors", () => {
  it("integral image gives exact box sums", () => {
    const img = texture(0, 0);
    const ii = integral(img, 0, W, H);
    let s = 0;
    for (let y = 10; y < 30; y++) for (let x = 20; x < 50; x++) s += img[y * W + x];
    const W1 = W + 1;
    expect(ii[30 * W1 + 50] - ii[10 * W1 + 50] - ii[30 * W1 + 20] + ii[10 * W1 + 20]).toBe(s);
  });

  it("normalised correlation ignores brightness and contrast changes (a grade)", () => {
    const img = texture(1, 3);
    const graded = img.map((v) => Math.min(255, Math.round(v * 0.7 + 40)));
    const [gx, gy] = gridFor(426 / 190, 240);
    const a = fineDescriptor(integral(img, 0, W, H), W, H, { x: 0, y: 0, w: 1, h: 1 }, gx, gy);
    const b = fineDescriptor(integral(graded, 0, W, H), W, H, { x: 0, y: 0, w: 1, h: 1 }, gx, gy);
    expect(ncc(a, b)).toBeGreaterThan(0.995);
  });

  it("a crop window of the source matches the cropped-and-scaled frame", () => {
    const img = texture(2, 5);
    // crop x 40..120, y 10..46 then scale up 2x by pixel repetition
    const cw = 80, ch = 36;
    const up = new Uint8Array(cw * 2 * ch * 2);
    for (let y = 0; y < ch * 2; y++) for (let x = 0; x < cw * 2; x++) up[y * cw * 2 + x] = img[(10 + (y >> 1)) * W + 40 + (x >> 1)];
    const [gx, gy] = gridFor(cw / ch, 240);
    const r = fineDescriptor(integral(up, 0, cw * 2, ch * 2), cw * 2, ch * 2, { x: 0, y: 0, w: 1, h: 1 }, gx, gy);
    const right = fineDescriptor(integral(img, 0, W, H), W, H, { x: 40 / W, y: 10 / H, w: cw / W, h: ch / H }, gx, gy);
    const wrong = fineDescriptor(integral(img, 0, W, H), W, H, { x: 0, y: 30 / H, w: cw / W, h: ch / H }, gx, gy);
    expect(ncc(r, right)).toBeGreaterThan(0.99);
    expect(ncc(r, wrong)).toBeLessThan(0.8);
  });

  it("normalize returns unit-norm, zero-mean vectors", () => {
    const v = new Float32Array([1, 2, 3, 4, 5, 6]);
    normalize(v, 0, 6);
    expect(v.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 5);
    expect(v.reduce((a, b) => a + b * b, 0)).toBeCloseTo(1, 5);
    const c = new Float32Array(4);
    cells(integral(texture(0, 0), 0, W, H), W, H, { x: 0, y: 0, w: 1, h: 1 }, 2, 2, 1, c);
    expect(c.every((x) => x > 0 && x < 256)).toBe(true);
  });
});
