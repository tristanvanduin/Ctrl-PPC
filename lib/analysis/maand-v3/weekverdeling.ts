// De WEEKVERDELING binnen de focusmaand (ronde 3, onderzoek stap 1; jury maandrun 11 december 2026, punt 5 van "wat een
// senior had gezet").
//
// 81% van de conversiewaarde van november (US$ 3.118 van 3.861) viel in de week van 23 november, en vrijwel al die
// waarde was één webaankoop. De maandanalyse zag dat niet: ads_account_weekly werd geladen, maar zonder waarde, geteld
// vanaf vandaag in plaats van tot het einde van de focusmaand, en niet op het blad. Een getal over een week had dus geen
// id, en de cijferpoort kende het niet.
//
// Hier:
//   - weekFeiten: per HELE week binnen de focusmaand (maandag t/m zondag, de week_start van de sync) de kosten,
//     conversies, waarde, ROAS en CPA, het aandeel van de week in de maand (kosten, conversies, waarde) en de
//     verandering tegenover de week ervoor. Niveau "week", periode de focusmaand (de week hoort bij die maand).
//   - de piekweek: de week met het grootste aandeel van de waarde, als dat aandeel minstens DREMPELS.weekPiekMinAandeel
//     is. En wat die waarde was: per week is er geen uitsplitsing per conversieactie (die tabel bestaat niet), maar als
//     de piekweek meer waarde heeft dan alle andere acties samen in de hele maand, moet het verschil uit de grootste
//     actie komen. Dat "minstens" is een ondergrens die uit de maandcijfers volgt, geen schatting.
//   - weekverdelingSectie: de regels voor de prompt van stap 1, met de ids van het blad.
//
// Een week die over het einde van de maand loopt (30 november t/m 6 december), hoort er niet bij: zijn kosten en waarde
// vallen deels in december. De week die in de maand ervoor begint, ook niet. Zuiver en zonder IO; getest in
// lib/analysis/maand-v3/__weekverdeling_test.ts.

import { metriekenVanTotalen, relatief, type Feit, type Metriek, type Totalen } from "@/lib/eval/cijfercontrole";
import { addDays } from "@/lib/reporting-date";
import { DREMPELS } from "./drempels";
import type { BladFeit, FeitenBlad } from "./feitenblad";

type Rij = Record<string, unknown>;

/** Het aandeel van een week in de focusmaand. */
export const BASIS_WEEK_MAAND = "de maand";
/** De verandering tegenover de week ervoor. */
export const BASIS_WEEK_VORIGE = "de week ervoor";
/** Het deel van de waarde van de piekweek dat minstens uit één conversieactie kwam (een ondergrens). */
export const BASIS_WEEK_UIT_ACTIE = "de waarde van de week, minstens uit";
/** De conversies en de waarde van een conversieactie in de hele focusmaand (bij de piekweek). */
export const BASIS_ACTIE_IN_MAAND = "in de hele maand (alle campagnes)";
/**
 * Onder dit aantal conversies van de actie in de hele maand is de piek "een paar losse conversies, stuur er niet op"
 * (review ronde 3, K2). Daarboven (een Black Friday-week met 15 aankopen van 43) is het gewoon een piekweek, zonder die
 * instructie. Herkomst: eigen afleiding; 1 of 2 orders zijn toeval, de lat van de jury (1,1 aankoop) ligt eronder.
 */
export const PIEK_LOSSE_CONVERSIES_MAX = 3;

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();

/** "2026-11-23 t/m 2026-11-29": de naam van een week op het blad (het niveau zegt al "week"). */
export function weekNaam(weekStart: string): string {
  const begin = weekStart.slice(0, 10);
  return `${begin} t/m ${addDays(begin, 6)}`;
}

/** De laatste dag van "JJJJ-MM". */
function laatsteDag(maand: string): string {
  return new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5, 7)), 0)).toISOString().slice(0, 10);
}

/** De hele weken (week_start .. +6) binnen de focusmaand, op datum, opgeteld per week_start. */
export function weekenInMaand(weken: readonly Rij[], focusMaand: string): Array<{ start: string; t: Totalen }> {
  const eerste = `${focusMaand}-01`, laatste = laatsteDag(focusMaand);
  const per = new Map<string, Totalen>();
  for (const r of weken) {
    const start = s(r.week_start).slice(0, 10);
    if (!start || start < eerste || addDays(start, 6) > laatste) continue;
    const t = per.get(start) ?? { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    t.kosten += n(r.cost); t.conversies += n(r.conversions); t.waarde += n(r.conversions_value);
    t.klikken += n(r.clicks); t.vertoningen += n(r.impressions);
    per.set(start, t);
  }
  return [...per.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([start, t]) => ({ start, t }));
}

const WEEK_METRIEKEN: ReadonlySet<Metriek> = new Set<Metriek>(["kosten", "conversies", "waarde", "klikken", "roas", "cpa"]);
const AANDEEL_METRIEKEN: ReadonlyArray<"kosten" | "conversies" | "waarde"> = ["kosten", "conversies", "waarde"];

export interface Piekweek {
  start: string;
  naam: string;
  /** Aandeel van de waarde van de maand (0-100). */
  aandeelWaarde: number;
  aandeelKosten: number;
  /** De grootste conversieactie van de maand als zij minstens de helft van de waarde van de piekweek moet zijn. */
  actie: { naam: string; minstensAandeel: number; conversies: number; waarde: number } | null;
}

/**
 * De week met het grootste aandeel van de waarde van de maand, als dat minstens DREMPELS.weekPiekMinAandeel is; null
 * als de maand geen waarde heeft of geen week eruit springt. `actieMaanden`: ads_conversion_action_monthly (alleen de
 * focusmaand telt).
 */
export function piekweek(weken: readonly Rij[], maandTotaal: Totalen | null, focusMaand: string, actieMaanden: readonly Rij[] = []): Piekweek | null {
  if (!maandTotaal || !(maandTotaal.waarde > 0)) return null;
  const binnen = weekenInMaand(weken, focusMaand);
  if (binnen.length < 2) return null;
  const top = [...binnen].sort((a, b) => b.t.waarde - a.t.waarde || a.start.localeCompare(b.start))[0];
  const aandeelWaarde = (top.t.waarde / maandTotaal.waarde) * 100;
  if (aandeelWaarde < DREMPELS.weekPiekMinAandeel) return null;
  // Per actie in de focusmaand (de kolom Conversies: wat meetelt).
  const perActie = new Map<string, { c: number; w: number }>();
  for (const r of actieMaanden) {
    if (s(r.month).slice(0, 7) !== focusMaand) continue;
    const naam = s(r.conversion_action_name);
    if (!naam) continue;
    const a = perActie.get(naam) ?? { c: 0, w: 0 };
    a.c += n(r.conversions); a.w += n(r.conversions_value);
    perActie.set(naam, a);
  }
  let actie: Piekweek["actie"] = null;
  const grootste = [...perActie.entries()].sort((a, b) => b[1].w - a[1].w || a[0].localeCompare(b[0]))[0];
  if (grootste && grootste[1].w > 0) {
    const anderen = [...perActie.values()].reduce((x, a) => x + a.w, 0) - grootste[1].w;
    // Zonder andere acties met waarde is "minstens 100% uit deze actie" altijd waar en zegt het niets (review ronde 3, K2).
    if (anderen <= 0) return { start: top.start, naam: weekNaam(top.start), aandeelWaarde, aandeelKosten: maandTotaal.kosten > 0 ? (top.t.kosten / maandTotaal.kosten) * 100 : 0, actie: null };
    // De piekweek kan uit de andere acties hoogstens hun hele maandwaarde halen; de rest komt uit de grootste.
    const minstens = Math.min(grootste[1].w, top.t.waarde - anderen);
    const deel = (minstens / top.t.waarde) * 100;
    if (deel >= 50) actie = { naam: grootste[0], minstensAandeel: deel, conversies: grootste[1].c, waarde: grootste[1].w };
  }
  return { start: top.start, naam: weekNaam(top.start), aandeelWaarde, aandeelKosten: maandTotaal.kosten > 0 ? (top.t.kosten / maandTotaal.kosten) * 100 : 0, actie };
}

/**
 * De weekfeiten voor het blad (opgeslagen feiten, niveau "week", periode de focusmaand). `weken` mag de weken vóór de
 * maand bevatten (voor de verandering van de eerste week); alleen de hele weken binnen de maand krijgen feiten.
 */
export function weekFeiten(weken: readonly Rij[], maandTotaal: Totalen | null, focusMaand: string, actieMaanden: readonly Rij[] = []): Feit[] {
  const uit: Feit[] = [];
  const alle = new Map<string, Totalen>();
  for (const r of weken) {
    const start = s(r.week_start).slice(0, 10);
    if (!start) continue;
    const t = alle.get(start) ?? { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    t.kosten += n(r.cost); t.conversies += n(r.conversions); t.waarde += n(r.conversions_value);
    t.klikken += n(r.clicks); t.vertoningen += n(r.impressions);
    alle.set(start, t);
  }
  for (const { start, t } of weekenInMaand(weken, focusMaand)) {
    const f0 = { niveau: "week" as const, naam: weekNaam(start), periode: focusMaand };
    for (const [metriek, soort, w] of metriekenVanTotalen(t)) {
      if (w !== null && WEEK_METRIEKEN.has(metriek)) uit.push({ ...f0, soort, metriek, relatie: "waarde", waarde: w });
    }
    if (maandTotaal) {
      for (const m of AANDEEL_METRIEKEN) {
        if (maandTotaal[m] > 0) uit.push({ ...f0, soort: "percentage", metriek: m, relatie: "aandeel", waarde: (t[m] / maandTotaal[m]) * 100, basis: BASIS_WEEK_MAAND });
      }
    }
    const vorig = alle.get(addDays(start, -7));
    if (vorig) {
      for (const m of AANDEEL_METRIEKEN) {
        const r = relatief(t[m], vorig[m]);
        if (r !== null) uit.push({ ...f0, soort: "percentage", metriek: m, relatie: "verschil", waarde: r, basis: BASIS_WEEK_VORIGE });
      }
    }
  }
  const piek = piekweek(weken, maandTotaal, focusMaand, actieMaanden);
  if (piek?.actie) {
    uit.push({ niveau: "week", naam: piek.naam, periode: focusMaand, soort: "percentage", metriek: "waarde", relatie: "aandeel", waarde: piek.actie.minstensAandeel, basis: `${BASIS_WEEK_UIT_ACTIE} ${piek.actie.naam}` });
    const a0 = { niveau: "conversieactie" as const, naam: piek.actie.naam, periode: focusMaand, relatie: "waarde" as const, basis: BASIS_ACTIE_IN_MAAND };
    uit.push({ ...a0, soort: "aantal", metriek: "conversies", waarde: piek.actie.conversies });
    uit.push({ ...a0, soort: "bedrag", metriek: "waarde", waarde: piek.actie.waarde });
  }
  return uit;
}

const id = (f: BladFeit | undefined): string => (f ? `{${f.id}}` : "onbekend");

/**
 * De sectie "Weekverdeling" voor stap 1: per hele week de kosten, de waarde en hun aandeel in de maand (als ids van het
 * blad), en de piekweek met wat die waarde was. Leeg als het blad geen weekfeiten heeft.
 */
export function weekverdelingSectie(blad: FeitenBlad, weken: readonly Rij[], actieMaanden: readonly Rij[] = []): string {
  const wf = blad.feiten.filter((f) => f.niveau === "week");
  if (wf.length === 0) return "";
  const vind = (naam: string, metriek: Metriek, relatie: Feit["relatie"], basis?: string) =>
    wf.find((f) => f.naam === naam && f.metriek === metriek && f.relatie === relatie && (basis === undefined ? !f.basis : f.basis === basis));
  const namen = [...new Set(wf.map((f) => f.naam))].sort();
  const regels = namen.map((naam) =>
    `- week ${naam}: kosten ${id(vind(naam, "kosten", "waarde"))} (${id(vind(naam, "kosten", "aandeel", BASIS_WEEK_MAAND))} van de maand), conversiewaarde ${id(vind(naam, "waarde", "waarde"))} (${id(vind(naam, "waarde", "aandeel", BASIS_WEEK_MAAND))} van de maand), conversies ${id(vind(naam, "conversies", "waarde"))}`);
  const account = blad.feiten.find((f) => f.niveau === "account" && f.naam === "account" && f.periode === blad.focusMaand && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis);
  const maandTotaal: Totalen | null = account ? totalenVanBlad(blad) : null;
  const piek = piekweek(weken, maandTotaal, blad.focusMaand, actieMaanden);
  const piekRegels: string[] = [];
  if (piek) {
    piekRegels.push(`Piekweek: week ${piek.naam} bracht ${id(vind(piek.naam, "waarde", "aandeel", BASIS_WEEK_MAAND))} van de conversiewaarde van de maand, tegen ${id(vind(piek.naam, "kosten", "aandeel", BASIS_WEEK_MAAND))} van de kosten.`);
    if (piek.actie) {
      const a = blad.feiten.filter((f) => f.niveau === "conversieactie" && f.naam === piek.actie!.naam && f.basis === BASIS_ACTIE_IN_MAAND);
      piekRegels.push(`Wat die waarde was: minstens ${id(vind(piek.naam, "waarde", "aandeel", `${BASIS_WEEK_UIT_ACTIE} ${piek.actie.naam}`))} van de waarde van die week kwam uit de conversieactie ${piek.actie.naam} (in de hele maand ${id(a.find((f) => f.metriek === "conversies"))} conversies, ${id(a.find((f) => f.metriek === "waarde"))} waarde): de andere acties samen hadden in de hele maand minder waarde dan deze week.${piek.actie.conversies < PIEK_LOSSE_CONVERSIES_MAX ? ` Noem de piek dus als ${piek.actie.conversies < 2 ? "één losse conversie" : "een paar losse conversies"}, niet als een trend, en stuur er niet op.` : ""}`);
    }
  }
  return [
    "## Weekverdeling binnen de maand (account, hele weken maandag t/m zondag; berekend)",
    "Alleen hele weken binnen de maand; een week die over het begin of einde van de maand loopt, staat er niet in. Er is geen weekdata per campagne of per conversieactie.",
    "Noem een week als \"week 2026-11-23\" (de maandag) of \"de week van 23 november\"; noem geen weeknummer en geen week die hier niet staat.",
    ...regels,
    ...piekRegels,
  ].join("\n");
}

/** De totalen van het account in de focusmaand, van het blad. */
function totalenVanBlad(blad: FeitenBlad): Totalen {
  const w = (m: Metriek) => blad.feiten.find((f) => f.niveau === "account" && f.naam === "account" && f.periode === blad.focusMaand && f.metriek === m && f.relatie === "waarde" && !f.basis)?.waarde ?? 0;
  return { kosten: w("kosten"), conversies: w("conversies"), waarde: w("waarde"), klikken: w("klikken"), vertoningen: w("vertoningen") };
}
