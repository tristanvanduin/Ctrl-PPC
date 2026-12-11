// Bewaking van de opmaaklaag voor analysetekst (visuele ronde 11 december 2026, spoor A).
//
// Een onderdeel uit de lijst hieronder toont analyse-uitvoer. Het moet die door
// lib/weergave/analysetekst.ts halen: een rauwe `{x.title}`, `{x.description}`, `{x.hypothesis}`,
// `{x.expected_result}` of `{x.rationale}` als tekst in de JSX zette "[Stap 1][tracking_cvr_drop]",
// "0.13", "Thread: ..." en "[bedrag niet uit data]" letterlijk voor de gebruiker. Dezelfde aanpak
// als lib/google-db/__geen_live_lezing_test.ts: een lijst, en een test die faalt op wat erbuiten valt.
//
// Houd de lijst klein en voeg toe wat analyse-uitvoer toont. Niet in de lijst (andere branch):
// components/dashboard/second-opinion-view.tsx, die neemt de module later over.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const ROOT = join(__dirname, "..", "..");
const lees = (f: string) => readFileSync(join(ROOT, f), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

export const TOONT_ANALYSETEKST = [
  "components/insights/insights-block.tsx",
  "components/dashboard/dgm-view.tsx",
  "components/insights/tasks-block.tsx",
  "components/insights/recommendations-block.tsx",
  "components/insights/advies-lagen.tsx",
  "components/insights/proposal-queue.tsx",
  "components/insights/hypotheses-block.tsx",
  "components/insights/sprint-planning.tsx",
  "components/dashboard/overzicht-wat-nu.tsx",
  "components/dashboard/overzicht-logboek.tsx",
  "components/dashboard/cross-channel-analyses.tsx",
  "components/dashboard/master-synthesis-analysis.tsx",
  "components/dashboard/signal-analysis-card.tsx",
  "components/insights/standalone-analyses.tsx",
  "components/today/feed-card.tsx",
  "components/today/wachtende-voorstellen.tsx",
  "components/terminal/hypothesis-board.tsx",
  "components/terminal/trackrecord-view.tsx",
  "components/terminal/agency-god-view.tsx",
  // Review visueel #4: de Decision Terminal, tab Attributie (decision-terminal.tsx delegeert hierheen).
  "components/terminal/attribution-view.tsx",
];

// Velden die WEL rauw mogen, per bestand en met reden: ze zijn al opgeschoond of komen uit de code.
const TOEGESTAAN: Record<string, Record<string, string>> = {
  "components/dashboard/dgm-view.tsx": {
    "cause.title": "opgeschoond in computeBusinessCauses (translateInsightTitle)",
    "action.title": "opgeschoond in computeActions",
    "f.description": "gezondheidsfactor, tekst uit de code (lib/health-score)",
    "a.title": "anomalie, tekst uit de code",
    "a.description": "anomalie, tekst uit de code",
    "traject.summary": "trajectzin uit de code (computeTrajectory in hetzelfde bestand)",
  },
  "components/dashboard/cross-channel-analyses.tsx": {
    "group.title": "groepsnaam uit de code (de sub-analyses van de cross-channel-route)",
    "group.description": "groepsuitleg uit de code",
  },
  "components/insights/standalone-analyses.tsx": {
    "a.description": "vaste beschrijving van de knop (ANALYSES in hetzelfde bestand)",
  },
};

// De velden van analyse-uitvoer. headline, narrative, summary en learning sinds review visueel #4:
// de portfolio-synthese in God View stond rauw terwijl dezelfde velden elders wel opgeschoond werden.
const VELD = "title|description|hypothesis|expected_result|rationale|headline|narrative|summary|learning";
// Een veld rauw als kind in de JSX: `>{ins.title}<`, `> {rec.hypothesis}`.
const RAUW = new RegExp(`[>}]\\s*\\{\\s*[\\w?.!]+\\.(?:${VELD})\\s*\\}`, "g");
// Een veld rauw in een attribuut (`title={h.hypothesis}`): de tooltip toont hetzelfde als de tekst.
const RAUW_ATTRIBUUT = new RegExp(`\\b(?:title|aria-label)=\\{\\s*[\\w?.!]+\\.(?:${VELD})\\s*\\}`, "g");
// Afkappen op een tekenaantal: `h.hypothesis.slice(0, 60)` brak midden in een woord.
const AFKAP = new RegExp(`[\\w?.!]+\\.(?:${VELD})\\??\\.(?:slice|substring)\\(`, "g");

console.log("Onderdelen die analysetekst tonen");
for (const f of TOONT_ANALYSETEKST) {
  const code = zonderCommentaar(lees(f));
  check(`${f} importeert de opmaaklaag`, code.includes("@/lib/weergave/analysetekst"));
  const vrij = TOEGESTAAN[f] ?? {};
  const rauw = [...code.matchAll(RAUW)]
    .map((m) => m[0].replace(/^[>}]\s*\{\s*|\s*\}$/g, ""))
    .filter((veld) => !(veld in vrij));
  check(`${f} toont geen rauw analyseveld`, rauw.length === 0, rauw.join(" | "));
  const attr = [...code.matchAll(RAUW_ATTRIBUUT)].map((m) => m[0]).filter((m) => !(m.replace(/^.*=\{\s*|\s*\}$/g, "") in vrij));
  check(`${f} zet geen rauw analyseveld in een attribuut`, attr.length === 0, attr.join(" | "));
  const afkap = [...code.matchAll(AFKAP)].map((m) => m[0]);
  check(`${f} kapt geen analyseveld af op tekens`, afkap.length === 0, afkap.join(" | "));
}

console.log("\nDe Decision Log (review visueel #4)");
{
  const tijdlijn = zonderCommentaar(lees("lib/decision-terminal/timeline.ts"));
  check("timeline haalt de hypothese door de opmaaklaag", /toonAnalyseTitel\(h\.hypothesis\)/.test(tijdlijn));
  check("timeline kapt de hypothese niet af op tekens", [...tijdlijn.matchAll(AFKAP)].length === 0);
  check("decision-log kort in met line-clamp, niet met truncate", /line-clamp-2[^"]*"[^>]*>\{e\.label\}/.test(lees("components/terminal/decision-log.tsx")));
}

console.log("\nDe bewaking ziet wat hij zegt te zien (zelftest)");
check("vangt {ins.title}", [..."<p>{ins.title}</p>".matchAll(RAUW)].length === 1);
check("vangt {rec.hypothesis} na tekst", [..."Advies: </span> {rec.hypothesis}".matchAll(RAUW)].length === 1);
check("laat {toonAnalyseTitel(ins.title)} door", [..."<p>{toonAnalyseTitel(ins.title)}</p>".matchAll(RAUW)].length === 0);
check("vangt {synthesis.headline}", [..."<p>{synthesis.headline}</p>".matchAll(RAUW)].length === 1);
check("vangt {synthesis.narrative}", [..."<p className=\"x\">{synthesis.narrative}</p>".matchAll(RAUW)].length === 1);
check("vangt title={h.hypothesis}", [...'<span title={h.hypothesis}>'.matchAll(RAUW_ATTRIBUUT)].length === 1);
check("laat title={toonAnalyseTitel(h.hypothesis)} door", [...'<span title={toonAnalyseTitel(h.hypothesis)}>'.matchAll(RAUW_ATTRIBUUT)].length === 0);
check("vangt h.hypothesis.slice(0, 60)", [..."`x: ${h.hypothesis.slice(0, 60)}`".matchAll(AFKAP)].length === 1);

console.log("\nGeen 'Pijler 6' als kop (A11)");
check("client-dashboard noemt de synthese bij naam", !/title="Pijler 6"/.test(lees("components/dashboard/client-dashboard.tsx")));

console.log("\nGeen ruwe ids in de controles van Analyseren (A10)");
check("cross-channel-analyses toont checked via signaalLabel", !/group\.checked\.join\(/.test(zonderCommentaar(lees("components/dashboard/cross-channel-analyses.tsx"))));
check("de wachtrij toont bronnen via analyseLabel", /analyseLabel\(bron\)/.test(lees("components/insights/proposal-queue.tsx")));

console.log("\nGeen afkap op een vast aantal tekens (A6)");
check("shortenHypothesis is weg uit Doelen", !/shortenHypothesis/.test(zonderCommentaar(lees("components/dashboard/dgm-view.tsx"))));
check("translateStatus is weg uit Doelen", !/translateStatus/.test(zonderCommentaar(lees("components/dashboard/dgm-view.tsx"))));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
