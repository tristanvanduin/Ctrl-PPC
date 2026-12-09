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
//   C7   de orderwaarde als feit en de CPA ertegen, alleen per order; 300 bij 5k is niet "te hoog"
//
// Zonder blok C-b faalt elk blok hieronder: er was geen structuur-, overlap-, remarketing-, uitsluitingen-
// of orderwaardediagnose, "Pauzeer de remarketing" dekte de opbouw af, en de poort liet "de CPA is te hoog"
// zonder orderwaarde en "de kannibalisatie kost $ 330" staan.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { diagnoseNaamTegenInhoud, diagnoseOrderwaarde, diagnoseOverlap, diagnoseRemarketing, diagnoseStructuur, diagnoseUitsluitingen, ORDERWAARDE_VRAAG_LEADS, REMARKETING_VRAAG_FEED, REMARKETING_VRAAG_RLSA, UITSLUITINGEN_OBJECT } from "./detectoren-blok-c";
import { BASIS_CPA_ORDERWAARDE, BASIS_DOELGROEP_AANDEEL, BASIS_ORDERWAARDE, BASIS_ORDERWAARDE_ONDERGRENS, BASIS_OVERLAP, BASIS_STRUCTUUR, BASIS_UITSL_CONFLICT, BASIS_UITSL_KOPPELINGEN, BASIS_UITSL_LIJSTEN, BASIS_UITSL_LOS, basisUitslLosMatch } from "./diagnose-feiten";
import { DREMPELS } from "./drempels";
import { bouwtOp, hoofddiagnoses, kiesActies, MAX_ACTIES, NIET_DOEN_KOP, renderKlantFormat, speeltRegels } from "./format";
import { cpaOordeelZonderOrderwaarde, kannibalisatieBedrag, pasDiagnosepoortToe } from "./diagnosepoort";
import { isAfbouw, laagVoorHandeling } from "./actielagen";
import { campagneStrategieen, keurActie, verbodenActie, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import { functieOntbreekt, inventarisUitFunctie, laadUitsluitingenInventaris, losPerMatch, telUitsluitingen, type UitsluitingenInventaris } from "@/lib/analysis/uitsluitingen-telling";
import type { FinalSopRecommendation, ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Diagnose } from "./diagnose-types";
import {
  BLOK_C_CAMPAGNES, CATCHES, KAPPA_BOF, KAPPA_TOF, LAMBDA_BOF, LAMBDA_TOF, MU_TOF, REMARKETING, SHOP_KAPPA, SHOP_LAMBDA, SHOP_MU,
  blokCMeta, diagnoseContext as ctx, lfBlokCInvoer,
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
check("C1 (T02): precies de zes campagnes onder de dertig over vijf maanden, bij naam",
  !!struct && struct.campagnes?.length === 6 && zes.every((n) => struct.campagnes!.includes(n)), struct?.campagnes?.join(" | "));
check("C1: de catch-campagnes van een paar cent tellen niet mee", !!struct && CATCHES.every((n) => !struct.campagnes!.includes(n) && !struct.toelichting.includes(n)));
check("C1: een teruggeschroefde campagne telt mee op de kosten over het venster", !!struct && struct.campagnes!.includes(SHOP_LAMBDA));
const vensterFeit = blad.feiten.find((f) => f.basis === BASIS_STRUCTUUR && f.naam === KAPPA_TOF);
check("C1: de conversies over het venster staan op het blad (27,2 over juli t/m november)", !!vensterFeit && Math.abs(vensterFeit.waarde - 27.2) < 0.05 && vensterFeit.periode === "2026-07..2026-11" && struct!.bewijs.includes(vensterFeit.id), JSON.stringify(vensterFeit));
check("C1: venster en grens als benoemde constante", DREMPELS.structuurMinConversies === 30 && DREMPELS.structuurVensterMaanden === 5);
// B-06 aangepast: geen campagne haalt dertig per maand (de hoogste 86,9 over vijf maanden), dus de maandgrens
// vlagde ze allemaal; de nieuwe grens alleen de zes.
const perMaandOnder30 = BLOK_C_CAMPAGNES.filter((c) => !CATCHES.includes(c.naam) && c.conv5 / 5 < 30).length;
check("C1 (B-06): de maandgrens vlagde alle tien campagnes met kosten, de vijf-maandengrens zes", perMaandOnder30 === 10 && struct!.campagnes!.length === 6, String(perMaandOnder30));
check("C1: LAMBDA_TOF (46,2), MU_TOF (71,9) en SHOP_KAPPA (86,9) niet versnipperd", ![LAMBDA_TOF, MU_TOF, SHOP_KAPPA].some((n) => struct!.campagnes!.includes(n)));
check("C1 (T03): bundel Lambda TOF+BOF (Search, Max. conversies) in de toelichting",
  /"Search Lambda \[BOF Exact Match\] Style Names" en "Search Lambda \[TOF Exact Match\]" \(Search, Max\. conversies\)/.test(struct!.toelichting), struct!.toelichting);
check("C1 (T03): bundel Shopping Lambda + Shopping Kappa (Max. klikken)", /"Shopping \| Lambda" en "Shopping \| Kappa" \(Shopping, Max\. klikken\)/.test(struct!.toelichting));
check("C1: zonder bundelpartner: Shopping Mu (handmatig, alleen catch ernaast) en de remarketing", /zonder bundelpartner[^;]*"Shopping \| Mu"[^;]*"Remarketing Nu"/.test(struct!.toelichting));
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
check("C1/C2: de bundel staat in de acties, als laatste, met 'na actie 1'", !!sRij && acties.rijen.at(-1) === sRij && /^na actie 1 \(meting\)/.test(sRij.wanneer), acties.rijen.map((r) => `${r.laag}: ${r.wanneer}`).join(" | "));
// Tegenvoorbeelden.
const genoeg = maak(lfBlokCInvoer({}, { conversieFactor: 4 })).D.find((d) => d.detector === "structuur");
check("C1 tegenvoorbeeld: vier keer zoveel conversies: groen, geen actie", genoeg?.uitkomst === "groen" && genoeg.gevolgen.kandidaatActies.length === 0, `${genoeg?.uitkomst} ${genoeg?.label}`);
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
  [`${LAMBDA_BOF} + ${LAMBDA_TOF}`, `${SHOP_LAMBDA} + ${SHOP_KAPPA}`].includes(sk[0]?.object ?? ""), sk.map((k) => k.object).join(" | "));
check("C1 (punt 3): geen Search-bundel met een sterke campagne van een ander merk; Mu TOF nergens",
  sk.every((k) => { const leden = k.object.split(" + "); const zwak = leden.filter((n) => !sterkeSearch.includes(n)); return leden.filter((n) => sterkeSearch.includes(n)).every((n) => zwak.some((z) => merkVan(z) === merkVan(n))); })
  && !sk.some((k) => k.object.includes(MU_TOF)) && !struct!.toelichting.includes(MU_TOF), sk.map((k) => k.object).join(" | "));
check("C1 (punt 3): bundels met slim bieden vóór handmatige; de handmatige Kappa-bundel staat in de toelichting, niet als actie",
  sk.every((k) => !k.object.includes(KAPPA_TOF)) && /"Search Kappa \[TOF Exact Match\] Top Locations" en "Search Kappa \[BOF Style Exact Match\] Top Locations" \(Search, handmatige CPC\)/.test(struct!.toelichting), struct!.toelichting);
const handStrat = strategieen.map((x) => (x.naam === LAMBDA_TOF || x.naam === LAMBDA_BOF || x.naam === SHOP_KAPPA || x.naam === SHOP_LAMBDA ? { ...x, strategie: "handmatig" as const } : x));
const handK = diagnoseStructuur(blad, { strategieen: handStrat, metingRood: true, piek: false }).gevolgen.kandidaatActies;
check("C1 (punt 3): bij handmatige CPC geen 'onder één portfoliostrategie' (bestaat daar niet)",
  handK.length > 0 && handK.every((k) => !/portfoliostrategie/.test(k.ingreep) && /samenvoegen \(zelfde type, handmatige CPC\)/.test(k.ingreep)), handK.map((k) => k.ingreep).join(" | "));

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
check("C3: dure producten (geschatte orderwaarde boven de grens)", /dure producten koop je niet na één klik/.test(rm!.toelichting) && rm!.zekerheid === "hoog");
const rk = rm!.gevolgen.kandidaatActies[0];
check("C3 (T05): een opbouw in de laag doelgroepen: breder, dynamisch, RLSA; na de meetfix",
  rk?.laag === "doelgroepen" && /dynamisch/.test(rk.ingreep) && /RLSA/.test(rk.ingreep) && /^zodra de meting groen is/.test(rk.wanneer), rk?.wanneer);
check("C3: verplicht dat afbouwen niet de enige remarketingactie is", rm!.gevolgen.verplicht.includes("remarketing_niet_alleen_afbouwen"));
const metPauze = kiesActies({ aanbevelingen: [rec(REMARKETING, "Pauzeer Remarketing Nu"), rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%"), rec(MU_TOF, "Herzie de advertentiegroepen")], diagnoses: D });
const pauze = metPauze.rijen.find((r) => /Pauzeer/.test(r.ingreep));
const opbouw = metPauze.rijen.find((r) => r.laag === "doelgroepen" && r.campagne === REMARKETING);
check("C3 (T05): 'Pauzeer de remarketing' staat nooit alleen: de opbouw komt erbij", !!pauze && !!opbouw && metPauze.lot.some((l) => /niet de enige remarketingactie/.test(l)), metPauze.rijen.map((r) => `${r.laag}: ${r.ingreep}`).join(" | "));
check("C3: de opbouw staat vóór de afbouw (doelgroepen vóór bijsturing)", metPauze.rijen.indexOf(opbouw!) < metPauze.rijen.indexOf(pauze!));
const zonderPauze = kiesActies({ aanbevelingen: [rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%"), rec(MU_TOF, "Herzie de advertentiegroepen"), rec(LAMBDA_TOF, "Herzie de advertenties")], diagnoses: D });
// Review C-b, punt 1: het werkwoord achteraan ("Remarketing #2 pauzeren") is ook afbouw, en dekt de opbouw niet af.
check("C3 (punt 1): een afbouw met het werkwoord achteraan is bijsturing, niet doelgroepen",
  ["Remarketing #2 pauzeren", "Remarketing Nu afschalen tot de meting klopt", "Budget van Remarketing Nu verlagen", "Remarketing Nu stoppen"].every((t) => laagVoorHandeling(t, REMARKETING) === "bijsturing" && isAfbouw(t)),
  ["Remarketing #2 pauzeren", "Remarketing Nu afschalen tot de meting klopt", "Budget van Remarketing Nu verlagen"].map((t) => laagVoorHandeling(t, REMARKETING)).join(","));
check("C3 (punt 1) tegenvoorbeeld: een ontkende afbouw is opbouw ('verbreden in plaats van pauzeren')",
  laagVoorHandeling("Remarketing verbreden met productlijsten in plaats van pauzeren", REMARKETING) === "doelgroepen" && bouwtOp("Remarketing verbreden met productlijsten in plaats van pauzeren") && !bouwtOp("Remarketing #2 pauzeren"));
for (const zin of ["Remarketing Nu pauzeren", "Remarketing Nu afschalen tot de meting klopt", "Budget van Remarketing Nu verlagen"]) {
  const k = kiesActies({ aanbevelingen: [rec(REMARKETING, zin), rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%")], diagnoses: D });
  check(`C3 (punt 1, T05): "${zin}" staat nooit alleen: de opbouw komt erbij`,
    k.rijen.some((r) => r.ingreep === zin) && k.rijen.some((r) => r.campagne === REMARKETING && r.laag === "doelgroepen" && /opbouwen/.test(r.ingreep)), k.rijen.map((r) => `${r.laag}: ${r.ingreep}`).join(" | "));
}
// Review C-b, punt 5: de verplichte acties (de opbouw van C3, de structuur bij rood) gaan niet verloren aan het maximum.
const vol = kiesActies({ aanbevelingen: [rec(REMARKETING, "Pauzeer Remarketing Nu"), rec(KAPPA_TOF, "Verlaag het bod op mobiel met 10%"), rec(MU_TOF, "Herzie de advertentiegroepen")], diagnoses: D });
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
check("C3: doelgroepen afgekapt: niet beoordeeld", diagnoseRemarketing(onbekendeDg, { strategieen, metingRood: true, wanneer: "x" })?.uitkomst === "niet_beoordeeld");
check("C3 tegenvoorbeeld: geen remarketingcampagne met doelgroepcijfers: geen diagnose", diagnoseRemarketing(bouwFeitenblad(lfBlokCInvoer({ doelgroepen: [] })), { strategieen, metingRood: true, wanneer: "x" }) === null);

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

// ── C7: orderwaarde en de CPA ertegen ────────────────────────────────────────

console.log("C7 orderwaarde");
const ow = van("orderwaarde")[0];
const aov = blad.feiten.find((f) => f.basis === BASIS_ORDERWAARDE_ONDERGRENS);
// Orderrijen per conversie: 5.200, 4.800, 5.000, 1.350, 9.300, 6.100: de mediaan is 5.100. De vorm telt ook
// leads (30 van 20 per stuk): dan is het een ONDERGRENS, en geen CPA-als-deel (review C-b, punt 6).
check("C7: de geschatte orderwaarde is de mediaan van de orderrijen, als ondergrens bij leads", aov?.waarde === 5100 && aov.periode === "2026-09..2026-11" && !blad.feiten.some((f) => f.basis === BASIS_ORDERWAARDE), `${aov?.waarde} ${aov?.periode}`);
check("C7 (punt 6): bij leads geen CPA-als-deel op het blad", !blad.feiten.some((f) => f.basis === BASIS_CPA_ORDERWAARDE));
check("C7 (punt 6): de toelichting noemt de ondergrens", /ondergrens: rijen met leads drukken de schatting/.test(van("orderwaarde")[0]?.toelichting ?? ""), van("orderwaarde")[0]?.toelichting);
check("C7 (T10): leads in de kolom: 'aannemelijk als de conversie een order is', oranje, de vraag naar leads per order",
  ow?.uitkomst === "oranje" && /als de conversie een order is/.test(ow.label) && ow.gevolgen.vragen.includes(ORDERWAARDE_VRAAG_LEADS) && ow.zekerheid === "laag", ow?.label);
check("C7: nooit een doel en nooit 'te hoog' in de toelichting", !/\bdoel\b/i.test(ow!.label) && !/te hoog/.test(ow!.label));
// Een account met alleen orders: een CPA van 300 bij een orderwaarde van 5.000 is aannemelijk, niet "te hoog".
const orders: FeitenInvoer = {
  focusMaand: "2026-11", valuta: "USD",
  account: [{ month: "2026-11-01", cost: 3000, conversions: 10, conversions_value: 50000, clicks: 1000, impressions: 10000 }],
  campagnes: [{ month: "2026-11-01", campaign_name: "Shopping Omega", campaign_type: "SHOPPING", cost: 3000, conversions: 10, conversions_value: 50000, clicks: 1000, impressions: 10000 }],
  zoekwoorden: [4800, 5000, 5000, 5200, 5100].map((w, i) => ({ month: "2026-11-01", match_type: "EXACT", keyword_text: `omega ${i}`, cost: 300, conversions: 1, conversions_value: w, clicks: 10, impressions: 100 })),
};
const oBlad = bouwFeitenblad(orders);
const oType = { leads: false, orders: true, shopping: true };
const oD = diagnoseOrderwaarde(oBlad, oType);
const oDeel = oBlad.feiten.find((f) => f.basis === BASIS_CPA_ORDERWAARDE);
check("C7: een CPA van 300 bij een orderwaarde van 5.000 (6%): groen, aannemelijk", oD?.uitkomst === "groen" && /aannemelijk/.test(oD.label) && Math.abs((oDeel?.waarde ?? 0) - 6) < 0.01, `${oD?.uitkomst} ${oDeel?.waarde}`);
const duur: FeitenInvoer = { ...orders, account: [{ ...orders.account[0], cost: 15000 }], campagnes: [{ ...orders.campagnes[0], cost: 15000 }] };
const duurD = diagnoseOrderwaarde(bouwFeitenblad(duur), oType);
check("C7 tegenvoorbeeld: een CPA van 1.500 bij 5.000 (30%): oranje, 'hangt af van de marge', niet 'te hoog'", duurD?.uitkomst === "oranje" && /marge/.test(duurD.label) && !/te hoog/.test(duurD.label.replace(/'te hoog'/, "")), duurD?.label);
const weinigOrders: FeitenInvoer = { ...orders, zoekwoorden: (orders.zoekwoorden ?? []).slice(0, DREMPELS.orderwaardeMinRijen - 1) };
check("C7 tegenvoorbeeld: minder dan vijf orderrijen: geen schatting, niet beoordeeld", diagnoseOrderwaarde(bouwFeitenblad(weinigOrders), oType)?.uitkomst === "niet_beoordeeld");
check("C7 tegenvoorbeeld: een leadaccount zonder orders: geen diagnose", diagnoseOrderwaarde(bouwFeitenblad(weinigOrders), { leads: true, orders: false, shopping: false }) === null);
// De poort: een CPA-oordeel zonder orderwaarde krijgt de orderwaarde erachter.
const cpaZin = pasDiagnosepoortToe(stap("De CPA van het account is te hoog. Dat is maand op maand gestegen."), D, blad);
check("C7 poort: 'de CPA is te hoog' krijgt de geschatte orderwaarde erbij, en 'alleen per order' (leads)",
  /geschatte orderwaarde van minstens (?:US)?\$\s?5\.100,00, en alleen per order/.test(cpaZin.stap.narrative) && (cpaZin.rapport.hersteld ?? []).some((h) => h.regel === "cpa_naast_orderwaarde"), cpaZin.stap.narrative);
// Review C-b, punt 6: gemengde rijen zoals in het echte account (een order en leads in dezelfde zoekwoordrij) drukken
// de mediaan; dan is het een ondergrens, nooit "de" orderwaarde, en geen CPA-oordeel.
const gemengdeRijen: FeitenInvoer = {
  ...orders,
  zoekwoorden: [
    ...[[1, 5000, 9], [1, 4800, 6], [2, 10000, 8], [1, 5200, 8], [1, 6000, 4]].map(([o, w, l], i) => ({ month: "2026-11-01", match_type: "PHRASE", keyword_text: `gemengd ${i}`, cost: 400, conversions: o + l, conversions_value: w + l * 20, clicks: 20, impressions: 200 })),
    ...[0, 1, 2].map((i) => ({ month: "2026-11-01", match_type: "EXACT", keyword_text: `lead ${i}`, cost: 200, conversions: 20, conversions_value: 400, clicks: 20, impressions: 200 })),
  ],
};
const gBlad = bouwFeitenblad(gemengdeRijen);
const gAov = gBlad.feiten.find((f) => f.basis === BASIS_ORDERWAARDE_ONDERGRENS);
const gD = diagnoseOrderwaarde(gBlad, { leads: false, orders: true, shopping: true });
check("C7 (punt 6): gemengde rijen: een ondergrens onder de echte orderwaarde, geen CPA-als-deel, oranje met de vraag naar leads",
  !!gAov && gAov.waarde < 5000 && !gBlad.feiten.some((f) => f.basis === BASIS_ORDERWAARDE || f.basis === BASIS_CPA_ORDERWAARDE)
  && gD?.uitkomst === "oranje" && /ondergrens/.test(gD.toelichting) && gD.gevolgen.vragen.includes(ORDERWAARDE_VRAAG_LEADS), `${gAov?.waarde} ${gD?.uitkomst}`);
// Review C-b, punt 6: een winkel met een lage orderwaarde en vijf uitschieters boven 500: de orderrijen dragen niet het
// grootste deel van de waarde, dus geen schatting en nooit "aannemelijk" (groen).
const goedkoop: FeitenInvoer = {
  ...orders,
  zoekwoorden: [
    ...Array.from({ length: 40 }, (_, i) => ({ month: "2026-11-01", match_type: "EXACT", keyword_text: `klein ${i}`, cost: 50, conversions: 10, conversions_value: 600, clicks: 50, impressions: 500 })),
    ...[600, 700, 800, 900, 1000].map((w, i) => ({ month: "2026-11-01", match_type: "EXACT", keyword_text: `uitschieter ${i}`, cost: 50, conversions: 1, conversions_value: w, clicks: 5, impressions: 50 })),
  ],
};
const goedkoopBlad = bouwFeitenblad(goedkoop);
check("C7 (punt 6) tegenvoorbeeld: vijf uitschieters in een goedkope winkel: geen schatting, niet beoordeeld (niet groen)",
  !goedkoopBlad.feiten.some((f) => f.basis === BASIS_ORDERWAARDE || f.basis === BASIS_ORDERWAARDE_ONDERGRENS) && diagnoseOrderwaarde(goedkoopBlad, oType)?.uitkomst === "niet_beoordeeld");
check("C7 poort tegenvoorbeeld: een oordeel dat de orderwaarde al noemt, blijft", !cpaOordeelZonderOrderwaarde("De CPA van 434 is laag naast een orderwaarde van 5.100."));
check("C7 poort tegenvoorbeeld: geen oordeel ('de CPA daalde')", !cpaOordeelZonderOrderwaarde("De CPA daalde 12% maand op maand."));
const zonderOw = pasDiagnosepoortToe(stap("De CPA van het account is te hoog."), D.filter((d) => d.detector !== "orderwaarde"), blad);
check("C7 poort tegenvoorbeeld: zonder orderwaardediagnose geen aanvulling", !(zonderOw.rapport.hersteld ?? []).some((h) => h.regel === "cpa_naast_orderwaarde"));

// ── Samen: het format ────────────────────────────────────────────────────────

console.log("format");
const md = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad, vasteVragen: vragen });
check("format: de nieuwe diagnoses staan in de bijlage", ["B-06", "R13", "R7"].every((r) => md.includes(`| ${r} |`)) && md.includes(NIET_DOEN_KOP));
check("format: elke verwijzing in de bijlage is ingevuld", !/\{[A-Z]+\d+\}/.test(md.slice(md.indexOf("## Bijlage: diagnoses"))), (md.match(/\{[A-Z]+\d+\}/g) ?? []).join(","));
check("format: de uitsluitingen (bijzaak) komen in wat speelt na de rest", (() => { const s = speeltRegels(D, [], 20); const i = s.findIndex((r) => /uitsluitingen/i.test(r)); return i < 0 || i === s.length - 1; })());

telTests().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e: unknown) => { console.error(e); process.exit(1); });
