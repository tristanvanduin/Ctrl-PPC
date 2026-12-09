// De cijfercontrole op een analyse van een echt account: elk getal uit de tekst (markdown of de
// monthly-JSON) tegen een feitenregister uit de database, als gevonden, verkeerd gelabeld of niet
// herleidbaar. ALLEEN LEZEN: alleen SELECT met LIMIT, geen model, geen Google. Uitleg in de kop van
// lib/eval/cijfercontrole.ts; de schaal waar een verkeerd gelabeld getal een plafond zet, in
// lib/eval/analyse-rubric.ts.
//
// Gebruik:
//   node scripts/cijfercontrole-analyse.mjs --bestand monthly.json              klant en maand uit de JSON
//   node scripts/cijfercontrole-analyse.mjs --bestand analyse.md --klant gads-123 --maand 2026-11
//   extra: --alles (ook de gevonden getallen), --json uit.json, --streng (exit 1 bij elk niet-gevonden getal)
//
// Een monthly.json wordt per deel getoetst: de volledige uitvoer en elke stap apart, want niet elke
// stap komt terug in de volledige uitvoer. Een getal dat in beide staat, telt in beide.
//
// Draai hem vanuit de map met .env.local (de Supabase-URL), achter de proxy met NODE_USE_ENV_PROXY=1
// en SUPABASE_ACCESS_TOKEN=proxy-injected, zoals scripts/gates.sh dat zet.
//
// Dit bestand start alleen: het zoekt het tsx-binary (rechtstreeks, niet via npx: zie AGENTS.md) en
// draait scripts/cijfercontrole/cijfercontrole-analyse.ts, omdat de controle de getallenlezer uit
// lib/analysis gebruikt met paden die node zelf niet oplost.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const hier = dirname(fileURLToPath(import.meta.url));
const kandidaten = [join("node_modules", ".bin", "tsx"), join(hier, "..", "node_modules", ".bin", "tsx")];
const npx = join(process.env.npm_config_cache ?? join(process.env.HOME ?? "/root", ".npm"), "_npx");
if (existsSync(npx)) for (const d of readdirSync(npx)) kandidaten.push(join(npx, d, "node_modules", ".bin", "tsx"));
const tsx = kandidaten.find((p) => existsSync(p));
const [cmd, args] = tsx ? [tsx, []] : ["npx", ["tsx"]];
const r = spawnSync(cmd, [...args, "--tsconfig", join(hier, "..", "tsconfig.json"), join(hier, "cijfercontrole", "cijfercontrole-analyse.ts"), ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
