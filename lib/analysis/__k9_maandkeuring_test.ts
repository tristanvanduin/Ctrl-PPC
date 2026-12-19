// K9 (breuktaal) op de eindtekst van de Google-maandanalyse: alleen modeltekst, de zin met het woord, en weghalen
// in plaats van het hele rapport blokkeren.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__k9_maandkeuring_test.ts
//
// De hertest van 17 december 2026 leverde niets op: AC-21 blokkeerde op
//   K9 breuktaal binnen de spreiding (3 zin(nen)), bv. "- Tegen 2025-11: conversies -37,5%, kosten +3,1%, impressies
//   -80,7%; de grootste daling in"
// Die regel schrijft de code zelf. De oorzaak: bij een conversieactie die uit de kolom Conversies is gehaald, plakt
// renderKlantFormat (maand-v3/format.ts, metJaar) achter de jaarregel "(kanttekening: de vergelijking loopt over een
// meetbreuk ...)", en "meetbreuk" staat in BREUKTAAL. Het woord stond na teken 90, dus buiten de afgekapte excerpt.
// De andere twee zinnen schrijft de code ook: het label van de breukdiagnose ("loopt over een meetbreuk") en de
// toelichting van de mixdiagnose ("Jaar op jaar loopt over een meetbreuk"), beide in de bijlage met de diagnoses.
// Verzonnen getallen en namen (de vorm van __lf_vorm.ts en __meetbreuk_test.ts).

import { readFileSync } from "node:fs";
import * as maandrapport from "./maandrapport";
import { berekendBovenaan, bouwSamenvatting, keurMaandrapport, type KeuringContext } from "./maandrapport";
import { analyseerMaandreeks, campagnetypeYoy, vindOnterechteBreuktaal } from "./maandreeks";
import { bouwFeitenblad } from "./maand-v3/feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./maand-v3/diagnose";
import { kiesActies, renderKlantFormat, stapAlineas } from "./maand-v3/format";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import { diagnoseContext, lfDiagnoseInvoer } from "./maand-v3/__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

// Een rustige reeks: de focusmaand valt binnen de spreiding van de twaalf maanden ervoor, dus breuktaal mag niet.
const maanden = Array.from({ length: 14 }, (_, i) => maandPlus("2026-11", -13 + i));
const ACCOUNT = maanden.map((m, i) => ({ month: `${m}-01`, cost: 10000 + (i % 3) * 400, conversions: m === "2025-11" ? 120 : 70 + (i % 4) * 5, conversions_value: 30000 + (i % 5) * 1500 }));
const MAANDREEKS = analyseerMaandreeks(ACCOUNT, "2026-11");
check("vooraf: breuktaal is hier niet toegestaan (binnen de spreiding)", vindOnterechteBreuktaal("Een acute breuk.", MAANDREEKS).length === 1);

// De campagnetypes van de hertest; per type verzonnen cijfers.
const TYPES = campagnetypeYoy([
  { month: "2025-11-01", campaign_type: "DISPLAY", impressions: 900000, conversions: 4 },
  { month: "2026-11-01", campaign_type: "DISPLAY", impressions: 60000, conversions: 1 },
  { month: "2025-11-01", campaign_type: "SHOPPING", impressions: 300000, conversions: 70 },
  { month: "2026-11-01", campaign_type: "SHOPPING", impressions: 120000, conversions: 30 },
  { month: "2025-11-01", campaign_type: "SEARCH", impressions: 20000, conversions: 30 },
  { month: "2026-11-01", campaign_type: "SEARCH", impressions: 25000, conversions: 32 },
  { month: "2026-11-01", campaign_type: "DEMAND_GEN", impressions: 15000, conversions: 2 },
  { month: "2026-11-01", campaign_type: "PERFORMANCE_MAX", impressions: 40000, conversions: 9 },
], "2026-11");
const cijferregels = bouwSamenvatting({ maandreeks: MAANDREEKS, types: TYPES, aanbevelingen: [], stappenZonderData: [], valuta: "EUR" })
  .split("\n").filter((r) => r.startsWith("- "));

// Een belactie die sinds februari niet meer in de kolom Conversies telt (wel in alle conversies): de meetbreuk.
const BEL = "Belactie Voorbeeld";
const rij = (m: string, naam: string, conversions: number, all_conversions: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_id: naam, conversion_action_name: naam, conversions, all_conversions, conversions_value: 0 });
const reeks = Array.from({ length: 13 }, (_, i) => maandPlus("2026-11", -12 + i)).flatMap((m) => [
  rij(m, BEL, m < "2026-02" ? 30 : 0, m < "2026-02" ? 30 : 31), rij(m, "Chat", 40, 40),
]);
const blad = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: reeks });
const uitslag = stelDiagnoses(blad, diagnoseContext({ conversieactieMaanden: reeks }));
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;
const samenvatting = renderKlantFormat({ cijferregels, diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad });

// De modeltekst: de stapalinea's zoals de route ze maakt, zonder breuktaal.
const STAPPEN = [
  { stepNumber: 1, stepName: "Account", step_conclusion: "Conversies daalden jaar op jaar met 37,5% bij 3,1% meer kosten; de daling zit in Display en Shopping." },
  { stepNumber: 4, stepName: "Shopping", step_conclusion: "Shopping Voorbeeld ging van 70 naar 30 conversies bij gelijke kosten (4.100 tegen 4.000)." },
];
const schoon = stapAlineas(STAPPEN);
const rapport = (model: string) => [berekendBovenaan(["Dekking: alle stappen hadden data.", samenvatting]), model].filter(Boolean).join("\n\n");
const DELIVERABLE = rapport(schoon);

const CTX: KeuringContext = { stappenZonderData: [], maandreeks: MAANDREEKS, breukBevestigd: false, weekdataPerEntiteit: false, targetsIngesteld: true, eisSamenvatting: true };

console.log("De oorzaak: de jaarregel die de code schrijft, met de kanttekening over de meetbreuk");
// Review r11, punt 5: de kanttekening gaat nooit weg, ook niet in "In het kort" bovenaan (de eerste jaarregel); de vorige
// ronde las hier de laatste, omdat de eerste zonder kanttekening stond.
const jaarregel = DELIVERABLE.split("\n").find((r) => r.startsWith("- Tegen")) ?? "";
check("r11-5: elke jaarregel in het document draagt de kanttekening", DELIVERABLE.split("\n").filter((r) => r.startsWith("- Tegen")).every((r) => /kanttekening/.test(r)), DELIVERABLE.split("\n").filter((r) => r.startsWith("- Tegen")).join(" | "));
check("de jaarregel staat in het berekende deel en noemt de types van de hertest", /de grootste daling in impressies zit in DISPLAY, in conversies in SHOPPING/.test(jaarregel), jaarregel);
check("de kanttekening plakt 'meetbreuk' achter de jaarregel, voorbij teken 90 (buiten de oude excerpt)", jaarregel.indexOf("meetbreuk") > 90, String(jaarregel.indexOf("meetbreuk")));
check("de jaarregel zelf is volgens de oude regel 'breuktaal'", vindOnterechteBreuktaal(jaarregel, MAANDREEKS).length === 1);

console.log("\n(a) wat de code berekent, triggert K9 nooit");
const fouten = keurMaandrapport(DELIVERABLE, CTX);
check("geen K9 op een rapport waarvan alleen het berekende deel breukwoorden heeft", !fouten.some((f) => f.startsWith("K9")), fouten.filter((f) => f.startsWith("K9")).join("\n"));
check("het berekende deel staat er nog ongewijzigd in", DELIVERABLE.includes(jaarregel));

console.log("\n(b) K9 op modeltekst: de zin met het woord, en het woord zelf");
const LANG = "Stap 1 laat zien dat de conversies in november jaar op jaar daalden, terwijl de kosten met 3,1% stegen en de Shopping-campagnes het meeste verloren, wat wijst op een acute breuklijn in de vraag.";
const metBreuk = rapport(stapAlineas([{ ...STAPPEN[0], step_conclusion: LANG }, STAPPEN[1]]));
const k9 = keurMaandrapport(metBreuk, CTX).find((f) => f.startsWith("K9")) ?? "";
check("K9 gaat af op de modeltekst", k9.length > 0);
check("K9 noemt het breukwoord", /woord: "acute"/.test(k9), k9);
check("de excerpt bevat het breukwoord, ook als het voorbij teken 90 staat", /acute breuklijn/.test(k9), k9);
check("K9 telt alleen de modelzin, niet de drie zinnen uit de code", /\(1 zin\(nen\)\)/.test(k9), k9);

console.log("\n(c) een onterechte breukzin in modeltekst wordt weggehaald, het rapport geleverd");
const haalWeg = (maandrapport as Record<string, unknown>).haalBreuktaalWeg as undefined | ((md: string, ctx: { maandreeks: typeof MAANDREEKS; breukBevestigd?: boolean }) => { tekst: string; weg: Array<{ zin: string; woord: string }>; kernWeg: boolean });
check("haalBreuktaalWeg bestaat", typeof haalWeg === "function");
if (haalWeg) {
  const uit = haalWeg(metBreuk, { maandreeks: MAANDREEKS, breukBevestigd: false });
  check("de zin is weg", !/breuklijn/.test(uit.tekst) && uit.weg.length === 1 && uit.weg[0].woord === "acute", JSON.stringify(uit.weg));
  check("de andere stap blijft staan", uit.tekst.includes("Shopping Voorbeeld ging van 70 naar 30 conversies"));
  // Review 17 december 2026, punt 7: deze controle was "A || !B" en slaagde altijd. Nu: de kop blijft, met de vaste stapzin.
  check("de kop van de stap blijft, met de vaste stapzin in plaats van de weggehaalde tekst", uit.tekst.includes("**Stap 1, Account en campagnes.** Geen vaststelling buiten de acties en kansen hierboven."), uit.tekst.slice(-400));
  check("het berekende deel blijft ongewijzigd (ook de 'meetbreuk' van de code)", uit.tekst.includes(jaarregel));
  check("de kern is er nog", uit.kernWeg === false);
  check("daarna geen K9 meer", !keurMaandrapport(uit.tekst, CTX).some((f) => f.startsWith("K9")));
  // Twee zinnen in één alinea: alleen de breukzin gaat eruit.
  const twee = rapport(stapAlineas([{ ...STAPPEN[0], step_conclusion: "Conversies daalden met 37,5% jaar op jaar. Dat is een acute breuk in de vraag." }]));
  const uitTwee = haalWeg(twee, { maandreeks: MAANDREEKS });
  check("in een alinea met twee zinnen blijft de eerste staan", uitTwee.tekst.includes("Conversies daalden met 37,5% jaar op jaar.") && !/acute breuk/.test(uitTwee.tekst), uitTwee.tekst.slice(-300));
  // Ontkend of bevestigd: niets weg.
  check("een ontkende breuk blijft staan", haalWeg(rapport(stapAlineas([{ ...STAPPEN[0], step_conclusion: "Er is geen acute breuk: conversies daalden met 37,5%." }])), { maandreeks: MAANDREEKS }).weg.length === 0);
  check("met een bevestigde breuk blijft alles staan", haalWeg(metBreuk, { maandreeks: MAANDREEKS, breukBevestigd: true }).weg.length === 0);
  // Is alle modeltekst breuktaal, dan is de kern weg: dan wel blokkeren.
  const alles = rapport(stapAlineas([{ ...STAPPEN[0], step_conclusion: "De daling van 37,5% is een acute breuk." }]));
  const uitAlles = haalWeg(alles, { maandreeks: MAANDREEKS });
  check("alleen breuktaal in de modeltekst: de kern is weg", uitAlles.kernWeg === true, JSON.stringify(uitAlles));
}

console.log("\nDe route: weghalen vóór de keuring, de weggehaalde zinnen in de acceptatie, de geblokkeerde tekst bewaard");
const src = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");
check("de route haalt onterechte breuktaal weg vóór keurMaandrapport", /haalBreuktaalWeg\(structured\.deliverable_markdown/.test(src) && src.indexOf("haalBreuktaalWeg(structured.deliverable_markdown") < src.indexOf("...keurMaandrapport(structured.deliverable_markdown"));
check("de weggehaalde zinnen staan in de keuring (breuktaal_weg)", /breuktaal_weg:/.test(src));
check("een kern die wegviel, blokkeert met K9", /breukWeg\.kernWeg/.test(src));
check("bij een blokkade gaat de geblokkeerde tekst met de redenen in de metadata van de job", /geblokkeerde_tekst:\s*geblokkeerdeTekst\(/.test(src));
const geblokkeerd = (maandrapport as Record<string, unknown>).geblokkeerdeTekst as undefined | ((md: string, redenen: string[]) => { deliverable_markdown: string; redenen: string[]; afgekapt: boolean; tekens: number });
check("geblokkeerdeTekst bestaat", typeof geblokkeerd === "function");
if (geblokkeerd) {
  const g = geblokkeerd(metBreuk, ["AC-21: K9 ..."]);
  check("met tekst en redenen", g.deliverable_markdown === metBreuk && g.redenen[0] === "AC-21: K9 ..." && g.afgekapt === false && g.tekens === metBreuk.length);
  const groot = geblokkeerd("x".repeat(500000), []);
  check("een te grote tekst wordt afgekapt, en dat staat erbij", groot.afgekapt === true && groot.deliverable_markdown.length < 500000 && groot.tekens === 500000);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
