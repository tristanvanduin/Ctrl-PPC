// Tegenvoorbeelden uit de jury van 17 december 2026, derde ronde (website-analyse, Second Opinion #1-8). Verzonnen
// pagina's op .example-domeinen: geen klantnaam, geen echte bedragen of paginateksten. Elke toets hier faalde op de stand
// vóór de reparatie (3174bdf).
//
//   1. CTA-keuze: geen mandje-, kop- of reviewknop; configurator telt als transactie; #3, #4 en #5 dezelfde keuze.
//   2. USP's: een categorie is vereist, concreet is een belofte met inhoud, geen afteller of producttegel, één keer.
//   3. PDP-informatie: prijs uit de JSON-LD (de juiste offer), nooit 0 of uit het mandje; afbeeldingen en beschrijving
//      uit de JSON-LD; verzending en levertijd in het Engels; sitebrede beloften tellen, met die vermelding.
//   4. Bewijs: nooit een tagnaam, klassenaam of leeg citaat; geen Onvoldoende zonder bewijs; menulade zonder gevonden
//      knop is Niet beoordeeld; een sitebrede reviewwrapper is geen review boven de vouw.
//   5. Paginakeuze: geen testcollectie, geen landingspagina van alleen niet-lopende campagnes.

import {
  controleerCta, controleerFrictie, controleerInformatie, controleerNavigatie, controleerPlp, controleerUsps,
  controleerVertrouwen, geldigCitaat, kiesOffer, offerVanFeeditem, primaireCta, uspsOp, vasteControles, type PaginaMeting, type WebsiteMeting,
} from "./controles";
import { el, leegFeiten } from "./nep-feiten";
import { isTestAdres, kandidaatPlp, kiesStartpaginas } from "./paginakeuze";
import { EXTRACTIE_BRON } from "./extractie-dom";
import { isAfteller, isConcreet, menuknopBovenaan } from "./signalen";
import type { KlantKenmerken, PaginaFeiten, PaginaType, WebsiteOordeel } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const D = "https://www.meubelhuis.example";
const shop: KlantKenmerken = { webshop: true, conversie: "transactie" };
const pagina = (url: string, type: PaginaType, desktop: PaginaFeiten | null, mobiel: PaginaFeiten | null): PaginaMeting =>
  ({ url, type, feiten: { ...(desktop ? { desktop } : {}), ...(mobiel ? { mobiel } : {}) }, redenen: {} });
const m = (...p: PaginaMeting[]): WebsiteMeting => ({ paginas: p });
const alle: WebsiteOordeel[] = [];
const zie = (o: WebsiteOordeel) => { alle.push(o); return o; };

const ld = (over: Partial<PaginaFeiten["jsonLd"]> = {}): PaginaFeiten["jsonLd"] => ({
  typen: ["Product"], productPrijs: null, productValuta: null, beschikbaarheid: "InStock", aggregateRating: null, breadcrumb: false, itemList: false, organisatie: false, ...over,
});

// ── 1. CTA ─────────────────────────────────────────────────────────────────
console.log("1. CTA-keuze");
{
  // Een maatwerk-PDP: bovenin het minimandje met "Checkout" en een totaal van $0.00, in de pagina een configurator-knop.
  const pdpD = leegFeiten(`${D}/products/bank-rome`, "desktop", {
    h1: "Bank Rome", tekst: "Bank Rome. Vanaf $4,899.", tekstLengte: 900, jsonLd: ld({ productPrijs: 4899, productValuta: "USD", productOffers: [{ prijs: 4899, valuta: "USD", sku: null, url: `${D}/products/bank-rome?variant=111`, beschikbaarheid: "InStock" }], productAfbeeldingen: 6, productBeschrijving: 1800 }),
    afbeeldingen: { groot: 2, altSrc: [] },
    elementen: [
      el("E14", ["cta"], "Checkout", { y: 125, breedte: 98, hoogte: 38, knopachtig: true, contrast: 3.5, href: `${D}/cart`, context: ["header", "mandje"] }),
      el("E30", ["cta"], "Customize yours", { y: 700, breedte: 236, hoogte: 58, knopachtig: true, contrast: 12, context: ["main"] }),
      el("E29", ["cta"], "Bel voor de beste prijs", { y: 700, breedte: 234, hoogte: 58, knopachtig: true, contrast: 4.8, context: ["main"] }),
      el("E87", ["prijs"], "$0.00", { y: 142, context: ["header", "mandje"] }),
      el("E31", ["prijs"], "Vanaf $4,899", { y: 420, context: ["main"] }),
    ],
  });
  const meting = m(pagina(`${D}/products/bank-rome`, "pdp", pdpD, null));
  const c4 = zie(controleerCta(meting, shop));
  assert(!/past niet bij het conversietype/.test(c4.toelichting) && c4.bewijs.some((b) => b.citaat === "Customize yours"), `#4: een configurator-CTA is een transactie, niet "past niet" (${c4.toelichting})`);
  const c5 = zie(controleerInformatie(meting, shop));
  const knop = c5.bewijs.find((b) => b.signaal === "winkelwagenknop");
  assert(knop?.citaat === "Customize yours", `#5: de koopknop is niet "Checkout" uit het minimandje (${knop?.citaat})`);
  const prijs = c5.bewijs.find((b) => b.signaal === "prijs");
  assert(!!prijs && !/0\.00/.test(prijs.citaat) && /4,899/.test(prijs.citaat), `#5: de prijs is het zichtbare bedrag van de offer, niet $0.00 uit het mandje (${prijs?.citaat})`);
  assert(c5.bewijs.some((b) => b.signaal === "afbeeldingen") && c5.bewijs.some((b) => b.signaal === "beschrijving"), "#5: afbeeldingen en beschrijving uit de JSON-LD als de pagina ze lui laadt");
  // Een oude meting zonder context: de mandjelink herkent de controle aan het adres.
  const zonderContext = { ...pdpD, elementen: pdpD.elementen.map((e) => ({ ...e, context: undefined })) };
  assert(primaireCta(zonderContext, shop)?.dominant.tekst === "Customize yours", "zonder context: een link naar /cart is nooit de CTA");
}
{
  // Reviewbalk en galerij boven de vouw; de koopknop staat lager.
  const vp = (v: "desktop" | "mobiel") => leegFeiten(`${D}/products/vuurtafel`, v, {
    h1: "Vuurtafel Steen", tekst: "Vuurtafel Steen", tekstLengte: 600, jsonLd: ld(),
    elementen: [
      el("E26", ["cta", "review"], "4.7 212 Reviews 4.7 out of 5 stars rating", { y: 400, breedte: 223, hoogte: 30, contrast: 18 }),
      el("E9", ["cta"], "Load image 1 in gallery view", { y: 300, breedte: 103, hoogte: 103, knopachtig: true, contrast: 18 }),
      el("E27", ["cta"], "ADD TO CART", { y: v === "desktop" ? 900 : 1500, bovenVouw: false, breedte: 312, hoogte: 54, knopachtig: true, contrast: 2.5, context: ["main", "productformulier"] }),
    ],
  });
  const meting = m(pagina(`${D}/products/vuurtafel`, "pdp", vp("desktop"), vp("mobiel")));
  const c3 = zie(controleerFrictie(meting, shop));
  const c4 = zie(controleerCta(meting, shop));
  assert(c4.bewijs.some((b) => b.citaat === "ADD TO CART") && !c4.bewijs.some((b) => /Reviews|gallery/.test(b.citaat)), `#4 noemt ADD TO CART, geen reviewbalk of galerijknop (${c4.toelichting})`);
  assert(c3.bewijs.some((b) => b.citaat === "ADD TO CART") && !c3.bewijs.some((b) => /gallery|Reviews/.test(b.citaat)), `#3 noemt ADD TO CART als CTA, met bewijs (${c3.toelichting})`);
  const c2 = zie(controleerVertrouwen(meting));
  const reviewIds = new Set(c2.bewijs.map((b) => b.elementId).filter(Boolean));
  assert(!c4.bewijs.some((b) => b.elementId && reviewIds.has(b.elementId)), "geen element staat tegelijk als review en als CTA in het bewijs");
}
{
  // #3 en #4 niet in tegenspraak: de koopknop staat boven de vouw, een grote accordeonknop verderop.
  const pdpD = leegFeiten(`${D}/products/fles`, "desktop", {
    h1: "Fles 1 liter", tekst: "Fles", tekstLengte: 600, jsonLd: ld(),
    elementen: [
      el("E17", ["cta"], "ADD TO CART", { y: 700, breedte: 335, hoogte: 47, knopachtig: true, contrast: 1, context: ["main", "productformulier"] }),
      el("E18", ["cta"], "PRODUCTZORG EN ISOLATIE", { y: 1100, bovenVouw: false, breedte: 1200, hoogte: 120, contrast: 13 }),
    ],
  });
  const meting = m(pagina(`${D}/products/fles`, "pdp", pdpD, null));
  const c3 = zie(controleerFrictie(meting, shop));
  const c4 = zie(controleerCta(meting, shop));
  const c4Boven = c4.bewijs.some((b) => b.citaat === "ADD TO CART") && !/onder de vouw/.test(c4.toelichting);
  assert(c4Boven && !/desktop onder de vouw/.test(c3.toelichting) && c3.bewijs.some((b) => b.signaal === "cta_desktop"), `#4 citeert een CTA boven de vouw, dus #3 zegt niet "onder de vouw" (${c3.toelichting})`);
  assert(c4.score === "goed", `een koopknop met een meetfout in het contrast (1) blijft dominant (${c4.toelichting})`);
}

// ── 2. USP's ───────────────────────────────────────────────────────────────
console.log("2. USP's");
{
  const home = leegFeiten(`${D}/`, "desktop", {
    elementen: [
      el("E1", ["usp"], "WINTERSALE · BESPAAR TOT 25%", { y: 10 }),
      el("E2", ["usp"], "3 DAYS 05 HRS 12 MIN", { y: 10 }),
      el("E3", ["usp"], "No interest if paid in full in 10 months Subject to approval", { y: 40 }),
      el("E4", ["usp"], "Lowest price guarantee Find it cheaper, we'll match it", { y: 40 }),
    ],
  });
  const u = uspsOp(home);
  assert(u.length === 3 && u.filter((x) => x.concreet).length === 2 && !u.some((x) => /DAYS/.test(x.tekst)), `vier teksten: 3 USP's, waarvan 2 concreet, geen afteller (${JSON.stringify(u.map((x) => [x.tekst, x.concreet]))})`);
  assert(isConcreet("Free Shipping On Orders Over $120") && isConcreet("Gratis retour binnen 30 dagen") && isConcreet("SPRING SALE · SAVE UP TO 20%") && !isConcreet("Teak Garden Bench 3-Seater") && !isConcreet("4 DAYS 2 HRS"), "concreet is een belofte met inhoud, niet elk getal");

  const home2 = leegFeiten(`${D}/`, "desktop", {
    elementen: [
      el("E3", ["nav", "usp"], "Live Chat", { y: 136, href: "javascript:void(0);" }),
      el("E5", ["nav", "usp"], "My Cart", { y: 136, href: `${D}/cart` }),
      el("E29", ["usp"], "Free Shipping On Orders Over $120", { y: 20 }),
      el("E1240", ["vinklijst"], "Teak Garden Bench Recycled Wood 3-Seater", { y: 4000, bovenVouw: false, hoogte: 455 }),
      el("E1241", ["vinklijst"], "Kids Picnic Table Recycled Plastic", { y: 4000, bovenVouw: false, hoogte: 455, href: `${D}/products/picknicktafel` }),
    ],
  });
  const u2 = uspsOp(home2);
  assert(u2.length === 1 && u2[0].tekst === "Free Shipping On Orders Over $120" && u2[0].concreet, `geen menulink, mandjelink of producttegel als USP; de aankondiging wel (${JSON.stringify(u2.map((x) => x.tekst))})`);

  const pdp = leegFeiten(`${D}/products/fles`, "desktop", { elementen: [el("E9", ["usp"], "Free Shipping On Orders Over $120", { y: 20 })] });
  const c8 = zie(controleerUsps(m(pagina(`${D}/`, "home", home2, null), pagina(`${D}/products/fles`, "pdp", pdp, null))));
  assert((c8.toelichting.match(/Free Shipping On Orders Over \$120/g) ?? []).length === 1 && c8.bewijs.filter((b) => /Free Shipping/.test(b.citaat)).length === 1, `dezelfde USP op home en PDP staat één keer in #8 (${c8.toelichting})`);
  assert(!/Teak|Picnic|Live Chat/.test(c8.toelichting), "#8 noemt geen productnaam en geen menulink");
}

// ── 3. PDP-informatie ──────────────────────────────────────────────────────
console.log("3. PDP-informatie");
{
  const offers = [
    { prijs: 39, valuta: "USD", sku: "FL-1", url: `${D}/products/fles?variant=501`, beschikbaarheid: "InStock" },
    { prijs: 55, valuta: "USD", sku: "FL-2", url: `${D}/products/fles?variant=502`, beschikbaarheid: "InStock" },
  ];
  const f = leegFeiten(`${D}/products/fles`, "desktop", { jsonLd: ld({ productOffers: offers, productPrijs: 39 }), geselecteerdeVariant: "502" });
  assert(kiesOffer(f, shop)?.prijs === 55, "de offer van de getoonde variant, niet de eerste");
  const f2 = { ...f, geselecteerdeVariant: null };
  assert(kiesOffer(f2, { ...shop, feedId: "fl-2" })?.prijs === 55, "zonder getoonde variant: de offer met de sku van het feeditem");
  assert(kiesOffer({ ...f2, jsonLd: ld({ productOffers: [{ prijs: 0, valuta: "USD", sku: null, url: null, beschikbaarheid: null }] }) }, shop) === null, "een offer van 0 is geen prijs");

  // Prijs 0 in een oude meting zonder context: nooit de prijs.
  const nul = leegFeiten(`${D}/products/kast`, "desktop", {
    h1: "Kast", tekst: "Kast", tekstLengte: 400, jsonLd: ld(),
    elementen: [el("E5", ["prijs"], "$0.00", { y: 120 }), el("E6", ["prijs"], "$799.00", { y: 400 }), el("E7", ["cta"], "Add to cart", { y: 500, knopachtig: true, contrast: 7 })],
  });
  const c5nul = zie(controleerInformatie(m(pagina(`${D}/products/kast`, "pdp", nul, null)), shop));
  assert(c5nul.bewijs.find((b) => b.signaal === "prijs")?.citaat === "$799.00", "een bedrag van 0 is nooit de productprijs");

  // Engels: geschatte verzenddatum, verzendinfo, white glove; sitebrede balk bovenaan telt mee.
  const home = leegFeiten(`${D}/`, "desktop", { tekst: "Welcome. FREE SHIPPING ON ORDERS OVER $60", elementen: [el("E1", ["usp"], "FREE SHIPPING ON ORDERS OVER $60", { y: 10 })] });
  const en = leegFeiten(`${D}/products/tafel`, "desktop", {
    h1: "Tafel", tekstLengte: 2000, jsonLd: ld({ productOffers: [{ prijs: 1250, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }),
    tekst: "FREE SHIPPING ON ORDERS OVER $60\nTafel\n$1,250.00\nEstimated Shipping Date 02/03 - 02/10\nShipping Info\nProduct details",
    hoofdTekst: "Tafel\n$1,250.00\nEstimated Shipping Date 02/03 - 02/10\nShipping Info\nProduct details",
    elementen: [el("E1", ["usp"], "FREE SHIPPING ON ORDERS OVER $60", { y: 10 }), el("E2", ["prijs"], "$1,250.00", { y: 300 }), el("E3", ["cta"], "ADD TO CART", { y: 500, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })],
  });
  const c5en = zie(controleerInformatie(m(pagina(`${D}/`, "home", home, null), pagina(`${D}/products/tafel`, "pdp", en, null)), shop));
  assert(c5en.bewijs.some((b) => b.signaal === "levertijd") && c5en.bewijs.some((b) => b.signaal === "verzending") && !/Ontbreekt: .*(levertijd|verzending)/.test(c5en.toelichting), `"Estimated Shipping Date" en "Shipping Info" tellen (${c5en.toelichting})`);
  const wg = { ...en, hoofdTekst: "Tafel\nWhite glove delivery available", tekst: "Tafel\nWhite glove delivery available", elementen: en.elementen.filter((e) => !e.soorten.includes("usp")) };
  assert(zie(controleerInformatie(m(pagina(`${D}/products/tafel`, "pdp", wg, null)), shop)).bewijs.some((b) => b.signaal === "verzending"), "white glove telt als verzending");
  const alleenBalk = { ...en, hoofdTekst: "Tafel\n$1,250.00", tekst: "FREE SHIPPING ON ORDERS OVER $60\nTafel\n$1,250.00" };
  const c5balk = zie(controleerInformatie(m(pagina(`${D}/`, "home", home, null), pagina(`${D}/products/tafel`, "pdp", alleenBalk, null)), shop));
  const vz = c5balk.bewijs.find((b) => b.signaal === "verzending");
  assert(!!vz && /sitebre/.test(vz.citaat), `een sitebrede verzendbelofte in de balk boven de vouw telt, met de vermelding sitebreed (${vz?.citaat})`);

  // Afkeuringsrisico alleen met een prijsprobleem in Merchant Center.
  const verschil = zie(controleerInformatie(m(pagina(`${D}/products/fles`, "pdp", { ...f, h1: "Fles 1 liter", tekstLengte: 400, elementen: [el("E3", ["cta"], "Add to cart", { y: 500, knopachtig: true, contrast: 6 })] }, null)), { ...shop, feedId: "FL-2", feedPrijs: 70 }));
  assert((verschil.opmerkingen ?? []).some((o) => /Controleer de prijs/.test(o)) && !(verschil.opmerkingen ?? []).some((o) => /afkeuring/.test(o)), "prijsverschil zonder melding in Merchant Center: controleer, geen afkeuringsrisico");
}

// ── 4. Bewijs ──────────────────────────────────────────────────────────────
console.log("4. Bewijs");
{
  for (const slecht of ["div", "<span>", "", "   ", '9 items, o.a. ""', "mobile-sort-wrapper mobile-facets__details js-filter medium-hide", "popover collection-sort-popover"]) {
    assert(!geldigCitaat(slecht), `geen geldig citaat: ${JSON.stringify(slecht)}`);
  }
  for (const goed of ["Sort by", "ADD TO CART", "4.6 uit 5", "tel:0200000000", "24 tegels, 24 met prijs"]) assert(geldigCitaat(goed), `wel geldig: ${goed}`);

  // #6: een sorteerkeuze die alleen op klassenamen herkend is, is geen bewijs.
  const plp = leegFeiten(`${D}/collections/banken`, "desktop", {
    tegels: { aantal: 12, metPrijs: 12, metAfbeelding: 12, eersteY: 300, elementId: "E1", links: [] }, filters: "Filter by", sorteren: "mobile-sort-wrapper mobile-facets__details js-filter",
    elementen: [el("E1", ["tegel"], "Bank Rome $4,899", { y: 300 })],
  });
  const plpM = { ...plp, viewport: "mobiel" as const, hoogte: 844, elementen: [el("E1", ["tegel"], "Bank Rome $4,899", { y: 300 })] };
  const c6 = zie(controleerPlp(m(pagina(`${D}/collections/banken`, "plp", plp, plpM)), shop));
  assert(!c6.bewijs.some((b) => /wrapper|js-filter/.test(b.citaat)) && c6.score !== "goed", `#6 citeert geen klassenamen en is zonder echt bewijs voor sorteren niet Goed (${c6.score})`);

  // #1: de eerste navigatielink heeft geen tekst (een logo); het citaat noemt een link met tekst.
  const navD = leegFeiten(`${D}/`, "desktop", {
    nav: { aanwezig: true, zichtbaar: true, topItems: 7, links: [{ tekst: "", href: `${D}/`, zichtbaar: true }, { tekst: "Banken", href: `${D}/collections/banken`, zichtbaar: true }] },
    elementen: [el("E1", ["nav"], "", { y: 60 }), el("E2", ["nav"], "Banken", { y: 60 })],
  });
  // Mobiel: de navigatie is ingeklapt, de pagina heeft een menulade, de meting vond de knop niet.
  const navM = leegFeiten(`${D}/`, "mobiel", { nav: { aanwezig: true, zichtbaar: false, topItems: 7, links: [] }, menuLade: true });
  const c1 = zie(controleerNavigatie(m(pagina(`${D}/`, "home", navD, navM)), { webshop: false, conversie: "lead" }));
  assert(c1.score === "niet_beoordeeld" && /menulade/.test(c1.toelichting), `menulade zonder gevonden knop: Niet beoordeeld, geen Onvoldoende (${c1.score})`);
  const c1b = zie(controleerNavigatie(m(pagina(`${D}/`, "home", navD, { ...navM, nav: { ...navM.nav, zichtbaar: true }, elementen: [el("E1", ["nav"], "Banken", { y: 60 })] })), { webshop: false, conversie: "lead" }));
  assert(c1b.bewijs.every((b) => !/""/.test(b.citaat)) && c1b.bewijs.some((b) => /Banken/.test(b.citaat)), `#1 citeert een navigatielink met tekst, geen lege (${JSON.stringify(c1b.bewijs.map((b) => b.citaat))})`);

  // #2: de sitebrede wrapper van een reviewwidget (lange tekst, schermhoog) is geen review boven de vouw; een element
  // zonder tekst ("div") is geen citaat; zonder zichtbare beoordeling hoogstens Voldoende.
  const home = leegFeiten(`${D}/`, "desktop", {
    telLink: "tel:0200000000", reviewMarkup: ["jdgm"],
    elementen: [
      el("E39", ["review"], "Skip to content SUMMERSALE Bespaar 10% tot 31 december! Code: ZOMER10 Schoenen Gratis verzending vanaf $70", { tag: "body", y: 0, hoogte: 5000 }),
      el("E40", ["review"], "", { y: 50, hoogte: 0, zichtbaar: false, bovenVouw: false }),
      el("E9", ["contact"], "0200000000", { y: 20 }),
    ],
  });
  const c2 = zie(controleerVertrouwen(m(pagina(`${D}/`, "home", home, null))));
  assert(!c2.bewijs.some((b) => b.signaal === "review_boven_vouw") && !c2.bewijs.some((b) => b.citaat === "div" || /Skip to content/.test(b.citaat)), `#2: geen sitebrede wrapper en geen "div" als reviewbewijs (${JSON.stringify(c2.bewijs.map((b) => b.citaat))})`);
  assert(c2.score === "voldoende" && c2.bewijs.some((b) => /Judge\.me/.test(b.citaat)), `#2: een widget alleen in de code geeft hoogstens Voldoende, met de aanbieder (${c2.toelichting})`);
  const metScore = { ...home, elementen: [...home.elementen, el("E46", ["review"], "57 reviews", { y: 560, hoogte: 25 })] };
  assert(zie(controleerVertrouwen(m(pagina(`${D}/`, "home", metScore, null)))).bewijs.some((b) => b.signaal === "review_boven_vouw" && b.citaat === "57 reviews"), "#2: een kort element met een zichtbare beoordeling is wel een review boven de vouw");
}

// ── De extractie in de browser (brontekst; het gedrag zelf toetst scripts/check-website-extractie.ts met Chromium) ─
console.log("extractie (bron)");
{
  assert(/querySelectorAll\('button, a, summary/.test(EXTRACTIE_BRON), "de menuknop wordt ook in <summary> gezocht (Dawn-thema's)");
  assert(/menuLade/.test(EXTRACTIE_BRON), "de extractie meldt een menulade");
  assert(/w <= 0\) return false/.test(EXTRACTIE_BRON) && /c\.indexOf\("mandje"\) < 0/.test(EXTRACTIE_BRON), "prijzen van 0 en uit het mandje worden niet geregistreerd");
  assert(/t\.length > 200/.test(EXTRACTIE_BRON) && /0\.4 \* H/.test(EXTRACTIE_BRON), "een reviewelement hoogstens 200 tekens en 40% van het scherm");
  assert(/announcement/.test(EXTRACTIE_BRON), "aankondigingsbalken worden als USP gelezen");
  assert(!/klassen\(el\), 60\)/.test(EXTRACTIE_BRON), "filters en sorteren citeren nooit een klassenaam");
  assert(/productOffers/.test(EXTRACTIE_BRON) && /productAfbeeldingen/.test(EXTRACTIE_BRON) && /hoofdTekst/.test(EXTRACTIE_BRON), "alle offers, afbeeldingen, beschrijving en het hoofdgedeelte gaan mee");
}

// ── Invarianten over alle oordelen hierboven en een volledige meting ──────
console.log("invarianten");
{
  const volledig = vasteControles(m(
    pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { tekst: "Welkom" }), leegFeiten(`${D}/`, "mobiel", { tekst: "Welkom" })),
    pagina(`${D}/products/x`, "pdp", leegFeiten(`${D}/products/x`, "desktop", { tekst: "X", elementen: [el("E1", ["cta"], "Add to cart", { y: 2000, bovenVouw: false })] }), leegFeiten(`${D}/products/x`, "mobiel", { tekst: "X" })),
  ), shop);
  alle.push(...Object.values(volledig));
  for (const o of alle) {
    if (o.score === "onvoldoende") assert(o.bewijs.length > 0, `#${o.punt} Onvoldoende heeft bewijs (${o.toelichting.slice(0, 80)})`);
    assert(o.bewijs.every((b) => geldigCitaat(b.citaat)), `#${o.punt}: elk citaat is een echt citaat (${JSON.stringify(o.bewijs.map((b) => b.citaat))})`);
  }
}

// ── 5. Paginakeuze ─────────────────────────────────────────────────────────
console.log("5. Paginakeuze");
{
  assert(isTestAdres(`${D}/collections/test-all`) && isTestAdres(`${D}/collections/copy-of-banken`) && !isTestAdres(`${D}/collections/banken`) && !isTestAdres(`${D}/collections/testimonials-tafels`), "een testcollectie herkend, een gewone niet");
  const keuze = kiesStartpaginas({
    website: "https://www.meubelhuis.example",
    eindadressen: [],
    creaties: [
      { final_urls: [`${D}/collections/kussens`], cost: 900, campaign_name: "Kussens (gepauzeerd)" },
      { final_urls: [`${D}/collections/test-all`], cost: 800, campaign_name: "Shopping" },
      { final_urls: [`${D}/collections/banken`], cost: 300, campaign_name: "Shopping" },
      { final_urls: [`${D}/collections/tafels`], cost: 200, campaign_name: "Zoeken" },
    ],
    actieveCampagnes: new Set(["Shopping", "Zoeken"]),
  });
  assert(JSON.stringify(keuze.landingspaginas) === JSON.stringify([`${D}/collections/banken`, `${D}/collections/tafels`]), `geen testcollectie en geen pagina van een niet-lopende campagne (${JSON.stringify(keuze.landingspaginas)})`);
  const zonderLijst = kiesStartpaginas({ website: "https://www.meubelhuis.example", eindadressen: [], creaties: [{ final_urls: [`${D}/collections/kussens`], cost: 900, campaign_name: "Kussens (gepauzeerd)" }] });
  assert(zonderLijst.landingspaginas.length === 1, "zonder lijst met lopende campagnes telt elke campagne (zoals voorheen)");
  const home = leegFeiten(`${D}/`, "desktop", { nav: { aanwezig: true, zichtbaar: true, topItems: 2, links: [{ tekst: "Test", href: `${D}/collections/test-all`, zichtbaar: true }, { tekst: "Banken", href: `${D}/collections/banken`, zichtbaar: true }] } });
  assert(kandidaatPlp(home, "meubelhuis.example", new Set()) === `${D}/collections/banken`, "de categoriepagina uit het menu is geen testcollectie");
}

// ── Review 17 december 2026 (na de derde ronde) ───────────────────────────
// Elke toets hieronder faalde op d884edc.
console.log("R. Review na de derde ronde");
{
  // R1. Een vreemde offer-URL in de JSON-LD van de site laat de audit niet crashen.
  const vreemd = leegFeiten(`${D}/products/lamp`, "desktop", {
    h1: "Lamp", tekst: "Lamp", jsonLd: ld({ productOffers: [{ prijs: 120, valuta: "USD", sku: null, url: `${D}/products/lamp?variant=12(3`, beschikbaarheid: "InStock" }] }),
    elementen: [el("E1", ["prijs"], "$120.00", { y: 300 }), el("E2", ["cta"], "Add to cart", { y: 400, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })],
  });
  let fout: unknown = null;
  try {
    vasteControles(m(pagina(`${D}/products/lamp`, "pdp", vreemd, null)), { ...shop, feedId: "shopify_US_1_123", feedPrijs: 120 });
    assert(offerVanFeeditem(vreemd, { ...shop, feedId: "shopify_US_1_123" }) === null, "R1: een niet-numeriek variant-id hoort bij geen feeditem");
  } catch (e) { fout = e; }
  assert(fout === null, `R1: "?variant=12(3" in de JSON-LD laat de controles niet crashen (${String(fout)})`);
  const offer = (variant: string) => ({ ...vreemd, jsonLd: ld({ productOffers: [{ prijs: 120, valuta: "USD", sku: null, url: `${D}/products/lamp?variant=${variant}`, beschikbaarheid: "InStock" }] }) });
  assert(!!offerVanFeeditem(offer("123"), { ...shop, feedId: "shopify_US_1_123" }) && !offerVanFeeditem(offer("12"), { ...shop, feedId: "shopify_US_1_123" }), "R1: het variant-id telt als los getal in het item-id");

  // R2. De prijs telt alleen als de bezoeker hem ziet (boven de vouw); een prijs alleen in de JSON-LD niet.
  const opAanvraag = leegFeiten(`${D}/products/kast`, "desktop", {
    h1: "Kast", tekst: "Kast\nCall for price", tekstLengte: 2000, afbeeldingen: { groot: 4, altSrc: [] },
    jsonLd: ld({ productPrijs: 999, productValuta: "USD", productOffers: [{ prijs: 999, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }),
    elementen: [el("E2", ["cta"], "Add to cart", { y: 400, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })],
  });
  const r2 = zie(controleerInformatie(m(pagina(`${D}/products/kast`, "pdp", opAanvraag, null)), shop));
  assert(!r2.bewijs.some((b) => b.signaal === "prijs") && r2.score === "onvoldoende" && /geen zichtbare prijs/.test(r2.toelichting), `R2: "Call for price" met alleen een JSON-LD-prijs is geen zichtbare prijs (${r2.score}: ${r2.toelichting})`);
  const onder = { ...opAanvraag, elementen: [...opAanvraag.elementen, el("E3", ["prijs"], "$999.00", { y: 1400, bovenVouw: false, context: ["main"] })] };
  const r2b = zie(controleerInformatie(m(pagina(`${D}/products/kast`, "pdp", onder, null)), shop));
  assert(!r2b.bewijs.some((b) => b.signaal === "prijs") && /niet boven de vouw/.test(r2b.toelichting), `R2: een prijs alleen onder de vouw telt niet, en de toelichting zegt dat (${r2b.toelichting})`);

  // R3. Een zin die zegt dat de informatie ontbreekt of later komt, telt niet als verzending of levertijd.
  const balkHome = leegFeiten(`${D}/`, "desktop", { tekst: "Welkom. Free shipping on orders over $60", elementen: [el("E1", ["usp"], "Free shipping on orders over $60", { y: 10 })] });
  const leeg = leegFeiten(`${D}/products/stoel`, "desktop", {
    h1: "Stoel", tekstLengte: 2000, jsonLd: ld(),
    tekst: "Free shipping on orders over $60\nStoel\n$250.00\nTax included. Shipping calculated at checkout.\nYour delivery window is confirmed once you place your order.",
    hoofdTekst: "Stoel\n$250.00\nTax included. Shipping calculated at checkout.\nYour delivery window is confirmed once you place your order.",
    elementen: [el("E1", ["usp"], "Free shipping on orders over $60", { y: 10 }), el("E2", ["prijs"], "$250.00", { y: 300 }), el("E3", ["cta"], "Add to cart", { y: 400, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })],
  });
  const r3 = zie(controleerInformatie(m(pagina(`${D}/`, "home", balkHome, null), pagina(`${D}/products/stoel`, "pdp", leeg, null)), shop));
  const vz3 = r3.bewijs.find((b) => b.signaal === "verzending");
  assert(!r3.bewijs.some((b) => b.signaal === "levertijd") && /Ontbreekt: .*levertijd/.test(r3.toelichting), `R3: "delivery window is confirmed once you order" is geen levertijd (${r3.toelichting})`);
  assert(!!vz3 && !/calculated/i.test(vz3.citaat) && /\$60/.test(vz3.citaat), `R3: "Shipping calculated at checkout." is geen verzendbewijs, de sitebrede belofte wel (${vz3?.citaat})`);

  // R4. Een maat- of stijlkiezer is nooit de primaire CTA; een koopknop gaat voor op een optieknop.
  const kiezer = leegFeiten(`${D}/products/jas`, "desktop", {
    elementen: [
      el("E1", ["cta"], "Choose size", { y: 400, breedte: 300, hoogte: 50, knopachtig: true, contrast: 8, context: ["main", "productformulier"] }),
      el("E2", ["cta"], "Add to cart", { y: 520, breedte: 300, hoogte: 50, knopachtig: true, contrast: 8, context: ["main", "productformulier"] }),
    ],
  });
  assert(primaireCta(kiezer, shop)?.dominant.tekst === "Add to cart", `R4: "Choose size" boven "Add to cart" is geen CTA (${primaireCta(kiezer, shop)?.dominant.tekst})`);
  const kies = { ...kiezer, elementen: kiezer.elementen.map((e) => e.id === "E1" ? { ...e, tekst: "Kies je maat" } : e) };
  assert(primaireCta(kies, shop)?.dominant.tekst === "Add to cart", "R4: \"Kies je maat\" is geen CTA");
  const opties = { ...kiezer, elementen: kiezer.elementen.map((e) => e.id === "E1" ? { ...e, tekst: "Choose options" } : e) };
  assert(primaireCta(opties, shop)?.dominant.tekst === "Add to cart", "R4: in het productformulier gaat een koopknop voor op een optieknop");

  // R5. Twee beloften met dezelfde eenheid en een komma zijn geen afteller.
  assert(!isAfteller("Ships in 5 days, 30 day returns") && isConcreet("Ships in 5 days, 30 day returns"), "R5: \"Ships in 5 days, 30 day returns\" is een concrete belofte, geen afteller");
  assert(isAfteller("3 DAYS 05 HRS 12 MIN") && isAfteller("2 dagen 3 uur") && isAfteller("Sale ends 02:14:51"), "R5: een echte afteller blijft herkend");
  const r5 = uspsOp(leegFeiten(`${D}/`, "desktop", { elementen: [el("E1", ["usp"], "Ships in 5 days, 30 day returns", { y: 20 })] }));
  assert(r5.length === 1 && r5[0].tekst === "Ships in 5 days, 30 day returns", `R5: de belofte blijft heel (${JSON.stringify(r5.map((u) => u.tekst))})`);

  // R6. Bij dubbele USP's blijft de versie met de meeste inhoud.
  for (const volgorde of [["Free shipping", "Free shipping on orders over $75"], ["Free shipping on orders over $75", "Free shipping"]]) {
    const u = uspsOp(leegFeiten(`${D}/`, "desktop", { elementen: volgorde.map((t, i) => el(`E${i}`, ["usp"], t, { y: 20 + i })) }));
    assert(u.length === 1 && u[0].tekst === "Free shipping on orders over $75", `R6: de belofte met het bedrag blijft (${JSON.stringify(u.map((x) => x.tekst))})`);
  }
  const voorvoegsel = uspsOp(leegFeiten(`${D}/`, "desktop", { elementen: [el("E1", ["usp"], "FREE SHIPPING OVER $50", { y: 20 }), el("E2", ["usp"], "Wollen sokken FREE SHIPPING OVER $50", { y: 30 })] }));
  assert(voorvoegsel.length === 1 && voorvoegsel[0].tekst === "FREE SHIPPING OVER $50", "R6: alleen langer (een productnaam ervoor) is geen inhoud");
  const r6 = zie(controleerUsps(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { elementen: [el("E1", ["usp"], "Free shipping", { y: 20 }), el("E2", ["usp"], "Free shipping on orders over $75", { y: 900, bovenVouw: false })] }), null))));
  assert(/over \$75/.test(r6.toelichting), `R6: #8 noemt de belofte met het bedrag (${r6.toelichting})`);

  // R7. Een testwoord midden in een productnaam is geen testadres.
  for (const u of ["/products/ph-test-strips", "/products/draft-beer-tap", "/products/crash-test-dummy", "/collections/temp-control", "/collections/latest-arrivals"]) assert(!isTestAdres(`${D}${u}`), `R7: geen testadres: ${u}`);
  for (const u of ["/collections/test", "/collections/test-all", "/collections/copy-of-banken", "/products/bank-copy", "/collections/draft"]) assert(isTestAdres(`${D}${u}`), `R7: wel een testadres: ${u}`);

  // R8. Een prijs in een andere valuta (of een pagina met meer valuta) wordt niet met de feed vergeleken.
  const markets = leegFeiten(`${D}/products/fles`, "desktop", {
    h1: "Fles 1 liter", tekst: "Fles 1 liter", tekstLengte: 400,
    jsonLd: ld({ productOffers: [{ prijs: 20, valuta: "USD", sku: "FL-9", url: null, beschikbaarheid: "InStock" }, { prijs: 20, valuta: "AUD", sku: "FL-9", url: null, beschikbaarheid: "InStock" }] }),
    elementen: [el("E1", ["prijs"], "$20.00", { y: 300 }), el("E2", ["cta"], "Add to cart", { y: 400, knopachtig: true, contrast: 6 })],
  });
  const r8 = zie(controleerInformatie(m(pagina(`${D}/products/fles`, "pdp", markets, null)), { ...shop, feedId: "FL-9", feedPrijs: 29.95, feedValuta: "AUD" }));
  assert(!(r8.opmerkingen ?? []).some((o) => /wijkt/.test(o)) && (r8.opmerkingen ?? []).some((o) => /niet met de productfeed vergeleken/.test(o)), `R8: meer valuta op de pagina: niet vergeleken (${JSON.stringify(r8.opmerkingen)})`);
  const usd = { ...markets, jsonLd: ld({ productOffers: [{ prijs: 20, valuta: "USD", sku: "FL-9", url: null, beschikbaarheid: "InStock" }] }) };
  const r8b = zie(controleerInformatie(m(pagina(`${D}/products/fles`, "pdp", usd, null)), { ...shop, feedId: "FL-9", feedPrijs: 29.95, feedValuta: "AUD" }));
  assert(!(r8b.opmerkingen ?? []).some((o) => /wijkt/.test(o)), "R8: USD op de pagina, AUD in de feed: geen afwijking gemeld");
  const r8c = zie(controleerInformatie(m(pagina(`${D}/products/fles`, "pdp", usd, null)), { ...shop, feedId: "FL-9", feedPrijs: 29.95, feedValuta: "USD" }));
  assert((r8c.opmerkingen ?? []).some((o) => /wijkt/.test(o)), "R8: dezelfde valuta: het verschil wordt wel gemeld");

  // R9. Gewone tekst met een streepje of een inch-teken is geen klassenaam.
  for (const t of ["30-day returns", "free 30-day returns", "in-stock", "x-large", "e-bike", "Mattress 12'' thick"]) assert(geldigCitaat(t), `R9: geldig citaat: ${t}`);
  for (const t of ["js-filter", "grid__item", "mobile-facets__details", "product-card-wrapper"]) assert(!geldigCitaat(t), `R9: een klassenaam blijft ongeldig: ${t}`);
  const r9 = uspsOp(leegFeiten(`${D}/`, "desktop", { elementen: [el("E1", ["usp"], "free 30-day returns", { y: 20 })] }));
  assert(r9.length === 1 && r9[0].concreet, "R9: een kleingeschreven belofte met een streepje blijft een USP");

  // R10. De extractie en de controle gebruiken dezelfde grens voor de menuknop.
  const navD = leegFeiten(`${D}/`, "desktop", { nav: { aanwezig: true, zichtbaar: true, topItems: 6, links: [{ tekst: "Banken", href: `${D}/collections/banken`, zichtbaar: true }] }, elementen: [el("E1", ["nav"], "Banken", { y: 60 })] });
  const navM = leegFeiten(`${D}/`, "mobiel", { nav: { aanwezig: true, zichtbaar: false, topItems: 6, links: [] }, menuknop: { zichtbaar: true, y: 280, elementId: "E5" }, elementen: [el("E5", ["menuknop"], "Menu", { y: 280 })] });
  const r10 = zie(controleerNavigatie(m(pagina(`${D}/`, "home", navD, navM)), { webshop: false, conversie: "lead" }));
  assert(menuknopBovenaan(280, 844) && r10.bewijs.some((b) => b.signaal === "menuknop_mobiel" && b.citaat === "Menu") && r10.score !== "onvoldoende", `R10: een menuknop op 280 px van 844 die de extractie vond, keurt de controle niet af (${r10.score}: ${r10.toelichting})`);
  assert(/cfg\.menuknopPx/.test(EXTRACTIE_BRON) && !/0\.35 \* H\)/.test(EXTRACTIE_BRON), "R10: de extractie leest de grens uit de configuratie");

  // R11. Een knop waarvan maar een paar pixels boven de vouw staan: de toelichting zegt dat.
  const net = leegFeiten(`${D}/products/bank`, "desktop", { elementen: [el("E1", ["cta"], "Add to cart", { y: 760, breedte: 300, hoogte: 58, knopachtig: true, contrast: 8, context: ["main", "productformulier"] })] });
  const r11 = zie(controleerCta(m(pagina(`${D}/products/bank`, "pdp", net, null)), shop));
  assert(/net boven de vouw: 8 van 58 px/.test(r11.toelichting), `R11: "boven de vouw" bij 8 px zegt hoeveel er zichtbaar is (${r11.toelichting})`);

  // R12. De opsomming bij #8 zet de concrete beloften apart.
  const r12 = zie(controleerUsps(m(pagina(`${D}/`, "home", leegFeiten(`${D}/`, "desktop", { elementen: [
    el("E1", ["usp"], "Best price guarantee", { y: 20 }), el("E2", ["usp"], "Free shipping over $50", { y: 900, bovenVouw: false }),
  ] }), null))));
  const concreetDeel = (r12.toelichting.match(/concreet: ([^;)]*)/) ?? [])[1] ?? "";
  assert(/Free shipping over \$50/.test(concreetDeel) && !/Best price/.test(concreetDeel), `R12: een niet-concrete belofte staat niet onder "concreet" (${r12.toelichting})`);

  // R13. Het bewijs voor de beschrijving is meer dan een kopwoord.
  const besch = leegFeiten(`${D}/products/bank`, "desktop", { h1: "Bank", tekst: "Bank\nOverview\nLange tekst", tekstLengte: 3000, jsonLd: ld(), elementen: [el("E1", ["prijs"], "$900.00", { y: 300 }), el("E2", ["cta"], "Add to cart", { y: 400, knopachtig: true, contrast: 6 })] });
  const r13 = zie(controleerInformatie(m(pagina(`${D}/products/bank`, "pdp", besch, null)), shop)).bewijs.find((b) => b.signaal === "beschrijving");
  assert(!!r13 && r13.citaat !== "Overview" && /3000 tekens/.test(r13.citaat), `R13: de beschrijving noemt de hoeveelheid tekst (${r13?.citaat})`);
}

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle tegenvoorbeelden van de jury (derde ronde) groen.");
