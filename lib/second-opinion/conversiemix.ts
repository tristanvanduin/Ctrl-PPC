/**
 * Wat telt de conversiekolom? Per conversieactie: soort (aankoop, lead/call, micro), telling en waarde
 * per maand, en de meetbreuken (een actie die begint, stopt of een lege offline import).
 *
 * WAAROM
 *
 * De Second Opinion van 11 december 2026 op een Amerikaans meubelaccount (verkoopt vooral telefonisch)
 * kreeg een 5/10. "Conversie" werd overal gelezen als verkoop: #27 zag "15,9 Shopping-conversies" als
 * grond voor PMax, terwijl dat chats en belletjes waren (1,1 aankoop op 80,6 conversies in november);
 * #50 rekende ROAS en CPA als bij een webshop, en "controleer welke conversieactie de waarde levert"
 * was met data die er al stond te beantwoorden: een offline import (aankoop) leverde 79% van de waarde
 * over twaalf maanden, maar alleen in juli t/m oktober, en een GA4-belactie stopte in februari. De
 * CPA-trend (+111%) en de vergelijking met vorig jaar vergeleken dus maanden met en zonder die acties.
 *
 * Bron: ads_conversion_actions (soort, status, type) en ads_conversion_action_monthly (telling en waarde
 * per actie per campagne per maand; alleen acties in de conversiekolom tellen daar conversies). Geen
 * van beide gelezen: de aanroeper valt terug op de accountcijfers en zegt niets per actie.
 */

import { maandBereik, maandNaam } from "./venster";
import { TELWAARDE_MAX } from "../indeling/waarde-betekenisvol";

export type ConversieSoort = "aankoop" | "lead" | "micro" | "overig";

export const SOORT_LABEL: Record<ConversieSoort, string> = {
  aankoop: "aankoop",
  lead: "lead/call",
  micro: "micro",
  overig: "overig",
};

// Google's ConversionActionCategory. Een aankoop is geld binnen; een lead of call is een kans erop; een
// micro-actie (paginabezoek, winkelwagen) is gedrag. CONVERTED_LEAD en QUALIFIED_LEAD zijn leads die
// verder kwamen, maar nog geen verkoop met een bedrag.
const AANKOOP = new Set(["PURCHASE", "STORE_SALE", "SUBSCRIBE_PAID"]);
const LEAD = new Set([
  "SUBMIT_LEAD_FORM", "CONTACT", "PHONE_CALL_LEAD", "IMPORTED_LEAD", "QUALIFIED_LEAD", "CONVERTED_LEAD",
  "BOOK_APPOINTMENT", "REQUEST_QUOTE", "SIGNUP", "LEAD",
]);
// DEFAULT ("Overig" in Google Ads) staat hier NIET in (review 11 december 2026): een oude aankoopactie in die
// categorie werd "micro", #9 adviseerde dan het enige biedingsdoel op secundair te zetten, en het account werd "lead".
const MICRO = new Set([
  "PAGE_VIEW", "ENGAGEMENT", "ADD_TO_CART", "BEGIN_CHECKOUT", "DOWNLOAD", "OUTBOUND_CLICK", "GET_DIRECTIONS",
  "STORE_VISIT",
]);

export function soortVanCategorie(categorie: string | null | undefined): ConversieSoort {
  const c = String(categorie ?? "").toUpperCase();
  if (AANKOOP.has(c)) return "aankoop";
  if (LEAD.has(c)) return "lead";
  if (MICRO.has(c)) return "micro";
  return "overig";
}

/**
 * Wat de waarde per conversie van een actie zegt (jury 17 december 2026: een GA4-paginabezoek met een paar cent per conversie
 * werd een "aankoop", en twee derde van de "aankopen" in een maand waren paginabezoeken). `perConversie`: de geregistreerde waarde
 * gedeeld door de conversies van de actie (null zonder conversies); `referentie`: hetzelfde over de acties die zeker een
 * aankoop zijn (categorie, type of GA4-gebeurtenis), null als er geen zijn.
 */
export interface WaardeSignaal {
  perConversie: number | null;
  referentie: number | null;
}

/** Een DEFAULT-actie is pas een aankoop als zijn waarde per conversie minstens dit deel van die van de aankoopacties is. */
export const AANKOOP_MIN_WAARDE_AANDEEL = 0.1;

/**
 * Is de waarde per conversie betekenisvol? Niet als hij een telwaarde is (hoogstens TELWAARDE_MAX per conversie, de regel van
 * waardeBetekenisvol), en niet als hij onder AANKOOP_MIN_WAARDE_AANDEEL van de waarde per aankoop van de echte aankoopacties
 * ligt. Puur.
 */
export function waardeIsBetekenisvol(w: WaardeSignaal): boolean {
  if (w.perConversie == null || !(w.perConversie > TELWAARDE_MAX)) return false;
  return w.referentie == null || w.perConversie >= w.referentie * AANKOOP_MIN_WAARDE_AANDEEL;
}

/** De naam en de GA4-gebeurtenis als woorden met _ ertussen: "Winkel (web) cart_page" -> "_winkel_web_cart_page_". */
function woorden(a: Pick<ActieInfo, "name" | "ga4EventName">): string {
  return `_${[a.ga4EventName, a.name].map((t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_")).join("_")}_`;
}

// Gedrag op de site: winkelwagen, pagina's, bekijken, zoeken, de stappen vóór de betaling (GA4: view_item, add_to_cart,
// begin_checkout, add_payment_info, ...). Niet "checkout" alleen: completed_checkout is een aankoop.
const MICRO_WOORD = /_(cart|basket|winkelwagen|winkelmand|page|pages|pageview|view|views|viewed|view_item|scroll|click|clicks|search|session_start|first_visit|engagement|user_engagement|read|reviews|add_to|add_payment|add_payment_info|add_shipping_info|begin_checkout|checkout_start|start_checkout|initiate_checkout|video|download|file_download)_/;
const AANKOOP_WOORD = /_(purchase|purchases|order|orders|transaction|transactions|sale|sales|bestelling|aankoop|verkoop|thank_you|thankyou|bedankt)_|_complete[d]?_checkout_|_checkout_complete[d]?_/;
// Een woord voor contact gaat vóór een woord voor gedrag (review 17 december 2026: "Contact Page Form", "Quote page",
// "Click to call", "phone_click" en GA4 click_tel of whatsapp werden micro, en #9 en #50 adviseerden dan een echte
// leadconversie op secundair te zetten).
const LEAD_WOORD = /_(lead|leads|form|forms|formulier|contact|contactformulier|call|calls|phone|tel|telefoon|bel|bellen|mailto|email|e_mail|mail|whatsapp|quote|offerte|signup|sign_up|subscribe|submit|afspraak|appointment|booking|reservering|demo|chat)_/;

/** Een GA4-gebeurtenis (de koppeling met Google Analytics), niet de aankoopgebeurtenis zelf. */
function isGa4Gebeurtenis(a: Pick<ActieInfo, "type">): boolean {
  return /^GOOGLE_ANALYTICS_4/.test(String(a.type ?? "").toUpperCase());
}

/**
 * De soort van een actie: de categorie, en bij een categorie die niets zegt (DEFAULT, onbekend):
 *   - het type (`*_PURCHASE`) of de GA4-gebeurtenis purchase: aankoop;
 *   - een naam of gebeurtenis voor gedrag op de site (cart_page, page_view, view_item, add_payment_info): micro, ook met
 *     een waarde (jury 17 december 2026), behalve met een woord voor een aankoop of een contact (form, call, phone, tel,
 *     quote, whatsapp, ...): "Contact Page Form" of "Click to call" is geen gedrag maar een lead (review 17 december 2026);
 *   - een BETEKENISVOLLE waarde per conversie (waardeIsBetekenisvol): aankoop. Met alleen `true` (een waarde, onbekend
 *     hoeveel) geldt dat niet voor een GA4-gebeurtenis zonder aankoopwoord;
 *   - een andere GA4-gebeurtenis zonder woord voor een aankoop of een lead (bijvoorbeeld een categorienaam): micro;
 *   - anders overig. DEFAULT zelf is geen micro (review 11 december 2026: een oude aankoopactie werd dan micro).
 */
export function soortVanActie(a: Pick<ActieInfo, "category" | "type" | "ga4EventName"> & { name?: string } | undefined, waarde: boolean | WaardeSignaal = false): ConversieSoort {
  const s = soortVanCategorie(a?.category);
  if (s !== "overig" || !a) return s;
  if (/_PURCHASE$/.test(String(a.type ?? "").toUpperCase())) return "aankoop";
  if (String(a.ga4EventName ?? "").toLowerCase() === "purchase") return "aankoop";
  const w = woorden({ name: a.name ?? "", ga4EventName: a.ga4EventName ?? null });
  const aankoopWoord = AANKOOP_WOORD.test(w);
  const leadWoord = LEAD_WOORD.test(w);
  if (!aankoopWoord && !leadWoord && MICRO_WOORD.test(w)) return "micro";
  const ga4 = isGa4Gebeurtenis(a);
  const betekenisvol = typeof waarde === "boolean" ? waarde && (!ga4 || aankoopWoord) : waardeIsBetekenisvol(waarde);
  if (betekenisvol) return "aankoop";
  if (ga4 && !aankoopWoord && !leadWoord) return "micro";
  return "overig";
}

/** Een conversieactie zoals ads_conversion_actions hem heeft (via conversieactieUitTabel). */
export interface ActieInfo {
  id: string;
  name: string;
  /** Google's categorie (PURCHASE, CONTACT, ...), niet primair/secundair. */
  category: string;
  status: string;
  type: string;
  origin?: string;
  primaryForGoal: boolean;
  includeInConversionsMetric: boolean;
  ga4EventName?: string | null;
  /** Wanneer de actie zijn laatste conversie(verzoek) kreeg (last_request_at); null of afwezig als onbekend. */
  laatsteVerzoekOp?: string | null;
  /** De ingestelde standaardwaarde per conversie (ads_conversion_actions.default_value); null of afwezig als onbekend. */
  standaardWaarde?: number | null;
  /** Gebruikt de actie altijd de standaardwaarde (always_use_default_value)? */
  altijdStandaard?: boolean;
}

export interface ActieMaandRij {
  month: string;
  campaign_name: string | null;
  conversion_action_id: string;
  conversion_action_name: string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
  /**
   * Alle conversies (ook secundaire, buiten de conversiekolom). Ontbreekt op oudere rijen en in oudere aanroepen: dan is
   * niet te zien of een actie die in de kolom stopt, als secundaire actie doorteldt.
   */
  all_conversions?: number | string | null;
}

const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

/**
 * Een actie die het BEGIN van een contact meet, niet het contact zelf: een chat die geopend of gestart wordt, een formulier
 * dat begint (jury 17 december 2026: de grootste primaire conversie was een GA4-gebeurtenis van een chatwidget die bij het
 * openen van een gesprek afgaat, gecategoriseerd als lead). Herkend aan de GA4-gebeurtenis of de naam: een woord voor het
 * kanaal (chat, conversation, form, widget, gesprek, formulier) samen met een woord voor het begin (start, started, open,
 * opened, initiated, begin, gestart, geopend). Puur.
 */
export function isBeginSignaal(a: Pick<ActieInfo, "name" | "ga4EventName">): boolean {
  const KANAAL = new Set(["chat", "conversation", "form", "widget", "gesprek", "formulier", "livechat"]);
  const BEGIN = new Set(["start", "started", "open", "opened", "initiated", "begin", "begun", "gestart", "geopend"]);
  return [a.ga4EventName, a.name].some((t) => {
    const w = String(t ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return w.some((x) => KANAAL.has(x)) && w.some((x) => BEGIN.has(x));
  });
}

/** Een upload: de cijfers komen pas als iemand (of een koppeling) ze aanlevert. */
export function isImport(type: string | null | undefined): boolean {
  return /^(UPLOAD_|STORE_SALES|SALESFORCE)/.test(String(type ?? "").toUpperCase());
}

export function plusMaanden(maand: string, delta: number): string {
  const [j, m] = maand.slice(0, 10).split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export interface Mix {
  telling: Record<ConversieSoort, number>;
  waarde: Record<ConversieSoort, number>;
  totaalTelling: number;
  totaalWaarde: number;
}

function legeMix(): Mix {
  return { telling: { aankoop: 0, lead: 0, micro: 0, overig: 0 }, waarde: { aankoop: 0, lead: 0, micro: 0, overig: 0 }, totaalTelling: 0, totaalWaarde: 0 };
}

/**
 * De waarde per conversie per actie over alle rijen, met als referentie die van de acties die zeker een aankoop zijn
 * (categorie PURCHASE, type `*_PURCHASE` of GA4 purchase). Puur.
 */
export function waardeSignalen(acties: readonly ActieInfo[], rijen: readonly ActieMaandRij[]): Map<string, WaardeSignaal> {
  const som = new Map<string, { telling: number; waarde: number }>();
  for (const r of rijen) {
    const id = String(r.conversion_action_id);
    const t = som.get(id) ?? { telling: 0, waarde: 0 };
    t.telling += n(r.conversions);
    t.waarde += n(r.conversions_value);
    som.set(id, t);
  }
  let refT = 0, refW = 0;
  for (const a of acties) {
    if (soortVanActie(a, false) !== "aankoop") continue;
    const t = som.get(String(a.id));
    if (t && t.telling > 0) { refT += t.telling; refW += t.waarde; }
  }
  const referentie = refT > 0 && refW > 0 ? refW / refT : null;
  const uit = new Map<string, WaardeSignaal>();
  for (const [id, t] of som) uit.set(id, { perConversie: t.telling > 0 ? t.waarde / t.telling : null, referentie });
  return uit;
}

const GEEN_WAARDE: WaardeSignaal = { perConversie: null, referentie: null };

/** De soort van een actie-id (soortVanActie, met zijn waarde per conversie); een actie die niet in de lijst staat is "overig". */
export function soortKaart(acties: readonly ActieInfo[], rijen: readonly ActieMaandRij[] = []): Map<string, ConversieSoort> {
  const w = waardeSignalen(acties, rijen);
  return new Map(acties.map((a) => [String(a.id), soortVanActie(a, w.get(String(a.id)) ?? GEEN_WAARDE)]));
}

/**
 * Telling en waarde per soort over de rijen die door het filter komen. null als er geen enkele rij met
 * een conversie of waarde is: dan is er niets te splitsen.
 */
export function mixVan(
  rijen: readonly ActieMaandRij[],
  acties: readonly ActieInfo[],
  filter: { maanden?: (m: string) => boolean; campagnes?: ReadonlySet<string> } = {},
): Mix | null {
  const soort = soortKaart(acties, rijen);
  const mix = legeMix();
  for (const r of rijen) {
    const m = String(r.month).slice(0, 10);
    if (filter.maanden && !filter.maanden(m)) continue;
    if (filter.campagnes && !filter.campagnes.has(String(r.campaign_name ?? ""))) continue;
    const s = soort.get(String(r.conversion_action_id)) ?? "overig";
    mix.telling[s] += n(r.conversions);
    mix.waarde[s] += n(r.conversions_value);
  }
  mix.totaalTelling = Object.values(mix.telling).reduce((a, b) => a + b, 0);
  mix.totaalWaarde = Object.values(mix.waarde).reduce((a, b) => a + b, 0);
  return mix.totaalTelling > 0 || mix.totaalWaarde > 0 ? mix : null;
}

export const eenDecimaal = (v: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(v);

/** "1,1 aankoop, 79,5 lead/call" (alleen soorten met een telling). */
export function mixTekst(mix: Mix): string {
  const delen = (Object.keys(SOORT_LABEL) as ConversieSoort[])
    .filter((s) => mix.telling[s] > 0)
    .map((s) => `${eenDecimaal(mix.telling[s])} ${SOORT_LABEL[s]}`);
  return delen.join(", ");
}

export type AccountSoort = "webshop" | "gemengd" | "lead";

/**
 * Wat voor account is dit volgens de conversiekolom? Webshop: de helft of meer van de telling zijn
 * aankopen. Gemengd: er zijn aankopen met waarde, maar de telling bestaat vooral uit leads, calls of
 * micro-acties. Lead: geen aankoop met waarde. null zonder mix, en ook als acties van een onbekende soort
 * ("overig") de telling of de waarde domineren: dan is de splitsing geen grond, en geldt de oude regel.
 */
export function accountSoort(mix: Mix | null): AccountSoort | null {
  if (!mix || mix.totaalTelling <= 0) return null;
  if (mix.telling.overig / mix.totaalTelling >= 0.5) return null;
  if (mix.totaalWaarde > 0 && mix.waarde.overig / mix.totaalWaarde >= 0.5) return null;
  if (mix.telling.aankoop / mix.totaalTelling >= 0.5) return "webshop";
  if (mix.waarde.aankoop > 0) return "gemengd";
  return "lead";
}

/**
 * Wat de niet-aankopen in de kolom zijn, in gewone taal: "leads/calls", "micro-acties" (winkelwagen,
 * paginabezoek) of beide. Een account dat vooral micro-acties telt, heet geen leadaccount (review 11 december).
 */
export function nietAankoopTekst(mix: Mix): string {
  const lead = mix.telling.lead;
  const micro = mix.telling.micro;
  const overig = mix.telling.overig;
  const rest = lead + micro + overig;
  if (rest <= 0) return "andere acties";
  if (lead / rest >= 0.7) return "leads/calls";
  if (micro / rest >= 0.7) return "micro-acties (zoals winkelwagen of paginabezoek)";
  if (overig / rest >= 0.7) return "acties van een onbekende soort";
  return "leads, calls en micro-acties";
}

// ── Per actie: reeksen en meetbreuken ──────────────────────────────────────

/** Een actie telt mee voor meetbreuken vanaf dit aandeel in telling of waarde over twaalf maanden. */
export const BREUK_MIN_AANDEEL = 0.05;
/**
 * Een tempo uit minder conversies dan dit (in de maanden waarin de actie telde) is geen tempo: één aankoop in april
 * bij AU$182 kosten "voorspelde" er vier in de maanden erna (review 11 december 2026, een account met vier
 * conversies in totaal). Gelijk aan de bewijsgrens bij nul (BEWIJS_FACTOR_NUL, -ln 0,05 afgerond).
 */
export const BREUK_MIN_TELLING = 3;
/** Een niet-import stopt pas na zoveel lege maanden aan het eind van het venster. */
export const BREUK_MIN_LEGE_MAANDEN = 2;
/**
 * Een lege periode is pas een breuk als nul conversies daar bij het tempo van de actie onwaarschijnlijk is:
 * P(0) = e^-verwacht onder deze kans (5%, DREMPELS.bewijsMaxKans; verwacht >= 3). De aanroeper geeft de drempel mee.
 */
export const BREUK_STANDAARD_MAX_KANS = 0.05;

export interface ActieReeks {
  id: string;
  naam: string;
  soort: ConversieSoort;
  import: boolean;
  /** Telling en waarde per maand ("YYYY-MM-01"), over alle campagnes; `alle`: all_conversions (null als onbekend). */
  perMaand: Map<string, { telling: number; waarde: number; alle: number | null }>;
  telling12: number;
  waarde12: number;
}

export interface Meetbreuk {
  actieId: string;
  naam: string;
  soort: ConversieSoort;
  import: boolean;
  /**
   * Eerste maand met conversies, als die na het begin van de data ligt (de actie begint) en de lege maanden
   * daarvoor bij het tempo van de actie onwaarschijnlijk zijn. Alleen een voorbehoud bij vergelijkingen: een
   * actie die erbij kwam en daarna telt, werkt.
   */
  begint: string | null;
  /** Laatste maand met conversies, als het venster daarna aantoonbaar leeg eindigt (de actie stopt of de import is leeg). */
  stopt: string | null;
  /**
   * Laatste maand in de conversiekolom, als de actie daarna uit de kolom is gehaald maar als secundaire actie
   * (all_conversions) doortelt: geen kapotte meting, wel een voorbehoud bij vergelijkingen (review 12 december 2026:
   * een GA4-belactie heette "telt niets meer sinds februari", terwijl hij elke maand als secundaire actie doortelde).
   * Dan is `stopt` null.
   */
  uitKolom: string | null;
  aandeelTelling: number;
  aandeelWaarde: number;
  telling12: number;
  waarde12: number;
  /** De waarde die de lege maanden na `stopt` bij het tempo van de actie hadden moeten hebben; 0 zonder stop. */
  gemisteWaarde: number;
  tekst: string;
}

export interface PerActie {
  reeksen: ActieReeks[];
  breuken: Meetbreuk[];
  totaalTelling12: number;
  totaalWaarde12: number;
  /** De maanden van het venster (twaalf, oplopend). */
  venster: string[];
  /** De eerste maand met een rij per actie: daarvoor weten we per actie niets. */
  dataVanaf: string;
}

export interface PerActieOpties {
  /** Kosten van het account per maand ("YYYY-MM-01"): de verwachting in een lege maand volgt de uitgaven. */
  kostenPerMaand?: ReadonlyMap<string, number>;
  /** De eerste maand van het account (eerste maand met kosten); een actie die dan begint, begint niet. */
  accountVanaf?: string | null;
  /** De kans waaronder nul conversies in een lege periode een breuk is (DREMPELS.bewijsMaxKans). */
  maxKans?: number;
}

function reeksenVan(rijen: readonly ActieMaandRij[], acties: readonly ActieInfo[]): ActieReeks[] {
  const info = new Map(acties.map((a) => [String(a.id), a]));
  const signaal = waardeSignalen(acties, rijen);
  const per = new Map<string, ActieReeks>();
  for (const r of rijen) {
    const id = String(r.conversion_action_id);
    const a = info.get(id);
    const reeks = per.get(id) ?? {
      id,
      naam: a?.name || r.conversion_action_name || id,
      soort: soortVanActie(a ?? { category: "", type: "", ga4EventName: null, name: r.conversion_action_name ?? "" }, signaal.get(id) ?? GEEN_WAARDE),
      import: isImport(a?.type),
      perMaand: new Map(),
      telling12: 0,
      waarde12: 0,
    };
    const m = String(r.month).slice(0, 10);
    const t = reeks.perMaand.get(m) ?? { telling: 0, waarde: 0, alle: null };
    t.telling += n(r.conversions);
    t.waarde += n(r.conversions_value);
    if (r.all_conversions !== undefined && r.all_conversions !== null) t.alle = (t.alle ?? 0) + n(r.all_conversions);
    reeks.perMaand.set(m, t);
    per.set(id, reeks);
  }
  return [...per.values()];
}

const actiefIn = (r: ActieReeks, m: string) => {
  const t = r.perMaand.get(m);
  return !!t && (t.telling > 0 || t.waarde > 0);
};

/**
 * Hoeveel conversies (en waarde) had de actie in de maanden `leeg` moeten tellen, bij het tempo dat hij had in de
 * maanden `actief`? Met kosten per maand naar rato van de uitgaven (een account dat zijn budget stillegt, mist niets);
 * zonder kosten per maand.
 */
function verwachting(r: ActieReeks, actief: readonly string[], leeg: readonly string[], kosten?: ReadonlyMap<string, number>) {
  const telling = actief.reduce((s, m) => s + (r.perMaand.get(m)?.telling ?? 0), 0);
  const waarde = actief.reduce((s, m) => s + (r.perMaand.get(m)?.waarde ?? 0), 0);
  if (kosten && kosten.size > 0) {
    const kA = actief.reduce((s, m) => s + (kosten.get(m) ?? 0), 0);
    const kL = leeg.reduce((s, m) => s + (kosten.get(m) ?? 0), 0);
    if (kA <= 0) return { telling: 0, waarde: 0 };
    return { telling: (telling / kA) * kL, waarde: (waarde / kA) * kL };
  }
  if (actief.length === 0) return { telling: 0, waarde: 0 };
  return { telling: (telling / actief.length) * leeg.length, waarde: (waarde / actief.length) * leeg.length };
}

/**
 * De acties over de twaalf maanden tot en met `eindMaand`, met hun meetbreuken. Een breuk telt alleen bij een
 * actie die er toe doet (BREUK_MIN_AANDEEL van telling of waarde) en alleen met bewijs (review 11 december 2026:
 * een account dat in februari begon, had bij elke actie "telt pas vanaf februari"; een actie met vier conversies
 * en een wegvallend budget "telde niets meer"):
 *   - begint: de eerste maand met conversies ligt na de eerste maand van de data (de eerste maand met kosten van
 *     het account, de eerste maand met cijfers per actie, het begin van het venster), en nul conversies in de
 *     maanden daartussen is bij het tempo van de actie onwaarschijnlijk;
 *   - stopt: na de laatste maand met conversies is het venster leeg tot het eind, minstens BREUK_MIN_LEGE_MAANDEN
 *     maanden (bij een import één: een lege upload is een gat, geen rust), en nul is daar onwaarschijnlijk.
 */
export function perActieAnalyse(rijen: readonly ActieMaandRij[], acties: readonly ActieInfo[], eindMaand: string, opties: PerActieOpties = {}): PerActie | null {
  const venster = Array.from({ length: 12 }, (_, i) => plusMaanden(eindMaand, i - 11));
  const inVenster = new Set(venster);
  const reeksen = reeksenVan(rijen, acties);
  for (const r of reeksen) {
    for (const [m, t] of r.perMaand) {
      if (!inVenster.has(m)) continue;
      r.telling12 += t.telling;
      r.waarde12 += t.waarde;
    }
  }
  const totaalTelling12 = reeksen.reduce((s, r) => s + r.telling12, 0);
  const totaalWaarde12 = reeksen.reduce((s, r) => s + r.waarde12, 0);
  const dataVanaf = rijen.reduce((min, r) => { const m = String(r.month).slice(0, 10); return !min || m < min ? m : min; }, "");
  if (totaalTelling12 <= 0 && totaalWaarde12 <= 0) return null;

  const maxKans = opties.maxKans ?? BREUK_STANDAARD_MAX_KANS;
  const minVerwacht = -Math.log(maxKans);
  const kosten = opties.kostenPerMaand;
  // Het begin van wat we kunnen zien: het venster, de data per actie en het account zelf.
  const start = [venster[0], dataVanaf, opties.accountVanaf ?? ""].filter(Boolean).sort().at(-1)!;

  const breuken: Meetbreuk[] = [];
  for (const r of reeksen) {
    const aandeelTelling = totaalTelling12 > 0 ? r.telling12 / totaalTelling12 : 0;
    const aandeelWaarde = totaalWaarde12 > 0 ? r.waarde12 / totaalWaarde12 : 0;
    if (aandeelTelling < BREUK_MIN_AANDEEL && aandeelWaarde < BREUK_MIN_AANDEEL) continue;
    const actief = venster.filter((m) => actiefIn(r, m));
    if (actief.length === 0) continue;
    const eerste = actief[0];
    const laatste = actief[actief.length - 1];
    const span = venster.filter((m) => m >= eerste && m <= laatste);
    if (span.reduce((s, m) => s + (r.perMaand.get(m)?.telling ?? 0), 0) < BREUK_MIN_TELLING) continue;

    const voor = venster.filter((m) => m >= start && m < eerste);
    const begint = voor.length > 0 && verwachting(r, span, voor, kosten).telling >= minVerwacht ? eerste : null;

    const na = venster.filter((m) => m > laatste);
    const genoegLeeg = na.length >= BREUK_MIN_LEGE_MAANDEN || (r.import && na.length >= 1);
    const verwachtNa = genoegLeeg ? verwachting(r, span, na, kosten) : { telling: 0, waarde: 0 };
    const leegInKolom = genoegLeeg && verwachtNa.telling >= minVerwacht;
    // Telt de actie in die lege maanden als secundaire actie door (all_conversions bij zijn tempo), dan is hij uit de
    // kolom gehaald, niet kapot. Zonder all_conversions blijft het een stop: dat is niet te onderscheiden.
    const alleNa = na.reduce((s, m) => s + (r.perMaand.get(m)?.alle ?? 0), 0);
    const alleBekend = na.some((m) => r.perMaand.get(m)?.alle != null);
    const uitKolom = leegInKolom && alleBekend && alleNa >= minVerwacht && alleNa >= verwachtNa.telling / 2 ? laatste : null;
    const stopt = leegInKolom && !uitKolom ? laatste : null;
    if (!begint && !stopt && !uitKolom) continue;

    const soortTekst = `${r.import ? "offline import, " : ""}${SOORT_LABEL[r.soort]}`;
    const delen: string[] = [];
    if (begint) delen.push(`telt pas vanaf ${maandNaam(begint)}`);
    if (stopt) {
      delen.push(r.import && na.length === 1
        ? `is leeg in ${maandNaam(eindMaand)} (laatste upload: ${maandNaam(stopt)})`
        : `telt niets meer sinds ${maandNaam(plusMaanden(stopt, 1))}`);
    }
    if (uitKolom) delen.push(`is sinds ${maandNaam(plusMaanden(uitKolom, 1))} uit de conversiekolom gehaald en telt nog als secundaire conversie (${eenDecimaal(alleNa)} in ${maandBereik(na[0], na[na.length - 1])})`);
    breuken.push({
      actieId: r.id, naam: r.naam, soort: r.soort, import: r.import, begint, stopt, uitKolom,
      aandeelTelling, aandeelWaarde, telling12: r.telling12, waarde12: r.waarde12,
      gemisteWaarde: stopt ? verwachtNa.waarde : 0,
      tekst: `'${r.naam}' (${soortTekst}) ${delen.join(" en ")}`,
    });
  }
  breuken.sort((a, b) => b.aandeelWaarde + b.aandeelTelling - (a.aandeelWaarde + a.aandeelTelling));
  return { reeksen, breuken, totaalTelling12, totaalWaarde12, venster, dataVanaf };
}

/** De telling over de maanden `maanden`, alleen van de acties zonder meetbreuk. */
export function tellingZonderBreuk(pa: PerActie, maanden: readonly string[]): number {
  const breuk = new Set(pa.breuken.map((b) => b.actieId));
  let som = 0;
  for (const r of pa.reeksen) {
    if (breuk.has(r.id)) continue;
    for (const m of maanden) som += r.perMaand.get(m)?.telling ?? 0;
  }
  return som;
}

/**
 * Is een vergelijking tussen twee perioden over de acties eerlijk? Nee als een actie met minstens
 * `drempel` van de telling of de waarde in de ene periode in de andere niets telt. Geeft die acties.
 */
export function onvergelijkbareActies(pa: PerActie, a: readonly string[], b: readonly string[], drempel = 0.1): string[] {
  const som = (r: ActieReeks, ms: readonly string[]) => ms.reduce((s, m) => {
    const t = r.perMaand.get(m);
    return { telling: s.telling + (t?.telling ?? 0), waarde: s.waarde + (t?.waarde ?? 0) };
  }, { telling: 0, waarde: 0 });
  const tot = (ms: readonly string[]) => pa.reeksen.reduce((s, r) => {
    const x = som(r, ms);
    return { telling: s.telling + x.telling, waarde: s.waarde + x.waarde };
  }, { telling: 0, waarde: 0 });
  const ta = tot(a);
  const tb = tot(b);
  const namen: string[] = [];
  for (const r of pa.reeksen) {
    const x = som(r, a);
    const y = som(r, b);
    const zwaarA = (ta.telling > 0 && x.telling / ta.telling >= drempel) || (ta.waarde > 0 && x.waarde / ta.waarde >= drempel);
    const zwaarB = (tb.telling > 0 && y.telling / tb.telling >= drempel) || (tb.waarde > 0 && y.waarde / tb.waarde >= drempel);
    const leegA = x.telling <= 0 && x.waarde <= 0;
    const leegB = y.telling <= 0 && y.waarde <= 0;
    if ((zwaarA && leegB) || (zwaarB && leegA)) namen.push(r.naam);
  }
  return namen;
}

/** "jul t/m okt 2026" voor de maanden waarin een actie iets telde binnen het venster. */
/** De maanden van het venster waarin een actie iets telde (telling of waarde), oplopend; leeg als hij niets telde. */
export function actieveMaanden(pa: PerActie, actieId: string): string[] {
  const r = pa.reeksen.find((x) => x.id === actieId);
  return r ? pa.venster.filter((m) => actiefIn(r, m)) : [];
}

export function actieveMaandenTekst(pa: PerActie, actieId: string): string | null {
  const actief = actieveMaanden(pa, actieId);
  if (actief.length === 0) return null;
  return maandBereik(actief[0], actief[actief.length - 1]);
}

/**
 * Ingeschakelde acties die in alle rijen (24 maanden) nooit iets telden: geen conversie, geen waarde en geen enkele
 * all_conversion. null als all_conversions niet gelezen is (oudere rijen): dan telt een secundaire actie altijd 0 en is
 * "nooit geteld" niet te onderscheiden van "telt buiten de kolom" (review 12 december 2026: drie imports van een belkoppeling
 * en een CRM stonden ingeschakeld en telden in 24 maanden niets).
 */
export function nooitGeteld(acties: readonly ActieInfo[], rijen: readonly ActieMaandRij[]): ActieInfo[] | null {
  if (!rijen.some((r) => r.all_conversions !== undefined && r.all_conversions !== null)) return null;
  const geteld = new Set(rijen
    .filter((r) => n(r.conversions) > 0 || n(r.conversions_value) > 0 || n(r.all_conversions) > 0)
    .map((r) => String(r.conversion_action_id)));
  return acties.filter((a) => a.status === "ENABLED" && !geteld.has(String(a.id)));
}

// ── Meetbreuken die de kolom zelf maakt (jury 17 december 2026) ──────────────

/**
 * Een micro-actie (paginabezoek, winkelwagen, begin van de checkout) die in het venster in de conversiekolom telde. Altijd
 * gemeld, los van BREUK_MIN_AANDEEL (jury 17 december 2026: een begin-checkout-actie telde twee maanden met een flinke
 * waarde mee en bleef onder de 5%, dus "geen meetbreuk"). `nogInKolom`: de actie staat vandaag nog in de kolom.
 */
export interface MicroInKolom {
  actieId: string;
  naam: string;
  /** De maanden van het venster waarin hij in de kolom telde, met telling en waarde. */
  perMaand: Array<{ maand: string; telling: number; waarde: number }>;
  telling: number;
  waarde: number;
  nogInKolom: boolean;
}

export function microInKolom(pa: PerActie, acties: readonly ActieInfo[]): MicroInKolom[] {
  const info = new Map(acties.map((a) => [String(a.id), a]));
  const uit: MicroInKolom[] = [];
  for (const r of pa.reeksen) {
    if (r.soort !== "micro") continue;
    const perMaand = pa.venster
      .map((m) => ({ maand: m, telling: r.perMaand.get(m)?.telling ?? 0, waarde: r.perMaand.get(m)?.waarde ?? 0 }))
      .filter((x) => x.telling > 0);
    if (perMaand.length === 0) continue;
    const a = info.get(r.id);
    uit.push({
      actieId: r.id, naam: r.naam, perMaand,
      telling: perMaand.reduce((s, x) => s + x.telling, 0), waarde: perMaand.reduce((s, x) => s + x.waarde, 0),
      nogInKolom: !!a && a.includeInConversionsMetric && a.status === "ENABLED",
    });
  }
  return uit.sort((a, b) => b.waarde - a.waarde || b.telling - a.telling);
}

/**
 * Een actie die in de laatste maand van het venster in de conversiekolom telde (conversions > 0) en er vandaag niet meer in
 * staat (includeInConversionsMetric false). Vanaf de maand na het venster telt hij niet meer mee: een meetbreuk, ook al ligt
 * hij na het venster (jury 17 december 2026: een paginabezoek ging begin december op secundair en het aantal conversies zakte
 * met twee derde, terwijl #50 "geen meetbreuk" zei). Alleen acties met minstens BREUK_MIN_AANDEEL van de telling van die
 * maand, en micro-acties altijd. Ook een actie die nu verwijderd of gepauzeerd is (`status`).
 */
export interface KolomUit {
  actieId: string;
  naam: string;
  soort: ConversieSoort;
  /** De laatste maand van het venster, waarin hij nog telde. */
  maand: string;
  telling: number;
  /** Zijn deel van de telling van die maand. */
  aandeel: number;
  /** De status van vandaag: ENABLED (dan op secundair), REMOVED, PAUSED, ... */
  status: string;
}

/**
 * Waarom een actie die in de kolom telde, er nu niet meer in telt: op secundair, verwijderd of gepauzeerd (review 17 december
 * 2026: een verwijderde actie heette "nu op secundair").
 */
export function buitenKolomTekst(status: string | null | undefined): string {
  const st = String(status ?? "").toUpperCase();
  if (st === "REMOVED") return "nu verwijderd";
  if (st === "HIDDEN") return "nu verborgen";
  if (st !== "ENABLED") return "nu uitgeschakeld";
  return "nu op secundair";
}

export function kolomUitNaVenster(pa: PerActie, acties: readonly ActieInfo[]): KolomUit[] {
  const eind = pa.venster[pa.venster.length - 1];
  const info = new Map(acties.map((a) => [String(a.id), a]));
  const totaal = pa.reeksen.reduce((s, r) => s + (r.perMaand.get(eind)?.telling ?? 0), 0);
  if (!(totaal > 0)) return [];
  const uit: KolomUit[] = [];
  for (const r of pa.reeksen) {
    const t = r.perMaand.get(eind)?.telling ?? 0;
    const a = info.get(r.id);
    // Uit de kolom: secundair, maar ook verwijderd of gepauzeerd (die tellen niet meer, wat de vlag ook zegt).
    if (!(t > 0) || !a || (a.includeInConversionsMetric && a.status === "ENABLED")) continue;
    const aandeel = t / totaal;
    if (aandeel < BREUK_MIN_AANDEEL && r.soort !== "micro") continue;
    uit.push({ actieId: r.id, naam: r.naam, soort: r.soort, maand: eind, telling: t, aandeel, status: a.status });
  }
  return uit.sort((a, b) => b.telling - a.telling);
}

/** Een doorlopende actie verandert rond een breukmaand pas "door de meting" vanaf dit deel (twee maanden tegen twee). */
export const STAP_MIN_VERANDERING = 0.3;
/** ... en alleen bij minstens zoveel conversies per maand (het gemiddelde ervoor of erna). */
export const STAP_MIN_PER_MAAND = 20;

/**
 * Een doorlopende actie die rond een bekende breukmaand van een ANDERE actie (die begint, stopt of uit de kolom gaat) van
 * niveau verspringt: de twee maanden ervoor tegen de maand zelf en de maand erna, meer dan STAP_MIN_VERANDERING verschil bij
 * minstens STAP_MIN_PER_MAAND per maand. Met kosten per maand moet ook het aantal per uitgegeven euro zo verspringen (anders
 * is het de vraag of het budget, niet de meting), en met all_conversions mogen die niet bijna even hard meespringen (dan
 * veranderde de vraag, niet de telling in de kolom). Jury 17 december 2026: een geïmporteerde belactie zakte van ~69 naar ~40
 * per maand in de maand waarin de GA4-belactie uit de kolom ging, en #50 zei "geen meetfout".
 */
export interface NiveauStap {
  actieId: string;
  naam: string;
  /** De breukmaand: de eerste maand na de wissel. */
  maand: string;
  voor: number;
  na: number;
  verandering: number;
  /** Het gemiddelde van all_conversions ervoor en erna; null als onbekend. */
  alleVoor: number | null;
  alleNa: number | null;
  /** De actie(s) waarvan de wissel in die maand valt. */
  oorzaak: string[];
}

export function niveausprongen(
  pa: PerActie,
  breukMaanden: ReadonlyArray<{ maand: string; actieId: string; naam: string }>,
  kosten?: ReadonlyMap<string, number>,
): NiveauStap[] {
  const eind = pa.venster[pa.venster.length - 1];
  const perMaand = new Map<string, Array<{ actieId: string; naam: string }>>();
  for (const b of breukMaanden) perMaand.set(b.maand, [...(perMaand.get(b.maand) ?? []), b]);
  const uit: NiveauStap[] = [];
  for (const [b, wissels] of [...perMaand].sort((x, y) => x[0].localeCompare(y[0]))) {
    const voorM = [plusMaanden(b, -2), plusMaanden(b, -1)];
    const naM = [b, plusMaanden(b, 1)];
    if (voorM[0] < pa.dataVanaf || naM[1] > eind) continue;
    const ids = new Set(wissels.map((w) => w.actieId));
    for (const r of pa.reeksen) {
      if (ids.has(r.id) || r.soort === "micro") continue;
      const t = (ms: string[]) => ms.map((m) => r.perMaand.get(m)?.telling ?? 0);
      if ([...t(voorM), ...t(naM)].some((x) => !(x > 0))) continue;
      const gem = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
      const voor = gem(t(voorM));
      const na = gem(t(naM));
      if (Math.max(voor, na) < STAP_MIN_PER_MAAND) continue;
      const verandering = na / voor - 1;
      if (Math.abs(verandering) <= STAP_MIN_VERANDERING) continue;
      if (kosten && kosten.size > 0) {
        const kV = voorM.reduce((s, m) => s + (kosten.get(m) ?? 0), 0);
        const kN = naM.reduce((s, m) => s + (kosten.get(m) ?? 0), 0);
        if (kV > 0 && kN > 0) {
          const perKost = (na * 2 / kN) / (voor * 2 / kV) - 1;
          if (Math.abs(perKost) <= STAP_MIN_VERANDERING || Math.sign(perKost) !== Math.sign(verandering)) continue;
        }
      }
      const alle = (ms: string[]) => {
        const xs = ms.map((m) => r.perMaand.get(m)?.alle);
        return xs.every((x) => x != null) ? gem(xs as number[]) : null;
      };
      // Sprongen alle conversies (ook buiten de kolom) bijna even hard mee, dan veranderde de vraag, niet de telling in de kolom.
      const alleVoor = alle(voorM);
      const alleNa = alle(naM);
      if (alleVoor != null && alleNa != null && alleVoor > 0 && Math.abs(alleNa / alleVoor - 1) >= Math.abs(verandering) / 2) continue;
      uit.push({ actieId: r.id, naam: r.naam, maand: b, voor, na, verandering, alleVoor, alleNa, oorzaak: wissels.map((w) => w.naam) });
    }
  }
  return uit;
}

/**
 * De overgang van hele naar fractionele conversies (een ander attributiemodel, bijvoorbeeld van laatste klik naar
 * datagedreven): de eerste maand waarin een actie met minstens BREUK_MIN_AANDEEL van de telling geen heel getal meer telt,
 * na minstens twee maanden met alleen hele getallen, en daarna in minstens twee derde van de maanden fracties. Een voorbehoud
 * bij de jaarvergelijking (jury 17 december 2026). null zonder zo'n overgang.
 */
export function overgangNaarFracties(pa: PerActie): { actieId: string; naam: string; maand: string } | null {
  const heel = (x: number) => Math.abs(x - Math.round(x)) < 0.001;
  let beste: { actieId: string; naam: string; maand: string; telling: number } | null = null;
  for (const r of pa.reeksen) {
    if (r.soort === "micro" || pa.totaalTelling12 <= 0 || r.telling12 / pa.totaalTelling12 < BREUK_MIN_AANDEEL) continue;
    const ms = [...r.perMaand.entries()].filter(([, t]) => t.telling > 0).sort((a, b) => a[0].localeCompare(b[0]));
    const i = ms.findIndex(([, t]) => !heel(t.telling));
    if (i < 2) continue;
    const na = ms.slice(i);
    if (na.length < 2 || na.filter(([, t]) => !heel(t.telling)).length < (na.length * 2) / 3) continue;
    if (!beste || r.telling12 > beste.telling) beste = { actieId: r.id, naam: r.naam, maand: ms[i][0], telling: r.telling12 };
  }
  return beste ? { actieId: beste.actieId, naam: beste.naam, maand: beste.maand } : null;
}

/**
 * Twee ingeschakelde aankoopacties die hun laatste conversie op hetzelfde moment kregen (last_request_at binnen
 * DUBBEL_MAX_SECONDEN): waarschijnlijk twee tags op dezelfde aankoop (jury 17 december 2026: een GTM-aankooptag en een
 * tweede aankooptag kregen hun laatste verzoek binnen dezelfde milliseconde, en telden per maand bijna even veel). Een
 * onbekend moment (leeg, of het begin van de Unix-tijd) telt niet. Puur.
 */
export const DUBBEL_MAX_SECONDEN = 2;

export function dubbeleAankooptags(acties: readonly ActieInfo[]): Array<[ActieInfo, ActieInfo]> {
  const moment = (a: ActieInfo) => {
    const t = Date.parse(String(a.laatsteVerzoekOp ?? "").replace(" ", "T"));
    return Number.isFinite(t) && t > Date.UTC(2000, 0, 1) ? t : null;
  };
  const kandidaten = acties
    .filter((a) => a.status === "ENABLED" && soortVanCategorie(a.category) === "aankoop" && moment(a) != null)
    .sort((a, b) => moment(a)! - moment(b)!);
  const paren: Array<[ActieInfo, ActieInfo]> = [];
  for (let i = 0; i < kandidaten.length; i++) {
    for (let j = i + 1; j < kandidaten.length; j++) {
      if (moment(kandidaten[j])! - moment(kandidaten[i])! > DUBBEL_MAX_SECONDEN * 1000) break;
      paren.push([kandidaten[i], kandidaten[j]]);
    }
  }
  return paren;
}

// ── Conversiedoelen op campagneniveau ──────────────────────────────────────

/** In een campagnemaand telt een actie "niet" als conversie onder dit deel van al haar conversies (all_conversions). */
export const DOEL_CAMPAGNE_MAX_AANDEEL = 0.5;
/** ... en alleen als dezelfde actie in diezelfde maand in een andere campagne wel minstens zo'n deel telt. */
export const DOEL_CAMPAGNE_ELDERS_AANDEEL = 0.8;
/** Een campagne telt mee vanaf zoveel all_conversions over de maanden met dat patroon. */
export const DOEL_CAMPAGNE_MIN_ALLE = 10;

export interface CampagneDoelBreuk {
  actieId: string;
  naam: string;
  /** De eerste maand (binnen de gelezen maanden) met het patroon, en de laatste. */
  van: string;
  tot: string;
  /**
   * De eerste maand NA `tot` (binnen de gelezen maanden) waarin die campagnes de actie weer als conversie tellen (minstens
   * DOEL_CAMPAGNE_ELDERS_AANDEEL van al haar conversies): het campagnedoel is hersteld, en "zet de campagne terug op de
   * accountdoelen" is dan verouderd advies (jury 18 december 2026: hersteld sinds september, advies in december). null als het
   * patroon tot het eind loopt of als er na `tot` niets te zien is.
   */
  hersteld: string | null;
  campagnes: Array<{ campagne: string; maanden: string[]; conversies: number; alle: number }>;
  conversies: number;
  alle: number;
}

/**
 * Een actie in de conversiekolom die in sommige campagnes (bijna) niet als conversie telt terwijl ze daar wel doortelt in
 * all_conversions, en in dezelfde maand in een andere campagne wel volledig telt: dan heeft die campagne eigen
 * conversiedoelen (doelen op campagneniveau), en meet de kolom daar die actie niet. Geen kolomwissel op accountniveau: die
 * raakt elke campagne tegelijk (jury 17 december 2026, derde ronde: een belactie telde van februari tot en met augustus 0
 * conversies in drie campagnes bij 18 tot 58 alle conversies, en #50 schreef de sprong toe aan een andere actie die in
 * februari van de kolom wisselde). Micro-acties tellen niet mee. Puur.
 */
export function campagneDoelBreuken(rijen: readonly ActieMaandRij[], acties: readonly ActieInfo[], binnen: (maand: string) => boolean): CampagneDoelBreuk[] {
  const inKolom = new Map(acties.filter((a) => a.includeInConversionsMetric).map((a) => [String(a.id), a]));
  const soort = soortKaart(acties, rijen);
  // Per actie en maand: de campagnerijen met all_conversions.
  const per = new Map<string, Map<string, Array<{ campagne: string; conv: number; alle: number }>>>();
  for (const r of rijen) {
    const id = String(r.conversion_action_id);
    const m = String(r.month).slice(0, 10);
    if (!inKolom.has(id) || soort.get(id) === "micro" || !binnen(m) || !r.campaign_name) continue;
    if (r.all_conversions === undefined || r.all_conversions === null) continue;
    const alle = n(r.all_conversions);
    if (!(alle > 0)) continue;
    const maanden = per.get(id) ?? new Map();
    maanden.set(m, [...(maanden.get(m) ?? []), { campagne: r.campaign_name, conv: n(r.conversions), alle }]);
    per.set(id, maanden);
  }
  const uit: CampagneDoelBreuk[] = [];
  for (const [id, maanden] of per) {
    const perCampagne = new Map<string, { maanden: string[]; conversies: number; alle: number }>();
    for (const [m, cs] of maanden) {
      const elders = cs.some((c) => c.conv >= c.alle * DOEL_CAMPAGNE_ELDERS_AANDEEL && c.alle >= 1);
      if (!elders) continue;
      for (const c of cs) {
        if (!(c.conv < c.alle * DOEL_CAMPAGNE_MAX_AANDEEL)) continue;
        const t = perCampagne.get(c.campagne) ?? { maanden: [], conversies: 0, alle: 0 };
        t.maanden.push(m); t.conversies += c.conv; t.alle += c.alle;
        perCampagne.set(c.campagne, t);
      }
    }
    const campagnes = [...perCampagne]
      .filter(([, t]) => t.alle >= DOEL_CAMPAGNE_MIN_ALLE && t.maanden.length >= 2)
      .map(([campagne, t]) => ({ campagne, maanden: [...t.maanden].sort(), conversies: t.conversies, alle: t.alle }))
      .sort((a, b) => b.alle - a.alle);
    if (campagnes.length === 0) continue;
    const alleMaanden = campagnes.flatMap((c) => c.maanden).sort();
    const tot = alleMaanden[alleMaanden.length - 1];
    // Hersteld: in een maand na `tot` telt minstens één van die campagnes de actie weer (bijna) volledig, en geen van die
    // campagnes met conversies van de actie in die maand telt hem daar nog niet (review 18 december 2026: het commentaar zei
    // dat al, de code toetste alleen "minstens één").
    const namen = new Set(campagnes.map((c) => c.campagne));
    const na = [...maanden.entries()].filter(([m]) => m > tot).sort((a, b) => a[0].localeCompare(b[0]));
    const hersteld = na.find(([, cs]) => {
      const eigen = cs.filter((c) => namen.has(c.campagne) && c.alle >= 1);
      return eigen.length > 0 && eigen.every((c) => c.conv >= c.alle * DOEL_CAMPAGNE_ELDERS_AANDEEL);
    })?.[0] ?? null;
    uit.push({
      actieId: id, naam: inKolom.get(id)?.name ?? id, van: alleMaanden[0], tot, hersteld, campagnes,
      conversies: campagnes.reduce((s, c) => s + c.conversies, 0), alle: campagnes.reduce((s, c) => s + c.alle, 0),
    });
  }
  return uit.sort((a, b) => b.alle - a.alle);
}

// ── Een importbreuk ────────────────────────────────────────────────────────

/** Een import valt weg als zijn conversies (ook buiten de kolom) per uitgegeven bedrag zoveel dalen, twee maanden tegen twee. */
export const IMPORT_BREUK_DREMPEL = 0.4;
/** Alleen bij een import met minstens zoveel conversies per maand ervoor. */
export const IMPORT_BREUK_MIN_PER_MAAND = 15;

export interface ImportBreuk {
  actieId: string;
  naam: string;
  /** De eerste maand na de breuk. */
  maand: string;
  /** All_conversions in de twee maanden ervoor en de twee erna (opgeteld), en de laatste maand van het venster. */
  voor: number;
  na: number;
  laatste: number;
  /** De verandering per uitgegeven bedrag (negatief). */
  perBedrag: number;
  zuster: { naam: string; voor: number; na: number; perBedrag: number; id?: string };
}

/** Het kanaal van een actie uit naam, GA4-gebeurtenis en categorie: om een zusteractie te kiezen die hetzelfde meet. */
function kanaalVan(a: Pick<ActieInfo, "name" | "category" | "ga4EventName"> | undefined, naam: string): string | null {
  const w = `_${String(a?.ga4EventName ?? "")}_${naam}_`.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (/(call|phone|telefo|_bel|_tel_)/.test(w) || a?.category === "PHONE_CALL_LEAD") return "telefoon";
  if (/_(chat|livechat)_/.test(w)) return "chat";
  if (/_(form|forms|formulier|quote|offerte)_/.test(w) || a?.category === "SUBMIT_LEAD_FORM") return "formulier";
  return null;
}

/**
 * Een geïmporteerde actie (UPLOAD_..., isImport) waarvan alle conversies (all_conversions, ook buiten de kolom) per uitgegeven
 * bedrag met minstens IMPORT_BREUK_DREMPEL dalen, de twee maanden vóór een maand tegen die maand en de volgende, en daarna
 * laag blijven, terwijl een ZUSTERACTIE die niet geïmporteerd wordt (dezelfde soort, bij voorkeur hetzelfde kanaal: telefoon
 * naast telefoon) per bedrag minder dan half zo hard daalt. Dan haperde of veranderde de import, niet de vraag (jury 18
 * december 2026: een geïmporteerde belactie halveerde in september terwijl de GA4-belactie stabiel bleef; de audit zag het
 * niet). Zonder zusteractie of zonder all_conversions geen oordeel. Per actie de zwaarste maand. Puur.
 */
export function importBreuken(pa: PerActie, acties: readonly ActieInfo[], kosten: ReadonlyMap<string, number>): ImportBreuk[] {
  const info = new Map(acties.map((a) => [String(a.id), a]));
  const v = pa.venster;
  const eind = v[v.length - 1];
  const alle = (r: ActieReeks, ms: readonly string[]) => {
    const xs = ms.map((m) => r.perMaand.get(m)?.alle);
    return xs.every((x) => x != null) ? (xs as number[]).reduce((s, x) => s + x, 0) : null;
  };
  const k = (ms: readonly string[]) => ms.reduce((s, m) => s + (kosten.get(m) ?? 0), 0);
  const uit: ImportBreuk[] = [];
  for (const r of pa.reeksen) {
    if (!r.import || r.soort === "micro") continue;
    const kanaal = kanaalVan(info.get(r.id), r.naam);
    const zussen = pa.reeksen.filter((z) => z.id !== r.id && !z.import && z.soort === r.soort);
    const voorkeur = kanaal ? zussen.filter((z) => kanaalVan(info.get(z.id), z.naam) === kanaal) : [];
    const kandidaten = voorkeur.length > 0 ? voorkeur : zussen;
    let beste: ImportBreuk | null = null;
    for (let i = 2; i + 1 < v.length; i++) {
      const voorM = [v[i - 2], v[i - 1]], naM = [v[i], v[i + 1]], restM = v.slice(i);
      const aV = alle(r, voorM), aN = alle(r, naM), aR = alle(r, restM);
      const kV = k(voorM), kN = k(naM), kR = k(restM);
      if (aV == null || aN == null || aR == null || !(kV > 0) || !(kN > 0) || !(kR > 0) || aV / 2 < IMPORT_BREUK_MIN_PER_MAAND) continue;
      const perBedrag = (aN / kN) / (aV / kV) - 1;
      const rest = (aR / kR) / (aV / kV) - 1;
      if (perBedrag > -IMPORT_BREUK_DREMPEL || rest > -IMPORT_BREUK_DREMPEL) continue;
      // De zuster met het meeste volume ervoor.
      const z = kandidaten
        .map((x) => ({ x, voor: alle(x, voorM), na: alle(x, naM) }))
        .filter((y): y is { x: ActieReeks; voor: number; na: number } => y.voor != null && y.na != null && y.voor > 0)
        .sort((a, b) => b.voor - a.voor)[0];
      if (!z) continue;
      const zPerBedrag = (z.na / kN) / (z.voor / kV) - 1;
      if (zPerBedrag <= perBedrag / 2) continue;
      if (!beste || perBedrag < beste.perBedrag) {
        beste = { actieId: r.id, naam: r.naam, maand: v[i], voor: aV, na: aN, laatste: r.perMaand.get(eind)?.alle ?? 0, perBedrag, zuster: { naam: z.x.naam, voor: z.voor, na: z.na, perBedrag: zPerBedrag, id: z.x.id } };
      }
    }
    if (beste) uit.push(beste);
  }
  return uit;
}

// ── De importbreuk per campagne (jury 19 december 2026) ──

/** Een campagne telt mee in de ontleding vanaf zoveel conversies van de import in de twee maanden voor de breuk. */
export const IMPORT_CAMPAGNE_MIN = 3;
/** De zusteractie daalt in een campagne mee bij een daling van minstens dit deel. */
export const ZUSTER_MEE_DREMPEL = 0.25;

export interface ImportPerCampagne {
  campagne: string;
  importVoor: number;
  importNa: number;
  zusterVoor: number;
  zusterNa: number;
  kostenVoor: number;
  kostenNa: number;
  /** De import daalde in deze campagne met minstens IMPORT_BREUK_DREMPEL. */
  importDaalt: boolean;
  /** De zusteractie daalde mee (minstens ZUSTER_MEE_DREMPEL); false als ze daar niet meetbaar is (zusterVoor 0). */
  zusterDaaltMee: boolean;
}

/**
 * De importbreuk per campagne (jury 19 december 2026): op accountniveau halveerde een geïmporteerde belactie terwijl de
 * GA4-belactie "stabiel in aantal" bleef, en de audit concludeerde "een haperende import, niet minder vraag". Per campagne daalde
 * de GA4-actie in de grootste campagnes ook flink, en halveerden daar de kosten: deels vraag en budget, deels mogelijk de import.
 * Per campagne met minstens IMPORT_CAMPAGNE_MIN conversies van de import in de twee maanden ervoor en kosten in beide periodes:
 * de import en de zuster (all_conversions, anders conversions) in de twee maanden voor en na de breuk, en de kosten. De grootste
 * campagnes eerst. Leeg zonder het id van de zuster. Puur.
 */
export function importPerCampagne(
  b: ImportBreuk, rijen: readonly ActieMaandRij[], kosten: ReadonlyArray<{ campaign_name: string; month: string; cost: number | string | null }>,
): ImportPerCampagne[] {
  const zusterId = b.zuster.id;
  if (!zusterId) return [];
  const voorM = new Set([plusMaanden(b.maand, -2), plusMaanden(b.maand, -1)]);
  const naM = new Set([b.maand, plusMaanden(b.maand, 1)]);
  const kant = (m: string) => (voorM.has(m) ? "voor" : naM.has(m) ? "na" : null);
  const per = new Map<string, { importVoor: number; importNa: number; zusterVoor: number; zusterNa: number; kostenVoor: number; kostenNa: number }>();
  const leeg = () => ({ importVoor: 0, importNa: 0, zusterVoor: 0, zusterNa: 0, kostenVoor: 0, kostenNa: 0 });
  for (const r of rijen) {
    const k = kant(String(r.month).slice(0, 10));
    const id = String(r.conversion_action_id);
    if (!k || !r.campaign_name || (id !== b.actieId && id !== zusterId)) continue;
    const x = per.get(r.campaign_name) ?? leeg();
    const aantal = r.all_conversions != null ? n(r.all_conversions) : n(r.conversions);
    if (id === b.actieId) { if (k === "voor") x.importVoor += aantal; else x.importNa += aantal; }
    else if (k === "voor") x.zusterVoor += aantal; else x.zusterNa += aantal;
    per.set(r.campaign_name, x);
  }
  for (const r of kosten) {
    const k = kant(String(r.month).slice(0, 10));
    const x = per.get(r.campaign_name);
    if (!k || !x) continue;
    if (k === "voor") x.kostenVoor += n(r.cost); else x.kostenNa += n(r.cost);
  }
  return [...per.entries()]
    .filter(([, x]) => x.importVoor >= IMPORT_CAMPAGNE_MIN && x.kostenVoor > 0)
    .map(([campagne, x]) => ({
      campagne, ...x,
      importDaalt: x.importNa / x.importVoor - 1 <= -IMPORT_BREUK_DREMPEL,
      zusterDaaltMee: x.zusterVoor > 0 && x.zusterNa / x.zusterVoor - 1 <= -ZUSTER_MEE_DREMPEL,
    }))
    .sort((a, c) => c.importVoor - a.importVoor);
}

/**
 * Is de importbreuk per campagne een HAPERENDE IMPORT? Alleen als de import in de meeste campagnes daalde EN de zuster daar in de
 * meeste campagnes waar ze meetbaar is NIET meedaalde. null zonder campagne waar de zuster meetbaar is (dan niet te ontleden). Puur.
 */
export function importHapert(per: readonly ImportPerCampagne[]): boolean | null {
  const meetbaar = per.filter((x) => x.zusterVoor > 0);
  if (per.length === 0 || meetbaar.length === 0) return null;
  const daalt = per.filter((x) => x.importDaalt).length;
  const zonderMee = meetbaar.filter((x) => x.importDaalt && !x.zusterDaaltMee).length;
  return daalt * 2 > per.length && zonderMee * 2 > meetbaar.length;
}
