// De informatieteksten op de kanaaltabbladen (views, pacing en prognose) staan achter een i-knop,
// niet als losse alinea (besluit eigenaar, 7 december 2026: "Ik wil ook alle informatie teksten
// achter een 'i' hebben. Zeker op mobiel neemt het teveel ruimte in beslag.").
// Draaien: tsx --tsconfig ./tsconfig.json lib/__uitleg_kanaaltabs_test.ts
//
// Per omgebouwd bestand: elke uitlegtekst staat in de bron als `uitleg=` van Sectie, Deelkop of
// CollapsiblePanel (die hem via Uitleg tonen, zie lib/__uitleg_koppen_test.ts) of binnen een
// <Uitleg>; en NIET meer als `bijschrift=`, `subtitle=` of losse <p>/<span>-alinea. Daarnaast wat
// bewust zichtbaar blijft: korte labels ("Video"), het venster van de campagnetabel in de
// vertrouwde weergave (daar staat geen Vensterlabel), en meldingen met een actie.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");
const lees = (pad: string) => readFileSync(join(wortel, "components", "dashboard", pad), "utf8");

/**
 * Hoe wordt de tekst op positie `i` in de bron getoond? "Uitleg" als hij binnen een open
 * <Uitleg>...</Uitleg> staat; anders het laatste toonpunt ervoor: een prop (`uitleg=`,
 * `bijschrift=`, `subtitle=`) of een gewoon element (<p, <span, <div).
 */
function toonwijzeOp(bron: string, i: number): string | null {
  const voor = bron.slice(0, i);
  if (voor.lastIndexOf("<Uitleg") > voor.lastIndexOf("</Uitleg>")) return "Uitleg";
  const kandidaten: [string, RegExp][] = [
    ["uitleg", /\buitleg=/g],
    ["bijschrift", /\bbijschrift=/g],
    ["subtitle", /\bsubtitle=/g],
    ["element", /<(p|div|span)\b[^>]*>/g],
  ];
  let beste: [string, number] | null = null;
  for (const [naam, re] of kandidaten) {
    for (const m of voor.matchAll(re)) {
      if (!beste || m.index! > beste[1]) beste = [naam, m.index!];
    }
  }
  return beste?.[0] ?? null;
}

/** De toonwijze van ELKE plek waar `fragment` staat. */
function toonwijzen(bron: string, fragment: string): string[] {
  const uit: string[] = [];
  for (let i = bron.indexOf(fragment); i >= 0; i = bron.indexOf(fragment, i + 1)) uit.push(toonwijzeOp(bron, i) ?? "?");
  return uit;
}
const toonwijze = (bron: string, fragment: string) => toonwijzen(bron, fragment)[0] ?? null;

const ACHTER_I: Record<string, string[]> = {
  "google-view.tsx": [
    "Elk blok zegt in zijn kop welk venster het gebruikt",
    "Per week: hoeveel weken zijn we van",
    "Waar de spend naartoe ging, binnen de gekozen periode",
    "De cijfers achter de grafiek en de tegels bovenaan",
    "Als twee eigen grafieken",
    "De koppeling, wat dit kanaal levert",
    "Vaste vensters: het kalenderjaar, de beurs en waar het verkeer",
    "Jaardoelen vs bijgestelde prognose",
    "CPA en conversies per maand binnen de gekozen periode",
    "Hoe gezond is dit campagnetype",
    "Alle campagnes van dit account over de gekozen periode",
    "Welk type doelgroep",
    "Hoe de creatives eruitzien",
    "Zoektermen, ad groups en producten",
    "Jaarprognose tegen het jaardoel",
    "Doorrekening van een hoger of lager mediabudget",
    "Gerealiseerd plus prognose per maand",
  ],
  "meta-view.tsx": [
    "Vaste vensters:",
    "Per week: hoeveel weken zijn we van",
    "Jaardoelen vs bijgestelde prognose",
    "Waar het budget heen ging en wie we bereikten, en het maandverloop",
    "Kerncijfers over 28 dagen",
    "Welke campagnes bij welk doel horen",
    "Alle campagnes van dit account over de gekozen periode",
    "Welke leeftijds- en gendergroepen",
    "Creatives, hun prestaties en vermoeidheid",
    "Campagnes die kosten maken zonder conversie",
  ],
  "linkedin-view.tsx": [
    "Vaste vensters:",
    "Per week: hoeveel weken zijn we van",
    "Jaardoelen vs bijgestelde prognose",
    "Wie we bereikten, en het maandverloop",
    "Kerncijfers over 28 dagen",
    "Welke campagnes bij welk doel horen",
    "Alle campagnes van dit account over de gekozen periode",
    "Welke functies, senioriteit",
    "Creatives, hun prestaties en vermoeidheid",
    "Campagnes die kosten maken zonder conversie",
  ],
  "microsoft-view.tsx": [
    "Vaste vensters:",
    "Per week: hoeveel weken zijn we van",
    "Jaardoelen vs bijgestelde prognose",
    "Kerncijfers over 28 dagen",
    "Campagnes over de gekozen periode",
  ],
  "kanaal-overzicht-nieuw.tsx": [
    "Elk blok zegt in zijn kop welk venster het gebruikt",
    "Per week: hoeveel weken zijn we van",
    "verdelingBijschrift}",
    "De cijfers achter de grafiek en de tegels bovenaan",
    "Dezelfde maanden als de grafiek bovenaan",
    "Kerncijfers over 28 dagen, en de maanden van de gekozen periode als tabel",
    "De koppeling, wat dit kanaal levert",
  ],
  "channel-forecast-sections.tsx": [
    "Lopende en volgende maand op run-rate",
    "Doorrekening van een hoger of lager mediabudget op dezelfde CPA",
    "Spend en resultaat per maand, run-rate-basis",
  ],
  "channel-forecast.tsx": [
    "Run-rate-prognose: de lopende maand geprojecteerd",
    "Lineaire trend over de recente maanden",
  ],
  "channel-budget-scenario.tsx": [
    "Wat levert een budgetwijziging op voor de volgende volle maand?",
    "Aanname: CPA blijft constant bij budgetwijziging.",
  ],
  "budget-scenario.tsx": [
    "Wat levert een budgetwijziging op? Berekend met constante CPA",
    "Aanname: CPA blijft constant bij budgetwijziging (tCPA biedstrategie).",
  ],
  "channel-pacing.tsx": ["Rechte lijn tot het eind van de maand, geen seizoensmodel"],
  "pacing-monitor.tsx": ["{convSeizoen}"],
  "dgm-view.tsx": [
    "Geen tegenspraak: de voortgang op de kaarten is niet tijd-gecorrigeerd",
  ],
  "fair-weeks-overview.tsx": [
    "Elke kolom is een week, aflopend naar de beursweek toe",
    "De ratio geeft aan of je boven of onder verwachting zit",
  ],
  "channel-performance.tsx": ["Alle cijfers hieronder zijn her-geaggregeerd uit de"],
  "geo-clone-overview.tsx": ["Deze cijfers zijn <strong>her-geaggregeerd per beurs</strong> uit de campagnedata"],
};

console.log("Uitleg achter de i, per bestand");
for (const [bestand, fragmenten] of Object.entries(ACHTER_I)) {
  const bron = lees(bestand);
  for (const f of fragmenten) {
    const wijzen = toonwijzen(bron, f);
    // Elke plek, ook een tweede (de vertrouwde en de nieuwe weergave hebben soms dezelfde kop): geen
    // kopie die ergens anders toch nog als alinea staat.
    check(`${bestand}: "${f.slice(0, 50)}" loopt overal via Uitleg`,
      wijzen.length > 0 && wijzen.every((w) => w === "uitleg" || w === "Uitleg"), `toonwijzen: ${wijzen.join(", ")}`);
  }
  const gebruiktUitleg = /\buitleg=/.test(bron) || /<Uitleg\b/.test(bron);
  check(`${bestand}: gebruikt uitleg`, gebruiktUitleg);
  if (/<Uitleg\b/.test(bron)) {
    check(`${bestand}: importeert het ene Uitleg-onderdeel`, /import \{ Uitleg \} from "@\/components\/ui\/uitleg";/.test(bron));
  }
}

console.log("Wat zichtbaar blijft");
{
  const google = lees("google-view.tsx");
  check("google: 'Video en placements' blijft een zichtbaar label", toonwijze(google, '"Video en placements"') === "bijschrift");
  check("google: 'video en placements' blijft de subtitel van het paneel", toonwijze(google, '"video en placements"') === "subtitle");
  check("google: het venster van de vertrouwde campagnetabel blijft zichtbaar",
    /bijschrift=\{nieuw \? undefined : "Alle campagnes van dit account over de laatste 30 dagen"\}/.test(google));
  for (const k of ["meta-view.tsx", "linkedin-view.tsx"]) {
    const b = lees(k);
    check(`${k}: 'Video' blijft een zichtbaar label`, toonwijze(b, '"Video"') === "bijschrift");
    check(`${k}: het venster van de vertrouwde campagnetabel blijft zichtbaar`,
      /bijschrift=\{nieuw \? undefined : "Alle campagnes van dit account over de laatste 28 dagen"\}/.test(b));
  }
  check("microsoft: het venster van de vertrouwde campagnetabel blijft zichtbaar",
    /bijschrift=\{nieuw \? undefined : "Campagnes over de laatste 28 dagen"\}/.test(lees("microsoft-view.tsx")));
  const overzicht = lees("kanaal-overzicht-nieuw.tsx");
  check("kanaaloverzicht: 'video' blijft de subtitel van het paneel", toonwijze(overzicht, '"video"') === "subtitle");

  const forecast = lees("channel-forecast.tsx");
  check("prognose: het voorbehoud bij weinig dagen blijft zichtbaar", toonwijze(forecast, "Nog weinig dagen deze maand") === "element");
  check("prognose: 'te weinig maanden voor een trend' blijft zichtbaar", toonwijze(forecast, "Te weinig maanden voor een trend") === "element");
  // Review 7 december 2026: wat de prognose NIET is en over welke kanalen hij gaat, is een
  // leesvoorbehoud en een afbakening, geen methode. Dat stond eerst alleen nog in de bubbel.
  check("prognose: 'tempo-indicatie, geen doelprognose' blijft zichtbaar",
    toonwijze(forecast, "Tempo-indicatie, geen doelprognose") === "element" && /data-prognose-afbakening/.test(forecast));
  check("prognose: de kanaalafbakening van blended blijft zichtbaar (en staat niet ook nog in de bubbel)",
    toonwijzen(forecast, "Meta + LinkedIn samen; Google staat apart").join() === "element");
  check("budgetscenario: het tekort met de actie blijft zichtbaar", toonwijze(lees("budget-scenario.tsx"), "conversies tekort. Verhoog het budget") === "element");
  check("kanaalpacing: de vensterregel blijft zichtbaar", toonwijze(lees("channel-pacing.tsx"), "Maand tot nu · dag") === "element");
  check("pacing: de vensterregel blijft zichtbaar", /Gerealiseerd t\/m \{MONTH_LABELS/.test(lees("pacing-monitor.tsx")));

  const dgm = lees("dgm-view.tsx");
  check("doelen: het merkteken data-cijfer=\"jaardoel\" staat er nog", /data-cijfer="jaardoel" data-kpi=\{kpi\} data-reeks=\{reeks\}/.test(dgm));
  check("doelen: de samenvattingszin met data-doel-bereik staat er nog", /data-doel-bereik=\{gebruikteReeks\}/.test(dgm));
  check("doelen: de factoruitleg (een oordeel per factor) blijft zichtbaar", toonwijze(dgm, "{f.description}") === "element");
  // Review 7 december 2026: "Zonder dit label lezen ze als tegenstrijdig i.p.v. aanvullend" ("61%
  // gehaald" naast "35% achter"). Een leesvoorbehoud tegen een verkeerde conclusie, op een tabblad
  // dat naar de klant gaat: de korte vorm blijft zichtbaar, alleen het waarom staat achter de i.
  check("doelen: 'tot nu toe, niet tijd-gecorrigeerd' staat zichtbaar boven de kaartenrij",
    toonwijze(dgm, "tot nu toe, niet tijd-gecorrigeerd") === "element" && /data-voortgang-voorbehoud/.test(dgm));
  check("doelen: onder de samenvattingszin staat zichtbaar wat de afwijking is",
    toonwijze(dgm, "Verwacht op het jaardoel bij de huidige trend") === "element" && /data-afwijking-voorbehoud/.test(dgm));
  check("doelen: de doelkaart zet het voorbehoud niet achter een i", !/Uitleg bij de voortgang van/.test(dgm));

  const fair = lees("fair-weeks-overview.tsx");
  check("beursweken: de melding over een ontbrekende beursdatum blijft zichtbaar", toonwijze(fair, "staat nog niet in de instellingen") === "element");
  check("beursweken: 'geen jaardoel ingesteld' blijft zichtbaar", /!heeftVerwachting && " · geen jaardoel ingesteld voor dit kanaal/.test(fair));

  check("kanaalcijfers: 'Beurs-scope ... actief' blijft zichtbaar", /Beurs-scope <strong>\{geoClone\}<\/strong> actief\./.test(lees("channel-performance.tsx")));
  check("pacing: het merkteken data-pacing-duiding staat er nog", /data-pacing-duiding/.test(lees("pacing-monitor.tsx")));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
