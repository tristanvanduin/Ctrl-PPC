import type { SupabaseClient } from "@supabase/supabase-js";
import { computeAnalysisTargets } from "@/lib/analysis/compute-targets";
import { computeHealthScore } from "@/lib/health-score";
import { fetchClientContext } from "@/lib/analysis/helpers";
import type { ClientForecast, ForecastResult } from "@/lib/forecast";
import {
  detecteerNieuweGebruiker, beoordeelAccount, FORECAST_AANHOUDEND_MAANDEN,
  type AccountSignalen,
} from "./account-stoplicht";
import { beoordeelCodeRood, type CodeRoodOordeel } from "./code-rood";

// De IO-kant van Code Rood/Amber: verzamelt de ECHTE signalen voor één klant uit bestaande
// server-side databronnen en beoordeelt ze. De pure logica (account-stoplicht.ts, code-rood.ts)
// verandert hier niet mee -- dit bestand levert alleen de input aan.
//
// METRIEKKEUZE, HERZIEN (12 aug 2026): eerst stond hier "altijd conversies", met als reden dat
// het doelbewuste alternatief een live Google Ads-call zou vergen -- dat klopte niet. Gecheckt:
// fetchClientContext() (lib/analysis/helpers.ts) leest determineAccountType() zuiver uit
// client_settings.kpi_targets, een Supabase-read zonder externe call; de live
// getConversionActions()-call daarbinnen is best-effort or opgeslagen conversieacties
// te verversen, niet een vereiste om het accounttype vast te stellen. En computeForecast
// berekent conversies EN omzet toch al voor elk account (ClientForecast.conversions/.revenue),
// dus de "goedkopere" keuze kostte niets extra, hij was gewoon fout ingeschat.
// Nu: ecommerce_roas-accounts (ROAS-gestuurd, zie sop-prompts.ts) op omzet, de rest op
// conversies -- conversies blijft de bredere default omdat het de metric is die health-score.ts's
// eigen Trend-factor ook al gebruikt (projectionFactor) voor niet-ROAS-accounts.
//
// VOLLEDIGE CHANGE-HISTORY, GEEN VENSTER OP DE QUERY: detecteerNieuweGebruiker heeft "bekende"
// historie nodig van VOOR het nieuwe-gebruiker-venster (30 dagen) om vast te stellen wie al
// langer meedraait. Een query die zelf al op bijvoorbeeld 90 dagen afkapt, zou iedereen wiens
// enige eerdere wijziging langer geleden was ten onrechte als "nieuw" laten binnenkomen. Gemeten
// (12 aug 2026, productie): 362 rijen in heel ads_change_history, het drukste account 200 -- dus
// "dit wordt zwaar bij jaren historie" was een aanname, geen meting; bij deze volumes kost de
// volledige query niets. Blijft het bij groei de moeite waard om te herchecken.
//
// GEEN FILTER OP resource_type: Google Ads' change_event draagt wel een change_resource_type
// (hier `resource_type`), en lib/learning/change-history-classifier.ts laat zien dat er in de
// praktijk maar acht resource_type/change_type-combinaties voorkomen. Toch niet gebruikt om de
// query te versmallen: het nieuwe-gebruiker-signaal moet PRECIES op elke eerste wijziging van een
// onbekend e-mailadres reageren, ongeacht wat er gewijzigd is -- een resource_type-filter zou het
// risico introduceren dat iemands allereerste, toevallig uitgesloten wijzigingstype de detectie
// mist. `resourceType`/`changeType` gaan wel gewoon mee als context in de reden van de melding.

/**
 * Het forecastsignaal: de afwijking van de laatste maanden tegen de verwachting, op omzet voor een
 * ROAS-account en anders op conversies. Alleen een metric MET jaardoel: zonder doel (geschatJaardoel
 * mocht niet, of niets ingevoerd) is elke maandratio 1, en dat las als "gemeten, 0% afwijking".
 * Heeft een ROAS-account alleen geen omzetdoel (regel B: de omzetmeting), dan de conversies; zonder
 * enig doel: null, niet beoordeeld.
 */
export function forecastSignaalVoor(
  forecast: Pick<ClientForecast, "conversions" | "revenue">,
  accountType: string | null | undefined,
): { afwijkingenPct: number[] } | null {
  const metDoel = (r: ForecastResult) => r.kpi.annualTarget > 0;
  const voorkeur = accountType === "ecommerce_roas" ? [forecast.revenue, forecast.conversions] : [forecast.conversions];
  const metric = voorkeur.find(metDoel);
  if (!metric) return null;
  const gerealiseerd = metric.points.filter((p) => p.realized !== null);
  const laatsten = gerealiseerd.slice(-FORECAST_AANHOUDEND_MAANDEN);
  return laatsten.length >= FORECAST_AANHOUDEND_MAANDEN
    ? { afwijkingenPct: laatsten.map((p) => Math.round((p.monthRatio - 1) * 100)) }
    : null;
}

export async function beoordeelKlant(
  supabase: SupabaseClient,
  clientId: string,
): Promise<CodeRoodOordeel | null> {
  const targets = await computeAnalysisTargets(supabase, clientId);
  if (!targets) return null;

  const context = await fetchClientContext(supabase, clientId);
  const forecastSignaal = forecastSignaalVoor(targets.forecast, context.accountType);

  const { data: wijzigingen } = await supabase
    .from("ads_change_history")
    .select("change_datetime, user_email, resource_type, change_type")
    .eq("client_id", clientId);

  const nieuweGebruikerSignaal = detecteerNieuweGebruiker(
    (wijzigingen ?? []).map((w: { change_datetime: string; user_email: string | null; resource_type: string | null; change_type: string | null }) => ({
      changeDatetime: w.change_datetime,
      userEmail: w.user_email,
      resourceType: w.resource_type,
      changeType: w.change_type,
    })),
  );

  const signalen: AccountSignalen = { forecast: forecastSignaal, nieuweGebruiker: nieuweGebruikerSignaal };
  const account = beoordeelAccount(signalen);
  const health = computeHealthScore(targets.forecast);

  return beoordeelCodeRood(account, health);
}
