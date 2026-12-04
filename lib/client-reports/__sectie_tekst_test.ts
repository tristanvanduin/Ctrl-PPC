// De tekst van een rapportsectie: een mislukte modelaanroep wordt gelogd en komt in het rapport,
// in plaats van stil een lege sectie op te leveren (zie de kop van sectie-tekst.ts).
// Draaien: tsx lib/client-reports/__sectie_tekst_test.ts

import { sectieTekst, type OntbrekendeTekst } from "./sectie-tekst";
import { logger } from "@/lib/logger";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

async function main() {
  const gelogd: unknown[][] = [];
  const origError = logger.error;
  (logger as { error: (...a: unknown[]) => void }).error = (...a: unknown[]) => { gelogd.push(a); };

  const ontbrekend: OntbrekendeTekst[] = [];
  const goed = await sectieTekst("Google Ads", async () => ({ cpc: { heading: "h", body: "b" } }), ontbrekend);
  check("een gelukte sectie geeft zijn tekst", goed?.cpc.body === "b");
  check("en meldt niets", ontbrekend.length === 0 && gelogd.length === 0);

  const fout = await sectieTekst("Meta Ads", async () => { throw new Error("OpenRouter 503: geen aanbieder"); }, ontbrekend);
  check("een mislukte sectie geeft null (het rapport gaat door met de berekende cijfers)", fout === null);
  check("de mislukking staat in het rapport, met sectie en reden", ontbrekend.length === 1 && ontbrekend[0].sectie === "Meta Ads" && ontbrekend[0].reden.includes("503"), JSON.stringify(ontbrekend));
  check("en in de log", gelogd.length === 1 && String(gelogd[0][0]).includes("Meta Ads"), JSON.stringify(gelogd));

  const json = await sectieTekst("Duitsland", async () => JSON.parse("{kapot"), ontbrekend);
  check("onleesbare JSON telt ook als ontbrekende tekst", json === null && ontbrekend.length === 2 && ontbrekend[1].sectie === "Duitsland");

  await sectieTekst("Lang", async () => { throw new Error("x".repeat(1000)); }, ontbrekend);
  check("een lange melding wordt ingekort voor het rapport", ontbrekend[2].reden.length <= 203, String(ontbrekend[2].reden.length));

  (logger as { error: unknown }).error = origError;
  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
