// Tegenvoorbeelden uit de jury van 18 december 2026 (Second Opinion, ronde 5, website-punten #1-8). Verzonnen pagina's op
// .example-domeinen: geen klantnaam, geen echte bedragen of paginateksten. De tegenvoorbeelden van de vorige ronde
// (__website_jury_1217c_test.ts: prijs uit het mandje, afteller als USP, Checkout als knop, R11 "8 van 58 px") blijven
// daar staan en moeten groen blijven; de nieuwe staan hier, elk met de tegenhanger die NIET mag doorschieten.
//
//   1. #3 en #4 per viewport en met zichtbaarheid: een knop waarvan minder dan de helft boven de vouw staat telt niet als
//      boven de vouw; het scherm met het grootste kostenaandeel weegt; #3 en #4 noemen per viewport dezelfde knop; #4
//      oordeelt over bestaan en duidelijkheid, #3 over de positie, met de oorzaak (wat er tussen prijs en knop staat).
//   2. Vertrouwen buiten Nederland: Engelse ratingzinnen, telefoonnummers per land, BBB/accredited, alle tel-links.
//   3. USP's: een tekst met een code of einddatum is een promotie; herkomst en keurmerk zijn concreet; 'trusted by N',
//      doorgestreepte prijs, garantie en chat tellen; een verzenddrempel ver onder de productprijs is geen onderscheid.
//   4. Markt: de renderer krijgt de locale van het land van het account; een zichtbaar bedrag dat niet bij de offer past
//      is geen prijsbewijs (en geen "geen prijs").
//   5. #1: apex en www zijn hetzelfde adres; het menu-item als citaat, niet de servicebalk.
//   6. Afbeeldingen: een lazy-load-galerij telt mee; te weinig zonder bewijs van afwezigheid is "niet vastgesteld".
//   7. De gemeten PDP hoort bij de producten met de meeste kosten.

import {
  controleerCta, controleerFrictie, controleerInformatie, controleerNavigatie, controleerUsps, controleerVertrouwen, echtBovenVouw,
  uspsOp, type PaginaMeting, type WebsiteMeting,
} from "./controles";
import { el, leegFeiten } from "./nep-feiten";
import { kandidaatPdp } from "./paginakeuze";
import { EXTRACTIE_BRON } from "./extractie-dom";
import { isConcreet, isPromotie, marktVan, TEKST, telefoonIn } from "./signalen";
import { voerWebsiteAuditUit } from "./audit";
import { nepRenderer } from "./renderer";
import { parseRobots } from "./robots";
import type { KlantKenmerken, PaginaFeiten, PaginaType, Viewport, WebsiteOordeel } from "./types";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const D = "https://www.tuinwinkel.example";
const shop: KlantKenmerken = { webshop: true, conversie: "transactie" };
const pagina = (url: string, type: PaginaType, desktop: PaginaFeiten | null, mobiel: PaginaFeiten | null): PaginaMeting =>
  ({ url, type, feiten: { ...(desktop ? { desktop } : {}), ...(mobiel ? { mobiel } : {}) }, redenen: {} });
const m = (...p: PaginaMeting[]): WebsiteMeting => ({ paginas: p });
const ld = (over: Partial<PaginaFeiten["jsonLd"]> = {}): PaginaFeiten["jsonLd"] => ({
  typen: ["Product"], productPrijs: null, productValuta: null, beschikbaarheid: "InStock", aggregateRating: null, breadcrumb: false, itemList: false, organisatie: false, ...over,
});
const citaten = (o: WebsiteOordeel, vp: Viewport) => o.bewijs.filter((b) => b.viewport === vp).map((b) => b.citaat);

async function main(): Promise<void> {
// ── 1. CTA en vouw per viewport ─────────────────────────────────────────────
console.log("1. #3 en #4 per viewport en met zichtbaarheid");
{
  // Maatwerk-PDP (zoals bij een meubelaccount): desktop 8 van 58 px boven de vouw, mobiel een andere knop ver eronder,
  // mobiel draagt 72% van de kosten.
  const url = `${D}/products/hoekbank`;
  const d = leegFeiten(url, "desktop", { h1: "Hoekbank", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$3,100", { y: 420, context: ["main"] }),
    el("E2", ["cta"], "Customize yours", { y: 760, breedte: 236, hoogte: 58, knopachtig: true, contrast: 12, context: ["main"] }),
  ] });
  const mob = leegFeiten(url, "mobiel", { h1: "Hoekbank", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$3,100", { y: 700, context: ["main"] }),
    el("E3", ["cta"], "Choose layout", { y: 1483, bovenVouw: false, breedte: 350, hoogte: 38, knopachtig: true, contrast: 10, context: ["main"] }),
  ] });
  const k = { ...shop, mobielAandeel: 0.72 };
  const meting = m(pagina(url, "pdp", d, mob));
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score !== "goed", `meubel-PDP: #4 is niet Goed bij 8 van 58 px op desktop en de knop onder de vouw op mobiel (${c4.score}: ${c4.toelichting})`);
  assert(/8 van 58 px/.test(c4.toelichting) || /8 van 58 px/.test(c3.toelichting), "de 8 van 58 px staat erbij (tegenvoorbeeld R11 van de vorige ronde)");
  assert(citaten(c4, "mobiel").includes("Choose layout") && citaten(c3, "mobiel").includes("Choose layout"), `#3 en #4 noemen op mobiel dezelfde knop (#4 ${JSON.stringify(citaten(c4, "mobiel"))}, #3 ${JSON.stringify(citaten(c3, "mobiel"))})`);
  assert(c3.score === "onvoldoende" && /72%/.test(c3.toelichting), `#3 Onvoldoende, met het kostenaandeel van mobiel (${c3.toelichting})`);
  assert(!echtBovenVouw(d.elementen[1], d), "echtBovenVouw: 8 van 58 px is niet boven de vouw");
}
{
  // Drinkfles-PDP: desktop 1 van 47 px, mobiel op 1213 px, mobiel 83% van de kosten.
  const url = `${D}/products/fles`;
  const vp = (v: Viewport, y: number) => leegFeiten(url, v, { h1: "Fles", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$49.95", { y: v === "desktop" ? 500 : 900, bovenVouw: v === "desktop", context: ["main"] }),
    el("E2", ["cta"], "ADD TO CART", { y, bovenVouw: y < (v === "desktop" ? 768 : 844), breedte: 335, hoogte: 47, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
  ] });
  const k = { ...shop, mobielAandeel: 0.83 };
  const meting = m(pagina(url, "pdp", vp("desktop", 767), vp("mobiel", 1213)));
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score === "voldoende", `fles-PDP: #4 is niet Goed (en niet Onvoldoende op de positie alleen) (${c4.score}: ${c4.toelichting})`);
  assert(/vaste koop(knop|balk)/i.test(c4.toelichting), `#4 adviseert een vaste koopknop op mobiel (${c4.toelichting})`);
  assert(c3.score === "onvoldoende", `#3 Onvoldoende: de knop staat op mobiel onder de vouw en mobiel is 83% van de kosten (${c3.toelichting})`);
}
{
  // Vuurtafel-PDP: twee keuzes en een upsellblok vóór de knop; de knop staat op beide schermen onder de vouw.
  const url = `${D}/products/vuurtafel`;
  const vp = (v: Viewport) => {
    const H = v === "desktop" ? 768 : 844;
    const y0 = v === "desktop" ? 0 : 900;
    return leegFeiten(url, v, { h1: "Vuurtafel", jsonLd: ld(), elementen: [
      el("E1", ["prijs"], "$1,200.00", { y: y0 + 380, bovenVouw: y0 + 380 < H, context: ["main"] }),
      el("E2", ["cta", "kiezer"], "Size: 42 in", { y: y0 + 520, bovenVouw: y0 + 520 < H, context: ["main", "productformulier"] }),
      el("E3", ["cta", "kiezer"], "Fuel: Propane", { y: y0 + 600, bovenVouw: y0 + 600 < H, context: ["main", "productformulier"] }),
      el("E4", ["upsell"], "Complete Your Set", { y: y0 + 700, bovenVouw: y0 + 700 < H, hoogte: 260, context: ["main", "productformulier"] }),
      el("E5", ["cta"], "ADD TO CART", { y: y0 + 1027, bovenVouw: false, breedte: 312, hoogte: 54, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
    ] });
  };
  const meting = m(pagina(url, "pdp", vp("desktop"), vp("mobiel")));
  const k = { ...shop, mobielAandeel: 0.48 };
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score === "goed" || c4.score === "voldoende", `vuurtafel-PDP: #4 Goed of Voldoende, geen tweede Onvoldoende op hetzelfde vouwfeit (${c4.score}: ${c4.toelichting})`);
  assert(/Complete Your Set/.test(c3.toelichting), `#3 noemt wat er vóór de knop staat (${c3.toelichting})`);
  assert(/2 keuzes|Size: 42 in/.test(c3.toelichting), `#3 noemt de keuzes vóór de knop (${c3.toelichting})`);
  assert(c3.bewijs.some((b) => b.citaat === "Complete Your Set"), "het upsellblok staat als bewijs bij #3");
}
{
  // Tegenhanger (niet doorschieten): de knop staat op beide schermen helemaal boven de vouw, mobiel 80% van de kosten.
  const url = `${D}/products/kussen`;
  const vp = (v: Viewport) => leegFeiten(url, v, { h1: "Kussen", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$39.00", { y: 300, context: ["main"] }),
    el("E2", ["cta"], "Add to cart", { y: 420, breedte: 335, hoogte: 50, knopachtig: true, contrast: 7, context: ["main", "productformulier"] }),
  ] });
  const meting = m(pagina(url, "pdp", vp("desktop"), vp("mobiel")));
  const k = { ...shop, mobielAandeel: 0.8 };
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score === "goed", `knop volledig boven de vouw op beide schermen: #4 blijft Goed (${c4.toelichting})`);
  assert(c3.score === "goed", `en #3 ook (${c3.toelichting})`);
  assert(citaten(c4, "mobiel").includes("Add to cart") && citaten(c4, "desktop").includes("Add to cart"), "#4 citeert de knop per viewport");
}
{
  // Tegenhanger: zonder kostenaandeel blijft het oude gedrag (desktop, de knop helemaal zichtbaar: Goed).
  const url = `${D}/products/tafel`;
  const d = leegFeiten(url, "desktop", { elementen: [el("E1", ["cta"], "Add to cart", { y: 600, breedte: 300, hoogte: 50, knopachtig: true, contrast: 8, context: ["main", "productformulier"] })] });
  assert(controleerCta(m(pagina(url, "pdp", d, null)), shop).score === "goed", "alleen desktop gemeten, knop helemaal boven de vouw, geen kostenaandeel: Goed");
}

// ── 2. Vertrouwen buiten Nederland ──────────────────────────────────────────
console.log("2. Vertrouwen: rating, telefoon en keurmerk buiten Nederland");
{
  for (const t of ["4.8 from 212 Google reviews", "4.6 average · 1,204 reviews", "Rated 4.9 out of 5", "4.7 ★ 380 verified reviews"]) {
    assert(TEKST.ratingTekst.test(t), `ratingzin herkend: "${t}"`);
  }
  for (const t of ["Call 1-800-555-0100", "(212) 555-0147", "+1 415 555 0132", "02 9000 0000", "+61 3 9000 0000", "1300 000 000", "+44 20 7946 0958", "020-1234567", "+31 6 12345678"]) {
    assert(!!telefoonIn(t), `telefoonnummer herkend: "${t}"`);
  }
  for (const t of ["SKU 4006381333931", "Order 2026-12-18", "Model 1234567890", "Size 42 x 36 x 24 in", "Free shipping over $1,500"]) {
    assert(!telefoonIn(t), `geen telefoonnummer: "${t}"`);
  }
  // De hero van een meubelhomepage: rating, BBB en een telefoonnummer, allemaal boven de vouw; alleen de eerste tel-link
  // (in een verborgen menu) was onzichtbaar.
  const home = leegFeiten(`${D}/`, "desktop", {
    tekst: "Sofas and sectionals\n4.8 from 212 Google reviews · BBB A+ accredited\nCall 1-800-555-0100",
    telLink: "tel:18005550100", telLinks: ["tel:18005550100"],
    elementen: [
      el("E1", ["review"], "4.8 from 212 Google reviews", { y: 210, hoogte: 24 }),
      el("E2", ["keurmerk"], "BBB A+ accredited", { y: 210, hoogte: 24 }),
      el("E3", ["contact"], "1-800-555-0100", { y: 240, hoogte: 24, href: "tel:18005550100" }),
    ],
  });
  const c2 = controleerVertrouwen(m(pagina(`${D}/`, "home", home, null)));
  assert(c2.score === "goed", `#2 Goed met rating, keurmerk en telefoon in de hero (${c2.toelichting})`);
  assert(c2.bewijs.some((b) => b.signaal === "contact" && /1800|1-800/.test(b.citaat)), "het contactbewijs is het telefoonnummer, niet de contactpagina");
  // Zonder contactelement: het nummer in de tekst telt (een Amerikaans nummer, niet alleen Nederlandse patronen).
  const alleenTekst = { ...home, telLink: null, telLinks: [], elementen: home.elementen.filter((e) => e.id !== "E3") };
  const c2b = controleerVertrouwen(m(pagina(`${D}/`, "home", alleenTekst, null)));
  assert(c2b.bewijs.some((b) => b.signaal === "contact" && /555-0100/.test(b.citaat)), `een Amerikaans nummer in de tekst is contact (${JSON.stringify(c2b.bewijs.map((b) => b.citaat))})`);
  // De extractie: alle tel-links aflopen (niet alleen de eerste), en een ratingzin als review registreren.
  assert(/querySelectorAll\('a\[href\^="tel:"\]'\)/.test(EXTRACTIE_BRON) && /telLinks/.test(EXTRACTIE_BRON), "de extractie loopt alle tel-links af");
  assert(/ratingTekst/.test(EXTRACTIE_BRON) || /cfg\.rating/.test(EXTRACTIE_BRON), "de extractie zoekt ratingzinnen ook buiten een reviewwidget");
  assert(/bbb/i.test(EXTRACTIE_BRON) || /cfg\.keurmerkTekst/.test(EXTRACTIE_BRON), "de extractie herkent BBB/accredited als keurmerk");
}

// ── 3. USP's ────────────────────────────────────────────────────────────────
console.log("3. USP's: promotie, herkomst, trust, doorgestreepte prijs, drempel");
{
  assert(isPromotie("WINTER DEAL ON KIDS RANGE Save 10% until January 31st! • Code: WIN10"), "een korting met code en einddatum is een promotie");
  assert(isPromotie("Use code SAVE20 at checkout") && isPromotie("Sale ends Sunday") && isPromotie("10% korting t/m 31 januari"), "code of einddatum: promotie");
  // Tegenvoorbeelden van de vorige ronde: een sale zonder code of einddatum blijft een concrete belofte.
  assert(!isPromotie("CHRISTMAS SALE · SAVE UP TO 30%") && isConcreet("CHRISTMAS SALE · SAVE UP TO 30%"), "een sale zonder code of einddatum blijft een concrete USP (vorige ronde)");
  assert(!isPromotie("30 day returns") && !isPromotie("Free shipping on orders over $75"), "een gewone belofte is geen promotie");
  assert(isConcreet("Certified Australian Made & Owned") && isConcreet("Made in the USA") && isConcreet("BBB A+ accredited"), "herkomst en keurmerk zijn concreet");
  const home = leegFeiten(`${D}/`, "desktop", { elementen: [
    el("E1", ["usp"], "FREE SHIPPING ON ALL ORDERS OVER $75 AUSTRALIA WIDE", { y: 10 }),
    el("E2", ["usp"], "WINTER DEAL ON KIDS RANGE Save 10% until January 31st! • Code: WIN10", { y: 10 }),
    el("E3", ["usp"], "Certified Australian Made & Owned Designed and made in Victoria", { y: 40 }),
    el("E4", ["usp"], "4 DAYS 2 HRS 10 MIN", { y: 10 }),
  ] });
  const u = uspsOp(home);
  assert(!u.some((x) => /WIN10/.test(x.tekst)), `de promotie met code telt niet als USP (${JSON.stringify(u.map((x) => x.tekst))})`);
  assert(u.some((x) => /Australian Made/.test(x.tekst) && x.concreet), "herkomst telt als concrete USP");
  assert(!u.some((x) => /DAYS/.test(x.tekst)), "de afteller telt nog steeds niet (vorige ronde)");
  const o8 = controleerUsps(m(pagina(`${D}/`, "home", home, null)));
  assert(/promotie/i.test(o8.toelichting + (o8.opmerkingen ?? []).join(" ")), `#8 noemt de promotie apart (${o8.toelichting})`);
}
{
  // Vuurtafel-PDP: trust, doorgestreepte prijs, garantie en chat in de hoofdinhoud; gratis verzending vanaf $99 bij een
  // product van $1.200 is geen onderscheid. "Live Chat" in het menu telt (vorige ronde) nog steeds niet.
  const url = `${D}/products/vuurtafel`;
  const pdp = leegFeiten(url, "desktop", { h1: "Vuurtafel", jsonLd: ld({ productOffers: [{ prijs: 1200, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [
    el("E1", ["usp"], "Free Shipping On Orders Over $99", { y: 10 }),
    el("E2", ["nav"], "Live Chat", { y: 60 }),
    el("E3", ["usp"], "Trusted by over 50,000 backyard owners", { y: 300, context: ["main"] }),
    el("E4", ["prijs"], "$1,200.00", { y: 380, context: ["main"] }),
    el("E5", ["doorgestreept"], "$1,450.00", { y: 380, context: ["main"] }),
    el("E6", ["usp"], "Lifetime warranty on the burner", { y: 460, context: ["main"] }),
    el("E7", ["usp"], "Live Chat with a fire pit expert", { y: 500, context: ["main"] }),
  ] });
  const u = uspsOp(pdp);
  assert(u.length >= 4, `minstens 4 USP's (${JSON.stringify(u.map((x) => x.tekst))})`);
  assert(u.some((x) => /Trusted by over 50,000/.test(x.tekst)), "'Trusted by over N' telt als USP");
  assert(u.some((x) => /17% korting|doorgestreept/i.test(x.tekst)), "een doorgestreepte prijs telt als korting (17%)");
  assert(!u.some((x) => x.tekst === "Live Chat"), "'Live Chat' uit het menu telt niet (vorige ronde)");
  const o8 = controleerUsps(m(pagina(url, "pdp", pdp, null)));
  assert(/Trusted by over 50,000/.test(o8.toelichting), `#8 noemt 'Trusted by over N' (${o8.toelichting})`);
  const verzend = u.find((x) => /Over \$99/.test(x.tekst));
  assert(!verzend || !verzend.concreet || /geen onderscheid/.test(o8.toelichting + (o8.opmerkingen ?? []).join(" ")), `een verzenddrempel van $99 bij een product van $1.200 is geen onderscheid (${o8.toelichting})`);
  // Tegenhanger: bij een product van $49,95 is gratis verzending vanaf $75 wel onderscheidend.
  const fles = leegFeiten(`${D}/products/fles`, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 49.95, valuta: "AUD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [el("E1", ["usp"], "Free shipping on orders over $75", { y: 10 })] });
  const o8b = controleerUsps(m(pagina(`${D}/products/fles`, "pdp", fles, null)));
  assert(!/geen onderscheid/.test(o8b.toelichting + (o8b.opmerkingen ?? []).join(" ")) && /concreet: "Free shipping on orders over \$75"/.test(o8b.toelichting), `drempel boven de productprijs blijft concreet (${o8b.toelichting})`);
}

{
  // Naspel (19 december): op een homepage met doorgestreepte prijzen in de producttegels is dat geen USP van de winkel; op
  // de PDP telt alleen de doorgestreepte prijs naast de prijs van het product zelf (niet die van een accessoire).
  const home = leegFeiten(`${D}/`, "desktop", { elementen: [
    el("E1", ["prijs"], "$1,198.00", { y: 2900, x: 160, bovenVouw: false, context: ["main"] }), el("E2", ["prijs", "doorgestreept"], "$1,450.00", { y: 2900, x: 60, bovenVouw: false, context: ["main"] }),
    el("E3", ["doorgestreept"], "$3,100.00", { y: 2968, x: 480, bovenVouw: false, context: ["main"] }),
  ] });
  assert(!uspsOp(home).some((u) => /doorgestreepte/.test(u.tekst)), "doorgestreepte prijzen in producttegels op de homepage zijn geen USP");
  const pdp = leegFeiten(`${D}/products/vuurtafel`, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 1200, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [
    el("E1", ["prijs"], "$1,200.00", { y: 459, x: 890, context: ["main"] }), el("E2", ["prijs", "doorgestreept"], "$1,450.00", { y: 462, x: 786, context: ["main"] }),
    el("E3", ["prijs"], "$199.00", { y: 973, x: 800, context: ["main"] }), el("E4", ["doorgestreept"], "$249.00", { y: 973, x: 860, context: ["main"] }),
  ] });
  const k = uspsOp(pdp).filter((u) => /doorgestreepte/.test(u.tekst));
  assert(k.length === 1 && /1,450\.00 naar \$1,200\.00 \(17% korting\)/.test(k[0].tekst), `één korting, bij het product zelf (${JSON.stringify(k.map((u) => u.tekst))})`);
}
{
  // Naspel: accessoires met alleen een prijs vóór de knop zijn extra producten, geen variantkeuzes; de productprijs bovenaan
  // is het begin van het stuk tussen prijs en knop.
  const url = `${D}/products/vuurtafel`;
  const f = leegFeiten(url, "desktop", { elementen: [
    el("E1", ["prijs"], "$1,200.00", { y: 459, context: ["main"] }),
    el("E2", ["kiezer"], "1. Choose Table Top Size", { y: 573, context: ["main"] }),
    ...["$199.00", "$179.00", "$129.00", "$119.00", "$89.00"].map((t, i) => el(`E${3 + i}`, ["kiezer"], t, { y: 918, x: 786 + 92 * i, context: ["main"] })),
    el("E9", ["prijs"], "$199.00", { y: 973, context: ["main"] }),
    el("E10", ["cta"], "ADD TO CART", { y: 1027, bovenVouw: false, breedte: 312, hoogte: 54, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
  ] });
  const c3 = controleerFrictie(m(pagina(url, "pdp", f, null)), shop);
  assert(/1 keuze \("1\. Choose Table Top Size"\)/.test(c3.toelichting) && /5 extra producten/.test(c3.toelichting) && !/keuzes \("\$/.test(c3.toelichting), `#3 noemt de keuze en de 5 extra producten apart (${c3.toelichting})`);
}

// ── 4. Markt: locale en prijs ───────────────────────────────────────────────
console.log("4. Markt: locale van het land, prijs alleen als hij bij de offer past");
{
  assert(marktVan({ valuta: "AUD", domein: "winkel.example" }).locale === "en-AU", "AUD: en-AU");
  assert(marktVan({ valuta: "USD", domein: "winkel.example" }).locale === "en-US", "USD: en-US");
  assert(marktVan({ valuta: "EUR", domein: "winkel.example.nl" }).locale === "nl-NL" && marktVan({ valuta: "EUR", domein: "winkel.example.de" }).locale === "de-DE", "EUR volgt het land van het domein");
  assert(marktVan({ valuta: null, domein: "winkel.com.au" }).locale === "en-AU", "zonder valuta: het land van het domein");
  assert(marktVan({ valuta: null, domein: null }).locale === "nl-NL", "niets bekend: nl-NL zoals voorheen");
  const bron = readFileSync(join(__dirname, "renderer-playwright.ts"), "utf8");
  assert(/locale: v\.locale/.test(bron) && /Accept-Language/.test(bron) && !/locale: "nl-NL"/.test(bron), "de renderer gebruikt de locale en Accept-Language van het verzoek, niet vast nl-NL");
}
{
  // Een prijs in een andere valuta op de pagina ($33 / $40) terwijl de offer 49,95 AUD is: geen prijsbewijs, wel een
  // opmerking, en #5 zakt niet naar Onvoldoende op "geen zichtbare prijs".
  const url = `${D}/products/fles`;
  const basis = (prijs: string) => leegFeiten(url, "desktop", { h1: "Fles", tekstLengte: 2000, tekst: "Fles\nIn stock",
    jsonLd: ld({ productOffers: [{ prijs: 49.95, valuta: "AUD", sku: "FL-1", url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: 5, productBeschrijving: 400, aggregateRating: { waarde: 4.8, aantal: 90 } }),
    elementen: [
      el("E1", ["prijs"], prijs, { y: 300, context: ["main"] }),
      el("E2", ["cta"], "Add to cart", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
    ] });
  const vreemd = controleerInformatie(m(pagina(url, "pdp", basis("$33.00 $40.00"), null)), shop);
  assert(!vreemd.bewijs.some((b) => b.signaal === "prijs" && /33/.test(b.citaat)), `een bedrag dat niet bij de offer past is geen prijsbewijs (${JSON.stringify(vreemd.bewijs.map((b) => b.citaat))})`);
  assert((vreemd.opmerkingen ?? []).some((o) => /wijkt af/.test(o) && /49[.,]95/.test(o) && /AUD/.test(o)), `de opmerking noemt de offer met valuta (${JSON.stringify(vreemd.opmerkingen)})`);
  assert(vreemd.score !== "onvoldoende" && !/Ontbreekt: [^.]*prijs/.test(vreemd.toelichting), `geen Onvoldoende en geen "ontbreekt: prijs" door een meting in een andere valuta (${vreemd.score}: ${vreemd.toelichting})`);
  const goed = controleerInformatie(m(pagina(url, "pdp", basis("$49.95 $59.95"), null)), shop);
  const pb = goed.bewijs.find((b) => b.signaal === "prijs");
  assert(!!pb && /49\.95/.test(pb.citaat) && /AUD/.test(pb.citaat), `een sale- of vergelijkingsprijs gelijk aan de offer is bewijs, met de valuta (${pb?.citaat})`);
}
{
  // Naspel (19 december): de winkel toonde de meting USD (Shopify Markets op het IP-adres), de offers gaven hetzelfde getal
  // in USD en AUD, het account adverteert in AUD. Geen prijsbewijs, wel de reden; met de juiste valuta wel bewijs.
  const url = `${D}/products/mok`;
  const mok = (valuta: string) => leegFeiten(url, "desktop", { h1: "Mok", tekstLengte: 2000, tekst: "Mok\nIn stock", weergaveValuta: valuta,
    jsonLd: ld({ productOffers: [{ prijs: 24, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }, { prijs: 24, valuta: "AUD", sku: null, url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: 4, productBeschrijving: 400, aggregateRating: { waarde: 4.7, aantal: 30 } }),
    elementen: [el("E1", ["prijs"], "$24.00", { y: 300, context: ["main"] }), el("E2", ["cta"], "Add to cart", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })] });
  const au = { ...shop, markt: marktVan({ valuta: "AUD", domein: "tuinwinkel.example" }) };
  const vs = controleerInformatie(m(pagina(url, "pdp", mok("USD"), null)), au);
  assert(!vs.bewijs.some((b) => b.signaal === "prijs") && /niet vastgesteld: [^.]*prijs/i.test(vs.toelichting) && (vs.opmerkingen ?? []).some((o) => /USD/.test(o) && /AUD/.test(o)), `de winkel toonde USD bij een AUD-account: geen prijsbewijs, met de reden (${vs.toelichting} ${JSON.stringify(vs.opmerkingen)})`);
  assert(vs.score !== "onvoldoende", "en geen Onvoldoende door de valuta van de meting");
  const goedAu = controleerInformatie(m(pagina(url, "pdp", mok("AUD"), null)), au);
  assert(goedAu.bewijs.some((b) => b.signaal === "prijs" && /AUD/.test(b.citaat)), "de winkel toonde AUD: prijsbewijs met de valuta");
}
{
  // Naspel: een accordeonknop ("Product specifications") is geen concurrerende CTA, ook niet als de koopknop onder de vouw staat.
  const url = `${D}/products/mok`;
  const f = leegFeiten(url, "mobiel", { elementen: [
    el("E1", ["cta"], "ADD TO CART", { y: 1240, bovenVouw: false, breedte: 277, hoogte: 47, knopachtig: true, contrast: 1, context: ["main", "productformulier"] }),
    el("E2", ["cta"], "PRODUCT SPECIFICATIONS", { y: 1650, bovenVouw: false, breedte: 294, hoogte: 65, contrast: 13, context: ["main", "productformulier"] }),
  ] });
  const c4 = controleerCta(m(pagina(url, "pdp", null, f)), { ...shop, mobielAandeel: 0.75 });
  assert(!/CTA's concurreren/.test(c4.toelichting), `een accordeonknop concurreert niet met de koopknop (${c4.toelichting})`);
  // Tegenhanger (vorige ronde): een echte andere actie concurreert wel.
  const twee = leegFeiten(url, "desktop", { elementen: [
    el("E1", ["cta"], "Add to cart", { y: 300, breedte: 200, hoogte: 48, knopachtig: true, contrast: 4, context: ["main", "productformulier"] }),
    el("E2", ["cta"], "Request a quote", { y: 300, breedte: 200, hoogte: 48, knopachtig: true, contrast: 4, context: ["main"] }),
  ] });
  assert(/CTA's concurreren/.test(controleerCta(m(pagina(url, "pdp", twee, null)), shop).toelichting), "twee acties met een andere intentie concurreren nog steeds");
}
{
  // De audit geeft de locale van de markt mee aan de renderer.
  const r = nepRenderer({ [`${D}/`]: leegFeiten(`${D}/`) });
  await voerWebsiteAuditUit({ datum: "2026-12-18", start: { hoofddomein: "tuinwinkel.example", homepage: `${D}/`, landingspaginas: [], reden: null }, concurrentUrls: [], kenmerken: { ...shop, markt: marktVan({ valuta: "AUD", domein: "tuinwinkel.example" }) }, duursteProduct: null },
    { renderer: r, haalRobots: async () => parseRobots(""), wacht: async () => {} });
  assert(r.verzoeken.length > 0 && r.verzoeken.every((v) => v.locale === "en-AU"), `de renderer krijgt en-AU (${JSON.stringify(r.verzoeken.map((v) => v.locale))})`);
}

// ── 5. #1 navigatie ─────────────────────────────────────────────────────────
console.log("5. #1: apex en www, menu-item als citaat");
{
  const home = leegFeiten("https://www.tuinwinkel.example/", "desktop", {
    nav: { aanwezig: true, zichtbaar: true, topItems: 7, menuItems: ["Fire Tables", "Fire Pits", "Heaters", "Furniture"], links: [
      { tekst: "Live Chat", href: "https://www.tuinwinkel.example/pages/chat", zichtbaar: true },
      { tekst: "Fire Tables", href: "https://www.tuinwinkel.example/collections/fire-tables/", zichtbaar: true },
    ] },
    elementen: [el("E1", ["nav"], "Fire Tables", { y: 80 })],
  });
  const plp = leegFeiten("https://tuinwinkel.example/collections/fire-tables", "desktop", { eindUrl: "https://www.tuinwinkel.example/collections/fire-tables", tegels: { aantal: 9, metPrijs: 9, metAfbeelding: 9, eersteY: 300, elementId: null, links: [] } });
  const o1 = controleerNavigatie(m(pagina("https://tuinwinkel.example/", "home", home, null), pagina("https://tuinwinkel.example/collections/fire-tables", "plp", plp, null)), { webshop: false, conversie: "lead" });
  assert(!(o1.opmerkingen ?? []).some((o) => /niet in het menu/.test(o)), `apex tegen www en een slash aan het eind: wel in het menu (${JSON.stringify(o1.opmerkingen)})`);
  assert(o1.bewijs.some((b) => b.signaal === "navigatie" && /Fire Tables/.test(b.citaat) && !/Live Chat/.test(b.citaat)), `het citaat is een menu-item, niet de servicebalk (${JSON.stringify(o1.bewijs.map((b) => b.citaat))})`);
  // Tegenhanger: een categoriepagina die echt niet in het menu staat, blijft gemeld.
  const ander = { ...plp, url: "https://tuinwinkel.example/collections/outlet", eindUrl: "https://www.tuinwinkel.example/collections/outlet" };
  const o1b = controleerNavigatie(m(pagina("https://tuinwinkel.example/", "home", home, null), pagina("https://tuinwinkel.example/collections/outlet", "plp", ander, null)), { webshop: false, conversie: "lead" });
  assert((o1b.opmerkingen ?? []).some((o) => /niet in het menu/.test(o)), "een categoriepagina die echt niet in het menu staat, blijft gemeld");
  assert(/menuItems/.test(EXTRACTIE_BRON), "de extractie geeft de items van het gekozen hoofdmenu mee (niet de eerste lijst in de header)");
}

// ── 6. Afbeeldingen ─────────────────────────────────────────────────────────
console.log("6. Afbeeldingen: lazy-load-galerij en niet vastgesteld");
{
  const url = `${D}/products/fles`;
  const pdp = (afb: PaginaFeiten["afbeeldingen"], n = 1) => leegFeiten(url, "desktop", { h1: "Fles", tekstLengte: 2000, tekst: "Fles\nIn stock\nFree shipping",
    jsonLd: ld({ productOffers: [{ prijs: 49.95, valuta: "AUD", sku: null, url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: n, productBeschrijving: 400 }), afbeeldingen: afb,
    elementen: [el("E1", ["prijs"], "$49.95", { y: 300, context: ["main"] }), el("E2", ["cta"], "Add to cart", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })] });
  const lui = controleerInformatie(m(pagina(url, "pdp", pdp({ groot: 1, altSrc: [], galerij: 6 }), null)), shop);
  assert(lui.bewijs.some((b) => b.signaal === "afbeeldingen" && /6/.test(b.citaat)), `een galerij van 6 (lazy-load) telt (${lui.toelichting})`);
  const onbekend = controleerInformatie(m(pagina(url, "pdp", pdp({ groot: 1, altSrc: [] }), null)), shop);
  assert(!/Ontbreekt: [^.]*afbeeldingen/.test(onbekend.toelichting) && /niet vastgesteld[^.]*afbeeldingen|afbeeldingen[^.]*niet vastgesteld/i.test(onbekend.toelichting), `te weinig zonder galerijtelling: niet vastgesteld, niet "ontbreekt" (${onbekend.toelichting})`);
  const weinig = controleerInformatie(m(pagina(url, "pdp", pdp({ groot: 1, altSrc: [], galerij: 2 }, 2), null)), shop);
  assert(/Ontbreekt: [^.]*afbeeldingen/.test(weinig.toelichting), `een gemeten galerij van 2: ontbreekt (${weinig.toelichting})`);
  assert(/galerij/.test(EXTRACTIE_BRON) && /data-src|srcset/.test(EXTRACTIE_BRON), "de extractie telt galerijbeelden, ook lui geladen");
}

// ── 7. PDP op kosten ────────────────────────────────────────────────────────
console.log("7. De gemeten PDP hoort bij de producten met de meeste kosten");
{
  const plp = leegFeiten(`${D}/collections/aanbiedingen`, "desktop", { tegels: { aantal: 3, metPrijs: 3, metAfbeelding: 3, eersteY: 200, elementId: null, links: [
    { tekst: "Garden Hose Classic 15 m Black $39.95", href: `${D}/products/garden-hose-classic-black` },
    { tekst: "Ceramic Plant Pot 30 cm Sage $34.95", href: `${D}/products/ceramic-pot-30-sage` },
    { tekst: "Lunch Box Blue $29.95", href: `${D}/products/lunch-box-blue` },
  ] } });
  const titels = ["Garden Hose Pro Reel 30 m", "Brand Ceramic Plant Pot 30 cm - Sage", "Kids Watering Can - Frog"];
  assert(kandidaatPdp(plp, "tuinwinkel.example", titels) === `${D}/products/ceramic-pot-30-sage`, `een tegel die sterk past bij een van de top 3 gaat voor op een zwakke overeenkomst met nummer 1 (${kandidaatPdp(plp, "tuinwinkel.example", titels)})`);
  // Tegenhanger: geen enkele sterke overeenkomst: de oude regel (de beste, anders de eerste tegel).
  assert(kandidaatPdp(plp, "tuinwinkel.example", ["Patio Heater Tall"]) === `${D}/products/garden-hose-classic-black`, "geen overeenkomst: de eerste tegel, zoals voorheen");
  assert(kandidaatPdp(plp, "tuinwinkel.example", "Ceramic Plant Pot 30 cm - Sage") === `${D}/products/ceramic-pot-30-sage`, "één titel (de oude aanroep) werkt nog");
}

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle tegenvoorbeelden van de jury (18 december) groen.");
}

main().catch((e) => { console.error(e); process.exit(1); });
