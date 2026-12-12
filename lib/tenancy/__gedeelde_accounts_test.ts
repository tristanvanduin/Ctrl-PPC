// Gedeelde accounts: twee bureaus op één Google-account, elk een eigen klant (besluit eigenaar 11 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/tenancy/__gedeelde_accounts_test.ts
//
// Het besluit, letterlijk: "als het account in je mcc zit mag je de google data ophalen, maar je mag niet de inzichten
// die ctrl ppc heeft voor dat specifieke account bij bureau a zien." "Mag B weten dat het gedeeld is? Nee zeker niet."
// "Elk bureau betaalt voor zijn eigen klanten." "nooit verplaatsen". Uitleg: docs/gedeelde-accounts.md.
//
// Wat hier vastligt (de rest staat in __google_accountkeuze_test.ts T-K2/T-K14/T-L4, __google_automatisch_test.ts
// T-AO1/T-AO1b, lib/benchmark/__gedeeld_test.ts en lib/kanaal-koppelen/__kanalen_route_test.ts):
//   G1  bureau A heeft klant gads-<X> (van vóór de bouw); bureau B voegt X toe en krijgt een eigen klant-id; de rij
//       van A is ongewijzigd en voor A verandert niets (al_gekoppeld, geen schrijfactie);
//   G2  geen lezing met het klant-id van B geeft iets van A: het dashboard (leesGoogleDbRijen), het logboek
//       (analyses, voorstellen, hypothesen, notities, Code Rood, syncruns), de klantfeiten; en de klantenlijst en de
//       scope van een gebruiker van B noemen de klant van A niet;
//   G3  de sync: beide klanten zijn synckandidaat, elk met het token van zijn EIGEN bureau;
//   G4  het klant-id: deterministisch, per bureau anders, en herkend door de tekstfilters.
// Geen netwerk: een nep-Supabase die eq/in op elke kolom toepast en de rest negeert.

import { canAccessClient } from "../auth/roles";
import { leesGoogleDbRijen } from "../google-db/client-data-uit-db";
import { leesLogboek } from "../overzicht/logboek-lezer";
import { leesKlantfeiten } from "../memory/klantfeiten";
import { klantenlijstVoor, synckandidaten } from "./klanten";
import { googleToegangVoorKlant } from "./credentials";
import { verwerkAccountKeuzes } from "./google-accountkeuze";
import { googleKlantIdVoorNieuweKlant, isGoogleKlantId } from "./google-klant-id";
import { geheimNaam } from "./koppelingen";
import { nepDb } from "./__nep_db_google";
import { klantTekst } from "../analysis/maand-v3/format";
import { maakCheck } from "../sync/__nep_api";

const { check, uitslag } = maakCheck();

process.env.GOOGLE_ADS_CLIENT_ID = "client-id";
process.env.GOOGLE_ADS_CLIENT_SECRET = "client-secret";
process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "dev";
delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
delete process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID;

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const X = "1234567890";
const KLANT_A = `gads-${X}`; // een klant van vóór 11 december 2026: houdt zijn id
const KLANT_B = googleKlantIdVoorNieuweKlant(B, X);

// ── Een nep-Supabase voor de lezers: eq en in op elke kolom, de rest (gte, order, limit, or, ...) laat alles door ──
type Rij = Record<string, unknown>;
function lezersDb(tabellen: Record<string, Rij[]>) {
  const vragen: string[] = [];
  const db = {
    from(tabel: string) {
      let rijen = (tabellen[tabel] ?? []).map((r) => ({ ...r }));
      const k: Record<string, unknown> = {};
      const door = () => k;
      Object.assign(k, {
        select: door, order: door, limit: door, range: door, gte: door, lte: door, gt: door, lt: door, or: door, not: door,
        neq: door, ilike: door, is: door, filter: door, match: door,
        eq(kol: string, v: unknown) { vragen.push(`${tabel}.${kol}=${String(v)}`); rijen = rijen.filter((r) => r[kol] === v); return k; },
        in(kol: string, w: unknown[]) { rijen = rijen.filter((r) => w.includes(r[kol])); return k; },
        maybeSingle: async () => ({ data: rijen[0] ?? null, error: null }),
        single: async () => ({ data: rijen[0] ?? null, error: null }),
        then<T>(res: (v: { data: unknown; error: null; count: number }) => T) { return Promise.resolve(res({ data: rijen, error: null, count: rijen.length })); },
      });
      return k;
    },
  };
  return { db, vragen };
}

/** Een rij met in elke tekstkolom die de lezers gebruiken het merk van zijn bureau. */
function rij(clientId: string, merk: string, extra: Rij = {}): Rij {
  const t = `${merk}-tekst`;
  return {
    id: `${merk}-${Math.random().toString(36).slice(2, 8)}`, client_id: clientId, job_id: `${merk}-job`, job_type: "monthly", status: "completed",
    channel: "google_ads", period_start: "2026-11-01", period_end: "2026-11-30", completed_at: "2026-12-10T08:00:00Z",
    updated_at: "2026-12-10T08:00:00Z", created_at: "2026-12-10T08:00:00Z", gedetecteerd_op: "2026-12-10T08:00:00Z",
    licht: "rood", redenen: [t], titel: t, title: t, content: t, tekst: t, note: t, hypothesis: t, hypothese: t, summary: t,
    recommendation: t, description: t, waarde: t, sleutel: t, soort: "opmerking", bron: "handmatig", zekerheid: "zeker",
    geldig_vanaf: "2026-01-01", geldig_tot: null, month: "2026-11-01", campaign_name: t, campaign_id: `${merk}-c`,
    cost: 1, clicks: 1, impressions: 1, conversions: 1, conversions_value: 1, error_message: t, triggered_by: "cron",
    last_successful_sync_at: "2026-12-10T08:00:00Z", started_at: "2026-12-10T08:00:00Z", finished_at: "2026-12-10T08:10:00Z",
    ...extra,
  };
}

async function main() {
  console.log("G1 bureau B voegt een account toe dat bij A staat: een eigen klant, A ongemoeid");
  {
    const rijA = { agency_id: A, client_id: KLANT_A, name: "Klant van A", source: "google-ads", external_id: X, sops_enabled: true };
    const db = nepDb({ accounts: [rijA] });
    const lijst = { credentials: async () => ({ ok: true as const, credentials: { clientId: "c", clientSecret: "s", refreshToken: "r", developerToken: "d" }, mcc: "9999999990" }),
      onderManager: async () => [{ customerId: X, naam: "Google-naam", valuta: "EUR", tijdzone: "Europe/Amsterdam", status: "ENABLED", isManager: false, isTestaccount: false }] };
    const rB = await verwerkAccountKeuzes(db as never, { agencyId: B, scope: "all" }, [{ customerId: X, actie: "nieuw" }], lijst as never);
    check("G1 B krijgt een eigen klant met een eigen klant-id", rB.ok && rB.resultaten[0].uitkomst === "toegevoegd" && rB.resultaten[0].clientId === KLANT_B && KLANT_B !== KLANT_A, JSON.stringify(rB));
    check("G1 de rij van A is ongewijzigd (id, bureau, naam, sops)", JSON.stringify(db.tabellen.accounts.find((r) => r.client_id === KLANT_A)) === JSON.stringify(rijA));
    check("G1 geen schrijfactie raakt de klant of het bureau van A", !db.schrijf.some((s) => s.payload.client_id === KLANT_A || s.payload.agency_id === A || s.filters.some(([, , v]) => v === A || v === KLANT_A)));
    const voor = db.schrijf.length;
    const rA = await verwerkAccountKeuzes(db as never, { agencyId: A, scope: "all" }, [{ customerId: X, actie: "nieuw" }], lijst as never);
    check("G1 voor A verandert niets: al_gekoppeld aan zijn eigen gads-<id>, geen schrijfactie", rA.ok && rA.resultaten[0].uitkomst === "al_gekoppeld" && rA.resultaten[0].clientId === KLANT_A && db.schrijf.length === voor, JSON.stringify(rA));
  }

  console.log("\nG2 geen lezing met het klant-id van B geeft iets van A");
  {
    const tabellen: Record<string, Rij[]> = {};
    const zet = (tabel: string, extraA: Rij = {}, extraB: Rij = {}) => { tabellen[tabel] = [rij(KLANT_A, "GEHEIM-A", extraA), rij(KLANT_B, "VAN-B", extraB)]; };
    for (const t of ["ads_account_monthly", "ads_account_weekly", "ads_account_daily", "ads_campaign_monthly", "ads_campaign_daily", "ads_search_terms_monthly",
      "ads_keyword_inventaris", "ads_change_history", "ads_conversion_actions", "ads_campaign_impression_share", "google_ads_ad_meta", "client_sync_status",
      "code_rood_meldingen", "generation_jobs", "sop_recommendations", "sprint_hypotheses", "client_notes", "klantfeiten", "sync_runs",
      "meta_sync_runs", "linkedin_sync_runs", "microsoft_sync_runs", "client_files", "sop_analysis_output", "sop_insights", "sop_tasks"]) zet(t);
    const { db, vragen } = lezersDb(tabellen);
    const dashboard = await leesGoogleDbRijen(db as never, KLANT_B);
    check("G2 dashboard (leesGoogleDbRijen): niets van A", !JSON.stringify(dashboard).includes("GEHEIM-A"));
    check("G2 ... en wel de eigen rijen van B (de nep geeft data terug)", JSON.stringify(dashboard).includes("VAN-B"));
    const logboek = await leesLogboek(db as never, KLANT_B, { meld: () => {} });
    check("G2 logboek (analyses, voorstellen, hypothesen, notities, Code Rood, syncruns): niets van A", !JSON.stringify(logboek).includes("GEHEIM-A"), JSON.stringify(logboek).slice(0, 300));
    const feiten = await leesKlantfeiten(db as never, KLANT_B, "2026-12-11");
    check("G2 klantfeiten: niets van A", !JSON.stringify(feiten).includes("GEHEIM-A"));
    check("G2 elke lezing hierboven filtert op het klant-id van B, nooit op dat van A of op het klantnummer",
      vragen.some((v) => v === `ads_account_monthly.client_id=${KLANT_B}`) && !vragen.some((v) => v.endsWith(`=${KLANT_A}`) || v.endsWith(`=${X}`)), vragen.join(" "));
  }
  {
    // De klantenlijst en de scope: een gebruiker van B ziet alleen de klant van B.
    const db = nepDb({ accounts: [
      { agency_id: A, client_id: KLANT_A, name: "Klant van A", source: "google-ads", external_id: X },
      { agency_id: B, client_id: KLANT_B, name: "Klant van B", source: "google-ads", external_id: X },
    ] });
    const lijstB = await klantenlijstVoor(db as never, { isPlatform: false, agencyIds: [B], scope: "all" });
    check("G2 klantenlijst van B: alleen de eigen klant", lijstB.ok && lijstB.klanten.map((k) => k.id).join() === KLANT_B, JSON.stringify(lijstB));
    check("G2 ... met het klantnummer uit de eigen rij (googleAdsCustomerId), zonder iets van A", lijstB.ok && lijstB.klanten[0].googleAdsCustomerId === X && !JSON.stringify(lijstB).includes(A) && !JSON.stringify(lijstB).includes("Klant van A"));
    check("G2 een gebruiker van B met klantscope [B] mag de klant van A niet lezen", !canAccessClient([KLANT_B], KLANT_A) && canAccessClient([KLANT_B], KLANT_B));
    const plat = await klantenlijstVoor(db as never, { isPlatform: true, agencyIds: [], scope: "all" });
    check("G2 het platform ziet beide klanten, elk met zijn bureau", plat.ok && plat.klanten.map((k) => `${k.agencyId}|${k.id}`).sort().join() === [`${A}|${KLANT_A}`, `${B}|${KLANT_B}`].sort().join());
  }

  console.log("\nG3 de sync: beide klanten, elk met het token van zijn eigen bureau");
  {
    const koppeling = (agencyId: string) => ({ agency_id: agencyId, provider: "google_ads", external_id: agencyId === A ? "1111111111" : "2222222222",
      token_ref: "ref", scopes: ["https://www.googleapis.com/auth/adwords"], status: "actief", expires_at: null, connected_at: "2026-12-01T00:00:00Z",
      last_refreshed_at: null, last_error: null });
    const db = nepDb({
      accounts: [
        { id: "id-a", agency_id: A, client_id: KLANT_A, name: "a", source: "google-ads", external_id: X },
        { id: "id-b", agency_id: B, client_id: KLANT_B, name: "b", source: "google-ads", external_id: X },
      ],
      koppelingen: [koppeling(A), koppeling(B)],
      kluis: { [geheimNaam(A, "google_ads")]: "TOKEN-VAN-A", [geheimNaam(B, "google_ads")]: "TOKEN-VAN-B" },
    });
    const kandidaten = await synckandidaten(db as never, { bron: "google-ads" });
    check("G3 beide klanten zijn synckandidaat (elk bureau betaalt en synct zijn eigen klant)",
      kandidaten.map((k) => `${k.agencyId}|${k.clientId}|${k.externId}`).sort().join() === [`${A}|${KLANT_A}|${X}`, `${B}|${KLANT_B}|${X}`].sort().join(), JSON.stringify(kandidaten));
    const tA = await googleToegangVoorKlant(db as never, KLANT_A);
    const tB = await googleToegangVoorKlant(db as never, KLANT_B);
    check("G3 de klant van A synct met het token en het MCC van A", tA.ok && tA.credentials.refreshToken === "TOKEN-VAN-A" && tA.credentials.managerCustomerId === "1111111111", JSON.stringify(tA));
    check("G3 de klant van B synct met het token en het MCC van B", tB.ok && tB.credentials.refreshToken === "TOKEN-VAN-B" && tB.credentials.managerCustomerId === "2222222222", JSON.stringify(tB));
  }

  console.log("\nG4 het klant-id");
  {
    check("G4 deterministisch", googleKlantIdVoorNieuweKlant(B, X) === googleKlantIdVoorNieuweKlant(B, X));
    check("G4 per bureau anders", googleKlantIdVoorNieuweKlant(A, X) !== googleKlantIdVoorNieuweKlant(B, X));
    check("G4 de sleutel is het begin van het bureau-id (niets wat B niet al weet)", KLANT_B === `gads-${X}-bbbbbbbb`);
    check("G4 de langere sleutels bij een botsing", googleKlantIdVoorNieuweKlant(B, X, 12) === `gads-${X}-bbbbbbbb0000` && googleKlantIdVoorNieuweKlant(B, X, 32).length === `gads-${X}-`.length + 32);
    check("G4 een bureau-id dat geen uuid is (alleen in tests) geeft toch hex", /^gads-1234567890-[0-9a-f]{8}$/.test(googleKlantIdVoorNieuweKlant("bureau-x", X)));
    check("G4 oud en nieuw formaat herkend", isGoogleKlantId(KLANT_A) && isGoogleKlantId(KLANT_B) && !isGoogleKlantId("demo-greentech"));
    check("G4 de klanttekst poetst ook het nieuwe formaat weg", !klantTekst(`Het account ${KLANT_B} groeit.`).includes("gads-") && !klantTekst(`Het account ${KLANT_B} groeit.`).includes("bbbbbbbb"), klantTekst(`Het account ${KLANT_B} groeit.`));
    check("G4 ... en de dubbele punt-vorm", klantTekst(`${KLANT_B}: CPA stijgt`) === "Account: CPA stijgt", klantTekst(`${KLANT_B}: CPA stijgt`));
  }

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
