// De kanaalkoppeling per klant: normaliseren, valideren, de rij, schrijven/uitzetten op de fake,
// het overzicht, de bureaukant, en de accountlijsten met nagebootste platform-antwoorden.
// Draaien: npx tsx lib/sync/__kanaal_koppeling_test.ts

import {
  normaliseerAccountId, valideerKoppelVerzoek, koppelRij, koppelKanaal, ontkoppelKanaal,
  leesKanaalKoppelingen, bureauKoppelingStand,
} from "./kanaal-koppeling";
import { kanaalAccounts, classificeerApiFout } from "./kanaal-accounts";
import { fetchAdAccounts } from "../linkedin/entities";
import { fetchMicrosoftAccounts } from "../microsoft/api";
import { FakeSupabase } from "../decision/__fake_supabase";
import { DataLaagFout } from "../analysis/db-veilig";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const ENV_SLEUTELS = [
  "META_ADS_APP_ID", "META_ADS_APP_SECRET", "META_ADS_ACCESS_TOKEN",
  "LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET", "LINKEDIN_REFRESH_TOKEN",
  "MICROSOFT_ADS_CLIENT_ID", "MICROSOFT_ADS_CLIENT_SECRET", "MICROSOFT_ADS_DEVELOPER_TOKEN", "MICROSOFT_ADS_REFRESH_TOKEN", "MICROSOFT_ADS_CUSTOMER_ID",
];
function zonderOmgevingsCredentials(): void { for (const k of ENV_SLEUTELS) delete process.env[k]; }
const echteFetch = globalThis.fetch;
function fetchGeeft(body: unknown, status = 200): void {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
}

async function main() {
  zonderOmgevingsCredentials();

  console.log("normaliseerAccountId: de drie vormen");
  {
    check("meta: cijfers krijgen act_", normaliseerAccountId("meta", " 123456 ") === "act_123456");
    check("meta: act_ blijft", normaliseerAccountId("meta", "act_123456") === "act_123456");
    check("meta: letters zijn geen id", normaliseerAccountId("meta", "act_abc") === null);
    check("linkedin: cijfers worden een URN", normaliseerAccountId("linkedin", "5085") === "urn:li:sponsoredAccount:5085");
    check("linkedin: URN blijft", normaliseerAccountId("linkedin", "urn:li:sponsoredAccount:5085") === "urn:li:sponsoredAccount:5085");
    check("microsoft: alleen cijfers", normaliseerAccountId("microsoft", "1234567") === "1234567" && normaliseerAccountId("microsoft", "act_1") === null);
    check("geen string is null", normaliseerAccountId("meta", 123) === null);
  }

  console.log("valideerKoppelVerzoek");
  {
    check("geen object", !valideerKoppelVerzoek(null).ok);
    check("client_id ontbreekt", !valideerKoppelVerzoek({ kanaal: "meta", account_id: "1234" }).ok);
    const kanaal = valideerKoppelVerzoek({ client_id: "k1", kanaal: "tiktok", account_id: "1234" });
    check("onbekend kanaal noemt de geldige", !kanaal.ok && kanaal.fout.includes("meta, linkedin, microsoft"), JSON.stringify(kanaal));
    const id = valideerKoppelVerzoek({ client_id: "k1", kanaal: "meta", account_id: "abc" });
    check("ongeldig account_id noemt de verwachte vorm", !id.ok && id.fout.includes("act_"), JSON.stringify(id));
    const ok = valideerKoppelVerzoek({ client_id: " k1 ", kanaal: "meta", account_id: "1234", currency: "eur" });
    check("geldig meta-verzoek: id genormaliseerd, valuta hoofdletters", ok.ok && ok.verzoek.clientId === "k1" && ok.verzoek.accountId === "act_1234" && ok.verzoek.valuta === "EUR", JSON.stringify(ok));
    const ms = valideerKoppelVerzoek({ client_id: "k1", kanaal: "microsoft", account_id: "1234567", customer_id: 987654 });
    check("microsoft met numeriek customer_id", ms.ok && ms.verzoek.customerId === "987654", JSON.stringify(ms));
    const msFout = valideerKoppelVerzoek({ client_id: "k1", kanaal: "microsoft", account_id: "1234567", customer_id: "x" });
    check("ongeldig customer_id", !msFout.ok);
    const valuta = valideerKoppelVerzoek({ client_id: "k1", kanaal: "linkedin", account_id: "5085", currency: "euro" });
    check("ongeldige valuta", !valuta.ok);
  }

  console.log("koppelRij: de tabel en de kolommen per kanaal");
  {
    const meta = koppelRij({ clientId: "k1", kanaal: "meta", accountId: "act_1", customerId: null, valuta: "EUR" }, "2026-09-03T10:00:00Z");
    check("meta: ad_account_id + token_ref 'bureau' (NOT NULL-kolom uit het oude ontwerp)", meta.tabel === "meta_connections" && meta.rij.ad_account_id === "act_1" && meta.rij.token_ref === "bureau" && meta.rij.status === "active", JSON.stringify(meta));
    const li = koppelRij({ clientId: "k1", kanaal: "linkedin", accountId: "urn:li:sponsoredAccount:1", customerId: null, valuta: null }, "2026-09-03T10:00:00Z");
    check("linkedin: ad_account_urn", li.tabel === "linkedin_connections" && li.rij.ad_account_urn === "urn:li:sponsoredAccount:1" && !("token_ref" in li.rij));
    const ms = koppelRij({ clientId: "k1", kanaal: "microsoft", accountId: "555", customerId: "9", valuta: null }, "2026-09-03T10:00:00Z");
    check("microsoft: account_id + customer_id", ms.tabel === "microsoft_connections" && ms.rij.account_id === "555" && ms.rij.customer_id === "9");
  }

  console.log("koppelKanaal / ontkoppelKanaal op de fake");
  {
    const sb = new FakeSupabase();
    await koppelKanaal(sb as never, { clientId: "k1", kanaal: "meta", accountId: "act_1", customerId: null, valuta: "EUR" });
    const rij = (sb.tables["meta_connections"] ?? [])[0];
    check("rij geschreven met status active", rij && rij.client_id === "k1" && rij.status === "active" && rij.last_error === null, JSON.stringify(rij));
    const uit = await ontkoppelKanaal(sb as never, "k1", "meta");
    check("ontkoppelen: gevonden, status disabled, reden in last_error", uit.gevonden && rij.status === "disabled" && String(rij.last_error).includes("ontkoppeld"), JSON.stringify(rij));
    const niet = await ontkoppelKanaal(sb as never, "onbekend", "linkedin");
    check("ontkoppelen zonder rij: niet gevonden", niet.gevonden === false);
    const kapot = new FakeSupabase();
    kapot.faalOp("linkedin_connections", "permission denied");
    let fout: unknown = null;
    try { await koppelKanaal(kapot as never, { clientId: "k1", kanaal: "linkedin", accountId: "urn:li:sponsoredAccount:1", customerId: null, valuta: null }); } catch (e) { fout = e; }
    check("schrijffout is een DataLaagFout met de tabel", fout instanceof DataLaagFout && (fout as Error).message.includes("linkedin_connections"), String(fout));
  }

  console.log("leesKanaalKoppelingen: rij, laatste run, dagstand per kanaal");
  {
    const sb = new FakeSupabase();
    sb.seed("meta_connections", [{ client_id: "k1", ad_account_id: "act_1", status: "active", last_sync_at: "2026-09-02T04:00:00Z", last_error: null, currency: "EUR" }]);
    sb.seed("meta_sync_runs", [
      { client_id: "k1", status: "completed", started_at: "2026-09-01T04:00:00Z", error: null },
      { client_id: "k1", status: "failed", started_at: "2026-09-02T04:00:00Z", error: "invariant: x" },
    ]);
    sb.seed("meta_account_daily", [{ client_id: "k1", date: "2026-09-01" }]);
    sb.seed("microsoft_connections", [{ client_id: "k1", account_id: "555", customer_id: "9", status: "disabled", last_sync_at: null, last_error: "ontkoppeld", currency: null }]);
    const stand = await leesKanaalKoppelingen(sb as never, "k1");
    const meta = stand.find((s) => s.kanaal === "meta")!;
    const li = stand.find((s) => s.kanaal === "linkedin")!;
    const ms = stand.find((s) => s.kanaal === "microsoft")!;
    check("drie kanalen, in vaste volgorde", stand.map((s) => s.kanaal).join(",") === "meta,linkedin,microsoft");
    check("meta: gekoppeld met account, sync en valuta", meta.gekoppeld && meta.accountId === "act_1" && meta.laatsteSync === "2026-09-02T04:00:00Z" && meta.valuta === "EUR", JSON.stringify(meta));
    check("meta: de NIEUWSTE run (failed) met fout", meta.laatsteRun?.status === "failed" && meta.laatsteRun.fout === "invariant: x", JSON.stringify(meta.laatsteRun));
    check("meta: dagstand uit de dagtabel", meta.dagstand.laatsteDag === "2026-09-01" && meta.dagstand.laatsteGeslaagdeSync === "2026-09-02T04:00:00Z", JSON.stringify(meta.dagstand));
    check("linkedin: niets gekoppeld, geen run, dagstand geen", !li.gekoppeld && li.accountId === null && li.laatsteRun === null && li.dagstand.toestand === "geen");
    check("microsoft: disabled telt als niet gekoppeld, maar de rij is zichtbaar", !ms.gekoppeld && ms.status === "disabled" && ms.accountId === "555" && ms.customerId === "9", JSON.stringify(ms));
    const kapot = new FakeSupabase();
    kapot.faalOp("linkedin_sync_runs", "relation does not exist");
    let fout: unknown = null;
    try { await leesKanaalKoppelingen(kapot as never, "k1"); } catch (e) { fout = e; }
    check("een onleesbare runs-tabel is een DataLaagFout", fout instanceof DataLaagFout && (fout as Error).message.includes("linkedin_sync_runs"));
  }

  console.log("bureauKoppelingStand: alleen de bureau-OAuth (geen omgevingsterugval sinds 11 december 2026)");
  {

    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: "uuid-1", client_id: "k1", name: "Klant", source: "meta", external_id: null, agency_id: "b1" }]);
    sb.seed("agency_connections", [
      { agency_id: "b1", provider: "meta", external_id: null, token_ref: "oauth_meta_b1", scopes: ["ads_read"], status: "actief", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null },
      { agency_id: "b1", provider: "linkedin", external_id: null, token_ref: null, scopes: [], status: "ingetrokken", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: "x" },
    ]);
    // De kluis heeft het Meta-geheim; zonder dat is 'actief' kapot (R19, zie hieronder).
    const rpc = sb.rpc.bind(sb);
    sb.rpc = async (naam: string, args?: Record<string, unknown>) => {
      const uit = await rpc(naam, args);
      return naam === "lees_oauth_geheim" && args?.p_naam === "oauth_meta_b1" ? { data: "meta-token", error: null } : uit;
    };
    process.env.MICROSOFT_ADS_CLIENT_ID = "a"; process.env.MICROSOFT_ADS_CLIENT_SECRET = "b";
    process.env.MICROSOFT_ADS_DEVELOPER_TOKEN = "c"; process.env.MICROSOFT_ADS_REFRESH_TOKEN = "d";
    const stand = await bureauKoppelingStand(sb as never, "k1");
    check("agencyId uit accounts", stand.agencyId === "b1");
    check("meta: bureau actief met token → bruikbaar, bron bureau", stand.perKanaal.meta.bruikbaar && stand.perKanaal.meta.bron === "bureau" && stand.perKanaal.meta.status === "actief", JSON.stringify(stand.perKanaal.meta));
    check("linkedin: ingetrokken zonder token → niet bruikbaar", !stand.perKanaal.linkedin.bruikbaar && stand.perKanaal.linkedin.status === "ingetrokken" && stand.perKanaal.linkedin.bron === null);
    check("microsoft: geen bureaurij, omgeving compleet → toch niet bruikbaar (geen terugval op het platformtoken)", !stand.perKanaal.microsoft.bruikbaar && stand.perKanaal.microsoft.bron === null && stand.perKanaal.microsoft.status === null, JSON.stringify(stand.perKanaal.microsoft));
    const zonderKlant = await bureauKoppelingStand(new FakeSupabase() as never, "onbekend");
    check("onbekende klant: geen bureau, niets bruikbaar, ook met de omgeving", zonderKlant.agencyId === null && !zonderKlant.perKanaal.meta.bruikbaar && !zonderKlant.perKanaal.microsoft.bruikbaar && zonderKlant.perKanaal.microsoft.bron === null);
    zonderOmgevingsCredentials();
  }

  console.log("accountlijsten: de platform-antwoorden vertaald, fouten benoemd");
  {
    check("classificatie: 401 en 'access token' zijn tokenproblemen", classificeerApiFout("Meta Ads API error (400): Error validating access token") === "token_probleem" && classificeerApiFout("LinkedIn adAccounts 401: x") === "token_probleem" && classificeerApiFout("Microsoft API 500 op AccountsInfo/Query: boem") === "api_fout");

    const sb = new FakeSupabase();
    const geen = await kanaalAccounts(sb as never, "k1", "meta");
    check("meta zonder credentials: geen_credentials met de weg erbij", !geen.ok && geen.reden === "geen_credentials" && geen.fout.includes("Koppelingen"), JSON.stringify(geen));

    process.env.META_ADS_APP_ID = "app"; process.env.META_ADS_APP_SECRET = "geheim"; process.env.META_ADS_ACCESS_TOKEN = "tok";
    const alleenOmgeving = await kanaalAccounts(sb as never, "k1", "meta");
    check("meta: alleen een omgevingstoken geeft geen lijst (geen terugval op het platformtoken)", !alleenOmgeving.ok && alleenOmgeving.reden === "geen_credentials", JSON.stringify(alleenOmgeving));
    const metBureau = new FakeSupabase();
    metBureau.seed("accounts", [{ id: "uuid-1", client_id: "k1", name: "Klant", source: "meta", external_id: null, agency_id: "b1" }]);
    metBureau.seed("agency_connections", [
      { agency_id: "b1", provider: "meta", external_id: null, token_ref: "oauth_meta_b1", scopes: ["ads_read"], status: "actief", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null },
    ]);
    const rpcB = metBureau.rpc.bind(metBureau);
    metBureau.rpc = async (naam: string, args?: Record<string, unknown>) => {
      const uit = await rpcB(naam, args);
      return naam === "lees_oauth_geheim" ? { data: "bureau-meta-token", error: null } : uit;
    };
    fetchGeeft({ data: [{ id: "act_11", name: "Webshop", currency: "EUR", timezone_name: "Europe/Amsterdam", account_status: 1 }, { id: "act_12", name: "", currency: "USD", account_status: 101 }] });
    const meta = await kanaalAccounts(metBureau as never, "k1", "meta");
    check("meta: twee accounts, status vertaald, bron bureau", meta.ok && meta.accounts.length === 2 && meta.accounts[0].status === "ACTIVE" && meta.accounts[1].status === "CLOSED" && meta.accounts[1].naam === "act_12" && meta.bron === "bureau", JSON.stringify(meta));
    fetchGeeft({ error: { message: "Error validating access token: Session has expired", code: 190 } }, 400);
    const dood = await kanaalAccounts(metBureau as never, "k1", "meta");
    check("meta: dode token is token_probleem, niet 'geen accounts'", !dood.ok && dood.reden === "token_probleem" && dood.fout.includes("expired"), JSON.stringify(dood));
    zonderOmgevingsCredentials();

    fetchGeeft({ elements: [{ id: 5085, name: "B2B", currency: "USD", status: "ACTIVE" }, { name: "zonder id" }] });
    const li = await fetchAdAccounts({ accessToken: "t" });
    check("linkedin: element zonder id valt af, URN gevormd", li.length === 1 && li[0].urn === "urn:li:sponsoredAccount:5085" && li[0].name === "B2B" && li[0].currency === "USD", JSON.stringify(li));
    fetchGeeft({ message: "Invalid access token", status: 401 }, 401);
    let liFout: unknown = null;
    try { await fetchAdAccounts({ accessToken: "t" }); } catch (e) { liFout = e; }
    check("linkedin: niet-OK gooit met de status (geen lege lijst)", liFout instanceof Error && liFout.message.includes("401"), String(liFout));

    fetchGeeft({ AccountsInfo: [{ Id: 777, Name: "MS Shop", Number: "X0001", AccountLifeCycleStatus: "Active" }, { Name: "zonder Id" }] });
    const ms = await fetchMicrosoftAccounts({ accessToken: "t", developerToken: "d", customerId: "9" });
    check("microsoft: AccountsInfo doorgegeven", ms.length === 2 && ms[0].Id === 777);
    process.env.MICROSOFT_ADS_CLIENT_ID = "a"; process.env.MICROSOFT_ADS_CLIENT_SECRET = "b"; process.env.MICROSOFT_ADS_DEVELOPER_TOKEN = "c"; process.env.MICROSOFT_ADS_REFRESH_TOKEN = "d";
    const msAlleenOmgeving = await kanaalAccounts(sb as never, "k1", "microsoft");
    check("microsoft: alleen een omgevingstoken geeft geen lijst", !msAlleenOmgeving.ok && msAlleenOmgeving.reden === "geen_credentials", JSON.stringify(msAlleenOmgeving));
    const msBureau = new FakeSupabase();
    msBureau.seed("accounts", [{ id: "uuid-1", client_id: "k1", name: "Klant", source: "microsoft", external_id: null, agency_id: "b1" }]);
    msBureau.seed("agency_connections", [
      { agency_id: "b1", provider: "microsoft_ads", external_id: null, token_ref: "oauth_microsoft_ads_b1", scopes: [], status: "actief", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null },
    ]);
    const rpcM = msBureau.rpc.bind(msBureau);
    msBureau.rpc = async (naam: string, args?: Record<string, unknown>) => {
      const uit = await rpcM(naam, args);
      return naam === "lees_oauth_geheim" ? { data: "bureau-ms-token", error: null } : uit;
    };
    const handmatig = await kanaalAccounts(msBureau as never, "k1", "microsoft");
    check("microsoft zonder customer-id: 'handmatig' met uitleg", !handmatig.ok && handmatig.reden === "handmatig" && handmatig.fout.includes("customer-id"), JSON.stringify(handmatig));
    // Met het customer-id uit het koppelverzoek: de lijst onder DIE customer, met het token van het bureau.
    process.env.MICROSOFT_ADS_CLIENT_ID = "a"; process.env.MICROSOFT_ADS_CLIENT_SECRET = "b"; process.env.MICROSOFT_ADS_DEVELOPER_TOKEN = "c";
    const gevraagd: { url: string; customer: string | null }[] = [];
    globalThis.fetch = (async (invoer: RequestInfo | URL, init?: RequestInit) => {
      const url = String(invoer);
      const kop = new Headers(init?.headers);
      gevraagd.push({ url, customer: kop.get("CustomerId") ?? kop.get("customerid") });
      const body = /token/i.test(url) && !/AccountsInfo/i.test(url)
        ? { access_token: "ms-access", refresh_token: null, expires_in: 3600 }
        : { AccountsInfo: [{ Id: 777, Name: "MS Shop", Number: "X0001", AccountLifeCycleStatus: "Active" }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const metCustomer = await kanaalAccounts(msBureau as never, "k1", "microsoft", { microsoftCustomerId: "4242" });
    check("microsoft met customer-id uit het verzoek: lijst onder die customer", metCustomer.ok && metCustomer.accounts[0]?.id === "777" && gevraagd.some((g) => g.customer === "4242"), JSON.stringify({ metCustomer, gevraagd }));
    zonderOmgevingsCredentials();
  }
  globalThis.fetch = echteFetch;

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
