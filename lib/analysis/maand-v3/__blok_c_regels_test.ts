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
import { bijzaakAlsHoofd, herstelWoordkeus, LENS_KANTTEKENING, LENS_KANTTEKENING_METING, oordeelZonderLens, pasDiagnosepoortToe, poortOordeel, toetsZin } from "./diagnosepoort";
import {
  ACTIES_KOP, hoofddiagnoses, kiesActies, MAX_HOOFDDIAGNOSES, NIET_DOEN_KOP, renderKlantFormat, speeltRegels, UITGEWERKT_KOP, VRAGEN_KOP,
} from "./format";
import { KETEN, LAAG_RANG, laagVoorHandeling, naActie, sorteerOpLaag, type ActieLaag } from "./actielagen";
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
];
for (const [h, l] of laagGevallen) check(`C2: "${h}" is ${l}`, laagVoorHandeling(h) === l, laagVoorHandeling(h));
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
check("C2: de doelgroepen na de meting en de feed", /^na actie 1 en 2 \(meting, feed\)/.test(doelgroepRij.wanneer), doelgroepRij.wanneer);
check("C2 tegenvoorbeeld: de meting en een actie ernaast krijgen geen 'na actie'", omgekeerd.rijen.filter((r) => !KETEN.includes(r.laag) || r.laag === "meting").every((r) => !/^na actie/.test(r.wanneer)));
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
check("C8: het accountoordeel krijgt de twaalf maanden erbij", /^De kosten per conversie van het account zijn te hoog\. Over 12 maanden t\/m november 2026: CPA US\$\s?[\d.,]+\.$/.test(lensUit.stap.narrative), lensUit.stap.narrative);
check("C8: het oordeel over een campagne krijgt de langste som van die campagne", new RegExp(`^De CPA van ${OVERIG.replace(/[[\]]/g, "\\$&")} is te hoog\\. Over \\d+ maanden t/m november 2026: CPA US\\$\\s?[\\d.,]+\\.$`).test(lensUit.stap.step_conclusion), lensUit.stap.step_conclusion);
check("C8: een bevinding gebruikt haar eigen campagne", /^Deze campagne presteert slecht op CPA\. Over \d+ maanden t\/m november 2026: CPA US\$\s?[\d.,]+\.$/.test(lensUit.stap.findings[0].cause ?? ""), lensUit.stap.findings[0].cause ?? "");
check("C8: de acties krijgen geen lens", lensUit.stap.actions[0].actie === `Verlaag het bod van ${ALFA}: de CPA is te hoog.`);
check("C8: het rapport noemt de herstellingen", (lensUit.rapport.hersteld ?? []).filter((h) => h.regel === "lens_breder_dan_maand").length === 3);
const zonderBlad = pasDiagnosepoortToe(stap({ narrative: "Het account presteert slecht op CPA." }), D);
check("C8: zonder blad de kanttekening dat het op één maand rust", zonderBlad.stap.narrative === `Het account presteert slecht op CPA. ${LENS_KANTTEKENING}`, zonderBlad.stap.narrative);
check("C8: een ROAS-oordeel bij een rode meting krijgt geen ROAS-getal, wel de reden (A-01)", pasDiagnosepoortToe(stap({ narrative: "Het account is verlieslatend." }), D, blad).stap.narrative === `Het account is verlieslatend. ${LENS_KANTTEKENING_METING}`);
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
const poort = (t: string, rood = true) => keurActie({ handeling: t, campagne: null }, { campagnes: [], metingRood: rood });
check("C10: de actiepoort weigert met de regel en de reden", poort("Herschrijf alle RSA's").uitkomst === "weg" && poort("Herschrijf alle RSA's").regel === "rsa_bulk_herschrijven" && !!poort("Herschrijf alle RSA's").reden);
check("C10: samenvoegen met voorwaarde krijgt het risico erbij", poort("Voeg Alfa en Beta samen zodra de meting klopt").uitkomst === "voorwaarde" && /risico hoog/.test(poort("Voeg Alfa en Beta samen zodra de meting klopt").voorwaarde ?? ""));
const verbodenKeuze = kiesActies({ aanbevelingen: [rec(GAMMA, "Herschrijf alle RSA's"), rec("Remarketing #2", "Pauzeer Remarketing #2")], diagnoses: D });
check("C10: een verboden aanbeveling komt niet in de tabel", !verbodenKeuze.rijen.some((r) => /RSA/.test(r.ingreep)) && verbodenKeuze.geweigerd.some((g) => g.regel === "rsa_bulk_herschrijven"));
const mdVerboden = renderKlantFormat({ cijferregels: [], diagnoses: D, acties: verbodenKeuze, onbesprokenVerliesposten: [], blad, geweigerdeActies: [{ actie: "Verwijder alle zoekwoorden zonder conversies", object: ALFA, regel: "verwijderen_zonder_resultaat", reden: "Pauzeren." }] });
const nietDoen = mdVerboden.slice(mdVerboden.indexOf(NIET_DOEN_KOP), mdVerboden.indexOf(VRAGEN_KOP));
check("C10: de geweigerde acties staan onder 'Wat we nu bewust niet doen', met de reden", /Voorgesteld, maar niet gedaan: "Herschrijf alle RSA's"/.test(nietDoen) && /Voorgesteld, maar niet gedaan: "Verwijder alle zoekwoorden zonder conversies" \(Campagne Alfa \[TOF\]\)\. Pauzeren\./.test(nietDoen), nietDoen);
check("C10: de vaste niet-doenlijst van de specialist (samenvoegen, RSA's, zoekwoorden, producten, lage ROAS)",
  /samenvoegen zonder voorwaarde/.test(nietDoen) && /RSA's\) tegelijk herschrijven/.test(nietDoen) && /Zoekwoorden zonder resultaat niet in bulk verwijderen/.test(nietDoen) && /Producten zonder verkoop niet verwijderen/.test(nietDoen) && /lage ROAS zolang de meting rood is/.test(nietDoen), nietDoen);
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
check("C14: op de vorm van de run: de meting, dan de verliesposten", hoofddiagnoses(D).join(",") === "meting,verlies", hoofddiagnoses(D).join(","));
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
check("C9: met een structuurdiagnose de vraag waarom deze structuur", vasteKlantvragen(blad, at, {}, { metingRood: true, structuurDiagnose: true }).some((q) => /verdeeld/.test(q)));
check("C9: groene meting zonder leads: de orderwaarde staat op het blad, alleen de marge", vasteKlantvragen(blad, at, {}, { metingRood: false, structuurDiagnose: false })[0] === "Welke brutomarge zit er gemiddeld op een verkoop? Pas dan zijn de kosten per verkoop te beoordelen.");
check("C9 tegenvoorbeeld: alles bekend: geen vaste vragen", vasteKlantvragen(blad, { ...at, shopping: true }, { bedrijf: { margeBekend: true, orderwaardeBekend: true, verkoopkanalenBekend: true, structuurToegelicht: true, titelsToegelicht: true } }, { metingRood: true, structuurDiagnose: true }).length === 0);
check("C9 tegenvoorbeeld: zonder Shopping of PMax geen titelvraag", !vasteKlantvragen(blad, at, {}, { metingRood: true, structuurDiagnose: false }).some((q) => /titels/.test(q)));
// Acht campagnes met kosten: de structuurvraag zonder structuurdiagnose.
const acht: FeitenInvoer = {
  focusMaand: "2026-11", valuta: "USD",
  account: [{ month: "2026-11-01", cost: 800, conversions: 16, conversions_value: 1600, clicks: 80, impressions: 800 }],
  campagnes: Array.from({ length: 8 }, (_, i) => ({ month: "2026-11-01", campaign_name: `Campagne ${i + 1}`, campaign_type: "SEARCH", cost: 100, conversions: 2, conversions_value: 200, clicks: 10, impressions: 100 })),
};
check("C9: acht campagnes met kosten: de vraag waarom deze structuur", vasteKlantvragen(bouwFeitenblad(acht), at, {}, { metingRood: false, structuurDiagnose: false }).some((q) => /verdeeld/.test(q)));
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
check("C11: de terugweg van een stapactie is haar beslisregel", dubbel.rijen.find((r) => r.campagne === BETA)?.bijMislukking === `Als ${BETA} niet verbetert, dan terugdraaien.`);

// ── C15: Performance Max als aanvulling ─────────────────────────────────────

console.log("C15 PMax");
const pmax = van("pmax")[0];
check("C15: geen PMax in een Shopping-account: een diagnose met de opbouwkant", !!pmax && pmax.regel === "P-01" && pmax.uitkomst === "oranje");
check("C15: 'zodra de meting groen is', niet 'nu' en niet 'nooit'", !!pmax && /zodra de meting groen is/.test(pmax.label) && !/\bnooit\b|\bnu\b|\bmist\b/.test(pmax.label), pmax?.label);
const pk = pmax?.gevolgen.kandidaatActies[0];
check("C15: de kandidaat staat in de laag doelgroepen, met de voorwaarde bij wanneer", pk?.laag === "doelgroepen" && pk.object === PMAX_OBJECT && /^zodra de meting groen is/.test(pk.wanneer), pk?.wanneer);
const pmaxKeuze = kiesActies({ aanbevelingen: [], diagnoses: [van("meting")[0], pmax!] });
check("C15: in de tabel na de meetfix", pmaxKeuze.rijen.map((r) => r.laag).join(",") === "meting,doelgroepen" && /^na actie 1 \(meting\); zodra de meting groen is/.test(pmaxKeuze.rijen[1].wanneer), pmaxKeuze.rijen.map((r) => r.wanneer).join(" | "));
const groenType: AccounttypeUitslag = { leads: false, orders: true, shopping: true, pmax: false, gemengd: false };
const allesGroen = diagnosePmax(blad, groenType, { metingRood: false, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "na de evaluatie" });
check("C15: alle voorwaarden in orde: als experiment te overwegen", !!allesGroen && /voorwaarden zijn in orde/.test(allesGroen.label) && allesGroen.gevolgen.kandidaatActies[0].wanneer === "na de evaluatie", allesGroen?.label);
check("C15 tegenvoorbeeld: PMax draait al: geen diagnose", diagnosePmax(blad, { ...groenType, pmax: true }, { metingRood: false, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "x" }) === null);
check("C15 tegenvoorbeeld: een leadaccount zonder Shopping en orders: geen diagnose", diagnosePmax(blad, { leads: true, orders: false, shopping: false, pmax: false, gemengd: false }, { metingRood: true, aanbodRood: false, wijzigingenRecent: false, piek: false, wanneer: "x" }) === null);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
