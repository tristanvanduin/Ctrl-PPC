// De maandreeks, de spreiding en jaar op jaar, deterministisch uit de maandtabellen.
//
// WAAROM
//
// De eerste echte maandanalyse (Meubelvoorbeeld.com, november 2026, gads-9990001234) kreeg als
// hoofdverhaal "een acute breuklijn in gerapporteerde conversiewaarde (-95,6% MoM)" en "ROAS
// instortte van 3,11x naar 0,13x". In de eigen dertien maanden data bestaat die breuk niet: de
// ROAS per maand was 0,32 | 0,05 | 0,41 | 0,42 | 0,03 | 0,04 | 0,45 | 0,03 | 2,56 | 1,77 | 0,70 |
// 3,11 | 0,13. Oktober is de uitschieter, niet november. Het model zag alleen oktober tegen
// november, want stap 1 kreeg "Geen YoY data beschikbaar (minder dan 12 maanden historie)": de
// tabellen ads_account_yoy en ads_campaign_yoy worden door geen enkele sync gevuld, terwijl
// ads_account_monthly en ads_campaign_monthly dertien maanden bevatten.
//
// Daarnaast schreef de analyse "krimpende zoekmarkt (-61,2% YoY impressies)". Per campagnetype
// (ads_campaign_monthly, november tegen november): Search steeg van 15.932 naar 26.890
// vertoningen (+69%), Display (1,31 mln) verdween, Shopping viel van 1,29 mln naar 446.000. De
// daling kwam door eigen keuzes en door Shopping, niet door de markt.
//
// WAT HIER STAAT
//
// - analyseerMaandreeks: per maand kosten, conversies, waarde, waarde per conversie (AOV) en ROAS,
//   de spreiding (laagste, mediaan, hoogste) over de twaalf maanden VOOR de focusmaand, en of de
//   focusmaand daarbuiten valt. Plus jaar op jaar tegen dezelfde maand een jaar eerder.
// - campagnetypeYoy: dezelfde vergelijking per campagnetype.
// - zoekImpressiesYoyFractie: de jaar-op-jaar-beweging van de Search-impressies, voor de
//   marktshiftdetector (die rekent op search-campagnes met impression share; een accounttotaal
//   met Display en Shopping erin zegt niets over de zoekmarkt).
// - vindOnterechteBreuktaal: "acuut", "breuk" of "breuklijn" mag alleen als de maand buiten de
//   spreiding valt. De kwaliteitspoort gebruikt dit.
//
// Geen valutateken: de opmaak van bedragen is van het valutaspoor.

import { median } from "@/lib/util/stats";
import { safeDiv } from "@/lib/util/math";

export interface MaandbronRij {
  month?: unknown;
  impressions?: unknown;
  clicks?: unknown;
  cost?: unknown;
  conversions?: unknown;
  conversions_value?: unknown;
  campaign_type?: unknown;
  campaign_name?: unknown;
}

export interface MaandPunt {
  maand: string; // YYYY-MM
  impressies: number;
  klikken: number;
  kosten: number;
  conversies: number;
  waarde: number;
  waardePerConversie: number | null;
  roas: number | null;
}

export interface Spreiding {
  laagste: number;
  mediaan: number;
  hoogste: number;
  maanden: number;
}

export type ReeksMetriek = "waarde" | "waardePerConversie" | "roas";

export interface MaandreeksAnalyse {
  focusMaand: string;
  reeks: MaandPunt[];
  focus: MaandPunt | null;
  vorigeMaand: MaandPunt | null;
  vorigJaar: MaandPunt | null;
  /** Over de twaalf maanden vóór de focusmaand; null bij minder dan MIN_MAANDEN_SPREIDING. */
  spreiding: Record<ReeksMetriek, Spreiding | null>;
  /** true = de focusmaand ligt buiten de spreiding; null = niet te beoordelen. */
  buiten: Record<ReeksMetriek, boolean | null>;
  /** Procentuele verandering tegen dezelfde maand een jaar eerder; null als die maand ontbreekt. */
  yoy: Record<"impressies" | "klikken" | "kosten" | "conversies" | "waarde" | "roas" | "waardePerConversie", number | null> | null;
}

/** Onder dit aantal maanden historie is er geen spreiding om tegen af te zetten. */
export const MIN_MAANDEN_SPREIDING = 6;

const getal = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

const maandVan = (v: unknown): string => String(v ?? "").slice(0, 7);

export function vorigeMaandVan(maand: string, stappen = 1): string {
  const [j, m] = maand.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 - stappen, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Telt rijen per maand op (account- of campagnerijen), oplopend gesorteerd. */
export function maandreeksUitRijen(rijen: readonly MaandbronRij[]): MaandPunt[] {
  const perMaand = new Map<string, MaandPunt>();
  for (const r of rijen) {
    const maand = maandVan(r.month);
    if (!/^\d{4}-\d{2}$/.test(maand)) continue;
    const p = perMaand.get(maand) ?? { maand, impressies: 0, klikken: 0, kosten: 0, conversies: 0, waarde: 0, waardePerConversie: null, roas: null };
    p.impressies += getal(r.impressions);
    p.klikken += getal(r.clicks);
    p.kosten += getal(r.cost);
    p.conversies += getal(r.conversions);
    p.waarde += getal(r.conversions_value);
    perMaand.set(maand, p);
  }
  return [...perMaand.values()]
    .map((p) => ({ ...p, waardePerConversie: safeDiv(p.waarde, p.conversies), roas: safeDiv(p.waarde, p.kosten) }))
    .sort((a, b) => a.maand.localeCompare(b.maand));
}

function spreidingVan(waarden: number[]): Spreiding | null {
  if (waarden.length < MIN_MAANDEN_SPREIDING) return null;
  const mediaan = median(waarden);
  if (mediaan == null) return null;
  return { laagste: Math.min(...waarden), mediaan, hoogste: Math.max(...waarden), maanden: waarden.length };
}

function pct(nu: number | null, toen: number | null): number | null {
  if (nu == null || toen == null) return null;
  const r = safeDiv(nu - toen, toen);
  return r == null ? null : Math.round(r * 1000) / 10;
}

export function analyseerMaandreeks(rijen: readonly MaandbronRij[], focusMaand: string): MaandreeksAnalyse {
  const reeks = maandreeksUitRijen(rijen).filter((p) => p.maand <= focusMaand);
  const focus = reeks.find((p) => p.maand === focusMaand) ?? null;
  const vorigeMaand = reeks.find((p) => p.maand === vorigeMaandVan(focusMaand)) ?? null;
  const vorigJaar = reeks.find((p) => p.maand === vorigeMaandVan(focusMaand, 12)) ?? null;
  const ervoor = reeks.filter((p) => p.maand < focusMaand && p.maand >= vorigeMaandVan(focusMaand, 12));

  const metrieken: ReeksMetriek[] = ["waarde", "waardePerConversie", "roas"];
  const spreiding = {} as Record<ReeksMetriek, Spreiding | null>;
  const buiten = {} as Record<ReeksMetriek, boolean | null>;
  for (const m of metrieken) {
    const s = spreidingVan(ervoor.map((p) => p[m]).filter((v): v is number => v != null && Number.isFinite(v)));
    spreiding[m] = s;
    const f = focus?.[m];
    buiten[m] = s == null || f == null ? null : f < s.laagste || f > s.hoogste;
  }

  const yoy = focus && vorigJaar
    ? {
        impressies: pct(focus.impressies, vorigJaar.impressies),
        klikken: pct(focus.klikken, vorigJaar.klikken),
        kosten: pct(focus.kosten, vorigJaar.kosten),
        conversies: pct(focus.conversies, vorigJaar.conversies),
        waarde: pct(focus.waarde, vorigJaar.waarde),
        roas: pct(focus.roas, vorigJaar.roas),
        waardePerConversie: pct(focus.waardePerConversie, vorigJaar.waardePerConversie),
      }
    : null;

  return { focusMaand, reeks, focus, vorigeMaand, vorigJaar, spreiding, buiten, yoy };
}

/** Breuktaal is alleen te verdedigen als minstens één reeksmetriek buiten de spreiding valt. */
export function breuktaalToegestaan(analyse: MaandreeksAnalyse | null | undefined): boolean {
  if (!analyse) return true;
  const oordelen = Object.values(analyse.buiten);
  // Niet te beoordelen (te weinig historie): dan houdt deze regel niets tegen.
  if (oordelen.every((o) => o == null)) return true;
  return oordelen.some((o) => o === true);
}

// "crash" en "implosie" stonden in dezelfde run ("de ROAS-crash in de VS", "een acute ROAS-implosie")
// en kwamen eerst door de keuring. Samenstellingen ("ROAS-crash", "rendementsbreuk") tellen mee.
const BREUKTAAL = /(?<![a-z\u00C0-\u024F])(?:acu(?:ut|te)|breuk(?:lijn(?:en)?|en)?|ingestort|instortte|instorting|ineenstorting|ingezakt|implo(?:deerde|sie)|kelderde|crash(?:te)?)\b|(?:rendements|meet|trend|data|tracking|conversie|waarde)breuk(?:en)?\b/gi;
/**
 * De woorden die BREUKTAAL vangt, voor de instructie aan het model (DIAGNOSE_INSTRUCTIE in
 * lib/prompts/monthly-v2.ts noemt ze letterlijk; __diagnosepoort_test.ts legt beide naast elkaar).
 * Het model moet weten welke woorden de code weghaalt: "meetbreuk" en "ingezakt" verdwenen eerst
 * stil, terwijl de instructie alleen "acuut", "breuk", "breuklijn", "ingestort" en "crash" noemde.
 */
export const BREUKWOORDEN = [
  "acuut", "acute", "breuk", "breuken", "breuklijn", "ingestort", "instortte", "instorting", "ineenstorting",
  "ingezakt", "implodeerde", "implosie", "kelderde", "crash", "crashte",
  "rendementsbreuk", "meetbreuk", "trendbreuk", "databreuk", "trackingbreuk", "conversiebreuk", "waardebreuk",
] as const;

/** De samenstellingen die over de METING gaan: met een rode meting mogen die, als vraag of vermoeden. */
export const MEETBREUK = /^(?:meet|tracking|conversie|waarde|data)breuk(?:en)?$/i;

// Een ontkenning kort ervoor is geen claim: "geen acute breuk", "niet acuut", "zonder breuklijn",
// "niet van een trackingbreuk", "geen echte breuk", "geen sprake van een breuk". Eén regel voor de
// breuktaal en de markttaal (diagnosepoort.ts): eerst stond hier één woord ertussen en daar twee,
// en "Er is geen sprake van een breuk" werd als breukclaim weggehaald (review B2).
const ONTKENNING = /(?:\b(?:geen|niet|zonder|nooit)\b(?:\s+[^\s,;:.!?]+){0,2}|\bgeen\s+sprake\s+van(?:\s+[^\s,;:.!?]+){0,2})\s*$/i;
// Zonder "zonder": in een handeling is "zonder conversies" het object, geen ontkenning. "Zoekwoorden
// zonder conversies verwijderen" is een verwijderactie, "Alfa zonder conversies is verlieslatend" een
// oordeel (blok C10 en C8, review C-a).
const ONTKENNING_STRIKT = /(?:\b(?:geen|niet|nooit)\b(?:\s+[^\s,;:.!?]+){0,2}|\bgeen\s+sprake\s+van(?:\s+[^\s,;:.!?]+){0,2})\s*$/i;

/**
 * Gaat er een ontkenning direct aan deze plek vooraf (de tekst ervoor)? Met `zonder: false` telt
 * "zonder" niet als ontkenning (handelingen en oordelen, waar "zonder X" een eigenschap is).
 */
export function isOntkend(ervoor: string, opties: { zonder?: boolean } = {}): boolean {
  return (opties.zonder === false ? ONTKENNING_STRIKT : ONTKENNING).test(ervoor);
}

/** De breukwoorden die de zin claimt (niet ontkend), zoals ze in de zin staan. */
export function breukClaims(zin: string): string[] {
  const uit: string[] = [];
  for (const m of zin.matchAll(BREUKTAAL)) {
    if (!isOntkend(zin.slice(0, m.index ?? 0))) uit.push(m[0]);
  }
  return uit;
}

/** Claimt de zin een breuk of acute val (niet ontkend)? Ook de diagnosepoort (maand-v3) gebruikt dit. */
export function claimtBreuk(zin: string): boolean {
  return breukClaims(zin).length > 0;
}

/**
 * Zinnen die een breuk of acute val claimen terwijl de focusmaand binnen de spreiding van de
 * twaalf maanden ervoor valt. Leeg als breuktaal hier wel mag. Een ontkende breuk telt niet.
 */
export function vindOnterechteBreuktaal(tekst: string, analyse: MaandreeksAnalyse | null | undefined): string[] {
  if (breuktaalToegestaan(analyse)) return [];
  const zinnen = tekst.split(/(?<=[.!?])\s+|\n+/).map((z) => z.trim()).filter(Boolean);
  return zinnen.filter((z) => claimtBreuk(z));
}

// ── Per campagnetype ────────────────────────────────────────────────────────

export interface TypeYoy {
  type: string;
  nu: MaandPunt | null;
  vorigJaar: MaandPunt | null;
  impressiesPct: number | null;
  conversiesPct: number | null;
  kostenPct: number | null;
  /** Verschil in impressies (nu min vorig jaar), om de accountbeweging te verdelen. */
  impressiesVerschil: number;
}

export function campagnetypeYoy(
  campagneRijen: readonly MaandbronRij[],
  focusMaand: string,
  metadata: readonly MaandbronRij[] = []
): TypeYoy[] {
  const typeUitMeta = new Map(metadata.map((m) => [String(m.campaign_name ?? ""), String(m.campaign_type ?? "")]));
  const vorigJaarMaand = vorigeMaandVan(focusMaand, 12);
  const perType = new Map<string, MaandbronRij[]>();
  for (const r of campagneRijen) {
    const maand = maandVan(r.month);
    if (maand !== focusMaand && maand !== vorigJaarMaand) continue;
    const type = String(r.campaign_type || typeUitMeta.get(String(r.campaign_name ?? "")) || "ONBEKEND").toUpperCase();
    const lijst = perType.get(type) ?? [];
    lijst.push(r);
    perType.set(type, lijst);
  }
  return [...perType.entries()]
    .map(([type, rijen]) => {
      const reeks = maandreeksUitRijen(rijen);
      const nu = reeks.find((p) => p.maand === focusMaand) ?? null;
      const vj = reeks.find((p) => p.maand === vorigJaarMaand) ?? null;
      return {
        type,
        nu,
        vorigJaar: vj,
        impressiesPct: nu && vj ? pct(nu.impressies, vj.impressies) : null,
        conversiesPct: nu && vj ? pct(nu.conversies, vj.conversies) : null,
        kostenPct: nu && vj ? pct(nu.kosten, vj.kosten) : null,
        impressiesVerschil: (nu?.impressies ?? 0) - (vj?.impressies ?? 0),
      };
    })
    .sort((a, b) => a.impressiesVerschil - b.impressiesVerschil);
}

/**
 * De jaar-op-jaar-beweging van de Search-impressies als fractie (0,69 = +69%), of null als een van
 * beide maanden geen Search had. Dit is wat de marktshiftdetector hoort te krijgen.
 */
export function zoekImpressiesYoyFractie(types: readonly TypeYoy[]): number | null {
  const search = types.find((t) => t.type === "SEARCH");
  if (!search?.nu || !search.vorigJaar || search.vorigJaar.impressies <= 0) return null;
  return (search.nu.impressies - search.vorigJaar.impressies) / search.vorigJaar.impressies;
}

// ── Opmaak voor de prompt ───────────────────────────────────────────────────

const nl = (v: number | null, dec = 0): string =>
  v == null ? "n.v.t." : new Intl.NumberFormat("nl-NL", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
const metTeken = (v: number | null): string => (v == null ? "n.v.t." : `${v > 0 ? "+" : ""}${nl(v, 1)}%`);

const METRIEK_LABEL: Record<ReeksMetriek, string> = {
  waarde: "conversiewaarde",
  waardePerConversie: "waarde per conversie (AOV)",
  roas: "ROAS",
};

/**
 * De sectie voor stap 1 en de synthese. Vervangt de oude regel "Geen YoY data beschikbaar" die
 * verscheen zodra de lege yoy-tabellen niets teruggaven.
 */
export function formatMaandreeksSectie(analyse: MaandreeksAnalyse, types: readonly TypeYoy[] = []): string {
  const regels: string[] = [];
  regels.push("## Maandreeks, spreiding en jaar op jaar (berekend uit de maandtabellen)");
  regels.push("Bedragen zonder valutateken, in de valuta van het account.");
  regels.push("");
  regels.push("maand\tkosten\tconversies\twaarde\twaarde_per_conversie\troas");
  for (const p of analyse.reeks) {
    regels.push([p.maand, nl(p.kosten, 0), nl(p.conversies, 1), nl(p.waarde, 0), nl(p.waardePerConversie, 1), nl(p.roas, 2)].join("\t"));
  }
  regels.push("");
  const metrieken: ReeksMetriek[] = ["waarde", "waardePerConversie", "roas"];
  for (const m of metrieken) {
    const s = analyse.spreiding[m];
    const f = analyse.focus?.[m] ?? null;
    if (!s) {
      regels.push(`- ${METRIEK_LABEL[m]}: te weinig historie voor een spreiding (minder dan ${MIN_MAANDEN_SPREIDING} maanden).`);
      continue;
    }
    const dec = m === "roas" ? 2 : m === "waardePerConversie" ? 1 : 0;
    const oordeel = analyse.buiten[m] ? "BUITEN de spreiding" : "BINNEN de spreiding";
    regels.push(`- ${METRIEK_LABEL[m]} ${analyse.focusMaand}: ${nl(f, dec)}; de ${s.maanden} maanden ervoor liepen van ${nl(s.laagste, dec)} tot ${nl(s.hoogste, dec)} (mediaan ${nl(s.mediaan, dec)}). Deze maand ligt ${oordeel}.`);
  }
  regels.push("");
  if (analyse.yoy && analyse.vorigJaar) {
    const y = analyse.yoy;
    regels.push(`Jaar op jaar (${analyse.focusMaand} tegen ${analyse.vorigJaar.maand}): impressies ${metTeken(y.impressies)}, klikken ${metTeken(y.klikken)}, kosten ${metTeken(y.kosten)}, conversies ${metTeken(y.conversies)}, waarde ${metTeken(y.waarde)}, ROAS ${metTeken(y.roas)}.`);
  } else {
    regels.push(`Jaar op jaar: ${vorigeMaandVan(analyse.focusMaand, 12)} staat niet in de maandtabel, dus geen vergelijking met vorig jaar.`);
  }
  if (types.length > 0) {
    regels.push("");
    regels.push("Jaar op jaar per campagnetype (impressies; conversies):");
    for (const t of types) {
      const nuImp = nl(t.nu?.impressies ?? 0, 0);
      const vjImp = nl(t.vorigJaar?.impressies ?? 0, 0);
      const status = !t.vorigJaar ? "nieuw dit jaar" : !t.nu ? "vorig jaar wel, nu niet meer" : `${metTeken(t.impressiesPct)} impressies, ${metTeken(t.conversiesPct)} conversies`;
      regels.push(`- ${t.type}: ${vjImp} -> ${nuImp} impressies; ${nl(t.vorigJaar?.conversies ?? 0, 1)} -> ${nl(t.nu?.conversies ?? 0, 1)} conversies (${status}).`);
    }
    const zoek = zoekImpressiesYoyFractie(types);
    if (zoek != null && zoek > 0 && (analyse.yoy?.impressies ?? 0) < 0) {
      regels.push(`De accountdaling in impressies komt NIET uit Search (Search ${metTeken(Math.round(zoek * 1000) / 10)}): wijs de daling dus niet aan een krimpende zoekmarkt toe, maar aan de campagnetypes die daalden of verdwenen.`);
    }
  }
  regels.push("");
  regels.push(breuktaalToegestaan(analyse)
    ? "Regel: minstens één reeksmetriek valt buiten de spreiding; benoem welke, met de spreiding erbij."
    : "Regel: geen van deze reeksmetrieken valt buiten de spreiding van de twaalf maanden ervoor. Gebruik dus NIET de woorden 'acuut', 'breuk' of 'breuklijn' en spreek niet van instorten, een crash of een implosie; beschrijf de maand als onderdeel van een grillige reeks en noem de spreiding.");
  return regels.join("\n");
}
