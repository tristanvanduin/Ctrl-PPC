// Gedeelde accounts in de platformbrede tellingen: één account telt één keer (lib/benchmark/gedeeld.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/benchmark/__gedeeld_test.ts
//
// Waarom (besluit eigenaar 11 december 2026, docs/gedeelde-accounts.md): twee bureaus kunnen elk een eigen klant op
// hetzelfde advertentieaccount hebben. God View, de benchmarkdekking en de churn tellen over bureaus heen; zonder
// ontdubbeling telde zo'n account twee keer in de mediaan en als twee bureaus in de k-anonimiteitsdrempel. Per bureau
// tellen (Code Rood, kosten, quotum, macrotrends per bureau) blijft dubbel, bewust: elk bureau betaalt zijn klant.

import type { SupabaseClient } from "@supabase/supabase-js";
import { externeSleutel, ontdubbelPerKanaal, teTellenKlanten } from "./gedeeld";
import { fetchGodViewInvoerRijen } from "./god-view-data";
import { bouwGodViewCellen } from "./god-view";
import { TEST_DREMPELS } from "./cel";
import { monthsAgo } from "../reporting-date";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

function mock(tabellen: Record<string, Record<string, unknown>[]>): SupabaseClient {
  return {
    from(naam: string) {
      return {
        select() {
          let rows = tabellen[naam] ?? [];
          const b = {
            eq(col: string, val: unknown) { rows = rows.filter((r) => r[col] === val); return b; },
            then(res: (r: { data: unknown[]; error: null }) => void) { res({ data: rows, error: null }); },
          };
          return b;
        },
      };
    },
  } as unknown as SupabaseClient;
}

async function main() {
  console.log("de sleutels");
  check("Google: alleen cijfers", externeSleutel("google-ads", "123-456-7890") === "google|1234567890");
  check("Meta: met en zonder act_ hetzelfde", externeSleutel("meta", "act_99") === externeSleutel("meta", "99"));
  check("LinkedIn: urn of kaal hetzelfde", externeSleutel("linkedin", "urn:li:sponsoredAccount:5") === externeSleutel("linkedin", "5"));
  check("geen extern id: geen sleutel", externeSleutel("google", null) === null && externeSleutel("google", "  ") === null);

  console.log("\nwelk exemplaar telt");
  const klanten = [
    { clientId: "gads-1-bbbbbbbb", aangemaakt: "2026-12-11T10:00:00Z" },
    { clientId: "gads-1", aangemaakt: "2024-01-01T00:00:00Z" },
    { clientId: "gads-2", aangemaakt: "2025-01-01T00:00:00Z" },
  ];
  const sleutel = (id: string) => (id.startsWith("gads-1") ? "google|1" : "google|2");
  check("zonder voorkeur: het oudste exemplaar", [...teTellenKlanten(klanten, sleutel)].sort().join() === "gads-1,gads-2");
  check("deterministisch, ook in een andere volgorde", [...teTellenKlanten([...klanten].reverse(), sleutel)].sort().join() === "gads-1,gads-2");
  check("met voorKlant: zijn eigen exemplaar, nooit de kopie van een ander bureau", [...teTellenKlanten(klanten, sleutel, "gads-1-bbbbbbbb")].sort().join() === "gads-1-bbbbbbbb,gads-2");
  check("zonder aanmaakdatum: telt als laatste, dan op id", [...teTellenKlanten([{ clientId: "b", aangemaakt: null }, { clientId: "a", aangemaakt: null }], () => "x")].join() === "a");

  console.log("\nper kanaal: alleen het gedeelde kanaal valt weg");
  const rijen = [
    { clientId: "A1", channel: "google_ads" }, { clientId: "A1", channel: "meta_ads" },
    { clientId: "B1", channel: "google_ads" }, { clientId: "B1", channel: "meta_ads" },
  ];
  const k = (id: string, kanaal: string) => (kanaal === "google_ads" ? "google|1" : `meta|${id}`); // alleen Google gedeeld
  const uit = ontdubbelPerKanaal(rijen, k, new Map([["A1", "2024-01-01"], ["B1", "2026-12-11"]]));
  check("Google één keer (van A1), Meta van beide (niet gedeeld)", uit.map((r) => `${r.clientId}:${r.channel}`).sort().join() === "A1:google_ads,A1:meta_ads,B1:meta_ads", JSON.stringify(uit));

  console.log("\nGod View: een gedeeld account telt één keer, als één bureau");
  {
    const MAAND = monthsAgo(1);
    const bureaus = ["b1", "b2", "b3", "b4"].map((id) => ({ id, benchmark_optin_at: "2026-07-01" }));
    // Vier bureaus, b1 en b2 delen Google-account 1111111111. Zonder ontdubbeling: 4 accounts, 4 bureaus.
    const accounts = [
      { client_id: "gads-1111111111", agency_id: "b1", source: "google-ads", external_id: "1111111111", created_at: "2024-01-01" },
      { client_id: "gads-1111111111-b2b2b2b2", agency_id: "b2", source: "google-ads", external_id: "1111111111", created_at: "2026-12-11" },
      { client_id: "gads-3333333333", agency_id: "b3", source: "google-ads", external_id: "3333333333", created_at: "2025-01-01" },
      { client_id: "gads-4444444444", agency_id: "b4", source: "google-ads", external_id: "4444444444", created_at: "2025-01-01" },
    ];
    const instellingen = accounts.map((a) => ({ client_id: a.client_id, bedrijfsmodel: "b2b", niche: null }));
    const maand = accounts.map((a, i) => ({ client_id: a.client_id, channel: "google_ads", month: MAAND, spend: 1000, conversions: i === 1 ? 50 : 10, conversion_value: 0 }));
    const db = mock({ agencies: bureaus, accounts, client_settings: instellingen, blended_account_monthly: maand });
    const r = await fetchGodViewInvoerRijen(db);
    check("drie rijen, niet vier", r.length === 3, JSON.stringify(r.map((x) => x.clientId)));
    check("het oudste exemplaar (b1) telt, de kopie van b2 niet", r.some((x) => x.clientId === "gads-1111111111") && !r.some((x) => x.agencyId === "b2"));
    const cel = bouwGodViewCellen(r, TEST_DREMPELS).find((c) => c.sleutel.channel === "google_ads" && c.sleutel.model === "b2b" && !c.sleutel.niche);
    check("de cel telt 3 accounts en 3 bureaus", cel?.telling.accounts === 3 && cel?.telling.bureaus === 3, JSON.stringify(cel?.telling));
    const voorB = await fetchGodViewInvoerRijen(db, { voorKlant: "gads-1111111111-b2b2b2b2" });
    check("voor de analyse van b2: zijn eigen exemplaar, niet dat van b1", voorB.some((x) => x.clientId === "gads-1111111111-b2b2b2b2") && !voorB.some((x) => x.clientId === "gads-1111111111") && voorB.length === 3);
    const zonderDelen = mock({ agencies: bureaus, accounts: accounts.map((a, i) => (i === 1 ? { ...a, external_id: "2222222222" } : a)), client_settings: instellingen, blended_account_monthly: maand });
    check("twee verschillende accounts: allebei", (await fetchGodViewInvoerRijen(zonderDelen)).length === 4);
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
