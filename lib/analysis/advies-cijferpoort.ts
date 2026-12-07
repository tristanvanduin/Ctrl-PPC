// De advies-cijferpoort van de Google-weekanalyse: een advies leunt nooit op een onbewezen cijfer.
//
// ── HOE EEN AANBEVELING IN DE GOOGLE-WEEKLY ONTSTAAT (inventaris, december 2026) ───────────────
//
//  1. app/api/analysis/weekly/route.ts, runGoogleWeeklyAnalysis: drie vrije-tekststappen.
//     Stap 1 (Account Health, niveau midden) leest de afgesloten weekrijen van het account, stap 2
//     (zoekterm-bleeders, midden) de zoektermstand, stap 3 (Budget & Spend, zwaar) de campagnes op
//     MAANDkorrel, de campagne-instellingen en het impressieaandeel, en sluit af met het
//     Weekoverzicht: de acties per urgentieniveau. Daar ontstaat de urgentie; productie toetst
//     deze tekst niet.
//  2. lib/analysis/extract-structured.ts: stap 4 zet de tekst om in bevindingen (JSON), stap 5 in
//     aanbevelingen plus taken (WEEKLY_RECS_SYSTEM). Het model geeft daar de ICE-score (impact,
//     confidence, ease, totaal), action_readiness, evidence_level en confidence.
//  3. lib/analysis/action-gating.ts: direct_action alleen bij deterministic + high, kleine bedragen
//     naar monitor, een hypothese naar strategic_hypothesis, tegengestelde budgetrichtingen omlaag.
//  4. lib/analysis/brondata-toets.ts (via toetsExtractie): elk getal in hypothesis, rationale en
//     taaktekst tegen ALLE cijfers die het model kreeg. Een niet-herleidbaar getal wordt vervangen
//     door een markering en telt in een waarschuwing. Het MARKEERT, het blokkeert niet: de
//     aanbeveling blijft open, de taak blijft af te vinken, het voorstel blijft te accepteren. En
//     een getal telt als herleidbaar zodra het ERGENS in de invoer staat: de kosten van campagne B
//     of van vorige maand dragen dan een advies over campagne A in deze week.
//  5. lib/analysis/entiteitspoort.ts: een entiteit buiten de invoer van dit kanaal wordt gemarkeerd
//     en verliest direct_action. Daarna: lage databetrouwbaarheid maakt van direct_action
//     investigate_first.
//  6. Opslag: sop_insights, sop_recommendations (ICE; action_readiness wordt niet bewaard),
//     sop_tasks, en voor source "hypothesis" sprint_hypotheses (de Goedkeuringswachtrij met de knop
//     Accepteer, en Wat nu op het Overzicht).
//
// ── WAT DEZE POORT DAARAAN TOEVOEGT ─────────────────────────────────────────────────────────────
//
//  - De CODE rekent de beslissende cijfers uit de dagdata (ads_campaign_daily): per campagne en voor
//    het account de laatste afgesloten week tegen de vorige week, tegen het gemiddelde van de vier
//    weken daarvoor en tegen het doel uit de klantinstellingen (berekenWeekFeiten). Elk feit heeft een
//    id (F1, F2, ...) en is één combinatie van campagne, metric, periode en vergelijking.
//  - Het model noemt per aanbeveling de feit-id's waarop hij leunt, en scheidt drie lagen:
//    observatie (gemeten), verklaringen (onzeker, nul of meer) en het advies (de hypothesis).
//  - toetsAdvies BLOKKEERT: zonder geldig feit-id, met een cijfer dat niet bij een GENOEMD feit hoort
//    (dus van een andere campagne, metric of periode), of met een ingrijpend advies (budget, bod,
//    pauzeren) dat alleen op een verklaring rust, wordt de aanbeveling "eerst controleren": geen
//    uitvoerbare actie, wel zichtbaar, met de reden. Niets verdwijnt stil.
//
// Oude uitvoer zonder feit-id's: binnen deze poort wordt hij "eerst controleren" (reden: geen
// feiten genoemd). Een advies zonder aanwijsbaar cijfer is precies wat de poort niet uitvoerbaar wil
// laten zijn, en het blijft zichtbaar. Buiten de poort (Meta, LinkedIn, Microsoft, cross-channel,
// eerder opgeslagen rijen) verandert er niets: de velden zijn optioneel, en de weergave valt terug
// op de oude vorm als de tekst geen lagen draagt.
//
// IO-vrij. Getest in lib/analysis/__advies_cijferpoort_test.ts.

import type { Finding, Recommendation, Task } from "@/lib/schema/analysis-schema";
import { leesCijfers, nlGetal, type CijferSoort } from "./brondata-toets";
import { safeDiv } from "@/lib/util/math";
import { addDays } from "@/lib/reporting-date";

// ── De feiten ─────────────────────────────────────────────────────────────────────────────────

/** De naam waaronder de accounttotalen als "campagne" in de feiten staan. */
export const ACCOUNT_TOTAAL = "Account (totaal)";

export type FeitMetriek = "kosten" | "klikken" | "conversies" | "cpa" | "cvr" | "conversiewaarde" | "roas";
export type FeitVergelijking = "vorige_week" | "gem_4_weken" | "doel";

export interface Periode { van: string; tot: string }

export interface WeekFeit {
  /** F1, F2, ...: stabiel voor dezelfde data (account eerst, dan campagnes op kosten, dan naam). */
  id: string;
  campagne: string;
  metric: FeitMetriek;
  /** De laatste afgesloten week (maandag t/m zondag). */
  periode: Periode;
  /** Null: niet te berekenen (een CPA zonder conversies). */
  waarde: number | null;
  vergelijking: {
    soort: FeitVergelijking;
    /** Null bij een doel: dat heeft geen periode. */
    periode: Periode | null;
    waarde: number | null;
    /** waarde min vergelijkingswaarde. */
    verschil: number | null;
    /** Het verschil als percentage van de vergelijkingswaarde, een decimaal. */
    verschil_pct: number | null;
  };
}

export interface WeekFeitenSet {
  /** Null: er is geen afgesloten week in de dagdata. */
  week: Periode | null;
  vorigeWeek: Periode | null;
  /** Null: de dagdata begint later dan het begin van de vier weken. */
  basis4w: Periode | null;
  feiten: WeekFeit[];
  /** De doelen uit de klantinstellingen die als vergelijking dienen (0 of leeg telt niet). */
  doelen: { cpa: number | null; roas: number | null };
  /** Campagnes met kosten die buiten de top vielen: daarover zijn geen feiten berekend. */
  weggelaten: string[];
  /** Waarom er geen feiten zijn, of wat de feiten niet dekken. */
  melding: string | null;
}

export interface CampagneDagRij {
  date: string;
  campaign_name: string | null;
  clicks?: number | string | null;
  cost?: number | string | null;
  conversions?: number | string | null;
  conversions_value?: number | string | null;
}

/** Hoeveel campagnes hooguit een eigen set feiten krijgen; de rest staat bij naam in de melding. */
export const MAX_CAMPAGNES = 15;

/** Hoeveel dagen dagdata de route ophaalt: vijf volle weken, de lopende week en een week marge voor een trage sync. */
export const FEITEN_DAGEN_TERUG = 49;

interface Sommen { kosten: number; klikken: number; conversies: number; waarde: number }

const getal = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? n : 0;
};
const rond = (n: number | null, decimalen: number): number | null => {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** decimalen;
  return Math.round(n * f) / f;
};

function dagVanWeek(iso: string): number {
  // 0 = zondag, 6 = zaterdag; de datum als UTC-middernacht, zodat er geen tijdzone tussen zit.
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

function metricWaarde(m: FeitMetriek, s: Sommen): number | null {
  switch (m) {
    case "kosten": return s.kosten;
    case "klikken": return s.klikken;
    case "conversies": return s.conversies;
    case "conversiewaarde": return s.waarde;
    case "cpa": return safeDiv(s.kosten, s.conversies);
    case "cvr": { const r = safeDiv(s.conversies, s.klikken); return r == null ? null : r * 100; }
    case "roas": return safeDiv(s.waarde, s.kosten);
  }
}

/** Volumes over vier weken gaan als gemiddelde per week mee; ratio's als som gedeeld door som. */
const VOLUME: ReadonlySet<FeitMetriek> = new Set(["kosten", "klikken", "conversies", "conversiewaarde"]);

function decimalenVan(m: FeitMetriek): number {
  return m === "klikken" ? 0 : 2;
}

function somOver(rijen: readonly CampagneDagRij[], p: Periode): Sommen {
  const s: Sommen = { kosten: 0, klikken: 0, conversies: 0, waarde: 0 };
  for (const r of rijen) {
    if (r.date < p.van || r.date > p.tot) continue;
    s.kosten += getal(r.cost);
    s.klikken += getal(r.clicks);
    s.conversies += getal(r.conversions);
    s.waarde += getal(r.conversions_value);
  }
  return s;
}

function normaal(naam: string): string {
  return naam.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Rekent de feiten van de laatste afgesloten week uit de dagrijen per campagne. De week is de
 * laatste maandag-tot-zondag die helemaal voorbij is EN helemaal in de data zit: een sync die
 * donderdag stopte, maakt die week niet half.
 */
export function berekenWeekFeiten(
  rijen: readonly CampagneDagRij[],
  opts: { vandaag: string; doelen?: { cpa?: number | null; roas?: number | null }; maxCampagnes?: number },
): WeekFeitenSet {
  const doelen = {
    cpa: opts.doelen?.cpa && opts.doelen.cpa > 0 ? opts.doelen.cpa : null,
    roas: opts.doelen?.roas && opts.doelen.roas > 0 ? opts.doelen.roas : null,
  };
  const leeg = (melding: string): WeekFeitenSet => ({ week: null, vorigeWeek: null, basis4w: null, feiten: [], doelen, weggelaten: [], melding });
  const geldig = rijen.filter((r) => typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.date))
    .map((r) => ({ ...r, date: r.date.slice(0, 10) }));
  if (geldig.length === 0) return leeg("Er staan geen campagnerijen per dag in de data (ads_campaign_daily) voor deze periode.");

  const gisteren = addDays(opts.vandaag, -1);
  const laatsteInData = geldig.reduce((m, r) => (r.date > m ? r.date : m), geldig[0].date);
  const eersteInData = geldig.reduce((m, r) => (r.date < m ? r.date : m), geldig[0].date);
  const laatsteDag = laatsteInData < gisteren ? laatsteInData : gisteren;
  const weekTot = addDays(laatsteDag, -dagVanWeek(laatsteDag));
  const week: Periode = { van: addDays(weekTot, -6), tot: weekTot };
  if (week.van < eersteInData) return leeg(`De dagdata begint op ${eersteInData}; er is nog geen volledige week om te vergelijken.`);
  const vorigeWeek: Periode = { van: addDays(week.van, -7), tot: addDays(week.van, -1) };
  const basis4w: Periode | null = addDays(week.van, -28) >= eersteInData ? { van: addDays(week.van, -28), tot: addDays(week.van, -1) } : null;
  const vorigeBeschikbaar = vorigeWeek.van >= eersteInData;

  // De campagnes, op kosten over het hele venster; gelijke kosten op naam, zodat de id's stabiel zijn.
  const venster: Periode = { van: basis4w?.van ?? vorigeWeek.van, tot: week.tot };
  const perCampagne = new Map<string, { naam: string; rijen: CampagneDagRij[] }>();
  for (const r of geldig) {
    const naam = (r.campaign_name ?? "").trim();
    if (!naam) continue;
    const sleutel = normaal(naam);
    if (!perCampagne.has(sleutel)) perCampagne.set(sleutel, { naam, rijen: [] });
    perCampagne.get(sleutel)!.rijen.push(r);
  }
  const gerangschikt = [...perCampagne.values()]
    .map((c) => ({ ...c, kosten: somOver(c.rijen, venster).kosten, conv: somOver(c.rijen, venster).conversies }))
    .filter((c) => c.kosten > 0 || c.conv > 0)
    .sort((a, b) => b.kosten - a.kosten || a.naam.localeCompare(b.naam));
  const max = opts.maxCampagnes ?? MAX_CAMPAGNES;
  const gekozen = gerangschikt.slice(0, max);
  const weggelaten = gerangschikt.slice(max).map((c) => c.naam);

  const metResultaatWaarde = somOver(geldig, venster).waarde > 0;
  const metrieken: FeitMetriek[] = ["kosten", "klikken", "conversies", "cpa", "cvr", ...(metResultaatWaarde ? ["conversiewaarde", "roas"] as FeitMetriek[] : [])];

  const feiten: WeekFeit[] = [];
  const voegToe = (campagne: string, eigen: readonly CampagneDagRij[]): void => {
    const nu = somOver(eigen, week);
    const vorig = vorigeBeschikbaar ? somOver(eigen, vorigeWeek) : null;
    const gem = basis4w ? somOver(eigen, basis4w) : null;
    for (const m of metrieken) {
      const d = decimalenVan(m);
      const waarde = rond(metricWaarde(m, nu), d);
      const vergelijkingen: Array<{ soort: FeitVergelijking; periode: Periode | null; waarde: number | null }> = [];
      if (vorig) vergelijkingen.push({ soort: "vorige_week", periode: vorigeWeek, waarde: rond(metricWaarde(m, vorig), d) });
      if (gem && basis4w) {
        const w = metricWaarde(m, gem);
        vergelijkingen.push({ soort: "gem_4_weken", periode: basis4w, waarde: rond(w == null ? null : VOLUME.has(m) ? w / 4 : w, 2) });
      }
      if (m === "cpa" && doelen.cpa) vergelijkingen.push({ soort: "doel", periode: null, waarde: doelen.cpa });
      if (m === "roas" && doelen.roas) vergelijkingen.push({ soort: "doel", periode: null, waarde: doelen.roas });
      for (const v of vergelijkingen) {
        // Een metric die in beide perioden nul of onbekend is, zegt niets: geen feit, minder ruis.
        if (!waarde && !v.waarde) continue;
        const verschil = waarde != null && v.waarde != null ? rond(waarde - v.waarde, 2) : null;
        const pct = waarde != null && v.waarde != null ? safeDiv(waarde - v.waarde, Math.abs(v.waarde)) : null;
        feiten.push({
          id: `F${feiten.length + 1}`, campagne, metric: m, periode: week, waarde,
          vergelijking: { soort: v.soort, periode: v.periode, waarde: v.waarde, verschil, verschil_pct: rond(pct == null ? null : pct * 100, 1) },
        });
      }
    }
  };
  voegToe(ACCOUNT_TOTAAL, geldig);
  for (const c of gekozen) voegToe(c.naam, c.rijen);

  const meldingen: string[] = [];
  if (!vorigeBeschikbaar) meldingen.push("geen vorige week in de dagdata");
  if (!basis4w) meldingen.push(`geen vier weken dagdata vóór ${week.van} (de dagdata begint op ${eersteInData}), dus geen vergelijking met het 4-weeks gemiddelde`);
  if (weggelaten.length > 0) {
    const genoemd = weggelaten.slice(0, 20).join(", ");
    meldingen.push(`${weggelaten.length} kleinere campagnes zonder eigen feiten: ${genoemd}${weggelaten.length > 20 ? ` en ${weggelaten.length - 20} meer` : ""}`);
  }
  return { week, vorigeWeek: vorigeBeschikbaar ? vorigeWeek : null, basis4w, feiten, doelen, weggelaten, melding: meldingen.length > 0 ? meldingen.join("; ") : null };
}

// ── De feiten voor het model ─────────────────────────────────────────────────────────────────

const METRIEK_LABEL: Record<FeitMetriek, string> = {
  kosten: "kosten (€)", klikken: "klikken", conversies: "conversies", cpa: "CPA (€)",
  cvr: "conversieratio (%)", conversiewaarde: "conversiewaarde (€)", roas: "ROAS (waarde/kosten)",
};

export function periodeTekst(p: Periode | null): string {
  return p ? `${p.van} t/m ${p.tot}` : "";
}

function vergelijkingTekst(f: WeekFeit): string {
  switch (f.vergelijking.soort) {
    case "vorige_week": return `vorige week (${periodeTekst(f.vergelijking.periode)})`;
    case "gem_4_weken": return `gemiddelde per week over 4 weken (${periodeTekst(f.vergelijking.periode)})`;
    case "doel": return "doel uit de klantinstellingen";
  }
}

const tg = (n: number | null): string => (n == null ? "—" : nlGetal(n));

/** De feitentabel zoals het model hem krijgt: een regel per feit, getallen in nl-NL. */
export function feitenBlok(set: WeekFeitenSet): string {
  if (set.feiten.length === 0) {
    return `## Voorberekende feiten (door code berekend uit de dagdata per campagne)\nGeen feiten beschikbaar: ${set.melding ?? "onbekende reden"}. Elke aanbeveling wordt daardoor "eerst controleren".`;
  }
  // Een regel per feit en geen tabel: campagnenamen dragen vaak zelf een "|" ("GRT | Search | NL"),
  // en dan is een pipe-tabel voor het model niet meer eenduidig te lezen.
  const pct = (n: number | null): string => (n == null ? "—" : `${n > 0 ? "+" : ""}${nlGetal(n)}%`);
  const regels = set.feiten.map((f) => `${f.id}: campagne "${f.campagne}"; ${METRIEK_LABEL[f.metric]} deze week ${tg(f.waarde)}; tegen ${vergelijkingTekst(f)} ${tg(f.vergelijking.waarde)}; verschil ${tg(f.vergelijking.verschil)} (${pct(f.vergelijking.verschil_pct)})`);
  return [
    `## Voorberekende feiten (door code berekend uit de dagdata per campagne)`,
    `Week: ${periodeTekst(set.week)} (de laatste afgesloten week). Elk feit is één campagne, één metric, deze week, en één vergelijking. Getallen in Nederlandse notatie.`,
    ...(set.melding ? [`Let op: ${set.melding}.`] : []),
    ``,
    ...regels,
  ].join("\n");
}

const BRON_KOLOM: Record<FeitMetriek, string> = {
  kosten: "cost", klikken: "clicks", conversies: "conversions", cpa: "cpa", cvr: "cvr",
  conversiewaarde: "conversions_value", roas: "roas",
};

/**
 * De feiten als losse brondata-delen voor de brondata-toets: per feit een object met de kolomnaam
 * van zijn soort, zodat een bedrag bij de bedragen komt en een telling bij de tellingen. Losse
 * delen en geen array: anders telt bouwBronFeiten kolomtotalen over alle feiten op, en die sommen
 * bestaan nergens.
 */
export function feitenAlsBronDelen(set: WeekFeitenSet): Array<Record<string, number>> {
  const uit: Array<Record<string, number>> = [];
  for (const f of set.feiten) {
    const k = BRON_KOLOM[f.metric];
    for (const w of [f.waarde, f.vergelijking.waarde, f.vergelijking.verschil]) if (w != null) uit.push({ [k]: w });
    if (f.vergelijking.verschil_pct != null) uit.push({ verschil_pct: f.vergelijking.verschil_pct });
  }
  return uit;
}

// ── De poort ───────────────────────────────────────────────────────────────────────────────────

export type PoortStatus = "uitvoerbaar" | "eerst_controleren";

export interface AdviesPoortUitkomst {
  status: PoortStatus;
  /** Waarom "eerst controleren": welk cijfer, welke data ontbreekt, wat de specialist eerst nagaat. */
  redenen: string[];
  /** De genoemde feit-id's die bestaan. */
  feitIds: string[];
  /** Grijpt het advies in (budget, bod, pauzeren)? */
  ingrijpend: boolean;
  observatie: string | null;
  verklaringen: string[];
}

/** Een advies dat het budget, het bod of de levering van een campagne verandert. */
// "bieding" en "biedstrategie", niet "bied\w*": dan is "de campagne biedt ruimte" een ingreep.
const INGRIJPEND_TEKST = /\b(budget\w*|dagbudget\w*|bod|boden|bieding\w*|biedstrategie\w*|tcpa|troas|target[- ]?(cpa|roas)|pauzeer\w*|pauzeren|stopzetten|zet\b.{0,40}\buit\b)/i;
/** Een advies dat alleen iets nagaat: controleren is geen ingreep. */
const CONTROLE_TEKST = /^\s*(controleer|check|verifieer|ga na|bekijk|onderzoek|kijk na|test of)\b/i;
const INGRIJPEND_TAAK: ReadonlySet<string> = new Set(["budget", "bid"]);
const CONTROLE_TAAK: ReadonlySet<string> = new Set(["tracking", "audit"]);

export function isIngrijpend(rec: Pick<Recommendation, "hypothesis">, taken: ReadonlyArray<Pick<Task, "action_type">>): boolean {
  if (taken.some((t) => INGRIJPEND_TAAK.has(t.action_type))) return true;
  if (CONTROLE_TEKST.test(rec.hypothesis) && taken.every((t) => CONTROLE_TAAK.has(t.action_type))) return false;
  return INGRIJPEND_TEKST.test(rec.hypothesis);
}

/** Rust het advies op een verklaring en niet op een observatie? */
export function rustOpVerklaring(rec: Recommendation): boolean {
  if (rec.source === "hypothesis" || rec.evidence_level === "hypothesis" || rec.steunt_op === "verklaring") return true;
  // Zegt het model niets over waar het advies op rust, dan beslist de vorm: alleen verklaringen en
  // geen observatie is een verklaring. De feiten zelf toetst de poort apart.
  if (rec.steunt_op === "observatie") return false;
  return !rec.observatie && (rec.verklaringen?.length ?? 0) > 0;
}

/** Een waarde uit een feit met de afrondingsstap waarmee de code hem opsloeg. */
interface Kandidaat { waarde: number; stap: number }

function kandidaten(f: WeekFeit, soort: CijferSoort): Kandidaat[] {
  const v = [f.waarde, f.vergelijking.waarde];
  const verschil = f.vergelijking.verschil;
  const uit: Array<[number | null, number]> = [];
  if (soort === "percentage") {
    uit.push([f.vergelijking.verschil_pct, 0.1]);
    if (f.metric === "cvr") uit.push(...[...v, verschil].map((x): [number | null, number] => [x, 0.01]));
    if (f.metric === "roas") uit.push(...v.map((x): [number | null, number] => [x == null ? null : x * 100, 1]));
  } else if (soort === "bedrag") {
    if (f.metric === "kosten" || f.metric === "cpa" || f.metric === "conversiewaarde") uit.push(...[...v, verschil].map((x): [number | null, number] => [x, 0.01]));
  } else if (f.metric === "klikken" || f.metric === "conversies" || f.metric === "roas") {
    uit.push(...[...v, verschil].map((x): [number | null, number] => [x, 0.01]));
  }
  return uit
    .filter((x): x is [number, number] => x[0] != null && Number.isFinite(x[0]))
    .map(([w, stap]) => ({ waarde: Math.abs(w), stap }));
}

function past(waarde: number, stap: number, k: Kandidaat): boolean {
  // De afronding aan beide kanten telt: "€ 52" dekt 51,50 tot 52,50, en "33,33%" past bij een feit
  // dat de code op 33,3% afrondde.
  const tol = Math.max(stap, k.stap) / 2;
  return Math.abs(Math.abs(waarde) - k.waarde) <= tol + tol * 1e-6 + 1e-9;
}

function feitLabel(f: WeekFeit): string {
  return `${f.id}: ${f.campagne}, ${METRIEK_LABEL[f.metric]}, ${periodeTekst(f.periode)} tegen ${vergelijkingTekst(f)}`;
}

/**
 * Toetst één aanbeveling. `taken` zijn de taken die bij deze aanbeveling horen, `bevinding` de
 * bevinding waar hij aan hangt (of undefined).
 */
export function toetsAdvies(
  rec: Recommendation,
  taken: readonly Task[],
  bevinding: Finding | undefined,
  set: WeekFeitenSet,
): AdviesPoortUitkomst {
  const redenen: string[] = [];
  const perId = new Map(set.feiten.map((f) => [f.id, f]));
  const genoemd = rec.feit_ids ?? [];
  const onbekend = genoemd.filter((id) => !perId.has(id));
  const geldig = genoemd.filter((id) => perId.has(id));
  const feiten = geldig.map((id) => perId.get(id)!);

  if (set.feiten.length === 0) {
    redenen.push(`er zijn voor deze run geen weekfeiten berekend (${set.melding ?? "onbekende reden"}), dus geen enkel cijfer in dit advies is door de code bevestigd`);
  } else if (genoemd.length === 0) {
    redenen.push("het advies noemt geen feit-id: niet na te gaan op welk cijfer het rust");
  } else if (geldig.length === 0) {
    redenen.push(`de genoemde feit-id's (${onbekend.join(", ")}) bestaan niet`);
  } else if (onbekend.length > 0) {
    redenen.push(`feit-id ${onbekend.join(", ")} bestaat niet`);
  }

  // Elk bedrag, percentage en aantal in het advies, de onderbouwing, de observatie en de
  // verklaringen. expected_result niet: daar staat de belofte ("CPA onder € 40"), geen bewering over
  // de data; zie ook toetsExtractie. De doelen uit de klantinstellingen gelden overal: ze zijn
  // ingesteld, niet gemeten, en horen bij geen campagne of periode.
  const doelwaarden = [set.doelen.cpa, set.doelen.roas].filter((x): x is number => x != null);
  const teksten = [rec.hypothesis, rec.rationale, rec.observatie ?? "", ...(rec.verklaringen ?? [])];
  if (set.feiten.length > 0) {
    for (const tekst of teksten) {
      for (const c of leesCijfers(tekst)) {
        const w = c.getal.waarde;
        if (feiten.some((f) => kandidaten(f, c.soort).some((k) => past(w, c.getal.stap, k)))) continue;
        if (c.soort !== "percentage" && doelwaarden.some((d) => past(w, c.getal.stap, { waarde: d, stap: 0 }))) continue;
        const elders = set.feiten.find((f) => kandidaten(f, c.soort).some((k) => past(w, c.getal.stap, k)));
        const geschreven = `"${c.tekst.trim()}"`;
        if (elders && feiten.length > 0) {
          redenen.push(`${geschreven} hoort bij ${feitLabel(elders)}, niet bij de genoemde feiten (${geldig.join(", ")})`);
        } else if (elders) {
          redenen.push(`${geschreven} staat wel in ${feitLabel(elders)}, maar dat feit is niet genoemd`);
        } else {
          redenen.push(`${geschreven} staat in geen enkel feit van deze week: nagaan waar dit cijfer vandaan komt`);
        }
      }
    }
  }

  // De campagne waar het advies over gaat, moet die van de genoemde feiten zijn.
  if (feiten.length > 0) {
    const genoemdeCampagnes = new Set(feiten.map((f) => normaal(f.campagne)));
    const bekend = new Map(set.feiten.map((f) => [normaal(f.campagne), f.campagne]));
    const geraakt = [
      ...taken.map((t) => t.affected_campaign).filter((x): x is string => !!x && x.trim().length > 0),
      ...(bevinding?.entity_type === "campaign" ? [bevinding.entity_name] : []),
    ];
    for (const naam of [...new Set(geraakt.map((x) => x.trim()))]) {
      const n = normaal(naam);
      if (genoemdeCampagnes.has(n)) continue;
      redenen.push(bekend.has(n)
        ? `het advies raakt campagne ${naam}, maar de genoemde feiten gaan over ${[...new Set(feiten.map((f) => f.campagne))].join(", ")}`
        : `over campagne ${naam} zijn deze week geen feiten berekend`);
    }
  }

  // Een ingreep mag niet op alleen een verklaring rusten.
  const ingrijpend = isIngrijpend(rec, taken);
  if (ingrijpend && rustOpVerklaring(rec)) {
    const v = rec.verklaringen?.[0];
    redenen.push(`dit advies grijpt in (budget, bod of pauzeren) maar rust op een verklaring die de data niet bevestigt${v ? ` ("${v}")` : ""}: controleer eerst die verklaring`);
  }

  return {
    status: redenen.length > 0 ? "eerst_controleren" : "uitvoerbaar",
    redenen: [...new Set(redenen)],
    feitIds: geldig,
    ingrijpend,
    observatie: rec.observatie ?? null,
    verklaringen: rec.verklaringen ?? [],
  };
}

/** Voegt een reden toe die een andere poort vond (bijvoorbeeld de entiteitspoort). */
export function metReden(u: AdviesPoortUitkomst, reden: string): AdviesPoortUitkomst {
  return u.redenen.includes(reden) ? u : { ...u, status: "eerst_controleren", redenen: [...u.redenen, reden] };
}

/**
 * Verwerkt de markeringen van de entiteitspoort in de poortuitkomsten: een aanbeveling die een
 * entiteit buiten de invoer van dit kanaal noemt, wordt ook "eerst controleren", en zijn taken
 * worden controletaken. Eén plek, zodat productie en proefbank hetzelfde doen.
 */
export function metEntiteitMarkeringen(
  uitkomsten: readonly AdviesPoortUitkomst[],
  gemarkeerd: ReadonlyArray<{ soort: "aanbeveling" | "taak"; index: number; namen: string[] }>,
  tasks: readonly Task[],
  kanaalLabel: string,
): { uitkomsten: AdviesPoortUitkomst[]; tasks: Task[] } {
  const uit = [...uitkomsten];
  for (const g of gemarkeerd) {
    if (g.soort !== "aanbeveling" || !uit[g.index]) continue;
    uit[g.index] = metReden(uit[g.index], `het advies noemt ${g.namen.map((n) => `'${n}'`).join(", ")}, niet in de ${kanaalLabel}-invoer van deze run`);
  }
  return {
    uitkomsten: uit,
    tasks: tasks.map((t) => (uit[t.recommendation_index]?.status === "eerst_controleren" ? alsControleTaak(t, uit[t.recommendation_index]) : t)),
  };
}

export const EERST_CONTROLEREN_TITEL = "Eerst controleren:";

export interface AdviesPoortResultaat {
  recommendations: Recommendation[];
  tasks: Task[];
  uitkomsten: AdviesPoortUitkomst[];
  eerstControleren: number;
}

/**
 * De poort over een hele extractie. Een aanbeveling die "eerst controleren" wordt, verliest
 * direct_action; zijn taken worden controletaken (soort audit, titel begint met "Eerst
 * controleren:", de reden en de oorspronkelijke soort in de beschrijving). Niets valt weg.
 */
export function pasAdviesPoortToe(
  findings: readonly Finding[],
  recs: readonly Recommendation[],
  tasks: readonly Task[],
  set: WeekFeitenSet,
): AdviesPoortResultaat {
  const uitkomsten = recs.map((rec, i) => toetsAdvies(
    rec,
    tasks.filter((t) => t.recommendation_index === i),
    rec.finding_index != null ? findings[rec.finding_index] : undefined,
    set,
  ));
  return {
    recommendations: recs.map((rec, i) => (uitkomsten[i].status === "eerst_controleren" && rec.action_readiness === "direct_action"
      ? { ...rec, action_readiness: "investigate_first" as const }
      : rec)),
    tasks: tasks.map((t) => {
      const u = uitkomsten[t.recommendation_index];
      return u?.status === "eerst_controleren" ? alsControleTaak(t, u) : t;
    }),
    uitkomsten,
    eerstControleren: uitkomsten.filter((u) => u.status === "eerst_controleren").length,
  };
}

export function alsControleTaak(t: Task, u: AdviesPoortUitkomst): Task {
  if (t.title.startsWith(EERST_CONTROLEREN_TITEL)) return t;
  return {
    ...t,
    title: `${EERST_CONTROLEREN_TITEL} ${t.title}`,
    description: `Niet uitvoeren voordat dit is nagegaan: ${u.redenen.join("; ")}. Daarna pas (${t.action_type}): ${t.description}`,
    action_type: "audit",
  };
}

// ── Opslaan en teruglezen ───────────────────────────────────────────────────────────────────────
//
// sop_recommendations heeft geen metadatakolom, en een migratie hoort niet bij deze stap: de lagen
// en de status gaan daarom als vaste regels in de onderbouwing (rationale). Leesbaar voor wie de
// tekst los leest (PDF, maandoverdracht), en terug te lezen door leesAdviesLagen. In
// sprint_hypotheses staan ze daarnaast als metadata.cijferpoort.

const PREFIX = {
  status: "Eerst controleren: ",
  observatie: "Observatie: ",
  verklaring: "Mogelijke verklaring (onzeker): ",
  onderbouwing: "Onderbouwing: ",
  feiten: "Feiten: ",
} as const;

/** De onderbouwing met de lagen erin, voor sop_recommendations.rationale en sprint_hypotheses. */
export function rationaleMetLagen(rationale: string, u: AdviesPoortUitkomst): string {
  // Een regel per reden en per verklaring, en elke regel zonder eigen regeleinde: een scheidingsteken
  // als " | " kan niet, campagnenamen dragen het zelf ("GRT | Search | NL").
  const regel = (x: string) => x.replace(/\s*\n\s*/g, " ").trim();
  return [
    ...(u.status === "eerst_controleren" ? u.redenen.map((r) => `${PREFIX.status}${regel(r)}`) : []),
    ...(u.observatie ? [`${PREFIX.observatie}${regel(u.observatie)}`] : []),
    ...u.verklaringen.map((v) => `${PREFIX.verklaring}${regel(v)}`),
    `${PREFIX.onderbouwing}${regel(rationale)}`,
    `${PREFIX.feiten}${u.feitIds.length > 0 ? u.feitIds.join(", ") : "geen"}`,
  ].join("\n");
}

/** Wat sprint_hypotheses.metadata.cijferpoort draagt. */
export function poortMetadata(u: AdviesPoortUitkomst): Record<string, unknown> {
  return { status: u.status, redenen: u.redenen, feit_ids: u.feitIds, observatie: u.observatie, verklaringen: u.verklaringen, ingrijpend: u.ingrijpend };
}

export interface AdviesLagen {
  status: PoortStatus;
  redenen: string[];
  observatie: string | null;
  verklaringen: string[];
  onderbouwing: string | null;
  feitIds: string[];
  /** Regels die bij geen laag horen (bijvoorbeeld de meetbaarheidsmelding). */
  overig: string[];
}

/**
 * Leest de lagen terug uit een onderbouwing. Null als de tekst ze niet draagt (elke andere bron,
 * en alles van vóór deze poort): dan toont het scherm hem zoals altijd.
 */
export function leesAdviesLagen(rationale: string | null | undefined): AdviesLagen | null {
  if (!rationale) return null;
  const regels = rationale.split("\n");
  if (!regels.some((r) => r.startsWith(PREFIX.feiten)) || !regels.some((r) => r.startsWith(PREFIX.onderbouwing))) return null;
  const uit: AdviesLagen = { status: "uitvoerbaar", redenen: [], observatie: null, verklaringen: [], onderbouwing: null, feitIds: [], overig: [] };
  for (const r of regels) {
    if (r.startsWith(PREFIX.status)) { uit.status = "eerst_controleren"; uit.redenen.push(r.slice(PREFIX.status.length)); }
    else if (r.startsWith(PREFIX.observatie)) uit.observatie = r.slice(PREFIX.observatie.length);
    else if (r.startsWith(PREFIX.verklaring)) uit.verklaringen.push(r.slice(PREFIX.verklaring.length));
    else if (r.startsWith(PREFIX.onderbouwing)) uit.onderbouwing = r.slice(PREFIX.onderbouwing.length);
    else if (r.startsWith(PREFIX.feiten)) uit.feitIds = r.slice(PREFIX.feiten.length).split(/,\s*/).filter((x) => /^F\d+$/.test(x));
    else if (r.trim()) uit.overig.push(r.trim());
  }
  return uit;
}

/** De poortuitkomst uit sprint_hypotheses.metadata, of null. */
export function poortUitMetadata(metadata: unknown): { status: PoortStatus; redenen: string[]; observatie: string | null; verklaringen: string[] } | null {
  const c = (metadata as { cijferpoort?: Record<string, unknown> } | null | undefined)?.cijferpoort;
  if (!c || (c.status !== "uitvoerbaar" && c.status !== "eerst_controleren")) return null;
  const lijst = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []);
  return {
    status: c.status,
    redenen: lijst(c.redenen),
    observatie: typeof c.observatie === "string" ? c.observatie : null,
    verklaringen: lijst(c.verklaringen),
  };
}
