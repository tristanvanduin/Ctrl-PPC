// Op de demo zonder sessie geen modelaanroep (bevinding 11 december 2026): de losse analyses en de
// AI-zoektermanalyse startten met één klik een betaalde aanroep, zonder bevestiging, en de routes
// lieten het lokaal (O1_AUTH_ENFORCED=false) door. Toetst de server-weigering, dat elke analyse-
// route met een modelaanroep hem aanroept, en dat de knoppen het slot en de bevestiging hebben.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { weigerDemoAnalyseZonderSessie } from "./server";
import { DEMO_ZONDER_SESSIE, sopStartBeleid } from "../sop-start";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

async function main() {
  process.env.CRON_SECRET = "geheim-test";
  const zonder = async () => null;
  const met = async () => ({ id: "u1" });
  const verzoek = (auth?: string) => new Request("http://x/api/analysis/impression-share", { method: "POST", headers: auth ? { authorization: auth } : {} });

  console.log("server:");
  const r1 = await weigerDemoAnalyseZonderSessie(verzoek(), "demo-greentech", zonder);
  assert(r1?.status === 401, "demo zonder sessie: 401");
  assert(r1 ? (await r1.json()).error === DEMO_ZONDER_SESSIE : false, "met dezelfde reden als de knop");
  assert((await weigerDemoAnalyseZonderSessie(verzoek(), "gads-demo-greentech", zonder))?.status === 401, "gads-demo-greentech ook");
  assert(await weigerDemoAnalyseZonderSessie(verzoek(), "demo-greentech", met) === null, "demo met sessie: door");
  assert(await weigerDemoAnalyseZonderSessie(verzoek("Bearer geheim-test"), "demo-greentech", zonder) === null, "CRON_SECRET: door (proefbank, --vers)");
  assert((await weigerDemoAnalyseZonderSessie(verzoek("Bearer fout"), "demo-greentech", zonder))?.status === 401, "fout geheim: geweigerd");
  let gevraagd = false;
  assert(await weigerDemoAnalyseZonderSessie(verzoek(), "echte-klant", async () => { gevraagd = true; return null; }) === null && !gevraagd, "echte klant: niet geraakt (de gewone toegangscontrole geldt)");

  console.log("routes met een modelaanroep:");
  const dir = "app/api/analysis";
  let gezien = 0;
  for (const d of readdirSync(dir)) {
    const p = join(dir, d, "route.ts");
    if (!existsSync(p)) continue;
    const s = readFileSync(p, "utf8");
    if (!/export async function POST/.test(s) || !/\b(callNiveau|runStep|callOpenRouter|callBeslissen)\(/.test(s)) continue;
    gezien++;
    assert(/await weigerDemoAnalyseZonderSessie\(request, clientId\)/.test(s), `${d}: weigert de demo zonder sessie`);
  }
  assert(gezien >= 13, `${gezien} routes getoetst`);

  console.log("knoppen:");
  for (const p of ["components/insights/standalone-analyses.tsx", "components/dashboard/search-term-analysis-tab.tsx"]) {
    const s = readFileSync(p, "utf8");
    assert(/useAnalyseStartBeleid\(clientId\)/.test(s), `${p}: zelfde beleid als de SOP-knoppen`);
    assert(/if \(!beleid\.mag\) return;\s*\n\s*if \(typeof window !== "undefined" && !window\.confirm\(losseAnalyseBevestigVraag\(/.test(s), `${p}: slot en bevestiging vóór de POST`);
  }
  const b = sopStartBeleid({ demoKlant: true, ingelogd: false, laden: false, blokkadeVlag: false });
  assert(!b.mag && b.reden === DEMO_ZONDER_SESSIE, "het beleid geeft dezelfde reden");

  if (failed > 0) { console.error(`\n${failed} assertie(s) gefaald`); process.exit(1); }
  console.log("\nalle tests voor het demoslot op analyses geslaagd");
}
main();
