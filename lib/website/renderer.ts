// De renderer: opent een openbare pagina in een headless browser en geeft de PaginaFeiten (types.ts), of de reden
// waarom de pagina niet leesbaar was. Zonder browser (pakket ontbreekt, starten mislukt) geeft hij voor elke
// pagina "renderer_onbeschikbaar": een punt dat erop rust is dan "Niet beoordeeld", nooit "Goed", en er is geen
// oordeel op alleen de tekst.
//
// De echte renderer staat in renderer-playwright.ts en wordt alleen met `await import(...)` geladen, zodat geen
// andere route Chromium in zijn bundel krijgt. De browser draait in Vercel zelf, geen externe renderdienst: zo voorgelegd
// op 17 december 2026 en beantwoord met "Akkoord op de rest denk ik"; nog ter uitdrukkelijke bevestiging door de eigenaar
// (zie docs/website-analyse.md, open punten).

import type { RobotsRegels } from "./robots";
import type { NietLeesbaarReden, PaginaFeiten, Viewport } from "./types";

export interface RenderVerzoek {
  url: string;
  viewport: Viewport;
  /** Het registreerbare domein waarop de pagina moet blijven (redirects erbuiten: buiten_domein). */
  toegestaanDomein: string;
  /** De regels uit robots.txt van de origin van `url`; de renderer toetst ze vóór de navigatie en op het eindadres. */
  robots: RobotsRegels;
  /** robots.txt van een andere origin (na een doorverwijzing naar www of een subdomein). Zonder: die origin is dicht. */
  robotsVoor?: (origin: string) => Promise<RobotsRegels>;
  /** Alleen voor het beeldoordeel; de afbeelding blijft in het geheugen en wordt nooit opgeslagen. */
  schermafbeelding: boolean;
  deadlineMs: number;
  /** De taal en het land waarmee de browser de site opent (locale en Accept-Language); zonder: nl-NL. */
  locale?: string;
}

export type RenderUitkomst =
  | { status: "gerenderd"; url: string; eindUrl: string; viewport: Viewport; feiten: PaginaFeiten; schermafbeelding?: Buffer; duurMs: number }
  | { status: "niet_leesbaar"; url: string; viewport: Viewport; reden: NietLeesbaarReden; detail: string; httpStatus?: number | null };

export interface Renderer {
  render(v: RenderVerzoek): Promise<RenderUitkomst>;
  sluit(): Promise<void>;
}

/** Een renderer die niets kan: elke pagina is renderer_onbeschikbaar, met de reden. */
export function onbeschikbareRenderer(detail: string): Renderer {
  return {
    async render(v) {
      return { status: "niet_leesbaar", url: v.url, viewport: v.viewport, reden: "renderer_onbeschikbaar", detail };
    },
    async sluit() {},
  };
}

/**
 * Start de echte renderer (Chromium via playwright-core). Lukt dat niet, dan een renderer die alles
 * `renderer_onbeschikbaar` geeft; de reden staat in `detail` en in de log van de aanroeper.
 */
export async function maakRenderer(): Promise<Renderer> {
  try {
    const { startPlaywrightRenderer } = await import("./renderer-playwright");
    return await startPlaywrightRenderer();
  } catch (e) {
    const detail = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200);
    return onbeschikbareRenderer(detail);
  }
}

/**
 * Een renderer voor tests en de demo: per adres (exact, of met "*" als laatste teken een voorvoegsel) vaste feiten
 * of een reden. Een adres zonder vermelding is time_out. De viewport wordt in de feiten gezet.
 */
/** Een niet leesbare nep-pagina met status en detail (een 403 zonder uitdaging, een netwerkfout). */
export interface NepNietLeesbaar { reden: NietLeesbaarReden; httpStatus?: number | null; detail?: string }

type NepPagina = PaginaFeiten | NietLeesbaarReden | NepNietLeesbaar;

export function nepRenderer(paginas: Record<string, NepPagina | ((v: Viewport) => NepPagina)>): Renderer & { verzoeken: RenderVerzoek[] } {
  const verzoeken: RenderVerzoek[] = [];
  const zoek = (url: string) => {
    if (url in paginas) return paginas[url];
    const voorvoegsel = Object.keys(paginas).filter((k) => k.endsWith("*") && url.startsWith(k.slice(0, -1))).sort((a, b) => b.length - a.length)[0];
    return voorvoegsel ? paginas[voorvoegsel] : undefined;
  };
  return {
    verzoeken,
    async render(v) {
      verzoeken.push(v);
      const ruw = zoek(v.url);
      const gevonden = typeof ruw === "function" ? ruw(v.viewport) : ruw;
      if (gevonden === undefined) return { status: "niet_leesbaar", url: v.url, viewport: v.viewport, reden: "time_out", detail: "geen nep-pagina" };
      if (typeof gevonden === "string") return { status: "niet_leesbaar", url: v.url, viewport: v.viewport, reden: gevonden, detail: "nep" };
      if ("reden" in gevonden) return { status: "niet_leesbaar", url: v.url, viewport: v.viewport, reden: gevonden.reden, detail: gevonden.detail ?? "nep", httpStatus: gevonden.httpStatus ?? null };
      const feiten: PaginaFeiten = { ...gevonden, url: v.url, viewport: v.viewport, eindUrl: gevonden.eindUrl || v.url };
      return { status: "gerenderd", url: v.url, eindUrl: feiten.eindUrl, viewport: v.viewport, feiten, duurMs: 1 };
    },
    async sluit() {},
  };
}
