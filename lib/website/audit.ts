// De website-analyse van één klant: pagina's kiezen, renderen (desktop en mobiel), de vaste controles en, als de vlag
// aan staat, het beeldoordeel. Geen database en geen netwerk hier: de renderer en robots.txt komen als afhankelijkheid
// binnen (route: echt; tests en demo: nep).
//
// Volgorde en grenzen (docs/website-analyse.md):
//   - één verzoek tegelijk per site, minstens 1 s tussen pagina's (of de Crawl-delay, tot 5 s);
//   - een Crawl-delay boven 5 s: alleen de homepage;
//   - hoogstens MAX_PAGINAS pagina's van de klant, plus hoogstens drie concurrent-homepages (alleen desktop);
//   - een eigen tijdbudget: wat niet past, wordt niet gemeten en staat in `beperking`.

import { geregistreerdDomein } from "@/lib/kanaal-koppelen/domein";
import { isFeedProduct, vasteControles, type PaginaMeting, type WebsiteMeting } from "./controles";
import { MAX_PAGINAS, isCategorie, isCategorieAdres, isOverslaanPad, isProduct, kandidaatPdp, kandidaatPlp, lageDomeinDekking, normaliseerUrl, type Startkeuze } from "./paginakeuze";
import { MAX_CRAWL_DELAY_S, NIETS_TOEGESTAAN, type RobotsRegels } from "./robots";
import type { Renderer, RenderUitkomst } from "./renderer";
import {
  WEBSITE_AUDIT_VERSIE, WEBSITE_PUNTEN, type GemetenPagina, type KlantKenmerken, type PaginaFeiten, type PaginaType,
  type Viewport, type WebsiteAuditResultaat, type WebsiteOordeel, type WebsitePunt,
} from "./types";
import { MAX_CONCURRENTEN, vergelijkUsps, type ConcurrentMeting } from "./usp-vergelijk";

export const AUDIT_BUDGET_MS = 240_000;
/** Minder dan dit over: geen nieuwe navigatie meer. */
const MIN_PER_NAVIGATIE_MS = 25_000;

export interface AuditInvoer {
  datum: string;
  start: Startkeuze;
  concurrentUrls: readonly string[];
  kenmerken: KlantKenmerken;
  /** De titel van het duurste Shopping-product, om de PDP te kiezen. */
  duursteProduct: string | null;
}

/** Het beeldoordeel als stap (beeldoordeel.ts); zonder: "uit". */
export type BeeldStap = (meting: WebsiteMeting, schermen: Map<string, Buffer>, oordelen: Record<WebsitePunt, WebsiteOordeel>) =>
  Promise<{ oordelen: Record<WebsitePunt, WebsiteOordeel>; status: WebsiteAuditResultaat["beeldoordeel"] }>;

export interface AuditAfhankelijkheden {
  renderer: Renderer;
  haalRobots: (origin: string) => Promise<RobotsRegels>;
  wacht?: (ms: number) => Promise<void>;
  nu?: () => number;
  budgetMs?: number;
  /** Wanneer het budget begon (de route: vóór het starten van de browser); standaard nu. */
  startMs?: number;
  beeld?: BeeldStap | null;
}

export interface AuditUitkomst {
  resultaat: WebsiteAuditResultaat;
  /** Alleen in het geheugen (voor tests en het beeldoordeel); wordt niet opgeslagen. */
  meting: WebsiteMeting;
}

const standaardWacht = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** De tegels van meer pagina's als één lijst (eerst de PLP), voor de keuze van de PDP. */
function samengevoegdeTegels(feiten: readonly PaginaFeiten[]): PaginaFeiten {
  const links = feiten.flatMap((f) => f.tegels?.links ?? []);
  const eerste = feiten[0];
  return { ...eerste, tegels: { ...(eerste.tegels ?? { aantal: 0, metPrijs: 0, metAfbeelding: 0, eersteY: null, elementId: null }), links } };
}

/**
 * De feedgegevens van het product dat bij de GEMETEN productpagina hoort (een van de top 3 op kosten), zodat #5 de prijs
 * van de pagina tegen de feed van datzelfde product legt. Past geen enkel product, dan blijven de kenmerken zoals ze waren
 * (nummer 1; isFeedProduct in #5 vergelijkt dan niet).
 */
export function kenmerkenVoorPdp(k: KlantKenmerken, m: WebsiteMeting): KlantKenmerken {
  const pdp = m.paginas.find((p) => p.type === "pdp" && (p.feiten.desktop || p.feiten.mobiel));
  const f = pdp?.feiten.desktop ?? pdp?.feiten.mobiel;
  if (!f || !k.topProducten || k.topProducten.length === 0) return k;
  const p = k.topProducten.find((x) => isFeedProduct(x.titel, f));
  if (!p) return k;
  return { ...k, feedTitel: p.titel, feedId: p.id, feedPrijs: p.prijs, feedValuta: p.valuta, feedPrijsProbleem: p.prijsProbleem };
}

/** Een oordeel "Niet beoordeeld" voor alle acht punten, met dezelfde reden. */
export function allesNietBeoordeeld(reden: string): Record<WebsitePunt, WebsiteOordeel> {
  return Object.fromEntries(WEBSITE_PUNTEN.map((p) => [p, { punt: p, score: "niet_beoordeeld", toelichting: reden, bewijs: [] }])) as unknown as Record<WebsitePunt, WebsiteOordeel>;
}

export async function voerWebsiteAuditUit(invoer: AuditInvoer, dep: AuditAfhankelijkheden): Promise<AuditUitkomst> {
  const nu = dep.nu ?? Date.now;
  const wacht = dep.wacht ?? standaardWacht;
  const begin = dep.startMs ?? nu();
  const budget = dep.budgetMs ?? AUDIT_BUDGET_MS;
  const resterend = () => budget - (nu() - begin);
  const leeg: WebsiteMeting = { paginas: [] };
  const { start, kenmerken } = invoer;
  if (!start.homepage || !start.hoofddomein) {
    return {
      resultaat: {
        versie: WEBSITE_AUDIT_VERSIE, datum: invoer.datum, hoofddomein: null, paginas: [], concurrenten: [],
        oordelen: allesNietBeoordeeld(`Niet beoordeeld: geen website om te meten (${start.reden ?? "geen hoofddomein"}).`), beeldoordeel: "uit", beperking: null,
        ...(start.kandidaten && start.kandidaten.length > 0 ? { kandidaatDomeinen: start.kandidaten.slice(0, 5).map((k) => ({ domein: k.domein, aandeel: Math.round(k.aandeel * 1000) / 1000 })) } : {}),
      },
      meting: leeg,
    };
  }

  const robotsCache = new Map<string, Promise<RobotsRegels>>();
  const robotsVoor = (url: string) => {
    const origin = new URL(url).origin;
    let p = robotsCache.get(origin);
    if (!p) {
      p = dep.haalRobots(origin).catch(() => NIETS_TOEGESTAAN);
      robotsCache.set(origin, p);
    }
    return p;
  };
  const beeldAan = !!dep.beeld;
  const schermen = new Map<string, Buffer>();
  const beperkingen: string[] = [];
  const dekkingZin = lageDomeinDekking(start);
  if (dekkingZin) beperkingen.push(dekkingZin);
  let eerste = true;

  const homeRobots = await robotsVoor(start.homepage);
  const crawl = homeRobots.crawlDelayS ?? 1;
  // De pauze vóór een pagina volgt de Crawl-delay van DIE site (een concurrent heeft zijn eigen robots.txt).
  const tussenVoor = (r: RobotsRegels) => Math.max(1, Math.min(MAX_CRAWL_DELAY_S, r.crawlDelayS ?? 1)) * 1000;
  const alleenHome = crawl > MAX_CRAWL_DELAY_S;
  if (alleenHome) beperkingen.push(`robots.txt vraagt ${crawl} s tussen verzoeken: alleen de homepage gemeten`);

  async function renderPagina(url: string, type: PaginaType, domein: string, viewports: Viewport[]): Promise<PaginaMeting | null> {
    const meting: PaginaMeting = { url, type, feiten: {}, redenen: {}, details: {} };
    const robots = await robotsVoor(url);
    for (const vp of viewports) {
      if (resterend() < MIN_PER_NAVIGATIE_MS) {
        beperkingen.push(`tijdbudget op: ${url} (${vp}) niet gemeten`);
        meting.redenen[vp] = "time_out";
        meting.details![vp] = { httpStatus: null, detail: "tijdbudget van de meting op" };
        continue;
      }
      if (!eerste) await wacht(tussenVoor(robots));
      eerste = false;
      // Een renderer die gooit (een gecrashte browser) is voor deze pagina "renderer_onbeschikbaar", geen 500 voor de run.
      const u: RenderUitkomst = await dep.renderer.render({
        url, viewport: vp, toegestaanDomein: domein, robots, robotsVoor: (origin) => robotsVoor(origin), schermafbeelding: beeldAan && type !== "concurrent",
        deadlineMs: Math.min(30_000, resterend() - 5_000),
        ...(kenmerken.markt?.locale ? { locale: kenmerken.markt.locale } : {}),
      }).catch((e: unknown): RenderUitkomst => ({ status: "niet_leesbaar", url, viewport: vp, reden: "renderer_onbeschikbaar", detail: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160) }));
      if (u.status === "gerenderd") {
        meting.feiten[vp] = u.feiten;
        if (u.schermafbeelding) schermen.set(`${url}|${vp}`, u.schermafbeelding);
      } else {
        meting.redenen[vp] = u.reden;
        meting.details![vp] = { httpStatus: u.httpStatus ?? null, detail: u.detail };
      }
    }
    return meting;
  }

  const paginas: PaginaMeting[] = [];
  const gehad = new Set<string>();
  const voegToe = (p: PaginaMeting | null) => { if (p) { paginas.push(p); gehad.add(normaliseerUrl(p.url) ?? p.url); } };
  const beide: Viewport[] = ["desktop", "mobiel"];

  voegToe(await renderPagina(start.homepage, "home", start.hoofddomein, beide));
  if (!alleenHome) {
    for (const lp of start.landingspaginas) {
      if (paginas.length >= MAX_PAGINAS || gehad.has(lp) || isOverslaanPad(lp)) continue;
      const m = await renderPagina(lp, "lp", start.hoofddomein, beide);
      const f = m?.feiten.desktop ?? m?.feiten.mobiel;
      // Het type volgt de feiten. Alleen een pagina die NIET laadde, krijgt zijn type van het adres (een categorieadres,
      // /collections/ of /category/), zodat #6 dan de laadreden geeft en niet "geen categoriepagina gevonden". Een geladen
      // pagina moet net als een kandidaat uit de navigatie isCategorie halen (review 17 december 2026: anders viel een
      // geladen collectiepagina zonder herkende tegels buiten #2-#5 en #8 en blokkeerde hij de zoektocht via de navigatie).
      if (m && f) m.type = isProduct(f) ? "pdp" : isCategorie(f) ? "plp" : "lp";
      else if (m && isCategorieAdres(lp)) m.type = "plp";
      voegToe(m);
    }
    const homeF = paginas[0]?.feiten.desktop ?? paginas[0]?.feiten.mobiel;
    if (kenmerken.webshop && !paginas.some((p) => p.type === "plp" && (p.feiten.desktop || p.feiten.mobiel)) && homeF && paginas.length < MAX_PAGINAS) {
      const kandidaat = kandidaatPlp(homeF, start.hoofddomein, gehad);
      if (kandidaat) {
        const m = await renderPagina(kandidaat, "plp", start.hoofddomein, beide);
        const f = m?.feiten.desktop ?? m?.feiten.mobiel;
        if (m && (!f || isCategorie(f))) voegToe(m);
        else gehad.add(kandidaat);
      }
    }
    // De PDP: de tegel die het best past bij een van de producten met de meeste kosten (jury 18 december 2026: gemeten werd
    // een fles van een paar euro kosten, omdat de tegel met twee gedeelde woorden met nummer 1 won). Tegels van de PLP en
    // van de homepage tellen allebei.
    const plp = paginas.find((p) => p.type === "plp" && (p.feiten.desktop || p.feiten.mobiel));
    const metTegels = [plp, paginas[0]].map((p) => p?.feiten.desktop ?? p?.feiten.mobiel).filter((f): f is PaginaFeiten => !!f?.tegels?.links.length);
    if (kenmerken.webshop && !paginas.some((p) => p.type === "pdp") && metTegels.length > 0 && paginas.length < MAX_PAGINAS) {
      const titels = (kenmerken.topProducten ?? []).map((p) => p.titel).filter(Boolean);
      const kandidaat = kandidaatPdp(samengevoegdeTegels(metTegels), start.hoofddomein, titels.length > 0 ? titels : invoer.duursteProduct);
      if (kandidaat && !gehad.has(kandidaat)) voegToe(await renderPagina(kandidaat, "pdp", start.hoofddomein, beide));
    }
  }

  const concurrenten: ConcurrentMeting[] = [];
  const concurrentPaginas: PaginaMeting[] = [];
  for (const ruw of invoer.concurrentUrls.slice(0, MAX_CONCURRENTEN)) {
    const url = normaliseerUrl(/^https?:\/\//i.test(ruw) ? ruw : `https://${ruw}`);
    const domein = url ? geregistreerdDomein(url) : null;
    if (!url || !domein) {
      concurrenten.push({ url: ruw, feiten: null, reden: "onveilig_adres" });
      continue;
    }
    if (domein === start.hoofddomein) {
      concurrenten.push({ url: ruw, feiten: null, reden: "eigen_domein" });
      continue;
    }
    const m = await renderPagina(url, "concurrent", domein, ["desktop"]);
    if (m) concurrentPaginas.push(m);
    concurrenten.push({ url, feiten: m?.feiten.desktop ?? null, reden: m?.redenen.desktop ?? null });
  }

  const meting: WebsiteMeting = { paginas };
  const vast = vasteControles(meting, kenmerkenVoorPdp(kenmerken, meting));
  const klantFeiten = paginas.filter((p) => p.type !== "plp").map((p) => p.feiten.desktop).filter((f): f is PaginaFeiten => !!f);
  let oordelen: Record<WebsitePunt, WebsiteOordeel> = { ...vast, 7: vergelijkUsps({ klant: klantFeiten, concurrenten, usps: vast[8] }) };
  let beeldoordeel: WebsiteAuditResultaat["beeldoordeel"] = "uit";
  if (dep.beeld) {
    try {
      const b = await dep.beeld(meting, schermen, oordelen);
      oordelen = b.oordelen;
      beeldoordeel = b.status;
    } catch {
      beeldoordeel = "mislukt";
    }
  }
  schermen.clear();

  const gemeten = (p: PaginaMeting): GemetenPagina[] =>
    (["desktop", "mobiel"] as Viewport[]).filter((vp) => p.feiten[vp] || p.redenen[vp]).map((vp) => p.feiten[vp]
      ? { url: p.url, type: p.type, viewport: vp, status: "gerenderd", eindUrl: p.feiten[vp]!.eindUrl }
      : {
        url: p.url, type: p.type, viewport: vp, status: "niet_leesbaar", reden: p.redenen[vp],
        ...(p.details?.[vp] ? { httpStatus: p.details[vp]!.httpStatus, detail: p.details[vp]!.detail.slice(0, 160) } : {}),
      });
  return {
    resultaat: {
      versie: WEBSITE_AUDIT_VERSIE,
      datum: invoer.datum,
      hoofddomein: start.hoofddomein,
      paginas: paginas.flatMap(gemeten),
      concurrenten: concurrentPaginas.flatMap(gemeten),
      oordelen,
      beeldoordeel,
      beperking: beperkingen.length > 0 ? [...new Set(beperkingen)].join("; ") : null,
      ...(start.domeinDekking ? { domeinDekking: start.domeinDekking } : {}),
    },
    meting,
  };
}
