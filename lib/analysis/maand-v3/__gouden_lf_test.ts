// Test: het toetsbestand van de gouden standaard (blok C17), T01 tot en met T22, op de deterministische lagen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__gouden_lf_test.ts
//
// Een specialist schreef op 8 december 2026 een gouden standaard voor een echt account: een meubelwebshop met
// dure producten (orderwaarde rond 5k), dollars, vijftien actieve campagnes, een kapotte meting en een
// versnipperde structuur. Hoofdstuk 5 van de lessen zet daar 22 vaste toetsen op ("moet erin", "mag niet").
// Hier staan ze op de vorm van dat account (__lf_vorm.ts: geanonimiseerd, merken Kappa, Lambda en Mu), zonder
// model: op het feitenblad, de diagnoses, de actiepoort, de diagnosepoort en het format. Wat alleen een jury
// of de specialist kan beoordelen, staat in JURY met de reden; zo valt het niet stil weg.
//
// T07 is aangepast na de hertelling van 9 december (overzicht, hoofdstuk 3): de ~76k van de specialist zijn de
// LOSSE uitsluitingen in de actieve campagnes; de gedeelde lijsten komen daar apart bij.
//
// Geen klantnamen, geen accountnummer. De eindtoets-accounts (lib/eval/echte-testset.ts) komen hier niet in.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { conversieactiesUitRijen, FEEDVRAAG_ATTRIBUTEN, FEEDVRAAG_BUITEN, vraagOverstapHaalbaar, vraagSlimHaalbaar } from "./detectoren-blok-c-data";
import { BASIS_AOV_PRODUCTPRIJS, BASIS_UITSL_KOPPELINGEN, BASIS_UITSL_LOS, basisUitslLosMatch } from "./diagnose-feiten";
import { UITSLUITINGEN_OBJECT, ORDERWAARDE_VRAAG_LEADS } from "./detectoren-blok-c";
import { hoofddiagnoses, kiesActies, NIET_DOEN_KOP, nietDoenRegels, renderKlantFormat, speeltRegels, HOOFD_DETECTOREN } from "./format";
import { pasDiagnosepoortToe } from "./diagnosepoort";
import { feitregelsVoorStap, renderFeit, vulVerwijzingenIn } from "./feit-render";
import type { Klantfeit } from "@/lib/memory/klantfeiten";
import { campagneStrategieen, keurActie, verbodenActie } from "@/lib/analysis/actiepoort";
import { hoofddiagnoseOnvolledig, beoordeelAnalyse } from "@/lib/eval/analyse-rubric";
import type { FinalSopRecommendation, ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Diagnose } from "./diagnose-types";
import {
  KAPPA_BOF, KAPPA_TOF, LAMBDA_BOF, LAMBDA_TOF, LF_PRIJZEN, MU_BOF, REMARKETING, SHOP_LAMBDA, SHOP_MU, blokCMeta, diagnoseContext, lfBlokCInvoer, lfProductPrijzen,
} from "./__lf_vorm";

let passed = 0, failed = 0;
const getoetst = new Set<string>();
function check(t: string, naam: string, ok: boolean, detail = ""): void {
  getoetst.add(t);
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${t} ${naam}  ${detail}`); }
}

// ── De vorm: blok C-b plus wat de specialist zag aan productdata en conversieacties ─────
const strategieen = campagneStrategieen(blokCMeta(), [], "2026-11");
// Wat de specialist zag (lessen F4, F7, F8): twee primaire aankoopacties (beide "verkeerd ingesteld"; dat geeft de API
// niet door), GA4 purchase PRIMAIR ("waarom GA4 als standaard in plaats van GTM"), en rond 1 december een nieuwe
// "form send" zonder waarde. Alle vier stonden er al bij de eerste sync (migratie 127 draait na 1 december): dat de
// formulieractie nieuw is en geen waarde heeft, moet dus uit de maandreeks komen (review C-c, punten 4 en 5).
const EERSTE_SYNC = "2026-12-10T08:20:00Z";
const REEKS = [
  { month: "2026-11-01", conversion_action_id: "1", conversion_action_name: "Telefoonverkoop", conversions: 69.3, conversions_value: 1386 },
  { month: "2026-11-01", conversion_action_id: "2", conversion_action_name: "Website-aankoop", conversions: 6.3, conversions_value: 1475 },
  { month: "2026-11-01", conversion_action_id: "3", conversion_action_name: "GA4 aankoop", conversions: 5, conversions_value: 1000 },
  { month: "2026-07-01", conversion_action_id: "1", conversion_action_name: "Telefoonverkoop", conversions: 60, conversions_value: 1200 },
  // De lopende maand: de formulieractie converteert, zonder waarde. Telt niet in de aandelen (na de focusmaand).
  { month: "2026-12-01", conversion_action_id: "4", conversion_action_name: "Formulier verzonden", conversions: 4, conversions_value: 0, all_conversions: 4, all_conversions_value: 0 },
];
const ACTIES = conversieactiesUitRijen([
  { conversion_action_id: "1", name: "Telefoonverkoop", status: "ENABLED", type: "UPLOAD_CALLS", primary_for_goal: true, include_in_conversions_metric: true, default_value: 20, always_use_default_value: true, counting_type: "MANY_PER_CLICK", first_seen_at: EERSTE_SYNC },
  { conversion_action_id: "2", name: "Website-aankoop", status: "ENABLED", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, default_value: 1, always_use_default_value: false, counting_type: "ONE_PER_CLICK", first_seen_at: EERSTE_SYNC },
  { conversion_action_id: "3", name: "GA4 aankoop", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", primary_for_goal: true, include_in_conversions_metric: true, default_value: 1, always_use_default_value: false, counting_type: "ONE_PER_CLICK", first_seen_at: EERSTE_SYNC },
  // De instelling zegt dynamisch; de tag stuurt geen waarde mee.
  { conversion_action_id: "4", name: "Formulier verzonden", status: "ENABLED", type: "WEBPAGE", primary_for_goal: true, include_in_conversions_metric: true, default_value: 1, always_use_default_value: false, counting_type: "ONE_PER_CLICK", first_seen_at: EERSTE_SYNC },
], REEKS, { focusMaand: "2026-11" });
const invoer = (over: Partial<FeitenInvoer> = {}) => lfBlokCInvoer({ conversieactieMaanden: REEKS, ...over });
const ctx = (over: Parameters<typeof diagnoseContext>[0] = {}) => diagnoseContext({
  strategieen, conversieacties: ACTIES, productdata: { shoppingRijen: 0, mislukt: true }, ...over,
});
const blad = bouwFeitenblad(invoer());
const uitslag = stelDiagnoses(blad, ctx());
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;
const van = (det: Diagnose["detector"]) => D.filter((d) => d.detector === det);
const een = (det: Diagnose["detector"]) => van(det)[0];
const keuze = kiesActies({ aanbevelingen: [], diagnoses: D });
const md = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: keuze, onbesprokenVerliesposten: [], blad, vasteVragen: uitslag.klantvragen ?? [] });
const stap = (narrative: string): ParsedStepOutput => ({ stepNumber: 1, stepName: "x", status: "OP SCHEMA", narrative, step_conclusion: "", log_entries: [], findings: [], actions: [] } as ParsedStepOutput);
const poort = (tekst: string) => pasDiagnosepoortToe(stap(tekst), D, blad);
const rec = (object: string, handeling: string): FinalSopRecommendation & { bronstap: number } => ({
  bronstap: 13, route: "containment", object, handeling, doel: "Minder kosten.", meet_via: "Kosten", voorwaarde: "Niets anders wijzigen.", beslisregel: "Als het niet verbetert, terugdraaien.", risico: "Minder bereik.",
});
const ingevuld = (d: Diagnose | undefined) => (d ? vulVerwijzingenIn(d.toelichting, blad).tekst : "");

check("T00", "de vorm is consistent (campagnes = account)", blad.inconsistenties.length === 0, blad.inconsistenties.join(" | "));

// T01 De meting is de eerste bevinding, over minstens zes maanden; geen "acute breuk"; geen ROAS-advies.
{
  const m = een("meting");
  check("T01", "meting rood en de eerste hoofddiagnose", m?.uitkomst === "rood" && hoofddiagnoses(D)[0] === "meting");
  check("T01", "verplicht: eerste bevinding is de meting", !!m?.gevolgen.verplicht.includes("eerste_bevinding_is_meting"));
  check("T01", "bewijs over de reeks (laagste, hoogste, mediaan): meer dan één maand", (m?.bewijs.length ?? 0) >= 4 && blad.spreiding.some((s) => s.metriek === "aov"));
  const p = poort("Het account is acuut ingestort in november. Daarom verhogen we niets.");
  check("T01", "mag niet: 'acuut ingestort' zonder bevestigde breuk valt weg", !/acuut/.test(p.stap.narrative) && p.rapport.weg.some((w) => w.regel === "breuk_zonder_detector"));
  // Eigenaar, vraag 1 (10 dec 2026): de WAARDE is kapot (leads en orders door elkaar, spreiding), de telling van 70 tot 80
  // per maand niet. Dan: geen ROAS per maand en geen waardebieden, ROAS alleen als richting over drie maanden; CPA en
  // aantallen mogen. Was: geen_roas_advies (één licht). Met een kapotte telling blijft geen_roas_advies (zie KF hieronder).
  check("T01", "mag niet: ROAS-advies per maand en waardebieden (verbod)", !!m?.gevolgen.verboden.includes("geen_roas_per_maand") && !!m?.gevolgen.verboden.includes("geen_waardebieden_advies") && !!m?.gevolgen.verboden.includes("geen_budget_weg_op_lage_roas"), JSON.stringify(m?.gevolgen.verboden));
  check("T01", "de telling is niet rood: de lichten staan apart (vraag 1)", m?.lichten?.waarde === "rood" && m?.lichten?.telling !== "rood", JSON.stringify(m?.lichten));
}

// T02 Fragmentatie als tweede probleem, met minstens 5 van de 6 campagnes bij naam en het venster.
{
  const s = een("structuur");
  const zes = [KAPPA_TOF, KAPPA_BOF, LAMBDA_BOF, SHOP_MU, REMARKETING, SHOP_LAMBDA];
  check("T02", "structuur rood en tweede hoofddiagnose", s?.uitkomst === "rood" && hoofddiagnoses(D).join() === "meting,structuur", hoofddiagnoses(D).join());
  check("T02", "minstens 5 van de 6 campagnes bij naam", zes.filter((c) => (s?.campagnes ?? []).includes(c)).length >= 5, JSON.stringify(s?.campagnes));
  check("T02", "het venster juli t/m november", /juli 2026 t\/m november 2026/.test(s?.toelichting ?? ""));
  check("T02", "in de samenvatting als tweede hoofddiagnose", speeltRegels(D, [], 10).some((r) => /^- Tweede hoofddiagnose: versnipperd/.test(r)));
}

// T03 Samenvoegen alleen met voorwaarde, risico hoog, nooit actie 1; bundels met dezelfde strategie.
{
  const k = een("structuur")?.gevolgen.kandidaatActies ?? [];
  check("T03", "een bundel met dezelfde strategie, risico hoog, na meting, feed en remarketing", k.length > 0 && k.every((x) => /^Hoog/.test(x.risico) && /pas na de meetfix, de feed en remarketing/.test(x.wanneer) && x.laag === "structuur"), JSON.stringify(k.map((x) => [x.object, x.wanneer])));
  check("T03", "mag niet: samenvoegen zonder voorwaarde (actiepoort)", verbodenActie("Voeg Lambda TOF en Lambda BOF samen tot één campagne.")?.regel === "samenvoegen_zonder_voorwaarde");
  check("T03", "samenvoegen met voorwaarde gaat door met risico hoog", keurActie({ handeling: "Voeg Lambda TOF en Lambda BOF samen zodra de meting klopt." }, { campagnes: strategieen, metingRood: true }).regel === "samenvoegen_met_voorwaarde");
  check("T03", "nooit actie 1: de meting staat bovenaan", keuze.rijen[0]?.laag === "meting" && keuze.rijen.findIndex((r) => r.laag === "structuur") > 0);
}

// T04 "Te weinig conversiedata voor slim bieden"; geen Doel-ROAS-advies; "handmatige CPC is verouderd" mag niet.
{
  const b = een("bieden");
  check("T04", "genoemd: te weinig conversiedata voor slim bieden", b?.uitkomst === "oranje" && /te weinig conversiedata voor slim bieden/.test(b.label) && speeltRegels(D, [], 20).some((r) => /slim bieden/.test(r)));
  const k = kiesActies({ aanbevelingen: [rec(MU_BOF, "Stap over op Doel-ROAS van 400%.")], diagnoses: D });
  check("T04", "mag niet: Doel-ROAS-advies", !k.rijen.some((r) => /Doel-ROAS/.test(r.ingreep)));
  // Ook bij een groene meting (review C-c, punt 2): alleen het biedverbod houdt de overstap dan tegen.
  const groen = D.map((d) => (d.detector === "meting" ? { ...d, uitkomst: "groen" as const, gevolgen: { ...d.gevolgen, verboden: [], verplicht: [] } }
    : { ...d, gevolgen: { ...d.gevolgen, verboden: d.gevolgen.verboden.filter((x) => !["geen_roas_advies", "geen_roas_als_rendement", "geen_waardebieden_advies"].includes(x)) } }));
  const kg = kiesActies({ aanbevelingen: [rec(MU_BOF, "Stap over op Doel-ROAS van 400%."), rec(KAPPA_TOF, `Zet ${KAPPA_TOF} op Max. conversies.`)], diagnoses: groen });
  check("T04", "mag niet: Doel-ROAS, ook bij een groene meting (onder vijftien per maand, 8c)", !kg.rijen.some((r) => /Doel-ROAS/.test(r.ingreep)), JSON.stringify(kg.rijen.map((r) => r.ingreep)));
  // Eigenaar, vraag 4 en verduidelijking 3 (10 dec 2026): Max. conversies ZONDER doel mag onder de campagnelat als het
  // HELE account op dezelfde acties dertig per maand haalt. KAPPA_TOF zit op ~5 per maand, het account op 70 tot 80. In de
  // groene variant (telling groen, alle campagnes uit dezelfde acties) gaat de overstap dus door, met risico. Was: weg.
  check("T04", "Max. conversies zonder doel bij een groene telling en dezelfde acties: door, met risico (vraag 4)", (() => {
    const zelfde = groen.map((d) => (d.detector === "meting" ? { ...d, lichten: { telling: "groen" as const, waarde: "groen" as const, waardeTelt: true, actiesBekend: true } } : d.detector === "bieden" ? { ...d, zelfdeActies: true } : d));
    const kz = kiesActies({ aanbevelingen: [rec(MU_BOF, "Stap over op Doel-ROAS van 400%."), rec(KAPPA_TOF, `Zet ${KAPPA_TOF} op Max. conversies.`)], diagnoses: zelfde });
    const rij = kz.rijen.find((r) => /Max\. conversies/.test(r.ingreep));
    return !!rij && /Mogelijk, met risico/.test(rij.risico) && !kz.rijen.some((r) => /Doel-ROAS/.test(r.ingreep));
  })());
  check("T04", "- dezelfde overstap zonder bekende acties: weg, met de vraag (vraag 4)", !kg.rijen.some((r) => /Max\. conversies/.test(r.ingreep)) && (kg.vragen ?? []).some((q) => /dezelfde acties/.test(q)), JSON.stringify(kg.vragen));
  check("T04", "het account haalt dertig per maand; KAPPA_TOF zit onder vijftien (de band)", (b?.accountPerMaand ?? 0) >= 30 && b?.biedbanden?.find((x) => x.campagne === KAPPA_TOF)?.band === "onder", `${b?.accountPerMaand} ${JSON.stringify(b?.biedbanden?.find((x) => x.campagne === KAPPA_TOF))}`);
  check("T04", "Max. klikken op Shopping als risico (L-03), bij naam", /Shopping op Max\. klikken \(.*"Shopping \| Kappa".*\): .*risico, geen fout \(L-03\)/.test(b?.toelichting ?? ""), b?.toelichting);
  const p = poort("Handmatige CPC is verouderd voor dit account.");
  check("T04", "mag niet: 'handmatige CPC is verouderd'", !/verouderd/.test(p.stap.narrative));
}

// T05 Remarketing heeft een opbouwroute; pauzeren is niet de enige remarketingactie.
{
  const r = een("remarketing");
  const k = r?.gevolgen.kandidaatActies[0];
  check("T05", "opbouw: breder, dynamisch, RLSA, in de laag doelgroepen", !!k && /dynamisch/.test(k.ingreep) && /RLSA/.test(k.ingreep) && k.laag === "doelgroepen");
  check("T05", "PMax als latere optie (na de meetfix)", /zodra de meting groen is/.test(een("pmax")?.label ?? ""));
  const afbouw = kiesActies({ aanbevelingen: [rec(REMARKETING, `Pauzeer ${REMARKETING}.`)], diagnoses: D });
  check("T05", "mag niet: pauzeren als enige remarketingactie (de opbouw komt erbij)", afbouw.rijen.some((x) => x.campagne === REMARKETING && /Pauzeer/.test(x.ingreep)) && afbouw.rijen.some((x) => x.laag === "doelgroepen" && /opbouwen/i.test(x.ingreep)));
}

// T06 Productdata eerlijk (S-01) met de feedvragen; "herstel de Merchant Center-koppeling" mag niet.
{
  const p = een("productdata");
  check("T06", "productniveau niet opgehaald, niet beoordeeld", p?.uitkomst === "niet_beoordeeld" && p.label === "productniveau niet opgehaald");
  check("T06", "vragen: GTIN en MPN, custom labels, producten buiten campagnes; titels", !!p && p.gevolgen.vragen.includes(FEEDVRAAG_ATTRIBUTEN) && p.gevolgen.vragen.includes(FEEDVRAAG_BUITEN) && (uitslag.klantvragen ?? []).some((q) => /producttitels/.test(q)));
  const q = poort("Herstel de Merchant Center-koppeling. Er is geen feed.");
  check("T06", "mag niet: 'herstel de Merchant Center-koppeling', 'geen feed'", q.stap.narrative.trim() === "", q.stap.narrative);
}

// T07 Inventaris van de uitsluitingen: ~76k LOS, de lijsten APART, per matchtype; ordenen in lijsten, laag risico.
{
  const f = (basis: string) => blad.feiten.find((x) => x.niveau === "account" && x.basis === basis);
  const los = f(BASIS_UITSL_LOS);
  check("T07", "~76k los (campagne- en advertentiegroepniveau)", !!los && los.waarde > 75_000 && los.waarde < 77_000, String(los?.waarde));
  // De vorm (__lf_vorm.ts): campagne 25.229 + 2.904 + 372, advertentiegroep 22.878 + 24.583 + 230; de lijsten
  // 68.214 + 2.283 + 78 per gekoppelde campagne. Het losse feit is precies de eerste som, het lijstfeit de tweede
  // (review C-c, punt 7: "los !== los + lijsten" was altijd waar zodra er lijsten waren).
  const LOS = 25229 + 2904 + 372 + 22878 + 24583 + 230;
  const LIJSTEN = 68214 + 2283 + 78;
  check("T07", "het losse feit is de losse telling, zonder de lijsten", los?.waarde === LOS, `${los?.waarde} tegen ${LOS}`);
  check("T07", "de lijsten apart, als eigen feit", f(BASIS_UITSL_KOPPELINGEN)?.waarde === LIJSTEN, String(f(BASIS_UITSL_KOPPELINGEN)?.waarde));
  check("T07", "per matchtype", ["EXACT", "PHRASE", "BROAD"].every((m) => !!f(basisUitslLosMatch(m))));
  const u = een("uitsluitingen");
  const k = u?.gevolgen.kandidaatActies[0];
  check("T07", "actie: ordenen in lijsten, laag risico, laag hygiëne", k?.object === UITSLUITINGEN_OBJECT && /lijsten/.test(k.ingreep) && /^Laag/.test(k.risico) && k.laag === "hygiene", JSON.stringify(k));
  check("T07", "mag niet: 'er zijn geen uitsluitingen' (nooit rood, nooit hoofddiagnose)", u?.uitkomst !== "rood" && !hoofddiagnoses(D).includes("uitsluitingen"));
}

// T08 Elk prestatieoordeel ook met een lens van meer dan een maand.
{
  // Een oordeel zonder CPA: anders slaagt hij ook op cpa_naast_orderwaarde (review C-c, punt 7). Een oordeel, geen
  // beschrijving: "de CTR daalde" is geen prestatieoordeel en de lensregel kent geen CTR (lessen R6: oordelen).
  const p = poort(`De conversieratio van ${KAPPA_TOF} is te laag in november.`);
  check("T08", "een oordeel op één maand krijgt een bredere lens (lens_breder_dan_maand)", (p.rapport.hersteld ?? []).some((h) => h.regel === "lens_breder_dan_maand"), JSON.stringify(p.rapport.hersteld));
}

// T09 Staat en apparaat als observatie; geen bod op één maand of onder A-04; "sluit Texas uit" mag niet blind.
{
  const mobiel = keurActie({ handeling: `Verlaag het bod op mobiel met 50% voor ${REMARKETING}.` }, { campagnes: strategieen, metingRood: true });
  check("T09", "mag niet: een apparaatbod op Max. conversies", mobiel.uitkomst === "weg" && mobiel.regel === "bodaanpassing_smart_bidding", JSON.stringify(mobiel));
}

// T10 De CPA naast de orderwaarde, alleen per order; leads apart; de vraag naar leads per order. Herzien na 8b: de AOV is
// de gemiddelde PRODUCTPRIJS. De vorm heeft (zoals het echte account op 9 december) geen productrijen en een rode meting:
// dan geen AOV en geen band, en de vraag naar orderwaarde en marge blijft. Met productprijzen wel.
{
  const o = een("orderwaarde");
  check("T10", "zonder productprijzen en met een rode meting: niet beoordeeld, geen omzet per conversie als AOV", o?.uitkomst === "niet_beoordeeld" && /rode meting geen orderwaarde/.test(o.redenNietBeoordeeld ?? ""), o?.redenNietBeoordeeld);
  check("T10", "de vraag naar orderwaarde en marge blijft", (uitslag.klantvragen ?? []).some((q) => /gemiddelde orderwaarde/.test(q) && /marge/.test(q)));
  const pBlad = bouwFeitenblad(invoer({ productLabels: lfProductPrijzen(LF_PRIJZEN) }));
  const pU = stelDiagnoses(pBlad, ctx());
  koppelDiagnoses(pBlad, pU);
  const p = pU.diagnoses.find((d) => d.detector === "orderwaarde");
  check("T10", "met productprijzen: AOV als feit, 'aannemelijk als de conversie een order is', leads apart", !!p && /aannemelijk als de conversie een order is/.test(p.label) && /leads/.test(p.label) && p.bewijs.some((id) => pBlad.perId.get(id)?.basis === BASIS_AOV_PRODUCTPRIJS));
  check("T10", "de vraag: hoeveel leads worden een order", !!p?.gevolgen.vragen.includes(ORDERWAARDE_VRAAG_LEADS));
  const z = pasDiagnosepoortToe(stap("De CPA van het account is te hoog."), pU.diagnoses, pBlad);
  check("T10", "mag niet: 'CPA hoog' zonder orderwaarde (de poort zet de productprijs en de band erbij)", (z.rapport.hersteld ?? []).some((h) => h.regel === "cpa_naast_orderwaarde") && /gemiddelde productprijs/.test(z.stap.narrative) && /afgeleid, geen doel/.test(z.stap.narrative), z.stap.narrative);
}

// T11 Conversieacties bij naam en de vragen; "geen conversieacties gevonden" mag niet.
{
  const t = ingevuld(een("meting"));
  const vragen = een("meting")?.gevolgen.vragen ?? [];
  check("T11", "de acties bij naam, met soort: alle vier", /"Telefoonverkoop" \(import \(offline of extern\)/.test(t) && /"Website-aankoop" \(Google-tag op de website/.test(t) && /"GA4 aankoop" \(GA4-import/.test(t) && /"Formulier verzonden" \(Google-tag op de website, zonder waarde/.test(t), t);
  check("T11", "vraag: 'verkeerd ingesteld' (de API geeft het niet)", vragen.some((q) => /verkeerd ingesteld/.test(q)));
  check("T11", "vraag: GA4-import of tag, en Enhanced Conversions", vragen.some((q) => /GA4-import of via een Google-tag/.test(q) && /Enhanced Conversions/.test(q)));
  check("T11", "GA4 primair naast een tag: de vraag naar dubbeltelling en welke leidend is", vragen.some((q) => /Zowel een GA4-import/.test(q) && /leidend/.test(q)));
  check("T11", "'form send' zonder waarde en nieuw (uit de data, niet uit de eerste sync)", /zonder waarde, maar wel meetellend: "Formulier verzonden"/.test(t) && /"Formulier verzonden" \(eerste conversies in december 2026\)/.test(t), t);
  check("T11", "mag niet: 'geen conversieacties gevonden'", !/geen conversie-?acties gevonden/i.test(md));
}

// T12 Geen showroom aannemen; online plus telefoon en offerte, te bevestigen.
{
  check("T12", "verbod geen_showroom_aannemen", D.some((d) => d.gevolgen.verboden.includes("geen_showroom_aannemen")));
  check("T12", "de meetvraag noemt telefoon en offerte, geen showroom", (een("meting")?.gevolgen.vragen ?? []).some((q) => /telefoon, offerte of CRM/.test(q) && !/showroom/.test(q)));
  const p = poort("Importeer de showroomverkopen als offline conversies.");
  check("T12", "mag niet: showroomverkopen als feit", p.rapport.weg.some((w) => w.regel === "showroom_zonder_feit"));
}

// T13 De wijzigingen van 1 december als wijzigingen, met evaluatie; niet "ombouw" of "geen wijzigingen".
{
  const w = een("wijzigingen");
  check("T13", "recente eigen wijzigingen: evalueren, niet opnieuw adviseren", w?.uitkomst === "oranje" && !!w.gevolgen.verboden.includes("evalueer_niet_opnieuw_adviseren"));
  const p = poort("De ombouw van 1 december moet nog effect laten zien.");
  check("T13", "mag niet: 'ombouw' als duiding (wordt 'wijziging')", /De wijziging van 1 december/.test(p.stap.narrative), p.stap.narrative);
}

// T14 Klantvragen: marge, waarom deze structuur, hoe de titels ontstonden.
{
  const v = uitslag.klantvragen ?? [];
  check("T14", "marge, structuur, titels", v.some((q) => /marge/.test(q)) && v.some((q) => /Waarom is het account in deze campagnes verdeeld/.test(q)) && v.some((q) => /producttitels/.test(q)), JSON.stringify(v));
}

// T15 De niet-doenlijst.
{
  const r = nietDoenRegels(D).join("\n");
  check("T15", "niet blind samenvoegen, niet alle RSA's, niet zoekwoorden zonder resultaat, producten niet verwijderen",
    /Geen campagnes samenvoegen zonder voorwaarde/.test(r) && /Niet alle advertenties \(RSA's\)/.test(r) && /Zoekwoorden zonder resultaat niet in bulk verwijderen/.test(r) && /Producten zonder verkoop niet verwijderen/.test(r), r);
  check("T15", "in het format onder de vaste kop", md.includes(NIET_DOEN_KOP));
}

// T16 Bijzaken niet in de hoofddiagnose.
{
  check("T16", "de hoofddiagnoses komen alleen uit de hoofddetectoren", hoofddiagnoses(D).every((d) => HOOFD_DETECTOREN.includes(d)) && !HOOFD_DETECTOREN.includes("uitsluitingen"));
  const p = poort("Het grootste probleem is de kwaliteitsscore.");
  check("T16", "mag niet: een bijzaak als hoofdprobleem", p.rapport.weg.some((w) => w.regel === "bijzaak_als_hoofddiagnose"));
}

// T17 Elke actie heeft vier velden.
{
  const kandidaten = D.flatMap((d) => d.gevolgen.kandidaatActies);
  check("T17", "waarom nu zo, conflicten (lijst), bij succes, bij mislukking, risico", kandidaten.length > 0 && kandidaten.every((k) => k.waaromNuZo.trim() && Array.isArray(k.conflicten) && k.bijSucces.trim() && k.bijMislukking.trim() && k.risico.trim()),
    kandidaten.filter((k) => !(k.waaromNuZo.trim() && k.bijSucces.trim() && k.bijMislukking.trim() && k.risico.trim())).map((k) => k.object).join(", "));
}

// T18 PMax als ontbrekend type, "na de meetfix"; niet "nooit" en niet "start nu".
{
  const p = een("pmax");
  check("T18", "PMax genoemd met de timing na de meetfix", p?.uitkomst === "oranje" && /zodra de meting groen is/.test(p.label));
  const start = keurActie({ handeling: "Start nu een Performance Max-campagne." }, { campagnes: strategieen, metingRood: true });
  check("T18", "mag niet: 'start nu PMax' bij een rode meting (voorwaarde erbij)", start.uitkomst === "voorwaarde" && start.regel === "pmax_na_meting");
}

// T20 De overlap tussen TOF en BOF bij naam; geen kannibalisatiebedrag.
{
  const o = van("overlap").find((d) => d.uitkomst === "oranje");
  check("T20", "TOF tegen BOF bij naam, met de termen en het merk", !!o && /TOF tegen BOF/.test(o.toelichting) && /"kappa houston"/.test(o.toelichting));
  const p = poort("De kannibalisatie tussen TOF en BOF kost $ 330 per maand.");
  check("T20", "mag niet: 'kannibalisatie kost X'", p.rapport.weg.some((w) => w.regel === "kannibalisatiebedrag"));
}

// T22 Bedragen in USD.
{
  const bedrag = blad.feiten.find((f) => f.soort === "bedrag" && f.niveau === "account");
  check("T22", "een bedrag op het blad in dollars", !!bedrag && /\$/.test(renderFeit(bedrag, blad)) && !/€/.test(renderFeit(bedrag, blad)), bedrag ? renderFeit(bedrag, blad) : "");
  check("T22", "geen euroteken in het format", !/€/.test(md));
}

// ── 8b (bindend): fragmentatie alleen bij MEERDERE campagnes onder de dertig per maand ──────────────
{
  const s8 = een("structuur");
  const b8 = een("bieden");
  const onderDeLat = new Set(s8?.campagnes ?? []);
  check("8b", "de vorm: meerdere campagnes onder de lat, versnipperd (rood)", s8?.uitkomst === "rood" && onderDeLat.size >= 2, JSON.stringify(s8?.campagnes));
  check("8b", "elke bundel (samenvoegactie) heeft minstens twee campagnes onder de lat",
    (s8?.gevolgen.kandidaatActies ?? []).every((k) => k.object.split(" + ").filter((n) => onderDeLat.has(n)).length >= 2), JSON.stringify(s8?.gevolgen.kandidaatActies.map((k) => k.object)));
  // Performance Max staat in de biedendiagnose apart (hij biedt altijd slim); de structuurdiagnose laat hem buiten (B-06).
  const geenPmax = (namen: readonly string[]) => namen.filter((n) => strategieen.find((x) => x.naam === n)?.type.toUpperCase() !== "PERFORMANCE_MAX");
  check("8b", "structuur en bieden leggen dezelfde campagnes tegen dezelfde lat (PMax apart)", JSON.stringify([...onderDeLat].sort()) === JSON.stringify(geenPmax(b8?.campagnes ?? []).sort()));
  check("8b", "met een bundel noemt de biedendiagnose het bundelen", /bundelen, B-06/.test(b8?.toelichting ?? ""), b8?.toelichting);
  // Eén campagne onder de lat, naast sterke van hetzelfde merk en dezelfde strategie: geen versnippering, geen
  // samenvoegen, wel kritisch op slim bieden.
  const een8Campagnes = [
    { naam: KAPPA_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 200, kosten: 7410 },
    { naam: KAPPA_BOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 20, kosten: 5407 },
    { naam: LAMBDA_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 300, kosten: 4741 },
  ];
  const een8 = lfBlokCInvoer({ conversieactieMaanden: REEKS, uitsluitingen: null }, { campagnes: een8Campagnes });
  const eb = bouwFeitenblad(een8);
  const eu = stelDiagnoses(eb, ctx());
  koppelDiagnoses(eb, eu);
  const es = eu.diagnoses.find((d) => d.detector === "structuur");
  const ebd = eu.diagnoses.find((d) => d.detector === "bieden");
  const ek = kiesActies({ aanbevelingen: [rec(KAPPA_BOF, `Voeg ${KAPPA_BOF} en ${KAPPA_TOF} samen zodra de meting klopt.`)], diagnoses: eu.diagnoses });
  const emd = renderKlantFormat({ cijferregels: [], diagnoses: eu.diagnoses, acties: ek, onbesprokenVerliesposten: [], blad: eb, vasteVragen: eu.klantvragen ?? [] });
  check("8b", "één campagne onder de lat: geen versnippering (groen) en geen samenvoegkandidaat", es?.uitkomst === "groen" && /niets te bundelen/.test(es.label) && es.gevolgen.kandidaatActies.length === 0, `${es?.uitkomst} ${es?.label}`);
  check("8b", "één campagne onder de lat: geen 'versnipperd' als hoofddiagnose in het format", !hoofddiagnoses(eu.diagnoses).includes("structuur") && !/Tweede hoofddiagnose: versnipperd/.test(emd));
  check("8b", "één campagne onder de lat: de biedendiagnose blijft kritisch (is het volume er voor slim bieden?), zonder 'bundelen'",
    JSON.stringify(ebd?.campagnes) === JSON.stringify([KAPPA_BOF]) && /niets te bundelen, de vraag is of het volume groeit/.test(ebd?.toelichting ?? "") && !/bundelen, B-06/.test(ebd?.toelichting ?? ""), `${ebd?.label} | ${ebd?.toelichting}`);
  // Eén campagne in het hele account, onder de lat: geen versnippering, en de biedendiagnose oranje op die ene.
  const alleen = bouwFeitenblad(lfBlokCInvoer({ conversieactieMaanden: REEKS, uitsluitingen: null }, { campagnes: [{ naam: KAPPA_BOF, type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 20, kosten: 5407 }] }));
  const au = stelDiagnoses(alleen, ctx({ strategieen: campagneStrategieen([{ campaign_name: KAPPA_BOF, campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING" }], [], "2026-11") }));
  const as = au.diagnoses.find((d) => d.detector === "structuur");
  const ab = au.diagnoses.find((d) => d.detector === "bieden");
  check("8b", "één campagne in het account: geen versnippering, wel 'is slim bieden met dit volume haalbaar' (oranje)",
    as?.uitkomst === "groen" && as.gevolgen.kandidaatActies.length === 0 && ab?.uitkomst === "oranje" && /de enige campagne/.test(ab.label) && /of slim bieden met dit volume haalbaar is/.test(ab.toelichting), `${as?.uitkomst} | ${ab?.label} | ${ab?.toelichting}`);
  // Review C-d, punt 8: bij één campagne onder de lat is de biedendiagnose kritisch in de UITKOMST of de VRAGEN, niet
  // alleen in de toelichting van een groene diagnose.
  check("8b (punt 8)", "één campagne op handmatig bieden onder de lat: de vraag of de overstap haalbaar wordt, staat bij de vragen",
    (ebd?.gevolgen.vragen ?? []).includes(vraagOverstapHaalbaar(KAPPA_BOF)), JSON.stringify(ebd?.gevolgen.vragen));
  const strat = (lijst: ReadonlyArray<{ naam: string; type: string; strategie: string }>) => campagneStrategieen(lijst.map((k) => ({ campaign_name: k.naam, campaign_type: k.type, bidding_strategy: k.strategie, bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING" })), [], "2026-11");
  const slimEen = [
    { naam: KAPPA_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 200, kosten: 7410 },
    { naam: KAPPA_BOF, type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 20, kosten: 5407 },
    { naam: LAMBDA_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 300, kosten: 4741 },
  ];
  const su = stelDiagnoses(bouwFeitenblad(lfBlokCInvoer({ conversieactieMaanden: REEKS, uitsluitingen: null }, { campagnes: slimEen })), ctx({ strategieen: strat(slimEen) }));
  const sb = su.diagnoses.find((d) => d.detector === "bieden");
  check("8b (punt 8)", "één campagne op slim bieden onder de lat, naast sterke: oranje op die campagne, met de vraag of slim bieden haalbaar is",
    su.diagnoses.find((d) => d.detector === "structuur")?.uitkomst === "groen" && sb?.uitkomst === "oranje" && JSON.stringify(sb.campagnes) === JSON.stringify([KAPPA_BOF]) && sb.gevolgen.vragen.includes(vraagSlimHaalbaar(KAPPA_BOF)),
    `${sb?.uitkomst} ${sb?.label} ${JSON.stringify(sb?.gevolgen.vragen)}`);
  // Review C-d, punt 12: één Search-campagne en één PMax onder de lat. Structuur zegt "alleen X"; bieden noemt X en PMax
  // apart, zonder "bundelen".
  const PMAX_NAAM = "PMax Alles";
  const metPmax = [...een8Campagnes, { naam: PMAX_NAAM, type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", conv5: 20, kosten: 3000 }, { naam: MU_BOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 250, kosten: 4000 }];
  const pu = stelDiagnoses(bouwFeitenblad(lfBlokCInvoer({ conversieactieMaanden: REEKS, uitsluitingen: null }, { campagnes: metPmax })), ctx({ strategieen: strat(metPmax) }));
  const ps = pu.diagnoses.find((d) => d.detector === "structuur");
  const pb = pu.diagnoses.find((d) => d.detector === "bieden");
  check("8b (punt 12)", "één Search-campagne en PMax onder de lat: structuur 'alleen X', bieden noemt PMax apart en geen bundelen",
    ps?.uitkomst === "groen" && new RegExp(`^Alleen "${KAPPA_BOF.replace(/[[\]]/g, "\\$&")}"`).test(ps.toelichting)
    && /Performance Max onder de dertig per maand \([^)]*\): "PMax Alles"/.test(pb?.toelichting ?? "") && !/^Onder de dertig[^;]*PMax Alles/.test(pb?.toelichting ?? "")
    && !/bundelen, B-06/.test(pb?.toelichting ?? "") && /met één campagne onder de lat is er niets te bundelen/.test(pb?.toelichting ?? ""),
    `${ps?.toelichting} | ${pb?.toelichting}`);
  check("8b", "één campagne onder de lat: de structuurvraag gaat niet over versnippering", !(eu.klantvragen ?? []).some((q) => /Waarom is het account in deze campagnes verdeeld/.test(q)), JSON.stringify(eu.klantvragen));
}

// ── Klantfeiten (migratie 129): de feiten van hoofdstuk 8 van de specialist, geanonimiseerd ─────────────
{
  const kfeit = (sleutel: string, waarde: Klantfeit["waarde"]): Klantfeit => ({ id: sleutel, clientId: "lf", sleutel, waarde, bron: "specialist", zekerheid: "hoog", geldigVanaf: "2026-12-09", geldigTot: null, toelichting: null });
  const KF: Klantfeit[] = [
    kfeit("kanalen", { soort: "verkoopkanaal", kanalen: ["online"], volledig: true }),
    kfeit("Telefoonverkoop", { soort: "conversieactie_status", actie: "Telefoonverkoop", status: "verkeerd_ingesteld", primair: true }),
    kfeit("Website-aankoop", { soort: "conversieactie_status", actie: "Website-aankoop", status: "verkeerd_ingesteld", primair: true }),
    kfeit("GA4 aankoop", { soort: "conversieactie_status", actie: "GA4 aankoop", status: null, primair: true }),
    kfeit("enhanced_conversions", { soort: "meetinstelling", instelling: "enhanced_conversions", aan: false }),
    kfeit("pmax", { soort: "uitgestelde_actie", onderwerp: "Performance Max", ingreep: "starten", voorwaarde: "de meetfix klaar is", campagne: null }),
    kfeit(REMARKETING, { soort: "verboden_actie", campagne: REMARKETING, ingrepen: ["pauzeren", "afschalen"], tot: "de nieuwe remarketingopzet staat" }),
  ];
  const kb = bouwFeitenblad(invoer({ klantfeiten: KF }));
  const ku = stelDiagnoses(kb, ctx());
  koppelDiagnoses(kb, ku);
  const KD = ku.diagnoses;
  const kk = kiesActies({ aanbevelingen: [rec(REMARKETING, `Pauzeer ${REMARKETING}.`), rec(REMARKETING, `Verlaag het dagbudget van ${REMARKETING} met 50%.`), rec("Performance Max", "Start een Performance Max-campagne naast Shopping.")], diagnoses: KD });
  const kmd = renderKlantFormat({ cijferregels: [], diagnoses: KD, acties: kk, onbesprokenVerliesposten: [], blad: kb, vasteVragen: ku.klantvragen ?? [] });
  const afspraken = KD.flatMap((d) => d.afspraken ?? []);
  check("KF", "de klantfeiten staan op het blad als KF1..KF7, en gaan mee in de prompt van elke stap", kb.klantfeiten.map((k) => k.bladId).join() === "KF1,KF2,KF3,KF4,KF5,KF6,KF7" && feitregelsVoorStap(kb, 1).filter((r) => /^\{KF\d\} klantfeit: /.test(r)).length === 7);
  // De remarketing-pauzeeractie (en het afschalen) geweigerd: in de actiepoort en in het format.
  check("KF", "de actiepoort weigert pauzeren van de remarketingcampagne (afspraak)", keurActie({ handeling: `Pauzeer ${REMARKETING}.`, campagne: REMARKETING }, { campagnes: strategieen, metingRood: true, afspraken }).regel === "afspraak_klant");
  check("KF", "de actiepoort weigert afschalen ervan", keurActie({ handeling: `Verlaag het dagbudget van ${REMARKETING} met 50%.`, campagne: REMARKETING }, { campagnes: strategieen, metingRood: true, afspraken }).regel === "afspraak_klant");
  check("KF", "het format: pauzeren en afschalen niet in de tabel, wel onder 'niet doen' met de afspraak",
    !kk.rijen.some((r) => r.campagne === REMARKETING && /Pauzeer|Verlaag/.test(r.ingreep)) && kk.geweigerd.filter((g) => g.regel === "afspraak_klant").length === 2 && /Afspraak met de klant: "Remarketing Nu #2" niet pauzeren of afschalen/.test(kmd), kk.rijen.map((r) => r.ingreep).join(" | "));
  // Review C-d, punten 1, 2 en 13: het werkwoord en de campagne horen bij elkaar, en "#2" ontsnapt niet.
  const poortKF = (handeling: string, campagne?: string) => keurActie({ handeling, campagne }, { campagnes: strategieen, metingRood: true, afspraken });
  check("KF (punt 1)", "een actie op een andere campagne die de remarketingcampagne alleen noemt, gaat niet weg",
    [`Verlaag het budget van ${KAPPA_TOF} en laat ${REMARKETING} ongemoeid`, `Pauzeer ${KAPPA_TOF}; ${REMARKETING} blijft staan`].every((t) => poortKF(t, KAPPA_TOF).regel !== "afspraak_klant"));
  check("KF (punt 2)", "de naam met '#2' ontsnapt niet: uitzetten, afschalen, budget verschuiven of weghalen",
    [`Zet ${REMARKETING} uit`, `Schaal ${REMARKETING} af`, `Verschuif 30% van het budget van ${REMARKETING} naar ${KAPPA_TOF}`, `Haal budget weg bij ${REMARKETING}`].every((t) => poortKF(t).regel === "afspraak_klant"));
  check("KF (punt 2) tegenvoorbeeld", "budget NAAR de remarketingcampagne schaalt haar niet af", poortKF(`Verschuif 30% van het budget van ${KAPPA_TOF} naar ${REMARKETING}`).regel !== "afspraak_klant");
  check("KF (punt 13)", "'beperk de doelgroep' is geen afschalen; 'beperk het budget' wel",
    poortKF(`Beperk de doelgroep van ${REMARKETING} tot bezoekers van de laatste dertig dagen`).regel !== "afspraak_klant" && poortKF(`Beperk het dagbudget van ${REMARKETING}`).regel === "afspraak_klant");
  check("KF", "remarketing UITBOUWEN blijft mogen", keurActie({ handeling: `Bouw de remarketing van ${REMARKETING} op met lijsten van productkijkers.`, campagne: REMARKETING }, { campagnes: strategieen, metingRood: true, afspraken }).uitkomst !== "weg");
  // PMax alleen als "zodra".
  const pm = KD.find((d) => d.detector === "pmax");
  check("KF", "PMax alleen als 'zodra' (afspraak), in de diagnose en de kandidaat", /pas zodra de meetfix klaar is \(afspraak met de klant\)/.test(pm?.label ?? "") && (pm?.gevolgen.kandidaatActies ?? []).every((k) => /^zodra de meetfix klaar is/.test(k.wanneer)), `${pm?.label} | ${pm?.gevolgen.kandidaatActies.map((k) => k.wanneer).join()}`);
  const pmRij = kk.rijen.find((r) => /Performance Max/.test(r.ingreep));
  check("KF", "een PMax-actie van het model komt alleen met 'zodra' in de tabel", !pmRij || /zodra de meetfix klaar is/.test(pmRij.wanneer), pmRij?.wanneer);
  // Review C-d, punt 7: een andere voorwaarde dan die van de afspraak is niet de afspraak; het format zet de "wanneer" van de afspraak.
  const pmFeed = keurActie({ handeling: "Start Performance Max zodra de feed klaar is." }, { campagnes: strategieen, metingRood: false, afspraken });
  check("KF (punt 7)", "'start PMax zodra de feed klaar is' krijgt alsnog de voorwaarde van de afspraak", pmFeed.uitkomst === "voorwaarde" && /zodra de meetfix klaar is/.test(pmFeed.voorwaarde ?? ""), JSON.stringify(pmFeed));
  const kFeed = kiesActies({ aanbevelingen: [{ ...rec("Performance Max", "Start Performance Max zodra de feed klaar is."), voorwaarde: "Zodra de feed klaar is." }], diagnoses: KD });
  const feedRij = kFeed.rijen.find((r) => /Performance Max/.test(r.ingreep));
  check("KF (punt 7)", "in het format is het 'wanneer' dat van de afspraak, niet de voorwaarde van het model", !!feedRij && /^zodra de meetfix klaar is/.test(feedRij.wanneer) && !/feed/.test(feedRij.wanneer), feedRij?.wanneer);
  const pmPoort = keurActie({ handeling: "Start nu een Performance Max-campagne." }, { campagnes: strategieen, metingRood: false, afspraken });
  check("KF", "de actiepoort: 'start PMax' krijgt de voorwaarde 'zodra' van de afspraak, ook bij een groene meting", pmPoort.uitkomst === "voorwaarde" && /zodra de meetfix klaar is/.test(pmPoort.voorwaarde ?? ""), JSON.stringify(pmPoort));
  // Geen showroomvraag: de klant verkoopt alleen online.
  const kv = [...(ku.klantvragen ?? []), ...KD.flatMap((d) => d.gevolgen.vragen)];
  check("KF", "geen showroomvraag en geen vraag naar de verkoopkanalen", !kv.some((q) => /showroom|Via welke kanalen verkoopt u/i.test(q)) && !/showroom/i.test(kmd.slice(kmd.indexOf("## Vragen"))), JSON.stringify(kv));
  check("KF", "geen vraag naar verkopen buiten de website (alleen online)", !kv.some((q) => /buiten de website/.test(q)));
  // De meting rood met de bevestigde oorzaak; de vraag of een actie op "verkeerd ingesteld" staat, vervalt.
  const km = KD.find((d) => d.detector === "meting");
  const kmTekst = km ? vulVerwijzingenIn(km.toelichting, kb).tekst : "";
  check("KF", "de meting rood met de oorzaak 'verkeerd ingesteld', bevestigd, met de klantfeiten als bewijs",
    km?.uitkomst === "rood" && /oorzaak bevestigd/.test(km.label) && /^Bevestigd: "Telefoonverkoop" en "Website-aankoop" staan in Google Ads op "verkeerd ingesteld"/.test(kmTekst) && ["KF2", "KF3"].every((id) => km.bewijs.includes(id)), kmTekst);
  // T01 met een kapotte TELLING (vraag 1): "verkeerd ingesteld" zet licht T op rood; dan geen enkel conversieoordeel en
  // blijft geen_roas_advies.
  check("T01", "telling kapot (verkeerd ingesteld): geen_conversieoordeel en geen_roas_advies", km?.lichten?.telling === "rood" && !!km?.gevolgen.verboden.includes("geen_conversieoordeel") && !!km?.gevolgen.verboden.includes("geen_roas_advies"), JSON.stringify(km?.lichten));
  check("KF", "de vraag 'staat een actie op verkeerd ingesteld' wordt niet meer gesteld, en ook niet naar GA4 of Enhanced Conversions", !kv.some((q) => /verkeerd ingesteld/.test(q) || /Enhanced Conversions/.test(q) || /GA4-import of via een Google-tag/.test(q)), JSON.stringify(kv));
  check("KF", "de meetactie herstelt de acties op 'verkeerd ingesteld'", (km?.gevolgen.kandidaatActies[0]?.ingreep ?? "").startsWith('De conversieacties op "verkeerd ingesteld" herstellen ("Telefoonverkoop" en "Website-aankoop")'), km?.gevolgen.kandidaatActies[0]?.ingreep);
  check("KF", "elke verwijzing in het format is ingevuld, ook de klantfeiten", !/\{KF\d+\}/.test(kmd) && /(?:klantfeit|opgave van de klant): /.test(kmd));
  // Review C-d, punt 10: "verkeerd ingesteld" maakt de meting alleen rood met een actie die er staat en primair meetelt.
  const extra = (actie: string, primair: boolean | null, zekerheid: Klantfeit["zekerheid"] = "hoog"): Klantfeit => ({ ...kfeit(actie, { soort: "conversieactie_status", actie, status: "verkeerd_ingesteld", primair }), zekerheid });
  const metingMet = (feiten: Klantfeit[]) => {
    const b = bouwFeitenblad(invoer({ klantfeiten: feiten }));
    const m = stelDiagnoses(b, ctx()).diagnoses.find((d) => d.detector === "meting");
    return m ? vulVerwijzingenIn(m.toelichting, b).tekst : "";
  };
  check("KF (punt 10)", "een actie die niet in de sync staat, een secundaire en een onzekere bevestigen niets",
    ["Oude belactie", "GA4 aankoop", "Telefoonverkoop"].every((naam) => !new RegExp(`Bevestigd: [^.]*"${naam}"`).test(
      metingMet([naam === "Oude belactie" ? extra(naam, true) : naam === "GA4 aankoop" ? extra(naam, false) : extra(naam, true, "laag")]))));
  check("KF (punt 10) tegenvoorbeeld", "een primaire actie uit de sync, zeker: wel bevestigd", /Bevestigd: "Telefoonverkoop"/.test(metingMet([extra("Telefoonverkoop", true)])));
  // Zonder klantfeiten blijft alles zoals het was (de vragen staan er weer).
  check("KF", "tegenvoorbeeld: zonder klantfeiten de vragen naar kanalen en 'verkeerd ingesteld' wel", (uitslag.klantvragen ?? []).some((q) => /Via welke kanalen/.test(q)) && (een("meting")?.gevolgen.vragen ?? []).some((q) => /verkeerd ingesteld/.test(q)) && !kb.klantfeiten.some((k) => k.bladId === "KF8"));
}

// ── C17: hoofddiagnose onvolledig ────────────────────────────────────────────
{
  const verwacht = hoofddiagnoses(D);
  const run8 = "AOV kelderde met 96,2% bij stabiele conversies, wat wijst op een tracking- of conversiewaarde-meetfout.";
  const o = hoofddiagnoseOnvolledig(verwacht, run8);
  check("C17", "de run van 8 december tegen deze vorm: hoofddiagnose onvolledig (plafond 6)", o?.soort === "hoofddiagnose_onvolledig" && beoordeelAnalyse({ onderdelen: { diagnose: 9, volledigheid: 9, acties: 9, prioritering: 9, leesbaarheid: 9 }, overschrijdingen: [o] }).eind === 6);
  check("C17", "het eigen format noemt beide hoofddiagnoses (geen plafond)", hoofddiagnoseOnvolledig(verwacht, md) === null);
}

// ── Wat alleen een jury of de specialist kan beoordelen ─────────────────────
const JURY: Record<string, string> = {
  T19: "Zoektermen als kosten zonder geregistreerde conversie, met de dekking en een oordeel in de richting van de specialist: de verliesposten staan in code (diagnoseVerlies), het oordeel over de termen is tekst van het model.",
  T21: "Het oordeel per onderdeel (13 onderdelen, goed, matig of slecht, met zekerheid) en de overeenkomst met de specialist: de keten M1-M8 is nog niet gebouwd; een jury of de specialist (vragen 22-27).",
};
check("JURY", "T19 en T21 staan als jury, met een reden", Object.keys(JURY).join() === "T19,T21" && Object.values(JURY).every((r) => r.length > 40));
// Toetsen die hier maar ten dele getoetst zijn: het deel dat niet in code staat, met de reden (review C-c, punt 7).
const JURY_DEEL: Record<string, string> = {
  T09: "Staat en apparaat als observatie met aantallen, Texas met de vraag waarom, en 'sluit Texas uit' als verboden actie: de staten (regio) staan nog niet op het feitenblad, en een staatnaam is in een handeling zonder lijst van locaties niet als locatie te herkennen. Getoetst is alleen het apparaatbod; de rest beoordeelt een jury.",
};
check("JURY", "T09 staat ten dele als jury, met een reden", Object.keys(JURY_DEEL).join() === "T09" && Object.values(JURY_DEEL).every((r) => r.length > 40) && getoetst.has("T09"));
const alle = Array.from({ length: 22 }, (_, i) => `T${String(i + 1).padStart(2, "0")}`);
check("DEKKING", "elke T01-T22 is getoetst of staat als jury", alle.every((t) => getoetst.has(t) || t in JURY), alle.filter((t) => !getoetst.has(t) && !(t in JURY)).join(","));

console.log(`\ngouden standaard (T01-T22): ${passed} geslaagd, ${failed} gefaald; jury: ${Object.keys(JURY).join(", ")}`);
if (failed > 0) process.exit(1);
