// Het verwijderverzoek van Meta: handtekening, koppelen, verwerken en de publieke route.
//
// Wat hier vastligt:
//   - een verzoek zonder geldige handtekening, of een verlopen verzoek, doet niets (de route is publiek);
//   - een Meta-token wordt alleen bewaard samen met wie het gaf (bewaarMetaKoppeling);
//   - een geldig verzoek trekt de koppeling in met dezelfde logica als de ontkoppelknop, maar
//     alleen bij het bureau waar dit account de JONGSTE toestemming gaf;
//   - er komt alleen een bevestigingscode als er echt verwijderd is: niet bij een ontbrekende
//     tabel (migratie 112), een fout, een kluis die niet wiste, een Meta-token waarvan niet
//     vastligt van wie het is, of een handmatig token in de omgeving;
//   - de statuspagina meldt alleen een code die wij uitgaven als afgerond.

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  beantwoordVerwijderverzoek, bevestigingscode, bewaarMetaKoppeling, legMetaGebruikerVast,
  leesSignedRequest, verwerkVerwijderverzoek, verwijderStatus, KLOKMARGE_S, VERWIJDER_PAD, VERWIJDER_REDEN,
} from "./gegevensverwijdering";
import { geheimNaam, trekKoppelingIn } from "@/lib/tenancy/koppelingen";
import { isPublicPath } from "@/lib/auth/roles";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const GEHEIM = "test-app-geheim";
const NU = 1764800100; // seconden; ligt na issued_at van de verzoeken hieronder
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function teken(payload: Record<string, unknown>, geheim = GEHEIM): string {
  const p = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(createHmac("sha256", geheim).update(p).digest());
  return `${sig}.${p}`;
}

console.log("leesSignedRequest");
const goed = teken({ algorithm: "HMAC-SHA256", expires: NU + 3600, issued_at: 1764800000, user_id: "218471" });
const gelezen = leesSignedRequest(goed, GEHEIM, NU);
check("een geldig verzoek levert het user id", gelezen?.userId === "218471", JSON.stringify(gelezen));
check("en issued_at", gelezen?.issuedAt === 1764800000);
check("ander geheim: afgekeurd", leesSignedRequest(goed, "ander-geheim", NU) === null);
check("geen geheim: afgekeurd", leesSignedRequest(goed, "", NU) === null);
const [sig, payload] = goed.split(".");
const vervalst = b64url(Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })));
check("andere payload onder dezelfde handtekening: afgekeurd", leesSignedRequest(`${sig}.${vervalst}`, GEHEIM, NU) === null);
check("zonder punt: afgekeurd", leesSignedRequest(payload, GEHEIM, NU) === null);
check("lege delen: afgekeurd", leesSignedRequest(".", GEHEIM, NU) === null);
check("ander algoritme: afgekeurd",
  leesSignedRequest(teken({ algorithm: "none", user_id: "1" }), GEHEIM, NU) === null);
check("zonder user_id: afgekeurd",
  leesSignedRequest(teken({ algorithm: "HMAC-SHA256", issued_at: 1 }), GEHEIM, NU) === null);
check("numeriek user_id wordt tekst",
  leesSignedRequest(teken({ algorithm: "HMAC-SHA256", user_id: 42 }), GEHEIM, NU)?.userId === "42");
check("rommel: afgekeurd, geen uitzondering", leesSignedRequest("!!!.???", GEHEIM, NU) === null);

console.log("\nexpires (afspelen van een oud verzoek)");
const verlopen = teken({ algorithm: "HMAC-SHA256", expires: NU - KLOKMARGE_S - 1, user_id: "218471" });
check("verlopen (voorbij de marge): afgekeurd", leesSignedRequest(verlopen, GEHEIM, NU) === null);
check("net verlopen, binnen de klokmarge: goedgekeurd",
  leesSignedRequest(teken({ algorithm: "HMAC-SHA256", expires: NU - 10, user_id: "1" }), GEHEIM, NU)?.userId === "1");
check("zonder expires: goedgekeurd (de bron noemt het niet verplicht)",
  leesSignedRequest(teken({ algorithm: "HMAC-SHA256", user_id: "1" }), GEHEIM, NU)?.userId === "1");
check("expires dat geen getal is: afgekeurd",
  leesSignedRequest(teken({ algorithm: "HMAC-SHA256", expires: "morgen", user_id: "1" }), GEHEIM, NU) === null);
check("zonder meegegeven klok telt de echte klok (een verzoek uit 2025 is verlopen)",
  leesSignedRequest(teken({ algorithm: "HMAC-SHA256", expires: 1764800000, user_id: "1" }), GEHEIM) === null);

console.log("\nbevestigingscode");
const code = bevestigingscode({ userId: "218471", issuedAt: 1764800000 }, GEHEIM);
check("zelfde verzoek, zelfde code", code === bevestigingscode({ userId: "218471", issuedAt: 1764800000 }, GEHEIM));
check("ander verzoek, andere code", code !== bevestigingscode({ userId: "218471", issuedAt: 1764800001 }, GEHEIM));
check("het user id staat er niet leesbaar in", !code.includes("218471"), code);
check("alleen hex", /^[0-9a-f]{20}$/.test(code), code);

// ── De databasekant, nagebootst ─────────────────────────────────────────────

type Rij = Record<string, unknown>;
type Fout = { code?: string; message: string };

const MIGRATIE_112 = ["meta_app_gebruikers", "meta_verwijderbevestigingen"];

function nepDb(opties: { zonderTabel?: boolean; kluisFout?: boolean; upsertFout?: string } = {}) {
  const tabellen: Record<string, Rij[]> = {
    agency_connections: [], meta_app_gebruikers: [], meta_verwijderbevestigingen: [],
  };
  const kluis = new Map<string, string>();
  const fout = (t: string): Fout | null => (opties.zonderTabel && MIGRATIE_112.includes(t)
    ? { code: "PGRST205", message: `Could not find the table 'public.${t}' in the schema cache` }
    : null);
  return {
    tabellen, kluis,
    rpc(naam: string, args: Record<string, string>) {
      if (naam === "wis_oauth_geheim") {
        // Zoals Supabase: geen uitzondering, maar { error }.
        if (opties.kluisFout) return Promise.resolve({ data: null, error: { message: "vault down" } });
        return Promise.resolve({ data: kluis.delete(args.p_naam), error: null });
      }
      if (naam === "bewaar_oauth_geheim") {
        kluis.set(args.p_naam, args.p_waarde);
        return Promise.resolve({ data: `ref-${args.p_naam}`, error: null });
      }
      return Promise.resolve({ data: null, error: { message: "onbekende rpc" } });
    },
    from(t: string) {
      const rijen = () => tabellen[t];
      return {
        select() {
          const bouw = (lijst: Rij[]) => ({
            eq(k: string, v: unknown) { return bouw(lijst.filter((r) => r[k] === v)); },
            order(k: string, o: { ascending: boolean }) {
              const s = [...lijst].sort((a, b) => String(a[k]).localeCompare(String(b[k])));
              return bouw(o.ascending ? s : s.reverse());
            },
            limit(n: number) { return bouw(lijst.slice(0, n)); },
            then(res: (v: unknown) => void) { res({ data: fout(t) ? null : lijst, error: fout(t) }); },
          });
          return bouw(fout(t) ? [] : [...rijen()]);
        },
        upsert(rij: Rij, o?: { onConflict?: string }) {
          if (fout(t)) return Promise.resolve({ error: fout(t) });
          if (opties.upsertFout && t === opties.upsertFout) return Promise.resolve({ error: { message: "permission denied" } });
          const sleutels = (o?.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean);
          const i = rijen().findIndex((r) => sleutels.every((k) => r[k] === rij[k]));
          if (i >= 0) rijen()[i] = { ...rijen()[i], ...rij };
          else rijen().push({ ...rij });
          return Promise.resolve({ error: null });
        },
        update(waarden: Rij) {
          const bouw = (pred: (r: Rij) => boolean) => ({
            eq(k: string, v: unknown) { return bouw((r) => pred(r) && r[k] === v); },
            then(res: (v: unknown) => void) {
              for (const r of rijen()) if (pred(r)) Object.assign(r, waarden);
              res({ error: null });
            },
          });
          return bouw(() => true);
        },
        delete() {
          return {
            eq(k: string, v: unknown) {
              if (!fout(t)) tabellen[t] = rijen().filter((r) => r[k] !== v);
              return Promise.resolve({ error: fout(t) });
            },
          };
        },
      };
    },
  };
}

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type NepDb = ReturnType<typeof nepDb>;

function metaKoppeling(db: NepDb, bureau: string) {
  db.tabellen.agency_connections.push({ agency_id: bureau, provider: "meta", status: "actief", token_ref: `ref-${bureau}` });
  db.kluis.set(geheimNaam(bureau, "meta"), `token-${bureau}`);
}
const metaRij = (db: NepDb, bureau: string) =>
  db.tabellen.agency_connections.find((r) => r.agency_id === bureau && r.provider === "meta");

async function koppelen() {
  console.log("\nbewaarMetaKoppeling (wat de OAuth-callback na de tokenwissel doet)");
  const invoer = (bureau: string) => ({
    agencyId: bureau, accessToken: `vers-${bureau}`, scopes: ["ads_read"], expiresAt: null, connectedBy: "u1",
  });

  const db = nepDb();
  const ok = await bewaarMetaKoppeling(db as never, invoer(A), async () => "111");
  check("geslaagd", ok.ok && !("waarschuwing" in ok && ok.waarschuwing), JSON.stringify(ok));
  check("het token staat in de kluis", db.kluis.get(geheimNaam(A, "meta")) === `vers-${A}`);
  check("en wie het gaf staat in meta_app_gebruikers",
    db.tabellen.meta_app_gebruikers.some((r) => r.agency_id === A && r.meta_user_id === "111"));

  // /me faalt: dan geen token zonder id. Een bestaande koppeling blijft zoals ze was.
  const zonderId = nepDb();
  metaKoppeling(zonderId, A);
  zonderId.tabellen.meta_app_gebruikers.push({ agency_id: A, meta_user_id: "111", vastgelegd_op: "2026-10-01T00:00:00.000Z" });
  const geenId = await bewaarMetaKoppeling(zonderId as never, invoer(A), async () => null);
  check("geen id van Meta: niet geslaagd", !geenId.ok && geenId.reden === "geen_gebruiker_id", JSON.stringify(geenId));
  check("het nieuwe token is NIET bewaard", zonderId.kluis.get(geheimNaam(A, "meta")) === `token-${A}`);
  const gooit = await bewaarMetaKoppeling(nepDb() as never, invoer(A), async () => { throw new Error("netwerk"); });
  check("een /me die gooit telt als geen id", !gooit.ok && gooit.reden === "geen_gebruiker_id");

  // De tabel is er, maar schrijven mislukt: dan gaat de net bewaarde koppeling weer dicht.
  const schrijft = nepDb({ upsertFout: "meta_app_gebruikers" });
  const mislukt = await bewaarMetaKoppeling(schrijft as never, invoer(A), async () => "111");
  check("vastleggen mislukt: niet geslaagd", !mislukt.ok && mislukt.reden === "vastleggen_mislukt", JSON.stringify(mislukt));
  check("en geen token zonder id in de kluis", !schrijft.kluis.has(geheimNaam(A, "meta")));
  check("de koppeling staat op ingetrokken, met de reden",
    metaRij(schrijft, A)?.status === "ingetrokken" && String(metaRij(schrijft, A)?.last_error).includes("niet vastgelegd"),
    JSON.stringify(metaRij(schrijft, A)));

  // Zonder migratie 112 blijft koppelen werken, met een waarschuwing.
  const oud = nepDb({ zonderTabel: true });
  const zonderTabel = await bewaarMetaKoppeling(oud as never, invoer(A), async () => "111");
  check("zonder migratie 112: geslaagd met waarschuwing",
    zonderTabel.ok && !!zonderTabel.waarschuwing, JSON.stringify(zonderTabel));
  check("en het token staat er", oud.kluis.has(geheimNaam(A, "meta")));

  // De OAuth-callback is niet los te draaien (Next-sessie, cookies, de admin-client); dat hij
  // bewaarMetaKoppeling gebruikt, bewaakt deze broncontrole. Zonder die aansluiting zou de
  // callback weer een Meta-token zonder id bewaren. De verwijderroute geeft dan wel geen code
  // (zie 'onvolledig' hieronder), maar elk verzoek zou op 503 blijven staan.
  const callback = readFileSync("app/api/oauth/[provider]/callback/route.ts", "utf8");
  const metaTak = callback.indexOf('if (cfg.familie === "meta") {\n      const meta = await bewaarMetaKoppeling(');
  check("de OAuth-callback bewaart Meta via bewaarMetaKoppeling", metaTak > 0);
  check("en wel vóór de algemene bewaarKoppeling", metaTak > 0 && metaTak < callback.indexOf("await bewaarKoppeling("));
}

async function databasekant() {
  console.log("\nverwerkVerwijderverzoek");
  const db = nepDb();
  for (const bureau of [A, B]) metaKoppeling(db, bureau);
  // Een Google-koppeling van bureau A mag niet geraakt worden.
  db.tabellen.agency_connections.push({ agency_id: A, provider: "google_ads", status: "actief", token_ref: "g" });
  db.kluis.set(geheimNaam(A, "google_ads"), "google-token");

  // Bureau A: alleen gebruiker 111. Bureau B: eerst 111, later 222 (diens token staat nu in de kluis).
  await legMetaGebruikerVast(db as never, A, "111");
  db.tabellen.meta_app_gebruikers.push({ agency_id: B, meta_user_id: "111", vastgelegd_op: "2026-10-01T00:00:00.000Z" });
  db.tabellen.meta_app_gebruikers.push({ agency_id: B, meta_user_id: "222", vastgelegd_op: "2026-11-01T00:00:00.000Z" });
  check("legMetaGebruikerVast schrijft de rij",
    db.tabellen.meta_app_gebruikers.some((r) => r.agency_id === A && r.meta_user_id === "111"));

  const uit = await verwerkVerwijderverzoek(db as never, "111");
  check("verwerkt", uit.status === "verwerkt", JSON.stringify(uit));
  check("bij A ingetrokken, bij B alleen de rij gewist",
    uit.status === "verwerkt" && uit.ingetrokken === 1 && uit.alleenGewist === 1, JSON.stringify(uit));

  const metaA = metaRij(db, A)!;
  check("koppeling van A staat op ingetrokken", metaA.status === "ingetrokken", String(metaA.status));
  check("met de reden erbij", metaA.last_error === VERWIJDER_REDEN, String(metaA.last_error));
  check("token_ref van A is leeg", metaA.token_ref === null);
  check("het token van A is uit de kluis", !db.kluis.has(geheimNaam(A, "meta")));
  check("de Google-koppeling van A is niet geraakt",
    db.kluis.has(geheimNaam(A, "google_ads"))
    && db.tabellen.agency_connections.find((r) => r.provider === "google_ads")!.status === "actief");

  const metaB = metaRij(db, B)!;
  check("B blijft actief: het token daar is van 222", metaB.status === "actief" && db.kluis.has(geheimNaam(B, "meta")));
  check("van 111 is niets meer over", !db.tabellen.meta_app_gebruikers.some((r) => r.meta_user_id === "111"));
  check("de rij van 222 blijft", db.tabellen.meta_app_gebruikers.some((r) => r.meta_user_id === "222"));

  const nogmaals = await verwerkVerwijderverzoek(db as never, "111");
  check("een herhaald verzoek is geen fout",
    nogmaals.status === "verwerkt" && nogmaals.ingetrokken === 0, JSON.stringify(nogmaals));

  const onbekend = await verwerkVerwijderverzoek(db as never, "333");
  check("een onbekend account, en elk Meta-token heeft een id: verwerkt, niets ingetrokken",
    onbekend.status === "verwerkt" && onbekend.ingetrokken === 0 && onbekend.alleenGewist === 0, JSON.stringify(onbekend));

  console.log("\nEen Meta-token zonder vastgelegd id");
  // Gekoppeld vóór migratie 112, of met de hand: niemand weet van wie dit token is.
  const gat = nepDb();
  metaKoppeling(gat, C);
  const leegResultaat = await verwerkVerwijderverzoek(gat as never, "218471");
  check("geen rijen, maar een token zonder id: NIET verwerkt",
    leegResultaat.status === "onvolledig", JSON.stringify(leegResultaat));
  check("en het bureau wordt genoemd (voor het serverlog)",
    leegResultaat.status === "onvolledig" && leegResultaat.zonderId.join() === C);
  const ingetrokkenZonderId = nepDb();
  ingetrokkenZonderId.tabellen.agency_connections.push({ agency_id: C, provider: "meta", status: "ingetrokken", token_ref: null });
  check("een ingetrokken koppeling zonder token telt niet mee",
    (await verwerkVerwijderverzoek(ingetrokkenZonderId as never, "218471")).status === "verwerkt");
  // Wel gevonden, plus een onbekende: wat te vinden is gaat dicht, maar het is niet 'verwerkt'.
  const deels = nepDb();
  metaKoppeling(deels, A);
  metaKoppeling(deels, C);
  deels.tabellen.meta_app_gebruikers.push({ agency_id: A, meta_user_id: "218471", vastgelegd_op: "2026-11-01T00:00:00.000Z" });
  const d = await verwerkVerwijderverzoek(deels as never, "218471");
  check("wat te vinden is gaat dicht, maar de uitkomst is onvolledig",
    d.status === "onvolledig" && d.ingetrokken === 1 && !deels.kluis.has(geheimNaam(A, "meta")), JSON.stringify(d));

  console.log("\nEen kluis die niet wist");
  const kapot = nepDb({ kluisFout: true });
  metaKoppeling(kapot, A);
  kapot.tabellen.meta_app_gebruikers.push({ agency_id: A, meta_user_id: "111", vastgelegd_op: "2026-11-01T00:00:00.000Z" });
  const k = await verwerkVerwijderverzoek(kapot as never, "111");
  check("verwerken meldt een fout", k.status === "fout" && k.fout.includes("vault down"), JSON.stringify(k));
  check("de koppeling staat nog op actief (het token is er ook nog)",
    metaRij(kapot, A)?.status === "actief" && kapot.kluis.has(geheimNaam(A, "meta")));
  check("en de rij blijft, zodat een herhaald verzoek het bureau weer vindt",
    kapot.tabellen.meta_app_gebruikers.some((r) => r.meta_user_id === "111"));

  console.log("\nOntkoppelen (de knop) wist bij Meta ook wie er koppelde");
  const knop = nepDb();
  metaKoppeling(knop, A);
  knop.tabellen.meta_app_gebruikers.push({ agency_id: A, meta_user_id: "111", vastgelegd_op: "2026-11-01T00:00:00.000Z" });
  knop.tabellen.meta_app_gebruikers.push({ agency_id: B, meta_user_id: "111", vastgelegd_op: "2026-11-01T00:00:00.000Z" });
  const r = await trekKoppelingIn(knop as never, A, "meta");
  check("ontkoppelen lukt", r.ok, r.fout ?? "");
  check("het app-scoped id bij A is weg", !knop.tabellen.meta_app_gebruikers.some((x) => x.agency_id === A));
  check("dat bij B niet", knop.tabellen.meta_app_gebruikers.some((x) => x.agency_id === B));
  const knopOud = nepDb({ zonderTabel: true });
  metaKoppeling(knopOud, A);
  check("zonder migratie 112 lukt ontkoppelen ook", (await trekKoppelingIn(knopOud as never, A, "meta")).ok);

  console.log("\nZonder migratie 112");
  const leeg = nepDb({ zonderTabel: true });
  const v = await verwerkVerwijderverzoek(leeg as never, "111");
  check("verwerken meldt tabel_ontbreekt, niet verwerkt", v.status === "tabel_ontbreekt", JSON.stringify(v));
  const l = await legMetaGebruikerVast(leeg as never, A, "111");
  check("vastleggen mislukt herkenbaar", !l.ok && l.tabelOntbreekt === true, JSON.stringify(l));
}

async function route() {
  console.log("\nHet antwoord aan Meta (de route)");
  check("de route is publiek (Meta stuurt geen sessie)", isPublicPath("/api/public/meta-gegevensverwijdering"));
  check("de buurpaden niet", !isPublicPath("/api/public/meta-gegevensverwijdering/x"));

  const verzoek = (signed: string) => new Request(`https://voorbeeld.test${VERWIJDER_PAD}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ signed_request: signed }).toString(),
  });
  const json = async (r: Response) => (await r.json()) as Record<string, unknown>;
  const zonderCode = async (r: Response) => !("confirmation_code" in (await json(r)));

  const metDb = (opties: Parameters<typeof nepDb>[0] = {}) => {
    const db = nepDb(opties);
    metaKoppeling(db, A);
    db.tabellen.meta_app_gebruikers.push({ agency_id: A, meta_user_id: "218471", vastgelegd_op: "2026-11-01T00:00:00.000Z" });
    return db;
  };
  const deps = (db: NepDb | null, extra: { handmatigToken?: boolean } = {}) =>
    ({ appSecret: GEHEIM, supabase: db as never, nuInSeconden: NU, ...extra });

  check("zonder app-geheim: 503",
    (await beantwoordVerwijderverzoek(verzoek(goed), { ...deps(metDb()), appSecret: "" })).status === 503);

  const valsDb = metDb();
  const vals = await beantwoordVerwijderverzoek(
    verzoek(teken({ algorithm: "HMAC-SHA256", user_id: "218471" }, "verkeerd")), deps(valsDb));
  check("verkeerde handtekening: 400", vals.status === 400, String(vals.status));
  check("en geen bevestigingscode", await zonderCode(vals));
  check("en de koppeling staat er nog", valsDb.kluis.has(geheimNaam(A, "meta")));
  check("geen signed_request: 400", (await beantwoordVerwijderverzoek(
    new Request("https://voorbeeld.test/x", { method: "POST", body: "" }), deps(metDb()))).status === 400);

  const oudDb = metDb();
  const oud = await beantwoordVerwijderverzoek(verzoek(teken(
    { algorithm: "HMAC-SHA256", expires: NU - KLOKMARGE_S - 60, user_id: "218471" })), deps(oudDb));
  check("een verlopen (afgespeeld) verzoek: 400, de koppeling blijft",
    oud.status === 400 && oudDb.kluis.has(geheimNaam(A, "meta")), String(oud.status));

  const zonderDb = await beantwoordVerwijderverzoek(verzoek(goed), deps(null));
  check("geldig, maar geen database: 503 zonder code", zonderDb.status === 503 && await zonderCode(zonderDb));

  const zonderTabel = await beantwoordVerwijderverzoek(verzoek(goed), deps(nepDb({ zonderTabel: true })));
  check("geldig, maar zonder migratie 112: 503 zonder code",
    zonderTabel.status === 503 && await zonderCode(zonderTabel));

  // De bevinding: een database zonder rijen, met een token in de kluis, gaf 200 met code.
  const zonderRijen = nepDb();
  metaKoppeling(zonderRijen, A);
  const gat = await beantwoordVerwijderverzoek(verzoek(goed), deps(zonderRijen));
  check("een Meta-token zonder vastgelegd id: 503, geen code", gat.status === 503 && await zonderCode(gat), String(gat.status));
  check("en geen opgeslagen bevestiging", zonderRijen.tabellen.meta_verwijderbevestigingen.length === 0);

  const kluisDb = metDb({ kluisFout: true });
  const kluis = await beantwoordVerwijderverzoek(verzoek(goed), deps(kluisDb));
  check("de kluis wist niet: 500, geen code", kluis.status === 500 && await zonderCode(kluis), String(kluis.status));
  check("en het token staat er nog", kluisDb.kluis.has(geheimNaam(A, "meta")));

  const handDb = metDb();
  const hand = await beantwoordVerwijderverzoek(verzoek(goed), deps(handDb, { handmatigToken: true }));
  check("een handmatig token in de omgeving: 503, geen code", hand.status === 503 && await zonderCode(hand));

  const opslagDb = metDb({ upsertFout: "meta_verwijderbevestigingen" });
  const opslag = await beantwoordVerwijderverzoek(verzoek(goed), deps(opslagDb));
  check("de code is niet op te slaan: 500, geen code", opslag.status === 500 && await zonderCode(opslag));

  const db = metDb();
  const ok = await beantwoordVerwijderverzoek(verzoek(goed), deps(db));
  const okBody = await json(ok);
  check("geldig verzoek: 200", ok.status === 200, String(ok.status));
  check("precies de velden die Meta vraagt",
    JSON.stringify(Object.keys(okBody).sort()) === JSON.stringify(["confirmation_code", "url"]), JSON.stringify(okBody));
  check("de code is die van het verzoek", okBody.confirmation_code === code, String(okBody.confirmation_code));
  check("url wijst naar de statuspagina op dezelfde origin",
    okBody.url === `https://voorbeeld.test${VERWIJDER_PAD}?code=${code}`, String(okBody.url));
  check("en de koppeling is echt ingetrokken",
    !db.kluis.has(geheimNaam(A, "meta")) && metaRij(db, A)?.status === "ingetrokken");
  check("de code is opgeslagen, zonder user id of bureau",
    db.tabellen.meta_verwijderbevestigingen.length === 1
    && JSON.stringify(Object.keys(db.tabellen.meta_verwijderbevestigingen[0]).sort()) === JSON.stringify(["afgerond_op", "code"]),
    JSON.stringify(db.tabellen.meta_verwijderbevestigingen));

  console.log("\nDe statuspagina");
  const status = await verwijderStatus(new Request(String(okBody.url)), db as never);
  const statusTekst = await status.text();
  check("een uitgegeven code: afgerond", status.status === 200 && statusTekst.includes(code) && statusTekst.includes("afgerond"), statusTekst);
  const verzonnen = await verwijderStatus(new Request(`https://voorbeeld.test${VERWIJDER_PAD}?code=deadbeefdeadbeefdead`), db as never);
  const verzonnenTekst = await verzonnen.text();
  check("een verzonnen code: 404, niet 'afgerond'",
    verzonnen.status === 404 && !verzonnenTekst.includes("afgerond"), `${verzonnen.status} ${verzonnenTekst}`);
  const kort = await verwijderStatus(new Request(`https://voorbeeld.test${VERWIJDER_PAD}?code=deadbeef`), db as never);
  check("een code van de verkeerde vorm: 404, niet 'afgerond'",
    kort.status === 404 && !(await kort.text()).includes("afgerond"));
  const geenDb = await verwijderStatus(new Request(String(okBody.url)), null);
  check("zonder database: 503, niet 'afgerond'", geenDb.status === 503 && !(await geenDb.text()).includes("afgerond"));
  const geenTabel = await verwijderStatus(new Request(String(okBody.url)), nepDb({ zonderTabel: true }) as never);
  check("zonder migratie 112: 503, niet 'afgerond'",
    geenTabel.status === 503 && !(await geenTabel.text()).includes("afgerond"));
  check("zonder code: 400",
    (await verwijderStatus(new Request(`https://voorbeeld.test${VERWIJDER_PAD}`), db as never)).status === 400);
  const script = await verwijderStatus(new Request("https://voorbeeld.test/x?code=%3Cscript%3E"), db as never);
  check("de statuspagina herhaalt geen willekeurige invoer", !(await script.text()).includes("<script>"));
}

koppelen().then(databasekant).then(route).then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
