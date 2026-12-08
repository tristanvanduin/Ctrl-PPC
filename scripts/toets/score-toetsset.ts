// De opdrachtregel van de toetsset-scorer. Start hem via scripts/score-toetsset.mjs (die zoekt het
// tsx-binary en draait dit bestand); zie de kop daarvan voor het gebruik. Dit staat in TypeScript
// omdat de scorer de brondata-toets uit lib/analysis gebruikt, met paden die node zelf niet oplost.
//
// Roept nooit een model aan en schrijft nooit naar de database.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { scoorRuns, rapportTekst, type RunInvoer } from "../../lib/eval/toetsset-google-week";
import { TOETS_CASES } from "../../lib/eval/toetsset-google-week-data";

const heeft = (naam: string) => process.argv.includes(`--${naam}`);
const arg = (naam: string): string | null => {
  const i = process.argv.indexOf(`--${naam}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : null;
};
const ANKER_RE = /^\d{4}-\d{2}-\d{2}$/;
const ANKER_REGEL = /^<!-- toetsset-anker: (\d{4}-\d{2}-\d{2}) -->/;
const ids = new Set(TOETS_CASES.map((c) => c.id));
const alleen = arg("alleen")?.split(",").map((x) => x.trim()) ?? null;
if (alleen && alleen.some((x) => !ids.has(x))) { console.error(`--alleen kent alleen ${[...ids].join(", ")}.`); process.exit(2); }
const ankerArg = arg("anker");
if (ankerArg && !ANKER_RE.test(ankerArg)) { console.error(`--anker moet JJJJ-MM-DD zijn.`); process.exit(2); }

function caseUitNaam(pad: string): string | null {
  const m = basename(pad).match(/toets-\d{2}/);
  return m && ids.has(m[0]) ? m[0] : null;
}

function leesBestand(pad: string, run: string): RunInvoer {
  const caseId = caseUitNaam(pad);
  if (!caseId) { console.error(`${pad}: geen toets-NN in de bestandsnaam.`); process.exit(2); }
  const tekst = readFileSync(pad, "utf8");
  const anker = ankerArg ?? tekst.match(ANKER_REGEL)?.[1];
  if (!anker) { console.error(`${pad}: geen anker (geef --anker JJJJ-MM-DD, de dag van de seed).`); process.exit(2); }
  return { run, caseId, uitvoer: tekst.replace(ANKER_REGEL, ""), anker };
}

async function uitDatabase(): Promise<RunInvoer[]> {
  const { sql } = await import("../supabase-sql.mjs");
  const doel = [...ids].filter((id) => !alleen || alleen.includes(id));
  const lijst = doel.map((id) => `'${id}'`).join(",");
  // Alleen de stappen (1 t/m 3 en de extractie); "full" herhaalt de stappen.
  const rijen = (await sql(`
    select client_id, analysis_date, step_number, output
    from sop_analysis_output
    where client_id in (${lijst}) and sop_type = 'weekly' and step_number is not null
    order by client_id, analysis_date, step_number`)) as Array<{ client_id: string; analysis_date: string; step_number: number; output: unknown }>;
  const ankers = (await sql(`select client_id, max(date) as laatste from ads_account_daily where client_id in (${lijst}) group by client_id`)) as Array<{ client_id: string; laatste: string }>;
  const ankerVan = new Map<string, string>(ankers.map((a): [string, string] => {
    const d = new Date(`${String(a.laatste).slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return [a.client_id, d.toISOString().slice(0, 10)];
  }));
  const perRun = new Map<string, { caseId: string; datum: string; uitvoer: string }>();
  for (const r of rijen) {
    const datum = String(r.analysis_date).slice(0, 10);
    const k = `${r.client_id}|${datum}`;
    const deel = typeof r.output === "string" ? r.output : JSON.stringify(r.output);
    perRun.set(k, { caseId: r.client_id, datum, uitvoer: `${perRun.get(k)?.uitvoer ?? ""}\n${deel ?? ""}` });
  }
  let runs = [...perRun.values()];
  if (!heeft("alle-runs")) {
    const laatste = new Map<string, { caseId: string; datum: string; uitvoer: string }>();
    for (const r of runs) if (!laatste.has(r.caseId) || laatste.get(r.caseId)!.datum < r.datum) laatste.set(r.caseId, r);
    runs = [...laatste.values()];
  }
  if (runs.length === 0) { console.error("Geen weekanalyse van een toets-account gevonden."); process.exit(2); }
  const uit = runs.map((r) => ({ run: `db ${r.datum}`, caseId: r.caseId, uitvoer: r.uitvoer, anker: ankerArg ?? ankerVan.get(r.caseId) ?? "" }));
  const zonder = uit.filter((u) => !u.anker);
  if (zonder.length > 0) { console.error(`Geen data (dus geen anker) voor ${zonder.map((u) => u.caseId).join(", ")}; geef --anker.`); process.exit(2); }
  const bewaar = arg("bewaar");
  if (bewaar) {
    mkdirSync(bewaar, { recursive: true });
    for (const u of uit) writeFileSync(join(bewaar, `${u.caseId}${heeft("alle-runs") ? `-${u.run.slice(3)}` : ""}.md`), `<!-- toetsset-anker: ${u.anker} -->\n${u.uitvoer}`);
    console.log(`${uit.length} uitvoer(en) bewaard in ${bewaar}.\n`);
  }
  return uit;
}

async function verzamel(): Promise<RunInvoer[]> {
  if (arg("runs")) {
    return arg("runs")!.split(",").flatMap((map) => {
      if (!existsSync(map) || !statSync(map).isDirectory()) { console.error(`${map} is geen map.`); process.exit(2); }
      return readdirSync(map).filter((f) => caseUitNaam(f)).map((f) => leesBestand(join(map, f), basename(map)));
    });
  }
  if (arg("bestand")) return arg("bestand")!.split(",").map((pad) => leesBestand(pad, pad));
  if (heeft("uit-db")) return uitDatabase();
  console.error("Geef --runs <map,...>, --bestand <pad,...> of --uit-db. Zie de kop van dit script.");
  process.exit(2);
}

async function main(): Promise<void> {
  const invoer = (await verzamel()).filter((i) => !alleen || alleen.includes(i.caseId));
  const uitslagen = scoorRuns(invoer);

  if (heeft("json")) {
    console.log(JSON.stringify(Object.fromEntries([...uitslagen].filter(([, r]) => r.length > 0)), null, 2));
  } else {
    console.log(rapportTekst(uitslagen));
    const ontbreekt = [...uitslagen].filter(([id, r]) => r.length === 0 && (!alleen || alleen.includes(id))).map(([id]) => id);
    if (ontbreekt.length > 0) console.log(`Geen uitvoer voor: ${ontbreekt.join(", ")}.`);
  }

  if (heeft("streng")) {
    const fout = [...uitslagen.values()].flat().some((u) => u.valseActies.length > 0 || u.gemisteSignalen.length > 0 || u.cijferfouten.length > 0 || u.eerstControleren === "nee" || u.terechteActieOntbreekt === "ja");
    if (fout) process.exit(1);
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
