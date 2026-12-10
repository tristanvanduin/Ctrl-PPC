"use client";

import { useState, type ReactNode } from "react";
import { useGrafiekBeweging } from "@/lib/beweging";
import {
  LineChart, Line, XAxis, YAxis, ResponsiveContainer, ReferenceLine,
} from "recharts";
import { Target, DollarSign, BarChart3, Wallet } from "lucide-react";
import { actieveMetrics, geenDoelVoor, nuIndex, ytdGerealiseerd, jaarprognoseVerhouding, type ClientForecast, type ForecastMetric } from "@/lib/forecast";
import { formatCurrency, formatDeltaPercent, formatNumber, formatRoas, formatterFor, isLowerBetter, isOptelbaar, METRIC_LABELS } from "@/lib/forecast-format";
import { useBrandTheme } from "../branding/brand-theme-provider";
import { CHART_CATEGORICAL, CHART_AXIS } from "@/lib/branding/chart-colors";
import { Raster, Tip, Legenda, type LegendaItem } from "./chart-chrome";
import { Kerncijfer } from "@/components/ui/kerncijfer";
import { useKanaalData } from "./channel-data-provider";
import { KlikbareKaart } from "@/components/ui/klikbare-kaart";
import { Laadvlak } from "@/components/ui/laadvlak";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { geenDoelZin } from "@/lib/analysis/standaard-jaardoel";

// Meta/LinkedIn-equivalent van Google's "Jaaroverzicht 2026" (23 augustus 2026). computeForecast()
// (lib/forecast.ts) is zelf al kanaalneutraal; wat voor deze kanalen anders is, is de databron (de
// eigen dagtabel van het kanaal over de volledige historie, in plaats van Google's
// /api/google-ads/client-data) en het jaardoel (client_targets, kanaal-gescoopt -- zie
// channel-forecast-data.ts voor de volledige toelichting). Dit bestand haalt daar zelf niets van
// op: de prognose komt kant en klaar uit ChannelDataProvider (useKanaalData). De ophaalcode en
// haar imports stonden hier nog, ongebruikt, en lazen als een tweede databron.
//
// Geen eigen jaardoel-invoerscherm in deze ronde (net als Google trouwens ook geen apart scherm
// heeft voor client_targets): zonder ingesteld doel valt de forecast terug op vorig jaar plus
// groei (jaardoelMetSchatting), dezelfde regel als de Google-route: alleen op een volledig gemeten vorig
// jaar, anders geen doel (geschatJaardoel in lib/analysis/standaard-jaardoel.ts).

function formatYAxis(metric: ForecastMetric) {
  if (metric === "revenue") return (v: number) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", notation: "compact", maximumFractionDigits: 0 }).format(v);
  if (metric === "roas") return (v: number) => `${v.toFixed(1)}x`;
  if (metric === "cpa") return (v: number) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v);
  return (v: number) => new Intl.NumberFormat("nl-NL", { notation: "compact" }).format(v);
}

// De fetch stond hier (een eigen hook) en is verhuisd naar channel-data-provider.tsx: hij werd
// door twee secties op dezelfde pagina aangeroepen -- deze en de beurs-sectie -- en haalde dan twee
// keer de volledige historie op. Zie die provider voor de gemeten aanleiding.

function KpiTegel({ metric, forecast, geselecteerd, onKies }: {
  metric: ForecastMetric;
  forecast: ClientForecast;
  geselecteerd?: boolean;
  onKies?: (m: ForecastMetric) => void;
}) {
  const ICON: Record<ForecastMetric, ReactNode> = {
    conversions: <Target className="w-4 h-4 text-brand-blue-ink" />,
    revenue: <DollarSign className="w-4 h-4 text-brand-blue-ink" />,
    roas: <BarChart3 className="w-4 h-4 text-brand-blue-ink" />,
    cpa: <Wallet className="w-4 h-4 text-brand-blue-ink" />,
  };
  const kpi = forecast[metric].kpi;
  const ytd = ytdGerealiseerd(forecast, metric);
  // De tegenhanger voor de jaarprognose: een CPA zonder één verwachte conversie is geen € 0.
  const prognose = jaarprognoseVerhouding(forecast, metric);
  const format = formatterFor(metric);
  // isLowerBetter, net als elke andere metric-consument: zonder deze check kleurde een
  // sléchtere CPA (diffPct >= 0) groen — precies de "gemiste plek kleurt rood groen" waar
  // lib/forecast-format.ts voor waarschuwt (sloop-audit 1 sep 2026).
  const isPositive = isLowerBetter(metric) ? kpi.diffPct <= 0 : kpi.diffPct >= 0;
  // De voortgangsbalk "X% van het jaardoel gerealiseerd" is voor een verhoudingsmetric
  // (CPA, ROAS) betekenisloos: je realiseert geen 60% van een doel-CPA. Verberg hem daar.
  const toonVoortgang = isOptelbaar(metric);
  const realizedPct = kpi.annualTarget > 0 ? (kpi.ytdRealized / kpi.annualTarget) * 100 : 0;

  return (
    // Klikbaar, net als Google's jaaroverzicht-kaartjes: een klik zet de grafiek eronder op deze
    // metric. Dezelfde schil (components/ui/klikbare-kaart.tsx), zodat rol, tabvolgorde en
    // toetsbediening op beide tabbladen hetzelfde zijn.
    <KlikbareKaart waarde={metric} geselecteerd={geselecteerd} onKies={onKies}>
      <div className="flex items-center gap-2.5 mb-4">
        <div className="w-8 h-8 rounded-lg bg-brand-blue/10 flex items-center justify-center">{ICON[metric]}</div>
        <h3 className="text-title font-semibold text-brand-blue-ink">{METRIC_LABELS[metric]}</h3>
      </div>
      <div className="mb-4">
        {/* ytdGerealiseerd: een CPA zonder één conversie is geen € 0. */}
        <Kerncijfer label="Gerealiseerd YTD" waarde={ytd === null ? "—" : format(ytd)} />
      </div>
      <div className="space-y-2 mb-4">
        <div className="flex justify-between items-center">
          {/* Zonder doel "—": hier stond "Jaardoel (geen ingesteld — historisch totaal)" met € 0 erachter,
              terwijl er geen historisch totaal als doel gold (computeForecast rekent dan zonder doel). */}
          <span className="text-xs text-muted-foreground">Jaardoel</span>
          <span className="text-xs font-semibold text-brand-gray">{kpi.annualTarget > 0 ? format(kpi.annualTarget) : "—"}</span>
        </div>
        <div className="flex justify-between items-center">
          <span className="text-xs text-muted-foreground">Jaarprognose</span>
          <span className="text-xs font-semibold text-brand-blue-ink">{prognose === null ? "—" : format(prognose)}</span>
        </div>
      </div>
      {geenDoelVoor(forecast, metric)?.soort === "omzetmeting" && (
        <p className="text-micro text-amber-700" data-meetwaarschuwing>Omzetmeting onbetrouwbaar: geen doel.</p>
      )}
      {kpi.annualTarget > 0 && (
        <div>
          <div className="flex justify-between text-micro mb-1.5">
            <span className="text-muted-foreground">{toonVoortgang ? `${Math.round(realizedPct)}% gerealiseerd` : "t.o.v. doel"}</span>
            {/* Zonder prognose geen verschil: diffPct staat dan op -100%, en dat kleurde bij CPA groen. */}
            <span className={`font-bold ${prognose === null ? "text-muted-foreground" : isPositive ? "text-green-600" : "text-red-500"}`}>{prognose === null ? "—" : formatDeltaPercent(kpi.diffPct)}</span>
          </div>
          {toonVoortgang && (
            <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${isPositive ? "bg-gradient-to-r from-green-400 to-green-500" : "bg-gradient-to-r from-red-400 to-red-500"}`}
                style={{ width: `${Math.min(realizedPct, 100)}%` }}
              />
            </div>
          )}
        </div>
      )}
    </KlikbareKaart>
  );
}

function ForecastChart({ forecast, metric, onMetricChange }: { forecast: ClientForecast; metric: ForecastMetric; onMetricChange: (m: ForecastMetric) => void }) {
  const { theme } = useBrandTheme();
  const beweging = useGrafiekBeweging();
  const result = forecast[metric];
  // Zonder doel is er geen verwachting (die volgt het doel): dan geen lijn "Verwacht" op nul.
  const metDoel = result.kpi.annualTarget > 0;
  const data = result.points.map((pt) => ({ label: pt.monthLabel, verwacht: metDoel ? pt.expected : null, gerealiseerd: pt.realized, prognose: pt.forecast }));
  const yFormatter = formatYAxis(metric);
  // Uit de conversiereeks (nuIndex): een CPA zonder conversies is null, en dan schoof de lijn terug.
  const lastRealizedIdx = nuIndex(forecast, "maand");

  const legendaItems: LegendaItem[] = [
    { label: "Gerealiseerd", kleur: theme.primary },
    { label: "Prognose", kleur: theme.primary },
    ...(metDoel ? [{ label: "Verwacht", kleur: CHART_AXIS }] : []),
  ];

  return (
    <div className="bg-card rounded-xl border border-border p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-brand-blue-ink uppercase tracking-wide">
          Prognose per maand
          <Vensterlabel soort="jaar" />
        </h3>
        <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5">
          {actieveMetrics(forecast).map((m) => (
            <button
              key={m}
              onClick={() => onMetricChange(m)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${metric === m ? "bg-brand-blue text-white" : "text-muted-foreground hover:text-brand-blue-ink"}`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>
      </div>
      <Legenda items={legendaItems} className="mb-3" />
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={data}>
          <Raster />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: CHART_AXIS }} tickLine={false} axisLine={false} tickMargin={10} />
          <YAxis tickFormatter={yFormatter} tick={{ fontSize: 11, fill: CHART_AXIS }} tickLine={false} axisLine={false} tickMargin={8} width={65} />
          <Tip formatter={yFormatter} />
          {lastRealizedIdx >= 0 && lastRealizedIdx < data.length - 1 && (
            <ReferenceLine x={data[lastRealizedIdx].label} stroke="#64748b" strokeDasharray="4 4" label={{ value: "Nu", position: "top", fontSize: 10, fill: "#64748b" }} />
          )}
          {metDoel && <Line {...beweging} type="monotone" dataKey="verwacht" stroke={CHART_AXIS} strokeWidth={1.5} strokeDasharray="5 4" dot={{ r: 3 }} name="Verwacht" opacity={0.7} connectNulls />}
          <Line {...beweging} type="monotone" dataKey="gerealiseerd" stroke={theme.primary} strokeWidth={2.5} dot={{ r: 4 }} name="Gerealiseerd" connectNulls />
          <Line {...beweging} type="monotone" dataKey="prognose" stroke={theme.primary} strokeWidth={2} strokeDasharray="6 3" dot={{ r: 3 }} name="Prognose" connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ChannelForecastOverview() {
  const { forecast: gebouwd } = useKanaalData();
  const [metric, setMetric] = useState<ForecastMetric>("conversions");

  if (gebouwd === null) return <Laadvlak vorm="grafiek" hoogte={280} titel="Jaaroverzicht" />;
  if (gebouwd === "leeg") return null; // geen dagcijfers gesynced: niets te tonen
  const forecast = gebouwd.forecast;

  const actief = actieveMetrics(forecast);
  const zichtbareMetric = actief.includes(metric) ? metric : actief[0];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {actief.map((m) => (
          <KpiTegel
            key={m}
            metric={m}
            forecast={forecast}
            geselecteerd={zichtbareMetric === m}
            onKies={setMetric}
          />
        ))}
      </div>
      {geenDoelVoor(forecast, "conversions")?.soort === "vorig-jaar-onvolledig" && (
        <p className="text-micro text-muted-foreground" data-geen-jaardoel>{geenDoelZin(geenDoelVoor(forecast, "conversions")!)}</p>
      )}
      <ForecastChart forecast={forecast} metric={zichtbareMetric} onMetricChange={setMetric} />
    </div>
  );
}
