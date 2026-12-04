import { ADVERTENTIEKANALEN, ECOMMERCE_KOPPELING_GEBOUWD } from "@/lib/marketing/tiers";
import { ComingSoonBadge, NogNietLiveBadge } from "./coming-soon-badge";

export interface BannerKanaal {
  naam: string;
  gebouwd: boolean;
  nogNietLiveGetest: boolean;
}

// De advertentiekanalen komen uit lib/marketing/tiers.ts (ADVERTENTIEKANALEN), niet uit een eigen
// lijst: hier stond "Bing Ads" als niet gebouwd terwijl de Microsoft-sync er sinds november is
// (zie de kop van tiers.ts). Shopify en WooCommerce volgen ECOMMERCE_KOPPELING_GEBOUWD.
export const BANNER_KANALEN: readonly BannerKanaal[] = [
  ...ADVERTENTIEKANALEN.map((k) => ({ naam: k.naam, gebouwd: true, nogNietLiveGetest: k.nogNietLiveGetest })),
  { naam: "Shopify", gebouwd: ECOMMERCE_KOPPELING_GEBOUWD, nogNietLiveGetest: true },
  { naam: "WooCommerce", gebouwd: ECOMMERCE_KOPPELING_GEBOUWD, nogNietLiveGetest: true },
];

// Fase 7, Task 2: micro-trust banner. Tekstchips, geen nagemaakte merklogo's -- die bestaan hier
// niet in de codebase en een zelfgetekende imitatie zou een officiële samenwerking suggereren
// die er niet is.
//
// CRM is op 11 augustus 2026 uit deze lijst gehaald, Bing Ads en WooCommerce toegevoegd (gevraagd
// in de PR-discussie).
//
// OVERCLAIM GEFIXT (audit, 11 augustus 2026): Bing Ads, Shopify en WooCommerce stonden hier zonder
// enige kwalificatie onder "Plugs directly into". Nu draagt wat niet gebouwd is de ComingSoonBadge,
// gedempt in plaats van weggelaten.
//
// 4 december 2026: wat gebouwd is maar nooit tegen een echt account draaide (Meta, LinkedIn,
// Microsoft), draagt "Not yet tested live". lib/marketing/__marketing_eerlijk_test.ts rendert deze
// banner en eist per chip het juiste label.
export function TrustBanner() {
  return (
    <section className="border-y border-off-white/10 bg-midnight-slate-raised/50">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-6 py-8 sm:flex-row sm:justify-center sm:gap-10">
        <p className="text-xs uppercase tracking-[0.2em] text-off-white/60">Plugs directly into</p>
        <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
          {BANNER_KANALEN.map((k) => (
            <span key={k.naam} data-kanaal={k.naam} className="flex items-center gap-1.5 text-sm font-medium text-off-white/70">
              {k.naam}
              {!k.gebouwd ? <ComingSoonBadge /> : k.nogNietLiveGetest && <NogNietLiveBadge />}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
