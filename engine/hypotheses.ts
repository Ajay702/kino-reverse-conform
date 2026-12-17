// Crop hypotheses: which window of a source frame could have become the render
// frame. Derived only from the render's aspect ratio; the engine never sees how
// an edit was made.
import type { Crop } from "./types.ts";

export function cropHypotheses(renderAspect: number, sourceAspect: number): Crop[] {
  const ratio = renderAspect / sourceAspect;
  const native = Math.abs(Math.log(ratio)) < 0.04;
  const zooms = native ? [1, 0.86, 0.74, 0.63] : [1, 0.88, 0.76];
  const out: Crop[] = [];
  for (const z of zooms) {
    // window height fraction z; width follows the render aspect
    let h = z, w = z * ratio;
    if (w > 1) { w = 1; h = 1 / ratio; }
    // positions every 20% of the window size, so the worst misalignment is 10%
    const nx = Math.max(1, Math.ceil((1 - w) / (0.2 * w) - 1e-9) + 1);
    const ny = Math.max(1, Math.ceil((1 - h) / (0.2 * h) - 1e-9) + 1);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const x = nx === 1 ? (1 - w) / 2 : ((1 - w) * i) / (nx - 1);
        const y = ny === 1 ? (1 - h) / 2 : ((1 - h) * j) / (ny - 1);
        out.push({ x, y, w, h });
      }
  }
  return out;
}
