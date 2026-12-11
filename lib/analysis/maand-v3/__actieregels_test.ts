// Test: de acties langs de eigen regels (lib/analysis/maand-v3/actieregels.ts, aangeroepen in kiesActies van format.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__actieregels_test.ts
//
// De vier tegenspraken van de run van 11 december (jury, fout d), met verzonnen namen:
//   1. "Sluit product X uit" naast de eigen regel "Producten zonder verkoop niet verwijderen of uitsluiten".
//   2. "Pauzeer advertentie A en hevel over naar de beter converterende B" bij een rode telling, in de piek.
//   3. "Bouw doelgroeplijsten ter voorbereiding op de nieuwe remarketingstructuur", terwijl "Remarketing #3" er sinds
//      acht dagen stond en de wijzigingsdiagnose dat zelf meldde.
//   4. Elke actie kreeg "versnipperd" als reden, ook een doelgroep- en een productactie.
//   5. Een ingreep afgebroken midden in een woord ("eerst per…").
// Op de oude code faalt elk blok: de acties stonden ongewijzigd in de tabel.

import { kiesActies, actieTabel, type Actierij } from "./format";
import { diagnoseVoorLaag, legLangsEigenRegels, naamKern } from "./actieregels";
import { laagVoorHandeling } from "./actielagen";
import { MEETOBJECT } from "@/lib/analysis/maand-aanbevelingen";
import type { Diagnose } from "./diagnose-types";
import type { FinalSopRecommendation } from "@/lib/analysis/monthly-structured";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const REM2 = "Remarketing Zeta #2", REM3 = "Remarketing Zeta #3";
const SHOP = "Shopping | Omega | 2020", ZOEK = "Search Omega [TOF] Combined";
const diag = (over: Partial<Diagnose> & Pick<Diagnose, "id" | "detector" | "uitkomst" | "label">): Diagnose => ({
  regel: "X", toelichting: "", bewijs: [], zekerheid: "middel", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] }, ...over,
});
const D: Diagnose[] = [
  diag({ id: "D2", detector: "meting", uitkomst: "rood", label: "telling en waardemeting onbruikbaar om op te sturen", gevolgen: { verboden: ["geen_conversieoordeel", "geen_roas_advies"], verplicht: [], vragen: [], kandidaatActies: [] } }),
  diag({ id: "D4", detector: "seizoen", uitkomst: "oranje", label: "piekmaand", gevolgen: { verboden: ["geen_strategiewissel_in_piek"], verplicht: [], vragen: [], kandidaatActies: [{ object: "x", ingreep: "x", waarom: "", verwachtEffect: "", risico: "", wanneer: "na de piek, vanaf 30 december 2026", laag: "bijsturing", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", bewijs: [] }] } }),
  diag({ id: "D10", detector: "wijzigingen", uitkomst: "oranje", label: "recente eigen wijzigingen: evalueren, niet opnieuw adviseren", campagnes: [REM3],
    recent: { nieuweCampagnes: [REM3], gewijzigd: [REM3], evaluatieVanaf: "21 januari 2027" } }),
  diag({ id: "D14", detector: "structuur", uitkomst: "rood", label: "versnipperd: te weinig conversies per campagne", campagnes: [REM2, SHOP, ZOEK] }),
  diag({ id: "D16", detector: "remarketing", uitkomst: "oranje", label: "remarketing loopt vrijwel helemaal op één brede lijst", campagnes: [REM2] }),
  diag({ id: "D20", detector: "productdata", uitkomst: "oranje", label: "productdata: de feed is niet op prestatie ingedeeld", gevolgen: { verboden: ["geen_producten_verwijderen"], verplicht: [], vragen: [], kandidaatActies: [] } }),
];
const rec = (object: string, handeling: string): FinalSopRecommendation & { bronstap: number } => ({
  bronstap: 8, route: "containment", object, handeling, doel: "Minder kosten zonder resultaat.", meet_via: "Conversies", voorwaarde: "Wijzig niets anders in dezelfde twee weken.",
  beslisregel: "Als het niet verbetert, terugdraaien.", risico: "Minder bereik.",
});
const LANG = `Pas na de meting, de feed en de doelgroepen: "${SHOP}" en "Shopping | Omega | 2021" samenvoegen of onder één portfoliostrategie brengen (zelfde type en biedstrategie), als de splitsing geen zakelijke reden heeft; eerst per merk nagaan of de producten overlappen en welke campagne de meeste historie heeft, zodat die als basis kan dienen`;
const keuze = kiesActies({
  aanbevelingen: [
    rec(REM2, "Bouw nieuwe gesegmenteerde doelgroeplijsten op met bredere lidmaatschapsvensters ter voorbereiding op de nieuwe remarketingstructuur"),
    rec(SHOP, "Sluit product Item ID shopify_us_0000000001 uit in de productgroep van de campagne"),
    rec(ZOEK, "Pauzeer advertentie 500000000010 in advertentiegroep Omega en hevel de vertoningen over naar de beter converterende advertentie 500000000007"),
  ],
  diagnoses: D,
});
const vind = (re: RegExp) => keuze.rijen.find((r) => re.test(r.ingreep));

// 1. Uitsluiten wordt een eigen groep met een laag bod.
const product = vind(/shopify_us_0000000001/);
check("1 uitsluiten van een product wordt een eigen groep met een laag bod", !!product && /^Het product niet uitsluiten maar in een eigen productgroep met een laag bod/.test(product.ingreep), product?.ingreep);
check("1 en dat staat in het lot", keuze.lot.some((l) => /geen_producten_verwijderen/.test(l)));

// 2. Een oordeel op conversies wacht op de meetfix en de piek.
const pauze = vind(/beter converterende/);
check("2 pauzeren op conversies: pas na de meetfix en niet vóór de piekdatum", !!pauze && /^pas na de meetfix en niet vóór 30 december 2026/.test(pauze.wanneer), pauze?.wanneer);

// 3. Wat al gebouwd is: evalueren vanaf de datum.
const gebouwd = keuze.rijen.find((r) => r.campagne === REM3);
check("3 de remarketingopbouw wordt 'evalueer vanaf' op de campagne die er al staat", !!gebouwd && gebouwd.laag === "evaluatie" && /staat er al/.test(gebouwd.ingreep) && /21 januari 2027/.test(gebouwd.wanneer), JSON.stringify(gebouwd));
check("3 en niet meer 'bouw ... op'", !keuze.rijen.some((r) => /ter voorbereiding op de nieuwe remarketingstructuur/.test(r.ingreep) && r.laag !== "evaluatie"));
check("3 de naamkern: '#2' en '#3' horen bij dezelfde campagnefamilie", naamKern(REM2) === naamKern(REM3) && naamKern(REM2) === "remarketing zeta");
check("3 tegenvoorbeeld: zonder nieuwe campagne blijft de opbouw staan",
  legLangsEigenRegels({ campagne: REM2, ingreep: "Bouw een lijst met productkijkers op", waarom: "", wanneer: "deze maand", laag: "doelgroepen", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", verwachtEffect: "", risico: "" },
    { verboden: new Set(), naPiek: null, diagnoses: D.filter((d) => d.detector !== "wijzigingen") }).rij.laag === "doelgroepen");

// 4. Waarom uit de diagnose van de laag, niet steeds "versnipperd".
check("4 een doelgroepactie krijgt de remarketingdiagnose als reden", diagnoseVoorLaag(REM2, "doelgroepen", D)?.id === "D16");
check("4 een productactie krijgt de productdiagnose als reden", /productdata/.test(product?.waarom ?? ""), product?.waarom);
check("4 een bijsturing zonder passende diagnose zegt waar ze vandaan komt, niet 'versnipperd'", !!pauze && !/versnipperd/.test(pauze.waarom), pauze?.waarom);
check("4 de structuur zelf houdt 'versnipperd'", diagnoseVoorLaag(SHOP, "structuur", D)?.id === "D14");

// 5. Geen afgebroken tekst.
const rij: Actierij = { campagne: SHOP, ingreep: LANG, waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "na actie 1", wie: "Bureau", bron: "x", laag: "structuur", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "" };
const tabel = actieTabel([rij]);
check("5 de ingreep staat heel in de tabel, zonder '…'", tabel.includes("zodat die als basis kan dienen") && !/per…/.test(tabel));

// Tegenvoorbeeld: met een groene meting en buiten de piek blijft een pauze op conversies "deze maand".
const vrij = legLangsEigenRegels({ campagne: ZOEK, ingreep: "Pauzeer advertentie 1 met de laagste conversieratio", waarom: "", wanneer: "deze maand", laag: "bijsturing", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", verwachtEffect: "", risico: "" },
  { verboden: new Set(), naPiek: null, diagnoses: [] });
check("tegenvoorbeeld: groene meting, geen piek: Wanneer blijft", vrij.rij.wanneer === "deze maand" && vrij.notities.length === 0);

// ── Review 11 december: I1 (de letterlijke actie 2 in de laag meting) en I2 (te ruime "al gebouwd") ──
{
  const wijz = D.find((d) => d.detector === "wijzigingen")!;
  const ctx = { verboden: new Set(["geen_conversieoordeel", "geen_producten_verwijderen"] as const), naPiek: "30 december 2026", diagnoses: D };
  const r = (campagne: string, ingreep: string, laag: Actierij["laag"]) =>
    legLangsEigenRegels({ campagne, ingreep, waarom: "", wanneer: "deze maand", laag, waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "", verwachtEffect: "", risico: "" }, ctx as never);
  const LETTERLIJK = "Bouw nieuwe gesegmenteerde first-party en GA4-doelgroeplijsten op met bredere lidmaatschapsvensters ter voorbereiding op de nieuwe remarketingstructuur";
  check("I1: 'GA4-doelgroeplijsten' is de laag doelgroepen, geen meting", laagVoorHandeling(LETTERLIJK, REM2) === "doelgroepen", laagVoorHandeling(LETTERLIJK, REM2));
  check("I1: de letterlijke actie, ook in de laag meting, wordt 'evalueer vanaf'", r(REM2, LETTERLIJK, "meting").rij.laag === "evaluatie" && r(REM2, LETTERLIJK, "doelgroepen").rij.campagne === REM3);
  check("I1: GA4 als meting blijft meting", laagVoorHandeling("Controleer of de GA4-import van de aankopen dubbel telt", REM2) === "meting");
  check("I1: de meetactie zelf blijft ongemoeid", r(MEETOBJECT, "Bouw de conversieacties opnieuw op", "meting").rij.laag === "meting");
  for (const [ingreep, laag] of [
    ["Zet een frequentielimiet op van 3 per week", "doelgroepen"],
    ["Zet het bod op mobiel op -20%", "bijsturing"],
    ["Sluit de lijst met kopers uit in de campagne", "doelgroepen"],
    ["Shopping-opzet nalopen", "structuur"],
    ["Opzet nalopen", "structuur"],
  ] as const) {
    const u = r(REM2, ingreep, laag);
    check(`I2: "${ingreep}" blijft een eigen actie, geen evaluatie van ${wijz.recent!.nieuweCampagnes[0]}`, u.rij.laag === laag && u.rij.campagne === REM2, `${u.rij.laag} ${u.rij.campagne}`);
  }
  // De kern van de nieuwe campagne moet in de ingreep staan.
  check("I2: bouwen zonder de naam van de nieuwe campagne in de ingreep: geen omzetting", r(REM2, "Bouw een nieuwe lijst met productkijkers op", "doelgroepen").rij.laag === "doelgroepen");
  check("I2: bouwen met de naam erin: wel", r(REM2, "Maak een nieuwe Remarketing Zeta-campagne aan voor productkijkers", "doelgroepen").rij.laag === "evaluatie");
}

console.log(`\nactieregels: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
