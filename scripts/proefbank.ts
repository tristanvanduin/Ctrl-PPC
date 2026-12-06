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
//     --kandidaat zwaar=huidig@medium          het huidige hoofdmodel van het niveau op een andere
//                                    inspanning of budget (ook @low, @budget:2000). Een ad-hockandidaat
//                                    krijgt minstens de redeneerruimte van het hoofdmodel, zodat de proef
//                                    de kwaliteit meet en niet het afkappen (kandidaatRedeneren)
//     --kandidaat zwaar=huidig@medium:reserve:4000   dezelfde inspanning met precies deze reserve, zonder
//                                    de ruimte van het hoofdmodel: naast @medium gezet laten de denktokens
//                                    zien of max_tokens het denken stuurt
//     --alleen-kandidaat             alleen de --kandidaat's, niet de standaardlijst uit de registratie
//     --extractie-laag               de stapinstelling van de extractie uit de registratie (STAP_OVERRIDES,
//                                    in productie EXTRACTIE_LAAG) als kandidaat; speelt alleen de extractiestappen
//     --alleen-extractie             alleen de extractiestappen (bevindingen, aanbevelingen) uit de sets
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
//   HET BESLISNIVEAU (lib/eval/beslis-proefbank.ts), met dezelfde kostenrem:
//     ... --zoektermen-vastleggen pad.json     de demo-zoektermset met referentie (geen aanroep, geen kosten)
//     ... --zoektermen [--zoektermen-fixture pad.json] [--deelnemers model,beslismodel] --bevestig-kosten --max-euro 1
//                                    huidig modelpad tegen het beslismodel, gescoord op de referentielijst
//                                    (zoekterm-referentie.ts): precisie/recall per label, valse negatives, kosten, duur
//     ... --cascade --sets <set> --bevestig-kosten --max-euro 5
//                                    vastgelegde stappen met en zonder geverifieerde cascade
//
// Zonder --bevestig-kosten roept dit script nooit een model aan.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { getSupabase, getOpenRouterKey } from "../lib/analysis/helpers";
import { callProefModel, callBeslissen, actiefDatabeleid } from "../lib/analysis/llm-router";
import { recordUsage } from "../lib/analysis/o2-targets-cost";
import { DATABELEIDEN, NIVEAUS, niveauInstelling, type Databeleid, type Niveau } from "../lib/analysis/model-registratie";
import { voerProefbankUit, vastlegVerzoek, laadFixturesUitBestand, laadFixturesUitDb, type FixtureLezer } from "../lib/eval/proefbank";
import {
  leesZoektermFixture,
  voerCascadeProefUit,
  voerZoektermProefUit,
  zoektermFixtureUitDemo,
  type BeslisProefDeps,
  type ZoektermDeelnemer,
} from "../lib/eval/beslis-proefbank";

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
    extractieLaag: heeft("extractie-laag"),
    alleenExtractie: heeft("alleen-extractie"),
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

/** De publieke lijsten voor de schatting: gratis, zonder sleutel, of een opgeslagen kopie. */
async function publiekeLijst(optie: string, url: string): Promise<unknown> {
  const pad = arg(optie);
  if (pad) return JSON.parse(readFileSync(pad, "utf8"));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} ophalen faalde (${r.status}); geef --${optie} pad.json.`);
  return r.json();
}

async function beslisniveau(): Promise<void> {
  const beleidArg = arg("beleid");
  if (beleidArg && !DATABELEIDEN.includes(beleidArg as Databeleid)) stop(`--beleid kent ${DATABELEIDEN.join(", ")}.`);
  const beleid = (beleidArg as Databeleid | null) ?? actiefDatabeleid();
  const herhalingen = Number(arg("herhalingen") ?? "3");
  if (!Number.isInteger(herhalingen) || herhalingen < 1) stop("--herhalingen moet een positief geheel getal zijn.");
  const maxEuroArg = arg("max-euro");
  const bevestigd = heeft("bevestig-kosten");
  const apiKey = getOpenRouterKey() ?? "";
  if (bevestigd && !apiKey) stop("OPENROUTER_API_KEY ontbreekt.");
  const supabase = getSupabase();
  const uitMap = arg("uit") ?? join(tmpdir(), `proefbank-beslis-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  const o = { beleid, herhalingen, maxEuro: maxEuroArg === null ? null : Number(maxEuroArg.replace(",", ".")), bevestigd, uitMap };
  const deps: BeslisProefDeps = {
    // Een niveau zonder terugval: het hoofdmodel van dat niveau onder het beleid, zoals de registratie het draait.
    roepNiveau: (niveau, opts) => callProefModel({ model: niveauInstelling(niveau, beleid).hoofd.model, niveau, beleid }, opts),
    beslis: (opts) => callBeslissen({ ...opts, beleid }),
    apiKey,
    registreer: supabase ? (rij) => recordUsage(supabase, rij) : undefined,
    modellijst: () => publiekeLijst("modellijst", "https://openrouter.ai/api/v1/models"),
    zdrLijst: () => publiekeLijst("zdrlijst", "https://openrouter.ai/api/v1/endpoints/zdr"),
    schrijf: (pad, inhoud) => { mkdirSync(dirname(pad), { recursive: true }); writeFileSync(pad, inhoud); },
    log: (regel) => console.log(regel),
    datum: () => new Date(),
  };
  if (heeft("zoektermen")) {
    const pad = arg("zoektermen-fixture");
    const fx = pad ? leesZoektermFixture(JSON.parse(readFileSync(pad, "utf8"))) : zoektermFixtureUitDemo(new Date());
    const deelnemers = (arg("deelnemers") ?? "model,beslismodel").split(",").map((d) => d.trim());
    if (deelnemers.some((d) => d !== "model" && d !== "beslismodel")) stop("--deelnemers kent model en beslismodel.");
    process.exit((await voerZoektermProefUit(fx, deelnemers as ZoektermDeelnemer[], o, deps)).code);
  }
  const bestand = arg("fixtures-bestand");
  const sets = (arg("sets") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const geladen = bestand ? laadFixturesUitBestand(bestand) : supabase && sets.length > 0 ? await laadFixturesUitDb(supabase as unknown as FixtureLezer, sets) : { fixtures: [], afgewezen: [] };
  for (const a of geladen.afgewezen) console.log(`Niet meegenomen: ${a}`);
  process.exit((await voerCascadeProefUit(geladen.fixtures, o, deps)).code);
}

function zoektermenVastleggen(): void {
  const pad = arg("zoektermen-vastleggen");
  if (!pad) stop("--zoektermen-vastleggen pad.json");
  const fx = zoektermFixtureUitDemo(new Date());
  mkdirSync(dirname(pad!), { recursive: true });
  writeFileSync(pad!, JSON.stringify(fx, null, 2));
  console.log(`Zoektermset ${fx.set} (${fx.rijen.length} termen, met referentie) in ${pad}. Afspelen: --zoektermen --zoektermen-fixture ${pad}`);
}

const modus = heeft("zoektermen-vastleggen") ? async () => zoektermenVastleggen()
  : heeft("zoektermen") || heeft("cascade") ? beslisniveau
  : heeft("vastleggen") ? vastleggen : afspelen;
modus().catch((e) => stop(e instanceof Error ? e.message : String(e)));
