// De OPSLAG van de uitsluitingszoekwoorden: een gedeelde lijst één keer, met de campagnes waaraan hij hangt ernaast.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// ads_negative_keywords was op 11 december 2026 255 MB (139 MB tabel, 117 MB indexen), 496.235 rijen (count(*);
// n_live_tup schat 491.235): een derde van de database. Gemeten (alleen SELECT): het is GEEN historie en GEEN stapeling per
// sync. Elke sync vervangt de rijen van de klant (replaceBatch, de primaire sleutel van migratie 022 houdt dubbelen buiten;
// 0 dode rijen). Per klant één synced_at (9 tot en met 11 december, door de wekelijkse laag); geen klant heeft er meer
// dan één, en geen lijstterm verschilt in synced_at tussen campagnes: per klant een actuele momentopname. De omvang komt
// uit het UITVOUWEN van de gedeelde lijsten: een lijst aan 40 campagnes stond 40 keer in de tabel, elke term met de
// campagnenaam erbij in de sleutel. 296.764 van de 496.235 rijen waren lijstrijen, maar er zijn maar 53.311 unieke
// lijsttermen (per klant, lijst, tekst en matchtype) en 395 koppelingen (lijst aan campagne). Eén klant had 174.375
// lijstrijen voor 20 lijsten; een andere 81.285 rijen voor 3.596 unieke termen.
//
// ── HOE ─────────────────────────────────────────────────────────────────────
//
// Met migratie 143 (GEDRAAID op 12 december 2026):
//   ads_negative_keywords_opslag  de losse uitsluitingen (campagne, advertentiegroep) zoals altijd, en de inhoud van elke
//                                 gedeelde lijst ÉÉN keer, met campaign_name '' (de sleutel van 022 blijft gelijk);
//   ads_negative_list_links       per klant welke lijst aan welke campagne hangt (ook de lijst op accountniveau, over de
//                                 campagnes waarvoor hij geldt: vouwAccountlijstUit);
//   ads_negative_keywords         een VIEW (security_invoker) die de lijsten weer per campagne uitvouwt: precies de rijen
//                                 en kolommen van vroeger. Elke lezer (de maandroute, de Second Opinion, de telling en de
//                                 functie van migratie 133, de terugtest) leest hem ongewijzigd; niemand had historie
//                                 nodig, want er was er nooit een (een momentopname, lib/terugtest/tijdgrens.ts).
//
// Zonder migratie 143 (de koppelingstabel bestaat niet) schrijft de sync zoals vroeger: uitgevouwen in
// ads_negative_keywords. De keuze maakt `opslagVorm` per sync met één lichte SELECT; elke andere fout dan "tabel bestaat
// niet" gooit (beter een mislukte dataset dan stil de verkeerde vorm).
//
// NIET ATOMAIR (review 11 december 2026). schrijfUitsluitingen schrijft twee tabellen na elkaar, zonder transactie: eerst
// de opslag, dan de koppelingen. Mislukt de tweede, dan toont de view tijdelijk de nieuwe lijsttermen met de OUDE
// koppelingen (een lijst die net aan een campagne hing of ervan af ging, staat dan nog verkeerd). De dataset is dan als
// mislukt gemarkeerd (replaceBatch en vervangOokLeeg gooien, ook bij een mislukt verwijderen), en de wekelijkse laag haalt
// hem de volgende nacht opnieuw op ("vorige poging mislukt"). Mislukt de eerste, dan zijn de koppelingen niet aangeraakt.
//
// uitgevouwenUitsluitingen is de view in TypeScript: de toets legt hem naast de oude uitvouwing, en de kettingtests
// lezen er de stand mee terug, ongeacht de vorm.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NegativeKeywordDbRow } from "../api/google-ads-negatives-transform";
import { ontbreektTabel } from "../util/ontbrekende-tabel";

/** De naam waaronder elke lezer de uitsluitingen leest: de tabel zonder migratie 143, de view met. */
export const UITSLUITINGEN_LEESNAAM = "ads_negative_keywords";
/** De fysieke tabel met migratie 143: losse uitsluitingen, en elke lijstterm één keer (campaign_name ''). */
export const UITSLUITINGEN_OPSLAG = "ads_negative_keywords_opslag";
/** De koppelingen lijst aan campagne (migratie 143). */
export const LIJSTKOPPELINGEN = "ads_negative_list_links";

export interface LijstKoppelingDbRow {
  client_id: string;
  list_name: string;
  campaign_name: string;
  synced_at: string;
}

const sleutel = (...delen: string[]): string => delen.join("\u0000");

/**
 * Van uitgevouwen rijen (zoals negativesToDbRows ze geeft) naar de opslag van migratie 143: de losse rijen ongewijzigd,
 * elke lijstterm één keer met campaign_name '', en de koppelingen (lijst, campagne) apart. Puur. Een lijstrij zonder
 * campagne komt niet voor (getSharedSetNegatives vouwt per koppeling uit, vouwAccountlijstUit over de campagnes); kwam
 * hij toch, dan telt hij als term van de lijst zonder koppeling, zoals hij in de oude vorm aan geen campagne hing.
 */
export function compacteUitsluitingen(rows: readonly NegativeKeywordDbRow[]): { rijen: NegativeKeywordDbRow[]; koppelingen: LijstKoppelingDbRow[] } {
  const rijen = new Map<string, NegativeKeywordDbRow>();
  const koppelingen = new Map<string, LijstKoppelingDbRow>();
  for (const r of rows) {
    if (r.level !== "shared_set") {
      rijen.set(sleutel(r.client_id, r.level, r.campaign_name, r.ad_group_name, r.list_name, r.keyword_text, r.match_type), r);
      continue;
    }
    const term: NegativeKeywordDbRow = { ...r, campaign_name: "", ad_group_name: "" };
    rijen.set(sleutel(r.client_id, "shared_set", "", "", r.list_name, r.keyword_text, r.match_type), term);
    if (r.campaign_name) {
      koppelingen.set(sleutel(r.client_id, r.list_name, r.campaign_name), { client_id: r.client_id, list_name: r.list_name, campaign_name: r.campaign_name, synced_at: r.synced_at });
    }
  }
  return { rijen: [...rijen.values()], koppelingen: [...koppelingen.values()] };
}

/**
 * De view ads_negative_keywords van migratie 143 in TypeScript: de losse rijen, en elke lijstterm per gekoppelde
 * campagne. Een lijstrij die al een campagne draagt (de oude vorm) blijft staan, zoals in de view. Puur.
 */
export function uitgevouwenUitsluitingen<R extends { client_id?: unknown; level?: unknown; campaign_name?: unknown; list_name?: unknown }>(
  rijen: readonly R[],
  koppelingen: readonly { client_id?: unknown; list_name?: unknown; campaign_name?: unknown }[],
): R[] {
  const perLijst = new Map<string, string[]>();
  for (const k of koppelingen) {
    const s = sleutel(String(k.client_id ?? ""), String(k.list_name ?? ""));
    perLijst.set(s, [...(perLijst.get(s) ?? []), String(k.campaign_name ?? "")]);
  }
  const uit: R[] = [];
  for (const r of rijen) {
    if (!(r.level === "shared_set" && (r.campaign_name ?? "") === "")) { uit.push(r); continue; }
    for (const campagne of perLijst.get(sleutel(String(r.client_id ?? ""), String(r.list_name ?? ""))) ?? []) uit.push({ ...r, campaign_name: campagne });
  }
  return uit;
}

export type OpslagVorm = "compact" | "uitgevouwen";

/** Migratie 143 gedraaid (de koppelingstabel bestaat): compact; anders de oude vorm. Een andere fout gooit. */
export async function opslagVorm(supabase: SupabaseClient): Promise<OpslagVorm> {
  const { error } = await supabase.from(LIJSTKOPPELINGEN).select("client_id").limit(1);
  if (!error) return "compact";
  if (ontbreektTabel(error)) return "uitgevouwen";
  throw new Error(`${LIJSTKOPPELINGEN}: niet te lezen, vorm van de uitsluitingen onbekend — ${error.message ?? String(error)}`);
}

type Vervang = (supabase: SupabaseClient, table: string, rows: Record<string, unknown>[], clientId: string) => Promise<number>;

/**
 * Schrijft de uitsluitingen van één klant. `vervang` is replaceBatch (geen rijen: de oude stand blijft, zoals altijd),
 * `vervangOokLeeg` wist ook bij nul rijen (de koppelingen: geen lijsten meer is geen lijsten meer). Geeft het aantal
 * UITGEVOUWEN rijen terug (zoals vroeger in de syncstatus), en de vorm.
 */
export async function schrijfUitsluitingen(
  supabase: SupabaseClient,
  rows: NegativeKeywordDbRow[],
  clientId: string,
  schrijf: { vervang: Vervang; vervangOokLeeg: Vervang },
): Promise<{ rijen: number; vorm: OpslagVorm; opgeslagen: number; koppelingen: number }> {
  const vorm = await opslagVorm(supabase);
  if (vorm === "uitgevouwen") {
    const n = await schrijf.vervang(supabase, UITSLUITINGEN_LEESNAAM, rows as unknown as Record<string, unknown>[], clientId);
    return { rijen: n, vorm, opgeslagen: n, koppelingen: 0 };
  }
  // Niets binnengekregen: niets aanraken (replaceBatch), ook de koppelingen niet, anders verdwijnen de lijsten uit de view.
  if (rows.length === 0) return { rijen: 0, vorm, opgeslagen: 0, koppelingen: 0 };
  const { rijen, koppelingen } = compacteUitsluitingen(rows);
  const opgeslagen = await schrijf.vervang(supabase, UITSLUITINGEN_OPSLAG, rijen as unknown as Record<string, unknown>[], clientId);
  const k = await schrijf.vervangOokLeeg(supabase, LIJSTKOPPELINGEN, koppelingen as unknown as Record<string, unknown>[], clientId);
  return { rijen: rows.length, vorm, opgeslagen, koppelingen: k };
}

// ── LEZEN VOOR DE CONFLICTDETECTOR (maandroute, categorie G) ────────────────
//
// De maandroute las ads_negative_keywords zonder range of paginering: PostgREST gaf hoogstens 1.000 rijen, en bij een
// groot account waren dat allemaal losse rijen (de view en de oude tabel geven die eerst), dus nooit een gedeelde lijst
// (review 11 december 2026). Nu alleen in de campagnes met een eigen zoekwoord (een uitsluiting blokkeert alleen in zijn
// eigen campagne; een lijst staat per gekoppelde campagne), gepagineerd met een UNIEKE volgorde (de sleutel van 022).
// Met 143 leest hij de opslag en de koppelingen apart en vouwt hij in TypeScript uit (uitgevouwenUitsluitingen): een
// gesorteerde pagina over de view zou per pagina de hele uitvouwing sorteren. Zonder 143 de tabel zelf (de sleutel geeft
// de volgorde). Hoogstens MAX_UITSLUITINGEN_CONFLICTEN uitgevouwen rijen; afgekapt staat in de uitkomst.

/** Hoogstens zoveel (uitgevouwen) uitsluitingen leest de maandroute voor de conflictdetector. */
export const MAX_UITSLUITINGEN_CONFLICTEN = 100_000;
const PAGINA = 1000;
/** Zoveel namen per .in()-filter: de lijst gaat in de URL. */
const NAMEN_PER_FILTER = 50;
/** De sleutel van migratie 022 zonder client_id: uniek per rij binnen een klant (ook in de opslag van 143). */
const UNIEKE_VOLGORDE = ["level", "campaign_name", "ad_group_name", "list_name", "keyword_text", "match_type"] as const;
const KOLOMMEN = "level, campaign_name, ad_group_name, list_name, keyword_text, match_type";

export interface UitsluitingRij { level: string; campaign_name: string; ad_group_name: string; list_name: string; keyword_text: string; match_type: string }

type Filter = (q: ReturnType<ReturnType<SupabaseClient["from"]>["select"]>) => ReturnType<ReturnType<SupabaseClient["from"]>["select"]>;

/** Alle rijen van één gefilterde vraag, gepagineerd, tot `ruimte`. Gooit bij een leesfout. */
async function allePaginas(supabase: SupabaseClient, tabel: string, kolommen: string, volgorde: readonly string[], filter: Filter, ruimte: number): Promise<{ rijen: Record<string, unknown>[]; vol: boolean }> {
  const rijen: Record<string, unknown>[] = [];
  for (let van = 0; ; van += PAGINA) {
    if (rijen.length >= ruimte) return { rijen, vol: true };
    let q = filter(supabase.from(tabel).select(kolommen));
    for (const k of volgorde) q = q.order(k);
    const res = (await q.range(van, van + PAGINA - 1)) as unknown as { data: Record<string, unknown>[] | null; error: { message: string } | null };
    if (res.error) throw new Error(`${tabel}: niet te lezen — ${res.error.message}`);
    const data = res.data ?? [];
    rijen.push(...data);
    if (data.length < PAGINA) return { rijen, vol: false };
  }
}

function blokken<T>(lijst: readonly T[], n: number): T[][] {
  const uit: T[][] = [];
  for (let i = 0; i < lijst.length; i += n) uit.push(lijst.slice(i, i + n));
  return uit;
}

/**
 * De uitsluitingen (uitgevouwen, zoals de view ze geeft) in deze campagnes; zie hierboven. Geen campagnes: geen rijen en
 * geen vraag. Gooit bij een leesfout (de aanroeper beslist), geeft afgekapt bij het plafond.
 */
export async function leesUitsluitingenInCampagnes(
  supabase: SupabaseClient, clientId: string, campagnes: readonly string[], max = MAX_UITSLUITINGEN_CONFLICTEN,
): Promise<{ rijen: UitsluitingRij[]; afgekapt: boolean }> {
  const uniek = [...new Set(campagnes.filter((c) => c.length > 0))];
  if (uniek.length === 0) return { rijen: [], afgekapt: false };
  const klaar = (rijen: Record<string, unknown>[], vol: boolean) => ({
    rijen: rijen.slice(0, max) as unknown as UitsluitingRij[], afgekapt: vol || rijen.length > max,
  });
  const vorm = await opslagVorm(supabase);
  if (vorm === "uitgevouwen") {
    const alle: Record<string, unknown>[] = [];
    for (const blok of blokken(uniek, NAMEN_PER_FILTER)) {
      const r = await allePaginas(supabase, UITSLUITINGEN_LEESNAAM, KOLOMMEN, UNIEKE_VOLGORDE, (q) => q.eq("client_id", clientId).in("campaign_name", blok), max + 1 - alle.length);
      alle.push(...r.rijen);
      if (r.vol || alle.length > max) return klaar(alle, true);
    }
    return klaar(alle, false);
  }
  // Compact: de koppelingen in deze campagnes, de losse rijen in deze campagnes, en de termen van de gekoppelde lijsten.
  const koppelingen: Record<string, unknown>[] = [];
  for (const blok of blokken(uniek, NAMEN_PER_FILTER)) {
    koppelingen.push(...(await allePaginas(supabase, LIJSTKOPPELINGEN, "client_id, list_name, campaign_name", ["list_name", "campaign_name"],
      (q) => q.eq("client_id", clientId).in("campaign_name", blok), Number.POSITIVE_INFINITY)).rijen);
  }
  const los: Record<string, unknown>[] = [];
  for (const blok of blokken(uniek, NAMEN_PER_FILTER)) {
    const r = await allePaginas(supabase, UITSLUITINGEN_OPSLAG, KOLOMMEN, UNIEKE_VOLGORDE, (q) => q.eq("client_id", clientId).neq("level", "shared_set").in("campaign_name", blok), max + 1 - los.length);
    los.push(...r.rijen);
    if (r.vol || los.length > max) return klaar(los, true);
  }
  const lijsten = [...new Set(koppelingen.map((k) => String(k.list_name ?? "")))];
  const termen: Record<string, unknown>[] = [];
  for (const blok of blokken(lijsten, NAMEN_PER_FILTER)) {
    termen.push(...(await allePaginas(supabase, UITSLUITINGEN_OPSLAG, KOLOMMEN, UNIEKE_VOLGORDE,
      (q) => q.eq("client_id", clientId).eq("level", "shared_set").eq("campaign_name", "").in("list_name", blok), max + 1)).rijen);
  }
  const uitgevouwen = uitgevouwenUitsluitingen(termen.map((t) => ({ ...t, client_id: clientId })), koppelingen.map((k) => ({ ...k, client_id: clientId })))
    .map(({ client_id: _weg, ...r }) => r);
  const alle = [...los, ...uitgevouwen];
  return klaar(alle, alle.length > max);
}
