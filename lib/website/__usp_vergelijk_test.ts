// #7: USP's onderscheidend tegenover concurrenten (usp-vergelijk.ts). Verzonnen sites.

import { el, leegFeiten } from "./nep-feiten";
import type { PaginaFeiten, WebsiteOordeel } from "./types";
import { categorieenVan, vergelijkUsps, type ConcurrentMeting } from "./usp-vergelijk";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const site = (domein: string, usps: string[], tekst = ""): PaginaFeiten =>
  leegFeiten(`https://www.${domein}/`, "desktop", { tekst: `${usps.join(". ")}. ${tekst}`, elementen: usps.map((u, i) => el(`E${i + 1}`, ["usp"], u, { y: 10 })) });
const usps8: WebsiteOordeel = { punt: 8, score: "goed", toelichting: "", bewijs: [] };
const conc = (f: PaginaFeiten | null, reden: ConcurrentMeting["reden"] = null): ConcurrentMeting => ({ url: f?.url ?? "https://x.example/", feiten: f, reden });

const klant = site("klant.example", ["Gratis verzending", "60 dagen retour", "Voor 23:00 besteld, morgen in huis"]);

console.log("categorieën:");
const cats = categorieenVan([klant]);
assert(cats.has("verzending") && cats.has("retour") && cats.has("levertijd"), "drie categorieën herkend");
assert(cats.get("retour")!.waarde === 60, "waarde: 60 dagen retour");

console.log("aantal concurrenten:");
assert(vergelijkUsps({ klant: [klant], concurrenten: [], usps: usps8 }).score === "niet_beoordeeld", "0 concurrenten: Niet beoordeeld");
const een = vergelijkUsps({ klant: [klant], concurrenten: [conc(site("a.example", ["Gratis verzending"]))], usps: usps8 });
assert(een.score === "niet_beoordeeld" && /2-3 concurrent-URL/.test(een.toelichting), "1 concurrent: Niet beoordeeld met de vraag om 2-3 URL's");
const eenGeladen = vergelijkUsps({ klant: [klant], concurrenten: [conc(site("a.example", ["Gratis verzending"])), conc(null, "bot_blokkade")], usps: usps8 });
assert(eenGeladen.score === "niet_beoordeeld" && /botbescherming/.test(eenGeladen.toelichting), "2 opgegeven, 1 geladen: Niet beoordeeld met de reden");
assert(vergelijkUsps({ klant: [klant], concurrenten: [conc(site("a.example", [])), conc(site("b.example", []))], usps: { ...usps8, score: "niet_beoordeeld" } }).score === "niet_beoordeeld", "#8 niet beoordeeld: #7 ook niet");

console.log("oordelen met 3 concurrenten:");
const a = site("a.example", ["Gratis verzending", "30 dagen retour"]);
const b = site("b.example", ["Gratis verzending", "14 dagen retour"]);
const c = site("c.example", ["Voor 22:00 besteld, morgen in huis", "Gratis verzending"]);
const beter = vergelijkUsps({ klant: [klant], concurrenten: [conc(a), conc(b), conc(c)], usps: usps8 });
assert(beter.score === "goed" && /retour/.test(beter.toelichting), `betere retourtermijn (60 tegen 30 en 14): Goed (${beter.toelichting})`);
assert(beter.bewijs.length > 0 && beter.bewijs.every((x) => x.signaal === "onderscheidende_usp"), "Goed met bewijs");
const uniek = vergelijkUsps({ klant: [site("klant.example", ["Gratis verzending", "10 jaar garantie"])], concurrenten: [conc(a), conc(b), conc(c)], usps: usps8 });
assert(uniek.score === "voldoende" && /garantie/.test(uniek.toelichting) && /bewijst niet/.test(uniek.toelichting), `concrete categorie die op geen concurrent-homepage staat: Voldoende, niet Goed (afwezigheid is geen bewijs) (${uniek.score})`);
const gelijk = vergelijkUsps({ klant: [site("klant.example", ["Gratis verzending", "14 dagen retour"])], concurrenten: [conc(a), conc(b), conc(c)], usps: usps8 });
assert(gelijk.score === "onvoldoende", `alle USP's ook bij minstens twee concurrenten, met gelijke of betere waarde: Onvoldoende (${gelijk.score})`);
const halfGedeeld = vergelijkUsps({ klant: [site("klant.example", ["Gratis verzending", "Voor 21:00 besteld, morgen in huis"])], concurrenten: [conc(a), conc(b), conc(c)], usps: usps8 });
assert(halfGedeeld.score === "voldoende", `levertijd bij één concurrent, verzending bij drie: Voldoende (${halfGedeeld.score})`);
const leeg = vergelijkUsps({ klant: [site("klant.example", [], "Welkom")], concurrenten: [conc(a), conc(b)], usps: usps8 });
assert(leeg.score === "onvoldoende", "de klant noemt geen USP: Onvoldoende");

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle USP-vergelijk-tests groen.");
