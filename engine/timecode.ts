export function tc(frames: number, fps: number, hourOffset = 0): string {
  const f = Math.max(0, Math.round(frames));
  const ff = f % fps;
  const s = Math.floor(f / fps);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600) + hourOffset)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(ff)}`;
}
