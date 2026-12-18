// T10/T11 (docs/terugtest.md): wie een terugtest mag starten (CRON_SECRET of platformbeheerder, ook
// met O1_AUTH_ENFORCED=false), en een broncontrole op de drie routes: de volgorde in POST, de
// terugtesttak, after() en de gate-observaties alleen buiten een terugtest (binnen de Google-paden;
// Meta, LinkedIn en Microsoft zijn niet aangeraakt), geen Merchant-sync in een terugtest, en de
// rekenplekken op analyseNu().
//
// Draaien: tsx lib/terugtest/__terugtest_toegang_test.ts

import { readFileSync } from "node:fs";
import { vereisTerugtestToegang } from "./toegang";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const verzoek = (auth?: string) => new Request("http://localhost/api/analysis/weekly", { method: "POST", headers: auth === undefined ? {} : { authorization: auth } });

async function main() {
  console.log("T10. vereisTerugtestToegang");
  process.env.O1_AUTH_ENFORCED = "false";
  let aangeroepen = 0;
  const weiger = Response.json({ error: "nee" }, { status: 403 });
  const deps = (uit: unknown) => ({ vereisPlatform: (async () => { aangeroepen += 1; return uit; }) as never });

  process.env.CRON_SECRET = "s";
  check("Bearer s: door, vereisPlatform niet aangeroepen", (await vereisTerugtestToegang(verzoek("Bearer s"), deps(weiger))) === null && aangeroepen === 0);
  const r = await vereisTerugtestToegang(verzoek("Bearer x"), deps(weiger));
  check("Bearer x: de 403 van vereisPlatform", r === weiger && aangeroepen === 1);
  check("geen header: vereisPlatform", (await vereisTerugtestToegang(verzoek(), deps(weiger))) === weiger && aangeroepen === 2);
  process.env.CRON_SECRET = "";
  check("CRON_SECRET leeg, Bearer leeg: vereisPlatform", (await vereisTerugtestToegang(verzoek("Bearer "), deps(weiger))) === weiger && aangeroepen === 3);
  delete process.env.CRON_SECRET;
  check("CRON_SECRET weg, Bearer undefined: vereisPlatform", (await vereisTerugtestToegang(verzoek("Bearer undefined"), deps(weiger))) === weiger && aangeroepen === 4);
  check("platformbeheerder: door", (await vereisTerugtestToegang(verzoek(), deps({ id: "u", isPlatform: true }))) === null && aangeroepen === 5);

  console.log("\nT11. broncontrole op de routes");
  const zonder = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const lees = (f: string) => zonder(readFileSync(f, "utf8"));
  const blok = (code: string, begin: string, eind: RegExp): string => {
    const i = code.indexOf(begin);
    if (i < 0) return "";
    const rest = code.slice(i + begin.length);
    const j = rest.search(eind);
    return begin + (j < 0 ? rest : rest.slice(0, j));
  };
  const routes = {
    weekly: { bestand: "app/api/analysis/weekly/route.ts", google: "async function runGoogleWeeklyAnalysis" },
    biweekly: { bestand: "app/api/analysis/biweekly/route.ts", google: "async function runGoogleBiWeeklyAnalysis" },
    monthly: { bestand: "app/api/analysis/monthly/route.ts", google: "const callMark = callLogMark();" },
  };
  for (const [cadans, { bestand, google }] of Object.entries(routes)) {
    const code = lees(bestand);
    // Sinds de analysewachtrij (18 december 2026) is POST een omhulling (metWachtrijModusVoorVerzoek); de handler is postAnalyse.
    const post = blok(code, "async function postAnalyse", /\n}\n/);
    check(`${cadans}: leesPeildatum( vóór vereisKlantToegangUitBody(`, post.indexOf("leesPeildatum(") > 0 && post.indexOf("leesPeildatum(") < post.indexOf("vereisKlantToegangUitBody("));
    const tak = blok(post, "if (peildatum) {", /\n  }\n/);
    check(`${cadans}: in de tak vereisTerugtestToegang(request) vóór terugtestWeigering(`,
      tak.includes("vereisTerugtestToegang(request)") && tak.indexOf("vereisTerugtestToegang(request)") < tak.indexOf("terugtestWeigering("), tak.slice(0, 200));
    check(`${cadans}: de tak kiest een eigen jobId`, /jobId = crypto\.randomUUID\(\);/.test(tak));
    // Elke draaiTerugtest( staat direct in een if (peildatum)-blok.
    const posities = [...code.matchAll(/draaiTerugtest\(/g)].map((m) => m.index!);
    const binnenTak = posities.every((p) => /if \(peildatum\) \{\s*return\s*$/.test(code.slice(Math.max(0, p - 60), p)));
    check(`${cadans}: draaiTerugtest( alleen in een if (peildatum)-tak`, posities.length === 1 && binnenTak, String(posities.length));
    const ruim = [...post.matchAll(/ruimVastgelopenRunsOp\(/g)].map((m) => m.index!);
    const terugtestReturn = post.indexOf("draaiTerugtest(");
    check(`${cadans}: ruimVastgelopenRunsOp( niet in de terugtesttak`, ruim.length === 1 && ruim.every((p) =>
      post.slice(Math.max(0, p - 40), p).includes("if (!peildatum) await") || p > terugtestReturn));
    const googlePad = cadans === "monthly" ? blok(code, google, /\n  \};\n/) : blok(code, google, /\n(async )?function /);
    // vervolgNaRespons is after() behalve in de wachtrijmodus (lib/analysis/wachtrij-route.ts).
    const afters = [...googlePad.matchAll(/\b(?:after|vervolgNaRespons)\(/g)].map((m) => m.index!);
    check(`${cadans}: elke after( in het Google-pad achter !actieveTerugtest()`, afters.length >= 1 && afters.every((p) => /if \(!actieveTerugtest\(\)\) \{\s*$/.test(googlePad.slice(Math.max(0, p - 60), p))), `${afters.length}`);
    check(`${cadans}: geen synthese buiten after()`, [...googlePad.matchAll(/trigger\w*SynthesisIfReady\(/g)].every((m) => /(?:after|vervolgNaRespons)\(async \(\) => \{\s*(await \w+\([^)]*\);\s*)?await\s*$/.test(googlePad.slice(Math.max(0, m.index! - 200), m.index!))));
    check(`${cadans}: de vensters rekenen met analyseNu()`, /const now = analyseNu\(\);/.test(googlePad) && (cadans === "monthly" || /const periodEnd = fmt\(analyseNu\(\)\);/.test(googlePad)));
    if (cadans === "monthly") {
      check("monthly: recordGateObservations alleen buiten een terugtest", /if \(!actieveTerugtest\(\)\) void bureauVanKlant\(supabase, clientId\)\.then/.test(googlePad) && (googlePad.match(/recordGateObservations\(/g) ?? []).length === 1);
      check("monthly: syncMerchantProductSnapshots( alleen buiten een terugtest", /actieveTerugtest\(\)\s*\?\s*merchantOvergeslagenInTerugtest\(\)\s*:\s*await syncMerchantProductSnapshots\(/.test(googlePad) && (code.match(/syncMerchantProductSnapshots\(/g) ?? []).length === 1);
      check("monthly: periodEnd als kalenderdatum (Date.UTC)", /const periodEndDate = new Date\(Date\.UTC\(analysisYear, lastCompleteMonth, 0\)\);/.test(googlePad));
      // De opslag van de maandtaken staat sinds 11 december 2026 in lib/analysis/maand-opslag.ts.
      check("monthly: vervaldatum van taken vanaf analyseNu()", /const dueDate = analyseNu\(\);/.test(readFileSync("lib/analysis/maand-opslag.ts", "utf8")) && /persistMonthlyStructuredData/.test(code));
      check("monthly: de Google-run gaat via voerUit, in een terugtest via draaiTerugtest", /const voerUit = async \(supabase: SupabaseClient\): Promise<Response> => \{/.test(code) && /return draaiTerugtest\(\{ supabase, peildatum, cadans: "monthly", clientId, jobId, maxEuro, voerUit \}\);\s*\}\s*(?:\/\/[^\n]*\n\s*)?return metSopBestand\(await voerUit\(supabase\), \{[^\n]*\}\);/.test(code));
    }
  }

  console.log("\nT11. de helpers");
  const plekken: Array<[string, RegExp]> = [
    ["lib/analysis/expert-layers.ts", /const since = analyseNu\(\);/],
    ["lib/analysis/expert-layers.ts", /const nu = analyseNu\(\);/],
    ["lib/analysis/pmax-expert-layer.ts", /const d = analyseNu\(\);/],
    ["lib/analysis/pmax-expert-layer.ts", /analyseNu\(\)\.getTime\(\) - 90/],
    ["lib/analysis/extract-structured.ts", /const dueDate = analyseNu\(\);/],
    ["lib/api/google-oauth.ts", /weigerLiveInTerugtest\("Google OAuth-token"\);/],
    ["lib/api/merchant-products.ts", /weigerLiveInTerugtest\("Merchant API"\);\s*const accessToken/],
    ["lib/ga4/api-client.ts", /weigerLiveInTerugtest\("GA4 API"\);\s*const response = await fetch/],
    ["lib/analysis/openrouter-client.ts", /terugtestVoorModelaanroep\(\);/],
  ];
  for (const [f, re] of plekken) check(`${f}: ${re.source.slice(0, 50)}`, re.test(lees(f)));
  const ads = lees("lib/api/google-ads.ts");
  check("google-ads.ts: vangnet vóór beide fetch-plekken", (ads.match(/weigerLiveInTerugtest\("Google Ads API"\);\s*const (response|listResponse) = await fetch\(/g) ?? []).length === 2);
  check("pmax-expert-layer.ts: geen new Date() of Date.now() meer", !/new Date\(\)|Date\.now\(\)/.test(lees("lib/analysis/pmax-expert-layer.ts")));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
