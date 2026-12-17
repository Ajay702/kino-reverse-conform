import { Section } from "./Section";

const STEPS: { title: string; body: string }[] = [
  { title: "Index the library once", body: "Every 4th frame of every clip is reduced to small brightness grids, computed from summed-area tables for many crop windows (full frame, punch-ins, 9:16 and 4:3 slices). The index is cached to disk." },
  { title: "Find candidate matches", body: "Each sampled render frame is searched against the index, ignoring the bottom fifth where captions usually sit. Normalised grids make grades and re-encodes mostly disappear." },
  { title: "Vote for straight lines", body: "A true shot is a straight line in (render frame, source frame) space whose slope is the speed. A windowed Hough vote over clip, speed and offset turns scattered matches into shot candidates." },
  { title: "Pick the cut sequence", body: "Viterbi over the candidates picks one source per frame with a cost for each cut, first on coarse grids, then again after each candidate's crop, speed and in-point are refined on finer grids." },
  { title: "Check and explain", body: "Dissolves are fitted as a blend of two sources. Each shot gets a confidence from fit quality, how distinctive the match is and a detail check. Anything below the bar is left unlinked with a reason." },
  { title: "Write the timeline", body: "Shots become OTIO clips (LinearTimeWarp for speed, crop in metadata, Transition for dissolves, Gap with a marker for unlinked parts) and a CMX3600 EDL with M2 speed lines." },
];

export function HowItWorks() {
  return (
    <Section
      id="how"
      title="How it works, and how it would plug into Kino"
      lead="About 1,800 lines of TypeScript in engine/, no model calls and no GPU. It only needs ffmpeg to decode frames."
    >
      <ol className="grid grid-cols-3 gap-x-8 gap-y-6">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <div className="font-mono text-[13px] text-faint">{String(i + 1).padStart(2, "0")}</div>
            <div className="mt-1 font-medium">{s.title}</div>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">{s.body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-12 grid grid-cols-2 gap-8">
        <div>
          <div className="font-medium">One tool for the editing agent</div>
          <p className="mt-1 text-[14px] text-muted">
            Kino already rebuilds timelines from Premiere, Resolve and FCP projects. This covers the case with no project file: a client sends the final export, and the
            agent gets an editable timeline back on footage that is already in the library.
          </p>
        </div>
        <pre className="overflow-x-auto rounded-lg border border-line bg-paper p-4 font-mono text-[13px] leading-relaxed text-ink">{`conform(render: "final_v3.mp4", library: "project/media")
  -> timeline.otio   clips, in-points, speed, crop
     timeline.edl    for Premiere, Resolve, Avid
     report.json     confidence and unlinked gaps

$ node tools/conform-cli.ts final_v3.mp4 --library media/manifest.json`}</pre>
      </div>
    </Section>
  );
}
