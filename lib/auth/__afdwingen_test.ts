// Staat de toegangscontrole aan? Deterministisch, geen IO behalve het lezen van de bron.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__afdwingen_test.ts
//
// De controle stond alleen aan bij precies "true", op vijf plekken los vergeleken; leeg of
// verkeerd getypt liet alles open (Supabase-onderzoek december 2026, punt A5). Deze test legt
// de omkering vast, en eist dat er geen losse vergelijking terugkomt: een zesde plek die de vlag
// zelf leest, zou de oude open stand stil terugbrengen.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afdwingStand, authAfgedwongen } from "./afdwingen";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const LOKAAL = {};
const VERCEL = { VERCEL: "1", VERCEL_ENV: "production" };

console.log("De vlag, lokaal en op Vercel");
{
  const gevallen: { naam: string; vlag: string | undefined; omgeving: Record<string, string>; aan: boolean; meldt: boolean }[] = [
    { naam: "niet gezet, lokaal", vlag: undefined, omgeving: LOKAAL, aan: true, meldt: false },
    { naam: "niet gezet, op Vercel", vlag: undefined, omgeving: VERCEL, aan: true, meldt: false },
    { naam: "leeg", vlag: "", omgeving: LOKAAL, aan: true, meldt: false },
    { naam: '"true"', vlag: "true", omgeving: LOKAAL, aan: true, meldt: false },
    { naam: '"true" op Vercel', vlag: "true", omgeving: VERCEL, aan: true, meldt: false },
    { naam: '"True"', vlag: "True", omgeving: LOKAAL, aan: true, meldt: true },
    { naam: '"1"', vlag: "1", omgeving: LOKAAL, aan: true, meldt: true },
    { naam: '"false" lokaal: de enige uitzondering', vlag: "false", omgeving: LOKAAL, aan: false, meldt: false },
    { naam: '"false" op Vercel: genegeerd', vlag: "false", omgeving: VERCEL, aan: true, meldt: true },
    { naam: '"false" met alleen VERCEL gezet', vlag: "false", omgeving: { VERCEL: "1" }, aan: true, meldt: true },
    { naam: '"false" met alleen VERCEL_ENV gezet (Preview)', vlag: "false", omgeving: { VERCEL_ENV: "preview" }, aan: true, meldt: true },
    { naam: '"  false " (spaties): geen uitzondering', vlag: "  false ", omgeving: LOKAAL, aan: true, meldt: true },
    { naam: '"False": geen uitzondering', vlag: "False", omgeving: LOKAAL, aan: true, meldt: true },
    { naam: '"0": geen uitzondering', vlag: "0", omgeving: LOKAAL, aan: true, meldt: true },
  ];
  for (const g of gevallen) {
    const stand = afdwingStand({ ...g.omgeving, O1_AUTH_ENFORCED: g.vlag });
    check(`${g.naam}: ${g.aan ? "afgedwongen" : "niet afgedwongen"}`, stand.afgedwongen === g.aan, JSON.stringify(stand));
    check(`${g.naam}: ${g.meldt ? "met" : "zonder"} waarschuwing`, (stand.waarschuwing !== null) === g.meldt, JSON.stringify(stand));
  }
  // Een lege VERCEL telt als niet op Vercel: zo staat hij in een lokaal .env-bestand dat hem leeg laat.
  check("VERCEL leeg telt als lokaal", afdwingStand({ O1_AUTH_ENFORCED: "false", VERCEL: "", VERCEL_ENV: "" }).afgedwongen === false);
}

console.log("\nDe omgeving van het proces, en één melding per proces");
{
  const bewaard = { ...process.env };
  const meldingen: string[] = [];
  const oudeWarn = console.warn;
  console.warn = (m: unknown) => { meldingen.push(String(m)); };
  try {
    delete process.env.VERCEL; delete process.env.VERCEL_ENV;
    delete process.env.O1_AUTH_ENFORCED;
    check("procesomgeving zonder vlag: aan", authAfgedwongen() === true);
    process.env.O1_AUTH_ENFORCED = "false";
    check("procesomgeving met false, lokaal: uit", authAfgedwongen() === false);
    process.env.VERCEL = "1";
    check("procesomgeving met false op Vercel: aan", authAfgedwongen() === true);
    authAfgedwongen(); authAfgedwongen();
    check("de waarschuwing komt één keer, niet bij elk verzoek", meldingen.length === 1, String(meldingen.length));
    check("de waarschuwing noemt Vercel", /Vercel/.test(meldingen[0] ?? ""), meldingen[0]);
    check("een meegegeven omgeving wint van het proces", authAfgedwongen({ O1_AUTH_ENFORCED: "false" }) === false);
  } finally {
    console.warn = oudeWarn;
    for (const k of Object.keys(process.env)) if (!(k in bewaard)) delete process.env[k];
    Object.assign(process.env, bewaard);
  }
}

console.log("\nGeen losse vergelijking meer met de vlag");
{
  const wortel = join(__dirname, "..", "..");
  const bestanden: string[] = [];
  const loop = (map: string): void => {
    for (const naam of readdirSync(map)) {
      if (naam === "node_modules" || naam.startsWith(".")) continue;
      const pad = join(map, naam);
      if (statSync(pad).isDirectory()) loop(pad);
      else if (/\.(ts|tsx|mjs|js)$/.test(naam) && !/(__.*_test|\.test)\.ts$/.test(naam)) bestanden.push(pad);
    }
  };
  for (const map of ["app", "lib", "components"]) loop(join(wortel, map));
  bestanden.push(join(wortel, "middleware.ts"));
  // Code die de vlag zelf leest, niet commentaar dat hem noemt.
  const leest = /process\.env(\.O1_AUTH_ENFORCED|\[\s*["']O1_AUTH_ENFORCED["']\s*\])/;
  const overtreders = bestanden
    .filter((p) => !p.endsWith(join("lib", "auth", "afdwingen.ts")))
    .filter((p) => leest.test(readFileSync(p, "utf8")))
    .map((p) => relative(wortel, p));
  check("alleen lib/auth/afdwingen.ts leest O1_AUTH_ENFORCED", overtreders.length === 0, overtreders.join(", "));

  const middleware = readFileSync(join(wortel, "middleware.ts"), "utf8");
  check("de middleware gebruikt de helper", /authAfgedwongen\(\)/.test(middleware));
  check("de middleware geeft een 503 bij ontbrekende Supabase-configuratie", /status:\s*503/.test(middleware));

  // .env.example is het startpunt voor elke nieuwe omgeving, ook buiten Vercel (VM, Docker). Zette
  // het voorbeeld de vlag aan, dan stond zo'n omgeving stil open: de klasse fout van punt A5.
  const voorbeeld = readFileSync(join(wortel, ".env.example"), "utf8");
  check(".env.example zet O1_AUTH_ENFORCED niet (alleen als commentaar)", !/^\s*O1_AUTH_ENFORCED\s*=/m.test(voorbeeld));

  // `vercel env pull` zet VERCEL_ENV="development": ook dat alleen telt als Vercel (fail-closed).
  check('"false" met alleen VERCEL_ENV="development" blijft aan', afdwingStand({ O1_AUTH_ENFORCED: "false", VERCEL_ENV: "development" }).afgedwongen === true);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
