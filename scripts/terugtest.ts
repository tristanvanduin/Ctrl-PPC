// Terugtest: een Google-analyse draaien alsof het een eerdere dag is, en nakijken wat er daarna
// gebeurde. Dun: env laden, deps maken, kern aanroepen (lib/terugtest/script-kern.ts). Uitleg en
// grenzen: docs/terugtest.md.
//
//   tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --klant gads-3853096192 --peildatum 2026-03-02 --cadans monthly            # alleen de schatting
//   tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --klant gads-3853096192 --peildatum 2026-03-02 --cadans monthly --bevestig-kosten --max-euro 2
//   tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --nakijken --klant gads-3853096192 --peildatum 2026-03-02 --weken 6
//
// Alleen tegen een server op deze machine (http://localhost:<poort>), nooit tegen productie. De run
// kost geld (echte modelaanroepen): alleen met --bevestig-kosten, en dan met akkoord van de eigenaar.

import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { interneAanroep } from "../lib/scheduler/interne-aanroep";
import { leesArgumenten, voerScriptUit } from "../lib/terugtest/script-kern";
import { bouwNakijkRapport, haalNakijkData } from "../lib/terugtest/nakijken";

for (const regel of (() => { try { return readFileSync(".env.local", "utf8").split("\n"); } catch { return []; } })()) {
  const i = regel.indexOf("=");
  if (i <= 0 || regel.trimStart().startsWith("#")) continue;
  const naam = regel.slice(0, i).trim();
  if (process.env[naam] === undefined) process.env[naam] = regel.slice(i + 1).trim();
}

async function main(): Promise<number> {
  const { opties, fout } = leesArgumenten(process.argv.slice(2), process.env);
  if (!opties) {
    console.error(fout);
    return 2;
  }
  return voerScriptUit(opties, {
    aanroep: (url, o) => interneAanroep(url, o),
    schrijf: async (pad, inhoud) => {
      await mkdir(dirname(pad), { recursive: true });
      await writeFile(pad, inhoud, "utf8");
    },
    nakijken: async (klant, peildatum, weken) => {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !sleutel) throw new Error("NEXT_PUBLIC_SUPABASE_URL of SUPABASE_SERVICE_ROLE_KEY ontbreekt");
      const data = await haalNakijkData(createClient(url, sleutel), klant, peildatum, weken);
      return bouwNakijkRapport(data, { klant, peildatum, weken });
    },
    geheim: process.env.CRON_SECRET,
    log: (r) => console.log(r),
  });
}

main().then((code) => process.exit(code), (e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
