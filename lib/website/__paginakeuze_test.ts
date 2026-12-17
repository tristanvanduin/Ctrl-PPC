// De paginakeuze van de website-analyse (paginakeuze.ts). Verzonnen adressen op .example-domeinen.

import { isOverslaanPad, kandidaatPdp, kandidaatPlp, kiesStartpaginas, MAX_LANDINGSPAGINAS, normaliseerUrl } from "./paginakeuze";
import { leegFeiten } from "./nep-feiten";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

console.log("normaliseren:");
assert(normaliseerUrl("https://WWW.Winkel.example/planten?utm_source=g&gclid=1&kleur=rood#boven") === "https://www.winkel.example/planten?kleur=rood", "utm, gclid en fragment eraf, de rest blijft");
assert(normaliseerUrl("https://winkel.example/a?gbraid=1&wbraid=2&fbclid=3") === "https://winkel.example/a", "gbraid, wbraid, fbclid eraf");
assert(normaliseerUrl("{lpurl}") === null, "ValueTrack-sjabloon is geen adres");
assert(normaliseerUrl("ftp://winkel.example/") === null, "alleen http(s)");

console.log("overslaan:");
for (const p of ["/cart", "/checkout/stap1", "/winkelwagen", "/afrekenen", "/login", "/account/orders", "/mijn-account", "/inloggen", "/register", "/zoeken?q=x", "/planten?q=vijg"]) {
  assert(isOverslaanPad(`https://winkel.example${p}`), `${p} overgeslagen`);
}
assert(!isOverslaanPad("https://winkel.example/planten/vijgenboom"), "gewone pagina niet overgeslagen");

console.log("startpagina's:");
const keuze = kiesStartpaginas({
  eindadressen: [
    { final_url: "https://www.winkel.example/planten", status: "ENABLED" },
    { final_url: "https://www.winkel.example/potten", status: "PAUSED" },
    { final_url: "https://ander.example/x", status: "REMOVED" },
    { final_url: "https://ander.example/y", status: "REMOVED" },
    { final_url: "https://ander.example/z", status: "REMOVED" },
  ],
  creaties: [
    { final_urls: JSON.stringify(["https://www.winkel.example/planten?utm_source=google"]), cost: 100 },
    { final_urls: ["https://www.winkel.example/planten?gclid=abc"], cost: 50 },
    { final_urls: ["https://www.winkel.example/potten"], cost: 120 },
    { final_urls: ["https://www.winkel.example/kassen"], cost: 10 },
    { final_urls: ["https://www.winkel.example/"], cost: 999 },
    { final_urls: ["https://www.winkel.example/checkout"], cost: 500 },
    { final_urls: ["https://ander.example/duur"], cost: 1000 },
  ],
});
assert(keuze.hoofddomein === "winkel.example", "hoofddomein uit de niet-verwijderde eindadressen (REMOVED telt niet)");
assert(keuze.homepage === "https://winkel.example/", "homepage op het hoofddomein");
assert(keuze.landingspaginas.length <= MAX_LANDINGSPAGINAS, "hoogstens twee landingspagina's");
assert(keuze.landingspaginas[0] === "https://www.winkel.example/planten", "kosten per genormaliseerd adres opgeteld (100+50 > 120)");
assert(keuze.landingspaginas[1] === "https://www.winkel.example/potten", "tweede op kosten");
assert(!keuze.landingspaginas.some((u) => u.includes("ander.example")), "ander domein eruit");
assert(!keuze.landingspaginas.some((u) => u.endsWith("/") ), "homepage niet als landingspagina");
assert(!keuze.landingspaginas.some((u) => u.includes("checkout")), "checkout nooit");

const opgegeven = kiesStartpaginas({ website: "www.eigen.example", eindadressen: [{ final_url: "https://ander.example/" }], creaties: [] });
assert(opgegeven.hoofddomein === "eigen.example" && opgegeven.homepage === "https://www.eigen.example/", "opgegeven website gaat voor");
const niets = kiesStartpaginas({ eindadressen: [], creaties: [] });
assert(niets.homepage === null && !!niets.reden, "zonder eindadressen geen homepage, met reden");

console.log("PLP en PDP:");
const home = leegFeiten("https://www.winkel.example/", "desktop", {
  nav: { aanwezig: true, zichtbaar: true, topItems: 4, links: [
    { tekst: "Over ons", href: "https://www.winkel.example/over-ons", zichtbaar: true },
    { tekst: "Winkelwagen", href: "https://www.winkel.example/cart", zichtbaar: true },
    { tekst: "Elders", href: "https://ander.example/shop", zichtbaar: true },
    { tekst: "Planten", href: "https://www.winkel.example/collectie/planten", zichtbaar: false },
  ] },
});
assert(kandidaatPlp(home, "winkel.example", new Set()) === "https://www.winkel.example/collectie/planten", "categorielink, ook verborgen in het megamenu; over-ons, cart en ander domein niet");
const plp = leegFeiten("https://www.winkel.example/collectie/planten", "desktop", {
  tegels: { aantal: 3, metPrijs: 3, metAfbeelding: 3, eersteY: 300, elementId: null, links: [
    { tekst: "Monstera 80 cm € 39", href: "https://www.winkel.example/monstera-80" },
    { tekst: "Vijgenboom 120 cm € 49", href: "https://www.winkel.example/vijgenboom-120" },
    { tekst: "Winkelwagen", href: "https://www.winkel.example/cart" },
  ] },
});
assert(kandidaatPdp(plp, "winkel.example", "Vijgenboom (Ficus) 120 cm") === "https://www.winkel.example/vijgenboom-120", "tegel die het best bij het duurste product past");
assert(kandidaatPdp(plp, "winkel.example", null) === "https://www.winkel.example/monstera-80", "zonder producttitel de eerste tegel");

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle paginakeuze-tests groen.");
