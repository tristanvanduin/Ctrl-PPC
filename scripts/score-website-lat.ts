// Legt de website-analyse naast de lat: de handscores van de eigenaar of Jesse (eval_fixtures, fixture_set
// `website_lat`, of een lokaal JSON-bestand buiten de repo) tegen de laatste opgeslagen meting per klant
// (sop_analysis_output, sop_type website_audit). Alleen lezen. Per punt de overeenstemming en een verwarringsmatrix.
//
//   tsx --tsconfig ./tsconfig.json scripts/score-website-lat.ts               # lat uit eval_fixtures
//   tsx --tsconfig ./tsconfig.json scripts/score-website-lat.ts --lat pad.json # lat uit een bestand: [{ client_id, punten }]
//
// Exit 0: elk punt met handscores haalt de drempel (lib/website/lat.ts). 1: een punt haalt hem niet. 3: niet gemeten
// (geen lat, geen sleutels of geen enkele meting).

import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { HAND_SCORES, LAT_DREMPEL_EXACT, scoorLat, type LatRegel } from "../lib/website/lat";
import { leesResultaat, SECTIE_FEITEN, WEBSITE_SOP_TYPE } from "../lib/website/opslag";
import type { WebsiteAuditResultaat } from "../lib/website/types";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !sleutel) { console.log("NIET GEMETEN: geen Supabase-sleutels."); process.exit(3); }
  const sb = createClient(url, sleutel);
  const i = process.argv.indexOf("--lat");
  let lat: LatRegel[];
  if (i > 0) {
    lat = JSON.parse(readFileSync(process.argv[i + 1], "utf8")) as LatRegel[];
  } else {
    const { data, error } = await sb.from("eval_fixtures").select("payload").eq("fixture_set", "website_lat").order("id");
    if (error) { console.log(`NIET GEMETEN: eval_fixtures niet te lezen (${error.message}).`); process.exit(3); }
    lat = (data ?? []).map((r) => r.payload as LatRegel).filter((p) => p && typeof p.client_id === "string" && p.punten);
  }
  if (lat.length === 0) { console.log("NIET GEMETEN: geen handscores in de lat."); process.exit(3); }

  const metingen = new Map<string, WebsiteAuditResultaat>();
  for (const l of lat) {
    const { data } = await sb.from("sop_analysis_output").select("output").eq("client_id", l.client_id).eq("sop_type", WEBSITE_SOP_TYPE)
      .eq("section", SECTIE_FEITEN).order("analysis_date", { ascending: false }).limit(1);
    const r = leesResultaat(data?.[0]?.output);
    if (r) metingen.set(l.client_id, r);
  }
  if (metingen.size === 0) { console.log("NIET GEMETEN: geen enkele klant uit de lat heeft een meting."); process.exit(3); }

  const { punten, zonderMeting } = scoorLat(lat, metingen);
  if (zonderMeting.length) console.log(`Zonder meting (niet meegeteld): ${zonderMeting.length} klant(en).`);
  let gezakt = false;
  for (const p of punten) {
    if (p.n === 0) { console.log(`#${p.punt}: geen handscores`); continue; }
    console.log(`#${p.punt}: ${p.exact}/${p.n} exact (${Math.round((p.aandeel ?? 0) * 100)}%), ${p.gevaarlijk}x Goed waar de hand Onvoldoende zegt -> ${p.geslaagd ? "GESLAAGD" : "NIET GEHAALD"}`);
    console.log(`    hand \\ gemeten  ${HAND_SCORES.join("  ")}`);
    for (const h of HAND_SCORES) console.log(`    ${h.padEnd(18)} ${HAND_SCORES.map((g) => String(p.matrix[h][g]).padStart(g.length)).join("  ")}`);
    if (p.geslaagd === false) gezakt = true;
  }
  console.log(`\nDrempel: minstens ${LAT_DREMPEL_EXACT * 100}% exact per punt en 0 keer Goed waar de hand Onvoldoende zegt.`);
  process.exit(gezakt ? 1 : 0);
}

void main().catch((e) => { console.error(e); process.exit(1); });
