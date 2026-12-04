// Bewaakt dat er precies één Meta API-versie in de codebase staat.
// Draaien: node scripts/run-tests.mjs (of het tsx-binary rechtstreeks op dit bestand)
//
// Aanleiding: lib/api/meta-ads.ts stond op v21.0 terwijl lib/meta/sync.ts al op v25.0 zat. Meta
// zette per 9 juni 2026 alles onder v24.0 uit, dus het koppelscherm praatte tegen een versie die
// niet meer bestond terwijl de sync in orde was. Twee constanten die uit de pas lopen merkt
// niemand op — tot een klant geen account meer kan koppelen.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { META_API_VERSION, META_GRAPH_BASE, META_OAUTH_DIALOG_URL } from "./api-version";
import { fieldsFor } from "./sync";
import { OAUTH_PROVIDERS } from "@/lib/tenancy/oauth-providers";
import { exchangeMetaAuthCode, haalMetaGebruikerId } from "@/lib/api/meta-oauth";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

console.log("De constante zelf");
check("versie heeft de vorm vNN.N", /^v\d+\.\d+$/.test(META_API_VERSION), META_API_VERSION);
check("basis-URL is erop gebouwd", META_GRAPH_BASE === `https://graph.facebook.com/${META_API_VERSION}`);

// Meta zet oude Marketing API-versies hard uit; sinds 9 juni 2026 is v24.0 de oudste die werkt.
const major = Number(META_API_VERSION.slice(1).split(".")[0]);
check("versie is minstens v24 (de oudste die Meta nog ondersteunt)", major >= 24, META_API_VERSION);

console.log("\nGeen tweede versie elders in de codebase");
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", "scripts"].includes(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e)) out.push(p);
  }
  return out;
}

const DETECTOR = {
  url: /facebook\.com\/v\d+/,
  losseString: /["'`]v\d+\.\d+["'`]/,
  constante: /(API_VERSION|GRAPH_VERSION)\s*=\s*["'`]v\d+\.\d+["'`]/,
};

const files = [...walk("lib"), ...walk("app"), ...walk("components")];
const offenders: string[] = [];
for (const f of files) {
  if (f.endsWith("lib/meta/api-version.ts") || f.endsWith(__filename.split("/").pop()!)) continue;
  const src = readFileSync(f, "utf8");
  // Een broncontrole, en dat is hier de juiste vorm: de fout is een TWEEDE bron, en die is aan
  // geen enkele uitkomst van de eerste te zien. De eerdere versie zocht alleen naar
  // graph.facebook.com/vNN.N en naar constanten die op API_VERSION eindigen, en zag daardoor
  // zowel `const GRAPH_VERSION = "v21.0"` in lib/api/meta-oauth.ts als
  // "https://www.facebook.com/v21.0/dialog/oauth" in lib/tenancy/oauth-providers.ts niet: de
  // hele koppelflow stond op een uitgezette versie terwijl deze test groen was.
  //
  // Nu: elke facebook.com-URL met een versie in het pad (graph of www, met of zonder punt), een
  // losse "vNN.N"-string in een bestand dat met Meta praat, en elke eigen versieconstante daar.
  if (DETECTOR.url.test(src)) offenders.push(`${f} (versie in een facebook.com-URL)`);
  if (/facebook\.com/.test(src) && DETECTOR.losseString.test(src)) offenders.push(`${f} (losse versiestring)`);
  if (DETECTOR.constante.test(src) && /facebook|meta/i.test(src)) offenders.push(`${f} (eigen versieconstante)`);
}
check("niemand pint zijn eigen Meta-versie", offenders.length === 0, offenders.join("; "));

// De detector zelf: de twee vormen die hij eerder miste, moeten hem nu laten afgaan. Anders zegt
// "niemand pint" hierboven niets (zie AGENTS.md over controles die iets anders toetsen dan ze
// beweren).
check("de detector vangt een losse consent-URL",
  DETECTOR.url.test(`authorizeUrl: "https://www.facebook.com/v21.0/dialog/oauth"`));
check("de detector vangt een eigen GRAPH_VERSION", DETECTOR.constante.test(`const GRAPH_VERSION = "v21.0";`));
check("de detector vangt een graph-URL met versie", DETECTOR.url.test("https://graph.facebook.com/v19.0/me"));

console.log("\nDe koppelflow gebruikt dezelfde versie");
check("consent-URL draagt de gedeelde versie",
  OAUTH_PROVIDERS.meta.authorizeUrl === META_OAUTH_DIALOG_URL
  && META_OAUTH_DIALOG_URL === `https://www.facebook.com/${META_API_VERSION}/dialog/oauth`,
  OAUTH_PROVIDERS.meta.authorizeUrl);


console.log("\nBereik en frequentie bij uur-uitsplitsing");
// Meta geeft reach en frequency terug als 0 zodra er per uur wordt uitgesplitst, zonder fout.
// Die nul leest de verzadigingsdetector als "niemand bereikt" — het tegenovergestelde van wat er
// speelt. Niet opvragen levert null op, en dat is eerlijk.
check("normaal worden ze wel gevraagd", fieldsFor().includes("reach") && fieldsFor().includes("frequency"));
check("bij uur-uitsplitsing niet", (() => {
  const f = fieldsFor("hourly_stats_aggregated_by_advertiser_time_zone");
  return !f.split(",").includes("reach") && !f.split(",").includes("frequency");
})(), fieldsFor("hourly_stats_aggregated_by_advertiser_time_zone"));
check("andere uitsplitsingen raken ze niet", fieldsFor("publisher_platform").includes("reach"));
check("de rest van de velden blijft staan", fieldsFor("hourly_stats_aggregated_by_advertiser_time_zone").includes("impressions"));

async function tokenwissel() {
  // De tokenwissel en de /me-lezing gaan naar Meta; hier vangt een nep-fetch de URL's af. Zonder
  // de fix gingen de tokenwissels naar graph.facebook.com/v21.0.
  const echteFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    urls.push(url);
    const body = url.includes("/me?") ? { id: "1234567890" } : { access_token: "tok", expires_in: 3600 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await exchangeMetaAuthCode("app", "geheim", "code", "https://voorbeeld.test/terug");
    const id = await haalMetaGebruikerId("tok");
    check("de tokenwissel doet twee aanroepen (kort- en langlevend)",
      urls.filter((u) => u.includes("/oauth/access_token")).length === 2, urls.join(" | "));
    check("elke Meta-aanroep van de koppelflow gaat naar de gedeelde basis-URL",
      urls.length === 3 && urls.every((u) => u.startsWith(`${META_GRAPH_BASE}/`)), urls.join(" | "));
    check("het user id komt terug", id === "1234567890", String(id));
  } finally {
    globalThis.fetch = echteFetch;
  }
}

tokenwissel().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
