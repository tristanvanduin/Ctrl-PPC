// De stappen van app/api/cron/trigger-sops die een andere route aanroepen, en de beslissing per due
// item. Uit de route gehaald zodat ze te toetsen zijn: een routebestand mag in Next alleen zijn
// handlers en route-config exporteren.
//
// Alle wachtende aanroepen gaan via interneAanroep (lib/scheduler/interne-aanroep.ts), niet via
// fetch: fetch geeft het na 300 s zonder headers op, en de analyse-routes sturen pas aan het eind
// headers. Zie de kop van dat bestand.
//
// verwerkDueItem is de lus-stap per due item: beslissen (lib/scheduler/sop-tijdbudget.ts), de
// analyse draaien, en daarna de vervolgstappen zolang de tijd ze dekt. De route geeft de klok, de
// analyse en de vervolgstappen mee; de test geeft nepversies.

import { type SopChannel, type SopType } from "@/lib/analysis/sop-channel-config";
import { today } from "@/lib/reporting-date";
import { interneAanroep } from "@/lib/scheduler/interne-aanroep";
import { beslisDueItem, vervolgTimeoutMs, type Tijdbudget } from "@/lib/scheduler/sop-tijdbudget";

// Alle interne aanroepen op de eigen origin dragen het CRON_SECRET als Bearer: geen
// browsersessie, en zodra O1_AUTH_ENFORCED aangaat is dit geheim de doorgang langs de
// middleware en de route-eigen toegangscheck (vereisKlantToegangUitBody). De cronroute draait
// zelf alleen met een geldig CRON_SECRET, dus het geheim is daar per definitie aanwezig.
export function interneHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { ...extra, ...(process.env.CRON_SECRET ? { Authorization: `Bearer ${process.env.CRON_SECRET}` } : {}) };
}

/**
 * De reden uit een foutantwoord van een eigen route. Sinds 17 december 2026 is `error` daar een vaste rustige
 * zin (lib/google-db/rustige-fout.ts); de diagnose staat in `code` (ai_budget, rate_limit, time_out,
 * google_quotum) en, omdat de cron het CRON_SECRET draagt en dus als het platform telt, in `technisch`. Die
 * twee komen erbij, zodat het resultaat van trigger-sops zegt WAAROM (review M4: anders stond er bij elke
 * mislukte analyse alleen "Dit lukte nu even niet").
 */
export function foutUit(data: Record<string, unknown>, standaard: string): string {
  const zin = typeof data.error === "string" && data.error ? data.error : standaard;
  const code = typeof data.code === "string" && data.code && data.code !== "fout" ? data.code : "";
  const technisch = typeof data.technisch === "string" && data.technisch ? data.technisch : "";
  const diagnose = technisch.startsWith(code) ? technisch : [code, technisch].filter(Boolean).join(": ");
  return diagnose ? `${zin} [${diagnose}]` : zin;
}

// Volledig deterministisch, geen LLM-aanroep (model_used: "deterministisch", tokens_used: 0 in
// app/api/analysis/cross-channel/route.ts) -- dus geen budgetimpact, alleen een handvol extra
// Supabase-reads. Gooit door bij een fout; de aanroeper vangt en logt, zonder de kanaalanalyse
// als mislukt te markeren.
export async function triggerCrossChannel(origin: string, clientId: string, timeoutMs: number): Promise<void> {
  const res = await interneAanroep(`${origin}/api/analysis/cross-channel`, {
    method: "POST",
    timeoutMs,
    headers: interneHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!res.ok) throw new Error(foutUit(res.data, `cross-channel gaf ${res.status}`));
}

// Kanaaloverstijgende SYNTHESE (masterplan 17.12) -- ná de deterministische signalen hierboven,
// zodat de synthese de vers berekende cross-channel-context kan lezen. 409 (skipped) is hier geen
// fout: de route zelf beslist of alle beschikbare kanalen deze cyclus al klaar zijn, en met deze
// cron-loop (limit vaak 1) is dat lang niet elke invocatie zo -- pas het laatste kanaal dat deze
// nacht afrondt triggert daadwerkelijk een LLM-call. De route heeft maxDuration 600, dus ook hier
// geen fetch.
export async function triggerCrossChannelSynthesis(origin: string, clientId: string, timeoutMs: number): Promise<void> {
  const res = await interneAanroep(`${origin}/api/analysis/cross-channel-synthesis`, {
    method: "POST",
    timeoutMs,
    headers: interneHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ client_id: clientId }),
  });
  if (!res.ok && res.status !== 409) throw new Error(foutUit(res.data, `cross-channel-synthesis gaf ${res.status}`));
}

/** De POST naar een analyse-route, zonder het antwoord te duiden (de wachtrij duidt zelf, beslisUitkomst). */
export async function roepAnalyseRouteAan(
  origin: string,
  clientId: string,
  channel: SopChannel,
  cadence: SopType,
  timeoutMs: number,
  opties: { jobId?: string | null; wachtrij?: boolean } = {},
): Promise<{ status: number; ok: boolean; data: Record<string, unknown> }> {
  return interneAanroep(`${origin}/api/analysis/${cadence}`, {
    method: "POST",
    // Ruimer dan de maxDuration van de analyse-route (beslisDueItem eist dat), dus in de praktijk
    // breekt het platform de analyse eerder af dan deze timeout. Hij is er zodat de cronroute nooit
    // zelf over zijn eigen grens wacht.
    timeoutMs,
    headers: interneHeaders({ "Content-Type": "application/json" }),
    // `automatisch: true` markeert dit als een AUTOMATISCHE run. Alleen dan geldt de
    // sops_enabled-dekkingsgate in de analyse-routes, en alleen dan (samen met het CRON_SECRET)
    // telt de run als gepland in generation_jobs.triggered_by (lib/progress/gestart-door.ts). De
    // handmatige knop laat de vlag weg en blijft dus altijd werken, ook voor accounts die buiten de
    // dekking zijn gezet.
    body: JSON.stringify({
      client_id: clientId, job_id: opties.jobId || crypto.randomUUID(), channel, automatisch: true,
      ...(opties.wachtrij ? { wachtrij: true } : {}),
    }),
  });
}

// Draait de analyse zoals de handmatige knop (runSop in sop-trigger-buttons.tsx): het endpoint
// aanroepen met client_id/job_id/channel. Het bestand in Bestanden > SOP's schrijft de analyse-route
// zelf (lib/analysis/sop-bestand.ts, sinds 16 december 2026); hier stond eerst een eigen kopie van die
// upload. Een mislukte opslag laat de analyse een succes en staat in de log. Geeft de analysisDate
// terug voor het resultaatoverzicht.
export async function voerSopUit(
  origin: string,
  clientId: string,
  channel: SopChannel,
  cadence: SopType,
  timeoutMs: number,
  /** De analysewachtrij (lib/scheduler/wachtrij-werker.ts): het job-id van de claim en `wachtrij: true` (de route draait
   *  dan in de wachtrijmodus en start geen synthese of portfolio in zijn after(); lib/analysis/wachtrij-route.ts). */
  opties: { jobId?: string | null; wachtrij?: boolean } = {},
): Promise<string> {
  const endpoint = `${origin}/api/analysis/${cadence}`;
  const res = await roepAnalyseRouteAan(origin, clientId, channel, cadence, timeoutMs, opties);
  const data = res.data as Record<string, unknown> & { analysisDate?: string; bestandOpgeslagen?: boolean; bestandFout?: string };
  // 409 met `uitgesteld`: de data is nog niet compleet (poortVoorAnalyse in lib/sync/volledigheid-lezen.ts). Geen
  // mislukking: verwerkDueItem boekt hem als due_deferred met de reden (review 11 december 2026).
  if (res.status === 409 && data?.uitgesteld === true) throw new DataNietCompleet(foutUit(data, "de data is nog niet compleet"));
  if (!res.ok) throw new Error(foutUit(data, `${endpoint} gaf ${res.status}`));
  if (data.bestandOpgeslagen === false) {
    console.warn(`[trigger-sops] ${clientId} ${channel} ${cadence}: analyse geslaagd, niet in Bestanden: ${data.bestandFout ?? "onbekend"}`);
  }
  return data.analysisDate || today();
}

/** Een automatische analyse die wacht op data (409 met `uitgesteld` van de route): uitgesteld, niet mislukt. */
export class DataNietCompleet extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataNietCompleet";
  }
}

// ── De stap per due item ─────────────────────────────────────────────────────

export interface DueItem {
  clientId: string;
  channel: SopChannel;
  cadence: SopType;
  lastRunDate: string | null;
}

export interface ItemUitkomst extends DueItem {
  status: "triggered" | "failed" | "due_deferred";
  /** Bij due_deferred: de batch was vol (limit), de tijd dekte geen volledige analyse meer, of de data is nog niet
   *  compleet (dan staat de regel uit de volledigheidscontrole in `error`). */
  uitstelreden?: "limiet" | "tijd" | "data";
  analysisDate?: string;
  error?: string;
}

export interface Vervolgstap {
  /** Voor `vervolg_uitgesteld` in het cron-antwoord, bijvoorbeeld "cross-channel demo-greentech". */
  naam: string;
  stap: (timeoutMs: number) => Promise<void>;
}

/**
 * Beslist over een due item en voert het uit. Een vervolgstap start alleen als de tijd hem nog
 * dekt (vervolgTimeoutMs); anders staat zijn naam in `vervolgUitgesteld`. Een mislukte vervolgstap
 * wordt gelogd en laat de analyse een succes: cross-channel is een aanvulling, geen voorwaarde.
 * `vervolgstappen` wordt pas aangeroepen als de analyse gelukt is, zodat de route daar zijn
 * dedup (een keer per klant per invocatie) kan bijhouden.
 */
export async function verwerkDueItem(inp: {
  item: DueItem;
  getriggerd: number;
  limit: number;
  budget: Tijdbudget;
  nu: () => number;
  voerUit: (timeoutMs: number) => Promise<string>;
  vervolgstappen: () => readonly Vervolgstap[];
}): Promise<{ uitkomst: ItemUitkomst; vervolgUitgesteld: string[] }> {
  const { item } = inp;
  const vervolgUitgesteld: string[] = [];
  const beslissing = beslisDueItem({ getriggerd: inp.getriggerd, limit: inp.limit, budget: inp.budget, nuMs: inp.nu() });
  if (beslissing.soort === "uitgesteld") {
    return { uitkomst: { ...item, status: "due_deferred", uitstelreden: beslissing.reden }, vervolgUitgesteld };
  }

  let analysisDate: string;
  try {
    analysisDate = await inp.voerUit(beslissing.timeoutMs);
  } catch (err) {
    if (err instanceof DataNietCompleet) {
      return { uitkomst: { ...item, status: "due_deferred", uitstelreden: "data", error: err.message }, vervolgUitgesteld };
    }
    return {
      uitkomst: { ...item, status: "failed", error: err instanceof Error ? err.message : String(err) },
      vervolgUitgesteld,
    };
  }

  for (const v of inp.vervolgstappen()) {
    const timeoutMs = vervolgTimeoutMs(inp.budget, inp.nu());
    if (timeoutMs === null) {
      vervolgUitgesteld.push(v.naam);
      continue;
    }
    await v.stap(timeoutMs).catch((err) => {
      console.error(`[trigger-sops] ${v.naam} mislukt:`, err);
    });
  }
  return { uitkomst: { ...item, status: "triggered", analysisDate }, vervolgUitgesteld };
}
