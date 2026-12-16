// Test: de maandanalyse leest ALLE producten en advertenties (besluit eigenaar 13 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maand_alles_lezen_test.ts
//
// De run van 12 december zei "productprestaties (stap 6) deels bekeken: alleen de 150 rijen met de hoogste kosten" en
// "advertenties (stap 8): 100 rijen gelezen, daarna stopte de lezer op zijn limiet van 100". Nu wordt alles gelezen en per
// product of advertentie in code opgeteld; de prompt krijgt de duurste als tabel plus de totalen en de staart. Verzonnen
// producten en bedragen. Op de oude code: geen staart (productenGeaggregeerd gaf alleen rijen en totaal), geen
// advertentiesGeaggregeerd, en de route las de advertenties met limit(100) en meldde de productlimiet als "deels".

import { readFileSync } from "node:fs";
import { advertentiesGeaggregeerd, advertentieStaartRegels, productenGeaggregeerd, productStaartRegels } from "./maand-segmenten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// 400 producten in november: de eerste 20 met conversies, de rest 0 conversies met elk 5 aan kosten.
const producten = Array.from({ length: 400 }, (_, i) => ({
  date: "2026-11-01", campaign_name: "Shopping Voorbeeld", product_item_id: `p${i}`, product_title: `Bank ${i}`,
  cost: i < 20 ? 100 + i : 5, clicks: 3, impressions: 100, conversions: i < 20 ? 1 : 0, conversion_value: i < 20 ? 900 : 0,
}));
const p = productenGeaggregeerd(producten, 150, { focusMaand: "2026-11" });
check("de tabel heeft de 150 duurste", p.rijen.length === 150 && p.totaal === 400);
check("de staart telt ALLE producten", p.staart.producten === 400 && p.staart.kosten === 20 * 100 + 190 + 380 * 5, JSON.stringify(p.staart));
check("producten met kosten en 0 conversies: aantal en som", p.staart.zonderConversies.aantal === 380 && p.staart.zonderConversies.kosten === 1900, JSON.stringify(p.staart.zonderConversies));
check("buiten de tabel: 250 producten", p.staart.buitenTabel.aantal === 250 && p.staart.buitenTabel.kosten === 1250 && p.staart.buitenTabel.conversies === 0, JSON.stringify(p.staart.buitenTabel));
const regels = productStaartRegels(p.staart);
check("de regels onder de tabel noemen alle producten en de staart", /Alle 400 producten/.test(regels) && /0 conversies in 2026-11: 380, samen kosten 1\.900,00/.test(regels) && /Buiten de tabel: 250 producten/.test(regels), regels);

// Advertenties: 120 advertenties, twee maanden; november telt voor de volgorde.
const ads = Array.from({ length: 120 }, (_, i) => [
  { month: "2026-10-01", campaign_id: "1", campaign_name: "Zoek Voorbeeld", ad_id: `a${i}`, ad_group_name: "Groep", ad_type: "RESPONSIVE_SEARCH_AD", headlines: JSON.stringify(["Kop een", "Kop twee", "Kop drie", "Kop vier"]), cost: 10, clicks: 1, impressions: 50, conversions: 0, conversions_value: 0 },
  { month: "2026-11-01", campaign_id: "1", campaign_name: "Zoek Voorbeeld", ad_id: `a${i}`, ad_group_name: "Groep", ad_type: "RESPONSIVE_SEARCH_AD", headlines: JSON.stringify(["Kop een"]), cost: i, clicks: 1, impressions: 50, conversions: i % 10 === 0 ? 1 : 0, conversions_value: 0 },
]).flat();
const a = advertentiesGeaggregeerd(ads, 80, { focusMaand: "2026-11" });
check("advertenties: per advertentie opgeteld, 80 in de tabel van 120", a.totaal === 120 && a.rijen.length === 80);
check("advertenties: de duurste in november eerst", a.rijen[0].advertentie === "a119" && a.rijen[0]["kosten 2026-11"] === 119 && a.rijen[0].kosten === 129, JSON.stringify(a.rijen[0]));
check("advertenties: de koppen als tekst, hoogstens drie", a.rijen[0].koppen === "Kop een / Kop twee / Kop drie", String(a.rijen[0].koppen));
check("advertenties: de staart over alle 120", a.staart.producten === 120 && a.staart.kosten === (119 * 120) / 2 && a.staart.buitenTabel.aantal === 40, JSON.stringify(a.staart));
check("advertenties: de regels zeggen 'advertenties'", /Alle 120 advertenties/.test(advertentieStaartRegels(a.staart)) && /Advertenties met kosten en 0 conversies/.test(advertentieStaartRegels(a.staart)), advertentieStaartRegels(a.staart));

// De route: geen leesgrens van 100 op de advertenties en geen "deels" door de tabel van de prompt.
const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
check("route: de advertenties via de gepagineerde lezer, niet limit(100)", /laadAdvertentiesMaanden\(supabase/.test(route) && !/ads_creative_performance"\)\.select\("\*"\)[^\n]*\.limit\(100\)/.test(route));
check("route: stap 8 krijgt de opgetelde advertenties met de staart", /advertentieStaartRegels\(advertentiesStap8\.staart\)/.test(route) && /toPromptTable\(advertentiesStap8\.rijen\)/.test(route) && !/toPromptTable\(creativeData\)/.test(route));
check("route: stap 6 krijgt de staart van alle producten", /productStaartRegels\(productenStap6\.staart\)/.test(route));
check("route: geen 'deels bekeken' door de tabel van de prompt (alleen bij een afgekapte lezer)", !/limiet: MAX_PRODUCT_RIJEN, op: "kosten"/.test(route) && /enrichedProductRes\.afgekapt \? \[\{ naam: "productprestaties \(stap 6\)"/.test(route));

console.log(`\nalles lezen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
