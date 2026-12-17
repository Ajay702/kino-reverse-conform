// Footage library: every clip decoded once to 160x72 grayscale and cached.
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { decodeGray } from "./ffmpeg.ts";
import { integral } from "./image.ts";
import type { LibraryClip, LibraryManifest } from "./types.ts";

export const THUMB_W = 160;
export const THUMB_H = 72;

export interface Library {
  manifest: LibraryManifest;
  clips: LibraryClip[];
  /** Offset (in frames) of each clip inside `pixels`. */
  start: number[];
  pixels: Uint8Array;
  w: number;
  h: number;
  /** Source pixel aspect (width / height). */
  aspect: number;
  totalFrames: number;
}

export function loadLibrary(manifestPath: string, cacheDir = "data/cache"): Library {
  const manifest: LibraryManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const clips = manifest.clips;
  const total = clips.reduce((s, c) => s + c.frames, 0);
  mkdirSync(cacheDir, { recursive: true });
  const cache = `${cacheDir}/library-${THUMB_W}x${THUMB_H}-${total}.bin`;
  const px = THUMB_W * THUMB_H;
  let pixels: Uint8Array;
  if (existsSync(cache) && statSync(cache).size === total * px) {
    const b = readFileSync(cache);
    pixels = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  } else {
    pixels = new Uint8Array(total * px);
    let o = 0;
    for (const c of clips) {
      const g = decodeGray(c.file, THUMB_W, THUMB_H);
      if (g.n !== c.frames) throw new Error(`${c.id}: decoded ${g.n} frames, manifest says ${c.frames}`);
      pixels.set(g.data, o * px);
      o += c.frames;
    }
    writeFileSync(cache, pixels);
  }
  const start: number[] = [];
  let o = 0;
  for (const c of clips) { start.push(o); o += c.frames; }
  return { manifest, clips, start, pixels, w: THUMB_W, h: THUMB_H, aspect: manifest.width / manifest.height, totalFrames: total };
}

/** Bounded cache of summed-area tables for library frames. */
export class IntegralCache {
  private map = new Map<number, Int32Array>();
  private lib: Library;
  private limit: number;
  constructor(lib: Library, limit = 6000) {
    this.lib = lib;
    this.limit = limit;
  }
  get(clip: number, frame: number): Int32Array {
    const key = this.lib.start[clip] + frame;
    let ii = this.map.get(key);
    if (!ii) {
      if (this.map.size >= this.limit) this.map.clear();
      ii = integral(this.lib.pixels, key * this.lib.w * this.lib.h, this.lib.w, this.lib.h);
      this.map.set(key, ii);
    }
    return ii;
  }
}
