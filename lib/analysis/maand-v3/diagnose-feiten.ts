// De feiten die de diagnoselaag nodig heeft en die het register (lib/eval/cijfercontrole.ts) niet
// zelf maakt: het bewijs van de detectoren (diagnose.ts) moet een id op het feitenblad hebben, en het
// model mag het getal noemen ({A88}) zonder dat de cijferpoort het weigert.
//
//   - Leads en orders (A-03): het aandeel van de conversies in zoekwoordrijen met een lage of geen
//     waarde per conversie, en van de waarde in rijen met een hoge. In de run van 8 december: 86% van
//     de Search-conversies waren leads van 20 of 0, 98% van de waarde zat in orders; de route noemde
//     het account "E-commerce (ROAS)" en de KPI-keten noemde leadwaarde "AOV" (#35, #55).
//   - Mix per campagnetype (G-02): welk deel van de verandering van het account een type draagt. De
//     run noemde een daling die vrijwel helemaal in Shopping zat "een krimpende zoekmarkt" (#0, #83).
//   - Geschikte vertoningen (S-02): vertoningen gedeeld door het vertoningsaandeel. Shopping verloor
//     71% en 92% van zijn aanbod terwijl de IS steeg; niemand zag het (#36, #74).
//   - Meerkosten tegen de account-CPA (#40): de twee grootste verliesposten (35% van de kosten)
//     kwamen in geen enkele stap voor.
//
// De bases zijn tekst zonder cijfers: de ingevulde tekst gaat door de cijferpoort, en een "40" in een
// label leest daar als een tweede getal. De drempels staan in drempels.ts.
//
// Zuiver en zonder IO.

import { maandPlus, type Feit, type SegmentRij } from "@/lib/eval/cijfercontrole";
import { median } from "@/lib/util/stats";
import { DREMPELS } from "./drempels";

export const BASIS_LEADRIJEN = "van de conversies, in zoekwoordrijen met een lage of geen waarde per conversie (leads)";
export const BASIS_ORDERRIJEN = "van de conversiewaarde, in zoekwoordrijen met een hoge waarde per conversie (orders)";
export const BASIS_VASTE_WAARDE = "de meest voorkomende waarde per conversie in de zoekwoordrijen";
export const BASIS_VASTE_WAARDE_AANDEEL = "van de conversies, op de meest voorkomende waarde per conversie";
export const BASIS_MIX_YOY = "van de verandering van het account jaar op jaar";
export const BASIS_MIX_MOM = "van de verandering van het account maand op maand";
export const BASIS_GESCHIKT = "geschikte vertoningen: vertoningen gedeeld door het vertoningsaandeel";
export const BASIS_GESCHIKT_VERSCHIL = "geschikte vertoningen tegen de mediaan van de drie maanden ervoor";
export const BASIS_MEERKOSTEN = "meerkosten: kosten min conversies maal de account-CPA";

/** Alle bases van dit bestand: feit-render schrijft ze als label, feitenblad nummert ze achteraan. */
export const DIAGNOSE_BASES: ReadonlySet<string> = new Set([
  BASIS_LEADRIJEN, BASIS_ORDERRIJEN, BASIS_VASTE_WAARDE, BASIS_VASTE_WAARDE_AANDEEL, BASIS_MIX_YOY, BASIS_MIX_MOM,
  BASIS_GESCHIKT, BASIS_GESCHIKT_VERSCHIL, BASIS_MEERKOSTEN,
]);

type Rij = Record<string, unknown>;
const n = (v: unknown): number => { const x = typeof v === "number" ? v : Number(v); return Number.isFinite(x) ? x : 0; };
const opt = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
const maandVan = (v: unknown): string => s(v).slice(0, 7);
const pct = (deel: number, geheel: number): number | null => (geheel > 0 ? (deel / geheel) * 100 : null);

export interface DiagnoseFeitInvoer {
  focusMaand: string;
  zoekwoorden?: readonly Rij[];
  impressieAandeel?: readonly Rij[];
  /** De segmentrijen van het blad (campagnes met hun type, het account). */
  rijen: readonly SegmentRij[];
}

// ── A-03: leads en orders in de zoekwoordrijen ─────────────────────────────

function leadsEnOrders(rijen: readonly Rij[], focus: string): Feit[] {
  const van = maandPlus(focus, -2);
  // Zonder waardekolom is er niets te zeggen: een ontbrekende waarde is geen waarde 0.
  const metWaarde = rijen.filter((r) => { const m = maandVan(r.month); return m >= van && m <= focus && n(r.conversions) > 0 && opt(r.conversions_value) !== null; });
  if (metWaarde.length === 0) return [];
  let conversies = 0, waarde = 0, leadConv = 0, orderWaarde = 0;
  const perWaarde = new Map<string, number>();
  for (const r of metWaarde) {
    const c = n(r.conversions), w = n(r.conversions_value);
    const perConv = w / c;
    conversies += c; waarde += w;
    if (perConv <= DREMPELS.leadMaxWaardePerConversie) leadConv += c;
    if (perConv > DREMPELS.orderMinWaardePerConversie) orderWaarde += w;
    const k = perConv.toFixed(2);
    perWaarde.set(k, (perWaarde.get(k) ?? 0) + c);
  }
  const periode = `${van}..${focus}`;
  const basis = { niveau: "account" as const, naam: "account", periode };
  const uit: Feit[] = [];
  const lead = pct(leadConv, conversies);
  if (lead !== null) uit.push({ ...basis, soort: "percentage", metriek: "conversies", relatie: "aandeel", waarde: lead, basis: BASIS_LEADRIJEN });
  const order = pct(orderWaarde, waarde);
  if (order !== null) uit.push({ ...basis, soort: "percentage", metriek: "waarde", relatie: "aandeel", waarde: order, basis: BASIS_ORDERRIJEN });
  // De meest voorkomende waarde per conversie (gewogen naar conversies): een vaste leadwaarde (20) of 0.
  const [modus, modusConv] = [...perWaarde.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0] ?? ["", 0];
  const modusAandeel = pct(modusConv, conversies);
  if (modus !== "" && modusAandeel !== null && modusAandeel >= DREMPELS.vasteWaardeMinAandeel) {
    uit.push({ ...basis, soort: "bedrag", metriek: "aov", relatie: "waarde", waarde: Number(modus), basis: BASIS_VASTE_WAARDE });
    uit.push({ ...basis, soort: "percentage", metriek: "conversies", relatie: "aandeel", waarde: modusAandeel, basis: BASIS_VASTE_WAARDE_AANDEEL });
  }
  return uit;
}

// ── G-02: welk type draagt de verandering ──────────────────────────────────

function mixFeiten(rijen: readonly SegmentRij[], focus: string): Feit[] {
  const uit: Feit[] = [];
  const perType = (periode: string) => {
    const per = new Map<string, { kosten: number; conversies: number; waarde: number }>();
    for (const r of rijen) {
      if (r.niveau !== "campagne" || r.periode !== periode) continue;
      const type = r.type || "ONBEKEND";
      const t = per.get(type) ?? { kosten: 0, conversies: 0, waarde: 0 };
      t.kosten += r.kosten; t.conversies += r.conversies; t.waarde += r.waarde;
      per.set(type, t);
    }
    return per;
  };
  const nu = perType(focus);
  if (nu.size === 0) return uit;
  for (const [basisMaand, basis] of [[maandPlus(focus, -12), BASIS_MIX_YOY], [maandPlus(focus, -1), BASIS_MIX_MOM]] as const) {
    const toen = perType(basisMaand);
    if (toen.size === 0) continue;
    for (const metriek of ["kosten", "conversies", "waarde"] as const) {
      const types = new Set([...nu.keys(), ...toen.keys()]);
      const delta = new Map([...types].map((t) => [t, (nu.get(t)?.[metriek] ?? 0) - (toen.get(t)?.[metriek] ?? 0)] as const));
      const totaal = [...delta.values()].reduce((a, b) => a + b, 0);
      // Een verandering van bijna niets heeft geen dragers; zonder drempel werd elk type "200%".
      const omvang = [...toen.values()].reduce((a, t) => a + t[metriek], 0);
      if (Math.abs(totaal) < Math.max(1e-9, omvang * 0.05)) continue;
      for (const [type, d] of delta) {
        if (type === "ONBEKEND") continue;
        uit.push({ niveau: "campagnetype", naam: type, periode: focus, soort: "percentage", metriek, relatie: "aandeel", waarde: (d / totaal) * 100, basis });
      }
    }
  }
  return uit;
}

// ── S-02: geschikte vertoningen ─────────────────────────────────────────────

/**
 * Het verschil tegen de drie maanden ervoor alleen voor Shopping (en PMax): bij Search is minder
 * aanbod bij een gelijk vertoningsaandeel minder vraag, en dat is de vraag van de mixdetector, niet
 * van S-02. Op de echte data van 8 december stond anders een Search-campagne tussen de Shopping-krimp.
 */
function geschikteVertoningen(rijen: readonly Rij[], focus: string, shopping: ReadonlySet<string>): Feit[] {
  const per = new Map<string, Map<string, number>>();
  for (const r of rijen) {
    const naam = s(r.campaign_name);
    const maand = maandVan(r.month);
    const is = opt(r.search_impression_share);
    const vert = opt(r.impressions);
    // IS 0,0999 is "< 10%" (V-05): daarmee delen geeft een verzonnen aanbod.
    if (!naam || !/^\d{4}-\d{2}$/.test(maand) || maand > focus || is === null || vert === null || is * 100 <= DREMPELS.aanbodMinIs) continue;
    if (!per.has(naam)) per.set(naam, new Map());
    per.get(naam)!.set(maand, vert / is);
  }
  const uit: Feit[] = [];
  for (const [naam, reeks] of per) {
    for (const [maand, w] of reeks) {
      uit.push({ niveau: "campagne", naam, periode: maand, soort: "aantal", metriek: "vertoningen", relatie: "waarde", waarde: Math.round(w), basis: BASIS_GESCHIKT });
    }
    const nu = reeks.get(focus);
    const ervoor = [1, 2, 3].map((i) => reeks.get(maandPlus(focus, -i))).filter((x): x is number => x !== undefined);
    const med = ervoor.length === 3 ? median(ervoor) : null;
    if (shopping.has(naam) && nu !== undefined && med !== null && med > 0) {
      uit.push({ niveau: "campagne", naam, periode: focus, soort: "percentage", metriek: "vertoningen", relatie: "verschil", waarde: ((nu - med) / med) * 100, basis: BASIS_GESCHIKT_VERSCHIL });
    }
  }
  return uit;
}

// ── #40: meerkosten tegen de account-CPA ────────────────────────────────────

function meerkosten(rijen: readonly SegmentRij[], focus: string): Feit[] {
  const acc = rijen.filter((r) => r.niveau === "account" && r.periode === focus);
  const kosten = acc.reduce((a, r) => a + r.kosten, 0);
  const conv = acc.reduce((a, r) => a + r.conversies, 0);
  if (!(kosten > 0) || !(conv > 0)) return [];
  const cpa = kosten / conv;
  const perCampagne = new Map<string, { kosten: number; conversies: number }>();
  for (const r of rijen) {
    if (r.niveau !== "campagne" || r.periode !== focus) continue;
    const t = perCampagne.get(r.naam) ?? { kosten: 0, conversies: 0 };
    t.kosten += r.kosten; t.conversies += r.conversies;
    perCampagne.set(r.naam, t);
  }
  const uit: Feit[] = [];
  for (const [naam, t] of perCampagne) {
    const meer = t.kosten - t.conversies * cpa;
    if (meer > 0.005) uit.push({ niveau: "campagne", naam, periode: focus, soort: "bedrag", metriek: "kosten", relatie: "waarde", waarde: Math.round(meer * 100) / 100, basis: BASIS_MEERKOSTEN });
  }
  return uit;
}

/** De afgeleide feiten van de diagnoselaag; een bron die ontbreekt, geeft geen feiten. */
export function diagnoseFeitenUit(invoer: DiagnoseFeitInvoer): Feit[] {
  return [
    ...leadsEnOrders(invoer.zoekwoorden ?? [], invoer.focusMaand),
    ...mixFeiten(invoer.rijen, invoer.focusMaand),
    ...geschikteVertoningen(invoer.impressieAandeel ?? [], invoer.focusMaand,
      new Set(invoer.rijen.filter((r) => r.niveau === "campagne" && /SHOPPING|PERFORMANCE_MAX/.test(r.type ?? "")).map((r) => r.naam))),
    ...meerkosten(invoer.rijen, invoer.focusMaand),
  ];
}
