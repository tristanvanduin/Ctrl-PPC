// De verdeler en de werker van de analysewachtrij aangesloten op Supabase, de eigen routes en OpenRouter. De regels
// staan in wachtrij-kern.ts, wachtrij-verdeler.ts en wachtrij-werker.ts (getoetst zonder deze module); hier alleen de
// aansluiting: welke route een rij draait, hoe "nog due" gelezen wordt, en de vervolgstappen zonder model.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { SopChannel, SopType } from "@/lib/analysis/sop-channel-config";
import { getOpenRouterKey } from "@/lib/analysis/helpers";
import { haalSleutelStand } from "@/lib/analysis/openrouter-client";
import { triggerPortfolioSynthesisIfReady } from "@/lib/analysis/auto-portfolio-synthesis-trigger";
import { metWachtrijModus, nieuweWachtrijModus, metingVan } from "@/lib/analysis/wachtrij-modus";
import { laadBeschikbareKanalen } from "@/lib/kanalen/beschikbaar";
import { leesLiveAnalyseGebruik } from "@/lib/sync/live-plafond";
import { today } from "@/lib/reporting-date";
import { isSopDue, AFRONDINGS_SECTIE } from "./sop-cadence";
import { maakTijdbudget } from "./sop-tijdbudget";
import { interneAanroep } from "./interne-aanroep";
import { interneHeaders, roepAnalyseRouteAan, triggerCrossChannel } from "./sop-cron-stappen";
import { triggerMonthlyPdfIfComplete } from "./maand-pdf";
import { dueLezers, leesDue } from "./due-lezen";
import { beoordeelVoorWachtrij } from "./wachtrij-vullen";
import { budgetBronnen, leesP95, maakBudgetMomentopname } from "./wachtrij-budget";
import { vervolgKandidaten, type AnalyseAntwoord, type WachtrijItem, type WachtrijSoort } from "./wachtrij-kern";
import { maakWachtrijDb, type WachtrijDb } from "./wachtrij-db";
import { WERKER_MAX_DUUR_S, WERKER_START_TIMEOUT_MS, type WerkerDeps } from "./wachtrij-werker";
import type { VerdelerDeps } from "./wachtrij-verdeler";

/** Een werker starten: een POST naar de werkerroute, die meteen 202 of 204 geeft. */
export async function startWerker(origin: string): Promise<void> {
  const res = await interneAanroep(`${origin}/api/cron/sop-werker`, { method: "POST", headers: interneHeaders({ "Content-Type": "application/json" }), body: "{}", timeoutMs: WERKER_START_TIMEOUT_MS });
  if (res.status !== 202 && res.status !== 204) throw new Error(`sop-werker gaf ${res.status}`);
}

async function laatsteAfronding(sb: SupabaseClient, clientId: string, sopType: string, sectie: string): Promise<string | null> {
  const { data } = await sb.from("sop_analysis_output").select("analysis_date").eq("client_id", clientId).eq("sop_type", sopType)
    .eq("section", sectie).order("analysis_date", { ascending: false }).limit(1).maybeSingle();
  return (data as { analysis_date?: string } | null)?.analysis_date ?? null;
}

const fout = (e: unknown): AnalyseAntwoord => {
  const tekst = e instanceof Error ? e.message : String(e);
  return { soort: "fout", fout: tekst, timeout: /geen antwoord|time-?out|timed out/i.test(tekst) };
};

/** true als `p` binnen `ms` klaar is, false bij de deadline (p loopt dan door; zijn fout wordt gelogd, niet gegooid). */
export async function metDeadline(p: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<false>((r) => { timer = setTimeout(() => r(false), Math.max(0, ms)); });
  try {
    return await Promise.race([p.then(() => true as const), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
    p.catch((e) => console.error("[sop-werker] na de deadline:", e instanceof Error ? e.message : String(e)));
  }
}

export function werkerDeps(sb: SupabaseClient, origin: string, werker: string, db: WachtrijDb = maakWachtrijDb(sb)): WerkerDeps {
  const startMs = Date.now();
  return {
    db,
    nu: Date.now,
    werker,
    async nogDue(item) {
      if (item.soort === "portfolio") return true;
      const sectie = item.afrond_sectie ?? AFRONDINGS_SECTIE;
      const laatste = await laatsteAfronding(sb, item.client_id, item.sop_type, sectie);
      return isSopDue(item.soort === "synthese" ? "monthly" : item.soort, laatste, new Date());
    },
    async voerUit(item: WachtrijItem, timeoutMs: number): Promise<AnalyseAntwoord> {
      try {
        if (item.soort === "synthese") {
          const r = await interneAanroep(`${origin}/api/analysis/cross-channel-synthesis`, {
            method: "POST", timeoutMs, headers: interneHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ client_id: item.client_id, automatisch: true, wachtrij: true }),
          });
          return { soort: "antwoord", status: r.status, data: r.data };
        }
        if (item.soort === "portfolio") {
          // In-process, binnen de wachtrijmodus: de trigger zelf logt een fout en gooit niet (een mislukte portfolio
          // telt dus als afgerond; de volgende cyclus probeert opnieuw). Met een eigen deadline (timeoutMs, zoals een
          // analyse-route): zonder liep hij met de wachttijd van de modus mogelijk voorbij de 800 s van de werker, en dan
          // verliep de claim (review 19 december 2026). Loopt hij uit, dan telt dat als een time-out (een poging); de
          // aanroep zelf draait door, en een herkansing slaat hem over zodra hij opgeslagen is (runPortfolioSynthesis:
          // "dekt het nieuwste klantverhaal al", vóór de modelaanroep), net als een verlopen claim (claim_analyse, sectie b).
          const agencyId = item.agency_id;
          const { data } = await sb.from("accounts").select("client_id").eq("agency_id", agencyId ?? "").limit(1);
          const clientId = (data as Array<{ client_id: string }> | null)?.[0]?.client_id;
          if (!clientId) return { soort: "antwoord", status: 409, data: { error: "geen klant van dit bureau" } };
          const modus = nieuweWachtrijModus();
          const klaar = await metDeadline(metWachtrijModus(modus, () => triggerPortfolioSynthesisIfReady(sb, clientId)), timeoutMs);
          if (!klaar) return { soort: "fout", fout: `portfolio gaf binnen ${Math.round(timeoutMs / 1000)} s geen antwoord`, timeout: true };
          return { soort: "antwoord", status: 200, data: { meting: metingVan(modus) } };
        }
        const r = await roepAnalyseRouteAan(origin, item.client_id, item.channel as SopChannel, item.soort as SopType, timeoutMs, { jobId: item.job_id, wachtrij: true });
        return { soort: "antwoord", status: r.status, data: r.data };
      } catch (e) {
        return fout(e);
      }
    },
    async vervolg(item) {
      const budget = maakTijdbudget(WERKER_MAX_DUUR_S, startMs);
      if (item.soort !== "monthly" && item.soort !== "synthese") return;
      // "as never": zie lib/scheduler/due-lezen.ts.
      const kanalen = await laadBeschikbareKanalen(sb as never, item.client_id);
      // De deterministische cross-channel-feiten (geen model) na een maandrun, bij meer kanalen.
      if (item.soort === "monthly" && kanalen.length > 1) await triggerCrossChannel(origin, item.client_id, 60_000).catch((e) => console.error(`[sop-werker] cross-channel ${item.client_id}:`, e));
      await triggerMonthlyPdfIfComplete(sb, origin, item.client_id, kanalen, budget);
    },
    opvolger: () => startWerker(origin),
    log: (r) => console.log(r),
  };
}

export function verdelerDeps(sb: SupabaseClient, origin: string, o: { dryRun: boolean; db?: WachtrijDb }): VerdelerDeps {
  const db = o.db ?? maakWachtrijDb(sb);
  let p95: (s: WachtrijSoort) => number | null = () => null;
  let tijdzones = new Map<string, string | null>();
  return {
    db,
    nu: Date.now,
    dryRun: o.dryRun,
    async beoordeel(rijen) {
      const nuMs = Date.now();
      p95 = await leesP95(sb, nuMs);
      const lezing = await leesDue(dueLezers(sb), { nuMs, perCadans: true });
      if ("fout" in lezing) throw new Error(`accounts niet te lezen: ${String((lezing.fout as { message?: string })?.message ?? lezing.fout)}`);
      tijdzones = lezing.tijdzoneVan;
      const liveGebruikt = await leesLiveAnalyseGebruik(sb, nuMs);
      return beoordeelVoorWachtrij(lezing, rijen, { nuMs, vandaag: today(), liveGebruikt, p95 });
    },
    vervolg: (rijen) => vervolgKandidaten(rijen, Date.now(), { tijdzoneVan: (c) => tijdzones.get(c) ?? null, p95 }),
    async leesBudget() {
      const nuMs = Date.now();
      const [cap, rijen] = await Promise.all([db.capaciteit(), db.rijen(nuMs)]);
      const bureaus = [...new Set(rijen.map((r) => r.agency_id))];
      const sleutel = getOpenRouterKey();
      return maakBudgetMomentopname(
        budgetBronnen(sb, async () => (sleutel ? haalSleutelStand(sleutel) : Promise.reject(new Error("geen sleutel")))),
        bureaus, cap?.budget ?? null, nuMs,
      );
    },
    startWerker: () => startWerker(origin),
  };
}

