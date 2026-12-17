import { Section } from "./Section";

const quotes = [
  {
    text: "Even with all the AI technology, no way?",
    who: "Editor asking how to rebuild an assembly from an export",
    src: "Adobe Community",
    url: "https://community.adobe.com/questions-729/rebuild-an-assembly-1418429",
  },
  {
    text: "There isn't a direct plugin in Premiere Pro that can automatically match raw footage.",
    who: "Answer to an editor looking for the originals behind a cut",
    src: "Adobe Community",
    url: "https://community.adobe.com/t5/premiere-pro-discussions/finding-original-footage/td-p/14912999",
  },
  {
    text: "The first import leaves gaps.",
    who: "Kino's importer reads native project files only",
    src: "Kino docs",
    url: "https://kino.ai/docs/import-from-other-editors",
  },
];

export function Problem() {
  return (
    <Section
      id="problem"
      title="Today this is rebuilt by hand, one shot at a time"
      lead={
        <>
          The usual workaround is scene edit detection to cut the export into shots, then match frame on each one. It breaks on retimes, crops,
          vertical reframes and dissolves, and it will happily link a title card to footage. Kino's founder says supplying past work{" "}
          <a href="https://news.ycombinator.com/item?id=50368804">"lets you get a win quite quickly"</a>; that win is blocked when the past work is a
          flattened file.
        </>
      }
    >
      <div className="grid grid-cols-3 gap-4">
        {quotes.map((q) => (
          <figure key={q.url + q.text} className="flex flex-col rounded-lg border border-line bg-white p-5">
            <blockquote className="text-[17px] leading-snug">"{q.text}"</blockquote>
            <figcaption className="mt-auto pt-5 text-[13px] text-muted">
              {q.who}.{" "}
              <a href={q.url} target="_blank" rel="noreferrer">
                {q.src}
              </a>
            </figcaption>
          </figure>
        ))}
      </div>
    </Section>
  );
}
