// =====================================================================
// STATUS (bijgewerkt 12 augustus 2026): GEWIRED. app/api/analysis/monthly/route.ts roept
// getClientMemory + buildClientMemoryGrounding aan op alle drie kanalen (Google, Meta, LinkedIn)
// en injecteert clientMemorySection in de prompt-grounding -- geverifieerd via grep, niet
// aangenomen. De oorspronkelijke "nog niet gewired"-status hierboven gold bij het schrijven van
// dit bestand, niet meer nu.
// =====================================================================
// ============================================================
// E1: memory-leeslaag
// ------------------------------------------------------------
// Eén ingang om per client over de tijd terug te lezen wat er is gerapporteerd
// en welke voorstellen zijn gedaan, met hun status en uitkomst. Pure leeslaag
// over bestaande opslag (client_reports en sprint_hypotheses); geen nieuwe
// persistentie. Dit is de bron die de eindevaluatie (E3) en de decision-laag
// (E5) straks consumeren, zodat zij niet elk losse tabellen hoeven te bevragen.
//
// Bewust nog niet meegenomen: sop_insights/portfolio-detail (supplementair) en
// doel-versus-realisatie (vereist targets O2 en de editie-dimensie R1).
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { channelOfSource, CHANNEL_LABEL, type InsightChannel } from "@/lib/insights/channel-of";

export interface MemoryReport {
  month: number;
  year: number;
  status: string; // draft, final, sent
  reportDate: string;
}

export interface MemoryHypothesis {
  hypothesis: string;
  status: string; // pending, accepted, rejected, completed
  source: string | null; // analysis, second_opinion, search_terms
  iceTotal: number;
  outcome: string | null;
  resultMet: boolean | null;
  learning: string | null;
  createdAt: string;
}

export interface ClientMemory {
  clientId: string;
  reports: MemoryReport[];
  hypotheses: MemoryHypothesis[];
}

/**
 * Leest de memory van een client: de rapporten-tijdlijn (nieuwste eerst) en de
 * hypotheses met hun status en uitkomst (nieuwste eerst). Faalt zacht per bron,
 * zodat een leesfout in de ene bron de andere niet blokkeert.
 */
export async function getClientMemory(
  supabase: SupabaseClient,
  clientId: string
): Promise<ClientMemory> {
  const reports: MemoryReport[] = [];
  const hypotheses: MemoryHypothesis[] = [];

  const { data: reportRows, error: reportErr } = await supabase
    .from("client_reports")
    .select("report_month, report_year, status, report_date")
    .eq("client_id", clientId)
    .order("report_date", { ascending: false });
  if (reportErr) {
    logger.error("[memory] Kon rapporten niet lezen:", reportErr.message);
  } else if (reportRows) {
    for (const r of reportRows as Record<string, unknown>[]) {
      reports.push({
        month: Number(r.report_month),
        year: Number(r.report_year),
        status: String(r.status),
        reportDate: String(r.report_date),
      });
    }
  }

  const { data: hypoRows, error: hypoErr } = await supabase
    .from("sprint_hypotheses")
    .select("hypothesis, status, source, ice_total, outcome, result_met, learning, created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  if (hypoErr) {
    logger.error("[memory] Kon hypotheses niet lezen:", hypoErr.message);
  } else if (hypoRows) {
    for (const h of hypoRows as Record<string, unknown>[]) {
      hypotheses.push({
        hypothesis: String(h.hypothesis),
        status: String(h.status),
        source: h.source == null ? null : String(h.source),
        iceTotal: h.ice_total == null ? 0 : Number(h.ice_total),
        outcome: h.outcome == null ? null : String(h.outcome),
        resultMet: h.result_met == null ? null : Boolean(h.result_met),
        learning: h.learning == null ? null : String(h.learning),
        createdAt: String(h.created_at),
      });
    }
  }

  return { clientId, reports, hypotheses };
}


// ── HYPOTHESES HOREN BIJ EEN KANAAL ─────────────────────────────────────────
//
// Het geheugen heette kanaalneutraal: "client_memory gaat over de klant, niet over een platform".
// Voor de rapporten klopt dat, voor de hypotheses niet. Een hypothese uit de Microsoft-biweekly
// noemt Microsoft-entiteiten. Op 5 december kreeg de Google-weekly van demo-greentech zo
// "pauzeer keyword 'greenhouse solutions' (broad match) in ad group GRT Generiek (import)" in
// zijn geheugen. Dat zoekwoord bestaat alleen in Microsoft (scenario S19). De weekly maakte er
// een Google-actie van met prioriteit HOOG (eval_fixtures 83-85, doorlichting december §5.4). In
// datzelfde blok stonden ook twee Meta-hypotheses (Pixel/CAPI, Blog Traffic).
//
// sprint_hypotheses heeft geen kanaalkolom, maar de bron draagt het kanaal al (meta_biweekly,
// microsoft_weekly, ...). channelOfSource is de afleiding die de UI-badges ook gebruiken, zodat
// het filter en het scherm hetzelfde kanaal noemen.
//
// Een hypothese van een ander kanaal gaat er niet in, ook niet met een label. Het blok is er om
// herhaling in DIT kanaal te voorkomen, en een label als "ander kanaal" laat de tekst met
// zoekwoord en advertentiegroep toch in de prompt staan. Dat is precies wat er de vorige keer
// misging. Wel staat er een regel met het aantal per kanaal, zodat het model niet denkt dat er
// verder niets is.

/**
 * Bronnen die over meer dan één kanaal gaan en dus in elk kanaal thuishoren. channelOfSource
 * telt de master-synthese als Google (zijn standaard voor onbekende bronnen). Hier zou dat
 * betekenen dat Meta, LinkedIn en Microsoft hem kwijtraken.
 */
const KANAALOVERSTIJGENDE_BRONNEN = new Set(["master_synthesis"]);

/** Bij welk kanaal een hypothese hoort, of "cross" als hij in elk kanaal thuishoort. */
export function kanaalVanHypothese(h: Pick<MemoryHypothesis, "source">): InsightChannel {
  const bron = (h.source ?? "").trim().toLowerCase();
  if (KANAALOVERSTIJGENDE_BRONNEN.has(bron)) return "cross";
  return channelOfSource(bron);
}

/**
 * Splitst de hypotheses in wat dit kanaal mag zien (eigen kanaal plus kanaaloverstijgend) en wat
 * van een ander kanaal is. Zonder kanaal blijft alles staan, zoals vroeger. Dat is voor een
 * aanroeper die zijn kanaal niet kent, zoals een cross-channel-synthese.
 */
export function hypothesesVoorKanaal(
  hypotheses: MemoryHypothesis[],
  kanaal: InsightChannel | undefined,
): { eigen: MemoryHypothesis[]; anderKanaal: Partial<Record<InsightChannel, number>> } {
  if (!kanaal || kanaal === "cross") return { eigen: hypotheses, anderKanaal: {} };
  const eigen: MemoryHypothesis[] = [];
  const anderKanaal: Partial<Record<InsightChannel, number>> = {};
  for (const h of hypotheses) {
    const k = kanaalVanHypothese(h);
    if (k === kanaal || k === "cross") eigen.push(h);
    else anderKanaal[k] = (anderKanaal[k] ?? 0) + 1;
  }
  return { eigen, anderKanaal };
}

// E1-wiring: formatteert ClientMemory naar een beknopt grounding-blok voor de prompt.
// Puur en los testbaar. Lege memory geeft een lege string, zodat een nieuwe klant geen
// blok en dus geen gedragswijziging krijgt. De caps (3 rapporten, 8 hypotheses, uitkomst
// geprefereerd boven recent) houden het tokenbudget in toom. De caps gelden NA het
// kanaalfilter, zodat hypotheses van andere kanalen geen plekken van dit kanaal bezetten.
export function buildClientMemoryGrounding(memory: ClientMemory, opties: { kanaal?: InsightChannel } = {}): string {
  const { eigen: hypotheses, anderKanaal } = hypothesesVoorKanaal(memory.hypotheses, opties.kanaal);
  // Bleven er alleen hypotheses van andere kanalen over, dan geen blok. Een blok met alleen de
  // telregel zegt niets over deze klant in dit kanaal, en een lege string houdt de prompt
  // byte-gelijk aan die van een klant zonder historie.
  if (memory.reports.length === 0 && hypotheses.length === 0) return "";
  const lines: string[] = ["## Eerdere analyses en hypotheses (client-geheugen)"];

  const recentReports = memory.reports.slice(0, 3);
  if (recentReports.length > 0) {
    lines.push("Recente rapporten:");
    for (const r of recentReports) lines.push(`- ${r.month}/${r.year} (${r.status})`);
  }

  // AFGEWEZEN HYPOTHESES KRIJGEN EEN GEGARANDEERDE PLEK.
  //
  // De selectie hieronder gaf voorrang aan hypotheses met een UITKOMST, en viel anders terug op de
  // acht meest recente. Een afgewezen hypothese heeft geen uitkomst -- er is niets uitgevoerd, dus
  // er valt niets te meten -- en verdween daardoor uit het geheugen zodra er acht met een uitkomst
  // stonden. Precies de verkeerde kant op: "dit is geprobeerd en het werkte niet" is nuttig, maar
  // "dit is voorgesteld en men wilde het niet" is dat óók, en dat laatste komt anders elke maand
  // terug. De slotregel van dit blok belooft dat expliciet ("niet herhalen wat al is geprobeerd").
  const afgewezen = hypotheses.filter((h) => h.status === "rejected").slice(0, 4);
  const metUitkomst = hypotheses
    .filter((h) => (h.outcome != null || h.resultMet != null) && h.status !== "rejected")
    .slice(0, 8 - afgewezen.length);
  const gecombineerd = [...afgewezen, ...metUitkomst];
  const toShow = gecombineerd.length > 0 ? gecombineerd : hypotheses.slice(0, 8);
  if (toShow.length > 0) {
    lines.push("Eerdere hypotheses en uitkomsten:");
    for (const h of toShow) {
      // Bij een afgewezen hypothese is "uitkomst" misleidend: er is nooit iets uitgevoerd. Dat
      // onderscheid moet blijven staan, anders leest een afwijzing als een mislukte poging.
      const outcome = h.status === "rejected"
        ? "afgewezen, niet uitgevoerd"
        : h.resultMet == null ? (h.outcome || h.status) : (h.resultMet ? "doel gehaald" : "doel niet gehaald");
      const learning = h.learning ? ` Learning: ${h.learning}` : "";
      lines.push(`- [${h.status}] ${h.hypothesis} (uitkomst: ${outcome}).${learning}`);
    }
  }

  const anderen = Object.entries(anderKanaal) as Array<[InsightChannel, number]>;
  if (anderen.length > 0) {
    const telling = anderen.map(([k, n]) => `${CHANNEL_LABEL[k]} ${n}`).join(", ");
    lines.push(`Niet getoond: hypotheses van andere kanalen (${telling}). Die noemen campagnes, zoekwoorden en doelgroepen van dat platform; neem ze in dit kanaal niet over als actie.`);
  }

  lines.push("Gebruik dit om niet te herhalen wat al is geprobeerd en om voort te bouwen op wat werkte of faalde. Een AFGEWEZEN hypothese is geen mislukking maar een keuze: stel hem niet opnieuw voor tenzij er nieuwe data is die de afwijzing weerlegt, en zeg dan expliciet wat er veranderd is. Verzin geen geheugen dat hier niet staat.");
  return lines.join("\n");
}
