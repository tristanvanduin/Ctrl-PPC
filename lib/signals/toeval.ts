// Is een tekort aan conversies in een segment (een weekdag, een dagdeel) meer dan toeval?
//
// De weekdag-detector noemde een dag "structureel duur" zodra zijn CPA 1,6 keer het gemiddelde
// was. Bij 20 tot 40 conversies over acht weken gebeurt dat in ongeveer 80% van de gevallen op een
// account ZONDER enig weekdageffect: met drie tot zes conversies per weekdag is een dag met de helft
// daarvan gewoon pech. De route zette zo'n verhaal als voorstel in de wachtrij, en wie het opvolgde
// haalde budget weg van een willekeurige dag.
//
// De toets hier: als elke euro dezelfde kans op een conversie heeft, verwacht een segment
// (totaal conversies x zijn aandeel in de besteding) conversies. Het aantal dat hij werkelijk
// kreeg is dan ongeveer Poisson-verdeeld rond die verwachting. Pas als de kans op zo weinig of
// minder conversies kleiner is dan de significantiegrens, gecorrigeerd voor het aantal segmenten
// dat getoetst wordt (Bonferroni: wie zeven weekdagen bekijkt, vindt anders bijna altijd wel een
// "dure"), is het tekort meer dan toeval. Daarnaast een minimumvolume: onder de tien verwachte
// conversies per segment is er geen toets die iets zegt.

import { DREMPELS } from "@/lib/analysis/maand-v3/drempels";

/** Onder dit aantal verwachte conversies in een segment is er geen uitspraak mogelijk. */
export const MIN_VERWACHTE_CONVERSIES = 10;
/** De kans op een vals alarm over alle getoetste segmenten samen. */
export const SIGNIFICANTIE = 0.05;

/** P(X <= k) voor X ~ Poisson(lambda), in log-ruimte zodat lambda in de honderden niet onderloopt. */
export function poissonKansHoogstens(k: number, lambda: number): number {
  if (!(lambda > 0)) return 1;
  const kk = Math.floor(k);
  if (kk < 0) return 0;
  let logTerm = -lambda; // log P(X = 0)
  let som = Math.exp(logTerm);
  for (let i = 1; i <= kk; i++) {
    logTerm += Math.log(lambda) - Math.log(i);
    som += Math.exp(logTerm);
  }
  return Math.min(1, som);
}

export interface ToevalToets {
  /** Verwachte conversies als het segment converteerde zoals de rest. */
  verwacht: number;
  /** De kans op zo weinig (of minder) conversies bij toeval. */
  p: number;
  /** Genoeg volume om iets te zeggen. */
  genoegVolume: boolean;
  /** Genoeg volume en p onder de gecorrigeerde grens. */
  significant: boolean;
}

/**
 * Toetst of een segment structureel te weinig conversies kreeg voor zijn besteding.
 *
 * @param conversies     wat het segment kreeg
 * @param bestedingAandeel zijn aandeel in de totale besteding (0..1)
 * @param totaalConversies alle conversies samen
 * @param aantalToetsen  hoeveel segmenten er getoetst worden (voor de correctie)
 */
export function toetsTekort(conversies: number, bestedingAandeel: number, totaalConversies: number, aantalToetsen: number): ToevalToets {
  const verwacht = totaalConversies * bestedingAandeel;
  const genoegVolume = verwacht >= MIN_VERWACHTE_CONVERSIES;
  const p = poissonKansHoogstens(conversies, verwacht);
  const grens = SIGNIFICANTIE / Math.max(1, aantalToetsen);
  return { verwacht, p, genoegVolume, significant: genoegVolume && p < grens };
}

// ── Voor en na een wijziging, en twee advertenties (beslisbomen, eigenaar vraag 20, 10 dec 2026: keuze B) ──
//
// Terugdraaien pas als de CPA na de evaluatieperiode meer dan het toeval boven die van vóór de wijziging ligt; een
// advertentietest wijst alleen een winnaar aan bij minstens 20% verschil in CTR (DREMPELS.ctrMinVerschil) dat buiten
// het toeval valt. Anders: "nog niet te zeggen".

/**
 * Eenzijdig 95%: z = 1,645. Eigen afleiding: de standaardnormale verdeling, P(Z > 1,645) = 5%, dezelfde grens als
 * SIGNIFICANTIE hierboven.
 */
export const Z_EENZIJDIG_95 = 1.645;

export interface VerhoudingToets {
  /** CPA na / CPA voor; null als een kant geen conversies of geen kosten heeft. */
  factor: number | null;
  /** Hoger dan toeval: de CPA na de wijziging ligt aantoonbaar boven die van ervoor. */
  buitenToeval: boolean;
  oordeel: "hoger_buiten_toeval" | "binnen_toeval" | "nog_niet_te_zeggen";
}

/**
 * Is de CPA na een wijziging meer dan toeval hoger dan ervoor? Eigen afleiding: conversies per euro als Poisson-
 * intensiteit; de log-verhouding van twee Poisson-tellingen heeft standaardfout sqrt(1/a + 1/b); hoger buiten toeval
 * als log(CPA na / CPA voor) - 1,645 x SE > 0. Bij 30 tegen 30 conversies is dat vanaf een factor ~1,53: het
 * "ongeveer 1,5x" van vraag 20. Zonder conversies NA de wijziging: de Poisson-kans op nul bij de verwachting van ervoor
 * (verwacht = conversies voor x kosten na / kosten voor) moet onder 5% liggen. Zonder conversies of kosten ervoor:
 * nog niet te zeggen.
 */
export function verhoudingBuitenToeval(v: { convVoor: number; kostenVoor: number; convNa: number; kostenNa: number }): VerhoudingToets {
  if (!(v.convVoor > 0) || !(v.kostenVoor > 0) || !(v.kostenNa > 0)) return { factor: null, buitenToeval: false, oordeel: "nog_niet_te_zeggen" };
  if (!(v.convNa > 0)) {
    const verwacht = (v.convVoor * v.kostenNa) / v.kostenVoor;
    const buiten = poissonKansHoogstens(0, verwacht) < SIGNIFICANTIE;
    return { factor: null, buitenToeval: buiten, oordeel: buiten ? "hoger_buiten_toeval" : "nog_niet_te_zeggen" };
  }
  const factor = (v.kostenNa / v.convNa) / (v.kostenVoor / v.convVoor);
  const se = Math.sqrt(1 / v.convVoor + 1 / v.convNa);
  const buiten = Math.log(factor) - Z_EENZIJDIG_95 * se > 0;
  return { factor, buitenToeval: buiten, oordeel: buiten ? "hoger_buiten_toeval" : "binnen_toeval" };
}

export interface CtrToets {
  /** Het relatieve verschil in CTR in procent (hoogste tegen laagste); null zonder vertoningen. */
  verschilPct: number | null;
  winnaar: "A" | "B" | null;
  oordeel: "buiten_toeval" | "onder_drempel" | "nog_niet_te_zeggen";
}

/**
 * Wint advertentie A of B op CTR? Eigenaar, vraag 20 (10 dec 2026): minstens `minVerschilPct` (20%) relatief verschil,
 * EN buiten het toeval. Eigen afleiding voor het toeval: de z-toets voor twee proporties met gepoolde p, eenzijdig 95%.
 * Onder het verschil: "onder_drempel"; wel het verschil maar binnen toeval (te weinig vertoningen): "nog niet te zeggen".
 */
export function ctrVerschilBuitenToeval(v: { klikA: number; vertA: number; klikB: number; vertB: number }, minVerschilPct: number = DREMPELS.ctrMinVerschil): CtrToets {
  if (!(v.vertA > 0) || !(v.vertB > 0)) return { verschilPct: null, winnaar: null, oordeel: "nog_niet_te_zeggen" };
  const a = v.klikA / v.vertA, b = v.klikB / v.vertB;
  const hoog = Math.max(a, b), laag = Math.min(a, b);
  if (!(hoog > 0)) return { verschilPct: 0, winnaar: null, oordeel: "onder_drempel" };
  const verschilPct = laag > 0 ? (hoog / laag - 1) * 100 : Infinity;
  if (verschilPct < minVerschilPct) return { verschilPct, winnaar: null, oordeel: "onder_drempel" };
  const p = (v.klikA + v.klikB) / (v.vertA + v.vertB);
  const se = Math.sqrt(p * (1 - p) * (1 / v.vertA + 1 / v.vertB));
  const z = se > 0 ? (hoog - laag) / se : 0;
  if (z <= Z_EENZIJDIG_95) return { verschilPct, winnaar: null, oordeel: "nog_niet_te_zeggen" };
  return { verschilPct, winnaar: a > b ? "A" : "B", oordeel: "buiten_toeval" };
}

// ── Bewijs voor "kost geld, levert niets op" (beslisbomen, eigenaar vraag 5, 10 dec 2026: keuze B) ──
//
// Eén lat overal: als elke euro converteert zoals de referentie (het doel van de klant, anders de gemeten CPA van het
// account, nooit de afgeleide band), verwacht een post lambda = kosten / referentie-CPA conversies. Bewijs dat hij
// minder oplevert: de kans op zo weinig of minder conversies bij die verwachting is kleiner dan `maxKans` (5%).

export interface BewijsToets {
  /** Verwachte conversies bij de referentie-CPA; null zonder referentie. */
  lambda: number | null;
  /** P(X <= conversies | lambda); null zonder referentie. */
  p: number | null;
  /** "bewijs": meer dan toeval; "volgen": nog binnen toeval; "geen_referentie": geen doel en geen gemeten CPA. */
  oordeel: "bewijs" | "volgen" | "geen_referentie";
}

/**
 * Eigen afleiding: bij 0 conversies is P(X = 0) = e^-lambda < 5% vanaf lambda = 3 (e^-3 = 4,98%), dus vanaf 3x de
 * referentie-CPA aan kosten: het getal van de eigenaar (vraag 5, B). Bij 1 tot 3 conversies (en daarboven) dezelfde
 * rekenregel: P(X <= k | lambda) < 5% (bij 1 conversie vanaf ~4,74x, bij 3 vanaf ~7,75x). Gebroken conversies
 * (datagedreven attributie) worden AFGEROND op het dichtstbijzijnde hele getal: 0,9 conversie telt als 1, 11,17 als 11.
 * Eigen afleiding (review correctheid, punt 10): naar beneden afronden maakte bewijs te makkelijk (0,9 conversie bij 3,2x
 * was "bewijs"); altijd naar boven schuift elke post tot een hele conversie de gunstige kant op, ook 11,03. Afronden is
 * zonder voorkeur in beide richtingen en hooguit een halve conversie ernaast.
 */
export function bewijsZonderOpbrengst(v: { kosten: number; conversies: number; referentieCpa: number | null }, maxKans = SIGNIFICANTIE): BewijsToets {
  if (v.referentieCpa === null || !(v.referentieCpa > 0) || !Number.isFinite(v.referentieCpa)) return { lambda: null, p: null, oordeel: "geen_referentie" };
  const lambda = Math.max(0, v.kosten) / v.referentieCpa;
  const p = poissonKansHoogstens(Math.round(Math.max(0, v.conversies)), lambda);
  return { lambda, p, oordeel: p < maxKans ? "bewijs" : "volgen" };
}
