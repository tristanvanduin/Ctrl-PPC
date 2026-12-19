// De echte renderer: Chromium via playwright-core. Dit is het ENIGE bestand dat een browser start (de juridische
// test G17 houdt dat vast).
//
// Op Vercel (process.env.VERCEL) komt Chromium uit @sparticuz/chromium (uitgepakt in /tmp, één keer per instantie);
// next.config.ts neemt de .br-bestanden alleen mee in de functie van /api/analysis/website-audit. Lokaal:
// CHROMIUM, anders /opt/pw-browsers/chromium (zoals scripts/rookproef.mjs).
//
// Wat de browser doet en laat (privacybeleid 2.2):
//   - eigen herkenbare User-Agent (SITE_AUDIT_UA), geen downloads, geen service workers;
//   - elk verzoek eerst langs veiligAdres (geen intern adres), bekende trackers tegengehouden (isTracker in signalen.ts),
//     zodat de meting bij die diensten geen bezoek of event in de analytics van de klant zet;
//   - een documentnavigatie alleen binnen het toegestane domein en alleen als robots.txt het toestaat; een verzoek
//     anders dan GET of HEAD alleen naar dat domein en nooit als navigatie (geen formulier verstuurd);
//   - niet klikken, ook de cookiebanner niet, niets invullen, niet inloggen, niets in een winkelwagen;
//   - de schermafbeelding (alleen als het beeldoordeel erom vraagt) blijft in het geheugen.

import { geregistreerdDomein } from "@/lib/kanaal-koppelen/domein";
import { extractieConfig, extractieExpressie, alsPaginaFeiten, type ExtractieConfig } from "./extractie-dom";
import { magOphalen, NIETS_TOEGESTAAN, SITE_AUDIT_UA } from "./robots";
import { acceptLanguage, isTracker } from "./signalen";
import { VIEWPORTS } from "./types";
import { veiligAdres, type AdresOordeel } from "./veilig-adres";
import type { Renderer, RenderUitkomst, RenderVerzoek } from "./renderer";
import type { NietLeesbaarReden } from "./types";

/** Zonder markt (geen valuta of landextensie bekend): Nederlands, zoals vóór 18 december 2026. */
const STANDAARD_LOCALE = "nl-NL";
const NAVIGATIE_MAX_MS = 20_000;
/** Hoogstens zo lang voor het sluiten van een context: een vastgelopen pagina mag de run niet ophouden. */
const SLUITEN_MAX_MS = 3_000;

/**
 * Een stap in de pagina (evaluate, content, title, screenshot) met een eigen grens: Playwright heeft daar geen time-out,
 * en een pagina met een eindeloze JS-lus hield anders de hele run (en de maxDuration van de functie) vast.
 */
export function binnenTijd<T>(p: Promise<T>, ms: number, wat: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const grens = new Promise<never>((_, weiger) => { timer = setTimeout(() => weiger(new Error(`timeout: ${wat} duurde langer dan ${Math.round(ms)} ms`)), Math.max(500, ms)); });
  return Promise.race([p, grens]).finally(() => clearTimeout(timer));
}
const NETWERKRUST_MAX_MS = 3_000;
const MIN_TEKST = 200;

export interface PlaywrightOpties {
  executablePath?: string;
  /** Voor de browsercontrole met nep-pagina's: vervangt de DNS-toets. Productie gebruikt veiligAdres. */
  adresControle?: (url: string) => Promise<AdresOordeel>;
  /** Voor de browsercontrole: een antwoord in plaats van het netwerk (page.route op een nep-domein). */
  onderschep?: (url: string) => { status: number; contentType?: string; body: string; headers?: Record<string, string> } | null;
  /** Alleen voor de zelftest van de browsercontrole: een detector bewust kapot maken. */
  configAanpassen?: (cfg: ExtractieConfig) => ExtractieConfig;
}

function zelfdeDomein(url: string, domein: string): boolean {
  return geregistreerdDomein(url) === domein;
}

async function chromiumPad(opties: PlaywrightOpties): Promise<{ executablePath: string; args: string[] }> {
  if (opties.executablePath) return { executablePath: opties.executablePath, args: [] };
  if (process.env.VERCEL) {
    const mod = await import("@sparticuz/chromium");
    const Sparticuz = mod.default;
    return { executablePath: await Sparticuz.executablePath(), args: Sparticuz.args };
  }
  return { executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium", args: [] };
}

/**
 * Onder zoveel tekens zichtbare tekst telt een formulier-captcha als blokkade. Een gewone pagina met een captcha in een
 * formulier (nieuwsbrief, contact) heeft er ruim meer; een captcha-wachtpagina bijna niets.
 */
export const WEINIG_TEKST = 2000;

/**
 * Een captcha die je ZIET: een widget-element (class g-recaptcha of h-captcha, niet het verborgen veld
 * g-recaptcha-response) of het iframe van de uitdaging (reCAPTCHA anchor/bframe, niet de onzichtbare variant; hCaptcha).
 * Shopify zet in captcha-bootstrap op elke pagina de tekenreeksen 'g-recaptcha-response' en 'h-captcha-response'
 * (review 17 december 2026: een gewone collectiepagina met 1.296 tekens zichtbare tekst op mobiel werd zo een
 * "botblokkade"); die tellen nooit.
 */
const CAPTCHA_WIDGET = /class=["'][^"']*(?<![\w-])(?:g-recaptcha|h-captcha)(?![\w-])[^"']*["']|<iframe[^>]*\ssrc=["'](?:https?:)?\/\/[^"']*(?:recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)(?![^"']*size=invisible)|hcaptcha\.com\/captcha)/i;
/** Zo weinig zichtbare tekst en het woord captcha: een wachtpagina, ook zonder herkend widget. */
const CAPTCHA_WACHTPAGINA_TEKST = 500;

/** Echte uitdagingen: deze staan alleen op een wacht- of blokkadepagina en tellen altijd. */
const UITDAGING_HTML = /cf_chl_|cf-challenge|challenge-platform\/(?!scripts\/jsd)|captcha-delivery|px-captcha/i;
const UITDAGING_TITEL = /just a moment|attention required|access denied|checking your browser|are you a robot|ben je een robot/i;

/** Herkent een uitdagings- of captchapagina (Cloudflare, DataDome, PerimeterX, een captcha zonder inhoud). */
export function lijktBotBlokkade(titel: string, tekst: string, html: string): boolean {
  const begin = html.slice(0, 200_000);
  if (UITDAGING_TITEL.test(titel) || UITDAGING_HTML.test(begin)) return true;
  // Formulierbeveiliging, sensorscripts (PerimeterX, het detectiescript van Cloudflare) en de tekenreeksen van Shopify
  // staan ook op gewone pagina's en tellen nooit; een zichtbare captcha alleen bij weinig zichtbare tekst (innerText van
  // DEZE viewport: een ingeklapt menu telt daar niet mee).
  const lengte = tekst.replace(/\s+/g, " ").trim().length;
  if (lengte < WEINIG_TEKST && CAPTCHA_WIDGET.test(begin)) return true;
  return lengte < CAPTCHA_WACHTPAGINA_TEKST && /captcha/i.test(tekst);
}

/**
 * Wat een geladen pagina met dit antwoord is: null als hij leesbaar kan zijn, anders de reden. Een 403 of 429 zonder
 * herkende uitdaging is "geweigerd" met de status (de oorzaak is niet vastgesteld), niet "botblokkade".
 */
export function beoordeelAntwoord(status: number | null, titel: string, tekst: string, html: string): { reden: NietLeesbaarReden; detail: string } | null {
  if (lijktBotBlokkade(titel, tekst, html)) return { reden: "bot_blokkade", detail: `status ${status ?? "?"}, titel "${titel.slice(0, 60)}"` };
  if (status === 403 || status === 429) return { reden: "geweigerd", detail: `status ${status}, geen uitdaging herkend` };
  if (status !== null && status >= 400) return { reden: "http_fout", detail: `status ${status}` };
  return null;
}

/**
 * De reden bij een navigatie die gooide (Playwright gooit niet op een 4xx of 5xx). "netwerk" ALLEEN bij een netwerkfout
 * van Chromium zonder antwoord (net::ERR_*: DNS, verbinding, proxy, een verzoek dat de route afbrak). Een navigatie die
 * door een andere navigatie werd onderbroken (een doorverwijzing of script van de site, of de foutpagina van een
 * afgebroken stap) had wel een antwoord: "navigatie_onderbroken" (review 17 december 2026: die heette "netwerk", met de
 * zin "zegt niets over de site" en de belofte van een nieuwe poging). Iets anders (de browser of de pagina gesloten, een
 * protocolfout) ligt bij het platform.
 */
export function redenBijNavigatiefout(melding: string): "time_out" | "netwerk" | "navigatie_onderbroken" | "renderer_onbeschikbaar" {
  if (/interrupted by another navigation/i.test(melding)) return "navigatie_onderbroken";
  if (/net::ERR_/i.test(melding)) return "netwerk";
  if (/timeout/i.test(melding)) return "time_out";
  return "renderer_onbeschikbaar";
}

/** Een fout NA het laden (evaluate, content): een time-out, een netwerkfout, of de browser van het platform. */
export function redenBijPaginafout(melding: string): "time_out" | "netwerk" | "renderer_onbeschikbaar" {
  if (/timeout/i.test(melding)) return "time_out";
  if (/net::ERR_/i.test(melding)) return "netwerk";
  return "renderer_onbeschikbaar";
}

export async function startPlaywrightRenderer(opties: PlaywrightOpties = {}): Promise<Renderer> {
  const { chromium } = await import("playwright-core");
  const { executablePath, args } = await chromiumPad(opties);
  const browser = await chromium.launch({ executablePath, args, headless: true });
  const adresCache = new Map<string, Promise<AdresOordeel>>();
  const adresToets = (url: string): Promise<AdresOordeel> => {
    if (url.startsWith("data:") || url.startsWith("blob:")) return Promise.resolve({ ok: true });
    let sleutel = url;
    try { sleutel = new URL(url).origin; } catch { /* onleesbaar: per adres */ }
    let p = adresCache.get(sleutel);
    if (!p) {
      p = (opties.adresControle ?? ((u: string) => veiligAdres(u)))(url);
      adresCache.set(sleutel, p);
    }
    return p;
  };

  async function render(v: RenderVerzoek): Promise<RenderUitkomst> {
    const begin = Date.now();
    const niet = (reden: NietLeesbaarReden, detail: string, httpStatus: number | null = null): RenderUitkomst =>
      ({ status: "niet_leesbaar", url: v.url, viewport: v.viewport, reden, detail, httpStatus });
    const vooraf = await adresToets(v.url);
    if (!vooraf.ok) return niet("onveilig_adres", vooraf.reden);
    if (!zelfdeDomein(v.url, v.toegestaanDomein)) return niet("buiten_domein", `niet op ${v.toegestaanDomein}`);

    const vp = VIEWPORTS[v.viewport];
    // newContext kan gooien als de browser gecrasht is (Chromium draait op Vercel met --single-process, en na het sluiten
    // van een context gaat dat soms mis): dan is deze pagina "renderer_onbeschikbaar", geen ongevangen fout en geen 500.
    let context: Awaited<ReturnType<typeof browser.newContext>>;
    try {
      context = await binnenTijd(browser.newContext({
        viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: 1,
        userAgent: SITE_AUDIT_UA, acceptDownloads: false, serviceWorkers: "block", locale: v.locale ?? STANDAARD_LOCALE, javaScriptEnabled: true,
        // De markt van het account (jury 18 december 2026): met nl-NL toonde een Australische winkel een prijs in een andere
        // valuta. De winkel kan het land ook op het IP-adres kiezen; #5 vergelijkt daarom alleen een bedrag dat bij de offer past.
        extraHTTPHeaders: { "Accept-Language": acceptLanguage(v.locale ?? STANDAARD_LOCALE) },
      }), 10_000, "context openen");
    } catch (e) {
      return niet("renderer_onbeschikbaar", (e instanceof Error ? e.message : String(e)).slice(0, 160));
    }
    // robots.txt hoort bij de ORIGIN: na een doorverwijzing naar www of een subdomein gelden de regels van die origin
    // (review 17 december 2026), niet die van het oorspronkelijke adres.
    const beginOrigin = new URL(v.url).origin;
    const robotsVan = async (u: string) => {
      const origin = new URL(u).origin;
      if (origin === beginOrigin) return v.robots;
      return v.robotsVoor ? v.robotsVoor(origin).catch(() => NIETS_TOEGESTAAN) : NIETS_TOEGESTAAN;
    };
    let huidigeRobots = v.robots;
    const stapTijd = () => Math.max(1000, v.deadlineMs - (Date.now() - begin) - 500);
    let buitenDomein: string | null = null;
    let robotsGeweigerd: string | null = null;
    let onveilig: string | null = null;
    let doorverwijzing: string | null = null;
    try {
      let page = await context.newPage();
      // Elk verzoek gaat hierlangs. Doorverwijzingen volgt NIET de browser (die zou een tweede stap niet meer langs deze
      // route sturen, en dus niet langs veiligAdres): het platform haalt elke stap zelf op (route.fetch, maxRedirects 0)
      // en toetst het volgende adres. Een doorverwijzing van de hoofdpagina wordt een nieuwe navigatie (de lus hieronder),
      // met domein, veiligAdres en robots.txt opnieuw.
      // Elke stap van de handler is afgevangen: een route.fulfill of route.abort nadat de pagina of de context al dicht
      // is ("Fetch response has been disposed", "Route is already handled") gooide anders een ONGEVANGEN fout, en die
      // stopt het hele Node-proces (review 17 december 2026, lokaal nagespeeld).
      await context.route("**/*", (route) => behandel(route).catch(() => undefined));
      async function behandel(route: Parameters<Parameters<typeof context.route>[1]>[0]): Promise<void> {
        const req = route.request();
        const url = req.url();
        if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
        if (isTracker(url)) return route.abort("blockedbyclient");
        const soort = req.resourceType();
        if (soort === "media" || soort === "font" || soort === "websocket" || soort === "eventsource") return route.abort("blockedbyclient");
        let hoofdNavigatie = false;
        try { hoofdNavigatie = req.isNavigationRequest() && req.frame() === page.mainFrame(); } catch { hoofdNavigatie = false; }
        const toets = await adresToets(url);
        if (!toets.ok) {
          if (hoofdNavigatie) onveilig = toets.reden;
          return route.abort("blockedbyclient");
        }
        const methode = req.method();
        if (methode !== "GET" && methode !== "HEAD" && (req.isNavigationRequest() || !zelfdeDomein(url, v.toegestaanDomein))) {
          return route.abort("blockedbyclient");
        }
        if (hoofdNavigatie) {
          if (!zelfdeDomein(url, v.toegestaanDomein)) { buitenDomein = url; return route.abort("blockedbyclient"); }
          if (!magOphalen(huidigeRobots, url)) { robotsGeweigerd = url; return route.abort("blockedbyclient"); }
        }
        try {
          let huidig = url;
          for (let stap = 0; stap < 5; stap += 1) {
            const nep = opties.onderschep?.(huidig);
            const echt = nep ? null : await route.fetch({ url: huidig, maxRedirects: 0 });
            const status = nep ? nep.status : echt!.status();
            const kop = nep ? (nep.headers ?? {}) : echt!.headers();
            const naar = kop.location ?? kop.Location;
            if (status >= 300 && status < 400 && naar) {
              const volgende = new URL(naar, huidig).toString();
              if (hoofdNavigatie) { doorverwijzing = volgende; return route.abort("blockedbyclient"); }
              if (isTracker(volgende) || !(await adresToets(volgende)).ok) return route.abort("blockedbyclient");
              huidig = volgende;
              continue;
            }
            if (nep) return await route.fulfill({ status: nep.status, contentType: nep.contentType ?? "text/html; charset=utf-8", body: nep.body, headers: nep.headers });
            return await route.fulfill({ response: echt! });
          }
          return route.abort("blockedbyclient");
        } catch {
          return await route.abort("failed");
        }
      }

      const resterend = () => v.deadlineMs - (Date.now() - begin);
      let doel = v.url;
      let status: number | null = null;
      for (let stap = 0; ; stap += 1) {
        if (stap >= 5) return niet("http_fout", "te veel doorverwijzingen");
        if (resterend() < 2000) return niet("time_out", "geen tijd meer in het budget");
        const toets = await adresToets(doel);
        if (!toets.ok) return niet("onveilig_adres", toets.reden);
        if (!zelfdeDomein(doel, v.toegestaanDomein)) return niet("buiten_domein", doel);
        // robots.txt vóór elke navigatie (ook in de route hierboven), van de origin van dit adres.
        huidigeRobots = await robotsVan(doel);
        if (!magOphalen(huidigeRobots, doel)) return niet("robots", doel);
        doorverwijzing = null;
        try {
          const antwoord = await page.goto(doel, { waitUntil: "load", timeout: Math.min(NAVIGATIE_MAX_MS, resterend()) });
          status = antwoord?.status() ?? null;
        } catch (e) {
          if (doorverwijzing) {
            // De afgebroken navigatie laat Chromium een foutpagina (chrome-error://chromewebdata/) committen, en die
            // onderbrak de volgende goto op DEZE pagina ("interrupted by another navigation"; review 17 december 2026: zo
            // faalde elke doorverwijzing naar www als "netwerk"). Daarom elke stap op een verse pagina.
            doel = doorverwijzing;
            await binnenTijd(page.close(), SLUITEN_MAX_MS, "pagina sluiten").catch(() => undefined);
            page = await context.newPage();
            continue;
          }
          if (onveilig) return niet("onveilig_adres", onveilig);
          if (buitenDomein) return niet("buiten_domein", buitenDomein);
          if (robotsGeweigerd) return niet("robots", robotsGeweigerd);
          const msg = e instanceof Error ? e.message : String(e);
          return niet(redenBijNavigatiefout(msg), msg.slice(0, 160));
        }
        break;
      }
      if (onveilig) return niet("onveilig_adres", onveilig);
      if (buitenDomein) return niet("buiten_domein", buitenDomein);
      if (robotsGeweigerd) return niet("robots", robotsGeweigerd);
      const eind = page.url();
      if (!zelfdeDomein(eind, v.toegestaanDomein)) return niet("buiten_domein", eind);
      if (!magOphalen(await robotsVan(eind), eind)) return niet("robots", eind);
      await page.waitForLoadState("networkidle", { timeout: Math.max(0, Math.min(NETWERKRUST_MAX_MS, resterend() - 1000)) }).catch(() => undefined);

      const titel = await binnenTijd(page.title(), stapTijd(), "titel").catch(() => "");
      const html = await binnenTijd(page.content(), stapTijd(), "html").catch(() => "");
      const zichtbareTekst = await binnenTijd(page.evaluate("document.body ? document.body.innerText : ''"), stapTijd(), "tekst").catch(() => "") as string;
      const antwoord = beoordeelAntwoord(status, titel, zichtbareTekst, html);
      if (antwoord) return niet(antwoord.reden, antwoord.detail, status);
      if (zichtbareTekst.replace(/\s+/g, " ").trim().length < MIN_TEKST) return niet("geen_inhoud", `${zichtbareTekst.trim().length} tekens zichtbare tekst`);

      const cfg = extractieConfig(v.viewport, v.url);
      const ruw = await binnenTijd(page.evaluate(extractieExpressie(opties.configAanpassen ? opties.configAanpassen(cfg) : cfg)), stapTijd(), "extractie");
      const feiten = alsPaginaFeiten(ruw);
      if (!feiten) return niet("geen_inhoud", "extractie gaf geen bruikbaar resultaat");
      const schermafbeelding = v.schermafbeelding ? await binnenTijd(page.screenshot({ type: "jpeg", quality: 70, timeout: stapTijd() }), stapTijd(), "schermafbeelding").catch(() => undefined) : undefined;
      return { status: "gerenderd", url: v.url, eindUrl: eind, viewport: v.viewport, feiten, ...(schermafbeelding ? { schermafbeelding } : {}), duurMs: Date.now() - begin };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return niet(redenBijPaginafout(msg), msg.slice(0, 160));
    } finally {
      await binnenTijd(context.close(), SLUITEN_MAX_MS, "context sluiten").catch(() => undefined);
    }
  }

  return {
    render,
    async sluit() {
      await browser.close().catch(() => undefined);
    },
  };
}
