// De stand van de analysewachtrij voor de platformbeheerder (Beheer en de meldingenbel). Puur: de route
// (app/api/admin/analyse-wachtrij) leest rijen en capaciteit, dit maakt er een overzicht van, en
// lib/scheduler/wachtrij-meldingen.ts maakt er meldingen van.
//
// "Haalt het venster": per venstereinde de plaats-minuten van wat nog in de rij staat (gemiddelde duur per soort) gedeeld
// door het effectieve plafond, tegen de tijd die er nog is. Een schatting op de gemeten duur, geen belofte.

import { claimbaarAantal, lopendAantal, type Capaciteit, type RijStatus, type WachtrijItem, type WachtrijSoort } from "./wachtrij-kern";
import { beoordeelBelasting, type NachtOordeel } from "./wachtrij-belasting";

/** Gemeten gemiddelde duur per soort in minuten (maand 292-400 s; kop van app/api/cron/trigger-sops/route.ts). */
export const GEMIDDELDE_DUUR_MIN: Record<WachtrijSoort, number> = { monthly: 6.7, biweekly: 7, weekly: 2.5, synthese: 2, portfolio: 2 };

export interface WachtrijStand {
  plafond: number;
  effectief: number;
  lopend: number;
  handmatig: number;
  claimbaar: number;
  perStatus: Partial<Record<RijStatus, number>>;
  /** Waarom rijen wachten (wacht en uitgesteld), met aantallen. */
  perReden: Record<string, number>;
  rem: { actief: boolean; tot: number | null; bron: string | null };
  budget: { gelezen_op: number | null; dicht_tot: number | null; reden: string | null; bureausZonderRuimte: string[]; sleutelOverUsd: number | null };
  /** Rijen die volgens de schatting hun venster niet halen (deze nacht). */
  haaltVensterNiet: number;
  opgegeven: Array<{ client_id: string; soort: WachtrijSoort; channel: string; cyclus: string; fout: string | null }>;
  lopendeRijen: Array<{ client_id: string; soort: WachtrijSoort; channel: string; sinds: number | null }>;
  /** Kwaliteit onder last per nacht (de rijen van de laatste dagen; het volledige script: check-analyse-belasting.mjs). */
  belasting: NachtOordeel[];
}

export function maakStand(rijen: readonly WachtrijItem[], cap: Capaciteit | null, handmatig: number, nuMs: number): WachtrijStand {
  const perStatus: Partial<Record<RijStatus, number>> = {};
  const perReden: Record<string, number> = {};
  for (const r of rijen) {
    perStatus[r.status] = (perStatus[r.status] ?? 0) + 1;
    if ((r.status === "wacht" || r.status === "uitgesteld") && r.reden) perReden[r.reden] = (perReden[r.reden] ?? 0) + 1;
  }
  const effectief = cap ? Math.min(cap.plafond, cap.effectief) : 0;
  // Haalt het venster: per venstereinde, op volgorde, de werkvoorraad die vóór dat einde klaar moet.
  let haaltNiet = 0;
  if (effectief > 0) {
    const open = rijen.filter((r) => r.status === "rij" && r.venster_tot !== null && r.venster_tot > nuMs).sort((a, b) => a.venster_tot! - b.venster_tot!);
    let minuten = rijen.filter((r) => r.status === "loopt").length * 3; // wat loopt is gemiddeld half klaar
    for (const r of open) {
      minuten += GEMIDDELDE_DUUR_MIN[r.soort];
      const beschikbaar = ((r.venster_tot! - nuMs) / 60_000) - 10; // de laatste start ligt 10,5 minuut voor het einde
      if (minuten / effectief > beschikbaar) haaltNiet += 1;
    }
  }
  const bureausZonderRuimte = cap?.budget ? Object.entries(cap.budget.bureaus).filter(([, v]) => v !== null && v < 0.5).map(([k]) => k) : [];
  return {
    plafond: cap?.plafond ?? 0,
    effectief: cap?.effectief ?? 0,
    lopend: lopendAantal(rijen, handmatig),
    handmatig,
    claimbaar: claimbaarAantal(rijen, nuMs),
    perStatus,
    perReden,
    rem: { actief: !!cap && cap.effectief < cap.plafond, tot: cap?.afkoelen_tot ?? null, bron: cap?.overbelasting_bron ?? null },
    budget: {
      gelezen_op: cap?.budget?.gelezen_op ?? null,
      dicht_tot: cap?.budget_dicht_tot && cap.budget_dicht_tot > nuMs ? cap.budget_dicht_tot : null,
      reden: cap?.budget_reden ?? null,
      bureausZonderRuimte,
      sleutelOverUsd: cap?.budget?.sleutel_over_usd ?? null,
    },
    haaltVensterNiet: haaltNiet,
    opgegeven: rijen.filter((r) => r.status === "opgegeven").map((r) => ({ client_id: r.client_id, soort: r.soort, channel: r.channel, cyclus: r.cyclus, fout: r.laatste_fout })),
    lopendeRijen: rijen.filter((r) => r.status === "loopt").map((r) => ({ client_id: r.client_id, soort: r.soort, channel: r.channel, sinds: r.geclaimd_op })),
    belasting: beoordeelBelasting(rijen.filter((r) => r.status === "afgerond" && r.meting && r.geclaimd_op !== null).map((r) => ({
      nacht: new Date(r.geclaimd_op!).toLocaleDateString("en-CA", { timeZone: "Europe/Amsterdam" }),
      gelijktijdig: r.meting?.gelijktijdig_bij_start ?? 0,
      terugvallen: r.meting?.terugvallen ?? 0,
      poort: r.meting?.poort ?? null,
      herstelrondes: r.meting?.herstelrondes ?? 0,
      duur_s: r.meting?.duur_s ?? null,
    }))),
  };
}
