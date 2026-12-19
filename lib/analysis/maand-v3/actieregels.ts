// DE ACTIES LANGS DE EIGEN REGELS (jury maandrun 11 december 2026, fout d en verbeterpunt 4).
//
// In de run van 11 december spraken de acties de eigen lijst "Wat we nu bewust niet doen" tegen:
//   - "Sluit product X uit", terwijl de lijst zei: "Producten zonder verkoop niet verwijderen of uitsluiten".
//   - "Pauzeer advertentie A en hevel over naar de beter converterende B" op 0,21 tegen 3 conversies, terwijl de lijst zei:
//     "Geen oordeel op conversies zolang de meting rood is" en bijsturen pas na de piek.
//   - "Bouw doelgroeplijsten ter voorbereiding op de nieuwe remarketingstructuur", terwijl die structuur (een nieuwe
//     remarketingcampagne) er sinds acht dagen stond en de wijzigingsdiagnose dat zelf meldde.
//   - Vier van de vijf acties gaven dezelfde reden ("versnipperd"), ook waar die niet bij paste.
//
// Deze poort legt elke gekozen actie tegen die regels en past haar aan, in plaats van haar stil te laten staan:
//   uitsluiten        wordt een eigen productgroep met een laag bod (de regel geen_producten_verwijderen);
//   oordeel op conv.  krijgt "pas na de meetfix (en na de piek)" bij Wanneer (geen_conversieoordeel);
//   al gebouwd        wordt "evalueer vanaf <datum>" (de wijzigingsdiagnose, A-08);
//   waarom            komt uit de diagnose die bij de laag van de actie hoort (waaromVoor), niet uit de zwaarste
//                     diagnose die de campagne toevallig noemt.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__actieregels_test.ts.

import type { ActieLaag } from "./actielagen";
import { heleZinnenTot } from "@/lib/util/tekst";
import { MEETOBJECT } from "@/lib/analysis/maand-aanbevelingen";
import type { Diagnose, PoortRegelId } from "./diagnose-types";

/** De velden van een actierij die deze poort leest en aanpast (Actierij in format.ts). */
export interface RegelRij {
  campagne: string;
  ingreep: string;
  waarom: string;
  wanneer: string;
  laag: ActieLaag;
  waaromNuZo: string;
  conflicten: string[];
  bijSucces: string;
  bijMislukking: string;
  verwachtEffect: string;
  risico: string;
}

export interface RegelContext {
  /** De verboden van de diagnoses (wat er onder "Wat we nu bewust niet doen" staat). */
  verboden: ReadonlySet<PoortRegelId>;
  /** De datum na de piek ("30 december 2026"), als de focusmaand een piek is; null anders. */
  naPiek: string | null;
  diagnoses: readonly Diagnose[];
  /**
   * Het campagnetype (SEARCH, PERFORMANCE_MAX, ...) uit de stand van het account (accountstand.ts); weggelaten of null: de
   * naam beslist ("PMax", "Performance Max"). Jury maandrun 18 december 2026: in Performance Max bestaat geen bod per
   * productgroep.
   */
  campagneType?: (naam: string) => string | null;
  /**
   * Is dit (id of titel, kleine letters) een product uit de productrijen? Gegeven: een naam tussen aanhalingstekens telt
   * alleen als product als hij daar staat (jury maandrun 19 december 2026, verbeterpunt 1). Weggelaten: geen toets.
   */
  productBekend?: (sleutel: string) => boolean;
}

export interface RegelUitkomst<T extends RegelRij> {
  rij: T;
  /** Wat er veranderde, voor de bijlage ("keuze van de acties"); leeg als niets. */
  notities: string[];
}

// Jury 19 december 2026, punt 3: geen "…" midden in een woord in "Keuze van de acties"; hele zinnen (heleZinnenTot).
const kortNaam = (t: string) => heleZinnenTot(t, 80);

// ── Uitsluiten van een product ───────────────────────────────────────────────

// Jury maandrun 19 december 2026, verbeterpunt 1: "item_id" (met een liggend streepje) telde niet als item-id, en dan nam de
// code de eerste tekst tussen aanhalingstekens: "Sluit item_id <product> uit ... of ken custom_label_0 'bleeder' toe" gaf
// "(product: bleeder)", een labelwaarde in plaats van het product.
const ITEM_ID = String.raw`item[\s_-]*id`;
const PRODUCT = new RegExp(String.raw`\bproduct\w*|\b${ITEM_ID}\b|\bartikel\w*|\bSKU\b|\bshopify_`, "i");
/** Vlak vóór een waarde tussen aanhalingstekens: een label of een labelveld ("custom_label_0 'x'", "label 'x'"), geen product. */
const LABEL_VOOR = /\b(?:custom[\s_-]*label\w*|aangepast(?:e)?\s+label\w*|label\w*|categor\w*|merk|brand|productgroep\w*|productfilter\w*)\s*[:=]?\s*$/i;

/**
 * Het id van het product dat een ingreep noemt: een id (shopify_..., "item_id x", "Item ID x", "SKU x"), anders de eerste
 * naam tussen aanhalingstekens die geen labelwaarde is. Met `bekend` (de productrijen: id of titel, in kleine letters) telt
 * een naam tussen aanhalingstekens alleen als hij een bekend product is. Zuiver.
 */
export function productIdUitTekst(t: string, bekend?: (sleutel: string) => boolean): string | null {
  const id = /\b(shopify_[\w-]+)/i.exec(t)?.[1]
    ?? new RegExp(String.raw`\b(?:${ITEM_ID}|SKU|artikel(?:nummer)?)\s*[:=]?\s+['"‘“]?([\w.-]{2,60})`, "i").exec(t)?.[1];
  if (id) return id.trim();
  for (const m of t.matchAll(/['"‘“]([^'"’”]{2,60})['"’”]/g)) {
    if (LABEL_VOOR.test(t.slice(0, m.index ?? 0))) continue;
    const naam = m[1].trim();
    if (bekend && !bekend(naam.toLowerCase())) continue;
    return naam;
  }
  return null;
}

/**
 * Het product dat een ingreep noemt, voor de klant: de productnaam met het id erachter als de ingreep beide noemt
 * ("Sluit product Bank Alfa.example (shopify_us_1_2) uit" -> "Bank Alfa.example (shopify_us_1_2)"); anders het id (review
 * r11, klein punt: in de klantlaag stond alleen "shopify_us_..."). Zuiver.
 */
export function productUitTekst(t: string, bekend?: (sleutel: string) => boolean): string | null {
  const id = productIdUitTekst(t, bekend);
  if (!id) return null;
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const naam = new RegExp(`\\b(?:product|artikel)\\s+(?:['"‘“])?([^()'"‘’“”]{3,80}?)(?:['"’”])?\\s*\\(\\s*(?:item[\\s_-]*id\\s*:?\\s*)?${esc}\\s*\\)`, "i").exec(t)?.[1]?.trim();
  return naam && !/^(?:id|item|sku)$/i.test(naam) ? `${naam} (${id})` : id;
}
const UITSLUITEN = /\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bexclu\w*/i;

// ── Een oordeel op conversies ────────────────────────────────────────────────

// Een ingreep die stuurt op conversies van een object: pauzeren, verlagen, overhevelen of stoppen OMDAT iets (niet of
// beter) converteert. Kijken, testen of meten valt er niet onder.
const STUURT = /\bpauzeer\w*|\bpauzeren\b|\bverlaag\w*|\bhevel\w*|\bverschuif\w*|\bverplaats\w*|\bstop\w*|\buitzet\w*|\bzet\s+\S+\s+uit\b/i;
const OP_CONVERSIES = /\bconverte\w*|\bconversie\w*|\bconversies\b|\bCVR\b|\bCPA\b|\bkosten per (?:conversie|lead|order|verkoop)\b|\bzonder (?:een enkele )?conversie/i;

// Een bod per apparaat, uur, dag of regio, of een verschuiving van budget tussen segmenten.
const SEGMENT_BOD = /\b(?:apparaat\w*|mobiel\w*|mobile|desktop|tablet\w*|uur\w*|dagdeel\w*|avond\w*|nacht\w*|regio\w*|locatie\w*|staten)\b[^.;]*\b(?:bod\w*|bied\w*|aanpassing\w*|verschuiv\w*|verschuif\w*)|\b(?:bod\w*|bied\w*)aanpassing\w*\b[^.;]*\b(?:apparaat\w*|mobiel\w*|desktop|uur\w*|regio\w*|locatie\w*)/i;
const OP_VERKOPEN_OF_BUDGET = /\bop\s+(?:gemeten\s+)?verkopen\b|\bROAS op verkopen\b|\bbudgetverlies\b|\bverloren\s+(?:op|door)\s+budget\b/i;
const PMAX_NAAM = /\bp-?max\b|\bperformance\s*max\b/i;
const isPmax = (campagne: string, type?: (naam: string) => string | null): boolean => {
  const t = type?.(campagne);
  return t ? /PERFORMANCE_MAX/i.test(t) : PMAX_NAAM.test(campagne);
};

// ── Iets bouwen dat er al staat ─────────────────────────────────────────────

// Alleen het bouwen of aanmaken van een campagne, structuur, lijst of assetgroep (review 11 december, I2: "zet ... op" en
// "opzet" lieten "Zet een frequentielimiet op" en de eigen detectortekst "Opzet nalopen" meetellen).
const BOUWT = /\b(?:bouw\w*|maak|maakt|aanmaken|creëer\w*|richt|start|lanceer\w*)\b[^.;]{0,80}?\b(?:\w*campagne\w*|\w*structuur\w*|\w*lijst(?:en)?\b|\w*doelgroep\w*|assetgroep\w*|asset group\w*|remarketing\w*)|\bnieuwe\s+(?:\w+\s+){0,2}(?:\w*structuur|\w*campagne|opzet)\b|\bvoorbereiding\s+op\b|\bherstructur\w*/i;
// Een ingreep op een bod, limiet, budget of uitsluiting is nooit "iets bouwen dat er al staat".
const NOOIT_GEBOUWD = /\bbod\w*|\bbied\w*|\bboden\b|\blimiet\w*|\bfrequentie\w*|\bbudget\w*|\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bnegatie\w*|\bexclu\w*|\bt-?cpa\b|\bt-?roas\b/i;

/** De kern van een campagnenaam: kleine letters, zonder nummers, datums en scheidingstekens ("Remarketing #3" -> "remarketing"). */
export function naamKern(naam: string): string {
  return naam.toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/#\s*\d+|\b\d{2,4}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\b/g, " ")
    .replace(/[|/\\\-_:,.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Een nieuwe campagne die hetzelfde is als wat de actie wil bouwen. De kern van die campagne moet in de ingreep staan
 * (helemaal, of bij een gelijke naamkern van het object het eerste woord ervan: "remarketingstructuur" bij "Remarketing
 * #3"): een gelijke objectkern alleen zette ook "Zet het bod op mobiel op -20%" om (review 11 december, I2).
 */
function alGebouwd(rij: RegelRij, nieuw: readonly string[]): string | null {
  if (!BOUWT.test(rij.ingreep) || NOOIT_GEBOUWD.test(rij.ingreep)) return null;
  const object = naamKern(rij.campagne);
  const ingreep = rij.ingreep.toLowerCase();
  for (const n of nieuw) {
    if (n.trim().toLowerCase() === rij.campagne.trim().toLowerCase()) continue;
    const kern = naamKern(n);
    if (kern.length < 4) continue;
    const eersteWoord = kern.split(" ")[0];
    if (ingreep.includes(kern) || (kern === object && eersteWoord.length >= 4 && ingreep.includes(eersteWoord))) return n;
  }
  return null;
}

// ── Waarom: de diagnose die bij de laag hoort ───────────────────────────────

/** Welke detectoren de reden geven voor een actie in deze laag. */
const DETECTOREN_PER_LAAG: Record<ActieLaag, readonly Diagnose["detector"][]> = {
  meting: ["meting", "breuk"],
  feed: ["productdata", "aanbod"],
  doelgroepen: ["remarketing"],
  structuur: ["structuur", "bieden"],
  hygiene: ["uitsluitingen", "beleid", "overlap", "productdata"],
  bijsturing: ["verlies", "budget", "bieden", "aanbod"],
  evaluatie: ["wijzigingen"],
};

const ERNST: Record<Diagnose["uitkomst"], number> = { rood: 0, oranje: 1, groen: 2, niet_beoordeeld: 3 };
const gelijk = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * De diagnose die uitlegt waarom een actie in deze laag op dit object nodig is: eerst een diagnose van een detector die
 * bij de laag hoort en het object noemt, dan een van die detectoren zonder object (de meting gaat over het account).
 * Null: geen diagnose die bij de laag past; dan zegt de actie waar ze vandaan komt, niet een reden die er niet bij hoort.
 */
export function diagnoseVoorLaag(object: string, laag: ActieLaag, diagnoses: readonly Diagnose[]): Diagnose | null {
  const passend = DETECTOREN_PER_LAAG[laag] ?? [];
  const telt = (d: Diagnose) => d.uitkomst === "rood" || d.uitkomst === "oranje";
  const sorteer = (xs: Diagnose[]) => [...xs].sort((a, b) => passend.indexOf(a.detector) - passend.indexOf(b.detector) || ERNST[a.uitkomst] - ERNST[b.uitkomst]);
  const metObject = diagnoses.filter((d) => telt(d) && passend.includes(d.detector) && (d.campagnes ?? []).some((c) => gelijk(c, object)));
  if (metObject.length > 0) return sorteer(metObject)[0];
  const zonder = diagnoses.filter((d) => telt(d) && passend.includes(d.detector) && (laag === "meting" || laag === "feed" || laag === "doelgroepen"));
  return zonder.length > 0 ? sorteer(zonder)[0] : null;
}

// ── De poort ────────────────────────────────────────────────────────────────

/**
 * Legt één gekozen actie langs de eigen regels (zie de kop). De meetactie zelf en een evaluatie gaan ongemoeid door.
 */
export function legLangsEigenRegels<T extends RegelRij>(rij: T, ctx: RegelContext): RegelUitkomst<T> {
  const notities: string[] = [];
  let uit: T = { ...rij, conflicten: [...rij.conflicten] };
  // De meetactie zelf (het meetobject) en een evaluatie gaan ongemoeid door. Een actie in de laag meting op een campagne
  // ("Bouw ... GA4-doelgroeplijsten op ter voorbereiding op de nieuwe remarketingstructuur") gaat wel langs "al gebouwd"
  // (review 11 december, I1), niet langs de conversieregel: een meetactie wacht niet op zichzelf.
  if (uit.laag === "evaluatie" || uit.campagne === MEETOBJECT || /conversiemeting/i.test(uit.campagne)) return { rij: uit, notities };

  // 1. Al gebouwd in de laatste weken: evalueren vanaf de datum van de wijzigingsdiagnose, niet opnieuw bouwen.
  const wijz = ctx.diagnoses.find((d) => d.detector === "wijzigingen" && d.recent);
  const gebouwd = wijz?.recent ? alGebouwd(uit, wijz.recent.nieuweCampagnes) : null;
  if (gebouwd && wijz?.recent) {
    notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): "${gebouwd}" staat er al (${wijz.id}); evalueren vanaf ${wijz.recent.evaluatieVanaf} in plaats van bouwen`);
    uit = {
      ...uit,
      campagne: gebouwd,
      ingreep: `"${gebouwd}" staat er al (de eigen wijziging van de laatste weken): evalueren, niet opnieuw bouwen; daarna pas beslissen over "${rij.campagne}"`,
      waarom: wijz.label,
      wanneer: `conversies vanaf ${wijz.recent.evaluatieVanaf}`,
      laag: "evaluatie",
      waaromNuZo: "Het bureau of de klant bouwde dit zelf; de wijzigingsgeschiedenis laat het zien",
      verwachtEffect: "Een eerlijk oordeel over de nieuwe opzet; geen bedrag",
      risico: "Opnieuw bouwen vóór de evaluatie maakt het effect van beide onmeetbaar",
      bijSucces: "De nieuwe opzet werkt: dan pas de oude afbouwen of aanpassen",
      bijMislukking: "Evalueren kost niets; wat tegenvalt, wordt dan pas een actie",
    };
    return { rij: uit, notities };
  }

  if (uit.laag === "meting") return { rij: uit, notities };

  // 2. Een product uitsluiten terwijl de eigen regel zegt: niet uitsluiten, maar een eigen groep met een laag bod.
  // Jury maandrun 18 december 2026: het oorspronkelijke voorstel staat in de bijlage (de notitie), niet in de klantlaag; en in
  // Performance Max bestaat geen bod per productgroep: daar een aangepast label naar een eigen assetgroep of campagne.
  if (ctx.verboden.has("geen_producten_verwijderen") && PRODUCT.test(uit.ingreep) && UITSLUITEN.test(uit.ingreep)) {
    const pmax = isPmax(rij.campagne, ctx.campagneType);
    notities.push(`"${rij.ingreep.replace(/\s+/g, " ").trim()}" (${rij.campagne}): uitsluiten wordt ${pmax ? "een aangepast label naar een eigen assetgroep of campagne (Performance Max kent geen bod per productgroep)" : "een eigen productgroep met een laag bod"} (geen_producten_verwijderen)`);
    // Welk product: zonder het voorstel moet de ingreep het product nog wel noemen (anders "het product" zonder object).
    const welk = productUitTekst(uit.ingreep, ctx.productBekend);
    uit = {
      ...uit,
      ingreep: (pmax
        ? "Het product niet uitsluiten maar met een aangepast label (custom label) naar een eigen assetgroep of campagne met een eigen doel zetten, zodat het terug kan als het gaat lopen"
        : "Het product niet uitsluiten maar in een eigen productgroep met een laag bod zetten, zodat het terug kan als het gaat lopen") + (welk ? ` (product: ${welk})` : ""),
      risico: pmax ? "Laag: het product blijft zichtbaar onder een eigen doel en kan terug" : "Laag: het product blijft zichtbaar tegen een lager bod en kan terug",
    };
  }

  // 3. Een oordeel op conversies terwijl de telling niet klopt (of in de piek): pas na de meetfix en na de piek.
  const tellingKapot = ctx.verboden.has("geen_conversieoordeel");
  // Jury maandrun 18 december 2026 ("actie 4 spreekt de eigen bewust-niet-lijst tegen"): een bodaanpassing per segment of
  // een verschuiving tussen segmenten IS een oordeel op conversies, ook als de tekst dat woord niet noemt (de reden was de
  // CPA per apparaat). Alleen als de tekst zelf op gemeten verkopen of op budgetverlies rust, niet.
  const segmentOordeel = tellingKapot && uit.laag === "bijsturing" && SEGMENT_BOD.test(uit.ingreep) && !OP_VERKOPEN_OF_BUDGET.test(uit.ingreep);
  // Een bodaanpassing per segment stuurt per definitie ("stel een mobiele bodaanpassing in van -20%" noemt geen STUURT-werkwoord).
  if ((tellingKapot || ctx.naPiek) && ((STUURT.test(uit.ingreep) && OP_CONVERSIES.test(uit.ingreep)) || segmentOordeel) && !/\bpas\s+na\s+de\s+meetfix\b/i.test(uit.wanneer)) {
    const piek = ctx.naPiek ? (/^\d/.test(ctx.naPiek) ? `niet vóór ${ctx.naPiek}` : `na ${ctx.naPiek}`) : "";
    const wanneer = [tellingKapot ? "pas na de meetfix" : "", piek].filter(Boolean).join(" en ");
    notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): een oordeel op conversies, dus ${wanneer}${tellingKapot ? " (geen_conversieoordeel)" : " (na de piek)"}`);
    // "nu" uit het oude moment eruit (jury 18 december: "pas na de meetfix ...; Nu" sprak zichzelf tegen).
    const oud = uit.wanneer.replace(NU_VOORAAN, "").replace(/^[;,]\s*/, "").trim();
    uit = { ...uit, wanneer: `${wanneer}: dit oordeel rust op de conversies${oud ? `; ${oud}` : ""}` };
  }
  return { rij: uit, notities };
}

// ── "Wanneer" volgt de piek en de eigen wijzigingen (jury maandrun 18 december 2026, verbeterpunt 2) ──────────────────
//
// Op alle drie de accounts stond "Nu" bij acties die het rapport zelf uitstelde: elke actie op het ene account droeg het
// conflict "recent zelf gewijzigd: eerst evalueren", en drie stonden toch op "Nu"; de meetactie van de andere twee
// stond op "nu" terwijl "Wat we nu bewust niet doen" zei: "Geen biedstrategie of primaire conversieactie
// wijzigen in de piek". Hier: een actie op een campagne met een eigen wijziging van de laatste weken krijgt de
// evaluatiedatum van die wijziging als moment, of valt weg als ze aan dezelfde hefboom zit (budget na een budgetwijziging,
// doel na een doelwijziging); en in de piek wacht elke bod-, doel-, meet- en productingreep tot na de piek.
// Uitzonderingen (tegenvoorbeelden in de test): een vastgesteld mechanisme met voorrang (de Catch-opzet: het herstel van
// vertoningen wacht niet), opruimwerk (uitsluitingen), een budgetstap (meer budget in de piek is geen strategiewissel) en
// een evaluatie.

// "bod" ook in een samenstelling ("apparaatbodaanpassing", "mobiele bodaanpassing"), maar niet in "aanbod".
const PIEK_INGREEP = /\bbod\w*|(?:apparaat|mobiel\w*|desktop|tablet|uur|dag|locatie|regio|zoekwoord)bod\w*|\bbied\w*|\bt-?roas\b|\bt-?cpa\b|\bdoel-?(?:roas|cpa)\b|\b(?:roas|cpa)-?doel\b|\bbiedstrategie\w*|\bprimair\w*|\bsecundair\w*|\bconversieactie\w*|\bproduct\w*|\bSKU\b|\bassetgroep\w*|\bcustom label\w*|\baangepast label\b/i;
/** Een stap in het budget zelf ("verhoog het dagbudget", "budget naar 102"), niet "budget verschuiven" met een bod. */
const BUDGET_STAP = /\b(?:verhoog|verlaag|verdubbel|halveer|zet|breng)\w*\s+(?:\w+\s+){0,4}(?:dag)?budget\w*|\b(?:dag)?budget\w*\s+(?:\w+\s+){0,3}(?:verhogen|verlagen|naar|omhoog|omlaag)\b/i;
const HEFBOOM: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [BUDGET_STAP, /\bbudget\b/i],
  [/\bt-?roas\b|\bt-?cpa\b|\bdoel-?(?:roas|cpa)\b|\b(?:roas|cpa)-?doel\b|\bbiedstrategie\w*/i, /\bbiedstrategie\b|\bdoel\b/i],
  [/\bpauzeer\w*|\bpauzeren\b|\bzet\b[^.;]*\buit\b|\bheractiveer\w*|\bzet\b[^.;]*\baan\b/i, /\bstatus\b|\bgepauzeerd\b|\bingeschakeld\b|\bverwijderd\b/i],
];
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const isoTekst = (iso: string) => { const [j, m, d] = iso.split("-").map(Number); return `${d} ${MAANDEN[m - 1] ?? ""} ${j}`; };
const NU_VOORAAN = /^\s*(?:nu|direct|meteen|deze\s+(?:maand|week))\b[,;]?\s*/i;
const MEETVENSTER = /\s*Wijzig niets anders aan .+? in dezelfde twee weken, zodat het effect te meten is\.\s*/;

/** Een tekst zonder de genoemde namen (ook tussen aanhalingstekens), om op de ingreep zelf te toetsen. Zuiver. */
export function zonderNamen(t: string, namen: readonly string[]): string {
  let uit = t;
  for (const n of namen) if (n && n.trim().length >= 3) uit = uit.split(n.trim()).join(" ");
  return uit.replace(/['"‘’“”]\s*['"‘’“”]/g, " ").replace(/\s{2,}/g, " ");
}

/** De laatste datum ("30 december 2026") in een tekst als YYYY-MM-DD, of null. */
function laatsteDatumIn(t: string): string | null {
  const ds = [...t.matchAll(/\b(\d{1,2}) (januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december) (\d{4})\b/g)]
    .map((m) => `${m[3]}-${String(MAANDEN.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`);
  return ds.length > 0 ? ds.sort().at(-1)! : null;
}

export interface WanneerContext {
  /** De datum na de piek ("30 december 2026"), "de piek", of null zonder piek (naPiekUitDiagnoses). */
  naPiek: string | null;
  diagnoses: readonly Diagnose[];
}

/**
 * Het moment van één gekozen actie tegen de piek en de eigen wijzigingen (zie de kop hierboven). Null als `rij`: de actie
 * valt weg (dezelfde hefboom als een wijziging die nog geëvalueerd moet worden). Zuiver.
 */
export function wanneerVolgtStand<T extends RegelRij>(rij: T, ctx: WanneerContext & { voorrang?: boolean; vanDiagnose?: boolean }): { rij: T | null; notities: string[] } {
  if (rij.laag === "evaluatie" || ctx.voorrang) return { rij, notities: [] };
  // De hefboom staat in de ingreep, niet in de campagnenaam ("... - tROAS 6.4" is geen doelingreep).
  const ingreep = zonderNamen(rij.ingreep, [rij.campagne]);
  const notities: string[] = [];
  const momenten: string[] = [];
  const isMeting = rij.laag === "meting" || rij.campagne === MEETOBJECT || /conversiemeting/i.test(rij.campagne);
  if (!isMeting) {
    const wijz = ctx.diagnoses.filter((d) => d.detector === "wijzigingen" && d.uitkomst === "oranje").flatMap((d) => d.recent?.perCampagne ?? []);
    // Een wijziging waarvan het verkeersvenster op de rapportdatum al voorbij is, houdt niets meer tegen (de volgende stap
    // mag dan; jury 18 december: "na de evaluatie ... vanaf 8 december" in een rapport van 18 december).
    const eigen = wijz.find((w) => gelijk(w.campagne, rij.campagne) && !w.voorbij);
    if (eigen) {
      const soorten = eigen.soorten.join(", ");
      const zelfde = HEFBOOM.some(([actie, wijziging]) => actie.test(ingreep) && wijziging.test(soorten));
      if (zelfde) {
        notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): weg, dezelfde hefboom als de eigen wijziging van ${isoTekst(eigen.datum)} (${soorten}); eerst die evalueren, verkeer vanaf ${eigen.verkeerVanaf}`);
        return { rij: null, notities };
      }
      momenten.push(`na de evaluatie van de eigen wijziging van ${isoTekst(eigen.datum)}, vanaf ${eigen.verkeerVanaf}`);
    }
  }
  const budgetstap = BUDGET_STAP.test(ingreep) && !/\bt-?roas\b|\bt-?cpa\b|\bdoel-?(?:roas|cpa)\b|\bbod\b|\bbied\w*/i.test(ingreep);
  // Een meetactie van de meetdiagnose zelf heeft haar moment al volgens de eigenaar (vraag 7, 10 december 2026: herstellen
  // en een nieuwe actie secundair naast de oude NU, alleen het primair zetten na de piek; meetfixActies). Alleen een
  // meetactie van het model ("zet X op secundair": een bestaande actie die meetelt) wacht hier op de piek.
  const eigenMoment = isMeting && ctx.vanDiagnose;
  if (ctx.naPiek && !eigenMoment && rij.laag !== "hygiene" && !budgetstap && PIEK_INGREEP.test(ingreep) && !/\bpiek\b|niet\s+vóór/i.test(rij.wanneer)) {
    const na = /^\d/.test(ctx.naPiek) ? `niet vóór ${ctx.naPiek} (na de piek)` : "na de piek";
    momenten.push(isMeting ? `nalopen nu; wijzigen ${na}` : na);
  }
  // Twee momenten: alleen het laatste telt ("na de evaluatie vanaf 31 december" maakt "niet vóór 30 december" overbodig).
  if (momenten.length === 2) {
    const [a, b] = momenten.map(laatsteDatumIn);
    if (a !== null && b !== null) momenten.splice(a >= b ? 1 : 0, 1);
  }
  if (momenten.length === 0) return { rij, notities };
  const venster = MEETVENSTER.exec(rij.wanneer)?.[0]?.trim() ?? "";
  const zonder = rij.wanneer.replace(MEETVENSTER, " ").trim();
  const nu = NU_VOORAAN.exec(zonder);
  const rest = nu ? zonder.slice(nu[0].length).trim() : zonder;
  const wanneer = [momenten.join("; "), rest].filter(Boolean).join(nu ? ", " : "; ") + (venster ? ` ${venster}` : "");
  notities.push(`"${kortNaam(rij.ingreep)}" (${rij.campagne}): wanneer wordt "${momenten.join("; ")}" (${momenten.some((m) => /evaluatie/.test(m)) ? "eigen wijziging" : ""}${momenten.length > 1 ? " en " : ""}${momenten.some((m) => /piek/.test(m)) ? "piek" : ""})`.replace("( en ", "("));
  return { rij: { ...rij, wanneer }, notities };
}

// ── Een reden uit de stap zelf (jury maandrun 18 december 2026, verbeterpunt 5) ─────────────────────────────────────
//
// Twee acties op een van de accounts kregen "niet genoemd: de stap geeft geen reden en de data zegt het niet", terwijl de stap
// het wel zei (de kosten van een product bij 0 conversies; de CPA op mobiel tegen desktop). Een actie zonder diagnose voor haar laag krijgt
// hier de zin uit haar stap die het object noemt en een getal heeft; zonder zo'n zin is er geen reden, en dan komt ze niet in
// de tabel (format.ts). Een aanbeveling zonder bronstap zoekt in alle stappen (review r11, punt 1).

const GENERIEK_OBJECT = /^(?:account|het account|account \(.*\)|conversiemeting.*)$/i;

/**
 * De tekst van een stap waarin de reden van een actie gezocht wordt: conclusie, verhaal, en de bevindingen als zin
 * ("vt-glas01: ROAS 2,41 (was 8,7)"). Een bevinding draagt het getal dat het verhaal soms alleen noemt zonder cijfer
 * (jury 18 december 2026: "inefficiënte SKU's zoals <id>" zonder getal, terwijl de bevinding de ROAS en de vorige ROAS had).
 * Zuiver.
 */
export function stapTekstVoorReden(step: { step_conclusion?: string | null; narrative?: string | null; findings?: ReadonlyArray<{ entity_name?: string | null; metric?: string | null; current_value?: number | null; previous_value?: number | null }> | null }): string {
  const nl = (v: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 2 }).format(v);
  const bevindingen = (step.findings ?? [])
    .filter((f) => f.entity_name && f.metric && typeof f.current_value === "number" && Number.isFinite(f.current_value))
    .map((f) => `${String(f.entity_name).trim()}: ${String(f.metric).trim()} ${nl(f.current_value as number)}${typeof f.previous_value === "number" && Number.isFinite(f.previous_value) ? ` (was ${nl(f.previous_value)})` : ""}.`);
  return [String(step.step_conclusion ?? ""), String(step.narrative ?? ""), ...bevindingen].filter((x) => x.trim()).join(" ");
}

/**
 * De eerste zin uit de bronstap (daarna de andere stappen) die het object of een genoemde term uit de ingreep noemt en een
 * getal bevat, met de stap waar hij staat. Zonder bronstap: in alle stappen, op volgorde (review r11, punt 1: in productie
 * droeg geen eindaanbeveling een bronstap, en dan viel elke modelactie zonder diagnose weg). Null zonder zo'n zin. Zuiver.
 */
export function stapzinMetStap(object: string, ingreep: string, bronstap: number | undefined, stapteksten: ReadonlyArray<{ stepNumber: number; tekst: string }>): { stap: number; zin: string } | null {
  // Eerst wat de ingreep zelf noemt (termen tussen aanhalingstekens, het product), dan het object: een zin over de hele
  // campagne is een zwakkere reden dan een zin over het product dat de actie raakt.
  const product = productIdUitTekst(ingreep);
  const termen = [...new Set([...[...ingreep.matchAll(/['"‘’“”]([^'"‘’“”]{4,80})['"‘’“”]/g)].map((m) => m[1].trim().toLowerCase()), ...(product ? [product.toLowerCase()] : [])])]
    .filter((n) => n.length >= 4 && !gelijk(n, object));
  const objectNaald = GENERIEK_OBJECT.test(object.trim()) || object === MEETOBJECT ? [] : [object.trim().toLowerCase()];
  const volgorde = bronstap
    ? [...stapteksten.filter((s) => s.stepNumber === bronstap), ...stapteksten.filter((s) => s.stepNumber !== bronstap)]
    : [...stapteksten].sort((a, b) => a.stepNumber - b.stepNumber);
  const zinnen = volgorde.flatMap((s) => s.tekst.replace(/\[Databasis:[^\]]*\]/g, " ").split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).map((zin) => ({ stap: s.stepNumber, zin })));
  // Een getal telt alleen BUITEN de namen ("tROAS 6.4" in de campagnenaam is geen cijfer over de campagne).
  const metGetal = (z: string, naalden: readonly string[]) => {
    let rest = z.toLowerCase();
    for (const n of [...termen, ...objectNaald]) rest = rest.split(n).join(" ");
    return naalden.some((n) => z.toLowerCase().includes(n)) && /\d/.test(rest);
  };
  for (const naalden of [termen, objectNaald]) {
    if (naalden.length === 0) continue;
    const z = zinnen.find((x) => metGetal(x.zin, naalden));
    if (z) return { stap: z.stap, zin: z.zin.replace(/\s+/g, " ").trim() };
  }
  return null;
}

/** Alleen de zin (zie stapzinMetStap). Zuiver. */
export function stapzinVoorObject(object: string, ingreep: string, bronstap: number | undefined, stapteksten: ReadonlyArray<{ stepNumber: number; tekst: string }>): string | null {
  return stapzinMetStap(object, ingreep, bronstap, stapteksten)?.zin ?? null;
}
