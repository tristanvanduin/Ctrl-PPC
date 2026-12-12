"use client";

import { useMemo, useState } from "react";
import { BarChart, Bar, XAxis, ResponsiveContainer, Cell } from "recharts";
import { useGrafiekBeweging } from "@/lib/beweging";
import { useClientHistoricalData, useForecast } from "@/lib/client-data-provider";
import { useCountryFilteredData } from "@/lib/use-country-filtered-data";
import { computeForecast } from "@/lib/forecast";
import { usePeriod } from "@/lib/period/period-context";
import { slicePeriod } from "@/lib/period/apply-period";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { useBrandTheme } from "../branding/brand-theme-provider";
import { CHART_AXIS } from "@/lib/branding/chart-colors";
import { Tip, AsY, Raster, asSchaal, kortEuro, kortGetal, maandLabel } from "./chart-chrome";
import { MaandMetriekenPopover } from "./maand-metrieken-popover";
import { GEEN_OMZET_IN_PERIODE, omzetVerloop } from "@/lib/indeling/omzet-beeld";

// Compacte staafdiagram voor de opener (17.34): de eigenaar vond de volledige PerformanceChart
// hier "veeeel te groot" -- die heeft vier metric-knoppen, een week/maand/jaar-omschakelaar, een
// vorig-jaar-toggle en een budgetadvies-banner, samen ruim 500px. Die blijft ongewijzigd staan bij
// "Jaaroverzicht 2026" voor wie de details wil; dit hier is alleen de laatste zes maanden
// conversies, geen bediening, een vaste hoogte (GRAFIEK_HOOGTE) -- past onder de kaart zonder de
// linkerkolom (pacing + donut + ranglijst) een enorm gat te laten trekken.
//
// VAST, NIET MEEGROEIEND (10 december 2026). Tot dan kon de kaart de hoogte van zijn rastercel
// opvullen (`groeit`: `h-full` en een `flex-1` grafiekvlak). Naast de verdeling per campagnetype,
// met twee ringen van 180 px onder elkaar, werd hij zo hoog als een laptopscherm, en de rij vulde
// het hele scherm ("ik vind de elementen nog steeds te groot"). Een staafreeks van zes tot twaalf
// maanden wordt van meer dan ~200 px niet beter leesbaar, alleen groter.
//
// Zelfde rekenkern als PerformanceChart (useForecast/computeForecast): geen tweede
// forecast-implementatie, alleen een kortere, kalere weergave van dezelfde maandpunten.
//
// VOLGT DE GEKOZEN PERIODE (bouwplan fase 2), om dezelfde reden als de CPA-lijn ernaast
// (monthly-trend-line.tsx): "laatste 6 maanden" stond boven de laatste zes punten van de prognose
// van het lopende jaar, met de komende maanden erbij als lichtere staven. De staven zijn nu de
// gemeten maanden van de gekozen periode, uit dezelfde maandreeks als de band: opgeteld geven ze
// het conversietotaal van de band. De prognose per maand staat in het jaaroverzicht en in het
// paneel achter een staaf.
/** De hoogte van het grafiekvlak van de twee kleine maandgrafieken (staven en de CPA-lijn), samen. */
export const GRAFIEK_HOOGTE = 210;
/**
 * Hoeveel het vlak hoogstens mag meegroeien als de rij hoger is (tweede ronde, 10 december 2026).
 * Met `items-start` stonden er drie hoogtes naast elkaar (273, 293, 361 op 1366 px): rafelige
 * onderkanten. Nu rekt de rij weer (stretch) en vangt het vlak het kleine verschil met de
 * ringenkaart op, maar nooit meer dan dit: een buurman die veel hoger is, maakt de grafiek niet
 * mee schermhoog (de val van vóór 10 december) maar laat lucht onder de kaart, en die meet
 * check-kaarthoogte.mjs.
 */
export const GRAFIEK_GROEI_MAX = 64;
/** Het grafiekvlak: vast op GRAFIEK_HOOGTE in een raster op `items-start`, begrensd meegroeiend in een rij die rekt. */
export const GRAFIEK_VLAK = { flex: "1 1 0%", minHeight: GRAFIEK_HOOGTE, maxHeight: GRAFIEK_HOOGTE + GRAFIEK_GROEI_MAX } as const;

export function MonthlyTrendBars({ clientId, countryFilter, omzet = false }: {
  clientId: string;
  countryFilter?: string | null;
  /** Omzet per maand in plaats van conversies (het sjabloon E-commerce bij één kanaal, lib/indeling/omzet-beeld.ts). */
  omzet?: boolean;
}) {
  const beweging = useGrafiekBeweging();
  const { theme } = useBrandTheme();
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const fullData = useClientHistoricalData(clientId);
  const clientData = useCountryFilteredData(clientId, countryFilter ?? null) ?? fullData;
  const gedeeld = useForecast();
  const forecast = gedeeld ?? computeForecast(clientData);
  const periode = usePeriod();
  const periodeStart = periode.range.start;
  const periodeEind = periode.range.end;
  // De gemeten maanden van de periode. Een maand zonder rij (vóór de start, of een gat) staat er
  // niet in en krijgt dus geen staaf: een staaf van nul zou een gemeten nul zijn.
  const maanden = useMemo(
    () => slicePeriod(clientData, { start: periodeStart, end: periodeEind }).months,
    [clientData, periodeStart, periodeEind],
  );

  // Omzet: alleen als er in de periode ergens omzet is (omzetVerloop); anders geen rij nullen maar de zin.
  const verloop = omzet ? omzetVerloop(maanden) : null;
  const data = omzet && !verloop ? [] : maanden.map((m, i) => ({ label: maandLabel(m.key), waarde: verloop ? verloop.omzet[i] : m.conversions }));

  const num = (v: number) => omzet
    ? new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v)
    : new Intl.NumberFormat("nl-NL", { notation: "compact" }).format(v);
  const { domain, tickCount } = asSchaal(Math.max(...data.map((d) => d.waarde ?? 0), 0));

  return (
    // Kop als kolom (titel, dan venster), zoals in de CPA-lijn: met `flex-wrap` paste het venster
    // bij de ene kaart naast de titel en bij de andere niet, en stonden de assen 20 px scheef.
    <div className="flex flex-col bg-card rounded-xl border border-border p-4 shadow-sm">
      <div className="flex flex-col items-start gap-1 mb-2">
        <h3 className="text-meta font-semibold text-brand-blue-ink uppercase tracking-wide">
          {omzet ? "Omzet per maand" : "Conversies per maand"}
        </h3>
        <Vensterlabel soort="periode" />
      </div>
      {data.length === 0 ? (
        <p className="flex items-center justify-center text-center text-body text-muted-foreground" style={GRAFIEK_VLAK}>
          {omzet && maanden.length > 0 ? GEEN_OMZET_IN_PERIODE : "Geen maand met data in deze periode."}
        </p>
      ) : (
      <div style={GRAFIEK_VLAK}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
          <Raster />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 10, fill: CHART_AXIS }}
            tickLine={false}
            axisLine={false}
            tickMargin={6}
            interval="equidistantPreserveStart"
          />
          <AsY formatter={omzet ? kortEuro : kortGetal} width={omzet ? 44 : 36} domain={domain} tickCount={tickCount} />
          <Tip formatter={num} />
          <Bar {...beweging} dataKey="waarde" radius={[3, 3, 0, 0]} maxBarSize={48} onClick={(_, i) => setOpenIdx(i)} cursor="pointer">
            {data.map((_, i) => (
              <Cell key={i} fill={theme.primary} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      </div>
      )}

      {openIdx !== null && maanden[openIdx] && (
        <MaandMetriekenPopover maand={maanden[openIdx]} forecast={forecast} prognoseJaar={clientData.currentYear} onClose={() => setOpenIdx(null)} />
      )}
    </div>
  );
}
