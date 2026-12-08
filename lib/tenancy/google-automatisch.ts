// ============================================================================
// GOOGLE ADS-ACCOUNTS AUTOMATISCH TOEVOEGEN (besluit eigenaar, 8 december 2026)
// ============================================================================
//
// "Ik vind het vervelend dat ik zelf een MCC moet kiezen en dan alle klanten aan moet zetten. Dit moet
// automatisch gaan." Deze module is de ontdekking: welke Google-accounts worden klant van het bureau, welke
// niet, en welke klant is gesloten of verdwenen. Het MCC kiest besluitMccAutomatisch in
// ./google-accountkeuze.ts (na koppelen); hier gebeurt alles daarna. Uitleg, beslistabellen, de beperkte
// modus, de quota en de open vragen: docs/google-accountkeuze.md, "Automatisch toevoegen".
//
//   OAuth-callback (ongewijzigd)          Instellingen (direct erna)                    Nacht (04:40 UTC)
//     bepaalMccNaKoppelen        ──▶      POST /api/connections/google-ads/automatisch    GET /api/cron/google-ontdekking
//     (8 s, verwerpt nooit)               automatischNaKoppelen: MCC nog leeg? opnieuw    ontdekAlleBureaus: per bureau
//                                         beslissen, dan ontdekGoogleAccounts, dan de     ontdekGoogleAccounts (aanleiding
//                                         directe sync (MAX_DIRECTE_SYNC, na elkaar)      nacht); 05:00 de nachtsync
//
// DE CALLBACK BLIJFT ONGEWIJZIGD. De automatische stap is een APARTE aanvraag na de redirect: een fout hier
// raakt de koppeling per constructie niet (geen markeerKoppelingFout, geen gedeelde catch, geen schrijfactie
// op agency_connections; alleen bepaalMccNaKoppelen zet het MCC, zoals in de callback).
//
// WAT ER WORDT TOEGEVOEGD: elk account onder het MCC (of zonder MCC: van de login zelf) dat
//   (a) status ENABLED heeft, (b) geen manager of testaccount is, en (c) in de laatste 90 dagen kosten > 0
//   had (kostenLaatsteDagen: één Google-operatie per account, hoogstens MAX_KOSTENCHECKS per run).
// De rest komt NIET erin en staat in Instellingen als "niet actief, niet toegevoegd", met "Toch toevoegen".
// Toevoegen gaat altijd via voegGoogleKlantToe (één insert, sops_enabled false); dit bestand schrijft zelf
// nooit naar `accounts`. Een account dat al bij een ander bureau staat, wordt nooit geclaimd.
//
// NOOIT VERWIJDEREN. Een gesloten of verdwenen klant krijgt een markering in het geheugen (migratie 124); de
// rij in `accounts` blijft (historie, zijbalk), de nachtsync slaat hem over (synckandidaten, alleenActief).
// Een massarem houdt een halve lijst van Google tegen. Terugkomen herstelt vanzelf ("hersteld").
//
// EEN KEUZE VAN EEN MENS BLIJFT STAAN. Overgeslagen of uitgezet (bron gebruiker) voegt de automatische stap
// nooit opnieuw toe, en hij overschrijft die rij ook niet (schrijfGeheugen, modus automatisch; vlak voor het
// toevoegen leest hij het geheugen van die accounts opnieuw).
//
// AFWIJKINGEN VAN DE SPECIFICATIE (na de review; reden in docs/google-accountkeuze.md):
//   - de overgang: een bureau met Google-klanten van vóór deze bouw (AUTOMATISCH_SINDS), een leeg geheugen en
//     nog nooit een GESLAAGDE run (laatste_run_at; een mislukte poging zet alleen laatste_poging_at), voegt bij die eerste run niets toe. De kandidaten krijgen wel de kostencheck: met
//     kosten "overgeslagen" (bron automatisch, reden overgang, met "Toch toevoegen" en "Alle actieve
//     toevoegen"), zonder kosten gewoon "niet actief" (die gaan later vanzelf mee als ze actief worden);
//   - een account dat klant WAS (geheugen toegevoegd/verdwenen/gesloten) en nu geen rij meer heeft, is bewust
//     verwijderd (vrijgeven door het platform): niet opnieuw claimen, "overgeslagen" (reden verwijderd);
//   - de kostenvensters: 90 dagen inclusief, tot en met gisteren (UTC);
//   - quota: platformbreed hoogstens MAX_KOSTENCHECKS_PER_NACHT kostenchecks, MAX_ONTDEK_OPERATIES_PER_NACHT
//     Google-operaties (lijsten plus checks) en MAX_EERSTE_SYNCS_PER_NACHT
//     eerste syncs per nacht; een RESOURCE_EXHAUSTED stopt de kostenchecks (stroomonderbreker);
//   - de knoprem: hoogstens eens per 10 minuten per bureau, voor ELKE aanleiding, behalve wat de server zelf
//     kan bewijzen (koppelen: de koppeling is vers en er was sinds die koppeling nog geen run; mcc_gewijzigd: het
//     MCC verschilt van dat van de laatste poging). De rem kijkt naar de laatste POGING (laatste_poging_at), die
//     vóór de eerste Google-aanroep wordt vastgelegd, ook als de run daarna op MCC kiezen blijft staan. Zonder migratie 124 fail closed: alleen koppelen met een verse
//     koppeling, en dan nog hoogstens eens per 10 minuten per serverproces;
//   - een kostencheck die faalt (geen quota): niet_actief reden kostenfout, opnieuw na KOSTENFOUT_UREN; de
//     kandidaten gaan nooit gecontroleerd eerst, dan de oudste controle (geen vaste kop die altijd faalt). In de
//     overgang hetzelfde: overgeslagen (overgang) met een datum en zonder kosten, opnieuw na KOSTENFOUT_UREN.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isGeslotenFout, isQuotaFout, kostenLaatsteDagen, type GoogleAdsCredentials, type GoogleKlantKeuze } from "@/lib/api/google-ads";
import { leesKoppelingMetFout } from "./koppelingen";
import {
  bepaalMccNaKoppelen, bureauGoogleCredentials, eigenGoogleKlanten, lijstVoorOntdekking, rijenVoorIds, standVan, veiligeGoogleFout,
  voegGoogleKlantToe, type AccountRij, type AccountStand, type BureauCredUitkomst, type GoogleLijstDeps, type KeuzeResultaat,
  type MccUitkomst, type OntdekLijst,
} from "./google-accountkeuze";
import {
  isBeschermd, laatsteVan, leesGeheugen, leesLaatsteRuns, leesOntdekStand, schrijfGeheugen, zetOntdekPoging, zetOntdekStand, UIT_DE_SYNC,
  type Aanleiding, type GeheugenLezing, type GeheugenReden, type GeheugenRij, type GeheugenStand, type MccReden, type OntdekStand,
} from "./google-geheugen";
import { LIJST_MAX_OPERATIES, MAX_DIRECTE_SYNC, MAX_KOSTENCHECKS_PER_NACHT, MAX_ONTDEK_OPERATIES_PER_NACHT } from "./google-accountkeuze-tekst";

export type { Aanleiding } from "./google-geheugen";

/** Hoogstens zoveel kostenchecks per run per bureau (één Google-operatie per account). */
export const MAX_KOSTENCHECKS = 150;
/** Een account zonder kosten wordt na zoveel dagen opnieuw gecontroleerd (niet elke nacht: quota). */
export const HERCONTROLE_DAGEN = 7;
/** Een run hoogstens eens per zoveel minuten per bureau (alle aanleidingen; zie automatischNaKoppelen). */
export const KNOP_REM_MINUTEN = 10;
/** Een koppeling geldt zoveel minuten als vers (de automatische stap direct na de callback). */
export const KOPPELING_VERS_MINUTEN = 10;
/** Een account waarvan de kostencheck faalde (geen quota, geen gesloten), komt na zoveel uur weer aan de beurt. */
export const KOSTENFOUT_UREN = 24;
/**
 * Accounts in `accounts` van vóór dit moment koos een bureau met de hand (deze bouw bestond nog niet). Alleen
 * dan geldt de overgang. Wat erna kwam (ook de beperkte modus vóór migratie 124) telt niet.
 */
export const AUTOMATISCH_SINDS = "2026-12-08T19:27:22Z";
/** Hoeveel kostenchecks tegelijk. */
const KOSTEN_PARALLEL = 5;

// ── Puur ────────────────────────────────────────────────────────────────────

/** De demobureaus (slug demo of demo-...): daar gebeurt niets automatisch. */
export function isDemoBureau(slug: string | null | undefined): boolean {
  const s = (slug ?? "").trim().toLowerCase();
  return s === "demo" || s.startsWith("demo-");
}

const DAG_MS = 86_400_000;
const isoDag = (d: Date) => d.toISOString().slice(0, 10);

/** De laatste 90 dagen, inclusief, tot en met gisteren (UTC). */
export function kostenVenster(nu: Date): { van: string; tot: string } {
  const gisteren = new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth(), nu.getUTCDate()) - DAG_MS);
  return { van: isoDag(new Date(gisteren.getTime() - 89 * DAG_MS)), tot: isoDag(gisteren) };
}

export interface Teller {
  nietActief: number;
  alKlant: number;
  anderBureau: number;
  /** klant_zonder_account, conflict, of een klant_bezet bij het toevoegen: alleen met de hand. */
  handmatig: number;
  /** Bewust overgeslagen of uitgezet door een mens: blijft zo. */
  overgeslagenDoorGebruiker: number;
  /** Niet automatisch: een verwijderde klant (reden verwijderd) of de overgang van vroeger. */
  nietAutomatisch: number;
  /** In deze run in de overgang gezet (bestaand bureau, leeg geheugen). */
  overgang: number;
  uitgezet: number;
  verdwenen: number;
  gesloten: number;
  hersteld: number;
  nietGecontroleerd: number;
  verdachtVerdwenen: number;
  fouten: number;
}
export type TellerSleutel = keyof Teller;

const nieuweTeller = (): Teller => ({
  nietActief: 0, alKlant: 0, anderBureau: 0, handmatig: 0, overgeslagenDoorGebruiker: 0, nietAutomatisch: 0, overgang: 0,
  uitgezet: 0, verdwenen: 0, gesloten: 0, hersteld: 0, nietGecontroleerd: 0, verdachtVerdwenen: 0, fouten: 0,
});

export type Beoordeling =
  /** `overgang`: een account dat in de overgang nog geen kostencheck had; met kosten blijft het overgeslagen. */
  | { soort: "kostencheck"; overgang?: boolean }
  | { soort: "klaar"; telt: TellerSleutel | null; schrijf: { stand: GeheugenStand; reden: GeheugenReden | null } | null };

const isGesloten = (s: string) => s === "CANCELED" || s === "CLOSED";

/**
 * Wat de automatische stap met één account doet (tabel C in docs/google-accountkeuze.md). Puur.
 * `stand` = de stand tegen `accounts` (standVan); standaard "nieuw".
 */
export function beoordeelVoorAutomatisch(
  account: Pick<GoogleKlantKeuze, "status" | "isTestaccount" | "isManager">,
  geheugen: (Pick<GeheugenRij, "stand" | "bron" | "reden" | "kostenGecontroleerdAt"> & Partial<Pick<GeheugenRij, "kosten90dMicros">>) | null,
  nu: Date = new Date(),
  stand: AccountStand = "nieuw",
): Beoordeling {
  const klaar = (telt: TellerSleutel | null, schrijf: { stand: GeheugenStand; reden: GeheugenReden | null } | null = null): Beoordeling => ({ soort: "klaar", telt, schrijf });
  const g = geheugen?.stand ?? null;
  if (stand === "ander_bureau") return klaar("anderBureau");
  if (stand === "conflict" || stand === "klant_zonder_account") return klaar("handmatig");
  if (account.isManager) return klaar(null); // komt niet voor (al gefilterd), maar nooit toevoegen

  if (stand === "gekoppeld") {
    if (g === "uitgezet") return klaar("uitgezet");
    if (isGesloten(account.status)) {
      if (g === "gesloten") return klaar(null);
      return klaar("gesloten", { stand: "gesloten", reden: "gesloten" });
    }
    if (account.status === "UNKNOWN") {
      // Onbekend bij Google: niets herstellen of markeren; wel het geheugen aanvullen als het leeg is.
      if (g === "verdwenen" || g === "gesloten") return klaar(null);
      return g === null ? klaar("alKlant", { stand: "toegevoegd", reden: null }) : klaar("alKlant");
    }
    // ENABLED of SUSPENDED: de sync loopt (weer).
    if (g === "verdwenen" || g === "gesloten") return klaar("hersteld", { stand: "toegevoegd", reden: null });
    if (g === "toegevoegd") return klaar("alKlant");
    // Geen geheugen (of een tegenstrijdig niet_actief/overgeslagen): de rij in accounts gaat voor.
    return klaar("alKlant", { stand: "toegevoegd", reden: null });
  }

  // stand === "nieuw"
  // In de overgang gezet zonder kostencheck (de budgetgrens): nog niet beslist of hij actief is. Of de kostencheck
  // faalde (datum, geen kosten): na KOSTENFOUT_UREN opnieuw, net als niet_actief kostenfout; daarvoor niet, zodat
  // een vaste groep die steeds faalt de nieuwe accounts niet elke nacht buiten de grens houdt.
  const inOvergang = g === "overgeslagen" && geheugen?.bron === "automatisch" && geheugen.reden === "overgang";
  const overgangFoutOud = (() => {
    if (!inOvergang || !geheugen?.kostenGecontroleerdAt || geheugen.kosten90dMicros != null) return false;
    const leeftijd = nu.getTime() - Date.parse(geheugen.kostenGecontroleerdAt);
    return !(Number.isFinite(leeftijd) && leeftijd < KOSTENFOUT_UREN * 3_600_000);
  })();
  const overgangOpen = inOvergang && (!geheugen?.kostenGecontroleerdAt || overgangFoutOud);
  if (!overgangOpen && (g === "overgeslagen" || g === "uitgezet")) {
    return klaar(geheugen?.bron === "gebruiker" ? "overgeslagenDoorGebruiker" : "nietAutomatisch");
  }
  if (g === "toegevoegd" || g === "verdwenen" || g === "gesloten") {
    // Hij WAS klant van dit bureau en de rij is weg: bewust verwijderd (vrijgeven door het platform). Niet
    // opnieuw claimen, anders legt de nacht hem vast vóór het juiste bureau hem kan toevoegen.
    return klaar("nietAutomatisch", { stand: "overgeslagen", reden: "verwijderd" });
  }
  if (account.status !== "ENABLED") {
    const reden: GeheugenReden = isGesloten(account.status) ? "gesloten" : "status";
    return klaar("nietActief", g === "niet_actief" && geheugen?.reden === reden ? null : { stand: "niet_actief", reden });
  }
  if (account.isTestaccount) {
    return klaar("nietActief", g === "niet_actief" && geheugen?.reden === "testaccount" ? null : { stand: "niet_actief", reden: "testaccount" });
  }
  if (g === "niet_actief" && geheugen?.kostenGecontroleerdAt) {
    const leeftijd = nu.getTime() - Date.parse(geheugen.kostenGecontroleerdAt);
    const termijn = geheugen.reden === "kostenfout" ? KOSTENFOUT_UREN * 3_600_000 : HERCONTROLE_DAGEN * DAG_MS;
    if (Number.isFinite(leeftijd) && leeftijd < termijn) return klaar("nietActief");
  }
  return overgangOpen ? { soort: "kostencheck", overgang: true } : { soort: "kostencheck" };
}

/**
 * Stap F: welke eigen klanten verdwenen (of zonder MCC: gesloten) zijn. Alleen met een VOLLEDIGE lijst met
 * minstens één account. Massarem: meer dan 2 en meer dan de helft van de eigen klanten -> niets, `verdacht`.
 */
export function teMarkerenVerdwenen(
  eigen: readonly { externId: string }[],
  lijstIds: ReadonlySet<string>,
  geheugen: ReadonlyMap<string, Pick<GeheugenRij, "stand">>,
  volledig: boolean,
  geslotenIds: ReadonlySet<string> = new Set(),
): { markeer: string[]; gesloten: string[]; verdacht: number } {
  if (!volledig || lijstIds.size === 0) return { markeer: [], gesloten: [], verdacht: 0 };
  const markeer: string[] = [];
  const gesloten: string[] = [];
  for (const k of eigen) {
    if (lijstIds.has(k.externId)) continue;
    const g = geheugen.get(k.externId)?.stand;
    if (geslotenIds.has(k.externId)) {
      if (g !== "gesloten" && g !== "uitgezet") gesloten.push(k.externId);
      continue;
    }
    if (g === "uitgezet" || g === "verdwenen" || g === "gesloten") continue;
    markeer.push(k.externId);
  }
  if (markeer.length > 2 && markeer.length > eigen.length / 2) return { markeer: [], gesloten, verdacht: markeer.length };
  return { markeer, gesloten, verdacht: 0 };
}

export interface ToegevoegdAccount { clientId: string; customerId: string; naam: string; kosten90dMicros: number }

/** De directe sync: de duurste eerst (die staan het eerst in beeld), hoogstens MAX_DIRECTE_SYNC; de rest vannacht. */
export function planDirecteSync(toegevoegd: readonly ToegevoegdAccount[]): { directeSync: string[]; laterSync: number } {
  const gesorteerd = [...toegevoegd].sort((a, b) =>
    b.kosten90dMicros - a.kosten90dMicros || a.naam.localeCompare(b.naam, "nl") || a.clientId.localeCompare(b.clientId));
  return { directeSync: gesorteerd.slice(0, MAX_DIRECTE_SYNC).map((a) => a.clientId), laterSync: Math.max(0, gesorteerd.length - MAX_DIRECTE_SYNC) };
}

// ── De ontdekking ───────────────────────────────────────────────────────────

export interface OntdekDeps extends GoogleLijstDeps {
  /** Standaard kostenLaatsteDagen. */
  kosten?: (credentials: GoogleAdsCredentials, customerId: string, venster: { van: string; tot: string }) => Promise<number>;
  /** Standaard leesGeheugen / schrijfGeheugen (google-geheugen.ts). */
  leesGeheugen?: typeof leesGeheugen;
  schrijfGeheugen?: typeof schrijfGeheugen;
  /** Standaard leesOntdekStand / zetOntdekStand. */
  leesStand?: typeof leesOntdekStand;
  zetStand?: typeof zetOntdekStand;
  /** Standaard zetOntdekPoging (de knoprem, en de fout van een poging die niets wegschreef). */
  zetPoging?: typeof zetOntdekPoging;
  /** Standaard voegGoogleKlantToe. */
  voegToe?: typeof voegGoogleKlantToe;
  /** Standaard de slug uit `agencies`. */
  bureauSlug?: (db: SupabaseClient, agencyId: string) => Promise<string | null>;
  /** Standaard bepaalMccNaKoppelen. */
  bepaal?: typeof bepaalMccNaKoppelen;
  /** Standaard het laatste koppelmoment uit agency_connections (connected_at of last_refreshed_at, de nieuwste). */
  koppelMoment?: (db: SupabaseClient, agencyId: string) => Promise<string | null>;
  /** De rem per serverproces zonder migratie 124 (agencyId -> epoch-ms van de laatste run); standaard gedeeld. */
  recenteRuns?: Map<string, number>;
}

export interface OntdekSamenvatting extends Teller {
  modus: "mcc" | "zonder_mcc";
  mcc: string | null;
  mccKeuze: { bron: "automatisch" | "gebruiker"; reden: MccReden | null } | null;
  andereTopMccs: number;
  /** Is het geheugen (migratie 124) er? */
  geheugen: boolean;
  /** Niet volledig gedraaid: zonder geheugen, of met een leesfout erop (fail closed). */
  beperkt: null | "geen_geheugen" | "database_fout";
  toegevoegd: ToegevoegdAccount[];
  kostenchecks: number;
  /** De Google-operaties van de lijst (OntdekLijst.operaties); de nacht telt ze mee. */
  lijstOperaties: number;
  /** Google gaf RESOURCE_EXHAUSTED: de kostenchecks zijn gestopt. */
  quotaOp: boolean;
  directeSync: string[];
  laterSync: number;
}

export type OntdekFoutReden = "demo_bureau" | "mcc_kiezen" | "google_fout" | "database_fout" | "geen_geheugen" | "te_vroeg" | "koppeling";

export type OntdekUitkomst =
  | ({ ok: true; droog: boolean } & OntdekSamenvatting)
  | { ok: false; reden: OntdekFoutReden; error?: string; status?: number; operaties?: number };

export interface OntdekOpties {
  aanleiding: Aanleiding;
  gebruikerId?: string | null;
  /** Alleen lezen en kostenchecks; niets schrijven (cron met ?dry_run=true). */
  droog?: boolean;
  nu?: Date;
  /** Tijd vanaf de start (standaard 90 s); `deadlineMs` (absoluut, epoch-ms) gaat voor. */
  budgetMs?: number;
  deadlineMs?: number;
  /** Hoogstens zoveel kostenchecks (standaard MAX_KOSTENCHECKS; de nacht geeft minder als het platformbudget op raakt). */
  maxKostenchecks?: number;
  /** Hoogstens zoveel Google-operaties in totaal, lijst plus kostenchecks (de nacht: wat er van het budget over is). */
  maxOperaties?: number;
  deps?: OntdekDeps;
}

function geheugenRij(agencyId: string, k: GoogleKlantKeuze, stand: GeheugenStand, reden: GeheugenReden | null, extra: Partial<GeheugenRij> = {}): GeheugenRij {
  return {
    agencyId, customerId: k.customerId, stand, bron: "automatisch", reden, naam: k.naam.slice(0, 200), googleStatus: k.status,
    kosten90dMicros: null, kostenGecontroleerdAt: null, bijgewerktDoor: null, ...extra,
  };
}

/**
 * De ontdekking van één bureau: de lijst van Google, per account de beslissing, de kostencheck, toevoegen,
 * verdwenen en gesloten markeren, de stand wegschrijven. VERWERPT NOOIT: een onverwachte fout is
 * `{ ok: false, reden: "database_fout" | "google_fout" }`. Raakt agency_connections nooit.
 */
export async function ontdekGoogleAccounts(db: SupabaseClient, agencyId: string, opties: OntdekOpties): Promise<OntdekUitkomst> {
  try {
    return await ontdekIntern(db, agencyId, opties);
  } catch {
    return { ok: false, reden: "database_fout" };
  }
}

async function ontdekIntern(db: SupabaseClient, agencyId: string, opties: OntdekOpties): Promise<OntdekUitkomst> {
  const deps = opties.deps ?? {};
  const nu = opties.nu ?? new Date();
  const start = Date.now();
  const deadline = opties.deadlineMs ?? start + (opties.budgetMs ?? 90_000);
  // De kostenchecks krijgen driekwart van de tijd; het laatste kwart is voor de inserts en het geheugen.
  const checksTot = start + Math.max(0, (deadline - start) * 0.75);
  const droog = opties.droog === true;
  const nacht = opties.aanleiding === "nacht";

  // ── credentials en stand ──────────────────────────────────────────────────
  const cred: BureauCredUitkomst = await (deps.credentials ?? bureauGoogleCredentials)(db, agencyId);
  if (!cred.ok) return { ok: false, reden: "koppeling", error: cred.error, status: cred.status };
  const standLezing = await (deps.leesStand ?? leesOntdekStand)(db, agencyId);
  const stand: OntdekStand | null = standLezing.ok ? standLezing.stand : null;
  const standGelezen = standLezing.ok;
  const bewustGeen = !cred.mcc && !!stand && stand.mccBron === "gebruiker" && stand.mcc === null;

  // ── het geheugen: VÓÓR de rijen in accounts lezen (zie "verwijderd" in beoordeelVoorAutomatisch: een
  // parallelle run voegt eerst de rij toe en schrijft daarna het geheugen; zo ziet deze run nooit
  // "toegevoegd" zonder de rij die erbij hoort) ────────────────────────────
  const geheugen: GeheugenLezing = await (deps.leesGeheugen ?? leesGeheugen)(db, agencyId);
  const beperkt: OntdekSamenvatting["beperkt"] = geheugen.ok ? null : geheugen.ontbreekt ? "geen_geheugen" : "database_fout";
  if (nacht && beperkt) {
    // 's Nachts zonder geheugen niets toevoegen en niets markeren (en dus ook geen Google-operaties).
    return { ok: false, reden: beperkt };
  }
  const perId: ReadonlyMap<string, GeheugenRij> = geheugen.ok ? geheugen.perId : new Map();

  // ── stap A: de lijst ──────────────────────────────────────────────────────
  let lijst: OntdekLijst;
  try {
    lijst = await lijstVoorOntdekking(cred.credentials, cred.mcc, deps);
  } catch (e) {
    // Alleen een poging (met de fout): laatste_run_at blijft leeg of oud, zodat de overgang niet vervalt.
    if (!droog && !beperkt) await zetPogingVeilig(deps, db, agencyId, { aanleiding: opties.aanleiding, nu, mcc: cred.mcc, fout: veiligeGoogleFout(e) });
    return { ok: false, reden: "google_fout", error: veiligeGoogleFout(e), operaties: 1 };
  }
  // Zonder MCC maar met managers in de login: eerst een MCC (de nacht beslist daar nooit over). Behalve als
  // de gebruiker bewust "geen MCC" koos: dan de accounts van de login zelf.
  if (lijst.modus === "zonder_mcc" && lijst.managersInLogin > 0 && !bewustGeen) return { ok: false, reden: "mcc_kiezen", operaties: lijst.operaties };

  // ── stap B: wat er al is ──────────────────────────────────────────────────
  const klanten = [...lijst.klanten].sort((a, b) => a.customerId.localeCompare(b.customerId));
  let rijen: AccountRij[];
  let eigen: { clientId: string; naam: string; externId: string; aangemaakt: string | null }[];
  try {
    rijen = await rijenVoorIds(db, klanten.map((k) => k.customerId));
    eigen = await eigenGoogleKlanten(db, agencyId);
  } catch {
    return { ok: false, reden: "database_fout", operaties: lijst.operaties };
  }
  // De overgang: een bureau dat VÓÓR deze bouw zelf klanten koos (een eigen klant van vóór AUTOMATISCH_SINDS;
  // zonder datum telt hij als oud), met een leeg geheugen en nog nooit een GESLAAGDE run (laatsteRunAt: alleen een
  // run die de lijst las en het geheugen wegschreef; een mislukte poging zet alleen laatstePogingAt). Wat het toen
  // niet koos, wordt nu niet alsnog toegevoegd (zie de kop). NIET bij klanten die pas na deze bouw kwamen (ook uit
  // de beperkte modus).
  const leegBestaand = !beperkt && perId.size === 0 && eigen.length > 0;
  const vanVoorDezeBouw = eigen.some((k) => !k.aangemaakt || !(Date.parse(k.aangemaakt) >= Date.parse(AUTOMATISCH_SINDS)));
  const overgang = leegBestaand && standGelezen && !stand?.laatsteRunAt && vanVoorDezeBouw;
  // Zonder geheugen (buiten de nacht): alleen toevoegen bij een bureau zonder enige Google-klant; daar kan
  // nog niets overgeslagen zijn. Kon de stand niet gelezen worden bij een leeg geheugen met eigen klanten, dan
  // is niet uit te maken of dit de overgang is: niets toevoegen (fail closed).
  const magToevoegen = (!beperkt || eigen.length === 0) && !(leegBestaand && !standGelezen);

  const teller = nieuweTeller();
  const schrijf: GeheugenRij[] = [];
  const kandidaten: { k: GoogleKlantKeuze; overgang: boolean }[] = [];

  // ── stap C: per account ───────────────────────────────────────────────────
  for (const k of klanten) {
    const st = standVan(k.customerId, rijen, agencyId).stand;
    const b = beoordeelVoorAutomatisch(k, perId.get(k.customerId) ?? null, nu, st);
    if (b.soort === "kostencheck") {
      if (!magToevoegen && !b.overgang) teller.nietGecontroleerd++;
      else kandidaten.push({ k, overgang: overgang || b.overgang === true });
      continue;
    }
    if (b.telt) teller[b.telt]++;
    if (b.schrijf) schrijf.push(geheugenRij(agencyId, k, b.schrijf.stand, b.schrijf.reden));
  }
  // Nooit gecontroleerd eerst, dan de oudste controle; gelijk op id. Zo houdt een vaste groep accounts die
  // steeds faalt (kostenfout, met een datum) de rest niet buiten de grens.
  const controleVan = (id: string) => perId.get(id)?.kostenGecontroleerdAt ?? "";
  kandidaten.sort((x, y) => controleVan(x.k.customerId).localeCompare(controleVan(y.k.customerId)) || x.k.customerId.localeCompare(y.k.customerId));

  // ── stap D: de kostencheck ────────────────────────────────────────────────
  const operatiesOver = opties.maxOperaties === undefined ? Infinity : Math.max(0, opties.maxOperaties - lijst.operaties);
  const max = Math.max(0, Math.min(opties.maxKostenchecks ?? MAX_KOSTENCHECKS, MAX_KOSTENCHECKS, operatiesOver));
  const venster = kostenVenster(nu);
  const kosten = deps.kosten ?? kostenLaatsteDagen;
  const credentials = cred.credentials;
  const metKosten: { k: GoogleKlantKeuze; micros: number }[] = [];
  const afgehandeld = new Set<string>();
  let volgende = 0;
  let kostenchecks = 0;
  let quotaOp = false;
  const teChecken = kandidaten.slice(0, max);
  const nuIso = nu.toISOString();
  async function werker(): Promise<void> {
    while (volgende < teChecken.length) {
      if (quotaOp || Date.now() >= checksTot) return;
      const { k, overgang: inOvergang } = teChecken[volgende++];
      kostenchecks++;
      try {
        const micros = await kosten(credentials, k.customerId, venster);
        afgehandeld.add(k.customerId);
        if (micros > 0 && inOvergang) {
          teller.overgang++;
          schrijf.push(geheugenRij(agencyId, k, "overgeslagen", "overgang", { kosten90dMicros: micros, kostenGecontroleerdAt: nuIso }));
        } else if (micros > 0) {
          metKosten.push({ k, micros });
        } else {
          teller.nietActief++;
          schrijf.push(geheugenRij(agencyId, k, "niet_actief", "geen_kosten", { kosten90dMicros: 0, kostenGecontroleerdAt: nuIso }));
        }
      } catch (e) {
        if (isGeslotenFout(e)) {
          afgehandeld.add(k.customerId);
          teller.nietActief++;
          schrijf.push(geheugenRij(agencyId, k, "niet_actief", "gesloten", { kostenGecontroleerdAt: nuIso }));
        } else if (isQuotaFout(e)) {
          quotaOp = true; // stroomonderbreker: de rest vannacht of morgen
        } else if (!inOvergang) {
          // Een blijvende fout neemt niet elke nacht weer een plaats in: KOSTENFOUT_UREN wachten.
          afgehandeld.add(k.customerId);
          teller.nietGecontroleerd++;
          schrijf.push(geheugenRij(agencyId, k, "niet_actief", "kostenfout", { kostenGecontroleerdAt: nuIso }));
        } else {
          // In de overgang hetzelfde: blijft overgeslagen (nooit toevoegen), met een datum en zonder kosten, zodat
          // beoordeelVoorAutomatisch hem pas na KOSTENFOUT_UREN weer een kostencheck geeft.
          afgehandeld.add(k.customerId);
          teller.overgang++;
          schrijf.push(geheugenRij(agencyId, k, "overgeslagen", "overgang", { kosten90dMicros: null, kostenGecontroleerdAt: nuIso }));
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(KOSTEN_PARALLEL, teChecken.length) }, () => werker()));
  // Wat niet gecontroleerd is (grens, tijd, quota, of een fout in de overgang): de overgang houdt hem vast als
  // overgeslagen zonder kostencheck (de volgende run controleert, en voegt dan nog steeds niet toe); de rest
  // komt gewoon de volgende keer terug.
  for (const { k, overgang: inOvergang } of kandidaten) {
    if (afgehandeld.has(k.customerId)) continue;
    if (inOvergang) {
      teller.overgang++;
      if (!perId.has(k.customerId)) schrijf.push(geheugenRij(agencyId, k, "overgeslagen", "overgang"));
    } else {
      teller.nietGecontroleerd++;
    }
  }
  metKosten.sort((a, b) => a.k.customerId.localeCompare(b.k.customerId));

  // ── stap E: toevoegen ─────────────────────────────────────────────────────
  const toegevoegd: ToegevoegdAccount[] = [];
  let teVoegen = metKosten;
  if (!beperkt && teVoegen.length > 0) {
    // Vlak voor het toevoegen het geheugen van deze accounts opnieuw: klikte iemand intussen "Niet automatisch
    // toevoegen", dan gaat die keuze voor. Leesfout: niets toevoegen (fail closed), vannacht opnieuw.
    const vers = await (deps.leesGeheugen ?? leesGeheugen)(db, agencyId, { ids: teVoegen.map((x) => x.k.customerId) });
    if (!vers.ok) {
      teller.nietGecontroleerd += teVoegen.length;
      teVoegen = [];
    } else {
      teVoegen = teVoegen.filter((x) => {
        const r = vers.perId.get(x.k.customerId);
        if (!r || r.stand === "niet_actief") return true;
        if (isBeschermd(r) || r.stand === "overgeslagen" || r.stand === "uitgezet") teller.overgeslagenDoorGebruiker++;
        else teller.alKlant++;
        return false;
      });
    }
  }
  for (const { k, micros } of teVoegen) {
    if (droog) {
      toegevoegd.push({ clientId: `gads-${k.customerId}`, customerId: k.customerId, naam: k.naam, kosten90dMicros: micros });
      continue;
    }
    if (Date.now() >= deadline) { teller.nietGecontroleerd++; continue; }
    const r: KeuzeResultaat = await (deps.voegToe ?? voegGoogleKlantToe)(db, agencyId, { customerId: k.customerId, naam: k.naam });
    if (r.uitkomst === "toegevoegd") {
      toegevoegd.push({ clientId: r.clientId ?? `gads-${k.customerId}`, customerId: k.customerId, naam: r.naam ?? k.naam, kosten90dMicros: micros });
      schrijf.push(geheugenRij(agencyId, k, "toegevoegd", null, { kosten90dMicros: micros, kostenGecontroleerdAt: nu.toISOString() }));
    } else if (r.uitkomst === "al_gekoppeld") teller.alKlant++;
    else if (r.uitkomst === "ander_bureau") teller.anderBureau++;
    else if (r.uitkomst === "klant_bezet") teller.handmatig++;
    else teller.fouten++;
  }

  // ── stap F: verdwenen en gesloten ─────────────────────────────────────────
  if (!beperkt) {
    const f = teMarkerenVerdwenen(eigen, new Set(klanten.map((k) => k.customerId)), perId, lijst.volledig, new Set(lijst.geslotenIds));
    const naamVan = new Map(eigen.map((e) => [e.externId, e.naam]));
    const markeerRij = (id: string, st: GeheugenStand, reden: GeheugenReden): GeheugenRij => ({
      agencyId, customerId: id, stand: st, bron: "automatisch", reden, naam: (naamVan.get(id) ?? "").slice(0, 200) || null,
      googleStatus: st === "gesloten" ? "CLOSED" : null, kosten90dMicros: null, kostenGecontroleerdAt: null, bijgewerktDoor: null,
    });
    for (const id of f.markeer) schrijf.push(markeerRij(id, "verdwenen", "niet_onder_mcc"));
    for (const id of f.gesloten) schrijf.push(markeerRij(id, "gesloten", "gesloten"));
    teller.verdwenen += f.markeer.length;
    teller.gesloten += f.gesloten.length;
    teller.verdachtVerdwenen = f.verdacht;
    if (f.verdacht > 0) {
      console.warn(`[google-automatisch] massarem: ${f.verdacht} eigen klanten ontbreken in de lijst van Google; niets gemarkeerd`);
    }
  }

  // ── stap G: wegschrijven ──────────────────────────────────────────────────
  // Best-effort: een fout hier maakt de toevoegingen niet ongedaan (de volgende run schrijft het geheugen bij:
  // gekoppeld zonder geheugen wordt toegevoegd).
  // Mislukt het geheugen, dan telt de run niet als geslaagd: de stand krijgt de tellers en de poging, maar geen
  // laatste_run_at. Zo blijft de overgang van een bureau van vóór deze bouw gelden (anders zag de volgende run een
  // leeg geheugen met een run erop en voegde hij alles toe wat het bureau toen niet koos).
  let geheugenGeschreven = true;
  if (!droog && !beperkt && schrijf.length > 0) {
    try {
      const w = await (deps.schrijfGeheugen ?? schrijfGeheugen)(db, schrijf, { modus: "automatisch", bestaand: new Set(perId.keys()), nu });
      geheugenGeschreven = w?.ok !== false;
    } catch {
      geheugenGeschreven = false;
    }
  }
  if (!droog && !beperkt) {
    await zetStandVeilig(deps, db, agencyId, {
      aanleiding: opties.aanleiding, nu, mcc: cred.mcc, toegevoegd: toegevoegd.length, nietActief: teller.nietActief, alKlant: teller.alKlant,
      anderBureau: teller.anderBureau, verdwenen: teller.verdwenen, gesloten: teller.gesloten, hersteld: teller.hersteld,
      nietGecontroleerd: teller.nietGecontroleerd, overgang: teller.overgang, verdachtVerdwenen: teller.verdachtVerdwenen,
      fout: !geheugenGeschreven ? "Het geheugen kon niet worden weggeschreven" : quotaOp ? "Google-quota op (RESOURCE_EXHAUSTED)" : null,
      geslaagd: geheugenGeschreven,
    });
  }

  const mccKeuze = stand && stand.mccBron && (stand.mcc ?? null) === (cred.mcc ?? null) ? { bron: stand.mccBron, reden: stand.mccReden } : null;
  const plan = nacht ? { directeSync: [], laterSync: 0 } : planDirecteSync(toegevoegd);
  return {
    ok: true, droog,
    modus: lijst.modus, mcc: cred.mcc, mccKeuze, andereTopMccs: mccKeuze ? stand?.andereTopMccs ?? 0 : 0,
    geheugen: geheugen.ok, beperkt, toegevoegd, kostenchecks, lijstOperaties: lijst.operaties, quotaOp, ...teller,
    directeSync: droog ? [] : plan.directeSync, laterSync: droog ? 0 : plan.laterSync,
  };
}

async function zetStandVeilig(deps: OntdekDeps, db: SupabaseClient, agencyId: string, deel: Parameters<typeof zetOntdekStand>[2]): Promise<void> {
  try {
    await (deps.zetStand ?? zetOntdekStand)(db, agencyId, deel);
  } catch { /* best-effort */ }
}

async function zetPogingVeilig(deps: OntdekDeps, db: SupabaseClient, agencyId: string, deel: Parameters<typeof zetOntdekPoging>[2]): Promise<void> {
  try {
    await (deps.zetPoging ?? zetOntdekPoging)(db, agencyId, deel);
  } catch { /* best-effort */ }
}

// ── Direct na het koppelen (POST /api/connections/google-ads/automatisch) ───

/** De body van POST automatisch: alleen deze drie; "nacht" of iets onbekends telt als handmatig (de nacht is de cronroute). */
export function leesAanleiding(invoer: unknown): Exclude<Aanleiding, "nacht"> {
  const a = invoer && typeof invoer === "object" ? (invoer as { aanleiding?: unknown }).aanleiding : undefined;
  return a === "koppelen" || a === "mcc_gewijzigd" ? a : "handmatig";
}

/**
 * Wanneer de Google Ads-koppeling van het bureau het laatst gemaakt is: connected_at (de eerste keer) of
 * last_refreshed_at (elke keer dat de callback een nieuw token bewaart, bewaarKoppeling), de nieuwste. Null bij
 * geen rij of een leesfout (dan geldt de koppeling niet als vers: fail closed).
 */
async function leesKoppelMoment(db: SupabaseClient, agencyId: string): Promise<string | null> {
  const { koppeling } = await leesKoppelingMetFout(db, agencyId, "google_ads");
  if (!koppeling) return null;
  const tijden = [koppeling.connectedAt, koppeling.lastRefreshedAt].filter((t): t is string => !!t && Number.isFinite(Date.parse(t)));
  if (tijden.length === 0) return null;
  return tijden.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
}

/** De rem zonder migratie 124: per serverproces, per bureau. */
const RECENTE_RUNS = new Map<string, number>();

async function leesBureauSlug(db: SupabaseClient, agencyId: string): Promise<string | null> {
  const { data, error } = await db.from("agencies").select("slug").eq("id", agencyId).maybeSingle();
  if (error) throw new Error("agencies lezen mislukt");
  return (data as { slug?: string | null } | null)?.slug ?? null;
}

/**
 * De stappen van POST automatisch: demo-bureau weigeren, de credentials, de knoprem, zo nodig het MCC
 * (opnieuw) bepalen, de ontdekking en het plan voor de directe sync. VERWERPT NOOIT. `deadlineMs` is één
 * deadline vanaf de start van de aanvraag (de route geeft 100 s binnen maxDuration 120).
 *
 * DE REM (quota: elke run kost lijstoperaties en tot MAX_KOSTENCHECKS kostenchecks, platformbreed 2.880 per
 * dag). De aanleiding komt uit de body en is dus niet te vertrouwen; de rem geldt voor ELKE aanleiding, behalve
 * als de server de uitzondering zelf kan bewijzen:
 *   koppelen       de koppeling is vers (KOPPELING_VERS_MINUTEN) en sinds die koppeling liep er nog geen run;
 *   mcc_gewijzigd  het MCC van de koppeling verschilt van dat van de laatste run (laatste_run_mcc).
 * Zonder stand (migratie 124 niet gedraaid, of een leesfout) fail closed: alleen koppelen met een verse
 * koppeling, en ook dan hoogstens eens per KNOP_REM_MINUTEN per serverproces; anders `geen_geheugen`.
 */
export async function automatischNaKoppelen(
  db: SupabaseClient,
  agencyId: string,
  aanleiding: Exclude<Aanleiding, "nacht">,
  gebruikerId: string | null,
  opties: { deps?: OntdekDeps; nu?: Date; deadlineMs?: number } = {},
): Promise<OntdekUitkomst> {
  const deps = opties.deps ?? {};
  const nu = opties.nu ?? new Date();
  const deadline = opties.deadlineMs ?? Date.now() + 100_000;
  try {
    let slug: string | null;
    try {
      slug = await (deps.bureauSlug ?? leesBureauSlug)(db, agencyId);
    } catch {
      return { ok: false, reden: "database_fout" };
    }
    if (isDemoBureau(slug)) return { ok: false, reden: "demo_bureau" };

    const cred = await (deps.credentials ?? bureauGoogleCredentials)(db, agencyId);
    if (!cred.ok) return { ok: false, reden: "koppeling", error: cred.error, status: cred.status };

    const s = await (deps.leesStand ?? leesOntdekStand)(db, agencyId);
    const stand = s.ok ? s.stand : null;
    const remMs = KNOP_REM_MINUTEN * 60_000;
    const binnen = (iso: string | null | undefined, ms: number) => {
      if (!iso) return false;
      const sinds = nu.getTime() - Date.parse(iso);
      return Number.isFinite(sinds) && sinds >= 0 && sinds < ms;
    };
    let koppelMoment: string | null | undefined;
    const verseKoppeling = async () => {
      if (koppelMoment === undefined) {
        try { koppelMoment = await (deps.koppelMoment ?? leesKoppelMoment)(db, agencyId); } catch { koppelMoment = null; }
      }
      return binnen(koppelMoment, KOPPELING_VERS_MINUTEN * 60_000) ? koppelMoment : null;
    };
    if (!s.ok) {
      const recent = deps.recenteRuns ?? RECENTE_RUNS;
      const vorige = recent.get(agencyId);
      const vers = aanleiding === "koppelen" ? await verseKoppeling() : null;
      if (!vers) return { ok: false, reden: s.ontbreekt ? "geen_geheugen" : "database_fout" };
      if (vorige !== undefined && nu.getTime() - vorige >= 0 && nu.getTime() - vorige < remMs) return { ok: false, reden: "te_vroeg" };
      recent.set(agencyId, nu.getTime());
    } else {
      // De rem kijkt naar de laatste POGING (ook een die op MCC kiezen of een Google-fout bleef staan), niet alleen
      // naar de laatste geslaagde run: anders kost elke klik op een bureau dat blijft hangen een volle ronde.
      const laatst = laatsteVan(stand?.laatsteRunAt, stand?.laatstePogingAt);
      if (binnen(laatst, remMs)) {
        const laatstMcc = laatst && laatst === (stand?.laatstePogingAt ?? null) ? stand?.laatstePogingMcc ?? null : stand?.laatsteRunMcc ?? null;
        let uitzondering = false;
        if (aanleiding === "koppelen") {
          const vers = await verseKoppeling();
          uitzondering = !!vers && Date.parse(laatst!) < Date.parse(vers);
        } else if (aanleiding === "mcc_gewijzigd") {
          uitzondering = laatstMcc !== (cred.mcc ?? null);
        }
        if (!uitzondering) return { ok: false, reden: "te_vroeg" };
      }
      // De poging vastleggen vóór er iets naar Google gaat: ook een uitkomst die niets wegschrijft (MCC kiezen,
      // geen accountlijst), en een tweede klik die tegelijk binnenkomt, valt dan onder de rem.
      await zetPogingVeilig(deps, db, agencyId, { nu, mcc: cred.mcc });
    }
    const bewustGeen = !!stand && stand.mccBron === "gebruiker" && stand.mcc === null;
    if (!cred.mcc && !bewustGeen) {
      // Het callback-budget (8 s) kan op zijn geweest; hier met meer tijd, binnen dezelfde deadline.
      const budgetMs = Math.max(1_000, Math.min(60_000, deadline - Date.now() - 30_000));
      const u: MccUitkomst = await (deps.bepaal ?? bepaalMccNaKoppelen)(db, agencyId, null, { ...deps, budgetMs });
      if (u === "kiezen" || u === "vorige_onbereikbaar" || u === "meer_bureaus") return { ok: false, reden: "mcc_kiezen" };
      if (u === "onbekend") return { ok: false, reden: "google_fout", error: "Google gaf nu geen accountlijst" };
      // automatisch: het MCC staat (ontdek leest de credentials opnieuw); geen: verder zonder MCC.
    }
    return await ontdekGoogleAccounts(db, agencyId, { aanleiding, gebruikerId, nu, deadlineMs: deadline, deps });
  } catch {
    return { ok: false, reden: "database_fout" };
  }
}

// ── Instellingen: de gemarkeerde klanten (GET automatisch) ──────────────────

export interface AutomatischOverzicht {
  geheugen: boolean;
  stand: OntdekStand | null;
  gemarkeerd: { clientId: string; naam: string; customerId: string; stand: GeheugenStand; bron: "automatisch" | "gebruiker" }[];
}

/** Alleen de database: de stand en de eigen klanten die de sync overslaat. Gooit nooit. */
export async function leesAutomatischOverzicht(db: SupabaseClient, agencyId: string): Promise<AutomatischOverzicht> {
  const g = await leesGeheugen(db, agencyId);
  if (!g.ok) return { geheugen: false, stand: null, gemarkeerd: [] };
  const s = await leesOntdekStand(db, agencyId);
  let eigen: { clientId: string; naam: string; externId: string }[] = [];
  try { eigen = await eigenGoogleKlanten(db, agencyId); } catch { eigen = []; }
  const gemarkeerd = eigen
    .map((k) => ({ k, r: g.perId.get(k.externId) }))
    .filter((x) => x.r && (UIT_DE_SYNC as readonly string[]).includes(x.r.stand))
    .map(({ k, r }) => ({ clientId: k.clientId, naam: k.naam, customerId: k.externId, stand: r!.stand, bron: r!.bron }))
    .sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
  return { geheugen: true, stand: s.ok ? s.stand : null, gemarkeerd };
}

// ── De nacht (GET /api/cron/google-ontdekking) ──────────────────────────────

export interface NachtBureau {
  agencyId: string;
  ok: boolean;
  reden?: string;
  toegevoegd: number;
  nietActief: number;
  verdwenen: number;
  gesloten: number;
  hersteld: number;
  nietGecontroleerd: number;
  verdachtVerdwenen: number;
  kostenchecks: number;
}

export interface NachtUitkomst {
  ok: boolean;
  error?: string;
  droog: boolean;
  bureaus: NachtBureau[];
  /** Niet meer aan de beurt (tijd op, of de quota op): morgen eerst, want de volgorde is op laatste run. */
  doorgeschoven: string[];
  overgeslagenDemo: number;
  kostenchecks: number;
  /** Alle Google-operaties van de ontdekking (lijsten plus kostenchecks), hoogstens MAX_ONTDEK_OPERATIES_PER_NACHT. */
  operaties?: number;
}

/** Geen nieuw bureau meer na zoveel ms (maxDuration van de route is 300 s). */
export const NACHT_STOP_MS = 240_000;
/** Per bureau zoveel tijd voor de ontdekking. */
export const NACHT_BUDGET_PER_BUREAU_MS = 45_000;

const leeg = (agencyId: string, ok: boolean, reden?: string): NachtBureau => ({
  agencyId, ok, ...(reden ? { reden } : {}), toegevoegd: 0, nietActief: 0, verdwenen: 0, gesloten: 0, hersteld: 0, nietGecontroleerd: 0, verdachtVerdwenen: 0, kostenchecks: 0,
});

/**
 * De nacht: elk bureau met een ACTIEVE Google-koppeling, demobureaus niet, na elkaar, het langst niet gedraaide
 * eerst. Een fout bij het ene bureau stopt de andere niet. Platformbreed hoogstens MAX_KOSTENCHECKS_PER_NACHT
 * kostenchecks; een RESOURCE_EXHAUSTED stopt de rest. Raakt het MCC nooit. Geen namen of klantnummers in de
 * uitkomst.
 */
export async function ontdekAlleBureaus(
  db: SupabaseClient,
  opties: { agencyId?: string | null; droog?: boolean; nu?: Date } = {},
  deps: { ontdek?: typeof ontdekGoogleAccounts; ontdekDeps?: OntdekDeps; klok?: () => number } = {},
): Promise<NachtUitkomst> {
  const droog = opties.droog === true;
  const klok = deps.klok ?? Date.now;
  const start = klok();
  const { data, error } = await db.from("agency_connections").select("agency_id, status").eq("provider", "google_ads").eq("status", "actief");
  if (error) return { ok: false, error: "agency_connections niet leesbaar", droog, bureaus: [], doorgeschoven: [], overgeslagenDemo: 0, kostenchecks: 0 };
  let ids = [...new Set(((data ?? []) as { agency_id: string; status: string }[]).filter((r) => r.status === "actief").map((r) => String(r.agency_id)))];
  if (opties.agencyId) ids = ids.filter((id) => id === opties.agencyId);

  // Demobureaus overslaan (slug). Leesfout: dan geen enkel bureau (liever niets dan een demo vullen).
  let overgeslagenDemo = 0;
  if (ids.length > 0) {
    const { data: ag, error: agFout } = await db.from("agencies").select("id, slug").in("id", ids);
    if (agFout) return { ok: false, error: "agencies niet leesbaar", droog, bureaus: [], doorgeschoven: [], overgeslagenDemo: 0, kostenchecks: 0 };
    const demo = new Set(((ag ?? []) as { id: string; slug: string | null }[]).filter((a) => isDemoBureau(a.slug)).map((a) => String(a.id)));
    overgeslagenDemo = ids.filter((id) => demo.has(id)).length;
    ids = ids.filter((id) => !demo.has(id));
  }
  const laatste = await leesLaatsteRuns(db);
  ids.sort((a, b) => {
    const la = laatste.get(a) ?? "", lb = laatste.get(b) ?? "";
    return la === lb ? a.localeCompare(b) : la < lb ? -1 : 1; // nooit gedraaid ("") eerst
  });

  const bureaus: NachtBureau[] = [];
  const doorgeschoven: string[] = [];
  let checks = 0;
  let operaties = 0;
  let quotaOp = false;
  for (const agencyId of ids) {
    // Kostenchecks en ALLE Google-operaties (lijsten plus checks) apart begrensd. Een bureau start alleen als zijn
    // duurste lijst (zonder MCC: LIJST_MAX_OPERATIES) nog in het operatiebudget past.
    const over = MAX_KOSTENCHECKS_PER_NACHT - checks;
    const opsOver = MAX_ONTDEK_OPERATIES_PER_NACHT - operaties;
    if (quotaOp || klok() - start > NACHT_STOP_MS || over <= 0 || opsOver < LIJST_MAX_OPERATIES) { doorgeschoven.push(agencyId); continue; }
    try {
      const u = await (deps.ontdek ?? ontdekGoogleAccounts)(db, agencyId, {
        aanleiding: "nacht", droog, nu: opties.nu, budgetMs: NACHT_BUDGET_PER_BUREAU_MS, maxKostenchecks: over, maxOperaties: opsOver, deps: deps.ontdekDeps,
      });
      if (!u.ok) { operaties += u.operaties ?? 0; bureaus.push(leeg(agencyId, false, u.reden)); continue; }
      checks += u.kostenchecks;
      operaties += u.kostenchecks + u.lijstOperaties;
      if (u.quotaOp) quotaOp = true;
      bureaus.push({
        agencyId, ok: true, toegevoegd: u.toegevoegd.length, nietActief: u.nietActief, verdwenen: u.verdwenen, gesloten: u.gesloten,
        hersteld: u.hersteld, nietGecontroleerd: u.nietGecontroleerd, verdachtVerdwenen: u.verdachtVerdwenen, kostenchecks: u.kostenchecks,
      });
    } catch {
      bureaus.push(leeg(agencyId, false, "fout"));
    }
  }
  const zonderGeheugen = bureaus.filter((b) => b.reden === "geen_geheugen").length;
  if (zonderGeheugen > 0) console.warn(`[google-ontdekking] ${zonderGeheugen} bureau(s) overgeslagen: migratie 124 ontbreekt`);
  return { ok: true, droog, bureaus, doorgeschoven, overgeslagenDemo, kostenchecks: checks, operaties };
}
