// Thin wrappers around the ffmpeg / ffprobe CLIs. Everything goes through raw
// pipes so the engine never depends on a native binding.
import { spawnSync } from "node:child_process";

const MAX_BUFFER = 3 * 1024 * 1024 * 1024;

export interface VideoInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
}

export function probe(path: string): VideoInfo {
  const r = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json", path],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`ffprobe failed for ${path}: ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  const s = j.streams[0];
  const [num, den] = String(s.r_frame_rate).split("/").map(Number);
  return { width: s.width, height: s.height, fps: num / (den || 1), duration: Number(j.format?.duration ?? 0) };
}

function run(args: string[], input?: Buffer): Buffer {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], {
    maxBuffer: MAX_BUFFER,
    input,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ffmpeg ${args.join(" ")}\n${r.stderr?.toString()}`);
  return r.stdout as Buffer;
}

export interface GrayFrames {
  w: number;
  h: number;
  n: number;
  data: Uint8Array; // n * w * h, row-major, one byte per pixel
}

/** Decode a whole video to small grayscale frames (area-averaged). */
export function decodeGray(path: string, w: number, h: number): GrayFrames {
  const out = run(["-i", path, "-an", "-vf", `scale=${w}:${h}:flags=area,format=gray`, "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
  const n = Math.floor(out.length / (w * h));
  return { w, h, n, data: new Uint8Array(out.buffer, out.byteOffset, n * w * h) };
}

/** Decode to packed RGB24 with an arbitrary filter chain. */
export function decodeRGB(path: string, vf: string, w: number, h: number, extraInput: string[] = []): { n: number; data: Uint8Array } {
  const out = run([...extraInput, "-i", path, "-an", "-vf", `${vf},format=rgb24`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const n = Math.floor(out.length / (w * h * 3));
  return { n, data: new Uint8Array(out.buffer, out.byteOffset, n * w * h * 3) };
}

/** Encode packed RGB24 frames to H.264 at a target bitrate (kbit/s). */
export function encodeRGB(frames: Uint8Array, w: number, h: number, fps: number, outPath: string, kbps: number): void {
  run(
    [
      "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-r", String(fps), "-i", "-",
      "-c:v", "libx264", "-preset", "medium", "-b:v", `${kbps}k`, "-maxrate", `${Math.round(kbps * 1.5)}k`, "-bufsize", `${kbps * 2}k`,
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath,
    ],
    Buffer.from(frames.buffer, frames.byteOffset, frames.byteLength),
  );
}

export function ffmpeg(args: string[], input?: Buffer): Buffer {
  return run(args, input);
}
