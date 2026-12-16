// De ACTIEPOORT TEGEN RECENTE EIGEN WIJZIGINGEN (jury maandrun 12 december 2026, fatale fout a en verbeterpunt 1;
// besluit eigenaar 13 december 2026, punt d).
//
// Actie 4 van de run zei "Verwijder de negatieve zoekwoorden 'sectional' en 'sectionals' ... om blokkade van exacte
// zoekwoorden op te heffen", op "Nu". De wijzigingsgeschiedenis zei, op 1 december (na de focusmaand november):
//   07:40 nieuwe campagne "... [Sectional Exact Match] Dec 2026";
//   07:56 het budget van de oude campagne van 425 naar 65;
//   07:59 de PHRASE-uitsluitingen 'sectional' en 'sectionals' op de oude campagne.
// Dat is ROUTERING naar de nieuwe campagne, geen blokkade, en in november bestonden die uitsluitingen nog niet: de
// bewering "ondervond in november hinder" rustte op een stand van ná de focusmaand.
//
// De regels (zuiver, zonder IO):
//   - eigenWijzigingen: de wijzigingen van de klant of het bureau (geen Auto-Apply: de aanroeper filtert die eruit) van
//     na de focusmaand of van de laatste RECENT_DAGEN dagen, per dag, campagne en soort, met de termen of bedragen.
//   - routering: een uitsluiting die op dezelfde dag is aangemaakt als een nieuwe campagne waarvan de naam de term draagt.
//   - tegenspraak: een actie die zo'n wijziging terugdraait of tegenspreekt (uitsluiting weg tegen een nieuwe uitsluiting,
//     budget omhoog tegen een verlaging, weer aanzetten tegen een pauze, en omgekeerd). Zo'n actie wordt een
//     EVALUATIEPUNT met datum ("evalueer de wijziging van <datum> op <datum + 14>"), geen actie.
//   - negatievenNaFocus: de uitsluitingen die pas na de focusmaand bestonden; de conflictdetector mag ze niet als
//     oorzaak van iets in de focusmaand lezen.
//
// Getest in lib/analysis/maand-v3/__recente_wijzigingen_test.ts.

import { addDays } from "@/lib/reporting-date";

type Rij = Record<string, unknown>;

/** Hoe ver terug een eigen wijziging "recent" is, en na hoeveel dagen hij te evalueren is. Herkomst: de 14 dagen van de kansenlaag (kansen.ts) en van "twee weken niets anders wijzigen". */
export const RECENT_DAGEN = 14;

export type WijzigingSoort = "uitsluiting_toegevoegd" | "uitsluiting_verwijderd" | "budget_omhoog" | "budget_omlaag" | "gepauzeerd" | "geactiveerd" | "nieuwe_campagne";

export interface EigenWijziging {
  datum: string;
  campagne: string;
  soort: WijzigingSoort;
  /** De zoekwoorden van een uitsluiting (klein), anders leeg. */
  termen: string[];
  /** Budget: van en naar (in de valuta van het account); anders null. */
  van: number | null;
  naar: number | null;
  /** Een uitsluiting die het verkeer naar een nieuwe campagne van dezelfde dag stuurt: de naam van die campagne. */
  routering: string | null;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const micros = (v: unknown): number | null => {
  const m = s(v).match(/"amountMicros"\s*:\s*"?(\d+)/);
  return m ? Number(m[1]) / 1_000_000 : null;
};
const zoekwoord = (v: unknown): { tekst: string; negatief: boolean } | null => {
  const t = s(v);
  const m = t.match(/"keyword"\s*:\s*\{[^}]*"text"\s*:\s*"([^"]+)"/);
  if (!m) return null;
  return { tekst: m[1].toLowerCase(), negatief: /"negative"\s*:\s*true/.test(t) };
};
const status = (v: unknown): string | null => s(v).match(/"status"\s*:\s*"([A-Z]+)"/)?.[1] ?? null;

/**
 * De eigen wijzigingen van na `focusEind` of van de laatste RECENT_DAGEN dagen tot `vandaag`, samengevoegd per dag,
 * campagne en soort. `rijen`: ads_change_history ZONDER Auto-Apply (dat is geen eigen keuze).
 */
export function eigenWijzigingen(rijen: readonly Rij[], opts: { focusEind: string; vandaag: string }): EigenWijziging[] {
  const vanaf = [opts.focusEind, addDays(opts.vandaag, -RECENT_DAGEN)].sort()[0];
  const per = new Map<string, EigenWijziging>();
  const zet = (datum: string, campagne: string, soort: WijzigingSoort, extra: Partial<EigenWijziging> = {}) => {
    const k = `${datum}|${campagne.toLowerCase()}|${soort}`;
    const w = per.get(k) ?? { datum, campagne, soort, termen: [], van: null, naar: null, routering: null };
    for (const t of extra.termen ?? []) if (!w.termen.includes(t)) w.termen.push(t);
    if (extra.van !== undefined && w.van === null) w.van = extra.van;
    if (extra.naar !== undefined) w.naar = extra.naar;
    per.set(k, w);
  };
  for (const r of rijen) {
    const datum = s(r.change_datetime).slice(0, 10);
    const campagne = s(r.campaign_name).trim();
    if (!datum || !campagne || datum <= vanaf) continue;
    const resource = s(r.resource_type).toUpperCase();
    const soort = s(r.change_type).toUpperCase();
    if (resource === "CAMPAIGN_CRITERION" || resource === "AD_GROUP_CRITERION") {
      if (soort === "CREATE") { const k = zoekwoord(r.new_value); if (k?.negatief) zet(datum, campagne, "uitsluiting_toegevoegd", { termen: [k.tekst] }); }
      if (soort === "REMOVE") { const k = zoekwoord(r.old_value); if (k?.negatief) zet(datum, campagne, "uitsluiting_verwijderd", { termen: [k.tekst] }); }
      continue;
    }
    if (resource === "CAMPAIGN_BUDGET" && soort === "UPDATE") {
      const van = micros(r.old_value), naar = micros(r.new_value);
      if (naar !== null && (van === null || naar !== van)) zet(datum, campagne, van !== null && naar > van ? "budget_omhoog" : "budget_omlaag", { van, naar });
      continue;
    }
    if ((resource === "CAMPAIGN" || resource === "CAMPAIGN_BUDGET") && soort === "CREATE") { zet(datum, campagne, "nieuwe_campagne"); continue; }
    if (resource === "CAMPAIGN" && soort === "UPDATE") {
      const st = status(r.new_value);
      if (st === "PAUSED") zet(datum, campagne, "gepauzeerd");
      if (st === "ENABLED") zet(datum, campagne, "geactiveerd");
    }
  }
  const lijst = [...per.values()].sort((a, b) => a.datum.localeCompare(b.datum) || a.campagne.localeCompare(b.campagne));
  // Routering: een nieuwe uitsluiting op dezelfde dag als een nieuwe campagne die de term in haar naam draagt.
  for (const w of lijst) {
    if (w.soort !== "uitsluiting_toegevoegd") continue;
    const nieuw = lijst.find((x) => x.soort === "nieuwe_campagne" && x.datum === w.datum && x.campagne !== w.campagne
      && w.termen.some((t) => draagtTerm(x.campagne, t)));
    if (nieuw) w.routering = nieuw.campagne;
  }
  return lijst;
}

/** Draagt een campagnenaam de term (ook in enkelvoud: "sectionals" in "Sectional Exact Match")? */
export function draagtTerm(naam: string, term: string): boolean {
  const n = naam.toLowerCase();
  const t = term.toLowerCase().trim();
  if (t.length < 3) return false;
  const stam = t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t;
  return n.includes(t) || n.includes(stam);
}

/** De uitsluitingen (campagne|term, klein) die pas na de focusmaand zijn aangemaakt. */
export function negatievenNaFocus(wijzigingen: readonly EigenWijziging[], focusEind: string): Set<string> {
  return new Set(wijzigingen.filter((w) => w.soort === "uitsluiting_toegevoegd" && w.datum > focusEind)
    .flatMap((w) => w.termen.map((t) => `${w.campagne.toLowerCase()}|${t}`)));
}

const UITSLUITING = /\b(?:uitsluit\w*|negatie\w*|negative\w*|negatieve\s+zoekwoord\w*)\b/i;
const WEGHALEN = /\b(?:verwijder\w*|schrap\w*|remove\w*|ophef\w*|opheffen|hef\w*\s+op)\b|\bhaal\s+(?:\w+\s+){0,6}weg\b/i;
const TOEVOEGEN = /\b(?:voeg\w*|toevoeg\w*|sluit\w*|add\w*)\b/i;
const BUDGET = /budget/i;
const OMHOOG = /\b(?:verhoog\w*|verruim\w*|meer|omhoog|opschal\w*|schaal\s+op|vergroot\w*)\b|\+\s?\d+\s?%/i;
const OMLAAG = /\b(?:verlaag\w*|verminder\w*|minder|omlaag|afschal\w*|schaal\s+af|beperk\w*)\b|-\s?\d+\s?%/i;
const AAN = /\b(?:activeer\w*|hervat\w*|heractiveer\w*|zet\s+(?:\w+\s+){0,4}(?:weer\s+)?aan|weer\s+aan)\b/i;
const PAUZE = /\b(?:pauzeer\w*|zet\s+(?:\w+\s+){0,4}uit|stop\w*)\b/i;

export interface Tegenspraak {
  wijziging: EigenWijziging;
  /** Waarom de actie die wijziging terugdraait of tegenspreekt. */
  reden: string;
  /** "Evalueer de wijziging van <datum> (...) op <datum + 14>". */
  evaluatie: string;
  /** De datum van de evaluatie (datum + RECENT_DAGEN). */
  evaluatieOp: string;
}

/** De wijziging in gewone taal ("uitsluitingen 'sectional', 'sectionals' toegevoegd (routering naar ...)"). */
export function wijzigingTekst(w: EigenWijziging): string {
  const termen = w.termen.map((t) => `'${t}'`).join(", ");
  switch (w.soort) {
    case "uitsluiting_toegevoegd": return `uitsluiting${w.termen.length === 1 ? "" : "en"} ${termen} toegevoegd${w.routering ? ` (routering naar de nieuwe campagne "${w.routering}" van dezelfde dag)` : ""}`;
    case "uitsluiting_verwijderd": return `uitsluiting${w.termen.length === 1 ? "" : "en"} ${termen} verwijderd`;
    case "budget_omhoog": case "budget_omlaag": return `budget ${w.van !== null ? `van ${w.van} ` : ""}naar ${w.naar ?? "?"}`;
    case "gepauzeerd": return "gepauzeerd";
    case "geactiveerd": return "aangezet";
    case "nieuwe_campagne": return "nieuw aangemaakt";
  }
}

/**
 * Draait de actie een eigen wijziging van na de focusmaand of van de laatste RECENT_DAGEN dagen terug, of spreekt ze
 * die tegen? Alleen op dezelfde campagne (het veld van het model, of de naam in de tekst). Null: geen tegenspraak.
 */
export function tegenspraakMetWijziging(actie: { handeling: string; campagne?: string | null }, wijzigingen: readonly EigenWijziging[]): Tegenspraak | null {
  const tekst = actie.handeling;
  const t = tekst.toLowerCase();
  const opCampagne = wijzigingen.filter((w) => (actie.campagne && w.campagne.toLowerCase() === actie.campagne.trim().toLowerCase()) || (w.campagne.length >= 4 && t.includes(w.campagne.toLowerCase())));
  if (opCampagne.length === 0) return null;
  const zoek = (soort: WijzigingSoort, opTerm: boolean) => {
    const kandidaten = opCampagne.filter((w) => w.soort === soort);
    const metTerm = opTerm ? kandidaten.filter((w) => w.termen.some((x) => t.includes(x))) : [];
    return (metTerm.length > 0 ? metTerm : kandidaten).sort((a, b) => b.datum.localeCompare(a.datum))[0] ?? null;
  };
  let w: EigenWijziging | null = null;
  let waarom = "";
  if (UITSLUITING.test(tekst) && WEGHALEN.test(tekst)) {
    w = zoek("uitsluiting_toegevoegd", true);
    waarom = "de actie haalt uitsluitingen weg die net zijn toegevoegd";
  } else if (UITSLUITING.test(tekst) && TOEVOEGEN.test(tekst)) {
    w = opCampagne.filter((x) => x.soort === "uitsluiting_verwijderd" && x.termen.some((y) => t.includes(y))).sort((a, b) => b.datum.localeCompare(a.datum))[0] ?? null;
    waarom = "de actie zet uitsluitingen terug die net zijn verwijderd";
  } else if (BUDGET.test(tekst) && OMHOOG.test(tekst)) {
    w = zoek("budget_omlaag", false);
    waarom = "de actie verhoogt een budget dat net is verlaagd";
  } else if (BUDGET.test(tekst) && OMLAAG.test(tekst)) {
    w = zoek("budget_omhoog", false);
    waarom = "de actie verlaagt een budget dat net is verhoogd";
  } else if (AAN.test(tekst)) {
    w = zoek("gepauzeerd", false);
    waarom = "de actie zet aan wat net is gepauzeerd";
  } else if (PAUZE.test(tekst)) {
    w = zoek("geactiveerd", false) ?? zoek("nieuwe_campagne", false);
    waarom = "de actie pauzeert wat net is aangezet of gebouwd";
  }
  if (!w) return null;
  const evaluatieOp = addDays(w.datum, RECENT_DAGEN);
  return {
    wijziging: w,
    reden: `${w.campagne} is op ${w.datum} zelf gewijzigd (${wijzigingTekst(w)}); ${waarom}. Eerst evalueren, niet terugdraaien.`,
    evaluatie: `Evalueer de wijziging van ${w.datum} aan ${w.campagne} (${wijzigingTekst(w)}) op ${evaluatieOp}`,
    evaluatieOp,
  };
}
