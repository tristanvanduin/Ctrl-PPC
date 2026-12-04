import { Check, X } from "lucide-react";
import type { KillShotRow } from "@/lib/marketing/comparison";
import { ComingSoonBadge } from "./coming-soon-badge";

// Een rij van de vergelijkingstabel op /vs. Stond in app/(marketing)/vs/page.tsx zelf; verhuisd
// (4 december 2026) zodat lib/marketing/__marketing_eerlijk_test.ts hem kan renderen en per rij met
// gebouwd: false "Coming soon" kan eisen. Een paginabestand mag naast de pagina zelf geen eigen
// componenten exporteren, dus kon de test er niet bij.
export function KillShotRowBlock({ row }: { row: KillShotRow }) {
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,10rem)_1fr_1fr] lg:items-stretch">
      <p className="text-xs font-semibold uppercase tracking-[0.15em] text-off-white/40 lg:flex lg:items-center">
        {row.label}
      </p>

      <div className="rounded-[6px] border border-off-white/10 bg-midnight-slate-raised/40 p-4">
        <div className="flex items-center gap-2">
          <X className="h-3.5 w-3.5 shrink-0 text-off-white/30" aria-hidden />
          <h3 className="text-sm font-semibold text-off-white/50">{row.legacy}</h3>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-off-white/35">{row.legacyDetail}</p>
      </div>

      <div
        className="rounded-[6px] border border-neon-indigo/50 bg-neon-indigo/5 p-4"
        style={{ boxShadow: "0 0 24px rgba(129, 140, 248, 0.12)" }}
      >
        <div className="flex items-center gap-2">
          <Check className="h-3.5 w-3.5 shrink-0 text-neon-indigo" aria-hidden />
          <h3 className="text-sm font-semibold text-off-white">{row.ctrlPpc}</h3>
          {!row.gebouwd && <ComingSoonBadge />}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-off-white/70">{row.ctrlPpcDetail}</p>
      </div>
    </div>
  );
}
