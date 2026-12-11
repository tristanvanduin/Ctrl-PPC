// Zelf aanmelden: precies één eigen bureau, nooit een bestaand, alleen met een bevestigd e-mailadres, en geen
// betaalschakelaar. Plus de bedrading: de middleware laat alleen deze ene route zonder rol door, en de
// loginpagina toont de aanmeldweg en niet meer "op uitnodiging".

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AANMELD_SLUG_PREFIX, MAX_AANMELDINGEN_PER_DAG, aanmeldSlug, beginUtcDag, isAanmeldBureau, leesMaxPerDag, maakAanmeldDb,
  richtBureauIn, valideerBureaunaam, type AanmeldDb, type AanmeldInvoer, type AanmeldKader,
} from "./aanmelden";
import { veiligVervolg } from "./aanmelden-browser";
import { SESSIE_ZONDER_ROL_API, alleenSessieNodig, capabilityForApi, can } from "../auth/roles";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const wortel = process.cwd();
const lees = (p: string) => readFileSync(join(wortel, p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// ── Een database in het geheugen ───────────────────────────────────────────

interface Bureau { id: string; slug: string; name: string; created_at: string; licentie?: string }
class NepDb implements AanmeldDb {
  bureaus: Bureau[] = [];
  leden: { user_id: string; agency_id: string }[] = [];
  rollen = new Map<string, string>();
  platform = new Set<string>();
  volgnummer = 0;
  nu = "2026-12-10T09:00:00.000Z";
  async stand(userId: string) {
    return {
      rol: this.rollen.get(userId) ?? null,
      bureaus: this.leden.filter((l) => l.user_id === userId).map((l) => l.agency_id),
      isPlatform: this.platform.has(userId),
    };
  }
  async bureauOpSlug(slug: string) {
    const b = this.bureaus.find((x) => x.slug === slug);
    return b ? { id: b.id } : null;
  }
  async ledenVan(agencyId: string) { return this.leden.filter((l) => l.agency_id === agencyId).map((l) => l.user_id); }
  async aanmeldingenSinds(iso: string) {
    return this.bureaus.filter((b) => b.slug.startsWith(AANMELD_SLUG_PREFIX) && b.created_at >= iso).length;
  }
  aanvaardingen = new Map<string, { versie: string; aanvaardOpClient: string | null }>();
  /** Volgorde van schrijfacties, om te toetsen dat de aanvaarding vóór het bureau komt. */
  log: string[] = [];
  aanvaardingFaalt = false;
  async bureausOpBasis() { return this.bureaus.filter((b) => (b.licentie ?? "basis") === "basis").length; }
  async legAanvaardingVast(rij: { userId: string; versie: string; aanvaardOpClient: string | null }) {
    if (this.aanvaardingFaalt) throw new Error("voorwaarden_aanvaardingen schrijven: relation does not exist");
    this.log.push("aanvaarding");
    if (!this.aanvaardingen.has(rij.userId)) this.aanvaardingen.set(rij.userId, { versie: rij.versie, aanvaardOpClient: rij.aanvaardOpClient });
  }
  async maakBureau(rij: { slug: string; name: string }) {
    this.log.push("bureau");
    if (this.bureaus.some((b) => b.slug === rij.slug)) return "conflict" as const;
    const id = `bureau-${++this.volgnummer}`;
    this.bureaus.push({ id, ...rij, created_at: this.nu });
    return { id };
  }
  async koppel(userId: string, agencyId: string) {
    if (!this.leden.some((l) => l.user_id === userId && l.agency_id === agencyId)) this.leden.push({ user_id: userId, agency_id: agencyId });
  }
  async zetAdmin(userId: string) {
    if (this.rollen.has(userId)) throw new Error("rol bestaat al");
    this.rollen.set(userId, "admin");
  }
}

const NU = new Date("2026-12-10T09:00:00Z");
const KADER: AanmeldKader = { aanmeldenOpen: true, voorwaardenVersie: "1.0", maxPerDag: MAX_AANMELDINGEN_PER_DAG, foundationCap: 15 };
const invoer = (o: Partial<AanmeldInvoer> = {}): AanmeldInvoer => ({
  userId: "u-nieuw", emailBevestigd: true, zelfAangemeld: true, bureaunaam: "Proefbureau",
  voorwaardenVersie: "1.0", aanvaardOp: "2026-12-10T08:59:00.000Z", ...o,
});

async function main() {
  // A. Het gewone pad: precies één bureau, één lidmaatschap, rol admin.
  {
    const db = new NepDb();
    db.bureaus.push({ id: "bestaand", slug: "demo", name: "Demo", created_at: "2026-01-01T00:00:00Z" });
    db.leden.push({ user_id: "u-ander", agency_id: "bestaand" });
    const uit = await richtBureauIn(db, invoer(), KADER, NU);
    check("A1 aangemaakt", "uitkomst" in uit && uit.uitkomst === "aangemaakt", JSON.stringify(uit));
    check("A2 precies één nieuw bureau", db.bureaus.length === 2);
    const nieuw = db.bureaus[1];
    check("A3 slug uit het gebruikers-id, niet uit de naam", nieuw.slug === aanmeldSlug("u-nieuw") && nieuw.name === "Proefbureau");
    check("A4 precies één lidmaatschap, op het nieuwe bureau", JSON.stringify(db.leden.filter((l) => l.user_id === "u-nieuw")) === JSON.stringify([{ user_id: "u-nieuw", agency_id: nieuw.id }]));
    check("A5 rol admin", db.rollen.get("u-nieuw") === "admin");
    check("A6 het bestaande bureau ongemoeid", db.leden.filter((l) => l.agency_id === "bestaand").length === 1);
    // Tweede aanroep: niets erbij.
    const nog = await richtBureauIn(db, invoer(), KADER, NU);
    check("A7 tweede aanroep: niet_nodig, geen tweede bureau", "uitkomst" in nog && nog.uitkomst === "niet_nodig" && db.bureaus.length === 2, JSON.stringify(nog));
  }

  // B. Naam gelijk aan een bestaand bureau: een NIEUW bureau, nooit koppelen aan het bestaande.
  {
    const db = new NepDb();
    db.bureaus.push({ id: "b-a", slug: "tristan", name: "Tristan Performance", created_at: "2026-01-01T00:00:00Z" });
    db.leden.push({ user_id: "u-eigenaar", agency_id: "b-a" });
    const uit = await richtBureauIn(db, invoer({ bureaunaam: "Tristan Performance" }), KADER, NU);
    check("B1 aangemaakt", "uitkomst" in uit && uit.uitkomst === "aangemaakt");
    check("B2 een ander id dan het bestaande", "agencyId" in uit && uit.agencyId !== "b-a");
    check("B3 de nieuwe gebruiker is geen lid van het bestaande bureau", !db.leden.some((l) => l.user_id === "u-nieuw" && l.agency_id === "b-a"));
  }

  // C. Slugconflict met een bureau waar iemand anders lid van is: 409, geen koppeling.
  {
    const db = new NepDb();
    db.bureaus.push({ id: "gekaapt", slug: aanmeldSlug("u-nieuw"), name: "X", created_at: "2026-01-01T00:00:00Z" });
    db.leden.push({ user_id: "u-ander", agency_id: "gekaapt" });
    const uit = await richtBureauIn(db, invoer(), KADER, NU);
    check("C1 409", "status" in uit && uit.status === 409, JSON.stringify(uit));
    check("C2 niet gekoppeld, geen rol", !db.leden.some((l) => l.user_id === "u-nieuw") && !db.rollen.has("u-nieuw"));
  }

  // D. Halve inrichting van een eerdere poging afmaken (alleen het eigen, lege aanmeldbureau).
  {
    const db = new NepDb();
    db.bureaus.push({ id: "eigen", slug: aanmeldSlug("u-nieuw"), name: "Proefbureau", created_at: "2026-12-10T08:00:00Z" });
    const uit1 = await richtBureauIn(db, invoer(), KADER, NU);
    check("D1 bureau zonder leden afgemaakt", "uitkomst" in uit1 && uit1.uitkomst === "aangemaakt" && db.bureaus.length === 1 && db.rollen.get("u-nieuw") === "admin");
    const db2 = new NepDb();
    db2.bureaus.push({ id: "eigen", slug: aanmeldSlug("u-nieuw"), name: "Proefbureau", created_at: "2026-12-10T08:00:00Z" });
    db2.leden.push({ user_id: "u-nieuw", agency_id: "eigen" });
    const uit2 = await richtBureauIn(db2, invoer(), KADER, NU);
    check("D2 lid maar geen rol: rol erbij, geen tweede bureau", "uitkomst" in uit2 && uit2.uitkomst === "aangemaakt" && db2.bureaus.length === 1 && db2.rollen.get("u-nieuw") === "admin");
  }

  // E. Weigeren zonder bevestigde sessie, zonder aanmelding, met slechte naam, boven de daggrens.
  {
    const db = new NepDb();
    const uit = await richtBureauIn(db, invoer({ emailBevestigd: false }), KADER, NU);
    check("E1 niet bevestigd: 403, niets geschreven", "status" in uit && uit.status === 403 && db.bureaus.length === 0 && db.rollen.size === 0);
    const geen = await richtBureauIn(db, invoer({ zelfAangemeld: false }), KADER, NU);
    check("E2 niet zelf aangemeld (uitgenodigd zonder rol): 403, niets geschreven", "status" in geen && geen.status === 403 && db.bureaus.length === 0);
    for (const naam of [undefined, "", " ", "x", "a".repeat(81), "<script>", "Bureau\u0000"]) {
      const u = await richtBureauIn(db, invoer({ bureaunaam: naam }), KADER, NU);
      check(`E3 naam ${JSON.stringify(naam)}: 400`, "status" in u && u.status === 400 && db.bureaus.length === 0);
    }
    for (let i = 0; i < MAX_AANMELDINGEN_PER_DAG; i++) {
      db.bureaus.push({ id: `vol-${i}`, slug: `${AANMELD_SLUG_PREFIX}x${i}`, name: "V", created_at: "2026-12-10T00:30:00.000Z" });
    }
    // Een van gisteren telt niet mee.
    db.bureaus.push({ id: "gisteren", slug: `${AANMELD_SLUG_PREFIX}oud`, name: "O", created_at: "2026-12-09T23:59:00.000Z" });
    const vol = await richtBureauIn(db, invoer(), KADER, NU);
    check("E4 daggrens: 429, geen nieuw bureau", "status" in vol && vol.status === 429 && !db.bureaus.some((b) => b.slug === aanmeldSlug("u-nieuw")));
    check("E5 begin van de UTC-dag", beginUtcDag(new Date("2026-12-10T23:30:00+02:00")) === "2026-12-10T00:00:00.000Z");
  }

  // F. Wie al een rol of bureau heeft, of platformbeheerder is, krijgt er geen bureau bij.
  {
    const db = new NepDb();
    db.rollen.set("u-genodigd", "viewer");
    const r = await richtBureauIn(db, invoer({ userId: "u-genodigd" }), KADER, NU);
    check("F1 met een rol: niet_nodig, geen bureau", "uitkomst" in r && r.uitkomst === "niet_nodig" && db.bureaus.length === 0);
    db.leden.push({ user_id: "u-lid", agency_id: "ergens" });
    const l = await richtBureauIn(db, invoer({ userId: "u-lid" }), KADER, NU);
    check("F2 lid van een ander bureau zonder rol: niet_nodig, geen rol", "uitkomst" in l && l.uitkomst === "niet_nodig" && !db.rollen.has("u-lid"));
    db.platform.add("u-platform");
    const p = await richtBureauIn(db, invoer({ userId: "u-platform" }), KADER, NU);
    check("F3 platformbeheerder: niet_nodig", "uitkomst" in p && p.uitkomst === "niet_nodig" && db.bureaus.length === 0);
  }

  // G. De productieadapter schrijft alleen slug en name in agencies (geen betaalschakelaar), en de rol met insert.
  {
    const geschreven: { tabel: string; actie: string; rij: unknown }[] = [];
    const bouw = (tabel: string) => {
      const keten: Record<string, unknown> = {};
      const leeg = { data: null, error: null, count: 0 };
      for (const m of ["select", "eq", "like", "gte"]) keten[m] = () => keten;
      keten.maybeSingle = async () => leeg;
      keten.single = async () => ({ data: { id: "nieuw-id" }, error: null });
      keten.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(res);
      keten.insert = (rij: unknown) => { geschreven.push({ tabel, actie: "insert", rij }); return keten; };
      keten.upsert = (rij: unknown) => { geschreven.push({ tabel, actie: "upsert", rij }); return Promise.resolve({ error: null }); };
      return keten;
    };
    const nep = { from: bouw } as unknown as Parameters<typeof maakAanmeldDb>[0];
    const uit = await richtBureauIn(maakAanmeldDb(nep), invoer(), KADER, NU);
    check("G1 aangemaakt via de adapter", "uitkomst" in uit && uit.uitkomst === "aangemaakt", JSON.stringify(uit));
    const ag = geschreven.filter((g) => g.tabel === "agencies");
    check("G2 agencies: één insert met precies slug en name", ag.length === 1 && ag[0].actie === "insert" &&
      JSON.stringify(Object.keys(ag[0].rij as object).sort()) === JSON.stringify(["name", "slug"]), JSON.stringify(ag));
    check("G3 user_roles: insert (nooit upsert) met admin", geschreven.some((g) => g.tabel === "user_roles" && g.actie === "insert" && (g.rij as { role?: string }).role === "admin"));
    const av = geschreven.filter((g) => g.tabel === "voorwaarden_aanvaardingen");
    check("G6 voorwaarden_aanvaardingen: upsert met versie, vóór de insert op agencies",
      av.length === 1 && (av[0].rij as { voorwaarden_versie?: string }).voorwaarden_versie === "1.0" &&
      geschreven.indexOf(av[0]) < geschreven.indexOf(ag[0]), JSON.stringify(geschreven.map((g) => g.tabel)));
    check("G4 geen schrijfactie op accounts, client_settings of credit_ledger", !geschreven.some((g) => ["accounts", "client_settings", "credit_ledger"].includes(g.tabel)));
    // De telling van de Foundation-limiet leest licentie (geen schrijfactie); die ene lezing telt niet.
    const bron = zonderCommentaar(lees("lib/tenancy/aanmelden.ts")).split('.eq("licentie", "basis")').join("");
    for (const kolom of ["licentie", "whitelabel_actief", "llm_maandbudget_eur", "sops_enabled", "full_branding_enabled", "credit_ledger"]) {
      check(`G5 aanmelden.ts noemt ${kolom} niet (buiten commentaar)`, !bron.includes(kolom));
    }
  }

  // K. Voorwaarden, Foundation-limiet, daggrens uit de omgeving (review 10 december 2026, punten 4, 5 en 8).
  {
    const db = new NepDb();
    const dicht = await richtBureauIn(db, invoer(), { ...KADER, aanmeldenOpen: false }, NU);
    check("K1 voorwaarden niet live: 403, niets geschreven", "status" in dicht && dicht.status === 403 && db.log.length === 0, JSON.stringify(dicht));
    const nul = await richtBureauIn(db, invoer(), { ...KADER, maxPerDag: 0 }, NU);
    check("K2 AANMELDINGEN_PER_DAG=0: 403, niets geschreven", "status" in nul && nul.status === 403 && db.log.length === 0);
    for (const versie of [undefined, "", "0.9", "1.0 ", 1]) {
      const u = await richtBureauIn(db, invoer({ voorwaardenVersie: versie }), KADER, NU);
      check(`K3 versie ${JSON.stringify(versie)}: 400, niets geschreven`, "status" in u && u.status === 400 && db.log.length === 0);
    }
    for (let i = 0; i < 15; i++) db.bureaus.push({ id: `f-${i}`, slug: `bureau-${i}`, name: "F", created_at: "2026-01-01T00:00:00Z" });
    const vol = await richtBureauIn(db, invoer(), KADER, NU);
    check("K4 Foundation-limiet bereikt: 429, geen bureau", "status" in vol && vol.status === 429 && !db.bureaus.some((b) => b.slug === aanmeldSlug("u-nieuw")));
    db.bureaus[0].licentie = "growth";
    const plek = await richtBureauIn(db, invoer(), KADER, NU);
    check("K5 een plek vrij (een bureau niet meer op basis): aangemaakt", "uitkomst" in plek && plek.uitkomst === "aangemaakt", JSON.stringify(plek));
    check("K6 aanvaarding vastgelegd vóór het bureau, met de server-versie",
      db.log.indexOf("aanvaarding") >= 0 && db.log.indexOf("aanvaarding") < db.log.indexOf("bureau") && db.aanvaardingen.get("u-nieuw")?.versie === "1.0", JSON.stringify(db.log));
    const db2 = new NepDb();
    db2.aanvaardingFaalt = true;
    let gegooid = false;
    try { await richtBureauIn(db2, invoer(), KADER, NU); } catch { gegooid = true; }
    check("K7 aanvaarding niet vast te leggen (geen migratie 138): fout, geen bureau", gegooid && db2.bureaus.length === 0);
    const db3 = new NepDb();
    await richtBureauIn(db3, invoer({ aanvaardOp: "gisteren" }), KADER, NU);
    check("K8 een onleesbare browsertijd wordt null", db3.aanvaardingen.get("u-nieuw")?.aanvaardOpClient === null);
    check("K9 leesMaxPerDag", leesMaxPerDag(undefined) === MAX_AANMELDINGEN_PER_DAG && leesMaxPerDag("0") === 0 && leesMaxPerDag("50") === 50 &&
      leesMaxPerDag("abc") === MAX_AANMELDINGEN_PER_DAG && leesMaxPerDag("-1") === MAX_AANMELDINGEN_PER_DAG && leesMaxPerDag("5000") === MAX_AANMELDINGEN_PER_DAG);
    check("K10 isAanmeldBureau", isAanmeldBureau(aanmeldSlug("x")) && !isAanmeldBureau("demo") && !isAanmeldBureau(null));
    const kop = lees("lib/tenancy/aanmelden.ts");
    check("K11 de kop noemt Confirm email als harde voorwaarde", kop.includes("HARDE VOORWAARDE IN SUPABASE") && kop.includes("Confirm email"));
  }

  // H. Naam en vervolg.
  check("H1 witruimte samengevoegd", valideerBureaunaam("  Mijn   Bureau ") === "Mijn Bureau");
  check("H2 vervolg: alleen een eigen pad", veiligVervolg("//kwaad.example") === "/vandaag" && veiligVervolg("https://x.y") === "/vandaag" && veiligVervolg("/client/x") === "/client/x" && veiligVervolg(null) === "/vandaag");

  // I. De poortwachter: alleen deze routes zonder rol, exacte paden. Sinds uitnodigen en aansluiten (10 december
  // 2026) vier; de andere drie toetst lib/tenancy/__lidmaatschap_test.ts (L1).
  check("I1 de paden zonder rol, met deze voorop", SESSIE_ZONDER_ROL_API[0] === "/api/aanmelden/bureau" && SESSIE_ZONDER_ROL_API.length === 4);
  check("I2 exact, geen prefix", alleenSessieNodig("/api/aanmelden/bureau") && !alleenSessieNodig("/api/aanmelden/bureau/x") && !alleenSessieNodig("/api/aanmelden"));
  check("I3 zonder die uitzondering zou een gebruiker zonder rol een 403 krijgen", !can(null, capabilityForApi("/api/aanmelden/bureau", "POST")));
  const mw = lees("middleware.ts");
  const sessieRegel = mw.indexOf("if (isApi && alleenSessieNodig(pathname)) return response;");
  check("I4 de middleware gebruikt de uitzondering pas na de sessiecheck", sessieRegel > mw.indexOf("if (!user) {") && mw.indexOf("if (!user) {") > 0);
  const route = zonderCommentaar(lees("app/api/aanmelden/bureau/route.ts"));
  check("I5 de route leest de sessie en het bevestigde adres", route.includes("getSessieGebruiker()") && route.includes("email_confirmed_at") && route.includes("beslisAanmelding("));
  check("I6 de route heeft alleen POST", /export async function POST\b/.test(route) && !/export async function (GET|PUT|PATCH|DELETE)\b/.test(route));

  // J. De loginpagina.
  const login = lees("app/(marketing)/login/login-formulier.tsx");
  const loginPagina = zonderCommentaar(lees("app/(marketing)/login/page.tsx"));
  const loginCode = zonderCommentaar(login);
  check("J1 niet meer 'op uitnodiging'", !/op uitnodiging/i.test(loginCode));
  check("J2 de aanmeldweg staat er", loginCode.includes("Nog geen account?") && loginCode.includes("Account aanmaken"));
  // Sinds 10 december 2026 (besluit eigenaar) geen bureaunaam meer in het formulier: die vraagt /auth/welkom, alleen als het logisch is.
  check("J3 signUp met bevestigingslink naar /auth/bevestigd, zonder bureaunaam in de metadata",
    /auth\.signUp\(/.test(loginCode) && loginCode.includes("/auth/bevestigd") && !loginCode.includes("bureau_naam") && loginCode.includes("zelf_aangemeld: true"));
  check("J4 akkoord met voorwaarden en privacy, met links", loginCode.includes('href="/voorwaarden"') && loginCode.includes('href="/privacy"'));
  check("J5 na inloggen richt de pagina het bureau in", loginCode.includes("naSessie("));
  check("J7 Account aanmaken alleen als de voorwaarden live staan", loginPagina.includes("juridischePublicatie()") && loginPagina.includes("aanmeldenOpen") &&
    loginCode.includes("aanmeldenOpen &&"));
  // Sinds uitnodigen en aansluiten vraagt naSessie het voor ELK account: ook een bestaand account kan een open uitnodiging hebben.
  check("J8 naSessie voor elk account (de route beslist)", loginCode.includes("naSessie(vervolg)") && zonderCommentaar(lees("app/(marketing)/auth/bevestigd/page.tsx")).includes('naSessie("/vandaag")'));
  const bevestigd = zonderCommentaar(lees("app/(marketing)/auth/bevestigd/page.tsx"));
  check("J6 /auth/bevestigd richt het bureau in met de sessie", bevestigd.includes("getSession()") && bevestigd.includes("naSessie("));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
