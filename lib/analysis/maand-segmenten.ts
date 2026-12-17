// Segmenten, periodes en rangordes voor de maandanalyse, deterministisch voorberekend.
//
// WAAROM
//
// De eerste echte maandanalyse (Meubelvoorbeeld.com, november 2026) had vier fouten die allemaal
// uit de invoer kwamen, niet uit het model:
//
// 1. "De hoogste non-converting search term is 'alfa leather sectional'" (339,72). Volgens
//    ads_search_terms_monthly staat die term op plaats 6; "bravo furniture" (839,75), "bravo
//    leather furniture", "alfa", "bravo leather" en "alfa furniture" staan hoger. Het model
//    kreeg 500 rijen uit ads_search_terms_wasteful met select *, onder de kop "top 30", inclusief
//    rijen uit december, en moest zelf rangschikken.
// 2. Het uuradvies ("zondag 12-16 ROAS 11,70x", "zondag +20%, avonden -40%") stond op
//    ads_ad_schedule_performance, dat één periode heeft: 2025-10-01 t/m 2026-12-08. De analyse
//    noemde het "de laatste 2 maanden" en "de afgelopen 4 maanden". De route haalde de 200 duurste
//    uurcellen op, dus het blok zondag 12-16 miste uren. En 85% van de waarde zat in twee
//    uurcellen: een paar orders.
// 3. Stap 7 stuurde twee keer ongeveer 163.000 prompttokens: de 500 zoektermrijen plus 300
//    keywordrijen met alle kolommen (id, client_id, synced_at ...). Dat was 0,25 van de 0,54 euro.
// 4. Apparaatadvies op één maand lead-CPA, zonder te zeggen hoeveel conversies erachter zaten.
//
// Hier staan de functies die de route gebruikt om de rijen vooraf samen te vatten: per term over
// de focusmaand opgeteld, gerangschikt en met een vaste kolomlijst; het uurschema per dag en dagdeel
// met de echte periode en een minimum aantal conversies per segment.
//
// Geen valutateken: de opmaak van bedragen is van het valutaspoor.

import type { SupabaseClient } from "@supabase/supabase-js";
import { safeDiv } from "@/lib/util/math";
import { toPromptTable } from "@/lib/analysis/prompt-table";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { isOntbrekendeKolom } from "@/lib/analysis/o2-targets-cost";

/** Onder dit aantal conversies in een segment geen uur- of apparaatadvies, maar "te weinig data". */
export const MIN_CONVERSIES_PER_SEGMENT = 30;
/** Rijen die stap 7 per tabel meekrijgt. */
export const MAX_RIJEN_STAP7 = 30;

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown): string => String(v ?? "");
const r2 = (v: number): number => Math.round(v * 100) / 100;
const nl = (v: number | null, dec = 0): string =>
  v == null ? "n.v.t." : new Intl.NumberFormat("nl-NL", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);

function inMaand(datum: unknown, focusMaand: string): boolean {
  return s(datum).slice(0, 7) === focusMaand;
}

// ── Zoektermen ──────────────────────────────────────────────────────────────

/**
 * De zoektermen per maand (ads_search_terms_monthly), gepagineerd en met een vaste volgorde.
 * Zonder paginering kapt PostgREST af op 1.000 rijen: de maandrun had voor november 1.139 rijen, en
 * de 139 die wegvielen waren willekeurig (geen order). Viel daar een rij van de duurste term tussen,
 * dan klopte "rang 1" weer niet. `afgekapt` is true boven het plafond; de route meldt dat.
 */
/**
 * De kolommen van laadZoektermenMaanden. campaign_id hoort erbij: de invariant "zoektermen niet
 * groter dan hun campagne" (lib/sync/invarianten.ts) sleutelt erop, en zonder dat veld liet de
 * maandroute de termen van een campagne met 133.506 termvertoningen tegen 4.845 campagnevertoningen
 * gewoon door.
 */
export const ZOEKTERMEN_MAAND_KOLOMMEN = "month, campaign_id, search_term, campaign_name, ad_group_name, impressions, match_type, cost, clicks, conversions";

export async function laadZoektermenMaanden(
  supabase: SupabaseClient,
  clientId: string,
  vanDatum: string,
  totDatum: string,
  max = 20_000
): Promise<{ data: Record<string, unknown>[]; afgekapt: boolean }> {
  // Eerst met de kolommen van migratie 135 (term_status, match_source: de lezers termenZonderConversies en rangordeRegel);
  // ontbreken die nog (42703, PGRST204), dan zonder. Zonder dit bereikten ze de maandanalyse nooit (review pakket 1).
  try {
    return await laadZoektermenMet(supabase, clientId, vanDatum, totDatum, max, `${ZOEKTERMEN_MAAND_KOLOMMEN}, ${ZOEKTERMEN_KOLOMMEN_135}`);
  } catch (e) {
    if (!isOntbrekendeKolom({ message: e instanceof Error ? e.message : String(e) })) throw e;
    return laadZoektermenMet(supabase, clientId, vanDatum, totDatum, max, ZOEKTERMEN_MAAND_KOLOMMEN);
  }
}

/** De kolommen van ads_search_terms_monthly die migratie 135 toevoegt (GEDRAAID op 10 december 2026). */
export const ZOEKTERMEN_KOLOMMEN_135 = "term_status, match_source";

async function laadZoektermenMet(
  supabase: SupabaseClient, clientId: string, vanDatum: string, totDatum: string, max: number, kolommen: string,
): Promise<{ data: Record<string, unknown>[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Record<string, unknown>>(
    (van, tot) => supabase
      .from("ads_search_terms_monthly")
      .select<string, Record<string, unknown>>(kolommen)
      .eq("client_id", clientId)
      .gte("month", vanDatum)
      .lte("month", totDatum)
      .order("month")
      .order("id")
      .range(van, tot),
    "ads_search_terms_monthly",
    { max }
  );
  return { data: rijen, afgekapt };
}

export interface ZoektermRij {
  rang: number;
  search_term: string;
  campaign_name: string;
  ad_group_name: string;
  match_type: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  /** In hoeveel campagnes de term in de focusmaand zonder conversies liep (uit de maandtabel); afwezig = onbekend. */
  campagnes?: number;
  /**
   * Pakket 1 (migratie 135, search_term_view.status): de term is al uitgesloten (EXCLUDED of ADDED_EXCLUDED) in elke
   * advertentiegroep waar hij liep. Dan is "sluit hem uit" geen actie meer: het geld is uitgegeven vóór de uitsluiting.
   * Afwezig: niet gemeten (rij van vóór 135) of niet overal uitgesloten.
   */
  al_uitgesloten?: boolean;
  /**
   * Pakket 1 (migratie 135, segments.search_term_match_source): de term liep in de focusmaand ALLEEN via de uitbreiding
   * van Google (AI Max, DSA), nooit via een eigen zoekwoord. Dan is de ingreep ook de instelling van die uitbreiding, niet
   * alleen een uitsluiting. Afwezig: niet gemeten (rij van vóór 135) of (ook) via een eigen zoekwoord.
   * https://developers.google.com/google-ads/api/reference/rpc/v23/SearchTermMatchSourceEnum.SearchTermMatchSource
   */
  alleen_via_uitbreiding?: boolean;
}

/** De matchbronnen (SearchTermMatchSource, v23) die een uitbreiding van Google zijn, geen zoekwoord van de adverteerder. */
const UITBREIDING_BRON = /^(AI_MAX_BROAD_MATCH|AI_MAX_KEYWORDLESS|DYNAMIC_SEARCH_ADS)$/;

/**
 * Per zoekterm (klein) het aantal campagnes waarin hij in de focusmaand kosten had zonder conversies,
 * uit ads_search_terms_monthly. ads_search_terms_wasteful telt een term op over campagnes heen en
 * zet de naam van de duurste rij erbij (wastefulPerTerm in de sync): 'bravo furniture' stond er met
 * 839,75 bij de ene campagne, terwijl daarvan 9,40 in een andere zat.
 */
export function campagnesPerTerm(maandRijen: readonly Record<string, unknown>[], focusMaand: string): Map<string, number> {
  const per = new Map<string, Set<string>>();
  for (const r of maandRijen) {
    if (!inMaand(r.month, focusMaand) || n(r.conversions) > 0 || n(r.cost) <= 0) continue;
    const term = s(r.search_term).toLowerCase().trim();
    const campagne = s(r.campaign_id) || s(r.campaign_name);
    if (!term || !campagne) continue;
    const set = per.get(term) ?? new Set<string>();
    set.add(campagne);
    per.set(term, set);
  }
  return new Map([...per].map(([t, set]) => [t, set.size]));
}

/**
 * ads_search_terms_wasteful (kolom week_start) beperkt tot de focusmaand en per term, campagne en
 * advertentiegroep opgeteld, duurste eerst. De veldnamen blijven die van de tabel: de
 * zoekterm-toets van de route leest dezelfde rijen.
 */
export function verspillendeTermenInFocusmaand(rijen: readonly Record<string, unknown>[], focusMaand: string, perTerm?: ReadonlyMap<string, number>): ZoektermRij[] {
  const perSleutel = new Map<string, ZoektermRij>();
  for (const rij of rijen) {
    if (!inMaand(rij.week_start ?? rij.month, focusMaand)) continue;
    const sleutel = [s(rij.search_term).toLowerCase(), s(rij.campaign_name), s(rij.ad_group_name)].join("\u0001");
    const t = perSleutel.get(sleutel) ?? {
      rang: 0, search_term: s(rij.search_term), campaign_name: s(rij.campaign_name), ad_group_name: s(rij.ad_group_name),
      match_type: s(rij.match_type), impressions: 0, clicks: 0, cost: 0, conversions: 0,
    };
    t.impressions += n(rij.impressions);
    t.clicks += n(rij.clicks);
    t.cost += n(rij.cost);
    t.conversions += n(rij.conversions);
    perSleutel.set(sleutel, t);
  }
  const uit = rangschik([...perSleutel.values()]);
  if (!perTerm) return uit;
  return uit.map((r) => {
    const aantal = perTerm.get(r.search_term.toLowerCase().trim());
    return aantal != null ? { ...r, campagnes: aantal } : r;
  });
}

function rangschik(rijen: ZoektermRij[]): ZoektermRij[] {
  return rijen
    .map((r) => ({ ...r, cost: r2(r.cost) }))
    .sort((a, b) => b.cost - a.cost || a.search_term.localeCompare(b.search_term))
    .map((r, i) => ({ ...r, rang: i + 1 }));
}

/**
 * De termen zonder conversies in de focusmaand uit ads_search_terms_monthly, per term opgeteld
 * over campagnes en matchtypes. Dit is de rangorde waar "hoogste" en "op één na" naar verwijzen.
 */
export function termenZonderConversies(rijen: readonly Record<string, unknown>[], focusMaand: string): ZoektermRij[] {
  const perTerm = new Map<string, ZoektermRij>();
  // Per term: alle rijen met een gemeten status uitgesloten? (pakket 1, migratie 135)
  const status = new Map<string, { gemeten: number; uitgesloten: number; rijen: number; bronGemeten: number; alleenUitbreiding: number }>();
  for (const rij of rijen) {
    if (!inMaand(rij.month, focusMaand)) continue;
    const sleutel = s(rij.search_term).toLowerCase().trim();
    if (!sleutel) continue;
    const st = status.get(sleutel) ?? { gemeten: 0, uitgesloten: 0, rijen: 0, bronGemeten: 0, alleenUitbreiding: 0 };
    st.rijen += 1;
    const ts = s(rij.term_status).toUpperCase();
    if (ts) { st.gemeten += 1; if (ts === "EXCLUDED" || ts === "ADDED_EXCLUDED") st.uitgesloten += 1; }
    // De matchbron is een gesorteerde set per rij ("AI_MAX_BROAD_MATCH,ADVERTISER_PROVIDED_KEYWORD"; aggregateSearchTermsByMonth).
    const bronnen = s(rij.match_source).toUpperCase().split(",").map((x) => x.trim()).filter(Boolean);
    if (bronnen.length > 0) { st.bronGemeten += 1; if (bronnen.every((b) => UITBREIDING_BRON.test(b))) st.alleenUitbreiding += 1; }
    status.set(sleutel, st);
    const t = perTerm.get(sleutel) ?? {
      rang: 0, search_term: s(rij.search_term), campaign_name: "", ad_group_name: "", match_type: "", impressions: 0, clicks: 0, cost: 0, conversions: 0,
    };
    t.impressions += n(rij.impressions);
    t.clicks += n(rij.clicks);
    t.cost += n(rij.cost);
    t.conversions += n(rij.conversions);
    perTerm.set(sleutel, t);
  }
  return rangschik([...perTerm.values()].filter((t) => t.conversions === 0 && t.cost > 0)).map((t) => {
    const st = status.get(t.search_term.toLowerCase().trim());
    if (!st) return t;
    return {
      ...t,
      ...(st.gemeten === st.rijen && st.uitgesloten === st.rijen ? { al_uitgesloten: true } : {}),
      ...(st.bronGemeten === st.rijen && st.alleenUitbreiding === st.rijen ? { alleen_via_uitbreiding: true } : {}),
    };
  });
}

/** De rangorde in woorden, zodat de prompt niet zelf hoeft te sorteren. */
export function rangordeRegel(rijen: readonly ZoektermRij[], aantal = 10): string {
  if (rijen.length === 0) return "Geen zoektermen zonder conversies in deze maand.";
  const uitgesloten = rijen.slice(0, aantal).some((r) => r.al_uitgesloten);
  const uitbreiding = rijen.slice(0, aantal).some((r) => r.alleen_via_uitbreiding && !r.al_uitgesloten);
  return `Rangorde op kosten (berekend, 1 = hoogste): ${rijen.slice(0, aantal).map((r) => `${r.rang}. '${r.search_term}' ${nl(r.cost, 2)}${r.al_uitgesloten ? " (al uitgesloten)" : r.alleen_via_uitbreiding ? " (alleen via AI Max of DSA)" : ""}`).join("; ")}. Noem een term alleen "de hoogste" als hij hier rang 1 heeft.${uitgesloten ? " Een term met \"(al uitgesloten)\" is in Google Ads al uitgesloten: stel hem niet opnieuw als uitsluiting voor." : ""}${uitbreiding ? " Een term met \"(alleen via AI Max of DSA)\" kwam niet via een eigen zoekwoord binnen maar via de uitbreiding van Google (gemeten): noem naast een uitsluiting ook de instelling van die uitbreiding." : ""}`;
}

const ZOEKTERM_KOLOMMEN = ["rang", "search_term", "campaign_name", "ad_group_name", "match_type", "impressions", "clicks", "cost"] as const;

export function zoektermTabel(rijen: readonly ZoektermRij[]): string {
  // Een term die over meer campagnes is opgeteld, staat niet als bedrag van één campagne in de prompt.
  const vast = rijen.map((r) => Object.fromEntries(ZOEKTERM_KOLOMMEN.map((k) => [k,
    k === "campaign_name" && (r.campagnes ?? 1) > 1 ? `${r.campaign_name} (bedrag opgeteld over ${r.campagnes} campagnes)` : r[k]])));
  return toPromptTable(vast, { maxRijen: MAX_RIJEN_STAP7, compact: true });
}

// ── Zoekwoorden ─────────────────────────────────────────────────────────────

export interface ZoekwoordRij {
  keyword_text: string;
  match_type: string;
  campaign_name: string;
  ad_group_name: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  cost_vorige_maand: number;
  conversions_vorige_maand: number;
  quality_score: number | null;
}

/**
 * ads_keyword_performance_monthly per zoekwoord samengevat: de focusmaand met de maand ervoor
 * ernaast, duurste eerst, zonder id's en tijdstempels. Vervangt 300 ruwe rijen in de prompt.
 */
export function zoekwoordenGeaggregeerd(rijen: readonly Record<string, unknown>[], focusMaand: string, vorigeMaand: string): ZoekwoordRij[] {
  const perSleutel = new Map<string, ZoekwoordRij>();
  for (const rij of rijen) {
    const maand = s(rij.month).slice(0, 7);
    if (maand !== focusMaand && maand !== vorigeMaand) continue;
    const sleutel = [s(rij.keyword_text).toLowerCase(), s(rij.match_type), s(rij.campaign_name), s(rij.ad_group_name)].join("\u0001");
    const k = perSleutel.get(sleutel) ?? {
      keyword_text: s(rij.keyword_text), match_type: s(rij.match_type), campaign_name: s(rij.campaign_name), ad_group_name: s(rij.ad_group_name),
      impressions: 0, clicks: 0, cost: 0, conversions: 0, cost_vorige_maand: 0, conversions_vorige_maand: 0, quality_score: null,
    };
    if (maand === focusMaand) {
      k.impressions += n(rij.impressions);
      k.clicks += n(rij.clicks);
      k.cost += n(rij.cost);
      k.conversions += n(rij.conversions);
      if (rij.quality_score != null) k.quality_score = n(rij.quality_score);
    } else {
      k.cost_vorige_maand += n(rij.cost);
      k.conversions_vorige_maand += n(rij.conversions);
    }
    perSleutel.set(sleutel, k);
  }
  return [...perSleutel.values()]
    .map((k) => ({ ...k, cost: r2(k.cost), cost_vorige_maand: r2(k.cost_vorige_maand), conversions: r2(k.conversions), conversions_vorige_maand: r2(k.conversions_vorige_maand) }))
    .sort((a, b) => b.cost - a.cost);
}

export function zoekwoordTabel(rijen: readonly ZoekwoordRij[]): string {
  return toPromptTable(rijen as unknown as Record<string, unknown>[], { maxRijen: MAX_RIJEN_STAP7, compact: true });
}

/** De vergelijking tussen matchtypes, voorberekend: het model hoeft geen totalen op te tellen. */
export function matchtypeVergelijking(rijen: readonly ZoekwoordRij[]): string {
  const per = new Map<string, { impressions: number; clicks: number; cost: number; conversions: number }>();
  for (const r of rijen) {
    const t = per.get(r.match_type || "ONBEKEND") ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
    t.impressions += r.impressions; t.clicks += r.clicks; t.cost += r.cost; t.conversions += r.conversions;
    per.set(r.match_type || "ONBEKEND", t);
  }
  if (per.size === 0) return "";
  const regels = [...per.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([type, t]) =>
    `- ${type}: ${nl(t.impressions)} impressies, ${nl(t.clicks)} klikken, kosten ${nl(t.cost, 2)}, ${nl(t.conversions, 1)} conversies, CTR ${nl(safeDiv(t.clicks, t.impressions) == null ? null : safeDiv(t.clicks, t.impressions)! * 100, 2)}%, CPC ${nl(safeDiv(t.cost, t.clicks), 2)}, CPA ${nl(safeDiv(t.cost, t.conversions), 2)}`
  );
  return ["Per matchtype in de focusmaand (berekend; gebruik deze getallen voor elke vergelijking tussen matchtypes):", ...regels].join("\n");
}

// ── Uurschema ───────────────────────────────────────────────────────────────

const DAGDELEN: Array<{ naam: string; van: number; tot: number }> = [
  { naam: "nacht 0-6", van: 0, tot: 6 },
  { naam: "ochtend 6-12", van: 6, tot: 12 },
  { naam: "middag 12-18", van: 12, tot: 18 },
  { naam: "avond 18-24", van: 18, tot: 24 },
];
const DAGEN = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

export interface SchemaBlok {
  dag: string;
  dagdeel: string;
  kosten: number;
  conversies: number;
  waarde: number;
  roas: number | null;
  cpa: number | null;
  /** Aandeel van de waarde in de grootste uurcel van dit blok (0-1). */
  waardeInGrootsteUur: number | null;
  genoegData: boolean;
}

export interface SchemaSamenvatting {
  periodes: string[];
  blokken: SchemaBlok[];
}

export function schemaSamenvatting(rijen: readonly Record<string, unknown>[], minConversies = MIN_CONVERSIES_PER_SEGMENT): SchemaSamenvatting {
  const periodes = [...new Set(rijen.map((r) => `${s(r.period_start).slice(0, 10)} t/m ${s(r.period_end).slice(0, 10)}`).filter((p) => p !== " t/m "))].sort();
  const blokken = new Map<string, SchemaBlok & { uren: Map<number, number> }>();
  for (const r of rijen) {
    const dag = s(r.day_of_week).toUpperCase();
    const uur = n(r.hour_of_day);
    const deel = DAGDELEN.find((d) => uur >= d.van && uur < d.tot);
    if (!deel) continue;
    const sleutel = `${dag}|${deel.naam}`;
    const b = blokken.get(sleutel) ?? { dag, dagdeel: deel.naam, kosten: 0, conversies: 0, waarde: 0, roas: null, cpa: null, waardeInGrootsteUur: null, genoegData: false, uren: new Map() };
    b.kosten += n(r.cost);
    b.conversies += n(r.conversions);
    b.waarde += n(r.conversions_value);
    b.uren.set(uur, (b.uren.get(uur) ?? 0) + n(r.conversions_value));
    blokken.set(sleutel, b);
  }
  const lijst = [...blokken.values()].map(({ uren, ...b }) => ({
    ...b,
    kosten: r2(b.kosten),
    conversies: r2(b.conversies),
    waarde: r2(b.waarde),
    roas: safeDiv(b.waarde, b.kosten),
    cpa: safeDiv(b.kosten, b.conversies),
    waardeInGrootsteUur: safeDiv(Math.max(0, ...uren.values()), b.waarde),
    genoegData: b.conversies >= minConversies,
  }));
  lijst.sort((a, b) => DAGEN.indexOf(a.dag) - DAGEN.indexOf(b.dag) || a.dagdeel.localeCompare(b.dagdeel));
  return { periodes, blokken: lijst };
}

/** De blokken ("SUNDAY|middag 12-18") waarop een uur- of dagdeeladvies mag. */
export function schemaBlokkenMetAdvies(samenvatting: SchemaSamenvatting): Set<string> {
  return new Set(samenvatting.blokken.filter((b) => b.genoegData).map((b) => `${b.dag}|${b.dagdeel}`));
}

/** De stap-12-sectie: echte periode, blokken, en wat er wel en niet als advies mag. */
export function formatSchemaSectie(samenvatting: SchemaSamenvatting, minConversies = MIN_CONVERSIES_PER_SEGMENT, focusMaand?: string): string {
  if (samenvatting.blokken.length === 0) return "\n\nGeen schedule data beschikbaar.";
  const periode = samenvatting.periodes.length === 1
    ? `één periode: ${samenvatting.periodes[0]} (geen uitsplitsing per maand; noem dit NIET "de laatste 2 maanden" of "de afgelopen 4 maanden")`
    : `${samenvatting.periodes.length} periodes: ${samenvatting.periodes.join(", ")}`;
  // De sync haalt het schema op tot gisteren: zonder deze regel leest de periode als de analysemaand.
  const laatsteEinde = samenvatting.periodes.map((p) => p.slice(-10)).sort().at(-1) ?? "";
  const naFocus = focusMaand && laatsteEinde.slice(0, 7) > focusMaand
    ? `Let op: deze periode loopt door tot ${laatsteEinde}, dus voorbij ${focusMaand} en met de lopende maand erin; het is geen cijfer van ${focusMaand}. `
    : "";
  const tabel = samenvatting.blokken.map((b) => ({
    dag: b.dag,
    dagdeel: b.dagdeel,
    kosten: b.kosten,
    conversies: b.conversies,
    waarde: b.waarde,
    roas: b.roas == null ? null : Math.round(b.roas * 100) / 100,
    cpa: b.cpa == null ? null : Math.round(b.cpa * 100) / 100,
    waarde_in_grootste_uur_pct: b.waardeInGrootsteUur == null ? null : Math.round(b.waardeInGrootsteUur * 100),
    advies_toegestaan: b.genoegData ? "ja" : "te weinig data",
  }));
  const metData = samenvatting.blokken.filter((b) => b.genoegData && b.roas != null);
  const rang = [...metData].sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0));
  const geconcentreerd = metData.filter((b) => (b.waardeInGrootsteUur ?? 0) >= 0.5);
  return [
    "",
    "",
    `## Ad Schedule Performance per dag en dagdeel (berekend uit ${periode})`,
    "```",
    toPromptTable(tabel),
    "```",
    `${naFocus}Conversies zijn hier alle conversieacties samen, ook leads met een vaste waarde: uit deze tabel is niet te zien hoeveel orders erachter zitten. Zeg dat bij elk uur- of dagdeeladvies.`,
    `Regels: advies per dag of dagdeel alleen voor blokken met minstens ${minConversies} conversies ("advies_toegestaan": ja); bij de andere schrijf je "te weinig data". Kies geen losse uren binnen een blok. Rangorde op ROAS van de blokken met genoeg data (berekend): ${rang.slice(0, 5).map((b, i) => `${i + 1}. ${b.dag} ${b.dagdeel} ${nl(b.roas, 2)}`).join("; ") || "geen"}.`,
    geconcentreerd.length > 0
      ? `Let op: in ${geconcentreerd.map((b) => `${b.dag} ${b.dagdeel}`).join(", ")} zit minstens de helft van de waarde in één uur. Dat zijn waarschijnlijk enkele orders; stuur daar niet op ROAS.`
      : "",
  ].filter((r) => r !== "").join("\n");
}

/**
 * Jury maandrun 17 december 2026, verbeterpunt 8: het uurschema over twaalf maanden, met de focusmaand als eigen kolom.
 * Het advies per blok hangt aan de twaalf maanden (genoeg conversies), de focusmaand laat zien of het blok nu anders
 * loopt. Zonder rijen over twaalf maanden: null (de aanroeper valt terug op de sectie van de focusmaand).
 */
export function formatSchemaSectieJaar(jaarRijen: readonly Record<string, unknown>[], focusRijen: readonly Record<string, unknown>[], opts: { focusMaand: string; van: string; minConversies?: number }): string | null {
  const min = opts.minConversies ?? MIN_CONVERSIES_PER_SEGMENT;
  const jaar = schemaSamenvatting(jaarRijen, min);
  if (jaar.blokken.length === 0) return null;
  const focus = new Map(schemaSamenvatting(focusRijen, min).blokken.map((b) => [`${b.dag}|${b.dagdeel}`, b]));
  const maanden = new Set(jaarRijen.map((r) => s(r.period_start).slice(0, 7)).filter(Boolean));
  const tabel = jaar.blokken.map((b) => {
    const f = focus.get(`${b.dag}|${b.dagdeel}`);
    return {
      dag: b.dag,
      dagdeel: b.dagdeel,
      kosten_12m: b.kosten,
      conversies_12m: b.conversies,
      waarde_12m: b.waarde,
      roas_12m: b.roas == null ? null : Math.round(b.roas * 100) / 100,
      cpa_12m: b.cpa == null ? null : Math.round(b.cpa * 100) / 100,
      [`kosten_${opts.focusMaand}`]: f ? f.kosten : 0,
      [`conversies_${opts.focusMaand}`]: f ? f.conversies : 0,
      advies_toegestaan: b.genoegData ? "ja" : "te weinig data",
    };
  });
  const metData = jaar.blokken.filter((b) => b.genoegData && b.cpa != null);
  const opCpa = [...metData].sort((a, b) => (a.cpa ?? 0) - (b.cpa ?? 0));
  return [
    "",
    "",
    `## Ad Schedule Performance per dag en dagdeel over ${maanden.size} maanden (${opts.van} t/m ${opts.focusMaand}), met ${opts.focusMaand} als eigen kolom`,
    "```",
    toPromptTable(tabel),
    "```",
    "Conversies zijn hier alle conversieacties samen, ook leads met een vaste waarde: uit deze tabel is niet te zien hoeveel orders erachter zitten. Zeg dat bij elk uur- of dagdeeladvies.",
    `Regels: een advies per dag of dagdeel (bodaanpassing in het advertentieschema) alleen voor blokken met minstens ${min} conversies over de ${maanden.size} maanden ("advies_toegestaan": ja); noem de periode erbij ("over ${opts.van} t/m ${opts.focusMaand}"), niet "in ${opts.focusMaand}". De kolommen van ${opts.focusMaand} laten zien of een blok nu afwijkt; een oordeel op die maand alleen kan niet. Kies geen losse uren binnen een blok. Rangorde op kosten per conversie van de blokken met genoeg data (berekend, laag is goedkoop): ${opCpa.slice(0, 5).map((b, i) => `${i + 1}. ${b.dag} ${b.dagdeel} ${nl(b.cpa, 2)}`).join("; ") || "geen"}${opCpa.length > 5 ? `; duurste: ${opCpa.slice(-3).reverse().map((b) => `${b.dag} ${b.dagdeel} ${nl(b.cpa, 2)}`).join("; ")}` : ""}.`,
  ].join("\n");
}

// ── Apparaten ───────────────────────────────────────────────────────────────

/** De apparaten (MOBILE, DESKTOP, TABLET) met genoeg conversies over het venster voor een biedadvies. */
export function apparatenMetAdvies(rijen: readonly Record<string, unknown>[], focusMaand: string, minConversies = MIN_CONVERSIES_PER_SEGMENT): Set<string> {
  const conversies = new Map<string, number>();
  for (const r of rijen) {
    if (r.level != null && s(r.level).toLowerCase() !== "account") continue;
    const apparaat = s(r.device).toUpperCase();
    if (!apparaat || s(r.month).slice(0, 7) > focusMaand) continue;
    conversies.set(apparaat, (conversies.get(apparaat) ?? 0) + n(r.conversions));
  }
  return new Set([...conversies.entries()].filter(([, c]) => c >= minConversies).map(([a]) => a));
}

/** Per apparaat de conversies over het venster en in de focusmaand, met de advies-drempel. */
export function apparaatDrempelSectie(rijen: readonly Record<string, unknown>[], focusMaand: string, minConversies = MIN_CONVERSIES_PER_SEGMENT): string {
  const per = new Map<string, { kosten: number; conversies: number; waarde: number; kostenFocus: number; conversiesFocus: number; maanden: Set<string> }>();
  for (const r of rijen) {
    // Alleen accountniveau als de tabel ook campagnerijen draagt, anders tellen we dubbel.
    if (r.level != null && s(r.level).toLowerCase() !== "account") continue;
    const apparaat = s(r.device).toUpperCase();
    if (!apparaat || s(r.month).slice(0, 7) > focusMaand) continue;
    const t = per.get(apparaat) ?? { kosten: 0, conversies: 0, waarde: 0, kostenFocus: 0, conversiesFocus: 0, maanden: new Set<string>() };
    t.kosten += n(r.cost); t.conversies += n(r.conversions); t.waarde += n(r.conversions_value);
    t.maanden.add(s(r.month).slice(0, 7));
    if (inMaand(r.month, focusMaand)) { t.kostenFocus += n(r.cost); t.conversiesFocus += n(r.conversions); }
    per.set(apparaat, t);
  }
  if (per.size === 0) return "";
  const regels = [...per.entries()].sort((a, b) => b[1].kosten - a[1].kosten).map(([apparaat, t]) => {
    const genoeg = t.conversies >= minConversies;
    return `- ${apparaat}: ${t.maanden.size} maanden samen ${nl(t.conversies, 1)} conversies, CPA ${nl(safeDiv(t.kosten, t.conversies), 2)}, ROAS ${nl(safeDiv(t.waarde, t.kosten), 2)}; in ${focusMaand} ${nl(t.conversiesFocus, 1)} conversies. ${genoeg ? "Advies toegestaan op dit venster." : "Te weinig data voor een apparaatadvies."}`;
  });
  return [
    "",
    `## Apparaten over het hele venster (berekend; drempel ${minConversies} conversies per apparaat)`,
    ...regels,
    "Baseer een biedaanpassing per apparaat op het hele venster, niet op één maand, en alleen waar advies is toegestaan. Bestaan de conversies grotendeels uit leads met een vaste waarde, zeg dat erbij.",
  ].join("\n");
}

// ── Week-claims ─────────────────────────────────────────────────────────────

const WEEKCLAIM = /\s*[-–]\s*(?:In|in) week [^,.;]*?(?:is een breuklijn te identificeren)[^]*$/;
const SINDS_WEEK = /\bsinds (?:de )?week(?: van)? ([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2})\b/gi;

/**
 * Haalt een weekclaim uit een logregel als er geen weekdata per entiteit is. Het sjabloon van de
 * SOP vraagt "In week [..] is een breuklijn te identificeren, sinds dit moment ..." en het model
 * vult het in, ook zonder bron: "In week 2026-11-16 is een breuklijn te identificeren" stond in
 * de run terwijl er voor dat account geen campagnecijfers per week bestaan.
 */
export function zonderWeekclaim(regel: string): string {
  return regel
    .replace(WEEKCLAIM, "")
    .replace(SINDS_WEEK, (_m, w: string) => (/^\d{4}-\d{2}-\d{2}$/.test(w) ? `sinds de maand van ${w.slice(0, 7)}` : "sinds de vorige maand"))
    .trim();
}

/**
 * Een claim over een week ("in week 2026-11-16", "sinds week 47"). `accountWeken`: de week_start-data van de hele weken van
 * het ACCOUNT binnen de focusmaand (ronde 3, weekverdeling.ts): een claim over precies zo'n week heeft wel een bron en telt
 * niet. Een weeknummer of een andere datum blijft een claim zonder bron.
 */
export function bevatWeekclaim(tekst: string, accountWeken: ReadonlySet<string> = new Set()): boolean {
  // Eerst de week in gewone taal ("in de week van 23 november", "de week van 23 t/m 29 november 2026"): een dag binnen
  // een hele week van het account heeft een bron (review ronde 3, K3: stap 1 krijgt de weekverdeling en schrijft zo).
  let rest = tekst;
  for (const m of tekst.matchAll(WEEK_IN_WOORDEN)) {
    if (!weekVanDag(Number(m[1]), m[2], m[3] ? Number(m[3]) : null, accountWeken)) return true;
    rest = rest.replace(m[0], " ");
  }
  for (const m of rest.matchAll(/\b(?:in|sinds) (?:de )?week(?: van)? ([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2})\b/gi)) {
    if (!accountWeken.has(m[1])) return true;
  }
  return false;
}

const MAAND_NR: Record<string, number> = {
  januari: 1, jan: 1, january: 1, februari: 2, feb: 2, february: 2, maart: 3, mrt: 3, march: 3, mar: 3, april: 4, apr: 4,
  mei: 5, may: 5, juni: 6, jun: 6, june: 6, juli: 7, jul: 7, july: 7, augustus: 8, aug: 8, august: 8, september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const MAAND_WOORD = Object.keys(MAAND_NR).sort((a, b) => b.length - a.length).join("|");
/** "week van 23 november", "week van 23 t/m 29 november 2026", "week van 23-29 nov". */
const WEEK_IN_WOORDEN = new RegExp(`\\bweek van (\\d{1,2})(?:\\s*(?:t\\/m|tot en met|-|–)\\s*\\d{1,2})?\\s+(${MAAND_WOORD})\\.?(?:\\s+(\\d{4}))?\\b`, "gi");

/**
 * De week_start van de hele week van het account (accountWeken) waarin die dag valt, of null. Zonder jaar elk jaar van
 * de accountweken; een dag in geen enkele week (of een maand die niet bestaat) is null.
 */
export function weekVanDag(dag: number, maand: string, jaar: number | null, accountWeken: ReadonlySet<string>): string | null {
  const mnd = MAAND_NR[maand.toLowerCase()];
  if (!mnd || dag < 1 || dag > 31) return null;
  for (const start of accountWeken) {
    const j = jaar ?? Number(start.slice(0, 4));
    const datum = `${j}-${String(mnd).padStart(2, "0")}-${String(dag).padStart(2, "0")}`;
    const t = Date.parse(`${datum}T00:00:00Z`), b = Date.parse(`${start}T00:00:00Z`);
    if (!Number.isFinite(t) || !Number.isFinite(b) || new Date(t).toISOString().slice(0, 10) !== datum) continue;
    if (t >= b && t <= b + 6 * 86_400_000) return start;
  }
  return null;
}

/**
 * Met de weektabel per campagne (weekcampagnes.ts, in stap 1) maar zonder weekdata per zoekterm, advertentiegroep of
 * doelgroep: de stappen die over die niveaus gaan (7 en 9) krijgen dit in plaats van GEEN_WEEKDATA_INSTRUCTIE.
 */
export const GEEN_WEEKDATA_BEHALVE_CAMPAGNE = "Er zijn weekcijfers per campagne (stap 1), maar geen weekdata per zoekterm, advertentiegroep, doelgroep of regio. Noem een week hier alleen voor een hele campagne en alleen een week uit de weektabel; laat anders in de logregels het weekdeel ('In week ... is een breuklijn te identificeren ...', 'sinds week ...') weg en eindig na de maandvergelijking.";

/** De instructie voor stappen zonder weekdata per entiteit. */
export const GEEN_WEEKDATA_INSTRUCTIE = "Er is geen weekdata per campagne, advertentiegroep of doelgroep. Laat in de logregels het weekdeel ('In week ... is een breuklijn te identificeren ...', 'sinds week ...') weg en eindig na de maandvergelijking.";

// ── Regio's binnen het land (jury maandrun 11 december 2026, fout h) ─────────

/** Hoeveel regio's stap 9 ziet: de duurste van de focusmaand. Herkomst: eigen afleiding: genoeg voor de grote staten van een groot land, klein genoeg voor de prompt. */
export const MAX_REGIO_RIJEN = 15;

/**
 * De regio's van de focusmaand voor stap 9 (ads_region_monthly), opgeteld per regio en de duurste eerst, met het aandeel
 * in de kosten. Stap 9 schreef "één land in de data; geen geografische vergelijking" terwijl er 51 staten gesynct waren en
 * de campagnes "Top Locations" heetten: de route las de regio's niet. Leeg zonder regio's in de focusmaand.
 */
export function regioSectie(rijen: readonly Record<string, unknown>[], focusMaand: string, max = MAX_REGIO_RIJEN): string {
  const per = new Map<string, { kosten: number; conversies: number; waarde: number; klikken: number }>();
  let totaal = 0;
  for (const r of rijen) {
    if (String(r.month ?? "").slice(0, 7) !== focusMaand) continue;
    const naam = String(r.region_name ?? r.region_code ?? "").trim();
    if (!naam) continue;
    const t = per.get(naam) ?? { kosten: 0, conversies: 0, waarde: 0, klikken: 0 };
    const k = Number(r.cost) || 0;
    t.kosten += k; t.conversies += Number(r.conversions) || 0; t.waarde += Number(r.conversions_value) || 0; t.klikken += Number(r.clicks) || 0;
    totaal += k;
    per.set(naam, t);
  }
  if (per.size === 0) return "";
  const gesorteerd = [...per.entries()].sort((a, b) => b[1].kosten - a[1].kosten || a[0].localeCompare(b[0]));
  const regels = gesorteerd.slice(0, max).map(([naam, t]) => `| ${naam} | ${nl(t.kosten, 2)} | ${nl(safeDiv(t.kosten * 100, totaal), 1)}% | ${nl(t.klikken)} | ${nl(t.conversies, 2)} | ${nl(t.waarde, 2)} |`);
  return [
    `## Regio's binnen het land (${focusMaand}, de ${Math.min(max, per.size)} duurste van ${per.size})`,
    "Bedragen in de valuta van het account. Lees een regio niet op conversies of ROAS als de meting rood is; de verdeling van de kosten mag wel.",
    "| Regio | Kosten | Aandeel kosten | Klikken | Conversies | Conversiewaarde |",
    "|---|---|---|---|---|---|",
    ...regels,
  ].join("\n");
}

// ── Producten voor stap 6, per product opgeteld (jury maandrun 11 december 2026, verbeterpunt 10) ──

/** Hoeveel producten stap 6 ziet: de duurste over de geladen maanden. Herkomst: eigen afleiding: ruim de helft van een catalogus van een paar honderd actieve producten, klein genoeg voor de prompt. */
export const MAX_PRODUCT_RIJEN = 150;
/** Het plafond van de database-lezer voor de productrijen van stap 6: ruim boven elke catalogus (besluit eigenaar 13 december 2026: alles lezen). */
export const MAX_PRODUCTRIJEN_ALLE = 100_000;
/** De kolommen die stap 6 leest uit google_ads_product_performance (geen select *: 35 kolommen per dagrij). */
export const PRODUCT_KOLOMMEN = "id, date, campaign_name, product_item_id, product_title, product_brand, product_type_l1, product_type_l2, custom_label_0, custom_label_1, custom_label_2, custom_label_3, custom_label_4, mc_price, impressions, clicks, cost, conversions, conversion_value";

/** De maand vóór "JJJJ-MM". */
function vorigeMaand(maand: string): string {
  const [j, m] = maand.split("-").map(Number);
  return m === 1 ? `${j - 1}-12` : `${j}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * De productrijen (per dag of per maand) opgeteld per product en campagne, de duurste eerst, hoogstens `max`. Stap 6 kreeg
 * op 11 december de 300 duurste DAGrijen met alle 35 kolommen (91k tokens invoer) en zag zo maar een deel van de producten.
 * Lege kolommen (custom labels zonder waarde) vallen weg.
 *
 * Met `focusMaand` staan de focusmaand en de maand ervoor in eigen kolommen naast het totaal van de geladen maanden, en is
 * de volgorde die van de kosten in de focusmaand: met alleen een driemaandsom zag stap 6 geen november tegen oktober meer,
 * en kon een driemaandsom als novembercijfer in de tekst komen (review 11 december, I4).
 */
/**
 * De totalen en de staart van ALLE producten (besluit eigenaar 13 december 2026): de prompt krijgt de duurste producten
 * als tabel, en hiermee wat daarbuiten valt. Zo is een leesgrens van de prompt geen "deels bekeken" meer: elke rij is
 * gelezen en meegeteld, alleen de tabel is ingekort. `maand`: de focusmaand als die er is, anders het hele venster.
 */
export interface ProductStaart {
  maand: string | null;
  producten: number;
  kosten: number;
  conversies: number;
  /** Producten met kosten en 0 conversies (in `maand`): aantal en hun kosten. */
  zonderConversies: { aantal: number; kosten: number };
  /** Wat buiten de tabel van de prompt valt (in `maand`): aantal, kosten en conversies. */
  buitenTabel: { aantal: number; kosten: number; conversies: number };
}

export function productenGeaggregeerd(rijen: readonly Record<string, unknown>[], max = MAX_PRODUCT_RIJEN, opts: { focusMaand?: string } = {}): { rijen: Record<string, unknown>[]; totaal: number; staart: ProductStaart } {
  const focus = opts.focusMaand && /^\d{4}-\d{2}$/.test(opts.focusMaand) ? opts.focusMaand : null;
  const vorige = focus ? vorigeMaand(focus) : null;
  type Som = { kosten: number; klikken: number; conversies: number; waarde: number };
  const nul = (): Som => ({ kosten: 0, klikken: 0, conversies: 0, waarde: 0 });
  const per = new Map<string, Record<string, unknown> & Som & { vertoningen: number; f: Som; v: Som }>();
  for (const r of rijen) {
    const id = s(r.product_item_id).trim() || s(r.product_title).trim();
    if (!id) continue;
    const k = `${id}|${s(r.campaign_name)}`;
    const t = per.get(k) ?? {
      product: s(r.product_title).trim() || id, item_id: id, campagne: s(r.campaign_name), merk: s(r.product_brand), type: s(r.product_type_l1),
      labels: [0, 1, 2, 3, 4].map((i) => s(r[`custom_label_${i}`]).trim()).filter(Boolean).join(" / "), prijs: r.mc_price ?? null,
      kosten: 0, vertoningen: 0, klikken: 0, conversies: 0, waarde: 0, f: nul(), v: nul(),
    };
    t.kosten += n(r.cost); t.vertoningen += n(r.impressions); t.klikken += n(r.clicks); t.conversies += n(r.conversions); t.waarde += n(r.conversion_value);
    const maand = s(r.date ?? r.month).slice(0, 7);
    const doel = focus && maand === focus ? t.f : vorige && maand === vorige ? t.v : null;
    if (doel) { doel.kosten += n(r.cost); doel.klikken += n(r.clicks); doel.conversies += n(r.conversions); doel.waarde += n(r.conversion_value); }
    per.set(k, t);
  }
  const alle = [...per.values()].sort((a, b) => (focus ? b.f.kosten - a.f.kosten : 0) || b.kosten - a.kosten || String(a.item_id).localeCompare(String(b.item_id)));
  const leegWeg = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([, w]) => w !== "" && w !== null && w !== undefined));
  const maandKolommen = (t: { f: Som; v: Som }): Record<string, unknown> => !focus || !vorige ? {} : {
    [`kosten ${focus}`]: r2(t.f.kosten), [`conversies ${focus}`]: r2(t.f.conversies), [`waarde ${focus}`]: r2(t.f.waarde), [`klikken ${focus}`]: t.f.klikken,
    [`kosten ${vorige}`]: r2(t.v.kosten), [`conversies ${vorige}`]: r2(t.v.conversies), [`waarde ${vorige}`]: r2(t.v.waarde),
  };
  const maandSom = (t: { f: Som } & Som): Som => (focus ? t.f : t);
  const metKosten = alle.filter((t) => maandSom(t).kosten > 0);
  const buiten = alle.slice(max);
  const staart: ProductStaart = {
    maand: focus,
    producten: alle.length,
    kosten: r2(alle.reduce((x, t) => x + maandSom(t).kosten, 0)),
    conversies: r2(alle.reduce((x, t) => x + maandSom(t).conversies, 0)),
    zonderConversies: {
      aantal: metKosten.filter((t) => !(maandSom(t).conversies > 0)).length,
      kosten: r2(metKosten.filter((t) => !(maandSom(t).conversies > 0)).reduce((x, t) => x + maandSom(t).kosten, 0)),
    },
    buitenTabel: { aantal: buiten.length, kosten: r2(buiten.reduce((x, t) => x + maandSom(t).kosten, 0)), conversies: r2(buiten.reduce((x, t) => x + maandSom(t).conversies, 0)) },
  };
  return {
    totaal: alle.length,
    staart,
    rijen: alle.slice(0, max).map(({ f, v, ...t }) => leegWeg({
      ...t, ...maandKolommen({ f, v }),
      kosten: r2(t.kosten), conversies: r2(t.conversies), waarde: r2(t.waarde), roas: t.kosten > 0 ? r2(t.waarde / t.kosten) : null,
    })),
  };
}

/** De regels onder de producttabel van stap 6: alle producten opgeteld, de staart zonder conversies, en wat buiten de tabel valt. */
export function productStaartRegels(staart: ProductStaart, valutaZin = "in de valuta van het account"): string {
  const wanneer = staart.maand ? `in ${staart.maand}` : "over de geladen maanden";
  return [
    `Alle ${nl(staart.producten)} producten (per product en campagne) zijn gelezen en meegeteld; de tabel toont de duurste. ${wanneer[0].toUpperCase()}${wanneer.slice(1)} samen: kosten ${nl(staart.kosten, 2)}, conversies ${nl(staart.conversies, 2)} (bedragen ${valutaZin}).`,
    `Producten met kosten en 0 conversies ${wanneer}: ${nl(staart.zonderConversies.aantal)}, samen kosten ${nl(staart.zonderConversies.kosten, 2)}.`,
    staart.buitenTabel.aantal > 0 ? `Buiten de tabel: ${nl(staart.buitenTabel.aantal)} producten met samen kosten ${nl(staart.buitenTabel.kosten, 2)} en ${nl(staart.buitenTabel.conversies, 2)} conversies ${wanneer}.` : "",
  ].filter(Boolean).join("\n");
}

// ── Advertenties voor stap 8, per advertentie opgeteld (besluit eigenaar 13 december 2026) ──

/** Hoeveel advertenties stap 8 als tabel ziet; de rest staat als totaal eronder. Herkomst: eigen afleiding, de omvang van de vroegere limiet van 100 rijen. */
export const MAX_ADVERTENTIE_RIJEN = 80;

/** Een lijst uit een jsonb-kolom of een jsonb-string, de eerste `max` teksten. */
function eersteTeksten(x: unknown, max: number): string {
  let lijst: unknown = x;
  if (typeof x === "string") { try { lijst = JSON.parse(x); } catch { return x.slice(0, 120); } }
  if (!Array.isArray(lijst)) return "";
  return lijst.map((t) => (typeof t === "string" ? t : s((t as Record<string, unknown>)?.text))).filter(Boolean).slice(0, max).join(" / ");
}

/**
 * Alle advertentierijen (ads_creative_performance, per advertentie per maand) opgeteld per advertentie, de duurste in de
 * focusmaand eerst, hoogstens `max` in de tabel; de totalen en de staart over ALLE advertenties. Tot 13 december las de
 * route de 100 rijen met de meeste vertoningen (van 926), en zei de dekking "deels bekeken".
 */
export function advertentiesGeaggregeerd(rijen: readonly Record<string, unknown>[], max = MAX_ADVERTENTIE_RIJEN, opts: { focusMaand?: string } = {}): { rijen: Record<string, unknown>[]; totaal: number; staart: ProductStaart } {
  const focus = opts.focusMaand && /^\d{4}-\d{2}$/.test(opts.focusMaand) ? opts.focusMaand : null;
  type Som = { kosten: number; klikken: number; vertoningen: number; conversies: number; waarde: number };
  const nul = (): Som => ({ kosten: 0, klikken: 0, vertoningen: 0, conversies: 0, waarde: 0 });
  const per = new Map<string, { info: Record<string, unknown>; alles: Som; f: Som }>();
  for (const r of rijen) {
    const id = s(r.ad_id).trim();
    if (!id) continue;
    const k = `${id}|${s(r.campaign_id ?? r.campaign_name)}`;
    const t = per.get(k) ?? {
      info: { advertentie: id, campagne: s(r.campaign_name), groep: s(r.ad_group_name), type: s(r.ad_type), koppen: eersteTeksten(r.headlines, 3), url: eersteTeksten(r.final_urls, 1) },
      alles: nul(), f: nul(),
    };
    for (const som of [t.alles, ...(focus && s(r.month).slice(0, 7) === focus ? [t.f] : [])]) {
      som.kosten += n(r.cost); som.klikken += n(r.clicks); som.vertoningen += n(r.impressions); som.conversies += n(r.conversions); som.waarde += n(r.conversions_value);
    }
    per.set(k, t);
  }
  const maandSom = (t: { alles: Som; f: Som }) => (focus ? t.f : t.alles);
  const alle = [...per.values()].sort((a, b) => maandSom(b).kosten - maandSom(a).kosten || b.alles.kosten - a.alles.kosten || String(a.info.advertentie).localeCompare(String(b.info.advertentie)));
  const metKosten = alle.filter((t) => maandSom(t).kosten > 0);
  const zonder = metKosten.filter((t) => !(maandSom(t).conversies > 0));
  const buiten = alle.slice(max);
  const leegWeg = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([, w]) => w !== "" && w !== null && w !== undefined));
  return {
    totaal: alle.length,
    staart: {
      maand: focus, producten: alle.length,
      kosten: r2(alle.reduce((x, t) => x + maandSom(t).kosten, 0)), conversies: r2(alle.reduce((x, t) => x + maandSom(t).conversies, 0)),
      zonderConversies: { aantal: zonder.length, kosten: r2(zonder.reduce((x, t) => x + maandSom(t).kosten, 0)) },
      buitenTabel: { aantal: buiten.length, kosten: r2(buiten.reduce((x, t) => x + maandSom(t).kosten, 0)), conversies: r2(buiten.reduce((x, t) => x + maandSom(t).conversies, 0)) },
    },
    rijen: alle.slice(0, max).map((t) => leegWeg({
      ...t.info,
      ...(focus ? { [`kosten ${focus}`]: r2(t.f.kosten), [`klikken ${focus}`]: t.f.klikken, [`vertoningen ${focus}`]: t.f.vertoningen, [`conversies ${focus}`]: r2(t.f.conversies) } : {}),
      kosten: r2(t.alles.kosten), klikken: t.alles.klikken, vertoningen: t.alles.vertoningen, conversies: r2(t.alles.conversies),
      ctr: t.alles.vertoningen > 0 ? r2((t.alles.klikken / t.alles.vertoningen) * 100) : null,
    })),
  };
}

/** De regels onder de advertentietabel van stap 8 (zoals productStaartRegels, met "advertenties"). */
export function advertentieStaartRegels(staart: ProductStaart): string {
  return productStaartRegels(staart).replace(/producten \(per product en campagne\)/, "advertenties (per advertentie en campagne)").replace(/Producten met/, "Advertenties met").replace(/ producten met samen/, " advertenties met samen");
}
