// Scoort uitvoer van de Google-weekanalyse tegen de TOETSSET (toets-01 t/m toets-14): per run en per
// case apart, in zes categorieën (gemist signaal, valse actie, cijferfout, terecht ingehouden advies,
// eerst controleren, terechte actie ontbreekt). Geen totaalscore, met opzet. De verwachtingen staan in
// lib/eval/toetsset-google-week.ts, in gewone taal in docs/toetsset-google-week.md.
//
// Dit script roept NOOIT een model aan en schrijft nooit naar de database. De runs maak je apart (de
// knop of POST /api/analysis/weekly per toets-account, na scripts/toets/seed-toetsset.ts op dezelfde
// dag); dat kost geld en vraagt het akkoord van de eigenaar.
//
// De toetsset dient NOOIT om prompts af te stemmen. Wie een prompt bijstelt tot deze uitslag groen
// wordt, heeft daarna geen toetsset meer. Zie de kop van lib/eval/toetsset-google-week-data.ts.
//
// ── GEBRUIK ─────────────────────────────────────────────────────────────────
//
//   Opgeslagen uitvoer, een map per run met een bestand per case (toets-07.md, ...):
//     node scripts/score-toetsset.mjs --runs runs/r1,runs/r2,runs/r3
//
//   Losse bestanden (de case staat in de bestandsnaam: .../toets-07*.md):
//     node scripts/score-toetsset.mjs --bestand a/toets-07.md,b/toets-07.md
//
//   De laatste weekanalyse per toets-account uit de database (ALLEEN LEZEN), en die bewaren als run:
//     node scripts/score-toetsset.mjs --uit-db [--alle-runs] [--bewaar runs/r1]
//
//   Extra: --anker JJJJ-MM-DD (de seeddag; anders uit de bestanden of de database), --json,
//   --alleen toets-03,toets-09, --streng (exit 1 bij een valse actie, gemist signaal, cijferfout,
//   ontbrekende controle of ontbrekende terechte actie).
//
// Het anker is de dag waarop de toetsset gezaaid is: de casedata is klokrelatief, en de cijfertoets
// bouwt de data op dat anker opnieuw op. --bewaar zet het anker als eerste regel in elk bestand.
//
// Dit bestand start alleen: het zoekt het tsx-binary (rechtstreeks, niet via npx: zie AGENTS.md) en
// draait scripts/toets/score-toetsset.ts, omdat de scorer de brondata-toets uit lib/analysis gebruikt
// met paden die node zelf niet oplost.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const kandidaten = [join("node_modules", ".bin", "tsx")];
const npx = join(process.env.npm_config_cache ?? join(process.env.HOME ?? "/root", ".npm"), "_npx");
if (existsSync(npx)) for (const d of readdirSync(npx)) kandidaten.push(join(npx, d, "node_modules", ".bin", "tsx"));
const tsx = kandidaten.find((p) => existsSync(p));
const [cmd, args] = tsx ? [tsx, []] : ["npx", ["tsx"]];
const r = spawnSync(cmd, [...args, "--tsconfig", "./tsconfig.json", "scripts/toets/score-toetsset.ts", ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
