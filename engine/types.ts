// Shared types. A conformed (or ground-truth) timeline is a list of segments on
// one video track. Frame numbers are integers at the render frame rate.

/** Crop window in normalised source coordinates (0..1), top-left + size. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_FRAME: Crop = { x: 0, y: 0, w: 1, h: 1 };

export type SlugKind = "black" | "color" | "title" | "generated" | "unknown_stock";

export interface Segment {
  /** First render frame (inclusive). */
  renderIn: number;
  /** Last render frame + 1 (exclusive). */
  renderOut: number;
  /** Library clip id, or null when the segment is not linked to any source. */
  clipId: string | null;
  /** Source frame (in the clip) shown at renderIn. */
  srcIn: number;
  /** Source frames advanced per render frame (1 = normal speed). */
  speed: number;
  /** Which part of the source frame is visible in the render. */
  crop: Crop;
  /** Dissolve from the previous segment, in frames (0 = hard cut). */
  transitionIn: number;
  /** 0..1, engine output only. */
  confidence?: number;
  /** Engine output: mean NCC on the exact crop, and on a 3x finer grid. */
  quality?: number;
  detail?: number;
  /** Why a segment was left unlinked, or what the generator inserted. */
  note?: string;
  /** Ground truth only: what was done to this shot. */
  tags?: string[];
  slug?: SlugKind;
}

/** Source frame shown at render frame t (nearest-frame sampling, like an NLE's frame sampling mode). */
export function sourceFrameAt(seg: Segment, t: number): number {
  return seg.srcIn + Math.round((t - seg.renderIn) * seg.speed);
}

export interface Timeline {
  name: string;
  fps: number;
  width: number;
  height: number;
  frames: number;
  segments: Segment[];
}

export interface LibraryClip {
  id: string;
  file: string;
  filmStart: number;
  frames: number;
}

export interface LibraryManifest {
  fps: number;
  width: number;
  height: number;
  clips: LibraryClip[];
}
