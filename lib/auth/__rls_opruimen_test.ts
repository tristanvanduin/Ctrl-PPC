// De poort rls-scheiding ruimt ook op als hij wordt gestopt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__rls_opruimen_test.ts
//
// Aanleiding (8 december 2026): de poort groeide met de proeven van de betaalschakelaars en paste
// onder belasting niet meer in zijn 60 s. `timeout` stuurde TERM, node stopte meteen en sloeg de
// finally over: drie proefgebruikers met een echte rol (viewer, performance_marketeer) bleven in de
// live database staan. Een eerste reparatie ruimde de gebruikers op maar liet de hoofdlus
// doorlopen, die na de delete nog proefrijen schreef (twee gesprekken, een groep, drie indelingen).
//
// Een onafhankelijke review vond daarna nog drie gaten: een schrijfactie die al onderweg was kon na
// de delete landen, de gebruikers stonden achteraan (een KILL onder belasting trof precies hen), en
// een netwerkfout op één gebruiker stopte de lus.
//
// Deel 1 en 3 houden de onderdelen vast. Deel 2 draait het ECHTE script, zonder netwerk: een nep-fetch
// (via --import, vóór het script laadt) speelt Supabase na, laat het aanmaken van de tweede
// proefgebruiker hangen nadat de "server" hem al aanmaakte, en dan komt TERM. Daarna moet elke
// proefgebruiker weg zijn, ook die waarvan het script het id nooit kreeg.

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}`); }
}

const script = readFileSync("scripts/check-rls-scheiding.mjs", "utf8");
const gates = readFileSync("scripts/gates.sh", "utf8");

// 1. Een gebruiker is bekend zodra hij bestaat, niet pas na de volgende regel van de aanroeper.
const maak = script.slice(script.indexOf("async function maakGebruiker"), script.indexOf("async function verwijderGebruiker"));
check("maakGebruiker houdt de nieuwe gebruiker zelf bij", /if \(id\) gebruikers\.push\(id\)/.test(maak));
check("gebruikers is gedeclareerd vóór maakGebruiker", script.indexOf("const gebruikers = [];") < script.indexOf("async function maakGebruiker"));

// 2. Op TERM en INT: stoppen met nieuw verkeer, laten landen, opruimen, niet-nul eindigen.
for (const sein of ["SIGTERM", "SIGINT"]) check(`handler voor ${sein}`, script.includes(`["${sein}",`));
check("de handler zet gestopt, breekt af en ruimt daarna op", /gestopt = true;\s*hoofdStop\.abort\([\s\S]{0,80}opruimen\(true\)\.finally\(\(\) => process\.exit\(code\)\)/.test(script));
check("na gestopt weigert fetch buiten het opruimen", /if \(gestopt && !opruim\) return Promise\.reject/.test(script));
check("elke opruimaanroep heeft een tijdslimiet", /opruim \? AbortSignal\.timeout\(OPRUIM_AANROEP_MS\) : hoofdStop\.signal/.test(script));
check("gebruikers vóór de proefrijen", /await ruimGebruikersOp\(\);\s*await ruimMerkOp\(\);/.test(script));
check("het signaalpad ruimt twee keer op", /if \(viaSignaal\) \{[\s\S]{0,250}await ruimGebruikersOp\(\);\s*await ruimMerkOp\(\);/.test(script));
check("ook proefadressen worden opgezocht", /select id from auth\.users where email in/.test(script));
const verwijder = script.slice(script.indexOf("async function verwijderGebruiker"), script.indexOf("/** Echt inloggen"));
check("een netwerkfout op de DELETE stopt de lus niet", /try \{\s*const r = await fetch\(`\$\{url\}\/auth\/v1\/admin\/users\/\$\{id\}`/.test(verwijder));
check("het opruimen draait in de opruimcontext", /opruimContext\.run\(true, async \(\) =>/.test(script));
check("opruimen draait maar één keer", /opruimBelofte \?\?=/.test(script));
check("de finally roept hetzelfde opruimen aan", /\} finally \{\n  await opruimen\(\);\n\}/.test(script));
check("de gebruikers worden in een lus geleegd", /while \(gebruikers\.length\) await verwijderGebruiker\(gebruikers\.shift\(\)\)/.test(script));
check("process.exit staat niet in de proef zelf (slaat de finally over)",
  !script.slice(script.indexOf("\ntry {\n"), script.indexOf("} finally {\n  await opruimen")).split("\n").filter((r) => !r.trim().startsWith("//")).some((r) => r.includes("process.exit(")));

// 3. De poort krijgt genoeg tijd, en na TERM genoeg tijd om op te ruimen (gemeten: ~29 s zonder belasting).
const rls = Number((gates.match(/RLS_TIMEOUT=\$\{RLS_TIMEOUT:-(\d+)\}/) || [])[1]);
const opruim = Number((gates.match(/OPRUIM_TIJD=\$\{OPRUIM_TIJD:-(\d+)\}/) || [])[1]);
check("rls-scheiding draait onder RLS_TIMEOUT", /stap rls-scheiding "\$RLS_TIMEOUT"/.test(gates));
check(`RLS_TIMEOUT ruim boven een volle run van ~60 s (${rls})`, rls >= 180);
check(`OPRUIM_TIJD ruim boven het gemeten opruimen (${opruim})`, opruim >= 60);
check("timeout gebruikt OPRUIM_TIJD als kill-after", /timeout --signal=TERM --kill-after="\$OPRUIM_TIJD"/.test(gates));
check("een harde stop (137) wordt gemeld", /\$code -eq 137/.test(gates));

// 2. Het echte script, met een nep-Supabase, gestopt terwijl een aanvraag hangt.
const NEP = String.raw`
import { appendFileSync } from "node:fs";
const log = (e) => appendFileSync(process.env.NEP_LOG, JSON.stringify(e) + "\n");
let gestopt = false;
process.on("SIGTERM", () => { gestopt = true; log({ soort: "SIGTERM" }); });
const opServer = new Map(); // email -> id: wat de "server" heeft aangemaakt en nog niet verwijderd
let teller = 0;
const antwoord = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (invoer, opties = {}) => {
  const adres = String(invoer), methode = opties.method ?? "GET";
  const body = opties.body ? JSON.parse(opties.body) : null;
  const e = { soort: "aanroep", methode, adres: adres.replace(/^https:\/\/[^/]+/, ""), query: body?.query?.replace(/\s+/g, " ").trim().slice(0, 120), naSignaal: gestopt };
  log(e);
  if (adres.endsWith("/auth/v1/admin/users") && methode === "POST") {
    const id = "u-" + (++teller);
    opServer.set(body.email, id);
    if (teller === 2) {
      // De server maakte hem aan, maar het antwoord komt niet: hangen tot afbreken.
      log({ soort: "hangt", id });
      // Een echte socket houdt node in leven; een kale belofte niet (dan eindigt node met 13).
      const levend = setInterval(() => {}, 1000);
      return new Promise((_, weiger) => opties.signal?.addEventListener("abort", () => { clearInterval(levend); log({ soort: "afgebroken", id }); weiger(opties.signal.reason); }));
    }
    return antwoord({ id });
  }
  const del = adres.match(/\/auth\/v1\/admin\/users\/(.+)$/);
  if (del && methode === "DELETE") {
    for (const [m, id] of opServer) if (id === del[1]) opServer.delete(m);
    log({ soort: "verwijderd", id: del[1] });
    return antwoord({});
  }
  const q = body?.query ?? "";
  if (/transaction_read_only/.test(q)) return antwoord([{ ro: "off" }]);
  if (/from agencies a/.test(q)) return antwoord([{ id: "b1", name: "A", accounts: 2 }, { id: "b2", name: "B", accounts: 2 }]);
  if (/as ander/.test(q)) return antwoord([{ bureau: "b1", klant: "k1", ander: "k2" }]);
  if (/to_regclass/.test(q)) return antwoord([{ er: true }]);
  if (/select id from auth\.users where email in/.test(q)) return antwoord([...opServer.values()].map((id) => ({ id })));
  if (/count\(\*\)/.test(q)) return antwoord([{ n: 0 }]);
  return antwoord([]);
};
`;

async function draaiMetNep(): Promise<{ code: number | null; gebeurtenissen: Array<Record<string, unknown>> }> {
  const map = mkdtempSync(join(tmpdir(), "rls-opruimen-"));
  try {
    const nep = join(map, "nep.mjs"), log = join(map, "log.jsonl");
    writeFileSync(nep, NEP);
    writeFileSync(log, "");
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      PATH: process.env.PATH, HOME: process.env.HOME, NEP_LOG: log, NODE_NO_WARNINGS: "1",
      NEXT_PUBLIC_SUPABASE_URL: "https://nep.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "nep-anon",
      SUPABASE_SERVICE_ROLE_KEY: "nep-svc", SUPABASE_ACCESS_TOKEN: "nep-token",
    };
    // cwd is de lege map: geen .env.local met echte sleutels.
    const kind: ChildProcess = spawn(process.execPath, ["--import", nep, resolve("scripts/check-rls-scheiding.mjs")], { cwd: map, env, stdio: "ignore" });
    const lees = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((r) => JSON.parse(r));
    const tot = Date.now() + 20_000;
    while (!lees().some((g) => g.soort === "hangt") && Date.now() < tot && kind.exitCode === null) await new Promise((r) => setTimeout(r, 50));
    kind.kill("SIGTERM");
    const code = await new Promise<number | null>((r) => {
      const t = setTimeout(() => { kind.kill("SIGKILL"); r(null); }, 30_000);
      kind.on("exit", (c: number | null) => { clearTimeout(t); r(c); });
    });
    return { code, gebeurtenissen: lees() };
  } finally {
    rmSync(map, { recursive: true, force: true });
  }
}

void (async () => {
  const { code, gebeurtenissen: g } = await draaiMetNep();
  const sig = g.findIndex((x) => x.soort === "SIGTERM");
  const na = sig < 0 ? [] : g.slice(sig + 1);
  const aanroepenNa = na.filter((x) => x.soort === "aanroep");
  check("de proef bereikte de hangende aanvraag", g.some((x) => x.soort === "hangt"));
  check("TERM kwam aan", sig >= 0);
  check(`eindigt met 143 (${code})`, code === 143);
  check("de hangende aanvraag is afgebroken", g.some((x) => x.soort === "afgebroken"));
  check("na TERM geen nieuwe proefgebruiker", !aanroepenNa.some((x) => x.methode === "POST" && String(x.adres).endsWith("/admin/users")));
  check("na TERM geen insert meer", !aanroepenNa.some((x) => /^insert/i.test(String(x.query ?? ""))));
  check("u-1 (id bekend) verwijderd", na.some((x) => x.soort === "verwijderd" && x.id === "u-1"));
  check("u-2 (id nooit ontvangen, wel aangemaakt) verwijderd via het proefadres", na.some((x) => x.soort === "verwijderd" && x.id === "u-2"));
  const eersteMerk = aanroepenNa.findIndex((x) => /delete from chat_sessions/.test(String(x.query ?? "")));
  const eersteGebruiker = na.findIndex((x) => x.soort === "verwijderd");
  check("gebruikers vóór de proefrijen", eersteGebruiker >= 0 && eersteMerk >= 0 && na.indexOf(aanroepenNa[eersteMerk]) > eersteGebruiker);
  check("proefrijen twee keer opgeruimd", aanroepenNa.filter((x) => /delete from dashboard_indelingen/.test(String(x.query ?? ""))).length === 2);

  console.log(`${passed} geslaagd, ${failed} gefaald`);
  if (failed) process.exit(1);
})();
