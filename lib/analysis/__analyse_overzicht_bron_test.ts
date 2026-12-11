// "Alle analyses: 1 van 22 gedraaid" naast kaarten met "Laatst: 4 nov" (bevinding 11 december).
// De lijst las alleen de database; de kaarten lezen via hun route, die voor de demo-klant de
// demo-rijen serveert. Nu telt de lijst voor de demo dezelfde rijen mee, uit dezelfde functie.

import { readFileSync } from "node:fs";
import { demoRows } from "../demo/demo-rows";
import { demoAnalyseRuns } from "../demo/analyses-demo";
import { ANALYSE_CATALOGUS, analysesVoorKanalen, groepeerOpStatus, laatsteRunPerSectie } from "./analysis-catalog";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

// Wat de kaarten op de demo krijgen: de mock-tabel sop_analysis_output.
const kaartRijen = (demoRows().sop_analysis_output ?? []) as Array<{ section: string; analysis_date: string }>;
assert(kaartRijen.length > 0, "de demo-kaarten hebben rijen (anders toetst dit niets)");

// Wat de lijst nu telt bij een database die alleen een cross-channel-run heeft.
const db = [{ section: "cross_channel_v1", analysis_date: "2026-09-01" }];
const lijst = laatsteRunPerSectie([...db, ...demoAnalyseRuns("demo-greentech")]);
for (const r of kaartRijen) {
  if (!ANALYSE_CATALOGUS.some((a) => a.section === r.section)) continue;
  assert(lijst.get(r.section) === r.analysis_date, `${r.section}: lijst ${lijst.get(r.section)} = kaart ${r.analysis_date}`);
}
const { uitgevoerd } = groepeerOpStatus(lijst);
assert(uitgevoerd.length === 1 + kaartRijen.filter((r) => ANALYSE_CATALOGUS.some((a) => a.section === r.section)).length, `${uitgevoerd.length} gedraaid, niet 1`);
assert(demoAnalyseRuns("gads-demo-greentech").length === kaartRijen.length, "gads-demo-greentech is dezelfde demo-klant");
assert(demoAnalyseRuns("echte-klant").length === 0, "een echte klant krijgt geen demo-runs");
assert(demoAnalyseRuns(null).length === 0, "zonder klant geen demo-runs");
assert(laatsteRunPerSectie([{ section: "x", analysis_date: "2026-01-01" }, { section: "x", analysis_date: "2026-03-01" }, { section: "x", analysis_date: null }]).get("x") === "2026-03-01", "nieuwste datum per sectie");

const bron = readFileSync("components/dashboard/analysis-overview.tsx", "utf8");
assert(/laatsteRunPerSectie\(\[\.\.\.\(error \? \[\] : data\), \.\.\.demoAnalyseRuns\(clientId\)\]\)/.test(bron), "de lijst telt de demo-runs mee via laatsteRunPerSectie");

// Kaarthoogte 11 december 2026: ook de gedraaide helft ingekort (voluit 681 px, 89-95% van een laptopscherm).
assert(/useTruncatedList\(uitgevoerd, UITGEVOERD_ZICHTBAAR\)/.test(bron) && /uitgevoerdLijst\.zichtbaar\.map/.test(bron) && !/\{uitgevoerd\.map/.test(bron), "de gedraaide analyses tonen de ingekorte lijst");
assert(/useTruncatedList\(open, openZichtbaar\(uitgevoerd\.length\)\)/.test(bron), "de open helft krijgt wat er over is van de zeven regels");
assert((bron.match(/<MeerKnop/g) ?? []).length === 2, "beide helften hebben een knop met het aantal");

// Ronde op een echte klant (11 december 2026): "0 van 22 gedraaid" bij een klant met alleen Google telde de
// analyses van Meta, LinkedIn, Microsoft en Alle kanalen mee.
{
  const alleenGoogle = analysesVoorKanalen(["google"]);
  assert(alleenGoogle.length > 0 && alleenGoogle.every((a) => a.kanaal === "google"), "alleen Google: alleen de Google-analyses");
  assert(alleenGoogle.length < ANALYSE_CATALOGUS.length, `minder dan de hele catalogus (${alleenGoogle.length} van ${ANALYSE_CATALOGUS.length})`);
  assert(analysesVoorKanalen(["google", "meta"]).some((a) => a.kanaal === "blended"), "met twee kanalen ook Alle kanalen");
  assert(analysesVoorKanalen(null).length === ANALYSE_CATALOGUS.length, "kanalen onbekend: de hele catalogus");
  const g = groepeerOpStatus(new Map([["cross_channel_v1", "2026-09-01"]]), undefined, ["google"]);
  assert(g.uitgevoerd.length === 0 && g.open.every((a) => a.kanaal === "google"), "groepeerOpStatus volgt de kanalen");
  assert(/\{uitgevoerd\.length\} van \{totaal\} gedraaid/.test(bron) && /kanalen=\{kanalen\}/.test(readFileSync("components/dashboard/client-dashboard.tsx", "utf8")), "de teller telt alleen de analyses van de kanalen van de klant");
}

// Review 11 december 2026: InsightsTab gaf `kanalen ?? []` door. Zolang de kanalen laden stond er dan
// "0 van 0 gedraaid" zonder regels; null is de hele catalogus.
{
  const dash = readFileSync("components/dashboard/client-dashboard.tsx", "utf8");
  const tab = dash.slice(dash.indexOf("<InsightsTab"), dash.indexOf("/>", dash.indexOf("<InsightsTab")));
  assert(/kanalen=\{kanalen\}/.test(tab) && !/kanalen=\{kanalen \?\? \[\]\}/.test(tab), "InsightsTab krijgt null zolang de kanalen laden, geen lege lijst");
  assert(/function InsightsTab\([^)]*\)[^{]*kanalen: readonly Kanaal\[\] \| null/.test(dash), "InsightsTab neemt null aan");
  assert(analysesVoorKanalen([]).length === 0 && analysesVoorKanalen(null).length > 0, "leeg is niets, null is alles: daarom null tijdens het laden");
}

if (failed > 0) { console.error(`\n${failed} assertie(s) gefaald`); process.exit(1); }
console.log("\nalle tests voor de bron van 'Alle analyses' geslaagd");
