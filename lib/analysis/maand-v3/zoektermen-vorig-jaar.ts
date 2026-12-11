// De zoektermen van DEZELFDE MAAND VORIG JAAR voor de maandanalyse: live bij Google, in het geheugen, niet bewaard.
//
// WAAROM (besluit eigenaar 11 december 2026). De zoektermrapporten worden niet 13 maanden bewaard (opslagkosten, en
// "niet alles zelf hosten terwijl de API keurig de data kan opleveren"); de bewaarregel blijft twee maanden (migratie
// 077/135, privacyverklaring 7). Voor de jaar-op-jaar-vergelijking leest de maandanalyse daarom op het moment van draaien
// één search_term_view-vraag over de maand van een jaar eerder:
//   - met de koppeling van het eigen bureau (googleToegangVoorKlant), nooit een omgevingstoken;
//   - onder het dagplafond van de live lezingen (metLivePlafond, 1 operatie; lib/google-db/__geen_live_lezing_test.ts
//     noemt dit bestand in TOEGESTAAN met de reden);
//   - de rijen blijven in het geheugen: geen tabel, geen sop_analysis_output met de ruwe lijst. Alleen wat eruit volgt
//     (een korte tabel in de prompt van de zoektermstap, en wat de analyse daarover schrijft) gaat verder. Een prompt komt
//     alleen bij een demo-klant in eval_fixtures (legAanroepVast weigert een echte klant).
//   - lukt het niet (plafond, teller, fout van Google, geen koppeling, geen account-id, terugtest), dan één vaste zin
//     (ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT), nooit de ruwe fout (die staat in de log). Dat is GEEN gat van de sync: de
//     volledigheidspoort telt het als "live niet gelukt" (zoektermenVorigJaarOordeel in lib/sync/volledigheid.ts).
//
// PERFORMANCE MAX niet: search_term_view heeft rijen per advertentiegroep en PMax heeft er geen; de PMax-zoektermen met
// kosten geeft alleen campaign_search_term_view, een andere resource en dus een tweede operatie.
//
// Toets: lib/analysis/maand-v3/__zoektermen_vorig_jaar_test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getZoektermenVoorPeriode, type GoogleAdsCredentials, type ZoektermPeriodeRij } from "@/lib/api/google-ads";
import { googleToegangVoorKlant, type GoogleToegang } from "@/lib/tenancy/credentials";
import { externAccountId } from "@/lib/tenancy/klanten";
import { metLivePlafond } from "@/lib/sync/live-plafond";
import { actieveTerugtest } from "@/lib/terugtest/actief";
import { logger } from "@/lib/logger";

/** Wat de lezing kost: één search_term_view-vraag. */
export const ZOEKTERMEN_VORIG_JAAR_OPERATIES = 1;

/** De enige zin die een gebruiker of het model ziet als de lezing niet lukte, welke reden het ook is. */
export const ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT = "bij deze analyse niet live bij Google opgehaald (wij bewaren zoektermen twee maanden; dit is geen ontbrekende data van de synchronisatie)";

/** Een zoekterm opgeteld over de maand (alle campagnes en advertentiegroepen). */
export interface TermTotaal {
  term: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
}

export type ZoektermenVorigJaar =
  | { ok: true; maand: string; termen: TermTotaal[] }
  | { ok: false; maand: string; zin: string; reden: string };

/** De maand van een jaar eerder ("YYYY-MM") en het venster ervan (eerste en laatste dag). Zuiver. */
export function vorigJaarVenster(analyseMaand: string): { maand: string; van: string; tot: string } {
  const j = Number(analyseMaand.slice(0, 4)) - 1, m = Number(analyseMaand.slice(5, 7));
  const maand = `${j}-${String(m).padStart(2, "0")}`;
  const laatste = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return { maand, van: `${maand}-01`, tot: `${maand}-${String(laatste).padStart(2, "0")}` };
}

const sleutel = (t: unknown) => String(t ?? "").toLowerCase().trim();
const getal = (v: unknown) => Number(v ?? 0) || 0;

/** De rijen van Google per term opgeteld (een term staat per advertentiegroep). Zuiver. */
export function totalenUitGoogle(rijen: readonly ZoektermPeriodeRij[]): TermTotaal[] {
  const per = new Map<string, TermTotaal>();
  for (const r of rijen) {
    const k = sleutel(r.searchTerm);
    if (!k) continue;
    const t = per.get(k) ?? { term: r.searchTerm.trim(), impressions: 0, clicks: 0, cost: 0, conversions: 0 };
    t.impressions += getal(r.impressions); t.clicks += getal(r.clicks); t.cost += getal(r.cost); t.conversions += getal(r.conversions);
    per.set(k, t);
  }
  return [...per.values()];
}

/** De rijen van ads_search_terms_monthly in de focusmaand per term opgeteld. Zuiver. */
export function totalenUitMaandtabel(rijen: readonly Record<string, unknown>[], focusMaand: string): TermTotaal[] {
  const per = new Map<string, TermTotaal>();
  for (const r of rijen) {
    if (String(r.month ?? "").slice(0, 7) !== focusMaand) continue;
    const k = sleutel(r.search_term);
    if (!k) continue;
    const t = per.get(k) ?? { term: String(r.search_term).trim(), impressions: 0, clicks: 0, cost: 0, conversions: 0 };
    t.impressions += getal(r.impressions); t.clicks += getal(r.clicks); t.cost += getal(r.cost); t.conversions += getal(r.conversions);
    per.set(k, t);
  }
  return [...per.values()];
}

export interface JaarOpJaarTerm { term: string; vorig: TermTotaal; nu: TermTotaal | null }

export interface ZoektermVergelijking {
  maandNu: string;
  maandVorig: string;
  termenNu: number;
  termenVorig: number;
  conversiesVorig: number;
  /** Het deel van de conversies van vorig jaar op termen die nu weer klikken hebben (0..1), null zonder conversies. */
  conversiesVorigNogActief: number | null;
  /** Vorig jaar minstens één conversie, nu geen klik. */
  verdwenen: JaarOpJaarTerm[];
  /** Vorig jaar minstens VERSLECHTERD_MIN_CONV conversies, nu hooguit de helft. */
  verslechterd: JaarOpJaarTerm[];
  /** Vorig jaar veel klikken zonder conversie, nu geen klik: mogelijk seizoensvraag die nog moet komen of weg is. */
  seizoen: JaarOpJaarTerm[];
}

export const VERSLECHTERD_MIN_CONV = 2;
/** Een term zonder conversie telt als mogelijke seizoensterm vanaf zoveel klikken vorig jaar. */
export const SEIZOEN_MIN_KLIKKEN = 10;
const MAX_PER_LIJST = 15;

/** De jaar-op-jaar-vergelijking per term. Alleen afgeleide lijsten (hoogstens MAX_PER_LIJST per soort). Zuiver. */
export function vergelijkZoektermen(nu: readonly TermTotaal[], vorig: readonly TermTotaal[], maandNu: string, maandVorig: string): ZoektermVergelijking {
  const nuPer = new Map(nu.map((t) => [sleutel(t.term), t]));
  const paar = (v: TermTotaal): JaarOpJaarTerm => ({ term: v.term, vorig: v, nu: nuPer.get(sleutel(v.term)) ?? null });
  const alle = vorig.map(paar);
  const conversiesVorig = vorig.reduce((s, t) => s + t.conversions, 0);
  const nogActief = alle.filter((p) => p.nu && p.nu.clicks > 0).reduce((s, p) => s + p.vorig.conversions, 0);
  const verdwenen = alle.filter((p) => p.vorig.conversions >= 1 && (!p.nu || p.nu.clicks === 0))
    .sort((a, b) => b.vorig.conversions - a.vorig.conversions || b.vorig.cost - a.vorig.cost).slice(0, MAX_PER_LIJST);
  const verslechterd = alle.filter((p) => p.vorig.conversions >= VERSLECHTERD_MIN_CONV && p.nu && p.nu.clicks > 0 && p.nu.conversions <= p.vorig.conversions / 2)
    .sort((a, b) => (b.vorig.conversions - (b.nu?.conversions ?? 0)) - (a.vorig.conversions - (a.nu?.conversions ?? 0))).slice(0, MAX_PER_LIJST);
  const seizoen = alle.filter((p) => p.vorig.conversions < 1 && p.vorig.clicks >= SEIZOEN_MIN_KLIKKEN && (!p.nu || p.nu.clicks === 0))
    .sort((a, b) => b.vorig.clicks - a.vorig.clicks).slice(0, 10);
  return {
    maandNu, maandVorig, termenNu: nu.length, termenVorig: vorig.length, conversiesVorig,
    conversiesVorigNogActief: conversiesVorig > 0 ? nogActief / conversiesVorig : null,
    verdwenen, verslechterd, seizoen,
  };
}

const r1 = (x: number) => (Math.round(x * 10) / 10).toLocaleString("nl-NL");
const r0 = (x: number) => Math.round(x).toLocaleString("nl-NL");

function regel(p: JaarOpJaarTerm): string {
  const nu = p.nu ? `${r0(p.nu.clicks)} klikken, ${r1(p.nu.conversions)} conv., kosten ${r0(p.nu.cost)}` : "geen klikken";
  return `| ${p.term.replace(/\|/g, "/")} | ${r0(p.vorig.clicks)} klikken, ${r1(p.vorig.conversions)} conv., kosten ${r0(p.vorig.cost)} | ${nu} |`;
}

function tabel(kop: string, lijst: readonly JaarOpJaarTerm[], maandVorig: string, maandNu: string): string {
  if (lijst.length === 0) return `### ${kop}\nGeen.`;
  return [`### ${kop}`, `| zoekterm | ${maandVorig} | ${maandNu} |`, "|---|---|---|", ...lijst.map(regel)].join("\n");
}

/**
 * De sectie voor de prompt van de zoektermstap: bij een gelukte lezing de afgeleide lijsten, anders de vaste zin met
 * de instructie er geen conclusie uit te trekken. Zuiver.
 */
export function zoektermenJaarOpJaarSectie(uit: ZoektermenVorigJaar, nu: readonly TermTotaal[], maandNu: string): string {
  const kop = `## Zoektermen jaar op jaar: ${maandNu} tegen ${uit.maand}`;
  if (!uit.ok) {
    return `${kop}\n\nZoektermen van ${uit.maand}: ${uit.zin}. Trek geen conclusie over zoektermen van vorig jaar en noem dit niet als ontbrekende data.`;
  }
  const v = vergelijkZoektermen(nu, uit.termen, maandNu, uit.maand);
  const aandeel = v.conversiesVorigNogActief === null ? "geen conversies op zoektermen vorig jaar" : `${Math.round(v.conversiesVorigNogActief * 100)}% van de ${r1(v.conversiesVorig)} conversies van vorig jaar zat op termen die nu weer klikken hebben`;
  return [
    kop,
    "",
    `Vorig jaar live bij Google gelezen voor deze analyse (Search en Shopping, zonder Performance Max; niet bewaard); ${maandNu} uit de synchronisatie. ${v.termenVorig} termen met klikken vorig jaar, ${v.termenNu} nu; ${aandeel}. Gebruik dit voor de jaar-op-jaar-diagnose: termen die vorig jaar converteerden en nu ontbreken of verslechteren, en seizoensvraag. Een term die nu ontbreekt, kan uitgesloten, gepauzeerd of door een zoekwoordwijziging verdwenen zijn: controleer dat voordat je een actie adviseert.`,
    "",
    tabel("Vorig jaar met conversies, nu geen klikken", v.verdwenen, uit.maand, maandNu),
    "",
    tabel(`Vorig jaar minstens ${VERSLECHTERD_MIN_CONV} conversies, nu hooguit de helft`, v.verslechterd, uit.maand, maandNu),
    "",
    tabel("Vorig jaar veel klikken zonder conversie, nu geen klikken (seizoen?)", v.seizoen, uit.maand, maandNu),
  ].join("\n");
}

export interface LeesOpties {
  toegang?: (sb: SupabaseClient, clientId: string) => Promise<GoogleToegang>;
  accountId?: (sb: SupabaseClient, clientId: string) => Promise<string | null>;
  lees?: (credentials: GoogleAdsCredentials, customerId: string, van: string, tot: string) => Promise<ZoektermPeriodeRij[]>;
  plafond?: typeof metLivePlafond;
  terugtest?: () => boolean;
  nuMs?: number;
}

/**
 * De zoektermen van dezelfde maand vorig jaar, live (zie de kop). Gooit nooit: elke reden om niet te lezen komt terug
 * als { ok: false, zin: ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT, reden } (de reden alleen voor de log).
 */
export async function leesZoektermenVorigJaar(sb: SupabaseClient, clientId: string, analyseMaand: string, opts: LeesOpties = {}): Promise<ZoektermenVorigJaar> {
  const { maand, van, tot } = vorigJaarVenster(analyseMaand);
  const niet = (reden: string): ZoektermenVorigJaar => {
    logger.warn(`[zoektermen-vorig-jaar] ${clientId} ${maand}: niet live gelezen (${reden})`);
    return { ok: false, maand, zin: ZOEKTERMEN_VORIG_JAAR_NIET_GELUKT, reden };
  };
  try {
    // Een terugtest leest nooit live (de stand van na de peildatum); queryGoogleAds zou ook weigeren.
    if ((opts.terugtest ?? (() => actieveTerugtest() !== null))()) return niet("terugtest");
    const toegang = await (opts.toegang ?? googleToegangVoorKlant)(sb, clientId);
    if (!toegang.ok) return niet(`geen toegang: ${toegang.toestand}`);
    const customerId = await (opts.accountId ?? externAccountId)(sb, clientId);
    if (!customerId) return niet("geen Google-account-id");
    const lees = opts.lees ?? getZoektermenVoorPeriode;
    const uit = await (opts.plafond ?? metLivePlafond)(
      sb,
      { soort: "maand_zoektermen_vorig_jaar", operaties: ZOEKTERMEN_VORIG_JAAR_OPERATIES, sleutel: clientId, nuMs: opts.nuMs },
      () => lees(toegang.credentials, customerId, van, tot),
    );
    if (!uit.ok) return niet(uit.reden === "google" ? "fout van Google (zie de log van live-plafond)" : uit.reden);
    return { ok: true, maand, termen: totalenUitGoogle(uit.waarde) };
  } catch (e) {
    return niet(e instanceof Error ? e.message : String(e));
  }
}
