// De conversieacties van Google Ads in de sync (blok C6/D1, migratie 127).
//
// WAAROM. De specialist van de gouden standaard (een meubelwebshop, dure producten, orderwaarde rond 5k)
// zette de meting bovenaan met de acties bij naam: twee primaire aankoopacties, beide met de melding
// "verkeerd ingesteld", een GA4-import, en "bijna alles kwam uit de telefoonverkopen". Wij sloegen geen
// conversieacties op: de Second Opinion vroeg ze live op, kreeg een 429, en schreef "geen conversieacties
// gevonden". De maandanalyse kon "bijna alles uit één actie" dus niet toetsen. Nu bewaart de sync:
//   ads_conversion_actions          per actie de instellingen (type, herkomst, primair, telling, waarde,
//                                   meetellen in Conversies, status, categorie); first_seen_at zegt wanneer
//                                   wij hem voor het eerst zagen (een nieuwe actie, zoals "form send").
//   ads_conversion_action_monthly   de conversies en de waarde per actie per campagne per maand.
//
// ZONDER MIGRATIE 127 (beperkte modus, zoals 124): de stand is niet te lezen, dus vraagt de sync Google
// niets (geen operaties) en meldt hij geen mislukte dataset; alleen een logregel.
//
// QUOTUM (lib/sync/quotum.ts; Explorer 2.880 operaties per dag voor alle bureaus samen, open vraag A6):
// met de tabel twee operaties per account per sync (de lijst en de maandreeks), ook overdag. Sinds de wekelijkse laag
// (10 december 2026, lib/sync/wekelijkse-laag.ts) de lijst alleen op de weekdag van het account, bij een eerste of
// "alles"-sync, of als de maandreeks een actie noemt die nog niet in ads_conversion_actions staat: meestal één. De maandreeks
// vraagt alleen de nieuwe maanden: vanaf CONVERSIEACTIES_NALOOP_MAANDEN vóór de laatste maand die er al staat
// (een late conversie telt bij de maand van de klik), de eerste keer het hele venster van de sync. Het
// aantal operaties hangt daar niet van af, de omvang van het antwoord wel.
//
// PRIVACY. conversion_action en segments.conversion_action(_name) staan al in paragraaf 4 van de
// privacytekst ("conversies per conversieactie", "conversieacties") en in groep G12 van
// lib/juridisch/__juridisch_test.ts; geen nieuwe resource en geen nieuw segment.
//
// I/O ingespoten (google, schrijf, leesStand): getest in lib/sync/__conversieacties_sync_test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { geldigMomentOfNull } from "./lege-datum";
import type { ConversieactieMaandRij, GoogleAdsConversionAction } from "@/lib/api/google-ads";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import { foutKern } from "@/lib/api/google-ads-fout";

/**
 * Zoveel maanden vóór de laatste opgeslagen maand vraagt elke sync opnieuw: een conversie telt bij de maand
 * van de KLIK, dus een maand verandert nog zolang het conversievenster loopt (standaard 30 dagen, tot 90).
 * Twee maanden dekt de standaard ruim; een venster van 90 dagen loopt daarna nog een maand na. Open: per
 * actie het venster lezen (click_through_lookback_window_days staat in de tabel).
 */
export const CONVERSIEACTIES_NALOOP_MAANDEN = 2;

export const CONVERSIEACTIES_TABEL = "ads_conversion_actions";
export const CONVERSIEACTIES_MAAND_TABEL = "ads_conversion_action_monthly";

export type ConversieStand =
  | { ontbreekt: true }
  | { ontbreekt: false; laatsteMaand: string | null; fout?: string };

/** De laatste maand in ads_conversion_action_monthly voor deze klant, of "ontbreekt" zonder migratie 127. */
export async function leesConversieStand(supabase: SupabaseClient, clientId: string): Promise<ConversieStand> {
  const { data, error } = await supabase
    .from("ads_conversion_action_monthly")
    .select("month")
    .eq("client_id", clientId)
    .order("month", { ascending: false })
    .limit(1);
  if (error) {
    if (ontbreektTabel(error)) return { ontbreekt: true };
    // Een leesfout is geen ontbrekende tabel: dan het hele venster, de schrijfstap zegt of het lukt.
    return { ontbreekt: false, laatsteMaand: null, fout: error.message };
  }
  const maand = String((data as Array<{ month?: unknown }> | null)?.[0]?.month ?? "").slice(0, 10);
  return { ontbreekt: false, laatsteMaand: /^\d{4}-\d{2}-\d{2}$/.test(maand) ? maand : null };
}

const maandMin = (iso: string, n: number): string => {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
};

/**
 * Het venster van de maandvraag: de eerste keer (geen opgeslagen maand) het venster van de sync; daarna
 * vanaf CONVERSIEACTIES_NALOOP_MAANDEN vóór de laatste opgeslagen maand, nooit vóór het begin van de sync.
 */
export function conversieVenster(startDate: string, endDate: string, laatsteMaand: string | null, inhalen = false): { vanaf: string; tot: string } {
  // `inhalen`: de detailinhaal van de orchestrator (24 maanden, DETAIL_GETTERS in lib/sync/wekelijkse-laag.ts, besluit
  // eigenaar 11 december 2026). Dan het hele venster, ook als er al maanden staan: gemeten stond deze tabel op 15
  // maanden terwijl de maandcijfers 25 hadden. Eén verzoek, ongeacht het bereik (kop van lib/sync/quotum.ts).
  if (!laatsteMaand || inhalen) return { vanaf: startDate, tot: endDate };
  const vanaf = maandMin(laatsteMaand, CONVERSIEACTIES_NALOOP_MAANDEN);
  return { vanaf: vanaf > startDate ? vanaf : startDate, tot: endDate };
}

/** De rijen voor ads_conversion_actions. first_seen_at staat er bewust niet in: de default zet hem bij de eerste insert, een upsert laat hem staan. */
export function actieRijen(acties: readonly GoogleAdsConversionAction[], clientId: string, nu: string): Record<string, unknown>[] {
  return acties.filter((a) => a.id).map((a) => ({
    client_id: clientId,
    conversion_action_id: a.id,
    name: a.name,
    status: a.status || null,
    type: a.type || null,
    origin: a.origin ?? null,
    category: a.category || null,
    primary_for_goal: a.primaryForGoal,
    include_in_conversions_metric: a.includeInConversionsMetric ?? null,
    counting_type: a.countingType ?? null,
    default_value: a.defaultValue ?? null,
    always_use_default_value: a.alwaysUseDefaultValue ?? null,
    attribution_model: a.attributionModel ?? null,
    click_through_lookback_window_days: a.clickThroughLookbackWindowDays ?? null,
    ga4_event_name: a.ga4EventName ?? null,
    // Pakket 1 (migratie 135): het laatste signaal van de tag (een metric op conversion_action, 0 operaties). Zonder 135
    // laat de orchestrator hem weg (ACTIE_KOLOMMEN_135, lib/sync/kolom-terugval.ts).
    // De lege waarde van de API (1969-12-31 in de tijdzone van het account) is geen datum (lib/sync/lege-datum.ts).
    last_request_at: geldigMomentOfNull(a.laatsteVerzoekOp),
    synced_at: nu,
  }));
}

/** De kolommen van ads_conversion_actions die migratie 135 toevoegt. */
export const ACTIE_KOLOMMEN_135: readonly string[] = ["last_request_at"];

/** De rijen voor ads_conversion_action_monthly, opgeteld per sleutel (een campagne kan dezelfde actie in één maand niet twee keer hebben, maar een herhaalde rij mag de upsert niet breken). */
export function maandRijen(rijen: readonly ConversieactieMaandRij[], clientId: string, nu: string): Record<string, unknown>[] {
  const per = new Map<string, Record<string, unknown> & { conversions: number; conversions_value: number; all_conversions: number; all_conversions_value: number }>();
  for (const r of rijen) {
    const sleutel = `${r.maand}|${r.campaignId}|${r.conversieactieId}`;
    const bestaand = per.get(sleutel);
    if (bestaand) {
      bestaand.conversions += r.conversies; bestaand.conversions_value += r.waarde;
      bestaand.all_conversions += r.alleConversies; bestaand.all_conversions_value += r.alleWaarde;
      continue;
    }
    per.set(sleutel, {
      client_id: clientId, month: r.maand, campaign_id: r.campaignId, campaign_name: r.campaignName,
      conversion_action_id: r.conversieactieId, conversion_action_name: r.conversieactieNaam,
      conversions: r.conversies, conversions_value: r.waarde, all_conversions: r.alleConversies, all_conversions_value: r.alleWaarde,
      synced_at: nu,
    });
  }
  return [...per.values()];
}

export interface ConversieResultaat {
  name: string; rows: number; success: boolean; error?: string;
  /** De wekelijkse laag sloeg de lijst over (lib/sync/wekelijkse-laag.ts): de opgeslagen stand blijft. */
  overgeslagen?: string;
  /** Waarom de lijst toch werd opgehaald terwijl de laag hem wilde overslaan. */
  reden?: string;
}

export interface ConversieSyncDeps {
  clientId: string;
  startDate: string;
  endDate: string;
  nu: string;
  /** De detailinhaal (24 maanden): de maandvraag vraagt dan het hele venster vanaf startDate. */
  inhalen?: boolean;
  leesStand: () => Promise<ConversieStand>;
  google: {
    acties: () => Promise<GoogleAdsConversionAction[]>;
    maanden: (vanaf: string, tot: string) => Promise<ConversieactieMaandRij[]>;
  };
  /** upsertBatch van de orchestrator op ads_conversion_actions (client_id,conversion_action_id): gooit bij een mislukte chunk. */
  schrijfActies: (rijen: Record<string, unknown>[]) => Promise<number>;
  /** upsertBatch op ads_conversion_action_monthly (client_id,month,campaign_id,conversion_action_id). */
  schrijfMaanden: (rijen: Record<string, unknown>[]) => Promise<number>;
  /**
   * De wekelijkse laag (lib/sync/wekelijkse-laag.ts): false = de lijst van acties deze run niet ophalen, BEHALVE als
   * de maandcijfers een actie noemen die nog niet in ads_conversion_actions staat (bekendeActieIds). Standaard true.
   */
  actiesOphalen?: boolean;
  /** De opgeslagen actie-ids; null bij een leesfout (dan wel ophalen). Alleen nodig met actiesOphalen false. */
  bekendeActieIds?: () => Promise<Set<string> | null>;
  /** De tekst in `overgeslagen` als de lijst wordt overgeslagen. */
  overslaanTekst?: string;
}

/**
 * Synchroniseert de conversieacties. Zonder migratie 127 { overgeslagen } en geen enkele Google-vraag;
 * anders per tabel een resultaat zoals syncDataset dat geeft (mislukt met de reden, nooit stil leeg).
 */
export async function syncConversieacties(deps: ConversieSyncDeps): Promise<{ overgeslagen: string } | { resultaten: ConversieResultaat[]; venster: { vanaf: string; tot: string } }> {
  const stand = await deps.leesStand();
  if (stand.ontbreekt) return { overgeslagen: "migratie 127 (ads_conversion_actions, ads_conversion_action_monthly) is niet gedraaid" };
  const venster = conversieVenster(deps.startDate, deps.endDate, stand.laatsteMaand, deps.inhalen === true);
  const resultaten: ConversieResultaat[] = [];
  const stap = async (name: string, bron: string, haal: () => Promise<Record<string, unknown>[]>, schrijf: (rijen: Record<string, unknown>[]) => Promise<number>) => {
    let rijen: Record<string, unknown>[];
    try {
      rijen = await haal();
    } catch (e) {
      // Zelfde vorm als syncDataset: "ophalen mislukt: <getter> (<kern>)", zodat het quotum en een
      // toegangsfout in de run herkend worden.
      resultaten.push({ name, rows: 0, success: false, error: `ophalen mislukt: ${bron} (${foutKern(e instanceof Error ? e.message : String(e), 400)})` });
      return;
    }
    try {
      resultaten.push({ name, rows: await schrijf(rijen), success: true });
    } catch (e) {
      resultaten.push({ name, rows: 0, success: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
  const acties = () => stap(CONVERSIEACTIES_TABEL, "getConversionActions", async () => actieRijen(await deps.google.acties(), deps.clientId, deps.nu), deps.schrijfActies);
  if (deps.actiesOphalen !== false) {
    await acties();
    await stap(CONVERSIEACTIES_MAAND_TABEL, "getConversieactiesPerMaand", async () => maandRijen(await deps.google.maanden(venster.vanaf, venster.tot), deps.clientId, deps.nu), deps.schrijfMaanden);
    return { resultaten, venster };
  }
  // De wekelijkse laag: eerst de maandcijfers (die blijven elke nacht), dan de lijst alleen als daar een onbekende
  // actie in staat. change_status kent geen conversieacties, dit is het enige signaal tussen twee weekdagnachten.
  let maandIds: string[] = [];
  await stap(CONVERSIEACTIES_MAAND_TABEL, "getConversieactiesPerMaand", async () => {
    const rijen = maandRijen(await deps.google.maanden(venster.vanaf, venster.tot), deps.clientId, deps.nu);
    maandIds = [...new Set(rijen.map((r) => String(r.conversion_action_id ?? "")).filter(Boolean))];
    return rijen;
  }, deps.schrijfMaanden);
  const bekend = deps.bekendeActieIds ? await deps.bekendeActieIds().catch(() => null) : null;
  const onbekend = bekend ? maandIds.filter((id) => !bekend.has(id)) : null;
  if (onbekend === null || onbekend.length > 0) {
    const n = resultaten.length;
    await acties();
    const r = resultaten.slice(n).find((x) => x.name === CONVERSIEACTIES_TABEL);
    if (r) r.reden = onbekend === null ? "opgeslagen acties niet te lezen" : `nieuwe actie in de maandcijfers (${onbekend.slice(0, 3).join(", ")})`;
  } else {
    resultaten.push({ name: CONVERSIEACTIES_TABEL, rows: 0, success: true, overgeslagen: deps.overslaanTekst ?? "wekelijkse laag" });
  }
  return { resultaten, venster };
}
