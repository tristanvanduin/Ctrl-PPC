// "Niet voor klant" en de API: een meekijker (rol viewer) hoort de data van een blok dat voor hem
// verborgen is ook via de API niet op te halen (besluit eigenaar, 7 december 2026). Tot dan liet
// alleen de indeling het blok weg (lib/indeling/kijker.ts); de route erachter gaf de data aan
// iedereen met client:read, en dat heeft de viewer.
//
// WAT DIT WEL EN NIET DICHTZET. Deze controle sluit een ROUTE, niet de TABELLEN erachter. Er is
// vandaag een route die alleen data van verborgen blokken levert (/api/overzicht/logboek), en die
// weigert de viewer. Maar van de zes bronnen van het logboek leest de viewer er vijf ook elders, met
// hetzelfde client:read (LOGBOEK_BRONNEN_ELDERS hieronder; de test legt elke regel tegen de code).
// Alleen de lijst met analyseruns (generation_jobs) krijgt hij nergens anders. Logboek en Wat nu zijn
// voor een viewer dus GEEN datagrens: dat vraagt eerst een besluit over de rol (mag een viewer
// client_notes en sprint_hypotheses lezen, dus notities, to-do's, voorstellen en hypothesen, en de
// syncruns en Code Rood-meldingen?), niet over de indeling.
//
// ── EEN REGEL, DEZELFDE ALS DE PAGINA ──────────────────────────────────────
//
// De route lost de indeling van de klant op zoals de pagina dat doet: de keuze van de klant, dan de
// bureaustandaard, dan de productstandaard (kiesIndeling in lib/indeling/sjablonen.ts, met dezelfde
// lezers als bouwIndelingAntwoord), en vraagt daarna kijkerBlokIds (kijker.ts) welke blokken de viewer
// ziet. Een blok dat het bureau voor deze klant op zichtbaar zette (voorKlant: true), mag dus wel; een
// blok dat in de indeling niet voorkomt, tekent de pagina van de viewer ook niet, en de route weigert
// het dan ook. De adresbalk (?indeling=) telt NIET: die kan de viewer zelf invullen.
//
// Voor elke andere rol verandert niets (admin, performance_marketeer, it, beurs_manager,
// brand_strateeg): die zien elk blok, ook "niet voor klant". Zonder afdwinging
// (O1_AUTH_ENFORCED=false buiten Vercel) en met het CRON_SECRET is er geen viewer.
//
// FAALT DICHT. Is de indeling van de klant niet te lezen (keuze, bureau of bureaustandaard), dan
// krijgt een viewer een 503 en geen data: "niet te lezen" is geen "zichtbaar". De andere rollen
// merken daar niets van; voor hen wordt niets gelezen.
//
// ── WELK BLOK, WELKE ROUTE (de inventaris van 7 december 2026) ─────────────
//
// Per blok dat "niet voor klant" kan zijn: waar zijn data vandaan komt, en of de route hier geblokt
// wordt. Blokken van de catalogus (lib/indeling/catalogus.ts) met nietVoorKlant: true staan bovenaan;
// daaronder de blokken die een bureau per klant op "niet voor klant" kan zetten.
//
//   blok           data                                            geblokt?
//   logboek        GET /api/overzicht/logboek (leesLogboek), uit   DEELS. De route is exclusief (alleen
//                  zes bronnen: code-rood, sync, analyses,         Logboek en Wat nu lezen hem) en
//                  voorstellen, hypothesen, notities               weigert de viewer met 403; de DATA
//                                                                  is dat niet. Alleen de analyseruns
//                                                                  (generation_jobs) leest hij nergens
//                                                                  anders. Code Rood via GET
//                                                                  /api/adoptie/code-rood (ook de
//                                                                  banner), de syncruns via GET
//                                                                  /api/sync[/kanaal] (de laatste vijf
//                                                                  per kanaal), voorstellen en
//                                                                  hypothesen via GET
//                                                                  /api/data/sprint_hypotheses
//                                                                  (Bevindingen, Sprintplanning),
//                                                                  notities en to-do's via GET
//                                                                  /api/data/client_notes (ClientNotes
//                                                                  onder elk tabblad, ook het
//                                                                  Overzicht). LOGBOEK_BRONNEN_ELDERS.
//   watnu          GET /api/overzicht/logboek (zelfde lijst):      NEE, in feite. De route geeft een
//                  open to-do's (client_notes) en wachtende        viewer die alleen Wat nu ziet alleen
//                  voorstellen (sprint_hypotheses)                 die regels, en wie geen van beide
//                                                                  ziet een 403. Maar beide bronnen
//                                                                  leest hij elders: ClientNotes staat
//                                                                  onder het blok op dezelfde pagina,
//                                                                  de voorstellen staan op Bevindingen
//                                                                  en in /api/data/sprint_hypotheses.
//   weglekken      /api/data/<kanaal>_campaign_daily, de           NEE: dezelfde rijen tekenen het blok
//                  campagnenamen en client_settings (dbSelect)     Campagnes en het kanaaltabblad ("Wat
//                                                                  er draait"), en de tabel Waar het
//                                                                  weglekt staat ook op de tabbladen
//                                                                  Meta, LinkedIn en Microsoft. De
//                                                                  bleeders zijn een filter in de
//                                                                  browser, geen eigen bron.
//   gezondheid     /api/blended/client-data en de Google-          NEE: dezelfde bron als Kerncijfers,
//                  klantdata en prognose (ClientDataProvider)      Verloop en Pacing; de ranking wordt
//                                                                  in de browser berekend.
//   kerncijfers,   /api/blended/client-data, /api/data/*,          NEE: gedeelde bronnen, ook gelezen
//   kanaalkaarten, ads_campaign_monthly                            door de kanaaltabbladen en andere
//   maandtrend,                                                    blokken.
//   kanaaltotalen,
//   verdeling,
//   doel, pacing,
//   jaarprognose,
//   beursweken
//   campagnes      /api/data/<kanaal>_campaign_daily,              NEE: dezelfde tabellen tonen de
//                  ads_campaign_monthly                            kanaaltabbladen.
//   geo            GET /api/geo?channel=blended                    NEE: de vorm channel=blended leest
//                                                                  alleen dit blok, maar het is de som
//                                                                  van /api/geo per kanaal, en die
//                                                                  staat op de kanaaltabbladen. Een
//                                                                  slot op de som verbergt niets.
//   creatives      /api/data/ads_creative_performance,             NEE: dezelfde tabel Beste
//                  meta_ads, meta_creatives, ...                   advertenties staat op de
//                                                                  kanaaltabbladen.
//
// DE KANAALTABBLADEN (fase 7, lib/indeling/kanaal-catalogus.ts). Hun blokken heten soms hetzelfde
// maar zijn een eigen catalogus; standaard niet voor klant zijn daar `weglekken` en `zoektermen`. Geen
// van beide krijgt een slot op de route, en dus staat er niets bij in VERBORGEN_BLOK_ROUTES:
//
//   zoektermen     wastefulSearchTerms uit GET                     NEE: dezelfde route levert elk
//   (Google)       /api/google-ads/client-data                     Google-blok (ClientDataProvider), en
//                  (ClientDataProvider, getWastefulSearchTerms)     de tabel staat ook vast op
//                                                                  Campagnes > Google.
//   weglekken      /api/data/<kanaal>_campaign_daily en de         NEE: dezelfde rijen tekenen "Wat er
//   (kanaal)       namentabel (dbSelect)                           draait", en de tabel staat ook vast
//                                                                  op Campagnes > kanaal.
//   de rest        ClientDataProvider, ChannelDataProvider,        NEE: gedeeld met de standaard van het
//                  /api/geo?channel=<k>, /api/health/...,          tabblad en met Campagnes.
//                  ads_creative_performance, meta_*, linkedin_*
//
// Wat dat betekent: "niet voor klant" op een kanaaltabblad bepaalt wat de pagina van een viewer TEKENT
// (de server laat het blok weg, lib/indeling/kanaal-indeling.ts voorKijkerKanaal); de tabellen Waar
// het weglekt en de zoektermen ziet hij wel op het tabblad Campagnes, dat vast is. Ook daar is een
// echte afscherming een besluit over de rol.
//
// Wil "niet voor klant" voor die blokken ook een datagrens zijn, dan moet eerst de vraag beantwoord
// worden wat de viewer op de kanaaltabbladen, Bevindingen, Sprintplanning en in de notities hoort te
// zien: dat is een beslissing over de rol, niet over de indeling van het Overzicht.
//
// Elke route die deze controle hoort te hebben, staat in VERBORGEN_BLOK_ROUTES; de test
// (lib/indeling/__kijker_toegang_test.ts) eist dat elk bestand daarin kijkerBesluit aanroept, en dat
// elke route die leesLogboek aanroept in die lijst staat. Dat bewaakt de AGGREGERENDE functie, niet
// de tabellen: een dbSelect("client_notes") of dbSelect("sprint_hypotheses") in een nieuw onderdeel
// gaat gewoon door /api/data, en daar is client:read genoeg.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { BlokId } from "./catalogus";
import { bureausVanKlanten, kiesBureau, leesBureaustandaarden, leesKeuzes, type OpgeslagenKeuze } from "./keuze-opslag";
import { kiesIndeling } from "./sjablonen";
import { kijkerBlokIds } from "./kijker";
import { isKijker, type IndelingGebruikerServer } from "./indeling-server";
import type { Logboek, LogboekBronNaam, LogboekItem } from "@/lib/overzicht/logboek";

/** De routes die de data van een blok "niet voor klant" leveren, met de blokken waar die data bij hoort. */
export const VERBORGEN_BLOK_ROUTES: Readonly<Record<string, readonly BlokId[]>> = {
  "app/api/overzicht/logboek/route.ts": ["logboek", "watnu"],
};

/**
 * De serverbronnen die alleen data van een blok "niet voor klant" leveren. Een route die er een
 * aanroept, hoort in VERBORGEN_BLOK_ROUTES te staan; de test zoekt ze in app/api.
 */
export const VERBORGEN_BLOK_BRONNEN: readonly string[] = ["leesLogboek"];

/**
 * Per bron van het logboek: de tabellen, en waar een viewer (alleen client:read) dezelfde rijen ook
 * leest zonder deze controle. Leeg = nergens anders, zover nagegaan op 7 december 2026. De test legt
 * elke regel tegen de code (het leesbeleid van /api/data, capabilityForApi en de routes zelf); sluit
 * iemand zo'n weg of opent hij er een, dan faalt de test tot deze lijst weer klopt. Dit is de eerlijke
 * stand: de 403 op het logboek is een slot op de som, en alleen de analyseruns zitten er echt achter.
 * (De chat leest sprint_hypotheses ook, maar alleen in de POST, en die eist settings:write.)
 */
export const LOGBOEK_BRONNEN_ELDERS: Readonly<Record<LogboekBronNaam, { tabellen: readonly string[]; elders: readonly string[] }>> = {
  "code-rood": { tabellen: ["code_rood_meldingen"], elders: ["/api/adoptie/code-rood"] },
  sync: {
    tabellen: ["sync_runs", "meta_sync_runs", "linkedin_sync_runs", "microsoft_sync_runs"],
    elders: ["/api/sync", "/api/sync/meta", "/api/sync/linkedin", "/api/sync/microsoft"],
  },
  analyses: { tabellen: ["generation_jobs"], elders: [] },
  voorstellen: { tabellen: ["sprint_hypotheses"], elders: ["/api/data/sprint_hypotheses"] },
  hypothesen: { tabellen: ["sprint_hypotheses"], elders: ["/api/data/sprint_hypotheses"] },
  notities: { tabellen: ["client_notes"], elders: ["/api/data/client_notes"] },
};

/** De melding bij een 403. Kort, en zonder te zeggen wat er in het blok staat. */
export const VERBORGEN_BLOK_TEKST = "Dit onderdeel is voor meekijkers niet beschikbaar";

/**
 * Wat de route over de vrager weet:
 *   geen_kijker  een andere rol, geen afdwinging of het CRON_SECRET: niets verandert;
 *   kijker       een viewer, met de blokken die hij bij deze klant ziet;
 *   fout         een viewer, maar de indeling was niet te lezen (dicht).
 */
export type KijkerBesluit =
  | { soort: "geen_kijker" }
  | { soort: "kijker"; zichtbaar: ReadonlySet<BlokId> }
  | { soort: "fout"; melding: string };

/** Zuiver: welke blokken de viewer ziet bij deze keuze en bureaustandaard. Dezelfde keten als de pagina. */
export function zichtbaarVoorKijker(keuze: OpgeslagenKeuze | null, bureaustandaard: OpgeslagenKeuze | null): ReadonlySet<BlokId> {
  return kijkerBlokIds(kiesIndeling({ url: null, keuze, bureau: bureaustandaard }).indeling);
}

/**
 * Leest de geldende indeling van de klant en geeft de blokken die een viewer ziet. Zonder database
 * (geen service-rol) is er geen keuze en geen standaard: de productstandaard, zoals de pagina dan ook
 * toont. Een leesfout geeft `fout`: dicht, niet de productstandaard.
 */
export async function leesKijkerZicht(db: SupabaseClient | null, clientId: string): Promise<{ zichtbaar: ReadonlySet<BlokId> } | { fout: string }> {
  if (!db) return { zichtbaar: zichtbaarVoorKijker(null, null) };
  const [keuzes, bureaus] = await Promise.all([leesKeuzes(db, [clientId]), bureausVanKlanten(db, [clientId])]);
  if (keuzes.error) return { fout: `keuze: ${keuzes.error}` };
  if (bureaus.error) return { fout: `bureau: ${bureaus.error}` };
  const bureau = kiesBureau(bureaus.bureaus.get(clientId));
  let bureaustandaard: OpgeslagenKeuze | null = null;
  if (bureau) {
    const standaard = await leesBureaustandaarden(db, [bureau]);
    if (standaard.error) return { fout: `bureaustandaard: ${standaard.error}` };
    bureaustandaard = standaard.standaarden.get(bureau) ?? null;
  }
  return { zichtbaar: zichtbaarVoorKijker(keuzes.keuzes.get(clientId) ?? null, bureaustandaard) };
}

/**
 * Het besluit voor één verzoek. De toegang tot de klant (recht, scope, bureaugrens) is vooraf
 * getoetst door de route (vereisKlantToegangUitBody); dit komt erbovenop en leest alleen voor een viewer.
 */
export async function kijkerBesluit(
  db: SupabaseClient | null,
  user: IndelingGebruikerServer,
  clientId: string,
  afgedwongen: boolean,
): Promise<KijkerBesluit> {
  if (!isKijker(user, afgedwongen)) return { soort: "geen_kijker" };
  try {
    const zicht = await leesKijkerZicht(db, clientId);
    return "fout" in zicht ? { soort: "fout", melding: zicht.fout } : { soort: "kijker", zichtbaar: zicht.zichtbaar };
  } catch (e) {
    return { soort: "fout", melding: e instanceof Error ? e.message : String(e) };
  }
}

/** Mag deze gebruiker de data van dit blok bij deze klant zien? Voor elke rol behalve viewer: ja. */
export async function magKijkerBlokZien(
  db: SupabaseClient | null,
  user: IndelingGebruikerServer,
  clientId: string,
  blokId: BlokId,
  afgedwongen: boolean,
): Promise<boolean> {
  const b = await kijkerBesluit(db, user, clientId, afgedwongen);
  return b.soort === "geen_kijker" || (b.soort === "kijker" && b.zichtbaar.has(blokId));
}

/**
 * De weigering voor een route waarvan de data bij `blokken` hoort: null als de vrager er minstens één
 * van ziet, anders een 403 (of een 503 als de indeling niet te lezen was). De melding van de database
 * gaat naar het serverlog, niet naar de viewer.
 */
export function weigeringVerborgenBlok(besluit: KijkerBesluit, blokken: readonly BlokId[]): Response | null {
  if (besluit.soort === "geen_kijker") return null;
  if (besluit.soort === "fout") {
    console.error(`[kijker-toegang] indeling niet te lezen, viewer geweigerd: ${besluit.melding}`);
    return Response.json({ error: "Dit onderdeel kon niet geladen worden; probeer het later opnieuw" }, { status: 503 });
  }
  return blokken.some((b) => besluit.zichtbaar.has(b)) ? null : Response.json({ error: VERBORGEN_BLOK_TEKST }, { status: 403 });
}

// ── Het logboek: één route, twee blokken ────────────────────────────────────

const WAT_NU_BRONNEN: readonly LogboekBronNaam[] = ["voorstellen", "notities"];

/** Een regel die Wat nu kan tonen (watNuItems in lib/overzicht/trechter.ts): een open to-do of een voorstel. */
export function isWatNuRegel(i: LogboekItem): boolean {
  return (i.soort === "todo" && i.chip === "open") || i.soort === "voorstel";
}

/**
 * Het logboek zoals deze vrager het krijgt. Ziet een viewer het Logboek niet maar Wat nu wel, dan
 * alleen wat Wat nu toont: geen syncs, meldingen, analyses, hypothesen of notities, en alleen de
 * bronregels van de voorstellen en de notities, met het aantal van wat er overblijft. Het totaal
 * wachtende voorstellen blijft: Wat nu noemt het.
 */
export function logboekVoorVrager(logboek: Logboek, besluit: KijkerBesluit): Logboek {
  if (besluit.soort !== "kijker" || besluit.zichtbaar.has("logboek")) return logboek;
  const items = logboek.items.filter(isWatNuRegel);
  const telling = (bron: LogboekBronNaam) => items.filter((i) => (bron === "voorstellen" ? i.soort === "voorstel" : i.soort === "todo")).length;
  const bronnen = logboek.bronnen.filter((b) => WAT_NU_BRONNEN.includes(b.bron)).map((b) => ({ ...b, aantal: telling(b.bron) }));
  return { ...logboek, items, bronnen };
}
