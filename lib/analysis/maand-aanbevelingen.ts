// De eindaanbevelingen van de maandanalyse uit de echte stapacties.
//
// WAAROM
//
// In de eerste echte maandanalyse (Meubelvoorbeeld.com, november 2026) waren de aanbevelingen
// bovenaan een leeg sjabloon op de primaire cluster: "Valideer tracking en conversiemeting voor
// Account: Account", "Beperk verdere schaal op Account: Account", "Herstel Account: Account pas in
// een afgebakende test". "Account: Account" stond 32 keer in het document. Taak 2 zei zelfs
// "Blokkeer vervolgwijzigingen". De top 3 van stap 13 haalde het eindrapport niet: mobiel-bod
// -50%/-30% bij Alfa TOF, Remarketing #2 pauzeren, 20% budget van Alfa naar Delta USA na
// controle van de budgetinstelling. En elke aanbeveling noemde stap 6 als bron, die geen data had.
//
// WAT HIER GEBEURT
//
// 1. Eerst meting, als de run een meetprobleem vermoedt (een tracking-bevinding, of een stap die
//    zegt dat de waardemeting eerst gecontroleerd moet worden): één validatie-aanbeveling op een
//    concreet object (de conversiemeting), en elke actie die op ROAS of conversiewaarde stuurt
//    krijgt die controle als voorwaarde.
// 2. Daarna de acties van stap 13 (de synthese) in hun volgorde, aangevuld met de genummerde top 3
//    uit het verhaal van stap 13 als die niet allemaal als actie staan.
// 3. Daarna de concrete acties van de andere stappen met data. Stappen zonder data (de
//    terugvalstappen, model "runtime-fallback") leveren niets: hun actie is een datagat van ons,
//    geen advies aan de klant.
//
// Elke aanbeveling draagt zijn eigen object (de campagne uit de actie) en een beslisregel die dat
// object en zijn metriek noemt, zodat geen twee beslisregels gelijk zijn.

import type { FinalSopRecommendation, FinalSopRoute, ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { PoortUitkomst } from "@/lib/analysis/actiepoort";
import { idVooraan, noemtId, stapactieId, type ActieLot, type StapactieMetId } from "@/lib/analysis/stapacties";
import { deelTeksten } from "@/lib/analysis/maand-v3/recente-wijzigingen";

export interface StapActieBron {
  stap: number;
  actie: string;
  campagne: string | null;
  verwachte_impact: string;
}

const GENERIEK_OBJECT = /^(?:account|alle campagnes|account:\s*account|merchant center \/ productfeed|n\.v\.t\.?|-)?$/i;
const SYNC_ACTIE = /\b(?:rapportage\/sync|controleer [a-z\-, ]*(?:rapportage|sync)|activeer observatie-modus)\b/i;
const MEETPROBLEEM = /\b(?:tracking|meetfout|meetverstoring|meetverificatie|conversiewaarde|conversieactie|waardemeting|meting)\b/i;
// Voorvoegsels: "biedaanpassing", "budgetverschuiving" en "opschalen" moeten ook tellen.
const STUURT_OP_ROAS = /\b(?:roas|omzet|conversiewaarde|budget|bod\b|bied|tcpa|troas|schaal|opschal|verhoog|verplaats|verlaag)/i;

// Dezelfde vorm als hasPlaceholderTask in monthly-structured.ts (de taak erft de handeling).
const EVALUATIE_ZONDER_HANDELING = /^(?:evalueer|monitor|bekijk)\b|^controleer\s+(?:resultaten|performance|uitkomst)\b/i;

export const MEETOBJECT = "Conversiemeting (primaire conversieacties en hun waarde)";
/**
 * Het object van een actie op het hele account (jury maandrun 18 december 2026, verbeterpunt 5): "Auto-Apply uit" en
 * "een conversieactie op secundair" vielen weg omdat ze geen campagne noemen. Alleen voor acties die per definitie op het account
 * zitten (ACCOUNT_ACTIE); een andere actie zonder campagne blijft "geen concreet object".
 */
export const ACCOUNTOBJECT = "Account";
export const ACCOUNT_ACTIE = /\bauto-?apply\b|\bautomatisch toegepaste aanbeveling\w*|\bconversie-?actie\w*|\bconversie-?instelling\w*|\baccount-?instelling\w*|\baccount-?niveau\b|\baccount-?level\b|\baccount-?breed\b|\baanbevelingenbeheer\b|\bproductfeed\b|\bmerchant center\b|\bcustom[_ ]label\w*/i;

function eersteZin(tekst: string): string {
  const zin = tekst.split(/(?<=[.!?])\s+(?=[A-Z])/)[0] ?? tekst;
  // "...; dit is containment." is een etiket van het model, geen deel van de handeling. Eerst de
  // afsluitende punt weg, anders bleef het etiket staan (de regel eist dat er geen punt meer volgt).
  return zin.replace(/[.;\s]+$/, "")
    .replace(/;\s*dit is (?:containment|recovery|validation|controlled scale|een hypothese)[^.;]*$/i, "")
    .replace(/[.;\s]+$/, "").trim();
}

// ── Segmentacties: apparaat en uurschema ────────────────────────────────────

const BOD = /\b(?:bod|bied\w*|bid\w*|biedaanpassing)/i;
const APPARAAT: Array<[RegExp, string]> = [[/\b(?:mobiel\w*|mobile)\b/i, "MOBILE"], [/\bdesktop\b/i, "DESKTOP"], [/\btablet\w*\b/i, "TABLET"]];
const DAG: Array<[RegExp, string]> = [
  [/\bmaandag/i, "MONDAY"], [/\bdinsdag/i, "TUESDAY"], [/\bwoensdag/i, "WEDNESDAY"], [/\bdonderdag/i, "THURSDAY"],
  [/\bvrijdag/i, "FRIDAY"], [/\bzaterdag/i, "SATURDAY"], [/\bzondag/i, "SUNDAY"],
];
const DAGDEEL: Array<[RegExp, string]> = [[/nacht/i, "nacht"], [/ochtend/i, "ochtend"], [/middag/i, "middag"], [/avond/i, "avond"]];
const SCHEMA = /\b(?:(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\w*|\w*(?:avond|ochtend|middag|nacht)\w*|dagdeel\w*|uren|uurschema|advertentieschema|ad schedule)\b|\b\d{1,2}[:.]00\b/i;

export interface SegmentAdvies {
  /** Apparaten met genoeg conversies over het venster (apparatenMetAdvies). */
  apparaten: ReadonlySet<string>;
  /** Blokken "SUNDAY|middag 12-18" met genoeg conversies (schemaBlokkenMetAdvies). */
  schemaBlokken: ReadonlySet<string>;
}

/**
 * Of een bod-per-apparaat- of uuractie door de drempel komt. De maandrun van 8 december zette
 * "mobiele biedaanpassing -50%" (op één maand lead-CPA) en "zondag +20%, avonden -40%" (op een paar
 * orders) als eindaanbeveling, zonder dat de segmentdrempel ernaar keek. Null: geen segmentactie.
 */
export function segmentactieToegestaan(handeling: string, advies: SegmentAdvies): boolean | null {
  const apparaten = APPARAAT.filter(([re]) => re.test(handeling)).map(([, a]) => a);
  if (apparaten.length > 0 && BOD.test(handeling)) return apparaten.every((a) => advies.apparaten.has(a));
  if (!SCHEMA.test(handeling)) return null;
  const blokken = [...advies.schemaBlokken];
  const dagen = DAG.filter(([re]) => re.test(handeling)).map(([, d]) => d);
  const delen = DAGDEEL.filter(([re]) => re.test(handeling)).map(([, d]) => d);
  const past = (blok: string, dag?: string, deel?: string) =>
    (!dag || blok.startsWith(`${dag}|`)) && (!deel || blok.split("|")[1].startsWith(deel));
  if (dagen.length > 0) return dagen.every((d) => (delen.length > 0 ? delen.some((deel) => blokken.some((b) => past(b, d, deel))) : blokken.some((b) => past(b, d))));
  if (delen.length > 0) return delen.every((deel) => blokken.some((b) => past(b, undefined, deel)));
  return blokken.length > 0;
}

// ── Bedragen in het doel ────────────────────────────────────────────────────

const BEDRAG = /[€$£]|\bUS\$|\b(?:EUR|USD|GBP)\b|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?\b|\b\d+,\d{2}\b/;
const nl2 = (v: number): string => new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

/**
 * Het doel van een aanbeveling. Een bedrag uit verwachte_impact van het model gaat niet ongetoetst
 * mee: bij "Pauzeer Remarketing #2" stond "Bespaart circa €608 per maand plus €599,56 aan
 * audience-spend", terwijl die doelgroep binnen dezelfde campagne zit (samen ongeveer 608, niet
 * 1.208). Bij een pauzeeractie komt de besparing uit de maandtabel (de kosten van het object in de
 * focusmaand); in alle andere gevallen gaat het bedrag eruit.
 */
/**
 * De kosten per product (google_ads_product_performance), voor het verwachte effect van een actie op producten (jury
 * maandrun 12 december 2026, fatale fout b en verbeterpunt 2): "Pauzeer of sluit product X en Y uit in Shopping Z" kreeg
 * "Bespaart de kosten van Shopping Z: 1.559,53", de kosten van de hele CAMPAGNE, terwijl de twee producten samen 1.001,78
 * kostten. Sleutel: het product-id en de producttitel, klein.
 */
export interface ProductKosten {
  focus: ReadonlyMap<string, number>;
  /** De lopende maand (na de focusmaand), tot `lopendTot`; leeg of weggelaten: niet gelezen. */
  lopend?: ReadonlyMap<string, number>;
  lopendTot?: string;
  /**
   * Per campagne en product (sleutel `campagne\u0000product`, klein), review ronde 2: verbeterpunt 2 vroeg de kosten per
   * product EN campagne; een product dat ook in de Catch-campagne loopt, kreeg anders de kosten van beide campagnes.
   */
  focusPerCampagne?: ReadonlyMap<string, number>;
  lopendPerCampagne?: ReadonlyMap<string, number>;
  /** Titel -> id (klein): een actie die id en titel van hetzelfde product noemt, telt dat product één keer. */
  idVanTitel?: ReadonlyMap<string, string>;
}

const CAMPAGNE_SCHEIDING = "\u0000";
const klein = (v: unknown): string => String(v ?? "").trim().toLowerCase();

/** Maakt de kaarten van ProductKosten uit productrijen (per dag of per maand), focusmaand en lopende maand apart. */
export function productKostenUit(rijen: readonly Record<string, unknown>[], focusMaand: string, lopendeRijen: readonly Record<string, unknown>[] = []): ProductKosten {
  const tel = (lijst: readonly Record<string, unknown>[], filter: (m: string) => boolean) => {
    const m = new Map<string, number>();
    const pc = new Map<string, number>();
    for (const r of lijst) {
      const maand = String(r.date ?? r.month ?? "").slice(0, 7);
      if (!filter(maand)) continue;
      const k = Number(r.cost) || 0;
      const campagne = klein(r.campaign_name);
      const id = klein(r.product_item_id ?? r.product_id), titel = klein(r.product_title);
      if (id && titel && id !== titel) idVanTitel.set(titel, id);
      for (const s of new Set([klein(r.product_item_id ?? r.product_id), klein(r.product_title)])) {
        if (!s) continue;
        m.set(s, (m.get(s) ?? 0) + k);
        if (campagne) pc.set(`${campagne}${CAMPAGNE_SCHEIDING}${s}`, (pc.get(`${campagne}${CAMPAGNE_SCHEIDING}${s}`) ?? 0) + k);
      }
    }
    return { m, pc };
  };
  const idVanTitel = new Map<string, string>();
  const datums = lopendeRijen.map((r) => String(r.date ?? r.month ?? "").slice(0, 10)).filter(Boolean).sort();
  const f = tel(rijen, (m) => m === focusMaand), l = tel(lopendeRijen, (m) => m > focusMaand);
  return { focus: f.m, lopend: l.m, lopendTot: datums[datums.length - 1], focusPerCampagne: f.pc, lopendPerCampagne: l.pc, idVanTitel };
}

/** Het product-id in een Shopping-actie: de vorm van de feed ("shopify_us_..."), of een sleutel uit de kaart. */
const PRODUCT_ID = /\b(?:shopify_[a-z]{2}_\d+_\d+|[a-z]{2,}_[a-z0-9_]{6,})\b/gi;
/** Een actie die kosten op producten wegneemt of verlaagt (pauzeren, uitsluiten, een laag bod, een eigen groep). */
const BESPAAR_OP_PRODUCT = /\bpauzeer\w*|\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bexclu\w*|\blaag\s+bod|\bverlaag\w*\s+(?:\w+\s+){0,3}bod|\bbucket|\beigen\s+(?:product)?groep/i;
const PRODUCTACTIE = /\bproduct(?:en|groep\w*)?\b|\bsku\b|\bitem\b/i;
const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Het instructiedeel van een actie: zonder de naam van de campagne (review ronde 2: "Pauzeer Shopping - Alle producten"
 * telde door "producten" in de NAAM als productactie) en zonder de reden na een dubbele punt, "omdat" of "want" ("Pauzeer
 * Shopping X: de producten converteren niet" is een campagneactie).
 */
function instructieDeel(handeling: string, object: string | undefined): string {
  let t = handeling;
  if (object && object.trim()) t = t.replace(new RegExp(escape(object.trim()), "gi"), " ");
  return t.split(/:\s|;|\s(?:omdat|want|aangezien|doordat)\s/i)[0];
}

/** Sleutels uit de kaarten (id of titel) die letterlijk in de tekst staan: ook numerieke ids en titels, niet alleen shopify_. */
function sleutelsInTekst(tekst: string, kosten: ProductKosten): string[] {
  const kandidaten = new Set<string>([...kosten.focus.keys(), ...(kosten.lopend?.keys() ?? [])]);
  const gevonden: string[] = [];
  for (const k of kandidaten) {
    if (k.length < 4) continue;
    if (new RegExp(`(?<![\\p{L}\\p{N}_])${escape(k)}(?![\\p{L}\\p{N}_])`, "iu").test(tekst)) gevonden.push(k);
  }
  return gevonden;
}

/**
 * Het verwachte effect van een actie op producten: alleen uit de rijen van die producten, nooit uit de campagne. Met een
 * campagne (het object van de actie) de kosten van die producten IN die campagne. Null: geen productactie.
 */
export function productEffect(handeling: string, kosten: ProductKosten | undefined, focusMaand: string | undefined, campagne?: string): string | null {
  const instructie = instructieDeel(handeling, campagne);
  if (!PRODUCTACTIE.test(instructie) || !BESPAAR_OP_PRODUCT.test(instructie)) return null;
  const tekst = handeling.toLowerCase();
  if (!kosten) return "Minder kosten op deze producten; geen bedrag: de productrijen zijn voor deze actie niet gelezen.";
  const ids = [...new Set([...tekst.matchAll(PRODUCT_ID)].map((m) => m[0].toLowerCase()))];
  const uitKaart = sleutelsInTekst(tekst, kosten);
  const bekend = [...new Set([...ids.filter((i) => kosten.focus.has(i) || kosten.lopend?.has(i)), ...uitKaart])];
  // Een id en de titel van hetzelfde product: alleen het id telt (de kaarten tellen id en titel apart, anders dubbel).
  const sleutels = bekend.filter((k) => { const id = kosten.idVanTitel?.get(k); return !(id && bekend.includes(id)); });
  if (sleutels.length === 0) {
    return ids.length > 0
      ? "Minder kosten op deze producten; geen bedrag: de producten staan niet in de productrijen van de focusmaand."
      : "Minder kosten op deze producten; geen bedrag: de actie noemt geen product dat in de productrijen te herkennen is.";
  }
  const c = klein(campagne);
  const sleutelC = (k: string) => `${c}${CAMPAGNE_SCHEIDING}${k}`;
  const perCampagne = !!c && sleutels.some((k) => kosten.focusPerCampagne?.has(sleutelC(k)) || kosten.lopendPerCampagne?.has(sleutelC(k)));
  const focus = sleutels.reduce((x, k) => x + ((perCampagne ? kosten.focusPerCampagne?.get(sleutelC(k)) : kosten.focus.get(k)) ?? 0), 0);
  const lopend = sleutels.reduce((x, k) => x + ((perCampagne ? kosten.lopendPerCampagne?.get(sleutelC(k)) : kosten.lopend?.get(k)) ?? 0), 0);
  const waar = perCampagne ? ` in ${campagne}` : c ? " over alle campagnes (per campagne niet te scheiden)" : "";
  const zacht = /\blaag\s+bod|\bbucket|\beigen\s+(?:product)?groep|\bverlaag\w*\s+(?:het\s+)?bod/i.test(handeling);
  return `${zacht ? "Hoogstens de" : "De"} kosten van ${sleutels.length === 1 ? "dit product" : `deze ${sleutels.length} producten`}${waar}: €${nl2(focus)}${focusMaand ? ` in ${focusMaand}` : " in de focusmaand"} (berekend uit de productrijen, niet uit de campagne)${kosten.lopend && kosten.lopendTot ? `; in de lopende maand tot ${kosten.lopendTot} al €${nl2(lopend)}` : ""}${zacht ? "; met een laag bod blijft een deel van die kosten, dit is een bovengrens" : ""}, tenzij een ander product of een andere campagne dat verkeer overneemt.`;
}

// ── Wat een pauze raakt (jury maandrun 19 december 2026, verbeterpunt 1) ──────────────────────────────────────────────
//
// Op een van de accounts zeiden twee acties op dezelfde campagne allebei "Bespaart de kosten van <campagne>: US$ <de hele
// campagne>": "Pauzeer RSA ... in advertentiegroep ..." en "Pauzeer non-converterende zoekwoorden in ad groups ...". Samen
// twee keer de campagne, voor één advertentie en een paar zoekwoorden. Het bedrag van de campagne hoort alleen bij een pauze
// van de campagne ZELF; een kind (advertentie, advertentiegroep, zoekwoord, product, asset, doelgroep, plaatsing, ...)
// krijgt nooit het bedrag van zijn ouder.

/** Een deel van een campagne als object van een pauze. */
const DEELOBJECT = /\b(?:rsa'?s?|advertentie\w*|ads?|ad\s*groups?|adgroup\w*|advertentiegroep\w*|zoekwoord\w*|keywords?|zoekterm\w*|search\s*terms?|product\w*|sku'?s?|items?|asset\w*|assetgroep\w*|doelgroep\w*|audiences?|locatie\w*|regio\w*|plaatsing\w*|placements?|apparaat\w*|extensie\w*|labels?|groep\w*)\b/i;

/**
 * Pauzeert deze handeling de campagne zelf (het object), en geen deel ervan? Gekeken wordt naar wat er direct na "pauzeer"
 * staat, zonder de naam van de campagne en zonder de reden ("ter voorkoming van", "om ...", "zodat ..."): noemt dat een
 * deel van de campagne, dan niet. Zuiver; getest in lib/analysis/maand-v3/__jury_1219_maand_object_test.ts.
 */
export function pauzeertCampagneZelf(handeling: string, object: string): boolean {
  const instructie = instructieDeel(handeling, object);
  const m = /\bpauzeer\w*\b([\s\S]*)$/i.exec(instructie);
  if (!m) return false;
  // Alleen het lijdend voorwerp van "pauzeer": tot de reden of een volgende handeling ("Pauzeer campagne X en sluit de
  // audience Y uit" pauzeert de campagne; de audience hoort bij "sluit uit").
  const rest = m[1].split(/\s(?:ter|om|zodat|want|omdat|tot|totdat|en|of)\s/i)[0];
  return !DEELOBJECT.test(rest);
}

/** De verwachte uitkomst van een pauze van een deel van de campagne: geen bedrag, en zeker niet dat van de hele campagne. */
export const DEEL_ZONDER_BEDRAG = (object: string) =>
  `Minder kosten op dit deel van ${object}; geen bedrag: de kosten van alleen dit deel zijn niet berekend, en die van de hele campagne horen hier niet.`;

function doelVoor(handeling: string, object: string, impact: string, metriek: string, kosten: ReadonlyMap<string, number> | undefined, focusMaand: string | undefined, productKosten?: ProductKosten): string {
  const generiek = `Beter resultaat op ${object}, gemeten via ${metriek}.`;
  // Een actie op producten krijgt nooit het bedrag van de campagne (het kind draagt geen bedrag van zijn ouder).
  const product = productEffect(handeling, productKosten, focusMaand, object);
  if (product) return product;
  const pauze = /\bpauzeer\b/i.test(handeling);
  // Jury maandrun 19 december 2026, verbeterpunt 1: alleen een pauze van de campagne zelf krijgt het bedrag van de campagne.
  if (pauze && !pauzeertCampagneZelf(handeling, object)) return DEEL_ZONDER_BEDRAG(object);
  const k = kosten?.get(object);
  if (pauze && k != null && k > 0) {
    return `Bespaart de kosten van ${object}: €${nl2(k)}${focusMaand ? ` in ${focusMaand}` : " in de focusmaand"} (berekend uit de maandtabel), tenzij een andere campagne dat verkeer overneemt.`;
  }
  const t = impact?.trim();
  if (!t) return generiek;
  return BEDRAG.test(t) ? generiek : t;
}

function normaal(tekst: string): string {
  return tekst.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

// Jury maandrun 18 december 2026, verbeterpunt 2: de richting van een doel. Een HOGER ROAS-doel of een LAGER CPA-doel remt
// het bieden af (afschalen, containment); "verhoog de tROAS" kreeg het risico "Opschalen op een onbetrouwbare meting".
const DOEL_ROAS_TEKST = /\bt-?roas\b|\bdoel-?roas\b|\broas-?doel\w*|\btarget[- ]roas\b/i;
const DOEL_CPA_TEKST = /\bt-?cpa\b|\bdoel-?cpa\b|\bcpa-?doel\w*|\btarget[- ]cpa\b/i;
const OMHOOG = /\b(?:verhoog\w*|verhogen|ophogen|omhoog)\b/i;
const OMLAAG = /\b(?:verlaag\w*|verlagen|omlaag)\b/i;
/**
 * De richting van het werkwoord dat bij de doelterm hoort: in HETZELFDE zinsdeel, anders het laatste werkwoord ervoor
 * ("verhoog het budget en de tROAS"). Review r11, punt 7: "Verhoog het dagbudget met 20% en verlaag de tROAS naar 4" werd
 * containment omdat "verhoog" ergens in de zin stond; de doelterm hoort bij "verlaag" (opschalen). Zuiver.
 */
export function doelRichting(actie: string, doel: RegExp): "omhoog" | "omlaag" | null {
  let vorige: "omhoog" | "omlaag" | null = null;
  for (const deel of actie.split(/;|\.(?!\d)|,?\s+(?:en|maar|terwijl)\s+/i)) {
    const o = deel.search(OMHOOG), l = deel.search(OMLAAG);
    const eigen = o < 0 && l < 0 ? null : o < 0 ? "omlaag" : l < 0 ? "omhoog" : o < l ? "omhoog" : "omlaag";
    if (doel.test(deel)) return eigen ?? vorige;
    if (eigen) vorige = eigen;
  }
  return null;
}
export function routeVoor(actie: string): FinalSopRoute {
  if (/\b(?:valideer|controleer|verifieer|check)\b/i.test(actie)) return "validation";
  const roas = DOEL_ROAS_TEKST.test(actie) ? doelRichting(actie, DOEL_ROAS_TEKST) : null;
  if (roas) return roas === "omhoog" ? "containment" : "controlled scale";
  const cpa = DOEL_CPA_TEKST.test(actie) ? doelRichting(actie, DOEL_CPA_TEKST) : null;
  if (cpa) return cpa === "omlaag" ? "containment" : "controlled scale";
  if (/\b(?:pauzeer|verlaag|sluit\b[^.]*\buit|uitsluit|beperk|stop|zet [^.]*op -)/i.test(actie)) return "containment";
  if (/\b(?:verhoog|verplaats|schaal|vergroot|breid)\b/i.test(actie)) return "controlled scale";
  return "recovery";
}

function metriekVoor(actie: string, impact: string): string {
  const t = `${actie} ${impact}`;
  if (/\broas\b|omzet|conversiewaarde/i.test(t)) return "ROAS en conversiewaarde";
  if (/\bcpa\b|kosten per conversie/i.test(t)) return "CPA en conversies";
  // Niet op "is" los: dat is in het Nederlands een werkwoord ("het verlies aan conversies is ...").
  if (/vertoningsaandeel|impression share|lost is\b/i.test(t)) return "Search impression share en conversies";
  if (/\bctr\b/i.test(t)) return "CTR en conversies";
  if (/spend|kosten|budget|bespaart/i.test(t)) return "Kosten en conversies";
  return "Conversies en CPA";
}

/** De genummerde top 3 uit het verhaal van stap 13 ("Top 3 aanbevelingen:\n1. ...\n2. ..."). */
export function top3UitVerhaal(verhaal: string): string[] {
  const blok = verhaal.split(/top\s*3[^:\n]*:\s*\n/i)[1];
  if (!blok) return [];
  const regels: string[] = [];
  for (const regel of blok.split("\n")) {
    const m = regel.match(/^\s*\d[.)]\s+(.+)$/);
    if (m) regels.push(m[1].trim());
    else if (regels.length > 0 && regel.trim() === "") break;
  }
  return regels.slice(0, 3).map((r) => r.replace(/\s+ICE\s+[\d,.]+.*$/i, "").replace(/[.;\s]+$/, "").trim());
}

/** Of de run een meetprobleem vermoedt dat eerst gecontroleerd moet worden. */
export function meetprobleemVermoed(stappen: readonly ParsedStepOutput[]): boolean {
  const trackingBevinding = stappen.some((s) => s.findings.some((f) => f.issue_cluster === "tracking_cvr_drop"));
  const stap13 = stappen.find((s) => s.stepNumber === 13);
  const synthesezegtHet = stap13 ? /eerst (?:meet|de meting|tracking|meetverificatie)|meetverificatie|niet bewezen/i.test(`${stap13.narrative} ${stap13.step_conclusion}`) && MEETPROBLEEM.test(`${stap13.narrative}`) : false;
  return trackingBevinding || synthesezegtHet;
}

function campagneUitTekst(actie: string, campagnes: readonly string[]): string | null {
  const gevonden = campagnes
    .filter((c) => c.length >= 4 && actie.toLowerCase().includes(c.toLowerCase()))
    .sort((a, b) => b.length - a.length);
  return gevonden[0] ?? null;
}

function beslisregelVoor(route: FinalSopRoute, object: string, metriek: string): string {
  switch (route) {
    case "validation":
      return `Ga pas sturen op ${metriek} als de controle van ${object} rond is; blijkt de meting fout, herstel die eerst en lees de cijfers van deze maand opnieuw.`;
    case "containment":
      return `Houd de ingreep op ${object} aan zolang er na twee weken geen terugval is in ${metriek}; draai hem terug als het volume op ${object} wegvalt zonder dat de kosten dalen.`;
    case "controlled scale":
      return `Schaal ${object} pas verder op als er na twee weken geen terugval is in ${metriek}; draai de stap terug als de efficiency op ${object} daalt.`;
    case "recovery":
      return `Zet de test op ${object} door als er binnen vier weken verbetering is in ${metriek}; stop de test als die verbetering op ${object} uitblijft.`;
  }
}

function risicoVoor(route: FinalSopRoute): string {
  switch (route) {
    case "validation": return "Zonder deze controle kan elke bijsturing op ROAS de verkeerde campagnes raken.";
    case "containment": return "Te hard ingrijpen kan ook converterend verkeer afsnijden.";
    case "controlled scale": return "Opschalen op een onbetrouwbare meting vergroot het verkeerde.";
    case "recovery": return "Een test kost budget zonder zekerheid dat hij rendeert.";
  }
}

export interface StapAanbevelingOpties {
  /** Stapnummers zonder data (terugvalstappen); hun acties tellen niet. */
  stappenZonderData: readonly number[];
  /** Bekende campagnenamen, om het object uit de actietekst te lezen als het veld leeg is. */
  campagnes?: readonly string[];
  maxAanbevelingen?: number;
  /** Apparaten en uurblokken met genoeg data; zonder dit veld geen segmentcontrole. */
  segmentAdvies?: SegmentAdvies;
  /** De kosten per campagne in de focusmaand (ads_campaign_monthly), voor de besparing van een pauze. */
  kostenFocusmaand?: ReadonlyMap<string, number>;
  /** De kosten per product (productKostenUit): het verwachte effect van een productactie komt alleen hieruit. */
  productKosten?: ProductKosten;
  focusMaand?: string;
  /**
   * De genummerde stapacties die stap 13 kreeg (lib/analysis/stapacties.ts). Met deze lijst geldt het
   * id-protocol: een gekozen id neemt de stapactie letterlijk over, een onbekend id wordt geweigerd.
   */
  stapactieLijst?: readonly StapactieMetId[];
  /** De actiepoort per biedstrategie (lib/analysis/actiepoort.ts). */
  keurActie?: (actie: { handeling: string; campagne: string | null; impact: string }) => PoortUitkomst;
  /**
   * De concrete meetactie van de meetdiagnose (diagnose.ts, de eerste kandidaatactie van "meting"), als die er is: dan is
   * de meetcontrole bovenaan die actie, niet de vaste "controleer welke conversieacties primair tellen" (jury maandrun 17
   * december 2026, fout e: de diagnose somde de primaire acties al op, en de actie herhaalde de vraag).
   */
  meetcontrole?: { handeling: string; doel?: string } | null;
}

export interface StapAanbeveling extends FinalSopRecommendation {
  /** De stap waar de actie vandaan komt (0 voor de meetcontrole die de code toevoegt). */
  bronstap: number;
}

interface Bron extends StapActieBron {
  /** A<stap>.<n> of S13.<n>; leeg bij een top-3-regel uit het verhaal. */
  id: string;
}

/**
 * De eindaanbevelingen uit de stapacties. Leeg als er geen enkele concrete stapactie is; de
 * aanroeper valt dan terug op de oude opbouw.
 */
export function aanbevelingenUitStapacties(stappen: readonly ParsedStepOutput[], opties: StapAanbevelingOpties): StapAanbeveling[] {
  return aanbevelingenMetLot(stappen, opties).aanbevelingen;
}

/**
 * Zelfde als aanbevelingenUitStapacties, plus het lot van elke actie (gekozen, niet gekozen,
 * geweigerd met reden) voor het overzicht in de bijlage: de eindlaag gooit niets stil weg.
 */
export function aanbevelingenMetLot(stappen: readonly ParsedStepOutput[], opties: StapAanbevelingOpties): { aanbevelingen: StapAanbeveling[]; loten: ActieLot[] } {
  const max = opties.maxAanbevelingen ?? 4;
  const zonderData = new Set(opties.stappenZonderData);
  const campagnes = opties.campagnes ?? [];
  const stap13 = stappen.find((s) => s.stepNumber === 13);
  const lijst = opties.stapactieLijst;
  const perId = new Map((lijst ?? []).map((a) => [a.id, a] as const));
  const loten: ActieLot[] = [];
  const lot = (id: string, stap: number, actie: string, campagne: string | null, tekst: string) => {
    const bestaand = loten.find((l) => l.id === id);
    if (bestaand) bestaand.lot = tekst;
    else loten.push({ id, stap, actie: eersteZin(actie) || actie, campagne, lot: tekst });
  };

  const bronnen: Bron[] = [];
  // Het id-protocol geldt als stap 13 de lijst kreeg en er ook gebruik van maakte.
  const protocol = !!lijst && !!stap13 && !zonderData.has(13) && stap13.actions.some((a) => noemtId(a.actie));
  const gekozenDoorSynthese = new Set<string>();
  if (stap13 && !zonderData.has(13)) {
    stap13.actions.forEach((a, i) => {
      const eigenId = `S13.${i + 1}`;
      if (!protocol) {
        bronnen.push({ id: eigenId, stap: 13, actie: a.actie, campagne: a.campagne, verwachte_impact: a.verwachte_impact });
        return;
      }
      const id = idVooraan(a.actie);
      const gekozen = id ? perId.get(id) : undefined;
      if (gekozen) {
        lot(eigenId, 13, a.actie, a.campagne, `kiest ${gekozen.id}`);
        gekozenDoorSynthese.add(gekozen.id);
        if (!bronnen.some((b) => b.id === gekozen.id)) bronnen.push({ id: gekozen.id, stap: gekozen.stap, actie: gekozen.actie, campagne: gekozen.campagne, verwachte_impact: gekozen.verwachte_impact });
      } else if (id) {
        lot(eigenId, 13, a.actie, a.campagne, `geweigerd: ${id} staat niet in de lijst van stapacties`);
      } else {
        lot(eigenId, 13, a.actie, a.campagne, "geen aanbeveling: zonder id (de synthese kiest uit de stapacties, hij schrijft ze niet opnieuw)");
      }
    });
    if (!protocol) {
      for (const t of top3UitVerhaal(stap13.narrative)) {
        const al = bronnen.some((b) => normaal(eersteZin(b.actie)).slice(0, 40) === normaal(eersteZin(t)).slice(0, 40));
        if (!al) bronnen.push({ id: "", stap: 13, actie: t, campagne: campagneUitTekst(t, campagnes), verwachte_impact: "" });
      }
    }
  }
  for (const s of [...stappen].filter((x) => x.stepNumber !== 13).sort((a, b) => a.stepNumber - b.stepNumber)) {
    if (zonderData.has(s.stepNumber)) continue;
    s.actions.forEach((a, i) => {
      const id = stapactieId(s.stepNumber, i);
      if (bronnen.some((b) => b.id === id)) return;
      bronnen.push({ id, stap: s.stepNumber, actie: a.actie, campagne: a.campagne, verwachte_impact: a.verwachte_impact });
    });
  }

  const meetEerst = meetprobleemVermoed(stappen);
  const uit: StapAanbeveling[] = [];
  if (meetEerst) {
    uit.push({
      bronstap: stap13 ? 13 : 1,
      route: "validation",
      handeling: opties.meetcontrole?.handeling || "Controleer welke conversieacties primair tellen, of hun waarde vast of dynamisch is en wat er in de conversiewaarde veranderde, voordat er op ROAS wordt gestuurd",
      object: MEETOBJECT,
      doel: opties.meetcontrole?.doel || "Een conversiewaarde waarop het bureau kan sturen, zodat bied- en budgetkeuzes niet op meetruis rusten.",
      meet_via: "Conversies en conversiewaarde per conversieactie",
      voorwaarde: "Vergelijk de conversieacties in Google Ads met de orders en leads van de klant over dezelfde maand.",
      beslisregel: beslisregelVoor("validation", "de conversiemeting", "ROAS"),
      risico: risicoVoor("validation"),
    });
  }

  const gezien = new Set<string>();
  for (const b of bronnen) {
    const handeling = eersteZin(b.actie);
    const noteer = (tekst: string) => { if (b.id) lot(b.id, b.stap, b.actie, b.campagne, tekst); };
    if (!handeling) { noteer("geen handeling"); continue; }
    if (SYNC_ACTIE.test(handeling)) { noteer("geen advies: een datagat van ons (rapportage of sync)"); continue; }
    // "Evalueer ad schedule en pacing ..." (A7.2 van de maandrun) is geen handeling. Werd zo'n actie een
    // aanbeveling, dan begon haar taak met "Evalueer" en gooide de kwaliteitspoort van de eindlaag
    // (hasPlaceholderTask in monthly-structured.ts) de hele run om: dat gebeurde zodra de poort een
    // actie ervoor weigerde en de evaluatie doorschoof.
    // Review 18 december 2026: met meer deelhandelingen ("Evalueer de verlaging op A en verhoog het budget van B") beslist de
    // actiepoort eerst welk deel overblijft (splitsActie); anders verdween het deel op B hier al, vóór de poort.
    const meerDelen = deelTeksten(b.actie).length > 1;
    if (EVALUATIE_ZONDER_HANDELING.test(handeling) && !meerDelen) { noteer("geen aanbeveling: een evaluatie zonder handeling"); continue; }
    if (opties.segmentAdvies && segmentactieToegestaan(handeling, opties.segmentAdvies) === false) {
      noteer("geweigerd: het segment haalt de drempel voor een apparaat- of uuradvies niet");
      continue;
    }
    const sleutel = normaal(handeling).slice(0, 60);
    if (gezien.has(sleutel)) { noteer("dubbel: dezelfde handeling staat er al"); continue; }
    // De meetcontrole staat er al bovenaan; een tweede validatie van de meting is dubbel.
    if (meetEerst && routeVoor(handeling) === "validation" && MEETPROBLEEM.test(handeling)) { noteer("opgenomen in de meetcontrole (aanbeveling 1)"); continue; }
    const object = (b.campagne && !GENERIEK_OBJECT.test(b.campagne.trim()) ? b.campagne.trim() : null)
      ?? campagneUitTekst(handeling, campagnes)
      ?? (ACCOUNT_ACTIE.test(handeling) ? ACCOUNTOBJECT : null);
    if (!object) { noteer("geen aanbeveling: geen concreet object (campagne)"); continue; }
    const poort = opties.keurActie?.({ handeling: b.actie, campagne: object, impact: b.verwachte_impact });
    if (poort?.uitkomst === "weg") { noteer(`geweigerd door de actiepoort (${poort.regel}): ${poort.reden}`); continue; }
    // Jury maandrun 18 december 2026, punt 9: een deel van de actie draaide een recente wijziging terug of was een evaluatie
    // daarvan (een evaluatiepunt); de aanbeveling is het overige deel, op zijn eigen campagne. Is dat overige deel zelf een
    // evaluatie ("Monitor de ROAS van P dagelijks", review 18 december, punt 4), dan geen aanbeveling (zie hierboven).
    const handelingNa = poort?.handeling ? eersteZin(poort.handeling) || handeling : handeling;
    if (EVALUATIE_ZONDER_HANDELING.test(handelingNa)) {
      noteer(poort?.handeling ? `geen aanbeveling: na het evaluatiepunt blijft alleen een evaluatie over ("${handelingNa}")` : "geen aanbeveling: een evaluatie zonder handeling");
      continue;
    }
    if (uit.length >= max) { noteer(`niet gekozen: de eindlaag houdt hooguit ${max} aanbevelingen`); continue; }
    gezien.add(sleutel);
    if (poort?.handeling) noteer(`deels: "${eersteZin(poort.handeling)}"; ${(poort.evaluaties ?? []).length} deel als evaluatiepunt`);
    const objectNa = poort?.handeling && poort.campagne ? poort.campagne : object;
    const route = routeVoor(handelingNa);
    const metriek = metriekVoor(handelingNa, b.verwachte_impact);
    const opRoas = meetEerst && (STUURT_OP_ROAS.test(handelingNa) || /roas|omzet|waarde/i.test(metriek));
    const basisVoorwaarde = opRoas
      ? "Pas na de controle van de conversiemeting (aanbeveling 1): deze actie stuurt op rendement."
      : `Wijzig niets anders aan ${objectNa} in dezelfde twee weken, zodat het effect te meten is.`;
    uit.push({
      bronstap: b.stap,
      route,
      handeling: handelingNa,
      object: objectNa,
      doel: poort?.doel ?? doelVoor(handelingNa, objectNa, b.verwachte_impact, metriek, opties.kostenFocusmaand, opties.focusMaand, opties.productKosten),
      meet_via: metriek,
      voorwaarde: poort?.voorwaarde ? `${basisVoorwaarde} ${poort.voorwaarde}` : basisVoorwaarde,
      beslisregel: beslisregelVoor(route, objectNa, metriek),
      risico: risicoVoor(route),
    });
    // Met het id-protocol koos stap 13; een stapactie die hij niet koos en die de eindlaag toch opneemt
    // (om aan het minimum te komen), staat daarom als aangevuld in het overzicht.
    const aangevuld = protocol && b.id !== "" && !gekozenDoorSynthese.has(b.id) ? " (aangevuld, niet gekozen door de synthese)" : "";
    noteer(`aanbeveling ${uit.length}${aangevuld}${poort?.uitkomst === "voorwaarde" ? ` (met voorwaarde: ${poort.voorwaarde ?? "herverdeling binnen hetzelfde budget"})` : ""}`);
  }
  return { aanbevelingen: uit, loten };
}

/** De bronstappen van een set aanbevelingen, zonder stappen zonder data. */
export function bronstappenVan(aanbevelingen: readonly StapAanbeveling[], stappenZonderData: readonly number[]): number[] {
  const leeg = new Set(stappenZonderData);
  return [...new Set(aanbevelingen.map((a) => a.bronstap).filter((s) => s > 0 && !leeg.has(s)))].sort((a, b) => a - b);
}
