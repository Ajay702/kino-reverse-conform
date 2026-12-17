import { Section } from "./Section";
import type { Summary } from "@/types";
import { tc } from "@/lib/utils";

const REASON: Record<string, string> = {
  short: "Very short shots (under a second) with little to lock onto",
  stacked: "Crop and speed change stacked on the same shot",
  "falsely linked": "Linked to footage when the truth was a slug or unknown stock",
  other: "Other: mostly near-static shots at low bitrate",
};

export function Misses({ summary }: { summary: Summary }) {
  const ex = summary.missExamples.slice(0, 6);
  return (
    <Section
      id="misses"
      title="Where it still gets shots wrong"
      lead={`${summary.missCount} of ${summary.engine.segmentsIdentified.n} test shots were not fully right. These are the real failures from the held-out run, not picked examples.`}
    >
      <div className="grid grid-cols-[300px_1fr] gap-10">
        <div>
          <div className="text-[15px] font-medium">What the misses have in common</div>
          <ul className="mt-3 space-y-3">
            {summary.missReasons
              .slice()
              .sort((a, b) => b.count - a.count)
              .map((r) => (
                <li key={r.reason} className="flex gap-3 text-[14px]">
                  <span className="w-6 shrink-0 text-right font-mono">{r.count}</span>
                  <span className="text-muted">{REASON[r.reason] ?? r.reason}</span>
                </li>
              ))}
          </ul>
        </div>
        {ex.length === 0 ? (
          <div className="rounded-lg border border-line p-6 text-muted">No misses in this run.</div>
        ) : (
          <div className="grid grid-cols-3 gap-4">
            {ex.map((m, i) => (
              <figure key={i} className="rounded-lg border border-line bg-white p-3">
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <img src={m.renderThumb} alt="" className="aspect-[426/190] w-full rounded bg-paper object-contain" loading="lazy" />
                    <div className="mt-1 text-[11px] text-faint">render</div>
                  </div>
                  <div>
                    {m.truthThumb ? (
                      <img src={m.truthThumb} alt="" className="aspect-[426/190] w-full rounded bg-paper object-cover" loading="lazy" />
                    ) : (
                      <div className="flex aspect-[426/190] items-center justify-center rounded border border-dashed border-line text-[11px] text-faint">no source</div>
                    )}
                    <div className="mt-1 text-[11px] text-faint">true source</div>
                  </div>
                </div>
                <figcaption className="mt-2 text-[13px] leading-snug">
                  <div className="font-mono text-[12px] text-muted">
                    {m.edit} · {tc(m.renderIn)} · {m.renderOut - m.renderIn} fr
                  </div>
                  <div className="mt-1">{m.tags.filter((t) => t !== "reencode").join(", ") || "plain re-encode"}</div>
                  <div className="text-miss">Engine: {m.predicted}</div>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}
