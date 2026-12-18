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
  /** RSA's waarvan de helft of meer van de koppen is vastgepind (de rotatie is dan grotendeels uitgezet). */
  zwaarGepind: number;
  /** Of er voor dit venster assets per RSA gelezen zijn (anders zegt metPin niets). */
  assetsGelezen: boolean;
}

const STERKTES = ["POOR", "AVERAGE", "GOOD", "EXCELLENT"] as const;

/**
 * Hoe sterk zijn de RSA's die in het venster draaiden, gewogen op vertoningen, en hoeveel koppen staan vast? Uit
 * google_ads_ad_meta (ad_strength) en google_ads_rsa_assets (pinned_field, venstermaand). PENDING, UNKNOWN of geen rij
 * telt als onbekend, nooit als zwak of sterk. Puur.
 */
export function rsaKwaliteit(
  rsas: ReadonlyArray<{ ad_id?: string | number | null; impressions: number }>,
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
  const koppen = new Map<string, { totaal: number; vast: number }>();
  for (const a of assets ?? []) {
    const id = String(a.ad_id);
    if (!ids.has(id) || String(a.field_type ?? "").toUpperCase() !== "HEADLINE") continue;
    const t = koppen.get(id) ?? { totaal: 0, vast: 0 };
    t.totaal++;
    const pin = String(a.pinned_field ?? "").toUpperCase();
    if (pin && pin !== "UNSPECIFIED" && pin !== "UNKNOWN") t.vast++;
    koppen.set(id, t);
  }
  let metPin = 0, zwaarGepind = 0;
  for (const t of koppen.values()) {
    if (t.vast > 0) metPin++;
    if (t.totaal > 0 && t.vast / t.totaal >= 0.5) zwaarGepind++;
  }
  return { rsas: ids.size, perSterkte, dekking: totaal > 0 ? bekend / totaal : 0, metPin, zwaarGepind, assetsGelezen: koppen.size > 0 };
}

// ── #40: de structuur in de tijd ──

export interface CampagneLoop {
  naam: string;
  type: string | null;
  eerste: string;
  laatste: string;
  maanden: number;
  kosten: number;
}

/** Per campagne de eerste en laatste maand met kosten over de historie (ads_campaign_monthly, twaalf maanden). Puur. */
export function campagneLopen(historie: ReadonlyArray<{ campaign_name: string; campaign_type: string | null; month: string; cost: number | string }>): CampagneLoop[] {
  const per = new Map<string, CampagneLoop>();
  for (const r of historie) {
    const kosten = Number(r.cost) || 0;
    if (!(kosten > 0)) continue;
    const m = String(r.month).slice(0, 10);
    const t = per.get(r.campaign_name) ?? { naam: r.campaign_name, type: r.campaign_type, eerste: m, laatste: m, maanden: 0, kosten: 0 };
    if (m < t.eerste) t.eerste = m;
    if (m > t.laatste) t.laatste = m;
    t.maanden++;
    t.kosten += kosten;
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
export function herstarts(lopen: readonly CampagneLoop[], begin: string, eind: string): Array<{ oud: CampagneLoop; nieuw: CampagneLoop }> {
  const uit: Array<{ oud: CampagneLoop; nieuw: CampagneLoop }> = [];
  const gebruikt = new Set<string>();
  const gestart = lopen.filter((l) => l.eerste > begin);
  for (const nieuw of [...gestart].sort((a, b) => a.eerste.localeCompare(b.eerste))) {
    const kandidaten = lopen.filter((oud) => oud.naam !== nieuw.naam && !gebruikt.has(oud.naam) && oud.laatste < eind
      && (oud.type ?? "") === (nieuw.type ?? "") && oud.laatste <= nieuw.eerste
      && maandAfstand(oud.laatste, nieuw.eerste) <= HERSTART_MAX_MAANDEN
      && gelijkenis(kaleNaam(oud.naam), kaleNaam(nieuw.naam)) >= HERSTART_MIN_GELIJKENIS);
    const oud = kandidaten.sort((a, b) => b.laatste.localeCompare(a.laatste))[0];
    if (!oud) continue;
    gebruikt.add(oud.naam);
    uit.push({ oud, nieuw });
  }
  return uit;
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
