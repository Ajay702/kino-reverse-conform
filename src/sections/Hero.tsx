import type { Summary } from "@/types";
import { pct } from "@/lib/utils";

function Stat({ value, label, note }: { value: string; label: string; note: string }) {
  return (
    <div className="rounded-lg border border-line bg-white p-5">
      <div className="font-mono text-[30px] font-medium leading-none tracking-tight">{value}</div>
      <div className="mt-3 text-[15px] leading-snug">{label}</div>
      <div className="mt-2 text-[13px] text-faint">{note}</div>
    </div>
  );
}

export function Hero({ summary }: { summary: Summary }) {
  const e = summary.engine, b = summary.b0;
  const ci = (r: { ci: [number, number] }) => `95% CI ${pct(r.ci[0])} to ${pct(r.ci[1])}`;
  return (
    <section className="pt-16">
      <h1 className="max-w-[860px] text-[40px] font-semibold leading-[1.15] tracking-[-0.02em]">
        Turn a finished video back into an editable timeline on the original footage
      </h1>
      <p className="mt-5 max-w-[760px] text-[17px] text-muted">
        Often the editor only has the export: a client MP4, a Descript render, an old delivery whose project is gone. This engine matches every
        frame of the render back to the footage library and rebuilds the edit with clip, in-point, speed, crop and dissolves, as OpenTimelineIO
        and EDL. Shots it cannot find in the library are flagged, not guessed.
      </p>
      <div className="mt-10 grid grid-cols-3 gap-4">
        <Stat
          value={pct(e.frameAccuracyMatched.rate)}
          label="of render frames linked to the right source frame (within 1 frame)"
          note={`${summary.headline.edits} held-out test edits, ${ci(e.frameAccuracyMatched)}`}
        />
        <Stat
          value={pct(b.frameAccuracyMatched.rate)}
          label="with today's workaround automated: scene detection, then match frame per shot"
          note={`same edits, ${ci(b.frameAccuracyMatched)}`}
        />
        <Stat
          value={`${e.slugsLeftUnlinked.n - e.slugsLeftUnlinked.k} of ${e.slugsLeftUnlinked.n}`}
          label="title cards, black slugs, graphics and unknown stock linked by mistake"
          note={`the workaround linked ${b.slugsLeftUnlinked.n - b.slugsLeftUnlinked.k} of ${b.slugsLeftUnlinked.n}`}
        />
      </div>
      <p className="mt-6 text-[13px] text-faint">Unofficial demo for Kino, built from public information. All numbers below are measured, with the misses shown.</p>
    </section>
  );
}
