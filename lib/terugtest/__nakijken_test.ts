// T16 (docs/terugtest.md): het nakijkrapport (wat er na de peildatum echt gebeurde). Puur, plus
// haalNakijkData tegen een nagebootste PostgREST (alleen GET, de juiste vensters).
//
// Draaien: tsx lib/terugtest/__nakijken_test.ts

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { bouwNakijkRapport, haalNakijkData, maandagVan, type NakijkData } from "./nakijken";
import { maakNepFetch } from "./__nep_postgrest";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const weekRijen = (van: string, tot: string) => {
  const uit: Array<Record<string, unknown>> = [];
  for (let t = Date.parse(`${van}T00:00:00Z`); t <= Date.parse(`${tot}T00:00:00Z`); t += 7 * 86_400_000) {
    uit.push({ week_start: new Date(t).toISOString().slice(0, 10), cost: 100, clicks: 10, conversions: 2, conversions_value: 400 });
  }
  return uit;
};
const maandRijen = ["2026-02-01", "2026-03-01", "2026-04-01"].flatMap((month, i) => [
  { month, campaign_name: "Merk", cost: 1000 + i * 100, conversions: 10, conversions_value: 4000 },
  { month, campaign_name: "Shopping", cost: 500, conversions: 0, conversions_value: 0 },
]);
const data = (o: Partial<NakijkData> = {}): NakijkData => ({
  weken: weekRijen("2026-02-02", "2026-04-13"), dagen: [], maanden: maandRijen,
  wijzigingen: [{ change_datetime: "2026-03-10T10:00:00Z", change_type: "BUDGET", campaign_name: "Merk", old_value: "40", new_value: "50" }],
  laatsteWeek: "2026-04-13", laatsteMaand: "2026-04-01", ...o,
});

console.log("maandagVan");
check("maandag blijft", maandagVan("2026-03-02") === "2026-03-02");
check("woensdag -> maandag", maandagVan("2026-03-04") === "2026-03-02");
check("zondag -> maandag ervoor", maandagVan("2026-03-08") === "2026-03-02");

console.log("\nP 2026-03-02, 6 weken, geen dagrijen");
const md = bouwNakijkRapport(data(), { klant: "gads-1", peildatum: "2026-03-02", weken: 6 });
const weekTabel = md.split("## Account per week")[1].split("## Campagnes per week")[0];
const ref = [...weekTabel.matchAll(/\| (\d{4}-\d{2}-\d{2}) \| referentie \|/g)].map((m) => m[1]);
const na = [...weekTabel.matchAll(/\| (\d{4}-\d{2}-\d{2}) \| na[ |(]/g)].map((m) => m[1]);
check("4 referentieweken 02-02 … 02-23", JSON.stringify(ref) === JSON.stringify(["2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"]), JSON.stringify(ref));
check("6 na-weken 03-02 … 04-06", JSON.stringify(na) === JSON.stringify(["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30", "2026-04-06"]), JSON.stringify(na));
check("zin over ontbrekende dagdata", md.includes("Geen dagdata per campagne voor deze klant (ads_campaign_daily is leeg); campagnecijfers staan hieronder per maand."));
check("februari = referentiemaand", md.includes("### februari 2026 (referentiemaand)"));
check("maart bevat dagen vóór de peildatum", md.includes("### maart 2026 (bevat dagen vóór de peildatum)"));
check("april volledig na de peildatum", md.includes("### april 2026 (volledig na de peildatum)"));
check("verschil tegen de referentiemaand (Merk maart +10%)", /\| Merk \| [^|]+ \| 10 \|[^\n]*\+10,0%/.test(md), (md.match(/\| Merk \|.*\n/g) ?? []).join(""));
check("CPA zonder conversies: geen", /\| Shopping \|[^\n]*\| geen \|/.test(md));
check("de wijziging van 2026-03-10 staat erin", md.includes("- 2026-03-10: BUDGET op Merk, van 40 naar 50"));

console.log("\nP 2026-04-01, 8 weken, data tot week 2026-04-13");
const md2 = bouwNakijkRapport(data(), { klant: "gads-1", peildatum: "2026-04-01", weken: 8 });
check("weken na 04-13: geen data, nooit 0", md2.includes("| 2026-04-20 | na | geen data (laatste weekrij 2026-04-13)") && md2.includes("| 2026-05-18 | na | geen data (laatste weekrij 2026-04-13)") && !/\| 2026-04-20 \| na \| € 0/.test(md2));
check("geen wijzigingen: de zin", bouwNakijkRapport(data({ wijzigingen: [] }), { klant: "gads-1", peildatum: "2026-04-01", weken: 8 }).includes("Geen wijzigingen geregistreerd."));

console.log("\nP woensdag 2026-03-04");
const md3 = bouwNakijkRapport(data(), { klant: "gads-1", peildatum: "2026-03-04", weken: 6 });
check("eerste week 2026-03-02 met het label", md3.includes("| 2026-03-02 | na (bevat de peildatum (deels ervoor)) |"));

console.log("\nmet dagrijen voor 2 campagnes");
const dagen = [
  { date: "2026-03-02", campaign_name: "Merk", cost: 10, clicks: 2, conversions: 1, conversions_value: 50 },
  { date: "2026-03-03", campaign_name: "Merk", cost: 20, clicks: 3, conversions: 1, conversions_value: 70 },
  { date: "2026-03-02", campaign_name: "Shopping", cost: 15, clicks: 4, conversions: 0, conversions_value: 0 },
];
const md4 = bouwNakijkRapport(data({ dagen }), { klant: "gads-1", peildatum: "2026-03-02", weken: 6 });
const merkRegel = md4.split("\n").find((r) => r.startsWith("| Merk | 2026-03-02 |")) ?? "";
check("per campagne per week de som (Merk 30 kosten, 2 conversies, CPA 15)", /€\s?30 \|/.test(merkRegel) && merkRegel.includes("| 2 |") && /€\s?15 \|/.test(merkRegel), merkRegel);
check("0 conversies: CPA geen", (md4.split("\n").find((r) => r.startsWith("| Shopping | 2026-03-02 |")) ?? "").includes("| geen |"));

console.log("\nhaalNakijkData: alleen GET, de juiste vensters");
async function lees() {
  const nep = maakNepFetch({ supabaseUrl: "http://nep-supabase.test", rijen: {
    ads_account_weekly: weekRijen("2026-01-05", "2026-04-13").map((r) => ({ ...r, client_id: "gads-1" })),
    ads_campaign_monthly: maandRijen.map((r) => ({ ...r, client_id: "gads-1" })),
    ads_change_history: [
      { client_id: "gads-1", change_datetime: "2026-03-01T22:00:00Z", change_type: "VOOR" },
      { client_id: "gads-1", change_datetime: "2026-03-10T10:00:00Z", change_type: "NA" },
    ],
  } });
  const db = createClient("http://nep-supabase.test", "x", { global: { fetch: nep.fetch }, auth: { persistSession: false } }) as SupabaseClient;
  const d = await haalNakijkData(db, "gads-1", "2026-03-02", 6);
  check("alleen GET", nep.schrijfacties().length === 0);
  check("weken in [02-02, 04-06]", d.weken.length === 10 && d.weken[0].week_start === "2026-02-02", String(d.weken.length));
  check("wijzigingen vanaf middernacht van P (Amsterdam)", d.wijzigingen.length === 1 && d.wijzigingen[0].change_type === "NA");
  check("dataeinde", d.laatsteWeek === "2026-04-13" && d.laatsteMaand === "2026-04-01");
}

lees().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}, (e) => { console.error(e); process.exit(1); });
