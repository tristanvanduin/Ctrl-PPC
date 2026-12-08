// T9 (docs/terugtest.md): geen live aanroepen naar Google in een terugtest. Het OAuth-token, de Ads
// API, GA4 en de conversie-acties in fetchClientContext; met de Google-omgevingsvariabelen gezet, dus
// zonder de vangnetten ZOU er een aanroep uitgaan. En buiten de context gewoon wel (regressie).
//
// Draaien: tsx lib/terugtest/__terugtest_live_test.ts

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { maakNepFetch } from "./__nep_postgrest";
import { metTerugtest, nieuweTerugtest } from "./context";
import { TerugtestLiveAanroepFout } from "./actief";
import { exchangeRefreshToken } from "../api/google-oauth";
import { getCampaignMetadata, listAccessibleCustomers } from "../api/google-ads";
import { fetchGa4Dataset } from "../ga4/data-access";
import { fetchClientContext } from "../analysis/helpers";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

process.env.GOOGLE_ADS_CLIENT_ID = "cid";
process.env.GOOGLE_ADS_CLIENT_SECRET = "geheim";
process.env.GOOGLE_ADS_REFRESH_TOKEN = "rt";
process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "dev";

const K = "gads-1234567890";
const nep = maakNepFetch({
  supabaseUrl: "http://nep-supabase.test",
  rijen: {
    client_settings: [{
      client_id: K,
      kpi_targets: { cpaTarget: 20 },
      conversion_actions: [{ id: "1", name: "Aankoop", category: "primary", activeInAds: true, includedInDashboard: true }],
      ga4_config: { propertyId: "123", enabled: true },
    }],
    accounts: [{ client_id: K, agency_id: "b", external_id: "1234567890", bron: "google-ads", naam: "K" }],
  },
});
// Alles wat niet de nep-database is, gaat naar `overig` (en krijgt 599): daar tellen we Google.
const tokenNep = async (invoer: string | URL | Request, init?: RequestInit) => {
  const url = typeof invoer === "string" ? invoer : invoer instanceof URL ? invoer.toString() : invoer.url;
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    nep.overig.push(`POST ${url}`);
    return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return nep.fetch(invoer, init);
};
globalThis.fetch = tokenNep as typeof fetch;
const db = createClient("http://nep-supabase.test", "x", { global: { fetch: tokenNep as typeof fetch }, auth: { persistSession: false } }) as SupabaseClient;
const google = () => nep.overig.filter((r) => /googleapis\.com|merchantapi|analyticsdata/.test(r));

async function main() {
  const ctx = nieuweTerugtest({ peildatum: "2026-03-02", cadans: "monthly", clientId: K, jobId: "j" });
  const cred = { clientId: "cid", clientSecret: "geheim", refreshToken: "rt", developerToken: "dev" } as Parameters<typeof getCampaignMetadata>[0];

  await metTerugtest(ctx, async () => {
    let fout: unknown = null;
    try { await exchangeRefreshToken("cid", "geheim", "rt"); } catch (e) { fout = e; }
    check("exchangeRefreshToken gooit TerugtestLiveAanroepFout", fout instanceof TerugtestLiveAanroepFout, String(fout));
    fout = null;
    try { await getCampaignMetadata(cred, "1234567890"); } catch (e) { fout = e; }
    check("getCampaignMetadata (searchStream) gooit", fout instanceof TerugtestLiveAanroepFout, String(fout));
    fout = null;
    try { await listAccessibleCustomers(cred); } catch (e) { fout = e; }
    check("listAccessibleCustomers gooit", fout instanceof TerugtestLiveAanroepFout, String(fout));

    const ga4 = await fetchGa4Dataset(K, { supabase: db as never });
    check("fetchGa4Dataset: absent met de melding", ga4.availability === "absent" && ga4.limitations.some((l) => /terugtest/.test(l)), JSON.stringify(ga4.limitations));

    const cc = await fetchClientContext(db, K);
    check("fetchClientContext: opgeslagen conversie-actie", /Aankoop/.test(cc.goalsSection) || cc.goalsConfig?.primaryConversionAction === "Aankoop", JSON.stringify(cc.goalsConfig));
  });
  check("geweigerd staat in de context", ctx.geweigerd.some((g) => /OAuth/.test(g)), JSON.stringify(ctx.geweigerd));
  check("meldingen: GA4 en conversie-acties", ctx.meldingen.some((m) => /GA4/.test(m)) && ctx.meldingen.some((m) => /Conversie-acties/.test(m)), JSON.stringify(ctx.meldingen));
  check("0 aanroepen naar Google (oauth2, googleads, merchant, analyticsdata)", google().length === 0, JSON.stringify(google()));

  // Regressie: buiten de context gaat het token gewoon op.
  const tok = await exchangeRefreshToken("cid2", "geheim", "rt2");
  check("buiten de context: 1 aanroep naar het tokenadres", tok === "tok" && google().filter((r) => r.includes("oauth2.googleapis.com/token")).length === 1, JSON.stringify(google()));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
