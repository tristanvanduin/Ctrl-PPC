// Tegenvoorbeelden uit de jury van 18 december 2026 (Second Opinion, ronde 5, website-punten #1-8) en de review van 19
// december 2026. Verzonnen pagina's op .example-domeinen: geen klantnaam, geen echte bedragen, menunamen of paginateksten
// (review 19 december 2026: de eerste versie had letterlijke sitecopy en bedragen van de jury-accounts). De tegenvoorbeelden
// van de vorige ronde (__website_jury_1217c_test.ts: prijs uit het mandje, afteller als USP, Checkout als knop, R11 "net
// op de vouw") blijven daar staan en moeten groen blijven; de nieuwe staan hier, elk met de tegenhanger die NIET mag
// doorschieten.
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
//   8. Review 19 december 2026: weekdag of middernacht zonder actie is geen promotie (Nederlandse kern-USP's); geen bedrag
//      in een andere valuta in #8; het echte aandeel van desktop; een afwijkend bedrag onder de vouw is "niet boven de
//      vouw"; een tel-link is geen concurrent; de vouw op twee schermen is met een kostenaandeel één afwijking; "0
//      reviews", "bbb" in een hash en "A+ rated" tellen niet; tien cijfers aan elkaar zijn geen telefoonnummer; een
//      verborgen tel-link is geen contactbewijs; geen dubbele valuta-opmerking.
//
// Elk geval draait los (`geval`): een functie die op een oudere stand nog niet bestaat, laat alleen dat geval falen, niet
// de rest (review 19 december 2026: op de basis crashte de test na vier asserties, zodat niet te zien was dat het gedrag
// faalde).

import * as C from "./controles";
import type { PaginaMeting, WebsiteMeting } from "./controles";
import { el, leegFeiten } from "./nep-feiten";
import { kandidaatPdp } from "./paginakeuze";
import { EXTRACTIE_BRON } from "./extractie-dom";
import * as S from "./signalen";
import { voerWebsiteAuditUit } from "./audit";
import { nepRenderer } from "./renderer";
import { parseRobots } from "./robots";
import type { KlantKenmerken, PaginaFeiten, PaginaType, Viewport, WebsiteOordeel } from "./types";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { controleerCta, controleerFrictie, controleerInformatie, controleerNavigatie, controleerUsps, controleerVertrouwen, echtBovenVouw, uspsOp, wegendScherm } = C;
const { isConcreet, isPromotie, marktVan, TEKST, telefoonIn, KEURMERK_BRON, KEURMERK_TEKST } = S;

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}
async function geval(naam: string, f: () => void | Promise<void>): Promise<void> {
  try { await f(); } catch (e) { failed++; console.error(`  ✗ ${naam}: crasht (${e instanceof Error ? e.message : String(e)})`); }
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
const alles = (o: WebsiteOordeel) => `${o.toelichting} ${(o.opmerkingen ?? []).join(" ")}`;

async function main(): Promise<void> {
// ── 1. CTA en vouw per viewport ─────────────────────────────────────────────
console.log("1. #3 en #4 per viewport en met zichtbaarheid");
await geval("configurator-PDP", () => {
  // Configurator-PDP: desktop 20 van 52 px boven de vouw, mobiel een andere knop ver eronder, mobiel draagt 70% van de kosten.
  const url = `${D}/products/loungeset`;
  const d = leegFeiten(url, "desktop", { h1: "Loungeset", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$1,840", { y: 410, context: ["main"] }),
    el("E2", ["cta"], "Build your set", { y: 748, breedte: 240, hoogte: 52, knopachtig: true, contrast: 12, context: ["main"] }),
  ] });
  const mob = leegFeiten(url, "mobiel", { h1: "Loungeset", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$1,840", { y: 690, context: ["main"] }),
    el("E3", ["cta"], "Design yours", { y: 1390, bovenVouw: false, breedte: 340, hoogte: 40, knopachtig: true, contrast: 10, context: ["main"] }),
  ] });
  const k = { ...shop, mobielAandeel: 0.7 };
  const meting = m(pagina(url, "pdp", d, mob));
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score !== "goed", `configurator-PDP: #4 is niet Goed bij 20 van 52 px op desktop en de knop onder de vouw op mobiel (${c4.score}: ${c4.toelichting})`);
  assert(/20 van 52 px/.test(c4.toelichting) || /20 van 52 px/.test(c3.toelichting), "de 20 van 52 px staat erbij (tegenvoorbeeld R11 van de vorige ronde)");
  assert(citaten(c4, "mobiel").includes("Design yours") && citaten(c3, "mobiel").includes("Design yours"), `#3 en #4 noemen op mobiel dezelfde knop (#4 ${JSON.stringify(citaten(c4, "mobiel"))}, #3 ${JSON.stringify(citaten(c3, "mobiel"))})`);
  assert(c3.score === "onvoldoende" && /70%/.test(c3.toelichting), `#3 Onvoldoende, met het kostenaandeel van mobiel (${c3.toelichting})`);
  assert(!echtBovenVouw(d.elementen[1], d), "echtBovenVouw: 20 van 52 px is niet boven de vouw");
});
await geval("bidon-PDP", () => {
  // Bidon-PDP: desktop 2 van 44 px, mobiel op 1190 px, mobiel 81% van de kosten.
  const url = `${D}/products/bidon`;
  const vp = (v: Viewport, y: number) => leegFeiten(url, v, { h1: "Bidon", jsonLd: ld(), elementen: [
    el("E1", ["prijs"], "$27.50", { y: v === "desktop" ? 480 : 880, bovenVouw: v === "desktop", context: ["main"] }),
    el("E2", ["cta"], "ADD TO CART", { y, bovenVouw: y < (v === "desktop" ? 768 : 844), breedte: 330, hoogte: 44, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
  ] });
  const k = { ...shop, mobielAandeel: 0.81 };
  const meting = m(pagina(url, "pdp", vp("desktop", 766), vp("mobiel", 1190)));
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score === "voldoende", `bidon-PDP: #4 is niet Goed (en niet Onvoldoende op de positie alleen) (${c4.score}: ${c4.toelichting})`);
  assert(/vaste koop(knop|balk)/i.test(c4.toelichting), `#4 adviseert een vaste koopknop op mobiel (${c4.toelichting})`);
  assert(c3.score === "onvoldoende", `#3 Onvoldoende: de knop staat op mobiel onder de vouw en mobiel is 81% van de kosten (${c3.toelichting})`);
});
await geval("lantaarn-PDP met keuzes en accessoireblok", () => {
  // Lantaarn-PDP: twee keuzes en een accessoireblok vóór de knop; de knop staat op beide schermen onder de vouw.
  const url = `${D}/products/lantaarn`;
  const vp = (v: Viewport) => {
    const H = v === "desktop" ? 768 : 844;
    const y0 = v === "desktop" ? 0 : 900;
    return leegFeiten(url, v, { h1: "Lantaarn", jsonLd: ld(), elementen: [
      el("E1", ["prijs"], "$640.00", { y: y0 + 380, bovenVouw: y0 + 380 < H, context: ["main"] }),
      el("E2", ["cta", "kiezer"], "Height: 24 in", { y: y0 + 520, bovenVouw: y0 + 520 < H, context: ["main", "productformulier"] }),
      el("E3", ["cta", "kiezer"], "Finish: Brass", { y: y0 + 600, bovenVouw: y0 + 600 < H, context: ["main", "productformulier"] }),
      el("E4", ["upsell"], "Pair it with", { y: y0 + 700, bovenVouw: y0 + 700 < H, hoogte: 260, context: ["main", "productformulier"] }),
      el("E5", ["cta"], "ADD TO CART", { y: y0 + 1010, bovenVouw: false, breedte: 310, hoogte: 52, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
    ] });
  };
  const meting = m(pagina(url, "pdp", vp("desktop"), vp("mobiel")));
  const k = { ...shop, mobielAandeel: 0.48 };
  const c4 = controleerCta(meting, k);
  const c3 = controleerFrictie(meting, k);
  assert(c4.score === "goed" || c4.score === "voldoende", `lantaarn-PDP: #4 Goed of Voldoende, geen tweede Onvoldoende op hetzelfde vouwfeit (${c4.score}: ${c4.toelichting})`);
  assert(/Pair it with/.test(c3.toelichting), `#3 noemt wat er vóór de knop staat (${c3.toelichting})`);
  assert(/2 keuzes|Height: 24 in/.test(c3.toelichting), `#3 noemt de keuzes vóór de knop (${c3.toelichting})`);
  assert(c3.bewijs.some((b) => b.citaat === "Pair it with"), "het accessoireblok staat als bewijs bij #3");
});
await geval("knop helemaal boven de vouw", () => {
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
});
await geval("zonder kostenaandeel", () => {
  // Tegenhanger: zonder kostenaandeel blijft het oude gedrag (desktop, de knop helemaal zichtbaar: Goed).
  const url = `${D}/products/tafel`;
  const d = leegFeiten(url, "desktop", { elementen: [el("E1", ["cta"], "Add to cart", { y: 600, breedte: 300, hoogte: 50, knopachtig: true, contrast: 8, context: ["main", "productformulier"] })] });
  assert(controleerCta(m(pagina(url, "pdp", d, null)), shop).score === "goed", "alleen desktop gemeten, knop helemaal boven de vouw, geen kostenaandeel: Goed");
});

// ── 2. Vertrouwen buiten Nederland ──────────────────────────────────────────
console.log("2. Vertrouwen: rating, telefoon en keurmerk buiten Nederland");
await geval("rating en telefoon", () => {
  for (const t of ["4.8 from 212 Google reviews", "4.6 average · 1,204 reviews", "Rated 4.9 out of 5", "4.7 ★ 380 verified reviews"]) {
    assert(TEKST.ratingTekst.test(t), `ratingzin herkend: "${t}"`);
  }
  for (const t of ["Call 1-800-555-0100", "(212) 555-0147", "+1 415 555 0132", "02 9000 0000", "+61 3 9000 0000", "1300 000 000", "+44 20 7946 0958", "020-1234567", "+31 6 12345678"]) {
    assert(!!telefoonIn(t), `telefoonnummer herkend: "${t}"`);
  }
  for (const t of ["SKU 4006381333931", "Order 2026-12-18", "Model 1234567890", "Size 42 x 36 x 24 in", "Free shipping over $1,500"]) {
    assert(!telefoonIn(t), `geen telefoonnummer: "${t}"`);
  }
});
await geval("hero met rating, BBB en telefoon", () => {
  // De hero van een homepage: rating, BBB en een telefoonnummer, allemaal boven de vouw; de eerste tel-link (in een
  // verborgen menu) was onzichtbaar.
  const home = leegFeiten(`${D}/`, "desktop", {
    tekst: "Lamps and lanterns\n4.8 from 212 Google reviews · BBB A+ accredited\nCall 1-800-555-0100",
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
});

// ── 3. USP's ────────────────────────────────────────────────────────────────
console.log("3. USP's: promotie, herkomst, trust, doorgestreepte prijs, drempel");
await geval("promotie en herkomst", () => {
  assert(isPromotie("SPRING OFFER ON GARDEN TOOLS Save 12% until March 15th! • Code: SPRING12"), "een korting met code en einddatum is een promotie");
  assert(isPromotie("Use code SAVE20 at checkout") && isPromotie("Sale ends Sunday") && isPromotie("10% korting t/m 31 januari"), "code of einddatum: promotie");
  // Tegenvoorbeelden van de vorige ronde: een sale zonder code of einddatum blijft een concrete belofte.
  assert(!isPromotie("WINTER SALE · SAVE UP TO 25%") && isConcreet("WINTER SALE · SAVE UP TO 25%"), "een sale zonder code of einddatum blijft een concrete USP (vorige ronde)");
  assert(!isPromotie("30 day returns") && !isPromotie("Free shipping on orders over $60"), "een gewone belofte is geen promotie");
  assert(isConcreet("Made in the USA") && isConcreet("Designed and made in Ohio") && isConcreet("BBB A+ accredited"), "herkomst en keurmerk zijn concreet");
  const home = leegFeiten(`${D}/`, "desktop", { elementen: [
    el("E1", ["usp"], "Free delivery on orders over $60 nationwide", { y: 10 }),
    el("E2", ["usp"], "SPRING OFFER ON GARDEN TOOLS Save 12% until March 15th! • Code: SPRING12", { y: 10 }),
    el("E3", ["usp"], "Designed and made in Ohio", { y: 40 }),
    el("E4", ["usp"], "4 DAYS 2 HRS 10 MIN", { y: 10 }),
  ] });
  const u = uspsOp(home);
  assert(!u.some((x) => /SPRING12/.test(x.tekst)), `de promotie met code telt niet als USP (${JSON.stringify(u.map((x) => x.tekst))})`);
  assert(u.some((x) => /made in Ohio/.test(x.tekst) && x.concreet), "herkomst telt als concrete USP");
  assert(!u.some((x) => /DAYS/.test(x.tekst)), "de afteller telt nog steeds niet (vorige ronde)");
  const o8 = controleerUsps(m(pagina(`${D}/`, "home", home, null)));
  assert(/promotie/i.test(alles(o8)), `#8 noemt de promotie apart (${o8.toelichting})`);
});
await geval("trustblok, doorgestreepte prijs en drempel", () => {
  // Lantaarn-PDP: trust, doorgestreepte prijs, garantie en chat in de hoofdinhoud; gratis verzending vanaf $50 bij een
  // product van $640 is geen onderscheid. "Live Chat" in het menu telt (vorige ronde) nog steeds niet.
  const url = `${D}/products/lantaarn`;
  const pdp = leegFeiten(url, "desktop", { h1: "Lantaarn", jsonLd: ld({ productOffers: [{ prijs: 640, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [
    el("E1", ["usp"], "Free Shipping On Orders Over $50", { y: 10 }),
    el("E2", ["nav"], "Live Chat", { y: 60 }),
    el("E3", ["usp"], "Trusted by over 20,000 gardeners", { y: 300, context: ["main"] }),
    el("E4", ["prijs"], "$640.00", { y: 380, context: ["main"] }),
    el("E5", ["doorgestreept"], "$800.00", { y: 380, context: ["main"] }),
    el("E6", ["usp"], "Lifetime warranty on the frame", { y: 460, context: ["main"] }),
    el("E7", ["usp"], "Live Chat with a lighting specialist", { y: 500, context: ["main"] }),
  ] });
  const u = uspsOp(pdp);
  assert(u.length >= 4, `minstens 4 USP's (${JSON.stringify(u.map((x) => x.tekst))})`);
  assert(u.some((x) => /Trusted by over 20,000/.test(x.tekst)), "'Trusted by over N' telt als USP");
  assert(u.some((x) => /20% korting|doorgestreept/i.test(x.tekst)), "een doorgestreepte prijs telt als korting (20%)");
  assert(!u.some((x) => x.tekst === "Live Chat"), "'Live Chat' uit het menu telt niet (vorige ronde)");
  const o8 = controleerUsps(m(pagina(url, "pdp", pdp, null)));
  assert(/Trusted by over 20,000/.test(o8.toelichting), `#8 noemt 'Trusted by over N' (${o8.toelichting})`);
  const verzend = u.find((x) => /Over \$50/.test(x.tekst));
  assert(!verzend || !verzend.concreet || /geen onderscheid/.test(alles(o8)), `een verzenddrempel van $50 bij een product van $640 is geen onderscheid (${o8.toelichting})`);
  // Tegenhanger: bij een product van $27,50 is gratis verzending vanaf $40 wel onderscheidend.
  const bidon = leegFeiten(`${D}/products/bidon`, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 27.5, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [el("E1", ["usp"], "Free shipping on orders over $40", { y: 10 })] });
  const o8b = controleerUsps(m(pagina(`${D}/products/bidon`, "pdp", bidon, null)));
  assert(!/geen onderscheid/.test(alles(o8b)) && /concreet: "Free shipping on orders over \$40"/.test(o8b.toelichting), `drempel boven de productprijs blijft concreet (${o8b.toelichting})`);
});
await geval("doorgestreepte prijzen in tegels en bij accessoires", () => {
  // Naspel (19 december): op een homepage met doorgestreepte prijzen in de producttegels is dat geen USP van de winkel; op
  // de PDP telt alleen de doorgestreepte prijs naast de prijs van het product zelf (niet die van een accessoire).
  const home = leegFeiten(`${D}/`, "desktop", { elementen: [
    el("E1", ["prijs"], "$620.00", { y: 2900, x: 160, bovenVouw: false, context: ["main"] }), el("E2", ["prijs", "doorgestreept"], "$800.00", { y: 2900, x: 60, bovenVouw: false, context: ["main"] }),
    el("E3", ["doorgestreept"], "$950.00", { y: 2968, x: 480, bovenVouw: false, context: ["main"] }),
  ] });
  assert(!uspsOp(home).some((u) => /doorgestreepte/.test(u.tekst)), "doorgestreepte prijzen in producttegels op de homepage zijn geen USP");
  const pdp = leegFeiten(`${D}/products/lantaarn`, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 640, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [
    el("E1", ["prijs"], "$640.00", { y: 459, x: 890, context: ["main"] }), el("E2", ["prijs", "doorgestreept"], "$800.00", { y: 462, x: 786, context: ["main"] }),
    el("E3", ["prijs"], "$39.00", { y: 973, x: 800, context: ["main"] }), el("E4", ["doorgestreept"], "$49.00", { y: 973, x: 860, context: ["main"] }),
  ] });
  const k = uspsOp(pdp).filter((u) => /doorgestreepte/.test(u.tekst));
  assert(k.length === 1 && /800\.00 naar \$640\.00 \(20% korting\)/.test(k[0].tekst), `één korting, bij het product zelf (${JSON.stringify(k.map((u) => u.tekst))})`);
});
await geval("extra producten vóór de knop", () => {
  // Naspel: accessoires met alleen een prijs vóór de knop zijn extra producten, geen variantkeuzes; de productprijs bovenaan
  // is het begin van het stuk tussen prijs en knop.
  const url = `${D}/products/lantaarn`;
  const f = leegFeiten(url, "desktop", { elementen: [
    el("E1", ["prijs"], "$640.00", { y: 459, context: ["main"] }),
    el("E2", ["kiezer"], "1. Choose Height", { y: 573, context: ["main"] }),
    ...["$39.00", "$35.00", "$29.00", "$24.00", "$19.00"].map((t, i) => el(`E${3 + i}`, ["kiezer"], t, { y: 918, x: 786 + 92 * i, context: ["main"] })),
    el("E9", ["prijs"], "$39.00", { y: 973, context: ["main"] }),
    el("E10", ["cta"], "ADD TO CART", { y: 1010, bovenVouw: false, breedte: 310, hoogte: 52, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
  ] });
  const c3 = controleerFrictie(m(pagina(url, "pdp", f, null)), shop);
  assert(/1 keuze \("1\. Choose Height"\)/.test(c3.toelichting) && /5 extra producten/.test(c3.toelichting) && !/keuzes \("\$/.test(c3.toelichting), `#3 noemt de keuze en de 5 extra producten apart (${c3.toelichting})`);
});

// ── 4. Markt: locale en prijs ───────────────────────────────────────────────
console.log("4. Markt: locale van het land, prijs alleen als hij bij de offer past");
await geval("locale", () => {
  assert(marktVan({ valuta: "AUD", domein: "winkel.example" }).locale === "en-AU", "AUD: en-AU");
  assert(marktVan({ valuta: "USD", domein: "winkel.example" }).locale === "en-US", "USD: en-US");
  assert(marktVan({ valuta: "EUR", domein: "winkel.example.nl" }).locale === "nl-NL" && marktVan({ valuta: "EUR", domein: "winkel.example.de" }).locale === "de-DE", "EUR volgt het land van het domein");
  assert(marktVan({ valuta: null, domein: "winkel.com.au" }).locale === "en-AU", "zonder valuta: het land van het domein");
  assert(marktVan({ valuta: null, domein: null }).locale === "nl-NL", "niets bekend: nl-NL zoals voorheen");
  const bron = readFileSync(join(__dirname, "renderer-playwright.ts"), "utf8");
  assert(/locale: v\.locale/.test(bron) && /Accept-Language/.test(bron) && !/locale: "nl-NL"/.test(bron), "de renderer gebruikt de locale en Accept-Language van het verzoek, niet vast nl-NL");
});
await geval("bedrag in een andere valuta", () => {
  // Een prijs in een andere valuta op de pagina ($18 / $22) terwijl de offer 27,50 AUD is: geen prijsbewijs, wel een
  // opmerking, en #5 zakt niet naar Onvoldoende op "geen zichtbare prijs".
  const url = `${D}/products/bidon`;
  const basis = (prijs: string) => leegFeiten(url, "desktop", { h1: "Bidon", tekstLengte: 2000, tekst: "Bidon\nIn stock",
    jsonLd: ld({ productOffers: [{ prijs: 27.5, valuta: "AUD", sku: "BD-1", url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: 5, productBeschrijving: 400, aggregateRating: { waarde: 4.8, aantal: 90 } }),
    elementen: [
      el("E1", ["prijs"], prijs, { y: 300, context: ["main"] }),
      el("E2", ["cta"], "Add to cart", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
    ] });
  const vreemd = controleerInformatie(m(pagina(url, "pdp", basis("$18.00 $22.00"), null)), shop);
  assert(!vreemd.bewijs.some((b) => b.signaal === "prijs" && /18/.test(b.citaat)), `een bedrag dat niet bij de offer past is geen prijsbewijs (${JSON.stringify(vreemd.bewijs.map((b) => b.citaat))})`);
  assert((vreemd.opmerkingen ?? []).some((o) => /wijkt af/.test(o) && /27[.,]5/.test(o) && /AUD/.test(o)), `de opmerking noemt de offer met valuta (${JSON.stringify(vreemd.opmerkingen)})`);
  assert(vreemd.score !== "onvoldoende" && !/Ontbreekt: [^.]*prijs/.test(vreemd.toelichting), `geen Onvoldoende en geen "ontbreekt: prijs" door een meting in een andere valuta (${vreemd.score}: ${vreemd.toelichting})`);
  const goed = controleerInformatie(m(pagina(url, "pdp", basis("$27.50 $34.00"), null)), shop);
  const pb = goed.bewijs.find((b) => b.signaal === "prijs");
  assert(!!pb && /27\.50/.test(pb.citaat) && /AUD/.test(pb.citaat), `een sale- of vergelijkingsprijs gelijk aan de offer is bewijs, met de valuta (${pb?.citaat})`);
});
await geval("winkel toonde een andere valuta", () => {
  // Naspel (19 december): de winkel toonde de meting USD (Shopify Markets op het IP-adres), de offers gaven hetzelfde getal
  // in USD en AUD, het account adverteert in AUD. Geen prijsbewijs, wel de reden; met de juiste valuta wel bewijs.
  const url = `${D}/products/mok`;
  const mok = (valuta: string) => leegFeiten(url, "desktop", { h1: "Mok", tekstLengte: 2000, tekst: "Mok\nIn stock", weergaveValuta: valuta,
    jsonLd: ld({ productOffers: [{ prijs: 19, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }, { prijs: 19, valuta: "AUD", sku: null, url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: 4, productBeschrijving: 400, aggregateRating: { waarde: 4.7, aantal: 30 } }),
    elementen: [el("E1", ["prijs"], "$19.00", { y: 300, context: ["main"] }), el("E2", ["cta"], "Add to cart", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })] });
  const au = { ...shop, markt: marktVan({ valuta: "AUD", domein: "tuinwinkel.example" }) };
  const vs = controleerInformatie(m(pagina(url, "pdp", mok("USD"), null)), au);
  assert(!vs.bewijs.some((b) => b.signaal === "prijs") && /niet vastgesteld: [^.]*prijs/i.test(vs.toelichting) && (vs.opmerkingen ?? []).some((o) => /USD/.test(o) && /AUD/.test(o)), `de winkel toonde USD bij een AUD-account: geen prijsbewijs, met de reden (${vs.toelichting} ${JSON.stringify(vs.opmerkingen)})`);
  assert(vs.score !== "onvoldoende", "en geen Onvoldoende door de valuta van de meting");
  const goedAu = controleerInformatie(m(pagina(url, "pdp", mok("AUD"), null)), au);
  assert(goedAu.bewijs.some((b) => b.signaal === "prijs" && /AUD/.test(b.citaat)), "de winkel toonde AUD: prijsbewijs met de valuta");
  // Review 19 december 2026: met de feed erbij één opmerking over de valuta, niet twee die hetzelfde zeggen.
  const metFeed = controleerInformatie(m(pagina(url, "pdp", mok("USD"), null)), { ...au, feedPrijs: 19, feedValuta: "AUD", feedTitel: "Mok" });
  const valutaOpm = (metFeed.opmerkingen ?? []).filter((o) => /valuta|USD/.test(o));
  assert(valutaOpm.length === 1, `één opmerking over de valuta (${JSON.stringify(metFeed.opmerkingen)})`);
});
await geval("accordeonknop", () => {
  // Naspel: een accordeonknop ("Product details") is geen concurrerende CTA, ook niet als de koopknop onder de vouw staat.
  const url = `${D}/products/mok`;
  const f = leegFeiten(url, "mobiel", { elementen: [
    el("E1", ["cta"], "ADD TO CART", { y: 1180, bovenVouw: false, breedte: 280, hoogte: 46, knopachtig: true, contrast: 1, context: ["main", "productformulier"] }),
    el("E2", ["cta"], "PRODUCT DETAILS", { y: 1600, bovenVouw: false, breedte: 300, hoogte: 64, contrast: 13, context: ["main", "productformulier"] }),
  ] });
  const c4 = controleerCta(m(pagina(url, "pdp", null, f)), { ...shop, mobielAandeel: 0.75 });
  assert(!/CTA's concurreren/.test(c4.toelichting), `een accordeonknop concurreert niet met de koopknop (${c4.toelichting})`);
  // Tegenhanger (vorige ronde): een echte andere actie concurreert wel.
  const twee = leegFeiten(url, "desktop", { elementen: [
    el("E1", ["cta"], "Add to cart", { y: 300, breedte: 200, hoogte: 48, knopachtig: true, contrast: 4, context: ["main", "productformulier"] }),
    el("E2", ["cta"], "Request a quote", { y: 300, breedte: 200, hoogte: 48, knopachtig: true, contrast: 4, context: ["main"] }),
  ] });
  assert(/CTA's concurreren/.test(controleerCta(m(pagina(url, "pdp", twee, null)), shop).toelichting), "twee acties met een andere intentie concurreren nog steeds");
});
await geval("locale naar de renderer", async () => {
  // De audit geeft de locale van de markt mee aan de renderer.
  const r = nepRenderer({ [`${D}/`]: leegFeiten(`${D}/`) });
  await voerWebsiteAuditUit({ datum: "2026-12-18", start: { hoofddomein: "tuinwinkel.example", homepage: `${D}/`, landingspaginas: [], reden: null }, concurrentUrls: [], kenmerken: { ...shop, markt: marktVan({ valuta: "AUD", domein: "tuinwinkel.example" }) }, duursteProduct: null },
    { renderer: r, haalRobots: async () => parseRobots(""), wacht: async () => {} });
  assert(r.verzoeken.length > 0 && r.verzoeken.every((v) => v.locale === "en-AU"), `de renderer krijgt en-AU (${JSON.stringify(r.verzoeken.map((v) => v.locale))})`);
});

// ── 5. #1 navigatie ─────────────────────────────────────────────────────────
console.log("5. #1: apex en www, menu-item als citaat");
await geval("apex en www", () => {
  const home = leegFeiten("https://www.tuinwinkel.example/", "desktop", {
    nav: { aanwezig: true, zichtbaar: true, topItems: 7, menuItems: ["Lanterns", "String Lights", "Wall Lamps", "Planters"], links: [
      { tekst: "Live Chat", href: "https://www.tuinwinkel.example/pages/chat", zichtbaar: true },
      { tekst: "Lanterns", href: "https://www.tuinwinkel.example/collections/lanterns/", zichtbaar: true },
    ] },
    elementen: [el("E1", ["nav"], "Lanterns", { y: 80 })],
  });
  const plp = leegFeiten("https://tuinwinkel.example/collections/lanterns", "desktop", { eindUrl: "https://www.tuinwinkel.example/collections/lanterns", tegels: { aantal: 9, metPrijs: 9, metAfbeelding: 9, eersteY: 300, elementId: null, links: [] } });
  const o1 = controleerNavigatie(m(pagina("https://tuinwinkel.example/", "home", home, null), pagina("https://tuinwinkel.example/collections/lanterns", "plp", plp, null)), { webshop: false, conversie: "lead" });
  assert(!(o1.opmerkingen ?? []).some((o) => /niet in het menu/.test(o)), `apex tegen www en een slash aan het eind: wel in het menu (${JSON.stringify(o1.opmerkingen)})`);
  assert(o1.bewijs.some((b) => b.signaal === "navigatie" && /Lanterns/.test(b.citaat) && !/Live Chat/.test(b.citaat)), `het citaat is een menu-item, niet de servicebalk (${JSON.stringify(o1.bewijs.map((b) => b.citaat))})`);
  // Tegenhanger: een categoriepagina die echt niet in het menu staat, blijft gemeld.
  const ander = { ...plp, url: "https://tuinwinkel.example/collections/outlet", eindUrl: "https://www.tuinwinkel.example/collections/outlet" };
  const o1b = controleerNavigatie(m(pagina("https://tuinwinkel.example/", "home", home, null), pagina("https://tuinwinkel.example/collections/outlet", "plp", ander, null)), { webshop: false, conversie: "lead" });
  assert((o1b.opmerkingen ?? []).some((o) => /niet in het menu/.test(o)), "een categoriepagina die echt niet in het menu staat, blijft gemeld");
  assert(/menuItems/.test(EXTRACTIE_BRON), "de extractie geeft de items van het gekozen hoofdmenu mee (niet de eerste lijst in de header)");
});

// ── 6. Afbeeldingen ─────────────────────────────────────────────────────────
console.log("6. Afbeeldingen: lazy-load-galerij en niet vastgesteld");
await geval("galerij", () => {
  const url = `${D}/products/bidon`;
  const pdp = (afb: PaginaFeiten["afbeeldingen"], n = 1) => leegFeiten(url, "desktop", { h1: "Bidon", tekstLengte: 2000, tekst: "Bidon\nIn stock\nFree shipping",
    jsonLd: ld({ productOffers: [{ prijs: 27.5, valuta: "AUD", sku: null, url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: n, productBeschrijving: 400 }), afbeeldingen: afb,
    elementen: [el("E1", ["prijs"], "$27.50", { y: 300, context: ["main"] }), el("E2", ["cta"], "Add to cart", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })] });
  const lui = controleerInformatie(m(pagina(url, "pdp", pdp({ groot: 1, altSrc: [], galerij: 6 }), null)), shop);
  assert(lui.bewijs.some((b) => b.signaal === "afbeeldingen" && /6/.test(b.citaat)), `een galerij van 6 (lazy-load) telt (${lui.toelichting})`);
  const onbekend = controleerInformatie(m(pagina(url, "pdp", pdp({ groot: 1, altSrc: [] }), null)), shop);
  assert(!/Ontbreekt: [^.]*afbeeldingen/.test(onbekend.toelichting) && /niet vastgesteld[^.]*afbeeldingen|afbeeldingen[^.]*niet vastgesteld/i.test(onbekend.toelichting), `te weinig zonder galerijtelling: niet vastgesteld, niet "ontbreekt" (${onbekend.toelichting})`);
  const weinig = controleerInformatie(m(pagina(url, "pdp", pdp({ groot: 1, altSrc: [], galerij: 2 }, 2), null)), shop);
  assert(/Ontbreekt: [^.]*afbeeldingen/.test(weinig.toelichting), `een gemeten galerij van 2: ontbreekt (${weinig.toelichting})`);
  assert(/galerij/.test(EXTRACTIE_BRON) && /data-src|srcset/.test(EXTRACTIE_BRON), "de extractie telt galerijbeelden, ook lui geladen");
});

// ── 7. PDP op kosten ────────────────────────────────────────────────────────
console.log("7. De gemeten PDP hoort bij de producten met de meeste kosten");
await geval("PDP op kosten", () => {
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
});

// ── 8. Review 19 december 2026 ──────────────────────────────────────────────
console.log("8. Review 19 december: niet doorschieten");
await geval("weekdag en middernacht zonder actie", () => {
  for (const t of ["Vandaag besteld, morgen in huis (ma t/m vrijdag)", "Klantenservice bereikbaar maandag t/m zaterdag", "Order until midnight for next day delivery", "Besteld tot middernacht, morgen in huis", "Delivered Monday to Saturday"]) {
    assert(!isPromotie(t), `een vaste belofte met een weekdag of middernacht is geen promotie: "${t}"`);
  }
  for (const t of ["Sale ends Sunday", "20% korting t/m zondag", "Weekend deal: save 15% until Monday", "Extra korting tot middernacht", "SPRING OFFER Save 12% until March 15th! • Code: SPRING12", "Code: SUMMER15"]) {
    assert(isPromotie(t), `een actie met een einddatum of code blijft een promotie: "${t}"`);
  }
  // Een reeks naast een actie is nog geen einddatum.
  assert(!isPromotie("10% korting voor vaste klanten, klantenservice ma t/m vr"), "een reeks weekdagen is geen einddatum, ook naast een actiewoord");
  // De Nederlandse homepage met alleen deze twee beloften: #8 vindt ze, en noemt geen promotie.
  const home = leegFeiten(`${D}/`, "desktop", { elementen: [
    el("E1", ["usp"], "Vandaag besteld, morgen in huis (ma t/m vrijdag)", { y: 10 }),
    el("E2", ["usp"], "Klantenservice bereikbaar maandag t/m zaterdag", { y: 10 }),
  ] });
  const o8 = controleerUsps(m(pagina(`${D}/`, "home", home, null)));
  assert(o8.score !== "onvoldoende" && /2 USP's/.test(o8.toelichting) && !/Promotie/.test(alles(o8)), `#8 telt de twee beloften, geen promotie (${o8.score}: ${alles(o8)})`);
});
await geval("doorgestreepte prijs in een andere valuta", () => {
  // De winkel toonde de meting USD, het account adverteert in AUD: #8 noemt alleen het percentage, geen bedrag (zoals #5 de
  // prijs dan niet beoordeelt).
  const url = `${D}/products/mok`;
  const pdp = (valuta: string) => leegFeiten(url, "desktop", { weergaveValuta: valuta, jsonLd: ld({ productOffers: [{ prijs: 16, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [
    el("E1", ["prijs"], "$16.00", { y: 400, x: 900, context: ["main"] }), el("E2", ["doorgestreept"], "$20.00", { y: 400, x: 820, context: ["main"] }),
  ] });
  const au = { ...shop, markt: marktVan({ valuta: "AUD", domein: "tuinwinkel.example" }) };
  const o8 = controleerUsps(m(pagina(url, "pdp", pdp("USD"), null)), au);
  assert(/doorgestreepte prijs, 20% korting/.test(o8.toelichting) && !/\$16|\$20/.test(alles(o8)), `andere valuta: alleen het percentage (${o8.toelichting})`);
  // Tegenhanger: dezelfde valuta, of geen markt bekend: met de bedragen.
  const o8b = controleerUsps(m(pagina(url, "pdp", pdp("AUD"), null)), au);
  assert(/\$20\.00 naar \$16\.00 \(20% korting\)/.test(o8b.toelichting), `dezelfde valuta: met de bedragen (${o8b.toelichting})`);
  assert(/\$20\.00 naar \$16\.00/.test(controleerUsps(m(pagina(url, "pdp", pdp("USD"), null))).toelichting), "zonder markt: met de bedragen, zoals voorheen");
});
await geval("echt aandeel van desktop", () => {
  // Mobiel 47,6%, desktop 48,7%, tablet 3,7%: desktop weegt, met 49% (niet 52%).
  const k = { ...shop, mobielAandeel: 0.476, desktopAandeel: 0.487 };
  assert(wegendScherm(k) === "desktop", "het grootste van mobiel en desktop weegt");
  const url = `${D}/products/tafel`;
  const vp = (v: Viewport) => leegFeiten(url, v, { elementen: [el("E1", ["cta"], "Add to cart", { y: v === "desktop" ? 1000 : 1200, bovenVouw: false, breedte: 300, hoogte: 50, knopachtig: true, contrast: 8, context: ["main", "productformulier"] })] });
  const c4 = controleerCta(m(pagina(url, "pdp", vp("desktop"), vp("mobiel"))), k);
  assert(/desktop draagt 49%/.test(c4.toelichting) && !/52%/.test(c4.toelichting), `het echte aandeel van desktop (${c4.toelichting})`);
  // Mobiel het grootste (47% tegen 40%, de rest tablet): mobiel weegt, ook onder 50%.
  assert(wegendScherm({ ...shop, mobielAandeel: 0.47, desktopAandeel: 0.4 }) === "mobiel", "mobiel het grootste onder 50%: mobiel weegt");
  // Tegenhanger (oudere invoer, alleen mobiel bekend): mobiel boven 50% weegt, anders desktop en tablet samen.
  assert(wegendScherm({ ...shop, mobielAandeel: 0.72 }) === "mobiel" && wegendScherm({ ...shop, mobielAandeel: 0.476 }) === "desktop", "zonder desktopaandeel: de oude regel");
  const oud = controleerCta(m(pagina(url, "pdp", vp("desktop"), vp("mobiel"))), { ...shop, mobielAandeel: 0.476 });
  assert(/desktop en tablet dragen 52%/.test(oud.toelichting), `zonder desktopaandeel heet het "desktop en tablet" (${oud.toelichting})`);
});
await geval("afwijkend bedrag alleen onder de vouw", () => {
  const url = `${D}/products/kruk`;
  const f = leegFeiten(url, "desktop", { h1: "Kruk", tekstLengte: 2000, tekst: "Kruk\nOp voorraad",
    jsonLd: ld({ productOffers: [{ prijs: 100, valuta: "EUR", sku: null, url: null, beschikbaarheid: "InStock" }], productAfbeeldingen: 4, productBeschrijving: 400 }),
    elementen: [el("E1", ["prijs"], "€ 120,00", { y: 900, bovenVouw: false, context: ["main"] }), el("E2", ["cta"], "In winkelwagen", { y: 420, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })] });
  const o5 = controleerInformatie(m(pagina(url, "pdp", f, null)), shop);
  assert(/de prijs staat niet boven de vouw \("€ 120,00" op 900 px/.test(o5.toelichting) && /wijkt bovendien af/.test(o5.toelichting) && !/geen zichtbare prijs/.test(o5.toelichting), `een afwijkend bedrag onder de vouw: niet boven de vouw, met de afwijking (${o5.toelichting})`);
  // Tegenhanger: zonder enig zichtbaar bedrag blijft het "geen zichtbare prijs".
  const geen = controleerInformatie(m(pagina(url, "pdp", { ...f, elementen: f.elementen.filter((e) => e.id !== "E1") }, null)), shop);
  assert(/geen zichtbare prijs/.test(geen.toelichting), `geen bedrag: geen zichtbare prijs (${geen.toelichting})`);
});
await geval("tel-link is geen concurrent", () => {
  // De configurator staat op mobiel onder de vouw; verderop een grote "Call us" met een tel-link. Dat is een parallel pad.
  const url = `${D}/products/loungeset`;
  const f = leegFeiten(url, "mobiel", { elementen: [
    el("E1", ["cta"], "Design yours", { y: 1390, bovenVouw: false, breedte: 150, hoogte: 38, knopachtig: true, contrast: 8, context: ["main"] }),
    el("E2", ["cta"], "Call us", { y: 5400, bovenVouw: false, breedte: 170, hoogte: 52, knopachtig: true, contrast: 8, href: "tel:18005550100", context: ["main"] }),
  ] });
  const c4 = controleerCta(m(pagina(url, "pdp", null, f)), { ...shop, mobielAandeel: 0.7 });
  assert(!/Call us/.test(c4.toelichting) && !/CTA's concurreren/.test(c4.toelichting), `een tel-link concurreert niet met de koopknop (${c4.toelichting})`);
  // Tegenhanger: dezelfde knop zonder tel-link (een andere actie op de pagina) concurreert wel.
  const zonderTel = { ...f, elementen: f.elementen.map((e) => e.id === "E2" ? { ...e, tekst: "Request a quote", href: null } : e) };
  assert(/CTA's concurreren/.test(controleerCta(m(pagina(url, "pdp", null, zonderTel)), { ...shop, mobielAandeel: 0.7 }).toelichting), "een andere actie zonder tel-link concurreert nog steeds");
});
await geval("vouw op twee schermen met een kostenaandeel", () => {
  // Desktop weegt; de knop staat daar binnen een halve schermhoogte onder de vouw, en op mobiel (vrijwel altijd op een PDP)
  // ook onder de vouw maar binnen twee schermhoogtes: één afwijking, Voldoende.
  const url = `${D}/products/tafel`;
  const vp = (v: Viewport, y: number) => leegFeiten(url, v, { elementen: [el("E1", ["cta"], "Add to cart", { y, bovenVouw: false, breedte: 300, hoogte: 50, knopachtig: true, contrast: 8, context: ["main", "productformulier"] })] });
  const meting = m(pagina(url, "pdp", vp("desktop", 900), vp("mobiel", 1300)));
  const c3 = controleerFrictie(meting, { ...shop, mobielAandeel: 0.35, desktopAandeel: 0.6 });
  assert(c3.score === "voldoende" && /desktop/.test(c3.toelichting) && /mobiel/.test(c3.toelichting), `desktop weegt, binnen een halve schermhoogte: Voldoende, met beide schermen (${c3.score}: ${c3.toelichting})`);
  // Tegenhangers: zonder kostenaandeel twee afwijkingen (Onvoldoende, zoals voorheen); weegt mobiel, dan is de knop onder
  // de vouw op mobiel ernstig; staat hij op mobiel meer dan twee schermhoogtes lager, dan ook.
  assert(controleerFrictie(meting, shop).score === "onvoldoende", "zonder kostenaandeel: twee afwijkingen, Onvoldoende");
  assert(controleerFrictie(meting, { ...shop, mobielAandeel: 0.7, desktopAandeel: 0.28 }).score === "onvoldoende", "mobiel weegt en de knop staat daar onder de vouw: Onvoldoende");
  assert(controleerFrictie(m(pagina(url, "pdp", vp("desktop", 900), vp("mobiel", 2100))), { ...shop, mobielAandeel: 0.35, desktopAandeel: 0.6 }).score === "onvoldoende", "mobiel pas na twee schermhoogtes: Onvoldoende");
});
await geval("0 reviews", () => {
  assert(!TEKST.ratingTekst.test("0 reviews") && !TEKST.ratingTekst.test("0.0 out of 5"), "\"0 reviews\" en \"0.0 out of 5\" zijn geen beoordeling");
  assert(TEKST.ratingTekst.test("13 reviews") && TEKST.ratingTekst.test("1,204 reviews") && TEKST.ratingTekst.test("4.6 out of 5"), "een echt aantal of een echte score wel (vorige ronde)");
  const home = (tekst: string) => leegFeiten(`${D}/`, "desktop", { eindUrl: `${D}/`, telLink: "tel:18005550100", elementen: [el("E1", ["review"], tekst, { y: 200, hoogte: 24 })] });
  assert(controleerVertrouwen(m(pagina(`${D}/`, "home", home("0 reviews"), null))).score !== "goed", "\"0 reviews\" boven de vouw geeft geen Goed");
  assert(controleerVertrouwen(m(pagina(`${D}/`, "home", home("13 reviews"), null))).score === "goed", "\"13 reviews\" boven de vouw wel (tegenhanger)");
});
await geval("bbb in een hash en A+ als energielabel", () => {
  const keur = new RegExp(KEURMERK_BRON, "i");
  assert(!keur.test("banner a3bbb9f2c0_hero.jpg") && !keur.test("ffbbbc.png"), "\"bbb\" in een hash is geen keurmerk");
  assert(keur.test("bbb-seal.png") && keur.test("accredited business bbb") && keur.test("trustpilot-logo.svg"), "een BBB-logo wel (tegenhanger)");
  assert(!KEURMERK_TEKST.test("Energy rating A+") && !KEURMERK_TEKST.test("A+ rated heat pump"), "\"A+ rated\" alleen is geen keurmerk (energielabel)");
  assert(KEURMERK_TEKST.test("BBB A+ accredited") && KEURMERK_TEKST.test("A+ accredited business"), "BBB A+ wel (tegenhanger)");
});
await geval("tien cijfers aan elkaar en een verborgen tel-link", () => {
  for (const t of ["Artikelnummer 0612345678", "Order #0298765432", "EAN 0123456789", "SKU 1300123456"]) {
    assert(!telefoonIn(t), `geen telefoonnummer: "${t}"`);
  }
  for (const t of ["Bel 0612345678", "Tel: 0201234567", "06-12345678", "06 1234 5678", "+31612345678"]) {
    assert(!!telefoonIn(t), `wel een telefoonnummer: "${t}"`);
  }
  // Alleen een verborgen contactelement en een contactpagina: het bewijs is de contactpagina, niet het verborgen nummer.
  const f = leegFeiten(`${D}/`, "desktop", { contactLink: `${D}/pages/contact`, telLinks: ["tel:18005550199"],
    elementen: [el("E1", ["contact"], "1-800-555-0199", { y: 40, zichtbaar: false, bovenVouw: false, href: "tel:18005550199" }), el("E2", ["review"], "4.6 out of 5", { y: 200, hoogte: 24 })] });
  const c2 = controleerVertrouwen(m(pagina(`${D}/`, "home", f, null)));
  const contact = c2.bewijs.find((b) => b.signaal === "contact");
  assert(!!contact && /contactpagina/.test(contact.citaat) && !/0199/.test(contact.citaat), `een verborgen tel-link is geen contactbewijs (${contact?.citaat})`);
  // De extractie: telLink is de eerste ZICHTBARE tel-link of niets.
  assert(/var telA = telZichtbaar\[0\] \|\| null;/.test(EXTRACTIE_BRON), "de extractie valt niet terug op een verborgen tel-link");
});

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle tegenvoorbeelden van de jury (18 december) en de review (19 december) groen.");
}

main().catch((e) => { console.error(e); process.exit(1); });
