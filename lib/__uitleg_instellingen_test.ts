// De informatieteksten van instellingen, beheer, rapportage en bestanden staan achter een i-knop
// (besluit eigenaar, 7 december 2026: "Ik wil ook alle informatie teksten achter een 'i' hebben.
// Zeker op mobiel neemt het teveel ruimte in beslag.").
// Draaien: tsx --tsconfig ./tsconfig.json lib/__uitleg_instellingen_test.ts
//
// Per omgebouwd bestand legt deze test vast:
//  1. het bestand gebruikt Uitleg uit components/ui/uitleg.tsx (geen eigen variant);
//  2. elke uitlegtekst staat BINNEN een <Uitleg>...</Uitleg> (of in de prop `uitleg=` van een
//     paneel), en dus niet meer als losse alinea onder de titel;
//  3. de <Uitleg> staat nooit binnen een <label>: een knop is labelable, dus een i in een label wordt
//     het gelabelde element, en een klik op het label opent dan de uitleg in plaats van het veld;
//  4. wat zichtbaar moet blijven (een telling, een venster, een status) staat er nog buiten.
//
// Een bronstest en geen render: deze onderdelen halen bij het mounten data op (Supabase, fetch), en
// wat hier bewaakt wordt is waar de tekst in de opmaak staat, niet wat de data is.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");
const lees = (pad: string) => readFileSync(join(wortel, pad), "utf8");

/** Staat `fragment` binnen een <Uitleg ...>...</Uitleg> of in een `uitleg=`-prop? */
function binnenUitleg(bron: string, fragment: string): boolean {
  const i = bron.indexOf(fragment);
  if (i < 0) return false;
  const voor = bron.slice(0, i);
  const open = voor.lastIndexOf("<Uitleg");
  const dicht = voor.lastIndexOf("</Uitleg>");
  if (open > dicht) return true;
  // CollapsiblePanel: uitleg="..." of uitleg={<>...</>}
  const prop = voor.lastIndexOf("uitleg=");
  if (prop < 0) return false;
  const stuk = voor.slice(prop + "uitleg=".length);
  if (stuk.startsWith('"')) return !stuk.slice(1).includes('"');
  if (stuk.startsWith("{")) {
    // Vooruit tellen vanaf de prop tot zijn eigen sluitaccolade: ligt het fragment daarvoor, dan
    // zit het in de prop. (Achteruit tellen faalt op de accolades in de kinderen van het paneel.)
    let diepte = 0;
    for (let j = prop + "uitleg=".length; j < bron.length; j++) {
      if (bron[j] === "{") diepte += 1;
      else if (bron[j] === "}" && --diepte === 0) return i < j;
    }
  }
  return false;
}

/** Hoe vaak komt `fragment` voor? Eén keer: geen tweede, zichtbare kopie ernaast. */
const aantal = (bron: string, fragment: string) => bron.split(fragment).length - 1;

/** Een <Uitleg binnen een open <label>? */
function uitlegInLabel(bron: string): boolean {
  for (const m of bron.matchAll(/<Uitleg\b/g)) {
    const voor = bron.slice(0, m.index);
    const open = Math.max(voor.lastIndexOf("<label "), voor.lastIndexOf("<label>"));
    if (open > voor.lastIndexOf("</label>")) return true;
  }
  return false;
}

const BESTANDEN: { pad: string; uitleg: string[]; zichtbaar?: string[] }[] = [
  { pad: "app/(app)/admin/page.tsx",
    uitleg: ["Activiteit komt uit de sessies", "Een segment mag pas gedeeld worden", "Wat de modelaanroepen kostten",
      "De rol bepaalt wat iemand mag", "Alleen bureaus met deze schakelaar aan"],
    zichtbaar: ["Deze cijfers zijn alleen zichtbaar als beheerder", "haalt de drempel"] },
  { pad: "app/(app)/settings/page.tsx",
    uitleg: ["Selecteer welke klanten zichtbaar zijn in het menu.", "Bundel accounts en leg vast wat de bundel betekent.",
      "is een antwoord: kies dan Specialist of Vrije map", "het naamalgoritme hem bij elke ronde",
      // Visuele ronde 11 december 2026 (C33): de lege kaart Architectuur (API Calls, Data Flow, Fallback)
      // is weg, en de kop noemt .env.local niet meer.
      "Koppelingen en configuratie van het bureau",
      "telt de accounts die de koppeling van je bureau bereikt",
      // GA4 en Search Console staan uit tot hun eigen Google-verificatie (8 december 2026).
      "vragen een eigen Google-verificatie van hun toegangsrechten"],
    zichtbaar: ["{visibleCount} van {allClients.length} zichtbaar.", "{groups.length} groep", "Koppel hieronder Google Ads.",
      "Klanten van je bureau kies je onder Google Ads-accounts hieronder.",
      // Een waarschuwing bij de verwijderknop: wie hem niet ziet, verwijdert en krijgt de groep terug.
      "Verwijderen helpt niet: de groep komt bij de volgende ronde terug.", "nog niet te koppelen."] },
  { pad: "components/dashboard/client-settings.tsx",
    uitleg: ["Activeer de KPIs waar deze klant op stuurt", "Selecteer welke Google Ads-conversie-acties",
      "Waar deze klant in valt.", "Weet je het niet zeker? Laat leeg", "Staat je niche er niet bij?",
      "Bepaalt de ROAS context", "Voorkomt valse waarschuwingen", "een nul door kapotte meting",
      "Selecteer de landen waarin dit account", "Koppel hier de Merchant productbron", "Vereist voor Merchant API snapshots",
      "Upload het logo van de klant"],
    zichtbaar: ["override(s) actief. De forecast gebruikt", "geselecteerd"] },
  { pad: "components/dashboard/agency-branding-section.tsx", uitleg: ["Deze kleuren gelden voor het hele dashboard", "Upload het eigen logo van je bureau"] },
  { pad: "components/dashboard/branding-view.tsx", uitleg: ["Alleen geldige hex-kleuren (#RRGGBB)"] },
  { pad: "components/dashboard/full-branding-toggle.tsx", uitleg: ["Laat het hele dashboard-chrome"] },
  { pad: "components/dashboard/ga4-settings.tsx",
    uitleg: ["Verrijkt de kanaal-analyses", "Kommagescheiden GA4-eventnamen", "bepaalt de funnel-doorstroom"] },
  { pad: "components/dashboard/search-console-settings.tsx",
    uitleg: ["Verifieert merk-cannibalisatie", "Precies zoals geverifieerd in Search Console", "nooit afgeleid uit campagnenamen"] },
  { pad: "components/dashboard/event-settings.tsx",
    uitleg: ["Leg per beurs, geo-clone of ander terugkerend moment"],
    zichtbaar: ["Alvast ingevuld op basis van het bedrijfsmodel"] },
  { pad: "components/dashboard/geo-clone-settings.tsx",
    uitleg: ["Laat je een veld leeg, dan <strong>erft</strong>"],
    zichtbaar: ["Instellingen voor <strong>{label}</strong>"] },
  { pad: "components/dashboard/conversie-trechter-settings.tsx",
    uitleg: ["De stappen na de klik, zoals het Overzicht", "Hij is geen winkelwagen, afrekenen of aankoop"],
    zichtbaar: ["Nog niets gekozen: hieronder staat de herkenning op naam", "(Google telt deze stap niet)"] },
  { pad: "components/dashboard/channel-conversion-settings.tsx", uitleg: ["Google heeft zijn eigen conversie-acties hierboven"] },
  { pad: "components/dashboard/indelingen-bulk.tsx",
    uitleg: ["Het dashboardsjabloon per klant."], zichtbaar: ["Proefrun, nog niets opgeslagen"] },
  { pad: "components/dashboard/segmentatie-bulk.tsx", uitleg: ["Voor elke klant apart in te vullen bij Instellingen"] },
  // De beschrijving van elke koppelingskaart (Google Ads, Meta, LinkedIn, GA4, Search Console) is de
  // prop `beschrijving`; de kaart zet hem achter de i naast de titel, en de status blijft ernaast.
  { pad: "components/settings/koppeling-kaart.tsx", uitleg: ["{beschrijving}"],
    zichtbaar: ["Niet verbonden", "Laatste fout: {koppeling.lastError}"] },
  { pad: "components/settings/kanaal-koppelingen-sectie.tsx", uitleg: ["De platformkoppelingen hierboven geven het bureau een token"] },
  // De Google Ads-accountkeuze: de uitleg achter de i, wat de gebruiker moet weten om te kiezen ernaast.
  { pad: "components/settings/google-accounts-sectie.tsx",
    uitleg: ["Na het koppelen kiest Ctrl PPC je MCC en voegt het elk actief account", "Ze verschijnen bij iedereen van je bureau"],
    zichtbaar: ["Eén klant is één Google Ads-account.", "Nieuwe klanten staan nu in de zijbalk en onder Klanten."] },
  { pad: "components/dashboard/macrotrends-preview.tsx",
    uitleg: ["Eigen portfolio per bureau"], zichtbaar: ["Getoond: {laatsteMaand}, top 20 op spend."] },
  { pad: "components/dashboard/client-reporting.tsx",
    uitleg: ["Maandrapportage — per metric", "Een rapport zet de maand van deze klant op papier"],
    zichtbaar: ["Nog geen rapportages", "ca. 30-60 sec"] },
  { pad: "components/dashboard/client-files.tsx", uitleg: ["rapportages en andere documenten per klant"] },
  { pad: "components/scripts/script-library.tsx",
    uitleg: ["Bewaar hier de Google Ads-scripts"], zichtbaar: ["Nog geen scripts opgeslagen"] },
];

for (const { pad, uitleg, zichtbaar = [] } of BESTANDEN) {
  console.log(pad);
  const bron = lees(pad);
  check(`${pad}: gebruikt Uitleg uit components/ui/uitleg`,
    /import \{ Uitleg \} from "@\/components\/ui\/uitleg";/.test(bron));
  check(`${pad}: geen eigen Info-icoon als i-knop naast Uitleg`, !/function\s+(Uitleg|InfoKnop|Info[A-Z]\w*)\s*\(/.test(bron));
  for (const t of uitleg) {
    check(`${pad}: "${t}" staat achter de i`, binnenUitleg(bron, t), aantal(bron, t) === 0 ? "(niet gevonden)" : "");
    check(`${pad}: "${t}" staat er één keer, niet ook nog als losse alinea`, aantal(bron, t) === 1, `${aantal(bron, t)}x`);
  }
  for (const t of zichtbaar) {
    check(`${pad}: "${t}" blijft zichtbaar`, bron.includes(t) && !binnenUitleg(bron, t));
  }
  check(`${pad}: geen Uitleg binnen een <label>`, !uitlegInLabel(bron));
}

// De zelftest van de hulpjes: zonder deze zou "staat achter de i" ook slagen op een detector die
// alles goedkeurt.
console.log("zelftest");
{
  const goed = `<h2>Titel<Uitleg label="x">Hoe je dit leest.</Uitleg></h2>`;
  const fout = `<h2>Titel</h2>\n<p className="text-meta">Hoe je dit leest.</p>`;
  const naUitleg = `<h2>Titel<Uitleg label="x">a</Uitleg></h2>\n<p>Hoe je dit leest.</p>`;
  check("zelftest: binnen Uitleg wordt herkend", binnenUitleg(goed, "Hoe je dit leest."));
  check("zelftest: losse alinea wordt afgekeurd", !binnenUitleg(fout, "Hoe je dit leest."));
  check("zelftest: alinea na een gesloten Uitleg wordt afgekeurd", !binnenUitleg(naUitleg, "Hoe je dit leest."));
  check("zelftest: paneelprop uitleg={<>...</>} wordt herkend",
    binnenUitleg(`<Paneel\n  uitleg={<>\n    Hoe je dit leest.\n  </>}\n>`, "Hoe je dit leest."));
  check("zelftest: tekst na een gesloten paneelprop wordt afgekeurd",
    !binnenUitleg(`<Paneel uitleg={<>a</>}>\n<p>Hoe je dit leest.</p>`, "Hoe je dit leest."));
  check("zelftest: Uitleg in een label wordt gevonden",
    uitlegInLabel(`<label className="block"><span>X</span><Uitleg>y</Uitleg><input /></label>`));
  check("zelftest: Uitleg naast een label wordt goedgekeurd",
    !uitlegInLabel(`<div><label htmlFor="a">X</label><Uitleg>y</Uitleg></div>`));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
