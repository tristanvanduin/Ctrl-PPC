// De Second Opinion na de jury van 17 december 2026 (6/10). Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__jury_1217_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond zeven fouten en een handvol kleinere punten: een gepauzeerde campagne die als actief bleef staan (de sync vroeg
// alleen ENABLED op en deed alleen een upsert), campagnes die op het venster beoordeeld werden terwijl ze pas daarna
// startten, een #12 dat de verkoop-ROAS toonde en tegelijk "niet te beoordelen" zei, een #50 dat "Onvoldoende" gaf op een
// stijgende kost per lead, technisch fout advies in #37 (en een ander oordeel dan #34 op hetzelfde feit), een #14 dat
// "opsplitsen" adviseerde op groepen vol zoekwoorden zonder verkeer, en een #9 dat de kwaliteit van de conversies niet
// beoordeelde. Elk blok hieronder speelt er een na op VERZONNEN data ("Stoelhuis.com": een meubelwinkel die vooral
// telefonisch verkoopt, chats en belverzoeken als lead, een import van telefonische verkopen vanaf juli). Elk blok faalt op
// de code van vóór deze reparatie (1f273b0). Geen cijfers of namen van een echte klant.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { meetcontrole } from "./meetcontrole";
import { isBeginSignaal } from "./conversiemix";
import { markeerNietTeruggekomen, nietTeruggekomen, verseMetadata, NIET_INGESCHAKELD } from "../sync/campagne-metadata-stand";
import { campagneMetaRij, upsertBatch } from "../sync/orchestrator";
import { markeerVerouderdeMeta } from "../analysis/actiepoort";
import type { CampaignMetadata } from "../api/google-ads";
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const KLANT = "gads-9990001217";
const VANDAAG = "2026-12-17";
const NOV = "2026-11-01";
const VERS = "2026-12-17T07:10:00Z";
const GISTEREN = "2026-12-16T07:07:00Z";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

const S1 = "Zoek | Fauteuils";
const S2 = "Zoek | Banken";
const SH = "Shopping | Alles";
const EXP = "Zoek | Banken [proef]";
const RMA = "Remarketing A";
const RMB = "Remarketing B";

const ACTIES = [
  // Een chatwidget die afgaat als een gesprek BEGINT: als lead gecategoriseerd, in de kolom.
  { conversion_action_id: "1", name: "Chat", category: "CONTACT", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", origin: "WEBSITE", ga4_event_name: "chat_conversation_started", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "2", name: "Belverzoek", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "UPLOAD_CALLS", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true },
  // De telefonische verkopen: in de kolom (primair), vanaf juli 2026.
  { conversion_action_id: "3", name: "Telefoonverkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CALLS", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true },
];

interface Opties {
  /** Remarketing A in november (0 conversies); 3.000 haalt de bewijsdrempel, 900 niet. */
  rmKosten?: number;
  /** De kosten van Remarketing A in september en oktober (standaard 900): laag houdt ook drie maanden onder de bewijsdrempel. */
  rmEerder?: number;
  /** De metadata van Remarketing A is niet bijgewerkt bij de laatste sync (gepauzeerd). */
  rmVerouderd?: boolean;
  /** Het moment van de laatste sync voor alle metadatarijen (standaard VERS, vandaag). */
  stand?: string;
  /** Een oudere remarketingcampagne (gestopt in augustus) met 10 conversies per maand: de historiebreuk van #34. */
  oudeRm?: boolean;
}

/** Kosten per campagne per maand: Search en Shopping stijgen vanaf september (de CPA stijgt, de meting niet). */
function kosten(c: string, m: string, o: Opties): number {
  const laat = m >= "2026-09-01";
  if (c === S1) return laat ? 12000 : 6000;
  if (c === S2) return laat ? 5000 : 3000;
  if (c === SH) return 2000;
  if (c === RMA) return m >= "2026-09-01" ? (m === NOV ? (o.rmKosten ?? 900) : (o.rmEerder ?? 900)) : 0;
  return 0;
}

/** Per maand: [actie, campagne, conversies, waarde]. Chats en belverzoeken elke maand gelijk; verkopen vanaf juli. */
function actieRijen(m: string): Array<[string, string, number, number]> {
  const r: Array<[string, string, number, number]> = [["1", S1, 20, 0], ["1", S2, 10, 0], ["2", S1, 6, 0], ["2", S2, 4, 0]];
  if (m >= "2026-07-01") r.push(["3", S1, 4, 12000], ["3", S2, 2, 10000]);
  return r;
}

function zaai(sb: FakeSupabase, o: Opties) {
  sb.seed("accounts", [{ client_id: KLANT, name: "Stoelhuis.com", source: "google-ads", external_id: "9990001217", agency_id: null, currency: "USD" }]);
  const campagnes = [S1, S2, SH, RMA];
  sb.seed("ads_account_monthly", [...MAANDEN, "2026-12-01"].map((month) => {
    const r = month === "2026-12-01" ? [] : actieRijen(month);
    const k = month === "2026-12-01" ? 5000 : campagnes.reduce((s, c) => s + kosten(c, month, o), 0);
    return { client_id: KLANT, month, cost: k, conversions: r.reduce((s, x) => s + x[2], 0), conversions_value: r.reduce((s, x) => s + x[3], 0) };
  }));
  sb.seed("ads_conversion_actions", ACTIES.map((a) => ({ client_id: KLANT, ...a })));
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => actieRijen(month).map(([id, campaign_name, conversions, conversions_value]) => ({
    client_id: KLANT, month, campaign_id: campaign_name, campaign_name, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions, conversions_value, all_conversions: conversions,
  }))));
  const camp = (campaign_name: string, campaign_type: string, bidding_strategy: string, extra: Record<string, unknown> = {}) => ({
    client_id: KLANT, campaign_id: campaign_name, campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 500,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2025-01-01 00:00:00", experiment_type: "BASE", updated_at: o.stand ?? VERS, ...extra,
  });
  sb.seed("ads_campaign_metadata", [
    // Beperkt, maar Google gaf als reden alleen UNKNOWN.
    camp(S1, "SEARCH", "MANUAL_CPC", { primary_status: "LIMITED", primary_status_reasons: "UNKNOWN" }),
    camp(S2, "SEARCH", "MAXIMIZE_CONVERSIONS"),
    camp(SH, "SHOPPING", "TARGET_SPEND", { shopping_merchant_id: "555", shopping_priority: 0 }),
    camp(EXP, "SEARCH", "MANUAL_CPC", { serving_status: "ENDED", experiment_type: "EXPERIMENT" }),
    camp(RMA, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS", { start_date_time: "2026-09-01 00:00:00", ...(o.rmVerouderd ? { updated_at: GISTEREN } : {}) }),
    // Gestart NA het venster (8 december), zonder kosten in november.
    camp(RMB, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS", { start_date_time: "2026-12-08 00:00:00", primary_status: "LEARNING", primary_status_reasons: "BIDDING_STRATEGY_LEARNING" }),
  ]);
  const hist: Record<string, unknown>[] = [];
  for (const month of MAANDEN.slice(12)) {
    const r = actieRijen(month);
    for (const c of campagnes) {
      const k = kosten(c, month, o);
      if (!(k > 0)) continue;
      const rc = r.filter((x) => x[1] === c);
      hist.push({ client_id: KLANT, month, campaign_id: c, campaign_name: c, campaign_type: c === SH ? "SHOPPING" : c === RMA ? "DEMAND_GEN" : "SEARCH", cost: k, conversions: rc.reduce((s, x) => s + x[2], 0), conversions_value: rc.reduce((s, x) => s + x[3], 0) });
    }
  }
  if (o.oudeRm) for (const month of MAANDEN.slice(12, 21)) hist.push({ client_id: KLANT, month, campaign_id: "Remarketing Oud", campaign_name: "Remarketing Oud", campaign_type: "DEMAND_GEN", cost: 900, conversions: 10, conversions_value: 0 });
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_campaign_impression_share", [[S1, 0.7], [S2, 0.5]].map(([campaign_name, search_budget_lost_is]) => ({ client_id: KLANT, month: NOV, campaign_name, search_budget_lost_is, search_rank_lost_is: 0.1, daily_budget: 100 })));
  // Zoekwoorden met verkeer in november: 10 in één groep van S1, 5 in de groep van S2, en 4 van het afgelopen experiment.
  sb.seed("ads_keyword_performance_monthly", [
    ...Array.from({ length: 10 }, (_, i) => ({ keyword_text: `fauteuil ${i}`, campaign_name: S1, ad_group_name: "Fauteuils A" })),
    ...Array.from({ length: 5 }, (_, i) => ({ keyword_text: `bank ${i}`, campaign_name: S2, ad_group_name: "Banken" })),
    ...Array.from({ length: 4 }, (_, i) => ({ keyword_text: `proef ${i}`, campaign_name: EXP, ad_group_name: "Proef" })),
  ].map((k, i) => ({ id: i + 1, client_id: KLANT, month: NOV, match_type: "PHRASE", impressions: 100, clicks: 5, cost: 50, conversions: 0, quality_score: 7, ...k })));
  // De inventaris: 3 groepen met elk 40 actieve zoekwoorden (vooral zonder verkeer), plus 20 van het experiment.
  sb.seed("ads_keyword_inventaris", [
    ...Array.from({ length: 120 }, (_, i) => ({ campaign_name: i < 80 ? S1 : S2, ad_group_id: `g${Math.floor(i / 40)}`, keyword_id: `k${i}` })),
    ...Array.from({ length: 20 }, (_, i) => ({ campaign_name: EXP, ad_group_id: "gx", keyword_id: `x${i}` })),
  ].map((k) => ({ client_id: KLANT, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", match_type: "PHRASE", quality_score: 7, ...k })));
  sb.seed("ads_search_terms_monthly", [{ id: 1, client_id: KLANT, month: NOV, search_term: "fauteuil kopen", campaign_name: S1, clicks: 50, cost: 500, conversions: 2, conversions_value: 0 }]);
  sb.seed("ads_product_performance_monthly", Array.from({ length: 10 }, (_, i) => ({ id: i + 1, client_id: KLANT, month: NOV, campaign_name: SH, campaign_type: "SHOPPING", product_id: `p${i}`, product_title: `Stoel ${i}`, cost: 200, conversions: 0, roas: 0 })));
  // Doelgroepen op Remarketing A: twee lijsten (een zonder naam), samen 40% van de kosten van de campagne.
  sb.seed("ads_audience_performance_monthly", ["2026-09-01", "2026-10-01", NOV].flatMap((month) => [
    { audience_name: "Bezoekers 30d", cost: 300 }, { audience_name: null, cost: 60 },
  ].map((a, i) => ({ id: `${month}-${i}`, client_id: KLANT, month, campaign_name: RMA, audience_type: "REMARKETING", conversions: 0, ...a }))));
  sb.seed("ads_video_placements", [
    { id: 1, client_id: KLANT, month: NOV, campaign_name: RMA, placement: "weerapp.example", display_name: "weerapp.example", cost: 120, conversions: 0 },
  ]);
  sb.seed("ads_geo_performance_monthly", [{ client_id: KLANT, month: NOV, country_code: "US", cost: 19900 }]);
  // Regio's in november: één regio met veel kosten en geen conversie.
  sb.seed("ads_region_monthly", [
    { client_id: KLANT, month: NOV, region_name: "Noordstaat", country_code: "US", cost: 2500, conversions: 0 },
    { client_id: KLANT, month: NOV, region_name: "Zuidstaat", country_code: "US", cost: 15000, conversions: 40 },
  ]);
  sb.seed("ads_device_performance_monthly", [
    { client_id: KLANT, month: NOV, level: "account", device: "MOBILE", cost: 11000, conversions: 30 },
    { client_id: KLANT, month: NOV, level: "account", device: "DESKTOP", cost: 6400, conversions: 16 },
    { client_id: KLANT, month: NOV, level: "account", device: "TABLET", cost: 2500, conversions: 0 },
  ]);
}

async function run(o: Opties = {}) {
  const sb = new FakeSupabase();
  zaai(sb, o);
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij };
}

const meta = (campaignId: string, type = "DEMAND_GEN"): CampaignMetadata => ({
  campaignId, campaignName: campaignId, campaignType: type, biddingStrategy: "MAXIMIZE_CONVERSIONS", biddingStrategyTarget: 0, biedDoelBron: "geen",
  biedDoelSoort: null, portfolioStrategie: null, budgetAmount: 10, budgetType: "STANDARD", servingStatus: "SERVING", primaireStatus: "ELIGIBLE", primaireStatusRedenen: [],
} as unknown as CampaignMetadata);

async function main() {
  console.log("1. Metadata: een campagne die tussen twee syncs pauzeert");
  // Jury: "ads_campaign_metadata houdt gepauzeerde campagnes vast als SERVING ... orchestrator.ts:1322-1324 doet alleen een
  // upsert, er wordt niets opgeruimd."
  check("nietTeruggekomen: alleen wat er stond en niet terugkwam", JSON.stringify(nietTeruggekomen([{ campaign_id: "a" }, { campaign_id: "b" }, { campaign_id: "c", serving_status: NIET_INGESCHAKELD }], ["a"])) === JSON.stringify(["b"]));
  const sync = new FakeSupabase({ upsertOpSleutel: true });
  // Nacht 1: A en B ingeschakeld. Nacht 2: B gepauzeerd, de vraag (alleen ENABLED) geeft alleen A.
  for (const nacht of [["A", "B"], ["A"]]) {
    await upsertBatch(sync as never, "ads_campaign_metadata", nacht.map((id) => campagneMetaRij(meta(id), KLANT)), "client_id,campaign_id");
    await markeerNietTeruggekomen(sync as never, KLANT, nacht);
  }
  const rijB = (sync.tables.ads_campaign_metadata ?? []).find((r) => r.campaign_id === "B");
  check("na de tweede nacht staat B niet meer als SERVING, maar gemarkeerd", rijB?.serving_status === NIET_INGESCHAKELD && rijB?.primary_status === NIET_INGESCHAKELD, JSON.stringify(rijB));
  check("het type van B blijft staan (de maandanalyse gebruikt het nog)", rijB?.campaign_type === "DEMAND_GEN");
  // Komt B terug, dan overschrijft de upsert de markering.
  await upsertBatch(sync as never, "ads_campaign_metadata", ["A", "B"].map((id) => campagneMetaRij(meta(id), KLANT)), "client_id,campaign_id");
  await markeerNietTeruggekomen(sync as never, KLANT, ["A", "B"]);
  check("komt B terug, dan staat hij weer als SERVING", (sync.tables.ads_campaign_metadata ?? []).find((r) => r.campaign_id === "B")?.serving_status === "SERVING");
  const vers = verseMetadata([{ updated_at: VERS, serving_status: "SERVING" }, { updated_at: GISTEREN, serving_status: "SERVING" }, { updated_at: VERS, serving_status: NIET_INGESCHAKELD }]);
  check("verseMetadata: een rij van de nacht ervoor en een gemarkeerde rij zijn verouderd", vers.vers.length === 1 && vers.verouderd.length === 2);
  const orch = readFileSync("lib/sync/orchestrator.ts", "utf8");
  const blok = orch.slice(orch.indexOf('syncDataset("ads_campaign_metadata"'), orch.indexOf('syncDataset("ads_campaign_metadata"') + 1500);
  check("de sync markeert na de upsert van de metadata", blok.includes("markeerNietTeruggekomen(") && blok.indexOf("schrijfMetTerugval(") < blok.indexOf("markeerNietTeruggekomen("));

  const verouderd = await run({ rmVerouderd: true });
  // Review 17 december 2026, punt 1: de gepauzeerde campagne had kosten in het venster en hoort in het OORDEEL over het
  // venster (#34-#37); alleen het advies over haar vervalt. Tot deze reparatie gaf #34 "Geen remarketingcampagne die in
  // november al bestond", terwijl ze in november kosten maakte zonder conversie.
  const v34 = verouderd.rij(34);
  // Sinds de derde ronde (17 december 2026) toetst #34 ook over drie maanden: 900 per maand sinds september met 0
  // conversies is daar bewijs (Onvoldoende). Het punt van deze check blijft: de gepauzeerde campagne zit in het oordeel.
  check("audit: de gepauzeerde remarketing met kosten in het venster blijft in het oordeel van #34", v34.score === "Onvoldoende" && v34.comments.includes(RMA) && v34.comments.includes("US$2.700 kosten en 0 conversies") && !v34.comments.includes("Geen remarketingcampagne die"), `${v34.score}: ${v34.comments}`);
  check("audit: #34 zegt dat hij niet meer aan staat en geeft geen advies over hem", v34.comments.includes(`Inmiddels niet meer ingeschakeld (stand bij de laatste sync, vandaag): ${RMA}.`) && !v34.comments.includes("volg ze") && !v34.comments.includes("Toets doelgroepen"), v34.comments);
  check("audit: #35, #36 en #37 oordelen ook over hem (geen Niet beoordeeld/N.v.t. op 'bestond niet')", [35, 36, 37].every((id) => !verouderd.rij(id).comments.includes("die in november 2026 al bestond")) && verouderd.rij(37).score === verouderd.rij(34).score && verouderd.rij(35).comments.includes("op 1 remarketingcampagne(s)") && verouderd.rij(36).score !== "Niet van toepassing",
    [35, 36, 37].map((id) => `${id} ${verouderd.rij(id).score}: ${verouderd.rij(id).comments}`).join(" || "));
  check("audit: #40 telt hem niet als ingeschakeld en zegt dat", verouderd.rij(40).comments.includes("1 campagne(s) uit eerdere syncs zijn niet meer ingeschakeld") && verouderd.rij(40).comments.includes("bij de laatste sync (vandaag)"), verouderd.rij(40).comments);
  // Sinds de derde ronde van 17 december 2026 noemt #42 de campagne waarop de plaatsingen in het venster liepen, met de stand
  // van nu erbij: hij telt dus niet als actief.
  check("audit: #42 (contentuitsluitingen, de stand van nu) telt hem niet als actief", !verouderd.rij(42).comments.includes(RMA) || verouderd.rij(42).comments.includes(`${RMA} (staat nu niet meer aan)`), verouderd.rij(42).comments);
  // Boven de bewijsdrempel: #34 en #37 blijven Onvoldoende over november, maar zonder bedrag in de top 5 en zonder advies.
  const verouderdDuur = await run({ rmVerouderd: true, rmKosten: 3000 });
  check("audit: gepauzeerd en boven de drempel: #34 Onvoldoende over het venster, geen bedrag, geen advies om te stoppen", verouderdDuur.rij(34).score === "Onvoldoende" && verouderdDuur.rij(34).geldwaarde == null && verouderdDuur.rij(34).comments.includes("Ze staan inmiddels niet meer aan"), `${verouderdDuur.rij(34).score} ${verouderdDuur.rij(34).geldwaarde}: ${verouderdDuur.rij(34).comments}`);
  check("audit: gepauzeerd en boven de drempel: #37 Onvoldoende zonder strategieadvies", verouderdDuur.rij(37).score === "Onvoldoende" && !verouderdDuur.rij(37).comments.includes("campagnespecifiek") && verouderdDuur.rij(37).comments.includes("geen strategieadvies meer"), verouderdDuur.rij(37).comments);
  // De historiebreuk blijft: de oude remarketing tegen de (nu gepauzeerde) opvolger.
  const breuk = await run({ rmVerouderd: true, oudeRm: true });
  check("audit: #34 houdt de historiebreuk als de opvolger inmiddels gepauzeerd is", breuk.rij(34).comments.includes(`Bij de overstap van Remarketing Oud naar ${RMA} viel het resultaat weg`), breuk.rij(34).comments);
  // Review punt 4: de kosten van de gepauzeerde campagne (Conversies maximaliseren) tellen in #9 bij "op conversies".
  check("audit: #9 telt de vensterkosten van de gepauzeerde campagne met haar strategie", verouderd.rij(9).comments.includes("biedt 30% van de kosten in november 2026") && !verouderd.rij(9).comments.includes("niet meer ingeschakeld"), verouderd.rij(9).comments);
  check("audit: #51 telt hem niet als lopend", verouderd.rij(51).comments.includes("op de 4 lopende campagnes"), verouderd.rij(51).comments);

  const { rij } = await run();
  console.log("2. Het venster: alleen campagnes met kosten in het venster of gestart uiterlijk op de laatste dag");
  // Jury: "Remarketing #3 startte op 2026-12-08, maar staat in #34 bij '2 campagnes ... 0 conversies in november'".
  check("#34 telt alleen Remarketing A, niet de campagne die in december startte", rij(34).comments.includes(`1 remarketing campagne(s) actief: ${RMA}.`), rij(34).comments);
  check("#34 noemt de campagne van na het venster apart", rij(34).comments.includes(`Gestart na november 2026`) && rij(34).comments.includes(`${RMB} (Demand Gen, start 2026-12-08)`), rij(34).comments);
  // Jury: "#36 noemt '2 Video/Demand Gen-campagne(s)' terwijl alle plaatsingen van #2 zijn. Oorzaak: gedekt.length."
  check("#36 telt de campagnes MET plaatsingscijfers", rij(36).comments.includes("op 1 Video/Demand Gen-campagne(s)"), rij(36).comments);
  check("#35 telt de campagnes MET doelgroepdata", rij(35).comments.includes("op 1 remarketingcampagne(s)"), rij(35).comments);

  console.log("3. #12: de verkoop-ROAS beoordeeld tegen het account, met het aantal verkopen als voorbehoud");
  // Jury: "#12 zegt dat de verkopen 'apart binnenkomen'. Dat klopt niet ... rendementOnbekend en zonderRoas maken het oordeel stom."
  const r12 = rij(12).comments;
  check("#12 zegt niet dat de verkopen apart binnenkomen", !r12.includes("apart binnenkomen") && !r12.includes("telt hier niet mee"), r12);
  check("#12 beoordeelt op de verkopen, niet op de CPA per lead", r12.includes("Beoordeeld op de verkopen, niet op de CPA per lead") && /tegen die van het account \(1,3\d×\)/.test(r12), r12);
  // Review 17 december 2026, punt 2: een ROAS van 1 is geen break-even (inkoop en marge zitten er niet in); de tekst vraagt naar de marge.
  check("#12 noemt de campagne boven het account een kandidaat, als de marge het draagt", r12.includes(`kandidaat voor meer budget, als de marge het draagt: ${S2}.`), r12);
  check("#12 noemt de campagne onder het account geen kandidaat voor meer budget", r12.includes(`niet ver: geen extra budget op de gok: ${S1}.`), r12);
  check("#12 noemt ROAS 1 geen break-even en vraagt naar de brutomarge", !r12.includes("break-even (ROAS 1)") && !r12.includes("boven break-even") && r12.includes("welke brutomarge geldt"), r12);
  check("#12 zet het aantal verkopen erbij als voorbehoud", r12.includes("10 verkopen") && r12.includes("Voorbehoud: 30 verkopen in 5 maand(en)"), r12);
  check("#12 geeft geen 'bewezen verlies'", !r12.includes("bewezen verlies"), r12);

  console.log("4. #50 gesplitst: meting tegen rendement; een stijgende kost per lead is geen Onvoldoende");
  // Jury: "#50 geeft Onvoldoende op een stijgende kost per lead ... het deel 'verdient het account zijn kosten terug' krijgt geen oordeel."
  check("#50: een stijgende CPA alleen is Voldoende, geen Onvoldoende", rij(50).score === "Voldoende", `${rij(50).score}: ${rij(50).comments}`);
  // Jury 17 december 2026 (tweede ronde): nooit "geen meetfout" zonder toets; wel wat er niet gevonden is.
  check("#50 zegt wat er niet gevonden is (geen 'geen meetfout') en noemt het rendement", !rij(50).comments.includes("geen meetfout") && rij(50).comments.includes("geen conversieactie gevonden die stopt") && rij(50).comments.includes("Rendement: de geregistreerde waarde dekt de advertentiekosten"), rij(50).comments);
  check("#50 zegt niet dat de waarde 'de kosten' dekt zonder de marge", !rij(50).comments.includes("dekt de kosten,") && rij(50).comments.includes("hangt van de marge af") && rij(50).comments.includes("welke brutomarge geldt"), rij(50).comments);
  // Jury: "#27 hangt eraan."
  check("#27 zegt niet dat de meetcontrole faalt", !rij(27).comments.includes("faalt") && !rij(27).comments.includes("meetfout"), rij(27).comments);
  const geld = (n: number) => `$${Math.round(n)}`;
  const stijgt = meetcontrole(MAANDEN.map((month, i) => ({ month, cost: i >= 21 ? 2000 : 1000, conversions: 10, conversions_value: 0 })), NOV, false, geld);
  check("meetcontrole: alleen een stijgende CPA geeft Voldoende en geen meetfout", stijgt.score === "Voldoende" && !stijgt.metingFout, `${stijgt.score}: ${stijgt.comments}`);

  console.log("5. #37 en #34: hetzelfde feit, hetzelfde oordeel, en advies dat bij Demand Gen past");
  // Jury: "'een micro-actie als secundair doel': secundaire acties sturen het bieden niet. 'een strategie op bereik': voor
  // Demand Gen bestaat die niet. #34 geeft op exact hetzelfde feit 'Voldoende'."
  check("#37 adviseert geen secundair doel en geen bereikstrategie voor Demand Gen", !rij(37).comments.includes("als secundair doel") && !rij(37).comments.includes("of een strategie op bereik") && rij(37).comments.includes("campagnespecifiek"), rij(37).comments);
  // Onder de drempel ook over drie maanden (derde ronde): september en oktober goedkoop.
  const goedkoop = await run({ rmEerder: 50 });
  check("onder de bewijsdrempel: #34 en #37 hetzelfde oordeel (Voldoende)", goedkoop.rij(34).score === "Voldoende" && goedkoop.rij(37).score === "Voldoende", `${goedkoop.rij(34).score} / ${goedkoop.rij(37).score}`);
  check("over drie maanden boven de drempel: #34 en #37 hetzelfde oordeel (Onvoldoende)", rij(34).score === "Onvoldoende" && rij(37).score === "Onvoldoende", `${rij(34).score} / ${rij(37).score}`);
  const duur = await run({ rmKosten: 3000 });
  check("boven de bewijsdrempel: #34 en #37 allebei Onvoldoende", duur.rij(34).score === "Onvoldoende" && duur.rij(37).score === "Onvoldoende", `${duur.rij(34).score} / ${duur.rij(37).score}: ${duur.rij(34).comments}`);

  console.log("6. #14: zoekwoorden zonder verkeer opschonen, niet opsplitsen; experimenten tellen niet mee");
  // Jury: "#14 adviseert 'opsplitsen' op [duizenden] zoekwoorden in de inventaris, waarvan maar [een fractie] verkeer had ...
  // De [telling] telt ook zoekwoorden van beëindigde experimenten mee."
  const r14 = rij(14).comments;
  check("#14 adviseert niet opsplitsen", !/opsplitsen\.|overweeg opsplitsen/i.test(r14) && r14.includes("Schoon op"), r14);
  check("#14 telt de zoekwoorden van het experiment niet mee", r14.startsWith("120 actieve zoekwoorden") && r14.includes("20 zoekwoord(en) van experimenten en beëindigde campagnes tellen niet mee"), r14);
  check("#14 meet de segmentatie op de zoekwoorden met verkeer", r14.includes("Met verkeer in november 2026: 15 zoekwoorden") && r14.includes("gem. 8 per advertentiegroep met verkeer"), r14);

  console.log("7. #9: conversiekwaliteit");
  // Jury: "De grootste primaire conversie is [een chatgebeurtenis die bij het begin van een gesprek afgaat] ... #9 zegt 'de
  // biedingen sturen op leads'. In november stuurt maar [een klein deel] van de kosten op conversies."
  check("isBeginSignaal herkent een chat die begint, niet een verstuurd formulier", isBeginSignaal({ name: "Chat", ga4EventName: "chat_conversation_started" }) && !isBeginSignaal({ name: "Contactformulier verstuurd", ga4EventName: "generate_lead" }));
  const r9 = rij(9);
  check("#9 noemt de chat een begin-signaal, met zijn aandeel, en is Onvoldoende", r9.score === "Onvoldoende" && r9.comments.includes("meet het begin van een gesprek of formulier, niet een lead") && r9.comments.includes("(65%)"), `${r9.score}: ${r9.comments}`);
  check("#9 zegt welk deel van de kosten op conversies biedt", r9.comments.includes("biedt 30% van de kosten in november 2026") && r9.comments.includes("handmatige CPC 60%"), r9.comments);
  check("#9 zegt niet meer 'de biedingen sturen op leads' als feit over alles", !r9.comments.includes("de biedingen sturen op leads"), r9.comments);
  check("#9 stelt de dubbeltelling als vraag", r9.comments.includes("Vraag aan de klant") && r9.comments.includes("'Belverzoek'") && r9.comments.includes("'Telefoonverkoop'"), r9.comments);

  console.log("8. Kleinere punten");
  // Jury: "#51 slaat UNKNOWN stil over ... #51 vermeldt ook niet dat het de stand van vandaag geeft."
  const r51 = rij(51).comments;
  check("#51 meldt beperkt zonder leesbare reden", r51.includes("de reden is niet leesbaar") && r51.includes(S1), r51);
  check("#51 koppelt dat aan het budgetverlies uit het venster", r51.includes(`${S1} 70%`), r51);
  check("#51 zegt dat het de stand van vandaag is", r51.startsWith("Stand bij de laatste sync (vandaag), niet over november 2026"), r51);
  // Review punt 5: de datum van de laatste sync, niet vast "vandaag".
  const oud = await run({ stand: "2026-12-10T08:17:00Z" });
  check("#51 en #40 noemen de datum van de laatste sync als die niet vandaag was", oud.rij(51).comments.startsWith("Stand bij de laatste sync (10 december 2026)") && oud.rij(40).comments.includes("bij de laatste sync (10 december 2026)") && !oud.rij(40).comments.includes("vandaag"), `${oud.rij(51).comments} || ${oud.rij(40).comments}`);
  // Review punt 6: geen implementatiedetail in de klanttekst.
  check("#40 noemt geen synchronisatiedetail", !rij(40).comments.includes("gesynchroniseerd"), rij(40).comments);
  // Jury: "#35 trekt een conclusie op 38% dekking ... Een lege lijstnaam verschijnt als 'REMARKETING'."
  // De derde ronde (17 december 2026) zwakte dit af tot "geen Goed"; de review van die ronde (punt 2) zette het terug: de
  // namen staan in de tekst, maar onder 80% dekking is er geen oordeel.
  check("#35 trekt geen conclusie onder 80% dekking", rij(35).score === "Niet beoordeeld" && rij(35).comments.includes("De lijsten dekken 40%"), `${rij(35).score}: ${rij(35).comments}`);
  check("#35 noemt een lijst zonder naam niet naar zijn type", rij(35).comments.includes("lijst zonder naam (type remarketing)") && !rij(35).comments.includes("REMARKETING ("), rij(35).comments);
  // Jury: "Device, uurschema, regio ... De tabellen zijn gevuld, maar [nergens gelezen]."
  check("#43 noemt de regio zonder conversie", rij(43).comments.includes("Noordstaat (US)") && rij(43).score === "Voldoende", `${rij(43).score}: ${rij(43).comments}`);
  check("#11 noemt de cijfers per apparaat", rij(11).comments.includes("Per apparaat in november 2026") && rij(11).comments.includes("tablet"), rij(11).comments);
  // PMax-teksten: "Geen PMax campagnes in dit account" terwijl er gepauzeerde PMax kunnen zijn.
  check("#21 zegt 'geen ingeschakelde PMax-campagnes', niet 'geen in dit account'", rij(21).comments.includes("Geen ingeschakelde PMax-campagnes"), rij(21).comments);

  console.log("9. Review van 17 december 2026: één regel en één markering, gepagineerd markeren");
  // Punt 3: dezelfde regel (zes uur ouder dan de nieuwste rij) stond in de sync-module en in de actiepoort, met twee markeringen.
  const ap = readFileSync("lib/analysis/actiepoort.ts", "utf8");
  check("de actiepoort gebruikt verseMetadata en kent geen eigen markering of zes-uursregel", ap.includes("verseMetadata(") && !ap.includes("NIET_MEER_ENABLED") && !/6 \* 3_600_000/.test(ap), "");
  const gemarkeerdDoorSync = markeerVerouderdeMeta([
    { campaign_name: "A", serving_status: "SERVING", bidding_strategy_system_status: "ELIGIBLE", updated_at: VERS },
    { campaign_name: "B", serving_status: NIET_INGESCHAKELD, primary_status: NIET_INGESCHAKELD, bidding_strategy_system_status: "MISCONFIGURED_CONVERSION_TYPES", updated_at: VERS },
  ]);
  const b = gemarkeerdDoorSync.find((r) => r.campaign_name === "B")!;
  check("markeerVerouderdeMeta: een rij die de sync markeerde, telt als verouderd (biedstatus niet gemeten), ook met een verse updated_at", b.serving_status === NIET_INGESCHAKELD && b.bidding_strategy_system_status === null, JSON.stringify(b));
  const wk = readFileSync("app/api/analysis/weekly/route.ts", "utf8");
  check("de weekanalyse markeert verouderde metadata op dezelfde manier", wk.includes("markeerVerouderdeMeta(campaignMetaRuw.data"), "");
  // Punt 9: markeren las zonder paginering (PostgREST geeft er hoogstens 1.000) en zette alle id's in één .in().
  const veel = Array.from({ length: 1205 }, (_, i) => ({ campaign_id: `c${String(i).padStart(4, "0")}`, serving_status: "SERVING", primary_status: "ELIGIBLE" }));
  const inGroottes: number[] = [];
  const gemarkeerdeIds = new Set<string>();
  const nepDb = {
    from: () => ({
      select: () => ({
        eq: () => {
          const alle = [...veel];
          const begrensd = { data: alle.slice(0, 1000), error: null };
          return {
            then: (ok: (v: unknown) => unknown) => Promise.resolve(begrensd).then(ok),
            order: () => ({ range: (van: number, tot: number) => Promise.resolve({ data: alle.slice(van, Math.min(tot + 1, van + 1000)), error: null }) }),
          };
        },
      }),
      update: () => ({ eq: () => ({ in: (_k: string, ids: string[]) => { inGroottes.push(ids.length); ids.forEach((id) => gemarkeerdeIds.add(id)); return Promise.resolve({ error: null }); } }) }),
    }),
  };
  const res = await markeerNietTeruggekomen(nepDb as never, KLANT, ["c0000"]);
  check("markeerNietTeruggekomen leest gepagineerd: ook de rijen na de eerste 1.000 worden gemarkeerd", res.fout === null && gemarkeerdeIds.size === 1204 && gemarkeerdeIds.has("c1204"), `${res.gemarkeerd} ${res.fout} ${gemarkeerdeIds.size}`);
  check("markeerNietTeruggekomen zet de id's in stukken in de update", inGroottes.length > 1 && Math.max(...inGroottes) <= 200, JSON.stringify(inGroottes));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
