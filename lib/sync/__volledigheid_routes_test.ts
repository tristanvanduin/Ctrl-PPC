// Elke analyse met een Google-bron en een modelaanroep krijgt het Databasis-blok en de tekstpoort (review 11 december
// 2026: alleen weekly, biweekly, monthly en de Second Opinion lazen de volledigheid; de losse Google-analyses en de
// synthese niet, en daar kon "data ontbreekt voor een volledig beeld" nog gewoon in de uitvoer staan).
// Faalt op de code van vóór de review: googleTekstPoort bestond niet en geen van de losse routes riep hem aan.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__volledigheid_routes_test.ts

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { maakGoogleTekstPoort, type VolledigheidVoorAnalyse } from "./volledigheid-lezen";
import { analyseStartbesluit, databasisBlok, type DatasetOordeel } from "./volledigheid";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

/** Routes met een Google-bron en een modelaanroep die (nog) geen tekstpoort hebben, elk met de reden. */
const UITZONDERINGEN: Record<string, string> = {
  "landing-audit": "beoordeelt per advertentie of de landingspagina aansluit (een JSON-oordeel per URL uit de pagina zelf); geen tekst over de datadekking van het account",
};

const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const GOOGLE = /fetchClientContext\(|from\("(ads_|google_ads_)|runCrossChannelSynthesis\(/;
const MODEL = /callNiveau\(|runStep\(|callBeslissen\(|runCrossChannelSynthesis\(/;
const POORT = (s: string) => /googleTekstPoort\(/.test(s) || (/bewaakUitvoer\(/.test(s) && /poortVoorAnalyse\(/.test(s));

const map = "app/api/analysis";
const routes = readdirSync(map).filter((d) => existsSync(join(map, d, "route.ts")));
const vereist: string[] = [];
for (const r of routes) {
  const bron = zonderCommentaar(readFileSync(join(map, r, "route.ts"), "utf8"));
  if (!GOOGLE.test(bron) || !MODEL.test(bron)) continue;
  vereist.push(r);
  if (UITZONDERINGEN[r]) continue;
  check(`${r}: Databasis-blok en tekstpoort (googleTekstPoort, of bewaakUitvoer met poortVoorAnalyse)`, POORT(bron));
}
check("de toets vindt de routes (zelftest)", ["weekly", "biweekly", "monthly", "search-terms", "quality-score", "rsa-insights", "impression-share", "cross-channel-synthesis"].every((r) => vereist.includes(r)), vereist.join(", "));
check("elke uitzondering bestaat nog en heeft een reden", Object.entries(UITZONDERINGEN).every(([r, reden]) => vereist.includes(r) && reden.length > 20));

// De losse routes zetten het blok in de prompt en de poort op wat ze opslaan en teruggeven.
for (const r of ["bid-strategy", "budget-allocation", "impression-share", "period-evaluation", "rsa-insights", "quality-score"]) {
  const bron = zonderCommentaar(readFileSync(join(map, r, "route.ts"), "utf8"));
  check(`${r}: het blok in de systeemprompt en de poort op de opgeslagen en teruggegeven tekst`,
    /systemPrompt: poort\.metBlok\(systemPrompt\)/.test(bron) && /output: poort\.bewaak\(response\.output\)/.test(bron) && !/output: response\.output,/.test(bron));
}
const synthese = zonderCommentaar(readFileSync("lib/analysis/cross-channel-synthesis.ts", "utf8"));
check("de synthese: blok in de prompt en poort op het resultaat", /tekstPoort\.metBlok\(opgebouwd\.systemPrompt\)/.test(synthese) && /tekstPoort\.bewaakDiep\(gepoort\)/.test(synthese));
check("ook de automatische synthese na de maandanalyse", /tekstPoort: await googleTekstPoort\(supabase, clientId, "cross_channel_synthesis"\)/.test(readFileSync("lib/analysis/auto-cross-channel-trigger.ts", "utf8")));
check("de zoektermanalyse: de poort op de reden per term", /reason: poort\.bewaakDiep\(v\.reason\)/.test(readFileSync(join(map, "search-terms", "route.ts"), "utf8")));

// De poort zelf.
{
  const oordelen: DatasetOordeel[] = [
    { tabel: "ads_keyword_performance_monthly", label: "zoekwoorden per maand", uitkomst: "volledig", verwacht: { van: "2024-12-01", tot: "2026-12-01" }, aanwezig: { van: "2024-12-01", tot: "2026-12-01" }, zin: "zoekwoorden per maand: dec 2024 t/m dec 2026" },
  ];
  const v: VolledigheidVoorAnalyse = { oordelen, besluit: analyseStartbesluit(oordelen, "quality_score"), blok: databasisBlok(oordelen, "quality_score") };
  const p = maakGoogleTekstPoort(v, "quality_score");
  check("metBlok zet het Databasis-blok achter de prompt", /## Databasis/.test(p.metBlok("Prompt.")) && p.metBlok("Prompt.").startsWith("Prompt."));
  check("bewaak vervangt 'zoekwoorddata ontbreekt' als de zoekwoorden er staan", /\[Databasis: zoekwoorden per maand/.test(p.bewaak("Voor zoekwoorden ontbreekt data voor een volledig beeld.")), p.bewaak("Voor zoekwoorden ontbreekt data voor een volledig beeld."));
  const diep = p.bewaakDiep({ narrative: "Data ontbreekt.", acties: [{ tekst: "Keywords: geen data." }], n: 3 });
  check("bewaakDiep loopt elke tekst in een gestructureerde uitvoer na, de vorm blijft", /Databasis/.test(diep.narrative) && /Databasis/.test(diep.acties[0].tekst) && diep.n === 3, JSON.stringify(diep));
  const leeg = maakGoogleTekstPoort(undefined, "quality_score");
  check("zonder volledigheid (demo, terugtest, geen Google): ongewijzigd", leeg.metBlok("P") === "P" && leeg.bewaak("Data ontbreekt.") === "Data ontbreekt." && leeg.blok === null);
}

console.log(`volledigheid-routes: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
