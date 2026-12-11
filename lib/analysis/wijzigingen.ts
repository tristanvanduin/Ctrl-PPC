// De wijzigingsgeschiedenis in de prompt: wat er IN de analysemaand veranderde, en wat er NA de
// analysemaand al gedaan is.
//
// WAAROM
//
// De maandrun van 8 december (november 2026) kreeg "Recente wijzigingen (laatste 60 dagen)", gerekend
// vanaf de dag van de run. November was leeg (de sync haalde 14 dagen met 200 rijen, en die waren
// allemaal van 1 december), en de herstructurering van 1 december (nieuwe campagnes, een budget van
// 425 naar 65, geo naar aanwezigheid) stond er als "recent". De analyse adviseerde daarop wat de klant
// net zelf had gedaan, en las het budget van december als de stand van november.
//
// WAT HIER GEBEURT
//
// 1. Twee gelabelde blokken: "in de analysemaand" en "NA de analysemaand (al uitgevoerd)". Een actie
//    die een wijziging uit het tweede blok herhaalt, is "evalueer het effect", geen nieuw advies.
// 2. Een wijziging na de analysemaand is ook een waarschuwing over de stand: instellingen van vandaag
//    (budget, biedstrategie, status) zijn niet die van de analysemaand.
// 3. De status van de bron: per sync 30 dagen terug (lib/api/google-ads.ts, WIJZIGINGEN_VENSTER_DAGEN),
//    wat ouder is staat er alleen als een eerdere sync het bewaarde. Was de laatste ophaal afgekapt
//    (sync_runs.dataset_results), dan staat dat erbij en mag de analyse nooit "geen wijzigingen" zeggen.
//    Is een blok leeg terwijl de geschiedenis die maand niet dekt, dan zegt de sectie "onbekend", niet
//    "geen wijzigingen".

import type { SupabaseClient } from "@supabase/supabase-js";
import { alleRijen } from "@/lib/analysis/db-veilig";

export interface WijzigingRij {
  change_datetime: string;
  change_type?: string | null;
  resource_type?: string | null;
  campaign_name?: string | null;
  old_value?: string | null;
  new_value?: string | null;
}

export interface WijzigingenSplitsing {
  inMaand: WijzigingRij[];
  naMaand: WijzigingRij[];
}

/** De eerste dag van de maand van een datum (YYYY-MM-01). */
const maandBegin = (datum: string): string => `${datum.slice(0, 7)}-01`;

/**
 * Splitst de rijen op de analysemaand (de maand van `periodEnd`). Rijen vóór de analysemaand vallen
 * weg: die zijn geen stand van de maand en geen uitgevoerde wijziging erna.
 */
export function splitsWijzigingen(rijen: readonly WijzigingRij[], periodEnd: string): WijzigingenSplitsing {
  const begin = maandBegin(periodEnd);
  const eind = periodEnd.slice(0, 10);
  const inMaand: WijzigingRij[] = [];
  const naMaand: WijzigingRij[] = [];
  for (const r of rijen) {
    const dag = String(r.change_datetime ?? "").slice(0, 10);
    if (!dag) continue;
    if (dag >= begin && dag <= eind) inMaand.push(r);
    else if (dag > eind) naMaand.push(r);
  }
  const nieuwsteEerst = (a: WijzigingRij, b: WijzigingRij) => String(b.change_datetime).localeCompare(String(a.change_datetime));
  return { inMaand: inMaand.sort(nieuwsteEerst), naMaand: naMaand.sort(nieuwsteEerst) };
}

const MICROS_LABEL: Record<string, string> = { amount: "budget", cpcBid: "max. CPC", targetCpa: "doel-CPA", cpmBid: "max. CPM", targetCpm: "doel-CPM" };
const NL2 = new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Een bedrag in micros (de eenheid van de API: 425000000 is 425) als bedrag. Op 11 december 2026 stond in de analyse
 * "budgetverhoging naar 425000000 micros" (jury, punt i): het model kreeg de ruwe JSON van de wijzigingsgeschiedenis.
 * Een waarde met alleen micros-velden wordt "budget 425,00"; anders blijven de andere velden staan, met de micros
 * omgerekend. Bedragen in de valuta van het account.
 */
export function zonderMicros(v: string): string {
  const velden: string[] = [];
  let alleenMicros = true;
  const loop = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    for (const [k, w] of Object.entries(x as Record<string, unknown>)) {
      const m = /^(\w+)Micros$/.exec(k);
      if (m && w !== null && w !== "" && Number.isFinite(Number(w))) velden.push(`${MICROS_LABEL[m[1]] ?? m[1]} ${NL2.format(Number(w) / 1e6)}`);
      else if (w && typeof w === "object") loop(w);
      else alleenMicros = false;
    }
  };
  try {
    const json = JSON.parse(v);
    loop(json);
  } catch {
    return v.replace(/\b(\d{5,})\s*micros\b/gi, (_m, n: string) => NL2.format(Number(n) / 1e6));
  }
  if (velden.length === 0) return v;
  return alleenMicros ? velden.join(", ") : `${velden.join(", ")} (${v.replace(/"(\w+)Micros":"?(\d+)"?/g, (_m, k: string, n: string) => `"${k}":${Number(n) / 1e6}`)})`;
}

function waarde(v: string | null | undefined): string {
  return v && v !== '""' ? zonderMicros(v) : "-";
}

function regel(r: WijzigingRij): string {
  const dag = String(r.change_datetime ?? "").slice(0, 10) || "onbekend";
  const soort = r.change_type || r.resource_type || "wijziging";
  return `- ${dag}: ${soort}${r.resource_type && r.change_type ? ` (${r.resource_type})` : ""} op ${r.campaign_name || "onbekende campagne"}, van ${waarde(r.old_value)} naar ${waarde(r.new_value)}`;
}

/**
 * Een blok met hooguit `max` losse regels; daarna per dag, campagne en soort geteld. Een
 * herstructurering is honderden rijen op één dag: die gaan als "37x AD_GROUP_CRITERION CREATE" mee.
 */
function blok(rijen: readonly WijzigingRij[], max: number): string[] {
  if (rijen.length <= max) return rijen.map(regel);
  // Budget- en campagnewijzigingen eerst als losse regel: in de herstructurering van 1 december stond
  // de budgetwijziging (425 naar 65) als vroegste van 200 rijen, en viel hij anders in de telling.
  const gewicht = (r: WijzigingRij) => (r.resource_type === "CAMPAIGN_BUDGET" ? 0 : r.resource_type === "CAMPAIGN" ? 1 : 2);
  const geordend = [...rijen].sort((a, b) => gewicht(a) - gewicht(b));
  const los = geordend.slice(0, max).map(regel);
  const rest = new Map<string, number>();
  for (const r of geordend.slice(max)) {
    const k = `${String(r.change_datetime).slice(0, 10)}: ${r.resource_type || "?"} ${r.change_type || "?"} op ${r.campaign_name || "onbekende campagne"}`;
    rest.set(k, (rest.get(k) ?? 0) + 1);
  }
  return [...los, `- en ${rijen.length - max} meer, geteld:`, ...[...rest.entries()].map(([k, n]) => `  - ${n}x ${k}`)];
}

/** Plafond per blok bij het lezen (in de analysemaand en erna, elk apart). */
export const WIJZIGINGEN_LEES_MAX = 5_000;

/**
 * De wijzigingen van de analysemaand en die erna, in TWEE lezingen, elk doorgebladerd.
 *
 * Tot de review van fase A was dit één query, nieuwste eerst, met limit 2000 (en PostgREST geeft er
 * hooguit 1.000). Had de periode na de maand meer rijen (een herstructurering of een bulk aan
 * uitsluitingen: 369 CREATE-criteria op twee dagen bij de klant van de maandrun), dan viel de hele
 * analysemaand weg, en schreef de sectie "Geen wijzigingen gevonden in deze maand".
 */
export async function laadWijzigingenVoorMaand(
  supabase: SupabaseClient,
  clientId: string,
  periodEnd: string,
  vandaag: string,
  max = WIJZIGINGEN_LEES_MAX
): Promise<{ inMaand: WijzigingRij[]; naMaand: WijzigingRij[]; inMaandAfgekapt: boolean; naMaandAfgekapt: boolean }> {
  const lees = (van: string, tot: string, naam: string) => alleRijen<WijzigingRij>(
    (a, z) => supabase
      .from("ads_change_history")
      .select("change_datetime, change_type, campaign_name, old_value, new_value, resource_type")
      .eq("client_id", clientId)
      .gte("change_datetime", van)
      .lte("change_datetime", tot)
      .order("change_datetime", { ascending: false })
      .order("id", { ascending: false })
      .range(a, z),
    naam,
    { max }
  );
  const eind = periodEnd.slice(0, 10);
  const dagNa = new Date(Date.parse(`${eind}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const [binnen, erna] = await Promise.all([
    lees(maandBegin(periodEnd), `${eind}T23:59:59.999`, "ads_change_history (analysemaand)"),
    dagNa <= vandaag ? lees(dagNa, `${vandaag}T23:59:59.999`, "ads_change_history (na de analysemaand)") : Promise.resolve({ rijen: [] as WijzigingRij[], afgekapt: false }),
  ]);
  return { inMaand: binnen.rijen, naMaand: erna.rijen, inMaandAfgekapt: binnen.afgekapt, naMaandAfgekapt: erna.afgekapt };
}

export interface WijzigingenSectieInvoer {
  rijen: readonly WijzigingRij[];
  periodEnd: string;
  /** De lezing van de analysemaand raakte het plafond: de telling is onvolledig. */
  inMaandLezingAfgekapt?: boolean;
  /** De lezing na de analysemaand raakte het plafond. */
  naMaandLezingAfgekapt?: boolean;
  /** true: de laatste ophaal was afgekapt; null: onbekend (geen syncrun met deze dataset gevonden). */
  afgekapt: boolean | null;
  /** De vroegste wijziging die er staat (alle rijen van de klant), voor de dekking van de bron. */
  oudsteBekend?: string | null;
  maxRegels?: number;
}

/** De sectie voor de prompt. Leeg als er geen enkele rij is en de bron niet afgekapt was. */
export function wijzigingenSectie(invoer: WijzigingenSectieInvoer): string {
  const { inMaand, naMaand } = splitsWijzigingen(invoer.rijen, invoer.periodEnd);
  const max = invoer.maxRegels ?? 25;
  const maand = invoer.periodEnd.slice(0, 7);
  const begin = maandBegin(invoer.periodEnd);
  const dektMaand = invoer.oudsteBekend ? invoer.oudsteBekend.slice(0, 10) <= begin : false;
  if (inMaand.length === 0 && naMaand.length === 0 && invoer.afgekapt !== true) return "";

  const lines: string[] = ["", "", "## Wijzigingen in het account (Google Ads-wijzigingsgeschiedenis)"];
  const bron = invoer.afgekapt === true
    ? "AFGEKAPT: de laatste ophaal kwam niet volledig binnen. Zeg nooit dat er geen wijzigingen waren; een leeg blok betekent hier \"onbekend\"."
    : invoer.afgekapt === null
      ? "Of de laatste ophaal volledig was, is niet bekend. Een leeg blok betekent \"onbekend\", niet \"geen wijzigingen\"."
      : "De laatste ophaal was volledig.";
  lines.push(`Bron: per synchronisatie de wijzigingen van de laatste 30 dagen, aangevuld met wat eerdere synchronisaties bewaarden${invoer.oudsteBekend ? ` (vroegste bewaarde wijziging: ${invoer.oudsteBekend.slice(0, 10)})` : ""}. ${bron}`);

  lines.push("", `### Wijzigingen in de analysemaand (${maand})`);
  if (invoer.inMaandLezingAfgekapt) lines.push(`- Meer dan ${inMaand.length} wijzigingen; hieronder een deel. Trek geen conclusie uit wat ontbreekt.`);
  if (inMaand.length > 0) lines.push(...blok(inMaand, max));
  else lines.push(dektMaand && invoer.afgekapt === false && !invoer.inMaandLezingAfgekapt
    ? "- Geen wijzigingen gevonden in deze maand."
    : `- Onbekend: de bewaarde geschiedenis dekt ${maand} niet (helemaal). Trek geen conclusie uit het ontbreken van wijzigingen.`);

  if (naMaand.length > 0) {
    lines.push("", `### Wijzigingen NA de analysemaand (al uitgevoerd, ${naMaand[naMaand.length - 1].change_datetime.slice(0, 10)} t/m ${naMaand[0].change_datetime.slice(0, 10)})`);
    lines.push("Deze wijzigingen zijn al gedaan. Adviseer ze niet opnieuw: een actie op een campagne of instelling die hier staat, wordt \"evalueer het effect van de wijziging van [datum]\". De instellingen van vandaag (budget, biedstrategie, status) zijn daardoor NIET de stand van de analysemaand; lees ze niet als de stand van toen.");
    if (invoer.naMaandLezingAfgekapt) lines.push(`- Meer dan ${naMaand.length} wijzigingen; hieronder de nieuwste.`);
    lines.push(...blok(naMaand, max));
  }
  return lines.join("\n");
}

/**
 * Of de laatste ophaal van de wijzigingsgeschiedenis afgekapt was, uit sync_runs.dataset_results
 * (lib/sync/orchestrator.ts zet `afgekapt` op de dataset). null: geen run met die dataset gevonden,
 * of de lezing faalde.
 */
export async function leesWijzigingenAfgekapt(supabase: SupabaseClient, clientId: string): Promise<boolean | null> {
  try {
    const { data, error } = await supabase
      .from("sync_runs")
      .select("dataset_results, started_at")
      .eq("client_id", clientId)
      .order("started_at", { ascending: false })
      .limit(10);
    if (error || !data) return null;
    return afgekaptUitRuns(data as Array<{ dataset_results?: unknown }>);
  } catch {
    return null;
  }
}

/** De pure kern: de eerste (nieuwste) run met een geslaagde ads_change_history beslist. */
export function afgekaptUitRuns(runs: ReadonlyArray<{ dataset_results?: unknown }>): boolean | null {
  for (const run of runs) {
    const lijst = Array.isArray(run.dataset_results) ? run.dataset_results as Array<Record<string, unknown>> : [];
    const ch = lijst.find((d) => d?.name === "ads_change_history");
    if (!ch) continue;
    if (ch.success !== true) continue;
    // Zonder het veld: een run van vóór 9 december (14 dagen, 200 rijen); of dat alles was, is onbekend.
    return typeof ch.afgekapt === "boolean" ? ch.afgekapt : null;
  }
  return null;
}
