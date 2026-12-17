// De HTML van één openbare pagina ophalen zonder browser (de landingspagina-audit), met dezelfde regels als de
// website-analyse: veiligAdres vóór elk verzoek (geen intern adres; de eindadressen zet het bureau zelf), robots.txt
// van de origin van ELK adres (ook na een doorverwijzing naar www of een subdomein), de herkenbare User-Agent
// (privacybeleid 2.2). Doorverwijzingen volgen we zelf, hoogstens vier, en alleen binnen hetzelfde registreerbare
// domein: http naar https en het kale domein naar www gaan gewoon door (review 17 december 2026: een eis op dezelfde
// origin gaf daar null en dus geen beoordeling), een sprong naar een ander domein niet.

import { geregistreerdDomein } from "@/lib/kanaal-koppelen/domein";
import { haalRobots, magOphalen, SITE_AUDIT_UA, type RobotsRegels } from "./robots";
import { veiligAdres, type AdresOordeel } from "./veilig-adres";

export const PAGINA_FETCH_TIMEOUT_MS = 10_000;
const MAX_DOORVERWIJZINGEN = 4;

export interface PaginaOphalenAfh {
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  robots?: (origin: string) => Promise<RobotsRegels>;
  adres?: (url: string) => Promise<AdresOordeel>;
  timeoutMs?: number;
}

export async function haalPaginaHtml(url: string, afh: PaginaOphalenAfh = {}): Promise<string | null> {
  const fetchFn = afh.fetchFn ?? fetch;
  const robotsVan = afh.robots ?? ((o: string) => haalRobots(o));
  const adresToets = afh.adres ?? ((u: string) => veiligAdres(u));
  const robotsCache = new Map<string, Promise<RobotsRegels>>();
  const robotsVoor = (adres: string) => {
    const origin = new URL(adres).origin;
    let p = robotsCache.get(origin);
    if (!p) {
      p = robotsVan(origin);
      robotsCache.set(origin, p);
    }
    return p;
  };
  try {
    const domein = geregistreerdDomein(url);
    if (!domein) return null;
    let adres = url;
    for (let stap = 0; stap <= MAX_DOORVERWIJZINGEN; stap += 1) {
      if (geregistreerdDomein(adres) !== domein) return null;
      if (!(await adresToets(adres)).ok) return null;
      if (!magOphalen(await robotsVoor(adres), adres)) return null;
      const response = await fetchFn(adres, {
        headers: { "User-Agent": SITE_AUDIT_UA },
        redirect: "manual",
        signal: AbortSignal.timeout(afh.timeoutMs ?? PAGINA_FETCH_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const naar = response.headers.get("location");
        if (!naar) return null;
        adres = new URL(naar, adres).toString();
        continue;
      }
      if (!response.ok) return null;
      return await response.text();
    }
    return null;
  } catch {
    return null;
  }
}
