// De Google Ads MCC- en accountkeuze van een bureau (lib/tenancy/google-accountkeuze.ts), met de
// callback, de routes en de teksten erbij.
// Draaien: tsx --tsconfig ./tsconfig.json lib/tenancy/__google_accountkeuze_test.ts
//
// Wat hier vastligt (testlijst uit de bouwspecificatie, met de afwijkingen uit de kop van de module):
//   T-M  het MCC-besluit na koppelen: nooit een vorig MCC wissen, alleen zonder twijfel automatisch;
//   T-N  bepaalMccNaKoppelen: verwerpt nooit, schrijft niets na het budget, raakt de koppeling niet;
//   T-T  toegang: alleen connection:manage (admin, it), het eigen bureau, viewer nooit;
//   T-C  credentials: alleen de bureaukoppeling, nooit het platformtoken;
//   T-L  de accountlijst en de standen (eigen bureau, ander bureau, nieuw);
//   T-V  de body valideren; T-K de keuzes verwerken (alleen het eigen bureau, dubbel koppelen geweigerd);
//   T-W  het MCC wijzigen; T-F een veilige foutmelding; T-R/T-CB de bron van routes en callback;
//   T-X  de teksten (banner, sync-belofte, lege lijst, zoeken, samenvatting na een gestopt opslaan).
//   Ronde 2 (reviewbevindingen): T-N13 een gesloten klant blokkeert de automatische keuze niet;
//   T-K15/T-K16 gesloten accounts nooit toevoegen, en zonder MCC telt de volledige lijst (niet de
//   eerste 100); T-W6 een MCC buiten de eerste 100 kiezen; T-L8 mccInLijst buiten de 100; T-CB10
//   meer_bureaus; T-X9 t/m T-X16.
//   Ronde 3: T-L9/T-L10 een gesloten of overgeslagen MCC BINNEN de bekeken lijst is niet "in de lijst".
// Geen netwerk: Google via deps of via de nep-fetch van de kettingtests; de database is een nep.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installeerNepFetch, maakCheck, type NepRegel } from "../sync/__nep_api";
import type { AuthUser } from "../auth/server";
import type { GoogleAdsCredentials, GoogleKlantKeuze } from "../api/google-ads";
import {
  besluitMcc, bepaalMccNaKoppelen, bureauGoogleCredentials, leesAccountsVoorKeuze, leesMccKeuze,
  toegangGoogleAccountkeuze, valideerKeuzes, verwerkAccountKeuzes, veiligeGoogleFout, wijzigMcc,
  MCC_UITKOMSTEN, type BureauCredUitkomst, type GoogleLijstDeps,
} from "./google-accountkeuze";
import { geheimNaam } from "./koppelingen";
import {
  googleIdMetStreepjes, legeAccountsTekst, leesMccUitkomst, mccBanner, mccKeuzeOpenNaKoppelen, opslaanSamenvatting, pastBijZoek,
  syncBelofte, zoekveldNodig, MAX_SYNC_ALLE,
} from "./google-accountkeuze-tekst";
import { zonderCommentaar } from "../auth/__route_bron_hulp";
import { nepDb, type Rij as NepRij } from "./__nep_db_google";
import { googleKlantIdVoorNieuweKlant } from "./google-klant-id";

/** Het klant-id dat een nieuwe klant van dit bureau krijgt (gedeelde accounts, 11 december 2026). */
const nieuwId = (agencyId: string, customerId: string, lengte: 8 | 12 | 32 = 8) => googleKlantIdVoorNieuweKlant(agencyId, customerId, lengte);

const { check, uitslag } = maakCheck();
const wortel = join(import.meta.dirname, "..", "..");
const lees = (rel: string) => readFileSync(join(wortel, rel), "utf8");

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

process.env.GOOGLE_ADS_CLIENT_ID = "client-id";
process.env.GOOGLE_ADS_CLIENT_SECRET = "client-secret";
delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
delete process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID;

// ── De nep-database (gedeeld met __google_automatisch_test.ts) ──────────────

type Rij = NepRij;

function koppelingRij(agencyId: string, extra: Rij = {}): Rij {
  return {
    agency_id: agencyId, provider: "google_ads", external_id: null, token_ref: "vault-ref", scopes: ["https://www.googleapis.com/auth/adwords"],
    status: "actief", expires_at: null, connected_at: "2026-12-08T00:00:00Z", last_refreshed_at: null, last_error: null, ...extra,
  };
}
const kluisA = { [geheimNaam(A, "google_ads")]: "GEHEIM-RT-1" };

function klant(id: string, naam: string, extra: Partial<GoogleKlantKeuze> = {}): GoogleKlantKeuze {
  return { customerId: id, naam, valuta: "EUR", tijdzone: "Europe/Amsterdam", status: "ENABLED", isManager: false, isTestaccount: false, ...extra };
}
const manager = (id: string, naam = `MCC ${id}`) => klant(id, naam, { isManager: true });

const CRED: GoogleAdsCredentials = { clientId: "c", clientSecret: "s", refreshToken: "GEHEIM-RT-1", developerToken: "GEHEIM-DEV" };
const credOk = (mcc: string | null): GoogleLijstDeps["credentials"] =>
  async () => ({ ok: true, credentials: { ...CRED, managerCustomerId: mcc ?? undefined }, mcc }) as BureauCredUitkomst;
const lijstVan = (klanten: GoogleKlantKeuze[], extra: { afgekapt?: boolean; overgeslagen?: number } = {}) =>
  async () => ({ klanten, afgekapt: extra.afgekapt ?? false, overgeslagen: extra.overgeslagen ?? 0 });

function gebruiker(role: AuthUser["role"], agencyIds: string[], extra: Partial<AuthUser> = {}): AuthUser {
  return { id: "u1", email: null, role, scope: "all", capabilities: [], agencyIds, lidmaatschappen: agencyIds.map((agencyId) => ({ agencyId, rol: role })), isPlatform: false, ...extra } as AuthUser;
}

const X = "1111111111", Y = "2222222222", Z = "3333333333", W = "4444444444", V = "5555555555";

async function main(): Promise<void> {
  // ── T-M het MCC-besluit (puur) ────────────────────────────────────────────
  console.log("T-M besluitMcc");
  const bm = (v: string | null, m: string[], o?: { heeftKlanten?: boolean; onvolledig?: boolean }) => JSON.stringify(besluitMcc(v, m, o));
  check("T-M1 (null, []) -> geen, niets schrijven", bm(null, []) === JSON.stringify({ uitkomst: "geen", schrijf: null }), bm(null, []));
  check("T-M2 ('111', []) -> vorige_onbereikbaar, NIETS schrijven (nooit een vorig MCC wissen)",
    bm("111", []) === JSON.stringify({ uitkomst: "vorige_onbereikbaar", schrijf: null }), bm("111", []));
  check("T-M3 (null, ['222']) -> automatisch 222", bm(null, ["222"]) === JSON.stringify({ uitkomst: "automatisch", schrijf: { externalId: "222" } }));
  check("T-M4 (null, ['222','333']) -> kiezen, niets", bm(null, ["222", "333"]) === JSON.stringify({ uitkomst: "kiezen", schrijf: null }));
  check("T-M5 ('333', ['222','333']) -> behouden", bm("333", ["222", "333"]) === JSON.stringify({ uitkomst: "behouden", schrijf: null }));
  check("T-M6 ('999', ['222','333']) -> vorige_onbereikbaar, niets", bm("999", ["222", "333"]) === JSON.stringify({ uitkomst: "vorige_onbereikbaar", schrijf: null }));
  check("T-M7 ('222', ['222']) -> behouden, niet automatisch", bm("222", ["222"]) === JSON.stringify({ uitkomst: "behouden", schrijf: null }));
  check("T-M8 ('999', ['222']) -> vorige_onbereikbaar: het enige andere MCC wordt NIET automatisch gezet",
    bm("999", ["222"]) === JSON.stringify({ uitkomst: "vorige_onbereikbaar", schrijf: null }), bm("999", ["222"]));
  check("T-M9 (null, ['222'], bureau heeft al klanten) -> kiezen, niets", bm(null, ["222"], { heeftKlanten: true }) === JSON.stringify({ uitkomst: "kiezen", schrijf: null }));
  check("T-M10 (null, ['222'], afgekapt/overgeslagen) -> kiezen, niets", bm(null, ["222"], { onvolledig: true }) === JSON.stringify({ uitkomst: "kiezen", schrijf: null }));
  check("T-M11 ('333', ['333'], onvolledig) -> behouden", bm("333", ["333"], { onvolledig: true }) === JSON.stringify({ uitkomst: "behouden", schrijf: null }));
  check("T-M12 ('999', ['222'], onvolledig: het MCC kan buiten de eerste 100 vallen) -> onbekend, niets",
    bm("999", ["222"], { onvolledig: true }) === JSON.stringify({ uitkomst: "onbekend", schrijf: null }));
  check("T-M13 (null, [], onvolledig) -> kiezen, niets", bm(null, [], { onvolledig: true }) === JSON.stringify({ uitkomst: "kiezen", schrijf: null }));
  {
    const gevallen: [string | null, string[], { heeftKlanten?: boolean; onvolledig?: boolean }][] = [];
    for (const v of [null, "111", "222"]) for (const m of [[], ["222"], ["222", "333"]]) for (const hk of [false, true]) for (const ov of [false, true]) gevallen.push([v, m, { heeftKlanten: hk, onvolledig: ov }]);
    check("T-M14 over alle combinaties: er wordt alleen geschreven zonder vorige, en nooit null",
      gevallen.every(([v, m, o]) => { const b = besluitMcc(v, m, o); return b.schrijf === null || (v === null && b.schrijf.externalId !== null && b.uitkomst === "automatisch"); }));
  }

  // ── T-N na koppelen ───────────────────────────────────────────────────────
  console.log("\nT-N bepaalMccNaKoppelen");
  {
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA });
    const voor = JSON.stringify({ ...db.tabellen.agency_connections[0], external_id: undefined });
    let gekregen: GoogleAdsCredentials | null = null;
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      lijst: async (c) => { gekregen = c; return { klanten: [manager(Z), klant(X, "x"), klant(Y, "y")], afgekapt: false, overgeslagen: 0 }; },
    });
    const rij = db.tabellen.agency_connections[0];
    check("T-N1 één manager, nieuw bureau -> automatisch", u === "automatisch", u);
    check("T-N1 external_id = die manager", rij.external_id === Z, String(rij.external_id));
    check("T-N1 token_ref, scopes, status, last_error ongewijzigd", JSON.stringify({ ...rij, external_id: undefined, updated_at: undefined }) === voor.replace(/}$/, "}"),
      JSON.stringify(rij));
    const g = gekregen as GoogleAdsCredentials | null;
    check("T-N1 de lijst kreeg het token van de bureaukoppeling (uit de kluis, geen platformtoken)",
      g !== null && g.refreshToken === "GEHEIM-RT-1", JSON.stringify(g ? { rt: g.refreshToken } : null));
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "9999999999" })], kluis: kluisA });
    const u = await bepaalMccNaKoppelen(db as never, A, "9999999999", { lijst: async () => { throw new Error("Google Ads API error (500): kapot GEHEIM-AT-1"); } });
    check("T-N2 lijst gooit -> onbekend", u === "onbekend", u);
    check("T-N2 rij ongewijzigd (MCC staat er nog, geen schrijfactie)", db.tabellen.agency_connections[0].external_id === "9999999999" && db.schrijf.length === 0);
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA });
    let klaar!: () => void;
    const traag = new Promise<void>((r) => { klaar = r; });
    let lijstKlaar = false;
    const t0 = Date.now();
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      budgetMs: 50,
      lijst: async () => { await new Promise((r) => setTimeout(r, 200)); lijstKlaar = true; klaar(); return { klanten: [manager(Z)], afgekapt: false, overgeslagen: 0 }; },
    });
    const duur = Date.now() - t0;
    check("T-N3 trage lijst -> onbekend binnen ~100 ms", u === "onbekend" && duur < 150, `${u} ${duur} ms`);
    await traag;
    await new Promise((r) => setTimeout(r, 20));
    check("T-N3 de lijst kwam later alsnog binnen", lijstKlaar);
    check("T-N3 en daarna is er NIETS geschreven (external_id nog null)", db.tabellen.agency_connections[0].external_id === null && db.schrijf.length === 0,
      JSON.stringify(db.schrijf));
  }
  {
    process.env.GOOGLE_ADS_REFRESH_TOKEN = "PLATFORM-RT";
    const db = nepDb({ koppelingen: [], kluis: {} });
    let aangeroepen = false;
    const u = await bepaalMccNaKoppelen(db as never, A, null, { lijst: async () => { aangeroepen = true; return { klanten: [manager(Z)], afgekapt: false, overgeslagen: 0 }; } });
    check("T-N4 geen bruikbare bureaukoppeling (terugval zou de omgeving zijn) -> onbekend", u === "onbekend", u);
    check("T-N4 en de lijst is NIET aangeroepen (nooit het platformtoken)", !aangeroepen);
    delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "1111111110" })], kluis: kluisA });
    const u = await bepaalMccNaKoppelen(db as never, A, "1111111110", { lijst: lijstVan([klant(X, "x")]) });
    check("T-N5 0 managers met vorige -> vorige_onbereikbaar, external_id NIET gewist", u === "vorige_onbereikbaar" && db.tabellen.agency_connections[0].external_id === "1111111110", `${u} ${db.tabellen.agency_connections[0].external_id}`);
  }
  {
    // De callback zet een rij op 'fout' als er iets gooit; bepaalMccNaKoppelen mag dus nooit verwerpen.
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA });
    const u1 = await bepaalMccNaKoppelen(db as never, A, null, { credentials: async () => { throw new Error("kluis weg"); } });
    const u2 = await bepaalMccNaKoppelen(db as never, A, null, { lijst: lijstVan([manager(Z)]), zet: async () => { throw new Error("database weg"); } });
    const db3 = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA, updateGooit: true });
    const u3 = await bepaalMccNaKoppelen(db3 as never, A, null, { lijst: lijstVan([manager(Z)]) });
    const db4 = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA, leesGooit: true });
    let u4: string;
    try { u4 = await bepaalMccNaKoppelen(db4 as never, A, null, { lijst: lijstVan([manager(Z)]) }); } catch { u4 = "VERWORPEN"; }
    check("T-N6 credentials gooit -> onbekend", u1 === "onbekend", u1);
    check("T-N7 schrijven gooit -> onbekend", u2 === "onbekend", u2);
    check("T-N8 database-update gooit (via zetKoppelingExternId) -> onbekend", u3 === "onbekend", u3);
    check("T-N9 elke leesactie gooit (supabase-client weg) -> onbekend, niet verworpen", u4 === "onbekend", u4);
    const rij = db.tabellen.agency_connections[0];
    check("T-N6/7 de koppeling blijft actief en last_error leeg", rij.status === "actief" && rij.last_error === null, JSON.stringify(rij));
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA, accounts: [{ agency_id: A, client_id: `gads-${X}`, name: "x", source: "google-ads", external_id: X }] });
    // Sinds het automatische besluit (8 december 2026) vraagt hij bij één manager en eigen klanten de
    // hiërarchie op: hier zonder de eigen klant X eronder, dus nog steeds kiezen (en geen netwerk).
    const u = await bepaalMccNaKoppelen(db as never, A, null, { lijst: lijstVan([manager(Z)]), hierarchie: async () => ({ submanagers: [], klanten: [] }) });
    check("T-N10 bureau met eigen Google-klanten en geen MCC: één manager -> kiezen, niets geschreven",
      u === "kiezen" && db.tabellen.agency_connections[0].external_id === null, u);
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA });
    const u = await bepaalMccNaKoppelen(db as never, A, null, { lijst: lijstVan([manager(Z)], { overgeslagen: 1 }) });
    check("T-N11 een klant overgeslagen -> geen automatisch", u === "kiezen" && db.schrijf.length === 0, u);
  }
  check("T-N12 de vaste set uitkomsten bevat precies wat de callback in de URL zet",
    JSON.stringify([...MCC_UITKOMSTEN].sort()) === JSON.stringify(["automatisch", "behouden", "geen", "kiezen", "meer_bureaus", "onbekend", "vorige_onbereikbaar"]));
  check("T-N12b de tekstmodule kent dezelfde set (leesMccUitkomst)", MCC_UITKOMSTEN.every((u) => leesMccUitkomst(u) === u));

  // ── T-T toegang ───────────────────────────────────────────────────────────
  console.log("\nT-T toegangGoogleAccountkeuze");
  const tg = (u: AuthUser | null) => toegangGoogleAccountkeuze(u);
  const st = (u: AuthUser | null) => { const r = tg(u); return r.ok ? "ok" : r.status; };
  check("T-T1 geen gebruiker -> 401", st(null) === 401);
  check("T-T2 viewer -> 403", st(gebruiker("viewer", [A])) === 403);
  check("T-T3 beurs_manager -> 403", st(gebruiker("beurs_manager", [A])) === 403);
  check("T-T4 performance_marketeer -> 403", st(gebruiker("performance_marketeer", [A])) === 403);
  check("T-T5 brand_strateeg -> 403", st(gebruiker("brand_strateeg", [A])) === 403);
  check("T-T6 admin zonder bureau -> 400", st(gebruiker("admin", [])) === 400);
  check("T-T7 admin met twee bureaus -> 409 (geen blijvende inserts onder een willekeurig bureau)", st(gebruiker("admin", [A, B])) === 409);
  { const r = tg(gebruiker("it", [A])); check("T-T8 it [A] -> ok, bureau A", r.ok && r.agencyId === A); }
  { const r = tg(gebruiker("admin", [A], { isPlatform: true })); check("T-T9 platform met [A] -> ok A", r.ok && r.agencyId === A); }
  check("T-T10 rol null -> 403", st(gebruiker(null, [A])) === 403);
  { const r = tg(gebruiker("admin", [A], { scope: ["gads-1"] })); check("T-T11 de scope komt mee uit de sessie", r.ok && JSON.stringify(r.scope) === JSON.stringify(["gads-1"])); }

  // ── T-C credentials ───────────────────────────────────────────────────────
  console.log("\nT-C bureauGoogleCredentials");
  {
    process.env.GOOGLE_ADS_REFRESH_TOKEN = "PLATFORM-RT";
    const r = await bureauGoogleCredentials(nepDb() as never, A);
    check("T-C1 geen rij, omgeving wel -> 409 geen_bureaukoppeling", !r.ok && r.status === 409 && r.reden === "geen_bureaukoppeling", JSON.stringify(r));
    delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
  }
  {
    const r = await bureauGoogleCredentials(nepDb({ koppelingen: [koppelingRij(A, { status: "ingetrokken", token_ref: null })] }) as never, A);
    check("T-C2 ingetrokken -> geen_bureaukoppeling", !r.ok && r.reden === "geen_bureaukoppeling", JSON.stringify(r));
  }
  {
    const r = await bureauGoogleCredentials(nepDb({ koppelingen: [koppelingRij(A, { status: "verlopen" })], kluis: kluisA }) as never, A);
    check("T-C3 verlopen -> koppeling_kapot", !r.ok && r.reden === "koppeling_kapot" && r.status === 409, JSON.stringify(r));
  }
  {
    const r = await bureauGoogleCredentials(nepDb({ koppelingen: [koppelingRij(A, { external_id: "1234567890" })], kluis: kluisA }) as never, A);
    check("T-C4 actief met token en MCC -> ok, managerCustomerId en mcc", r.ok && r.credentials.managerCustomerId === "1234567890" && r.mcc === "1234567890" && r.credentials.refreshToken === "GEHEIM-RT-1", JSON.stringify(r.ok ? { mcc: r.mcc } : r));
  }
  {
    const echt = process.env.GOOGLE_ADS_CLIENT_ID;
    delete process.env.GOOGLE_ADS_CLIENT_ID;
    const r = await bureauGoogleCredentials(nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA }) as never, A);
    check("T-C5 productsleutels ontbreken -> 503 geen_productsleutels, NIET koppeling_kapot", !r.ok && r.status === 503 && r.reden === "geen_productsleutels", JSON.stringify(r));
    process.env.GOOGLE_ADS_CLIENT_ID = echt;
  }
  {
    const r = await bureauGoogleCredentials(nepDb({ koppelingen: [koppelingRij(A)], kluis: {} }) as never, A);
    check("T-C6 actief zonder bruikbaar token in de kluis -> koppeling_kapot", !r.ok && r.reden === "koppeling_kapot", JSON.stringify(r));
  }
  {
    // Na de samenvoeging met de bureautoken-bouw: een leesfout op agency_connections is geen "geen rij"
    // en geen "opnieuw verbinden", maar 503 (googleToegangVoorBureau, niet_leesbaar). Ook met
    // omgevingstoken: nooit het platformtoken.
    process.env.GOOGLE_ADS_REFRESH_TOKEN = "PLATFORM-RT";
    const r = await bureauGoogleCredentials(nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA, koppelingLeesFout: true }) as never, A);
    check("T-C7 koppeling niet leesbaar -> 503 koppeling_onleesbaar", !r.ok && r.status === 503 && r.reden === "koppeling_onleesbaar", JSON.stringify(r));
    delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
  }

  // ── T-L de accountlijst, met de echte Google-functies achter een nep-fetch ─
  console.log("\nT-L leesAccountsVoorKeuze");
  const tokenRegel: NepRegel = { naam: "token", past: (v) => v.url === "https://oauth2.googleapis.com/token", antwoord: { json: { access_token: "GEHEIM-AT-1", expires_in: 3600, token_type: "Bearer" } } };
  const nep = installeerNepFetch([tokenRegel]);
  {
    nep.zet([tokenRegel, {
      naam: "cc", past: (v) => v.url.includes("customers/9876543210/googleAds:searchStream"),
      antwoord: { json: [{ results: [
        { customerClient: { id: X, descriptiveName: "Actief bv", currencyCode: "EUR", timeZone: "Europe/Amsterdam", status: "ENABLED", manager: false, testAccount: false } },
        { customer_client: { id: Y, descriptive_name: "Opgeschort bv", currency_code: "USD", time_zone: "America/New_York", status: "SUSPENDED", manager: false, test_account: true } },
        { customerClient: { id: Z, descriptiveName: "Gesloten bv", status: "CANCELED", manager: false } },
      ] }] },
    }]);
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "9876543210" })], kluis: kluisA });
    const r = await leesAccountsVoorKeuze(db as never, A);
    await nep.wachtTotStil();
    const stroom = nep.verzoeken.filter((v) => v.url.includes("searchStream"));
    check("T-L1 met MCC: 3 regels", r.ok && r.accounts.length === 3, JSON.stringify(r));
    check("T-L1 status doorgegeven (ENABLED, SUSPENDED, CANCELED)", r.ok && ["ENABLED", "SUSPENDED", "CANCELED"].every((s) => r.accounts.some((a) => a.status === s)));
    check("T-L1 snake_case en testaccount gelezen", r.ok && r.accounts.some((a) => a.customerId === Y && a.valuta === "USD" && a.isTestaccount));
    check("T-L1 login-customer-id = het MCC", stroom.length === 1 && stroom[0].headers["login-customer-id"] === "9876543210", JSON.stringify(stroom.map((v) => v.headers)));
    check("T-L1 de query vraagt customer_client.manager = false en GEEN status = 'ENABLED'",
      stroom.length === 1 && /customer_client\.manager = false/.test(stroom[0].body) && !/ENABLED/.test(stroom[0].body), stroom[0]?.body);
    check("T-L1 geen onbekende verzoeken", nep.onbekend.length === 0, JSON.stringify(nep.onbekend.map((v) => v.url)));
  }
  {
    nep.zet([tokenRegel,
      { naam: "lijst", past: (v) => v.url.endsWith("customers:listAccessibleCustomers"), antwoord: { json: { resourceNames: [`customers/${X}`, `customers/${Y}`, `customers/${Z}`] } } },
      { naam: "klant", past: (v) => v.url.includes("googleAds:searchStream"), antwoord: (v) => {
        const id = v.url.match(/customers\/(\d+)\//)?.[1];
        return { json: [{ results: [{ customer: { id, descriptiveName: `Klant ${id}`, manager: id === Z, status: "ENABLED" } }] }] };
      } },
    ]);
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA });
    const r = await leesAccountsVoorKeuze(db as never, A);
    await nep.wachtTotStil();
    check("T-L2 zonder MCC: 3 toegankelijk, 1 manager -> 2 regels", r.ok && r.accounts.length === 2 && !r.accounts.some((a) => a.customerId === Z), JSON.stringify(r));
    check("T-L2 geen login-customer-id op enig verzoek", nep.verzoeken.every((v) => !("login-customer-id" in v.headers)));
    check("T-L2 geen onbekende verzoeken", nep.onbekend.length === 0);
  }
  {
    const db = nepDb({
      koppelingen: [koppelingRij(A)], kluis: kluisA,
      accounts: [
        { agency_id: A, client_id: `gads-${X}`, name: "Klant X", source: "google-ads", external_id: X },
        { agency_id: B, client_id: `gads-${Y}`, name: "Geheim bureau B klant", source: "google-ads", external_id: Y },
        { agency_id: A, client_id: `gads-${Z}`, name: "Klant Z", source: "google-ads", external_id: null },
      ],
    });
    const r = await leesAccountsVoorKeuze(db as never, A, { credentials: credOk(null), lijst: lijstVan([klant(X, "x"), klant(Y, "y"), klant(Z, "z"), klant(W, "w"), manager(V)]) });
    const stand = (id: string) => r.ok ? r.accounts.find((a) => a.customerId === id) : undefined;
    check("T-L3 X bij A -> gekoppeld met klant", stand(X)?.stand === "gekoppeld" && stand(X)?.klant?.clientId === `gads-${X}` && stand(X)?.klant?.naam === "Klant X");
    check("T-L3 Y bij B -> voor A gewoon nieuw, klant null (geen ander_bureau meer)", stand(Y)?.stand === "nieuw" && stand(Y)?.klant === null);
    check("T-L3 het antwoord noemt bureau B niet (id noch naam)", !JSON.stringify(r).includes(B) && !JSON.stringify(r).includes("Geheim bureau B"));
    check("T-L3 Z: eigen gads-Z zonder account -> klant_zonder_account", stand(Z)?.stand === "klant_zonder_account");
    check("T-L3 W -> nieuw", stand(W)?.stand === "nieuw");
    check("T-L3 een manager staat niet in de lijst", !stand(V));
    check("T-L3 volgorde: nieuw (w, y), klant_zonder_account, gekoppeld",
      r.ok && r.accounts.map((a) => `${a.stand}:${a.customerId}`).join(",") === `nieuw:${W},nieuw:${Y},klant_zonder_account:${Z},gekoppeld:${X}`, r.ok ? r.accounts.map((a) => a.stand).join(",") : "");
    const db2 = nepDb({ accounts: [{ agency_id: B, client_id: "iets-anders", name: "n", source: "google-ads", external_id: X }] });
    const r2 = await leesAccountsVoorKeuze(db2 as never, A, { credentials: credOk(null), lijst: lijstVan([klant(X, "x")]) });
    check("T-L3b een rij bij B met alleen dit external_id: voor A nieuw", r2.ok && r2.accounts[0].stand === "nieuw");
    const db3 = nepDb({ accounts: [{ agency_id: B, client_id: nieuwId(A, X), name: "n", source: null, external_id: null }] });
    const r3 = await leesAccountsVoorKeuze(db3 as never, A, { credentials: credOk(null), lijst: lijstVan([klant(X, "x")]) });
    check("T-L3c een rij van B die toevallig het id van A draagt, telt voor A niet (geen klant_zonder_account)", r3.ok && r3.accounts[0].stand === "nieuw");
  }
  {
    // GEEN SIGNAAL (besluit eigenaar 11 december 2026: "Mag B weten dat het gedeeld is? Nee zeker niet."). Bureau A
    // kijkt naar dezelfde lijst, één keer terwijl B de accounts Y en W al als klant heeft (oud en nieuw formaat), één
    // keer terwijl ze nergens staan. Het antwoord, de volgorde en het aantal lezingen zijn gelijk.
    const lijst = lijstVan([klant(X, "x"), klant(Y, "y"), klant(W, "w")]);
    const eigen = { agency_id: A, client_id: `gads-${X}`, name: "Klant X", source: "google-ads", external_id: X };
    const metB = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA, accounts: [eigen,
      { agency_id: B, client_id: `gads-${Y}`, name: "Klant Y van B", source: "google-ads", external_id: Y },
      { agency_id: B, client_id: nieuwId(B, W), name: "Klant W van B", source: "google-ads", external_id: W }] });
    const zonderB = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA, accounts: [eigen] });
    const rMet = await leesAccountsVoorKeuze(metB as never, A, { credentials: credOk(null), lijst });
    const rZonder = await leesAccountsVoorKeuze(zonderB as never, A, { credentials: credOk(null), lijst });
    check("T-L4 geen signaal: het antwoord voor A is gelijk, of B de accounts heeft of niet", JSON.stringify(rMet) === JSON.stringify(rZonder), `${JSON.stringify(rMet)} | ${JSON.stringify(rZonder)}`);
    check("T-L4 ... ook het aantal lezingen op accounts", metB.lezingen.accounts === zonderB.lezingen.accounts, `${metB.lezingen.accounts} | ${zonderB.lezingen.accounts}`);
    check("T-L4 ... en de lezing filtert op het eigen bureau in de database",
      metB.schrijf.length === 0 && JSON.stringify(rMet).indexOf(B) === -1);
  }
  {
    nep.zet([tokenRegel, { naam: "403", past: (v) => v.url.includes("searchStream"), antwoord: { status: 403, tekst: '{"error":{"code":403,"status":"PERMISSION_DENIED","message":"token GEHEIM-AT-1 klant@example.com"}}' } }]);
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "9876543210" })], kluis: kluisA });
    const r = await leesAccountsVoorKeuze(db as never, A);
    await nep.wachtTotStil();
    check("T-L4 Google 403 -> 502", !r.ok && r.status === 502, JSON.stringify(r));
    check("T-L4 en geen geheim of ruwe tekst in het antwoord", !JSON.stringify(r).includes("GEHEIM") && !JSON.stringify(r).includes("@example.com"), JSON.stringify(r));
    check("T-L4 wel de code en status", !r.ok && r.error.includes("403") && r.error.includes("PERMISSION_DENIED"), JSON.stringify(r));
  }
  {
    const r = await leesMccKeuze(nepDb() as never, A, { credentials: credOk("2222222220"), lijst: lijstVan([manager("2222222220", "Hoofd"), manager(Z, "Ander"), klant(X, "x")], { afgekapt: true }) });
    check("T-L5 leesMccKeuze: managers, mccInLijst, afgekapt", r.ok && r.managers.length === 2 && r.mccInLijst === true && r.afgekapt && r.aantalRechtstreeks === 3, JSON.stringify(r));
    const r2 = await leesMccKeuze(nepDb() as never, A, { credentials: credOk("7777777777"), lijst: lijstVan([manager(Z)]) });
    check("T-L6 MCC niet (meer) in de lijst -> mccInLijst false", r2.ok && r2.mccInLijst === false);
    check("T-L7 geen geheim in het antwoord", !JSON.stringify(r).includes("GEHEIM"));
    // Een MCC buiten de eerste 100: staat in alleIds, niet bij de bekeken klanten. Dan is het geen
    // "staat niet in de lijst" (die waarschuwing klopte niet).
    const r3 = await leesMccKeuze(nepDb() as never, A, {
      credentials: credOk("8888888880"),
      lijst: async () => ({ klanten: [manager(Z), klant(X, "x")], afgekapt: true, overgeslagen: 0, gesloten: 2, alleIds: [Z, X, "8888888880"], onbekeken: ["8888888880"] }),
    });
    check("T-L8 MCC buiten de bekeken 100 -> mccInLijst true, gesloten doorgegeven", r3.ok && r3.mccInLijst === true && r3.gesloten === 2, JSON.stringify(r3));
    // Ronde 3: een opgeslagen MCC BINNEN de bekeken lijst dat gesloten is (of overgeslagen) staat in
    // alleIds maar niet bij de klanten. Dat is geen "buiten de 100": mccInLijst false, zodat de
    // waarschuwing blijft en de keuzelijst opengaat.
    const M = "1111111111", K = "2222222222";
    const r4 = await leesMccKeuze(nepDb() as never, A, {
      credentials: credOk(M),
      lijst: async () => ({ klanten: [klant(K, "k")], afgekapt: false, overgeslagen: 0, gesloten: 1, alleIds: [M, K], onbekeken: [] }),
    });
    check("T-L9 gesloten MCC binnen de bekeken lijst -> mccInLijst false", r4.ok && r4.mccInLijst === false, JSON.stringify(r4));
    const r5 = await leesMccKeuze(nepDb() as never, A, {
      credentials: credOk(M),
      lijst: async () => ({ klanten: [klant(K, "k")], afgekapt: false, overgeslagen: 1, gesloten: 0, alleIds: [M, K] }),
    });
    check("T-L10 overgeslagen MCC binnen de lijst, zonder onbekeken -> mccInLijst false", r5.ok && r5.mccInLijst === false, JSON.stringify(r5));
  }
  {
    // T-N13: listAccessibleCustomers geeft [MCC, gesloten account]; de query op het gesloten account
    // geeft CUSTOMER_NOT_ENABLED. Dat is zeker geen MCC: de lijst is volledig en er komt een
    // automatische keuze. Met de echte toegankelijkeKlanten achter de nep-fetch.
    await nep.wachtTotStil();
    const gesloten = "2222222229";
    nep.zet([tokenRegel,
      { naam: "lijst", past: (v) => v.url.endsWith("customers:listAccessibleCustomers"), antwoord: { json: { resourceNames: [`customers/${Z}`, `customers/${gesloten}`] } } },
      { naam: "klant", past: (v) => v.url.includes("googleAds:searchStream"), antwoord: (v) => v.url.includes(gesloten)
        ? { status: 403, tekst: '{"error":{"status":"PERMISSION_DENIED","details":[{"errors":[{"errorCode":{"authorizationError":"CUSTOMER_NOT_ENABLED"}}]}]}}' }
        : { json: [{ results: [{ customer: { id: Z, descriptiveName: "Het MCC", manager: true, status: "ENABLED" } }] }] } },
    ]);
    const db = nepDb({ koppelingen: [koppelingRij(A)], kluis: kluisA });
    let gezet: string | null = null;
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      credentials: credOk(null), zet: async (_d, _a, _p, id) => { gezet = id; return { ok: true } as never; },
    });
    await nep.wachtTotStil();
    check("T-N13 één MCC plus een gesloten account -> automatisch dat MCC", u === "automatisch" && gezet === Z, `${u} ${gezet}`);
  }

  // ── T-V keuzes valideren ──────────────────────────────────────────────────
  console.log("\nT-V valideerKeuzes");
  check("T-V1 lege lijst -> fout", !valideerKeuzes({ keuzes: [] }).ok);
  check("T-V1b geen body -> fout", !valideerKeuzes(null).ok && !valideerKeuzes("x").ok);
  check("T-V2 201 keuzes -> fout", !valideerKeuzes({ keuzes: Array.from({ length: 201 }, (_, i) => ({ customerId: String(1000000000 + i), actie: "nieuw" })) }).ok);
  { const r = valideerKeuzes({ keuzes: [{ customerId: "123-456-7890", actie: "nieuw" }] }); check("T-V3 streepjes -> genormaliseerd", r.ok && r.keuzes[0].customerId === "1234567890"); }
  check("T-V4 12345 -> fout", !valideerKeuzes({ keuzes: [{ customerId: "12345", actie: "nieuw" }] }).ok);
  check("T-V5 dubbel id -> fout", !valideerKeuzes({ keuzes: [{ customerId: X, actie: "nieuw" }, { customerId: `111-111-1111`, actie: "overslaan" }] }).ok);
  check("T-V6 actie verwijder -> fout", !valideerKeuzes({ keuzes: [{ customerId: X, actie: "verwijder" }] }).ok);
  {
    const r = valideerKeuzes({ agency_id: B, keuzes: [{ customerId: X, actie: "bestaand", clientId: "gads-ander", agency_id: B }] });
    check("T-V7 meegestuurde agency_id/clientId worden genegeerd", r.ok && JSON.stringify(r.keuzes) === JSON.stringify([{ customerId: X, actie: "bestaand" }]), JSON.stringify(r));
  }

  // ── T-K keuzes verwerken ──────────────────────────────────────────────────
  console.log("\nT-K verwerkAccountKeuzes");
  const basisRijen = () => [
    { agency_id: A, client_id: `gads-${X}`, name: "Klant X", source: "google-ads", external_id: X, sops_enabled: true },
    { agency_id: B, client_id: `gads-${Y}`, name: "Klant Y van B", source: "google-ads", external_id: Y, sops_enabled: true },
    { agency_id: A, client_id: `gads-${Z}`, name: "Klant Z", source: null, external_id: null, sops_enabled: true },
  ];
  const lijstK = { credentials: credOk("9999999990"), onderManager: async () => [klant(X, "X bv"), klant(Y, "Y bv"), klant(Z, "Z bv"), klant(W, "  W bv  ")] };
  const ctxA = { agencyId: A, scope: "all" as const };
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: W, actie: "nieuw" }], lijstK);
    const ins = db.schrijf.filter((s) => s.soort === "insert");
    check("T-K1 nieuw W -> toegevoegd met het nieuwe formaat gads-<nummer>-<bureausleutel>", r.ok && r.resultaten[0].uitkomst === "toegevoegd" && r.resultaten[0].clientId === nieuwId(A, W) && nieuwId(A, W) === `gads-${W}-aaaaaaaa`, JSON.stringify(r));
    check("T-K1 precies één insert met precies deze velden",
      ins.length === 1 && JSON.stringify(ins[0].payload) === JSON.stringify({ agency_id: A, client_id: nieuwId(A, W), name: "W bv", source: "google-ads", external_id: W, sops_enabled: false }),
      JSON.stringify(ins));
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: Y, actie: "nieuw" }], lijstK);
    check("T-K2 Y bij B -> voor A een EIGEN klant met een eigen klant-id", r.ok && r.resultaten[0].uitkomst === "toegevoegd" && r.resultaten[0].clientId === nieuwId(A, Y) && nieuwId(A, Y) !== `gads-${Y}`, JSON.stringify(r));
    check("T-K2 rij van B ongewijzigd (nooit verplaatsen)", JSON.stringify(db.tabellen.accounts.find((x) => x.client_id === `gads-${Y}`)) === JSON.stringify(basisRijen().find((x) => x.client_id === `gads-${Y}`)));
    check("T-K2 twee klanten op één account, elk bij een eigen bureau", db.tabellen.accounts.filter((x) => x.external_id === Y).map((x) => `${x.agency_id}|${x.client_id}`).sort().join() === [`${A}|${nieuwId(A, Y)}`, `${B}|gads-${Y}`].sort().join());
    const opAccounts = db.schrijf.filter((x) => x.tabel === "accounts");
    check("T-K2 op accounts precies één insert (de nieuwe klant van A)", opAccounts.length === 1 && opAccounts[0].soort === "insert" && opAccounts[0].payload.agency_id === A);
    check("T-K2 het antwoord noemt B niet", !JSON.stringify(r).includes(B) && !JSON.stringify(r).includes("van B"));
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: X, actie: "nieuw" }], lijstK);
    check("T-K3 X al bij A -> al_gekoppeld, geen schrijfactie", r.ok && r.resultaten[0].uitkomst === "al_gekoppeld" && db.schrijf.length === 0);
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: V, actie: "nieuw" }], lijstK);
    check("T-K4 V niet in de serverlijst -> niet_onder_mcc, geen schrijfactie", r.ok && r.resultaten[0].uitkomst === "niet_onder_mcc" && db.schrijf.length === 0);
  }
  {
    // Een klant van een ANDER bureau draagt al precies ons nieuwe id (de eerste 8 tekens van de bureau-id's botsen): de
    // insert botst op accounts_client_id_key, er is niets van ons, dus opnieuw met een langere sleutel.
    let eersteKeer = true;
    const db = nepDb({ accounts: basisRijen(), insertFout: (rij) => {
      if (!eersteKeer) return null;
      eersteKeer = false;
      db.tabellen.accounts.push({ agency_id: B, client_id: rij.client_id, name: "B", source: "google-ads", external_id: "1212121212" });
      return { code: "23505", message: "duplicate key" };
    } });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: W, actie: "nieuw" }], lijstK);
    check("T-K5a botsing van de sleutel met een ander bureau -> toegevoegd met 12 tekens", r.ok && r.resultaten[0].uitkomst === "toegevoegd" && r.resultaten[0].clientId === nieuwId(A, W, 12), JSON.stringify(r));
    check("T-K5a ... de rij van het andere bureau ongemoeid", db.tabellen.accounts.filter((x) => x.agency_id === B && x.client_id === nieuwId(A, W)).length === 1 && JSON.stringify(r).indexOf(B) === -1);
    const db2 = nepDb({ accounts: basisRijen(), insertFout: (rij) => {
      db2.tabellen.accounts.push({ agency_id: A, client_id: rij.client_id, name: "Ander tabblad", source: "google-ads", external_id: rij.external_id });
      return { code: "23505", message: "duplicate key" };
    } });
    const r2 = await verwerkAccountKeuzes(db2 as never, ctxA, [{ customerId: W, actie: "nieuw" }], lijstK);
    check("T-K5b 23505 en herlezing bij A -> al_gekoppeld", r2.ok && r2.resultaten[0].uitkomst === "al_gekoppeld", JSON.stringify(r2));
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: Z, actie: "bestaand" }], lijstK);
    const upd = db.schrijf.filter((s) => s.soort === "update");
    check("T-K6 bestaand Z -> gekoppeld", r.ok && r.resultaten[0].uitkomst === "gekoppeld" && r.resultaten[0].clientId === `gads-${Z}`, JSON.stringify(r));
    check("T-K6 update zet external_id en source, ZONDER sops_enabled", upd.length === 1 && JSON.stringify(upd[0].payload) === JSON.stringify({ external_id: Z, source: "google-ads" }), JSON.stringify(upd));
    check("T-K6 de rij houdt zijn sops_enabled", db.tabellen.accounts.find((x) => x.client_id === `gads-${Z}`)?.sops_enabled === true);
    const db2 = nepDb({ accounts: basisRijen() });
    const r2 = await verwerkAccountKeuzes(db2 as never, ctxA, [{ customerId: Z, actie: "nieuw" }], lijstK);
    check("T-K6b nieuw op een eigen rij zonder account -> gekoppeld (geen tweede rij)", r2.ok && r2.resultaten[0].uitkomst === "gekoppeld" && db2.schrijf.filter((s) => s.tabel === "accounts").every((s) => s.soort === "update"));
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: W, actie: "bestaand" }], lijstK);
    check("T-K7 bestaand zonder eigen rij gads-W -> klant_bezet, geen schrijfactie", r.ok && r.resultaten[0].uitkomst === "klant_bezet" && db.schrijf.length === 0);
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, { agencyId: A, scope: ["iets-anders"] }, [{ customerId: Z, actie: "bestaand" }], lijstK);
    check("T-K8 bestaand Z buiten de scope -> klant_bezet", r.ok && r.resultaten[0].uitkomst === "klant_bezet" && db.schrijf.length === 0);
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    await verwerkAccountKeuzes(db as never, ctxA, [
      { customerId: W, actie: "nieuw" }, { customerId: Z, actie: "bestaand" }, { customerId: Y, actie: "nieuw" }, { customerId: X, actie: "nieuw" },
    ], lijstK);
    // Alleen `accounts` geteld: sinds 8 december 2026 komt er na toevoegen/koppelen ook een geheugenrij bij.
    const opAccounts = db.schrijf.filter((s) => s.tabel === "accounts");
    // W nieuw, Z bestaand en Y (bij B) nu ook nieuw voor A: drie schrijfacties op accounts, alle van A.
    check("T-K9 er is geschreven", opAccounts.length === 3, JSON.stringify(db.schrijf.map((s) => s.tabel)));
    check("T-K9 elke schrijfactie draagt bureau A in payload of filter, nooit een ander",
      db.schrijf.every((s) => (s.payload.agency_id === A || s.filters.some(([k, , v]) => k === "agency_id" && v === A))
        && s.payload.agency_id !== B && !s.filters.some(([k, , v]) => k === "agency_id" && v !== A)), JSON.stringify(db.schrijf));
  }
  {
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: W, actie: "overslaan" }], lijstK);
    check("T-K10 overslaan -> overgeslagen, geen schrijfactie op accounts", r.ok && r.resultaten[0].uitkomst === "overgeslagen" && db.schrijf.filter((s) => s.tabel === "accounts").length === 0);
  }
  {
    const extra = "6666666666";
    const db = nepDb({ accounts: basisRijen(), insertFout: (rij) => rij.external_id === W ? { code: "XX000", message: `insert failed for "${W}" with GEHEIM` } : null });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: W, actie: "nieuw" }, { customerId: extra, actie: "nieuw" }],
      { ...lijstK, onderManager: async () => [klant(W, "w"), klant(extra, "e")] });
    check("T-K11 insertfout op W -> fout, de volgende gaat door", r.ok && r.resultaten[0].uitkomst === "fout" && r.resultaten[1].uitkomst === "toegevoegd", JSON.stringify(r));
    check("T-K11 de melding bevat geen SQL-tekst", r.ok && r.resultaten[0].melding === "Opslaan mislukt");
    check("T-K12 de hele uitkomst bevat geen GEHEIM-", !JSON.stringify(r).includes("GEHEIM"));
  }
  {
    const r = await verwerkAccountKeuzes(nepDb() as never, ctxA, [{ customerId: W, actie: "nieuw" }], { credentials: async () => ({ ok: false, status: 409, reden: "geen_bureaukoppeling", error: "Verbind" }) });
    check("T-K13 zonder bureaukoppeling -> 409, niets geschreven", !r.ok && r.status === 409);
  }
  {
    // Twee bureaus die elk het account in hun MCC zien: A voegt W toe, daarna B.
    const db = nepDb({ accounts: basisRijen() });
    const rA = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: W, actie: "nieuw" }], lijstK);
    const rijA = JSON.stringify(db.tabellen.accounts.find((x) => x.client_id === nieuwId(A, W)));
    const rB = await verwerkAccountKeuzes(db as never, { agencyId: B, scope: "all" }, [{ customerId: W, actie: "nieuw" }], lijstK);
    check("T-K14 hetzelfde account bij een tweede bureau -> een eigen klant met een ander klant-id",
      rA.ok && rB.ok && rB.resultaten[0].uitkomst === "toegevoegd" && rB.resultaten[0].clientId === nieuwId(B, W)
        && rA.resultaten[0].clientId !== rB.resultaten[0].clientId, JSON.stringify(rB));
    check("T-K14 twee rijen, één per bureau; de rij van A ongewijzigd (nooit verplaatsen)",
      db.tabellen.accounts.filter((x) => x.external_id === W).length === 2
        && JSON.stringify(db.tabellen.accounts.find((x) => x.client_id === nieuwId(A, W))) === rijA);
    check("T-K14 voor B was het account gewoon nieuw: hetzelfde antwoord als bij een account dat nergens staat",
      JSON.stringify(rB) === JSON.stringify(await verwerkAccountKeuzes(nepDb({ accounts: basisRijen() }) as never, { agencyId: B, scope: "all" }, [{ customerId: W, actie: "nieuw" }], lijstK)));
  }

  // ── T-K15 gesloten accounts ───────────────────────────────────────────────
  console.log("\nT-K15 gesloten accounts");
  {
    const C1 = "6100000001", C2 = "6100000002", S1 = "6100000003";
    const rijen = () => [
      ...basisRijen(),
      { agency_id: A, client_id: `gads-${C2}`, name: "Klant C2", source: null, external_id: null, sops_enabled: true },
    ];
    const deps = { credentials: credOk("9999999990"), onderManager: async () => [
      klant(C1, "Weg bv", { status: "CANCELED" }), klant(C2, "Dicht bv", { status: "CLOSED" }),
      klant(S1, "Opgeschort bv", { status: "SUSPENDED" }), klant(X, "X bv", { status: "CANCELED" }),
    ] };
    const db = nepDb({ accounts: rijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [
      { customerId: C1, actie: "nieuw" }, { customerId: C2, actie: "bestaand" }, { customerId: S1, actie: "nieuw" }, { customerId: X, actie: "nieuw" },
    ], deps);
    const uk = (id: string) => (r.ok ? r.resultaten.find((x) => x.customerId === id)?.uitkomst : undefined);
    check("T-K15a CANCELED + nieuw -> gesloten", uk(C1) === "gesloten", JSON.stringify(r));
    check("T-K15b CLOSED + bestaand (eigen rij zonder account) -> gesloten", uk(C2) === "gesloten");
    check("T-K15c SUSPENDED + nieuw -> toegevoegd (lezen werkt daar)", uk(S1) === "toegevoegd");
    check("T-K15d een al gekoppeld gesloten account blijft al_gekoppeld", uk(X) === "al_gekoppeld");
    const opAccounts = db.schrijf.filter((s) => s.tabel === "accounts");
    check("T-K15e alleen voor het opgeschorte account is geschreven",
      opAccounts.length === 1 && opAccounts[0].soort === "insert" && opAccounts[0].payload.external_id === S1, JSON.stringify(db.schrijf));
  }

  // ── T-K16 zonder MCC: de volledige lijst, niet alleen de eerste 100 ────────
  console.log("\nT-K16 zonder MCC, buiten de bekeken 100");
  {
    const VER = "7100000001", DICHT = "7100000002", VREEMD = "7100000003", MGR = "7100000004";
    const gevraagd: string[] = [];
    const deps: GoogleLijstDeps = {
      credentials: credOk(null),
      // Deze keer kwamen VER, DICHT en MGR niet bij de eerste 100 (Google garandeert geen volgorde).
      lijst: async () => ({ klanten: [klant(W, "w")], afgekapt: true, overgeslagen: 0, alleIds: [W, VER, DICHT, MGR] }),
      enkele: async (_c, id) => {
        gevraagd.push(id);
        if (id === DICHT) throw new Error('Google Ads API error (403): {"errorCode":{"authorizationError":"CUSTOMER_NOT_ENABLED"}}');
        if (id === MGR) return manager(MGR);
        return klant(id, "Ver bv");
      },
    };
    const db = nepDb({ accounts: basisRijen() });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [
      { customerId: VER, actie: "nieuw" }, { customerId: DICHT, actie: "nieuw" }, { customerId: VREEMD, actie: "nieuw" }, { customerId: MGR, actie: "nieuw" },
    ], deps);
    const uk = (id: string) => (r.ok ? r.resultaten.find((x) => x.customerId === id)?.uitkomst : undefined);
    check("T-K16a buiten de 100 maar in de volledige lijst -> gericht opgevraagd en toegevoegd", uk(VER) === "toegevoegd", JSON.stringify(r));
    check("T-K16b gericht opgevraagd en gesloten -> gesloten", uk(DICHT) === "gesloten");
    check("T-K16c niet in de volledige lijst -> niet_onder_mcc, en niet opgevraagd", uk(VREEMD) === "niet_onder_mcc" && !gevraagd.includes(VREEMD));
    check("T-K16d een manager wordt geen klant -> niet_onder_mcc", uk(MGR) === "niet_onder_mcc");
    const opAccounts = db.schrijf.filter((s) => s.tabel === "accounts");
    check("T-K16e alleen VER geschreven, voor bureau A", opAccounts.length === 1 && opAccounts[0].payload.external_id === VER && opAccounts[0].payload.agency_id === A);
    const r2 = await verwerkAccountKeuzes(nepDb({ accounts: basisRijen() }) as never, ctxA, [{ customerId: VER, actie: "nieuw" }],
      { ...deps, credentials: credOk("9999999990"), onderManager: async () => [klant(W, "w")] });
    check("T-K16f MET MCC geldt alleen de lijst onder het MCC", r2.ok && r2.resultaten[0].uitkomst === "niet_onder_mcc", JSON.stringify(r2));
  }

  // ── T-W MCC wijzigen ──────────────────────────────────────────────────────
  console.log("\nT-W wijzigMcc");
  const mccDeps = (db: ReturnType<typeof nepDb>) => ({
    credentials: credOk("2222222220"),
    lijst: lijstVan([manager("2222222220"), manager("3333333330"), klant(W, "w")]),
    onderManager: async (_c: GoogleAdsCredentials, m: string) => (m === "3333333330" ? [klant(Y, "y")] : [klant(X, "x")]),
    zet: async (_d: unknown, a: string, _p: unknown, id: string | null) => { db.tabellen.agency_connections[0].external_id = id; return { ok: a === A }; },
  });
  {
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "2222222220" })] });
    const r = await wijzigMcc(db as never, A, "4444444440", false, mccDeps(db));
    check("T-W1 MCC dat niet onder de managers staat -> 400", !r.ok && r.status === 400);
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "2222222220" })], accounts: [{ agency_id: A, client_id: `gads-${X}`, name: "Klant X", source: "google-ads", external_id: X }] });
    const r = await wijzigMcc(db as never, A, "3333333330", false, mccDeps(db));
    check("T-W2 eigen klant X niet onder 333 -> 409 met nietBereikbaar [X]", !r.ok && r.status === 409 && JSON.stringify(r.nietBereikbaar) === JSON.stringify([{ clientId: `gads-${X}`, naam: "Klant X" }]), JSON.stringify(r));
    check("T-W2 external_id ongewijzigd", db.tabellen.agency_connections[0].external_id === "2222222220");
    check("T-W2 de melding zegt dat de sync elke nacht misgaat", !r.ok && r.error.includes("elke nacht mis"));
    const r3 = await wijzigMcc(db as never, A, "3333333330", true, mccDeps(db));
    check("T-W3 met bevestig -> ok, external_id 333", r3.ok && db.tabellen.agency_connections[0].external_id === "3333333330", JSON.stringify(r3));
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A, { external_id: "2222222220" })] });
    const r = await wijzigMcc(db as never, A, null, false, mccDeps(db));
    check("T-W4 geen MCC, geen eigen klanten -> ok, external_id null", r.ok && r.mcc === null && db.tabellen.agency_connections[0].external_id === null);
  }
  {
    const db = nepDb({ koppelingen: [koppelingRij(A)] });
    const r = await wijzigMcc(db as never, A, "2222222220", false, { ...mccDeps(db), onderManager: async () => { throw new Error('Google Ads API error (401): {"error":{"status":"UNAUTHENTICATED","message":"GEHEIM-AT-1"}}'); } });
    check("T-W5 Google faalt -> 502 zonder geheim, niets gezet", !r.ok && r.status === 502 && !JSON.stringify(r).includes("GEHEIM") && db.tabellen.agency_connections[0].external_id === null, JSON.stringify(r));
  }

  // ── T-F veilige fout ──────────────────────────────────────────────────────
  console.log("\nT-F veiligeGoogleFout");
  {
    const f = veiligeGoogleFout(new Error('Google Ads API error (403): {"error":{"status":"PERMISSION_DENIED","details":[{"errors":[{"errorCode":{"authorizationError":"USER_PERMISSION_DENIED"}}]}],"message":"token GEHEIM-AT-1"}}'));
    check("T-F1 403 PERMISSION_DENIED USER_PERMISSION_DENIED, zonder geheim", f === "Google Ads-fout 403 PERMISSION_DENIED USER_PERMISSION_DENIED", f);
    check("T-F2 geen Error -> onbekend", veiligeGoogleFout("x") === "Google Ads-fout (onbekend)");
    const g = veiligeGoogleFout(new Error('Google OAuth2 token refresh failed: {"error": "invalid_grant", "error_description": "Token GEHEIM-RT-1 expired"}'));
    check("T-F3 token vernieuwen: alleen invalid_grant", g === "Google Ads-fout token vernieuwen mislukt invalid_grant", g);
    const h = veiligeGoogleFout(new Error("Google Ads API error (stream 7): PERMISSION_DENIED The caller GEHEIM@x.nl does not have permission"));
    check("T-F4 stroomfout: code en status, geen tekst", h === "Google Ads-fout stream 7 PERMISSION_DENIED", h);
    check("T-F5 hoogstens 200 tekens", veiligeGoogleFout(new Error(`(500) ${'"status":"A_B",'.repeat(5)}${Array.from({ length: 60 }, (_, i) => `"errorCode":{"x":"CODE_${"ABCDEFGHIJ"[i % 10]}${"ABCDEFGHIJ"[Math.floor(i / 10)]}"}`).join(",")}`)).length <= 200);
  }

  // ── T-W6 een MCC buiten de eerste 100 ─────────────────────────────────────
  console.log("\nT-W6 MCC buiten de bekeken 100");
  {
    const VER = "8800000001", GEEN_MGR = "8800000002", ONBEKEND = "8800000003";
    const gevraagd: string[] = [];
    const deps = (db: ReturnType<typeof nepDb>) => ({
      credentials: credOk(null),
      lijst: async () => ({ klanten: [klant(W, "w")], afgekapt: true, overgeslagen: 0, alleIds: [W, VER, GEEN_MGR] }),
      enkele: async (_c: GoogleAdsCredentials, id: string) => { gevraagd.push(id); return id === VER ? manager(VER) : klant(id, "geen mcc"); },
      onderManager: async () => [klant(W, "w")],
      zet: async (_d: unknown, _a: string, _p: unknown, id: string | null) => { db.tabellen.agency_connections[0].external_id = id; return { ok: true }; },
    });
    const db = nepDb({ koppelingen: [koppelingRij(A)] });
    const r = await wijzigMcc(db as never, A, VER, false, deps(db));
    check("T-W6a MCC in de volledige lijst, buiten de 100, en een manager -> ok", r.ok && db.tabellen.agency_connections[0].external_id === VER, JSON.stringify(r));
    const db2 = nepDb({ koppelingen: [koppelingRij(A)] });
    const r2 = await wijzigMcc(db2 as never, A, GEEN_MGR, false, deps(db2));
    check("T-W6b buiten de 100 maar geen manager -> 400, niets gezet", !r2.ok && r2.status === 400 && db2.tabellen.agency_connections[0].external_id === null);
    const db3 = nepDb({ koppelingen: [koppelingRij(A)] });
    const r3 = await wijzigMcc(db3 as never, A, ONBEKEND, false, deps(db3));
    check("T-W6c niet in de volledige lijst -> 400 en niet bij Google opgevraagd", !r3.ok && r3.status === 400 && !gevraagd.includes(ONBEKEND));
    // Zonder MCC: een eigen klant buiten de bekeken 100 is wel bereikbaar (geen valse nietBereikbaar).
    const db4 = nepDb({ koppelingen: [koppelingRij(A, { external_id: VER })], accounts: [{ agency_id: A, client_id: `gads-${GEEN_MGR}`, name: "Ver weg", source: "google-ads", external_id: GEEN_MGR }] });
    const r4 = await wijzigMcc(db4 as never, A, null, false, deps(db4));
    check("T-W6d naar geen MCC: eigen klant buiten de 100 telt als bereikbaar", r4.ok, JSON.stringify(r4));
  }

  // ── T-R / T-CB de bron van routes en callback ─────────────────────────────
  console.log("\nT-R routes, T-CB callback (bron)");
  for (const pad of ["app/api/connections/google-ads/mcc/route.ts", "app/api/connections/google-ads/accounts/route.ts"]) {
    const bron = zonderCommentaar(lees(pad));
    check(`T-R1 ${pad}: geen bureau uit querystring of body`, !/searchParams\.get\(\s*["']agency/.test(bron) && !/\b(?:body|invoer)\??\.(?:agency_id|agencyId|bureau)\b/.test(bron));
    const handlers = [...bron.matchAll(/export\s+async\s+function\s+(GET|POST|PUT)\b/g)];
    check(`T-R1 ${pad}: heeft handlers`, handlers.length === 2);
    handlers.forEach((h, i) => {
      const tekst = bron.slice(h.index!, handlers[i + 1]?.index ?? bron.length);
      const toegang = tekst.indexOf("toegangGoogleAccountkeuze(");
      const json = tekst.indexOf("request.json(");
      check(`T-R1 ${pad} ${h[1]}: toegang eerst, vóór de body`, toegang > 0 && (json === -1 || toegang < json));
    });
    check(`T-R2 ${pad}: niets uit credentialsUitOmgeving`, !bron.includes("credentialsUitOmgeving"));
    check(`T-R3 ${pad}: geen token in het antwoord`, !/refreshToken|credentials\s*:/.test(bron));
  }
  {
    const cb = zonderCommentaar(lees("app/api/oauth/[provider]/callback/route.ts"));
    const bewaar = cb.indexOf("await bewaarKoppeling(");
    const bepaal = cb.indexOf("bepaalMccNaKoppelen(");
    const leesK = cb.indexOf("leesKoppeling(");
    check("T-CB1 bepaalMccNaKoppelen( staat ná await bewaarKoppeling(", bewaar > 0 && bepaal > bewaar);
    check("T-CB3 leesKoppeling( staat vóór await bewaarKoppeling(", leesK > 0 && leesK < bewaar);
    const tak = cb.indexOf('if (provider === "google_ads") {', bewaar);
    const takEind = cb.indexOf("return res;", tak);
    const mccRedirect = cb.indexOf("google_mcc=");
    check("T-CB2 google_mcc= staat één keer, binnen de google_ads-tak", cb.split("google_mcc=").length === 2 && tak > 0 && mccRedirect > tak && mccRedirect < takEind);
    check("T-CB4 bepaalMccNaKoppelen alleen binnen die tak", cb.split("bepaalMccNaKoppelen(").length === 2 && bepaal > tak && bepaal < takEind);
    check("T-CB5 agencyId komt alleen uit user.agencyIds[0] (geen state-parsing)",
      (cb.match(/\bagencyId\s*=/g) ?? []).length === 1 && /const agencyId = user\.agencyIds\[0\];/.test(cb) && !/JSON\.parse\(\s*state/.test(cb));
    const ervoor = cb.slice(Math.max(0, bepaal - 120), bepaal);
    const erna = cb.slice(bepaal, bepaal + 160);
    check("T-CB6 de aanroep staat in een eigen try met een catch die 'onbekend' geeft (nooit naar markeerKoppelingFout)",
      /try\s*\{\s*mcc\s*=\s*await\s*$/.test(ervoor) && /\}\s*catch\s*\{\s*mcc\s*=\s*"onbekend";/.test(erna), JSON.stringify(ervoor + "|" + erna));
    check("T-CB7 alleen met precies één bureau", /if\s*\(user\.agencyIds\.length === 1\)/.test(cb.slice(tak, takEind)));
    check("T-CB8 het vorige MCC gaat mee in bewaarKoppeling, alleen voor google_ads",
      /\.\.\.\(provider === "google_ads" \? \{ externalId: vorigeMcc \} : \{\}\)/.test(cb));
    check("T-CB9 de Meta-tak staat nog vóór de algemene bewaarKoppeling", cb.indexOf("bewaarMetaKoppeling(") > 0 && cb.indexOf("bewaarMetaKoppeling(") < bewaar);
    check("T-CB10 meer dan één bureau -> google_mcc=meer_bureaus (niet onbekend)",
      /let mcc: MccUitkomst = user\.agencyIds\.length === 1 \? "onbekend" : "meer_bureaus";/.test(cb.slice(tak, takEind)));
  }

  // ── T-X teksten ───────────────────────────────────────────────────────────
  console.log("\nT-X teksten");
  check("T-X1 leesMccUitkomst laat alleen de vaste set door", leesMccUitkomst("automatisch") === "automatisch" && leesMccUitkomst("<script>") === null && leesMccUitkomst(null) === null);
  check("T-X2 elke uitkomst heeft een bannertekst", MCC_UITKOMSTEN.every((u) => mccBanner(u).tekst.startsWith("Google Ads is verbonden")));
  check("T-X3 vorige_onbereikbaar en kiezen zijn amber, automatisch niet", mccBanner("vorige_onbereikbaar").let_op && mccBanner("kiezen").let_op && !mccBanner("automatisch").let_op);
  check("T-X4 keuze open bij kiezen, onbekend, vorige_onbereikbaar; dicht bij automatisch",
    mccKeuzeOpenNaKoppelen("kiezen") && mccKeuzeOpenNaKoppelen("onbekend") && mccKeuzeOpenNaKoppelen("vorige_onbereikbaar") && !mccKeuzeOpenNaKoppelen("automatisch") && !mccKeuzeOpenNaKoppelen(null));
  check("T-X5 sync-belofte: 1 klant 'bij de volgende dagelijkse synchronisatie (tussen 01:00 en 03:00 in de tijdzone van het account)'", syncBelofte(1).startsWith("Deze klant wordt bij de volgende dagelijkse synchronisatie ('s nachts tussen 01:00 en 03:00 in de tijdzone van het account)"), syncBelofte(1));
  check("T-X6 sync-belofte: veel klanten 'de komende dagen', geen 'volgende'", syncBelofte(200).includes("komende dagen") && !syncBelofte(200).includes("volgende dagelijkse"));
  check("T-X7 sync-belofte boven de grens van alle-tegelijk noemt de grens", syncBelofte(MAX_SYNC_ALLE + 1).includes(`tot ${MAX_SYNC_ALLE}`));
  check("T-X8 id met streepjes", googleIdMetStreepjes("1234567890") === "123-456-7890" && googleIdMetStreepjes("abc") === "abc");
  check("T-X9 meer_bureaus: amber, vraagt NIET om te kiezen, keuze dicht",
    mccBanner("meer_bureaus").let_op && !/Kies hieronder/.test(mccBanner("meer_bureaus").tekst) && mccBanner("meer_bureaus").tekst.includes("meer dan één bureau")
      && !mccKeuzeOpenNaKoppelen("meer_bureaus"), mccBanner("meer_bureaus").tekst);
  check("T-X10 onbekend zegt 'kijk na', niet 'kies je MCC' (het MCC kan al gezet zijn)",
    !mccBanner("onbekend").tekst.includes("Kies hieronder je MCC") && mccBanner("onbekend").tekst.includes("kijk hieronder"), mccBanner("onbekend").tekst);
  check("T-X11 lege lijst zonder MCC maar met managers: kies eerst je MCC, geen herkoppeladvies",
    legeAccountsTekst(null, 2).includes("Kies hierboven je MCC") && !/ontkoppel|verbind opnieuw/.test(legeAccountsTekst(null, 2)));
  check("T-X12 lege lijst zonder managers, of onder een gezet MCC: wel het herkoppeladvies",
    legeAccountsTekst(null, 0).includes("verbind opnieuw") && legeAccountsTekst("1234567890", 3).includes("Onder dit MCC") && legeAccountsTekst("1234567890", 3).includes("verbind opnieuw"));
  check("T-X13 zoeken: een naam met een streepje is te vinden", pastBijZoek("Groen-Tech BV", "1234567890", "groen-tech"));
  check("T-X14 zoeken: id met streepjes, leeg, en geen valse treffer",
    pastBijZoek("x", "1234567890", "123-456") && pastBijZoek("x", "1234567890", "  ") && !pastBijZoek("Groen BV", "1234567890", "rood") && !pastBijZoek("Groen BV", "1234567890", "-"));
  {
    const t = opslaanSamenvatting({ toegevoegd: 200, gekoppeld: 0, mislukt: 0 }, { fout: "Er ging iets mis (HTTP 502)", nietVerstuurd: 250 });
    check("T-X15 gestopt opslaan noemt hoeveel er niet verstuurd zijn en dat ze klaarstaan",
      t.startsWith("Opslaan gestopt: Er ging iets mis (HTTP 502).") && t.includes("200 toegevoegd") && t.includes("250 keuzes zijn niet verstuurd") && t.includes("Opslaan opnieuw"), t);
    check("T-X15b zonder stop alleen de telling", opslaanSamenvatting({ toegevoegd: 1, gekoppeld: 2, mislukt: 3 }, null) === "1 toegevoegd, 2 gekoppeld, 3 niet gelukt.");
  }
  check("T-X16 zoekveld pas boven 10 regels", !zoekveldNodig(0) && !zoekveldNodig(10) && zoekveldNodig(11) && zoekveldNodig(50));

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
