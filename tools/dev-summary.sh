#!/bin/sh
# Prints the headline of a results set (dev tuning helper).
node -e '
const s=require("./data/results/"+process.argv[1]+"/summary.json"); const h=s.headline; const f=x=>(x*100).toFixed(1);
console.log("frame acc", f(h.engineFrameAccuracy.rate), "b0", f(h.b0FrameAccuracy.rate), "| segs", h.engineSegments.k+"/"+h.engineSegments.n, "b0", h.b0Segments.k, "| inpt", JSON.stringify(h.engineInPoint), "| F1", h.engineBoundaryF1.toFixed(3), h.b0BoundaryF1.toFixed(3), "| slugs", h.engineSlugs.k+"/"+h.engineSlugs.n, "| s/min", h.engineSecPerMin.toFixed(1));
for (const fm of s.byFamily) console.log("  ", fm.family.padEnd(9), f(fm.engine.rate), f(fm.b0.rate), fm.engineSegments.k+"/"+fm.engineSegments.n);
console.log("  unmatched flag precision", JSON.stringify(s.engine.unmatchedFlagPrecision), "falsely linked frames", s.engine.unmatchedFrames.falselyLinked);
' "$1"
