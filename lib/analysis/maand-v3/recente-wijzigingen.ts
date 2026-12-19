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
//
// Jury maandrun 18 december 2026, verbeterpunt 9:
//   - splitsActie: een actie in deelhandelingen (op ";" en op " en " vóór een werkwoord), en de richting van het werkwoord
//     geldt alleen voor de campagne direct erna. "Evalueer de verlaging op A en verhoog het budget van B" las als "het budget
//     van A terug omhoog", en de hele actie (de schaalstap op B) verdween. Nu: een evaluatiepunt voor A, de handeling op B
//     blijft.
//   - doel_omhoog/doel_omlaag: een Doel-ROAS of Doel-CPA die zelf is gewijzigd ("Doel-ROAS van 8 naar 6"); "verhoog de
//     tROAS" spreekt dan een verlaging van het doel tegen. Een budgetactie is nooit een doelactie (les van 18 december).
//   - evaluatiepuntOpDatum: een evaluatiedatum vóór de rapportdatum wordt meteen geëvalueerd met de dagcijfers van de
//     campagne (de 14 dagen ervoor tegen de dagen erna), niet als "evalueer op <datum in het verleden>".
//
// Review 18 december 2026 (punten 1, 4, 5 en 6), elk met zijn tegenvoorbeeld in __wijzigingen_1218_test.ts:
//   - de namen zijn ALLE campagnes van het account, niet alleen de gewijzigde: "verhoog het budget van B" slaat op B, ook als
//     B zelf geen wijziging heeft (anders kreeg het deel de campagne en het dagbudget van A);
//   - een deel zonder eigen naam slaat op de campagne van het deel ervoor ("Monitor de ROAS van P en verhoog het doel");
//   - een evaluatiewerkwoord maakt een deel alleen een evaluatiepunt als het de wijziging zelf noemt (budget, doel, pauze,
//     uitsluiting, de datum, "het effect van"); "Controleer de conversiemeting van A" blijft een handeling;
//   - staat er na het werkwoord geen naam, dan telt de eerste naam in het deel ("Voor A: verlaag het budget").
//
// Getest in lib/analysis/maand-v3/__recente_wijzigingen_test.ts en __wijzigingen_1218_test.ts.

import { addDays } from "@/lib/reporting-date";
import { formatBedrag } from "@/lib/format/bedrag";

type Rij = Record<string, unknown>;

/** Hoe ver terug een eigen wijziging "recent" is, en na hoeveel dagen hij te evalueren is. Herkomst: de 14 dagen van de kansenlaag (kansen.ts) en van "twee weken niets anders wijzigen". */
export const RECENT_DAGEN = 14;

export type WijzigingSoort = "uitsluiting_toegevoegd" | "uitsluiting_verwijderd" | "budget_omhoog" | "budget_omlaag" | "doel_omhoog" | "doel_omlaag" | "gepauzeerd" | "geactiveerd" | "nieuwe_campagne";

export interface EigenWijziging {
  datum: string;
  campagne: string;
  soort: WijzigingSoort;
  /** De zoekwoorden van een uitsluiting (klein), anders leeg. */
  termen: string[];
  /** Budget of doel: van en naar (bedrag in de valuta van het account, of een ROAS als verhouding); anders null. */
  van: number | null;
  naar: number | null;
  /** Bij doel_omhoog/doel_omlaag: welk doel (een ROAS als verhouding, een CPA als bedrag). */
  doel?: "roas" | "cpa";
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
/** Het doel in een campagne-object uit de geschiedenis: een ROAS (targetRoas) of een CPA (targetCpaMicros), of null. */
function doelIn(v: unknown): { doel: "roas" | "cpa"; waarde: number } | null {
  const t = s(v);
  const roas = t.match(/"targetRoas"\s*:\s*"?([\d.]+)/);
  if (roas) return { doel: "roas", waarde: Number(roas[1]) };
  const cpa = t.match(/"targetCpaMicros"\s*:\s*"?(\d+)/);
  if (cpa) return { doel: "cpa", waarde: Number(cpa[1]) / 1_000_000 };
  return null;
}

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
      // Een gewijzigd doel binnen dezelfde soort doel (ROAS naar ROAS, CPA naar CPA): omhoog of omlaag met van en naar.
      const [oud, nieuw] = [doelIn(r.old_value), doelIn(r.new_value)];
      if (oud && nieuw && oud.doel === nieuw.doel && Number.isFinite(oud.waarde) && Number.isFinite(nieuw.waarde) && oud.waarde !== nieuw.waarde) {
        const k = `${datum}|${campagne.toLowerCase()}|${nieuw.waarde > oud.waarde ? "doel_omhoog" : "doel_omlaag"}`;
        zet(datum, campagne, nieuw.waarde > oud.waarde ? "doel_omhoog" : "doel_omlaag", { van: oud.waarde, naar: nieuw.waarde });
        const w = per.get(k);
        if (w) w.doel = nieuw.doel;
      }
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
const OMHOOG = /\b(?:verhoog\w*|verhogen|verruim\w*|meer|omhoog|opschal\w*|schaal\s+op|vergroot\w*)\b|\+\s?\d+\s?%/i;
const OMLAAG = /\b(?:verlaag\w*|verlagen|verminder\w*|minder|omlaag|afschal\w*|schaal\s+af|beperk\w*)\b|-\s?\d+\s?%/i;
const AAN = /\b(?:activeer\w*|hervat\w*|heractiveer\w*|zet\s+(?:\w+\s+){0,4}(?:weer\s+)?aan|weer\s+aan)\b/i;
const PAUZE = /\b(?:pauzeer\w*|zet\s+(?:\w+\s+){0,4}uit|stop\w*)\b/i;
/** Een doel (Doel-ROAS, tROAS, Doel-CPA, tCPA): alleen in een deel ZONDER het woord budget (les van 18 december). */
const DOEL = /\b(?:doel[- ]?(?:roas|cpa)|t-?roas|t-?cpa|target[- ](?:roas|cpa)|(?:roas|cpa)[- ]?doel\w*|doelstelling\w*)/i;
const EVALUEER = /^\s*(?:evalueer|evalueren|beoordeel|monitor|controleer|meet|bekijk|volg)\b/i;
/**
 * Noemt een evaluatiedeel de wijziging zelf? Alleen dan is het een evaluatiepunt van die wijziging (review 18 december 2026,
 * punt 5): "Controleer de conversiemeting van A" of "Bekijk de zoektermen van A" is een eigen stap, geen evaluatie van de
 * budgetverlaging van A, en blijft in de handeling.
 */
const NOEMT_WIJZIGING = /\b(?:\w*budget\w*|doel(?!groep)\w*|t-?roas|t-?cpa|target[- ]?(?:roas|cpa)|biedstrategie\w*|pauze\w*|gepauzeerd|pauzer\w*|aangezet|heractiv\w*|uitsluit\w*|negatie\w*|negative\w*|wijziging\w*|aanpassing\w*|verhoging\w*|verlaging\w*|effect\s+van)\b/i;
const MAAND_NL = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
function noemtWijziging(deel: string, w: EigenWijziging): boolean {
  if (NOEMT_WIJZIGING.test(deel)) return true;
  const dag = `${Number(w.datum.slice(8, 10))} ${MAAND_NL[Number(w.datum.slice(5, 7)) - 1]}`;
  return deel.includes(w.datum) || deel.toLowerCase().includes(dag);
}
const getal = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");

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
    case "doel_omhoog": case "doel_omlaag": return `Doel-${w.doel === "cpa" ? "CPA" : "ROAS"} ${w.van !== null ? `van ${getal(w.van)} ` : ""}naar ${w.naar !== null ? getal(w.naar) : "?"}`;
    case "gepauzeerd": return "gepauzeerd";
    case "geactiveerd": return "aangezet";
    case "nieuwe_campagne": return "nieuw aangemaakt";
  }
}

/** Een werkwoord van een handeling: waar een nieuwe deelhandeling na " en " begint. */
const WERKWOORD = /^(?:verhoog|verlaag|verruim|vergroot|verminder|beperk|zet|pauzeer|stop|activeer|hervat|heractiveer|verwijder|schrap|voeg|sluit|evalueer|beoordeel|controleer|monitor|meet|bekijk|volg|schaal|verschuif|verplaats|houd|laat|test|bouw|start|maak|wijzig|pas|herstel|draai|splits|bundel|stem|dam|breid|richt|voer|zorg|leg|geef|plaats|verbeter|optimaliseer|update|vervang|herschrijf|scheid|koppel|vraag|check|onderzoek|analyseer|dien|upload|importeer|corrigeer)\w*\b/i;

export interface Deelhandeling {
  tekst: string;
  /** De campagne waarop het werkwoord slaat: de eerste genoemde na het werkwoord, anders die van de actie (zie splitsActie). */
  campagne: string | null;
  /** Een evaluatie ("Evalueer het effect van ..."), geen ingreep. */
  evaluatie: boolean;
  tegenspraak: Tegenspraak | null;
}

export interface Splitsing {
  delen: Deelhandeling[];
  /** De evaluatiepunten: elk deel dat een recente eigen wijziging terugdraait, tegenspreekt of eerst wil evalueren. */
  tegenspraken: Tegenspraak[];
  /** De deelhandelingen zonder tegenspraak, weer samen (met een hoofdletter); null als er niets overblijft. */
  rest: string | null;
  /** De campagne van de rest, als die precies één campagne noemt (of de actie er één had); anders null. */
  campagne: string | null;
}

/** De deelhandelingen van een actie: op ";" en op " en " (of ", en ") als daarna een werkwoord komt. */
export function deelTeksten(tekst: string): string[] {
  const uit: string[] = [];
  for (const stuk of tekst.split(/\s*;\s*/)) {
    let rest = stuk;
    const re = /,?\s+en\s+/gi;
    let begin = 0;
    for (const m of stuk.matchAll(re)) {
      const na = stuk.slice((m.index ?? 0) + m[0].length);
      if (!WERKWOORD.test(na)) continue;
      uit.push(stuk.slice(begin, m.index));
      begin = (m.index ?? 0) + m[0].length;
    }
    rest = stuk.slice(begin);
    uit.push(rest);
  }
  return uit.map((t) => t.trim().replace(/[.\s]+$/, "")).filter(Boolean);
}

/** De posities van de namen in een deel, met de langste naam bij gelijke positie. Een naam binnen een woord telt niet. */
function eersteNaam(deel: string, namen: readonly string[], vanaf: number): string | null {
  const t = deel.toLowerCase();
  let beste: { naam: string; pos: number } | null = null;
  for (const n of namen) {
    if (n.length < 4) continue;
    const z = n.toLowerCase();
    let i = t.indexOf(z, vanaf);
    while (i >= 0 && (/[\p{L}\p{N}]/u.test(t[i - 1] ?? " ") || /[\p{L}\p{N}]/u.test(t[i + z.length] ?? " "))) i = t.indexOf(z, i + 1);
    if (i >= 0 && (!beste || i < beste.pos || (i === beste.pos && n.length > beste.naam.length))) beste = { naam: n, pos: i };
  }
  return beste?.naam ?? null;
}

/**
 * De eerste genoemde campagne NA het eerste werkwoord van een deel; staat er na het werkwoord geen, dan de eerste in het
 * deel ("Voor A: verlaag het budget met 20%", review 18 december 2026, punt 6). Zonder werkwoord: de eerste in het deel.
 */
function campagneNaWerkwoord(deel: string, namen: readonly string[]): string | null {
  const ww = /\b(?:verhoog|verlaag|verruim|vergroot|verminder|beperk|zet|pauzeer|stop|activeer|hervat|heractiveer|verwijder|schrap|voeg|sluit|evalueer|beoordeel|controleer|monitor|schaal|verschuif|verplaats|wijzig|pas|herstel|draai)\w*/i.exec(deel);
  return (ww ? eersteNaam(deel, namen, ww.index) : null) ?? eersteNaam(deel, namen, 0);
}

function tegenspraakIn(deel: string, onderwerp: Onderwerp | null, campagne: string, wijzigingen: readonly EigenWijziging[]): { w: EigenWijziging; waarom: string } | null {
  const t = deel.toLowerCase();
  const opCampagne = wijzigingen.filter((w) => w.campagne.toLowerCase() === campagne.trim().toLowerCase());
  if (opCampagne.length === 0) return null;
  const zoek = (soort: WijzigingSoort, opTerm: boolean) => {
    const kandidaten = opCampagne.filter((w) => w.soort === soort);
    const metTerm = opTerm ? kandidaten.filter((w) => w.termen.some((x) => t.includes(x))) : [];
    return (metTerm.length > 0 ? metTerm : kandidaten).sort((a, b) => b.datum.localeCompare(a.datum))[0] ?? null;
  };
  const metWaarom = (w: EigenWijziging | null, waarom: string) => (w ? { w, waarom } : null);
  if (onderwerp === "uitsluiting" && WEGHALEN.test(deel)) return metWaarom(zoek("uitsluiting_toegevoegd", true), "de actie haalt uitsluitingen weg die net zijn toegevoegd");
  if (onderwerp === "uitsluiting" && TOEVOEGEN.test(deel)) {
    return metWaarom(opCampagne.filter((x) => x.soort === "uitsluiting_verwijderd" && x.termen.some((y) => t.includes(y))).sort((a, b) => b.datum.localeCompare(a.datum))[0] ?? null, "de actie zet uitsluitingen terug die net zijn verwijderd");
  }
  if (onderwerp === "budget" && OMHOOG.test(deel)) return metWaarom(zoek("budget_omlaag", false), "de actie verhoogt een budget dat net is verlaagd");
  if (onderwerp === "budget" && OMLAAG.test(deel)) return metWaarom(zoek("budget_omhoog", false), "de actie verlaagt een budget dat net is verhoogd");
  if (onderwerp === "doel" && OMHOOG.test(deel)) return metWaarom(zoek("doel_omlaag", false), "de actie verhoogt een doel dat net is verlaagd");
  if (onderwerp === "doel" && OMLAAG.test(deel)) return metWaarom(zoek("doel_omhoog", false), "de actie verlaagt een doel dat net is verhoogd");
  if (AAN.test(deel)) return metWaarom(zoek("gepauzeerd", false), "de actie zet aan wat net is gepauzeerd");
  if (PAUZE.test(deel)) return metWaarom(zoek("geactiveerd", false) ?? zoek("nieuwe_campagne", false), "de actie pauzeert wat net is aangezet of gebouwd");
  return null;
}

type Onderwerp = "uitsluiting" | "budget" | "doel";
/** Waar een deel over gaat. Budget gaat voor doel: een deel met het woord budget is nooit een doelactie. */
function onderwerpVan(deel: string): Onderwerp | null {
  if (UITSLUITING.test(deel)) return "uitsluiting";
  if (BUDGET.test(deel)) return "budget";
  if (DOEL.test(deel)) return "doel";
  return null;
}

function maakTegenspraak(w: EigenWijziging, waarom: string): Tegenspraak {
  const evaluatieOp = addDays(w.datum, RECENT_DAGEN);
  return {
    wijziging: w,
    reden: `${w.campagne} is op ${w.datum} zelf gewijzigd (${wijzigingTekst(w)}); ${waarom}. Eerst evalueren, niet terugdraaien.`,
    evaluatie: `Evalueer de wijziging van ${w.datum} aan ${w.campagne} (${wijzigingTekst(w)}) op ${evaluatieOp}`,
    evaluatieOp,
  };
}

/**
 * Een actie in deelhandelingen tegen de recente eigen wijzigingen (jury maandrun 18 december 2026, verbeterpunt 9). Per deel:
 * de campagne is de eerste genoemde na het werkwoord (anders de eerste in het deel); noemt het deel er geen, dan die van het
 * deel ervoor, en voor het eerste deel die van de actie, tenzij een ander deel die campagne noemt. Een deel dat een wijziging
 * terugdraait of tegenspreekt, of een evaluatie is die de wijziging zelf noemt, wordt een evaluatiepunt; de rest blijft de
 * handeling. `campagneNamen`: alle campagnes van het account (zonder: alleen de gewijzigde). Zuiver.
 */
export function splitsActie(actie: { handeling: string; campagne?: string | null }, wijzigingen: readonly EigenWijziging[], campagneNamen: readonly string[] = []): Splitsing {
  // Alle campagnenamen van het account, niet alleen de gewijzigde (review 18 december 2026, punt 1): "verhoog het budget van
  // B" slaat op B, ook als B zelf geen recente wijziging heeft.
  const namen = [...new Set([...wijzigingen.map((w) => w.campagne), ...campagneNamen])];
  const eigen = actie.campagne?.trim() || null;
  const teksten = deelTeksten(actie.handeling);
  const genoemd = teksten.map((d) => campagneNaWerkwoord(d, eigen ? [...namen, eigen] : namen));
  let vorigOnderwerp: Onderwerp | null = null;
  let vorigeCampagne: string | null = null;
  const delen: Deelhandeling[] = teksten.map((tekst, i) => {
    const onderwerp = onderwerpVan(tekst) ?? vorigOnderwerp;
    vorigOnderwerp = onderwerp;
    // Zonder eigen naam slaat een deel op de campagne van het deel ervoor (de weglating: "Monitor de ROAS van P en verhoog het
    // doel", review 18 december 2026, punt 4). Het eerste deel zonder naam slaat op de campagne van de actie, behalve als een
    // ander deel die campagne zelf noemt.
    const andereNoemtEigen = !!eigen && genoemd.some((g, j) => j !== i && !!g && g.toLowerCase() === eigen.toLowerCase());
    const campagne = genoemd[i] ?? (i > 0 && vorigeCampagne ? vorigeCampagne : andereNoemtEigen ? null : eigen);
    vorigeCampagne = campagne;
    // Alleen in een actie met meer delen, en alleen als het deel de wijziging zelf noemt: "Evalueer de budgetverlaging van
    // A" naast een ander deel wordt een evaluatiepunt; "Controleer de conversiemeting van A" blijft een handeling.
    const opCampagne = campagne ? wijzigingen.filter((x) => x.campagne.toLowerCase() === campagne.toLowerCase()).sort((a, b) => b.datum.localeCompare(a.datum)) : [];
    const evaluatie = teksten.length > 1 && EVALUEER.test(tekst) && opCampagne.some((w) => noemtWijziging(tekst, w));
    let tegenspraak: Tegenspraak | null = null;
    if (campagne) {
      if (evaluatie) {
        tegenspraak = maakTegenspraak(opCampagne[0], "de actie vraagt die wijziging eerst te evalueren");
      } else {
        const t = tegenspraakIn(tekst, onderwerp, campagne, wijzigingen);
        if (t) tegenspraak = maakTegenspraak(t.w, t.waarom);
      }
    }
    return { tekst, campagne, evaluatie, tegenspraak };
  });
  const blijft = delen.filter((d) => !d.tegenspraak);
  const restTekst = blijft.map((d) => d.tekst).join(" en ");
  const restCampagnes = [...new Set(blijft.map((d) => d.campagne).filter((c): c is string => !!c))];
  return {
    delen,
    tegenspraken: delen.flatMap((d) => (d.tegenspraak ? [d.tegenspraak] : [])),
    rest: restTekst ? restTekst.charAt(0).toUpperCase() + restTekst.slice(1) : null,
    campagne: restCampagnes.length === 1 ? restCampagnes[0] : restCampagnes.length === 0 ? eigen : null,
  };
}

/**
 * Draait de actie een eigen wijziging van na de focusmaand of van de laatste RECENT_DAGEN dagen terug, of spreekt ze
 * die tegen? Per deelhandeling (splitsActie), alleen op de campagne waar het werkwoord op slaat. Null: geen tegenspraak.
 * Een evaluatiedeel telt hier niet als tegenspraak (dat is splitsActie: een evaluatiepunt).
 */
export function tegenspraakMetWijziging(actie: { handeling: string; campagne?: string | null }, wijzigingen: readonly EigenWijziging[], campagneNamen: readonly string[] = []): Tegenspraak | null {
  return splitsActie(actie, wijzigingen, campagneNamen).delen.find((d) => d.tegenspraak && !d.evaluatie)?.tegenspraak ?? null;
}

// ── Een evaluatie in het verleden: meteen evalueren ─────────────────────────

type DagRij = Record<string, unknown>;

/**
 * Het evaluatiepunt op de rapportdatum (jury maandrun 18 december 2026: "Evalueer ... op 2026-12-15" in een rapport van
 * 18 december). Ligt de evaluatiedatum nog vóór ons, dan ongewijzigd. Ligt hij op of vóór `vandaag`, dan "evalueer nu" en,
 * met dagcijfers van de campagne (ads_campaign_daily), de meting: de dagen sinds de wijziging tegen de RECENT_DAGEN dagen
 * ervoor, per dag (kosten, conversies, ROAS als er waarde is). Zuiver.
 */
export function evaluatiepuntOpDatum(t: Tegenspraak, vandaag: string, opts: { dagRijen?: readonly DagRij[]; valuta?: string | null } = {}): { evaluatie: string; evaluatieOp: string; meting: string | null } {
  if (t.evaluatieOp > vandaag) return { evaluatie: t.evaluatie, evaluatieOp: t.evaluatieOp, meting: null };
  const w = t.wijziging;
  const evaluatie = `Evalueer nu de wijziging van ${w.datum} aan ${w.campagne} (${wijzigingTekst(w)}): de ${RECENT_DAGEN} dagen erna zijn voorbij`;
  const naam = w.campagne.toLowerCase();
  const rijen = (opts.dagRijen ?? []).filter((r) => s(r.campaign_name).trim().toLowerCase() === naam && /^\d{4}-\d{2}-\d{2}/.test(s(r.date)));
  const voorVan = addDays(w.datum, -RECENT_DAGEN);
  const voor = rijen.filter((r) => s(r.date).slice(0, 10) >= voorVan && s(r.date).slice(0, 10) < w.datum);
  const na = rijen.filter((r) => s(r.date).slice(0, 10) > w.datum && s(r.date).slice(0, 10) < vandaag);
  if (voor.length === 0 || na.length === 0) return { evaluatie, evaluatieOp: t.evaluatieOp, meting: null };
  const som = (lijst: readonly DagRij[], k: string) => lijst.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const perDag = (lijst: readonly DagRij[], k: string) => som(lijst, k) / lijst.length;
  const bedrag = (x: number) => formatBedrag(x, opts.valuta ?? null, { decimalen: x >= 100 ? 0 : 2 });
  const roas = (lijst: readonly DagRij[]) => { const k = som(lijst, "cost"); const v = som(lijst, "conversions_value"); return k > 0 && v > 0 ? (v / k).toFixed(2).replace(".", ",") : null; };
  const laatste = na.map((r) => s(r.date).slice(0, 10)).sort().at(-1) as string;
  const delen = [
    `kosten ${bedrag(perDag(na, "cost"))} per dag (de ${voor.length} dagen ervoor: ${bedrag(perDag(voor, "cost"))})`,
    `conversies ${perDag(na, "conversions").toFixed(1).replace(".", ",")} per dag (ervoor ${perDag(voor, "conversions").toFixed(1).replace(".", ",")})`,
  ];
  const [rNa, rVoor] = [roas(na), roas(voor)];
  if (rNa && rVoor) delen.push(`ROAS ${rNa} (ervoor ${rVoor})`);
  return { evaluatie, evaluatieOp: t.evaluatieOp, meting: `Sinds de wijziging (${na.length} dagen t/m ${laatste}, tegen de ${RECENT_DAGEN} dagen ervoor): ${delen.join("; ")}.` };
}
