// De maand-op-maandclaims in de SOP-logregels, getoetst tegen de maandtabel.
//
// WAAROM
//
// Het sjabloon van de maandanalyse (lib/prompts/monthly-v2.ts) vraagt per campagne "[KPI A]
// [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand". In de eerste echte maandanalyse
// (november 2026) stond daar "CPA 86.0% stijgt ten opzichte van voorgaande maand" bij de grootste
// Search-campagne, terwijl de CPA volgens ads_campaign_monthly daalde van 967,27 naar 663,59
// (-31,4%). De 86% was de afstand tot het accountgemiddelde: een ander label, een andere richting.
// De cijferpoort zag het niet, want 86,0 kwam wel ergens in de brondata voor.
//
// Hier wordt elke claim van die vorm nagerekend op de maandrijen van de campagne. Klopt de richting
// niet, of wijkt het percentage meer dan een procentpunt af, dan komt het berekende getal ervoor in
// de plaats; is de campagne of de KPI niet te herleiden, dan blijft de claim zoals hij is.

import { safeDiv } from "@/lib/util/math";

export interface MaandTotalen {
  kosten: number;
  conversies: number;
  waarde: number;
  klikken: number;
  impressies: number;
}

export interface CampagneMom {
  nu: MaandTotalen;
  vorig: MaandTotalen;
}

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};

function vorigeMaand(focusMaand: string): string {
  const [j, m] = focusMaand.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const leeg = (): MaandTotalen => ({ kosten: 0, conversies: 0, waarde: 0, klikken: 0, impressies: 0 });

/** Per campagnenaam de totalen van de focusmaand en de maand ervoor (uit ads_campaign_monthly). */
export function momPerCampagne(rijen: readonly Record<string, unknown>[], focusMaand: string): Map<string, CampagneMom> {
  const vorig = vorigeMaand(focusMaand);
  const uit = new Map<string, CampagneMom>();
  for (const r of rijen) {
    const maand = String(r.month ?? "").slice(0, 7);
    if (maand !== focusMaand && maand !== vorig) continue;
    const naam = String(r.campaign_name ?? "").trim();
    if (!naam) continue;
    const c = uit.get(naam) ?? { nu: leeg(), vorig: leeg() };
    const t = maand === focusMaand ? c.nu : c.vorig;
    t.kosten += n(r.cost);
    t.conversies += n(r.conversions);
    t.waarde += n(r.conversions_value);
    t.klikken += n(r.clicks);
    t.impressies += n(r.impressions);
    uit.set(naam, c);
  }
  return uit;
}

/** De kosten per campagne in één maand (voor de besparing van een pauzeeractie). */
export function kostenPerCampagneInMaand(rijen: readonly Record<string, unknown>[], maand: string): Map<string, number> {
  const uit = new Map<string, number>();
  for (const [naam, c] of momPerCampagne(rijen, maand)) uit.set(naam, Math.round(c.nu.kosten * 100) / 100);
  return uit;
}

type Kpi = (t: MaandTotalen) => number | null;

const KPI: Record<string, Kpi> = {
  cpa: (t) => safeDiv(t.kosten, t.conversies),
  roas: (t) => safeDiv(t.waarde, t.kosten),
  omzet: (t) => t.waarde,
  conversiewaarde: (t) => t.waarde,
  waarde: (t) => t.waarde,
  conversies: (t) => t.conversies,
  kosten: (t) => t.kosten,
  spend: (t) => t.kosten,
  klikken: (t) => t.klikken,
  impressies: (t) => t.impressies,
  vertoningen: (t) => t.impressies,
  ctr: (t) => safeDiv(t.klikken, t.impressies),
  cpc: (t) => safeDiv(t.kosten, t.klikken),
  cvr: (t) => safeDiv(t.conversies, t.klikken),
  aov: (t) => safeDiv(t.waarde, t.conversies),
};

const CLAIM = new RegExp(
  `\\b(${Object.keys(KPI).join("|")})\\s+(-?\\d+(?:[.,]\\d+)?)%\\s+(stijgt|daalt)(\\s+ten opzichte van (?:de )?voorgaande maand)`,
  "gi"
);

/** De MoM-verandering in procenten (één decimaal), of null als de vorige maand geen basis heeft. */
export function momPct(c: CampagneMom, kpi: string): number | null {
  const f = KPI[kpi.toLowerCase()];
  if (!f) return null;
  const nu = f(c.nu);
  const vorig = f(c.vorig);
  if (nu == null || vorig == null || vorig === 0) return null;
  return Math.round(((nu - vorig) / Math.abs(vorig)) * 1000) / 10;
}

function campagneVan(regel: string, mom: ReadonlyMap<string, CampagneMom>): CampagneMom | null {
  const m = regel.match(/^\s*(?:[-*]\s+)?(?:\[[^\]]*\]\s*)?(.+?)\s+presteert\b/);
  if (!m) return null;
  return mom.get(m[1].trim()) ?? mom.get(m[1].replace(/^campagne\s+/i, "").trim()) ?? null;
}

/**
 * Rekent "KPI X% stijgt/daalt ten opzichte van voorgaande maand" na. Een claim met de verkeerde
 * richting of meer dan een procentpunt ernaast krijgt het berekende getal; de rest blijft staan.
 */
export function corrigeerMomClaims(regel: string, mom: ReadonlyMap<string, CampagneMom>): string {
  if (!/ten opzichte van (?:de )?voorgaande maand/i.test(regel)) return regel;
  const campagne = campagneVan(regel, mom);
  if (!campagne) return regel;
  return regel.replace(CLAIM, (heel, label: string, getal: string, richting: string, staart: string) => {
    const werkelijk = momPct(campagne, label);
    if (werkelijk == null) return heel;
    const gezegd = Math.abs(Number(getal.replace(",", "."))) * (richting.toLowerCase() === "daalt" ? -1 : 1);
    const goedeRichting = (werkelijk < 0) === (gezegd < 0) || werkelijk === 0;
    if (goedeRichting && Math.abs(werkelijk - gezegd) <= 1) return heel;
    const scheiding = getal.includes(",") ? "," : ".";
    const tekst = Math.abs(werkelijk).toFixed(1).replace(".", scheiding);
    return `${label} ${tekst}% ${werkelijk < 0 ? "daalt" : "stijgt"}${staart}`;
  });
}
