// De browsercontrole van de website-analyse: draait de echte renderer (lib/website/renderer-playwright.ts) met
// Chromium op verzonnen pagina's uit scripts/website-nep/ op een nep-domein (nep-winkel.test), via de onderschepping
// van de renderer (page.route). Geen enkel verzoek naar een echte site. NIET in scripts/gates.sh: hij heeft Chromium
// nodig (lokaal CHROMIUM of /opt/pw-browsers/chromium).
//
//   tsx --tsconfig ./tsconfig.json scripts/check-website-extractie.ts             # de controle
//   tsx --tsconfig ./tsconfig.json scripts/check-website-extractie.ts --zelftest  # eist dat kapotte detectoren falen
//
// Exit 0 alles goed, 1 een fout, 3 niet gemeten (geen Chromium).
//
// Wat hij eist, op 1366x768 en 390x844: navigatie en menuknop, zoekveld, USP-balk, reviewmarkup en telefoonlink op de
// homepage; JSON-LD-prijs, prijselement, in-winkelwagenknop en drie grote afbeeldingen op de PDP; 24 tegels met prijs,
// filters en sorteren op de PLP; een formulier van 4 velden op de LP; een cookielaag van meer dan de helft van het
// scherm met de CMP; en de redenen bot_blokkade (Cloudflare), geen_inhoud (lege app), buiten_domein (doorverwijzing)
// en robots (Disallow); plus (jury 17 december 2026) een gewone winkelpagina met het formulier-captchascript van Shopify
// en het detectiescript van Cloudflare (gerenderd, geen botblokkade), een kale 403 (geweigerd) en een verzoek dat
// zonder antwoord afbreekt (netwerk, niet "de server gaf een foutcode"); en (review 17 december 2026) doorverwijzingen
// binnen het domein (kaal naar www, oude naar nieuwe collectie) die gerenderd worden, en een korte pagina met de
// captcha-tekenreeksen van Shopify die geen botblokkade is; en (jury 18 december 2026) een Amerikaanse winkel: het megamenu
// onder een servicebalk, een rating en BBB in tekst, de eerste zichtbare tel-link, en op de PDP een lui geladen galerij,
// een doorgestreepte prijs, een trustblok en twee keuzes in één houder en een accessoireblok vóór de knop; "0 reviews" en "bbb" in een bestandsnaam tellen niet. De zelftest maakt de
// reviewdetector, de prijsdetector en de ratingdetector kapot en eist dat de controle dan faalt.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { magOphalen, parseRobots } from "../lib/website/robots";
import type { Renderer, RenderUitkomst } from "../lib/website/renderer";
import { startPlaywrightRenderer, type PlaywrightOpties } from "../lib/website/renderer-playwright";
import type { PaginaFeiten, Viewport } from "../lib/website/types";

const MAP = join(__dirname, "website-nep");
const DOMEIN = "nep-winkel.test";
const B = `https://www.${DOMEIN}`;
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";

const PAGINAS: Record<string, string> = {
  "/": "home.html", "/vijgenboom": "pdp.html", "/planten": "plp.html", "/offerte": "lp.html", "/cookie": "cookie.html",
  "/cloudflare": "cloudflare.html", "/leeg": "leeg.html", "/geheim": "home.html",
  "/shopify-captcha": "shopify-captcha.html", "/verboden": "verboden.html", "/kussens": "shopify-kort.html",
  "/us": "us-home.html", "/us-lantaarn": "us-pdp.html",
};

function onderschep(url: string): ReturnType<NonNullable<PlaywrightOpties["onderschep"]>> {
  const u = new URL(url);
  if (u.hostname.endsWith("ander.test")) return { status: 200, body: "<html><body>elders</body></html>" };
  if (u.pathname === "/basis.css") return { status: 200, contentType: "text/css", body: readFileSync(join(MAP, "basis.css"), "utf8") };
  if (u.pathname === "/doorverwijzing") return { status: 302, body: "", headers: { location: "https://www.ander.test/" } };
  // Doorverwijzingen BINNEN het domein (review 17 december 2026): het kale domein naar www, en een oude collectie naar een
  // nieuwe. Die faalden als "netwerk" (de foutpagina van de afgebroken stap onderbrak de volgende navigatie).
  if (u.hostname === DOMEIN) return { status: 301, body: "", headers: { location: `${B}${u.pathname}` } };
  if (u.pathname === "/oude-collectie") return { status: 301, body: "", headers: { location: `${B}/planten` } };
  // Een proxy die de verbinding niet opbouwt: de route breekt het verzoek af, er komt geen HTTP-antwoord.
  if (u.pathname === "/proxyfout") throw new Error("nep-proxyfout: verbinding geweigerd");
  if (u.pathname.startsWith("/cdn-cgi/")) return { status: 200, contentType: "text/javascript", body: "" };
  if (u.pathname.startsWith("/logos/")) return { status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#cc9"/></svg>' };
  const bestand = PAGINAS[u.pathname];
  if (bestand) return { status: u.pathname === "/cloudflare" || u.pathname === "/verboden" ? 403 : 200, body: readFileSync(join(MAP, bestand), "utf8") };
  return { status: 404, body: "<html><body>niet gevonden</body></html>" };
}

type Eis = { naam: string; ok: (f: PaginaFeiten) => boolean };
const soort = (f: PaginaFeiten, s: string) => f.elementen.filter((e) => e.soorten.includes(s));

const EISEN: Record<string, { desktop: Eis[]; mobiel: Eis[] }> = {
  "/": {
    desktop: [
      { naam: "navigatie zichtbaar met 6 items", ok: (f) => f.nav.zichtbaar && f.nav.topItems === 6 },
      { naam: "zoekveld", ok: (f) => !!f.zoekveld },
      { naam: "USP-balk met 3 items boven de vouw", ok: (f) => soort(f, "usp").filter((e) => e.bovenVouw).length >= 3 },
      { naam: "reviewmarkup (Trustpilot)", ok: (f) => f.reviewMarkup.some((r) => /trustpilot/i.test(r)) && soort(f, "review").length > 0 },
      { naam: "telefoonlink", ok: (f) => f.telLink === "tel:+31200000000" },
      { naam: "logo naar home", ok: (f) => f.logoNaarHome },
      { naam: "geen zijwaartse scroll", ok: (f) => !f.horizontaleScroll },
    ],
    mobiel: [
      { naam: "navigatie verborgen", ok: (f) => !f.nav.zichtbaar },
      { naam: "menuknop zichtbaar bovenaan", ok: (f) => !!f.menuknop?.zichtbaar && f.menuknop.y <= 120 },
    ],
  },
  "/vijgenboom": {
    desktop: [
      { naam: "JSON-LD Product met prijs 49,95", ok: (f) => f.jsonLd.typen.includes("Product") && f.jsonLd.productPrijs === 49.95 },
      { naam: "AggregateRating", ok: (f) => f.jsonLd.aggregateRating?.aantal === 120 },
      { naam: "prijselement boven de vouw", ok: (f) => soort(f, "prijs").some((e) => e.bovenVouw && /49,95/.test(e.tekst)) },
      { naam: "in-winkelwagenknop", ok: (f) => soort(f, "cta").some((e) => /winkelwagen/i.test(e.tekst)) },
      { naam: "3 grote afbeeldingen", ok: (f) => f.afbeeldingen.groot >= 3 },
      { naam: "broodkruimels", ok: (f) => !!f.broodkruimels },
    ],
    mobiel: [{ naam: "in-winkelwagenknop", ok: (f) => soort(f, "cta").some((e) => /winkelwagen/i.test(e.tekst)) }],
  },
  "/planten": {
    desktop: [
      { naam: "24 tegels met prijs en afbeelding", ok: (f) => !!f.tegels && f.tegels.aantal === 24 && f.tegels.metPrijs === 24 && f.tegels.metAfbeelding === 24 },
      { naam: "filters", ok: (f) => !!f.filters },
      { naam: "sorteren", ok: (f) => !!f.sorteren },
      { naam: "producttelling", ok: (f) => /24 producten/.test(f.productTelling ?? "") },
    ],
    mobiel: [{ naam: "tegels", ok: (f) => !!f.tegels && f.tegels.aantal === 24 }],
  },
  "/offerte": {
    desktop: [
      { naam: "formulier met 4 velden, 2 verplicht", ok: (f) => f.formulieren.some((x) => x.velden === 4 && x.verplicht === 2) },
      { naam: "offerteknop als CTA", ok: (f) => soort(f, "cta").some((e) => /offerte/i.test(e.tekst) && e.knopachtig === true) },
      { naam: "vinklijst", ok: (f) => soort(f, "vinklijst").length >= 3 },
    ],
    mobiel: [{ naam: "formulier", ok: (f) => f.formulieren.length > 0 }],
  },
  "/shopify-captcha": {
    desktop: [{ naam: "gerenderd ondanks captcha-bootstrap en het Cloudflare-detectiescript", ok: (f) => f.tekstLengte > 2000 }],
    mobiel: [],
  },
  // Een gewone pagina met weinig tekst en de tekenreeksen van Shopify (review 17 december 2026): geen botblokkade.
  "/kussens": {
    desktop: [{ naam: "korte pagina met captcha-bootstrap gerenderd", ok: (f) => f.tekstLengte > 200 && f.tekstLengte < 2000 }],
    mobiel: [{ naam: "korte pagina met captcha-bootstrap gerenderd", ok: (f) => f.tekstLengte > 200 }],
  },
  // Jury 18 december 2026: een Amerikaanse winkel. Servicebalk (Live Chat, telefoon, inloggen) boven het megamenu; in de
  // hero een rating in tekst, BBB en een telefoonnummer; de eerste tel-link staat in een verborgen lade.
  "/us": {
    desktop: [
      // Review 19 december 2026: met "My account" in het hoofdmenu bleef het hoofdmenu het hoofdmenu (die lijst scoorde 0).
      { naam: "hoofdmenu is het megamenu, niet de servicebalk, ook met My account erin", ok: (f) => f.nav.topItems === 6 && (f.nav.menuItems ?? [])[0] === "Lanterns" && !(f.nav.menuItems ?? []).includes("Live Chat") },
      { naam: "rating in tekst als review boven de vouw", ok: (f) => soort(f, "review").some((e) => e.bovenVouw && /318 Google reviews/.test(e.tekst)) },
      { naam: "\"0 reviews\" is geen review", ok: (f) => !soort(f, "review").some((e) => /^0 reviews$/i.test(e.tekst.trim())) },
      { naam: "BBB als keurmerk", ok: (f) => soort(f, "keurmerk").some((e) => /BBB/.test(e.tekst)) },
      { naam: "\"bbb\" in een hash in de bestandsnaam is geen keurmerk", ok: (f) => soort(f, "keurmerk").every((e) => e.tag !== "img") },
      { naam: "eerste ZICHTBARE tel-link", ok: (f) => f.telLink === "tel:+18005550100" && (f.telLinks ?? []).includes("tel:+18005550199") },
    ],
    mobiel: [{ naam: "rating in tekst als review", ok: (f) => soort(f, "review").some((e) => /318 Google reviews/.test(e.tekst)) }],
  },
  // Een PDP met een doorgestreepte prijs, een trustblok, twee keuzes in één houder (variant-radios, review 19 december
  // 2026: dat werd "1 keuze") en een accessoireblok vóór de knop, en een galerij met lui geladen beelden (data-src) die
  // buiten beeld schuiven.
  "/us-lantaarn": {
    desktop: [
      { naam: "galerij van 5 beelden, ook lui geladen", ok: (f) => f.afbeeldingen.galerij === 5 },
      { naam: "doorgestreepte prijs", ok: (f) => soort(f, "doorgestreept").some((e) => /300\.00/.test(e.tekst)) },
      { naam: "trustblok als USP's", ok: (f) => ["Trusted by over 20,000", "Lifetime warranty", "Live Chat with"].every((t) => soort(f, "usp").some((e) => e.tekst.includes(t))) },
      { naam: "twee keuzes in één houder", ok: (f) => soort(f, "kiezer").length === 2 && soort(f, "kiezer").some((e) => /Height: 24 in/.test(e.tekst)) && soort(f, "kiezer").some((e) => /Finish: Matte black/.test(e.tekst)) },
      { naam: "accessoireblok", ok: (f) => soort(f, "upsell").some((e) => e.tekst === "Pair it with") },
      { naam: "accessoireblok staat tussen prijs en knop", ok: (f) => { const u = soort(f, "upsell")[0]; const k = soort(f, "cta").find((e) => e.tekst === "ADD TO CART"); const p = soort(f, "prijs").find((e) => /240\.00/.test(e.tekst)); return !!u && !!k && !!p && p.y < u.y && u.y < k.y; } },
    ],
    mobiel: [{ naam: "upsellblok", ok: (f) => soort(f, "upsell").length > 0 }],
  },
  "/cookie": {
    desktop: [
      { naam: "cookielaag over meer dan de helft, herkend als CMP", ok: (f) => f.overlays.some((o) => o.cmp && o.aandeel > 0.5) },
      { naam: "CMP Cookiebot", ok: (f) => f.cmp === "Cookiebot" },
    ],
    mobiel: [],
  },
};

const REDENEN: Record<string, RenderUitkomst extends infer R ? R extends { reden: infer X } ? X : never : never> = {
  "/cloudflare": "bot_blokkade",
  "/leeg": "geen_inhoud",
  "/doorverwijzing": "buiten_domein",
  "/geheim": "robots",
  "/verboden": "geweigerd",
  "/proxyfout": "netwerk",
};

async function controle(renderer: Renderer): Promise<string[]> {
  const fouten: string[] = [];
  const robots = parseRobots("User-agent: *\nDisallow: /geheim\n");
  if (magOphalen(robots, `${B}/geheim`)) fouten.push("robots: de nep-robots verbiedt /geheim niet");
  for (const [pad, eisen] of Object.entries(EISEN)) {
    for (const vp of ["desktop", "mobiel"] as Viewport[]) {
      const u = await renderer.render({ url: `${B}${pad}`, viewport: vp, toegestaanDomein: DOMEIN, robots, schermafbeelding: false, deadlineMs: 30_000 });
      if (u.status !== "gerenderd") { fouten.push(`${pad} ${vp}: niet gerenderd (${u.reden}: ${u.detail})`); continue; }
      for (const e of eisen[vp]) if (!e.ok(u.feiten)) fouten.push(`${pad} ${vp}: ${e.naam}`);
    }
  }
  // Doorverwijzingen binnen het domein: gerenderd op het eindadres, op beide viewports.
  for (const [van, naar] of [[`https://${DOMEIN}/planten`, `${B}/planten`], [`${B}/oude-collectie`, `${B}/planten`]] as const) {
    for (const vp of ["desktop", "mobiel"] as Viewport[]) {
      const u = await renderer.render({ url: van, viewport: vp, toegestaanDomein: DOMEIN, robots, robotsVoor: async () => robots, schermafbeelding: false, deadlineMs: 30_000 });
      if (u.status !== "gerenderd") fouten.push(`doorverwijzing ${van} ${vp}: niet gerenderd (${u.reden}: ${u.detail})`);
      else if (u.eindUrl !== naar || !u.feiten.tegels || u.feiten.tegels.aantal !== 24) fouten.push(`doorverwijzing ${van} ${vp}: eindadres ${u.eindUrl}, verwacht ${naar} met 24 tegels`);
    }
  }
  for (const [pad, reden] of Object.entries(REDENEN)) {
    const u = await renderer.render({ url: `${B}${pad}`, viewport: "desktop", toegestaanDomein: DOMEIN, robots, schermafbeelding: false, deadlineMs: 30_000 });
    if (u.status !== "niet_leesbaar" || u.reden !== reden) fouten.push(`${pad}: verwacht ${reden}, kreeg ${u.status === "niet_leesbaar" ? `${u.reden} (${u.detail})` : "gerenderd"}`);
  }
  return fouten;
}

async function main() {
  if (!existsSync(CHROOM)) {
    console.log(`NIET GEMETEN: geen Chromium op ${CHROOM} (zet CHROMIUM).`);
    process.exit(3);
  }
  const basis: PlaywrightOpties = { executablePath: CHROOM, onderschep, adresControle: async (url) => (/\.test(\/|$|:)/.test(new URL(url).hostname + "/") || url.startsWith("data:") ? { ok: true } : { ok: false, reden: "alleen het nep-domein" }) };
  const zelftest = process.argv.includes("--zelftest");
  let fouten: string[] = [];
  const r = await startPlaywrightRenderer(basis);
  try {
    fouten = await controle(r);
  } finally {
    await r.sluit();
  }
  if (zelftest) {
    // Kapotte detectoren terugzetten: een reviewpatroon en een prijspatroon die nooit iets vinden.
    const kapot = await startPlaywrightRenderer({ ...basis, configAanpassen: (c) => ({ ...c, review: "^nooit-iets$", prijs: "^nooit-iets$", rating: "^nooit-iets$" }) });
    let kapotFouten: string[] = [];
    try { kapotFouten = await controle(kapot); } finally { await kapot.sluit(); }
    const gevonden = kapotFouten.some((f) => /reviewmarkup/.test(f)) && kapotFouten.some((f) => /tegels met prijs|prijselement/.test(f)) && kapotFouten.some((f) => /rating in tekst/.test(f));
    if (!gevonden) {
      console.error("ZELFTEST GEFAALD: met kapotte detectoren keurde de controle de pagina's goed:", kapotFouten);
      process.exit(1);
    }
    console.log(`Zelftest: met kapotte detectoren ${kapotFouten.length} fout(en), zoals verwacht.`);
  }
  if (fouten.length > 0) {
    console.error(`${fouten.length} fout(en):\n  ${fouten.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`Website-extractie in orde (desktop en mobiel, plus de ${Object.keys(REDENEN).length} redenen).`);
}

void main().catch((e) => { console.error(e); process.exit(1); });
