// De Second Opinion na de jury van 19 december 2026 (ronde 6, gemiddeld 6,2), punten 4 en 5 van het verbeterplan: de STILVAL
// en het KANTELPUNT met diagnose en bedrag (#51, #50), en #40/#50 EERLIJK vergelijken en per campagne ontleden. Geen netwerk,
// geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__stilval_ontleding_1219_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Op de drie echte accounts (alle cijfers hieronder zijn VERZONNEN, de namen .example):
//   - een webshop die sinds een week niets leverde, midden in het hoogseizoen, kreeg in #51 een algemene checklist zonder bedrag,
//     en daarnaast "geen beperkingen op de 2 lopende campagnes"; de biedstatus PAUSED stond er niet. De wijzigingsgeschiedenis had
//     rond de laatste leverdag GEEN pauze of budgetwijziging (dus waarschijnlijk betaling of schorsing), en tijdens de stilval wel
//     wijzigingen via de API;
//   - #50 zei bij een ROAS die op 6 t/m 11 december halveerde "de laatste dagen missen nog aankopen door de conversievertraging",
//     terwijl de laatste leverdag ruim een week voor de sync lag;
//   - #40 vergeleek de ROAS van een herstart over een meetbreuk heen (van bijna nul "naar" ruim 1: een verkoopimport die pas
//     halverwege meetelde), en zei "een nieuwe campagne begint met een lege leerfase" over een campagne uit 2022 op handmatige CPC;
//   - #50 concludeerde "een haperende import, niet minder vraag" op een som over het account, terwijl de GA4-zuster in de grootste
//     campagnes ook flink daalde en daar de kosten zakten;
//   - #50 noemde een PMax die een Smart Shopping-campagne opvolgde "nieuw" (terwijl de lijn in ROAS zakte), liet een
//     campagne met een ROAS onder 1 weg, en zei bij een jaardaling "Zoek de oorzaak in de mix" in plaats van de campagnes te noemen.
//
// Elk blok houdt het tegenvoorbeeld van deze en de vorige ronde ernaast: een stilval MET een pauze in de geschiedenis houdt de
// pauze als eerste verdachte; zonder gelezen geschiedenis blijft de checklist; een account dat tot de sync levert, houdt de
// vertragingszin; een seizoen dat vorig jaar net zo zakte is geen kantelpunt; een keten zonder meetbreuk houdt zijn ROAS voor en
// na; een opvolger op slim bieden die nieuw is aangemaakt, houdt de leerfase-zin; een import die per campagne wegvalt terwijl de
// zuster blijft staan, blijft een haperende import; en zonder ketens blijft "nieuw" wat nieuw is.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { type ActieInfo, type ActieMaandRij, importHapert, importPerCampagne } from "./conversiemix";
import { meetcontrole, type MaandRij } from "./meetcontrole";
import { leveringsStand, leveringZin, maandVergelijking, roasDalingOntleed, verschuivers, type DagRij } from "./recente-stand";
import { gemistBijStilval, gemistZin, kantelpunt, kantelZin, stilvalDiagnose, vertragingSpeeltMee } from "./stilval";
import { type CampagneLoop, ketenTekst, leerfaseBijHerstart } from "./echte-toetsen";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 3000)}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-19";
const STAND_TOT = "2026-12-18";
const NOV = "2026-11-01";
const DEC = "2026-12-01";
const VERS = "2026-12-19T07:10:00Z";
const geld = (n: number) => `AU$${Math.round(n).toLocaleString("nl-NL")}`;

/** Alle datums van `van` t/m `tot`. */
function datums(van: string, tot: string): string[] {
  const uit: string[] = [];
  for (let t = Date.parse(`${van}T00:00:00Z`); t <= Date.parse(`${tot}T00:00:00Z`); t += 86_400_000) uit.push(new Date(t).toISOString().slice(0, 10));
  return uit;
}

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

// ── De dagreeks van "Drinkfles.example": normaal ~100 per dag, 1-5 december ROAS ~3,7, 6-11 december ROAS ~1,7, sinds 12 niets. ──
function dagNu(d: string, o: { stil?: boolean; kantel?: boolean } = {}): DagRij | null {
  const stil = o.stil !== false;
  if (stil && d > "2026-12-11") return null;
  if (d === "2026-12-11" && stil) return { date: d, cost: 43, impressions: 2700, conversions_value: 60 };
  if (d >= "2026-12-06" && d <= "2026-12-11") return { date: d, cost: 88, impressions: 5000, conversions_value: o.kantel === false ? 320 : 150 };
  if (d >= "2026-12-01") return { date: d, cost: 103, impressions: 5000, conversions_value: 380 };
  return { date: d, cost: 100, impressions: 4000, conversions_value: 560 };
}
const reeksNu = (o: { stil?: boolean; kantel?: boolean } = {}) => datums("2026-09-01", STAND_TOT).map((d) => dagNu(d, o)).filter((x): x is DagRij => !!x);
/** December vorig jaar: ~300 per dag, ROAS ~2,4 (of een seizoen dat net zo zakte: 1,5). */
const reeksVj = (roas = 2.4) => datums("2025-12-01", "2025-12-31").map((d) => ({ date: d, cost: 300, conversions_value: 300 * roas }));

function blokStilvalPuur() {
  console.log("1. Stilval: wat het kost en wat de wijzigingsgeschiedenis zegt (puur)");
  const lev = leveringsStand(reeksNu(), STAND_TOT)!;
  check("de stilval begint op 12 december (de laatste leverdag 11 december)", lev.stil?.sinds === "2026-12-12" && lev.stil.laatste?.datum === "2026-12-11", JSON.stringify(lev.stil));
  const g = gemistBijStilval(lev, { roas: { waarde: 2.6, bron: "december 2025" }, vorigJaarWaardePerDag: 590 })!;
  check("gemist per dag = normale kosten per dag x ROAS van dezelfde maand vorig jaar", !!g && Math.abs(g.perDag - lev.normDag * 2.6) < 0.01 && g.dagen === 7, JSON.stringify(g));
  const gz = gemistZin(g, lev, geld);
  check("de zin noemt een bedrag per dag, de som sinds 12 december en de bovengrens van vorig jaar", /AU\$\d+ waarde per dag mis/.test(gz) && /sinds 12 december samen ongeveer AU\$[\d.]+ \(7 dagen\)/.test(gz) && gz.includes("AU$590 waarde per dag"), gz);
  const gc = gemistBijStilval(lev, { cpa: { waarde: 25, bron: "november 2026" } })!;
  check("een leadaccount zonder waarde: gemiste conversies per dag (kosten gedeeld door de CPA)", gc.soort === "conversies" && Math.abs(gc.perDag - lev.normDag / 25) < 0.01, JSON.stringify(gc));
  check("zonder maatstaf geen bedrag (niets verzinnen)", gemistBijStilval(lev, {}) === null);

  // Geen pauze rond de laatste leverdag, wel wijzigingen via de API tijdens de stilval.
  const api = [
    ...[1, 2, 3].map(() => ({ change_datetime: "2026-12-16T01:29:00Z", resource_type: "CAMPAIGN_CRITERION", change_type: "CREATE", campaign_name: "Flessen PMax", client_type: "GOOGLE_ADS_API" })),
    ...[1, 2].map(() => ({ change_datetime: "2026-12-16T01:30:00Z", resource_type: "ASSET", change_type: "UPDATE", campaign_name: null, client_type: "GOOGLE_ADS_API" })),
  ];
  const d = stilvalDiagnose(lev, api)!;
  check("geen pauze of budgetwijziging rond de laatste leverdag: 'geen campagnewijziging', waarschijnlijk accountniveau", d.accountNiveau && d.tekst.includes("geen campagnewijziging") && /accountniveau: een betaling \(facturering\) of een schorsing/.test(d.tekst), d.tekst);
  check("de wijzigingen tijdens de stilval staan erbij: 16 december, via de API", d.tekst.includes("op 16 december 3 aan campagnecriteria") && d.tekst.includes("2 aan assets") && d.tekst.includes("via de API"), d.tekst);
  check("het advies noemt de betaling en de accountstatus, niet 'of de campagnes gepauzeerd zijn'", /betaling/.test(d.tekst) && /accountstatus/.test(d.tekst) && !d.tekst.includes("gepauzeerd zijn"), d.tekst);
  // Tegenvoorbeeld: WEL een pauze rond de laatste leverdag.
  const pauze = stilvalDiagnose(lev, [{ change_datetime: "2026-12-11T18:00:00Z", resource_type: "CAMPAIGN", change_type: "UPDATE", campaign_name: "Verkoop PMax", client_type: "GOOGLE_ADS_WEB_CLIENT" }])!;
  check("tegenvoorbeeld: een campagnewijziging op de laatste leverdag is de eerste verdachte, geen 'accountniveau'", !pauze.accountNiveau && pauze.tekst.includes("Kijk eerst of die de levering stopten") && pauze.tekst.includes("Verkoop PMax") && !pauze.tekst.includes("accountniveau"), pauze.tekst);
  // Een uitsluiting rond de laatste leverdag stopt geen heel account.
  const uitsl = stilvalDiagnose(lev, [{ change_datetime: "2026-12-10T10:00:00Z", resource_type: "CAMPAIGN_CRITERION", change_type: "CREATE", campaign_name: "Flessen PMax", client_type: "GOOGLE_ADS_API" }])!;
  check("een uitsluiting rond de laatste leverdag telt niet als campagnewijziging", uitsl.accountNiveau, uitsl.tekst);
  // Tegenvoorbeeld (vorige ronde): zonder gelezen geschiedenis de oude checklist, zonder diagnose.
  check("zonder gelezen geschiedenis geen diagnose", stilvalDiagnose(lev, null) === null);
  const oud = leveringZin(lev, geld)!;
  check("zonder extra's blijft de checklist van 18 december (betaling, accountstatus, gepauzeerd)", oud.includes("Controleer vandaag de betaling (facturering), de accountstatus en of de campagnes gepauzeerd zijn"), oud);
  const nieuw = leveringZin(lev, geld, { gemist: gz, diagnose: d.tekst })!;
  check("met extra's: eerst de levering, dan het bedrag, dan de diagnose; de checklist vervalt", nieuw.indexOf("levert niet meer") < nieuw.indexOf("waarde per dag mis") && nieuw.indexOf("waarde per dag mis") < nieuw.indexOf("geen campagnewijziging") && !nieuw.includes("of de campagnes gepauzeerd zijn"), nieuw);
}

function blokKantelPuur() {
  console.log("2. Het kantelpunt in blokken van vijf dagen, en de vertragingszin (puur)");
  const lev = leveringsStand(reeksNu(), STAND_TOT)!;
  const k = kantelpunt(reeksNu(), reeksVj(), { maand: DEC, leverTot: "2026-12-11", tot: STAND_TOT, normDag: lev.normDag });
  check("kantelpunt op 6 t/m 11 december (de rest van één dag gaat bij het blok ervoor)", k?.van === "2026-12-06" && k.tot === "2026-12-11", JSON.stringify(k));
  const z = k ? kantelZin(k, geld, { stilSinds: "2026-12-12", tot: STAND_TOT }) : "";
  check("de zin noemt 6 t/m 11 december met ROAS 1,68x tegen 3,69x en vorig jaar 2,40x", z.includes("6 t/m 11 december ROAS 1,68×") && z.includes("3,69×") && z.includes("2,40×") && z.includes("1 t/m 5 december"), z);
  check("de zin zegt dat het NIET de conversievertraging is, en adviseert de checkout en de meting te testen", z.includes("niet de conversievertraging") && /checkout/.test(z) && /meting/.test(z), z);
  // Tegenvoorbeelden.
  check("tegenvoorbeeld: zakte dezelfde periode vorig jaar net zo diep (seizoen), dan geen kantelpunt", kantelpunt(reeksNu(), reeksVj(1.5), { maand: DEC, leverTot: "2026-12-11", tot: STAND_TOT, normDag: lev.normDag }) === null);
  check("tegenvoorbeeld: zonder dagen van vorig jaar geen kantelpunt", kantelpunt(reeksNu(), null, { maand: DEC, leverTot: "2026-12-11", tot: STAND_TOT, normDag: lev.normDag }) === null);
  check("tegenvoorbeeld: een blok dat binnen drie dagen voor de sync eindigt, kan de vertraging zijn: geen kantelpunt", kantelpunt(reeksNu(), reeksVj(), { maand: DEC, leverTot: "2026-12-11", tot: "2026-12-13", normDag: lev.normDag }) === null);
  check("tegenvoorbeeld: een daling van ~30% (geen halvering) is geen kantelpunt", kantelpunt(reeksNu({ kantel: false }), reeksVj(), { maand: DEC, leverTot: "2026-12-11", tot: STAND_TOT, normDag: lev.normDag }) === null);
  check("de vertraging speelt niet meer bij een laatste leverdag 7 dagen voor de sync", !vertragingSpeeltMee("2026-12-11", STAND_TOT));
  check("de vertraging speelt nog bij een laatste leverdag 1 dag voor de sync, en als die dag onbekend is", vertragingSpeeltMee("2026-12-17", STAND_TOT) && vertragingSpeeltMee(null, STAND_TOT));
}

// ── De audit van "Drinkfles.example" (FakeSupabase): #51 en #50 zoals de klant ze leest. ──
const KLANT = "gads-9990019001";
const FLES = "Flessen PMax";
const VERKOOP = "Verkoop PMax";
const maandKosten = (m: string) => m === "2025-12-01" ? { kosten: 6400, waarde: 16640 } : m === "2025-11-01" ? { kosten: 4800, waarde: 25000 } : m === NOV ? { kosten: 2800, waarde: 14800 } : m === DEC ? { kosten: 1000, waarde: 2300 } : { kosten: 3000, waarde: 14000 };

function zaai(sb: FakeSupabase, o: { pauzeOp11?: boolean; geschiedenis?: boolean; stil?: boolean } = {}) {
  sb.seed("accounts", [{ client_id: KLANT, name: "Drinkfles.example", source: "google-ads", external_id: "9990019001", agency_id: null, currency: "AUD" }]);
  sb.seed("ads_account_monthly", [...MAANDEN, DEC].map((month) => ({ client_id: KLANT, month, cost: maandKosten(month).kosten, conversions: maandKosten(month).kosten / 12, conversions_value: maandKosten(month).waarde })));
  sb.seed("ads_conversion_actions", [{ client_id: KLANT, conversion_action_id: "1", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }]);
  sb.seed("ads_conversion_action_monthly", [...MAANDEN, DEC].flatMap((month) => [FLES, VERKOOP].map((c, i) => ({ client_id: KLANT, month, campaign_id: String(81 + i), campaign_name: c, conversion_action_id: "1", conversion_action_name: "Webwinkel aankoop", conversions: maandKosten(month).kosten / 24, conversions_value: maandKosten(month).waarde / 2, all_conversions: maandKosten(month).kosten / 24 }))));
  sb.seed("ads_campaign_metadata", [
    ...[FLES, VERKOOP].map((c, i) => ({
      client_id: KLANT, campaign_id: String(81 + i), campaign_name: c, campaign_type: "PERFORMANCE_MAX", bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 0,
      bidding_target_bron: "geen", bidding_strategy_system_status: "PAUSED", budget_amount: 50, budget_recommended: null, budget_period: "DAILY",
      serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", start_date_time: "2025-11-17 00:00:00", experiment_type: "BASE", updated_at: VERS,
    })),
  ]);
  sb.seed("ads_campaign_monthly", [...MAANDEN, DEC].flatMap((month) => [FLES, VERKOOP].map((c, i) => ({ client_id: KLANT, month, campaign_id: String(81 + i), campaign_name: c, campaign_type: "PERFORMANCE_MAX", cost: maandKosten(month).kosten / 2, conversions: maandKosten(month).kosten / 24, conversions_value: maandKosten(month).waarde / 2 }))));
  const stil = o.stil !== false;
  sb.seed("ads_account_daily", [
    ...reeksNu({ stil }).map((r) => ({ client_id: KLANT, clicks: 0, conversions: 0, ...r })),
    ...reeksVj().map((r) => ({ client_id: KLANT, impressions: 9000, clicks: 0, conversions: 0, ...r })),
  ]);
  sb.seed("google_dag_stand", ["ads_account_daily", "ads_campaign_daily"].map((tabel) => ({ client_id: KLANT, tabel, vanaf: "2024-12-01", tot: STAND_TOT, conversie_selectie: "" })));
  if (o.geschiedenis !== false) {
    const rijen = [
      { change_datetime: "2026-12-01T22:44:00Z", resource_type: "AD", change_type: "UPDATE", campaign_name: "Pasen Zoek", client_type: "GOOGLE_ADS_API" },
      ...[1, 2, 3].map(() => ({ change_datetime: "2026-12-16T01:29:00Z", resource_type: "CAMPAIGN_CRITERION", change_type: "CREATE", campaign_name: FLES, client_type: "GOOGLE_ADS_API" })),
      ...[1, 2].map(() => ({ change_datetime: "2026-12-16T01:30:00Z", resource_type: "ASSET", change_type: "UPDATE", campaign_name: null, client_type: "GOOGLE_ADS_API" })),
      ...(o.pauzeOp11 ? [{ change_datetime: "2026-12-11T18:00:00Z", resource_type: "CAMPAIGN", change_type: "UPDATE", campaign_name: VERKOOP, client_type: "GOOGLE_ADS_WEB_CLIENT" }] : []),
    ];
    sb.seed("ads_change_history", rijen.map((r, i) => ({ id: `w${i}`, client_id: KLANT, changed_fields: "", old_value: "", new_value: "", ...r })));
  }
}

async function audit(o: Parameters<typeof zaai>[1] = {}) {
  const sb = new FakeSupabase();
  zaai(sb, o);
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

async function blokStilvalAudit() {
  console.log("3. Drinkfles.example: #51 en #50 zoals de klant ze leest");
  const rij = await audit();
  const t51 = rij(51);
  check("#51 is Onvoldoende", t51.score === "Onvoldoende", `${t51.score}: ${t51.comments}`);
  check("#51 noemt een AU$-bedrag per dag dat misloopt", /AU\$\d+ waarde per dag mis/.test(t51.comments), t51.comments);
  check("#51 zegt 'geen campagnewijziging' rond de laatste leverdag en noemt 16 december", t51.comments.includes("geen campagnewijziging") && t51.comments.includes("16 december"), t51.comments);
  check("#51 zegt nergens 'geen beperkingen' naast een account dat stilstaat", !t51.comments.includes("geen beperkingen"), t51.comments);
  check("#51 noemt de biedstatus PAUSED, als gevolg en niet als oorzaak", t51.comments.includes("PAUSED") && t51.comments.includes("eerder een gevolg dan de oorzaak"), t51.comments);
  check("#51 vraagt nog steeds om betaling en accountstatus (vorige ronde)", /betaling/.test(t51.comments) && /accountstatus/.test(t51.comments), t51.comments);
  const t50 = rij(50).comments;
  check("#50 noemt het kantelpunt: 6 t/m 11 december ROAS 1,68 tegen 3,69", t50.includes("6 t/m 11 december ROAS 1,68×") && t50.includes("3,69×"), t50);
  check("#50 zegt NIET dat de laatste dagen nog conversies missen door de vertraging", !/missen nog (aankopen|conversies) door de conversievertraging/.test(t50), t50);
  check("#50 is daardoor hoogstens Voldoende (een signaal)", rij(50).score !== "Goed", rij(50).score);

  // Tegenvoorbeeld: een pauze op de laatste leverdag.
  const metPauze = (await audit({ pauzeOp11: true }))(51).comments;
  check("tegenvoorbeeld: met een campagnewijziging op 11 december geen 'accountniveau', wel 'kijk eerst'", !metPauze.includes("accountniveau") && metPauze.includes("Kijk eerst of die de levering stopten"), metPauze);
  // Tegenvoorbeeld: geen geschiedenis (leeg gelezen) is geen bewijs van een pauze, wel van "geen wijziging": dan zegt hij dat.
  const leeg = (await audit({ geschiedenis: false }))(51).comments;
  check("zonder rijen in de geschiedenis: 'geen campagnewijziging' en 'geen wijziging tijdens de stilval'", leeg.includes("geen campagnewijziging") && leeg.includes("Tijdens de stilval staat er geen wijziging"), leeg);

  // Tegenvoorbeeld (vorige ronde): een account dat tot de sync levert, houdt de vertragingszin en krijgt geen stilval.
  const levert = await audit({ stil: false });
  const l50 = levert(50).comments;
  check("tegenvoorbeeld: levert het account tot de sync, dan blijft 'missen nog conversies door de conversievertraging'", /missen nog conversies door de conversievertraging/.test(l50), l50);
  check("tegenvoorbeeld: zonder stilval geen 'Levering:' in #51, wel de gepauzeerde biedstrategie als beperking", !levert(51).comments.includes("Levering:") && levert(51).comments.includes("biedstrategie gepauzeerd") && levert(51).score === "Voldoende", `${levert(51).score}: ${levert(51).comments}`);
}

// ── #40: de ROAS voor en na aan dezelfde kant van een meetbreuk, en de leerfase. ──
function blokHerstartPuur() {
  console.log("4. #40: ROAS voor en na alleen aan dezelfde kant van een meetbreuk; de leerfase alleen bij slim bieden en een nieuwe campagne");
  const loop = (naam: string, eerste: string, laatste: string, kosten: number, waarde: number): CampagneLoop => ({ naam, type: "SEARCH", eerste, laatste, maanden: 0, kosten, waarde });
  // "Bankstel.example": de voorganger dec-mrt ROAS ~0,05; de opvolger mrt-nov, maar vanaf juli telt een verkoopimport mee.
  const hist = [
    ...["2025-12-01", "2026-01-01", "2026-02-01", "2026-03-01"].map((month) => ({ campaign_name: "Zoek | Hoofd Exact", month, cost: 5000, conversions_value: 250 })),
    ...["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"].map((month) => ({ campaign_name: "Zoek | Hoofd [2022]", month, cost: 3000, conversions_value: 210 })),
    ...["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"].map((month) => ({ campaign_name: "Zoek | Hoofd [2022]", month, cost: 6000, conversions_value: 13000 })),
  ];
  const keten = [loop("Zoek | Hoofd Exact", "2025-12-01", "2026-03-01", 20000, 1000), loop("Zoek | Hoofd [2022]", "2026-03-01", "2026-11-01", 42000, 65840)];
  const breuk = [{ maand: "2026-07-01", tekst: "'Verkoop telefoon' telt pas vanaf juli 2026 (83% van de waarde over twaalf maanden)" }];
  const t = ketenTekst(keten, hist, breuk, geld);
  check("geen ROAS van de opvolger over de breuk heen (1,57x)", !t.includes("1,57×"), t);
  check("wel de ROAS van de opvolger vóór de breuk (maart t/m juni, 0,07x) naast die van de voorganger (0,05x)", t.includes("ROAS 0,05×") && t.includes("ROAS 0,07× over mrt 2026 t/m jun 2026"), t);
  check("met de reden: de meetbreuk in juli", t.includes("niet te vergelijken") && t.includes("'Verkoop telefoon' telt pas vanaf juli 2026"), t);
  // Tegenvoorbeeld: zonder breuk de ROAS voor en na, zoals vóór 19 december (de herbouw van een tweede account).
  const zonder = ketenTekst(keten, hist, [], geld);
  check("tegenvoorbeeld: zonder meetbreuk de ROAS over de hele schakel (0,05x naar 1,57x)", zonder.includes("ROAS 0,05×") && zonder.includes("ROAS 1,57×") && !zonder.includes("niet te vergelijken"), zonder);
  check("een breuk buiten de keten verandert niets", ketenTekst(keten, hist, [{ maand: "2025-06-01", tekst: "x" }], geld) === zonder);

  const paar = [{ oud: keten[0], nieuw: keten[1] }];
  check("geen leerfase: de opvolger bestond al (2022) en biedt handmatig", !leerfaseBijHerstart(paar, new Map([["Zoek | Hoofd [2022]", { bidding_strategy: "MANUAL_CPC", start_date_time: "2022-04-29 00:00:00" }]])));
  check("geen leerfase: slim bieden, maar al aangemaakt vóór de voorganger", !leerfaseBijHerstart(paar, new Map([["Zoek | Hoofd [2022]", { bidding_strategy: "MAXIMIZE_CONVERSIONS", start_date_time: "2022-04-29 00:00:00" }]])));
  check("tegenvoorbeeld: een nieuwe PMax op slim bieden houdt de leerfase", leerfaseBijHerstart([{ oud: loop("PMax | Vuurtafels Smart", "2025-12-01", "2026-09-01", 1, 1), nieuw: loop("Vuurtafels - PMax - tROAS", "2026-10-01", "2026-11-01", 1, 1) }], new Map([["Vuurtafels - PMax - tROAS", { bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", start_date_time: "2026-10-02 00:00:00" }]])));
  check("een onbekende opvolger (verwijderd, niet in de metadata) telt niet als leerfase", !leerfaseBijHerstart(paar, new Map()));
}

// ── #50: de importbreuk per campagne. ──
const N = (m: string, campagne: string, actie: string, alle: number): ActieMaandRij => ({ month: m, campaign_name: campagne, conversion_action_id: actie, conversion_action_name: actie, conversions: actie === "bel" ? alle : 0, conversions_value: 0, all_conversions: alle });
const IMPORT_ACTIES: ActieInfo[] = [
  { id: "bel", name: "Belimport", category: "CONTACT", status: "ENABLED", type: "UPLOAD_CLICKS", primaryForGoal: true, includeInConversionsMetric: true },
  { id: "ga4", name: "Bellen GA4", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primaryForGoal: false, includeInConversionsMetric: false, ga4EventName: "bellen" },
];

/** "Bankstel.example": drie campagnes; vanaf september valt de import weg. `ga4Mee`: de GA4-zuster daalt in de grote twee mee. */
function importAccount(ga4Mee: boolean) {
  const rijen: ActieMaandRij[] = [];
  const kosten: Array<{ campaign_name: string; month: string; cost: number }> = [];
  for (const m of MAANDEN) {
    const laat = m >= "2026-09-01";
    const per = [
      { c: "Zoek | Hoofd", k: laat ? 9000 : 15000, bel: laat ? 10 : 30, ga4: laat && ga4Mee ? 11 : 20 },
      { c: "Shopping | Bank", k: 10000, bel: laat ? 8 : 25, ga4: laat && ga4Mee ? 10 : 15 },
      { c: "Zoek | Stoel", k: 5000, bel: laat ? 5 : 12, ga4: 10 },
    ];
    for (const x of per) {
      rijen.push(N(m, x.c, "bel", x.bel), N(m, x.c, "ga4", x.ga4));
      kosten.push({ campaign_name: x.c, month: m, cost: x.k });
    }
  }
  const mr: MaandRij[] = MAANDEN.map((m) => ({ month: m, cost: kosten.filter((r) => r.month === m).reduce((s, r) => s + r.cost, 0), conversions: rijen.filter((r) => r.month === m && r.conversion_action_id === "bel").reduce((s, r) => s + Number(r.conversions), 0), conversions_value: 0 }));
  return { mr, rijen, kosten };
}

function blokImport() {
  console.log("5. #50: een importbreuk per campagne ontleed");
  const a = importAccount(true);
  const mc = meetcontrole(a.mr, NOV, false, geld, { acties: IMPORT_ACTIES, rijen: a.rijen }, { vandaag: VANDAAG, campagneKosten: a.kosten });
  check("de importbreuk wordt nog gezien (de belimport zakte rond september)", /'Belimport' \(offline import\)/.test(mc.comments), mc.comments);
  check("daalt de GA4-zuster in de grote campagnes mee: geen 'niet op minder vraag'", !mc.comments.includes("niet op minder vraag"), mc.comments);
  check("wel 'deels vraag en budget, deels mogelijk de import', met de campagne en haar kosten", mc.comments.includes("deels vraag en budget, deels mogelijk de import") && /Zoek \| Hoofd: 60 naar 20, 'Bellen GA4' 40 naar 22, kosten AU\$30\.000 naar AU\$18\.000/.test(mc.comments), mc.comments);
  const per = importPerCampagne({ actieId: "bel", naam: "Belimport", maand: "2026-09-01", voor: 0, na: 0, laatste: 0, perBedrag: -0.6, zuster: { id: "ga4", naam: "Bellen GA4", voor: 0, na: 0, perBedrag: 0 } }, a.rijen, a.kosten);
  check("per campagne: drie campagnes, de grootste eerst", per.length === 3 && per[0].campagne === "Zoek | Hoofd", JSON.stringify(per));
  check("importHapert is false als de zuster in de meeste campagnes meedaalt", importHapert(per) === false);
  // Tegenvoorbeeld: de zuster blijft per campagne staan: dan blijft het een haperende import.
  const b = importAccount(false);
  const mcB = meetcontrole(b.mr, NOV, false, geld, { acties: IMPORT_ACTIES, rijen: b.rijen }, { vandaag: VANDAAG, campagneKosten: b.kosten });
  check("tegenvoorbeeld: blijft de zuster per campagne staan, dan 'haperende of gewijzigde import, niet op minder vraag'", mcB.comments.includes("haperende of gewijzigde import, niet op minder vraag") && mcB.comments.includes("daalde daar niet mee"), mcB.comments);
  // Zonder kosten per campagne: geen stellige conclusie meer.
  const mcC = meetcontrole(a.mr, NOV, false, geld, { acties: IMPORT_ACTIES, rijen: a.rijen }, { vandaag: VANDAAG });
  check("zonder cijfers per campagne: geen 'niet op minder vraag', wel 'controleer de upload'", !mcC.comments.includes("niet op minder vraag") && mcC.comments.includes("controleer de upload"), mcC.comments);
}

// ── #50: de verschuivers met de ketens van #40, campagnes met verlies, en de jaardaling ontleed. ──
function blokVerschuivers() {
  console.log("6. #50: een opvolger is niet 'nieuw', een campagne met verlies staat erbij, en de jaardaling per campagne");
  const SMART = "PMax: Smart Shopping - Vuurtafels";
  const OPV = "Vuurtafels - PMax - tROAS 6";
  const venster = [
    { campaign_name: OPV, cost: 17000, conversions_value: 117300 },
    { campaign_name: "Zoek | Betonvuur", cost: 16000, conversions_value: 83200 },
    { campaign_name: "Zoek | Vuurtafels - tROAS 4", cost: 6300, conversions_value: 19656 },
    { campaign_name: "Zoek | Kussenproef", cost: 2100, conversions_value: 1302 },
    { campaign_name: "Zoek | Merk", cost: 600, conversions_value: 33000 },
  ];
  const vorigJaar = [
    { campaign_name: SMART, cost: 24000, conversions_value: 204000 },
    { campaign_name: "Zoek | Vuurtafels - tROAS 4", cost: 2000, conversions_value: 13400 },
    { campaign_name: "Zoek | Merk", cost: 700, conversions_value: 22000 },
    { campaign_name: "PMax: Dynamisch", cost: 3500, conversions_value: 24500 },
  ];
  const ketens = [[SMART, "Vuurtafels - Pmax - Feed", OPV]];
  const ds = verschuivers(venster, vorigJaar, 3, 8.86, ketens).map((d) => d.tekst(geld));
  const lijn = ds.find((d) => d.includes(OPV)) ?? "";
  check("de opvolger staat als lijn met zijn voorganger: kosten 24.000 naar 17.000, ROAS 8,50 naar 6,90", lijn.includes(`${SMART} en opvolger ${OPV}`) && lijn.includes("ROAS 8,50× naar 6,90×"), ds.join(" | "));
  check("de opvolger heet niet 'nieuw'", !ds.some((d) => d.startsWith(OPV) && d.includes("nieuw")), ds.join(" | "));
  check("tegenvoorbeeld: een campagne zonder voorganger blijft 'nieuw'", ds.some((d) => d.startsWith("Zoek | Betonvuur (nieuw")), ds.join(" | "));
  check("tegenvoorbeeld (vorige ronde): zonder ketens blijft het gedrag van 18 december", verschuivers(venster, vorigJaar, 3, 8.86).map((d) => d.tekst(geld)).some((d) => d.startsWith(`${OPV} (nieuw`)));

  const mv = maandVergelijking({
    venster: { maand: NOV, c: { kosten: 43300, waarde: 266872, conversies: 200 } },
    vorigJaar: { maand: "2025-11-01", c: { kosten: 31200, waarde: 285900, conversies: 180 } },
    vorigeMaand: null, lopend: null, lopendVorigJaar: null, ecommerce: true, cpaLabel: "per conversie", nietVergelijkbaar: null, waardeAchteraf: false,
    campagnesVenster: venster, campagnesVorigJaar: vorigJaar, ketens,
  }, geld);
  check("de daling wordt gezien", mv.daling, mv.tekst);
  check("een campagne met ROAS onder 1 staat erbij als verlies (0,62x)", /met verlies in november 2026 \(ROAS onder 1\): Zoek \| Kussenproef \(AU\$2\.100 kosten, ROAS 0,62×\)/.test(mv.tekst), mv.tekst);
  check("de lijn staat in de dragers met 8,50 naar 6,90", mv.tekst.includes("ROAS 8,50× naar 6,90×"), mv.tekst);

  // De jaardaling ontleed: de lijn Flessen met opvolger, en een gestopte zoekcampagne.
  const nu = [
    ...["2026-01-01", "2026-05-01", "2026-08-01"].map((month) => ({ campaign_name: "Flessen PMax", month, cost: 11000, conversions_value: 30000 })),
    { campaign_name: "Flessen PMaxx", month: "2026-10-01", cost: 3100, conversions_value: 9800 },
    { campaign_name: "Verkoop PMax", month: "2026-06-01", cost: 9900, conversions_value: 51000 },
    { campaign_name: "Slippers PMax", month: "2026-06-01", cost: 4500, conversions_value: 9900 },
  ];
  const toen = [
    { campaign_name: "Flessen PMax", month: "2025-06-01", cost: 26000, conversions_value: 130000 },
    { campaign_name: "Zoek | Hoofd", month: "2025-10-01", cost: 9800, conversions_value: 44100 },
    { campaign_name: "Zoek | Slippers", month: "2025-02-01", cost: 2100, conversions_value: 700 },
    { campaign_name: "Merkvideo", month: "2025-02-01", cost: 600, conversions_value: 0 },
  ];
  const o = roasDalingOntleed(nu, toen, 4.67, [["Flessen PMax", "Flessen PMaxx"]], geld, { bereikToen: "dec 2024 t/m nov 2025" }) ?? "";
  check("de jaardaling noemt de lijn Flessen met opvolger: ROAS 5,00 naar 2,76", o.includes("Flessen PMax en opvolger Flessen PMaxx") && o.includes("ROAS 5,00× naar 2,76×"), o);
  check("de gestopte zoekcampagne staat erbij met de laatste maand en haar ROAS", o.includes("Zoek | Hoofd (laatste kosten oktober 2025; AU$9.800 kosten, ROAS 4,50×)"), o);
  check("een kleine gestopte campagne (onder 3% van de kosten) niet", !o.includes("Merkvideo"), o);

  // In #50: de zin "Zoek de oorzaak in de mix van campagnes" vervalt als de campagnes gelezen zijn.
  const maandRij = (m: string) => {
    const vj = m < "2025-12-01";
    return { month: m, cost: vj ? 4000 : 5000, conversions: 100, conversions_value: vj ? 18680 : 16300 };
  };
  const mr: MaandRij[] = MAANDEN.map(maandRij);
  const met = meetcontrole(mr, NOV, true, geld, null, { vandaag: VANDAAG, campagnes12: { nu, toen }, ketens: [["Flessen PMax", "Flessen PMaxx"]] });
  check("#50: de jaardaling noemt de campagnes in plaats van 'Zoek de oorzaak in de mix'", met.comments.includes("De ROAS daalde jaar op jaar") && met.comments.includes("Flessen PMax en opvolger") && !met.comments.includes("Zoek de oorzaak in de mix van campagnes"), met.comments);
  const zonder = meetcontrole(mr, NOV, true, geld, null, { vandaag: VANDAAG });
  check("tegenvoorbeeld: zonder campagnecijfers van het jaar ervoor blijft de oude zin", zonder.comments.includes("Zoek de oorzaak in de mix van campagnes"), zonder.comments);
}

async function main() {
  blokStilvalPuur();
  blokKantelPuur();
  await blokStilvalAudit();
  blokHerstartPuur();
  blokImport();
  blokVerschuivers();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
