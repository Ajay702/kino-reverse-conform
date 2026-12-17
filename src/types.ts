export interface Crop { x: number; y: number; w: number; h: number }
export type Verdict = "exact" | "close" | "wrong" | "unlinked-ok" | "false-link" | "missed" | null;
export interface Seg {
  i: number;
  kind: "truth" | "engine" | "b0";
  renderIn: number;
  renderOut: number;
  clipId: string | null;
  srcIn: number;
  speed: number;
  crop: Crop;
  transitionIn: number;
  confidence: number | null;
  note: string | null;
  tags: string[] | null;
  slug: string | null;
  renderThumb: string;
  sourceThumb: string | null;
  verdict: Verdict;
  offBy: number | null;
}
export interface Edit {
  id: string;
  title: string;
  family: string;
  output: string;
  kbps: number;
  width: number;
  height: number;
  frames: number;
  fps: number;
  video: string;
  videoWebm?: string;
  otio: string;
  edl: string;
  accuracy: { engine: number; b0: number };
  seconds: number;
  truth: Seg[];
  engine: Seg[];
  b0: Seg[];
  strips: { engine: [number, number][]; b0: [number, number][] };
}
export interface Rate { rate: number; ci: [number, number]; frames?: number; k?: number; n?: number }
export interface MethodSummary {
  edits: number;
  frameAccuracyMatched: Rate;
  frameAccuracyAll: Rate;
  segmentsIdentified: Rate & { k: number; n: number };
  strictClip: Rate & { k: number; n: number };
  inPointError: { median: number | null; p95: number | null; exact: number; within1: number; n: number };
  speedError: { median: number | null; p95: number | null; n: number };
  boundaries: { precision: number; recall: number; f1: number; truth: number; predicted: number; hits: number };
  slugsLeftUnlinked: { k: number; n: number; rate: number | null; ci: [number, number] };
  unmatchedFrames: { truth: number; correct: number; falselyLinked: number };
  unmatchedFlagPrecision: { k: number; n: number; rate: number | null };
  secondsPerRenderMinute: number;
  byTag: Record<string, { frames: number; correct: number; rate: number; ci: [number, number] }>;
}
export interface MissExample {
  edit: string;
  family: string;
  renderIn: number;
  renderOut: number;
  tags: string[];
  clipId: string | null;
  reason: string;
  predicted: string;
  renderThumb: string;
  truthThumb: string | null;
  predThumb: string | null;
}
export interface Summary {
  headline: { edits: number; frames: number };
  engine: MethodSummary;
  b0: MethodSummary;
  byFamily: { family: string; edits: number; engine: Rate; b0: Rate; engineSegments: Rate & { k: number; n: number }; b0Segments: Rate & { k: number; n: number } }[];
  perEdit: { id: string; family: string; output: string; bitrate: string; frames: number; engine: number; b0: number; segments: number; seconds: number }[];
  missCount: number;
  missExamples: MissExample[];
  missReasons: { reason: string; count: number }[];
  library: { clips: number; frames: number };
}
