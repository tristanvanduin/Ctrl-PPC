// De rijen van het blok "Pacing & jaaroverzicht" in de nieuwe weergave (bouwplan fase 5).
//
// WAAROM ÉÉN BLOK. Het Overzicht had twee blokken over hetzelfde kalenderjaar: "Pacing" (dit jaar
// tegen vorig jaar, het tempo per maand, en dat tempo maal twaalf) en het "Jaaroverzicht" (vier
// kaarten met gerealiseerd, jaardoel en prognose), honderden pixels uit elkaar. Samen gaven ze twee
// eindstanden voor één jaar: de prognose van het jaaroverzicht en "op dit tempo" van de pacing,
// naast elkaar zonder dat een van beide zei waarom ze verschilden. Hier staat per metriek één rij
// met alles wat de twee blokken wisten: gerealiseerd, tegen vorig jaar, jaardoel, prognose en het
// verschil met het doel. Eén eindstand per jaar: de prognose. Het rechte tempo maal twaalf staat
// nog in de lade, bij naam genoemd als wat het is.
//
// GEEN TWEEDE BEREKENING. De cijfers komen uit jaarKaartCijfers (dezelfde functie als de kaarten
// die dit blok vervangt) en uit de vergelijking van de pacing (gelijk-voor-gelijk per kanaal). Dit
// bestand zet ze alleen naast elkaar, en beslist wat er NIET mag staan: een oordeel zonder doel,
// een vergelijking voor een verhouding waar de pacing geen paren voor heeft.
//
// Zuiver en zonder React, zodat de regels te toetsen zijn (lib/__overzicht_onderin_test.ts).

import { actieveMetrics, jaarKaartCijfers, type ClientForecast, type ForecastMetric } from "@/lib/forecast";
import { isLowerBetter, METRIC_LABELS } from "@/lib/forecast-format";
import { safeDiv } from "@/lib/util/math";
import { geenDoelHerkomst, geenDoelZin, jaardoelTekst, zonderDoel } from "@/lib/analysis/standaard-jaardoel";
import { doelGeldtVoor, doelOordeel, oordeelOverTekst, type DoelReeks, type JaardoelBereik } from "@/lib/doel/jaardoel";
import { budgetGeschat, GESCHAT_BUDGET_TOELICHTING } from "@/lib/pacing/budget-status";

/** De vergelijking met vorig jaar zoals de pacing hem kent: per kanaal gepaard, of null zonder paar. */
export interface VorigJaar {
  convRatio: number | null;
  spendRatio: number | null;
}

export type PacingJaarSleutel = ForecastMetric | "adSpend";

export type PacingOordeel = "gunstig" | "let-op" | "ongunstig";

/**
 * Kleur van de tekst en de balk, en het woord voor een schermlezer, per oordeel. Dezelfde kleuren
 * als de KpiCard op Doelen & voortgang (groen, amber, rood); null is grijs zonder woord.
 */
export function oordeelStijl(oordeel: PacingOordeel | null): { tekst: string; balk: string; woord: string | null } {
  if (oordeel === "gunstig") return { tekst: "text-green-700", balk: "bg-green-500", woord: "gunstig" };
  if (oordeel === "let-op") return { tekst: "text-amber-700", balk: "bg-amber-500", woord: "let op" };
  if (oordeel === "ongunstig") return { tekst: "text-red-700", balk: "bg-red-400", woord: "ongunstig" };
  return { tekst: "text-muted-foreground", balk: "bg-green-500", woord: null };
}

const VAN_DOEL_OORDEEL = { goed: "gunstig", "let-op": "let-op", slecht: "ongunstig" } as const;

export interface PacingJaarRij {
  sleutel: PacingJaarSleutel;
  label: string;
  /** Gerealiseerd t/m de laatste gerealiseerde maand; null voor een verhouding zonder noemer. */
  ytd: number | null;
  /**
   * Dit jaar gedeeld door vorig jaar, gelijk-voor-gelijk. null = geen vergelijking: de pacing heeft
   * er alleen een voor conversies en kosten, en ook die alleen als een kanaal vorig jaar al liep.
   */
  tegenVorigJaar: number | null;
  /** Het jaardoel; null als er geen doel is (nul telt niet als doel). */
  doel: number | null;
  /** Alleen Kosten: true als het budget niet ingevoerd is maar geschat (budgetGeschat). */
  doelGeschat?: boolean;
  /** De jaarprognose; null voor een verhouding zonder noemer. */
  prognose: number | null;
  /** De prognose tegen het doel, in procenten; null zonder doel of zonder prognose. */
  vsDoelPct: number | null;
  /**
   * Het oordeel over dat verschil; null als er geen oordeel te vellen valt. Drie standen, zoals
   * Doelen & voortgang: Kosten kent "let-op" (doelOordeel "rond", 5 tot 15% ernaast). Hier stond
   * een ja/nee, en dan werd een let-op op Doelen (amber) op het Overzicht rood en "ongunstig".
   */
  oordeel: PacingOordeel | null;
  /** Gerealiseerd als percentage van het doel, en waar het seizoen je nu verwacht; null voor
   *  verhoudingen en zonder doel. */
  voortgangPct: number | null;
  verwachtPct: number | null;
  /** De index (0 tot 11) van de laatste gerealiseerde maand, of -1. */
  laatsteMaand: number;
}

/**
 * De rijen, in de volgorde van de kaarten die ze vervangen, met Kosten erbij.
 *
 * Kosten staat tegen het jaarbudget (forecast.adSpend.kpi.annualTarget), met dezelfde herkomst en
 * hetzelfde oordeel als de kaart "Budget gebruikt" op Doelen & voortgang (doelOordeel, richting
 * "rond": erboven en eronder is een afwijking, erboven erger). Hier stond "Kosten hebben geen doel"
 * terwijl Doelen op dezelfde klant "Doel: € 117.000, prognose +206%" in rood toonde: twee pagina's
 * over hetzelfde jaar die elkaar tegenspraken. Is het budget niet ingevoerd (budgetGeschat: vorig
 * jaar +5%), dan zegt de rij dat (`doelGeschat`); zonder budget (herkomst "geen" of 0) geen doel
 * en geen oordeel.
 */
/**
 * De metriek die de grafiek in de lade toont: de gekozen metriek, of de eerste actieve als de
 * gekozen metriek voor deze klant niet actief is. Dezelfde klem als het jaaroverzicht van een
 * kanaal altijd had (ChannelForecastOverview): een kanaal met alleen een omzet- of ROAS-doel heeft
 * geen knop "Conversies", en opende toch op de conversiereeks.
 */
export function zichtbareMetriek(forecast: ClientForecast, gekozen: ForecastMetric): ForecastMetric {
  const actief = actieveMetrics(forecast);
  return actief.includes(gekozen) ? gekozen : actief[0] ?? gekozen;
}

export function pacingJaarRijen(forecast: ClientForecast, vorigJaar: VorigJaar | null): PacingJaarRij[] {
  const rijen: PacingJaarRij[] = actieveMetrics(forecast).map((metric) => {
    const c = jaarKaartCijfers(forecast, metric);
    const heeftDoel = c.annualTarget > 0;
    const vsDoelPct = heeftDoel && c.adjusted !== null ? c.diffPct : null;
    return {
      sleutel: metric,
      label: METRIC_LABELS[metric],
      ytd: c.realized,
      tegenVorigJaar: metric === "conversions" ? vorigJaar?.convRatio ?? null : null,
      doel: heeftDoel ? c.annualTarget : null,
      prognose: c.adjusted,
      vsDoelPct,
      oordeel: vsDoelPct === null ? null : (isLowerBetter(metric) ? vsDoelPct <= 0 : vsDoelPct >= 0) ? "gunstig" : "ongunstig",
      voortgangPct: heeftDoel ? c.realizedPct : null,
      verwachtPct: heeftDoel ? c.verwachtPct : null,
      laatsteMaand: c.laatsteMaand,
    };
  });
  const kosten = forecast.adSpend.kpi;
  const herkomst = forecast.doelHerkomst?.adSpend;
  const budget = kosten.annualTarget > 0 && herkomst?.soort !== "geen" ? kosten.annualTarget : null;
  const laatsteKostenMaand = Math.max(-1, kosten.realizedThroughMonth - 1);
  const kostenVsDoel = budget !== null && Number.isFinite(kosten.diffPct) ? kosten.diffPct : null;
  rijen.push({
    sleutel: "adSpend",
    label: "Kosten",
    ytd: kosten.ytdRealized,
    tegenVorigJaar: vorigJaar?.spendRatio ?? null,
    doel: budget,
    doelGeschat: budget !== null ? budgetGeschat(herkomst) : undefined,
    prognose: kosten.adjustedAnnual,
    vsDoelPct: kostenVsDoel,
    oordeel: kostenVsDoel === null ? null : VAN_DOEL_OORDEEL[doelOordeel(kostenVsDoel, "rond")],
    voortgangPct: budget !== null ? (kosten.ytdRealized / budget) * 100 : null,
    verwachtPct: budget !== null && laatsteKostenMaand >= 0 ? (kosten.ytdExpected / budget) * 100 : null,
    laatsteMaand: laatsteKostenMaand,
  });
  return rijen;
}

/**
 * Eén zin over het doel van Kosten, voor de uitleg onder de tabel. Dezelfde bron als de kaart
 * "Budget gebruikt" op Doelen & voortgang, zodat de twee pagina's hetzelfde zeggen.
 */
export function kostenDoelTekst(rijen: readonly PacingJaarRij[]): string {
  const k = rijen.find((r) => r.sleutel === "adSpend");
  if (!k || k.doel === null) return "Kosten hebben geen jaarbudget (niets ingevoerd en geen schatting), dus geen oordeel.";
  return k.doelGeschat
    ? `Kosten staan tegen een geschat jaarbudget (${GESCHAT_BUDGET_TOELICHTING}), met hetzelfde oordeel als Doelen & voortgang: erboven en eronder is een afwijking.`
    : "Kosten staan tegen het jaarbudget uit Instellingen, met hetzelfde oordeel als Doelen & voortgang: erboven en eronder is een afwijking.";
}

/** Het woord voor het doel in de samenvatting: "doel", of "geschat budget" bij een geschat budget. */
export function doelWoord(rij: PacingJaarRij): string {
  return rij.doelGeschat ? "geschat budget" : "doel";
}

/** "+73%" of "−12%": een verhouding als verschil in hele procenten. null blijft null. */
export function verschilTekst(ratio: number | null): string | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  const pct = Math.round((ratio - 1) * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}%`;
}

/**
 * Het gemiddelde per maand over de gemeten maanden, voor de voetregel. null zonder maanden: een
 * gemiddelde over nul maanden is geen nul.
 */
export function gemiddeldPerMaand(totaal: number, maanden: number): number | null {
  return safeDiv(totaal, maanden);
}

/**
 * De twee getallen achter "tegen vorig jaar" als het percentage over een deel van de kanalen gaat:
 * "1.091 tegen 1.180, vergelijkbaar deel: Google Ads". Null als elk kanaal over alle maanden
 * gepaard is (dan hoort het percentage bij het gerealiseerde getal ernaast) of zonder paar.
 *
 * Waarom in de cel zelf: in de tabel stond "Conversies 3.072 | −8%". De −8% was 1.091 tegen 1.180,
 * alleen Google, en dat stond alleen in een hover-titel; wie de rij las, zag het account krimpen
 * terwijl het ruim boven vorig jaar lag.
 */
export function vergelijkbaarDeelTekst(
  sleutel: PacingJaarSleutel,
  paar: {
    gepaard: { huidig: { conversions: number; adSpend: number }; vorig: { conversions: number; adSpend: number } };
    vergeleken: readonly string[];
    /** Aantal kanalen dat niet of niet over alle maanden in het percentage zit. */
    nietVolledig: number;
  } | null,
  opmaak: (v: number) => string,
): string | null {
  if (!paar || paar.vergeleken.length === 0 || paar.nietVolledig === 0) return null;
  if (sleutel !== "conversions" && sleutel !== "adSpend") return null;
  return `${opmaak(paar.gepaard.huidig[sleutel])} tegen ${opmaak(paar.gepaard.vorig[sleutel])}, vergelijkbaar deel: ${paar.vergeleken.join(", ")}`;
}

/**
 * Waar de doelen in de kolom "jaardoel" vandaan komen, als één zin voor de voetregel.
 *
 * De kolom draagt het doel van elke rij: conversies en CPA hangen aan het conversiedoel, omzet en
 * ROAS aan het omzetdoel. Die twee hebben elk een eigen herkomst. Hier stond één zin op basis van
 * het conversiedoel alleen, en dan stond er "Het jaardoel komt uit Instellingen" boven een geschat
 * omzetdoel (of "een schatting" boven een ingevoerd doel). Zijn ze gelijk, dan één zin; verschillen
 * ze, dan per doel benoemd. Het omzetdoel telt alleen mee als er een rij is die erop leunt.
 */
export function doelHerkomstZin(
  forecast: ClientForecast,
  sleutels: readonly PacingJaarSleutel[],
  doelGeldt = true,
): string {
  // Een los kanaal van een klant met meer kanalen staat tegen zijn eigen schatting; de route levert
  // daar geen herkomst. "Geen jaardoel ingevoerd" las dan als een uitspraak over het account, naast
  // een zin die zei dat het doel in Instellingen stond (oordeelOverTekst zegt hoe het daar zit).
  if (!doelGeldt) {
    const eigen = forecast.doelHerkomst?.conversions;
    if (zonderDoel(eigen)) return geenDoelZin(eigen.reden);
    const t = jaardoelTekst(undefined);
    return `De kolom jaardoel toont een eigen schatting voor dit kanaal${t.toelichting ? ` (${t.toelichting})` : ""}.`;
  }
  const metOmzet = sleutels.includes("revenue") || sleutels.includes("roas");
  const metConversies = sleutels.includes("conversions") || sleutels.includes("cpa");
  const conv = jaardoelTekst(forecast.doelHerkomst?.conversions);
  const omzet = jaardoelTekst(forecast.doelHerkomst?.revenue, { metric: "revenue" });
  const tussenHaakjes = (t: { toelichting: string | null }) => (t.toelichting ? ` (${t.toelichting})` : "");
  // "geen" (geschatJaardoel): er is geen doel en dus ook geen schatting in de kolom.
  const hConv = forecast.doelHerkomst?.conversions;
  const hOmzet = forecast.doelHerkomst?.revenue;
  const los = (naam: string, t: typeof conv, h: typeof hConv) =>
    zonderDoel(h) ? `geen ${naam} (${geenDoelHerkomst(h.reden).replace(/^geen: /, "")})`
    : t.ingevoerd ? `het ${naam} komt uit Instellingen${tussenHaakjes(t)}` : `het ${naam} is een schatting${tussenHaakjes(t)}`;
  const hoofdletter = (z: string) => z.charAt(0).toUpperCase() + z.slice(1);
  if (metOmzet && metConversies && (conv.ingevoerd !== omzet.ingevoerd || conv.toelichting !== omzet.toelichting)) {
    // Beide zonder doel om dezelfde reden: één zin.
    if (zonderDoel(hConv) && zonderDoel(hOmzet) && hConv.reden.soort === hOmzet.reden.soort) return geenDoelZin(hConv.reden);
    return `${hoofdletter(los("conversiedoel", conv, hConv))}; ${los("omzetdoel", omzet, hOmzet)}.`;
  }
  const enigeH = metConversies || !metOmzet ? hConv : hOmzet;
  if (zonderDoel(enigeH)) return geenDoelZin(enigeH.reden);
  const enige = metConversies || !metOmzet ? conv : omzet;
  return enige.ingevoerd
    ? `Het jaardoel komt uit Instellingen${tussenHaakjes(enige)}.`
    : `Geen jaardoel ingevoerd: de kolom toont een schatting${tussenHaakjes(enige)}.`;
}

/**
 * De voetregel over het doel: over welke kanalen het oordeel gaat, en waar de kolom jaardoel
 * vandaan komt. In één functie omdat de twee zinnen elkaar moeten kloppen: op de Google-tab van een
 * klant met vier kanalen stond "Het jaardoel uit Instellingen geldt voor alle kanalen samen" en
 * twee zinnen later "Geen jaardoel ingevoerd" (lib/__jaardoel_bereik_test.ts).
 */
export function doelVoetregel(
  bereik: JaardoelBereik | null,
  reeks: DoelReeks,
  forecast: ClientForecast,
  sleutels: readonly PacingJaarSleutel[],
): string {
  const geldt = doelGeldtVoor(bereik, reeks);
  // Zonder eigen schatting (vorig jaar niet volledig gemeten) zegt de eerste zin niet "staat hier
  // tegen een eigen schatting (vorig jaar +10%)".
  const eigenSchatting = geldt || !zonderDoel(forecast.doelHerkomst?.conversions);
  return `${oordeelOverTekst(bereik, reeks, { eigenSchatting })} ${doelHerkomstZin(forecast, sleutels, geldt)}`;
}
