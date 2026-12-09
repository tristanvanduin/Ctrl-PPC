/**
 * De meetcontrole van de Second Opinion: klopt de meting, en verdient het account zijn geld terug?
 *
 * WAAROM
 *
 * De audit van 8 december 2026 op Meubelvoorbeeld.com telde zoektermen en matchtypes, en miste het
 * grootste probleem van het account: over de laatste 12 volle maanden (dec 2025 t/m nov 2026)
 * $323.318 kosten tegen $268.677 geregistreerde waarde, een ROAS van 0,83. De waarde per conversie
 * sprong per maand van $8 naar $1.256 (oktober $87.692 waarde, november $3.861 bij vergelijkbare
 * conversies), en de CPA was van ~$208 naar ~$440 gegaan. Een audit die daar niets over zegt, kijkt
 * naar de inrichting van een account waarvan de meting zelf niet deugt.
 *
 * Deze controle is deterministisch en leest alleen ads_account_monthly. Hij levert een kopregel
 * (12 maanden en het jaar daarvoor) voor bovenaan de audit en de PDF, en een oordeel voor
 * controlepunt #50. Een Onvoldoende hier begrenst het eindoordeel (types.ts, computeExecutiveSummary).
 */

import { median } from "../util/stats";
import { safeDiv } from "../util/math";
import { formatRoas } from "../forecast-format";
import type { AuditScore } from "./types";
import { maandBereik } from "./venster";

export interface MaandRij {
  month: string;
  cost: number | string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
}

/** Een bedrag als tekst; de aanroeper kiest de valuta. */
export type Geld = (bedrag: number) => string;

/** Onder dit aantal volle maanden zegt een trend niets. */
export const MEETCONTROLE_MIN_MAANDEN = 6;
/** Een maand telt mee voor de waarde per conversie vanaf zoveel conversies. */
export const MIN_CONVERSIES_PER_MAAND = 5;
/** Een maand wijkt af als zijn waarde per conversie meer dan deze factor van de mediaan ligt. */
export const WAARDE_SPREIDING_FACTOR = 3;
/** Vanaf zoveel afwijkende maanden is de waardemeting niet betrouwbaar. */
export const WAARDE_AFWIJKENDE_MAANDEN = 3;
/** Een CPA die met deze factor of meer stijgt (laatste drie maanden tegen de eerste drie). */
export const CPA_STIJGING_FACTOR = 1.5;

export interface Meetcontrole {
  score: AuditScore;
  comments: string;
  confidence: "high" | "medium" | "low";
  /** Eén regel voor bovenaan de audit en de PDF; null zonder data. */
  kopregel: string | null;
  bevindingen: string[];
  cijfers: {
    maanden12: number;
    kosten12: number;
    waarde12: number;
    conversies12: number;
    roas12: number | null;
    cpa12: number | null;
    maandenVorigJaar: number;
    roasVorigJaar: number | null;
    cpaVorigJaar: number | null;
    cpaEerste3: number | null;
    cpaLaatste3: number | null;
    waardePerConversie: { min: number; max: number; mediaan: number; afwijkend: number; maanden: number } | null;
  };
}

const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

function plusMaanden(maand: string, delta: number): string {
  const [j, m] = maand.slice(0, 10).split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function som(rijen: readonly MaandRij[]) {
  return rijen.reduce((s, r) => ({ kosten: s.kosten + n(r.cost), conversies: s.conversies + n(r.conversions), waarde: s.waarde + n(r.conversions_value) }), { kosten: 0, conversies: 0, waarde: 0 });
}

function procent(ratio: number): string {
  return `${ratio >= 0 ? "+" : ""}${Math.round(ratio * 100)}%`;
}

/**
 * @param rijen      ads_account_monthly van de klant (alle maanden die er zijn)
 * @param eindMaand  de laatste volle maand van het venster ("2026-11-01"); de lopende maand telt nooit mee
 * @param ecommerce  verkoopt het account online (Shopping/PMax of geregistreerde waarde)? Dan tellen ROAS en waarde per conversie.
 */
export function meetcontrole(rijen: readonly MaandRij[], eindMaand: string | null, ecommerce: boolean, geld: Geld): Meetcontrole {
  const leeg: Meetcontrole["cijfers"] = {
    maanden12: 0, kosten12: 0, waarde12: 0, conversies12: 0, roas12: null, cpa12: null,
    maandenVorigJaar: 0, roasVorigJaar: null, cpaVorigJaar: null, cpaEerste3: null, cpaLaatste3: null, waardePerConversie: null,
  };
  if (!eindMaand) {
    return { score: "Niet beoordeeld", comments: "Geen volle maand met accountcijfers; de meting is niet te toetsen.", confidence: "low", kopregel: null, bevindingen: [], cijfers: leeg };
  }

  const perMaand = new Map(rijen.map((r) => [r.month.slice(0, 10), r]));
  const begin12 = plusMaanden(eindMaand, -11);
  const venster12 = [...perMaand.keys()].filter((m) => m >= begin12 && m <= eindMaand).sort().map((m) => perMaand.get(m)!);
  const beginVJ = plusMaanden(eindMaand, -23);
  const eindVJ = plusMaanden(eindMaand, -12);
  const vorigJaar = [...perMaand.keys()].filter((m) => m >= beginVJ && m <= eindVJ).sort().map((m) => perMaand.get(m)!);

  const t12 = som(venster12);
  const tVJ = som(vorigJaar);
  const roas12 = safeDiv(t12.waarde, t12.kosten);
  const cpa12 = safeDiv(t12.kosten, t12.conversies);
  const volledigVJ = vorigJaar.length === 12;
  const roasVJ = volledigVJ ? safeDiv(tVJ.waarde, tVJ.kosten) : null;
  const cpaVJ = volledigVJ ? safeDiv(tVJ.kosten, tVJ.conversies) : null;

  const bereik12 = venster12.length > 0 ? maandBereik(venster12[0].month, venster12[venster12.length - 1].month) : "";
  const delen12 = [`Laatste ${venster12.length} volle maanden (${bereik12}): kosten ${geld(t12.kosten)}`];
  if (ecommerce) delen12.push(`waarde ${geld(t12.waarde)}`, `ROAS ${roas12 == null ? "onbekend" : formatRoas(roas12)}`);
  delen12.push(`CPA ${cpa12 == null ? "onbekend" : geld(cpa12)}`);
  const vjDeel = volledigVJ
    ? `Jaar daarvoor: ${ecommerce ? `ROAS ${roasVJ == null ? "onbekend" : formatRoas(roasVJ)}, ` : ""}CPA ${cpaVJ == null ? "onbekend" : geld(cpaVJ)}.`
    : `Jaar daarvoor: ${vorigJaar.length} van 12 maanden gesynchroniseerd, geen vergelijking.`;
  const kopregel = venster12.length > 0 ? `${delen12.join(", ")}. ${vjDeel}` : null;

  const cijfers: Meetcontrole["cijfers"] = {
    ...leeg,
    maanden12: venster12.length, kosten12: t12.kosten, waarde12: t12.waarde, conversies12: t12.conversies,
    roas12, cpa12, maandenVorigJaar: vorigJaar.length, roasVorigJaar: roasVJ, cpaVorigJaar: cpaVJ,
  };

  if (venster12.length < MEETCONTROLE_MIN_MAANDEN) {
    return {
      score: "Niet beoordeeld",
      comments: `Pas ${venster12.length} volle maand(en) met accountcijfers; voor een meetcontrole zijn er minstens ${MEETCONTROLE_MIN_MAANDEN} nodig.${kopregel ? ` ${kopregel}` : ""}`,
      confidence: "low", kopregel, bevindingen: [], cijfers,
    };
  }

  const bevindingen: string[] = [];

  // 1. Rendement: dekt de geregistreerde omzet de kosten?
  if (ecommerce && roas12 != null && roas12 < 1) {
    bevindingen.push(`De ROAS over ${bereik12} is ${formatRoas(roas12)}: de geregistreerde waarde (${geld(t12.waarde)}) dekt de advertentiekosten (${geld(t12.kosten)}) niet.`);
  }

  // 2. De waardemeting: wisselt de waarde per conversie zo sterk dat de meting niet deugt?
  if (ecommerce) {
    const wpc = venster12
      .filter((r) => n(r.conversions) >= MIN_CONVERSIES_PER_MAAND)
      .map((r) => n(r.conversions_value) / n(r.conversions));
    const med = median(wpc);
    if (med != null && med > 0 && wpc.length >= MEETCONTROLE_MIN_MAANDEN) {
      const afwijkend = wpc.filter((w) => w > med * WAARDE_SPREIDING_FACTOR || w < med / WAARDE_SPREIDING_FACTOR).length;
      const min = Math.min(...wpc);
      const max = Math.max(...wpc);
      cijfers.waardePerConversie = { min, max, mediaan: med, afwijkend, maanden: wpc.length };
      if (afwijkend >= WAARDE_AFWIJKENDE_MAANDEN) {
        bevindingen.push(`De waarde per conversie loopt per maand van ${geld(min)} tot ${geld(max)} (mediaan ${geld(med)}); ${afwijkend} van ${wpc.length} maanden wijken meer dan factor ${WAARDE_SPREIDING_FACTOR} af. Zo'n spreiding wijst op een kapotte of wisselende waardemeting, niet op echte vraag: controleer welke conversieactie de waarde levert.`);
      }
    }
  }

  // 3. De CPA-trend: de laatste drie volle maanden tegen de eerste drie van het jaarvenster.
  if (venster12.length >= MEETCONTROLE_MIN_MAANDEN) {
    const eerste = venster12.slice(0, 3);
    const laatste = venster12.slice(-3);
    const se = som(eerste);
    const sl = som(laatste);
    const cpaE = safeDiv(se.kosten, se.conversies);
    const cpaL = safeDiv(sl.kosten, sl.conversies);
    cijfers.cpaEerste3 = cpaE;
    cijfers.cpaLaatste3 = cpaL;
    if (cpaE != null && cpaL != null && cpaL >= cpaE * CPA_STIJGING_FACTOR) {
      bevindingen.push(`De CPA steeg van ${geld(cpaE)} (${maandBereik(eerste[0].month, eerste[2].month)}) naar ${geld(cpaL)} (${maandBereik(laatste[0].month, laatste[2].month)}), ${procent(cpaL / cpaE - 1)}.`);
    }
  }

  if (bevindingen.length > 0) {
    return { score: "Onvoldoende", comments: bevindingen.join(" "), confidence: "high", kopregel, bevindingen, cijfers };
  }
  const goed = [
    ecommerce && roas12 != null ? `ROAS over ${bereik12} ${formatRoas(roas12)}` : null,
    ecommerce && cijfers.waardePerConversie ? "waarde per conversie stabiel" : null,
    cijfers.cpaLaatste3 != null ? `CPA-trend binnen factor ${CPA_STIJGING_FACTOR}` : null,
  ].filter(Boolean);
  return { score: "Goed", comments: `Geen meetafwijkingen: ${goed.join(", ")}.`, confidence: "medium", kopregel, bevindingen, cijfers };
}
