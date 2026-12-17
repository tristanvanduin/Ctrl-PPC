// Welke pagina's de website-analyse opent (puur, getoetst in __paginakeuze_test.ts).
//
// Hoogstens MAX_PAGINAS pagina's, elk op desktop en mobiel:
//   1. de homepage: het opgegeven website-adres, anders het hoofddomein van de advertenties, gewogen naar de KOSTEN
//      (kiesHoofddomein): eerst de kosten per eindadres van de creaties van de laatste 13 maanden, anders de eindadressen
//      van de campagnes met kosten in die 13 maanden (naar de kosten van de campagne), en pas zonder enige kosten het
//      aantal eindadressen van niet-verwijderde advertenties. Jury 17 december 2026: het aantal advertenties telde
//      campagnes mee die al jaren gestopt waren, en zo haalde geen domein de helft. Haalt nog steeds geen domein de
//      helft, dan noemt de keuze de kandidaten met hun aandeel (het rapport zegt dan welke website het bureau kan opgeven);
//   2. de twee landingspagina's met de meeste kosten in de laatste drie afgesloten maanden (ads_creative_performance),
//      genormaliseerd (utm_*, gclid, gbraid, wbraid, fbclid en het fragment eraf), alleen op het hoofddomein, de
//      homepage uitgezonderd;
//   3. een categoriepagina (PLP): een landingspagina die er na het renderen een blijkt, anders de eerste navigatielink
//      die naar een categorie lijkt te gaan;
//   4. een productpagina (PDP): een landingspagina die er een blijkt, anders de tegel op de PLP die het best past bij
//      het duurste Shopping-product, anders de eerste tegel.
// Nooit winkelwagen, afrekenen, inloggen, account of zoekresultaten.

import { geregistreerdDomein, HOOFDDOMEIN_AANDEEL } from "@/lib/kanaal-koppelen/domein";
import type { PaginaFeiten } from "./types";

export const MAX_PAGINAS = 6;
export const MAX_LANDINGSPAGINAS = 2;

const WEG_PARAMETERS = /^(utm_[a-z_]+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|_ga|mc_[a-z]+)$/i;

/** Een adres zonder trackingparameters en fragment, host in kleine letters; null als het geen http(s)-adres is. */
export function normaliseerUrl(invoer: string | null | undefined): string | null {
  if (typeof invoer !== "string") return null;
  const s = invoer.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  for (const k of [...u.searchParams.keys()]) if (WEG_PARAMETERS.test(k)) u.searchParams.delete(k);
  u.search = u.searchParams.toString() ? `?${u.searchParams.toString()}` : "";
  return u.toString();
}

const OVERSLAAN = /\/(cart|checkout|winkelwagen|winkelmand|afrekenen|kassa|login|inloggen|account|mijn-[^/]*|my-account|register|registreren|wishlist|verlanglijst|search|zoeken|zoek)(\/|$|\?)/i;

/** Een pad dat we nooit openen: winkelwagen, afrekenen, inloggen, account, zoekresultaten. */
export function isOverslaanPad(url: string): boolean {
  try {
    const u = new URL(url);
    if (OVERSLAAN.test(u.pathname)) return true;
    if (u.searchParams.has("q") || u.searchParams.has("s") || u.searchParams.has("search")) return true;
    return false;
  } catch {
    return true;
  }
}

function isHomepage(url: string): boolean {
  try {
    const p = new URL(url).pathname;
    return p === "/" || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(p);
  } catch {
    return false;
  }
}

export interface EindadresRij {
  final_url: string | null;
  status?: string | null;
  /** Voor de weging naar de kosten van de campagne (google_ads_ad_meta heeft geen campaign_id). */
  campaign_name?: string | null;
}

/** De kosten van een campagne in de laatste 13 maanden (ads_campaign_monthly). */
export interface CampagneKostenRij {
  campaign_name: string | null;
  cost: number | null;
}

export interface DomeinKandidaat {
  domein: string;
  /** Aandeel 0-1 in de kosten (of, zonder kosten, in het aantal eindadressen). */
  aandeel: number;
}

export interface CreatieKostenRij {
  final_urls: unknown;
  cost: number | null;
}

export interface Startkeuze {
  hoofddomein: string | null;
  homepage: string | null;
  landingspaginas: string[];
  /** Waarom er geen homepage is, als dat zo is. */
  reden: string | null;
  /** De domeinen met hun aandeel, als er geen opgegeven website is (ook bij een gekozen hoofddomein). */
  kandidaten?: DomeinKandidaat[];
}

/** De adressen uit final_urls: een lijst, of een JSON-string met een lijst (zo staan ze in ads_creative_performance). */
export function urlsUit(waarde: unknown): string[] {
  if (Array.isArray(waarde)) return waarde.filter((x): x is string => typeof x === "string");
  if (typeof waarde === "string") {
    const s = waarde.trim();
    if (s.startsWith("[")) {
      try {
        return urlsUit(JSON.parse(s));
      } catch {
        return [];
      }
    }
    return s ? [s] : [];
  }
  return [];
}

/** Domeinen gewogen, het zwaarste eerst (bij gelijk gewicht alfabetisch); onbruikbare adressen tellen niet mee. */
function gewogenDomeinen(paren: Iterable<{ url: string | null | undefined; gewicht: number }>): DomeinKandidaat[] {
  const tel = new Map<string, number>();
  let totaal = 0;
  for (const { url, gewicht } of paren) {
    const d = geregistreerdDomein(url);
    if (!d || !(gewicht > 0)) continue;
    totaal += gewicht;
    tel.set(d, (tel.get(d) ?? 0) + gewicht);
  }
  if (totaal <= 0) return [];
  return [...tel.entries()]
    .map(([domein, g]) => ({ domein, aandeel: g / totaal }))
    .sort((a, b) => b.aandeel - a.aandeel || a.domein.localeCompare(b.domein));
}

export type DomeinBron = "kosten_creaties" | "kosten_campagnes" | "aantal_advertenties";

export interface HoofddomeinKeuze {
  hoofddomein: string | null;
  kandidaten: DomeinKandidaat[];
  bron: DomeinBron | null;
}

/**
 * Het hoofddomein uit de advertenties, gewogen naar wat er nu aan geld heen gaat (zie de kop). `creatieKosten`: de
 * creaties van de laatste 13 maanden; `campagneKosten`: de kosten per campagne in die 13 maanden. Een domein is het
 * hoofddomein vanaf HOOFDDOMEIN_AANDEEL (de helft) van het gewicht.
 */
export function kiesHoofddomein(invoer: {
  eindadressen: readonly EindadresRij[];
  creatieKosten: readonly CreatieKostenRij[];
  campagneKosten?: readonly CampagneKostenRij[];
}): HoofddomeinKeuze {
  const besluit = (kandidaten: DomeinKandidaat[], bron: DomeinBron): HoofddomeinKeuze => ({
    hoofddomein: kandidaten[0] && kandidaten[0].aandeel >= HOOFDDOMEIN_AANDEEL ? kandidaten[0].domein : null,
    kandidaten, bron,
  });
  // 1. De kosten per eindadres van de creaties (een creatie met meer adressen deelt zijn kosten).
  const viaCreaties = gewogenDomeinen(invoer.creatieKosten.flatMap((r) => {
    const urls = urlsUit(r.final_urls);
    const c = Number(r.cost) || 0;
    return urls.map((url) => ({ url, gewicht: c / Math.max(1, urls.length) }));
  }));
  if (viaCreaties.length > 0) return besluit(viaCreaties, "kosten_creaties");

  const actief = invoer.eindadressen.filter((r) => String(r.status ?? "").toUpperCase() !== "REMOVED");
  // 2. De eindadressen van de campagnes met kosten, elk met zijn deel van de kosten van de campagne.
  if (invoer.campagneKosten && invoer.campagneKosten.length > 0) {
    const kostenPer = new Map<string, number>();
    for (const r of invoer.campagneKosten) {
      const naam = String(r.campaign_name ?? "").trim();
      const c = Number(r.cost) || 0;
      if (naam && c > 0) kostenPer.set(naam, (kostenPer.get(naam) ?? 0) + c);
    }
    const metAdres = new Map<string, number>();
    for (const r of actief) {
      const naam = String(r.campaign_name ?? "").trim();
      if (kostenPer.has(naam) && geregistreerdDomein(r.final_url)) metAdres.set(naam, (metAdres.get(naam) ?? 0) + 1);
    }
    const viaCampagnes = gewogenDomeinen(actief.map((r) => {
      const naam = String(r.campaign_name ?? "").trim();
      const n = metAdres.get(naam) ?? 0;
      return { url: r.final_url, gewicht: n > 0 ? (kostenPer.get(naam) ?? 0) / n : 0 };
    }));
    if (viaCampagnes.length > 0) return besluit(viaCampagnes, "kosten_campagnes");
  }
  // 3. Geen enkele kosten: het aantal eindadressen van niet-verwijderde advertenties (de oude regel).
  const viaAantal = gewogenDomeinen(actief.map((r) => ({ url: r.final_url, gewicht: 1 })));
  return viaAantal.length > 0 ? besluit(viaAantal, "aantal_advertenties") : { hoofddomein: null, kandidaten: [], bron: null };
}

/** "cheeki.example 45%, ander.example 35%" (hoogstens vijf). */
export function kandidatenTekst(kandidaten: readonly DomeinKandidaat[]): string {
  return kandidaten.slice(0, 5).map((k) => `${k.domein} ${Math.round(k.aandeel * 100)}%`).join(", ");
}

const BRON_TEKST: Record<DomeinBron, string> = {
  kosten_creaties: "van de advertentiekosten van de laatste 13 maanden",
  kosten_campagnes: "van de kosten van de campagnes van de laatste 13 maanden",
  aantal_advertenties: "van de advertenties (geen kosten in de laatste 13 maanden)",
};

/**
 * Homepage en de twee duurste landingspagina's. `website` is een opgegeven adres (klantfeit), als dat er is.
 * `creaties`: de laatste drie afgesloten maanden (de landingspagina's); `domeinKosten`: de creaties van 13 maanden (het
 * hoofddomein; zonder: `creaties`); `campagneKosten`: de kosten per campagne in 13 maanden.
 */
export function kiesStartpaginas(invoer: {
  website?: string | null;
  eindadressen: readonly EindadresRij[];
  creaties: readonly CreatieKostenRij[];
  domeinKosten?: readonly CreatieKostenRij[];
  campagneKosten?: readonly CampagneKostenRij[];
}): Startkeuze {
  const opgegeven = invoer.website ? normaliseerUrl(/^https?:\/\//i.test(invoer.website) ? invoer.website : `https://${invoer.website}`) : null;
  const keuze = opgegeven ? null : kiesHoofddomein({ eindadressen: invoer.eindadressen, creatieKosten: invoer.domeinKosten ?? invoer.creaties, campagneKosten: invoer.campagneKosten });
  const hoofddomein = opgegeven ? geregistreerdDomein(opgegeven) : keuze!.hoofddomein;
  const kandidaten = keuze?.kandidaten ?? [];
  if (!hoofddomein) {
    const reden = kandidaten.length === 0
      ? (invoer.eindadressen.length === 0 && invoer.creaties.length === 0 && (invoer.domeinKosten ?? []).length === 0 ? "geen eindadressen in de advertenties" : "geen bruikbaar domein in de eindadressen")
      : `geen domein krijgt de helft ${BRON_TEKST[keuze!.bron!]}: ${kandidatenTekst(kandidaten)}; geef de website van de klant op om hem te laten meten`;
    return { hoofddomein: null, homepage: null, landingspaginas: [], reden, ...(kandidaten.length > 0 ? { kandidaten } : {}) };
  }
  const homepage = opgegeven && isHomepage(opgegeven) ? opgegeven : `https://${hoofddomein}/`;
  const kosten = new Map<string, number>();
  for (const r of invoer.creaties) {
    const urls = [...new Set(urlsUit(r.final_urls).map(normaliseerUrl).filter((u): u is string => !!u))];
    const c = Number(r.cost) || 0;
    for (const u of urls) kosten.set(u, (kosten.get(u) ?? 0) + c / Math.max(1, urls.length));
  }
  const landingspaginas = [...kosten.entries()]
    .filter(([u, c]) => c > 0 && geregistreerdDomein(u) === hoofddomein && !isHomepage(u) && !isOverslaanPad(u))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_LANDINGSPAGINAS)
    .map(([u]) => u);
  return { hoofddomein, homepage, landingspaginas, reden: null, ...(kandidaten.length > 0 ? { kandidaten } : {}) };
}

/**
 * Een categoriepagina OP HET ADRES: Shopify `/collections/<naam>` (niet `/collections/<naam>/products/...`, dat is een
 * product), WooCommerce `/product-category/`, en `/category/`, `/categorie/`, `/categories/`. Jury 17 december 2026:
 * twee niet geladen landingspagina's onder `/collections/` bleven "lp", en #6 zei daarna "geen categoriepagina
 * gevonden" terwijl er niets gelezen was.
 */
export function isCategorieAdres(url: string): boolean {
  try {
    const p = new URL(url).pathname.toLowerCase();
    if (/\/products?\//.test(p)) return false;
    return /\/collections\/[^/]+/.test(p) || /\/(product-category|category|categorie|categories|categorieen)\/[^/]+/.test(p);
  } catch {
    return false;
  }
}

/** Een categoriepagina: JSON-LD ItemList/CollectionPage, of minstens 8 tegels met prijs, afbeelding en link. */
export function isCategorie(f: PaginaFeiten): boolean {
  if (f.jsonLd.itemList) return true;
  return !!f.tegels && f.tegels.aantal >= 8 && f.tegels.metPrijs >= Math.min(8, f.tegels.aantal / 2);
}

/** Een productpagina: JSON-LD Product of og:type product. */
export function isProduct(f: PaginaFeiten): boolean {
  return f.jsonLd.typen.includes("Product") || /product/i.test(f.ogType ?? "");
}

const CATEGORIE_WOORD = /(categor|collect|shop|assortiment|producten|products|winkel|aanbod|alle-|all-)/i;

/** Een navigatielink van de homepage die naar een categorie lijkt te gaan (nog te renderen). */
export function kandidaatPlp(home: PaginaFeiten, hoofddomein: string, al: ReadonlySet<string>): string | null {
  const links = home.nav.links
    .map((l) => ({ ...l, url: normaliseerUrl(l.href) }))
    .filter((l): l is typeof l & { url: string } => !!l.url && geregistreerdDomein(l.url) === hoofddomein && !isHomepage(l.url) && !isOverslaanPad(l.url) && !al.has(l.url))
    .filter((l) => !/(contact|over-ons|about|blog|faq|klantenservice|vacature|jobs|privacy|voorwaarden|terms)/i.test(l.url));
  return (links.find((l) => CATEGORIE_WOORD.test(l.url)) ?? links[0])?.url ?? null;
}

function woorden(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9à-ÿ]+/i).filter((w) => w.length >= 3));
}

/** De tegel op de PLP die het best bij een producttitel past; zonder titel of zonder overlap de eerste tegel. */
export function kandidaatPdp(plp: PaginaFeiten, hoofddomein: string, producttitel: string | null): string | null {
  const tegels = (plp.tegels?.links ?? [])
    .map((t) => ({ ...t, url: normaliseerUrl(t.href) }))
    .filter((t): t is typeof t & { url: string } => !!t.url && geregistreerdDomein(t.url) === hoofddomein && !isOverslaanPad(t.url));
  if (tegels.length === 0) return null;
  if (producttitel) {
    const doel = woorden(producttitel);
    let beste: { url: string; score: number } | null = null;
    for (const t of tegels) {
      const w = woorden(t.tekst);
      const score = [...doel].filter((x) => w.has(x)).length;
      if (score > 0 && (!beste || score > beste.score)) beste = { url: t.url, score };
    }
    if (beste) return beste.url;
  }
  return tegels[0].url;
}
