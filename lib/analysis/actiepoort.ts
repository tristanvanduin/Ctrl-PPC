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
// (lib/analysis/stapacties.ts).

import { metValutateken } from "@/lib/format/bedrag";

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
  /** Het doel (CPA in valuta, ROAS als factor); null = onbekend (de sync geeft 0 als hij het niet weet). */
  doel: number | null;
  dagbudget: number | null;
  status: string;
  actief: boolean;
  /** Vertoningen verloren door budget in de focusmaand (fractie), null = onbekend. */
  budgetverlies: number | null;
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

/** Welke bodaanpassingen deze strategie echt toepast, in gewone taal (voor de tabel en de redenen). */
export function werkendeAanpassingen(s: Strategiesoort): string {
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

/**
 * De strategie per campagne uit ads_campaign_metadata, met het budgetverlies van de focusmaand uit
 * ads_campaign_impression_share. Een doel van 0 is "onbekend": de sync schrijft 0 als Google het doel
 * niet in het veld van de strategie teruggeeft (bij alle 23 campagnes van de maandrun).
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
      dagbudget: budget != null && budget > 0 ? budget : null,
      status: String(m.serving_status ?? ""),
      actief: ACTIEF.test(String(m.serving_status ?? "")),
      budgetverlies: verlies.get(naam) ?? null,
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
    return `| ${c.naam} | ${c.type || "?"} | ${STRATEGIE_NL[c.strategie]} | ${doel} | ${budget} | ${verlies} | ${werkendeAanpassingen(c.strategie)} |`;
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

const BOD = /\b(?:bod\w*|bied\w*|bid\w*|aanpassing\w*|adjust\w*)\b|[-+]\s?\d+\s?%/i;
const APPARAAT = /\b(?:mobiel\w*|mobile|desktop|tablet\w*|apparaat\w*|device\w*)\b/i;
const SCHEMA = /\b(?:(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|weekdag|weekend)\w*|\w*(?:avond|ochtend|middag|nacht)\w*|dagdeel\w*|uren|uurschema|advertentieschema|ad schedule)\b|\b\d{1,2}[:.]00\b/i;
const LOCATIE = /\b(?:locatie\w*|regio\w*|staat|staten|stad|steden|postcode\w*|geo\w*)\b/i;
const DOELGROEP = /\b(?:doelgroep\w*|audience\w*|remarketinglijst\w*|klantenlijst\w*)\b/i;
const MIN_HONDERD = /-\s?100\s?%|\buitsluit\w*|\bsluit\b[^.]*\buit\b|\bexclu\w*/i;
const DOEL_ROAS = /\b(?:t-?roas|doel-?roas|target[- ]roas|roas-?doel)\b/i;
const DOEL_CPA = /\b(?:t-?cpa|doel-?cpa|target[- ]cpa|cpa-?doel)\b/i;
const CPC_BOD = /\b(?:max(?:imale|imum)?\.?\s*cpc|cpc-?bod\w*|zoekwoordbod\w*|handmatig\w* bod\w*|bod per zoekwoord)\b/i;
const VERLAGING = /\b(?:verlaag\w*|verminder\w*|negatie\w*|omlaag)\b|-\s?\d+\s?%/i;
const BESPARING = /\bbespa\w*|\breductie\b|\bminder (?:spend|kosten|uitgaven)\b/i;
const OVERIGE = /\b(?:overige|alle|andere)\s+(?:search-?\s*)?campagnes\b/i;

/** De soorten bodaanpassing in een actie (leeg: geen bodaanpassing). */
export function aanpassingssoorten(tekst: string): Aanpassingssoort[] {
  if (!BOD.test(tekst)) return [];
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
}

export interface ActiepoortContext {
  campagnes: readonly CampagneStrategie[];
  /**
   * Campagnes die NA de analysemaand al gewijzigd zijn (naam in kleine letters -> laatste datum),
   * uit ads_change_history. Een actie op zo'n campagne wordt "evalueer eerst": de maandrun van
   * 8 december adviseerde wat de klant op 1 december zelf al had gedaan.
   */
  gewijzigdNaPeriode?: ReadonlyMap<string, string>;
}

/** De campagnes met een wijziging na de analysemaand, als kaart naam (klein) -> laatste datum. */
export function gewijzigdNaPeriode(rijen: readonly Record<string, unknown>[], periodEnd: string): Map<string, string> {
  const eind = periodEnd.slice(0, 10);
  const uit = new Map<string, string>();
  for (const r of rijen) {
    const dag = String(r.change_datetime ?? "").slice(0, 10);
    const naam = String(r.campaign_name ?? "").trim().toLowerCase();
    if (!naam || !dag || dag <= eind) continue;
    if (!uit.has(naam) || dag > (uit.get(naam) ?? "")) uit.set(naam, dag);
  }
  return uit;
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
  const tekst = actie.handeling;
  const c = vindCampagne(actie.campagne, tekst, ctx.campagnes);
  const actief = ctx.campagnes.filter((x) => x.actief);
  const voorwaarden: string[] = [];

  // 1. Een doel dat de campagne (of het account) niet heeft.
  if (DOEL_ROAS.test(tekst)) {
    const kan = (x: CampagneStrategie) => x.strategie === "doel_roas" || x.strategie === "max_conversiewaarde";
    if (c ? !kan(c) : actief.length > 0 && !actief.some(kan)) {
      return { uitkomst: "weg", regel: "doel_bestaat_niet", reden: c ? `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]} en heeft geen doel-ROAS.` : "Geen enkele actieve campagne heeft een doel-ROAS." };
    }
    if (c?.strategie === "max_conversiewaarde") voorwaarden.push(`Alleen als ${c.naam} een doel-ROAS heeft ingesteld (Max. conversiewaarde; het doel staat niet in de data).`);
  }
  if (DOEL_CPA.test(tekst)) {
    const kan = (x: CampagneStrategie) => x.strategie === "doel_cpa" || x.strategie === "max_conversies";
    if (c ? !kan(c) : actief.length > 0 && !actief.some(kan)) {
      return { uitkomst: "weg", regel: "doel_bestaat_niet", reden: c ? `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]} en heeft geen doel-CPA.` : "Geen enkele actieve campagne heeft een doel-CPA." };
    }
    if (c?.strategie === "max_conversies") voorwaarden.push(`Alleen als ${c.naam} een doel-CPA heeft ingesteld (Max. conversies; het doel staat niet in de data).`);
  }

  // 2. Een CPC-bod bij slim bieden: de strategie bepaalt het bod per veiling.
  if (c && SLIM.has(c.strategie) && CPC_BOD.test(tekst)) {
    return { uitkomst: "weg", regel: "cpc_bod_op_slim_bieden", reden: `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]}: een CPC-bod wordt daar niet gebruikt.` };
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
      if (soort === "apparaat" && (c.strategie === "doel_cpa" || c.strategie === "doel_roas")) {
        voorwaarden.push(`${c.naam} biedt op ${STRATEGIE_NL[c.strategie]}: een apparaataanpassing werkt daar als aanpassing van het doel per apparaat, niet als bod.`);
        continue;
      }
      return {
        uitkomst: "weg",
        regel: "bodaanpassing_smart_bidding",
        reden: `${c.naam} biedt op ${STRATEGIE_NL[c.strategie]}: een ${soort}aanpassing anders dan -100% wordt daar niet toegepast (werkt: ${werkendeAanpassingen(c.strategie)}).`,
      };
    }
  }
  // "en -30% bij de overige Search-campagnes": de andere campagnes waar dat niets doet, noemen.
  if (soorten.includes("apparaat") && OVERIGE.test(tekst) && !minHonderd) {
    const zonder = actief.filter((x) => x !== c && (x.strategie === "max_conversies" || x.strategie === "max_conversiewaarde" || x.strategie === "doel_vertoningsaandeel"));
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
    voorwaarden.unshift(`${c.naam} is op ${gewijzigd} al gewijzigd, na de analysemaand: evalueer eerst het effect van die wijziging en voer deze actie alleen uit als die wijziging het niet oplost.`);
  }

  if (voorwaarden.length > 0 || doel) {
    return { uitkomst: "voorwaarde", regel: doel ? "besparing_bij_budgetgrens" : gewijzigd ? "evalueer_niet_opnieuw_adviseren" : "strategie_voorwaarde", voorwaarde: voorwaarden.join(" ") || undefined, doel };
  }
  return { uitkomst: "door" };
}
