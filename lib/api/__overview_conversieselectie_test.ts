// Het portfolio-overzicht (app/api/google-ads/overview/route.ts) telt dezelfde conversies als het
// klantdashboard. Geen netwerk: fetch is vervangen, Google Ads en Supabase worden nagebootst.
// Draaien: tsx lib/api/__overview_conversieselectie_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De client-data-route leest bij elk verzoek client_settings.conversion_actions en vraagt Google
// alleen de aangevinkte acties. Het overzicht vroeg alles. Een account met "Aankoop" (100 per
// maand, aangevinkt) en "Nieuwsbrief" (80 per maand, niet aangevinkt) stond in het portfolio op
// 540 conversies over januari-maart en op het dashboard op 300 -- dezelfde klant, dezelfde
// periode, twee getallen.

// Een module en geen los script: de route komt pas binnen (dynamisch) nadat fetch en de omgeving
// hieronder vervangen zijn, en zonder import of export deelt dit bestand voor tsc zijn
// bovenste namen met elk ander los testscript.
import { nepBureauSupabase, nieuweBureauStaat } from "./__nep_bureau_supabase";

delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
process.env.GOOGLE_ADS_CLIENT_ID = "c";
process.env.GOOGLE_ADS_CLIENT_SECRET = "s";
// Geen GOOGLE_ADS_REFRESH_TOKEN: sinds 8 december 2026 leest de route met de koppeling van het
// bureau van de klant (lib/tenancy/credentials.ts). Beide klanten horen bij bureau A.
delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
delete process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID;
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.invalid";
process.env.SUPABASE_URL = "http://sb.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
// De route filtert de klantnummers op de scope van de gebruiker (lib/auth/klanttoegang.ts); deze
// test gaat over de conversieselectie en draait zonder sessie, dus zonder afdwinging.
process.env.O1_AUTH_ENFORCED = "false";
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// SINDS 10 DECEMBER 2026 leest de overview uit ads_account_monthly, niet live: de sync schrijft die tabel met
// DEZELFDE selectie (client_settings.conversion_actions) als waarmee het dashboard leest (lib/sync/orchestrator.ts,
// convActionIds in getAccountMetricsByMonth). De selectie zit dus in de rijen; de route leest client_settings niet
// meer en vraagt Google niets. Account 123 heeft een selectie (de sync schreef 100 per maand, alleen "Aankoop"),
// account 456 niet (180 per maand, alles).
let tabelFout = false;
const googleVragen: string[] = [];
const supabaseVragen: string[] = [];
const bureau = nieuweBureauStaat({
  accounts: { "gads-123": "A", "gads-456": "A" },
  koppelingen: { A: { status: "actief", token: "rt-A" } },
});
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const rij = (client_id: string, month: string, conversions: number) => ({
  client_id, month, impressions: 1000, clicks: 100, cost: "1000", conversions: String(conversions), conversions_value: "10000",
  ctr: 0.1, avg_cpc: 10, cost_per_conversion: 1000 / conversions, conversion_rate: conversions / 100,
});
const RIJEN = ["2025-01-01", "2025-02-01", "2025-03-01", "2026-01-01", "2026-02-01", "2026-03-01"].flatMap((m) => [rij("gads-123", m, 100), rij("gads-456", m, 180)]);

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("googleads.googleapis.com") || url.includes("oauth2")) { googleVragen.push(url); return json([]); }
  if (url.startsWith("http://sb.invalid")) {
    const nep = await nepBureauSupabase(bureau, url, init);
    if (nep) return nep;
    supabaseVragen.push(decodeURIComponent(url));
    if (url.includes("/rest/v1/ads_account_monthly")) {
      if (tabelFout) return json({ message: "verbinding weg", code: "XX000" }, 500);
      return json(RIJEN);
    }
    return json([]);
  }
  return json([]);
}) as typeof fetch;

async function main() {
  const { NextRequest } = await import("next/server");
  const { RUSTIGE_MELDING } = await import("../google-db/rustige-fout");
  const overview = await import("../../app/api/google-ads/overview/route");
  const vraag = () => new NextRequest("http://x/api/google-ads/overview?clientIds=gads-123,gads-456&start=2026-01&end=2026-03");

  console.log("De conversieselectie in het portfolio-overzicht (uit de database)");
  const r = await overview.GET(vraag());
  const body = await r.json() as { accounts: { customerId: string; ytd?: { conversions: number; cpa: number }; yoy?: { convChange: number | null }; error?: string }[] };
  const a = (id: string) => body.accounts.find((x) => x.customerId === id);
  check("met selectie: januari-maart 300 conversies, zoals het dashboard (de sync schreef de selectie)", a("123")?.ytd?.conversions === 300, JSON.stringify(a("123")));
  check("met selectie: de CPA uit die 300 (3.000 / 300 = 10)", a("123")?.ytd?.cpa === 10, String(a("123")?.ytd?.cpa));
  check("zonder selectie: alle 540", a("456")?.ytd?.conversions === 540, JSON.stringify(a("456")));
  check("jaar-op-jaar gepaard over dezelfde maanden: 0%", a("123")?.yoy?.convChange === 0, JSON.stringify(a("123")?.yoy));
  check("geen enkel verzoek naar Google (ook geen tokenwissel)", googleVragen.length === 0, googleVragen.join(" | "));
  check("de route leest client_settings niet meer (de selectie zit in de rijen)", !supabaseVragen.some((u) => u.includes("client_settings")), supabaseVragen.join(" | "));
  const tabel = supabaseVragen.filter((u) => u.includes("ads_account_monthly"));
  check("één lezing van ads_account_monthly voor alle accounts", tabel.length === 1 && /client_id=in\.\(.*gads-123.*gads-456.*\)/.test(tabel[0] ?? ""), tabel.join(" | "));

  // Een leesfout is geen "nullen": een rustige fout (de cijfers van de vorige keer blijven in beeld, portfolio-scoreboard).
  tabelFout = true;
  const fout = await overview.GET(vraag());
  const foutBody = await fout.json() as { error?: string; accounts?: unknown };
  check("een leesfout op ads_account_monthly: 500 met de rustige zin, geen nullen", fout.status === 500 && foutBody.error === RUSTIGE_MELDING && !foutBody.accounts, `${fout.status} ${JSON.stringify(foutBody)}`);
  tabelFout = false;

  // Zonder koppeling van het bureau: dezelfde cijfers (de database), en nog steeds niets naar Google.
  bureau.koppelingen = {};
  process.env.GOOGLE_ADS_REFRESH_TOKEN = "rt-PLATFORM";
  const zonderKoppeling = await overview.GET(vraag());
  const zk = await zonderKoppeling.json() as typeof body;
  check("zonder koppeling: dezelfde opgeslagen cijfers, geen Google-verzoek", googleVragen.length === 0 && zk.accounts.find((x) => x.customerId === "123")?.ytd?.conversions === 300, JSON.stringify(zk));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
