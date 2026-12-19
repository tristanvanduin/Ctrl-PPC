// De doelgroeptabel naast de campagne (A6 van de foutenlijst, GO8).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__doelgroep_dekking_test.ts
//
// Maandrun van 8 december: Remarketing #2 had in de doelgroeptabel in oktober 684,61 (rij zonder naam)
// plus 280,09 ("All visitors") = 964,70 en 0 conversies, terwijl de campagne die maand 1.486,19 kostte
// met 1,93 conversies. September had geen enkele doelgroeprij (campagne: 2.007,61 en 1 conversie).
// November sloot wel aan (608,37). Stap 9 schreef "1.573,07 over twee maanden zonder een enkele
// conversie" (november van de campagne plus oktober van de doelgroepen). Dezelfde getallen hier.

import { readFileSync } from "node:fs";
import { doelgroepDekking, doelgroepDekkingSectie, doelgroepRijenMetNaam, onvolledig } from "./doelgroep-dekking";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); } else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const REM = { campaign_id: "100000000021", campaign_name: "Remarketing #2" };
const doelgroepen = [
  { ...REM, month: "2026-10-01", audience_id: "900000000001", audience_name: "", cost: 684.61, conversions: 0 },
  { ...REM, month: "2026-10-01", audience_id: "900000000002", audience_name: "All visitors (AdWords)", cost: 280.09, conversions: 0 },
  { ...REM, month: "2026-11-01", audience_id: "900000000002", audience_name: "All visitors (AdWords)", cost: 599.56, conversions: 0 },
  { ...REM, month: "2026-11-01", audience_id: "900000000003", audience_name: "Website Visitors 1.5min", cost: 8.31, conversions: 0 },
  { ...REM, month: "2026-11-01", audience_id: "900000000004", audience_name: "Cart", cost: 0.49, conversions: 0 },
];
const campagnes = [
  { ...REM, month: "2026-09-01", cost: 2007.61, conversions: 1 },
  { ...REM, month: "2026-10-01", cost: 1486.19, conversions: 1.933 },
  { ...REM, month: "2026-11-01", cost: 608.37, conversions: 0 },
  { campaign_id: "100000000011", campaign_name: "Alfa TOF", month: "2026-11-01", cost: 7410.06, conversions: 11 },
];

console.log("\n1. Dekking per campagne en maand");
const dekking = doelgroepDekking(doelgroepen, campagnes);
{
  const okt = dekking.find((d) => d.maand === "2026-10")!;
  const nov = dekking.find((d) => d.maand === "2026-11")!;
  check("oktober: 964,70 van 1.486,19 (65%)", Math.abs(okt.kostenDoelgroep - 964.70) < 0.01 && Math.abs((okt.dekkingKosten ?? 0) - 964.70 / 1486.19) < 1e-6);
  check("oktober: 0 van 1,93 conversies", okt.conversiesDoelgroep === 0 && okt.dekkingConversies === 0);
  check("oktober is onvolledig", onvolledig(okt));
  check("november sluit aan (608,36 van 608,37) en is volledig", !onvolledig(nov) && Math.abs((nov.dekkingKosten ?? 0) - 1) < 0.001);
  check("een campagne zonder doelgroeprijen staat er niet als dekking", !dekking.some((d) => d.campagne === "Alfa TOF"));
  check("zonder campagnerij: onbekend en onvolledig", onvolledig(doelgroepDekking(doelgroepen.slice(0, 1), [])[0]));
}

console.log("\n2. De sectie voor stap 9");
{
  const tekst = doelgroepDekkingSectie(dekking, campagnes, ["2026-11", "2026-10", "2026-09"]);
  check("oktober staat er als ONVOLLEDIG met 65%", tekst.split("\n").some((r) => r.includes("| Remarketing #2 | 2026-10 |") && /\| 65% \|/.test(r) && /ONVOLLEDIG/.test(r)), tekst);
  check("september (geen enkele rij) staat er als ONBEKEND, niet als nul", tekst.split("\n").some((r) => r.includes("| Remarketing #2 | 2026-09 |") && /geen rijen/.test(r) && /ONBEKEND/.test(r)));
  check("de campagnecijfers staan ernaast als anker (1.486,19 en 1,93)", /1\.486,19/.test(tekst) && /1,93/.test(tekst));
  check("de regel: geen 'nul conversies' op doelgroepniveau bij onvolledige dekking", /Schrijf dan geen "nul conversies" of "zonder conversies" op doelgroepniveau/.test(tekst));
  check("de regel: geen bedragen uit twee tabellen optellen", /Tel geen bedragen uit de doelgroeptabel op met bedragen uit de campagnetabel/.test(tekst));
  check("zonder doelgroeprijen: geen sectie", doelgroepDekkingSectie([]) === "");
}

console.log("\n3. Een rij zonder naam");
{
  const benoemd = doelgroepRijenMetNaam(doelgroepen);
  check("lege naam wordt 'zonder doelgroepnaam (id ...)'", benoemd[0].audience_name === "zonder doelgroepnaam (id 900000000001)");
  check("een naam blijft", benoemd[1].audience_name === "All visitors (AdWords)");
}

console.log("\n4. Bedrading in stap 9");
{
  const route = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");
  check("stap 9 krijgt de dekking en de benoemde rijen", /toPromptTable\(doelgroepRijenMetNaam\(audienceData/.test(route) && /\\`\\`\\`\$\{doelgroepDekkingTekst\}(?:\$\{lijstenSectie [^}]*\}`)?/.test(route));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
