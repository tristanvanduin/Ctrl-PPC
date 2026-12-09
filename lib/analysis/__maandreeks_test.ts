// De maandreeks, de spreiding en jaar op jaar uit de maandtabellen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maandreeks_test.ts
//
// Gebouwd op de eerste echte maandanalyse (Meubelvoorbeeld.com, november 2026). Die schreef "Acute
// breuklijn in gerapporteerde conversiewaarde (-95.6% MoM)" en "krimpende zoekmarkt (-61,2% YoY
// impressies)", terwijl stap 1 "Geen YoY data beschikbaar" kreeg. De getallen hieronder zijn de
// echte rijen uit ads_account_monthly en ads_campaign_monthly van dat account.

import {
  analyseerMaandreeks, breuktaalToegestaan, campagnetypeYoy, formatMaandreeksSectie,
  vindOnterechteBreuktaal, zoekImpressiesYoyFractie,
} from "./maandreeks";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

// ads_account_monthly, gads-9990001234 (oktober 2025 t/m de lopende decembermaand).
const ACCOUNT = [
  ["2025-10-01", 2099157, 22464, 18647.93, 140.46, 10117.03],
  ["2025-11-01", 2616401, 31386, 27880.07, 148.18, 8990.97],
  ["2025-12-01", 2411509, 29441, 27502.61, 159.90, 1351.25],
  ["2026-01-01", 2863942, 36441, 28417.44, 156.42, 11518.36],
  ["2026-02-01", 2779393, 30325, 28136.79, 87.22, 11908.34],
  ["2026-03-01", 2533396, 30160, 27087.17, 71.45, 834.55],
  ["2026-04-01", 1034991, 16243, 18179.23, 75.80, 780.94],
  ["2026-05-01", 1668227, 25402, 26106.18, 79.49, 11802.33],
  ["2026-06-01", 1402177, 20813, 26737.96, 81.36, 888.62],
  ["2026-07-01", 1248067, 20179, 26881.21, 78.30, 68719.95],
  ["2026-08-01", 1683618, 24503, 27408.68, 74.91, 48390.93],
  ["2026-09-01", 1439096, 22517, 29884.79, 47.11, 20928.82],
  ["2026-10-01", 610179, 12028, 28217.45, 69.82, 87691.60],
  ["2026-11-01", 506094, 9915, 28758.10, 80.59, 3860.86],
  ["2026-12-01", 130882, 2126, 6619.05, 9.35, 177.09],
].map(([month, impressions, clicks, cost, conversions, conversions_value]) => ({ month, impressions, clicks, cost, conversions, conversions_value }));

// ads_campaign_monthly, november tegen november, opgeteld per campagnetype (de echte totalen).
const CAMPAGNES = [
  { month: "2025-11-01", campaign_type: "DISPLAY", campaign_name: "Remarketing", impressions: 1312826, cost: 5499.41, conversions: 26.37, conversions_value: 184.96 },
  { month: "2025-11-01", campaign_type: "SEARCH", campaign_name: "Search A", impressions: 15932, cost: 11216.10, conversions: 33.40, conversions_value: 220.0 },
  { month: "2025-11-01", campaign_type: "SHOPPING", campaign_name: "Shopping A", impressions: 1287643, cost: 11164.55, conversions: 88.41, conversions_value: 8586.02 },
  { month: "2026-11-01", campaign_type: "DEMAND_GEN", campaign_name: "Remarketing #2", impressions: 33177, cost: 608.37, conversions: 0, conversions_value: 0 },
  { month: "2026-11-01", campaign_type: "SEARCH", campaign_name: "Search A", impressions: 26890, cost: 23367.93, conversions: 64.72, conversions_value: 3574.39 },
  { month: "2026-11-01", campaign_type: "SHOPPING", campaign_name: "Shopping A", impressions: 446027, cost: 4781.80, conversions: 15.87, conversions_value: 286.47 },
];

console.log("Maandreeks en spreiding");
const a = analyseerMaandreeks(ACCOUNT, "2026-11");
check("de lopende maand (december) telt niet mee", a.reeks.every((p) => p.maand <= "2026-11"));
check("november 2026: ROAS 0,13", Math.abs((a.focus?.roas ?? 0) - 0.134) < 0.001, String(a.focus?.roas));
check("oktober 2026 als vorige maand: ROAS 3,11", Math.abs((a.vorigeMaand?.roas ?? 0) - 3.108) < 0.001);
check("spreiding ROAS over 12 maanden: laagste ~0,03 (maart/juni)", Math.abs((a.spreiding.roas?.laagste ?? 9) - 0.0308) < 0.001, JSON.stringify(a.spreiding.roas));
check("spreiding ROAS: hoogste 3,11 (oktober)", Math.abs((a.spreiding.roas?.hoogste ?? 0) - 3.108) < 0.001);
check("ROAS november valt BINNEN de spreiding", a.buiten.roas === false);
check("waarde per conversie november (47,9) valt BINNEN de spreiding (december 2025: 8,5)", a.buiten.waardePerConversie === false && Math.abs((a.focus?.waardePerConversie ?? 0) - 47.9) < 0.1);
check("dus geen breuktaal toegestaan", breuktaalToegestaan(a) === false);

console.log("\nJaar op jaar uit de maandtabel in plaats van de lege yoy-tabel");
check("vorig jaar is november 2025", a.vorigJaar?.maand === "2025-11");
check("conversies 148,18 -> 80,59: -45,6%", a.yoy?.conversies === -45.6, String(a.yoy?.conversies));
check("impressies -80,7%", a.yoy?.impressies === -80.7, String(a.yoy?.impressies));

console.log("\nDe breuktaal van de run wordt herkend");
const RUN_ZINNEN = [
  "Het account ligt op schema voor conversievolume (80.59 vs target 62), maar toont een acute breuklijn in gerapporteerde conversiewaarde (-95.6% MoM) door een AOV-val over alle campagnes.",
  "De volledige geografische spend zit in de VS, waar de ROAS instortte van 3,11x naar 0,13x door een acute AOV-val.",
  "De accountbrede AOV kelderde met 96.2% van €1255.93 naar €47.91 bij stabiele conversies.",
  "Desktop overtreft mobile op alle efficiëntie-KPI's.",
].join("\n");
const gevonden = vindOnterechteBreuktaal(RUN_ZINNEN, a);
check("drie onterechte breukzinnen gevonden", gevonden.length === 3, JSON.stringify(gevonden));
check("de neutrale zin niet", !gevonden.some((z) => z.startsWith("Desktop")));
// Stap 13 en stap 9 van dezelfde run: zonder 'acute' of 'breuk', en eerst niet herkend.
check("'de ROAS-crash in de VS' (stap 13) wordt herkend", vindOnterechteBreuktaal("Het account verbrandt budget op drie plekken, en de ROAS-crash in de VS kan deels een tracking-artefact zijn.", a).length === 1);
check("'een ROAS-implosie van 3,11x naar 0,13x' (stap 9) wordt herkend", vindOnterechteBreuktaal("Dit resulteert in een ROAS-implosie van 3,11x naar 0,13x.", a).length === 1);
check("'rendementsbreuk' (stap 9) wordt herkend", vindOnterechteBreuktaal("De VS laat een dramatische rendementsbreuk zien.", a).length === 1);
// Een ontkenning is geen claim: de code schreef zelf 'Secundair en geen acuut probleem' en de
// keuring blokkeerde daarop de hele (betaalde) run.
check("een ontkenning telt niet: 'geen acuut probleem'", vindOnterechteBreuktaal("Secundair en geen acuut probleem, maar een gemiste kans.", a).length === 0);
check("een ontkenning telt niet: 'dit is geen acute breuk' en 'niet acuut'", vindOnterechteBreuktaal("Dit is geen acute breuk. De val is niet acuut.", a).length === 0);
check("maar een bevestiging na een ontkenning elders wel", vindOnterechteBreuktaal("Geen seizoenseffect, maar een acute breuk.", a).length === 1 && vindOnterechteBreuktaal("Geen seizoen, maar acute breuk.", a).length === 1);
check("'acuut' midden in een ander woord niet ('vacuüm' e.d.)", vindOnterechteBreuktaal("Een breukvlak in de structuur.", a).length === 0 && vindOnterechteBreuktaal("De crashtest.", a).length === 0);

console.log("\nBuiten de spreiding mag het wel");
const metEchteBreuk = analyseerMaandreeks(ACCOUNT.map((r) => r.month === "2026-11-01" ? { ...r, conversions_value: 0.5 } : r), "2026-11");
check("waarde 0,5 ligt onder de laagste maand: buiten", metEchteBreuk.buiten.waarde === true);
check("dan houdt de regel breuktaal niet tegen", vindOnterechteBreuktaal(RUN_ZINNEN, metEchteBreuk).length === 0);
check("en met te weinig historie ook niet", vindOnterechteBreuktaal(RUN_ZINNEN, analyseerMaandreeks(ACCOUNT.slice(10), "2026-11")).length === 0);

console.log("\nPer campagnetype, voordat de markt de schuld krijgt");
const types = campagnetypeYoy(CAMPAGNES, "2026-11");
const search = types.find((t) => t.type === "SEARCH");
check("Search 15.932 -> 26.890: +68,8%", search?.impressiesPct === 68.8, String(search?.impressiesPct));
check("Display verdween (nu niet meer)", types.some((t) => t.type === "DISPLAY" && t.nu == null && t.vorigJaar != null));
check("Shopping conversies 88,4 -> 15,9", types.some((t) => t.type === "SHOPPING" && t.conversiesPct === -82.0), JSON.stringify(types.find((t) => t.type === "SHOPPING")));
const fractie = zoekImpressiesYoyFractie(types);
check("de marktshiftdetector krijgt +0,69 (Search), niet het accounttotaal", fractie != null && Math.abs(fractie - 0.688) < 0.001, String(fractie));
check("type uit de metadata als de maandrij geen type heeft", campagnetypeYoy([{ month: "2026-11-01", campaign_name: "X", impressions: 5 }], "2026-11", [{ campaign_name: "X", campaign_type: "search" }])[0].type === "SEARCH");

console.log("\nDe promptsectie");
const sectie = formatMaandreeksSectie(a, types);
check("geen 'Geen YoY data beschikbaar' meer", !/Geen YoY data/i.test(sectie));
check("de volledige reeks staat erin (13 maanden)", (sectie.match(/^20\d\d-\d\d\t/gm) ?? []).length === 14, String((sectie.match(/^20\d\d-\d\d\t/gm) ?? []).length));
check("de regel tegen breuktaal staat erin", /NIET de woorden 'acuut', 'breuk' of 'breuklijn'/.test(sectie));
check("en de waarschuwing tegen 'krimpende zoekmarkt'", /komt NIET uit Search/.test(sectie));
check("geen valutateken", !/[€$]/.test(sectie));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
