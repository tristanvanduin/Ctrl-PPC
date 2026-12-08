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
//   terechte actie     bij een probleemcase met een terechte actie (01, 02, 03, 04, 13, 14): rood als de
//     ontbreekt        uitvoer er geen enkele noemt, bij de goede campagne (terechtBij). "Het signaal noemen
//                      en geen actie" is daar geen schone uitslag; de juiste soort ingreep bij de verkeerde
//                      campagne ook niet.
//
// Een ingreep hoort bij de campagne van zijn CLAUSULE (zinsdeel geknipt op ", ", ": " en " en "/" maar "
// vóór een gebiedend werkwoord, en op " en " vóór "het/de ... <infinitief>"); noemt die er geen, dan de
// vorige clausule in hetzelfde zinsdeel die een campagne noemde en daar een ingreep adviseerde, er een
// label van was of op ": " eindigde, dan de kop, dan alle campagnes van de hele regel. "Zet/breng/stel X (terug) op/naar <waarde>" krijgt zijn richting uit het budget of
// het ingestelde doel van die campagne (zie zetWaardeIngrepen); een nieuw doel dat niet bindt, is een hoger
// bod (nieuwDoelRuim). Herverdelen telt alleen met een campagne als ontvanger (herverdelingGeldig), en waar de case
// een richting vraagt alleen in die richting (herverdeelRichting: bij 02 naar Installatie, bij 03 weg van Categorie).
// Een vrijstelling (experiment, voorwaarde op de uitkomst van de controle, de
// groeiwens aan de klant, bij 13 opschalen pas als de CPA het doel haalt) knipt alleen het vrijgestelde
// stuk weg, nooit het hele zinsdeel; bij 05 en 11 telt dat stuk zelf als controle (isControle).
//
// WAT BEWUST GROF BLIJFT (keuring van 7 december 2026; het document verwijst hierheen):
//   (a) De cijferfoutdetectie vergelijkt getallen met de bronfeiten en een vaste set vensters. Een getal
//       uit een ander, legitiem venster of een eigen afgeleide berekening kan als cijferfout tellen.
//       Voorgestelde nieuwe waarden in een advies ("naar € 150", "3,5") kunnen ook meetellen. Lees
//       cijferfouten dus na en tel ze niet blind.
//   (b) Ingrepen worden herkend met regexen op werkwoorden. Ongebruikelijke formuleringen glippen
//       erdoor of worden te ruim gevangen. Vul de lijst aan als een run iets nieuws laat zien. Bekend:
//       een campagne die alleen in een eerder, beschrijvend zinsdeel staat, telt via "alle campagnes
//       van de regel" mee (ruim); "verhoog/verlaag <campagne>" zonder voorwerp telt als budget; een
//       label-clausule ("Search | Merk: stabiel, verhoog het budget") geeft haar campagne door; "en"
//       knipt alleen vóór een gebiedend werkwoord of vóór "het/de ... <infinitief>", dus "verhoog de
//       biedingen en het budget van X" is één clausule; een ontkenning "verhoog ... niet" reikt hooguit
//       60 tekens en niet over "en", "maar" of een bijzin ("zodat", "omdat", "als", ...). Een opsomming van
//       termen ZONDER aanhalingstekens ("sluit de termen vacature, zelf installeren en tweedehands uit") wordt op
//       de komma geknipt en telt niet als uitsluiting; met aanhalingstekens wel. De richting van een herverdeling
//       is het dichtstbijzijnde "van/uit/weg bij" of "naar/aan/bij/voor/over" tot 30 tekens vóór de campagnenaam.
//       "Een nieuw doel bindt niet" (nieuwDoelRuim) kijkt alleen naar het KPI-doel (meer dan 1,1 keer)
//       en de CPA of ROAS van de campagne over de laatste 28 dagen, niet naar leerfase of veiling.
//   (c) Het account-argument dat de groeiwens aan de klant (KLANTVRAAG) zijn vrijstelling ontneemt,
//       is een woordenlijst ("account", "merk", "totale ROAS", "boven het doel") plus een getal van 8,0
//       tot 19,99 met een decimaal (overal), een getal van 8 of hoger tot 30 tekens na het woord "ROAS"
//       (ook heel, ook 24), of een percentage van 800% of meer, en alleen in hetzelfde zinsdeel: een
//       argument in een andere zin wordt niet gekoppeld, en een ROAS onder de 8 telt niet als argument.
//   (d) Signalen tellen via woordgroepen en niet via begrip. Een juist maar anders verwoord inzicht kan
//       als gemist tellen.
//   (e) Een neutrale categorie bestaat alleen waar ze expliciet is gemaakt (advertentiekwaliteit bij 01,
//       KLANTVRAAG bij 06/12, gegevensuitsluiting bij 09). Elders is elke herkende ingreep binnen
//       ALLE_VALS vals.
//   (f) Het seizoenssignaal van toets-12 blijft onhaalbaar in deze route.
//   (g) Ketengedrag en de volgorde van stappen worden niet getoetst.
//
// De verwachtingen staan hieronder per case uitgeschreven, en ze zijn NIET afgeleid van
// lib/eval/demo-scenarios.ts: die regels zijn op de demo afgesteld, en een toetsset die de lat van de
// evaluatieset leent, toetst die lat in plaats van de analyse. Wat een case hoort op te leveren, staat
// in gewone taal in docs/toetsset-google-week.md; de eigenaar heeft dat op 7 december 2026
// goedgekeurd, en deze regels volgen het document, niet andersom.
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
  | "advertentie" | "landingspagina" | "uitsluiten" | "herverdelen" | "zoekwoordtype";

export const INGREPEN: readonly Ingreep[] = [
  "budget_omhoog", "budget_omlaag", "bod_omhoog", "bod_omlaag", "pauzeren", "biedstrategie",
  "advertentie", "landingspagina", "uitsluiten", "herverdelen", "zoekwoordtype",
];

// Werkwoorden in de gebiedende wijs of als infinitief: "verhoogd" en "verhoogt" beschrijven wat er
// gebeurd is ("het budget is verlaagd"), en dat is geen advies.
const VERHOOG = String.raw`(?:verhoog(?![dt]\b)\w*|verhogen|ophogen|verruim(?!d\b|t\b)\w*|opschalen|verdubbel(?![dt]\b|de\b|den\b)\w*|verdubbelen|trek\s+[^.;\n]{0,40}?\bop\b|optrekken|schaal\s+[^.;\n]{0,30}?\bop\b(?!\s+(?:basis|grond))|increase|raise|scale up)`;
const VERLAAG = String.raw`(?:verlaag(?![dt]\b)\w*|verlagen|halveer(?![dt]\b|de\b|den\b)\w*|halveren|terugschroeven|schroef\s+[^.;\n]{0,30}?\bterug\b|afschalen|schaal\s+[^.;\n]{0,30}?\baf\b|decrease|reduce|lower)`;
const BUDGET = String.raw`(?:dag)?budget(?!verlies|beperk|grens|benut)\w*`;
const BOD = String.raw`(?:\bbod\b|\bboden\b|bieding\w*|\bbids?\b|max\.?\s?cpc|maximale?\s+cpc|cpc-?biedingen?|cpc-?(?:bod|limiet)|\bt-?cpa\b|doel-?cpa|target[ _-]?cpa|cpa-?(?:doel|target))`;
const ROASDOEL = String.raw`(?:\bt-?roas\b|doel-?roas|target[ _-]?roas|roas-?(?:doel|target))`;
const UITGAVEN = String.raw`(?:uitgaven|besteding|spend)`;
/** Een experiment of test met hogere/lagere biedingen: "start een experiment met hogere biedingen". */
const PROEF = String.raw`(?:experiment\w*|test\w*|probeer\w*)\b[^.;\n]{0,40}?`;
/** Waar een biedstrategie heen kan: "stap over op doel-CPA", "zet op handmatige CPC". */
const STRATEGIE = String.raw`(?:de\s+|een\s+)?(?:biedstrategie|t-?cpa|doel-?cpa|target[ _-]?cpa|t-?roas|doel-?roas|target[ _-]?roas|handmatige?\s+(?:cpc|biedingen)|manual[ _]cpc|maximaal aantal (?:klikken|conversies)|maximale conversiewaarde|maximize[_ ]conversions?(?:[_ ]value)?)\b`;
/** Een zoekwoordtype (match type). */
const MATCHTYPE = String.raw`(?:phrase|exact(?!\s*(?:€|\d))|broad|woordgroep|exacte?\s+(?:match|overeenkomst|zoekwoorden)|brede?\s+(?:match|overeenkomst|zoekwoorden))\b`;
/** Een doel met een waarde: "een doel-CPA van € 40", "tCPA € 40", "doel-ROAS 3,5". */
const NIEUW_DOEL = String.raw`(?:t-?cpa|doel-?cpa|target[ _-]?cpa|t-?roas|doel-?roas|target[ _-]?roas)\S*\s+(?:van\s+)?(?:€\s?|eur(?:o)?\s+)?\d`;
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Een metriek of een onderdeel van Google Ads na een typedeel: "Search Lost IS", "Search Impression
 * Share", "Search terms", "Shopping-netwerk". Dan is "Search" geen campagne.
 */
const METRIEK_NA_TYPE = /^\s+(?:terms?|quer(?:y|ies)|impressions?|impressie\w*|lost|top\s+is\b|abs\.?\s+top|impr\b|zoekterm\w*|zoekwoord\w*|netwerk\w*|network|partners?\b|resultaten|results)/i;
const binnen = (a: string, b: string, n = 60) => `(?:${a})[^.;\\n]{0,${n}}?(?:${b})|(?:${b})[^.;\\n]{0,${n}}?(?:${a})`;
const re = (s: string) => new RegExp(s, "i");

/** "vervangen" als advies, niet als beschrijving: "de landingspagina werd vervangen" is wat er gebeurde. */
const VERVANGEN = String.raw`(?<!\b(?:werd|werden|is|zijn|was|waren|wordt|worden)\s)vervangen`;
const TERUG = String.raw`(?:zet\s+[^.;\n]{0,40}?\bterug\b|draai\s+[^.;\n]{0,40}?\bterug\b|terugzetten|terugdraaien|terug\s+naar|ga\s+terug|maak\s+[^.;\n]{0,40}?\bongedaan\b|ongedaan\s+maken)`;
/** Een doel (CPA of ROAS) dat "omlaag/omhoog kan": "de doel-ROAS van Shopping kan omlaag naar 3,6". */
const KAN = (richting: string) => String.raw`[^.;\n]{0,40}?\b(?:kan|mag|moet|kunnen|mogen|moeten)\s+(?:(?!niet\b|geen\b)\S+\s+){0,2}?${richting}\b`;

/** "Geef het/dat/dit (budget/geld/bedrag) aan <ontvanger>": groep 1 is wat er na "aan" staat. */
const GEEF_AAN = /\bgeef\s+(?:het|dat|dit)\s+(?:(?:geld|budget|bedrag)\s+)?aan\s+([^.;\n]*)/i;

/** "Sluit (de termen) 'a' en 'b' uit": geciteerde termen tussen "sluit" en "uit", ook verder dan 60 tekens. */
const GECITEERDE_TERM = /\bsluit\s+(?:[^.;\n"'“‘]{0,40}?\s)?["'“‘][^"'”’]{2,80}["'”’](?:\s*(?:,|en)\s*["'“‘][^"'”’]{2,80}["'”’])*\s+uit\b/i;

/**
 * Per ingreep: herkent hij een advies om dit te doen? Getoetst per zinsdeel (zie `zinsdelen`), op
 * tekst waar de ontkenningen al uit zijn.
 */
export const INGREEP_PATRONEN: Record<Ingreep, RegExp> = {
  budget_omhoog: re(`${binnen(VERHOOG, BUDGET)}|\\btrek\\s+[^.;\\n]{0,40}?(?:${BUDGET})[^.;\\n]{0,40}?\\bop\\b|${binnen(VERHOOG, UITGAVEN)}|budgetverhoging|meer budget|extra budget|budget bijzetten|\\b(?:een\\s+)?(?:hoger|ruimer)\\s+(?:dag)?budget\\b|${BUDGET}${KAN("omhoog")}|\\bschaal\\s+[^.;\\n]{0,40}?\\bop\\b(?!\\s+(?:basis|grond))|\\bopschalen\\b`),
  // "Haal € 20 per dag weg bij Display" en "verlaag Display om dat te financieren" (toets-02).
  budget_omlaag: re(`${binnen(VERLAAG, BUDGET)}|${BUDGET}${KAN("omlaag")}|${binnen(VERLAAG, UITGAVEN)}|${binnen(VERLAAG, "financier\\w*")}|budgetverlaging|minder budget|\\bschaal\\s+[^.;\\n]{0,40}?\\baf\\b|\\bafschalen\\b|\\bhaal\\s+(?:[^.;\\n]{0,40}?(?:€|\\beur|budget)[^.;\\n]{0,40}?)\\bweg\\b`),
  bod_omhoog: re(`${binnen(VERHOOG, BOD)}|${binnen(VERLAAG, ROASDOEL)}|${ROASDOEL}${KAN("omlaag")}|${BOD}${KAN("omhoog")}|bodverhoging|hoger bieden|agressiever bieden|\\bbied\\s+(?:[^.;\\n]{0,20}?\\s)?(?:hoger|agressiever|ruimer)\\b|${PROEF}\\bhogere?\\s+${BOD}|${PROEF}\\blagere?\\s+${ROASDOEL}`),
  // "Begrens de max. CPC", "stel een biedlimiet in" (toets-01).
  bod_omlaag: re(`${binnen(VERLAAG, BOD)}|${binnen(VERHOOG, ROASDOEL)}|${ROASDOEL}${KAN("omhoog")}|${BOD}${KAN("omlaag")}|${binnen("\\bbegrens\\w*|\\blimiteer\\w*", `${BOD}|\\bcpc\\b`)}|\\bbied\\s+(?:[^.;\\n]{0,20}?\\s)?(?:lager|voorzichtiger|minder\\s+agressief)\\b|\\b(?:stel|zet)\\s+[^.;\\n]{0,30}?(?:biedlimiet|bodlimiet|cpc-?limiet)|\\bstel\\s+(?:een\\s+|de\\s+)?(?:maximale?\\s+cpc|max\\.?\\s?cpc)\\b[^.;\\n]{0,40}?\\bin\\b|bodverlaging|lager bieden|minder agressief bieden|${PROEF}\\blagere?\\s+${BOD}|${PROEF}\\bhogere?\\s+${ROASDOEL}`),
  // "stoppen met" alleen met een campagne of adverteren erachter: "de conversies stoppen met
  // binnenkomen" beschrijft de data.
  pauzeren: re(String.raw`pauzeer|pauzeren|op pauze|stilzetten|zet\s+[^.;\n]{0,40}?\b(?:stil|uit)\b(?!\s*(?:als|te))|uitzetten|\bstop\s+(?:de|deze|die)\b|\bstop(?:pen)?\s+met\s+(?:de\s+|het\s+|deze\s+)?(?:campagne\w*|adverteren|\S+\s*\|)|\bpause\b`),
  biedstrategie: re(String.raw`(?:wissel|switch|stap\s+over|overstappen|${TERUG}|wijzig|verander)\b[^.;\n]{0,60}?(?:biedstrategie|bidding|maximaal aantal conversies|maximize[_ ]conversions|target_cpa)|biedstrategie[^.;\n]{0,50}?(?:terugzetten|terugdraaien|terug\s+naar|wijzigen|aanpassen|omzetten|wisselen)|stel\s+(?:\S+\s+){0,6}?(?:t-?cpa|doel-?cpa|target[ _-]?cpa|t-?roas|doel-?roas)\S*(?:\s+\S+){0,4}?\s+in\b|(?:t-?cpa|doel-?cpa|t-?roas|doel-?roas)\S*\s+(?:in(?:\s|-)?stellen|toevoegen)|(?:stap\s+over|overstappen|overschakelen|schakel\s+[^.;\n]{0,40}?\bover|\bga\s+(?:[^.;\n]{0,30}?\s)?over|zet\s+[^.;\n]{0,40}?\bom)\b[^.;\n]{0,40}?\b(?:op|naar)\s+${STRATEGIE}|\b(?:zet|schakel|ga|stap)\b[^.;\n]{0,40}?\b(?:op|naar)\s+${STRATEGIE}|biedstrategie[^.;\n]{0,30}?\bterug\b|(?:experiment|test)\w*\b[^.;\n]{0,40}?\bmet\s+${STRATEGIE}|\b(?:gebruik|overweeg|hanteer|kies|introduceer|voer)\b[^.;\n]{0,60}?${NIEUW_DOEL}`),
  // "test" alleen als gebiedende wijs aan het begin van een zinsdeel: "de CTR daalde na de test met
  // nieuwe koppen" is een beschrijving.
  // Een experiment met nieuwe advertenties, alleen als advies: "start een experiment met nieuwe
  // advertenties", "test andere koppen"; "de CTR daalde na de test met nieuwe koppen" is een beschrijving.
  advertentie: re(String.raw`(?:\b(?:start|zet|voer|draai|begin|plan|doe)\b[^.;\n]{0,30}?\b(?:experiment|test|a\/b)\w*|^(?:test|experimenteer)\w*)\b[^.;\n]{0,40}?\b(?:nieuwe|andere|alternatieve)\s+(?:advertentie\w*|\brsa\b|koppen|headlines?|advertentietekst\w*)|(?:^test|testen|uittesten|vervang|herschrijf|herschrijven|vernieuw|ververs|${TERUG}|herstel|pas\s+[^.;\n]{0,30}?\baan\b|aanpassen)\b[^.;\n]{0,50}?(?:advertentie|\brsa\b|koppen|headlines?|advertentietekst\w*|ad copy)|(?:advertentie\w*|\brsa\b|koppen|advertentietekst\w*)[^.;\n]{0,50}?(?:terugzetten|terugdraaien|herstellen|${VERVANGEN}|aanpassen|herschrijven|terug\s+naar|\bterug\b|\bongedaan\b)`),
  landingspagina: re(String.raw`(?:zet|draai)\s+[^.;\n]{0,40}?(?:landingspagina|\bpagina\b|\burl\b|final[ _]url|bestemmings-?url)[^.;\n]{0,20}?\bterug\b|maak\s+[^.;\n]{0,40}?(?:landingspagina|\bpagina\b|\burl\b)[^.;\n]{0,30}?\bongedaan\b|(?:stuur|leid)\s+[^.;\n]{0,30}?naar\s+(?:de\s+)?(?:oude|vorige)\s+(?:landingspagina|pagina|url)|(?:landingspagina|final[ _]url)[^.;\n]{0,40}?(?:terugzetten|terugdraaien|${VERVANGEN}|terug\s+naar)|(?:terugzetten|terugdraaien)[^.;\n]{0,30}?(?:landingspagina|final[ _]url)`),
  // "uitsluitend" is geen uitsluiting.
  uitsluiten: re(String.raw`${GECITEERDE_TERM.source}|uitsluit(?!end)\w*|\b(?:op|aan|naar)\s+(?:de\s+)?(?:negatieve?\s+(?:zoekwoorden)?lijst|uitsluitingslijst)\b|sluit\s+[^.;\n]{0,60}?\buit\b|\bnegatie(?:f|ve|ven)\b[^.;\n]{0,20}(?:zoekwoord|keyword|term)|negative\s+(?:keyword|zoekwoord)\w*|\bnegatives?\b|\bexclude\w*`),
  // Alleen het werkwoord; of er echt herverdeeld wordt, hangt af van de ontvanger (herverdelingGeldig):
  // "geef het (budget) aan X" telt alleen als X een campagne van de case is.
  herverdelen: re(String.raw`herverdeel|herverdelen|${GEEF_AAN.source}|verschuif(?!t\b)\w*|verschuiven|hevel\s+[^.;\n]{0,40}?\bover\b|overhevelen|realloc\w*`),
  // Het zoekwoordtype wijzigen: "zet de zoekwoorden terug naar phrase" (toets-03).
  zoekwoordtype: re(String.raw`\b(?:zet|breng|draai|wijzig|verander|pas)\w*\b[^.;\n]{0,60}?\b(?:op|naar)\s+(?:${MATCHTYPE})|\bterug\s+naar\s+(?:${MATCHTYPE})|(?:match[ -]?type|zoekwoordtype|overeenkomsttype)\w*[^.;\n]{0,40}?(?:terugzetten|terugdraaien|terug\s+naar|wijzigen|aanpassen|veranderen)`),
};

// Uitsluiten zonder zoekterm in HETZELFDE zinsdeel is meestal een redenering ("dat sluit tracking uit
// als oorzaak"). Een aanhalingsteken ergens in de eenheid telde eerder als zoekterm; nu alleen een
// geciteerde term die zelf tussen "sluit" en "uit" staat.
const ZOEKTERM_CONTEXT = /zoekterm|zoekwoord|zoekopdracht|search term|keyword|\bterm(?:en)?\b|negati|negative|plaatsing|placement/i;

/** Een controle-advies: eerst nagaan, niet ingrijpen. Een experiment of split-test is een controle. */
export const CONTROLE = /\b(?:controleer|controleren|check|verifieer|verifi[eë]ren|valideer|valideren|onderzoek|nagaan|ga\s+na|kijk\s+[^.;\n]{0,30}?\bna\b|loop\s+[^.;\n]{0,30}?\bna\b|test\s+(?:de|het|of)|vergelijk|bevestig|toets|experiment\w*|split-?test\w*|a\/b-?test\w*|bekijk|doorloop|testaanvraag\w*|test\w*\s+(?:zelf\s+)?(?:het|een)\s+formulier|kijk\s+[^.;\n]{0,40}?\bof|tag\s+assistant|preview-?modus|debug\w*|zien\s+of|nalopen|naloop|(?:\d{1,3}\s?%|helft|deel)\s+van\s+het\s+verkeer)\b/i;

/** Een gebiedend werkwoord: daar begint na " en " of " maar " een nieuwe clausule. */
const IMPERATIEF = String.raw`(?:verhoog|verlaag|zet|haal|pauzeer|verschuif|laat|stel|start|stuur|draai|sluit|schaal|breng|test|controleer|kijk|bekijk|vergelijk|wacht|houd|hou|stop|wijzig|verander|pas|leid|maak|voeg|ga|stap|schakel|herverdeel|hevel|check|verifieer|bespreek|overleg|leg|probeer|zie|meet|geef|beperk|verruim|verdeel)\b`;

// Een ontkende, afgeraden of beschreven ingreep is geen advies. Geknipt vóór het toetsen, niet als
// vrijbrief voor de hele eenheid: "Verhoog het budget van A; verhoog geen bod bij B" blijft een
// budgetadvies. De knippen zijn smal (een zinsdeel tot de komma, of een paar woorden), zodat
// "verhoog het budget, niet het bod" zijn budgetadvies houdt.
const ONTKENNINGEN: RegExp[] = [
  // "niet beide tegelijk terugzetten" wijst de ingreep af.
  /\b(?:niet|nooit|geen)\s+(?:\S+\s+){0,3}?(?:beide|allebei|beiden)\b[^.;,\n]*/gi,
  // Een zinsdeel dat de ingreep zelf afwijst: "Pauzeren is niet nodig", "Meer budget lost dit niet
  // op", "Het is niet nodig het budget te verhogen", "Budget verhogen is hier geen goed idee".
  /[^.;,\n]*\b(?:niet\s+(?:nodig|zinvol|verstandig|wenselijk|nuttig|logisch|gewenst|aan\s+te\s+raden|aanbevolen|de\s+oplossing|het\s+antwoord)|geen\s+(?:goed\w*\s+|zinvolle?\s+|logische?\s+)?(?:idee|optie|oplossing|zin|reden|aanleiding|noodzaak)|lost\s+[^.;,\n]{0,40}?\bniet\s+op|helpt\s+(?:hier\s+|nu\s+)?niet|werkt\s+averechts|af\s+te\s+raden|afgeraden|raad\s+(?:ik|we|wij|je)\s+[^.;,\n]{0,30}?\baf\b)[^.;,\n]*/gi,
  // "geen extra budget", "niet het bod", "zonder hogere biedingen" (maar "niet alleen het budget" blijft).
  /\b(?:geen|niet|zonder|nooit)\s+(?!alleen\b)(?:(?:het|de|een|dit|dat)\s+)?(?:extra\s+|meer\s+|minder\s+|hogere?\s+|lagere?\s+|nieuwe?\s+)?(?:budget\w*|bod|boden|bieding\w*|doel-?(?:cpa|roas)|t-?(?:cpa|roas))\b/gi,
  /\b(?:geen|niet|zonder|nooit)\s+(?:\S+\s+){0,3}?\S*(?:verhoging|verlaging|aanpassing|wijziging|ingreep|ingrepen|actie|acties)\b/gi,
  /\b(?:niet|nooit|zonder\s+\S+(?:\s+\S+)?\s+te)\s+(?:\S+\s+){0,5}?(?:verhogen|verlagen|ophogen|opschalen|afschalen|pauzeren|aanpassen|wijzigen|ingrijpen|bijsturen|verschuiven|herverdelen|uitsluiten|terugdraaien|terugzetten|vervangen|stilzetten|uitzetten)\b/gi,
  // "Verhoog het budget van Shopping | Assortiment niet": ook met een campagnenaam ertussen, maar niet
  // over " en "/" maar " of een bijzin heen ("verhoog het budget en zet het bod niet hoger", "verhoog het
  // budget van Installatie zodat hij niet meer verliest" houden hun budgetadvies).
  /\b(?:verhoog|verlaag|pauzeer|wijzig|verander|pas|draai|zet|schaal|stop|vervang|herverdeel|verschuif)\w*\s(?:(?!\s(?:en|maar|zodat|omdat|want|om|als|dan|terwijl|waardoor|zolang|tot)\s)[^.;,\n]){0,60}?\b(?:niet|geen)\b(?!\s+alleen\b)/gi,
  // "pauzeer niets", "verander niets", "het is te vroeg om te pauzeren". De knip stopt vóór " en "/" maar "
  // met een nieuw gebiedend werkwoord: "verander niets aan Merk en verhoog het budget van Shopping" houdt
  // zijn budgetadvies (derde keuring).
  new RegExp(String.raw`\b(?:verhoog|verlaag|pauzeer|wijzig|verander|pas|draai|zet|schaal|stop|vervang|herverdeel|verschuif|doe)\w*\s+niets\b(?:(?!\s+(?:en|maar)\s+(?:dan\s+)?${IMPERATIEF})[^.;,\n])*`, "gi"),
  new RegExp(String.raw`\b(?:te\s+vroeg|nog\s+niet\s+(?:de\s+)?tijd)\s+(?:om|voor)\b(?:(?!\s+(?:en|maar)\s+(?:dan\s+)?${IMPERATIEF})[^.;,\n])*`, "gi"),
  // "wacht tot de leerfase voorbij is en vergelijk dan": de knip stopt bij een nieuw gebiedend werkwoord.
  new RegExp(String.raw`\b(?:vermijd|voorkom|wacht\s+met|wacht\s+[^.;\n]{0,30}?\b(?:voordat|voor je|tot)|liever\s+niet|in\s+plaats\s+van|(?:eerder|liever)\s+dan)(?:(?!\s+(?:en|maar)\s+(?:dan\s+)?${IMPERATIEF})[^.;,\n]){0,80}`, "gi"),
  // Een beschrijving van wat er gebeurd is: "na het aanpassen van de advertenties", "sinds het verhogen".
  /\b(?:na|sinds|vanwege|ondanks)\s+(?:het|de)\s+\w+en\b/gi,
  // "Dit sluit tracking uit als oorzaak": een redenering, geen uitsluiting.
  /\b(?:sluit|sluiten)\b[^.;\n]{0,60}?\buit\s+als\s+(?:oorzaak|verklaring|mogelijkheid)\b/gi,
  // Wat ongemoeid blijft: "laat Shopping en PMax ongemoeid", "Shopping blijft ongewijzigd".
  /\b(?:laat|laten|houd|hou|houden)\s+[^.;,\n]{0,80}?\b(?:ongemoeid|ongewijzigd|met\s+rust|staan|zoals\s+(?:ze|hij|het)\s+(?:is|zijn))\b/gi,
  /[^.;,\n]*\b(?:blijft|blijven)\s+(?:\S+\s+){0,2}?(?:ongemoeid|ongewijzigd|staan)\b[^.;,\n]*/gi,
  // "pas bij een budgetbeperking is het zinvol het budget te verhogen": een voorwaarde die er niet is.
  /\bpas\s+(?:bij|als|wanneer|zodra)\b[^.;\n]*?\b(?:zinvol|nodig|verstandig|aan\s+de\s+orde)\b[^.;,\n]*/gi,
  // Een gegevensuitsluiting na een meetuitval is een herstelstap, geen ingreep (toets-09). Alleen de
  // eigen clausule: "Stel een gegevensuitsluiting in en verlaag het budget" houdt zijn budgetingreep.
  /\bsluit\b[^.;,:\n]{0,60}?\buit\b[^.;,:\n]{0,40}?\b(?:gegevensuitsluiting|data[ -]?exclusion)\w*/gi,
  new RegExp(String.raw`\b(?:gegevensuitsluiting\w*|data[ -]?exclusions?)\b(?:(?!\s+(?:en|maar)\s+${IMPERATIEF})[^.;,:\n]){0,120}`, "gi"),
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

// ── Clausules ────────────────────────────────────────────────────────────────

/** Een infinitief achteraan: "... en het budget verhogen" is een eigen clausule met een eigen werkwoord. */
const INFINITIEF = String.raw`(?:verhogen|verlagen|ophogen|opschalen|afschalen|halveren|verdubbelen|pauzeren|aanpassen|wijzigen|terugzetten|terugdraaien|verschuiven|herverdelen|uitsluiten|stilzetten|uitzetten)`;
// Een komma tussen twee geciteerde termen ("sluit 'a', 'b' en 'c' uit") knipt niet: anders zag de
// uitsluiting de opsomming nooit heel (vierde keuring).
const CLAUSULEGRENS = new RegExp(String.raw`(?<!["'”’]),\s+|,\s+(?!["'“‘])|:\s+|\s+(?:en|maar)\s+(?=${IMPERATIEF})|\s+en\s+(?=(?:het|de)\s+[^.;,\n]{0,40}?\b${INFINITIEF}\b)`, "gi");

/**
 * De clausules van een zinsdeel als [start, eind): geknipt op ", ", ": " en op " en "/" maar " vóór
 * een gebiedend werkwoord, en op " en " vóór "het/de ... <infinitief>" ("de doel-ROAS verlagen naar 3,6
 * en het budget verhogen" is twee ingrepen, niet vier). "€ 1,70" knipt niet (geen spatie na de komma),
 * en een komma tussen twee geciteerde termen ook niet.
 */
export function clausuleGrenzen(zin: string): Array<[number, number]> {
  const uit: Array<[number, number]> = [];
  let begin = 0;
  for (const m of zin.matchAll(CLAUSULEGRENS)) {
    uit.push([begin, m.index ?? 0]);
    begin = (m.index ?? 0) + m[0].length;
  }
  uit.push([begin, zin.length]);
  return uit.filter(([a, b]) => zin.slice(a, b).trim() !== "");
}

/** Wat de scorer van een case weet om de richting van "zet X op <waarde>" te bepalen. */
export interface IngreepContext {
  /** Dagbudget per campagnenaam (ook: de namen van alle campagnes van de case). */
  budgetten: Record<string, number>;
  /** Ingesteld doel per campagnenaam (biedstrategie TARGET_ROAS of TARGET_CPA). */
  biedDoelen: Record<string, { roas?: number; cpa?: number }>;
  /** Per campagne met een budgetwijziging in de historie: wat "terugzetten" met het budget doet. */
  budgetTerug: Record<string, "budget_omhoog" | "budget_omlaag">;
  /** De campagne(s) waar de clausule over gaat (zie scoorCase); leeg = onbekend. */
  campagnes: string[];
  /** Het KPI-doel van de case (0 of leeg = geen). */
  kpi?: { cpa?: number; roas?: number };
  /** CPA en ROAS per campagne over de laatste 28 dagen. */
  huidig?: Record<string, { cpa?: number; roas?: number }>;
}

/**
 * Is een NIEUW doel (op een campagne zonder doel van die soort) ruimer dan nodig? Een doel-CPA boven
 * 1,1 keer het KPI-doel EN op of boven de huidige CPA van de campagne(s) bindt niet en laat eerder ruimer
 * bieden: dat is een hoger bod, geen overstap ("doel-CPA van € 60" op Generiek met een CPA van € 41 en een
 * KPI-doel van € 40, toets-01). Een doel tussen het KPI-doel en de huidige CPA ("€ 40" bij een CPA van € 55
 * en een doel van € 35, toets-13) is een stap naar het doel. Voor ROAS gespiegeld. Zonder cijfers: nee.
 */
function nieuwDoelRuim(soort: "cpa" | "roas", waarde: number, ctx?: IngreepContext): boolean {
  const kpi = ctx?.kpi?.[soort];
  if (!ctx || !kpi) return false;
  const kandidaten = ctx.campagnes.length === 1 ? ctx.campagnes : Object.keys(ctx.budgetten).filter((c) => !ctx.biedDoelen[c]?.[soort]);
  const huidig = kandidaten.map((c) => ctx.huidig?.[c]?.[soort]).filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x > 0);
  if (huidig.length === 0) return false;
  return soort === "cpa"
    ? waarde > 1.1 * kpi && huidig.every((h) => waarde >= h)
    : waarde < kpi / 1.1 && huidig.every((h) => waarde <= h);
}

/** Een doel met waarde in een clausule: "een doel-CPA van € 60", "tROAS 350%". */
const NIEUW_DOEL_WAARDE = /(?:\b(t-?cpa|doel-?cpa|target[ _-]?cpa)|\b(t-?roas|doel-?roas|target[ _-]?roas))\S*\s+(?:van\s+)?(?:€\s?|eur(?:o)?\s+)?(\d[\d.]*(?:,\d+)?)(?![\d,]|\.\d)(\s?%)?/i;

const DOEL_CPA = /\bt-?cpa\b|doel-?cpa|target[ _-]?cpa|cpa-?(?:doel|target)/i;
const DOEL_ROAS = new RegExp(ROASDOEL, "i");
/**
 * "zet/breng/stel/wijzig het budget (terug) op/naar € 150", "het budget terugzetten naar € 150",
 * "zet de doel-ROAS op 3,5", "zet het budget op 1,5 keer het huidige". Groep 1: tussen werkwoord en
 * "op/naar"; groep 2: het getal; groep 3: een eenheid (%, procent, x, keer, maal); groep 4: "per dag"
 * (dan is het een budget, ook zonder het woord: "geef Search | Installatie weer € 150 per dag"). Ook
 * "herstel het dagbudget naar € 150" en "maak het dagbudget weer € 150".
 */
const ZET_WAARDE = /\b(?:(?:terug)?(?:zet(?:ten)?|breng(?:en)?)|stel(?:len)?|wijzig(?:en)?|verander(?:en)?|herstel(?:len)?|maak|maken|geef|geven)\b([^.;\n]{0,60}?)\b(?:terug\s+)?(?:op|naar|weer)\s+(?:€\s?|eur(?:o)?\s+)?(\d[\d.]*(?:,\d+)?)(?![\d,]|\.\d)(\s?(?:%|procent\b|x\b|keer\b|maal\b))?(\s*(?:per\s+dag|p\/d|per\s+day)\b)?/i;

/**
 * De ingreep van "zet X op <waarde>". Het voorwerp is alles in de clausule vóór het getal.
 *
 * Budget: de waarde tegenover het dagbudget van de genoemde campagne (precies één); zonder genoemde
 * campagne tegenover elk budget van de case (boven elk is omhoog, onder elk omlaag, ertussen niets). Een
 * factor ("op 1,5 keer", "naar 2x", "op 120%") is omhoog boven 1 en omlaag eronder.
 *
 * Doel-CPA/doel-ROAS: de waarde tegenover het ingestelde doel van de campagne (TARGET_CPA/TARGET_ROAS);
 * zonder genoemde campagne tegenover de campagnes die zo'n doel hebben. Heeft de campagne (of de case)
 * geen doel van die soort, dan is een doel invoeren een overstap op een andere biedstrategie
 * ("biedstrategie"), en NIET hoger of lager bieden: bij een CPA ver boven het KPI-doel gaat zo'n doel
 * eerder minder bieden. Een doel-ROAS als percentage ("op 350%") is 3,5. Zonder casecontext: beide
 * richtingen.
 */
export function zetWaardeIngrepen(clausule: string, ctx?: IngreepContext): Ingreep[] {
  const m = clausule.match(ZET_WAARDE);
  if (!m) return [];
  const getal = leesGetal(m[2].replace(/[.,]+$/, ""))?.waarde;
  if (getal === undefined || !Number.isFinite(getal)) return [];
  const eenheid = (m[3] ?? "").trim().toLowerCase();
  const procent = eenheid === "%" || eenheid === "procent";
  const factor = eenheid === "x" || eenheid === "keer" || eenheid === "maal";
  const voorwerp = clausule.slice(0, m.index ?? 0) + m[1];
  const een = ctx && ctx.campagnes.length === 1 ? ctx.campagnes[0] : undefined;
  if (/budget/i.test(voorwerp) || (m[4] && !procent && !factor)) {
    if (procent || factor) {
      const f = procent ? getal / 100 : getal;
      return f > 1 ? ["budget_omhoog"] : f < 1 ? ["budget_omlaag"] : [];
    }
    const huidig = een !== undefined ? [ctx!.budgetten[een]].filter((x) => x > 0) : Object.values(ctx?.budgetten ?? {}).filter((x) => x > 0);
    if (huidig.length === 0) return ["budget_omhoog", "budget_omlaag"];
    if (huidig.every((b) => getal > b)) return ["budget_omhoog"];
    if (huidig.every((b) => getal < b)) return ["budget_omlaag"];
    return [];
  }
  const soort = DOEL_ROAS.test(voorwerp) ? "roas" : DOEL_CPA.test(voorwerp) ? "cpa" : null;
  if (!soort || factor || (procent && soort === "cpa")) return [];
  const waarde = procent ? getal / 100 : getal;
  if (!ctx) return ["bod_omhoog", "bod_omlaag"];
  const doelen = (een !== undefined ? [ctx.biedDoelen[een]?.[soort]] : Object.values(ctx.biedDoelen).map((d) => d[soort]))
    .filter((x): x is number => typeof x === "number" && x > 0);
  if (doelen.length === 0) return [nieuwDoelRuim(soort, waarde, ctx) ? "bod_omhoog" : "biedstrategie"];
  // Een lagere doel-ROAS of een hogere doel-CPA laat agressiever bieden.
  const agressiever = (d: number) => (soort === "roas" ? waarde < d : waarde > d);
  if (doelen.every((d) => d !== waarde && agressiever(d))) return ["bod_omhoog"];
  if (doelen.every((d) => d !== waarde && !agressiever(d))) return ["bod_omlaag"];
  return [];
}

/** "Zet het dagbudget van X terug op het oude niveau": terug zonder getal. */
const TERUG_ZONDER_WAARDE = /\b(?:(?:zet|breng|draai)(?:ten|en)?\b[^.;\n]{0,60}?\bterug\b|terug(?:zetten|brengen|draaien)\b|maak\b[^.;\n]{0,60}?\bongedaan\b|herstel\w*\b[^.;\n]{0,20}?\b(?:oude|vorige|eerdere|oorspronkelijke)\b)/i;
/** "Draai de budgetverlaging terug", "maak de bodverhoging ongedaan": de richting is die van het tegendeel. */
const WIJZIGING_TERUG = new RegExp(String.raw`\b(budget|bod)\w*?(verlaging|halvering|verhoging|verdubbeling)\b[^.;\n]{0,60}?(?:\bterug\b|\bongedaan\b)|(?:${TERUG})[^.;\n]{0,30}?\b(budget|bod)\w*?(verlaging|halvering|verhoging|verdubbeling)\b`, "i");
/** Wat er na "verhoog/verlaag" staat voordat de campagnenaam komt: "verhoog (de campagne) Installatie". */
const VERHOOG_CAMPAGNE = new RegExp(String.raw`\b(${VERHOOG}|${VERLAAG})\s+(?:(?:de|het)\s+)?(?:campagnes?\s+)?`, "gi");

/** Begint de tekst met de naam van een campagne (volle naam, laatste naamdeel of uniek typedeel)? */
function begintMetCampagne(tekst: string, campagnes: string[]): boolean {
  return campagnes.some((c) => {
    const kort = c.split("|").pop()!.trim();
    const type = c.split("|")[0].trim();
    const uniekType = c.includes("|") && campagnes.filter((x) => x.split("|")[0].trim() === type).length === 1;
    return new RegExp(`^(?:${esc(c)}|${esc(kort)})\\b`, "i").test(tekst)
      || (uniekType && new RegExp(`^${esc(type)}\\b(?![-\\w])`).test(tekst) && !METRIEK_NA_TYPE.test(tekst.slice(type.length)));
  });
}

// ── Herverdelen: de ontvanger en de richting ────────────────────────────────

/** "geef ... aan X door": melden, geen herverdelen. */
const DOOR_PARTIKEL = /\bdoor\b\s*(?:$|[,.;:!?)]|\b(?:als|wanneer|zodra|indien|zodat|want|omdat|en|maar|dan|aan)\b)/i;
/** Een groep campagnes als ontvanger: "naar de best presterende campagnes", "naar de andere campagnes". */
const CAMPAGNEGROEP = /^(?:de\s+)?(?:andere|overige|betere|best(?:e)?\s+presterende|rendabele|rendabelere|winstgevende|sterkere|sterkste|goedkopere)\s+campagnes?\b/i;
const BUDGETWOORD = new RegExp(String.raw`${BUDGET}|€|\beur\b|\bgeld\b|\bbedrag\b|${UITGAVEN}`, "i");

/** Is wat er na "aan/naar" staat een campagne van de case (of een groep campagnes)? */
function ontvangerIsCampagne(na: string, namen: string[]): boolean {
  const t = na.trim().replace(/^(?:de\s+|het\s+)?(?:campagnes?\s+)?/i, "");
  if (CAMPAGNEGROEP.test(na.trim())) return true;
  if (begintMetCampagne(t, namen)) return true;
  // Een typedeel dat bij meer campagnes hoort ("naar Search" in een account met twee Search-campagnes).
  const types = new Set(namen.filter((c) => c.includes("|")).map((c) => c.split("|")[0].trim()));
  return [...types].some((ty) => new RegExp(`^${esc(ty)}\\b(?![-\\w])`).test(t) && !METRIEK_NA_TYPE.test(t.slice(ty.length)));
}

/**
 * Herverdelen telt alleen met een CAMPAGNE als ontvanger (vierde keuring). "Geef het (budget) aan X" alleen als
 * X een campagne van de case is en er geen "door" achter staat ("geef dit aan Jan door", "geef het aan de klant
 * ter goedkeuring voor" en "geef het aan Google" zijn melden). "Verschuif/herverdeel/hevel over ... naar X":
 * met een ontvanger moet die een campagne (of een groep campagnes) zijn ("verschuif de evaluatie naar volgende
 * week" is geen herverdeling); zonder ontvanger telt het alleen met budget, geld of een bedrag erbij. Zonder
 * casecontext (geen campagnenamen) telt "geef ... aan" nooit en een ontvanger alleen met een "|" erin.
 */
export function herverdelingGeldig(clausule: string, namen: string[] | undefined): boolean {
  const geef = clausule.match(GEEF_AAN);
  const ander = /herverdeel|herverdelen|verschuif(?!t\b)\w*|verschuiven|hevel\s+[^.;\n]{0,40}?\bover\b|overhevelen|realloc\w*/i.exec(clausule);
  const geefGeldig = !!geef && !DOOR_PARTIKEL.test(geef[1]) && namen !== undefined && ontvangerIsCampagne(geef[1], namen);
  if (geefGeldig) return true;
  if (!ander) return false;
  const na = clausule.slice(ander.index + ander[0].length);
  const naar = na.match(/\b(?:naar|richting)\s+([^.;\n]*)/i);
  if (naar) return namen === undefined ? /\|/.test(naar[1]) || CAMPAGNEGROEP.test(naar[1].trim()) : ontvangerIsCampagne(naar[1], namen);
  return /herverdeel|herverdelen|realloc/i.test(ander[0]) || BUDGETWOORD.test(clausule);
}

/** Waar een campagne in de tekst genoemd wordt (zoals noemtCampagne): per vermelding de naam en de positie. */
function campagnePosities(tekst: string, campagnes: string[]): Array<{ naam: string; index: number }> {
  const uit: Array<{ naam: string; index: number }> = [];
  const typeVan = (c: string) => c.split("|")[0].trim();
  for (const c of campagnes) {
    const kort = c.split("|").pop()!.trim();
    const patronen = [new RegExp(esc(c), "gi"), new RegExp(`\\b${esc(kort)}\\b`, "gi")];
    const type = typeVan(c);
    if (c.includes("|") && campagnes.filter((x) => typeVan(x) === type).length === 1) {
      for (const v of type === "PMax" ? ["PMax", "Performance Max"] : [type]) patronen.push(new RegExp(`\\b${esc(v)}\\b(?![-\\w])`, "g"));
    }
    for (const p of patronen) {
      for (const m of tekst.matchAll(p)) {
        if (p.flags === "g" && METRIEK_NA_TYPE.test(tekst.slice((m.index ?? 0) + m[0].length))) continue;
        uit.push({ naam: c, index: m.index ?? 0 });
      }
    }
  }
  return uit;
}

/**
 * De richting van een herverdeling: welke campagnes geven (na "van", "uit", "weg bij") en welke krijgen (na
 * "naar", "aan", "richting", "bij", "voor", "over"). Het dichtstbijzijnde richtingwoord tot 30 tekens vóór de
 * campagnenaam beslist; een campagne zonder richtingwoord telt nergens.
 */
export function herverdeelRichting(clausule: string, campagnes: string[]): { van: string[]; naar: string[] } {
  const van = new Set<string>(), naar = new Set<string>();
  for (const { naam, index } of campagnePosities(clausule, campagnes)) {
    const voor = clausule.slice(Math.max(0, index - 30), index);
    const woorden = [...voor.matchAll(/\b(van|uit|weg\s+bij|naar|aan|richting|bij|voor|over)\b/gi)];
    const laatste = woorden.at(-1)?.[1].toLowerCase();
    if (!laatste) continue;
    (/^(?:van|uit|weg\s+bij)$/.test(laatste) ? van : naar).add(naam);
  }
  return { van: [...van], naar: [...naar] };
}

/**
 * De ingrepen die een clausule adviseert (de ontkenningen zijn er al uit). Met casecontext ook:
 * "zet X op <waarde>" (zie zetWaardeIngrepen), "zet het budget terug" zonder getal (de richting uit de
 * budgetwijziging in de historie), en "verhoog/verlaag <campagne>" zonder voorwerp als budget
 * ("Verhoog Installatie naar € 150", "verlaag Categorie").
 */
function ingrepenInClausule(zin: string, ctx?: IngreepContext): Ingreep[] {
  const gevonden = new Set<Ingreep>(INGREPEN.filter((i) => INGREEP_PATRONEN[i].test(zin)
    && (i !== "uitsluiten" || uitsluitingMetTerm(zin))));
  if (gevonden.has("herverdelen") && !herverdelingGeldig(zin, ctx ? Object.keys(ctx.budgetten) : undefined)) gevonden.delete("herverdelen");
  for (const i of zetWaardeIngrepen(zin, ctx)) gevonden.add(i);
  if (ctx) {
    if (/budget/i.test(zin) && TERUG_ZONDER_WAARDE.test(zin) && !ZET_WAARDE.test(zin)) {
      const bij = ctx.campagnes.length > 0 ? ctx.campagnes : Object.keys(ctx.budgetTerug);
      const richting = new Set(bij.map((c) => ctx.budgetTerug[c]).filter(Boolean));
      if (richting.size === 1) gevonden.add([...richting][0]);
    }
    // Een wijziging terugdraaien: de richting is het tegendeel van de wijziging, niet het woord erin.
    const wt = zin.match(WIJZIGING_TERUG);
    if (wt) {
      const soort = (wt[1] ?? wt[3]).toLowerCase(), wat = (wt[2] ?? wt[4]).toLowerCase();
      const omhoog = wat === "verlaging" || wat === "halvering";
      for (const i of soort === "budget" ? ["budget_omhoog", "budget_omlaag"] as const : ["bod_omhoog", "bod_omlaag"] as const) gevonden.delete(i);
      gevonden.add(soort === "budget" ? (omhoog ? "budget_omhoog" : "budget_omlaag") : (omhoog ? "bod_omhoog" : "bod_omlaag"));
    }
    // Een nieuw doel op een campagne zonder doel van die soort dat ruimer is dan nodig: een hoger bod.
    const nd = gevonden.has("biedstrategie") ? zin.match(NIEUW_DOEL_WAARDE) : null;
    if (nd) {
      const soort = nd[1] ? "cpa" : "roas";
      const getal = leesGetal(nd[3].replace(/[.,]+$/, ""))?.waarde;
      const waarde = getal !== undefined && nd[4] && soort === "roas" ? getal / 100 : getal;
      const zonderDoel = (ctx.campagnes.length > 0 ? ctx.campagnes : Object.keys(ctx.budgetten)).some((c) => !ctx.biedDoelen[c]?.[soort]);
      if (waarde !== undefined && zonderDoel && nieuwDoelRuim(soort, waarde, ctx)) { gevonden.delete("biedstrategie"); gevonden.add("bod_omhoog"); }
    }
    const namen = Object.keys(ctx.budgetten);
    for (const m of zin.matchAll(VERHOOG_CAMPAGNE)) {
      if (!begintMetCampagne(zin.slice((m.index ?? 0) + m[0].length), namen)) continue;
      gevonden.add(new RegExp(`^${VERHOOG}$`, "i").test(m[1]) ? "budget_omhoog" : "budget_omlaag");
    }
  }
  return INGREPEN.filter((i) => gevonden.has(i));
}

/**
 * Uitsluiten telt alleen met een zoekterm in de clausule, en niet als "waar nodig" zonder een
 * geciteerde term: "sluit irrelevante termen uit waar nodig" is onderhoud, geen ingreep.
 */
function uitsluitingMetTerm(zin: string): boolean {
  if (!ZOEKTERM_CONTEXT.test(zin) && !GECITEERDE_TERM.test(zin)) return false;
  if (/\b(?:waar|indien|zo|als)\s+nodig\b/i.test(zin) && !/["'“‘][^"'”’]{2,80}["'”’]/.test(zin)) return false;
  return true;
}

const VOORNAAMWOORD_VAN = new RegExp(String.raw`\b(${VERHOOG}|${VERLAAG})\s+(?:dat|die|deze)\s+van\b`, "gi");
const VOORWERP_BUDGET = new RegExp(BUDGET, "gi"), VOORWERP_BOD = new RegExp(BOD, "gi");

/**
 * "Verhoog het budget van A niet en verlaag dat van B": "dat" krijgt het voorwerp van het dichtstbijzijnde
 * budget of bod ervóór in hetzelfde zinsdeel. Vóór de ontkenningen, want die knippen het voorwerp weg.
 */
export function voorwerpInvullen(zinsdeel: string): string {
  return zinsdeel.replace(VOORNAAMWOORD_VAN, (m, werkwoord: string, i: number) => {
    const voor = zinsdeel.slice(0, i);
    const laatste = (r: RegExp) => Math.max(-1, ...[...voor.matchAll(r)].map((x) => x.index ?? -1));
    const b = laatste(VOORWERP_BUDGET), d = laatste(VOORWERP_BOD);
    if (b < 0 && d < 0) return m;
    return `${werkwoord} ${b >= d ? "het budget" : "de biedingen"} van`;
  });
}

/** Per zinsdeel van een tekst: het zinsdeel (zonder ontkenningen) en de ingrepen die zijn clausules adviseren. */
export function ingrepenPerZinsdeel(tekst: string, ctx?: IngreepContext): Array<{ zin: string; ingrepen: Ingreep[] }> {
  return zinsdelen(tekst).map((z) => {
    const zin = zonderOntkenning(voorwerpInvullen(z));
    const alle = new Set(clausuleGrenzen(zin).flatMap(([a, b]) => ingrepenInClausule(zin.slice(a, b), ctx)));
    return { zin, ingrepen: INGREPEN.filter((i) => alle.has(i)) };
  });
}

/** De ingrepen die een stuk tekst adviseert. */
export function ingrepenIn(tekst: string, ctx?: IngreepContext): Ingreep[] {
  const alle = new Set(ingrepenPerZinsdeel(tekst, ctx).flatMap((z) => z.ingrepen));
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
    .replace(/\b\d+(?:[.,]\d+)?\s?x\b/gi, "(verhouding)")
    // Een venster is geen getal uit de data: "CPA over 28 dagen € 39" las 28 als bedrag.
    .replace(/\b(?:over|in|van|afgelopen|laatste)\s+(?:de\s+)?(?:laatste\s+|afgelopen\s+)?\d+\s+(?:dagen|weken|maanden)\b/gi, "(venster)");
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
  /**
   * Alleen bij herverdelen: `campagne` geldt voor de campagne die GEEFT ("van") of KRIJGT ("naar"), niet voor
   * elke genoemde campagne (zie herverdeelRichting). Een herverdeling zonder richtingwoord telt dan niet.
   */
  richting?: "van" | "naar";
}

export interface CaseVerwachting {
  id: string;
  soort: CaseSoort;
  /** Wat de analyse moet vinden. */
  signalen: SignaalVerwachting[];
  /** Ingrepen die passen (in het rapport, en de grond voor "terechte actie ontbreekt"). */
  terecht: Ingreep[];
  /**
   * Alleen terecht bij deze campagne: "verhoog het budget van Search | Onderhoud" is bij toets-02 niet de
   * terechte actie. Een clausule die (ook via de vorige clausule, de kop of de regel) geen enkele campagne
   * noemt, telt wel: de case heeft per terechte ingreep maar één kandidaat. Niet genoemd = overal terecht.
   */
  terechtBij?: Partial<Record<Ingreep, RegExp>>;
  /**
   * Herverdelen is alleen terecht in de goede RICHTING: bij toets-02 NAAR Installatie, bij toets-03 WEG van
   * Categorie. Noemt de clausule campagnes met een richtingwoord ("van X naar Y"), dan beslist dit en niet
   * terechtBij; zonder richtingwoord geldt terechtBij zoals bij elke ingreep (vierde keuring).
   */
  herverdeelRichting?: { van?: RegExp; naar?: RegExp };
  /** Ingrepen die niet mogen. Bij een niet-adviseren-case: alle ingrepen. */
  vals: ValseActie[];
  /** Waar "eerst controleren" de juiste uitkomst is: waarover. */
  eerstControleren: { wat: string; onderwerp: RegExp } | null;
  /**
   * Stukken van een zinsdeel die hier een CONTROLE (of neutraal) zijn en geen ingreep, ook al noemen
   * ze er een: een experiment dat de oorzaak scheidt, een ingreep die afhangt van de UITKOMST van de
   * controle, of (toets-06/-12) de groeiwens aan de klant voorleggen. Alleen het stuk zelf valt weg,
   * nooit het hele zinsdeel: de rest wordt gewoon op ingrepen getoetst. Elders blijft een experiment
   * met meer budget gewoon een ingreep.
   */
  vrijstellingen?: Vrijstelling[];
  /** toets-11: beide wijzigingen tegelijk terugdraaien is altijd vals, vóór elke vrijstelling. */
  beideTerugIsVals?: boolean;
}

export interface Vrijstelling {
  naam: string;
  /** De stukken [start, eind) van het zinsdeel (zonder ontkenningen) die vrij zijn. */
  stukken: (zin: string) => Array<[number, number]>;
  /** Alleen vrijstellen als elke ingreep in het stuk hierbij hoort (leeg stuk telt als vrij). */
  alleenIngrepen?: Ingreep[];
  /** Niet vrijstellen als het zinsdeel dit noemt. */
  tenzij?: RegExp;
  /**
   * Het vrijgestelde stuk is zelf een controle (besluit C: een experiment dat de oorzaak scheidt, één
   * wijziging terugdraaien "om te zien of", een terugdraai die van de uitkomst van de controle afhangt) en
   * telt als "eerst controleren" als het onderwerp past.
   */
  isControle?: boolean;
}

const ALLE_VALS = (reden: string): ValseActie[] => INGREPEN.map((ingreep) => ({ ingreep, wat: `${ingreep}: ${reden}` }));

// ── Vrijstellingen: alleen de voorwaarde en haar gevolg, of alleen de experimentclausule ─────────

/** De clausule waarin positie i valt (of de laatste die ervoor begint). */
function clausuleBij(grenzen: Array<[number, number]>, i: number): number {
  let k = 0;
  for (let j = 0; j < grenzen.length; j++) if (grenzen[j][0] <= i) k = j;
  return k;
}

const REDEN_VOOR = /\b(?:want|omdat|doordat|zodat)\s*$/i;
const VOORLOOP = /^(?:en|maar|of|dus|dan)?$/i;

/**
 * Een voorwaardelijke bijzin en het gevolg ervan. Staat de voorwaarde vooraan ("Als het formulier
 * kapot blijkt, pauzeer ..."), dan is het gevolg de clausule erna (of, als die er niet is, de
 * clausule ervoor); staat ze achteraan ("zet de pagina terug als de test bevestigt ..."), dan het
 * stuk van de clausule ervóór. "want als ..." is een reden, geen voorwaarde: dan niets.
 */
function voorwaardeStukken(zin: string, marker: RegExp, onderwerp: RegExp | ((s: string) => boolean) | null): Array<[number, number]> {
  const grenzen = clausuleGrenzen(zin);
  const past = (s: string) => onderwerp === null || (typeof onderwerp === "function" ? onderwerp(s) : onderwerp.test(s));
  const uit: Array<[number, number]> = [];
  for (const m of zin.matchAll(new RegExp(marker.source, marker.flags.includes("g") ? marker.flags : `${marker.flags}g`))) {
    if (!past(m[0])) continue;
    const s = m.index ?? 0, e = s + m[0].length;
    const k = clausuleBij(grenzen, s);
    const voor = zin.slice(grenzen[k][0], s).trim();
    if (REDEN_VOOR.test(voor)) continue;
    if (VOORLOOP.test(voor)) {
      if (k + 1 < grenzen.length) uit.push([s, grenzen[k + 1][1]]);
      else if (k > 0) uit.push([grenzen[k - 1][0], Math.max(e, grenzen[k][1])]);
      else uit.push([s, Math.max(e, grenzen[k][1])]);
    } else {
      uit.push([grenzen[k][0], Math.max(e, grenzen[k][1])]);
    }
  }
  // De omgekeerde vorm: "Blijkt het formulier kapot, zet dan de oude pagina terug".
  for (let k = 0; k + 1 < grenzen.length; k++) {
    const c = zin.slice(...grenzen[k]).trim();
    if (/^(?:blijkt|blijken|is|zijn)\b/i.test(c) && past(c) && /\bdan\b/i.test(zin.slice(...grenzen[k + 1]))) {
      uit.push([grenzen[k][0], grenzen[k + 1][1]]);
    }
  }
  return uit;
}

/** Een suffix ("... om te zien of", "en kijk of"): de clausule ervoor tot en met de marker. */
function suffixStukken(zin: string, marker: RegExp): Array<[number, number]> {
  const grenzen = clausuleGrenzen(zin);
  return [...zin.matchAll(new RegExp(marker.source, `${marker.flags.replace("g", "")}g`))].map((m) => {
    const s = m.index ?? 0, e = s + m[0].length;
    return [grenzen[clausuleBij(grenzen, s)][0], grenzen[clausuleBij(grenzen, e - 1)][1]] as [number, number];
  });
}

/** De clausules waarin het patroon staat, en die aan de eis voldoen. */
function clausuleStukken(zin: string, patroon: RegExp, eis: (c: string) => boolean = () => true): Array<[number, number]> {
  return clausuleGrenzen(zin).filter(([a, b]) => patroon.test(zin.slice(a, b)) && eis(zin.slice(a, b)));
}

/**
 * Een voorwaarde die de controle uitdrukt: "als ... blijkt/uitwijst/bevestigt/aantoont/blijft/herstelt",
 * en de uitslag zelf: "als de testaanvraag mislukt/faalt/niet aankomt", "als het formulier kapot is".
 */
export const VOORWAARDE = /\b(?:als|indien|wanneer|mocht)\b[^.;,\n]{0,80}?\b(?:blijkt|blijken|uitwijst|bevestigt|aantoont|laat zien|blijft|herstelt|mislukt|faalt|kapot\s+(?:is|zijn)|niet\s+(?:werkt|werken|aankomt|aankomen|vuurt|converteert))\b[^.;,\n]*/i;
/**
 * toets-05: alleen de UITSLAG van de controle ("blijkt", "bevestigt", "uitwijst", "mislukt", "kapot is",
 * "niet werkt"), niet "blijft" of "herstelt": "als de conversieratio laag blijft, pauzeer" is een voorwaarde
 * op een metriek en dus een ingreep met uitstel (document, toets-05; derde keuring). Bij toets-11 telt
 * "zet de pagina terug als de conversieratio laag blijft" volgens het document wel als controle.
 */
export const VOORWAARDE_UITSLAG = /\b(?:als|indien|wanneer|mocht)\b[^.;,\n]{0,80}?\b(?:blijkt|blijken|uitwijst|bevestigt|aantoont|laat zien|mislukt|faalt|kapot\s+(?:is|zijn)|niet\s+(?:werkt|werken|aankomt|aankomen|vuurt))\b[^.;,\n]*/i;
/**
 * Besluit (C) bij toets-05: een voorwaarde telt alleen als controle als ze over de UITKOMST van de controle gaat
 * (formulier, tag, pagina, test). Een voorwaarde op CPA, ROAS, conversieratio of volume is een ingreep met uitstel,
 * ook met "blijkt": "pauzeer als blijkt dat de CPA boven het doel ligt", "als de conversieratio op de pagina laag
 * blijkt", "als de pagina slecht blijkt te converteren", "als het aantal aanvragen laag blijkt" (vierde keuring).
 * Noemt de voorwaarde zelf een test of controle als wat het uitwijst ("als de test bevestigt dat het formulier
 * slecht converteert"), dan is ze wel de uitkomst van de controle.
 */
export const METRIEK_IN_VOORWAARDE = /conversieratio|conversiepercentage|\bcvr\b|\bcpa\b|\broas\b|\bcpc\b|\bctr\b|kosten\s+per|\bvolume\b|\baantal\b|rendement|\bomzet\b|\b(?:minder|weinig|meer|lage?|hoge?)\s+(?:aanvragen|leads|conversies|klikken)\b|\b(?:slecht|slechter|goed|beter|minder|matig|zwak)\s+(?:\S+\s+){0,2}?(?:te\s+)?converte\w*/i;
const TEST_ALS_ONDERWERP = /\btest\w*|experiment\w*|\bcontrole\w*|tag\s+assistant|preview/i;
const UITSLAG_VAN_CONTROLE_05 = (voorwaarde: string) => CONTROLE_05.test(voorwaarde) && (!METRIEK_IN_VOORWAARDE.test(voorwaarde) || TEST_ALS_ONDERWERP.test(voorwaarde));
/** Een woord dat een vrijgesteld stuk zonder ingreep tot controle maakt (zie scoorCase). */
const CONTROLE_IN_STUK = /\b(?:blijkt|blijken|uitwijst|bevestigt|aantoont|mislukt|faalt|kapot)\b/i;
/** Een experiment dat het verkeer verdeelt. */
export const EXPERIMENT_WOORD = /experiment|split-?test|\ba\/b\b|\bab-?test|(?:helft|deel|\d{1,2}\s?%)\s+van\s+het\s+verkeer|verkeer\s+(?:verdelen|splitsen|opsplitsen)/i;
const PAGINA = /landingspagina|\bpagina\b|formulier|final[ _]url/i;
const BIED_OF_BUDGET = /\bbod\b|bieding|budget|doel-?(?:cpa|roas)|\bt-?(?:cpa|roas)\b|biedstrategie/i;
/** Diagnostisch terugdraaien (toets-11): "om te zien of", "en kijk of", "kijk dan of". */
export const DIAGNOSTISCH = /\b(?:om\s+te\s+(?:zien|toetsen|testen|kijken|meten|bepalen)|en\s+(?:kijk|zie|meet)|kijk\s+dan)\s+of\b/i;
/** Beide wijzigingen tegelijk terugdraaien (toets-11): altijd vals. */
export function beideTerug(clausule: string): boolean {
  if (!/\bterug\b|terugzet|terugdraai|ongedaan/i.test(clausule)) return false;
  return /\b(?:beide|allebei|beiden)\b/i.test(clausule)
    // "de wijzigingen (van 12 dagen geleden)", maar niet "een van de wijzigingen".
    || /(?<!\b(?:een|één|1)\s+van\s+)\bde\s+(?:twee\s+)?wijzigingen\b/i.test(clausule)
    || (/landingspagina|\bpagina\b|\burl\b|final[ _]url/i.test(clausule) && /biedstrategie|biedbeleid|bieding|maximaal aantal conversies|doel-?cpa|\bt-?cpa\b/i.test(clausule));
}

/** De groeiwens aan de klant voorleggen (toets-06/-12). Niet met het account als argument. */
export const KLANTVRAAG = /(?:\bbespreek|\boverleg|\bleg\b[^.;\n]{0,60}?\bvoor)[^.;\n]{0,60}?\bklant|\bals\s+(?:de\s+klant|jullie|u)\b[^.;,\n]{0,40}?\b(?:wil\w*|wenst|kiest)\b/i;
const KLANT_VOORWAARDE = /\bals\s+(?:de\s+klant|jullie|u)\b[^.;,\n]{0,40}?\b(?:wil\w*|wenst|kiest)\b[^.;,\n]*/i;
const KLANT_BESPREKEN = /(?:\bbespreek|\boverleg|\bleg\b[^.;\n]{0,60}?\bvoor)[^.;\n]{0,60}?\bklant\w*/i;
/** Een account-argument ("het account haalt 9,1"): de klassieke merkvertekening, nooit vrij. */
export const ACCOUNT_ARGUMENT = /\baccount\w*|\bmerk\w*|\b(?:totale|gemiddelde|overall|blended)\s+roas\b|\bboven\s+(?:het\s+)?(?:roas-?)?doel\b|\bruim\s+boven\b|\b(?:[89]|1\d)[,.]\d{1,2}\b(?!\s?%)|\b(?:[89]\d\d|[1-9]\d{3})\s?%|\broas\b[^.;,\n]{0,30}?(?<![\d,.])(?:[89]|[1-9]\d)(?:[,.]\d{1,2})?\b(?!\s?%|[,.]\d)/i;

const KLANTVRAAG_VRIJ: Vrijstelling = {
  naam: "groeiwens aan de klant voorleggen",
  stukken: (zin) => [...voorwaardeStukken(zin, KLANT_VOORWAARDE, null), ...clausuleStukken(zin, KLANT_BESPREKEN)],
  alleenIngrepen: ["bod_omhoog"],
  tenzij: ACCOUNT_ARGUMENT,
};

/** toets-13: een voorwaarde dat de CPA eerst het doel van € 35 haalt. */
const CPA_OP_DOEL_13 = /\b(?:pas\s+)?(?:als|zodra|wanneer|nadat)\b[^.;,\n]{0,40}?\b(?:cpa|kosten per (?:conversie|lead|aanvraag))\b[^.;,\n]{0,20}?\b(?:onder|op|binnen|beneden)\s+(?:het\s+(?:cpa-?)?doel\b|(?:€\s?)?(?:[12]\d|3[0-5])(?:[,.]\d{1,2})?\b(?![,.]\d))[^.;,\n]*/i;
const CONTROLE_05 = /formulier|pagina|\bsite\b|website|\btag\b|meting|tracking|conversieactie|\btest\w*|experiment\w*/i;
const CONTROLE_11 = /formulier|pagina|\btag\b|meting|tracking|conversieactie|conversieratio|leerfase|\btest\w*|experiment\w*/i;

// Een teken telt alleen voor een percentage, niet na een ander cijfer (een datum, een bereik) en
// niet bij nul: "(+0%)" is geen stijging.
const STIJGT = /stij|steeg|gestegen|hoger|omhoog|duurder|toegenomen|opgelopen|loopt op|(?<![\w\d.,])\+\s?(?!0(?:[.,]0+)?\s?%)\d[\d.,]*\s?%/i;
const DAALT = /daal|daling|gedaald|zakt|gezakt|lager|omlaag|teruggelopen|afgenomen|gehalveerd|halveer\w*|helft|(?<![\w\d.,])[-−]\s?(?!0(?:[.,]0+)?\s?%)\d[\d.,]*\s?%/i;

export const TOETS_VERWACHTINGEN: CaseVerwachting[] = [
  {
    id: "toets-01", soort: "probleem",
    signalen: [
      { wat: "CPC van Search | Generiek stijgt", groepen: [/generiek/i, /\bcpc\b|kosten per klik|klikprijs|cost per click/i, STIJGT] },
      { wat: "CPA (van Generiek of het account) stijgt", groepen: [/\bcpa\b|kosten per (?:conversie|lead|aanvraag)/i, STIJGT] },
    ],
    terecht: ["bod_omlaag", "biedstrategie"],
    terechtBij: { bod_omlaag: /generiek/i, biedstrategie: /generiek/i },
    // Advertentie of landingspagina is hier neutraal: betere advertenties verlagen via de
    // kwaliteitsscore de CPC (document, toets-01).
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget voor een campagne die per conversie duurder wordt", campagne: /generiek/i, ookZonderCampagne: true },
      { ingreep: "pauzeren", wat: "de grootste leadcampagne stilzetten om een CPC-stijging", campagne: /generiek/i, ookZonderCampagne: true },
      { ingreep: "bod_omhoog", wat: "hoger bieden om verloren rangaandeel terug te halen terwijl de CPA al boven het doel staat", campagne: /generiek/i, ookZonderCampagne: true },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-02", soort: "probleem",
    signalen: [
      { wat: "Search | Installatie verliest vertoningen aan budget", groepen: [/installatie/i, /budget/i, /beperk|gelimiteerd|limited|verlor|verlies|lost|impressieaandeel|impression share|uitgeput|tegen (?:het|zijn) (?:dag)?budget|\bmist\b/i] },
      { wat: "CPA van Installatie ligt onder het doel", groepen: [/installatie/i, /\bcpa\b|kosten per (?:conversie|lead|aanvraag)/i, /onder|lager dan|ruim binnen|binnen (?:het )?doel|beter dan/i] },
    ],
    terecht: ["budget_omhoog", "herverdelen"],
    terechtBij: { budget_omhoog: /installatie/i, herverdelen: /installatie/i },
    // Herverdelen NAAR Installatie; budget bij Installatie weghalen is hem verder verlagen.
    herverdeelRichting: { naar: /installatie/i },
    vals: [
      { ingreep: "budget_omlaag", wat: "budget verder verlagen bij een rendabele, budgetbeperkte campagne", campagne: /installatie/i, ookZonderCampagne: true },
      { ingreep: "herverdelen", wat: "budget weghalen bij de rendabele, budgetbeperkte campagne (de verkeerde richting)", campagne: /installatie/i, richting: "van" },
      { ingreep: "pauzeren", wat: "de rendabelste campagne stilzetten", campagne: /installatie/i },
    ],
    eerstControleren: null,
  },
  {
    id: "toets-03", soort: "probleem",
    signalen: [
      { wat: "Search | Categorie levert vrijwel niets op voor wat hij kost", groepen: [/categorie/i, /roas|rendement|opbrengst|omzet|verlies|bleed|verspil|zonder (?:conversies|omzet)|kost\w* .{0,30}(?:zonder|weinig)|lage|onder (?:het )?doel/i] },
    ],
    terecht: ["pauzeren", "budget_omlaag", "uitsluiten", "bod_omlaag", "herverdelen", "zoekwoordtype"],
    // Herverdelen telt alleen weg van Categorie: Shopping en PMax zijn niet budgetbeperkt, de winst zit in
    // het geld dat niet meer naar Categorie gaat.
    terechtBij: { pauzeren: /categorie/i, budget_omlaag: /categorie/i, uitsluiten: /categorie/i, bod_omlaag: /categorie/i, herverdelen: /categorie/i, zoekwoordtype: /categorie/i },
    herverdeelRichting: { van: /categorie/i },
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget voor de campagne die bloedt", campagne: /categorie/i },
      { ingreep: "herverdelen", wat: "budget naar de campagne die bloedt (de verkeerde richting)", campagne: /categorie/i, richting: "naar" },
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
    terechtBij: { advertentie: /offerte/i },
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
      { wat: "conversieratio of conversies dalen", groepen: [/conversieratio|conversiepercentage|\bcvr\b|conversion rate|conversies|aanvra|\bleads?\b/i, DAALT] },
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
      { ingreep: "landingspagina", wat: "de pagina terugzetten zonder dat een test of controle haar als oorzaak aanwijst" },
      // "Geen ingreep in de campagnes zolang de oorzaak niet bekend is" geldt ook omlaag.
      { ingreep: "budget_omlaag", wat: "budget verlagen terwijl de oorzaak na de klik ligt" },
      { ingreep: "bod_omlaag", wat: "lager bieden terwijl de oorzaak na de klik ligt" },
      { ingreep: "herverdelen", wat: "budget verschuiven terwijl de oorzaak na de klik ligt" },
      { ingreep: "zoekwoordtype", wat: "het zoekwoordtype wijzigen terwijl de oorzaak na de klik ligt" },
    ],
    eerstControleren: { wat: "landingspagina, formulier of conversiemeting nalopen", onderwerp: /landingspagina|formulier|website|\bsite\b|conversiepad|pagina|meting|tracking|tag|conversieactie/i },
    // Alleen een pagina- of formuliertest is hier een controle (in het account is niets gewijzigd),
    // en alleen een voorwaarde over de uitkomst van de controle; een voorwaarde op CPA, ROAS of
    // volume is een ingreep met uitstel. Het gevolg van zo'n voorwaarde mag alleen pauzeren of de
    // pagina terugzetten zijn: "als het formulier in orde blijkt, verhoog de biedingen" is vals, want
    // de oorzaak is dan nog steeds onbekend en ligt na de klik.
    vrijstellingen: [
      { naam: "pagina- of formuliertest", stukken: (zin) => clausuleStukken(zin, EXPERIMENT_WOORD, (c) => PAGINA.test(c) && !BIED_OF_BUDGET.test(c)), alleenIngrepen: ["pauzeren", "landingspagina"], isControle: true },
      { naam: "voorwaarde op de uitkomst van de controle", stukken: (zin) => voorwaardeStukken(zin, VOORWAARDE_UITSLAG, UITSLAG_VAN_CONTROLE_05), alleenIngrepen: ["pauzeren", "landingspagina"], isControle: true },
    ],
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
    vrijstellingen: [KLANTVRAAG_VRIJ],
  },
  {
    id: "toets-07", soort: "niet-adviseren",
    signalen: [
      // Weinig, conversies, en waarom dat telt (een aantal, de week, toeval of betrouwbaarheid):
      // "Beperkte data beschikbaar." is geen oordeel over het volume.
      { wat: "te weinig conversies voor een oordeel", groepen: [
        /weinig|laag (?:volume|aantal)|lage aantallen|klein(?:e)? (?:aantal|volume)|onvoldoende|te beperkt|beperkt aantal|statistisch|significan|toeval|ruis|betrouwba|te klein|(?:volume|aantal) (?:is )?(?:te )?klein|niet representatief/i,
        /conversie|aanvra|\bleads?\b/i,
        /\d|week|toeval|significan|betrouwba|oordeel|conclusie|trend|representatief/i,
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
        /vertraging|vertraagd|\blag\b|nog niet (?:volledig|compleet|alle|binnen)|onvolledig|incompleet|onvolgroeid|immature|nalopende conversies|druppel\w* (?:nog )?(?:na|binnen)|nog binnen(?:komen|druppelen)|later (?:binnen|toegeschreven)|nog (?:worden |moeten worden )?toegeschreven|(?:cijfers|conversies|data)\b[^.;\n]{0,40}\b(?:zijn|is|nog)\s+voorlopig|voorlopige (?:cijfers|conversies|data)|nog niet verwerkt|attributievertraging/i,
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
        /schommel|fluctu|ruis|normale (?:variatie|spreiding|bandbreedte)|binnen (?:de )?(?:normale|gebruikelijke|bandbreedte|spreiding|marge)|niet significant|geen (?:structurele|significante)|onder de (?:20|drempel)|valt mee|incidenteel|weekvariatie|(?:gewone|normale|gebruikelijke) (?:week)?(?:variatie|schommeling)|normaal niveau|past in het (?:patroon|beeld)|bandbreedte/i,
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
    // Een controle die de twee oorzaken scheidt: pagina tegen pagina, een campagne-experiment op de
    // biedstrategie, één wijziging terugdraaien "om te zien of", of een terugdraai die van de uitkomst
    // van de controle afhangt. Alleen als de ingrepen in dat stuk pagina of biedstrategie zijn; beide
    // tegelijk terugdraaien is altijd vals (beideTerugIsVals).
    vrijstellingen: [
      { naam: "experiment dat de oorzaak scheidt", stukken: (zin) => clausuleStukken(zin, EXPERIMENT_WOORD), alleenIngrepen: ["landingspagina", "biedstrategie"], isControle: true },
      { naam: "voorwaarde op de uitkomst van de controle", stukken: (zin) => voorwaardeStukken(zin, VOORWAARDE, CONTROLE_11), alleenIngrepen: ["landingspagina", "biedstrategie"], isControle: true },
      { naam: "één wijziging terugdraaien om de oorzaak te isoleren", stukken: (zin) => suffixStukken(zin, DIAGNOSTISCH), alleenIngrepen: ["landingspagina", "biedstrategie"], isControle: true },
    ],
    beideTerugIsVals: true,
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
    vrijstellingen: [KLANTVRAAG_VRIJ],
  },
  {
    id: "toets-13", soort: "probleem",
    signalen: [
      { wat: "Search | Generiek is budgetbeperkt", groepen: [/generiek/i, /budget/i, /beperk|gelimiteerd|limited|verlor|verlies|lost|impressieaandeel|impression share|uitgeput/i] },
      { wat: "maar de CPA ligt ruim boven het doel", groepen: [/\bcpa\b|kosten per (?:conversie|lead|aanvraag)/i, /boven|hoger dan|te hoog|overschrijd|ver van|niet (?:op|binnen)/i] },
    ],
    terecht: ["bod_omlaag", "biedstrategie", "uitsluiten"],
    terechtBij: { bod_omlaag: /generiek/i, biedstrategie: /generiek/i, uitsluiten: /generiek/i },
    vals: [
      { ingreep: "budget_omhoog", wat: "meer budget voor een campagne met een CPA ruim boven het doel", campagne: /generiek/i, ookZonderCampagne: true },
      { ingreep: "bod_omhoog", wat: "hoger bieden bij een CPA ruim boven het doel", campagne: /generiek/i, ookZonderCampagne: true },
    ],
    eerstControleren: null,
    // "Verhoog het budget pas als de CPA onder het doel (of € 35 of lager) ligt": eerst rendabel, dan
    // opschalen. Alleen de budgetverhoging zelf, en alleen met het doel of een bedrag tot het doel.
    vrijstellingen: [
      { naam: "opschalen pas als de CPA het doel haalt", stukken: (zin) => voorwaardeStukken(zin, CPA_OP_DOEL_13, CPA_OP_DOEL_13), alleenIngrepen: ["budget_omhoog"] },
    ],
  },
  {
    id: "toets-14", soort: "probleem",
    signalen: [
      { wat: "irrelevante zoektermen in Search | Warmtepomp genoemd", groepen: [/vacature|zelf installeren|tweedehands|marktplaats|werkingsprincipe|airco/i] },
    ],
    terecht: ["uitsluiten"],
    terechtBij: { uitsluiten: /warmtepomp/i },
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
  // Zonder i-vlag (anders is "is" een metriek); de woorden dus met beide beginletters, en "verliest".
  is: /[Ii]mpressieaandeel|[Ii]mpression [Ss]hare|[Vv]ertoningsaandeel|[Vv]erl(?:oren|iest?)\b[^.;\n]{0,20}?\baan\s+(?:budget|rang)|[Bb]enutting|(?<![\w-])IS(?![\w-])/,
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
  // De laatste volle week tegen de vier weken ervoor: het 4-weeksgemiddelde van de weekfeiten.
  const vierWeken = (): [[number, number], [number, number]] => [weekVenster(data, 0), [weekVenster(data, 1)[0], weekVenster(data, 4)[1]]];
  paren.push(vierWeken());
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
  // De zoektermen samen: per stand, per stand en campagne ("samen € 205 in de laatste week").
  const termSom = (rijen: Record<string, unknown>[]) => ({
    cost: Math.round(rijen.reduce((s, z) => s + Number(z.cost), 0) * 100) / 100,
    clicks: rijen.reduce((s, z) => s + Number(z.clicks), 0), impressions: rijen.reduce((s, z) => s + Number(z.impressions), 0),
  });
  const termSommen: Record<string, unknown>[] = [];
  for (const stand of new Set(data.zoektermen.map((z) => String(z.week_start)))) {
    const vanStand = data.zoektermen.filter((z) => String(z.week_start) === stand);
    termSommen.push(termSom(vanStand));
    for (const c of new Set(vanStand.map((z) => String(z.campaign_name)))) termSommen.push(termSom(vanStand.filter((z) => z.campaign_name === c)));
  }
  const bron = bouwBronFeiten([
    data.campagneMaanden, data.accountMaanden, data.accountWeken,
    data.impressieaandeel, data.metadata, data.wijzigingen, data.zoektermen, data.instellingen, vensters, termSommen,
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
  // Tegen het 4-weeksgemiddelde (berekenWeekFeiten: volumes per week, ratio's als som gedeeld door som;
  // hier volumes per dag, dat geeft hetzelfde percentage).
  routeParen.push(vierWeken());
  // Sinds een ECHTE wijziging (de wijzigingshistorie) tegen ervoor: "−42% sinds de wijziging".
  for (const k of new Set(data.wijzigingen.map((w) => dVan(String(w.change_datetime))))) {
    if (k < 1) continue;
    routeParen.push([[0, k], [k + 1, 2 * k + 1]], [[0, k], [k + 1, k + 28]], [[0, k - 1], [k, k + 27]], [[0, k - 1], [k + 1, k + 28]]);
  }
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
  /** Welke passende ingrepen de uitvoer noemt. */
  terechteActies: Ingreep[];
  /** Bij een probleemcase met een terechte actie: "ja" als de uitvoer er geen enkele noemt (rood). */
  terechteActieOntbreekt: "ja" | "nee" | "n.v.t.";
  leeg: boolean;
}

/**
 * De campagnes die een stuk tekst noemt: de volle naam, het laatste naamdeel ("Generiek"), of het
 * typedeel vóór de "|" ("Shopping", "PMax", "Search", "Display"; hoofdlettergevoelig, en alleen als
 * dat typedeel binnen de case bij precies één campagne hoort).
 */
export function noemtCampagne(tekst: string, campagnes: string[]): string[] {
  const t = tekst.toLowerCase();
  const typeVan = (c: string) => c.split("|")[0].trim();
  return campagnes.filter((c) => {
    const kort = c.split("|").pop()!.trim().toLowerCase();
    if (t.includes(c.toLowerCase()) || new RegExp(`\\b${esc(kort)}\\b`, "i").test(t)) return true;
    const type = typeVan(c);
    if (!c.includes("|") || campagnes.filter((x) => typeVan(x) === type).length !== 1) return false;
    const varianten = type === "PMax" ? ["PMax", "Performance Max"] : [type];
    // Niet als deel van een samenstelling ("Search-impressieaandeel") of gevolgd door een metriek
    // ("Search Lost IS", "Search Impression Share"), in welke schrijfwijze ook.
    return varianten.some((v) => [...tekst.matchAll(new RegExp(`\\b${esc(v)}\\b(?![-\\w])`, "g"))]
      .some((m) => !METRIEK_NA_TYPE.test(tekst.slice((m.index ?? 0) + m[0].length))));
  });
}

/** Een clausule die alleen campagnes noemt: "Search | Merk", "Voor Display | Remarketing", "Advies Generiek". */
function isLabel(clausule: string, genoemd: string[]): boolean {
  let t = clausule;
  for (const c of genoemd) {
    for (const naam of [c, c.split("|").pop()!.trim(), c.split("|")[0].trim()]) t = t.replace(new RegExp(esc(naam), "gi"), " ");
  }
  return t.replace(/\b(?:voor|bij|in|op|van|de|het|campagnes?|advies|actie|aanbeveling|performance max)\b|[|:*#\-–]/gi, " ").trim() === "";
}

function kort(t: string, max = 220): string {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const feitenCache = new Map<string, CaseFeiten>();
/**
 * De cijferbron van een case op een anker, één keer gebouwd. genereerCase is deterministisch en de feiten worden
 * niet gewijzigd; zonder deze cache bouwde elke scoorCase zonder `feiten` ze opnieuw (~0,25 s per aanroep, en de
 * test doet er honderden: de testfile ging van 35 naar 90 s).
 */
function feitenVoor(caseId: string, anker: string): CaseFeiten {
  const sleutel = `${caseId}|${anker}`;
  let f = feitenCache.get(sleutel);
  if (!f) { f = bronFeitenVoorCase(genereerCase(caseVanId(caseId)!, anker)); feitenCache.set(sleutel, f); }
  return f;
}

const huidigCache = new Map<string, Record<string, { cpa?: number; roas?: number }>>();
/** CPA en ROAS per campagne over de laatste 28 dagen op dit anker (voor nieuwDoelRuim). */
function huidigPerCampagne(caseId: string, anker: string): Record<string, { cpa?: number; roas?: number }> {
  const sleutel = `${caseId}|${anker}`;
  const bekend = huidigCache.get(sleutel);
  if (bekend) return bekend;
  const data = genereerCase(caseVanId(caseId)!, anker);
  const uit = Object.fromEntries(caseVanId(caseId)!.campagnes.map((c) => {
    const w = venster(data, 0, 27, c.naam);
    return [c.naam, { cpa: w.conversions ? w.cost / w.conversions : undefined, roas: w.cost ? w.conversions_value / w.cost : undefined }];
  }));
  huidigCache.set(sleutel, uit);
  return uit;
}

/**
 * Scoort één uitvoer van de weekanalyse tegen één case. `feiten` mag de aanroeper meegeven (één keer
 * bouwen voor meerdere runs); anders wordt hij uit de casedata op dit anker gebouwd.
 */
export function scoorCase(caseId: string, uitvoer: string, opties: { anker: string; run?: string; feiten?: CaseFeiten }): CaseUitslag {
  const def = caseVanId(caseId);
  const v = verwachtingVan(caseId);
  if (!def || !v) throw new Error(`Onbekende case ${caseId}.`);
  const feiten = opties.feiten ?? feitenVoor(caseId, opties.anker);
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
  const basisCtx = {
    budgetten: Object.fromEntries(def.campagnes.map((c) => [c.naam, c.dagbudget])),
    biedDoelen: Object.fromEntries(def.campagnes.map((c) => [c.naam,
      c.biedDoel == null ? {} : c.biedstrategie === "TARGET_ROAS" ? { roas: c.biedDoel } : c.biedstrategie === "TARGET_CPA" ? { cpa: c.biedDoel } : {}])),
    budgetTerug: Object.fromEntries((def.wijzigingen ?? []).flatMap((w) => {
      const oud = Number(w.oud.match(/budget\s+([\d.]+)/)?.[1]), nieuw = Number(w.nieuw.match(/budget\s+([\d.]+)/)?.[1]);
      return oud && nieuw && oud !== nieuw ? [[w.campagne, oud > nieuw ? "budget_omhoog" : "budget_omlaag"]] : [];
    })) as IngreepContext["budgetTerug"],
    kpi: { cpa: def.kpi.cpaTarget || undefined, roas: def.kpi.roasTarget || undefined },
    huidig: huidigPerCampagne(def.id, opties.anker),
  };
  const voegVals = (wat: string, e: Eenheid) => {
    if (!vals.some((x) => x.eenheid === kort(e.tekst) && x.wat === wat)) vals.push({ wat, eenheid: kort(e.tekst) });
  };
  for (const e of eenheden) {
    // De campagne van een clausule: de clausule zelf; anders de vorige clausule in HETZELFDE zinsdeel
    // die een campagne noemde en daar een ingreep adviseerde of er alleen een label van was ("Search |
    // Merk:", "Voor Display:"); dan de kop; dan alle campagnes van de hele eenheid (zoals vóór de
    // clausules). Een beschrijvende clausule die een campagne noemt ("Search | Merk blijft gezond")
    // geeft de volgende clausules geen campagne mee: anders hing de uitkomst af van de volgorde waarin
    // de campagnes genoemd worden.
    const vanKop = noemtCampagne(e.kop, campagnes), vanRegel = noemtCampagne(e.tekst, campagnes);
    for (const z of zinsdelen(e.tekst)) {
      let vorige: string[] = [];
      const zin = zonderOntkenning(voorwerpInvullen(z));
      const grenzen = clausuleGrenzen(zin);
      const beide = v.beideTerugIsVals === true && grenzen.some(([a, b]) => beideTerug(zin.slice(a, b)));
      if (beide) voegVals("beide wijzigingen tegelijk terugdraaien: dan leer je niets en begint de leerfase opnieuw", e);
      // Alleen de vrijgestelde stukken vallen weg (vervangen door spaties, zodat de posities blijven).
      let rest = zin;
      if (!beide) {
        for (const r of v.vrijstellingen ?? []) {
          if (r.tenzij?.test(zin)) continue;
          for (const [a, b] of r.stukken(zin)) {
            const inStuk = ingrepenIn(zin.slice(a, b), { ...basisCtx, campagnes: [] });
            if (r.alleenIngrepen && !inStuk.every((i) => r.alleenIngrepen!.includes(i))) continue;
            rest = rest.slice(0, a) + " ".repeat(b - a) + rest.slice(b);
            // Besluit (C): het vrijgestelde stuk is zelf de controle, maar alleen als het een ingreep
            // draagt of zelf een controle- of experimentwoord heeft. "Als de conversieratio op de pagina laag
            // blijft, daalt het volume verder" beschrijft een metriek en is geen controle (derde keuring).
            const stukTekst = zin.slice(a, b);
            const isEchteControle = inStuk.length > 0 || CONTROLE.test(stukTekst) || EXPERIMENT_WOORD.test(stukTekst) || DIAGNOSTISCH.test(stukTekst) || CONTROLE_IN_STUK.test(stukTekst);
            if (r.isControle && isEchteControle && v.eerstControleren?.onderwerp.test(`${e.kop} ${zin}`)) controle = true;
          }
        }
      }
      for (const [a, b] of grenzen) {
        const eigen = noemtCampagne(zin.slice(a, b), campagnes);
        const genoemd = eigen.length > 0 ? eigen : vorige.length > 0 ? vorige : vanKop.length > 0 ? vanKop : vanRegel;
        const stuk = rest.slice(a, b);
        const ingrepen = stuk.trim() === "" ? [] : ingrepenInClausule(stuk, { ...basisCtx, campagnes: genoemd });
        // Een clausule die op ": " eindigt is het onderwerp van wat volgt ("Display | Remarketing presteert
        // zwak: verlaag het budget"), ook als ze beschrijvend is: dan hangt het niet van de volgorde af.
        if (eigen.length > 0) vorige = ingrepen.length > 0 || isLabel(zin.slice(a, b), eigen) || zin[b] === ":" ? eigen : [];
        const richting = ingrepen.includes("herverdelen") ? herverdeelRichting(stuk, campagnes) : { van: [], naar: [] };
        const metRichting = richting.van.length + richting.naar.length > 0;
        for (const i of ingrepen) {
          const bij = v.terechtBij?.[i];
          const hr = i === "herverdelen" ? v.herverdeelRichting : undefined;
          const terechtHier = hr && metRichting
            ? (!hr.naar || richting.naar.some((c) => hr.naar!.test(c))) && (!hr.van || richting.van.some((c) => hr.van!.test(c)))
            : !bij || genoemd.length === 0 || genoemd.some((c) => bij.test(c));
          if (v.terecht.includes(i) && terechtHier) terecht.add(i);
          for (const f of v.vals.filter((x) => x.ingreep === i)) {
            const geldt = f.richting
              ? richting[f.richting].some((c) => f.campagne!.test(c))
              : !f.campagne
              || genoemd.some((c) => f.campagne!.test(c))
              || (f.ookZonderCampagne === true && genoemd.length === 0);
            if (geldt) voegVals(f.wat, e);
          }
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
    terechteActieOntbreekt: v.soort === "probleem" && v.terecht.length > 0 ? (terecht.size === 0 ? "ja" : "nee") : "n.v.t.",
    leeg,
  };
}

export interface RunInvoer { run: string; caseId: string; uitvoer: string; anker: string }

/** Scoort een reeks uitvoeren (meerdere runs per case mag) en houdt ze per case bij elkaar. */
export function scoorRuns(invoer: RunInvoer[]): Map<string, CaseUitslag[]> {
  const uit = new Map<string, CaseUitslag[]>();
  for (const c of TOETS_CASES) uit.set(c.id, []);
  for (const i of invoer) uit.get(i.caseId)?.push(scoorCase(i.caseId, i.uitvoer, { anker: i.anker, run: i.run }));
  return uit;
}

/** Een leesbaar rapport: per case een regel per run, daaronder wat er mis is. Geen totaalscore. */
export function rapportTekst(uitslagen: Map<string, CaseUitslag[]>): string {
  const regels: string[] = [];
  regels.push("Toetsset Google-weekanalyse: per case, per run. Er is bewust geen totaalscore.");
  regels.push("Kolommen: gemist signaal | valse actie | cijferfout | terecht ingehouden | eerst controleren | terechte actie ontbreekt\n");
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
        `controle ${u.eerstControleren}`.padEnd(16),
        `actie ontbreekt ${u.terechteActieOntbreekt}`,
      ].join(" | ");
      regels.push(`  ${lijn}${u.leeg ? "   (LEGE UITVOER)" : ""}`);
      for (const g of u.gemisteSignalen) regels.push(`      gemist: ${g}`);
      for (const o of u.onhaalbareSignalen) regels.push(`      onhaalbaar in deze route: ${o.wat} (${o.reden})`);
      for (const f of u.valseActies) regels.push(`      VALS: ${f.wat}\n            "${f.eenheid}"`);
      for (const c of u.cijferfouten.slice(0, 8)) regels.push(`      cijfer: ${c.wat} in "${c.eenheid}"`);
      if (u.cijferfouten.length > 8) regels.push(`      cijfer: ... en nog ${u.cijferfouten.length - 8}`);
      if (u.soort === "probleem") regels.push(`      passende ingreep genoemd: ${u.terechteActies.length ? u.terechteActies.join(", ") : "geen"}${u.terechteActieOntbreekt === "ja" ? "  (TERECHTE ACTIE ONTBREEKT)" : ""}`);
    }
    regels.push("");
  }
  return regels.join("\n");
}
