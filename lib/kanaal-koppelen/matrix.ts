// ============================================================================
// HET SCHERM KOPPELINGEN: klanten x kanalen, per vakje gekoppeld (met bewijs), voorstel (bevestigen) of open.
// ============================================================================
//
// Puur deel: bouwMatrix (wat het scherm toont) en de keuze van de paren die een actie mag raken. Serverdeel:
// leesMatrix, bevestig, koppelHandmatig, wijsVoorstelAf, ongedaan, vernieuwCatalogus en voerAutomatischUit. Het
// bureau komt ALTIJD van de aanroeper (de sessie in de route), nooit uit het verzoek; elke schrijfactie rekent de
// toewijzing opnieuw uit en raakt alleen een paar dat NU een voorstel is (een oud of verzonnen paar uit de browser
// koppelt niets). De database houdt daarnaast zelf de grenzen vast (migratie 137: uniek, trigger, functies).

import type { SupabaseClient } from "@supabase/supabase-js";
import { klantenlijstVoor } from "@/lib/tenancy/klanten";
import { ALL_CLIENTS, can, zietHeleBureau, type ClientScope, type Role } from "@/lib/auth/roles";
import { leesKoppelingen, leesBureauToken, type Provider } from "@/lib/tenancy/koppelingen";
import {
  kanaalGeheimBruikbaar, linkedinCredentialsVoorBureau, metaCredentialsVoorBureau, microsoftCredentialsVoorBureau,
} from "@/lib/tenancy/kanaal-credentials";
import { linkedinAccessToken, microsoftAccessToken } from "@/lib/sync/kanaal-runs";
import { isBruikbaarAccount, linkedinCatalogus, metaCatalogus, microsoftCatalogus, type CatalogusUitkomst, type Haal, type SignaalVoorrang } from "./catalogus";
import { automatischKoppelenAan } from "./schakelaar";
import {
  accountSleutel, klantSleutel, paarSleutel, PLATFORMS, scoorPaar, toewijzen,
  type Bewijs, type KlantSignalen, type Platform, type Toewijzing,
} from "./matcher";
import {
  leesCatalogus, leesGrootboek, leesKlantSignalen, leesKoppelRijen, maakOngedaan, migratieAanwezig, naarAccountSignalen,
  vastleggen, vervangCatalogus, wijsAf, type CatalogusRegel, type GrootboekRij, type KoppelRij, type VastlegReden,
} from "./opslag";

export const PLATFORM_PROVIDER: Record<Platform, Provider> = { meta: "meta", linkedin: "linkedin", microsoft: "microsoft_ads" };
export const PLATFORM_LABEL: Record<Platform, string> = { meta: "Meta", linkedin: "LinkedIn", microsoft: "Microsoft Advertising" };
/** Hoogstens zoveel automatische koppelingen per ronde: een rem als de matcher ooit verkeerd afgesteld raakt. */
export const MAX_AUTOMATISCH_PER_RONDE = 100;

export type CelToestand = "gekoppeld" | "voorstel" | "open";

export interface MatrixCel {
  platform: Platform;
  toestand: CelToestand;
  accountId: string | null;
  accountNaam: string | null;
  kans: number | null;
  bewijs: Bewijs[];
  /** gekoppeld: hoe (automatisch, voorstel, handmatig), of "buiten" als hij buiten dit scherm gelegd is. */
  bron: "automatisch" | "voorstel" | "handmatig" | "buiten" | null;
  /** gekoppeld via dit scherm: de grootboekrij, voor "ongedaan maken". */
  koppelingId: string | null;
  gemaaktAt: string | null;
  /** voorstel: de matcher zou dit automatisch koppelen (alle regels kloppen). */
  zeker: boolean;
  nietAutomatisch: string[];
  alternatieven: { accountId: string; accountNaam: string | null; kans: number }[];
  /** Afgewezen voorstellen voor dit vakje: met "Terugzetten" (ongedaan) komt het voorstel terug. */
  afgewezen: { koppelingId: string; accountId: string; accountNaam: string | null }[];
  /** Alleen voor het platform: de laatste domeincontrole. Gebruikers zien hem niet. */
  controle?: { at: string | null; afwijking: string[] | null };
  /**
   * Grootboek en koppeltabel lopen uit de pas (de koppeling is buiten dit scherm uitgezet of op een ander account gezet,
   * via de oude weg van vóór de blokkade): wat er mis is, in één zin. null als ze kloppen.
   */
  uitDePas: string | null;
}

export interface MatrixRij {
  clientId: string;
  naam: string;
  cellen: Record<Platform, MatrixCel>;
}

export interface KiesbaarAccount {
  platform: Platform;
  accountId: string;
  naam: string | null;
  valuta: string | null;
  status: string | null;
}

export interface MatrixInvoer {
  klanten: readonly KlantSignalen[];
  catalogus: readonly CatalogusRegel[];
  grootboek: readonly GrootboekRij[];
  koppelRijen: readonly KoppelRij[];
  /** Platforms waarvoor het bureau een bruikbare koppeling heeft. */
  kanalen: ReadonlySet<Platform>;
  isPlatform: boolean;
}

export interface Matrix {
  rijen: MatrixRij[];
  /** Vrije accounts per platform: de zoekbare lijst voor handmatig koppelen. */
  vrij: Record<Platform, KiesbaarAccount[]>;
  telling: { gekoppeld: number; voorstel: number; open: number; zeker: number };
}

/** De invoer van de matcher uit de opgeslagen stand: wie is al bezet, wat is afgewezen. */
export function matcherInvoer(m: Pick<MatrixInvoer, "klanten" | "catalogus" | "grootboek" | "koppelRijen">) {
  const eigenKlanten = new Set(m.klanten.map((k) => k.clientId));
  const klantBezet = new Set<string>();
  const accountBezet = new Set<string>();
  for (const r of m.koppelRijen) {
    accountBezet.add(accountSleutel(r.platform, r.accountId));
    if (eigenKlanten.has(r.clientId)) klantBezet.add(klantSleutel(r.platform, r.clientId));
  }
  const afgewezen = new Set<string>();
  // Een ongedaan gemaakte KOPPELING blokkeert automatisch voor dat paar (review 10 december 2026: anders legde de
  // volgende ronde hem meteen weer). Een ongedaan gemaakte afwijzing niet: dan komt het voorstel gewoon terug.
  const ongedaan = new Set<string>();
  for (const g of m.grootboek) {
    if (g.stand === "gekoppeld") {
      accountBezet.add(accountSleutel(g.platform, g.accountId));
      klantBezet.add(klantSleutel(g.platform, g.clientId));
    } else if (g.stand === "afgewezen") afgewezen.add(paarSleutel(g.platform, g.clientId, g.accountId));
    else if (g.stand === "ongedaan" && g.vorigeStand === "gekoppeld") ongedaan.add(paarSleutel(g.platform, g.clientId, g.accountId));
  }
  return {
    klanten: m.klanten,
    accounts: m.catalogus.filter(isBruikbaarAccount).map(naarAccountSignalen),
    klantBezet, accountBezet, afgewezen, ongedaan,
  };
}

const legeCel = (platform: Platform): MatrixCel => ({
  platform, toestand: "open", accountId: null, accountNaam: null, kans: null, bewijs: [], bron: null, koppelingId: null,
  gemaaktAt: null, zeker: false, nietAutomatisch: [], alternatieven: [], afgewezen: [], uitDePas: null,
});

function bewijsUit(b: Record<string, unknown>): Bewijs[] {
  return Array.isArray(b.regels) ? (b.regels as Bewijs[]).filter((x) => x && typeof x.tekst === "string") : [];
}

/** Puur: wat het scherm toont. */
export function bouwMatrix(m: MatrixInvoer): Matrix {
  const naamVan = new Map(m.catalogus.map((c) => [`${c.platform}|${c.accountId}`, c.naam]));
  const invoer = matcherInvoer(m);
  const besluiten = toewijzen(invoer);
  const besluitVan = new Map(besluiten.map((b) => [klantSleutel(b.platform, b.clientId), b]));
  const telling = { gekoppeld: 0, voorstel: 0, open: 0, zeker: 0 };

  const rijen: MatrixRij[] = m.klanten.map((k) => {
    const cellen = {} as Record<Platform, MatrixCel>;
    for (const platform of PLATFORMS) {
      const cel = legeCel(platform);
      cel.afgewezen = m.grootboek
        .filter((g) => g.stand === "afgewezen" && g.platform === platform && g.clientId === k.clientId)
        .map((g) => ({ koppelingId: g.id, accountId: g.accountId, accountNaam: naamVan.get(`${platform}|${g.accountId}`) ?? null }));
      const boek = m.grootboek.find((g) => g.stand === "gekoppeld" && g.platform === platform && g.clientId === k.clientId);
      const buiten = m.koppelRijen.find((r) => r.platform === platform && r.clientId === k.clientId);
      if (boek) {
        Object.assign(cel, {
          toestand: "gekoppeld", accountId: boek.accountId, accountNaam: naamVan.get(`${platform}|${boek.accountId}`) ?? null,
          kans: boek.kans, bewijs: bewijsUit(boek.bewijs), bron: boek.bron, koppelingId: boek.id, gemaaktAt: boek.gemaaktAt,
        });
        if (m.isPlatform) cel.controle = { at: boek.controleAt, afwijking: boek.controleAfwijking };
        if (!buiten) cel.uitDePas = "Vastgelegd als gekoppeld, maar de koppeling staat uit (buiten dit scherm ontkoppeld). Maak hem ongedaan en koppel opnieuw.";
        else if (buiten.accountId !== boek.accountId) cel.uitDePas = "Vastgelegd met een ander account dan er nu aan hangt (buiten dit scherm gewijzigd). Maak hem ongedaan en koppel opnieuw.";
      } else if (buiten) {
        Object.assign(cel, { toestand: "gekoppeld", accountId: buiten.accountId, accountNaam: naamVan.get(`${platform}|${buiten.accountId}`) ?? null, bron: "buiten" });
      } else {
        const b = besluitVan.get(klantSleutel(platform, k.clientId));
        if (b) {
          Object.assign(cel, {
            toestand: "voorstel", accountId: b.accountId, accountNaam: naamVan.get(`${platform}|${b.accountId}`) ?? null, kans: b.kans,
            bewijs: b.bewijs, zeker: b.besluit === "automatisch", nietAutomatisch: b.nietAutomatisch,
            alternatieven: b.alternatieven.map((a) => ({ ...a, accountNaam: naamVan.get(`${platform}|${a.accountId}`) ?? null })),
          });
        }
      }
      telling[cel.toestand] += 1;
      if (cel.zeker) telling.zeker += 1;
      cellen[platform] = cel;
    }
    return { clientId: k.clientId, naam: k.naam, cellen };
  });

  const vrij = Object.fromEntries(PLATFORMS.map((p) => [p, m.catalogus
    .filter((c) => c.platform === p && isBruikbaarAccount(c) && !invoer.accountBezet.has(accountSleutel(p, c.accountId)))
    .map((c) => ({ platform: p, accountId: c.accountId, naam: c.naam, valuta: c.valuta, status: c.status }))
    .sort((a, b) => (a.naam ?? a.accountId).localeCompare(b.naam ?? b.accountId, "nl"))])) as Record<Platform, KiesbaarAccount[]>;
  return { rijen, vrij, telling };
}

/** Het bewijs zoals het in het grootboek komt. */
export function bewijsVoorGrootboek(t: Pick<Toewijzing, "bewijs" | "nietAutomatisch" | "alternatieven" | "besluit">): Record<string, unknown> {
  return { matcher: 1, besluit: t.besluit, regels: t.bewijs, nietAutomatisch: t.nietAutomatisch, alternatieven: t.alternatieven };
}

// ── Server ──────────────────────────────────────────────────────────────────

export interface Gebruiker {
  agencyId: string;
  userId: string | null;
  isPlatform: boolean;
}

export type LeesUitkomst =
  | { beschikbaar: false; reden: string }
  | { beschikbaar: true; matrix: Matrix; kanalen: Platform[]; catalogusStand: Record<Platform, { aantal: number; opgehaaldAt: string | null }>; signalenAfgekapt: boolean; automatischAan: boolean };

interface Stand {
  klanten: KlantSignalen[];
  catalogus: CatalogusRegel[];
  grootboek: GrootboekRij[];
  koppelRijen: KoppelRij[];
  kanalen: Set<Platform>;
  signalenAfgekapt: boolean;
}

/** Platforms waarvoor het bureau een bruikbare eigen koppeling heeft (geen terugval op de omgeving). */
export async function bureauKanalen(db: SupabaseClient, agencyId: string): Promise<Set<Platform>> {
  const rijen = await leesKoppelingen(db, agencyId);
  const uit = new Set<Platform>();
  for (const p of PLATFORMS) {
    const k = rijen.find((r) => r.provider === PLATFORM_PROVIDER[p]) ?? null;
    if ((await leesBureauToken(db, k, kanaalGeheimBruikbaar)).toestand === "bruikbaar") uit.add(p);
  }
  return uit;
}

async function leesStand(db: SupabaseClient, agencyId: string): Promise<Stand> {
  const lijst = await klantenlijstVoor(db, { isPlatform: false, agencyIds: [agencyId], scope: ALL_CLIENTS });
  if (!lijst.ok) throw new Error(`klantenlijst: ${lijst.fout}`);
  const eigen = lijst.klanten.filter((k) => k.source !== "demo" && k.agencyId === agencyId);
  const [sig, catalogus, grootboek, koppelRijen, kanalen] = await Promise.all([
    leesKlantSignalen(db, agencyId, eigen), leesCatalogus(db, agencyId), leesGrootboek(db, agencyId), leesKoppelRijen(db, agencyId), bureauKanalen(db, agencyId),
  ]);
  return { klanten: sig.signalen, catalogus, grootboek, koppelRijen, kanalen, signalenAfgekapt: sig.afgekapt };
}

export async function leesMatrix(db: SupabaseClient, g: Gebruiker): Promise<LeesUitkomst> {
  if (!(await migratieAanwezig(db))) {
    return { beschikbaar: false, reden: "Koppelen per bureau staat nog niet aan: de database mist de tabellen ervoor (migratie 137)." };
  }
  const s = await leesStand(db, g.agencyId);
  const matrix = bouwMatrix({ ...s, isPlatform: g.isPlatform });
  const catalogusStand = Object.fromEntries(PLATFORMS.map((p) => {
    const eigen = s.catalogus.filter((c) => c.platform === p);
    const laatst = eigen.map((c) => c.opgehaaldAt).filter((x): x is string => !!x).sort().pop() ?? null;
    return [p, { aantal: eigen.length, opgehaaldAt: laatst }];
  })) as Record<Platform, { aantal: number; opgehaaldAt: string | null }>;
  return {
    beschikbaar: true, matrix, kanalen: PLATFORMS.filter((p) => s.kanalen.has(p)), catalogusStand, signalenAfgekapt: s.signalenAfgekapt,
    automatischAan: automatischKoppelenAan(),
  };
}

export interface Paar {
  clientId: string;
  platform: Platform;
  accountId: string;
}

export interface PaarUitkomst extends Paar {
  ok: boolean;
  reden?: VastlegReden | "geen_voorstel" | "niet_in_catalogus" | "bezet" | "klant_onbekend" | "fout";
}

/** Bevestig voorstellen. Alleen paren die NU een voorstel zijn; de rest krijgt geen_voorstel. */
export async function bevestig(db: SupabaseClient, g: Gebruiker, paren: readonly Paar[]): Promise<PaarUitkomst[]> {
  const s = await leesStand(db, g.agencyId);
  const besluiten = toewijzen(matcherInvoer(s));
  const uit: PaarUitkomst[] = [];
  for (const p of paren) {
    const b = besluiten.find((x) => x.platform === p.platform && x.clientId === p.clientId && x.accountId === p.accountId);
    if (!b) { uit.push({ ...p, ok: false, reden: "geen_voorstel" }); continue; }
    const r = await vastleggen(db, { agencyId: g.agencyId, clientId: p.clientId, platform: p.platform, accountId: p.accountId, bron: "voorstel", kans: b.kans, bewijs: bewijsVoorGrootboek(b), door: g.userId });
    uit.push(r.ok ? { ...p, ok: true } : { ...p, ok: false, reden: r.reden });
  }
  return uit;
}

/** Alle huidige voorstellen bevestigen (de knop "Alle voorstellen bevestigen"). */
export async function bevestigAlle(db: SupabaseClient, g: Gebruiker): Promise<PaarUitkomst[]> {
  const s = await leesStand(db, g.agencyId);
  const besluiten = toewijzen(matcherInvoer(s));
  return bevestig(db, g, besluiten.map((b) => ({ clientId: b.clientId, platform: b.platform, accountId: b.accountId })));
}

/** Handmatig koppelen uit de zoekbare lijst: het account moet in de catalogus van het bureau staan en vrij zijn. */
export async function koppelHandmatig(db: SupabaseClient, g: Gebruiker, p: Paar): Promise<PaarUitkomst> {
  const s = await leesStand(db, g.agencyId);
  const klant = s.klanten.find((k) => k.clientId === p.clientId);
  if (!klant) return { ...p, ok: false, reden: "klant_onbekend" };
  const account = s.catalogus.find((c) => c.platform === p.platform && c.accountId === p.accountId);
  if (!account) return { ...p, ok: false, reden: "niet_in_catalogus" };
  const inv = matcherInvoer(s);
  if (inv.accountBezet.has(accountSleutel(p.platform, p.accountId)) || inv.klantBezet.has(klantSleutel(p.platform, p.clientId))) {
    return { ...p, ok: false, reden: "bezet" };
  }
  const score = scoorPaar(klant, naarAccountSignalen(account));
  const r = await vastleggen(db, {
    agencyId: g.agencyId, clientId: p.clientId, platform: p.platform, accountId: p.accountId, bron: "handmatig", kans: score.kans,
    bewijs: { matcher: 1, besluit: "handmatig", regels: score.bewijs }, door: g.userId,
  });
  return r.ok ? { ...p, ok: true } : { ...p, ok: false, reden: r.reden };
}

export async function wijsVoorstelAf(db: SupabaseClient, g: Gebruiker, p: Paar): Promise<PaarUitkomst> {
  const s = await leesStand(db, g.agencyId);
  const b = toewijzen(matcherInvoer(s)).find((x) => x.platform === p.platform && x.clientId === p.clientId && x.accountId === p.accountId);
  if (!b) return { ...p, ok: false, reden: "geen_voorstel" };
  const r = await wijsAf(db, { agencyId: g.agencyId, clientId: p.clientId, platform: p.platform, accountId: p.accountId, kans: b.kans, bewijs: bewijsVoorGrootboek(b), door: g.userId });
  return r.ok ? { ...p, ok: true } : { ...p, ok: false, reden: "fout" };
}

export async function ongedaan(db: SupabaseClient, g: Gebruiker, koppelingId: string) {
  return maakOngedaan(db, g.agencyId, koppelingId, g.userId);
}

/**
 * Koppelt wat de matcher zeker weet (alle regels uit de kop van matcher.ts), hoogstens MAX_AUTOMATISCH_PER_RONDE.
 * Alleen met KANAAL_AUTOMATISCH=aan (schakelaar.ts); standaard doet hij niets en blijft alles een voorstel.
 */
export async function voerAutomatischUit(
  db: SupabaseClient, agencyId: string, aan: boolean = automatischKoppelenAan(),
): Promise<{ gekoppeld: number; mislukt: number; overgeslagen: number; uit?: true }> {
  if (!aan) return { gekoppeld: 0, mislukt: 0, overgeslagen: 0, uit: true };
  const s = await leesStand(db, agencyId);
  const zeker = toewijzen(matcherInvoer(s)).filter((b) => b.besluit === "automatisch");
  let gekoppeld = 0, mislukt = 0;
  for (const b of zeker.slice(0, MAX_AUTOMATISCH_PER_RONDE)) {
    const r = await vastleggen(db, { agencyId, clientId: b.clientId, platform: b.platform, accountId: b.accountId, bron: "automatisch", kans: b.kans, bewijs: bewijsVoorGrootboek(b), door: null });
    if (r.ok) gekoppeld += 1; else mislukt += 1;
  }
  return { gekoppeld, mislukt, overgeslagen: Math.max(0, zeker.length - MAX_AUTOMATISCH_PER_RONDE) };
}

// ── De catalogus vernieuwen (LIVE bij Meta, LinkedIn en Microsoft) ──────────

export type HaalCatalogus = (platform: Platform, voorrang?: SignaalVoorrang) => Promise<CatalogusUitkomst | { ok: false; fout: string; overslaan: true }>;

/** De echte catalogus-aanvragen met de koppeling van HET bureau (kanaal-credentials, *VoorBureau). */
export function echteCatalogus(db: SupabaseClient, agencyId: string, opties: { haal?: Haal; deadlineMs?: number } = {}): HaalCatalogus {
  return async (platform, voorrang) => {
    const o = { ...opties, voorrang };
    if (platform === "meta") {
      const c = await metaCredentialsVoorBureau(db, agencyId);
      if (!c) return { ok: false, fout: "geen bruikbare Meta-koppeling van het bureau", overslaan: true };
      return metaCatalogus(c.accessToken, o);
    }
    if (platform === "linkedin") {
      const c = await linkedinCredentialsVoorBureau(db, agencyId);
      if (!c) return { ok: false, fout: "geen bruikbare LinkedIn-koppeling van het bureau", overslaan: true };
      const token = await linkedinAccessToken(db, c);
      if (!token) return { ok: false, fout: "LinkedIn-token vernieuwen mislukte; verbind LinkedIn opnieuw" };
      return linkedinCatalogus(token, o);
    }
    const c = await microsoftCredentialsVoorBureau(db, agencyId);
    if (!c) return { ok: false, fout: "geen bruikbare Microsoft-koppeling van het bureau", overslaan: true };
    if (!c.customerId) return { ok: false, fout: "de Microsoft-koppeling van het bureau draagt geen customer-id (manageraccount)" };
    const token = await microsoftAccessToken(db, c);
    if (!token) return { ok: false, fout: "Microsoft-token vernieuwen mislukte; verbind Microsoft Advertising opnieuw" };
    return microsoftCatalogus({ accessToken: token, developerToken: c.developerToken, customerId: c.customerId }, o);
  };
}

export interface VernieuwUitkomst {
  perPlatform: Record<Platform, { stand: "bijgewerkt" | "overgeslagen" | "fout"; aantal: number; afgekapt: boolean; fout: string | null }>;
  automatisch: { gekoppeld: number; mislukt: number; overgeslagen: number; uit?: true };
}

/** Puur: per platform de voorrang voor de signalen (catalogus.ts, SignaalVoorrang). */
export function bouwVoorrang(
  platform: Platform, doel: SignaalVoorrang["doel"], catalogus: readonly CatalogusRegel[], grootboek: readonly GrootboekRij[], koppelRijen: readonly KoppelRij[],
): SignaalVoorrang {
  const vastliggend = new Set<string>([
    ...grootboek.filter((g) => g.platform === platform && g.stand === "gekoppeld").map((g) => g.accountId),
    ...koppelRijen.filter((r) => r.platform === platform).map((r) => r.accountId),
  ]);
  // De laatste van "gelezen" en "geprobeerd": een account waarvan het lezen faalt, schuift zo ook achteraan (punt 5).
  const laatste = (c: CatalogusRegel): string | null => {
    const t = [c.signalenAt, c.signalenPogingAt ?? null].filter((x): x is string => !!x && Number.isFinite(Date.parse(x)));
    return t.length === 0 ? null : t.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  };
  return { doel, vastliggend, signalenAt: new Map(catalogus.filter((c) => c.platform === platform).map((c) => [c.accountId, laatste(c)])) };
}

/**
 * Vernieuwt de catalogus per platform met een bureaukoppeling en koppelt daarna wat zeker is. Een platform dat faalt,
 * laat zijn oude catalogus staan (geen lege lijst die alles open zet).
 */
export async function vernieuwCatalogus(
  db: SupabaseClient, agencyId: string, haalCatalogus?: HaalCatalogus, deadlineMs?: number, doel: SignaalVoorrang["doel"] = "matchen",
): Promise<VernieuwUitkomst> {
  const haal = haalCatalogus ?? echteCatalogus(db, agencyId, { deadlineMs });
  const [oud, grootboek, koppelRijen] = await Promise.all([leesCatalogus(db, agencyId), leesGrootboek(db, agencyId), leesKoppelRijen(db, agencyId)]);
  const perPlatform = {} as VernieuwUitkomst["perPlatform"];
  for (const p of PLATFORMS) {
    const r = await haal(p, bouwVoorrang(p, doel, oud, grootboek, koppelRijen));
    if (!r.ok) {
      perPlatform[p] = { stand: "overslaan" in r ? "overgeslagen" : "fout", aantal: 0, afgekapt: false, fout: "overslaan" in r ? null : r.fout.slice(0, 200) };
      continue;
    }
    // Alleen een volledig gelezen lijst ruimt accounts op die het bureau niet meer ziet.
    await vervangCatalogus(db, agencyId, p, r.rijen, !r.lijstAfgekapt);
    perPlatform[p] = { stand: "bijgewerkt", aantal: r.rijen.length, afgekapt: r.lijstAfgekapt || r.signalenAfgekapt, fout: null };
  }
  const automatisch = await voerAutomatischUit(db, agencyId);
  return { perPlatform, automatisch };
}

// ── Toegang en verzoeken (de route) ─────────────────────────────────────────

export type Toegang =
  | { ok: true; gebruiker: Gebruiker }
  | { ok: false; status: 400 | 401 | 403 | 409; error: string };

/**
 * Wie het scherm Koppelingen mag gebruiken: ingelogd, het recht connection:manage, precies één bureau, en een rol die
 * het HELE bureau ziet (zietHeleBureau, dezelfde set als app_ziet_hele_bureau in de database) of het platform. Dat
 * laatste omdat de toewijzing één-op-één over alle klanten van het bureau gaat: wie maar een deel ziet, zou een
 * account bij een klant buiten zijn zicht kunnen weghalen of claimen. (Let op: de scope van een bureau-admin is GEEN
 * ALL_CLIENTS maar de lijst van zijn eigen klanten, lib/auth/scope.ts; ALL_CLIENTS is alleen voor het platform.)
 */
export function toegangKoppelscherm(
  user: { id: string; role: Role | null; agencyIds: string[]; isPlatform: boolean; scope: ClientScope } | null,
): Toegang {
  if (!user) return { ok: false, status: 401, error: "Niet ingelogd" };
  if (!can(user.role, "connection:manage")) return { ok: false, status: 403, error: "Je hebt geen recht om koppelingen te beheren." };
  if (user.agencyIds.length === 0) return { ok: false, status: 400, error: "Geen bureau aan deze gebruiker gekoppeld" };
  if (user.agencyIds.length > 1) return { ok: false, status: 409, error: "Je account hoort bij meer dan één bureau; koppelingen beheren kan alleen met een account van één bureau." };
  if (!user.isPlatform && !zietHeleBureau(user.role)) return { ok: false, status: 403, error: "Koppelingen per bureau beheren kan alleen wie alle klanten van het bureau ziet." };
  return { ok: true, gebruiker: { agencyId: user.agencyIds[0], userId: user.id, isPlatform: user.isPlatform } };
}

export type Actie =
  | { actie: "bevestig"; paren: Paar[] }
  | { actie: "bevestig_alle" }
  | { actie: "handmatig"; paar: Paar }
  | { actie: "afwijzen"; paar: Paar }
  | { actie: "ongedaan"; koppelingId: string }
  | { actie: "vernieuwen" };

const MAX_PAREN = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function leesPaar(v: unknown): Paar | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const clientId = typeof o.client_id === "string" ? o.client_id.trim() : "";
  const accountId = typeof o.account_id === "string" ? o.account_id.trim() : "";
  if (!clientId || clientId.length > 100 || !accountId || accountId.length > 80 || !isPlatformWaarde(o.platform)) return null;
  return { clientId, platform: o.platform, accountId };
}

function isPlatformWaarde(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
}

/** Puur: de body van POST /api/connections/kanalen. Alles wat niet precies klopt is een fout. */
export function leesActie(body: unknown): { ok: true; actie: Actie } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Verwacht een JSON-object met `actie`." };
  const b = body as Record<string, unknown>;
  switch (b.actie) {
    case "bevestig_alle":
    case "vernieuwen":
      return { ok: true, actie: { actie: b.actie } };
    case "bevestig": {
      if (!Array.isArray(b.paren) || b.paren.length === 0 || b.paren.length > MAX_PAREN) return { ok: false, error: `paren: een lijst van 1 tot ${MAX_PAREN}` };
      const paren = b.paren.map(leesPaar);
      if (paren.some((p) => p === null)) return { ok: false, error: "paren: elk paar heeft client_id, platform en account_id" };
      return { ok: true, actie: { actie: "bevestig", paren: paren as Paar[] } };
    }
    case "handmatig":
    case "afwijzen": {
      const paar = leesPaar(b);
      if (!paar) return { ok: false, error: "client_id, platform (meta, linkedin, microsoft) en account_id zijn nodig" };
      return { ok: true, actie: { actie: b.actie, paar } };
    }
    case "ongedaan": {
      const id = typeof b.koppeling_id === "string" ? b.koppeling_id.trim() : "";
      if (!UUID.test(id)) return { ok: false, error: "koppeling_id is geen uuid" };
      return { ok: true, actie: { actie: "ongedaan", koppelingId: id } };
    }
    default:
      return { ok: false, error: "actie moet een van bevestig, bevestig_alle, handmatig, afwijzen, ongedaan, vernieuwen zijn" };
  }
}

/** Vernieuwen (live bij de platforms) hoogstens eens per zoveel minuten per bureau. */
export const VERNIEUW_REM_MINUTEN = 10;

export function magVernieuwen(laatsteOpgehaald: readonly (string | null)[], nu = Date.now()): boolean {
  const laatst = laatsteOpgehaald.map((x) => (x ? Date.parse(x) : NaN)).filter(Number.isFinite);
  if (laatst.length === 0) return true;
  return nu - Math.max(...laatst) >= VERNIEUW_REM_MINUTEN * 60_000;
}
