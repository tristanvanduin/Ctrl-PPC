// Het lezen van de chatcontext: wat lib/chat/context.ts in de systeemprompt zet, uit dezelfde
// bronnen als het dashboard. Alleen lezen.
//
// WELKE BRON, EN WAAROM DEZE.
//   maandregels per kanaal   fetchBlendedHistoricalData (lib/api/blended-historical.ts): de lezer van
//                            de pacing, het jaaroverzicht en de kanaaltabel op "Alle kanalen". Google
//                            uit fact_core, Meta/LinkedIn/Microsoft uit hun dagtabellen, met de
//                            conversieselectie van de klant (resolveChannelConversionConfig). Geen
//                            eigen telling: een tweede telling liep eerder uiteen met het scherm.
//   campagnes per kanaal     laadKanaal + telCampagnes (lib/campagnes/): de lezer en de telling van de
//                            campagnetabellen op Campagnes, met dezelfde conversieselectie.
//   bevindingen              sop_insights, de recentste analyse per kanaal (laatsteBevindingen).
//   beursstatus              editieFeitenContext (lib/analysis/editie-feiten.ts), in de rapportvorm.
//   open voorstellen         sprint_hypotheses met status pending, met de regels van "Wat nu"
//                            (lib/overzicht/wachtende-voorstellen.ts).
//   hypothese-logboek        sprint_hypotheses die niet meer wachten.
//
// KLANTTOEGANG EN DE VIEWER. Alles hier filtert op het ene client_id dat de route heeft getoetst
// (vereisKlantToegangUitBody); er wordt geen andere klant gelezen. Voor de rol viewer ("Meekijker")
// gaan de open voorstellen en het hypothese-logboek NIET mee: dat zijn de gegevens van de blokken
// Wat nu en Logboek, die in de catalogus "niet voor klant" zijn (lib/indeling/catalogus.ts). Hier
// gebeurt dat op de server, vóór de prompt: wat niet in de prompt staat, kan het model niet
// doorvertellen. (Vandaag kan een viewer niet chatten: POST eist settings:write. Dit is de tweede
// grens, voor als dat ooit verandert.)
//
// Elke bron faalt zacht: een "niet te lezen" blok is beter dan een 500. Maar een leesfout is nooit
// "geen data": hij gaat als `leesfouten` mee en de prompt zegt "niet te lezen" (lib/chat/context.ts).
// Eerder ving `.catch(() => null)` de DataLaagFout van de blended lezer weg (die juist gegooid wordt
// om niet stil met een standaard te tellen), en las een time-out als "nog niets gesynchroniseerd".

import type { SupabaseClient } from "@supabase/supabase-js";
import { ALLE_KANALEN, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { fetchBlendedHistoricalData } from "@/lib/api/blended-historical";
import { resolveChannelConversionConfig, type ChannelConversionConfig } from "@/lib/analysis/channel-conversion-config";
import { editieFeitenContext, formatEditieFeitenRapport } from "@/lib/analysis/editie-feiten";
import { campagneRijenUit, laadKanaal, type Lees } from "@/lib/campagnes/campagne-lading";
import { telCampagnes } from "@/lib/campagnes/campagne-periode";
import { TABEL_ONTBREEKT, type ReadOptions } from "@/lib/data-access/client-read";
import { isOntbrekendeTabel } from "@/lib/meta/sync";
import { addDays, today } from "@/lib/reporting-date";
import type { HypotheseRij } from "@/lib/overzicht/logboek";
import { wachtendeVoorstellen } from "@/lib/overzicht/wachtende-voorstellen";
import { kanaalFilterPostgrest } from "@/lib/insights/channel-of";
import {
  MAX_VOORSTELLEN, laatsteBevindingen,
  type Contextinvoer, type Hypotheseregel, type InzichtRij, type KanaalCampagnes, type Venster,
} from "./context";

/** Wat de route nog toevoegt: de naam en het id van de klant. */
export type KlantContext = Omit<Contextinvoer, "klantnaam" | "clientId">;

/** De zin in de prompt als voorstellen en logboek er voor deze rol niet in staan. */
export const NIET_VOOR_KIJKER = "Niet opgenomen: deze gebruiker heeft de rol Meekijker, en de open voorstellen en het hypothese-logboek zijn niet voor de klant. Zeg dat als ernaar gevraagd wordt.";

/**
 * Het venster van twaalf maanden: de 1e van de maand elf maanden terug t/m vandaag. Zo telt de
 * lopende maand mee tot nu, en zijn het twaalf kalendermaanden.
 */
export function twaalfMaanden(vandaag: string): Venster {
  const [j, m] = vandaag.split("-").map(Number);
  const start = new Date(Date.UTC(j, m - 1 - 11, 1)).toISOString().slice(0, 10);
  return { start, eind: vandaag };
}

/** De melding van een fout, kort: een Error, een PostgREST-fout ({ message }) of iets anders. */
function foutTekst(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  return m.slice(0, 120) || "onbekende fout";
}

/** De laatste dag van de vorige maand: de peildatum van de beursstatus, zoals in de maandanalyse. */
function eindeVorigeMaand(vandaag: string): string {
  return addDays(`${vandaag.slice(0, 7)}-01`, -1);
}

/**
 * Een lezer in de vorm van dbSelect (Lees), op de server: dezelfde filters als GET /api/data, op
 * de service role. Alleen voor de campagnelading, die op deze vorm geschreven is.
 */
export function serverLees(db: SupabaseClient): Lees {
  return async (tabel: string, opts: ReadOptions) => {
    let q = db.from(tabel).select(opts.select);
    if (opts.clientId) q = q.eq("client_id", opts.clientId);
    for (const f of opts.filters ?? []) {
      if (f.op === "eq") q = q.eq(f.column, f.value);
      else if (f.op === "neq") q = q.neq(f.column, f.value);
      else if (f.op === "in") q = q.in(f.column, f.values);
      else if (f.op === "gte") q = q.gte(f.column, f.value);
      else if (f.op === "lte") q = q.lte(f.column, f.value);
      else if (f.op === "isNull") q = q.is(f.column, null);
      else if (f.op === "notNull") q = q.not(f.column, "is", null);
      else if (f.op === "kanaal") q = q.or(kanaalFilterPostgrest(f.column, f.kanaal));
    }
    if (opts.order) q = q.order(opts.order.column, { ascending: opts.order.ascending ?? true });
    if (opts.limit != null) q = q.limit(opts.limit);
    const { data, error } = await q;
    if (error) return { data: [], error: { message: error.message, code: isOntbrekendeTabel(error) ? TABEL_ONTBREEKT : error.code } };
    return { data: (data ?? []) as unknown as Record<string, unknown>[], error: null };
  };
}

/**
 * De beursstatus kort, uit de rapportvorm (formatEditieFeitenRapport): per editie de kop (met de
 * beursdag), de status en de conversies en CPA tegen de vorige editie. De uitleg en de
 * kostenregel vallen weg; één vaste zin zegt hoe er vergeleken is. Lege tekst zonder beurs.
 */
export function beursTekst(rapport: string, peildatum: string): string {
  const regels = rapport.split("\n").flatMap((r) => {
    if (r.startsWith("### ")) return [r.slice(4)];
    if (/^- (Status|Conversies|CPA)\b/.test(r)) return [`  ${r.slice(2)}`];
    return [];
  });
  if (regels.length === 0) return "";
  return [`Tegen de vorige editie op gelijke afstand tot de beursdag, alleen Google Ads-beurscampagnes, peildatum ${peildatum}.`, ...regels].join("\n");
}

async function campagnesPerKanaal(db: SupabaseClient, clientId: string, kanalen: readonly Kanaal[], venster: Venster, conv: ChannelConversionConfig): Promise<KanaalCampagnes[]> {
  const lees = serverLees(db);
  return Promise.all(kanalen.map(async (kanaal): Promise<KanaalCampagnes> => {
    try {
      const lading = await laadKanaal(clientId, kanaal, venster, lees);
      const { dagen, maanden } = campagneRijenUit(lading, conv);
      const telling = telCampagnes(venster, { kanaal, dagen, maanden, eersteDag: lading.eersteDag, bronStart: lading.bronStart });
      return {
        kanaal,
        campagnes: telling.campagnes
          .filter((c) => c.spend > 0 || c.conversions > 0)
          .map((c) => ({ naam: c.naam, kosten: c.spend, conversies: c.conversions, klikken: c.clicks })),
      };
    } catch (e) {
      return { kanaal, campagnes: [], fout: e instanceof Error ? e.message.slice(0, 120) : "onbekende fout" };
    }
  }));
}

/**
 * Leest de context van één klant. `kijker`: de gebruiker heeft de rol viewer; dan gaan de open
 * voorstellen en het hypothese-logboek niet mee (zie de kop).
 */
export async function haalKlantContext(db: SupabaseClient | null, clientId: string, opties: { kijker: boolean; vandaag?: string; nu?: Date }): Promise<KlantContext> {
  const vandaag = opties.vandaag ?? today();
  const venster = twaalfMaanden(vandaag);
  const leeg: KlantContext = {
    kanalen: [], perKanaal: [], venster: null, campagnes: [], bevindingen: [], beurs: "",
    voorstellen: null, hypotheses: opties.kijker ? null : [],
    nietOpgenomen: opties.kijker ? NIET_VOOR_KIJKER : "Niet te lezen: er is geen databaseverbinding.",
    // Zonder verbinding is niets gelezen; dat is iets anders dan "nog niets gesynchroniseerd".
    leesfouten: {
      maanden: "er is geen databaseverbinding", bevindingen: "er is geen databaseverbinding",
      hypotheses: opties.kijker ? null : "er is geen databaseverbinding", beurs: "er is geen databaseverbinding",
    },
  };
  if (!db) return leeg;

  const [blendedUit, settings, inzichten, wachtend, logboek, beurs] = await Promise.all([
    fetchBlendedHistoricalData(db, clientId, vandaag).then(
      (data) => ({ data, fout: null as string | null }),
      (e: unknown) => ({ data: null, fout: foutTekst(e) }),
    ),
    db.from("client_settings").select("channel_conversion_config").eq("client_id", clientId).maybeSingle(),
    db.from("sop_insights").select("sop_type, title, severity, analysis_date, created_at")
      .eq("client_id", clientId).order("created_at", { ascending: false }).limit(300),
    opties.kijker ? Promise.resolve(null) : db.from("sprint_hypotheses")
      .select("id, hypothesis, expected_result, measurement_metric, timeframe, rationale, ice_total, source, created_at")
      .eq("client_id", clientId).eq("status", "pending").order("created_at", { ascending: false }).limit(1000),
    opties.kijker ? Promise.resolve(null) : db.from("sprint_hypotheses")
      .select("hypothesis, status, expected_result, measurement_metric, outcome, learning, accepted_at, evaluated_at, created_at")
      .eq("client_id", clientId).neq("status", "pending").order("created_at", { ascending: false }).limit(40),
    editieFeitenContext(db, clientId, eindeVorigeMaand(vandaag)).then(
      (r) => ({ ...r, fout: null as string | null }),
      (e: unknown) => ({ feiten: [], promptContext: "", fout: foutTekst(e) }),
    ),
  ]);
  const blended = blendedUit.data;
  // null van de blended lezer is WEL "geen data": geen rij op geen enkel kanaal, of de klant staat
  // niet in accounts. Alleen een worp (DataLaagFout) is een lezing die niet lukte. Eén gat blijft:
  // klantVanId (lib/tenancy/klanten.ts) maakt van een leesfout op accounts bewust ook null.
  const maandFout = blendedUit.fout;

  const perKanaal = ALLE_KANALEN.flatMap((k) => {
    const r = blended?.perKanaal.find((x) => x.kanaal === k);
    return r && r.maanden.length > 0
      ? [{ kanaal: k, maanden: r.maanden.map((m) => ({ month: m.month, kosten: m.adSpend, conversies: m.conversions, omzet: m.revenue })) }]
      : [];
  });
  const kanalen = perKanaal.map((r) => r.kanaal);
  const conv = resolveChannelConversionConfig(
    (settings.data as { channel_conversion_config?: Partial<ChannelConversionConfig> | null } | null)?.channel_conversion_config ?? null,
  );
  // Zonder de conversieselectie geen campagnes: met de standaard tellen ze andere conversies dan het
  // dashboard, en dat zou stil gebeuren.
  const campagnes = kanalen.length === 0 ? []
    : settings.error ? kanalen.map((kanaal): KanaalCampagnes => ({ kanaal, campagnes: [], fout: `conversieselectie niet te lezen: ${foutTekst(settings.error)}` }))
      : await campagnesPerKanaal(db, clientId, kanalen, venster, conv);

  let voorstellen: KlantContext["voorstellen"] = null;
  let nietOpgenomen: string | null = opties.kijker ? NIET_VOOR_KIJKER : null;
  if (!opties.kijker) {
    if (wachtend && !wachtend.error) {
      const w = wachtendeVoorstellen((wachtend.data ?? []) as unknown as HypotheseRij[], opties.nu ?? new Date(), MAX_VOORSTELLEN);
      voorstellen = {
        aantal: w.aantal,
        lijst: w.top.map((v) => ({ titel: v.titel, ice: v.ice, kanaal: v.kanaal, datum: v.tijd.slice(0, 10) })),
      };
    } else {
      nietOpgenomen = "De open voorstellen waren niet te lezen; zeg dat als ernaar gevraagd wordt.";
    }
  }

  return {
    kanalen,
    perKanaal,
    venster: kanalen.length > 0 ? venster : null,
    campagnes,
    bevindingen: inzichten.error ? [] : laatsteBevindingen((inzichten.data ?? []) as InzichtRij[]),
    leesfouten: {
      maanden: maandFout,
      bevindingen: inzichten.error ? foutTekst(inzichten.error) : null,
      hypotheses: !opties.kijker && logboek?.error ? foutTekst(logboek.error) : null,
      beurs: beurs.fout,
    },
    beurs: beursTekst(formatEditieFeitenRapport(beurs.feiten, eindeVorigeMaand(vandaag)), eindeVorigeMaand(vandaag)),
    voorstellen,
    hypotheses: opties.kijker ? null : (logboek && !logboek.error ? (logboek.data ?? []) as Hypotheseregel[] : []),
    nietOpgenomen,
  };
}
