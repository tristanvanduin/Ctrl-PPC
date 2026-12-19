// Test: de jury van de maandrun van 19 december 2026 op drie echte accounts, verbeterpunten 1 en 2 van het overkoepelende
// plan: (1) elk getal bij zijn eigen object (een pauze van een advertentie of zoekwoorden krijgt nooit het bedrag van de
// campagne; "item_id" is een product-id, een labelwaarde niet; nooit het accounttotaal op een segment in de opslag;
// "rendeert" op de eigen ROAS van de campagne) en (2) de regel wint van de modeltekst (ingreep, voorwaarde, risico en
// evaluatie van de regel; de actie van een rode diagnose is verplicht; elke kandidaat die wegvalt staat in de bijlage;
// "gedekt" kijkt naar laag, detector en knop, niet alleen de campagnenaam; een budget omhoog alleen boven break-even in de
// focusmaand EN de lopende maand, en in stappen van hooguit 20%; "het budget remde rendabele verkopen" is een vraag, geen feit).
//
// Alle namen en bedragen zijn verzonnen (.example); de patronen komen uit de run. LES UIT DE VORIGE RONDES (elke reparatie
// bracht een nieuwe fout van hetzelfde gewicht mee): bij elke regel staat het tegenvoorbeeld van deze en de vorige ronde, en
// waar het kan wordt de KLANTTEKST getoetst (klantversieMetRegels), niet alleen de functie. Nieuwe functies worden optioneel
// aangeroepen, zodat deze test op de basis per check faalt en niet op een ontbrekende export.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__jury_1219_maand_object_regel_test.ts

import * as F from "./format";
import * as R from "./actieregels";
import * as A from "@/lib/analysis/maand-aanbevelingen";
import * as B from "./budgetlat";
import { toetsBevindingGetallen } from "./cijferpoort";
import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses, type DiagnoseContext } from "./diagnose";
import { conversieactiesUitRijen } from "./detectoren-blok-c-data";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import { lfBlokCInvoer } from "./__lf_vorm";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import type { FinalSopRecommendation, ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Finding } from "@/lib/schema/analysis-schema";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${String(detail).slice(0, 500)}`); }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const los = (m: unknown, naam: string): any => (m as Record<string, unknown>)[naam];

const diag = (over: Partial<Diagnose> & Pick<Diagnose, "id" | "detector" | "uitkomst" | "label">): Diagnose => ({
  regel: "X", toelichting: "", bewijs: [], zekerheid: "middel", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] }, ...over,
});
const kand = (over: Partial<KandidaatActie> & Pick<KandidaatActie, "object" | "ingreep" | "laag">): KandidaatActie => ({
  waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "deze maand", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", bewijs: [], ...over,
});
type Rec = FinalSopRecommendation & { bronstap: number };
const rec = (object: string, handeling: string, over: Partial<Rec> = {}): Rec => ({
  bronstap: 7, route: "recovery", object, handeling, doel: "Herstel van vertoningsvolume", meet_via: "ROAS", voorwaarde: "", beslisregel: "", risico: "Een test kost budget zonder zekerheid dat hij rendeert.", ...over,
});
const stap = (nummer: number, acties: Array<[string, string | null]>): ParsedStepOutput => ({
  stepNumber: nummer, stepName: `Stap ${nummer}`, narrative: "", log_entries: [], findings: [], status: "OP SCHEMA", step_conclusion: "",
  actions: acties.map(([actie, campagne]) => ({ actie, campagne, deadline: "direct", verwachte_impact: "Effect niet te kwantificeren uit de data." })),
});
const klanttekst = (rijen: readonly F.Actierij[]) => F.klantversieMetRegels({ samenvatting: ["- 2026-11: kosten US$ 1.000."], acties: rijen, vragen: [] }).tekst;

(async () => {
  // ═══ 1a. Een pauze van een deel van de campagne krijgt nooit het bedrag van de campagne ═════════════════════════════
  console.log("1a. bedrag bij het eigen object");
  const ZOEK = "Zoek - Alfa.example Vuurtafels (Tafels) - tROAS 3.9";
  const kosten = new Map([[ZOEK, 4321.09]]);
  const lot1 = A.aanbevelingenMetLot([stap(8, [
    [`Pauzeer RSA 1234567890 in advertentiegroep 'Algemeen (geen conversies)' binnen '${ZOEK}' ter voorkoming van inefficiënte spend.`, ZOEK],
    ["Pauzeer non-converterende zoekwoorden in ad groups Alfa.example, Graniet en Tank", ZOEK],
    [`Pauzeer ${ZOEK} tot de feed is hersteld`, ZOEK],
  ])], { stappenZonderData: [], campagnes: [ZOEK], kostenFocusmaand: kosten, focusMaand: "2026-11", maxAanbevelingen: 5 });
  const doelen = lot1.aanbevelingen.map((a) => a.doel);
  const metBedrag = doelen.filter((d) => /4\.321,09/.test(d));
  check("1a 'Pauzeer RSA ... in advertentiegroep ... binnen <campagne>': nooit het bedrag van de campagne", !!lot1.aanbevelingen[0] && !/4\.321,09/.test(lot1.aanbevelingen[0].doel) && /geen bedrag/.test(lot1.aanbevelingen[0].doel), lot1.aanbevelingen[0]?.doel);
  check("1a 'Pauzeer non-converterende zoekwoorden in ad groups ...': nooit het bedrag van de campagne", !!lot1.aanbevelingen[1] && !/4\.321,09/.test(lot1.aanbevelingen[1].doel), lot1.aanbevelingen[1]?.doel);
  check("1a tegenvoorbeeld: een pauze van de campagne zelf houdt het bedrag uit de maandtabel", !!lot1.aanbevelingen[2] && /4\.321,09/.test(lot1.aanbevelingen[2].doel), lot1.aanbevelingen[2]?.doel);
  check("1a twee acties op één campagne hebben nooit hetzelfde bedrag, en de som blijft onder de campagnekosten", metBedrag.length <= 1, doelen.join(" | "));
  const pz = los(A, "pauzeertCampagneZelf");
  check("1a pauzeertCampagneZelf: 'Pauzeer de campagne <naam>' ja, 'Pauzeer de advertenties in <naam>' nee",
    !!pz && pz(`Pauzeer de campagne ${ZOEK}`, ZOEK) === true && pz(`Pauzeer de advertenties in ${ZOEK}`, ZOEK) === false && pz(`Pauzeer ${ZOEK} om budget te sparen voor de productgroep`, ZOEK) === true);

  // ═══ 1b. Het product-id: "item_id" telt, een labelwaarde niet ════════════════════════════════════════════════════════
  console.log("1b. product-id");
  const PMAX = "Alfa.example - PMax - Feed Only (US) - tROAS 6.1";
  const voorstel = "Sluit item_id vt-ijs02 tijdelijk uit via productfilter of ken custom_label_0 'zwak' toe om verdere budgetlekkage in PMax te stoppen.";
  check("1b 'Sluit item_id vt-ijs02 ... of ken custom_label_0 'zwak' toe' geeft vt-ijs02", R.productIdUitTekst(voorstel) === "vt-ijs02", String(R.productIdUitTekst(voorstel)));
  check("1b ook 'item-id: vt-ijs02' en 'Item ID vt-ijs02'", R.productIdUitTekst("Zet item-id: vt-ijs02 in een eigen groep") === "vt-ijs02" && R.productIdUitTekst("Sluit Item ID vt-ijs02 uit") === "vt-ijs02");
  const pmaxRij: F.Actierij = { campagne: PMAX, ingreep: voorstel, waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "Nu", wie: "Bureau", bron: "stap 6", laag: "feed", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "" };
  const lbl = R.legLangsEigenRegels(pmaxRij, { verboden: new Set(["geen_producten_verwijderen"]), naPiek: null, diagnoses: [] } as never);
  check("1b de klantlaag noemt het product (vt-ijs02), niet de labelwaarde ('zwak')", /\(product: vt-ijs02\)/.test(lbl.rij.ingreep) && !/zwak/.test(lbl.rij.ingreep), lbl.rij.ingreep);
  check("1b en in de klanttekst bovenaan ook", /vt-ijs02/.test(klanttekst([lbl.rij])) && !/zwak/.test(klanttekst([lbl.rij])), klanttekst([lbl.rij]));
  check("1b tegenvoorbeeld: alleen een labelwaarde ('ken custom_label_0 'zwak' toe') is geen product", R.productIdUitTekst("Ken custom_label_0 'zwak' toe aan de slechtste producten") === null, String(R.productIdUitTekst("Ken custom_label_0 'zwak' toe aan de slechtste producten")));
  const bekend = (k: string) => k === "tafel glas.example";
  check("1b tegenvoorbeeld: een productnaam tussen aanhalingstekens blijft, als hij in de productrijen staat", R.productIdUitTekst("Sluit product 'Tafel Glas.example' uit", bekend as never) === "Tafel Glas.example");
  check("1b een naam tussen aanhalingstekens die geen product is, telt met de productrijen niet", R.productIdUitTekst("Sluit 'Algemene Groep' uit", bekend as never) === null);
  check("1b tegenvoorbeeld (vorige ronde): 'Item ID shop_0001' en shopify_ blijven werken", R.productIdUitTekst("Sluit product Item ID shop_0001 uit") === "shop_0001" && R.productIdUitTekst("Sluit shopify_us_1_2 uit") === "shopify_us_1_2");

  // ═══ 1c. De opslag: nooit het accounttotaal op een segment ════════════════════════════════════════════════════════════
  console.log("1c. opslag");
  const blad = bouwFeitenblad(lfBlokCInvoer());
  const accKosten = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand)!;
  const accConv = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "conversies" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand)!;
  const bev = (entity_name: string, metric: string, current_value: number): Finding => ({ step: 6, issue_cluster: "product_mix", entity_type: "account", entity_name, metric, current_value, previous_value: null, change_pct: null, severity: "high", insight_type: "risk", is_seasonal: false, is_structural: true, cause: null } as unknown as Finding);
  for (const naam of ["Zero-Conversion Products (412 SKU's)", "Productcatalogus 0-conversie segment", "Non-converting Ads Segment (158 ads)", "Search Overlap / Multi-Campaign Routing", "Zombie Producten (97 SKU's)"]) {
    const h = toetsBevindingGetallen(bev(naam, "Spend", accKosten.waarde), blad);
    check(`1c "${naam}" met de kosten van het account: geen current_value`, h.bevinding.current_value === null, JSON.stringify(h.wijzigingen));
  }
  const deel = toetsBevindingGetallen(bev("Heel account", "Brand Search Cost Share", accKosten.waarde), blad);
  check("1c 'Heel account' met een deel-metriek (Brand Search Cost Share) en de accountkosten: geen current_value", deel.bevinding.current_value === null, JSON.stringify(deel.wijzigingen));
  check("1c tegenvoorbeeld: 'Heel account' / Spend houdt het accounttotaal", toetsBevindingGetallen(bev("Heel account", "Spend", accKosten.waarde), blad).bevinding.current_value === accKosten.waarde);
  check("1c tegenvoorbeeld: een segment met zijn eigen bedrag houdt het", toetsBevindingGetallen(bev("Niet-converterende SKU pool (412 producten)", "Spend", 1234.5), blad).bevinding.current_value === 1234.5);
  check("1c tegenvoorbeeld (vorige ronde): 'Conversietelling (leads en orders gemengd)' houdt de conversies van het account", toetsBevindingGetallen(bev("Conversietelling (leads en orders gemengd)", "Conversies", accConv.waarde), blad).bevinding.current_value === accConv.waarde);

  // ═══ 1d. "Rendeert" op de eigen ROAS van de campagne (BP-01) ══════════════════════════════════════════════════════════
  console.log("1d. rendeert per campagne");
  {
    const FOCUS = "2026-11";
    const MAANDEN = ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    const rond = (x: number) => Math.round(x * 100) / 100;
    type Rij = Record<string, unknown>;
    const HOOG = "Kruiken Catalogus B.example", LAAG = "Actie Seizoen.example";
    const stilVoorjaar: Record<string, number> = { "2026-02": 900, "2026-03": 700, "2026-04": 800 };
    const k = (m: string) => (m === "2025-11" ? 2500 : stilVoorjaar[m] ?? 1500);
    // [kosten, conversies, waarde]: aankopen van 58 met 1,95 tussenstappen per aankoop (de vorm van de webshop van de vorige ronde).
    const p = (kosten: number, roas: number): [number, number, number] => { const w = kosten * roas; const a = w / 58.2; return [kosten, a * 2.95, w]; };
    const camps = (laagRoas: number) => [
      { naam: HOOG, per: (m: string) => (m === FOCUS ? p(1180, 8) : p(k(m), 4.85)) },
      { naam: LAAG, per: (m: string) => (m === FOCUS ? p(1190, laagRoas) : p(k(m), 4.85)) },
    ];
    const keten = (laagRoas: number) => {
      const campagnes: Rij[] = [];
      for (const m of MAANDEN) for (const c of camps(laagRoas)) {
        const x = c.per(m);
        campagnes.push({ month: `${m}-01`, campaign_name: c.naam, campaign_type: "PERFORMANCE_MAX", cost: rond(x[0]), conversions: rond(x[1]), conversions_value: rond(x[2]), clicks: Math.round(x[0] / 2), impressions: Math.round(x[0] * 20) });
      }
      const account = MAANDEN.map((m) => {
        const rijen = campagnes.filter((r) => String(r.month).startsWith(m));
        const som = (s: string) => rond(rijen.reduce((a, r) => a + Number(r[s]), 0));
        return { month: `${m}-01`, cost: som("cost"), conversions: som("conversions"), conversions_value: som("conversions_value"), clicks: som("clicks"), impressions: som("impressions") };
      });
      const meta = [HOOG, LAAG].map((naam) => ({ campaign_name: naam, campaign_type: "PERFORMANCE_MAX", bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 40, serving_status: "SERVING", bidding_strategy_system_status: "ENABLED", primary_status: "LIMITED", primary_status_reasons: "BUDGET_CONSTRAINED", budget_recommended: 80 }));
      const ACTIES: Rij[] = [
        { conversion_action_id: "11", name: "Winkel.example Aankoop", category: "PURCHASE", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, status: "ENABLED", last_request_at: "2026-12-18 10:00:00" },
        { conversion_action_id: "12", name: "web winkelwagen.example", category: "DEFAULT", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: false, include_in_conversions_metric: false, status: "ENABLED" },
      ];
      const maanden = account.flatMap((r) => {
        const a = Number(r.conversions) / 2.95;
        return [
          { month: r.month, conversion_action_id: "11", conversion_action_name: "Winkel.example Aankoop", conversions: rond(a), conversions_value: rond(Number(r.conversions_value) - 0.2 * a) },
          { month: r.month, conversion_action_id: "12", conversion_action_name: "web winkelwagen.example", conversions: rond(a * 1.95), conversions_value: rond(0.2 * a) },
        ];
      });
      const strat = campagneStrategieen(meta, [], FOCUS);
      const inv: FeitenInvoer = { focusMaand: FOCUS, valuta: "AUD", account, campagnes, campagneMeta: meta, biedstrategieen: strat, conversieactieMaanden: maanden, conversieactieCategorieen: ACTIES };
      const b = bouwFeitenblad(inv);
      const ctx: DiagnoseContext = { accounttypeIngesteld: false, doelenIngesteld: false, conversieactiesBekend: true, wijzigingen: [], vandaag: "2026-12-19", strategieen: strat,
        conversieacties: conversieactiesUitRijen(ACTIES, maanden, { focusMaand: FOCUS }), conversieactieMaanden: maanden, conversieactieCategorieen: ACTIES } as DiagnoseContext;
      const u = stelDiagnoses(b, ctx);
      koppelDiagnoses(b, u);
      return u.diagnoses.find((d) => d.regel === "BP-01") ?? null;
    };
    const bp = keten(2.0);
    const kd = bp?.gevolgen.kandidaatActies[0];
    check("1d (vorm) BP-01 op het plafond", !!bp, "geen BP-01");
    check("1d de verhoging staat op de campagne die ZELF boven break-even rendeert, niet op de grootste onder break-even", !!kd && kd.object === HOOG && !kd.ingreep.includes(LAAG), `${kd?.object} || ${kd?.ingreep}`);
    check("1d het verbod op afschalen geldt niet voor de campagne onder break-even", !!bp && !(bp.campagnes ?? []).includes(LAAG), JSON.stringify(bp?.campagnes));
    check("1d de toelichting noemt de eigen ROAS per campagne en geen 'remde rendabele verkopen' als feit", !!bp && !/remde rendabele verkopen/.test(bp.toelichting) && /ROAS van de campagne zelf/.test(bp.toelichting) && /is een vraag/.test(bp.toelichting), bp?.toelichting);
    check("1d het label zegt dat alleen die campagne zelf boven break-even rendeert", !!bp && new RegExp(`alleen ${HOOG.replace(/\./g, "\\.")} rendeert zelf boven break-even`).test(bp.label), bp?.label);
    const beide = keten(7.5);
    check("1d tegenvoorbeeld: renderen beide zelf boven break-even, dan 'het rendement ligt boven break-even' en de grootste krijgt de stap", !!beide && /het rendement ligt boven break-even/.test(beide.label) && beide.gevolgen.kandidaatActies[0]?.object === LAAG && (beide.campagnes ?? []).length === 2, `${beide?.label} || ${beide?.gevolgen.kandidaatActies[0]?.object}`);
  }

  // ═══ 2a. De regel wint van de modeltekst (de Catch-opzet) ════════════════════════════════════════════════════════════
  console.log("2a. regel wint");
  const CATCH = "Shopping | Delta.example | Catch non-brand | Oct 2026", CATCH2 = "Shopping | Epsilon.example | Catch non-brand | Oct 2026", HOOFD = "Shopping | Delta.example - USA | Nov 2025";
  const catchK = kand({
    object: CATCH, laag: "bijsturing", voorrang: true,
    ingreep: `Bevestigen of de Catch-opzet bewust is; zo niet, het bod van de productgroepen in "${CATCH}" naar een realistische ondergrens (het niveau van de hoofdcampagne), of de prioriteit gelijk aan die van "${HOOFD}"`,
    verwachtEffect: "De hoofdcampagnes krijgen hun veilingen terug; geen bedrag te noemen", risico: "Laag: een bod of prioriteit terugzetten is met één wijziging terug te draaien",
    wanneer: "nu, na de bevestiging", bijSucces: "De geschikte vertoningen van de hoofdcampagnes herstellen", bijMislukking: "De vorige prioriteit en het vorige bod terugzetten", wie: "Bureau, met de klant",
  });
  const CATCH_D = diag({ id: "D7", detector: "aanbod", uitkomst: "rood", label: "Shopping wordt afgeknepen door de Catch-opzet", campagnes: [HOOFD, CATCH, CATCH2], catchOpzet: { hoofd: [HOOFD], nieuw: [CATCH, CATCH2] }, gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [catchK] } });
  const A14_D = diag({ id: "D10", detector: "budget", uitkomst: "rood", label: "campagne staat aan maar doet niet mee: verlies op rang, niet op budget", campagnes: [CATCH, CATCH2],
    gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [kand({ object: CATCH, laag: "hygiene", ingreep: "Opzet nalopen (ook x): bod, uitsluitingen en prioriteit; niet pauzeren voordat duidelijk is waar het verkeer heen moest" })] } });
  const catchModel = rec(CATCH, `Zet de Shopping-campagneprioriteit van '${CATCH}' en '${CATCH2}' terug van Hoog naar Laag om rangverlies en vertoningsblokkades op hoofdcampagnes op te heffen`);
  for (const [naam, ds] of [["D7 voor D10", [CATCH_D, A14_D]], ["D10 voor D7", [A14_D, CATCH_D]]] as const) {
    const kc = F.kiesActies({ aanbevelingen: [catchModel], diagnoses: ds });
    const rij = kc.rijen.find((r) => r.campagne === CATCH);
    const tekst = klanttekst(kc.rijen);
    check(`2a (${naam}) de Catch-actie begint met 'Bevestigen' (de voorwaarde van de regel)`, !!rij && /^Bevestigen/.test(rij.ingreep), rij?.ingreep);
    check(`2a (${naam}) geen 'Hoog naar Laag' zonder voorwaarde, in de tabel en in de klanttekst`, !kc.rijen.some((r) => /Hoog naar Laag/i.test(r.ingreep)) && !/Hoog naar Laag/i.test(tekst), tekst);
    check(`2a (${naam}) het risico en de evaluatie van de regel, niet 'Een test kost budget'`, !!rij && !/Een test kost budget/.test(rij.risico) && /geschikte vertoningen van de hoofdcampagnes/.test(rij.bijSucces), `${rij?.risico} || ${rij?.bijSucces}`);
    check(`2a (${naam}) één Catch-rij, de modeltekst staat in de bijlage (lot)`, kc.rijen.filter((r) => r.campagne === CATCH).length === 1 && kc.lot.some((l) => /Hoog naar Laag/.test(l)), kc.lot.join(" | "));
  }
  const kcU = F.kiesActies({ aanbevelingen: [rec(CATCH, `Voeg uitsluitingszoekwoorden toe aan '${CATCH}' voor 'gratis' (phrase)`)], diagnoses: [CATCH_D] });
  check("2a tegenvoorbeeld (vorige ronde): een andere knop op de Catch-campagne (uitsluitingen) houdt haar eigen tekst", kcU.rijen.some((r) => r.campagne === CATCH && /uitsluitingszoekwoorden/.test(r.ingreep)), kcU.rijen.map((r) => r.ingreep).join(" | "));
  check("2a tegenvoorbeeld: en de Catch-regel staat er dan apart bij (een andere knop dekt hem niet)", kcU.rijen.some((r) => r.campagne === CATCH && /^Bevestigen/.test(r.ingreep)), kcU.rijen.map((r) => r.ingreep).join(" | "));
  check("2a hefboom: 'campagneprioriteit' is de knop prioriteit", !!los(F, "hefboomVan") && los(F, "hefboomVan")("Zet de Shopping-campagneprioriteit terug").has("prioriteit"));

  // ═══ 2b. Budget: de regel, en alleen boven break-even in focusmaand EN lopende maand, in stappen van hooguit 20% ════════
  console.log("2b. budget");
  const FLES = "Flessen PMax.example", OVERIG = "Verkoop-PMax.example";
  const bpK = kand({ object: FLES, laag: "bijsturing", ingreep: "Eerst de lopende maand nalopen (ROAS op aankopen boven break-even, geen dagen zonder conversies); dan het dagbudget in stappen van hooguit 20% verhogen richting het aanbevolen budget, zolang de ROAS op aankopen boven break-even blijft; 14 dagen tussen de stappen", wanneer: "na controle van de lopende maand", risico: "Extra budget levert minder op dan het gemiddelde; ook een budgetwijziging kan een leerfase geven" });
  const BP_D = diag({ id: "D16", regel: "BP-01", detector: "budget", uitkomst: "rood", label: "budgetplafond in de piek: de campagnes gaven hun hele dagbudget uit en verliezen vertoningen op budget; het rendement ligt boven break-even", campagnes: [FLES], gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [bpK] } });
  const MERK_D = diag({ id: "D13", regel: "V16", detector: "merk", uitkomst: "oranje", label: "merkverkeer in Performance Max zonder merkcampagne: eerst een merkcampagne", campagnes: [FLES],
    gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [kand({ object: FLES, laag: "structuur", ingreep: "Eerst een merkcampagne met de exacte merkwoorden opzetten; daarna de merknaam uitsluiten in Performance Max met een merklijst" })] } });
  const modelBudget = rec(FLES, `Verhoog het dagbudget van ${FLES} van AU$40 naar AU$60 per dag om het IS-verlies door budget (61,5%) terug te dringen`, { route: "controlled scale" });
  const modelDoelgroep = rec(FLES, "Koppel first-party klantenlijsten als audience signals aan de asset groups van de actieve PMax campagnes");
  const modelProduct = rec(FLES, "Verhoog de zichtbaarheid van 'Kinderset.example' door deze op te nemen in een specifieke High-ROAS product asset group");
  const rendement = (lopend: number | null, focus = 5.05) => ({ breakEven: 3.33, perCampagne: (n: string) => (n === FLES ? { focus, lopend } : n === OVERIG ? { focus: 6, lopend: 4 } : null), lopendGeladen: true, lopendTot: "2026-12-11" });
  const kb = F.kiesActies({ aanbevelingen: [modelDoelgroep, modelBudget, modelProduct], diagnoses: [BP_D, MERK_D], rendement: rendement(1.61) } as never);
  const tb = klanttekst(kb.rijen);
  check("2b geen '+50% in één stap' (ook niet 'AU$60') in de tabel of de klanttekst", !kb.rijen.some((r) => /AU\$60|40 naar AU\$60/.test(r.ingreep)) && !/AU\$60/.test(tb), tb);
  check("2b de lopende maand onder break-even (1,61 tegen 3,33): geen budget omhoog, met de reden in de bijlage", !kb.rijen.some((r) => r.campagne === FLES && /budget/i.test(r.ingreep)) && kb.lot.some((l) => /lopende maand/.test(l) && /1,61/.test(l)), `${kb.rijen.map((r) => r.ingreep).join(" | ")} || ${kb.lot.join(" | ")}`);
  check("2b de merkactie staat in de tabel of in 'Keuze van de acties' (niet stil gedekt door de doelgroepactie)", kb.rijen.some((r) => /merkcampagne/.test(r.ingreep)) || kb.lot.some((l) => /D13/.test(l)), kb.lot.join(" | "));
  const prod = kb.rijen.find((r) => /Kinderset/.test(r.ingreep));
  check("2b een productactie op dezelfde campagne krijgt niet het moment van de budgetregel ('na controle van de lopende maand')", !!prod && !/lopende maand/.test(prod.wanneer), prod?.wanneer);
  const kbBoven = F.kiesActies({ aanbevelingen: [modelBudget], diagnoses: [BP_D], rendement: rendement(4.1) } as never);
  const bovenRij = kbBoven.rijen.find((r) => r.campagne === FLES);
  check("2b tegenvoorbeeld: boven break-even in beide maanden blijft de budgetactie, met de tekst van de regel (stappen van hooguit 20%)", !!bovenRij && /stappen van hooguit 20%/.test(bovenRij.ingreep) && !/AU\$60/.test(bovenRij.ingreep), bovenRij?.ingreep);
  const kbZonder = F.kiesActies({ aanbevelingen: [modelBudget], diagnoses: [BP_D] });
  check("2b ook zonder rendementsgegevens wint de regel van '+50% in één stap'", !kbZonder.rijen.some((r) => /AU\$60/.test(r.ingreep)), kbZonder.rijen.map((r) => r.ingreep).join(" | "));
  // Een budgetbedrag van het model zonder regel ernaast: door budgetstap().
  const los50 = rec(OVERIG, `Verhoog het dagbudget van ${OVERIG} van AU$40 naar AU$60 per dag`, { route: "controlled scale" });
  const kbLos = F.kiesActies({ aanbevelingen: [los50], diagnoses: [], rendement: rendement(4) } as never);
  const losRij = kbLos.rijen.find((r) => r.campagne === OVERIG);
  check("2b een modelbedrag van +50% wordt de eerste stap van hooguit 20% (AU$40 naar AU$48), zonder het einddoel", !!losRij && /van AU\$40 naar AU\$48/.test(losRij.ingreep) && !/AU\$60/.test(losRij.ingreep) && /hooguit 20%/.test(losRij.ingreep), losRij?.ingreep);
  check("2b en zo in de klanttekst", /AU\$48/.test(klanttekst(kbLos.rijen)) && !/AU\$60/.test(klanttekst(kbLos.rijen)), klanttekst(kbLos.rijen));
  const bg = los(B, "begrensBudgetVerhoging");
  check("2b tegenvoorbeeld: een stap van 10% blijft zoals hij is", !!bg && bg(`Verhoog het dagbudget van ${OVERIG} van 50 naar 55`) === null);
  check("2b tegenvoorbeeld: een verlaging blijft zoals het model haar schreef (eigenaar, vraag 12)", !!bg && bg("Verlaag het dagbudget van 100 naar 50") === null);
  check("2b 'met 50%' wordt 'met 20%'", !!bg && /met 20%/.test(bg("Verhoog het dagbudget met 50% om meer vertoningen te krijgen")?.tekst ?? ""));
  const kbOnder = F.kiesActies({ aanbevelingen: [los50], diagnoses: [], rendement: { ...rendement(4), perCampagne: () => ({ focus: 2.1, lopend: 4 }) } } as never);
  check("2b in de focusmaand onder break-even: geen budget omhoog", !kbOnder.rijen.some((r) => r.campagne === OVERIG), kbOnder.lot.join(" | "));
  const kbStil = F.kiesActies({ aanbevelingen: [los50], diagnoses: [], rendement: { ...rendement(4), perCampagne: () => ({ focus: 6, lopend: null }) } } as never);
  check("2b geen kosten in de lopende maand (stilstand): geen budget omhoog", !kbStil.rijen.some((r) => r.campagne === OVERIG) && kbStil.lot.some((l) => /geen kosten/.test(l)), kbStil.lot.join(" | "));
  const vb = los(B, "verhoogtBudget");
  check("2b tegenvoorbeeld: een verlaging met 'opschaling' in de reden is geen verhoging (de rendementspoort houdt haar niet tegen)", !!vb && vb("Verhoog het dagbudget van X met 20%") && !vb("Het budget in stappen van hooguit 20% terugbrengen, per campagne de duurste opschaling eerst") && !vb("Verlaag het dagbudget na de opschaling van november"));
  const kbVerlaag = F.kiesActies({ aanbevelingen: [rec(OVERIG, `Verlaag het dagbudget van ${OVERIG} van 100 naar 80 na de opschaling van november`, { route: "containment" })], diagnoses: [], rendement: { ...rendement(4), perCampagne: () => ({ focus: 2.1, lopend: 1.2 }) } } as never);
  check("2b tegenvoorbeeld: een verlaging op een campagne onder break-even blijft staan", kbVerlaag.rijen.some((r) => r.campagne === OVERIG && /Verlaag/.test(r.ingreep)), kbVerlaag.lot.join(" | "));
  check("2b stapUitTekst leest een bedrag met valutateken ('van AU$40 naar AU$60' is 50%)", B.stapUitTekst(`Verhoog het dagbudget van AU$40 naar AU$60`) === 50, String(B.stapUitTekst(`Verhoog het dagbudget van AU$40 naar AU$60`)));
  const br = los(B, "budgetRendementUit");
  const brU = br?.({ focusMaand: "2026-11", campagneMaanden: [{ month: "2026-11-01", campaign_name: FLES, cost: 1000, conversions_value: 5000 }], dagRijen: [
    { date: "2026-11-30", campaign_name: FLES, cost: 10, conversions_value: 100 }, { date: "2026-12-01", campaign_name: FLES, cost: 100, conversions_value: 150 }, { date: "2026-12-11", campaign_name: FLES, cost: 100, conversions_value: 150 },
  ] });
  check("2b budgetRendementUit: de focusmaand uit de maandrijen, de lopende maand uit de dagrijen erna", !!brU && brU.perCampagne(FLES)?.focus === 5 && brU.perCampagne(FLES)?.lopend === 1.5 && brU.lopendGeladen && brU.lopendTot === "2026-12-11", JSON.stringify(brU?.perCampagne(FLES)));

  // ═══ 2c. Een rode diagnose is verplicht; elke kandidaat die wegvalt staat in de bijlage ═════════════════════════════
  console.log("2c. rode diagnose verplicht");
  const BETON = "Zoek - Beta.example Betonbakken";
  const MR_D = diag({ id: "D18", regel: "MR-01", detector: "rendement", uitkomst: "rood", label: "opschalen onder break-even bij de aangenomen marge",
    gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [kand({ object: "Budget van het account", laag: "evaluatie", ingreep: "De budgetverlagingen van 17 december 2026 evalueren: rendeert het lagere budget weer boven break-even? Pas daarna een volgende stap, in stappen van hooguit 20%", wanneer: "vanaf 31 december 2026" })] } });
  const WD_D = diag({ id: "D19", regel: "WD-01", detector: "rendement", uitkomst: "oranje", label: "slim bieden zonder doel op een groot deel van de kosten", campagnes: [BETON],
    gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [kand({ object: BETON, laag: "bijsturing", ingreep: "Een Doel-ROAS zetten, op of boven break-even, na de piek; tot dan de weken onder break-even volgen" })] } });
  const drieModel = [
    rec(PMAX, "Zet SKU vt-ijs02 met een aangepast label in een eigen assetgroep met een eigen doel"),
    rec(ZOEK, `Pauzeer RSA 1234567890 in advertentiegroep 'Algemeen' binnen '${ZOEK}'`),
    rec(ZOEK, "Pauzeer non-converterende zoekwoorden in ad groups Alfa.example, Graniet en Tank"),
  ];
  const kr = F.kiesActies({ aanbevelingen: drieModel, diagnoses: [MR_D, WD_D] });
  check("2c de actie van de rode hoofddiagnose (D18) staat in de tabel: een beslisregel op het budget", kr.rijen.some((r) => /budgetverlagingen .* evalueren/.test(r.ingreep)), kr.rijen.map((r) => r.ingreep).join(" | "));
  check("2c en in de klanttekst bovenaan", /budgetverlagingen/.test(klanttekst(kr.rijen)), klanttekst(kr.rijen));
  check("2c de kandidaat van de oranje D19 (Doel-ROAS op de campagne zonder doel) staat in de tabel of in de bijlage", kr.rijen.some((r) => r.campagne === BETON) || kr.lot.some((l) => /D19/.test(l) && l.includes(BETON)), kr.lot.join(" | "));
  const vijfModel = Array.from({ length: 5 }, (_, i) => rec(`Campagne ${i}.example`, `Vervang de koppen in de advertenties van Campagne ${i}.example`));
  const kv = F.kiesActies({ aanbevelingen: vijfModel, diagnoses: [MR_D] });
  check("2c bij vijf modelacties zonder diagnose verdringt de rode diagnose er een (met de reden in de bijlage)", kv.rijen.some((r) => /budgetverlagingen/.test(r.ingreep)) && kv.rijen.length <= F.MAX_ACTIES && kv.lot.some((l) => /zonder diagnose gaat eerst opzij/.test(l)), `${kv.rijen.map((r) => r.ingreep).join(" | ")} || ${kv.lot.join(" | ")}`);
  const groen = diag({ id: "D3", detector: "rendement", uitkomst: "oranje", label: "x", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [kand({ object: "Campagne 9.example", laag: "bijsturing", ingreep: "Een Doel-ROAS zetten op Campagne 9.example" })] } });
  const kg = F.kiesActies({ aanbevelingen: vijfModel, diagnoses: [groen] });
  check("2c tegenvoorbeeld: een oranje kandidaat verdringt niets, maar staat wel in de bijlage", !kg.rijen.some((r) => r.campagne === "Campagne 9.example") && kg.lot.some((l) => /D3/.test(l) && /niet opgenomen/.test(l)), kg.lot.join(" | "));

  // ═══ 2d. De bijlage noemt het in de werktekst (renderKlantFormat) ═══════════════════════════════════════════════════
  console.log("2d. werkdocument");
  const lfBlad = bouwFeitenblad(lfBlokCInvoer());
  const md = F.renderKlantFormat({ cijferregels: ["- november 2026: kosten 1.000, 10 conversies."], diagnoses: [BP_D, MERK_D], acties: kb, onbesprokenVerliesposten: [], blad: lfBlad, vasteVragen: [] });
  check("2d 'Keuze van de acties' in het werkdocument noemt de merkactie (D13) en waarom de budgetactie wegviel", /Keuze van de acties/.test(md) && /D13/.test(md) && /lopende maand/.test(md.slice(md.indexOf("Keuze van de acties"))), md.slice(md.indexOf("Keuze van de acties"), md.indexOf("Keuze van de acties") + 1500));
  check("2d geen '+50% in één stap' in het hele document boven de bijlage", !/AU\$60/.test(md.slice(0, md.indexOf("Keuze van de acties"))), md.slice(0, 2000));

  console.log(`\njury 19 december (maand, object en regel): ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
})();
