// De biedstrategie per campagne, voor de stappen die bied- en budgetadvies geven, en een
// deterministische poort op de acties per strategie en per soort aanpassing.
//
// WAAROM
//
// In de maandrun van 8 december (november 2026) kreeg alleen stap 1 de biedstrategie mee. Stap 9, 10,
// 12 en 13 adviseerden toen:
//   - "mobiel -50% bij Alfa TOF en -30% bij de overige Search-campagnes", terwijl twee van die
//     campagnes op Max. conversies staan: daar past Google een apparaataanpassing alleen toe als hij
//     -100% is, dus -30% doet daar niets;
//   - "verlaag tROAS", in een account waar geen enkele campagne een doel-ROAS heeft;
//   - "directe reductie van minimaal 1.800 mobiele spend" in een campagne die 82,5% van haar
//     vertoningen verloor door budget: een lager bod daar bespaart niets, het budget gaat naar andere
//     klikken.
//
// De poort weigert niet alles op slim bieden (verworpen bevinding #28 van de foutenlijst): bij
// Doel-CPA en Doel-ROAS past Google een apparaataanpassing WEL toe, als aanpassing van het doel per
// apparaat. Bij Max. conversies en Max. conversiewaarde alleen -100%. Uur-, dag-, locatie- en
// doelgroepbiedingen gebruikt slim bieden niet, behalve -100% (uitsluiten). Handmatige CPC en Max.
// klikken passen alle aanpassingen toe.
//
// Uitkomsten per actie: "door" (niets aan de hand), "voorwaarde" (mag, met een zin erbij die zegt
// hoe het werkt of wat eerst moet), "weg" (geweigerd, met de regel en de reden). Een geweigerde
// actie verdwijnt niet: de eindlaag zet hem met de reden in het overzicht van alle stapacties
// (lib/analysis/stapacties.ts), en een actie die een VERBODEN ACTIE is, staat met de reden onder "Wat
// we nu bewust niet doen" (lib/analysis/maand-v3/format.ts).
//
// VERBODEN ACTIES (blok C10; gouden standaard v17 en R5, expertregels A-10, B-05, B-06). Wat de
// specialist nooit doet, ook niet "om op te ruimen":
//   rsa_bulk_herschrijven          alle RSA's of advertentieteksten tegelijk herschrijven (één
//                                  advertentie of één groep mag: dan is het effect te meten);
//   verwijderen_zonder_resultaat   zoekwoorden zonder resultaat IN BULK verwijderen (de klasse, "alle",
//                                  een aantal) in plaats van pauzeren; één zoekwoord bij naam mag;
//   producten_verwijderen          producten zonder verkoop in bulk verwijderen of uitsluiten, in plaats
//                                  van pauzeren of in een eigen groep (bucket) zetten;
//   samenvoegen_zonder_voorwaarde  campagnes samenvoegen zonder een voorwaarde ("na de meting", "zodra",
//                                  "pas als", "na de piek"); met een voorwaarde gaat het door, met risico
//                                  hoog; een onderzoek ("onderzoek of ... samengevoegd kunnen worden") ook;
//   budget_weg_op_lage_roas        budget weghalen, verlagen of pauzeren op een lage ROAS terwijl de
//                                  meting rood is (A-01): die ROAS is dan geen bewijs. De maandrun van
//                                  8 december schoof budget weg van "laag-renderende" campagnes.
// De regels toetsen per zinsnede en slaan een ontkenning ("niet uitsluiten", "voeg niet samen") en het
// afgewezen alternatief ("pauzeer ... in plaats van ze te verwijderen") over: de aanbevolen vervanging
// mag zelf nooit geweigerd worden (review C-a).
// En PMax starten bij een rode meting krijgt de voorwaarde "zodra de meting groen is" (C15, P-01): niet
// weg, want de specialist ziet het als kans, maar ook niet "nu".

import { splitsActie, type EigenWijziging, type Tegenspraak } from "@/lib/analysis/maand-v3/recente-wijzigingen";
import { metValutateken } from "@/lib/format/bedrag";
import { isOntkend } from "@/lib/analysis/maandreeks";
import type { Afspraak, AfspraakIngreep } from "@/lib/memory/klantfeiten";
import { genoemdeCampagnes, LABELSTRATEGIE, LABELSTRATEGIE_VRAAG, mengtMerkEnGeneriek, raaktLabelstrategie } from "@/lib/analysis/maand-v3/rollen";
import { NIET_INGESCHAKELD, verseMetadata } from "@/lib/sync/campagne-metadata-stand";

export type Strategiesoort =
  | "handmatig" | "max_klikken" | "max_conversies" | "max_conversiewaarde"
  | "doel_cpa" | "doel_roas" | "doel_vertoningsaandeel" | "overig" | "onbekend";

export type Aanpassingssoort = "apparaat" | "schema" | "locatie" | "doelgroep";

export interface CampagneStrategie {
  naam: string;
  type: string;
  strategie: Strategiesoort;
  /** De ruwe waarde uit ads_campaign_metadata (MANUAL_CPC, TARGET_CPA, ...). */
  strategieRuw: string;
  /** Het doel (CPA in valuta, ROAS als factor); null = niet gelezen of geen doel (doelBron zegt welke). */
  doel: number | null;
  /**
   * ads_campaign_metadata.bidding_target_bron (migratie 134; lib/api/google-ads.ts, BiedDoelBron): "campagne" of
   * "portfolio" = het doel is gelezen; "geen" = gelezen, en er IS geen doel (Maximaliseren zonder doel-CPA/-ROAS);
   * "portfolio_onbekend" of null (rij van vóór 134) = niet te zeggen.
   */
  doelBron?: string | null;
  dagbudget: number | null;
  status: string;
  actief: boolean;
  /** Vertoningen verloren door budget in de focusmaand (fractie), null = onbekend. */
  budgetverlies: number | null;
  /**
   * Pakket 1 (migratie 135; ads_campaign_metadata, stand van vandaag). Weggelaten of null: niet gemeten.
   * biedSysteemStatus: campaign.bidding_strategy_system_status (LEARNING_*, LIMITED_*, MISCONFIGURED_*, ENABLED, ...).
   * primaireStatus en -redenen: campaign.primary_status(_reasons). aanbevolenBudget: het budget dat Google aanbeveelt.
   * experiment: campaign.experiment_type EXPERIMENT (een proefarm). shoppingPrioriteit: 0 laag, 1 midden, 2 hoog.
   */
  biedSysteemStatus?: string | null;
  primaireStatus?: string | null;
  primaireStatusRedenen?: string[];
  aanbevolenBudget?: number | null;
  experiment?: boolean;
  shoppingPrioriteit?: number | null;
  /**
   * Migratie 135: de gekoppelde productfeed (Merchant Center-id en feedlabel). Beslisbomen vraag 17: Performance Max
   * samenvoegen alleen bij dezelfde feed. Weggelaten of null: niet gemeten.
   */
  shoppingMerchantId?: string | null;
  shoppingFeedLabel?: string | null;
}

export function strategiesoort(ruw: string | null | undefined): Strategiesoort {
  switch (String(ruw ?? "").toUpperCase()) {
    case "MANUAL_CPC": case "ENHANCED_CPC": case "MANUAL_CPM": case "MANUAL_CPV": return "handmatig";
    case "TARGET_SPEND": case "MAXIMIZE_CLICKS": return "max_klikken";
    case "MAXIMIZE_CONVERSIONS": return "max_conversies";
    case "MAXIMIZE_CONVERSION_VALUE": return "max_conversiewaarde";
    case "TARGET_CPA": return "doel_cpa";
    case "TARGET_ROAS": return "doel_roas";
    case "TARGET_IMPRESSION_SHARE": return "doel_vertoningsaandeel";
    case "": case "UNKNOWN": case "UNSPECIFIED": return "onbekend";
    default: return "overig";
  }
}

const STRATEGIE_NL: Record<Strategiesoort, string> = {
  handmatig: "handmatige CPC",
  max_klikken: "Max. klikken",
  max_conversies: "Max. conversies",
  max_conversiewaarde: "Max. conversiewaarde",
  doel_cpa: "Doel-CPA",
  doel_roas: "Doel-ROAS",
  doel_vertoningsaandeel: "Doel-vertoningsaandeel",
  overig: "overig",
  onbekend: "onbekend",
};

const SLIM: ReadonlySet<Strategiesoort> = new Set(["max_conversies", "max_conversiewaarde", "doel_cpa", "doel_roas", "doel_vertoningsaandeel"]);

/**
 * Welke bodaanpassingen deze strategie echt toepast, in gewone taal (voor de tabel en de redenen). Maximaliseren MET een
 * doel-CPA/-ROAS gedraagt zich als Doel-CPA/-ROAS (review pakket 1, punt 6): `metDoel` zegt of dat doel gelezen is.
 */
export function werkendeAanpassingen(s: Strategiesoort, metDoel = false): string {
  if (metDoel && (s === "max_conversies" || s === "max_conversiewaarde")) return werkendeAanpassingen(s === "max_conversies" ? "doel_cpa" : "doel_roas");
  switch (s) {
    case "handmatig": case "max_klikken": return "alle (apparaat, uur/dag, locatie, doelgroep)";
    case "doel_cpa": case "doel_roas": return "apparaat (als aanpassing van het doel); uur/dag, locatie, doelgroep alleen -100%";
    case "max_conversies": case "max_conversiewaarde": case "doel_vertoningsaandeel": return "alleen -100% (uitsluiten), ook per apparaat";
    default: return "onbekend: eerst de strategie nakijken";
  }
}

const ACTIEF = /^(?:SERVING|ELIGIBLE|ENABLED)$/i;

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** De kolommen van ads_campaign_metadata die de stand van één nacht zijn (migratie 135) en dus niet ouder mogen zijn dan de run. */
const META_STAND_KOLOMMEN: readonly string[] = [
  "bidding_strategy_system_status", "primary_status", "primary_status_reasons", "budget_recommended",
];
/**
 * Review pakket 1, punt 5. ads_campaign_metadata komt uit `WHERE campaign.status = 'ENABLED'` (getCampaignMetadata) en
 * wordt met upsert geschreven: een campagne die werd gepauzeerd of verwijderd, verdwijnt uit het antwoord en houdt haar
 * oude rij, met serving_status SERVING en de biedstatus van toen. Die rij maakte haar "actief" en voedde de meet- en
 * biedendiagnose (een oude MISCONFIGURED_CONVERSION_*, een leerfase die niet meer bestaat). Hier: een rij die de sync als
 * niet meer ingeschakeld markeerde, of die niet in de laatste geslaagde schrijfactie zat, krijgt serving_status
 * NIET_INGESCHAKELD en de standkolommen van 135 op null (niet gemeten). Welke rij verouderd is, beslist verseMetadata
 * (lib/sync/campagne-metadata-stand.ts): één regel en één markering voor de sync, de Second Opinion en de analyses
 * (review 17 december 2026: hier stond een tweede kopie van de regel van zes uur met een eigen markering). Rijen zonder
 * updated_at (tests, de terugtest) blijven zoals ze zijn. Puur; getest in lib/analysis/maand-v3/__sync_stand_test.ts.
 */
export function markeerVerouderdeMeta<T extends Record<string, unknown>>(meta: readonly T[]): T[] {
  const { verouderd } = verseMetadata(meta as ReadonlyArray<T & { updated_at?: string | null; serving_status?: string | null; primary_status?: string | null }>);
  const weg = new Set<T>(verouderd);
  return meta.map((r) => {
    if (!weg.has(r)) return r;
    const uit: Record<string, unknown> = { ...r, serving_status: NIET_INGESCHAKELD };
    for (const k of META_STAND_KOLOMMEN) if (k in uit) uit[k] = null;
    return uit as T;
  });
}

/**
 * De strategie per campagne uit ads_campaign_metadata, met het budgetverlies van de focusmaand uit
 * ads_campaign_impression_share. Een doel van 0 of null is geen doel. Of dat "niet gelezen" of "er is er geen" betekent,
 * zegt bidding_target_bron (sinds de sync-reparatie van 10 december 2026, migratie 134): tot dan schreef de sync 0
 * als Google het doel niet in het veld van de strategie teruggaf (bij alle 23 campagnes van de maandrun), en las
 * Maximaliseren met doel nooit een doel. Zonder bron blijft een ontbrekend doel onbekend.
 */
export function campagneStrategieen(
  meta: readonly Record<string, unknown>[],
  isRijen: readonly Record<string, unknown>[],
  focusMaand: string
): CampagneStrategie[] {
  const verlies = new Map<string, number>();
  for (const r of isRijen) {
    if (String(r.month ?? "").slice(0, 7) !== focusMaand) continue;
    const v = num(r.search_budget_lost_is);
    if (v != null) verlies.set(String(r.campaign_name ?? ""), v);
  }
  return meta.map((m) => {
    const naam = String(m.campaign_name ?? "");
    const doel = num(m.bidding_strategy_target);
    const budget = num(m.budget_amount);
    return {
      naam,
      type: String(m.campaign_type ?? ""),
      strategie: strategiesoort(String(m.bidding_strategy ?? "")),
      strategieRuw: String(m.bidding_strategy ?? ""),
      doel: doel != null && doel > 0 ? doel : null,
      doelBron: m.bidding_target_bron == null || String(m.bidding_target_bron) === "" ? null : String(m.bidding_target_bron),
      dagbudget: budget != null && budget > 0 ? budget : null,
      status: String(m.serving_status ?? ""),
      actief: ACTIEF.test(String(m.serving_status ?? "")),
      budgetverlies: verlies.get(naam) ?? null,
      // Pakket 1 (migratie 135): alleen gezet als de kolom er is.
      ...("bidding_strategy_system_status" in m ? {
        biedSysteemStatus: m.bidding_strategy_system_status == null || m.bidding_strategy_system_status === "" ? null : String(m.bidding_strategy_system_status),
        primaireStatus: m.primary_status == null || m.primary_status === "" ? null : String(m.primary_status),
        primaireStatusRedenen: String(m.primary_status_reasons ?? "").split(",").map((x) => x.trim()).filter(Boolean),
        aanbevolenBudget: num(m.budget_recommended),
        experiment: String(m.experiment_type ?? "").toUpperCase() === "EXPERIMENT",
        shoppingPrioriteit: num(m.shopping_priority),
      } : {}),
      ...("shopping_merchant_id" in m ? {
        shoppingMerchantId: m.shopping_merchant_id == null || m.shopping_merchant_id === "" ? null : String(m.shopping_merchant_id),
        shoppingFeedLabel: m.shopping_feed_label == null || m.shopping_feed_label === "" ? null : String(m.shopping_feed_label),
      } : {}),
    };
  }).filter((c) => c.naam.length > 0);
}

const pct = (f: number): string => `${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(f * 100)}%`;

/**
 * De compacte tabel voor stap 9, 10, 12 en 13 (en stap 1 via de metadata). Alleen actieve
 * campagnes; het budget heet "vandaag", want Google geeft geen budget per maand.
 */
export function biedstrategieTabel(campagnes: readonly CampagneStrategie[], focusMaand: string, valuta?: string | null): string {
  const actief = campagnes.filter((c) => c.actief);
  if (actief.length === 0) return "";
  const rijen = actief.map((c) => {
    const doel = c.doel == null
      ? (c.strategie === "doel_cpa" || c.strategie === "doel_roas" ? "onbekend" : "-")
      : c.strategie === "doel_roas" || c.strategie === "max_conversiewaarde" ? `${c.doel}x` : metValutateken(String(c.doel), valuta ?? undefined);
    const budget = c.dagbudget == null ? "onbekend" : `${metValutateken(String(c.dagbudget), valuta ?? undefined)}/dag`;
    const verlies = c.budgetverlies == null ? "onbekend" : pct(c.budgetverlies);
    return `| ${c.naam} | ${c.type || "?"} | ${STRATEGIE_NL[c.strategie]} | ${doel} | ${budget} | ${verlies} | ${werkendeAanpassingen(c.strategie, c.doel != null)} |`;
  });
  return [
    "",
    "",
    "## Biedstrategie per actieve campagne",
    `Strategie en budget zijn de stand van VANDAAG (Google bewaart geen budget per maand); het budgetverlies is dat van ${focusMaand}.`,
    "",
    `| Campagne | Type | Biedstrategie | Doel | Dagbudget (vandaag) | Verlies door budget (${focusMaand}) | Bodaanpassingen die werken |`,
    "|---|---|---|---|---|---|---|",
    ...rijen,
    "",
    "Regels (de code weigert een actie die ze breekt):",
    "- Adviseer alleen een bodaanpassing die de strategie van die campagne toepast (laatste kolom). Bij Doel-CPA en Doel-ROAS is een apparaataanpassing een aanpassing van het doel per apparaat; zeg dat zo.",
    "- Noem geen doel-CPA of doel-ROAS bij een campagne die er geen heeft, en geen CPC-bod bij slim bieden.",
    "- Bij een campagne met 20% of meer verlies door budget bespaart een lager bod geen geld: het budget gaat naar andere klikken. Schrijf dan \"herverdeling binnen hetzelfde budget\", geen besparing.",
  ].join("\n");
}

// ── Herkenning in de actietekst ─────────────────────────────────────────────

// Een bodaanpassing herkennen: een bod-woord, of een aanpassing/percentage in een actie die niet over
// budget gaat. "Verhoog het dagbudget met +20%, nu de campagne op budget begrensd staat" is geen
// bodaanpassing; zo weigerde de poort van fase A juist de budgetverhoging voor een campagne met 70,8%
// verlies door budget, met de reden "locatieaanpassing" ('staat') of "schema" ('s avonds).
const BOD_WOORD = /\b(?:bod|boden|bodaanpassing\w*|biedaanpassing\w*|bieding\w*|bid|bids|bid adjust\w*|adjust\w*)\b|\b(?:uur|dag|apparaat|device|locatie|regio|doelgroep|zoekwoord|cpc|mobiel\w*|desktop|tablet)-?(?:bod|bodaanpassing|biedaanpassing|bieding)\w*\b/i;
const AANPASSING = /\b\w*aanpassing\w*\b|[-+]\s?\d+\s?%/i;
const BUDGET = /\b\w*budget\w*\b/i;
const APPARAAT = /\b(?:mobiel\w*|mobile|desktop|tablet\w*|apparaat\w*|device\w*)\b/i;
const SCHEMA = /\b(?:(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|weekdag|weekend)\w*|\w*(?:avond|ochtend|middag|nacht)\w*|dagdeel\w*|uren|uurschema|advertentieschema|ad schedule)\b|\b\d{1,2}[:.]00\b/i;
const LOCATIE = /\b(?:locatie\w*|regio\w*|staten|stad|steden|postcode\w*|geo(?:grafisch\w*|targeting)?)\b/i;
const DOELGROEP = /\b(?:doelgroep\w*|audience\w*|remarketinglijst\w*|klantenlijst\w*)\b/i;
const MIN_HONDERD = /-\s?100\s?%|\buitsluit\w*|\bsluit\b[^.]*\buit\b|\bexclu\w*/i;
const DOEL_ROAS = /\b(?:t-?roas|doel-?roas|target[- ]roas|roas-?doel)\b/i;
const DOEL_CPA = /\b(?:t-?cpa|doel-?cpa|target[- ]cpa|cpa-?doel)\b/i;
// Een doel instellen of naar een doelstrategie overschakelen (geen wijziging van een bestaand doel).
const DOEL_INSTELLEN = /\b(?:schakel\w*|overschakel\w*|omschakel\w*|stap\w* over|switch\w*|migreer\w*|instell\w*)\b|\bover\s+(?:naar|op)\b|\bstel\b[^.;]*\bin\b|\bzet\b[^.;]*\bom\b|\b(?:van|naar)\s+(?:een\s+)?(?:doel-?(?:cpa|roas)|t-?(?:cpa|roas)|target[- ](?:cpa|roas))\b/i;
const CPC_BOD = /\b(?:max(?:imale|imum)?\.?\s*cpc|cpc-?bod\w*|zoekwoordbod\w*|handmatig\w* bod\w*|bod per zoekwoord)\b/i;
const VERLAGING = /\b(?:verlaag\w*|verminder\w*|negatie\w*|omlaag)\b|-\s?\d+\s?%/i;
const BESPARING = /\bbespa\w*|\breductie\b|\bminder (?:spend|kosten|uitgaven)\b/i;
const OVERIGE = /\b(?:overige|alle|andere)\s+(?:search-?\s*)?campagnes\b/i;

/** De soorten bodaanpassing in een actie (leeg: geen bodaanpassing). */
export function aanpassingssoorten(tekst: string): Aanpassingssoort[] {
  const isBod = BOD_WOORD.test(tekst) || (AANPASSING.test(tekst) && !BUDGET.test(tekst));
  if (!isBod) return [];
  const uit: Aanpassingssoort[] = [];
  if (APPARAAT.test(tekst)) uit.push("apparaat");
  if (SCHEMA.test(tekst)) uit.push("schema");
  if (LOCATIE.test(tekst)) uit.push("locatie");
  if (DOELGROEP.test(tekst)) uit.push("doelgroep");
  return uit;
}

export interface PoortUitkomst {
  uitkomst: "door" | "voorwaarde" | "weg";
  /** Regel-id, voor het overzicht en de tests. */
  regel?: string;
  reden?: string;
  /** Zin die bij een "voorwaarde" achter de handeling of in de voorwaarde komt. */
  voorwaarde?: string;
  /** Vervangt het doel (de besparingsregel). */
  doel?: string;
  /**
   * Een actie die een recente eigen wijziging terugdraait (regel "draait_recente_wijziging_terug"): geen actie maar een
   * evaluatiepunt met datum (recente-wijzigingen.ts; jury maandrun 12 december, fout a).
   */
  evaluatie?: Tegenspraak;
  /**
   * Jury maandrun 18 december 2026, verbeterpunt 9: de actie had meer deelhandelingen en een deel draaide een recente eigen
   * wijziging terug of vroeg die eerst te evalueren. Dat deel staat hier als evaluatiepunt; de actie gaat door met
   * `handeling` (de overige delen) op `campagne`. Weggelaten: de actie is ongewijzigd.
   */
  evaluaties?: Tegenspraak[];
  handeling?: string;
  campagne?: string | null;
}

/**
 * Het concrete bedrag bij een budgetstap in procenten op een campagne met een bekend dagbudget ("verhoog het dagbudget met
 * maximaal 20%" wordt "... (dagbudget van 120 naar 144 (+20%))"). Alleen een percentage dat BIJ HET BUDGET hoort ("budget
 * ... met 20%", "20% meer budget"), en precies één; anders de tekst ongewijzigd. Zonder valuta: in de stijl van de
 * wijzigingsteksten (recente-wijzigingen.ts).
 * Review 18 december 2026, punt 3: "zolang de ROAS boven 350% blijft" gaf een budgetstap van +50% (de regex las "50%" uit
 * "350%"), en "Lost IS (Budget) boven 30%" of "de CTR is 4,5%" ook. Nu geen cijfer direct voor het percentage en geen
 * metriekwoord ervoor.
 */
const BUDGET_PCT = [
  /\b\w*budget\w*[^;%\n]{0,160}?\bmet\s+(?:maximaal\s+|max\.?\s+|hooguit\s+|ongeveer\s+|circa\s+|zo'?n\s+|tot\s+)?(?<![\d.,])([+-]?\d{1,2}(?:[.,]\d+)?)\s?%/gi,
  /(?<![\d.,])([+-]?\d{1,2}(?:[.,]\d+)?)\s?%\s+(?:meer|minder|extra|hoger|lager)\s+(?:dag)?budget/gi,
];
const METRIEK_VOOR_PCT = /\b(?:roas|is|ctr|cpa|cpc|cvr|impression|aandeel|share|lost|conversieratio)\b/i;

export function budgetStapConcreet(tekst: string, dagbudget: number | null | undefined): string {
  if (!dagbudget || !(dagbudget > 0) || !/budget/i.test(tekst) || /\bvan\s+\S*\d[\d.,]*\s+naar\b/i.test(tekst)) return tekst;
  const waarden = new Set<number>();
  for (const re of BUDGET_PCT) {
    for (const m of tekst.matchAll(re)) {
      // Het stuk tussen "budget" en het getal mag geen metriek noemen ("budget zolang de ROAS met 20% stijgt") en geen
      // nieuwe zin beginnen (een campagnenaam mag wel een punt hebben).
      const tussen = m[0].slice(0, m[0].lastIndexOf(m[1]));
      if (METRIEK_VOOR_PCT.test(tussen) || /[.!?]\s+\p{Lu}/u.test(tussen)) continue;
      waarden.add(Math.abs(Number(m[1].replace(",", "."))));
    }
  }
  if (waarden.size !== 1) return tekst;
  const p = [...waarden][0];
  const omlaag = /\b(?:verlaag\w*|verminder\w*|beperk\w*|omlaag)\b/i.test(tekst);
  const omhoog = /\b(?:verhoog\w*|verruim\w*|vergroot\w*|omhoog|opschal\w*)\b/i.test(tekst);
  if (!(p > 0) || omlaag === omhoog) return tekst;
  const naar = Math.round(dagbudget * (1 + (omhoog ? p : -p) / 100) * 100) / 100;
  const g = (x: number) => String(x).replace(".", ",");
  return `${tekst.replace(/[.\s]+$/, "")} (dagbudget van ${g(dagbudget)} naar ${g(naar)} (${omhoog ? "+" : "-"}${g(p)}%))`;
}

/** Een wijziging na de analysemaand die een actie op dezelfde campagne raakt (W-feit). */
export interface WijzigingNa {
  /** De laatste dag met zo'n wijziging (YYYY-MM-DD). */
  datum: string;
  /** De soorten, in gewone taal ("budget van 410 naar 60", "nieuwe advertentiegroep"; verzonnen bedragen). */
  soorten: string[];
}

export interface ActiepoortContext {
  campagnes: readonly CampagneStrategie[];
  /**
   * Afspraken met de klant uit de klantfeiten (lib/memory/klantfeiten.ts): een verboden ingreep op een campagne gaat
   * weg (afspraak_klant), een uitgestelde komt alleen terug met "zodra ...". Weggelaten: geen afspraken.
   */
  afspraken?: readonly Afspraak[];
  /** De meting is rood (diagnose A-01): een lage ROAS is geen grond om budget weg te halen (C10). */
  metingRood?: boolean;
  /**
   * Campagnes die NA de analysemaand al ingrijpend gewijzigd zijn (naam in kleine letters), uit
   * ads_change_history. Een actie op zo'n campagne wordt "evalueer eerst": de maandrun van 8 december
   * adviseerde wat de klant op 1 december zelf al had gedaan.
   */
  gewijzigdNaPeriode?: ReadonlyMap<string, WijzigingNa>;
  /**
   * De eigen wijzigingen van na de focusmaand of van de laatste 14 dagen (recente-wijzigingen.ts), ook uitsluitingen. Een
   * actie die er een terugdraait of tegenspreekt, gaat weg als actie en wordt een evaluatiepunt met datum.
   */
  eigenWijzigingen?: readonly EigenWijziging[];
}

/** De resourcetypes die een W-feit kunnen zijn; de route filtert de query hierop. */
export const W_FEIT_RESOURCES = ["CAMPAIGN", "CAMPAIGN_BUDGET", "AD_GROUP"] as const;

const micros = (v: unknown): number | null => {
  const m = String(v ?? "").match(/"amountMicros"\s*:\s*"?(\d+)/);
  return m ? Number(m[1]) / 1_000_000 : null;
};

/**
 * Of een rij uit ads_change_history een W-feit is (ontwerp fase 1, diagnoseWijzigingen): een nieuwe
 * campagne, advertentiegroep of budget, een budgetwijziging van meer dan 20%, of een campagnewijziging
 * van status, biedstrategie, doel of budgetkoppeling. Geeft de soort in gewone taal, of null.
 *
 * Een nieuwe uitsluiting, een zoekwoord of een advertentie is GEEN W-feit: in een beheerd account
 * heeft vrijwel elke campagne binnen 30 dagen wel zo'n wijziging (de klant van de maandrun: 197
 * AD_GROUP_CRITERION en 172 CAMPAIGN_CRITERION CREATE), en dan kreeg elke aanbeveling "evalueer eerst".
 */
export function wFeitSoort(r: Record<string, unknown>): string | null {
  const resource = String(r.resource_type ?? "").toUpperCase();
  const soort = String(r.change_type ?? "").toUpperCase();
  const oud = String(r.old_value ?? "");
  const nieuw = String(r.new_value ?? "");
  if (soort === "CREATE") {
    if (resource === "CAMPAIGN") return "nieuwe campagne";
    if (resource === "AD_GROUP") return "nieuwe advertentiegroep";
    if (resource === "CAMPAIGN_BUDGET") return "nieuw budget";
    return null;
  }
  if (resource === "CAMPAIGN_BUDGET" && soort === "UPDATE") {
    const van = micros(oud), naar = micros(nieuw);
    if (van == null || naar == null) return "budgetwijziging";
    if (van > 0 && Math.abs(naar - van) / van <= 0.2) return null;
    return `budget van ${van} naar ${naar}`;
  }
  if (resource === "CAMPAIGN" && (soort === "UPDATE" || soort === "REMOVE")) {
    const beide = `${oud} ${nieuw}`;
    if (soort === "REMOVE") return "campagne verwijderd";
    if (/"status"/.test(beide)) return "statuswijziging";
    if (/bidding|target(?:Cpa|Roas|Spend|ImpressionShare)|maximize|manualCpc/i.test(beide)) return "biedstrategie of doel";
    if (/campaignBudget/.test(beide)) return "ander budget gekoppeld";
    return null;
  }
  return null;
}

/** De campagnes met een W-feit na de analysemaand, als kaart naam (klein) -> laatste datum en soorten. */
export function gewijzigdNaPeriode(rijen: readonly Record<string, unknown>[], periodEnd: string): Map<string, WijzigingNa> {
  const eind = periodEnd.slice(0, 10);
  const uit = new Map<string, WijzigingNa>();
  // Per soort de (laatste) dag: een soort van een andere dag dan de laatste krijgt haar eigen datum erbij (jury maandrun
  // 12 december 2026, verbeterpunt 8: "op 2026-12-01 gewijzigd (budget van 170 naar 410, ...; verzonnen bedragen)", terwijl die verhoging op
  // 24 november was).
  const dagen = new Map<string, Map<string, string>>();
  for (const r of rijen) {
    const dag = String(r.change_datetime ?? "").slice(0, 10);
    const naam = String(r.campaign_name ?? "").trim().toLowerCase();
    if (!naam || !dag || dag <= eind) continue;
    const soort = wFeitSoort(r);
    if (!soort) continue;
    const bestaand = uit.get(naam) ?? { datum: dag, soorten: [] };
    if (dag > bestaand.datum) bestaand.datum = dag;
    if (!bestaand.soorten.includes(soort)) bestaand.soorten.push(soort);
    uit.set(naam, bestaand);
    const d = dagen.get(naam) ?? new Map<string, string>();
    if (!d.has(soort) || dag > d.get(soort)!) d.set(soort, dag);
    dagen.set(naam, d);
  }
  for (const [naam, w] of uit) {
    const d = dagen.get(naam);
    w.soorten = w.soorten.map((soort) => (d?.get(soort) && d.get(soort) !== w.datum ? `${soort} op ${d.get(soort)}` : soort));
  }
  return uit;
}

// ── Verboden acties (C10) ───────────────────────────────────────────────────

export type VerbodenActieRegel = "rsa_bulk_herschrijven" | "verwijderen_zonder_resultaat" | "producten_verwijderen" | "samenvoegen_zonder_voorwaarde" | "budget_weg_op_lage_roas"
  // Klantfeiten (migratie 129, lib/memory/klantfeiten.ts): een afspraak met de klant verbiedt deze ingreep op deze campagne.
  | "afspraak_klant"
  // Beslisbomen (eigenaar, vraag 16 en 17, 10 dec 2026): merk met generiek, en de bakken van een labelstrategie.
  | "merk_met_generiek" | "labelstrategie_samenvoegen";
export const VERBODEN_ACTIEREGELS: ReadonlySet<string> = new Set<VerbodenActieRegel>(["rsa_bulk_herschrijven", "verwijderen_zonder_resultaat", "producten_verwijderen", "samenvoegen_zonder_voorwaarde", "budget_weg_op_lage_roas", "afspraak_klant", "merk_met_generiek", "labelstrategie_samenvoegen"]);

// Herschrijven: de werkwoorden die op tekst slaan. "Vervang" en "vernieuw" alleen met een tekstobject
// (koppen, beschrijvingen, advertentieteksten, RSA's): "vervang in alle advertenties de oude prijs" is
// een correctie, geen herschrijving (review C-a, punt 3).
const HERSCHRIJF = /\b(?:herschrijf\w*|herschreven|rewrite\w*)\b|\bschrijf\s+(?:\w+\s+){0,4}opnieuw\b|\bopnieuw\s+(?:te\s+)?schrijven\b/i;
const VERVANG = /\b(?:vervang\w*|vernieuw\w*)\b/i;
const TEKSTOBJECT = /\b(?:advertentie)?teksten?\b|\bkop(?:pen|teksten?)\b|\bbeschrijving\w*|\bheadlines?\b|\bdescriptions?\b|\bRSA'?s?\b|\bresponsive\s+search\s+ads?\b|\bad\s*copy\b/i;
// Nieuwe RSA's die de oude vervangen ("maak nieuwe RSA's en pauzeer de oude"): in feite alles herschrijven.
const NIEUWE_RSA = /\b(?:maak|schrijf|zet)\s+(?:\w+\s+){0,2}nieuwe\s+(?:RSA'?s?|advertenties|responsive\s+search\s+ads?)\b/i;
const OUDE_WEG = /\b(?:pauzeer\w*|verwijder\w*|vervang\w*|zet\s+(?:\w+\s+){0,2}uit)\s+(?:\w+\s+){0,2}(?:oude|bestaande|huidige)\b|\b(?:oude|bestaande|huidige)\s+(?:\w+\s+){0,2}(?:pauzeren|verwijderen|uitzetten)\b/i;
// "alle RSA's", "elke advertentie", "de advertenties in bulk", "voor alle advertentiegroepen": het meervoud
// of de bulk hoort bij de advertenties zelf. "Herschrijf alle koppen van de merk-RSA" is één advertentie
// en gaat door.
const RSA_BULK = /\b(?:alle|elke|iedere?|al\s+de)\s+(?:\w+\s+){0,2}(?:RSA'?s?|responsive\s+search\s+ads?|advertentie\w*|zoekadvertentie\w*)\b|\b(?:RSA'?s?|advertentie\w*)\s+(?:\w+\s+){0,3}(?:in\s+bulk|massaal|allemaal|account-?breed)\b|\b(?:RSA'?s?|advertentie\w*)\b[^.;]*\bin\s+bulk\b|\bin\s+bulk\b[^.;]*\b(?:RSA'?s?|advertentie\w*)\b/i;
const VERWIJDER = /\b(?:verwijder\w*|delete\w*|schrap\w*|remove\w*|weghal\w*|wis)\b|\bhaal\s+(?:\w+\s+){0,5}weg\b|\bweg\s+te\s+halen\b/i;
const PRODUCT_UIT = /\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bexclu\w*/i;
const PAUZEER = /\bpauzeer\w*|\bpauzeren\b|\bop\s+pauze\b/i;
// Het meervoud is de klasse ("zoekwoorden zonder conversies", "producten zonder verkoop"): dat is het
// verwijderen in bulk dat de specialist verbiedt (R5: "alle zoekwoorden", "alle producten met 0 sales").
// Eén zoekwoord of één product bij naam gaat door (review C-a, punt 1).
const ZOEKWOORDEN = /\bzoekwoorden\b|\bkeywords\b|\b(?:alle|elke?|iedere?)\s+(?:\w+\s+){0,2}(?:zoekwoord|keyword)\w*|\b\d+\s+(?:\w+\s+)?(?:zoekwoord|keyword)\w*/i;
const PRODUCTEN = /\bproducten\b|\bartikelen\b|\bSKU'?s\b|\b(?:alle|elke?|iedere?)\s+(?:\w+\s+){0,2}(?:product|artikel|SKU)\w*|\b\d+\s+(?:\w+\s+)?(?:product|artikel|SKU)\w*/i;
// Zonder RESULTAAT. "Zonder vertoningen" valt er niet onder: zo'n zoekwoord heeft geen historie die
// verloren gaat (review C-a, punt 1).
const ZONDER_RESULTAAT = /\bzonder\s+(?:\w+\s+){0,2}(?:resultaat|resultaten|conversies?|verkopen|verkoop|omzet|sales|klikken)\b|\bniet[- ]?converterend\w*|\bnon[- ]?convert\w*|\b0\s+(?:conversies|verkopen|sales)\b|\bzombie\w*|\bnooit\s+verkocht\b/i;
export const SAMENVOEGEN = /\bsamenvoeg\w*|\bsamengevoegd\b|\bsamen\s+te\s+voegen\b|\bvoeg\w*\s+(?:\w+\s+){0,6}samen\b|\bcombineer\w*|\bcombineren\b|\bgecombineerd\b|\bonder\s*(?:te\s+)?breng\w*\s+(?:\w+\s+){0,2}in\s+één\b|\bbreng\w*\s+(?:\w+\s+){0,6}onder\s+in\s+één\b|\bconsolid\w*|\bbundel\w*|\bmerge\w*/i;
// Een onderzoek naar samenvoegen ("onderzoek of Alfa en Beta samengevoegd kunnen worden") voegt niets
// samen: geen verbod, wel de voorwaarde en het risico.
const ONDERZOEK_OF = /\b(?:onderzoek|bekijk|beoordeel|toets|ga\s+na|kijk|check|controleer|evalueer)\w*\b[^.;]*\bof\b/i;
const MAAND = "(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)";
export const MET_VOORWAARDE = new RegExp(String.raw`\b(?:zodra|nadat|mits|voordat|op\s+voorwaarde)\b|\bpas\s+(?:als|na|wanneer|nadat)\b|\bna\s+(?:de\s+|het\s+|een\s+)?(?:meting|meetfix|meetaudit|actie\s*\d|feed|doelgroepen|remarketing|evaluatie|herstel|piek|feestdagen|kerst|black\s+friday|leerfase|test)\b|\bna\s+(?:begin\s+|eind\s+|half\s+)?${MAAND}\b|\bals\s+(?:de\s+)?(?:meting|feed)\s+(?:klopt|groen|in\s+orde|hersteld)`, "i");
// Een oordeel op de ROAS of het rendement. "Onrendabele spend" bij een campagne zonder conversies is
// geen ROAS-oordeel (er is geen waarde om te wegen): ZONDER_CONVERSIES haalt dat eruit.
const LAGE_ROAS = /\b(?:lage|lagere|laagste|slechte|zwakke|tegenvallende)\s+(?:\w+\s+)?ROAS\b|\bROAS\s+(?:\w+\s+){0,2}(?:onder|beneden|lager\s+dan|<)|\bROAS\s+(?:van\s+)?0[,.]\d+|\blaag[- ]?renderend\w*|\bslecht[- ]?renderend\w*|\b(?:laag|laagste|weinig)\s+rendement\b|\blow[- ]roas\b/i;
const VERLIESLATEND = /\bverlie[sz]latend\w*|\bverliesgevend\w*|\bonrendabel\w*/i;
const ZONDER_CONVERSIES = /\bzonder\s+(?:\w+\s+)?conversies?\b|\b(?:0|geen)\s+conversies?\b/i;
const BUDGET_WEG = /\b(?:verlaag\w*|verminder\w*|schrap\w*|weghal\w*|verschuif\w*|verschuiven|herverdeel\w*|herverdelen|heralloc\w*|pauzeer\w*|pauzeren|stop\w*|beperk\w*|afschal\w*|bezuinig\w*|reduceer\w*)\b|\bhaal\s+(?:\w+\s+){0,5}weg\b|\bschaal\s+(?:\w+\s+){0,2}af\b|\bweg\s+(?:bij|van)\b/i;
const PMAX = /\b(?:performance\s+max|pmax)\b/i;
const START = /\b(?:start\w*|lanceer\w*|opzet\w*|introducee?r\w*|activeer\w*|begin\w*|test\w*|toevoeg\w*)\b|\bzet\s+(?:\w+\s+){0,5}op\b|\bop\s+te\s+zetten\b|\bvoeg\s+(?:\w+\s+){0,4}toe\b/i;

// ── Zinsnedes en ontkenning (review C-a, punt 1) ───────────────────────────
//
// De regels toetsen per ZINSNEDE: het werkwoord en zijn object moeten bij elkaar horen. "Verwijder dubbele
// zoekwoorden en pauzeer zoekwoorden zonder conversies" is twee handelingen, en geen van beide verwijdert
// zoekwoorden zonder resultaat. Een nieuwe zinsnede begint bij ; . ! ? en bij een komma, "en", "of",
// "maar" of "daarna" vóór een gebiedend werkwoord ("Voeg Alfa en Beta samen" blijft één zinsnede).
const GEBIEDEND = String.raw`(?:pauzeer|verwijder|voeg|zet|sluit|verlaag|verhoog|herschrijf|vervang|start|maak|controleer|evalueer|haal|verschuif|combineer|bundel|stop|houd|laat|test|breid|beperk|schrap|wis|loop|bekijk|onderzoek|kijk|plaats|breng|verplaats|splits|verbeter|verbreed|vernieuw|wacht|schrijf|leg|richt|gebruik|meet)`;
const ZINSNEDE_GRENS = new RegExp(String.raw`[;!?]|\.\s+|,\s*(?=(?:(?:en|of|maar|daarna|dan)\s+)?${GEBIEDEND}\b)|\s(?:en|of|maar|daarna)\s+(?=${GEBIEDEND}\b)`, "i");
// "in plaats van X": X is het afgewezen alternatief, niet de handeling.
const IN_PLAATS_VAN = /\b(?:in\s+plaats\s+van|i\.p\.v\.?)\s.*$/i;

/** De zinsnedes van een handeling, zonder het afgewezen alternatief na "in plaats van". */
export function zinsnedes(tekst: string): string[] {
  return tekst.split(ZINSNEDE_GRENS).map((d) => d.replace(IN_PLAATS_VAN, "").trim()).filter((d) => d.length > 0);
}

/**
 * De eerste plek waar `re` in `deel` voorkomt zonder ontkenning ("niet uitsluiten", "voeg Alfa en Beta
 * niet samen", "geen budget weghalen"), of -1. "Zonder" telt hier niet als ontkenning: "zonder
 * conversies" is het object.
 */
export function bevestigdeMatch(re: RegExp, deel: string): number {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of deel.matchAll(g)) {
    const i = m.index ?? 0;
    if (isOntkend(deel.slice(0, i), { zonder: false }) || /\b(?:niet|nooit|geen)\b/i.test(m[0])) continue;
    return i;
  }
  return -1;
}

/**
 * Voegt deze handeling campagnes samen? "actie" (een samenvoeging), "onderzoek" (eerst nagaan of het
 * kan), of null (geen samenvoeging, of ontkend).
 */
// Eigenaar, vraag 13 (10 dec 2026): "bundel in een portfolio(-biedstrategie)" of "een gedeelde biedstrategie" voegt geen
// campagnes samen; de campagnes blijven bestaan. Dat viel eerder onder \bbundel\w* en dus onder het samenvoegverbod.
const SAMENVOEGEN_ECHT = new RegExp(SAMENVOEGEN.source.replace("|\\bbundel\\w*", ""), "i");
const PORTFOLIO_BUNDEL = /\bportfolio\w*|\bgedeelde\s+biedstrategie\w*|\bshared\s+(?:bid\s+)?strateg\w*/i;

export function samenvoegActie(tekst: string): "actie" | "onderzoek" | null {
  let onderzoek = false;
  for (const deel of zinsnedes(tekst)) {
    // Alleen "bundelen" (geen samenvoegen of combineren erbij) in een portfolio telt niet.
    if (PORTFOLIO_BUNDEL.test(deel) && !SAMENVOEGEN_ECHT.test(deel)) continue;
    const i = bevestigdeMatch(SAMENVOEGEN, deel);
    if (i < 0) continue;
    if (ONDERZOEK_OF.test(deel.slice(0, i))) { onderzoek = true; continue; }
    return "actie";
  }
  return onderzoek ? "onderzoek" : null;
}

/** Verwijdert of sluit deze zinsnede iets uit (bevestigd, en niet na een "pauzeer" ervoor)? */
function verwijdert(deel: string, ook?: RegExp): boolean {
  for (const re of ook ? [VERWIJDER, ook] : [VERWIJDER]) {
    const i = bevestigdeMatch(re, deel);
    if (i >= 0 && !PAUZEER.test(deel.slice(0, i))) return true;
  }
  return false;
}

// ── Afspraken met de klant (klantfeiten, migratie 129) ─────────────────────

// Per ingreep de werkwoorden die hem in een handeling herkennen. Bevestigd en per zinsnede (bevestigdeMatch):
// "Remarketing Nu niet pauzeren" of "laat Remarketing Nu staan" breekt de afspraak niet. Tussen werkwoord en partikel
// staat elk woord (\S+), ook "#2" van een campagnenaam: met \w+ ontsnapte "Zet Remarketing Nu #2 uit" (review C-d, punt 2).
// "Beperk" alleen met budget of bestedingen ("beperk de doelgroep tot ..." schaalt niets af), en "stop" alleen als
// werkwoord ("stopwoorden" is geen ingreep) (review C-d, punt 13).
const AFSPRAAK_INGREEP: Record<AfspraakIngreep, RegExp> = {
  pauzeren: /\bpauzeer\w*|\bpauzeren\b|\bop\s+pauze\b|\bzet\s+(?:\S+\s+){0,5}uit\b|\buit\s*(?:te\s+)?zetten\b|\bstop(?:pen|t|zet\w*)?\b|\bpause\b/i,
  afschalen: /\bafschal\w*|\bschaal\s+(?:\S+\s+){0,4}af\b|\bverlaag\w*\s+(?:\S+\s+){0,5}(?:budget|dagbudget|bod|biedingen|bestedingen)\b|\b(?:dag)?budget\s+(?:\S+\s+){0,4}(?:verlagen|verlaagd|omlaag|halveren|terugbrengen)\b|\bminder\s+budget\b|\bterugschroe\w*|\bschroef\s+(?:\S+\s+){0,4}terug\b|\bbeperk\w*\s+(?:\S+\s+){0,3}(?:dag)?(?:budget|bestedingen)\b|\b(?:dag)?budget\s+(?:\S+\s+){0,3}beperk\w*|\bscale\s+down\b/i,
  verwijderen: VERWIJDER,
  samenvoegen: SAMENVOEGEN,
  starten: START,
  opschalen: /\bopschal\w*|\bschaal\s+(?:\S+\s+){0,4}op\b|\bverhoog\w*\s+(?:\S+\s+){0,5}(?:dag)?budget\b|\bmeer\s+budget\b|\bscale\s+up\b/i,
  wijzigen: /\bwijzig\w*|\baanpass\w*|\bpas\s+(?:\S+\s+){0,5}aan\b/i,
};
// Budget dat van de campagne WEG gaat (afschalen): "verschuif 30% van het budget van X naar Y", "haal budget weg bij X",
// "zet het budget van X elders in". De richting telt: "van X naar Y" schaalt X af, "van Y naar X" niet.
const VERSCHUIF = /\b(?:verschuif\w*|verschuiven|verplaats\w*|herverdeel\w*|herverdelen|heralloc\w*|hevel\w*|haal)\b/i;
const BUDGETWOORD = /\b(?:dag)?budget\w*|\bbestedingen\b|\bspend\b/i;
const ELDERS = /\belders\b|\bandere\s+campagnes?\b/i;
const INGREEP_NL: Record<AfspraakIngreep, string> = { pauzeren: "pauzeren", afschalen: "afschalen", verwijderen: "verwijderen", samenvoegen: "samenvoegen", starten: "starten", opschalen: "opschalen", wijzigen: "wijzigen" };
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** De campagnenaam als geheel: "Remarketing Nu #2" raakt "Remarketing Nu #20" en "Remarketing Nu" niet. */
const naamRe = (naam: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(naam.trim())}(?![\\p{L}\\p{N}])`, "iu");

/** Gaat er in deze zinsnede budget weg BIJ deze campagne (zij is de bron, niet het doel)? */
export function budgetWegBij(deel: string, campagne: string): boolean {
  if (!BUDGETWOORD.test(deel) || /\b(?:niet|geen|nooit)\b/i.test(deel)) return false;
  const bron = new RegExp(`\\b(?:van|bij|uit)\\s+(?:(?!(?:naar|op|in|bij)\\b)\\S+\\s+){0,3}?${naamRe(campagne).source}`, "iu");
  return bron.test(deel) && (VERSCHUIF.test(deel) || ELDERS.test(deel));
}

/** Noemt deze tekst het onderwerp van de afspraak: de campagne bij naam, of het onderwerp (PMax)? */
function noemt(a: Afspraak, t: string): boolean {
  if (a.campagne) return naamRe(a.campagne).test(t);
  const onderwerp = (a.onderwerp ?? "").toLowerCase();
  if (!onderwerp) return false;
  return t.toLowerCase().includes(onderwerp) || (PMAX.test(onderwerp) && PMAX.test(t));
}

/**
 * De ingreep van de afspraak die deze handeling uitvoert, of null. Het werkwoord en de campagne horen bij ELKAAR: in
 * dezelfde zinsnede, of de campagne is het object van de actie. "Verlaag het budget van Search Generiek en laat
 * Remarketing Nu #2 ongemoeid" verlaagt niets aan Remarketing Nu #2 (review C-d, punt 1).
 */
function geraakteIngreep(a: Afspraak, tekst: string, object: string | null | undefined): AfspraakIngreep | null {
  const opObject = !!object && noemt(a, object);
  for (const deel of zinsnedes(tekst)) {
    if (!opObject && !noemt(a, deel)) continue;
    const i = a.ingrepen.find((x) => bevestigdeMatch(AFSPRAAK_INGREEP[x], deel) >= 0 || (x === "afschalen" && !!a.campagne && budgetWegBij(deel, a.campagne)));
    if (i) return i;
  }
  return null;
}

// Woorden die in elke voorwaarde kunnen staan en dus niets zeggen over WELKE voorwaarde het is.
const VOORWAARDE_LOS = new Set(["klaar", "staat", "staan", "gereed", "heeft", "hebben", "wordt", "worden", "zijn", "eerst", "nieuwe"]);
/**
 * Noemt de handeling de voorwaarde van DEZE afspraak ("zodra de meetfix klaar is", "na de meetfix")? Een andere
 * voorwaarde ("zodra de feed klaar is") is niet de afspraak (review C-d, punt 7). De kern van de voorwaarde (de
 * woorden van vier letters of meer zonder de losse) moet erin staan, met een woord van voorwaarde (MET_VOORWAARDE).
 */
function voorwaardeGenoemd(a: Afspraak, tekst: string): boolean {
  if (!a.voorwaarde || !MET_VOORWAARDE.test(tekst)) return false;
  const t = tekst.toLowerCase();
  const kern = (a.voorwaarde.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 4 && !VOORWAARDE_LOS.has(w));
  return kern.length > 0 ? kern.every((w) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(w)}`, "u").test(t)) : t.includes(a.voorwaarde.toLowerCase());
}

/**
 * Breekt deze handeling een afspraak met de klant? "weg" bij een verboden ingreep op de campagne van de afspraak
 * (pauzeren of afschalen van een remarketingcampagne die moet blijven staan), "zodra" bij een uitgestelde ingreep
 * die niet de voorwaarde van de afspraak noemt (Performance Max pas na de meetfix). Null: geen afspraak geraakt.
 */
export function afspraakVoor(tekst: string, object: string | null | undefined, afspraken: readonly Afspraak[] | null | undefined): { afspraak: Afspraak; uitkomst: "weg" | "zodra"; reden: string } | null {
  for (const a of afspraken ?? []) {
    const ingreep = geraakteIngreep(a, tekst, object);
    if (!ingreep) continue;
    if (a.soort === "verboden") {
      return { afspraak: a, uitkomst: "weg", reden: `Afspraak met de klant (klantfeit): "${a.campagne}" niet ${INGREEP_NL[ingreep]}${a.voorwaarde ? ` tot ${a.voorwaarde}` : ""}.` };
    }
    if (voorwaardeGenoemd(a, tekst)) continue;
    return { afspraak: a, uitkomst: "zodra", reden: `Afspraak met de klant (klantfeit): ${a.onderwerp ?? a.campagne} ${INGREEP_NL[ingreep]} pas zodra ${a.voorwaarde}.` };
  }
  return null;
}

/**
 * De uitgestelde afspraak die deze handeling uitvoert, ook als ze de voorwaarde al noemt: het "wanneer" in het format
 * is dan altijd die van de afspraak, nooit een voorwaarde die het model zelf koos (review C-d, punt 7).
 */
export function uitgesteldeAfspraak(tekst: string, object: string | null | undefined, afspraken: readonly Afspraak[] | null | undefined): Afspraak | null {
  return (afspraken ?? []).find((a) => a.soort === "uitgesteld" && geraakteIngreep(a, tekst, object) !== null) ?? null;
}

/** De "wanneer" van een uitgestelde ingreep: alleen zodra de voorwaarde van de afspraak vervuld is. */
export const zodraAfspraak = (a: Afspraak): string => `zodra ${a.voorwaarde} (afspraak met de klant), niet eerder`;

/**
 * Is deze actie een verboden actie (C10)? Geeft de regel en de reden, of null. Gedeeld door keurActie
 * en het format (dat ook de aanbevelingen van de oude opbouw zonder actiepoort ziet).
 */
export function verbodenActie(tekst: string, ctx: { metingRood?: boolean; afspraken?: readonly Afspraak[]; object?: string | null; lageRoasGeenBewijs?: boolean; campagneNamen?: readonly string[] } = {}): { regel: VerbodenActieRegel; reden: string } | null {
  const delen = zinsnedes(tekst);
  // Een afspraak met de klant gaat voor alles: die ingreep op die campagne is uitgesloten (klantfeiten).
  const afspraak = afspraakVoor(tekst, ctx.object, ctx.afspraken);
  if (afspraak?.uitkomst === "weg") return { regel: "afspraak_klant", reden: afspraak.reden };
  const herschrijft = (d: string) => bevestigdeMatch(HERSCHRIJF, d) >= 0 || (bevestigdeMatch(VERVANG, d) >= 0 && TEKSTOBJECT.test(d));
  if (delen.some((d) => herschrijft(d) && RSA_BULK.test(d)) || (NIEUWE_RSA.test(tekst) && RSA_BULK.test(tekst) && OUDE_WEG.test(tekst))) {
    return { regel: "rsa_bulk_herschrijven", reden: "Alle advertenties tegelijk herschrijven maakt het effect onmeetbaar en gooit de leerdata van de goede weg: per advertentiegroep, de zwakste eerst." };
  }
  if (delen.some((d) => ZONDER_RESULTAAT.test(d) && PRODUCTEN.test(d) && verwijdert(d, PRODUCT_UIT))) {
    return { regel: "producten_verwijderen", reden: "Producten zonder verkoop niet in bulk verwijderen of uitsluiten: pauzeren, of in een eigen groep (bucket) met een laag bod, zodat ze terug kunnen als ze gaan lopen." };
  }
  if (delen.some((d) => ZONDER_RESULTAAT.test(d) && ZOEKWOORDEN.test(d) && verwijdert(d))) {
    return { regel: "verwijderen_zonder_resultaat", reden: "Zoekwoorden zonder resultaat niet in bulk verwijderen maar pauzeren: dan blijft hun historie en kunnen ze terug (A-10)." };
  }
  // Eigenaar, vraag 16 (10 dec 2026), B: NOOIT merk en non-brand samenvoegen, ook niet met een voorwaarde. Vraag 17: bij
  // een labelstrategie niet samenvoegen, tenzij blijkt dat de opzet niet werkt (dan een andere opzet): weg met de vraag.
  // Ook een portfolio of gedeelde biedstrategie telt hier (één doel middelt twee CPA's). Review beslisbomen, punt 7.
  if (samenvoegActie(tekst) === "actie" || PORTFOLIO_BUNDEL.test(tekst)) {
    const genoemd = genoemdeCampagnes(`${tekst} ${ctx.object ?? ""}`, ctx.campagneNamen ?? []);
    if (genoemd.length >= 2 && mengtMerkEnGeneriek(genoemd)) {
      return { regel: "merk_met_generiek", reden: `Merk en generiek niet samenvoegen of onder één doel brengen (${genoemd.map((n) => `"${n}"`).join(", ")}): het doel wordt het gemiddelde van twee heel verschillende CPA's en het budget schuift naar de goedkope merkkant (vraag 16).` };
    }
    if (genoemd.length >= 2 && raaktLabelstrategie(genoemd)) {
      return { regel: "labelstrategie_samenvoegen", reden: `Campagnes van een labelstrategie (${genoemd.filter((n) => LABELSTRATEGIE.test(n)).map((n) => `"${n}"`).join(", ")}) halen bewust niet evenveel conversies: niet samenvoegen of onder één doel brengen. ${LABELSTRATEGIE_VRAAG} (vraag 17)` };
    }
  }
  if (samenvoegActie(tekst) === "actie" && !MET_VOORWAARDE.test(tekst)) {
    return { regel: "samenvoegen_zonder_voorwaarde", reden: "Samenvoegen alleen met een voorwaarde: pas na de meting, de feed en de doelgroepen, niet in een piek, met risico hoog (R2, B-06)." };
  }
  const opRendement = LAGE_ROAS.test(tekst) || (VERLIESLATEND.test(tekst) && !ZONDER_CONVERSIES.test(tekst));
  if ((ctx.metingRood || ctx.lageRoasGeenBewijs) && opRendement && bevestigdeMatch(BUDGET_WEG, tekst) >= 0) {
    return {
      regel: "budget_weg_op_lage_roas",
      reden: ctx.metingRood
        ? "De meting is rood (A-01): een lage ROAS is hier geen bewijs dat een campagne slecht werkt. Eerst de meting, dan pas budget verschuiven op rendement."
        // Eigenaar, vraag 1 (10 dec 2026): bij een waardemeting die niet groen is (of leads), nooit budget weg op een lage ROAS.
        : "De waardemeting is niet groen (of de waarde is een leadwaarde): een lage ROAS is hier geen bewijs dat een campagne slecht werkt (vraag 1).",
    };
  }
  return null;
}

function vindCampagne(naam: string | null | undefined, tekst: string, campagnes: readonly CampagneStrategie[]): CampagneStrategie | null {
  const n = (naam ?? "").trim().toLowerCase();
  if (n) {
    const exact = campagnes.find((c) => c.naam.toLowerCase() === n);
    if (exact) return exact;
  }
  const t = tekst.toLowerCase();
  const inTekst = campagnes.filter((c) => c.naam.length >= 4 && t.includes(c.naam.toLowerCase())).sort((a, b) => b.naam.length - a.naam.length);
  return inTekst[0] ?? null;
}

/**
 * Keurt één actie. `campagne` is het veld van het model (mag leeg zijn); de campagne wordt anders
 * in de tekst gezocht. Zonder bekende campagne: alleen de accountregels (een doel-ROAS in een
 * account zonder enige doel-ROAS-campagne).
 */
export function keurActie(actie: { handeling: string; campagne?: string | null; impact?: string | null }, ctx: ActiepoortContext): PoortUitkomst {
  // 0. Verboden acties (C10): weg, met de reden; het format zet ze onder "Wat we nu bewust niet doen".
  const verboden = verbodenActie(actie.handeling, { ...ctx, object: actie.campagne, campagneNamen: ctx.campagnes.map((x) => x.naam) });
  if (verboden) return { uitkomst: "weg", regel: verboden.regel, reden: verboden.reden };
  // 0b. Een recente eigen wijziging terugdraaien, tegenspreken of eerst willen evalueren: dat deel wordt een evaluatiepunt
  // met datum. Per deelhandeling (jury 18 december, punt 9): blijft er een ander deel over, dan gaat de actie daarmee door.
  const splitsing = ctx.eigenWijzigingen ? splitsActie(actie, ctx.eigenWijzigingen, ctx.campagnes.map((x) => x.naam)) : null;
  const tegen = splitsing?.tegenspraken ?? [];
  if (tegen.length > 0 && !splitsing?.rest) return { uitkomst: "weg", regel: "draait_recente_wijziging_terug", reden: tegen[0].reden, evaluatie: tegen[0], evaluaties: tegen };
  const gesplitst = tegen.length > 0 && !!splitsing?.rest;
  const object = gesplitst ? splitsing!.campagne : actie.campagne;
  const deelCampagne = gesplitst ? vindCampagne(object, splitsing!.rest!, ctx.campagnes) : null;
  // Het bedrag alleen van de campagne die de rest zelf noemt (review 18 december 2026, punt 1): noemt de tekst een andere
  // campagne dan die van het deel, dan geen bedrag (anders stond het dagbudget van A bij "verhoog het budget van B").
  const restLaag = gesplitst ? splitsing!.rest!.toLowerCase() : "";
  const anderGenoemd = !!deelCampagne && ctx.campagnes.some((x) => x.naam.length >= 4 && x.naam !== deelCampagne.naam
    && restLaag.includes(x.naam.toLowerCase()) && !deelCampagne.naam.toLowerCase().includes(x.naam.toLowerCase()));
  const tekst = gesplitst ? budgetStapConcreet(splitsing!.rest!, anderGenoemd ? null : deelCampagne?.dagbudget) : actie.handeling;
  const metDeel = (u: PoortUitkomst): PoortUitkomst => (gesplitst ? { ...u, handeling: tekst, campagne: object, evaluaties: tegen } : u);
  const c = vindCampagne(object, tekst, ctx.campagnes);
  const actief = ctx.campagnes.filter((x) => x.actief);
  const voorwaarden: string[] = [];
  // Een uitgestelde ingreep (afspraak met de klant) alleen met "zodra": de voorwaarde van de afspraak komt erbij.
  const uitgesteld = afspraakVoor(tekst, object, ctx.afspraken);
  if (uitgesteld?.uitkomst === "zodra") voorwaarden.push(`Pas ${zodraAfspraak(uitgesteld.afspraak)}: ${uitgesteld.reden}`);
  // Samenvoegen met een voorwaarde gaat door, met het risico erbij (R2).
  const samenvoegen = samenvoegActie(tekst) !== null;
  if (samenvoegen) voorwaarden.push("Samenvoegen heeft risico hoog: pas na de meting, de feed en de doelgroepen, niet in een piek, en met de vraag waarom de splitsing er is.");
  // PMax starten bij een rode meting: als aanvulling zodra de meting groen is (C15, P-01).
  if (ctx.metingRood && PMAX.test(tekst) && START.test(tekst) && !MET_VOORWAARDE.test(tekst)) {
    voorwaarden.push("Performance Max pas als aanvulling zodra de meting groen is (P-01): hij optimaliseert op de kolom Conversies.");
  }

  // 1. Een doel dat de campagne (of het account) niet heeft. "Wijzig het doel" (verhoog of verlaag de
  //    doel-CPA/ROAS) kan alleen waar het doel bestaat; "stel een doel in" of "schakel over naar
  //    Doel-..." is een strategiewissel en mag altijd (de foutenlijst mist die juist: #39, #91).
  const wissel = DOEL_INSTELLEN.test(tekst);
  let strategiewissel = false;
  for (const [patroon, eigen, optioneel, label] of [
    [DOEL_ROAS, "doel_roas", "max_conversiewaarde", "doel-ROAS"],
    [DOEL_CPA, "doel_cpa", "max_conversies", "doel-CPA"],
  ] as const) {
    if (!patroon.test(tekst)) continue;
    // Maximaliseren heeft het doel alleen als het is ingesteld: gelezen (doel), er niet (bron "geen": wegstrepen), of
    // onbekend (geen bron, portfolio_onbekend: een voorwaarde). Review pakket 1, punt 6.
    const kan = (x: CampagneStrategie) => x.strategie === eigen || (x.strategie === optioneel && x.doelBron !== "geen");
    if (wissel && !(c && c.strategie === eigen)) {
      strategiewissel = true;
      continue;
    }
    if (c ? !kan(c) : actief.length > 0 && !actief.some(kan)) {
      return metDeel({ uitkomst: "weg", regel: "doel_bestaat_niet", reden: c ? `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]} en heeft geen ${label}.` : `Geen enkele actieve campagne heeft een ${label}.` });
    }
    if (c?.strategie === optioneel && c.doel == null) voorwaarden.push(`Alleen als ${c.naam} een ${label} heeft ingesteld (${STRATEGIE_NL[optioneel]}; het doel staat niet in de data).`);
  }
  if (strategiewissel) {
    voorwaarden.push(`Een nieuwe biedstrategie of een nieuw doel${c ? ` op ${c.naam}` : ""} begint met een leerperiode: beoordeel het effect niet in de eerste weken en wijzig in die tijd niets anders aan de campagne.`);
  }

  // 2. Een CPC-bod bij slim bieden: de strategie bepaalt het bod per veiling.
  if (c && SLIM.has(c.strategie) && CPC_BOD.test(tekst)) {
    return metDeel({ uitkomst: "weg", regel: "cpc_bod_op_slim_bieden", reden: `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]}: een CPC-bod wordt daar niet gebruikt.` });
  }

  // 3. Bodaanpassingen per soort.
  const soorten = aanpassingssoorten(tekst);
  const minHonderd = MIN_HONDERD.test(tekst);
  if (c && soorten.length > 0) {
    for (const soort of soorten) {
      if (c.strategie === "handmatig" || c.strategie === "max_klikken") continue;
      if (c.strategie === "onbekend" || c.strategie === "overig") {
        voorwaarden.push(`De biedstrategie van ${c.naam} is onbekend: kijk eerst of die een ${soort}aanpassing toepast.`);
        continue;
      }
      if (minHonderd) continue;
      const metDoel = c.doel != null && (c.strategie === "max_conversies" || c.strategie === "max_conversiewaarde");
      if (soort === "apparaat" && (c.strategie === "doel_cpa" || c.strategie === "doel_roas" || metDoel)) {
        voorwaarden.push(`${c.naam} biedt op ${STRATEGIE_NL[c.strategie]}: een apparaataanpassing werkt daar als aanpassing van het doel per apparaat, niet als bod.`);
        continue;
      }
      return metDeel({
        uitkomst: "weg",
        regel: "bodaanpassing_smart_bidding",
        reden: `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]}: een ${soort}aanpassing anders dan -100% wordt daar niet toegepast (werkt: ${werkendeAanpassingen(c.strategie, c.doel != null)}).`,
      });
    }
  }
  // "en -30% bij de overige Search-campagnes": de andere campagnes waar dat niets doet, noemen.
  if (soorten.includes("apparaat") && OVERIGE.test(tekst) && !minHonderd) {
    const zonder = actief.filter((x) => x !== c && (((x.strategie === "max_conversies" || x.strategie === "max_conversiewaarde") && x.doel == null) || x.strategie === "doel_vertoningsaandeel"));
    if (zonder.length > 0) voorwaarden.push(`Geldt niet voor ${zonder.map((x) => x.naam).join(", ")}: die bieden op Max. conversies(waarde), waar alleen -100% per apparaat werkt.`);
  }

  // 4. Besparing in een campagne die op budget begrensd is.
  let doel: string | undefined;
  if (c && c.budgetverlies != null && c.budgetverlies >= 0.2 && VERLAGING.test(tekst) && (soorten.length > 0 || /\bbod\w*|bied\w*/i.test(tekst)) && BESPARING.test(`${tekst} ${actie.impact ?? ""}`)) {
    doel = `Herverdeling binnen hetzelfde budget: ${c.naam} verloor ${pct(c.budgetverlies)} van de vertoningen door budget, dus een lager bod bespaart niets; het budget gaat naar andere klikken. Meet het effect op conversies en CPA, niet op kosten.`;
  }

  // 5. Al gewijzigd na de analysemaand: eerst het effect daarvan evalueren, niet opnieuw adviseren.
  const gewijzigd = c ? ctx.gewijzigdNaPeriode?.get(c.naam.toLowerCase()) : undefined;
  if (c && gewijzigd) {
    voorwaarden.unshift(`${c.naam} is na de analysemaand al gewijzigd (${gewijzigd.soorten.slice(0, 3).join(", ")}; laatst op ${gewijzigd.datum}): evalueer eerst het effect van die wijziging en voer deze actie alleen uit als die wijziging het niet oplost.`);
  }

  if (voorwaarden.length > 0 || doel) {
    const regel = doel ? "besparing_bij_budgetgrens" : gewijzigd ? "evalueer_niet_opnieuw_adviseren" : strategiewissel ? "strategiewissel_leerperiode"
      : samenvoegen ? "samenvoegen_met_voorwaarde" : ctx.metingRood && PMAX.test(tekst) && START.test(tekst) && !MET_VOORWAARDE.test(tekst) ? "pmax_na_meting" : "strategie_voorwaarde";
    return metDeel({ uitkomst: "voorwaarde", regel, voorwaarde: voorwaarden.join(" ") || undefined, doel });
  }
  return metDeel({ uitkomst: "door" });
}
