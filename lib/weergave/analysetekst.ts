/**
 * De opmaaklaag voor analysetekst: de enige plek waar uitvoer van de analyses (titels,
 * beschrijvingen, rationale, verwacht resultaat, labels) voor het SCHERM wordt opgeschoond.
 *
 * Waarom (visuele ronde 11 december 2026, #3, #4, #30, #31, #32, #47, #48): op Bevindingen, Doelen,
 * Wat nu en Analyseren stonden interne sleutels en ruwe uitvoer letterlijk voor de gebruiker:
 * "[Stap 1][tracking_cvr_drop] Heel account: ROAS", "ROAS: 0.13 (was 3.11)", "Cluster:
 * tracking_cvr_drop. Oorzaak: Oorzaak niet gespecificeerd", "Thread: step_action_thread_... Phase:
 * immediate.", "[percentage niet uit data]", "pending", "containment", "cross_zaai_oogst",
 * "meta_biweekly 2", "Deadline: 2026-09-04". Elk onderdeel deed (of liet) zijn eigen stukje.
 *
 * De opslag blijft wat hij is: deze module verandert alleen de WEERGAVE. Dat de pijplijn zulke
 * tekst schrijft (de maandroute plakt labels in de titel, kapt op 80 tekens af en hangt Thread en
 * Phase aan de rationale), is daar op te lossen en staat als pijplijnpunt open; tot dan, en voor
 * alles wat al opgeslagen is, vangt dit het op.
 *
 * Puur, zonder React. Hergebruikt de bestaande hulpjes (fixMojibake, MARKERING, nlGetal,
 * NIET_HERLEIDBAAR_LABEL, formatRoas, IssueClusterEnum, dagLabel) in plaats van ze over te typen.
 */

import { fixMojibake } from "@/lib/analysis/sanitize";
import { MARKERING, nlGetal, type CijferSoort } from "@/lib/analysis/brondata-toets";
import { NIET_HERLEIDBAAR_LABEL } from "@/lib/analysis/bevinding-weergave";
import { formatRoas } from "@/lib/forecast-format";
import type { IssueCluster } from "@/lib/schema/analysis-schema";
import { dagLabel } from "@/lib/overzicht/logboek";
import { kapAfOpWoord, metriekLabel } from "@/lib/util/tekst";
import { bronInGewoneTaal } from "@/lib/voorstel-herkomst";

// ── Voorloop-labels ──────────────────────────────────────────────────────────

/**
 * De technische labels vooraan een titel: "[Stap 7][search_budget_cap] ...", "[niet herleidbaar]".
 * Ook gebruikt door lib/chat/context.ts (daar stond hij eerst los).
 */
export const LABEL_VOORLOOP = /^(\s*\[[^\]]*\])+\s*/;

/** De lengte waarop de maandroute een titel afkapt (`.slice(0, 80)`). */
export const PIJPLIJN_TITEL_MAX = 80;

/**
 * De voorloop van een taaktitel uit de maandroute (strategyLabel in monthly-structured.ts): "Validatie: …",
 * "Recovery (hypothese-gedreven): …". Ook die werden op 80 tekens afgekapt, zonder "[Stap]": op Taken en
 * Lopende acties stond drie keer "Validatie: Valideer tracking … voordat bied-" (ronde op een echte klant,
 * 11 december 2026). Met deze voorloop is een titel van precies 80 tekens zonder slotteken dus ook afgekapt.
 */
export const TAAKROUTE_VOORLOOP = /^(Containment|Recovery|Validatie|Monitoring)( \(hypothese-gedreven\))?: /;

// ── Labels ───────────────────────────────────────────────────────────────────

/** Een onbekende sleutel nooit als ruwe snake_case: "data_integrity" -> "data integrity". */
function netteVorm(sleutel: string): string {
  return sleutel.replace(/[_:]+/g, " ").replace(/\s+/g, " ").trim();
}

function metHoofdletter(t: string): string {
  return t ? t.charAt(0).toLocaleUpperCase("nl-NL") + t.slice(1) : t;
}

const ERNST: Record<string, string> = {
  critical: "Kritiek",
  kritiek: "Kritiek",
  high: "Hoog",
  hoog: "Hoog",
  medium: "Middel",
  middel: "Middel",
  midden: "Middel",
  low: "Laag",
  laag: "Laag",
  positive: "Positief",
  positief: "Positief",
  info: "Info",
  warning: "Let op",
};

/** critical -> Kritiek, high -> Hoog, ... Een label voor ernst EN prioriteit. */
export function ernstLabel(ernst: string | null | undefined): string {
  const k = String(ernst ?? "").trim().toLowerCase();
  return ERNST[k] ?? metHoofdletter(netteVorm(k));
}

const STATUS: Record<string, string> = {
  pending: "Open",
  open: "Open",
  todo: "Gepland",
  accepted: "Aangenomen",
  approved: "Aangenomen",
  rejected: "Afgewezen",
  dismissed: "Afgewezen",
  in_progress: "Bezig",
  bezig: "Bezig",
  testing: "In test",
  completed: "Afgerond",
  done: "Afgerond",
  afgerond: "Afgerond",
  waiting: "Wachten op akkoord",
  wachten_op_akkoord: "Wachten op akkoord",
  direct: "Direct uitvoeren",
  confirmed: "Bevestigd",
  validated: "Bevestigd",
  invalidated: "Weerlegd",
  refuted: "Weerlegd",
  expired: "Verlopen",
  backlog: "Backlog",
  in_planning: "In planning",
  ongoing: "Loopt",
  vervangen: "Vervangen",
  superseded: "Vervangen",
};

/**
 * Een status die NIET meer loopt: afgerond, afgewezen, verlopen, of vervangen door een nieuwere run
 * (extract-structured.ts en maand-opslag.ts zetten oude open punten op "vervangen"). Onder "Lopende acties"
 * op Doelen stonden zulke taken met het label "Vervangen" (ronde op een echte klant, 11 december 2026).
 */
const AFGESLOTEN = new Set(["completed", "done", "afgerond", "rejected", "dismissed", "afgewezen", "expired", "verlopen", "vervangen", "superseded"]);
export function isAfgeslotenStatus(status: string | null | undefined): boolean {
  return AFGESLOTEN.has(String(status ?? "").trim().toLowerCase());
}

export function statusLabel(status: string | null | undefined): string {
  const k = String(status ?? "").trim().toLowerCase();
  return STATUS[k] ?? metHoofdletter(netteVorm(k));
}

const FASE: Record<string, string> = {
  immediate: "Direct",
  containment: "Inperken",
  recovery: "Herstel",
  short_term: "Korte termijn",
  medium_term: "Middellange termijn",
  long_term: "Lange termijn",
  structural: "Structureel",
};

export function faseLabel(fase: string | null | undefined): string {
  const k = String(fase ?? "").trim().toLowerCase();
  return FASE[k] ?? metHoofdletter(netteVorm(k));
}

/** Volledig: tsc faalt als er een cluster bijkomt zonder label. */
const CLUSTER: Record<IssueCluster, string> = {
  tracking_cvr_drop: "Meting en conversieratio",
  search_budget_cap: "Budgetlimiet in zoeken",
  desktop_inefficiency: "Desktop inefficiënt",
  mobile_opportunity: "Kans op mobiel",
  audience_inefficiency: "Doelgroep inefficiënt",
  creative_mismatch: "Advertentie past niet",
  schedule_waste: "Verspilling in advertentieschema",
  network_quality: "Kwaliteit van het netwerk",
  search_partner_waste: "Verspilling bij zoekpartners",
  geo_allocation: "Verdeling over regio's",
  search_term_waste: "Verspilling in zoektermen",
  search_bidding_inflation: "Opgedreven biedingen",
  pmax_cannibalization: "Kannibalisatie door Performance Max",
  product_mix: "Productmix",
  brand_leakage: "Merkverkeer lekt weg",
  performance_winner: "Sterke presteerder",
  efficiency_gain: "Efficiëntiewinst",
  scaling_opportunity: "Kans om op te schalen",
  device_performance_gap: "Verschil tussen apparaten",
  low_cvr_high_ctr: "Veel klikken, weinig conversies",
  volume_shortfall: "Te weinig volume",
  uncategorized: "Overig",
  creative_fatigue: "Advertentiemoeheid",
  hook_dropoff: "Afhakers in de eerste seconden",
  creative_winner: "Sterke advertentie",
  audience_overlap: "Overlap tussen doelgroepen",
  learning_phase_instability: "Onrustige leerfase",
  placement_waste: "Verspilling in plaatsingen",
  frequency_saturation: "Te hoge frequentie",
  funnel_dropoff: "Uitval in de trechter",
  attribution_gap: "Gat in de attributie",
  demo_inefficiency: "Demografie inefficiënt",
  budget_constraint: "Budget beperkt",
  cpl_inflation: "Stijgende kosten per lead",
  lead_quality_mismatch: "Leadkwaliteit past niet",
  icp_waste: "Verspilling buiten de doelgroep",
  audience_too_narrow: "Doelgroep te smal",
  audience_saturation: "Doelgroep verzadigd",
  form_dropoff: "Uitval in het formulier",
  format_gap: "Ontbrekend advertentieformaat",
  budget_pacing_issue: "Budget loopt niet op schema",
  bidding_inefficiency: "Biedingen inefficiënt",
  audience_network_leakage: "Lek naar Audience Network",
  keyword_quality_gap: "Kwaliteit van zoekwoorden",
  import_drift: "Afwijking na import",
  audience_network_waste: "Verspilling in Audience Network",
  syndication_quality: "Kwaliteit van syndicatie",
  profile_targeting_opportunity: "Kans in profieltargeting",
};

/** Sleutels die geen cluster zijn maar wel als snake_case in tekst opduiken. */
const OVERIGE_SLEUTELS: Record<string, string> = {
  data_integrity: "Datakwaliteit",
  tracking_gap: "Gat in de meting",
};

export function clusterLabel(sleutel: string | null | undefined): string {
  const k = String(sleutel ?? "").trim();
  return (CLUSTER as Record<string, string>)[k] ?? OVERIGE_SLEUTELS[k] ?? metHoofdletter(netteVorm(k));
}

/**
 * Een thread-id uit de maandanalyse ("step_action_thread_cluster_search_term_waste:::creative::...")
 * als het cluster waar hij over gaat; null als er geen bekend cluster in staat (dan niets tonen).
 */
export function draadLabel(draad: string | null | undefined): string | null {
  const t = String(draad ?? "").toLowerCase();
  if (!t || t === "geen") return null;
  const sleutels = Object.keys(CLUSTER).sort((a, b) => b.length - a.length);
  const gevonden = sleutels.find((k) => t.includes(k));
  if (gevonden) return CLUSTER[gevonden as IssueCluster];
  return /[_:]/.test(t) ? null : metHoofdletter(t);
}

const SIGNAAL: Record<string, string> = {
  cross_zaai_oogst: "Zaaien en oogsten (social naar merkzoekverkeer)",
  cross_cpl_arbitrage: "Verschil in kosten per lead tussen kanalen",
  cross_mix_shift: "Verschuiving in de kanaalmix",
  cross_funnel_blended: "Trechter over alle kanalen",
  cross_funnel_achterblijver: "Achterblijvend kanaal in de trechter",
  cross_funnel_divergentie: "Kanalen lopen uiteen in de trechter",
  cross_kpi_relations: "Verbanden tussen kerncijfers",
  blended_conversion_value_gap: "Gat in de conversiewaarde",
  linkedin_cpl_pressure: "Druk op de kosten per lead (LinkedIn)",
  meta_creative_fatigue: "Advertentiemoeheid (Meta)",
  meta_frequency_saturation: "Te hoge frequentie (Meta)",
  placement_verspilling: "Verspilling in plaatsingen",
  pmax_netwerkverdeling: "Netwerkverdeling Performance Max",
  video_kijkdiepte: "Kijkdiepte van video",
  kpi_cpa_decompositie: "Opbouw van de kosten per conversie",
  kpi_belofte_kloof: "Kloof tussen klik en conversie",
  kpi_verzadiging: "Verzadiging bij meer budget",
  kpi_bereik_verdunning: "Verdunning van het bereik",
  kpi_waarde_mix: "Mix van conversiewaarde",
  kpi_herhaling_vs_bereik: "Herhaling tegenover bereik",
  kpi_dure_zichtbaarheid: "Dure zichtbaarheid",
  kpi_vanity_engagement: "Betrokkenheid zonder resultaat",
  kpi_targets: "Doelen",
};

const SIGNAAL_ACHTERVOEGSEL: Array<[string, string]> = [
  ["_concentratie", "Concentratie van budget"],
  ["_dayparting", "Prestatie per uur"],
  ["_spend_velocity", "Snelheid van besteden"],
  ["_tracking_gap", "Gat in de meting"],
  ["_weekday", "Prestatie per weekdag"],
];

/** Een signaal-id uit de controles ("cross_zaai_oogst", "kpi_cpa_decompositie_cross"). */
export function signaalLabel(id: string | null | undefined): string {
  let k = String(id ?? "").trim();
  let overKanalen = false;
  if (k.endsWith("_cross") && k !== "_cross") {
    k = k.slice(0, -"_cross".length);
    overKanalen = true;
  }
  let label = SIGNAAL[k];
  if (!label) {
    const achter = SIGNAAL_ACHTERVOEGSEL.find(([a]) => k.endsWith(a));
    label = achter ? achter[1] : metHoofdletter(netteVorm(k));
  }
  return overKanalen ? `${label}, over kanalen` : label;
}

const ANALYSE_LOS: Record<string, string> = {
  cross_channel: "Kanaaloverstijgende analyse",
  master_synthesis: "Kanaaloverstijgende synthese",
};

/**
 * Een sop_type of bron: "meta_biweekly" -> "Meta, tweewekelijkse analyse", "cross_channel" ->
 * "Kanaaloverstijgende analyse". Volgt bronInGewoneTaal (lib/voorstel-herkomst.ts, de wachtrij)
 * zodat er één vertaling van kanaal en cadans is; alleen de twee kanaaloverstijgende namen en de
 * hoofdletter komen hier bij.
 */
export function analyseLabel(sopType: string | null | undefined): string {
  const k = String(sopType ?? "").trim().toLowerCase();
  return ANALYSE_LOS[k] ?? metHoofdletter(bronInGewoneTaal(k));
}

// ── Datums ───────────────────────────────────────────────────────────────────

const ISO_DAG = /\b(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b/g;

/** "2026-09-04" -> "4 sep 2026" (dagLabel van het logboek). Geen datum: de tekst zoals hij was. */
export function toonDatum(iso: string | null | undefined): string {
  const t = String(iso ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return t;
  return dagLabel(dagInAmsterdam(t));
}

const AMSTERDAM_DAG = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * De kalenderdag in Nederland. Een tijdstip met zone ("2026-12-08T23:30:00Z") is daar al de 9e: de
 * UTC-datum toonde bij "Laatst:" de vorige dag (review visueel #13). Een kale datum blijft wat hij is.
 */
function dagInAmsterdam(t: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::[\d.]+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(t)) return t.slice(0, 10);
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? t.slice(0, 10) : AMSTERDAM_DAG.format(d);
}

/** Elke ISO-datum in lopende tekst ("GRN 2026 (2026-11-04)") naar "4 nov 2026". */
function datumsInTekst(t: string): string {
  return t.replace(ISO_DAG, (m) => toonDatum(m));
}

// ── Getallen ─────────────────────────────────────────────────────────────────

const URL = /(https?:\/\/\S+|www\.\S+)/g;

/** Past `f` toe op alles behalve URL's. */
function buitenUrls(t: string, f: (deel: string) => string): string {
  return t.split(URL).map((deel, i) => (i % 2 === 1 ? deel : f(deel))).join("");
}

/** Een groep van tienduizendtallen met een punt: "1.234" (heel getal) of "12.345.678". */
function duizendtal(geheel: string, decimalen: string): boolean {
  return decimalen.length === 3 && geheel !== "0" && /^[1-9]\d{0,2}$/.test(geheel);
}

/**
 * "ROAS 3.456" en "CTR 1.250%" zijn geen duizendtallen: een percentage of een verhouding (ROAS, CTR,
 * conversieratio) van boven de duizend komt niet voor (review visueel #7). CPA en CPC horen hier
 * bewust NIET bij: "CPA 1.250" kan in Nederlandse tekst gewoon € 1.250 zijn.
 */
function verhoudingsgetal(deel: string, plek: number, m: string): boolean {
  if (deel.charAt(plek + m.length) === "%") return true;
  return /\b(?:ROAS|CTR|CVR|conversieratio)\b[:\s]*(?:(?:van|was|is|naar|tot)\s+)?$/i.test(deel.slice(0, plek));
}

/**
 * Een Engelse decimaalpunt wordt een komma: 0.13 -> 0,13, 17.4555 -> 17,46, 2.09x -> 2,09×.
 * Blijft staan: een duizendtal (1.370, € 243.493), meerdere groepen (1.370.000, een versie of een
 * datum met punten), alles in een URL, en wat al Nederlands is (2,52×).
 */
export function nlDecimalen(tekst: string): string {
  return buitenUrls(tekst, (deel) =>
    deel.replace(/(?<![\w.,/])(\d+)\.(\d+)([x×](?![a-z]))?(?![.,]?\d)/gi, (m, geheel: string, dec: string, maal: string | undefined, plek: number) => {
      if (!maal && duizendtal(geheel, dec) && !verhoudingsgetal(deel, plek, m)) return m;
      const waarde = Number(`${geheel}.${dec}`);
      if (!Number.isFinite(waarde)) return m;
      if (maal) return formatRoas(waarde);
      if (dec.length > 2) return nlGetal(waarde);
      return `${nlGetal(Number(geheel))},${dec}`;
    }),
  );
}

/** Een ICE-score zoals hij op het scherm staat: 7.7 -> "7,7" (stond als "7.7" op Bevindingen, #47). */
export function iceGetal(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? nlGetal(Math.round(n * 10) / 10) : "—";
}

// ── Plaatshouders ────────────────────────────────────────────────────────────

const ONBEKEND: Record<CijferSoort, string> = {
  bedrag: "(bedrag onbekend)",
  percentage: "(percentage onbekend)",
  aantal: "(aantal onbekend)",
};

/** De voetregel bij een tekst waar een plaatshouder in stond; hoort achter een (i). */
export const ONBEKEND_GETAL_UITLEG =
  "Een getal uit de analyse stond niet in de data die de analyse kreeg en is weggelaten.";

/** "[bedrag niet uit data]" -> "(bedrag onbekend)"; de vlag zegt of er een stond. */
export function plaatshouders(tekst: string): { tekst: string; bevatOnbekendGetal: boolean } {
  let uit = tekst;
  let bevat = false;
  for (const soort of Object.keys(MARKERING) as CijferSoort[]) {
    if (uit.includes(MARKERING[soort])) {
      bevat = true;
      uit = uit.split(MARKERING[soort]).join(ONBEKEND[soort]);
    }
  }
  return { tekst: uit, bevatOnbekendGetal: bevat };
}

// ── Interne staarten en zinsbouw ─────────────────────────────────────────────

/**
 * Alleen een TERMIJN midden in een zin krijgt een kleine letter ("binnen Deze week", "in Komende
 * maand"): geen losse lidwoorden, want "in De Bijenkorf" en "voor Het Parool" zijn namen (review
 * visueel #6).
 */
const VOORZETSEL = "binnen|in|na|voor|vóór|op|over|tot|per|vanaf|uiterlijk";
const TERMIJN_EENHEID = "week|weken|maand|maanden|dag|dagen|kwartaal|sprint|jaar";
const MIDDEN_HOOFDLETTER = new RegExp(
  `\\b(${VOORZETSEL})\\s+((?:Deze|Dit|Volgende|Komende|Eerste|De|Het)\\s+(?:(?:komende|volgende|eerste)\\s+)?(?:\\d+\\s+)?(?:${TERMIJN_EENHEID})|(?:Week|Weken|Maand|Maanden|Dag|Dagen|Kwartaal|Sprint))\\b`,
  "g",
);

/** Afkortingen waarna een kleine letter hoort ("t.o.v. de", "bijv. een"). */
const AFKORTING = /^(?:(?:[a-z]\.){2,}|(?:bijv|ca|incl|excl|vs|resp|max|min|gem|nr|zgn|evt|enz|o\.a|i\.p\.v|m\.b\.t)\.)$/i;

/** Sleutels die in lopende tekst vervangen mogen worden: alleen bekende, nooit een campagnenaam. */
function bekendeSleutel(k: string): string | null {
  return (CLUSTER as Record<string, string>)[k] ?? OVERIGE_SLEUTELS[k] ?? null;
}

/**
 * Een losse snake_case-sleutel in lopende tekst: "data_integrity" -> "datakwaliteit". Alleen
 * BEKENDE sleutels (clusters en een paar andere): een campagnenaam als "nl_search_brand" blijft.
 */
export function snakeNaarTekst(tekst: string): string {
  return buitenUrls(tekst, (deel) =>
    deel.replace(/(?<![\w./-])([a-z]+(?:_[a-z0-9]+)+)(?![\w/-])/g, (sleutel: string, _g: string, plek: number) => {
      const label = bekendeSleutel(sleutel);
      if (!label) return sleutel;
      const zinsbegin = plek === 0 || /[.!?:]\s*$/.test(deel.slice(0, plek)) && !/:\s*$/.test(deel.slice(0, plek));
      return zinsbegin ? label : label.charAt(0).toLocaleLowerCase("nl-NL") + label.slice(1);
    }),
  );
}

/** Een zin die na een punt met een kleine letter begint, krijgt een hoofdletter (niet na "t.o.v."). */
function hoofdletterNaPunt(t: string): string {
  const delen = t.split(/(\s+)/);
  let vorige = "";
  for (let i = 0; i < delen.length; i++) {
    const d = delen[i];
    if (/^\s+$/.test(d) || d === "") continue;
    // Geen hoofdletter op een naam: "pmax_shopping_nl" of "iPad" blijft zoals hij is (review visueel #6).
    const naam = /_/.test(d) || /^.[^\s]*[A-Z]/.test(d);
    if (/[.!?]$/.test(vorige) && !AFKORTING.test(vorige) && !/^(?:https?:|www\.)/.test(vorige) && /^[a-zà-ÿ]/.test(d) && !naam) {
      delen[i] = d.charAt(0).toLocaleUpperCase("nl-NL") + d.slice(1);
    }
    vorige = d;
  }
  return delen.join("");
}

/** "Cluster: tracking_cvr_drop" in een beschrijving van de maandroute. */
const CLUSTER_STAART = /\s*Cluster:\s*([a-z_]+)\.?/g;

export interface SchoneTekstOpties {
  /**
   * Wat er met "Cluster: x." gebeurt. Standaard "tekst": het wordt "Thema: <label>.", want het is
   * de diagnose ("Meting en conversieratio" tegenover "Budgetlimiet in zoeken") en hoort niet weg
   * (review visueel #1). "weg" alleen waar het onderdeel het thema al als chip toont.
   */
  thema?: "tekst" | "weg";
}

/**
 * Beschrijving, rationale, verwacht resultaat: de interne staarten eruit en de zinsbouw recht.
 * Weg: "Thread: ... ." en "Phase: ... ." (de maandroute), "Oorzaak: Oorzaak niet
 * gespecificeerd", "(was null)"; "Cluster: x." wordt "Thema: <label>." (zie SchoneTekstOpties). "n.v.t.." wordt "n.v.t.", "binnen Deze week" wordt "binnen deze
 * week", en een zin die na een punt met een kleine letter begint krijgt een hoofdletter.
 */
export function schoneTekst(tekst: string | null | undefined, opties: SchoneTekstOpties = {}): string {
  let t = String(tekst ?? "");
  if (/Ã|â€|Â/.test(t)) t = fixMojibake(t);
  t = t
    .replace(/\s*Thread:\s*\S+?\.\s*(?=Phase:)/g, " ")
    .replace(/\s*Thread:\s*\S+\s*$/g, "")
    .replace(/\s*Phase:\s*[a-z_]+\.?/g, "")
    .replace(CLUSTER_STAART, (_m, k: string) => (opties.thema === "weg" || k === "uncategorized" ? "" : ` Thema: ${clusterLabel(k)}.`))
    .replace(/\s*Oorzaak:\s*(?:oorzaak\s+)?(?:niet\s+gespecificeerd|onbekend|null|undefined|n\.v\.t\.)\.?/gi, "")
    .replace(/\s*\(was (?:null|undefined|NaN)\)/g, "")
    .replace(/(?<!\.)\.\.(?!\.)/g, ".")
    .replace(MIDDEN_HOOFDLETTER, (_m, voor: string, woord: string) => `${voor} ${woord.toLocaleLowerCase("nl-NL")}`)
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return hoofdletterNaPunt(t);
}

// ── Titels ───────────────────────────────────────────────────────────────────

export interface SchoneTitel {
  tekst: string;
  /** Stond "[niet herleidbaar]" erin: toon dat als badge, niet als tekst. */
  nietHerleidbaar: boolean;
  /** De titel is (hier of al in de pijplijn) afgekapt; toon de volle tekst in `title`. */
  afgekapt: boolean;
  /**
   * De clustersleutel uit de voorloop ("[Stap 1][tracking_cvr_drop]"), of null. Dat is de diagnose:
   * zonder lezen twee bevindingen allebei "Heel account: ROAS" (review visueel #1). Toon hem met
   * `clusterLabel` (of `analyseThema`), nooit ruw.
   */
  cluster: string | null;
}

/** Een clustersleutel uit de labels vooraan: "[Stap 1][tracking_cvr_drop]" -> "tracking_cvr_drop". */
function clusterUitKop(kop: string): string | null {
  for (const m of kop.matchAll(/\[([^\]]*)\]/g)) {
    const k = m[1].trim();
    if (/^[a-z]+(?:_[a-z0-9]+)+$/.test(k) || k in CLUSTER) return k;
  }
  return null;
}

/**
 * Het thema (cluster) van een bevinding, voorstel of taak als label: uit de titel, anders uit
 * "Cluster: x" in de beschrijving. Null als er geen is of als hij "uncategorized" is.
 */
export function analyseThema(titel: string | null | undefined, beschrijving?: string | null): string | null {
  const kop = String(titel ?? "").match(LABEL_VOORLOOP)?.[0] ?? "";
  const k = clusterUitKop(kop) ?? String(beschrijving ?? "").match(/Cluster:\s*([a-z_]+)/)?.[1] ?? null;
  return k && k !== "uncategorized" ? clusterLabel(k) : null;
}


/**
 * Een titel zonder voorloop-labels. Een titel MET "[Stap n]"-voorloop van precies 80 tekens zonder
 * slotleesteken is door de pijplijn afgekapt (`.slice(0, 80)` in de maandroute en in
 * bevindingTitel): het halve laatste woord gaat weg en er komt "…", zodat "…2025: Searc" niet als
 * heel woord leest. Zonder die voorloop is een titel van 80 tekens gewoon heel (vrije tekst als een
 * hypothese, review visueel #5). Een taakroute-voorloop ("Containment: …") geldt alleen voor rijen van vóór
 * 11 december 2026: sindsdien kapt de maandroute op TAAKTITEL_MAX (79) met "…", dus een nieuwe titel is
 * nooit precies 80 tekens.
 */
export function schoneTitel(titel: string | null | undefined, opties: { max?: number } = {}): SchoneTitel {
  const ruw = String(titel ?? "");
  // Plaatshouders eerst: "[bedrag niet uit data]" vooraan is geen label.
  const zonderPlaatshouders = plaatshouders(ruw).tekst;
  const kop = zonderPlaatshouders.match(LABEL_VOORLOOP)?.[0] ?? "";
  const nietHerleidbaar = kop.toLowerCase().includes(NIET_HERLEIDBAAR_LABEL);
  let tekst = zonderPlaatshouders.slice(kop.length).trim();
  let afgekapt = false;
  if (ruw.length === PIJPLIJN_TITEL_MAX && (/\[Stap\b/i.test(kop) || TAAKROUTE_VOORLOOP.test(zonderPlaatshouders)) && !/[.!?)…"']$/.test(ruw)) {
    tekst = `${tekst.replace(/\s+\S*$/, "").replace(/[\s,;:.-]+$/, "")}…`;
    afgekapt = true;
  }
  tekst = nlDecimalen(snakeNaarTekst(schoneTekst(tekst, { thema: "weg" })));
  tekst = datumsInTekst(tekst).replace(/:\s*geen waarde$/i, "");
  if (opties.max != null && tekst.length > opties.max) {
    tekst = kapAfOpWoord(tekst, opties.max);
    afgekapt = true;
  }
  return { tekst, nietHerleidbaar, afgekapt, cluster: clusterUitKop(kop) };
}

/** De titel van een bevinding, voorstel, taak of hypothese zoals hij op het scherm hoort. */
export function toonAnalyseTitel(titel: string | null | undefined, opties: { max?: number } = {}): string {
  return schoneTitel(titel, opties).tekst;
}

/**
 * Lopende tekst van een analyse, in de vaste volgorde: mojibake, labels, plaatshouders, interne
 * staarten, snake_case, decimalen, hoofdletters, datums.
 */
export function toonAnalyseTekst(tekst: string | null | undefined, opties: SchoneTekstOpties = {}): string {
  // Plaatshouders eerst: "[aantal niet uit data]" vooraan is geen label.
  const { tekst: zonderPlaatshouders } = plaatshouders(String(tekst ?? ""));
  const zonderLabels = zonderPlaatshouders.replace(LABEL_VOORLOOP, "");
  return datumsInTekst(nlDecimalen(snakeNaarTekst(schoneTekst(zonderLabels, opties))));
}

/** Of een tekst een plaatshouder had: dan een voetregel achter een (i). */
export function bevatOnbekendGetal(...teksten: Array<string | null | undefined>): boolean {
  return teksten.some((t) => plaatshouders(String(t ?? "")).bevatOnbekendGetal);
}

// ── Zinnen

/**
 * "Verwachte impact op conversies binnen deze week." Zonder meetpunt vervalt "op", zonder termijn
 * "binnen"; de termijn begint met een kleine letter ("binnen Deze week" stond er letterlijk, #66).
 * Gebruikt door Doelen (dgm-view, computeDecisions).
 */
export function verwachteImpactZin(meting: string | null | undefined, termijn: string | null | undefined): string {
  const m = (meting ?? "").trim();
  const t = (termijn ?? "").trim();
  const tKlein = /^[A-Z][a-zà-ÿ]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
  return `Verwachte impact${m ? ` op ${metriekLabel(m)}` : ""}${tKlein ? ` binnen ${tKlein}` : ""}.`;
}

// ── Ontdubbelen ──────────────────────────────────────────────────────────────

const ERNST_RANG: Record<string, number> = {
  critical: 0, kritiek: 0, high: 1, hoog: 1, medium: 2, middel: 2, midden: 2, low: 3, laag: 3, positive: 4, positief: 4,
};

/** Rang van een ernst of prioriteit: kleiner is zwaarder. */
export function ernstRang(ernst: string | null | undefined): number {
  return ERNST_RANG[String(ernst ?? "").toLowerCase()] ?? 9;
}

function normaal(t: string): string {
  return t.toLocaleLowerCase("nl-NL").replace(/\s+/g, " ").trim();
}

/**
 * Items die ECHT hetzelfde zijn worden één; de zwaarste blijft, op de plek van de eerste. Lost
 * "drie bijna identieke kritieke kaarten onder elkaar" op (#31).
 *
 * De sleutel is de opgeschoonde titel PLUS het thema (cluster uit de titel of de beschrijving); is er
 * geen thema en wel een beschrijving, dan de opgeschoonde beschrijving. Alleen op de titel ging mis:
 * "[Stap 1][tracking_cvr_drop] Heel account: ROAS" en "[Stap 6][search_budget_cap] Heel account:
 * ROAS" zijn twee bevindingen, en de tweede verdween met zijn cijfers (review visueel #1).
 */
export function ontdubbel<T>(
  items: readonly T[],
  titel: (x: T) => string | null | undefined,
  ernst?: (x: T) => string | null | undefined,
  extra: {
    /** De beschrijving: daarin staat "Cluster: x", en zonder thema telt hij mee in de sleutel. */
    beschrijving?: (x: T) => string | null | undefined;
    /** De opgeslagen titel met labels, als `titel` een vertaalde titel geeft (Doelen). */
    ruweTitel?: (x: T) => string | null | undefined;
  } = {},
): T[] {
  const plek = new Map<string, number>();
  const uit: T[] = [];
  for (const item of items) {
    const t = normaal(toonAnalyseTitel(titel(item)));
    if (!t) { uit.push(item); continue; }
    const b = extra.beschrijving?.(item);
    const thema = analyseThema((extra.ruweTitel ?? titel)(item), b);
    const sleutel = `${t} | ${thema ? `thema:${normaal(thema)}` : b ? normaal(toonAnalyseTekst(b)) : ""}`;
    const i = plek.get(sleutel);
    if (i === undefined) { plek.set(sleutel, uit.length); uit.push(item); continue; }
    if (ernst && ernstRang(ernst(item)) < ernstRang(ernst(uit[i]))) uit[i] = item;
  }
  return uit;
}
