// Welke pagina's de website-analyse opent (puur, getoetst in __paginakeuze_test.ts).
//
// Hoogstens MAX_PAGINAS pagina's, elk op desktop en mobiel:
//   1. de homepage: het opgegeven website-adres, anders het hoofddomein van de eindadressen (advertenties die niet
//      verwijderd zijn);
//   2. de twee landingspagina's met de meeste kosten in de laatste drie afgesloten maanden (ads_creative_performance),
//      genormaliseerd (utm_*, gclid, gbraid, wbraid, fbclid en het fragment eraf), alleen op het hoofddomein, de
//      homepage uitgezonderd;
//   3. een categoriepagina (PLP): een landingspagina die er na het renderen een blijkt, anders de eerste navigatielink
//      die naar een categorie lijkt te gaan;
//   4. een productpagina (PDP): een landingspagina die er een blijkt, anders de tegel op de PLP die het best past bij
//      het duurste Shopping-product, anders de eerste tegel.
// Nooit winkelwagen, afrekenen, inloggen, account of zoekresultaten.

import { domeinProfiel, geregistreerdDomein } from "@/lib/kanaal-koppelen/domein";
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

/** Homepage en de twee duurste landingspagina's. `website` is een opgegeven adres (klantfeit), als dat er is. */
export function kiesStartpaginas(invoer: { website?: string | null; eindadressen: readonly EindadresRij[]; creaties: readonly CreatieKostenRij[] }): Startkeuze {
  const actieveEind = invoer.eindadressen.filter((r) => String(r.status ?? "").toUpperCase() !== "REMOVED").map((r) => r.final_url);
  const opgegeven = invoer.website ? normaliseerUrl(/^https?:\/\//i.test(invoer.website) ? invoer.website : `https://${invoer.website}`) : null;
  const hoofddomein = opgegeven ? geregistreerdDomein(opgegeven) : domeinProfiel(actieveEind).hoofddomein;
  if (!hoofddomein) {
    return { hoofddomein: null, homepage: null, landingspaginas: [], reden: actieveEind.length === 0 ? "geen eindadressen in de advertenties" : "geen duidelijk hoofddomein in de eindadressen" };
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
  return { hoofddomein, homepage, landingspaginas, reden: null };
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
