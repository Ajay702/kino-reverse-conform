// Dissolve model: around a cut between two alignments A and B, test whether
// render frames are better explained by a blend (1-a)*A + a*B. A run of frames
// with a rising blend weight is a dissolve; its length comes from the slope.
import { srcFrame, type Scorer, type State } from "./align.ts";
import type { Fine } from "./image.ts";

export interface DissolveFit {
  start: number; // first render frame of the dissolve
  length: number;
}

function blendFit(r: Fine, a: Fine, b: Fine): { alpha: number; gain: number } {
  // least squares r ~ p*a + q*b on mean-removed cells
  const n = r.v.length;
  let mr = 0, ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { mr += r.v[i]; ma += a.v[i]; mb += b.v[i]; }
  mr /= n; ma /= n; mb /= n;
  let aa = 0, bb = 0, ab = 0, ra = 0, rb = 0, rr = 0;
  for (let i = 0; i < n; i++) {
    const x = a.v[i] - ma, y = b.v[i] - mb, z = r.v[i] - mr;
    aa += x * x; bb += y * y; ab += x * y; ra += z * x; rb += z * y; rr += z * z;
  }
  const det = aa * bb - ab * ab;
  if (det < 1e-6 || rr < 1e-6) return { alpha: NaN, gain: 0 };
  const p = (ra * bb - rb * ab) / det, q = (rb * aa - ra * ab) / det;
  const fit = p * ra + q * rb; // explained variance
  const single = Math.max(ra > 0 ? (ra * ra) / aa : 0, rb > 0 ? (rb * rb) / bb : 0);
  const alpha = p + q > 1e-6 ? q / (p + q) : NaN;
  return { alpha, gain: (fit - single) / rr };
}

export function detectDissolve(sc: Scorer, A: State, B: State, lo: number, hi: number): DissolveFit | null {
  const pts: { t: number; alpha: number }[] = [];
  for (let t = Math.max(lo, 0); t <= Math.min(hi, sc.render.length - 1); t++) {
    const fa = srcFrame(A, t), fb = srcFrame(B, t);
    if (fa < 0 || fb < 0 || fa >= sc.lib.clips[A.clip].frames || fb >= sc.lib.clips[B.clip].frames) continue;
    if (sc.flat[t]) continue;
    const { alpha, gain } = blendFit(sc.render[t], sc.source(A.clip, fa, A.crop), sc.source(B.clip, fb, B.crop));
    if (!Number.isNaN(alpha) && alpha > 0.04 && alpha < 0.96 && gain > 0.04) pts.push({ t, alpha });
  }
  if (pts.length < 3) return null;
  // longest run of consecutive frames with increasing alpha
  let bestRun: typeof pts = [], run: typeof pts = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], q = pts[i - 1];
    if (p.t === q.t + 1 && p.alpha > q.alpha - 0.05) run.push(p);
    else run = [p];
    if (run.length > bestRun.length) bestRun = [...run];
  }
  if (bestRun.length < 3) return null;
  // alpha(t) = (t - start + 1) / (D + 1): fit slope and intercept
  const n = bestRun.length;
  let st = 0, sa = 0, stt = 0, sta = 0;
  for (const p of bestRun) { st += p.t; sa += p.alpha; stt += p.t * p.t; sta += p.t * p.alpha; }
  const slope = (n * sta - st * sa) / (n * stt - st * st);
  if (!(slope > 0.02)) return null;
  const length = Math.max(2, Math.round(1 / slope - 1));
  const icpt = (sa - slope * st) / n;
  const start = Math.round((slope - icpt) / slope); // alpha = slope at t = start
  return { start, length };
}
