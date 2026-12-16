// Test: eerlijke dekking en de regio's in de maandanalyse (jury maandrun 11 december 2026, fout h en verbeterpunt 7).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__dekking_regios_test.ts
//
// De kop zei "alle 8 stappen hadden data", terwijl stap 6 de 300 duurste productrijen kreeg en stap 7 de 500 duurste
// verspillende zoektermen. En stap 9 zei "één land in de data; geen geografische vergelijking" terwijl er 51 staten
// gesynct waren: de route las ads_region_monthly niet. Op de oude code faalt elk blok. Namen verzonnen.

import { readFileSync } from "node:fs";
import { afgekapteInvoer } from "./maand-dekking";
import { dekkingsRegel } from "./monthly-acceptance";
import { productenGeaggregeerd, regioSectie } from "./maand-segmenten";
import { bouwFeitenblad } from "./maand-v3/feitenblad";
import { feitenVoorStap } from "./maand-v3/feit-render";
import { lfInvoer } from "./maand-v3/__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// ── Afkappingen in de dekking ────────────────────────────────────────────────
const af = afgekapteInvoer([
  { naam: "productprestaties (stap 6)", geladen: 300, limiet: 300, op: "kosten" },
  { naam: "verspillende zoektermen (stap 7)", geladen: 120, limiet: 500, op: "kosten" },
]);
check("een bron op zijn limiet staat erin, een bron eronder niet", af.length === 1 && af[0].naam.startsWith("productprestaties") && /alleen de 300 rijen/.test(af[0].reden), JSON.stringify(af));
const stappen = [{ stepNumber: 6, stepName: "Product", model: "x" }, { stepNumber: 7, stepName: "Zoektermen", model: "x" }] as never;
const regel = dekkingsRegel(stappen, af) ?? "";
check("de dekkingsregel noemt de afkapping als deels bekeken, in een eigen zin", /Deels bekeken: productprestaties \(stap 6\) \(alleen de 300 rijen met de hoogste kosten/.test(regel ?? "") && !/Ook niet bekeken: productprestaties/.test(regel ?? "") && !/\(deels:/.test(regel ?? ""), regel ?? "");
const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
// Ronde 3: stap 7 en 8 komen uit de afkappingen van het blad (dekkingUitBlad, __bronnen_laden_test.ts); het plafond
// van de prompt van stap 6 blijft een eigen regel.
// Besluit eigenaar (13 december 2026): de tabel van stap 6 is geen leesgrens meer (alle producten zijn gelezen en
// opgeteld, de staart staat eronder); "deels" alleen nog als de database-lezer zelf afkapte.
check("de maandroute geeft de afkapping van de productlezer en de afkappingen van het blad aan de dekking", /enrichedProductRes\.afgekapt \? \[\{ naam: "productprestaties \(stap 6\)"/.test(route) && !/limiet: MAX_PRODUCT_RIJEN/.test(route) && /dekkingUitBlad\(feitenblad\.afgekapt/.test(route));
check("een opgeteld totaal boven de limiet telt als afgekapt, ook als geladen kleiner lijkt", afgekapteInvoer([{ naam: "p", geladen: 120, limiet: 150, op: "kosten", afgekapt: true }]).length === 1
  && afgekapteInvoer([{ naam: "p", geladen: 150, limiet: 150, op: "kosten", afgekapt: false }]).length === 0);

// ── Stap 6: per product opgeteld, alleen de kolommen die hij leest ──────────
const dagen = [
  { date: "2026-11-01", campaign_name: "Shopping Omega", product_item_id: "sku-1", product_title: "Bank Omega", cost: 10, clicks: 2, impressions: 100, conversions: 0, conversion_value: 0, custom_label_0: "", mc_price: 4500 },
  { date: "2026-11-02", campaign_name: "Shopping Omega", product_item_id: "sku-1", product_title: "Bank Omega", cost: 15, clicks: 3, impressions: 120, conversions: 1, conversion_value: 4500, custom_label_0: "", mc_price: 4500 },
  { date: "2026-11-02", campaign_name: "Shopping Omega", product_item_id: "sku-2", product_title: "Stoel Omega", cost: 5, clicks: 1, impressions: 50, conversions: 0, conversion_value: 0, custom_label_0: "", mc_price: 900 },
];
const pr = productenGeaggregeerd(dagen, 1);
check("stap 6: per product opgeteld, de duurste eerst, hoogstens max", pr.totaal === 2 && pr.rijen.length === 1 && pr.rijen[0].item_id === "sku-1" && pr.rijen[0].kosten === 25 && pr.rijen[0].waarde === 4500, JSON.stringify(pr));
check("stap 6: lege kolommen vallen weg", !("labels" in pr.rijen[0]));
// Review 11 december, I4: de rijen zijn bij deze klanten MAANDrijen (date = de 1e); met alleen een driemaandsom zag stap 6
// geen focusmaand tegen de maand ervoor.
const maandrijen = [
  { date: "2026-09-01", campaign_name: "Shopping Omega", product_item_id: "sku-1", product_title: "Bank Omega", cost: 900, clicks: 90, impressions: 9000, conversions: 3, conversion_value: 13500 },
  { date: "2026-10-01", campaign_name: "Shopping Omega", product_item_id: "sku-1", product_title: "Bank Omega", cost: 600, clicks: 60, impressions: 6000, conversions: 2, conversion_value: 9000 },
  { date: "2026-11-01", campaign_name: "Shopping Omega", product_item_id: "sku-1", product_title: "Bank Omega", cost: 100, clicks: 10, impressions: 1000, conversions: 0, conversion_value: 0 },
  { date: "2026-11-01", campaign_name: "Shopping Omega", product_item_id: "sku-2", product_title: "Stoel Omega", cost: 300, clicks: 30, impressions: 3000, conversions: 1, conversion_value: 900 },
];
const pm = productenGeaggregeerd(maandrijen, 10, { focusMaand: "2026-11" });
const bank = pm.rijen.find((r) => r.item_id === "sku-1");
check("I4: de focusmaand en de maand ervoor in eigen kolommen", !!bank && bank["kosten 2026-11"] === 100 && bank["kosten 2026-10"] === 600 && bank["conversies 2026-10"] === 2 && bank.kosten === 1600, JSON.stringify(bank));
check("I4: de volgorde is die van de focusmaand (de stoel kostte in november meer)", pm.rijen[0].item_id === "sku-2", JSON.stringify(pm.rijen.map((r) => r.item_id)));
check("I4: de route geeft de focusmaand mee en zegt wat de kolommen zonder maand zijn", /productenGeaggregeerd\([^)]*\{ focusMaand: analysisMonth \}\)/.test(route) && /ZONDER maand zijn de som over de laatste 3 maanden/.test(route));
check("stap 6: geen select * meer op de productrijen", !/google_ads_product_performance"\)\.select\("\*"\)/.test(route) && /select\(PRODUCT_KOLOMMEN\)/.test(route) && /toPromptTable\(productenStap6\.rijen\)/.test(route));

// ── De regio's ───────────────────────────────────────────────────────────────
const regios = [
  { month: "2026-11-01", region_name: "Staat Alfa", cost: 5611, conversions: 10, conversions_value: 800, clicks: 2000, impressions: 30000 },
  { month: "2026-11-01", region_name: "Staat Beta", cost: 3274, conversions: 5, conversions_value: 400, clicks: 1200, impressions: 20000 },
  { month: "2026-11-01", region_name: "Staat Gamma", cost: 2372, conversions: 3, conversions_value: 200, clicks: 900, impressions: 15000 },
  { month: "2026-10-01", region_name: "Staat Alfa", cost: 6000, conversions: 12, conversions_value: 900, clicks: 2100, impressions: 31000 },
];
const sectie = regioSectie(regios, "2026-11");
check("stap 9 krijgt de regio's van de focusmaand, de duurste eerst", /## Regio's binnen het land \(2026-11/.test(sectie) && sectie.indexOf("Staat Alfa") < sectie.indexOf("Staat Beta") && /\| Staat Alfa \| 5\.611,00 \| 49,8% \|/.test(sectie), sectie);
check("zonder regio's in de focusmaand: leeg", regioSectie(regios, "2026-09") === "");
check("de maandroute leest ads_region_monthly en zet het in stap 9", /from\("ads_region_monthly"\)/.test(route) && /regioSectie\(regioData, analysisMonth\)/.test(route) && /regios: regioData/.test(route));
const blad = bouwFeitenblad({ ...lfInvoer(), regios });
const rg = blad.feiten.filter((f) => f.niveau === "regio" && f.periode === "2026-11" && f.metriek === "kosten" && f.relatie === "waarde");
check("de regio's staan op het feitenblad (de cijferpoort kent hun getallen)", rg.length === 3 && rg.some((f) => f.naam === "Staat Alfa" && Math.abs(f.waarde - 5611) < 1e-6), JSON.stringify(rg.map((f) => [f.naam, f.waarde])));
check("en stap 9 krijgt die feiten", feitenVoorStap(blad, 9).feiten.some((f) => f.niveau === "regio"));

console.log(`\ndekking en regio's: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
