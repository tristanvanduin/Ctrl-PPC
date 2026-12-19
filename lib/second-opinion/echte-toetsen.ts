/**
 * Echte toetsen voor de punten van de Second Opinion die een oordeel gaven ZONDER toets (jury derde ronde, 17 december
 * 2026, gemiddeld 6,2): #40 (boilerplate "controleer of structuur logisch is", of "Goed, compact" bij een account met een
 * herstart en losse proeven), #20 ("Goed" op alleen een telling van RSA's en koppen), #31 ("Goed" voor Catch-campagnes die
 * een paar cent bieden en 90% van de veilingen verliezen op rangschikking), #13/#14 (exact en phrase dubbel in dezelfde
 * groep, zoekwoorden die Google zelden vertoont), #34 (remarketing op één maand), en de feed (merk ontbreekt, dezelfde
 * producten twee keer).
 *
 * Alles hier is puur: rijen erin, een getal of een lijst eruit. De tekst en het oordeel staan in evaluator.ts, bij het
 * punt zelf. Tegenvoorbeelden: lib/second-opinion/__echte_toetsen_1217c_test.ts (verzonnen accounts).
 */

import { leesTekstLijst } from "./rsa";
import { formatRoas } from "../forecast-format";
import { maandBereik, maandNaam } from "./venster";
import { eenBewerking, enkelvoud, MERK_VARIANT_MIN_LENGTE } from "./kansen";

// ── #13: exact en phrase van hetzelfde zoekwoord in dezelfde advertentiegroep ──

/** Een zoekwoord in dezelfde schrijfwijze als Google het vergelijkt: kleine letters, zonder de oude +-tekens en spaties. */
function zoekwoordSleutel(tekst: string): string {
  return tekst.toLowerCase().replace(/[+"[\]]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Paren van hetzelfde zoekwoord als EXACT en als PHRASE in dezelfde advertentiegroep. Phrase dekt exact al; twee keer
 * hetzelfde zoekwoord in één groep verdubbelt het onderhoud en verdeelt de cijfers over twee regels, zonder één
 * zoekopdracht meer. Over de inventaris (de actieve zoekwoorden). Puur.
 */
export function dubbeleMatchParen(inventaris: ReadonlyArray<{ ad_group_id: string; match_type: string; keyword_text?: string | null }>): { paren: number; groepen: number; zoekwoorden: number } {
  const per = new Map<string, { exact: number; phrase: number }>();
  for (const k of inventaris) {
    const tekst = String(k.keyword_text ?? "").trim();
    if (!tekst) continue;
    const mt = String(k.match_type ?? "").toUpperCase();
    if (mt !== "EXACT" && mt !== "PHRASE") continue;
    const sleutel = `${k.ad_group_id}|${zoekwoordSleutel(tekst)}`;
    const t = per.get(sleutel) ?? { exact: 0, phrase: 0 };
    if (mt === "EXACT") t.exact++;
    else t.phrase++;
    per.set(sleutel, t);
  }
  let paren = 0, zoekwoorden = 0;
  const groepen = new Set<string>();
  for (const [sleutel, t] of per) {
    if (t.exact === 0 || t.phrase === 0) continue;
    paren += Math.min(t.exact, t.phrase);
    zoekwoorden += t.exact + t.phrase;
    groepen.add(sleutel.split("|")[0]);
  }
  return { paren, groepen: groepen.size, zoekwoorden };
}

/**
 * Of een zoekwoord in een exact/phrase-paar van dubbeleMatchParen staat: #14 telt die niet nog eens als "zelden vertoond"
 * (review 17 december 2026, punt 9: dezelfde dubbele zoekwoorden telden in #13 en in #14). Puur.
 */
export function inDubbelPaar(inventaris: ReadonlyArray<{ ad_group_id: string; match_type: string; keyword_text?: string | null }>): (k: { ad_group_id: string; match_type: string; keyword_text?: string | null }) => boolean {
  const per = new Map<string, Set<string>>();
  for (const k of inventaris) {
    const tekst = String(k.keyword_text ?? "").trim();
    const mt = String(k.match_type ?? "").toUpperCase();
    if (!tekst || (mt !== "EXACT" && mt !== "PHRASE")) continue;
    const sleutel = `${k.ad_group_id}|${zoekwoordSleutel(tekst)}`;
    per.set(sleutel, (per.get(sleutel) ?? new Set<string>()).add(mt));
  }
  return (k) => {
    const tekst = String(k.keyword_text ?? "").trim();
    const mt = String(k.match_type ?? "").toUpperCase();
    if (!tekst || (mt !== "EXACT" && mt !== "PHRASE")) return false;
    return (per.get(`${k.ad_group_id}|${zoekwoordSleutel(tekst)}`)?.size ?? 0) === 2;
  };
}

/** Zoekwoorden met de status "zelden vertoond" (AD_GROUP_CRITERION_RARELY_SERVED in primary_status_reasons). Puur. */
export function zeldenVertoond(inventaris: ReadonlyArray<{ primary_status_reasons?: string | null }>): number {
  return inventaris.filter((k) => /RARELY_SERVED/i.test(String(k.primary_status_reasons ?? ""))).length;
}

// ── #20: advertentiesterkte en vastgepinde koppen ──

export interface RsaKwaliteit {
  /** RSA's met vertoningen in het venster. */
  rsas: number;
  /** Vertoningen per sterkte, alleen van RSA's waarvan de sterkte bekend is. */
  perSterkte: Record<"POOR" | "AVERAGE" | "GOOD" | "EXCELLENT", number>;
  /** Het deel van de vertoningen waarvan de sterkte bekend is (0..1). */
  dekking: number;
  /** RSA's met minstens één vastgepinde kop. */
  metPin: number;
  /**
   * RSA's (met minstens RSA_PIN_MIN_VERTONINGEN vertoningen) waarvan de helft of meer van de koppen IN DE ADVERTENTIE is
   * vastgepind (de rotatie is dan grotendeels uitgezet). De noemer is het aantal koppen van de advertentie zelf, niet het
   * aantal assetrijen met vertoningen (jury 18 december 2026: een RSA met 15 koppen waarvan er twee vertoningen hadden en één
   * vastzat, telde als "de helft vast").
   */
  zwaarGepind: number;
  /** RSA's met een pin, waarvan alle pins op positie 1 van de koppen staan (merk of hoofdboodschap vast: gangbaar). */
  alleenPositie1: number;
  /** Of er voor dit venster assets per RSA gelezen zijn (anders zegt metPin niets). */
  assetsGelezen: boolean;
}

const STERKTES = ["POOR", "AVERAGE", "GOOD", "EXCELLENT"] as const;

/** Onder zoveel vertoningen in het venster telt een RSA niet als zwaar gepind (#20, jury 18 december 2026). */
export const RSA_PIN_MIN_VERTONINGEN = 100;

/**
 * Hoe sterk zijn de RSA's die in het venster draaiden, gewogen op vertoningen, en hoeveel koppen staan vast? Uit
 * google_ads_ad_meta (ad_strength) en google_ads_rsa_assets (pinned_field, venstermaand). PENDING, UNKNOWN of geen rij
 * telt als onbekend, nooit als zwak of sterk. Puur.
 */
export function rsaKwaliteit(
  rsas: ReadonlyArray<{ ad_id?: string | number | null; impressions: number; headlines?: unknown }>,
  sterkte: ReadonlyArray<{ ad_id: string | number; ad_strength: string | null }> | null,
  assets: ReadonlyArray<{ ad_id: string | number; field_type: string | null; pinned_field: string | null }> | null,
): RsaKwaliteit {
  const sterkteVan = new Map((sterkte ?? []).map((r) => [String(r.ad_id), String(r.ad_strength ?? "").toUpperCase()]));
  const perSterkte = { POOR: 0, AVERAGE: 0, GOOD: 0, EXCELLENT: 0 };
  let totaal = 0, bekend = 0;
  const ids = new Set<string>();
  for (const r of rsas) {
    const id = String(r.ad_id ?? "");
    const imp = Number(r.impressions) || 0;
    if (!id || imp <= 0) continue;
    ids.add(id);
    totaal += imp;
    const s = sterkteVan.get(id);
    if (s && (STERKTES as readonly string[]).includes(s)) {
      perSterkte[s as keyof typeof perSterkte] += imp;
      bekend += imp;
    }
  }
  // Het aantal koppen in de advertentie zelf (ads_creative_performance.headlines) en de vertoningen per advertentie.
  const inAdvertentie = new Map<string, number>();
  const vertoningen = new Map<string, number>();
  for (const r of rsas) {
    const id = String(r.ad_id ?? "");
    if (!id) continue;
    vertoningen.set(id, (vertoningen.get(id) ?? 0) + (Number(r.impressions) || 0));
    const n = leesTekstLijst(r.headlines)?.length ?? 0;
    if (n > (inAdvertentie.get(id) ?? 0)) inAdvertentie.set(id, n);
  }
  const koppen = new Map<string, { totaal: number; vast: number; posities: Set<string> }>();
  for (const a of assets ?? []) {
    const id = String(a.ad_id);
    if (!ids.has(id) || String(a.field_type ?? "").toUpperCase() !== "HEADLINE") continue;
    const t = koppen.get(id) ?? { totaal: 0, vast: 0, posities: new Set<string>() };
    t.totaal++;
    const pin = String(a.pinned_field ?? "").toUpperCase();
    if (pin && pin !== "UNSPECIFIED" && pin !== "UNKNOWN") { t.vast++; t.posities.add(pin); }
    koppen.set(id, t);
  }
  let metPin = 0, zwaarGepind = 0, alleenPositie1 = 0;
  for (const [id, t] of koppen) {
    if (t.vast > 0) metPin++;
    if (t.vast > 0 && [...t.posities].every((p) => p === "HEADLINE_1")) alleenPositie1++;
    // De noemer: de koppen van de advertentie; alleen als die onbekend is de assetrijen. Een RSA met weinig vertoningen telt
    // niet als zwaar gepind (te weinig om een rotatie te beoordelen).
    const noemer = Math.max(inAdvertentie.get(id) ?? 0, t.totaal);
    if (noemer > 0 && t.vast / noemer >= 0.5 && (vertoningen.get(id) ?? 0) >= RSA_PIN_MIN_VERTONINGEN) zwaarGepind++;
  }
  return { rsas: ids.size, perSterkte, dekking: totaal > 0 ? bekend / totaal : 0, metPin, zwaarGepind, alleenPositie1, assetsGelezen: koppen.size > 0 };
}

// ── #40: de structuur in de tijd ──

export interface CampagneLoop {
  naam: string;
  type: string | null;
  eerste: string;
  laatste: string;
  maanden: number;
  kosten: number;
  /** De conversiewaarde over dezelfde maanden (0 als de historie geen waarde heeft). */
  waarde: number;
}

/** Per campagne de eerste en laatste maand met kosten over de historie (ads_campaign_monthly, twaalf maanden). Puur. */
export function campagneLopen(historie: ReadonlyArray<{ campaign_name: string; campaign_type: string | null; month: string; cost: number | string; conversions_value?: number | string | null }>): CampagneLoop[] {
  const per = new Map<string, CampagneLoop>();
  for (const r of historie) {
    const kosten = Number(r.cost) || 0;
    if (!(kosten > 0)) continue;
    const m = String(r.month).slice(0, 10);
    const t = per.get(r.campaign_name) ?? { naam: r.campaign_name, type: r.campaign_type, eerste: m, laatste: m, maanden: 0, kosten: 0, waarde: 0 };
    if (m < t.eerste) t.eerste = m;
    if (m > t.laatste) t.laatste = m;
    t.maanden++;
    t.kosten += kosten;
    t.waarde += Number(r.conversions_value) || 0;
    per.set(r.campaign_name, t);
  }
  return [...per.values()];
}

/** Maanden tussen twee maand-datums ("2026-08-01" naar "2026-10-01" = 2). */
function maandAfstand(van: string, tot: string): number {
  const [jv, mv] = van.split("-").map(Number);
  const [jt, mt] = tot.split("-").map(Number);
  return (jt - jv) * 12 + (mt - mv);
}

/**
 * Een maandnaam als los woord (Nederlands of Engels, voluit of afgekort). Alleen hele woorden: "Decor", "Market", "Marine"
 * en "Novelty" beginnen met een maandafkorting maar zijn geen maand (review 17 december 2026, punt 4: "PMax - Decor" en
 * "PMax - Market" werden allebei "pmax" en zo een herstart).
 */
const MAANDWOORD = /\b(jan|januari|january|feb|februari|february|mar|mrt|maart|march|apr|april|may|mei|jun|juni|june|jul|juli|july|aug|augustus|august|sep|sept|september|oct|okt|oktober|october|nov|november|dec|december)\b/g;

/** Een campagnenaam zonder hoofdletters, leestekens, volgnummers en datums: "Remarketing #2" en "Remarketing" zijn één naam. */
function kaleNaam(naam: string): string {
  // Een liggend streepje als spatie: in "banken_mei" is "mei" anders geen los woord.
  return naam.toLowerCase().replace(/_/g, " ")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(MAANDWOORD, " ")
    .replace(/#\s*\d+|\bv\d+\b|\(\d+\)|\b\d+\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Bigram-overeenkomst (Dice) tussen twee kale namen; 1 is gelijk. */
function gelijkenis(a: string, b: string): number {
  if (a === b) return 1;
  const bi = (s: string) => {
    const t = s.replace(/ /g, "");
    const m = new Map<string, number>();
    for (let i = 0; i < t.length - 1; i++) m.set(t.slice(i, i + 2), (m.get(t.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const x = bi(a), y = bi(b);
  let gedeeld = 0, nx = 0, ny = 0;
  for (const n of x.values()) nx += n;
  for (const n of y.values()) ny += n;
  for (const [k, n] of x) gedeeld += Math.min(n, y.get(k) ?? 0);
  return nx + ny > 0 ? (2 * gedeeld) / (nx + ny) : 0;
}

/** Hoogstens zoveel maanden tussen het stoppen van de ene en het starten van de andere: een herstart. */
export const HERSTART_MAX_MAANDEN = 3;
/** Vanaf deze naamovereenkomst (kale namen) is het dezelfde campagne opnieuw opgezet. */
const HERSTART_MIN_GELIJKENIS = 0.8;

/**
 * Herstarts: een campagne die stopte en een campagne van hetzelfde type met (bijna) dezelfde naam die binnen
 * HERSTART_MAX_MAANDEN begon. Een nieuwe campagne begint met een lege leerfase en zonder de historie van de oude. De
 * campagne die al aan het begin van de historie liep (`begin`), telt niet als start. Puur.
 */
export function herstarts(lopen: readonly CampagneLoop[], begin: string, eind: string, merkwoorden: ReadonlySet<string> = new Set()): Array<{ oud: CampagneLoop; nieuw: CampagneLoop; op: "naam" | "merk" }> {
  const uit: Array<{ oud: CampagneLoop; nieuw: CampagneLoop; op: "naam" | "merk" }> = [];
  const gebruikt = new Set<string>();
  const gestart = lopen.filter((l) => l.eerste > begin);
  // Op INHOUD (jury 18 december 2026: een Smart Shopping-PMax van een merk werd vervangen door "<merk> - Pmax - Feed Only",
  // en die namen lijken te weinig op elkaar): hetzelfde merk (uit de eigen feed) in beide namen, en geen ander merk.
  const zelfdeMerk = (a: string, b: string) => zelfdeFeedMerk(a, b, merkwoorden);
  for (const nieuw of [...gestart].sort((a, b) => a.eerste.localeCompare(b.eerste))) {
    const basis = lopen.filter((oud) => oud.naam !== nieuw.naam && !gebruikt.has(oud.naam) && oud.laatste < eind
      && (oud.type ?? "") === (nieuw.type ?? "") && oud.laatste <= nieuw.eerste && oud.eerste < nieuw.eerste
      && maandAfstand(oud.laatste, nieuw.eerste) <= HERSTART_MAX_MAANDEN);
    const opNaam = basis.filter((oud) => gelijkenis(kaleNaam(oud.naam), kaleNaam(nieuw.naam)) >= HERSTART_MIN_GELIJKENIS);
    const opMerk = basis.filter((oud) => !opNaam.includes(oud) && zelfdeMerk(oud.naam, nieuw.naam));
    const oud = opNaam.sort((a, b) => b.laatste.localeCompare(a.laatste))[0] ?? opMerk.sort((a, b) => b.laatste.localeCompare(a.laatste))[0];
    if (!oud) continue;
    gebruikt.add(oud.naam);
    uit.push({ oud, nieuw, op: opNaam.includes(oud) ? "naam" : "merk" });
  }
  return uit;
}

/** Hetzelfde merk uit de eigen feed in beide campagnenamen, en geen ander merk (herstarts, opvolgerVan). Puur. */
function zelfdeFeedMerk(a: string, b: string, merkwoorden: ReadonlySet<string>): boolean {
  const merkVan = (naam: string) => new Set(naam.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => merkwoorden.has(w)));
  const x = merkVan(a), y = merkVan(b);
  return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w));
}

/**
 * Een campagne die NU loopt en de opvolger lijkt van een campagne die niet meer aan staat: hetzelfde type en bijna dezelfde
 * naam, of hetzelfde merk uit de feed (dezelfde regels als herstarts). Voor de kans van #40 (review 18 december 2026: een
 * gestopte campagne met een opvolger telde als "zet weer aan"). null zonder opvolger. Puur.
 */
export function opvolgerVan(
  gestopt: { naam: string; type: string | null },
  lopend: ReadonlyArray<{ naam: string; type: string | null }>,
  merkwoorden: ReadonlySet<string> = new Set(),
): string | null {
  const kandidaat = lopend.find((l) => l.naam !== gestopt.naam && (l.type ?? "") === (gestopt.type ?? "")
    && (gelijkenis(kaleNaam(l.naam), kaleNaam(gestopt.naam)) >= HERSTART_MIN_GELIJKENIS || zelfdeFeedMerk(l.naam, gestopt.naam, merkwoorden)));
  return kandidaat?.naam ?? null;
}

/**
 * Herstarts als ketens: A naar B naar C (B was zelf de opvolger van A). Gesorteerd op de kosten van de eerste schakel. Puur.
 */
export function herstartKetens(paren: ReadonlyArray<{ oud: CampagneLoop; nieuw: CampagneLoop }>): CampagneLoop[][] {
  const volgende = new Map(paren.map((p) => [p.oud.naam, p.nieuw]));
  const isOpvolger = new Set(paren.map((p) => p.nieuw.naam));
  const ketens: CampagneLoop[][] = [];
  for (const p of paren) {
    if (isOpvolger.has(p.oud.naam)) continue;
    const keten = [p.oud];
    let n: CampagneLoop | undefined = p.nieuw;
    const gezien = new Set([p.oud.naam]);
    while (n && !gezien.has(n.naam)) { keten.push(n); gezien.add(n.naam); n = volgende.get(n.naam); }
    ketens.push(keten);
  }
  return ketens.sort((a, b) => b[0].kosten - a[0].kosten);
}

/** Een meetbreuk die de ROAS laat verspringen: de eerste maand ná de verandering, en de zin waarom (#40). */
export interface RoasBreuk { maand: string; tekst: string }

function volgendeMaandVan(m: string): string {
  const [j, mm] = m.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(j, mm, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
function vorigeMaandVan(m: string): string {
  const [j, mm] = m.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(j, mm - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/**
 * Een herstartketen als tekst, met de ROAS voor en na alleen aan DEZELFDE kant van een meetbreuk (jury 19 december 2026: een ROAS
 * van bijna nul "naar" ruim 1 was een verkoopimport die halverwege de opvolger ging meetellen, geen herstart die werkte; vóór die
 * maand haalde de opvolger ook bijna nul). Valt er een breuk binnen de keten, dan per schakel de ROAS over de maanden vóór de breuk, geen ROAS voor een schakel
 * die pas na de breuk begon, en de reden erachter. Zonder breuk de ROAS over de hele schakel, zoals vóór 19 december. Puur.
 */
export function ketenTekst(
  k: readonly CampagneLoop[],
  historie: ReadonlyArray<{ campaign_name: string; month: string; cost: number | string; conversions_value?: number | string | null }>,
  breuken: readonly RoasBreuk[],
  geld: (n: number) => string,
): string {
  const roas = (kosten: number, waarde: number) => (kosten > 0 && waarde > 0 ? `, ROAS ${formatRoas(waarde / kosten)}` : "");
  const heel = (l: CampagneLoop) => `${l.naam} (${maandBereik(l.eerste, l.laatste)}, ${geld(l.kosten)}${roas(l.kosten, l.waarde)})`;
  if (k.length === 0) return "";
  const breuk = [...breuken].sort((a, b) => a.maand.localeCompare(b.maand)).find((b) => b.maand > k[0].eerste && b.maand <= k[k.length - 1].laatste) ?? null;
  if (!breuk) return k.map(heel).join(" naar ");
  const schakel = (l: CampagneLoop) => {
    if (l.laatste < breuk.maand) return heel(l);
    let kosten = 0, waarde = 0;
    for (const r of historie) {
      if (r.campaign_name !== l.naam || String(r.month).slice(0, 10) >= breuk.maand) continue;
      kosten += Number(r.cost) || 0;
      waarde += Number(r.conversions_value) || 0;
    }
    const deel = l.eerste < breuk.maand && kosten > 0 && waarde > 0 ? `; ROAS ${formatRoas(waarde / kosten)} over ${maandBereik(l.eerste, vorigeMaandVan(breuk.maand))}` : "";
    return `${l.naam} (${maandBereik(l.eerste, l.laatste)}, ${geld(l.kosten)}${deel})`;
  };
  return `${k.map(schakel).join(" naar ")} (de ROAS vanaf ${maandNaam(breuk.maand)} is niet te vergelijken met die ervoor: ${breuk.tekst})`;
}

/** Een meetbreuk (meetcontrole.ts) als RoasBreuk: begint, stopt of gaat uit de kolom; null zonder datum. Puur. */
export function roasBreukVan(b: { naam: string; begint: string | null; stopt: string | null; uitKolom: string | null; aandeelWaarde: number }): RoasBreuk | null {
  const pct = `${Math.round(b.aandeelWaarde * 100)}% van de waarde over twaalf maanden`;
  if (b.begint) return { maand: b.begint, tekst: `'${b.naam}' telt pas vanaf ${maandNaam(b.begint)} (${pct})` };
  if (b.stopt) return { maand: volgendeMaandVan(b.stopt), tekst: `'${b.naam}' telt na ${maandNaam(b.stopt)} niet meer (${pct})` };
  if (b.uitKolom) return { maand: volgendeMaandVan(b.uitKolom), tekst: `'${b.naam}' staat na ${maandNaam(b.uitKolom)} niet meer in de conversiekolom (${pct})` };
  return null;
}

/** Biedstrategieën die op conversies leren (slim bieden): een nieuwe campagne daarop begint met een lege leerfase (#40). */
export const SLIM_BIEDEN: ReadonlySet<string> = new Set(["TARGET_ROAS", "TARGET_CPA", "MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE"]);

/**
 * Begint een opvolger met een lege leerfase? Alleen als hij slim biedt EN na de eerste maand van zijn voorganger is aangemaakt
 * (jury 19 december 2026: "een nieuwe campagne begint met een lege leerfase" over een campagne uit 2022 op handmatige CPC, die
 * na een pauze weer kosten kreeg). Een opvolger zonder bekende biedstrategie of startdatum telt niet. Puur.
 */
export function leerfaseBijHerstart(
  paren: ReadonlyArray<{ oud: CampagneLoop; nieuw: CampagneLoop }>,
  meta: ReadonlyMap<string, { bidding_strategy?: string | null; start_date_time?: string | null }>,
): boolean {
  return paren.some((h) => {
    const c = meta.get(h.nieuw.naam);
    const start = String(c?.start_date_time ?? "").slice(0, 10);
    return !!c && SLIM_BIEDEN.has(String(c.bidding_strategy ?? "").toUpperCase()) && /^\d{4}-\d{2}-\d{2}$/.test(start) && start >= h.oud.eerste;
  });
}

/** Hoogstens zoveel maanden met kosten, gestart en weer gestopt binnen de historie: een losse proef. */
export const PROEF_MAX_MAANDEN = 2;

/**
 * Een seizoens- of actiecampagne naar haar naam: die loopt kort omdat de actie kort loopt, niet omdat er iets geprobeerd
 * werd (review 17 december 2026, punt 5: "Search | Spring Sale" telde als losse proef).
 */
const SEIZOEN = /\b(sale|sales|uitverkoop|black ?friday|cyber ?monday|bfcm|kerst|christmas|xmas|holiday|holidays|feestdagen|spring|lente|voorjaar|summer|zomer|autumn|herfst|najaar|winter|valentijn|valentine|valentines|moederdag|vaderdag|mothers ?day|fathers ?day|pasen|easter|sinterklaas|halloween|back ?to ?school|prime ?day|seizoen|seasonal|actie|promo|promotie)\b/;

/** Of een campagnenaam een seizoen of actie noemt (SEIZOEN). Puur. */
export function isSeizoensCampagne(naam: string): boolean {
  return SEIZOEN.test(naam.toLowerCase().replace(/['’]/g, ""));
}

/**
 * Campagnes die binnen de historie begonnen en weer stopten, met hoogstens PROEF_MAX_MAANDEN maanden kosten. Seizoens- en
 * actiecampagnes tellen niet (isSeizoensCampagne). Puur.
 */
export function korteProeven(lopen: readonly CampagneLoop[], begin: string, eind: string, uitgezonderd: ReadonlySet<string> = new Set()): CampagneLoop[] {
  return lopen.filter((l) => l.eerste > begin && l.laatste < eind && l.maanden <= PROEF_MAX_MAANDEN && !uitgezonderd.has(l.naam) && !isSeizoensCampagne(l.naam));
}

// ── #31: Catch-campagnes ──

/** Onder dit deel van de Shopping-kosten en boven dit verlies op rangschikking draait een campagne nauwelijks mee. */
export const CATCH_MAX_KOSTENAANDEEL = 0.02;
export const CATCH_MIN_RANKVERLIES = 0.5;

/**
 * Shopping-campagnes op de hoogste prioriteit die vrijwel niets uitgeven en de meeste veilingen op rangschikking
 * verliezen. Met prioriteiten krijgt de campagne met de HOOGSTE prioriteit de zoekopdracht; wint haar bod de veiling
 * niet, dan valt de zoekopdracht niet terug op de lagere prioriteit. Een "Catch"-campagne met een bod van een paar cent
 * houdt dus vooral verkeer tegen. Dat kan bewust zijn (generieke zoekopdrachten goedkoop houden), maar dan hoort het een
 * besluit te zijn, geen "Goed". Puur.
 */
export function catchCampagnes(
  prioriteiten: ReadonlyArray<{ campaignName: string; priority: number }>,
  kosten: ReadonlyMap<string, number>,
  klikken: ReadonlyMap<string, number>,
  rankVerlies: ReadonlyMap<string, number | null>,
): Array<{ naam: string; kosten: number; aandeel: number; cpc: number | null; rankVerlies: number }> {
  if (prioriteiten.length < 2) return [];
  const hoogste = Math.max(...prioriteiten.map((p) => p.priority));
  const lagere = prioriteiten.some((p) => p.priority < hoogste);
  if (!lagere) return [];
  const totaal = prioriteiten.reduce((s, p) => s + (kosten.get(p.campaignName) ?? 0), 0);
  if (!(totaal > 0)) return [];
  return prioriteiten
    .filter((p) => p.priority === hoogste)
    .map((p) => {
      const k = kosten.get(p.campaignName) ?? 0;
      const c = klikken.get(p.campaignName) ?? 0;
      return { naam: p.campaignName, kosten: k, aandeel: k / totaal, cpc: c > 0 ? k / c : null, rankVerlies: rankVerlies.get(p.campaignName) ?? NaN };
    })
    .filter((x) => x.aandeel < CATCH_MAX_KOSTENAANDEEL && Number.isFinite(x.rankVerlies) && x.rankVerlies > CATCH_MIN_RANKVERLIES);
}

// ── De feed: merk en dubbele producten ──

/** Producten zonder merk (brand) in de feed. Puur. */
export function zonderMerk(producten: ReadonlyArray<{ brand?: string | null }>): number {
  return producten.filter((p) => !String(p.brand ?? "").trim()).length;
}

/** Een id uit de Shopify-app (shopify_<land>_<product>_<variant>): een andere bron dan een eigen feed-id. */
const APP_ID = /^shopify_[a-z]{2}_\d+_\d+$/i;

/**
 * Dezelfde producten twee keer in de feed: dezelfde titel, één keer met een id uit de Shopify-app en één keer met een
 * eigen id (een oude feed die naast de app is blijven staan). De prijs hoort NIET in de sleutel (review 17 december 2026,
 * punt 10: een afwijkende prijs in de oude feed is juist een reden om hem op te ruimen, en viel zo buiten de telling).
 * Varianten met dezelfde titel en een id van dezelfde soort tellen NIET: dat is één product in meerdere uitvoeringen.
 * `andereprijs`: groepen waarin de twee bronnen een andere prijs hebben. Puur.
 */
export function feedDuplicaten(producten: ReadonlyArray<{ item_id?: string | null; title?: string | null; price?: number | string | null }>): { groepen: number; voorbeelden: string[]; andereprijs: number } {
  const per = new Map<string, { titel: string; app: Set<string>; eigen: Set<string>; appPrijs: Set<number>; eigenPrijs: Set<number> }>();
  for (const p of producten) {
    const id = String(p.item_id ?? "").trim();
    const titel = String(p.title ?? "").trim();
    if (!id || !titel) continue;
    const sleutel = titel.toLowerCase().replace(/\s+/g, " ");
    const t = per.get(sleutel) ?? { titel, app: new Set<string>(), eigen: new Set<string>(), appPrijs: new Set<number>(), eigenPrijs: new Set<number>() };
    const app = APP_ID.test(id);
    (app ? t.app : t.eigen).add(id);
    (app ? t.appPrijs : t.eigenPrijs).add(Number(p.price) || 0);
    per.set(sleutel, t);
  }
  const dubbel = [...per.values()].filter((t) => t.app.size > 0 && t.eigen.size > 0);
  const andereprijs = dubbel.filter((t) => ![...t.eigenPrijs].some((x) => t.appPrijs.has(x))).length;
  return { groepen: dubbel.length, voorbeelden: dubbel.slice(0, 3).map((t) => t.titel), andereprijs };
}

// ── #44: een aankoopactie die geen aankoop meet ──

/** Een aankoopactie die meer dan zoveel keer de hoofdaankoopactie telt, meet iets anders dan aankopen. */
export const AANKOOP_TE_VEEL_FACTOR = 2;

/**
 * Aankoopacties die een winkelwagen meten of veel meer tellen dan de echte aankopen: een "Purchase" op de
 * winkelwagenpagina telt elke bezoeker van /cart als koper. In de kolom stuurt dat de biedingen; erbuiten vervuilt het
 * "Alle conversies" en elke vergelijking met GA4. Puur.
 */
export function verdachteAankoopacties(
  acties: ReadonlyArray<{ id: string; name: string; category: string; status: string; includeInConversionsMetric: boolean }>,
  alle: ReadonlyMap<string, number>,
  hoofd: { id: string; telling: number } | null,
): Array<{ naam: string; alle: number; inKolom: boolean; reden: "winkelwagen" | "te_veel" }> {
  const uit: Array<{ naam: string; alle: number; inKolom: boolean; reden: "winkelwagen" | "te_veel" }> = [];
  for (const a of acties) {
    if (a.status !== "ENABLED" || String(a.category).toUpperCase() !== "PURCHASE" || (hoofd && a.id === hoofd.id)) continue;
    const n = alle.get(a.id) ?? 0;
    if (!(n > 0)) continue;
    if (/(^|[^a-z])(cart|winkelwagen|basket|winkelmand)([^a-z]|$)/i.test(a.name) && !/checkout|thank|bedankt|order/i.test(a.name)) {
      uit.push({ naam: a.name, alle: n, inKolom: a.includeInConversionsMetric, reden: "winkelwagen" });
    } else if (hoofd && hoofd.telling > 0 && n > hoofd.telling * AANKOOP_TE_VEEL_FACTOR) {
      uit.push({ naam: a.name, alle: n, inKolom: a.includeInConversionsMetric, reden: "te_veel" });
    }
  }
  return uit.sort((a, b) => b.alle - a.alle);
}

// ── #18: dezelfde zoektermen in meer dan één zoekcampagne ──

/**
 * Zoektermen met kosten in twee of meer van de gegeven zoekcampagnes in het venster: de campagnes concurreren dan om
 * dezelfde zoekopdracht (Google kiest per veiling één, maar welke het wordt, bepaalt de advertentie, de landingspagina
 * en het bod). Per campagne het bedrag op die gedeelde termen. Puur.
 */
export function zoektermOverlap(
  termen: ReadonlyArray<{ search_term: string; campaign_name: string; cost: number | string }>,
  campagnes: ReadonlySet<string>,
): { termen: number; perCampagne: Array<{ campagne: string; kosten: number }>; voorbeelden: string[] } {
  const per = new Map<string, Map<string, number>>();
  for (const t of termen) {
    if (!campagnes.has(t.campaign_name)) continue;
    const k = Number(t.cost) || 0;
    if (!(k > 0)) continue;
    const term = t.search_term.toLowerCase().trim();
    const m = per.get(term) ?? new Map<string, number>();
    m.set(t.campaign_name, (m.get(t.campaign_name) ?? 0) + k);
    per.set(term, m);
  }
  const gedeeld = [...per.entries()].filter(([, m]) => m.size >= 2);
  const kosten = new Map<string, number>();
  for (const [, m] of gedeeld) for (const [c, k] of m) kosten.set(c, (kosten.get(c) ?? 0) + k);
  const voorbeelden = [...gedeeld].sort((a, b) => [...b[1].values()].reduce((s, x) => s + x, 0) - [...a[1].values()].reduce((s, x) => s + x, 0)).slice(0, 3).map(([t]) => t);
  return { termen: gedeeld.length, perCampagne: [...kosten.entries()].map(([campagne, k]) => ({ campagne, kosten: k })).sort((a, b) => b.kosten - a.kosten), voorbeelden };
}

// ── #35: het aanbod aan doelgroeplijsten (ads_user_lists) ──

/** Vanaf zoveel leden op Display (of DISPLAY_X10 keer zoveel op Search) is een lijst bruikbaar voor remarketing. */
export const LIJST_MIN_LEDEN = 100;

export interface LijstAanbod {
  /** Bruikbare lijsten op intentie of tijd (productbekijkers, winkelwagen, betrokken bezoekers, een periode). */
  gericht: Array<{ naam: string; leden: number }>;
  /** Bruikbare klantlijsten (CRM, kopers). */
  klanten: Array<{ naam: string; leden: number }>;
  /** Bruikbare algemene lijsten (alle bezoekers of gebruikers). */
  algemeen: Array<{ naam: string; leden: number }>;
  /** Lijsten op winkelgedrag die leeg zijn (vaak: ontbrekende e-commercegebeurtenissen op de site). */
  leegWinkel: string[];
  /**
   * Lijsten op intentie, winkelgedrag of klanten met leden, maar onder LIJST_MIN_LEDEN (review 18 december 2026: een
   * winkelwagenlijst met tientallen leden en een kopers-lijst vielen stil weg). Te klein om nu apart in te zetten.
   */
  klein: Array<{ naam: string; leden: number }>;
}

/**
 * Wat er aan doelgroeplijsten klaarstaat (#35; jury 18 december 2026: tientallen lijsten in de database, waaronder winkelwagen-,
 * productbekijker- en klantlijsten, en het oordeel was "Niet beoordeeld"). Lijsten die op Google's vergelijkbare doelgroepen
 * lijken (SIMILAR), gesloten lijsten en lijsten onder LIJST_MIN_LEDEN tellen niet als bruikbaar. Puur.
 */
export function lijstAanbod(lijsten: ReadonlyArray<{ name: string | null; type: string | null; size_for_search: number | null; size_for_display: number | null; membership_status?: string | null; account_user_list_status?: string | null }>): LijstAanbod {
  const uit: LijstAanbod = { gericht: [], klanten: [], algemeen: [], leegWinkel: [], klein: [] };
  const gezien = new Set<string>();
  for (const l of lijsten) {
    const naam = String(l.name ?? "").trim();
    const type = String(l.type ?? "").toUpperCase();
    if (!naam || type === "SIMILAR" || /^similar to\b/i.test(naam)) continue;
    if (String(l.account_user_list_status ?? "ENABLED").toUpperCase() !== "ENABLED") continue;
    const sleutel = naam.toLowerCase().replace(/\s*\(system-defined\)\s*/g, "").trim();
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    const leden = Math.max(Number(l.size_for_display) || 0, (Number(l.size_for_search) || 0) / 10);
    const winkel = /\b(cart|checkout|basket|winkelwagen|winkelmand|abandon\w*|past buyers|purchas\w*|kopers)\b/i.test(naam);
    const open = String(l.membership_status ?? "OPEN").toUpperCase() === "OPEN";
    // "not purchased" is een lijst op intentie (bekeken, niet gekocht), geen klantlijst.
    const isKlant = type === "CRM_BASED" || (/\b(customers?|klant\w*|purchasers|buyers|kopers|converters)\b/i.test(naam) && !/\bnot purchased\b|\bniet gekocht\b/i.test(naam));
    const isAlgemeen = !isKlant && /\ball (website )?(visitors|users)\b|\balle (website)?bezoekers\b|\bgeneral visitors\b|\balle gebruikers\b|optimized list/i.test(naam);
    const isGericht = !isKlant && !isAlgemeen && (winkel || /\b(view\w*|bekijk\w*|engaged|betrokken|\d+\s?(d|days|dagen)|product|category|categorie|search\w*)\b/i.test(naam));
    if (leden < LIJST_MIN_LEDEN || !open) {
      if (winkel && open && leden === 0) uit.leegWinkel.push(naam);
      else if (open && leden > 0 && (isKlant || isGericht)) uit.klein.push({ naam, leden });
      continue;
    }
    if (isKlant) uit.klanten.push({ naam, leden });
    else if (isAlgemeen) uit.algemeen.push({ naam, leden });
    else if (isGericht) uit.gericht.push({ naam, leden });
    else uit.algemeen.push({ naam, leden });
  }
  const opGrootte = (a: { leden: number }, b: { leden: number }) => b.leden - a.leden;
  uit.gericht.sort(opGrootte); uit.klanten.sort(opGrootte); uit.algemeen.sort(opGrootte); uit.klein.sort(opGrootte);
  return uit;
}

// ── #13: een brede campagne die de termen van een andere lopende campagne koopt ──

/** Vanaf dit deel van de zoektermkosten van een brede campagne op een woord van een andere campagne is het een bevinding. */
export const VREEMDE_TERMEN_MIN_AANDEEL = 0.1;
/** Meer dan de eigenaar zelf telt vanaf dit deel van de zoektermkosten van de brede campagne. */
export const VREEMDE_TERMEN_ONDERGRENS = 0.02;

export interface VreemdeTermen {
  /** De brede campagne. */
  campagne: string;
  /** De campagne waarvan het woord is. */
  eigenaar: string;
  woord: string;
  termen: number;
  kosten: number;
  /** De kosten van de brede campagne op al haar zoektermen. */
  totaal: number;
  /** De kosten van de eigenaar op termen met dat woord (dezelfde periode). */
  eigenaarKosten: number;
}

/**
 * Brede campagnes die op de merk- of productwoorden van een ANDERE lopende campagne kopen (jury 18 december 2026: een
 * zoekcampagne op alleen broad gaf meer uit aan de termen van een merk dan de campagne van dat merk zelf, en #13 zei "zo is
 * broad match bedoeld"). Een woord van de eigenaar is een woord uit haar naam dat een merk is (`merkwoorden`: feedmerken
 * en het eigen merk) en dat niet in de naam van de brede campagne zelf staat. Per (brede campagne, eigenaar, woord) boven
 * VREEMDE_TERMEN_MIN_AANDEEL van haar zoektermkosten. Een merkwoord vanaf MERK_VARIANT_MIN_LENGTE tekens telt ook met een
 * tikfout in de term (één letter verschil; review 18 december 2026: de tikfouten van het merk misten, en zo bleef de brede
 * campagne net onder de drempel), behalve als het woord in de term zelf een productsoort uit de feed is (`categorie`). Aan
 * beide kanten, ook bij de eigenaar. Lineair in termen maal de merkwoorden van de campagnenamen. Puur.
 */
export function vreemdeTermen(
  termen: ReadonlyArray<{ search_term: string; campaign_name: string; cost: number | string }>,
  breed: ReadonlySet<string>,
  lopend: readonly string[],
  merkwoorden: ReadonlySet<string>,
  naamWoorden: (naam: string) => ReadonlySet<string>,
  categorie: ReadonlySet<string> = new Set(),
): VreemdeTermen[] {
  const woordenVan = (t: string) => new Set(t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean));
  const noemt = (w: ReadonlySet<string>, woord: string) => {
    if (w.has(woord)) return true;
    if (woord.length < MERK_VARIANT_MIN_LENGTE) return false;
    for (const x of w) if (x.length >= 4 && eenBewerking(x, woord) && !categorie.has(enkelvoud(x))) return true;
    return false;
  };
  const eigen = new Map(lopend.map((c) => [c, [...naamWoorden(c)].filter((w) => merkwoorden.has(w))]));
  const totaal = new Map<string, number>();
  const per = new Map<string, VreemdeTermen>();
  const eigenaarOp = new Map<string, number>();
  for (const t of termen) {
    const k = Number(t.cost) || 0;
    if (!(k > 0)) continue;
    const w = woordenVan(t.search_term);
    if (breed.has(t.campaign_name)) totaal.set(t.campaign_name, (totaal.get(t.campaign_name) ?? 0) + k);
    for (const [eigenaar, ws] of eigen) {
      for (const woord of ws) {
        if (!noemt(w, woord)) continue;
        if (t.campaign_name === eigenaar) eigenaarOp.set(`${eigenaar}|${woord}`, (eigenaarOp.get(`${eigenaar}|${woord}`) ?? 0) + k);
        else if (breed.has(t.campaign_name) && !naamWoorden(t.campaign_name).has(woord)) {
          const sleutel = `${t.campaign_name}|${eigenaar}|${woord}`;
          const v = per.get(sleutel) ?? { campagne: t.campaign_name, eigenaar, woord, termen: 0, kosten: 0, totaal: 0, eigenaarKosten: 0 };
          v.termen++; v.kosten += k;
          per.set(sleutel, v);
        }
      }
    }
  }
  return [...per.values()]
    .map((v) => ({ ...v, totaal: totaal.get(v.campagne) ?? 0, eigenaarKosten: eigenaarOp.get(`${v.eigenaar}|${v.woord}`) ?? 0 }))
    // Boven het minimumaandeel, of: de brede campagne geeft er meer aan uit dan de eigenaar zelf (met een ondergrens, zodat
    // een paar termen van een paar dollar geen bevinding zijn).
    .filter((v) => v.totaal > 0 && (v.kosten / v.totaal >= VREEMDE_TERMEN_MIN_AANDEEL || (v.kosten > v.eigenaarKosten && v.kosten / v.totaal >= VREEMDE_TERMEN_ONDERGRENS)))
    .sort((a, b) => b.kosten - a.kosten);
}

// ── #27: dezelfde zoektermen in Search en in PMax ──

export interface SearchPmaxOverlap {
  termen: number;
  search: { kosten: number; waarde: number };
  pmax: { kosten: number; waarde: number };
  voorbeelden: string[];
}

/**
 * De zoektermen die in hetzelfde venster in een lopende zoekcampagne EN in PMax voorkwamen (jury 18 december 2026: honderden
 * gedeelde termen met aan beide kanten veel kosten, en #27 keek alleen naar producten). Een term telt als hij aan beide kanten
 * in het zoektermrapport staat, ook met 0 kosten aan één kant (dan deden beide campagnes mee in de veiling); met 0 kosten aan
 * beide kanten niet. Review 18 december 2026: eerst telde alleen een term met kosten aan BEIDE kanten, en dat gaf een kwart
 * van de termen die de jury telde; de jury telde op aanwezigheid. Met kosten en waarde aan beide kanten. Puur.
 */
export function searchPmaxOverlap(
  search: ReadonlyArray<{ search_term: string; campaign_name: string; cost: number | string; conversions_value?: number | string | null }>,
  pmax: ReadonlyArray<{ search_term: string; campaign_name: string; cost: number | string; conversions_value?: number | string | null }>,
  zoekCampagnes: ReadonlySet<string>,
): SearchPmaxOverlap {
  const som = (rijen: typeof search, filter: (r: (typeof search)[number]) => boolean) => {
    const m = new Map<string, { kosten: number; waarde: number }>();
    for (const r of rijen) {
      const k = Number(r.cost) || 0;
      if (!filter(r)) continue;
      const t = r.search_term.toLowerCase().trim();
      const v = m.get(t) ?? { kosten: 0, waarde: 0 };
      v.kosten += k; v.waarde += Number(r.conversions_value) || 0;
      m.set(t, v);
    }
    return m;
  };
  const s = som(search, (r) => zoekCampagnes.has(r.campaign_name));
  const p = som(pmax, () => true);
  const uit: SearchPmaxOverlap = { termen: 0, search: { kosten: 0, waarde: 0 }, pmax: { kosten: 0, waarde: 0 }, voorbeelden: [] };
  const gedeeld: Array<[string, number]> = [];
  for (const [t, a] of s) {
    const b = p.get(t);
    if (!b || !(a.kosten + b.kosten > 0)) continue;
    uit.termen++;
    uit.search.kosten += a.kosten; uit.search.waarde += a.waarde;
    uit.pmax.kosten += b.kosten; uit.pmax.waarde += b.waarde;
    gedeeld.push([t, a.kosten + b.kosten]);
  }
  uit.voorbeelden = gedeeld.sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t]) => t);
  return uit;
}

// ── #12: de budgetgeschiedenis (heen en weer, gaten, splitsingen) ──

/** Een budgetwijziging (ads_change_history, CAMPAIGN_BUDGET). */
export interface BudgetWijziging {
  campagne: string;
  datum: string;
  oud: number | null;
  nieuw: number | null;
}

/** Zoveel wijzigingen in BUDGET_INSTABIEL_DAGEN, met minstens één terugdraaiing, is heen en weer schuiven. */
export const BUDGET_INSTABIEL_MIN = 3;
export const BUDGET_INSTABIEL_DAGEN = 30;

const dagVan = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);

/**
 * Per campagne: de wijzigingen in de laatste BUDGET_INSTABIEL_DAGEN tot `vandaag`, of het budget daarin heen en weer ging
 * (minstens BUDGET_INSTABIEL_MIN wijzigingen met zowel een verhoging als een verlaging), en de GATEN in de reeks: een
 * wijziging waarvan het oude budget niet het nieuwe van de vorige is (jury 18 december 2026: na een verhoging begon
 * de volgende wijziging bij 150; de stap ertussen kwam niet in de wijzigingsgeschiedenis, bijvoorbeeld via Editor). Puur.
 */
export function budgetReeksen(wijzigingen: readonly BudgetWijziging[], vandaag: string): Array<{ campagne: string; recent: BudgetWijziging[]; instabiel: boolean; gaten: Array<{ na: BudgetWijziging; voor: BudgetWijziging }> }> {
  const per = new Map<string, BudgetWijziging[]>();
  for (const w of wijzigingen) per.set(w.campagne, [...(per.get(w.campagne) ?? []), w]);
  const grens = dagVan(vandaag) - BUDGET_INSTABIEL_DAGEN * 86_400_000;
  const uit: Array<{ campagne: string; recent: BudgetWijziging[]; instabiel: boolean; gaten: Array<{ na: BudgetWijziging; voor: BudgetWijziging }> }> = [];
  for (const [campagne, lijst] of per) {
    const reeks = [...lijst].sort((a, b) => a.datum.localeCompare(b.datum));
    const gaten: Array<{ na: BudgetWijziging; voor: BudgetWijziging }> = [];
    for (let i = 1; i < reeks.length; i++) {
      const a = reeks[i - 1], b = reeks[i];
      if (a.nieuw != null && b.oud != null && Math.abs(a.nieuw - b.oud) > 0.005 * Math.max(1, a.nieuw)) gaten.push({ na: a, voor: b });
    }
    const recent = reeks.filter((w) => dagVan(w.datum) >= grens);
    const richting = recent.map((w) => (w.oud != null && w.nieuw != null ? Math.sign(w.nieuw - w.oud) : 0)).filter((x) => x !== 0);
    const instabiel = recent.length >= BUDGET_INSTABIEL_MIN && richting.includes(1) && richting.includes(-1);
    uit.push({ campagne, recent, instabiel, gaten });
  }
  return uit.sort((a, b) => b.recent.length - a.recent.length || a.campagne.localeCompare(b.campagne));
}

/** Een nieuwe campagne die zoveel dagen voor of na een budgetverlaging begint, kan een splitsing zijn. */
export const SPLITSING_MAX_DAGEN = 3;

/** Het deel van een campagnenaam vóór het eerste "[" of "|"-blok, kaal: "ZK - Merk Edities [TOF] 2025" -> "zk merk edities". */
export function naamVoorvoegsel(naam: string): string {
  return naam.split(/[[(|]/)[0].toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Een budgetVERLAGING die een splitsing is (jury 18 december 2026: "budget al verlaagd" voor een campagne waarvan het geld
 * naar twee nieuwe campagnes met hetzelfde voorvoegsel ging, dezelfde ochtend): nieuwe campagnes van hetzelfde type met
 * hetzelfde naamvoorvoegsel (minstens twee woorden), gestart binnen SPLITSING_MAX_DAGEN van de verlaging. Puur.
 */
export function splitsingen(
  wijzigingen: readonly BudgetWijziging[],
  campagnes: ReadonlyArray<{ campaign_name: string; campaign_type: string; start_date_time?: string | null; budget_amount?: number | string | null }>,
): Array<{ campagne: string; datum: string; oud: number; nieuw: number; naar: Array<{ naam: string; budget: number | null }> }> {
  const type = new Map(campagnes.map((c) => [c.campaign_name, c.campaign_type]));
  const uit: Array<{ campagne: string; datum: string; oud: number; nieuw: number; naar: Array<{ naam: string; budget: number | null }> }> = [];
  for (const w of wijzigingen) {
    if (w.oud == null || w.nieuw == null || !(w.nieuw < w.oud)) continue;
    const voor = naamVoorvoegsel(w.campagne);
    if (voor.split(" ").length < 2) continue;
    const naar = campagnes.filter((c) => c.campaign_name !== w.campagne && type.get(c.campaign_name) === type.get(w.campagne)
      && naamVoorvoegsel(c.campaign_name) === voor && /^\d{4}-\d{2}-\d{2}/.test(String(c.start_date_time ?? ""))
      && Math.abs(dagVan(String(c.start_date_time)) - dagVan(w.datum)) <= SPLITSING_MAX_DAGEN * 86_400_000);
    if (naar.length > 0) uit.push({ campagne: w.campagne, datum: w.datum, oud: w.oud, nieuw: w.nieuw, naar: naar.map((c) => ({ naam: c.campaign_name, budget: c.budget_amount == null ? null : Number(c.budget_amount) })) });
  }
  return uit;
}
