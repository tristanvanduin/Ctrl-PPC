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
//   S7  Auto-Apply op client_type (alleen het abonnement; een handmatig toegepaste aanbeveling is geen Auto-Apply)
//   S8  het aanbevolen budget van Google als eigen feit, nooit als dagbudget
// Review pakket 1 (10 december 2026):
//   R2  een verwijderde of gepauzeerde advertentie (ook via de advertentiegroep) telt niet als afgekeurd; alleen de
//       rijen van de laatste schrijfactie tellen
//   R3  na het draaien van 135: een kolom die er is maar leeg (null) is NIET gemeten
//   R4  PMax-assets: per asset_id, niet gepauzeerd of verwijderd, alleen in een actieve assetgroep
//   R5  een campagne die de laatste sync niet meer opleverde, is niet actief en haar oude biedstatus telt niet
//   R6  MULTIPLE_MISCONFIGURED maakt de meting niet rood (de biedendiagnose noemt hem)
//   R7  een stand van meer dan twee weken oud is niet gemeten
//   R8  de overlap tussen PMax en Search gewogen naar kosten, met een eigen feit
//   R9  de velden met een lezer: QS-onderdelen, getargete lijsten, matchbron, looptijd en feed, gedeelde lijst uit
// Elke regel faalt met de lezer teruggezet (nagegaan: meetSignalen leeg, diagnoseBeleid null, kleineLijsten null,
// catalogusDeel null, al_uitgesloten weg, isAutoApply zonder client_type, het feit van het aanbevolen budget weg).

import { bouwFeitenblad, BASIS_AANBEVOLEN_BUDGET, BASIS_BIEDSTRATEGIE, type FeitenInvoer } from "./feitenblad";
import { markeerVerouderdeMeta } from "@/lib/analysis/actiepoort";
import { NIET_INGESCHAKELD } from "@/lib/sync/campagne-metadata-stand";
import { versteRijen, metGevuldeKolom, STAND_MAX_DAGEN } from "./sync-stand";
import { BASIS_ADV_AFGEKEURD, BASIS_ASSET_AFGEKEURD, BASIS_ZW_QS_CTR, BASIS_LIJST_TE_KLEIN_GETARGET, BASIS_PMAX_ZT_OVERLAP, BASIS_PMAX_ZT_KOSTEN, markeerGetargeteLijsten, pmaxKostenOverlap } from "./diagnose-feiten";
import { detectPmaxKannibalisatie } from "@/lib/signals/google-auction-competition";
import { isAutoApply, isHandmatigeAanbeveling, koppelDiagnoses, stelDiagnoses, wijzigingsfeiten } from "./diagnose";
import { meetSignalen, biedStatusDeel, biedStatusTekst, campagneStandRegel, CATALOGUS_OBJECT, BELEID_OBJECT } from "./detectoren-sync-stand";
import { conversieactiesUitRijen, FEEDVRAAG_ATTRIBUTEN } from "./detectoren-blok-c-data";
import { BASIS_CAT_PRODUCTEN, BASIS_LIJST_TE_KLEIN, BASIS_ZW_ACTIEF, lijstTeKlein } from "./diagnose-feiten";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import { termenZonderConversies, rangordeRegel, laadZoektermenMaanden } from "@/lib/analysis/maand-segmenten";
import { FakeSupabase } from "@/lib/decision/__fake_supabase";
import { blokCMeta, diagnoseContext as ctx, lfBlokCInvoer, SHOP_KAPPA, REMARKETING, KAPPA_TOF } from "./__lf_vorm";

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
  // Jury maandrun 11 december 2026, fout b: een account waarvan ALLE acties last_request_at = 1969-12-31 18:00:00 hadden
  // (de lege waarde van de API), met een offline import, GA4-imports en een telefoonactie die in november conversies
  // telden. Dat las de meetdiagnose als "de tag stuurde al meer dan dertig dagen niets (gemeten)". Namen verzonnen.
  const LEEG = "1969-12-31 18:00:00";
  const zoalsDeKlant = conversieactiesUitRijen([
    actie({ conversion_action_id: "11", name: "Belletje", type: "UPLOAD_CLICKS", last_request_at: LEEG }),
    actie({ conversion_action_id: "12", name: "Aankoop GA4", type: "GOOGLE_ANALYTICS_4_PURCHASE", last_request_at: LEEG }),
    actie({ conversion_action_id: "13", name: "Chatgesprek", type: "GOOGLE_ANALYTICS_4_CUSTOM", last_request_at: LEEG }),
    actie({ conversion_action_id: "14", name: "Gesprek uit advertentie", type: "AD_CALL", last_request_at: LEEG }),
    actie({ conversion_action_id: "15", name: "Telefoonverkoop", type: "UPLOAD_CLICKS", last_request_at: LEEG }),
  ], [
    { month: "2026-11-01", conversion_action_id: "11", conversion_action_name: "Belletje", conversions: 34, conversions_value: 0 },
    { month: "2026-11-01", conversion_action_id: "13", conversion_action_name: "Chatgesprek", conversions: 42.5, conversions_value: 850 },
    { month: "2026-11-01", conversion_action_id: "14", conversion_action_name: "Gesprek uit advertentie", conversions: 3, conversions_value: 30 },
  ], { focusMaand: "2026-11" });
  const klant = meetSignalen({ instellingen: null, acties: zoalsDeKlant, strategieen: [], vandaag: "2026-12-11" });
  check("S1 de lege datum van de API (1969) is geen stille tag", !klant.rood.some((r) => /stuurde al meer dan dertig dagen niets/.test(r)), JSON.stringify(klant.rood));
  // Een echte oude datum, maar met conversies in de laatste dertig dagen: niet stil.
  const metConversies = conversieactiesUitRijen([actie({ conversion_action_id: "21", name: "Formulier", last_request_at: "2026-09-01 10:00:00" })],
    [{ month: "2026-11-01", conversion_action_id: "21", conversion_action_name: "Formulier", conversions: 5, conversions_value: 0 }], { focusMaand: "2026-11" });
  check("S1 een actie met conversies in de laatste dertig dagen is nooit stil", meetSignalen({ instellingen: null, acties: metConversies, strategieen: [], vandaag: "2026-12-11" }).rood.length === 0);
  // Review 11 december: een conversie op 1 november (stempel 1 november) houdt de actie niet tot 30 december "niet stil".
  const begin = conversieactiesUitRijen([actie({ conversion_action_id: "22", name: "Formulier", last_request_at: "2026-11-01 09:00:00" })],
    [{ month: "2026-11-01", conversion_action_id: "22", conversion_action_name: "Formulier", conversions: 1, conversions_value: 0 }], { focusMaand: "2026-11" });
  check("S1 stempel in de laatste maand met conversies en meer dan dertig dagen oud: stil", meetSignalen({ instellingen: null, acties: begin, strategieen: [], vandaag: "2026-12-11" }).rood.some((r) => /stuurde al meer dan dertig dagen niets/.test(r)));
  check("S1 dezelfde stempel binnen dertig dagen: niet stil", meetSignalen({ instellingen: null, acties: begin, strategieen: [], vandaag: "2026-11-25" }).rood.length === 0);
  // Een import of GA4-actie heeft geen eigen tag: geen tagcontrole, ook niet bij een echte oude datum.
  const imports = conversieactiesUitRijen([
    actie({ conversion_action_id: "31", name: "Offline verkoop", type: "UPLOAD_CLICKS", last_request_at: "2026-08-01 10:00:00" }),
    actie({ conversion_action_id: "32", name: "Aankoop GA4", type: "GOOGLE_ANALYTICS_4_PURCHASE", last_request_at: "2026-08-01 10:00:00" }),
  ]);
  check("S1 geen tagcontrole voor een import of een GA4-actie", meetSignalen({ instellingen: null, acties: imports, strategieen: [], vandaag: "2026-12-11" }).rood.length === 0);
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
  check("S4 de remarketingdiagnose noemt de te kleine lijst bij naam, gemeten", /"Winkelwagen 30d"/.test(r?.toelichting ?? "") && /onder de minimale grootte \(gemeten\)/.test(r?.toelichting ?? ""), r?.toelichting);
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
  check("S7 alleen client_type GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION is Auto-Apply, ook zonder e-mailadres",
    isAutoApply({ client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", user_email: "" }));
  // Review pakket 1, punt 1: GOOGLE_ADS_RECOMMENDATIONS is een mens die op Toepassen klikt, geen Auto-Apply.
  check("S7 tegenvoorbeeld: een handmatig toegepaste aanbeveling (GOOGLE_ADS_RECOMMENDATIONS) is geen Auto-Apply",
    !isAutoApply({ client_type: "GOOGLE_ADS_RECOMMENDATIONS", user_email: "specialist@bureau.example" }) && isHandmatigeAanbeveling({ client_type: "GOOGLE_ADS_RECOMMENDATIONS" }) && !isHandmatigeAanbeveling({ client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION" }));
  check("S7 een script of de webinterface niet; het oude e-mailadres blijft werken", !isAutoApply({ client_type: "GOOGLE_ADS_SCRIPTS" }) && isAutoApply({ user_email: "Recommendations Auto-Apply" }));
  const w = wijzigingsfeiten([{ change_datetime: "2026-11-20 10:00:00", resource_type: "AD_GROUP_CRITERION", change_type: "REMOVE", campaign_name: SHOP_KAPPA, client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", user_email: "" }]);
  check("S7 de wijzigingsdetector maakt er een W-feit 'door Auto-Apply' van", w.length === 1 && /automatisch toegepaste aanbeveling/.test(w[0].tekst) && /Auto-Apply/.test(w[0].tekst), JSON.stringify(w));
  const handmatig: R = { change_datetime: "2026-11-20 10:00:00", resource_type: "AD_GROUP_CRITERION", change_type: "REMOVE", campaign_name: SHOP_KAPPA, client_type: "GOOGLE_ADS_RECOMMENDATIONS", user_email: "specialist@bureau.example", old_value: "", new_value: "" };
  const h = wijzigingsfeiten([handmatig]);
  check("S7 tegenvoorbeeld: een handmatig toegepaste aanbeveling wordt een eigen W-feit, nooit 'door Auto-Apply'",
    h.length === 1 && /handmatig toegepaste aanbeveling/.test(h[0].tekst) && !/Auto-Apply|automatisch/.test(h[0].tekst), JSON.stringify(h));
  const { D } = maak(lfBlokCInvoer(), { wijzigingen: [handmatig] as never });
  check("S7 tegenvoorbeeld: geen vraag of Auto-Apply bewust aanstaat", !D.find((d) => d.detector === "wijzigingen")?.gevolgen.vragen.some((q) => /automatisch toegepaste/.test(q)));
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

// ── Review pakket 1 ─────────────────────────────────────────────────────────
const NU = new Date("2026-12-10T09:00:00Z");
const blad135 = (over: Parameters<typeof lfBlokCInvoer>[0] = {}) => {
  const strategieen = campagneStrategieen(meta135(), [], "2026-11");
  return { strategieen, ...maak(lfBlokCInvoer({ biedstrategieen: strategieen, ...over }), { strategieen }) };
};
const feitWaarde = (blad: ReturnType<typeof bouwFeitenblad>, basis: string) => blad.feiten.find((f) => f.basis === basis)?.waarde;

console.log("R2 verwijderde en gepauzeerde advertenties");
{
  const vers = "2026-12-08T08:20:00Z";
  const rijen: R[] = [
    { ad_id: "1", campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "DISAPPROVED", primary_status: "PAUSED", primary_status_reasons: "AD_GROUP_PAUSED", updated_at: vers },
    { ad_id: "2", campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "DISAPPROVED", primary_status: "NOT_ELIGIBLE", primary_status_reasons: "AD_GROUP_AD_DISAPPROVED", updated_at: vers },
    { ad_id: "3", campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "DISAPPROVED", primary_status: "REMOVED", updated_at: vers },
    // Een advertentie die na haar afkeuring werd verwijderd: de vraag sluit REMOVED uit, haar oude rij bleef staan.
    { ad_id: "4", campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: "DISAPPROVED", primary_status: "NOT_ELIGIBLE", updated_at: "2026-11-20T08:20:00Z" },
  ];
  const geladen = metGevuldeKolom(versteRijen(rijen, "updated_at", NU), "approval_status");
  check("R2 alleen de rijen van de laatste schrijfactie (de oude rij van een verwijderde advertentie valt weg)", geladen?.map((r) => r.ad_id).join() === "1,2,3", JSON.stringify(geladen?.map((r) => r.ad_id)));
  const { blad } = blad135({ advertentieStatus: geladen });
  check("R2 een advertentie in een gepauzeerde advertentiegroep of met primaire status REMOVED telt niet: 1 afgekeurd", feitWaarde(blad, BASIS_ADV_AFGEKEURD) === 1, String(feitWaarde(blad, BASIS_ADV_AFGEKEURD)));
}

console.log("R3 kolom er, waarde leeg");
{
  const oud: R[] = [{ ad_id: "1", campaign_name: SHOP_KAPPA, status: "ENABLED", approval_status: null, ad_strength: null, updated_at: "2026-12-09T08:00:00Z" }];
  check("R3 de loader: een bron met alleen lege approval_status is niet gemeten", metGevuldeKolom(oud, "approval_status") === null && metGevuldeKolom([], "approval_status")?.length === 0);
  const { D } = blad135({ advertentieStatus: oud });
  check("R3 ook in de feiten: geen S-03 op rijen met approval_status null (was: groen, 'gemeten: geen afkeuring')", !D.some((d) => d.detector === "beleid"), JSON.stringify(D.find((d) => d.detector === "beleid")));
}

console.log("R4 PMax-assets");
{
  const a = (id: string, over: R = {}): R => ({ asset_id: id, campaign_name: SHOP_KAPPA, approval_status: "DISAPPROVED", primary_status: "NOT_ELIGIBLE", asset_group_status: "ENABLED", ...over });
  const { blad } = blad135({ pmaxAssetStatus: [a("1"), a("1", { asset_group_id: "2" }), a("2", { primary_status: "PAUSED" }), a("3", { asset_group_status: "PAUSED" }), a("4", { primary_status: "REMOVED" })] });
  check("R4 één asset in twee assetgroepen is één; gepauzeerd, verwijderd of in een gepauzeerde assetgroep telt niet", feitWaarde(blad, BASIS_ASSET_AFGEKEURD) === 1, String(feitWaarde(blad, BASIS_ASSET_AFGEKEURD)));
}

console.log("R5 verouderde campagne-instellingen");
{
  const meta = meta135({ [SHOP_KAPPA]: { bidding_strategy_system_status: "MISCONFIGURED_CONVERSION_TYPES", updated_at: "2026-11-20T08:20:00Z" } })
    .map((m): R => ({ updated_at: "2026-12-09T08:20:00Z", ...m }));
  const gemarkeerd = markeerVerouderdeMeta(meta);
  const kappa = gemarkeerd.find((m) => m.campaign_name === SHOP_KAPPA)!;
  check("R5 een rij die de laatste sync niet meer opleverde: niet actief, biedstatus niet gemeten", kappa.serving_status === NIET_INGESCHAKELD && kappa.bidding_strategy_system_status === null);
  const strategieen = campagneStrategieen(gemarkeerd, [], "2026-11");
  check("R5 de meetdiagnose wordt niet rood op de oude MISCONFIGURED van een gepauzeerde campagne", meetSignalen({ instellingen: null, acties: [], strategieen, vandaag: "2026-12-10" }).rood.length === 0
    && meetSignalen({ instellingen: null, acties: [], strategieen: campagneStrategieen(meta, [], "2026-11"), vandaag: "2026-12-10" }).rood.length === 1);
  check("R5 rijen zonder updated_at (terugtest, tests): ongemoeid", markeerVerouderdeMeta(meta135()).every((m, i) => m === meta135()[i] || m.serving_status === meta135()[i].serving_status));
}

console.log("R6 MULTIPLE_MISCONFIGURED");
{
  const strategieen = campagneStrategieen(meta135({ [SHOP_KAPPA]: { bidding_strategy_system_status: "MULTIPLE_MISCONFIGURED" } }), [], "2026-11");
  check("R6 niet rood in de meting (kan ook het gedeelde budget of het type zijn)", meetSignalen({ instellingen: null, acties: [], strategieen, vandaag: "2026-12-10" }).rood.length === 0);
  check("R6 wel in de biedendiagnose", /verkeerd ingesteld \(meerdere redenen\)/.test(biedStatusDeel(strategieen).tekst));
  const echt = campagneStrategieen(meta135({ [SHOP_KAPPA]: { bidding_strategy_system_status: "MISCONFIGURED_CONVERSION_SETTINGS" } }), [], "2026-11");
  check("R6 MISCONFIGURED_CONVERSION_SETTINGS blijft rood", meetSignalen({ instellingen: null, acties: [], strategieen: echt, vandaag: "2026-12-10" }).rood.length === 1);
}

console.log("R7 een oude stand");
{
  const oud = new Date(NU.getTime() - (STAND_MAX_DAGEN + 1) * 86_400_000).toISOString();
  check("R7 een catalogus van meer dan twee weken oud is niet gemeten", versteRijen([{ item_id: "a", opgehaald_op: oud }], "opgehaald_op", NU) === null);
  check("R7 een verse catalogus wel; leeg blijft leeg", versteRijen([{ item_id: "a", opgehaald_op: "2026-12-08T08:20:00Z" }], "opgehaald_op", NU)?.length === 1 && versteRijen([], "opgehaald_op", NU)?.length === 0);
}

console.log("R8 PMax tegen Search, gewogen naar kosten");
{
  const pmax: R[] = [
    { month: "2026-11-01", search_term: "Kappa bank", cost: 90 },
    ...Array.from({ length: 200 }, (_, i) => ({ month: "2026-11-01", search_term: `lange staart ${i}`, cost: 0.05 })),
  ];
  const zoektermen: R[] = [{ month: "2026-11-01", search_term: "kappa bank", campaign_name: KAPPA_TOF, cost: 40 }];
  const o = pmaxKostenOverlap(pmax, zoektermen, "2026-11");
  check("R8 het deel van de PMax-kosten op termen die ook in Search kosten hadden (90 van 100)", !!o && Math.abs(o.aandeel - 0.9) < 1e-9, JSON.stringify(o));
  const k = detectPmaxKannibalisatie({ searchCampaignName: KAPPA_TOF, pmaxCampaignName: "PMax", pmaxCategoryLabels: [], searchTerms: ["kappa bank"], kostenOverlap: o!.aandeel, searchImpressions: 50, prevSearchImpressions: 100, pmaxImpressions: 200, prevPmaxImpressions: 100 });
  check("R8 de kannibalisatiecheck gaat af op de kostengewogen overlap, met een gemeten verhaal", k.triggered.length === 1 && /zoektermkosten van PMax/.test(k.triggered[0].story) && /gemeten/.test(k.triggered[0].story), JSON.stringify(k.triggered));
  const { blad } = blad135({ pmaxZoektermen: pmax, zoektermen: [...(lfBlokCInvoer().zoektermen ?? []), ...zoektermen] });
  check("R8 eigen feiten op het blad", Math.round(Number(feitWaarde(blad, BASIS_PMAX_ZT_OVERLAP))) === 90 && feitWaarde(blad, BASIS_PMAX_ZT_KOSTEN) === 100, `${feitWaarde(blad, BASIS_PMAX_ZT_OVERLAP)} / ${feitWaarde(blad, BASIS_PMAX_ZT_KOSTEN)}`);
  check("R8 zonder PMax-zoektermen: niet gemeten", pmaxKostenOverlap(null, zoektermen, "2026-11") === null);
}

async function r9(): Promise<void> {
  console.log("R9 velden met een lezer");
  const z = (q: number, ctr: string): R => ({ campaign_name: SHOP_KAPPA, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", approval_status: "APPROVED", quality_score: q, search_predicted_ctr: ctr, creative_quality: "AVERAGE", post_click_quality: "AVERAGE" });
  const { blad, D } = blad135({ zoekwoordInventaris: [z(2, "BELOW_AVERAGE"), z(3, "BELOW_AVERAGE"), z(8, "BELOW_AVERAGE")] });
  check("R9 de QS-onderdelen bij de lage scores (alleen de lage), als bijzaak in S-03", feitWaarde(blad, BASIS_ZW_QS_CTR) === 2 && /verwachte CTR onder het gemiddelde/.test(D.find((d) => d.detector === "beleid")?.toelichting ?? ""), D.find((d) => d.detector === "beleid")?.toelichting);
  const lijsten: R[] = [
    { user_list_id: "1", name: "Winkelwagen 30d", type: "REMARKETING", membership_status: "OPEN", size_for_search: 40, size_for_display: 60 },
    { user_list_id: "2", name: "Ongebruikt", type: "REMARKETING", membership_status: "OPEN", size_for_search: 10, size_for_display: 20 },
    { user_list_id: "3", name: "Gedeeld uit", type: "REMARKETING", membership_status: "OPEN", size_for_search: 10, size_for_display: 20, account_user_list_status: "DISABLED" },
  ];
  check("R9 een gedeelde lijst die voor dit account uit staat, telt niet", !lijstTeKlein(lijsten[2]));
  const gemarkeerd = markeerGetargeteLijsten(lijsten, [{ user_list_id: "1", campaign_name: REMARKETING }])!;
  const strategieen = campagneStrategieen(meta135(), [], "2026-11");
  const met = maak(lfBlokCInvoer({ doelgroeplijsten: gemarkeerd }), { strategieen, doelgroeplijsten: gemarkeerd });
  const r = met.D.find((d) => d.detector === "remarketing")?.toelichting ?? "";
  check("R9 'ze leveren niet' alleen over de getargete lijst; de andere als telling in het account", feitWaarde(met.blad, BASIS_LIJST_TE_KLEIN_GETARGET) === 1 && /verkeer hadden in een campagne[^.]*leveren niet meer[^.]*"Winkelwagen 30d"/.test(r) && !/leveren niet[^.]*"Ongebruikt"/.test(r), r);
  const zonderId = maak(lfBlokCInvoer({ doelgroeplijsten: lijsten }), { strategieen, doelgroeplijsten: lijsten }).D.find((d) => d.detector === "remarketing")?.toelichting ?? "";
  check("R9 zonder de lijst-id in de doelgroeprijen: geen 'leveren niet', wel 'niet gemeten'", !/leveren niet/.test(zonderId) && /of ze getarget worden, is niet gemeten/.test(zonderId), zonderId);
  const termen = termenZonderConversies([
    { month: "2026-11-01", search_term: "ai term", cost: 20, conversions: 0, match_source: "AI_MAX_KEYWORDLESS" },
    { month: "2026-11-01", search_term: "eigen term", cost: 10, conversions: 0, match_source: "ADVERTISER_PROVIDED_KEYWORD,AI_MAX_BROAD_MATCH" },
  ], "2026-11");
  check("R9 de matchbron: een term die alleen via AI Max of DSA binnenkwam, heet zo; met een eigen zoekwoord niet", termen.find((t) => t.search_term === "ai term")?.alleen_via_uitbreiding === true && !termen.find((t) => t.search_term === "eigen term")?.alleen_via_uitbreiding && /alleen via AI Max of DSA/.test(rangordeRegel(termen)));
  // De loader van de maandroute vroeg term_status en match_source nooit op (een vaste kolomlijst): de lezers kregen ze niet.
  const selects: string[] = [];
  const sb = new FakeSupabase();
  sb.seed("ads_search_terms_monthly", [{ client_id: "k", month: "2026-11-01", search_term: "x", term_status: "EXCLUDED", match_source: "AI_MAX_KEYWORDLESS" }]);
  const spion = { from: (t: string) => { const q = sb.from(t); const orig = q.select.bind(q); q.select = (c: string, o?: unknown) => { selects.push(c); return orig(c, o); }; return q; } };
  await laadZoektermenMaanden(spion as never, "k", "2026-10-01", "2026-11-30");
  check("R9 de maandroute laadt term_status en match_source mee", selects.some((c) => /term_status/.test(c) && /match_source/.test(c)), selects.join(" | "));
  sb.ontbrekendeKolommen("ads_search_terms_monthly", ["term_status", "match_source"]);
  const zonder = await laadZoektermenMaanden(spion as never, "k", "2026-10-01", "2026-11-30").then((r) => r.data.length, () => -1);
  check("R9 zonder de kolommen van 135: terugval op de oude kolommen, geen fout", zonder === 1, String(zonder));
  const regel = campagneStandRegel({ bidding_strategy_system_status: "ENABLED", campaign_type: "DEMAND_GEN", end_date_time: "2026-12-31 23:59:59", shopping_merchant_id: "123", shopping_feed_label: "NL" });
  check("R9 looptijd en een productfeed aan een Demand Gen-campagne in de metadataregel", /einddatum=2026-12-31/.test(regel) && /productfeed gekoppeld \(Merchant Center, feedlabel NL\)/.test(regel), regel);
}

void (async () => {
  await r9();
  console.log(`\nsync-stand (pakket 1, lezers): ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
})();
