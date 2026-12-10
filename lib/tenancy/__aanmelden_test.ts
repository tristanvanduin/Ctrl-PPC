// Zelf aanmelden: precies één eigen bureau, nooit een bestaand, alleen met een bevestigd e-mailadres, en geen
// betaalschakelaar. Plus de bedrading: de middleware laat alleen deze ene route zonder rol door, en de
// loginpagina toont de aanmeldweg en niet meer "op uitnodiging".

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AANMELD_SLUG_PREFIX, MAX_AANMELDINGEN_PER_DAG, aanmeldSlug, beginUtcDag, maakAanmeldDb, richtBureauIn,
  valideerBureaunaam, type AanmeldDb, type AanmeldInvoer,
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

interface Bureau { id: string; slug: string; name: string; created_at: string }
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
  async maakBureau(rij: { slug: string; name: string }) {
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
const invoer = (o: Partial<AanmeldInvoer> = {}): AanmeldInvoer => ({
  userId: "u-nieuw", emailBevestigd: true, zelfAangemeld: true, bureaunaam: "Proefbureau", ...o,
});

async function main() {
  // A. Het gewone pad: precies één bureau, één lidmaatschap, rol admin.
  {
    const db = new NepDb();
    db.bureaus.push({ id: "bestaand", slug: "demo", name: "Demo", created_at: "2026-01-01T00:00:00Z" });
    db.leden.push({ user_id: "u-ander", agency_id: "bestaand" });
    const uit = await richtBureauIn(db, invoer(), NU);
    check("A1 aangemaakt", "uitkomst" in uit && uit.uitkomst === "aangemaakt", JSON.stringify(uit));
    check("A2 precies één nieuw bureau", db.bureaus.length === 2);
    const nieuw = db.bureaus[1];
    check("A3 slug uit het gebruikers-id, niet uit de naam", nieuw.slug === aanmeldSlug("u-nieuw") && nieuw.name === "Proefbureau");
    check("A4 precies één lidmaatschap, op het nieuwe bureau", JSON.stringify(db.leden.filter((l) => l.user_id === "u-nieuw")) === JSON.stringify([{ user_id: "u-nieuw", agency_id: nieuw.id }]));
    check("A5 rol admin", db.rollen.get("u-nieuw") === "admin");
    check("A6 het bestaande bureau ongemoeid", db.leden.filter((l) => l.agency_id === "bestaand").length === 1);
    // Tweede aanroep: niets erbij.
    const nog = await richtBureauIn(db, invoer(), NU);
    check("A7 tweede aanroep: niet_nodig, geen tweede bureau", "uitkomst" in nog && nog.uitkomst === "niet_nodig" && db.bureaus.length === 2, JSON.stringify(nog));
  }

  // B. Naam gelijk aan een bestaand bureau: een NIEUW bureau, nooit koppelen aan het bestaande.
  {
    const db = new NepDb();
    db.bureaus.push({ id: "b-a", slug: "tristan", name: "Tristan Performance", created_at: "2026-01-01T00:00:00Z" });
    db.leden.push({ user_id: "u-eigenaar", agency_id: "b-a" });
    const uit = await richtBureauIn(db, invoer({ bureaunaam: "Tristan Performance" }), NU);
    check("B1 aangemaakt", "uitkomst" in uit && uit.uitkomst === "aangemaakt");
    check("B2 een ander id dan het bestaande", "agencyId" in uit && uit.agencyId !== "b-a");
    check("B3 de nieuwe gebruiker is geen lid van het bestaande bureau", !db.leden.some((l) => l.user_id === "u-nieuw" && l.agency_id === "b-a"));
  }

  // C. Slugconflict met een bureau waar iemand anders lid van is: 409, geen koppeling.
  {
    const db = new NepDb();
    db.bureaus.push({ id: "gekaapt", slug: aanmeldSlug("u-nieuw"), name: "X", created_at: "2026-01-01T00:00:00Z" });
    db.leden.push({ user_id: "u-ander", agency_id: "gekaapt" });
    const uit = await richtBureauIn(db, invoer(), NU);
    check("C1 409", "status" in uit && uit.status === 409, JSON.stringify(uit));
    check("C2 niet gekoppeld, geen rol", !db.leden.some((l) => l.user_id === "u-nieuw") && !db.rollen.has("u-nieuw"));
  }

  // D. Halve inrichting van een eerdere poging afmaken (alleen het eigen, lege aanmeldbureau).
  {
    const db = new NepDb();
    db.bureaus.push({ id: "eigen", slug: aanmeldSlug("u-nieuw"), name: "Proefbureau", created_at: "2026-12-10T08:00:00Z" });
    const uit1 = await richtBureauIn(db, invoer(), NU);
    check("D1 bureau zonder leden afgemaakt", "uitkomst" in uit1 && uit1.uitkomst === "aangemaakt" && db.bureaus.length === 1 && db.rollen.get("u-nieuw") === "admin");
    const db2 = new NepDb();
    db2.bureaus.push({ id: "eigen", slug: aanmeldSlug("u-nieuw"), name: "Proefbureau", created_at: "2026-12-10T08:00:00Z" });
    db2.leden.push({ user_id: "u-nieuw", agency_id: "eigen" });
    const uit2 = await richtBureauIn(db2, invoer(), NU);
    check("D2 lid maar geen rol: rol erbij, geen tweede bureau", "uitkomst" in uit2 && uit2.uitkomst === "aangemaakt" && db2.bureaus.length === 1 && db2.rollen.get("u-nieuw") === "admin");
  }

  // E. Weigeren zonder bevestigde sessie, zonder aanmelding, met slechte naam, boven de daggrens.
  {
    const db = new NepDb();
    const uit = await richtBureauIn(db, invoer({ emailBevestigd: false }), NU);
    check("E1 niet bevestigd: 403, niets geschreven", "status" in uit && uit.status === 403 && db.bureaus.length === 0 && db.rollen.size === 0);
    const geen = await richtBureauIn(db, invoer({ zelfAangemeld: false }), NU);
    check("E2 niet zelf aangemeld (uitgenodigd zonder rol): 403, niets geschreven", "status" in geen && geen.status === 403 && db.bureaus.length === 0);
    for (const naam of [undefined, "", " ", "x", "a".repeat(81), "<script>", "Bureau\u0000"]) {
      const u = await richtBureauIn(db, invoer({ bureaunaam: naam }), NU);
      check(`E3 naam ${JSON.stringify(naam)}: 400`, "status" in u && u.status === 400 && db.bureaus.length === 0);
    }
    for (let i = 0; i < MAX_AANMELDINGEN_PER_DAG; i++) {
      db.bureaus.push({ id: `vol-${i}`, slug: `${AANMELD_SLUG_PREFIX}x${i}`, name: "V", created_at: "2026-12-10T00:30:00.000Z" });
    }
    // Een van gisteren telt niet mee.
    db.bureaus.push({ id: "gisteren", slug: `${AANMELD_SLUG_PREFIX}oud`, name: "O", created_at: "2026-12-09T23:59:00.000Z" });
    const vol = await richtBureauIn(db, invoer(), NU);
    check("E4 daggrens: 429, geen nieuw bureau", "status" in vol && vol.status === 429 && !db.bureaus.some((b) => b.slug === aanmeldSlug("u-nieuw")));
    check("E5 begin van de UTC-dag", beginUtcDag(new Date("2026-12-10T23:30:00+02:00")) === "2026-12-10T00:00:00.000Z");
  }

  // F. Wie al een rol of bureau heeft, of platformbeheerder is, krijgt er geen bureau bij.
  {
    const db = new NepDb();
    db.rollen.set("u-genodigd", "viewer");
    const r = await richtBureauIn(db, invoer({ userId: "u-genodigd" }), NU);
    check("F1 met een rol: niet_nodig, geen bureau", "uitkomst" in r && r.uitkomst === "niet_nodig" && db.bureaus.length === 0);
    db.leden.push({ user_id: "u-lid", agency_id: "ergens" });
    const l = await richtBureauIn(db, invoer({ userId: "u-lid" }), NU);
    check("F2 lid van een ander bureau zonder rol: niet_nodig, geen rol", "uitkomst" in l && l.uitkomst === "niet_nodig" && !db.rollen.has("u-lid"));
    db.platform.add("u-platform");
    const p = await richtBureauIn(db, invoer({ userId: "u-platform" }), NU);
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
    const uit = await richtBureauIn(maakAanmeldDb(nep), invoer(), NU);
    check("G1 aangemaakt via de adapter", "uitkomst" in uit && uit.uitkomst === "aangemaakt", JSON.stringify(uit));
    const ag = geschreven.filter((g) => g.tabel === "agencies");
    check("G2 agencies: één insert met precies slug en name", ag.length === 1 && ag[0].actie === "insert" &&
      JSON.stringify(Object.keys(ag[0].rij as object).sort()) === JSON.stringify(["name", "slug"]), JSON.stringify(ag));
    check("G3 user_roles: insert (nooit upsert) met admin", geschreven.some((g) => g.tabel === "user_roles" && g.actie === "insert" && (g.rij as { role?: string }).role === "admin"));
    check("G4 geen schrijfactie op accounts, client_settings of credit_ledger", !geschreven.some((g) => ["accounts", "client_settings", "credit_ledger"].includes(g.tabel)));
    const bron = zonderCommentaar(lees("lib/tenancy/aanmelden.ts"));
    for (const kolom of ["licentie", "whitelabel_actief", "llm_maandbudget_eur", "sops_enabled", "full_branding_enabled", "credit_ledger"]) {
      check(`G5 aanmelden.ts noemt ${kolom} niet (buiten commentaar)`, !bron.includes(kolom));
    }
  }

  // H. Naam en vervolg.
  check("H1 witruimte samengevoegd", valideerBureaunaam("  Mijn   Bureau ") === "Mijn Bureau");
  check("H2 vervolg: alleen een eigen pad", veiligVervolg("//kwaad.example") === "/vandaag" && veiligVervolg("https://x.y") === "/vandaag" && veiligVervolg("/client/x") === "/client/x" && veiligVervolg(null) === "/vandaag");

  // I. De poortwachter: precies deze ene route zonder rol, exact pad.
  check("I1 één pad zonder rol", JSON.stringify(SESSIE_ZONDER_ROL_API) === JSON.stringify(["/api/aanmelden/bureau"]));
  check("I2 exact, geen prefix", alleenSessieNodig("/api/aanmelden/bureau") && !alleenSessieNodig("/api/aanmelden/bureau/x") && !alleenSessieNodig("/api/aanmelden"));
  check("I3 zonder die uitzondering zou een gebruiker zonder rol een 403 krijgen", !can(null, capabilityForApi("/api/aanmelden/bureau", "POST")));
  const mw = lees("middleware.ts");
  const sessieRegel = mw.indexOf("if (isApi && alleenSessieNodig(pathname)) return response;");
  check("I4 de middleware gebruikt de uitzondering pas na de sessiecheck", sessieRegel > mw.indexOf("if (!user) {") && mw.indexOf("if (!user) {") > 0);
  const route = zonderCommentaar(lees("app/api/aanmelden/bureau/route.ts"));
  check("I5 de route leest de sessie en het bevestigde adres", route.includes("getSessieGebruiker()") && route.includes("email_confirmed_at") && route.includes("richtBureauIn("));
  check("I6 de route heeft alleen POST", /export async function POST\b/.test(route) && !/export async function (GET|PUT|PATCH|DELETE)\b/.test(route));

  // J. De loginpagina.
  const login = lees("app/(marketing)/login/page.tsx");
  const loginCode = zonderCommentaar(login);
  check("J1 niet meer 'op uitnodiging'", !/op uitnodiging/i.test(loginCode));
  check("J2 de aanmeldweg staat er", loginCode.includes("Nog geen account?") && loginCode.includes("Account aanmaken"));
  check("J3 signUp met bevestigingslink naar /auth/bevestigd en de bureaunaam in de metadata",
    /auth\.signUp\(/.test(loginCode) && loginCode.includes("/auth/bevestigd") && loginCode.includes("bureau_naam") && loginCode.includes("zelf_aangemeld: true"));
  check("J4 akkoord met voorwaarden en privacy, met links", loginCode.includes('href="/voorwaarden"') && loginCode.includes('href="/privacy"'));
  check("J5 na inloggen richt de pagina het bureau in", loginCode.includes("naSessie("));
  const bevestigd = zonderCommentaar(lees("app/(marketing)/auth/bevestigd/page.tsx"));
  check("J6 /auth/bevestigd richt het bureau in met de sessie", bevestigd.includes("getSession()") && bevestigd.includes("naSessie("));

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
