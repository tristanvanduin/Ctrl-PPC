// Uitnodigen en aansluiten bij een bureau (besluit eigenaar 10 december 2026). Per regel een geval dat moet en een
// tegenvoorbeeld dat niet mag, op een database in het geheugen; daarna de bedrading (routes, middleware, migratie,
// privacy). Draaien: tsx --tsconfig ./tsconfig.json lib/tenancy/__lidmaatschap_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AANMELD_SLUG_PREFIX, MAX_AANMELDINGEN_PER_DAG, aanmeldSlug, isZelfAangemeld, type AanmeldDb, type AanmeldKader } from "./aanmelden";
import { actiefBureauCookieOpties } from "./actief-bureau";
import { beslisAanmelding, type AansluitInvoer } from "./aansluiten";
import {
  MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG, MAX_UITNODIGINGEN_PER_BUREAU_PER_DAG, MAX_VERZOEKEN_PER_GEBRUIKER_PER_DAG, ROLLEN_VIA_VERZOEK, UITNODIGING_GELDIG_DAGEN,
  ACCOUNT_KLOK_MARGE_MS, accepteerUitnodiging, accountBestondAl, besluitAansluiting, normaliseerEmail, bureauVoorDomein, hashToken, leesToken, maakUitnodiging, openUitnodigingenVoor,
  statusVan, trekUitnodigingIn, vraagAansluitingAan, type Aansluitverzoek, type LidDb, type Uitnodiging, type Via,
} from "./lidmaatschap";
import { bureaudomein, bureaunaamUitDomein, isGratisDomein, maildomein } from "./maildomein";
import { SESSIE_ZONDER_ROL_API, alleenSessieNodig, normalizeRole, type Role } from "../auth/roles";
import { bepaalScope } from "../auth/scope";
import { beheerBureaus, bureausWaarAdmin, bureausZonderAndereAdmin, doelHeelBinnenEigenBureaus, type Beheerder } from "../auth/bureaugrens";
import { planRolwijziging } from "../auth/rolwijziging";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// ── Eén database in het geheugen voor beide interfaces ─────────────────────

interface Lid { user_id: string; agency_id: string; rol: Role | null; door: string | null; via: Via | null }
interface Gebruiker { id: string; email: string; bevestigd: boolean; aangemaakt: string }

class Nep implements AanmeldDb, LidDb {
  tabellen = true;
  bureaus: { id: string; slug: string; name: string; created_at: string; licentie: string }[] = [];
  leden: Lid[] = [];
  rollen = new Map<string, string>();
  platform = new Set<string>();
  gebruikers: Gebruiker[] = [];
  accounts: { client_id: string; agency_id: string }[] = [];
  klantenVan = new Map<string, Set<string>>();
  uitnodigingen: (Uitnodiging & { tokenHash: string; ingetrokkenDoor?: string; geaccepteerdDoor?: string })[] = [];
  verzoeken: (Aansluitverzoek & { domein: string; rol: Role | null; beslotenDoor: string | null })[] = [];
  aanvaard = new Set<string>();
  volg = 0;
  nu = "2026-12-10T09:00:00.000Z";
  id = () => `00000000-0000-4000-8000-${String(++this.volg).padStart(12, "0")}`;

  bureau(name: string): string {
    const id = this.id();
    this.bureaus.push({ id, slug: `bureau-${this.volg}`, name, created_at: "2026-01-01T00:00:00.000Z", licentie: "growth" });
    return id;
  }
  gebruiker(email: string, bevestigd = true, aangemaakt = this.nu): string {
    const id = this.id();
    this.gebruikers.push({ id, email, bevestigd, aangemaakt });
    return id;
  }

  // AanmeldDb
  async stand(userId: string) {
    return { rol: this.rollen.get(userId) ?? null, bureaus: this.leden.filter((l) => l.user_id === userId).map((l) => l.agency_id), isPlatform: this.platform.has(userId) };
  }
  async bureauOpSlug(slug: string) { const b = this.bureaus.find((x) => x.slug === slug); return b ? { id: b.id } : null; }
  async ledenVan(agencyId: string) { return this.leden.filter((l) => l.agency_id === agencyId).map((l) => l.user_id); }
  async aanmeldingenSinds(iso: string) { return this.bureaus.filter((b) => b.slug.startsWith(AANMELD_SLUG_PREFIX) && b.created_at >= iso).length; }
  async bureausOpBasis() { return this.bureaus.filter((b) => b.licentie === "basis").length; }
  async legAanvaardingVast(rij: { userId: string }) { this.aanvaard.add(rij.userId); }
  async maakBureau(rij: { slug: string; name: string }) {
    if (this.bureaus.some((b) => b.slug === rij.slug)) return "conflict" as const;
    const id = this.id();
    this.bureaus.push({ id, ...rij, created_at: this.nu, licentie: "basis" });
    return { id };
  }
  async koppel(userId: string, agencyId: string) {
    if (!this.leden.some((l) => l.user_id === userId && l.agency_id === agencyId)) this.leden.push({ user_id: userId, agency_id: agencyId, rol: null, door: null, via: null });
  }
  async zetAdmin(userId: string) { if (this.rollen.has(userId)) throw new Error("rol bestaat al"); this.rollen.set(userId, "admin"); }

  // LidDb
  async beschikbaar() { return this.tabellen; }
  async uitnodigingOpHash(hash: string) { return this.uitnodigingen.find((u) => u.tokenHash === hash) ?? null; }
  async uitnodigingOpId(id: string) { return this.uitnodigingen.find((u) => u.id === id) ?? null; }
  async onbeslisteUitnodigingenVoor(email: string) { return this.uitnodigingen.filter((u) => u.email === email && !u.ingetrokkenOp && !u.geaccepteerdOp); }
  async uitnodigingenVanBureau(agencyId: string) { return this.uitnodigingen.filter((u) => u.agencyId === agencyId); }
  async uitnodigingenSinds(agencyId: string, iso: string) { return this.uitnodigingen.filter((u) => u.agencyId === agencyId && u.aangemaaktOp >= iso).length; }
  async maakUitnodiging(rij: Omit<Uitnodiging, "id" | "ingetrokkenOp" | "geaccepteerdOp"> & { tokenHash: string }) {
    // De unieke index bureau_uitnodigingen_een_open.
    if (this.uitnodigingen.some((u) => u.agencyId === rij.agencyId && u.email === rij.email && !u.ingetrokkenOp && !u.geaccepteerdOp)) return "bestaat" as const;
    const id = this.id();
    this.uitnodigingen.push({ ...rij, id, ingetrokkenOp: null, geaccepteerdOp: null });
    return { id };
  }
  async trekIn(id: string, door: string, nuIso: string) {
    const u = this.uitnodigingen.find((x) => x.id === id);
    if (u && !u.ingetrokkenOp && !u.geaccepteerdOp) { u.ingetrokkenOp = nuIso; u.ingetrokkenDoor = door; }
  }
  async markeerGeaccepteerd(id: string, userId: string, nuIso: string) {
    const u = this.uitnodigingen.find((x) => x.id === id);
    if (!u || u.geaccepteerdOp || u.ingetrokkenOp) return false;
    u.geaccepteerdOp = nuIso; u.geaccepteerdDoor = userId;
    return true;
  }
  async herstelAcceptatie(id: string, userId: string) {
    const u = this.uitnodigingen.find((x) => x.id === id);
    if (u && u.geaccepteerdDoor === userId) { u.geaccepteerdOp = null; u.geaccepteerdDoor = undefined; }
  }
  async beheertBureau(userId: string, agencyId: string) { return this.platform.has(userId) || this.rolIn(userId, agencyId) === "admin"; }
  async bureauLicentie(agencyId: string) { const b = this.bureaus.find((x) => x.id === agencyId); return { slug: b?.slug ?? null, licentie: b?.licentie ?? null }; }
  async emailVan(userId: string) { return this.gebruikers.find((g) => g.id === userId)?.email ?? null; }
  async lidVan(userId: string) { return this.leden.filter((l) => l.user_id === userId).map((l) => l.agency_id); }
  async voegLidToe(rij: { userId: string; agencyId: string; rol: Role; door: string | null; via: Via }) {
    if (!this.leden.some((l) => l.user_id === rij.userId && l.agency_id === rij.agencyId)) {
      this.leden.push({ user_id: rij.userId, agency_id: rij.agencyId, rol: rij.rol, door: rij.door, via: rij.via });
    }
  }
  async globaleRol(userId: string) { return this.rollen.get(userId) ?? null; }
  async zetGlobaleRolAlsLeeg(userId: string, rol: Role) { if (!this.rollen.has(userId)) this.rollen.set(userId, rol); }
  async klantenVanBureau(agencyId: string, kandidaten: readonly string[]) {
    return this.accounts.filter((a) => a.agency_id === agencyId && kandidaten.includes(a.client_id)).map((a) => a.client_id);
  }
  async voegKlantenToe(userId: string, klanten: readonly string[]) {
    const s = this.klantenVan.get(userId) ?? new Set<string>();
    klanten.forEach((k) => s.add(k));
    this.klantenVan.set(userId, s);
  }
  async bureauNaam(agencyId: string) { return this.bureaus.find((b) => b.id === agencyId)?.name ?? null; }
  async bureausMetBeheerderOpDomein(domein: string) {
    const ids = new Set<string>();
    for (const l of this.leden) {
      const g = this.gebruikers.find((x) => x.id === l.user_id);
      if (!g || !g.bevestigd || this.platform.has(g.id) || maildomein(g.email) !== domein) continue;
      const rol = l.rol ?? normalizeRole(this.rollen.get(g.id));
      if (rol === "admin") ids.add(l.agency_id);
    }
    return this.bureaus.filter((b) => ids.has(b.id)).map((b) => ({ id: b.id, name: b.name }));
  }
  async openVerzoekVan(userId: string) { return this.verzoeken.find((v) => v.userId === userId && v.besluit === null) ?? null; }
  async afgewezenBureausVoor(userId: string) { return this.verzoeken.filter((v) => v.userId === userId && v.besluit === "afgewezen").map((v) => v.agencyId); }
  async verzoekenSinds(userId: string, iso: string) { return this.verzoeken.filter((v) => v.userId === userId && v.aangevraagdOp >= iso).length; }
  async maakVerzoek(rij: { agencyId: string; userId: string; email: string; domein: string }) {
    const id = this.id();
    this.verzoeken.push({ id, ...rij, aangevraagdOp: this.nu, besluit: null, rol: null, beslotenDoor: null });
    return { id };
  }
  async verzoekOpId(id: string) { return this.verzoeken.find((v) => v.id === id) ?? null; }
  async openVerzoekenVanBureaus(agencyIds: readonly string[]) { return this.verzoeken.filter((v) => agencyIds.includes(v.agencyId) && v.besluit === null); }
  async besluitVerzoek(id: string, besluit: "goedgekeurd" | "afgewezen" | "ingetrokken", door: string, rol: Role | null) {
    const v = this.verzoeken.find((x) => x.id === id);
    if (!v || v.besluit !== null) return false;
    v.besluit = besluit; v.beslotenDoor = door; v.rol = rol;
    return true;
  }

  rolIn(userId: string, agencyId: string): Role | null {
    const l = this.leden.find((x) => x.user_id === userId && x.agency_id === agencyId);
    return l ? (l.rol ?? normalizeRole(this.rollen.get(userId))) : null;
  }
  eigenBureaus(userId: string) { return this.bureaus.filter((b) => b.slug.startsWith(AANMELD_SLUG_PREFIX) && this.leden.some((l) => l.user_id === userId && l.agency_id === b.id)); }
}

const NU = new Date("2026-12-10T09:00:00Z");
const KADER: AanmeldKader = { aanmeldenOpen: true, voorwaardenVersie: "1.0", maxPerDag: MAX_AANMELDINGEN_PER_DAG, foundationCap: 15 };
function aanmeld(db: Nep, userId: string, o: Partial<AansluitInvoer> = {}): AansluitInvoer {
  const g = db.gebruikers.find((x) => x.id === userId)!;
  return {
    userId, email: g.email, emailBevestigd: g.bevestigd, accountSinds: g.aangemaakt, zelfAangemeld: true, metaBureaunaam: undefined, bureaunaam: undefined,
    nieuwBureau: false, voorwaardenVersie: "1.0", aanvaardOp: null, ...o,
  };
}
const wie = (db: Nep, userId: string) => {
  const g = db.gebruikers.find((x) => x.id === userId)!;
  return { userId, email: g.email, emailBevestigd: g.bevestigd, accountSinds: g.aangemaakt };
};
/** Een bureau met een bevestigde beheerder op dit adres. */
function bureauMetBeheerder(db: Nep, naam: string, email: string): { bureau: string; beheerder: string } {
  const bureau = db.bureau(naam);
  const beheerder = db.gebruiker(email);
  db.leden.push({ user_id: beheerder, agency_id: bureau, rol: null, door: null, via: null });
  db.rollen.set(beheerder, "admin");
  return { bureau, beheerder };
}
const ok = <T extends { status: number }>(u: T) => u.status === 200;

async function main(): Promise<void> {
  // ── A. Het token: willekeurig, gehasht, alleen in de link ────────────────
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Bureau Een", "baas@bureau-een.nl");
    const uit = await maakUitnodiging(db, { agencyId: bureau, email: " Nieuw@Voorbeeld.NL ", rol: "performance_marketeer", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    check("A1 een uitnodiging geeft een token", "token" in uit && leesToken(uit.token) !== null, JSON.stringify(uit));
    const rij = db.uitnodigingen[0];
    check("A2 in de database alleen de sha256 van het token, nooit het token", "token" in uit && rij.tokenHash === hashToken(uit.token) && rij.tokenHash !== uit.token && /^[0-9a-f]{64}$/.test(rij.tokenHash));
    check("A3 het adres in kleine letters, zonder spaties", rij.email === "nieuw@voorbeeld.nl", rij.email);
    check("A4 geldig voor 7 dagen", Date.parse(rij.verlooptOp) - NU.getTime() === UITNODIGING_GELDIG_DAGEN * 86_400_000 && UITNODIGING_GELDIG_DAGEN === 7);
    check("A5 wie uitnodigde, staat erbij", rij.uitgenodigdDoor === beheerder);
    check("A6 een onleesbaar token is geen token", leesToken("abc") === null && leesToken("x".repeat(43) + "!") === null && leesToken(null) === null);
    const tweede = await maakUitnodiging(db, { agencyId: bureau, email: "nieuw@voorbeeld.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    check("A7 een nieuwe uitnodiging voor hetzelfde adres en bureau trekt de oude in", "id" in tweede && db.uitnodigingen[0].ingetrokkenOp !== null && db.uitnodigingen[1].ingetrokkenOp === null);
    const fout = await maakUitnodiging(db, { agencyId: bureau, email: "geen-adres", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    check("A8 tegenvoorbeeld: geen geldig adres, geen uitnodiging", fout.status === 400);
    const viewerZonderKlant = await maakUitnodiging(db, { agencyId: bureau, email: "kijk@klant.nl", rol: "viewer", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    check("A9 tegenvoorbeeld: een meekijker zonder klant", viewerZonderKlant.status === 400);
  }

  // ── B. Uitnodiging, nieuw account: direct in het bureau, ZONDER eigen bureau ──
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Bureau Een", "baas@bureau-een.nl");
    db.accounts.push({ client_id: "gads-1", agency_id: bureau }, { client_id: "gads-x", agency_id: "ander" });
    const uit = await maakUitnodiging(db, { agencyId: bureau, email: "nieuw@gmail.com", rol: "viewer", klanten: ["gads-1", "gads-x"], door: beheerder, bestaandeGebruikerId: null }, NU);
    const nieuw = db.gebruiker("nieuw@gmail.com"); // het account dat de uitnodigingsmail van Supabase maakte
    const a = await accepteerUitnodiging(db, wie(db, nieuw), { token: "token" in uit ? uit.token : "" }, NU);
    check("B1 accepteren met de link: lid van het bureau", ok(a) && (await db.lidVan(nieuw)).join() === bureau, JSON.stringify(a));
    check("B2 met de rol van de uitnodiging, in dat bureau en in user_roles (zijn enige bureau)", db.rolIn(nieuw, bureau) === "viewer" && db.rollen.get(nieuw) === "viewer");
    check("B3 geen eigen bureau", db.eigenBureaus(nieuw).length === 0 && db.bureaus.length === 1);
    check("B4 alleen de klanten die bij dat bureau horen", [...(db.klantenVan.get(nieuw) ?? [])].join() === "gads-1");
    check("B5 vastgelegd: via uitnodiging, door wie", db.leden.find((l) => l.user_id === nieuw)?.via === "uitnodiging" && db.leden.find((l) => l.user_id === nieuw)?.door === beheerder);
    const b = await beslisAanmelding(db, db, aanmeld(db, nieuw, { zelfAangemeld: false }), KADER, NU);
    check("B6 daarna vraagt de app niets meer (geen naamvraag, geen bureau)", "uitkomst" in b && b.uitkomst === "niet_nodig" && db.bureaus.length === 1, JSON.stringify(b));
    const nogEens = await accepteerUitnodiging(db, wie(db, nieuw), { token: "token" in uit ? uit.token : "" }, NU);
    check("B7 tegenvoorbeeld: eenmalig, een tweede keer is 'al gebruikt'", nogEens.status === 409);
  }

  // ── C. Bestaand account met een eigen bureau accepteert: lid van twee bureaus ──
  {
    const db = new Nep();
    const { bureau: eigen, beheerder: ik } = bureauMetBeheerder(db, "Mijn Bureau", "ik@mijnbureau.nl");
    const { bureau: ander, beheerder: baas } = bureauMetBeheerder(db, "Ander Bureau", "baas@anderbureau.nl");
    const uit = await maakUitnodiging(db, { agencyId: ander, email: "ik@mijnbureau.nl", rol: "it", klanten: [], door: baas, bestaandeGebruikerId: ik }, NU);
    check("C1 een bestaand account met een eigen bureau kan worden uitgenodigd (de oude weigering is weg)", "token" in uit);
    const a = await accepteerUitnodiging(db, wie(db, ik), { token: "token" in uit ? uit.token : "" }, NU);
    check("C2 hij accepteert en is lid van beide bureaus", ok(a) && (await db.lidVan(ik)).sort().join() === [eigen, ander].sort().join());
    check("C3 met een eigen rol per bureau: admin in het eigen, IT in het andere", db.rolIn(ik, eigen) === "admin" && db.rolIn(ik, ander) === "it");
    check("C4 zijn rol in user_roles blijft admin (niet overschreven)", db.rollen.get(ik) === "admin");
    const dubbel = await maakUitnodiging(db, { agencyId: ander, email: "ik@mijnbureau.nl", rol: "it", klanten: [], door: baas, bestaandeGebruikerId: ik }, NU);
    check("C5 tegenvoorbeeld: wie al lid is, krijgt geen tweede uitnodiging", dubbel.status === 409);

    // En de scope volgt het actieve bureau, met de rol IN dat bureau.
    const client = nepScopeDb(db, ik);
    const inAnder = await bepaalScope(client as never, ik, ander);
    check("C6 in het andere bureau de rol van dat bureau (IT), niet admin", inAnder.role === "it" && inAnder.agencyIds.join() === ander, JSON.stringify(inAnder));
    const inEigen = await bepaalScope(client as never, ik, eigen);
    check("C7 in het eigen bureau weer admin", inEigen.role === "admin" && inEigen.agencyIds.join() === eigen);
    check("C8 de bureauwissel kent beide", inEigen.lidmaatschappen.length === 2);
  }

  // ── D. Verkeerd adres, onbevestigd, verlopen, ingetrokken ─────────────────
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Bureau Een", "baas@bureau-een.nl");
    const uit = await maakUitnodiging(db, { agencyId: bureau, email: "juist@voorbeeld.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    const token = "token" in uit ? uit.token : "";
    const indringer = db.gebruiker("ander@voorbeeld.nl");
    const r1 = await accepteerUitnodiging(db, wie(db, indringer), { token }, NU);
    check("D1 een ander ingelogd adres kan hem niet accepteren, ook niet met het token", r1.status === 403 && (await db.lidVan(indringer)).length === 0);
    const r1b = await accepteerUitnodiging(db, wie(db, indringer), { id: db.uitnodigingen[0].id }, NU);
    check("D2 ook niet op het id (en dan zegt de fout niets over de uitnodiging)", r1b.status === 404 && (await db.lidVan(indringer)).length === 0);
    const onbevestigd = db.gebruiker("juist@voorbeeld.nl", false);
    const r2 = await accepteerUitnodiging(db, wie(db, onbevestigd), { token }, NU);
    check("D3 met het juiste maar onbevestigde adres: nee", r2.status === 403 && (await db.lidVan(onbevestigd)).length === 0);
    const later = new Date(NU.getTime() + 8 * 86_400_000);
    const juist = db.gebruiker("juist@voorbeeld.nl");
    const r3 = await accepteerUitnodiging(db, wie(db, juist), { token }, later);
    check("D4 na 7 dagen verlopen", r3.status === 409 && statusVan(db.uitnodigingen[0], later) === "verlopen" && (await db.lidVan(juist)).length === 0);
    check("D5 verlopen telt niet als open", (await openUitnodigingenVoor(db, { email: "juist@voorbeeld.nl", emailBevestigd: true }, later)).length === 0);
    const ingetrokken = await trekUitnodigingIn(db, db.uitnodigingen[0].id, { id: beheerder, magBureau: (a) => a === bureau }, NU);
    const r4 = await accepteerUitnodiging(db, wie(db, juist), { token }, NU);
    check("D6 ingetrokken: niet meer te accepteren", ok(ingetrokken) && r4.status === 409 && (await db.lidVan(juist)).length === 0);
    const vreemd = await trekUitnodigingIn(db, db.uitnodigingen[0].id, { id: "x", magBureau: () => false }, NU);
    check("D7 tegenvoorbeeld: een beheerder van een ander bureau kan hem niet intrekken (404)", vreemd.status === 404);
    const r5 = await accepteerUitnodiging(db, wie(db, juist), { token: "A".repeat(43) }, NU);
    check("D8 een verzonnen token: 404", r5.status === 404);
  }

  // ── E. Aanmelden terwijl er een uitnodiging openstaat ─────────────────────
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Bureau Een", "baas@bureau-een.nl");
    await maakUitnodiging(db, { agencyId: bureau, email: "nieuw@bureau-een.nl", rol: "performance_marketeer", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    const nieuw = db.gebruiker("nieuw@bureau-een.nl");
    const uit = await beslisAanmelding(db, db, aanmeld(db, nieuw), KADER, NU);
    check("E1 aanmelden met een open uitnodiging: naar het acceptatiescherm, NIET stil aangenomen (review)", "uitkomst" in uit && uit.uitkomst === "uitnodiging_open" && (await db.lidVan(nieuw)).length === 0, JSON.stringify(uit));
    check("E2 GEEN eigen bureau", db.eigenBureaus(nieuw).length === 0 && db.bureaus.length === 1);
    check("E3 en geen domeinvraag, al heeft hij hetzelfde domein als de beheerder", "uitkomst" in uit && uit.uitkomst !== "keuze_domein");
    check("E4 geen naamvraag", "uitkomst" in uit && uit.uitkomst !== "naam_nodig");
    const acc = await accepteerUitnodiging(db, wie(db, nieuw), { id: db.uitnodigingen[0].id }, NU);
    check("E5 één klik Accepteren: lid met de rol van de uitnodiging, de uitnodiging is gebruikt", ok(acc) && db.rolIn(nieuw, bureau) === "performance_marketeer" && db.uitnodigingen[0].geaccepteerdOp !== null && db.eigenBureaus(nieuw).length === 0);
    // "Eigen bureau maken" in plaats van de uitnodiging: de naamvraag, geen lidmaatschap.
    const dbN = new Nep();
    const bn = bureauMetBeheerder(dbN, "Onbekend Bureau", "baas@onbekend.nl");
    await maakUitnodiging(dbN, { agencyId: bn.bureau, email: "slachtoffer@eigenzaak.nl", rol: "it", klanten: [], door: bn.beheerder, bestaandeGebruikerId: null }, NU);
    const sl = dbN.gebruiker("slachtoffer@eigenzaak.nl");
    const eigenKeuze = await beslisAanmelding(dbN, dbN, aanmeld(dbN, sl, { nieuwBureau: true }), KADER, NU);
    check("E5b 'eigen bureau maken' bij een open uitnodiging: de naamvraag, geen lid van het uitnodigende bureau",
      "uitkomst" in eigenKeuze && eigenKeuze.uitkomst === "naam_nodig" && (await dbN.lidVan(sl)).length === 0, JSON.stringify(eigenKeuze));

    // Tegenvoorbeeld: een uitnodiging voor een ander adres koppelt niemand.
    const db2 = new Nep();
    const b2 = bureauMetBeheerder(db2, "Bureau Twee", "baas@twee.nl");
    await maakUitnodiging(db2, { agencyId: b2.bureau, email: "iemand@anders.nl", rol: "it", klanten: [], door: b2.beheerder, bestaandeGebruikerId: null }, NU);
    const los = db2.gebruiker("los@mijnzaak.nl");
    const uit2 = await beslisAanmelding(db2, db2, aanmeld(db2, los), KADER, NU);
    check("E6 tegenvoorbeeld: zonder uitnodiging voor zijn adres geen lidmaatschap", "uitkomst" in uit2 && uit2.uitkomst === "naam_nodig" && (await db2.lidVan(los)).length === 0, JSON.stringify(uit2));
    // Tegenvoorbeeld: een onbevestigd adres neemt niets aan.
    const db3 = new Nep();
    const b3 = bureauMetBeheerder(db3, "Bureau Drie", "baas@drie.nl");
    await maakUitnodiging(db3, { agencyId: b3.bureau, email: "nog@niet.nl", rol: "it", klanten: [], door: b3.beheerder, bestaandeGebruikerId: null }, NU);
    const nog = db3.gebruiker("nog@niet.nl", false);
    const uit3 = await beslisAanmelding(db3, db3, aanmeld(db3, nog), KADER, NU);
    check("E7 tegenvoorbeeld: onbevestigd adres: 403, niets aangenomen", "status" in uit3 && uit3.status === 403 && (await db3.lidVan(nog)).length === 0);
    // Een bestaand account met een open uitnodiging: niet automatisch, wel geteld.
    const db4 = new Nep();
    const eigen = bureauMetBeheerder(db4, "Eigen", "ik@eigen.nl");
    const ander = bureauMetBeheerder(db4, "Ander", "baas@ander.nl");
    await maakUitnodiging(db4, { agencyId: ander.bureau, email: "ik@eigen.nl", rol: "it", klanten: [], door: ander.beheerder, bestaandeGebruikerId: eigen.beheerder }, NU);
    const uit4 = await beslisAanmelding(db4, db4, aanmeld(db4, eigen.beheerder), KADER, NU);
    check("E8 bestaand account: de uitnodiging wordt NIET vanzelf aangenomen (hij accepteert zelf), maar wel gemeld",
      "uitkomst" in uit4 && uit4.uitkomst === "niet_nodig" && "openUitnodigingen" in uit4 && uit4.openUitnodigingen === 1 && (await db4.lidVan(eigen.beheerder)).length === 1, JSON.stringify(uit4));
  }

  // ── F. Aansluitverzoek op e-maildomein ────────────────────────────────────
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Bureauxyz", "eigenaar@bureauxyz.nl");
    const nieuw = db.gebruiker("collega@bureauxyz.nl");
    const uit = await beslisAanmelding(db, db, aanmeld(db, nieuw), KADER, NU);
    check("F1 zelfde zakelijk domein als een beheerder: de vraag 'Hoor je bij Bureauxyz?'", "uitkomst" in uit && uit.uitkomst === "keuze_domein" && "bureau" in uit && uit.bureau === "Bureauxyz", JSON.stringify(uit));
    check("F2 NOOIT automatisch lid", (await db.lidVan(nieuw)).length === 0 && db.rollen.get(nieuw) === undefined);
    check("F3 en geen naamvraag zolang hij niet 'Nee, nieuw bureau' kiest", "uitkomst" in uit && uit.uitkomst !== "naam_nodig");
    const v = await vraagAansluitingAan(db, wie(db, nieuw), NU);
    check("F4 toegang vragen maakt een verzoek bij precies dat bureau", ok(v) && db.verzoeken.length === 1 && db.verzoeken[0].agencyId === bureau);
    check("F5 tot goedkeuring is hij geen lid (ziet niets)", (await db.lidVan(nieuw)).length === 0);
    const wacht = await beslisAanmelding(db, db, aanmeld(db, nieuw), KADER, NU);
    check("F6 daarna: wachten op het bureau, geen naamvraag", "uitkomst" in wacht && wacht.uitkomst === "wacht_op_bureau");
    const viewer = await besluitAansluiting(db, { id: beheerder, magBureau: (a) => a === bureau }, { id: db.verzoeken[0].id, besluit: "goedkeuren", rol: "viewer", klanten: ["k"] }, NU);
    check("F7 tegenvoorbeeld: goedkeuren als meekijker kan niet (meekijkers alleen via een uitnodiging)", viewer.status === 400 && (await db.lidVan(nieuw)).length === 0);
    const alsAdmin = await besluitAansluiting(db, { id: beheerder, magBureau: (a) => a === bureau }, { id: db.verzoeken[0].id, besluit: "goedkeuren", rol: "admin" }, NU);
    check("F8 tegenvoorbeeld: goedkeuren als admin kan niet", alsAdmin.status === 400);
    const vreemd = await besluitAansluiting(db, { id: "x", magBureau: () => false }, { id: db.verzoeken[0].id, besluit: "goedkeuren", rol: "it" }, NU);
    check("F9 tegenvoorbeeld: een beheerder van een ander bureau kan niet beslissen (404)", vreemd.status === 404 && (await db.lidVan(nieuw)).length === 0);
    const goed = await besluitAansluiting(db, { id: beheerder, magBureau: (a) => a === bureau }, { id: db.verzoeken[0].id, besluit: "goedkeuren", rol: "performance_marketeer" }, NU);
    check("F10 goedkeuren met een rol: lid met die rol, via aansluitverzoek, door de beheerder", ok(goed) && db.rolIn(nieuw, bureau) === "performance_marketeer" &&
      db.leden.find((l) => l.user_id === nieuw)?.via === "aansluitverzoek" && db.leden.find((l) => l.user_id === nieuw)?.door === beheerder);
    const nogmaals = await besluitAansluiting(db, { id: beheerder, magBureau: (a) => a === bureau }, { id: db.verzoeken[0].id, besluit: "afwijzen" }, NU);
    check("F11 een besluit is eenmalig", nogmaals.status === 409);
    check("F12 geen eigen bureau", db.eigenBureaus(nieuw).length === 0);

    // Afwijzen.
    const db2 = new Nep();
    const b2 = bureauMetBeheerder(db2, "Bureauxyz", "eigenaar@bureauxyz.nl");
    const aanvrager = db2.gebruiker("vreemde@bureauxyz.nl");
    await vraagAansluitingAan(db2, wie(db2, aanvrager), NU);
    const af = await besluitAansluiting(db2, { id: b2.beheerder, magBureau: (a) => a === b2.bureau }, { id: db2.verzoeken[0].id, besluit: "afwijzen" }, NU);
    check("F13 afwijzen: geen lid", ok(af) && (await db2.lidVan(aanvrager)).length === 0);
    const na = await beslisAanmelding(db2, db2, aanmeld(db2, aanvrager), KADER, NU);
    check("F14 na afwijzen: geen domeinvraag meer voor dat bureau, wel de naamvraag (eigen bureau)", "uitkomst" in na && na.uitkomst === "naam_nodig", JSON.stringify(na));
    check("F15 een tweede verzoek bij hetzelfde bureau kan dan niet", (await vraagAansluitingAan(db2, wie(db2, aanvrager), NU)).status === 404);

    // De daggrens van verzoeken.
    const db3 = new Nep();
    bureauMetBeheerder(db3, "Groot", "baas@groot.nl");
    const g = db3.gebruiker("x@groot.nl");
    for (let i = 0; i < MAX_VERZOEKEN_PER_GEBRUIKER_PER_DAG; i++) {
      db3.verzoeken.push({ id: db3.id(), agencyId: "elders", userId: g, email: "x@groot.nl", domein: "groot.nl", aangevraagdOp: db3.nu, besluit: "ingetrokken", rol: null, beslotenDoor: g });
    }
    check("F16 daggrens: meer dan het maximum per dag: 429", (await vraagAansluitingAan(db3, wie(db3, g), NU)).status === 429);
  }

  // ── G. Wanneer géén domeinvraag ───────────────────────────────────────────
  {
    for (const [naam, adres] of [["gmail", "iemand@gmail.com"], ["hotmail.nl", "iemand@hotmail.nl"], ["outlook.com", "iemand@outlook.com"], ["live.nl", "a@live.nl"],
      ["icloud", "a@icloud.com"], ["yahoo.co.uk", "a@yahoo.co.uk"], ["ziggo", "a@ziggo.nl"], ["kpnmail", "a@kpnmail.nl"]] as const) {
      const db = new Nep();
      bureauMetBeheerder(db, "Bureau Gratis", adres.replace(/^[^@]+/, "baas"));
      const u = db.gebruiker(adres);
      const uit = await beslisAanmelding(db, db, aanmeld(db, u), KADER, NU);
      check(`G1 gratis maildomein (${naam}) telt nooit als bureaudomein: geen vraag`, "uitkomst" in uit && uit.uitkomst === "naam_nodig" && "voorstel" in uit && uit.voorstel === "", JSON.stringify(uit));
    }
    {
      const db = new Nep();
      bureauMetBeheerder(db, "Een", "a@gedeeld.nl");
      bureauMetBeheerder(db, "Twee", "b@gedeeld.nl");
      const u = db.gebruiker("c@gedeeld.nl");
      check("G2 twee bureaus op hetzelfde domein: geen vraag (we kiezen niet)", (await bureauVoorDomein(db, wie(db, u))) === null);
    }
    {
      const db = new Nep();
      const b = db.bureau("Kijkers");
      const kijker = db.gebruiker("kijker@klant.nl");
      db.leden.push({ user_id: kijker, agency_id: b, rol: "viewer", door: null, via: "uitnodiging" });
      const u = db.gebruiker("nieuw@klant.nl");
      check("G3 een domein met alleen een meekijker (geen beheerder): geen vraag", (await bureauVoorDomein(db, wie(db, u))) === null);
    }
    {
      const db = new Nep();
      const b = bureauMetBeheerder(db, "Onbevestigd", "baas@nogniet.nl");
      db.gebruikers.find((g) => g.id === b.beheerder)!.bevestigd = false;
      const u = db.gebruiker("ik@nogniet.nl");
      check("G4 een beheerder met een onbevestigd adres telt niet", (await bureauVoorDomein(db, wie(db, u))) === null);
    }
    {
      const db = new Nep();
      const b = bureauMetBeheerder(db, "Platform", "staf@platform.nl");
      db.platform.add(b.beheerder);
      const u = db.gebruiker("klant@platform.nl");
      check("G5 een platformbeheerder telt niet als beheerder van een bureaudomein", (await bureauVoorDomein(db, wie(db, u))) === null);
    }
    {
      const db = new Nep();
      bureauMetBeheerder(db, "Exact", "baas@exact.nl");
      const sub = db.gebruiker("iemand@mail.exact.nl");
      check("G6 alleen een EXACT gelijk domein (geen subdomein)", (await bureauVoorDomein(db, wie(db, sub))) === null);
    }
    {
      const db = new Nep();
      db.tabellen = false;
      bureauMetBeheerder(db, "Bureauxyz", "baas@bureauxyz.nl");
      const u = db.gebruiker("ik@bureauxyz.nl");
      const uit = await beslisAanmelding(db, db, aanmeld(db, u), KADER, NU);
      check("G7 zonder migratie 139: geen domeinvraag, wel de naamvraag", "uitkomst" in uit && uit.uitkomst === "naam_nodig", JSON.stringify(uit));
    }
  }

  // ── H. De naamvraag: alleen als het logisch is ────────────────────────────
  {
    const db = new Nep();
    const u = db.gebruiker("naam@bureauxyz.nl");
    const uit = await beslisAanmelding(db, db, aanmeld(db, u), KADER, NU);
    check("H1 gewone aanmelding: 'Hoe heet je bureau?', voorgevuld uit het domein", "uitkomst" in uit && uit.uitkomst === "naam_nodig" && "voorstel" in uit && uit.voorstel === "Bureauxyz", JSON.stringify(uit));
    check("H2 nog geen bureau zolang de naam er niet is", db.bureaus.length === 0);
    const klaar = await beslisAanmelding(db, db, aanmeld(db, u, { bureaunaam: "Bureau XYZ", nieuwBureau: true }), KADER, NU);
    check("H3 met de naam: het eigen bureau, met hem als admin", "uitkomst" in klaar && klaar.uitkomst === "aangemaakt" && db.bureaus[0]?.name === "Bureau XYZ" && db.rollen.get(u) === "admin");
    const db2 = new Nep();
    const oud = db2.gebruiker("oud@account.nl");
    const uitOud = await beslisAanmelding(db2, db2, aanmeld(db2, oud, { metaBureaunaam: "Oud Bureau" }), KADER, NU);
    check("H4 een account van vóór deze bouw (naam al in user_metadata): geen vraag, meteen het bureau", "uitkomst" in uitOud && uitOud.uitkomst === "aangemaakt" && db2.bureaus[0]?.name === "Oud Bureau");
    const db3 = new Nep();
    bureauMetBeheerder(db3, "Bureauxyz", "baas@bureauxyz.nl");
    const nee = db3.gebruiker("ik@bureauxyz.nl");
    const uitNee = await beslisAanmelding(db3, db3, aanmeld(db3, nee, { nieuwBureau: true }), KADER, NU);
    check("H5 na 'Nee, nieuw bureau': de naamvraag", "uitkomst" in uitNee && uitNee.uitkomst === "naam_nodig");
    const slecht = await beslisAanmelding(db3, db3, aanmeld(db3, nee, { nieuwBureau: true, bureaunaam: "x" }), KADER, NU);
    check("H6 tegenvoorbeeld: een te korte naam geeft een fout, geen bureau", "status" in slecht && slecht.status === 400 && db3.eigenBureaus(nee).length === 0);
    const dicht = await beslisAanmelding(new Nep(), new Nep(), aanmeld(db, u), { ...KADER, aanmeldenOpen: false }, NU);
    check("H7 tegenvoorbeeld: aanmelden dicht: geen vraag maar de weigering", dicht.status === 403 && !("uitkomst" in dicht), JSON.stringify(dicht));
  }

  // ── I. Meekijker alleen via een uitnodiging ───────────────────────────────
  {
    check("I1 de rollen van een aansluitverzoek bevatten geen meekijker en geen admin", !ROLLEN_VIA_VERZOEK.includes("viewer") && !ROLLEN_VIA_VERZOEK.includes("admin"));
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Klantbureau", "baas@klantbureau.nl");
    db.accounts.push({ client_id: "gads-7", agency_id: bureau });
    await maakUitnodiging(db, { agencyId: bureau, email: "klant@zijnzaak.nl", rol: "viewer", klanten: ["gads-7"], door: beheerder, bestaandeGebruikerId: null }, NU);
    const kijker = db.gebruiker("klant@zijnzaak.nl");
    await beslisAanmelding(db, db, aanmeld(db, kijker), KADER, NU);
    await accepteerUitnodiging(db, wie(db, kijker), { id: db.uitnodigingen[0].id }, NU);
    check("I2 via een uitnodiging wordt iemand wel meekijker, met precies zijn klant", db.rolIn(kijker, bureau) === "viewer" && [...(db.klantenVan.get(kijker) ?? [])].join() === "gads-7");
    const los = db.gebruiker("los@ergens.nl");
    await beslisAanmelding(db, db, aanmeld(db, los, { bureaunaam: "Los", nieuwBureau: true }), KADER, NU);
    check("I3 open aanmelding geeft nooit een meekijker: een eigen bureau als admin", db.rollen.get(los) === "admin");
  }

  // ── J. Daggrens uitnodigingen ─────────────────────────────────────────────
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Druk", "baas@druk.nl");
    for (let i = 0; i < MAX_UITNODIGINGEN_PER_BUREAU_PER_DAG; i++) {
      await maakUitnodiging(db, { agencyId: bureau, email: `p${i}@druk.nl`, rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    }
    const teVeel = await maakUitnodiging(db, { agencyId: bureau, email: "een-te-veel@druk.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    check("J1 daggrens: één uitnodiging te veel per bureau per dag: 429", teVeel.status === 429);
  }

  // ── K. Maildomein ─────────────────────────────────────────────────────────
  check("K1 bureaunaam uit het domein", bureaunaamUitDomein("naam@bureauxyz.nl") === "Bureauxyz");
  check("K2 met streepje en tweede niveau", bureaunaamUitDomein("a@mail.bureau-xyz.co.uk") === "Bureau xyz", bureaunaamUitDomein("a@mail.bureau-xyz.co.uk"));
  check("K3 gratis domein: leeg", bureaunaamUitDomein("a@gmail.com") === "" && bureaunaamUitDomein("a@hotmail.be") === "" && bureaunaamUitDomein("a@kpnmail.nl") === "");
  check("K4 gratis domeinen", ["gmail.com", "hotmail.com", "outlook.com", "live.nl", "icloud.com", "yahoo.com", "yahoo.co.uk", "ziggo.nl", "kpnmail.nl", "gmx.de", "proton.me", "telenet.be"].every(isGratisDomein));
  check("K5 een bedrijfsdomein is geen gratis domein, ook niet met een merknaam erin", !isGratisDomein("bureauxyz.nl") && !isGratisDomein("live-events.nl") && !isGratisDomein("outlookmedia.nl"));
  check("K6 onleesbaar is geen bureaudomein", bureaudomein("geen") === null && bureaudomein("a@") === null && maildomein("@x.nl") === null);

  // ── M. De review van 10 december 2026 ────────────────────────────────────
  {
    // M1 intrekken tussen het lezen van de status en het accepteren: intrekken wint, geen lid.
    class Race extends Nep {
      async uitnodigingOpHash(hash: string) {
        const u = await super.uitnodigingOpHash(hash);
        if (!u) return null;
        const kopie = { ...u };
        await this.trekIn(u.id, "beheerder", this.nu); // net na het lezen ingetrokken
        return kopie;
      }
    }
    const db = new Race();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Race", "baas@race.nl");
    const uit = await maakUitnodiging(db, { agencyId: bureau, email: "r@elders.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    const r = db.gebruiker("r@elders.nl");
    const a = await accepteerUitnodiging(db, wie(db, r), { token: "token" in uit ? uit.token : "" }, NU);
    check("M1 ingetrokken tussen lezen en accepteren: 409 en GEEN lidmaatschap (eerst de markering)", a.status === 409 && (await db.lidVan(r)).length === 0, JSON.stringify(a));
  }
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Degradatie", "baas@degradatie.nl");
    const uit = await maakUitnodiging(db, { agencyId: bureau, email: "d@elders.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    db.rollen.set(beheerder, "viewer"); // de uitnodiger is intussen geen beheerder meer
    const d = db.gebruiker("d@elders.nl");
    const a = await accepteerUitnodiging(db, wie(db, d), { token: "token" in uit ? uit.token : "" }, NU);
    check("M2 de uitnodiger beheert het bureau niet meer: 409, geen lid, uitnodiging niet verbruikt", a.status === 409 && (await db.lidVan(d)).length === 0 && db.uitnodigingen[0].geaccepteerdOp === null, JSON.stringify(a));
  }
  {
    class Stuk extends Nep { async voegLidToe(): Promise<void> { throw new Error("database weg"); } }
    const db = new Stuk();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Stuk", "baas@stuk.nl");
    const uit = await maakUitnodiging(db, { agencyId: bureau, email: "s@elders.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    const st = db.gebruiker("s@elders.nl");
    let gegooid = false;
    try { await accepteerUitnodiging(db, wie(db, st), { token: "token" in uit ? uit.token : "" }, NU); } catch { gegooid = true; }
    check("M3 lidmaatschap mislukt na de markering: de markering gaat terug, de link blijft bruikbaar", gegooid && db.uitnodigingen[0].geaccepteerdOp === null);
  }
  {
    const db = new Nep();
    const r = await trekUitnodigingIn(db, "geen-uuid", { id: "x", magBureau: () => true }, NU);
    check("M4 intrekken met een id dat geen uuid is: 404, geen databasefout", r.status === 404);
  }
  {
    class Gelijktijdig extends Nep { async onbeslisteUitnodigingenVoor() { return []; } } // de andere insert was er net na het lezen
    const db = new Gelijktijdig();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Tegelijk", "baas@tegelijk.nl");
    await maakUitnodiging(db, { agencyId: bureau, email: "t@elders.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    const tweede = await maakUitnodiging(db, { agencyId: bureau, email: "t@elders.nl", rol: "it", klanten: [], door: beheerder, bestaandeGebruikerId: null }, NU);
    check("M5 twee gelijktijdige uitnodigingen voor hetzelfde adres: de tweede een 409, geen 500", tweede.status === 409, JSON.stringify(tweede));
  }
  {
    const db = new Nep();
    const eigen = db.gebruiker("start@nieuwbureau.nl");
    await beslisAanmelding(db, db, aanmeld(db, eigen, { bureaunaam: "Nieuw Bureau", nieuwBureau: true }), KADER, NU);
    const bureau = db.eigenBureaus(eigen)[0].id;
    for (let i = 0; i < MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG; i++) {
      await maakUitnodiging(db, { agencyId: bureau, email: `c${i}@nieuwbureau.nl`, rol: "it", klanten: [], door: eigen, bestaandeGebruikerId: null }, NU);
    }
    const teVeel = await maakUitnodiging(db, { agencyId: bureau, email: "nog-een@elders.nl", rol: "it", klanten: [], door: eigen, bestaandeGebruikerId: null }, NU);
    check("M6 een zelf aangemeld bureau (niet vrijgegeven) nodigt hoogstens 10 per dag uit (besluit eigenaar 11 december 2026)", MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG === 10 && teVeel.status === 429);
    db.bureaus.find((b) => b.id === bureau)!.licentie = "growth";
    const vrij = await maakUitnodiging(db, { agencyId: bureau, email: "nog-een@elders.nl", rol: "it", klanten: [], door: eigen, bestaandeGebruikerId: null }, NU);
    check("M6b na vrijgave (licentie omgezet) de gewone grens", vrij.status === 200);
  }
  {
    const db = new Nep();
    const { bureau, beheerder } = bureauMetBeheerder(db, "Klantgrens", "baas@klantgrens.nl");
    db.accounts.push({ client_id: "k-eigen", agency_id: bureau }, { client_id: "k-vreemd", agency_id: "ander" });
    const a = db.gebruiker("a@klantgrens.nl");
    await vraagAansluitingAan(db, wie(db, a), NU);
    const vreemd = await besluitAansluiting(db, { id: beheerder, magBureau: (x) => x === bureau }, { id: db.verzoeken[0].id, besluit: "goedkeuren", rol: "beurs_manager", klanten: ["k-vreemd"] }, NU);
    check("M7 goedkeuren met alleen klanten van een ander bureau (rol per klant): 400, verzoek blijft open", vreemd.status === 400 && db.verzoeken[0].besluit === null && (await db.lidVan(a)).length === 0);
    const goed = await besluitAansluiting(db, { id: beheerder, magBureau: (x) => x === bureau }, { id: db.verzoeken[0].id, besluit: "goedkeuren", rol: "beurs_manager", klanten: ["k-eigen", "k-vreemd"] }, NU);
    check("M7b met een klant van het bureau: lid, alleen die klant", ok(goed) && [...(db.klantenVan.get(a) ?? [])].join() === "k-eigen");
  }
  check("M8 meer gratis en instellingsdomeinen", ["posteo.de", "mailbox.org", "duck.com", "btinternet.com", "comcast.net", "seznam.cz", "wp.pl", "ox.ac.uk", "mit.edu", "usp.edu.br", "student.uva.nl"].every(isGratisDomein) && !isGratisDomein("bureauxyz.nl") && !isGratisDomein("academy.nl"));

  // B1: zichzelf in een ander bureau hogere rechten geven.
  {
    const A = "bureau-a", B = "bureau-b";
    const ik: Beheerder = { id: "u", isPlatform: false, agencyIds: [A] }; // A actief
    const aanval = planRolwijziging(ik, { rol: "admin" }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: A, rol: null }, { agencyId: B, rol: "viewer" }], metRolPerBureau: true, globaleRol: "admin",
    });
    check("M9 B1 tegenvoorbeeld: admin in A, meekijker in B, zichzelf admin maken met A actief: 403", aanval.fout?.status === 403, JSON.stringify(aanval));
    const zonderGlobaal = planRolwijziging(ik, { rol: "it", rolBureau: B }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: A, rol: "admin" }, { agencyId: B, rol: "viewer" }], metRolPerBureau: true, globaleRol: "viewer",
    });
    check("M9b B1 ook zonder globale admin: zichzelf in B IT maken: 403", zonderGlobaal.fout?.status === 403);
    check("M9c doelHeelBinnenEigenBureaus kent geen uitzondering voor jezelf", !doelHeelBinnenEigenBureaus(ik, { isPlatform: false, agencyIds: [A, B] }) && doelHeelBinnenEigenBureaus(ik, { isPlatform: false, agencyIds: [A] }));
    const eigenRol = planRolwijziging(ik, { rol: "admin", rolBureau: A }, {
      doel: { isPlatform: false, agencyIds: [A] }, leden: [{ agencyId: A, rol: "admin" }], metRolPerBureau: true, globaleRol: "admin",
    });
    check("M9d wie alleen in A zit, mag zijn eigen rol in A gewoon houden", eigenRol.fout === null);
    const promotie = planRolwijziging(ik, { rol: "admin", rolBureau: A }, {
      doel: { isPlatform: false, agencyIds: [A] }, leden: [{ agencyId: A, rol: "viewer" }], metRolPerBureau: true, globaleRol: "admin",
    });
    check("M9e admin toekennen kijkt naar de rol IN het bureau, niet naar user_roles", promotie.fout?.status === 403);
  }
  // B2: een rolwijziging bewaart het lidmaatschap en zijn vastlegging.
  {
    const A = "bureau-a", B = "bureau-b";
    const beheerder: Beheerder = { id: "baas", isPlatform: false, agencyIds: [A] };
    const plan = planRolwijziging(beheerder, { rol: "it", rolBureau: A }, {
      doel: { isPlatform: false, agencyIds: [A] }, leden: [{ agencyId: A, rol: "performance_marketeer" }], metRolPerBureau: true, globaleRol: "performance_marketeer",
    });
    check("M10 B2 een rolwijziging raakt het lidmaatschap niet (geen verwijderen en opnieuw neerzetten): uitgenodigd_door, via en created_at blijven",
      plan.fout === null && plan.bureau.soort === "niets" && plan.lidRolIn === A && plan.globaal, JSON.stringify(plan));
    const platform: Beheerder = { id: "p", isPlatform: true, agencyIds: [A] };
    const meer = planRolwijziging(platform, { rol: "it", rolBureau: B }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: A, rol: "admin" }, { agencyId: B, rol: "viewer" }], metRolPerBureau: true, globaleRol: "admin",
    });
    check("M10b meer bureaus: de rol alleen in het rolbureau, user_roles blijft, niets weg", meer.fout === null && meer.lidRolIn === B && !meer.globaal && meer.bureau.soort === "niets");
    const kiezer = planRolwijziging(platform, { rol: "viewer", agencyId: "bureau-c" }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: A, rol: null }, { agencyId: B, rol: "viewer" }], metRolPerBureau: true, globaleRol: "viewer",
    });
    check("M10c de bureau-kiezer bij meer bureaus voegt toe en haalt niets weg", kiezer.fout === null && kiezer.bureau.soort === "toevoegen");
    const verplaats = planRolwijziging(platform, { rol: "viewer", agencyId: B }, {
      doel: { isPlatform: false, agencyIds: [A] }, leden: [{ agencyId: A, rol: null }], metRolPerBureau: true, globaleRol: "viewer",
    });
    check("M10d alleen het platform verplaatst iemand met precies één bureau", verplaats.fout === null && verplaats.bureau.soort === "verplaatsen");
    const zonderRol = planRolwijziging(platform, { rol: "it" }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: "x", rol: null }, { agencyId: "y", rol: null }], metRolPerBureau: true, globaleRol: "viewer",
    });
    check("M10e meer bureaus zonder rolbureau en geen gedeeld actief bureau: 400 (niet raden)", zonderRol.fout?.status === 400);
    check("M11 laatste admin telt de rol per bureau", bureausZonderAndereAdmin("u", [A], [{ user_id: "u", agency_id: A, rol: "admin" }, { user_id: "v", agency_id: A, rol: "viewer" }], new Set(["v"])).join() === A &&
      bureausZonderAndereAdmin("u", [A], [{ user_id: "u", agency_id: A }, { user_id: "v", agency_id: A, rol: "admin" }], new Set()).length === 0);
    check("M12 beheerBureaus: alleen de bureaus waar hij beheerder is", beheerBureaus({ id: "u", isPlatform: false, agencyIds: [A], lidmaatschappen: [{ agencyId: A, rol: "admin" }, { agencyId: B, rol: "admin" }, { agencyId: "c", rol: "viewer" }] }).join() === `${A},${B}`);
  }
  {
    const usersRuw = lees("app/api/admin/users/route.ts");
    const usersCode = zonderCommentaar(usersRuw);
    const patch = usersCode.slice(usersCode.indexOf("export async function PATCH"), usersCode.indexOf("export async function DELETE"));
    check("M13 PATCH: planRolwijziging en doelHeelBinnenEigenBureaus, en de rol per bureau alleen in één bureau",
      patch.includes("planRolwijziging(") && patch.includes("doelHeelBinnenEigenBureaus(") && /update\(\{ rol: role \}\)\.eq\("user_id", userId\)\.eq\("agency_id", plan\.lidRolIn\)/.test(patch) && !patch.includes("gebruikerInEigenBureau("));
    check("M13b nergens meer alle lidmaatschappen van iemand in één keer weg", !/from\("user_agencies"\)\.delete\(\)\.eq\("user_id", userId\);/.test(usersCode));
    const get = usersCode.slice(usersCode.indexOf("export async function GET"), usersCode.indexOf("async function replaceClients"));
    check("M14 GET: klanten en bureaus van een collega alleen binnen de eigen bureaus", /canAccessClient\(auth\.scope, c\)/.test(get) && /magBureau\(auth, a\)/.test(get));
    const admPagina = zonderCommentaar(lees("app/(app)/admin/page.tsx"));
    check("M15 Beheer stuurt het bureau alleen vanuit de bureau-kiezer mee", admPagina.includes("{ agencyId: e.target.value }") && (admPagina.match(/\{ rolBureau: user\.rolBureau \}/g) ?? []).length === 2);
    const migratie = lees("scripts/migrations/139_uitnodigingen_en_aansluiten.sql");
    check("M16 migratie: domeinvergelijking in de database, alleen voor de service-rol",
      /create or replace function app_bureaus_op_beheerdersdomein/.test(migratie) && /revoke all on function app_bureaus_op_beheerdersdomein\(text\) from public, anon, authenticated/.test(migratie) && /email_confirmed_at is not null/.test(migratie));
    check("M17 migratie: user_clients_read alleen klanten van een bureau waar je admin bent", /client_id in \(select a\.client_id from accounts a where a\.agency_id in \(select app_bureaus_beheer\(\)\)\)/.test(migratie));
    const aans = zonderCommentaar(lees("app/api/aanmelden/aansluiten/route.ts"));
    check("M18 toegang vragen alleen met een zelf aangemaakt account (isZelfAangemeld, niet alleen user_metadata) en de voorwaarden van nu",
      aans.includes("!isZelfAangemeld(c.user)") && !aans.includes("meta.zelf_aangemeld") && aans.includes("VOORWAARDEN.versie"));
    const lidCode = zonderCommentaar(lees("lib/tenancy/lidmaatschap.ts"));
    const domeinDeel = lidCode.slice(lidCode.indexOf("async bureausMetBeheerderOpDomein("), lidCode.indexOf("async openVerzoekVan("));
    check("M19 geen lijst van accounts meer voor de domeinvraag", !/listUsers|getUserById/.test(domeinDeel) && !lidCode.includes("listUsers") && domeinDeel.includes('rpc("app_bureaus_op_beheerdersdomein"'));
    const bureauRoute = zonderCommentaar(lees("app/api/aanmelden/bureau/route.ts"));
    check("M20 'Nee, nieuw bureau' wordt onthouden in app_metadata (niet door de gebruiker te zetten)", bureauRoute.includes("nieuw_bureau_gekozen") && bureauRoute.includes("app_metadata"));
    const uitPagina = zonderCommentaar(lees("app/(marketing)/auth/uitnodiging/page.tsx"));
    check("M21 de uitnodigingspagina zonder sessie stuurt niet naar 'Account aanmaken'", !uitPagina.includes("aanmelden=1") && uitPagina.includes("Wachtwoord vergeten"));
  }

  // ── N. De tweede controle van 10 december 2026 ────────────────────────────
  {
    // N1-N7 (BELANGRIJK 1): een zelf aangemeld bureau dat niet is vrijgegeven, haalt geen bestaand account binnen.
    const db = new Nep();
    const aanvaller = db.gebruiker("baas@nep-ondersteuning.nl", true, "2026-12-09T00:00:00.000Z");
    const nep = db.id();
    db.bureaus.push({ id: nep, slug: aanmeldSlug(aanvaller), name: "Ctrl PPC Ondersteuning", created_at: db.nu, licentie: "basis" });
    db.leden.push({ user_id: aanvaller, agency_id: nep, rol: null, door: null, via: null });
    db.rollen.set(aanvaller, "admin");
    const echt = bureauMetBeheerder(db, "Echt Bureau", "slachtoffer@bureau.nl");
    db.gebruikers.find((g) => g.id === echt.beheerder)!.aangemaakt = "2026-03-01T00:00:00.000Z";
    const uit = await maakUitnodiging(db, { agencyId: nep, email: "slachtoffer@bureau.nl", rol: "it", klanten: [], door: aanvaller, bestaandeGebruikerId: echt.beheerder }, NU);
    check("N1 het uitnodigen zelf verandert niet (geen verschil tussen nieuw en bestaand adres voor het bureau)", "token" in uit, JSON.stringify(uit));
    const open = await openUitnodigingenVoor(db, wie(db, echt.beheerder), NU);
    check("N2 een bestaand account krijgt de uitnodiging van een niet vrijgegeven aanmeldbureau niet voorgelegd", open.length === 0, JSON.stringify(open));
    const naLogin = await beslisAanmelding(db, db, aanmeld(db, echt.beheerder), KADER, NU);
    check("N3 en ook na het inloggen telt hij niet als open uitnodiging", "uitkomst" in naLogin && naLogin.uitkomst === "niet_nodig" && "openUitnodigingen" in naLogin && naLogin.openUitnodigingen === 0, JSON.stringify(naLogin));
    const met = await accepteerUitnodiging(db, wie(db, echt.beheerder), { token: "token" in uit ? uit.token : "" }, NU);
    check("N4 accepteren met de link: 403, geen lid, de uitnodiging blijft onaangeroerd",
      met.status === 403 && (await db.lidVan(echt.beheerder)).join() === echt.bureau && db.uitnodigingen[0].geaccepteerdOp === null, JSON.stringify(met));
    const zonderDatum = await accepteerUitnodiging(db, { ...wie(db, echt.beheerder), accountSinds: null }, { id: db.uitnodigingen[0].id }, NU);
    check("N5 zonder created_at telt het account als bestaand (dicht)", zonderDatum.status === 403);
    // Een vers account dat de uitnodigingsmail maakte: wel (een nieuw bureau moet zijn collega's kunnen uitnodigen).
    await maakUitnodiging(db, { agencyId: nep, email: "collega@nep-ondersteuning.nl", rol: "it", klanten: [], door: aanvaller, bestaandeGebruikerId: null }, NU);
    const vers = db.gebruiker("collega@nep-ondersteuning.nl", true, new Date(NU.getTime() + 1500).toISOString());
    const versOk = await accepteerUitnodiging(db, wie(db, vers), { id: db.uitnodigingen[1].id }, NU);
    check("N6 een account dat pas met de uitnodiging ontstond, kan wel accepteren", ok(versOk), JSON.stringify(versOk));
    check("N6b de klokmarge is klein", ACCOUNT_KLOK_MARGE_MS <= 10_000 && !accountBestondAl("2026-12-10T08:59:58.000Z", NU.toISOString()) &&
      accountBestondAl("2026-12-10T08:00:00.000Z", NU.toISOString()) && accountBestondAl(undefined, NU.toISOString()));
    db.bureaus.find((b) => b.id === nep)!.licentie = "growth";
    const vrij = await accepteerUitnodiging(db, wie(db, echt.beheerder), { id: db.uitnodigingen[0].id }, NU);
    check("N7 na vrijgave door het platform (licentie omgezet) de gewone regel", ok(vrij) && (await db.lidVan(echt.beheerder)).includes(nep));
    check("N8 wie al een bureau had, hoort dat terug (het actieve bureau blijft het zijne)", ok(vrij) && "andereBureaus" in vrij && vrij.andereBureaus === true &&
      ok(versOk) && "andereBureaus" in versOk && versOk.andereBureaus === false);

    const accRouteN = zonderCommentaar(lees("app/api/uitnodiging/route.ts"));
    check("N9 accepteren zet het actieve bureau niet om (geen cookie in de route)", !/Set-Cookie|actiefBureauCookieOpties/.test(accRouteN));
    check("N10 de lijst noemt wie uitnodigde (adres) en geeft created_at mee", accRouteN.includes("uitgenodigdDoor:") && accRouteN.includes("db.emailVan(") && (accRouteN.match(/accountSinds: user\.created_at/g) ?? []).length === 2);
    const pagN = zonderCommentaar(lees("app/(marketing)/auth/uitnodiging/page.tsx"));
    check("N11 het acceptatiescherm toont de uitnodiger en een waarschuwing, ook bij de link", pagN.includes("data-uitnodiger") && pagN.includes("data-uitnodiging-waarschuwing") &&
      pagN.includes('"x-uitnodiging-token"') && (pagN.match(/<Herkomst u=/g) ?? []).length === 2);

    // N12-N14 (BELANGRIJK 2): de herkomst niet alleen uit user_metadata.
    check("N12 isZelfAangemeld: de vlag uit de aanmelding en geen invited_at", isZelfAangemeld({ user_metadata: { zelf_aangemeld: true } }) &&
      !isZelfAangemeld({ user_metadata: { zelf_aangemeld: true }, invited_at: "2026-12-01T00:00:00Z" }) && !isZelfAangemeld({ user_metadata: {} }) && !isZelfAangemeld({}));
    const routesN = ["app/api/aanmelden/aansluiten/route.ts", "app/api/aanmelden/bureau/route.ts", "app/api/uitnodiging/route.ts"].map((f) => zonderCommentaar(lees(f)));
    check("N13 geen route leest zelf_aangemeld nog rechtstreeks uit user_metadata", routesN.every((c) => c.includes("isZelfAangemeld(") && !c.includes("zelf_aangemeld")));
    const uitgenodigd = db.gebruiker("ooit-uitgenodigd@zaak.nl");
    const omzeil = await beslisAanmelding(db, db, aanmeld(db, uitgenodigd, { zelfAangemeld: isZelfAangemeld({ user_metadata: { zelf_aangemeld: true, voorwaarden_versie: "1.0" }, invited_at: NU.toISOString() }) }), KADER, NU);
    check("N14 een uitgenodigd account dat zichzelf 'zelf aangemeld' noemt, krijgt geen eigen bureau", "status" in omzeil && omzeil.status === 403 && db.eigenBureaus(uitgenodigd).length === 0, JSON.stringify(omzeil));
  }
  {
    // N15-N17 (KLEIN 1): user_roles blijft niet op admin staan voor wie nergens meer admin is; deactiveren kijkt per bureau.
    const platform: Beheerder = { id: "p", isPlatform: true, agencyIds: [] };
    const A = "00000000-0000-4000-8000-00000000000a";
    const B = "00000000-0000-4000-8000-00000000000b";
    const weg = planRolwijziging(platform, { rol: "it", rolBureau: B }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: A, rol: "it" }, { agencyId: B, rol: "admin" }], metRolPerBureau: true, globaleRol: "admin",
    });
    check("N15 admin in user_roles, na de wijziging in geen bureau admin: user_roles krijgt de nieuwe rol",
      weg.fout === null && weg.globaal && weg.lidRolIn === B && weg.globaalWeg, JSON.stringify(weg));
    const blijft = planRolwijziging(platform, { rol: "it", rolBureau: B }, {
      doel: { isPlatform: false, agencyIds: [A, B] }, leden: [{ agencyId: A, rol: null }, { agencyId: B, rol: "admin" }], metRolPerBureau: true, globaleRol: "admin",
    });
    check("N16 tegenvoorbeeld: een lidmaatschap zonder eigen rol volgt user_roles (admin): user_roles blijft",
      blijft.fout === null && !blijft.globaal && !blijft.globaalWeg, JSON.stringify(blijft));
    check("N17 bureausWaarAdmin: de rol per bureau, leeg = user_roles", bureausWaarAdmin([{ agency_id: A, rol: "admin" }, { agency_id: B, rol: "viewer" }], "viewer").join() === A &&
      bureausWaarAdmin([{ agency_id: A }, { agency_id: B, rol: "it" }], "admin").join() === A && bureausWaarAdmin([{ agency_id: A }], "viewer").length === 0);
    const usersN = zonderCommentaar(lees("app/api/admin/users/route.ts"));
    const del = usersN.slice(usersN.indexOf("export async function DELETE"));
    check("N18 deactiveren: de laatste-admin-toets ook voor wie alleen in een bureau admin is", del.includes("bureausWaarAdmin(") && /laatsteAdminFout\(admin, auth, userId, adminIn,/.test(del));
    // KLEIN 2: gedeactiveerde beheerders tellen niet voor de domeinvraag (de SQL-proef scripts/proef-139 toetst het echt).
    const mig = lees("scripts/migrations/139_uitnodigingen_en_aansluiten.sql");
    check("N19 migratie: gebande en verwijderde beheerders tellen niet voor het domein", /u\.banned_until is null or u\.banned_until <= now\(\)/.test(mig) && /u\.deleted_at is null/.test(mig));
    // KLEIN 3: een adres dat de check van de database niet doorkomt, is hier al ongeldig (400, geen 500).
    check("N20 normaliseerEmail volgt de check van bureau_uitnodigingen.email", normaliseerEmail('"a@b"@x.nl') === null && normaliseerEmail("a@x_y.nl") === null &&
      normaliseerEmail(" Jan.de-Vries+bureau@Voorbeeld.NL ") === "jan.de-vries+bureau@voorbeeld.nl");
    // KLEIN 4: het token lekt niet via Referer; de cookie is Secure op https.
    check("N21 /auth/uitnodiging zet referrer no-referrer", /referrer: "no-referrer"/.test(lees("app/(marketing)/auth/uitnodiging/layout.tsx")));
    check("N22 de cookie van het actieve bureau is Secure op https, niet lokaal op http", /; Secure$/.test(actiefBureauCookieOpties(A, true)) && !/Secure/.test(actiefBureauCookieOpties(A, false)) &&
      zonderCommentaar(lees("app/api/bureau/actief/route.ts")).includes('protocol === "https:"'));
  }

  // ── L. De bedrading ───────────────────────────────────────────────────────
  check("L1 de paden zonder rol, exact", JSON.stringify(SESSIE_ZONDER_ROL_API) === JSON.stringify(["/api/aanmelden/bureau", "/api/aanmelden/aansluiten", "/api/uitnodiging", "/api/bureau/actief"]) &&
    !alleenSessieNodig("/api/uitnodiging/x") && !alleenSessieNodig("/api/admin/uitnodigingen") && !alleenSessieNodig("/api/bureau"));
  const accRoute = zonderCommentaar(lees("app/api/uitnodiging/route.ts"));
  check("L2 accepteren leest adres en bevestiging uit de sessie, nooit uit de body",
    accRoute.includes("getSessieGebruiker()") && accRoute.includes("email_confirmed_at") && !/body\??\.email/.test(accRoute));
  const aansRoute = zonderCommentaar(lees("app/api/aanmelden/aansluiten/route.ts"));
  check("L3 toegang vragen: het bureau komt niet uit de body (POST leest geen verzoek)", /export async function POST\(\)/.test(aansRoute) && !/request\.json/.test(aansRoute) && aansRoute.includes("vraagAansluitingAan("));
  const users = zonderCommentaar(lees("app/api/admin/users/route.ts"));
  const usersRuw = lees("app/api/admin/users/route.ts");
  const linkDeel = zonderCommentaar(usersRuw.slice(usersRuw.indexOf("if (metLink)"), usersRuw.indexOf("// ── Het oude pad")));
  check("L4a het pad met de link staat vóór het oude pad", usersRuw.indexOf("if (metLink)") > 0 && usersRuw.indexOf("// ── Het oude pad") > usersRuw.indexOf("if (metLink)") && users.includes("if (metLink)"));
  check("L4 /api/admin/users maakt met 139 een uitnodiging en zet GEEN rol of bureau vooraf",
    linkDeel.includes("maakUitnodiging(") && !linkDeel.includes("user_roles") && !linkDeel.includes("setAgency(") && !linkDeel.includes("ensureAgencyLink("));
  check("L5 en weigert een bestaand account van buiten het bureau niet meer in dat pad", !linkDeel.includes("gebruikerInEigenBureau("));
  check("L6 het antwoord is voor een nieuw en een bestaand adres gelijk (geen enumeratie)", /return Response\.json\(\{ ok: true, link, verlooptOp: uit\.verlooptOp \}\)/.test(linkDeel) &&
    (linkDeel.match(/return Response\.json\(\{ ok: true/g) ?? []).length === 1);
  const besluitRoute = zonderCommentaar(lees("app/api/admin/aansluitverzoeken/route.ts"));
  check("L7 beslissen achter user:manage en het eigen bureau", besluitRoute.includes('requireCapability("user:manage")') && besluitRoute.includes("magBureau("));
  const intrek = zonderCommentaar(lees("app/api/admin/uitnodigingen/route.ts"));
  check("L8 intrekken achter user:manage en het eigen bureau; het token gaat nooit naar buiten", intrek.includes('requireCapability("user:manage")') && intrek.includes("magBureau(") && !/token/i.test(intrek));
  const wissel = zonderCommentaar(lees("app/api/bureau/actief/route.ts"));
  check("L9 de bureauwissel alleen naar een eigen bureau", wissel.includes("lidmaatschappen.some(") && wissel.includes("403"));
  const migratie = lees("scripts/migrations/139_uitnodigingen_en_aansluiten.sql");
  check("L10 migratie 139: GEDRAAID, RLS aan, geen rechten voor anon en authenticated, token alleen als hash",
    /STATUS: GEDRAAID op 11 december 2026/.test(migratie) &&
    /alter table bureau_uitnodigingen enable row level security/.test(migratie) && /alter table bureau_aansluitverzoeken enable row level security/.test(migratie) &&
    /revoke all on table bureau_uitnodigingen from anon, authenticated/.test(migratie) && /revoke all on table bureau_aansluitverzoeken from anon, authenticated/.test(migratie) &&
    /token_hash text not null unique/.test(migratie) && !/\btoken text\b/.test(migratie));
  check("L11 migratie 139: de RLS-functies toetsen de rol per lidmaatschap", /coalesce\(ua\.rol, app_role\(\)\)/.test(migratie) && /app_bureaus_heel\(\)/.test(migratie) && /TERUGDRAAIEN/.test(migratie));
  const loginCode = zonderCommentaar(lees("app/(marketing)/login/login-formulier.tsx"));
  check("L12 het aanmeldformulier vraagt geen bureaunaam meer", !loginCode.includes("bureau_naam") && !/htmlFor="bureau"/.test(loginCode) && loginCode.includes("zelf_aangemeld: true"));
  const welkom = zonderCommentaar(lees("app/(marketing)/auth/welkom/page.tsx"));
  check("L13 /auth/welkom stelt de domeinvraag en de naamvraag", welkom.includes("Hoor je bij") && welkom.includes("Nee, nieuw bureau") && welkom.includes("Hoe heet je bureau?"));
  for (const taal of ["docs/juridisch/privacy-statement.md", "docs/juridisch/privacy-statement.en.md"]) {
    const p = lees(taal);
    check(`L14 de privacyverklaring noemt uitnodigingen en aansluitverzoeken (${taal})`, /uitnodiging|invitation/i.test(p) && /aansluitverzoek|request to join/i.test(p));
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

/** De Supabase-client die bepaalScope leest, op de stand van de nep. */
function nepScopeDb(db: Nep, userId: string) {
  return {
    from: (tabel: string) => ({
      select: () => {
        const rijen = (waarden?: string[]): unknown[] => {
          if (tabel === "user_agencies") return db.leden.filter((l) => l.user_id === userId).map((l, i) => ({ agency_id: l.agency_id, created_at: `2026-0${i + 1}-01T00:00:00Z`, rol: l.rol }));
          if (tabel === "user_clients") return [...(db.klantenVan.get(userId) ?? [])].map((c) => ({ client_id: c }));
          if (tabel === "accounts") return db.accounts.filter((a) => (waarden ?? []).includes(a.agency_id)).map((a) => ({ client_id: a.client_id }));
          return [];
        };
        const bouw = (waarden?: string[]) => ({
          maybeSingle: async () => {
            if (tabel === "user_roles") return { data: db.rollen.has(userId) ? { role: db.rollen.get(userId) } : null };
            if (tabel === "platform_beheerders") return { data: db.platform.has(userId) ? { user_id: userId } : null };
            return { data: null };
          },
          then: (op: (v: { data: unknown[] | null }) => unknown) => Promise.resolve(op({ data: rijen(waarden) })),
        });
        return { eq: () => bouw(), in: (_k: string, w: string[]) => bouw(w) };
      },
    }),
  };
}

main().catch((e) => { console.error(e); process.exit(1); });
