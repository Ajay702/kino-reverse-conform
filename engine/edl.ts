// CMX3600 EDL writer: cuts, dissolves (D) and retimes (M2 lines). Unlinked
// segments are written as black (BL) events with a comment.
import type { Timeline } from "./types.ts";
import { cutList } from "./otio.ts";
import { tc } from "./timecode.ts";

export function toEdl(tl: Timeline): string {
  const fps = tl.fps;
  const lines = [`TITLE: ${tl.name}`, "FCM: NON-DROP FRAME", ""];
  let n = 0;
  let prev: { reel: string; srcOut: number } | null = null;
  for (const { seg, tIn, tOut, dissolve } of cutList(tl.segments)) {
    if (tOut <= tIn) continue;
    const reel = seg.clipId ? seg.clipId.slice(0, 8).padEnd(8) : "BL      ";
    const srcIn = seg.clipId ? Math.round(seg.srcIn + (tIn - seg.renderIn) * seg.speed) : 0;
    const srcOut = seg.clipId ? srcIn + Math.round((tOut - tIn) * seg.speed) : tOut - tIn;
    n++;
    const num = String(n).padStart(3, "0");
    const rec = `${tc(tIn, fps, 1)} ${tc(tOut, fps, 1)}`;
    if (dissolve > 0 && prev) {
      const half = Math.floor(dissolve / 2);
      const d = String(dissolve).padStart(3, "0");
      lines.push(`${num}  ${prev.reel} V     C        ${tc(prev.srcOut, fps)} ${tc(prev.srcOut, fps)} ${tc(tIn - half, fps, 1)} ${tc(tIn - half, fps, 1)}`);
      lines.push(`${num}  ${reel} V     D    ${d} ${tc(srcIn - half * seg.speed, fps)} ${tc(srcOut, fps)} ${tc(tIn - half, fps, 1)} ${tc(tOut, fps, 1)}`);
    } else {
      lines.push(`${num}  ${reel} V     C        ${tc(srcIn, fps)} ${tc(srcOut, fps)} ${rec}`);
    }
    if (seg.clipId && Math.abs(seg.speed - 1) > 1e-3) lines.push(`M2   ${reel}       ${(seg.speed * fps).toFixed(1).padStart(5, "0")}    ${tc(srcIn, fps)}`);
    if (seg.clipId) lines.push(`* FROM CLIP NAME: ${seg.clipId}`, `* CONFORM CONFIDENCE: ${seg.confidence?.toFixed(2) ?? "n/a"}`);
    else lines.push(`* UNMATCHED: ${seg.note ?? "no source in library"}`);
    lines.push("");
    prev = { reel, srcOut };
  }
  return lines.join("\n");
}
