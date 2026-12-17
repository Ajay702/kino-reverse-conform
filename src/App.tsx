import { useEffect, useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Edit, Summary } from "@/types";
import { Hero } from "@/sections/Hero";
import { Problem } from "@/sections/Problem";
import { Demo } from "@/sections/Demo";
import { Results } from "@/sections/Results";
import { Misses } from "@/sections/Misses";
import { HowItWorks } from "@/sections/HowItWorks";
import { Loader2 } from "lucide-react";

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; summary: Summary; edits: Edit[] };

export default function App() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    Promise.all([fetch("data/summary.json"), fetch("data/showcase.json")])
      .then(async ([a, b]) => {
        if (!a.ok || !b.ok) throw new Error("Results not found. Run `npm run eval` and `npm run assets` first.");
        const summary = (await a.json()) as Summary;
        const showcase = (await b.json()) as { edits: Edit[] };
        setState({ status: "ready", summary, edits: showcase.edits });
      })
      .catch((e: Error) => setState({ status: "error", message: e.message }));
  }, []);

  return (
    <TooltipProvider delayDuration={150}>
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/95 backdrop-blur-[2px]">
        <div className="mx-auto flex h-12 max-w-[1100px] items-center justify-between px-6 text-sm">
          <span className="font-medium">Reverse conform</span>
          <nav className="flex items-center gap-6 text-muted">
            <a className="text-muted hover:text-ink" href="#problem">Problem</a>
            <a className="text-muted hover:text-ink" href="#demo">Demo</a>
            <a className="text-muted hover:text-ink" href="#results">Results</a>
            <a className="text-muted hover:text-ink" href="#how">How it works</a>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-[1100px] px-6">
        {state.status === "loading" && (
          <div className="flex h-[70vh] items-center justify-center gap-2 text-muted">
            <Loader2 className="size-4 animate-spin" /> Loading results
          </div>
        )}
        {state.status === "error" && (
          <div className="mx-auto mt-24 max-w-lg rounded-lg border border-line bg-white p-6">
            <p className="font-medium">Could not load the evaluation results</p>
            <p className="mt-1 text-sm text-muted">{state.message}</p>
          </div>
        )}
        {state.status === "ready" && (
          <>
            <Hero summary={state.summary} />
            <Problem />
            <Demo edits={state.edits} />
            <Results summary={state.summary} />
            <Misses summary={state.summary} />
            <HowItWorks />
          </>
        )}
      </main>
      <footer className="mt-24 border-t border-line">
        <div className="mx-auto max-w-[1100px] px-6 py-8 text-[13px] text-muted">
          Unofficial demo built from public information; not affiliated with or endorsed by Kino. Footage: Tears of Steel, (CC) Blender Foundation |
          mango.blender.org, CC BY 3.0, via Wikimedia Commons. Code under the MIT licence.
        </div>
      </footer>
    </TooltipProvider>
  );
}
