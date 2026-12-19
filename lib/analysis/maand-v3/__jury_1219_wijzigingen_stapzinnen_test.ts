// Test: jury maandrun 19 december 2026, verbeterpunten 6, 7 en 10 (eigen wijzigingen, stapzinnen en stuurmaat, de regels
// per account die elders ook spelen). Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1219_wijzigingen_stapzinnen_test.ts
//
// Elke regel is eerst tegen de echte stand van de drie accounts gelegd (alleen SELECT); hier staan ze in hun VORM, met
// verzonnen namen en bedragen. Per punt staat het tegenvoorbeeld van deze ronde erbij, en waar een vorige ronde een
// reparatie omdraaide ook dat tegenvoorbeeld. Getoetst op de tekst die de klant leest (de ingevulde toelichting, de
// stapalinea, de vragen), niet alleen op de functie. Nieuwe functies via de naamruimte: op de basis (45f78d0) bestaan ze
// niet, en dan faalt de check in plaats van het hele bestand.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import * as Diag from "./diagnose";
import { koppelDiagnoses, stelDiagnoses, type DiagnoseContext } from "./diagnose";
import * as Feiten from "./diagnose-feiten";
import * as Rendement from "./detectoren-rendement";
import * as Fmt from "./format";
import { kiesVragen, stapAlineaTekst } from "./format";
import * as Waarden from "./wijziging-waarden";
import * as Stapzinnen from "./stapzinnen";
import * as Segmenten from "./detector-segmenten";
import { pasCijferpoortToe, toetsTekst } from "./cijferpoort";
import { CATCH_VRAAG_KERN } from "./detector-catch";
import { vulVerwijzingenIn } from "./feit-render";
import { campagneStrategieen, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Diagnose } from "./diagnose-types";
import { CATCH, GAMMA, diagnoseContext as lfContext, lfDiagnoseInvoer } from "./__lf_vorm";
import { conversieactiesUitRijen } from "./detectoren-blok-c-data";
import { weekCampagnes } from "./weekcampagnes";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}
type R = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nieuw = (mod: unknown, naam: string): any => (mod as Record<string, unknown>)[naam];
const FOCUS = "2026-11";
const MAANDEN = ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const rond = (x: number) => Math.round(x * 100) / 100;
/** Bedragen uit Intl hebben een harde spatie na het valutateken; de toetsen lezen gewone spaties. */
const sp = (t: string) => t.replace(/\u00a0/g, " ");

interface Camp { naam: string; type: string; status?: string; per: (m: string) => [number, number, number] | null }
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
  return { focusMaand: FOCUS, valuta: "EUR", account, campagnes, campagneMeta: metaVan(lijst), biedstrategieen: campagneStrategieen(metaVan(lijst), [], FOCUS), ...over };
}
const metaVan = (lijst: readonly Camp[]): R[] => lijst.map((c) => ({
  campaign_name: c.naam, campaign_type: c.type, bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 0, bidding_target_bron: "geen",
  budget_amount: 50, serving_status: c.status === "PAUSED" ? "PAUSED" : "SERVING", campaign_status: c.status ?? "ENABLED",
  bidding_strategy_system_status: "ENABLED", primary_status: "ELIGIBLE", primary_status_reasons: "",
}));
const ctxVan = (lijst: readonly Camp[], over: Partial<DiagnoseContext> = {}): DiagnoseContext => ({
  accounttypeIngesteld: false, doelenIngesteld: false, conversieactiesBekend: true, wijzigingen: [], vandaag: "2026-12-19",
  strategieen: lijst.map((c) => ({ naam: c.naam, actief: c.status !== "PAUSED", strategie: "max_conversiewaarde", type: c.type, doel: null, dagbudget: 50 } as unknown as CampagneStrategie)), ...over,
});
function keten(lijst: readonly Camp[], over: Partial<DiagnoseContext> = {}, invoer: Partial<FeitenInvoer> = {}) {
  const blad = bouwFeitenblad(invoerVan(lijst, invoer));
  const u = stelDiagnoses(blad, ctxVan(lijst, over));
  koppelDiagnoses(blad, u);
  return { blad, u, tekst: (d: Diagnose | undefined) => (d ? sp(vulVerwijzingenIn(`${d.label} | ${d.toelichting}`, blad).tekst) : "") };
}
const rij = (datetime: string, campaign_name: string, resource_type: string, change_type: string, nieuwW: unknown, oud: unknown = {}, changed_fields = "") =>
  ({ change_datetime: datetime, campaign_name, resource_type, change_type, new_value: JSON.stringify(nieuwW), old_value: JSON.stringify(oud), changed_fields, client_type: "GOOGLE_ADS_WEB_CLIENT" });
const budget = (d: string, c: string, van: number, naar: number) => rij(d, c, "CAMPAIGN_BUDGET", "UPDATE", { campaignBudget: { amountMicros: String(naar * 1e6) } }, { campaignBudget: { amountMicros: String(van * 1e6) } }, "amountMicros");
const nieuwBudget = (d: string, c: string, naar: number) => rij(d, c, "CAMPAIGN_BUDGET", "CREATE", { campaignBudget: { amountMicros: String(naar * 1e6) } }, {}, "amountMicros,id");
const status = (d: string, c: string, van: string, naar: string) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { status: naar } }, { campaign: { status: van } }, "status");
const aiMaxUit = (d: string, c: string) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { aiMaxSetting: { enableAiMax: false } } }, { campaign: { aiMaxSetting: { enableAiMax: true } } }, "aiMaxSetting.enableAiMax");
const uitsluiting = (d: string, c: string) => rij(d, c, "CAMPAIGN_CRITERION", "CREATE", { campaignCriterion: { keyword: { text: "gratis" }, negative: true } }, {}, "keyword.text,negative");

// ═════════════════════════════════════════════════════════════════════════════
// 6a. Gestopte campagnes (de webshop met flessen): twee campagnes vielen van oktober op november stil en verklaren de daling;
//     de geschiedenis (30 dagen) toont de stop niet. D7 stond groen.
// ═════════════════════════════════════════════════════════════════════════════
const HOOFD = "Kruik Hoofd.example", ACTIE = "Kruik Actie.example", KOFFIE = "Koffie Aanbieding.example", SLIPPERS = "Slippers Lijn.example", KLEIN = "Kleine Proef.example";
const stops = (koffieNov: number | null, kleinOkt = 0): Camp[] => [
  { naam: HOOFD, type: "PERFORMANCE_MAX", per: (m) => (m === "2026-10" ? [1400, 280, 7700] : m === "2026-11" ? [1520, 350, 8600] : [1400, 300, 7000]) },
  { naam: ACTIE, type: "PERFORMANCE_MAX", per: (m) => (m === "2026-10" ? [1200, 300, 6900] : m === "2026-11" ? [1460, 440, 8300] : [1300, 300, 7000]) },
  { naam: KOFFIE, type: "PERFORMANCE_MAX", status: "PAUSED", per: (m) => (m === "2026-11" ? (koffieNov === null ? null : [koffieNov, 50, 900]) : m >= "2026-06" ? [900, 150, 5000] : null) },
  { naam: SLIPPERS, type: "PERFORMANCE_MAX", status: "PAUSED", per: (m) => (m === "2026-11" ? [12, 6, 90] : m >= "2026-06" ? [240, 40, 950] : null) },
  ...(kleinOkt > 0 ? [{ naam: KLEIN, type: "PERFORMANCE_MAX", per: (m: string) => (m === "2026-10" ? [kleinOkt, 2, 50] as [number, number, number] : null) }] : []),
];
{
  const { u, tekst } = keten(stops(null), { wijzigingen: [uitsluiting("2026-11-11T23:26:00Z", HOOFD), uitsluiting("2026-11-12T01:02:00Z", ACTIE)] });
  const w = u.diagnoses.find((d) => d.detector === "wijzigingen");
  const t = tekst(w);
  check("6a: D7 is niet groen als twee campagnes van oktober op november stilvielen", !!w && w.uitkomst !== "groen", `${w?.uitkomst} ${w?.label}`);
  check("6a: de klanttekst noemt beide campagnes bij naam, met 'geen kosten in november'", t.includes(KOFFIE) && t.includes(SLIPPERS) && /in november 2026 geen kosten/.test(t), t);
  check("6a: en legt ze naast de daling van het account (verklaren de daling maand op maand)", /verklaren de daling maand op maand/.test(t) && /dat verklaart de daling maand op maand/.test(w?.label ?? ""), t);
  check("6a: de status van nu staat erbij, de oorzaak blijft open (geen eigen pauze bewezen)", /staat nu niet aan/.test(t) && /Of dat een eigen pauze was, staat niet in de geladen geschiedenis/.test(t), t);
  // Tegenvoorbeeld (les: een reparatie mag niet alles rood maken): een campagne die tot 64% zakt, is niet gestopt.
  const half = keten(stops(600), { wijzigingen: [uitsluiting("2026-11-11T23:26:00Z", HOOFD)] });
  const w2 = half.u.diagnoses.find((d) => d.detector === "wijzigingen");
  check("6a tegenvoorbeeld: een daling tot 64% is geen stop (de koffiecampagne staat er niet als gestopt)", !half.tekst(w2).includes(KOFFIE), half.tekst(w2));
  // Tegenvoorbeeld: een kleine campagne (onder 5% van de kosten) die stopt, verklaart niets.
  const klein = keten(stops(900, 60), { wijzigingen: [uitsluiting("2026-11-11T23:26:00Z", HOOFD)] });
  check("6a tegenvoorbeeld: een campagne van 1,5% van de kosten die stopt, staat er niet", !klein.tekst(klein.u.diagnoses.find((d) => d.detector === "wijzigingen")).includes(KLEIN));
  // Tegenvoorbeeld van de vorige ronde: zonder stops en zonder wijzigingen blijft D7 groen met de bekende kanttekening.
  const rustig = keten(stops(900).map((c) => (c.naam === SLIPPERS ? { ...c, per: (m: string) => (m >= "2026-06" ? [240, 40, 950] as [number, number, number] : null) } : c)), { wijzigingen: [uitsluiting("2026-11-11T23:26:00Z", HOOFD)] });
  const w3 = rustig.u.diagnoses.find((d) => d.detector === "wijzigingen");
  check("6a tegenvoorbeeld: zonder stop en zonder wijziging blijft D7 groen", w3?.uitkomst === "groen", `${w3?.uitkomst} ${w3?.label}`);
}

// ═════════════════════════════════════════════════════════════════════════════
// 6c/6d. De webshop met meubels: een actie verwijst naar "de eigen wijziging van 12 december" (AI Max uit), en de nieuwe
//        budgetten 80 en 40 bij de opsplitsing; D11 noemde ze niet (weggevallen achter tien status- en budgetstappen).
// ═════════════════════════════════════════════════════════════════════════════
const C = { tof: "Zoek Kappa [TOF].example", bof: "Zoek Kappa [BOF].example", img: "Zoek Lambda [TOF].example", imgb: "Zoek Lambda [BOF].example", mu: "Zoek Mu [BOF].example", r2: "Remarketing Nu.example", r3: "Remarketing Xi.example", sec: "Zoek Kappa Hoekbank.example", sofa: "Zoek Kappa Bank.example" };
const meubels: Camp[] = Object.values(C).map((naam) => ({ naam, type: "SEARCH", per: (m: string) => (m >= "2026-06" ? [2000, 10, 8000] as [number, number, number] : null) }));
const MEUBEL_RIJEN = [
  status("2026-12-15T09:00:00Z", C.r2, "ENABLED", "PAUSED"), status("2026-12-15T09:01:00Z", C.r3, "PAUSED", "ENABLED"),
  status("2026-12-02T08:00:00Z", C.sec, "PAUSED", "ENABLED"), status("2026-12-02T08:01:00Z", C.sofa, "PAUSED", "ENABLED"),
  nieuwBudget("2026-12-09T10:00:00Z", C.r3, 25), nieuwBudget("2026-12-02T07:50:00Z", C.sec, 75), nieuwBudget("2026-12-02T07:51:00Z", C.sofa, 35),
  budget("2026-12-02T07:56:00Z", C.tof, 400, 60), budget("2026-11-23T10:00:00Z", C.img, 70, 90), budget("2026-11-23T10:01:00Z", C.bof, 140, 190),
  budget("2026-11-23T10:02:00Z", C.bof, 190, 210), budget("2026-11-23T10:03:00Z", C.tof, 160, 400), budget("2026-11-19T10:00:00Z", C.mu, 100, 110),
  aiMaxUit("2026-12-11T11:48:00Z", C.imgb), aiMaxUit("2026-12-11T11:49:00Z", C.img), aiMaxUit("2026-12-11T11:51:00Z", C.mu),
];
{
  const { u, tekst } = keten(meubels, { wijzigingen: MEUBEL_RIJEN });
  const w = u.diagnoses.find((d) => d.detector === "wijzigingen");
  const t = tekst(w);
  // Per campagne: de wijziging als eigen feit ("12 december 2026: AI Max uit in "X"") of in de zin met de laatste wijzigingen.
  const laatsteZin = t.includes("Ook de laatste wijziging van deze campagnes:") ? t.slice(t.indexOf("Ook de laatste wijziging van deze campagnes:"), t.indexOf(" Volgende stap")) : "";
  const noemt = (camp: string, soort: RegExp) => t.includes(`AI Max uit in "${camp}"`) || (soort.test(laatsteZin) && laatsteZin.includes(`"${camp}"`));
  check("6c: D11 noemt 'AI Max uit' op 12 december, voor elk van de drie campagnes", [C.imgb, C.img, C.mu].every((x) => noemt(x, /11 december 2026: AI Max uit/)), t);
  check("6c: D11 noemt de nieuwe budgetten van de opsplitsing (75 en 35 per dag)", /nieuw: budget van € 75 per dag in "Zoek Kappa Hoekbank\.example"/.test(t) && /nieuw: budget van € 35 per dag in "Zoek Kappa Bank\.example"/.test(t), t);
  // De invariant achter punt 6d: elke laatste wijziging per campagne (waar een actie naar verwijst) staat in D11, als feit of
  // in de zin met de laatste wijzigingen; en het maximum aan feiten blijft gelden.
  const per = w?.recent?.perCampagne ?? [];
  const ontbreekt = per.filter((x) => !t.includes(`"${x.campagne}"`));
  check("6d: elke campagne met een laatste eigen wijziging staat in D11 (een actie verwijst ernaar)", per.length > 0 && ontbreekt.length === 0, JSON.stringify(ontbreekt.map((x) => [x.campagne, x.datum])));
  check("6d: en het maximum aan wijzigingsfeiten in de toelichting blijft (hooguit tien)", ((w?.toelichting ?? "").match(/\{W\d+\}/g) ?? []).length <= Diag.TOELICHTING_WIJZIGINGEN_MAX, w?.toelichting);
  // Tegenvoorbeeld van de vorige ronde (17 en 18 december): de budgetstappen met bedrag blijven erin.
  check("6c tegenvoorbeeld: de budgetstappen met bedrag blijven staan (400 naar 60, 160 naar 400)", /budget van € 400 naar € 60 per dag/.test(t) && /budget van € 160 naar € 400 per dag/.test(t), t);
  // Punt 7 van de meubelzaak: "vanaf 5 december" in een rapport van 19 december.
  check("6: een volgende stap met een datum in het verleden heet 'mocht al sinds', geen 'vanaf' in het verleden", /mocht al sinds 4 december 2026/.test(t) && !/vanaf 4 december 2026/.test(t), t.slice(t.indexOf("Volgende stap"), t.indexOf("Volgende stap") + 300));
}

// ═════════════════════════════════════════════════════════════════════════════
// 6e. De webshop met vuurtafels: de keten "150 -> 380" (6 december) en dan "150 -> 190" (13 december); daartussen ging het
//     budget buiten de geschiedenis van 380 naar 150. Hetzelfde bij de tweede campagne (760 -> ? -> 100).
// ═════════════════════════════════════════════════════════════════════════════
const LA = "Zoek Vlammeco Tafels.example", BETON = "Zoek Beton Vuurschalen.example", PM = "Vlammeco PMax.example";
const vuur: Camp[] = [LA, BETON, PM].map((naam) => ({ naam, type: naam === PM ? "PERFORMANCE_MAX" : "SEARCH", per: (m: string) => (m === "2026-11" ? [14000, 55, 90000] as [number, number, number] : m === "2026-10" ? [5500, 28, 70000] as [number, number, number] : [3000, 20, 40000] as [number, number, number]) }));
const VUUR_RIJEN = [
  budget("2026-11-24T15:53:00Z", LA, 120, 360), budget("2026-11-24T15:54:00Z", BETON, 480, 720), budget("2026-11-25T04:11:00Z", PM, 520, 700),
  budget("2026-12-03T09:54:00Z", BETON, 720, 250), budget("2026-12-03T09:56:00Z", LA, 360, 140),
  budget("2026-12-07T03:53:00Z", LA, 140, 360), budget("2026-12-07T03:53:30Z", BETON, 250, 720),
  budget("2026-12-14T03:49:00Z", LA, 140, 180), budget("2026-12-18T11:19:00Z", BETON, 90, 30),
];
{
  const gaten = nieuw(Waarden, "budgetKetenGaten");
  const g = typeof gaten === "function" ? gaten(VUUR_RIJEN) : [];
  check("6e: twee gaten in de keten (360 -> 140 en 720 -> 90)", g.length === 2 && g.some((x: R) => x.campagne === LA && x.eerderNaar === 360 && x.laterVan === 140) && g.some((x: R) => x.campagne === BETON && x.eerderNaar === 720 && x.laterVan === 90), JSON.stringify(g));
  const { u, tekst } = keten(vuur, { wijzigingen: VUUR_RIJEN });
  const t = tekst(u.diagnoses.find((d) => d.detector === "wijzigingen"));
  check("6e: D7 meldt 'buiten de geschiedenis gewijzigd' met beide bedragen", /buiten de geschiedenis gewijzigd/.test(t) && /"Zoek Vlammeco Tafels\.example" stond na 7 december 2026 op € 360 per dag en vóór 14 december 2026 op € 140/.test(t), t);
  // Tegenvoorbeeld: een sluitende keten (380 -> 150, 150 -> 190) heeft geen gat.
  const sluitend = typeof gaten === "function" ? gaten([budget("2026-12-07T03:53:00Z", LA, 140, 360), budget("2026-12-10T03:53:00Z", LA, 360, 140), budget("2026-12-14T03:49:00Z", LA, 140, 180)]) : null;
  check("6e tegenvoorbeeld: een sluitende keten geeft geen gat", Array.isArray(sluitend) && sluitend.length === 0, JSON.stringify(sluitend));
  // 6f: de opschaling van 25 en 26 november bij de marginale ROAS.
  const verhogingen = nieuw(Waarden, "budgetVerhogingenIn");
  const o = typeof verhogingen === "function" ? verhogingen(VUUR_RIJEN, FOCUS) : [];
  check("6f: de verhogingen van november (24 en 25 november) uit de geschiedenis, de verlagingen niet", o.length === 3 && o.every((x: R) => String(x.datum) <= "2026-11-30"), JSON.stringify(o));
  const p = u.periodes.find((x) => /budgetverhogingen in november 2026/.test(x.tekst));
  check("6f: een periodefeit met de opschaling (datum, campagne, van en naar)", !!p && /24 november 2026 "Zoek Beton Vuurschalen\.example" van € 480 naar € 720 per dag/.test(sp(p.tekst)) && /25 november 2026/.test(p.tekst), p?.tekst);
  // MR-01 zelf: de opschaling staat in de toelichting en de grootste stap bij de ingreep.
  const blad = bouwFeitenblad(invoerVan(vuur));
  const mr = Rendement.diagnoseMarginaalRendement(blad, { lichten: { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true } as never, waardeSchoon: true, wanneer: "na de piek", opschaling: { id: "P99", campagnes: [BETON, LA] } } as never);
  check("6f: MR-01 legt de opschaling bij de marginale ROAS", !!mr && /De opschaling staat in de geschiedenis: \{P99\}/.test(mr.toelichting) && mr.bewijs.includes("P99"), mr?.toelichting.slice(-200));
  check("6f: en de ingreep begint bij de grootste stap", !mr || mr.uitkomst === "groen" || mr.gevolgen.kandidaatActies.some((k) => k.ingreep.includes(`(de grootste stap: "${BETON}")`)), JSON.stringify(mr?.gevolgen.kandidaatActies.map((k) => k.ingreep)));
}

// ═════════════════════════════════════════════════════════════════════════════
// 7. Stapzinnen tegen de code-cijfers, op de klanttekst (stapAlineaTekst).
// ═════════════════════════════════════════════════════════════════════════════
{
  const codecijfersUitBlad = nieuw(Stapzinnen, "codecijfersUitBlad");
  const leeg = { focusMaand: FOCUS, valuta: "USD", regioVenster: { van: "2026-09", tot: "2026-11" }, apparaatVenster: { van: "2026-09", tot: "2026-11" }, accountRoas: 2.1, breakEven: 3.33, types: new Map(), regios: new Map(), regioTotaal: null, apparaten: new Map(), apparaatTotaal: null, record: new Map(), heeftDoel: false, searchType: null, zoeknetwerk: null };
  const c = (over: Record<string, unknown>) => ({ ...leeg, ...over });
  // De meubelzaak: Shopping was de beste laag (2,90 tegen 2,10 voor het account).
  const SHOP = "De productprestaties laten een scheefgroei zien. Deze zware verliesposten-concentratie drukt het totale rendement van de Shopping-laag, die in november € 4.200,00 besteedde.";
  const goed = stapAlineaTekst(SHOP, { codecijfers: c({ types: new Map([["SHOPPING", { kosten: 4200, waarde: 12180, roas: 2.9 }]]) }) } as never);
  check("7a: 'drukt het rendement van de Shopping-laag' valt weg als Shopping boven het account rendeert", !/drukt/.test(goed) && /scheefgroei/.test(goed), goed);
  check("7a: in de plaats de cijfers van de code met de goede richting (2,90 boven de 2,10 van het account)", /De Shopping-laag rendeerde in november 2026 met ROAS 2,90, boven de 2,10 van het account\./.test(goed), goed);
  const echt = stapAlineaTekst(SHOP, { codecijfers: c({ types: new Map([["SHOPPING", { kosten: 4200, waarde: 4400, roas: 1.05 }]]) }) } as never);
  check("7a tegenvoorbeeld: met Shopping onder het account blijft de zin staan", /drukt het totale rendement van de Shopping-laag/.test(echt), echt);
  // De vuurtafels: een staat op één maand ver onder break-even, over het venster van de regiobron ruim erboven.
  const IL = "Geografisch draait het account in de VS, waar sterke prestaties in Oostmark contrasteren met zware budgetlekkage in Westmark (ROAS 0,2x). Oostmark haalt een ROAS van 12,5x.";
  const zonder = stapAlineaTekst(IL, { codecijfers: c({ regios: new Map([["westmark", { kosten: 3000, waarde: 21000, roas: 7, conversies: 12 }], ["oostmark", { kosten: 1300, waarde: 16250, roas: 12.5, conversies: 9 }]]), regioTotaal: 6.4 }) } as never);
  check("7a/10d: 'budgetlekkage in <staat>' valt weg als die staat over het venster boven break-even zit; de rest blijft", !/lekkage/.test(zonder) && /Oostmark haalt/.test(zonder), zonder);
  check("10d: in de plaats de staat op het venster, met bedrag en aantal (niet de staat die positief genoemd werd)", /Westmark over september 2026 t\/m november 2026: US\$\s3\.000 kosten, 12 conversies, ROAS 7,00, boven break-even \(3,33\)\./.test(zonder) && !/Oostmark over/.test(zonder), zonder);
  const met = stapAlineaTekst(IL, { codecijfers: c({ regios: new Map([["westmark", { kosten: 3000, waarde: 1950, roas: 0.65 }]]), regioTotaal: 6.4 }) } as never);
  check("7a tegenvoorbeeld: met de staat ook over het venster onder break-even blijft de zin", /budgetlekkage in Westmark/.test(met), met);
  // 10d/R5 (de meubelzaak): "<drie staten> absorberen onrendabele kosten" zonder bedrag; de code draagt het
  // (alle drie onder break-even): de cijfers over het venster erachter, de genoemde regio's het dichtst bij het oordeel eerst.
  const GA = "Geografisch draait 100% in de VS, waar Zuidmark en Noordmark het rendement dragen terwijl Hoogland, Laagland en Middenland onevenredig veel onrendabele kosten absorberen.";
  const regios = new Map([["zuidmark", { kosten: 9000, waarde: 40000, roas: 4.44, conversies: 30 }], ["noordmark", { kosten: 7000, waarde: 30000, roas: 4.29, conversies: 20 }], ["hoogland", { kosten: 6500, waarde: 10400, roas: 1.6, conversies: 15 }], ["laagland", { kosten: 10000, waarde: 7000, roas: 0.7, conversies: 20 }], ["middenland", { kosten: 2000, waarde: 0, roas: 0, conversies: 2 }]]);
  const ga = stapAlineaTekst(GA, { codecijfers: c({ regios, regioTotaal: 2 }) } as never);
  check("10d/R5: een regio-oordeel zonder bedrag krijgt de cijfers van het venster (bedrag en aantal) van de drie genoemde regio's", /\(over september 2026 t\/m november 2026: Middenland US\$\s2\.000 kosten, 2 conversies, ROAS 0,00; Laagland US\$\s10\.000 kosten, 20 conversies, ROAS 0,70; Hoogland US\$\s6\.500 kosten, 15 conversies, ROAS 1,60\)\.$/.test(ga) && !/Zuidmark US/.test(ga), ga);
  const gaBedrag = stapAlineaTekst("Middenland absorbeerde onrendabele kosten van US$ 600,00 zonder conversies.", { codecijfers: c({ regios, regioTotaal: 2 }) } as never);
  check("10d/R5 tegenvoorbeeld: een regiozin met een eigen bedrag blijft zoals hij is", gaBedrag === "Middenland absorbeerde onrendabele kosten van US$ 600,00 zonder conversies.", gaBedrag);
  // De stap blijft staan: een vervangen zin heeft een getal (een stap zonder getal valt weg uit "Per stap in het kort").
  const alinea = Fmt.stapAlineas([{ stepNumber: 9, stepName: "x", step_conclusion: "Audience-data ontbreekt volledig. Geografisch zware budgetlekkage in Westmark.", narrative: "" }], { codecijfers: c({ regios: new Map([["westmark", { kosten: 3000, waarde: 21000, roas: 7, conversies: 12 }]]), regioTotaal: 6.4 }) } as never);
  check("7a: een stap waarvan de enige cijferzin tegengesproken wordt, blijft staan met de cijfers van de code", /^\*\*Stap 9, /m.test(alinea) && /Westmark over september 2026/.test(alinea), alinea);
  // Een campagnenaam met "Search" erin is geen campagnetype.
  const naam = stapAlineaTekst('De budgetlekkage zit in "Zoek - Search - Merk.example" (ROAS 0,8x).', { codecijfers: c({ types: new Map([["SEARCH", { kosten: 100, waarde: 900, roas: 9 }]]) }) } as never);
  check("7a tegenvoorbeeld: een campagnenaam met Search erin wordt niet tegen het type Search gelegd", /budgetlekkage/.test(naam), naam);
  // De webshop met flessen: "record-ROAS" op 13 maanden, en een maandtarget zonder doel.
  const ST1 = "Het account behaalde in november een record-ROAS van 5,5x gedreven door een CVR van 28,0%, maar miste het conversiemaandtarget met -45,0% door een hard budgetplafond.";
  const st1 = stapAlineaTekst(ST1, { codecijfers: c({ record: new Map([["roas", { max: 5.5, maanden: 13 }]]) }) } as never);
  check("7b: geen 'record' op 13 maanden en geen 'target' zonder doelfeit; de rest van de zin blijft", !/record/i.test(st1) && !/target/i.test(st1) && /ROAS van 5,5x gedreven door een CVR van 28,0%\./.test(st1), st1);
  const st2 = stapAlineaTekst(ST1, { codecijfers: c({ record: new Map([["roas", { max: 5.5, maanden: 24 }]]), heeftDoel: true }) } as never);
  check("7b tegenvoorbeeld: met 24 maanden waarin dit de hoogste is, en met een doelfeit, blijft alles staan", /record-ROAS/.test(st2) && /maandtarget/.test(st2), st2);
  // De vuurtafels: "Search 97%" (het zoeknetwerk) naast "SEARCH 55%" (het campagnetype).
  const S = "Search vertegenwoordigt 95% van de kosten met een ROAS van 6,0x.";
  const net = stapAlineaTekst(S, { codecijfers: c({ searchType: 50, zoeknetwerk: 95 }) } as never);
  check("7c: 'Search 95%' is het zoeknetwerk en heet zo", /^Het zoeknetwerk \(alle campagnetypes samen\) vertegenwoordigt 95%/.test(net), net);
  check("7c tegenvoorbeeld: 'Search 50%' is het campagnetype en blijft", /^Search vertegenwoordigt 50%/.test(stapAlineaTekst(S.replace("95", "50"), { codecijfers: c({ searchType: 50, zoeknetwerk: 95 }) } as never)));
  check("7c: een aandeel dat bij geen van beide past, valt weg", stapAlineaTekst(S.replace("95", "70"), { codecijfers: c({ searchType: 50, zoeknetwerk: 95 }) } as never) === "");
  // De codecijfers uit het blad: type en zoeknetwerk.
  const blad = bouwFeitenblad(invoerVan(vuur, { netwerken: [
    { month: "2026-11-01", network_type: "SEARCH", campaign_name: LA, cost: 14000, conversions: 50, conversions_value: 90000, clicks: 1, impressions: 1 },
    { month: "2026-11-01", network_type: "CONTENT", campaign_name: PM, cost: 1000, conversions: 1, conversions_value: 1000, clicks: 1, impressions: 1 },
  ] }));
  const cc = typeof codecijfersUitBlad === "function" ? codecijfersUitBlad(blad) : null;
  check("7c: de codecijfers kennen het aandeel van het type Search en van het zoeknetwerk", !!cc && Math.abs(cc.searchType - 66.67) < 0.1 && Math.abs(cc.zoeknetwerk - 93.33) < 0.1, JSON.stringify(cc && { searchType: cc.searchType, zoeknetwerk: cc.zoeknetwerk }));
}

// 7d. Een productbedrag dat gelijk is aan het campagnetotaal (de meubelzaak: de klikken en de kosten in de zin waren die van de campagne).
{
  const inv = lfDiagnoseInvoer();
  const PROD = "Hoekbank Bergamo.example";
  const blad = bouwFeitenblad({ ...inv, producten: [{ month: "2026-11-01", product_title: PROD, campaign_name: GAMMA, cost: 700, conversions: 0, conversions_value: 0, clicks: 300, impressions: 9000 }] });
  const kosten = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === GAMMA && f.metriek === "kosten" && f.periode === FOCUS && !f.basis)!;
  const bedrag = `US$ ${kosten.waarde.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const stap = { stepNumber: 6, stepName: "x", narrative: "", step_conclusion: "", log_entries: [], actions: [], findings: [
    { entity_type: "product", entity_name: PROD, metric: "Spend", current_value: 700, cause: `Product pakt ${bedrag} kosten in ${GAMMA} zonder een enkele conversie.` },
  ] } as unknown as ParsedStepOutput;
  const uit = pasCijferpoortToe(stap, blad);
  const cause = String((uit.stap.findings ?? [])[0]?.cause ?? "");
  check("7d: de kosten van de campagne bij het product worden geweigerd", !cause.includes(bedrag), `${cause} | ${JSON.stringify(uit.rapport.fouten.map((f) => f.uitleg))}`);
  const eigen = pasCijferpoortToe({ ...stap, findings: [{ ...(stap.findings ?? [])[0], cause: `Product kostte US$ 700,00 in ${GAMMA} zonder een enkele conversie.` }] } as never, blad);
  check("7d tegenvoorbeeld: het eigen bedrag van het product blijft", String((eigen.stap.findings ?? [])[0]?.cause ?? "").includes("US$ 700,00"), String((eigen.stap.findings ?? [])[0]?.cause));
  const geheel = toetsTekst(`De campagne ${GAMMA} kostte ${bedrag} in november.`, blad);
  check("7d tegenvoorbeeld: het campagnebedrag bij de campagne zelf blijft", geheel.tekst.includes(bedrag), geheel.tekst);
}

// 7e/7f. De webshop met flessen: vrijwel alle waarde uit aankopen, de kolom telt winkelwagens mee. Geen leadvragen, D10 en
//        jaar op jaar op de aankopen.
const AANKOOP = "Winkel Aankoop.example", WAGEN = "web winkelwagen.example";
const ACTIES: R[] = [
  { conversion_action_id: "11", name: AANKOOP, category: "PURCHASE", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED", last_request_at: "2026-12-18 10:00:00" },
  { conversion_action_id: "12", name: WAGEN, category: "DEFAULT", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: false, include_in_conversions_metric: false, status: "ENABLED" },
];
{
  const fles: Camp[] = [{ naam: HOOFD, type: "PERFORMANCE_MAX", per: (m) => (m === "2025-11" ? [5100, 1400, 28800] : m === "2026-11" ? [3050, 820, 17300] : [3000, 800, 16000]) }];
  const inv = invoerVan(fles);
  const maanden = (inv.account as R[]).flatMap((r) => {
    const aankopen = r.month === "2025-11-01" ? 410 : r.month === "2026-11-01" ? 280 : 270;
    const waarde = r.month === "2025-11-01" ? 28700 : r.month === "2026-11-01" ? 17250 : 15950;
    return [
      { month: r.month, conversion_action_id: "11", conversion_action_name: AANKOOP, campaign_name: HOOFD, conversions: aankopen, conversions_value: waarde },
      { month: r.month, conversion_action_id: "12", conversion_action_name: WAGEN, campaign_name: HOOFD, conversions: rond(Number(r.conversions) - aankopen), conversions_value: rond(Number(r.conversions_value) - waarde) },
    ];
  });
  const blad = bouwFeitenblad({ ...inv, conversieactieMaanden: maanden, conversieactieCategorieen: ACTIES });
  const u = stelDiagnoses(blad, ctxVan(fles, { conversieacties: conversieactiesUitRijen(ACTIES, maanden, { focusMaand: FOCUS }), conversieactieMaanden: maanden, conversieactieCategorieen: ACTIES }));
  koppelDiagnoses(blad, u);
  const vragen = kiesVragen(u.diagnoses, u.klantvragen ?? []);
  const alle = [...vragen.vragen, ...vragen.overloop].join(" || ");
  check("7f: geen vraag naar leads bij een webshop met vrijwel alle waarde uit aankopen", !/\blead/i.test(alle), alle);
  check("7f: de doelvraag blijft, zonder leads", /Welk doel \(kosten per verkoop of ROAS\)/.test(alle), alle);
  check("7f: geen offertes in de vraag naar de verkoopkanalen, en de orderwaarde is bekend (alleen de marge gevraagd)", !/offerte/i.test(alle) && /Verkoopt u alleen via de webshop/.test(alle) && /Welke brutomarge zit er gemiddeld op een verkoop/.test(alle) && !/Wat is de gemiddelde orderwaarde/.test(alle), alle);
  const d10 = u.diagnoses.find((d) => d.detector === "orderwaarde");
  const t10 = d10 ? vulVerwijzingenIn(`${d10.label} | ${d10.toelichting}`, blad).tekst : "";
  check("7e: D10 rekent op de aankopen: kosten per aankoop tegen de orderwaarde uit aankopen", !!d10 && /kosten per aankoop/.test(t10) && /orderwaarde uit aankopen/.test(t10) && /Geen productprijzen: de orderwaarde komt uit de aankopen/.test(t10), t10);
  const regel = typeof nieuw(Fmt, "aankoopJaarOpJaar") === "function" ? nieuw(Fmt, "aankoopJaarOpJaar")(blad) : "";
  check("7e: jaar op jaar op aankopen: aankopen -31,7%, orderwaarde -12,0%", /aankopen -31,7% \(410,0 naar 280,0\)/.test(regel) && /orderwaarde -12,0%/.test(regel), regel);
  const meting = u.diagnoses.find((d) => d.detector === "meting");
  const kort = Fmt.aankoopRegel(meting, blad) ?? "";
  check("7e: en die regel staat in 'In het kort' (de aankoopregel)", /Tegen november 2025 op aankopen/.test(kort), kort);
  // Tegenvoorbeeld (vorige ronde, leadaccount met verkoopimport): daar blijft de leadvraag.
  const lfBlad = bouwFeitenblad(lfDiagnoseInvoer());
  const lfU = stelDiagnoses(lfBlad, lfContext());
  const lfVragen = kiesVragen(lfU.diagnoses, lfU.klantvragen ?? []);
  check("7f tegenvoorbeeld: zonder aankoopfeiten blijft de doelvraag met leads", [...lfVragen.vragen, ...lfVragen.overloop].some((q) => q === Diag.DOELVRAAG), JSON.stringify(lfVragen.vragen));
  check("7f tegenvoorbeeld: zonder aankoopfeiten blijft de vraag naar de verkoopkanalen met offertes (de klantfeiten van de vorm kennen de kanalen niet)", [...lfVragen.vragen, ...lfVragen.overloop].every((q) => q !== Diag.VERKOOPKANALEN_VRAAG_WEBSHOP), JSON.stringify(lfVragen.vragen));
}

// ═════════════════════════════════════════════════════════════════════════════
// 10a. Catch als waarschijnlijk bewuste sculpting (de meubelzaak: een bod van enkele centen en merkuitsluitingen in de Catch-campagne).
// ═════════════════════════════════════════════════════════════════════════════
{
  const NIEUW = "Shopping Gamma | Catch non-brand | Nov 2026";
  const hernoem = (inv: FeitenInvoer): FeitenInvoer => ({
    ...inv,
    campagnes: (inv.campagnes as R[]).map((r) => (r.campaign_name === CATCH ? { ...r, campaign_name: NIEUW } : r)),
    impressieAandeel: (inv.impressieAandeel as R[]).map((r) => (r.campaign_name === CATCH ? { ...r, campaign_name: NIEUW } : r)),
  });
  const strat = (naam: string, prioriteit: number) => ({ naam, actief: true, strategie: "handmatig", shoppingPrioriteit: prioriteit } as unknown as CampagneStrategie);
  const strategieen = [strat(NIEUW, 2), strat(GAMMA, 0)];
  const wijzigingen = Array.from({ length: 30 }, (_, i) => ({ change_datetime: "2026-11-15T15:33:57Z", campaign_name: NIEUW, resource_type: "AD_GROUP_CRITERION", change_type: "CREATE",
    new_value: JSON.stringify({ adGroupCriterion: { listingGroup: { type: "UNIT", caseValue: { productItemId: { value: `p${i}` } } }, cpcBidMicros: "60000" } }) }));
  const draai = (merk: Map<string, number> | null) => {
    const blad = bouwFeitenblad(hernoem(lfDiagnoseInvoer()));
    const u = stelDiagnoses(blad, lfContext({ strategieen, wijzigingen, catalogus: [], merkUitsluitingen: merk } as never));
    koppelDiagnoses(blad, u);
    return { u, a: u.diagnoses.find((d) => d.regel === "S-02") };
  };
  const { u, a } = draai(new Map([[NIEUW.toLowerCase(), 53]]));
  check("10a: laag bod plus merkuitsluitingen: oranje, 'waarschijnlijk bewust (sculpting)'", a?.uitkomst === "oranje" && /sculpting/.test(a.label), `${a?.uitkomst} ${a?.label}`);
  const k = a?.gevolgen.kandidaatActies[0];
  check("10a: de actie begint met bevestigen, meet bij 'ja' en zet pas bij 'nee' iets terug", !!k && /^Bevestigen of de sculpting/.test(k.ingreep) && /verkopen en kosten/.test(k.ingreep) && /Zo niet:/.test(k.ingreep) && !/Hoog naar Laag/i.test(k.ingreep), k?.ingreep);
  check("10a: geen 'Een test kost budget' als risico", !!k && !/Een test kost budget/.test(k.risico), k?.risico);
  const vragen = kiesVragen(u.diagnoses, []).vragen;
  check("10a: de vraag noemt sculpting en staat in de top drie", vragen.slice(0, 3).some((q) => q.includes(CATCH_VRAAG_KERN) && /sculpting/.test(q)), vragen.slice(0, 3).join(" || "));
  // Tegenvoorbeeld (de vorige ronde: het mechanisme stellig): zonder merkuitsluitingen blijft het rood en stellig.
  const zonder = draai(new Map([[NIEUW.toLowerCase(), 0]])).a;
  check("10a tegenvoorbeeld: zonder merkuitsluitingen blijft de Catch-opzet een stellig mechanisme (rood)", !!zonder && /afgeknepen door de Catch-opzet/.test(zonder.label) && zonder.uitkomst === "rood", `${zonder?.uitkomst} ${zonder?.label}`);
  const ongemeten = draai(null).a;
  check("10a tegenvoorbeeld: niet gemeten (null) is geen sculpting", !!ongemeten && !/sculpting/.test(ongemeten.label), ongemeten?.label);
}

// 10b. Het eigen merk: de fabrikant in de merkcampagne telt niet (de vuurtafels), en generieke woorden ook niet (de flessen).
{
  const inv: R[] = [
    { campaign_name: "Zoek - Brand", keyword_text: "vlammeco", status: "ENABLED" },
    { campaign_name: "Zoek - Brand", keyword_text: "tuinplezier kortingscode", status: "ENABLED" },
    { campaign_name: "Zoek - Brand", keyword_text: "tuin plezier", status: "ENABLED" },
    { campaign_name: "Zoek - Brand", keyword_text: "buitenhaarden opruiming", status: "ENABLED" },
    { campaign_name: "Zoek - Brand", keyword_text: "tuin plezir kortingscode", status: "ENABLED" },
    { campaign_name: "Zoek - Brand", keyword_text: "vlammeco tuinplezier", status: "ENABLED" },
  ];
  const catalogus: R[] = [...Array.from({ length: 30 }, () => ({ brand: "vlammeco" })), ...Array.from({ length: 50 }, () => ({ brand: "tuinplezier" })), ...Array.from({ length: 900 }, () => ({ brand: "polyhout" }))];
  const merk = Feiten.merkwoordenUit(inv, null, { eigenMerk: "TuinPlezier", catalogus } as never);
  check("10b: de fabrikant (in de catalogus) en een generiek zoekwoord tellen niet als eigen merk", !merk.includes("vlammeco") && !merk.includes("buitenhaarden opruiming"), JSON.stringify(merk));
  check("10b: het eigen merk blijft, los en aan elkaar geschreven", merk.includes("tuinplezier kortingscode") && merk.includes("tuin plezier") && merk.includes("tuinplezier"), JSON.stringify(merk));
  check("10b: een tikfout in het eigen merk blijft; de fabrikant naast het eigen merk ook (het zoekwoord gaat over de winkel)", merk.includes("tuin plezir kortingscode") && merk.includes("vlammeco tuinplezier"), JSON.stringify(merk));
  check("10b: 'vlammeco tafel' is dan geen merkterm", !Feiten.bevatMerkwoord("vlammeco vuurtafel", merk) && Feiten.bevatMerkwoord("tuinplezier kortingscode", merk));
  // De flessen: generieke woorden in een merkcampagne.
  const fles = Feiten.merkwoordenUit([
    { campaign_name: "Video - Merk.example", keyword_text: "flessen", status: "ENABLED" }, { campaign_name: "Video - Merk.example", keyword_text: "drinkflessen", status: "ENABLED" },
    { campaign_name: "Zoek - Brand", keyword_text: "kruikje drinkfles", status: "ENABLED" }, { campaign_name: "Zoek - Brand", keyword_text: "kruikie", status: "ENABLED" },
  ], null, { eigenMerk: "Kruikje", catalogus: [{ brand: "kruikje" }] } as never);
  check("10b: generieke woorden in een merkcampagne tellen niet; het eigen merk wel", !fles.includes("flessen") && !fles.includes("drinkflessen") && fles.includes("kruikje drinkfles") && fles.includes("kruikje"), JSON.stringify(fles));
  check("10b: een tikfout in het eigen merk (de merkcampagne biedt bewust op varianten) blijft een merkwoord", fles.includes("kruikie"), JSON.stringify(fles));
  // Tegenvoorbeeld zonder eigen merk: een merkwinkel (één merk in de hele catalogus) houdt zijn merk; een wederverkoper niet.
  const winkel = Feiten.merkwoordenUit([{ campaign_name: "Merk", keyword_text: "kruikje fles", status: "ENABLED" }], null, { catalogus: [{ brand: "kruikje" }, { brand: "kruikje" }] } as never);
  check("10b tegenvoorbeeld: zonder eigen merk houdt een merkwinkel zijn merkwoorden", winkel.includes("kruikje fles"), JSON.stringify(winkel));
  const zonderAlles = Feiten.merkwoordenUit(inv, null);
  check("10b tegenvoorbeeld: zonder catalogus en eigen merk het oude gedrag (alles uit de merkcampagne)", zonderAlles.length === 6, JSON.stringify(zonderAlles));
  check("10b: merkSleutel van een domein of accountnaam", nieuw(Feiten, "merkSleutel")?.("https://www.Tuin-Plezier.example.com/") === "tuinplezierexample" && nieuw(Feiten, "merkSleutel")?.("Meubel.com") === "meubel");
}

// 10c. Een D-rij voor apparaten met een conclusie en het aantal verkopen (de meubelzaak: mobiel droeg het grootste deel van de kosten tegen een duidelijk lagere ROAS dan desktop).
{
  const app = (device: string, cost: number, conversions: number, conversions_value: number) => ["2026-08", "2026-09", "2026-10", "2026-11"].map((m) => ({ month: `${m}-01`, device, level: "account", cost: cost / 4, conversions: conversions / 4, conversions_value: conversions_value / 4, clicks: 1, impressions: 1 }));
  const blad = bouwFeitenblad({ ...lfDiagnoseInvoer(), apparaten: [...app("MOBILE", 96000, 200, 153600), ...app("DESKTOP", 40000, 140, 116000), ...app("TABLET", 4000, 14, 22000)] });
  const diag = nieuw(Segmenten, "diagnoseApparaten");
  const periodes: Array<{ id: string; tekst: string }> = [];
  const np = (t: string) => { const id = `P${900 + periodes.length}`; periodes.push({ id, tekst: t }); return id; };
  const d = typeof diag === "function" ? diag(blad, { waardeBruikbaar: true, verkopen: { aantal: 45, van: "2026-07", tot: "2026-11" }, nieuwePeriode: np }) : null;
  const t = d ? d.toelichting.replace(/\{(P\d+)\}/g, (_: string, id: string) => periodes.find((p) => p.id === id)?.tekst ?? id) : "";
  check("10c: een rij apparaten met het aandeel van mobiel in de kosten en de ROAS tegen desktop", !!d && /mobiel 68,6% van de kosten/.test(t) && /ROAS 1,60x/.test(t) && /desktop 28,6%.*ROAS 2,90x/.test(t), t);
  check("10c: met een conclusie (eerst de pagina op mobiel, geen bodcorrectie) en het aantal verkopen", !!d && d.uitkomst === "oranje" && /geen bodcorrectie/.test(d.label) && /45,0 verkopen/.test(t) && /te weinig verkopen om per apparaat op te bieden/.test(t), `${d?.label} | ${t}`);
  check("10c: de vraag gaat over de pagina op mobiel, niet over een bod", !!d && d.gevolgen.vragen.length === 1 && /Werkt de site op mobiel/.test(d.gevolgen.vragen[0]) && d.gevolgen.kandidaatActies.length === 0);
  // Tegenvoorbeeld: gelijk rendement is groen en zonder vraag; zonder bruikbare waarde geen ROAS in de tekst.
  const gelijk = bouwFeitenblad({ ...lfDiagnoseInvoer(), apparaten: [...app("MOBILE", 60000, 100, 150000), ...app("DESKTOP", 40000, 70, 100000)] });
  const dg = typeof diag === "function" ? diag(gelijk, { waardeBruikbaar: true, verkopen: null, nieuwePeriode: np }) : null;
  check("10c tegenvoorbeeld: gelijk rendement is groen, zonder vraag", !!dg && dg.uitkomst === "groen" && dg.gevolgen.vragen.length === 0, dg?.label);
  const dr = typeof diag === "function" ? diag(blad, { waardeBruikbaar: false, verkopen: null, nieuwePeriode: np }) : null;
  check("10c tegenvoorbeeld: zonder bruikbare waarde geen ROAS per apparaat", !!dr && !/ROAS/.test(periodes.at(-1)?.tekst ?? "ROAS") && dr.uitkomst === "groen", periodes.at(-1)?.tekst);
  // In de keten: de rij staat er.
  const u = stelDiagnoses(blad, lfContext());
  check("10c: stelDiagnoses geeft de apparatenrij (SG-01)", u.diagnoses.some((x) => x.regel === "SG-01"), u.diagnoses.map((x) => x.regel).join(","));
}

// 10e. De cijferpoort overschrijft geen weekcijfer met de maandwaarde (de vuurtafels: het weekcijfer werd de ROAS van de maand).
{
  const NAAM = "Zoek Beton Vuurschalen.example";
  const camp: Camp[] = [{ naam: NAAM, type: "SEARCH", per: (m) => (m === "2026-11" ? [16000, 50, 80000] : [5000, 20, 40000]) }];
  const dagen: R[] = [];
  for (let d = 1; d <= 30; d++) {
    const dag = `2026-11-${String(d).padStart(2, "0")}`;
    const week = d >= 16 && d <= 22;
    dagen.push({ date: dag, campaign_name: NAAM, cost: week ? 1000 : 16000 / 30, conversions: 1, conversions_value: week ? 1500 : 3000, clicks: 10, impressions: 100 });
  }
  const blad = bouwFeitenblad(invoerVan(camp, { weekCampagnes: weekCampagnes(dagen, FOCUS) } as never));
  const wk = blad.feiten.find((f) => f.niveau === "week" && f.campagne === NAAM && f.metriek === "roas" && Math.abs(f.waarde - 1.5) < 0.01);
  const zin = `In de week van 16 tot 22 november was de ROAS van ${NAAM} 1,50x.`;
  const uit = toetsTekst(zin, blad);
  check("10e: een weekcijfer blijft staan (wordt niet de maandwaarde)", !!wk && uit.tekst.includes("1,50x") && !/5,00/.test(uit.tekst), `${!!wk} | ${uit.tekst}`);
  const fout = toetsTekst(`In de week van 16 tot 22 november was de ROAS van ${NAAM} 3,10x.`, blad);
  check("10e: een fout weekcijfer wordt niet 'hersteld' naar de maandwaarde", !/5,00/.test(fout.tekst), fout.tekst);
  // Tegenvoorbeeld: een zin over de maand wordt nog steeds hersteld als het een slip is.
  const maand = toetsTekst(`In november was de ROAS van ${NAAM} 5,05x.`, blad);
  check("10e tegenvoorbeeld: een maandzin met een slip wordt nog hersteld naar de maandwaarde", /5,00x/.test(maand.tekst), maand.tekst);
}

console.log(`\njury 19 december (wijzigingen, stapzinnen, accountregels): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
