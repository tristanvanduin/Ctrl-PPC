// Gedeelde accounts in de platformbrede tellingen: één account telt één keer (lib/benchmark/gedeeld.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/benchmark/__gedeeld_test.ts
//
// Waarom (besluit eigenaar 11 december 2026, docs/gedeelde-accounts.md): twee bureaus kunnen elk een eigen klant op
// hetzelfde advertentieaccount hebben. God View, de benchmarkdekking en de churn tellen over bureaus heen; zonder
// ontdubbeling telde zo'n account twee keer in de mediaan en als twee bureaus in de k-anonimiteitsdrempel. Per bureau
// tellen (Code Rood, kosten, quotum, macrotrends per bureau) blijft dubbel, bewust: elk bureau betaalt zijn klant.

import type { SupabaseClient } from "@supabase/supabase-js";
import { externeSleutel, kanaalSleutelsUit, ontdubbelPerKanaal, poolVoorBureau, teTellenKlanten } from "./gedeeld";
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
    const voorB = await fetchGodViewInvoerRijen(db, { voorBureauVanKlant: "gads-1111111111-b2b2b2b2" });
    check("voor de analyse van b2: zijn eigen exemplaar, niet dat van b1", voorB.some((x) => x.clientId === "gads-1111111111-b2b2b2b2") && !voorB.some((x) => x.clientId === "gads-1111111111") && voorB.length === 3);
    const zonderDelen = mock({ agencies: bureaus, accounts: accounts.map((a, i) => (i === 1 ? { ...a, external_id: "2222222222" } : a)), client_settings: instellingen, blended_account_monthly: maand });
    check("twee verschillende accounts: allebei", (await fetchGodViewInvoerRijen(zonderDelen)).length === 4);
  }

  console.log("\nper vragend BUREAU, niet per klant (review 11 december 2026)");
  {
    // A (opt-in) heeft account 111 sinds 2024, in niche x. B (opt-in) voegt 111 toe in b2b/n en heeft ook Y_B in b2b/n.
    // C en D zitten in b2b/n. De eerste versie koos per vragende KLANT: de PDF van B's 111 telde zijn eigen exemplaar
    // (n = 4 in b2b/n), die van Y_B het oudste, dat van A in niche x (n = 3). Het verschil vertelde B dat 111 elders stond.
    const MAAND = monthsAgo(1);
    const A = "a0000000", B = "b0000000", C = "c0000000", D = "d0000000";
    const bureaus = (bOptin: boolean) => [A, B, C, D].map((id) => ({ id, benchmark_optin_at: id === B && !bOptin ? null : "2026-07-01" }));
    const acc = (client_id: string, agency_id: string, external_id: string, created_at: string) => ({ client_id, agency_id, source: "google-ads", external_id, created_at });
    const metA = [
      acc("gads-111", A, "111", "2024-01-01"),
      acc("gads-111-b0000000", B, "111", "2026-12-11"),
      acc("gads-222-b0000000", B, "222", "2026-12-01"),
      acc("gads-333", C, "333", "2025-01-01"),
      acc("gads-444", D, "444", "2025-01-01"),
    ];
    const segment: Record<string, { bedrijfsmodel: string | null; niche: string | null }> = {
      "gads-111": { bedrijfsmodel: null, niche: "x" },
    };
    const wereld = (accounts: typeof metA, bOptin = true) => mock({
      agencies: bureaus(bOptin),
      accounts,
      client_settings: accounts.map((a) => ({ client_id: a.client_id, ...(segment[a.client_id] ?? { bedrijfsmodel: "b2b", niche: "n" }) })),
      blended_account_monthly: accounts.map((a, i) => ({ client_id: a.client_id, channel: "google_ads", month: MAAND, spend: 1000 + i * 100, conversions: 10 + i, conversion_value: 0 })),
    });
    const cel = async (db: SupabaseClient, voor: string) => {
      const r = await fetchGodViewInvoerRijen(db, { voorBureauVanKlant: voor });
      const c = bouwGodViewCellen(r, TEST_DREMPELS).find((x) => x.sleutel.channel === "google_ads" && x.sleutel.model === "b2b" && x.sleutel.niche === "n");
      return JSON.stringify({ telling: c?.telling ?? null, metrics: c?.metrics ?? null });
    };
    const zonderA = metA.filter((a) => a.client_id !== "gads-111");
    const eigenKlant = await cel(wereld(metA), "gads-111-b0000000");
    const andereKlant = await cel(wereld(metA), "gads-222-b0000000");
    const zonderAEigen = await cel(wereld(zonderA), "gads-111-b0000000");
    const zonderAAndere = await cel(wereld(zonderA), "gads-222-b0000000");
    check("G1 twee klanten van B in hetzelfde segment: dezelfde celtelling en mediaan", eigenKlant === andereKlant, `${eigenKlant} | ${andereKlant}`);
    check("G1 ... en gelijk aan de toestand zonder A", eigenKlant === zonderAEigen && andereKlant === zonderAAndere, `${eigenKlant} | ${zonderAEigen}`);
    // B doet niet mee: zijn exemplaar valt uit de pool. De kopie van A hoort er dan ook niet in te komen.
    const nietOptin = await fetchGodViewInvoerRijen(wereld(metA, false), { voorBureauVanKlant: "gads-222-b0000000" });
    check("G2 B doet niet mee: de kopie van A van zijn eigen account zit niet in zijn pool", !nietOptin.some((x) => x.clientId === "gads-111"), JSON.stringify(nietOptin.map((x) => x.clientId)));
    const nietOptinZonderA = await fetchGodViewInvoerRijen(wereld(zonderA, false), { voorBureauVanKlant: "gads-222-b0000000" });
    check("G2 ... en zijn pool is die zonder A", JSON.stringify(nietOptin.map((x) => x.clientId).sort()) === JSON.stringify(nietOptinZonderA.map((x) => x.clientId).sort()));
    // Voor een ander bureau (C) en zonder voorkeur (God View van het platform) telt het oudste exemplaar: dat van A.
    const voorC = await fetchGodViewInvoerRijen(wereld(metA), { voorBureauVanKlant: "gads-333" });
    check("G3 voor een derde bureau: het oudste exemplaar", voorC.some((x) => x.clientId === "gads-111") && !voorC.some((x) => x.clientId === "gads-111-b0000000"));
  }

  console.log("\npoolVoorBureau en de kanaalsleutels");
  {
    const s = kanaalSleutelsUit(
      [{ client_id: "k1", agency_id: "A", source: "google-ads", external_id: "1" }],
      { meta: [{ client_id: "k1", ad_account_id: "act_5", status: "active" }], microsoft: [{ client_id: "k2", account_id: "77", status: "active" }, { client_id: "k3", account_id: "88", status: "disabled" }] },
    );
    check("sleutels per kanaal, ook Microsoft", s.sleutelVan("k1", "google_ads") === "google|1" && s.sleutelVan("k1", "meta_ads") === "meta|5" && s.sleutelVan("k2", "microsoft_ads") === "microsoft|77");
    check("een uitgezette koppeling telt niet", s.sleutelVan("k3", "microsoft_ads") === null);
    check("alle sleutels van een klant", s.sleutelsVanKlant("k1").sort().join() === "google|1,meta|5");
    const rijen = [
      { clientId: "a1", agencyId: "A", channel: "google_ads" },
      { clientId: "b1", agencyId: "B", channel: "google_ads" },
      { clientId: "a2", agencyId: "A", channel: "google_ads" },
    ];
    const sl = (id: string) => (id === "a2" ? "google|2" : "google|1");
    check("een rij van een ander bureau op een eigen account valt weg, de rest blijft",
      poolVoorBureau(rijen, sl, "B", new Set(["google|1"])).map((r) => r.clientId).join() === "b1,a2");
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
