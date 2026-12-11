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
const MICRO = new Set([
  "PAGE_VIEW", "ENGAGEMENT", "ADD_TO_CART", "BEGIN_CHECKOUT", "DOWNLOAD", "OUTBOUND_CLICK", "GET_DIRECTIONS",
  "STORE_VISIT", "DEFAULT",
]);

export function soortVanCategorie(categorie: string | null | undefined): ConversieSoort {
  const c = String(categorie ?? "").toUpperCase();
  if (AANKOOP.has(c)) return "aankoop";
  if (LEAD.has(c)) return "lead";
  if (MICRO.has(c)) return "micro";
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
}

export interface ActieMaandRij {
  month: string;
  campaign_name: string | null;
  conversion_action_id: string;
  conversion_action_name: string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
}

const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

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

/** De soort van een actie-id; een actie die niet in de lijst staat is "overig". */
export function soortKaart(acties: readonly ActieInfo[]): Map<string, ConversieSoort> {
  return new Map(acties.map((a) => [String(a.id), soortVanCategorie(a.category)]));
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
  const soort = soortKaart(acties);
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

const eenDecimaal = (v: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(v);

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
 * micro-acties. Lead: geen aankoop met waarde. null zonder mix.
 */
export function accountSoort(mix: Mix | null): AccountSoort | null {
  if (!mix || mix.totaalTelling <= 0) return null;
  if (mix.telling.aankoop / mix.totaalTelling >= 0.5) return "webshop";
  if (mix.waarde.aankoop > 0) return "gemengd";
  return "lead";
}

// ── Per actie: reeksen en meetbreuken ──────────────────────────────────────

/** Een actie telt mee voor meetbreuken vanaf dit aandeel in telling of waarde over twaalf maanden. */
export const BREUK_MIN_AANDEEL = 0.05;
/** En vanaf zoveel conversies (of een waarde) over twaalf maanden. */
export const BREUK_MIN_TELLING = 3;
/** Een niet-import stopt pas na zoveel lege maanden aan het eind van het venster. */
export const BREUK_MIN_LEGE_MAANDEN = 2;

export interface ActieReeks {
  id: string;
  naam: string;
  soort: ConversieSoort;
  import: boolean;
  /** Telling en waarde per maand ("YYYY-MM-01"), over alle campagnes. */
  perMaand: Map<string, { telling: number; waarde: number }>;
  telling12: number;
  waarde12: number;
}

export interface Meetbreuk {
  actieId: string;
  naam: string;
  soort: ConversieSoort;
  import: boolean;
  /** Eerste maand met conversies binnen het venster, als die na het begin ligt (de actie begint). */
  begint: string | null;
  /** Laatste maand met conversies, als het venster daarna leeg eindigt (de actie stopt of de import is leeg). */
  stopt: string | null;
  aandeelTelling: number;
  aandeelWaarde: number;
  telling12: number;
  waarde12: number;
  tekst: string;
}

export interface PerActie {
  reeksen: ActieReeks[];
  breuken: Meetbreuk[];
  totaalTelling12: number;
  totaalWaarde12: number;
  /** De maanden van het venster (twaalf, oplopend). */
  venster: string[];
}

function reeksenVan(rijen: readonly ActieMaandRij[], acties: readonly ActieInfo[]): ActieReeks[] {
  const info = new Map(acties.map((a) => [String(a.id), a]));
  const per = new Map<string, ActieReeks>();
  for (const r of rijen) {
    const id = String(r.conversion_action_id);
    const a = info.get(id);
    const reeks = per.get(id) ?? {
      id,
      naam: a?.name || r.conversion_action_name || id,
      soort: soortVanCategorie(a?.category),
      import: isImport(a?.type),
      perMaand: new Map(),
      telling12: 0,
      waarde12: 0,
    };
    const m = String(r.month).slice(0, 10);
    const t = reeks.perMaand.get(m) ?? { telling: 0, waarde: 0 };
    t.telling += n(r.conversions);
    t.waarde += n(r.conversions_value);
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
 * De acties over de twaalf maanden tot en met `eindMaand`, met hun meetbreuken. Een breuk telt alleen
 * bij een actie die er toe doet (BREUK_MIN_AANDEEL van telling of waarde, BREUK_MIN_TELLING):
 *   - begint: de eerste maand met conversies ligt minstens twee maanden na het begin van het venster;
 *   - stopt: na de laatste maand met conversies is het venster leeg tot het eind, minstens
 *     BREUK_MIN_LEGE_MAANDEN maanden, of bij een import al één (een lege upload is een gat, geen rust).
 */
export function perActieAnalyse(rijen: readonly ActieMaandRij[], acties: readonly ActieInfo[], eindMaand: string): PerActie | null {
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
  if (totaalTelling12 <= 0 && totaalWaarde12 <= 0) return null;

  const breuken: Meetbreuk[] = [];
  for (const r of reeksen) {
    const aandeelTelling = totaalTelling12 > 0 ? r.telling12 / totaalTelling12 : 0;
    const aandeelWaarde = totaalWaarde12 > 0 ? r.waarde12 / totaalWaarde12 : 0;
    const telt = (aandeelTelling >= BREUK_MIN_AANDEEL || aandeelWaarde >= BREUK_MIN_AANDEEL) && (r.telling12 >= BREUK_MIN_TELLING || r.waarde12 > 0);
    if (!telt) continue;
    const actief = venster.filter((m) => actiefIn(r, m));
    if (actief.length === 0) continue;
    const eerste = actief[0];
    const laatste = actief[actief.length - 1];
    const begint = venster.indexOf(eerste) >= 2 ? eerste : null;
    const leegNa = venster.length - 1 - venster.indexOf(laatste);
    const stopt = leegNa >= BREUK_MIN_LEGE_MAANDEN || (r.import && leegNa >= 1) ? laatste : null;
    if (!begint && !stopt) continue;
    const soortTekst = `${r.import ? "offline import, " : ""}${SOORT_LABEL[r.soort]}`;
    const delen: string[] = [];
    if (begint) delen.push(`telt pas vanaf ${maandNaam(begint)}`);
    if (stopt) {
      const na = plusMaanden(stopt, 1);
      delen.push(r.import && leegNa === 1
        ? `is leeg in ${maandNaam(eindMaand)} (laatste upload: ${maandNaam(stopt)})`
        : `telt niets meer sinds ${maandNaam(na)}`);
    }
    breuken.push({
      actieId: r.id, naam: r.naam, soort: r.soort, import: r.import, begint, stopt,
      aandeelTelling, aandeelWaarde, telling12: r.telling12, waarde12: r.waarde12,
      tekst: `'${r.naam}' (${soortTekst}) ${delen.join(" en ")}`,
    });
  }
  breuken.sort((a, b) => b.aandeelWaarde + b.aandeelTelling - (a.aandeelWaarde + a.aandeelTelling));
  return { reeksen, breuken, totaalTelling12, totaalWaarde12, venster };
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
export function actieveMaandenTekst(pa: PerActie, actieId: string): string | null {
  const r = pa.reeksen.find((x) => x.id === actieId);
  if (!r) return null;
  const actief = pa.venster.filter((m) => actiefIn(r, m));
  if (actief.length === 0) return null;
  return maandBereik(actief[0], actief[actief.length - 1]);
}
