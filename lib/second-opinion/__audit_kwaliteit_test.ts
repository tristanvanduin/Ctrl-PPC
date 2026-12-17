// De Second Opinion na de jury van 8 december 2026 (Meubelvoorbeeld.com, gads-9990001234, 3/10).
// Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__audit_kwaliteit_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury (scratchpad maandrun/jury-second-opinion.md) vond acht fouten, met bewijs. Elk blok
// hieronder speelt er een na op de data van die run: dezelfde maandcijfers, dezelfde 23 campagnes,
// dezelfde 429 van de Google Ads API, koppen als JSON-string, Demand Gen als remarketing. Elk blok
// faalt op de code van vóór deze reparatie; de citaten staan erbij.
//
// Wat hier NIET op echte schaal staat: ads_negative_keywords heeft voor deze klant 392.396 regels;
// hier een handvol per niveau en per campagne. De audit telt ze (head-count), dus de schaal doet
// voor de logica niet ter zake.

import { FakeSupabase } from "../decision/__fake_supabase";
import { recordFetchFailure } from "../api/fetch-failures";
import { runSecondOpinionAudit, type AuditLiveBronnen } from "./evaluator";
import { computeExecutiveSummary, calculateSectionSummary, type AuditRowResult } from "./types";
import { auditFindingsToHypotheses, saveAuditFindingsAsHypotheses } from "./findings-to-hypotheses";
import { renderSecondOpinionPdf } from "./pdf-renderer";
import { kiesAuditVenster, liveVenster } from "./venster";
import { leesTekstLijst } from "./rsa";
import { isMerkOfKernterm, merkWoorden, isMerkCampagne } from "./zoektermen";
import { meetcontrole } from "./meetcontrole";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const KLANT = "gads-9990001234";
const VANDAAG = "2026-12-08";
const FOUT_429 = "Google Ads API error (429): RESOURCE_EXHAUSTED. Retry in 37582 seconds.";

// ads_account_monthly van Meubelvoorbeeld.com, zoals op 8 december 2026 (afgerond).
const MAANDEN: Array<[string, number, number, number]> = [
  ["2025-10-01", 18648, 140.5, 10117], ["2025-11-01", 27880, 148.2, 8991], ["2025-12-01", 27503, 159.9, 1351],
  ["2026-01-01", 28417, 156.4, 11518], ["2026-02-01", 28137, 87.2, 11908], ["2026-03-01", 27087, 71.5, 835],
  ["2026-04-01", 18179, 75.8, 781], ["2026-05-01", 26106, 79.5, 11802], ["2026-06-01", 26738, 81.4, 889],
  ["2026-07-01", 26881, 78.3, 68720], ["2026-08-01", 27409, 74.9, 48391], ["2026-09-01", 29885, 47.1, 20929],
  ["2026-10-01", 28217, 69.8, 87692], ["2026-11-01", 28758, 80.6, 3861], ["2026-12-01", 6619, 9.4, 177],
];

// De 23 campagnes uit ads_campaign_metadata: bidding_strategy_target staat overal op 0.
const CAMPAGNES: Array<[string, string, string, string]> = [
  ["Shopping | Bravo | Feb 2020", "SHOPPING", "MANUAL_CPC", "SERVING"],
  ["Shopping | Alfa - USA | Oct 2021", "SHOPPING", "TARGET_SPEND", "SERVING"],
  ["CP - Bravo USA [BOF] High Conv.", "SEARCH", "TARGET_CPA", "SERVING"],
  ["CP - Bravo USA [TOF] Combined [April 2022]", "SEARCH", "MANUAL_CPC", "SERVING"],
  ["CP - Bravo USA [BOF] High Conv. [New Ads 2022] [Bravo-MaxConv-Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Alfa Editions [BOF] - Style Names [New Ads 2022] [Max Conv. Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Alfa USA [TOF] Combined [April 2022] [Max Conv. Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Eleanor Rigby USA [TOF] Sept 2022 DW- Eleanor Rigby TOF [Max Conv. Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Delta USA [TOF] [Max Conv. Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Bravo USA [TOF] Combined [April 2022] [Max Conv. Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Delta USA [BOF] Style Names [Max Conv. Experiment]", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["CP - Delta USA [TOF Exact Match] 2025", "SEARCH", "MAXIMIZE_CONVERSIONS", "SERVING"],
  ["CP - Delta [BOF Exact Match] Style Names 2025", "SEARCH", "MAXIMIZE_CONVERSIONS", "SERVING"],
  ["CP - Alfa Editions [TOF Exact Match] Top Locations 2025", "SEARCH", "MANUAL_CPC", "SERVING"],
  ["CP - Alfa Editions [BOF Style Exact Match] Top Locations 2025", "SEARCH", "MANUAL_CPC", "SERVING"],
  ["CP - Bravo USA [TOF Exact Keywords] Combined Maximize Conversions", "SEARCH", "MAXIMIZE_CONVERSIONS", "ENDED"],
  ["Shopping | Delta - USA | Nov 2025", "SHOPPING", "TARGET_SPEND", "SERVING"],
  ["Remarketing #2", "DEMAND_GEN", "MAXIMIZE_CONVERSIONS", "SERVING"],
  ["shopping | Bravo | Catch non-brand | Oct 2026", "SHOPPING", "MANUAL_CPC", "SERVING"],
  ["Shopping | Alfa | Catch non-brand | Oct 2026", "SHOPPING", "MANUAL_CPC", "SERVING"],
  ["Shopping | Delta | Catch non-brand | Oct 2026", "SHOPPING", "MANUAL_CPC", "SERVING"],
  ["CP - Alfa Editions [Sectional Exact Match] Dec 2026", "SEARCH", "MANUAL_CPC", "SERVING"],
  ["CP - Alfa Editions [Sofa Exact Match] Dec 2026", "SEARCH", "MANUAL_CPC", "SERVING"],
];

const ALFA_TOF = "CP - Alfa Editions [TOF Exact Match] Top Locations 2025";
const BRAVO_TOF = "CP - Bravo USA [TOF] Combined [April 2022]";
const IMG_TOF = "CP - Delta USA [TOF Exact Match] 2025";
const SHOP_ALFA = "Shopping | Alfa - USA | Oct 2021";

const koppen = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => `Kop ${i + 1}`));
const beschrijvingen = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => `Beschrijving ${i + 1}`));

interface ZaaiOpties { negatives?: boolean; land?: string; naam?: string }

function zaai(sb: FakeSupabase, o: ZaaiOpties = {}) {
  const land = o.land ?? "US";
  sb.seed("accounts", [{ client_id: KLANT, name: o.naam ?? "Meubelvoorbeeld.com", source: "google-ads", external_id: "9990001234", agency_id: null }]);
  sb.seed("ads_account_monthly", MAANDEN.map(([month, cost, conversions, conversions_value]) => ({ client_id: KLANT, month, cost, conversions, conversions_value })));
  sb.seed("ads_campaign_metadata", CAMPAGNES.map(([campaign_name, campaign_type, bidding_strategy, serving_status], i) => ({
    client_id: KLANT, campaign_id: String(i + 1), campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: "0", budget_amount: 100, serving_status,
  })));
  // Zoektermen: de lopende maand (december, acht dagen) met de "95% waste" van de run, en november.
  const dec = Array.from({ length: 40 }, (_, i) => ({ client_id: KLANT, month: "2026-12-01", search_term: `december term ${i}`, campaign_name: ALFA_TOF, clicks: 3, cost: 80, conversions: 0, conversions_value: 0 }));
  const nov = [
    // Merk- en kerntermen van hun eigen campagne: geen uitsluitingskandidaat.
    { search_term: "bravo furniture", campaign_name: BRAVO_TOF, clicks: 146, cost: 830, conversions: 0 },
    { search_term: "alfa furniture", campaign_name: ALFA_TOF, clicks: 87, cost: 403, conversions: 0 },
    { search_term: "meubelvoorbeeld.com reviews", campaign_name: IMG_TOF, clicks: 40, cost: 260, conversions: 0 },
    // Echte kandidaten: generiek, veel klikken, ruim boven de drempel, geen conversie.
    { search_term: "cheap couch near me", campaign_name: ALFA_TOF, clicks: 60, cost: 520, conversions: 0 },
    { search_term: "ikea leather chair", campaign_name: BRAVO_TOF, clicks: 45, cost: 410, conversions: 0 },
    // Onder de drempel (te weinig klikken of kosten).
    { search_term: "leather care kit", campaign_name: IMG_TOF, clicks: 4, cost: 30, conversions: 0 },
    // Converterend.
    { search_term: "alfa editions sofa", campaign_name: ALFA_TOF, clicks: 300, cost: 5000, conversions: 14 },
    { search_term: "delta recliner", campaign_name: IMG_TOF, clicks: 200, cost: 1500, conversions: 11.5 },
    // Shopping: alleen in #30.
    { search_term: "used sectional sofa", campaign_name: SHOP_ALFA, clicks: 50, cost: 300, conversions: 0 },
    { search_term: "alfa sofa", campaign_name: SHOP_ALFA, clicks: 140, cost: 1100, conversions: 2.6 },
  ].map((t) => ({ client_id: KLANT, month: "2026-11-01", conversions_value: 0, ...t }));
  sb.seed("ads_search_terms_monthly", [...dec, ...nov]);
  // Netwerk: de Display-kosten zijn van de Demand Gen-remarketingcampagne, niet van Search.
  sb.seed("ads_network_performance_monthly", [
    { client_id: KLANT, month: "2026-11-01", network_type: "CONTENT", campaign_name: "Remarketing #2", impressions: 90000, clicks: 400, cost: 608, conversions: 0 },
    { client_id: KLANT, month: "2026-11-01", network_type: "SEARCH", campaign_name: ALFA_TOF, impressions: 50000, clicks: 3000, cost: 7410, conversions: 20 },
    { client_id: KLANT, month: "2026-11-01", network_type: "SEARCH", campaign_name: SHOP_ALFA, impressions: 40000, clicks: 900, cost: 3024, conversions: 2.6 },
    { client_id: KLANT, month: "2026-12-01", network_type: "CONTENT", campaign_name: "Remarketing #2", impressions: 20000, clicks: 80, cost: 169, conversions: 0 },
  ]);
  // RSA's met koppen als JSON-STRING (lib/sync/orchestrator.ts): 6 compleet, 2 met 8 koppen, 1 met 2 beschrijvingen.
  sb.seed("ads_creative_performance", [
    ...Array.from({ length: 6 }, (_, i) => ({ headlines: koppen(15), descriptions: beschrijvingen(4), impressions: 1000 - i })),
    { headlines: koppen(8), descriptions: beschrijvingen(4), impressions: 500 },
    { headlines: koppen(8), descriptions: beschrijvingen(3), impressions: 400 },
    { headlines: koppen(12), descriptions: beschrijvingen(2), impressions: 300 },
  ].map((r, i) => ({ client_id: KLANT, month: "2026-11-01", campaign_name: ALFA_TOF, ad_group_name: `ag${i}`, ad_type: "RESPONSIVE_SEARCH_AD", ...r })));
  sb.seed("ads_campaign_monthly", [
    { client_id: KLANT, month: "2026-11-01", campaign_name: SHOP_ALFA, campaign_type: "SHOPPING", cost: 3024, conversions: 2.6, conversions_value: 900 },
    { client_id: KLANT, month: "2026-11-01", campaign_name: "Shopping | Bravo | Feb 2020", campaign_type: "SHOPPING", cost: 1560, conversions: 0, conversions_value: 0 },
    // Een eerdere PMax met alleen kosten in januari en februari: 450 + 591 = 1.041 voor 150 waarde.
    { client_id: KLANT, month: "2026-01-01", campaign_name: "Performance Max - Bravo Shops", campaign_type: "PERFORMANCE_MAX", cost: 450, conversions: 0.5, conversions_value: 100 },
    { client_id: KLANT, month: "2026-02-01", campaign_name: "Performance Max - Bravo Shops", campaign_type: "PERFORMANCE_MAX", cost: 591, conversions: 0.2, conversions_value: 50 },
    // Buiten de twaalf maanden: telt niet.
    { client_id: KLANT, month: "2025-06-01", campaign_name: "Performance Max - Oud", campaign_type: "PERFORMANCE_MAX", cost: 9999, conversions: 0, conversions_value: 0 },
  ]);
  sb.seed("ads_geo_performance_monthly", [{ client_id: KLANT, month: "2026-11-01", country_code: land, cost: 28758 }]);
  sb.seed("ads_campaign_impression_share", [{ client_id: KLANT, month: "2026-11-01", campaign_name: ALFA_TOF, search_budget_lost_is: 0.31, search_rank_lost_is: 0.2, daily_budget: 250 }]);
  sb.seed("ads_keyword_performance_monthly", [
    { client_id: KLANT, month: "2026-11-01", keyword_text: "alfa sofa", match_type: "EXACT", campaign_name: ALFA_TOF, ad_group_name: "ag1", impressions: 5000, clicks: 300, cost: 2000, conversions: 5, quality_score: 8 },
  ]);
  if (o.negatives !== false) {
    const actieveZoekEnShopping = CAMPAGNES.filter(([, t, , s]) => (t === "SEARCH" || t === "SHOPPING") && s !== "ENDED").map(([n]) => n);
    sb.seed("ads_negative_keywords", [
      ...actieveZoekEnShopping.map((campaign_name) => ({ client_id: KLANT, level: "shared_set", campaign_name, list_name: "Algemeen", keyword_text: "free", match_type: "PHRASE" })),
      { client_id: KLANT, level: "campaign", campaign_name: ALFA_TOF, list_name: "", keyword_text: "ikea", match_type: "EXACT" },
      { client_id: KLANT, level: "ad_group", campaign_name: BRAVO_TOF, list_name: "", keyword_text: "repair", match_type: "PHRASE" },
    ]);
  }
}

/** De getters zoals google-ads.ts ze heeft: fout opslikken, [] teruggeven, fout noteren. */
function live429(): Partial<AuditLiveBronnen> {
  const slik = (bron: string) => async () => { recordFetchFailure(bron, new Error(FOUT_429)); return []; };
  return {
    getConversionActions: async () => { throw new Error(FOUT_429); },
    getCampaignLocationTargets: slik("getCampaignLocationTargets") as never,
    getPMaxUrlExpansionSettings: slik("getPMaxUrlExpansionSettings") as never,
    getShoppingCampaignPriorities: slik("getShoppingCampaignPriorities") as never,
    getAdGroupTargetingSettings: slik("getAdGroupTargetingSettings") as never,
    getCampaignFrequencyCaps: slik("getCampaignFrequencyCaps") as never,
  };
}

const KOPPELING = { credentials: { developerToken: "x", clientId: "x", clientSecret: "x", refreshToken: "x", loginCustomerId: "x" } as never, customerId: "9990001234" };

async function run(o: ZaaiOpties & { vandaag?: string; koppeling?: "429" | "geen" } = {}) {
  const sb = new FakeSupabase();
  zaai(sb, o);
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, {
    vandaag: o.vandaag ?? VANDAAG,
    ...(o.koppeling === "geen" ? { koppeling: null } : { koppeling: KOPPELING, live: live429() }),
  });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { sb, result, rij };
}

async function main() {
  const { result, rij } = await run();
  const ctx = result.context!;

  console.log("1. Venster: de laatste volle maand, en dat staat erbij");
  // Jury: "evaluator.ts:185-193 neemt de hoogste maand ... de dagen 1 t/m 8 december, met $6.619 kosten".
  check("venster is november 2026, niet de lopende maand", kiesAuditVenster(MAANDEN.map((m) => m[0]), VANDAAG).maand === "2026-11-01");
  check("het venster staat in de run-context", ctx.venster.label.startsWith("november 2026") && ctx.venster.label.includes("laatste volle maand"), ctx.venster.label);
  check("#18 telt de december-termen niet mee", !rij(18).comments.includes("december term"), rij(18).comments);
  const metVenster = result.rows.filter((r) => [12, 13, 14, 19, 20].includes(r.templateId));
  check("elke beoordeling op een maandtabel noemt het venster", metVenster.every((r) => r.comments.includes("Venster: november 2026")), metVenster.map((r) => `#${r.templateId}: ${r.comments}`).join(" | "));
  check("alleen de lopende maand: dat staat er met zoveel woorden", kiesAuditVenster(["2026-12-01"], VANDAAG).label.includes("nog geen volle maand"));
  // Het live-pad (geen gesynchroniseerde maanden) rekende "vandaag min 90 dagen tot vandaag": weer de lopende maand.
  const lv = liveVenster(VANDAAG);
  check("live: 90 dagen tot en met de vorige maand, zonder december", lv.tot === "2026-11-30" && lv.van === "2026-09-02" && lv.kort.includes("november 2026"), JSON.stringify(lv));

  console.log("2. Een mislukte bron is geen bewering over het account");
  // Jury: "Daardoor zegt #9 'Geen conversie-acties gevonden in account' (:459), terwijl november 80,6 conversies had."
  check("#9 zegt niet 'Geen conversie-acties gevonden in account'", !rij(9).comments.includes("Geen conversie-acties gevonden"), rij(9).comments);
  check("#9: Niet beoordeeld, bron mislukt, met de 429", rij(9).score === "Niet beoordeeld" && rij(9).comments.includes("bron mislukt") && rij(9).comments.includes("429"), rij(9).comments);
  check("#10 idem", rij(10).score === "Niet beoordeeld" && rij(10).comments.includes("bron mislukt"), rij(10).comments);
  check("#9 draagt bronFout (voedt de wachtrij niet)", !!rij(9).bronFout);
  // Jury: #43 "Locatie targeting data niet geladen" kreeg Voldoende; #31, #38 op een lege live-lijst.
  for (const id of [31, 38, 43]) {
    check(`#${id}: Niet beoordeeld (bron mislukt), geen Voldoende`, rij(id).score === "Niet beoordeeld" && rij(id).comments.includes("bron mislukt"), `${rij(id).score}: ${rij(id).comments}`);
  }
  check("de run is onvolledig (kernbron conversieacties mislukt)", ctx.onvolledig && (ctx.onvolledigReden ?? "").includes("conversieacties"), String(ctx.onvolledigReden));
  check("de bronstatus staat in de context", ctx.bronnen.some((b) => b.sleutel === "conversieacties" && b.status === "mislukt") && ctx.bronnen.some((b) => b.sleutel === "zoektermen" && b.status === "geladen"));
  const zonder = await run({ koppeling: "geen" });
  // Sinds 11 december 2026 leest de audit ads_conversion_actions ook zonder koppeling (dat is de database, geen
  // Google-aanroep). Hier staan er geen rijen: dan "opgehaald, maar onvolledig", nooit "geen in account".
  check("zonder koppeling en zonder rijen: 'Geen conversieacties opgehaald', niet 'geen in account', en niet onvolledig",
    zonder.rij(9).comments.includes("Geen conversieacties opgehaald") && !zonder.rij(9).comments.includes("in het account gevonden") && !zonder.result.context!.onvolledig, `${zonder.rij(9).comments} / ${zonder.result.context!.onvolledigReden}`);
  // Ronde op een echte klant (11 december 2026): "(bron niet opgehaald: locatietargeting (live) (geen Google
  // Ads-koppeling))" bij een klant die in Instellingen gekoppeld staat. De audit noemt de vaste zin.
  for (const id of [43]) {
    const c = zonder.rij(id).comments;
    check(`#${id} zonder bruikbare koppeling: de vaste zin, niet 'geen Google Ads-koppeling'`, c.includes("instelling vandaag niet opgehaald") && !c.includes("geen Google Ads-koppeling"), c);
  }
  const sbFout = new FakeSupabase();
  zaai(sbFout);
  sbFout.faalOp("ads_search_terms_monthly", "canceling statement due to statement timeout");
  const metFout = await runSecondOpinionAudit(sbFout as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const r18 = metFout.rows.find((r) => r.templateId === 18)!;
  check("een databasefout op zoektermen: #18 Niet beoordeeld en de run onvolledig", r18.score === "Niet beoordeeld" && r18.comments.includes("statement timeout") && metFout.context!.onvolledig, r18.comments);

  console.log("3. De meetcontrole: ROAS, waarde per conversie, CPA-trend");
  // Jury: "Het grootste probleem van het account mist helemaal: een ROAS van 0,83 over 12 maanden,
  // een kapotte waardemeting en een CPA die verdubbeld is."
  const m = rij(50);
  check("#50 bestaat en is Onvoldoende", m?.score === "Onvoldoende", `${m?.score}: ${m?.comments}`);
  check("#50 noemt de ROAS van 0,83", m.comments.includes("0,83"), m.comments);
  check("#50 noemt de spreiding in waarde per conversie", m.comments.includes("waarde per conversie loopt per maand van"), m.comments);
  check("#50 noemt de CPA-stijging", m.comments.includes("De CPA steeg van"), m.comments);
  check("de kopregel: 12 maanden en het jaar daarvoor", (ctx.kopregel ?? "").includes("dec 2025 t/m nov 2026") && (ctx.kopregel ?? "").includes("ROAS 0,83×") && (ctx.kopregel ?? "").includes("2 van 12 maanden"), String(ctx.kopregel));
  const exec = computeExecutiveSummary(result.rows);
  check("het eindoordeel is niet Sterk of Voldoende", exec.verdict === "Aandacht nodig" || exec.verdict === "Kritiek", exec.verdict);
  check("en de uitleg begint met de meetcontrole", exec.verdictExplanation.startsWith("De meetcontrole faalt"), exec.verdictExplanation);
  const gezond = meetcontrole(Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}-01`, cost: 1000, conversions: 20, conversions_value: 4000 })), "2026-12-01", true, (n) => String(Math.round(n)));
  check("een gezond account: Goed", gezond.score === "Goed", gezond.comments);

  console.log("4. RSA's: koppen tellen, geen tekens");
  // Jury: "#20 geeft 'allemaal compleet' terwijl 48 van de 168 RSA's onvolledig zijn" (orchestrator.ts:665 + evaluator.ts:646).
  check("leesTekstLijst leest een JSON-string", leesTekstLijst(koppen(8))?.length === 8);
  check("en een echte array (demo)", leesTekstLijst(["a", "b"])?.length === 2);
  check("#20 zegt niet 'allemaal'", !rij(20).comments.includes("allemaal"), rij(20).comments);
  // Eigenaar, vraag 24 (10 dec 2026): 5 koppen is genoeg (was 10). De twee RSA's met 8 koppen zijn nu compleet; alleen die
  // met 2 beschrijvingen is onvolledig.
  check("#20 telt 1 van 9 onvolledig (5 koppen is genoeg, vraag 24)", rij(20).comments.includes("9 RSA's gevonden, 1 onvolledig") && rij(20).comments.includes("<5 headlines"), rij(20).comments);

  console.log("5. #18/#30: de uitsluitingen gelezen, drempels, merktermen, alleen eigen type");
  // Jury: "#18 en #30 geven 'Onvoldoende' op negatives zonder naar negatives te kijken. #30 is een kopie van #18."
  // Sinds 12 december 2026 in de actieve campagnes, met de eenheid erbij (koppelingen van lijsten, niet "via lijsten").
  check("#18 leest ads_negative_keywords", rij(18).comments.includes("Uitsluitingen in de") && rij(18).comments.includes("koppelingen van uitsluitingslijsten"), rij(18).comments);
  check("#18 zegt nergens 'waste'", !/waste/i.test(rij(18).comments) && rij(18).comments.includes("zonder geregistreerde conversie"), rij(18).comments);
  // Eigenaar, vraag 5 (10 dec 2026): een kandidaat pas met bewijs (kosten van ~3x de CPA van het type bij nul conversies).
  // "cheap couch near me" (520) en "ikea leather chair" (410) bij een Search-CPA van 351 zijn volgen, geen kandidaat (was:
  // 10 klikken en max(20, 0,5x de CPA)).
  check("#18: geen kandidaat zonder bewijs; de twee generieke termen te volgen (vraag 5)", rij(18).comments.includes("0 term(en) zonder geregistreerde conversie met bewijs")
    && /te volgen \(grootste: "cheap couch near me"/.test(rij(18).comments), rij(18).comments);
  // 11 december 2026: een woord uit de campagnenaam ("bravo" in de Bravo-campagne) is geen eigen merk maar een
  // fabrikant- of themawoord: apart, met kosten en conversies, en geen uitsluitingskandidaat.
  check("#18: eigen merk apart (1 term), fabrikant-/themawoorden apart (2 zonder conversie), geen van beide als kandidaat",
    rij(18).comments.includes("1 eigen-merkterm(en)") && rij(18).comments.includes("fabrikant-, product- of themawoord") && rij(18).comments.includes("dat 2 termen afzonderlijk geen conversie hebben")
    && !/met bewijs[^.]*Grootste: "bravo furniture"/.test(rij(18).comments), rij(18).comments);
  check("#18 bevat geen Shopping-term", !rij(18).comments.includes("used sectional sofa"), rij(18).comments);
  check("#30 is geen kopie van #18", rij(30).comments !== rij(18).comments && rij(30).comments.includes("Shopping"), rij(30).comments);
  check("#30 noemt de Shopping-term", rij(30).comments.includes("used sectional sofa"), rij(30).comments);
  const geenNeg = await run({ negatives: false });
  check("zonder één uitsluiting: Onvoldoende", geenNeg.rij(18).score === "Onvoldoende" && geenNeg.rij(18).comments.includes("Geen uitsluitingszoekwoorden"), geenNeg.rij(18).comments);
  const vroeg = await run({ vandaag: "2026-12-02" });
  check("binnen de conversievertraging: een waarschuwing, geen Onvoldoende", vroeg.rij(18).comments.includes("conversievertraging") && vroeg.rij(18).score !== "Onvoldoende", vroeg.rij(18).comments);
  check("merkWoorden uit de accountnaam", merkWoorden("Meubelvoorbeeld.com").has("meubelvoorbeeld"));
  check("'leather sofa' is geen merkterm van het account", !isMerkOfKernterm("leather sofa", "CP - Generic", merkWoorden("Meubelvoorbeeld.com")));
  check("'Catch non-brand' is geen merkcampagne", !isMerkCampagne("Shopping | Delta | Catch non-brand | Oct 2026") && isMerkCampagne("Search | Brand | NL"));

  console.log("6. Doelen: alleen waar een doel kan, ENDED niet, onbekend is geen 0");
  // Jury: "#16 en #28 geven '0% heeft een doel'. Dat komt uit een gat in de sync plus een verkeerde noemer."
  check("#16 zegt niet '0% heeft een doel'", !rij(16).comments.includes("0% heeft een doel"), rij(16).comments);
  check("#16 telt de tCPA-campagne als met doel en 2 als onbekend", rij(16).comments.includes("1 met doel") && rij(16).comments.includes("2 onbekend"), rij(16).comments);
  check("#16 telt de 8 beëindigde campagnes niet", rij(16).comments.includes("8 beëindigde campagne(s) niet meegeteld"), rij(16).comments);
  check("#16: meer onbekend dan bekend is Niet beoordeeld, geen Onvoldoende", rij(16).score === "Niet beoordeeld", rij(16).score);
  // Jury 17 december 2026 (plan punt 6): #28 gaf hier "n.v.t., beoordeelt #11", en #11 gaf geen oordeel per campagne. Nu
  // geeft #28 zelf het Shopping-oordeel; nog steeds geen "6 van 6 zonder doel".
  check("#28: Shopping op handmatig en Klikken maximaliseren krijgt een eigen oordeel, geen '6 van 6 zonder doel'", rij(28).score === "Onvoldoende" && rij(28).comments.includes("Shopping-kosten op handmatig bieden of Klikken maximaliseren") && !rij(28).comments.includes("zonder specifiek biedingsdoel") && !rij(28).comments.includes("beoordeelt #11"), rij(28).comments);

  console.log("7. Campagnetypes: Demand Gen is een plaatsingscampagne; #17/#32 per type");
  // Jury: "'Remarketing #2' is DEMAND_GEN en SERVING. Toch ... 'Geen Display/Video campagnes'"; "#42 krijgt daardoor 'Goed'".
  for (const id of [36, 38, 39]) check(`#${id} herkent Demand Gen`, !rij(id).comments.includes("Geen Display") && rij(id).score !== "Niet van toepassing", `${rij(id).score}: ${rij(id).comments}`);
  check("#42 is niet 'Goed' bij een Demand Gen-campagne", rij(42).score !== "Goed" && rij(42).comments.includes("Demand Gen"), rij(42).comments);
  // Jury: "de Display-kosten van de remarketingcampagne staan onder Search en Shopping (#17 en #32)".
  check("#17 rekent de Display-kosten van Remarketing #2 niet tot Search", !rij(17).comments.includes("608"), rij(17).comments);
  check("#32 ook niet", !rij(32).comments.includes("608"), rij(32).comments);

  console.log("8. Geen data: Niet beoordeeld, en niet in het sectiegemiddelde");
  // Jury: "#41 en #43 krijgen 'Voldoende', en de Merchant Center-koppeling bij #44 wordt alleen afgeleid ... Dat trekt Settings op naar 2,4."
  for (const id of [41, 43, 44]) check(`#${id}: Niet beoordeeld`, zonder.rij(id).score === "Niet beoordeeld", `${zonder.rij(id).score}: ${zonder.rij(id).comments}`);
  const settings = calculateSectionSummary("Settings", zonder.result.rows);
  check("Settings rekent alleen met wat gemeten is (#40)", settings.numericAverage === 2, String(settings.numericAverage));
  check("#24 zonder PMax: n.v.t., niet 'Gedeeltelijke data beschikbaar'", rij(24).score === "Niet van toepassing", rij(24).comments);
  check("#26 zonder PMax: n.v.t.", rij(26).score === "Niet van toepassing", rij(26).comments);

  console.log("9. DSA en PMax: geen advies zonder voorwaarden");
  check("#15 raadt geen nieuwe DSA aan en noemt AI Max", !rij(15).comments.includes("Overweeg DSA") && rij(15).comments.includes("AI Max") && rij(15).score !== "Onvoldoende", rij(15).comments);
  check("#27 zegt niet kaal 'Overweeg PMax als aanvulling'", !rij(27).comments.includes("Overweeg PMax als aanvulling"), rij(27).comments);
  // De historieregel stond in de code, maar zocht in de rijen van alleen de venstermaand: de PMax van
  // januari en februari kwam er nooit in.
  check("#27 noemt de eerdere PMax uit januari en februari, met 1.041 kosten en 150 waarde",
    rij(27).comments.includes("Performance Max - Bravo Shops") && rij(27).comments.includes("2026-01, 2026-02") && /1\.?041 kosten/.test(rij(27).comments) && /150/.test(rij(27).comments), rij(27).comments);
  check("#27 telt een PMax van buiten de twaalf maanden niet", !rij(27).comments.includes("Performance Max - Oud"), rij(27).comments);
  check("#27 noemt conversievolume, feed, budget en kannibalisatie", ["conversievolume", "feed", "budget", "kannibalisatie"].every((w) => rij(27).comments.includes(w)), rij(27).comments);

  console.log("9b. Zoektermen boven 1.000 rijen: alles telt mee");
  // PostgREST geeft hooguit 1.000 rijen per aanvraag; de query vroeg .limit(5000) en kreeg er bij
  // 1.139 rijen in november dus 1.000, zonder het te zeggen. Hier een nep die net zo afkapt.
  {
    const sbVeel = new FakeSupabase();
    zaai(sbVeel);
    sbVeel.seed("ads_search_terms_monthly", Array.from({ length: 1200 }, (_, i) => ({ id: 10_000 + i, client_id: KLANT, month: "2026-11-01", search_term: `staart ${i}`, campaign_name: ALFA_TOF, clicks: 1, cost: 2, conversions: 0, conversions_value: 0 })));
    const origFrom = sbVeel.from.bind(sbVeel);
    (sbVeel as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const b = origFrom(t) as unknown as { then: (ok: (u: { data: unknown[] | null; error: unknown }) => unknown, nee?: (e: unknown) => unknown) => unknown };
      const echt = b.then.bind(b);
      b.then = (ok, nee) => echt((u) => ok({ ...u, data: Array.isArray(u.data) ? u.data.slice(0, 1000) : u.data }), nee);
      return b;
    };
    const veel = await runSecondOpinionAudit(sbVeel as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
    const r18veel = veel.rows.find((r) => r.templateId === 18)!;
    check("#18 telt alle 1.200 staarttermen onder de drempel, niet een afgekapte 1.000", /\b1\.2\d\d term\(en\) onder de drempel/.test(r18veel.comments), r18veel.comments);
  }
  {
    // Vraag 5, het positieve geval: een generieke term zonder conversie met kosten boven ~3x de CPA van het type.
    const sbBewijs = new FakeSupabase();
    zaai(sbBewijs);
    const { data: bestaand } = await sbBewijs.from("ads_search_terms_monthly").select("*") as unknown as { data: Record<string, unknown>[] };
    sbBewijs.seed("ads_search_terms_monthly", [...(bestaand ?? []), { id: 99_001, client_id: KLANT, month: "2026-11-01", search_term: "gratis bank ophalen", campaign_name: ALFA_TOF, clicks: 5, cost: 1500, conversions: 0, conversions_value: 0 }]);
    const r = await runSecondOpinionAudit(sbBewijs as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
    const r18b = r.rows.find((x) => x.templateId === 18)!;
    check("#18: een term van 1.500 zonder conversie bij een CPA rond 410 is een kandidaat met bewijs (vraag 5)", r18b.comments.includes("1 term(en) zonder geregistreerde conversie met bewijs") && r18b.comments.includes("gratis bank ophalen"), r18b.comments);
  }

  console.log("10. AVG alleen waar hij geldt");
  check("#45 voor een account in de VS: n.v.t.", rij(45).score === "Niet van toepassing" && rij(45).comments.includes("US"), rij(45).comments);
  const nl = await run({ land: "NL" });
  check("#45 voor een account in Nederland: handmatige beoordeling", nl.rij(45).score === "Niet beoordeeld" && nl.rij(45).method === "unsupported", nl.rij(45).comments);

  console.log("11. De wachtrij: geen voorstellen uit een mislukte bron of een onvolledige run");
  // Jury: "Er staan 7 voorstellen als pending in sprint_hypotheses, alle 7 van deze run. Minstens #16, #18, #28 en #30 rusten op de fouten hierboven."
  const nep: AuditRowResult = { ...rij(9), score: "Onvoldoende", bronFout: "Niet beoordeeld (bron mislukt)" };
  check("een Onvoldoende met bronFout wordt geen voorstel", auditFindingsToHypotheses([nep], { clientId: KLANT, analysisId: "r" }).length === 0);
  check("met een override van een mens wel", auditFindingsToHypotheses([{ ...nep, isOverridden: true, overrideScore: "Onvoldoende" }], { clientId: KLANT, analysisId: "r" }).length === 1);
  const sbW = new FakeSupabase();
  sbW.seed("sprint_hypotheses", [{ client_id: KLANT, source: "second_opinion", status: "pending", hypothesis: "vorige volledige run" }]);
  const geschreven = await saveAuditFindingsAsHypotheses(sbW as never, [{ ...rij(50) }], { clientId: KLANT, analysisId: "r", onvolledig: true });
  const wachtrij = (sbW.tables.sprint_hypotheses ?? []).filter((r) => r.source === "second_opinion");
  check("een onvolledige run schrijft niets en laat de vorige voorstellen staan", geschreven === 0 && wachtrij.length === 1 && wachtrij[0].hypothesis === "vorige volledige run", JSON.stringify(wachtrij));

  console.log("12. De PDF: met context de vensterregel en de waarschuwing, zonder context zoals altijd");
  const pdfMet = await renderSecondOpinionPdf({ clientName: "Meubelvoorbeeld.com", mode: "full", rows: result.rows, summaries: result.sectionSummaries, generatedAt: "2026-12-08T21:43:35Z", context: ctx });
  const pdfZonder = await renderSecondOpinionPdf({ clientName: "Meubelvoorbeeld.com", mode: "full", rows: result.rows, summaries: result.sectionSummaries, generatedAt: "2026-12-08T21:43:35Z" });
  check("met context rendert", pdfMet.length > 1000 && pdfMet.subarray(0, 4).toString() === "%PDF");
  check("zonder context rendert (oude runs, geen migratie 128)", pdfZonder.length > 1000 && pdfZonder.subarray(0, 4).toString() === "%PDF");
  check("de context maakt de PDF groter (vensterregel, kopregel, waarschuwing)", pdfMet.length > pdfZonder.length, `${pdfMet.length} vs ${pdfZonder.length}`);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
