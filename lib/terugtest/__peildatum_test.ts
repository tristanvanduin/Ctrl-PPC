// T3 (docs/terugtest.md): het verzoek van een terugtest. leesPeildatum, leesMaxEuro en
// terugtestWeigering, met de volgorde (VERCEL eerst) en de bestandspaden (client_id en job_id).
//
// Draaien: tsx lib/terugtest/__peildatum_test.ts

import { leesPeildatum, leesMaxEuro, terugtestWeigering, PEILDATUM_FOUT, PEILDATUM_TOEKOMST } from "./peildatum";
import { uitvoerPad } from "./run";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const V = "2026-12-08";
console.log("leesPeildatum");
check("{} -> null", leesPeildatum({}, V).peildatum === null && leesPeildatum({}, V).fout === null);
check("{peildatum:null} -> null", leesPeildatum({ peildatum: null }, V).peildatum === null && leesPeildatum({ peildatum: null }, V).fout === null);
check("undefined body -> null", leesPeildatum(undefined, V).fout === null);
check("2026-03-02 ok", leesPeildatum({ peildatum: "2026-03-02" }, V).peildatum === "2026-03-02");
for (const fout of ["2026-3-2", "2026-02-30", "", 20260302, "2026-03-02T00:00:00Z", { d: 1 }]) {
  check(`${JSON.stringify(fout)} -> fout`, leesPeildatum({ peildatum: fout }, V).fout === PEILDATUM_FOUT, JSON.stringify(leesPeildatum({ peildatum: fout }, V)));
}
check("vandaag -> fout (toekomst)", leesPeildatum({ peildatum: V }, V).fout === PEILDATUM_TOEKOMST);
check("morgen -> fout (toekomst)", leesPeildatum({ peildatum: "2026-12-09" }, V).fout === PEILDATUM_TOEKOMST);
check("gisteren ok", leesPeildatum({ peildatum: "2026-12-07" }, V).peildatum === "2026-12-07");

console.log("\nleesMaxEuro");
check("afwezig -> null", leesMaxEuro({}).maxEuro === null && leesMaxEuro({}).fout === null);
check("2 -> 2", leesMaxEuro({ max_euro: 2 }).maxEuro === 2);
check("0 -> fout", leesMaxEuro({ max_euro: 0 }).fout !== null);
check("\"2\" -> fout", leesMaxEuro({ max_euro: "2" }).fout !== null);

console.log("\nterugtestWeigering");
const basis = { kanaal: "google_ads", automatisch: false, vastleggen: false, clientId: "gads-123", env: {} as Record<string, string | undefined> };
check("gads-123 ok", terugtestWeigering(basis) === null);
const vercel = terugtestWeigering({ ...basis, kanaal: "meta_ads", env: { VERCEL: "1" } });
check("VERCEL wint van kanaal: 403", vercel?.status === 403 && /alleen lokaal/.test(vercel.tekst), JSON.stringify(vercel));
check("VERCEL_ENV alleen ook geweigerd", terugtestWeigering({ ...basis, env: { VERCEL_ENV: "development" } })?.status === 403);
check("meta_ads: 400 alleen Google", terugtestWeigering({ ...basis, kanaal: "meta_ads" })?.tekst === "Een terugtest kan alleen voor Google (google_ads).");
check("automatisch: 400", terugtestWeigering({ ...basis, automatisch: true })?.tekst === "Een terugtest is nooit een geplande run.");
check("vastleggen: 400", terugtestWeigering({ ...basis, vastleggen: true })?.tekst === "Een terugtest legt geen fixtures vast.");
check("toets-01 geweigerd", /toetsset/.test(terugtestWeigering({ ...basis, clientId: "toets-01" })?.tekst ?? ""));
check("../x geweigerd", terugtestWeigering({ ...basis, clientId: "../x" })?.tekst === "Ongeldig client_id voor een terugtest.");
check("job_id \"../../x\" geweigerd", terugtestWeigering({ ...basis, jobIdUitBody: "../../x" })?.status === 400);
check("job_id als uuid ook geweigerd (een terugtest kiest zijn eigen id)", terugtestWeigering({ ...basis, jobIdUitBody: "6f0c0d1e-0000-4000-8000-000000000000" })?.status === 400);

console.log("\nuitvoerPad");
check("normaal pad binnen de map", uitvoerPad("/tmp/map", "gads-1", "2026-03-02", "weekly", "abc-123") === "/tmp/map/gads-1/2026-03-02_weekly_abc-123.json");
let gooit = false;
try { uitvoerPad("/tmp/map", "gads-1", "2026-03-02", "weekly", "../../x"); } catch { gooit = true; }
check("jobId met ../ gooit", gooit);
gooit = false;
try { uitvoerPad("/tmp/map", "..", "2026-03-02", "weekly", "abc"); } catch { gooit = true; }
check("klant .. gooit", gooit);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
