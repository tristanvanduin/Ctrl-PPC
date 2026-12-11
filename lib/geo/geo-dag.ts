// De kaart per dag: wat elk kanaal over een periode per land (of staat) telde, en de verandering
// per land tegen de vergelijkingsperiode. Puur: de lezers (lib/geo/geo-source.ts) en de demo
// (lib/demo/geo-demo.ts) leveren de rijen, dit telt ze.
//
// WAAROM. In de vertrouwde weergave toont de kaart een vast venster van 180 dagen, per maand. In de
// nieuwe weergave volgt hij de periodekiezer exact, per dag, zoals de kerncijfers: Meta, LinkedIn en
// Microsoft uit hun dagtabellen, Google uit ads_country_daily en ads_region_daily (migratie 111).
// Alleen het deel van een periode vóór de eerste Google-dagrij valt terug op de maandtabellen, en
// het label zegt dat (lib/period/dag-opslag.ts).
//
// DE VERANDERING PER LAND, ALLEEN WAAR EERLIJK.
// - Per kanaal gepaard, zoals de kerncijfers (telDagVergelijking): een kanaal dat in een van beide
//   periodes geen landdata heeft, telt niet mee in de verandering, met de reden erbij. Anders las
//   een kanaal dat later begon als groei in elk land waar het adverteert.
// - Een kanaal dat in een van beide periodes hele maanden telde waar om dagen gevraagd was (Google
//   vóór de dagopslag, midden in een maand), telt ook niet mee: dat zijn ongelijke vensters.
// - Een land zonder data in een van beide periodes krijgt geen percentage maar een reden. Een
//   nieuwe markt is geen "+100%", en een land dat wegviel geen "-100%" uit niets.
// Zonder vergelijking zijn er alleen totalen.

import type { GeoAgg } from "@/lib/demo/geo-demo";
import { KANAAL_NAAM } from "@/lib/kanalen/beschikbaar";
import { monthsIn } from "@/lib/period/period-range";
import { splitsOpDagOpslag } from "@/lib/period/dag-opslag";
import { aantalDagen, dagIn, formatDag, formatDagPeriode, type Dag, type DagPeriode } from "@/lib/period/dag-periode";

export type GeoDagKanaal = "google" | "meta" | "linkedin" | "microsoft";
export const GEO_DAG_KANALEN: readonly GeoDagKanaal[] = ["google", "meta", "linkedin", "microsoft"];

/** Eén rij: een dag (of bij de maandterugval een maand, "YYYY-MM-01") en een geo-code. */
export interface GeoDagRij {
  date: string;
  code: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export interface GeoKanaalBron {
  kanaal: GeoDagKanaal;
  /** Alle dagrijen van het kanaal op dit niveau die het venster raken, plus de eerste dagrij
   *  overall in `eersteDag`. Null: er is geen dagbron (de tabel ontbreekt of was niet te lezen). */
  dagen: readonly GeoDagRij[] | null;
  /** De vroegste dag met een rij in de dagtabel, over ALLE rijen; null zonder rijen. */
  eersteDag?: Dag | null;
  /** Alleen Google: de maandrijen voor het deel vóór de dagopslag. */
  maanden?: readonly GeoDagRij[] | null;
  /** Rijen die niet naar een land of staat te vertalen waren: geteld, niet stil weggelaten. */
  onbekend?: number;
  /** De dagen in het venster waarop het kanaal zelf liep (kosten of vertoningen in zijn
   *  accountdagrijen; op de statenkaart: dagen met Amerikaans verkeer). Daartegen wordt een gat aan
   *  het eind gelegd: landrijen die ophouden omdat het kanaal stopte, zijn geen gat. Undefined of
   *  null: onbekend, dan telt elke dag tot het einde van de periode als een dag waarop het liep. */
  actieveDagen?: readonly Dag[] | null;
}

export interface GeoKanaalTelling {
  kanaal: GeoDagKanaal;
  rows: GeoAgg[];
  /** Het venster als niet alles per dag telde (Google vóór de dagopslag); anders null. */
  label: string | null;
  /** False als het kanaal meer dagen telde dan gevraagd (een hele maand voor een halve). */
  exact: boolean;
  /** Waarom er niets staat, of wat er mist; null als er gewoon data is. */
  opmerking: string | null;
  /** True als de dagrijen vóór het einde van de periode ophouden (zie GEO_GAT_MARGE_DAGEN): de
   *  telling dekt dan maar een deel van de periode, en de opmerking zegt tot wanneer. */
  onvolledig?: boolean;
}

/**
 * Hoeveel dagen de laatste dagrij vóór het einde van de periode mag liggen zonder dat het een gat
 * heet: de nachtsync schrijft gisteren pas de volgende ochtend, en een periode tot vandaag heeft dus
 * altijd een dag of twee zonder rij.
 *
 * WAAROM (ronde op een echte klant, 11 december 2026). De landdagrijen van een klant stopten eind
 * april; over twaalf maanden zei de kaart "Al het verkeer en alle conversies komen uit Verenigde
 * Staten" met 501 conversies, naast 1.061 in de kerncijfers van dezelfde periode, onder het label
 * "volgt periode · per dag" en met exact: true. Alleen het BEGIN van de dagopslag had een label
 * (splitsOpDagOpslag); een gat aan het eind niet.
 */
export const GEO_GAT_MARGE_DAGEN = 3;

/** De laatste dag met een rij binnen `deel`; null zonder rijen. */
function laatsteDagIn(rijen: readonly GeoDagRij[], deel: DagPeriode): Dag | null {
  let laatste: Dag | null = null;
  for (const r of rijen) {
    const d = r.date.slice(0, 10);
    if (dagIn(d, deel) && (laatste === null || d > laatste)) laatste = d;
  }
  return laatste;
}

/**
 * De laatste dag in `deel` waarop het kanaal liep: de laatste actieve dag als die bekend is (null als
 * het kanaal in `deel` niet liep), anders het einde van `deel`.
 */
function laatsteActieveDag(actief: readonly Dag[] | null | undefined, deel: DagPeriode): Dag | null {
  if (actief == null) return deel.eind;
  let laatste: Dag | null = null;
  for (const d of actief) if (dagIn(d, deel) && (laatste === null || d > laatste)) laatste = d;
  return laatste;
}

/**
 * De zin als de dagrijen vóór het einde van `deel` ophouden terwijl het kanaal nog liep; null als ze
 * (op de marge na) doorlopen, of als het kanaal zelf ook stopte.
 *
 * WAAROM DE ACTIEVE DAGEN (review 11 december 2026). Afgeleid uit alleen de landrijen zei de kaart
 * bij een kanaal dat in juni stopte (of een Google-account dat de laatste week gepauzeerd stond, of
 * Amerikaans verkeer dat stopte terwijl andere landen doorliepen) dat "de dagen daarna ontbreken", en
 * viel dat kanaal buiten de verandering. Er ontbrak niets: er was geen verkeer.
 */
export function gatAanHetEind(naam: string, rijen: readonly GeoDagRij[], deel: DagPeriode, actief?: readonly Dag[] | null): string | null {
  const laatste = laatsteDagIn(rijen, deel);
  if (laatste === null) return null; // geen enkele rij: dat zegt de opmerking "geen landdata" al
  const liepTot = laatsteActieveDag(actief, deel);
  if (liepTot === null || liepTot <= laatste) return null;
  const ontbreekt = aantalDagen({ start: laatste, eind: liepTot }) - 1;
  if (ontbreekt <= GEO_GAT_MARGE_DAGEN) return null;
  const tot = liepTot === deel.eind ? `tot en met ${formatDag(deel.eind)}` : `tot en met ${formatDag(liepTot)} (zolang het kanaal liep)`;
  return `${naam} heeft landdata per dag tot en met ${formatDag(laatste)}; de dagen daarna ${tot} ontbreken, dus deze cijfers dekken maar een deel van de periode.`;
}

/** Som per code. Ratio's komen later uit deze totalen, nooit uit een gemiddelde van dagwaarden. */
export function somPerCode(rijen: Iterable<Omit<GeoDagRij, "date">>): GeoAgg[] {
  const m = new Map<string, GeoAgg>();
  for (const r of rijen) {
    const code = (r.code || "").toUpperCase();
    if (!code) continue;
    const a = m.get(code) ?? { code, impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
    a.impressions += r.impressions || 0;
    a.clicks += r.clicks || 0;
    a.cost += r.cost || 0;
    a.conversions += r.conversions || 0;
    a.conversionsValue += r.conversionsValue || 0;
    m.set(code, a);
  }
  return [...m.values()];
}

/** De vroegste dag in een reeks rijen; null als er geen zijn. */
export function eersteDagVan(rijen: readonly { date: string }[] | null | undefined): Dag | null {
  let eerste: Dag | null = null;
  for (const r of rijen ?? []) {
    const d = String(r.date ?? "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (eerste === null || d < eerste)) eerste = d;
  }
  return eerste;
}

/**
 * Wat één kanaal over de periode telde. Google splitst op zijn dagopslag; de andere kanalen tellen
 * alleen per dag (hun dagtabellen bestaan al langer dan de dagopslag van Google).
 */
export function telGeoKanaal(p: DagPeriode, bron: GeoKanaalBron): GeoKanaalTelling {
  const naam = KANAAL_NAAM[bron.kanaal];
  const onbekend = bron.onbekend ? ` ${bron.onbekend} rijen met een onbekend land of staat zijn niet meegeteld.` : "";
  if (bron.kanaal !== "google") {
    if (!bron.dagen || bron.dagen.length === 0) {
      return { kanaal: bron.kanaal, rows: [], label: null, exact: true, opmerking: `${naam} heeft geen landdata.${onbekend}` };
    }
    const rows = somPerCode(bron.dagen.filter((r) => dagIn(r.date.slice(0, 10), p)));
    const gat = rows.length ? gatAanHetEind(naam, bron.dagen, p, bron.actieveDagen) : null;
    return {
      kanaal: bron.kanaal, rows, label: null, exact: true,
      opmerking: rows.length ? (`${gat ?? ""}${onbekend}`.trim() || null) : `${naam} heeft geen landdata in ${formatDagPeriode(p)}.${onbekend}`,
      ...(gat ? { onvolledig: true } : {}),
    };
  }

  const eerste = bron.eersteDag ?? eersteDagVan(bron.dagen);
  const split = splitsOpDagOpslag(p, eerste);
  const delen: GeoDagRij[] = [];
  if (split.dagDeel && bron.dagen) delen.push(...bron.dagen.filter((r) => dagIn(r.date.slice(0, 10), split.dagDeel!)));
  let opmerking: string | null = null;
  if (split.maanden) {
    const maanden = new Set(monthsIn(split.maanden));
    const maandRijen = (bron.maanden ?? []).filter((r) => maanden.has(r.date.slice(0, 7)));
    delen.push(...maandRijen);
    if (maandRijen.length === 0) opmerking = `${naam} heeft geen landdata voor ${formatDagPeriode(split.maandDeel!)}.`;
  }
  // Een gat aan het eind van het dagdeel (de dagrijen houden op); bij een dagdeel zonder enkele rij
  // naast maandrijen ook: dan telde alleen het maanddeel.
  let gat: string | null = null;
  if (split.dagDeel) {
    const dagRijen = bron.dagen ?? [];
    gat = gatAanHetEind(naam, dagRijen, split.dagDeel, bron.actieveDagen);
    if (!gat && delen.length > 0 && laatsteDagIn(dagRijen, split.dagDeel) === null
      && laatsteActieveDag(bron.actieveDagen, split.dagDeel) !== null) {
      gat = `${naam} heeft geen landdata per dag in ${formatDagPeriode(split.dagDeel)}, dus deze cijfers dekken maar een deel van de periode.`;
    }
  }
  const rows = somPerCode(delen);
  if (!rows.length) { opmerking = `${naam} heeft geen landdata in ${formatDagPeriode(p)}.`; gat = null; }
  const tekst = [opmerking, gat].filter(Boolean).join(" ");
  return {
    kanaal: "google", rows, label: split.label, exact: !split.maandenRuimer,
    opmerking: tekst || onbekend.trim() ? `${tekst}${onbekend}`.trim() : null,
    ...(gat ? { onvolledig: true } : {}),
  };
}

// ── De verandering per land ──────────────────────────────────────────────────

export interface GeoVerandering {
  /** (nu - toen) / toen, of null met een reden. */
  pct: number | null;
  reden: string | null;
}

export interface GeoVergelijking {
  /** Per code die nu data heeft. */
  perCode: Map<string, GeoVerandering>;
  /** De kanalen in de verandering. */
  gepaard: GeoDagKanaal[];
  /** Per kanaal dat buiten de verandering valt, waarom. */
  buiten: string[];
}

/**
 * De verandering per land van een metriek, over de kanalen die in BEIDE periodes landdata hebben
 * en in beide periodes exact telden. `waarde` is de metriek uit de totalen (METRICS in
 * use-geo-breakdown.ts), dus ook CTR en CPA komen uit opgetelde totalen.
 */
export function geoVergelijking(
  nu: readonly GeoKanaalTelling[],
  toen: readonly GeoKanaalTelling[],
  waarde: (a: GeoAgg) => number | null,
): GeoVergelijking {
  const gepaard: GeoDagKanaal[] = [];
  const buiten: string[] = [];
  for (const h of nu) {
    if (h.rows.length === 0) continue;
    const naam = KANAAL_NAAM[h.kanaal];
    const v = toen.find((t) => t.kanaal === h.kanaal);
    if (!v || v.rows.length === 0) { buiten.push(`${naam} had in de vergelijkingsperiode geen landdata en telt niet mee in de verandering.`); continue; }
    if (h.onvolledig || v.onvolledig) { buiten.push(`${naam} heeft in een van beide periodes niet over alle dagen landdata; dat is geen eerlijke vergelijking en telt niet mee in de verandering.`); continue; }
    if (!h.exact || !v.exact) { buiten.push(`${naam} telde in een van beide periodes hele maanden in plaats van de gevraagde dagen; dat is geen eerlijke vergelijking en telt niet mee in de verandering.`); continue; }
    gepaard.push(h.kanaal);
  }
  const nuSom = new Map(somPerCode(nu.filter((t) => gepaard.includes(t.kanaal)).flatMap((t) => t.rows)).map((a) => [a.code, a]));
  const toenSom = new Map(somPerCode(toen.filter((t) => gepaard.includes(t.kanaal)).flatMap((t) => t.rows)).map((a) => [a.code, a]));
  const perCode = new Map<string, GeoVerandering>();
  for (const code of new Set(nu.flatMap((t) => t.rows.map((r) => r.code)))) {
    if (!gepaard.length) { perCode.set(code, { pct: null, reden: "geen kanaal met landdata in beide periodes" }); continue; }
    const a = nuSom.get(code);
    const b = toenSom.get(code);
    if (!a) { perCode.set(code, { pct: null, reden: "alleen data van kanalen die niet te vergelijken zijn" }); continue; }
    if (!b) { perCode.set(code, { pct: null, reden: "geen data in de vergelijkingsperiode" }); continue; }
    const x = waarde(a);
    const y = waarde(b);
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) { perCode.set(code, { pct: null, reden: "niet te berekenen in een van beide periodes" }); continue; }
    if (y === 0) { perCode.set(code, { pct: null, reden: "nul in de vergelijkingsperiode" }); continue; }
    perCode.set(code, { pct: (x - y) / y, reden: null });
  }
  return { perCode, gepaard, buiten };
}

/** "+12,4%" of "-3,0%": de verandering zoals de ranglijst hem toont. */
export function formatVerandering(pct: number): string {
  const tekst = new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(pct) * 100);
  return `${pct >= 0 ? "+" : "-"}${tekst}%`;
}
