"use client";

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { useGrafiekBeweging } from "@/lib/beweging";
import { useState } from "react";
import { useClientHistoricalData, useForecast, useJaardoelBereik } from "@/lib/client-data-provider";
import { budgetAdvies, doelGeldtVoor, oordeelOverTekst, type DoelReeks } from "@/lib/doel/jaardoel";
import { useCountryFilteredData } from "@/lib/use-country-filtered-data";
import { actieveMetrics, computeForecast, ForecastMetric, MONTH_LABELS, nuIndex, type ClientForecast } from "@/lib/forecast";
import type { ClientHistoricalData } from "@/lib/types";
import { useBrandTheme } from "../branding/brand-theme-provider";
import { CHART_CATEGORICAL, CHART_AXIS } from "@/lib/branding/chart-colors";
import { Raster, Tip, Legenda, type LegendaItem } from "./chart-chrome";
import { METRIC_LABELS } from "@/lib/forecast-format";
import { jaardoelTekst } from "@/lib/analysis/standaard-jaardoel";
import { cpaTrendVanForecast } from "@/lib/analysis/trend";
import { Vensterlabel } from "@/components/ui/vensterlabel";

function formatYAxis(metric: ForecastMetric) {
  if (metric === "revenue") {
    return (v: number) =>
      new Intl.NumberFormat("nl-NL", {
        style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 0,
      }).format(v);
  }
  if (metric === "roas" ) return (v: number) => `${v.toFixed(1)}x`;
  if (metric === "cpa") {
    return (v: number) =>
      new Intl.NumberFormat("nl-NL", {
        style: "currency", currency: "EUR", maximumFractionDigits: 0,
      }).format(v);
  }
  return (v: number) => new Intl.NumberFormat("nl-NL", { notation: "compact" }).format(v);
}


type ViewMode = "weekly" | "monthly";
type CoreMetric = "conversions" | "revenue" | "adSpend";

/**
 * De Google-ingang. Gesplitst om dezelfde reden als MetricCards en FairWeeksOverview: "Alle
 * kanalen" krijgt dezelfde grafiek, gevoed uit de blended historie.
 */
export function PerformanceChart({ clientId, countryFilter, metric, onMetricChange }: {
  clientId: string;
  countryFilter?: string | null;
  /** Optioneel: laat een ouder (bv. de klikbare Jaaroverzicht-kaartjes) de metric-keuze delen.
   *  Zonder deze props beheert de grafiek zijn eigen selectie, zoals voorheen. */
  metric?: ForecastMetric;
  onMetricChange?: (metric: ForecastMetric) => void;
}) {
  const fullData = useClientHistoricalData(clientId);
  const clientData = useCountryFilteredData(clientId, countryFilter ?? null) ?? fullData;
  // Uit de provider: eerder rekende dit component de forecast bij elke render opnieuw uit
  // (0,566 ms per keer, twaalf componenten). Nu een keer per klant.
  const gedeeld = useForecast();
  return (
    <PerformanceChartView
      clientData={clientData}
      forecast={gedeeld ?? computeForecast(clientData)}
      metric={metric}
      onMetricChange={onMetricChange}
    />
  );
}

/**
 * Het budgetadvies: alleen als het conversiedoel achterloopt (anders niets).
 *
 * Een eigen component omdat het op twee plekken staat. In de grafiek, zoals altijd; en in de nieuwe
 * weergave als statusregel in de kaart "Pacing & jaaroverzicht", waar de grafiek in een lade zit
 * (bouwplan fase 5): een signaal dat om actie vraagt hoort niet achter een klik. Dezelfde zin op
 * beide plekken, uit dezelfde regels.
 */
export function BudgetAdvies({ forecast, className = "", reeks = "google" }: {
  forecast: ClientForecast;
  className?: string;
  /** Over welke reeks `forecast` gaat; het advies staat alleen waar het jaardoel voor bedoeld is. */
  reeks?: DoelReeks;
}) {
  const bereik = useJaardoelBereik();
  // Het budgetadvies rekent op het conversiedoel. Of dat een schatting is, zegt de herkomst (die op
  // "Alle kanalen" uit de optelling komt); hier stond altijd "het geschatte jaardoel ... er is nog
  // geen doel ingevoerd", ook naast een doel uit Instellingen.
  // Met alleen een omzetdoel: "nog geen conversiedoel ingevoerd" (ander), niet "nog geen doel".
  const conversieDoel = jaardoelTekst(forecast.doelHerkomst?.conversions, { lidwoord: true, lang: true, ander: forecast.doelHerkomst?.revenue });
  // Dezelfde regel als Inzichten, Aanbevelingen en Taken (cpaTrendVanForecast): na een maand met
  // kosten en geen enkele conversie geen budgetgetal. En dezelfde uitkomst als Doelen & voortgang
  // (budgetAdvies): hier stond "Verhoog maandelijks budget met 635%" waar die pagina, uit dezelfde
  // prognose, "meer budget is niet de oplossing" zei.
  const zonderConversies = cpaTrendVanForecast(forecast).zonderConversies;
  const geldt = doelGeldtVoor(bereik, reeks);
  if (!geldt) {
    // Het doel is niet voor deze reeks: geen advies om het te halen, wel waar het oordeel staat.
    if (!forecast.budgetRecommendation.behindTarget) return null;
    return (
      <p className={`px-4 py-2.5 rounded-lg border border-border bg-muted text-meta text-muted-foreground ${className}`}>
        {oordeelOverTekst(bereik, reeks)}
      </p>
    );
  }
  const advies = budgetAdvies(forecast.budgetRecommendation, zonderConversies, true);
  if (advies.soort === "geen") return null;
  const euro = (v: number) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v);
  const doelNaam = `${conversieDoel.naam}${conversieDoel.toelichting ? ` (${conversieDoel.toelichting})` : ""}`;
  return (
        <div className={`px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg ${className}`}>
          <p className="text-sm text-amber-800 font-medium">
            {advies.soort === "meting" && (
              <>
                Budget aanbeveling: hoeveel budget nodig is om {doelNaam} te halen,
                is pas te berekenen als de conversiemeting klopt: in {advies.maanden.join(", ")} waren er kosten zonder één conversie.
              </>
            )}
            {advies.soort === "efficientie" && (
              <>
                Budget aanbeveling: meer budget is niet de oplossing om {conversieDoel.naam} te halen{conversieDoel.toelichting ? ` (${conversieDoel.toelichting})` : ""}. De CPA ({euro(advies.huidigeCpa)})
                ligt boven het doel{advies.cpaDoel != null ? ` (${euro(advies.cpaDoel)})` : ""}: herstel eerst de efficiëntie.
              </>
            )}
            {advies.soort === "budget" && (
              <>
                Budget aanbeveling: Verhoog maandelijks budget met {Math.round(advies.verhogingPct)}% naar {euro(advies.nodigPerMaand)}/maand
                om {doelNaam} te halen.
              </>
            )}
          </p>
          <p className="mt-1 text-meta text-amber-800/80">{oordeelOverTekst(bereik, reeks)}</p>
        </div>
  );
}

export function PerformanceChartView({ clientData, forecast, metric: metricProp, onMetricChange, inLade = false, beginWeergave, reeks = "google" }: {
  clientData: ClientHistoricalData;
  forecast: ClientForecast;
  metric?: ForecastMetric;
  onMetricChange?: (metric: ForecastMetric) => void;
  /**
   * De grafiek staat in de lade "Verloop en prognose" van de kaart Pacing & jaaroverzicht (de
   * nieuwe weergave). Dan zonder eigen kaartrand (anders een kaart in een kaart), zonder het
   * budgetadvies (dat staat al in de kaart zelf, buiten de lade) en standaard per maand: de weken
   * zijn op "Alle kanalen" maandtotalen die gelijk over de weken verdeeld zijn.
   */
  inLade?: boolean;
  /**
   * Waar de keuze "Per week / Per maand" op begint. Los van `inLade`: op het Google-tabblad staat
   * de grafiek ook in de lade, maar zijn de weken echte weekcijfers en opende hij altijd per week.
   * Zonder deze: per maand in de lade, per week daarbuiten.
   */
  beginWeergave?: "weekly" | "monthly";
  /** Over welke reeks de grafiek gaat, voor het budgetadvies (lib/doel/jaardoel.ts). */
  reeks?: DoelReeks;
}) {
  const [internalMetric, setInternalMetric] = useState<ForecastMetric>("conversions");
  const metric = metricProp ?? internalMetric;
  const setMetric = onMetricChange ?? setInternalMetric;
  const beweging = useGrafiekBeweging();
  const [viewMode, setViewMode] = useState<ViewMode>(beginWeergave ?? (inLade ? "monthly" : "weekly"));
  const [showYoY, setShowYoY] = useState(false);
  const { theme } = useBrandTheme();

  const result = forecast[metric];

  // Previous year data for YoY overlay
  const prevYearKey = clientData.currentYear - 1;
  const prevYearMonthly = clientData.historicalYears[prevYearKey] ?? [];

  function getPrevYearValue(monthIdx: number): number | null {
    const record = prevYearMonthly[monthIdx];
    if (!record || !record) return null;

    if (metric === "conversions") return record.conversions;
    if (metric === "revenue") return record.revenue;
    if (metric === "cpa") return record.conversions > 0 ? record.adSpend / record.conversions : null;
    if (metric === "roas") return record.adSpend > 0 ? record.revenue / record.adSpend : null;
    return null;
  }

  // Zonder doel (niets ingevoerd en geen schatting) is er geen verwachting: die volgt het doel. Dan
  // geen lijn "Verwacht" op nul en geen legenda ervoor.
  const metDoel = result.kpi.annualTarget > 0;

  // Weekly data
  const weeklyData = result.weeklyPoints.map((wp, i) => {
    const monthIdx = wp.month - 1;
    // Distribute prev year monthly value across weeks
    const prevMonthVal = showYoY ? getPrevYearValue(monthIdx) : null;
    const weeksInMonth = result.weeklyPoints.filter((w) => w.month === wp.month).length;
    const prevWeekVal = prevMonthVal !== null ? prevMonthVal / weeksInMonth : null;

    return {
      label: wp.label,
      verwacht: metDoel ? wp.expected : null,
      gerealiseerd: wp.realized,
      prognose: wp.forecast,
      vorigJaar: prevWeekVal,
    };
  });

  // Monthly data
  const monthlyData = result.points.map((pt, i) => ({
    label: pt.monthLabel,
    verwacht: metDoel ? pt.expected : null,
    gerealiseerd: pt.realized,
    prognose: pt.forecast,
    vorigJaar: showYoY ? getPrevYearValue(i) : null,
  }));

  const data = viewMode === "weekly" ? weeklyData : monthlyData;
  const yFormatter = formatYAxis(metric);
  // Uit de conversiereeks (nuIndex): een CPA zonder conversies is null, en dan schoof de lijn terug.
  const lastRealizedIdx = nuIndex(forecast, viewMode === "weekly" ? "week" : "maand");

  const legendaItems: LegendaItem[] = [
    { label: "Gerealiseerd", kleur: theme.primary },
    { label: "Prognose", kleur: theme.primary },
    ...(metDoel ? [{ label: "Verwacht", kleur: CHART_AXIS }] : []),
    ...(showYoY ? [{ label: "Vorig jaar", kleur: CHART_CATEGORICAL[6] }] : []),
  ];

  return (
    <div className={inLade ? "p-5" : "bg-card rounded-xl border border-border p-5 shadow-sm"}>
      {/* flex-wrap: op smalle schermen (telefoon) paste deze rij -- titel + weergavekiezer +
          "Vorig jaar" + vier metric-knoppen -- niet naast elkaar en duwde de hele pagina breder in
          plaats van zelf om te breken. Genoeg knoppen op één rij om nooit in te krimpen. */}
      <div className="flex flex-wrap items-center justify-between gap-y-2 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-sm font-semibold text-brand-blue-ink uppercase tracking-wide">
            Performance {new Date().getFullYear()}
          </h3>
          <Vensterlabel soort="jaar" jaar={clientData.currentYear} />
          <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5">
            <button
              onClick={() => setViewMode("weekly")}
              className={`px-2.5 py-1 text-meta font-medium rounded-md transition-colors ${
                viewMode === "weekly" ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground"
              }`}
            >
              Per week
            </button>
            <button
              onClick={() => setViewMode("monthly")}
              className={`px-2.5 py-1 text-meta font-medium rounded-md transition-colors ${
                viewMode === "monthly" ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground"
              }`}
            >
              Per maand
            </button>
          </div>
          <button
            onClick={() => setShowYoY(!showYoY)}
            className={`px-2.5 py-1 text-meta font-medium rounded-md border transition-colors ${
              showYoY
                ? "bg-purple-50 border-purple-200 text-purple-700"
                : "bg-gray-50 border-border text-muted-foreground hover:text-brand-gray"
            }`}
          >
            {showYoY ? "✓ " : ""}Vorig jaar
          </button>
        </div>
        <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5">
          {/* Feedback #27: alleen de KPI's tonen die deze klant een doel heeft gegeven (client-
              settings.tsx's "activeer deze KPI"), niet altijd alle vier. */}
          {actieveMetrics(forecast).map((m) => (
            <button
              key={m}
              onClick={() => setMetric(m)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                metric === m
                  ? "bg-brand-blue text-white"
                  : "text-muted-foreground hover:text-brand-blue-ink"
              }`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      {/* Het budgetadvies, alleen bij de conversies; in de lade staat het al in de kaart erboven. */}
      {!inLade && metric === "conversions" && <BudgetAdvies forecast={forecast} reeks={reeks} className="mb-4" />}

      {/* De legenda boven de plot; recharts zette hem onderaan als rij blokjes. Hier is hij ook
          verplicht: het palet haalt de kleurenblind-checks maar niet overal 3:1 tegen wit, en dan
          mag kleur niet de enige drager van identiteit zijn. */}
      <Legenda items={legendaItems} className="mb-3" />

      <ResponsiveContainer width="100%" height={320}>
        <LineChart data={data}>
          <Raster />
          <XAxis
            dataKey="label"
            tick={{ fontSize: viewMode === "weekly" ? 9 : 11, fill: CHART_AXIS }}
            tickLine={false}
            axisLine={false}
            tickMargin={10}
            interval={viewMode === "weekly" ? 3 : 0}
          />
          <YAxis
            tickFormatter={yFormatter}
            tick={{ fontSize: 11, fill: CHART_AXIS }}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            width={65}
          />
          <Tip formatter={yFormatter} />

          {lastRealizedIdx >= 0 && lastRealizedIdx < data.length - 1 && (
            <ReferenceLine
              x={data[lastRealizedIdx].label}
              stroke="#64748b"
              strokeDasharray="4 4"
              label={{ value: "Nu", position: "top", fontSize: 10, fill: "#64748b" }}
            />
          )}

          {/* Vorig jaar — een aparte categorische tint (violet), op de achtergrond. */}
          {showYoY && (
            <Line
              {...beweging}
              type="monotone"
              dataKey="vorigJaar"
              stroke={CHART_CATEGORICAL[6]}
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={viewMode === "monthly" ? { r: 2, fill: CHART_CATEGORICAL[6] } : false}
              name="Vorig jaar"
              opacity={0.6}
              connectNulls
            />
          )}

          {/* Verwacht = de doel-/referentielijn: neutraal, niet met het merk concurreren. */}
          {metDoel && (
          <Line
            {...beweging}
            type="monotone"
            dataKey="verwacht"
            stroke={CHART_AXIS}
            strokeWidth={1.5}
            strokeDasharray="5 4"
            dot={viewMode === "monthly" ? { r: 3 } : false}
            name="Verwacht"
            opacity={0.7}
            connectNulls
          />
          )}
          {/* Gerealiseerd + prognose = dezelfde reeks (echt → geprojecteerd): de merkkleur, solide vs streep. */}
          <Line
            {...beweging}
            type="monotone"
            dataKey="gerealiseerd"
            stroke={theme.primary}
            strokeWidth={2.5}
            dot={viewMode === "monthly" ? { r: 4 } : { r: 2 }}
            name="Gerealiseerd"
            connectNulls
          />
          <Line
            {...beweging}
            type="monotone"
            dataKey="prognose"
            stroke={theme.primary}
            strokeWidth={2}
            strokeDasharray="6 3"
            dot={viewMode === "monthly" ? { r: 3 } : false}
            name="Prognose"
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
