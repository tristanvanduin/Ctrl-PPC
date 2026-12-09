// Het geheugen van de automatische Google-ontdekking (migratie 124, GEDRAAID op 9 december 2026): per bureau en account
// wat er automatisch of door een mens besloten is, en per bureau de stand van de laatste run. Klein en
// zonder Google-import, zodat lib/tenancy/klanten.ts (synckandidaten) het filter kan lezen zonder de
// Google-client mee te slepen. De regels staan in lib/tenancy/google-automatisch.ts.
//
// Geen functie hier gooit. Een ontbrekende tabel (124 niet gedraaid) is `ontbreekt: true`; de aanroeper
// kiest dan de beperkte modus (fail closed: liever niets toevoegen dan een bewuste keuze negeren).
//
// EEN AUTOMATISCHE SCHRIJFACTIE OVERSCHRIJFT NOOIT EEN KEUZE VAN EEN MENS. Tussen het lezen van het
// geheugen en het schrijven liggen tot tientallen seconden kostenchecks; klikt een beheerder in die tijd
// "Niet automatisch toevoegen" of "Uitzetten", dan mag de run die keuze niet wegschrijven. Daarom schrijft
// de automatische modus (schrijfGeheugen met modus "automatisch") een nieuwe rij met INSERT ... ON CONFLICT
// DO NOTHING, en een bestaande rij met een update die een beschermde rij (bron gebruiker, stand
// overgeslagen of uitgezet) niet raakt. Alleen de modus "gebruiker" (de knoppen) overschrijft.

import type { SupabaseClient } from "@supabase/supabase-js";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";

export type GeheugenStand = "toegevoegd" | "niet_actief" | "overgeslagen" | "uitgezet" | "verdwenen" | "gesloten";
export type GeheugenBron = "automatisch" | "gebruiker";
export type GeheugenReden = "status" | "testaccount" | "geen_kosten" | "gesloten" | "niet_onder_mcc" | "verwijderd" | "kostenfout";
export type MccReden = "enige" | "hoogste" | "meeste_klanten";
export type Aanleiding = "koppelen" | "mcc_gewijzigd" | "handmatig" | "nacht";

export interface GeheugenRij {
  agencyId: string;
  customerId: string;
  stand: GeheugenStand;
  bron: GeheugenBron;
  reden: GeheugenReden | null;
  naam: string | null;
  googleStatus: string | null;
  kosten90dMicros: number | null;
  kostenGecontroleerdAt: string | null;
  bijgewerktAt?: string | null;
  bijgewerktDoor?: string | null;
}

/** Deze klanten slaat de nachtsync over (de rij in accounts blijft: historie, zijbalk). */
export const UIT_DE_SYNC: readonly GeheugenStand[] = ["uitgezet", "verdwenen", "gesloten"];

/** Een keuze van een mens die de automatische stap nooit overschrijft. */
export function isBeschermd(rij: Pick<GeheugenRij, "stand" | "bron"> | null | undefined): boolean {
  return !!rij && rij.bron === "gebruiker" && (rij.stand === "overgeslagen" || rij.stand === "uitgezet");
}

// De tabellen staan letterlijk in elke .from( (lib/terugtest/__tijdregels_dekking_test.ts eist letterlijke namen).
const KOLOMMEN = "agency_id, customer_id, stand, bron, reden, naam, google_status, kosten_90d_micros, kosten_gecontroleerd_at, bijgewerkt_at, bijgewerkt_door";
const BLOK = 1000;
const MAX_BLOKKEN = 50;

type Db = SupabaseClient;
type Fout = { code?: unknown; message?: unknown } | null;

function rijUitDb(r: Record<string, unknown>): GeheugenRij {
  const getal = (v: unknown) => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    agencyId: String(r.agency_id ?? ""),
    customerId: String(r.customer_id ?? ""),
    stand: r.stand as GeheugenStand,
    bron: r.bron as GeheugenBron,
    reden: (r.reden ?? null) as GeheugenReden | null,
    naam: r.naam == null ? null : String(r.naam),
    googleStatus: r.google_status == null ? null : String(r.google_status),
    kosten90dMicros: getal(r.kosten_90d_micros),
    kostenGecontroleerdAt: r.kosten_gecontroleerd_at == null ? null : String(r.kosten_gecontroleerd_at),
    bijgewerktAt: r.bijgewerkt_at == null ? null : String(r.bijgewerkt_at),
    bijgewerktDoor: r.bijgewerkt_door == null ? null : String(r.bijgewerkt_door),
  };
}

function rijNaarDb(r: GeheugenRij, nu: string): Record<string, unknown> {
  return {
    agency_id: r.agencyId,
    customer_id: r.customerId,
    stand: r.stand,
    bron: r.bron,
    reden: r.reden,
    naam: r.naam == null ? null : r.naam.slice(0, 200),
    google_status: r.googleStatus,
    kosten_90d_micros: r.kosten90dMicros == null ? null : Math.max(0, Math.round(r.kosten90dMicros)),
    kosten_gecontroleerd_at: r.kostenGecontroleerdAt,
    bijgewerkt_at: nu,
    bijgewerkt_door: r.bijgewerktDoor ?? null,
  };
}

export type GeheugenLezing = { ok: true; perId: Map<string, GeheugenRij> } | { ok: false; ontbreekt: boolean };

/**
 * Het geheugen van één bureau, of alleen van `ids`. In blokken van 1000 (de max-rows van PostgREST), harde
 * grens 50 blokken. Gooit nooit.
 */
export async function leesGeheugen(db: Db, agencyId: string, opties: { ids?: readonly string[] } = {}): Promise<GeheugenLezing> {
  const perId = new Map<string, GeheugenRij>();
  try {
    if (opties.ids) {
      const ids = opties.ids.filter((id) => /^\d{10}$/.test(id));
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await db.from("google_account_keuzes").select(KOLOMMEN).eq("agency_id", agencyId).in("customer_id", ids.slice(i, i + 200));
        if (error) return { ok: false, ontbreekt: ontbreektTabel(error as Fout) };
        for (const r of (data ?? []) as Record<string, unknown>[]) perId.set(String(r.customer_id), rijUitDb(r));
      }
      return { ok: true, perId };
    }
    for (let blok = 0; blok < MAX_BLOKKEN; blok++) {
      const { data, error } = await db.from("google_account_keuzes").select(KOLOMMEN).eq("agency_id", agencyId)
        .order("customer_id", { ascending: true }).range(blok * BLOK, blok * BLOK + BLOK - 1);
      if (error) return { ok: false, ontbreekt: ontbreektTabel(error as Fout) };
      const rijen = (data ?? []) as Record<string, unknown>[];
      for (const r of rijen) perId.set(String(r.customer_id), rijUitDb(r));
      if (rijen.length < BLOK) return { ok: true, perId };
    }
    // Meer dan 50.000 rijen voor één bureau: niet volledig gelezen, dus niet vertrouwen.
    return { ok: false, ontbreekt: false };
  } catch {
    return { ok: false, ontbreekt: false };
  }
}

export type GeheugenSchrijf = { ok: boolean; ontbreekt?: boolean };

/**
 * Schrijft rijen weg. Gooit nooit.
 *   modus "gebruiker": upsert op (agency_id, customer_id); een keuze van een mens gaat altijd voor.
 *   modus "automatisch": nieuwe rijen met ON CONFLICT DO NOTHING; rijen in `bestaand` (gelezen aan het begin
 *     van de run) met een update die een beschermde rij niet raakt (zie de kop).
 */
export async function schrijfGeheugen(
  db: Db,
  rijen: readonly GeheugenRij[],
  opties: { modus: "gebruiker" | "automatisch"; bestaand?: ReadonlySet<string>; nu?: Date },
): Promise<GeheugenSchrijf> {
  if (rijen.length === 0) return { ok: true };
  const nu = (opties.nu ?? new Date()).toISOString();
  let ok = true;
  try {
    if (opties.modus === "gebruiker") {
      for (let i = 0; i < rijen.length; i += 200) {
        const { error } = await db.from("google_account_keuzes").upsert(rijen.slice(i, i + 200).map((r) => rijNaarDb(r, nu)), { onConflict: "agency_id,customer_id" });
        if (error) return { ok: false, ontbreekt: ontbreektTabel(error as Fout) };
      }
      return { ok: true };
    }
    const bestaand = opties.bestaand ?? new Set<string>();
    const nieuw = rijen.filter((r) => !bestaand.has(r.customerId));
    const oud = rijen.filter((r) => bestaand.has(r.customerId));
    for (let i = 0; i < nieuw.length; i += 200) {
      const { error } = await db.from("google_account_keuzes").upsert(nieuw.slice(i, i + 200).map((r) => rijNaarDb(r, nu)), { onConflict: "agency_id,customer_id", ignoreDuplicates: true });
      if (error) return { ok: false, ontbreekt: ontbreektTabel(error as Fout) };
    }
    for (const r of oud) {
      const { agency_id: _a, customer_id: _c, ...rest } = rijNaarDb(r, nu);
      const { error } = await db.from("google_account_keuzes").update(rest)
        .eq("agency_id", r.agencyId).eq("customer_id", r.customerId)
        .or("bron.eq.automatisch,stand.not.in.(overgeslagen,uitgezet)");
      if (error) { ok = false; if (ontbreektTabel(error as Fout)) return { ok: false, ontbreekt: true }; }
    }
    return { ok };
  } catch {
    return { ok: false };
  }
}

/**
 * Alle (bureau, account)-paren die de sync overslaat, als "agency|customer". Gooit nooit; ontbrekende tabel
 * of leesfout: `ok: false`, en dan filtert synckandidaten niets (het gedrag van vóór 124).
 */
export async function uitDeSyncPerBureau(db: Db): Promise<{ ok: true; sleutels: Set<string> } | { ok: false }> {
  const sleutels = new Set<string>();
  try {
    for (let blok = 0; blok < MAX_BLOKKEN; blok++) {
      const { data, error } = await db.from("google_account_keuzes").select("agency_id, customer_id, stand").in("stand", [...UIT_DE_SYNC])
        .order("agency_id", { ascending: true }).order("customer_id", { ascending: true }).range(blok * BLOK, blok * BLOK + BLOK - 1);
      if (error) return { ok: false };
      const rijen = (data ?? []) as Record<string, unknown>[];
      for (const r of rijen) sleutels.add(`${String(r.agency_id)}|${String(r.customer_id).replace(/\D/g, "")}`);
      if (rijen.length < BLOK) return { ok: true, sleutels };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

// ── De stand per bureau ─────────────────────────────────────────────────────

export interface OntdekStand {
  agencyId: string;
  mcc: string | null;
  mccBron: GeheugenBron | null;
  mccReden: MccReden | null;
  andereTopMccs: number;
  /** De laatste GESLAAGDE run: lijst gelezen en het geheugen weggeschreven. Leeg = nog nooit. */
  laatsteRunAt: string | null;
  /** Het MCC waarmee de laatste run draaide (null: zonder MCC). Zo kan de knoprem een echte MCC-wissel herkennen. */
  laatsteRunMcc: string | null;
  /**
   * De laatste POGING, ook een die faalde of op "MCC kiezen" bleef staan (een geslaagde run zet hem ook). De
   * knoprem kijkt hiernaar. Niet in de rij (oudere stand): null.
   */
  laatstePogingAt?: string | null;
  laatstePogingMcc?: string | null;
  /**
   * De bron van de MCC-keuze bij die poging (mcc_bron, als `mcc` toen gelijk was aan dat van de koppeling; anders
   * null). Zo ziet de knoprem ook een keuze die alleen in de bron verschilt: bewust "geen MCC" (null, gebruiker) na
   * een poging zonder MCC (null, geen bron).
   */
  laatstePogingMccBron?: GeheugenBron | null;
  aanleiding: Aanleiding | null;
  toegevoegd: number;
  nietActief: number;
  alKlant: number;
  anderBureau: number;
  verdwenen: number;
  gesloten: number;
  hersteld: number;
  nietGecontroleerd: number;
  /** De massarem van de laatste run: zoveel eigen klanten ontbraken, niets gemarkeerd. */
  verdachtVerdwenen: number;
  fout: string | null;
}

function standUitDb(r: Record<string, unknown>): OntdekStand {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    agencyId: String(r.agency_id ?? ""),
    mcc: r.mcc == null ? null : String(r.mcc),
    mccBron: (r.mcc_bron ?? null) as GeheugenBron | null,
    mccReden: (r.mcc_reden ?? null) as MccReden | null,
    andereTopMccs: n(r.andere_top_mccs),
    laatsteRunAt: r.laatste_run_at == null ? null : String(r.laatste_run_at),
    laatsteRunMcc: r.laatste_run_mcc == null ? null : String(r.laatste_run_mcc),
    laatstePogingAt: r.laatste_poging_at == null ? null : String(r.laatste_poging_at),
    laatstePogingMcc: r.laatste_poging_mcc == null ? null : String(r.laatste_poging_mcc),
    laatstePogingMccBron: (r.laatste_poging_mcc_bron ?? null) as GeheugenBron | null,
    aanleiding: (r.aanleiding ?? null) as Aanleiding | null,
    toegevoegd: n(r.toegevoegd), nietActief: n(r.niet_actief), alKlant: n(r.al_klant), anderBureau: n(r.ander_bureau),
    verdwenen: n(r.verdwenen), gesloten: n(r.gesloten), hersteld: n(r.hersteld), nietGecontroleerd: n(r.niet_gecontroleerd),
    verdachtVerdwenen: n(r.verdacht_verdwenen),
    fout: r.fout == null ? null : String(r.fout),
  };
}

export type StandLezing = { ok: true; stand: OntdekStand | null } | { ok: false; ontbreekt: boolean };

export async function leesOntdekStand(db: Db, agencyId: string): Promise<StandLezing> {
  try {
    const { data, error } = await db.from("google_ontdekking_stand").select("*").eq("agency_id", agencyId).maybeSingle();
    if (error) return { ok: false, ontbreekt: ontbreektTabel(error as Fout) };
    return { ok: true, stand: data ? standUitDb(data as Record<string, unknown>) : null };
  } catch {
    return { ok: false, ontbreekt: false };
  }
}

/** Het laatste van twee tijdstippen (ISO); null als geen van beide leesbaar is. */
export function laatsteVan(...tijden: (string | null | undefined)[]): string | null {
  let beste: string | null = null;
  for (const t of tijden) {
    if (!t || !Number.isFinite(Date.parse(t))) continue;
    if (beste === null || Date.parse(t) > Date.parse(beste)) beste = t;
  }
  return beste;
}

/**
 * De laatste run of poging per bureau, voor de volgorde van de nacht (nooit geprobeerd eerst; een bureau dat
 * steeds faalt of op MCC kiezen blijft staan, schuift zo achteraan: ook die uitkomsten leggen een poging vast).
 * Leesfout: lege kaart.
 */
export async function leesLaatsteRuns(db: Db): Promise<Map<string, string | null>> {
  const uit = new Map<string, string | null>();
  try {
    const { data, error } = await db.from("google_ontdekking_stand").select("agency_id, laatste_run_at, laatste_poging_at");
    if (error) return uit;
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      uit.set(String(r.agency_id), laatsteVan(r.laatste_run_at == null ? null : String(r.laatste_run_at), r.laatste_poging_at == null ? null : String(r.laatste_poging_at)));
    }
  } catch { /* lege kaart: dan op agency_id */ }
  return uit;
}

async function upsertStand(db: Db, rij: Record<string, unknown>): Promise<GeheugenSchrijf> {
  try {
    const { error } = await db.from("google_ontdekking_stand").upsert(rij, { onConflict: "agency_id" });
    if (error) return { ok: false, ontbreekt: ontbreektTabel(error as Fout) };
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/**
 * De tellers van de laatste run. Best-effort, gooit nooit. `geslaagd` false (het geheugen kon niet weggeschreven
 * worden): de tellers en de poging wel, laatste_run_at en laatste_run_mcc NIET (Instellingen toont dan de fout
 * van de poging, niet een geslaagde controle).
 */
export async function zetOntdekStand(
  db: Db,
  agencyId: string,
  deel: {
    aanleiding: Aanleiding; nu: Date; mcc: string | null; mccBron?: GeheugenBron | null; toegevoegd: number; nietActief: number; alKlant: number;
    anderBureau: number; verdwenen: number; gesloten: number; hersteld: number; nietGecontroleerd: number; verdachtVerdwenen: number; fout?: string | null;
    geslaagd?: boolean;
  },
): Promise<GeheugenSchrijf> {
  const nu = deel.nu.toISOString();
  return upsertStand(db, {
    agency_id: agencyId, ...(deel.geslaagd === false ? {} : { laatste_run_at: nu, laatste_run_mcc: deel.mcc }),
    laatste_poging_at: nu, laatste_poging_mcc: deel.mcc, laatste_poging_mcc_bron: deel.mccBron ?? null, aanleiding: deel.aanleiding,
    toegevoegd: deel.toegevoegd, niet_actief: deel.nietActief, al_klant: deel.alKlant, ander_bureau: deel.anderBureau,
    verdwenen: deel.verdwenen, gesloten: deel.gesloten, hersteld: deel.hersteld, niet_gecontroleerd: deel.nietGecontroleerd,
    verdacht_verdwenen: deel.verdachtVerdwenen,
    fout: deel.fout ? deel.fout.slice(0, 200) : null, bijgewerkt_at: deel.nu.toISOString(),
  });
}

/**
 * Alleen een poging vastleggen (geen tellers, geen laatste_run_at): de knoprem bij een run die niets wegschreef
 * (MCC kiezen, de lijst van Google mislukt). `aanleiding` en `fout` alleen als ze meegegeven zijn. Gooit nooit.
 */
export async function zetOntdekPoging(
  db: Db,
  agencyId: string,
  deel: { nu: Date; mcc: string | null; mccBron?: GeheugenBron | null; aanleiding?: Aanleiding; fout?: string | null },
): Promise<GeheugenSchrijf> {
  const nu = deel.nu.toISOString();
  return upsertStand(db, {
    agency_id: agencyId, laatste_poging_at: nu, laatste_poging_mcc: deel.mcc, laatste_poging_mcc_bron: deel.mccBron ?? null, bijgewerkt_at: nu,
    ...(deel.aanleiding ? { aanleiding: deel.aanleiding } : {}),
    ...(deel.fout !== undefined ? { fout: deel.fout ? deel.fout.slice(0, 200) : null } : {}),
  });
}

/** Hoe het MCC gekozen is. Best-effort, gooit nooit. `mcc` null met bron gebruiker = bewust geen MCC. */
export async function zetMccKeuze(
  db: Db,
  agencyId: string,
  keuze: { mcc: string | null; bron: GeheugenBron; reden: MccReden | null; andereTopMccs: number },
): Promise<GeheugenSchrijf> {
  return upsertStand(db, {
    agency_id: agencyId, mcc: keuze.mcc, mcc_bron: keuze.bron, mcc_reden: keuze.reden,
    andere_top_mccs: Math.max(0, Math.floor(keuze.andereTopMccs)), bijgewerkt_at: new Date().toISOString(),
  });
}
