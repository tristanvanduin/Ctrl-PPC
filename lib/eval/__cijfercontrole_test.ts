// Test: de cijfercontrole van een analyse (lib/eval/cijfercontrole.ts), met nep-data.
// Draaien: tsx lib/eval/__cijfercontrole_test.ts
//
// De cijfers zijn gevormd naar de run van 8 december (gads-3905031513), maar het is nep-data: een
// account en twee campagnes. Het kerngeval is "CPA 86,0% stijgt ten opzichte van voorgaande maand",
// terwijl 86,0% de afstand tot het accountgemiddelde is en de CPA maand op maand 31,4% daalde.

import {
  acuutZonderUitschieter, bouwFeitenregister, controleerCijfers, haalGetallen, leesMaandrun, maandPlus, feitLabel,
  ZOEKTERM_ONBETROUWBAAR, type SegmentRij,
} from "./cijfercontrole";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const rij = (niveau: SegmentRij["niveau"], naam: string, periode: string, kosten: number, conversies: number, waarde: number, klikken: number, vertoningen: number, extra: Partial<SegmentRij> = {}): SegmentRij =>
  ({ niveau, naam, periode, kosten, conversies, waarde, klikken, vertoningen, ...extra });

const A = "Campagne Alfa [TOF] 2025";
const B = "Campagne Beta [BOF] 2025";
const R = "Remarketing #2";
const rijen: SegmentRij[] = [
  // Account: CPA november 28.758,10 / 80,59 = 356,84; ROAS 3.860,86 / 28.758,10 = 0,134.
  rij("account", "account", "2026-11", 28758.10, 80.59, 3860.86, 9915, 506094,
    // De tabel slaat een andere CVR op dan conversies/klikken (Google rekent over interacties).
    { opgeslagen: { cvr: 0.0078664 } }),
  rij("account", "account", "2026-10", 28217.45, 69.82, 87691.60, 12028, 610179, { opgeslagen: { cvr: 0.0054987 } }),
  rij("account", "account", "2025-11", 27880.07, 148.18, 8990.97, 31386, 2616401),
  // Alfa: CPA oktober 9.672,70 / 10 = 967,27, november 7.410,06 / 11,166666 = 663,59 (-31,4%).
  // Tegen het account: 663,59 / 356,84 - 1 = +86,0%.
  rij("campagne", A, "2026-11", 7410.06, 11.166666, 1040.00, 1500, 4744, { type: "SEARCH" }),
  rij("campagne", A, "2026-10", 9672.70, 10, 18685.00, 1700, 5000, { type: "SEARCH" }),
  rij("campagne", B, "2026-11", 2173.09, 22.689567, 373.79, 810, 4376, { type: "SEARCH" }),
  rij("campagne", B, "2026-10", 2500.00, 20, 400.00, 900, 4800, { type: "SEARCH" }),
  rij("apparaat", "MOBILE", "2026-11", 18823.42, 40.86, 2000, 7245, 413858),
  rij("apparaat", "DESKTOP", "2026-11", 9152.97, 37.04, 1800, 2431, 85730),
  // Een tablet-segment van Alfa zonder conversies: de nul waarmee "Alfa had 0 conversies" eerder
  // gevonden werd, terwijl Alfa zelf 11,17 conversies had.
  rij("apparaat", "TABLET", "2026-11", 120.5, 0, 0, 30, 900, { campagne: A }),
  // Remarketing #2 (naar jury-fout g): sep t/m nov samen 2,93 conversies, allemaal op het
  // displaynetwerk; het desktopsegment heeft er 0.
  rij("campagne", R, "2026-09", 1500, 1, 10, 400, 90000, { type: "DISPLAY" }),
  rij("campagne", R, "2026-10", 1450, 1.93, 20, 380, 88000, { type: "DISPLAY" }),
  rij("campagne", R, "2026-11", 1152, 0, 11, 300, 70000, { type: "DISPLAY" }),
  rij("netwerk", "CONTENT", "2026-09", 1500, 1, 10, 400, 90000, { campagne: R }),
  rij("netwerk", "CONTENT", "2026-10", 1450, 1.93, 20, 380, 88000, { campagne: R }),
  rij("netwerk", "CONTENT", "2026-11", 1152, 0, 11, 300, 70000, { campagne: R }),
  rij("apparaat", "DESKTOP", "2026-09", 600, 0, 0, 150, 30000, { campagne: R }),
  rij("apparaat", "DESKTOP", "2026-10", 580, 0, 0, 140, 29000, { campagne: R }),
  rij("apparaat", "DESKTOP", "2026-11", 460, 0, 0, 120, 25000, { campagne: R }),
  // Zoektermen: kosten kloppen, klikken en vertoningen niet (de tabel is kapot, zie de kop).
  rij("zoekterm", "leather sofa sale", "2026-11", 812.4, 3, 600, 42641, 62110579, { campagne: B }),
];
const register = bouwFeitenregister({
  focusMaand: "2026-11",
  rijen,
  impressieAandeel: [
    { campagne: B, periode: "2026-11", is: 0.17397, isBudget: 0.70799, isRang: 0.11804, benutting: 0.8522, dagbudget: 85 },
    { campagne: B, periode: "2026-10", is: 0.66301, isBudget: 0.17456, isRang: 0.16244, benutting: 0.7869, dagbudget: 85 },
  ],
});

const toets = (tekst: string) => controleerCijfers(tekst, register).getallen;
const een = (tekst: string) => {
  const g = toets(tekst);
  if (g.length !== 1) throw new Error(`verwacht een getal in "${tekst}", kreeg ${g.length}: ${g.map((x) => x.getal.tekst).join(" | ")}`);
  return g[0];
};

// ── Getallen lezen ───────────────────────────────────────────────────────────

check("maandPlus over de jaargrens", maandPlus("2026-01", -1) === "2025-12" && maandPlus("2025-12", 13) === "2027-01");

const gelezen = haalGetallen("Kosten € 28.758,10 bij ROAS 3,11x en 0.13x; $1,234.56 en 65,5% van het budget, 80,59 conversies.", register);
const waarden = gelezen.map((g) => `${g.soort}:${g.waarde}`);
check("nl-notatie bedrag", waarden.includes("bedrag:28758.1"), waarden.join(" "));
check("ratio met komma", waarden.includes("ratio:3.11"), waarden.join(" "));
check("ratio met punt", waarden.includes("ratio:0.13"), waarden.join(" "));
check("dollarbedrag met Engelse notatie", waarden.includes("bedrag:1234.56"), waarden.join(" "));
check("percentage", waarden.includes("percentage:65.5"), waarden.join(" "));
check("aantal met telwoord", waarden.includes("aantal:80.59"), waarden.join(" "));
const aandeel = gelezen.find((g) => g.waarde === 65.5)!;
check("'van het budget' maakt een kostenaandeel", aandeel.metrieken?.[0] === "kosten" && aandeel.relaties.includes("aandeel"));
check("'ROAS binnen 7 dagen' is een termijn, geen getal", haalGetallen("Dat zien we terug in ROAS binnen 7 dagen.", register).length === 0);
check("regel en kolom", haalGetallen("eerste regel\nCPA € 356,84", register)[0]?.regel === 2);

// ── Gevonden ─────────────────────────────────────────────────────────────────

check("accountkosten in nl-notatie", een("Het account kostte in november € 28.758,10.").oordeel === "gevonden");
check("ROAS als 0,13x", een("De accountbrede ROAS was 0,13x.").oordeel === "gevonden");
check("CPA campagne in Engelse decimaal", een(`${A}: CPA €663.59.`).oordeel === "gevonden");
const mom = een(`De CPA van ${A} daalde met 31,4% ten opzichte van vorige maand.`);
check("CPA-daling maand op maand", mom.oordeel === "gevonden" && mom.feit?.relatie === "mom", mom.oordeel);
check("afstand tot gemiddelde, goed benoemd", een(`${A} heeft een CPA die 86,0% hoger ligt dan het accountgemiddelde.`).oordeel === "gevonden");
check("afgekapt telt: '€ 1.255' voor 1.255,93 (oktober, van ... naar)", een("De accountbrede AOV zakte van € 1.255 naar").oordeel === "gevonden");
// De CVR uit de tabel (0,79% tegen 0,55%: +43,1%), niet de berekende (+40,0%).
check("opgeslagen CVR: +43,1% maand op maand", een("Het account: Conversieratio stijgt Maand op Maand met 43.1%").oordeel === "gevonden");
check("vertoningsaandeel verloren aan budget", een(`${B} verliest 70,8% vertoningsaandeel door budget.`).oordeel === "gevonden");
check("kostenaandeel mobiel", een("Mobiel neemt 65,5% van het budget.").oordeel === "gevonden");
check("dollarteken telt als bedrag", een(`${A}: CPA $663.59`).oordeel === "gevonden");

// ── Verkeerd gelabeld ────────────────────────────────────────────────────────

const kern = een(`${A} presteert ondergemiddeld afgelopen maand, waarbij CPA 86,0% stijgt ten opzichte van voorgaande maand`);
check("KERNGEVAL: 86,0% als maandstijging is verkeerd gelabeld", kern.oordeel === "verkeerd_gelabeld", kern.oordeel);
check("kerngeval: als kern gemarkeerd (de verklaring geldt)", kern.kern === true);
check("kerngeval: de relatie wijkt af, het feit is de afstand tot een gemiddelde",
  !!kern.afwijking?.includes("relatie") && kern.feit?.relatie === "vs_gemiddelde", `${kern.afwijking} ${kern.feit && feitLabel(kern.feit)}`);
const omgekeerd = een(`Sinds dit moment presteert ${A} 31,4% minder op CPA dan het accountgemiddelde.`);
check("en andersom: de maandverandering als afstand tot het gemiddelde", omgekeerd.oordeel === "verkeerd_gelabeld" && omgekeerd.feit?.relatie === "mom", omgekeerd.oordeel);
const richting = een(`De CPA van ${A} steeg met 31,4% ten opzichte van vorige maand.`);
check("verkeerde richting", richting.oordeel === "verkeerd_gelabeld" && !!richting.afwijking?.includes("richting"), `${richting.oordeel} ${richting.afwijking}`);
const periode = een("In oktober kostte het account € 28.758,10.");
check("verkeerde periode", periode.oordeel === "verkeerd_gelabeld" && !!periode.afwijking?.includes("periode"), `${periode.oordeel} ${periode.afwijking}`);
const entiteit = een(`${B}: CPA € 663,59.`);
check("specifiek getal bij een andere campagne", entiteit.oordeel === "verkeerd_gelabeld" && !!entiteit.afwijking?.includes("entiteit"), `${entiteit.oordeel} ${entiteit.afwijking}`);
check("een andere entiteit is geen kerntreffer (de verklaring kan toeval zijn)", entiteit.kern === false);
const ondergemiddeld = een("Het account presteert ondergemiddeld op ROAS (95,7% ondergemiddeld).");
check("maandverandering verkocht als 'ondergemiddeld'", ondergemiddeld.oordeel === "verkeerd_gelabeld" && ondergemiddeld.feit?.relatie === "mom", ondergemiddeld.oordeel);
const mobielDesktop = een("MOBILE: CPA (+86,4%)");
check("mobiel tegen desktop als verandering", mobielDesktop.oordeel === "verkeerd_gelabeld" && mobielDesktop.feit?.relatie === "verschil", `${mobielDesktop.oordeel} ${mobielDesktop.feit && feitLabel(mobielDesktop.feit)}`);

// ── Niet herleidbaar ─────────────────────────────────────────────────────────

check("verzonnen bedrag", een(`${A} kostte € 4.321,99.`).oordeel === "niet_herleidbaar");
check("een kort percentage bij een andere campagne is geen bewijs", een(`${B} heeft een CPA die 26% hoger ligt dan het accountgemiddelde.`).oordeel !== "gevonden");
check("afstand tot een target: het register kent geen doelen", een("Het verschil van +31,4% met maandtarget conversies").oordeel !== "gevonden");
check("dubbel geteld bedrag (som die niet bestaat)", een("Remarketing verspilt € 1.573 zonder conversies.").oordeel === "niet_herleidbaar");

// ── Een nul en een segment ───────────────────────────────────────────────────

// Uit de review van fase 0: beide waren GEVONDEN via een segment dat de tekst niet noemt.
const nulCampagne = een(`${A} had afgelopen maand 0 conversies.`);
check("'campagne had 0 conversies' is niet gevonden via het tabletsegment", nulCampagne.oordeel !== "gevonden",
  `${nulCampagne.oordeel} ${nulCampagne.feit && feitLabel(nulCampagne.feit)}`);
const juryG = toets(`- CONTENT (${R}): Spend (-59.07%) - Display remarketing genereert structureel 0 conversies bij aanzienlijke spend (€4.102 over 3 maanden met ROAS 0,01x).`)
  .find((x) => x.getal.waarde === 0 && x.getal.soort === "aantal");
check("jury-fout g: '0 conversies over 3 maanden' bij Remarketing #2 is niet gevonden (het waren er 2,93)",
  !!juryG && juryG.oordeel !== "gevonden", `${juryG?.oordeel} ${juryG?.feit && feitLabel(juryG.feit)}`);
check("een nul van een genoemd segment van een genoemde campagne is wel gevonden",
  een(`${R} op desktop: 0 conversies over 3 maanden.`).oordeel === "gevonden");
check("een nul zonder enige entiteit telt niet via een segment", een("Er waren 0 conversies in november.").oordeel !== "gevonden");
check("een segment van een genoemde campagne telt niet als het segment niet genoemd wordt (ook geen nul)",
  een(`${A} kostte in november € 120,50.`).oordeel !== "gevonden");
check("een genoemd segment van een genoemde campagne telt wel", een(`${A} op tablet kostte in november € 120,50.`).oordeel === "gevonden");

// ── Zoektermen: klikken en vertoningen staan er niet in ──────────────────────

check("klikken en vertoningen per zoekterm zijn uitgesloten", ZOEKTERM_ONBETROUWBAAR.has("klikken") && ZOEKTERM_ONBETROUWBAAR.has("vertoningen") && register.uitgesloten > 0);
check("een klikgetal per zoekterm is niet gevonden", een(`De zoekterm "leather sofa sale" kreeg 42.641 klikken.`).oordeel !== "gevonden");
check("de kosten per zoekterm wel", een(`De zoekterm "leather sofa sale" kostte € 812,40.`).oordeel === "gevonden");

// ── Voorstellen en telling ───────────────────────────────────────────────────

const uit = controleerCijfers(`Verlaag het mobiele bod -50%/-30%. ${A}: CPA € 663,59. ${A} kostte € 4.321,99.`, register);
check("voorgestelde ingrepen worden niet getoetst", uit.telling.voorstellen === 2 && uit.voorstellen.every((v) => v.voorstel), String(uit.telling.voorstellen));
check("telling klopt", uit.telling.totaal === 2 && uit.telling.gevonden === 1 && uit.telling.niet_herleidbaar === 1, JSON.stringify(uit.telling));
check("niet gevonden is verkeerd gelabeld plus niet herleidbaar", uit.telling.niet_gevonden === uit.telling.verkeerd_gelabeld + uit.telling.niet_herleidbaar && uit.telling.niet_gevonden === 1);
const zwak = controleerCijfers("Er staat 31,4% in de tekst.", register).getallen[0];
check("een getal zonder metriek en entiteit telt als zwak als hij gevonden wordt", !zwak || zwak.oordeel !== "gevonden" || zwak.zwak);

// ── De maandrun lezen ────────────────────────────────────────────────────────

const run = leesMaandrun({ clientId: "gads-1", period: { start: "2025-11-01", end: "2026-11-30" }, fullOutput: "tekst", steps: [{ step: 1, name: "Macro", output: "stap" }] });
check("monthly.json: klant en focusmaand", run.klant === "gads-1" && run.focusMaand === "2026-11");
check("monthly.json: de volledige uitvoer EN elke stap als eigen deel",
  run.delen.length === 2 && run.delen[0].naam === "volledige uitvoer" && run.delen[1].naam === "stap 1 Macro" && run.delen[1].tekst === "stap",
  JSON.stringify(run.delen));
const zonderVol = leesMaandrun({ steps: [{ output: "een" }, { output: "twee" }, { output: "  " }] });
check("zonder fullOutput: alleen de stappen, lege stap overgeslagen", zonderVol.delen.length === 2 && zonderVol.tekst === "een\n\ntwee" && zonderVol.klant === null && zonderVol.focusMaand === null);

// Een fout die ALLEEN in een stap staat, moet de controle vinden (in de run van 8 december stonden
// "target €831 (+364,6%)" en "ROAS 11,70x" alleen in de stappen, niet in de volledige uitvoer).
const metStapfout = leesMaandrun({
  clientId: "gads-1", period: { end: "2026-11-30" },
  fullOutput: "Het account kostte in november € 28.758,10.",
  steps: [
    { step: 1, name: "Macro", output: "Het account kostte in november € 28.758,10." },
    { step: 12, name: "Synthese", output: `${A} kostte € 4.321,99.` },
  ],
});
const perDeel = metStapfout.delen.map((d) => ({ naam: d.naam, telling: controleerCijfers(d.tekst, register).telling }));
check("de fout in stap 12 wordt gevonden", perDeel.find((d) => d.naam === "stap 12 Synthese")?.telling.niet_gevonden === 1, JSON.stringify(perDeel));
check("en de volledige uitvoer is schoon", perDeel.find((d) => d.naam === "volledige uitvoer")?.telling.niet_gevonden === 0);

// ── Acuut zonder uitschieter ─────────────────────────────────────────────────

// Een account met een grillige ROAS: november (0,13) ligt binnen wat het jaar al liet zien.
const reeks: SegmentRij[] = [];
const roas = [0.32, 0.5, 0.03, 1.2, 0.8, 0.4, 2.1, 1.0, 0.6, 1.5, 0.9, 3.11, 0.13];
roas.forEach((r, i) => {
  const kosten = 27000 + (i % 3) * 500;
  reeks.push(rij("account", "account", maandPlus("2025-11", i), kosten, 60 + (i % 4) * 20, r * kosten, 10000, 500000));
});
const acuut = acuutZonderUitschieter("## Kern\nAcute breuklijn in gerapporteerde conversiewaarde.", reeks, "2026-11");
check("'acute breuklijn' terwijl november binnen het jaar ligt: kandidaat", !!acuut && acuut.woorden.length === 2 && /roas 0,13 binnen 0,03 tot 3,11/.test(acuut.bewijs), JSON.stringify(acuut));
check("zonder alarmwoord geen kandidaat", acuutZonderUitschieter("De ROAS daalde naar 0,13.", reeks, "2026-11") === null);
const echteBreuk = reeks.map((r) => (r.periode === "2026-11" ? { ...r, kosten: 90000 } : r));
check("een echte uitschieter (kosten ver boven het jaar) geeft geen kandidaat", acuutZonderUitschieter("Acute breuk.", echteBreuk, "2026-11") === null);
check("te weinig maanden: geen kandidaat", acuutZonderUitschieter("Acute breuk.", reeks.slice(-4), "2026-11") === null);
check("'acuut' telt ook, 'acupunctuur' niet", acuutZonderUitschieter("Een acuut probleem.", reeks, "2026-11") !== null
  && acuutZonderUitschieter("Acupunctuur.", reeks, "2026-11") === null);

// ── Voor het feitenblad van de maandanalyse (blok B1) ───────────────────────

const [metJaar] = haalGetallen("De waarde was in november 2025 € 8.990,97.", register);
check("een maand met jaartal is die maand, niet de laatste november", metJaar?.periodes?.join() === "2025-11", String(metJaar?.periodes));
check("zonder jaartal blijft het de laatste maand met die naam", haalGetallen("In november € 28.758,10.", register)[0]?.periodes?.join() === "2026-11");
check("het jaar-eerder-getal met jaartal is gevonden", een("Het account had in november 2025 € 8.990,97 conversiewaarde.").oordeel === "gevonden");
const [vs] = haalGetallen("De conversies van het account stegen in de VS met +15,4% maand op maand.", register);
check("'VS' (Verenigde Staten) is geen 'vs' (verschil)", !!vs && !vs.relaties.includes("verschil") && vs.relaties.includes("mom"), String(vs?.relaties));
const [vsKlein] = haalGetallen("Mobiel heeft een CPA die 86,4% hoger ligt vs desktop.", register);
check("'vs' in kleine letters blijft een verschil", !!vsKlein && vsKlein.relaties.includes("verschil"), String(vsKlein?.relaties));
const [mediaan] = haalGetallen("De ROAS ligt -54,4% tegen de mediaan van 12 maanden.", register);
check("'mediaan' is een afstand tot een middenwaarde", !!mediaan && mediaan.relaties.includes("vs_gemiddelde"), String(mediaan?.relaties));

console.log(`cijfercontrole: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
