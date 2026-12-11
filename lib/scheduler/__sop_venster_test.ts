// Test: het analysevenster per accounttijdzone (lib/scheduler/sop-venster.ts) en hoe de cron /api/cron/trigger-sops het
// gebruikt. Besluit eigenaar 11 december 2026: de nachtsync per account 01:00-03:00 lokaal, daarna de analyses, "zodat die
// al klaar staan voor de dag begint".
// Draaien: tsx --tsconfig ./tsconfig.json lib/scheduler/__sop_venster_test.ts
//
//   V1-V3  puur: het venster op de lokale klok (03:00-07:00), de wacht op de nachtsync van die nacht, een klant zonder
//          Google Ads
//   V4     elk uur een invocatie: per tijdzone vier in het venster (Amsterdam, Los Angeles, Tokio, India), ook op de
//          zomertijdwissels, en de nachtsync van lib/sync/nacht-tijdzone.ts ervoor (uur voor uur samen afgespeeld)
//   V5     het schema, de maxDuration en het tijdbudget: geen overlap, de laatste analyse klaar vóór 07:00
//   V6     de route, AGENTS.md en vercel.json: de route beslist per klant, het voorstel is elk uur, de cron staat UIT
//
// Op de code van vóór deze bouw faalt elke groep: lib/scheduler/sop-venster.ts bestond niet (de import faalt), de route
// startte elke due klant op elk tijdstip, en het voorstel was "45 8-11 * * *".

import { readFileSync } from "node:fs";
import { analyseVensterBesluit, ANALYSE_VAN_UUR, ANALYSE_TOT_UUR, ANALYSE_CRON_SCHEMA } from "./sop-venster";
import { maakTijdbudget, magAnalyseStarten, ANALYSE_MAX_DUUR_S, UPLOAD_MARGE_S, EINDMARGE_S } from "./sop-tijdbudget";
import { lokaal, nachtBesluit, nachtStandUitRuns, NACHT_TOT_UUR, type NachtKlantStand } from "../sync/nacht-tijdzone";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const U = Date.UTC;
const iso = (ms: number) => new Date(ms).toISOString();
const st = (tijdzone: string | null, laatsteGedraaid: string | null, laatstePoging: string | null = laatsteGedraaid): NachtKlantStand =>
  ({ tijdzone, laatsteGedraaid, laatstePoging });
const besluit = (nu: number, s: NachtKlantStand | null, heeftGoogle = true) => analyseVensterBesluit(nu, s, { heeftGoogle });
const reden = (b: ReturnType<typeof analyseVensterBesluit>) => (b.mag ? "mag" : b.reden);

// ── V1: het venster op de klok ───────────────────────────────────────────────
{
  // Amsterdam (CET, +1), maandag 14 december 2026; de nachtsync slaagde om 01:07 lokaal (00:07 UTC).
  const sync = st("Europe/Amsterdam", iso(U(2026, 11, 14, 0, 7)));
  check("V1 het venster sluit aan op de nachtsync: ANALYSE_VAN_UUR is NACHT_TOT_UUR (03:00)", ANALYSE_VAN_UUR === NACHT_TOT_UUR && ANALYSE_VAN_UUR === 3 && ANALYSE_TOT_UUR === 7);
  check("V1 02:45 lokaal: nog niet (buiten het venster, de sync heeft zijn tweede kans nog)", reden(besluit(U(2026, 11, 14, 1, 45), sync)) === "buiten_venster");
  check("V1 03:45 lokaal na de sync van 01:07: mag", reden(besluit(U(2026, 11, 14, 2, 45), sync)) === "mag");
  check("V1 06:45 lokaal: mag (de laatste invocatie van de nacht)", reden(besluit(U(2026, 11, 14, 5, 45), sync)) === "mag");
  check("V1 07:45 lokaal: niet meer (de werkdag begint)", reden(besluit(U(2026, 11, 14, 6, 45), sync)) === "buiten_venster");
  check("V1 overdag (14:45 lokaal): niet", reden(besluit(U(2026, 11, 14, 13, 45), sync)) === "buiten_venster");
  const b = besluit(U(2026, 11, 14, 2, 45), sync);
  check("V1 het besluit noemt tijdzone en lokaal uur (voor het overzicht van de cron)", b.tijdzone === "Europe/Amsterdam" && b.lokaalUur === 3, JSON.stringify(b));
  check("V1 zonder bekende tijdzone: Europe/Amsterdam", besluit(U(2026, 11, 14, 2, 45), st(null, iso(U(2026, 11, 14, 0, 7)))).tijdzone === "Europe/Amsterdam");
}

// ── V2: pas na de nachtsync van die nacht ────────────────────────────────────
{
  const nu = U(2026, 11, 14, 2, 45); // 03:45 Amsterdam
  const gisteren = iso(U(2026, 11, 13, 0, 7));
  check("V2 alleen een sync van gisteren: wacht op de nachtsync", reden(besluit(nu, st("Europe/Amsterdam", gisteren))) === "wacht_op_nachtsync");
  check("V2 een mislukte poging vannacht (laatste geslaagde gisteren): wacht", reden(besluit(nu, st("Europe/Amsterdam", gisteren, iso(U(2026, 11, 14, 1, 7))))) === "wacht_op_nachtsync");
  check("V2 nooit gesynct: wacht", reden(besluit(nu, st("Europe/Amsterdam", null, null))) === "wacht_op_nachtsync" && reden(besluit(nu, null)) === "wacht_op_nachtsync");
  const run = (t: number, status: string) => ({ client_id: "k", started_at: iso(t), status, dataset_results: [] });
  const eenPartial = nachtStandUitRuns([run(U(2026, 11, 13, 0, 7), "success"), run(U(2026, 11, 14, 0, 7), "partial")]).get("k")!;
  check("V2 één deels geslaagde run om 01:07: wacht (de sync krijgt om 02:07 zijn tweede kans)", reden(besluit(nu, eenPartial)) === "wacht_op_nachtsync");
  const tweePartial = nachtStandUitRuns([run(U(2026, 11, 13, 0, 7), "success"), run(U(2026, 11, 14, 0, 7), "partial"), run(U(2026, 11, 14, 1, 7), "partial")]).get("k")!;
  check("V2 twee deels geslaagde runs: de nachtsync is klaar, de analyse mag (de volledigheidspoort van de route beslist verder)", reden(besluit(nu, tweePartial)) === "mag");
  check("V2 een sync die NA nu startte telt niet", reden(besluit(nu, st("Europe/Amsterdam", iso(U(2026, 11, 14, 3, 7))))) === "wacht_op_nachtsync");
}

// ── V3: een klant zonder Google Ads ──────────────────────────────────────────
{
  check("V3 zonder Google: geen nachtsync per tijdzone, alleen het venster (Amsterdam)",
    reden(besluit(U(2026, 11, 14, 2, 45), null, false)) === "mag" && reden(besluit(U(2026, 11, 14, 12, 45), null, false)) === "buiten_venster");
}

// ── V4: elk uur, per tijdzone, met de nachtsync ervoor ───────────────────────
// Speelt een etmaal (plus marge) uur voor uur af: op minuut 7 de nachtsync (nachtBesluit, elke run slaagt), op minuut 45
// de analysecron (analyseVensterBesluit). Telt per tijdzone de invocaties waarin een analyse mocht starten op de lokale
// datum `dag`.
function speelNacht(tz: string, dag: string): { analyses: number[]; syncs: number[] } {
  const [j, m, d] = dag.split("-").map(Number);
  const runs: Array<{ client_id: string; started_at: string; status: string; dataset_results: unknown[] }> = [
    { client_id: "k", started_at: iso(U(j, m - 1, d - 2, 12, 0)), status: "success", dataset_results: [] },
  ];
  const analyses: number[] = [];
  const syncs: number[] = [];
  for (let h = -36; h <= 36; h++) {
    const uur = U(j, m - 1, d, 0, 0) + h * 3_600_000;
    const syncMoment = uur + 7 * 60_000;
    // De runs in deze simulatie hebben geen maandlaag (dus geen tijdzone); de stand krijgt hem hier.
    if (nachtBesluit(syncMoment, { ...nachtStandUitRuns(runs).get("k")!, tijdzone: tz }).mee) {
      runs.push({ client_id: "k", started_at: iso(syncMoment), status: "success", dataset_results: [] });
      if (lokaal(syncMoment, tz).datum === dag) syncs.push(syncMoment);
    }
    const cron = uur + 45 * 60_000;
    const stand = { ...nachtStandUitRuns(runs).get("k")!, tijdzone: tz };
    if (analyseVensterBesluit(cron, stand).mag && lokaal(cron, tz).datum === dag) analyses.push(cron);
  }
  return { analyses, syncs };
}

{
  const gevallen: Array<[string, string, string]> = [
    ["Europe/Amsterdam", "2026-12-14", "winter"],
    ["Europe/Amsterdam", "2027-03-28", "vooruit (02:00 -> 03:00)"],
    ["Europe/Amsterdam", "2026-10-25", "terug (03:00 -> 02:00)"],
    ["America/Los_Angeles", "2026-12-14", "winter"],
    ["America/Los_Angeles", "2027-03-14", "vooruit"],
    ["America/Los_Angeles", "2026-11-01", "terug"],
    ["Asia/Tokyo", "2026-12-14", "geen zomertijd"],
    ["Asia/Kolkata", "2026-12-14", "+5:30"],
  ];
  for (const [tz, dag, soort] of gevallen) {
    const { analyses, syncs } = speelNacht(tz, dag);
    const uren = analyses.map((t) => lokaal(t, tz).uur);
    check(`V4 ${tz} ${dag} (${soort}): vier invocaties in het venster, 03:xx-06:xx lokaal, na de nachtsync`,
      analyses.length === 4 && uren.join() === "3,4,5,6" && syncs.length >= 1 && analyses.every((t) => t > syncs[0]),
      `${uren.join()} na ${syncs.map(iso).join()}`);
  }
}

// ── V5: schema, maxDuration, tijdbudget ──────────────────────────────────────
const route = readFileSync("app/api/cron/trigger-sops/route.ts", "utf8");
const code = route.replace(/^\s*\/\/.*$/gm, "");
{
  const maxDuur = Number(/export const maxDuration = (\d+);/.exec(code)?.[1]);
  const minuut = Number(ANALYSE_CRON_SCHEMA.split(" ")[0]);
  check("V5 het schema: elk uur op minuut 45", ANALYSE_CRON_SCHEMA === "45 * * * *");
  check("V5 de route houdt maxDuration 800 (het maximum van Vercel Pro)", maxDuur === 800, String(maxDuur));
  check("V5 een invocatie duurt korter dan een uur: twee invocaties overlappen nooit", maxDuur < 3600);
  check("V5 de laatste invocatie in het venster (06:45) is klaar vóór 07:00, ook als hij zijn volle 800 s nodig heeft",
    minuut * 60 + maxDuur <= 3600, `${minuut * 60 + maxDuur}`);
  const t0 = U(2026, 11, 14, 5, 45);
  check("V5 het tijdbudget laat in elke invocatie een volledige analyse toe (600 + upload + eindmarge <= 800)",
    magAnalyseStarten(maakTijdbudget(maxDuur, t0), t0) && ANALYSE_MAX_DUUR_S + UPLOAD_MARGE_S + EINDMARGE_S <= maxDuur);
}

// ── V6: route, AGENTS.md, vercel.json ────────────────────────────────────────
{
  check("V6 de route leest de nachtstand en beslist per klant met analyseVensterBesluit",
    /leesNachtStand\(supabase, klanten, budget\.startMs\)/.test(code) && /analyseVensterBesluit\(Date\.now\(\), nacht\.standen\.get\(clientId\), \{ heeftGoogle: kanalen\.includes\("google"\) \}\)/.test(code));
  check("V6 een onleesbare nachtstand start niets (nachtstand_onleesbaar), negeer_venster alleen met de hand",
    /if \(nacht\.fout\) \{[\s\S]{0,120}nachtstand_onleesbaar[\s\S]{0,40}continue;/.test(code) && /searchParams\.get\("negeer_venster"\) === "true"/.test(code)
      && /const nacht = negeerVenster \? null : await leesNachtStand/.test(code));
  check("V6 het venster komt vóór het starten van een analyse (vóór verwerkDueItem)", code.indexOf("analyseVensterBesluit(") > 0 && code.indexOf("analyseVensterBesluit(") < code.indexOf("verwerkDueItem({"));
  const regel = '{ "path": "/api/cron/trigger-sops", "schedule": "45 * * * *" }';
  check("V6 het voorstel in de kop van de route en in AGENTS.md is elk uur (was 45 8-11)",
    route.includes(regel) && readFileSync("AGENTS.md", "utf8").includes(regel) && !readFileSync("AGENTS.md", "utf8").includes('"schedule": "45 8-11 * * *" }\n```'));
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string }> };
  check("V6 de analysecron staat NIET in vercel.json (besluit eigenaar: pas na betaling)", !vercel.crons.some((c) => c.path.includes("trigger-sops")));
}

console.log(`\nsop-venster: ${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
