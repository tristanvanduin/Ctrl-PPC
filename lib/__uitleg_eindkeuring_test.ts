// Eindkeuring "informatieteksten achter een i" (besluit eigenaar, 7 december 2026): de plekken die
// na de vijf deelrondes nog als zichtbare tekst of met de oude Tooltip stonden.
//
// Bewaakt per plek: de uitleg loopt via het ene onderdeel (components/ui/uitleg.tsx), en wat
// zichtbaar moet blijven (de stand van de data, de cijfers, de merktekens) staat er nog.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let fouten = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (!ok) fouten++;
  console.log(`${ok ? "OK  " : "FOUT"} ${naam}${!ok && detail ? ` -- ${detail}` : ""}`);
}
const lees = (pad: string) => readFileSync(join(process.cwd(), pad), "utf8");
const IMPORT = /import \{ (Uitleg|UitlegKop|Uitleg, UitlegKop) \} from "@\/components\/ui\/uitleg";/;

console.log("Kanaalkop: de context-regel achter de i");
{
  const b = lees("components/dashboard/channel-view-header.tsx");
  check("de blurb staat in Uitleg", /<Uitleg label=\{`Uitleg bij \$\{title\}`\}>\{blurb\}<\/Uitleg>/.test(b));
  check("geen blauw blok met de blurb meer", !/<span>\{blurb\}<\/span>/.test(b));
  check("de waarschuwing blijft zichtbaar", /\{warning\}/.test(b));
  check("importeert het ene Uitleg-onderdeel", IMPORT.test(b));
}

console.log("Signaalkaarten: wat de analyse doet achter de i");
{
  const b = lees("components/dashboard/signal-analysis-card.tsx");
  check("de beschrijving staat in Uitleg", /<Uitleg label=\{`Uitleg bij \$\{title\}`\}>\{description\}<\/Uitleg>/.test(b));
  check("geen alinea met de beschrijving meer", !/<p[^>]*>\{description\}<\/p>/.test(b));
  check("importeert het ene Uitleg-onderdeel", IMPORT.test(b));
}

console.log("Prognosetabel: hoe de bandbreedte berekend is achter de i");
{
  const b = lees("components/dashboard/forecast-table.tsx");
  check("de spreidingszin staat in Uitleg", /<Uitleg label="Uitleg bij de bandbreedte">\s*Op basis van de spreiding/.test(b));
  check("geen zichtbare 'O.b.v.'-regel meer", !/O\.b\.v\. de spreiding/.test(b));
  check("de bandbreedte zelf blijft zichtbaar", /\{fmt\(result\.kpi\.forecastLow\)\} – \{fmt\(result\.kpi\.forecastHigh\)\}/.test(b));
  check("het merkteken jaardoel staat er nog", /data-cijfer="jaardoel"/.test(b));
  check("importeert het ene Uitleg-onderdeel", IMPORT.test(b));
}

console.log("Pacing en jaaroverzicht per kanaal: methode achter de i, stand zichtbaar");
{
  const b = lees("components/dashboard/pacing-jaaroverzicht.tsx");
  check("de methode van de vergelijking in Uitleg", /<Uitleg label="Uitleg bij de vergelijking met vorig jaar">\{pacing\.methode\}<\/Uitleg>/.test(b));
  check("de stand blijft zichtbaar", /\{pacing\.stand && <p[^>]*>\{pacing\.stand\}<\/p>\}/.test(b));
  check("de hele voetregel staat niet meer als alinea", !/\{pacing\.voetregel\}/.test(b));
  // De zin over het doel van Kosten (kostenDoelTekst: tegen het jaarbudget, zoals Doelen) in Uitleg.
  check("de zin over het kostendoel in Uitleg", /<Uitleg label="Uitleg bij het jaaroverzicht"[^>]*>\s*\{kostenDoelTekst\(rijen\)\}/.test(b));
  const uitgesloten = b.indexOf("{uitgesloten && ` ${uitgesloten}`}");
  check("uitgesloten kanalen blijven zichtbaar, buiten de Uitleg",
    uitgesloten > -1 && uitgesloten < b.indexOf('<Uitleg label="Uitleg bij het jaaroverzicht"'));
  check("importeert het ene Uitleg-onderdeel", IMPORT.test(b));
}

console.log("Geen oude Tooltip meer als uitleg (die opent niet op tik)");
for (const pad of ["components/dashboard/objective-insights.tsx", "components/dashboard/video-performance.tsx"]) {
  const b = lees(pad);
  check(`${pad}: geen Tooltip`, !/components\/ui\/tooltip/.test(b));
  check(`${pad}: gebruikt het ene Uitleg-onderdeel`, IMPORT.test(b));
}

if (fouten > 0) {
  console.error(`\n${fouten} fout(en)`);
  process.exit(1);
}
console.log("\nalles in orde");
