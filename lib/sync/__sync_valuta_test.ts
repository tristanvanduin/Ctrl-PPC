// De sync haalt de valuta van het account op en bewaart hem per klant. Geen netwerk (nep-fetch), geen
// database (FakeSupabase). Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__sync_valuta_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Op 8 december 2026 draaide de eerste maandanalyse op Meubelvoorbeeld.com (gads-9990001234), een
// Amerikaans account in USD. Elk bedrag stond in euro. De jury: "De sync slaat geen valuta op",
// en "google-ads.ts r.344/389 valt terug op EUR". Hier draait de echte syncClient tegen een Google
// die USD teruggeeft, en daarna leest leesKlantValuta wat de analyses, de audit en de PDF's lezen.

import { FakeSupabase } from "../decision/__fake_supabase";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  ok  ${label}`); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const vragen: string[] = [];
/** Wat Google als valuta geeft: per test te zetten. undefined = het veld ontbreekt. */
let googleValuta: string | undefined = "USD";
let klantZonderValuta = false;

// Alleen de accountmaanden geven rijen terug (spend en conversies van november 2026 uit de run).
function antwoord(vraag: string): unknown {
  if (/FROM customer_client/.test(vraag)) {
    return [{ results: [{ customerClient: { id: "9990001234", descriptiveName: "Meubelvoorbeeld.com", timeZone: "America/New_York", ...(klantZonderValuta ? {} : { currencyCode: "USD" }) } }] }];
  }
  if (!/FROM customer\b/.test(vraag) || !/segments\.month/.test(vraag) || /segments\.device|segments\.conversion_action/.test(vraag)) return [];
  const customer = /customer\.currency_code/.test(vraag) && googleValuta !== undefined ? { customer: { currencyCode: googleValuta } } : {};
  return [{ results: [{
    ...customer,
    segments: { month: "2026-11-01" },
    metrics: { impressions: 100000, clicks: 5000, costMicros: 28_758_100_000, conversions: 80.59, conversionsValue: 3860.86, ctr: 0.05, averageCpc: 5_750_000 },
  }] }];
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("oauth2") || url.includes("/token")) return json({ access_token: "a", expires_in: 3600 });
  if (!url.includes("googleAds:searchStream")) return json([]);
  const vraag = String(JSON.parse(String(init?.body ?? "{}")).query ?? "").replace(/\s+/g, " ").trim();
  vragen.push(vraag);
  return json(antwoord(vraag));
}) as typeof fetch;

const CREDS = { developerToken: "t", clientId: "c", clientSecret: "s", refreshToken: "r" };

async function sync(sb: FakeSupabase, clientId: string) {
  const { syncClient } = await import("./orchestrator");
  return syncClient({
    supabase: sb as never, credentials: CREDS, clientId, customerId: "9990001234",
    syncType: "manual", startDate: "2026-11-01", endDate: "2026-11-30",
  });
}

async function main() {
  const { leesKlantValuta, leesBekendeKlantValuta, bewaarKlantValuta, valutaDoorConstructie } = await import("../tenancy/klant-valuta");

  console.log("1. De maandvraag vraagt customer.currency_code mee (geen extra Google-aanroep)");
  {
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ client_id: "gads-9990001234", name: "Meubelvoorbeeld.com", source: "google-ads", external_id: "9990001234", agency_id: null }]);
    check("voor de sync: valuta onbekend (leesBekendeKlantValuta null)", (await leesBekendeKlantValuta(sb as never, "gads-9990001234")) === null);
    // Onbekend is het gedrag van vóór migratie 126: euro, gelijk aan main. Met null verloren alle
    // bestaande klanten hun tekens, benchmarks en de bedragcontrole van de cijferpoort.
    check("en voor weergave de terugval EUR, gelijk aan main", (await leesKlantValuta(sb as never, "gads-9990001234")) === "EUR");
    vragen.length = 0;
    const res = await sync(sb, "gads-9990001234");
    const maandVragen = vragen.filter((q) => /FROM customer\b/.test(q) && /segments\.month/.test(q) && !/segments\.device/.test(q));
    check("de accountmaandvraag vraagt de valuta mee", maandVragen.length >= 1 && maandVragen.every((q) => q.includes("customer.currency_code")), maandVragen.join(" | "));
    check("geen aparte valutavraag: elke vraag met currency_code is een maandvraag met metrics",
      vragen.filter((q) => q.includes("currency_code")).every((q) => /metrics\./.test(q)));
    check("de sync zelf slaagde voor de accountmaanden", res.datasetResults.find((d) => d.name === "ads_account_monthly")?.success === true, JSON.stringify(res.datasetResults.find((d) => d.name === "ads_account_monthly")));
    const rij = (sb.tables.accounts ?? []).find((r) => r.client_id === "gads-9990001234");
    check("accounts.currency = USD na de sync", rij?.currency === "USD", JSON.stringify(rij));
    check("leesKlantValuta geeft USD", (await leesKlantValuta(sb as never, "gads-9990001234")) === "USD");
  }

  console.log("2. Met een conversieselectie: de basisvraag draagt de valuta ook");
  {
    const sb = new FakeSupabase();
    sb.seed("client_settings", [{ client_id: "gads-9990001234", conversion_actions: [{ id: "1", name: "Purchase", includedInDashboard: true }], checkout_action_map: null }]);
    sb.seed("accounts", [{ client_id: "gads-9990001234", name: "Meubelvoorbeeld.com", source: "google-ads", external_id: "9990001234", agency_id: null }]);
    vragen.length = 0;
    await sync(sb, "gads-9990001234");
    const basis = vragen.filter((q) => /FROM customer\b/.test(q) && /segments\.month/.test(q) && !/segments\.conversion_action/.test(q) && !/segments\.device/.test(q));
    check("de basisvraag (kosten, klikken) vraagt de valuta mee", basis.length === 1 && basis[0].includes("customer.currency_code"), basis.join(" | "));
    check("accounts.currency = USD", (sb.tables.accounts ?? [])[0]?.currency === "USD", JSON.stringify(sb.tables.accounts));
  }

  console.log("3. Google geeft geen valuta: niets bewaard, en geen EUR verzonnen");
  {
    googleValuta = undefined;
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ client_id: "gads-9990001234", name: "Meubelvoorbeeld.com", source: "google-ads", external_id: "9990001234", agency_id: null }]);
    await sync(sb, "gads-9990001234");
    const rij = (sb.tables.accounts ?? [])[0];
    check("geen currency-veld geschreven", !("currency" in (rij ?? {})), JSON.stringify(rij));
    check("de valuta blijft onbekend", (await leesBekendeKlantValuta(sb as never, "gads-9990001234")) === null);
    googleValuta = "USD";
  }

  console.log("4. listAccessibleCustomers valt niet meer terug op EUR (google-ads.ts r.344/389)");
  {
    const { listAccessibleCustomers } = await import("../api/google-ads");
    klantZonderValuta = true;
    const lijst = await listAccessibleCustomers({ ...CREDS, managerCustomerId: "1112223333" });
    check("zonder valuta van Google: null, niet EUR", lijst.length === 1 && lijst[0].currencyCode === null, JSON.stringify(lijst));
    klantZonderValuta = false;
    const lijst2 = await listAccessibleCustomers({ ...CREDS, managerCustomerId: "1112223333" });
    check("met valuta: USD", lijst2[0]?.currencyCode === "USD", JSON.stringify(lijst2));
  }

  console.log("5. Demo en toetsset: EUR door constructie (de seeds schrijven euro's)");
  check("demo-greentech", valutaDoorConstructie("demo-greentech") === "EUR");
  check("geo-kloon demo-gra", valutaDoorConstructie("demo-gra") === "EUR");
  check("toets-03", valutaDoorConstructie("toets-03") === "EUR");
  check("een echte klant niet", valutaDoorConstructie("gads-9990001234") === null);
  check("demo zonder accounts-rij: EUR", (await leesKlantValuta(new FakeSupabase() as never, "demo-greentech")) === "EUR");

  console.log("6. Zonder migratie 126: bewaren faalt netjes, lezen valt terug op het oude gedrag");
  {
    // Een database waar accounts.currency niet bestaat: PostgREST geeft PGRST204 op de update, en
    // select("*") geeft de rijen zonder de kolom.
    const zonderKolom = {
      from: () => ({
        update: () => ({ eq: () => ({ eq: async () => ({ error: { code: "PGRST204", message: "Could not find the 'currency' column of 'accounts' in the schema cache" } }) }) }),
        select: () => ({ eq: async () => ({ data: [{ client_id: "gads-9990001234", source: "google-ads" }], error: null }) }),
      }),
    };
    let gooide = false;
    let ok = true;
    try { ok = await bewaarKlantValuta(zonderKolom as never, "gads-9990001234", "USD"); } catch { gooide = true; }
    check("bewaren gooit niet (de sync loopt door)", !gooide);
    check("bewaren meldt niet-gelukt", ok === false);
    check("lezen: onbekend", (await leesBekendeKlantValuta(zonderKolom as never, "gads-9990001234")) === null);
    check("en voor weergave EUR, zoals op main (geen regressie voor de 29 euroklanten)", (await leesKlantValuta(zonderKolom as never, "gads-9990001234")) === "EUR");
    const kapot = { from: () => { throw new Error("geen database"); } };
    check("een database die gooit: de constructie", (await leesBekendeKlantValuta(kapot as never, "demo-greentech")) === "EUR" && (await leesBekendeKlantValuta(kapot as never, "gads-1")) === null);
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
