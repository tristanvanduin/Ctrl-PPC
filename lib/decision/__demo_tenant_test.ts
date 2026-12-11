// Ververs in de Decision Terminal gaf op de demo altijd 404 "Onbekende klant": de route leest de
// demo-rijen (supabaseForClient), en daar staat geen tabel accounts (bevinding 11 december 2026).
// Nu een vast demo-bureau, en de hele route geeft op de demo een antwoord met de signalen.
// Ook de Second Opinion: op de demo een rustige demo-toestand in plaats van "Geen bureau gevonden".

import { readFileSync } from "node:fs";
import type { NextRequest } from "next/server";
import { createDemoSupabase } from "../demo/mock-supabase";
import { demoRows } from "../demo/demo-rows";
import { bepaalTenant, handleDecisionSkeleton, DEMO_BESLIS_BUREAU } from "./decision-skeleton";
import { SECOND_OPINION_DEMO } from "../analysis/second-opinion-trial";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

async function main() {
  process.env.O1_AUTH_ENFORCED = "false";
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  const mock = createDemoSupabase(null, demoRows());

  console.log("Decision Terminal:");
  const t = await bepaalTenant(mock, "demo-greentech");
  assert("agencyId" in t && t.agencyId === DEMO_BESLIS_BUREAU, "demo: een vast demo-bureau, geen 404");
  const echt = await bepaalTenant(mock, "echte-klant");
  assert("fout" in echt && echt.fout.status === 404, "een onbekende echte klant blijft 404");

  const req = new Request("http://x/api/analysis/weekly-decision", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: "demo-greentech" }),
  }) as unknown as NextRequest;
  const res = await handleDecisionSkeleton(req, "weekly");
  const body = await res.json() as { status?: string; accountId?: string; error?: string };
  assert(res.status === 200 && body.status === "skeleton" && body.accountId === "demo-greentech", `Ververs op de demo: ${res.status} ${body.error ?? body.status}`);

  console.log("Second Opinion:");
  assert(SECOND_OPINION_DEMO.toestand === "demo" && !SECOND_OPINION_DEMO.toegestaan, "demo-toestand: knoppen op slot");
  assert(!/bureau/i.test(SECOND_OPINION_DEMO.tekst) && !/contact/i.test(SECOND_OPINION_DEMO.tekst), "geen 'Geen bureau gevonden' of 'Neem contact op'");
  const route = readFileSync("app/api/second-opinion/route.ts", "utf8");
  assert(/isDemoRequest\(clientId\)\s*\n\s*\? SECOND_OPINION_DEMO/.test(route), "GET geeft op de demo de demo-toestand");
  assert(/if \(isDemoRequest\(clientId\)\) return Response\.json\(\{ error: SECOND_OPINION_DEMO\.tekst \}, \{ status: 403 \}\);/.test(route), "POST start op de demo geen audit");
  const view = readFileSync("components/dashboard/second-opinion-view.tsx", "utf8");
  assert(/access\.toestand === "demo"/.test(view) && /access\.toestand !== "demo"/.test(view), "het scherm toont de demo rustig, zonder contactlink");

  if (failed > 0) { console.error(`\n${failed} assertie(s) gefaald`); process.exit(1); }
  console.log("\nalle demo-tenanttests geslaagd");
}
main();
