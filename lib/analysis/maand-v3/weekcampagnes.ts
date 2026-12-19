// De WEEKTABEL PER CAMPAGNE en de PIEKPARAGRAAF van de maandanalyse (besluit eigenaar 13 december 2026; jury maandrun
// 12 december, verbeterpunt 7).
//
// De prompt zei in stap 1, 7 en 9: "Er is geen weekdata per campagne" (GEEN_WEEKDATA_INSTRUCTIE). Dat was niet waar:
// ads_campaign_daily had 12.775 rijen van december 2023 tot de dag van de run, en november telde daarin precies de
// maandkosten. De Black Friday-week stond daardoor nergens met cijfers in, terwijl de senior hem als eerste noemde:
//
//   week van 23 november 2026: kosten +52% op de week ervoor, 18,4 conversies; dezelfde week in 2025: 39,8 conversies.
//
// Hier, uit de dagrijen (zuiver, zonder IO):
//   - dagdekking: dekken de dagrijen de hele weken van de focusmaand? Nee: geen weektabel, de instructie blijft.
//   - weekCampagneFeiten: per campagne en per HELE week binnen de focusmaand (maandag t/m zondag) kosten, klikken en
//     conversies; dezelfde week vorig jaar (52 weken eerder, dus dezelfde weekdag) als de dagrijen hem hebben; per account
//     de week vorig jaar en de verandering tegenover die week. Niveau "week" met de campagne erbij, zodat de cijferpoort
//     elk getal uit de tabel kent.
//   - weekCampagneSectie: de tabel voor de prompt (met ids van het blad) en een vaste piekparagraaf: de week met de
//     hoogste kosten, tegen de week ervoor en dezelfde week vorig jaar.
//
// Een week die over het begin of einde van de maand loopt, hoort er niet bij (zoals weekverdeling.ts): zijn kosten vallen
// deels in een andere maand. Getest in lib/analysis/maand-v3/__weekcampagnes_test.ts.

import type { Feit } from "@/lib/eval/cijfercontrole";
import { relatief } from "@/lib/eval/cijfercontrole";
import { addDays } from "@/lib/reporting-date";
import type { BladFeit, FeitenBlad } from "./feitenblad";
import { BASIS_WEEK_VORIGE, weekNaam } from "./weekverdeling";

type Rij = Record<string, unknown>;

/** De verandering tegenover dezelfde week een jaar eerder (52 weken: dezelfde weekdag). */
export const BASIS_WEEK_VORIG_JAAR = "dezelfde week vorig jaar";
/** Een jaar terug in hele weken: dezelfde weekdag, zodat Black Friday tegen Black Friday staat. */
export const WEEK_JAAR_DAGEN = 364;
/** Hoeveel campagnes de weektabel toont (de duurste van de maand); de rest staat als "overige campagnes". */
export const MAX_WEEK_CAMPAGNES = 12;
export const OVERIGE = "overige campagnes";

const n = (v: unknown): number => { const x = typeof v === "number" ? v : Number(v); return Number.isFinite(x) ? x : 0; };
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();

/** De waarde staat er alleen voor de ROAS per week (diagnose-feiten.ts, weekRoasFeiten); de weektabel zelf toont hem niet. */
interface Som { kosten: number; klikken: number; conversies: number; waarde: number }
const nul = (): Som => ({ kosten: 0, klikken: 0, conversies: 0, waarde: 0 });
const plus = (a: Som, r: Rij) => { a.kosten += n(r.cost); a.klikken += n(r.clicks); a.conversies += n(r.conversions); a.waarde += n(r.conversions_value); };

const laatsteDag = (maand: string) => new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5, 7)), 0)).toISOString().slice(0, 10);
const weekdag = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 = zondag

/** De maandagen van de hele weken binnen de focusmaand. */
export function heleWeken(focusMaand: string): string[] {
  const eerste = `${focusMaand}-01`, laatste = laatsteDag(focusMaand);
  let d = eerste;
  while (weekdag(d) !== 1) d = addDays(d, 1);
  const uit: string[] = [];
  for (; addDays(d, 6) <= laatste; d = addDays(d, 7)) uit.push(d);
  return uit;
}

/** Dekken de dagrijen elke hele week van de focusmaand (de eerste en de laatste dag)? Zonder weken: nee. */
export function dagdekking(dagRijen: readonly Rij[], focusMaand: string): boolean {
  const weken = heleWeken(focusMaand);
  if (weken.length === 0 || dagRijen.length === 0) return false;
  const data = dagRijen.map((r) => s(r.date).slice(0, 10)).filter(Boolean).sort();
  return data[0] <= weken[0] && data[data.length - 1] >= addDays(weken[weken.length - 1], 6);
}

export interface WeekCampagnes {
  /** De maandagen van de hele weken binnen de focusmaand. */
  weken: string[];
  /** De campagnes in de tabel (de duurste van de maand), daarna eventueel OVERIGE. */
  campagnes: string[];
  /** Per campagne per week (maandag); OVERIGE telt de rest op. */
  nu: Map<string, Map<string, Som>>;
  /** Dezelfde week vorig jaar per campagne, alleen als de dagrijen die week hebben (sleutel: de maandag van DIT jaar). */
  vorigJaar: Map<string, Map<string, Som>>;
  /** Het account per week, deze weken, de week vóór de eerste, en vorig jaar (sleutel: de maandag van die week zelf). */
  account: Map<string, Som>;
  /** Weken van vorig jaar die de dagrijen dekken (de maandag van vorig jaar). */
  vorigJaarGedekt: Set<string>;
}

/** De dagrijen per campagne en per week opgeteld; null als de dagrijen de focusmaand niet dekken. */
export function weekCampagnes(dagRijen: readonly Rij[], focusMaand: string, max = MAX_WEEK_CAMPAGNES): WeekCampagnes | null {
  if (!dagdekking(dagRijen, focusMaand)) return null;
  const weken = heleWeken(focusMaand);
  const datums = new Set(dagRijen.map((r) => s(r.date).slice(0, 10)));
  const weekVan = (iso: string): string => { let d = iso; while (weekdag(d) !== 1) d = addDays(d, -1); return d; };
  const nuWeken = new Set(weken);
  const vjWeken = new Map(weken.map((w) => [addDays(w, -WEEK_JAAR_DAGEN), w] as const));
  // Een week vorig jaar telt als gedekt als de dagrijen er minstens één dag van hebben.
  const vorigJaarGedekt = new Set([...vjWeken.keys()].filter((w) => Array.from({ length: 7 }, (_, i) => addDays(w, i)).some((d) => datums.has(d))));
  const perCampagne = new Map<string, { nu: Map<string, Som>; vj: Map<string, Som>; maand: number }>();
  const account = new Map<string, Som>();
  const accountWeken = new Set([...weken, addDays(weken[0], -7), ...vorigJaarGedekt]);
  for (const r of dagRijen) {
    const dag = s(r.date).slice(0, 10);
    if (!dag) continue;
    const w = weekVan(dag);
    if (accountWeken.has(w)) { const a = account.get(w) ?? nul(); plus(a, r); account.set(w, a); }
    const naam = s(r.campaign_name) || s(r.campaign_id);
    if (!naam) continue;
    const t = perCampagne.get(naam) ?? { nu: new Map(), vj: new Map(), maand: 0 };
    if (nuWeken.has(w)) { const x = t.nu.get(w) ?? nul(); plus(x, r); t.nu.set(w, x); t.maand += n(r.cost); }
    const dezeWeek = vjWeken.get(w);
    if (dezeWeek && vorigJaarGedekt.has(w)) { const x = t.vj.get(dezeWeek) ?? nul(); plus(x, r); t.vj.set(dezeWeek, x); }
    perCampagne.set(naam, t);
  }
  const volgorde = [...perCampagne.entries()].filter(([, t]) => t.maand > 0).sort((a, b) => b[1].maand - a[1].maand || a[0].localeCompare(b[0]));
  const top = volgorde.slice(0, max);
  const rest = volgorde.slice(max);
  const nu = new Map(top.map(([naam, t]) => [naam, t.nu] as const));
  const vorigJaar = new Map(top.map(([naam, t]) => [naam, t.vj] as const));
  if (rest.length > 0) {
    const opgeteld = (kant: "nu" | "vj") => {
      const m = new Map<string, Som>();
      for (const [, t] of rest) for (const [w, x] of t[kant]) { const a = m.get(w) ?? nul(); a.kosten += x.kosten; a.klikken += x.klikken; a.conversies += x.conversies; a.waarde += x.waarde; m.set(w, a); }
      return m;
    };
    nu.set(OVERIGE, opgeteld("nu"));
    vorigJaar.set(OVERIGE, opgeteld("vj"));
  }
  return { weken, campagnes: [...nu.keys()], nu, vorigJaar, account, vorigJaarGedekt };
}

const maandVan = (iso: string) => iso.slice(0, 7);

/**
 * De feiten voor het blad: per campagne per week (en vorig jaar), de account-week vorig jaar en de verandering van elke
 * week tegenover dezelfde week vorig jaar. De account-weken van DIT jaar komen uit weekverdeling.ts (ads_account_weekly);
 * `accountWekenBekend` zijn die maandagen, en alleen voor een week die daar ontbreekt, zet deze functie ze zelf (met de
 * verandering tegenover de week ervoor).
 */
export function weekCampagneFeiten(wc: WeekCampagnes | null, focusMaand: string, accountWekenBekend: ReadonlySet<string> = new Set()): Feit[] {
  if (!wc) return [];
  const uit: Feit[] = [];
  const zet = (naam: string, periode: string, x: Som, campagne?: string) => {
    const f0 = { niveau: "week" as const, naam, periode, ...(campagne ? { campagne } : {}), relatie: "waarde" as const };
    uit.push({ ...f0, soort: "bedrag", metriek: "kosten", waarde: Math.round(x.kosten * 100) / 100 });
    uit.push({ ...f0, soort: "aantal", metriek: "klikken", waarde: x.klikken });
    uit.push({ ...f0, soort: "aantal", metriek: "conversies", waarde: Math.round(x.conversies * 100) / 100 });
  };
  for (const c of wc.campagnes) {
    for (const w of wc.weken) {
      const x = wc.nu.get(c)?.get(w);
      if (x) zet(weekNaam(w), focusMaand, x, c);
      const v = wc.vorigJaar.get(c)?.get(w);
      if (v) zet(weekNaam(addDays(w, -WEEK_JAAR_DAGEN)), maandVan(addDays(w, -WEEK_JAAR_DAGEN)), v, c);
    }
  }
  for (const w of wc.weken) {
    const a = wc.account.get(w);
    if (a && !accountWekenBekend.has(w)) {
      zet(weekNaam(w), focusMaand, a);
      const vorige = wc.account.get(addDays(w, -7));
      for (const m of ["kosten", "conversies"] as const) {
        const r = vorige ? relatief(a[m], vorige[m]) : null;
        if (r !== null) uit.push({ niveau: "week", naam: weekNaam(w), periode: focusMaand, soort: "percentage", metriek: m, relatie: "verschil", waarde: r, basis: BASIS_WEEK_VORIGE });
      }
    }
    const vjStart = addDays(w, -WEEK_JAAR_DAGEN);
    const vj = wc.vorigJaarGedekt.has(vjStart) ? wc.account.get(vjStart) : undefined;
    if (a && vj) {
      zet(weekNaam(vjStart), maandVan(vjStart), vj);
      for (const m of ["kosten", "conversies"] as const) {
        const r = relatief(a[m], vj[m]);
        if (r !== null) uit.push({ niveau: "week", naam: weekNaam(w), periode: focusMaand, soort: "percentage", metriek: m, relatie: "verschil", waarde: r, basis: BASIS_WEEK_VORIG_JAAR });
      }
    }
  }
  return uit;
}

/** De piekweek op KOSTEN: de duurste hele week van het account binnen de focusmaand. */
export function piekweekOpKosten(wc: WeekCampagnes | null): string | null {
  if (!wc) return null;
  const met = wc.weken.map((w) => [w, wc.account.get(w)?.kosten ?? 0] as const).filter(([, k]) => k > 0);
  if (met.length === 0) return null;
  return [...met].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

/**
 * De sectie voor de prompt: de weektabel per campagne (ids van het blad) en de vaste piekparagraaf. Leeg zonder weekdata:
 * dan blijft GEEN_WEEKDATA_INSTRUCTIE staan.
 */
export function weekCampagneSectie(blad: FeitenBlad, wc: WeekCampagnes | null): string {
  if (!wc || wc.weken.length === 0) return "";
  const wf = blad.feiten.filter((f) => f.niveau === "week");
  const vind = (naam: string, metriek: string, campagne: string | undefined, relatie = "waarde", basis?: string): BladFeit | undefined =>
    wf.find((f) => f.naam === naam && f.metriek === metriek && f.relatie === relatie && (f.campagne ?? undefined) === campagne && (basis === undefined ? !f.basis : f.basis === basis));
  const id = (f: BladFeit | undefined) => (f ? `{${f.id}}` : "-");
  const kop = `| Campagne | ${wc.weken.map((w) => `week ${w}`).join(" | ")} |`;
  const lijn = `|---|${wc.weken.map(() => "---").join("|")}|`;
  const cel = (naam: string, c?: string) => `${id(vind(naam, "kosten", c))} / ${id(vind(naam, "conversies", c))}`;
  const rijen = wc.campagnes.flatMap((c) => {
    const nu = `| ${c} | ${wc.weken.map((w) => cel(weekNaam(w), c)).join(" | ")} |`;
    const heeftVj = wc.weken.some((w) => wc.vorigJaar.get(c)?.get(w));
    const vj = heeftVj ? [`| ${c} (zelfde week vorig jaar) | ${wc.weken.map((w) => cel(weekNaam(addDays(w, -WEEK_JAAR_DAGEN)), c)).join(" | ")} |`] : [];
    return [nu, ...vj];
  });
  const piek = piekweekOpKosten(wc);
  const piekRegels: string[] = [];
  if (piek) {
    const naam = weekNaam(piek);
    const vj = weekNaam(addDays(piek, -WEEK_JAAR_DAGEN));
    const vorige = vind(naam, "kosten", undefined, "verschil", BASIS_WEEK_VORIGE);
    const jaar = vind(naam, "kosten", undefined, "verschil", BASIS_WEEK_VORIG_JAAR);
    piekRegels.push([
      `Piekweek op kosten: week ${naam}: kosten ${id(vind(naam, "kosten", undefined))}, conversies ${id(vind(naam, "conversies", undefined))}`,
      vorige ? `; kosten ${id(vorige)}` : "",
      jaar ? `; dezelfde week vorig jaar (${vj}): kosten ${id(vind(vj, "kosten", undefined))}, conversies ${id(vind(vj, "conversies", undefined))} (kosten ${id(jaar)}, conversies ${id(vind(naam, "conversies", undefined, "verschil", BASIS_WEEK_VORIG_JAAR))})` : "; dezelfde week vorig jaar staat niet in de dagdata",
      ".",
    ].join(""));
    piekRegels.push("Noem deze piekweek in stap 1 met deze cijfers; een conversie-import (offline of telefonisch) kan in de laatste weken nog binnenkomen, zeg dat erbij als de conversies van de laatste weken laag zijn.");
  }
  return [
    "## Weken per campagne (uit de dagcijfers; hele weken maandag t/m zondag binnen de maand; kosten / conversies)",
    `Per cel: kosten / conversies van die campagne in die week. Een week die over het begin of einde van de maand loopt, staat er niet in. "Zelfde week vorig jaar" is 52 weken eerder (dezelfde weekdag).${wc.campagnes.includes(OVERIGE) ? ` "${OVERIGE}" telt de campagnes buiten de ${MAX_WEEK_CAMPAGNES} duurste op.` : ""}`,
    "Noem een week als \"de week van 23 november\" of \"week 2026-11-23\" (de maandag); geen weeknummer en geen week die hier niet staat.",
    kop, lijn, ...rijen,
    ...piekRegels,
  ].join("\n");
}
