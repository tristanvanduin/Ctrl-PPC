// Tegenvoorbeelden uit de jury van 19 december 2026 (Second Opinion, ronde 6, verbeterplan punt 6 en 7): website-claims aan
// de context toetsen. Verzonnen pagina's op .example-domeinen; geen klantnaam, geen echte bedragen, plaatsen of sitecopy.
// De tegenvoorbeelden van de vorige rondes (__website_jury_1217c_test.ts, __website_jury_1218_test.ts) blijven daar staan en
// moeten groen blijven; hier staat per reparatie ook de tegenhanger die NIET mag doorschieten.
//
//   1. Een doorgestreepte prijs is een promotie, geen (concrete) USP.
//   2. Een USP met een materiaal uit een ander domein dan het product ("katoen" onder de koopknop van een stalen beker) is
//      een verkeerde claim; een herkomstplaats die niet in de adressen van de site staat, telt niet als USP.
//   3. "Made to order" op de pagina: InStock in de JSON-LD is geen bewijs van voorraad.
//   4. Broodkruimels alleen in de JSON-LD tellen niet als zichtbaar.
//   5. De drempel voor gratis verzending tegen de feedprijzen ("n van m onder de drempel"), nooit "elke bestelling".
//   6. Een klant die vooral via de telefoon verkoopt: belbalk en tel-link, geen "vaste koopknop".
//
// Elk geval draait los (`geval`): een functie die op de basis nog niet bestaat, laat alleen dat geval falen.

import * as C from "./controles";
import type { PaginaMeting, WebsiteMeting } from "./controles";
import * as I from "./invoer";
import { el, leegFeiten } from "./nep-feiten";
import type { KlantKenmerken, PaginaFeiten, PaginaType, WebsiteOordeel } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}
async function geval(naam: string, f: () => void | Promise<void>): Promise<void> {
  try { await f(); } catch (e) { failed++; console.error(`  ✗ ${naam}: crasht (${e instanceof Error ? e.message : String(e)})`); }
}
const fn = <T>(mod: unknown, naam: string): T => {
  const f = (mod as Record<string, unknown>)[naam];
  if (typeof f !== "function") throw new Error(`${naam} bestaat niet`);
  return f as T;
};

const D = "https://www.bekerwinkel.example";
const shop: KlantKenmerken = { webshop: true, conversie: "transactie" };
const pagina = (url: string, type: PaginaType, desktop: PaginaFeiten | null, mobiel: PaginaFeiten | null): PaginaMeting =>
  ({ url, type, feiten: { ...(desktop ? { desktop } : {}), ...(mobiel ? { mobiel } : {}) }, redenen: {} });
const m = (...p: PaginaMeting[]): WebsiteMeting => ({ paginas: p });
const ld = (over: Partial<PaginaFeiten["jsonLd"]> = {}): PaginaFeiten["jsonLd"] => ({
  typen: ["Product"], productPrijs: null, productValuta: null, beschikbaarheid: "InStock", aggregateRating: null, breadcrumb: false, itemList: false, organisatie: false, ...over,
});
const alles = (o: WebsiteOordeel) => `${o.toelichting} ${(o.opmerkingen ?? []).join(" ")}`;

// Een verzonnen stalen beker met een tekstblok uit een sjabloon van een textielproduct.
const BEKER_TEKST = "Thermobeker 400 ml - Mosgroen . Beker . Onze dubbelwandige beker houdt koffie urenlang warm. Gemaakt van roestvrij staal (stainless steel) met een rubber voet, BPA free en vaatwasserbestendig.";
const ADRESSEN = ["Zandhoven, Oosterland, Kustland"];

function bekerPdp(over: { productTekst?: string | null; adressen?: string[]; extra?: ReturnType<typeof el>[] } = {}): PaginaFeiten {
  return leegFeiten(`${D}/products/thermobeker`, "desktop", {
    h1: "Thermobeker 400 ml",
    jsonLd: ld({ productTekst: over.productTekst === undefined ? BEKER_TEKST : over.productTekst, adressen: over.adressen ?? ADRESSEN, productOffers: [{ prijs: 32, valuta: "XKD", sku: null, url: null, beschikbaarheid: "InStock" }] }),
    elementen: [
      el("E1", ["usp"], "Gratis verzending vanaf 75 in heel Kustland", { y: 10 }),
      el("E2", ["prijs"], "$32.00", { y: 400, x: 900, context: ["main"] }),
      el("E3", ["doorgestreept"], "$40.00", { y: 400, x: 820, context: ["main"] }),
      el("E4", ["usp"], "Certified Kustland Made & Owned", { y: 520, context: ["main"] }),
      el("E5", ["usp"], "Designed and made in Kalkwijk, Westerland", { y: 540, context: ["main"] }),
      el("E6", ["usp"], "100% Kustland-Grown Cotton", { y: 580, context: ["main"] }),
      el("E7", ["usp"], "Natural fibres, gentle on baby's skin", { y: 600, context: ["main"] }),
      el("E8", ["usp"], "30 dagen retour", { y: 620, context: ["main"] }),
      ...(over.extra ?? []),
    ],
  });
}

async function main(): Promise<void> {
  console.log("1. Een doorgestreepte prijs is een promotie");
  await geval("doorgestreept", () => {
    const pdp = bekerPdp();
    const o8 = C.controleerUsps(m(pagina(`${D}/products/thermobeker`, "pdp", pdp, null)), shop);
    assert(!/concreet: [^;]*doorgestreepte prijs/.test(o8.toelichting), `de doorgestreepte prijs staat niet bij de concrete USP's (${o8.toelichting})`);
    assert(/Promotie, geen vaste USP: "doorgestreepte prijs/.test(o8.toelichting), `hij staat apart als promotie (${o8.toelichting})`);
    // Tegenvoorbeeld vorige ronde: uspsOp vindt de korting nog steeds (alleen niet als concrete USP).
    const u = C.uspsOp(pdp).filter((x) => /doorgestreepte/.test(x.tekst));
    assert(u.length === 1 && !u[0].concreet, `uspsOp ziet de korting, niet als concreet (${JSON.stringify(u.map((x) => [x.tekst, x.concreet]))})`);
    // Tegenvoorbeeld: een vaste korting in tekst ("10% korting op je eerste bestelling") blijft een gewone USP.
    const home = leegFeiten(`${D}/`, "desktop", { elementen: [el("E1", ["usp"], "10% korting op je eerste bestelling", { y: 10 }), el("E2", ["usp"], "30 dagen retour", { y: 10 }), el("E3", ["usp"], "Gratis verzending vanaf 50", { y: 10 })] });
    const oh = C.controleerUsps(m(pagina(`${D}/`, "home", home, null)), shop);
    assert(!/Promotie, geen vaste USP/.test(oh.toelichting), `een vaste kortingsbelofte is geen promotie (${oh.toelichting})`);
  });

  console.log("2. Claims uit een ander domein en herkomst");
  await geval("verkeerde claim", () => {
    const pdp = bekerPdp();
    const o8 = C.controleerUsps(m(pagina(`${D}/products/thermobeker`, "pdp", pdp, null)), shop);
    assert(/Materiaalclaim om te controleren op de productpagina: "[^"]*Cotton/.test(o8.toelichting) && /textiel/.test(o8.toelichting) && /metaal/.test(o8.toelichting), `de katoenclaim staat als verkeerde claim, met materiaal tegen materiaal (${o8.toelichting})`);
    assert(/Herkomstclaim om te controleren: "Designed and made in Kalkwijk, Westerland"/.test(o8.toelichting) && /Zandhoven/.test(o8.toelichting), `de herkomstplaats buiten de adressen staat als te controleren (${o8.toelichting})`);
    assert(!/concreet: [^;]*Kalkwijk/.test(o8.toelichting) && !/o\.a\.[^;]*Kalkwijk/.test(o8.toelichting), `de herkomstclaim telt niet als USP (${o8.toelichting})`);
    assert(/Certified Kustland Made & Owned/.test(o8.toelichting), `een claim op landniveau blijft gewoon een USP (${o8.toelichting})`);
    assert(o8.score !== "goed", `met een verkeerde claim nooit Goed (${o8.score})`);
    assert(o8.bewijs.some((b) => b.signaal === "claim_ander_materiaal"), "de verkeerde claim staat als bewijs met citaat");
  });
  await geval("verkeerde claim: tegenvoorbeelden", () => {
    // Een katoenen product met dezelfde katoenclaim: geen probleem.
    const katoen = bekerPdp({ productTekst: "Rompertje van biologisch katoen (organic cotton), zacht voor de babyhuid. Natuurlijke vezels, op 40 graden te wassen, gemaakt in Zandhoven." });
    const ok = C.controleerUsps(m(pagina(`${D}/products/rompertje`, "pdp", katoen, null)), shop);
    assert(!/Materiaalclaim om te controleren/.test(ok.toelichting), `katoen bij een katoenen product is geen verkeerde claim (${ok.toelichting})`);
    // Zonder productgegevens (oudere meting): nooit een verkeerde claim.
    const oud = bekerPdp({ productTekst: null, adressen: [] });
    const o = C.controleerUsps(m(pagina(`${D}/products/thermobeker`, "pdp", oud, null)), shop);
    assert(!/Materiaalclaim|Herkomstclaim/.test(o.toelichting), `zonder productgegevens en adressen geen claimoordeel (${o.toelichting})`);
    // Een ontkend materiaal ("plastic free") is geen claim over het materiaal.
    assert(C.claimProbleem("Plastic free packaging", bekerPdp({ productTekst: "Rompertje van biologisch katoen, zacht voor de babyhuid, met natuurlijke vezels en drukknoopjes zonder nikkel." })) === null, "'plastic free' op een katoenen product is geen verkeerde claim");
    // Een herkomstplaats die wel in de adressen staat: concreet.
    const zelf = bekerPdp({ extra: [el("E9", ["usp"], "Handmade in Zandhoven since 1990", { y: 640, context: ["main"] })] });
    assert(C.claimProbleem("Handmade in Zandhoven since 1990", zelf) === null, "een herkomstplaats uit de adressen is geen probleem");
    // Vorige ronde: "Designed and made in Ohio" zonder adressen blijft concreet.
    const ohio = leegFeiten(`${D}/`, "desktop", { elementen: [el("E3", ["usp"], "Designed and made in Ohio", { y: 40 })] });
    assert(C.uspsOp(ohio).some((x) => /Ohio/.test(x.tekst) && x.concreet), "zonder adressen blijft een herkomstclaim concreet (vorige ronde)");
  });

  console.log("3. Made to order: InStock is geen bewijs");
  await geval("made to order", () => {
    const url = `${D}/products/bank`;
    const f = leegFeiten(url, "desktop", {
      h1: "Driezitsbank", tekstLengte: 3000, hoofdTekst: "Driezitsbank. Made to order in 8-10 weeks. Free delivery.",
      tekst: "Driezitsbank. Made to order in 8-10 weeks. Free delivery.",
      jsonLd: ld({ productOffers: [{ prijs: 2400, valuta: "XKD", sku: null, url: null, beschikbaarheid: "InStock" }] }),
      elementen: [el("E1", ["prijs"], "2.400", { y: 300, context: ["main"] }), el("E2", ["cta"], "Add to cart", { y: 400, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })],
    });
    const o5 = C.controleerInformatie(m(pagina(url, "pdp", f, null)), shop);
    assert(!o5.bewijs.some((b) => b.signaal === "voorraad"), `InStock telt niet als voorraadbewijs (${o5.bewijs.map((b) => b.citaat).join(" | ")})`);
    assert(/Niet vastgesteld: [^.]*voorraad \(de pagina zegt "Made to order"/.test(o5.toelichting), `voorraad niet vastgesteld, met de reden (${o5.toelichting})`);
    assert(/backorder/.test(alles(o5)), `de opmerking noemt de beschikbaarheid in de feed (${alles(o5)})`);
    // Tegenvoorbeeld: zonder "made to order" blijft InStock het bewijs.
    const g = leegFeiten(url, "desktop", { ...f, hoofdTekst: "Driezitsbank. Free delivery.", tekst: "Driezitsbank. Free delivery." });
    const o5b = C.controleerInformatie(m(pagina(url, "pdp", g, null)), shop);
    assert(o5b.bewijs.some((b) => b.signaal === "voorraad" && /InStock/.test(b.citaat)), "zonder 'made to order' telt InStock wel");
  });

  console.log("4. Broodkruimels alleen in de JSON-LD");
  await geval("broodkruimels", () => {
    const home = leegFeiten(`${D}/`, "desktop", { nav: { aanwezig: true, zichtbaar: true, topItems: 5, links: [{ tekst: "Bekers", href: `${D}/collections/bekers`, zichtbaar: true }] }, zoekveld: { zichtbaar: true, elementId: "E3" }, elementen: [el("E1", ["nav"], "Bekers", { y: 60 }), el("E3", ["zoek"], "Zoeken", { y: 20 })] });
    const mob = leegFeiten(`${D}/`, "mobiel", { menuknop: { zichtbaar: true, y: 12, elementId: "E2" }, elementen: [el("E2", ["menuknop"], "Menu", { y: 12 })] });
    const pdpJson = leegFeiten(`${D}/products/thermobeker`, "desktop", { broodkruimels: { elementId: null, tekst: "BreadcrumbList (JSON-LD)", alleenJsonLd: true } });
    const o1 = C.controleerNavigatie(m(pagina(`${D}/`, "home", home, mob), pagina(`${D}/products/thermobeker`, "pdp", pdpJson, null)), shop);
    assert(o1.score !== "goed" && /broodkruimels alleen in de productgegevens \(JSON-LD\)/.test(o1.toelichting), `#1 niet Goed op alleen JSON-LD (${o1.score}: ${o1.toelichting})`);
    // Oudere meting zonder vlag, met de vaste tekst: ook niet zichtbaar.
    const oud = leegFeiten(`${D}/products/thermobeker`, "desktop", { broodkruimels: { elementId: null, tekst: "BreadcrumbList (JSON-LD)" } });
    assert(!C.zichtbareBroodkruimels(oud.broodkruimels), "de oude tekst 'BreadcrumbList (JSON-LD)' telt ook niet als zichtbaar");
    // Tegenvoorbeeld (demo): zichtbare tekst zonder element-id telt wel.
    assert(C.zichtbareBroodkruimels({ elementId: null, tekst: "Home > Bekers > Thermobeker" }), "zichtbare broodkruimels zonder element-id tellen wel");
    const pdpZicht = leegFeiten(`${D}/products/thermobeker`, "desktop", { broodkruimels: { elementId: null, tekst: "Home > Bekers > Thermobeker" } });
    const o1b = C.controleerNavigatie(m(pagina(`${D}/`, "home", home, mob), pagina(`${D}/products/thermobeker`, "pdp", pdpZicht, null)), shop);
    assert(o1b.bewijs.some((b) => b.signaal === "broodkruimels"), `zichtbare broodkruimels zijn bewijs (${o1b.toelichting})`);
  });

  console.log("5. De drempel voor gratis verzending tegen de feed");
  await geval("drempel feed", () => {
    // Een vuurtafelwinkel: de gemeten PDP kost 2.150, de geadverteerde producten zijn veel goedkoper; 3 van 200 onder de 99.
    const prijzen = [...Array.from({ length: 3 }, (_, i) => 49 + i), ...Array.from({ length: 197 }, (_, i) => 150 + i * 5)].sort((a, b) => a - b);
    const k: KlantKenmerken = { ...shop, markt: { land: "US", valuta: "USD", locale: "en-US" }, feedPrijzen: { prijzen, bron: "geadverteerd", valuta: "USD" } };
    const url = `${D}/products/vuurtafel`;
    const pdp = leegFeiten(url, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 2150, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [el("E1", ["usp"], "Free Shipping On Orders Over $99", { y: 10 })] });
    const o8 = C.controleerUsps(m(pagina(url, "pdp", pdp, null)), k);
    const t = alles(o8);
    assert(/3 van de 200 geadverteerde producten/.test(t) && /US\$\s?99/.test(t) && /mediane feedprijs US\$\s?633/.test(t), `de drempel staat tegen de feed: n van m en de feedmediaan (${t})`);
    assert(!/elke bestelling/.test(t) && !/2150|2\.150/.test(t), `geen "elke bestelling" en niet de prijs van de gemeten pagina (${t})`);
    // Tegenvoorbeeld: een drempel boven de meeste feedprijzen (een bidonwinkel) is een hefboom-zin, en blijft concreet.
    const goedkoop = Array.from({ length: 150 }, (_, i) => 20 + (i % 30));
    const kb: KlantKenmerken = { ...shop, markt: { land: "AU", valuta: "AUD", locale: "en-AU" }, feedPrijzen: { prijzen: goedkoop.sort((a, b) => a - b), bron: "geadverteerd", valuta: "AUD" } };
    const bidon = leegFeiten(`${D}/products/bidon`, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 35, valuta: "AUD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [el("E1", ["usp"], "Free shipping on all orders over $75", { y: 10 })] });
    const ob = C.controleerUsps(m(pagina(`${D}/products/bidon`, "pdp", bidon, null)), kb);
    assert(/150 van de 150 geadverteerde producten/.test(alles(ob)) && /tweede product of een bundel/.test(alles(ob)) && /concreet: "Free shipping on all orders over \$75"/.test(ob.toelichting), `drempel boven de feedprijzen: hefboom, en concreet (${alles(ob)})`);
    // Tegenvoorbeeld vorige ronde: zonder feed blijft de paginaregel (geen onderscheid bij $50 tegen een product van $640).
    const lantaarn = leegFeiten(`${D}/products/lantaarn`, "desktop", { jsonLd: ld({ productOffers: [{ prijs: 640, valuta: "USD", sku: null, url: null, beschikbaarheid: "InStock" }] }), elementen: [el("E1", ["usp"], "Free Shipping On Orders Over $50", { y: 10 })] });
    const ol = C.controleerUsps(m(pagina(`${D}/products/lantaarn`, "pdp", lantaarn, null)), shop);
    assert(/geen onderscheid/.test(alles(ol)) && !/elke bestelling/.test(alles(ol)), `zonder feed: geen onderscheid, zonder "elke bestelling" (${alles(ol)})`);
  });
  await geval("feedprijzen uit de feedrijen", () => {
    const feedPrijzenUit = fn<typeof I.feedPrijzenUit>(I, "feedPrijzenUit");
    const rijen = [...Array.from({ length: 30 }, (_, i) => ({ price: 100 + i, currency_code: "usd", impressions: 5 })), ...Array.from({ length: 100 }, () => ({ price: 2000, currency_code: "usd", impressions: 0 }))];
    const r = feedPrijzenUit(rijen);
    assert(!!r && r.bron === "geadverteerd" && r.prijzen.length === 30 && r.valuta === "USD", `alleen de geadverteerde producten (${JSON.stringify(r && { ...r, prijzen: r.prijzen.length })})`);
    const weinig = feedPrijzenUit([...rijen.slice(0, 5), ...rijen.slice(30)]);
    assert(!!weinig && weinig.bron === "feed" && weinig.prijzen.length === 105, "met te weinig geadverteerde producten de hele feed");
  });

  console.log("6. De telefoon als hoofdpad");
  await geval("telefoon", () => {
    const telefoonAandeelUit = fn<typeof I.telefoonAandeelUit>(I, "telefoonAandeelUit");
    const acties = [
      { conversion_action_id: "1", name: "Telefonische verkoop", category: "PURCHASE", type: "UPLOAD_CLICKS", include_in_conversions_metric: true },
      { conversion_action_id: "2", name: "Chatgesprek", category: "CONTACT", type: "GOOGLE_ANALYTICS_4_CUSTOM", include_in_conversions_metric: true },
      { conversion_action_id: "3", name: "Calls from ads", category: "PHONE_CALL_LEAD", type: "AD_CALL", include_in_conversions_metric: true },
      { conversion_action_id: "4", name: "Aankoop web", category: "PURCHASE", type: "WEBPAGE", include_in_conversions_metric: false },
    ];
    const a = telefoonAandeelUit(acties, [
      { conversion_action_id: "1", conversion_action_name: "Telefonische verkoop", conversions_value: 8000 },
      { conversion_action_id: "2", conversion_action_name: "Chatgesprek", conversions_value: 1000 },
      { conversion_action_id: "3", conversion_action_name: "Calls from ads", conversions_value: 1000 },
      { conversion_action_id: "4", conversion_action_name: "Aankoop web", conversions_value: 50000 },
    ]);
    assert(a === 0.9, `90% via de telefoon; een actie buiten de kolom telt niet (${a})`);

    const url = `${D}/products/hoekbank`;
    const mob = leegFeiten(url, "mobiel", { telLink: "tel:+10000000001", elementen: [
      el("E1", ["cta"], "Choose layout", { y: 1480, bovenVouw: false, hoogte: 38, knopachtig: true, contrast: 6, context: ["main", "productformulier"] }),
      el("E2", ["contact"], "Call 1-000-000-0001", { tag: "a", href: "tel:+10000000001", y: 1900, bovenVouw: false, hoogte: 30, context: ["main"] }),
    ] });
    const dt = leegFeiten(url, "desktop", { telLink: "tel:+10000000001", elementen: [el("E1", ["cta"], "Customize yours", { y: 500, knopachtig: true, contrast: 6, context: ["main", "productformulier"] })] });
    const kT: KlantKenmerken = { ...shop, mobielAandeel: 0.7, desktopAandeel: 0.28, telefoonAandeel: 0.9 };
    const meting = m(pagina(url, "pdp", dt, mob));
    const o3 = C.controleerFrictie(meting, kT);
    const o4 = C.controleerCta(meting, kT);
    for (const [n, o] of [["#3", o3], ["#4", o4]] as const) {
      assert(!/vaste koopknop/.test(alles(o)) && /vaste belbalk/.test(alles(o)) && /tel:\+10000000001/.test(alles(o)), `${n}: belbalk en tel-link, geen vaste koopknop (${alles(o)})`);
    }
    assert(/het nummer \(tel:\+10000000001\) is hier de primaire CTA/.test(o4.toelichting), `#4 noemt de tel-link als primaire CTA (${o4.toelichting})`);
    assert(/het telefoonnummer \(tel:\+10000000001\) staat op mobiel onder de vouw/.test(o3.toelichting), `#3 meet het nummer op mobiel (${o3.toelichting})`);
    // Tegenvoorbeeld: een webshop waar de telefoon weinig brengt, houdt de koopknop.
    const kW: KlantKenmerken = { ...kT, telefoonAandeel: 0.1 };
    assert(/vaste koopknop/.test(alles(C.controleerFrictie(meting, kW))) && !/belbalk/.test(alles(C.controleerCta(meting, kW))), "bij 10% via de telefoon blijft het advies een koopknop");
  });

  console.log("7. Klein: het venster van het kostenaandeel en een advies voor desktop");
  await geval("venster en desktop", () => {
    const url = `${D}/products/vuurtafel`;
    const knop = (y: number) => el("E1", ["cta"], "ADD TO CART", { y, bovenVouw: false, hoogte: 52, knopachtig: true, contrast: 6, context: ["main", "productformulier"] });
    const meting = m(pagina(url, "pdp", leegFeiten(url, "desktop", { elementen: [knop(1027)] }), leegFeiten(url, "mobiel", { elementen: [knop(2119)] })));
    const k: KlantKenmerken = { ...shop, mobielAandeel: 0.47, desktopAandeel: 0.49, aandeelVenster: "sep t/m nov 2026" };
    const o4 = C.controleerCta(meting, k);
    assert(/desktop draagt 49% van de advertentiekosten in sep t\/m nov 2026/.test(o4.toelichting), `het venster bij het aandeel (${o4.toelichting})`);
    assert(/Advies voor desktop:/.test(o4.toelichting) && /vaste koopknop op mobiel/.test(o4.toelichting), `een advies voor desktop naast dat voor mobiel (${o4.toelichting})`);
    // Tegenvoorbeeld: weegt mobiel, dan geen advies voor desktop.
    const o4m = C.controleerCta(meting, { ...k, mobielAandeel: 0.7, desktopAandeel: 0.28 });
    assert(!/Advies voor desktop/.test(o4m.toelichting), `mobiel weegt: geen desktopadvies (${o4m.toelichting})`);
    const kort = fn<typeof I.maandBereikKort>(I, "maandBereikKort");
    assert(kort("2026-09-01", "2026-11-01") === "sep t/m nov 2026" && kort("2025-12-01", "2026-02-01") === "dec 2025 t/m feb 2026", "maandBereikKort");
  });

  if (failed > 0) { console.error(`\n${failed} toets(en) gefaald`); process.exit(1); }
  console.log("\nAlle toetsen geslaagd");
}

void main();
