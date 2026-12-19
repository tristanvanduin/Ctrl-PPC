/**
 * Kansen en merkverkeer voor de Second Opinion: de pure rekenregels achter #13, #14, #19, #23, #27, #29, #34, #36, #40, #42
 * en #43 (jury 17 december 2026, verbeterplan punt 8, 9 en 10). Geen database, geen model: alles hier krijgt rijen en geeft
 * getallen of lijsten terug; de evaluator maakt er de tekst en het oordeel van.
 *
 * WAAROM
 *
 * De jury van drie accounts (gemiddeld 5,2) vond dat de audit de grootste kansen niet zag: producten en hele merken die in
 * geen enkele campagne staan, een PMax-campagne die vooral op de eigen merknaam draait (en daardoor een ROAS laat zien die
 * er zonder merk niet is), twee PMax-campagnes die grotendeels dezelfde producten met een ander doel bewerken, een
 * zoekcampagne met één advertentiegroep van tientallen zoekwoorden die op de homepage landt, en een campagne met een ROAS
 * boven het account die midden in het venster gepauzeerd werd.
 */

/** Een merknaam als één aaneengesloten reeks letters en cijfers: "Tuin Vuur" en "TuinVuur" zijn "tuinvuur". */
export function compact(tekst: string): string {
  return tekst.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

/** Een merkterm moet minstens zo lang zijn: "fun" of "ads" in een zoekterm is geen merk. */
const MERK_MIN_LENGTE = 4;
/**
 * Vanaf deze lengte mag een merk het BEGIN van een woord zijn ("zonnebekerfles"); een korter merk telt alleen als heel
 * woord (review 17 december 2026: een merk van vier tekens matchte als deeltekst in langere woorden).
 */
const MERK_PREFIX_MIN_LENGTE = 6;

/**
 * De eigen merktermen (compact) uit de accountnaam en eventuele extra namen (een domein): "Tuinvuur.com" -> "tuinvuur",
 * "Zonne Beker" -> "zonnebeker". Een domeinextensie valt weg. Leeg als niets bruikbaars.
 */
export function eigenMerken(namen: ReadonlyArray<string | null | undefined>): string[] {
  const uit = new Set<string>();
  for (const naam of namen) {
    if (!naam) continue;
    const zonderSchema = naam.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
    const zonderExtensie = zonderSchema.replace(/\.(com|net|org|shop|store|co|nl|be|de|eu|au|uk|us|ca|nz)(\.[a-z]{2})?$/g, "").replace(/\.(com|net|org|shop|store)\b/g, " ");
    const c = compact(zonderExtensie);
    if (c.length >= MERK_MIN_LENGTE) uit.add(c);
  }
  return [...uit];
}

/** De woorden van een zoekterm, compact per woord: "www.zonne-beker.nl kopen" -> ["www", "zonne", "beker", "nl", "kopen"]. */
function woorden(term: string): string[] {
  return term.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
}

/** Woorden die vóór een merk mogen staan zonder dat het merk "midden in een omschrijving" staat. */
const VOOR_MERK_NEUTRAAL = new Set(["www", "http", "https"]);
/** Woorden na een merk die zeggen dat het om het domein gaat ("tuin vuur com"). */
const DOMEIN_WOORDEN = new Set(["com", "net", "org", "shop", "store", "co", "nl", "be", "de", "eu", "au", "uk", "us", "ca", "nz"]);

/**
 * Waar een merk in een zoekterm staat, op woordgrenzen: als één woord ("tuinvuur", ook "tuinvuurshop" bij een merk van
 * minstens MERK_PREFIX_MIN_LENGTE tekens), of verspreid over meer woorden ("tuin vuur"). `vooraan`: er staat geen gewoon
 * woord vóór het merk. `domein`: er volgt een domeinextensie ("tuin vuur com") of er staat "www" voor. null als het merk
 * er niet in staat.
 */
export function merkPositie(term: string, merk: string): { woorden: number; vooraan: boolean; domein: boolean } | null {
  const w = woorden(term);
  for (let i = 0; i < w.length; i++) {
    let samen = "";
    for (let j = i; j < w.length; j++) {
      samen += w[j];
      const raak = samen === merk || (samen.startsWith(merk) && merk.length >= MERK_PREFIX_MIN_LENGTE && samen.length - w[j].length < merk.length);
      if (raak) {
        return { woorden: j - i + 1, vooraan: w.slice(0, i).every((x) => VOOR_MERK_NEUTRAAL.has(x)), domein: DOMEIN_WOORDEN.has(w[j + 1] ?? "") || w[i - 1] === "www" };
      }
      if (samen.length >= merk.length) break;
    }
  }
  return null;
}

/**
 * Merken die ook een gewone omschrijving zijn: een domein als "tuinmeubelen.example" geeft het merk "tuinmeubelen", en
 * "teak tuinmeubelen" is dan geen merkzoekterm maar de categorie (review 17 december 2026: een domein dat zelf een
 * zoekwoord is, liet #23 de kerncategorie als merk tellen en adviseerde die uit te sluiten). Een merk is beschrijvend als
 * het in meer dan de helft van zijn kosten (zonder kosten: van zijn termen) ACHTER een ander woord staat ("teak tuin
 * meubelen", "teak tuinmeubelen"): dan omschrijft het iets. Een echt merk zoeken mensen vooraan ("tuin vuur reviews").
 */
export function beschrijvendeMerken(rijen: ReadonlyArray<{ search_term: string; cost?: number | string | null }>, merken: readonly string[]): Set<string> {
  const uit = new Set<string>();
  for (const merk of merken) {
    let los = 0, losAchter = 0, n = 0, nAchter = 0;
    for (const r of rijen) {
      const p = merkPositie(String(r.search_term ?? ""), merk);
      if (!p) continue;
      const k = Number(r.cost) || 0;
      los += k; n++;
      if (!p.vooraan) { losAchter += k; nAchter++; }
    }
    const beschrijvend = los > 0 ? losAchter > los / 2 : n > 0 && nAchter > n / 2;
    if (beschrijvend) uit.add(merk);
  }
  return uit;
}

/**
 * Verschillen twee woorden precies één bewerking (een letter erbij, eraf of anders, of twee buren verwisseld)? "kopkiup" en
 * "kopkuip", "zettor" en "zettora", "brimvo" en "bmrivo". Gelijke woorden: false. Puur.
 */
export function eenBewerking(a: string, b: string): boolean {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    const verschil: number[] = [];
    for (let i = 0; i < la; i++) if (a[i] !== b[i]) verschil.push(i);
    if (verschil.length === 1) return true;
    return verschil.length === 2 && verschil[1] === verschil[0] + 1 && a[verschil[0]] === b[verschil[1]] && a[verschil[1]] === b[verschil[0]];
  }
  const [kort, lang] = la < lb ? [a, b] : [b, a];
  let i = 0;
  while (i < kort.length && kort[i] === lang[i]) i++;
  return kort.slice(i) === lang.slice(i + 1);
}

/** Een merkvariant moet minstens zo lang zijn: bij een kort merk is één letter verschil een ander woord. */
export const MERK_VARIANT_MIN_LENGTE = 5;

/** Een woord in enkelvoud, grof: "bottles" -> "bottle", "boxes" -> "box"; korte woorden blijven. */
export function enkelvoud(w: string): string {
  if (w.length > 4 && w.endsWith("es") && /(x|ch|sh|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** Kleur- en maatwoorden die in bijna elke feed staan en niets over de productsoort zeggen. */
const GEEN_CATEGORIE = new Set([
  "black", "white", "blue", "green", "red", "pink", "grey", "gray", "yellow", "orange", "purple", "brown", "beige", "navy", "slate",
  "zwart", "wit", "blauw", "groen", "rood", "roze", "grijs", "geel", "bruin", "matte", "mat", "small", "medium", "large", "klein",
  "groot", "with", "and", "for", "the", "met", "voor", "van", "een", "set", "pack", "new", "nieuw", "litre", "liter",
]);

/**
 * Woorden voor wie het product is (geslacht, doelgroep). Een spelvariant van het merk met zo'n woord erin is eerder een
 * gewone omschrijving dan het merk (review 18 december 2026: "<merk met y> thongs for women" telde als merk; dat is een
 * soort ondergoed, geen merkzoekopdracht). "kids" staat er bewust niet in: dat is vaak een productlijn.
 */
const DOELGROEP_WOORDEN = new Set([
  "women", "womens", "woman", "ladies", "lady", "men", "mens", "man", "girl", "girls", "boy", "boys",
  "dames", "heren", "vrouwen", "mannen", "meisjes", "jongens",
]);

/** Woorden zonder productbetekenis die in een merkzoekterm mogen staan ("<merk> drinkfles kopen"). */
const MERK_TERM_NEUTRAAL = new Set([
  "buy", "shop", "online", "sale", "review", "reviews", "price", "prices", "cheap", "best", "official",
  "kopen", "winkel", "prijs", "prijzen", "goedkoop", "beste", "aanbieding", "officieel",
]);

/** Een woord dat ook in een merknaam van de feed staat, is pas een productsoort in de titels van zoveel ANDERE merken. */
const MERKWOORD_SOORT_MIN_MERKEN = 2;

/**
 * De productsoortwoorden uit de eigen feed: de woorden (enkelvoud) die in de titels van minstens twee producten staan, zonder
 * de eigen merken, cijfers, kleuren en maten. "Kopkuip 1L Geïsoleerde Drinkfles - Zwart" levert "geisoleerde", "drinkfles".
 * De woorden van het MERK van elk product (ads_shopping_products.brand) tellen bij dat product niet mee: een merk dat in zijn
 * eigen titels staat, is geen productsoort (review 18 december 2026). Een woord dat in een merknaam van de feed voorkomt
 * ("leder" in "Leder Italia"), is alleen een productsoort als het ook in de titels van minstens MERKWOORD_SOORT_MIN_MERKEN
 * ANDERE merken staat ("leder" bij banken van drie merken: wel; een fabrikant die in de titels van de eigen huislijn van de
 * winkel staat: niet, dat blijft een merk). Voor isMerkterm (een merkvariant telt alleen met zo'n woord erachter) en voor de
 * feedmerken (een productsoortwoord is nooit een feedmerk). Lineair in het aantal producten. Puur.
 */
export function categorieWoorden(producten: ReadonlyArray<{ title?: string | null; brand?: string | null }>, merken: readonly string[]): Set<string> {
  const tel = new Map<string, number>();
  const merkWoorden = new Set<string>();
  // Per woord: in de titels van welke andere (benoemde) merken.
  const bijMerken = new Map<string, Set<string>>();
  for (const p of producten) {
    const merk = String(p.brand ?? "").trim().toLowerCase();
    const vanMerk = new Set(woorden(merk).map(enkelvoud));
    for (const w of vanMerk) merkWoorden.add(w);
    const eigen = new Set(woorden(String(p.title ?? "")).map(enkelvoud).filter((w) => !vanMerk.has(w)));
    for (const w of eigen) {
      tel.set(w, (tel.get(w) ?? 0) + 1);
      if (!merk) continue;
      const b = bijMerken.get(w) ?? new Set<string>();
      b.add(merk);
      bijMerken.set(w, b);
    }
  }
  const uit = new Set<string>();
  for (const [w, n] of tel) {
    if (n < 2 || w.length < 3 || /\d/.test(w) || GEEN_CATEGORIE.has(w) || merken.some((m) => m === w || eenBewerking(m, w))) continue;
    if (merkWoorden.has(w) && (bijMerken.get(w)?.size ?? 0) < MERKWOORD_SOORT_MIN_MERKEN) continue;
    uit.add(w);
  }
  return uit;
}

/**
 * Een SPELVARIANT van het merk vooraan, gevolgd door een productsoort uit de eigen feed: "kopkiup drinkfles" bij het merk
 * "kopkuip" en een feed met drinkflessen (jury 18 december 2026: een spelvariant werd niet herkend, en zo stond de
 * PMax-campagne zonder merk veel te hoog). Alleen het eerste woord (na www) en alleen bij een merk van
 * MERK_VARIANT_MIN_LENGTE tekens. Niet als variant (review 18 december 2026, het merk schoot door):
 *   - zonder productsoort uit de feed ("kopkiup slippers": de feed verkoopt geen slippers);
 *   - met een woord dat geen productsoort, maat, kleur of koopwoord is: een ander merk ("kopkiup bekers by zonnemerk"), of
 *     iets wat de feed niet kent;
 *   - met een geslacht of doelgroep ("kopkiup slippers for women"): dan is de variant meestal een gewoon woord.
 * GRENS (vastgelegd in __so_data_merk_top5_1218_test.ts, M9): een variant die toevallig zelf een gewoon woord is, gevolgd
 * door alleen een productsoort die de feed ook verkoopt, telt wel als merk ("<variant> sandalen" bij een feed met sandalen
 * van het eigen merk). Zonder woordenboek is dat niet van een merkzoekopdracht te scheiden; zulke termen zijn klein naast
 * het merk zelf. Puur.
 */
export function isMerkVariant(term: string, merk: string, categorie: ReadonlySet<string>): boolean {
  if (merk.length < MERK_VARIANT_MIN_LENGTE || categorie.size === 0) return false;
  const w = woorden(term).filter((x) => !VOOR_MERK_NEUTRAAL.has(x));
  if (w.length < 2 || !eenBewerking(w[0], merk)) return false;
  const rest = w.slice(1);
  if (rest.some((x) => DOELGROEP_WOORDEN.has(x))) return false;
  const productsoort = (x: string) => categorie.has(enkelvoud(x));
  if (!rest.every((x) => productsoort(x) || GEEN_CATEGORIE.has(x) || MERK_TERM_NEUTRAAL.has(x) || DOMEIN_WOORDEN.has(x) || /\d/.test(x))) return false;
  return rest.some(productsoort);
}

/**
 * Achtervoegsels van een merknaam die zelf niets onderscheiden: bij "Vuurmerk Editions" of "Kopkuip Design" telt het eerste
 * woord los ook als het merk.
 */
const MERK_ACHTERVOEGSEL = new Set([
  "edition", "editions", "design", "designs", "collection", "collections", "home", "living", "inc", "co", "company", "group",
  "brand", "brands", "international", "usa", "europe", "global", "ltd", "llc", "bv", "gmbh", "official", "store", "shop",
]);

/**
 * De merken uit de eigen feed (ads_shopping_products.brand, compact) en de productsoortwoorden ernaast (categorieWoorden). Een
 * merk van meer woorden geeft ook zijn eerste woord als de rest alleen een achtervoegsel is ("vuurmerk" uit "Vuurmerk
 * Editions"), en dat eerste woord geen productsoort uit de eigen titels is. Review 18 december 2026: van elk merk van meer
 * woorden werd het eerste woord een feedmerk, zo ook "leder" uit "Leder Italia" (en elke lederen bank telde als merkterm) en
 * gewone woorden als "american" of "classic" uit een merk als "American Firestone". Zo'n merk telt alleen in zijn geheel
 * ("american firestone", ook als twee losse woorden). Een merk van één woord dat zelf een productsoort is, telt niet. Lineair in
 * het aantal producten. Puur.
 */
export function feedMerken(producten: ReadonlyArray<{ title?: string | null; brand?: string | null }>): { merken: Set<string>; categorie: Set<string>; naamWoorden: Set<string> } {
  const categorie = categorieWoorden(producten, []);
  const merken = new Set<string>();
  // Voor CAMPAGNENAMEN (herstarts, #40) ook het eerste woord van elk merk van meer woorden: een campagnenaam kiest de
  // adverteerder zelf ("Merk - PMax - Feed Only"), een zoekterm niet. Geen productsoort.
  const naamWoorden = new Set<string>();
  const gezien = new Set<string>();
  for (const p of producten) {
    const merk = String(p.brand ?? "").trim().toLowerCase();
    if (!merk || gezien.has(merk)) continue;
    gezien.add(merk);
    const ws = woorden(merk);
    const m = compact(merk);
    if (m.length >= 4 && !(ws.length === 1 && categorie.has(enkelvoud(m)))) merken.add(m);
    const eerste = ws[0] ?? "";
    const eersteBruikbaar = ws.length > 1 && eerste.length >= 5 && eerste !== m && !categorie.has(enkelvoud(eerste));
    if (eersteBruikbaar && ws.slice(1).every((x) => MERK_ACHTERVOEGSEL.has(x))) merken.add(eerste);
    if (eersteBruikbaar) naamWoorden.add(eerste);
  }
  for (const m of merken) naamWoorden.add(m);
  return { merken, categorie, naamWoorden };
}

/**
 * Bevat de zoekterm een eigen merk? Op woordgrenzen: "zonnebeker", "zonne beker fles" en "zonnebeker.nl" tellen, "beker" niet.
 * Bij een beschrijvend merk (beschrijvendeMerken) telt alleen een zoekterm die het domein noemt ("tuinmeubelen com",
 * "www tuinmeubelen"): de rest is de categorie, niet het merk. Dat telt het merk eerder te laag dan te hoog. Met
 * `categorie` (categorieWoorden) telt ook een spelvariant van het merk vooraan met een productsoort erachter (isMerkVariant).
 */
export function isMerkterm(term: string, merken: readonly string[], beschrijvend: ReadonlySet<string> = new Set(), categorie: ReadonlySet<string> = new Set()): boolean {
  return merken.some((m) => {
    const p = merkPositie(term, m);
    if (!p) return !beschrijvend.has(m) && isMerkVariant(term, m, categorie);
    if (!beschrijvend.has(m)) return true;
    return p.domein;
  });
}

export interface MerkPerCampagne {
  campagne: string;
  kosten: number;
  waarde: number;
  merkKosten: number;
  merkWaarde: number;
  /** Aandeel van de zoektermkosten op merktermen (0-1). */
  aandeel: number;
}

/** Vanaf dit aandeel van de PMax-zoektermkosten op de eigen merknaam is #23 Onvoldoende (verbeterplan punt 9). */
export const MERK_PMAX_MAX_AANDEEL = 0.4;
/** Onder dit aandeel is het merkverkeer in PMax geen punt (#23 Goed). */
export const MERK_PMAX_KLEIN_AANDEEL = 0.15;

/** Per PMax-campagne: zoektermkosten en -waarde, en welk deel daarvan op de eigen merknaam. Gesorteerd op kosten. */
export function merkAandeelPmax(
  rijen: ReadonlyArray<{ campaign_name: string; search_term: string; cost: number | string | null; conversions_value: number | string | null }>,
  merken: readonly string[],
  beschrijvend: ReadonlySet<string> = beschrijvendeMerken(rijen, merken),
  categorie: ReadonlySet<string> = new Set(),
): MerkPerCampagne[] {
  const per = new Map<string, MerkPerCampagne>();
  for (const r of rijen) {
    const k = Number(r.cost) || 0;
    const w = Number(r.conversions_value) || 0;
    const t = per.get(r.campaign_name) ?? { campagne: r.campaign_name, kosten: 0, waarde: 0, merkKosten: 0, merkWaarde: 0, aandeel: 0 };
    t.kosten += k;
    t.waarde += w;
    if (isMerkterm(String(r.search_term ?? ""), merken, beschrijvend, categorie)) { t.merkKosten += k; t.merkWaarde += w; }
    per.set(r.campaign_name, t);
  }
  return [...per.values()]
    .map((t) => ({ ...t, aandeel: t.kosten > 0 ? t.merkKosten / t.kosten : 0 }))
    .sort((a, b) => b.kosten - a.kosten);
}

export interface ProductOverlap {
  a: string;
  b: string;
  gedeeld: number;
  /** Producten met kosten in de kleinste van de twee. */
  kleinste: number;
  /** gedeeld / kleinste (0-1). */
  aandeel: number;
}

/** Vanaf dit deel gedeelde producten (van de kleinste campagne) is #27 niet Goed (verbeterplan punt 9). */
export const OVERLAP_MAX_AANDEEL = 0.25;

/**
 * Overlap in producten tussen elk paar campagnes: producten (product_id) met kosten in beide, als deel van de campagne
 * met de minste producten. Alleen paren met een overlap, gesorteerd van groot naar klein.
 */
export function productOverlap(
  rijen: ReadonlyArray<{ campaign_name: string; product_id?: string | null; product_title?: string | null; cost: number | string | null }>,
  campagnes: ReadonlySet<string>,
): ProductOverlap[] {
  const per = new Map<string, Set<string>>();
  for (const r of rijen) {
    if (!campagnes.has(r.campaign_name) || !((Number(r.cost) || 0) > 0)) continue;
    const id = String(r.product_id || r.product_title || "").toLowerCase();
    if (!id) continue;
    const set = per.get(r.campaign_name) ?? new Set<string>();
    set.add(id);
    per.set(r.campaign_name, set);
  }
  const namen = [...per.keys()].sort();
  const uit: ProductOverlap[] = [];
  for (let i = 0; i < namen.length; i++) {
    for (let j = i + 1; j < namen.length; j++) {
      const A = per.get(namen[i])!;
      const B = per.get(namen[j])!;
      let gedeeld = 0;
      for (const id of A) if (B.has(id)) gedeeld++;
      if (gedeeld === 0) continue;
      const kleinste = Math.min(A.size, B.size);
      uit.push({ a: namen[i], b: namen[j], gedeeld, kleinste, aandeel: gedeeld / kleinste });
    }
  }
  return uit.sort((x, y) => y.aandeel - x.aandeel || y.gedeeld - x.gedeeld);
}

/** Een product uit Merchant Center, voor zover de kansen het nodig hebben. */
export interface FeedProduct {
  brand?: string | null;
  availability?: string | null;
  price?: number | string | null;
  issues: string | null;
  issue_severity: string | null;
}

const NERGENS = "not_eligible_in_any_campaign";

function codesVan(p: FeedProduct): string[] {
  return String(p.issues ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
}

/** Op voorraad volgens Merchant Center (IN_STOCK, "in stock", PREORDER telt niet). */
export function opVoorraad(p: FeedProduct): boolean {
  return /^in[\s_]?stock$/i.test(String(p.availability ?? "").trim());
}

export interface MerkNergens {
  merk: string;
  /** Producten van dit merk in Merchant Center. */
  totaal: number;
  /** Daarvan in geen enkele campagne. */
  nergens: number;
  /** Daarvan op voorraad. */
  nergensOpVoorraad: number;
}

/**
 * De producten in geen enkele campagne, per merk (zoals Merchant Center het opgeeft, in kleine letters), met hoeveel er
 * op voorraad zijn. "zonderMerk" zijn de producten in geen campagne zonder brand. `heelMerk`: merken waarvan ALLE
 * producten in geen campagne staan. Gesorteerd op het aantal in geen campagne.
 */
export function nergensPerMerk(producten: readonly FeedProduct[]): { merken: MerkNergens[]; zonderMerk: number; zonderMerkOpVoorraad: number; heelMerk: MerkNergens[] } {
  const per = new Map<string, MerkNergens>();
  let zonderMerk = 0;
  let zonderMerkOpVoorraad = 0;
  for (const p of producten) {
    const merk = String(p.brand ?? "").trim().toLowerCase();
    const isNergens = codesVan(p).includes(NERGENS);
    if (!merk) {
      if (isNergens) { zonderMerk++; if (opVoorraad(p)) zonderMerkOpVoorraad++; }
      continue;
    }
    const t = per.get(merk) ?? { merk, totaal: 0, nergens: 0, nergensOpVoorraad: 0 };
    t.totaal++;
    if (isNergens) { t.nergens++; if (opVoorraad(p)) t.nergensOpVoorraad++; }
    per.set(merk, t);
  }
  const merken = [...per.values()].filter((m) => m.nergens > 0).sort((a, b) => b.nergens - a.nergens || a.merk.localeCompare(b.merk));
  return { merken, zonderMerk, zonderMerkOpVoorraad, heelMerk: merken.filter((m) => m.nergens === m.totaal) };
}

/**
 * Merknamen die vermoedelijk hetzelfde merk zijn in twee spellingen: gelijk na weghalen van spaties en tekens, of de een
 * is het begin van de ander op een woordgrens ("omnio" en "omnio leder", "kampeer" en "kampeer outdoor"). Uit alle
 * merken in de feed.
 */
export function spellingVarianten(producten: readonly FeedProduct[]): Array<{ kort: string; lang: string; aantalKort: number; aantalLang: number }> {
  const tel = new Map<string, number>();
  for (const p of producten) {
    const m = String(p.brand ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (m) tel.set(m, (tel.get(m) ?? 0) + 1);
  }
  const namen = [...tel.keys()].sort();
  const uit: Array<{ kort: string; lang: string; aantalKort: number; aantalLang: number }> = [];
  for (const a of namen) {
    for (const b of namen) {
      if (a === b || a.length > b.length || (a.length === b.length && a > b)) continue;
      const zelfde = compact(a) === compact(b);
      const begin = b.startsWith(`${a} `) || b.startsWith(`${a}-`);
      if ((zelfde || begin) && compact(a).length >= MERK_MIN_LENGTE) uit.push({ kort: a, lang: b, aantalKort: tel.get(a)!, aantalLang: tel.get(b)! });
    }
  }
  return uit;
}

/**
 * Feedproblemen per type (de issuecode), ook waarschuwingen. De ernst staat per product (het zwaarste issue): bij een
 * product met precies één issue is dat de ernst van dat issue; anders is hij per issue onbekend. 'In geen campagne' telt
 * hier niet (dat is #29 zelf).
 */
export function feedProblemenPerType(producten: readonly FeedProduct[]): Array<{ code: string; aantal: number; ernst: "fout" | "waarschuwing" | "onbekend" }> {
  const per = new Map<string, { aantal: number; fout: number; waarschuwing: number }>();
  for (const p of producten) {
    const codes = codesVan(p).filter((c) => c !== NERGENS);
    const enkel = codes.length === 1 && !codesVan(p).includes(NERGENS);
    const ernst = String(p.issue_severity ?? "").toUpperCase();
    for (const c of codes) {
      const t = per.get(c) ?? { aantal: 0, fout: 0, waarschuwing: 0 };
      t.aantal++;
      if (enkel && ernst === "ERROR") t.fout++;
      if (enkel && ernst === "WARNING") t.waarschuwing++;
      per.set(c, t);
    }
  }
  // Een not_eligible_*-code (uitverkocht, afgekeurd, ...) houdt het product altijd uit de advertenties: dat is een fout, ook als
  // het product nog een ander issue heeft (jury 19 december 2026: "ernst per issue onbekend" bij een uitverkocht product dat
  // net de op één na hoogste kosten had).
  return [...per.entries()]
    .map(([code, t]) => ({ code, aantal: t.aantal, ernst: (code.startsWith("not_eligible_") || t.fout === t.aantal ? "fout" : t.waarschuwing === t.aantal ? "waarschuwing" : "onbekend") as "fout" | "waarschuwing" | "onbekend" }))
    .sort((a, b) => b.aantal - a.aantal || a.code.localeCompare(b.code));
}

/** Uitleg bij een paar bekende Merchant Center-codes; de rest blijft de code. */
export const FEEDCODE_UITLEG: Record<string, string> = {
  low_manual_bids: "het handmatige bod is te laag om te vertonen",
  landing_page_error: "de landingspagina geeft een fout",
  missing_shipping: "verzendkosten ontbreken",
  image_too_small: "afbeelding te klein",
  price_mismatch: "prijs wijkt af van de site",
  not_eligible_out_of_stock: "uitverkocht, wordt niet vertoond",
  availability_mismatch: "voorraad wijkt af van de site",
};

/**
 * Het domein van een plaatsing (zonder schema, pad en "www."), want een uitsluitingslijst werkt per domein: "nieuws.example/a"
 * en "nieuws.example/b" zijn één plaatsing om uit te sluiten. Een app ("mobileapp::...") blijft zoals hij is.
 */
export function plaatsingDomein(plaatsing: string): string {
  const p = plaatsing.trim().toLowerCase();
  if (/^mobileapp::/.test(p)) return p;
  return p.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/^www\./, "");
}

/** Spelwoorden: een domeinlabel dat ermee begint of eindigt ("game130", "gratisgames"), niet een woord dat ze toevallig bevat. */
const SPEL_WOORDEN = ["games", "game", "puzzles", "puzzle", "solitaire", "casino", "slots", "arcade"];

/**
 * Een plaatsing die op een bekend rommelpatroon lijkt, met de soort; null als niet. Apps, mailportalen, weer-apps,
 * spelletjessites, wegwerpdomeinen (.xyz, .top, ...) en doorstuurpagina's. Alleen het DOMEIN telt (review 17 december 2026:
 * op het hele adres viel een nieuwssite met "/games/" in het pad, of een domein waarin "game" toevallig midden in een
 * woord staat, onder "spel", en een weersite onder "weer"); alleen de doorstuurpagina herken je aan het pad. Geen oordeel
 * over een losse plaatsing, alleen een patroon voor een uitsluitingslijst.
 */
export function rommelSoort(plaatsing: string): string | null {
  const p = plaatsing.trim().toLowerCase();
  if (!p) return null;
  if (/^mobileapp::|play\.google\.com|apps\.apple\.com|itunes\.apple\.com/.test(p)) return "app";
  const host = plaatsingDomein(p);
  const labels = host.split(/[.-]/).filter(Boolean);
  if (/(^|\.)mail\.|webmail|outlook\.live/.test(`.${host}`)) return "mailportaal";
  if (/(weather|weer)app/.test(host.replace(/-/g, ""))) return "weer";
  if (labels.some((l) => SPEL_WOORDEN.some((w) => l.startsWith(w) || l.endsWith(w)))) return "spel";
  if (/\.(xyz|top|click|buzz|icu|online|site|monster|quest|cfd|sbs)$/.test(host)) return "wegwerpdomein";
  if (/redirect|\/landing_pages?\//.test(p)) return "doorstuurpagina";
  return null;
}

/** Landt dit adres op de homepage (geen pad, of alleen "/", ook met een trackingquery)? Een onleesbaar adres: false. */
export function isHomepage(adres: string): boolean {
  try {
    const u = new URL(adres.trim());
    return u.pathname === "" || u.pathname === "/" || /^\/(index\.(html?|php))?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** De eindadressen van een advertentie: een lijst, een JSON-string met een lijst, of een los adres. */
export function eindadressen(waarde: unknown): string[] {
  if (Array.isArray(waarde)) return waarde.map(String);
  if (typeof waarde === "string") {
    const t = waarde.trim();
    if (t.startsWith("[")) {
      try {
        const v = JSON.parse(t) as unknown;
        return Array.isArray(v) ? v.map(String) : [];
      } catch {
        return [];
      }
    }
    return t ? [t] : [];
  }
  return [];
}

/** De zwakste component van de kwaliteitsscore (BELOW_AVERAGE eerst), in gewone taal; null als alles onbekend of gemiddeld+. */
export function zwaksteQsComponent(k: { creative_quality?: string | null; post_click_quality?: string | null; search_predicted_ctr?: string | null }): string | null {
  const delen: Array<[string, string | null | undefined]> = [
    ["verwachte CTR", k.search_predicted_ctr],
    ["advertentierelevantie", k.creative_quality],
    ["ervaring op de landingspagina", k.post_click_quality],
  ];
  const onder = delen.filter(([, v]) => String(v ?? "").toUpperCase() === "BELOW_AVERAGE").map(([n]) => n);
  if (onder.length > 0) return `${onder.join(" en ")} onder het gemiddelde`;
  const gem = delen.filter(([, v]) => String(v ?? "").toUpperCase() === "AVERAGE").map(([n]) => n);
  if (gem.length > 0) return `${gem.join(" en ")} gemiddeld`;
  return null;
}
