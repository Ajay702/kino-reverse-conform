import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import { Download, Pause, Play } from "lucide-react";
import { motion } from "motion/react";
import { Section } from "./Section";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Crop, Edit, Seg } from "@/types";
import { cn, pct, tc } from "@/lib/utils";

const SHORT: Record<string, string> = { mixed: "Mixed edit", reframe: "9:16 reframe", retime: "Speed changes", slugs: "Slugs and unknown stock" };

export function Demo({ edits }: { edits: Edit[] }) {
  const [id, setId] = useState(edits[0]?.id);
  const edit = edits.find((e) => e.id === id) ?? edits[0];
  if (!edit) return null;
  return (
    <Section
      id="demo"
      title="One render in, a timeline out"
      lead="Pick a test edit and press play. The engine only sees the rendered MP4 and the 32-clip library; the ground truth comes from the generator that made the edit. The bottom lane is the manual workaround, automated."
    >
      <Tabs value={edit.id} onValueChange={setId}>
        <TabsList>
          {edits.map((e) => (
            <TabsTrigger key={e.id} value={e.id}>
              {SHORT[e.family] ?? e.family}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <EditView key={edit.id} edit={edit} />
    </Section>
  );
}

const segAt = (segs: Seg[], f: number) => {
  // inside a dissolve, the later segment owns the frame once it dominates
  let hit: Seg | undefined;
  for (const s of segs) if (f >= s.renderIn && f < s.renderOut) {
    if (!hit) hit = s;
    else if (s.transitionIn > 0 && (f - s.renderIn + 1) / (s.transitionIn + 1) >= 0.5) hit = s;
  }
  return hit;
};

function EditView({ edit }: { edit: Edit }) {
  const video = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = video.current;
      if (v) setFrame(Math.min(edit.frames - 1, Math.floor(v.currentTime * edit.fps + 1e-3)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [edit]);

  const seek = useCallback((f: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = (Math.max(0, Math.min(edit.frames - 1, f)) + 0.5) / edit.fps;
  }, [edit]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play(); else v.pause();
  };

  const cur = segAt(edit.engine, frame);
  const truth = segAt(edit.truth, frame);
  const vertical = edit.height > edit.width;

  return (
    <div className="mt-6 rounded-lg border border-line bg-white">
      <div className="flex items-baseline justify-between border-b border-line px-5 py-3">
        <div className="text-[15px] font-medium">{edit.title}</div>
        <div className="text-[13px] text-muted">
          {edit.id} · {edit.width}x{edit.height} · {edit.kbps} kbit/s H.264 · {edit.truth.length} shots · {(edit.frames / edit.fps).toFixed(1)} s
        </div>
      </div>
      <div className="grid grid-cols-[1fr_340px] gap-6 p-5">
        <div>
          <div className="relative flex h-[240px] items-center justify-center overflow-hidden rounded-md bg-paper">
            <video
              ref={video}
              className={cn("h-full", vertical ? "w-auto" : "w-full object-contain")}
              muted
              playsInline
              preload="auto"
              onLoadedData={() => setReady(true)}
              onError={() => setFailed(true)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
            >
              {edit.videoWebm && <source src={edit.videoWebm} type="video/webm" />}
              <source src={edit.video} type="video/mp4" onError={() => setFailed(true)} />
            </video>
            {!ready && !failed && <div className="absolute text-sm text-muted">Loading render</div>}
            {failed && <div className="absolute text-sm text-miss">The render could not be loaded. Run npm run assets.</div>}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button size="sm" onClick={toggle} disabled={!ready} aria-label={playing ? "Pause" : "Play"}>
              {playing ? <Pause /> : <Play />} {playing ? "Pause" : "Play"}
            </Button>
            <span className="font-mono text-[13px] text-muted">
              frame {frame} · {tc(frame)}
            </span>
            <div className="ml-auto flex items-center gap-3 text-[13px]">
              <a href={edit.otio} download className="inline-flex items-center gap-1">
                <Download className="size-3.5" /> {edit.id}.otio
              </a>
              <a href={edit.edl} download className="inline-flex items-center gap-1">
                <Download className="size-3.5" /> {edit.id}.edl
              </a>
            </div>
          </div>
        </div>
        <Playhead seg={cur} truth={truth} />
      </div>
      <Lanes edit={edit} frame={frame} onSeek={seek} />
      <ShotTable edit={edit} frame={frame} onSeek={seek} />
    </div>
  );
}

export function CropThumb({ src, crop, className }: { src: string | null; crop?: Crop; className?: string }) {
  if (!src) return <div className={cn("flex aspect-[426/190] items-center justify-center rounded border border-dashed border-line text-[12px] text-faint", className)}>no source</div>;
  const full = !crop || (crop.w > 0.995 && crop.h > 0.995);
  return (
    <div className={cn("relative aspect-[426/190] overflow-hidden rounded bg-paper", className)}>
      <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
      {!full && crop && (
        <div
          className="absolute border border-white"
          style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`, boxShadow: "0 0 0 999px rgba(20,20,20,0.45)" }}
        />
      )}
    </div>
  );
}

function verdictText(s: Seg): { text: string; bad: boolean } {
  switch (s.verdict) {
    case "exact": return { text: "Matches the truth exactly", bad: false };
    case "close": return { text: `Matches the truth within ${s.offBy} frame${s.offBy === 1 ? "" : "s"}`, bad: false };
    case "unlinked-ok": return { text: "Correctly left unlinked", bad: false };
    case "wrong": return { text: `Wrong footage (${s.offBy} frames off)`, bad: true };
    case "false-link": return { text: "Linked, but the truth has no source here", bad: true };
    case "missed": return { text: "Missed: footage exists in the library", bad: true };
    default: return { text: "", bad: false };
  }
}

function Playhead({ seg, truth }: { seg?: Seg; truth?: Seg }) {
  if (!seg) return <div className="rounded-md border border-line p-4 text-sm text-muted">Press play or click the timeline.</div>;
  const v = verdictText(seg);
  return (
    <motion.div key={seg.i} initial={{ opacity: 0.4 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }} className="flex flex-col">
      <div className="text-[13px] text-muted">Matched source for the shot under the playhead</div>
      <CropThumb src={seg.sourceThumb} crop={seg.crop} className="mt-2" />
      {seg.clipId ? (
        <dl className="mt-3 grid grid-cols-[96px_1fr] gap-y-1 text-[14px]">
          <dt className="text-muted">Clip</dt>
          <dd className="font-mono">{seg.clipId}</dd>
          <dt className="text-muted">Source in</dt>
          <dd className="font-mono">{tc(Math.round(seg.srcIn))} <span className="text-faint">(frame {Math.round(seg.srcIn)})</span></dd>
          <dt className="text-muted">Speed</dt>
          <dd className="font-mono">{seg.speed.toFixed(2)}x</dd>
          <dt className="text-muted">Crop</dt>
          <dd className="font-mono">{seg.crop.w > 0.995 && seg.crop.h > 0.995 ? "full frame" : `${Math.round(seg.crop.w * 100)}% x ${Math.round(seg.crop.h * 100)}%`}</dd>
          <dt className="text-muted">Confidence</dt>
          <dd className="font-mono">{seg.confidence?.toFixed(2) ?? "–"}</dd>
        </dl>
      ) : (
        <p className="mt-3 text-[14px]">Left unlinked: {seg.note}</p>
      )}
      <div className={cn("mt-3 rounded-md px-3 py-2 text-[13px]", v.bad ? "bg-miss-soft text-miss" : "bg-paper text-ink")}>
        {v.text}
        {truth?.slug && <span className="text-muted"> · truth: inserted {truth.slug.replace("_", " ")}</span>}
      </div>
    </motion.div>
  );
}

function Lanes({ edit, frame, onSeek }: { edit: Edit; frame: number; onSeek: (f: number) => void }) {
  const click = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSeek(Math.floor(((e.clientX - r.left) / r.width) * edit.frames));
  };
  const lanes: { label: string; segs: Seg[]; strip?: [number, number][]; acc?: number }[] = [
    { label: "Ground truth", segs: edit.truth },
    { label: "Conform engine", segs: edit.engine, strip: edit.strips.engine, acc: edit.accuracy.engine },
    { label: "Workaround (B0)", segs: edit.b0, strip: edit.strips.b0, acc: edit.accuracy.b0 },
  ];
  return (
    <div className="border-t border-line px-5 py-4">
      <div className="relative">
        <div className="grid grid-cols-[132px_1fr_64px] items-center gap-x-3 gap-y-2">
          {lanes.map((l) => (
            <Lane key={l.label} {...l} frames={edit.frames} onClick={click} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 left-[144px] right-[76px]">
          <div className="absolute top-0 h-full w-px bg-ink" style={{ left: `${(frame / edit.frames) * 100}%` }} />
        </div>
      </div>
      <div className="mt-3 flex gap-5 pl-[144px] text-[12px] text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm border border-line bg-paper" /> linked shot</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm border border-dashed border-faint bg-white" /> left unlinked</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-miss" /> frames that disagree with the truth</span>
        <span className="ml-auto">Accuracy = share of frames linked to the right source frame (±1)</span>
      </div>
    </div>
  );
}

function Lane({ label, segs, strip, acc, frames, onClick }: { label: string; segs: Seg[]; strip?: [number, number][]; acc?: number; frames: number; onClick: (e: React.MouseEvent<HTMLDivElement>) => void }) {
  return (
    <>
      <div className="text-[13px] font-medium">{label}</div>
      <div className="relative h-[34px] cursor-pointer" onClick={onClick}>
        <div className="relative h-[26px]">
          {segs.map((s) => {
            const left = (Math.max(0, s.renderIn) / frames) * 100, width = ((s.renderOut - Math.max(0, s.renderIn)) / frames) * 100;
            const bad = s.verdict === "wrong" || s.verdict === "false-link" || s.verdict === "missed";
            return (
              <Tooltip key={s.i}>
                <TooltipTrigger asChild>
                  <div
                    className={cn(
                      "absolute top-0 h-full overflow-hidden rounded-[3px] border px-1 font-mono text-[11px] leading-[24px]",
                      s.clipId ? "border-[#cfcbc2] bg-paper text-ink" : "border-dashed border-faint bg-white text-faint",
                      bad && "border-miss",
                    )}
                    style={{ left: `${left}%`, width: `calc(${width}% - 1px)` }}
                  >
                    {width > 4.5 ? s.clipId ?? "none" : ""}
                    {s.transitionIn > 0 && <span className="absolute left-0 top-0 h-full w-[3px] bg-[#a9a499]" />}
                  </div>
                </TooltipTrigger>
                <TooltipContent>
                  <div className="font-mono text-[12px]">{tc(s.renderIn)} to {tc(s.renderOut)}</div>
                  <div className="mt-1">{s.clipId ? `${s.clipId} from frame ${Math.round(s.srcIn)}, ${s.speed.toFixed(2)}x` : `Unlinked${s.note ? `: ${s.note}` : ""}`}</div>
                  {s.transitionIn > 0 && <div className="text-muted">Dissolve in, {s.transitionIn} frames</div>}
                  {s.tags && <div className="text-muted">{s.tags.filter((t) => t !== "reencode").join(", ")}</div>}
                  {s.verdict && <div className="text-muted">{verdictText(s).text}</div>}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
        {strip && (
          <div className="absolute bottom-0 left-0 flex h-[4px] w-full overflow-hidden rounded-full bg-paper">
            {strip.map(([v, n], i) => (
              <div key={i} style={{ width: `${(n / frames) * 100}%` }} className={v ? "" : "bg-miss"} />
            ))}
          </div>
        )}
      </div>
      <div className="text-right font-mono text-[13px] text-muted">{acc !== undefined ? pct(acc) : ""}</div>
    </>
  );
}

function ShotTable({ edit, frame, onSeek }: { edit: Edit; frame: number; onSeek: (f: number) => void }) {
  const cur = segAt(edit.engine, frame);
  const rows = useMemo(() => edit.engine, [edit]);
  return (
    <div className="border-t border-line">
      <div className="px-5 pt-4 text-[15px] font-medium">Every shot the engine produced, checked against the truth</div>
      <div className="mt-3 max-h-[390px] overflow-auto">
        <table className="w-full text-left text-[14px]">
          <thead className="sticky top-0 z-10 bg-white text-[11px] uppercase tracking-wide text-faint">
            <tr className="border-b border-line">
              <th className="py-2 pl-5 font-medium">Render</th>
              <th className="py-2 font-medium">Render frame</th>
              <th className="py-2 font-medium">Matched source</th>
              <th className="py-2 font-medium">Clip, source in</th>
              <th className="py-2 font-medium">Speed</th>
              <th className="py-2 font-medium">Conf.</th>
              <th className="py-2 pr-5 font-medium">Check</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const v = verdictText(s);
              return (
                <tr
                  key={s.i}
                  onClick={() => onSeek(s.renderIn + (s.transitionIn ? Math.ceil(s.transitionIn / 2) : 0))}
                  className={cn("cursor-pointer border-b border-line/70 align-middle hover:bg-paper", cur?.i === s.i && "bg-accent-soft hover:bg-accent-soft")}
                >
                  <td className="py-2 pl-5 font-mono text-[12px] text-muted">
                    {tc(s.renderIn)}
                    <br />
                    {s.renderOut - s.renderIn} fr{s.transitionIn > 0 ? `, dissolve ${s.transitionIn}` : ""}
                  </td>
                  <td className="py-2 pr-3">
                    <img src={s.renderThumb} alt="" loading="lazy" className="h-[46px] w-auto rounded bg-paper" />
                  </td>
                  <td className="py-2 pr-3">
                    <CropThumb src={s.sourceThumb} crop={s.crop} className="w-[104px]" />
                  </td>
                  <td className="py-2 font-mono text-[13px]">{s.clipId ? `${s.clipId} @ ${tc(Math.round(s.srcIn))}` : <span className="text-faint">unlinked</span>}</td>
                  <td className="py-2 font-mono text-[13px]">{s.clipId ? `${s.speed.toFixed(2)}x` : ""}</td>
                  <td className="py-2 font-mono text-[13px]">{s.clipId ? s.confidence?.toFixed(2) : ""}</td>
                  <td className={cn("py-2 pr-5 text-[13px]", v.bad ? "text-miss" : "text-muted")}>{v.text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
