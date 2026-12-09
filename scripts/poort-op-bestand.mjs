// De cijferpoort van de maandanalyse (lib/analysis/maand-v3/cijferpoort.ts) op een OPGESLAGEN analyse,
// zonder model: het feitenblad wordt uit de database gebouwd zoals de route het doet, en elke zin van
// de analyse gaat door de poort. Per zin die weg zou vallen of hersteld zou worden: de regel-id, het
// getal en het dichtstbijzijnde feit, zodat "terecht weg" en "onterecht weg" na te tellen zijn
// (review B1: de bewering "198 zinnen, 55 weg" was zonder dit script niet te herhalen).
//
// ALLEEN LEZEN: alleen SELECT met LIMIT, geen model, geen Google, geen schrijfactie. De uitvoer bevat
// zinnen van de klant: schrijf hem alleen buiten de repo (--uit).
//
// Gebruik:
//   node scripts/poort-op-bestand.mjs --bestand monthly.json [--uit /pad/buiten/repo/poort.md]
//   node scripts/poort-op-bestand.mjs --bestand analyse.md --klant gads-123 --maand 2026-11 [--valuta USD]
//
// Draai hem vanuit de map met .env.local, achter de proxy met NODE_USE_ENV_PROXY=1 en
// SUPABASE_ACCESS_TOKEN=proxy-injected (zoals scripts/cijfercontrole-analyse.mjs).
//
// Dit bestand start alleen: het zoekt het tsx-binary (rechtstreeks, niet via npx: zie AGENTS.md) en
// draait scripts/cijfercontrole/poort-op-bestand.ts.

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
const r = spawnSync(cmd, [...args, "--tsconfig", join(hier, "..", "tsconfig.json"), join(hier, "cijfercontrole", "poort-op-bestand.ts"), ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
