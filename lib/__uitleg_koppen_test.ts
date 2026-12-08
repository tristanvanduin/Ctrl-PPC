// De uitleg van een kop staat achter een i-knop, niet als losse alinea (besluit eigenaar, 7 december
// 2026: "Ik wil ook alle informatie teksten achter een 'i' hebben. Zeker op mobiel neemt het teveel
// ruimte in beslag.").
// Draaien: tsx --tsconfig ./tsconfig.json lib/__uitleg_koppen_test.ts
//
// Sectie, Deelkop en CollapsiblePanel hebben daarvoor een prop `uitleg`. Deze test legt per onderdeel
// vast dat die prop via Uitleg (components/ui/uitleg.tsx) loopt: een knop met aria-label direct na de
// titel, en de tekst NIET zichtbaar in de kop. Bij het paneel ook: de i zit niet in de open/dicht-knop
// (een knop in een knop is ongeldige HTML, en een tik op de i zou het paneel dichtklappen). En zonder
// uitleg is de kop wat hij was.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Sectie, Deelkop } from "../components/ui/sectie";
import { CollapsiblePanel } from "../components/ui/disclosure";
import { Uitleg, UitlegKop } from "../components/ui/uitleg";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const UITLEG = "Zo lees je dit blok: elke rij is een maand.";
const wortel = join(import.meta.dirname, "..");
const lees = (pad: string) => readFileSync(join(wortel, pad), "utf8");

/** Staat er ergens een <button> binnen een <button>? */
function knopInKnop(html: string): boolean {
  let diepte = 0;
  for (const m of html.matchAll(/<(\/?)button\b/g)) {
    diepte += m[1] ? -1 : 1;
    if (diepte > 1) return true;
  }
  return false;
}

console.log("Sectie");
{
  const html = renderToStaticMarkup(createElement(Sectie, { titel: "Gezondheid", uitleg: UITLEG } as ComponentProps<typeof Sectie>, "x"));
  check("de i staat in de h2, direct na de titel", /<h2[^>]*>Gezondheid<button[^>]*aria-label="Uitleg bij Gezondheid"/.test(html), html);
  check("de uitlegtekst staat niet zichtbaar in de kop", !html.includes(UITLEG), html);
  const kaal = renderToStaticMarkup(createElement(Sectie, { titel: "Gezondheid", bijschrift: "Kort label" } as ComponentProps<typeof Sectie>, "x"));
  check("zonder uitleg: geen knop, het bijschrift blijft", !kaal.includes("<button") && kaal.includes("Kort label"), kaal);
}

console.log("Deelkop");
{
  const venster = createElement("span", { "data-venster": "jaar" }, "jaarblok · 2026");
  const html = renderToStaticMarkup(createElement(Deelkop, { titel: "Jaaroverzicht", uitleg: UITLEG, venster }));
  check("de i staat samen met de titel in één span, vóór het vensterlabel",
    /<h3[^>]*><span>Jaaroverzicht<button[^>]*aria-label="Uitleg bij Jaaroverzicht"[\s\S]*?<\/button><\/span><span data-venster="jaar"/.test(html), html);
  check("de uitlegtekst staat niet zichtbaar in de kop", !html.includes(UITLEG), html);
  const kaal = renderToStaticMarkup(createElement(Deelkop, { titel: "Jaaroverzicht", venster }));
  check("zonder uitleg: de titel als kale tekst, zoals het was", /<h3[^>]*>Jaaroverzicht<span data-venster="jaar"/.test(kaal), kaal);
}

console.log("CollapsiblePanel");
for (const compact of [false, true]) {
  const naam = compact ? "compact" : "gewoon";
  const props = {
    id: "proef", title: "Maandprestaties", subtitle: "28 dagen", uitleg: UITLEG as string | undefined,
    meta: createElement("span", { "data-venster": "vast" }, "laatste 28 dagen"), compact,
  };
  const html = renderToStaticMarkup(createElement(CollapsiblePanel, props as ComponentProps<typeof CollapsiblePanel>, "inhoud"));
  check(`${naam}: de i staat direct na de titel`, /<h3[^>]*>Maandprestaties<\/h3><button[^>]*aria-label="Uitleg bij Maandprestaties"/.test(html), html);
  check(`${naam}: geen knop in een knop`, !knopInKnop(html), html);
  check(`${naam}: de open/dicht-knop heeft de titel als naam en houdt aria-expanded`,
    /<button type="button" aria-expanded="true" aria-controls="paneel-proef" aria-label="Maandprestaties"/.test(html), html);
  check(`${naam}: de uitlegtekst staat niet zichtbaar in de kop`, !html.includes(UITLEG), html);
  check(`${naam}: data-paneel en de meta met data-venster blijven`, html.includes('data-paneel="open"') && html.includes('data-venster="vast"'), html);
  // De meta ligt boven de onzichtbare knoplaag: een ingekort Vensterlabel heeft zijn volledige tekst
  // alleen in `title`, en die verschijnt onder de laag niet bij hover; een link erin werd onklikbaar.
  const metaSpan = html.match(/<span data-paneel-meta="" class="([^"]*)">([\s\S]*?)<\/span><\/span>/);
  check(`${naam}: de meta-wrapper ligt boven de knoplaag (relative z-10)`,
    !!metaSpan && /(^|\s)relative(\s|$)/.test(metaSpan[1]) && /(^|\s)z-10(\s|$)/.test(metaSpan[1]), html);
  check(`${naam}: het vensterlabel staat in die wrapper`, !!metaSpan && metaSpan[2].includes('data-venster="vast"'), html);
  check(`${naam}: de pijl staat niet in die wrapper (de pijl blijft de knop klappen)`, !!metaSpan && !metaSpan[2].includes("<svg"), html);
  const kaal = renderToStaticMarkup(createElement(CollapsiblePanel, { ...props, uitleg: undefined } as ComponentProps<typeof CollapsiblePanel>, "inhoud"));
  check(`${naam}: zonder uitleg ligt er niets boven een laag (er is er geen)`, !kaal.includes("z-10"), kaal);
  check(`${naam}: zonder uitleg is de kop zelf de knop, met titel en ondertitel erin`,
    /^<div[^>]*><button type="button" aria-expanded="true" aria-controls="paneel-proef" class=/.test(kaal)
      && !kaal.includes("aria-label") && /<button[^>]*>[\s\S]*28 dagen[\s\S]*<\/button>/.test(kaal), kaal);
}

console.log("Bron: de uitleg loopt via Uitleg");
for (const pad of ["components/ui/sectie.tsx", "components/ui/disclosure.tsx"]) {
  const bron = lees(pad);
  check(`${pad} importeert Uitleg`, /import \{ Uitleg \} from "@\/components\/ui\/uitleg"/.test(bron));
  check(`${pad} rendert de prop uitleg niet als losse alinea`, !/<(p|span)[^>]*>\{uitleg\}<\/(p|span)>/.test(bron));
}

// De i zelf. Tot 7 december 2026 was hij een Tooltip, en die opende op een telefoon niet (hover
// alleen met de muis, focus alleen op :focus-visible; een tik geeft geen van beide), en de uitleg
// kwam niet bij een schermlezer aan (alleen een aria-label, een geportalde laag zonder rol). Het
// gedrag zelf toetst scripts/check-uitleg-tik.mjs in een browser met aanraakscherm; hier de opbouw
// die dat gedrag geeft, zodat een terugval naar de Tooltip hier al faalt.
console.log("De i: een popover, geen tooltip");
{

  const html = renderToStaticMarkup(createElement(Uitleg, { label: "Uitleg bij Proef" } as ComponentProps<typeof Uitleg>, UITLEG));
  check("Uitleg: een knop met aria-label", /^<button type="button"[^>]*aria-label="Uitleg bij Proef"/.test(html), html);
  // aria-expanded en aria-haspopup zet base-ui pas na het laden in de browser (de controle daar eist
  // ze); op de server is de klik-trigger te herkennen aan zijn merkteken.
  check("Uitleg: een klik-trigger (tik en klik wisselen open/dicht)", /data-base-ui-click-trigger=""/.test(html), html);
  check("Uitleg: dicht staat de tekst niet in de opmaak", !html.includes(UITLEG), html);
  const kop = renderToStaticMarkup(createElement(UitlegKop, { uitleg: UITLEG } as ComponentProps<typeof UitlegKop>, "Kolom"));
  check("UitlegKop: dezelfde knop, met de kop als tekst", /^<button type="button"[^>]*data-base-ui-click-trigger=""[^>]*>Kolom<\/button>$/.test(kop), kop);

  const bron = lees("components/ui/uitleg.tsx");
  check("uitleg.tsx gebruikt de Popover van base-ui", /from "@base-ui\/react\/popover"/.test(bron));
  check("uitleg.tsx gebruikt de Tooltip niet meer (die opent niet op tik)", !/components\/ui\/tooltip|@base-ui\/react\/tooltip/.test(bron));
  check("beide triggers openen ook op hover met de muis", (bron.match(/<Popover\.Trigger\s+openOnHover/g) ?? []).length === 2);
  check("de inhoud is de beschrijving van de dialog (aria-describedby voor een schermlezer)", /<Popover\.Description\b/.test(bron));
  check("de bubbel heeft een naam (aria-label op de popup)", /<Popover\.Popup\s+aria-label=\{label\}/.test(bron));
  check("een klik in de bubbel bubbelt niet door de portal naar de ouders", /onClick=\{\(e\) => e\.stopPropagation\(\)\}/.test(bron));
  check("de browsercontrole bestaat", existsSync(join(wortel, "scripts", "check-uitleg-tik.mjs")));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
