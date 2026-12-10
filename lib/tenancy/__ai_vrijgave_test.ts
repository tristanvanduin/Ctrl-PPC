// AI-analyses dicht voor een zelf aangemeld bureau tot het platform het vrijgeeft (lib/tenancy/ai-vrijgave.ts),
// en de bedrading: requireCapability bij analysis:run en de rapportroute.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AI_DICHT_MELDING, aiDichtVoorBureaus, aiWeigering } from "./ai-vrijgave";
import { aanmeldSlug } from "./aanmelden";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

async function main() {
  const aanmeld = { slug: aanmeldSlug("u1"), licentie: "basis" };
  check("A1 aanmeldbureau op basis: dicht", aiDichtVoorBureaus([aanmeld]));
  check("A2 aanmeldbureau zonder licentie: dicht", aiDichtVoorBureaus([{ slug: aanmeldSlug("u1"), licentie: null }]));
  check("A3 aanmeldbureau op premium (vrijgegeven): open", !aiDichtVoorBureaus([{ ...aanmeld, licentie: "premium" }]));
  check("A4 gewoon bureau op basis: open", !aiDichtVoorBureaus([{ slug: "tristan", licentie: "basis" }]));
  check("A5 ook lid van een gewoon bureau: open", !aiDichtVoorBureaus([aanmeld, { slug: "tristan", licentie: "basis" }]));
  check("A6 geen bureaus: open (de scope regelt de rest)", !aiDichtVoorBureaus([]));

  const dicht = await aiWeigering({ isPlatform: false, agencyIds: ["a"] }, async () => [aanmeld]);
  check("B1 dicht: 403 met de rustige zin", dicht?.status === 403 && (await dicht.json()).error === AI_DICHT_MELDING);
  let gelezen = false;
  const platform = await aiWeigering({ isPlatform: true, agencyIds: ["a"] }, async () => { gelezen = true; return [aanmeld]; });
  check("B2 platformbeheerder: nooit dicht, geen lezing", platform === null && !gelezen);
  const open = await aiWeigering({ isPlatform: false, agencyIds: ["a"] }, async () => [{ slug: "tristan", licentie: "basis" }]);
  check("B3 gewoon bureau: null", open === null);
  const fout = await aiWeigering({ isPlatform: false, agencyIds: ["a"] }, async () => { throw new Error("weg"); });
  check("B4 leesfout: 503 (fail closed), geen ruwe tekst", fout?.status === 503 && !(await fout.text()).includes("weg"));

  const server = zonderCommentaar(lees("lib/auth/server.ts"));
  check("C1 requireCapability roept aiWeigering aan bij analysis:run",
    /if \(capability === "analysis:run"\) \{\s*const dicht = await aiWeigering\(user\);\s*if \(dicht\) return dicht;/.test(server));
  const rapport = zonderCommentaar(lees("app/api/client-reports/route.ts"));
  check("C2 de rapportroute (AI-samenvatting) roept aiWeigering aan", rapport.includes("await aiWeigering(user)"));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
