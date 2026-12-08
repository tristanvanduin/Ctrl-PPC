// T17 (docs/terugtest.md): de kern van scripts/terugtest.ts. Alleen localhost, niets zonder
// --bevestig-kosten, de argumenten, en wat er geschreven wordt. Met een nep-aanroeper: geen server,
// geen model.
//
// Draaien: tsx lib/terugtest/__terugtest_script_test.ts

import { basisToegestaan, leesArgumenten, voerScriptUit, kostenVooraf, type ScriptDeps } from "./script-kern";
import { tijdgrenzen } from "./tijdgrens";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const V = "2026-12-08";

console.log("basisToegestaan");
const gevallen: Array<[string, boolean]> = [
  ["http://localhost:3190", true], ["http://127.0.0.1:3000", true], ["https://ctrlppc.com", false], ["http://ctrlppc.com", false],
  ["http://localhost.evil.com", false], ["http://localhost:3190/pad", false], ["https://localhost:3190", false],
];
for (const [u, v] of gevallen) check(`${u} -> ${v ? "ja" : "nee"}`, basisToegestaan(u) === v);

function maakDeps(o: { geheim?: string; status?: number } = {}) {
  const log: string[] = [];
  const aanroepen: Array<{ url: string; opties: Parameters<ScriptDeps["aanroep"]>[1] }> = [];
  const geschreven: Record<string, string> = {};
  let nakijken = 0;
  const deps: ScriptDeps = {
    aanroep: async (url, opties) => {
      aanroepen.push({ url, opties });
      return {
        status: o.status ?? 200, ok: (o.status ?? 200) < 400,
        data: {
          versie: 1, klant: "gads-1", peildatum: "2026-03-02", cadans: "monthly", kanaal: "google_ads", jobId: "job-1",
          gestartOp: "x", klaarOp: "y", httpStatus: o.status ?? 200, grenzen: tijdgrenzen("2026-03-02"), maxEuro: null,
          kosten: { eur: 0.5, aanroepen: 10, schattingen: 0 }, meldingen: [], geweigerd: [], toegepast: {}, gelezen: {},
          opgevangen: [], analyse: {}, bestand: "/srv/terugtest-uitvoer/gads-1/2026-03-02_monthly_job-1.json",
        },
      };
    },
    schrijf: async (pad, inhoud) => { geschreven[pad] = inhoud; },
    nakijken: async () => { nakijken += 1; return "# nakijken"; },
    geheim: "geheim" in o ? o.geheim : "s",
    log: (r) => log.push(r),
  };
  return { deps, log, aanroepen, geschreven, nakijken: () => nakijken };
}
const opties = (argv: string[]) => {
  const { opties: o, fout } = leesArgumenten(argv, {}, V);
  if (!o) throw new Error(fout ?? "geen opties");
  return o;
};
const BASIS = ["--klant", "gads-1", "--peildatum", "2026-03-02", "--cadans", "monthly"];

async function main() {
  console.log("\nzonder --bevestig-kosten");
  {
    const d = maakDeps();
    const code = await voerScriptUit(opties(BASIS), d.deps);
    check("code 0, ALLEEN SCHATTING, 0 aanroepen", code === 0 && d.log.some((r) => r.includes("ALLEEN SCHATTING")) && d.aanroepen.length === 0);
    check("schatting en grenzen geprint", d.log.some((r) => r.includes("Kosten vooraf")) && d.log.some((r) => r.includes("maanden vóór 2026-03-01")) && d.log.some((r) => r.includes("monthly: februari 2026")));
    check("de ruime schatting ligt boven de schatting", kostenVooraf("monthly").ruim > kostenVooraf("monthly").schatting);
  }
  console.log("\n--max-euro onder de schatting");
  {
    const d = maakDeps();
    const code = await voerScriptUit(opties([...BASIS, "--bevestig-kosten", "--max-euro", "0.0001"]), d.deps);
    check("code 2, 0 aanroepen", code === 2 && d.aanroepen.length === 0);
  }
  console.log("\ngeen CRON_SECRET");
  {
    const d = maakDeps({ geheim: undefined });
    const code = await voerScriptUit(opties([...BASIS, "--bevestig-kosten"]), d.deps);
    check("code 2, 0 aanroepen", code === 2 && d.aanroepen.length === 0);
  }
  console.log("\nbasis niet op deze machine");
  {
    const d = maakDeps();
    const code = await voerScriptUit(opties([...BASIS, "--bevestig-kosten", "--basis", "https://ctrlppc.com"]), d.deps);
    check("code 2, 0 aanroepen", code === 2 && d.aanroepen.length === 0 && d.log.some((r) => r.includes("alleen tegen een server op deze machine")));
  }
  console.log("\nmet --bevestig-kosten en een 200");
  {
    const d = maakDeps();
    const code = await voerScriptUit(opties([...BASIS, "--bevestig-kosten", "--max-euro", "5"]), d.deps);
    const a = d.aanroepen[0];
    const body = a ? JSON.parse(a.opties.body) as Record<string, unknown> : {};
    check("1 aanroep naar <basis>/api/analysis/monthly", d.aanroepen.length === 1 && a.url === "http://localhost:3190/api/analysis/monthly");
    check("body met peildatum, google_ads en max_euro; geen job_id", body.peildatum === "2026-03-02" && body.channel === "google_ads" && body.client_id === "gads-1" && body.max_euro === 5 && !("job_id" in body));
    check("Bearer met het geheim", a?.opties.headers.Authorization === "Bearer s");
    check("lange time-out (geen fetch van 300 s)", (a?.opties.timeoutMs ?? 0) >= 15 * 60_000);
    const paden = Object.keys(d.geschreven);
    check(".md en _antwoord.json geschreven (niet het serverbestand overschreven)", paden.includes("terugtest-uitvoer/gads-1/2026-03-02_monthly_job-1.md") && paden.includes("terugtest-uitvoer/gads-1/2026-03-02_monthly_job-1_antwoord.json") && !paden.includes("terugtest-uitvoer/gads-1/2026-03-02_monthly_job-1.json"), JSON.stringify(paden));
    check("nakijken aangeroepen en geschreven", d.nakijken() === 1 && paden.includes("terugtest-uitvoer/gads-1/2026-03-02_nakijken_6w.md"));
    check("code 0, kosten geprint", code === 0 && d.log.some((r) => r.includes("Werkelijke kosten")));
  }
  {
    const d = maakDeps({ status: 409 });
    const code = await voerScriptUit(opties([...BASIS, "--bevestig-kosten", "--zonder-nakijken"]), d.deps);
    check("409: code 1, zonder nakijken", code === 1 && d.nakijken() === 0);
  }
  console.log("\nargumenten");
  const fout = (argv: string[]) => leesArgumenten(argv, {}, V).fout ?? "";
  check("--weken 3", /weken/.test(fout([...BASIS, "--weken", "3"])));
  check("--weken 9", /weken/.test(fout([...BASIS, "--weken", "9"])));
  check("--cadans daily", /cadans/.test(fout(["--klant", "gads-1", "--peildatum", "2026-03-02", "--cadans", "daily"])));
  check("peildatum ontbreekt", /peildatum/.test(fout(["--klant", "gads-1", "--cadans", "weekly"])));
  check("peildatum in de toekomst", /verleden/.test(fout(["--klant", "gads-1", "--peildatum", "2026-12-08", "--cadans", "weekly"])));
  check("klant met ../", /klant/.test(fout(["--klant", "../x", "--peildatum", "2026-03-02", "--cadans", "weekly"])));
  check("nakijken zonder cadans mag", leesArgumenten(["--nakijken", "--klant", "gads-1", "--peildatum", "2026-03-02"], {}, V).opties?.modus === "nakijken");
  // Een kostengrens die zonder melding wegvalt: --max-euro zonder waarde, of een verkeerd gespelde vlag.
  check("--max-euro zonder waarde vóór een andere vlag: fout", /max-euro mist een waarde/.test(fout([...BASIS, "--max-euro", "--bevestig-kosten"])), fout([...BASIS, "--max-euro", "--bevestig-kosten"]));
  check("--max-euro als laatste argument zonder waarde: fout", /max-euro mist een waarde/.test(fout([...BASIS, "--bevestig-kosten", "--max-euro"])), fout([...BASIS, "--bevestig-kosten", "--max-euro"]));
  check("--max-eur 2 (verkeerd gespeld): onbekende vlag", /onbekende vlag --max-eur\b/.test(fout([...BASIS, "--bevestig-kosten", "--max-eur", "2"])), fout([...BASIS, "--bevestig-kosten", "--max-eur", "2"]));
  check("--bevestig-kosen (typefout): onbekende vlag", /onbekende vlag/.test(fout([...BASIS, "--bevestig-kosen"])));
  check("los argument: fout", /onverwacht argument/.test(fout([...BASIS, "2"])));
  check("--max-euro 2: geldig, maxEuro 2", leesArgumenten([...BASIS, "--bevestig-kosten", "--max-euro", "2"], {}, V).opties?.maxEuro === 2);
  check("BASIS_URL uit de omgeving", leesArgumenten(BASIS, { BASIS_URL: "http://127.0.0.1:4000" }, V).opties?.basis === "http://127.0.0.1:4000");
  console.log("\nweekly met P op een woensdag");
  {
    const d = maakDeps();
    await voerScriptUit(opties(["--klant", "gads-1", "--peildatum", "2026-03-04", "--cadans", "weekly"]), d.deps);
    check("de maandag-waarschuwing", d.log.some((r) => r.includes("P is geen maandag")));
  }
  console.log("\nnakijkmodus");
  {
    const d = maakDeps();
    const code = await voerScriptUit(opties(["--nakijken", "--klant", "gads-1", "--peildatum", "2026-03-02", "--weken", "4"]), d.deps);
    check("code 0, geen aanroep, rapport geschreven", code === 0 && d.aanroepen.length === 0 && "terugtest-uitvoer/gads-1/2026-03-02_nakijken_4w.md" in d.geschreven);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
