// Test: de maandanalyse na de jury van 18 december 2026 (drie echte accounts), punten 4, 6 en 7 van het overkoepelende plan:
//   4. budget en rendement als eigen diagnose (marginaal rendement, budgetplafond in de piek, D8 bij een topcampagne,
//      de onderkant van de kansen en de band oplopend, waardebieden zonder doel);
//   6. één waarheid over de meting uit de tellingen (verkoopactie pas vanaf 5% van de waarde, een schone aankoopwaarde is
//      niet rood, meetellend uit de tellingen, geen maanddoel zonder doel van de klant);
//   7. de vaste laag zonder foute labels (de lat die gerekend wordt, ontleding per campagne bij één type, ombouw van een
//      type, ROAS en waarde jaar op jaar in de kop, D13 over de getoetste set, geen "de minste: .").
// Elk punt draagt het tegenvoorbeeld van de vorige ronde mee (LES: drie reparaties schoten door): geen advies over een doel dat
// er al staat, budget blijft budget (nooit een doelverlaging als terugweg), een eigen budgetverlaging wordt geëvalueerd.
// Alle namen en bedragen zijn verzonnen (een webshop met lampen, een webshop met kruiken, een meubelzaak); review van 19
// december 2026, punt 14: geen naam, tikfout of getal dat op een echt account lijkt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1218_maand_test.ts

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { diagnoseBudget, diagnoseMix, koppelDiagnoses, stelDiagnoses, type DiagnoseContext } from "./diagnose";
import { aankoopRegel, kiesActies, nietDoenRegels, OP_ACCOUNTNIVEAU, renderKlantFormat, speeltRegels, waardeVerborgen, cijferregelsVoorMeting } from "./format";
import { diagnoseStructuur } from "./detectoren-blok-c";
import { batchImport, conversieactiesUitRijen, diagnoseSlimBieden, type Conversieactie } from "./detectoren-blok-c-data";
import { herstructureringen, isOmgebouwd, campagneMaandenUitRijen, diagnoseBudgetplafond, type CampagneMaand } from "./detectoren-rendement";
import { bouwKansen } from "./kansen";
import { meetgevolgen, stelLichtenSamen } from "./meting-lichten";
import { weekCampagnes } from "./weekcampagnes";
import { vulVerwijzingenIn } from "./feit-render";
import { bouwSamenvatting } from "@/lib/analysis/maandrapport";
import type { MaandreeksAnalyse } from "@/lib/analysis/maandreeks";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import { zonderDoelZonderKlantdoel, type Finding } from "@/lib/schema/analysis-schema";
import type { Diagnose } from "./diagnose-types";
import { klantJaardoelIngevoerd } from "@/lib/analysis/compute-targets";
import { readFileSync } from "node:fs";
import { ALFA as LF_ALFA, diagnoseContext as lfContext, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const FOCUS = "2026-11";
const MAANDEN = ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const rond = (x: number) => Math.round(x * 100) / 100;

interface Camp {
  naam: string; type: string; strategie: string; doel?: number; doelBron?: string; budget?: number; status?: string;
  redenen?: string; aanbevolen?: number;
  /** Per maand kosten, conversies en waarde; null of weggelaten: geen rij. */
  per: (m: string) => [number, number, number] | null;
}

function invoerVan(lijst: readonly Camp[], over: Partial<FeitenInvoer> = {}): FeitenInvoer {
  const campagnes: R[] = [];
  for (const m of MAANDEN) for (const c of lijst) {
    const x = c.per(m);
    if (!x) continue;
    campagnes.push({ month: `${m}-01`, campaign_name: c.naam, campaign_type: c.type, cost: rond(x[0]), conversions: rond(x[1]), conversions_value: rond(x[2]), clicks: Math.round(x[0] / 2), impressions: Math.round(x[0] * 20) });
  }
  const account = MAANDEN.map((m) => {
    const rijen = campagnes.filter((r) => String(r.month).startsWith(m));
    const som = (k: string) => rond(rijen.reduce((a, r) => a + Number(r[k]), 0));
    return { month: `${m}-01`, cost: som("cost"), conversions: som("conversions"), conversions_value: som("conversions_value"), clicks: som("clicks"), impressions: som("impressions") };
  }).filter((r) => r.cost > 0);
  return { focusMaand: FOCUS, valuta: "EUR", account, campagnes, campagneMeta: metaVan(lijst), biedstrategieen: strategieenVan(lijst), ...over };
}
const metaVan = (lijst: readonly Camp[]): R[] => lijst.map((c) => ({
  campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0, bidding_target_bron: c.doelBron ?? (c.doel ? "campagne" : "geen"),
  budget_amount: c.budget ?? 100, serving_status: c.status ?? "SERVING",
  bidding_strategy_system_status: "ENABLED", primary_status: c.redenen ? "LIMITED" : "ELIGIBLE", primary_status_reasons: c.redenen ?? "", budget_recommended: c.aanbevolen ?? null,
}));
const strategieenVan = (lijst: readonly Camp[]) => campagneStrategieen(metaVan(lijst), [], FOCUS);
const ctxVan = (lijst: readonly Camp[], over: Partial<DiagnoseContext> = {}): DiagnoseContext => ({
  accounttypeIngesteld: false, doelenIngesteld: false, conversieactiesBekend: true, wijzigingen: [], vandaag: "2026-12-19",
  strategieen: strategieenVan(lijst), ...over,
});
const vind = (ds: readonly Diagnose[], regel: string) => ds.find((d) => d.regel === regel) ?? null;

// ═════════════════════════════════════════════════════════════════════════════
// A. Een webshop die in de piek opschaalde (de vorm van het tweede account): de kosten ruim verdubbeld, de extra kosten
//    brachten minder op dan break-even; een Search-campagne op Max. conversiewaarde ZONDER doel met een slechte week; de
//    Smart Shopping-campagnes omgebouwd tot nieuwe Performance Max-campagnes.
// ═════════════════════════════════════════════════════════════════════════════

const TAFELS = "Search Zephyr Lampen";
const KORVEN = "Search Kappa Kappen";
const PMAX_OUD = "PMax: Smart Shopping - Zephyr Lampen";
const PMAX_NIEUW = "Zephyr - PMax - Catalogus (EU)";
const MERK = "Search - Merk";
const NIEUW_GROOT = "Search Sigma Kussens";

/** Oktober: kosten 10.000, waarde 120.000; november: kosten 25.000, waarde 160.000 (marginaal 40.000 / 15.000 = 2,67). */
function opschaling(opts: { korvenDoel?: number; novKosten?: number; novWaarde?: number; jong?: boolean } = {}): Camp[] {
  const novK = opts.novKosten ?? 25000, novW = opts.novWaarde ?? 160000;
  const aov = 1000;
  // Een seizoensaccount: de focusmaand valt binnen de spreiding van twaalf maanden (het voorjaar is hoger), dus geen breuk.
  const HISTORIE: Record<string, [number, number]> = {
    "2025-10": [12000, 130000], "2025-11": [19000, 175000], "2025-12": [8000, 70000], "2026-01": [7000, 60000], "2026-02": [9000, 80000],
    "2026-03": [15000, 150000], "2026-04": [22000, 230000], "2026-05": [26000, 250000], "2026-06": [18000, 170000], "2026-07": [14000, 130000],
    "2026-08": [12000, 110000], "2026-09": [11000, 105000], "2026-10": [10000, 120000],
  };
  const deel = (m: string, aandeel: number): [number, number, number] => {
    const [k, w] = m === "2026-11" ? [novK, novW] : HISTORIE[m];
    return [k * aandeel, (w * aandeel) / aov, w * aandeel];
  };
  const lijst: Camp[] = [
    { naam: TAFELS, type: "SEARCH", strategie: "TARGET_ROAS", doel: 5.5, per: (m) => (m === "2026-11" ? [novK * 0.3, (novK * 0.3 * 8) / aov, novK * 0.3 * 8] : deel(m, 0.4)) },
    { naam: MERK, type: "SEARCH", strategie: "TARGET_ROAS", doel: 20, per: (m) => (m === "2026-11" ? [novK * 0.1, (novK * 0.1 * 20) / aov, novK * 0.1 * 20] : deel(m, 0.1)) },
    // Vanaf oktober; in november 35% van de kosten met een ROAS van 3,2 (onder het account), zonder doel.
    { naam: KORVEN, type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: opts.korvenDoel, doelBron: opts.korvenDoel ? "campagne" : "geen",
      per: (m) => (m === "2026-11" ? [novK * 0.35, (novK * 0.35 * 3.2) / aov, novK * 0.35 * 3.2] : m === "2026-10" ? deel(m, 0.2) : null) },
    { naam: PMAX_OUD, type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", status: "PAUSED", per: (m) => (m <= "2026-09" ? deel(m, 0.5) : null) },
    { naam: PMAX_NIEUW, type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6.4,
      per: (m) => (m === "2026-11" ? (() => { const rest = novW - novK * (0.3 * 8 + 0.1 * 20 + 0.35 * 3.2); return [novK * 0.25, rest / aov, rest] as [number, number, number]; })() : m === "2026-10" ? deel(m, 0.3) : null) },
  ];
  return lijst;
}
// De Search-campagne zonder doel per dag in november: de week van 23 november op ROAS 1,45, de andere weken rond 3,6.
function korvenDagen(novKosten = 25000): R[] {
  const rijen: R[] = [];
  const perDag = (novKosten * 0.35) / 30;
  for (let d = 1; d <= 30; d++) {
    const datum = `2026-11-${String(d).padStart(2, "0")}`;
    const slecht = d >= 23 && d <= 29;
    const kosten = slecht ? perDag * 1.6 : perDag * 0.86;
    rijen.push({ date: datum, campaign_name: KORVEN, cost: kosten, clicks: 10, conversions: 1, conversions_value: kosten * (slecht ? 1.45 : 3.6) });
    rijen.push({ date: datum, campaign_name: TAFELS, cost: 250, clicks: 10, conversions: 2, conversions_value: 2000 });
  }
  return rijen;
}
const opschalingBlad = (lijst: Camp[], over: Partial<FeitenInvoer> = {}) =>
  bouwFeitenblad(invoerVan(lijst, { weekCampagnes: weekCampagnes(korvenDagen(), FOCUS), ...over }));
const verlaging17 = { change_datetime: "2026-12-17T09:00:00", resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", campaign_name: KORVEN, old_value: "100", new_value: "30", user_email: "x@bureau.example" };

{
  const lijst = opschaling();
  const blad = opschalingBlad(lijst);
  const u = stelDiagnoses(blad, ctxVan(lijst));
  koppelDiagnoses(blad, u);
  const meting = u.diagnoses.find((d) => d.detector === "meting");
  check("(A) de vorm heeft een groene waardemeting", meting?.lichten?.waarde === "groen", `${meting?.uitkomst} ${meting?.label} ${JSON.stringify(meting?.lichten)}`);
  const mr = vind(u.diagnoses, "MR-01");
  check("4a: opschalen onder break-even is rood (MR-01)", mr?.uitkomst === "rood", `${mr?.uitkomst} ${mr?.label}`);
  const kern = mr?.kern ? vulVerwijzingenIn(mr.kern, blad).tekst : "";
  check("4a: de kern noemt de marginale ROAS (2,67) onder break-even (3,33)", /marginale ROAS 2,67x, onder break-even bij de aangenomen marge 3,33x/.test(kern), kern);
  const regels = speeltRegels(u.diagnoses, [], 6, (t) => vulVerwijzingenIn(t, blad).tekst);
  check("4a: de marginale ROAS staat bovenaan als hoofddiagnose in de samenvatting", /^- Hoofddiagnose: opschalen onder break-even.*marginale ROAS 2,67x, onder break-even/.test(regels[0] ?? ""), regels.join(" | "));
  const k = mr?.gevolgen.kandidaatActies[0];
  check("4a (les vorige ronde): budget blijft budget, het doel van de biedstrategie wordt niet verlaagd", !!k && /budget/i.test(k.ingreep) && !/doel\w*\s+(?:verlag|omlaag)|verlaag\w*\s+(?:het\s+)?doel/i.test(`${k.ingreep} ${k.bijMislukking}`) && /doel van de biedstrategie (?:niet veranderen|blijft staan)/.test(`${k.ingreep} ${k.bijMislukking}`), `${k?.ingreep} || ${k?.bijMislukking}`);

  // Na de focusmaand zelf het budget verlaagd: evalueren, niet opnieuw adviseren (les vorige ronde: geen advies over wat al hersteld is).
  const u2 = stelDiagnoses(opschalingBlad(lijst), ctxVan(lijst, { wijzigingen: [verlaging17] }));
  const k2 = vind(u2.diagnoses, "MR-01")?.gevolgen.kandidaatActies[0];
  check("4a: een eigen budgetverlaging na de focusmaand wordt geëvalueerd, met de evaluatiedatum", !!k2 && k2.laag === "evaluatie" && /evalueren/.test(k2.ingreep) && /2026-12-31/.test(k2.wanneer) && !/terugbrengen/.test(k2.ingreep), `${k2?.laag} ${k2?.ingreep} ${k2?.wanneer}`);

  // Tegenvoorbeelden.
  const matig = opschaling({ novKosten: 13000, novWaarde: 150000 });
  check("4a tegen: kosten +30% is geen opschaling: geen MR-01", !vind(stelDiagnoses(opschalingBlad(matig), ctxVan(matig)).diagnoses, "MR-01"));
  const goed = opschaling({ novWaarde: 200000 });
  const mrGoed = vind(stelDiagnoses(opschalingBlad(goed), ctxVan(goed)).diagnoses, "MR-01");
  check("4a tegen: marginaal boven break-even (5,33) is groen, zonder actie", mrGoed?.uitkomst === "groen" && mrGoed.gevolgen.kandidaatActies.length === 0, `${mrGoed?.uitkomst} ${mrGoed?.label}`);

  // 4e: waardebieden zonder doel.
  const wd = vind(u.diagnoses, "WD-01");
  const wdTekst = wd ? vulVerwijzingenIn(wd.toelichting, blad).tekst : "";
  check("4e: de campagne op Max. conversiewaarde zonder doel, 35% van de kosten, onder de ROAS van het account: oranje", wd?.uitkomst === "oranje" && wd.campagnes?.[0] === KORVEN, `${wd?.uitkomst} ${wd?.label}`);
  check("4e: de week van 23 november (ROAS 1,45) staat erbij, onder break-even", /2026-11-23 t\/m 2026-11-29[^;]*1,45x/.test(wdTekst), wdTekst);
  check("4e: het doel na de piek, niet nu", /na de piek/.test(wd?.gevolgen.kandidaatActies[0]?.wanneer ?? ""), wd?.gevolgen.kandidaatActies[0]?.wanneer);
  // Les vorige ronde (#50): een doel dat er nu al staat, krijgt geen advies.
  const metDoel = opschaling({ korvenDoel: 5 });
  check("4e tegen (les #50): staat er vandaag al een doel op de campagne, dan geen WD-01", !vind(stelDiagnoses(opschalingBlad(metDoel), ctxVan(metDoel)).diagnoses, "WD-01"));

  // 7: de ombouw van Performance Max.
  const h = herstructureringen(campagneMaandenUitRijen(invoerVan(lijst).campagnes), FOCUS);
  const pmax = h.find((x) => x.type === "PERFORMANCE_MAX");
  check("7: de Smart Shopping-campagne is vervangen door de nieuwe Performance Max (omgebouwd)", !!pmax && isOmgebouwd(pmax) && pmax.paren.some((p) => p.nieuw === PMAX_NIEUW && p.oud.includes(PMAX_OUD)), JSON.stringify(pmax));
  check("7 tegen: Search is niet omgebouwd (een nieuwe campagne zonder gestopte met hetzelfde thema)", !h.some((x) => x.type === "SEARCH" && isOmgebouwd(x)), JSON.stringify(h));
}

// 7: de kopregel met ROAS en waarde jaar op jaar, en "omgebouwd" in plaats van "daling in TYPE".
{
  const maandreeks = {
    focusMaand: "2026-11", focus: { kosten: 25000, conversies: 160, waarde: 160000, roas: 6.4 },
    vorigJaar: { maand: "2025-11" }, spreiding: { roas: null }, buiten: { roas: false },
    yoy: { impressies: -41.2, klikken: -10, kosten: 24.3, conversies: -2, waarde: -6.4, roas: -24.7, waardePerConversie: -4.5 },
  } as unknown as MaandreeksAnalyse;
  const types = [
    { type: "PERFORMANCE_MAX", nu: { conversies: 80 }, vorigJaar: { conversies: 150 }, impressiesPct: -60, conversiesPct: -46, kostenPct: -10, impressiesVerschil: -900000 },
    { type: "SEARCH", nu: { conversies: 95 }, vorigJaar: { conversies: 30 }, impressiesPct: 40, conversiesPct: 290, kostenPct: 200, impressiesVerschil: 100000 },
  ] as never;
  const zonder = bouwSamenvatting({ maandreeks, types, aanbevelingen: [], stappenZonderData: [], valuta: "EUR" });
  const met = bouwSamenvatting({ maandreeks, types, aanbevelingen: [], stappenZonderData: [], valuta: "EUR", omgebouwd: [{ type: "PERFORMANCE_MAX" }] });
  check("7: de kopregel noemt conversiewaarde en ROAS jaar op jaar", /Tegen 2025-11: conversies -2,0%, conversiewaarde -6,4%, ROAS -24,7%, kosten \+24,3%/.test(zonder), zonder);
  check("7: bij een ombouw zegt de kop 'omgebouwd' met het totaal, niet 'daling in PERFORMANCE_MAX'", /PERFORMANCE_MAX omgebouwd .*het totaal conversies -2,0%/.test(met) && !/zit in PERFORMANCE_MAX|in conversies in PERFORMANCE_MAX/.test(met), met);
  check("7 tegen: zonder ombouw blijft de daling per type staan", /in conversies in PERFORMANCE_MAX \(150,0 naar 80,0\)/.test(zonder), zonder);
  // Bij een kapotte waarde verdwijnen waarde en ROAS uit de kopregel zonder losse procenttekens.
  const kop = met.split("\n").filter((r) => r.startsWith("- Tegen"));
  const verborgen = cijferregelsVoorMeting(kop, true);
  check("7: met een rode meting gaan waarde en ROAS jaar op jaar weg, zonder los '%'", verborgen.length === 1 && !/ROAS|conversiewaarde|\s%|,\s*,|%%/.test(verborgen[0]) && /conversies -2,0%, kosten \+24,3%/.test(verborgen[0]), verborgen.join(" | "));
}

// 7: D13 over de getoetste set (twee nieuwe grote campagnes die nog niet drie van de vijf maanden draaien).
{
  const oud = (naam: string): Camp => ({ naam, type: "SEARCH", strategie: "TARGET_ROAS", doel: 5, per: (m) => (m >= "2026-07" ? [2000, 10, 20000] : null) });
  const jong = (naam: string): Camp => ({ naam, type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", per: (m) => (m >= "2026-10" ? [9000, 60, 90000] : null) });
  const lijst = [oud("Search Alfa Tafels"), oud("Search Beta Korven"), oud("Search Gamma Kussens"), jong(KORVEN), jong(NIEUW_GROOT)];
  const blad = bouwFeitenblad(invoerVan(lijst));
  const d = diagnoseSlimBieden(blad, { strategieen: strategieenVan(lijst), wanneer: "deze maand" });
  check("7: D13 zegt nooit 'geen enkele campagne' bij twee nieuwe grote campagnes", !/geen enkele campagne/.test(d.label) && /getoetste campagnes/.test(d.label), d.label);
  const tekst = vulVerwijzingenIn(d.toelichting, blad).tekst;
  check("7: de jonge campagnes staan apart, met hun conversies in de focusmaand", tekst.includes(`"${KORVEN}"`) && /jonge campagnes/.test(tekst), tekst);
  check("7: de jonge set draagt meer dan de helft van de kosten: geen accountbreed label", /grootste deel van de kosten zit in jonge campagnes/.test(d.label), d.label);
  const zonderJong = [oud("Search Alfa Tafels"), oud("Search Beta Korven"), oud("Search Gamma Kussens")];
  const d2 = diagnoseSlimBieden(bouwFeitenblad(invoerVan(zonderJong)), { strategieen: strategieenVan(zonderJong), wanneer: "deze maand" });
  check("7 tegen: zonder jonge campagnes blijft 'geen enkele campagne haalt' (de vorige regel)", /geen enkele campagne haalt/.test(d2.label), d2.label);
}

// ═════════════════════════════════════════════════════════════════════════════
// B. Een webshop met alleen Performance Max (de vorm van het derde account): één schone aankoopactie draagt vrijwel alle
//    waarde, de kolom Conversies telt daarnaast een winkelwagen en een productpagina (secundair, toch meetellend), twee
//    primaire acties zonder één conversie in twaalf maanden, en in de piek vast op het dagbudget.
// ═════════════════════════════════════════════════════════════════════════════

const FLES_OUD = "Kruiken Catalogus A";
const FLES_NIEUW = "Kruiken Catalogus B";
const VERKOOP = "Actie Seizoen";
const AANKOOP = "Winkel Aankoop";
const WAGEN = "web winkelwagen";
const PAGINA = "web kruikenpagina";
const STIL = "Aankoop (oude checkout-tag)";
const GA4 = "web aankoop GA4";

function webshop(opts: { budget?: number; novKosten?: number; verkoopVlak?: boolean } = {}): Camp[] {
  // Twee campagnes van 40 per dag in november (samen 2.376, 99% van 2 x 40 x 30); het voorjaar vrijwel stil, dus november
  // valt binnen de spreiding van twaalf maanden.
  const nov = opts.novKosten ?? 2376;
  const STIL_VOORJAAR: Record<string, number> = { "2026-02": 900, "2026-03": 700, "2026-04": 800 };
  const k = (m: string) => (m === "2025-11" ? 5000 : m === "2026-11" ? nov : STIL_VOORJAAR[m] ?? 3000);
  const p = (kosten: number): [number, number, number] => { const a = kosten / 12; return [kosten, a * 2.95, a * 58 + a * 0.2]; };
  return [
    { naam: FLES_OUD, type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", status: "PAUSED", per: (m) => (m <= "2026-08" ? p(k(m) / 2) : null) },
    { naam: FLES_NIEUW, type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: opts.budget ?? 40, redenen: "BUDGET_CONSTRAINED", aanbevolen: 80, per: (m) => (m >= "2026-10" ? p(k(m) / 2) : null) },
    // verkoopVlak: de tweede campagne kostte vorig jaar in november evenveel als nu; de daling zit dan in de catalogus (A naar B).
    { naam: VERKOOP, type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: opts.budget ?? 40, redenen: "BUDGET_CONSTRAINED", aanbevolen: 80, per: (m) => p((opts.verkoopVlak && m === "2025-11" ? nov : k(m)) / 2) },
  ];
}
const ACTIE_RIJEN: R[] = [
  { conversion_action_id: "11", name: AANKOOP, category: "PURCHASE", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED", last_request_at: "2026-12-18 10:00:00" },
  { conversion_action_id: "12", name: WAGEN, category: "DEFAULT", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: false, include_in_conversions_metric: false, status: "ENABLED" },
  { conversion_action_id: "13", name: PAGINA, category: "DEFAULT", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: false, include_in_conversions_metric: false, status: "ENABLED" },
  { conversion_action_id: "14", name: STIL, category: "PURCHASE", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED", last_request_at: "2025-06-01 10:00:00" },
  { conversion_action_id: "15", name: GA4, category: "PURCHASE", type: "GOOGLE_ANALYTICS_4_PURCHASE", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED" },
];
/** De acties per maand, uit de accountrijen: aankopen (waarde 58 per stuk), winkelwagen (1,6 per aankoop) en productpagina. */
function actieMaanden(account: readonly R[], aankoopDeel = 1): R[] {
  return account.flatMap((r) => {
    const a = Number(r.conversions) / 2.95;
    const totaalWaarde = Number(r.conversions_value);
    return [
      { month: r.month, conversion_action_id: "11", conversion_action_name: AANKOOP, conversions: rond(a), conversions_value: rond(totaalWaarde * aankoopDeel - 0.2 * a * aankoopDeel) },
      { month: r.month, conversion_action_id: "12", conversion_action_name: WAGEN, conversions: rond(a * 1.45), conversions_value: rond(0.15 * a + totaalWaarde * (1 - aankoopDeel)) },
      { month: r.month, conversion_action_id: "13", conversion_action_name: PAGINA, conversions: rond(a * 0.35), conversions_value: rond(0.05 * a) },
      { month: r.month, conversion_action_id: "14", conversion_action_name: STIL, conversions: 0, conversions_value: 0 },
      { month: r.month, conversion_action_id: "15", conversion_action_name: GA4, conversions: 0, conversions_value: 0 },
    ];
  });
}
function webshopKeten(lijst: Camp[], opts: { aankoopDeel?: number; instellingen?: R | null } = {}) {
  const inv = invoerVan(lijst);
  const maanden = actieMaanden(inv.account, opts.aankoopDeel ?? 1);
  const blad = bouwFeitenblad({ ...inv, conversieactieMaanden: maanden, conversieactieCategorieen: ACTIE_RIJEN });
  const u = stelDiagnoses(blad, ctxVan(lijst, {
    conversieacties: conversieactiesUitRijen(ACTIE_RIJEN, maanden, { focusMaand: FOCUS }), conversieactieMaanden: maanden, conversieactieCategorieen: ACTIE_RIJEN,
    accountInstellingen: opts.instellingen ?? null,
  }));
  koppelDiagnoses(blad, u);
  return { blad, u, maanden };
}

{
  const { blad, u } = webshopKeten(webshop());
  const meting = u.diagnoses.find((d) => d.detector === "meting")!;
  check("6b: de waarde komt schoon uit de aankoopactie: het waardelicht is niet rood", meting.lichten?.waarde !== "rood" && !!meting.lichten?.waardeSchoon, `${meting.uitkomst} ${meting.label} ${JSON.stringify(meting.lichten)}`);
  check("6b: de waarde is geen verborgen stuurmaat (ROAS mag in de samenvatting)", !waardeVerborgen(meting.uitkomst === "rood", meting.lichten), JSON.stringify(meting.lichten));
  const regel = aankoopRegel(meting, blad) ?? "";
  check("6b: de samenvatting noemt de aankopen en de ROAS op aankopen", /aankopen 198(,\d+)?/.test(regel) && /ROAS op aankopen 4,8\dx/.test(regel), regel);
  check("6c: de stille tag zonder één conversie in twaalf maanden is een opruimpunt, geen rode telling", meting.lichten?.telling !== "rood" && !/stuurde al meer dan dertig dagen niets/.test(meting.toelichting), `${meting.lichten?.telling} ${meting.toelichting.slice(0, 300)}`);
  const tekst = vulVerwijzingenIn(meting.toelichting, blad).tekst;
  check("6c: meetellend uit de tellingen: de secundaire winkelwagen telt mee, de primaire tag zonder conversies niet", /secundair in de instellingen, maar tellen in november 2026 wel mee/.test(tekst) && tekst.includes(`"${WAGEN}"`) && /opruimpunt/.test(tekst) && /Meetellend in de kolom Conversies \(uit de tellingen\):/.test(tekst) && !new RegExp(`Meetellend in de kolom Conversies[^;]*"${STIL.replace(/[()]/g, "\\$&")}"`).test(tekst), tekst);
  check("6c: GA4 en de tag tellen niet 'allebei' mee als alleen de tag conversies had", !/GA4-import en een Google-tag tellen allebei/.test(tekst), tekst);
  const herstel = meting.gevolgen.kandidaatActies[0];
  check("6: de meetactie is geen leadtekst bij een webshop zonder leads", !!herstel && !/leadwaarde|leads en verkopen scheiden/.test(herstel.ingreep) && /campagnedoel|conversiedoel/.test(herstel.ingreep), herstel?.ingreep);

  // 4b: het budgetplafond in de piek.
  const bp = vind(u.diagnoses, "BP-01");
  check("4b: een rode of oranje budgetdiagnose (BP-01) op het plafond", !!bp && (bp.uitkomst === "rood" || bp.uitkomst === "oranje") && (bp.campagnes ?? []).includes(VERKOOP), `${bp?.uitkomst} ${bp?.label}`);
  check("4b: in de piek, met meer dan de helft van de kosten op het plafond: rood", bp?.uitkomst === "rood", bp?.uitkomst);
  check("4b: boven break-even: afschalen is verboden", !!bp?.gevolgen.verboden.includes("geen_afschalen_op_budgetplafond"), JSON.stringify(bp?.gevolgen.verboden));
  check("4b: de kandidaat verhoogt het budget in stappen, niet het doel", /dagbudget in stappen van hooguit 20% verhogen/.test(bp?.gevolgen.kandidaatActies[0]?.ingreep ?? ""), bp?.gevolgen.kandidaatActies[0]?.ingreep);
  const keuze = kiesActies({ aanbevelingen: [{ handeling: "Beperk verdere schaal tot de meting op orde is", object: "Account", doel: "", risico: "", voorwaarde: "deze maand", beslisregel: "" } as never], diagnoses: u.diagnoses });
  check("4b: 'beperk verdere schaal' wordt geweigerd, met de reden", !keuze.rijen.some((r) => /beperk verdere schaal/i.test(r.ingreep)) && keuze.geweigerd.some((g) => g.regel === "BP-01"), JSON.stringify(keuze.geweigerd));
  check("4b: 'bewust niet' zegt waarom", nietDoenRegels(u.diagnoses).some((r) => /Niet afschalen/.test(r)));

  // 7: de mix bij één type, en de structuur zonder leden.
  const mix = u.diagnoses.find((d) => d.detector === "mix")!;
  check("7: geen 'niet breed over het account' bij 100% Performance Max", !/niet breed over het account/.test(mix.label) && /per campagne/.test(mix.label), mix.label);
  check("7: de vervangen campagne is samengevoegd met haar opvolger", new RegExp(`"${FLES_NIEUW}" \\(vervangt "${FLES_OUD}"`).test(mix.toelichting), mix.toelichting);
  check("7: de mix verbiedt de markt niet meer op een tautologie", !mix.gevolgen.verboden.includes("geen_markt_zonder_typeontleding"));
  const st = u.diagnoses.find((d) => d.detector === "structuur")!;
  check("7: geen 'de minste: .' en geen groen oordeel zonder getoetste campagnes", !/de minste: \./.test(`${st.toelichting} ${st.redenNietBeoordeeld ?? ""}`) && st.uitkomst === "niet_beoordeeld", `${st.uitkomst} ${st.label} ${st.toelichting}`);

  // Les: niet doorschieten. De schone waarde maakt de ROAS bruikbaar, niet de waarde per conversie (de noemer telt de
  // tussenstappen): geen orderwaarde en geen "kosten per order boven de band" uit die waarde.
  check("6 tegen (overshoot): geen orderwaarde uit de waarde per conversie bij een gemengde telling", !u.diagnoses.some((d) => d.detector === "orderwaarde" && /kosten per order boven/.test(d.label)), u.diagnoses.filter((d) => d.detector === "orderwaarde").map((d) => `${d.uitkomst} ${d.label}`).join(" | "));

  // Tegenvoorbeelden.
  const ruim = webshopKeten(webshop({ budget: 64 }));
  const klein: Camp = { naam: "PMax Klein Proef", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 1, redenen: "BUDGET_CONSTRAINED", per: (m) => (m >= "2026-06" ? [30, 2.7, 170] : null) };
  const metKlein = webshopKeten([...webshop({ budget: 64 }), klein]);
  check("4b tegen (overshoot): één kleine campagne op haar plafond (1% van de kosten) is geen budgetplafond van het account", !vind(metKlein.u.diagnoses, "BP-01"), vind(metKlein.u.diagnoses, "BP-01")?.toelichting);
  check("4b tegen: kosten op 62% van het dagbudget is geen plafond", !vind(ruim.u.diagnoses, "BP-01"));
  // Het dagbudget is de stand van vandaag: na een verlaging sinds de focusmaand zegt het niets over het plafond van toen
  // (naspeling op een echt account: een budget dat na de focusmaand sterk verlaagd was, gaf een benutting van ruim 300%).
  const verlaagd = webshopKeten(webshop({ budget: 8 }));
  check("4b tegen: kosten ver boven dagbudget maal dagen (budget sindsdien verlaagd): geen plafondoordeel", !vind(verlaagd.u.diagnoses, "BP-01"));
  const tellingRood = webshopKeten(webshop(), { instellingen: { auto_tagging_enabled: false } });
  const mRood = tellingRood.u.diagnoses.find((d) => d.detector === "meting")!;
  check("6b: een rode telling (tagging uit) maakt een schone aankoopwaarde niet rood (meting-lichten:158)", mRood.lichten?.telling === "rood" && mRood.lichten?.waarde !== "rood", JSON.stringify(mRood.lichten));
  const gemengd = webshopKeten(webshop(), { aankoopDeel: 0.8, instellingen: { auto_tagging_enabled: false } });
  const mGemengd = gemengd.u.diagnoses.find((d) => d.detector === "meting")!;
  check("6b tegen: 80% uit aankopen is niet schoon: bij een rode telling blijft de waarde rood (de oude regel)", mGemengd.lichten?.waarde === "rood" && !mGemengd.waardeUitAankopen, JSON.stringify(mGemengd.lichten));
}

// De lichten zelf (meting-lichten.ts:158) en hun verboden.
{
  const oud = stelLichtenSamen({ tel: "rood", waarde: "groen", actiesBekend: true, waardeTelt: true });
  const schoon = stelLichtenSamen({ tel: "rood", waarde: "groen", actiesBekend: true, waardeTelt: true, waardeSchoon: true });
  check("6b tegen: zonder schone waarde blijft 'telling rood dus waarde rood' (M15)", oud.waarde === "rood");
  check("6b: met een schone waarde blijft de waarde groen naast een rode telling", schoon.waarde === "groen");
  const v = meetgevolgen(schoon);
  check("6b: een rode telling verbiedt nog steeds het oordeel op de kolom, niet de ROAS", v.verboden.includes("geen_conversieoordeel") && !v.verboden.includes("geen_roas_advies"), JSON.stringify(v.verboden));
}

// BP-01 zonder rendement boven break-even: geen verbod op afschalen; en een opschaling onder break-even gaat voor.
{
  const lijst = webshop();
  const { blad } = webshopKeten(lijst);
  const strat = strategieenVan(lijst);
  const onder = diagnoseBudgetplafond(blad, { strategieen: strat, piek: true, lichten: { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true }, waardeSchoon: true, wanneer: "deze maand", marginaalOnder: true });
  check("4b tegen: een opschaling die marginaal onder break-even rendeerde: geen budgetverhoging en geen verbod op afschalen", !!onder && onder.gevolgen.kandidaatActies.length === 0 && !onder.gevolgen.verboden.includes("geen_afschalen_op_budgetplafond"), JSON.stringify(onder?.gevolgen));
}

// ═════════════════════════════════════════════════════════════════════════════
// C. Een meubelzaak met leads en een verkoopimport (de vorm van het eerste account).
// ═════════════════════════════════════════════════════════════════════════════

// 4c: D8 zegt geen "geen kans" bij een topcampagne op verkopen met groot verlies op budget.
{
  const TOF = "Search Kappa Top";
  const lijst: Camp[] = [
    { naam: TOF, type: "SEARCH", strategie: "MANUAL_CPC", per: (m) => [3000, 40, 9000] },
    { naam: "Search Lambda [BOF]", type: "SEARCH", strategie: "MANUAL_CPC", per: (m) => [4000, 30, 6000] },
  ];
  const isRij = (m: string, verlies: number) => ({ campaign_name: TOF, month: `${m}-01`, impressions: 1000, search_impression_share: 0.25, search_budget_lost_is: verlies, search_rank_lost_is: 0.05 });
  const blad = bouwFeitenblad(invoerVan(lijst, { impressieAandeel: ["2026-09", "2026-10", "2026-11"].map((m) => isRij(m, 0.72)) }));
  const lichten = { telling: "oranje" as const, waarde: "rood" as const, waardeTelt: true, actiesBekend: true };
  const top = [{ campagne: TOF, verkopen: 12, roas: 3.5 }, { campagne: "Search Lambda [BOF]", verkopen: 5, roas: 1.4 }];
  const oud = diagnoseBudget(blad, { lichten, leads: true, wanneer: "deze maand" });
  check("(4c) de vorm: zonder topgegevens 'geen kans om op te schalen' (de oude uitkomst)", oud.some((d) => /geen kans om op te schalen/.test(d.label) && d.campagnes?.includes(TOF)), oud.map((d) => d.label).join(" | "));
  const nieuw = diagnoseBudget(blad, { lichten, leads: true, wanneer: "deze maand", topVerkopen: top, breakEvenOnder: 2 });
  const kans = nieuw.find((d) => d.campagnes?.includes(TOF));
  check("4c: een topcampagne op verkopen die ruim 70% op budget verliest, is een kans gemeten op verkopen", kans?.uitkomst === "oranje" && /topcampagne op gemeten verkopen/.test(kans.label) && /ROAS op verkopen/.test(kans.gevolgen.kandidaatActies[0]?.ingreep ?? ""), `${kans?.uitkomst} ${kans?.label}`);
  check("4c: en nergens 'geen kans' op die campagne", !nieuw.some((d) => /geen kans/.test(d.label) && d.campagnes?.includes(TOF)), nieuw.map((d) => d.label).join(" | "));
  const onder = diagnoseBudget(blad, { lichten, leads: true, wanneer: "deze maand", topVerkopen: [{ campagne: TOF, verkopen: 12, roas: 1.5 }], breakEvenOnder: 2 });
  check("4c tegen: onder break-even op verkopen blijft het 'geen kans'", onder.some((d) => /geen kans om op te schalen/.test(d.label) && d.campagnes?.includes(TOF)), onder.map((d) => d.label).join(" | "));
}

// 4d: de kansen met de onderkant, en de band oplopend.
{
  const camps = ["Alfa TOF", "Alfa BOF", "Shopping Alfa", "Beta BOF", "Gamma TOF", "Delta Herhaling"];
  const roas: Record<string, number> = { "Alfa TOF": 1.85, "Alfa BOF": 1.4, "Shopping Alfa": 1.28, "Beta BOF": 1.6, "Gamma TOF": 3.75, "Delta Herhaling": 0 };
  const kosten: Record<string, number> = { "Alfa TOF": 3000, "Alfa BOF": 2500, "Shopping Alfa": 2000, "Beta BOF": 1500, "Gamma TOF": 2000, "Delta Herhaling": 500 };
  const maanden = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const campagnes = maanden.flatMap((m) => camps.map((c) => ({ month: `${m}-01`, campaign_name: c, cost: kosten[c] })));
  const actieMaanden = maanden.flatMap((m) => camps.filter((c) => roas[c] > 0).map((c) => ({ month: `${m}-01`, campaign_name: c, conversion_action_id: "1", conversion_action_name: "Telefoonverkoop", conversions: 2, conversions_value: kosten[c] * roas[c] })));
  const k = bouwKansen({ focusMaand: FOCUS, valuta: "USD", campagnes, actieMaanden, acties: [{ conversion_action_id: "1", name: "Telefoonverkoop", category: "PURCHASE" }], metingRood: false, vandaag: "2026-12-19", marge: { fractie: 0.3, opgegeven: false } });
  const onder = k.find((x) => x.soort === "onder_break_even");
  // Onder 2,00 bij elke marge, met verkopen: 3000 + 2500 + 2000 + 1500 = 9.000 per maand, 54.000 over zes maanden, 78,3% van 69.000
  // (de vorm van de jury: "bedrag (aandeel) in N campagnes onder ROAS 2,00"); de remarketing zonder één verkoop apart.
  check("4d: de onderkant staat er, met som en aandeel in de kosten", !!onder && /US\$\s54\.000 \(78,3% van de kosten\) in 4 campagnes onder ROAS 2,00/.test(onder.onderbouwing), onder?.onderbouwing);
  check("4d: een campagne zonder één verkoop staat er apart bij, met haar kosten", !!onder && /daarnaast zonder één gemeten verkoop: Delta Herhaling \(US\$\s3\.000\)/.test(onder.onderbouwing), onder?.onderbouwing);
  check("4d: de campagne boven break-even hoort er niet bij", !!onder && !/Gamma TOF/.test(onder.onderbouwing));
  check("4d: de band oplopend (2,00 tot 3,33), nooit '3,33 tot 2,00'", k.every((x) => !/3,33 tot 2,00/.test(x.onderbouwing)) && k.some((x) => /ROAS 2,00 \(bij 50% marge\) tot 3,33 \(bij 30% marge\)/.test(x.onderbouwing)), k.map((x) => x.onderbouwing).join(" || "));
  const zonderMarge = bouwKansen({ focusMaand: FOCUS, valuta: "USD", campagnes, actieMaanden, acties: [{ conversion_action_id: "1", name: "Telefoonverkoop", category: "PURCHASE" }], metingRood: false, vandaag: "2026-12-19" });
  check("4d tegen: zonder marge geen onderkant (geen break-even, geen oordeel)", !zonderMarge.some((x) => x.soort === "onder_break_even"));
}

// 6a: een (import)actie telt pas als verkoopactie vanaf 5% van de importwaarde.
{
  const rijen: R[] = [
    { name: "Telefoonverkoop", conversion_action_id: "1", category: "PURCHASE", type: "UPLOAD_CLICKS", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED" },
    { name: "Telefoongesprek", conversion_action_id: "2", category: "CONTACT", type: "UPLOAD_CLICKS", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED" },
    { name: "Chat", conversion_action_id: "3", category: "CONTACT", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED" },
  ];
  const maanden = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [
    { month: `${m}-01`, conversion_action_id: "1", conversion_action_name: "Telefoonverkoop", conversions: m === "2026-11" ? 1 : 8, conversions_value: m === "2026-11" ? 5000 : 50000 },
    { month: `${m}-01`, conversion_action_id: "2", conversion_action_name: "Telefoongesprek", conversions: 70, conversions_value: 7 },
    { month: `${m}-01`, conversion_action_id: "3", conversion_action_name: "Chat", conversions: 50, conversions_value: 1000 },
  ]);
  const b = batchImport({ focusMaand: FOCUS, acties: conversieactiesUitRijen(rijen, maanden, { focusMaand: FOCUS }), actieMaanden: maanden });
  check("6a: de batch noemt de echte verkoopimport", !!b && b.acties.includes("Telefoonverkoop"), JSON.stringify(b));
  check("6a: een telefoonimport met een fractie van de waarde heet geen verkoop", !!b && !b.acties.includes("Telefoongesprek"), JSON.stringify(b?.acties));
}

// 6d: geen maanddoel zolang er geen doel van de klant is.
{
  const f = { metric: "conversions", severity: "critical", benchmark_type: "monthly_target", target_value: 61.5, current_value: 80.25 } as unknown as Finding;
  const zonder = zonderDoelZonderKlantdoel(f, false);
  check("6d: zonder doel van de klant geen 'maanddoel' en geen kritiek op volume", zonder.benchmark_type == null && zonder.target_value == null && zonder.severity === "high", JSON.stringify(zonder));
  const met = zonderDoelZonderKlantdoel(f, true);
  check("6d tegen: met een doel van de klant ongewijzigd", met.benchmark_type === "monthly_target" && met.target_value === 61.5 && met.severity === "critical");
  const vorig = zonderDoelZonderKlantdoel({ ...f, benchmark_type: "previous_month" } as Finding, false);
  check("6d tegen: een vorige maand als maatstaf blijft (geen doel)", vorig.benchmark_type === "previous_month");
}

// 6: één waarheid over de ROAS in "bewust niet" als de waarde uit verkopen komt.
{
  const d = (over: Partial<Diagnose>): Diagnose => ({ id: "D2", regel: "A-01", detector: "meting", uitkomst: "rood", label: "x", toelichting: "", bewijs: [], zekerheid: "hoog", gevolgen: { verboden: ["geen_roas_advies", "geen_conversieoordeel"], verplicht: [], vragen: [], kandidaatActies: [] }, ...over });
  const metVerkopen = nietDoenRegels([d({ waardeUitVerkopenSinds: "2026-07" })]).join(" ");
  check("6: 'bruikbaar als ROAS op verkopen' en 'geen bruikbare stuurmaat' niet samen", !/geen bruikbare stuurmaat/.test(metVerkopen) && /ROAS op verkopen \(bij de kansen\) is wel bruikbaar/.test(metVerkopen), metVerkopen);
  check("6 tegen: zonder waarde uit verkopen de oude zin", /geen bruikbare stuurmaat/.test(nietDoenRegels([d({})]).join(" ")));
}

// 7: D6 drukt de lat af waarmee gerekend wordt (de bovenkant van de band min 20%).
{
  const lijst: Camp[] = [
    { naam: "PMax Kruiken Groot", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSIONS", per: () => [3000, 650, 3000 * 4] },
    { naam: "PMax Kruiken Klein", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSIONS", per: () => [1000, 200, 4000] },
  ];
  const prijzen = Array.from({ length: 8 }, (_, i) => ({ date: "2026-11-15", campaign_name: "PMax Kruiken Groot", product_item_id: `kruik-${i}`, mc_price: 32, cost: 40 }));
  const isRij = (m: string) => ({ campaign_name: "PMax Kruiken Groot", month: `${m}-01`, impressions: 1000, search_impression_share: 0.3, search_budget_lost_is: 0.68, search_rank_lost_is: 0.02 });
  const blad = bouwFeitenblad(invoerVan(lijst, { productLabels: prijzen, impressieAandeel: ["2026-09", "2026-10", "2026-11"].map(isRij) }));
  const D = diagnoseBudget(blad, { lichten: { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true }, leads: false, wanneer: "deze maand" });
  const tekst = D.map((d) => vulVerwijzingenIn(d.toelichting, blad).tekst).join(" ");
  // AOV 32, marge 30%: band boven 32 * 0,3 * 0,5 = 4,80; de lat 4,80 * 0,8 = 3,84.
  check("7: D6 noemt de lat waarmee gerekend wordt (3,84), niet de bovenkant van de band (4,80)", /de lat €\s?3,84/.test(tekst) && !/de lat[^;]*4,80/.test(tekst), tekst);
}

// 7: de mix met meer types blijft de ontleding per type (tegenvoorbeeld).
{
  const lijst: Camp[] = [
    { naam: "Search Merk", type: "SEARCH", strategie: "MANUAL_CPC", per: (m) => (m === "2025-11" ? [1000, 50, 5000] : [1000, 52, 5200]) },
    { naam: "Shopping Alles", type: "SHOPPING", strategie: "MANUAL_CPC", per: (m) => (m === "2025-11" ? [3000, 150, 15000] : m === "2026-11" ? [3000, 60, 6000] : [3000, 140, 14000]) },
  ];
  const m = diagnoseMix(bouwFeitenblad(invoerVan(lijst)));
  check("7 tegen: met twee types blijft 'zit vooral in SHOPPING' (de vorige regel)", /zit vooral in SHOPPING/.test(m.label), m.label);
  const st = diagnoseStructuur(bouwFeitenblad(invoerVan(lijst)), { strategieen: strategieenVan(lijst), metingRood: false, piek: false });
  check("7 tegen: met getoetste campagnes blijft het groene oordeel met de minste bij naam", st.uitkomst === "groen" && /de minste: "/.test(st.toelichting), `${st.uitkomst} ${st.toelichting}`);
}

// ═════════════════════════════════════════════════════════════════════════════
// R. De review van 19 december 2026 op deze ronde: elk punt met zijn tegenvoorbeeld, en de tegenvoorbeelden hierboven blijven.
// ═════════════════════════════════════════════════════════════════════════════

/** Een pure webshop: één Shopping-campagne, één aankoopactie; per maand 60 aankopen op 2.000 kosten. */
function pureWebshop(opts: { aov?: (m: string) => number; maanden?: readonly string[] } = {}) {
  const lijst: Camp[] = [{ naam: "Shopping Alles", type: "SHOPPING", strategie: "TARGET_ROAS", doel: 3, budget: 200, per: (m) => ((opts.maanden ?? MAANDEN).includes(m) ? [2000, 60, 60 * (opts.aov?.(m) ?? 100)] : null) }];
  const inv = invoerVan(lijst);
  const maanden: R[] = inv.account.map((r) => ({ month: r.month, conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: Number(r.conversions), conversions_value: Number(r.conversions_value) }));
  const acties: R[] = [{ conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED", last_request_at: "2026-12-18 10:00:00" }];
  const blad = bouwFeitenblad({ ...inv, conversieactieMaanden: maanden, conversieactieCategorieen: acties });
  const u = stelDiagnoses(blad, ctxVan(lijst, { conversieacties: conversieactiesUitRijen(acties, maanden, { focusMaand: FOCUS }), conversieactieMaanden: maanden, conversieactieCategorieen: acties }));
  koppelDiagnoses(blad, u);
  return { blad, u, meting: u.diagnoses.find((d) => d.detector === "meting")! };
}

// Punt 1: een schone herkomst (aankopen) schakelt de controle op de waarde niet uit.
{
  const diep = pureWebshop({ aov: (m) => (m === FOCUS ? 30 : 100) });
  check("R1: de focusmaand op 30% van de normale orderwaarde: de waarde is rood, ook met 100% uit aankopen", diep.meting.lichten?.waarde === "rood" && !diep.meting.lichten?.waardeSchoon && !diep.meting.waardeUitAankopen, `${diep.meting.uitkomst} ${diep.meting.label} ${JSON.stringify(diep.meting.lichten)}`);
  check("R1: dan geen 'bruikbaar (ROAS op aankopen)' en de waarde is verborgen", !/bruikbaar \(ROAS op aankopen\)/.test(diep.meting.label) && waardeVerborgen(diep.meting.uitkomst === "rood", diep.meting.lichten), diep.meting.label);
  check("R1: de reden staat erbij (de waarde per aankoop)", /waarde per aankoop (?:ver onder de mediaan|is meer dan drie keer)/.test(diep.meting.toelichting), diep.meting.toelichting);
  const nul = pureWebshop({ aov: (m) => (m === "2026-07" ? 0 : 100) });
  check("R1: een maand met aankopen en waarde 0: de waarde is rood, met verboden op de ROAS", nul.meting.lichten?.waarde === "rood" && nul.meting.gevolgen.verboden.includes("geen_roas_per_maand"), `${JSON.stringify(nul.meting.lichten)} ${JSON.stringify(nul.meting.gevolgen.verboden)}`);
  const kort = pureWebshop({ maanden: ["2026-08", "2026-09", "2026-10", "2026-11"] });
  check("R1: minder dan zes maanden: nooit groen", kort.meting.lichten?.waarde !== "groen" && !kort.meting.lichten?.waardeSchoon, JSON.stringify(kort.meting.lichten));
  const gezond = pureWebshop();
  check("R1 tegen: een stabiele webshop met 100% uit aankopen blijft groen en schoon", gezond.meting.lichten?.waarde === "groen" && !!gezond.meting.lichten?.waardeSchoon, JSON.stringify(gezond.meting.lichten));
  check("R2: bij 100% uit aankopen zonder tussenstappen geen aparte aankoopregel (herhaling van de kop)", aankoopRegel(gezond.meting, gezond.blad) === null, String(aankoopRegel(gezond.meting, gezond.blad)));
  // De webshop met tussenstappen (B) houdt zijn schone waarde: het tegenvoorbeeld van de ronde zelf.
  const b = webshopKeten(webshop()).u.diagnoses.find((d) => d.detector === "meting")!;
  check("R1 tegen (B): de gemengde telling met een stabiele waarde per aankoop blijft schoon", !!b.lichten?.waardeSchoon && b.lichten.waarde === "groen", JSON.stringify(b.lichten));
}

// Punt 2: de rode budgetdiagnose haalt de samenvatting; de aankoopregel alleen als hij iets toevoegt.
{
  const { blad, u } = webshopKeten(webshop());
  const tekst = renderKlantFormat({
    cijferregels: ["- November 2026: kosten 2.376, conversies 600.", "- Tegen 2025-11: conversies -50,0%, kosten -52,0%."],
    diagnoses: u.diagnoses, acties: kiesActies({ aanbevelingen: [], diagnoses: u.diagnoses }), onbesprokenVerliesposten: [], blad,
  });
  // Sinds de samenvoeging met verbeterpunt 3 (de Samenvatting herhaalt "In het kort" niet) staat een regel die bovenaan
  // al getoond wordt NIET nog eens onder "## Samenvatting": de klantsamenvatting is dus In het kort plus de Samenvatting.
  const delen = tekst.split("## Samenvatting");
  const samenvatting = `${delen[0] ?? ""}\n${delen[1]?.split("\n## ")[0] ?? ""}`;
  check("R2: het budgetplafond (BP-01, rood) staat in de Samenvatting", /budgetplafond/i.test(samenvatting), samenvatting);
  check("R2: de aankoopregel staat er bij een gemengde telling wel", /Op aankopen/.test(samenvatting), samenvatting);
  const regels = speeltRegels(u.diagnoses, [], 3);
  const bp = regels.findIndex((r) => /budgetplafond/i.test(r));
  const groen = regels.findIndex((r) => /per campagne ontleed|Schommeling|binnen de spreiding/i.test(r));
  check("R2: rood vóór groen in 'wat speelt'", bp >= 0 && (groen < 0 || bp < groen), regels.join(" | "));
  // Punt 12: één budgetregel; de topkans (A-13) op een campagne op het plafond valt weg.
  check("R12: geen tweede budgetregel (A-13) naast het plafond op dezelfde campagnes", !u.diagnoses.some((d) => d.regel === "A-13" && d.uitkomst === "oranje" && (d.campagnes ?? []).every((c) => [FLES_NIEUW, VERKOOP].includes(c))), u.diagnoses.filter((d) => d.regel === "A-13").map((d) => `${d.uitkomst} ${d.campagnes}`).join(" | "));
}

// Punt 3: een ingevoerd jaardoel is een doel van de klant.
{
  const met = (soort: string) => ({ forecast: { doelHerkomst: { conversions: { soort }, revenue: { soort: "standaard" }, adSpend: { soort: "standaard" } } } }) as never;
  check("R3: een absoluut jaardoel (conversies of omzet) telt als doel van de klant", klantJaardoelIngevoerd(met("absoluut")) && klantJaardoelIngevoerd(met("groei")));
  check("R3 tegen: een geschat of geen jaardoel telt niet", !klantJaardoelIngevoerd(met("standaard")) && !klantJaardoelIngevoerd(met("geen")) && !klantJaardoelIngevoerd(null));
  const bron = readFileSync(new URL("../../../app/api/analysis/monthly/route.ts", import.meta.url), "utf8");
  check("R3: de route geeft het ingevoerde jaardoel door aan de opslag", /klantdoelIngesteld: targetsIngesteld \|\| klantJaardoelIngevoerd\(targetResult\)/.test(bron));
}

// Punt 4: een verkoopimport in batches is geen schone waarde; een leadaccount rekent MR-01 op de verkoopwaarde. De vorm van de
// meubelzaak (__lf_vorm.ts): leads het hele jaar, vanaf juli een verkoopimport; oktober op 60% van de kosten, dus november +67%.
{
  const lmaanden = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [
    { month: `${m}-01`, campaign_name: LF_ALFA, conversion_action_name: "Chataanvraag", conversions: 40, conversions_value: 800 },
    { month: `${m}-01`, campaign_name: LF_ALFA, conversion_action_name: "Belverzoek", conversions: 30, conversions_value: 0 },
    ...(m >= "2026-07" ? [{ month: `${m}-01`, campaign_name: LF_ALFA, conversion_action_name: "Verkoop import", conversions: 5, conversions_value: 30000 }] : []),
  ]);
  const cats: R[] = [{ name: "Verkoop import", category: "PURCHASE", click_through_lookback_window_days: 60 }, { name: "Chataanvraag", category: "CONTACT" }, { name: "Belverzoek", category: "PHONE_CALL_LEAD" }];
  const actie = (naam: string, soort: string): Conversieactie => ({ naam, soort, primair: true, inConversies: true, actief: true, waarde: "dynamisch", telling: "elke conversie", nieuw: false, nieuwVanaf: null });
  const lacties = [actie("Verkoop import", "import (offline of extern)"), actie("Chataanvraag", "Google-tag op de website"), actie("Belverzoek", "telefoon")];
  const weekStarts = ["2026-08-31", "2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"];
  const basis = lfDiagnoseInvoer();
  const okt = (r: R) => (String(r.month).startsWith("2026-10") ? { ...r, cost: Number(r.cost) * 0.6 } : r);
  const keten = (batch: boolean) => {
    const blad = bouwFeitenblad({ ...basis, account: (basis.account as R[]).map(okt), campagnes: (basis.campagnes as R[]).map(okt), conversieactieMaanden: lmaanden, conversieactieCategorieen: cats });
    const weken = weekStarts.map((w, i) => ({ week_start: w, conversions_value: batch && i >= weekStarts.length - 2 ? 500 : 7000 }));
    return stelDiagnoses(blad, lfContext({ conversieactieMaanden: lmaanden, conversieacties: lacties, conversieactieCategorieen: cats, accountWeken: weken, conversieactiesBekend: true })).diagnoses;
  };
  const metBatch = keten(true);
  const mB = metBatch.find((d) => d.detector === "meting")!;
  const mrB = vind(metBatch, "MR-01");
  check("R4 (de vorm): leads plus een verkoopimport in batches, kosten ruim +50%", !!mB.waardeVoorlopig && !!mB.waardeUitVerkopenSinds, `${mB.label} ${mB.waardeVoorlopig} ${mB.waardeUitVerkopenSinds}`);
  check("R4: dan is MR-01 niet beoordeeld (de waarde van de maand is nog niet compleet), geen rood en geen terugbrengen", mrB?.uitkomst === "niet_beoordeeld" && /batches/.test(mrB.redenNietBeoordeeld ?? "") && mrB.gevolgen.kandidaatActies.length === 0, `${mrB?.uitkomst} ${mrB?.label} ${mrB?.redenNietBeoordeeld}`);
  const mr = vind(keten(false), "MR-01");
  check("R4 tegen: zonder batch rekent MR-01 op de verkoopwaarde, niet op de leadwaarde erbij", !!mr && mr.uitkomst !== "niet_beoordeeld" && /marginale ROAS op verkopen/.test(mr.kern ?? "") && /op verkopen \(alleen de waarde uit aankoop- en verkoopacties\)/.test(mr.toelichting), `${mr?.uitkomst} ${mr?.kern} ${mr?.toelichting}`);
}

// Punt 5: binnen de band is de actie afhankelijk van de marge; onder de band (of met de marge van de klant) terugbrengen.
{
  const lijst = opschaling();
  const mr = vind(stelDiagnoses(opschalingBlad(lijst), ctxVan(lijst)).diagnoses, "MR-01")!;
  const k = mr.gevolgen.kandidaatActies[0];
  check("R5: binnen de band (2,67 tussen 2,00 en 3,33): de kern blijft rood in de samenvatting, zekerheid middel", mr.uitkomst === "rood" && mr.zekerheid === "middel" && /bij de aangenomen marge/.test(mr.label), `${mr.uitkomst} ${mr.zekerheid} ${mr.label}`);
  check("R5: de actie begint met de marge en wacht erop", !!k && /^Eerst de brutomarge vaststellen/.test(k.ingreep) && /na de margevraag/.test(k.wanneer) && /doel van de biedstrategie niet veranderen/.test(k.ingreep), `${k?.ingreep} || ${k?.wanneer}`);
  const diep = opschaling({ novWaarde: 145000 });
  const mrDiep = vind(stelDiagnoses(opschalingBlad(diep), ctxVan(diep)).diagnoses, "MR-01")!;
  check("R5 tegen: onder de onderkant van de band (marginaal 1,67): terugbrengen, zonder margevraag vooraf", mrDiep.uitkomst === "rood" && /^Het budget in stappen van hooguit 20% terugbrengen/.test(mrDiep.gevolgen.kandidaatActies[0]?.ingreep ?? "") && mrDiep.zekerheid === "middel", `${mrDiep.zekerheid} ${mrDiep.gevolgen.kandidaatActies[0]?.ingreep}`);
  // Met de marge van de klant (30%: break-even 3,33) is 2,67 gewoon onder break-even: terugbrengen, zekerheid hoog.
  const marge = [{ id: "m", clientId: "x", sleutel: "bruto", waarde: { soort: "marge", fractie: 0.3 }, bron: "klant", zekerheid: "hoog", geldigVanaf: "2026-01-01", geldigTot: null, toelichting: null }] as unknown as FeitenInvoer["klantfeiten"];
  const mrKlant = vind(stelDiagnoses(opschalingBlad(lijst, { klantfeiten: marge }), ctxVan(lijst)).diagnoses, "MR-01");
  check("R5 tegen: met de marge van de klant: terugbrengen, zekerheid hoog, geen margevraag vooraf", mrKlant?.uitkomst === "rood" && mrKlant.zekerheid === "hoog" && /^Het budget in stappen van hooguit 20% terugbrengen/.test(mrKlant.gevolgen.kandidaatActies[0]?.ingreep ?? "") && !/aangenomen/.test(mrKlant.kern ?? ""), `${mrKlant?.uitkomst} ${mrKlant?.zekerheid} ${mrKlant?.kern} ${mrKlant?.gevolgen.kandidaatActies[0]?.ingreep}`);
}

// Punt 6: een evaluatiedatum die al voorbij is, wordt "nu".
{
  const lijst = opschaling();
  const vroeg = { ...verlaging17, change_datetime: "2026-12-02T09:00:00" };
  const k = vind(stelDiagnoses(opschalingBlad(lijst), ctxVan(lijst, { wijzigingen: [vroeg], vandaag: "2026-12-19" })).diagnoses, "MR-01")?.gevolgen.kandidaatActies[0];
  check("R6: verlaagd op 2 december, rapport op 19 december: evalueren 'nu (termijn verstreken op 2026-12-16)', geen datum in het verleden", !!k && /^nu \(de termijn van 14 dagen verstreek op 2026-12-16\)$/.test(k.wanneer) && !/^vanaf/.test(k.wanneer), k?.wanneer);
}

// Punt 7: BP-01 rust op de focusmaand: eerst de lopende maand, en "bewust niet" is afgebakend.
{
  const { u } = webshopKeten(webshop());
  const bp = vind(u.diagnoses, "BP-01")!;
  const k = bp.gevolgen.kandidaatActies[0];
  check("R7: de verhoging wacht op de lopende maand (ROAS boven break-even, geen dag zonder conversies)", !!k && /^na controle van de lopende maand/.test(k.wanneer) && /^Eerst de lopende maand nalopen/.test(k.ingreep) && /geen dagen zonder conversies/.test(k.ingreep), `${k?.wanneer} || ${k?.ingreep}`);
  check("R7: 'bewust niet' gaat over deze maand, niet over de lopende", nietDoenRegels(u.diagnoses).some((r) => /Niet afschalen .*op grond van deze maand/.test(r) && /lopende maand/.test(r)), nietDoenRegels(u.diagnoses).join(" | "));
}

// Punt 8: daalden de tussenstappen na de focusmaand sterk, dan evalueren in plaats van herstellen.
{
  const lijst = webshop();
  const inv = invoerVan(lijst);
  const basis = actieMaanden(inv.account);
  const dec: R[] = [
    { month: "2026-12-01", conversion_action_id: "11", conversion_action_name: AANKOOP, conversions: 46, conversions_value: 2600 },
    { month: "2026-12-01", conversion_action_id: "12", conversion_action_name: WAGEN, conversions: 8, conversions_value: 1 },
    { month: "2026-12-01", conversion_action_id: "13", conversion_action_name: PAGINA, conversions: 2, conversions_value: 0 },
  ];
  const maanden = [...basis, ...dec];
  const run = (rijen: R[]) => {
    const blad = bouwFeitenblad({ ...inv, conversieactieMaanden: rijen, conversieactieCategorieen: ACTIE_RIJEN });
    return stelDiagnoses(blad, ctxVan(lijst, { conversieacties: conversieactiesUitRijen(ACTIE_RIJEN, rijen, { focusMaand: FOCUS }), conversieactieMaanden: rijen, conversieactieCategorieen: ACTIE_RIJEN })).diagnoses.find((d) => d.detector === "meting")!;
  };
  const m = run(maanden);
  const k = m.gevolgen.kandidaatActies[0];
  check("R8: na de focusmaand veel minder tussenstappen: 'lijkt al aangepast', evalueren", /lijkt na november 2026 al aangepast/.test(m.label) && k?.laag === "evaluatie" && /Evalueren, niet opnieuw instellen/.test(k.ingreep), `${m.label} || ${k?.laag} ${k?.ingreep}`);
  const zonderNa = run(basis);
  const k2 = zonderNa.gevolgen.kandidaatActies[0];
  check("R8 tegen: zonder maanden erna blijft het herstel (uit de kolom halen)", !/lijkt na/.test(zonderNa.label) && k2?.laag === "meting" && /uit de kolom Conversies halen/.test(k2.ingreep), `${zonderNa.label} || ${k2?.ingreep}`);
}

// Punt 9: een topcampagne op weinig verkopen of binnen de band is "rond break-even", zekerheid laag.
{
  const TOF = "Search Kappa Top";
  const lijst: Camp[] = [
    { naam: TOF, type: "SEARCH", strategie: "MANUAL_CPC", per: () => [3000, 40, 9000] },
    { naam: "Search Lambda [BOF]", type: "SEARCH", strategie: "MANUAL_CPC", per: () => [4000, 30, 6000] },
  ];
  const isRij = (m: string) => ({ campaign_name: TOF, month: `${m}-01`, impressions: 1000, search_impression_share: 0.25, search_budget_lost_is: 0.72, search_rank_lost_is: 0.05 });
  const blad = bouwFeitenblad(invoerVan(lijst, { impressieAandeel: ["2026-09", "2026-10", "2026-11"].map(isRij) }));
  const lichten = { telling: "groen" as const, waarde: "groen" as const, waardeTelt: true, actiesBekend: true };
  const weinig = diagnoseBudget(blad, { lichten, leads: false, wanneer: "deze maand", topVerkopen: [{ campagne: TOF, verkopen: 6, roas: 3.8 }], breakEvenOnder: 2, breakEven: 10 / 3 });
  const kw = weinig.find((d) => d.campagnes?.includes(TOF));
  check("R9: 6 verkopen: rond break-even, zekerheid laag, één kleine stap en evalueren", kw?.uitkomst === "oranje" && kw.zekerheid === "laag" && /rond break-even/.test(kw.toelichting) && /^Eén stap van hooguit 20%/.test(kw.gevolgen.kandidaatActies[0]?.ingreep ?? "") && !/zit niet onder break-even/.test(kw.toelichting), `${kw?.zekerheid} ${kw?.toelichting} || ${kw?.gevolgen.kandidaatActies[0]?.ingreep}`);
  const veel = diagnoseBudget(blad, { lichten, leads: false, wanneer: "deze maand", topVerkopen: [{ campagne: TOF, verkopen: 40, roas: 3.8 }], breakEvenOnder: 2, breakEven: 10 / 3 });
  const kv = veel.find((d) => d.campagnes?.includes(TOF));
  check("R9 tegen: 40 verkopen boven break-even: 'zit niet onder break-even', gewone opschaalstappen", kv?.zekerheid === "middel" && /zit niet onder break-even/.test(kv.toelichting) && /^Budget in stappen van hooguit 20% verhogen/.test(kv.gevolgen.kandidaatActies[0]?.ingreep ?? ""), `${kv?.zekerheid} ${kv?.toelichting}`);
}

// Punt 10: de ombouw koppelt niet op algemene woorden, en is lineair.
{
  const rij = (naam: string, maand: string, kosten = 100, type = "PERFORMANCE_MAX") => ({ naam, type, maand, kosten });
  const rijen = [
    rij("Omega - PMax - Feed Only", "2026-03"), rij("Omega - PMax - Feed Only", "2026-08"),
    rij("Rho - PMax - Feed Only (EU) - tROAS 7", "2026-09"), rij("Rho - PMax - Feed Only (EU) - tROAS 7", "2026-11", 500),
    rij("Tau Product Model", "2026-02"), rij("Tau Product Model", "2026-08"),
    rij("Ypsilon Product Model", "2026-10"), rij("Ypsilon Product Model", "2026-11", 400),
  ];
  const h = herstructureringen(rijen, FOCUS);
  check("R10: 'Feed Only', 'tROAS', 'Product' en 'Model' verbinden geen campagnes met een ander thema", h.length === 0, JSON.stringify(h));
  const echt = herstructureringen([...rijen, rij("Omega - PMax - Catalogus", "2026-09"), rij("Omega - PMax - Catalogus", "2026-11", 900)], FOCUS);
  check("R10 tegen: een gedeeld themawoord (Omega) blijft een ombouw", echt.some((x) => x.paren.some((p) => p.nieuw === "Omega - PMax - Catalogus" && p.oud.includes("Omega - PMax - Feed Only"))), JSON.stringify(echt));
  // Schaal: 4000 campagnes (2000 gestopt, 2000 gestart, elk met een eigen thema) in ruim onder een seconde; kwadratisch was 5 s.
  const veel: CampagneMaand[] = [];
  for (let i = 0; i < 2000; i++) {
    veel.push({ naam: `Oud thema${i} PMax`, type: "PERFORMANCE_MAX", maand: "2026-07", kosten: 10 }, { naam: `Oud thema${i} PMax`, type: "PERFORMANCE_MAX", maand: "2026-02", kosten: 10 });
    veel.push({ naam: `Nieuw thema${i} PMax`, type: "PERFORMANCE_MAX", maand: "2026-08", kosten: 10 }, { naam: `Nieuw thema${i} PMax`, type: "PERFORMANCE_MAX", maand: "2026-11", kosten: 10 });
  }
  const t0 = Date.now();
  const groot = herstructureringen(veel, FOCUS);
  const duur = Date.now() - t0;
  check("R10: 4000 campagnes lineair (elk paar op zijn eigen thema)", duur < 1500 && groot[0]?.paren.length === 2000, `${duur} ms, ${groot[0]?.paren.length} paren`);
}

// Punt 11: één campagnetype, één campagne draagt de daling: oranje met de rem op markttaal.
{
  const lijst: Camp[] = [
    { naam: "PMax Omega", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", per: (m) => (m === "2025-11" ? [3000, 150, 15000] : m === "2026-11" ? [3000, 40, 4000] : [3000, 140, 14000]) },
    { naam: "PMax Rho", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", per: (m) => (m === "2025-11" ? [1000, 50, 5000] : [1000, 49, 4900]) },
  ];
  const m = diagnoseMix(bouwFeitenblad(invoerVan(lijst)));
  check("R11: één campagne draagt de daling: oranje, met de rem op markttaal", m.uitkomst === "oranje" && m.gevolgen.verboden.includes("geen_markt_zonder_typeontleding") && /zit vooral in "PMax Omega"/.test(m.label), `${m.uitkomst} ${m.label}`);
  const breed: Camp[] = [
    { naam: "PMax Omega", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", per: (m) => (m === "2025-11" ? [3000, 150, 15000] : m === "2026-11" ? [3000, 100, 10000] : [3000, 140, 14000]) },
    { naam: "PMax Rho", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", per: (m) => (m === "2025-11" ? [3000, 150, 15000] : m === "2026-11" ? [3000, 100, 10000] : [3000, 140, 14000]) },
  ];
  const mb = diagnoseMix(bouwFeitenblad(invoerVan(breed)));
  check("R11 tegen: twee campagnes dalen gelijk: groen, per campagne ontleed, zonder rem", mb.uitkomst === "groen" && !mb.gevolgen.verboden.includes("geen_markt_zonder_typeontleding") && /per campagne ontleed/.test(mb.label), `${mb.uitkomst} ${mb.label}`);
}

// Punt 13: het verbod op afschalen geldt het account en de campagnes op het plafond, niet een assetgroep of een andere campagne.
{
  const { u } = webshopKeten(webshop());
  const actie = (handeling: string, object: string) => ({ handeling, object, doel: "", risico: "", voorwaarde: "deze maand", beslisregel: "" }) as never;
  const keuze = kiesActies({ aanbevelingen: [actie("Budget verlagen met 20%", "Assetgroep Kruiken Winter"), actie("Budget verlagen met 20%", VERKOOP)], diagnoses: u.diagnoses });
  check("R13: een budgetverlaging op een campagne op het plafond wordt geweigerd", keuze.geweigerd.some((g) => g.regel === "BP-01" && g.object === VERKOOP), JSON.stringify(keuze.geweigerd));
  check("R13 tegen: op een assetgroep valt hij niet onder BP-01", !keuze.geweigerd.some((g) => g.regel === "BP-01" && g.object === "Assetgroep Kruiken Winter"), JSON.stringify(keuze.geweigerd));
  check("R13: het hele account valt er wel onder", OP_ACCOUNTNIVEAU.test("Account") && OP_ACCOUNTNIVEAU.test("") && OP_ACCOUNTNIVEAU.test("Alle campagnes") && !OP_ACCOUNTNIVEAU.test("Assetgroep Winter"));
}

// Punt 8, tegenvoorbeeld uit de naspeling op het echte account (de webshop met tussenstappen): alleen de winkelwagen telt na de
// focusmaand veel minder mee, de andere tussenstap blijft gewoon tellen. Dan is het herstel deels: de rest uit de kolom halen,
// de winkelwagen evalueren. "Helemaal aangepast" zou hier advies over iets dat nog kapot is weglaten.
{
  const lijst = webshop();
  const inv = invoerVan(lijst);
  const basis = actieMaanden(inv.account);
  const run = (dec: R[]) => {
    const rijen = [...basis, ...dec];
    const blad = bouwFeitenblad({ ...inv, conversieactieMaanden: rijen, conversieactieCategorieen: ACTIE_RIJEN });
    return stelDiagnoses(blad, ctxVan(lijst, { conversieacties: conversieactiesUitRijen(ACTIE_RIJEN, rijen, { focusMaand: FOCUS }), conversieactieMaanden: rijen, conversieactieCategorieen: ACTIE_RIJEN })).diagnoses.find((d) => d.detector === "meting")!;
  };
  const deels = run([
    { month: "2026-12-01", conversion_action_id: "11", conversion_action_name: AANKOOP, conversions: 46, conversions_value: 2600 },
    { month: "2026-12-01", conversion_action_id: "12", conversion_action_name: WAGEN, conversions: 8, conversions_value: 1 },
    { month: "2026-12-01", conversion_action_id: "13", conversion_action_name: PAGINA, conversions: 16, conversions_value: 0 },
  ]);
  const k = deels.gevolgen.kandidaatActies[0];
  check("R8 deels: alleen de winkelwagen daalde: herstel voor de pagina, evalueren voor de winkelwagen", k?.laag === "meting" && new RegExp(`De acties die geen aankoop zijn \\("${PAGINA}"\\) uit de kolom Conversies halen`).test(k.ingreep) && new RegExp(`"${WAGEN}" telt na november 2026 al veel minder mee`).test(k.ingreep) && /deels al aangepast/.test(deels.label), `${deels.label} || ${k?.ingreep}`);
  // Te weinig aankopen na de focusmaand: geen oordeel over "aangepast" (ruis), het gewone herstel.
  const weinig = run([
    { month: "2026-12-01", conversion_action_id: "11", conversion_action_name: AANKOOP, conversions: 4, conversions_value: 230 },
    { month: "2026-12-01", conversion_action_id: "12", conversion_action_name: WAGEN, conversions: 0, conversions_value: 0 },
  ]);
  check("R8 tegen: onder tien aankopen na de focusmaand geen 'aangepast'", !/aangepast/.test(weinig.label) && /uit de kolom Conversies halen/.test(weinig.gevolgen.kandidaatActies[0]?.ingreep ?? "") && !/al veel minder mee/.test(weinig.gevolgen.kandidaatActies[0]?.ingreep ?? ""), `${weinig.label} || ${weinig.gevolgen.kandidaatActies[0]?.ingreep}`);
}

// Punt 11 met het tegenvoorbeeld van de jury van 18 december (punt e, "de verklaring is een tautologie"): een account van één type
// waar één campagne (de catalogus, A vervangen door B) de daling jaar op jaar draagt en juist die campagne op haar dagbudget
// stond. Dan noemt het label het budget, en "bewust niet" zegt nooit "ze zit in één campagnetype".
{
  const { u } = webshopKeten(webshop({ verkoopVlak: true }));
  const mix = u.diagnoses.find((d) => d.detector === "mix" && d.mixDrager);
  check("R11 (de vorm): de daling zit in de catalogus, die op het plafond stond", !!mix && mix.mixDrager?.campagne === FLES_NIEUW && !!mix.mixDrager.budgetplafond && !!vind(u.diagnoses, "BP-01"), `${mix?.label} ${JSON.stringify(mix?.mixDrager)}`);
  check("R11: het label geeft het budget als verklaring, niet alleen 'geen marktbeweging'", !!mix && /stond in de focusmaand op haar dagbudget \(budgetplafond\), dus het budget remde/.test(mix.label), mix?.label);
  const nd = nietDoenRegels(u.diagnoses);
  check("R11: 'bewust niet' noemt de campagne en het budget, nooit 'ze zit in één campagnetype'", nd.some((r) => new RegExp(`zit vooral in één campagne \\("${FLES_NIEUW}"\\), die op haar dagbudget stond`).test(r)) && !nd.some((r) => /ze zit in één campagnetype/.test(r)), nd.join(" | "));
  // Tegen: in een account met meer types blijft de tekst over het campagnetype.
  check("R11 tegen: zonder mixDrager blijft de vaste tekst", nietDoenRegels([{ id: "D1", regel: "G-02", detector: "mix", uitkomst: "oranje", label: "", toelichting: "", bewijs: [], zekerheid: "hoog", gevolgen: { verboden: ["geen_markt_zonder_typeontleding"], vragen: [], kandidaatActies: [], tekstpoort: [] } } as unknown as Diagnose]).some((r) => /ze zit in één campagnetype/.test(r)));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
