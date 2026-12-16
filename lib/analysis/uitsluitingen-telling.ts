// De TELLING van de uitsluitingen (ads_negative_keywords): gedeeld door de Second Opinion
// (lib/second-opinion/evaluator.ts, controlepunt #18) en de maandanalyse (blok C4, de inventaris van de
// uitsluitingen; lib/analysis/maand-v3/detectoren-blok-c.ts).
//
// ── WAAROM TELLEN, NIET LEZEN ───────────────────────────────────────────────
//
// Het account van de gouden standaard (een meubelwebshop) heeft 392.396 rijen in deze tabel; de
// maandroute las er tot nu toe één pagina van (PostgREST stopt op 1.000) en de maandanalyse zei niets
// over de bestaande uitsluitingen, maar voegde er wel drie toe. De specialist begon juist daar: "kijk of
// er iets is ingesteld, of er lijsten zijn en op welke campagnes, exact of breed" (R15, actie 5:
// "~76k losse uitsluitingen naar lijsten"). Tellen gebeurt in de database: per niveau en matchtype met een
// head-count (geen rijen over de lijn), en wat een telling niet kan (uniek, aantal lijsten, dubbel met een
// lijst, conflicten met eigen zoekwoorden) met de functie uitsluitingen_inventaris van migratie 133.
//
// ── WAT ER GETELD WORDT ─────────────────────────────────────────────────────
//
// Alleen in de ACTIEVE campagnes (de lijst geeft de aanroeper): de losse uitsluitingen op campagne- en
// advertentiegroepniveau, en de rijen van gedeelde lijsten. Een lijst aan drie campagnes staat drie keer
// in ads_negative_keywords (migratie 022: per gekoppelde campagne; met migratie 143 is dat een view die de lijst,
// één keer opgeslagen, over zijn koppelingen uitvouwt: lib/sync/uitsluitingen-opslag.ts); dat zijn KOPPELINGEN, geen termen. Het aantal
// unieke termen in de lijsten geeft alleen de functie. Een hertelling van 9 december (alleen SELECT) gaf
// bij het account van de gouden standaard ~76k los in de actieve campagnes en de lijsten apart; een
// eerdere telling van ~41k telde unieke termen over alle campagnes: een andere eenheid.
//
// ── ZONDER MIGRATIE 133 ─────────────────────────────────────────────────────
//
// Dan alleen de head-counts: de rijen per niveau en matchtype. Uniek, lijsten, dubbel en conflicten zijn
// dan null: ONBEKEND, niet nul (GO7). In een terugtest (lib/terugtest/client.ts) gooit elke rpc: de
// aanroeper zet de functie dan uit.

import type { SupabaseClient } from "@supabase/supabase-js";

export const UITSLUITING_NIVEAUS = ["campaign", "ad_group", "shared_set"] as const;
export type UitsluitingNiveau = (typeof UITSLUITING_NIVEAUS)[number];
export const UITSLUITING_MATCHTYPES = ["EXACT", "PHRASE", "BROAD"] as const;
export type UitsluitingMatchtype = (typeof UITSLUITING_MATCHTYPES)[number];

/** Zoveel campagnenamen per .in()-filter: de lijst gaat in de URL. */
const CAMPAGNES_PER_TELLING = 50;

export interface UitsluitingFilter {
  niveau?: string | null;
  /** Eén campagne (de Second Opinion telt per campagne). */
  campagne?: string | null;
  /** Of een lijst campagnes: de telling is dan de som over die campagnes. Leeg: telt 0. */
  campagnes?: readonly string[];
  matchType?: string | null;
}

/**
 * Eén head-count op ads_negative_keywords; geen rij gaat over de lijn. Met een lijst campagnes per
 * blok van CAMPAGNES_PER_TELLING opgeteld. Een fout geeft aantal null en de melding.
 */
export async function telUitsluitingen(supabase: SupabaseClient, clientId: string, filter: UitsluitingFilter = {}): Promise<{ aantal: number | null; fout: string | null }> {
  const een = async (campagnes: readonly string[] | null) => {
    let q = supabase.from("ads_negative_keywords").select("client_id", { count: "exact", head: true }).eq("client_id", clientId);
    if (filter.niveau) q = q.eq("level", filter.niveau);
    if (filter.campagne) q = q.eq("campaign_name", filter.campagne);
    if (filter.matchType) q = q.eq("match_type", filter.matchType);
    if (campagnes) q = q.in("campaign_name", [...campagnes]);
    const res = (await q) as unknown as { count: number | null; error: { message: string } | null };
    return res.error ? { aantal: null, fout: res.error.message } : { aantal: res.count ?? 0, fout: null };
  };
  if (!filter.campagnes) return een(null);
  if (filter.campagnes.length === 0) return { aantal: 0, fout: null };
  let som = 0;
  for (let i = 0; i < filter.campagnes.length; i += CAMPAGNES_PER_TELLING) {
    const r = await een(filter.campagnes.slice(i, i + CAMPAGNES_PER_TELLING));
    if (r.fout !== null || r.aantal === null) return r;
    som += r.aantal;
  }
  return { aantal: som, fout: null };
}

export interface UitsluitingenInventaris {
  /** Het aantal actieve campagnes waarover geteld is. */
  campagnes: number;
  /** Rijen per niveau en matchtype in die campagnes; bij shared_set koppelingen (lijst maal campagne). */
  rijen: Record<UitsluitingNiveau, Record<UitsluitingMatchtype, number>>;
  /** Unieke termen (tekst en matchtype): los over campagne en advertentiegroep, in lijsten per lijst. Null: onbekend. */
  uniekLos: number | null;
  uniekInLijsten: number | null;
  /** Gedeelde lijsten aan de actieve campagnes. Null: onbekend. */
  lijsten: number | null;
  /** Losse uitsluitingen die ook in een lijst aan dezelfde campagne staan (dubbel). Null: onbekend. */
  losOokInLijst: number | null;
  /**
   * Uitsluitingen met dezelfde tekst als een eigen zoekwoord met vertoningen in dezelfde campagne: NA TE
   * KIJKEN, geen conflict (B-05). De zoekwoordtabel heeft alleen zoekwoorden met vertoningen, en of een
   * phrase- of brede uitsluiting een ander zoekwoord blokkeert, toetst deze telling niet. Null: onbekend.
   */
  conflictenNaTeKijken: number | null;
  /** "functie": migratie 133; "tellingen": alleen de head-counts. */
  bron: "functie" | "tellingen";
}

const leegPerMatch = (): Record<UitsluitingMatchtype, number> => ({ EXACT: 0, PHRASE: 0, BROAD: 0 });

/** De losse uitsluitingen (campagne en advertentiegroep) samen, per matchtype en in totaal. */
export function losPerMatch(inv: Pick<UitsluitingenInventaris, "rijen">): Record<UitsluitingMatchtype, number> & { totaal: number } {
  const uit = { ...leegPerMatch(), totaal: 0 };
  for (const m of UITSLUITING_MATCHTYPES) {
    uit[m] = inv.rijen.campaign[m] + inv.rijen.ad_group[m];
    uit.totaal += uit[m];
  }
  return uit;
}

export const lijstKoppelingen = (inv: Pick<UitsluitingenInventaris, "rijen">): number =>
  UITSLUITING_MATCHTYPES.reduce((a, m) => a + inv.rijen.shared_set[m], 0);

interface FunctieRij { soort: string; niveau: string | null; match_type: string | null; aantal: number | string }

/** De rijen van uitsluitingen_inventaris (migratie 133) als inventaris; null als de vorm niet klopt. */
export function inventarisUitFunctie(rijen: readonly FunctieRij[], campagnes: number): UitsluitingenInventaris | null {
  if (!Array.isArray(rijen)) return null;
  // De functie geeft altijd de vijf samenvattende rijen (uniek_los en verder), ook zonder één uitsluiting. Een antwoord
  // zonder is niet de functie (een nep, een lege rpc): dan zouden alle tellingen 0 lezen. Terug naar de tellingen.
  if (!rijen.some((r) => r.soort === "uniek_los")) return null;
  const inv: UitsluitingenInventaris = {
    campagnes,
    rijen: { campaign: leegPerMatch(), ad_group: leegPerMatch(), shared_set: leegPerMatch() },
    uniekLos: 0, uniekInLijsten: 0, lijsten: 0, losOokInLijst: 0, conflictenNaTeKijken: 0, bron: "functie",
  };
  for (const r of rijen) {
    const aantal = Number(r.aantal);
    if (!Number.isFinite(aantal)) return null;
    const niveau = String(r.niveau ?? "") as UitsluitingNiveau;
    const match = String(r.match_type ?? "").toUpperCase() as UitsluitingMatchtype;
    switch (r.soort) {
      case "rijen":
        // Een onbekend matchtype of niveau telt niet: de tabel kent alleen deze drie (migratie 022).
        if (UITSLUITING_NIVEAUS.includes(niveau) && UITSLUITING_MATCHTYPES.includes(match)) inv.rijen[niveau][match] += aantal;
        break;
      case "uniek_los": inv.uniekLos = aantal; break;
      case "uniek_lijsten": inv.uniekInLijsten = aantal; break;
      case "lijsten": inv.lijsten = aantal; break;
      case "los_ook_in_lijst": inv.losOokInLijst = aantal; break;
      case "conflict_na_te_kijken": inv.conflictenNaTeKijken = aantal; break;
      default: break;
    }
  }
  return inv;
}

/** "De functie bestaat niet": PostgREST PGRST202 of Postgres 42883 (migratie 133 niet gedraaid). */
export function functieOntbreekt(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function|function .* does not exist/i.test(error.message ?? "");
}

/**
 * De inventaris over de actieve campagnes. Eerst de functie van migratie 133 (als `functie` aan staat),
 * anders, of als die er niet is, de head-counts per niveau en matchtype. Zonder actieve campagnes: null.
 */
export async function laadUitsluitingenInventaris(
  supabase: SupabaseClient,
  clientId: string,
  campagnes: readonly string[],
  opts: { functie: boolean; zoekwoordenVanaf: string; terugtest?: boolean },
): Promise<{ inventaris: UitsluitingenInventaris | null; fout: string | null; functieFout?: string | null }> {
  // In een terugtest is de stand van de uitsluitingen altijd die van vandaag (ads_negative_keywords wordt
  // bij elke sync helemaal vervangen), en de proxy filtert die op synced_at vóór de peildatum: elke telling
  // is dan 0. Dus geen inventaris: onbekend, niet "geen uitsluitingen" (review C-b, punt 2).
  if (opts.terugtest) return { inventaris: null, fout: null, functieFout: null };
  const actief = [...new Set(campagnes.map((c) => c.trim()).filter(Boolean))];
  if (actief.length === 0) return { inventaris: null, fout: "geen actieve campagnes" };
  // Een fout van de functie valt terug op de tellingen, maar wordt doorgegeven, zodat een kapotte migratie
  // 133 (timeout, verkeerde vorm) te zien is; alleen "de functie bestaat niet" (133 niet gedraaid) is stil
  // (review C-b, punt 9).
  let functieFout: string | null = null;
  if (opts.functie) {
    try {
      const { data, error } = await supabase.rpc("uitsluitingen_inventaris", { p_client_id: clientId, p_campagnes: actief, p_zoekwoorden_vanaf: opts.zoekwoordenVanaf });
      const inv = !error ? inventarisUitFunctie((data ?? []) as FunctieRij[], actief.length) : null;
      if (inv) return { inventaris: inv, fout: null, functieFout: null };
      functieFout = error ? (functieOntbreekt(error) ? null : `uitsluitingen_inventaris: ${error.message ?? String(error)}`) : "uitsluitingen_inventaris: onverwachte vorm van het antwoord";
    } catch (e) {
      functieFout = `uitsluitingen_inventaris gooide: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  const inv: UitsluitingenInventaris = {
    campagnes: actief.length,
    rijen: { campaign: leegPerMatch(), ad_group: leegPerMatch(), shared_set: leegPerMatch() },
    uniekLos: null, uniekInLijsten: null, lijsten: null, losOokInLijst: null, conflictenNaTeKijken: null, bron: "tellingen",
  };
  for (const niveau of UITSLUITING_NIVEAUS) {
    for (const matchType of UITSLUITING_MATCHTYPES) {
      const r = await telUitsluitingen(supabase, clientId, { niveau, matchType, campagnes: actief });
      if (r.fout !== null || r.aantal === null) return { inventaris: null, fout: r.fout ?? "telling mislukt", functieFout };
      inv.rijen[niveau][matchType] = r.aantal;
    }
  }
  return { inventaris: inv, fout: null, functieFout };
}
