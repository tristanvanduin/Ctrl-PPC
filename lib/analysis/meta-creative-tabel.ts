// ============================================================================
// META-WEEKLY STAP 2: de creative-tabel, voorberekend in code.
// ============================================================================
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Stap 2 van de Meta-weekanalyse ("Ad Set en Ad Bleeders") hoort creative fatigue te vlaggen, maar
// kreeg alleen de dagrijen van de laatste 7 dagen. Daarin is geen van de drie creative-signalen
// van de demo te vinden zonder rekenwerk dat het model niet kan doen:
//
//   - S1 (Hero Video A, fatigue): de CTR zakte 28 dagen terug van 1,19% naar 0,69%. In 7 dagen
//     dagrijen is de CTR vlak, en de frequentie van 4,2 staat alleen in de PERIODElezing
//     (meta_period_reach, over 28 dagen ontdubbeld bereik); de dagfrequenties zijn 1,5.
//   - S3 (Static Banner C, quality ranking BELOW_AVERAGE) en S4 (Product Carousel D, hook-rate ver
//     onder de accountmediaan) stonden er wel, maar tussen 37 kolommen per dagrij, waarvan het
//     grootste deel technisch of leeg, en de prompt vroeg er niet naar.
//
// Op de meting van 6 december (docs/meting-weekly-compact-meta-2026-12.md) vond de weekly ze dan
// ook alleen als ze toevallig in de context uit eerdere analyses stonden. Deze tabel geeft per
// advertentie de getallen waar de Meta-signaaldetectie (lib/signals/meta-creative.ts) op oordeelt,
// met hetzelfde venster en dezelfde drempels, zodat het model ze uit de DATA leest.
//
// ── WAT ER NIET IN MAG ──────────────────────────────────────────────────────
//
// Geen eigen drempels. De vensters komen uit lib/analysis/channel-signal-data.ts (28 tegen 28
// dagen, verankerd aan de laatste dag met data) en de oordelen uit de detectors zelf; alleen de
// hook/hold-vlag per advertentie rekent hier opnieuw, met de constanten van de detector, omdat de
// detector er hooguit drie teruggeeft en de tabel elke advertentie moet kunnen markeren
// (__meta_creative_tabel_test.ts legt beide naast elkaar).
//
// De dagfrequentie staat erbij als TREND (vorig venster naar nu), nooit tegen een drempel: een
// gemiddelde van dagfrequenties telt dezelfde persoon elke dag opnieuw (kop van meta-creative.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  detectMetaCreativeFatigue,
  detectMetaRankingWeakness,
  FREQUENCY_FATIGUE,
  PERF_DROP,
  CPA_RISE,
  MIN_CONVERSIONS_CPA,
  MIN_IMPRESSIONS,
  HOOK_HOLD_BENCH_FRAC,
  isBelowAverage,
  type MetaAdSignalInput,
} from "@/lib/signals/meta-creative";
import { shapeMetaAdInputs, splitWindows, WINDOW_DAYS, type MetaDailyRow, type MetaPeriodRow } from "./channel-signal-data";
import { toPromptTable } from "./prompt-table";
import { alleRijen } from "./db-veilig";
import { median } from "@/lib/util/stats";
import { addDays } from "@/lib/reporting-date";
import { META_CREATIVE_MELDING } from "@/lib/prompts/weekly-channel-content";

/**
 * Hooguit zoveel advertenties in de tabel. Een account met honderd advertenties zou de stap
 * anders met honderd regels vullen; de advertenties met een signaal gaan altijd voor, daarna de
 * grootste spend. Wat afvalt wordt geteld en gemeld, niet stil weggelaten.
 */
export const MAX_CREATIVE_RIJEN = 12;

export interface CreativeRij {
  advertentie: string;
  campagne: string | null;
  spend_28d: number;
  vertoningen_28d: number;
  /** Over 28 dagen ontdubbeld bereik; null = de periodelezing ontbreekt. */
  frequentie_28d: number | null;
  frequentie_28d_vorig: number | null;
  /** Gemiddelde dagfrequentie, "vorig → nu". Alleen trend. */
  dagfrequentie: string | null;
  link_ctr: string | null;
  hook_rate: string | null;
  hold_rate: string | null;
  ranking_kwaliteit: string | null;
  ranking_betrokkenheid: string | null;
  ranking_conversie: string | null;
  signaal: string;
}

export interface CreativeTabel {
  /** Het blok voor de prompt; leeg als er geen advertentie met vertoningen in het venster is. */
  tekst: string;
  rijen: CreativeRij[];
}

const rond = (n: number, d = 2): number => Math.round(n * 10 ** d) / 10 ** d;
const pct = (f: number, d = 0): string => `${rond(f * 100, d)}%`;

function trend(vorig: string | null, nu: string | null): string | null {
  if (nu == null) return vorig == null ? null : `${vorig} → null`;
  if (vorig == null || vorig === nu) return nu;
  return `${vorig} → ${nu}`;
}

function ctrTekst(nu: number | null, vorig: number | null): string | null {
  if (nu == null) return null;
  const n = pct(nu, 2);
  if (vorig == null) return n;
  if (vorig <= 0) return `${pct(vorig, 2)} → ${n}`;
  const delta = Math.round(((nu - vorig) / vorig) * 100);
  return `${pct(vorig, 2)} → ${n} (${delta > 0 ? "+" : ""}${delta}%)`;
}

// Supabase geeft numeric-kolommen soms als tekst ("1.5"); channel-signal-data telt alleen echte
// getallen en zou ze als 0 lezen.
function alsGetal(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
const GETAL_KOLOMMEN = ["impressions", "link_clicks", "spend", "conversions", "conversion_value", "frequency", "hook_rate", "hold_rate"] as const;

export function normaliseerDagRij(r: Record<string, unknown>): MetaDailyRow {
  const uit: Record<string, unknown> = { ...r, entity_id: String(r.entity_id ?? ""), date: String(r.date ?? "").slice(0, 10) };
  for (const k of GETAL_KOLOMMEN) uit[k] = alsGetal(r[k]);
  return uit as unknown as MetaDailyRow;
}

export function normaliseerPeriodeRij(r: Record<string, unknown>): MetaPeriodRow {
  return {
    entity_id: String(r.entity_id ?? ""),
    period_start: String(r.period_start ?? "").slice(0, 10),
    period_end: String(r.period_end ?? "").slice(0, 10),
    impressions: alsGetal(r.impressions),
    reach: alsGetal(r.reach),
  };
}

/**
 * Bouwt de tabel uit dagrijen van meta_ad_daily (minstens twee vensters van 28 dagen), de
 * periode-rijen van meta_period_reach op advertentieniveau en de namen.
 */
export function bouwMetaCreativeTabel(input: {
  dagRijen: MetaDailyRow[];
  periodeRijen?: MetaPeriodRow[];
  namen: Map<string, { adName: string; campaignName?: string | null }>;
  /** Er waren meer rijen dan de ophaalgrens: dan is het vorige venster mogelijk onvolledig. */
  afgekapt?: boolean;
  /** De periodelezing kon niet worden opgehaald (de fout); iets anders dan "niet gesynct". */
  periodeFout?: string;
  /** Meer periode-rijen dan de ophaalgrens: de oudste vallen af. */
  periodeAfgekapt?: boolean;
  /** De namen van advertenties of campagnes konden niet worden opgehaald (de fout). */
  namenFout?: string;
}): CreativeTabel {
  const { dagRijen, periodeRijen = [], namen } = input;
  const nu = shapeMetaAdInputs(dagRijen, namen, periodeRijen).filter((a) => a.impressions > 0);
  if (nu.length === 0) return { tekst: "", rijen: [] };

  // Het vorige venster als een eigen "recent" venster: dezelfde vorm, zodat dagfrequentie,
  // hook/hold en rankings van toen met dezelfde regels gelezen worden als nu. Een periodelezing
  // van toen telt alleen als die er is (de sync bewaart er doorgaans een per venster).
  const { prior } = splitWindows(dagRijen);
  const vorig = new Map(shapeMetaAdInputs(prior, namen, periodeRijen).map((a) => [a.entityId, a]));
  const spend = new Map<string, number>();
  const { recent } = splitWindows(dagRijen);
  for (const r of recent) spend.set(r.entity_id, (spend.get(r.entity_id) ?? 0) + (r.spend ?? 0));

  // Hook/hold tegen de accountmediaan: dezelfde regel als detectMetaHookHoldWeakness.
  const beoordeeld = nu.filter((a) => a.impressions >= MIN_IMPRESSIONS);
  const medHook = median(beoordeeld.map((a) => a.hookRate).filter((v): v is number => v != null));
  const medHold = median(beoordeeld.map((a) => a.holdRate).filter((v): v is number => v != null));

  const signalen = (a: MetaAdSignalInput): string[] => {
    if (a.impressions < MIN_IMPRESSIONS) return [`onder ${MIN_IMPRESSIONS} vertoningen: niet beoordeeld`];
    const uit: string[] = [];
    if (detectMetaCreativeFatigue([a]).triggered.length > 0) uit.push("fatigue");
    if (detectMetaRankingWeakness([a]).triggered.length > 0) {
      const as = [
        isBelowAverage(a.qualityRanking) ? "kwaliteit" : null,
        isBelowAverage(a.engagementRanking) ? "betrokkenheid" : null,
        isBelowAverage(a.conversionRanking) ? "conversie" : null,
      ].filter(Boolean);
      uit.push(`ranking ${as.join("+")} below average`);
    }
    if (a.hookRate != null && medHook != null && medHook > 0 && a.hookRate < medHook * HOOK_HOLD_BENCH_FRAC) uit.push("hook zwak");
    if (a.holdRate != null && medHold != null && medHold > 0 && a.holdRate < medHold * HOOK_HOLD_BENCH_FRAC) uit.push("hold zwak");
    return uit;
  };

  const metSignaal = nu.map((a) => ({ a, s: signalen(a) }));
  const telt = (x: { s: string[] }) => x.s.length > 0 && !x.s[0].startsWith("onder ");
  metSignaal.sort((x, y) => Number(telt(y)) - Number(telt(x)) || (spend.get(y.a.entityId) ?? 0) - (spend.get(x.a.entityId) ?? 0));
  const getoond = metSignaal.slice(0, MAX_CREATIVE_RIJEN);
  const weg = metSignaal.length - getoond.length;

  const rijen: CreativeRij[] = getoond.map(({ a, s }) => {
    const v = vorig.get(a.entityId);
    const f = (x: number | null | undefined) => (x == null ? null : String(rond(x)));
    return {
      advertentie: a.adName,
      campagne: a.campaignName ?? null,
      spend_28d: rond(spend.get(a.entityId) ?? 0),
      vertoningen_28d: a.impressions,
      frequentie_28d: a.frequency == null ? null : rond(a.frequency),
      frequentie_28d_vorig: v?.frequency == null ? null : rond(v.frequency),
      dagfrequentie: trend(f(v?.dailyFrequency), f(a.dailyFrequency)),
      link_ctr: ctrTekst(a.linkCtr, v?.linkCtr ?? null),
      hook_rate: trend(v?.hookRate == null ? null : pct(v.hookRate), a.hookRate == null ? null : pct(a.hookRate)),
      hold_rate: trend(v?.holdRate == null ? null : pct(v.holdRate), a.holdRate == null ? null : pct(a.holdRate)),
      ranking_kwaliteit: trend(v?.qualityRanking ?? null, a.qualityRanking),
      ranking_betrokkenheid: trend(v?.engagementRanking ?? null, a.engagementRanking),
      ranking_conversie: trend(v?.conversionRanking ?? null, a.conversionRanking),
      signaal: s.length > 0 ? s.join("; ") : "geen",
    };
  });

  const zonderFrequentie = nu.filter((a) => a.impressions >= MIN_IMPRESSIONS && a.frequency == null).length;
  const mediaan = [
    medHook != null ? `hook ${pct(medHook)}` : null,
    medHold != null ? `hold ${pct(medHold)}` : null,
  ].filter(Boolean).join(", ");

  const regels = [
    `## Creatives (voorberekend: laatste ${WINDOW_DAYS} dagen tegen de ${WINDOW_DAYS} daarvoor, verankerd aan de laatste dag met data)`,
    `Notatie "vorig → nu". De kolom signaal is in code berekend met de drempels van de Meta-signaaldetectie:`,
    `- fatigue: frequentie_28d ≥ ${FREQUENCY_FATIGUE} EN link-CTR ≥ ${Math.round(PERF_DROP * 100)}% gedaald (of CPA ≥ ${Math.round(CPA_RISE * 100)}% gestegen bij ≥ ${MIN_CONVERSIONS_CPA} conversies in beide vensters)`,
    `- ranking: quality/engagement/conversion ranking BELOW_AVERAGE (Meta's eigen oordeel)`,
    `- hook/hold zwak: onder ${Math.round(HOOK_HOLD_BENCH_FRAC * 100)}% van de accountmediaan${mediaan ? ` (${mediaan})` : ""}`,
    `- alleen advertenties met ≥ ${MIN_IMPRESSIONS} vertoningen in het venster.`,
    `frequentie_28d is vertoningen gedeeld door het over 28 dagen ontdubbelde bereik; dagfrequentie is het gemiddelde van de dagwaarden en alleen een trend, niet tegen een drempel te leggen.`,
    // Een queryfout is iets anders dan een periodelezing die (nog) niet gesynct is: de eerste
    // vraagt om de data te herstellen, de tweede om de sync af te wachten.
    ...(zonderFrequentie > 0
      ? [`Frequentie_28d ontbreekt voor ${zonderFrequentie} advertentie(s) (${input.periodeFout ? `periodelezing kon niet worden opgehaald: ${input.periodeFout}` : "periodelezing niet gesynct"}): fatigue is daar niet te beoordelen, meld dat in plaats van "geen fatigue".`]
      : []),
    ...(input.periodeAfgekapt ? [`Let op: de periodelezing is afgekapt op de ophaalgrens; voor advertenties zonder frequentie_28d kan dat de reden zijn.`] : []),
    ...(input.namenFout ? [`Let op: de namen konden niet worden opgehaald (${input.namenFout}); advertenties en campagnes staan met hun id.`] : []),
    `Rapporteer elke advertentie met een signaal, met de getallen uit deze tabel:`,
    META_CREATIVE_MELDING,
    "```",
    toPromptTable(rijen, { compact: true, voet: (leeg) => (leeg.length > 0 ? `niet gemeten: ${leeg.join(", ")}` : "") }),
    "```",
  ];
  if (weg > 0) regels.push(`En nog ${weg} advertentie(s) zonder signaal met minder spend, niet getoond.`);
  if (input.afgekapt) regels.push(`Let op: de dagrijen zijn afgekapt op de ophaalgrens; het vorige venster kan onvolledig zijn.`);
  return { tekst: regels.join("\n"), rijen };
}

/**
 * Haalt wat de tabel nodig heeft. Een fout of een ontbrekende tabel (meta_period_reach bestaat pas
 * na migratie 110) laat de weekly niet vallen: dan komt er een regel in het blok die zegt wat er
 * ontbreekt, en niet stil niets.
 */
export async function haalMetaCreativeTabel(supabase: SupabaseClient, clientId: string, periodEnd: string): Promise<CreativeTabel> {
  // Twee vensters plus een week speling: het anker is de laatste dag met data, niet vandaag.
  const sinds = addDays(periodEnd, -(2 * WINDOW_DAYS + 7));
  try {
    const [dag, periode, ads, campagnes] = await Promise.all([
      alleRijen<Record<string, unknown>>(
        (van, tot) => supabase
          .from("meta_ad_daily")
          .select("entity_id, date, impressions, link_clicks, spend, conversions, conversion_value, frequency, hook_rate, hold_rate, quality_ranking, engagement_rate_ranking, conversion_rate_ranking")
          .eq("client_id", clientId)
          .gte("date", sinds)
          .lte("date", periodEnd)
          .order("date", { ascending: false })
          .order("entity_id", { ascending: true })
          .range(van, tot),
        "meta_ad_daily",
      ),
      // syncMetaPeriodReach bewaart elke dag een nieuwe rij per advertentie, dus over ruim 60 dagen
      // komt een groot account boven een vaste limiet. Gepagineerd en NIEUWSTE eerst: valt er toch
      // iets af, dan de oudste rijen en niet die van het huidige venster. Een fout hier laat de
      // tabel staan (fatigue niet te beoordelen, met de reden); alleen de dagrijen zijn onmisbaar.
      alleRijen<Record<string, unknown>>(
        (van, tot) => supabase
          .from("meta_period_reach")
          .select("entity_id, period_start, period_end, impressions, reach")
          .eq("client_id", clientId)
          .eq("level", "ad")
          .gte("period_end", sinds)
          .order("period_end", { ascending: false })
          .order("entity_id", { ascending: true })
          .range(van, tot),
        "meta_period_reach",
      ).then(
        (r) => ({ ...r, fout: null as string | null }),
        (e: unknown) => ({ rijen: [] as Record<string, unknown>[], afgekapt: false, fout: e instanceof Error ? e.message : String(e) }),
      ),
      supabase.from("meta_ads").select("ad_id, name, campaign_id").eq("client_id", clientId).limit(5000),
      supabase.from("meta_campaigns").select("campaign_id, name").eq("client_id", clientId).limit(5000),
    ]);
    const namenFout = [
      ads.error ? `meta_ads: ${ads.error.message}` : null,
      campagnes.error ? `meta_campaigns: ${campagnes.error.message}` : null,
    ].filter(Boolean).join("; ");
    const campagneNaam = new Map(((campagnes.data ?? []) as Record<string, unknown>[]).map((c) => [String(c.campaign_id), String(c.name ?? c.campaign_id)]));
    const namen = new Map(((ads.data ?? []) as Record<string, unknown>[]).map((a) => [
      String(a.ad_id),
      { adName: String(a.name ?? a.ad_id), campaignName: campagneNaam.get(String(a.campaign_id)) ?? null },
    ]));
    return bouwMetaCreativeTabel({
      dagRijen: dag.rijen.map(normaliseerDagRij),
      periodeRijen: periode.rijen.map(normaliseerPeriodeRij),
      namen,
      afgekapt: dag.afgekapt,
      periodeFout: periode.fout ?? undefined,
      periodeAfgekapt: periode.afgekapt,
      namenFout: namenFout || undefined,
    });
  } catch (e) {
    const reden = e instanceof Error ? e.message : String(e);
    return { tekst: `## Creatives\nNiet beschikbaar: de advertentiedata kon niet worden opgehaald (${reden}). Beoordeel creatives alleen op de dagrijen hieronder.`, rijen: [] };
  }
}

/**
 * Het bericht van stap 2 van de Meta-weekly. Zonder creative-tabel is het dat van voorheen.
 *
 * De dagrijen gaan bewust NIET compact, ook niet met WEEKLY_COMPACT: anders landen twee
 * wijzigingen aan stap 2 tegelijk (het blok en andere dagtabellen) en is een verschuiving in de
 * uitkomst aan geen van beide toe te schrijven. Compacte dagrijen hier pas na een eigen meting.
 */
export function metaWeeklyStap2Bericht(input: {
  clientId: string;
  periodStart: string;
  periodEnd: string;
  sharedContext: string;
  stap1: string;
  creatives: string;
  adsetRijen: unknown[];
  adRijen: unknown[];
}): string {
  const creatives = input.creatives ? `\n\n${input.creatives}` : "";
  return `Voer stap 2 uit voor client "${input.clientId}" (Meta Ads).
Periode: ${input.periodStart} t/m ${input.periodEnd}.${input.sharedContext}

## Conclusie stap 1 (Account Health Check)
${input.stap1}${creatives}

## Ad Set Performance (laatste 7 dagen + frequency/hook rate trend uit de 14-dagen ophaal, voor bleeders en creative fatigue)
\`\`\`
${toPromptTable(input.adsetRijen)}
\`\`\`

## Ad/Creative Performance (laatste 7 dagen, voor bleeders en creative fatigue)
\`\`\`
${toPromptTable(input.adRijen)}
\`\`\``;
}
