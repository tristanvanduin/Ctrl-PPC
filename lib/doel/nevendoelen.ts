// De andere doelen naast het hoofddoel op Doelen & voortgang: kosten per conversie en het budget.
//
// WAAROM. De statusbanner stond groen op "OP KOERS: de prognose ligt 128% boven het jaardoel" en
// het blok eronder zei "Bij ongewijzigd beleid wordt het doel ruim gehaald", terwijl op dezelfde
// pagina kosten per lead € 60 tegen een doel van € 45 (+35%) en het budget € 358.380 tegen
// € 117.000 (+206%) rood stonden. Status en impactzinnen keken alleen naar conversies of omzet.
// Hier staan de oordelen van die twee kaarten, met DEZELFDE doelen, prognoses en regel (doelOordeel)
// als de kaarten zelf, zodat banner en kaarten niet meer van elkaar kunnen verschillen.

import { jaarprognoseVerhouding, type ClientForecast } from "@/lib/forecast";
import { budgetGeschat } from "@/lib/pacing/budget-status";
import { cpaDoelWeergave } from "./doel-weergave";
import { doelOordeel, type DoelOordeel } from "./jaardoel";
import { opsomming } from "@/lib/util/tekst";
import { formatDeltaPercent } from "@/lib/forecast-format";

export interface NevenDoel {
  sleutel: "cpa" | "adSpend";
  /** Hoe het doel in een zin heet: "kosten per lead", "het budget", "het geschatte budget". */
  naam: string;
  /** (prognose − doel) / doel in procenten, zoals de kaart hem toont. */
  diffPct: number;
  oordeel: DoelOordeel;
}

/**
 * Het oordeel over CPA en budget, zoals de kaarten "Kosten per …" en "Budget gebruikt" het geven.
 * Alleen doelen die op de pagina een kaart hebben; zonder prognose geen oordeel.
 *
 * @param cpaIngesteld het ingestelde CPA-doel (settings.kpiTargets.cpaTarget)
 * @param cpaNaam      de naam van de CPA in de taal van de klant ("kosten per lead")
 */
export function nevendoelen(forecast: ClientForecast, cpaIngesteld: number | null | undefined, cpaNaam = "kosten per conversie"): NevenDoel[] {
  const uit: NevenDoel[] = [];
  const cpa = forecast.cpa.kpi;
  if (cpa.annualTarget > 0) {
    const doel = cpaDoelWeergave(cpaIngesteld, forecast.budgetRecommendation.cpaTarget ?? cpa.annualTarget);
    const prognose = jaarprognoseVerhouding(forecast, "cpa");
    if (doel && prognose !== null) {
      const diffPct = ((prognose - doel.waarde) / doel.waarde) * 100;
      uit.push({ sleutel: "cpa", naam: cpaNaam, diffPct, oordeel: doelOordeel(diffPct, "lager") });
    }
  }
  const spend = forecast.adSpend.kpi;
  if (spend.annualTarget > 0 && Number.isFinite(spend.diffPct)) {
    const geschat = budgetGeschat(forecast.doelHerkomst?.adSpend);
    uit.push({ sleutel: "adSpend", naam: geschat ? "het geschatte budget" : "het budget", diffPct: spend.diffPct, oordeel: doelOordeel(spend.diffPct, "rond") });
  }
  return uit;
}

/**
 * De nevendoelen die op deze reeks gelden. Valt de blended reeks weg bij een klant met meer kanalen
 * (gebruikteDoelReeks: doelGeldt false), dan staat de pagina tegen een eigen schatting en onderdrukt
 * hij het budgetadvies (budgetAdvies); het jaarbudget uit Instellingen geldt daar niet. Zonder deze
 * regel stond er toch in rood "De kosten lopen boven het geschatte budget", en viel de status terug
 * naar "Aandacht nodig", over een budget dat op die reeks niet geldt.
 */
export function nevendoelenVoorReeks(lijst: readonly NevenDoel[], doelGeldt: boolean): NevenDoel[] {
  return doelGeldt ? [...lijst] : lijst.filter((d) => d.sleutel !== "adSpend");
}

/** "kosten per lead (+35% tegen doel) en het budget (+206% tegen doel)"; null als alles goed is. */
export function nevendoelenZin(lijst: readonly NevenDoel[], alleen: DoelOordeel[] = ["slecht", "let-op"]): string | null {
  const af = lijst.filter((d) => alleen.includes(d.oordeel));
  if (!af.length) return null;
  return opsomming(af.map((d) => `${d.naam} (${formatDeltaPercent(d.diffPct, 0)} tegen doel)`));
}

/** Of er een nevendoel ver buiten zijn doel ligt: dan is het traject niet "op koers". */
export function nevendoelSlecht(lijst: readonly NevenDoel[]): boolean {
  return lijst.some((d) => d.oordeel === "slecht");
}
