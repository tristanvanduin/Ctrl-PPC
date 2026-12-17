// De review van 17 december 2026 op de meting in de Second Opinion (planpunten 2, 3 en 7). Geen netwerk, geen database
// (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__meting_1217_review_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// - Een woord voor gedrag (page, click, view) ging vóór een woord voor contact: "Contact Page Form", "Quote page", "Click to
//   call", "phone_click" en GA4 click_tel of whatsapp werden micro, en #9 en #50 adviseerden dan een echte leadconversie op
//   secundair te zetten.
// - Teksten in één rapport spraken elkaar tegen: #9 zei "ze tellen inmiddels niet meer in de kolom" en daarna "de kolom telt
//   vooral micro-acties, stuur op de aankoopactie"; de kopregel gaf een CPA per aankoop en de slotzin van #50 "een kost per
//   conversie, niet per verkoop"; #50 noemde dezelfde micro-actie twee keer; een verwijderde actie heette "nu op secundair".
// - De breuk na het venster noemde de maand na het venster ook als de run veel later was (de vlag is die van vandaag).
// - 0,3 conversie van een micro-actie in de kolom maakte #50 Onvoldoende.
// - #10 zei nog "geen meetfout", en "Geen meetbreuk" terwijl de kolom na het venster een actie verloor.
// - Een secundaire tweede aankooptag die bijna twee keer zoveel telt, "telde dezelfde aankoop nog eens".
//
// Alle namen, bedragen en accounts hieronder zijn VERZONNEN. Elk blok faalt op 06a7b7d (de stand vóór deze review).

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { meetcontrole } from "./meetcontrole";
import { type ActieInfo, type ActieMaandRij, soortKaart } from "./conversiemix";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const NOV = "2026-11-01";
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});
const geld = (x: number) => `$${Math.round(x).toLocaleString("nl-NL")}`;
const actie = (id: string, name: string, category: string, type: string, inKolom: boolean, extra: Partial<ActieInfo> = {}): ActieInfo => ({
  id, name, category, status: "ENABLED", type, primaryForGoal: inKolom, includeInConversionsMetric: inKolom, ga4EventName: null, ...extra,
});
const rij = (month: string, id: string, conversions: number, conversions_value: number, all_conversions = conversions): ActieMaandRij => ({
  month, campaign_name: "Zoeken | Alles", conversion_action_id: id, conversion_action_name: id, conversions, conversions_value, all_conversions,
});
const accountUit = (rijen: readonly ActieMaandRij[], kosten: (m: string) => number) => MAANDEN.map((month) => {
  const r = rijen.filter((x) => x.month === month);
  return { month, cost: kosten(month), conversions: r.reduce((s, x) => s + Number(x.conversions), 0), conversions_value: r.reduce((s, x) => s + Number(x.conversions_value), 0) };
});
const keer = (tekst: string, deel: string) => tekst.split(deel).length - 1;

function blok1LeadVoorMicro() {
  console.log("1. Een woord voor contact gaat vóór een woord voor gedrag");
  const acties = [
    actie("cf", "Contact Page Form (Formulieren)", "DEFAULT", "UNIVERSAL_ANALYTICS_GOAL", true),
    actie("qp", "Quote page", "DEFAULT", "WEBPAGE", true),
    actie("ctc", "Click to call", "DEFAULT", "WEBPAGE", true),
    actie("pc", "Site (web) phone_click", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "phone_click" }),
    actie("tel", "Site (web) click_tel", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "click_tel" }),
    actie("wa", "Site (web) whatsapp", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "whatsapp" }),
    actie("cart", "Site (web) cart_page", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", true, { ga4EventName: "cart_page" }),
    actie("dl", "Download brochure", "DEFAULT", "WEBPAGE", true),
  ];
  const k = soortKaart(acties, acties.map((a) => rij(NOV, a.id, 10, 0)));
  for (const id of ["cf", "qp", "ctc", "pc", "tel", "wa"]) {
    check(`'${acties.find((a) => a.id === id)!.name}' is geen micro`, k.get(id) !== "micro", String(k.get(id)));
  }
  check("een winkelwagenpagina blijft micro", k.get("cart") === "micro", String(k.get("cart")));
  check("een download zonder woord voor contact blijft micro", k.get("dl") === "micro", String(k.get("dl")));
}

function blok2MeetcontroleTeksten() {
  console.log("2. #50: één keer de micro-actie, de CPA-zin, de maand van de breuk, een kleine micro-actie");
  // Een webshop: een winkelwagenpagina telde het hele venster in de kolom en staat nu op secundair.
  const acties = [
    actie("cart", "Winkel (web) winkelwagen_pagina", "DEFAULT", "GOOGLE_ANALYTICS_4_CUSTOM", false, { ga4EventName: "winkelwagen_pagina" }),
    actie("a", "Webwinkel aankoop", "PURCHASE", "WEBPAGE", true),
  ];
  const rijen: ActieMaandRij[] = [];
  for (const m of MAANDEN) { rijen.push(rij(m, "cart", 400, 2)); rijen.push(rij(m, "a", 200, 9000)); }
  const mc = meetcontrole(accountUit(rijen, () => 2000), NOV, true, geld, { acties, rijen }, { vandaag: "2026-12-17" });
  check("#50 noemt de winkelwagenpagina één keer", keer(mc.comments, "'Winkel (web) winkelwagen_pagina'") === 1, mc.comments);
  check("#50 houdt de breuk na het venster, met december", mc.comments.includes("Meetbreuk na november 2026") && mc.comments.includes("Vanaf december 2026 telt de kolom hem niet meer"), mc.comments);
  check("de kopregel geeft de CPA per aankoop", (mc.kopregel ?? "").includes("CPA $10 per aankoop"), String(mc.kopregel));
  check("de slotzin zegt niet 'een kost per conversie, niet per verkoop' naast een CPA per aankoop", !mc.comments.includes("niet per verkoop") && mc.comments.includes("de CPA bovenaan is daarom alleen over de aankopen gerekend"), mc.comments);

  // Dezelfde stand, maar de run is van maart 2027 (een terugtest of een ouder venster): de maand van de wissel is onbekend.
  const laat = meetcontrole(accountUit(rijen, () => 2000), NOV, true, geld, { acties, rijen }, { vandaag: "2027-03-10" });
  check("een latere run noemt december niet als de maand van de wissel", !laat.comments.includes("Vanaf december 2026 telt") && laat.comments.includes("een maand tussen december 2026 en nu"), laat.comments);

  // Een verwijderde actie heet niet "op secundair".
  const weg = [actie("x", "Oude leadtag", "SUBMIT_LEAD_FORM", "WEBPAGE", true, { status: "REMOVED" }), actie("a", "Webwinkel aankoop", "PURCHASE", "WEBPAGE", true)];
  const rijenWeg: ActieMaandRij[] = [];
  for (const m of MAANDEN) { rijenWeg.push(rij(m, "x", 50, 0)); rijenWeg.push(rij(m, "a", 200, 9000)); }
  const mw = meetcontrole(accountUit(rijenWeg, () => 2000), NOV, true, geld, { acties: weg, rijen: rijenWeg }, { vandaag: "2026-12-17" });
  check("een verwijderde actie die in november telde, is een breuk na het venster en heet 'verwijderd'", mw.comments.includes("'Oude leadtag' (lead/call, 50, nu verwijderd)"), mw.comments);

  // Een micro-actie die nog in de kolom staat en in november 0,3 telde: een signaal, geen Onvoldoende.
  const klein = [actie("bc", "Afrekenen gestart", "BEGIN_CHECKOUT", "WEBPAGE", true), actie("a", "Webwinkel aankoop", "PURCHASE", "WEBPAGE", true)];
  const rijenKlein: ActieMaandRij[] = [];
  for (const m of MAANDEN) { rijenKlein.push(rij(m, "a", 200, 9000)); if (m === NOV) rijenKlein.push(rij(m, "bc", 0.3, 0)); }
  const mk = meetcontrole(accountUit(rijenKlein, () => 2000), NOV, true, geld, { acties: klein, rijen: rijenKlein }, { vandaag: "2026-12-17" });
  check("0,3 conversie van een micro-actie maakt #50 niet Onvoldoende", mk.score !== "Onvoldoende", `${mk.score}: ${mk.comments}`);
  check("... maar #50 zegt wel: zet hem op secundair", mk.comments.includes("bijna niets (0,3)") && mk.comments.includes("op secundair"), mk.comments);
}

const KLANT = "gads-9990001219";
const ZOEK = "Zoeken | Alles";
type Actierij = Record<string, unknown> & { conversion_action_id: string; name: string };
async function audit(pas: (acties: Actierij[], tellingen: Array<[string, number, number, number]>) => void = () => {}) {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: KLANT, name: "Bekerwinkel.test", source: "google-ads", external_id: "9990001219", agency_id: null, currency: "EUR" }]);
  const ACTIES: Actierij[] = [
    { conversion_action_id: "cart", name: "Winkel (web) winkelwagen_pagina", category: "DEFAULT", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", ga4_event_name: "winkelwagen_pagina", primary_for_goal: false, include_in_conversions_metric: false, last_request_at: null },
    { conversion_action_id: "aank", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: "2026-11-30 19:02:41.550310" },
    { conversion_action_id: "pl", name: "Aankoop (paginalading bedankt)", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE_CODELESS", ga4_event_name: null, primary_for_goal: false, include_in_conversions_metric: false, last_request_at: "2026-11-30 19:02:41.538902" },
  ];
  const tellingen: Array<[string, number, number, number]> = [["cart", 400, 2, 400], ["aank", 200, 12000, 200], ["pl", 0, 0, 190]];
  pas(ACTIES, tellingen);
  sb.seed("ads_conversion_actions", ACTIES.map((a) => ({ client_id: KLANT, origin: "WEBSITE", ...a })));
  const rijen = MAANDEN.flatMap((month) => tellingen.map(([id, conversions, conversions_value, all_conversions]) => ({
    client_id: KLANT, month, campaign_id: ZOEK, campaign_name: ZOEK, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions, conversions_value, all_conversions,
  })));
  sb.seed("ads_conversion_action_monthly", rijen);
  const perMaand = tellingen.reduce((s, t) => s + t[1], 0);
  sb.seed("ads_account_monthly", [...MAANDEN, "2026-12-01"].map((month) => ({ client_id: KLANT, month, cost: 3000, conversions: month === "2026-12-01" ? 50 : perMaand, conversions_value: 12002 })));
  sb.seed("ads_campaign_metadata", [{
    client_id: KLANT, campaign_id: ZOEK, campaign_name: ZOEK, campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: "2026-12-17T07:10:00Z", shopping_merchant_id: null,
  }]);
  sb.seed("ads_campaign_monthly", MAANDEN.slice(12).map((month) => ({ client_id: KLANT, month, campaign_id: ZOEK, campaign_name: ZOEK, campaign_type: "SEARCH", cost: 3000, conversions: perMaand, conversions_value: 12002 })));
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, { vandaag: "2026-12-17", koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

async function blok3Audit() {
  console.log("3. De audit: #9, #10 en #44 spreken zichzelf niet tegen");
  const r = await audit();
  const r9 = r(9);
  check("#9 meldt de micro-acties die inmiddels uit de kolom zijn", r9.comments.includes("Ze tellen inmiddels niet meer in de kolom"), r9.comments);
  check("#9 zegt daarna niet 'de kolom telt vooral micro-acties ... stuur op de aankoopactie'", !r9.comments.includes("de kolom telt vooral"), r9.comments);
  const r10 = r(10);
  check("#10 zegt niet 'Geen meetbreuk' als de kolom na het venster een actie verloor", !r10.comments.includes("Geen meetbreuk") && !r10.comments.includes("geen meetfout") && r10.comments.includes("#50"), r10.comments);
  // Een secundaire tweede aankooptag die bijna twee keer zoveel telt, meet niet alleen dezelfde aankopen.
  const r44 = (await audit((_a, t) => { t[2][3] = 390; }))(44);
  check("#44 zegt bij een veel grotere tweede tag niet 'telt dezelfde aankoop nog eens'", !r44.comments.includes("dezelfde aankoop nog eens") && r44.comments.includes("meet niet alleen dezelfde aankopen"), r44.comments);
  // Een verwijderde actie die in het venster telde, heet in #9 "verwijderd", niet "op secundair".
  const r9w = (await audit((a) => { a[0].status = "REMOVED"; }))(9);
  check("#9 noemt een verwijderde actie verwijderd", r9w.comments.includes("Winkel (web) winkelwagen_pagina (400, nu verwijderd)") && !r9w.comments.includes("staan nu op secundair"), r9w.comments);
}

async function main() {
  for (const blok of [blok1LeadVoorMicro, blok2MeetcontroleTeksten, blok3Audit]) {
    try { await blok(); } catch (e) { failed++; console.log(`  FAIL  ${blok.name} gooit: ${(e as Error).message}`); }
  }
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
