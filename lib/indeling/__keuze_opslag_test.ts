// De opslag van de indeling: zonder migratie 119 app_settings zoals in fase 1 en 2, met 119 een nieuwe
// versie in dashboard_indelingen, met terugval op app_settings voor bestaande keuzes. Plus het
// antwoord van de route naar wat het Overzicht toont, en de migratie zelf.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__keuze_opslag_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import { SJABLOON_IDS } from "../benchmark/sjabloon-voorstel";
import {
  INDELING_TABEL, indelingTabelBestaat, keuzeRij, kiesBureau, leesBureaustandaarden, leesKeuzes, nieuwstePerSleutel,
  ontbreektTabel, rijTeltAlsKeuze, schrijfKeuzes, vergeetTabelstand,
} from "./keuze-opslag";
import { indelingenUitAntwoord } from "./use-indeling";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const als = (f: FakeSupabase) => f as unknown as SupabaseClient;
const ONTBREEKT = `relation "public.${INDELING_TABEL}" does not exist`;
const bureauVan = new Map<string, string | null>([["k1", "b1"], ["k2", "b1"], ["los", null]]);

async function main(): Promise<void> {
  console.log("de fout van een ontbrekende tabel");
  check("Postgres 42P01", ontbreektTabel({ code: "42P01", message: "x" }));
  check("PostgREST PGRST205", ontbreektTabel({ code: "PGRST205", message: "Could not find the table 'public.dashboard_indelingen' in the schema cache" }));
  check("op de tekst", ontbreektTabel({ message: ONTBREEKT }));
  check("een andere fout is geen ontbrekende tabel", !ontbreektTabel({ code: "42501", message: "permission denied" }) && !ontbreektTabel(null));

  console.log("ZONDER migratie 119: app_settings, zoals in fase 1 en 2");
  {
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.faalOp(INDELING_TABEL, ONTBREEKT);
    db.seed("app_settings", [keuzeRij("k1", "lokaal", "2026-12-01T00:00:00Z")]);
    check("de tabel bestaat niet", !(await indelingTabelBestaat(als(db))));
    const { keuzes, error } = await leesKeuzes(als(db), ["k1", "k2"]);
    check("de keuze uit app_settings, zonder fout", !error && keuzes.get("k1")?.sjabloon === "lokaal" && keuzes.get("k1")?.bron === "app_settings" && !keuzes.has("k2"), JSON.stringify([...keuzes]));
    check("schrijven gaat naar app_settings", (await schrijfKeuzes(als(db), [{ clientId: "k2", sjabloon: "beurs" }], { bureauVan, door: "u1" })) === null
      && (db.tables.app_settings ?? []).some((r) => r.key === "dashboard_sjabloon:k2"));
    const fout = await schrijfKeuzes(als(db), [{ clientId: "k1", sjabloon: "lokaal", blokken: [{ id: "pacing" }] }], { bureauVan, door: "u1" });
    check("eigen blokken zonder de tabel: een weigering (kan_niet, de route geeft 409), niets geschreven",
      fout?.soort === "kan_niet" && /migratie 119/.test(fout.melding) && (db.tables.app_settings ?? []).length === 2, JSON.stringify(fout));
    const bureau = await leesBureaustandaarden(als(db), ["b1"]);
    check("zonder de tabel geen bureaustandaard, geen fout", !bureau.error && bureau.standaarden.size === 0);
  }

  console.log("MET migratie 119: nieuwe versies in de tabel, terugval op app_settings");
  {
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.seed(INDELING_TABEL, [
      { agency_id: "b1", client_id: "k1", tab: "overzicht", versie: 9, sjabloon: "beurs", blokken: null, created_at: "2026-12-05T00:00:00Z" },
      // De hoogste versie wint, ook als hij als getal en niet als tekst groter is (10 > 9).
      { agency_id: "b1", client_id: "k1", tab: "overzicht", versie: 10, sjabloon: "lokaal", blokken: ["pacing", "onbekend"], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "b1", client_id: null, tab: "overzicht", versie: 3, sjabloon: "management", blokken: null, created_at: "2026-12-06T00:00:00Z" },
    ]);
    db.seed("app_settings", [keuzeRij("k1", "ecommerce", "2026-11-01T00:00:00Z"), keuzeRij("k2", "beurs", "2026-11-01T00:00:00Z")]);
    db.seed("accounts", [{ client_id: "k1", agency_id: "b1" }, { client_id: "k2", agency_id: "b1" }, { client_id: "los", agency_id: null }]);
    check("de tabel bestaat", await indelingTabelBestaat(als(db)));
    const { keuzes } = await leesKeuzes(als(db), ["k1", "k2", "k3"]);
    const k1 = keuzes.get("k1");
    check("k1: de hoogste versie uit de tabel gaat voor app_settings", k1?.sjabloon === "lokaal" && k1.bron === "tabel" && k1.blokken?.map((b) => b.id).join() === "pacing", JSON.stringify(k1));
    check("k2: nog geen rij in de tabel, dus de keuze uit app_settings blijft gelden", keuzes.get("k2")?.sjabloon === "beurs" && keuzes.get("k2")?.bron === "app_settings");
    check("k3: niets", !keuzes.has("k3"));
    const bureau = await leesBureaustandaarden(als(db), ["b1", "b2"]);
    check("de bureaustandaard (client_id null)", bureau.standaarden.get("b1")?.sjabloon === "management" && !bureau.standaarden.has("b2"));

    const voor = db.tables[INDELING_TABEL].length;
    const fout = await schrijfKeuzes(als(db), [{ clientId: "k2", sjabloon: "lokaal" }, { clientId: "los", sjabloon: "beurs" }], { bureauVan, door: "u1" });
    const nieuw = db.tables[INDELING_TABEL].slice(voor);
    check("schrijven voegt een rij toe, met bureau, tab, door en blokken null", !fout && nieuw.length === 1
      && nieuw[0].agency_id === "b1" && nieuw[0].client_id === "k2" && nieuw[0].tab === "overzicht" && nieuw[0].aangemaakt_door === "u1" && nieuw[0].blokken === null, JSON.stringify(nieuw));
    check("de oude rijen blijven staan (alleen toevoegen)", db.tables[INDELING_TABEL].filter((r) => r.client_id === "k1").length === 2);
    check("geen versie meegestuurd: die geeft de database", !("versie" in nieuw[0]));
    check("een klant zonder bureau blijft in app_settings", (db.tables.app_settings ?? []).some((r) => r.key === "dashboard_sjabloon:los"));
    const losBlokken = await schrijfKeuzes(als(db), [{ clientId: "los", sjabloon: "lokaal", blokken: [{ id: "pacing" }] }], { bureauVan, door: null });
    check("eigen blokken bij een klant zonder bureau: een weigering", losBlokken?.soort === "kan_niet" && /geen bureau/.test(losBlokken.melding));
  }

  console.log("proefrijen van check-rls-scheiding verdringen geen echte keuze");
  {
    vergeetTabelstand();
    const db = new FakeSupabase();
    const MERK = ["rls-proef-1234"];
    db.seed("accounts", [{ client_id: "k1", agency_id: "b1" }, { client_id: "k2", agency_id: "b1" }]);
    db.seed(INDELING_TABEL, [
      { agency_id: "b1", client_id: "k1", tab: "overzicht", versie: 5, sjabloon: "lokaal", blokken: null, created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "b1", client_id: "k1", tab: "overzicht", versie: 99, sjabloon: "standaard", blokken: MERK, created_at: "2026-12-06T00:00:00Z" },
      // k2 heeft alleen een keuze in app_settings en een proefrij in de tabel.
      { agency_id: "b1", client_id: "k2", tab: "overzicht", versie: 98, sjabloon: "standaard", blokken: MERK, created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "b1", client_id: null, tab: "overzicht", versie: 3, sjabloon: "management", blokken: null, created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "b1", client_id: null, tab: "overzicht", versie: 97, sjabloon: "standaard", blokken: MERK, created_at: "2026-12-06T00:00:00Z" },
    ]);
    db.seed("app_settings", [keuzeRij("k2", "beurs", "2026-11-01T00:00:00Z")]);
    const { keuzes } = await leesKeuzes(als(db), ["k1", "k2"]);
    check("k1: de echte keuze (versie 5), niet de proefrij met de hoogste versie", keuzes.get("k1")?.sjabloon === "lokaal", JSON.stringify(keuzes.get("k1")));
    check("k2: de keuze uit app_settings, niet de proefrij", keuzes.get("k2")?.sjabloon === "beurs" && keuzes.get("k2")?.bron === "app_settings", JSON.stringify(keuzes.get("k2")));
    const st = await leesBureaustandaarden(als(db), ["b1"]);
    check("de bureaustandaard: de echte (management), niet de proefrij", st.standaarden.get("b1")?.sjabloon === "management");
    check("rijTeltAlsKeuze: alleen onbekende blokken telt niet", !rijTeltAlsKeuze({ sjabloon: "standaard", blokken: MERK }));
    check("rijTeltAlsKeuze: blokken null, of een bekend blok tussen onbekende, telt wel",
      rijTeltAlsKeuze({ sjabloon: "lokaal", blokken: null }) && rijTeltAlsKeuze({ sjabloon: "lokaal", blokken: ["pacing", "weg"] }));
    check("rijTeltAlsKeuze: onbekend sjabloon telt niet", !rijTeltAlsKeuze({ sjabloon: "merkbekendheid", blokken: null }));
  }

  console.log("het bureau van een klant: één regel voor lezen, schrijven en de bureaustandaard");
  {
    check("kiesBureau: het kleinste id, ongeacht de volgorde", kiesBureau(["b2", null, "b1"]) === "b1" && kiesBureau(["b1", "b2"]) === "b1");
    check("kiesBureau: geen bureau is null", kiesBureau([null]) === null && kiesBureau([]) === null && kiesBureau(undefined) === null);
    vergeetTabelstand();
    const db = new FakeSupabase();
    // k1 is van b1 naar b2 verhuisd: de keuze die b1 opsloeg geldt niet meer.
    db.seed("accounts", [{ client_id: "k1", agency_id: "b2" }, { client_id: "k3", agency_id: "b9" }, { client_id: "k3", agency_id: "b3" }]);
    db.seed(INDELING_TABEL, [
      { agency_id: "b1", client_id: "k1", tab: "overzicht", versie: 7, sjabloon: "beurs", blokken: null, created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "b3", client_id: "k3", tab: "overzicht", versie: 1, sjabloon: "lokaal", blokken: null, created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "b9", client_id: "k3", tab: "overzicht", versie: 2, sjabloon: "beurs", blokken: null, created_at: "2026-12-06T00:00:00Z" },
    ]);
    db.seed("app_settings", [keuzeRij("k1", "ecommerce", "2026-11-01T00:00:00Z")]);
    const { keuzes } = await leesKeuzes(als(db), ["k1", "k3"]);
    check("verhuisde klant: de rij van het oude bureau telt niet, dan app_settings", keuzes.get("k1")?.sjabloon === "ecommerce" && keuzes.get("k1")?.bron === "app_settings", JSON.stringify(keuzes.get("k1")));
    check("klant in twee bureaus: de rij onder kiesBureau (b3), ook al heeft b9 een hogere versie", keuzes.get("k3")?.sjabloon === "lokaal", JSON.stringify(keuzes.get("k3")));
    const route = readFileSync(join(__dirname, "..", "..", "app/api/indeling/sjabloon/route.ts"), "utf8");
    // De GET leest sinds fase 4 via bouwIndelingAntwoord (ook voor de klantpagina zelf).
    const server = readFileSync(join(__dirname, "indeling-server.ts"), "utf8");
    // De POST kiest het bureau sinds de herstelknop via bureauVoorToets (lib/indeling/rechten.ts), die
    // kiesBureau aanroept: één regel voor opslaan en voor de versielijst.
    const rechtenBron = readFileSync(join(__dirname, "rechten.ts"), "utf8");
    check("de route kiest het bureau in GET en POST met kiesBureau, niet met limit(1)",
      /kiesBureau\(|bureauVoorToets\(/.test(route) && /bureauVoorToets\(user, bureaus\.get\(k\.clientId\)\)/.test(route)
      && /export function bureauVoorToets[\s\S]*?kiesBureau\(lijst\)/.test(rechtenBron)
      && /bouwIndelingAntwoord\(db, clientId/.test(route) && /kiesBureau\(/.test(server)
      && !/limit\(1\)/.test(route + server) && /bureausVanKlanten\(db, \[clientId\]\)/.test(server));
    check("de route geeft een weigering uit de opslag als 409, niet als 500",
      /fout\?\.soort === "kan_niet"\) return Response\.json\(\{ error: fout\.melding \}, \{ status: 409 \}\)/.test(route));
  }

  console.log("migratie 119 teruggedraaid terwijl de instantie hem al gezien had");
  {
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.seed("accounts", [{ client_id: "k1", agency_id: "b1" }]);
    db.seed(INDELING_TABEL, []);
    db.seed("app_settings", [keuzeRij("k1", "lokaal", "2026-11-01T00:00:00Z")]);
    check("eerst gezien", await indelingTabelBestaat(als(db)));
    db.faalOp(INDELING_TABEL, ONTBREEKT);
    const { keuzes, error } = await leesKeuzes(als(db), ["k1"]);
    check("lezen: geen fout, terug op app_settings", !error && keuzes.get("k1")?.sjabloon === "lokaal" && keuzes.get("k1")?.bron === "app_settings", String(error));
    check("en de stand is vergeten: de tabel telt weer als 'nog niet'", !(await indelingTabelBestaat(als(db))));
    // Schrijven: de tabel als gezien markeren met een tweede database zonder fout, en dan op de
    // teruggedraaide schrijven. Dezelfde modulestand, dus precies de warme instantie.
    vergeetTabelstand();
    const gezien = new FakeSupabase();
    gezien.seed(INDELING_TABEL, []);
    await indelingTabelBestaat(als(gezien));
    const fout = await schrijfKeuzes(als(db), [{ clientId: "k1", sjabloon: "beurs" }], { bureauVan: new Map([["k1", "b1"]]), door: null });
    check("schrijven: geen fout, in app_settings", fout === null && (db.tables.app_settings ?? []).some((r) => r.key === "dashboard_sjabloon:k1" && (r.value as { sjabloon?: string }).sjabloon === "beurs"), JSON.stringify(fout));
    vergeetTabelstand();
    await indelingTabelBestaat(als(gezien));
    const st = await leesBureaustandaarden(als(db), ["b1"]);
    check("bureaustandaard: geen fout, geen standaard", !st.error && st.standaarden.size === 0, String(st.error));
  }

  console.log("een andere fout is geen \"tabel ontbreekt\"");
  {
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.faalOp(INDELING_TABEL, "permission denied for table dashboard_indelingen");
    const { error } = await leesKeuzes(als(db), ["k1"]);
    check("leesKeuzes geeft de fout door in plaats van stil app_settings te lezen", /permission denied/.test(error ?? ""), String(error));
  }

  console.log("nieuwste per sleutel");
  check("op het getal, niet op de tekst", nieuwstePerSleutel([{ k: "a", versie: 9 }, { k: "a", versie: 10 }, { k: "b", versie: 1 }], (r) => r.k).get("a")?.versie === 10);

  console.log("het antwoord van de route naar het Overzicht");
  check("klant en bureau", JSON.stringify(indelingenUitAntwoord(true, { keuze: { sjabloon: "lokaal", blokken: null }, bureaustandaard: { sjabloon: "beurs", blokken: null } }))
    === JSON.stringify({ klant: { sjabloon: "lokaal", blokken: null }, bureau: { sjabloon: "beurs", blokken: null } }));
  check("niets gekozen: null, geen bureau", JSON.stringify(indelingenUitAntwoord(true, { keuze: null, opslag: false })) === JSON.stringify({ klant: null, bureau: null }));
  check("een fout: onbekend (undefined), dan de standaard", indelingenUitAntwoord(false, { error: "x" }).klant === undefined);
  check("een vervallen sjabloon: onbekend, niet stil een ander", indelingenUitAntwoord(true, { keuze: { sjabloon: "merkbekendheid" } }).klant === undefined);

  console.log("migratie 119");
  {
    const sql = readFileSync(join(__dirname, "..", "..", "scripts/migrations/119_dashboard_indelingen.sql"), "utf8");
    const code = sql.split("\n").filter((r) => !r.trim().startsWith("--")).join("\n");
    const lijst = (code.match(/sjabloon\s+text not null check \(sjabloon in \(([^)]*)\)\)/) ?? [])[1] ?? "";
    check("de sjablonen in de check zijn SJABLOON_IDS", JSON.stringify(lijst.split(",").map((s) => s.trim().replace(/'/g, ""))) === JSON.stringify([...SJABLOON_IDS]), lijst);
    check("status staat in de kop (gedraaid op 6 december 2026)", /STATUS: GEDRAAID op 2026-12-06|STATUS: GEDRAAID op 6 december 2026/.test(sql));
    check("idempotent: if not exists en drop policy if exists", /create table if not exists dashboard_indelingen/.test(code) && /create index if not exists/.test(code) && /drop policy if exists dashboard_indelingen_zichtbaar/.test(code));
    check("RLS aan", /alter table dashboard_indelingen enable row level security/.test(code));
    check("eerst alle rechten weg, dan alleen lezen voor authenticated", /revoke all on table dashboard_indelingen from public, anon, authenticated/.test(code) && /grant select on table dashboard_indelingen to authenticated/.test(code));
    check("geen schrijfgrant en geen schrijfpolicy voor anon of authenticated",
      !/grant\s+(all|insert|update|delete)[^;]*to[^;]*(anon|authenticated)/i.test(code) && !/for (insert|update|delete|all)/i.test(code));
    check("lezen volgens 118: platform, eigen bureau, klantgrens", /app_is_platform\(\)/.test(code) && /agency_id in \(select app_bureaus\(\)\)/.test(code) && /client_id is null or client_id in \(select app_zichtbare_klanten\(\)\)/.test(code));
    check("de index op (agency_id, client_id, tab, versie desc)", /on dashboard_indelingen \(agency_id, client_id, tab, versie desc\)/.test(code));
    check("tab alleen overzicht", /check \(tab in \('overzicht'\)\)/.test(code));
    check("in één transactie", /^begin;/m.test(code) && /^commit;/m.test(code));
  }
}

main().catch((e) => check("draait", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
