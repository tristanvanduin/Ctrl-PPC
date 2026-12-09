// De valuta van de klant in elk bedrag. Draaien: tsx --tsconfig ./tsconfig.json lib/format/__bedrag_test.ts
//
// Gebouwd op de eerste echte maandanalyse (8 december 2026, Meubelvoorbeeld.com, gads-9990001234,
// een Amerikaans account in USD). De jury: "Alle bedragen staan in de verkeerde valuta, met benchmarks
// die er niet bij passen." De citaten hieronder komen letterlijk uit die run (analyse.md en de
// audit). Twee eisen: een USD-klant krijgt nergens een €, en een euroklant (de demo) ziet geen
// enkel verschil.

import {
  BEDRAGTEKEN_BRON, EURODREMPEL_WEG, formatBedrag, metValutateken, normaliseerValuta, valutaInstructie,
  valutaTeken, zetBedragtekensOm, zetBedragtekensOmDiep, zetPromptInValuta,
} from "./bedrag";
import { formatCurrency } from "@/lib/forecast-format";

let failures = 0;
function check(naam: string, ok: boolean, detail?: unknown) {
  if (ok) console.log(`  ok  ${naam}`);
  else { failures++; console.log(`  FOUT ${naam}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`); }
}

// Letterlijk uit de maandanalyse van 8 december 2026.
const UIT_DE_RUN = [
  "De accountbrede AOV kelderde met 96.2% van €1255.93 naar €47.91 bij stabiele conversies",
  "Remarketing #2 (€608 spend, 0 conversies)",
  "terwijl remarketing doelgroepen €1.573 verspillen zonder conversies.",
  "Conversiewaarde implodeerde van €87.691,60 naar €3.860,86",
  "Mobile absorbeert 65,5% van het accountbudget (€18.823,42)",
];

console.log("1. normaliseerValuta: alleen een echte ISO-code, nooit een gok");
check("USD", normaliseerValuta("USD") === "USD");
check("usd met spaties", normaliseerValuta(" usd ") === "USD");
check("leeg is onbekend", normaliseerValuta("") === null);
check("undefined is onbekend", normaliseerValuta(undefined) === null);
check("een getal is onbekend", normaliseerValuta(3) === null);
check("een symbool is onbekend", normaliseerValuta("$") === null);

console.log("2. formatBedrag en het teken");
check("EUR is gelijk aan formatCurrency (de dashboards)", formatBedrag(28758.1, "EUR") === formatCurrency(28758.1), [formatBedrag(28758.1, "EUR"), formatCurrency(28758.1)]);
check("USD heeft geen €", !formatBedrag(28758.1, "USD").includes("€") && formatBedrag(28758.1, "USD").includes("US$"), formatBedrag(28758.1, "USD"));
check("USD: 28.758 in Nederlandse notatie", formatBedrag(28758.1, "USD").replace(/\s/g, " ") === "US$ 28.758", formatBedrag(28758.1, "USD"));
check("onbekend: geen teken, geen EUR", formatBedrag(28758.1, null) === "28.758", formatBedrag(28758.1, null));
check("onbekend met decimalen", formatBedrag(3860.86, null, { decimalen: 2 }) === "3.860,86");
check("teken EUR", valutaTeken("EUR") === "€");
check("teken USD", valutaTeken("USD") === "US$");
check("teken onbekend is leeg", valutaTeken(null) === "");
check("metValutateken EUR byte-gelijk aan de oude `€${v}`", metValutateken(831, "EUR") === "€831");
check("metValutateken USD", metValutateken(831, "USD") === "US$831");
check("metValutateken onbekend", metValutateken(831, null) === "831");

console.log("3. zetBedragtekensOm op de echte zinnen");
for (const zin of UIT_DE_RUN) {
  check(`EUR ongewijzigd: ${zin.slice(0, 40)}`, zetBedragtekensOm(zin, "EUR") === zin);
  const usd = zetBedragtekensOm(zin, "USD");
  check(`USD zonder €: ${zin.slice(0, 40)}`, !usd.includes("€") && usd.includes("US$"), usd);
  const onbekend = zetBedragtekensOm(zin, null);
  check(`onbekend zonder teken: ${zin.slice(0, 40)}`, !onbekend.includes("€") && !onbekend.includes("$") && !/\bEUR\b/.test(onbekend), onbekend);
}
check("de getallen blijven staan", zetBedragtekensOm("€1.573 verspild", "USD") === "US$1.573 verspild");
check("onbekend: getal blijft, teken weg", zetBedragtekensOm("CPA van €356,84", null) === "CPA van 356,84");
check("EUR- en euro-woorden worden de code", zetBedragtekensOm("CPM tot EUR 54,93 en 1.650 euro", "USD") === "CPM tot USD 54,93 en 1.650 USD");
check("Europa blijft Europa", zetBedragtekensOm("Europa en eurozone", "USD") === "Europa en eurozone");

console.log("4. zetBedragtekensOmDiep: een gestructureerde uitvoer");
const structuur = {
  deliverable_markdown: "Remarketing #2 (€608 spend)",
  recommendations: [{ title: "Pauzeer", expected_result: "bespaar €608 per maand" }],
  aantal: 3,
  brandLogoUrl: "https://cdn.voorbeeld.nl/euro/logo.png",
};
const diep = zetBedragtekensOmDiep(structuur, "USD");
check("geen € meer in de uitvoer", !JSON.stringify(diep).includes("€"), diep);
check("een adres blijft gelijk", diep.brandLogoUrl === structuur.brandLogoUrl);
check("getallen blijven getallen", diep.aantal === 3);
check("EUR: hetzelfde object", zetBedragtekensOmDiep(structuur, "EUR") === structuur);

console.log("5. zetPromptInValuta: de instructies van een maandstap");
// Echte regels uit sop-prompts.ts (MONTHLY_BASE_ROLE) en route.ts (Maandtargets, Campaign Metadata).
const systeem = [
  "  Zero-conversie asset groups bij >€10 spend = direct pauzeren.",
  "- **Placements**: Als >€50 gaat naar placements met 0 conversies = placement exclusion list nodig.",
  'Voorbeeld GOED: "Verlaag dagbudget Bestseller_RM met 20% naar €128/dag"',
].join("\n");
const invoer = "- Maand 11: verwacht 62 conversies, €831 omzet, €28758 spend\n- Alfa TOF: budget=€425/dag";
const eur = zetPromptInValuta({ systemPrompt: systeem, userMessage: invoer }, "EUR");
check("EUR: instructies byte-gelijk", eur.systemPrompt === systeem);
check("EUR: invoer byte-gelijk", eur.userMessage === invoer);
check("EUR: geen valutablok", valutaInstructie("EUR") === "");
const usd = zetPromptInValuta({ systemPrompt: systeem, userMessage: invoer }, "USD");
check("USD: geen € in de instructies", !usd.systemPrompt.includes("€"), usd.systemPrompt);
check("USD: geen € in de invoer", !usd.userMessage.includes("€"), usd.userMessage);
check("USD: de eurodrempels zijn weg, niet omgezet (>US$10 zou een eurodrempel als dollar tonen)",
  usd.systemPrompt.includes(`>${EURODREMPEL_WEG} spend`) && !usd.systemPrompt.includes("US$10") && !usd.systemPrompt.includes("US$50"), usd.systemPrompt);
check("USD: het voorbeeld is wel omgezet", usd.systemPrompt.includes("naar US$128/dag"));
check("USD: het valutablok noemt de valuta en de reden", usd.systemPrompt.includes("## Valuta") && usd.systemPrompt.includes("USD") && usd.systemPrompt.includes("weggelaten"));
check("USD: de cijfers van de klant blijven", usd.userMessage.includes("US$831 omzet") && usd.userMessage.includes("budget=US$425/dag"));
const onbekend = zetPromptInValuta({ systemPrompt: systeem, userMessage: invoer }, null);
check("onbekend: geen € en geen $", !/[€$]/.test(onbekend.systemPrompt) && !/[€$]/.test(onbekend.userMessage), onbekend);
check("onbekend: het blok zegt dat de valuta onbekend is", onbekend.systemPrompt.includes("onbekend"));

console.log("6. De cijferpoorten lezen ook een dollarbedrag als bedrag");
const re = new RegExp(String.raw`${BEDRAGTEKEN_BRON}\s?(\d[\d.,]*)`, "g");
const lees = (t: string) => [...t.matchAll(re)].map((m) => m[1]);
check("€ zoals altijd", JSON.stringify(lees("€1.573")) === JSON.stringify(["1.573"]));
check("US$ na de omzetting", JSON.stringify(lees("US$1.573")) === JSON.stringify(["1.573"]), lees("US$1.573"));
check("$ zoals een model het schrijft", JSON.stringify(lees("$ 608")) === JSON.stringify(["608"]));
check("USD als code", JSON.stringify(lees("USD 54,93")) === JSON.stringify(["54,93"]));

if (failures > 0) { console.log(`\n${failures} FOUT(EN)`); process.exit(1); }
console.log("\nAlles groen.");
