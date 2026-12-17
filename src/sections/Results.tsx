import { Section } from "./Section";
import type { MethodSummary, Rate, Summary } from "@/types";
import { cn, pct } from "@/lib/utils";

const FAMILY: Record<string, string> = {
  reencode: "Re-encode and rescale",
  grade: "Colour grades",
  captions: "Burned-in captions",
  crop: "Crops and punch-ins",
  reframe: "Reframes (9:16, 4:3)",
  retime: "Speed changes",
  dissolve: "Dissolves",
  slugs: "Slugs and unknown stock",
  mixed: "All of the above at once",
};

const ci = (r: Rate) => `${pct(r.ci[0])} to ${pct(r.ci[1])}`;

function Row({ label, hint, e, b, better }: { label: string; hint?: string; e: string; b: string; better?: boolean }) {
  return (
    <tr className="border-b border-line/70">
      <td className="py-2.5 pr-4">
        <div>{label}</div>
        {hint && <div className="text-[13px] text-faint">{hint}</div>}
      </td>
      <td className={cn("py-2.5 pr-4 font-mono text-[14px]", better && "font-medium")}>{e}</td>
      <td className="py-2.5 font-mono text-[14px] text-muted">{b}</td>
    </tr>
  );
}

export function Results({ summary }: { summary: Summary }) {
  const e: MethodSummary = summary.engine, b: MethodSummary = summary.b0;
  const n = summary.headline.edits;
  return (
    <Section
      id="results"
      title={`Measured on ${n} held-out edits the engine never saw during tuning`}
      lead={
        <>
          {n} edits ({summary.headline.frames.toLocaleString()} frames) generated from Tears of Steel with exact ground truth, scored frame by frame.
          Brackets are 95% intervals from a bootstrap over edits. B0 is the obvious workaround: shot detection plus a perceptual hash of each shot's middle frame, speed assumed 1.0.
        </>
      }
    >
      <div className="grid grid-cols-[1fr_1fr] gap-10">
        <div>
          <table className="w-full text-left text-[15px]">
            <thead className="text-[11px] uppercase tracking-wide text-faint">
              <tr className="border-b border-line">
                <th className="py-2 font-medium">Metric</th>
                <th className="py-2 font-medium">Engine</th>
                <th className="py-2 font-medium">B0</th>
              </tr>
            </thead>
            <tbody>
              <Row label="Frames linked to the right source frame" hint={`±1 frame · engine ${ci(e.frameAccuracyMatched)}`} e={pct(e.frameAccuracyMatched.rate)} b={pct(b.frameAccuracyMatched.rate)} better />
              <Row label="Shots identified" hint="right footage on most of the shot" e={`${e.segmentsIdentified.k} / ${e.segmentsIdentified.n}`} b={`${b.segmentsIdentified.k} / ${b.segmentsIdentified.n}`} better />
              <Row label="Cut points found" hint="boundary F1, ±1 frame" e={e.boundaries.f1.toFixed(3)} b={b.boundaries.f1.toFixed(3)} better />
              <Row label="Source in-point error" hint="median / 95th percentile, frames" e={`${e.inPointError.median ?? "–"} / ${e.inPointError.p95 ?? "–"}`} b={`${b.inPointError.median ?? "–"} / ${b.inPointError.p95 ?? "–"}`} better />
              <Row label="Speed error" hint="median / 95th percentile" e={`${fmt(e.speedError.median)} / ${fmt(e.speedError.p95)}`} b="not estimated" />
              <Row label="Slugs and stock left unlinked" hint="footage that is not in the library" e={`${e.slugsLeftUnlinked.k} / ${e.slugsLeftUnlinked.n}`} b={`${b.slugsLeftUnlinked.k} / ${b.slugsLeftUnlinked.n}`} />
              <Row label="Unlinked frames that were really unlinkable" hint="precision of the unmatched flag" e={pct(e.unmatchedFlagPrecision.rate)} b={pct(b.unmatchedFlagPrecision.rate)} />
              <Row label="Time per minute of render" hint="laptop CPU, 5 edits in parallel, library index cached" e={`${e.secondsPerRenderMinute.toFixed(0)} s`} b={`${b.secondsPerRenderMinute.toFixed(0)} s`} />
            </tbody>
          </table>
        </div>
        <div>
          <div className="text-[15px] font-medium">Frame accuracy by kind of edit</div>
          <div className="mt-1 text-[13px] text-muted">7 edits each. Dark bar: engine. Light bar: B0.</div>
          <div className="mt-4 space-y-3">
            {summary.byFamily.map((f) => (
              <div key={f.family}>
                <div className="flex justify-between text-[14px]">
                  <span>{FAMILY[f.family] ?? f.family}</span>
                  <span className="font-mono text-[13px]">
                    {pct(f.engine.rate)} <span className="text-faint">vs {pct(f.b0.rate, 0)}</span>
                  </span>
                </div>
                <div className="mt-1 space-y-[3px]">
                  <Bar rate={f.engine.rate} ci={f.engine.ci} dark />
                  <Bar rate={f.b0.rate} ci={f.b0.ci} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

const fmt = (x: number | null) => (x == null ? "–" : x.toFixed(3));

function Bar({ rate, ci, dark }: { rate: number; ci: [number, number]; dark?: boolean }) {
  return (
    <div className="relative h-[6px] rounded-full bg-paper">
      <div className={cn("absolute inset-y-0 left-0 rounded-full", dark ? "bg-ink" : "bg-[#cfcbc2]")} style={{ width: `${rate * 100}%` }} />
      {dark && <div className="absolute -top-[2px] h-[10px] border-x border-ink/40" style={{ left: `${ci[0] * 100}%`, width: `${Math.max(0.3, (ci[1] - ci[0]) * 100)}%` }} />}
    </div>
  );
}
