// De zoektermen van DEZELFDE MAAND VORIG JAAR voor de maandanalyse: live bij Google, in het geheugen, niet bewaard.
//
// WAAROM (besluit eigenaar 11 december 2026). De zoektermrapporten worden niet 13 maanden bewaard (opslagkosten, en
// "niet alles zelf hosten terwijl de API keurig de data kan opleveren"); de bewaarregel blijft twee maanden (migratie
// 077/135, privacyverklaring 7). Voor de jaar-op-jaar-vergelijking leest de maandanalyse daarom op het moment van draaien
// één campaign_search_term_view-vraag (alle campagnetypen) over de maand van een jaar eerder:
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
// PERFORMANCE MAX WEL, in dezelfde vraag (review 11 december 2026). De vraag is FROM campaign_search_term_view zonder
// filter op campagnetype: Search, Shopping en PMax samen, één operatie (getZoektermenVoorPeriode). De kant "nu" telt dan
// ads_search_terms_monthly (search_term_view: Search en Shopping) en ads_pmax_search_terms_monthly (campaign_search_term_view,
// alleen PMax) samen: twee bronnen zonder overlap in campagnes, dus geen dubbeltelling (pmaxKostenOverlap meet juist de
// overlap in TERMEN tussen die twee, niet in rijen). Zo leest een term die van Search naar PMax verschoof niet als
// verdwenen. Is de PMax-kant van nu niet gemeten (geen tabel, leesfout) of een gat, dan laat de vergelijking de PMax-rijen
// van vorig jaar weg en zegt dat (nuKantBesluit), anders zou elke PMax-term van vorig jaar "nu weg" zijn.
//
// DE KANT "NU" MOET COMPLEET ZIJN (review 11 december 2026). Is het oordeel over ads_search_terms_monthly een gat
// (inhalen loopt, ophalen mislukt, verdacht leeg) of is de lezing afgekapt op het plafond, dan is "nu" leeg of
// onvolledig, en zou elke converteerder van vorig jaar als "nu geen klikken" in de lijst staan. Dan geen live lezing (dat
// spaart ook de operatie) en één vaste zin (zoektermenNuOnvolledig); ook dat is geen gat van vorig jaar.
//
// LUI (review 11 december 2026): de route leest pas vlak voor de zoektermstap (stap 7), en alleen als die stap draait;
// geen zoekdata of een harde skip van stap 7 kost geen operatie. Het oordeel in de volledigheid wordt dan bijgewerkt
// (voor de tekstpoort en de stappen erna).
//
// NIET OVERNEMEN: de sectie zegt het model de tabellen niet over te nemen en alleen termen bij een bevinding te noemen;
// de uitvoer van stap 7 wordt opgeslagen (sop_analysis_output), en een gekopieerde tabel was dan alsnog een lijst van
// vorig jaar in de opslag. Hoogstens MAX_PER_LIJST rijen per lijst.
//
// DEMO (bewuste keuze, review 11 december 2026): de demo-klanten hebben geen extern account-id en hun bureau geen
// koppeling, dus een demo-maandrun krijgt "[live niet gelukt]" en de vaste zin; er gaat geen Google-aanroep uit. Geen
// nep-termen uit de seed: dan liet de demo een vergelijking zien die in het echt van Google komt, en de evaluatieset zou
// modeltekst over verzonnen termen van vorig jaar scoren. De vaste zin zegt het model er niets uit te concluderen.
//
// Toets: lib/analysis/maand-v3/__zoektermen_vorig_jaar_test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getZoektermenVoorPeriode, type GoogleAdsCredentials, type ZoektermPeriodeRij } from "@/lib/api/google-ads";
import { googleToegangVoorKlant, type GoogleToegang } from "@/lib/tenancy/credentials";
import { externAccountId } from "@/lib/tenancy/klanten";
import { metLivePlafond } from "@/lib/sync/live-plafond";
import { actieveTerugtest } from "@/lib/terugtest/actief";
import { isGat, type DatasetOordeel } from "@/lib/sync/volledigheid";
import { logger } from "@/lib/logger";

/** Wat de lezing kost: één campaign_search_term_view-vraag. */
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

/**
 * De zin als de kant "nu" niet compleet is: dan geen live lezing en geen vergelijking per term. Eén vaste vorm, met de
 * maand erin.
 */
export function zoektermenNuOnvolledig(maandNu: string): string {
  return `niet live opgehaald: de zoektermen van ${maandNu} zijn nog niet compleet, dus geen vergelijking per term (dit is geen ontbrekende data van vorig jaar)`;
}

export type ZoektermenVorigJaar =
  | { ok: true; maand: string; termen: TermTotaal[]; metPmax: boolean }
  | { ok: false; maand: string; zin: string; reden: string };

/** Wat de route weet over de kant "nu" voordat hij live leest. */
export interface NuKant {
  /** Het oordeel van de volledigheidspoort over ads_search_terms_monthly; null = niet beoordeeld. */
  zoektermOordeel: DatasetOordeel | null;
  /** De lezing van ads_search_terms_monthly is afgekapt op het plafond. */
  afgekapt: boolean;
  /** ads_pmax_search_terms_monthly in het venster; null = niet gemeten (geen tabel of leesfout). */
  pmaxRijen: readonly Record<string, unknown>[] | null;
  /** Het oordeel over ads_pmax_search_terms_monthly; null = niet beoordeeld. */
  pmaxOordeel: DatasetOordeel | null;
}

export type NuBesluit = { vergelijk: true; metPmax: boolean } | { vergelijk: false; reden: string };

/** Mag de vergelijking per term, en met of zonder PMax (zie de kop). Zuiver. */
export function nuKantBesluit(k: NuKant): NuBesluit {
  if (k.zoektermOordeel && isGat(k.zoektermOordeel)) return { vergelijk: false, reden: `zoektermen nu: ${k.zoektermOordeel.uitkomst}` };
  if (k.afgekapt) return { vergelijk: false, reden: "zoektermen nu: afgekapt op het plafond" };
  return { vergelijk: true, metPmax: k.pmaxRijen !== null && !(k.pmaxOordeel && isGat(k.pmaxOordeel)) };
}

/** De kant "nu": ads_search_terms_monthly plus (met PMax) ads_pmax_search_terms_monthly, per term over de focusmaand. Zuiver. */
export function nuTotalen(zoektermen: readonly Record<string, unknown>[], k: NuKant, metPmax: boolean, focusMaand: string): TermTotaal[] {
  return totalenUitMaandtabel(metPmax && k.pmaxRijen ? [...zoektermen, ...k.pmaxRijen] : zoektermen, focusMaand);
}

/** De maand van een jaar eerder ("YYYY-MM") en het venster ervan (eerste en laatste dag). Zuiver. */
export function vorigJaarVenster(analyseMaand: string): { maand: string; van: string; tot: string } {
  const j = Number(analyseMaand.slice(0, 4)) - 1, m = Number(analyseMaand.slice(5, 7));
  const maand = `${j}-${String(m).padStart(2, "0")}`;
  const laatste = new Date(Date.UTC(j, m, 0)).getUTCDate();
  return { maand, van: `${maand}-01`, tot: `${maand}-${String(laatste).padStart(2, "0")}` };
}

const sleutel = (t: unknown) => String(t ?? "").toLowerCase().trim();
const getal = (v: unknown) => Number(v ?? 0) || 0;

const isPmax = (type: string) => type.toUpperCase().includes("PERFORMANCE_MAX");

/** De rijen van Google per term opgeteld (een term staat per campagne); `metPmax` false laat de PMax-campagnes weg. Zuiver. */
export function totalenUitGoogle(rijen: readonly ZoektermPeriodeRij[], metPmax = true): TermTotaal[] {
  const per = new Map<string, TermTotaal>();
  for (const r of rijen) {
    if (!metPmax && isPmax(r.campaignType)) continue;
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

/** De uitvoer van stap 7 wordt opgeslagen: geen lijst van vorig jaar erin (zie de kop). */
export const NIET_OVERNEMEN = "Neem deze tabellen niet over in je uitvoer; noem alleen de termen die bij een bevinding horen, met hun cijfers.";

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
  // Een lege of onvolledige kant "nu" komt hier niet: de route leest dan niet live (nuKantBesluit) en uit is { ok: false }.
  const kop = `## Zoektermen jaar op jaar: ${maandNu} tegen ${uit.maand}`;
  if (!uit.ok) {
    return `${kop}\n\nZoektermen van ${uit.maand}: ${uit.zin}. Trek geen conclusie over zoektermen van vorig jaar en noem dit niet als ontbrekende data.`;
  }
  const v = vergelijkZoektermen(nu, uit.termen, maandNu, uit.maand);
  const aandeel = v.conversiesVorigNogActief === null ? "geen conversies op zoektermen vorig jaar" : `${Math.round(v.conversiesVorigNogActief * 100)}% van de ${r1(v.conversiesVorig)} conversies van vorig jaar zat op termen die nu weer klikken hebben`;
  return [
    kop,
    "",
    `Vorig jaar live bij Google gelezen voor deze analyse (${uit.metPmax ? "Search, Shopping en Performance Max" : "Search en Shopping, zonder Performance Max: de PMax-zoektermen van nu zijn niet compleet"}; niet bewaard); ${maandNu} uit de synchronisatie${uit.metPmax ? ", Search, Shopping en Performance Max samen" : ""}. ${v.termenVorig} termen met klikken vorig jaar, ${v.termenNu} nu; ${aandeel}. Gebruik dit voor de jaar-op-jaar-diagnose: termen die vorig jaar converteerden en nu ontbreken of verslechteren, en seizoensvraag. Een term die nu ontbreekt, kan uitgesloten, gepauzeerd of door een zoekwoordwijziging verdwenen zijn: controleer dat voordat je een actie adviseert.`,
    "",
    NIET_OVERNEMEN,
    "",
    tabel("Vorig jaar met conversies, nu geen klikken", v.verdwenen, uit.maand, maandNu),
    "",
    tabel(`Vorig jaar minstens ${VERSLECHTERD_MIN_CONV} conversies, nu hooguit de helft`, v.verslechterd, uit.maand, maandNu),
    "",
    tabel("Vorig jaar veel klikken zonder conversie, nu geen klikken (seizoen?)", v.seizoen, uit.maand, maandNu),
  ].join("\n");
}

export interface LeesOpties {
  /** Met de PMax-campagnes van vorig jaar (nuKantBesluit); standaard ja. */
  metPmax?: boolean;
  toegang?: (sb: SupabaseClient, clientId: string) => Promise<GoogleToegang>;
  accountId?: (sb: SupabaseClient, clientId: string) => Promise<string | null>;
  lees?: (credentials: GoogleAdsCredentials, customerId: string, van: string, tot: string) => Promise<ZoektermPeriodeRij[]>;
  plafond?: typeof metLivePlafond;
  terugtest?: () => boolean;
  nuMs?: number;
}

/**
 * De hele stap voor de route: eerst de kant "nu" (nuKantBesluit; onvolledig = geen lezing, geen operatie), dan live lezen,
 * en de sectie voor de prompt. Gooit nooit.
 */
export async function zoektermenJaarOpJaar(
  sb: SupabaseClient, clientId: string, analyseMaand: string, zoektermenNu: readonly Record<string, unknown>[], k: NuKant, opts: LeesOpties = {},
): Promise<{ uit: ZoektermenVorigJaar; sectie: string }> {
  const besluit = nuKantBesluit(k);
  if (!besluit.vergelijk) {
    const { maand } = vorigJaarVenster(analyseMaand);
    logger.warn(`[zoektermen-vorig-jaar] ${clientId} ${maand}: niet live gelezen (${besluit.reden})`);
    const uit: ZoektermenVorigJaar = { ok: false, maand, zin: zoektermenNuOnvolledig(analyseMaand), reden: besluit.reden };
    return { uit, sectie: zoektermenJaarOpJaarSectie(uit, [], analyseMaand) };
  }
  const uit = await leesZoektermenVorigJaar(sb, clientId, analyseMaand, { ...opts, metPmax: besluit.metPmax });
  return { uit, sectie: zoektermenJaarOpJaarSectie(uit, nuTotalen(zoektermenNu, k, besluit.metPmax, analyseMaand), analyseMaand) };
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
    const metPmax = opts.metPmax ?? true;
    return { ok: true, maand, termen: totalenUitGoogle(uit.waarde, metPmax), metPmax };
  } catch (e) {
    return niet(e instanceof Error ? e.message : String(e));
  }
}
