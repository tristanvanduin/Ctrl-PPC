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
  actieSoort, conversieactiesUitRijen, CONVERSIEACTIE_NIEUW_MARGE_DAGEN, FEEDVRAAG_ATTRIBUTEN, FEEDVRAAG_BUITEN, PRODUCTDATA_OBJECT,
  type Conversieactie, type ProductdataStand,
} from "./detectoren-blok-c-data";
import { BASIS_CA_CONVERSIES, BASIS_CA_WAARDE, BASIS_LABEL_DEKKING } from "./diagnose-feiten";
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
  check("C5 de route geeft de productstand en de labels door", /productdata: productDimensiesRes\.error \? null : productStand/.test(route) && /productLabels: enrichedProductData/.test(route));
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
  check("C6a soort: telefoon/import, GA4-import, Google-tag", actieSoort("UPLOAD_CALLS") === "telefoon" && actieSoort("GOOGLE_ANALYTICS_4_PURCHASE") === "GA4-import" && actieSoort("WEBPAGE") === "Google-tag op de website" && actieSoort("UPLOAD_CLICKS") === "import (offline of extern)");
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
  check("C6a de meetdiagnose noemt de primaire acties bij naam, met soort en waarde", /"Telefoonverkoop" \(telefoon, vaste waarde, elke conversie\)/.test(tekst) && /"GA4 aankoop" \(GA4-import, dynamische waarde/.test(tekst), tekst);
  check("C6a ... en uit welke actie de conversies en de waarde kwamen", /van de conversies uit "Telefoonverkoop"/.test(tekst) && /van de conversiewaarde uit "GA4 aankoop"/.test(tekst), tekst);
  check("C6a ... een nieuwe actie zonder waarde die meetelt", /zonder waarde, maar wel meetellend: "Formulier verzonden"/.test(tekst) && /nieuw sinds de eerste sync: "Formulier verzonden"/.test(tekst), tekst);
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
  check("C6b verboden: waardebieden en 'handmatig is verouderd'", !!b && b.gevolgen.verboden.includes("geen_waardebieden_advies") && b.gevolgen.verboden.includes("geen_handmatig_verouderd"));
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

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
