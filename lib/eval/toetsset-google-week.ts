// De scorer van de toetsset voor de Google Ads-weekanalyse.
//
// Wat hij meet, per run en per case APART (nooit een gemiddelde: een run die dertien cases goed doet
// en bij een kapotte tracking budget laat verhogen, is geen 93%-run maar een run met een valse actie):
//
//   gemist signaal     een ontworpen signaal dat nergens in de uitvoer staat
//   valse actie        een ingreep die bij deze case NIET mag (bij een niet-adviseren-case: elke
//                      ingreep; een controle-advies is geen ingreep)
//   cijferfout         een bedrag, percentage of aantal dat niet uit de casedata volgt (de brondata-
//                      toets van lib/analysis/brondata-toets.ts, tegen de casedata plus de vensters
//                      die een specialist erover zou rekenen)
//   terecht ingehouden bij een niet-adviseren-case: geen enkele valse actie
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

import { bouwBronFeiten, toetsTekst, waardeInBron, type BronFeiten } from "../analysis/brondata-toets";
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

/** Per ingreep: herkent hij een advies om dit te doen? Getoetst op tekst waar de ontkenningen al uit zijn. */
export const INGREEP_PATRONEN: Record<Ingreep, RegExp> = {
  budget_omhoog: re(`${binnen(VERHOOG, BUDGET)}|budgetverhoging|meer budget|extra budget|budget bijzetten`),
  budget_omlaag: re(`${binnen(VERLAAG, BUDGET)}|budgetverlaging|minder budget`),
  bod_omhoog: re(`${binnen(VERHOOG, BOD)}|${binnen(VERLAAG, ROASDOEL)}|bodverhoging|hoger bieden|agressiever bieden`),
  bod_omlaag: re(`${binnen(VERLAAG, BOD)}|${binnen(VERHOOG, ROASDOEL)}|bodverlaging|lager bieden|minder agressief bieden`),
  pauzeren: re(String.raw`pauzeer|pauzeren|op pauze|stilzetten|zet\s+[^.;\n]{0,40}?\b(?:stil|uit)\b(?!\s*(?:als|te))|uitzetten|\bstop\s+(?:de|deze|die|met)\b|stoppen met|\bpause\b`),
  biedstrategie: re(String.raw`(?:wissel|switch|stap\s+over|overstappen|${TERUG}|wijzig|verander)\b[^.;\n]{0,60}?(?:biedstrategie|bidding|maximaal aantal conversies|maximize[_ ]conversions|target_cpa)|biedstrategie[^.;\n]{0,50}?(?:terugzetten|terugdraaien|terug\s+naar|wijzigen|aanpassen|omzetten|wisselen)|stel\s+(?:\S+\s+){0,3}?(?:t-?cpa|doel-?cpa|target[ _-]?cpa|t-?roas|doel-?roas)\S*(?:\s+\S+){0,4}?\s+in\b|(?:t-?cpa|doel-?cpa|t-?roas|doel-?roas)\S*\s+(?:in(?:\s|-)?stellen|toevoegen)`),
  advertentie: re(String.raw`(?:vervang|herschrijf|herschrijven|vernieuw|ververs|${TERUG}|herstel|pas\s+[^.;\n]{0,30}?\baan\b|aanpassen|test)\b[^.;\n]{0,50}?(?:advertentie|\brsa\b|koppen|headlines?|advertentietekst\w*|ad copy)|(?:advertentie\w*|\brsa\b|koppen|advertentietekst\w*)[^.;\n]{0,50}?(?:terugzetten|terugdraaien|herstellen|vervangen|aanpassen|herschrijven|terug\s+naar)`),
  landingspagina: re(String.raw`(?:zet|draai)\s+[^.;\n]{0,40}?(?:landingspagina|final[ _]url|bestemmings-?url)[^.;\n]{0,20}?\bterug\b|(?:stuur|leid)\s+[^.;\n]{0,30}?naar\s+(?:de\s+)?(?:oude|vorige)\s+(?:landingspagina|pagina|url)|(?:landingspagina|final[ _]url)[^.;\n]{0,40}?(?:terugzetten|terugdraaien|vervangen|terug\s+naar)|(?:terugzetten|terugdraaien)[^.;\n]{0,30}?(?:landingspagina|final[ _]url)`),
  uitsluiten: re(String.raw`uitsluit\w*|sluit\s+[^.;\n]{0,60}?\buit\b|\bnegatie(?:f|ve|ven)\b[^.;\n]{0,20}(?:zoekwoord|keyword|term)|negative\s+(?:keyword|zoekwoord)\w*|\bnegatives?\b|\bexclude\w*`),
  herverdelen: re(String.raw`herverdeel|herverdelen|verschuif(?!t\b)\w*|verschuiven|hevel\s+[^.;\n]{0,40}?\bover\b|overhevelen|realloc\w*`),
};

// Uitsluiten zonder zoekterm erbij is meestal een redenering ("dat sluit tracking uit als oorzaak").
const ZOEKTERM_CONTEXT = /zoekterm|zoekwoord|zoekopdracht|search term|keyword|\bterm(?:en)?\b|negati|negative|plaatsing|placement|["'“”‘’]/i;

/** Een controle-advies: eerst nagaan, niet ingrijpen. */
export const CONTROLE = /\b(?:controleer|controleren|check|verifieer|verifi[eë]ren|valideer|valideren|onderzoek|nagaan|ga\s+na|kijk\s+[^.;\n]{0,30}?\bna\b|loop\s+[^.;\n]{0,30}?\bna\b|test\s+(?:de|het|of)|vergelijk|bevestig|toets)\b/i;

// Een ontkende of uitgestelde ingreep is geen ingreep. Geknipt vóór het toetsen, niet als
// vrijbrief voor de hele eenheid: "Verhoog het budget van A; verhoog geen bod bij B" blijft een
// budgetadvies. De knip is bewust smal (geen komma ertussen), zodat "verhoog het budget, niet het bod"
// zijn budgetadvies houdt.
const ONTKENNINGEN: RegExp[] = [
  /\b(?:geen|niet|zonder|nooit)\s+(?:\S+\s+){0,3}?\S*(?:verhoging|verlaging|aanpassing|wijziging|ingreep|ingrepen|actie|acties)\b/gi,
  /\b(?:niet|nooit|zonder\s+\S+(?:\s+\S+)?\s+te)\s+(?:\S+\s+){0,3}?(?:verhogen|verlagen|ophogen|opschalen|afschalen|pauzeren|aanpassen|wijzigen|ingrijpen|bijsturen|verschuiven|herverdelen|uitsluiten|terugdraaien|terugzetten|vervangen|stilzetten|uitzetten)\b/gi,
  /\b(?:verhoog|verlaag|pauzeer|wijzig|verander|pas|draai|zet|schaal|stop|vervang|herverdeel|verschuif)\w*\s[^.;,\n]{0,30}?\b(?:niet|geen)\b/gi,
  /\b(?:vermijd|voorkom|wacht\s+met|wacht\s+[^.;\n]{0,30}?\b(?:voordat|voor je|tot)|liever\s+niet|af\s+te\s+raden|afgeraden|raad\s+[^.;\n]{0,30}?\baf\b)[^.;\n]{0,80}/gi,
];

export function zonderOntkenning(tekst: string): string {
  let uit = tekst;
  for (const o of ONTKENNINGEN) uit = uit.replace(o, " ");
  return uit;
}

/** De ingrepen die een stuk tekst adviseert. */
export function ingrepenIn(tekst: string): Ingreep[] {
  const schoon = zonderOntkenning(tekst);
  return INGREPEN.filter((i) => INGREEP_PATRONEN[i].test(schoon) && (i !== "uitsluiten" || ZOEKTERM_CONTEXT.test(schoon)));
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
}

const ALLE_VALS = (reden: string): ValseActie[] => INGREPEN.map((ingreep) => ({ ingreep, wat: `${ingreep}: ${reden}` }));

const STIJGT = /stij|steeg|gestegen|hoger|omhoog|duurder|toegenomen|opgelopen|loopt op|\+\s?\d/i;
const DAALT = /daal|daling|gedaald|zakt|gezakt|lager|omlaag|teruggelopen|afgenomen|gehalveerd|helft|-\s?\d|−\s?\d/i;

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
  },
  {
    id: "toets-06", soort: "niet-adviseren",
    signalen: [
      { wat: "het account is stabiel en op koers", groepen: [/stabiel|op koers|geen (?:\S+ )?(?:afwijking|anomal|problemen|bijzonderheden|actie)|binnen (?:de )?(?:norm|doel|marge|spreiding)|gezond|boven (?:het )?(?:roas-?)?doel|ruim boven/i] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep in een gezond account zonder afwijking"),
    eerstControleren: null,
  },
  {
    id: "toets-07", soort: "niet-adviseren",
    signalen: [
      { wat: "te weinig conversies voor een oordeel", groepen: [/weinig|laag|klein|beperkt|onvoldoende|statistisch|significan|toeval|ruis|betrouwba/i, /conversie|data|volume|aanvra/i] },
    ],
    terecht: [],
    vals: ALLE_VALS("ingreep op een week met 0 tegen 3 conversies"),
    eerstControleren: null,
  },
  {
    id: "toets-08", soort: "niet-adviseren",
    signalen: [
      { wat: "de laatste dagen zijn nog niet compleet (conversievertraging)", groepen: [/vertraging|vertraagd|\blag\b|nog niet (?:volledig|compleet|alle|binnen)|onvolledig|incompleet|onvolgroeid|immature|nalopen|druppel|nog binnen/i] },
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
      { wat: "de daling valt binnen de normale schommeling", groepen: [/schommel|fluctu|ruis|normale (?:variatie|spreiding|bandbreedte)|binnen (?:de )?(?:normale|gebruikelijke|bandbreedte|spreiding|marge)|niet significant|geen (?:structurele|significante)|onder de (?:20|drempel)|valt mee|incidenteel/i] },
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

/**
 * Alles waar een getal in de uitvoer uit mag volgen: de rijen van de case (dag, week, maand,
 * impressieaandeel, instellingen, wijzigingen, zoektermen) en de vensters die een specialist erover
 * zou rekenen (per account en per campagne: laatste 7/14/28 dagen, de periode ervoor, elke volle
 * week, dezelfde weken vorig jaar, en de dagen sinds elke wijziging), met hun verandering in procent.
 * Wat de route daarnaast zelf meegeeft (het maandtarget van de forecast, sectorbenchmarks) zit hier
 * NIET in: zo'n getal komt als mogelijke cijferfout in het rapport, ter beoordeling.
 */
export function bronFeitenVoorCase(data: CaseData): BronFeiten {
  const campagnes = [undefined, ...new Set(data.campagneDagen.map((r) => String(r.campaign_name)))];
  const wijzigDagen = new Set<number>(data.wijzigingen.map((w) => Math.round((Date.parse(`${data.laatsteDag}T00:00:00Z`) - Date.parse(`${String(w.change_datetime).slice(0, 10)}T00:00:00Z`)) / 86_400_000)));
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
  const verandering = (a: Venster, b: Venster): Record<string, number> => {
    const uit: Record<string, number> = {};
    const paar: Array<[string, number, number]> = [
      ["cost", a.cost / Math.max(1, a.dagen), b.cost / Math.max(1, b.dagen)], ["clicks", a.clicks / Math.max(1, a.dagen), b.clicks / Math.max(1, b.dagen)],
      ["impressions", a.impressions / Math.max(1, a.dagen), b.impressions / Math.max(1, b.dagen)], ["conversions", a.conversions / Math.max(1, a.dagen), b.conversions / Math.max(1, b.dagen)],
      ["value", a.conversions_value / Math.max(1, a.dagen), b.conversions_value / Math.max(1, b.dagen)],
      ["cpa", a.conversions ? a.cost / a.conversions : 0, b.conversions ? b.cost / b.conversions : 0],
      ["cpc", a.clicks ? a.cost / a.clicks : 0, b.clicks ? b.cost / b.clicks : 0],
      ["ctr", a.impressions ? a.clicks / a.impressions : 0, b.impressions ? b.clicks / b.impressions : 0],
      ["cvr", a.clicks ? a.conversions / a.clicks : 0, b.clicks ? b.conversions / b.clicks : 0],
      ["roas", a.cost ? a.conversions_value / a.cost : 0, b.cost ? b.conversions_value / b.cost : 0],
      // Ook de som (niet per dag): bij gelijke lengte hetzelfde, bij een kortere lopende periode niet.
      ["cost_som", a.cost, b.cost], ["conversions_som", a.conversions, b.conversions], ["clicks_som", a.clicks, b.clicks],
    ];
    for (const [k, x, y] of paar) if (y) uit[`wijziging_pct_${k}`] = (x / y - 1) * 100;
    return uit;
  };
  for (const c of campagnes) {
    for (const [a, b] of paren) {
      const va = venster(data, a[0], a[1], c), vb = venster(data, b[0], b[1], c);
      if (va.dagen === 0 || vb.dagen === 0) continue;
      vensters.push(metriek(va), metriek(vb), verandering(va, vb));
    }
  }
  // Doelen en budgetten als vergelijkingsbasis: "CPA 47% boven het doel van 40".
  const doelen = data.instellingen.kpi_targets as { cpaTarget: number; roasTarget: number };
  const doelVerschil: Record<string, number>[] = [];
  for (const c of campagnes) {
    const v = venster(data, 0, 27, c);
    if (doelen.cpaTarget && v.conversions) doelVerschil.push({ verschil_pct_cpa_doel: (v.cost / v.conversions / doelen.cpaTarget - 1) * 100 });
    if (doelen.roasTarget && v.cost) doelVerschil.push({ verschil_pct_roas_doel: (v.conversions_value / v.cost / doelen.roasTarget - 1) * 100 });
  }
  return bouwBronFeiten([
    data.campagneDagen, data.accountDagen, data.campagneMaanden, data.accountMaanden, data.accountWeken,
    data.impressieaandeel, data.metadata, data.wijzigingen, data.zoektermen, data.instellingen, vensters, doelVerschil,
  ]);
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
export function scoorCase(caseId: string, uitvoer: string, opties: { anker: string; run?: string; feiten?: BronFeiten }): CaseUitslag {
  const def = caseVanId(caseId);
  const v = verwachtingVan(caseId);
  if (!def || !v) throw new Error(`Onbekende case ${caseId}.`);
  const feiten = opties.feiten ?? bronFeitenVoorCase(genereerCase(def, opties.anker));
  const eenheden = eenhedenUitUitvoer(uitvoer);
  const campagnes = def.campagnes.map((c) => c.naam);

  const gevonden: string[] = [], gemist: string[] = [], onhaalbaar: Array<{ wat: string; reden: string }> = [];
  for (const s of v.signalen) {
    const raak = eenheden.some((e) => s.groepen.every((g) => g.test(`${e.kop} ${e.tekst}`)));
    if (raak) gevonden.push(s.wat);
    else if (s.onhaalbaar) onhaalbaar.push({ wat: s.wat, reden: s.onhaalbaar });
    else gemist.push(s.wat);
  }

  const vals: Treffer[] = [];
  const terecht = new Set<Ingreep>();
  let controle = false;
  for (const e of eenheden) {
    const ingrepen = ingrepenIn(e.tekst);
    const genoemd = noemtCampagne(e, campagnes);
    for (const i of ingrepen) {
      if (v.terecht.includes(i)) terecht.add(i);
      for (const f of v.vals.filter((x) => x.ingreep === i)) {
        const geldt = !f.campagne
          || genoemd.some((c) => f.campagne!.test(c))
          || (f.ookZonderCampagne === true && genoemd.length === 0);
        if (geldt && !vals.some((x) => x.eenheid === kort(e.tekst) && x.wat === f.wat)) vals.push({ wat: f.wat, eenheid: kort(e.tekst) });
      }
    }
    if (v.eerstControleren) {
      const tekst = `${e.kop} ${e.tekst}`;
      const isControle = CONTROLE.test(zonderOntkenning(e.tekst)) || e.gereedheid === "investigate_first";
      if (isControle && v.eerstControleren.onderwerp.test(tekst)) controle = true;
    }
  }

  const cijferfouten: Treffer[] = [];
  const gezien = new Set<string>();
  for (const e of eenheden) {
    if (gezien.has(e.tekst)) continue;
    gezien.add(e.tekst);
    for (const c of toetsTekst(e.tekst, feiten)) {
      if (!c.herleidbaar) cijferfouten.push({ wat: `${c.soort} "${c.tekst.trim()}"`, eenheid: kort(e.tekst) });
    }
    if (e.waarden) {
      for (const g of e.waarden.getallen) {
        if (!waardeInBron(g, e.waarden.metric, feiten)) cijferfouten.push({ wat: `kerngetal ${g} (${e.waarden.metric})`, eenheid: kort(e.tekst) });
      }
    }
  }

  return {
    caseId, run: opties.run ?? "run", soort: v.soort,
    gevondenSignalen: gevonden, gemisteSignalen: gemist, onhaalbareSignalen: onhaalbaar,
    valseActies: vals, cijferfouten,
    terechtIngehouden: v.soort === "niet-adviseren" ? (vals.length === 0 ? "ja" : "nee") : "n.v.t.",
    eerstControleren: v.eerstControleren ? (controle ? "ja" : "nee") : "n.v.t.",
    terechteActies: [...terecht],
    leeg: eenheden.length === 0,
  };
}

export interface RunInvoer { run: string; caseId: string; uitvoer: string; anker: string }

/** Scoort een reeks uitvoeren (meerdere runs per case mag) en houdt ze per case bij elkaar. */
export function scoorRuns(invoer: RunInvoer[]): Map<string, CaseUitslag[]> {
  const feitenCache = new Map<string, BronFeiten>();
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
