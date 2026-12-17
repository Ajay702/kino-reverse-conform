// Writes an OpenTimelineIO (.otio JSON) timeline. Clip source ranges are in
// media frames; a retime is a LinearTimeWarp on the clip; dissolves are
// Transition.1 objects centred on the cut; unlinked segments are Gaps with a
// marker explaining why. The crop is stored in clip metadata (OTIO has no
// standard crop effect) so an importer can map it to its own transform.
import type { Timeline, Segment, LibraryClip } from "./types.ts";

const rt = (value: number, rate: number) => ({ OTIO_SCHEMA: "RationalTime.1", rate, value });
const range = (start: number, dur: number, rate: number) => ({ OTIO_SCHEMA: "TimeRange.1", start_time: rt(start, rate), duration: rt(dur, rate) });

/** Turn possibly-overlapping (dissolve) segments into cut points for a single track. */
export function cutList(segs: Segment[]): { seg: Segment; tIn: number; tOut: number; dissolve: number }[] {
  const out: { seg: Segment; tIn: number; tOut: number; dissolve: number }[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const d = s.transitionIn;
    // cut point in the middle of the dissolve
    const tIn = i === 0 ? s.renderIn : s.renderIn + Math.floor(d / 2);
    const next = segs[i + 1];
    const tOut = next ? next.renderIn + Math.floor(next.transitionIn / 2) : s.renderOut;
    out.push({ seg: s, tIn, tOut, dissolve: d });
  }
  return out;
}

export function toOtio(tl: Timeline, clips: Map<string, LibraryClip>, mediaRoot = ""): object {
  const rate = tl.fps;
  const children: object[] = [];
  for (const { seg, tIn, tOut, dissolve } of cutList(tl.segments)) {
    if (dissolve > 0 && children.length > 0) {
      const inOff = Math.floor(dissolve / 2);
      children.push({
        OTIO_SCHEMA: "Transition.1", name: "Dissolve", transition_type: "SMPTE_Dissolve",
        in_offset: rt(inOff, rate), out_offset: rt(dissolve - inOff, rate), metadata: {},
      });
    }
    const dur = tOut - tIn;
    if (dur <= 0) continue;
    if (!seg.clipId) {
      children.push({
        OTIO_SCHEMA: "Gap.1", name: "Unmatched", source_range: range(0, dur, rate), effects: [], enabled: true,
        markers: [{ OTIO_SCHEMA: "Marker.2", name: seg.note ?? "unmatched", color: "RED", marked_range: range(0, dur, rate), comment: "", metadata: {} }],
        metadata: { conform: { status: "unmatched", note: seg.note ?? null, slug: seg.slug ?? null } },
      });
      continue;
    }
    const clip = clips.get(seg.clipId);
    const mediaIn = seg.srcIn + (tIn - seg.renderIn) * seg.speed;
    children.push({
      OTIO_SCHEMA: "Clip.2",
      name: seg.clipId,
      source_range: range(Math.round(mediaIn), dur, rate),
      media_references: {
        DEFAULT_MEDIA: {
          OTIO_SCHEMA: "ExternalReference.1", name: seg.clipId,
          target_url: clip ? mediaRoot + clip.file : seg.clipId,
          available_range: clip ? range(0, clip.frames, rate) : null, metadata: {},
        },
      },
      active_media_reference_key: "DEFAULT_MEDIA",
      effects: Math.abs(seg.speed - 1) > 1e-3 ? [{ OTIO_SCHEMA: "LinearTimeWarp.1", name: "Retime", effect_name: "LinearTimeWarp", time_scalar: +seg.speed.toFixed(4), metadata: {} }] : [],
      markers: [],
      enabled: true,
      metadata: {
        conform: {
          status: "matched",
          confidence: seg.confidence ?? null,
          speed: +seg.speed.toFixed(4),
          crop: { x: +seg.crop.x.toFixed(4), y: +seg.crop.y.toFixed(4), w: +seg.crop.w.toFixed(4), h: +seg.crop.h.toFixed(4) },
          render_range: [tIn, tOut],
        },
      },
    });
  }
  return {
    OTIO_SCHEMA: "Timeline.1",
    name: tl.name,
    global_start_time: rt(0, rate),
    metadata: { conform: { width: tl.width, height: tl.height } },
    tracks: {
      OTIO_SCHEMA: "Stack.1", name: "tracks", source_range: null, effects: [], markers: [], enabled: true, metadata: {},
      children: [{ OTIO_SCHEMA: "Track.1", name: "V1", kind: "Video", source_range: null, effects: [], markers: [], enabled: true, metadata: {}, children }],
    },
  };
}
