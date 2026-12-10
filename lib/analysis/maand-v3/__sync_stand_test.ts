// Test: de lezers van pakket 1 van het sync-advies (10 december 2026; migratie 135, lib/sync/pakket1.ts) in de
// maandanalyse. Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__sync_stand_test.ts
//
// Op de geanonimiseerde vorm van het account van de gouden standaard (__lf_vorm.ts). Per regel van "onbekend" naar
// GEMETEN, met een tegenvoorbeeld zonder de stand (dan de tekst van vóór pakket 1):
//   S1  de meting: auto-tagging uit, geen conversiemeting, een stille tag, "verkeerd ingesteld" volgens de biedstatus
//   S2  slim bieden: leerfase en beperking volgens Google, bij naam
//   S3  beleid (S-03): afkeuringen in de actieve campagnes; zelden getoond en lage QS als bijzaak
//   S4  remarketing (C3): lijsten onder de minimale grootte van Google Ads
//   S5  productdata (C5): de catalogus (niet getoond, feedfouten, labels), ook als de productrijen ontbreken
//   S6  zoektermen: een al uitgesloten term staat zo in de rangorde
//   S7  Auto-Apply op client_type
//   S8  het aanbevolen budget van Google als eigen feit, nooit als dagbudget
// Elke regel faalt met de lezer teruggezet (nagegaan: meetSignalen leeg, diagnoseBeleid null, kleineLijsten null,
// catalogusDeel null, al_uitgesloten weg, isAutoApply zonder client_type, het feit van het aanbevolen budget weg).

import { bouwFeitenblad, BASIS_AANBEVOLEN_BUDGET, BASIS_BIEDSTRATEGIE, type FeitenInvoer } from "./feitenblad";
import { isAutoApply, koppelDiagnoses, stelDiagnoses, wijzigingsfeiten } from "./diagnose";
import { meetSignalen, biedStatusDeel, biedStatusTekst, campagneStandRegel, CATALOGUS_OBJECT, BELEID_OBJECT } from "./detectoren-sync-stand";
import { conversieactiesUitRijen, FEEDVRAAG_ATTRIBUTEN } from "./detectoren-blok-c-data";
import { BASIS_CAT_PRODUCTEN, BASIS_LIJST_TE_KLEIN, BASIS_ZW_ACTIEF, lijstTeKlein } from "./diagnose-feiten";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import { termenZonderConversies, rangordeRegel } from "@/lib/analysis/maand-segmenten";
import { blokCMeta, diagnoseContext as ctx, lfBlokCInvoer, SHOP_KAPPA, REMARKETING } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) { passed += 1; console.log(`  PASS  ${naam}`); }
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
/** De metadata van het LF-account met de kolommen van migratie 135. */
const meta135 = (over: Record<string, R> = {}): R[] => blokCMeta().map((m) => ({
  bidding_strategy_system_status: "ENABLED", primary_status: "ELIGIBLE", primary_status_reasons: null, budget_recommended: null,
  experiment_type: "BASE", shopping_priority: null, ...m, ...(over[String(m.campaign_name)] ?? {}),
}));
const maak = (invoer: FeitenInvoer, extra: Parameters<typeof ctx>[0] = {}) => {
  const blad = bouwFeitenblad(invoer);
  const uitslag = stelDiagnoses(blad, ctx({ ...extra }));
  koppelDiagnoses(blad, uitslag);
  return { blad, D: uitslag.diagnoses };
};
const actie = (over: R): R => ({ conversion_action_id: "1", name: "Aankoop", status: "ENABLED", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, first_seen_at: "2026-10-01T00:00:00Z", ...over });

// ── S1: de meting ───────────────────────────────────────────────────────────
console.log("S1 meting");
{
  const leeg = meetSignalen({ instellingen: null, acties: null, strategieen: null, vandaag: "2026-12-10" });
  check("S1 zonder stand: geen signaal (de meting zoals vóór pakket 1)", leeg.rood.length === 0 && leeg.info.length === 0 && leeg.vragen.length === 0);
  const auto = meetSignalen({ instellingen: { auto_tagging_enabled: false, conversion_tracking_status: "CONVERSION_TRACKING_MANAGED_BY_SELF" }, acties: [], strategieen: [], vandaag: "2026-12-10" });
  check("S1 auto-tagging uit: een gemeten reden voor rood, met een vraag", auto.rood.some((r) => /automatische tagging staat uit \(gemeten\)/.test(r)) && auto.vragen.length === 1);
  const geen = meetSignalen({ instellingen: { auto_tagging_enabled: true, conversion_tracking_status: "NOT_CONVERSION_TRACKED" }, acties: [], strategieen: [], vandaag: "2026-12-10" });
  check("S1 geen conversiemeting: rood", geen.rood.some((r) => /meet geen conversies/.test(r)));
  const mcc = meetSignalen({ instellingen: { auto_tagging_enabled: true, conversion_tracking_status: "CONVERSION_TRACKING_MANAGED_BY_ANOTHER_MANAGER" }, acties: [], strategieen: [], vandaag: "2026-12-10" });
  check("S1 meting in een MCC: informatie, geen rood", mcc.rood.length === 0 && mcc.info.some((r) => /manageraccount/.test(r)));
  const acties = conversieactiesUitRijen([
    actie({ conversion_action_id: "1", name: "Aankoop", last_request_at: "2026-10-20 10:00:00" }),
    actie({ conversion_action_id: "2", name: "Formulier", last_request_at: "2026-12-09 08:00:00" }),
    actie({ conversion_action_id: "3", name: "Oud secundair", primary_for_goal: false, last_request_at: "2025-01-01 00:00:00" }),
  ]);
  const stil = meetSignalen({ instellingen: null, acties, strategieen: [], vandaag: "2026-12-10" });
  check("S1 een primaire actie zonder signaal in meer dan dertig dagen: rood, bij naam; een secundaire telt niet",
    stil.rood.length === 1 && /"Aankoop"/.test(stil.rood[0]) && !/Formulier|Oud secundair/.test(stil.rood[0]), JSON.stringify(stil.rood));
  check("S1 het laatste signaal komt uit ads_conversion_actions.last_request_at", acties[0].laatsteVerzoekOp === "2026-10-20 10:00:00" && conversieactiesUitRijen([actie({})])[0].laatsteVerzoekOp === null);
  const strategieen = campagneStrategieen(meta135({ [SHOP_KAPPA]: { bidding_strategy_system_status: "MISCONFIGURED_CONVERSION_TYPES" } }), [], "2026-11");
  const verkeerd = meetSignalen({ instellingen: null, acties: [], strategieen, vandaag: "2026-12-10" });
  check("S1 MISCONFIGURED_CONVERSION_* van het slim bieden: rood, bij naam", verkeerd.rood.length === 1 && verkeerd.rood[0].includes(SHOP_KAPPA) && /verkeerd ingesteld/.test(verkeerd.rood[0]));

  // In de meetdiagnose zelf: dezelfde invoer, alleen de meetinstellingen verschillen.
  const basis = maak(lfBlokCInvoer(), { strategieen: campagneStrategieen(meta135(), [], "2026-11") });
  const metAuto = maak(lfBlokCInvoer(), { strategieen: campagneStrategieen(meta135(), [], "2026-11"), accountInstellingen: { auto_tagging_enabled: false } });
  const mB = basis.D.find((d) => d.detector === "meting"), mA = metAuto.D.find((d) => d.detector === "meting");
  check("S1 meetdiagnose: auto-tagging uit staat als reden in de toelichting en maakt hem rood", mA?.uitkomst === "rood" && /automatische tagging staat uit/i.test(mA.toelichting) && !/automatische tagging/i.test(mB?.toelichting ?? ""), `${mB?.uitkomst} -> ${mA?.uitkomst}`);
  check("S1 meetdiagnose: de vraag over auto-tagging gaat mee", !!mA?.gevolgen.vragen.some((x) => /Automatische tagging/.test(x)));
}

// ── S2: slim bieden ─────────────────────────────────────────────────────────
console.log("S2 slim bieden");
{
  const strategieen = campagneStrategieen(meta135({ [SHOP_KAPPA]: { bidding_strategy_system_status: "LEARNING_BUDGET_CHANGE" } }), [], "2026-11");
  const deel = biedStatusDeel(strategieen);
  check("S2 leerfase volgens Google, bij naam en met de reden", deel.campagnes.includes(SHOP_KAPPA) && /leert \(na een budgetwijziging\)/.test(deel.tekst) && /gemeten/.test(deel.tekst));
  check("S2 zonder de kolom (rij van vóór 135): niets", biedStatusDeel(campagneStrategieen(blokCMeta(), [], "2026-11")).tekst === "");
  check("S2 ENABLED is geen melding", biedStatusTekst("ENABLED") === null && biedStatusTekst("LIMITED_BY_BUDGET") === "beperkt door het budget");
  const { D } = maak(lfBlokCInvoer(), { strategieen });
  check("S2 de biedendiagnose noemt het", /leert \(na een budgetwijziging\)/.test(D.find((d) => d.detector === "bieden")?.toelichting ?? ""));
}

// ── S3: beleid ──────────────────────────────────────────────────────────────
console.log("S3 beleid");
{
  const strategieen = campagneStrategieen(meta135(), [], "2026-11");
  const zonder = maak(lfBlokCInvoer({ biedstrategieen: strategieen }), { strategieen });
  check("S3 zonder stand (geen 135): geen beleidsdiagnose", !zonder.D.some((d) => d.detector === "beleid"));
  const advertenties: R[] = [
    { campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "DISAPPROVED", ad_strength: "POOR" },
    { campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "APPROVED", ad_strength: "GOOD" },
    { campaign_name: "Gestopt", status: "ENABLED", approval_status: "DISAPPROVED" },
  ];
  const zoekwoorden: R[] = [
    { campaign_name: SHOP_KAPPA, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", serving_status: "RARELY_SERVED", approval_status: "APPROVED", quality_score: 2 },
    { campaign_name: SHOP_KAPPA, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", serving_status: "ELIGIBLE", approval_status: "APPROVED", quality_score: 8 },
  ];
  const { blad, D } = maak(lfBlokCInvoer({ biedstrategieen: strategieen, advertentieStatus: advertenties, zoekwoordInventaris: zoekwoorden }), { strategieen });
  const b = D.find((d) => d.detector === "beleid");
  check("S3 een afgekeurde advertentie in een actieve campagne: oranje, met een actie in de laag hygiëne", b?.uitkomst === "oranje" && b.regel === "S-03" && b.gevolgen.kandidaatActies[0]?.object === BELEID_OBJECT && b.gevolgen.kandidaatActies[0]?.laag === "hygiene", JSON.stringify(b));
  const afgekeurd = blad.feiten.find((f) => f.basis?.startsWith("actieve advertenties in actieve campagnes die Google afkeurde"));
  check("S3 alleen de actieve campagnes tellen (de gestopte niet)", afgekeurd?.waarde === 1, String(afgekeurd?.waarde));
  check("S3 zelden getoond en lage QS als bijzaak, met het verbod", /zelden toont/.test(b?.toelichting ?? "") && /lage kwaliteitsscore/.test(b?.toelichting ?? "") && !!b?.gevolgen.verboden.includes("geen_bijzaak_als_hoofddiagnose"));
  check("S3 de getallen alleen als verwijzing naar het blad", !/\b\d+\b/.test((b?.toelichting ?? "").replace(/\{[A-Z]+\d+\}/g, "").replace(new RegExp(SHOP_KAPPA.replace(/[|]/g, "\\|"), "g"), "")), b?.toelichting);
  check("S3 het blad heeft de inventaris (actieve zoekwoorden)", blad.feiten.find((f) => f.basis === BASIS_ZW_ACTIEF)?.waarde === 2);
  const goed = maak(lfBlokCInvoer({ biedstrategieen: strategieen, advertentieStatus: [advertenties[1]] }), { strategieen }).D.find((d) => d.detector === "beleid");
  check("S3 zonder afkeuring: groen", goed?.uitkomst === "groen");
  const oud = maak(lfBlokCInvoer({ biedstrategieen: strategieen, advertentieStatus: [{ campaign_name: SHOP_KAPPA, status: "ENABLED" }] }), { strategieen }).D.find((d) => d.detector === "beleid");
  check("S3 rijen zonder de kolom van 135: niet gemeten, geen diagnose", !oud);
}

// ── S4: remarketing ─────────────────────────────────────────────────────────
console.log("S4 remarketing");
{
  const lijsten: R[] = [
    { name: "Winkelwagen 30d", type: "REMARKETING", membership_status: "OPEN", size_for_search: 40, size_for_display: 60 },
    { name: "Alle bezoekers", type: "REMARKETING", membership_status: "OPEN", size_for_search: 5000, size_for_display: 9000 },
    { name: "Gesloten", type: "REMARKETING", membership_status: "CLOSED", size_for_search: 0, size_for_display: 0 },
    { name: "Onbekend", type: "REMARKETING", membership_status: "OPEN", size_for_search: null, size_for_display: null },
  ];
  check("S4 te klein: open, beide groottes bekend en onder de grens; gesloten en onbekend niet", lijsten.map(lijstTeKlein).join() === "true,false,false,false");
  const strategieen = campagneStrategieen(meta135(), [], "2026-11");
  const met = maak(lfBlokCInvoer({ doelgroeplijsten: lijsten }), { strategieen, doelgroeplijsten: lijsten });
  const r = met.D.find((d) => d.detector === "remarketing");
  check("S4 de remarketingdiagnose noemt de te kleine lijst bij naam, gemeten", /"Winkelwagen 30d"/.test(r?.toelichting ?? "") && /minimale grootte van Google Ads \(gemeten/.test(r?.toelichting ?? ""), r?.toelichting);
  check("S4 het feit staat op het blad", met.blad.feiten.find((f) => f.basis === BASIS_LIJST_TE_KLEIN)?.waarde === 1);
  const zonder = maak(lfBlokCInvoer(), { strategieen }).D.find((d) => d.detector === "remarketing");
  check("S4 zonder lijsten: de tekst van vóór pakket 1", !!zonder && !/minimale grootte/.test(zonder.toelichting));
  void REMARKETING;
}

// ── S5: productdata en de catalogus ─────────────────────────────────────────
console.log("S5 catalogus");
{
  const catalogus: R[] = [
    { item_id: "a", status: "ELIGIBLE", custom_label_0: "top", impressions: 100 },
    { item_id: "b", status: "NOT_ELIGIBLE", issue_severity: "ERROR", impressions: 0 },
    { item_id: "c", status: "ELIGIBLE_LIMITED", impressions: 0 },
  ];
  const { blad, D } = maak(lfBlokCInvoer({ catalogus }), { productdata: { shoppingRijen: 0, mislukt: true } });
  const s01 = D.find((d) => d.detector === "productdata");
  check("S5 zonder productrijen maar met catalogus: nog steeds niet beoordeeld (de prestaties), de catalogus gemeten", s01?.uitkomst === "niet_beoordeeld" && /De catalogus in Google Ads telt/.test(s01.toelichting) && /productprestaties zijn niet bekeken/.test(s01.toelichting), s01?.toelichting);
  check("S5 een niet getoond product en een feedfout: een actie in de laag feed", s01?.gevolgen.kandidaatActies.some((k) => k.object === CATALOGUS_OBJECT && k.laag === "feed") === true);
  check("S5 de labels zijn gemeten: de vraag naar custom labels vervalt, GTIN en MPN blijven", !!s01 && !s01.gevolgen.vragen.includes(FEEDVRAAG_ATTRIBUTEN) && s01.gevolgen.vragen.some((x) => /GTIN/.test(x) && !/custom labels/.test(x)));
  check("S5 het blad telt de catalogus", blad.feiten.find((f) => f.basis === BASIS_CAT_PRODUCTEN)?.waarde === 3);
  const zonder = maak(lfBlokCInvoer(), { productdata: { shoppingRijen: 0, mislukt: true } }).D.find((d) => d.detector === "productdata");
  check("S5 zonder catalogus: de tekst en de vragen van vóór pakket 1", !!zonder && !/catalogus/.test(zonder.toelichting) && zonder.gevolgen.vragen.includes(FEEDVRAAG_ATTRIBUTEN) && zonder.gevolgen.kandidaatActies.length === 0);
}

// ── S6: zoektermen die al uitgesloten zijn ──────────────────────────────────
console.log("S6 zoektermen");
{
  const rijen: R[] = [
    { month: "2026-11-01", search_term: "gratis bank", cost: 50, conversions: 0, term_status: "EXCLUDED" },
    { month: "2026-11-01", search_term: "gratis bank", cost: 10, conversions: 0, term_status: "EXCLUDED" },
    { month: "2026-11-01", search_term: "bank huren", cost: 40, conversions: 0, term_status: "NONE" },
    { month: "2026-11-01", search_term: "half bekend", cost: 30, conversions: 0, term_status: "EXCLUDED" },
    { month: "2026-11-01", search_term: "half bekend", cost: 5, conversions: 0 },
  ];
  const t = termenZonderConversies(rijen, "2026-11");
  check("S6 een term die overal uitgesloten is, heet zo; een term met een rij zonder status niet", t.find((x) => x.search_term === "gratis bank")?.al_uitgesloten === true && !t.find((x) => x.search_term === "bank huren")?.al_uitgesloten && !t.find((x) => x.search_term === "half bekend")?.al_uitgesloten);
  check("S6 de rangorde blijft op kosten (het geld is uitgegeven), met de markering en de instructie", /1\. 'gratis bank' [^;]* \(al uitgesloten\)/.test(rangordeRegel(t)) && /niet opnieuw als uitsluiting/.test(rangordeRegel(t)), rangordeRegel(t));
  check("S6 zonder status (rijen van vóór 135): geen markering", !rangordeRegel(termenZonderConversies(rijen.map(({ term_status: _ts, ...r }) => r), "2026-11")).includes("al uitgesloten"));
}

// ── S7: Auto-Apply op client_type ───────────────────────────────────────────
console.log("S7 Auto-Apply");
{
  check("S7 client_type GOOGLE_ADS_RECOMMENDATIONS(_SUBSCRIPTION) is Auto-Apply, ook zonder e-mailadres",
    isAutoApply({ client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", user_email: "" }) && isAutoApply({ client_type: "GOOGLE_ADS_RECOMMENDATIONS" }));
  check("S7 een script of de webinterface niet; het oude e-mailadres blijft werken", !isAutoApply({ client_type: "GOOGLE_ADS_SCRIPTS" }) && isAutoApply({ user_email: "Recommendations Auto-Apply" }));
  const w = wijzigingsfeiten([{ change_datetime: "2026-11-20 10:00:00", resource_type: "AD_GROUP_CRITERION", change_type: "REMOVE", campaign_name: SHOP_KAPPA, client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", user_email: "" }]);
  check("S7 de wijzigingsdetector maakt er een W-feit 'door Auto-Apply' van", w.length === 1 && /automatisch toegepaste aanbeveling/.test(w[0].tekst) && /Auto-Apply/.test(w[0].tekst), JSON.stringify(w));
}

// ── S8: het aanbevolen budget ───────────────────────────────────────────────
console.log("S8 aanbevolen budget");
{
  const strategieen = campagneStrategieen(meta135({ [SHOP_KAPPA]: { budget_recommended: 180 } }), [], "2026-11");
  const blad = bouwFeitenblad(lfBlokCInvoer({ biedstrategieen: strategieen }));
  const aanbevolen = blad.feiten.find((f) => f.basis === BASIS_AANBEVOLEN_BUDGET && f.naam === SHOP_KAPPA);
  const eigen = blad.feiten.find((f) => f.basis === BASIS_BIEDSTRATEGIE && f.naam === SHOP_KAPPA && f.metriek === "budget");
  check("S8 het aanbevolen budget is een eigen feit, niet het dagbudget", aanbevolen?.waarde === 180 && eigen?.waarde !== 180, `${aanbevolen?.waarde} / ${eigen?.waarde}`);
  const regel = campagneStandRegel({ bidding_strategy_system_status: "LIMITED_BY_BUDGET", primary_status: "LIMITED", primary_status_reasons: "BUDGET_CONSTRAINED", budget_recommended: 180, experiment_type: "BASE" });
  check("S8 de metadataregel van de prompt: een aanbeveling van Google, geen doel; de biedstatus in woorden", /aanbevolen budget van Google \(een aanbeveling, geen doel\)=180/.test(regel) && /beperkt door het budget/.test(regel) && /primaire status=LIMITED \(BUDGET_CONSTRAINED\)/.test(regel), regel);
  check("S8 zonder de kolommen van 135: niets erbij", campagneStandRegel({ campaign_name: "x" }) === "");
}

console.log(`\nsync-stand (pakket 1, lezers): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
