// De meting in de Second Opinion na de drie eindoordelen van 17 december 2026 (gemiddeld 5,2). Planpunten 2, 3 en 7: wat als
// conversie telt, de meetbreuk (#50) echt toetsen, en GA4 en dubbele aankooptags (#44). Geen netwerk, geen database
// (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__meting_1217_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// - Een GA4-paginabezoek met een paar cent waarde werd een "aankoop" (conversiemix: "heeft een waarde, dus aankoop"): twee
//   derde van de aankopen waren paginabezoeken en elke CPA was drie keer te laag.
// - #50 zei "geen meetbreuk" of "geen meetfout" zonder het te toetsen: een geïmporteerde belactie zakte met ruim een derde
//   in de maand dat de GA4-belactie uit de kolom ging; een begin-checkout-actie telde twee maanden met een flinke waarde mee
//   en bleef onder de drempel van 5%; een paginabezoek ging na het venster op secundair (de kolom zakt daarna met twee derde);
//   en een ROAS die jaar op jaar met 30% daalde, kreeg "Goed".
// - #44 noemde een GA4-aankoopactie "zonder conversies" terwijl hij elke maand als secundaire actie telde, en zag twee
//   aankooptags die op dezelfde milliseconde vuurden niet.
//
// Alle namen, bedragen en accounts hieronder zijn VERZONNEN. Elk blok faalt op de code van vóór deze reparatie (5ae3399).

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { meetcontrole } from "./meetcontrole";
import {
  type ActieInfo,
  type ActieMaandRij,
  dubbeleAankooptags,
  mixTekst,
  mixVan,
  overgangNaarFracties,
  perActieAnalyse,
  soortKaart,
  waardeIsBetekenisvol,
} from "./conversiemix";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const NOV = "2026-11-01";
/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});
const geld = (x: number) => `$${Math.round(x).toLocaleString("nl-NL")}`;

const actie = (id: string, name: string, category: string, type: string, inKolom: boolean, extra: Partial<ActieInfo> = {}): ActieInfo => ({
  id, name, category, status: "ENABLED", type, primaryForGoal: inKolom, includeInConversionsMetric: inKolom, ga4EventName: null, ...extra,
});
const rij = (month: string, id: string, conversions: number, conversions_value: number, all_conversions = conversions): ActieMaandRij => ({
  month, campaign_name: "PMax | Alles", conversion_action_id: id, conversion_action_name: id, conversions, conversions_value, all_conversions,
});
/** Accountcijfers per maand als de som van de rijen per actie, met vaste kosten. */
const accountUit = (rijen: readonly ActieMaandRij[], kosten: (m: string) => number) => MAANDEN.map((month) => {
  const r = rijen.filter((x) => x.month === month);
  return { month, cost: kosten(month), conversions: r.reduce((s, x) => s + Number(x.conversions), 0), conversions_value: r.reduce((s, x) => s + Number(x.conversions_value), 0) };
});

function blok1Soort() {
  console.log("1. Soort conversie op de waarde per conversie (planpunt 2)");
  // Een webshop: een GA4-winkelwagenpagina en een GA4-categoriepagina in de kolom (DEFAULT, een paar cent waarde), naast de
  // echte aankoopactie.
  const acties = [
    actie("w", "Winkel (web) winkelwagen_pagina", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "winkelwagen_pagina" }),
    actie("t", "Winkel (web) thermosflessen", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "thermosflessen" }),
    actie("a", "Webwinkel aankoop", "PURCHASE", "WEBPAGE", true),
  ];
  const rijen = [rij(NOV, "w", 380, 25), rij(NOV, "t", 120, 8), rij(NOV, "a", 300, 18000)];
  const mix = mixVan(rijen, acties, { maanden: (m) => m === NOV });
  check("winkelwagen- en categoriepagina met een paar cent waarde zijn micro, niet aankoop", !!mix && mixTekst(mix) === "300 aankoop, 500 micro", mix ? mixTekst(mix) : "geen mix");

  // Een oude aankoopactie in DEFAULT met een echte waarde per conversie blijft een aankoop (review 11 december 2026).
  const oud = [actie("o", "Bestelling afgerond (oude tag)", "DEFAULT", "WEBPAGE", true), actie("a", "Webwinkel aankoop", "PURCHASE", "WEBPAGE", true)];
  check("een DEFAULT-actie met een echte waarde per conversie blijft een aankoop", soortKaart(oud, [rij(NOV, "o", 50, 3000), rij(NOV, "a", 100, 6000)]).get("o") === "aankoop");
  check("een DEFAULT-actie met waarde onder 10% van de waarde per aankoop is geen aankoop", soortKaart(oud, [rij(NOV, "o", 50, 200), rij(NOV, "a", 100, 6000)]).get("o") !== "aankoop");
  // Een GA4-gebeurtenis voor een lead blijft geen micro.
  const lead = [actie("l", "Site (web) generate_lead", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "generate_lead" })];
  check("een GA4-leadgebeurtenis in DEFAULT is geen micro", soortKaart(lead, [rij(NOV, "l", 40, 0)]).get("l") === "overig");
  check("telwaarde (1 per conversie) is niet betekenisvol", !waardeIsBetekenisvol({ perConversie: 1, referentie: null }) && waardeIsBetekenisvol({ perConversie: 40, referentie: 60 }));
}

function blok2Niveausprong() {
  console.log("2. #50: een doorlopende actie die verspringt als een andere uit de kolom gaat (planpunt 3)");
  // Een meubelwinkel die telefonisch verkoopt: een geïmporteerde belactie (~70 per maand) zakt naar ~42 in de maand dat de
  // GA4-belactie uit de kolom gaat (die telt daarna als secundaire actie door). De kosten blijven gelijk.
  const acties = [
    actie("imp", "Belimport", "CONTACT", "UPLOAD_CLICKS", true),
    actie("ga4", "Bellen GA4", "PHONE_CALL_LEAD", "GOOGLE_ANALYTICS_4_CUSTOM", false, { ga4EventName: "phone_call" }),
    actie("vk", "Verkoopimport", "PURCHASE", "UPLOAD_CLICKS", true),
  ];
  const rijen: ActieMaandRij[] = [];
  for (const m of MAANDEN) {
    const voor = m < "2026-02-01";
    rijen.push(rij(m, "imp", voor ? 70.4 : 41.6, 0, voor ? 70.4 : 70.1));
    rijen.push(voor ? rij(m, "ga4", 35.2, 0) : rij(m, "ga4", 0, 0, 34.5));
    rijen.push(rij(m, "vk", 6, 30000));
  }
  const mc = meetcontrole(accountUit(rijen, () => 20000), NOV, true, geld, { acties, rijen });
  // Alle conversies van de belactie bleven vlak (70,4 naar 70,1): de sprong in de kolom is dan VOLLEDIG door de meting (jury 17
  // december 2026, derde ronde; hier stond "deels").
  check("#50 noemt de belactie die mee versprong, met 'volledig door de meting' (alle conversies bleven vlak)", mc.comments.includes("'Belimport' telde rond februari 2026") && mc.comments.includes("volledig door de meting") && mc.comments.includes("'Bellen GA4'"), mc.comments);
  check("#50 zegt nergens 'geen meetfout'", !mc.comments.includes("geen meetfout"), mc.comments);
  check("#50 noemt de alle conversies van de belactie (die bleven gelijk)", mc.comments.includes("alle conversies van die actie, ook buiten de kolom: 70,4 naar 70,1"), mc.comments);
  check("#50 is niet Goed", mc.score !== "Goed", mc.score);
  // Met kosten die evenveel dalen is het geen meting: geen sprong.
  const budget = meetcontrole(accountUit(rijen, (m) => (m < "2026-02-01" ? 20000 : 11800)), NOV, true, geld, { acties, rijen });
  // Zakken ook alle conversies van de belactie (ook buiten de kolom) even hard, dan is het de vraag, niet de meting.
  const vraag = rijen.map((r) => (r.conversion_action_id === "imp" && r.month >= "2026-02-01" ? { ...r, all_conversions: 41.6 } : r));
  check("zakken ook de alle conversies mee, dan is het geen sprong door de meting", !(meetcontrole(accountUit(vraag, () => 20000), NOV, true, geld, { acties, rijen: vraag }).niveausprongen ?? []).length);
  check("dalen de kosten even hard, dan is het geen sprong door de meting", !(budget.niveausprongen ?? []).length, JSON.stringify(budget.niveausprongen));
}

function blok3MicroEnFracties() {
  console.log("3. #50: een begin-checkout-actie onder 5% telt mee; de overgang naar fracties (planpunt 3)");
  // Een tuinwinkel: de aankooptag telt hele aankopen tot en met maart 2026, daarna fracties (een ander attributiemodel). Een
  // begin-checkout-actie telde in februari en maart in de kolom mee, met een flinke waarde, en staat nu op secundair.
  const acties = [
    actie("gtm", "Aankoop tag", "PURCHASE", "WEBPAGE", true),
    actie("bc", "Afrekenen gestart", "BEGIN_CHECKOUT", "WEBPAGE", false),
  ];
  const rijen: ActieMaandRij[] = [];
  for (const m of MAANDEN) {
    rijen.push(rij(m, "gtm", m < "2026-04-01" ? 100 : 100.4, 150000));
    if (m === "2026-02-01") rijen.push(rij(m, "bc", 15, 20000));
    else if (m === "2026-03-01") rijen.push(rij(m, "bc", 12, 30000));
    else rijen.push(rij(m, "bc", 0, 0, 40));
  }
  const mc = meetcontrole(accountUit(rijen, () => 20000), NOV, true, geld, { acties, rijen });
  check("#50 is niet Goed bij een micro-actie met waarde in de kolom", mc.score !== "Goed", `${mc.score}: ${mc.comments}`);
  check("#50 noemt februari en maart 2026 met de waarde", mc.comments.includes("'Afrekenen gestart' (februari 2026: 15, $20.000 waarde; maart 2026: 12, $30.000 waarde)"), mc.comments);
  check("#50 noemt de ROAS zonder die waarde", /Zonder die waarde was de ROAS over dec 2025 t\/m nov 2026 7,50× in plaats van 7,71×/.test(mc.comments), mc.comments);
  check("de kopregel noemt de micro-waarde en de ROAS zonder", (mc.kopregel ?? "").includes("waarde van micro-acties in de kolom: 'Afrekenen gestart'; zonder die waarde 7,50×"), String(mc.kopregel));
  const pa = perActieAnalyse(rijen, acties, NOV);
  check("overgangNaarFracties vindt april 2026", overgangNaarFracties(pa!)?.maand === "2026-04-01", JSON.stringify(overgangNaarFracties(pa!)));
  check("#50 en de kopregel noemen de overgang naar fracties als voorbehoud", mc.comments.includes("sinds april 2026 telt 'Aankoop tag' in delen van conversies") && (mc.kopregel ?? "").includes("in delen van conversies"), `${mc.comments} || ${mc.kopregel}`);
}

function blok4KolomUitEnJaar() {
  console.log("4. #50: een paginabezoek dat na het venster op secundair ging; de ROAS jaar op jaar (planpunt 3)");
  // Een webshop: een winkelwagenpagina telde het hele venster in de kolom (twee derde van de telling) en staat nu op
  // secundair. De ROAS zakt van 4,5 naar 3,0 jaar op jaar.
  const acties = [
    actie("cart", "Winkel (web) winkelwagen_pagina", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", false, { ga4EventName: "winkelwagen_pagina" }),
    actie("a", "Webwinkel aankoop", "PURCHASE", "WEBPAGE", true),
  ];
  const rijen: ActieMaandRij[] = [];
  for (const m of MAANDEN) {
    rijen.push(rij(m, "cart", 400, 2));
    rijen.push(rij(m, "a", 200.5, m < "2025-12-01" ? 9000 : 6000));
  }
  const mc = meetcontrole(accountUit(rijen, () => 2000), NOV, true, geld, { acties, rijen });
  check("#50 noemt de breuk na het venster (december)", mc.comments.includes("Meetbreuk na november 2026") && mc.comments.includes("Vanaf december 2026 telt de kolom hem niet meer"), mc.comments);
  check("#50 noemt de daling van de ROAS jaar op jaar", mc.comments.includes("De ROAS daalde jaar op jaar van 4,50× naar 3,00×"), mc.comments);
  check("#50 is niet Goed", mc.score !== "Goed", mc.score);
  check("de kopregel geeft de CPA per aankoop, niet per paginabezoek, ook voor vorig jaar", (mc.kopregel ?? "").includes("CPA $10 per aankoop") && (mc.kopregel ?? "").includes("Jaar daarvoor: ROAS 4,50×, CPA $10 per aankoop"), String(mc.kopregel));
  check("#50 rekent geen 'ROAS zonder' als de micro-waarde verwaarloosbaar is", !mc.comments.includes("Zonder die waarde"), mc.comments);
}

function blok5Dubbel() {
  console.log("5. Dubbele aankooptags (planpunt 7)");
  const a = actie("1", "Aankoop GTM", "PURCHASE", "WEBPAGE", true, { laatsteVerzoekOp: "2026-11-28 08:14:07.101204" });
  const b = actie("2", "Tag Manager aankoop", "PURCHASE", "WEBPAGE", false, { laatsteVerzoekOp: "2026-11-28 08:14:07.101877" });
  const c = actie("3", "Oude aankoop", "PURCHASE", "WEBPAGE", true, { laatsteVerzoekOp: "1969-12-31 16:00:00" });
  const d = actie("4", "Andere aankoop", "PURCHASE", "WEBPAGE", true, { laatsteVerzoekOp: "2026-11-28 06:40:00" });
  const paren = dubbeleAankooptags([a, b, c, d]);
  check("twee aankooptags op dezelfde milliseconde zijn een paar; een onbekend moment telt niet", paren.length === 1 && paren[0].map((x) => x.id).sort().join() === "1,2", JSON.stringify(paren.map((p) => p.map((x) => x.id))));
}

// ── De audit zelf: #9 en #44 ──

const KLANT = "gads-9990001218";
const PMAX = "PMax | Alles";
async function audit() {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: KLANT, name: "Flessenwinkel.test", source: "google-ads", external_id: "9990001218", agency_id: null, currency: "EUR" }]);
  const ACTIES = [
    // Telde het hele venster in de kolom, staat nu op secundair.
    { conversion_action_id: "cart", name: "Winkel (web) winkelwagen_pagina", category: "DEFAULT", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", ga4_event_name: "winkelwagen_pagina", primary_for_goal: false, include_in_conversions_metric: false, last_request_at: null },
    { conversion_action_id: "aank", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: "2026-11-30 19:02:41.550310" },
    // Dezelfde aankoop, een tweede tag, secundair.
    { conversion_action_id: "pl", name: "Aankoop (paginalading bedankt)", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE_CODELESS", ga4_event_name: null, primary_for_goal: false, include_in_conversions_metric: false, last_request_at: "2026-11-30 19:02:41.538902" },
    // GA4-aankoop: telt alleen als secundaire actie.
    { conversion_action_id: "ga4", name: "Winkel (web) purchase", category: "PURCHASE", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", ga4_event_name: "purchase", primary_for_goal: false, include_in_conversions_metric: false, last_request_at: null },
  ];
  sb.seed("ads_conversion_actions", ACTIES.map((a) => ({ client_id: KLANT, origin: "WEBSITE", ...a })));
  const rijen = MAANDEN.flatMap((month) => [
    ["cart", 400, 2, 400], ["aank", 200, 12000, 200], ["pl", 0, 0, 190], ["ga4", 0, 0, 110],
  ].map(([id, conversions, conversions_value, all_conversions]) => ({
    client_id: KLANT, month, campaign_id: PMAX, campaign_name: PMAX, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions, conversions_value, all_conversions,
  })));
  sb.seed("ads_conversion_action_monthly", rijen);
  sb.seed("ads_account_monthly", [...MAANDEN, "2026-12-01"].map((month) => ({ client_id: KLANT, month, cost: 3000, conversions: month === "2026-12-01" ? 50 : 600, conversions_value: 12002 })));
  sb.seed("ads_campaign_metadata", [{
    client_id: KLANT, campaign_id: PMAX, campaign_name: PMAX, campaign_type: "PERFORMANCE_MAX", bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: "2026-12-17T07:10:00Z", shopping_merchant_id: "777",
  }]);
  sb.seed("ads_campaign_monthly", MAANDEN.slice(12).map((month) => ({ client_id: KLANT, month, campaign_id: PMAX, campaign_name: PMAX, campaign_type: "PERFORMANCE_MAX", cost: 3000, conversions: 600, conversions_value: 12002 })));
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, { vandaag: "2026-12-17", koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

async function blok6Audit() {
  console.log("6. De audit: #9 en #44 (planpunten 2 en 7)");
  const r = await audit();
  const r9 = r(9);
  check("#9 telt de winkelwagenpagina als micro, niet als aankoop", r9.comments.includes("600 conversies, waarvan 200 aankoop, 400 micro"), r9.comments);
  check("#9 noemt de actie die in het venster telde en nu secundair staat", r9.comments.includes("Telden in november 2026 in de kolom en tellen er nu niet meer in: Winkel (web) winkelwagen_pagina (400, nu op secundair)"), r9.comments);
  // Jury 18 december 2026: deze campagne biedt op WAARDE en de winkelwagenpagina draagt bijna geen waarde (2 van 12.002): de
  // micro-acties vertekenen de telling en de CPA, niet de biedingen. Tot 18 december stond hier "Onvoldoende: stuurden de
  // biedingen mee". Het tegenvoorbeeld (bieden op conversies: dan wel Onvoldoende) staat in __so_data_merk_top5_1218_test.ts.
  check("#9 meldt de micro-acties in het venster, op waarde niet als sturing van de biedingen", r9.score === "Voldoende" && r9.comments.includes("Micro-acties telden in november 2026 mee in de kolom (400 van de 600 conversies)") && r9.comments.includes("niet de biedingen"), `${r9.score}: ${r9.comments}`);
  check("#9 noemt de kosten per aankoop", r9.comments.includes("Kosten per aankoop in november 2026: €15"), r9.comments);
  const r44 = r(44);
  check("#44 noemt de GA4-aankoop niet 'zonder conversies'", !r44.comments.includes("zonder conversies") && !r44.comments.includes("zonder enige conversie"), r44.comments);
  check("#44 meldt de GA4-aankoop als verhouding tegen de hoofdaankoopactie", r44.comments.includes("Winkel (web) purchase: 110, tegen 200 van de hoofdaankoopactie 'Webwinkel aankoop' (55%)"), r44.comments);
  check("#44 meldt de twee aankooptags op hetzelfde moment", r44.comments.includes("Mogelijk dubbele aankooptags") && r44.comments.includes("'Aankoop (paginalading bedankt)'") && r44.comments.includes("'Webwinkel aankoop'"), r44.comments);
  check("#50 noemt de breuk na het venster", r(50).comments.includes("Meetbreuk na november 2026"), r(50).comments);
}

async function main() {
  // Elk blok apart: een blok dat gooit (op de oude code bestaan sommige functies niet), telt als gefaald en de rest draait door.
  for (const blok of [blok1Soort, blok2Niveausprong, blok3MicroEnFracties, blok4KolomUitEnJaar, blok5Dubbel, blok6Audit]) {
    try { await blok(); } catch (e) { failed++; console.log(`  FAIL  ${blok.name} gooit: ${(e as Error).message}`); }
  }
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
