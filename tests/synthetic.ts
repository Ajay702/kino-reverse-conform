// A tiny synthetic library (moving textured frames) for engine unit tests,
// so they run without ffmpeg or downloaded data.
import type { Library } from "../engine/library.ts";
import { Rng } from "../engine/rng.ts";

export const W = 160, H = 72;

/** Frame f of clip c: a few drifting blobs plus a gradient, distinct per clip and per frame. */
export function texture(c: number, f: number): Uint8Array {
  const rng = new Rng(1000 + c);
  const blobs = Array.from({ length: 12 }, () => ({ x: rng.range(0, W), y: rng.range(0, H), r: rng.range(4, 14), a: rng.range(-90, 90), vx: rng.range(-4, 4), vy: rng.range(-2, 2) }));
  const img = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let v = 110 + 30 * Math.sin((x + c * 13) / 23) + 20 * Math.cos((y - c * 7) / 11);
      for (const b of blobs) {
        const dx = x - (b.x + b.vx * f), dy = y - (b.y + b.vy * f);
        v += b.a * Math.exp(-(dx * dx + dy * dy) / (2 * b.r * b.r));
      }
      img[y * W + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  return img;
}

export function syntheticLibrary(clips = 4, frames = 120): Library {
  const pixels = new Uint8Array(clips * frames * W * H);
  const start: number[] = [];
  for (let c = 0; c < clips; c++) {
    start.push(c * frames);
    for (let f = 0; f < frames; f++) pixels.set(texture(c, f), (c * frames + f) * W * H);
  }
  const cl = Array.from({ length: clips }, (_, c) => ({ id: `S${c}`, file: `S${c}.mp4`, filmStart: c * 10000, frames }));
  return { manifest: { fps: 24, width: 426, height: 190, clips: cl }, clips: cl, start, pixels, w: W, h: H, aspect: 426 / 190, totalFrames: clips * frames };
}
