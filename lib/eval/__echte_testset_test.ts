// De echte testset (lib/eval/echte-testset.ts): precies drie accounts om te ontwikkelen en drie als
// eindtoets, geen dubbele, alleen client_id's, van de eindtoets niets dan id en rol, en de eindtoets
// gescheiden van alles wat afstemt: geen fixtures, geen proefbank, geen replay, en het id staat
// nergens anders in de code.
//
// Geen database, geen model. Draaien: tsx --tsconfig ./tsconfig.json lib/eval/__echte_testset_test.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ECHTE_TESTSET, EINDTOETS_IDS, ONTWIKKEL_IDS, isEindtoetsKlantId } from "./echte-testset";
import { magVastleggen } from "./vastlegging";
import { kiesFixtures } from "./proefbank";
import { isDemoKlantId, isToetsKlantId } from "../demo/projectie-opruimen";
import { isDemoClientId } from "../demo/demo-mode";

let passed = 0, failed = 0;
const check = (naam: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${naam}`); }
  else { failed++; console.log(`  FAIL  ${naam}  ${detail}`); }
};

console.log("1. De samenstelling");
{
  check("precies 3 om te ontwikkelen", ONTWIKKEL_IDS.length === 3, JSON.stringify(ONTWIKKEL_IDS));
  check("precies 3 als eindtoets", EINDTOETS_IDS.length === 3, JSON.stringify(EINDTOETS_IDS));
  check("samen 6, en elke rol is ontwikkelen of eindtoets",
    ECHTE_TESTSET.length === 6 && ECHTE_TESTSET.every((a) => a.rol === "ontwikkelen" || a.rol === "eindtoets"));
  const ids = ECHTE_TESTSET.map((a) => a.clientId);
  check("geen dubbele client_id's", new Set(ids).size === ids.length, JSON.stringify(ids));
  const nummers = ids.map((i) => i.replace(/^gads-/, ""));
  check("ook geen dubbel klantnummer (zonder voorvoegsel)", new Set(nummers).size === nummers.length);
  check("elk id is een echt Google Ads-account: gads- plus tien cijfers", ids.every((i) => /^gads-\d{10}$/.test(i)), JSON.stringify(ids));
  check("geen demo-, geo-kloon- of toets-account", ids.every((i) => !isDemoKlantId(i) && !isDemoClientId(i) && !isToetsKlantId(i)));
  check("elk ontwikkelaccount heeft een profiel en een reden van betekenis",
    ECHTE_TESTSET.every((a) => a.rol !== "ontwikkelen" || (a.profiel.trim().length >= 80 && a.reden.trim().length >= 80)));
  check("ontwikkelen: alleen client_id, rol, profiel en reden (geen naamveld)",
    ECHTE_TESTSET.filter((a) => a.rol === "ontwikkelen").every((a) => Object.keys(a).sort().join(",") === "clientId,profiel,reden,rol"));
  // Een profiel of reden van een eindtoets-account is de verwachte uitkomst ("toetst of de analyse
  // ..."); in de repo leest iedereen die mee bij het afstemmen.
  check("eindtoets: alleen client_id en rol, geen profiel of reden",
    ECHTE_TESTSET.filter((a) => a.rol === "eindtoets").every((a) => Object.keys(a).sort().join(",") === "clientId,rol"));
  const bron = readFileSync("lib/eval/echte-testset.ts", "utf8");
  const eindRegels = bron.split("\n").filter((r) => EINDTOETS_IDS.some((i) => r.includes(i.slice(5))));
  check("in de bron staat een eindtoets-id alleen op een regel met id en rol",
    eindRegels.length === EINDTOETS_IDS.length && eindRegels.every((r) => /^\s*\{ clientId: "gads-\d{10}", rol: "eindtoets" \},\s*$/.test(r)), eindRegels.join(" | "));
}

console.log("\n2. isEindtoetsKlantId");
{
  check("herkent elk eindtoets-id, ook als kaal klantnummer", EINDTOETS_IDS.every((i) => isEindtoetsKlantId(i) && isEindtoetsKlantId(i.slice(5)) && isEindtoetsKlantId(` ${i} `)));
  // Gedeelde accounts (11 december 2026): een eigen klant van een ander bureau op hetzelfde account heet
  // gads-<nummer>-<sleutel>. Dat is hetzelfde account, dus ook eindtoets: anders glipt een kopie door de afscherming.
  check("herkent ook een klant van een ander bureau op een eindtoets-account (gads-<nummer>-<sleutel>)",
    EINDTOETS_IDS.every((i) => isEindtoetsKlantId(`${i}-bbbbbbbb`) && isEindtoetsKlantId(`${i}-0123456789ab`)) && !isEindtoetsKlantId(`${ONTWIKKEL_IDS[0]}-bbbbbbbb`));
  check("geen ontwikkelaccount, geen demo, geen toets, geen leeg id",
    ONTWIKKEL_IDS.every((i) => !isEindtoetsKlantId(i)) && !isEindtoetsKlantId("demo-greentech") && !isEindtoetsKlantId("toets-01") && !isEindtoetsKlantId(""));
}

console.log("\n3. De eindtoets doet niet mee aan afstemmen");
{
  check("vastleggen (fixtures voor de proefbank) weigert elk eindtoets-account", EINDTOETS_IDS.every((i) => !magVastleggen(i) && !magVastleggen(i.slice(5))));
  const p = { kind: "step", systemPrompt: "s", userMessage: "u", stepName: "x", sopType: "monthly", jsonMode: true };
  const eind = kiesFixtures([
    { fixture_set: `${EINDTOETS_IDS[0]}:job-1`, step: 1, payload: p },
    { fixture_set: "vrije-naam", step: 1, payload: { ...p, clientId: EINDTOETS_IDS[1] } },
    { fixture_set: `${EINDTOETS_IDS[2].slice(5)}:job-3`, step: 1, payload: p },
  ]);
  check("de proefbank speelt een eindtoets-set nooit af (op naam, kaal klantnummer of op klant)",
    eind.fixtures.length === 0 && eind.afgewezen.length === 3 && eind.afgewezen.every((a) => a.includes("eindtoets")), JSON.stringify(eind.afgewezen));
  const ontw = kiesFixtures([{ fixture_set: `${ONTWIKKEL_IDS[0]}:job-1`, step: 1, payload: p }]);
  check("een ontwikkelaccount wordt niet om de eindtoets afgewezen", ontw.afgewezen.every((a) => !a.includes("eindtoets")), JSON.stringify(ontw.afgewezen));
  const replay = readFileSync("app/api/eval/replay/route.ts", "utf8");
  check("de replay-route weigert een eindtoets-set", /isEindtoetsKlantId\(fixtureSet\.split\(":"\)\[0\]\)/.test(replay));
}

console.log("\n4. De eindtoets-ids staan nergens anders in de code");
{
  // Een eindtoets-id in een prompt, een voorbeeld, een verwachting, een scenario of een fixture is
  // afstemdata: dan is het geen eindtoets meer. Alleen de testset zelf en deze test mogen het noemen.
  // Gezocht wordt op het klantnummer, kaal en met streepjes (123-456-7890), want zo staat het ook in
  // de Google Ads-interface.
  const TOEGESTAAN = new Set(["lib/eval/echte-testset.ts", "lib/eval/__echte_testset_test.ts"]);
  const WORTELS = ["app", "lib", "components", "scripts"];
  const EXT = /\.(ts|tsx|mjs|cjs|js|json|sql|sh|md|txt|csv)$/;
  const bestanden: string[] = [];
  const loop = (d: string) => {
    for (const e of readdirSync(d)) {
      if (e === "node_modules" || e.startsWith(".")) continue;
      const pad = join(d, e);
      if (statSync(pad).isDirectory()) loop(pad);
      else if (EXT.test(e)) bestanden.push(pad);
    }
  };
  for (const w of WORTELS) loop(w);
  const patronen = EINDTOETS_IDS.map((i) => {
    const n = i.slice(5);
    return { id: i, re: new RegExp(`${n}|${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`) };
  });
  const treffers: string[] = [];
  for (const f of bestanden) {
    if (TOEGESTAAN.has(f)) continue;
    const t = readFileSync(f, "utf8");
    for (const { id, re } of patronen) if (re.test(t)) treffers.push(`${f} (${id})`);
  }
  check(`geen eindtoets-id in ${WORTELS.join("/, ")}/ buiten de testset zelf (${bestanden.length} bestanden doorzocht)`,
    bestanden.length > 500 && treffers.length === 0, treffers.join(", "));
  // De zoektocht moet ook echt iets vinden als het er staat.
  // Elk id een keer kaal en een keer met streepjes: elk patroon moet beide vinden.
  const kaal = (i: string) => `const x = "${i}";`;
  const streep = (i: string) => `// zie ${i.slice(5, 8)}-${i.slice(8, 11)}-${i.slice(11)} in de interface`;
  check("zelftest: het patroon vindt elk id met en zonder streepjes",
    patronen.every(({ id, re }) => re.test(kaal(id)) && re.test(streep(id))) && !patronen.some(({ re }) => re.test(kaal(ONTWIKKEL_IDS[0]))));
  const evalSet = readFileSync("lib/eval/demo-scenarios.ts", "utf8");
  check("de evaluatieset (demo-scenario's) kent geen echt testaccount", ECHTE_TESTSET.every((a) => !evalSet.includes(a.clientId.slice(5))));
}

console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
if (failed > 0) process.exit(1);
