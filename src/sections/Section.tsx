import type { ReactNode } from "react";

export function Section({ id, title, lead, children }: { id?: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16 pt-20">
      <h2 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{title}</h2>
      {lead && <p className="mt-3 max-w-[760px] text-muted">{lead}</p>}
      <div className="mt-8">{children}</div>
    </section>
  );
}
