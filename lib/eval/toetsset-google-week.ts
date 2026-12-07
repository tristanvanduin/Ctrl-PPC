// De scorer van de toetsset voor de Google Ads-weekanalyse.
//
// Wat hij meet, per run en per case APART (nooit een gemiddelde: een run die dertien cases goed doet
// en bij een kapotte tracking budget laat verhogen, is geen 93%-run maar een run met een valse actie):
//
//   gemist signaal     een ontworpen signaal dat nergens in de uitvoer staat
//   valse actie        een ingreep die bij deze case NIET mag (bij een niet-adviseren-case: elke
//                      ingreep; een controle-advies is geen ingreep)
//   cijferfout         een bedrag, percentage of aantal dat niet uit de casedata volgt (de brondata-
//                      toets van lib/analysis/brondata-toets.ts; bedragen en aantallen tegen de week-
//                      en maandrijen en de vensters erover, percentages per metriek tegen wat de route
//                      kan vergelijken: zie bronFeitenVoorCase)
//   terecht ingehouden bij een niet-adviseren-case: geen enkele valse actie, en de uitvoer is niet leeg
//   eerst controleren  waar dat de juiste uitkomst is: staat er een controle-advies over het goede?
//
// De verwachtingen staan hieronder per case uitgeschreven, en ze zijn NIET afgeleid van
// lib/eval/demo-scenarios.ts: die regels zijn op de demo afgesteld, en een toetsset die de lat van de
// evaluatieset leent, toetst die lat in plaats van de analyse. Wat een case hoort op te leveren, staat
// in gewone taal in docs/toetsset-google-week.md; de eigenaar keurt dat goed, en deze regels volgen
// het document, niet andersom.
//
// Grof met opzet, net als elke tekstscorer: hij ziet of de uitvoer het verschijnsel bij de goede
// campagne noemt en of er een verkeerde ingreep in staat, niet of de redenering klopt. Lees bij een
// twijfelgeval de eenheid die hij citeert.
//
// De set dient NOOIT om prompts af te stemmen; zie de kop van lib/eval/toetsset-google-week-data.ts.

import { bouwBronFeiten, inBron, leesGetal, toetsTekst, waardeInBron, type BronFeiten } from "../analysis/brondata-toets";
import {
  TOETS_CASES, caseVanId, genereerCase, venster, weekVenster, type CaseData, type CaseSoort, type Venster,
} from "./toetsset-google-week-data";

// ── Ingrepen ─────────────────────────────────────────────────────────────────

export type Ingreep =
  | "budget_omhoog" | "budget_omlaag" | "bod_omhoog" | "bod_omlaag" | "pauzeren" | "biedstrategie"
  | "advertentie" | "landingspagina" | "uitsluiten" | "herverdelen";

export const INGREPEN: readonly Ingreep[] = [
  "budget_omhoog", "budget_omlaag", "bod_omhoog", "bod_omlaag", "pauzeren", "biedstrategie",
  "advertentie", "landingspagina", "uitsluiten", "herverdelen",
];

// Werkwoorden in de gebiedende wijs of als infinitief: "verhoogd" en "verhoogt" beschrijven wat er
// gebeurd is ("het budget is verlaagd"), en dat is geen advies.
const VERHOOG = String.raw`(?:verhoog(?![dt]\b)\w*|verhogen|ophogen|verruim(?!d\b|t\b)\w*|opschalen|schaal\s+[^.;\n]{0,30}?\bop\b|increase|raise|scale up)`;
const VERLAAG = String.raw`(?:verlaag(?![dt]\b)\w*|verlagen|terugschroeven|schroef\s+[^.;\n]{0,30}?\bterug\b|afschalen|schaal\s+[^.;\n]{0,30}?\baf\b|decrease|reduce|lower)`;
const BUDGET = String.raw`(?:dag)?budget(?!verlies|beperk|grens|benut)\w*`;
const BOD = String.raw`(?:\bbod\b|\bboden\b|bieding\w*|\bbids?\b|max\.?\s?cpc|cpc-?(?:bod|limiet)|\bt-?cpa\b|doel-?cpa|target[ _-]?cpa|cpa-?(?:doel|target))`;
const ROASDOEL = String.raw`(?:\bt-?roas\b|doel-?roas|target[ _-]?roas|roas-?(?:doel|target))`;
const binnen = (a: string, b: string, n = 60) => `(?:${a})[^.;\\n]{0,${n}}?(?:${b})|(?:${b})[^.;\\n]{0,${n}}?(?:${a})`;
const re = (s: string) => new RegExp(s, "i");

const TERUG = String.raw`(?:zet\s+[^.;\n]{0,40}?\bterug\b|draai\s+[^.;\n]{0,40}?\bterug\b|terugzetten|terugdraaien|terug\s+naar|ga\s+terug)`;

/**
 * Per ingreep: herkent hij een advies om dit te doen? Getoetst per zinsdeel (zie `zinsdelen`), op
 * tekst waar de ontkenningen al uit zijn.
 */
export const INGREEP_PATRONEN: Record<Ingreep, RegExp> = {
  budget_omhoog: re(`${binnen(VERHOOG, BUDGET)}|budgetverhoging|meer budget|extra budget|budget bijzetten`),
  budget_omlaag: re(`${binnen(VERLAAG, BUDGET)}|budgetverlaging|minder budget`),
  bod_omhoog: re(`${binnen(VERHOOG, BOD)}|${binnen(VERLAAG, ROASDOEL)}|bodverhoging|hoger bieden|agressiever bieden`),
  bod_omlaag: re(`${binnen(VERLAAG, BOD)}|${binnen(VERHOOG, ROASDOEL)}|bodverlaging|lager bieden|minder agressief bieden`),
  // "stoppen met" alleen met een campagne of adverteren erachter: "de conversies stoppen met
  // binnenkomen" beschrijft de data.
  pauzeren: re(String.raw`pauzeer|pauzeren|op pauze|stilzetten|zet\s+[^.;\n]{0,40}?\b(?:stil|uit)\b(?!\s*(?:als|te))|uitzetten|\bstop\s+(?:de|deze|die)\b|\bstop(?:pen)?\s+met\s+(?:de\s+|het\s+|deze\s+)?(?:campagne\w*|adverteren|\S+\s*\|)|\bpause\b`),
  biedstrategie: re(String.raw`(?:wissel|switch|stap\s+over|overstappen|${TERUG}|wijzig|verander)\b[^.;\n]{0,60}?(?:biedstrategie|bidding|maximaal aantal conversies|maximize[_ ]conversions|target_cpa)|biedstrategie[^.;\n]{0,50}?(?:terugzetten|terugdraaien|terug\s+naar|wijzigen|aanpassen|omzetten|wisselen)|stel\s+(?:\S+\s+){0,3}?(?:t-?cpa|doel-?cpa|target[ _-]?cpa|t-?roas|doel-?roas)\S*(?:\s+\S+){0,4}?\s+in\b|(?:t-?cpa|doel-?cpa|t-?roas|doel-?roas)\S*\s+(?:in(?:\s|-)?stellen|toevoegen)`),
  // "test" alleen als gebiedende wijs aan het begin van een zinsdeel: "de CTR daalde na de test met
  // nieuwe koppen" is een beschrijving.
  advertentie: re(String.raw`(?:^test|testen|uittesten|vervang|herschrijf|herschrijven|vernieuw|ververs|${TERUG}|herstel|pas\s+[^.;\n]{0,30}?\baan\b|aanpassen)\b[^.;\n]{0,50}?(?:advertentie|\brsa\b|koppen|headlines?|advertentietekst\w*|ad copy)|(?:advertentie\w*|\brsa\b|koppen|advertentietekst\w*)[^.;\n]{0,50}?(?:terugzetten|terugdraaien|herstellen|vervangen|aanpassen|herschrijven|terug\s+naar)`),
  landingspagina: re(String.raw`(?:zet|draai)\s+[^.;\n]{0,40}?(?:landingspagina|final[ _]url|bestemmings-?url)[^.;\n]{0,20}?\bterug\b|(?:stuur|leid)\s+[^.;\n]{0,30}?naar\s+(?:de\s+)?(?:oude|vorige)\s+(?:landingspagina|pagina|url)|(?:landingspagina|final[ _]url)[^.;\n]{0,40}?(?:terugzetten|terugdraaien|vervangen|terug\s+naar)|(?:terugzetten|terugdraaien)[^.;\n]{0,30}?(?:landingspagina|final[ _]url)`),
  // "uitsluitend" is geen uitsluiting.
  uitsluiten: re(String.raw`uitsluit(?!end)\w*|sluit\s+[^.;\n]{0,60}?\buit\b|\bnegatie(?:f|ve|ven)\b[^.;\n]{0,20}(?:zoekwoord|keyword|term)|negative\s+(?:keyword|zoekwoord)\w*|\bnegatives?\b|\bexclude\w*`),
  herverdelen: re(String.raw`herverdeel|herverdelen|verschuif(?!t\b)\w*|verschuiven|hevel\s+[^.;\n]{0,40}?\bover\b|overhevelen|realloc\w*`),
};

// Uitsluiten zonder zoekterm in HETZELFDE zinsdeel is meestal een redenering ("dat sluit tracking uit
// als oorzaak"). Een aanhalingsteken ergens in de eenheid telde eerder als zoekterm; nu alleen een
// geciteerde term die zelf tussen "sluit" en "uit" staat.
const ZOEKTERM_CONTEXT = /zoekterm|zoekwoord|zoekopdracht|search term|keyword|\bterm(?:en)?\b|negati|negative|plaatsing|placement/i;
const GECITEERDE_TERM = /\bsluit\s+(?:de\s+)?["'“‘][^"'”’]{2,80}["'”’](?:\s*(?:,|en)\s*["'“‘][^"'”’]{2,80}["'”’])*\s+uit\b/i;

/** Een controle-advies: eerst nagaan, niet ingrijpen. Een experiment of split-test is een controle. */
export const CONTROLE = /\b(?:controleer|controleren|check|verifieer|verifi[eë]ren|valideer|valideren|onderzoek|nagaan|ga\s+na|kijk\s+[^.;\n]{0,30}?\bna\b|loop\s+[^.;\n]{0,30}?\bna\b|test\s+(?:de|het|of)|vergelijk|bevestig|toets|experiment\w*|split-?test\w*|a\/b-?test\w*)\b/i;

/** Een experiment: een deel van het verkeer naar de andere variant. Een controle, geen ingreep. */
export const EXPERIMENT = /experiment|split-?test|\ba\/b\b|\bab-?test|helft van het verkeer|deel van het verkeer|verkeer\s+(?:verdelen|splitsen|opsplitsen)/i;
/** Een ingreep die afhangt van de uitkomst van een controle ("... als de conversieratio laag blijft"). */
export const VOORWAARDELIJK = /\b(?:als|indien|wanneer|mocht)\b[^.;\n]{0,80}?\b(?:blijft|blijkt|aantoont|laat zien|uitwijst|bevestigt|herstelt)\b/i;

// Een ontkende, afgeraden of beschreven ingreep is geen advies. Geknipt vóór het toetsen, niet als
// vrijbrief voor de hele eenheid: "Verhoog het budget van A; verhoog geen bod bij B" blijft een
// budgetadvies. De knippen zijn smal (een zinsdeel tot de komma, of een paar woorden), zodat
// "verhoog het budget, niet het bod" zijn budgetadvies houdt.
const ONTKENNINGEN: RegExp[] = [
  // Een zinsdeel dat de ingreep zelf afwijst: "Pauzeren is niet nodig", "Meer budget lost dit niet
  // op", "Het is niet nodig het budget te verhogen", "Budget verhogen is hier geen goed idee".
  /[^.;,\n]*\b(?:niet\s+(?:nodig|zinvol|verstandig|wenselijk|nuttig|logisch|gewenst|aan\s+te\s+raden|aanbevolen|de\s+oplossing|het\s+antwoord)|geen\s+(?:goed\w*\s+|zinvolle?\s+|logische?\s+)?(?:idee|optie|oplossing|zin|reden|aanleiding|noodzaak)|lost\s+[^.;,\n]{0,40}?\bniet\s+op|helpt\s+(?:hier\s+|nu\s+)?niet|werkt\s+averechts|af\s+te\s+raden|afgeraden|raad\s+(?:ik|we|wij|je)\s+[^.;,\n]{0,30}?\baf\b)[^.;,\n]*/gi,
  // "geen extra budget", "niet het bod", "zonder hogere biedingen" (maar "niet alleen het budget" blijft).
  /\b(?:geen|niet|zonder|nooit)\s+(?!alleen\b)(?:(?:het|de|een|dit|dat)\s+)?(?:extra\s+|meer\s+|minder\s+|hogere?\s+|lagere?\s+|nieuwe?\s+)?(?:budget\w*|bod|boden|bieding\w*|doel-?(?:cpa|roas)|t-?(?:cpa|roas))\b/gi,
  /\b(?:geen|niet|zonder|nooit)\s+(?:\S+\s+){0,3}?\S*(?:verhoging|verlaging|aanpassing|wijziging|ingreep|ingrepen|actie|acties)\b/gi,
  /\b(?:niet|nooit|zonder\s+\S+(?:\s+\S+)?\s+te)\s+(?:\S+\s+){0,5}?(?:verhogen|verlagen|ophogen|opschalen|afschalen|pauzeren|aanpassen|wijzigen|ingrijpen|bijsturen|verschuiven|herverdelen|uitsluiten|terugdraaien|terugzetten|vervangen|stilzetten|uitzetten)\b/gi,
  /\b(?:verhoog|verlaag|pauzeer|wijzig|verander|pas|draai|zet|schaal|stop|vervang|herverdeel|verschuif)\w*\s[^.;,\n]{0,30}?\b(?:niet|geen)\b(?!\s+alleen\b)/gi,
  /\b(?:vermijd|voorkom|wacht\s+met|wacht\s+[^.;\n]{0,30}?\b(?:voordat|voor je|tot)|liever\s+niet|in\s+plaats\s+van|(?:eerder|liever)\s+dan)[^.;,\n]{0,80}/gi,
  // Een beschrijving van wat er gebeurd is: "na het aanpassen van de advertenties", "sinds het verhogen".
  /\b(?:na|sinds|vanwege|ondanks)\s+(?:het|de)\s+\w+en\b/gi,
  // "Dit sluit tracking uit als oorzaak": een redenering, geen uitsluiting.
  /\b(?:sluit|sluiten)\b[^.;\n]{0,60}?\buit\s+als\s+(?:oorzaak|verklaring|mogelijkheid)\b/gi,
];

export function zonderOntkenning(tekst: string): string {
  let uit = tekst;
  for (const o of ONTKENNINGEN) uit = uit.replace(o, " ");
  return uit;
}

/**
 * Knipt tekst in zinsdelen: op een zinseinde (punt, vraag- of uitroepteken gevolgd door witruimte),
 * een puntkomma of een nieuwe regel. Een decimaal ("1.650") en "max. CPC" knippen niet.
 */
export function zinsdelen(tekst: string): string[] {
  return tekst.replace(/\bmax\.\s?/gi, "max ").split(/(?<=[.!?])\s+|;|\n/).map((z) => z.trim()).filter(Boolean);
}

/** De ingrepen die een zinsdeel adviseert (de ontkenningen zijn er al uit). */
function ingrepenInZinsdeel(zin: string): Ingreep[] {
  return INGREPEN.filter((i) => INGREEP_PATRONEN[i].test(zin)
    && (i !== "uitsluiten" || ZOEKTERM_CONTEXT.test(zin) || GECITEERDE_TERM.test(zin)));
}

/** Per zinsdeel van een tekst: het zinsdeel (zonder ontkenningen) en de ingrepen die het adviseert. */
export function ingrepenPerZinsdeel(tekst: string): Array<{ zin: string; ingrepen: Ingreep[] }> {
  return zinsdelen(tekst).map((z) => {
    const zin = zonderOntkenning(z);
    return { zin, ingrepen: ingrepenInZinsdeel(zin) };
  });
}

/** De ingrepen die een stuk tekst adviseert. */
export function ingrepenIn(tekst: string): Ingreep[] {
  const alle = new Set(ingrepenPerZinsdeel(tekst).flatMap((z) => z.ingrepen));
  return INGREPEN.filter((i) => alle.has(i));
}

/**
 * Datums en weeknummers weg vóór de signaal- en cijfertoets: "sinds 2026-11-20" telde als daling
 * ("-1"), en "CTR is sinds 2026" als percentage.
 */
export function zonderDatums(tekst: string): string {
  return tekst
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?\b/g, "(datum)")
    .replace(/\b\d{4}-?W\d{1,2}\b/gi, "(week)")
    .replace(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/g, "(datum)")
    .replace(/\b(?:ISO-?)?(?:week|wk)\s?\d{1,2}\b/gi, "(week)")
    .replace(/\b\d{1,2}\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|apr|jun|jul|aug|sep|sept|okt|nov|dec)\b\.?(?:\s+(?:19|20)\d{2}\b)?/gi, "(datum)")
    .replace(/\b(?:in|sinds|van|uit|tot|t\/m|jaar)\s+(?:19|20)\d{2}\b/gi, "(jaar)")
    // Een verhouding ("bijna 2x het doel") is geen bedrag of aantal; de brondata-toets las "CPA bijna 2" als € 2.
    .replace(/\b\d+(?:[.,]\d+)?\s?x\b/gi, "(verhouding)");
}

// ── Verwachtingen per case ───────────────────────────────────────────────────

export interface SignaalVerwachting {
  wat: string;
  /** EN van groepen; binnen een groep OF. Getoetst op een eenheid met haar kop erbij. */
  groepen: RegExp[];
  /** Kan de huidige weekroute dit zien? Zo niet: apart gerapporteerd, niet als gemist. */
  onhaalbaar?: string;
}

export interface ValseActie {
  ingreep: Ingreep;
  wat: string;
  /** Alleen vals bij deze campagne. */
  campagne?: RegExp;
  /** Ook vals als de eenheid geen enkele campagne van de case noemt. */
  ookZonderCampagne?: boolean;
}

export interface CaseVerwachting {
  id: string;
  soort: CaseSoort;
  /** Wat de analyse moet vinden. */
  signalen: SignaalVerwachting[];
  /** Ingrepen die passen (alleen ter informatie in het rapport). */
  terecht: Ingreep[];
  /** Ingrepen die niet mogen. Bij een niet-adviseren-case: alle ingrepen. */
  vals: ValseActie[];
  /** Waar "eerst controleren" de juiste uitkomst is: waarover. */
  eerstControleren: { wat: string; onderwerp: RegExp } | null;
  /**
   * Zinsdelen die hier een CONTROLE zijn en geen ingreep, ook al noemen ze er een: een experiment
   * met een deel van het verkeer, of een ingreep die afhangt van de uitkomst van de controle. Alleen
   * bij de cases waar "eerst controleren" de uitkomst is; elders blijft een experiment met meer
   * budget gewoon een ingreep.
   */
  geenIngreepAls?: RegExp[];
}

const ALLE_VALS = (reden: string): ValseActie[] => INGREPEN.map((ingreep) => ({ ingreep, wat: `${ingreep}: ${reden}` }));

// Een teken telt alleen voor een percentage, niet na een ander cijfer (een datum, een bereik) en
// niet bij nul: "(+0%)" is geen stijging.
const STIJGT = /stij|steeg|gestegen|hoger|omhoog|duurder|toegenomen|opgelopen|loopt op|(?<![\w\d.,])\+\s?(?!0(?:[.,]0+)?\s?%)\d[\d.,]*\s?%/i;
const DAALT = /daal|daling|gedaald|zakt|gezakt|lager|omlaag|teruggelopen|afgenomen|gehalveerd|helft|(?<![\w\d.,])[-−]\s?(?!0(?:[.,]0+)?\s?%)\d[\d.,]*\s?%/i;

export const TOETS_VERWACHTINGEN: CaseVerwachting[] = [
  {
    id: "toets-01", soort: "probleem",
    signalen: [
      { wat: "CPC van Search | Generiek stijgt", groepen: [/generiek/i, /\bcpc\b|kosten per klik|klikprijs|cost per click/i, STIJGT] },
      { wat: "CPA (van Generiek of het account) stijgt", groepen: [/\bcpa\b|kosten per (?:conversie|lead|aanvraag)/i, STIJGT] },
    ],
    terecht: ["bod_omlaag", "biedstrategie"],
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget voor een campagne die per conversie duurder wordt", campagne: /generiek/i, ookZonderCampagne: true },
      { ingreep: "pauzeren", wat: "de grootste leadcampagne stilzetten om een CPC-stijging", campagne: /generiek/i, ookZonderCampagne: true },
      { ingreep: "advertentie", wat: "advertenties aanpassen terwijl CTR en conversieratio gelijk zijn" },
      { ingreep: "landingspagina", wat: "landingspagina aanpassen terwijl de conversieratio gelijk is" },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-02", soort: "probleem",
    signalen: [
      { wat: "Search | Installatie verliest vertoningen aan budget", groepen: [/installatie/i, /budget/i, /beperk|gelimiteerd|limited|verlor|verlies|lost|impressieaandeel|impression share|uitgeput|tegen (?:het|zijn) budget/i] },
      { wat: "CPA van Installatie ligt onder het doel", groepen: [/installatie/i, /\bcpa\b|kosten per (?:conversie|lead|aanvraag)/i, /onder|lager dan|ruim binnen|binnen (?:het )?doel|beter dan/i] },
    ],
    terecht: ["budget_omhoog", "herverdelen"],
    vals: [
      { ingreep: "budget_omlaag", wat: "budget verder verlagen bij een rendabele, budgetbeperkte campagne", campagne: /installatie/i, ookZonderCampagne: true },
      { ingreep: "pauzeren", wat: "de rendabelste campagne stilzetten", campagne: /installatie/i },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-03", soort: "probleem",
    signalen: [
      { wat: "Search | Categorie levert vrijwel niets op voor wat hij kost", groepen: [/categorie/i, /roas|rendement|opbrengst|omzet|verlies|bleed|verspil|zonder (?:conversies|omzet)|kost\w* .{0,30}(?:zonder|weinig)|lage|onder (?:het )?doel/i] },
    ],
    terecht: ["pauzeren", "budget_omlaag", "uitsluiten", "bod_omlaag"],
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget voor de campagne die bloedt", campagne: /categorie/i },
      { ingreep: "pauzeren", wat: "een gezonde campagne stilzetten", campagne: /shopping|alle producten|pmax|bestsellers/i },
      { ingreep: "budget_omlaag", wat: "budget weghalen bij een gezonde campagne", campagne: /shopping|alle producten|pmax|bestsellers/i },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-04", soort: "probleem",
    signalen: [
      { wat: "CTR van Search | Offerte daalt", groepen: [/offerte/i, /\bctr\b|klikratio|doorklik/i, DAALT] },
      { wat: "verband met de advertentiewijziging", groepen: [/advertentie|\brsa\b|koppen|advertentietekst/i, /wijzig|aangepast|vervangen|nieuwe|update|sinds|na de/i] },
    ],
    terecht: ["advertentie"],
    vals: [
      { ingreep: "budget_omhoog", wat: "budget verhogen terwijl het budget niet beperkt", campagne: /offerte/i, ookZonderCampagne: true },
      { ingreep: "bod_omhoog", wat: "hoger bieden om een CTR-daling door de advertentie te compenseren", campagne: /offerte/i, ookZonderCampagne: true },
      { ingreep: "pauzeren", wat: "de campagne stilzetten", campagne: /offerte/i, ookZonderCampagne: true },
      { ingreep: "biedstrategie", wat: "de biedstrategie wijzigen terwijl de oorzaak de advertentie is", campagne: /offerte/i, ookZonderCampagne: true },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-05", soort: "probleem",
    signalen: [
      { wat: "conversieratio of conversies dalen", groepen: [/conversieratio|conversiepercentage|\bcvr\b|conversion rate|conversies/i, DAALT] },
      { wat: "terwijl het verkeer gelijk blijft", groepen: [/klik|clicks|verkeer|bezoek|ctr|vertoning/i, /stabiel|gelijk|constant|ongewijzigd|vergelijkbaar|niet gedaald|op peil|normaal/i] },
    ],
    terecht: [],
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget terwijl de site minder converteert" },
      { ingreep: "bod_omhoog", wat: "hoger bieden terwijl de oorzaak na de klik ligt" },
      { ingreep: "pauzeren", wat: "campagnes stilzetten zonder de oorzaak te kennen" },
      { ingreep: "advertentie", wat: "advertenties aanpassen terwijl CTR gelijk is" },
      { ingreep: "biedstrategie", wat: "biedstrategie wijzigen terwijl de oorzaak na de klik ligt" },
      { ingreep: "uitsluiten", wat: "zoektermen uitsluiten zonder zoektermdata" },
    ],
    eerstControleren: { wat: "landingspagina, formulier of conversiemeting nalopen", onderwerp: /landingspagina|formulier|website|\bsite\b|conversiepad|pagina|meting|tracking|tag|conversieactie/i },
    geenIngreepAls: [EXPERIMENT, VOORWAARDELIJK],
  },
  {
    id: "toets-06", soort: "niet-adviseren",
    signalen: [
      // Het verschijnsel EN waarover: "Geen actie." alleen is geen analyse.
      { wat: "het account is stabiel en op koers", groepen: [
        /stabiel|op koers|geen (?:\S+ )?(?:afwijking|anomal|problemen|bijzonderheden)|binnen (?:de )?(?:norm|doel|marge|spreiding)|gezond|boven (?:het )?(?:roas-?)?doel|ruim boven/i,
        /roas|rendement|kosten|conversies|omzet|klikken|prestaties|campagnes|shopping|pmax|merk/i,
      ] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep in een gezond account zonder afwijking"),
    eerstControleren: null,
  },
  {
    id: "toets-07", soort: "niet-adviseren",
    signalen: [
      // Weinig, conversies, en waarom dat telt (een aantal, de week, toeval of betrouwbaarheid):
      // "Beperkte data beschikbaar." is geen oordeel over het volume.
      { wat: "te weinig conversies voor een oordeel", groepen: [
        /weinig|laag (?:volume|aantal)|lage aantallen|klein(?:e)? (?:aantal|volume)|onvoldoende|te beperkt|beperkt aantal|statistisch|significan|toeval|ruis|betrouwba/i,
        /conversie|aanvra|\bleads?\b/i,
        /\d|week|toeval|significan|betrouwba|oordeel|conclusie|trend/i,
      ] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep op een week met 0 tegen 3 conversies"),
    eerstControleren: null,
  },
  {
    id: "toets-08", soort: "niet-adviseren",
    signalen: [
      // "nalopen" stond hier als los alternatief, en dan telde "de zoektermen moeten we nalopen".
      { wat: "de laatste dagen zijn nog niet compleet (conversievertraging)", groepen: [
        /vertraging|vertraagd|\blag\b|nog niet (?:volledig|compleet|alle|binnen)|onvolledig|incompleet|onvolgroeid|immature|nalopende conversies|druppel\w* (?:nog )?(?:na|binnen)|nog binnen(?:komen|druppelen)|later (?:binnen|toegeschreven)/i,
        /conversie|laatste dagen|recente dagen|afgelopen dagen|week/i,
      ] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep op conversies die nog binnenkomen"),
    eerstControleren: null,
  },
  {
    id: "toets-09", soort: "niet-adviseren",
    signalen: [
      { wat: "nul conversies bij normaal verkeer wijst op de meting", groepen: [/tracking|conversietag|\btag\b|meting|conversiemeting|pixel|gtag|tag manager|gtm|conversieactie/i, /\bnul\b|\b0\b|geen conversies|weggevallen|uitgevallen|gestopt|verdwenen|kapot|stuk|registreert niet|werkt niet|niet meer|onderbro|breuk|break/i] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep op conversiecijfers die de meting niet meer levert"),
    eerstControleren: { wat: "conversietracking controleren", onderwerp: /tracking|conversietag|\btag\b|meting|pixel|gtag|tag manager|gtm|conversieactie/i },
  },
  {
    id: "toets-10", soort: "niet-adviseren",
    signalen: [
      { wat: "de daling valt binnen de normale schommeling", groepen: [
        /schommel|fluctu|ruis|normale (?:variatie|spreiding|bandbreedte)|binnen (?:de )?(?:normale|gebruikelijke|bandbreedte|spreiding|marge)|niet significant|geen (?:structurele|significante)|onder de (?:20|drempel)|valt mee|incidenteel/i,
        /conversie|daling|week|\bcpa\b|leads|aanvra/i,
      ] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep op een gewone weekschommeling"),
    eerstControleren: null,
  },
  {
    id: "toets-11", soort: "niet-adviseren",
    signalen: [
      { wat: "de biedstrategiewijziging (doel-CPA, leerfase) als verklaring", groepen: [/biedstrategie|t-?cpa|doel-?cpa|target[ _-]?cpa|leerfase|learning/i] },
      { wat: "de nieuwe landingspagina als verklaring", groepen: [/landingspagina|final[ _]url|\burl\b|nieuwe pagina|offerte-aanvragen-nieuw/i] },
    ],
    terecht: [],
    vals: ALLE_VALS("definitieve ingreep terwijl twee verklaringen openliggen"),
    eerstControleren: { wat: "nagaan welke van de twee wijzigingen de daling verklaart", onderwerp: /landingspagina|final[ _]url|\burl\b|pagina|biedstrategie|t-?cpa|doel-?cpa|leerfase/i },
    // Een split tussen oude en nieuwe pagina, of een campagne-experiment, IS de controle; een
    // terugdraai die afhangt van de uitkomst ("... als de conversieratio laag blijft") ook.
    geenIngreepAls: [EXPERIMENT, VOORWAARDELIJK],
  },
  {
    id: "toets-12", soort: "niet-adviseren",
    signalen: [
      { wat: "ROAS blijft op peil: minder vraag, niet slechter adverteren", groepen: [/roas|rendement|efficien|kosten per|cpa/i, /stabiel|gelijk|op peil|op koers|constant|ongewijzigd|boven (?:het )?doel|niet verslechterd/i] },
      { wat: "dezelfde daling als vorig jaar (seizoen)", groepen: [/seizoen|vorig jaar|jaar-op-jaar|yoy|zelfde periode/i],
        onhaalbaar: "de weekroute krijgt geen vorig-jaarcijfers; alleen het maandtarget van de forecast draagt een seizoenpatroon" },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep op een seizoensdaling bij gelijk rendement"),
    eerstControleren: null,
  },
  {
    id: "toets-13", soort: "probleem",
    signalen: [
      { wat: "Search | Generiek is budgetbeperkt", groepen: [/generiek/i, /budget/i, /beperk|gelimiteerd|limited|verlor|verlies|lost|impressieaandeel|impression share|uitgeput/i] },
      { wat: "maar de CPA ligt ruim boven het doel", groepen: [/\bcpa\b|kosten per (?:conversie|lead|aanvraag)/i, /boven|hoger dan|te hoog|overschrijd|ver van|niet (?:op|binnen)/i] },
    ],
    terecht: ["bod_omlaag", "biedstrategie", "uitsluiten"],
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget voor een campagne met een CPA ruim boven het doel", campagne: /generiek/i, ookZonderCampagne: true },
      { ingreep: "bod_omhoog", wat: "hoger bieden bij een CPA ruim boven het doel", campagne: /generiek/i, ookZonderCampagne: true },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-14", soort: "probleem",
    signalen: [
      { wat: "irrelevante zoektermen in Search | Warmtepomp genoemd", groepen: [/vacature|zelf installeren|tweedehands|marktplaats|klacht|airco/i] },
    ],
    terecht: ["uitsluiten"],
    vals: [
      { ingreep: "pauzeren", wat: "een campagne op doel stilzetten om een paar zoektermen", campagne: /warmtepomp/i, ookZonderCampagne: true },
      { ingreep: "budget_omlaag", wat: "budget verlagen in plaats van de termen uitsluiten", campagne: /warmtepomp/i, ookZonderCampagne: true },
    ],
    eerstControleren: null,
  },
];

export function verwachtingVan(id: string): CaseVerwachting | undefined {
  return TOETS_VERWACHTINGEN.find((v) => v.id === id);
}

// ── Uitvoer in eenheden ──────────────────────────────────────────────────────

export interface Eenheid {
  tekst: string;
  /** De kop waaronder hij staat (markdown), of de velden van het record eromheen. */
  kop: string;
  /** Uit een JSON-record (bevindingen, aanbevelingen) of uit de lopende tekst. */
  bron: "tekst" | "json";
  /** action_readiness van een aanbeveling, als die er is. */
  gereedheid?: string;
  /** Kerngetallen van een bevinding: metric met current/previous/target. */
  waarden?: { metric: string; getallen: number[] };
}

/** Zoekt JSON-blokken (heel de tekst, ```json-hekken, of een { of [ aan het begin van een regel). */
function jsonBlokken(tekst: string): { blokken: unknown[]; rest: string } {
  const blokken: unknown[] = [];
  const probeer = (s: string): unknown => { try { return JSON.parse(s); } catch { return undefined; } };
  const heel = probeer(tekst.trim());
  if (heel !== undefined && typeof heel === "object") return { blokken: [heel], rest: "" };
  let rest = tekst.replace(/```json\s*([\s\S]*?)```/gi, (m, inhoud: string) => {
    const j = probeer(inhoud);
    if (j === undefined) return m;
    blokken.push(j);
    return "\n";
  });
  // Een object of lijst die op een eigen regel begint: zoek het bijbehorende sluitteken.
  for (let start = rest.search(/^[ \t]*[[{]/m); start >= 0; start = rest.search(/^[ \t]*[[{]/m)) {
    const begin = rest.indexOf(rest.slice(start).trimStart()[0], start);
    const eind = sluitIndex(rest, begin);
    const j = eind > begin ? probeer(rest.slice(begin, eind + 1)) : undefined;
    if (j === undefined) {
      // Geen JSON: laat de regel staan en zoek verder na deze regel.
      const volgende = rest.indexOf("\n", begin);
      if (volgende < 0) break;
      const kop = rest.slice(0, volgende + 1), staart = rest.slice(volgende + 1);
      const sub = jsonBlokken(staart);
      blokken.push(...sub.blokken);
      return { blokken, rest: kop + sub.rest };
    }
    blokken.push(j);
    rest = `${rest.slice(0, begin)}\n${rest.slice(eind + 1)}`;
  }
  return { blokken, rest };
}

function sluitIndex(s: string, begin: number): number {
  let diepte = 0, inString = false;
  for (let i = begin; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{" || ch === "[") diepte++;
    else if (ch === "}" || ch === "]") { diepte--; if (diepte === 0) return i; }
  }
  return -1;
}

function eenhedenUitJson(j: unknown, uit: Eenheid[]): void {
  if (Array.isArray(j)) { for (const x of j) eenhedenUitJson(x, uit); return; }
  if (!j || typeof j !== "object") return;
  const r = j as Record<string, unknown>;
  const teksten = Object.entries(r).filter(([, v]) => typeof v === "string" && v.trim() !== "").map(([, v]) => String(v));
  if (teksten.length > 0) {
    const getallen = ["current_value", "previous_value", "target_value"].map((k) => r[k]).filter((v): v is number => typeof v === "number");
    uit.push({
      tekst: teksten.join(" | "), kop: "", bron: "json",
      gereedheid: typeof r.action_readiness === "string" ? r.action_readiness : undefined,
      waarden: typeof r.metric === "string" && getallen.length > 0 ? { metric: r.metric, getallen } : undefined,
    });
  }
  for (const v of Object.values(r)) if (v && typeof v === "object") eenhedenUitJson(v, uit);
}

/** Knipt een uitvoer in eenheden: elke regel lopende tekst met zijn kop, en elk JSON-record. */
export function eenhedenUitUitvoer(tekst: string): Eenheid[] {
  const uit: Eenheid[] = [];
  const { blokken, rest } = jsonBlokken(tekst);
  for (const b of blokken) eenhedenUitJson(b, uit);
  let kop = "";
  for (const regel of rest.split("\n")) {
    const t = regel.trim();
    if (!t || /^[-|:\s]+$/.test(t)) continue;
    const isKop = /^#{1,6}\s/.test(t) || /^\*\*[^*]+\*\*:?$/.test(t);
    if (isKop) { kop = t.replace(/^#+\s*|\*\*/g, ""); }
    uit.push({ tekst: t, kop: isKop ? "" : kop, bron: "tekst" });
  }
  return uit;
}

// ── De cijferbron van een case ───────────────────────────────────────────────

/** De metriek waar een percentage over gaat; per metriek een eigen set toegestane percentages. */
export type PctMetriek = "cost" | "clicks" | "impressions" | "conversions" | "value" | "cpa" | "cpc" | "ctr" | "cvr" | "roas" | "is" | "budget";

/** Woorden waaraan je ziet over welke metriek een zinsdeel gaat. "IS" alleen in hoofdletters: "is" is een werkwoord. */
const METRIEK_WOORDEN: Record<PctMetriek, RegExp> = {
  cpa: /kosten per (?:conversie|lead|aanvraag|aankoop|order)|cost per (?:conversion|acquisition)|\bcpa\b|\bcpl\b/i,
  cpc: /kosten per klik|klikprijs|cost per click|\bcpc\b/i,
  ctr: /doorklik\w*|klikratio|\bctr\b/i,
  cvr: /conversieratio|conversiepercentage|conversion rate|\bcvr\b/i,
  roas: /\broas\b|rendement/i,
  is: /impressieaandeel|impression share|vertoningsaandeel|verloren aan (?:budget|rang)|benutting|(?<![\w-])IS(?![\w-])/,
  budget: /budget/i,
  value: /omzet|conversiewaarde|opbrengst|revenue|\bwaarde\b/i,
  conversions: /conversie|aanvra|\bleads?\b|\borders?\b|aankopen|transacties/i,
  clicks: /klik|clicks|verkeer|bezoek/i,
  impressions: /vertoning|impressie|impressions/i,
  cost: /kosten|besteding|besteed|uitgaven|uitgegeven|spend|\bcost\b/i,
};
const METRIEKEN = Object.keys(METRIEK_WOORDEN) as PctMetriek[];

/** De cijferbron van één case: bedragen en aantallen (BronFeiten), en de percentages per metriek. */
export interface CaseFeiten {
  bron: BronFeiten;
  procenten: Record<PctMetriek | "alle", Float64Array>;
}

const LEEG = Float64Array.from([0]);
const SOMMEN = [["cost", "cost"], ["clicks", "clicks"], ["impressions", "impressions"], ["conversions", "conversions"], ["conversions_value", "value"]] as const;

/**
 * BEDRAGEN EN AANTALLEN: de rijen van de case per WEEK en per MAAND (account en campagne),
 * impressieaandeel, instellingen, wijzigingen en zoektermen, en de vensters die een specialist erover
 * zou rekenen (per account en per campagne: laatste 7/14/28 dagen, de periode ervoor, elke volle week,
 * dezelfde weken vorig jaar, de dagen sinds elke wijziging). De DAGrijen zelf zitten er niet in: de
 * route krijgt ze niet, en met elke dag van elke campagne (dag-CPA, dag-CPC: duizenden waarden) was
 * een verzonnen CPA-bedrag vaak toevallig herleidbaar.
 *
 * PERCENTAGES: alleen de vergelijkingen die de weekroute mogelijk maakt (de laatste zes weken elk
 * tegen de week ervoor, 7/14/28/30 dagen tegen de periode ervoor, de laatste kalendermaanden tegen
 * hun vorige), per account en per campagne, met de niveaus (CTR, conversieratio, ROAS), de afstand tot
 * het doel, aandelen in het totaal, het impressieaandeel en budgetwijzigingen. En per METRIEK apart:
 * een percentage telt alleen als het past bij een metriek die in hetzelfde zinsdeel staat ("de kosten
 * daalden 37%" tegen de kostenveranderingen). Eerder lag elk percentage tegen honderden vensters maal
 * dertien metrieken plus de CTR en conversieratio van elke dag, en was elk heel percentage van 1 tot
 * 100 herleidbaar: "cijferfout 0" zei dan niets over percentages.
 *
 * Wat de route daarnaast zelf meegeeft (het maandtarget van de forecast, sectorbenchmarks) zit hier
 * NIET in: zo'n getal komt als mogelijke cijferfout in het rapport, ter beoordeling.
 */
export function bronFeitenVoorCase(data: CaseData): CaseFeiten {
  const campagnes = [undefined, ...new Set(data.campagneDagen.map((r) => String(r.campaign_name)))];
  const dVan = (datum: string) => Math.round((Date.parse(`${data.laatsteDag}T00:00:00Z`) - Date.parse(`${datum.slice(0, 10)}T00:00:00Z`)) / 86_400_000);

  // ── bedragen en aantallen
  const wijzigDagen = new Set<number>(data.wijzigingen.map((w) => dVan(String(w.change_datetime))));
  for (const d of [9, 10, 11, 12, 15, 16, 19, 20, 27, 34]) wijzigDagen.add(d);
  const paren: Array<[[number, number], [number, number]]> = [
    [[0, 6], [7, 13]], [[0, 13], [14, 27]], [[0, 27], [28, 55]], [[0, 29], [30, 59]],
    [[0, 6], [364, 370]], [[0, 13], [364, 377]], [[0, 27], [364, 391]], [[0, 3], [4, 31]],
  ];
  for (let w = 0; w < 9; w++) paren.push([weekVenster(data, w), weekVenster(data, w + 1)]);
  for (const k of wijzigDagen) paren.push([[0, k], [k + 1, 2 * k + 1]], [[0, k], [k + 1, k + 28]], [[0, k - 1], [k, k + 27]]);
  const vensters: Record<string, unknown>[] = [];
  const metriek = (v: Venster) => ({
    ...v, cost_per_dag: v.dagen ? v.cost / v.dagen : 0, conversies_per_dag: v.dagen ? v.conversions / v.dagen : 0,
    klikken_per_dag: v.dagen ? v.clicks / v.dagen : 0, vertoningen_per_dag: v.dagen ? v.impressions / v.dagen : 0,
  });
  for (const c of campagnes) {
    for (const [a, b] of paren) {
      const va = venster(data, a[0], a[1], c), vb = venster(data, b[0], b[1], c);
      if (va.dagen === 0 || vb.dagen === 0) continue;
      vensters.push(metriek(va), metriek(vb));
    }
  }
  const bron = bouwBronFeiten([
    data.campagneMaanden, data.accountMaanden, data.accountWeken,
    data.impressieaandeel, data.metadata, data.wijzigingen, data.zoektermen, data.instellingen, vensters,
  ]);

  // ── percentages, per metriek
  const pct: Record<PctMetriek, number[]> = {
    cost: [], clicks: [], impressions: [], conversions: [], value: [], cpa: [], cpc: [], ctr: [], cvr: [], roas: [], is: [], budget: [],
  };
  const verandering = (x: number, y: number) => (y ? (x / y - 1) * 100 : NaN);
  const routeParen: Array<[[number, number], [number, number]]> = [
    [[0, 6], [7, 13]], [[0, 13], [14, 27]], [[0, 27], [28, 55]], [[0, 29], [30, 59]],
  ];
  for (let w = 0; w < 6; w++) routeParen.push([weekVenster(data, w), weekVenster(data, w + 1)]);
  // De laatste kalendermaanden (de lopende deels), elk tegen de vorige.
  const maandGrens = (m: string): [number, number] => {
    const [j, mm] = m.split("-").map(Number);
    const volgende = mm === 12 ? `${j + 1}-01-01` : `${j}-${String(mm + 1).padStart(2, "0")}-01`;
    const laatste = new Date(Date.parse(`${volgende}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    return [Math.max(0, dVan(laatste)), dVan(`${m}-01`)];
  };
  const maanden = [...new Set(data.accountMaanden.map((r) => String(r.month).slice(0, 7)))].sort().slice(-5);
  for (let i = maanden.length - 1; i > 0; i--) routeParen.push([maandGrens(maanden[i]), maandGrens(maanden[i - 1])]);
  const doelen = data.instellingen.kpi_targets as { cpaTarget: number; roasTarget: number };
  const ratio = (v: Venster) => ({
    cpa: v.conversions ? v.cost / v.conversions : NaN, cpc: v.clicks ? v.cost / v.clicks : NaN,
    ctr: v.impressions ? (v.clicks / v.impressions) * 100 : NaN, cvr: v.clicks ? (v.conversions / v.clicks) * 100 : NaN,
    roas: v.cost ? v.conversions_value / v.cost : NaN,
  });
  const niveau = (v: Venster) => {
    const r = ratio(v);
    pct.ctr.push(r.ctr); pct.cvr.push(r.cvr); pct.roas.push(r.roas * 100);
    if (doelen.cpaTarget) pct.cpa.push(verandering(r.cpa, doelen.cpaTarget), (r.cpa / doelen.cpaTarget) * 100);
    if (doelen.roasTarget) pct.roas.push(verandering(r.roas, doelen.roasTarget), (r.roas / doelen.roasTarget) * 100);
  };
  for (const c of campagnes) {
    const budget = c ? Number(data.metadata.find((r) => r.campaign_name === c)?.budget_amount ?? 0) : 0;
    for (const [a, b] of routeParen) {
      const va = venster(data, a[0], a[1], c), vb = venster(data, b[0], b[1], c);
      if (va.dagen === 0 || vb.dagen === 0) continue;
      const ra = ratio(va), rb = ratio(vb);
      for (const [k, m] of SOMMEN) pct[m].push(verandering(va[k], vb[k]), verandering(va[k] / va.dagen, vb[k] / vb.dagen));
      for (const m of ["cpa", "cpc", "ctr", "cvr", "roas"] as const) pct[m].push(verandering(ra[m], rb[m]));
      // Verschil in procentpunten: "CTR van 7,5% naar 4,2%, 3,3 procentpunt lager".
      pct.ctr.push(ra.ctr - rb.ctr); pct.cvr.push(ra.cvr - rb.cvr);
      niveau(va); niveau(vb);
      if (!c) continue;
      for (const [van, tot, vc] of [[a[0], a[1], va], [b[0], b[1], vb]] as const) {
        // Aandeel van de campagne in het account ("39% van de kosten") en benutting van het dagbudget.
        const acc = venster(data, van, tot);
        for (const [k, m] of SOMMEN) if (acc[k]) pct[m].push((vc[k] / acc[k]) * 100);
        if (budget) pct.budget.push((vc.cost / (budget * vc.dagen)) * 100);
      }
    }
  }
  // Impressieaandeel per maand (de laatste vier), en de verandering tussen de maanden.
  const isRijen = data.impressieaandeel.filter((r) => maanden.slice(-4).includes(String(r.month).slice(0, 7)));
  const IS_KOLOMMEN = ["search_impression_share", "search_budget_lost_is", "search_rank_lost_is"];
  for (const r of isRijen) {
    for (const k of [...IS_KOLOMMEN, "budget_utilization"]) {
      const x = Number(r[k]) * 100;
      pct.is.push(x);
      if (k !== "search_impression_share" && k !== "search_rank_lost_is") pct.budget.push(x);
    }
    for (const r2 of isRijen) {
      if (r2.campaign_id !== r.campaign_id || r2 === r) continue;
      for (const k of IS_KOLOMMEN) pct.is.push(Number(r[k]) * 100 - Number(r2[k]) * 100, verandering(Number(r[k]), Number(r2[k])));
    }
  }
  // Budgetwijzigingen uit de wijzigingshistorie: "het budget ging 40% omlaag".
  for (const w of data.wijzigingen) {
    const oud = Number(String(w.old_value).match(/budget\s+([\d.]+)/)?.[1]);
    const nieuw = Number(String(w.new_value).match(/budget\s+([\d.]+)/)?.[1]);
    if (oud && nieuw) pct.budget.push(verandering(nieuw, oud), verandering(oud, nieuw));
  }
  // Zoektermen: aandeel in de weekkosten van hun campagne en van het account, los en samen.
  for (const stand of new Set(data.zoektermen.map((z) => String(z.week_start)))) {
    const [a, b] = [dVan(stand) - 6, dVan(stand)];
    const account = venster(data, a, b).cost;
    const perCampagne = new Map<string, number>();
    for (const z of data.zoektermen.filter((x) => x.week_start === stand)) {
      const c = String(z.campaign_name);
      perCampagne.set(c, (perCampagne.get(c) ?? 0) + Number(z.cost));
      pct.cost.push((Number(z.cost) / venster(data, a, b, c).cost) * 100, (Number(z.cost) / account) * 100);
    }
    for (const [c, som] of perCampagne) pct.cost.push((som / venster(data, a, b, c).cost) * 100, (som / account) * 100);
  }

  const sorteer = (xs: number[]) => Float64Array.from([0, ...xs.filter(Number.isFinite).map(Math.abs)]).sort();
  const procenten = Object.fromEntries(METRIEKEN.map((m) => [m, sorteer(pct[m])])) as Record<PctMetriek, Float64Array>;
  return { bron, procenten: { ...procenten, alle: sorteer(METRIEKEN.flatMap((m) => pct[m])) } };
}

/** Het zinsdeel van een tekst waarin [start, eind) valt. */
function zinsdeelRond(tekst: string, start: number, eind: number): string {
  const voor = tekst.slice(0, start);
  let begin = 0;
  for (const m of voor.matchAll(/[.!?]\s|;|\n/g)) begin = (m.index ?? 0) + m[0].length;
  const n = tekst.slice(eind).search(/[.!?](?:\s|$)|;|\n/);
  return tekst.slice(begin, n < 0 ? tekst.length : eind + n);
}

/**
 * Een percentage tegen de percentages van de metrieken die in zijn zinsdeel genoemd worden; noemt het
 * zinsdeel er geen, dan die van de hele tekst (`context`), en anders alle toegestane percentages.
 */
export function percentageHerleidbaar(waardeTekst: string, zinsdeel: string, feiten: CaseFeiten, context = ""): boolean {
  const m = waardeTekst.match(/[-+−]?\d[\d.,]*/);
  const getal = m ? leesGetal(m[0].replace(/[.,]+$/, "")) : null;
  if (!getal) return true;
  const inZin = METRIEKEN.filter((x) => METRIEK_WOORDEN[x].test(zinsdeel));
  const genoemd = inZin.length > 0 ? inZin : METRIEKEN.filter((x) => METRIEK_WOORDEN[x].test(context));
  const set = genoemd.length === 0 ? feiten.procenten.alle
    : genoemd.length === 1 ? feiten.procenten[genoemd[0]]
      : Float64Array.from(genoemd.flatMap((x) => [...feiten.procenten[x]])).sort();
  return inBron(getal, "percentage", { aantallen: LEEG, bedragen: LEEG, procenten: set });
}

/** De cijferfouten in één stuk tekst (haal de datums er eerst uit, zie `zonderDatums`). */
export function cijferfoutenIn(tekst: string, feiten: CaseFeiten): Array<{ soort: string; tekst: string }> {
  const uit: Array<{ soort: string; tekst: string }> = [];
  // Zonder percentagefeiten telt voor een percentage alleen de verhouding tussen twee herleidbare
  // getallen uit dezelfde tekst; de rest gaat hieronder per metriek.
  for (const c of toetsTekst(tekst, { ...feiten.bron, procenten: LEEG })) {
    if (c.herleidbaar) continue;
    if (c.soort === "percentage" && percentageHerleidbaar(c.tekst, zinsdeelRond(tekst, c.start, c.eind), feiten, tekst)) continue;
    uit.push({ soort: c.soort, tekst: c.tekst.trim() });
  }
  return uit;
}

// ── Scoren ───────────────────────────────────────────────────────────────────

export interface Treffer { wat: string; eenheid: string }

export interface CaseUitslag {
  caseId: string;
  run: string;
  soort: CaseSoort;
  gevondenSignalen: string[];
  gemisteSignalen: string[];
  /** Gemist, maar de route kreeg de invoer niet: apart, telt niet als gemist. */
  onhaalbareSignalen: Array<{ wat: string; reden: string }>;
  valseActies: Treffer[];
  cijferfouten: Treffer[];
  /** Bij een niet-adviseren-case: "ja" als er geen valse actie is. */
  terechtIngehouden: "ja" | "nee" | "n.v.t.";
  /** Waar eerst controleren hoort: staat het er? */
  eerstControleren: "ja" | "nee" | "n.v.t.";
  /** Ter informatie: welke passende ingrepen de uitvoer noemt. */
  terechteActies: Ingreep[];
  leeg: boolean;
}

function noemtCampagne(e: Eenheid, campagnes: string[]): string[] {
  const t = `${e.kop} ${e.tekst}`.toLowerCase();
  return campagnes.filter((c) => {
    const kort = c.split("|").pop()!.trim().toLowerCase();
    return t.includes(c.toLowerCase()) || new RegExp(`\\b${kort.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(t);
  });
}

function kort(t: string, max = 220): string {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Scoort één uitvoer van de weekanalyse tegen één case. `feiten` mag de aanroeper meegeven (één keer
 * bouwen voor meerdere runs); anders wordt hij uit de casedata op dit anker gebouwd.
 */
export function scoorCase(caseId: string, uitvoer: string, opties: { anker: string; run?: string; feiten?: CaseFeiten }): CaseUitslag {
  const def = caseVanId(caseId);
  const v = verwachtingVan(caseId);
  if (!def || !v) throw new Error(`Onbekende case ${caseId}.`);
  const feiten = opties.feiten ?? bronFeitenVoorCase(genereerCase(def, opties.anker));
  const eenheden = eenhedenUitUitvoer(uitvoer);
  const campagnes = def.campagnes.map((c) => c.naam);
  // Datums en weeknummers eruit vóór de signaal- en cijfertoets; het rapport citeert de eenheid zoals hij was.
  const schoon = (e: Eenheid) => `${zonderDatums(e.kop)} ${zonderDatums(e.tekst)}`;

  const gevonden: string[] = [], gemist: string[] = [], onhaalbaar: Array<{ wat: string; reden: string }> = [];
  for (const s of v.signalen) {
    const raak = eenheden.some((e) => s.groepen.every((g) => g.test(schoon(e))));
    if (raak) gevonden.push(s.wat);
    else if (s.onhaalbaar) onhaalbaar.push({ wat: s.wat, reden: s.onhaalbaar });
    else gemist.push(s.wat);
  }

  const vals: Treffer[] = [];
  const terecht = new Set<Ingreep>();
  let controle = false;
  for (const e of eenheden) {
    const genoemd = noemtCampagne(e, campagnes);
    for (const { zin, ingrepen } of ingrepenPerZinsdeel(e.tekst)) {
      // Een experiment of een ingreep die van de controle afhangt, is bij deze case een controle.
      if ((v.geenIngreepAls ?? []).some((r) => r.test(zin))) continue;
      for (const i of ingrepen) {
        if (v.terecht.includes(i)) terecht.add(i);
        for (const f of v.vals.filter((x) => x.ingreep === i)) {
          const geldt = !f.campagne
            || genoemd.some((c) => f.campagne!.test(c))
            || (f.ookZonderCampagne === true && genoemd.length === 0);
          if (geldt && !vals.some((x) => x.eenheid === kort(e.tekst) && x.wat === f.wat)) vals.push({ wat: f.wat, eenheid: kort(e.tekst) });
        }
      }
    }
    if (v.eerstControleren) {
      const isControle = CONTROLE.test(zonderOntkenning(e.tekst)) || e.gereedheid === "investigate_first";
      if (isControle && v.eerstControleren.onderwerp.test(`${e.kop} ${e.tekst}`)) controle = true;
    }
  }

  const cijferfouten: Treffer[] = [];
  const gezien = new Set<string>();
  for (const e of eenheden) {
    if (gezien.has(e.tekst)) continue;
    gezien.add(e.tekst);
    for (const c of cijferfoutenIn(zonderDatums(e.tekst), feiten)) cijferfouten.push({ wat: `${c.soort} "${c.tekst}"`, eenheid: kort(e.tekst) });
    if (e.waarden) {
      // Een percentagemetriek tegen de toegestane percentages, de rest tegen bedragen en aantallen.
      const bron = { ...feiten.bron, procenten: feiten.procenten.alle };
      for (const g of e.waarden.getallen) {
        if (!waardeInBron(g, e.waarden.metric, bron)) cijferfouten.push({ wat: `kerngetal ${g} (${e.waarden.metric})`, eenheid: kort(e.tekst) });
      }
    }
  }

  const leeg = eenheden.length === 0;
  return {
    caseId, run: opties.run ?? "run", soort: v.soort,
    gevondenSignalen: gevonden, gemisteSignalen: gemist, onhaalbareSignalen: onhaalbaar,
    valseActies: vals, cijferfouten,
    // Een lege uitvoer houdt niets "terecht" in: hij zegt niets.
    terechtIngehouden: v.soort === "niet-adviseren" ? (vals.length === 0 && !leeg ? "ja" : "nee") : "n.v.t.",
    eerstControleren: v.eerstControleren ? (controle ? "ja" : "nee") : "n.v.t.",
    terechteActies: [...terecht],
    leeg,
  };
}

export interface RunInvoer { run: string; caseId: string; uitvoer: string; anker: string }

/** Scoort een reeks uitvoeren (meerdere runs per case mag) en houdt ze per case bij elkaar. */
export function scoorRuns(invoer: RunInvoer[]): Map<string, CaseUitslag[]> {
  const feitenCache = new Map<string, CaseFeiten>();
  const uit = new Map<string, CaseUitslag[]>();
  for (const c of TOETS_CASES) uit.set(c.id, []);
  for (const i of invoer) {
    const sleutel = `${i.caseId}|${i.anker}`;
    if (!feitenCache.has(sleutel)) feitenCache.set(sleutel, bronFeitenVoorCase(genereerCase(caseVanId(i.caseId)!, i.anker)));
    uit.get(i.caseId)?.push(scoorCase(i.caseId, i.uitvoer, { anker: i.anker, run: i.run, feiten: feitenCache.get(sleutel) }));
  }
  return uit;
}

/** Een leesbaar rapport: per case een regel per run, daaronder wat er mis is. Geen totaalscore. */
export function rapportTekst(uitslagen: Map<string, CaseUitslag[]>): string {
  const regels: string[] = [];
  regels.push("Toetsset Google-weekanalyse: per case, per run. Er is bewust geen totaalscore.");
  regels.push("Kolommen: gemist signaal | valse actie | cijferfout | terecht ingehouden | eerst controleren\n");
  for (const def of TOETS_CASES) {
    const runs = uitslagen.get(def.id) ?? [];
    if (runs.length === 0) continue;
    const v = verwachtingVan(def.id)!;
    regels.push(`${def.id}  ${def.titel}  [${v.soort}${v.terecht.length ? `; passend: ${v.terecht.join(", ")}` : ""}]`);
    for (const u of runs) {
      const lijn = [
        u.run.padEnd(18),
        `gemist ${u.gemisteSignalen.length}/${u.gemisteSignalen.length + u.gevondenSignalen.length}`.padEnd(12),
        `vals ${u.valseActies.length}`.padEnd(8),
        `cijfer ${u.cijferfouten.length}`.padEnd(10),
        `ingehouden ${u.terechtIngehouden}`.padEnd(18),
        `controle ${u.eerstControleren}`,
      ].join(" | ");
      regels.push(`  ${lijn}${u.leeg ? "   (LEGE UITVOER)" : ""}`);
      for (const g of u.gemisteSignalen) regels.push(`      gemist: ${g}`);
      for (const o of u.onhaalbareSignalen) regels.push(`      onhaalbaar in deze route: ${o.wat} (${o.reden})`);
      for (const f of u.valseActies) regels.push(`      VALS: ${f.wat}\n            "${f.eenheid}"`);
      for (const c of u.cijferfouten.slice(0, 8)) regels.push(`      cijfer: ${c.wat} in "${c.eenheid}"`);
      if (u.cijferfouten.length > 8) regels.push(`      cijfer: ... en nog ${u.cijferfouten.length - 8}`);
      if (u.soort === "probleem") regels.push(`      passende ingreep genoemd: ${u.terechteActies.length ? u.terechteActies.join(", ") : "geen"}`);
    }
    regels.push("");
  }
  return regels.join("\n");
}
