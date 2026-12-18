// Blijft de kwaliteit van de analyses gelijk als er meer tegelijk lopen? Leest de metingen die de werker van de
// analysewachtrij per run bewaart (analyse_wachtrij.meting, migratie 145) en vergelijkt per nacht de runs die met 1-2
// tegelijk startten met die met 6-8 tegelijk (lib/scheduler/wachtrij-belasting.ts). Alleen lezen. NIET in
// scripts/gates.sh: hij zegt iets over de nachten, niet over de code.
//
//   node scripts/check-analyse-belasting.mjs              de laatste 14 nachten
//   node scripts/check-analyse-belasting.mjs --dagen 30
//
// Exit 0 groen, 1 rood (met de nacht en de reden), 3 niet gemeten (geen sleutels, geen 145, of te weinig runs).
// Draai hem na elke stap omhoog met het plafond (2, 4, 8): pas als hij groen is, is "de kwaliteit neemt niet af" gemeten.

import { readFileSync } from "node:fs";
import { sql } from "./supabase-sql.mjs";
import { slaOver } from "./poort-overslaan.mjs";
import { beoordeelBelasting, exitcodeBelasting } from "../lib/scheduler/wachtrij-belasting.ts";

const i = process.argv.indexOf("--dagen");
const DAGEN = i > 0 ? Number(process.argv[i + 1]) : 14;
if (!Number.isFinite(DAGEN) || DAGEN <= 0) { console.error("Gebruik: --dagen <positief getal>"); process.exit(2); }

{
  try { readFileSync(".env.local", "utf8"); } catch { /* dan de omgeving zelf */ }
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !process.env.SUPABASE_ACCESS_TOKEN) slaOver("analyse-belasting", "geen SUPABASE_ACCESS_TOKEN of project-URL");
}

let rijen;
try {
  rijen = await sql(`
    select to_char(geclaimd_op at time zone 'Europe/Amsterdam', 'YYYY-MM-DD') as nacht, meting
    from analyse_wachtrij
    where status = 'afgerond' and meting is not null and geclaimd_op >= now() - interval '${Math.round(DAGEN)} days'`);
} catch (e) {
  slaOver("analyse-belasting", `analyse_wachtrij niet te lezen (migratie 145 gedraaid?): ${e instanceof Error ? e.message : String(e)}`);
}

const getal = (v, s = 0) => (Number.isFinite(Number(v)) ? Number(v) : s);
const runs = rijen.map((r) => {
  const m = r.meting ?? {};
  return {
    nacht: r.nacht,
    gelijktijdig: getal(m.gelijktijdig_bij_start),
    terugvallen: getal(m.terugvallen),
    poort: typeof m.poort === "boolean" ? m.poort : null,
    herstelrondes: getal(m.herstelrondes),
    duur_s: m.duur_s === undefined || m.duur_s === null ? null : getal(m.duur_s),
  };
});
const oordeel = beoordeelBelasting(runs);
for (const o of oordeel) {
  const p = (x) => (x === null ? "-" : `${Math.round(x * 100)}%`);
  console.log(`${o.nacht}  ${o.uitkomst.toUpperCase().padEnd(13)} laag ${o.laag.runs} runs (poort ${p(o.laag.poortSlaagt)}), hoog ${o.hoog.runs} runs (poort ${p(o.hoog.poortSlaagt)}, p95 ${o.hoog.p95Duur ?? "-"} s)${o.redenen.length ? `: ${o.redenen.join("; ")}` : ""}`);
}
const code = exitcodeBelasting(oordeel);
console.log(code === 0 ? "BELASTING GROEN" : code === 1 ? "BELASTING ROOD" : "BELASTING NIET GEMETEN");
process.exit(code);
