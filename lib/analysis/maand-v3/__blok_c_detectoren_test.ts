// Test: blok C-b van de maandanalyse, de detectoren op data die we al hebben.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__blok_c_detectoren_test.ts
//
// De gouden standaard van een specialist voor een meubelwebshop (dure producten, orderwaarde rond 5k)
// legde naast de maandanalyse van 8 december wat die miste. Per C-nummer een test op de vorm van dat
// account (__lf_vorm.ts, lfBlokCInvoer: geanonimiseerd, merken Kappa, Lambda, Mu) en een tegenvoorbeeld:
//
//   C1   structuur: < 30 conversies over vijf maanden (niet per maand: B-06 vlagde elke campagne),
//        bundels met hetzelfde type en dezelfde strategie, samenvoegen met risico hoog en een voorwaarde
//   C13  overlap en naam tegen inhoud: TOF en BOF van hetzelfde merk met dezelfde zoektermen
//   C3   remarketing-opbouw: vrijwel alles op "All visitors", productlijsten zonder bereik; pauzeren is
//        nooit de enige remarketingactie
//   C4   de inventaris van de uitsluitingen: ~76k los, de lijsten apart, per matchtype, conflicten na te
//        kijken; ordenen in lijsten; zonder telling onbekend
//   C7   de gemiddelde productprijs (8b) met de afgeleide CPA-band, alleen per order; 300 bij 5k is niet "te hoog"
//
// Zonder blok C-b faalt elk blok hieronder: er was geen structuur-, overlap-, remarketing-, uitsluitingen-
// of orderwaardediagnose, "Pauzeer de remarketing" dekte de opbouw af, en de poort liet "de CPA is te hoog"
// zonder orderwaarde en "de kannibalisatie kost $ 330" staan.

import { readFileSync } from "node:fs";
import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { bruikbareAov, diagnoseNaamTegenInhoud, diagnoseOrderwaarde, diagnoseOverlap, diagnoseRemarketing, diagnoseStructuur, diagnoseUitsluitingen, ORDERWAARDE_VRAAG_LEADS, REMARKETING_VRAAG_FEED, REMARKETING_VRAAG_RLSA, UITSLUITINGEN_OBJECT } from "./detectoren-blok-c";
import { BASIS_AOV_OMZET, BASIS_AOV_PRODUCTEN, BASIS_AOV_PRODUCTPRIJS, BASIS_CPA_BAND_BOVEN, BASIS_CPA_BAND_BOVEN_TERUGVAL, BASIS_CPA_BAND_ONDER, BASIS_CPA_BAND_ONDER_TERUGVAL, BASIS_DOELGROEP_AANDEEL, BASIS_MARGE_AANNAME, BASIS_MARGE_KLANT, BASIS_OVERLAP, BASIS_STRUCTUUR, BASIS_UITSL_CONFLICT, BASIS_UITSL_KOPPELINGEN, BASIS_UITSL_LIJSTEN, BASIS_UITSL_LOS, basisUitslLosMatch } from "./diagnose-feiten";
import { DREMPELS } from "./drempels";
import { bouwtOp, hoofddiagnoses, kiesActies, MAX_ACTIES, NIET_DOEN_KOP, renderKlantFormat, speeltRegels } from "./format";
import { cpaOordeelZonderOrderwaarde, cpaTeHoog, kannibalisatieBedrag, pasDiagnosepoortToe } from "./diagnosepoort";
import { isAfbouw, laagVoorHandeling } from "./actielagen";
import { campagneStrategieen, keurActie, verbodenActie, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import { functieOntbreekt, inventarisUitFunctie, laadUitsluitingenInventaris, losPerMatch, telUitsluitingen, type UitsluitingenInventaris } from "@/lib/analysis/uitsluitingen-telling";
import type { FinalSopRecommendation, ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Diagnose } from "./diagnose-types";
import {
  BLOK_C_CAMPAGNES, CATCHES, KAPPA_BOF, KAPPA_TOF, LAMBDA_BOF, LAMBDA_TOF, LF_PRIJZEN, MU_TOF, REMARKETING, SHOP_KAPPA, SHOP_LAMBDA, SHOP_MU,
  blokCMeta, diagnoseContext as ctx, lfBlokCInvoer, lfProductPrijzen,
} from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const strategieen: CampagneStrategie[] = campagneStrategieen(blokCMeta(), [], "2026-11");
const maak = (invoer: FeitenInvoer = lfBlokCInvoer(), extra: Parameters<typeof ctx>[0] = {}) => {
  const blad = bouwFeitenblad(invoer);
  const uitslag = stelDiagnoses(blad, ctx({ strategieen, ...extra }));
  koppelDiagnoses(blad, uitslag);
  return { blad, D: uitslag.diagnoses, vragen: uitslag.klantvragen ?? [] };
};
const { blad, D, vragen } = maak();
const van = (detector: string) => D.filter((d) => d.detector === detector);
const rec = (object: string, handeling: string): FinalSopRecommendation & { bronstap: number } => ({
  bronstap: 13, route: "containment", object, handeling,
  doel: "Minder kosten.", meet_via: "Kosten", voorwaarde: "Niets anders wijzigen.", beslisregel: "Als het niet verbetert, terugdraaien.", risico: "Minder bereik.",
});
const stap = (narrative: string): ParsedStepOutput => ({ stepNumber: 1, stepName: "x", status: "OP SCHEMA", narrative, step_conclusion: "", log_entries: [], findings: [], actions: [] } as ParsedStepOutput);

check("de vorm is consistent (campagnes = account)", blad.inconsistenties.length === 0, blad.inconsistenties.join(" | "));

// ── C1: structuur ────────────────────────────────────────────────────────────

console.log("C1 structuur");
const struct = van("structuur")[0];
const zes = [KAPPA_TOF, KAPPA_BOF, LAMBDA_BOF, SHOP_MU, REMARKETING, SHOP_LAMBDA];
check("C1: een structuurdiagnose, rood (tweede hoofddiagnose naast de meting)", struct?.uitkomst === "rood" && struct.regel === "B-06", `${struct?.uitkomst} ${struct?.label}`);
// Antwoord van de specialist (9 december, punt 2) en 8b: de lat is dertig per campagne per MAAND; zijn zes (minder
// dan dertig sinds 1 juli) staan vooraan als "ver onder de lat", de andere vier zitten er ook onder.
check("C1 (T02, 8b): alle tien campagnes met kosten onder de lat, de zes van de specialist vooraan",
  !!struct && struct.campagnes?.length === 10 && zes.every((n) => struct.campagnes!.slice(0, 6).includes(n)), struct?.campagnes?.join(" | "));
const verDeel = /ver onder de lat \(minder dan dertig over het hele venster\): ([^;]*)/.exec(struct?.toelichting ?? "")?.[1] ?? "";
check("C1 (T02): 'ver onder de lat' noemt precies de zes", zes.every((n) => verDeel.includes(`"${n}"`)) && ![LAMBDA_TOF, MU_TOF, SHOP_KAPPA].some((n) => verDeel.includes(`"${n}"`)), verDeel);
check("C1: de catch-campagnes van een paar cent tellen niet mee", !!struct && CATCHES.every((n) => !struct.campagnes!.includes(n) && !struct.toelichting.includes(n)));
check("C1: een teruggeschroefde campagne telt mee op de kosten over het venster", !!struct && struct.campagnes!.includes(SHOP_LAMBDA));
const vensterFeit = blad.feiten.find((f) => f.basis === BASIS_STRUCTUUR && f.naam === KAPPA_TOF);
check("C1: de conversies over het venster staan op het blad (27,2 over juli t/m november)", !!vensterFeit && Math.abs(vensterFeit.waarde - 27.2) < 0.05 && vensterFeit.periode === "2026-07..2026-11" && struct!.bewijs.includes(vensterFeit.id), JSON.stringify(vensterFeit));
check("C1: venster, lat en grenzen als benoemde constante", DREMPELS.structuurMinConversies === 30 && DREMPELS.structuurVensterMaanden === 5
  && DREMPELS.slimBiedenMinConversiesPerMaand === 30 && DREMPELS.structuurMinCampagnesOnder === 2);
// De lat is per maand (8b): geen campagne haalt dertig per maand (de hoogste 86,9 over vijf maanden).
const perMaandOnder30 = BLOK_C_CAMPAGNES.filter((c) => !CATCHES.includes(c.naam) && c.conv5 / 5 < 30).length;
check("C1 (8b): de lat is per maand: alle tien campagnes met kosten zitten eronder", perMaandOnder30 === 10 && struct!.campagnes!.length === 10, String(perMaandOnder30));
check("C1 (T03): bundel Lambda TOF+BOF (Search, Max. conversies) in de toelichting",
  /"Search Lambda \[TOF Exact Match\]" en "Search Lambda \[BOF Exact Match\] Style Names" \(Search, Max\. conversies\)/.test(struct!.toelichting), struct!.toelichting);
check("C1 (T03): bundel Shopping Kappa + Shopping Lambda (Max. klikken)", /"Shopping \| Kappa" en "Shopping \| Lambda" \(Shopping, Max\. klikken\)/.test(struct!.toelichting));
check("C1: niets te bundelen: Shopping Mu (handmatig, alleen catch ernaast), de remarketing en de Mu-campagnes (elk een eigen strategie)",
  /zonder tweede campagne onder de lat[^;]*"Shopping \| Mu"[^;]*"Remarketing Nu #2"[^;]*"Search Mu \[TOF\] Combined"[^;]*"Search Mu \[BOF\] High Conv\."/.test(struct!.toelichting), struct!.toelichting);
check("C1: handmatige CPC telt mee, met de kanttekening (open vraag 5)", struct!.campagnes!.includes(KAPPA_TOF) && /handmatige CPC is de winst van bundelen overzicht/.test(struct!.toelichting));
const sk = struct!.gevolgen.kandidaatActies;
check("C1: kandidaat-acties zijn bundels (hooguit twee), laag structuur, risico hoog, met voorwaarde",
  sk.length === 2 && sk.every((k) => k.laag === "structuur" && /^Hoog/.test(k.risico) && /^pas na de meetfix/.test(k.wanneer)), sk.map((k) => `${k.object} :: ${k.wanneer}`).join(" | "));
check("C1: de kandidaat is geen verboden actie (samenvoegen met voorwaarde) en de actiepoort zet het risico erbij",
  sk.every((k) => verbodenActie(k.ingreep, { metingRood: true }) === null && keurActie({ handeling: k.ingreep }, { campagnes: strategieen, metingRood: true }).uitkomst === "voorwaarde"));
check("C1: de laag uit de tekst van de kandidaat is ook structuur", sk.every((k) => laagVoorHandeling(k.ingreep, k.object) === "structuur"));
check("C1: verbod samenvoegen zonder voorwaarde", struct!.gevolgen.verboden.includes("geen_samenvoegen_zonder_voorwaarde"));
check("C14 met C1: meting en structuur zijn de twee hoofddiagnoses", hoofddiagnoses(D).join(",") === "meting,structuur", hoofddiagnoses(D).join(","));
check("C14 met C1: 'Tweede hoofddiagnose: versnipperd' in wat speelt", speeltRegels(D, [], 10).some((r) => /^- Tweede hoofddiagnose: versnipperd/.test(r)));
check("C9 met C1: de vraag waarom deze structuur", vragen.some((q) => /verdeeld/.test(q)));
const acties = kiesActies({ aanbevelingen: [], diagnoses: D });
const sRij = acties.rijen.find((r) => r.laag === "structuur");
// Vraag 6 (10 dec 2026): de remarketingopbouw die niets kost, staat nu ook vóór de meetfix in de tabel; de bundel komt
// dus na de meting EN de doelgroepen. Was: "na actie 1 (meting)".
check("C1/C2: de bundel staat in de acties, als laatste, met 'na actie 1 en 2'", !!sRij && acties.rijen.at(-1) === sRij && /^na actie 1 en 2 \(meting, doelgroepen en remarketing\)/.test(sRij.wanneer), acties.rijen.map((r) => `${r.laag}: ${r.wanneer}`).join(" | "));
// Tegenvoorbeelden.
// Twintig keer zoveel: elke campagne boven de dertig per maand.
const genoeg = maak(lfBlokCInvoer({}, { conversieFactor: 20 })).D.find((d) => d.detector === "structuur");
check("C1 tegenvoorbeeld: twintig keer zoveel conversies: groen, geen actie", genoeg?.uitkomst === "groen" && genoeg.gevolgen.kandidaatActies.length === 0, `${genoeg?.uitkomst} ${genoeg?.label}`);
// Twaalf keer zoveel: vier campagnes onder de lat, elk met een eigen type of strategie (of een sterke naast zich):
// meerdere onder de lat, maar geen bundel en geen groot deel: oranje, geen samenvoegactie.
const twaalf = maak(lfBlokCInvoer({}, { conversieFactor: 12 })).D.find((d) => d.detector === "structuur");
check("C1 tegenvoorbeeld: vier onder de lat zonder bundel: oranje, geen actie, geen hoofddiagnose",
  twaalf?.uitkomst === "oranje" && twaalf.gevolgen.kandidaatActies.length === 0 && /zonder bundel/.test(twaalf.label), `${twaalf?.uitkomst} ${twaalf?.label} ${twaalf?.campagnes?.join(" | ")}`);
const zonderStrategie = diagnoseStructuur(blad, { strategieen: null, metingRood: true, piek: false });
check("C1 tegenvoorbeeld: zonder biedstrategieën geen bundels, oranje, geen samenvoegactie",
  zonderStrategie.uitkomst === "oranje" && zonderStrategie.gevolgen.kandidaatActies.length === 0 && /niet geladen/.test(zonderStrategie.toelichting), zonderStrategie.toelichting);
const kort = lfBlokCInvoer();
kort.account = (kort.account as Array<Record<string, unknown>>).filter((r) => String(r.month) >= "2026-08");
kort.campagnes = (kort.campagnes as Array<Record<string, unknown>>).filter((r) => String(r.month) >= "2026-08");
const kortD = maak(kort).D.find((d) => d.detector === "structuur");
check("C1 tegenvoorbeeld: vier maanden data: niet beoordeeld, geen versnippering", kortD?.uitkomst === "niet_beoordeeld", kortD?.uitkomst);
const nieuwInOkt = lfBlokCInvoer();
nieuwInOkt.campagnes = (nieuwInOkt.campagnes as Array<Record<string, unknown>>).filter((r) => !(r.campaign_name === LAMBDA_BOF && String(r.month) < "2026-10"));
nieuwInOkt.account = (lfBlokCInvoer({}, { campagnes: BLOK_C_CAMPAGNES }).account as Array<Record<string, unknown>>).map((r) => {
  if (String(r.month) >= "2026-10") return r;
  const lb = BLOK_C_CAMPAGNES.find((c) => c.naam === LAMBDA_BOF)!;
  return { ...r, cost: Math.round((Number(r.cost) - lb.kosten) * 100) / 100 };
});
const nieuwD = maak({ ...nieuwInOkt, account: (nieuwInOkt.account as Array<Record<string, unknown>>) }).D.find((d) => d.detector === "structuur");
check("C1 tegenvoorbeeld: een campagne die pas in oktober begon, telt niet als versnipperd", !!nieuwD && !(nieuwD.campagnes ?? []).includes(LAMBDA_BOF), nieuwD?.campagnes?.join(" | "));
const pmaxStrat = strategieen.map((s) => (s.naam === SHOP_MU ? { ...s, type: "PERFORMANCE_MAX" } : s));
check("C1 tegenvoorbeeld: Performance Max telt niet mee (geen portfoliostrategie, B-06)", !(diagnoseStructuur(blad, { strategieen: pmaxStrat, metingRood: true, piek: false }).campagnes ?? []).includes(SHOP_MU));
// Review C-b, punt 4: de remarketingcampagne begon in augustus (geen rij voor juli), zoals in het echte account,
// en hoort toch bij de zes. "Kosten in de eerste maand van het venster" liet hem vallen.
check("C1 (punt 4): de vorm heeft geen juli-rij voor de remarketing, en hij telt toch mee (vier van de vijf maanden)",
  !(lfBlokCInvoer().campagnes as Array<Record<string, unknown>>).some((r) => r.campaign_name === REMARKETING && String(r.month) < "2026-08")
  && struct!.campagnes!.includes(REMARKETING) && DREMPELS.structuurMinMaandenMetKosten === 3);
// Review C-b, punt 3: de bundel van de verplichte actie is er een van de specialist (T03), nooit een samenvoeging
// over merken heen met een sterke campagne erin.
const sterkeSearch = [LAMBDA_TOF, MU_TOF];
const merkVan = (naam: string) => /Kappa|Lambda|Mu/.exec(naam)?.[0];
check("C1 (punt 3, T03): de eerste kandidaat is de bundel Lambda TOF+BOF of de Shopping-bundel",
  [`${LAMBDA_TOF} + ${LAMBDA_BOF}`, `${SHOP_KAPPA} + ${SHOP_LAMBDA}`].includes(sk[0]?.object ?? ""), sk.map((k) => k.object).join(" | "));
check("C1 (punt 3): een Search-bundel deelt één merk; Mu TOF in geen bundel",
  sk.every((k) => { const leden = k.object.split(" + "); return !leden[0].startsWith("Search") || leden.every((n) => merkVan(n) === merkVan(leden[0])); })
  && !sk.some((k) => k.object.includes(MU_TOF)) && !/bundelkandidaten[^;]*Search Mu/.test(struct!.toelichting), sk.map((k) => k.object).join(" | "));
void sterkeSearch;
check("C1 (punt 3): bundels met slim bieden vóór handmatige; de handmatige Kappa-bundel staat in de toelichting, niet als actie",
  sk.every((k) => !k.object.includes(KAPPA_TOF)) && /"Search Kappa \[TOF Exact Match\] Top Locations" en "Search Kappa \[BOF Style Exact Match\] Top Locations" \(Search, handmatige CPC\)/.test(struct!.toelichting), struct!.toelichting);
const handStrat = strategieen.map((x) => (x.naam === LAMBDA_TOF || x.naam === LAMBDA_BOF || x.naam === SHOP_KAPPA || x.naam === SHOP_LAMBDA ? { ...x, strategie: "handmatig" as const } : x));
const handK = diagnoseStructuur(blad, { strategieen: handStrat, metingRood: true, piek: false }).gevolgen.kandidaatActies;
check("C1 (punt 3): bij handmatige CPC geen 'onder één portfoliostrategie' (bestaat daar niet)",
  handK.length > 0 && handK.every((k) => !/portfoliostrategie/.test(k.ingreep) && /samenvoegen \(zelfde type, handmatige CPC\)/.test(k.ingreep)), handK.map((k) => k.ingreep).join(" | "));

// ── 8b (bindend): fragmentatie alleen bij MEERDERE campagnes onder de lat ─────
console.log("C1 8b");
{
  // Eén zwakke campagne naast een sterke van hetzelfde merk en dezelfde strategie: C-b maakte daar een bundel
  // ("samenvoegen") van; 8b: bij één campagne onder de lat geen versnippering en geen samenvoegactie.
  const lijst = [
    { naam: KAPPA_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 200, kosten: 7410 },
    { naam: KAPPA_BOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 20, kosten: 5407 },
    { naam: MU_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 300, kosten: 4741 },
  ];
  const r = maak(lfBlokCInvoer({ uitsluitingen: null }, { campagnes: lijst }));
  const s1 = r.D.find((d) => d.detector === "structuur");
  check("8b: één campagne onder de lat naast een sterke van hetzelfde merk: groen, geen bundel, geen samenvoegactie",
    s1?.uitkomst === "groen" && s1.gevolgen.kandidaatActies.length === 0 && /niets te bundelen/.test(s1.label) && !s1.gevolgen.verboden.includes("geen_samenvoegen_zonder_voorwaarde"),
    `${s1?.uitkomst} ${s1?.label}`);
  const k1 = kiesActies({ aanbevelingen: [], diagnoses: r.D });
  check("8b: geen structuuractie in de tabel", !k1.rijen.some((x) => x.laag === "structuur"), k1.rijen.map((x) => x.ingreep).join(" | "));
  check("8b: geen 'Tweede hoofddiagnose: versnipperd'", !hoofddiagnoses(r.D).includes("structuur"));
  // Eén campagne in het hele account, onder de lat: geen versnippering, wel kritisch op slim bieden.
  const alleen = maak(lfBlokCInvoer({ uitsluitingen: null }, { campagnes: [lijst[1]] }));
  const s2 = alleen.D.find((d) => d.detector === "structuur");
  const b2 = alleen.D.find((d) => d.detector === "bieden");
  check("8b: één campagne in het account: structuur groen, bieden oranje met 'niets te bundelen' en zonder 'bundelen (B-06)'",
    s2?.uitkomst === "groen" && b2?.uitkomst === "oranje" && /de enige campagne/.test(b2.label) && /niets te bundelen/.test(b2.toelichting) && !/bundelen, B-06/.test(b2.toelichting),
    `${s2?.uitkomst} | ${b2?.label} | ${b2?.toelichting}`);
  // Meerdere onder de lat, maar zonder bundel (elk een eigen strategie): de biedendiagnose noemt dan ook geen
  // "bundelen" (C-c deed dat bij twee of meer, wat de structuurdiagnose ook zei).
  const r12 = maak(lfBlokCInvoer({}, { conversieFactor: 12 }));
  const b12 = r12.D.find((d) => d.detector === "bieden");
  const s12 = r12.D.find((d) => d.detector === "structuur");
  check("8b consistent: meerdere onder de lat zonder bundel: structuur zonder actie en bieden zonder 'bundelen (B-06)'",
    !!s12 && s12.gevolgen.kandidaatActies.length === 0 && !!b12 && !/bundelen, B-06/.test(b12.toelichting) && /geen bundel met hetzelfde type/.test(b12.toelichting), b12?.toelichting);
  // En met bundels (de vorm zelf) noemt de biedendiagnose het bundelen wel.
  check("8b consistent: met een bundel noemt de biedendiagnose 'bundelen (B-06)'", /bundelen, B-06/.test(van("bieden")[0]?.toelichting ?? ""), van("bieden")[0]?.toelichting);
  // C1 en C6b tellen dezelfde campagnes onder de lat.
  check("8b consistent: structuur en bieden noemen dezelfde campagnes onder de lat",
    JSON.stringify([...(struct?.campagnes ?? [])].sort()) === JSON.stringify([...(van("bieden")[0]?.campagnes ?? [])].sort()));
}

// ── C13: overlap en naam tegen inhoud ────────────────────────────────────────

console.log("C13 overlap");
const ov = van("overlap")[0];
check("C13: oranje, naam tegen inhoud", ov?.uitkomst === "oranje" && /naam tegen inhoud/.test(ov.label), `${ov?.uitkomst} ${ov?.label}`);
const ovFeit = blad.feiten.find((f) => f.basis === BASIS_OVERLAP);
// Search-zoektermkosten 7.260, waarvan 360 op termen in twee campagnes: 5,0%. Shopping telt niet mee.
check("C13: het aandeel staat op het blad, alleen Search", !!ovFeit && Math.abs(ovFeit.waarde - (360 / 7260) * 100) < 0.01 && ov!.bewijs.includes(ovFeit.id), String(ovFeit?.waarde));
check("C13 (T20): TOF tegen BOF bij naam, met de termen en telkens hetzelfde merk",
  /"Search Kappa \[TOF Exact Match\] Top Locations" en "Search Kappa \[BOF Style Exact Match\] Top Locations" \(TOF tegen BOF\): termen als "kappa houston" en "kappa sofa", telkens met het merk "kappa"/.test(ov!.toelichting), ov!.toelichting);
check("C13: ook het tweede paar (Lambda)", /"Search Lambda \[TOF Exact Match\]" en "Search Lambda \[BOF Exact Match\] Style Names" \(TOF tegen BOF\)/.test(ov!.toelichting));
check("C13: onder de vijftien procent een vraag, geen actie", ov!.gevolgen.kandidaatActies.length === 0 && ov!.gevolgen.vragen.some((q) => /bedoelde verschil/.test(q)));
check("C13: verbod op een kannibalisatiebedrag (B-05)", ov!.gevolgen.verboden.includes("geen_kannibalisatiebedrag"));
check("C13: de Shopping-campagnes staan er niet in", !(ov!.campagnes ?? []).some((c) => c.startsWith("Shopping")));
const veelOverlap = lfBlokCInvoer();
veelOverlap.zoektermen = [...(veelOverlap.zoektermen ?? []), { month: "2026-11-01", search_term: "mu recliner", campaign_name: MU_TOF, cost: 1500, conversions: 0, clicks: 5, impressions: 50 }, { month: "2026-11-01", search_term: "mu recliner", campaign_name: KAPPA_TOF, cost: 900, conversions: 0, clicks: 5, impressions: 50 }];
const veel = maak(veelOverlap).D.find((d) => d.detector === "overlap");
const routeer = veel?.gevolgen.kandidaatActies[0];
check("C13: boven de vijftien procent: routeren, in de laag hygiëne", !!routeer && routeer.laag === "hygiene" && /routeren/i.test(routeer.ingreep) && /exacte uitsluiting/.test(routeer.ingreep), veel?.label);
const geenFunnel = lfBlokCInvoer();
geenFunnel.zoektermen = [
  { month: "2026-11-01", search_term: "recliner chair", campaign_name: MU_TOF, cost: 1200, conversions: 0, clicks: 5, impressions: 50 },
  { month: "2026-11-01", search_term: "modern sofa", campaign_name: KAPPA_TOF, cost: 900, conversions: 0, clicks: 5, impressions: 50 },
];
check("C13 tegenvoorbeeld: geen term in twee campagnes: groen, geen vraag", maak(geenFunnel).D.find((d) => d.detector === "overlap")?.uitkomst === "groen");
// Review C-b, punt 8: één gedeelde term van een paar cent is geen naam die niet klopt.
const centen = lfBlokCInvoer();
centen.zoektermen = [...(geenFunnel.zoektermen ?? []),
  { month: "2026-11-01", search_term: "kappa", campaign_name: KAPPA_TOF, cost: 0.05, conversions: 0, clicks: 1, impressions: 5 },
  { month: "2026-11-01", search_term: "kappa", campaign_name: KAPPA_BOF, cost: 0.04, conversions: 0, clicks: 1, impressions: 5 }];
const centenD = maak(centen).D.find((d) => d.detector === "overlap" && d.regel === "B-05");
check("C13 (punt 8) tegenvoorbeeld: één gedeelde term van een paar cent: groen, geen vraag",
  centenD?.uitkomst === "groen" && centenD.gevolgen.vragen.length === 0 && DREMPELS.overlapPaarMinTermen === 2, `${centenD?.uitkomst} ${centenD?.label}`);
const eenSearch: FeitenInvoer = { ...lfBlokCInvoer(), zoektermen: [{ month: "2026-11-01", search_term: "kappa sofa", campaign_name: KAPPA_TOF, cost: 10, conversions: 0, clicks: 1, impressions: 5 }] };
check("C13 tegenvoorbeeld: zoektermen van één Search-campagne: geen diagnose", diagnoseOverlap(bouwFeitenblad(eenSearch), { wanneer: "x" }) === null);
const afgekapt = bouwFeitenblad(lfBlokCInvoer({ afgekapt: { zoekterm: { bron: "ads_search_terms_monthly", geladen: 20000, limiet: null } } }));
check("C13: zoektermen afgekapt: niet beoordeeld", diagnoseOverlap(afgekapt, { wanneer: "x" })?.uitkomst === "niet_beoordeeld");
const oordeel = (d: readonly Diagnose[]) => pasDiagnosepoortToe(stap("De overlap tussen TOF en BOF is groot. De kannibalisatie tussen beide campagnes kost $ 330 per maand. Wat is het verschil?"), d, blad);
const metKan = oordeel(D);
check("C13 poort: 'de kannibalisatie kost $ 330': weg", metKan.rapport.weg.some((w) => w.regel === "kannibalisatiebedrag") && !/kannibalisatie/.test(metKan.stap.narrative) && /Wat is het verschil\?/.test(metKan.stap.narrative), metKan.stap.narrative);
check("C13 poort tegenvoorbeeld: zonder overlapdiagnose blijft de zin (de poort raakt alleen wat een detector draagt)", !oordeel(D.filter((d) => d.detector !== "overlap")).rapport.weg.some((w) => w.regel === "kannibalisatiebedrag"));
check("C13 poort tegenvoorbeeld: ontkend, of als vraag", !kannibalisatieBedrag("Er is geen kannibalisatie die geld kost.") && !kannibalisatieBedrag("Kost de mogelijke kannibalisatie tussen TOF en BOF geld?"));
check("C13 poort: een percentage telt ook", kannibalisatieBedrag("Door kannibalisatie gaat 12% van het budget verloren."));
check("C13: 'Wat we nu bewust niet doen' noemt het", renderKlantFormat({ cijferregels: [], diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad }).includes("Geen bedrag aan \"kannibalisatie\""));

// C13 naam tegen inhoud (R18, review C-b punt 8): remarketing in de naam tegen de lijst, "High Conv." tegen de conversieratio.
const naamVorm = van("overlap").find((d) => d.regel === "R18");
check("C13 (R18): op de vorm maken de namen het waar (remarketing op bezoekerslijsten, High Conv. boven het account)", naamVorm?.uitkomst === "groen", `${naamVorm?.uitkomst} ${naamVorm?.toelichting}`);
const prospectie = lfBlokCInvoer();
prospectie.doelgroepen = [
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "In-market: Home furniture", cost: 450, conversions: 0, clicks: 10, impressions: 1000 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "All visitors (AdWords)", cost: 158, conversions: 0, clicks: 10, impressions: 1000 },
];
const prosD = diagnoseNaamTegenInhoud(bouwFeitenblad(prospectie));
check("C13 (R18): een remarketingcampagne die vooral op in-market draait: oranje, met de vraag, zonder actie",
  prosD?.uitkomst === "oranje" && /"In-market: Home furniture"/.test(prosD.toelichting) && prosD.gevolgen.vragen.some((q) => /heet remarketing/.test(q)) && prosD.gevolgen.kandidaatActies.length === 0, prosD?.toelichting);
const MU_BOF_NAAM = "Search Mu [BOF] High Conv.";
const slechtConv = lfBlokCInvoer();
slechtConv.campagnes = (slechtConv.campagnes as Array<Record<string, unknown>>).map((r) => (r.campaign_name === MU_BOF_NAAM && String(r.month) === "2026-11-01" ? { ...r, clicks: Number(r.clicks) * 4 } : r));
slechtConv.account = (slechtConv.account as Array<Record<string, unknown>>).map((r) => {
  if (String(r.month) !== "2026-11-01") return r;
  const mu = (lfBlokCInvoer().campagnes as Array<Record<string, unknown>>).find((x) => x.campaign_name === MU_BOF_NAAM && String(x.month) === "2026-11-01")!;
  return { ...r, clicks: Number(r.clicks) + Number(mu.clicks) * 3 };
});
const hcD = diagnoseNaamTegenInhoud(bouwFeitenblad(slechtConv));
check("C13 (R18): 'High Conv.' met een conversieratio onder het account: oranje, met een vraag",
  hcD?.uitkomst === "oranje" && !!hcD.campagnes?.includes(MU_BOF_NAAM) && hcD.gevolgen.vragen.some((q) => /High Conv\./.test(q)), hcD?.toelichting);
check("C13 (R18) tegenvoorbeeld: geen naam die iets claimt: geen diagnose",
  diagnoseNaamTegenInhoud(bouwFeitenblad(lfBlokCInvoer({ doelgroepen: [] }, { campagnes: BLOK_C_CAMPAGNES.filter((c) => c.naam !== MU_BOF_NAAM) }))) === null);

// ── C3: remarketing-opbouw ───────────────────────────────────────────────────

console.log("C3 remarketing");
const rm = van("remarketing")[0];
const breed = blad.feiten.find((f) => f.basis === BASIS_DOELGROEP_AANDEEL && f.naam === "All visitors (AdWords)");
check("C3: oranje, te smal, met opbouwen in het label", rm?.uitkomst === "oranje" && /brede lijst/.test(rm.label) && /productkijkers zonder bereik/.test(rm.label) && /opbouwen/.test(rm.label), rm?.label);
check("C3: het aandeel op 'All visitors' (600 van 608) staat op het blad en in het bewijs", !!breed && Math.abs(breed.waarde - (600 / 608) * 100) < 0.01 && rm!.bewijs.includes(breed.id), String(breed?.waarde));
check("C3: productlijsten zonder bereik bij naam", /"Kappa product viewers 30d"/.test(rm!.toelichting) && /"Mu product viewers 30d"/.test(rm!.toelichting));
check("C3: dynamisch en RLSA staan als 'niet in de data' en als vraag, niet als 'er is geen'",
  /staan niet in de data/.test(rm!.toelichting) && /niet te zien/.test(rm!.toelichting) && !/\ber is geen\b/i.test(rm!.toelichting)
  && rm!.gevolgen.vragen.includes(REMARKETING_VRAAG_FEED) && rm!.gevolgen.vragen.includes(REMARKETING_VRAAG_RLSA));
// De vorm heeft geen productprijzen en een rode meting: geen AOV, dus geen "dure producten" (8b). Met de
// productprijzen (gemiddeld 5.000) wel.
check("C3 (8b): zonder AOV geen 'dure producten'", !/dure producten/.test(rm!.toelichting) && rm!.zekerheid === "middel");
const rmDuur = maak(lfBlokCInvoer({ productLabels: lfProductPrijzen(LF_PRIJZEN) })).D.find((d) => d.detector === "remarketing");
// Jury maandrun 12 december 2026, punt 8: het is de gemiddelde PRODUCTPRIJS, geen orderwaarde (een telefoonverkoop was gemiddeld bijna twee keer zo veel).
check("8: geen \"orderwaarde\" voor de productprijs", !/orderwaarde/i.test(rmDuur?.toelichting ?? ""));
check("C3: dure producten (gemiddelde productprijs boven de grens)", /Gemiddelde productprijs .*: dure producten koop je niet na één klik/.test(rmDuur?.toelichting ?? "") && rmDuur?.zekerheid === "hoog", rmDuur?.toelichting);
const rk = rm!.gevolgen.kandidaatActies[0];
// Eigenaar, vraag 6 (10 dec 2026), keuze B: bij een rode meting de lijsten, RLSA op observatie en de feed NU (kost niets,
// stuurt niet); de dynamische uitbreiding met budget NA de meetfix, wel voorbereid. Was: alles "zodra de meting groen is".
const rk2 = rm!.gevolgen.kandidaatActies[1];
check("C3 (T05): een opbouw in de laag doelgroepen: lijsten, dynamisch, RLSA; nu wat niets kost",
  rk?.laag === "doelgroepen" && /dynamisch/.test(rk.ingreep) && /RLSA/.test(rk.ingreep) && /^nu/.test(rk.wanneer), rk?.wanneer);
check("C3 (vraag 6): de uitbreiding met budget wacht op de meetfix", rk2?.laag === "doelgroepen" && /budget/.test(rk2.ingreep) && /^na de meetfix; nu voorbereiden/.test(rk2.wanneer), rk2?.wanneer);
check("C3: verplicht dat afbouwen niet de enige remarketingactie is", rm!.gevolgen.verplicht.includes("remarketing_niet_alleen_afbouwen"));
const metPauze = kiesActies({ aanbevelingen: [rec(REMARKETING, `Pauzeer ${REMARKETING}`), rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%"), rec(MU_TOF, "Herzie de advertentiegroepen")], diagnoses: D });
const pauze = metPauze.rijen.find((r) => /Pauzeer/.test(r.ingreep));
const opbouw = metPauze.rijen.find((r) => r.laag === "doelgroepen" && r.campagne === REMARKETING);
check("C3 (T05): 'Pauzeer de remarketing' staat nooit alleen: de opbouw komt erbij", !!pauze && !!opbouw && metPauze.lot.some((l) => /niet de enige remarketingactie/.test(l)), metPauze.rijen.map((r) => `${r.laag}: ${r.ingreep}`).join(" | "));
check("C3: de opbouw staat vóór de afbouw (doelgroepen vóór bijsturing)", metPauze.rijen.indexOf(opbouw!) < metPauze.rijen.indexOf(pauze!));
const zonderPauze = kiesActies({ aanbevelingen: [rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%"), rec(MU_TOF, "Herzie de advertentiegroepen"), rec(LAMBDA_TOF, "Herzie de advertenties")], diagnoses: D });
// Review C-b, punt 1: het werkwoord achteraan ("Remarketing #2 pauzeren") is ook afbouw, en dekt de opbouw niet af.
check("C3 (punt 1): een afbouw met het werkwoord achteraan is bijsturing, niet doelgroepen",
  ["Remarketing Nu #2 pauzeren", "Remarketing Nu #2 afschalen tot de meting klopt", "Budget van Remarketing Nu #2 verlagen", "Remarketing Nu #2 stoppen"].every((t) => laagVoorHandeling(t, REMARKETING) === "bijsturing" && isAfbouw(t)),
  ["Remarketing Nu #2 pauzeren", "Remarketing Nu #2 afschalen tot de meting klopt", "Budget van Remarketing Nu #2 verlagen"].map((t) => laagVoorHandeling(t, REMARKETING)).join(","));
check("C3 (punt 1) tegenvoorbeeld: een ontkende afbouw is opbouw ('verbreden in plaats van pauzeren')",
  laagVoorHandeling("Remarketing verbreden met productlijsten in plaats van pauzeren", REMARKETING) === "doelgroepen" && bouwtOp("Remarketing verbreden met productlijsten in plaats van pauzeren") && !bouwtOp("Remarketing #2 pauzeren"));
for (const zin of ["Remarketing Nu #2 pauzeren", "Remarketing Nu #2 afschalen tot de meting klopt", "Budget van Remarketing Nu #2 verlagen"]) {
  const k = kiesActies({ aanbevelingen: [rec(REMARKETING, zin), rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%")], diagnoses: D });
  check(`C3 (punt 1, T05): "${zin}" staat nooit alleen: de opbouw komt erbij`,
    k.rijen.some((r) => r.ingreep === zin) && k.rijen.some((r) => r.campagne === REMARKETING && r.laag === "doelgroepen" && /opbouwen/.test(r.ingreep)), k.rijen.map((r) => `${r.laag}: ${r.ingreep}`).join(" | "));
}
// Review C-b, punt 5: de verplichte acties (de opbouw van C3, de structuur bij rood) gaan niet verloren aan het maximum.
const vol = kiesActies({ aanbevelingen: [rec(REMARKETING, `Pauzeer ${REMARKETING}`), rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%"), rec(MU_TOF, "Herzie de advertentiegroepen")], diagnoses: D });
check("C1/C3 (punt 5): bij vijf acties blijven de meting, de afbouw, de opbouw en de structuur; een rij buiten de keten maakt plaats",
  vol.rijen.length <= MAX_ACTIES && vol.rijen.some((r) => r.laag === "structuur") && vol.rijen.some((r) => r.laag === "meting") && vol.rijen.some((r) => /Pauzeer/.test(r.ingreep))
  && vol.rijen.some((r) => r.laag === "doelgroepen" && r.campagne === REMARKETING) && vol.lot.some((l) => /vervangen door de structuur/.test(l)),
  `${vol.rijen.map((r) => `${r.laag}: ${r.ingreep}`).join(" | ")} || ${vol.lot.join(" | ")}`);
check("C3 tegenvoorbeeld: zonder afbouw en met genoeg acties wordt de opbouw niet opgedrongen", !zonderPauze.rijen.some((r) => r.campagne === REMARKETING && r.laag === "doelgroepen"));
const breedGezond = lfBlokCInvoer();
breedGezond.doelgroepen = [
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "All visitors (AdWords)", cost: 300, conversions: 0, clicks: 1, impressions: 10 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "Kappa product viewers 30d", cost: 250, conversions: 0, clicks: 1, impressions: 10 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "Cart abandoners 14d", cost: 58, conversions: 0, clicks: 1, impressions: 10 },
];
const gezond = maak(breedGezond).D.find((d) => d.detector === "remarketing");
check("C3 tegenvoorbeeld: lijsten met bereik: groen, geen opbouwactie, wel de vraag naar de feed", gezond?.uitkomst === "groen" && gezond.gevolgen.kandidaatActies.length === 0 && gezond.gevolgen.vragen.includes(REMARKETING_VRAAG_FEED), gezond?.label);
// Review C-b, punt 7: één kleine productlijst naast lijsten met bereik is een gezonde opzet; videokijkers zijn geen productkijkers.
const gemengdGezond = lfBlokCInvoer();
gemengdGezond.doelgroepen = [
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "All visitors (AdWords)", cost: 400, conversions: 0, clicks: 1, impressions: 10 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "Cart abandoners 14d", cost: 500, conversions: 0, clicks: 1, impressions: 10 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "Kappa product viewers 540d", cost: 30, conversions: 0, clicks: 1, impressions: 10 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "Overig", cost: 70, conversions: 0, clicks: 1, impressions: 10 },
];
const gemengdD = maak(gemengdGezond).D.find((d) => d.detector === "remarketing");
check("C3 (punt 7) tegenvoorbeeld: 40% alle bezoekers, 50% winkelwagen, één productlijst op 3%: groen, geen opbouwactie",
  gemengdD?.uitkomst === "groen" && gemengdD.gevolgen.kandidaatActies.length === 0, `${gemengdD?.uitkomst} ${gemengdD?.label}`);
const video = lfBlokCInvoer();
video.doelgroepen = [
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "All visitors (AdWords)", cost: 960, conversions: 0, clicks: 1, impressions: 10 },
  { month: "2026-11-01", campaign_name: REMARKETING, audience_name: "YouTube video viewers 30d", cost: 40, conversions: 0, clicks: 1, impressions: 10 },
];
const videoD = maak(video).D.find((d) => d.detector === "remarketing");
check("C3 (punt 7): videokijkers zijn geen productkijkers zonder bereik", !!videoD && !/YouTube video viewers/.test(videoD.toelichting) && !/productkijkers zonder bereik/.test(videoD.label), videoD?.toelichting);
const onbekendeDg = bouwFeitenblad(lfBlokCInvoer({ afgekapt: { doelgroep: { bron: "ads_audience_performance_monthly", geladen: 100, limiet: 100 } } }));
check("C3: doelgroepen afgekapt: niet beoordeeld", diagnoseRemarketing(onbekendeDg, { strategieen, metingRood: true, metingGroen: false, wanneer: "x" })?.uitkomst === "niet_beoordeeld");
check("C3 tegenvoorbeeld: geen remarketingcampagne met doelgroepcijfers: geen diagnose", diagnoseRemarketing(bouwFeitenblad(lfBlokCInvoer({ doelgroepen: [] })), { strategieen, metingRood: true, metingGroen: false, wanneer: "x" }) === null);

// ── C4: de inventaris van de uitsluitingen ───────────────────────────────────

console.log("C4 uitsluitingen");
const us = van("uitsluitingen")[0];
const los = blad.feiten.find((f) => f.basis === BASIS_UITSL_LOS);
const koppelingen = blad.feiten.find((f) => f.basis === BASIS_UITSL_KOPPELINGEN);
check("C4 (T07): ~76k los in de actieve campagnes als feit, de lijsten apart", los?.waarde === 76196 && koppelingen?.waarde === 70575 && los!.metriek === "telling", `${los?.waarde} ${koppelingen?.waarde}`);
check("C4: per matchtype", blad.feiten.find((f) => f.basis === basisUitslLosMatch("EXACT"))?.waarde === 48107 && blad.feiten.find((f) => f.basis === basisUitslLosMatch("PHRASE"))?.waarde === 27487 && blad.feiten.find((f) => f.basis === basisUitslLosMatch("BROAD"))?.waarde === 602);
check("C4: lijsten en conflicten (na te kijken) uit de functie", blad.feiten.find((f) => f.basis === BASIS_UITSL_LIJSTEN)?.waarde === 16 && blad.feiten.find((f) => f.basis === BASIS_UITSL_CONFLICT)?.waarde === 8 && /na te kijken/.test(us!.toelichting));
check("C4 (punt 10): de conflicten zijn een ondergrens (volledig geblokkeerde zoekwoorden zijn niet te zien)", /ondergrens: volledig geblokkeerde zoekwoorden/.test(us!.toelichting), us!.toelichting);
check("C4: oranje met 'ordenen in lijsten', nooit rood en nooit hoofddiagnose", us?.uitkomst === "oranje" && /ordenen in lijsten/.test(us.label) && !hoofddiagnoses(D).includes("uitsluitingen"), us?.label);
const uk = us!.gevolgen.kandidaatActies[0];
check("C4: actie 'ordenen in lijsten', laag risico, laag hygiëne", uk?.object === UITSLUITINGEN_OBJECT && uk.laag === "hygiene" && /^Laag/.test(uk.risico) && /ordenen in gedeelde lijsten/.test(uk.ingreep));
check("C4: de actie is geen verboden actie en leest ook als hygiëne", verbodenActie(uk!.ingreep, { metingRood: true }) === null && laagVoorHandeling(uk!.ingreep, uk!.object) === "hygiene");
check("C4: elke verwijzing in de toelichting bestaat", (us!.toelichting.match(/\{([A-Z]+\d+)\}/g) ?? []).every((t) => blad.perId.has(t.slice(1, -1))));
const geenTelling = maak(lfBlokCInvoer({ uitsluitingen: null })).D.find((d) => d.detector === "uitsluitingen");
check("C4 tegenvoorbeeld: niet geteld: niet beoordeeld, nooit 'er zijn geen uitsluitingen'", geenTelling?.uitkomst === "niet_beoordeeld" && !/geen uitsluitingen/.test(geenTelling.label), geenTelling?.label);
const alleenTellingen: UitsluitingenInventaris = { ...lfBlokCInvoer().uitsluitingen!, uniekLos: null, uniekInLijsten: null, lijsten: null, losOokInLijst: null, conflictenNaTeKijken: null, bron: "tellingen" };
const zonder133 = maak(lfBlokCInvoer({ uitsluitingen: alleenTellingen }));
const us133 = zonder133.D.find((d) => d.detector === "uitsluitingen");
check("C4: zonder migratie 133: uniek, lijsten en conflicten onbekend (niet nul), wel de actie",
  !zonder133.blad.feiten.some((f) => f.basis === BASIS_UITSL_LIJSTEN || f.basis === BASIS_UITSL_CONFLICT) && /niet geteld/.test(us133!.toelichting) && us133!.gevolgen.kandidaatActies.length === 1, us133?.toelichting);
const weinigLos: UitsluitingenInventaris = { ...alleenTellingen, rijen: { campaign: { EXACT: 300, PHRASE: 20, BROAD: 5 }, ad_group: { EXACT: 100, PHRASE: 10, BROAD: 0 }, shared_set: { EXACT: 900, PHRASE: 0, BROAD: 0 } } };
const weinigD = diagnoseUitsluitingen(bouwFeitenblad(lfBlokCInvoer({ uitsluitingen: weinigLos })), { wanneer: "x" });
check("C4 tegenvoorbeeld: weinig losse uitsluitingen: groen, geen actie", weinigD.uitkomst === "groen" && weinigD.gevolgen.kandidaatActies.length === 0);
// Review C-b, punt 2: nul gevonden is onbekend, nooit groen ("er zijn geen uitsluitingen" is verboden, T07).
const nul: UitsluitingenInventaris = { ...alleenTellingen, rijen: { campaign: { EXACT: 0, PHRASE: 0, BROAD: 0 }, ad_group: { EXACT: 0, PHRASE: 0, BROAD: 0 }, shared_set: { EXACT: 0, PHRASE: 0, BROAD: 0 } } };
const nulD = diagnoseUitsluitingen(bouwFeitenblad(lfBlokCInvoer({ uitsluitingen: nul })), { wanneer: "x" });
check("C4 (punt 2): nul los en nul in lijsten: niet beoordeeld ('niet er of niet gesynct'), nooit groen",
  nulD.uitkomst === "niet_beoordeeld" && /niet gesynct, is onbekend/.test(nulD.toelichting) && !/^geen uitsluitingen/.test(nulD.label), `${nulD.uitkomst} ${nulD.label}`);
check("C4: losPerMatch telt campagne en advertentiegroep samen", losPerMatch(lfBlokCInvoer().uitsluitingen!).totaal === 76196);
const functieRijen = [
  { soort: "rijen", niveau: "campaign", match_type: "EXACT", aantal: "10" }, { soort: "rijen", niveau: "shared_set", match_type: "PHRASE", aantal: 4 },
  { soort: "rijen", niveau: "onbekend", match_type: "EXACT", aantal: 99 },
  { soort: "uniek_los", niveau: null, match_type: null, aantal: 9 }, { soort: "lijsten", niveau: null, match_type: null, aantal: 2 },
  { soort: "conflict_na_te_kijken", niveau: null, match_type: null, aantal: 1 },
];
const inv = inventarisUitFunctie(functieRijen, 3);
check("C4: de rijen van de functie (migratie 133) worden een inventaris; een onbekend niveau telt niet",
  !!inv && inv.rijen.campaign.EXACT === 10 && inv.rijen.shared_set.PHRASE === 4 && inv.uniekLos === 9 && inv.lijsten === 2 && inv.conflictenNaTeKijken === 1 && losPerMatch(inv).totaal === 10 && inv.bron === "functie");
check("C4: een onleesbaar aantal: geen inventaris", inventarisUitFunctie([{ soort: "rijen", niveau: "campaign", match_type: "EXACT", aantal: "x" }], 1) === null);

// Een nep-Supabase: head-counts per filter, en een rpc die er wel of niet is.
type Filter = Record<string, unknown>;
function nepDb(opts: { rpc: "ok" | "ontbreekt" | "gooit" | "timeout"; telling: (f: Filter) => number; aanroepen?: Filter[] }) {
  const bouwer = () => {
    const f: Filter = {};
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => { f[k] = v; return b; },
      in: (k: string, v: unknown[]) => { f[`${k}[]`] = v; return b; },
      then: (ok: (r: unknown) => unknown) => { opts.aanroepen?.push({ ...f }); return Promise.resolve({ count: opts.telling(f), error: null }).then(ok); },
    };
    return b;
  };
  return {
    from: () => bouwer(),
    rpc: async () => {
      if (opts.rpc === "gooit") throw new Error("rpc niet toegestaan (terugtest)");
      if (opts.rpc === "ontbreekt") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.uitsluitingen_inventaris" } };
      if (opts.rpc === "timeout") return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
      return { data: functieRijen, error: null };
    },
  } as unknown as Parameters<typeof telUitsluitingen>[0];
}
async function telTests(): Promise<void> {
const campagneNamen = Array.from({ length: 120 }, (_, i) => `Campagne ${i + 1}`);
const aanroepen: Filter[] = [];
const per = await telUitsluitingen(nepDb({ rpc: "ontbreekt", telling: (f) => ((f["campaign_name[]"] as string[]) ?? []).length, aanroepen }), "c1", { niveau: "campaign", campagnes: campagneNamen });
check("C4: de telling over een lijst campagnes gaat in blokken en telt op", per.aantal === 120 && aanroepen.length === 3 && aanroepen.every((a) => a.level === "campaign" && a.client_id === "c1"), `${per.aantal} ${aanroepen.length}`);
check("C4: een lege lijst campagnes telt 0 zonder query", (await telUitsluitingen(nepDb({ rpc: "ok", telling: () => 5 }), "c1", { campagnes: [] })).aantal === 0);
const viaFunctie = await laadUitsluitingenInventaris(nepDb({ rpc: "ok", telling: () => 1 }), "c1", ["A", "B", "C"], { functie: true, zoekwoordenVanaf: "2026-08-01" });
check("C4: met de functie: bron functie", viaFunctie.inventaris?.bron === "functie" && viaFunctie.inventaris.lijsten === 2);
const zonderFunctie = await laadUitsluitingenInventaris(nepDb({ rpc: "ontbreekt", telling: (f) => (f.level === "ad_group" && f.match_type === "EXACT" ? 7 : 1) }), "c1", ["A"], { functie: true, zoekwoordenVanaf: "2026-08-01" });
check("C4: zonder migratie 133: de tellingen per niveau en matchtype, de rest null",
  zonderFunctie.inventaris?.bron === "tellingen" && zonderFunctie.inventaris.rijen.ad_group.EXACT === 7 && zonderFunctie.inventaris.lijsten === null && zonderFunctie.inventaris.conflictenNaTeKijken === null);
const gooit = await laadUitsluitingenInventaris(nepDb({ rpc: "gooit", telling: () => 2 }), "c1", ["A"], { functie: true, zoekwoordenVanaf: "2026-08-01" });
check("C4: een rpc die gooit: terug naar de tellingen", gooit.inventaris?.bron === "tellingen" && gooit.inventaris.rijen.campaign.BROAD === 2);
// Review C-b, punt 9: een fout van de functie is te zien, behalve "de functie bestaat niet" (133 niet gedraaid).
check("C4 (punt 9): een rpc die gooit, geeft een functiefout door (de route logt hem)", /gooide/.test(gooit.functieFout ?? ""), String(gooit.functieFout));
check("C4 (punt 9): een ontbrekende functie is stil", zonderFunctie.functieFout === null && functieOntbreekt({ code: "PGRST202" }) && functieOntbreekt({ code: "42883" }) && !functieOntbreekt({ code: "57014", message: "canceling statement due to statement timeout" }));
const timeout = await laadUitsluitingenInventaris(nepDb({ rpc: "timeout", telling: () => 2 }), "c1", ["A"], { functie: true, zoekwoordenVanaf: "2026-08-01" });
check("C4 (punt 9): een timeout van de functie wordt doorgegeven", timeout.inventaris?.bron === "tellingen" && /timeout/.test(timeout.functieFout ?? ""), String(timeout.functieFout));
// Review C-b, punt 2: in een terugtest telt de proxy 0 (de stand is van vandaag, gefilterd op synced_at vóór de
// peildatum). Zonder de terugtestvlag wordt dat een inventaris van nullen; met de vlag geen inventaris en geen query.
const nulAanroepen: Filter[] = [];
const nulDb = nepDb({ rpc: "gooit", telling: () => 0, aanroepen: nulAanroepen });
const zonderVlag = await laadUitsluitingenInventaris(nulDb, "c1", ["A"], { functie: true, zoekwoordenVanaf: "2026-08-01" });
check("C4 (punt 2): een terugtest-achtige database die 0 telt, geeft zonder vlag nullen, en de detector maakt daar 'onbekend' van",
  !!zonderVlag.inventaris && losPerMatch(zonderVlag.inventaris).totaal === 0
  && diagnoseUitsluitingen(bouwFeitenblad(lfBlokCInvoer({ uitsluitingen: zonderVlag.inventaris })), { wanneer: "x" }).uitkomst === "niet_beoordeeld");
nulAanroepen.length = 0;
const metVlag = await laadUitsluitingenInventaris(nulDb, "c1", ["A"], { functie: true, terugtest: true, zoekwoordenVanaf: "2026-08-01" });
check("C4 (punt 2): in een terugtest geen inventaris en geen query", metVlag.inventaris === null && metVlag.fout === null && nulAanroepen.length === 0);
check("C4: geen actieve campagnes: geen inventaris", (await laadUitsluitingenInventaris(nepDb({ rpc: "ok", telling: () => 1 }), "c1", [], { functie: true, zoekwoordenVanaf: "2026-08-01" })).inventaris === null);
}

// ── C7: de gemiddelde productprijs (AOV) en de afgeleide CPA-bandbreedte (8b) ─

console.log("C7 orderwaarde");
// De vorm zelf: een rode meting en geen productprijzen (de productsync kwam leeg terug). De omzet per conversie staat
// als terugval op het blad, maar telt bij een rode meting niet (8b): geen AOV, geen band, niet beoordeeld.
const ow = van("orderwaarde")[0];
check("C7 (8b): rode meting zonder productprijzen: geen AOV en geen band, niet beoordeeld met de reden",
  ow?.uitkomst === "niet_beoordeeld" && /rode meting geen orderwaarde/.test(ow.redenNietBeoordeeld ?? "") && !!blad.feiten.find((f) => f.basis === BASIS_AOV_OMZET)
  && !blad.feiten.some((f) => f.basis === BASIS_AOV_PRODUCTPRIJS), `${ow?.uitkomst} ${ow?.redenNietBeoordeeld}`);
check("C7 (8b): de omzet per conversie is nooit de gemiddelde productprijs", !blad.feiten.some((f) => f.basis === BASIS_AOV_PRODUCTPRIJS && f.waarde === blad.feiten.find((x) => x.basis === BASIS_AOV_OMZET)?.waarde));
check("C7 (8b): de vraag naar orderwaarde en marge blijft", vragen.some((q) => /gemiddelde orderwaarde/.test(q) && /marge/.test(q)), JSON.stringify(vragen));
// Met productprijzen (gemiddeld 5.000): de AOV is de gemiddelde productprijs, niet de omzet per conversie.
const metPrijzen = maak(lfBlokCInvoer({ productLabels: lfProductPrijzen(LF_PRIJZEN) }));
const pAov = metPrijzen.blad.feiten.find((f) => f.basis === BASIS_AOV_PRODUCTPRIJS);
const pAantal = metPrijzen.blad.feiten.find((f) => f.basis === BASIS_AOV_PRODUCTEN);
check("C7 (8b): AOV = het gemiddelde van de productprijzen (5.000 over zes producten), over drie maanden", pAov?.waarde === 5000 && pAantal?.waarde === 6 && pAov.periode === "2026-09..2026-11", `${pAov?.waarde} ${pAantal?.waarde} ${pAov?.periode}`);
const band = (b: typeof blad) => [BASIS_CPA_BAND_ONDER, BASIS_CPA_BAND_BOVEN, BASIS_MARGE_AANNAME, BASIS_MARGE_KLANT].map((x) => b.feiten.find((f) => f.basis === x)?.waarde ?? null);
// Review C-d, punt 6: de bovengrens laat winst over (de helft van de marge op één order), de ondergrens ligt op het
// anker van de specialist (300 bij 5k). Bij 5.000 en 30% marge: 300 tot 750, niet 750 tot 1.500 (break-even).
check("C7 (8b): de band met de aangenomen marge (constanten met reden): 300 tot 750 bij 30%",
  JSON.stringify(band(metPrijzen.blad)) === JSON.stringify([300, 750, 30, null]) && DREMPELS.margeAanname === 0.3 && DREMPELS.cpaBandOnderDeel === 0.2 && DREMPELS.cpaBandBovenDeel === 0.5, JSON.stringify(band(metPrijzen.blad)));
const pOw = metPrijzen.D.find((d) => d.detector === "orderwaarde");
check("C7 (T10): leads in de kolom: 'aannemelijk als de conversie een order is', oranje, de vraag naar leads per order, geen verbod op de band",
  pOw?.uitkomst === "oranje" && /als de conversie een order is/.test(pOw.label) && pOw.gevolgen.vragen.includes(ORDERWAARDE_VRAAG_LEADS) && pOw.zekerheid === "laag" && !pOw.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band"), pOw?.label);
check("C7: de band heet afgeleid, nooit een doel van de klant", /afgeleid, geen doel van de klant/.test(pOw?.toelichting ?? "") && !/te hoog/.test(pOw!.label), pOw?.toelichting);
const pZin = pasDiagnosepoortToe(stap("De CPA van het account is te hoog. Dat is maand op maand gestegen."), metPrijzen.D, metPrijzen.blad);
check("C7 poort: 'de CPA is te hoog' krijgt de productprijs en de band erbij, en 'alleen per order' (leads)",
  /gemiddelde productprijs van (?:US)?\$\s?5\.000,00 en de afgeleide CPA-bandbreedte van (?:US)?\$\s?300,00 tot (?:US)?\$\s?750,00 \(met een aangenomen marge; afgeleid, geen doel\), en alleen per order/.test(pZin.stap.narrative)
  && (pZin.rapport.hersteld ?? []).some((h) => h.regel === "cpa_naast_orderwaarde"), pZin.stap.narrative);
// Een account met alleen orders: een CPA van 300 bij een gemiddelde productprijs van 5.000 ligt binnen (onder) de band.
const orders = (cost: number, over: Partial<FeitenInvoer> = {}): FeitenInvoer => ({
  focusMaand: "2026-11", valuta: "USD",
  account: [{ month: "2026-11-01", cost, conversions: 10, conversions_value: 50000, clicks: 1000, impressions: 10000 }],
  campagnes: [{ month: "2026-11-01", campaign_name: SHOP_KAPPA, campaign_type: "SHOPPING", cost, conversions: 10, conversions_value: 50000, clicks: 1000, impressions: 10000 }],
  productLabels: lfProductPrijzen(LF_PRIJZEN),
  ...over,
});
const oType = { leads: false, orders: true, shopping: true };
const oBlad = bouwFeitenblad(orders(3000));
const GROEN = { metingRood: false, metingGroen: true } as const;
const ROOD = { metingRood: true, metingGroen: false } as const;
const oD = diagnoseOrderwaarde(oBlad, { type: oType, ...GROEN });
check("C7 (8b): een CPA van 300 bij 5.000 (het anker van de specialist): binnen de band, niet erboven, groen, nooit 'te hoog' (verbod)", oD?.uitkomst === "groen" && /binnen de afgeleide CPA-bandbreedte/.test(oD.label) && oD.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band"), `${oD?.uitkomst} ${oD?.label}`);
// Review C-d, punt 6: 1.400 bij 5.000 is 28% van de orderwaarde, bijna de hele marge: niet "binnen".
const break_even = diagnoseOrderwaarde(bouwFeitenblad(orders(14000)), { type: oType, ...GROEN });
check("C7 (punt 6): een CPA van 1.400 bij 5.000 valt niet binnen de band (oranje, geen verbod)", break_even?.uitkomst === "oranje" && !/binnen/.test(break_even.label) && !break_even.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band"), `${break_even?.uitkomst} ${break_even?.label}`);
const goedkoop = diagnoseOrderwaarde(bouwFeitenblad(orders(2000)), { type: oType, ...GROEN });
check("C7 (punt 6): een CPA onder de band (200) heeft een eigen label, en het verbod", goedkoop?.uitkomst === "groen" && /onder de afgeleide CPA-bandbreedte/.test(goedkoop.label) && !/binnen de afgeleide/.test(goedkoop.label) && goedkoop.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band"), goedkoop?.label);
// Review C-d, punt 4: bij een rode meting komt de CPA uit de kapotte kolom Conversies: geen oordeel tegen de band.
const roodBand = diagnoseOrderwaarde(oBlad, { type: oType, ...ROOD });
check("C7 (punt 4): alleen orders, productprijzen, rode meting: geen oordeel tegen de band, geen verbod, 'de CPA volgt de kapotte meting'",
  roodBand?.uitkomst === "oranje" && /kapotte meting/.test(roodBand.label) && !/binnen|niet te hoog/.test(roodBand.label) && !roodBand.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band") && roodBand.zekerheid === "laag", `${roodBand?.uitkomst} ${roodBand?.label}`);
const oKoppel = () => { const b = bouwFeitenblad(orders(3000)); const D2 = [{ id: "D1", ...oD! }]; koppelDiagnoses(b, { diagnoses: D2, periodes: [], wijzigingen: [] }); return { b, D2 }; };
const { b: ob, D2: oDs } = oKoppel();
const teHoog = pasDiagnosepoortToe(stap("De CPA van het account is te hoog. De kosten stegen."), oDs, ob);
check("C7 poort (8b): binnen de band valt 'de CPA is te hoog' weg (cpa_te_hoog_binnen_band)", teHoog.rapport.weg.some((w) => w.regel === "cpa_te_hoog_binnen_band") && !/te hoog/.test(teHoog.stap.narrative) && /De kosten stegen/.test(teHoog.stap.narrative), JSON.stringify(teHoog.rapport.weg));
check("C7 poort (8b) tegenvoorbeeld: een vraag of een ontkenning blijft", !cpaTeHoog("Is de CPA te hoog voor deze marge?") && !cpaTeHoog("De CPA is niet te hoog.") && cpaTeHoog("De kosten per conversie zijn veel te hoog, want de CTR daalde."));
// Review C-d, punt 5: het oordeel moet over de CPA zelf gaan, en over die van het account.
check("C7 poort (punt 5) tegenvoorbeelden: een oorzaak ('te veel budget', 'te hoge biedingen') is geen oordeel over de CPA",
  !cpaTeHoog("De CPA stijgt doordat er te veel budget naar brede zoekwoorden gaat") && !cpaTeHoog("De kosten per conversie lopen op door te hoge biedingen")
  && cpaTeHoog("Een te hoge CPA drukt de marge.") && cpaTeHoog("De CPA van het account ligt duidelijk te hoog."));
const campagneZinnen = ["De CPA stijgt doordat er te veel budget naar brede zoekwoorden gaat.", "De kosten per conversie lopen op door te hoge biedingen.", "De CPA van Kappa BOF is met 2.400 te hoog."];
const campagnePoort = pasDiagnosepoortToe(stap(campagneZinnen.join(" ")), oDs, ob);
check("C7 poort (punt 5): binnen de band blijven die drie zinnen staan (de derde gaat over een campagne, de band over het account)",
  !campagnePoort.rapport.weg.some((w) => w.regel === "cpa_te_hoog_binnen_band") && campagneZinnen.every((z) => campagnePoort.stap.narrative.includes(z.slice(0, 30))), JSON.stringify(campagnePoort.rapport.weg));
const duurD = diagnoseOrderwaarde(bouwFeitenblad(orders(20000)), { type: oType, ...GROEN });
check("C7 tegenvoorbeeld: een CPA van 2.000 boven de band (750): oranje, 'hangt af van de werkelijke marge', geen verbod", duurD?.uitkomst === "oranje" && /werkelijke marge/.test(duurD.label) && !duurD.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band"), duurD?.label);
// De marge van de klant gaat voor de aanname: bij 50% is de band 500 tot 1.250 en ligt 1.000 erbinnen (bij de aanname
// van 30% lag hij erboven).
const margeBlad = bouwFeitenblad(orders(10000, { klantfeiten: [{ id: "m", clientId: "x", sleutel: "bruto", waarde: { soort: "marge", fractie: 0.5 }, bron: "klant", zekerheid: "hoog", geldigVanaf: "2026-01-01", geldigTot: null, toelichting: null }] }));
const margeD = diagnoseOrderwaarde(margeBlad, { type: oType, ...GROEN });
check("C7 (8b): een marge in de klantfeiten gaat voor de aanname (band 500 tot 1.250, CPA 1.000 binnen)",
  JSON.stringify(band(margeBlad)) === JSON.stringify([500, 1250, null, 50]) && margeD?.uitkomst === "groen" && margeD.zekerheid === "hoog", `${JSON.stringify(band(margeBlad))} ${margeD?.uitkomst}`);
// Een doel van de klant gaat altijd voor: geen oordeel op de band, en geen verbod.
const doelD = diagnoseOrderwaarde(bouwFeitenblad(orders(3000, { doelen: { cpa: 250 } })), { type: oType, ...ROOD });
check("C7 (8b): een CPA-doel van de klant gaat voor de band", doelD?.uitkomst === "groen" && /doel van de klant gaat voor/.test(doelD.label) && doelD.gevolgen.verboden.length === 0, doelD?.label);
// Zonder productprijzen: de terugval op omzet per conversie, alleen bij een groene meting, en dat staat erbij.
const zonder = bouwFeitenblad(orders(3000, { productLabels: lfProductPrijzen(LF_PRIJZEN.slice(0, DREMPELS.aovMinProducten - 1)) }));
const terugGroen = diagnoseOrderwaarde(zonder, { type: oType, ...GROEN });
const terugRood = diagnoseOrderwaarde(zonder, { type: oType, ...ROOD });
// Review C-d, punt 3: een meting die niet te beoordelen is (minder dan zes maanden), is niet groen: geen terugval.
const terugOnbekend = diagnoseOrderwaarde(zonder, { type: oType, metingRood: false, metingGroen: false });
check("C7 (punt 3): meting niet beoordeeld en geen productprijzen: geen AOV uit de omzet per conversie (niet beoordeeld)",
  terugOnbekend?.uitkomst === "niet_beoordeeld" && bruikbareAov(zonder, false) === null && bruikbareAov(zonder, true)?.basis === BASIS_AOV_OMZET && !/meting groen is/.test(terugOnbekend.toelichting), `${terugOnbekend?.uitkomst} ${terugOnbekend?.toelichting}`);
// Review C-d, punt 15: de band op de terugval staat onder een eigen basis, niet als de band op de productprijs.
check("C7 (punt 15): de band op de omzet per conversie onder eigen bases ('alleen bij een groene meting'), nooit als de bruikbare band",
  !zonder.feiten.some((f) => f.basis === BASIS_CPA_BAND_ONDER || f.basis === BASIS_CPA_BAND_BOVEN)
  && zonder.feiten.some((f) => f.basis === BASIS_CPA_BAND_ONDER_TERUGVAL) && zonder.feiten.some((f) => f.basis === BASIS_CPA_BAND_BOVEN_TERUGVAL)
  && !blad.feiten.some((f) => f.basis === BASIS_CPA_BAND_ONDER || f.basis === BASIS_CPA_BAND_BOVEN)
  && /afgeleide CPA-bandbreedte/.test(terugGroen?.toelichting ?? ""), terugGroen?.toelichting);
check("C7 (8b): minder dan vijf producten met een prijs: geen productprijs; terugval op omzet per conversie bij een groene meting, met de reden",
  !zonder.feiten.some((f) => f.basis === BASIS_AOV_PRODUCTPRIJS) && zonder.feiten.find((f) => f.basis === BASIS_AOV_OMZET)?.waarde === 5000
  && /Geen productprijzen: als terugval de omzet per conversie/.test(terugGroen?.toelichting ?? "") && /alleen bruikbaar omdat de meting groen is/.test(terugGroen?.toelichting ?? ""), terugGroen?.toelichting);
check("C7 (8b): dezelfde terugval bij een rode meting: niet beoordeeld", terugRood?.uitkomst === "niet_beoordeeld");
const oudOfGratis = bouwFeitenblad(orders(3000, { productLabels: [...lfProductPrijzen([9000, 9000, 9000], { maand: "2026-07" }), ...lfProductPrijzen([9000, 9000, 9000], { kosten: 0 }), ...lfProductPrijzen(LF_PRIJZEN)] }));
check("C7 (8b): producten buiten de drie maanden of zonder kosten tellen niet", oudOfGratis.feiten.find((f) => f.basis === BASIS_AOV_PRODUCTPRIJS)?.waarde === 5000);
check("C7 tegenvoorbeeld: een leadaccount zonder orders en zonder producten: geen diagnose",
  diagnoseOrderwaarde(bouwFeitenblad({ ...orders(3000), productLabels: [], account: orders(3000).account.map((r) => ({ ...r, conversions_value: 0 })), campagnes: orders(3000).campagnes.map((r) => ({ ...r, conversions_value: 0 })) }), { type: { leads: true, orders: false, shopping: false }, ...ROOD }) === null);
const lader = readFileSync("lib/analysis/maand-v3/bronnen-laden.ts", "utf8");
check("C7 (8b): de route laadt het product-id en de prijs bij de productrijen (laadProductLabels)", /google_ads_product_performance"\)\.select\("[^"]*\bproduct_item_id\b[^"]*\bmc_price\b/.test(lader));
check("C7 poort tegenvoorbeeld: een oordeel dat de orderwaarde al noemt, blijft", !cpaOordeelZonderOrderwaarde("De CPA van 434 is laag naast een orderwaarde van 5.100."));
check("C7 poort tegenvoorbeeld: geen oordeel ('de CPA daalde')", !cpaOordeelZonderOrderwaarde("De CPA daalde 12% maand op maand."));
const zonderOw = pasDiagnosepoortToe(stap("De CPA van het account is te hoog."), metPrijzen.D.filter((d) => d.detector !== "orderwaarde"), metPrijzen.blad);
check("C7 poort tegenvoorbeeld: zonder orderwaardediagnose geen aanvulling", !(zonderOw.rapport.hersteld ?? []).some((h) => h.regel === "cpa_naast_orderwaarde"));

// ── Samen: het format ────────────────────────────────────────────────────────

console.log("format");
const md = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad, vasteVragen: vragen });
// Ronde 3: de bijlage noemt de diagnose met haar nummer, niet met de regelcode (bureautaal).
check("format: de nieuwe diagnoses staan in de bijlage", ["B-06", "R13", "R7"].every((r) => { const d = D.find((x) => x.regel === r); return !!d && md.includes(`| ${d.id} |`) && !md.includes(`| ${r} |`); }) && md.includes(NIET_DOEN_KOP));
check("format: elke verwijzing in de bijlage is ingevuld", !/\{[A-Z]+\d+\}/.test(md.slice(md.indexOf("## Bijlage: diagnoses"))), (md.match(/\{[A-Z]+\d+\}/g) ?? []).join(","));
check("format: de uitsluitingen (bijzaak) komen in wat speelt na de rest", (() => { const s = speeltRegels(D, [], 20); const i = s.findIndex((r) => /uitsluitingen/i.test(r)); return i < 0 || i === s.length - 1; })());

telTests().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e: unknown) => { console.error(e); process.exit(1); });
