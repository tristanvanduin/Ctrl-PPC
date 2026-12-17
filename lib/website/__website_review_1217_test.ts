// Tegenvoorbeelden uit de review van 17 december 2026 op planpunt 1 (website). Verzonnen adressen op .example-domeinen en
// verzonnen bedragen; geen klantnaam en geen echte cijfers. Elke toets hier faalde op de stand vóór de reparatie (45db4a1);
// de doorverwijzing zelf toetst de browsercontrole (scripts/check-website-extractie.ts: kaal domein naar www en een oude
// naar een nieuwe collectie).
//
//   1. Een navigatie die door een andere werd onderbroken is geen "netwerk"; "netwerk" alleen bij net::ERR_*.
//   2. De tekenreeksen 'g-recaptcha-response' en 'h-captcha-response' (Shopify) tellen nooit als botblokkade, ook niet
//      op een pagina met weinig tekst; alleen een zichtbare captcha (widget of iframe) bij weinig tekst.
//   3. Bij een botblokkade (of geen inhoud) geen belofte "dezelfde uitkomst"; bij robots.txt wel.
//   4. De dekking van het hoofddomein: welk deel van de campagnekosten de keuze draagt, en onder de helft in de beperking.
//   5. Een GELADEN /collections/-pagina zonder herkende tegels is geen categoriepagina op het adres alleen.
//   6. #6 geeft geen laadreden als alleen een /products/-landingspagina niet laadde.

import { websitePuntOordeel } from "@/lib/second-opinion/website-punten";
import { voerWebsiteAuditUit } from "./audit";
import { controleerPlp, type PaginaMeting } from "./controles";
import { leegFeiten } from "./nep-feiten";
import type { WebsiteStand } from "./opslag";
import { kiesHoofddomein, kiesStartpaginas, lageDomeinDekking } from "./paginakeuze";
import { nepRenderer } from "./renderer";
import { lijktBotBlokkade, redenBijNavigatiefout } from "./renderer-playwright";
import { ALLES_TOEGESTAAN } from "./robots";
import { NIET_LEESBAAR_TEKST, TIJDELIJKE_REDENEN, type KlantKenmerken, type NietLeesbaarReden } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const shop: KlantKenmerken = { webshop: true, conversie: "transactie" };
const D = "https://www.tuin.example";
const kort = "Kussens voor buiten, weerbestendig en wasbaar. ".repeat(28); // ~1.300 tekens: een gewone korte collectiepagina
const shopifyBootstrap = `<script id="captcha-bootstrap">!function(){const c=['recaptcha-v3-token','g-recaptcha-response','h-captcha-response','password'];}();</script>`;

async function main() {
  console.log("1. een onderbroken navigatie is geen netwerkfout");
  const onderbroken = `page.goto: Navigation to "${D}/collections/kussens" is interrupted by another navigation to "chrome-error://chromewebdata/"`;
  assert(redenBijNavigatiefout(onderbroken) === "navigatie_onderbroken", `"interrupted by another navigation": navigatie_onderbroken (${redenBijNavigatiefout(onderbroken)})`);
  assert(redenBijNavigatiefout("page.goto: Target page, context or browser has been closed") === "renderer_onbeschikbaar", "een gesloten pagina of browser: het platform, geen netwerk");
  assert(redenBijNavigatiefout(`page.goto: net::ERR_CONNECTION_RESET at ${D}/`) === "netwerk", "net::ERR_* blijft netwerk");
  assert(redenBijNavigatiefout("page.goto: Timeout 20000ms exceeded.") === "time_out", "een time-out blijft time_out");
  assert(!/niets over de site/.test(NIET_LEESBAAR_TEKST.navigatie_onderbroken) && !TIJDELIJKE_REDENEN.has("navigatie_onderbroken"),
    "de onderbroken navigatie zegt niet 'niets over de site' en belooft geen nieuwe poging");

  console.log("2. de captcha-tekenreeksen van Shopify op een korte pagina");
  const html = (extra: string) => `<html><head><title>Kussens – Tuin</title></head><body><main>${kort}</main>${extra}</body></html>`;
  assert(!lijktBotBlokkade("Kussens – Tuin", kort, html(shopifyBootstrap)), "korte Shopify-pagina (1.300 tekens) met captcha-bootstrap: geen botblokkade");
  assert(!lijktBotBlokkade("Kussens – Tuin", kort, html(`<script src="https://js.hcaptcha.com/1/api.js"></script>`)), "alleen het script van hCaptcha (geen widget): geen botblokkade");
  assert(!lijktBotBlokkade("Kussens – Tuin", kort, html(`<iframe src="https://www.google.com/recaptcha/api2/anchor?k=x&size=invisible"></iframe>`)), "de onzichtbare reCAPTCHA (badge): geen botblokkade");
  assert(!lijktBotBlokkade("Kussens – Tuin", kort, html(`<script src="https://client.perimeterx.net/PXabc/main.min.js"></script>`)), "het sensorscript van PerimeterX: geen botblokkade");
  assert(lijktBotBlokkade("Tuin", "Even controleren of je een mens bent.", `<div class="h-captcha" data-sitekey="x"></div>`), "een zichtbaar hCaptcha-widget op een lege pagina: botblokkade");
  assert(lijktBotBlokkade("Tuin", "Even controleren.", `<iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor?k=x&size=normal"></iframe>`), "het iframe van een zichtbare reCAPTCHA op een lege pagina: botblokkade");

  console.log("3. geen belofte bij een botblokkade");
  const run = async (reden: NietLeesbaarReden) => {
    const renderer = nepRenderer({ [`${D}/`]: reden });
    const { resultaat } = await voerWebsiteAuditUit({
      datum: "2026-12-17", start: { hoofddomein: "tuin.example", homepage: `${D}/`, landingspaginas: [], reden: null },
      concurrentUrls: [], kenmerken: shop, duursteProduct: null,
    }, { renderer, haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
    const stand: WebsiteStand = { soort: "poging_mislukt", resultaat, leeftijd: 0 };
    return websitePuntOordeel(stand, 1, { webshop: true }).comments;
  };
  const bot = await run("bot_blokkade");
  assert(/hield de meting tegen/.test(bot), `de toelichting komt uit een echte meting met een botblokkade (${bot})`);
  assert(!/dezelfde uitkomst/.test(bot) && !/probeert het opnieuw/.test(bot), `botblokkade: geen belofte, de ene noch de andere kant op (${bot})`);
  const leeg = await run("geen_inhoud");
  assert(!/dezelfde uitkomst/.test(leeg), `geen inhoud: geen belofte "dezelfde uitkomst" (${leeg})`);
  const robots = await run("robots");
  assert(/dezelfde uitkomst/.test(robots), `robots.txt: wel "dezelfde uitkomst" (${robots})`);
  const net = await run("netwerk");
  assert(/probeert het opnieuw/.test(net), `netwerk: opnieuw proberen (${net})`);

  console.log("4. de dekking van het hoofddomein");
  const campagnes = [{ campaign_name: "Shopping alles", cost: 52_000 }, { campaign_name: "PMax", cost: 7_000 }, { campaign_name: "Zoeken merk", cost: 1_000 }];
  const smal = kiesHoofddomein({ eindadressen: [], creatieKosten: [{ final_urls: ["https://tuin.example/"], cost: 950 }, { final_urls: ["https://ander.example/"], cost: 50 }], campagneKosten: campagnes });
  assert(smal.hoofddomein === "tuin.example" && smal.dekking !== null && Math.abs(smal.dekking - 1000 / 60_000) < 1e-9, `de dekking is de creatiekosten gedeeld door de campagnekosten (${smal.dekking})`);
  const start = kiesStartpaginas({ eindadressen: [], creaties: [], domeinKosten: [{ final_urls: ["https://tuin.example/"], cost: 950 }, { final_urls: ["https://ander.example/"], cost: 50 }], campagneKosten: campagnes });
  const zin = lageDomeinDekking(start);
  assert(!!zin && /tuin\.example/.test(zin) && /2% van de campagnekosten/.test(zin) && /geef de website/i.test(zin), `onder de helft: de zin noemt domein, dekking en wat te doen (${zin})`);
  const { resultaat } = await voerWebsiteAuditUit({ datum: "2026-12-17", start, concurrentUrls: [], kenmerken: shop, duursteProduct: null },
    { renderer: nepRenderer({ [`${D}/`]: "time_out", "https://tuin.example/": "time_out" }), haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
  assert(/rust op advertenties/.test(resultaat.beperking ?? "") && resultaat.domeinDekking?.dekking === 0.017, `het resultaat bewaart de dekking en de beperking noemt hem (${resultaat.beperking}; ${JSON.stringify(resultaat.domeinDekking)})`);
  const breed = kiesStartpaginas({ eindadressen: [], creaties: [], domeinKosten: [{ final_urls: ["https://tuin.example/"], cost: 40_000 }], campagneKosten: campagnes });
  assert(lageDomeinDekking(breed) === null, "boven de helft: geen zin");
  assert(lageDomeinDekking(kiesStartpaginas({ website: "https://www.tuin.example/", eindadressen: [], creaties: [], domeinKosten: [{ final_urls: ["https://tuin.example/"], cost: 10 }], campagneKosten: campagnes })) === null,
    "een opgegeven website: geen dekking nodig");

  console.log("5. een geladen /collections/-pagina zonder tegels");
  const lpUrl = `${D}/collections/kussens`;
  const renderer = nepRenderer({
    [`${D}/`]: leegFeiten(`${D}/`, "desktop", { tekst: kort.repeat(3) }),
    [lpUrl]: leegFeiten(lpUrl, "desktop", { tekst: kort.repeat(3) }),
  });
  const r5 = await voerWebsiteAuditUit({
    datum: "2026-12-17", start: { hoofddomein: "tuin.example", homepage: `${D}/`, landingspaginas: [lpUrl], reden: null },
    concurrentUrls: [], kenmerken: shop, duursteProduct: null,
  }, { renderer, haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
  const lpType = r5.resultaat.paginas.find((p) => p.url === lpUrl)?.type;
  assert(lpType === "lp", `geladen zonder tegels: een landingspagina, geen categoriepagina op het adres (${lpType})`);

  console.log("6. #6 als alleen een productpagina niet laadde");
  const home: PaginaMeting = { url: `${D}/`, type: "home", feiten: { desktop: leegFeiten(`${D}/`, "desktop", { tekst: kort.repeat(3) }), mobiel: leegFeiten(`${D}/`, "mobiel", { tekst: kort.repeat(3) }) }, redenen: {} };
  const pdpLp: PaginaMeting = { url: `${D}/products/kussen-groen`, type: "lp", feiten: {}, redenen: { desktop: "time_out", mobiel: "time_out" } };
  const p6 = controleerPlp({ paginas: [home, pdpLp] }, shop);
  assert(/geen categoriepagina gevonden/.test(p6.toelichting) && !/kon niet worden geladen/.test(p6.toelichting), `alleen /products/ niet geladen: "geen categoriepagina gevonden" (${p6.toelichting})`);
  const ander: PaginaMeting = { url: `${D}/aanbieding`, type: "lp", feiten: {}, redenen: { desktop: "time_out", mobiel: "time_out" } };
  assert(/kon niet worden geladen/.test(controleerPlp({ paginas: [home, ander] }, shop).toelichting), "een andere landingspagina die niet laadde: wel de laadreden");

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle tegenvoorbeelden van de review (website) groen.");
}

void main().catch((e) => { console.error(e); process.exit(1); });
