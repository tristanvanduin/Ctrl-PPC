// Fase A van de foutenlijst van de eerste echte maandanalyse (november 2026, run van 8 december):
// de schrijfregels van de Google-sync die een verkeerd beeld gaven.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__google_sync_regels_test.ts
//
// - A2 (GO1): budget en benutting van vandaag werden als historie opgeslagen ("380% benutting" in
//   november voor een campagne waarvan het budget op 1 december van 425 naar 65 ging).
// - A2 (GO1): de wijzigingsgeschiedenis kwam als 14 dagen met 200 rijen, zonder te zeggen dat hij
//   afgekapt was.
// - A6 (GO8): ads_search_terms_wasteful hield per term de GOEDKOOPSTE rij ('bravo furniture' 9,40 in
//   plaats van 830,35), en ads_search_terms_monthly had termen groter dan hun campagne.
//
// De getallen zijn die van de run, de namen geanonimiseerd zoals in lib/analysis/__fixtures__.

import { readFileSync } from "node:fs";
import { budgetVoorMaand, zonderHistorischBudget } from "./budget-stand";
import { wastefulPerTerm, dedup } from "./orchestrator";
import { zoektermenBovenCampagne, onbetrouwbareTermCampagnes, beschrijfZoektermOverschrijding } from "./invarianten";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); } else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const bron = (pad: string) => readFileSync(new URL(`../../${pad}`, import.meta.url).pathname, "utf8");

console.log("\nA2. Budget en benutting alleen voor de lopende maand");
{
  // Review fase A: ook in de lopende maand rekent de sync met het budget van vandaag. Halverwege de
  // maand van 425 naar 65: kosten van 15 dagen op 425 tegen 65 per dag gaf weer een onmogelijke benutting.
  const halverwege = budgetVoorMaand("2026-12-01", "2026-12-15", 15 * 425, 65);
  check("benutting boven 1,5 in de lopende maand: onbekend (niet 6,5)", halverwege.budget_utilization === null && halverwege.daily_budget === 65, JSON.stringify(halverwege));
  check("een gewone benutting blijft staan", budgetVoorMaand("2026-12-01", "2026-12-15", 15 * 60, 65).budget_utilization !== null);
  const gelezen = zonderHistorischBudget([{ month: "2026-12-01", daily_budget: 65, budget_utilization: 6.54 }], "2026-12-15");
  check("de lezer maakt een opgeslagen onmogelijke benutting van de lopende maand ook leeg", gelezen[0].budget_utilization === null && gelezen[0].daily_budget === 65);
}
{
  // De run van 8 december schreef voor november: dagbudget 65 (dat van december), benutting 3,80.
  const nov = budgetVoorMaand("2026-11-01", "2026-12-08", 7410.06, 65);
  check("afgesloten maand: dagbudget onbekend", nov.daily_budget === null);
  check("afgesloten maand: benutting onbekend (niet 3,80)", nov.budget_utilization === null);
  const dec = budgetVoorMaand("2026-12-01", "2026-12-08", 400, 65);
  check("lopende maand: dagbudget van vandaag", dec.daily_budget === 65);
  // 8 dagen verstreken: 400 / (65 x 8) = 0,769, niet 400 / (65 x 30) = 0,205.
  check("lopende maand: benutting over de verstreken dagen", Math.abs((dec.budget_utilization ?? 0) - 400 / (65 * 8)) < 1e-9, String(dec.budget_utilization));
  check("zonder budget: benutting onbekend", budgetVoorMaand("2026-12-01", "2026-12-08", 400, 0).budget_utilization === null);

  // De tabel bevat nog rijen van vóór deze regel: de lezer maakt ze ook leeg.
  const rijen = [
    { campaign_name: "Alfa TOF", month: "2026-11-01", daily_budget: 65, budget_utilization: 3.8000307692307693, search_budget_lost_is: 0.825 },
    { campaign_name: "Alfa TOF", month: "2026-12-01", daily_budget: 65, budget_utilization: 0.77, search_budget_lost_is: 0.4 },
  ];
  const gelezen = zonderHistorischBudget(rijen, "2026-12-08");
  check("lezer: november zonder budget en benutting", gelezen[0].daily_budget === null && gelezen[0].budget_utilization === null);
  check("lezer: het budgetverlies van november blijft (dat is een maandcijfer)", gelezen[0].search_budget_lost_is === 0.825);
  check("lezer: december houdt zijn stand", gelezen[1].budget_utilization === 0.77);

  const orch = bron("lib/sync/orchestrator.ts");
  check("de sync schrijft budget via budgetVoorMaand, niet is.budgetUtilization", /budgetVoorMaand\(is\.date, endDate, is\.cost, is\.dailyBudget\)/.test(orch) && !/budget_utilization: is\.budgetUtilization/.test(orch));
  const route = bron("app/api/analysis/monthly/route.ts");
  check("de maandroute leest de IS-tabel zonder historisch budget", /zonderHistorischBudget\(\(isRes\.data/.test(route) && /const isData = isRijen;/.test(route) && /campaignIs: isRijen/.test(route));
}

console.log("\nA2. De wijzigingsgeschiedenis: 30 dagen, doorbladeren, en de vlag afgekapt in de syncrun");
{
  const orch = bron("lib/sync/orchestrator.ts");
  check("de sync haalt de wijzigingen via getChangeHistoryVoorSync", /getChangeHistoryVoorSync\(credentials, customerId(?:, nuDatum)?\)/.test(orch) && /ads_change_history: \["getChangeHistoryVoorSync"\]/.test(orch));
  check("de dataset krijgt afgekapt (ook false)", /chResultaat\.afgekapt = chRaw\.afgekapt/.test(orch));
  const ga = bron("lib/api/google-ads.ts");
  const voorSync = ga.slice(ga.indexOf("export async function getChangeHistoryVoorSync"));
  check("venster van 30 dagen en 10.000 rijen per pagina", /WIJZIGINGEN_VENSTER_DAGEN = 30/.test(ga) && /WIJZIGINGEN_PER_PAGINA = 10_000/.test(ga) && /LIMIT \$\{WIJZIGINGEN_PER_PAGINA\}/.test(voorSync));
  check("de sync gebruikt niet meer LAST_14_DAYS met LIMIT 200", !/LAST_14_DAYS/.test(voorSync.slice(0, voorSync.indexOf("\n}\n"))));
}

console.log("\nA6. Verspillende zoektermen: optellen per term, niet de goedkoopste rij houden");
{
  // De bron is aflopend op kosten gesorteerd (ORDER BY metrics.cost_micros DESC).
  const rijen = [
    { client_id: "c", week_start: "2026-11-01", search_term: "bravo furniture", campaign_name: "Bravo TOF", ad_group_name: "AG1", impressions: 900, clicks: 160, cost: 830.35, term_status: "NONE" },
    { client_id: "c", week_start: "2026-11-01", search_term: "alfa leather sectional", campaign_name: "Alfa TOF", ad_group_name: "AG2", impressions: 700, clicks: 70, cost: 339.72, term_status: "NONE" },
    { client_id: "c", week_start: "2026-11-01", search_term: "bravo furniture", campaign_name: "Shopping Bravo", ad_group_name: "AG3", impressions: 300, clicks: 9, cost: 9.40, term_status: "NONE" },
  ];
  const oud = dedup(rijen, ["client_id", "week_start", "search_term"]);
  check("(het oude gedrag: dedup hield 9,40)", oud.find((r) => r.search_term === "bravo furniture")?.cost === 9.40);
  const nieuw = wastefulPerTerm(rijen);
  const bravo = nieuw.find((r) => r.search_term === "bravo furniture")!;
  check("één rij per term", nieuw.length === 2);
  check("kosten opgeteld: 839,75", bravo.cost === 839.75, String(bravo.cost));
  check("campagne van de duurste rij", bravo.campaign_name === "Bravo TOF");
  check("de duurste term staat bovenaan de rangorde", [...nieuw].sort((a, b) => Number(b.cost) - Number(a.cost))[0].search_term === "bravo furniture");
  // Ook als de bron niet op kosten gesorteerd binnenkomt.
  const omgekeerd = wastefulPerTerm([...rijen].reverse());
  check("volgorde van de bron maakt niet uit", omgekeerd.find((r) => r.search_term === "bravo furniture")?.campaign_name === "Bravo TOF");
  check("de sync gebruikt wastefulPerTerm", /wastefulPerTerm\(stRaw\.map/.test(bron("lib/sync/orchestrator.ts")));
}

console.log("\nA6. Invariant: zoektermen niet groter dan hun campagne");
{
  // Campagne Alfa TOF in november: 4.845 vertoningen, 1.532 klikken, 7.410,06 kosten. De termen samen:
  // 133.506 vertoningen en 5.431 klikken (één term 'alfa' 131.104 vertoningen, 4.334 klikken).
  const termen = [
    { campaign_id: "100000000011", month: "2026-11-01", impressions: 131104, clicks: 4334, cost: 369.71 },
    { campaign_id: "100000000011", month: "2026-11-01", impressions: 2402, clicks: 1097, cost: 5100 },
    { campaign_id: "333", month: "2026-11-01", impressions: 500, clicks: 50, cost: 100 },
  ];
  const campagnes = [
    { campaign_id: "100000000011", month: "2026-11-01", impressions: 4845, clicks: 1532, cost: 7410.06 },
    { campaign_id: "333", month: "2026-11-01", impressions: 600, clicks: 51, cost: 101 },
  ];
  const boven = zoektermenBovenCampagne(termen, campagnes);
  check("de campagnemaand met termen boven de campagne wordt gevonden", boven.length === 1 && boven[0].campaign_id === "100000000011" && boven[0].month === "2026-11");
  check("op klikken (5.431 tegen 1.532)", boven[0]?.metriek === "clicks" && boven[0]?.termen === 5431 && boven[0]?.campagne === 1532);
  check("een campagne binnen de marge niet", !boven.some((b) => b.campaign_id === "333"));
  check("zonder campagnerij geen oordeel", zoektermenBovenCampagne(termen, []).length === 0);
  check("de set voor de filter", onbetrouwbareTermCampagnes(boven).has("100000000011|2026-11"));
  check("de melding noemt campagne en maand", /100000000011 in 2026-11/.test(beschrijfZoektermOverschrijding(boven[0])));
  const route = bron("app/api/analysis/monthly/route.ts");
  check("de maandroute haalt die campagnemaanden uit de detectoren", /const \{ rijen: termRijen, overschrijdingen: termOverschrijdingen \} = zonderTermenBovenCampagne\(\s*termsRes\.data/.test(route) && /searchTerms: termRijen/.test(route) && /const rows = termRijen\.filter/.test(route));
  check("de sync zet een waarschuwing op de dataset", /termResultaat\.waarschuwingen = /.test(bron("lib/sync/orchestrator.ts")));
}

console.log("\nA2. De backfill vervangt de opgebouwde wijzigingsgeschiedenis niet");
{
  // Review fase A: scripts/backfill-google-ads.ts haalde nog 14 dagen met 200 rijen en VERVING
  // ads_change_history; na een backfill was de geschiedenis van 30 dagen en meer weg.
  const bf = bron("scripts/backfill-google-ads.ts");
  check("de backfill haalt de wijzigingen zoals de sync", /getChangeHistoryVoorSync\(credentials, customerId\)/.test(bf) && !/\bgetChangeHistory\(/.test(bf));
  check("de backfill vult aan (appendBatch), vervangt niet", /appendBatch\(supabase, "ads_change_history", chRows, "client_id,change_datetime,change_resource_name,change_type", clientId\)/.test(bf) && !/replaceBatch\(supabase, "ads_change_history"/.test(bf));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
