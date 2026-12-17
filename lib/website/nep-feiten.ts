// Verzonnen PaginaFeiten voor de demo en de tests (geen echte site, geen klantnaam). `leegFeiten` geeft een pagina
// zonder signalen; `el` een element. De demo-meting (demoPaginas) is een verzonnen webshop op een .example-domein.

import type { ElementFeit, PaginaFeiten, Viewport } from "./types";

export function leegFeiten(url: string, viewport: Viewport = "desktop", over: Partial<PaginaFeiten> = {}): PaginaFeiten {
  return {
    url, eindUrl: url, viewport, breedte: viewport === "desktop" ? 1366 : 390, hoogte: viewport === "desktop" ? 768 : 844,
    titel: "Pagina", h1: null, tekst: "", tekstLengte: 0,
    jsonLd: { typen: [], productPrijs: null, productValuta: null, beschikbaarheid: null, aggregateRating: null, breadcrumb: false, itemList: false, organisatie: false },
    ogType: null, elementen: [], nav: { aanwezig: false, zichtbaar: false, topItems: 0, links: [] }, menuknop: null, zoekveld: null,
    logoNaarHome: false, broodkruimels: null, formulieren: [], overlays: [], cmp: null, hosts: [], afbeeldingen: { groot: 0, altSrc: [] },
    horizontaleScroll: false, tegels: null, filters: null, sorteren: null, productTelling: null, paginering: false, telLink: null,
    contactLink: null, reviewMarkup: [], lcpMs: null,
    ...over,
  };
}

export function el(id: string, soorten: string[], tekst: string, over: Partial<ElementFeit> = {}): ElementFeit {
  return { id, tag: "div", rol: null, tekst, x: 10, y: 100, breedte: 200, hoogte: 48, bovenVouw: true, zichtbaar: true, soorten, ...over };
}

const DEMO = "https://www.demo-winkel.example";

/** Een verzonnen, redelijk complete webshop voor de demo-klant. */
export function demoPaginas(): Record<string, (vp: Viewport) => PaginaFeiten> {
  const usps = (vp: Viewport) => [
    el("E20", ["usp"], "Gratis verzending vanaf 50 euro", { y: 10, bovenVouw: true }),
    el("E21", ["usp"], "Voor 23:00 besteld, morgen in huis", { y: 10, bovenVouw: true }),
    el("E22", ["usp"], "30 dagen retour", { y: 10, bovenVouw: vp === "desktop" }),
  ];
  const nav = (vp: Viewport) => ({
    aanwezig: true, zichtbaar: vp === "desktop", topItems: 6,
    links: ["planten", "potten", "kassen", "verlichting", "aanbiedingen", "advies"].map((s) => ({ tekst: s, href: `${DEMO}/${s}`, zichtbaar: vp === "desktop" })),
  });
  const basis = (url: string, vp: Viewport, extra: Partial<PaginaFeiten>): PaginaFeiten => leegFeiten(url, vp, {
    nav: nav(vp), menuknop: vp === "mobiel" ? { zichtbaar: true, y: 12, elementId: "E2" } : null, zoekveld: { zichtbaar: true, elementId: "E3" },
    logoNaarHome: true, hosts: ["www.demo-winkel.example", "widget.trustpilot.com"], reviewMarkup: ["trustpilot"], telLink: "tel:+31200000000",
    elementen: [
      el("E1", ["nav"], "Planten", { y: 60 }), el("E2", ["menuknop"], "Menu", { y: 12, breedte: 44, hoogte: 44, zichtbaar: vp === "mobiel" }),
      el("E3", ["zoek"], "Zoeken", { y: 20 }), el("E4", ["review"], "Trustpilot 4,6 uit 5", { y: 30 }), el("E5", ["contact"], "020 000 0000", { y: 2000, bovenVouw: false }),
      ...usps(vp),
    ],
    ...extra,
  });
  return {
    [`${DEMO}/`]: (vp) => basis(`${DEMO}/`, vp, { titel: "Demo-winkel", h1: "Alles voor je tuin", tekst: "Alles voor je tuin. Gratis verzending vanaf 50 euro. 30 dagen retour. Klanten geven ons een 4,6/5.", tekstLengte: 3000 }),
    [`${DEMO}/planten`]: (vp) => basis(`${DEMO}/planten`, vp, {
      titel: "Planten", h1: "Planten", tekst: "Planten. 48 producten. Sorteer op prijs. Filter.", tekstLengte: 2500, broodkruimels: { elementId: null, tekst: "Home > Planten" },
      tegels: { aantal: 48, metPrijs: 48, metAfbeelding: 48, eersteY: 300, elementId: "E30", links: [{ tekst: "Vijgenboom 120 cm € 49,95", href: `${DEMO}/vijgenboom-120` }] },
      filters: "Filter", sorteren: "Sorteer op prijs", productTelling: "48 producten",
      elementen: [el("E1", ["nav"], "Planten", { y: 60 }), el("E30", ["tegel"], "Vijgenboom 120 cm € 49,95", { y: 300 }), ...usps(vp)],
    }),
    [`${DEMO}/vijgenboom-120`]: (vp) => basis(`${DEMO}/vijgenboom-120`, vp, {
      titel: "Vijgenboom", h1: "Vijgenboom 120 cm", ogType: "product", tekstLengte: 4000,
      tekst: "Vijgenboom 120 cm. € 49,95. Op voorraad. Voor 23:00 besteld, morgen in huis. Gratis verzending vanaf 50 euro. 30 dagen retour. Productinformatie. 4,5/5 (120 reviews).",
      jsonLd: { typen: ["Product", "BreadcrumbList"], productPrijs: 49.95, productValuta: "EUR", beschikbaarheid: "InStock", aggregateRating: { waarde: 4.5, aantal: 120 }, breadcrumb: true, itemList: false, organisatie: false },
      broodkruimels: { elementId: null, tekst: "Home > Planten > Vijgenboom" }, afbeeldingen: { groot: 4, altSrc: [] },
      elementen: [
        el("E40", ["prijs"], "€ 49,95", { y: 220 }),
        el("E41", ["cta"], "In winkelwagen", { y: 300, breedte: 320, hoogte: 52, knopachtig: true, contrast: 7 }),
        el("E42", ["cta"], "Bewaar", { y: 300, breedte: 80, hoogte: 40, contrast: 2 }),
        el("E4", ["review"], "Trustpilot 4,6 uit 5", { y: 30 }), ...usps(vp),
      ],
    }),
  };
}
