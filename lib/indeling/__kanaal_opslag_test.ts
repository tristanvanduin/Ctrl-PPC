// De opslag van de kanaalindelingen (dashboard-indelingen fase 7): dezelfde tabel als het Overzicht,
// met `tab` = het kanaal, met en zonder migratie 122 en 119; de route (verwerkKanaalAanvraag) met rechten
// en pakket; wat de server uitlevert (ook aan een viewer, en als de kanaallezing traag is); en dat een
// kanaalrij het Overzicht en het klantrapport nooit raakt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kanaal_opslag_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import {
  INDELING_TABEL, MIGRATIE_122_TEKST, leesBureaustandaarden, leesKanaalBureaustandaarden, leesKanaalKeuzes, leesKeuzes, ontbreektKanaalTab,
  schrijfKanaalBureaustandaard, schrijfKanaalKeuzes, vergeetTabelstand,
} from "./keuze-opslag";
import { bouwIndelingAntwoord, kanaalVoorKijker, leesIndelingBronnen, leesIndelingVoorPagina } from "./indeling-server";
import { kanaalProefrunZin, telProefrun } from "./bureaustandaard";
import { verwerkKanaalAanvraag } from "./kanaal-aanvraag";
import { kanaalLijstVoorPagina } from "./kanaal-indeling";
import { GEEN_EIGEN_INDELING_TEKST } from "../chat/toegang";
import type { IndelingGebruiker } from "./rechten";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const als = (f: unknown) => f as SupabaseClient;
const gelijk = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");
const CHECK_FOUT = 'new row for relation "dashboard_indelingen" violates check constraint "dashboard_indelingen_tab_check"';
const bureauVan = new Map<string, string | null>([["k1", "A"], ["k2", "A"], ["los", null]]);

/** Een database met de tabel (119) en met of zonder migratie 122: zonder weigert de check elke kanaalrij. */
function database(opties: { met122?: boolean } = {}): FakeSupabase {
  vergeetTabelstand();
  const db = new FakeSupabase({ versieTeller: true });
  db.seed("accounts", [
    { client_id: "k1", agency_id: "A", name: "Klant 1", is_primary: true },
    { client_id: "k2", agency_id: "A", name: "Klant 2", is_primary: true },
    { client_id: "kb", agency_id: "B", name: "Klant B", is_primary: true },
    { client_id: "los", agency_id: null, name: "Los", is_primary: true },
  ]);
  db.seed("agencies", [{ id: "A", licentie: "growth" }, { id: "B", licentie: "growth" }, { id: "Basis", licentie: "basis" }]);
  if (opties.met122 === false) {
    const echt = db.from.bind(db);
    (db as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = echt(t);
      if (t !== INDELING_TABEL) return q;
      const insert = q.insert.bind(q);
      q.insert = (rijen: Record<string, unknown> | Record<string, unknown>[]) => {
        const lijst = Array.isArray(rijen) ? rijen : [rijen];
        if (lijst.some((r) => r.tab !== "overzicht")) {
          return { then: (los: (v: unknown) => unknown) => Promise.resolve(los({ data: null, error: { code: "23514", message: CHECK_FOUT } })) };
        }
        return insert(rijen);
      };
      return q;
    };
  }
  return db;
}
const rijen = (db: FakeSupabase) => db.tables[INDELING_TABEL] ?? [];
const gebruiker = (over: Partial<IndelingGebruiker> = {}): IndelingGebruiker => ({
  id: "u1", role: "performance_marketeer", scope: ["k1", "k2"], agencyIds: ["A"], isPlatform: false, ...over,
});

async function main(): Promise<void> {
  console.log("O1 met 119 en 122: een kanaalkeuze is een nieuwe rij met tab = het kanaal");
  {
    const db = database();
    const fout = await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", blokken: [{ id: "geo" }] }], { bureauVan, door: "u1" });
    const r = rijen(db)[0];
    check("geschreven, zonder fout", fout === null && rijen(db).length === 1, JSON.stringify(fout));
    check("de rij: tab meta, sjabloon standaard, blokken, bureau A, door", r?.tab === "meta" && r.sjabloon === "standaard" && gelijk(r.blokken, [{ id: "geo" }])
      && r.agency_id === "A" && r.client_id === "k1" && r.aangemaakt_door === "u1", JSON.stringify(r));
  }

  console.log("O2 lezen: hoogste versie, volg-rij, ander bureau, proefrij");
  {
    const db = database();
    db.seed(INDELING_TABEL, [
      { agency_id: "A", client_id: "k1", tab: "meta", versie: 5, sjabloon: "standaard", blokken: [{ id: "pacing" }], created_at: "2026-12-05T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "meta", versie: 10, sjabloon: "standaard", blokken: [{ id: "geo" }], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "google", versie: 7, sjabloon: "standaard", blokken: [{ id: "zoektermen" }], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "google", versie: 8, sjabloon: "standaard", blokken: [], created_at: "2026-12-07T00:00:00Z" },
      { agency_id: "B", client_id: "k2", tab: "meta", versie: 11, sjabloon: "standaard", blokken: [{ id: "geo" }], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "linkedin", versie: 12, sjabloon: "standaard", blokken: ["rls-proef-1"], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "linkedin", versie: 3, sjabloon: "standaard", blokken: [{ id: "pacing" }], created_at: "2026-12-01T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "microsoft", versie: 13, sjabloon: "standaard", blokken: null, created_at: "2026-12-06T00:00:00Z" },
    ]);
    const { keuzes, error } = await leesKanaalKeuzes(als(db), ["k1", "k2"]);
    const k1 = keuzes.get("k1") ?? {};
    check("Meta: de hoogste versie", !error && gelijk(k1.meta?.blokken, [{ id: "geo" }]), JSON.stringify(k1));
    check("Google: een volg-rij als nieuwste is geen keuze", k1.google === undefined);
    check("LinkedIn: de proefrij telt niet, de echte keuze wel", gelijk(k1.linkedin?.blokken, [{ id: "pacing" }]));
    check("Microsoft: blokken null (schrijft de app nooit) is geen keuze", k1.microsoft === undefined);
    check("k2: een rij onder een ander bureau telt niet", !keuzes.has("k2"));
  }

  console.log("O3 volgen: alleen een volg-rij als er een keuze staat");
  {
    const db = database();
    const voor = rijen(db).length;
    check("zonder keuze: niets geschreven", (await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", volgen: true }], { bureauVan, door: null })) === null && rijen(db).length === voor);
    await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", blokken: [{ id: "geo" }] }], { bureauVan, door: null });
    check("met keuze: een volg-rij", (await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", volgen: true }], { bureauVan, door: null })) === null
      && gelijk(rijen(db).at(-1)?.blokken, []), JSON.stringify(rijen(db)));
    const na = await leesKanaalKeuzes(als(db), ["k1"]);
    check("daarna: geen keuze meer voor Meta", !na.keuzes.get("k1")?.meta, JSON.stringify([...na.keuzes]));
  }

  console.log("O4 zonder migratie 122: lezen leeg, opslaan een weigering met de reden");
  {
    const db = database({ met122: false });
    const fout = await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", blokken: [{ id: "geo" }] }], { bureauVan, door: null });
    check("een kanaalkeuze: kan_niet met MIGRATIE_122_TEKST, niets geschreven", fout?.soort === "kan_niet" && fout.melding === MIGRATIE_122_TEKST && rijen(db).length === 0, JSON.stringify(fout));
    const bureau = await schrijfKanaalBureaustandaard(als(db), { agencyId: "A", kanaal: "google", blokken: [{ id: "pacing" }], door: null });
    check("een bureaustandaard per kanaal ook", bureau?.soort === "kan_niet" && bureau.melding === MIGRATIE_122_TEKST);
    const lezen = await leesKanaalKeuzes(als(db), ["k1"]);
    check("lezen: leeg, geen fout", !lezen.error && lezen.keuzes.size === 0);
    check("volgen zonder keuze: niets te schrijven, geen fout", (await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", volgen: true }], { bureauVan, door: null })) === null);
    check("ontbreektKanaalTab: de check-fout ja, een rechtenfout nee",
      ontbreektKanaalTab({ code: "23514", message: CHECK_FOUT }) && !ontbreektKanaalTab({ message: "permission denied for table dashboard_indelingen" }) && !ontbreektKanaalTab(null));
    // Het Overzicht schrijft gewoon door (tab overzicht).
    const { schrijfKeuzes } = await import("./keuze-opslag");
    check("het Overzicht merkt er niets van", (await schrijfKeuzes(als(db), [{ clientId: "k1", sjabloon: "lokaal" }], { bureauVan, door: null })) === null && rijen(db).length === 1);
  }

  console.log("O5 zonder migratie 119 (geen tabel)");
  {
    const db = database();
    db.faalOp(INDELING_TABEL, `relation "public.${INDELING_TABEL}" does not exist`);
    vergeetTabelstand();
    const lezen = await leesKanaalKeuzes(als(db), ["k1"]);
    check("lezen: leeg, geen fout", !lezen.error && lezen.keuzes.size === 0);
    const st = await leesKanaalBureaustandaarden(als(db), ["A"]);
    check("bureaustandaarden: leeg, geen fout", !st.error && st.standaarden.size === 0);
    const fout = await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", blokken: [{ id: "geo" }] }], { bureauVan, door: null });
    check("een lijst: kan_niet, migratie 119", fout?.soort === "kan_niet" && /migratie 119/.test(fout.melding), JSON.stringify(fout));
    check("alleen volgen: niets, geen fout", (await schrijfKanaalKeuzes(als(db), [{ clientId: "k1", kanaal: "meta", volgen: true }], { bureauVan, door: null })) === null);
    check("geen terugval op app_settings", (db.tables.app_settings ?? []).length === 0);
  }

  console.log("O6 een klant zonder bureau");
  {
    const db = database();
    const fout = await schrijfKanaalKeuzes(als(db), [{ clientId: "los", kanaal: "meta", blokken: [{ id: "geo" }] }], { bureauVan, door: null });
    check("met blokken: kan_niet, geen bureau", fout?.soort === "kan_niet" && /geen bureau/.test(fout.melding) && rijen(db).length === 0);
  }

  console.log("O7 een kanaalrij raakt het Overzicht en het klantrapport niet");
  {
    const db = database();
    db.seed(INDELING_TABEL, [
      { agency_id: "A", client_id: "k1", tab: "overzicht", versie: 1, sjabloon: "lokaal", blokken: null, created_at: "2026-12-01T00:00:00Z" },
      { agency_id: "A", client_id: "k1", tab: "meta", versie: 50, sjabloon: "standaard", blokken: [{ id: "geo" }], created_at: "2026-12-07T00:00:00Z" },
      { agency_id: "A", client_id: null, tab: "overzicht", versie: 2, sjabloon: "management", blokken: null, created_at: "2026-12-01T00:00:00Z" },
      { agency_id: "A", client_id: null, tab: "google", versie: 51, sjabloon: "standaard", blokken: [{ id: "pacing" }], created_at: "2026-12-07T00:00:00Z" },
      // Een volg-rij op een kanaal met de hoogste versie: geen "geen keuze" voor het Overzicht.
      { agency_id: "A", client_id: "k1", tab: "google", versie: 52, sjabloon: "standaard", blokken: [], created_at: "2026-12-07T00:00:00Z" },
    ]);
    const { keuzes } = await leesKeuzes(als(db), ["k1"]);
    check("leesKeuzes: nog de Overzicht-keuze", keuzes.get("k1")?.sjabloon === "lokaal" && keuzes.get("k1")?.bron === "tabel", JSON.stringify([...keuzes]));
    const st = await leesBureaustandaarden(als(db), ["A"]);
    check("leesBureaustandaarden: nog de Overzicht-standaard", st.standaarden.get("A")?.sjabloon === "management");
    const { bronnen } = await leesIndelingBronnen(als(db), "k1");
    check("leesIndelingBronnen (het klantrapport): idem", bronnen?.keuze?.sjabloon === "lokaal" && bronnen.bureaustandaard?.sjabloon === "management");
    const zonder = await bouwIndelingAntwoord(als(db), "k1", null, false);
    check("bouwIndelingAntwoord zonder opties: GEEN kanalen-sleutel (het rapport vergelijkt het hele object)", zonder.antwoord !== null && !("kanalen" in zonder.antwoord));
  }

  console.log("O8 de bureaustandaard per kanaal en de proefrun");
  {
    const db = database();
    check("opslaan", (await schrijfKanaalBureaustandaard(als(db), { agencyId: "A", kanaal: "google", blokken: [{ id: "pacing" }], door: "u1" })) === null);
    const st = await leesKanaalBureaustandaarden(als(db), ["A"]);
    check("teruglezen: per bureau per kanaal", gelijk(st.standaarden.get("A")?.google?.blokken, [{ id: "pacing" }]) && st.standaarden.get("A")?.meta === undefined);
    const kaart = new Map([["k1", { sjabloon: "standaard", blokken: [{ id: "over" }] }]]);
    const p = telProefrun(["k1", "k2"], kaart, "standaard", false);
    check("telProefrun met kanaalblokken: eigen blokken en volgen, geen ander sjabloon", p.totaal === 2 && p.eigenBlokken === 1 && p.volgen === 1 && p.eigenSjabloon === 0);
    const met = telProefrun(["k1", "k2"], kaart, "standaard", true);
    check("ook toepassen: de klant met een eigen indeling", gelijk(met.teOverschrijven, ["k1"]));
    const zin = kanaalProefrunZin(p, false, "Google Ads");
    check("de zin noemt het kanaal en geen sjabloon, en zegt voor wie hij geldt", /Google Ads/.test(zin) && !/sjabloon/.test(zin) && /van wie dat kanaal heeft/.test(zin), zin);
    check("de zin met ook toepassen", /gaat hem ook volgen/.test(kanaalProefrunZin(p, true, "Meta")));
  }

  console.log("O9 migratie 122 (bron)");
  {
    const m = bron("scripts/migrations/122_dashboard_indelingen_kanaaltabs.sql");
    const code = m.split("\n").filter((r) => !r.trim().startsWith("--")).join("\n");
    check("status GEDRAAID (8 december 2026, akkoord eigenaar)", /STATUS: GEDRAAID 8 december 2026/.test(m));
    check("de oude check weg, de nieuwe met vijf waarden, in één transactie",
      /drop constraint if exists dashboard_indelingen_tab_check/.test(code) && /check \(tab in \('overzicht', 'google', 'meta', 'linkedin', 'microsoft'\)\)/.test(code)
      && /^begin;/m.test(code) && /^commit;/m.test(code));
    check("geen drop table, geen grant, geen policy", !/drop table|grant |policy/i.test(code));
    check("README_MIGRATIES noemt 122 als gedraaid", /- 122 dashboard_indelingen_kanaaltabs: GEDRAAID 8 december 2026/.test(bron("scripts/migrations/README_MIGRATIES.md")));
  }

  console.log("T-P de route: rechten, pakket, migratie 122");
  {
    const meta = (extra: Record<string, unknown> = {}) => ({ clientId: "k1", kanaal: "meta", blokken: ["geo", "pacing"], ...extra });
    let db = database();
    let r = await verwerkKanaalAanvraag(als(db), gebruiker({ role: "viewer" }), meta());
    check("een viewer: 403", r.status === 403 && rijen(db).length === 0, JSON.stringify(r));
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), meta());
    check("performance marketeer, Growth, eigen bureau: 200 en een rij", r.status === 200 && rijen(db).length === 1 && rijen(db)[0].tab === "meta", JSON.stringify(r));
    db = database();
    db.tables.agencies = [{ id: "A", licentie: "basis" }];
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), meta());
    check("pakket basis: 403 met de pakkettekst, niets geschreven", r.status === 403 && r.body.error === GEEN_EIGEN_INDELING_TEKST && rijen(db).length === 0, JSON.stringify(r));
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), { clientId: "k1", kanaal: "meta", volgen: true });
    check("pakket basis, Terug naar standaard: 200 (geen pakket nodig)", r.status === 200, JSON.stringify(r));
    db = database();
    r = await verwerkKanaalAanvraag(als(db), gebruiker({ scope: ["k2"] }), meta());
    check("klant buiten de scope: 403", r.status === 403);
    r = await verwerkKanaalAanvraag(als(db), gebruiker({ scope: ["kb"] }), meta({ clientId: "kb" }));
    check("klant van een ander bureau: 403", r.status === 403 && rijen(db).length === 0, JSON.stringify(r));
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), meta({ kanaal: "tiktok" }));
    check("een onbekend kanaal: 400", r.status === 400);
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), meta({ blokken: [{ id: "geo", metric: "cpa" }] }));
    check("een metric: 400", r.status === 400);
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), null);
    check("geen body: 400", r.status === 400);
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), meta({ doel: "bureau" }));
    check("bureaustandaard als performance marketeer: 403 (alleen beheerder)", r.status === 403, JSON.stringify(r));
    db = database();
    await schrijfKanaalKeuzes(als(db), [{ clientId: "k2", kanaal: "meta", blokken: [{ id: "geo" }] }], { bureauVan, door: null });
    const voor = rijen(db).length;
    r = await verwerkKanaalAanvraag(als(db), gebruiker({ role: "admin" }), meta({ doel: "bureau", proef: true }));
    check("bureaustandaard als admin, proefrun: 200 met de telling, niets geschreven",
      r.status === 200 && r.body.proef === true && r.body.totaal === 2 && r.body.eigenBlokken === 1 && rijen(db).length === voor, JSON.stringify(r));
    r = await verwerkKanaalAanvraag(als(db), gebruiker({ role: "admin" }), meta({ doel: "bureau", ookEigen: true }));
    const nieuw = rijen(db).slice(voor);
    check("bureaustandaard met ook toepassen: de standaard en een volg-rij voor de klant met een eigen indeling",
      r.status === 200 && nieuw.some((x) => x.client_id === null && x.tab === "meta") && nieuw.some((x) => x.client_id === "k2" && gelijk(x.blokken, [])) && r.body.overschreven === 1,
      JSON.stringify([r, nieuw]));
    const na = await leesKanaalKeuzes(als(db), ["k2"]);
    check("en daarna volgt die klant", !na.keuzes.get("k2")?.meta);
    // Het bureau terug naar de productstandaard van een kanaal (volgen met doel bureau).
    {
      const bdb = database();
      const admin = gebruiker({ role: "admin" });
      const terug = { clientId: "k1", kanaal: "google", doel: "bureau", volgen: true };
      let t = await verwerkKanaalAanvraag(als(bdb), admin, terug);
      check("bureau terug zonder bureaustandaard: 200, niets geschreven", t.status === 200 && t.body.verwijderd === false && rijen(bdb).length === 0, JSON.stringify(t));
      await schrijfKanaalBureaustandaard(als(bdb), { agencyId: "A", kanaal: "google", blokken: [{ id: "pacing" }], door: null });
      await schrijfKanaalBureaustandaard(als(bdb), { agencyId: "A", kanaal: "meta", blokken: [{ id: "geo" }], door: null });
      await schrijfKanaalKeuzes(als(bdb), [{ clientId: "k2", kanaal: "google", blokken: [{ id: "zoektermen" }] }], { bureauVan, door: null });
      t = await verwerkKanaalAanvraag(als(bdb), gebruiker(), terug);
      check("bureau terug als performance marketeer: 403", t.status === 403, JSON.stringify(t));
      t = await verwerkKanaalAanvraag(als(bdb), gebruiker({ role: "admin", scope: ["kb"], agencyIds: ["B"] }), { ...terug, clientId: "kb" });
      check("bureau terug voor een ander bureau verandert niets aan A", (await leesKanaalBureaustandaarden(als(bdb), ["A"])).standaarden.get("A")?.google !== undefined, JSON.stringify(t));
      t = await verwerkKanaalAanvraag(als(bdb), gebruiker({ role: "admin", scope: ["k1", "k2", "kb"], agencyIds: ["B"] }), terug);
      check("bureau terug voor een klant van een bureau dat niet het jouwe is: 403", t.status === 403, JSON.stringify(t));
      bdb.tables.agencies = [{ id: "A", licentie: "basis" }];
      t = await verwerkKanaalAanvraag(als(bdb), admin, terug);
      const st = await leesKanaalBureaustandaarden(als(bdb), ["A"]);
      check("bureau terug als admin (ook met pakket basis): 200, een volg-rij voor het bureau",
        t.status === 200 && t.body.verwijderd === true && rijen(bdb).at(-1)?.client_id === null && rijen(bdb).at(-1)?.tab === "google" && gelijk(rijen(bdb).at(-1)?.blokken, []), JSON.stringify(t));
      check("daarna: geen bureaustandaard Google meer, Meta blijft", st.standaarden.get("A")?.google === undefined && gelijk(st.standaarden.get("A")?.meta?.blokken, [{ id: "geo" }]), JSON.stringify([...st.standaarden]));
      const k2 = await leesKanaalKeuzes(als(bdb), ["k2"]);
      check("de klant met een eigen indeling houdt die", gelijk(k2.keuzes.get("k2")?.google?.blokken, [{ id: "zoektermen" }]));
      const tel = rijen(bdb).length;
      t = await verwerkKanaalAanvraag(als(bdb), admin, terug);
      check("nog een keer: geen loze rij", t.status === 200 && t.body.verwijderd === false && rijen(bdb).length === tel);
      const zonder = database({ met122: false });
      t = await verwerkKanaalAanvraag(als(zonder), admin, terug);
      check("zonder migratie 122: geen bureaustandaard te lezen, dus niets en geen fout", t.status === 200 && rijen(zonder).length === 0, JSON.stringify(t));
    }
    db = database({ met122: false });
    r = await verwerkKanaalAanvraag(als(db), gebruiker(), meta());
    check("zonder migratie 122: 409 met de reden", r.status === 409 && r.body.error === MIGRATIE_122_TEKST, JSON.stringify(r));
    db = database();
    r = await verwerkKanaalAanvraag(als(db), null, meta());
    check("de controle uit (geen gebruiker): het pakket geldt, Growth mag", r.status === 200);
    db = database();
    db.tables.agencies = [{ id: "A", licentie: "basis" }];
    r = await verwerkKanaalAanvraag(als(db), null, meta());
    check("de controle uit, pakket basis: 403", r.status === 403);

    const route = bron("app/api/indeling/kanaal/route.ts");
    check("de route: canAccessClient, requireUser en de verwerking", /canAccessClient\(/.test(route) && /requireUser\(/.test(route) && /verwerkKanaalAanvraag\(db, user, body\)/.test(route));
    const aanvraag = bron("lib/indeling/kanaal-aanvraag.ts");
    check("de verwerking: scope, rechten, bureaurecht, pakket en 409",
      ["canAccessClient(", "weigeringVoorKeuzes(", "weigeringVoorBureaustandaard(", "magEigenIndeling(", "status: 409"].every((t) => aanvraag.includes(t)));
  }

  console.log("T-K5 wat de server uitlevert, ook aan een viewer");
  {
    const db = database();
    db.seed(INDELING_TABEL, [
      { agency_id: "A", client_id: "k1", tab: "meta", versie: 1, sjabloon: "standaard", blokken: [{ id: "geo" }, { id: "weglekken" }], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "A", client_id: null, tab: "google", versie: 2, sjabloon: "standaard", blokken: [{ id: "zoektermen" }, { id: "pacing" }], created_at: "2026-12-06T00:00:00Z" },
      { agency_id: "A", client_id: null, tab: "linkedin", versie: 3, sjabloon: "standaard", blokken: [{ id: "gezondheid", voorKlant: false }], created_at: "2026-12-06T00:00:00Z" },
    ]);
    const viewer = { id: "v", role: "viewer" as const, scope: "all" as const, agencyIds: ["A"], isPlatform: false };
    const v = await bouwIndelingAntwoord(als(db), "k1", viewer, true, { metKanalen: true });
    // Review 12 december 2026: een lijst van het bureau gaat als bureaustandaard, met wat verborgen is als alleen
    // { id, voorKlant: false } (bij één kanaal gaat het sjabloon van de klant voor, en dan moet de browser weten
    // wat het bureau verborg). Getekend wordt hetzelfde: zie de controle hieronder.
    check("viewer: Meta zonder weglekken (eigen keuze), Google en LinkedIn van het bureau met de verborgen blokken als vlag",
      gelijk(v.antwoord?.kanalen, { keuze: { meta: [{ id: "geo" }] }, bureaustandaard: { google: [{ id: "zoektermen", voorKlant: false }, { id: "pacing" }], linkedin: [{ id: "gezondheid", voorKlant: false }] } }), JSON.stringify(v.antwoord?.kanalen));
    const k = v.antwoord?.kanalen;
    const tekent = (kanaal: "google" | "linkedin" | "meta") => JSON.stringify(kanaalLijstVoorPagina(kanaal, { url: null, keuze: k?.keuze[kanaal], bureau: k?.bureaustandaard[kanaal], kijker: true, gelezen: true }));
    check("viewer tekent wat hij altijd tekende: Google pacing, Meta geo, LinkedIn een leeg raster",
      tekent("google") === JSON.stringify([{ id: "pacing" }]) && tekent("meta") === JSON.stringify([{ id: "geo" }]) && tekent("linkedin") === "[]", `${tekent("google")} ${tekent("meta")} ${tekent("linkedin")}`);
    const a = await bouwIndelingAntwoord(als(db), "k1", null, false, { metKanalen: true });
    check("beheerder: ongefilterd, met de bureaustandaard apart",
      gelijk(a.antwoord?.kanalen, {
        keuze: { meta: [{ id: "geo" }, { id: "weglekken" }] },
        bureaustandaard: { google: [{ id: "zoektermen" }, { id: "pacing" }], linkedin: [{ id: "gezondheid", voorKlant: false }] },
      }), JSON.stringify(a.antwoord?.kanalen));
    check("kanaalVoorKijker los", gelijk(kanaalVoorKijker({ keuze: { meta: [{ id: "geo" }, { id: "weglekken" }] }, bureaustandaard: { google: [{ id: "zoektermen" }, { id: "pacing" }] } }),
      { keuze: { meta: [{ id: "geo" }] }, bureaustandaard: { google: [{ id: "zoektermen", voorKlant: false }, { id: "pacing" }] } }));
    const pagina = await leesIndelingVoorPagina("k1", { afgedwongen: true, gebruiker: async () => viewer, database: als(db) });
    check("de pagina, als viewer: gefilterd", gelijk(pagina.antwoord?.kanalen?.keuze.meta, [{ id: "geo" }]) && pagina.kijker === true, JSON.stringify(pagina));
    // Een trage kanaallezing houdt het Overzicht niet tegen: dan ontbreekt alleen `kanalen`.
    const traag = await leesIndelingVoorPagina("k1", {
      afgedwongen: false, database: als(db), wachtMs: 150,
      kanalen: () => new Promise((los) => setTimeout(() => los({ keuze: {}, bureaustandaard: {} }), 1000)),
    });
    check("trage kanaallezing: het antwoord van het Overzicht staat er, zonder kanalen",
      traag.antwoord !== null && traag.antwoord.opslag === true && !("kanalen" in traag.antwoord), JSON.stringify(traag));
    const kapot = await leesIndelingVoorPagina("k1", { afgedwongen: false, database: als(db), kanalen: async () => null });
    check("kapotte kanaallezing: kanalen null (de browser toont de standaard, zonder editor)", kapot.antwoord !== null && kapot.antwoord.kanalen === null);
    const route = bron("app/api/indeling/sjabloon/route.ts");
    check("de GET-route vraagt de kanalen mee", /bouwIndelingAntwoord\(db, clientId, user, afgedwongen, \{ metKanalen: true \}\)/.test(route));
    const server = bron("lib/indeling/indeling-server.ts");
    check("de kanaallezing loopt gelijk op met het Overzicht (gestart vóór de Overzicht-lezing)",
      server.indexOf("const kanaalBelofte = opties.metKanalen ? leesKanaalIndelingen(db, clientId) : null;") > 0
      && server.indexOf("const kanaalBelofte") < server.indexOf("await leesIndelingBronnen(db, clientId)", server.indexOf("export async function bouwIndelingAntwoord")));
  }
}

main().catch((e) => check("draait", false, String((e as Error)?.stack ?? e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
