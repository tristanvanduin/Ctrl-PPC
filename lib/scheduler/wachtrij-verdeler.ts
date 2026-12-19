// De verdeler van de analysewachtrij: wat app/api/cron/trigger-sops doet met ANALYSE_WACHTRIJ=aan en migratie 145. Hij
// wacht nergens op een analyse. Per tik:
//   1. vullen, hoogstens eens per VUL_INTERVAL_MS (neemVulmoment, atomair): due en gereed wordt `rij` met zijn venster,
//      due maar niet gereed `wacht` met de reden, niet meer due `vervallen` (planVulling in wachtrij-kern.ts); daarna de
//      vervolgrijen (synthese, portfolio) zodra hun maandrijen klaar zijn;
//   2. het budget verversen (llm_maandsom_per_bureau en de sleutel, zet_budget). Een leesfout ververst niet: na
//      BUDGET_MAX_OUDERDOM_MS claimt niemand meer (dicht bij twijfel);
//   3. min(vrij, claimbaar) werkers starten (elk een POST naar /api/cron/sop-werker die alleen 202 of 204 afwacht) en
//      een overzicht teruggeven.
// Met dry_run: niets schrijven en niets starten, alleen wat hij zou doen.

import {
  claimbaarAantal, lopendAantal, planVulling,
  type BudgetMomentopname, type VulActie, type VulKandidaat, type WachtrijItem,
} from "./wachtrij-kern";
import type { WachtrijDb } from "./wachtrij-db";

export interface Beoordeling {
  kandidaten: VulKandidaat[];
  /** De reeksen (klant|kanaal|soort) die deze ronde beoordeeld zijn: alleen daar mag een open rij vervallen. */
  reeksen: Set<string>;
  /** Per reden hoeveel kandidaten niet gereed zijn (voor het overzicht). */
  nietGereed?: Record<string, number>;
}

export interface VerdelerDeps {
  db: WachtrijDb;
  nu: () => number;
  /** Wat er due is en of het gereed is (due-lezen.ts in productie, een vaste lijst in de simulatie). */
  beoordeel: (rijen: readonly WachtrijItem[]) => Promise<Beoordeling>;
  /** De vervolgrijen (synthese, portfolio) uit de huidige rijen. */
  vervolg?: (rijen: readonly WachtrijItem[]) => VulKandidaat[];
  /** De budgetmomentopname, of null bij een leesfout (dan niet verversen). */
  leesBudget: () => Promise<BudgetMomentopname | null>;
  startWerker: () => Promise<void>;
  dryRun?: boolean;
}

export interface VerdelerOverzicht {
  modus: "wachtrij";
  dry_run: boolean;
  gevuld: boolean;
  geschreven: number;
  gepland: { nieuw: number; wijzig: number };
  niet_gereed: Record<string, number>;
  budget_ververst: boolean;
  plafond: number;
  effectief: number;
  lopend: number;
  claimbaar: number;
  werkers_gestart: number;
  werkers_mislukt: number;
}

function telActies(a: readonly VulActie[]): { nieuw: number; wijzig: number } {
  return { nieuw: a.filter((x) => x.soort === "nieuw").length, wijzig: a.filter((x) => x.soort === "wijzig").length };
}

export async function verdeel(deps: VerdelerDeps): Promise<VerdelerOverzicht> {
  const { db } = deps;
  const dryRun = deps.dryRun === true;
  let gevuld = false;
  let geschreven = 0;
  let gepland = { nieuw: 0, wijzig: 0 };
  let nietGereed: Record<string, number> = {};

  if (dryRun || (await db.neemVulmoment(deps.nu()))) {
    gevuld = !dryRun;
    const rijen = await db.rijen(deps.nu());
    const b = await deps.beoordeel(rijen);
    nietGereed = b.nietGereed ?? {};
    const acties = planVulling(rijen, b.kandidaten, deps.nu(), b.reeksen);
    gepland = telActies(acties);
    if (!dryRun) geschreven += await db.schrijf(acties);
    if (deps.vervolg) {
      const naVullen = dryRun ? rijen : await db.rijen(deps.nu());
      const vervolgActies = planVulling(naVullen, deps.vervolg(naVullen), deps.nu());
      const v = telActies(vervolgActies);
      gepland = { nieuw: gepland.nieuw + v.nieuw, wijzig: gepland.wijzig + v.wijzig };
      if (!dryRun) geschreven += await db.schrijf(vervolgActies);
    }
  }

  let budgetVerst = false;
  if (!dryRun) {
    const budget = await deps.leesBudget().catch(() => null);
    if (budget) {
      await db.zetBudget(budget);
      budgetVerst = true;
    }
  }

  const cap = await db.capaciteit();
  const rijen = await db.rijen(deps.nu());
  const handmatig = await db.handmatigLopend(deps.nu()).catch(() => 0);
  const lopend = lopendAantal(rijen, handmatig);
  const grens = cap ? Math.min(cap.plafond, cap.effectief) : 0;
  const claimbaar = claimbaarAantal(rijen, deps.nu());
  const aantal = dryRun ? 0 : Math.max(0, Math.min(grens - lopend, claimbaar));
  const starts = await Promise.allSettled(Array.from({ length: aantal }, () => deps.startWerker()));
  return {
    modus: "wachtrij", dry_run: dryRun, gevuld, geschreven, gepland, niet_gereed: nietGereed, budget_ververst: budgetVerst,
    plafond: cap?.plafond ?? 0, effectief: cap?.effectief ?? 0, lopend, claimbaar,
    werkers_gestart: starts.filter((s) => s.status === "fulfilled").length,
    werkers_mislukt: starts.filter((s) => s.status === "rejected").length,
  };
}
