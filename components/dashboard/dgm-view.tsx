"use client";

import { useState, useEffect, useMemo } from "react";
import {
  Shield, TrendingUp, TrendingDown, AlertTriangle, CheckCircle2,
  Clock, Target, ChevronDown, ChevronUp, Lightbulb, ArrowRight,
  CircleDot, Activity, BarChart3, DollarSign, Users, Zap,
  AlertCircle, Info, ExternalLink,
} from "lucide-react";
import { useClientHistoricalData, useClientDataState } from "@/lib/client-data-provider";
import { isTeamOwner, OWNER_TEAM, ownerLabel } from "@/lib/branding/brand";
import { computeForecast, geenDoelVoor, jaarprognoseVerhouding, ytdGerealiseerd, type ClientForecast, type ForecastKPI } from "@/lib/forecast";
import { geenDoelZin, jaardoelTekst } from "@/lib/analysis/standaard-jaardoel";
import { bronInGewoneTaal } from "@/lib/voorstel-herkomst";
import { budgetGeschat } from "@/lib/pacing/budget-status";
import { googleHealthScore, type HealthScore, type Anomaly } from "@/lib/health-score";
import { getClientSettings, kpiDoelenIngevoerd } from "@/lib/client-settings";
import { dbSelect } from "@/lib/data-access/client-read";
import type { ImpressionShareData, WastefulSearchTermData, AdGroupBleederData } from "@/lib/use-client-data";
import { cpaPuntenMetSommen, cpaTrendFrom, cpaTrendVanForecast } from "@/lib/analysis/trend";
import { budgetCpaNaam, formatRoas, formatPercent, jaarRatio, maandRatioZichtbaar } from "@/lib/forecast-format";
import { Tabel, Kop, KolomKop, Body, Rij, NaamCel, GetalCel, AandeelCel, TotaalRij, TotaalCel } from "./data-table";
import { Kerncijfer } from "@/components/ui/kerncijfer";
import { Uitleg } from "@/components/ui/uitleg";
import { metriekLabel } from "@/lib/util/tekst";
import { useBlendedClientData } from "@/lib/use-blended-client-data";
import { budgetBesluit, cpaDoelWeergave, doelbalkPosities, gemiddeldeBenutting } from "@/lib/doel/doel-weergave";
import { budgetAdvies, doelOordeel, gebruikteDoelReeks, jaardoelBereik, oordeelOverTekst, reeksVanDoel, scenarioVak, type DoelReeks, type DoelRichting } from "@/lib/doel/jaardoel";
import { KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { Laadvlak } from "@/components/ui/laadvlak";
import { geenBeursfilterTekst } from "@/lib/overzicht/beursfilter";
import { nevendoelen, nevendoelenVoorReeks, nevendoelenZin, nevendoelSlecht, type NevenDoel } from "@/lib/doel/nevendoelen";
import { analyseThema, ernstLabel, isAfgeslotenStatus, ontdubbel, statusLabel, toonAnalyseTekst, toonAnalyseTitel, toonDatum, verwachteImpactZin } from "@/lib/weergave/analysetekst";

// ─── Account type vocabulary ─────────────────────────────────────────

interface Vocab {
  conversion: string;    // "verkoop" | "lead" | "conversie"
  conversions: string;   // "verkopen" | "leads" | "conversies"
  cpa: string;           // "kosten per verkoop" | "kosten per lead"
  volume: string;        // "verkoopvolume" | "leadvolume" | "conversievolume"
}

function getVocab(settings: { kpiTargets: { roasTarget: number; cpaTarget: number } }): Vocab {
  const kpi = settings.kpiTargets;
  // If ROAS target is set → ecommerce (sales)
  if (kpi.roasTarget > 0) {
    return { conversion: "verkoop", conversions: "verkopen", cpa: "kosten per verkoop", volume: "Verkoopvolume" };
  }
  // If only CPA target → leadgen
  if (kpi.cpaTarget > 0 && kpi.roasTarget === 0) {
    return { conversion: "lead", conversions: "leads", cpa: "kosten per lead", volume: "Leadvolume" };
  }
  // Default: generic
  return { conversion: "conversie", conversions: "conversies", cpa: "kosten per conversie", volume: "Conversievolume" };
}

// ─── Types ───────────────────────────────────────────────────────────

interface DbInsight {
  id: string;
  title: string;
  description: string;
  severity: string;
  insight_type: string;
  affected_entity: string;
  affected_entity_type: string;
  metric: string;
  action_required: boolean;
  /** Welke analyse en wanneer: de oorzaak staat op het venster van DIE analyse, niet op de periode van de pagina. */
  sop_type?: string | null;
  analysis_date?: string | null;
}

interface DbRecommendation {
  id: string;
  insight_id: string | null;
  hypothesis: string;
  expected_result: string;
  measurement_metric: string;
  timeframe: string;
  ice_impact: number;
  ice_confidence: number;
  ice_ease: number;
  ice_total: number;
}

interface DbTask {
  id: string;
  title: string;
  description: string;
  action_type: string;
  affected_campaign: string | null;
  priority: string;
  frequency: string;
  status: string;
  due_date: string | null;
  recommendation_id: string | null;
}

// ─── Formatters ──────────────────────────────────────────────────────

function fmt(v: number): string {
  return new Intl.NumberFormat("nl-NL", {
    style: "currency", currency: "EUR",
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(v);
}

function num(v: number, decimals = 0): string {
  return new Intl.NumberFormat("nl-NL", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(v);
}

function pct(v: number): string {
  return `${v > 0 ? "+" : ""}${Math.round(v)}%`;
}

/**
 * (waarde − doel) / doel, in procent. Losgetrokken van `deriveForecast()` in lib/forecast.ts,
 * die voor cpa/roas een `diffPct` teruggeeft op basis van een HEEL ANDER doel dan wat de
 * KPI-kaart hieronder toont.
 *
 * ── WAAROM DIT NODIG IS ──────────────────────────────────────────────────────
 *
 * lib/forecast.ts berekent cpa/roas als afgeleide van twee losse reeksen (adSpend/conversions
 * resp. revenue/adSpend). Zijn `annualTarget` voor cpa is dus `adSpend.annualTarget /
 * conversions.annualTarget` -- een quotient van twee doelen, niet het werkelijk ingestelde
 * CPA-doel. De kaarten hieronder tonen wél het werkelijke doel (`settings.kpiTargets.cpaTarget`/
 * `roasTarget`) en een direct berekende prognose (spend/conv resp. revenue/spend) -- maar gaven
 * tot nu toe het percentage én de statuskleur nog aan `cpa.diffPct`/`roas.diffPct` mee, de
 * afgeleide-doel-versie. Op deze demo-klant: Doel € 45, Prognose € 67 (een overschrijding van
 * 49%) naast een groen/amber "+10%" -- een overschrijding die er als milde afwijking uitzag
 * terwijl hij ruim in de rode zone hoort (drempel: >15% is rood). Beide kaarten gebruiken deze
 * functie nu voor `diffPct`, op precies de doel/prognose-waarden die ernaast staan.
 */
function diffPctVanWeergave(target: number, waarde: number): number {
  return target > 0 ? ((waarde - target) / target) * 100 : 0;
}

function dateLabel(): string {
  return new Date().toLocaleDateString("nl-NL", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

// ─── Business Logic ──────────────────────────────────────────────────

// "geen": er is geen jaardoel (niets ingevoerd en geen schatting, zie geschatJaardoel). Dan ook geen
// oordeel: een diffPct van 0 tegen een doel van 0 las als "Op koers ... Geen directe actie nodig".
type TrajectStatus = "groen" | "oranje" | "rood" | "geen";

interface TrajectInfo {
  status: TrajectStatus;
  summary: string;
  confidence: string;
}

export function computeTrajectStatus(
  forecast: ClientForecast,
  health: HealthScore,
  /** De oordelen van de CPA- en budgetkaart (lib/doel/nevendoelen.ts). Een doel dat ver buiten zijn
   *  grens ligt, houdt de status uit het groen: hier stond "OP KOERS" boven een budget van +206%. */
  neven: readonly NevenDoel[] = [],
  /** Geldt het doel van de klant voor deze reeks (zie doelNamenVan)? False: een eigen schatting. */
  doelGeldt = true,
): TrajectInfo {
  const conv = forecast.conversions.kpi;
  const rev = forecast.revenue.kpi;
  // Feedback: "omzet doel is 61% gehaald, tegelijk een donkerrode melding dat we 35% achterlopen"
  // -- de oorzaak was dat deze functie altijd op conversies rekende, ook voor een omzet/ROAS-
  // gedreven klant (`mainMetric` werd al berekend maar nooit gebruikt, hieronder wel). Nu volgt
  // de status/samenvatting dezelfde metric als de rest van de pagina voor zo'n klant: omzet.
  const mainMetric = conv.annualTarget > 0 ? "conversions" : "omzet";
  const kpi = mainMetric === "conversions" ? conv : rev;
  const diffPct = kpi.diffPct;
  const criticalAnomalies = health.anomalies.filter((a) => a.severity === "critical").length;
  const warningAnomalies = health.anomalies.filter((a) => a.severity === "warning").length;

  // Feedback: "omzet ruimschoots behaald, achter op conversies -- is dit echt een donkerrode
  // melding waard?" -- dezelfde onderliggende spanning als de fix hierboven (128-131), nu van de
  // andere kant: het GEVOLGDE KPI mag structureel achterlopen terwijl het ANDERE getraceerde KPI
  // ruim voorloopt, en dat verdient een gedempte melding, geen "alle hands on deck". Alleen
  // rood -> oranje, nooit helemaal weg: een reëel gat in het gevolgde KPI blijft de moeite van
  // bekijken waard, alleen niet op het zwaarste niveau als de andere KPI het tegenspreekt.
  const ander = mainMetric === "conversions" ? rev : conv;
  const anderLabel = mainMetric === "conversions" ? "omzet" : "conversies";
  const hoofdLabel = mainMetric === "conversions" ? "conversies" : "omzet";
  const ANDERE_KPI_STERK_POSITIEF_PCT = 15;

  // Zonder doel voor conversies en omzet: geen oordeel, wel waarom.
  if (!(conv.annualTarget > 0) && !(rev.annualTarget > 0)) {
    const reden = geenDoelVoor(forecast, "conversions") ?? geenDoelVoor(forecast, "revenue");
    return {
      status: "geen",
      summary: reden ? geenDoelZin(reden) : "Geen jaardoel ingesteld: er is niets om de prognose tegen te leggen. Voer een doel in bij Instellingen.",
      confidence: health.total >= 70 ? "Hoog vertrouwen in prognose" : health.total >= 50 ? "Gemiddeld vertrouwen — enkele risicofactoren" : "Laag vertrouwen — meerdere risicofactoren",
    };
  }

  // Determine status
  let status: TrajectStatus;
  if (diffPct >= -3 && criticalAnomalies === 0) {
    status = "groen";
  } else if (diffPct >= -15 && criticalAnomalies <= 1) {
    status = "oranje";
  } else {
    status = "rood";
  }
  const getemperd = status === "rood" && ander.annualTarget > 0 && ander.diffPct >= ANDERE_KPI_STERK_POSITIEF_PCT;
  if (getemperd) status = "oranje";
  // Het hoofddoel op koers, maar CPA of budget ver buiten het doel: niet groen, en zeg welke.
  const nevenSlecht = status === "groen" && nevendoelSlecht(neven);
  if (nevenSlecht) status = "oranje";
  const nevenZin = nevendoelenZin(neven);

  // Een GESCHAT doel (vorig jaar +10%, niets ingevoerd) heet ook in de kop zo, met dezelfde herkomst als
  // de kaarten (doelNamenVan/jaardoelTekst), en op alleen een schatting geen "Actie vereist" (review
  // 11 december 2026: de kaarten zeiden "Geschat doel", de kop "ACTIE VEREIST ... Zonder ingrijpen wordt
  // het jaardoel niet gehaald").
  const hoofdHerkomst = mainMetric === "conversions" ? forecast.doelHerkomst?.conversions : forecast.doelHerkomst?.revenue;
  const doelTekst = jaardoelTekst(hoofdHerkomst, { lidwoord: true, metric: mainMetric === "conversions" ? "conversions" : "revenue" });
  const geschat = doelNamenVan(forecast, doelGeldt)[mainMetric === "conversions" ? "conversions" : "revenue"] !== "Doel";
  const hetJaardoel = geschat ? "het geschatte jaardoel" : "het jaardoel";
  const opDoel = geschat ? "op het geschatte doel" : "op doel";
  const toelichting = geschat ? (doelTekst.ingevoerd ? "een schatting voor dit kanaal" : doelTekst.toelichting ?? "een schatting") : null;
  const opSchatting = geschat && status === "rood";
  if (opSchatting) status = "oranje";

  // Build summary in business language
  let summary: string;

  if (nevenSlecht) {
    summary = `${hoofdLabel === "conversies" ? "Conversies liggen" : "Omzet ligt"} op koers (prognose ${pct(diffPct)} tegen ${hetJaardoel}), maar niet binnen de andere doelen: ${nevenZin}. Daar is aandacht nodig.`;
  } else if (opSchatting) {
    const behindBy = Math.abs(Math.round(diffPct));
    summary = `Het traject loopt ${behindBy}% onder het geschatte jaardoel (${toelichting}). Dat is geen ingevoerd doel: voer een doel in bij Instellingen om te beoordelen of dit een probleem is.`;
  } else if (getemperd) {
    const behindBy = Math.abs(Math.round(diffPct));
    summary = `${hoofdLabel === "conversies" ? "Conversies lopen" : "Omzet loopt"} ${behindBy}% achter ${opDoel}, maar ${anderLabel} ligt ruim boven doel (${pct(ander.diffPct)}) -- een nuance, geen crisis. Wel de moeite waard om te bekijken waarom dat niet doorwerkt in ${hoofdLabel}.`;
  } else if (status === "groen") {
    if (diffPct > 5) {
      summary = `Het traject presteert boven verwachting. De prognose ligt ${Math.round(diffPct)}% boven ${hetJaardoel}.`;
    } else {
      summary = nevenZin ? `Het traject ligt op schema richting ${hetJaardoel}.` : `Het traject ligt op schema richting ${hetJaardoel}. Geen directe actie nodig.`;
    }
    if (nevenZin) summary += ` Let op: ${nevenZin}.`;
  } else if (status === "oranje") {
    const behindBy = Math.abs(Math.round(diffPct));
    if (forecast.budgetRecommendation.behindTarget) {
      summary = `Groei blijft ${behindBy}% achter ${opDoel}. Met gerichte interventies is ${hetJaardoel} nog haalbaar.`;
    } else {
      summary = `Het traject wijkt licht af van ${geschat ? "het geschatte doel" : "het doel"} (${behindBy}%). Aandacht nodig om op koers te blijven.`;
    }
  } else {
    const behindBy = Math.abs(Math.round(diffPct));
    summary = `Het traject loopt significant achter (${behindBy}% onder doel). Zonder ingrijpen wordt het jaardoel niet gehaald.`;
  }

  // Confidence
  let confidence: string;
  if (health.total >= 70) {
    confidence = "Hoog vertrouwen in prognose";
  } else if (health.total >= 50) {
    confidence = "Gemiddeld vertrouwen — enkele risicofactoren";
  } else {
    confidence = "Laag vertrouwen — meerdere risicofactoren";
  }

  return { status, summary, confidence };
}

interface BusinessCause {
  title: string;
  explanation: string;
  impact: "hoog" | "middel" | "laag";
  /** Bij een oorzaak uit een analyse: "Uit Google Ads, maandanalyse van 11 dec 2026" (bronVanInzicht). */
  bron?: string;
}

/**
 * Waar een oorzaak uit een analyse vandaan komt, als één regel (ronde op een echte klant, 11 december 2026).
 * Doelen zei "rendement op advertentiebudget: 0,13 (was 3,11)" zonder venster, naast een ROAS-tegel op het
 * Overzicht van 0,83× (+193%) over twaalf maanden: twee tegengestelde verhalen over dezelfde KPI, en de lezer
 * kon ze niet verzoenen. De analyse bewaart haar venster niet; wel welke analyse het was en wanneer.
 */
export function bronVanInzicht(i: { sop_type?: string | null; analysis_date?: string | null }): string | undefined {
  if (!i.sop_type && !i.analysis_date) return undefined;
  const wat = i.sop_type ? bronInGewoneTaal(i.sop_type) : "een analyse";
  const wanneer = i.analysis_date ? ` van ${toonDatum(i.analysis_date)}` : "";
  return `Uit ${wat}${wanneer}, over het venster van die analyse; niet de periode van de cijfers hierboven.`;
}

function computeBusinessCauses(
  forecast: ClientForecast,
  health: HealthScore,
  impressionShare?: ImpressionShareData[],
  wastefulTerms?: WastefulSearchTermData[],
  adGroupBleeders?: AdGroupBleederData[],
  dbInsights?: DbInsight[],
): BusinessCause[] {
  const causes: BusinessCause[] = [];

  // Use DB insights first if available (they're more specific)
  if (dbInsights && dbInsights.length > 0) {
    const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, positive: 4 };
    // Ontdubbeld op de opgeschoonde titel: drie bijna gelijke "Impact: hoog"-kaarten (#31).
    const sorted = ontdubbel(
      [...dbInsights]
        .filter((i) => i.severity !== "positive")
        .sort((a, b) => (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99)),
      (i) => translateInsightTitle(i),
      (i) => i.severity,
      // Op titel plus thema: twee bevindingen met dezelfde vertaalde titel en een ander thema
      // blijven allebei (review visueel #1).
      { beschrijving: (i) => i.description, ruweTitel: (i) => i.title },
    );

    for (const ins of sorted.slice(0, 3)) {
      const impact = ins.severity === "critical" ? "hoog" : ins.severity === "high" ? "hoog" : "middel";
      causes.push({
        title: translateInsightTitle(ins),
        explanation: translateInsightDescription(ins),
        impact,
        bron: bronVanInzicht(ins),
      });
    }
    return causes;
  }

  // Fallback: derive from forecast + health data
  const budget = forecast.budgetRecommendation;
  const conv = forecast.conversions.kpi;
  const spend = forecast.adSpend.kpi;

  // Budget constraints
  if (impressionShare) {
    const budgetLimited = impressionShare.filter((is) => is.searchBudgetLostIS > 0.15);
    if (budgetLimited.length > 0) {
      const avgLost = budgetLimited.reduce((s, is) => s + is.searchBudgetLostIS, 0) / budgetLimited.length;
      causes.push({
        title: "Budget beperkt bereik en zichtbaarheid",
        explanation: `${budgetLimited.length} campagne(s) bereiken niet het volledige publiek doordat het dagbudget te laag is. Gemiddeld ${Math.round(avgLost * 100)}% van potentiële vertoningen wordt gemist.`,
        impact: "hoog",
      });
    }

    const rankLimited = impressionShare.filter((is) => is.searchRankLostIS > 0.20);
    if (rankLimited.length > 0 && causes.length < 3) {
      causes.push({
        title: "Concurrentie wint vaker de advertentiepositie",
        explanation: `${rankLimited.length} campagne(s) verliezen zichtbaarheid aan concurrenten door lagere advertentiekwaliteit of biedingen.`,
        impact: "middel",
      });
    }
  }

  // CPA trend
  const cpaPoints = forecast.cpa.points.filter((p) => p.realized !== null);
  if (cpaPoints.length >= 2 && causes.length < 3) {
    // Gedeelde berekening en drempels; zie lib/analysis/trend.ts.
    const t = cpaTrendFrom(cpaPuntenMetSommen(forecast, cpaPoints));
    const firstCpa = t.vorig;
    const lastCpa = t.huidig;
    const cpaTrend = t.pct ?? 0;
    if (t.stijgt) {
      causes.push({
        title: "Kosten per conversie stijgen",
        explanation: `De kosten per conversie zijn ${Math.round(cpaTrend)}% gestegen (van ${fmt(firstCpa)} naar ${fmt(lastCpa)}). Elke conversie kost meer budget.`,
        impact: cpaTrend > 25 ? "hoog" : "middel",
      });
    }
  }

  // Wasted spend
  if (wastefulTerms && wastefulTerms.length > 0 && causes.length < 3) {
    const totalWaste = wastefulTerms.reduce((s, t) => s + t.cost, 0);
    if (totalWaste > 100) {
      causes.push({
        title: "Budget gaat deels naar zoekopdrachten zonder resultaat",
        explanation: `${fmt(totalWaste)} is in de afgelopen 30 dagen besteed aan zoektermen die geen conversies opleveren.`,
        impact: totalWaste > 500 ? "hoog" : "middel",
      });
    }
  }

  // Budget underdelivery
  if (budget.behindTarget && spend.diffPct < -10 && causes.length < 3) {
    causes.push({
      title: "Advertentiebudget wordt niet volledig ingezet",
      explanation: `Het werkelijke mediabudget ligt ${Math.abs(Math.round(spend.diffPct))}% onder het geplande budget. Hierdoor worden minder mensen bereikt.`,
      impact: "hoog",
    });
  }

  // Ad group bleeders
  if (adGroupBleeders && adGroupBleeders.length > 0 && causes.length < 3) {
    const totalBleeder = adGroupBleeders.reduce((s, b) => s + b.cost, 0);
    if (totalBleeder > 100) {
      causes.push({
        title: "Onderdelen van campagnes presteren ondermaats",
        explanation: `${fmt(totalBleeder)} gaat naar advertentiegroepen die geen conversies opleveren. Dit budget kan beter ingezet worden.`,
        impact: "middel",
      });
    }
  }

  // Conversion rate issues
  const convPf = conv.projectionFactor;
  const spendPf = spend.projectionFactor;
  if (spendPf > 0.9 && convPf < 0.85 && causes.length < 3) {
    causes.push({
      title: "Bezoekers converteren minder vaak dan verwacht",
      explanation: `Het budget wordt goed besteed, maar het percentage bezoekers dat daadwerkelijk converteert is lager dan verwacht.`,
      impact: "middel",
    });
  }

  return causes.slice(0, 3);
}

function translateInsightTitle(ins: DbInsight): string {
  // Translate technical titles to business language
  const metric = ins.metric?.toLowerCase() ?? "";
  const severity = ins.severity;

  if (metric.includes("budget") || ins.title.toLowerCase().includes("budget")) {
    if (ins.title.toLowerCase().includes("-")) return "Budgetverlaging remt groei";
    return "Budgetrestricties beperken bereik";
  }
  if (metric.includes("cost") || metric.includes("kosten") || metric.includes("spend")) {
    return severity === "positive" ? "Kostendaling verbetert efficiency" : "Kostenstijging drukt rendement";
  }
  if (metric.includes("conv") || metric.includes("lead")) {
    return severity === "positive" ? "Conversievolume groeit" : "Conversievolume onder druk";
  }
  if (metric.includes("roas") || metric.includes("revenue") || metric.includes("omzet")) {
    return severity === "positive" ? "Rendement op advertenties verbetert" : "Rendement op advertenties daalt";
  }
  if (metric.includes("ctr")) {
    return severity === "positive" ? "Advertenties trekken meer aandacht" : "Advertenties presteren ondermaats";
  }
  if (metric.includes("cvr") || metric.includes("conversion_rate")) {
    return "Conversieratio wijkt af van verwachting";
  }
  if (ins.title.toLowerCase().includes("wasteful") || ins.title.toLowerCase().includes("waste")) {
    return "Budget gaat naar irrelevante zoekopdrachten";
  }

  // Default: de eigen titel, zonder labels, afkap of Engelse decimalen (lib/weergave/analysetekst).
  return toonAnalyseTitel(ins.title);
}

/**
 * Het thema (cluster) uit de opgeslagen titel vooraan de uitleg, als de beschrijving het zelf niet
 * noemt: de titel toont het niet meer, en het is de diagnose (review visueel #1).
 */
function metThema(ruweTitel: string, tekst: string, ruweBeschrijving: string | null | undefined): string {
  const thema = analyseThema(ruweTitel, null);
  if (!thema || analyseThema(null, ruweBeschrijving)) return tekst;
  return tekst ? `Thema: ${thema}. ${tekst}` : `Thema: ${thema}.`;
}

function translateInsightDescription(ins: DbInsight): string {
  // Use the existing description but clean up jargon if needed
  let desc = metThema(ins.title, toonAnalyseTekst(ins.description), ins.description);
  desc = desc.replace(/Search Lost IS \(Budget\)/gi, "verloren zichtbaarheid door budget");
  desc = desc.replace(/Search Lost IS \(Rank\)/gi, "verloren zichtbaarheid door concurrentie");
  desc = desc.replace(/\bCVR\b/g, "conversieratio");
  desc = desc.replace(/\bCTR\b/g, "klikratio");
  desc = desc.replace(/\bCPC\b/g, "kosten per klik");
  desc = desc.replace(/\bCPA\b/g, "kosten per conversie");
  desc = desc.replace(/\bROAS\b/g, "rendement op advertentiebudget");
  return desc;
}

interface BusinessImpactStatement {
  text: string;
  type: "neutral" | "positive" | "warning" | "critical";
}

export function computeBusinessImpact(forecast: ClientForecast, doelGeldt: boolean, alleNeven: readonly NevenDoel[] = []): BusinessImpactStatement[] {
  const statements: BusinessImpactStatement[] = [];
  // Geen budgetoordeel over een budget dat op deze reeks niet geldt (lib/doel/nevendoelen.ts).
  const neven = nevendoelenVoorReeks(alleNeven, doelGeldt);
  const conv = forecast.conversions.kpi;
  const rev = forecast.revenue.kpi;
  const spend = forecast.adSpend.kpi;
  const budget = forecast.budgetRecommendation;

  // Goal attainment
  const nevenSlecht = nevendoelenZin(neven, ["slecht"]);
  if (conv.annualTarget > 0) {
    const ratio = conv.adjustedAnnual / conv.annualTarget;
    if (ratio >= 1.05 && nevenSlecht) {
      // Niet "ruim gehaald" naast een rode CPA- of budgetkaart: het conversiedoel wordt gehaald,
      // maar tegen kosten die buiten hun eigen doel liggen.
      statements.push({
        text: `Het conversiedoel wordt bij ongewijzigd beleid ruim gehaald, maar niet binnen de andere doelen: ${nevenSlecht}.`,
        type: "warning",
      });
    } else if (ratio >= 1.05) {
      statements.push({
        text: `Het traject ligt voor op het jaardoel. Bij ongewijzigd beleid wordt het doel ruim gehaald.`,
        type: "positive",
      });
    } else if (ratio >= 0.95) {
      statements.push({
        text: `Het traject ligt op koers richting het jaardoel van ${num(conv.annualTarget)} conversies.`,
        type: "neutral",
      });
    } else if (ratio >= 0.85) {
      statements.push({
        text: `Bij de huidige aanpak wordt het jaardoel waarschijnlijk net niet gehaald (prognose: ${num(conv.adjustedAnnual)} van ${num(conv.annualTarget)}).`,
        type: "warning",
      });
    } else {
      statements.push({
        text: `Zonder ingrijpen wordt het jaardoel niet gehaald. Prognose: ${num(conv.adjustedAnnual)} conversies, doel: ${num(conv.annualTarget)}.`,
        type: "critical",
      });
    }
  }

  // Bottleneck identification
  const convBehind = conv.diffPct < -5;
  const spendBehind = spend.diffPct < -5;
  const cpaTrending = forecast.cpa.points.filter((p) => p.realized !== null);

  if (convBehind && !spendBehind) {
    statements.push({
      text: "De grootste bottleneck zit in efficiency, niet in budget. Het budget wordt besteed maar levert minder conversies op dan verwacht.",
      type: "warning",
    });
  } else if (convBehind && spendBehind) {
    statements.push({
      text: "De achterstand wordt veroorzaakt door zowel een lager budget als lagere resultaten per euro.",
      type: "warning",
    });
  } else if (!convBehind && spendBehind) {
    statements.push({
      text: "Het budget wordt niet volledig ingezet, maar per bestede euro zijn de resultaten goed. Er ligt groeipotentieel.",
      type: "neutral",
    });
  }

  // Budget erboven: de bottlenecks hierboven kenden alleen een budget dat achterloopt.
  const budgetNeven = neven.find((d) => d.sleutel === "adSpend");
  if (budgetNeven && budgetNeven.oordeel === "slecht" && budgetNeven.diffPct > 0) {
    statements.push({
      text: `De kosten lopen boven ${budgetNeven.naam}: prognose ${fmt(spend.adjustedAnnual)} tegen ${fmt(spend.annualTarget)} (${pct(budgetNeven.diffPct)}).`,
      type: "critical",
    });
  }

  // Revenue impact
  if (rev.annualTarget > 0 && rev.diffPct < -10) {
    statements.push({
      text: `De verwachte omzet (${fmt(rev.adjustedAnnual)}) ligt ${Math.abs(Math.round(rev.diffPct))}% onder het jaardoel van ${fmt(rev.annualTarget)}.`,
      type: "warning",
    });
  } else if (rev.annualTarget > 0 && rev.diffPct > 5) {
    statements.push({
      text: `De verwachte omzet (${fmt(rev.adjustedAnnual)}) ligt boven het jaardoel van ${fmt(rev.annualTarget)}.`,
      type: "positive",
    });
  }

  // Budget recommendation summary — reconciliatie: is de achterstand een efficiëntie- of een
  // budgetkwestie? Bij een efficiëntie-bottleneck spreken we onszelf niet tegen met "+X% budget".
  //
  // Na een maand met kosten en geen enkele conversie (cpaTrendVanForecast, dezelfde regel als
  // Inzichten, Aanbevelingen en Taken) geen CPA-budgetgetal: "de CPA (€ 233) ligt boven het doel"
  // en "+825% budget" rekenen met een CPA waar die maand in de teller zit, en stonden op dezelfde
  // pagina naast "pas te berekenen als de conversiemeting klopt".
  // Dezelfde uitkomst als de banner op het Overzicht en het scenariovak hieronder (budgetAdvies in
  // lib/doel/jaardoel.ts): die drie spraken elkaar eerder tegen.
  const advies = budgetAdvies(budget, cpaTrendVanForecast(forecast).zonderConversies, doelGeldt);
  if (advies.soort === "meting") {
    statements.push({
      text: `Hoeveel budget nodig is om het jaardoel te halen, is pas te berekenen als de conversiemeting klopt: in ${advies.maanden.join(", ")} waren er kosten zonder één conversie. Controleer eerst de conversiemeting (tag, import, attributie) voordat je op de CPA stuurt of budget verschuift.`,
      type: "warning",
    });
  } else if (advies.soort === "efficientie") {
    statements.push({
      text: `Meer budget is niet de oplossing: de CPA (${fmt(advies.huidigeCpa)}) ligt boven het doel${advies.cpaDoel != null ? ` (${fmt(advies.cpaDoel)})` : ""}. Herstel eerst de efficiëntie en herverdeel budget van dure naar rendabele campagnes; schaal pas op als de CPA richting doel beweegt.`,
      type: "neutral",
    });
  } else if (advies.soort === "budget") {
    statements.push({
      text: `Met een budgetverhoging van ${Math.round(advies.verhogingPct)}% (naar ${fmt(advies.nodigPerMaand)}/maand) kan het conversiedoel waarschijnlijk alsnog gehaald worden.`,
      type: "neutral",
    });
  }

  return statements.slice(0, 4);
}

interface DecisionItem {
  decision: string;
  reason: string;
  urgency: "hoog" | "middel" | "laag";
  expectedEffect: string;
}

function computeDecisions(
  forecast: ClientForecast,
  health: HealthScore,
  doelGeldt: boolean,
  dbRecs?: DbRecommendation[],
  dbTasks?: DbTask[],
  impressionShare?: ImpressionShareData[],
): DecisionItem[] {
  const decisions: DecisionItem[] = [];
  const budget = forecast.budgetRecommendation;
  const conv = forecast.conversions.kpi;

  // Het budgetbesluit volgt budgetAdvies (lib/doel/doel-weergave.ts, C5): hier stond een eigen
  // tak "Bestedingscapaciteit verhogen" die vóór de efficiëntietoets kwam, en dan stond dat besluit
  // naast "Meer budget is niet de oplossing" in de impactregel erboven (#5).
  const isData = impressionShare ?? [];
  const lowUtilCampaigns = isData.filter((c) => c.dailyBudget > 0 && (c.cost / 30) < c.dailyBudget * 0.5);
  const benutting = gemiddeldeBenutting(isData);
  const benutZin = benutting == null ? "" : ` Het budget wordt gemiddeld voor ${Math.round(benutting * 100)}% benut.`;
  const advies = budgetAdvies(budget, cpaTrendVanForecast(forecast).zonderConversies, doelGeldt);
  const besluit = budgetBesluit(advies, benutting);
  if (besluit === "meting" && advies.soort === "meting") {
    // Zie computeBusinessImpact: geen budgetbesluit op een CPA met een maand zonder conversies erin.
    decisions.push({
      decision: `Conversiemeting controleren vóór een budgetbesluit`,
      reason: `In ${advies.maanden.join(", ")} waren er kosten zonder één conversie: daar is geen CPA te berekenen, en het budgetadvies rekent ermee. Controleer eerst de conversiemeting (tag, import, attributie) en of de campagnes leverden.`,
      urgency: "hoog",
      expectedEffect: `Daarna is te berekenen hoeveel budget het jaardoel vraagt, of dat eerst de efficiëntie hersteld moet worden.`,
    });
  } else if (besluit === "efficientie" && advies.soort === "efficientie") {
    decisions.push({
      decision: `Efficiëntie verbeteren vóór budget verhogen`,
      reason: `Het account ligt achter op doel, maar de CPA (${fmt(advies.huidigeCpa)}) ligt boven het doel${advies.cpaDoel != null ? ` (${fmt(advies.cpaDoel)})` : ""}. Meer budget koopt dan dure conversies. Verschuif eerst budget van dure naar rendabele campagnes en herstel de conversieratio.`,
      urgency: "hoog",
      expectedEffect: `Doelbereik zonder extra budget door de mix te herverdelen richting de campagnes onder het CPA-doel; schaal pas op als de CPA richting doel beweegt.`,
    });
  } else if (besluit === "capaciteit") {
    decisions.push({
      decision: `Bestedingscapaciteit verhogen (budget wordt niet opgemaakt)`,
      reason: `${benutZin.trim()} ${lowUtilCampaigns.length} ${lowUtilCampaigns.length === 1 ? "campagne besteedt" : "campagnes besteden"} minder dan de helft van het dagbudget. Meer budget toewijzen lost het niet op: het volume moet omhoog.`,
      urgency: "hoog",
      expectedEffect: `Zoekwoorden verbreden, targeting uitbreiden, nieuwe campagnetypes (Shopping, PMax, Display) of hogere biedingen om meer vertoningen te pakken.`,
    });
  } else if (besluit === "verhogen") {
    decisions.push({
      decision: `Budget verhogen met ${Math.round(budget.spendIncreasePct)}%`,
      reason: `Het huidige budget is te laag om het jaardoel te halen. Er is ${fmt(budget.extraSpendNeeded)} extra mediabudget nodig, verdeeld over de resterende maanden.${benutZin}`,
      urgency: budget.spendIncreasePct > 20 ? "hoog" : "middel",
      expectedEffect: `Naar verwachting ${num(budget.conversionGap)} extra conversies bij ${budgetCpaNaam(budget)} van ${fmt(budget.currentCpa)}${budget.cpaUitDoel ? " (nog geen conversies dit jaar)" : ""}.`,
    });
  }

  // Tasks waiting for approval
  if (dbTasks) {
    const waitingTasks = dbTasks.filter((t) =>
      t.status === "waiting" || t.status === "wachten_op_akkoord"
    );
    for (const task of waitingTasks.slice(0, 2)) {
      decisions.push({
        decision: toonAnalyseTitel(task.title),
        reason: toonAnalyseTekst(task.description),
        urgency: task.priority === "critical" || task.priority === "high" ? "hoog" : "middel",
        expectedEffect: "Zie aanbeveling voor verwachte impact.",
      });
    }
  }

  // High-impact recommendations that need a decision
  if (dbRecs && dbRecs.length > 0) {
    const highImpact = dbRecs
      .filter((r) => r.ice_impact >= 8 && r.ice_total >= 8)
      .slice(0, 3);

    for (const rec of highImpact) {
      // Don't duplicate budget decisions
      if (rec.hypothesis.toLowerCase().includes("budget") && decisions.some((d) => d.decision.toLowerCase().includes("budget"))) continue;
      if (decisions.length >= 4) break;

      decisions.push({
        decision: toonAnalyseTitel(rec.hypothesis),
        reason: toonAnalyseTekst(rec.expected_result),
        urgency: rec.ice_impact >= 9 ? "hoog" : "middel",
        expectedEffect: verwachteImpactZin(rec.measurement_metric, rec.timeframe),
      });
    }
  }

  // Efficiency vs volume decision
  if (conv.diffPct < -10 && !decisions.some((d) => d.decision.toLowerCase().includes("budget"))) {
    const spendOk = forecast.adSpend.kpi.diffPct > -5;
    if (spendOk) {
      decisions.push({
        decision: "Kiezen tussen focus op volume of efficiency",
        reason: "Het budget wordt besteed maar de resultaten blijven achter. Er moet gekozen worden: meer budget voor volume of eerst de efficiency verbeteren.",
        urgency: "middel",
        expectedEffect: "Bepaalt de strategische richting voor de komende weken.",
      });
    }
  }

  return decisions.slice(0, 4);
}

interface ActionItem {
  title: string;
  why: string;
  impact: "hoog" | "middel" | "laag";
  status: string;
  deadline?: string;
  metric?: string;
}

export function computeActions(
  forecast: ClientForecast,
  doelGeldt: boolean,
  dbRecs?: DbRecommendation[],
  dbTasks?: DbTask[],
): ActionItem[] {
  const actions: ActionItem[] = [];

  // Use DB tasks first
  if (dbTasks && dbTasks.length > 0) {
    const priorityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const sorted = [...dbTasks]
      // Alleen wat loopt: niet afgerond, afgewezen, verlopen of vervangen door een nieuwere run (isAfgeslotenStatus).
      .filter((t) => !isAfgeslotenStatus(t.status))
      .sort((a, b) => (priorityOrder[a.priority] ?? 99) - (priorityOrder[b.priority] ?? 99));

    for (const task of ontdubbel(sorted, (t) => t.title, (t) => t.priority, { beschrijving: (t) => t.description }).slice(0, 3)) {
      actions.push({
        title: toonAnalyseTitel(task.title),
        why: metThema(task.title, toonAnalyseTekst(task.description), task.description),
        impact: task.priority === "critical" || task.priority === "high" ? "hoog" : task.priority === "medium" ? "middel" : "laag",
        status: statusLabel(task.status),
        deadline: task.due_date ? toonDatum(task.due_date) : undefined,
      });
    }
  }

  // Fill with DB recommendations
  if (dbRecs && dbRecs.length > 0 && actions.length < 6) {
    const remaining = 6 - actions.length;
    for (const rec of dbRecs.slice(0, remaining)) {
      // Don't duplicate
      const titel = toonAnalyseTitel(rec.hypothesis);
      if (actions.some((a) => a.title.toLowerCase() === titel.toLowerCase())) continue;
      actions.push({
        title: titel,
        why: toonAnalyseTekst(rec.expected_result),
        impact: rec.ice_impact >= 8 ? "hoog" : rec.ice_impact >= 6 ? "middel" : "laag",
        status: "Aanbevolen",
        deadline: rec.timeframe,
        metric: rec.measurement_metric,
      });
    }
  }

  // Fallback: generate from forecast
  if (actions.length === 0) {
    const budget = forecast.budgetRecommendation;
    // Zie computeBusinessImpact: geen "€ 453.833 extra budget" op een CPA met een maand zonder
    // conversies erin.
    // Uit dezelfde regel als de rest van de pagina (budgetAdvies): bij een efficiëntie-bottleneck
    // geen "budgetvoorstel voorbereiden" onder "meer budget is niet de oplossing".
    const advies = budgetAdvies(budget, cpaTrendVanForecast(forecast).zonderConversies, doelGeldt);
    if (advies.soort === "meting") {
      actions.push({
        title: "Conversiemeting controleren",
        why: `In ${advies.maanden.join(", ")} waren er kosten zonder één conversie. Een budgetvoorstel op de CPA wacht tot duidelijk is of de meting klopt.`,
        impact: "hoog",
        status: "Aanbevolen",
      });
    } else if (advies.soort === "efficientie") {
      actions.push({
        title: "Efficiëntie herstellen vóór budget",
        why: `De CPA (${fmt(advies.huidigeCpa)}) ligt boven het doel${advies.cpaDoel != null ? ` (${fmt(advies.cpaDoel)})` : ""}: extra budget koopt dure conversies.`,
        impact: "hoog",
        status: "Aanbevolen",
      });
    } else if (advies.soort === "budget") {
      actions.push({
        title: "Budgetvoorstel voorbereiden",
        why: `Er is ${fmt(budget.extraSpendNeeded)} extra budget nodig om het jaardoel te halen.`,
        impact: "hoog",
        status: "Aanbevolen",
      });
    }
    if (forecast.conversions.kpi.diffPct < -10) {
      actions.push({
        title: "Campagne-performance evalueren",
        why: "Identificeer welke campagnes achterlopen en waar optimalisatie mogelijk is.",
        impact: "hoog",
        status: "Aanbevolen",
      });
    }
    if (forecast.cpa.points.filter((p) => p.realized !== null).length >= 2) {
      const cpaPoints = forecast.cpa.points.filter((p) => p.realized !== null);
      // Stond op 10 procent terwijl de rest van de app 15 aanhoudt: op een stijging van 12
      // procent gaf dit blok een waarschuwing die nergens anders verscheen.
      const tweede = cpaTrendFrom(cpaPuntenMetSommen(forecast, cpaPoints));
      const lastCpa = tweede.huidig;
      const firstCpa = tweede.vorig;
      if (tweede.stijgt) {
        actions.push({
          title: "Kosten per conversie optimaliseren",
          why: "De kosten per conversie stijgen. Zoektermen opschonen en biedingen evalueren.",
          impact: "middel",
          status: "Aanbevolen",
        });
      }
    }
  }

  return actions.slice(0, 6);
}

// ─── Sub-components ──────────────────────────────────────────────────

const statusConfig = {
  groen: {
    bg: "bg-green-50",
    border: "border-green-200",
    text: "text-green-700",
    badge: "bg-green-100 text-green-800",
    icon: <CheckCircle2 className="w-5 h-5 text-green-600" />,
    label: "Op koers",
  },
  oranje: {
    bg: "bg-amber-50",
    border: "border-amber-200",
    text: "text-amber-700",
    badge: "bg-amber-100 text-amber-800",
    icon: <AlertTriangle className="w-5 h-5 text-amber-600" />,
    label: "Aandacht nodig",
  },
  rood: {
    bg: "bg-red-50",
    border: "border-red-200",
    text: "text-red-700",
    badge: "bg-red-100 text-red-800",
    icon: <AlertCircle className="w-5 h-5 text-red-600" />,
    label: "Actie vereist",
  },
  geen: {
    bg: "bg-gray-50",
    border: "border-border",
    text: "text-muted-foreground",
    badge: "bg-gray-100 text-gray-700",
    icon: <Target className="w-5 h-5 text-muted-foreground" />,
    label: "Geen jaardoel",
  },
};

const impactColors = {
  hoog: "bg-red-100 text-red-700",
  middel: "bg-amber-100 text-amber-700",
  laag: "bg-blue-100 text-blue-700",
};

function KpiCard({
  label,
  kpi,
  reeks,
  realized,
  target,
  forecast: forecastVal,
  diffPct,
  format,
  lagerIsBeter = false,
  richting,
  doelNaam = "Doel",
  doelGemerkt = true,
}: {
  label: string;
  /** Welk doel dit is, in de namen van de Prognose (ForecastMetric, plus adSpend): de cijfercontrole
   *  zoekt hierop het doel dat bij dat van de Prognose hoort (scripts/check-cijfers-gelijk.mjs). */
  kpi: "conversions" | "revenue" | "cpa" | "adSpend" | "roas";
  /** Over welke kanalen de kaart rekent (gebruikteDoelReeks): de cijfercontrole vergelijkt het doel
   *  alleen met dat van de Prognose als beide over dezelfde reeks gaan. */
  reeks: DoelReeks;
  /** Null voor een verhouding zonder noemer (ytdGerealiseerd): een CPA zonder één conversie is
   *  geen € 0. Overzicht zei daar "—" en dit tabblad een gemeten CPA van € 0. */
  realized: number | null;
  target: number;
  /** Idem voor de jaarprognose: zonder één verwachte conversie geen CPA-prognose van € 0. */
  forecast: number | null;
  diffPct: number;
  format: "currency" | "number" | "ratio";
  /**
   * Bij kosten per conversie is een afwijking naar boven slecht en niet goed.
   *
   * `diffPct` is overal `(prognose − doel) / doel` en draagt geen richting: de forecast-laag weet
   * niet of hoger beter is. Deze kaart trok daar één conclusie uit voor alle metrics, en dus stond
   * er "€ 76 (+25%)" in groen met een volle groene balk terwijl het doel € 60 was en de banner
   * erboven meldde dat het traject significant achterloopt. Groen voor een kostenoverschrijding
   * van een kwart is niet een verkeerd kleurtje maar een verkeerde conclusie.
   */
  lagerIsBeter?: boolean;
  /** Overschrijft lagerIsBeter; "rond" voor budget: zowel eronder als erboven is een afwijking. */
  richting?: DoelRichting;
  /** Het woord voor het doel; "Geschat" bij een budget dat niemand heeft ingevoerd (vorig jaar +5%). */
  doelNaam?: string;
  /**
   * Of het doel het merkteken `data-cijfer="jaardoel"` draagt. Niet bij een AFGELEID CPA-doel
   * (review visueel #8): de cijfercontrole legt het jaardoel naast dat van de Prognose
   * (`result.kpi.annualTarget`), en een afgeleid doel uit het budgetadvies is een andere bron.
   */
  doelGemerkt?: boolean;
}) {
  const fmtVal = format === "currency" ? fmt : format === "ratio" ? formatRoas : num;
  // Draai het teken om als lager beter is; daarna gelden dezelfde drempels voor alle metrics.
  // Eén regel voor het oordeel (doelOordeel): budget boven doel was hier groen.
  const oordeel = doelOordeel(diffPct, richting ?? (lagerIsBeter ? "lager" : "hoger"));
  const isGood = oordeel === "goed";
  const isWarning = oordeel === "let-op";

  // Zonder prognose geen oordeel: diffPct staat dan tegen een prognose die er niet is.
  // Zonder doel (0) geen oordeel en geen percentage: "Doel: € 0" met een groene "(0%)" las als
  // een gehaald doel (C4).
  const geenDoel = !(target > 0);
  const statusColor = forecastVal === null || geenDoel ? "text-muted-foreground" : isGood ? "text-green-600" : isWarning ? "text-amber-600" : "text-red-600";
  const barPct = realized !== null && target > 0 ? Math.min((realized / target) * 100, 100) : 0;
  const barColor = isGood ? "bg-green-500" : isWarning ? "bg-amber-500" : "bg-red-500";

  return (
    <div className="bg-card rounded-xl border border-border p-4 shadow-sm">
      {/* Zelfde cijfer, zelfde maat als elders. De voortgangsbalk en de prognoseregel eronder
          horen bij deze kaart en blijven van deze kaart.

          ── WAAROM ER EEN <div> OMHEEN STAAT ──────────────────────────────────
          Kerncijfer rendert zelf een `flex h-full flex-col`, zodat hij een rastercel kan vullen
          als hij er los in staat. Deze kaart is óók een rastercel, en rastercellen rekken naar de
          hoogste van de rij -- dus kreeg de kaart een vaste hoogte, loste `h-full` op naar die
          volle hoogte, en werd alles wat eronder komt eruit geduwd.

          Nagemeten vóór deze wrapper: de kaart eindigde op y=755 en "Doel: 1.650" en
          "Prognose: 1.246 (-24%)" stonden op y=777 -- tweeentwintig pixels BUITEN de kaartrand,
          op de pagina-achtergrond. Op alle vijf de kaarten. Niets meldde dat, want overflow staat
          op visible: het rendert gewoon en ziet eruit als een ontwerpkeuze.

          De wrapper heeft een automatische hoogte, dus `h-full` erbinnen lost weer op naar auto. */}
      <div>
        <Kerncijfer label={label} waarde={realized === null ? "—" : fmtVal(realized)} />
      </div>
      {/* Het leesvoorbehoud "tot nu toe, niet tijd-gecorrigeerd" staat één keer zichtbaar boven de
          kaartenrij (data-voortgang-voorbehoud), niet op elke kaart en niet achter een i: het is
          geen methodetekst maar wat voorkomt dat "61% gehaald" en "35% achter" als tegenspraak
          lezen. */}
      <div className="mt-2 h-2 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${barColor} transition-all`} style={{ width: `${barPct}%` }} />
      </div>
      {/* B10: "Doel: 1.370" brak midden in het getal. Elk deel blijft heel; de rij breekt tussen de
          delen als de tegel smal is. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 mt-1">
        {geenDoel ? (
          <span className="whitespace-nowrap text-micro text-muted-foreground">Geen doel ingesteld</span>
        ) : (
          <span className="whitespace-nowrap text-micro text-muted-foreground">{doelNaam}: {doelGemerkt
            ? <span data-cijfer="jaardoel" data-kpi={kpi} data-reeks={reeks}>{fmtVal(target)}</span>
            : <span data-doel-afgeleid="">{fmtVal(target)}</span>}</span>
        )}
        <span className={`whitespace-nowrap text-micro font-semibold ${statusColor}`}>
          Prognose: {forecastVal === null ? "—" : geenDoel ? fmtVal(forecastVal) : `${fmtVal(forecastVal)} (${pct(diffPct)})`}
        </span>
      </div>
    </div>
  );
}

function ForecastBar({
  label,
  realized,
  target,
  forecast: forecastVal,
  richting = "hoger",
  format = "number",
  doelNaam = "Doel",
}: {
  label: string;
  realized: number;
  target: number;
  forecast: number;
  /** "rond" voor budget: een prognose 20% boven het budget is overbesteding, niet "op doel". */
  richting?: DoelRichting;
  /** Bedragen met het euroteken (#20: "Doel: 243.493" bij de omzet). */
  format?: "number" | "currency";
  /** "Geschat doel" als niemand het doel invoerde (doelNamenVan). */
  doelNaam?: string;
}) {
  const diff = forecastVal - target;
  const diffPctVal = target > 0 ? (diff / target) * 100 : 0;
  const isOnTarget = doelOordeel(diffPctVal, richting) === "goed";
  // De schaal is het grootste van de drie (C3): het doel staat op zijn eigen plek met het label
  // erboven, niet als eindpunt van de balk terwijl het het kleinste getal is (#35).
  const pos = doelbalkPosities(realized, forecastVal, target);
  const fmtVal = format === "currency" ? fmt : num;
  const naam = { gerealiseerd: "Gerealiseerd", prognose: "Prognose", doel: doelNaam } as const;
  const waarde = { gerealiseerd: realized, prognose: forecastVal, doel: target } as const;

  return (
    <div className="space-y-1.5" data-doelbalk>
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-brand-gray">{label}</span>
        <span className={`text-xs font-semibold ${isOnTarget ? "text-green-600" : "text-amber-600"}`}>
          {pct(diffPctVal)} t.o.v. {doelNaam.toLowerCase()}
        </span>
      </div>
      <div className="relative pt-4">
        {pos.doelPct != null && (
          <span
            className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-micro font-semibold text-brand-gray"
            style={{ left: `clamp(1rem, ${pos.doelPct}%, calc(100% - 1rem))` }}
          >
            {doelNaam}
          </span>
        )}
        <div className="relative h-6 bg-muted rounded-full overflow-hidden">
          {/* Prognose (lichter) */}
          <div
            className={`absolute inset-y-0 left-0 rounded-full ${isOnTarget ? "bg-green-200" : "bg-amber-200"}`}
            style={{ width: `${pos.prognosePct}%` }}
          />
          {/* Gerealiseerd (vol) */}
          <div
            className={`absolute inset-y-0 left-0 rounded-full ${isOnTarget ? "bg-green-500" : "bg-amber-500"}`}
            style={{ width: `${pos.gerealiseerdPct}%` }}
          />
        </div>
        {pos.doelPct != null && (
          <div
            className="absolute bottom-0 h-6 w-0.5 -translate-x-1/2 bg-foreground"
            style={{ left: `${pos.doelPct}%` }}
            aria-hidden
          />
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 text-micro text-muted-foreground">
        {pos.volgorde.map((k) => (
          <span key={k} className="whitespace-nowrap">{naam[k]}: {fmtVal(waarde[k])}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * De kolommen van de rij trajecttegels bij n tegels (B10): altijd de volle breedte, nooit een lege
 * plek midden in het scherm. Vijf blijft de indeling van de KPI-band op Overzicht.
 */
/**
 * Het woord voor het doel per metric op Doelen & voortgang (ronde op een echte klant, 11 december 2026).
 * Het Overzicht noemde 1.370 conversies "het geschatte jaardoel (vorig jaar +10%; er is nog geen doel
 * ingevoerd)", Doelen toonde hetzelfde getal als "Doel: 1.370" en "−22% t.o.v. doel", en het budget heette
 * op dezelfde pagina "Geschat: € 243.493" in de kaart en "Doel: € 243.493" in Prognose vs jaardoel.
 * Een ingevoerd doel (vast of groei) heet "Doel"; een schatting "Geschat doel" (budget: "Geschat budget").
 * Een kanaal dat tegen zijn eigen schatting staat (`doelGeldt` false) is ook geschat.
 */
export function doelNamenVan(forecast: Pick<ClientForecast, "doelHerkomst">, doelGeldt: boolean): { conversions: string; revenue: string; adSpend: string } {
  const h = forecast.doelHerkomst;
  const naam = (ingevoerd: boolean) => (doelGeldt && ingevoerd ? "Doel" : "Geschat doel");
  return {
    conversions: naam(jaardoelTekst(h?.conversions).ingevoerd),
    revenue: naam(jaardoelTekst(h?.revenue, { metric: "revenue" }).ingevoerd),
    adSpend: doelGeldt && !budgetGeschat(h?.adSpend) ? "Doel" : "Geschat budget",
  };
}

export function trajectKolommen(n: number): string {
  switch (n) {
    case 0: case 1: return "";
    case 2: return "sm:grid-cols-2";
    case 3: return "sm:grid-cols-3";
    case 4: return "sm:grid-cols-2 xl:grid-cols-4";
    default: return "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5";
  }
}

// ─── Main Component ──────────────────────────────────────────────────

export function DgmView({ clientId, kanalen = null, geoClone = null }: {
  clientId: string;
  /** De kanalen van de klant: bepalen over welke reeks het jaardoel gaat (lib/doel/jaardoel.ts). */
  kanalen?: readonly Kanaal[] | null;
  /** De gekozen beurs. Dit tabblad filtert er niet op, en zegt dat dan. */
  geoClone?: string | null;
}) {
  const data = useClientHistoricalData(clientId);
  const dataState = useClientDataState();
  const googleForecast = useMemo(() => computeForecast(data), [data]);
  const settings = getClientSettings(clientId);
  const vocab = getVocab(settings);

  // Het jaardoel uit Instellingen geldt voor het account. Dit tabblad rekende het altijd op de
  // Google-reeks, ook bij een klant met vier kanalen: "ACTIE VEREIST, 51% onder doel" waar het
  // Overzicht over dezelfde 2.600 conversies "+52,8% gunstig" zei. Nu dezelfde reeks als het
  // Overzicht: alle kanalen samen als de klant er meer heeft, en het scherm zegt welke.
  const bereik = jaardoelBereik(kanalen, kpiDoelenIngevoerd(settings));
  const doelReeks = reeksVanDoel(bereik);
  const blended = useBlendedClientData(clientId, doelReeks === "blended");
  const blendedNietBeschikbaar = doelReeks === "blended" && !blended.forecast && !blended.loading;
  const forecast: ClientForecast = doelReeks === "blended" && blended.forecast ? blended.forecast : googleForecast;
  // Laadt alle kanalen samen niet, dan rekent de pagina op Google, en geldt het doel daar niet:
  // geen budgetadvies tegen de eigen schatting van Google (gebruikteDoelReeks).
  const { reeks: gebruikteReeks, doelGeldt } = gebruikteDoelReeks(bereik, !!blended.forecast);

  // De health score en de oorzaken uit zoektermen, vertoningsaandeel en advertentiegroepen zijn
  // Google-begrippen: die blijven op de Google-reeks, en het scherm zegt dat erbij. Dezelfde
  // berekening als de kanaalkaart en de ranking (googleHealthScore), zodat Google overal een getal heeft.
  const health = useMemo(() => googleHealthScore(googleForecast, dataState), [googleForecast, dataState]);

  // Fetch DB data
  const [dbInsights, setDbInsights] = useState<DbInsight[]>([]);
  const [dbRecs, setDbRecs] = useState<DbRecommendation[]>([]);
  const [dbTasks, setDbTasks] = useState<DbTask[]>([]);
  const [sprintItems, setSprintItems] = useState<{ id: string; task: string; status: string; owner: string; hypothesis_id: string | null; week_number: number | null }[]>([]);
  const [sprintHypotheses, setSprintHypotheses] = useState<{ id: string; hypothesis: string; status: string; ice_total: number; timeframe: string | null }[]>([]);

  useEffect(() => {
    dbSelect<DbInsight>("sop_insights", {
      select: "id, title, description, severity, insight_type, affected_entity, affected_entity_type, metric, action_required, sop_type, analysis_date",
      clientId, order: { column: "created_at", ascending: false }, limit: 20,
    }).then(({ data: rows }) => setDbInsights(rows));

    dbSelect<DbRecommendation>("sop_recommendations", {
      select: "id, insight_id, hypothesis, expected_result, measurement_metric, timeframe, ice_impact, ice_confidence, ice_ease, ice_total",
      clientId, order: { column: "ice_total", ascending: false }, limit: 20,
    }).then(({ data: rows }) => setDbRecs(rows));

    dbSelect<DbTask>("sop_tasks", {
      select: "id, title, description, action_type, affected_campaign, priority, frequency, status, due_date, recommendation_id",
      clientId, order: { column: "created_at", ascending: false }, limit: 20,
    }).then(({ data: rows }) => setDbTasks(rows));

    dbSelect<typeof sprintItems[number]>("sprint_items", {
      select: "id, task, status, owner, hypothesis_id, week_number", clientId,
    }).then(({ data: rows }) => setSprintItems(rows));

    dbSelect<typeof sprintHypotheses[number]>("sprint_hypotheses", {
      select: "id, hypothesis, status, ice_total, timeframe", clientId,
      filters: [{ op: "in", column: "status", values: ["accepted", "pending", "completed"] }],
    }).then(({ data: rows }) => setSprintHypotheses(rows));
  }, [clientId]);

  const neven = nevendoelenVoorReeks(nevendoelen(forecast, settings.kpiTargets.cpaTarget, vocab.cpa), doelGeldt);
  const traject = computeTrajectStatus(forecast, health, neven, doelGeldt);
  const sc = statusConfig[traject.status];
  const conv = forecast.conversions.kpi;
  const rev = forecast.revenue.kpi;
  const spend = forecast.adSpend.kpi;
  const cpa = forecast.cpa.kpi;
  const roas = forecast.roas.kpi;

  const businessImpact = computeBusinessImpact(forecast, doelGeldt, neven);
  const doelNamen = doelNamenVan(forecast, doelGeldt);
  // Voor de scenariotekst onder "Prognose vs jaardoel"; de regel staat bij computeBusinessImpact.
  const zonderConversies = cpaTrendVanForecast(forecast).zonderConversies;
  const causes = computeBusinessCauses(
    forecast, health,
    dataState?.impressionShare,
    dataState?.wastefulSearchTerms,
    dataState?.adGroupBleeders,
    dbInsights,
  );
  const actions = computeActions(forecast, doelGeldt, dbRecs, dbTasks);
  const decisions = computeDecisions(forecast, health, doelGeldt, dbRecs, dbTasks, dataState?.impressionShare);

  const [detailsExpanded, setDetailsExpanded] = useState(false);

  // Alle kanalen samen nog onderweg: niet eerst het Google-oordeel tonen en daarna omslaan.
  if (doelReeks === "blended" && !blended.forecast && blended.loading) {
    return <Laadvlak vorm="grafiek" hoogte={320} titel="Doelen en voortgang" />;
  }
  const overTekst = oordeelOverTekst(bereik, gebruikteReeks);

  // Elk blok op deze pagina is een eigen sectie — snapshot, trajectdoelen, oorzaken, acties,
  // sprintstatus, prognose, beslissingen, verdieping — maar ze stonden allemaal op dezelfde
  // `space-y-6` als de inhoud binnen zo'n blok. Zonder verschil tussen "tussen onderwerpen" en
  // "binnen een onderwerp" groepeert er niets. De inhoud houdt zijn eigen krappere afstanden.
  // ── GEEN EIGEN MAXIMUMBREEDTE ─────────────────────────────────────────────
  //
  // Hier stond `max-w-5xl` (1024px). De inhoudskolom van het klantdashboard is 1312px, en elk
  // ander tabblad vult die. Dit tabblad hield er dus 288 pixels van over als een lege strook
  // rechts, precies zo breed dat je hem ziet maar niet meteen weet waarom -- en bij het wisselen
  // van tabblad sprong de inhoud van breed naar smal en terug.
  //
  // Een leesbreedte-maximum is zinnig voor lopende tekst; dit blad is kaarten, balken en tabellen.
  return (
    <div className="space-y-10">

      {/* ─── 1. Executive Snapshot ─── */}
      <div className={`rounded-xl border-2 ${sc.border} ${sc.bg} p-5`}>
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {sc.icon}
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className={`text-xs font-bold uppercase px-2 py-0.5 rounded-full ${sc.badge}`}>
                  {sc.label}
                </span>
                <span className="text-micro text-muted-foreground">
                  Health score: {health.grade === "?" ? `niet te bepalen (${health.assessedCount}/5 factoren beoordeeld)` : `${health.total}/100 (${health.grade})`}
                </span>
              </div>
              <p className={`text-title font-medium ${sc.text}`}>{traject.summary}</p>
              {/* Feedback: "omzet doel is 61% gehaald, tegelijk een donkerrode melding dat we 35%
                  achterlopen -- hier moeten nuances komen." De twee cijfers zijn geen tegenspraak:
                  de kaarten hieronder tonen de ruwe voortgang dit jaar (niet tijd-gecorrigeerd,
                  logisch onder 100% zolang het jaar niet om is), deze regel toont de verwáchte
                  afwijking op basis van de huidige trend. Zonder dit label lezen ze als
                  tegenstrijdig i.p.v. aanvullend. Het korte label blijft daarom ZICHTBAAR (dit
                  tabblad gaat naar de klant); alleen het waarom staat achter de i (besluit
                  eigenaar, 7 december 2026: informatieteksten achter een i). */}
              <p className="text-micro text-muted-foreground mt-0.5" data-afwijking-voorbehoud>
                Verwacht op het jaardoel bij de huidige trend; de kaarten hieronder tonen de voortgang
                tot nu toe.
                <Uitleg label="Uitleg bij de verwachte afwijking" className="ml-1 align-middle">
                  Geen tegenspraak: de voortgang op de kaarten is niet tijd-gecorrigeerd en blijft
                  onder 100% zolang het jaar loopt. Deze regel trekt de huidige trend door tot het
                  eind van het jaar en zet die af tegen het jaardoel.
                </Uitleg>
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Stand per {dateLabel()} · {traject.confidence}
              </p>
              {/* Over welke kanalen dit oordeel gaat. Dit tabblad gaat naar de klant, en zei dat
                  nergens: de cijfers waren Google, het doel was voor het hele account. */}
              <p className="text-micro text-brand-gray mt-1" data-doel-bereik={gebruikteReeks}>
                {overTekst}
                {gebruikteReeks === "blended" && ` De health score en de oorzaken uit zoektermen en vertoningsaandeel gaan over ${KANAAL_NAAM.google}.`}
                {blendedNietBeschikbaar && " Alle kanalen samen konden niet geladen worden; daarom staat hier alleen Google Ads."}
              </p>
              {geoClone && (
                <p className="text-micro font-medium text-amber-800 mt-1">
                  {geenBeursfilterTekst(geoClone, "Dit tabblad")}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ─── 2. KPI Cards ─── */}
      <div>
        <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide">
            Voortgang trajectdoelen
          </h2>
          {/* Eén keer voor de hele rij, zichtbaar: zie KpiCard. */}
          <span className="text-micro text-muted-foreground" data-voortgang-voorbehoud>
            tot nu toe, niet tijd-gecorrigeerd
          </span>
        </div>
        {/* Vijf doelen op drie kolommen liet de zesde plek leeg, en die plek staat midden in het
            scherm. Vijf kolommen op de volle breedte is dezelfde indeling als de KPI-band op
            Overzicht, dus de twee schermen lezen hetzelfde. */}
        {/* B10 (visuele ronde, #20/#50): met drie doelen stonden er drie smalle tegels op 60% van de
            breedte (vijf kolommen, twee leeg). Het aantal kolommen volgt nu het aantal tegels
            (trajectKolommen), zodat de rij altijd de breedte vult. */}
        <div className={`grid grid-cols-1 gap-4 ${trajectKolommen([
          conv.annualTarget > 0, rev.annualTarget > 0, cpa.annualTarget > 0, spend.annualTarget > 0,
          roas.annualTarget > 0 && settings.kpiTargets.roasTarget > 0,
        ].filter(Boolean).length)}`} data-trajecttegels="">
          {conv.annualTarget > 0 && (
            <KpiCard
              kpi="conversions"
              reeks={gebruikteReeks}
              label={vocab.conversions.charAt(0).toUpperCase() + vocab.conversions.slice(1)}
              realized={conv.ytdRealized}
              target={conv.annualTarget}
              forecast={conv.adjustedAnnual}
              diffPct={conv.diffPct}
              format="number"
              doelNaam={doelNamen.conversions}
            />
          )}
          {rev.annualTarget > 0 && (
            <KpiCard
              kpi="revenue"
              reeks={gebruikteReeks}
              label="Omzet"
              realized={rev.ytdRealized}
              target={rev.annualTarget}
              forecast={rev.adjustedAnnual}
              diffPct={rev.diffPct}
              format="currency"
              doelNaam={doelNamen.revenue}
            />
          )}
          {cpa.annualTarget > 0 && (() => {
            // Eén bron voor het CPA-doel (C4): het ingestelde doel, anders het afgeleide waar het
            // budgetadvies mee rekent, met die naam. Hier stond "Doel: € 0" met een groene "0%"
            // naast een impactregel met een doel van € 178.
            const cpaDoel = cpaDoelWeergave(settings.kpiTargets.cpaTarget, forecast.budgetRecommendation.cpaTarget ?? cpa.annualTarget);
            const cpaTarget = cpaDoel?.waarde ?? 0;
            // Zonder noemer null, zoals Overzicht (ytdGerealiseerd, jaarprognoseVerhouding): hier stond
            // "Kosten per conversie € 0" na € 14.000 kosten zonder één conversie.
            const cpaForecast = jaarprognoseVerhouding(forecast, "cpa");
            return (
              <KpiCard
                kpi="cpa"
                reeks={gebruikteReeks}
                label={vocab.cpa.charAt(0).toUpperCase() + vocab.cpa.slice(1)}
                realized={ytdGerealiseerd(forecast, "cpa")}
                target={cpaTarget}
                forecast={cpaForecast}
                diffPct={cpaForecast === null ? 0 : diffPctVanWeergave(cpaTarget, cpaForecast)}
                format="currency"
                lagerIsBeter
                doelNaam={cpaDoel?.herkomst === "afgeleid" ? "Afgeleid doel" : "Doel"}
                doelGemerkt={cpaDoel?.herkomst !== "afgeleid"}
              />
            );
          })()}
          {spend.annualTarget > 0 && (
            <KpiCard
              kpi="adSpend"
              reeks={gebruikteReeks}
              label="Budget gebruikt"
              realized={spend.ytdRealized}
              target={spend.annualTarget}
              forecast={spend.adjustedAnnual}
              diffPct={spend.diffPct}
              format="currency"
              richting="rond"
              doelNaam={doelNamen.adSpend}
            />
          )}
          {roas.annualTarget > 0 && settings.kpiTargets.roasTarget > 0 && (() => {
            const roasTarget = settings.kpiTargets.roasTarget;
            const roasForecast = jaarprognoseVerhouding(forecast, "roas");
            return (
              <KpiCard
                kpi="roas"
                reeks={gebruikteReeks}
                label="Rendement op advertentiebudget"
                realized={ytdGerealiseerd(forecast, "roas")}
                target={roasTarget}
                forecast={roasForecast}
                diffPct={roasForecast === null ? 0 : diffPctVanWeergave(roasTarget, roasForecast)}
                format="ratio"
              />
            );
          })()}
        </div>
        {/* Geen enkel doel omdat vorig jaar niet volledig gemeten is (geschatJaardoel): zeg dat, in
            plaats van een lege rij. */}
        {!(conv.annualTarget > 0) && !(rev.annualTarget > 0) && geenDoelVoor(forecast, "conversions") && (
          <p className="text-meta text-muted-foreground" data-geen-jaardoel>{geenDoelZin(geenDoelVoor(forecast, "conversions")!)}</p>
        )}
      </div>

      {/* ─── 3. Wat betekent dit? ─── */}
      {businessImpact.length > 0 && (
        <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide mb-3">
            Wat betekent dit voor het traject?
          </h2>
          <div className="space-y-2.5">
            {businessImpact.map((item, i) => {
              const iconMap = {
                positive: <CheckCircle2 className="w-4 h-4 text-green-500 mt-0.5 shrink-0" />,
                neutral: <Info className="w-4 h-4 text-blue-500 mt-0.5 shrink-0" />,
                warning: <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />,
                critical: <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />,
              };
              return (
                <div key={i} className="flex gap-2.5">
                  {iconMap[item.type]}
                  <p className="text-sm text-brand-gray leading-relaxed">{item.text}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ─── 4. Waarom gebeurt dit? ─── */}
      {causes.length > 0 && (
        <div>
          <h2 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide mb-3">
            Belangrijkste oorzaken
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {causes.map((cause, i) => (
              <div key={i} className="bg-card rounded-xl border border-border p-4 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <span className={`text-micro font-semibold px-1.5 py-0.5 rounded ${impactColors[cause.impact]}`}>
                    Impact: {ernstLabel(cause.impact)}
                  </span>
                </div>
                <p className="text-sm font-medium text-brand-gray mb-1">{cause.title}</p>
                <p className="text-xs text-muted-foreground leading-relaxed">{cause.explanation}</p>
                {cause.bron && <p className="mt-2 text-micro text-muted-foreground" data-oorzaak-bron>{cause.bron}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── 5. Lopende acties ─── */}
      {actions.length > 0 && (
        <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide mb-3">
            Lopende acties en aanbevelingen
          </h2>
          <div className="space-y-3">
            {actions.map((action, i) => (
              <div key={i} className="flex gap-3 p-3 rounded-lg bg-gray-50 border border-gray-100">
                <div className="mt-0.5 shrink-0">
                  {action.status === "Bezig" ? (
                    <Activity className="w-4 h-4 text-blue-500" />
                  ) : action.status === "Wachten op akkoord" ? (
                    <Clock className="w-4 h-4 text-amber-500" />
                  ) : action.status === "Afgerond" ? (
                    <CheckCircle2 className="w-4 h-4 text-green-500" />
                  ) : (
                    <CircleDot className="w-4 h-4 text-brand-blue-ink" />
                  )}
                </div>
                {/* break-words: een titel met een lang samengesteld woord of een campagnenaam kon niet
                    afbreken en duwde de kaart op een telefoon 200 px buiten het scherm. */}
                <div className="flex-1 min-w-0 break-words">
                  <div className="flex items-center gap-2 mb-0.5 min-w-0">
                    <p className="min-w-0 text-sm font-medium text-brand-gray line-clamp-2" title={action.title}>{action.title}</p>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{action.why}</p>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    <span className={`text-micro font-semibold px-1.5 py-0.5 rounded ${impactColors[action.impact]}`}>
                      Impact: {ernstLabel(action.impact)}
                    </span>
                    <span className="text-micro font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
                      {action.status}
                    </span>
                    {action.deadline && (
                      <span className="text-micro text-muted-foreground px-1.5 py-0.5 rounded bg-gray-100 whitespace-nowrap">
                        {action.deadline}
                      </span>
                    )}
                    {action.metric && (
                      <span className="text-micro text-muted-foreground px-1.5 py-0.5 rounded bg-gray-100">
                        Meting: {metriekLabel(action.metric)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── 5b. Sprint Status ─── */}
      {(() => {
        const total = sprintItems.length;
        if (total === 0) return null;

        const currentWeek = Math.ceil((Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / (7 * 24 * 60 * 60 * 1000));

        const done = sprintItems.filter((i) => i.status === "done").length;
        const expired = sprintItems.filter((i) => i.status === "expired").length;
        const backlog = sprintItems.filter((i) => i.status === "backlog").length;
        const todo = sprintItems.filter((i) => i.status === "todo").length;
        const inPlanning = sprintItems.filter((i) => i.status === "in_planning").length;
        const ongoing = sprintItems.filter((i) => i.status === "ongoing").length;
        const active = todo + inPlanning + ongoing;

        // Herkent ook de vóór de naamswijziging opgeslagen waarde; zie lib/branding/brand.
        const isRm = isTeamOwner;
        const isClient = (owner: string) => !isRm(owner);

        const clientOpen = sprintItems.filter((i) => isClient(i.owner) && !["done", "expired"].includes(i.status)).length;
        const rmOpen = sprintItems.filter((i) => isRm(i.owner) && !["done", "expired"].includes(i.status)).length;

        // Overdue: has a week number, that week has passed, and not done/expired
        const overdue = sprintItems.filter((i) => i.week_number && i.week_number < currentWeek && !["done", "expired"].includes(i.status)).length;

        const progressPct = total > 0 ? Math.round((done / total) * 100) : 0;
        const pendingHyps = sprintHypotheses.filter((h) => h.status === "pending").length;
        const acceptedHyps = sprintHypotheses.filter((h) => h.status === "accepted").length;

        // Weeks range in the planning
        const weeks = sprintItems.filter((i) => i.week_number).map((i) => i.week_number!);
        const minWeek = weeks.length > 0 ? Math.min(...weeks) : null;
        const maxWeek = weeks.length > 0 ? Math.max(...weeks) : null;

        // Status determination
        let sprintStatus: "on_track" | "at_risk" | "behind" = "on_track";
        if (overdue > 3 || expired > total * 0.4) {
          sprintStatus = "behind";
        } else if (overdue > 0 || clientOpen > 3 || expired > total * 0.2) {
          sprintStatus = "at_risk";
        }

        const statusStyles = {
          on_track: { bg: "bg-emerald-50", border: "border-emerald-200", bar: "bg-emerald-500", badge: "bg-emerald-100 text-emerald-700", label: "Op schema" },
          at_risk: { bg: "bg-amber-50", border: "border-amber-200", bar: "bg-amber-500", badge: "bg-amber-100 text-amber-700", label: "Aandacht nodig" },
          behind: { bg: "bg-red-50", border: "border-red-200", bar: "bg-red-500", badge: "bg-red-100 text-red-700", label: "Achterstand" },
        };
        const ss = statusStyles[sprintStatus];

        return (
          <div className={`rounded-xl border ${ss.border} ${ss.bg} p-5 shadow-sm`}>
            <div className="flex items-center justify-between mb-1">
              <h2 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide">
                Sprintplanning Status
              </h2>
              <span className={`text-micro font-bold uppercase px-2 py-0.5 rounded-full ${ss.badge}`}>
                {ss.label}
              </span>
            </div>
            <p className="text-micro text-muted-foreground mb-4">
              Week {currentWeek} · Gehele planning{minWeek && maxWeek ? ` (week ${minWeek} t/m ${maxWeek})` : ""} · {acceptedHyps} actieve hypotheses
            </p>

            {/* Progress bar - segmented */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs text-brand-gray font-medium">{progressPct}% voltooid</span>
                <span className="text-micro text-muted-foreground">{done} klaar · {active} actief · {expired} verlopen · {backlog} backlog</span>
              </div>
              <div className="w-full h-3 bg-card rounded-full border border-border overflow-hidden flex">
                {done > 0 && <div className="h-full bg-emerald-500" style={{ width: `${(done / total) * 100}%` }} />}
                {ongoing > 0 && <div className="h-full bg-blue-500" style={{ width: `${(ongoing / total) * 100}%` }} />}
                {inPlanning > 0 && <div className="h-full bg-yellow-400" style={{ width: `${(inPlanning / total) * 100}%` }} />}
                {todo > 0 && <div className="h-full bg-blue-200" style={{ width: `${(todo / total) * 100}%` }} />}
                {expired > 0 && <div className="h-full bg-red-300" style={{ width: `${(expired / total) * 100}%` }} />}
                {backlog > 0 && <div className="h-full bg-gray-300" style={{ width: `${(backlog / total) * 100}%` }} />}
              </div>
              <div className="flex gap-3 mt-1.5 text-micro text-muted-foreground">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />Klaar ({done})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" />Bezig ({ongoing})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-yellow-400" />Planning ({inPlanning})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-200" />To Do ({todo})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-300" />Verlopen ({expired})</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-gray-300" />Backlog ({backlog})</span>
              </div>
            </div>

            {/* Stats grid */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              <div className="bg-card rounded-lg border border-gray-100 p-3 text-center">
                <p className="text-lg font-bold text-brand-blue-ink">{active}</p>
                <p className="text-micro text-muted-foreground">Actief</p>
              </div>
              <div className="bg-card rounded-lg border border-gray-100 p-3 text-center">
                <p className={`text-lg font-bold ${clientOpen > 2 ? "text-amber-600" : "text-brand-gray"}`}>{clientOpen}</p>
                <p className="text-micro text-muted-foreground">Open klant</p>
              </div>
              <div className="bg-card rounded-lg border border-gray-100 p-3 text-center">
                <p className="text-lg font-bold text-brand-gray">{rmOpen}</p>
                <p className="text-micro text-muted-foreground">Open {ownerLabel(OWNER_TEAM).toLowerCase()}</p>
              </div>
              <div className="bg-card rounded-lg border border-gray-100 p-3 text-center">
                <p className={`text-lg font-bold ${overdue > 0 ? "text-red-600" : "text-emerald-600"}`}>{overdue}</p>
                <p className="text-micro text-muted-foreground">Over deadline</p>
              </div>
              <div className="bg-card rounded-lg border border-gray-100 p-3 text-center">
                <p className={`text-lg font-bold ${expired > 0 ? "text-red-400" : "text-emerald-600"}`}>{expired}</p>
                <p className="text-micro text-muted-foreground">Verlopen</p>
              </div>
            </div>

            {/* Warnings */}
            {(overdue > 0 || clientOpen > 2 || pendingHyps > 0 || expired > 0) && (
              <div className="space-y-2">
                {expired > 0 && (
                  <div className="flex items-center gap-2 text-xs text-red-500">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span><strong>{expired} taken zijn verlopen</strong> (week voorbij zonder afronding). {expired > total * 0.3 ? "Dit is een significant deel van de planning — er is structurele vertraging." : "Evalueer of deze nog relevant zijn of opnieuw ingepland moeten worden."}</span>
                  </div>
                )}
                {overdue > 0 && (
                  <div className="flex items-center gap-2 text-xs text-red-600">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{overdue} taken zijn over hun geplande week maar nog niet verlopen — direct actie nodig.</span>
                  </div>
                )}
                {clientOpen > 2 && (
                  <div className="flex items-center gap-2 text-xs text-amber-600">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>{clientOpen} taken wachten op de klant. Zonder deze input kan {ownerLabel(OWNER_TEAM)} niet verder met afhankelijke taken.</span>
                  </div>
                )}
                {pendingHyps > 0 && (
                  <div className="flex items-center gap-2 text-xs text-purple-600">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                    <span>{pendingHyps} hypothese{pendingHyps !== 1 ? "s" : ""} wacht{pendingHyps === 1 ? "" : "en"} op goedkeuring in het Inzichten-tab.</span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* ─── 6. Forecast vs Doel ─── */}
      <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide mb-4">
          Prognose vs jaardoel
        </h2>
        <div className="space-y-5">
          {conv.annualTarget > 0 && (
            <ForecastBar
              label={vocab.conversions.charAt(0).toUpperCase() + vocab.conversions.slice(1)}
              realized={conv.ytdRealized}
              target={conv.annualTarget}
              forecast={conv.adjustedAnnual}
              doelNaam={doelNamen.conversions}
            />
          )}
          {rev.annualTarget > 0 && (
            <ForecastBar
              label="Omzet"
              realized={rev.ytdRealized}
              target={rev.annualTarget}
              forecast={rev.adjustedAnnual}
              format="currency"
              doelNaam={doelNamen.revenue}
            />
          )}
          {spend.annualTarget > 0 && (
            <ForecastBar
              label="Advertentiebudget"
              realized={spend.ytdRealized}
              target={spend.annualTarget}
              forecast={spend.adjustedAnnual}
              richting="rond"
              format="currency"
              doelNaam={doelNamen.adSpend}
            />
          )}
        </div>

        {/* Scenario text: dezelfde uitkomst als "Wat betekent dit" hierboven (budgetAdvies). Hier
            stond "Bij een budgetverhoging van 635% is het jaardoel haalbaar" onder "Meer budget is
            niet de oplossing". */}
        {conv.annualTarget > 0 && (() => {
          const advies = budgetAdvies(forecast.budgetRecommendation, zonderConversies, doelGeldt);
          // Bij een kleine achterstand geen advies, wel de verwachting (scenarioVak).
          const vak = scenarioVak(advies, forecast.budgetRecommendation.behindTarget, doelGeldt);
          if (vak === null) return null;
          return (
            <div className="mt-4 p-3 rounded-lg bg-blue-50 border border-blue-100">
              <p className="text-xs text-blue-800 leading-relaxed">
                {advies.soort === "meting" && (
                  <>
                    <strong>Scenario:</strong> hoeveel budget nodig is om het jaardoel
                    van {num(conv.annualTarget)} {vocab.conversions} te halen, is pas te berekenen als de conversiemeting
                    klopt: in {advies.maanden.join(", ")} waren er kosten zonder één conversie.
                  </>
                )}
                {advies.soort === "efficientie" && (
                  <>
                    <strong>Scenario:</strong> extra budget haalt het jaardoel van {num(conv.annualTarget)} {vocab.conversions} niet
                    tegen deze CPA ({fmt(advies.huidigeCpa)}{advies.cpaDoel != null ? `, doel ${fmt(advies.cpaDoel)}` : ""}): eerst de efficiëntie.
                  </>
                )}
                {advies.soort === "budget" && (
                  <>
                    <strong>Scenario:</strong> Bij een budgetverhoging van {Math.round(advies.verhogingPct)}%
                    (naar {fmt(advies.nodigPerMaand)}/maand) is het jaardoel
                    van {num(conv.annualTarget)} {vocab.conversions} naar verwachting haalbaar.
                  </>
                )}
                {vak === "advies" ? " Zonder" : "Zonder"} aanpassing is de verwachting {num(conv.adjustedAnnual)} {vocab.conversions} ({pct(conv.diffPct)} vs doel).
              </p>
            </div>
          );
        })()}
      </div>

      {/* ─── 7. Beslissingen nodig ─── */}
      {decisions.length > 0 && (
        <div className="bg-card rounded-xl border-2 border-amber-200 p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-amber-800 uppercase tracking-wide">
              Beslissingen nodig
            </h2>
          </div>
          <div className="space-y-3">
            {decisions.map((item, i) => (
              <div key={i} className="p-3 rounded-lg bg-amber-50/50 border border-amber-100">
                <div className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="flex items-center gap-2 mb-0.5">
                      <p className="text-sm font-semibold text-brand-gray line-clamp-2" title={item.decision}>{item.decision}</p>
                      <span className={`shrink-0 text-micro font-semibold px-1.5 py-0.5 rounded ${impactColors[item.urgency]}`}>
                        {ernstLabel(item.urgency)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed mb-1">{item.reason}</p>
                    <p className="text-xs text-amber-700">{item.expectedEffect}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── 8. Specialistische verdieping (collapsed) ─── */}
      <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
        <button
          onClick={() => setDetailsExpanded(!detailsExpanded)}
          className="flex items-center justify-between w-full p-5 text-left hover:bg-gray-50 transition-colors"
        >
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-muted-foreground" />
            <span className="text-sm font-medium text-muted-foreground">
              Bekijk specialistische onderbouwing
            </span>
          </div>
          {detailsExpanded ? (
            <ChevronUp className="w-4 h-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          )}
        </button>

        {detailsExpanded && (
          <div className="px-5 pb-5 space-y-4 border-t border-border pt-4">
            {/* Health factors */}
            <div>
              <p className="text-xs font-semibold text-brand-gray mb-2">Health Score Factoren</p>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                {health.factors.map((f) => (
                  <div key={f.name} className="text-center">
                    <p className="text-lg font-bold text-brand-gray">{f.score}/{f.maxScore}</p>
                    <p className="text-micro font-medium text-muted-foreground">{f.name}</p>
                    <p className="text-micro text-muted-foreground">{f.description}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Anomalies */}
            {health.anomalies.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-brand-gray mb-2">Anomalieën ({health.anomalies.length})</p>
                <div className="space-y-1.5">
                  {health.anomalies.map((a, i) => (
                    <div key={i} className="flex items-start gap-2 text-xs">
                      <span className={`shrink-0 text-micro font-semibold px-1 py-0.5 rounded ${
                        a.severity === "critical" ? "bg-red-100 text-red-700" :
                        a.severity === "warning" ? "bg-amber-100 text-amber-700" :
                        "bg-blue-100 text-blue-700"
                      }`}>
                        {ernstLabel(a.severity)}
                      </span>
                      <span className="text-muted-foreground">
                        <strong>{a.title}:</strong> {a.description}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Monthly forecast detail */}
            <div>
              <p className="text-xs font-semibold text-brand-gray mb-2">Maandoverzicht {vocab.conversions.charAt(0).toUpperCase() + vocab.conversions.slice(1)}</p>
              <Tabel>
                <Kop>
                  <KolomKop>Maand</KolomKop>
                  <KolomKop getal>Verwacht</KolomKop>
                  <KolomKop getal>Gerealiseerd</KolomKop>
                  <KolomKop getal>Prognose</KolomKop>
                  <KolomKop getal>Ratio</KolomKop>
                </Kop>
                <Body>
                  {/* Zonder conversiedoel geen verwachting en geen ratio: die zijn dan 0 en 100%. Dezelfde
                      regel als de Maandelijkse uitsplitsing op Prognose (maandRatioZichtbaar, jaarRatio):
                      daar stond december op 94% en hier op "—", en het jaar op -22% tegen 75%. */}
                  {forecast.conversions.points.map((p) => (
                    <Rij key={p.month}>
                      <NaamCel>{p.monthLabel}</NaamCel>
                      <GetalCel zacht>{forecast.conversions.kpi.annualTarget > 0 ? num(p.expected) : "—"}</GetalCel>
                      <GetalCel>{p.realized !== null ? num(p.realized) : "—"}</GetalCel>
                      <GetalCel zacht>{p.forecast !== null ? num(p.forecast) : "—"}</GetalCel>
                      <GetalCel
                        className={
                          !maandRatioZichtbaar(p, forecast.conversions.kpi.annualTarget > 0) ? "text-muted-foreground" :
                          p.monthRatio >= 1 ? "text-green-600 font-medium" :
                          p.monthRatio >= 0.85 ? "text-amber-600 font-medium" : "text-red-600 font-medium"
                        }
                      >
                        {maandRatioZichtbaar(p, forecast.conversions.kpi.annualTarget > 0) ? formatPercent(p.monthRatio, 0) : "—"}
                      </GetalCel>
                    </Rij>
                  ))}
                </Body>
                {/* De ratio in de totaalrij is de jaarprognose tegen het doel (jaarRatio), uit de
                    opgetelde maanden en niet uit een gemiddelde van de maandratio's. */}
                {(() => {
                  const t = forecast.conversions.points.reduce(
                    (a, p) => ({
                      verwacht: a.verwacht + p.expected,
                      gerealiseerd: a.gerealiseerd + (p.realized ?? 0),
                      prognose: a.prognose + (p.forecast ?? 0),
                    }),
                    { verwacht: 0, gerealiseerd: 0, prognose: 0 },
                  );
                  const jr = jaarRatio(forecast.conversions.kpi, forecast.conversions.kpi.adjustedAnnual);
                  return (
                    <TotaalRij>
                      <TotaalCel>Heel jaar</TotaalCel>
                      <TotaalCel getal>{t.verwacht > 0 ? num(t.verwacht) : "—"}</TotaalCel>
                      <TotaalCel getal>{num(t.gerealiseerd)}</TotaalCel>
                      <TotaalCel getal>{num(t.prognose)}</TotaalCel>
                      <TotaalCel getal>{jr === null ? "—" : formatPercent(jr, 0)}</TotaalCel>
                    </TotaalRij>
                  );
                })()}
              </Tabel>
            </div>

            {/* Impression Share summary */}
            {dataState?.impressionShare && dataState.impressionShare.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-brand-gray mb-2">Impression Share per Campagne</p>
                {(() => {
                  const rijen = dataState.impressionShare
                    .filter((is) => is.cost > 0)
                    .sort((a, b) => b.cost - a.cost)
                    .slice(0, 10);
                  const duurste = Math.max(0, ...rijen.map((is) => is.cost));
                  return (
                    <Tabel>
                      <Kop>
                        <KolomKop breed>Campagne</KolomKop>
                        <KolomKop getal>IS</KolomKop>
                        <KolomKop getal>Verloren (budget)</KolomKop>
                        <KolomKop getal>Verloren (positie)</KolomKop>
                        <KolomKop getal bijschrift="aandeel">Kosten</KolomKop>
                      </Kop>
                      <Body>
                        {rijen.map((is) => (
                          <Rij key={is.campaignId}>
                            <NaamCel>{is.campaignName}</NaamCel>
                            <GetalCel zacht>{formatPercent(is.searchImpressionShare, 0)}</GetalCel>
                            {/* Verloren impressieaandeel is geen optelbare grootheid maar een
                                verhouding, dus geen streep — alleen een kleur zodra de drempel
                                gehaald wordt. Op kosten wél: dat is waar het geld heen ging. */}
                            <GetalCel className={is.searchBudgetLostIS > 0.15 ? "text-red-600 font-medium" : "text-muted-foreground"}>
                              {formatPercent(is.searchBudgetLostIS, 0)}
                            </GetalCel>
                            <GetalCel className={is.searchRankLostIS > 0.20 ? "text-amber-600 font-medium" : "text-muted-foreground"}>
                              {formatPercent(is.searchRankLostIS, 0)}
                            </GetalCel>
                            <AandeelCel waarde={fmt(is.cost)} aandeel={duurste > 0 ? is.cost / duurste : 0} />
                          </Rij>
                        ))}
                      </Body>
                    </Tabel>
                  );
                })()}
              </div>
            )}

            {/* Wasteful terms summary */}
            {dataState?.wastefulSearchTerms && dataState.wastefulSearchTerms.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-brand-gray mb-2">
                  Top verspilde zoektermen ({fmt(dataState.wastefulSearchTerms.reduce((s, t) => s + t.cost, 0))} totaal)
                </p>
                <div className="space-y-1">
                  {dataState.wastefulSearchTerms
                    .sort((a, b) => b.cost - a.cost)
                    .slice(0, 8)
                    .map((t, i) => (
                      <div key={i} className="flex justify-between text-xs py-1 border-b border-border/30">
                        <span className="text-muted-foreground truncate max-w-[300px]">{t.searchTerm}</span>
                        <span className="text-red-600 font-medium shrink-0 ml-2">{fmt(t.cost)}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
