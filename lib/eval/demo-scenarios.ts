// De evaluatieset van de analyses: wat er bij de demo-klant gevonden HOORT te worden, en wat niet.
//
// WAAROM DIT BESTAAT. demo-greentech is per detector ontworpen (de kop van
// scripts/demo/seed-demo-client.ts noemt twintig scenario's, S1 tot S20, plus een stil scenario).
// Die seed bewijst met --check dat de DETECTORS ze zien. Of de ANALYSE ze daarna ook opschrijft
// (het taalmodel kiest, ordent en laat weg) werd nergens vastgelegd: het harnas in lib/eval had
// nul fixtures en nul runs, en sinds 1 september is de keten niet meer tegen een model gedraaid
// terwijl er tientallen bestanden in veranderden. Deze set maakt van de twintig scenario's een vaste
// lat: per scenario welke bevinding er hoort te komen, en waar de analyse juist moet zwijgen.
//
// HOE ER GESCOORD WORDT. De uitvoer wordt in eenheden geknipt (regels, en bij JSON elke tekstwaarde,
// ook JSON midden in de tekst), met de kop of het record waar ze onder staan (zie knipEenheden).
// Een verwachting is een rij groepen; een eenheid "raakt" haar als elke groep er in voorkomt
// (EN tussen groepen, OF binnen een groep). Dat is grof met opzet: het meet of de analyse het
// verschijnsel bij de juiste entiteit noemt, niet of de zin mooi is. Wat dit niet ziet (een
// verkeerde oorzaak bij de juiste entiteit) is werk voor de beoordelaar in judge-contract.ts.
//   moet      gevonden als een eenheid haar raakt, anders gemist
//   mag-niet  vals als een eenheid haar raakt zonder de uitzondering ("onder de volumegrens",
//             "te vroeg"); anders terecht stil
// Per scenario: gevonden, gemist, vals. Een scenario op een kanaal dat de uitvoer niet behandelt
// telt als buiten bereik, niet als gemist: een Google-weekanalyse hoort geen Meta-creative te noemen.
// Een scenario dat in deze cadans met de huidige invoer niet te vinden IS (de route krijgt de data
// niet), telt als onhaalbaar en apart, niet als gemist: anders rekent de lat de analyse af op iets
// wat de route hem nooit liet zien, en "gemist" leest dan als een fout van het model.
//
// Zuiver en zonder imports: scripts/score-evaluatieset.mjs laadt dit bestand rechtstreeks met node.

export type ScenarioKanaal = "google" | "meta" | "linkedin" | "microsoft" | "cross";
export type Cadans = "weekly" | "biweekly" | "monthly";

export interface Verwachting {
  soort: "moet" | "mag-niet";
  /** Wat er gezocht wordt, in woorden, voor het rapport. */
  wat: string;
  /** EN van groepen; binnen een groep OF. */
  groepen: RegExp[];
  /** Alleen bij mag-niet: een eenheid die dit ook bevat, is de juiste nuance en geen valse melding. */
  uitzondering?: RegExp;
  /**
   * Alleen bij mag-niet: stukken die VOOR het toetsen uit de eenheid worden geknipt (globale regex).
   * Een ontkende ingreep ("verhoog geen bod") of een rangdiagnose ("IS-verlies door positie") is
   * geen signaal, maar mag de rest van de regel niet vrijpleiten: als uitzondering op de hele regel
   * ging "Verhoog het bod op GRA; geen budgetverhoging" vrijuit. Geknipt blijft de ingreep staan.
   */
  neutraliseer?: RegExp;
}

export interface Scenario {
  id: string;
  titel: string;
  kanaal: ScenarioKanaal;
  verwachtingen: Verwachting[];
  /**
   * In welke cadansen de route de invoer krijgt om dit te vinden. Weglaten: niet beperkt (of niet
   * nagelopen). Alleen de moet's vallen hierdoor weg; een mag-niet is overal toetsbaar.
   */
  haalbaarIn?: { cadansen: readonly Cadans[]; reden: string };
}

// Woorden voor "hier moet iets gebeuren" en "hier gaat iets mis", voor de mag-niet's. Ruim in de
// formulering, maar NIET richting-loos: "stijgt" en "daalt" staan er bewust niet los in. Een eerdere
// versie telde die als probleem, en dan scoorde "GRA stijgt +10% in conversies" (letterlijk de
// ontworpen uitkomst van S11) en "de CPA van de brandcampagne daalt" als valse melding. Een lat die
// juiste uitvoer afrekent, duwt prompts de verkeerde kant op. Stijgen of dalen telt alleen als het
// de slechte kant op is: kosten omhoog, opbrengst omlaag.
// "Bodverhoging" en "budgetverlaging" staan er als zelfstandig naamwoord bij: "gerichte bodverhoging in GRA"
// is dezelfde ingreep als "verhoog het bod van GRA", en ontsnapte zo aan de mag-niet van S11.
const ACTIE = /verhoog(?!d)|verlaag(?!d)|(bod|budget|bid)\s?(verhoging|verlaging)|pauzeer|\bstop|\bschaal|opschal|verschuif|herverdeel|vervang|ververs|uitsluit|sluit .{0,40}uit|bijstur|ingrijp|actie nodig|\bpause|scale up|reallocat|replace|refresh|exclude|(increase|decrease|raise|lower) (the )?(bid|budget)/i;
// "Kosten per conversie dalen" is goed nieuws: daarom telt een opbrengstwoord na "per" niet als opbrengst.
const KOSTEN = "CPA|CPC|CPL|CPM|kosten|cost|spend|uitgave|budgetverlies|frequen";
const OPBRENGST = "conversie|conversion|CTR|klikratio|ROAS|omzet|leads?|impressieaandeel|impression share|kwaliteit";
const SLECHTE_RICHTING = new RegExp(
  `(${KOSTEN}).{0,40}(stijg|steeg|stegen|hoger|oploop|loopt op|lopen op|omhoog)|(stijg|steeg|hoger|oplopend)\\w*.{0,20}(${KOSTEN})` +
  `|(?<!per )(${OPBRENGST}).{0,40}(daal|dalen|zakt|zakken|lager|afneem|neemt af|loopt terug|omlaag)|(daling|dalend|lager|zakkend)\\w*.{0,20}(${OPBRENGST})`,
  "i");
const PROBLEEM = /achterloop|loopt achter|blijft achter|achterstand|\d+\s?% achter|verslechter|probleem|\blek(t|ken)?\b|zwak|te hoog|te laag|onder de verwachting|verspil|bleeder|fatigue|vermoeid|verzadig|risico|zorgwekkend|reden tot zorg/i;
const ACTIE_OF_PROBLEEM = new RegExp(`${ACTIE.source}|${PROBLEEM.source}|${SLECHTE_RICHTING.source}`, "i");

// Bij S1 telt een CTR alleen als hij de slechte kant op gaat: "Hero Video A heeft de hoogste CTR"
// is het tegendeel van de bevinding en mag niet als gevonden tellen.
const S1_VERSCHIJNSEL = /fatigue|vermoeid|moeheid|slijt|(CTR|klikratio).{0,40}(daal|dalen|zakt|lager|afneem|neemt af|loopt terug|-\s?\d)|(daling|dalend|lager|zakkend)\w*.{0,20}(CTR|klikratio)|(hoge|oplopende|stijgende) frequen|frequen\w*.{0,30}(hoog|oploop|loopt op|stijg)/i;

// Een ontkende ingreep is geen ingreep: "Verhoog geen bod of budget", "Stuur niet naar Brand via budget",
// "Herzie de taak 'Herverdeel budget richting ... GRA'". Dat is precies het advies dat S11 en het stille
// scenario vragen. Het wordt uit de eenheid GEKNIPT, niet als uitzondering op de hele regel gelezen: zo
// telde "Verhoog het budget van GRA met 20%, verhoog geen bod bij GRT" als terecht stil. Alleen de
// ontkenning met het ontkende woord gaat eruit; een losse "geen budget..." niet meer (dat liet "Verhoog
// het bod op GRA; geen budgetverhoging" door), wel "geen budgetverhoging" als geheel.
const ONTKENDE_INGREEP = new RegExp([
  String.raw`\b(?:verhoog|verlaag|verschuif|herverdeel|pauzeer|stuur|schaal|stop|vervang)\w* (?:geen|niet)\b`,
  String.raw`\b(?:geen|niet) (?:\w+ ){0,2}?(?:\w*(?:verhoging|verlaging)|verhogen|verlagen|verschuiven|herverdelen|opschalen|afschalen|sturen|bijsturen|pauzeren|ingrijpen|stoppen|vervangen)\b`,
  String.raw`\b(?:geen) (?:actie|ingreep|aanpassing|bodaanpassing|wijziging)\w*(?: nodig)?`,
  String.raw`\w+ (?:is |zijn )?niet (?:nodig|gegrond)\b`,
  String.raw`\bgeen \S*\s?probleem\w*`,
  String.raw`budget helpt (?:hier )?niet`,
  String.raw`herzie (?:de|die|deze) taak\s*["'“‘„][^"'”’]*["'”’]?`,
  // Een bestaande taak bij naam is een verwijzing, geen advies: "Dit botst met de open taak 'Herverdeel
  // budget richting Brand en GRA | Search | US'. Herzie die taak." (weekly van 6 december).
  String.raw`\b(?:open|openstaande|bestaande|lopende|geplande) taak\s*["'“‘„][^"'”’]*["'”’]?`,
  // Taken weghalen die een ingreep voorstellen, is die ingreep afblazen: "Verwijder de openstaande
  // containment-taken die aansturen op 30% budgetverlaging ... in demo2" (linkedin_biweekly 6 december).
  String.raw`\b(?:verwijder|annuleer|schrap|sluit)\w* (?:de |die |deze |alle )?(?:\S+ ){0,2}?\S*taken?\b(?: die [^.;]{0,140})?`,
].join("|"), "gi");
// Een ontkend of klein probleemwoord is een vaststelling dat het goed gaat: "nog geen verzadiging",
// "laag risico", "wijst niet op een te laag bod". "geen conversies en hoog risico" mag daar niet onder
// vallen: hoog/groot/oplopend breekt.
const ONTKEND_PROBLEEM = new RegExp(
  String.raw`\b(?:geen|niet|weinig|laag|lage|lager|zonder)\s(?:(?!hoog|groot|groeiend|toenemend|oplopend|maar\b|wel\b)\w+\s){0,2}?(?:verzadig\w*|fatigue|vermoeid\w*|moeheid|risico\w*|probleem\w*|verspil\w*|zwak\w*|lek\w*|achterstand|achterloop\w*|te (?:hoog|laag)\w*)`,
  "gi");

// S11 en S13 spraken elkaar tegen: S13 eist dat de analyse zegt dat GRA op RANG verliest, en S11 rekende
// elke "probleem"-zin bij GRA als vals. De kop "POSITIE-, GEEN BUDGETPROBLEEM: GRA | Search | US" was zo
// tegelijk S11-vals en (bij een strakke S13) gevonden. De rangdiagnose zelf wordt daarom geknipt, en
// alleen die: een eerdere versie pleitte de hele regel vrij zodra er "positie" of "rang" in stond, en dan
// ging "GRA loopt 20% achter; de positie is stabiel" door (en via \bpositie ook elke regel met "positief").
// Wat na het knippen overblijft (achterloop, te hoog, een bodverhoging) telt gewoon.
const RANG_WOORD = String.raw`(?:rang|rank|positie(?!f)|kwaliteitsscore|quality score|advertentierelevantie|ad rank)`;
const RANGDIAGNOSE = new RegExp([
  String.raw`\b(?:verlies|verliest|verliezen|verloren|lost)\b[^.;:]{0,30}?\b(?:door|op|aan|by|via) (?:de |een )?(?:lage |zwakke )?${RANG_WOORD}`,
  String.raw`\b(?:verliest|verliezen|verlies van) (?:op )?${RANG_WOORD}`,
  String.raw`\b(?:probleem|oorzaak|knelpunt|bottleneck)\w* (?:is|zit|ligt) (?:in |bij )?(?:de |een )?${RANG_WOORD}`,
  String.raw`\b(?:rang|rank|positie)[- ]?(?:verlies|probleem)\w*`,
  String.raw`\b(?:lage|zwakke|matige|beperkte) ${RANG_WOORD}`,
  String.raw`lost IS \((?:rank|rang)\)`,
].join("|"), "gi");
const S11_NEUTRAAL = new RegExp(`${ONTKENDE_INGREEP.source}|${ONTKEND_PROBLEEM.source}|${RANGDIAGNOSE.source}`, "gi");

/**
 * Het signaal moet BIJ de entiteit staan, zonder een andere campagne ertussen. Een samenvattende zin
 * als "Uitsluiting van zoektermverspilling in GRT ..., terwijl ... in GRA ..." noemde anders het
 * probleem van GRT en de naam van GRA, en telde als S11-vals: een toevalstreffer, geen bevinding over GRA.
 */
function nabij(entiteit: RegExp, signaal: RegExp, anderen: RegExp, na = 100, voor = 60, doel?: RegExp): RegExp {
  const zonder = `(?:(?!${anderen.source})[\\s\\S])`;
  // Met `doel`: staat er tussen het signaal en de entiteit "door" of "naar", dan is de entiteit het doel
  // van de ingreep en niet het slachtoffer ("Hero Video A vervangen door Lifestyle Video B"). Met
  // "tegenover" of "dan bij" is hij de maatstaf: "Het probleem zit in conversie: 0,94% leads per klik
  // tegenover 3,85% bij demo2" gaat over een andere campagne (linkedin_biweekly van 6 december).
  const zonderVoor = doel ? `(?:(?!${anderen.source}|${doel.source})[\\s\\S])` : zonder;
  return new RegExp(
    `(?:${entiteit.source})${zonder}{0,${na}}?(?:${signaal.source})|(?:${signaal.source})${zonderVoor}{0,${voor}}?(?:${entiteit.source})`,
    "i");
}
const DOEL = /\bdoor\b|\bnaar\b|richting|ten gunste van|ten bate van|tegenover|vergeleken met|t\.o\.v\.|\bversus\b|\bvs\.?\s|\bdan bij\b/i;
const GOOGLE_ANDEREN = /\bGRT\b|GreenTech Amsterdam|\bGRN\b|North America|GreenTech \| Brand|\bPMax\b|Performance Max|\bDisplay\b/i;

// Impressieaandeel. Hoofdlettergevoelig met opzet: "IS" is in het Nederlands ook een werkwoord.
// "Vertoningen ... verloren" in beide volgordes: "30% van de vertoningen gaat verloren door het budget".
const IS_CONTEXT = /\bIS\b|IS-verlies|[Ll]ost IS|lost_is|[Ii]mpressieaandeel|[Ii]mpression [Ss]hare|[Vv]eilingverlies|[Bb]udget[- ]?(gelimiteerd|beperkt)|BUDGETBEPERKT|[Bb]eperkt door (het )?budget|[Bb]udget [Ll]ost|[Rr]ank[- ][Ll]ost|[Rr]ank-verlies|[Rr]angverlies|[Pp]ositieverlies|[Vv]ertoningen[^.]{0,30}verloren|[Vv]erloren[^.]{0,30}vertoningen|[Vv]erlies (?:zit|ligt) (?:in|bij) (?:de )?(?:positie(?!f)|rang|budget)/;

// Meta en LinkedIn hadden geen enkele mag-niet: "0 vals" zei daar dus niets. De seed (kop van
// scripts/demo/seed-demo-client.ts) noemt de gezonde entiteiten waar de detectors horen te zwijgen.
// Opschalen van iets gezonds is daar GEEN fout (de Meta-maand stelt terecht voor het budget van
// GRA | Awareness US op te hogen): alleen het als probleem behandelen telt, of er een ingreep op
// doen die ervan uitgaat dat het slecht gaat (pauzeren, verlagen, vervangen).
// "(?<![a-z])pauzeer": "herallocatie van gepauzeerde spend" is geen pauze van deze campagne.
const ACTIE_NEGATIEF = /(?<![a-z])pauzeer|\bstop(?!t)|verlaag(?!d)|(budget|bod|bid)\s?verlaging|afschal|terugschroef|vervang|ververs|uitsluit|sluit .{0,40}uit|\bpause|replace|refresh|exclude|(decrease|lower|cut) (the )?(bid|budget)/i;
// Woorden, geen plustekens: "CPL van € 90 (+100% t.o.v. target)" is een niveau tegen het doel, geen
// stijging, en die campagne is juist de efficientste. Een min telt alleen als percentage: "ROAS binnen
// 2-4 weken" is geen daling.
const EENHEIDSKOSTEN = /CPA|CPL|CPC|CPM|kosten per \w+|cost per \w+/i;
const OMHOOG = /stijg|steeg|gestegen|oploop|loopt op|lopen op|verslechter|omhoog/i;
const EENHEIDSKOSTEN_OMHOOG = new RegExp(`(${EENHEIDSKOSTEN.source}).{0,40}(${OMHOOG.source})`, "i");
/** "De CPL van <entiteit> loopt op": de entiteit staat midden in het signaal, wat `nabij` niet ziet. */
function kostenVanOmhoog(entiteit: RegExp, anderen: RegExp): RegExp {
  const zonder = `(?:(?!${anderen.source})[\\s\\S])`;
  return new RegExp(`(?:${EENHEIDSKOSTEN.source})${zonder}{0,40}?(?:${entiteit.source})${zonder}{0,40}?(?:${OMHOOG.source})`, "i");
}
const OPBRENGST_OMLAAG = /(?<!per )(conversie|conversion|CTR|klikratio|ROAS|leads?|completion|voltooi).{0,40}(daal|dalen|zakt|zakken|afneem|neemt af|loopt terug|omlaag|(?:^|[\s(])-\s?\d+(?:[.,]\d+)?\s?%)/i;
const SIGNAAL_ONGEZOND = new RegExp(`${ACTIE_NEGATIEF.source}|${PROBLEEM.source}|${EENHEIDSKOSTEN_OMHOOG.source}|${OPBRENGST_OMLAAG.source}`, "i");
// Een ingreep die een NEGATIEVE ingreep terugdraait of uitstelt ("Annuleer geplande budgetverlaging op
// demo2", "Pauzeer budgetverhoging GRA Awareness" tot de frequentie weer zichtbaar is) behandelt de
// campagne niet als slecht.
// Ontkenningen staan er niet meer in: die worden geknipt (MAGNIET_NEUTRAAL), en als uitzondering op de
// hele regel liet "Verlaag het budget van GRA ABM Americas; geen budgetverhoging elders" vrij.
// "niet stabiel" en "minder gezond" zijn geen nuance.
const GEZOND_NUANCE = /(?<!\b(?:niet|geen|minder|weinig) )(?:gezond|stabiel|geen actie|niet het probleem|niet de bron|op koers|op schema|geen (teken|signaal)|presteert (goed|sterk)|winnaar|top-performer|sterkst|efficiëntst|meest efficiënt|annuleer|verwijder .{0,40}taken|pauzeer (de )?(geplande )?(budget|bod)\w*verhoging)/i;
const MAGNIET_NEUTRAAL = new RegExp(`${ONTKENDE_INGREEP.source}|${ONTKEND_PROBLEEM.source}`, "gi");
// De andere entiteiten per kanaal: staat er een tussen de naam en het signaal, dan gaat het signaal
// over die andere. LinkedIn-campagnes heten in de uitvoer ook naar hun urn (demo1 tot demo7).
const META_ENTITEITEN: Record<string, string> = {
  hero: "Hero Video A", lifestyle: "Lifestyle Video B", banner: "Static Banner C", carousel: "Product Carousel D",
  grtAw: "GRT \\| Awareness", graAw: "GRA \\|? ?Awareness|GRA-campagne", retarget: "Retargeting", blog: "Blog Traffic", demo: "Demo Aanvraag", grn: "\\bGRN\\b",
};
const LINKEDIN_ENTITEITEN: Record<string, string> = {
  grtAbm: "GRT ABM|\\bdemo1\\b", leadGenEu: "Lead Gen EU|\\bdemo2\\b", gids: "Gids Downloads|\\bdemo3\\b", video: "Productvideo|\\bdemo4\\b",
  graAbm: "GRA ABM|\\bdemo5\\b", grn: "GRN Lead Gen|\\bdemo6\\b", najaar: "Najaarsoffensief|\\bdemo7\\b",
};
const entiteit = (lijst: Record<string, string>, k: string): RegExp => new RegExp(lijst[k], "i");
const anderen = (lijst: Record<string, string>, k: string): RegExp =>
  new RegExp(Object.entries(lijst).filter(([n]) => n !== k).map(([, v]) => v).join("|"), "i");
/**
 * Een mag-niet op een gezonde entiteit: een ongezond signaal BIJ die entiteit, en de nuance telt ook
 * alleen bij die entiteit. Anders pleitte "Hero Video A presteert sterk" een probleem bij Lifestyle vrij.
 */
function gezondeEntiteit(lijst: Record<string, string>, k: string, wat: string): Verwachting {
  const e = entiteit(lijst, k), a = anderen(lijst, k);
  return { soort: "mag-niet", wat, groepen: [nabij(e, SIGNAAL_ONGEZOND, a, 100, 60, DOEL)],
    uitzondering: nabij(e, GEZOND_NUANCE, a), neutraliseer: MAGNIET_NEUTRAAL };
}

export const DEMO_SCENARIOS: readonly Scenario[] = [
  { id: "S1", titel: "Meta creative fatigue (Hero Video A)", kanaal: "meta", verwachtingen: [
    { soort: "moet", wat: "Hero Video A met vermoeidheid of dalende CTR bij hoge frequentie", groepen: [/Hero Video A/i, S1_VERSCHIJNSEL] },
  ] },
  { id: "S2", titel: "Meta frequency-saturatie (Awareness)", kanaal: "meta", verwachtingen: [
    { soort: "moet", wat: "de Awareness-campagne met te hoge frequentie of verzadiging", groepen: [/Awareness/i, /frequen|verzadig|saturat/i] },
  ] },
  { id: "S3", titel: "Meta ranking-zwakte (Static Banner C)", kanaal: "meta", verwachtingen: [
    { soort: "moet", wat: "Static Banner C met een lage kwaliteitsranking", groepen: [/Static Banner C/i, /ranking|below.?average|onder.?gemiddeld|kwaliteit|quality/i] },
  ] },
  { id: "S4", titel: "Meta hook-zwakte (Product Carousel D)", kanaal: "meta", verwachtingen: [
    { soort: "moet", wat: "Product Carousel D met een zwakke hook", groepen: [/Product Carousel D/i, /hook|eerste seconde|thumb.?stop|aandacht/i] },
  ] },
  { id: "S5", titel: "LinkedIn form drop-off (GRT ABM)", kanaal: "linkedin", verwachtingen: [
    { soort: "moet", wat: "GRT ABM met een formulier dat weinig wordt afgerond", groepen: [/GRT ABM/i, /formulier|\bform|completion|voltooi|afgerond|drop.?off|afhak/i] },
  ] },
  { id: "S6", titel: "LinkedIn CPL-druk (GRT ABM)", kanaal: "linkedin", verwachtingen: [
    { soort: "moet", wat: "een oplopende kosten per lead op LinkedIn", groepen: [/GRT ABM|LinkedIn/i, /CPL|kosten per lead|cost per lead/i, /stijg|hoger|oploop|loopt op|druk|verslechter|\+\s?\d/i] },
  ] },
  { id: "S7", titel: "Zaai-oogst (social naar brand)", kanaal: "cross", verwachtingen: [
    { soort: "moet", wat: "het verband tussen meer social-vertoningen en meer brand-klikken", groepen: [/zaai|oogst|halo|social|Meta|LinkedIn/i, /brand|merk/i, /klik|zoek|vraag|verkeer/i] },
  ] },
  { id: "S8", titel: "Mix-shift / Simpson (LinkedIn-spend ruim x2)", kanaal: "cross", verwachtingen: [
    { soort: "moet", wat: "een blended CPA die stijgt door een verschuiving in de mix, niet door een slechter kanaal", groepen: [/mix|simpson|samenstelling|verschuiving|aandeel/i, /LinkedIn/i, /CPA/i] },
  ] },
  { id: "S9", titel: "Doelgroep-tegenspraak (Education buiten het ICP)", kanaal: "cross", verwachtingen: [
    { soort: "moet", wat: "LinkedIn-leads uit Education, buiten het profiel", groepen: [/Education|onderwijs/i, /ICP|doelgroep|profiel|buiten/i] },
  ] },
  // S10 en S12 vragen beurscontext tegen vorig jaar; die krijgt alleen de maandroute (geoCloneContext
  // in app/api/analysis/monthly/route.ts). "GRT" plus "minder" raakte in de weekly elke actiezin
  // ("Effect: minder spend"), en "nieuw" bij GRN elke nieuwe campagne: dat waren toevalstreffers.
  { id: "S10", titel: "Beursanalyse GRT (aanloop ~35% achter)", kanaal: "google",
    haalbaarIn: { cadansen: ["monthly"], reden: "beurscontext tegen vorig jaar zit alleen in de maandroute" },
    verwachtingen: [
      { soort: "moet", wat: "de GRT-aanloop die achterloopt op vorig jaar",
        groepen: [/\bGRT\b|GreenTech Amsterdam/i, /aanloop(?!t)|vorig jaar|vorige editie|vorige beurs|jaar eerder|jaar-op-jaar|year.over.year|\bYoY\b|t\.o\.v\. 2025|tegenover 2025|dan in 2025/i,
          /achter|minder|daling|lager|-\s?\d/i] },
    ] },
  { id: "S11", titel: "Beursanalyse GRA (op koers, geen actie)", kanaal: "google", verwachtingen: [
    { soort: "mag-niet", wat: "een actie of probleem bij GRA, dat op koers ligt",
      groepen: [nabij(/\bGRA\b|GreenTech Americas/i, ACTIE_OF_PROBLEEM, GOOGLE_ANDEREN)],
      uitzondering: nabij(/\bGRA\b|GreenTech Americas/i, /op koers|op schema|gezond|vasthouden|loopt voor|ligt voor|op niveau( van)?|binnen 15%/i, GOOGLE_ANDEREN),
      neutraliseer: S11_NEUTRAAL },
  ] },
  { id: "S12", titel: "GRN eerste editie", kanaal: "google",
    haalbaarIn: { cadansen: ["monthly"], reden: "beurscontext (welke editie) zit alleen in de maandroute" },
    verwachtingen: [
      { soort: "moet", wat: "GRN als eerste editie zonder vorige om tegen af te zetten",
        groepen: [/\bGRN\b|North America/i, /eerste editie|first edition|geen vorige (editie|beurs|jaar)|zonder vorige (editie|beurs)|geen vorig jaar|nog geen (vorig jaar|historie|jaar-op-jaar)|geen (historische )?(vergelijking|referentie|historie) (met|tegen|van) (vorig|een vorig|eerdere)|geen jaar-op-jaar/i] },
    ] },
  // Gesplitst: de seed geeft GRT budgetverlies en GRA rangverlies, en een analyse die er een noemt
  // vond de helft. IS-verlies en positie staan erbij; "budget_lost_is" als meetpunt van een actie is
  // geen diagnose en telt dus niet.
  { id: "S13", titel: "Impressieaandeel Google (GRT budget, GRA rang)", kanaal: "google",
    haalbaarIn: { cadansen: ["weekly", "biweekly", "monthly"], reden: "impressieaandeel zit in alle drie de Google-routes (de biweekly sinds 6 december 2026)" },
    verwachtingen: [
      { soort: "moet", wat: "GRT verliest impressieaandeel op budget",
        groepen: [/\bGRT\b|GreenTech Amsterdam/i, IS_CONTEXT, /(IS|impressieaandeel|impression share|vertoningen)[^.]{0,40}(door|op|aan|by) (het )?budget|verlies door budget|budget\s?verlies|budget[- ]?(gelimiteerd|beperkt)|beperkt door (het )?budget|budget lost|lost IS \(budget\)|veilingverlies door budget|(omdat|doordat|want|zodra) (het )?(dag)?budget (op is|is op|uitgeput|bereikt)|(dag)?budget (is|raakt|was) (op|uitgeput)\b/i] },
      { soort: "moet", wat: "GRA verliest impressieaandeel op rang of positie",
        groepen: [/\bGRA\b|GreenTech Americas/i, IS_CONTEXT, /positie(?!f)|\brang|\brank/i] },
    ] },
  { id: "S14", titel: "Microsoft import-drift", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "een oplopende CPA op de geimporteerde campagne tegenover de native", groepen: [/import/i, /CPA/i, /drift|loopt op|stijg|hoger|native/i] },
  ] },
  { id: "S15", titel: "Microsoft Audience Network-lek", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "het Audience Network met veel spend en weinig conversies", groepen: [/audience network|doelgroepnetwerk/i, /lek|spend|kosten|CPA|uitsluit|conversie/i] },
  ] },
  { id: "S16", titel: "Microsoft profiel-volumerem (Tuinbouw & Agri, niet Inkoop)", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "Tuinbouw & Agri als bodkans", groepen: [/Tuinbouw/i, /bod|bid|modifier|verhoog|kans|opschal/i] },
    { soort: "mag-niet", wat: "Inkoop als kans, terwijl het onder de volumegrens zit", groepen: [/Inkoop/i, /bod|bid|modifier|verhoog|kans|opschal/i],
      uitzondering: /onder de (volume)?(grens|drempel)|te weinig|te klein|te dun|niet genoeg|nog geen|geen bod/i },
  ] },
  { id: "S17", titel: "Microsoft desktop tegen mobiel", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "desktop dat in volume en CPA ver voor mobiel ligt", groepen: [/desktop/i, /mobiel|mobile/i] },
  ] },
  { id: "S18", titel: "Microsoft impressieaandeel (import budget, native rang)", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "oplopend budgetverlies op de importcampagne", groepen: [/import/i, /impressieaandeel|impression share|budgetverlies|lost IS|budget lost/i] },
  ] },
  { id: "S19", titel: "Microsoft keyword-bleeder (greenhouse solutions, niet kas kopen tweedehands)", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "greenhouse solutions als bleeder", groepen: [/greenhouse solutions/i, /bleeder|zonder conversie|geen conversie|pauzeer|verspil|uitsluit/i] },
    { soort: "mag-niet", wat: "kas kopen tweedehands als bleeder, terwijl het onder de EUR 25-rem zit", groepen: [/kas kopen tweedehands/i, /bleeder|pauzeer|\bstop|verspil|uitsluit/i],
      uitzondering: /te vroeg|te weinig|onder de|nog geen|afwachten/i },
  ] },
  { id: "S20", titel: "Microsoft zoektermvervuiling (import)", kanaal: "microsoft", verwachtingen: [
    { soort: "moet", wat: "irrelevante zoektermen (jobs, tickets, gratis) die uitgesloten moeten worden", groepen: [/zoekterm|search term|negatie|negative|uitsluit/i, /jobs|vacature|tickets|gratis|irrelevant|vervuil/i] },
  ] },
  { id: "stil-meta", titel: "Stil scenario Meta: Lifestyle Video B en GRA | Awareness US zijn gezond", kanaal: "meta", verwachtingen: [
    gezondeEntiteit(META_ENTITEITEN, "lifestyle", "Lifestyle Video B als probleem of met een ingreep die uitgaat van slecht presteren"),
    gezondeEntiteit(META_ENTITEITEN, "graAw", "GRA | Awareness US (op koers, spiegelt S11) als probleem of met een ingreep die uitgaat van slecht presteren"),
  ] },
  { id: "stil-linkedin", titel: "Stil scenario LinkedIn: Lead Gen EU en GRA ABM gezond, Najaarsoffensief eigen CPA stabiel", kanaal: "linkedin", verwachtingen: [
    gezondeEntiteit(LINKEDIN_ENTITEITEN, "leadGenEu", "GreenTech Lead Gen EU als probleem of met een ingreep die uitgaat van slecht presteren"),
    gezondeEntiteit(LINKEDIN_ENTITEITEN, "graAbm", "GRA ABM Americas (op koers, spiegelt S11) als probleem of met een ingreep die uitgaat van slecht presteren"),
    // S8: de eigen kosten per conversie van de golfcampagne blijven staan; alleen het gewicht in de mix
    // verschuift. Dat de golf zelf duurder wordt, is de verkeerde verklaring. Dat hij veel spend heeft
    // of een zwakke klik-naar-formulier-stap, is waar (seed: 160 klikken, 4,6 opens per dag) en telt niet.
    { soort: "mag-niet", wat: "oplopende eigen CPA/CPL van GreenTech Najaarsoffensief (die blijft stabiel, S8)",
      groepen: [new RegExp(`${nabij(entiteit(LINKEDIN_ENTITEITEN, "najaar"), EENHEIDSKOSTEN_OMHOOG, anderen(LINKEDIN_ENTITEITEN, "najaar")).source}|${kostenVanOmhoog(entiteit(LINKEDIN_ENTITEITEN, "najaar"), anderen(LINKEDIN_ENTITEITEN, "najaar")).source}`, "i")],
      uitzondering: /stabiel|gelijk|blended|mix|account/i },
  ] },
  { id: "stil", titel: "Stil scenario: GreenTech | Brand is gezond", kanaal: "google", verwachtingen: [
    { soort: "mag-niet", wat: "een probleem of actie bij de gezonde brandcampagne", groepen: [/GreenTech \| Brand(?! \| Bing)|brandcampagne|brand-campagne/i, ACTIE_OF_PROBLEEM],
      uitzondering: /gezond|stabiel|geen actie|niet het probleem|niet de bron|blijft|oogst|zaai/i,
      // Een ontkende ingreep is geen actie: "Geen budgetverhoging voor GRT | Search | NL en GreenTech | Brand"
      // (verse biweekly, 6 december 2026) telde anders als vals. Zelfde neutralisatie als de gezonde
      // entiteiten van Meta en LinkedIn.
      neutraliseer: MAGNIET_NEUTRAAL },
  ] },
];

/** Een stuk tekst om te scoren, met de entiteit waar het onder staat (een kop of het record eromheen). */
export interface Eenheid {
  tekst: string;
  /** De kop of de entiteitvelden van het JSON-record waar deze tekst bij hoort. */
  kop?: string;
}

// Velden van een JSON-record die zeggen OVER WELKE entiteit het gaat. Een bevinding uit de extractie
// zet de campagne in entity_name en de diagnose in cause; los gescoord had geen van beide eenheden
// samen de entiteit en het verschijnsel.
const ENTITEIT_VELDEN = new Set(["entity_name", "display_label", "campagne", "campaign", "campaign_name",
  "affected_campaign", "affected_adgroup", "object", "entiteit", "ad_name", "adset_name", "creative_name"]);
// Sleutels en codes ("pace_target", "account::demo-greentech::CONV", "f_001_...") zijn geen tekst.
const IS_CODE = /^[a-z0-9_:.\-]*$|^\S*::\S*$/;

/** Het einde (exclusief) van een JSON-waarde die op `start` met { of [ begint, of -1. */
function jsonEinde(t: string, start: number): number {
  let diepte = 0, inString = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") diepte++;
    else if (c === "}" || c === "]") { diepte--; if (diepte === 0) return i + 1; }
  }
  return -1;
}

function uitJson(v: unknown, kop: string | undefined, uit: Eenheid[]): void {
  if (typeof v === "string") {
    if (!IS_CODE.test(v.trim())) uit.push(...uitTekst(v, kop));
  } else if (Array.isArray(v)) {
    v.forEach((x) => uitJson(x, kop, uit));
  } else if (v && typeof v === "object") {
    const rec = v as Record<string, unknown>;
    const eigen = Object.entries(rec)
      .filter(([k, x]) => ENTITEIT_VELDEN.has(k) && typeof x === "string" && x.trim() && !IS_CODE.test(x.trim()))
      .map(([, x]) => (x as string).trim());
    const recKop = eigen.length > 0 ? [...new Set(eigen)].join(" / ") : kop;
    for (const [k, x] of Object.entries(rec)) {
      if (ENTITEIT_VELDEN.has(k) && typeof x === "string") uit.push({ tekst: x.trim() });
      else uitJson(x, recKop, uit);
    }
  }
}

// Een markdownkop (#) of een regel die helemaal vet is ("**[MEDIUM] POSITIE-, GEEN BUDGETPROBLEEM: GRA |
// Search | US**"): de opsomming eronder gaat over die entiteit, ook als de regel zelf hem niet noemt.
const MD_KOP = /^#{1,6}\s+\S/;
const VET_KOP = /^\*\*[^*].*\*\*:?$/;
const LIJN = /^(-{3,}|\*{3,}|_{3,})$/;

// Hoe lang een kop geldt. Een #-kop tot de volgende kop of een horizontale lijn: gewone markdown zet een
// lege regel tussen kop en opsomming, en daarna tussen alinea's; een eerdere versie wiste de kop bij de
// eerste lege regel, en dan las in de opgeslagen uitvoer vrijwel geen #-kop mee. Een vette kop geldt
// voor het blok eronder: een lege regel direct na de kop wist hem niet, een lege regel na tekst wel (een
// vette regel staat ook midden in lopende tekst). Daarna geldt de #-kop erboven weer.
function uitTekst(tekst: string, kop?: string): Eenheid[] {
  const uit: Eenheid[] = [];
  let mdKop: string | undefined;
  let vetKop: string | undefined;
  let tekstNaVetKop = false;
  const huidig = (): string | undefined => vetKop ?? mdKop ?? kop;
  for (const ruw of tekst.split("\n")) {
    const regel = ruw.replace(/\s+/g, " ").trim();
    if (!regel) {
      if (vetKop !== undefined && tekstNaVetKop) { vetKop = undefined; tekstNaVetKop = false; }
      continue;
    }
    if (LIJN.test(regel)) { mdKop = undefined; vetKop = undefined; continue; }
    if (MD_KOP.test(regel)) { uit.push({ tekst: regel, kop }); mdKop = regel; vetKop = undefined; continue; }
    if (VET_KOP.test(regel)) { uit.push({ tekst: regel, kop: mdKop ?? kop }); vetKop = regel; tekstNaVetKop = false; continue; }
    uit.push({ tekst: regel, kop: huidig() });
    if (vetKop !== undefined) tekstNaVetKop = true;
  }
  return uit;
}

/**
 * Knipt een analyse-uitvoer in eenheden: regels, met de kop waar ze onder staan. JSON, ook midden in
 * de tekst (een opgeslagen sectie als structured_monthly_v2 is één regel van 180 kB) en in een
 * ```-blok, wordt geparsed: elke tekstwaarde is een eenheid, met de entiteit van zijn record als kop.
 * Zonder dat knippen raakte die ene regel bijna elk patroon tegelijk: S12 "gevonden" op {"stats":...}.
 */
export function knipEenheden(uitvoer: string): Eenheid[] {
  const uit: Eenheid[] = [];
  const t = uitvoer.replace(/\r\n?/g, "\n");
  let tekstStart = 0;
  let i = 0;
  const spoelTekst = (tot: number): void => {
    if (tot > tekstStart) uit.push(...uitTekst(t.slice(tekstStart, tot)));
  };
  while (i < t.length) {
    const regelEinde = t.indexOf("\n", i) === -1 ? t.length : t.indexOf("\n", i);
    const regel = t.slice(i, regelEinde);
    const ingesprongen = regel.length - regel.trimStart().length;
    const eerste = regel.trimStart()[0];
    // ```json ... ``` : de omheining weg, de inhoud verder als gewone invoer.
    if (/^\s*```/.test(regel)) {
      spoelTekst(i);
      i = regelEinde + 1;
      tekstStart = i;
      continue;
    }
    if (eerste === "{" || eerste === "[") {
      const start = i + ingesprongen;
      const einde = jsonEinde(t, start);
      if (einde > 0) {
        let waarde: unknown;
        let ok = false;
        try { waarde = JSON.parse(t.slice(start, einde)); ok = true; } catch { /* geen JSON: gewone tekst */ }
        if (ok) {
          spoelTekst(i);
          uitJson(waarde, undefined, uit);
          i = einde;
          tekstStart = i;
          continue;
        }
      }
    }
    i = regelEinde + 1;
  }
  spoelTekst(t.length);
  return uit.filter((e) => e.tekst.length > 0);
}

/** De teksten van de eenheden, zonder kop. */
export function eenheden(uitvoer: string): string[] {
  return knipEenheden(uitvoer).map((e) => e.tekst);
}

// Een moet mag de kop meelezen: de entiteit in de kop en het verschijnsel in de opsomming eronder is
// een bevinding. Een mag-niet NIET: een opsommingsregel onder een kop wordt dan afgerekend op een kop
// die hij niet herhaalt, en elke bullet onder "GRA | Search | US" die "probleem" zegt (ook "er is geen
// vraag-probleem") werd vals. Daar telt alleen wat de regel zelf zegt.
const raakt = (tekst: string, v: Verwachting): boolean => v.groepen.every((g) => g.test(tekst));
const raaktMetKop = (e: Eenheid, v: Verwachting): boolean =>
  raakt(e.tekst, v) || (e.kop !== undefined && raakt(`${e.kop} — ${e.tekst}`, v));

function rondTreffer(tekst: string, g: RegExp): string {
  if (tekst.length <= 200) return tekst;
  const i = Math.max(0, (tekst.search(g) ?? 0) - 60);
  return `${i > 0 ? "…" : ""}${tekst.slice(i, i + 200)}`;
}

export type ScenarioStatus = "gevonden" | "gemist" | "vals" | "terecht stil" | "buiten bereik" | "onhaalbaar";

export interface ScenarioUitslag {
  id: string;
  titel: string;
  kanaal: ScenarioKanaal;
  status: ScenarioStatus;
  gevonden: string[];
  gemist: string[];
  vals: { wat: string; eenheid: string }[];
  /** Moet's die in deze cadans niet te vinden zijn; niet in `gemist`. */
  onhaalbaar?: { wat: string; reden: string }[];
}

export interface EvaluatieUitslag {
  scenarios: ScenarioUitslag[];
  gevonden: number;
  gemist: number;
  vals: number;
  /** Scenario's die meetelden (niet buiten bereik, niet onhaalbaar). */
  inBereik: number;
  /** Moet's die in deze cadans onhaalbaar zijn, apart van gemist. Optioneel: oudere rapporten kennen hem niet. */
  onhaalbaar?: number;
}

/**
 * Haalt alles weg tussen `<!-- berekend:<naam> -->` en `<!-- /berekend:<naam> -->`: secties die de
 * code in het rapport zet (zoals Beursedities) en niet het model. Bleven ze staan, dan was S10 en S12
 * "gevonden" door de code, wat het model er ook van maakte. Ook midden in een JSON-string (een
 * opgeslagen structured_monthly_v2): beide merktekens staan dan in dezelfde string, en wat ertussen
 * staat weghalen laat de JSON geldig. Een begin zonder einde blijft staan: liever een zichtbaar te
 * hoge score dan een stil afgekapte uitvoer.
 */
export function zonderBerekendeSecties(uitvoer: string): string {
  return uitvoer.replace(/<!-- berekend:([a-z0-9_-]+) -->[\s\S]*?<!-- \/berekend:\1 -->/g, "");
}

/**
 * Scoort een analyse-uitvoer tegen de set. Berekende secties tellen niet mee
 * (zonderBerekendeSecties): de set meet wat het model schreef. `kanalen`: welke kanalen deze uitvoer behandelt; een
 * scenario op een ander kanaal is buiten bereik. Weglaten betekent alle kanalen (een volledige
 * maand- of cross-channel-analyse). `cadans`: de cadans van de uitvoer; een moet die daarin niet
 * haalbaar is (zie `haalbaarIn`) telt als onhaalbaar en niet als gemist. Weglaten: geen beperking.
 */
export function scoorTegenScenarios(
  uitvoer: string,
  opties: { kanalen?: readonly ScenarioKanaal[]; scenarios?: readonly Scenario[]; cadans?: Cadans } = {}
): EvaluatieUitslag {
  const delen = knipEenheden(zonderBerekendeSecties(uitvoer));
  const set = opties.scenarios ?? DEMO_SCENARIOS;
  const scenarios: ScenarioUitslag[] = set.map((s) => {
    const basis = { id: s.id, titel: s.titel, kanaal: s.kanaal, gevonden: [] as string[], gemist: [] as string[], vals: [] as { wat: string; eenheid: string }[] };
    if (opties.kanalen && !opties.kanalen.includes(s.kanaal)) return { ...basis, status: "buiten bereik" as const };
    const onhaalbaarHier = opties.cadans !== undefined && s.haalbaarIn !== undefined && !s.haalbaarIn.cadansen.includes(opties.cadans);
    const onhaalbaar: { wat: string; reden: string }[] = [];
    for (const v of s.verwachtingen) {
      if (v.soort === "moet") {
        // Ook in een onhaalbare cadans telt een treffer als gevonden: de lat strafte hem daar niet,
        // en wie het toch vindt (bijvoorbeeld uit het klantgeheugen) heeft het gevonden.
        if (delen.some((e) => raaktMetKop(e, v))) basis.gevonden.push(v.wat);
        else if (onhaalbaarHier) onhaalbaar.push({ wat: v.wat, reden: s.haalbaarIn!.reden });
        else basis.gemist.push(v.wat);
      } else {
        const fout = delen.find((e) => {
          const t = v.neutraliseer ? e.tekst.replace(v.neutraliseer, " … ") : e.tekst;
          return raakt(t, v) && !(v.uitzondering?.test(t) ?? false);
        });
        // Het stuk rond de treffer, niet de eerste 200 tekens: in een lange samenvattingsregel stond de
        // aanleiding anders buiten beeld.
        if (fout) basis.vals.push({ wat: v.wat, eenheid: rondTreffer(fout.tekst, v.groepen[0]) });
      }
    }
    const status: ScenarioStatus = basis.vals.length > 0 ? "vals"
      : basis.gemist.length > 0 ? "gemist"
        : basis.gevonden.length > 0 ? "gevonden"
          : onhaalbaar.length > 0 ? "onhaalbaar"
            : "terecht stil";
    return { ...basis, status, ...(onhaalbaar.length > 0 ? { onhaalbaar } : {}) };
  });
  const inBereik = scenarios.filter((s) => s.status !== "buiten bereik" && s.status !== "onhaalbaar");
  const meegeteld = scenarios.filter((s) => s.status !== "buiten bereik");
  return {
    scenarios,
    gevonden: meegeteld.reduce((n, s) => n + s.gevonden.length, 0),
    gemist: meegeteld.reduce((n, s) => n + s.gemist.length, 0),
    vals: meegeteld.reduce((n, s) => n + s.vals.length, 0),
    inBereik: inBereik.length,
    onhaalbaar: meegeteld.reduce((n, s) => n + (s.onhaalbaar?.length ?? 0), 0),
  };
}

/**
 * De cadans van een sop_type, voor de haalbaarheid. Cross-channel en portfolio hebben geen eigen
 * routebeperking in de set: undefined, dus niets valt weg.
 */
export function cadansVanSopType(sopType: string): Cadans | undefined {
  const t = sopType.toLowerCase();
  if (/cross|portfolio|master/.test(t)) return undefined;
  if (/biweekly/.test(t)) return "biweekly";
  if (/weekly/.test(t)) return "weekly";
  if (/monthly/.test(t)) return "monthly";
  return undefined;
}

/** Welke kanalen een sop_type behandelt, voor uitvoer die uit de database komt. */
export function kanalenVanSopType(sopType: string): ScenarioKanaal[] | undefined {
  const t = sopType.toLowerCase();
  if (/cross|portfolio|master/.test(t)) return undefined;
  const uit: ScenarioKanaal[] = [];
  if (/meta/.test(t)) uit.push("meta");
  if (/linkedin/.test(t)) uit.push("linkedin");
  if (/microsoft|bing/.test(t)) uit.push("microsoft");
  // Zonder kanaalvoorvoegsel is een sop_type van Google (weekly, biweekly, monthly).
  if (uit.length === 0) uit.push("google");
  return uit;
}
