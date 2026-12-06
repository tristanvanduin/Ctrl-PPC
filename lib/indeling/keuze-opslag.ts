// Waar de indeling per klant (en straks per bureau) staat: dashboard_indelingen (migratie 119) als
// die er is, en anders app_settings, zoals in fase 1 en 2.
//
// ── TWEE BRONNEN, ÉÉN LEZER ─────────────────────────────────────────────────
//
// Migratie 119 is klaargezet maar draait pas met akkoord van de eigenaar. De code moet dus werken
// zonder de tabel (dan alleen app_settings, precies zoals nu) en met (dan schrijft hij nieuwe versies
// in de tabel, en leest hij eerst daar). Bestaande keuzes uit app_settings blijven gelden tot er voor
// die klant een rij in de tabel staat: niemand hoeft na de migratie opnieuw te kiezen, en er hoeft
// niets overgezet te worden. Alle lezers (de route, de bulklijst, de proefmeting) gaan hierlangs,
// zodat geen van drieën een keuze mist die de ander wel ziet.
//
// ── app_settings (fase 1 en 2) ──────────────────────────────────────────────
//
// Eén rij PER KLANT (dashboard_sjabloon:<client_id>) en niet één rij met een object voor iedereen:
// twee mensen die tegelijk voor twee klanten kiezen, overschrijven elkaar dan niet. Schrijven kan
// alleen met de service-rol (migratie 115). Lezen kan elke ingelogde gebruiker buiten de app om, van
// elk bureau: een klant-id, een sjabloonnaam en wanneer. Bewust NIET wie koos (een gebruikers-id in
// een tabel die elk bureau leest, zegt een ander bureau wie hier werkt). Dat staat in de tabel wel.
//
// ── dashboard_indelingen (fase 3) ───────────────────────────────────────────
//
// Alleen toevoegen: elke keuze is een nieuwe rij, de hoogste versie per (bureau, klant, tab) geldt,
// de oude blijven onzichtbaar bewaard (later een herstelknop). client_id null is de bureaustandaard.
// Lezen gaat ook in de tabel via RLS per bureau en klant; schrijven alleen de service-rol, dus alleen
// via de route na de rechten- en de pakkettoets. Een klant zonder bureau (accounts.agency_id leeg)
// kan geen rij in de tabel krijgen en blijft in app_settings: alleen het platform raakt hem aan.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { BlokId } from "./catalogus";
import { leesIndeling } from "./valideer";

export const KEUZE_VOORVOEGSEL = "dashboard_sjabloon:";
export const INDELING_TABEL = "dashboard_indelingen";
/** Nu alleen het Overzicht (de check in migratie 119 staat ook alleen deze waarde toe). */
export const INDELING_TAB = "overzicht";

export const keuzeSleutel = (clientId: string): string => `${KEUZE_VOORVOEGSEL}${clientId}`;

export interface OpgeslagenKeuze {
  sjabloon: SjabloonId;
  /** ISO-tijdstip van de keuze. */
  gekozenOp: string | null;
  /** Eigen blokken (fase 4); null = het sjabloon volgen. In app_settings altijd null. */
  blokken: readonly BlokId[] | null;
  /** Waar hij vandaan kwam: voor de proefrun en de foutzoeker, niet voor de weergave. */
  bron: "tabel" | "app_settings";
}

/** De waarde uit de app_settings-rij, of null als hij er niet (meer) als geldige keuze staat. Een
 *  onbekend sjabloon (een naam die later vervalt) telt als "niets gekozen", niet als fout. */
export function keuzeUitWaarde(value: unknown): OpgeslagenKeuze | null {
  const v = value as { sjabloon?: unknown; gekozen_op?: unknown } | null;
  if (!v || !isSjabloonId(v.sjabloon)) return null;
  return { sjabloon: v.sjabloon, gekozenOp: typeof v.gekozen_op === "string" ? v.gekozen_op : null, blokken: null, bron: "app_settings" };
}

/** De app_settings-rij zoals hij geschreven wordt. Zonder gebruikers-id: zie de kop. */
export function keuzeRij(clientId: string, sjabloon: SjabloonId, nu: string): { key: string; value: Record<string, unknown>; updated_at: string } {
  return { key: keuzeSleutel(clientId), value: { sjabloon, gekozen_op: nu }, updated_at: nu };
}

// ── Bestaat de tabel? ───────────────────────────────────────────────────────

/** De fout die PostgREST of Postgres geeft voor een tabel die er niet is. */
export function ontbreektTabel(fout: { code?: unknown; message?: unknown } | null | undefined): boolean {
  if (!fout) return false;
  if (fout.code === "42P01" || fout.code === "PGRST205") return true;
  return /does not exist|could not find the table/i.test(String(fout.message ?? ""));
}

// Eenmaal gezien blijft de tabel er (een migratie draait niet terug); "nog niet" wordt na een minuut
// opnieuw gevraagd, zodat de route na het draaien van 119 vanzelf overgaat zonder herstart.
let tabelGezien = false;
let nietGezienTot = 0;
const OPNIEUW_NA_MS = 60_000;

/** Of dashboard_indelingen er is. Een andere fout dan "bestaat niet" gooit: dat is geen "nee". */
export async function indelingTabelBestaat(db: SupabaseClient): Promise<boolean> {
  if (tabelGezien) return true;
  if (Date.now() < nietGezienTot) return false;
  const { error } = await db.from(INDELING_TABEL).select("id").limit(1);
  if (!error) { tabelGezien = true; return true; }
  if (ontbreektTabel(error)) { nietGezienTot = Date.now() + OPNIEUW_NA_MS; return false; }
  throw new Error(`${INDELING_TABEL}: ${error.message}`);
}

/** Voor de tests: vergeet wat er over de tabel bekend is. */
export function vergeetTabelstand(): void {
  tabelGezien = false;
  nietGezienTot = 0;
}

// ── Lezen ───────────────────────────────────────────────────────────────────

interface TabelRij { agency_id: unknown; client_id: unknown; versie: unknown; sjabloon: unknown; blokken: unknown; created_at: unknown }

/**
 * Per sleutel de rij met de hoogste versie. In JavaScript en niet met een order op de query: zo hangt
 * de uitkomst niet af van hoe de database (of een nagebootste) getallen sorteert.
 */
export function nieuwstePerSleutel<T extends { versie: unknown }>(rijen: readonly T[], sleutel: (r: T) => string): Map<string, T> {
  const uit = new Map<string, T>();
  for (const r of rijen) {
    const k = sleutel(r);
    const huidig = uit.get(k);
    if (!huidig || Number(r.versie) > Number(huidig.versie)) uit.set(k, r);
  }
  return uit;
}

function keuzeUitTabelRij(r: TabelRij): OpgeslagenKeuze | null {
  const i = leesIndeling(r.sjabloon, r.blokken);
  if (!i) return null;
  return { sjabloon: i.sjabloon, gekozenOp: typeof r.created_at === "string" ? r.created_at : null, blokken: i.blokken, bron: "tabel" };
}

const KOLOMMEN = "agency_id, client_id, versie, sjabloon, blokken, created_at";

/** De keuzes van deze klanten: eerst de tabel, dan app_settings. Een klant zonder keuze staat er niet in. */
export async function leesKeuzes(db: SupabaseClient, clientIds: readonly string[]): Promise<{ keuzes: Map<string, OpgeslagenKeuze>; error: string | null }> {
  const keuzes = new Map<string, OpgeslagenKeuze>();
  if (clientIds.length === 0) return { keuzes, error: null };
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { keuzes, error: (e as Error).message }; }
  // In stukken: een .in() met honderden sleutels wordt een te lange URL.
  for (let i = 0; i < clientIds.length; i += 100) {
    const deel = clientIds.slice(i, i + 100);
    if (metTabel) {
      const { data, error } = await db.from(INDELING_TABEL).select(KOLOMMEN).eq("tab", INDELING_TAB).in("client_id", deel);
      if (error) return { keuzes, error: error.message };
      for (const [id, r] of nieuwstePerSleutel((data ?? []) as TabelRij[], (r) => String(r.client_id))) {
        const k = keuzeUitTabelRij(r);
        if (k) keuzes.set(id, k);
      }
    }
    // De terugval: wat in fase 1 en 2 gekozen is en nog geen rij in de tabel heeft.
    const rest = deel.filter((id) => !keuzes.has(id));
    if (rest.length === 0) continue;
    const { data, error } = await db.from("app_settings").select("key, value").in("key", rest.map(keuzeSleutel));
    if (error) return { keuzes, error: error.message };
    for (const r of (data ?? []) as Array<{ key: string; value: unknown }>) {
      const k = keuzeUitWaarde(r.value);
      if (k) keuzes.set(r.key.slice(KEUZE_VOORVOEGSEL.length), k);
    }
  }
  return { keuzes, error: null };
}

/** De bureaustandaard per bureau (client_id null). Zonder de tabel: geen enkele (fase 5 bouwt erop). */
export async function leesBureaustandaarden(db: SupabaseClient, agencyIds: readonly string[]): Promise<{ standaarden: Map<string, OpgeslagenKeuze>; error: string | null }> {
  const standaarden = new Map<string, OpgeslagenKeuze>();
  const ids = [...new Set(agencyIds.filter(Boolean))];
  if (ids.length === 0) return { standaarden, error: null };
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return { standaarden, error: (e as Error).message }; }
  if (!metTabel) return { standaarden, error: null };
  const { data, error } = await db.from(INDELING_TABEL).select(KOLOMMEN).eq("tab", INDELING_TAB).is("client_id", null).in("agency_id", ids);
  if (error) return { standaarden, error: error.message };
  for (const [id, r] of nieuwstePerSleutel((data ?? []) as TabelRij[], (r) => String(r.agency_id))) {
    const k = keuzeUitTabelRij(r);
    if (k) standaarden.set(id, k);
  }
  return { standaarden, error: null };
}

// ── Schrijven ───────────────────────────────────────────────────────────────

export interface TeSchrijven {
  clientId: string;
  sjabloon: SjabloonId;
  /** Eigen blokken, al door valideerIndeling; null = het sjabloon volgen. */
  blokken?: readonly BlokId[] | null;
}

/**
 * Schrijft de keuzes. Met de tabel een nieuwe versie per klant met een bureau (alleen toevoegen);
 * zonder tabel, of voor een klant zonder bureau, de app_settings-rij zoals in fase 1 en 2.
 * Eigen blokken passen niet in app_settings: dan een fout, en niets geschreven.
 */
export async function schrijfKeuzes(
  db: SupabaseClient,
  keuzes: readonly TeSchrijven[],
  ctx: { bureauVan: ReadonlyMap<string, string | null>; door: string | null },
): Promise<string | null> {
  if (keuzes.length === 0) return null;
  let metTabel: boolean;
  try { metTabel = await indelingTabelBestaat(db); } catch (e) { return (e as Error).message; }
  const inTabel = metTabel ? keuzes.filter((k) => ctx.bureauVan.get(k.clientId)) : [];
  const inInstellingen = keuzes.filter((k) => !inTabel.includes(k));
  const zonderPlek = inInstellingen.find((k) => k.blokken && k.blokken.length > 0);
  if (zonderPlek) {
    return metTabel
      ? `klant ${zonderPlek.clientId} heeft geen bureau: een eigen indeling kan alleen bij een klant van een bureau`
      : "een eigen indeling vraagt de tabel dashboard_indelingen (migratie 119), en die is er nog niet";
  }
  const nu = new Date().toISOString();
  if (inTabel.length > 0) {
    // De versie geeft de database (een identity-kolom): twee gelijktijdige keuzes voor dezelfde klant
    // krijgen elk een eigen, oplopend nummer, en de laatste wint zonder dat de eerste verdwijnt.
    const { error } = await db.from(INDELING_TABEL).insert(inTabel.map((k) => ({
      agency_id: ctx.bureauVan.get(k.clientId),
      client_id: k.clientId,
      tab: INDELING_TAB,
      sjabloon: k.sjabloon,
      blokken: k.blokken && k.blokken.length > 0 ? [...k.blokken] : null,
      aangemaakt_door: ctx.door,
    })));
    if (error) return error.message;
  }
  if (inInstellingen.length > 0) {
    const { error } = await db.from("app_settings").upsert(inInstellingen.map((k) => keuzeRij(k.clientId, k.sjabloon, nu)), { onConflict: "key" });
    if (error) return error.message;
  }
  return null;
}
