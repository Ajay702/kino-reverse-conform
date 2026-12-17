// One-off: per-second brightness / contrast of the film, to choose clip ranges.
import { decodeGray } from "../engine/ffmpeg.ts";
const g = decodeGray(process.argv[2], 64, 28);
const px = g.w * g.h;
console.log("frames", g.n);
for (let s = 0; s * 24 < g.n; s += 5) {
  let m = 0, v = 0, cnt = 0;
  for (let f = s * 24; f < Math.min(g.n, (s + 5) * 24); f++) {
    let sm = 0, sq = 0;
    for (let i = 0; i < px; i++) { const x = g.data[f * px + i]; sm += x; sq += x * x; }
    const mean = sm / px; m += mean; v += Math.sqrt(sq / px - mean * mean); cnt++;
  }
  process.stdout.write(`${s}s:${(m / cnt).toFixed(0)}/${(v / cnt).toFixed(0)}  `);
}
console.log();
