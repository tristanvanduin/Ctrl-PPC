// Google Ads-accounts automatisch toevoegen (besluit eigenaar 8 december 2026): het MCC-besluit, de
// ontdekking na koppelen en 's nachts, het geheugen (migratie 124) en de beperkte modus zonder, de quota,
// de routes en de teksten. Draaien: tsx --tsconfig ./tsconfig.json lib/tenancy/__google_automatisch_test.ts
//
// De testlijst uit de bouwspecificatie (docs/google-accountkeuze.md, "Automatisch toevoegen"):
//   T-AM besluitMccAutomatisch (puur)            T-AN bepaalMccNaKoppelen met de hiërarchie
//   T-AF filter actief + kosten, T-AG de Google-lezers achter een nep-fetch
//   T-AO de ontdekking na koppelen               T-AA nachtelijk toevoegen en markeren
//   T-AS niet meer in de sync                    T-AK overgeslagen blijft overgeslagen, uitzetten
//   T-AQ quota                                   T-AB een fout maakt de koppeling niet kapot
//   T-AR routes, T-AX teksten en bron
// Plus de bevindingen van de review: T-AT een bestaand bureau (geen overgang, besluit eigenaar), T-AV een verwijderde
// klant wordt niet opnieuw geclaimd, T-AW een klik van een mens tussen lezen en schrijven gaat voor, T-AD één
// deadline, T-AE de stroomonderbreker op RESOURCE_EXHAUSTED, T-AC hoogstens n eerste syncs per nacht, T-AY een
// bevestigde MCC-wissel markeert, T-AZ zonder MCC een gesloten klant als gesloten, T-AU de knoprem.
// De tweede review (T-B1 ... T-B17, één blok per bevinding): de massarem in de stand, de beperkte tekst, de
// kostenfout-volgorde, de rem voor elke aanleiding, eerste syncs alleen zonder poging, de lijstoperaties in het
// nachtbudget, de teksten. De derde review (T-C) en het besluit van 8 december 2026 (T-D): geen overgang, en de
// knoprem kijkt naar de hele MCC-keuze (MCC en bron). De vierde review (T-E): de massarem telt alleen de klanten
// die nog in de sync staan, en MCC kiezen legt 's nachts een poging vast (de volgorde van de nacht).
// Geen netwerk: Google via deps of de nep-fetch van de kettingtests; de database is een nep.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel } from "../sync/__nep_api";
import { FakeSupabase } from "../decision/__fake_supabase";
import { syncClient } from "../sync/orchestrator";
import { WEKELIJKSE_EENHEID_NAMEN, weekdagVanKlant, dagIndex, HISTORIE_MAANDEN } from "../sync/wekelijkse-laag";

/** Een moment (08:20 UTC, december 2026) dat NIET op de weekdag van de wekelijkse laag van dit account valt. */
function opAndereDag(clientId: string): Date {
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.UTC(2026, 11, 7 + i, 8, 20));
    if (dagIndex(d) !== weekdagVanKlant(clientId)) return d;
  }
  throw new Error("onmogelijk");
}
import { begrensOpQuotumdag } from "../sync/nacht-tijdzone";
import { NACHTSYNC_SCHEMA, ONTDEKKING_SCHEMA } from "../sync/quotum";
import { ONTDEKKING_VENSTER, NACHT_VAN_UUR } from "../sync/nacht-tijdzone";
import { zonderCommentaar } from "../auth/__route_bron_hulp";
import { isCronPath } from "../auth/roles";
import type { AuthUser } from "../auth/server";
import { hierarchieOnderManager, kostenLaatsteDagen, type GoogleAdsCredentials, type GoogleKlantKeuze } from "../api/google-ads";
import {
  besluitMcc, besluitMccAutomatisch, bepaalMccNaKoppelen, leesAccountsVoorKeuze, leesMccKeuze, toegangGoogleAccountkeuze,
  valideerKeuzes, verwerkAccountKeuzes, wijzigMcc, GEEN_GEHEUGEN_MELDING, MAX_MANAGERS_HIERARCHIE,
  type BureauCredUitkomst, type MccHierarchie,
} from "./google-accountkeuze";
import {
  automatischNaKoppelen, beoordeelVoorAutomatisch, kostenVenster, leesAanleiding, ontdekAlleBureaus, ontdekGoogleAccounts,
  eersteSyncVolgorde, keuzeBron, klantgrensVoor, teMarkerenVerdwenen, MAX_KOSTENCHECKS, type OntdekDeps, type OntdekUitkomst,
} from "./google-automatisch";
import { MAX_GOOGLE_KLANTEN_AANMELDBUREAU } from "./aanmelden";
import {
  automatischFoutTekst, automatischSamenvatting, mccBanner, mccKeuzeOpenNaKoppelen, mccKeuzeTekst,
  moetAutomatischNaKoppelen, BESTAANDE_KLANTEN_BINNEN_QUOTA, EERSTE_SYNC_NACHT_AANDEEL, GOOGLE_DAGQUOTA,
  MAX_SYNC_ALLE, OVERDAG_SYNCS_PER_DAG, MAX_EERSTE_SYNCS_PER_NACHT, MAX_KOSTENCHECKS_PER_NACHT, OPERATIES_EERSTE_SYNC_GEMETEN,
  LIJST_MAX_OPERATIES, MAX_ONTDEK_OPERATIES_PER_NACHT, inStapTwee, mccRegelTekst, overgeslagenReden, standSamenvatting, syncBelofte,
  OPERATIES_NACHTSYNC_GEMETEN, OPERATIES_NACHTSYNC_INCREMENTEEL_GEMETEN, OPERATIES_PER_NACHTSYNC, OPERATIES_PER_PMAX_CAMPAGNE, OPERATIES_PMAX_PLAATSINGEN_EXTRA, OPERATIES_PER_SYNC,
  AANGENOMEN_PMAX_CAMPAGNES,
} from "./google-accountkeuze-tekst";
import { synckandidaten } from "./klanten";
import { MCC_UITKOMSTEN } from "./google-accountkeuze";
import { nepDb, type Rij } from "./__nep_db_google";
import { zetMccKeuze, type GeheugenRij } from "./google-geheugen";
import { EERSTE_SYNC_MARGE_MS, EERSTE_SYNC_PER_DAG, EERSTE_SYNC_PER_KEER, type EersteSyncPlan } from "../sync/eerste-sync";
import { googleKlantIdVoorNieuweKlant } from "./google-klant-id";

const { check, uitslag } = maakCheck();
const wortel = join(import.meta.dirname, "..", "..");
const lees = (rel: string) => readFileSync(join(wortel, rel), "utf8");

process.env.GOOGLE_ADS_CLIENT_ID = "client-id";
process.env.GOOGLE_ADS_CLIENT_SECRET = "client-secret";
delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
delete process.env.GOOGLE_ADS_REFRESH_TOKEN;
delete process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID;

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
// Managers en accounts (spec §5): Z, Y, W managers; a ... accounts.
const Z = "1111111111", Y = "2222222222", W = "3333333333";
const [a, b, c, d, e, f] = ["4000000001", "4000000002", "4000000003", "4000000004", "4000000005", "4000000006"];
const MCC = "9999999990";
const NU = new Date("2026-12-08T03:00:00Z");

function K(id: string, extra: Partial<GoogleKlantKeuze> = {}): GoogleKlantKeuze {
  return { customerId: id, naam: `Account ${id}`, valuta: "EUR", tijdzone: "Europe/Amsterdam", status: "ENABLED", isManager: false, isTestaccount: false, ...extra };
}
const M = (id: string) => K(id, { isManager: true, naam: `MCC ${id}` });
const H = (submanagers: string[], actieveKlanten: number, totaalKlanten: number, klantIds: string[] = []): MccHierarchie => ({ submanagers, actieveKlanten, totaalKlanten, klantIds });

const CRED: GoogleAdsCredentials = { clientId: "c", clientSecret: "s", refreshToken: "GEHEIM-RT-1", developerToken: "GEHEIM-DEV" };
const credOk = (mcc: string | null) => async () => ({ ok: true, credentials: { ...CRED, managerCustomerId: mcc ?? undefined }, mcc }) as BureauCredUitkomst;

/** Een eigen Google-klant in accounts. */
const eigen = (agencyId: string, id: string, naam = `Klant ${id}`): Rij => ({ agency_id: agencyId, client_id: `gads-${id}`, name: naam, source: "google-ads", external_id: id, sops_enabled: false });
/** Een geheugenrij zoals de database hem heeft. */
const gRij = (agencyId: string, id: string, stand: string, bron = "automatisch", extra: Rij = {}): Rij => ({
  agency_id: agencyId, customer_id: id, stand, bron, reden: null, naam: null, google_status: null, kosten_90d_micros: null,
  kosten_gecontroleerd_at: null, bijgewerkt_at: "2026-12-01T00:00:00Z", bijgewerkt_door: null, ...extra,
});
const koppeling = (agencyId: string, extra: Rij = {}): Rij => ({
  agency_id: agencyId, provider: "google_ads", external_id: null, token_ref: "vault-ref", scopes: ["https://www.googleapis.com/auth/adwords"],
  status: "actief", expires_at: null, connected_at: "2026-12-08T00:00:00Z", last_refreshed_at: null, last_error: null, ...extra,
});
const keuzeVan = (db: ReturnType<typeof nepDb>, agencyId: string, id: string) =>
  db.tabellen.google_account_keuzes.find((r) => r.agency_id === agencyId && r.customer_id === id);
const opAccounts = (db: ReturnType<typeof nepDb>) => db.schrijf.filter((s) => s.tabel === "accounts");

/** Deps voor een ontdekking: met MCC onder (alle accounts onder het MCC), anders lijst. Kosten standaard 12 euro. */
function deps(o: {
  mcc?: string | null; onder?: GoogleKlantKeuze[]; lijst?: OntdekDeps["lijst"];
  kosten?: OntdekDeps["kosten"]; extra?: Partial<OntdekDeps>;
} = {}): OntdekDeps {
  const mcc = o.mcc === undefined ? MCC : o.mcc;
  return {
    credentials: credOk(mcc),
    onderManager: async () => o.onder ?? [],
    lijst: o.lijst ?? (async () => ({ klanten: o.onder ?? [], afgekapt: false, overgeslagen: 0 })),
    kosten: o.kosten ?? (async () => 12_000_000),
    bureauSlug: async () => "tristan-performance",
    ...o.extra,
  };
}
const ontdek = (db: ReturnType<typeof nepDb>, agencyId: string, d: OntdekDeps, extra: Partial<Parameters<typeof ontdekGoogleAccounts>[2]> = {}) =>
  ontdekGoogleAccounts(db as never, agencyId, { aanleiding: "koppelen", nu: NU, deps: d, ...extra });
const ok = (u: OntdekUitkomst) => (u.ok ? u : null);

function gebruiker(role: AuthUser["role"], agencyIds: string[]): AuthUser {
  return { id: "u1", email: null, role, scope: "all", capabilities: [], agencyIds, lidmaatschappen: agencyIds.map((agencyId) => ({ agencyId, rol: role })), isPlatform: false };
}

async function main(): Promise<void> {
  wisKanaalEnv();

  // ── T-AM besluitMccAutomatisch (puur) ─────────────────────────────────────
  console.log("T-AM besluitMccAutomatisch");
  {
    const gevallen: [string | null, string[], { heeftKlanten: boolean; onvolledig: boolean }][] = [];
    for (const v of [null, Z, "999"]) for (const m of [[], [Z], [Z, Y]]) for (const hk of [false, true]) for (const ov of [false, true]) gevallen.push([v, m, { heeftKlanten: hk, onvolledig: ov }]);
    const afwijkend = gevallen.filter(([v, m, o]) => {
      const x = besluitMcc(v, m, o), y = besluitMccAutomatisch(v, m, o);
      return x.uitkomst !== y.uitkomst || JSON.stringify(x.schrijf) !== JSON.stringify(y.schrijf);
    });
    check("T-AM1 zonder hiërarchie gelijk aan besluitMcc in elke combinatie", afwijkend.length === 0, JSON.stringify(afwijkend));
  }
  const vol = (m: Record<string, MccHierarchie>) => new Map(Object.entries(m));
  {
    const r = besluitMccAutomatisch(Z, [Y], { hierarchie: vol({ [Y]: H([], 3, 3) }) });
    check("T-AM2 vorige gezet, niet in de lijst -> vorige_onbereikbaar, niets", r.uitkomst === "vorige_onbereikbaar" && r.schrijf === null && r.reden === null, JSON.stringify(r));
  }
  { const r = besluitMccAutomatisch(null, [Z]); check("T-AM3 één manager, geen klanten -> automatisch, enige", r.uitkomst === "automatisch" && r.schrijf?.externalId === Z && r.reden === "enige"); }
  {
    const r = besluitMccAutomatisch(null, [Z, Y], { hierarchie: vol({ [Z]: H([Y], 2, 2), [Y]: H([], 1, 1) }) });
    check("T-AM4 Y onder Z -> automatisch Z, hoogste", r.uitkomst === "automatisch" && r.schrijf?.externalId === Z && r.reden === "hoogste", JSON.stringify(r));
  }
  {
    const r = besluitMccAutomatisch(null, [Z, Y, W], { hierarchie: vol({ [Z]: H([Y], 5, 5), [Y]: H([], 2, 2), [W]: H([], 9, 9) }) });
    check("T-AM5 twee top (Z, W), W meer actief -> W, meeste_klanten, 1 ander", r.uitkomst === "automatisch" && r.schrijf?.externalId === W && r.reden === "meeste_klanten" && r.andereTopMccs === 1, JSON.stringify(r));
  }
  {
    const r = besluitMccAutomatisch(null, [Z, W], { hierarchie: vol({ [Z]: H([], 4, 6), [W]: H([], 4, 5) }) });
    check("T-AM6 gelijk actief, Z meer totaal -> Z", r.schrijf?.externalId === Z && r.reden === "meeste_klanten", JSON.stringify(r));
  }
  {
    const r = besluitMccAutomatisch(null, [W, Z], { hierarchie: vol({ [Z]: H([], 4, 5), [W]: H([], 4, 5) }) });
    check("T-AM7 gelijk actief en totaal -> de laagste id (Z)", r.schrijf?.externalId === Z, JSON.stringify(r));
  }
  { const r = besluitMccAutomatisch(null, [Z, Y], { hierarchie: vol({ [Z]: H([], 1, 1) }) }); check("T-AM8 hiërarchie mist Y -> kiezen", r.uitkomst === "kiezen" && r.schrijf === null); }
  { const r = besluitMccAutomatisch(null, [Z, Y], { onvolledig: true, hierarchie: vol({ [Z]: H([Y], 1, 1), [Y]: H([], 1, 1) }) }); check("T-AM9 onvolledig -> kiezen", r.uitkomst === "kiezen"); }
  { const r = besluitMccAutomatisch(null, [Z], { heeftKlanten: true, eigenExternIds: [a], hierarchie: vol({ [Z]: H([], 2, 2, [a, b]) }) }); check("T-AM10 eigen klant onder de enige manager -> automatisch, enige", r.uitkomst === "automatisch" && r.reden === "enige"); }
  { const r = besluitMccAutomatisch(null, [Z], { heeftKlanten: true, eigenExternIds: [a], hierarchie: vol({ [Z]: H([], 1, 1, [b]) }) }); check("T-AM11 eigen klant valt erbuiten -> kiezen", r.uitkomst === "kiezen"); }
  {
    const r = besluitMccAutomatisch(null, [Z, W], { heeftKlanten: true, eigenExternIds: [a], hierarchie: vol({ [Z]: H([], 1, 1, [a]), [W]: H([], 9, 9, [b]) }) });
    check("T-AM12 W gekozen op aantal, eigen klant alleen onder Z -> kiezen (regel 11)", r.uitkomst === "kiezen", JSON.stringify(r));
  }
  { const r = besluitMccAutomatisch(null, []); check("T-AM13 geen managers -> geen", r.uitkomst === "geen" && r.schrijf === null); }
  { const r = besluitMccAutomatisch(null, [Z, Y], { hierarchie: vol({ [Z]: H([Y], 1, 1), [Y]: H([Z], 1, 1) }) }); check("T-AM14 kring -> kiezen", r.uitkomst === "kiezen"); }
  { const r = besluitMccAutomatisch(null, [Z], { bewustGeen: true }); check("T-AM15 de gebruiker koos bewust geen MCC -> geen, niets", r.uitkomst === "geen" && r.schrijf === null); }

  // ── T-AN bepaalMccNaKoppelen met de hiërarchie ────────────────────────────
  console.log("\nT-AN bepaalMccNaKoppelen");
  {
    const db = nepDb({ koppelingen: [koppeling(A)] });
    const keuzes: unknown[] = [];
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      credentials: credOk(null), lijst: async () => ({ klanten: [M(Z), M(Y)], afgekapt: false, overgeslagen: 0 }),
      hierarchie: async (_c, m) => (m === Z ? { submanagers: [Y], klanten: [] } : { submanagers: [], klanten: [] }),
      mccKeuze: async (_d, _a, k) => { keuzes.push(k); return { ok: true }; },
    });
    check("T-AN1 twee managers, Y onder Z -> automatisch, external_id Z", u === "automatisch" && db.tabellen.agency_connections[0].external_id === Z, u);
    check("T-AN1 zetMccKeuze met bron automatisch, reden hoogste", JSON.stringify(keuzes) === JSON.stringify([{ mcc: Z, bron: "automatisch", reden: "hoogste", andereTopMccs: 0 }]), JSON.stringify(keuzes));
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A)] });
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      credentials: credOk(null), lijst: async () => ({ klanten: [M(Z), M(Y)], afgekapt: false, overgeslagen: 0 }),
      hierarchie: async (_c, m) => { if (m === Y) throw new Error("Google Ads API error (500)"); return { submanagers: [Y], klanten: [] }; },
    });
    check("T-AN2 hiërarchie faalt voor Y -> kiezen, niets op agency_connections", u === "kiezen" && db.schrijf.filter((s) => s.tabel === "agency_connections").length === 0, u);
  }
  {
    let gevraagd = 0;
    const managers = Array.from({ length: MAX_MANAGERS_HIERARCHIE + 1 }, (_, i) => M(String(5000000000 + i)));
    const u = await bepaalMccNaKoppelen(nepDb({ koppelingen: [koppeling(A)] }) as never, A, null, {
      credentials: credOk(null), lijst: async () => ({ klanten: managers, afgekapt: false, overgeslagen: 0 }),
      hierarchie: async () => { gevraagd++; return { submanagers: [], klanten: [] }; },
    });
    check("T-AN3 21 managers -> kiezen, hiërarchie niet gevraagd", u === "kiezen" && gevraagd === 0, `${u} ${gevraagd}`);
  }
  {
    let gevraagd = 0;
    const u = await bepaalMccNaKoppelen(nepDb({ koppelingen: [koppeling(A, { external_id: Z })] }) as never, A, Z, {
      credentials: credOk(Z), lijst: async () => ({ klanten: [M(Z), M(Y)], afgekapt: false, overgeslagen: 0 }),
      hierarchie: async () => { gevraagd++; return { submanagers: [], klanten: [] }; },
    });
    check("T-AN4 vorige Z in de lijst -> behouden, hiërarchie niet gevraagd", u === "behouden" && gevraagd === 0, u);
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A)] });
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      credentials: credOk(null), lijst: async () => ({ klanten: [M(Z)], afgekapt: false, overgeslagen: 0 }),
      mccKeuze: async () => { throw new Error("database weg"); },
    });
    const db2 = nepDb({ koppelingen: [koppeling(A)], ontbrekend: ["google_ontdekking_stand"] });
    const u2 = await bepaalMccNaKoppelen(db2 as never, A, null, { credentials: credOk(null), lijst: async () => ({ klanten: [M(Z)], afgekapt: false, overgeslagen: 0 }) });
    check("T-AN5 zetMccKeuze gooit / tabel ontbreekt -> automatisch blijft, MCC staat",
      u === "automatisch" && db.tabellen.agency_connections[0].external_id === Z && u2 === "automatisch" && db2.tabellen.agency_connections[0].external_id === Z, `${u} ${u2}`);
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A)], accounts: [eigen(A, a)] });
    let klaar = false;
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      budgetMs: 100, credentials: credOk(null), lijst: async () => ({ klanten: [M(Z)], afgekapt: false, overgeslagen: 0 }),
      hierarchie: async () => { await new Promise((r) => setTimeout(r, 300)); klaar = true; return { submanagers: [], klanten: [K(a)] }; },
    });
    await new Promise((r) => setTimeout(r, 300));
    check("T-AN6 trage hiërarchie, budget 100 ms -> onbekend, en daarna niets geschreven",
      u === "onbekend" && klaar && db.tabellen.agency_connections[0].external_id === null && db.schrijf.filter((s) => s.tabel === "agency_connections").length === 0, u);
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A)], accounts: [eigen(A, a)] });
    const u = await bepaalMccNaKoppelen(db as never, A, null, {
      credentials: credOk(null), lijst: async () => ({ klanten: [M(Z)], afgekapt: false, overgeslagen: 0 }),
      hierarchie: async () => ({ submanagers: [], klanten: [K(a)] }),
    });
    check("T-AN7 één manager met de eigen klant eronder -> automatisch Z (was kiezen)", u === "automatisch" && db.tabellen.agency_connections[0].external_id === Z, u);
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A)], stand: [{ agency_id: A, mcc: null, mcc_bron: "gebruiker", mcc_reden: null }] });
    const u = await bepaalMccNaKoppelen(db as never, A, null, { credentials: credOk(null), lijst: async () => ({ klanten: [M(Z)], afgekapt: false, overgeslagen: 0 }) });
    check("T-AN8 bewust geen MCC (stand) en opnieuw gekoppeld -> geen, niets geschreven",
      u === "geen" && db.tabellen.agency_connections[0].external_id === null && db.schrijf.filter((s) => s.tabel === "agency_connections").length === 0, u);
  }

  // ── T-AF filter actief + kosten ───────────────────────────────────────────
  console.log("\nT-AF filter actief + kosten");
  check("T-AF1 ENABLED zonder geheugen -> kostencheck", beoordeelVoorAutomatisch(K(a), null).soort === "kostencheck");
  {
    const reden = (status: GoogleKlantKeuze["status"]) => { const x = beoordeelVoorAutomatisch(K(a, { status }), null, NU); return x.soort === "klaar" ? `${x.telt}:${x.schrijf?.reden}` : "kostencheck"; };
    const uit = [reden("SUSPENDED"), reden("CANCELED"), reden("CLOSED"), reden("UNKNOWN")];
    check("T-AF2 SUSPENDED/CANCELED/CLOSED/UNKNOWN -> niet_actief status/gesloten/gesloten/status", JSON.stringify(uit) === JSON.stringify(["nietActief:status", "nietActief:gesloten", "nietActief:gesloten", "nietActief:status"]), JSON.stringify(uit));
  }
  { const x = beoordeelVoorAutomatisch(K(a, { isTestaccount: true }), null, NU); check("T-AF3 testaccount -> niet_actief testaccount", x.soort === "klaar" && x.schrijf?.reden === "testaccount"); }
  const nietActief = (dagen: number) => ({ stand: "niet_actief" as const, bron: "automatisch" as const, reden: "geen_kosten" as const, kostenGecontroleerdAt: new Date(NU.getTime() - dagen * 86_400_000).toISOString() });
  { const x = beoordeelVoorAutomatisch(K(a), nietActief(3), NU); check("T-AF4 gecontroleerd 3 dagen geleden -> geen kostencheck, nietActief", x.soort === "klaar" && x.telt === "nietActief" && x.schrijf === null); }
  check("T-AF5 gecontroleerd 8 dagen geleden -> kostencheck", beoordeelVoorAutomatisch(K(a), nietActief(8), NU).soort === "kostencheck");
  {
    const db = nepDb({ keuzes: [gRij(A, f, "toegevoegd")], accounts: [eigen(A, f)] });
    const u = ok(await ontdek(db, A, deps({
      onder: [K(a), K(b), K(c), K(d), K(f)],
      kosten: async (_c, id) => {
        if (id === a) return 12_000_000;
        if (id === b) return 0;
        if (id === c) throw new Error('Google Ads API error (403): {"errorCode":{"authorizationError":"CUSTOMER_NOT_ENABLED"}}');
        throw new Error("Google Ads API error (500): kapot");
      },
    })));
    const insert = opAccounts(db).filter((s) => s.soort === "insert");
    check("T-AF6 a (kosten) toegevoegd, als nieuwe rij met sops_enabled false",
      !!u && u.toegevoegd.map((x) => x.customerId).join() === a && insert.length === 1 && insert[0].payload.sops_enabled === false && insert[0].payload.agency_id === A, JSON.stringify(u));
    check("T-AF6 b niet_actief geen_kosten, kosten 0", keuzeVan(db, A, b)?.stand === "niet_actief" && keuzeVan(db, A, b)?.reden === "geen_kosten" && keuzeVan(db, A, b)?.kosten_90d_micros === 0);
    check("T-AF6 c niet_actief gesloten", keuzeVan(db, A, c)?.stand === "niet_actief" && keuzeVan(db, A, c)?.reden === "gesloten");
    check("T-AF6 d (andere fout) niet_actief kostenfout met datum, nietGecontroleerd 1",
      keuzeVan(db, A, d)?.stand === "niet_actief" && keuzeVan(db, A, d)?.reden === "kostenfout" && !!keuzeVan(db, A, d)?.kosten_gecontroleerd_at && u?.nietGecontroleerd === 1, JSON.stringify(u));
    check("T-AF6 c (gesloten) met kosten_gecontroleerd_at", !!keuzeVan(db, A, c)?.kosten_gecontroleerd_at);
    check("T-AF6 a in het geheugen als toegevoegd (bron automatisch, met kosten)", keuzeVan(db, A, a)?.stand === "toegevoegd" && keuzeVan(db, A, a)?.bron === "automatisch" && keuzeVan(db, A, a)?.kosten_90d_micros === 12_000_000);
    // Besluit 8 december 2026: een mislukte kostencheck is alleen "niet gecontroleerd"; de volgende run (hier een
    // uur later) probeert hem gewoon opnieuw, en voegt hem toe als hij dan wel kosten heeft.
    const gevraagd: string[] = [];
    const v = ok(await ontdek(db, A, deps({ onder: [K(a), K(b), K(c), K(d), K(f)], kosten: async (_c, id) => { gevraagd.push(id); return 4_000_000; } }),
      { nu: new Date(NU.getTime() + 3_600_000) }));
    check("T-AF6e de volgende run controleert d opnieuw en voegt hem toe; b (geen kosten) en c (gesloten) niet opnieuw",
      !!v && gevraagd.join() === d && v.toegevoegd.map((x) => x.customerId).join() === d && keuzeVan(db, A, d)?.stand === "toegevoegd", JSON.stringify([gevraagd, v?.toegevoegd]));
  }
  check("T-AF7 kostenVenster: 90 dagen inclusief tot en met gisteren (afwijking spec: 09-09, niet 09-08)",
    JSON.stringify(kostenVenster(new Date("2026-12-08T03:00:00Z"))) === JSON.stringify({ van: "2026-09-09", tot: "2026-12-07" }), JSON.stringify(kostenVenster(NU)));
  {
    const db = nepDb({ keuzes: [gRij(A, f, "toegevoegd")], accounts: [eigen(A, f)] });
    const u = ok(await ontdek(db, A, deps({ onder: [M(Z), K(f)] })));
    check("T-AF8 een manager in de lijst onder het MCC wordt nooit toegevoegd", !!u && u.toegevoegd.length === 0 && opAccounts(db).length === 0, JSON.stringify(u));
  }
  {
    const lijst = Array.from({ length: 200 }, (_, i) => K(String(6000000000 + i)));
    let gevraagd = 0;
    const db = nepDb({ keuzes: [gRij(A, f, "toegevoegd")], accounts: [eigen(A, f)] });
    const u = ok(await ontdek(db, A, deps({ onder: [...lijst, K(f)], kosten: async () => { gevraagd++; return 0; } })));
    const zonder = lijst.filter((k) => !keuzeVan(db, A, k.customerId)).length;
    check("T-AF9 200 kandidaten: 150 kostenchecks, 50 nietGecontroleerd zonder geheugen", gevraagd === MAX_KOSTENCHECKS && u?.nietGecontroleerd === 50 && zonder === 50, `${gevraagd} ${u?.nietGecontroleerd} ${zonder}`);
  }
  {
    const lijst = Array.from({ length: 30 }, (_, i) => K(String(6100000000 + i)));
    let gevraagd = 0;
    const db = nepDb({ keuzes: [gRij(A, f, "toegevoegd")], accounts: [eigen(A, f)] });
    const u = ok(await ontdek(db, A, deps({ onder: [...lijst, K(f)], kosten: async () => { gevraagd++; await new Promise((r) => setTimeout(r, 20)); return 0; } }), { budgetMs: 50 }));
    check("T-AF10 budget 50 ms, 20 ms per check -> stopt; de rest nietGecontroleerd", !!u && gevraagd < 30 && u.nietGecontroleerd === 30 - gevraagd, `${gevraagd} ${u?.nietGecontroleerd}`);
  }

  {
    // Klantgrens van een zelf aangemeld bureau (review 10 december 2026, punt 4): het bureau heeft er al 1 (f).
    const lijst = Array.from({ length: 6 }, (_, i) => K(String(6200000000 + i)));
    let gevraagd = 0;
    const db = nepDb({ keuzes: [gRij(A, f, "toegevoegd")], accounts: [eigen(A, f)] });
    const u = ok(await ontdek(db, A, deps({ onder: [...lijst, K(f)], kosten: async (_c, id) => { gevraagd++; return Number(id.slice(-1)) * 1_000_000 + 1; } }), { maxKlanten: 3 }));
    check("T-AF11 maxKlanten 3 met 1 eigen: hoogstens 2 kostenchecks en 2 toegevoegd",
      !!u && gevraagd === 2 && u.toegevoegd.length === 2, `${gevraagd} ${JSON.stringify(u?.toegevoegd)}`);
    const db2 = nepDb({ keuzes: [gRij(A, f, "toegevoegd")], accounts: [eigen(A, f)] });
    let gevraagd2 = 0;
    const v = ok(await ontdek(db2, A, deps({ onder: [...lijst, K(f)], kosten: async () => { gevraagd2++; return 1; } }), { maxKlanten: 1 }));
    check("T-AF12 vol: geen kostenchecks, niets toegevoegd, bovenKlantgrens telt", !!v && gevraagd2 === 0 && v.toegevoegd.length === 0 && v.bovenKlantgrens === 6, JSON.stringify(v && { b: v.bovenKlantgrens }));
    check("T-AF13 klantgrensVoor: alleen een aanmeldbureau", klantgrensVoor("aanmelding-u1") === MAX_GOOGLE_KLANTEN_AANMELDBUREAU && klantgrensVoor("tristan") === undefined && klantgrensVoor(null) === undefined);
  }

  // ── T-AG de Google-lezers achter de nep-fetch ─────────────────────────────
  console.log("\nT-AG kostenLaatsteDagen, hierarchieOnderManager");
  const tokenRegel: NepRegel = { naam: "token", past: (v) => v.url === "https://oauth2.googleapis.com/token", antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } };
  const nep = installeerNepFetch([tokenRegel]);
  {
    nep.zet([tokenRegel, { naam: "kosten", past: (v) => v.url.includes(`customers/${a}/googleAds:searchStream`), antwoord: { json: [{ results: [{ metrics: { costMicros: "1000" } }, { metrics: { cost_micros: "2000" } }, { metrics: {} }] }] } }]);
    const n = await kostenLaatsteDagen({ ...CRED, managerCustomerId: MCC }, a, kostenVenster(NU));
    await nep.wachtTotStil();
    const v = nep.verzoeken.filter((x) => x.url.includes("searchStream"));
    check("T-AG7 som 3000 uit drie rijen", n === 3000, String(n));
    check("T-AG7 de body vraagt de 90 dagen, de header het MCC", v.length === 1 && v[0].body.includes("BETWEEN '2026-09-09' AND '2026-12-07'") && v[0].headers["login-customer-id"] === MCC && v[0].body.includes("FROM customer"), JSON.stringify(v.map((x) => [x.body, x.headers["login-customer-id"]])));
  }
  {
    nep.zet([tokenRegel]);
    let gegooid = false;
    try { await kostenLaatsteDagen(CRED, a, { van: "2026-09-08' OR 1=1", tot: "2026-12-07" }); } catch { gegooid = true; }
    await nep.wachtTotStil();
    check("T-AG8 een datum die geen YYYY-MM-DD is: gooit vóór enige aanroep", gegooid && nep.verzoeken.length === 0, String(nep.verzoeken.length));
  }
  {
    nep.zet([tokenRegel, { naam: "cc", past: (v) => v.url.includes(`customers/${Z}/googleAds:searchStream`), antwoord: { json: [{ results: [
      { customerClient: { id: Z, manager: true, status: "ENABLED" } },
      { customerClient: { id: Y, manager: true, status: "ENABLED" } },
      { customerClient: { id: a, descriptiveName: "a", manager: false, status: "ENABLED" } },
      { customer_client: { id: a, descriptive_name: "a dubbel", manager: false, status: "ENABLED" } },
      { customerClient: { id: b, manager: false, status: "ENABLED", testAccount: true } },
    ] }] } }]);
    const h = await hierarchieOnderManager(CRED, Z);
    await nep.wachtTotStil();
    check("T-AG9 hierarchieOnderManager: submanagers [Y], klanten [a, b], zonder de manager zelf", JSON.stringify(h.submanagers) === JSON.stringify([Y]) && h.klanten.map((k) => k.customerId).join() === `${a},${b}` && h.klanten[1].isTestaccount,
      JSON.stringify(h));
    check("T-AG9 login-customer-id is de manager", nep.verzoeken.filter((v) => v.url.includes("searchStream")).every((v) => v.headers["login-customer-id"] === Z));
  }

  // ── T-AO de ontdekking na koppelen ────────────────────────────────────────
  console.log("\nT-AO ontdekking na koppelen");
  {
    const db = nepDb({ accounts: [{ ...eigen(B, b, "Geheim bureau B klant") }, eigen(A, c)], keuzes: [gRij(A, c, "toegevoegd")] });
    const u = await ontdek(db, A, deps({ onder: [K(a), K(b), K(c)] }));
    const x = ok(u);
    // Sinds 11 december 2026 (gedeelde accounts): b staat bij B, maar het MCC van A ziet het, dus wordt het een EIGEN
    // klant van A, met een eigen klant-id. Geen teller "ander bureau" meer.
    check("T-AO1 a en b toegevoegd (b ook al staat het bij B), c al klant", !!x && x.toegevoegd.map((t) => t.customerId).join() === `${a},${b}` && x.alKlant === 1 && !("anderBureau" in x), JSON.stringify(u));
    check("T-AO1 b krijgt een eigen klant-id, niet dat van B", !!x && x.toegevoegd.find((t) => t.customerId === b)?.clientId === googleKlantIdVoorNieuweKlant(A, b) && googleKlantIdVoorNieuweKlant(A, b) !== `gads-${b}`);
    check("T-AO1 geen schrijfactie op de rij van B", !opAccounts(db).some((s) => s.payload.client_id === `gads-${b}` || s.filters.some(([, , v]) => v === B)));
    check("T-AO1 de rij van B ongewijzigd (nooit verplaatsen)", JSON.stringify(db.tabellen.accounts.find((r) => r.client_id === `gads-${b}`)) === JSON.stringify(eigen(B, b, "Geheim bureau B klant")));
    check("T-AO1 de uitkomst noemt B niet (id noch naam)", !JSON.stringify(u).includes(B) && !JSON.stringify(u).includes("Geheim bureau B"));
  }
  {
    // GEEN SIGNAAL: dezelfde ontdekking voor A, met en zonder de klant van B op account b. De uitkomst (zonder de
    // tijdstempels), de geheugenrijen en het aantal lezingen op accounts zijn gelijk.
    const metB = nepDb({ accounts: [{ ...eigen(B, b, "Geheim bureau B klant") }, eigen(A, c)], keuzes: [gRij(A, c, "toegevoegd")] });
    const zonderB = nepDb({ accounts: [eigen(A, c)], keuzes: [gRij(A, c, "toegevoegd")] });
    const uMet = await ontdek(metB, A, deps({ onder: [K(a), K(b), K(c)] }));
    const uZonder = await ontdek(zonderB, A, deps({ onder: [K(a), K(b), K(c)] }));
    const schoon = (v: unknown) => JSON.stringify(v, (k, w) => (/(_at|At)$/.test(k) ? "-" : w));
    check("T-AO1b geen signaal: dezelfde uitkomst voor A, of B het account heeft of niet", schoon(uMet) === schoon(uZonder), `${schoon(uMet)} | ${schoon(uZonder)}`);
    check("T-AO1b ... dezelfde schrijfacties buiten de rij van B", schoon(metB.schrijf) === schoon(zonderB.schrijf));
    check("T-AO1b ... evenveel lezingen op accounts", metB.lezingen.accounts === zonderB.lezingen.accounts);
  }
  {
    const db = nepDb();
    const x = ok(await ontdek(db, A, deps({ mcc: null, lijst: async () => ({ klanten: [K(a), K(b)], afgekapt: false, overgeslagen: 0 }) })));
    check("T-AO2 zonder MCC: modus zonder_mcc, beide toegevoegd", !!x && x.modus === "zonder_mcc" && x.toegevoegd.length === 2, JSON.stringify(x));
  }
  {
    const db = nepDb();
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: deps({ mcc: null, extra: { bepaal: async () => "kiezen" } }) });
    check("T-AO3 MCC leeg, besluit kiezen -> mcc_kiezen, niets in accounts", !u.ok && u.reden === "mcc_kiezen" && opAccounts(db).length === 0, JSON.stringify(u));
  }
  {
    const db = nepDb({ stand: [{ agency_id: A, mcc: null, mcc_bron: "gebruiker", mcc_reden: null }] });
    let bepaald = false;
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: deps({
      mcc: null, lijst: async () => ({ klanten: [M(Z), K(a)], afgekapt: false, overgeslagen: 0 }),
      extra: { bepaal: async () => { bepaald = true; return "automatisch"; } },
    }) });
    check("T-AO4 bewust geen MCC: bepaalMccNaKoppelen niet aangeroepen, zonder_mcc", !bepaald && u.ok && u.modus === "zonder_mcc" && u.toegevoegd.length === 1, JSON.stringify(u));
  }
  {
    const db = nepDb();
    let google = 0;
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: {
      ...deps(), bureauSlug: async () => "demo-portfolio",
      credentials: async () => { google++; return credOk(MCC)(); }, onderManager: async () => { google++; return []; },
    } });
    check("T-AO5 demobureau -> demo_bureau, geen Google-dep aangeroepen", !u.ok && u.reden === "demo_bureau" && google === 0, JSON.stringify(u));
  }
  {
    const db = nepDb();
    await ontdek(db, A, deps({ onder: [K(a), K(b, { status: "SUSPENDED" })] }));
    const s = db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A);
    check("T-AO6 de stand na een run: tellers, aanleiding, laatste_run_at", !!s && s.toegevoegd === 1 && s.niet_actief === 1 && s.aanleiding === "koppelen" && s.laatste_run_at === NU.toISOString(), JSON.stringify(s));
  }
  {
    const db = nepDb({ keuzes: [gRij(A, c, "toegevoegd")], accounts: [eigen(A, c)] });
    const nat = ok(await ontdek(nepDb({ keuzes: [gRij(A, c, "toegevoegd")], accounts: [eigen(A, c)] }), A, deps({ onder: [K(a), K(b, { status: "CLOSED" }), K(c)] })));
    const droog = ok(await ontdek(db, A, deps({ onder: [K(a), K(b, { status: "CLOSED" }), K(c)] }), { droog: true }));
    check("T-AO7 droog: dezelfde tellers", !!droog && !!nat && droog.toegevoegd.length === nat.toegevoegd.length && droog.nietActief === nat.nietActief && droog.alKlant === nat.alKlant && droog.droog, JSON.stringify(droog));
    check("T-AO7 droog: nul schrijfacties op accounts, het geheugen en de stand", db.schrijf.length === 0, JSON.stringify(db.schrijf.map((s) => s.tabel)));
  }
  {
    const db = nepDb({ accounts: [{ agency_id: A, client_id: `gads-${a}`, name: "Oud", source: null, external_id: null }] });
    const x = ok(await ontdek(db, A, deps({ onder: [K(a)] })));
    check("T-AO8 klant_zonder_account -> niets automatisch, handmatig 1", !!x && x.handmatig === 1 && x.toegevoegd.length === 0 && opAccounts(db).length === 0, JSON.stringify(x));
  }

  // ── T-AA nachtelijk ───────────────────────────────────────────────────────
  console.log("\nT-AA nachtelijk");
  const nacht = (db: ReturnType<typeof nepDb>, d: OntdekDeps) => ontdek(db, A, d, { aanleiding: "nacht" });
  const bureauMet = (ids: string[]) => ({ accounts: ids.map((id) => eigen(A, id)), keuzes: ids.map((id) => gRij(A, id, "toegevoegd")) });
  {
    const db = nepDb(bureauMet([a, b, c, d]));
    const x = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c), K(d), K(e)] })));
    check("T-AA1 nieuw actief account e met kosten -> toegevoegd, geheugen toegevoegd automatisch",
      !!x && x.toegevoegd.map((t) => t.customerId).join() === e && keuzeVan(db, A, e)?.stand === "toegevoegd" && keuzeVan(db, A, e)?.bron === "automatisch", JSON.stringify(x));
  }
  {
    const db = nepDb(bureauMet([a, b, c, d, e]));
    const voor = JSON.stringify(db.tabellen.accounts.find((r) => r.external_id === d));
    const x = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c), K(e)] })));
    check("T-AA2 d niet meer onder het MCC -> verdwenen, reden niet_onder_mcc", !!x && x.verdwenen === 1 && keuzeVan(db, A, d)?.stand === "verdwenen" && keuzeVan(db, A, d)?.reden === "niet_onder_mcc", JSON.stringify(x));
    check("T-AA2 de rij van d in accounts ongewijzigd, geen schrijfactie op accounts", JSON.stringify(db.tabellen.accounts.find((r) => r.external_id === d)) === voor && opAccounts(db).length === 0);
  }
  {
    const db = nepDb(bureauMet([a, b, c, d, e, f]));
    const x = ok(await nacht(db, deps({ onder: [K(a), K(b)] })));
    check("T-AA3 6 eigen, 2 in de lijst -> massarem: niets gemarkeerd, verdachtVerdwenen 4", !!x && x.verdachtVerdwenen === 4 && x.verdwenen === 0 && !db.tabellen.google_account_keuzes.some((r) => r.stand === "verdwenen"), JSON.stringify(x));
  }
  {
    const db = nepDb(bureauMet([a]));
    const x = ok(await nacht(db, deps({ onder: [M(Z)] })));
    check("T-AA4 lijst zonder accounts -> niets gemarkeerd", !!x && x.verdwenen === 0 && keuzeVan(db, A, a)?.stand === "toegevoegd", JSON.stringify(x));
  }
  {
    const db = nepDb(bureauMet([a, c]));
    const x = ok(await nacht(db, deps({ onder: [K(a), K(c, { status: "CLOSED" })] })));
    check("T-AA5 eigen c CLOSED -> gesloten", !!x && x.gesloten === 1 && keuzeVan(db, A, c)?.stand === "gesloten", JSON.stringify(x));
  }
  {
    const db = nepDb({ accounts: [eigen(A, a), eigen(A, c)], keuzes: [gRij(A, a, "toegevoegd"), gRij(A, c, "gesloten")] });
    const x = ok(await nacht(db, deps({ onder: [K(a), K(c)] })));
    check("T-AA6 geheugen gesloten, Google ENABLED -> toegevoegd (automatisch), hersteld 1", !!x && x.hersteld === 1 && keuzeVan(db, A, c)?.stand === "toegevoegd" && keuzeVan(db, A, c)?.bron === "automatisch", JSON.stringify(x));
  }
  {
    const db = nepDb(bureauMet([a, b]));
    const x = ok(await nacht(db, deps({ mcc: null, lijst: async () => ({ klanten: [K(a)], afgekapt: true, overgeslagen: 0 }) })));
    check("T-AA7 zonder MCC, lijst afgekapt -> niets verdwenen", !!x && x.verdwenen === 0 && keuzeVan(db, A, b)?.stand === "toegevoegd", JSON.stringify(x));
  }
  {
    const db = nepDb({ ...bureauMet([a]), koppelingen: [koppeling(A)] });
    const u = await nacht(db, deps({ mcc: null, lijst: async () => ({ klanten: [M(Z), K(a)], afgekapt: false, overgeslagen: 0 }) }));
    check("T-AA8 nacht, geen MCC, een manager in de login -> mcc_kiezen, niets, agency_connections niet geraakt (alleen een poging in de stand)",
      !u.ok && u.reden === "mcc_kiezen" && db.schrijf.every((w) => w.tabel === "google_ontdekking_stand") && opAccounts(db).length === 0, JSON.stringify([u, db.schrijf.map((w) => w.tabel)]));
    const db2 = nepDb({ ...bureauMet([a]), stand: [{ agency_id: A, mcc: null, mcc_bron: "gebruiker", mcc_reden: null }] });
    const u2 = await nacht(db2, deps({ mcc: null, lijst: async () => ({ klanten: [M(Z), K(a), K(b)], afgekapt: false, overgeslagen: 0 }) }));
    check("T-AA8b nacht met bewust geen MCC en managers in de login -> de losse accounts (b toegevoegd)", u2.ok && u2.toegevoegd.map((t) => t.customerId).join() === b, JSON.stringify(u2));
  }
  {
    const route = await import("../../app/api/cron/google-ontdekking/route");
    const oud = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    const r1 = await route.GET(new NextRequest("http://x/api/cron/google-ontdekking"));
    process.env.CRON_SECRET = "geheim";
    const r2 = await route.GET(new NextRequest("http://x/api/cron/google-ontdekking", { headers: { authorization: "Bearer fout" } }));
    if (oud === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = oud;
    check("T-AA9 zonder CRON_SECRET 500, verkeerd geheim 401", r1.status === 500 && r2.status === 401, `${r1.status} ${r2.status}`);
  }
  {
    const db = nepDb({
      koppelingen: [koppeling(A), koppeling(B), koppeling("cccccccc-0000-4000-8000-000000000003", { status: "fout" }), koppeling("dddddddd-0000-4000-8000-000000000004", { status: "verlopen" }), koppeling("eeeeeeee-0000-4000-8000-000000000005", { status: "ingetrokken" })],
      agencies: [{ id: A, slug: "a-bureau", name: "Geheim bureau A" }, { id: B, slug: "b-bureau", name: "Geheim bureau B" }],
    });
    const gedraaid: string[] = [];
    const u = await ontdekAlleBureaus(db as never, { nu: NU }, { ontdek: async (_db, agencyId) => {
      gedraaid.push(agencyId);
      if (agencyId === A) throw new Error("kapot");
      return ontdek(nepDb(), B, deps({ onder: [K(a)] }));
    } });
    check("T-AA10 bureau A gooit, B draait toch; het antwoord heeft beide, zonder namen",
      u.ok && u.bureaus.length === 2 && u.bureaus.find((x) => x.agencyId === A)?.ok === false && u.bureaus.find((x) => x.agencyId === B)?.ok === true
        && !JSON.stringify(u).includes("Geheim bureau") && !JSON.stringify(u).includes(a), JSON.stringify(u));
    check("T-AA11 alleen bureaus met een actieve koppeling (fout, verlopen, ingetrokken niet)", gedraaid.sort().join() === [A, B].sort().join(), JSON.stringify(gedraaid));
    const db2 = nepDb({ koppelingen: [koppeling(A)], agencies: [{ id: A, slug: "demo-portfolio" }] });
    const u2 = await ontdekAlleBureaus(db2 as never, {}, { ontdek: async () => { throw new Error("mag niet"); } });
    check("T-AA11b een demobureau wordt 's nachts overgeslagen", u2.ok && u2.bureaus.length === 0 && u2.overgeslagenDemo === 1, JSON.stringify(u2));
  }
  {
    const routeBron = lees("app/api/cron/google-ontdekking/route.ts");
    const vercel = JSON.parse(lees("vercel.json")) as { crons: { path: string; schedule: string }[] };
    const ontdek = vercel.crons.find((x) => x.path === "/api/cron/google-ontdekking");
    check("T-AA12 maxDuration 300, gepland op ONTDEKKING_SCHEMA, onder isCronPath",
      /export const maxDuration = 300;/.test(routeBron) && ontdek?.schedule === ONTDEKKING_SCHEMA && isCronPath("/api/cron/google-ontdekking"), JSON.stringify(ontdek));
    // Taak 33 (11 december 2026): beide elk uur; de ontdekking per bureau in het uur vóór de nachtsync (lokaal 00:00-01:00,
    // ONTDEKKING_VENSTER), de nachtsync per account 01:00-03:00 (besluit eigenaar, eerst 02:00-03:00 en 03:00-05:00).
    // Binnen het uur start de ontdekking eerst (minuut 2 tegen 7).
    const minuut = (schema: string) => Number(schema.split(" ")[0]);
    check("T-AA12c beide elk uur, de ontdekking op een eerdere minuut dan de nachtsync, en de ontdekking in het uur vóór het nachtvenster",
      /^\d+ \* \* \* \*$/.test(ONTDEKKING_SCHEMA) && /^\d+ \* \* \* \*$/.test(NACHTSYNC_SCHEMA) && minuut(ONTDEKKING_SCHEMA) < minuut(NACHTSYNC_SCHEMA)
        && ONTDEKKING_VENSTER.totUur === NACHT_VAN_UUR
        && vercel.crons.some((x) => x.path === "/api/sync/cron" && x.schedule === NACHTSYNC_SCHEMA), `${ONTDEKKING_SCHEMA} / ${NACHTSYNC_SCHEMA}`);
    check("T-AA12b de nachtroute raakt het MCC niet", !/bepaalMccNaKoppelen|zetKoppelingExternId|automatischNaKoppelen/.test(zonderCommentaar(routeBron)));
  }

  // ── T-AS niet meer in de sync ─────────────────────────────────────────────
  console.log("\nT-AS synckandidaten");
  {
    const rijen = [eigen(A, a), eigen(A, b), eigen(A, c), eigen(A, d), eigen(A, e)];
    const keuzes = [gRij(A, a, "uitgezet", "gebruiker"), gRij(A, b, "verdwenen"), gRij(A, c, "gesloten"), gRij(A, d, "niet_actief"), gRij(A, e, "toegevoegd")];
    const ids = async (opties: Parameters<typeof synckandidaten>[1], db = nepDb({ accounts: rijen, keuzes })) => (await synckandidaten(db as never, opties)).map((k) => k.externId).sort().join();
    check("T-AS1 zonder alleenActief: a staat erin (het gedrag van vandaag)", (await ids({ bron: "google-ads" })) === [a, b, c, d, e].join());
    check("T-AS2 met alleenActief: a, b, c weg; d en e blijven", (await ids({ bron: "google-ads", alleenActief: true })) === [d, e].join());
    const vanB = nepDb({ accounts: rijen, keuzes: [gRij(B, a, "uitgezet", "gebruiker")] });
    check("T-AS3 het geheugen van bureau B voor hetzelfde account raakt A niet", (await ids({ bron: "google-ads", alleenActief: true }, vanB)) === [a, b, c, d, e].join());
    check("T-AS4 tabel ontbreekt -> gelijk aan zonder filter", (await ids({ bron: "google-ads", alleenActief: true }, nepDb({ accounts: rijen, ontbrekend: ["google_account_keuzes"] }))) === [a, b, c, d, e].join());
    const met = (p: string) => /alleenActief: true/.test(lees(p));
    check("T-AS5 cron, datastand en Code Rood geven alleenActief; het backfillscript niet",
      met("app/api/sync/cron/route.ts") && met("app/api/sync/datastand/route.ts") && met("app/api/cron/evaluate-code-rood/route.ts") && !/alleenActief/.test(lees("scripts/backfill-google-ads.ts")));
  }

  // ── T-AK overgeslagen blijft overgeslagen, uitzetten ──────────────────────
  console.log("\nT-AK overgeslagen, uitzetten");
  const ctxA = { agencyId: A, scope: "all" as const, gebruikerId: "aaaaaaaa-1111-4000-8000-000000000009" };
  const lijstDeps = (onder: GoogleKlantKeuze[]) => ({ credentials: credOk(MCC), onderManager: async () => onder });
  {
    const db = nepDb({ ...bureauMet([f]) });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: a, actie: "overslaan" }], lijstDeps([K(a), K(f)]));
    check("T-AK1 overslaan op nieuw a -> overgeslagen, geheugen overgeslagen gebruiker, bijgewerkt_door",
      r.ok && r.resultaten[0].uitkomst === "overgeslagen" && keuzeVan(db, A, a)?.stand === "overgeslagen" && keuzeVan(db, A, a)?.bron === "gebruiker" && keuzeVan(db, A, a)?.bijgewerkt_door === ctxA.gebruikerId,
      JSON.stringify(keuzeVan(db, A, a)));
    const gevraagd: string[] = [];
    const x = ok(await nacht(db, deps({ onder: [K(a), K(f)], kosten: async (_c, id) => { gevraagd.push(id); return 5_000_000; } })));
    check("T-AK2 daarna 's nachts, a actief met kosten -> niet toegevoegd, overgeslagenDoorGebruiker 1, geen kostencheck voor a",
      !!x && x.toegevoegd.length === 0 && x.overgeslagenDoorGebruiker === 1 && !gevraagd.includes(a) && keuzeVan(db, A, a)?.stand === "overgeslagen", JSON.stringify(x));
  }
  {
    const db = nepDb({ ...bureauMet([a, f]) });
    const voor = JSON.stringify(db.tabellen.accounts);
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: a, actie: "uitzetten" }], lijstDeps([K(a), K(f)]));
    check("T-AK3 uitzetten op eigen a -> uitgezet, geheugen uitgezet, accounts ongewijzigd",
      r.ok && r.resultaten[0].uitkomst === "uitgezet" && keuzeVan(db, A, a)?.stand === "uitgezet" && JSON.stringify(db.tabellen.accounts) === voor && opAccounts(db).length === 0, JSON.stringify(r));
    const x = ok(await nacht(db, deps({ onder: [K(a), K(f)] })));
    const sync = (await synckandidaten(db as never, { bron: "google-ads", alleenActief: true })).map((k) => k.externId);
    check("T-AK4 daarna 's nachts ENABLED -> blijft uitgezet en niet in de sync", !!x && x.uitgezet === 1 && keuzeVan(db, A, a)?.stand === "uitgezet" && !sync.includes(a) && sync.includes(f), JSON.stringify(sync));
    const r5 = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: a, actie: "aanzetten" }], lijstDeps([K(a), K(f)]));
    const sync5 = (await synckandidaten(db as never, { bron: "google-ads", alleenActief: true })).map((k) => k.externId);
    check("T-AK5 aanzetten -> aangezet, geheugen toegevoegd gebruiker, weer in de sync",
      r5.ok && r5.resultaten[0].uitkomst === "aangezet" && keuzeVan(db, A, a)?.stand === "toegevoegd" && keuzeVan(db, A, a)?.bron === "gebruiker" && sync5.includes(a), JSON.stringify(r5));
  }
  {
    const db = nepDb({ accounts: [eigen(B, b)] });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: b, actie: "uitzetten" }, { customerId: c, actie: "uitzetten" }], lijstDeps([]));
    check("T-AK6 uitzetten op een account van B of een niet-eigen id -> klant_bezet, geen schrijfactie",
      r.ok && r.resultaten.every((x) => x.uitkomst === "klant_bezet") && db.schrijf.length === 0, JSON.stringify(r));
  }
  {
    const db = nepDb({ ...bureauMet([f]), keuzes: [gRij(A, f, "toegevoegd"), gRij(A, b, "niet_actief", "automatisch", { reden: "geen_kosten" })] });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: b, actie: "nieuw" }], lijstDeps([K(b), K(f)]));
    check("T-AK7 toch toevoegen op niet_actief b -> toegevoegd, geheugen toegevoegd gebruiker",
      r.ok && r.resultaten[0].uitkomst === "toegevoegd" && keuzeVan(db, A, b)?.stand === "toegevoegd" && keuzeVan(db, A, b)?.bron === "gebruiker", JSON.stringify(r));
  }
  {
    const db = nepDb({ keuzes: [gRij(A, c, "niet_actief", "automatisch", { reden: "gesloten" })] });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: c, actie: "nieuw" }], lijstDeps([K(c, { status: "CLOSED" })]));
    check("T-AK8 toch toevoegen op een gesloten account -> gesloten, geen insert", r.ok && r.resultaten[0].uitkomst === "gesloten" && opAccounts(db).length === 0, JSON.stringify(r));
  }
  {
    const db = nepDb({ ...bureauMet([a]) });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: a, actie: "uitzetten" }], {
      credentials: async () => { throw new Error("Google weg"); }, onderManager: async () => { throw new Error("Google weg"); },
    });
    check("T-AK9 uitzetten werkt terwijl Google faalt", r.ok && r.resultaten[0].uitkomst === "uitgezet" && keuzeVan(db, A, a)?.stand === "uitgezet", JSON.stringify(r));
  }
  {
    const v = valideerKeuzes({ keuzes: [{ customerId: a, actie: "uitzetten" }, { customerId: b, actie: "aanzetten" }] });
    check("T-AK10 uitzetten/aanzetten geldig, verwijderen niet", v.ok && !valideerKeuzes({ keuzes: [{ customerId: a, actie: "verwijderen" }] }).ok);
  }
  {
    const db = nepDb({ ...bureauMet([a]), keuzes: [], ontbrekend: ["google_account_keuzes"] });
    const r = await verwerkAccountKeuzes(db as never, ctxA, [{ customerId: b, actie: "overslaan" }, { customerId: a, actie: "uitzetten" }], lijstDeps([K(a), K(b)]));
    check("T-AK11 tabel ontbreekt: overslaan zoals vandaag, uitzetten fout met de vaste melding",
      r.ok && r.resultaten[0].uitkomst === "overgeslagen" && r.resultaten[1].uitkomst === "fout" && r.resultaten[1].melding === GEEN_GEHEUGEN_MELDING, JSON.stringify(r));
  }
  {
    const db = nepDb({ accounts: [eigen(A, f)], ontbrekend: ["google_account_keuzes"] });
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: deps({ onder: [K(a), K(f)] }) });
    check("T-AK12 tabel ontbreekt, bureau met 1 eigen klant -> niets toegevoegd, beperkt geen_geheugen",
      u.ok && u.toegevoegd.length === 0 && u.beperkt === "geen_geheugen" && opAccounts(db).length === 0, JSON.stringify(u));
  }
  {
    const db = nepDb({ ontbrekend: ["google_account_keuzes"] });
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    check("T-AK13 tabel ontbreekt, bureau zonder eigen klanten -> wel toegevoegd", u.ok && u.toegevoegd.length === 1 && u.beperkt === "geen_geheugen", JSON.stringify(u));
  }
  {
    const db = nepDb({ ...bureauMet([a, b]), ontbrekend: ["google_account_keuzes"] });
    let google = 0;
    const u = await nacht(db, deps({ onder: [K(a), K(c)], extra: { onderManager: async () => { google++; return [K(a), K(c)]; } } }));
    check("T-AK14 tabel ontbreekt, nacht -> geen_geheugen, niets toegevoegd of gemarkeerd, geen Google-lijst",
      !u.ok && u.reden === "geen_geheugen" && opAccounts(db).length === 0 && google === 0, JSON.stringify(u));
  }
  {
    const db = nepDb({ ...bureauMet([a]), leesFoutOp: ["google_account_keuzes"] });
    const u = await nacht(db, deps({ onder: [K(a), K(c)] }));
    check("T-AK15 leesfout op het geheugen, nacht -> database_fout, niets toegevoegd", !u.ok && u.reden === "database_fout" && opAccounts(db).length === 0, JSON.stringify(u));
  }

  // ── Reviewbevindingen ─────────────────────────────────────────────────────
  console.log("\nT-AT/AV/AW/AD/AE/AY/AZ/AU (review)");
  {
    // Geen overgang (besluit eigenaar 8 december 2026): een bureau dat vóór deze bouw zelf klanten koos (a), met een
    // leeg geheugen, krijgt bij de eerste run gewoon de actieve accounts met kosten erbij. a blijft staan.
    const db = nepDb({ accounts: [{ ...eigen(A, a), created_at: "2026-08-19T10:00:00Z" }] });
    let gevraagd = 0;
    const x = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c)], kosten: async () => { gevraagd++; return 9_000_000; } })));
    check("T-AT1 bureau met eigen klanten van vóór deze bouw en leeg geheugen: b en c toegevoegd, a blijft klant",
      !!x && x.toegevoegd.map((t) => t.customerId).join() === `${b},${c}` && gevraagd === 2 && x.alKlant === 1
        && keuzeVan(db, A, a)?.stand === "toegevoegd" && opAccounts(db).filter((w) => w.soort !== "insert").length === 0, JSON.stringify(x));
    const y = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c)] })));
    check("T-AT2 de volgende nacht niets nieuws (alle drie al klant)", !!y && y.toegevoegd.length === 0 && y.alKlant === 3, JSON.stringify(y));
  }
  {
    // Vrijgeven: het platform verwijderde de rij van a bij dit bureau; het geheugen zegt nog "toegevoegd".
    const db = nepDb({ ...bureauMet([f]), keuzes: [gRij(A, f, "toegevoegd"), gRij(A, a, "toegevoegd")] });
    let gevraagd = 0;
    const x = ok(await nacht(db, deps({ onder: [K(a), K(f)], kosten: async () => { gevraagd++; return 1; } })));
    check("T-AV1 een verwijderde klant wordt niet opnieuw geclaimd (overgeslagen, reden verwijderd)",
      !!x && x.toegevoegd.length === 0 && gevraagd === 0 && keuzeVan(db, A, a)?.stand === "overgeslagen" && keuzeVan(db, A, a)?.reden === "verwijderd" && opAccounts(db).length === 0, JSON.stringify(x));
  }
  {
    // Een klik "Niet automatisch toevoegen" tussen de eerste lezing en het toevoegen.
    const db = nepDb({
      ...bureauMet([f]),
      tussendoor: { tabel: "google_account_keuzes", bijLezing: 2, doe: (t) => { t.google_account_keuzes.push(gRij(A, a, "overgeslagen", "gebruiker")); } },
    });
    const x = ok(await nacht(db, deps({ onder: [K(a), K(f)] })));
    check("T-AW1 overgeslagen door een mens tussen lezen en toevoegen -> niet toegevoegd, keuze blijft",
      !!x && x.toegevoegd.length === 0 && keuzeVan(db, A, a)?.stand === "overgeslagen" && keuzeVan(db, A, a)?.bron === "gebruiker" && opAccounts(db).length === 0, JSON.stringify(x));
    // En tijdens de kostencheck (een account zonder kosten): de automatische niet_actief overschrijft hem niet.
    const db2 = nepDb({ ...bureauMet([f]) });
    await nacht(db2, deps({ onder: [K(a), K(f)], kosten: async (_c, id) => {
      if (id === a) db2.tabellen.google_account_keuzes.push(gRij(A, a, "overgeslagen", "gebruiker"));
      return 0;
    } }));
    check("T-AW2 overgeslagen tijdens de kostencheck -> blijft overgeslagen (bron gebruiker)", keuzeVan(db2, A, a)?.stand === "overgeslagen" && keuzeVan(db2, A, a)?.bron === "gebruiker", JSON.stringify(keuzeVan(db2, A, a)));
    const db3 = nepDb({ ...bureauMet([f]), keuzes: [gRij(A, f, "toegevoegd"), gRij(A, b, "niet_actief", "automatisch", { reden: "geen_kosten", kosten_gecontroleerd_at: "2026-11-01T00:00:00Z" })] });
    await nacht(db3, deps({ onder: [K(b), K(f)], kosten: async () => {
      const r = db3.tabellen.google_account_keuzes.find((x) => x.customer_id === b)!;
      Object.assign(r, { stand: "uitgezet", bron: "gebruiker" });
      return 0;
    } }));
    check("T-AW3 een bestaande rij die intussen door een mens is gezet, wordt niet overschreven", keuzeVan(db3, A, b)?.stand === "uitgezet" && keuzeVan(db3, A, b)?.bron === "gebruiker", JSON.stringify(keuzeVan(db3, A, b)));
  }
  {
    // Eén deadline (review): trage MCC-besluit plus trage kostenchecks blijven binnen het totaal.
    const lijst = Array.from({ length: 40 }, (_, i) => K(String(6200000000 + i)));
    const t0 = Date.now();
    const u = await automatischNaKoppelen(nepDb() as never, A, "koppelen", "u1", { nu: NU, deadlineMs: Date.now() + 400, deps: deps({
      mcc: null, lijst: async () => ({ klanten: lijst, afgekapt: false, overgeslagen: 0 }),
      kosten: async () => { await new Promise((r) => setTimeout(r, 80)); return 1_000_000; },
      extra: { bepaal: async () => { await new Promise((r) => setTimeout(r, 100)); return "geen" as const; } },
    }) });
    const duur = Date.now() - t0;
    check("T-AD1 één deadline: antwoord binnen het totaal, met nietGecontroleerd", u.ok && duur < 700 && u.nietGecontroleerd > 0, `${duur} ms ${JSON.stringify(u.ok ? { n: u.nietGecontroleerd, t: u.toegevoegd.length } : u)}`);
  }
  {
    const lijst = Array.from({ length: 12 }, (_, i) => K(String(6300000000 + i)));
    let gevraagd = 0;
    const x = ok(await ontdek(nepDb({ ...bureauMet([f]) }), A, deps({ onder: [...lijst, K(f)], kosten: async () => { gevraagd++; throw new Error('Google Ads API error (429): {"error":{"status":"RESOURCE_EXHAUSTED"}}'); } })));
    check("T-AE1 RESOURCE_EXHAUSTED: stroomonderbreker, hoogstens de lopende checks, de rest nietGecontroleerd",
      !!x && x.quotaOp && gevraagd <= 5 && x.nietGecontroleerd === 12, `${gevraagd} ${JSON.stringify(x)}`);
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A, { external_id: "2222222220" })], accounts: [eigen(A, a), eigen(A, b)] });
    const r = await wijzigMcc(db as never, A, "3333333330", true, {
      credentials: credOk("2222222220"), lijst: async () => ({ klanten: [M("2222222220"), M("3333333330")], afgekapt: false, overgeslagen: 0 }),
      onderManager: async () => [K(b)],
    });
    check("T-AY1 een bevestigde MCC-wissel markeert de klanten erbuiten als verdwenen (bron gebruiker)",
      r.ok && keuzeVan(db, A, a)?.stand === "verdwenen" && keuzeVan(db, A, a)?.bron === "gebruiker" && !keuzeVan(db, A, b), JSON.stringify(db.tabellen.google_account_keuzes));
    const s = db.tabellen.google_ontdekking_stand.find((x) => x.agency_id === A);
    check("T-AY2 en noteert het MCC als keuze van de gebruiker", s?.mcc === "3333333330" && s?.mcc_bron === "gebruiker", JSON.stringify(s));
  }
  {
    const db = nepDb(bureauMet([a, c]));
    const x = ok(await nacht(db, deps({ mcc: null, lijst: async () => ({ klanten: [K(a)], afgekapt: false, overgeslagen: 0, gesloten: 1, alleIds: [a, c] }) })));
    check("T-AZ1 zonder MCC: een eigen gesloten klant (CUSTOMER_NOT_ENABLED) wordt gesloten, niet verdwenen",
      !!x && x.gesloten === 1 && x.verdwenen === 0 && keuzeVan(db, A, c)?.stand === "gesloten", JSON.stringify(x));
  }
  {
    const db = nepDb({ stand: [{ agency_id: A, laatste_run_at: new Date(NU.getTime() - 2 * 60_000).toISOString() }], koppelingen: [koppeling(A, { last_refreshed_at: new Date(NU.getTime() - 60_000).toISOString() })] });
    const u = await automatischNaKoppelen(db as never, A, "handmatig", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    const u2 = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    check("T-AU1 Opnieuw zoeken binnen 10 minuten -> te_vroeg; na een verse koppeling (nog geen run sindsdien) geldt de rem niet", !u.ok && u.reden === "te_vroeg" && u2.ok, JSON.stringify([u, u2]));
  }

  // ── Tweede review (één blok per bevinding) ────────────────────────────────
  console.log("\nT-B tweede review");
  {
    // B1a: run 1 (koppelen) voegt a en b toe; het geheugen wegschrijven mislukt, de stand staat wel.
    const db = nepDb({ koppelingen: [koppeling(A, { external_id: MCC })] });
    const r1 = ok(await ontdek(db, A, deps({ onder: [K(a), K(b)], extra: { schrijfGeheugen: async () => ({ ok: false }) } })));
    const r2 = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c)] })));
    check("T-B1a geheugen-schrijffout in run 1: run 2 voegt een nieuw actief account wel toe",
      !!r1 && r1.toegevoegd.length === 2 && !!r2 && r2.toegevoegd.map((t) => t.customerId).join() === c && keuzeVan(db, A, c)?.stand === "toegevoegd", JSON.stringify(r2));
  }
  {
    // B1b (na het besluit): alleen een keuze van een MENS houdt een account eruit, ook bij een bestaand bureau.
    const db = nepDb({ accounts: [eigen(A, a)], keuzes: [gRij(A, b, "overgeslagen", "gebruiker"), gRij(A, d, "uitgezet", "gebruiker")] });
    const x = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c), K(d)] })));
    check("T-B1b bestaand bureau: c toegevoegd; b (door een mens overgeslagen) en d (uitgezet) niet",
      !!x && x.toegevoegd.map((t) => t.customerId).join() === c && keuzeVan(db, A, b)?.bron === "gebruiker" && keuzeVan(db, A, d)?.stand === "uitgezet", JSON.stringify(x));
  }
  {
    // B1c: stand onleesbaar bij een leeg geheugen met eigen klanten: zonder overgang maakt dat voor het toevoegen
    // niet meer uit (het geheugen, met de keuzes van mensen, is wel gelezen).
    const db = nepDb({ accounts: [eigen(A, a)], leesFoutOp: ["google_ontdekking_stand"] });
    const x = ok(await nacht(db, deps({ onder: [K(a), K(c)] })));
    check("T-B1c stand onleesbaar, geheugen leeg maar leesbaar: c toegevoegd", !!x && x.toegevoegd.map((t) => t.customerId).join() === c, JSON.stringify(x));
  }
  {
    // B2: een account zonder kosten wordt niet_actief, en later, als het actief wordt, gewoon toegevoegd.
    const db = nepDb({ accounts: [{ ...eigen(A, a), created_at: "2026-08-19T10:00:00Z" }] });
    const x = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c)], kosten: async (_c, id) => (id === b ? 5_000_000 : 0) })));
    check("T-B2a b (kosten) toegevoegd, c (geen kosten) niet_actief geen_kosten",
      !!x && x.toegevoegd.map((t) => t.customerId).join() === b && x.nietActief === 1 && keuzeVan(db, A, c)?.stand === "niet_actief" && keuzeVan(db, A, c)?.reden === "geen_kosten", JSON.stringify(x));
    const later = new Date(NU.getTime() + 12 * 86_400_000);
    const y = ok(await ontdek(db, A, deps({ onder: [K(a), K(b), K(c)], kosten: async () => 9_000_000 }), { aanleiding: "nacht", nu: later }));
    check("T-B2b 12 dagen later heeft c kosten -> c automatisch toegevoegd",
      !!y && y.toegevoegd.map((t) => t.customerId).join() === c && keuzeVan(db, A, c)?.stand === "toegevoegd", JSON.stringify(y));
  }
  {
    const db = nepDb(bureauMet([a, b, c, d, e]));
    await nacht(db, deps({ onder: [K(a), K(b)] }));
    const s = db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A);
    check("T-B3 de massarem staat in de stand (verdacht_verdwenen 3), zodat Instellingen hem ook na de nacht toont", s?.verdacht_verdwenen === 3, JSON.stringify(s));
  }
  {
    const t = { toegevoegd: 0, nietActief: 0, alKlant: 1, verdwenen: 0, gesloten: 0, nietGecontroleerd: 3 };
    const beperkt = automatischSamenvatting({ ...t, beperkt: "geen_geheugen" });
    check("T-B4 beperkte modus: geen belofte 'vannacht verder'", !beperkt.includes("vannacht") && beperkt.includes("pas na de database-aanpassing") && automatischSamenvatting(t).includes("vannacht verder"), beperkt);
    const db = nepDb({ accounts: [eigen(A, f)], ontbrekend: ["google_account_keuzes", "google_ontdekking_stand"], koppelingen: [koppeling(A, { last_refreshed_at: new Date(NU.getTime() - 60_000).toISOString() })] });
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: { ...deps({ onder: [K(a), K(b), K(f)] }), recenteRuns: new Map() } });
    check("T-B4b en de tekst van zo'n run (beperkt, 2 niet gecontroleerd) belooft het ook niet",
      u.ok && u.beperkt === "geen_geheugen" && u.nietGecontroleerd === 2 && !automatischSamenvatting({ ...u, toegevoegd: u.toegevoegd.length }).includes("vannacht"), JSON.stringify(u));
  }
  {
    const fout = (uren: number) => ({ stand: "niet_actief" as const, bron: "automatisch" as const, reden: "kostenfout" as const, kostenGecontroleerdAt: new Date(NU.getTime() - uren * 3_600_000).toISOString() });
    const geenKosten = { ...fout(2), reden: "geen_kosten" as const };
    check("T-B5a kostenfout 2 uur geleden -> toch een kostencheck (de volgende run probeert opnieuw); geen_kosten 2 uur -> niet",
      beoordeelVoorAutomatisch(K(a), fout(2), NU).soort === "kostencheck" && beoordeelVoorAutomatisch(K(a), geenKosten, NU).soort === "klaar");
    // 150 accounts met lage id's die steeds falen, en 20 nieuwe actieve: na twee runs zijn de 20 toegevoegd.
    const falend = Array.from({ length: 150 }, (_, i) => K(String(5000000000 + i)));
    const nieuw = Array.from({ length: 20 }, (_, i) => K(String(8000000000 + i)));
    const falendIds = new Set(falend.map((k) => k.customerId));
    const kosten = async (_c: unknown, id: string) => { if (falendIds.has(id)) throw new Error("Google Ads API error (403): PERMISSION_DENIED"); return 3_000_000; };
    const db = nepDb(bureauMet([f]));
    await nacht(db, deps({ onder: [...falend, ...nieuw, K(f)], kosten }));
    const y = ok(await ontdek(db, A, deps({ onder: [...falend, ...nieuw, K(f)], kosten }), { aanleiding: "nacht", nu: new Date(NU.getTime() + 3_600_000) }));
    check("T-B5b blijvend falende accounts houden de nieuwe niet buiten de grens: na twee runs 20 toegevoegd, de falende opnieuw geprobeerd",
      !!y && y.toegevoegd.length === 20 && y.kostenchecks === MAX_KOSTENCHECKS && y.nietGecontroleerd === MAX_KOSTENCHECKS,
      JSON.stringify(y && { t: y.toegevoegd.length, k: y.kostenchecks, n: y.nietGecontroleerd }));
  }
  {
    let n = 0;
    const d = deps({ onder: [K(a)], extra: { onderManager: async () => { n++; return [K(a)]; } } });
    // Met 124: een run 1 minuut geleden, de koppeling 3 uur oud: "koppelen" of "mcc_gewijzigd" in de body helpt niet.
    const db = nepDb({ stand: [{ agency_id: A, laatste_run_at: new Date(NU.getTime() - 60_000).toISOString(), laatste_run_mcc: MCC }], koppelingen: [koppeling(A)] });
    const u1 = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: d });
    const u2 = await automatischNaKoppelen(db as never, A, "mcc_gewijzigd", "u1", { nu: NU, deps: d });
    check("T-B6a binnen 10 minuten: koppelen (oude koppeling) en mcc_gewijzigd (zelfde MCC) -> te_vroeg, geen Google-lijst",
      !u1.ok && u1.reden === "te_vroeg" && !u2.ok && u2.reden === "te_vroeg" && n === 0, JSON.stringify([u1, u2, n]));
    const db2 = nepDb({ stand: [{ agency_id: A, laatste_run_at: new Date(NU.getTime() - 60_000).toISOString(), laatste_run_mcc: "1231231230" }] });
    const u3 = await automatischNaKoppelen(db2 as never, A, "mcc_gewijzigd", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    check("T-B6b mcc_gewijzigd met een ander MCC dan de laatste run -> draait", u3.ok, JSON.stringify(u3));
    const db3 = nepDb({ stand: [{ agency_id: A, laatste_run_at: new Date(NU.getTime() - 60_000).toISOString() }], koppelingen: [koppeling(A, { last_refreshed_at: new Date(NU.getTime() - 3 * 60_000).toISOString() })] });
    const u4 = await automatischNaKoppelen(db3 as never, A, "koppelen", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    check("T-B6c verse koppeling maar al een run sindsdien -> te_vroeg", !u4.ok && u4.reden === "te_vroeg", JSON.stringify(u4));
    await automatischNaKoppelen(nepDb({ stand: [] }) as never, A, "handmatig", "u1", { nu: NU, deps: { ...deps({ onder: [K(a)] }), zetStand: async (_db, _id, deel) => { db2.tabellen.google_ontdekking_stand.push({ agency_id: "x", laatste_run_mcc: deel.mcc }); return { ok: true }; } } });
    check("T-B6f de run legt zijn MCC vast (laatste_run_mcc)", db2.tabellen.google_ontdekking_stand.some((r) => r.agency_id === "x" && r.laatste_run_mcc === MCC));
  }
  {
    // Zonder 124 (beide tabellen weg): fail closed.
    const weg = ["google_account_keuzes", "google_ontdekking_stand"];
    let n = 0;
    const d = deps({ onder: [K(a)], extra: { onderManager: async () => { n++; return [K(a)]; } } });
    const recent = new Map<string, number>();
    const oud = nepDb({ ontbrekend: weg, koppelingen: [koppeling(A)] });
    const h = await automatischNaKoppelen(oud as never, A, "handmatig", "u1", { nu: NU, deps: { ...d, recenteRuns: recent } });
    const k = await automatischNaKoppelen(oud as never, A, "koppelen", "u1", { nu: NU, deps: { ...d, recenteRuns: recent } });
    check("T-B6d zonder 124: handmatig, en koppelen met een oude koppeling -> niets, geen Google-lijst", !h.ok && h.reden === "geen_geheugen" && !k.ok && n === 0, JSON.stringify([h, k]));
    const vers = nepDb({ ontbrekend: weg, koppelingen: [koppeling(A, { last_refreshed_at: new Date(NU.getTime() - 60_000).toISOString() })] });
    const k1 = await automatischNaKoppelen(vers as never, A, "koppelen", "u1", { nu: NU, deps: { ...d, recenteRuns: recent } });
    const k2 = await automatischNaKoppelen(vers as never, A, "koppelen", "u1", { nu: NU, deps: { ...d, recenteRuns: recent } });
    check("T-B6e zonder 124, verse koppeling: één run, de tweede binnen 10 minuten te_vroeg (één Google-lijst)", k1.ok && !k2.ok && k2.reden === "te_vroeg" && n === 1, JSON.stringify([k1.ok, k2, n]));
  }
  {
    const poging = new Map<string, string | null>([["f1", "2026-12-07T05:01:00Z"], ["f2", "2026-12-07T05:02:00Z"], ["f3", "2026-12-07T05:03:00Z"]]);
    const laatste = new Map<string, string | null>([["f1", null], ["f2", null], ["f3", null], ["n1", null]]);
    const klanten = ["f1", "f2", "f3", "n1"].map((clientId) => ({ clientId }));
    // "Eerste" is nooit geslaagd EN nooit geprobeerd (isEerste in app/api/sync/cron/route.ts).
    const isEerste = (k: { clientId: string }) => !laatste.get(k.clientId) && !poging.get(k.clientId);
    const r = begrensOpQuotumdag(klanten, { gebruikt: 0, plafond: 100_000, perNacht: 100, perEerste: 304, isEerste, maxEerste: 1, eersteAlGestart: 0 });
    check("T-B7 drie klanten die nooit slaagden (wel geprobeerd) nemen de plaatsen van een nieuwe niet in", r.draaien.map((x) => x.clientId).includes("n1") && r.eersteUitgesteld.length === 0 && r.uitgesteld.length === 0, JSON.stringify(r));
  }
  {
    const ids = [1, 2, 3, 4, 5].map((i) => `0000000${i}-0000-4000-8000-00000000000${i}`);
    const db = nepDb({ koppelingen: ids.map((id) => koppeling(id)), agencies: ids.map((id) => ({ id, slug: `bureau-${id.slice(7, 8)}` })) });
    const honderd = Array.from({ length: 100 }, (_, i) => K(String(7100000000 + i)));
    const u = await ontdekAlleBureaus(db as never, { nu: NU }, { ontdekDeps: deps({
      mcc: null, lijst: async () => ({ klanten: honderd, afgekapt: false, overgeslagen: 0, alleIds: honderd.map((k) => k.customerId) }), kosten: async () => 0,
    }) });
    const ops = u.bureaus.reduce((t, x) => t + x.kostenchecks, 0) + u.bureaus.filter((x) => x.ok).length * LIJST_MAX_OPERATIES;
    check("T-B8 de lijstoperaties tellen mee: 5 bureaus zonder MCC met 100 accounts blijven binnen MAX_ONTDEK_OPERATIES_PER_NACHT",
      u.ok && (u.operaties ?? Infinity) <= MAX_ONTDEK_OPERATIES_PER_NACHT && ops <= MAX_ONTDEK_OPERATIES_PER_NACHT && u.doorgeschoven.length >= 3,
      JSON.stringify({ ops: u.operaties, b: u.bureaus.length, d: u.doorgeschoven.length }));
  }
  {
    const st = { laatsteRunAt: "2026-12-09T04:40:00Z", aanleiding: "nacht" as const, toegevoegd: 3, nietActief: 2, alKlant: 0, verdwenen: 1, gesloten: 0, nietGecontroleerd: 0, fout: null };
    const t = standSamenvatting(st);
    check("T-B9 de samenvatting uit de opgeslagen stand, met datum en aanleiding",
      t.startsWith("Laatste controle 9 dec 04:40 UTC ('s nachts): 3 klanten automatisch toegevoegd, 2 niet actief") && standSamenvatting(null) === "" && standSamenvatting({ ...st, laatsteRunAt: null }) === "", t);
    const bron = lees("components/settings/google-accounts-sectie.tsx");
    check("T-B9b de sectie geeft de stand uit het overzicht door", /stand=\{overzicht\?\.stand \?\? null\}/.test(bron));
  }
  {
    const regel = (stand: "nieuw" | "gekoppeld", g: "niet_actief" | "overgeslagen" | "toegevoegd" | null) =>
      ({ stand, geheugen: g ? { stand: g, bron: "automatisch" as const, reden: null, kosten90dMicros: null } : null });
    check("T-B10 stap 2 zonder niet_actief en overgeslagen; met nieuw zonder geheugen en gekoppeld",
      !inStapTwee(regel("nieuw", "niet_actief")) && !inStapTwee(regel("nieuw", "overgeslagen")) && inStapTwee(regel("nieuw", null)) && inStapTwee(regel("gekoppeld", "toegevoegd")));
    const bron = lees("components/settings/google-accounts-sectie.tsx");
    check("T-B10b de sectie filtert stap 2 (zichtbaar en gewijzigd) met inStapTwee",
      /const zichtbaar = useMemo\(\(\) => \(accounts \?\? \[\]\)\.filter\(\(a\) =>\s*inStapTwee\(a\)/.test(bron) && /const gewijzigd = \(accounts \?\? \[\]\)\.filter\(\(a\) => inStapTwee\(a\)/.test(bron));
  }
  {
    // Geen overgang meer: geen knop "Alle actieve toevoegen", geen tekst over "je bureau koos al zelf".
    const sectie = lees("components/settings/google-accounts-sectie.tsx");
    const tekst = lees("lib/tenancy/google-accountkeuze-tekst.ts");
    const code = lees("lib/tenancy/google-automatisch.ts");
    check("T-B11 de overgang is weg uit de sectie, de teksten en de code",
      !/Alle actieve toevoegen|actieveOvergeslagen|data-alle-actieve/.test(sectie) && !/overgang|al zelf/.test(zonderCommentaar(tekst))
        && !/overgang|AUTOMATISCH_SINDS|KOSTENFOUT_UREN|vanVoorDezeBouw|leegBestaand/.test(zonderCommentaar(code)));
    check("T-B11b overgeslagenReden: een mens, of een verwijderde klant",
      overgeslagenReden("gebruiker", null) === "door jou overgeslagen" && overgeslagenReden("automatisch", "verwijderd").startsWith("was klant"));
  }
  {
    check("T-B15 de MCC-regel: gekozen, nog niet gekozen (keuzelijst open), geen MCC",
      mccRegelTekst({ mcc: Z, mccNaam: "Hoofd (111-111-1111)", keuzeTekst: "(door jou gekozen)", managers: 1, keuzelijstOpen: false }) === "MCC Hoofd (111-111-1111) gekozen (door jou gekozen)"
        && mccRegelTekst({ mcc: null, mccNaam: "geen MCC", keuzeTekst: "", managers: 2, keuzelijstOpen: true }) === "Nog geen MCC gekozen."
        && mccRegelTekst({ mcc: null, mccNaam: "geen MCC", keuzeTekst: "", managers: 0, keuzelijstOpen: false }).startsWith("Geen MCC"));
    const bron = lees("components/settings/google-accounts-sectie.tsx");
    check("T-B15b stap 1 toont het MCC niet nog eens", !bron.includes("MCC:</span>") && bron.includes("mccRegelTekst("));
  }
  check("T-B17 syncBelofte boven het maximum zegt 'na elkaar', niet 'tegelijk'", !syncBelofte(MAX_SYNC_ALLE + 3).includes("tegelijk") && syncBelofte(MAX_SYNC_ALLE + 3).includes("na elkaar"));

  // ── Derde review (één blok per bevinding) ─────────────────────────────────
  console.log("\nT-C derde review");
  const oudBureau = () => nepDb({ accounts: [{ ...eigen(A, a), created_at: "2026-08-19T10:00:00Z" }] });
  const dagLater = (n: number) => new Date(NU.getTime() + n * 86_400_000);
  {
    // C1: de eerste run van een bureau van vóór deze bouw mislukt (Google-lijst 500): een poging, geen run.
    const db = oudBureau();
    const r1 = await nacht(db, deps({ onder: [K(a), K(b), K(c)], extra: { onderManager: async () => { throw new Error("Google Ads API error (500)"); } } }));
    const s1 = { ...db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A) };
    check("T-C1a mislukte eerste run: google_fout, de stand heeft een poging met de fout maar geen laatste_run_at",
      !r1.ok && r1.reden === "google_fout" && !!s1 && !s1.laatste_run_at && s1.laatste_poging_at === NU.toISOString() && !!s1.fout, JSON.stringify([r1, s1]));
    const r2 = ok(await ontdek(db, A, deps({ onder: [K(a), K(b), K(c)] }), { aanleiding: "nacht", nu: dagLater(1) }));
    check("T-C1b de nacht erna voegt b en c gewoon toe (geen overgang)",
      !!r2 && r2.toegevoegd.map((t) => t.customerId).join() === `${b},${c}` && keuzeVan(db, A, b)?.stand === "toegevoegd", JSON.stringify(r2));
    check("T-C1c de stand na een mislukte poging zegt 'niet afgerond' met het tijdstip van de poging",
      standSamenvatting({ laatsteRunAt: null, laatstePogingAt: "2026-12-09T04:40:00Z", aanleiding: "nacht", toegevoegd: 0, nietActief: 0, alKlant: 0, verdwenen: 0, gesloten: 0, nietGecontroleerd: 0, fout: "Google Ads API error (500)" })
        .startsWith("Laatste controle 9 dec 04:40 UTC ('s nachts): niet afgerond"));
  }
  {
    // C2: een run kan het geheugen niet wegschrijven ({ok:false}, of het gooit); de stand lukt wel. Dan geen
    // laatste_run_at (wel de fout), en de nacht erna schrijft het geheugen bij zonder iets dubbel toe te voegen.
    for (const [naam, schrijf] of [
      ["ok:false", async () => ({ ok: false })],
      ["gooit", async () => { throw new Error("netwerk weg"); }],
    ] as const) {
      const db = oudBureau();
      const r1 = ok(await nacht(db, deps({ onder: [K(a), K(b), K(c)], kosten: async () => 5_000_000, extra: { schrijfGeheugen: schrijf as OntdekDeps["schrijfGeheugen"] } })));
      const s1 = { ...db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A) };
      const inserts1 = opAccounts(db).filter((w) => w.soort === "insert").length;
      const r2 = ok(await ontdek(db, A, deps({ onder: [K(a), K(b), K(c)], kosten: async () => 5_000_000 }), { aanleiding: "nacht", nu: dagLater(1) }));
      check(`T-C2 (${naam}) run zonder geheugen: geen laatste_run_at maar wel de fout; de nacht erna niets dubbel, het geheugen bijgeschreven`,
        !!r1 && r1.toegevoegd.length === 2 && !!s1 && !s1.laatste_run_at && !!s1.fout && !!r2 && r2.toegevoegd.length === 0 && r2.alKlant === 3
          && opAccounts(db).filter((w) => w.soort === "insert").length === inserts1 && keuzeVan(db, A, b)?.stand === "toegevoegd",
        JSON.stringify([s1, r2 && { t: r2.toegevoegd.map((x) => x.customerId), k: r2.alKlant }]));
    }
    // En een geslaagde run zet laatste_run_at wel.
    const db = oudBureau();
    await nacht(db, deps({ onder: [K(a), K(b)], kosten: async () => 5_000_000 }));
    check("T-C2c een geslaagde run zet laatste_run_at", db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A)?.laatste_run_at === NU.toISOString());
  }
  {
    // C3: de knoprem ook bij een uitkomst die niets wegschrijft (MCC kiezen, Google-fout).
    let bepaald = 0;
    const db = nepDb({ stand: [], koppelingen: [koppeling(A)] });
    const d = deps({ mcc: null, extra: { bepaal: async () => { bepaald++; return "kiezen" as const; } } });
    const uit: string[] = [];
    for (let i = 0; i < 5; i++) {
      const u = await automatischNaKoppelen(db as never, A, "handmatig", "u1", { nu: new Date(NU.getTime() + i * 1000), deps: d });
      uit.push(u.ok ? "ok" : u.reden);
    }
    check("T-C3a vijf klikken binnen 5 s op een bureau dat op MCC kiezen staat: één keer mcc_kiezen, daarna te_vroeg (één beslissing)",
      uit.join() === "mcc_kiezen,te_vroeg,te_vroeg,te_vroeg,te_vroeg" && bepaald === 1, `${uit.join()} ${bepaald}`);
    const u2 = await automatischNaKoppelen(db as never, A, "mcc_gewijzigd", "u1", { nu: new Date(NU.getTime() + 60_000), deps: d });
    check("T-C3b mcc_gewijzigd zonder ander MCC dan de vorige poging -> te_vroeg", !u2.ok && u2.reden === "te_vroeg" && bepaald === 1, JSON.stringify(u2));
    const u3 = await automatischNaKoppelen(db as never, A, "handmatig", "u1", { nu: new Date(NU.getTime() + 11 * 60_000), deps: d });
    check("T-C3c na 10 minuten mag het weer", !u3.ok && u3.reden === "mcc_kiezen" && bepaald === 2, JSON.stringify(u3));
    // Google-lijst faalt: ook dan remt de tweede klik.
    let lijsten = 0;
    const db2 = nepDb({ stand: [], accounts: [eigen(A, f)], keuzes: [gRij(A, f, "toegevoegd")], koppelingen: [koppeling(A, { external_id: MCC })] });
    const d2 = deps({ extra: { onderManager: async () => { lijsten++; throw new Error("Google Ads API error (500)"); } } });
    const g1 = await automatischNaKoppelen(db2 as never, A, "handmatig", "u1", { nu: NU, deps: d2 });
    const g2 = await automatischNaKoppelen(db2 as never, A, "handmatig", "u1", { nu: new Date(NU.getTime() + 2000), deps: d2 });
    check("T-C3d na een Google-fout: tweede klik te_vroeg, één Google-lijst",
      !g1.ok && g1.reden === "google_fout" && !g2.ok && g2.reden === "te_vroeg" && lijsten === 1, JSON.stringify([g1, g2, lijsten]));
  }
  // ── Besluit 8 december 2026: de knoprem kijkt naar de hele MCC-keuze ──────
  console.log("\nT-D knoprem en MCC-keuze");
  {
    // De regressie: koppelen zonder MCC legt een poging vast (mcc null, geen bron) en blijft op "MCC kiezen" staan.
    // Kiest de gebruiker daarna bewust "geen MCC" (PUT /mcc met null -> zetMccKeuze null, gebruiker), dan moet
    // mcc_gewijzigd door de rem, ook al is het MCC (null) gelijk aan dat van de poging.
    let bepaald = 0;
    const db = nepDb({ stand: [], koppelingen: [koppeling(A, { last_refreshed_at: new Date(NU.getTime() - 60_000).toISOString() })] });
    const d = deps({
      mcc: null, lijst: async () => ({ klanten: [M(Z), M(Y), K(a), K(b)], afgekapt: false, overgeslagen: 0 }),
      extra: { bepaal: async () => { bepaald++; return "kiezen" as const; } },
    });
    const k1 = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: d });
    const s1 = { ...db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A) };
    await zetMccKeuze(db as never, A, { mcc: null, bron: "gebruiker", reden: null, andereTopMccs: 0 });
    const m1 = await automatischNaKoppelen(db as never, A, "mcc_gewijzigd", "u1", { nu: new Date(NU.getTime() + 60_000), deps: d });
    check("T-D1 koppelen zonder MCC (mcc_kiezen), daarna bewust 'geen MCC': mcc_gewijzigd mag door de rem en voegt de losse accounts toe",
      !k1.ok && k1.reden === "mcc_kiezen" && s1.laatste_poging_mcc === null && s1.laatste_poging_mcc_bron === null
        && m1.ok && m1.modus === "zonder_mcc" && m1.toegevoegd.map((t) => t.customerId).join() === `${a},${b}` && bepaald === 1,
      JSON.stringify([k1, s1, m1.ok ? { t: m1.toegevoegd.map((t) => t.customerId), modus: m1.modus } : m1]));
    const s2 = db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A);
    check("T-D1b de run legt de keuze vast (laatste_poging_mcc null, bron gebruiker)", s2?.laatste_poging_mcc === null && s2?.laatste_poging_mcc_bron === "gebruiker", JSON.stringify(s2));
    const m2 = await automatischNaKoppelen(db as never, A, "mcc_gewijzigd", "u1", { nu: new Date(NU.getTime() + 2 * 60_000), deps: d });
    check("T-D2 dezelfde keuze nog eens opslaan (geen MCC, gebruiker) -> te_vroeg", !m2.ok && m2.reden === "te_vroeg", JSON.stringify(m2));
  }
  {
    // Hetzelfde MCC, maar nu door de gebruiker bevestigd (bron automatisch -> gebruiker): ook een andere keuze.
    const poging = new Date(NU.getTime() - 60_000).toISOString();
    const db = nepDb({ stand: [{ agency_id: A, mcc: MCC, mcc_bron: "gebruiker", laatste_poging_at: poging, laatste_poging_mcc: MCC, laatste_poging_mcc_bron: "automatisch" }] });
    const u = await automatischNaKoppelen(db as never, A, "mcc_gewijzigd", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    const db2 = nepDb({ stand: [{ agency_id: A, mcc: MCC, mcc_bron: "gebruiker", laatste_poging_at: poging, laatste_poging_mcc: MCC, laatste_poging_mcc_bron: "gebruiker" }] });
    const u2 = await automatischNaKoppelen(db2 as never, A, "mcc_gewijzigd", "u1", { nu: NU, deps: deps({ onder: [K(a)] }) });
    check("T-D3 zelfde MCC, andere bron -> draait; zelfde MCC en bron -> te_vroeg", u.ok && !u2.ok && u2.reden === "te_vroeg", JSON.stringify([u.ok, u2]));
    check("T-D4 keuzeBron: alleen de bron van de keuze die bij dit MCC hoort",
      keuzeBron(null, { mcc: null, mccBron: "gebruiker" }) === "gebruiker" && keuzeBron(MCC, { mcc: null, mccBron: "gebruiker" }) === null
        && keuzeBron(MCC, { mcc: MCC, mccBron: "automatisch" }) === "automatisch" && keuzeBron(null, null) === null);
    const bron = lees("components/settings/google-accounts-sectie.tsx");
    check("T-D5 na een geslaagde MCC-keuze (ook 'geen MCC') roept de sectie mcc_gewijzigd aan", /body: JSON\.stringify\(\{ mcc: gekozen \|\| null, bevestig \}\)[\s\S]*?voerAutomatischUit\("mcc_gewijzigd"\)/.test(bron));
  }

  // ── Vierde review (8 december 2026) ───────────────────────────────────────
  console.log("\nT-E vierde review");
  {
    // E1: de massarem rekent tegen de klanten die nog in de sync staan. 10 eigen klanten, 4 al verdwenen (bron
    // gebruiker, na een bevestigde MCC-wissel), 6 toegevoegd; Google geeft er maar 1 van de 6.
    const ids = Array.from({ length: 10 }, (_, i) => `41000000${String(i).padStart(2, "0")}`);
    const db = nepDb({
      accounts: ids.map((id) => eigen(A, id)),
      keuzes: ids.map((id, i) => gRij(A, id, i < 4 ? "verdwenen" : "toegevoegd", i < 4 ? "gebruiker" : "automatisch")),
    });
    const x = ok(await nacht(db, deps({ onder: [K(ids[4])] })));
    check("T-E1a 6 actieve klanten, 1 in de lijst (4 al verdwenen) -> massarem: niets gemarkeerd, verdachtVerdwenen 5",
      !!x && x.verdwenen === 0 && x.verdachtVerdwenen === 5 && db.tabellen.google_account_keuzes.filter((r) => r.stand === "verdwenen").length === 4,
      JSON.stringify(x && { v: x.verdwenen, d: x.verdachtVerdwenen }));
    const ids2 = ids.slice(0, 6);
    const db2 = nepDb({
      accounts: ids2.map((id) => eigen(A, id)),
      keuzes: ids2.map((id, i) => gRij(A, id, i < 2 ? "uitgezet" : "toegevoegd", i < 2 ? "gebruiker" : "automatisch")),
    });
    const y = ok(await nacht(db2, deps({ onder: [K(ids2[2])] })));
    check("T-E1b 4 actieve klanten (2 uitgezet), 1 in de lijst -> massarem, verdachtVerdwenen 3",
      !!y && y.verdwenen === 0 && y.verdachtVerdwenen === 3, JSON.stringify(y && { v: y.verdwenen, d: y.verdachtVerdwenen }));
    const geh = new Map<string, { stand: GeheugenRij["stand"] }>([["x1", { stand: "verdwenen" }], ["x2", { stand: "verdwenen" }]]);
    const eigenX = ["x1", "x2", "x3", "x4", "x5", "x6"].map((externId) => ({ externId }));
    check("T-E1c puur: 2 van de 4 actieve ontbreken -> markeren (niet meer dan de helft); 3 van de 4 -> rem",
      teMarkerenVerdwenen(eigenX, new Set(["x3", "x4", "z"]), geh, true).markeer.join() === "x5,x6"
        && teMarkerenVerdwenen(eigenX, new Set(["x3", "z"]), geh, true).verdacht === 3);
  }
  {
    // E2: twee bureaus die 's nachts op MCC kiezen blijven staan (geen MCC, een manager en 99 accounts in de
    // login: 101 operaties per lijst) mogen het bureau erachter niet elke nacht doorschuiven.
    const C = "cccccccc-0000-4000-8000-000000000003";
    const db = nepDb({
      koppelingen: [koppeling(A), koppeling(B), koppeling(C, { external_id: MCC })],
      agencies: [{ id: A, slug: "a" }, { id: B, slug: "b" }, { id: C, slug: "c" }],
      stand: [
        { agency_id: A, laatste_poging_at: "2026-12-01T10:00:00Z" },
        { agency_id: B, laatste_poging_at: "2026-12-01T10:00:00Z" },
        { agency_id: C, laatste_run_at: "2026-12-02T04:40:00Z", laatste_poging_at: "2026-12-02T04:40:00Z", laatste_run_mcc: MCC },
      ],
    });
    const groot = [M(Z), ...Array.from({ length: 99 }, (_, i) => K(`42000000${String(i).padStart(2, "0")}`))];
    const ontdekDeps: OntdekDeps = {
      credentials: async (_db, agencyId) => (agencyId === C ? credOk(MCC)() : credOk(null)()),
      lijst: async () => ({ klanten: groot, afgekapt: false, overgeslagen: 0 }),
      onderManager: async () => [K(a)],
      kosten: async () => 12_000_000,
    };
    const nachten: string[] = [];
    let cGedraaid = false;
    for (let n = 0; n < 3; n++) {
      const u = await ontdekAlleBureaus(db as never, { nu: new Date(NU.getTime() + n * 86_400_000) }, { ontdekDeps });
      nachten.push(JSON.stringify({ b: u.bureaus.map((x) => `${x.agencyId.slice(0, 1)}:${x.ok ? "ok" : x.reden}`), door: u.doorgeschoven.map((x) => x.slice(0, 1)) }));
      if (u.bureaus.some((x) => x.agencyId === C && x.ok)) cGedraaid = true;
    }
    const sA = db.tabellen.google_ontdekking_stand.find((r) => r.agency_id === A);
    check("T-E2a drie nachten: het bureau met MCC komt aan de beurt, ook als twee bureaus op MCC kiezen blijven staan", cGedraaid, nachten.join(" | "));
    check("T-E2b MCC kiezen 's nachts legt een poging vast (met de reden), geen run",
      !!sA && !!sA.laatste_poging_at && sA.laatste_poging_at > "2026-12-02" && !sA.laatste_run_at && String(sA.fout ?? "").includes("MCC"), JSON.stringify(sA));
  }

  // ── T-AQ quota ────────────────────────────────────────────────────────────
  console.log("\nT-AQ quota");
  {
    const meet = async (pmax: number, bijgewerkt: boolean, laag = false): Promise<number> => {
      await nep.wachtTotStil();
      nep.zet([tokenRegel,
        { naam: "pmax", past: (v) => v.url.includes("searchStream") && /PERFORMANCE_MAX/.test(v.body) && /FROM campaign\b/.test(v.body),
          antwoord: { json: [{ results: Array.from({ length: pmax }, (_, i) => ({ campaign: { id: String(100 + i), name: `c${i}` } })) }] } },
        { naam: "rest", past: (v) => v.url.includes("searchStream"), antwoord: { json: [] } }]);
      const sb = new FakeSupabase({ upsertOpSleutel: true });
      if (bijgewerkt) {
        const gisteren = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        sb.seed("google_dag_stand", ["ads_account_daily", "ads_country_daily", "ads_region_daily", "ads_campaign_daily", "google_ads_checkout_funnel_daily"]
          // Gevuld tot de vloer (GOOGLE_DAG_DIEPTE_MAANDEN, lib/sync/google-dagen.ts): anders haalt de dagsync terug in
          // (nieuwste eerst, sinds 11 december 2026), en dat is een eenmalige inhaalslag, geen gewone nacht.
          .map((tabel) => ({ client_id: "k1", tabel, vanaf: "2023-12-01", tot: gisteren, conversie_selectie: "" })));
      }
      // De wekelijkse laag (lib/sync/wekelijkse-laag.ts): een vorige run die alles volledig ophaalde, gisteren, en
      // vandaag is niet de weekdag van k1. Dan één poortvraag (change_status, leeg) in plaats van de wekelijkse vragen.
      const nu = laag ? opAndereDag("k1") : undefined;
      if (laag && nu) {
        const gisterenOp = new Date(nu.getTime() - 86_400_000).toISOString();
        sb.seed("sync_runs", [{ id: "vorige", client_id: "k1", started_at: gisterenOp, status: "success",
          dataset_results: WEKELIJKSE_EENHEID_NAMEN.map((name) => ({ name, rows: 1, success: true, laag: { soort: "wekelijks", volledigOp: gisterenOp, reden: "weekdag" } })) }]);
      }
      await syncClient({ supabase: sb as never, credentials: { clientId: "a", clientSecret: "b", refreshToken: `rt-meting-${pmax}-${bijgewerkt}-${laag}`, developerToken: "d" },
        clientId: "k1", customerId: "1111111111", syncType: "manual", startDate: "2025-11-01", endDate: "2026-12-06", nu });
      await nep.wachtTotStil();
      return nep.aantal("googleAds:searchStream");
    };
    const eerste0 = await meet(0, false), eerste10 = await meet(10, false), nacht0 = await meet(0, true);
    check("T-AQ1 eerste sync: het vaste deel past in OPERATIES_EERSTE_SYNC_GEMETEN", eerste0 <= OPERATIES_EERSTE_SYNC_GEMETEN, `${eerste0} > ${OPERATIES_EERSTE_SYNC_GEMETEN}`);
    check("T-AQ1 per PMax-campagne precies OPERATIES_PER_PMAX_CAMPAGNE erbij", eerste10 - eerste0 === 10 * OPERATIES_PER_PMAX_CAMPAGNE, `${eerste10} - ${eerste0}`);
    check("T-AQ1 gewone nachtsync past in OPERATIES_NACHTSYNC_GEMETEN", nacht0 <= OPERATIES_NACHTSYNC_GEMETEN, `${nacht0}`);
    check("T-AQ1 de constanten liggen boven de meting (marge)", OPERATIES_PER_SYNC > eerste0 && OPERATIES_PER_NACHTSYNC > nacht0);
    // De wekelijkse laag: een gewone nacht (niet de weekdag, niets gewijzigd) kost de wekelijkse vragen niet, wel één poort.
    const nachtLaag = await meet(0, true, true);
    check("T-AQ1 gewone nacht met de wekelijkse laag past in OPERATIES_NACHTSYNC_INCREMENTEEL_GEMETEN", nachtLaag <= OPERATIES_NACHTSYNC_INCREMENTEEL_GEMETEN, `${nachtLaag}`);
    // Sinds pakket 1 (lib/sync/pakket1.ts, migratie 135; de nep-database heeft de tabellen) acht wekelijkse vragen: ook de
    // zoekwoordinventaris en de doelgroeplijsten.
    check("T-AQ1 de wekelijkse laag bespaart: gewone nacht = volle nacht - 9 wekelijkse vragen + 1 poort (de metadata elke nacht)", nachtLaag === nacht0 - 8, `${nachtLaag} tegen ${nacht0}`);
    // Sinds 12 december 2026 vraagt de PMax-plaatsingsview per maand en alleen de maanden met PMax (lib/api/google-ads.ts,
    // getPmaxPlacementViewByMonth): het nep-account zonder PMax kost die vraag niet meer (was 1), dus 49 - 1 = 48.
    // OPERATIES_NACHTSYNC_GEMETEN blijft 49: een account met PMax vraagt er op een gewone nacht 1 of 2. Op een VOLLE
    // maandnacht (zoals deze meting: geen stand, dus "eerste") tot 25: dat telt OPERATIES_PMAX_PLAATSINGEN_EXTRA (T-AQ1p).
    check("T-AQ1 pakket 1 en Auto-Apply: een volle nacht is 46 + zoekwoordinventaris + doelgroeplijsten + Auto-Apply - PMax-plaatsingsview zonder PMax", nacht0 === 48, `${nacht0}`);
    check("T-AQ1 het slechtste geval (poort plus alles, 49) past in de marge van OPERATIES_PER_NACHTSYNC", OPERATIES_PER_NACHTSYNC - OPERATIES_PER_PMAX_CAMPAGNE * AANGENOMEN_PMAX_CAMPAGNES - OPERATIES_PMAX_PLAATSINGEN_EXTRA >= nacht0 + 1, `${OPERATIES_PER_NACHTSYNC}`);
    // De teksten noemen de bovengrens van de eerste sync zoals de constante (review 11 december 2026: na Auto-Apply stond
    // er op vier plekken nog 219); een historische meting staat er met "meting van" bij.
    const bovengrensTeksten: Array<[string, RegExp]> = [
      ["lib/tenancy/google-accountkeuze-tekst.ts", /eerste sync \(13 maanden, dagpad aan\):\s+(\d+)/],
      ["lib/tenancy/google-accountkeuze-tekst.ts", /(\d+) blijft de bovengrens/],
      ["lib/sync/eerste-sync.ts", /eerste sync van een leeg account kost (\d+) verzoeken/],
      ["docs/google-accountkeuze.md", /een eerste sync \(13 maanden, dagpad\) kost (\d+)/],
      ["docs/google-accountkeuze.md", /(\d+) blijft de\s+bovengrens/],
    ];
    for (const [pad, re] of bovengrensTeksten) {
      const m = re.exec(readFileSync(join(process.cwd(), pad), "utf8"));
      check(`T-AQ1 ${pad} noemt de bovengrens van de eerste sync als OPERATIES_EERSTE_SYNC_GEMETEN (${re.source.slice(0, 30)})`, !!m && Number(m[1]) === OPERATIES_EERSTE_SYNC_GEMETEN, m ? m[1] : "niet gevonden");
    }
    check("T-AQ1 het label van het slechtste geval noemt nacht0 + 1", /slechtste geval \(poort plus alles, (\d+)\)/.exec(readFileSync(join(process.cwd(), "lib/tenancy/__google_automatisch_test.ts"), "utf8"))?.[1] === String(nacht0 + 1));

    // T-AQ1p (review 12 december 2026): een account dat al 24 maanden PMax draait, op een VOLLE maandnacht (hier: geen
    // stand, dus "eerste"; ook de weekdagnacht, elke week). Het detailvenster is dan 24 maanden, en de PMax-plaatsingsview
    // vraagt elke maand apart: 25 vragen, niet 1 of 2. De conservatieve schattingen tellen er OPERATIES_PMAX_PLAATSINGEN_EXTRA bij.
    {
      await nep.wachtTotStil();
      const maanden: string[] = [];
      for (let i = HISTORIE_MAANDEN; i >= 0; i -= 1) {
        const d = new Date(Date.UTC(2026, 11 - i, 1));
        maanden.push(d.toISOString().slice(0, 10));
      }
      nep.zet([tokenRegel,
        { naam: "campagnemaanden met PMax", past: (v) => v.url.includes("searchStream") && /FROM campaign\b/.test(v.body) && /campaign\.advertising_channel_type/.test(v.body) && /segments\.month/.test(v.body) && /metrics\.conversions_value/.test(v.body),
          antwoord: { json: [{ results: maanden.map((m) => ({ campaign: { id: "900", name: "pmax", status: "ENABLED", advertisingChannelType: "PERFORMANCE_MAX" }, segments: { month: m }, metrics: { impressions: 1000, clicks: 10, costMicros: 5_000_000, conversions: 1, conversionsValue: 10 } })) }] } },
        { naam: "rest", past: (v) => v.url.includes("searchStream"), antwoord: { json: [] } }]);
      await syncClient({ supabase: new FakeSupabase({ upsertOpSleutel: true }) as never, credentials: { clientId: "a", clientSecret: "b", refreshToken: "rt-meting-pmax-plaatsingen", developerToken: "d" },
        clientId: "k1", customerId: "1111111111", syncType: "manual", nu: new Date("2026-12-07T12:00:00Z") });
      // Zonder startDate/endDate (geen vast venster): de maandlaag plant zelf, en zonder stand is dat de volle nacht.
      await nep.wachtTotStil();
      const plaatsingVragen = nep.verzoeken.filter((v) => v.url.includes("searchStream") && /FROM performance_max_placement_view/.test(v.body)).length;
      check("T-AQ1p volle nacht met 24 maanden PMax: de plaatsingsview vraagt elke maand van het detailvenster (25)", plaatsingVragen === HISTORIE_MAANDEN + 1, `${plaatsingVragen}`);
      check("T-AQ1p OPERATIES_PMAX_PLAATSINGEN_EXTRA telt de vragen boven de ene van de meting (24)", OPERATIES_PMAX_PLAATSINGEN_EXTRA === plaatsingVragen - 1, `${OPERATIES_PMAX_PLAATSINGEN_EXTRA} tegen ${plaatsingVragen}`);
      check("T-AQ1p de conservatieve schattingen rekenen de plaatsingen mee", OPERATIES_PER_NACHTSYNC === 60 + OPERATIES_PER_PMAX_CAMPAGNE * AANGENOMEN_PMAX_CAMPAGNES + OPERATIES_PMAX_PLAATSINGEN_EXTRA
        && OPERATIES_PER_SYNC === 264 + OPERATIES_PER_PMAX_CAMPAGNE * AANGENOMEN_PMAX_CAMPAGNES + OPERATIES_PMAX_PLAATSINGEN_EXTRA, `${OPERATIES_PER_NACHTSYNC} en ${OPERATIES_PER_SYNC}`);
      // Een volle nacht van zo'n account: de meting (49, slechtste geval 50) + catalogus 1 + PMax-zoektermen 1 + 24 erbij,
      // plus 2 per PMax-campagne: past in OPERATIES_PER_NACHTSYNC tot AANGENOMEN_PMAX_CAMPAGNES campagnes.
      check("T-AQ1p een volle nacht van een PMax-account met 24 maanden PMax past in OPERATIES_PER_NACHTSYNC",
        OPERATIES_NACHTSYNC_GEMETEN + 1 + 1 + 1 + OPERATIES_PMAX_PLAATSINGEN_EXTRA + OPERATIES_PER_PMAX_CAMPAGNE * AANGENOMEN_PMAX_CAMPAGNES <= OPERATIES_PER_NACHTSYNC, `${OPERATIES_PER_NACHTSYNC}`);
    }
  }
  // De eerste sync: één mechanisme, planEersteSync (lib/sync/eerste-sync.ts), ook na het automatisch toevoegen.
  check("T-AQ2 het dagplafond van de eerste sync is de waarde uit de quotasom (één bron)", EERSTE_SYNC_PER_DAG === OVERDAG_SYNCS_PER_DAG && MAX_SYNC_ALLE === OVERDAG_SYNCS_PER_DAG);
  {
    const twaalf = Array.from({ length: 12 }, (_, i) => ({ clientId: `gads-${7000000000 + i}`, customerId: String(7000000000 + i), naam: `K${i}`, kosten90dMicros: i * 1000 }));
    const v = eersteSyncVolgorde(twaalf);
    const duurste = [...twaalf].sort((x, y) => y.kosten90dMicros - x.kosten90dMicros).map((x) => x.clientId);
    check("T-AQ3 de volgorde voor planEersteSync: op kosten aflopend, alles als toegevoegd",
      JSON.stringify(v.map((x) => x.clientId)) === JSON.stringify(duurste) && v.every((x) => x.uitkomst === "toegevoegd"), JSON.stringify(v.slice(0, 3)));
    check("T-AQ4 leeg -> []", eersteSyncVolgorde([]).length === 0);
  }
  {
    let gepland = 0;
    const x = ok(await nacht(nepDb(bureauMet([f])), deps({ onder: [K(a), K(b), K(c), K(f)], extra: { planEersteSync: async () => { gepland++; return { nu: [], nacht: [], redenen: [] }; } } })));
    check("T-AQ5 's nachts geen eerste sync (de nachtsync per accounttijdzone neemt ze mee)",
      !!x && x.toegevoegd.length === 3 && x.eersteSync.nu.length === 0 && x.eersteSync.nacht.length === 0 && gepland === 0, JSON.stringify(x));
  }
  {
    // Na koppelen (of Opnieuw zoeken): de toegevoegde klanten gaan naar planEersteSync, de duurste eerst, met het
    // kader van de route; het plan staat in het antwoord.
    const kosten: Record<string, number> = { [a]: 1_000_000, [b]: 9_000_000, [c]: 5_000_000 };
    const gezien: { resultaten: string[]; startMs: number; maxDurationMs: number; agencyId: string }[] = [];
    const naAfloop = () => {};
    let naAfloopDoorgegeven = false;
    const plan: EersteSyncPlan = { nu: [`gads-${b}`, `gads-${c}`], nacht: [`gads-${a}`], redenen: ["dagplafond"] };
    const db = nepDb({ stand: [], koppelingen: [koppeling(A, { external_id: MCC, last_refreshed_at: new Date(NU.getTime() - 60_000).toISOString() })] });
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", {
      nu: NU, eersteSync: { startMs: 1000, maxDurationMs: 300_000, naAfloop },
      deps: deps({ onder: [K(a), K(b), K(c)], kosten: async (_c, id) => kosten[id], extra: {
        planEersteSync: async (_db, inp, na) => {
          gezien.push({ resultaten: inp.resultaten.map((r) => r.clientId ?? ""), startMs: inp.startMs, maxDurationMs: inp.maxDurationMs, agencyId: inp.agencyId });
          naAfloopDoorgegeven = na === naAfloop;
          return plan;
        },
      } }),
    });
    check("T-AQ6 na koppelen: planEersteSync met de toegevoegde klanten op kosten aflopend, het kader van de route, en het plan in het antwoord",
      u.ok && gezien.length === 1 && gezien[0].resultaten.join() === [b, c, a].map((id) => googleKlantIdVoorNieuweKlant(A, id)).join() && gezien[0].startMs === 1000
        && gezien[0].maxDurationMs === 300_000 && gezien[0].agencyId === A && naAfloopDoorgegeven && JSON.stringify(u.eersteSync) === JSON.stringify(plan),
      JSON.stringify([gezien, u.ok ? u.eersteSync : u]));
    const db2 = nepDb({ stand: [], koppelingen: [koppeling(A, { external_id: MCC, last_refreshed_at: new Date(NU.getTime() - 60_000).toISOString() })] });
    const u2 = await automatischNaKoppelen(db2 as never, A, "koppelen", "u1", {
      nu: NU, eersteSync: { startMs: 1000, maxDurationMs: 300_000, naAfloop },
      deps: deps({ onder: [K(a)], extra: { planEersteSync: async () => { throw new Error("kapot"); } } }),
    });
    check("T-AQ6b een fout in de planning maakt de toevoeging niet ongedaan: alles naar de nacht (planning)",
      u2.ok && u2.toegevoegd.length === 1 && u2.eersteSync.nu.length === 0 && u2.eersteSync.nacht.join() === googleKlantIdVoorNieuweKlant(A, a) && u2.eersteSync.redenen.join() === "planning", JSON.stringify(u2));
  }
  {
    const route = zonderCommentaar(lees("app/api/connections/google-ads/automatisch/route.ts"));
    const max = Number(/export const maxDuration\s*=\s*(\d+)/.exec(route)?.[1] ?? "0");
    const sectie = lees("components/settings/google-accounts-sectie.tsx");
    check("T-AQ7 één eerste sync: de route geeft after en zijn maxDuration door (ruimte voor een sync na de marge), de browser start geen reeks",
      /import \{ after \} from "next\/server"/.test(route) && /eersteSync:\s*\{\s*startMs: start, maxDurationMs: maxDuration \* 1000, naAfloop: after\s*\}/.test(route)
        && max * 1000 - 100_000 - EERSTE_SYNC_MARGE_MS >= 120_000 && max <= 600 && /const DEADLINE_MS = 100_000;/.test(route) && !/directeSync|MAX_DIRECTE_SYNC|reeksKlaar/.test(sectie)
        && !/MAX_DIRECTE_SYNC|planDirecteSync/.test(zonderCommentaar(lees("lib/tenancy/google-automatisch.ts"))) && EERSTE_SYNC_PER_KEER >= 1,
      String(max));
  }
  // De quotasom met het dagplafond van overdag. Met de conservatieve schatting blijft er voor bestaande klanten
  // niets over (open vraag A6, besluit eigenaar); deze check toetst de som, niet dat er ruimte is.
  check("T-AQ8 de rekensom: syncs overdag (dagplafond) + eerste syncs per nacht + ontdekking + bestaande klanten <= 2.880, en de rest klopt",
    BESTAANDE_KLANTEN_BINNEN_QUOTA >= 0 && EERSTE_SYNC_NACHT_AANDEEL < 1 && MAX_ONTDEK_OPERATIES_PER_NACHT >= MAX_KOSTENCHECKS_PER_NACHT + LIJST_MAX_OPERATIES
      && OVERDAG_SYNCS_PER_DAG * OPERATIES_PER_SYNC + MAX_EERSTE_SYNCS_PER_NACHT * OPERATIES_PER_SYNC + MAX_ONTDEK_OPERATIES_PER_NACHT + BESTAANDE_KLANTEN_BINNEN_QUOTA * OPERATIES_PER_NACHTSYNC <= GOOGLE_DAGQUOTA
      && OVERDAG_SYNCS_PER_DAG * OPERATIES_PER_SYNC + MAX_EERSTE_SYNCS_PER_NACHT * OPERATIES_PER_SYNC + MAX_ONTDEK_OPERATIES_PER_NACHT + (BESTAANDE_KLANTEN_BINNEN_QUOTA + 1) * OPERATIES_PER_NACHTSYNC > GOOGLE_DAGQUOTA,
    `bestaand ${BESTAANDE_KLANTEN_BINNEN_QUOTA}`);
  {
    const laatste = new Map<string, string | null>([["k1", "2026-12-01"], ["n1", null], ["n2", null], ["k2", "2026-12-02"], ["n3", null]]);
    const klanten = ["n1", "n2", "n3", "k1", "k2"].map((clientId) => ({ clientId }));
    const r = begrensOpQuotumdag(klanten, { gebruikt: 0, plafond: 100_000, perNacht: 100, perEerste: 304, isEerste: (k) => !laatste.get(k.clientId), maxEerste: 2, eersteAlGestart: 0 });
    // Sinds de review van 11 december 2026 gaan de bestaande klanten voor, en geldt de grens per quotumdag.
    check("T-AC1 hoogstens n nooit gesynchroniseerde klanten per quotumdag; bestaande altijd (en eerst)", r.draaien.map((x) => x.clientId).join() === "k1,k2,n1,n2" && r.eersteUitgesteld.map((x) => x.clientId).join() === "n3", JSON.stringify(r));
    const cron = zonderCommentaar(lees("app/api/sync/cron/route.ts"));
    check("T-AC2 de nachtsync begrenst de eerste syncs per quotumdag vóór de pool, met de laatste poging", /maxEerste: MAX_EERSTE_SYNCS_PER_NACHT, eersteAlGestart: cronRuns\.eerste/.test(cron)
      && /draaiGoogleRonde\(clients,/.test(cron) && /last_successful_sync_at, last_sync_at/.test(cron) && /!laatsteSync\.get\(k\.clientId\) && !laatstePoging\.get\(k\.clientId\)/.test(cron));
  }

  // ── T-AB een fout maakt de koppeling niet kapot ───────────────────────────
  console.log("\nT-AB de koppeling blijft heel");
  {
    const db = nepDb({ koppelingen: [koppeling(A, { external_id: MCC })] });
    const voor = JSON.stringify(db.tabellen.agency_connections);
    const u = await automatischNaKoppelen(db as never, A, "koppelen", "u1", { nu: NU, deps: { ...deps(), onderManager: async () => { throw new Error('Google Ads API error (500): {"error":{"status":"INTERNAL"}} GEHEIM-AT'); } } });
    check("T-AB1 onderManager gooit -> ok false, google_fout, zonder ruwe tekst", !u.ok && u.reden === "google_fout" && !JSON.stringify(u).includes("GEHEIM"), JSON.stringify(u));
    check("T-AB1 agency_connections byte-gelijk", JSON.stringify(db.tabellen.agency_connections) === voor && db.schrijf.every((s) => s.tabel !== "agency_connections"));
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A, { external_id: MCC })], insertFout: (r) => (r.external_id === a ? { code: "XX000", message: "kapot" } : null) });
    const voor = JSON.stringify(db.tabellen.agency_connections);
    const x = ok(await ontdek(db, A, deps({ onder: [K(a), K(b)] })));
    check("T-AB2 insert faalt voor a, b gaat goed -> b toegevoegd, fouten 1, koppeling ongewijzigd",
      !!x && x.toegevoegd.map((t) => t.customerId).join() === b && x.fouten === 1 && JSON.stringify(db.tabellen.agency_connections) === voor, JSON.stringify(x));
  }
  {
    const db = nepDb({ koppelingen: [koppeling(A, { external_id: MCC })] });
    const x = ok(await ontdek(db, A, deps({ onder: [K(a)], extra: { schrijfGeheugen: async () => { throw new Error("database weg"); } } })));
    check("T-AB3 schrijfGeheugen gooit -> ontdekking ok, de toevoeging blijft", !!x && x.toegevoegd.length === 1 && db.tabellen.accounts.length === 1 && db.tabellen.agency_connections[0].status === "actief", JSON.stringify(x));
  }
  {
    const cb = lees("app/api/oauth/[provider]/callback/route.ts");
    check("T-AB4 de callback bevat ontdek, automatisch en google-automatisch niet", !/ontdek|automatisch|google-automatisch/.test(cb));
    const auto = zonderCommentaar(lees("lib/tenancy/google-automatisch.ts")) + zonderCommentaar(lees("app/api/connections/google-ads/automatisch/route.ts")) + zonderCommentaar(lees("app/api/cron/google-ontdekking/route.ts"));
    check("T-AB5 google-automatisch en de routes roepen markeerKoppelingFout/-Verlopen en zetKoppelingExternId niet aan",
      !/markeerKoppelingFout|markeerKoppelingVerlopen|zetKoppelingExternId/.test(auto));
  }
  {
    const db = nepDb({ leesGooit: true });
    let u: OntdekUitkomst | "VERWORPEN";
    try { u = await ontdek(db, A, deps({ onder: [K(a)] }), { aanleiding: "handmatig" }); } catch { u = "VERWORPEN"; }
    check("T-AB6 een db die bij elke lezing gooit -> verwerpt niet, database_fout", u !== "VERWORPEN" && !u.ok && u.reden === "database_fout", JSON.stringify(u));
  }

  // ── T-AR routes ───────────────────────────────────────────────────────────
  console.log("\nT-AR routes");
  {
    const pad = "app/api/connections/google-ads/automatisch/route.ts";
    const bron = zonderCommentaar(lees(pad));
    const handlers = [...bron.matchAll(/export\s+async\s+function\s+(GET|POST|PUT)\b/g)];
    check("T-AR1 twee handlers", handlers.length === 2);
    handlers.forEach((h, i) => {
      const tekst = bron.slice(h.index!, handlers[i + 1]?.index ?? bron.length);
      const toegang = tekst.indexOf("toegangGoogleAccountkeuze(");
      const json = tekst.indexOf("request.json(");
      check(`T-AR1 ${h[1]}: toegang eerst, vóór de body`, toegang > 0 && (json === -1 || toegang < json));
    });
    check("T-AR1 geen bureau uit querystring of body, geen omgevingstoken, geen token in het antwoord",
      !/searchParams\.get\(\s*["']agency/.test(bron) && !/\b(?:body|invoer)\??\.(?:agency_id|agencyId|bureau)\b/.test(bron) && !bron.includes("credentialsUitOmgeving") && !/refreshToken|credentials\s*:/.test(bron));
  }
  check("T-AR2 aanleiding nacht of onbekend -> handmatig", leesAanleiding({ aanleiding: "nacht" }) === "handmatig" && leesAanleiding({ aanleiding: "x" }) === "handmatig" && leesAanleiding(null) === "handmatig" && leesAanleiding({ aanleiding: "koppelen" }) === "koppelen" && leesAanleiding({ aanleiding: "mcc_gewijzigd" }) === "mcc_gewijzigd");
  {
    const db = nepDb({ keuzes: [gRij(A, a, "niet_actief", "automatisch", { reden: "geen_kosten" })] });
    const r = await leesAccountsVoorKeuze(db as never, A, { credentials: credOk(MCC), onderManager: async () => [K(a), K(b)] });
    check("T-AR3 GET accounts: elk account heeft geheugen (object of null), het antwoord geheugen true",
      r.ok && r.geheugen === true && r.accounts.every((x) => x.geheugen !== undefined) && r.accounts.find((x) => x.customerId === a)?.geheugen?.stand === "niet_actief" && r.accounts.find((x) => x.customerId === b)?.geheugen === null, JSON.stringify(r));
    const r2 = await leesAccountsVoorKeuze(nepDb({ ontbrekend: ["google_account_keuzes"] }) as never, A, { credentials: credOk(MCC), onderManager: async () => [K(a)] });
    check("T-AR3b zonder tabel geheugen false", r2.ok && r2.geheugen === false && r2.accounts[0].geheugen === null);
  }
  {
    const lijst = async () => ({ klanten: [M(Z)], afgekapt: false, overgeslagen: 0 });
    const ander = await leesMccKeuze(nepDb({ stand: [{ agency_id: A, mcc: Y, mcc_bron: "automatisch", mcc_reden: "enige", andere_top_mccs: 0 }] }) as never, A, { credentials: credOk(Z), lijst });
    const zelfde = await leesMccKeuze(nepDb({ stand: [{ agency_id: A, mcc: Z, mcc_bron: "automatisch", mcc_reden: "meeste_klanten", andere_top_mccs: 2 }] }) as never, A, { credentials: credOk(Z), lijst });
    check("T-AR4 GET mcc: keuze null als de stand een ander MCC noemt; anders bron, reden en andere top-MCC's",
      ander.ok && ander.keuze === null && zelfde.ok && zelfde.keuze?.reden === "meeste_klanten" && zelfde.andereTopMccs === 2, JSON.stringify([ander, zelfde]));
  }
  {
    const st = (u: AuthUser) => { const r = toegangGoogleAccountkeuze(u); return r.ok ? "ok" : r.status; };
    const bron = zonderCommentaar(lees("app/api/connections/google-ads/automatisch/route.ts"));
    check("T-AR5 viewer 403, twee bureaus 409, en de route vraagt die toegang", st(gebruiker("viewer", [A])) === 403 && st(gebruiker("admin", [A, B])) === 409 && (bron.match(/toegangGoogleAccountkeuze\(/g) ?? []).length === 2);
  }

  // ── T-AX teksten en bron ──────────────────────────────────────────────────
  console.log("\nT-AX teksten en bron");
  check("T-AX1 de banner na automatisch/behouden/geen zegt dat de accounts automatisch als klant worden toegevoegd",
    (["automatisch", "behouden", "geen"] as const).every((u) => mccBanner(u).tekst.includes("automatisch als klant toegevoegd") && !mccBanner(u).tekst.includes("kies hieronder welke accounts"))
      && MCC_UITKOMSTEN.every((u) => mccBanner(u).tekst.startsWith("Google Ads is verbonden")) && !mccBanner("automatisch").let_op && mccKeuzeOpenNaKoppelen("onbekend"));
  check("T-AX2 moetAutomatischNaKoppelen", (["automatisch", "behouden", "geen", "onbekend"] as const).every(moetAutomatischNaKoppelen)
    && !(["kiezen", "vorige_onbereikbaar", "meer_bureaus"] as const).some(moetAutomatischNaKoppelen) && !moetAutomatischNaKoppelen(null));
  {
    const t0 = { toegevoegd: 3, nietActief: 2, alKlant: 0, verdwenen: 0, gesloten: 0, nietGecontroleerd: 0 };
    check("T-AX3 de samenvatting in gewone taal", automatischSamenvatting(t0) === "3 klanten automatisch toegevoegd, 2 niet actief (niet toegevoegd)."
      && automatischSamenvatting({ ...t0, toegevoegd: 1 }).startsWith("1 klant automatisch") && !automatischSamenvatting(t0).includes("ander bureau"),
      automatischSamenvatting(t0));
    check("T-AX3b alles al klant", automatischSamenvatting({ ...t0, toegevoegd: 0, nietActief: 0, alKlant: 4 }, "Hoofd (111-111-1111)") === "Alle actieve accounts onder MCC Hoofd (111-111-1111) zijn al klant.");
  }
  check("T-AX4 mccKeuzeTekst: vier vaste teksten, leeg zonder", mccKeuzeTekst("automatisch", "enige").includes("enige MCC") && mccKeuzeTekst("automatisch", "hoogste").includes("bovenste")
    && mccKeuzeTekst("automatisch", "meeste_klanten").includes("meeste actieve") && mccKeuzeTekst("gebruiker", null) === "(door jou gekozen)" && mccKeuzeTekst(null, null) === "");
  {
    const t = automatischFoutTekst("google_fout", "Google Ads-fout 403 PERMISSION_DENIED").tekst;
    check("T-AX5 de foutmelding noemt de veilige fout en dat de koppeling werkt", t.includes("Google Ads-fout 403 PERMISSION_DENIED") && t.includes("De koppeling werkt"), t);
  }
  {
    const bron = lees("components/settings/google-accounts-sectie.tsx");
    const effect = bron.slice(bron.indexOf("useEffect(() => {\n    if (!automatischNaKoppelen"), bron.indexOf("useEffect(() => {\n    if (!automatischNaKoppelen") + 300);
    check("T-AX6 de automatische POST achter het useRef-slot en automatischNaKoppelen", /const automatischSlot = useRef\(false\)/.test(bron) && effect.includes("automatischSlot.current = true") && effect.includes('voerAutomatischUit("koppelen")'), effect);
    check("T-AX6 Uitzetten vraagt een bevestiging", /actie === "uitzetten" && typeof window !== "undefined" && !window\.confirm\(UITZET_VRAAG\)/.test(bron));
    check("T-AX6 geen px-breedtes, knoppen w-full sm:w-auto", !/\b(?:min-|max-)?w-\[\d+px\]/.test(bron) && (bron.match(/w-full sm:w-auto/g) ?? []).length >= 10);
    const pagina = lees("app/(app)/settings/page.tsx");
    check("T-AX7 settings: automatischNaKoppelen in een useState-initialiser, vóór het effect met replaceState",
      /const \[automatischNaKoppelen\] = useState\(\(\) =>/.test(pagina) && pagina.indexOf("const [automatischNaKoppelen]") < pagina.indexOf("window.history.replaceState") && pagina.includes("automatischNaKoppelen={automatischNaKoppelen}"));
  }
  {
    const regel = (p: string) => lees(p).split("\n").find((r) => r.includes("MCC") && r.startsWith("* de lijst van Google Ads-accounts") || r.startsWith("* the list of Google Ads accounts")) ?? "";
    const nl = regel("docs/juridisch/privacy-statement.md"), en = regel("docs/juridisch/privacy-statement.en.md");
    check("T-AX8 privacy: de accountlijst noemt automatisch en de 90 dagen, NL en EN", nl.includes("automatisch") && nl.includes("90") && en.includes("automatically") && en.includes("90"), `${nl.slice(-200)} | ${en.slice(-200)}`);
  }
  {
    const sql = lees("scripts/migrations/124_google_automatisch_toevoegen.sql");
    const code = sql.split("\n").filter((r) => !r.trim().startsWith("--")).join("\n");
    check("T-AX9 migratie 124: GEDRAAID (9 december 2026), RLS aan op beide, revoke voor public/anon/authenticated, geen policy",
      sql.includes("STATUS: GEDRAAID op 9 december 2026")
        && /alter table google_account_keuzes enable row level security/.test(code) && /alter table google_ontdekking_stand enable row level security/.test(code)
        && /revoke all on table google_account_keuzes from public, anon, authenticated/.test(code) && /revoke all on table google_ontdekking_stand from public, anon, authenticated/.test(code)
        && !/create policy/i.test(code));
    check("T-AX9b README noemt 124 als GEDRAAID", /- 124 google_automatisch_toevoegen: GEDRAAID op 9 december 2026/.test(lees("scripts/migrations/README_MIGRATIES.md")));
  }

  await nep.wachtTotStil();
  check("geen verzoek zonder regel", nep.onbekend.length === 0, nep.onbekend.map((v) => v.url).join(", "));
  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
