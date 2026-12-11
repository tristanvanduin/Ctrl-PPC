// De tellers onder "Not simulated" op de publieke homepage tellen alleen wat waar is
// (lib/marketing/platform-pulse.ts).
// Draaien: tsx lib/__platform_pulse_test.ts
//
// Het tegenvoorbeeld uit de doorlichting van 13 november: "70 active clients" en "€ 2,26 miljoen ad
// spend optimized" als live en niet gesimuleerd, terwijl er sinds 17 april geen meting binnenkwam
// en er geen actieve klant was; "hypotheses tested" telde voorstellen zonder vastgelegde uitkomst.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { actieveKlanten, berekenPulse, isGetoetst, pulseTonen, type PulseInvoer } from "./marketing/platform-pulse";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const nu = new Date("2026-11-13T12:00:00Z");
const dagenGeleden = (d: number) => new Date(nu.getTime() - d * 86_400_000).toISOString();

// Zeventig accounts waarvan de laatste geslaagde sync op 17 april was.
const oud: PulseInvoer = {
  googleStatus: Array.from({ length: 70 }, (_, i) => ({ client_id: `gads-${i}`, last_successful_sync_at: "2026-04-17T03:00:00Z" })),
  kanaalRuns: [],
  spend: Array.from({ length: 70 }, (_, i) => ({ client_id: `gads-${i}`, spend: 32_300 })),
  hypotheses: [
    { client_id: "gads-1", outcome: null, result_met: null, evaluated_at: null }, // status accepted, nooit geëvalueerd
    { client_id: "gads-2", outcome: "niet_uitgevoerd", result_met: null, evaluated_at: dagenGeleden(40) },
    { client_id: "gads-3", outcome: "expired", result_met: null, evaluated_at: dagenGeleden(40) },
  ],
  analyses: Array.from({ length: 557 }, () => ({ client_id: "gads-1" })),
};
const p = berekenPulse(oud, nu);
check("geen sync in 7 dagen: 0 actieve klanten, niet 70", p.activeClients === 0, JSON.stringify(p));
check("geen sync in 7 dagen: geen ad spend", p.adSpendOptimized === 0, JSON.stringify(p));
check("niet uitgevoerd en verlopen tellen niet als getoetst", p.hypothesesTested === 0, JSON.stringify(p));
check("en dan staat het blok er niet", !pulseTonen(p));
check("zonder antwoord ook niet", !pulseTonen(null));

// Twee klanten met een recente sync (een via Google, een via Meta), één met een sync van 9 dagen
// geleden, een mislukte run en een demo-klant.
const nieuw: PulseInvoer = {
  googleStatus: [
    { client_id: "gads-a", last_successful_sync_at: dagenGeleden(1) },
    { client_id: "gads-oud", last_successful_sync_at: dagenGeleden(9) },
    { client_id: "demo-greentech", last_successful_sync_at: dagenGeleden(0.5) },
  ],
  kanaalRuns: [
    { client_id: "meta-b", status: "completed", finished_at: dagenGeleden(2) },
    { client_id: "meta-c", status: "failed", finished_at: dagenGeleden(1) },
    { client_id: "meta-d", status: "running", finished_at: null },
  ],
  spend: [
    { client_id: "gads-a", spend: 1000 },
    { client_id: "meta-b", spend: 500.4 },
    { client_id: "gads-oud", spend: 99_999 },
    { client_id: "demo-greentech", spend: 584_500 },
  ],
  hypotheses: [
    { client_id: "gads-a", outcome: "uitgevoerd_en_gehaald", result_met: true, evaluated_at: dagenGeleden(3) },
    { client_id: "gads-oud", outcome: "uitgevoerd_en_niet_gehaald", result_met: false, evaluated_at: dagenGeleden(30) },
    { client_id: "gads-a", outcome: "unmeasurable", result_met: null, evaluated_at: dagenGeleden(3) },
    { client_id: "demo-greentech", outcome: "uitgevoerd_en_gehaald", result_met: true, evaluated_at: dagenGeleden(1) },
  ],
  analyses: [{ client_id: "gads-a" }, { client_id: "meta-b" }, { client_id: "gads-oud" }, { client_id: "demo-greentech" }],
};
const actief = actieveKlanten(nieuw, nu);
check("actief: Google-sync van gisteren en Meta-run van eergisteren", actief.has("gads-a") && actief.has("meta-b") && actief.size === 2, [...actief].join(","));
const q = berekenPulse(nieuw, nu);
check("twee actieve klanten", q.activeClients === 2, JSON.stringify(q));
check("spend alleen van actieve klanten, zonder demo", q.adSpendOptimized === 1500, JSON.stringify(q));
check("analyses alleen van actieve klanten", q.analysesRun === 2, JSON.stringify(q));
check("getoetst: gehaald en niet gehaald, niet 'niet meetbaar' of demo", q.hypothesesTested === 2, JSON.stringify(q));
check("met actieve klanten staat het blok er", pulseTonen(q));

check("zonder evaluatiedatum geen getoetste uitkomst", !isGetoetst({ client_id: "x", outcome: "uitgevoerd_en_gehaald", result_met: true, evaluated_at: null }));
check("een sync in de toekomst telt niet", actieveKlanten({ googleStatus: [{ client_id: "x", last_successful_sync_at: "2027-01-01T00:00:00Z" }], kanaalRuns: [] }, nu).size === 0);

// Gedeelde accounts (review 11 december 2026, docs/gedeelde-accounts.md). De teller is publiek, zonder sessie en live; een
// bureau kan hem dus zelf waarnemen. Hij telt elke klant, ook als een ander bureau hetzelfde account heeft: één keer
// tellen (f5f7356) liet B aan een delta van 0 zien dat zijn nieuwe account al bij A stond, en A aan een teller die niet
// daalde dat B het account ook had. De invoer draagt hier bewust ook accounts, koppelingen en kanalen mee, zoals de route
// van f5f7356 ze las: een berekening die daarop ontdubbelt, valt hieronder om.
{
  type Rijk = PulseInvoer & Record<string, unknown>;
  const accountA = (externId: string) => ({ client_id: `gads-${externId}`, agency_id: "A", source: "google-ads", external_id: externId, created_at: "2025-01-01T00:00:00Z" });
  /** A heeft gads-111 (spend 1000) en, als `aHeeftHet`, ook gads-2222222222. B voegt (als `bErbij`) zijn eigen exemplaar toe. */
  const wereld = (aHeeftHet: boolean, bErbij: boolean): Rijk => {
    const klanten: { id: string; spend: number; account: Record<string, unknown> }[] = [
      { id: "gads-111", spend: 1000, account: accountA("111") },
    ];
    if (aHeeftHet) klanten.push({ id: "gads-2222222222", spend: 500, account: accountA("2222222222") });
    if (bErbij) {
      klanten.push({ id: "gads-2222222222-bbbbbbbb", spend: 500,
        account: { client_id: "gads-2222222222-bbbbbbbb", agency_id: "B", source: "google-ads", external_id: "2222222222", created_at: "2026-11-13T09:00:00Z" } });
    }
    return {
      googleStatus: klanten.map((k) => ({ client_id: k.id, last_successful_sync_at: dagenGeleden(0.1) })),
      kanaalRuns: [],
      spend: klanten.map((k) => ({ client_id: k.id, channel: "google_ads", spend: k.spend })),
      hypotheses: [],
      analyses: klanten.map((k) => ({ client_id: k.id })),
      accounts: klanten.map((k) => k.account),
      koppelingen: {},
    };
  };
  const delta = (voor: Rijk, na: Rijk) => {
    const v = berekenPulse(voor, nu), n = berekenPulse(na, nu);
    return { klanten: n.activeClients - v.activeClients, spend: n.adSpendOptimized - v.adSpendOptimized, analyses: n.analysesRun - v.analysesRun };
  };
  const zonderA = delta(wereld(false, false), wereld(false, true));
  const metA = delta(wereld(true, false), wereld(true, true));
  check("P-G4 B voegt een account toe: +1 klant en +zijn eigen spend", zonderA.klanten === 1 && zonderA.spend === 500, JSON.stringify(zonderA));
  check("P-G4 ... precies dezelfde delta als A het account ook heeft (geen signaal)", JSON.stringify(metA) === JSON.stringify(zonderA),
    `zonder A ${JSON.stringify(zonderA)}, met A ${JSON.stringify(metA)}`);
  // Omgekeerd: A stopt (na 7 dagen geen sync meer). De teller daalt met 1 en de spend van A, of B het account heeft of niet.
  const aStoptZonderB = delta(wereld(true, false), wereld(false, false));
  const aStoptMetB = delta(wereld(true, true), wereld(false, true));
  check("P-G1 A stopt: dezelfde daling, of B het account heeft of niet", JSON.stringify(aStoptMetB) === JSON.stringify(aStoptZonderB) && aStoptZonderB.klanten === -1 && aStoptZonderB.spend === -500,
    `zonder B ${JSON.stringify(aStoptZonderB)}, met B ${JSON.stringify(aStoptMetB)}`);
  const beide = berekenPulse(wereld(true, true), nu);
  check("P-G2 een account bij twee bureaus: twee eigen klanten, elk zijn spend en analyses", beide.activeClients === 3 && beide.adSpendOptimized === 2000 && beide.analysesRun === 3, JSON.stringify(beide));
  // De route leest niets om over bureaus heen te ontdubbelen.
  const route = readFileSync(join(__dirname, "..", "app/api/public/platform-pulse/route.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  check("P-G3 de route leest geen accounts of koppeltabellen", !/from\("accounts"\)|_connections"|external_id/.test(route));
  const lib = readFileSync(join(__dirname, "marketing/platform-pulse.ts"), "utf8");
  check("P-G3 berekenPulse importeert geen ontdubbeling (lib/benchmark/gedeeld)", !/benchmark\/gedeeld|ontdubbel|teTellenKlanten/.test(lib.replace(/^\s*\/\/.*$/gm, "")));
}

console.log(`platform pulse: ${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
