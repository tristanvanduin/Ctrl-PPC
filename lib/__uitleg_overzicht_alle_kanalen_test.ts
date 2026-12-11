// Informatieteksten op Overzicht en Alle kanalen staan achter een i (besluit eigenaar, 7 december
// 2026: "Ik wil ook alle informatie teksten achter een 'i' hebben. Zeker op mobiel neemt het teveel
// ruimte in beslag.").
// Draaien: tsx --tsconfig ./tsconfig.json lib/__uitleg_overzicht_alle_kanalen_test.ts
//
// Per omgebouwd bestand legt deze test vast dat de uitleg via Uitleg loopt (components/ui/uitleg.tsx,
// direct of via de prop `uitleg` van Sectie, Deelkop en CollapsiblePanel) en dat de oude losse
// uitlegalinea of het oude bijschrift er niet meer staat. Wat zichtbaar hoort te blijven (een cijfer,
// een stand van de data, een lege staat met wat te doen) staat er ook in, zodat een volgende ronde die
// niet per ongeluk mee achter de i schuift.
//
// Bewust een brontoets en geen render: de bubbel van Uitleg rendert pas bij openen (een portal), dus
// in statische HTML is "niet zichtbaar" niet van "weg" te onderscheiden. De render-toetsen staan bij
// de onderdelen zelf (lib/__uitleg_koppen_test.ts, lib/__overzicht_hoogte_test.ts,
// lib/api/__blended_pacing_test.ts).

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");
const lees = (pad: string) => readFileSync(join(wortel, "components/dashboard", pad), "utf8");
/** De bron zonder commentaar, zodat een zin in een toelichting niet als zichtbare tekst telt. */
const zonderCommentaar = (bron: string) => bron.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const importeertUitleg = (bron: string) => /import \{ Uitleg \} from "@\/components\/ui\/uitleg";/.test(bron);

/** Een uitleg-prop (Sectie, Deelkop, CollapsiblePanel) met deze tekst. */
const alsUitlegProp = (bron: string, tekst: string) =>
  new RegExp(`uitleg=\\{?[\`"][^\`"]*${tekst.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(bron);
/** Een bijschrift- of subtitle-prop met deze tekst. */
const alsBijschrift = (bron: string, tekst: string) =>
  new RegExp(`(bijschrift|subtitle)=\\{?[\`"][^\`"]*${tekst.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(bron);
/** De tekst staat binnen een <Uitleg ...>...</Uitleg>. */
const inUitleg = (bron: string, tekst: string) =>
  [...bron.matchAll(/<Uitleg\b[\s\S]*?<\/Uitleg>/g)].some((m) => m[0].replace(/\s+/g, " ").includes(tekst));

console.log("client-dashboard.tsx");
{
  const b = zonderCommentaar(lees("client-dashboard.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  for (const t of ["Jaarprognose over alle kanalen samen", "Meta, LinkedIn en Microsoft Ads samen", "Gerealiseerd plus prognose per maand",
    "Voorstellen uit de analyses; accepteren", "Aanbevelingen, hypotheses en de taken", "Platform-/bureaubreed voorbeeld"]) {
    check(`'${t}' via uitleg, niet als bijschrift`, alsUitlegProp(b, t) && !alsBijschrift(b, t));
  }
  check("'Zonder Google' blijft als kort label", /bijschrift="Zonder Google"/.test(b));
  for (const t of ["Losse analyses, direct uit de data", "Funnel, KPI-verhoudingen, video/PMax, markten", "Eén synthese over alle kanalen samen"]) {
    check(`paneel '${t}' via uitleg, niet als subtitle`, alsUitlegProp(b, t) && !alsBijschrift(b, t));
  }
  check("geen CollapsiblePanel van de analyses met een subtitle meer", !/<CollapsiblePanel id="analyse-[^\n]*subtitle=/.test(b));
  check("de landingsplek van de uitkomsten in de i bij 'Wat er klaarstaat', niet als alinea",
    /<Section\s+uitleg=\{<>[\s\S]*?landen in het tabblad <strong>Bevindingen<\/strong>[\s\S]*?Wat er klaarstaat/.test(b)
      && !/<p className="text-meta text-muted-foreground pt-2">\s*De uitkomsten/.test(b));
  check("de beurs: waarom deze projectie in de i, de orientatie blijft", inUitleg(b, "de juiste projectie voor een beurs") && /Je zit in de beurs <strong>\{geoClone\}<\/strong>/.test(b));
  check("God View zonder demo: waar hij staat blijft, het waarom in de i",
    /God View staat op een eigen pagina: God View in de zijbalk\./.test(b) && inUitleg(b, "platform-/bureaubreed en hoort niet op een klantpagina"));
}

console.log("cross-channel-view.tsx");
{
  const b = zonderCommentaar(lees("cross-channel-view.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  check("waarom blended indicatief is: in de i", inUitleg(b, "Elk kanaal meet zijn eigen attributie") && inUitleg(b, "dezelfde valuta afrekenen"));
  check("het cijfer (claimen samen X conversies, een bovengrens) blijft zichtbaar, buiten de i",
    /claimen de kanalen samen\{" "\}\s*<strong[^>]*>\{fmt\(betrouwbaarheid\.blendedSum\)\} conversies<\/strong>;\s*dat is een bovengrens\./.test(b) && !inUitleg(b, "claimen de kanalen samen"));
  // Review: wat te doen (een waarde aan de conversie hangen) hoort bij de lege staat en blijft
  // zichtbaar; in de i stond het los van de zin waar "daarom" op sloeg.
  {
    const kaart = b.match(/Geen conversiewaarde<\/p>[\s\S]*?<\/div>/)?.[0].replace(/\s+/g, " ") ?? "";
    check("geen conversiewaarde: kop, reden, CPA en wat te doen voor ROAS zichtbaar",
      kaart.includes("levert in deze periode een conversiewaarde, dus die kolom staat er niet")
        && kaart.includes("sturen gaat hier op CPA.")
        && kaart.includes("Voor ROAS moet er in elk kanaal een waarde aan de conversie hangen."), kaart);
    check("geen conversiewaarde: niets ervan achter de i", !/<Uitleg[^>]*geen conversiewaarde/i.test(b)
      && !inUitleg(b, "ROAS") && !inUitleg(b, "die kolom"));
  }
  for (const t of ["Wat elk kanaal opleverde", "Elk blok zegt in zijn kop welk venster", "Per week: hoeveel weken zijn we van",
    "Vaste vensters: het kalenderjaar", "Spend per kanaal per maand en de verdeling", "Jaardoel tegen de prognose",
    "De som over de kanalen, elk met zijn eigen attributievenster"]) {
    check(`'${t}' via uitleg, niet als bijschrift`, alsUitlegProp(b, t) && !alsBijschrift(b, t));
  }
  check("Jaaroverzicht: methode en bovengrens in de i van de deelkop",
    /titel="Jaaroverzicht"\s+uitleg=\{<>[\s\S]*?Jaardoelen vs bijgestelde prognose[\s\S]*?een\s+bovengrens, geen exacte telling/.test(b));
  check("geen losse alinea 'De conversies hieronder zijn de som' meer", !/<p[^>]*>\s*De conversies hieronder zijn de som/.test(b));
  check("een kanaal dat als nul telt (jaarUitgesloten) blijft zichtbaar", /bijschrift=\{jaarUitgesloten \?\? undefined\}/.test(b) && /\{jaarUitgesloten\}<\/p>/.test(b));
  check("de lege periode met actie blijft", /heeft geen enkel kanaal cijfers\. Kies een latere periode/.test(b));
}

console.log("cross-channel-analyses.tsx en master-synthesis-analysis.tsx");
for (const [pad, tekst, leeg] of [
  ["cross-channel-analyses.tsx", "Eén samenhangend verhaal uit de afgeronde maandanalyses", "Nog geen synthese. Die verschijnt automatisch"],
  ["cross-channel-analyses.tsx", "Eén deterministische run; de sub-analyses hieronder", "Nog geen synthese. Die verschijnt automatisch"],
  ["master-synthesis-analysis.tsx", "Synthetiseert de laatste kanaal-aanbevelingen", "Nog geen Master Synthesis gedraaid"],
] as const) {
  const b = zonderCommentaar(lees(pad));
  check(`${pad}: importeert Uitleg`, importeertUitleg(b));
  check(`${pad}: '${tekst.slice(0, 40)}' in de i`, inUitleg(b, tekst));
  check(`${pad}: niet meer als subregel onder de titel`, !new RegExp(`<p className="text-micro text-muted-foreground mt-0\\.5">\\s*${tekst.slice(0, 20)}`).test(b));
  check(`${pad}: de lege staat blijft zichtbaar`, b.includes(leeg) && !inUitleg(b, leeg));
}

console.log("overzicht-trechter.tsx");
{
  const b = zonderCommentaar(lees("overzicht-trechter.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  check("de aandelen-uitleg in de i van Bijdrage per kanaal", inUitleg(b, "De aandelen gaan over alle kanalen samen en tellen elk op tot 100"));
  check("geen tekstlink 'Waarom deze kenmerken' meer", !/id="bijdrage-waarom"/.test(b));
}

console.log("overzicht-wat-nu.tsx");
{
  const b = zonderCommentaar(lees("overzicht-wat-nu.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  check("de selectie in de i", inUitleg(b, "nieuwste voorstellen uit de wachtrij"));
  check("het venster blijft zichtbaar, met data-venster", /data-venster="vast">\s*laatste \{LOGBOEK_DAGEN\} dagen/.test(b));
}

console.log("blended-pacing.tsx");
{
  const b = zonderCommentaar(lees("blended-pacing.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  check("de methode van de voetregel in de i", /<Uitleg label="Uitleg bij de pacing">\{methode\}<\/Uitleg>/.test(b));
  check("geen voetregel-alinea onder de cijfers meer", !/\{voetregel\}/.test(b));
  check("de stand van de data (buiten, deels, als nul) blijft zichtbaar", /\{stand && \(/.test(b));
  check("de vensterregel blijft", /Jaar tot en met \{formatMonth\(cijfers\.totMaand\)\}/.test(b));
}

console.log("campaigns-per-channel.tsx");
{
  const b = zonderCommentaar(lees("campaigns-per-channel.tsx"));
  check("de vensterzin via uitleg",
    /uitleg=\{activeChannels\.length === 0 \? undefined : "Volgt de gekozen periode niet: elk kanaal noemt zijn eigen venster\."\}/.test(b)
      && /uitleg=\{blokken\.length === 0 \? undefined : "Volgt de gekozen periode per dag\."\}/.test(b));
  check("de vensterzin niet meer in het bijschrift", !/bijschrift=\{[^}]*Volgt de gekozen periode/.test(b.replace(/\n/g, " ")));
  check("de telling per kanaal blijft in het bijschrift", (b.match(/`Actief op \$\{/g) ?? []).length === 2);
}

console.log("kanaal-health-ranking.tsx");
{
  const b = zonderCommentaar(lees("kanaal-health-ranking.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  check("de radarmethode in de i", inUitleg(b, "De radar is het gemiddelde per as"));
  check("geen toelichting-alinea meer", !/const toelichting/.test(b) && !/\{toelichting\}/.test(b));
  check("het korte label blijft", /elk kanaal tegen zijn eigen maatstaf/.test(b));
}

console.log("monthly-overview.tsx");
{
  const b = zonderCommentaar(lees("monthly-overview.tsx"));
  check("importeert Uitleg", importeertUitleg(b));
  check("de leesuitleg in de i", inUitleg(b, "ratio geeft aan of je boven of onder verwachting zit"));
  check("geen subregel onder de titel meer", !/<p className="text-meta text-muted-foreground mt-0\.5">\s*Vorige, huidige/.test(b));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
