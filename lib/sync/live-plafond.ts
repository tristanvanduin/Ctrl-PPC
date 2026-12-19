// De teller van de live Google-lezingen buiten de syncs (het beleid en de reden staan in lib/sync/quotum.ts,
// "Live lezingen buiten de syncs"). Elke live lezing die overblijft gaat via metLivePlafond; een broncheck
// (lib/google-db/__geen_live_lezing_test.ts) houdt bij welke plekken dat zijn.

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import {
  LIVE_ANALYSE_EVENT, LIVE_ANALYSE_PER_QUOTUMDAG, LIVE_ANALYSE_SOORTEN, LIVE_LEZING_EVENT, LIVE_PLAFOND_PER_QUOTUMDAG,
  liveLezingToegestaan, quotumDagStart, type LiveWeigering,
} from "./quotum";

export interface LiveLezing {
  /** Wat er gelezen wordt, voor de teller en de log ("verbinding_testen", "second_opinion_instellingen", ...). */
  soort: string;
  /** Hoeveel operaties de lezing (hoogstens) kost; zo wordt hij vooraf gereserveerd. */
  operaties: number;
  /** De klant of het bureau waar het om gaat (voor eensPerDag en de log). */
  sleutel?: string | null;
  /** Hoogstens één lezing van deze soort per sleutel per quotumdag; een tweede krijgt "vandaag_al". */
  eensPerDag?: boolean;
  nuMs?: number;
}

export type LiveUitkomst<T> =
  | { ok: true; waarde: T }
  | { ok: false; reden: LiveWeigering | "vandaag_al" | "teller"; fout?: undefined }
  | { ok: false; reden: "google"; fout: unknown };

/** De rijsleutel: soort, sleutel en operaties, plus een uniek stuk zodat twee lezingen twee rijen zijn. */
export function tellerSleutel(soort: string, sleutel: string | null | undefined, operaties: number): string {
  return `google_live|${soort}|${sleutel ?? "-"}|${Math.max(0, Math.round(operaties))}|${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** De operaties uit een rijsleutel (0 als hij niet te lezen is). */
export function operatiesUitSleutel(dedupeKey: string): number {
  const n = Number(String(dedupeKey).split("|")[3]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Voer `lees` uit als het plafond het toelaat; anders niet, met de reden. Een fout van Google komt terug als
 * { ok: false, reden: "google", fout } (en staat in de log): de aanroeper toont de opgeslagen stand of een leeg
 * onderdeel, nooit de ruwe tekst. `werkelijk` zet na afloop het echte aantal operaties in de teller.
 */
export async function metLivePlafond<T>(
  sb: SupabaseClient,
  l: LiveLezing,
  lees: () => Promise<T>,
  werkelijk?: (waarde: T) => number,
): Promise<LiveUitkomst<T>> {
  const nuMs = l.nuMs ?? Date.now();
  // De analyses hebben een eigen teller (LIVE_ANALYSE_PER_QUOTUMDAG, kop in lib/sync/quotum.ts): zij delen het plafond
  // van overdag niet, en overdag deelt het hunne niet.
  const { event: EVENT, plafond: PLAFOND } = livePool(l.soort);
  const voorrang = liveLezingToegestaan(nuMs, 0, 0, PLAFOND);
  if (!voorrang.ok) return { ok: false, reden: voorrang.reden };
  const dagStart = new Date(quotumDagStart(nuMs)).toISOString();
  const prefix = `google_live|${l.soort}|${l.sleutel ?? "-"}|`;

  try {
    if (l.eensPerDag) {
      const al = await sb.from("alerts_log").select("id").eq("event_type", EVENT).gte("sent_at", dagStart).like("dedupe_key", `${prefix}%`).limit(1);
      if (al.error) throw new Error(al.error.message);
      if ((al.data ?? []).length > 0) return { ok: false, reden: "vandaag_al" };
    }
    const sleutel = tellerSleutel(l.soort, l.sleutel, l.operaties);
    const ins = await sb.from("alerts_log").insert({ event_type: EVENT, client_id: l.sleutel ?? null, dedupe_key: sleutel, sent_at: new Date(nuMs).toISOString() }).select("id").single();
    if (ins.error || !ins.data) throw new Error(ins.error?.message ?? "geen rij terug");
    const eigenId = (ins.data as { id: string }).id;
    const rijen = await sb.from("alerts_log").select("id, dedupe_key").eq("event_type", EVENT).gte("sent_at", dagStart).limit(5000);
    if (rijen.error) {
      await sb.from("alerts_log").delete().eq("id", eigenId);
      throw new Error(rijen.error.message);
    }
    const andereRijen = ((rijen.data ?? []) as { id: string; dedupe_key: string }[]).filter((r) => r.id !== eigenId);
    // Eens per dag, atomair (review 444566d, punt 8): de eerste controle hierboven spaart alleen een insert. Twee
    // gelijktijdige lezingen kwamen er allebei langs; nu telt de controle NA de eigen reservering. Staat er een andere
    // rij van dezelfde soort en sleutel, dan niet. Zo kunnen twee gelijktijdige elkaar allebei weigeren (dicht bij
    // twijfel, de volgende probeert het weer), nooit allebei lezen.
    if (l.eensPerDag && andereRijen.some((r) => String(r.dedupe_key).startsWith(prefix))) {
      await sb.from("alerts_log").delete().eq("id", eigenId);
      return { ok: false, reden: "vandaag_al" };
    }
    const anderen = andereRijen.reduce((s, r) => s + operatiesUitSleutel(r.dedupe_key), 0);
    const oordeel = liveLezingToegestaan(nuMs, anderen, l.operaties, PLAFOND);
    if (!oordeel.ok) {
      await sb.from("alerts_log").delete().eq("id", eigenId);
      logger.warn(`[live-plafond] ${l.soort} (${l.sleutel ?? "-"}) niet gelezen: ${oordeel.reden} (${anderen} van ${PLAFOND} gebruikt)`);
      return { ok: false, reden: oordeel.reden };
    }
    try {
      const waarde = await lees();
      if (werkelijk) {
        const n = werkelijk(waarde);
        if (n !== l.operaties) await sb.from("alerts_log").update({ dedupe_key: tellerSleutel(l.soort, l.sleutel, n) }).eq("id", eigenId);
      }
      return { ok: true, waarde };
    } catch (fout) {
      // Een geweigerd verzoek telt bij Google ook: de reservering blijft staan.
      logger.error(`[live-plafond] ${l.soort} (${l.sleutel ?? "-"}): Google gaf een fout: ${fout instanceof Error ? fout.message : String(fout)}`);
      return { ok: false, reden: "google", fout };
    }
  } catch (e) {
    logger.error(`[live-plafond] teller niet bruikbaar, geen live lezing (${l.soort}): ${e instanceof Error ? e.message : String(e)}`);
    return { ok: false, reden: "teller" };
  }
}

/** De teller van een soort live lezing: die van de analyses, of die van overdag. */
export function livePool(soort: string): { event: string; plafond: number } {
  return LIVE_ANALYSE_SOORTEN.includes(soort)
    ? { event: LIVE_ANALYSE_EVENT, plafond: LIVE_ANALYSE_PER_QUOTUMDAG }
    : { event: LIVE_LEZING_EVENT, plafond: LIVE_PLAFOND_PER_QUOTUMDAG };
}

/**
 * Hoeveel operaties de analyses deze quotumdag al live lazen (alleen lezen). Voor de verdeler van de wachtrij: een
 * Google-maandrij gaat alleen in de rij als er nog ruimte is. Null bij een leesfout (de verdeler zet dan geen
 * Google-maandrij in de rij: dicht bij twijfel).
 */
export async function leesLiveAnalyseGebruik(sb: SupabaseClient, nuMs: number = Date.now()): Promise<number | null> {
  const dagStart = new Date(quotumDagStart(nuMs)).toISOString();
  const { data, error } = await sb.from("alerts_log").select("dedupe_key").eq("event_type", LIVE_ANALYSE_EVENT).gte("sent_at", dagStart).limit(5000);
  if (error) return null;
  return ((data ?? []) as { dedupe_key: string }[]).reduce((s, r) => s + operatiesUitSleutel(r.dedupe_key), 0);
}
