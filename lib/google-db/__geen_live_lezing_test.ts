// Broncheck: geen pagina, route of onderdeel voor gebruikers leest nog live bij Google Ads buiten een vaste lijst.
// Draaien: tsx lib/google-db/__geen_live_lezing_test.ts
//
// Waarom (10 december 2026). Het dashboard las bij elke paginaweergave live bij Google (client-data 17 operaties,
// de meldingenbel 2 per account voor alle klanten, Vandaag en Portfolio hetzelfde). Met Explorer-toegang zijn er
// 2.880 operaties per dag voor het hele platform; de nachtsync gebruikt er ~1.450, en de rest ging op aan
// paginaweergaven. De gebruiker zag daarna de ruwe 429. Nu leest alles uit de database (lib/google-db/), en deze
// test faalt zodra een bestand in app/, components/ of lib/ weer een LIVE getter uit lib/api/google-ads.ts importeert
// (of zelf naar googleads.googleapis.com gaat) zonder in TOEGESTAAN te staan, met een reden.
//
// Welke namen live zijn, leest de test uit lib/api/google-ads.ts zelf: elke geëxporteerde functie die get..., list...
// heet of in EXTRA_LIVE staat (die doen een verzoek), behalve wat in NIET_LIVE staat (pure hulpjes). Een nieuwe getter
// valt er dus vanzelf onder.
//
// Daarnaast: geen Google-route geeft nog een ruwe foutmelding door (`error.message` in het antwoord), en het
// dashboard toont geen "Fout bij ophalen data" met de tekst eronder.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const WORTEL = join(__dirname, "..", "..");

/** Plekken die live mogen lezen, elk met de reden. Deze lijst hoort niet te groeien zonder besluit. */
export const TOEGESTAAN: Record<string, string> = {
  "lib/sync/": "de syncs vullen de database (nachtsync, eerste sync, historie-inhaal): de enige plek waar dat hoort",
  "app/api/sync/": "de syncroutes (cron en de handmatige knop met zijn eigen dagplafond)",
  "app/api/cron/": "de geplande ontdekking (eigen budget, MAX_ONTDEK_OPERATIES_PER_NACHT)",
  "lib/tenancy/google-accountkeuze.ts": "koppelen, MCC kiezen, accounts toevoegen: opstelling met een knoprem",
  "lib/tenancy/google-automatisch.ts": "de automatische ontdekking na koppelen en 's nachts: eigen budget",
  "lib/tenancy/google-accountlijst.ts": "Verbinding testen: 1 operatie, onder het dagplafond (metLivePlafond)",
  "lib/tenancy/google-lijst-plafond.ts": "de accountlijsten van Instellingen bij openen, onder het dagplafond",
  "lib/google-db/live-uitzondering.ts": "de vier audit-instellingen zonder tabel, onder het dagplafond, eens per klant per dag",
  "lib/analysis/maand-v3/zoektermen-vorig-jaar.ts": "de maandanalyse: zoektermen van dezelfde maand vorig jaar (niet bewaard, besluit eigenaar 11 december 2026), 1 operatie onder het dagplafond, alleen in het geheugen",
  "lib/api/google-ads.ts": "de getters zelf",
};

/** Exports van google-ads.ts die get... heten maar geen verzoek doen. */
const NIET_LIVE = new Set(["getAccessToken"]);
/** Exports die een verzoek doen zonder get/list in de naam. */
const EXTRA_LIVE = ["toegankelijkeKlanten", "accountsOnderManager", "hierarchieOnderManager", "klantGegevens", "kostenLaatsteDagen", "peilShoppingView", "bladerWijzigingen", "queryGoogleAds"];

export function liveNamen(bron: string): Set<string> {
  const namen = new Set<string>(EXTRA_LIVE);
  for (const m of bron.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)) {
    if (/^(get|list)[A-Z]/.test(m[1]) && !NIET_LIVE.has(m[1])) namen.add(m[1]);
  }
  return namen;
}

/** De live namen die een bron (niet als type) importeert uit lib/api/google-ads. */
export function liveImports(bron: string, live: Set<string>): string[] {
  const gevonden: string[] = [];
  const pad = String.raw`["'](?:@\/lib\/api\/google-ads|(?:\.\.\/)+api\/google-ads|\.\/google-ads|(?:\.\.\/)+lib\/api\/google-ads)["']`;
  for (const m of bron.matchAll(new RegExp(String.raw`import\s+(type\s+)?\{([^}]*)\}\s+from\s+${pad}`, "g"))) {
    if (m[1]) continue; // import type { ... }: alleen typen
    for (const deel of m[2].split(",")) {
      const t = deel.trim();
      if (!t || t.startsWith("type ")) continue;
      const naam = t.split(/\s+as\s+/)[0].trim();
      if (live.has(naam)) gevonden.push(naam);
    }
  }
  // Een dynamische import (await import("@/lib/api/google-ads")) met een live naam erna.
  for (const m of bron.matchAll(new RegExp(String.raw`import\(\s*${pad}\s*\)`, "g"))) {
    const na = bron.slice(Math.max(0, (m.index ?? 0) - 200), (m.index ?? 0) + 400);
    for (const n of live) if (new RegExp(String.raw`\b${n}\b`).test(na)) gevonden.push(n);
  }
  return gevonden;
}

function bestanden(dir: string, uit: string[] = []): string[] {
  for (const naam of readdirSync(dir)) {
    if (naam === "node_modules" || naam.startsWith(".")) continue;
    const p = join(dir, naam);
    if (statSync(p).isDirectory()) bestanden(p, uit);
    else if (/\.(ts|tsx)$/.test(naam) && !/(^|\/)__[^/]*\.ts$/.test(p) && !naam.startsWith("__")) uit.push(p);
  }
  return uit;
}

const toegestaan = (rel: string) => Object.keys(TOEGESTAAN).some((k) => (k.endsWith("/") ? rel.startsWith(k) : rel === k));

function main() {
  const bron = readFileSync(join(WORTEL, "lib/api/google-ads.ts"), "utf8");
  const live = liveNamen(bron);

  console.log("1. De detector zelf (positief en tegenvoorbeeld)");
  check("de live namen komen uit google-ads.ts (getAccountMetricsByMonth, listAccessibleCustomers)", live.has("getAccountMetricsByMonth") && live.has("listAccessibleCustomers") && !live.has("getAccessToken"));
  check("een runtime-import van een getter wordt gezien", liveImports(`import { getAccountMetricsByMonth } from "@/lib/api/google-ads";`, live).length === 1);
  check("ook relatief en met andere namen ernaast", liveImports(`import {\n  detectBucketLabel,\n  getChangeHistory,\n} from "../api/google-ads";`, live).join() === "getChangeHistory");
  check("een type-import niet", liveImports(`import type { getAccountMetricsByMonth, GoogleAdsMetrics } from "@/lib/api/google-ads";`, live).length === 0);
  check("een inline type niet", liveImports(`import { type GoogleAdsCredentials, detectPurposeFromApi } from "@/lib/api/google-ads";`, live).length === 0);
  check("een dynamische import met een getter wel", liveImports(`const { getConversionActions } = await import("@/lib/api/google-ads");`, live).length === 1);

  console.log("2. Geen live getter buiten de toegestane plekken");
  const alle = [...bestanden(join(WORTEL, "app")), ...bestanden(join(WORTEL, "components")), ...bestanden(join(WORTEL, "lib"))];
  const overtreders: string[] = [];
  const rechtstreeks: string[] = [];
  for (const p of alle) {
    const rel = relative(WORTEL, p).split("\\").join("/");
    const tekst = readFileSync(p, "utf8");
    if (!toegestaan(rel)) {
      const imp = liveImports(tekst, live);
      if (imp.length > 0) overtreders.push(`${rel}: ${imp.join(", ")}`);
    }
    if (rel !== "lib/api/google-ads.ts" && /googleads\.googleapis\.com/.test(tekst)) rechtstreeks.push(rel);
  }
  check("geen bestand buiten TOEGESTAAN importeert een live getter", overtreders.length === 0, `\n    ${overtreders.join("\n    ")}`);
  check("niemand anders dan google-ads.ts praat rechtstreeks met googleads.googleapis.com", rechtstreeks.length === 0, rechtstreeks.join(", "));
  check("elke uitzondering heeft een reden", Object.values(TOEGESTAAN).every((r) => r.trim().length > 10));

  console.log("3. De plekken van de inventaris lezen uit de database");
  const lees = (rel: string) => readFileSync(join(WORTEL, rel), "utf8");
  for (const rel of ["app/api/google-ads/client-data/route.ts", "app/api/google-ads/overview/route.ts", "app/api/google-ads/route.ts", "app/api/analysis/search-terms/route.ts", "lib/analysis/helpers.ts", "lib/second-opinion/evaluator.ts"]) {
    check(`${rel}: geen live getter`, liveImports(lees(rel), live).length === 0, liveImports(lees(rel), live).join(", "));
  }
  check("client-data leest via de databasebouwer", /leesGoogleDbRijen\(/.test(lees("app/api/google-ads/client-data/route.ts")) && /bouwGoogleClientData\(/.test(lees("app/api/google-ads/client-data/route.ts")));
  check("overview leest ads_account_monthly", /from\("ads_account_monthly"\)/.test(lees("app/api/google-ads/overview/route.ts")));
  check("de dode acties van /api/google-ads zijn weg", !/account-monthly|account-weekly|conversion-actions/.test(lees("app/api/google-ads/route.ts").replace(/\/\/.*$/gm, "")));
  check("fetchClientContext leest ads_conversion_actions", /leesConversieactiesUitDb\(/.test(lees("lib/analysis/helpers.ts")));
  check("de Second Opinion heeft geen live terugval meer", !/loadFromGoogleAds/.test(lees("lib/second-opinion/evaluator.ts")));

  console.log("4. Geen ruwe foutmelding naar de gebruiker");
  for (const rel of ["app/api/google-ads/client-data/route.ts", "app/api/google-ads/overview/route.ts", "app/api/google-ads/route.ts"]) {
    check(`${rel}: geen error.message in een antwoord`, !/(error|err|e)\s+instanceof\s+Error\s*\?\s*(error|err|e)\.message/.test(lees(rel)), rel);
  }
  const zoek = lees("app/api/analysis/search-terms/route.ts");
  check("search-terms: de laatste vangnet-catch is de rustige fout", /rustigFoutAntwoord\("search-terms", err\)/.test(zoek));
  const dashboard = lees("components/dashboard/client-dashboard.tsx");
  check("het dashboard toont geen 'Fout bij ophalen data' meer", !dashboard.includes("Fout bij ophalen data"));
  check("de bel maakt geen melding 'Fout bij ophalen data'", !lees("components/layout/top-bar.tsx").includes("Fout bij ophalen data"));
  check("de hook zet de rustige zin, niet de tekst van de route", /error: RUSTIGE_MELDING/.test(lees("lib/use-client-data.ts")) && !/error: apiData\.error/.test(lees("lib/use-client-data.ts")));
  const componenten = bestanden(join(WORTEL, "components")).map((p) => [relative(WORTEL, p), readFileSync(p, "utf8")] as const);
  const metGoogleTekst = componenten.filter(([, t]) => /Google Ads API error/.test(t)).map(([r]) => r);
  check("geen component met de tekst 'Google Ads API error'", metGoogleTekst.length === 0, metGoogleTekst.join(", "));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main();
