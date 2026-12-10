// Het portfolio-overzicht van Google-accounts (/api/google-ads/overview: de meldingenbel in de topbalk,
// Vandaag en Portfolio) uit ads_account_monthly, de tabel die de nachtsync vult. Geen Google-operatie.
//
// WAAROM (10 december 2026). De route las per account twee keer de maandcijfers live (2 operaties, 4 met een
// conversieselectie), voor ALLE Google-klanten van de gebruiker, en de bel deed dat bij elke paginalaad op
// elke pagina: 58 operaties per keer bij 29 klanten. Dat was de grootste post op het dagquotum.
//
// Dezelfde rekening als de live route had: de maandrijen terug in de vorm van de getter (metricsUitDbRij), door
// googleAdsMonthlyToApiData, en jaar-op-jaar met dezelfde paarregel (jaarOpJaar, lib/api/google-vergelijking.ts).
// De conversieselectie zit al in de rijen: de sync schrijft ads_account_monthly met client_settings.conversion_actions.
// De historie voor de paarregel (de eerste maand met data) is wat de database heeft (24 maanden), niet vijf jaar.
//
// DE LAADGRENS (review 444566d, punt 1). De eerste maand in de database is niet de start van het account: vóór de
// historie-inhaal begon ads_account_monthly bij veel klanten in oktober 2025. De paarregel las die maand als het begin
// en rekende dan okt-nov 2026 tegen okt-nov 2025 als "jaar-op-jaar" over 2026 (gemeten: +22,5% kosten, -47,6%
// conversies). Dezelfde grens als client-data (`laadgrens`, de eerste maand per klant uit de rijen): valt de
// vergelijkingsperiode (deels) vóór die grens, dan is jaar-op-jaar NIET GEMETEN (null), niet een paar maanden.

import type { DbMaandRij } from "./client-data-uit-db";
import { metricsUitDbRij } from "./client-data-uit-db";
import { googleAdsMonthlyToApiData } from "@/lib/api/adapter";
import { googleMaandReeks, jaarOpJaar } from "@/lib/api/google-vergelijking";
import { monthIndex, type Month } from "@/lib/period/period-range";

export interface OverzichtPeriode { start: Month; end: Month; cmpStart: Month; cmpEnd: Month }

/** Eén account van het overzicht, uit zijn opgeslagen maandrijen (alle maanden; de functie knipt zelf). */
export function overzichtAccountUitDb(customerId: string, maanden: readonly DbMaandRij[], p: OverzichtPeriode) {
  const binnen = (van: Month, tot: Month) => (datum: string) => {
    const i = monthIndex(datum.slice(0, 7));
    return i >= monthIndex(van) && i <= monthIndex(tot);
  };
  const inPeriode = binnen(p.start, p.end);
  const inVergelijking = binnen(p.cmpStart, p.cmpEnd);
  const alle = [...maanden].sort((a, b) => String(a.month).localeCompare(String(b.month))).map((r) => metricsUitDbRij(r.month, r));
  const monthlyRaw = alle.filter((r) => inPeriode(r.date));
  // De historie tot en met de vergelijkingsperiode, zoals de live route hem ophaalde (vanaf het historiebegin).
  const historieRaw = alle.filter((r) => monthIndex(r.date.slice(0, 7)) <= monthIndex(p.cmpEnd));

  const monthly = googleAdsMonthlyToApiData(monthlyRaw);
  const prevYear = googleAdsMonthlyToApiData(historieRaw.filter((r) => inVergelijking(r.date)));
  const ytdConv = monthly.reduce((s, m) => s + m.conversions, 0);
  const ytdRev = monthly.reduce((s, m) => s + m.revenue, 0);
  const ytdSpend = monthly.reduce((s, m) => s + m.adSpend, 0);
  // De eerste maand in de database; wat ervóór ligt is onbekend, niet leeg (zelfde regel als client-data).
  const laadgrens = alle.length > 0 ? alle[0].date.slice(0, 7) : null;
  const vergelijkingVoorGrens = laadgrens === null || monthIndex(p.cmpStart) < monthIndex(laadgrens);
  const yoy = vergelijkingVoorGrens ? { convChange: null, revChange: null, spendChange: null } : jaarOpJaar(
    googleMaandReeks("google", [...historieRaw.filter((r) => !inPeriode(r.date)), ...monthlyRaw]),
    { start: p.start, end: p.end },
    { start: p.cmpStart, end: p.cmpEnd },
  );
  const lastMonth = monthly[monthly.length - 1];
  const prevLastMonth = prevYear.find((m) => m.month === (lastMonth?.month ?? 0));
  return {
    customerId,
    ytd: {
      conversions: ytdConv,
      revenue: ytdRev,
      adSpend: ytdSpend,
      roas: ytdSpend > 0 ? parseFloat((ytdRev / ytdSpend).toFixed(2)) : 0,
      cpa: ytdConv > 0 ? parseFloat((ytdSpend / ytdConv).toFixed(2)) : 0,
    },
    yoy,
    lastMonth: lastMonth ? {
      month: lastMonth.month,
      conversions: lastMonth.conversions,
      revenue: lastMonth.revenue,
      adSpend: lastMonth.adSpend,
      prevYearConv: prevLastMonth?.conversions ?? 0,
    } : null,
    monthlyConversions: monthly.map((m) => m.conversions),
  };
}
