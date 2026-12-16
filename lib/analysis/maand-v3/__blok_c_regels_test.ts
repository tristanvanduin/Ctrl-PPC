// Test: blok C-a van de maandanalyse, de regels uit de gouden standaard die geen nieuwe data vragen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__blok_c_regels_test.ts
//
// De gouden standaard van een specialist voor een meubelwebshop (dure producten, orderwaarde rond 5k)
// legde naast de maandanalyse van 8 december waar die tekortschoot. Per C-nummer een test op de vorm
// van dat account (__lf_vorm.ts, geanonimiseerd: Alfa, Beta, Gamma, ...) en een tegenvoorbeeld:
//
//   C12  woordkeus: "wijziging", niet "ombouw"; geen showroom aannemen
//   C2   de acties in lagen: meting, feed, doelgroepen, structuur; hygiëne ernaast
//   C8   een prestatieoordeel ook over meer dan een maand (MoM mag blijven)
//   C10  verboden acties (RSA's in bulk, verwijderen zonder resultaat, samenvoegen zonder voorwaarde,
//        budget weg op een lage ROAS bij een rode meting)
//   C14  hooguit twee hoofddiagnoses; een bijzaak nooit
//   C9   de vaste vragen aan de klant, alleen wat het blad niet weet
//   C11  per actie: waarom nu zo, conflicten, bij succes, bij mislukking
//   C15  PMax als aanvulling "zodra de meting groen is", niet "nooit" en niet "nu"
//
// Zonder de wijzigingen van blok C faalt elk blok hieronder: de meting-vraag noemde een showroom, de
// evaluatie heette "ombouw", de acties stonden in de volgorde van de synthese, een oordeel op één maand
// bleef kaal staan, "herschrijf alle RSA's" kwam door, er was geen hoofddiagnose, de marge werd alleen
// zonder doel gevraagd, een actie had geen terugweg, en PMax kwam niet voor.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { diagnosePmax, koppelDiagnoses, PMAX_OBJECT, stelDiagnoses, vasteKlantvragen, type AccounttypeUitslag } from "./diagnose";
import { bijzaakAlsHoofd, filterTekst, herstelWoordkeus, LENS_ALLEEN_RICHTING, LENS_KANTTEKENING, LENS_KANTTEKENING_LEADS, LENS_KANTTEKENING_METING, oordeelZonderLens, pasDiagnosepoortToe, poortOordeel, toetsZin } from "./diagnosepoort";
import {
  ACTIES_KOP, DIAGNOSES_KOP, hoofddiagnoses, kiesActies, kiesVragen, MAX_HOOFDDIAGNOSES, MAX_VRAGEN, NIET_DOEN_KOP, renderKlantFormat, speeltRegels, UITGEWERKT_KOP, VRAGEN_KOP, WAAROM_NIET_GENOEMD,
} from "./format";
import { DOELVRAAG } from "./diagnose";
import { KETEN, kostNietsEnStuurtNiet, LAAG_RANG, laagVoorHandeling, naActie, sorteerOpLaag, wachtOpMeetfix, type ActieLaag } from "./actielagen";
import type { Diagnose } from "./diagnose-types";
import { keurActie, verbodenActie } from "@/lib/analysis/actiepoort";
import type { FinalSopRecommendation, ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { ALFA, BETA, GAMMA, OVERIG, diagnoseContext as ctx, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const blad = bouwFeitenblad(lfDiagnoseInvoer());
const uitslag = stelDiagnoses(blad, ctx());
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;
const van = (detector: string) => D.filter((d) => d.detector === detector);
const rec = (object: string, handeling: string, extra: Partial<FinalSopRecommendation> = {}): FinalSopRecommendation & { bronstap: number } => ({
  bronstap: 13, route: "containment", object, handeling,
  doel: "Minder kosten zonder conversies.", meet_via: "Kosten en conversies", voorwaarde: "Wijzig niets anders in dezelfde twee weken.",
  beslisregel: `Als ${object} niet verbetert, dan terugdraaien.`, risico: "Minder bereik.", ...extra,
});
const stap = (over: Partial<ParsedStepOutput>): ParsedStepOutput => ({
  stepNumber: 1, stepName: "x", status: "OK", narrative: "", step_conclusion: "", log_entries: [], findings: [], actions: [], ...over,
} as ParsedStepOutput);

// ── C12: woordkeus en premissen ──────────────────────────────────────────────

console.log("C12 woordkeus");
const tekstVan = (d: Diagnose) => JSON.stringify({ ...d, gevolgen: { ...d.gevolgen, verboden: [], verplicht: [] } });
check("C12: geen diagnose noemt een showroom zonder dat de klant hem bevestigde", !D.some((d) => /showroom/i.test(tekstVan(d))), D.filter((d) => /showroom/i.test(tekstVan(d))).map((d) => d.id).join(","));
check("C12: de meetvraag noemt telefoon en offerte als verkoopkanaal", van("meting")[0].gevolgen.vragen.some((q) => /telefoon, offerte of CRM/.test(q)));
check("C12: geen 'ombouw' of 'herstructurering' in de diagnoses", !D.some((d) => /ombouw|herstructurering|herbouw/i.test(tekstVan(d))));
check("C12: de evaluatie heet 'wijziging'", van("wijzigingen")[0].gevolgen.kandidaatActies.some((k) => /wijziging die nog loopt/.test(k.waarom)));
const metShowroom = stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx({ bedrijf: { showroom: true } })).diagnoses;
check("C12 tegenvoorbeeld: een bevestigde showroom mag in de meetvraag", metShowroom.find((d) => d.detector === "meting")!.gevolgen.vragen.some((q) => /showroom/.test(q)));
check("C12: zonder bevestiging het verbod geen_showroom_aannemen, met bevestiging niet",
  van("accounttype")[0].gevolgen.verboden.includes("geen_showroom_aannemen") && !metShowroom.some((d) => d.gevolgen.verboden.includes("geen_showroom_aannemen")));
const oordeel = poortOordeel(D);
check("C12 poort: 'we importeren de showroomverkopen' als feit: weg", toetsZin("We importeren de showroomverkopen naar Google.", oordeel) === "showroom_zonder_feit");
check("C12 poort: 'klanten bezoeken de showroom na de klik': weg", toetsZin("Veel klanten bezoeken de showroom na de klik.", oordeel) === "showroom_zonder_feit");
// Review C-a, punt 2: "als" is in het Nederlands overal; alleen als voorwaarde laat het de zin staan.
check("C12 poort: 'importeer de showroomverkopen als offline conversies' (T12): weg", toetsZin("Importeer de showroomverkopen als offline conversies.", oordeel) === "showroom_zonder_feit");
check("C12 poort: 'pas in de showroom, net als bij andere meubelzaken': weg", toetsZin("Klanten kopen vaak pas in de showroom, net als bij andere meubelzaken.", oordeel) === "showroom_zonder_feit");
check("C12 poort: 'als u een showroom heeft' blijft (voorwaarde met onderwerp)", toetsZin("Importeer de showroomverkopen als u een showroom heeft.", oordeel) === null);
check("C12 poort: als vraag blijft het", toetsZin("Is er een showroom, en komen die verkopen terug in Google?", oordeel) === null);
check("C12 poort: als voorwaarde blijft het", toetsZin("Als er een showroom is, zet die verkopen dan terug.", oordeel) === null);
check("C12 poort: ontkend blijft het", toetsZin("Er is geen showroom bekend.", oordeel) === null);
check("C12 poort tegenvoorbeeld: met een bevestigde showroom blijft de zin", toetsZin("We importeren de showroomverkopen naar Google.", poortOordeel(metShowroom)) === null);
check("C12 woordkeus: 'de ombouw van 1 december' wordt 'de wijziging'", herstelWoordkeus("De ombouw van 1 december loopt nog.") === "De wijziging van 1 december loopt nog.");
check("C12 woordkeus: 'de herstructurering van 1 december' wordt 'de wijziging'", herstelWoordkeus("Evalueer eerst de herstructurering van 1 december.") === "Evalueer eerst de wijziging van 1 december.");
check("C12 woordkeus: meervoud 'recente herstructureringen'", herstelWoordkeus("De recente herstructureringen zijn klein.") === "De recente wijzigingen zijn klein.");
check("C12 woordkeus tegenvoorbeeld: het werkwoord 'ombouwen' blijft", herstelWoordkeus("We gaan de campagnes op 1 december ombouwen naar een nieuwe opzet.") === null);
check("C12 woordkeus tegenvoorbeeld: zonder datum of 'recent' (advies, geen eigen wijziging) blijft het", herstelWoordkeus("Een herstructurering van de campagnes is nodig.") === null);
const woordUit = pasDiagnosepoortToe(stap({ narrative: "De ombouw van 1 december is nog te vers om te beoordelen." }), D);
check("C12 poort op de stap: hersteld, met het rapport", woordUit.stap.narrative === "De wijziging van 1 december is nog te vers om te beoordelen." && (woordUit.rapport.hersteld ?? []).some((h) => h.regel === "woordkeus"), woordUit.stap.narrative);

// ── C2: de lagen van ingrijpen ───────────────────────────────────────────────

console.log("C2 lagen");
// Eigenaar, vraag 6 (10 dec 2026), keuze B: wat mag vóór de meetfix.
check("vraag 6 +: 'Lijsten met productkijkers aanmaken' bij een rode meting: nu", wachtOpMeetfix("Lijsten met productkijkers aanmaken", true) === null && kostNietsEnStuurtNiet("Lijsten met productkijkers aanmaken"));
check("vraag 6 +: kopers uitsluiten en doelgroepen op observatie kosten niets", kostNietsEnStuurtNiet("Kopers uitsluiten in de remarketing") && kostNietsEnStuurtNiet("Doelgroepen op observatie zetten in Search"));
check("vraag 6 -: 'Budget remarketing verhogen' bij een rode meting: na de meetfix", wachtOpMeetfix("Budget remarketing verhogen", true) === "na de meetfix; nu voorbereiden" && !kostNietsEnStuurtNiet("Budget remarketing verhogen"));
check("vraag 6 -: een nieuwe Performance Max of Shopping-campagne bij een rode meting: na de meetfix", wachtOpMeetfix("Start een Performance Max-campagne", true) !== null && wachtOpMeetfix("Een nieuwe Shopping-campagne opzetten", true) !== null);
check("vraag 6: bij een groene meting wacht niets op de meetfix", wachtOpMeetfix("Budget remarketing verhogen", false) === null);
check("vraag 6: een bodaanpassing (geen budget, geen nieuwe campagne) wacht niet", wachtOpMeetfix("Verlaag het bod op mobiel met 10%", true) === null);
const laagGevallen: Array<[string, ActieLaag]> = [
  ["Controleer welke conversieacties primair tellen", "meting"],
  ["Zet Enhanced Conversions aan via de tag", "meting"],
  ["Voeg custom labels toe aan de feed op marge", "feed"],
  ["Verbeter de producttitels", "feed"],
  ["Breid remarketing uit met RLSA op Search", "doelgroepen"],
  ["Start Performance Max als aanvulling", "doelgroepen"],
  ["Voeg Alfa en Beta samen tot één campagne", "structuur"],
  ["Sluit irrelevante zoektermen uit met een lijst", "hygiene"],
  ["Verhoog het dagbudget met 15%", "bijsturing"],
  ["Evalueer de wijziging van 1 december", "evaluatie"],
  // Review C-a, punt 6: de laag volgt het werkwoord en zijn object, niet een los woord.
  ["Verlaag het budget van Alfa; let op de meting", "bijsturing"],
  ["Pauzeer Alfa tot de tracking hersteld is", "bijsturing"],
  ["Zodra de meting klopt: voeg Alfa en Beta samen", "structuur"],
  ["Pas na de feed, voeg Alfa en Beta samen", "structuur"],
  ["Pauzeer Remarketing #2", "bijsturing"],
  ["Herschrijf de titels van de RSA's", "hygiene"],
  ["Herschrijf de producttitels in de feed", "feed"],
  ["Combineer Alfa en Beta in één campagne", "structuur"],
  ["Alfa en Beta worden samengevoegd tot één campagne", "structuur"],
  ["Pauzeer producten zonder verkoop in Gamma", "feed"],
];
for (const [h, l] of laagGevallen) check(`C2: "${h}" is ${l}`, laagVoorHandeling(h) === l, laagVoorHandeling(h));
check("C2: het object telt alleen als de handeling niets plaatst", laagVoorHandeling("Kijk de lijsten na", "Remarketing #2") === "doelgroepen" && laagVoorHandeling("Pauzeer de campagne", "Remarketing #2") === "bijsturing");
check("C2: de keten is meting, feed, doelgroepen, structuur", KETEN.join(",") === "meting,feed,doelgroepen,structuur");
check("C2: hygiëne staat naast de keten, voor de structuur", LAAG_RANG.hygiene > LAAG_RANG.doelgroepen && LAAG_RANG.hygiene < LAAG_RANG.structuur);
// De synthese koos ze in de verkeerde volgorde: structuur, doelgroepen, feed.
const omgekeerd = kiesActies({
  aanbevelingen: [
    rec(ALFA, "Voeg Alfa en Beta samen zodra de meting klopt"),
    rec("Remarketing #2", "Breid remarketing uit met dynamische advertenties"),
    rec(GAMMA, "Voeg custom labels toe aan de feed op marge"),
  ],
  diagnoses: D,
});
const lagen = omgekeerd.rijen.map((r) => r.laag);
const ketenRang = omgekeerd.rijen.filter((r) => KETEN.includes(r.laag)).map((r) => LAAG_RANG[r.laag]);
check("C2: geen latere ketenlaag boven een eerdere", ketenRang.every((x, i) => i === 0 || ketenRang[i - 1] <= x), lagen.join(" > "));
check("C2: de meting eerst, de structuur laatst", lagen[0] === "meting" && lagen.at(-1) === "structuur", lagen.join(" > "));
const structuurRij = omgekeerd.rijen.find((r) => r.laag === "structuur")!;
const doelgroepRij = omgekeerd.rijen.find((r) => r.laag === "doelgroepen")!;
check("C2: de structuur krijgt 'na actie ...' met de eerdere lagen", /^na actie 1, 2 en 3 \(meting, feed, doelgroepen en remarketing\)/.test(structuurRij.wanneer), structuurRij.wanneer);
// Review C-a, punt 7: de specialist zet feed en remarketing op "snel", alleen de structuur op "pas na de rest".
check("C2: de doelgroepen staan na de feed, maar wachten er niet op", omgekeerd.rijen.indexOf(doelgroepRij) > omgekeerd.rijen.findIndex((r) => r.laag === "feed") && !/na actie/.test(doelgroepRij.wanneer), doelgroepRij.wanneer);
check("C2 tegenvoorbeeld: alleen de structuur krijgt 'na actie'", omgekeerd.rijen.filter((r) => r.laag !== "structuur").every((r) => !/na actie/.test(r.wanneer)), omgekeerd.rijen.map((r) => r.wanneer).join(" | "));
const lfZonderStappen = kiesActies({ aanbevelingen: [], diagnoses: D });
const feedRij = lfZonderStappen.rijen.find((r) => r.laag === "feed");
check("C2 op de LF-vorm: de feed zegt niet 'na actie 1 (meting); nalopen nu'", !!feedRij && !/na actie/.test(feedRij.wanneer) && /^nalopen nu/.test(feedRij.wanneer), feedRij?.wanneer);
check("C2: sorteerOpLaag is stabiel binnen een laag", sorteerOpLaag([{ laag: "hygiene" as ActieLaag, n: 1 }, { laag: "meting" as ActieLaag, n: 2 }, { laag: "hygiene" as ActieLaag, n: 3 }]).map((x) => x.n).join() === "2,1,3");
check("C2: naActie zonder eerdere ketenactie is leeg", naActie([{ laag: "structuur" as ActieLaag }], 0) === null);
const md = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: omgekeerd, onbesprokenVerliesposten: [], blad, vasteVragen: uitslag.klantvragen });
check("C2: de tabel toont de laag", md.includes("| # | Laag | Campagne |") && /\| 1 \| meting \|/.test(md));

// ── C8: een lens breder dan een maand ───────────────────────────────────────

console.log("C8 lens");
check("C8: 'de CPA van Alfa is te hoog' is een oordeel zonder lens", oordeelZonderLens(`De CPA van ${ALFA} is te hoog.`) === "cpa");
check("C8: alleen maand op maand is geen bredere lens", oordeelZonderLens("De CPA is te hoog: +20% maand op maand.") === "cpa");
check("C8: 'verlieslatend' is een oordeel over het rendement", oordeelZonderLens("Het account is verlieslatend.") === "roas");
check("C8 tegenvoorbeeld: met twaalf maanden erbij is er een lens", oordeelZonderLens("De CPA is te hoog, ook over twaalf maanden.") === null);
check("C8 tegenvoorbeeld: jaar op jaar is een lens", oordeelZonderLens("De ROAS is slecht, ook jaar op jaar.") === null);
check("C8 tegenvoorbeeld: een beschrijving zonder oordeel", oordeelZonderLens("De CPA daalde 31,4% maand op maand.") === null);
check("C8 tegenvoorbeeld: een vraag", oordeelZonderLens("Is de CPA te hoog?") === null);
check("C8 tegenvoorbeeld: 'slechts' is geen oordeel", oordeelZonderLens("Er waren slechts 3 conversies.") === null);
// Run van 8 december: "Laat zien of [campagne] weer rendabel kan worden" is een doel, geen oordeel.
check("C8 tegenvoorbeeld: 'of de campagne weer rendabel kan worden' is geen oordeel", oordeelZonderLens("Laat zien of de campagne weer rendabel kan worden.") === null);
const lensUit = pasDiagnosepoortToe(stap({
  narrative: "De kosten per conversie van het account zijn te hoog.",
  step_conclusion: `De CPA van ${OVERIG} is te hoog.`,
  findings: [{ entity_name: ALFA, cause: "Deze campagne presteert slecht op CPA." } as ParsedStepOutput["findings"][number]],
  actions: [{ actie: `Verlaag het bod van ${ALFA}: de CPA is te hoog.`, campagne: ALFA, verwachte_impact: "" } as ParsedStepOutput["actions"][number]],
}), D, blad);
check("C8: het accountoordeel krijgt de twaalf maanden erbij, met 'account'", /^De kosten per conversie van het account zijn te hoog\. Over 12 maanden t\/m november 2026, account: CPA US\$\s?[\d.,]+\.$/.test(lensUit.stap.narrative), lensUit.stap.narrative);
const esc = (t: string) => t.replace(/[[\]]/g, "\\$&");
check("C8: het oordeel over een campagne krijgt de langste som van die campagne, bij naam", new RegExp(`^De CPA van ${esc(OVERIG)} is te hoog\\. Over \\d+ maanden t/m november 2026, ${esc(OVERIG)}: CPA US\\$\\s?[\\d.,]+\\.$`).test(lensUit.stap.step_conclusion), lensUit.stap.step_conclusion);
check("C8: een bevinding gebruikt haar eigen campagne, bij naam", new RegExp(`^Deze campagne presteert slecht op CPA\\. Over \\d+ maanden t/m november 2026, ${esc(ALFA)}: CPA US\\$\\s?[\\d.,]+\\.$`).test(lensUit.stap.findings[0].cause ?? ""), lensUit.stap.findings[0].cause ?? "");
check("C8: de acties krijgen geen lens", lensUit.stap.actions[0].actie === `Verlaag het bod van ${ALFA}: de CPA is te hoog.`);
check("C8: het rapport noemt de herstellingen", (lensUit.rapport.hersteld ?? []).filter((h) => h.regel === "lens_breder_dan_maand").length === 3);
const zonderBlad = pasDiagnosepoortToe(stap({ narrative: "Het account presteert slecht op CPA." }), D);
check("C8: zonder blad de kanttekening dat het op één maand rust", zonderBlad.stap.narrative === `Het account presteert slecht op CPA. ${LENS_KANTTEKENING}`, zonderBlad.stap.narrative);
// Eigenaar, vraag 1 (10 dec 2026): hier is de WAARDE kapot en de telling niet. Dan mag de ROAS als richting over minstens
// drie maanden: de som over twaalf maanden komt erachter, met "alleen als richting". Was: geen getal, alleen de reden.
// Op deze vorm telt de kolom Conversies ook leads (geen_roas_als_rendement): dat gaat voor, ook over drie maanden is de ROAS
// dan geen rendement. De richting toetsen we dus zonder dat verbod.
check("C8: bij leads in de kolom gaat de leadkanttekening voor de richting", pasDiagnosepoortToe(stap({ narrative: "Het account is verlieslatend." }), D, blad).stap.narrative === `Het account is verlieslatend. ${LENS_KANTTEKENING_LEADS}`);
const zonderLeads = D.map((d) => ({ ...d, gevolgen: { ...d.gevolgen, verboden: d.gevolgen.verboden.filter((x) => x !== "geen_roas_als_rendement") } }));
const richting = pasDiagnosepoortToe(stap({ narrative: "Het account is verlieslatend." }), zonderLeads, blad);
check("C8: een ROAS-oordeel bij een kapotte waarde krijgt de som over twaalf maanden, alleen als richting (vraag 1)", richting.stap.narrative.startsWith("Het account is verlieslatend. Over 12 maanden t/m november 2026, account: ROAS") && richting.stap.narrative.endsWith(LENS_ALLEEN_RICHTING) && (richting.rapport.hersteld ?? []).some((h) => h.regel === "roas_per_maand"), richting.stap.narrative);
// Is de TELLING kapot, dan blijft het zonder getal, met de reden (A-01).
const tellingRood = D.map((d) => (d.detector === "meting" ? { ...d, gevolgen: { ...d.gevolgen, verboden: [...d.gevolgen.verboden, "geen_conversieoordeel" as const] } } : d));
check("C8: bij een kapotte telling geen ROAS-getal, wel de reden (A-01)", pasDiagnosepoortToe(stap({ narrative: "Het account is verlieslatend." }), tellingRood.map((d) => ({ ...d, gevolgen: { ...d.gevolgen, verboden: d.gevolgen.verboden.filter((x) => x !== "geen_roas_als_rendement") } })), blad).stap.narrative === `Het account is verlieslatend. ${LENS_KANTTEKENING_METING}`);
// Review C-a, punt 4.
const lensVan = (t: string, diag = D) => pasDiagnosepoortToe(stap({ narrative: t }), diag, blad).stap.narrative;
check("C8: een campagne die het blad niet kent ('Alfa' voor 'Campagne Alfa [TOF]'): de kanttekening, geen accountcijfer",
  lensVan("Alfa heeft een te hoge CPA.") === `Alfa heeft een te hoge CPA. ${LENS_KANTTEKENING}`, lensVan("Alfa heeft een te hoge CPA."));
check("C8: 'de campagnes' zonder naam: de kanttekening, geen accountcijfer", lensVan("De campagnes zijn te duur per conversie, de CPA is te hoog.") === `De campagnes zijn te duur per conversie, de CPA is te hoog. ${LENS_KANTTEKENING}`);
const tabel = "| Alfa | CPA te hoog | slecht |";
check("C8: een tabelregel blijft heel", lensVan(`Overzicht:\n${tabel}`) === `Overzicht:\n${tabel}`, lensVan(`Overzicht:\n${tabel}`));
check("C8: een kop blijft heel", lensVan("# De CPA is te hoog") === "# De CPA is te hoog");
const vier = lensVan("De CPA van het account is te hoog. Het account heeft een slechte CPA. De kosten per conversie zijn te hoog. Ook de CPA is te hoog.");
check("C8: vier oordelen over hetzelfde: één aanvulling", (vier.match(/Over 12 maanden/g) ?? []).length === 1, vier);
check("C8: een ontkenning is geen oordeel", oordeelZonderLens(`${ALFA} is niet verlieslatend.`) === null && oordeelZonderLens("De CPA is niet te hoog.") === null);
check("C8: 'zonder conversies' is geen ontkenning", oordeelZonderLens("De campagne zonder conversies is te duur per conversie, de CPA is te hoog.") === "cpa");
const leadDiag = D.map((d) => (d.detector === "meting" ? { ...d, uitkomst: "groen" as const } : d.detector === "accounttype" && d.regel === "A-03" ? { ...d, gevolgen: { ...d.gevolgen, verboden: [...d.gevolgen.verboden, "geen_roas_als_rendement" as const] } } : d));
check("C8: bij leads (geen_roas_als_rendement) geen ROAS-getal, wel de reden", lensVan("Het account is verlieslatend.", leadDiag) === `Het account is verlieslatend. ${LENS_KANTTEKENING_LEADS}`, lensVan("Het account is verlieslatend.", leadDiag));
check("C8 tegenvoorbeeld: zonder lead-verbod en met een groene meting wel het ROAS-getal", /Over 12 maanden t\/m november 2026, account: ROAS/.test(lensVan("Het account is verlieslatend.", leadDiag.map((d) => ({ ...d, gevolgen: { ...d.gevolgen, verboden: d.gevolgen.verboden.filter((v) => v !== "geen_roas_als_rendement") } })))));
check("C8: filterTekst zonder lens-optie verandert niets aan oordelen", filterTekst("De CPA is te hoog.", poortOordeel(D), []) === "De CPA is te hoog.");
const metLens = "De CPA is hoger dan de mediaan van twaalf maanden, en ook maand op maand gestegen.";
check("C8 tegenvoorbeeld: een zin met een lens blijft ongewijzigd", pasDiagnosepoortToe(stap({ narrative: metLens }), D, blad).stap.narrative === metLens);

// ── C10: verboden acties ─────────────────────────────────────────────────────

console.log("C10 verboden acties");
const verbod = (t: string, rood = false) => verbodenActie(t, { metingRood: rood })?.regel ?? null;
check("C10: 'herschrijf alle RSA's' is verboden", verbod(`Herschrijf alle RSA's in ${ALFA}`) === "rsa_bulk_herschrijven");
check("C10: 'vervang de advertentieteksten in bulk' is verboden", verbod("Vervang de advertentieteksten in bulk door nieuwe koppen") === "rsa_bulk_herschrijven");
check("C10 tegenvoorbeeld: één RSA herschrijven mag", verbod("Herschrijf de RSA van Delta met merkkoppen") === null);
check("C10 tegenvoorbeeld: alle koppen van één RSA mag", verbod("Herschrijf alle koppen van de merk-RSA in Delta") === null);
check("C10: zoekwoorden zonder conversies verwijderen is verboden", verbod("Verwijder alle zoekwoorden zonder conversies") === "verwijderen_zonder_resultaat");
check("C10 tegenvoorbeeld: zoekwoorden zonder conversies pauzeren mag", verbod("Pauzeer zoekwoorden zonder conversies in de laatste 90 dagen") === null);
check("C10: producten zonder verkoop verwijderen is verboden", verbod("Verwijder producten zonder verkopen uit de campagne") === "producten_verwijderen");
check("C10: producten zonder verkoop uitsluiten is verboden", verbod("Sluit producten zonder verkoop uit in Gamma") === "producten_verwijderen");
check("C10 tegenvoorbeeld: producten zonder verkoop in een eigen bucket mag", verbod("Zet producten zonder verkoop in een eigen bucket met een laag bod") === null);
check("C10: samenvoegen zonder voorwaarde is verboden", verbod("Voeg Alfa en Beta samen tot één campagne") === "samenvoegen_zonder_voorwaarde");
check("C10 tegenvoorbeeld: samenvoegen met voorwaarde mag", verbod("Voeg Alfa en Beta samen zodra de meting klopt") === null);
check("C10: budget weg van laag-renderende campagnes bij een rode meting is verboden", verbod("Verschuif budget weg van laag-renderende campagnes", true) === "budget_weg_op_lage_roas");
check("C10: budget verlagen op een lage ROAS bij een rode meting is verboden", verbod("Verlaag het budget van Beta vanwege de lage ROAS", true) === "budget_weg_op_lage_roas");
check("C10 tegenvoorbeeld: met een groene meting mag het", verbod("Verlaag het budget van Beta vanwege de lage ROAS", false) === null);
// Review C-a, punt 1: de aanbevolen vervanging mag nooit zelf geweigerd worden.
for (const t of [
  "Pauzeer de zoekwoorden zonder conversies in plaats van ze te verwijderen.",
  "Verwijder dubbele zoekwoorden en pauzeer zoekwoorden zonder conversies.",
  "Zet producten zonder verkoop in een eigen bucket; niet uitsluiten.",
  "Voeg Alfa en Beta niet samen.",
  "Voeg Alfa en Beta niet samen voordat de meting klopt.",
  "Verwijder het zoekwoord 'leren bank goedkoop' zonder conversies uit Alfa.",
  "Verwijder zoekwoorden zonder vertoningen in Alfa.",
  "Vervang in alle advertenties de oude prijs door de nieuwe.",
  "Voeg Alfa en Beta samen na de piek in januari.",
  "Voeg Alfa en Beta samen na januari.",
  "Voeg Alfa en Beta samen na evaluatie van de wijziging.",
  "Onderzoek of Alfa en Beta samengevoegd kunnen worden.",
]) check(`C10 tegenvoorbeeld: "${t}" gaat door`, verbod(t, true) === null, String(verbod(t, true)));
// Review C-a, punt 3: wat te weinig gevangen werd.
const moetWeg: Array<[string, string, boolean]> = [
  ["Alfa en Beta worden samengevoegd tot één campagne.", "samenvoegen_zonder_voorwaarde", false],
  ["Combineer Alfa en Beta in één campagne.", "samenvoegen_zonder_voorwaarde", false],
  ["Breng Alfa en Beta onder in één campagne.", "samenvoegen_zonder_voorwaarde", false],
  ["Pauzeer Alfa: de ROAS ligt onder 1.", "budget_weg_op_lage_roas", true],
  ["Haal budget weg bij Alfa, die verlieslatend draait.", "budget_weg_op_lage_roas", true],
  ["Verschuif budget van Alfa (ROAS 0,8) naar Beta.", "budget_weg_op_lage_roas", true],
  ["Maak nieuwe RSA's voor alle advertentiegroepen en pauzeer de oude.", "rsa_bulk_herschrijven", false],
  ["Verwijder 120 zoekwoorden zonder conversies.", "verwijderen_zonder_resultaat", false],
  ["Zet producten zonder verkoop in een eigen bucket en sluit producten zonder verkoop uit.", "producten_verwijderen", false],
];
for (const [t, regel, rood] of moetWeg) check(`C10: "${t}" is ${regel}`, verbod(t, rood) === regel, String(verbod(t, rood)));
check("C10 tegenvoorbeeld: een onrendabele campagne zonder conversies is geen ROAS-oordeel", verbod("Pauzeer Alfa: onrendabele spend zonder conversies.", true) === null);
check("C10 tegenvoorbeeld: 'geen budget weghalen ondanks de lage ROAS' gaat door", verbod("Haal geen budget weg bij Alfa, ondanks de lage ROAS.", true) === null);
check("C10: onderzoek naar samenvoegen krijgt wel het risico erbij", keurActie({ handeling: "Onderzoek of Alfa en Beta samengevoegd kunnen worden", campagne: null }, { campagnes: [], metingRood: true }).regel === "samenvoegen_met_voorwaarde");
check("C10: ontkend samenvoegen krijgt geen samenvoegvoorwaarde", keurActie({ handeling: "Voeg Alfa en Beta niet samen", campagne: null }, { campagnes: [], metingRood: false }).uitkomst === "door");
const goedeVervanging = kiesActies({ aanbevelingen: [rec(ALFA, "Pauzeer de zoekwoorden zonder conversies in plaats van ze te verwijderen.")], diagnoses: D });
check("C10: de goede vervanging komt in de tabel, niet onder 'niet gedaan'", goedeVervanging.geweigerd.length === 0 && goedeVervanging.rijen.some((r) => /Pauzeer de zoekwoorden/.test(r.ingreep)));
const poort = (t: string, rood = true) => keurActie({ handeling: t, campagne: null }, { campagnes: [], metingRood: rood });
check("C10: de actiepoort weigert met de regel en de reden", poort("Herschrijf alle RSA's").uitkomst === "weg" && poort("Herschrijf alle RSA's").regel === "rsa_bulk_herschrijven" && !!poort("Herschrijf alle RSA's").reden);
check("C10: samenvoegen met voorwaarde krijgt het risico erbij", poort("Voeg Alfa en Beta samen zodra de meting klopt").uitkomst === "voorwaarde" && /risico hoog/.test(poort("Voeg Alfa en Beta samen zodra de meting klopt").voorwaarde ?? ""));
const verbodenKeuze = kiesActies({ aanbevelingen: [rec(GAMMA, "Herschrijf alle RSA's"), rec("Remarketing #2", "Pauzeer Remarketing #2")], diagnoses: D });
check("C10: een verboden aanbeveling komt niet in de tabel", !verbodenKeuze.rijen.some((r) => /RSA/.test(r.ingreep)) && verbodenKeuze.geweigerd.some((g) => g.regel === "rsa_bulk_herschrijven"));
const mdVerboden = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: verbodenKeuze, onbesprokenVerliesposten: [], blad, geweigerdeActies: [{ actie: "Verwijder alle zoekwoorden zonder conversies", object: ALFA, regel: "verwijderen_zonder_resultaat", reden: "Pauzeren." }] });
const nietDoen = mdVerboden.slice(mdVerboden.indexOf(NIET_DOEN_KOP), mdVerboden.indexOf(VRAGEN_KOP));
check("C10: de geweigerde acties staan onder 'Wat we nu bewust niet doen', met de reden", /Voorgesteld, maar niet gedaan: "Herschrijf alle RSA's"/.test(nietDoen) && /Voorgesteld, maar niet gedaan: "Verwijder alle zoekwoorden zonder conversies" \(Campagne Alfa \[TOF\]\)\. Pauzeren\./.test(nietDoen), nietDoen);
// Jury maandrun 12 december 2026, punt 10: hoogstens zes regels bovenaan; de rest staat in de bijlage ("Ook bewust niet").
const nietDoenRegelsBoven = nietDoen.split("\n").filter((r) => r.startsWith("- "));
check("10: hoogstens zes regels 'bewust niet' bovenaan, de rest in de bijlage", nietDoenRegelsBoven.length <= 6 && (nietDoenRegelsBoven.length < 6 || /Ook bewust niet/.test(mdVerboden)), String(nietDoenRegelsBoven.length));
const nietDoenAlles = `${nietDoen}\n${mdVerboden.slice(mdVerboden.indexOf("Ook bewust niet"))}`;
check("C10: de vaste niet-doenlijst van de specialist (samenvoegen, RSA's, zoekwoorden, producten, lage ROAS), bovenaan of in de bijlage",
  /samenvoegen zonder voorwaarde/.test(nietDoenAlles) && /RSA's\) tegelijk herschrijven/.test(nietDoenAlles) && /Zoekwoorden zonder resultaat niet in bulk verwijderen/.test(nietDoenAlles) && /Producten zonder verkoop niet verwijderen/.test(nietDoenAlles) && /lage ROAS zolang de meting rood is/.test(nietDoenAlles), nietDoenAlles);
// Tegenvoorbeeld: alleen Search, groene meting: geen producten- en geen samenvoeg-regel.
const alleenSearch = stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx()).diagnoses.map((d) =>
  d.detector === "meting" ? { ...d, uitkomst: "groen" as const, gevolgen: { ...d.gevolgen, verboden: [] } }
    : d.detector === "accounttype" ? { ...d, gevolgen: { ...d.gevolgen, verboden: d.gevolgen.verboden.filter((x) => x !== "geen_producten_verwijderen") } } : d);
const mdSearch = renderKlantFormat({ cijferregels: [], diagnoses: alleenSearch, acties: kiesActies({ aanbevelingen: [], diagnoses: alleenSearch }), onbesprokenVerliesposten: [], blad });
check("C10 tegenvoorbeeld: zonder Shopping en met een groene meting geen producten- of samenvoegregel", !/Producten zonder verkoop/.test(mdSearch) && !/samenvoegen zonder voorwaarde/.test(mdSearch) && /RSA's\) tegelijk/.test(mdSearch));
// C15 in de actiepoort: PMax starten bij een rode meting krijgt de voorwaarde.
check("C15 poort: PMax starten bij een rode meting: 'zodra de meting groen is'", poort("Start een Performance Max-campagne naast Shopping").uitkomst === "voorwaarde" && /zodra de meting groen is/.test(poort("Start een Performance Max-campagne naast Shopping").voorwaarde ?? ""));
check("C15 poort tegenvoorbeeld: met een groene meting gaat het door", poort("Start een Performance Max-campagne naast Shopping", false).uitkomst === "door");

// ── C14: hoofddiagnoses ──────────────────────────────────────────────────────

console.log("C14 hoofddiagnoses");
// Review C-a, punt 5: bij een rode meting zijn de verliesposten (een CPA-oordeel per campagne, T01) geen
// hoofddiagnose, en het aanbod ook niet: tot de structuurdetector (C1) er is, één hoofddiagnose.
check("C14: op de LF-vorm (meting rood, verlies en aanbod rood): alleen de meting", hoofddiagnoses(D).join(",") === "meting", hoofddiagnoses(D).join(","));
const lfSpeelt = speeltRegels(D, [], 10);
check("C14: de verliesposten staan wel in 'wat speelt', zonder voorvoegsel", lfSpeelt.some((r) => /^- Verliesposten/.test(r)) && !lfSpeelt.some((r) => /Tweede hoofddiagnose/.test(r)), lfSpeelt.join(" | "));
const groeneMeting = D.map((d) => (d.detector === "meting" ? { ...d, uitkomst: "groen" as const } : d));
check("C14 tegenvoorbeeld: met een groene meting zijn de verliesposten wel hoofddiagnose", hoofddiagnoses(groeneMeting)[0] === "verlies", hoofddiagnoses(groeneMeting).join(","));
const structuurDiag: Diagnose = {
  id: "D99", regel: "B-06", detector: "structuur", uitkomst: "rood", label: "versnipperd: zes campagnes met te weinig conversies over vijf maanden",
  toelichting: "", bewijs: ["A1"], zekerheid: "middel", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] },
};
const metStructuur = [...D, structuurDiag];
check("C14: meting en structuur rood: beide hoofddiagnose, in die volgorde", hoofddiagnoses(metStructuur).join(",") === "meting,structuur");
check(`C14: hooguit ${MAX_HOOFDDIAGNOSES}`, hoofddiagnoses(metStructuur).length === MAX_HOOFDDIAGNOSES);
const speelt = speeltRegels(metStructuur, [], 10);
check("C14: 'wat speelt' begint met de twee hoofddiagnoses", /^- Hoofddiagnose: waardemeting/.test(speelt[0] ?? "") && /^- Tweede hoofddiagnose: versnipperd/.test(speelt[1] ?? ""), speelt.slice(0, 3).join(" | "));
check("C14: de verliesposten zijn dan geen hoofddiagnose meer", speelt.some((r) => /^- Verliesposten/.test(r)) && !speelt.some((r) => /hoofddiagnose: verliesposten/i.test(r)));
const bijzaak = { ...structuurDiag, id: "D98", detector: "kwaliteitsscore" as unknown as Diagnose["detector"], label: "kwaliteitsscore laag" };
check("C14: een bijzaak (een detector buiten de lijst) wordt nooit hoofddiagnose, ook rood", !hoofddiagnoses([bijzaak, ...D]).includes(bijzaak.detector) && hoofddiagnoses([bijzaak]).length === 0);
check("C14 poort: 'het grootste probleem is de lage kwaliteitsscore': weg", toetsZin("Het grootste probleem is de lage kwaliteitsscore.", oordeel) === "bijzaak_als_hoofddiagnose");
check("C14 poort: 'de optimalisatiescore is het hoofdprobleem': weg", bijzaakAlsHoofd("De optimalisatiescore van 61% is het hoofdprobleem."));
check("C14 poort: 'de losse uitsluitingen zijn de belangrijkste oorzaak': weg", bijzaakAlsHoofd("De 76k losse uitsluitingen zijn de belangrijkste oorzaak van de verspilling."));
check("C14 poort tegenvoorbeeld: de meting als hoofdprobleem, de QS apart in orde", !bijzaakAlsHoofd("Het grootste probleem is de meting; de kwaliteitsscore is in orde."));
check("C14 poort tegenvoorbeeld: ontkend", !bijzaakAlsHoofd("De kwaliteitsscore is niet het grootste probleem."));
check("C14 poort tegenvoorbeeld: een bijzaak als bijzaak", !bijzaakAlsHoofd("De uitsluitingen staan niet in lijsten; dat is opruimwerk met laag risico."));

// ── C9: vaste klantvragen ────────────────────────────────────────────────────

console.log("C9 klantvragen");
const vragen = uitslag.klantvragen ?? [];
check("C9: de marge en de orderwaarde (meting rood, dus de orderwaarde staat niet op het blad)", vragen.some((q) => /orderwaarde/.test(q) && /brutomarge/.test(q)));
check("C9: de verkoopkanalen (online, telefoon, offerte, showroom)", vragen.some((q) => /telefonisch of op offerte/.test(q)));
check("C9: de herkomst van de titels (Shopping draait)", vragen.some((q) => /producttitels/.test(q)));
check("C9 tegenvoorbeeld: vijf campagnes: geen structuurvraag", !vragen.some((q) => /verdeeld/.test(q)));
check("C9: de A-16-vraag vraagt geen marge meer (dubbel)", !D.some((d) => d.regel === "A-16" && d.gevolgen.vragen.some((q) => /marge/.test(q))));
const at: AccounttypeUitslag = { leads: false, orders: true, shopping: false, pmax: false, gemengd: false };
check("C9: met een structuurdiagnose de vraag waarom deze structuur", vasteKlantvragen(blad, at, {}, { metingGroen: false, structuurDiagnose: true }).some((q) => /verdeeld/.test(q)));
check("C9: groene meting zonder leads: de orderwaarde staat op het blad, alleen de marge", vasteKlantvragen(blad, at, {}, { metingGroen: true, structuurDiagnose: false })[0] === "Welke brutomarge zit er gemiddeld op een verkoop? Pas dan zijn de kosten per verkoop te beoordelen.");
check("C9 tegenvoorbeeld: alles bekend: geen vaste vragen", vasteKlantvragen(blad, { ...at, shopping: true }, { bedrijf: { margeBekend: true, orderwaardeBekend: true, verkoopkanalenBekend: true, structuurToegelicht: true, titelsToegelicht: true } }, { metingGroen: false, structuurDiagnose: true }).length === 0);
check("C9 tegenvoorbeeld: zonder Shopping of PMax geen titelvraag", !vasteKlantvragen(blad, at, {}, { metingGroen: false, structuurDiagnose: false }).some((q) => /titels/.test(q)));
// Acht campagnes met kosten: de structuurvraag zonder structuurdiagnose.
const acht: FeitenInvoer = {
  focusMaand: "2026-11", valuta: "USD",
  account: [{ month: "2026-11-01", cost: 800, conversions: 16, conversions_value: 1600, clicks: 80, impressions: 800 }],
  campagnes: Array.from({ length: 8 }, (_, i) => ({ month: "2026-11-01", campaign_name: `Campagne ${i + 1}`, campaign_type: "SEARCH", cost: 100, conversions: 2, conversions_value: 200, clicks: 10, impressions: 100 })),
};
check("C9: acht campagnes met kosten: de vraag waarom deze structuur", vasteKlantvragen(bouwFeitenblad(acht), at, {}, { metingGroen: true, structuurDiagnose: false }).some((q) => /verdeeld/.test(q)));
// Review C-a, punt 9: hooguit zes, de doelvraag altijd zolang er geen doel is, marge en kanalen vóór de rest.
const lfVragen = kiesVragen(D, vragen);
check(`C9: hooguit ${MAX_VRAGEN} vragen`, MAX_VRAGEN === 6 && lfVragen.vragen.length <= MAX_VRAGEN, String(lfVragen.vragen.length));
check("C9: de doelvraag staat erin (geen doel ingesteld)", lfVragen.vragen.includes(DOELVRAAG), lfVragen.vragen.join(" | "));
check("C9: marge en kanalen staan erin", lfVragen.vragen.some((q) => /brutomarge/.test(q)) && lfVragen.vragen.some((q) => /kanalen verkoopt/.test(q)));
check("C9: wat niet past, staat in de bijlage", lfVragen.overloop.length > 0 && (() => { const m = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad, vasteVragen: vragen }); return lfVragen.overloop.every((q) => m.slice(m.indexOf(DIAGNOSES_KOP)).includes(q)); })());
const veelMeet = D.map((d) => (d.detector === "meting" ? { ...d, gevolgen: { ...d.gevolgen, vragen: ["M1?", "M2?", "M3?", "M4?", "M5?", "M6?"] } } : d));
check("C9: ook met zes meetvragen blijft de doelvraag", kiesVragen(veelMeet, vragen).vragen.includes(DOELVRAAG));
check("C9 tegenvoorbeeld: met een doel geen doelvraag", !kiesVragen(D.filter((d) => d.regel !== "A-16"), vragen).vragen.includes(DOELVRAAG));
const mdVragen = md.slice(md.indexOf(VRAGEN_KOP));
check("C9: in het format na de vragen uit de data", /orderwaarde/.test(mdVragen) && mdVragen.indexOf("primair") < mdVragen.indexOf("orderwaarde"));

// ── C11: de actievorm ────────────────────────────────────────────────────────

console.log("C11 actievorm");
const kandidaten = D.flatMap((d) => d.gevolgen.kandidaatActies);
check("C11: elke kandidaat-actie heeft waarom-nu-zo, bij succes, bij mislukking en een lijst conflicten",
  kandidaten.length >= 4 && kandidaten.every((k) => k.waaromNuZo.trim() && k.bijSucces.trim() && k.bijMislukking.trim() && Array.isArray(k.conflicten)),
  kandidaten.filter((k) => !k.waaromNuZo || !k.bijSucces || !k.bijMislukking).map((k) => k.object).join(","));
const uitgewerkt = md.slice(md.indexOf(UITGEWERKT_KOP));
check("C11: de bijlage werkt elke actie uit", md.includes(UITGEWERKT_KOP) && omgekeerd.rijen.every((_, i) => uitgewerkt.includes(`**${i + 1}. `))
  && (uitgewerkt.match(/- Waarom het nu zo is: /g) ?? []).length === omgekeerd.rijen.length
  && (uitgewerkt.match(/- Bij mislukking: /g) ?? []).length === omgekeerd.rijen.length);
check("C11: niet in de tabel op pagina 1", !md.slice(md.indexOf(ACTIES_KOP), md.indexOf(NIET_DOEN_KOP)).includes("Bij mislukking"));
check("C11: de bijlage staat na de acties en voor de diagnoses", md.indexOf(UITGEWERKT_KOP) > md.indexOf(ACTIES_KOP) && md.indexOf(UITGEWERKT_KOP) < md.indexOf("## Bijlage: diagnoses"));
const dubbel = kiesActies({ aanbevelingen: [rec(BETA, "Herzie de advertentiegroepen van Beta"), rec(BETA, "Sluit irrelevante zoektermen van Beta uit")], diagnoses: D });
const betaRijen = dubbel.rijen.filter((r) => r.campagne === BETA);
check("C11: twee acties op dezelfde campagne: het conflict staat erbij", betaRijen.length === 2 && betaRijen.every((r) => r.conflicten.some((c) => /Raakt dezelfde campagne als actie \d/.test(c))));
check("C11: een recent gewijzigde campagne: eerst evalueren", betaRijen.every((r) => r.conflicten.some((c) => /recent zelf gewijzigd/.test(c))));
const bijsturing = kiesActies({ aanbevelingen: [rec(OVERIG, "Verlaag het bod op mobiel in Overig met 10%")], diagnoses: D }).rijen.find((r) => r.campagne === OVERIG);
check("C11: bijsturing naast een open meetfix: het conflict met de kolom Conversies", !!bijsturing && bijsturing.conflicten.some((c) => /die actie 1 \(meting\) verandert/.test(c)), JSON.stringify(bijsturing?.conflicten));
// Review C-a, punt 10: geen opvulling. Een actie van het model zonder reden krijgt geen vaste zin per laag.
const modelActie = kiesActies({ aanbevelingen: [rec(OVERIG, "Verlaag het bod op mobiel in Overig met 10%")], diagnoses: D });
const mdModel = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: modelActie, onbesprokenVerliesposten: [], blad, vasteVragen: vragen });
const blokOverig = mdModel.slice(mdModel.indexOf(UITGEWERKT_KOP)).split("\n\n").find((b) => b.includes(`${OVERIG}**`)) ?? "";
check("C11: een modelactie zonder reden: 'niet genoemd', geen verwijzing naar een vraag", blokOverig.includes(WAAROM_NIET_GENOEMD) && !/zie de vragen/.test(blokOverig), blokOverig);
const verliesPauze = kiesActies({ aanbevelingen: [rec(ALFA, "Pauzeer Alfa")], diagnoses: D }).rijen.find((r) => r.campagne === ALFA);
const verliesKand = D.find((d) => d.detector === "verlies" && (d.campagnes ?? []).includes(ALFA))?.gevolgen.kandidaatActies[0];
check("C11: de velden van een kandidaat met een andere laag worden niet geleend", !!verliesPauze && !!verliesKand && verliesPauze.laag !== verliesKand.laag && verliesPauze.waaromNuZo !== verliesKand.waaromNuZo, JSON.stringify(verliesPauze?.waaromNuZo));
check("C11: bij succes herhaalt niet letterlijk het verwachte effect", /Bij succes: het verwachte effect uit de tabel/.test(blokOverig), blokOverig);
const feedModel = kiesActies({ aanbevelingen: [rec(GAMMA, "Voeg custom labels toe aan de feed op marge")], diagnoses: D.filter((d) => d.detector !== "aanbod") });
const mdFeed = renderKlantFormat({ cijferregels: [], diagnoses: D.filter((d) => d.detector !== "aanbod"), acties: feedModel, onbesprokenVerliesposten: [], blad, vasteVragen: vragen });
check("C11: is er een vraag die het beantwoordt, dan verwijst de bijlage ernaar met het nummer", /Waarom het nu zo is: onbekend; zie vraag \d+ aan de klant/.test(mdFeed.slice(mdFeed.indexOf(UITGEWERKT_KOP))), mdFeed.slice(mdFeed.indexOf(UITGEWERKT_KOP), mdFeed.indexOf(UITGEWERKT_KOP) + 600));
check("C11: de terugweg van een stapactie is haar beslisregel", dubbel.rijen.find((r) => r.campagne === BETA)?.bijMislukking === `Als ${BETA} niet verbetert, dan terugdraaien.`);

// ── C15: Performance Max als aanvulling ─────────────────────────────────────

console.log("C15 PMax");
const pmax = van("pmax")[0];
check("C15: geen PMax in een Shopping-account: een diagnose met de opbouwkant", !!pmax && pmax.regel === "P-01" && pmax.uitkomst === "oranje");
check("C15: 'zodra de meting groen is', niet 'nu' en niet 'nooit'", !!pmax && /zodra de meting groen is/.test(pmax.label) && !/\bnooit\b|\bnu\b|\bmist\b/.test(pmax.label), pmax?.label);
const pk = pmax?.gevolgen.kandidaatActies[0];
check("C15: de kandidaat staat in de laag doelgroepen, met de voorwaarde bij wanneer", pk?.laag === "doelgroepen" && pk.object === PMAX_OBJECT && /^zodra de meting groen is/.test(pk.wanneer), pk?.wanneer);
const pmaxKeuze = kiesActies({ aanbevelingen: [], diagnoses: [van("meting")[0], pmax!] });
check("C15: in de tabel na de meetfix, met zijn eigen voorwaarde", pmaxKeuze.rijen.map((r) => r.laag).join(",") === "meting,doelgroepen" && /^zodra de meting groen is/.test(pmaxKeuze.rijen[1].wanneer), pmaxKeuze.rijen.map((r) => r.wanneer).join(" | "));
// Review C-a, punt 8: bij het aanvullen gaan de zetten van nu vóór een opbouw die op een voorwaarde wacht.
const lfAanvulling = kiesActies({ aanbevelingen: [], diagnoses: D });
check("C15: op de LF-vorm zonder stapacties staat PMax niet in de drie", lfAanvulling.rijen.length >= 3 && !lfAanvulling.rijen.some((r) => r.campagne === PMAX_OBJECT), lfAanvulling.rijen.map((r) => r.campagne).join(" | "));
check("C15: wel in het lot, niet stil weg", lfAanvulling.lot.some((l) => /Performance Max/.test(l)) || lfAanvulling.rijen.length < 5, lfAanvulling.lot.join(" | "));
const groenType: AccounttypeUitslag = { leads: false, orders: true, shopping: true, pmax: false, gemengd: false };
const allesGroen = diagnosePmax(blad, groenType, { metingRood: false, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "na de evaluatie" });
check("C15: alle voorwaarden in orde: als experiment te overwegen", !!allesGroen && /voorwaarden zijn in orde/.test(allesGroen.label) && allesGroen.gevolgen.kandidaatActies[0].wanneer === "na de evaluatie", allesGroen?.label);
check("C15 tegenvoorbeeld: PMax draait al: geen diagnose", diagnosePmax(blad, { ...groenType, pmax: true }, { metingRood: false, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "x" }) === null);
check("C15 tegenvoorbeeld: een leadaccount zonder Shopping en orders: geen diagnose", diagnosePmax(blad, { leads: true, orders: false, shopping: false, pmax: false, gemengd: false }, { metingRood: true, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "x" }) === null);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
