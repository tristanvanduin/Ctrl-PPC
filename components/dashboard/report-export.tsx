"use client";

import { useState } from "react";
import { FileText, Copy, Check, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useClientHistoricalData, useForecast } from "@/lib/client-data-provider";
import { computeForecast, geenDoelVoor, jaarprognoseVerhouding, MONTH_LABELS, ytdGerealiseerd, type ClientForecast, type ForecastPoint } from "@/lib/forecast";
import { getClientSettings } from "@/lib/client-settings";
import { useKlanten } from "@/lib/clients";
import { fixMojibake } from "@/lib/analysis/sanitize";
import { formatRoas, zonderData } from "@/lib/forecast-format";
import { BRAND_NAME } from "@/lib/branding/brand";
import { geenDoelZin, jaardoelTekst, nogGeenDoelIngevoerd } from "@/lib/analysis/standaard-jaardoel";
import { budgetGeschat, GESCHAT_BUDGET_TOELICHTING } from "@/lib/pacing/budget-status";
import type { GeenDoelReden } from "@/lib/types";

/** De redenen waarom er geen doel is, elk één keer (conversies en budget delen meestal dezelfde). */
function geenDoelRedenen(forecast: ClientForecast): GeenDoelReden[] {
  const uit: GeenDoelReden[] = [];
  for (const m of ["conversions", "revenue", "adSpend"] as const) {
    const r = geenDoelVoor(forecast, m);
    if (r && !uit.some((u) => u.soort === r.soort)) uit.push(r);
  }
  return uit;
}

function fmt(v: number): string {
  return new Intl.NumberFormat("nl-NL", {
    style: "currency", currency: "EUR",
    minimumFractionDigits: 0, maximumFractionDigits: 0,
  }).format(v);
}

function num(v: number): string {
  return new Intl.NumberFormat("nl-NL").format(Math.round(v));
}

function pct(v: number): string {
  return `${v > 0 ? "+" : ""}${Math.round(v)}%`;
}

/**
 * Eén regel van het maandoverzicht in het rapport.
 *
 * Een maand zonder realisatie en zonder prognose (vóór de start, of een gat) heet "Geen data" en
 * krijgt geen ratio. Hij stond er als "- | Prognose | 130%": de projectiefactor als ratio van een
 * maand waarin niets gemeten en niets voorspeld is, in een rapport dat naar de klant gaat.
 */
export function maandRegel(pt: ForecastPoint): string {
  const geenData = zonderData(pt);
  const value = pt.realized !== null ? num(pt.realized) : pt.forecast !== null ? `*${num(pt.forecast)}*` : "-";
  const label = geenData ? "Geen data" : pt.realized !== null ? "Gerealiseerd" : "Prognose";
  // Zonder verwachting (geen doel) ook geen ratio: monthRatio staat dan op 1, wat als 100% las.
  const ratio = geenData || !(pt.expected > 0) ? "-" : `${(pt.monthRatio * 100).toFixed(0)}%`;
  return `| ${pt.monthLabel} | ${pt.expected > 0 ? num(pt.expected) : "-"} | ${value} | ${label} | ${ratio} |`;
}

export function ReportExport({ clientId }: { clientId: string }) {
  const [copied, setCopied] = useState(false);
  const data = useClientHistoricalData(clientId);
  // Uit de provider: eerder rekende dit component de forecast bij elke render opnieuw uit
  // (0,566 ms per keer, twaalf componenten). Nu een keer per klant.
  const gedeeld = useForecast();
  const forecast = gedeeld ?? computeForecast(data);
  const settings = getClientSettings(clientId);
  const { klanten } = useKlanten();
  const clientName = klanten.find((c) => c.id === clientId)?.name ?? clientId;

  const conv = forecast.conversions.kpi;
  const rev = forecast.revenue.kpi;
  const roas = forecast.roas.kpi;
  const cpa = forecast.cpa.kpi;
  // De YTD-verhouding uit ytdGerealiseerd: zonder noemer geen waarde. kpi.ytdRealized is daar 0, en
  // dan schreef het rapport "CPA € 0" en "€ 0 gemiddeld YTD" naar de klant na kosten zonder conversie.
  const roasYtd = ytdGerealiseerd(forecast, "roas");
  const cpaYtd = ytdGerealiseerd(forecast, "cpa");
  const roasPrognose = jaarprognoseVerhouding(forecast, "roas");
  const cpaPrognose = jaarprognoseVerhouding(forecast, "cpa");
  const budget = forecast.budgetRecommendation;
  const realizedMonths = forecast.conversions.points.filter((p) => p.realized !== null);
  const lastMonth = realizedMonths[realizedMonths.length - 1];

  const now = new Date();
  const dateStr = now.toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

  function generateReport(): string {
    const lines: string[] = [];

    lines.push(`# ${clientName} — Performance Rapport`);
    lines.push(`Datum: ${dateStr}`);
    lines.push(`Periode: Januari - ${lastMonth?.monthLabel ?? "?"} ${now.getFullYear()}`);
    lines.push("");

    // KPI overview
    lines.push("## KPI Overzicht");
    lines.push("");
    lines.push("| KPI | YTD Gerealiseerd | Jaardoel | Jaarprognose | Verschil |");
    lines.push("|-----|-----------------|----------|-------------|----------|");
    // Zonder doel (niets ingevoerd en geen schatting, zie geschatJaardoel) een streep in de kolommen
    // jaardoel en verschil: een "0" of "+0%" leest als een doel dat gehaald is.
    const doelOf = (doel: number, opmaak: (v: number) => string) => (doel > 0 ? opmaak(doel) : "-");
    const verschilOf = (doel: number, diff: number) => (doel > 0 ? pct(diff) : "-");
    lines.push(`| Conversies | ${num(conv.ytdRealized)} | ${doelOf(conv.annualTarget, num)} | ${num(conv.adjustedAnnual)} | ${verschilOf(conv.annualTarget, conv.diffPct)} |`);
    lines.push(`| Omzet | ${fmt(rev.ytdRealized)} | ${doelOf(rev.annualTarget, fmt)} | ${fmt(rev.adjustedAnnual)} | ${verschilOf(rev.annualTarget, rev.diffPct)} |`);
    // Zonder noemer geen jaarprognose en geen verschil (jaarprognoseVerhouding), zoals de YTD-kolom.
    lines.push(`| ROAS | ${roasYtd === null ? "-" : formatRoas(roasYtd)} | ${doelOf(roas.annualTarget, formatRoas)} | ${roasPrognose === null ? "-" : formatRoas(roasPrognose)} | ${roasPrognose === null ? "-" : verschilOf(roas.annualTarget, roas.diffPct)} |`);
    lines.push(`| CPA | ${cpaYtd === null ? "-" : fmt(cpaYtd)} | ${doelOf(cpa.annualTarget, fmt)} | ${cpaPrognose === null ? "-" : fmt(cpaPrognose)} | ${cpaPrognose === null ? "-" : verschilOf(cpa.annualTarget, cpa.diffPct)} |`);
    lines.push("");
    // Waarom er geen doel staat, één keer: vorig jaar niet volledig gemeten, of de omzetmeting.
    for (const reden of geenDoelRedenen(forecast)) lines.push(`_${geenDoelZin(reden)}_`);
    if (geenDoelRedenen(forecast).length > 0) lines.push("");

    // Monthly breakdown
    lines.push("## Maandoverzicht (Conversies)");
    lines.push("");
    lines.push("| Maand | Verwacht | Gerealiseerd | Prognose | Ratio |");
    lines.push("|-------|---------|-------------|---------|-------|");
    for (const pt of forecast.conversions.points) lines.push(maandRegel(pt));
    lines.push("");

    // Performance factor
    lines.push("## Analyse");
    lines.push("");
    // Alleen met een conversiedoel: zonder doel is de factor per constructie 100%, en dat leest als
    // "precies op doel".
    if (conv.annualTarget > 0) lines.push(`- **Performance factor**: ${(conv.projectionFactor * 100).toFixed(1)}% (gewogen gemiddelde van gerealiseerde maanden)`);
    lines.push(forecast.adSpend.kpi.annualTarget > 0
      ? `- **Spend YTD**: ${fmt(forecast.adSpend.kpi.ytdRealized)} van ${fmt(forecast.adSpend.kpi.annualTarget)}${budgetGeschat(forecast.doelHerkomst?.adSpend) ? ` (geschat budget, ${GESCHAT_BUDGET_TOELICHTING})` : ""} (${pct(forecast.adSpend.kpi.diffPct)})`
      : `- **Spend YTD**: ${fmt(forecast.adSpend.kpi.ytdRealized)} (geen budgetdoel)`);
    lines.push(cpaYtd === null ? "- **CPA trend**: geen conversies YTD, dus geen CPA" : `- **CPA trend**: ${fmt(cpaYtd)} gemiddeld YTD`);
    lines.push("");

    // Budget recommendation
    if (budget.behindTarget) {
      lines.push("## Budget Aanbeveling");
      lines.push("");
      // Het budgetadvies rekent op het conversiedoel. De nadruk op GESCHATTE hoort alleen bij de
      // schatting; hier stond hij altijd, ook naast een doel uit Instellingen, in een rapport dat
      // naar de klant gaat.
      const doel = jaardoelTekst(forecast.doelHerkomst?.conversions);
      lines.push(doel.ingevoerd
        ? `Het jaardoel${doel.toelichting ? ` (${doel.toelichting})` : ""} wordt op basis van de huidige trend niet gehaald. Om het te bereiken:`
        // Met alleen een omzetdoel in Instellingen: "nog geen conversiedoel", niet "nog geen doel".
        : `Het GESCHATTE jaardoel (vorig jaar +10%, automatisch afgeleid \u2014 ${nogGeenDoelIngevoerd("conversions", forecast.doelHerkomst?.revenue)}) wordt op basis van de huidige trend niet gehaald. Om dat niveau te bereiken:`);
      lines.push("");
      lines.push(`- **Conversie gap**: ${num(budget.conversionGap)} conversies tekort`);
      // Zonder conversies YTD is dit het CPA-doel, geen gemeten CPA: twee regels hierboven staat
      // dan "geen conversies YTD, dus geen CPA".
      lines.push(budget.cpaUitDoel
        ? `- **Gerekend met het CPA-doel** (nog geen conversies YTD): ${fmt(budget.currentCpa)}`
        : `- **Huidige CPA**: ${fmt(budget.currentCpa)}`);
      lines.push(`- **Extra budget nodig**: ${fmt(budget.extraSpendNeeded)}`);
      lines.push(`- **Benodigd maandbudget**: ${fmt(budget.requiredMonthlySpend)}/maand (huidig: ${fmt(budget.currentMonthlySpend)}/maand)`);
      if (budget.spendIncreasePct > 0) {
        lines.push(`- **Budget verhoging**: +${Math.round(budget.spendIncreasePct)}%`);
      }
      lines.push("");
    }

    // Top insights
    lines.push("## Status");
    lines.push("");
    if (conv.diffPct < -10) {
      lines.push(`⚠️ Performance ligt ${pct(conv.diffPct)} onder target voor conversies.`);
    } else if (conv.diffPct > 10) {
      lines.push(`✅ Performance ligt ${pct(conv.diffPct)} boven target.`);
    } else {
      lines.push(`✅ Performance ligt binnen bereik van het doel.`);
    }
    lines.push("");

    lines.push("---");
    lines.push(`*Gegenereerd door ${BRAND_NAME} op ${dateStr}*`);

    return lines.join("\n");
  }

  function handleCopy() {
    const report = fixMojibake(generateReport());
    navigator.clipboard.writeText(report);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleDownload() {
    const report = fixMojibake(generateReport());
    const blob = new Blob([report], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${clientName.replace(/\s+/g, "-").toLowerCase()}-rapport-${now.toISOString().split("T")[0]}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <FileText className="w-5 h-5 text-brand-blue-ink" />
          <h3 className="text-base font-semibold text-brand-blue-ink">Klantrapport</h3>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleCopy} className="gap-1.5 text-xs">
            {copied ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "Gekopieerd!" : "Kopieer"}
          </Button>
          <Button size="sm" onClick={handleDownload} className="gap-1.5 text-xs bg-brand-blue hover:bg-brand-blue-light text-white">
            <Download className="w-3.5 h-3.5" />
            Download .md
          </Button>
        </div>
      </div>

      {/* Preview */}
      <div className="bg-gray-50 rounded-lg p-4 max-h-[400px] overflow-y-auto">
        <pre className="text-xs text-brand-gray whitespace-pre-wrap font-mono leading-relaxed">
          {generateReport()}
        </pre>
      </div>
    </div>
  );
}
