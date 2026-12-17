// robots.txt: wat de website-analyse en de landingsaudit wel en niet mogen ophalen.
//
// Eigen kleine parser (RFC 9309, zoals Google hem leest): de groep voor onze naam (SITE_AUDIT_TOKEN), anders
// "*"; de langste match wint, bij gelijke lengte Allow; `*` is een joker en `$` het einde. Geen robots.txt (404
// of een andere 4xx) is alles toegestaan; een 5xx, een time-out of een netwerkfout is alles verboden. Crawl-delay
// tot MAX_CRAWL_DELAY_S volgen we; is hij langer, dan alleen de homepage (paginakeuze).
//
// De naam en de User-Agent staan letterlijk in het privacybeleid (paragraaf 2.2, beide talen); de juridische
// test legt ze ernaast.

import { veiligAdres, type Lookup } from "./veilig-adres";

/** De naam waarop een site ons in robots.txt kan aanspreken. */
export const SITE_AUDIT_TOKEN = "CtrlPPC-SiteAudit";
/** De User-Agent van elk verzoek naar een klant- of concurrentsite (renderer, robots.txt, landingsaudit). */
export const SITE_AUDIT_UA = "CtrlPPC-SiteAudit/1.0 (+https://www.ctrlppc.com/privacy)";
export const MAX_CRAWL_DELAY_S = 5;
const ROBOTS_TIMEOUT_MS = 5000;

interface Regel {
  allow: boolean;
  pad: string;
}

export interface RobotsRegels {
  /** "alles": geen robots.txt; "niets": niet te lezen (5xx, time-out); "regels": de groep die voor ons geldt. */
  soort: "alles" | "niets" | "regels";
  regels: Regel[];
  crawlDelayS: number | null;
  sitemaps: string[];
}

export const ALLES_TOEGESTAAN: RobotsRegels = { soort: "alles", regels: [], crawlDelayS: null, sitemaps: [] };
export const NIETS_TOEGESTAAN: RobotsRegels = { soort: "niets", regels: [], crawlDelayS: null, sitemaps: [] };

/** Leest robots.txt en geeft de groep voor `token` (anders `*`; zonder beide: alles toegestaan). */
export function parseRobots(tekst: string, token = SITE_AUDIT_TOKEN): RobotsRegels {
  const groepen: Array<{ agents: string[]; regels: Regel[]; delay: number | null }> = [];
  const sitemaps: string[] = [];
  let huidige: { agents: string[]; regels: Regel[]; delay: number | null } | null = null;
  let vorigeWasAgent = false;
  for (const ruw of tekst.split(/\r?\n/)) {
    const regel = ruw.replace(/#.*$/, "").trim();
    if (!regel) continue;
    const i = regel.indexOf(":");
    if (i < 0) continue;
    const sleutel = regel.slice(0, i).trim().toLowerCase();
    const waarde = regel.slice(i + 1).trim();
    if (sleutel === "user-agent") {
      if (!huidige || !vorigeWasAgent) {
        huidige = { agents: [], regels: [], delay: null };
        groepen.push(huidige);
      }
      huidige.agents.push(waarde.toLowerCase());
      vorigeWasAgent = true;
      continue;
    }
    vorigeWasAgent = false;
    if (sleutel === "sitemap") {
      if (/^https?:\/\//i.test(waarde)) sitemaps.push(waarde);
      continue;
    }
    if (!huidige) continue;
    if (sleutel === "allow" || sleutel === "disallow") {
      // "Disallow:" zonder pad betekent: niets verboden.
      if (waarde === "" ) continue;
      huidige.regels.push({ allow: sleutel === "allow", pad: waarde });
    } else if (sleutel === "crawl-delay") {
      const d = Number(waarde.replace(",", "."));
      if (Number.isFinite(d) && d >= 0) huidige.delay = d;
    }
  }
  const eigen = token.toLowerCase();
  const voorOns = groepen.filter((g) => g.agents.some((a) => a !== "*" && eigen.startsWith(a)));
  const gekozen = voorOns.length > 0 ? voorOns : groepen.filter((g) => g.agents.includes("*"));
  if (gekozen.length === 0) return { ...ALLES_TOEGESTAAN, sitemaps };
  // Meer groepen voor dezelfde naam: samenvoegen (RFC 9309, 2.2.1).
  return {
    soort: "regels",
    regels: gekozen.flatMap((g) => g.regels),
    crawlDelayS: gekozen.map((g) => g.delay).find((d) => d !== null) ?? null,
    sitemaps,
  };
}

function patroonNaarRegex(pad: string): RegExp {
  const einde = pad.endsWith("$");
  const kern = einde ? pad.slice(0, -1) : pad;
  const bron = kern.split("*").map((d) => d.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${bron}${einde ? "$" : ""}`);
}

/** Mag dit adres worden opgehaald onder deze regels? Elke navigatie gaat hier eerst langs. */
export function magOphalen(regels: RobotsRegels, url: string): boolean {
  if (regels.soort === "alles") return true;
  if (regels.soort === "niets") return false;
  let pad: string;
  try {
    const u = new URL(url);
    pad = `${u.pathname}${u.search}`;
  } catch {
    return false;
  }
  if (pad === "/robots.txt") return true;
  let beste: Regel | null = null;
  let besteLengte = -1;
  for (const r of regels.regels) {
    if (!patroonNaarRegex(r.pad).test(pad)) continue;
    const lengte = r.pad.length;
    if (lengte > besteLengte || (lengte === besteLengte && r.allow)) {
      beste = r;
      besteLengte = lengte;
    }
  }
  return beste ? beste.allow : true;
}

/** De regels uit een antwoord: 2xx de tekst, 4xx alles toegestaan, 5xx of geen antwoord alles verboden. */
export function robotsUitAntwoord(status: number | null, tekst: string): RobotsRegels {
  if (status === null || status >= 500) return NIETS_TOEGESTAAN;
  if (status >= 400) return ALLES_TOEGESTAAN;
  if (status >= 200 && status < 300) return parseRobots(tekst);
  return NIETS_TOEGESTAAN;
}

export type RobotsFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Haalt robots.txt van een origin. Volgt hoogstens drie doorverwijzingen, elk eerst langs veiligAdres; een
 * doorverwijzing naar een onveilig adres of een netwerkfout geeft NIETS_TOEGESTAAN.
 */
export async function haalRobots(origin: string, fetchFn: RobotsFetch = fetch, lookup?: Lookup): Promise<RobotsRegels> {
  let url = new URL("/robots.txt", origin).toString();
  for (let stap = 0; stap < 4; stap += 1) {
    const veilig = await veiligAdres(url, lookup);
    if (!veilig.ok) return NIETS_TOEGESTAAN;
    let res: Response;
    try {
      res = await fetchFn(url, { headers: { "User-Agent": SITE_AUDIT_UA }, redirect: "manual", signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS) });
    } catch {
      return NIETS_TOEGESTAAN;
    }
    if (res.status >= 300 && res.status < 400) {
      const naar = res.headers.get("location");
      if (!naar) return NIETS_TOEGESTAAN;
      url = new URL(naar, url).toString();
      continue;
    }
    const tekst = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 500_000) : "";
    return robotsUitAntwoord(res.status, tekst);
  }
  return NIETS_TOEGESTAAN;
}
