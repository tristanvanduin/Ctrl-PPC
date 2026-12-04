// Elke modelaanroep komt in llm_usage. Wat daar niet in staat, valt buiten het uitgavenplafond en
// buiten de kostenregel in het beheer.
//
// Zes plekken logden niet: het klantrapport, cross-channel (vol en lite), portfolio, de
// master-synthese, meta-briefing en meta-creatives. De vier in lib/ hebben een gedragstest in hun
// eigen testbestand (een nep-supabase en een geïnjecteerde aanroep; de test eist de llm_usage-rij
// met niveau, model en werkelijke kosten). De drie routes zijn grote POST-handlers zonder
// injectiepunt; voor die drie toetst dit bestand de bron: elke `await callNiveau(...)` krijgt een
// recordUsage met usageUitRespons van precies die respons. En het klantrapport slikt een mislukte
// sectietekst niet meer in: die gaat door sectieTekst en komt in het rapport (ontbrekendeTekst).
//
// Geen netwerk. Draaien: tsx lib/analysis/__usage_dekking_test.ts

import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const zonderCommentaar = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

/** De variabelen waarin een callNiveau-respons landt. */
function responsVariabelen(code: string): string[] {
  return [...code.matchAll(/const\s+(\w+)\s*=\s*await\s+callNiveau\(/g)].map((m) => m[1]);
}

/** Wordt deze respons gelogd: usageUitRespons(var), of de hulp `gebruik(..., var)` van het klantrapport. */
function gelogd(code: string, v: string): boolean {
  const direct = new RegExp(`usageUitRespons\\(\\s*${v}\\s*\\)`).test(code);
  const viaHulp = new RegExp(`\\bgebruik\\([^;]*\\b${v}\\s*\\)`).test(code);
  return direct || viaHulp;
}

const ROUTES = [
  "app/api/client-reports/route.ts",
  "app/api/analysis/meta-briefing/route.ts",
  "app/api/analysis/meta-creatives/route.ts",
];

console.log("\n1. Elke callNiveau-respons in de drie routes gaat naar llm_usage");
for (const f of ROUTES) {
  const code = zonderCommentaar(readFileSync(f, "utf8"));
  const vars = responsVariabelen(code);
  check(`${f}: heeft modelaanroepen`, vars.length > 0);
  const niet = vars.filter((v) => !gelogd(code, v));
  check(`${f}: alle ${vars.length} gelogd`, niet.length === 0, `niet gelogd: ${niet.join(", ")}`);
  check(`${f}: recordUsage geïmporteerd en aangeroepen`, /\brecordUsage\(/.test(code));
}
{
  // De hulp in het klantrapport moet zelf recordUsage met usageUitRespons doen, anders zegt
  // `gebruik(...)` hierboven niets.
  const code = zonderCommentaar(readFileSync("app/api/client-reports/route.ts", "utf8"));
  check("klantrapport: de hulp gebruik() schrijft recordUsage met usageUitRespons",
    /const\s+gebruik\s*=[\s\S]{0,200}recordUsage\([\s\S]{0,200}usageUitRespons\(\s*r\s*\)/.test(code));
}

console.log("\n2. Het klantrapport slikt een mislukte sectietekst niet meer in");
{
  const code = zonderCommentaar(readFileSync("app/api/client-reports/route.ts", "utf8"));
  check("geen lege catch meer rond een modelaanroep", !/catch\s*\{\s*\}/.test(code) && !/catch\s*\{\s*\/\*\s*use defaults/.test(readFileSync("app/api/client-reports/route.ts", "utf8")));
  const secties = [...code.matchAll(/await\s+sectieTekst\(/g)].length;
  check("de kanaal- en landsecties gaan door sectieTekst", secties >= 2, String(secties));
  check("de ontbrekende teksten komen in het rapport", /ontbrekendeTekst:\s*ontbrekendeTekst\.length\s*>\s*0\s*\?\s*ontbrekendeTekst/.test(code));
  check("en in de voortgangsmelding", /ontbrekende_tekst:\s*ontbrekendeTekst\.length/.test(code));
}

console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
if (failed > 0) process.exit(1);
