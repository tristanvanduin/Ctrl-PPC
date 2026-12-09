// De valuta van een klant: lezen en bewaren.
//
// Waar hij vandaan komt: customer.currency_code van het Google Ads-account, meegevraagd in de
// maandvraag die de sync toch al doet (getAccountMetricsByMonth, FROM customer). Geen extra
// Google-aanroep. Bewaard in accounts.currency (migratie 126).
//
// Zonder migratie 126 (de kolom bestaat nog niet) of zolang de sync hem niet vulde, valt alles
// terug op het gedrag van vóór de valuta: euro. Dat is een bewuste keuze, geen gok die we verbergen.
// De eerste versie maakte de valuta dan onbekend (null), en daarmee verloren ALLE bestaande klanten
// (29 Nederlandse euro-accounts, en voorgoed elke klant met alleen Meta, LinkedIn of Microsoft) hun
// €-tekens, hun CPA/CPC-sectorbenchmarks in weekly, biweekly en monthly, en de bedragcontrole van
// de cijferpoort (die leest een bedrag alleen met een teken). Alleen een BEKENDE andere valuta wordt
// nu omgezet; een dollaraccount wordt pas dollars na migratie 126 en een sync.
// - lezen gebruikt select("*"), dus er is geen fout op een ontbrekende kolom; hij is er gewoon niet;
// - bewaren meldt het een keer in de log en laat de sync doorlopen.
// Wie wil weten of de valuta echt bekend is (en niet de terugval), leest leesBekendeKlantValuta.
//
// Demo- en toetsklanten zijn door onze eigen seeds in euro gemaakt (scripts/demo/, scripts/toets/):
// die zijn EUR door constructie, ook zonder kolom. Dat is geen gok: de seed schrijft euro's.

import type { SupabaseClient } from "@supabase/supabase-js";
import { normaliseerValuta } from "@/lib/format/bedrag";

/** Klanten die WIJ in euro maken: de demo (demo-greentech en de geo-klonen demo-grt/gra/grn) en de toetsset. */
export function valutaDoorConstructie(clientId: string): string | null {
  if (/^(?:gads-)?demo-[a-z0-9-]+$/.test(clientId)) return "EUR";
  if (/^toets-\d+$/.test(clientId)) return "EUR";
  return null;
}

/** De valuta zolang die van een klant niet bekend is: het gedrag van vóór migratie 126. */
export const VALUTA_TERUGVAL = "EUR";

/**
 * De valuta waarin bedragen voor deze klant worden getoond: de bekende valuta, anders de terugval
 * (EUR, zoals voor migratie 126). Nooit null, zodat een klant zonder bekende valuta precies het oude
 * gedrag houdt (tekens, benchmarks, cijferpoort).
 */
export async function leesKlantValuta(db: SupabaseClient, clientId: string): Promise<string> {
  return (await leesBekendeKlantValuta(db, clientId)) ?? VALUTA_TERUGVAL;
}

/**
 * De valuta van één klant, of null als die onbekend is. De Google-rij gaat voor (daar komt de
 * valuta vandaan); daarna een andere rij met een valuta; daarna de constructie (demo, toets).
 */
export async function leesBekendeKlantValuta(db: SupabaseClient, clientId: string): Promise<string | null> {
  try {
    // select("*") met opzet: zonder migratie 126 is er geen kolom currency, en een select op een
    // ontbrekende kolom geeft een fout. Zo komt hij er gewoon niet in voor.
    const { data, error } = await db.from("accounts").select("*").eq("client_id", clientId);
    if (!error && Array.isArray(data)) {
      const rijen = data as Array<Record<string, unknown>>;
      const google = rijen.find((r) => r.source === "google-ads" && normaliseerValuta(r.currency));
      const welke = google ?? rijen.find((r) => normaliseerValuta(r.currency));
      const v = welke ? normaliseerValuta(welke.currency) : null;
      if (v) return v;
    }
  } catch {
    // Geen database of een mock zonder accounts: dan geldt alleen de constructie.
  }
  return valutaDoorConstructie(clientId);
}

/** De valuta uit de rijen van een Google-vraag met customer.currency_code (de eerste geldige). */
export function valutaUitGoogleRijen(rijen: ReadonlyArray<{ currencyCode?: string | null }>): string | null {
  for (const r of rijen) {
    const v = normaliseerValuta(r.currencyCode);
    if (v) return v;
  }
  return null;
}

let ontbrekendeKolomGemeld = false;

/**
 * Bewaar de valuta van het Google-account van een klant. Gooit nooit: een sync mag hier niet op
 * stuklopen. Geeft terug of het gelukt is.
 */
export async function bewaarKlantValuta(
  db: SupabaseClient,
  clientId: string,
  valuta: string | null,
): Promise<boolean> {
  const code = normaliseerValuta(valuta);
  if (!code) return false;
  try {
    const { error } = await db.from("accounts")
      .update({ currency: code })
      .eq("client_id", clientId)
      .eq("source", "google-ads");
    if (!error) return true;
    const melding = `${(error as { code?: string }).code ?? ""} ${(error as { message?: string }).message ?? ""}`;
    if (/42703|PGRST204|currency/i.test(melding)) {
      if (!ontbrekendeKolomGemeld) {
        ontbrekendeKolomGemeld = true;
        console.warn(`[valuta] accounts.currency bestaat nog niet (migratie 126 niet gedraaid); valuta ${code} van ${clientId} niet bewaard.`);
      }
      return false;
    }
    console.warn(`[valuta] valuta van ${clientId} niet bewaard: ${melding.trim()}`);
    return false;
  } catch (e) {
    console.warn(`[valuta] valuta van ${clientId} niet bewaard: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
