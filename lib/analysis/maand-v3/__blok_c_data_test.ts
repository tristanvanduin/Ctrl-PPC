// Test: blok C-c van de maandanalyse, de detectoren die op ontbrekende of nieuwe data leunen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__blok_c_data_test.ts
//
// Op de geanonimiseerde vorm van het account van de gouden standaard (een meubelwebshop, dure producten,
// orderwaarde rond 5k; __lf_vorm.ts) en met een tegenvoorbeeld per regel:
//
//   C5   S-01 eerlijk: Shopping draaide, productniveau NIET OPGEHAALD (met de reden), feedvragen (GTIN en MPN,
//        custom labels, producten buiten campagnes); geen "herstel de Merchant Center-koppeling". Met
//        productrijen: custom labels als feit, bucketing als kans onder de grens
//   C6a  de meetdiagnose noemt de conversieacties bij naam (type, primair, waarde, nieuw, aandeel) en vraagt
//        naar "verkeerd ingesteld", dat de API niet geeft; zonder sync de oude vraag
//   C6b  "te weinig conversiedata voor slim bieden" (dertig per campagne per maand), ook bij handmatige CPC; de
//        poort haalt "handmatige CPC is verouderd" weg
//
// Zonder blok C-c faalt elk blok hieronder: er was geen productdata-, slim-bieden- of conversieactiediagnose, en
// de poort liet "Herstel de Merchant Center-koppeling" en "handmatige CPC is verouderd" staan.

import { readFileSync } from "node:fs";
import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import {
  actieSoort, conversieactieDeel, conversieactiesUitRijen, CONVERSIEACTIE_HOOFD_MIN_AANDEEL, CONVERSIEACTIE_NIEUW_MARGE_DAGEN, CONVERSIEACTIE_NIEUW_RECENT_MAANDEN, FEEDVRAAG_ATTRIBUTEN, FEEDVRAAG_BUITEN,
  hoofdactieWissels, vraagWissel, PRODUCTDATA_OBJECT, WAARDE_PLAATSHOUDER_MAX,
  type Conversieactie, type ProductdataStand,
} from "./detectoren-blok-c-data";
import { BASIS_CA_CONVERSIES, BASIS_CA_WAARDE, BASIS_LABEL_DEKKING, BASIS_LABEL_DEKKING_AFGEKAPT } from "./diagnose-feiten";
import { DREMPELS } from "./drempels";
import { kiesActies, kiesVragen, NIET_GEZIEN_KOP, nietDoenRegels, renderKlantFormat, speeltRegels } from "./format";
import { feedconclusie, handmatigVerouderd, pasDiagnosepoortToe } from "./diagnosepoort";
import { vulVerwijzingenIn } from "./feit-render";
import { campagneStrategieen } from "@/lib/analysis/actiepoort";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { BLOK_C_CAMPAGNES, SHOP_KAPPA, SHOP_LAMBDA, SHOP_MU, blokCMeta, diagnoseContext as ctx, lfBlokCInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const strategieen = campagneStrategieen(blokCMeta(), [], "2026-11");
const NIET_OPGEHAALD: ProductdataStand = { shoppingRijen: 0, mislukt: true };
const maak = (invoer: FeitenInvoer = lfBlokCInvoer(), extra: Parameters<typeof ctx>[0] = {}) => {
  const blad = bouwFeitenblad(invoer);
  const uitslag = stelDiagnoses(blad, ctx({ strategieen, ...extra }));
  koppelDiagnoses(blad, uitslag);
  return { blad, D: uitslag.diagnoses, vragen: uitslag.klantvragen ?? [] };
};
const stap = (narrative: string): ParsedStepOutput => ({ stepNumber: 6, stepName: "x", status: "OP SCHEMA", narrative, step_conclusion: "", log_entries: [], findings: [], actions: [] } as ParsedStepOutput);

// ── C5: productdata en de feed ──────────────────────────────────────────────

console.log("C5 productdata (S-01)");
{
  const { blad, D, vragen } = maak(lfBlokCInvoer(), { productdata: NIET_OPGEHAALD });
  const s01 = D.find((d) => d.detector === "productdata");
  check("C5 Shopping zonder productrijen: niet beoordeeld, productniveau niet opgehaald", s01?.uitkomst === "niet_beoordeeld" && s01.label === "productniveau niet opgehaald" && s01.regel === "S-01", JSON.stringify(s01));
  check("C5 de reden: de sync mislukte, een datagat van ons, geen fout in het account", /ophalen van de productdata mislukte in onze sync/.test(s01?.redenNietBeoordeeld ?? "") && /datagat aan onze kant/.test(s01?.redenNietBeoordeeld ?? ""));
  check("C5 de feedvragen: GTIN en MPN, custom labels, producten buiten campagnes", !!s01 && s01.gevolgen.vragen.includes(FEEDVRAAG_ATTRIBUTEN) && s01.gevolgen.vragen.includes(FEEDVRAAG_BUITEN)
    && /GTIN/.test(FEEDVRAAG_ATTRIBUTEN) && /MPN/.test(FEEDVRAAG_ATTRIBUTEN) && /custom labels/.test(FEEDVRAAG_ATTRIBUTEN) && /buiten/.test(FEEDVRAAG_BUITEN));
  check("C5 geen conclusie over de feed: verbod geen_feedconclusie_zonder_productdata", !!s01?.gevolgen.verboden.includes("geen_feedconclusie_zonder_productdata"));
  const md = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad, vasteVragen: vragen });
  const nietGezien = md.slice(md.indexOf(NIET_GEZIEN_KOP), md.indexOf("##", md.indexOf(NIET_GEZIEN_KOP) + 3));
  check("C5 format: 'wat we niet konden zien' noemt het productniveau met de reden", /Productniveau niet opgehaald: .*mislukte in onze sync/.test(nietGezien), nietGezien.slice(0, 300));
  check("C5 format: de verwijzing in de reden is ingevuld", !/\{[A-Z]+\d+\}/.test(nietGezien));
  const { vragen: alle, overloop } = kiesVragen(D, vragen);
  check("C5 de feedvragen gaan niet verloren (vragen of de bijlage)", [FEEDVRAAG_ATTRIBUTEN, FEEDVRAAG_BUITEN].every((q) => alle.includes(q) || overloop.includes(q)));

  const poort = pasDiagnosepoortToe(stap("Shopping draaide met hoge kosten. Herstel de Merchant Center-koppeling zodat de productdata binnenkomt. Er is geen feed gekoppeld. Is de feed misschien niet gekoppeld aan de remarketing?"), D, blad);
  check("C5 poort: 'herstel de Merchant Center-koppeling' en 'er is geen feed' vallen weg", !/Herstel de Merchant Center/.test(poort.stap.narrative) && !/geen feed/.test(poort.stap.narrative)
    && poort.rapport.weg.filter((w) => w.regel === "feedconclusie_zonder_productdata").length === 2, poort.stap.narrative);
  check("C5 poort: een vraag of vermoeden blijft", /misschien niet gekoppeld/.test(poort.stap.narrative));
  const zonder = pasDiagnosepoortToe(stap("Herstel de Merchant Center-koppeling."), D.filter((d) => d.detector !== "productdata"), blad);
  check("C5 poort tegenvoorbeeld: zonder S-01-diagnose blijft de zin", /Herstel de Merchant Center-koppeling/.test(zonder.stap.narrative));
  check("C5 poort tegenvoorbeeld: ontkend of als vraag", !feedconclusie("Is de Merchant Center-koppeling verbroken?") && feedconclusie("De Merchant Center-koppeling ontbreekt."));
}
{
  // De sync leverde niets maar meldde geen fout: dezelfde diagnose, andere reden.
  const { D } = maak(lfBlokCInvoer(), { productdata: { shoppingRijen: 0, mislukt: false } });
  check("C5 zonder melding: 'onze sync leverde geen productrijen'", /onze sync leverde geen productrijen/.test(D.find((d) => d.detector === "productdata")?.redenNietBeoordeeld ?? ""));
  const { D: zonderStand } = maak(lfBlokCInvoer());
  check("C5 tegenvoorbeeld: zonder stand van de route geen productdiagnose", !zonderStand.some((d) => d.detector === "productdata"));
}
{
  // Met productrijen en custom labels: bucketing als kans onder de grens.
  const product = (naam: string, campagne: string, cost: number, label: string | null) =>
    ({ date: "2026-11-01", campaign_name: campagne, product_item_id: naam, product_title: naam, cost, custom_label_0: label, custom_label_1: null });
  const weinigLabels = [product("sofa-1", SHOP_KAPPA, 900, null), product("sofa-2", SHOP_KAPPA, 800, null), product("stoel-1", SHOP_LAMBDA, 150, "bestseller"),
    // Een PMax-assetgroep in dezelfde tabel telt niet mee: geen product.
    product("Asset Group 1", "PMax Nu", 5000, null)];
  const { blad, D } = maak(lfBlokCInvoer({ productLabels: weinigLabels }), { productdata: { shoppingRijen: 40, mislukt: false } });
  const labels = blad.feiten.find((f) => f.basis === BASIS_LABEL_DEKKING);
  check("C5 het labelfeit: alleen Shopping-producten (150 van 1.850)", !!labels && Math.abs(labels.waarde - (150 / 1850) * 100) < 1e-9, JSON.stringify(labels));
  const s01 = D.find((d) => d.detector === "productdata");
  const k = s01?.gevolgen.kandidaatActies[0];
  check("C5 weinig labels: oranje, een kans in de laag feed", s01?.uitkomst === "oranje" && k?.laag === "feed" && k.object === PRODUCTDATA_OBJECT, JSON.stringify(s01));
  check("C5 de kans: buckets op prestatie, zonder verkoop naar een eigen groep, niet verwijderen", !!k && /custom labels/.test(k.ingreep) && /zonder verkoop naar een eigen groep/.test(k.ingreep) && /niet verwijderen/.test(k.ingreep));
  check("C5 bij een rode meting: na de meetfix", /na de meetfix/.test(k?.wanneer ?? ""));
  check("C5 met labels in de data: de labelvraag valt weg, GTIN en MPN blijven", !!s01 && !s01.gevolgen.vragen.some((q) => /custom labels/.test(q)) && s01.gevolgen.vragen.some((q) => /GTIN/.test(q)));
  const veel = lfBlokCInvoer({ productLabels: [product("sofa-1", SHOP_KAPPA, 900, "marge-hoog"), product("sofa-2", SHOP_MU, 100, null)] });
  const groen = maak(veel, { productdata: { shoppingRijen: 40, mislukt: false } }).D.find((d) => d.detector === "productdata");
  check("C5 tegenvoorbeeld: labels op het meeste: groen, geen kans", groen?.uitkomst === "groen" && groen.gevolgen.kandidaatActies.length === 0 && DREMPELS.customLabelsMinDekking === 50, JSON.stringify(groen));
  const zonderShopping = lfBlokCInvoer({}, { campagnes: BLOK_C_CAMPAGNES.filter((c) => c.type !== "SHOPPING") });
  check("C5 tegenvoorbeeld: geen Shopping, geen productdiagnose", !maak(zonderShopping, { productdata: NIET_OPGEHAALD }).D.some((d) => d.detector === "productdata"));
}
{
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("C5 stap 6: geen 'door ontbrekende Merchant Center koppeling' meer in de prompt", !/door ontbrekende Merchant Center koppeling/.test(route));
  check("C5 de route geeft de productstand en de labels door", /productdata: productDimensiesRes\.error \? null : productStand/.test(route) && /productLabels: labelRes\?\.data/.test(route));
  // Review C-c, punt 6: de labels over ALLE productrijen (laadProductLabels), niet de 300 duurste van stap 6.
  check("C5 de labels komen uit laadProductLabels, niet uit de 300 duurste rijen", /laadProductLabels\(supabase, clientId/.test(route) && !/productLabels: enrichedProductData/.test(route) && /productLabelsAfgekapt: labelRes\?\.afgekapt/.test(route));
}

// ── C6a: de conversieacties bij naam ────────────────────────────────────────

console.log("C6a conversieacties");
const T0 = "2026-11-02T08:20:00Z";
const actieRij = (name: string, over: Record<string, unknown> = {}) => ({
  client_id: "x", conversion_action_id: name, name, status: "ENABLED", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true,
  counting_type: "MANY_PER_CLICK", default_value: 1, always_use_default_value: false, first_seen_at: T0, ...over,
});
const ACTIES = [
  actieRij("Telefoonverkoop", { type: "UPLOAD_CALLS", default_value: 20, always_use_default_value: true }),
  actieRij("GA4 aankoop", { type: "GOOGLE_ANALYTICS_4_PURCHASE", counting_type: "ONE_PER_CLICK" }),
  // Verscheen op 1 december, zonder waarde (de "form send" van de specialist).
  actieRij("Formulier verzonden", { default_value: 0, always_use_default_value: true, first_seen_at: "2026-12-01T09:00:00Z" }),
  actieRij("Oude tag", { status: "REMOVED" }),
  actieRij("Nieuwsbrief", { primary_for_goal: false }),
];
{
  const a = conversieactiesUitRijen(ACTIES);
  const vind = (n: string) => a.find((x) => x.naam === n) as Conversieactie;
  check("C6a verwijderde acties vallen weg", a.length === 4 && !a.some((x) => x.naam === "Oude tag"));
  check("C6a soort: telefoon/import, GA4-import, Google-tag (UPLOAD_CALLS is een upload, dus een import: review 11 december)", actieSoort("UPLOAD_CALLS") === "import (offline of extern)" && actieSoort("AD_CALL") === "telefoon" && actieSoort("GOOGLE_ANALYTICS_4_PURCHASE") === "GA4-import" && actieSoort("WEBPAGE") === "Google-tag op de website" && actieSoort("UPLOAD_CLICKS") === "import (offline of extern)");
  check("C6a waarde: vast, dynamisch, geen", vind("Telefoonverkoop").waarde === "vast" && vind("GA4 aankoop").waarde === "dynamisch" && vind("Formulier verzonden").waarde === "geen");
  check("C6a nieuw: na de eerste sync verschenen, de rest niet", vind("Formulier verzonden").nieuw && !vind("Telefoonverkoop").nieuw && CONVERSIEACTIE_NIEUW_MARGE_DAGEN === 2);
  check("C6a tegenvoorbeeld: de eerste sync maakt niets nieuw", conversieactiesUitRijen([actieRij("a"), actieRij("b", { first_seen_at: "2026-11-03T08:20:00Z" })]).every((x) => !x.nieuw));

  // De maandreeks: in november 86% van de conversies uit de telefoonverkopen, 93% van de waarde uit GA4.
  const maand = (m: string, naam: string, conversions: number, conversions_value: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_name: naam, conversions, conversions_value });
  const reeks = [
    maand("2026-11", "Telefoonverkoop", 69.3, 1386), maand("2026-11", "GA4 aankoop", 3.3, 18500), maand("2026-11", "Formulier verzonden", 8, 0),
    maand("2026-10", "Telefoonverkoop", 60, 1200), maand("2026-10", "GA4 aankoop", 9.8, 86500),
  ];
  const { blad, D } = maak(lfBlokCInvoer({ conversieactieMaanden: reeks }), { conversieacties: a });
  const ca = blad.feiten.filter((f) => f.niveau === "conversieactie");
  const tel = ca.find((f) => f.basis === BASIS_CA_CONVERSIES && f.naam === "Telefoonverkoop" && f.periode === "2026-11");
  check("C6a het aandeel per actie is een feit (CA-id)", !!tel && /^CA\d+$/.test(tel.id) && Math.abs(tel.waarde - (69.3 / 80.6) * 100) < 1e-9, JSON.stringify(tel));
  check("C6a ook de waarde over twaalf maanden", ca.some((f) => f.basis === BASIS_CA_WAARDE && f.naam === "GA4 aankoop" && f.periode.includes("..")));
  const meting = D.find((d) => d.detector === "meting");
  const tekst = vulVerwijzingenIn(meting?.toelichting ?? "", blad).tekst;
  check("C6a de meetdiagnose noemt de primaire acties bij naam, met soort en waarde", /"Telefoonverkoop" \(import \(offline of extern\), vaste waarde, elke conversie\)/.test(tekst) && /"GA4 aankoop" \(GA4-import, dynamische waarde/.test(tekst), tekst);
  check("C6a ... en uit welke actie de conversies en de waarde kwamen", /van de conversies uit "Telefoonverkoop"/.test(tekst) && /van de conversiewaarde uit "GA4 aankoop"/.test(tekst), tekst);
  check("C6a ... een nieuwe actie zonder waarde die meetelt", /zonder waarde, maar wel meetellend: "Formulier verzonden"/.test(tekst) && /nieuw: "Formulier verzonden"/.test(tekst), tekst);
  check("C6a de verwijzingen zijn ingevuld en bestaan", !/\{[A-Z]+\d+\}/.test(tekst) && (meting?.bewijs ?? []).every((id) => blad.perId.has(id) || blad.periodes.some((p) => p.id === id)));
  check("C6a de vraag: verkeerd ingesteld (de API geeft het niet), met de namen; niet meer 'welke staan op primair'", !!meting && meting.gevolgen.vragen.some((q) => /verkeerd ingesteld/.test(q) && /"Telefoonverkoop"/.test(q) && /API/.test(q))
    && !meting.gevolgen.vragen.some((q) => /Welke conversieacties staan op primair/.test(q)), JSON.stringify(meting?.gevolgen.vragen));
  check("C6a de meetactie noemt de acties", /Primaire conversieacties \("Telefoonverkoop", "GA4 aankoop" en "Formulier verzonden"\) nalopen/.test(meting?.gevolgen.kandidaatActies[0]?.ingreep ?? ""), meting?.gevolgen.kandidaatActies[0]?.ingreep);
  check("C6a waarom nu zo: uit de sync, en verkeerd ingesteld is een vraag", /^Uit de sync: primair tellen/.test(meting?.gevolgen.kandidaatActies[0]?.waaromNuZo ?? "") && /verkeerd ingesteld/.test(meting?.gevolgen.kandidaatActies[0]?.waaromNuZo ?? ""));

  const zonder = maak(lfBlokCInvoer()).D.find((d) => d.detector === "meting");
  check("C6a tegenvoorbeeld: zonder sync de oude vraag, geen namen", !!zonder && zonder.gevolgen.vragen.some((q) => /Welke conversieacties staan op primair/.test(q)) && !/Telefoonverkoop/.test(zonder.toelichting));
}

// ── C6b: te weinig conversiedata voor slim bieden ───────────────────────────

console.log("C6b slim bieden");
{
  const { blad, D } = maak();
  const b = D.find((d) => d.detector === "bieden");
  check("C6b de vorm: te weinig conversiedata voor slim bieden (oranje)", b?.uitkomst === "oranje" && /te weinig conversiedata voor slim bieden/.test(b.label) && b.regel === "A-06", JSON.stringify(b));
  check("C6b ook de handmatige campagnes, met de overstap als vraag", /op handmatige CPC of Max\. klikken: .*"Search Kappa \[TOF Exact Match\] Top Locations"/.test(b?.toelichting ?? "") && /overstap naar slim bieden is daar pas haalbaar/.test(b?.toelichting ?? ""));
  check("C6b de catch-campagnes van centen tellen niet", !(b?.campagnes ?? []).some((c) => /Catch/.test(c)));
  check("C6b verboden: geen overstap naar slim bieden en 'handmatig is verouderd'; niet het meetverbod op waardebieden", !!b && b.gevolgen.verboden.includes("geen_slim_bieden_zonder_volume") && b.gevolgen.verboden.includes("geen_handmatig_verouderd") && !b.gevolgen.verboden.includes("geen_waardebieden_advies"));
  check("C6b de lat: dertig per campagne per maand, een groot deel is de helft", DREMPELS.slimBiedenMinConversiesPerMaand === 30 && DREMPELS.slimBiedenGrootDeelCampagnes === 50);
  check("C6b format: in wat speelt, direct na de structuur", (() => { const s = speeltRegels(D, [], 20); const i = s.findIndex((r) => /slim bieden/.test(r)); const j = s.findIndex((r) => /versnipperd/i.test(r)); return i > j && j >= 0; })());
  check("C6b niet doen: handmatige CPC niet afdoen als verouderd", nietDoenRegels(D).some((r) => /Handmatige CPC niet afdoen als verouderd/.test(r)));
  const poort = pasDiagnosepoortToe(stap("Handmatige CPC is verouderd, stap over op Doel-ROAS. De biedstrategie verschilt per campagne."), D, blad);
  check("C6b poort: 'handmatige CPC is verouderd' valt weg", !/verouderd/.test(poort.stap.narrative) && poort.rapport.weg.some((w) => w.regel === "handmatig_verouderd"), poort.stap.narrative);
  check("C6b poort tegenvoorbeeld: ontkend blijft", !handmatigVerouderd("Handmatige CPC is niet verouderd voor dit volume."));
  const veel = maak(lfBlokCInvoer({}, { conversieFactor: 30 })).D.find((d) => d.detector === "bieden");
  check("C6b tegenvoorbeeld: genoeg conversies: groen en geen verbod", veel?.uitkomst === "groen" && veel.gevolgen.verboden.length === 0, JSON.stringify(veel?.label));
  const groenBlad = maak(lfBlokCInvoer({}, { conversieFactor: 30 }));
  const blijft = pasDiagnosepoortToe(stap("Handmatige CPC is verouderd."), groenBlad.D, groenBlad.blad);
  check("C6b poort tegenvoorbeeld: zonder het verbod blijft de zin (geen oordeel van de poort)", /verouderd/.test(blijft.stap.narrative));
}

// ── Review C-c ───────────────────────────────────────────────────────────────

console.log("review C-c: slim bieden bij een groene meting (punt 2)");
{
  const { D } = maak();
  // Een groene meting en geen ROAS-verboden: alleen de biedendiagnose verbiedt nog iets.
  const groen = D.map((d) => d.detector === "meting"
    ? { ...d, uitkomst: "groen" as const, gevolgen: { ...d.gevolgen, verboden: [], verplicht: [] } }
    : { ...d, gevolgen: { ...d.gevolgen, verboden: d.gevolgen.verboden.filter((x) => !["geen_roas_advies", "geen_roas_als_rendement", "geen_waardebieden_advies"].includes(x)) } });
  const rec = (object: string, handeling: string) => ({ bronstap: 13, route: "containment", object, handeling, doel: "Meer conversies.", meet_via: "Conversies", voorwaarde: "Niets anders wijzigen.", beslisregel: "Als het niet verbetert, terugdraaien.", risico: "Leerfase." });
  const k = kiesActies({ aanbevelingen: [
    rec("Search Mu [BOF] High Conv.", "Stap over op Doel-ROAS van 400%."),
    rec("Search Kappa [TOF Exact Match] Top Locations", "Zet Search Kappa TOF op Max. conversies."),
    rec("Search Lambda [BOF Exact Match] Style Names", "Schakel over naar maximaliseer conversies met een Doel-CPA."),
    rec("Search Mu [BOF] High Conv.", "Verlaag het Doel-CPA van Mu BOF naar 250."),
  ] as never, diagnoses: groen });
  check("2 groene meting: Doel-ROAS, Max. conversies en Doel-CPA als overstap vallen weg", !k.rijen.some((r) => /Doel-ROAS|Max\. conversies|maximaliseer conversies/.test(r.ingreep)), JSON.stringify(k.rijen.map((r) => r.ingreep)));
  check("2 ... met de reden van het biedverbod", k.lot.filter((l) => /geen_slim_bieden_zonder_volume/.test(l)).length === 3, k.lot.join(" | "));
  check("2 tegenvoorbeeld: een bestaand Doel-CPA bijstellen is geen overstap", k.rijen.some((r) => /Verlaag het Doel-CPA/.test(r.ingreep)));
  const r = nietDoenRegels(groen).join("\n");
  // Specialist 8c en eigenaar, vraag 4 (10 dec 2026): de regel noemt de grijze zone en Max. conversies zonder doel op het
  // hele account. Was: "Niet nu overstappen op slim bieden (Max. conversies, Doel-CPA, Doel-ROAS, ...)".
  check("2 niet doen: de eigen biedregel, zonder meting als reden", /Niet overstappen op slim bieden met een doel/.test(r) && /tussen vijftien en dertig kan het, met risico/.test(r) && /Max\. conversies zonder doel alleen als het hele account dertig per maand haalt/.test(r) && !/zolang de meting niet klopt/.test(r), r);
  const zonder = kiesActies({ aanbevelingen: [rec("Search Mu [BOF] High Conv.", "Zet Mu BOF op Max. conversies.")] as never, diagnoses: groen.filter((d) => d.detector !== "bieden") });
  check("2 tegenvoorbeeld: zonder biedendiagnose gaat de overstap door", zonder.rijen.some((x) => /Max\. conversies/.test(x.ingreep)));
}

console.log("review C-c: één campagne, de helft (punt 9)");
{
  const een = lfBlokCInvoer({}, { campagnes: BLOK_C_CAMPAGNES.filter((c) => c.naam === SHOP_MU) });
  const b = maak(een).D.find((d) => d.detector === "bieden");
  check("9 één campagne onder de lat: oranje, 'de enige campagne', niet 'het grootste deel'", b?.uitkomst === "oranje" && /de enige campagne/.test(b.label) && !/grootste deel/.test(b.label), b?.label);
  check("9 één campagne: niets om te bundelen (8b), wel de vraag of slim bieden haalbaar is", !/\(bundelen, B-06\)/.test(b?.toelichting ?? "") && /overstap naar slim bieden is daar pas haalbaar/.test(b?.toelichting ?? "") && /niets te bundelen/.test(b?.toelichting ?? ""), b?.toelichting);
  // Shopping Mu onder de lat, een tweede campagne met veertig per maand erboven.
  const twee = lfBlokCInvoer({}, { campagnes: BLOK_C_CAMPAGNES.filter((c) => c.naam === SHOP_MU || c.naam === SHOP_KAPPA).map((c) => (c.naam === SHOP_KAPPA ? { ...c, conv5: 200 } : c)) });
  const h = maak(twee).D.find((d) => d.detector === "bieden");
  check("9 precies de helft: 'de helft van de campagnes', niet 'het grootste deel'", h?.uitkomst === "oranje" && /de helft van de campagnes/.test(h.label) && !/grootste deel/.test(h.label), h?.label);
  const b2 = maak().D.find((d) => d.detector === "bieden");
  check("9 tegenvoorbeeld: meerdere campagnes onder de lat: bundelen blijft een route", /geen enkele campagne haalt dertig conversies per maand/.test(b2?.label ?? "") && /\(bundelen, B-06\)/.test(b2?.toelichting ?? ""), b2?.label);
}

console.log("review C-c: de wissel van de hoofdactie (punt 3)");
{
  const a = conversieactiesUitRijen([actieRij("Telefoonverkoop", { type: "UPLOAD_CALLS", default_value: 20, always_use_default_value: true }), actieRij("Website-aankoop")]);
  const rij = (m: string, naam: string, conversions: number, conversions_value: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_name: naam, conversions, conversions_value });
  // Juli t/m september komt de waarde uit de website-aankopen, vanaf oktober uit de telefoonverkopen.
  const wissel = [
    ...["2026-06", "2026-07", "2026-08", "2026-09"].flatMap((m) => [rij(m, "Website-aankoop", 10, 40000), rij(m, "Telefoonverkoop", 60, 1200)]),
    ...["2026-10", "2026-11"].flatMap((m) => [rij(m, "Website-aankoop", 1, 500), rij(m, "Telefoonverkoop", 65, 1300)]),
  ];
  const { blad, D } = maak(lfBlokCInvoer({ conversieactieMaanden: wissel }), { conversieacties: a });
  const w = hoofdactieWissels(blad);
  check("3 een maandfeit per maand: de grootste actie op waarde in juli", blad.feiten.some((f) => f.niveau === "conversieactie" && f.basis === BASIS_CA_WAARDE && f.periode === "2026-07" && f.naam === "Website-aankoop"));
  check("3 de wissel op waarde in oktober: van website-aankoop naar telefoonverkoop", w.some((x) => x.metriek === "waarde" && x.maand === "2026-10" && x.van === "Website-aankoop" && x.naar === "Telefoonverkoop"), JSON.stringify(w.map((x) => [x.metriek, x.maand, x.van, x.naar])));
  const meting = D.find((d) => d.detector === "meting");
  const tekst = vulVerwijzingenIn(meting?.toelichting ?? "", blad).tekst;
  check("3 de meetdiagnose noemt de wissel, met de feiten als bewijs", /de hoofdbron van de conversiewaarde wisselde in oktober 2026/.test(tekst) && w.filter((x) => x.metriek === "waarde").every((x) => x.bewijs.every((id) => meting!.bewijs.includes(id))), tekst);
  check("3 ... en vraagt wat er rond oktober veranderde", (meting?.gevolgen.vragen ?? []).some((q) => /Wat veranderde er rond oktober 2026 aan de conversieacties/.test(q)));
  const stabiel = [...["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [rij(m, "Website-aankoop", 10, 40000), rij(m, "Telefoonverkoop", 60, 1200)])];
  check("3 tegenvoorbeeld: dezelfde bron elke maand, geen wissel", hoofdactieWissels(maak(lfBlokCInvoer({ conversieactieMaanden: stabiel }), { conversieacties: a }).blad).filter((x) => x.metriek === "waarde").length === 0);
  const half = [rij("2026-10", "Website-aankoop", 10, 4500), rij("2026-10", "Telefoonverkoop", 10, 4000), rij("2026-10", "Nieuwsbrief", 10, 1500),
    rij("2026-11", "Website-aankoop", 10, 4000), rij("2026-11", "Telefoonverkoop", 10, 4500), rij("2026-11", "Nieuwsbrief", 10, 1500)];
  check("3 tegenvoorbeeld: geen actie met de helft of meer, geen wissel (ruis)", hoofdactieWissels(maak(lfBlokCInvoer({ conversieactieMaanden: half }), { conversieacties: a }).blad).length === 0 && CONVERSIEACTIE_HOOFD_MIN_AANDEEL === 50);
}

console.log("jury maandrun 17 december 2026, fout d: de wissel met de werkelijk gecontroleerde maanden");
{
  const a = conversieactiesUitRijen([actieRij("Belverzoek"), actieRij("Chatlead")]);
  const rij = (m: string, naam: string, conversions: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_name: naam, conversions, conversions_value: 0 });
  // Belverzoek is december t/m april de grootste, maar zonder meerderheid (een derde actie ernaast); alleen in mei heeft
  // Chatlead een meerderheid, en in juni t/m september Belverzoek. "Tot mei vooral Chatlead" rustte op die ene maand.
  const zonderMeerderheid = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04"].flatMap((m) => [rij(m, "Belverzoek", 40), rij(m, "Chatlead", 30), rij(m, "Overig", 30)]);
  const reeks = [...zonderMeerderheid, rij("2026-05", "Chatlead", 60), rij("2026-05", "Belverzoek", 40),
    ...["2026-06", "2026-07", "2026-08", "2026-09"].flatMap((m) => [rij(m, "Belverzoek", 70), rij(m, "Chatlead", 30)])];
  const { blad } = maak(lfBlokCInvoer({ conversieactieMaanden: reeks }), { conversieacties: a });
  const w = hoofdactieWissels(blad).find((x) => x.metriek === "conversies" && x.maand === "2026-06");
  check("17-d de wissel in juni: van Chatlead (alleen mei) naar Belverzoek (juni t/m september)", !!w && w.van === "Chatlead" && w.vanSinds === "2026-05" && w.naarTot === "2026-09" && w.aaneengesloten === true, JSON.stringify(w));
  const vraag = w ? vraagWissel(w) : "";
  check("17-d de vraag zegt niet 'tot mei vooral', maar noemt de ene gecontroleerde maand", !/tot mei 2026 vooral/.test(vraag) && /In mei 2026 kwamen de conversies vooral uit "Chatlead", van juni 2026 t\/m september 2026 uit "Belverzoek"/.test(vraag), vraag);
  // Een gat tussen de twee maanden (augustus zonder meerderheid) wordt genoemd, niet weggelaten.
  const gat = [...["2026-05", "2026-06", "2026-07"].flatMap((m) => [rij(m, "Chatlead", 70), rij(m, "Belverzoek", 30)]),
    rij("2026-08", "Chatlead", 40), rij("2026-08", "Belverzoek", 40), rij("2026-08", "Overig", 20),
    ...["2026-09", "2026-10"].flatMap((m) => [rij(m, "Belverzoek", 70), rij(m, "Chatlead", 30)])];
  const w2 = hoofdactieWissels(maak(lfBlokCInvoer({ conversieactieMaanden: gat }), { conversieacties: a }).blad).find((x) => x.metriek === "conversies" && x.maand === "2026-09");
  const vraag2 = w2 ? vraagWissel(w2) : "";
  check("17-d een periode alleen over aaneengesloten maanden, en het gat erbij", !!w2 && /Van mei 2026 t\/m juli 2026 kwamen de conversies vooral uit "Chatlead", van september 2026 t\/m oktober 2026 uit "Belverzoek" \(de maanden ertussen hadden geen actie met meer dan de helft\)/.test(vraag2), vraag2);
}

console.log("review 17 december 2026: heen en terug is geen wissel; de focusmaand zonder meerderheid wel");
{
  const a = conversieactiesUitRijen([actieRij("Belverzoek"), actieRij("Chatlead"), actieRij("Overig")]);
  const rij = (m: string, naam: string, conversions: number) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_name: naam, conversions, conversions_value: 0 });
  // Belverzoek maart en april, Chatlead alleen mei, Belverzoek weer juni t/m oktober: A-B-A. In november (de focusmaand)
  // is Chatlead de grootste, zonder meerderheid.
  const aba = [
    ...["2026-03", "2026-04"].flatMap((m) => [rij(m, "Belverzoek", 55), rij(m, "Chatlead", 45)]),
    rij("2026-05", "Chatlead", 55), rij("2026-05", "Belverzoek", 45),
    ...["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].flatMap((m) => [rij(m, "Belverzoek", 65), rij(m, "Chatlead", 35)]),
    rij("2026-11", "Chatlead", 40), rij("2026-11", "Belverzoek", 35), rij("2026-11", "Overig", 25),
  ];
  const { blad } = maak(lfBlokCInvoer({ conversieactieMaanden: aba }), { conversieacties: a });
  const ws = hoofdactieWissels(blad).filter((x) => x.metriek === "conversies");
  check("17-5 de wissels naar en van mei zijn heen en terug", ws.filter((x) => x.maand === "2026-05" || x.maand === "2026-06").every((x) => x.heenEnTerug === true) && ws.some((x) => x.maand === "2026-06"), JSON.stringify(ws.map((x) => [x.maand, x.van, x.naar, x.heenEnTerug, x.zonderMeerderheid])));
  const deel = conversieactieDeel(blad, a);
  const vragen = (deel?.vragen ?? []).join(" | ");
  check("17-5 geen vraag over de uitschieter van mei", !/mei 2026/.test(vragen) && !/mei 2026/.test(deel?.tekst ?? ""), vragen);
  check("17-5 wel de wissel in de focusmaand: Chatlead de grootste zonder meerderheid, juni t/m oktober Belverzoek", /Van juni 2026 t\/m oktober 2026 kwamen de conversies vooral uit "Belverzoek", in november 2026 het meest uit "Chatlead" \(zonder meerderheid\)/.test(vragen) && /in november 2026 kwam het grootste deel van de conversies uit "Chatlead"/.test(deel?.tekst ?? ""), `${vragen} || ${deel?.tekst}`);
  // Tegenvoorbeeld: B twee maanden achter elkaar is een echte wissel, geen uitschieter.
  const twee = [
    ...["2026-03", "2026-04"].flatMap((m) => [rij(m, "Belverzoek", 55), rij(m, "Chatlead", 45)]),
    ...["2026-05", "2026-06"].flatMap((m) => [rij(m, "Chatlead", 55), rij(m, "Belverzoek", 45)]),
    ...["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [rij(m, "Belverzoek", 65), rij(m, "Chatlead", 35)]),
  ];
  const w2 = hoofdactieWissels(maak(lfBlokCInvoer({ conversieactieMaanden: twee }), { conversieacties: a }).blad).filter((x) => x.metriek === "conversies");
  check("17-5 tegenvoorbeeld: twee maanden B is een wissel, geen heen en terug, en zonder focuswissel", w2.length === 2 && w2.every((x) => !x.heenEnTerug && !x.zonderMeerderheid), JSON.stringify(w2.map((x) => [x.maand, x.heenEnTerug])));
}

console.log("review C-c: nieuw en zonder waarde uit de data (punt 5)");
{
  const rij = (m: string, naam: string, conversions: number, conversions_value: number, extra: Record<string, unknown> = {}) => ({ month: `${m}-01`, campaign_id: "1", conversion_action_id: naam, conversion_action_name: naam, conversions, conversions_value, ...extra });
  // Alle acties in de eerste sync (dezelfde first_seen_at): migratie 127 draait na 1 december.
  const rijen = [
    actieRij("Telefoonverkoop", { type: "UPLOAD_CALLS", default_value: 20, always_use_default_value: true }),
    // De instelling zegt dynamisch, de tag stuurt niets mee: de data zegt "zonder waarde".
    actieRij("Formulier verzonden"),
    actieRij("Oude actie"),
    // Een vaste standaardwaarde van 1: in de praktijk geen waarde.
    actieRij("Lead met plaatshouder", { default_value: 1, always_use_default_value: true }),
  ];
  const reeks = [
    ...["2025-11", "2026-06", "2026-11", "2026-12"].map((m) => rij(m, "Telefoonverkoop", 60, 1200)),
    rij("2026-12", "Formulier verzonden", 4, 0, { all_conversions: 4, all_conversions_value: 0 }),
    // Begon in maart: na het begin van de reeks, maar niet recent.
    rij("2026-03", "Oude actie", 3, 300), rij("2026-11", "Oude actie", 3, 300),
  ];
  const a = conversieactiesUitRijen(rijen, reeks, { focusMaand: "2026-11" });
  const vind = (n: string) => a.find((x) => x.naam === n) as Conversieactie;
  check("5 nieuw uit de data: de eerste conversies in december, ook al stond hij in de eerste sync", vind("Formulier verzonden").nieuw && vind("Formulier verzonden").nieuwVanaf === "2026-12", JSON.stringify(vind("Formulier verzonden")));
  check("5 zonder waarde uit de data: conversies en geen waarde, ook als de instelling dynamisch zegt", vind("Formulier verzonden").waarde === "geen");
  check("5 tegenvoorbeeld: een actie vanaf het begin van de reeks is niet nieuw", !vind("Telefoonverkoop").nieuw && vind("Telefoonverkoop").waarde === "vast");
  check("5 tegenvoorbeeld: een actie die acht maanden geleden begon, is niet nieuw", !vind("Oude actie").nieuw && CONVERSIEACTIE_NIEUW_RECENT_MAANDEN === 3);
  check("5 een vaste standaardwaarde van 1 is 'zonder waarde' (terugval op de instelling)", vind("Lead met plaatshouder").waarde === "geen" && WAARDE_PLAATSHOUDER_MAX === 1);
  check("5 tegenvoorbeeld: zonder reeks blijft de instelling (dynamisch, niet nieuw)", conversieactiesUitRijen(rijen).find((x) => x.naam === "Formulier verzonden")?.waarde === "dynamisch" && !conversieactiesUitRijen(rijen).find((x) => x.naam === "Formulier verzonden")?.nieuw);
  const { blad, D } = maak(lfBlokCInvoer({ conversieactieMaanden: reeks }), { conversieacties: a });
  const tekst = vulVerwijzingenIn(D.find((d) => d.detector === "meting")?.toelichting ?? "", blad).tekst;
  check("5 de meetdiagnose: zonder waarde meetellend en nieuw met de maand", /zonder waarde, maar wel meetellend: .*"Formulier verzonden"/.test(tekst) && /"Formulier verzonden" \(eerste conversies in december 2026\)/.test(tekst), tekst);
  check("5 de maanden na de focusmaand tellen niet mee in de aandelen", !blad.feiten.some((f) => f.niveau === "conversieactie" && f.periode.startsWith("2026-12")));
}

console.log("review C-c: GA4 en tag, Enhanced Conversions (punt 4)");
{
  const a = conversieactiesUitRijen([actieRij("GA4 aankoop", { type: "GOOGLE_ANALYTICS_4_PURCHASE" }), actieRij("Website-aankoop")]);
  const m = maak(lfBlokCInvoer(), { conversieacties: a }).D.find((d) => d.detector === "meting");
  check("4 de vaste vraag: GA4-import of tag, en Enhanced Conversions", (m?.gevolgen.vragen ?? []).some((q) => /GA4-import of via een Google-tag/.test(q) && /Enhanced Conversions/.test(q)));
  check("4 GA4 en een tag allebei primair: de vraag naar dubbeltelling", (m?.gevolgen.vragen ?? []).some((q) => /Zowel een GA4-import \("GA4 aankoop"\) als een Google-tag \("Website-aankoop"\)/.test(q) && /dubbel/.test(q)));
  const alleenTag = maak(lfBlokCInvoer(), { conversieacties: conversieactiesUitRijen([actieRij("Website-aankoop"), actieRij("GA4 aankoop", { type: "GOOGLE_ANALYTICS_4_PURCHASE", primary_for_goal: false })]) }).D.find((d) => d.detector === "meting");
  check("4 tegenvoorbeeld: GA4 secundair, geen dubbeltellingsvraag", !(alleenTag?.gevolgen.vragen ?? []).some((q) => /Zowel een GA4-import/.test(q)));
}

console.log("review C-c: labels als de rijen niet allemaal binnenkwamen (punt 6)");
{
  const product = (naam: string, cost: number, label: string | null) => ({ date: "2026-11-01", campaign_name: SHOP_KAPPA, product_item_id: naam, cost, custom_label_0: label });
  const rijen = [product("a", 900, null), product("b", 100, "x")];
  const { blad, D } = maak(lfBlokCInvoer({ productLabels: rijen, productLabelsAfgekapt: true }), { productdata: { shoppingRijen: 40, mislukt: false } });
  check("6 afgekapt: het feit noemt de geladen rijen, niet de Shopping-producten", blad.feiten.some((f) => f.basis === BASIS_LABEL_DEKKING_AFGEKAPT) && !blad.feiten.some((f) => f.basis === BASIS_LABEL_DEKKING));
  const s01 = D.find((d) => d.detector === "productdata");
  check("6 afgekapt: geen besluit over bucketing (geen kans), zekerheid laag", s01?.uitkomst === "groen" && s01.gevolgen.kandidaatActies.length === 0 && s01.zekerheid === "laag", JSON.stringify(s01?.label));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
