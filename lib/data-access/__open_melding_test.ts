// Rapport, second-opinion-run en bestand openen lopen via de server, en een fout is nooit ruwe tekst.
// Draaien: tsx --tsconfig ./tsconfig.json lib/data-access/__open_melding_test.ts
//
// Waarom: de browser las client_reports en second_opinion_runs rechtstreeks bij Supabase REST met de
// anon-sleutel als Bearer. RLS (client_id in app_zichtbare_klanten()) geeft anon niets, dus openen
// toonde stil niets. Bestanden maakte de downloadlink in de browser en toonde "Object not found".

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  BESTAND_GEEN_TOEGANG, BESTAND_NIET_GEVONDEN, BESTAND_NIET_TE_OPENEN, RAPPORT_GEEN_TOEGANG, RAPPORT_NIET_GEVONDEN,
  RAPPORT_NIET_TE_OPENEN, RUN_NIET_GEVONDEN, RUN_NIET_TE_OPENEN, haalBestandLink, openMelding,
} from "./open-melding";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..", "..");
const lees = (p: string) => readFileSync(join(wortel, p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

function bestanden(dir: string, uit: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) bestanden(p, uit);
    else if (/\.(ts|tsx)$/.test(e) && !e.startsWith("__")) uit.push(p);
  }
  return uit;
}

// ── T1: geen browserbestand leest Supabase REST met de anon-sleutel als Bearer ──
for (const p of [...bestanden(join(wortel, "components")), ...bestanden(join(wortel, "lib"))]) {
  const bron = zonderCommentaar(readFileSync(p, "utf8"));
  if (!/^["']use client["']/m.test(bron)) continue;
  const rel = relative(wortel, p);
  check(`T1 ${rel}: geen /rest/v1/ in de browser`, !bron.includes("/rest/v1/"));
  check(`T1 ${rel}: anon-sleutel niet als Bearer`, !/Bearer \$\{[^}]*\}/.test(bron) || !bron.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
}

// ── T2: de drie schermen gaan via de server ──
const rapportage = zonderCommentaar(lees("components/dashboard/client-reporting.tsx"));
check("T2 rapporten: openen via /api/client-reports met report_id", /\/api\/client-reports\?client_id=\$\{[^}]+\}&report_id=/.test(rapportage));
check("T2 rapporten: geen NEXT_PUBLIC_SUPABASE_ANON_KEY", !rapportage.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
const so = zonderCommentaar(lees("components/dashboard/second-opinion-view.tsx"));
check("T2 second opinion: openen via /api/second-opinion met run_id", /\/api\/second-opinion\?client_id=\$\{[^}]+\}&run_id=/.test(so));
check("T2 second opinion: geen NEXT_PUBLIC_SUPABASE_ANON_KEY", !so.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY"));
const bestandenScherm = zonderCommentaar(lees("components/dashboard/client-files.tsx"));
check("T2 bestanden: geen createSignedUrl in de browser", !bestandenScherm.includes("createSignedUrl"));
check("T2 bestanden: link via haalBestandLink", (bestandenScherm.match(/haalBestandLink\(clientId, file\.id\)/g) ?? []).length === 2);
check("T2 bestanden: geen 'Downloaden mislukt:' met ruwe tekst", !bestandenScherm.includes("Downloaden mislukt:"));

// ── T3: de routes toetsen de rij en lezen op client_id EN id ──
function getHandler(pad: string): string {
  const bron = zonderCommentaar(lees(pad));
  const start = bron.search(/export\s+async\s+function\s+GET\b/);
  const rest = bron.slice(start + 10);
  const eind = rest.search(/export\s+async\s+function\s+[A-Z]+\b/);
  return eind < 0 ? rest : rest.slice(0, eind);
}
const rapportGet = getHandler("app/api/client-reports/route.ts");
check("T3 client-reports GET: report_id", rapportGet.includes('searchParams.get("report_id")'));
check("T3 client-reports GET: rijtoets", /vereisKlantToegangVoorRij\(request, "client:read", supabase, "client_reports", reportId\)/.test(rapportGet));
check("T3 client-reports GET: client_id en id", /\.eq\("client_id", clientId\)\s*\.eq\("id", reportId\)/.test(rapportGet));
check("T3 client-reports GET: vaste zin bij fout", rapportGet.includes("RAPPORT_NIET_TE_OPENEN") && !/report_id[\s\S]*error: leesFout\.message/.test(rapportGet));
const soGet = getHandler("app/api/second-opinion/route.ts");
check("T3 second-opinion GET: run_id", soGet.includes('searchParams.get("run_id")'));
check("T3 second-opinion GET: rijtoets met het recht van de middleware", /vereisKlantToegangVoorRij\(request, "insight:performance", supabase, "second_opinion_runs", runId\)/.test(soGet));
check("T3 second-opinion GET: client_id en id", /\.eq\("client_id", clientId\)\s*\.eq\("id", runId\)/.test(soGet));
const linkGet = getHandler("app/api/client-files/link/route.ts");
check("T3 bestandslink: rijtoets", /vereisKlantToegangVoorRij\(request, "client:read", db, "client_files", fileId\)/.test(linkGet));
check("T3 bestandslink: pad uit de rij, client_id en id", /\.eq\("client_id", clientId\)\s*\.eq\("id", fileId\)/.test(linkGet) && !linkGet.includes('searchParams.get("path")'));
check("T3 bestandslink: geen ruwe fout in het antwoord", !/error: (error|leesFout)\??\.message/.test(linkGet));

// ── T4: openMelding laat alleen de vaste zinnen door ──
check("T4 ruwe Supabase-tekst wordt de vaste zin", openMelding({ error: "Object not found" }, BESTAND_NIET_TE_OPENEN) === BESTAND_NIET_TE_OPENEN);
check("T4 vaste zin van de server blijft", openMelding({ error: RUN_NIET_TE_OPENEN }, RAPPORT_NIET_TE_OPENEN) === RUN_NIET_TE_OPENEN);
check("T4 geen body", openMelding(null, RAPPORT_NIET_TE_OPENEN) === RAPPORT_NIET_TE_OPENEN);
check("T4 404 rapport: niet (meer) te vinden", openMelding({ error: RAPPORT_NIET_TE_OPENEN }, RAPPORT_NIET_TE_OPENEN, 404) === RAPPORT_NIET_GEVONDEN);
check("T4 404 run: niet (meer) te vinden", openMelding(null, RUN_NIET_TE_OPENEN, 404) === RUN_NIET_GEVONDEN);
check("T4 403 rapport: geen toegang, geen belofte", openMelding({ error: "x" }, RAPPORT_NIET_TE_OPENEN, 403) === RAPPORT_GEEN_TOEGANG);
check("T4 500 blijft de storingszin", openMelding({ error: "kapot" }, RAPPORT_NIET_TE_OPENEN, 500) === RAPPORT_NIET_TE_OPENEN);
for (const z of [RAPPORT_NIET_GEVONDEN, RUN_NIET_GEVONDEN, BESTAND_NIET_GEVONDEN, RAPPORT_GEEN_TOEGANG, BESTAND_GEEN_TOEGANG]) {
  check(`T4 "${z}" belooft geen opnieuw proberen`, !z.includes("opnieuw"));
}
check("T4 schermen geven de status mee", /openMelding\(body, RAPPORT_NIET_TE_OPENEN, res\.status\)/.test(rapportage) && /openMelding\(body, RUN_NIET_TE_OPENEN, res\.status\)/.test(so));
const linkRoute = lees("app/api/client-files/link/route.ts");
check("T4 ontbrekend object in de opslag is 404, geen 502", /objectOntbreekt\(error\)\) return Response\.json\(\{ error: BESTAND_NIET_GEVONDEN \}, \{ status: 404 \}\)/.test(linkRoute));

// ── T5: haalBestandLink ──
function nepFetch(status: number, body: unknown, gooi = false): typeof fetch {
  return (async (url: string) => {
    if (gooi) throw new Error("netwerk weg");
    nepFetch.laatste = url;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}
nepFetch.laatste = "";
async function t5(): Promise<void> {
  const ok = await haalBestandLink("demo-greentech", "f 1", nepFetch(200, { url: "https://x/y" }));
  check("T5 ok geeft de url", "url" in ok && ok.url === "https://x/y");
  check("T5 vraagt de server-route, gecodeerd", nepFetch.laatste === "/api/client-files/link?client_id=demo-greentech&file_id=f%201", nepFetch.laatste);
  const fout = await haalBestandLink("k", "f", nepFetch(502, { error: "Object not found" }));
  check("T5 ruwe fout wordt de vaste zin", "fout" in fout && fout.fout === BESTAND_NIET_TE_OPENEN);
  const weg = await haalBestandLink("k", "f", nepFetch(0, null, true));
  check("T5 netwerkfout wordt de vaste zin", "fout" in weg && weg.fout === BESTAND_NIET_TE_OPENEN);
  // Opnieuw proberen alleen bij een storing: 404 (verwijderd, object weg) en 403 (geen toegang) niet.
  const weg404 = await haalBestandLink("k", "f", nepFetch(404, { error: BESTAND_NIET_GEVONDEN }));
  check("T5 404 is niet (meer) te vinden, geen opnieuw proberen", "fout" in weg404 && weg404.fout === BESTAND_NIET_GEVONDEN && !weg404.fout.includes("opnieuw"));
  const geen403 = await haalBestandLink("k", "f", nepFetch(403, { error: "Geen toegang tot deze klant" }));
  check("T5 403 is geen toegang, geen opnieuw proberen", "fout" in geen403 && geen403.fout === BESTAND_GEEN_TOEGANG && !geen403.fout.includes("opnieuw"));
  const zonderUrl = await haalBestandLink("k", "f", nepFetch(200, {}));
  check("T5 200 zonder url is geen link", "fout" in zonderUrl);
}

t5().then(() => {
console.log(`open-melding: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
});
