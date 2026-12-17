// Tegenvoorbeelden uit de jury van 17 december 2026 (planpunt 1: website, eerlijke oorzaak en het goede domein).
// Verzonnen adressen op .example-domeinen; geen klantnaam, geen echte cijfers. Elke toets hier faalde op de stand
// vóór de reparatie.
//
//   1. Formulier-captcha's (Shopify zet `captcha-bootstrap` op elke winkel) zijn geen botblokkade bij een gewone
//      pagina; een echte uitdaging (Cloudflare, DataDome, PerimeterX) wel.
//   2. Een kale 403 of 429 is "geweigerd" met de status, geen botblokkade; een fout zonder HTTP-antwoord is "netwerk",
//      nooit "de server gaf een foutcode".
//   3. #6 geeft bij niet geladen pagina's de laadreden (dezelfde als #1), en een niet geladen /collections/-pagina is
//      op het adres een categoriepagina.
//   4. Het hoofddomein volgt de kosten van de laatste 13 maanden, niet het aantal (ook oude) advertenties; zonder
//      domein boven de helft noemt de keuze de kandidaten met hun aandeel.
//   5. "De volgende Second Opinion probeert het opnieuw" alleen als de oorzaak tijdelijk kan zijn.

import { websitePuntOordeel } from "@/lib/second-opinion/website-punten";
import { voerWebsiteAuditUit } from "./audit";
import { controleerNavigatie, controleerPlp, type PaginaMeting } from "./controles";
import { leegFeiten } from "./nep-feiten";
import type { WebsiteStand } from "./opslag";
import { isCategorieAdres, kiesStartpaginas } from "./paginakeuze";
import { nepRenderer } from "./renderer";
import { beoordeelAntwoord, lijktBotBlokkade, redenBijNavigatiefout, redenBijPaginafout } from "./renderer-playwright";
import { ALLES_TOEGESTAAN } from "./robots";
import { nietLeesbaarTekst, NIET_LEESBAAR_TEKST, type KlantKenmerken } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const shop: KlantKenmerken = { webshop: true, conversie: "transactie" };
const gewoneTekst = "Leren banken en fauteuils, gratis bezorgd. ".repeat(80); // ruim 2.000 tekens

// Het fragment dat Shopify op elke winkel zet (formulierbeveiliging voor nieuwsbrief en contact), nagebouwd.
const shopifyFragment = `<html><head><title>Banken | Meubelwinkel</title></head><body><main>${gewoneTekst}</main>`
  + `<script id="captcha-bootstrap">!function(){'use strict';const t='contact',e='account',n='new_comment',o=[[t,t],['blogs',n],['comments',n],[t,'customer']],`
  + `c=[[e,'customer_login'],[e,'guest_login'],[e,'recover_customer_password'],[e,'create_customer']],r=t=>t.map((([t,e])=>\`form[action*="/\${t}"] input[name="form_type"][value="\${e}"]\`)).join(','),`
  + `a=['g-recaptcha-response','h-captcha-response'];}();</script></body></html>`;

async function main() {
  console.log("1. botblokkade: formulier-captcha tegen echte uitdaging");
  assert(!lijktBotBlokkade("Banken | Meubelwinkel", gewoneTekst, shopifyFragment), "Shopify captcha-bootstrap met gewone tekst: geen botblokkade");
  assert(!lijktBotBlokkade("Shop", gewoneTekst, `<div class="g-recaptcha" data-sitekey="x"></div>${gewoneTekst}`), "reCAPTCHA in een contactformulier op een gewone pagina: geen botblokkade");
  assert(!lijktBotBlokkade("Shop", gewoneTekst, `<script>a.src='/cdn-cgi/challenge-platform/scripts/jsd/main.js'</script>`), "het detectiescript van Cloudflare op een gewone pagina: geen botblokkade");
  const cloudflare = `<html><head><title>Just a moment...</title></head><body><div id="cf-challenge-running">Checking your browser</div><script>window._cf_chl_opt={}</script><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/jsch/v1"></script></body></html>`;
  assert(lijktBotBlokkade("Just a moment...", "Checking your browser before accessing the site.", cloudflare), "Cloudflare-uitdaging: botblokkade");
  assert(lijktBotBlokkade("Winkel", gewoneTekst, `<script>window._cf_chl_opt={}</script>${gewoneTekst}`), "cf_chl_ telt altijd, ook met veel tekst");
  assert(lijktBotBlokkade("Winkel", gewoneTekst, `<iframe src="https://geo.captcha-delivery.com/captcha/"></iframe>`), "DataDome (captcha-delivery) telt altijd");
  assert(lijktBotBlokkade("Winkel", gewoneTekst, `<div id="px-captcha"></div>`), "PerimeterX (px-captcha) telt altijd");
  assert(lijktBotBlokkade("Winkel", "Bevestig dat je geen robot bent.", `<div class="g-recaptcha"></div>`), "een captcha zonder verdere inhoud (weinig tekst): botblokkade");

  console.log("2. de reden bij een weigering of een netwerkfout");
  const kaal403 = beoordeelAntwoord(403, "Forbidden", gewoneTekst, `<html><body>${gewoneTekst}</body></html>`);
  assert(kaal403?.reden === "geweigerd", `een 403 zonder uitdaging: geweigerd, niet botblokkade (${kaal403?.reden})`);
  assert(beoordeelAntwoord(429, "Too many requests", "", "<html></html>")?.reden === "geweigerd", "een kale 429: geweigerd");
  assert(beoordeelAntwoord(403, "Just a moment...", "", cloudflare)?.reden === "bot_blokkade", "een 403 MET Cloudflare-uitdaging: botblokkade");
  assert(beoordeelAntwoord(500, "Fout", "", "")?.reden === "http_fout", "een 500: http_fout");
  assert(beoordeelAntwoord(200, "Banken", gewoneTekst, shopifyFragment) === null, "een 200 met Shopify-fragment: leesbaar");
  assert(redenBijNavigatiefout("net::ERR_PROXY_CONNECTION_FAILED at https://www.winkel.example/") === "netwerk", "een proxyfout zonder antwoord: netwerk");
  assert(redenBijNavigatiefout("net::ERR_FAILED at https://www.winkel.example/") === "netwerk", "een afgebroken verzoek (route.abort failed): netwerk");
  assert(redenBijNavigatiefout("page.goto: Timeout 20000ms exceeded.") === "time_out", "een time-out blijft time_out");
  assert(redenBijPaginafout("page.evaluate: Target page, context or browser has been closed") === "renderer_onbeschikbaar", "een fout van de browser na het laden: niet de site");
  assert(!/foutcode/.test(nietLeesbaarTekst("netwerk")) && /niets over de site/.test(nietLeesbaarTekst("netwerk")), "de tekst van netwerk noemt geen foutcode en zegt dat het niets over de site zegt");
  const t403 = nietLeesbaarTekst("geweigerd", 403);
  assert(/403/.test(t403) && /niet vastgesteld/.test(t403) && t403 !== NIET_LEESBAAR_TEKST.bot_blokkade, `de tekst van een 403 noemt de status en dat de oorzaak niet vastgesteld is (${t403})`);

  console.log("3. #6 bij niet geladen pagina's");
  const D = "https://www.meubel.example";
  assert(isCategorieAdres(`${D}/collections/leren-banken`), "/collections/<naam> is op het adres een categoriepagina");
  assert(isCategorieAdres(`${D}/product-category/banken/`) && isCategorieAdres(`${D}/category/stoelen`), "/product-category/ en /category/ ook");
  assert(!isCategorieAdres(`${D}/collections/banken/products/bank-1`) && !isCategorieAdres(`${D}/products/bank-1`), "een productadres niet");
  for (const [naam, nep] of [
    ["netwerk", { reden: "netwerk" as const, detail: "net::ERR_PROXY_CONNECTION_FAILED" }],
    ["403", { reden: "geweigerd" as const, httpStatus: 403, detail: "status 403, geen uitdaging herkend" }],
  ] as const) {
    const renderer = nepRenderer({ [`${D}/`]: nep, [`${D}/collections/*`]: nep });
    const { resultaat } = await voerWebsiteAuditUit({
      datum: "2026-12-17",
      start: { hoofddomein: "meubel.example", homepage: `${D}/`, landingspaginas: [`${D}/collections/leren-banken`, `${D}/collections/fauteuils`], reden: null },
      concurrentUrls: [], kenmerken: shop, duursteProduct: null,
    }, { renderer, haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
    const o1 = resultaat.oordelen[1].toelichting, o6 = resultaat.oordelen[6].toelichting;
    assert(o6 === o1, `${naam}: #6 geeft dezelfde laadreden als #1 (#6 "${o6}")`);
    assert(!/geen categoriepagina gevonden/.test(o6), `${naam}: #6 zegt niet "geen categoriepagina gevonden"`);
    assert(resultaat.paginas.filter((p) => p.url.includes("/collections/")).every((p) => p.type === "plp"), `${naam}: de niet geladen /collections/-pagina's staan als categoriepagina`);
    assert(!/hield de meting tegen|foutcode/.test(o1), `${naam}: #1 wijt het niet aan botbescherming of een foutcode (${o1})`);
    if (naam === "403") assert(resultaat.paginas.every((p) => p.httpStatus === 403 && !!p.detail), "de status en het detail staan per pagina in het resultaat");
  }
  // Controle los: home geladen zonder categorielink, een landingspagina niet geladen: ook dan de laadreden.
  const home: PaginaMeting = { url: `${D}/`, type: "home", feiten: { desktop: leegFeiten(`${D}/`, "desktop", { tekst: gewoneTekst }) }, redenen: { mobiel: "time_out" } };
  const lp: PaginaMeting = { url: `${D}/aanbieding`, type: "lp", feiten: {}, redenen: { desktop: "netwerk", mobiel: "netwerk" } };
  const p6 = controleerPlp({ paginas: [home, lp] }, shop);
  assert(p6.score === "niet_beoordeeld" && /kon niet worden geladen/.test(p6.toelichting) && /netwerkfout/.test(p6.toelichting), `landingspagina niet geladen: #6 noemt de laadreden (${p6.toelichting})`);
  const n1 = controleerNavigatie({ paginas: [{ url: `${D}/`, type: "home", feiten: {}, redenen: { desktop: "geweigerd", mobiel: "geweigerd" }, details: { desktop: { httpStatus: 429, detail: "status 429" } } }] }, shop);
  assert(/status 429/.test(n1.toelichting), `#1 noemt de status van de weigering (${n1.toelichting})`);

  console.log("4. het hoofddomein volgt de kosten");
  // Veel oude advertenties (campagnes zonder kosten) naar twee oude domeinen, de lopende campagne naar het nieuwe.
  const oud = (domein: string, n: number, campagne: string) => Array.from({ length: n }, () => ({ final_url: `https://${domein}/x`, status: "ENABLED", campaign_name: campagne }));
  const eindadressen = [
    ...oud("winkel-oud.example", 70, "Oude zoekcampagne 2021"), ...oud("winkel-nu.example", 48, "Remarketing nu"),
    ...oud("winkel-net.example", 40, "Display 2020"), ...oud("andere-merk.example", 27, "Video 2022"),
  ];
  const zonderKosten = kiesStartpaginas({ eindadressen, creaties: [] });
  assert(zonderKosten.hoofddomein === null && (zonderKosten.kandidaten ?? []).length >= 3, "alleen op aantal: geen domein boven de helft, wel de kandidaten");
  assert(/winkel-oud\.example \d+%/.test(zonderKosten.reden ?? "") && /geef de website/.test(zonderKosten.reden ?? ""), `de reden noemt de kandidaten met hun aandeel en wat er nodig is (${zonderKosten.reden})`);
  const viaCreaties = kiesStartpaginas({ eindadressen, creaties: [], domeinKosten: [{ final_urls: JSON.stringify(["https://winkel-nu.example/"]), cost: 1200 }] });
  assert(viaCreaties.hoofddomein === "winkel-nu.example", `de kosten van de creaties (13 maanden) kiezen het domein (${viaCreaties.hoofddomein})`);
  const viaCampagnes = kiesStartpaginas({ eindadressen, creaties: [], campagneKosten: [{ campaign_name: "Remarketing nu", cost: 1100 }, { campaign_name: "Remarketing nu", cost: 10 }] });
  assert(viaCampagnes.hoofddomein === "winkel-nu.example", `zonder creatiekosten: de advertenties van de campagnes met kosten (${viaCampagnes.hoofddomein})`);
  const gedeeld = kiesStartpaginas({ eindadressen: [], creaties: [], domeinKosten: [
    { final_urls: ["https://a.example/"], cost: 40 }, { final_urls: ["https://b.example/"], cost: 35 }, { final_urls: ["https://c.example/"], cost: 25 },
  ] });
  assert(gedeeld.hoofddomein === null && /a\.example 40%, b\.example 35%, c\.example 25%/.test(gedeeld.reden ?? ""), `kosten verdeeld: kandidaten met hun aandeel in de kosten (${gedeeld.reden})`);
  const zonderDomein = await voerWebsiteAuditUit({ datum: "2026-12-17", start: gedeeld, concurrentUrls: [], kenmerken: shop, duursteProduct: null },
    { renderer: nepRenderer({}), haalRobots: async () => ALLES_TOEGESTAAN, wacht: async () => {} });
  assert((zonderDomein.resultaat.kandidaatDomeinen ?? []).map((k) => k.domein).join(",") === "a.example,b.example,c.example", "het resultaat bewaart de kandidaat-domeinen");

  console.log("5. opnieuw proberen alleen bij een tijdelijke oorzaak");
  const stand = (r: typeof zonderDomein.resultaat): WebsiteStand => ({ soort: "poging_mislukt", resultaat: r, leeftijd: 0 });
  const geenDomein = websitePuntOordeel(stand(zonderDomein.resultaat), 1, { webshop: true }).comments;
  assert(!/probeert het opnieuw/.test(geenDomein) && /a\.example 40%/.test(geenDomein) && /dezelfde uitkomst/.test(geenDomein), `geen hoofddomein: geen belofte, wel de kandidaten (${geenDomein})`);
  const basis = { ...zonderDomein.resultaat, hoofddomein: "meubel.example", kandidaatDomeinen: undefined };
  const captcha = websitePuntOordeel(stand({ ...basis, paginas: [{ url: `${D}/`, type: "home", viewport: "desktop", status: "niet_leesbaar", reden: "bot_blokkade" }] }), 1, { webshop: true }).comments;
  assert(!/probeert het opnieuw/.test(captcha), `een echte uitdaging: geen belofte (${captcha})`);
  const net = websitePuntOordeel(stand({ ...basis, paginas: [{ url: `${D}/`, type: "home", viewport: "desktop", status: "niet_leesbaar", reden: "netwerk" }] }), 1, { webshop: true }).comments;
  assert(/probeert het opnieuw/.test(net), "een netwerkfout: wel opnieuw proberen");

  if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
  console.log("\nAlle tegenvoorbeelden van de jury (website) groen.");
}

void main().catch((e) => { console.error(e); process.exit(1); });
