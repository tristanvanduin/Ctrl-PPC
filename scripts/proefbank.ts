// De proefbank: speelt vastgelegde analysestappen af tegen een kandidaat-model per niveau, naast het
// huidige model uit de registratie, met dezelfde aanroep en dezelfde controles als productie. Zie
// lib/eval/proefbank.ts voor wat er precies gebeurt (en wat niet), en "Modellen kiezen" in AGENTS.md.
//
// ── GEBRUIK ─────────────────────────────────────────────────────────────────
//
//   Alleen de schatting (geen modelaanroep, alleen lezen uit eval_fixtures):
//     tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --sets demo-greentech:<job>
//
//   Echt draaien (kost geld): alleen met beide, en alleen als de BOVENGRENS onder --max-euro blijft.
//   Tijdens de run stopt een lopende rem vóór een aanroep die het plafond zou kunnen passeren (exit 1,
//   met een rapport van wat er gemeten is):
//     ... --sets <set>[,<set>] --bevestig-kosten --max-euro 5
//
//   Opties:
//     --fixtures-bestand pad.json    rijen { fixture_set, step, payload } in plaats van de database
//     --beleid strikt|safety_retention   standaard LLM_DATABELEID (leeg: safety_retention)
//     --niveaus licht,midden,zwaar   alleen deze niveaus
//     --kandidaat zwaar=aanbieder/model@high   extra kandidaat (herhaalbaar; ook @budget:6000)
//     --alleen-kandidaat             alleen de --kandidaat's, niet de standaardlijst uit de registratie
//     --herhalingen 3                standaard 3
//     --beoordelaar                  paarsgewijze beoordelaar (het hoofdmodel van zwaar)
//     --modellijst pad.json          opgeslagen GET /api/v1/models; anders wordt hij opgehaald (gratis)
//     --zdrlijst pad.json            opgeslagen GET /api/v1/endpoints/zdr; anders opgehaald (gratis). De
//                                    schatting en de lopende rem rekenen met het DUURSTE endpoint onder het beleid
//     --uit map                      standaard een nieuwe map onder de tijdelijke map van het systeem
//     --zaad tekst                   vaste toewijzing van de letters (A, B, C) in de blinde lezing
//
//   Fixtures vastleggen (een VERSE analyse van een demo-klant, kost geld; alleen tegen localhost):
//     ... --vastleggen --cadans weekly|biweekly|monthly|synthese --kanaal google_ads [--klant demo-greentech] --bevestig-kosten
//
// Zonder --bevestig-kosten roept dit script nooit een model aan.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { getSupabase, getOpenRouterKey } from "../lib/analysis/helpers";
import { callProefModel, actiefDatabeleid } from "../lib/analysis/llm-router";
import { recordUsage } from "../lib/analysis/o2-targets-cost";
import { DATABELEIDEN, NIVEAUS, type Databeleid, type Niveau } from "../lib/analysis/model-registratie";
import { voerProefbankUit, vastlegVerzoek, type FixtureLezer } from "../lib/eval/proefbank";

for (const regel of (() => { try { return readFileSync(".env.local", "utf8").split("\n"); } catch { return []; } })()) {
  const i = regel.indexOf("=");
  if (i <= 0 || regel.trimStart().startsWith("#")) continue;
  const naam = regel.slice(0, i).trim();
  if (process.env[naam] === undefined) process.env[naam] = regel.slice(i + 1).trim();
}

const argv = process.argv.slice(2);
const heeft = (naam: string) => argv.includes(`--${naam}`);
const arg = (naam: string): string | null => {
  const i = argv.indexOf(`--${naam}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const alle = (naam: string): string[] => argv.flatMap((a, i) => (a === `--${naam}` && argv[i + 1] && !argv[i + 1].startsWith("--") ? [argv[i + 1]] : []));
const stop = (melding: string): never => { console.error(melding); process.exit(2); };

async function vastleggen(): Promise<void> {
  const v = vastlegVerzoek({
    cadans: arg("cadans") ?? "", kanaal: arg("kanaal") ?? "google_ads", klant: arg("klant") ?? "demo-greentech",
    bevestigd: heeft("bevestig-kosten"), basisUrl: process.env.BASIS_URL ?? "http://localhost:3190",
    geheim: process.env.CRON_SECRET, nu: new Date(),
  });
  if (!v.ok) stop(v.reden);
  if (!v.ok) return;
  console.log(`Verse run met vastleggen: ${v.url}, set "${v.fixtureSet}".`);
  const r = await fetch(v.url, { method: "POST", headers: v.headers, body: JSON.stringify(v.body) });
  const tekst = await r.text();
  if (!r.ok) stop(`De run faalde (${r.status}): ${tekst.slice(0, 500)}`);
  console.log(`Klaar. Speel af met: --sets ${v.fixtureSet}`);
}

async function afspelen(): Promise<void> {
  const beleidArg = arg("beleid");
  if (beleidArg && !DATABELEIDEN.includes(beleidArg as Databeleid)) stop(`--beleid kent ${DATABELEIDEN.join(", ")}.`);
  const niveausArg = arg("niveaus");
  const niveaus = niveausArg ? niveausArg.split(",").map((n) => n.trim()) : null;
  if (niveaus && niveaus.some((n) => !NIVEAUS.includes(n as Niveau))) stop(`--niveaus kent ${NIVEAUS.join(", ")}.`);
  const herhalingen = Number(arg("herhalingen") ?? "3");
  if (!Number.isInteger(herhalingen) || herhalingen < 1) stop("--herhalingen moet een positief geheel getal zijn.");
  const maxEuroArg = arg("max-euro");
  const maxEuro = maxEuroArg === null ? null : Number(maxEuroArg.replace(",", "."));

  const bevestigd = heeft("bevestig-kosten");
  const supabase = getSupabase();
  const apiKey = getOpenRouterKey() ?? "";
  if (bevestigd && !apiKey) stop("OPENROUTER_API_KEY ontbreekt.");
  const uitMap = arg("uit") ?? join(tmpdir(), `proefbank-${new Date().toISOString().replace(/[:.]/g, "-")}`);

  const uitkomst = await voerProefbankUit({
    sets: (arg("sets") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    fixturesBestand: arg("fixtures-bestand"),
    beleid: (beleidArg as Databeleid | null) ?? actiefDatabeleid(),
    niveaus: niveaus as Niveau[] | null,
    kandidaten: alle("kandidaat"),
    alleenExtra: heeft("alleen-kandidaat"),
    herhalingen,
    beoordelaar: heeft("beoordelaar"),
    maxEuro,
    bevestigd,
    uitMap,
    zaad: arg("zaad") ?? uitMap,
  }, {
    db: supabase as unknown as FixtureLezer | null,
    modellijst: async () => {
      const pad = arg("modellijst");
      if (pad) return JSON.parse(readFileSync(pad, "utf8"));
      // De publieke modellijst: gratis, zonder sleutel. Alleen voor de prijzen in de schatting.
      const r = await fetch("https://openrouter.ai/api/v1/models");
      if (!r.ok) throw new Error(`De modellijst ophalen faalde (${r.status}); geef --modellijst pad.json.`);
      return r.json();
    },
    zdrLijst: async () => {
      const pad = arg("zdrlijst");
      if (pad) return JSON.parse(readFileSync(pad, "utf8"));
      // De endpoints met ZDR en hun prijzen: gratis, zonder sleutel.
      const r = await fetch("https://openrouter.ai/api/v1/endpoints/zdr");
      if (!r.ok) throw new Error(`De ZDR-lijst ophalen faalde (${r.status}); geef --zdrlijst pad.json.`);
      return r.json();
    },
    roep: (keuze, opts) => callProefModel(keuze, opts),
    // Elke aanroep in llm_usage (sop_type eval), zodat het proefbudget op werkelijke bedragen te volgen is.
    registreer: supabase ? (rij) => recordUsage(supabase, rij) : undefined,
    apiKey,
    schrijf: (pad, inhoud) => { mkdirSync(dirname(pad), { recursive: true }); writeFileSync(pad, inhoud); },
    log: (regel) => console.log(regel),
    datum: () => new Date(),
  });
  process.exit(uitkomst.code);
}

(heeft("vastleggen") ? vastleggen() : afspelen()).catch((e) => stop(e instanceof Error ? e.message : String(e)));
