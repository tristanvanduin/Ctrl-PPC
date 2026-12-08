// De herstelknop van de dashboard-indelingen (docs/herstelknop-dashboard-indelingen.md, sectie 5):
// het herstel van oude versies door de validator, de leesroute (volgorde, lege staten, alleen lezen),
// de rechten (settings:write, Growth+, viewer, indeling:bureau) en de bureaugrens, de namen, dat
// terugzetten een NIEUWE versie is, en de UI-staat in editor-staat.ts.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_versies_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import { ALL_CLIENTS, can, capabilityForApi } from "../auth/roles";
import { magBureau } from "../auth/bureaugrens";
import { weergavenaam } from "../auth/weergavenaam";
import { GEEN_EIGEN_INDELING_TEKST } from "../chat/toegang";
import { SJABLOON_IDS } from "../benchmark/sjabloon-voorstel";
import { BLOK_CATALOGUS, MAX_BLOKKEN } from "./catalogus";
import { sjabloonBlokken, type DashboardIndeling } from "./sjablonen";
import { valideerIndeling } from "./valideer";
import {
  INDELING_TABEL, kiesBureau, leesBureaustandaarden, leesKeuzes, schrijfBureaustandaard, schrijfKeuzes, vergeetTabelstand,
} from "./keuze-opslag";
import { bureauVoorToets } from "./rechten";
import { MAX_VERSIES, aantalBlokkenTekst, datumVanVersie, herstelVersie, type Herstel, type IndelingVersie, type VersiesAntwoord } from "./versies";
import { versiesVoorEditor, type VersieGebruiker } from "./versies-server";
import {
  antwoordGeldt, beginConcept, conceptAlsIndeling, conceptUitVersie, conceptVoorDoel, haalWeg, kiesSjabloon, kiesSjabloonVoor, leegTekst, lijstDoel,
  opslagActie, terugNaDoelWissel, versieLijstUitAntwoord, versieRegel, versiesUrl, voorbeeldTekst, voorbeeldVanConcept,
} from "./editor-staat";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const als = (f: FakeSupabase) => f as unknown as SupabaseClient;
const bron = (pad: string) => readFileSync(join(__dirname, "..", "..", pad), "utf8");
const J = (x: unknown) => JSON.stringify(x);
const ids = (i: DashboardIndeling | null | undefined) => (i?.blokken ?? []).map((b) => b.id).join();
/** Commentaar eruit, voor de statische controles. */
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

// ── De gedeelde opzet ───────────────────────────────────────────────────────

const tijd = (versie: number) => new Date(Date.UTC(2026, 10, 1) + versie * 3_600_000).toISOString();
function rij(versie: number, agency: string, client: string | null, sjabloon: string, blokken: unknown, door: string | null) {
  return { id: `v${versie}`, agency_id: agency, client_id: client, tab: "overzicht", versie, sjabloon, blokken, aangemaakt_door: door, created_at: tijd(versie) };
}

function maakDb(): FakeSupabase {
  const db = new FakeSupabase();
  db.seed("agencies", [{ id: "A", licentie: "growth" }, { id: "B", licentie: "growth" }, { id: "C", licentie: "starter" }]);
  db.seed("accounts", [
    { client_id: "kA1", agency_id: "A" }, { client_id: "kA2", agency_id: "A" }, { client_id: "kB1", agency_id: "B" },
    { client_id: "kC1", agency_id: "C" }, { client_id: "kAB", agency_id: "A" }, { client_id: "kAB", agency_id: "B" },
    { client_id: "kLos", agency_id: null }, { client_id: "kVerhuisd", agency_id: "B" },
  ]);
  db.seed("user_agencies", [{ user_id: "uA", agency_id: "A" }, { user_id: "uM", agency_id: "A" }, { user_id: "uB", agency_id: "B" }]);
  db.seed("platform_beheerders", [{ user_id: "uP" }]);
  const rijen = [];
  for (let v = 1; v <= 25; v += 1) {
    if (v === 3) rijen.push(rij(3, "A", "kA1", "lokaal", [{ id: "pacing" }, { id: "watnu", voorKlant: false }], "uA"));
    else if (v === 9) rijen.push(rij(9, "A", "kA1", "beurs", null, "uOud"));
    else if (v === 10) rijen.push(rij(10, "A", "kA1", "lokaal", ["pacing", "topcampagnes", { id: "doel", metric: "kleur" }], "uM"));
    else if (v === 24) rijen.push(rij(24, "A", "kA1", "standaard", [], "uA"));
    else if (v === 25) rijen.push(rij(25, "A", "kA1", "ecommerce", null, "uP"));
    else rijen.push(rij(v, "A", "kA1", "lokaal", [{ id: "pacing" }], null));
  }
  rijen.push(rij(99, "A", "kA1", "standaard", ["rls-proef-1"], null)); // een proefrij van check-rls-scheiding
  rijen.push(rij(50, "B", "kA1", "lokaal", [{ id: "pacing" }], "uB")); // een rij van een ander bureau
  rijen.push(rij(7, "A", "kVerhuisd", "lokaal", [{ id: "pacing" }], "uA")); // id v7 dubbel met kA1 v7: ander id
  rijen[rijen.length - 1].id = "v7-verhuisd";
  rijen.push(rij(30, "A", null, "management", null, "uA"));
  rijen.push(rij(31, "A", null, "lokaal", [{ id: "pacing" }], "uA"));
  rijen.push(rij(32, "B", null, "beurs", null, "uB"));
  rijen.push(rij(40, "A", "kAB", "lokaal", [{ id: "pacing" }], "uA"));
  rijen.push(rij(41, "B", "kAB", "beurs", null, "uB"));
  db.seed(INDELING_TABEL, rijen);
  return db;
}

type G = NonNullable<VersieGebruiker>;
const scopeA = ["kA1", "kA2", "kAB"];
const adminA: G = { id: "uA", role: "admin", scope: scopeA, agencyIds: ["A"], isPlatform: false };
const marketeerA: G = { id: "uM", role: "performance_marketeer", scope: scopeA, agencyIds: ["A"], isPlatform: false };
const viewerA: G = { id: "uV", role: "viewer", scope: ["kA1"], agencyIds: ["A"], isPlatform: false };
const beursA: G = { id: "uBm", role: "beurs_manager", scope: ["kA1"], agencyIds: ["A"], isPlatform: false };
const adminB: G = { id: "uB", role: "admin", scope: ["kB1", "kAB"], agencyIds: ["B"], isPlatform: false };
const adminC: G = { id: "uC", role: "admin", scope: ["kC1"], agencyIds: ["C"], isPlatform: false };
const platform: G = { id: "uP", role: "admin", scope: ALL_CLIENTS, agencyIds: [], isPlatform: true };

const NAMEN: Record<string, string> = { uA: "Anna", uM: "Mo", uOud: "Oud", uP: "Platform Piet" };
function nepNamen() {
  const gevraagd: string[] = [];
  return { gevraagd, naamVan: async (id: string) => { gevraagd.push(id); return NAMEN[id] ?? null; } };
}

/** De database geeft de versie (identity); de nagebootste niet, dus hier nummeren. */
function nummer(db: FakeSupabase): void {
  const rijen = db.tables[INDELING_TABEL] ?? [];
  let hoogste = Math.max(0, ...rijen.map((r) => Number(r.versie) || 0));
  for (const r of rijen) if (r.versie === undefined) r.versie = ++hoogste;
}

async function lees(db: FakeSupabase, clientId: string, doel: "klant" | "bureau", user: VersieGebruiker, max?: number) {
  const n = nepNamen();
  const u = await versiesVoorEditor(als(db), { clientId, doel, user, max }, { naamVan: n.naamVan });
  const body = u.body as VersiesAntwoord & { error?: string };
  return { status: u.status, body, versies: body.versies ?? [], gevraagd: n.gevraagd };
}
const vind = (vs: IndelingVersie[], versie: number) => vs.find((v) => v.versie === versie);

async function main(): Promise<void> {
  console.log("[H] herstelVersie: door dezelfde validator, met een melding per ingreep");
  const okUitkomsten: Herstel[] = [];
  {
    for (const s of SJABLOON_IDS) {
      for (const w of ["oud", "nieuw"] as const) {
        const blokken = sjabloonBlokken(s, w).map((id) => ({ id }));
        const h = herstelVersie(s, blokken);
        const v = valideerIndeling({ sjabloon: s, blokken });
        okUitkomsten.push(h);
        check(`T-H1 ${s}/${w}: ongewijzigd en zonder meldingen`, h.ok && v.ok && J(h.indeling) === J(v.indeling) && h.meldingen.length === 0, J(h));
      }
    }
    const eigen: Array<[string, unknown[]]> = [
      ["lokaal", [{ id: "doel", metric: "omzet" }, { id: "jaarprognose", metric: "omzet" }, { id: "pacing" }]],
      ["lokaal", [{ id: "watnu", voorKlant: false }, { id: "doel", voorKlant: true, metric: "roas" }]],
      ["lokaal", ["pacing", "watnu", "logboek"]],
    ];
    for (const [s, b] of eigen) {
      const h = herstelVersie(s, b);
      const v = valideerIndeling({ sjabloon: s, blokken: b });
      okUitkomsten.push(h);
      check(`T-H1 eigen ${J(b)}: gelijk aan de validator`, h.ok && v.ok && J(h.indeling) === J(v.indeling) && h.meldingen.length === 0, J(h));
    }

    const h2 = herstelVersie("lokaal", null);
    check("T-H2 alleen een sjabloon", h2.ok && h2.indeling.blokken === null && h2.meldingen.length === 0, J(h2));
    const h3 = herstelVersie("lokaal", ["pacing", "topcampagnes"]);
    okUitkomsten.push(h3, h2);
    check("T-H3 een vervallen blok valt weg met een melding", h3.ok && ids(h3.indeling) === "pacing" && h3.meldingen.length === 1 && /"topcampagnes" bestaat niet meer/.test(h3.meldingen[0]), J(h3));
    const h4 = herstelVersie("lokaal", ["pacing", { id: "pacing" }]);
    okUitkomsten.push(h4);
    check("T-H4 dubbel: één keer gehouden", h4.ok && ids(h4.indeling) === "pacing" && h4.meldingen.length === 1 && /stond er twee keer in/.test(h4.meldingen[0]), J(h4));
    const h5 = herstelVersie("lokaal", [{ id: "doel", metric: "kleur" }]);
    okUitkomsten.push(h5);
    check("T-H5 een vervallen metric: weer de standaard, met de naam uit de catalogus",
      h5.ok && J(h5.indeling.blokken) === J([{ id: "doel" }]) && h5.meldingen.length === 1
      && h5.meldingen[0].includes(`de metric "kleur" van ${BLOK_CATALOGUS.doel.naam} bestaat niet meer`), J(h5));
    const h6 = herstelVersie("lokaal", [{ id: "kanaaltotalen", metric: "kosten" }]);
    okUitkomsten.push(h6);
    check("T-H6 een metric bij een blok zonder keuze", h6.ok && J(h6.indeling.blokken) === J([{ id: "kanaaltotalen" }]) && h6.meldingen.length === 1, J(h6));
    const h7 = herstelVersie("lokaal", [{ id: "watnu", voorKlant: "nee" }]);
    okUitkomsten.push(h7);
    check("T-H7 een onleesbare voorKlant", h7.ok && J(h7.indeling.blokken) === J([{ id: "watnu" }]) && h7.meldingen.length === 1 && /zichtbaarheid/.test(h7.meldingen[0]), J(h7));
    const h8 = herstelVersie("lokaal", [{ id: "pacing", kleur: "rood" }]);
    okUitkomsten.push(h8);
    check("T-H8 een instelling die niet meer bestaat", h8.ok && J(h8.indeling.blokken) === J([{ id: "pacing" }]) && /instelling die niet meer bestaat/.test(h8.meldingen.join()), J(h8));
    const alle = Object.keys(BLOK_CATALOGUS);
    check("T-H9 voorwaarde: de catalogus heeft meer dan MAX_BLOKKEN blokken", alle.length > MAX_BLOKKEN, String(alle.length));
    const h9 = herstelVersie("management", alle.slice(0, MAX_BLOKKEN + 1).map((id) => ({ id })));
    okUitkomsten.push(h9);
    check("T-H9 te veel blokken: afgekapt met één melding", h9.ok && h9.indeling.blokken?.length === MAX_BLOKKEN && h9.meldingen.length === 1 && h9.meldingen[0].includes(`meer dan ${MAX_BLOKKEN} blokken`), J(h9));
    const h10 = herstelVersie("standaard", [{ id: "pacing" }]);
    check("T-H10 de standaard zonder Kanaaltotalen: niet terug te zetten", !h10.ok && /kan niet uit de standaard/.test(h10.fout), J(h10));
    const h11 = herstelVersie("lokaal", [{ id: "doel", metric: "omzet" }, { id: "jaarprognose", metric: "conversies" }]);
    check("T-H11 twee metrics in de gedeelde reeks", !h11.ok && /dezelfde reeks/.test(h11.fout), J(h11));
    const h12 = herstelVersie("lokaal", ["weg1", "weg2"]);
    check("T-H12 geen enkel blok bestaat nog", !h12.ok && h12.fout === "geen van de blokken bestaat nog", J(h12));
    const h13 = herstelVersie("merkbekendheid", null);
    check("T-H13 een vervallen sjabloon", !h13.ok && /bestaat niet meer/.test(h13.fout), J(h13));
    check("T-H14 elke ok-uitkomst haalt de validator (nooit iets kapots)", okUitkomsten.every((h) => h.ok && valideerIndeling(h.indeling).ok));
    check("een blok zonder naam", (() => { const h = herstelVersie("lokaal", ["pacing", { metric: "kosten" }]); return h.ok && /zonder naam/.test(h.meldingen.join()); })());
  }

  console.log("[V] lezen, volgorde en lege staten");
  {
    vergeetTabelstand();
    const db = maakDb();
    const r = await lees(db, "kA1", "klant", marketeerA);
    const nrs = r.versies.map((v) => v.versie);
    check("T-V1 200, 20 versies, numeriek aflopend 25..6, meer, geschiedenis", r.status === 200 && r.versies.length === MAX_VERSIES
      && J(nrs) === J(Array.from({ length: 20 }, (_, i) => 25 - i)) && r.body.meer === true && r.body.geschiedenis === true, J(nrs));
    check("T-V2 geen proefrij (99) en geen rij van bureau B (50)", !vind(r.versies, 99) && !vind(r.versies, 50));
    check("T-V3 alleen de nieuwste is actief", r.versies.filter((v) => v.actief).map((v) => v.versie).join() === "25");
    const v24 = vind(r.versies, 24);
    check("T-V4 een volg-rij", v24?.volgen === true && v24.herstel === null, J(v24));

    const r30 = await lees(db, "kA1", "klant", marketeerA, 30);
    const v10 = vind(r30.versies, 10);
    check("T-V5 versie 10 opgeschoond: pacing en doel, twee meldingen, drie opgeslagen",
      !!v10?.herstel?.ok && ids(v10.herstel.indeling) === "pacing,doel" && v10.herstel.meldingen.length === 2
      && /topcampagnes/.test(v10.herstel.meldingen.join()) && /kleur/.test(v10.herstel.meldingen.join()) && v10.aantalOpgeslagen === 3, J(v10));
    check("   met max 30: alle 25 rijen van kA1 onder A, geen meer", r30.versies.length === 25 && r30.body.meer === false, String(r30.versies.length));

    const r6 = await lees(db, "kA2", "klant", marketeerA);
    check("T-V6 een klant zonder rijen", r6.status === 200 && r6.versies.length === 0 && r6.body.geschiedenis === true && r6.body.meer === false, J(r6.body));
    const verhuisd: G = { ...adminB, scope: ["kVerhuisd"] };
    const r7 = await lees(db, "kVerhuisd", "klant", verhuisd);
    check("T-V7 een verhuisde klant: de rij onder het vorige bureau telt niet", r7.status === 200 && r7.versies.length === 0, J(r7.body));

    const r10 = await lees(db, "kA1", "bureau", adminA);
    check("T-V10 de bureaustandaard: 31 dan 30, geen klantrijen, geen 32 van B, 31 actief",
      r10.status === 200 && r10.versies.map((v) => v.versie).join() === "31,30" && r10.versies[0].actief && !r10.versies[1].actief && r10.body.doel === "bureau", J(r10.body));
    const v30 = vind(r10.versies, 30);
    check("   versie 30 (alleen een sjabloon) is terug te zetten", !!v30?.herstel?.ok && v30.herstel.indeling.blokken === null && v30.aantalOpgeslagen === null, J(v30));

    vergeetTabelstand();
    const zonder = maakDb();
    zonder.faalOp(INDELING_TABEL);
    const r8 = await lees(zonder, "kA1", "klant", marketeerA);
    check("T-V8 zonder tabel: geen geschiedenis, geen fout", r8.status === 200 && r8.body.geschiedenis === false && r8.versies.length === 0, J(r8.body));
    vergeetTabelstand();
    const kapot = maakDb();
    kapot.faalOp(INDELING_TABEL, "permission denied for table dashboard_indelingen");
    const r9 = await lees(kapot, "kA1", "klant", marketeerA);
    check("T-V9 een andere fout: 500 met de reden, geen versies", r9.status === 500 && /Versies niet te lezen/.test(r9.body.error ?? "") && !("versies" in r9.body), J(r9));
    vergeetTabelstand();
  }

  console.log("[V] terugzetten maakt een NIEUWE versie; niets wordt overschreven");
  {
    vergeetTabelstand();
    const db = maakDb();
    const lijst = (await lees(db, "kA1", "klant", marketeerA, 30)).versies;
    const v3 = vind(lijst, 3)!;
    check("versie 3 door Anna, terug te zetten zonder meldingen", v3.door === "Anna" && !!v3.herstel?.ok && v3.herstel.meldingen.length === 0, J(v3));
    const voor = J(db.tables[INDELING_TABEL]);
    const aantalVoor = db.tables[INDELING_TABEL].length;
    const h3 = v3.herstel as Extract<Herstel, { ok: true }>;
    const fout = await schrijfKeuzes(als(db), [{ clientId: "kA1", sjabloon: h3.indeling.sjabloon, blokken: h3.indeling.blokken }], { bureauVan: new Map([["kA1", "A"]]), door: "uM" });
    nummer(db);
    const na = db.tables[INDELING_TABEL];
    const nieuw = na[na.length - 1];
    check("T-V11 geen fout, één rij erbij", fout === null && na.length === aantalVoor + 1, J(fout));
    check("T-V11 elke oude rij diep gelijk", J(na.slice(0, aantalVoor)) === voor);
    check("T-V11 de nieuwe rij: bureau A, klant kA1, door uM, lokaal met de blokken van versie 3",
      nieuw.agency_id === "A" && nieuw.client_id === "kA1" && nieuw.aangemaakt_door === "uM" && nieuw.sjabloon === "lokaal"
      && J(nieuw.blokken) === J([{ id: "pacing" }, { id: "watnu", voorKlant: false }]) && nieuw.versie === 100, J(nieuw));

    const k = await leesKeuzes(als(db), ["kA1"]);
    const keuze = k.keuzes.get("kA1");
    check("T-V12 leesKeuzes geeft de teruggezette inhoud", keuze?.sjabloon === "lokaal" && J(keuze.blokken) === J([{ id: "pacing" }, { id: "watnu", voorKlant: false }]), J(keuze));
    const daarna = (await lees(db, "kA1", "klant", marketeerA, 30)).versies;
    check("T-V12 versie 100 bovenaan als actief, versie 3 staat er nog, 25 niet meer actief",
      daarna[0].versie === 100 && daarna[0].actief && daarna[0].doorJij && !!vind(daarna, 3) && vind(daarna, 25)?.actief === false, J(daarna.slice(0, 2)));
    const standaard20 = (await lees(db, "kA1", "klant", marketeerA)).versies;
    check("   met de standaard (20): 100 en 25 t/m 7", standaard20.map((v) => v.versie).join() === [100, ...Array.from({ length: 19 }, (_, i) => 25 - i)].join());

    // De keten: herstel -> concept -> opslagActie -> de validator van de route -> wat er geschreven is.
    for (const nr of [3, 10]) {
      const v = vind(lijst, nr)!;
      const c = conceptUitVersie(v, "nieuw");
      const a = c ? opslagActie(c) : null;
      const route = a?.soort === "keuze" ? valideerIndeling({ sjabloon: a.indeling.sjabloon, blokken: a.indeling.blokken ?? null }) : null;
      check(`T-K1 versie ${nr}: concept, opslagActie en de validator van de route stemmen met het herstel`,
        !!c && a?.soort === "keuze" && !!route?.ok && v.herstel?.ok === true && J(route.indeling) === J(v.herstel.indeling), J({ c, a, route }));
    }
    check("T-K1 versie 3: de payload is precies wat T-V11 wegschreef", (() => {
      const a = opslagActie(conceptUitVersie(v3, "oud")!);
      return a.soort === "keuze" && J(a.indeling.blokken) === J(nieuw.blokken);
    })());

    const v10 = vind(lijst, 10)!;
    const h10 = v10.herstel as Extract<Herstel, { ok: true }>;
    const aantal = db.tables[INDELING_TABEL].length;
    check("T-V14 versie 10 terugzetten lukt", (await schrijfKeuzes(als(db), [{ clientId: "kA1", sjabloon: h10.indeling.sjabloon, blokken: h10.indeling.blokken }], { bureauVan: new Map([["kA1", "A"]]), door: "uM" })) === null);
    nummer(db);
    const r14 = db.tables[INDELING_TABEL][aantal];
    check("T-V14 de nieuwe rij heeft geen topcampagnes en geen metric kleur",
      !J(r14.blokken).includes("topcampagnes") && !J(r14.blokken).includes("kleur") && J(r14.blokken) === J([{ id: "pacing" }, { id: "doel" }]), J(r14));

    const bureauLijst = (await lees(db, "kA1", "bureau", adminA)).versies;
    const v30 = vind(bureauLijst, 30)!;
    const h30 = v30.herstel as Extract<Herstel, { ok: true }>;
    const voorB = J(db.tables[INDELING_TABEL]);
    const aantalB = db.tables[INDELING_TABEL].length;
    check("T-V13 de bureaustandaard terugzetten lukt", (await schrijfBureaustandaard(als(db), { agencyId: "A", sjabloon: h30.indeling.sjabloon, blokken: h30.indeling.blokken, door: "uA" })) === null);
    nummer(db);
    const naB = db.tables[INDELING_TABEL];
    check("T-V13 één rij erbij met client_id null, oude rijen ongewijzigd",
      naB.length === aantalB + 1 && naB[aantalB].client_id === null && naB[aantalB].agency_id === "A" && J(naB.slice(0, aantalB)) === voorB, J(naB[aantalB]));
    const st = await leesBureaustandaarden(als(db), ["A"]);
    check("T-V13 de bureaustandaard is weer management", st.standaarden.get("A")?.sjabloon === "management" && st.standaarden.get("A")?.blokken === null, J(st.standaarden.get("A")));
    const bureauNa = (await lees(db, "kA1", "bureau", adminA)).versies;
    check("   en in de lijst: de nieuwe bovenaan, 31 en 30 staan er nog", bureauNa[0].actief && bureauNa[0].sjabloon === "management" && !!vind(bureauNa, 31) && !!vind(bureauNa, 30), J(bureauNa.map((v) => v.versie)));
    vergeetTabelstand();
  }

  console.log("[R] rechten, viewer, Growth en de bureaugrens");
  {
    const oud = (user: G | null, lijst: (string | null)[] | undefined) => {
      if (!lijst) return undefined;
      const vreemd = user ? lijst.find((b) => !magBureau(user, b)) : undefined;
      return vreemd !== undefined ? vreemd : kiesBureau(lijst);
    };
    const gevallen: Array<[G | null, (string | null)[] | undefined]> = [
      [null, ["A"]], [adminA, ["A"]], [adminA, ["A", "B"]], [adminA, ["B"]], [adminA, [null]], [platform, ["A", "B"]], [adminA, undefined], [adminA, []],
    ];
    for (const [u, l] of gevallen) check(`T-R1 bureauVoorToets ${u?.id ?? "null"} ${J(l)} gelijk aan de oude regel`, bureauVoorToets(u, l) === oud(u, l), `${bureauVoorToets(u, l)} vs ${oud(u, l)}`);

    vergeetTabelstand();
    const db = maakDb();
    const geen = (r: { body: object }) => !("versies" in r.body);
    const r2 = await lees(db, "kA1", "klant", viewerA);
    check("T-R2 een viewer: 403, geen versies, geen namen gevraagd", r2.status === 403 && geen(r2) && r2.gevraagd.length === 0, J(r2));
    const r2b = await lees(db, "kA1", "bureau", viewerA);
    check("   ook niet voor de bureaustandaard", r2b.status === 403 && geen(r2b));
    check("T-R3 een beurs-manager (geen settings:write)", (await lees(db, "kA1", "klant", beursA)).status === 403);
    check("T-R4 geen rol", (await lees(db, "kA1", "klant", { ...marketeerA, role: null })).status === 403);
    const r5 = await lees(db, "kB1", "klant", adminA);
    check("T-R5 een klant buiten de scope", r5.status === 403 && geen(r5), J(r5.body));
    const r6 = await lees(db, "kB1", "klant", { ...adminA, scope: ["kA1", "kB1"] });
    check("T-R6 binnen de scope maar van een ander bureau: de bureaugrens", r6.status === 403 && r6.body.error === "Onvoldoende rechten voor klant kB1" && geen(r6), J(r6.body));
    const r7 = await lees(db, "kAB", "klant", adminA);
    check("T-R7 een klant in A en B (B niet van jou)", r7.status === 403 && geen(r7), J(r7.body));
    const r8 = await lees(db, "kAB", "klant", platform);
    check("T-R8 platform, kAB: alleen de rij onder kiesBureau (A), en die is actief",
      r8.status === 200 && r8.versies.map((v) => v.versie).join() === "40" && r8.versies[0].actief && kiesBureau(["A", "B"]) === "A", J(r8.body));
    const r9 = await lees(db, "kC1", "klant", adminC);
    check("T-R9 een starterbureau: de pakkettekst", r9.status === 403 && r9.body.error === GEEN_EIGEN_INDELING_TEKST && geen(r9), J(r9.body));
    const r10 = await lees(db, "kC1", "klant", null);
    check("T-R10 ook met de controle uit: het pakket is geen login-regel", r10.status === 403 && r10.body.error === GEEN_EIGEN_INDELING_TEKST, J(r10.body));
    const r11 = await lees(db, "kA1", "klant", null);
    check("T-R11 de controle uit: 200, geen namen, niemand is jij, niets gevraagd",
      r11.status === 200 && r11.versies.length === 20 && r11.versies.every((v) => v.door === null && !v.doorJij) && r11.gevraagd.length === 0, J(r11.gevraagd));
    const r12 = await lees(db, "kA1", "bureau", marketeerA);
    check("T-R12 een marketeer en de bureaustandaard: alleen een beheerder", r12.status === 403 && /Alleen een beheerder/.test(r12.body.error ?? "") && geen(r12), J(r12.body));
    const r13 = await lees(db, "kA1", "bureau", adminB);
    check("T-R13 admin van B, kA1 buiten de scope, bureau", r13.status === 403 && geen(r13), J(r13.body));
    const r14 = await lees(db, "kA1", "bureau", { ...adminB, scope: ["kA1"] });
    check("T-R14 admin van B met kA1 in de scope: niet zijn bureau", r14.status === 403 && r14.body.error === "Onvoldoende rechten voor dit bureau", J(r14.body));
    const r15 = await lees(db, "kLos", "klant", platform);
    check("T-R15 een klant zonder bureau: lege lijst", r15.status === 200 && r15.versies.length === 0, J(r15.body));
    const r16 = await lees(db, "kLos", "bureau", platform);
    check("T-R16 een klant zonder bureau heeft geen bureaustandaard", r16.status === 400 && r16.body.error === "Een bureaustandaard hoort bij een bureau", J(r16.body));
    const r17 = await lees(db, "kNieuw", "klant", { ...adminA, scope: ["kNieuw"] });
    check("T-R17 een onbekende klant (geen accountrij, dus geen bureau): 403, geen 404", r17.status === 403 && geen(r17), J(r17));
    check("T-R18 de poortwachter: settings:write voor GET en POST, viewer niet, marketeer wel",
      capabilityForApi("/api/indeling/versies", "GET") === "settings:write" && capabilityForApi("/api/indeling/versies", "POST") === "settings:write"
      && !can("viewer", "settings:write") && can("performance_marketeer", "settings:write"));
    const r19 = await lees(db, "kB1", "klant", adminB);
    check("   een admin van B ziet zijn eigen klant (lege lijst, geen rijen)", r19.status === 200 && r19.versies.length === 0, J(r19.body));
    vergeetTabelstand();
  }

  console.log("[N] namen, alleen binnen de bureaugrens");
  {
    vergeetTabelstand();
    const db = maakDb();
    const r = await lees(db, "kA1", "klant", marketeerA, 30);
    const v = (n: number) => vind(r.versies, n);
    check("T-N1 versie 3 door Anna", v(3)?.door === "Anna", J(v(3)));
    check("T-N1 versie 10 is van de vrager zelf: jij, zonder naam", v(10)?.doorJij === true && v(10)?.door === null, J(v(10)));
    check("T-N1 een oud-lid zonder gedeeld bureau: geen naam", v(9)?.door === null, J(v(9)));
    check("T-N1 een platformbeheerder als auteur: geen naam", v(25)?.door === null, J(v(25)));
    check("T-N1 zonder auteur: geen naam", r.versies.filter((x) => ![3, 9, 10, 24, 25].includes(x.versie)).every((x) => x.door === null && !x.doorJij));
    check("T-N2 alleen uA gevraagd, één keer", r.gevraagd.join() === "uA", J(r.gevraagd));
    check("T-N3 weergavenaam", weergavenaam({ user_metadata: { full_name: " Anna " } }) === "Anna" && weergavenaam({ email: "mo@x.nl" }) === "mo" && weergavenaam({}) === "Naamloze gebruiker");
    const p = await lees(db, "kA1", "klant", platform, 30);
    check("   een platformbeheerder als vrager ziet alle namen (zoals /api/team)", vind(p.versies, 9)?.door === "Oud" && vind(p.versies, 25)?.doorJij === true, J(p.gevraagd));
    vergeetTabelstand();
    const kapot = maakDb();
    kapot.faalOp("user_agencies", "permission denied");
    const r4 = await lees(kapot, "kA1", "klant", marketeerA, 30);
    check("T-N4 de namen niet te lezen: de lijst gaat door, zonder namen", r4.status === 200 && r4.versies.length === 25 && r4.versies.every((x) => x.door === null) && r4.gevraagd.length === 0, J(r4.body.error));
    vergeetTabelstand();
  }

  console.log("[E] de UI-staat (editor-staat.ts)");
  {
    const versie = (over: Partial<IndelingVersie>): IndelingVersie => ({
      id: "x", versie: 5, opgeslagenOp: "2026-12-03T13:05:00Z", door: null, doorJij: false, actief: false, volgen: false,
      sjabloon: "lokaal", aantalOpgeslagen: null, herstel: { ok: true, indeling: { sjabloon: "lokaal", blokken: null }, meldingen: [] }, ...over,
    });
    const e1 = conceptUitVersie(versie({}), "nieuw");
    check("T-E1 alleen een sjabloon: niet aangepast, geen volger, de sjabloonlijst",
      !!e1 && e1.sjabloon === "lokaal" && !e1.aangepast && !e1.volgt && e1.blokken.map((b) => b.id).join() === sjabloonBlokken("lokaal", "nieuw").join(), J(e1));
    const a1 = e1 ? opslagActie(e1) : null;
    check("T-E1 Opslaan schrijft { lokaal, null }", a1?.soort === "keuze" && J(a1.indeling) === J({ sjabloon: "lokaal", blokken: null }), J(a1));
    const h3 = herstelVersie("lokaal", [{ id: "pacing" }, { id: "watnu", voorKlant: false }]);
    const v3 = versie({ herstel: h3, aantalOpgeslagen: 2 });
    const e2 = conceptUitVersie(v3, "nieuw");
    const a2 = e2 ? opslagActie(e2) : null;
    check("T-E2 eigen blokken: aangepast, geen volger, opslagActie gelijk aan het herstel",
      !!e2 && e2.aangepast && !e2.volgt && a2?.soort === "keuze" && h3.ok && J(a2.indeling) === J(h3.indeling), J(a2));
    check("T-E3 actief, volgen, niet ok, geen herstel: geen concept",
      conceptUitVersie(versie({ actief: true }), "nieuw") === null && conceptUitVersie(versie({ volgen: true, herstel: null }), "nieuw") === null
      && conceptUitVersie(versie({ herstel: { ok: false, fout: "x" } }), "nieuw") === null && conceptUitVersie(versie({ herstel: null }), "nieuw") === null);
    const gemanipuleerd = versie({ sjabloon: "standaard", herstel: { ok: true, indeling: { sjabloon: "standaard", blokken: [{ id: "pacing" }] }, meldingen: [] } });
    check("T-E4 een gemanipuleerd herstel: de validator weigert, geen concept", conceptUitVersie(gemanipuleerd, "nieuw") === null);
    check("   en de regel zegt waarom, zonder knop", (() => { const r = versieRegel(gemanipuleerd, "klant", "nieuw"); return !r.kan && /^Niet terug te zetten: .*kan niet uit de standaard/.test(r.status ?? ""); })());

    const e5 = versieLijstUitAntwoord("klant", null, null);
    check("T-E5 geen verbinding", e5.stand === "fout" && e5.melding === "Geen verbinding.", J(e5));
    const e6 = versieLijstUitAntwoord("klant", { ok: false, status: 403 }, { error: "Onvoldoende rechten" });
    const e6b = versieLijstUitAntwoord("klant", { ok: false, status: 403 }, null);
    check("T-E6 een weigering met en zonder tekst", e6.stand === "fout" && e6.melding === "Onvoldoende rechten" && e6b.stand === "fout" && e6b.melding === "Versies niet te laden (403)", J([e6, e6b]));

    vergeetTabelstand();
    const db = maakDb();
    const bureauBody = JSON.parse(J((await lees(db, "kA1", "bureau", adminA)).body));
    const e7 = versieLijstUitAntwoord("bureau", { ok: true, status: 200 }, bureauBody);
    check("T-E7 het antwoord van T-V10: klaar, bureau, 2 versies", e7.stand === "klaar" && e7.doel === "bureau" && e7.antwoord.versies.length === 2, J(e7));
    const e7b = versieLijstUitAntwoord("bureau", { ok: true, status: 200 }, { versies: "x" });
    check("T-E7 onleesbaar", e7b.stand === "fout" && e7b.melding === "Onleesbaar antwoord.");
    const kapotteVersie = { ...bureauBody.versies[0] };
    delete kapotteVersie.id;
    const e7c = versieLijstUitAntwoord("bureau", { ok: true, status: 200 }, { ...bureauBody, versies: [bureauBody.versies[0], kapotteVersie, bureauBody.versies[1]] });
    check("T-E7 een kapotte versie valt weg, de rest blijft", e7c.stand === "klaar" && e7c.antwoord.versies.map((v) => v.versie).join() === "31,30", J(e7c));
    const e7d = versieLijstUitAntwoord("klant", { ok: true, status: 200 }, { ...bureauBody, doel: "bureau" });
    check("   het doel komt van de aanroep, niet uit de body", e7d.stand === "klaar" && e7d.doel === "klant" && e7d.antwoord.doel === "klant");
    const veel = versieLijstUitAntwoord("klant", { ok: true, status: 200 }, { versies: Array.from({ length: 30 }, (_, i) => ({ ...bureauBody.versies[1], id: `n${i}`, versie: 100 - i })), geschiedenis: true, meer: true });
    check("   hooguit MAX_VERSIES overgenomen", veel.stand === "klaar" && veel.antwoord.versies.length === MAX_VERSIES);
    vergeetTabelstand();

    const volger = beginConcept({ sjabloon: "standaard", blokken: null }, "nieuw", true);
    check("T-E8 voorwaarde: een volger schrijft bij Opslaan niets", opslagActie(volger).soort === "niets");
    const e8 = conceptUitVersie(v3, "nieuw");
    check("T-E8 een versie laden maakt er een keuze van: Opslaan schrijft", !!e8 && !e8.volgt && opslagActie(e8).soort === "keuze");
    const editor = bron("components/dashboard/indeling-editor.tsx");
    check("T-E8 het opslaan-pad zelf is ongewijzigd", /if \(opslagActie\(concept\)\.soort === "niets"\) \{ sluit\(\); return; \}/.test(editor)
      && /const melding = await slaOp\(validatie\.indeling\.sjabloon, validatie\.indeling\.blokken\);/.test(editor));

    const rActief = versieRegel(versie({ actief: true }), "klant", "nieuw");
    const rVolgK = versieRegel(versie({ volgen: true, herstel: null, sjabloon: "standaard", aantalOpgeslagen: 0 }), "klant", "nieuw");
    const rVolgB = versieRegel(versie({ volgen: true, herstel: null, sjabloon: "standaard", aantalOpgeslagen: 0 }), "bureau", "nieuw");
    const rNiet = versieRegel(versie({ herstel: { ok: false, fout: "geen van de blokken bestaat nog" }, aantalOpgeslagen: 2 }), "klant", "nieuw");
    const rMeld = versieRegel(versie({ herstel: herstelVersie("lokaal", ["pacing", "topcampagnes"]), aantalOpgeslagen: 2 }), "klant", "nieuw");
    const rSjab = versieRegel(versie({}), "klant", "nieuw");
    check("T-E9 actief: Nu in gebruik, geen knop", rActief.status === "Nu in gebruik" && !rActief.kan);
    check("T-E9 volg (klant)", rVolgK.wat === "Geen eigen indeling: volgde de standaard" && rVolgK.status === "Zelfde als Terug naar standaard" && !rVolgK.kan, J(rVolgK));
    check("T-E9 volg (bureau, defensief)", rVolgB.wat === "Geen bureaustandaard", J(rVolgB));
    check("T-E9 niet terug te zetten", rNiet.status?.startsWith("Niet terug te zetten: ") === true && !rNiet.kan && rNiet.wat === "Lokaal · 2 blokken", J(rNiet));
    check("T-E9 ok met meldingen: knop en de meldingen", rMeld.kan && rMeld.meldingen.length === 1 && rMeld.status === null && rMeld.wat === "Lokaal · 1 blok", J(rMeld));
    check("T-E9 alleen een sjabloon", rSjab.wat.includes(", het sjabloon · ") && rSjab.wat.endsWith(aantalBlokkenTekst(sjabloonBlokken("lokaal", "nieuw").length)), rSjab.wat);
    // De meldingen van het herstel alleen bij een versie die terug kan (spec 2.2): onder "Nu in gebruik"
    // las "is weggelaten" alsof de huidige indeling kapot was.
    const metMelding = herstelVersie("lokaal", ["pacing", "topcampagnes"]);
    const rActiefMeld = versieRegel(versie({ actief: true, herstel: metMelding, aantalOpgeslagen: 2 }), "klant", "nieuw");
    check("T-E9 actief met herstelmeldingen: geen meldingen in de regel", rActiefMeld.status === "Nu in gebruik" && !rActiefMeld.kan && rActiefMeld.meldingen.length === 0, J(rActiefMeld));
    const kapotMeld = versie({ sjabloon: "standaard", herstel: { ok: true, indeling: { sjabloon: "standaard", blokken: [{ id: "pacing" }] }, meldingen: ["het blok \"x\" bestaat niet meer en is weggelaten"] } });
    const rKapotMeld = versieRegel(kapotMeld, "klant", "nieuw");
    check("T-E9 niet terug te zetten met herstelmeldingen: alleen de reden", !rKapotMeld.kan && rKapotMeld.meldingen.length === 0 && /^Niet terug te zetten/.test(rKapotMeld.status ?? ""), J(rKapotMeld));
    check("T-E9 door: jij, een naam, of niets", versieRegel(versie({ doorJij: true }), "klant", "nieuw").door === "jij"
      && versieRegel(versie({ door: "Anna" }), "klant", "nieuw").door === "Anna" && rSjab.door === null);

    check("T-E10 enkelvoud en meervoud", aantalBlokkenTekst(1) === "1 blok" && aantalBlokkenTekst(2) === "2 blokken" && aantalBlokkenTekst(0) === "0 blokken");
    const d = datumVanVersie("2026-12-03T13:05:00Z");
    check("T-E11 de datum in Amsterdamse tijd", d.includes("2026") && d.includes("dec") && d.includes("14:05"), d);
    check("T-E11 zonder of met een onleesbaar tijdstip", datumVanVersie(null) === "onbekend tijdstip" && datumVanVersie("rommel") === "onbekend tijdstip");
    check("T-E12 de url en het doel", versiesUrl("gads-1 2", "bureau") === "/api/indeling/versies?client_id=gads-1%202&doel=bureau"
      && lijstDoel("bureau", false) === "klant" && lijstDoel("bureau", true) === "bureau" && lijstDoel("klant", true) === "klant");
    const leeg = (doel: "klant" | "bureau", geschiedenis: boolean, n = 0): VersiesAntwoord => ({ doel, geschiedenis, meer: false, versies: Array.from({ length: n }, () => versie({})) });
    check("T-E13 de lege staten", leegTekst(leeg("klant", true))?.startsWith("Er zijn nog geen eerdere versies van deze klant.") === true
      && leegTekst(leeg("bureau", true)) === "Er zijn nog geen eerdere versies van de bureaustandaard."
      && leegTekst(leeg("klant", false)) === "Er is nog geen versiegeschiedenis." && leegTekst(leeg("klant", true, 1)) === null);

    // Een race: alleen het laatste verzoek, en niet na dichtklappen.
    check("T-E14 antwoordGeldt", antwoordGeldt(3, 3, true) && !antwoordGeldt(2, 3, true) && !antwoordGeldt(3, 3, false));
    check("T-E15 de banner per doel", /met Opslaan komt hij terug als nieuwe versie, de huidige blijft bewaard/.test(voorbeeldTekst("3 dec", "klant"))
      && /met Proefrun en Bevestigen komt hij terug als nieuwe bureaustandaard/.test(voorbeeldTekst("3 dec", "bureau")));

    // Alleen een sjabloon dat de bureaustandaard volgt: het voorbeeld toont wat er na het opslaan geldt.
    const bureau: DashboardIndeling = { sjabloon: "lokaal", blokken: [{ id: "pacing" }, { id: "watnu" }] };
    const vb = versie({});
    const cb = conceptUitVersie(vb, "nieuw", { doel: "klant", bureau });
    check("T-E16 de editorlijst toont de blokken van het bureau, Opslaan schrijft nog steeds { lokaal, null }",
      !!cb && cb.blokken.map((b) => b.id).join() === "pacing,watnu" && !cb.aangepast && !cb.volgt
      && opslagActie(cb).soort === "keuze" && J((opslagActie(cb) as { indeling: DashboardIndeling }).indeling) === J({ sjabloon: "lokaal", blokken: null }), J(cb));
    check("T-E16 het voorbeeld is de bureaustandaard", !!cb && J(voorbeeldVanConcept(cb, "klant", bureau)) === J(bureau));
    const rb = versieRegel(vb, "klant", "nieuw", bureau);
    check("T-E16 de regel zegt het, met het aantal van het bureau", rb.volgtBureau && rb.wat === "Lokaal, volgt de bureaustandaard · 2 blokken", rb.wat);
    check("T-E16 de banner zegt het", /volgt daarna de blokken van het bureau/.test(voorbeeldTekst(rb.wanneer, "klant", true)));
    check("T-E16 een bewerking daarna: een eigen indeling, en het voorbeeld volgt die", !!cb && (() => {
      const na = haalWeg(cb, "watnu");
      return na.aangepast && J(voorbeeldVanConcept(na, "klant", bureau)) === J({ sjabloon: "lokaal", blokken: [{ id: "pacing" }] });
    })());
    const andere = conceptUitVersie(vb, "nieuw", { doel: "klant", bureau: { sjabloon: "beurs", blokken: [{ id: "pacing" }] } });
    check("T-E16 een bureau met een ander sjabloon: de sjabloonlijst", !!andere && andere.blokken.map((b) => b.id).join() === sjabloonBlokken("lokaal", "nieuw").join()
      && !versieRegel(vb, "klant", "nieuw", { sjabloon: "beurs", blokken: [{ id: "pacing" }] }).volgtBureau);
    // De sjabloonchip volgt dezelfde regel als Bekijken: lijst en voorbeeld zijn wat er na het opslaan staat.
    const chip = kiesSjabloonVoor("lokaal", "nieuw", "klant", bureau);
    check("T-E16 chip met het sjabloon van het bureau: de blokken van het bureau, Opslaan schrijft { lokaal, null }",
      chip.blokken.map((b) => b.id).join() === "pacing,watnu" && !chip.aangepast && !chip.volgt
      && J((opslagActie(chip) as { indeling: DashboardIndeling }).indeling) === J({ sjabloon: "lokaal", blokken: null }), J(chip));
    check("T-E16 chip en Bekijken geven hetzelfde concept en voorbeeld", !!cb && J(chip) === J(cb)
      && J(voorbeeldVanConcept(chip, "klant", bureau)) === J(bureau));
    check("T-E16 chip met een ander sjabloon, of als bureaustandaard: de kale sjabloonlijst",
      J(kiesSjabloonVoor("beurs", "nieuw", "klant", bureau)) === J(kiesSjabloon("beurs", "nieuw"))
      && J(kiesSjabloonVoor("lokaal", "nieuw", "bureau", bureau)) === J(kiesSjabloon("lokaal", "nieuw"))
      && J(kiesSjabloonVoor("lokaal", "nieuw", "klant", null)) === J(kiesSjabloon("lokaal", "nieuw")));
    const editorBron = bron("components/dashboard/indeling-editor.tsx");
    check("T-E16 de chip en het standaardvoorbeeld van wijzig in de editor",
      /onClick=\{\(\) => wijzig\(kiesSjabloonVoor\(s, weergave, huidigLijstDoel, bureauIndeling\)\)\}/.test(editorBron)
      && /const wijzig = \(nieuw: Concept, vanAi = false, voorbeeld: DashboardIndeling = voorbeeldVanConcept\(nieuw, huidigLijstDoel, bureauIndeling\)\)/.test(editorBron)
      && /wijzig\(c, false, voorbeeldVanConcept\(c, voor, bureauIndeling\)\);/.test(editorBron)
      && !/wijzig\(kiesSjabloon\(/.test(editorBron));

    // Een wissel van doel na Bekijken: terug naar het begin, want de banner verdwijnt en Bevestigen
    // schreef anders een klantversie als bureaustandaard.
    check("T-E17 terugNaDoelWissel", terugNaDoelWissel("klant", "bureau") && terugNaDoelWissel("bureau", "klant")
      && !terugNaDoelWissel(null, "bureau") && !terugNaDoelWissel("klant", "klant"));
    const kiesDoelBron = editorBron.slice(editorBron.indexOf("function kiesDoel("), editorBron.indexOf("function bekijkVersie("));
    check("T-E17 kiesDoel zet een bekeken versie terug naar het begin, ook op het Overzicht",
      /if \(terugNaDoelWissel\(bekeken\?\.doel \?\? null, nieuwLijst\)\) \{\s*(\/\/[^\n]*\n\s*)*setConcept\(beginConcept\(begin, weergave, volgt\)\);\s*onConcept\(null\);/.test(kiesDoelBron), kiesDoelBron);
    // Een concept met alleen een sjabloon hangt van het doel af.
    check("T-E17 conceptVoorDoel: klant naar bureau, de sjabloonlijst", !!cb && (() => {
      const n = conceptVoorDoel(cb, "nieuw", "bureau", bureau);
      return J(n) === J(kiesSjabloon("lokaal", "nieuw")) && J(conceptAlsIndeling(n)) === J({ sjabloon: "lokaal", blokken: null });
    })());
    check("T-E17 conceptVoorDoel: bureau naar klant, de blokken van het bureau",
      J(conceptVoorDoel(kiesSjabloon("lokaal", "nieuw"), "nieuw", "klant", bureau)) === J(chip));
    const eigen = haalWeg(chip, "watnu");
    const volgerC = beginConcept(bureau, "nieuw", true);
    const kaal = kiesSjabloon("beurs", "nieuw");
    check("T-E17 conceptVoorDoel laat een eigen indeling, een volger en een ongewijzigd concept staan (hetzelfde object)",
      conceptVoorDoel(eigen, "nieuw", "bureau", bureau) === eigen && conceptVoorDoel(volgerC, "nieuw", "bureau", bureau) === volgerC
      && conceptVoorDoel(kaal, "nieuw", "klant", bureau) === kaal);
    check("T-E17 kiesDoel leidt een sjabloonconcept opnieuw af", /const c = conceptVoorDoel\(concept, weergave, nieuwLijst, bureauIndeling\);/.test(kiesDoelBron));
    const alsBureau = conceptUitVersie(vb, "nieuw", { doel: "bureau", bureau });
    check("T-E16 bij het doel bureau geldt de regel niet (het is de standaard zelf)", !!alsBureau && J(voorbeeldVanConcept(alsBureau, "bureau", bureau)) === J({ sjabloon: "lokaal", blokken: null })
      && !versieRegel(vb, "bureau", "nieuw", bureau).volgtBureau);
  }

  console.log("[S] statische controles op de bron");
  {
    const route = bron("app/api/indeling/versies/route.ts");
    const server = bron("lib/indeling/versies-server.ts");
    for (const [naam, tekst] of [["route", route], ["versies-server", server]] as const) {
      const kaal = zonderCommentaar(tekst);
      check(`T-S1 ${naam}: geen insert, upsert, update of delete`, !/\.(insert|upsert|update|delete)\(/.test(kaal));
    }
    const handlers = [...zonderCommentaar(route).matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map((m) => m[1]);
    check("T-S1 de route heeft alleen GET", handlers.join() === "GET", handlers.join());
    check("T-S2 de route toetst settings:write op het ene id, en eist een gebruiker",
      /vereisKlantToegangUitBody\(request, "settings:write", clientId\)/.test(route) && /versiesVoorEditor\(db,/.test(route)
      && /const user = authAfgedwongen\(\) \? await requireUser\(\) : null;\s*if \(user instanceof Response\) return user;/.test(route));
    const sjabloon = bron("app/api/indeling/sjabloon/route.ts");
    const post = sjabloon.slice(sjabloon.indexOf("export async function POST"));
    check("T-S3 POST sjabloon gebruikt bureauVoorToets, en toetst vóór het schrijven",
      /bureauVoorToets\(user, bureaus\.get\(k\.clientId\)\)/.test(post) && post.indexOf("weigeringVoorKeuzes(user,") > -1
      && post.indexOf("weigeringVoorKeuzes(user,") < post.indexOf("schrijfKeuzes(db"));
    const dash = bron("components/dashboard/client-dashboard.tsx");
    check("T-S4 een viewer krijgt de editor nooit", /const magAanpassen = indeling\.rechten\.eigen && !kijker;/.test(dash)
      && /editorOpen && magAanpassen && activeTab === "dashboard"/.test(dash) && /bureauIndeling=\{indeling\.bureauIndeling\}/.test(dash));
    const editor = bron("components/dashboard/indeling-editor.tsx");
    check("T-S5 de knop, het voorbeeld en het concept uit de versie", /data-versies-knop/.test(editor) && /data-versie-voorbeeld/.test(editor) && /conceptUitVersie\(/.test(editor));
    // Fase 8 voegde één effect toe dat alleen bij het sluiten het AI-verzoek afbreekt (geen ophalen, geen
    // setState; __indeling_ai_test T45 eist hem letterlijk). Zonder dat effect: nog steeds precies twee.
    const aiOpruimEffect = "useEffect(() => () => { aiVerzoek.current?.abort(); }, []);";
    check("T-S5 nog steeds precies twee effecten (ophalen in de klikhandler), naast het opruimeffect van fase 8",
      (editor.split(aiOpruimEffect).join("").match(/useEffect\(/g) ?? []).length === 2 && editor.split(aiOpruimEffect).length <= 2);
    check("T-S5 de knop alleen bij rechten.eigen", editor.indexOf("{rechten.eigen && (") > -1 && editor.indexOf("{rechten.eigen && (") < editor.indexOf("data-versies-knop"));
    check("T-S5 alleen het laatste antwoord telt, en een bewerking wist het voorbeeld",
      /if \(!antwoordGeldt\(nr, versieVerzoek\.current, versiesOpen\.current\)\) return;/.test(editor) && /setBekeken\(null\);\s*onConcept\(voorbeeld\);/.test(editor));
    check("T-S5 een bureauversie bekijken zet Ook toepassen uit", /if \(voor === "bureau"\) setOokEigen\(false\);/.test(editor));
    // Terugzetten is een NIEUWE versie: de schrijvende routes en de opslag doen op de tabel alleen insert.
    for (const pad of ["app/api/indeling/sjabloon/route.ts", "app/api/indeling/bureau/route.ts"]) {
      check(`T-S7 ${pad}: geen insert, upsert, update of delete (alleen via de opslag)`, !/\.(insert|upsert|update|delete)\(/.test(zonderCommentaar(bron(pad))));
    }
    const opslag = zonderCommentaar(bron("lib/indeling/keuze-opslag.ts"));
    const opTabel = [...opslag.matchAll(/from\((?:INDELING_TABEL|["']dashboard_indelingen["'])\)\s*\.(\w+)\(/g)].map((m) => m[1]);
    check("T-S7 keuze-opslag: op dashboard_indelingen alleen select en insert", opTabel.length > 0 && opTabel.every((m) => m === "select" || m === "insert") && opTabel.includes("insert"), opTabel.join());
    // De live regions zijn altijd gemount; alleen hun inhoud wisselt.
    const regels = editor.split("\n");
    // data-ai-voorstel (fase 8) staat binnen {rechten.ai && (: gemount met het paneel, want rechten wisselen niet terwijl het open is.
    for (const merk of ["data-versies-laden", "data-versie-status", "data-ai-voorstel role"]) {
      const i = regels.findIndex((r) => r.includes(merk));
      const vorige = regels.slice(0, i).reverse().find((r) => r.trim() !== "") ?? "";
      check(`T-S8 ${merk}: altijd gemount`, i > -1 && /^\s*<div /.test(regels[i]) && !/&&\s*\($/.test(vorige.trim()) && /aria-live="polite"|role="status"/.test(regels[i]), `${vorige} | ${regels[i]}`);
    }
    check("T-S8 geen live region die met zijn inhoud verschijnt", (editor.match(/aria-live=|role="status"/g) ?? []).length === 3);
    check("T-S9 de kop zegt: een slot op de route, geen datagrens", /GEEN DATAGRENS/.test(route) && /geen datagrens/i.test(server));
    const versies = bron("lib/indeling/versies.ts");
    const imports = [...versies.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    check("T-S6 versies.ts is browserveilig", imports.every((s) => !/keuze-opslag|@supabase|lib\/auth|server/.test(s)), imports.join());
  }
}

main().catch((e) => check("draait", false, String((e as Error)?.stack ?? e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
