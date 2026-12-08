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
//  - toetsAdvies BLOKKEERT. De aanbeveling wordt "eerst controleren" (geen uitvoerbare actie, wel
//    zichtbaar, met de reden; niets verdwijnt stil) bij:
//      - geen geldig feit-id, meer dan MAX_FEITEN_PER_ADVIES feiten, of feiten over meer dan
//        MAX_CAMPAGNES_PER_ADVIES campagnes (wie alles noemt, wijst niets aan);
//      - een bedrag, percentage of aantal in hypothesis, rationale, observatie, verklaringen, of in
//        title, description of current_value van de taken, dat niet past bij een genoemd feit van
//        de campagne, metric en periode die de ZIN noemt, of met de verkeerde richting (zie "Een
//        getal in zijn context" hieronder);
//      - een taak, bevinding of campagnenaam in het advies over een campagne zonder genoemd feit;
//      - een ingreep (budget, bod, uitgaven, pauzeren, opschalen, verschuiven; ook in de taaktekst,
//        welke action_type de taak ook heeft) die alleen op een verklaring of vermoeden rust.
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

/** Hoeveel feiten een aanbeveling hooguit noemt: wie alles noemt, wijst niets aan. */
export const MAX_FEITEN_PER_ADVIES = 8;
/** Over hoeveel campagnes (het account niet meegeteld) de genoemde feiten hooguit gaan. */
export const MAX_CAMPAGNES_PER_ADVIES = 3;

// ── Wanneer grijpt een advies in ──────────────────────────────────────────────────────────────
//
// Een advies dat het budget, het bod of de levering van een campagne verandert. "bieding" en
// "biedstrategie", niet "bied\w*": dan is "de campagne biedt ruimte" een ingreep. Ook de gangbare
// omschrijvingen zonder die woorden: op pauze, stop, uitgaven of spend omhoog, opschalen,
// afschalen, verschuiven (tweede ronde: "Zet Shop op pauze" met een structure-taak glipte erdoor).
const INGRIJPEND_TEKST = new RegExp([
  String.raw`\b(?:dag)?budget\w*`, String.raw`\bbod\b`, String.raw`\bboden\b`, String.raw`\bbieding\w*`, String.raw`\bbiedstrategie\w*`,
  String.raw`\bt(?:cpa|roas)\b`, String.raw`\btarget[- ]?(?:cpa|roas)\b`, String.raw`\bdoel-?(?:cpa|roas)\b`,
  String.raw`\bpauze\w*`, String.raw`\bpauzeer\w*`, String.raw`\bpauzeren\b`, String.raw`\bstop(?:zetten|pen|t)?\b`, String.raw`\bzet\b.{0,40}\buit\b`, String.raw`\buitzetten\b`,
  String.raw`\buitgaven\b`, String.raw`\bspend\b`, String.raw`\bopschal\w*`, String.raw`\bschaal\b.{0,40}\bop\b`, String.raw`\bafschal\w*`,
  String.raw`\bverschuif\w*`, String.raw`\bverschuiv\w*`, String.raw`\bherverdeel\w*`, String.raw`\bschuif\b`,
].join("|"), "i");
/** Een advies dat alleen iets nagaat: controleren is geen ingreep. */
const CONTROLE_TEKST = /^\s*(?:eerst controleren:\s*)?(controleer|check|verifieer|ga na|bekijk|onderzoek|kijk na|test of)\b/i;
const INGRIJPEND_TAAK: ReadonlySet<string> = new Set(["budget", "bid"]);
const CONTROLE_TAAK: ReadonlySet<string> = new Set(["tracking", "audit"]);

type TaakTekst = Pick<Task, "action_type"> & Partial<Pick<Task, "title" | "description" | "target_value">>;

/** Een taak grijpt in door zijn soort (budget, bod), of door wat er staat, welke soort hij ook heeft. */
function taakGrijptIn(t: TaakTekst): boolean {
  if (INGRIJPEND_TAAK.has(t.action_type)) return true;
  if (CONTROLE_TAAK.has(t.action_type) && CONTROLE_TEKST.test(t.title ?? "")) return false;
  if (CONTROLE_TEKST.test(t.title ?? "") && !INGRIJPEND_TEKST.test(t.target_value ?? "")) return false;
  return [t.title, t.description, t.target_value].some((x) => !!x && INGRIJPEND_TEKST.test(x));
}

export function isIngrijpend(rec: Pick<Recommendation, "hypothesis">, taken: readonly TaakTekst[]): boolean {
  if (taken.some(taakGrijptIn)) return true;
  if (CONTROLE_TEKST.test(rec.hypothesis)) return false;
  return INGRIJPEND_TEKST.test(rec.hypothesis);
}

/**
 * Rust het advies op een verklaring en niet op een observatie? Een expliciete steunt_op
 * "observatie" met minstens één geldig feit en een observatie gaat voor op source "hypothesis":
 * in de Google-weekly komen alleen aanbevelingen met die source in de Goedkeuringswachtrij, en
 * anders was elk ingrijpend experiment daar nooit te accepteren, ook niet op gemeten feiten.
 * evidence_level "hypothesis" blijft wel tellen: dan zegt het model zelf dat het bewijs een
 * vermoeden is.
 */
export function rustOpVerklaring(rec: Recommendation, heeftGeldigeFeiten = false): boolean {
  if (rec.steunt_op === "verklaring" || rec.evidence_level === "hypothesis") return true;
  if (rec.steunt_op === "observatie" && heeftGeldigeFeiten && !!rec.observatie?.trim()) return false;
  if (rec.source === "hypothesis") return true;
  if (rec.steunt_op === "observatie") return false;
  // Zegt het model niets over waar het advies op rust, dan beslist de vorm: alleen verklaringen en
  // geen observatie is een verklaring. De feiten zelf toetst de poort apart.
  return !rec.observatie && (rec.verklaringen?.length ?? 0) > 0;
}

// ── Een getal in zijn context ─────────────────────────────────────────────────────────────────
//
// Eerste ronde: een getal mocht bij ELK genoemd feit passen. Wie het account erbij noemde (of alle
// feiten), bracht zo elk accountcijfer als campagnecijfer, klikken als conversies, en vorige week als
// deze week. Nu leest de poort per getal uit de zin waar het staat:
//  - de campagne: de dichtstbijzijnde campagnenaam ervoor in dezelfde zin (of "account"/"totaal");
//    staat er geen, dan de campagne waar het advies over gaat (hypothesis, taken, bevinding);
//  - de metric: het dichtstbijzijnde metriekwoord dat bij de soort past (een bedrag is kosten, CPA of
//    conversiewaarde; "35 conversies" is conversies);
//  - de periode: "deze week" (dan de waarde van deze week), "vorige week", "gemiddeld/4 weken" of
//    "doel" (dan de vergelijking van dat soort). "tegen vorige week", "dan vorige week", "boven het
//    doel" maken het getal juist een cijfer van deze week of een verschil daartegen;
//  - de richting: steeg, daalde, hoger, lager, +, - moet bij het teken van het verschil passen.
// Een verschil als bedrag of aantal ("€ 35") telt alleen als de zin het een verandering noemt
// (een teken of een richtingswoord): anders leest "kostte € 35" als een verschil van € 35.
// Wat niet eenduidig te lezen is, valt terug op de ruimere toets binnen de campagne(s) van het
// advies; een getal dat binnen zijn gelezen context bij geen genoemd feit past, maakt het advies
// "eerst controleren".

type Rol = "waarde" | "vergelijking" | "verschil";
type MetriekContext = FeitMetriek | "anders";

/** Een waarde uit een feit met de afrondingsstap waarmee de code hem opsloeg. */
interface Kandidaat { waarde: number; stap: number; rol: Rol; feit: WeekFeit }

function kandidaten(f: WeekFeit, soort: CijferSoort): Kandidaat[] {
  const uit: Kandidaat[] = [];
  const voeg = (w: number | null, stap: number, rol: Rol) => { if (w != null && Number.isFinite(w)) uit.push({ waarde: w, stap, rol, feit: f }); };
  const drie = (stap: number, factor = 1) => {
    voeg(f.waarde == null ? null : f.waarde * factor, stap, "waarde");
    voeg(f.vergelijking.waarde == null ? null : f.vergelijking.waarde * factor, stap, "vergelijking");
    voeg(f.vergelijking.verschil == null ? null : f.vergelijking.verschil * factor, stap, "verschil");
  };
  if (soort === "percentage") {
    voeg(f.vergelijking.verschil_pct, 0.1, "verschil");
    if (f.metric === "cvr") drie(0.01);
    if (f.metric === "roas") drie(1, 100);
  } else if (soort === "bedrag") {
    if (f.metric === "kosten" || f.metric === "cpa" || f.metric === "conversiewaarde") drie(0.01);
  } else if (f.metric === "klikken" || f.metric === "conversies" || f.metric === "roas") {
    drie(0.01);
  }
  return uit;
}

function past(waarde: number, stap: number, k: { waarde: number; stap: number }): boolean {
  // De afronding aan beide kanten telt: "€ 52" dekt 51,50 tot 52,50, en "33,33%" past bij een feit
  // dat de code op 33,3% afrondde. Grootte hier; de richting toetst de context apart.
  const tol = Math.max(stap, k.stap) / 2;
  return Math.abs(Math.abs(waarde) - Math.abs(k.waarde)) <= tol + tol * 1e-6 + 1e-9;
}

interface Vondst<T> { start: number; eind: number; wat: T }

function zoekAlle<T>(tekst: string, lijst: ReadonlyArray<readonly [RegExp, T]>): Array<Vondst<T>> {
  const uit: Array<Vondst<T>> = [];
  for (const [re, wat] of lijst) {
    for (const m of tekst.matchAll(re)) {
      const start = m.index ?? 0;
      const eind = start + m[0].length;
      if (m[0].length === 0 || uit.some((v) => start < v.eind && eind > v.start)) continue;
      uit.push({ start, eind, wat });
    }
  }
  return uit.sort((a, b) => a.start - b.start);
}

// Langste eerst: "kosten per conversie" is een CPA, geen kosten en geen conversies.
const METRIEK_WOORDEN: ReadonlyArray<readonly [RegExp, MetriekContext]> = [
  [/kosten per (?:conversie|lead|aankoop)|cost per (?:conversion|lead)|\bcpa\b|\bcpl\b/gi, "cpa"],
  [/conversieratio|conversiepercentage|\bcvr\b|conversion rate/gi, "cvr"],
  [/conversiewaarde|\bomzet\b|\bopbrengst\w*/gi, "conversiewaarde"],
  [/\broas\b/gi, "roas"],
  [/\bctr\b|\bcpc\b|\bcpm\b|\bimpressie\w*|\bvertoning\w*|\bsessies\b|\bbezoekers\b/gi, "anders"],
  [/\bconversies?\b|\bconversions?\b|\bleads?\b|\baankopen\b|\btransacties\b|\baanvragen\b|\binschrijvingen\b|\bregistraties\b/gi, "conversies"],
  [/\bklik(?:ken|s)?\b|\bclicks?\b/gi, "klikken"],
  [/\bkost(?:en|te|ten)?\b|\buitgaven\b|\buitgegeven\b|\bbesteed\b|\bspend\b/gi, "kosten"],
];

const PAST_BIJ: Record<CijferSoort, ReadonlySet<MetriekContext>> = {
  bedrag: new Set<MetriekContext>(["kosten", "cpa", "conversiewaarde", "anders"]),
  aantal: new Set<MetriekContext>(["klikken", "conversies", "roas", "anders"]),
  percentage: new Set<MetriekContext>(["kosten", "cpa", "conversiewaarde", "klikken", "conversies", "cvr", "roas", "anders"]),
};

type PeriodeWoord = "deze_week" | FeitVergelijking;
const PERIODE_WOORDEN: ReadonlyArray<readonly [RegExp, PeriodeWoord]> = [
  [/\bvorige week\b|\bde week ervoor\b|\bweek (?:ervoor|daarvoor)\b|\bvoorgaande week\b/gi, "vorige_week"],
  [/\bdeze week\b|\bafgelopen week\b|\blaatste week\b|\bvan de week\b/gi, "deze_week"],
  [/\bgemiddel\w*|\b(?:4|vier)[- ]?weeks\w*|\b(?:4|vier) weken\b/gi, "gem_4_weken"],
  [/\bdoel(?:en|-?cpa|-?roas|waarde)?\b|\btarget\b/gi, "doel"],
];
/** "tegen vorige week", "dan vorige week", "boven het doel": het getal is van deze week (of het verschil). */
const ALS_REFERENTIE = /(?:ten opzichte van|t\.o\.v\.?|tegen(?:over)?|dan|vergeleken met|versus|vs\.?|boven|onder|sinds)\s+(?:(?:het|de|die van|dat van)\s+)?$/i;

const OMHOOG = /\b(?:steeg|stegen|gestegen|stijg\w*|toename|toegenomen|nam toe|namen toe|hoger|meer|groei\w*|gegroeid|omhoog|opgelopen|liepen? op|loopt op|boven|duurder|extra)\b/gi;
const OMLAAG = /\b(?:daalde|daalden|gedaald|daling|daal\w*|afname|afgenomen|nam af|namen af|lager|minder|omlaag|zakte|zakten|gezakt|onder|goedkoper|teruggelopen|liepen? terug|loopt terug)\b/gi;
const RICHTING_WOORDEN: ReadonlyArray<readonly [RegExp, 1 | -1]> = [[OMHOOG, 1], [OMLAAG, -1]];

/** Een nieuw voorgesteld getal in de adviestekst: "verlaag naar € 90", "€ 999 -> € 50", "nieuw dagbudget € 40". */
const VOORSTEL_VOOR = /(?:(?:\bnaar|\btot|\bop)\s*(?:een\s+|het\s+|maximaal\s+|max\.?\s+|circa\s+|ca\.?\s+|ongeveer\s+)?|(?:->|→|=>)\s*|\b(?:nieuw\w*|maximaal|max\.?|maximum|plafond)\b[^\d€$£]{0,25})$/i;
const ACTIEWERKWOORD = /\b(?:verlaag|verhoog|zet|stel|breng|beperk|begrens|maximeer|verschuif|schuif|wijzig|pas|verander|update)\b/gi;
/** Een werkwoord dat iets over de data zegt: na zo'n woord is "naar € 60" een meting, geen voorstel. */
const MEETWERKWOORD = /\b(?:steeg|stegen|gestegen|daalde|daalden|gedaald|liep\w*|zakte\w*|gezakt|was|waren|is|kost\w*|bedroeg\w*|klom|klommen)\b/i;

/**
 * Is dit getal een nieuw voorgesteld getal in de adviestekst? Ja na een pijl ("€ 999 -> € 50"), na
 * "nieuw(e) ...", "maximaal" of "plafond", en na "naar", "tot" of "op" als er in de zin een
 * actiewerkwoord voor staat (verlaag, verhoog, zet, ...) zonder meetwerkwoord ertussen: in "Verlaag
 * het bod: de CPA steeg naar € 60" is € 60 een bewering over de data en wordt hij getoetst.
 */
function isVoorstel(ervoor: string): boolean {
  if (!VOORSTEL_VOOR.test(ervoor)) return false;
  if (/(?:->|→|=>)\s*$/.test(ervoor) || /\b(?:nieuw\w*|maximaal|max\.?|maximum|plafond)\b[^\d€$£]{0,25}$/i.test(ervoor)) return true;
  const acties = [...ervoor.matchAll(ACTIEWERKWOORD)];
  if (acties.length === 0) return false;
  const laatste = acties[acties.length - 1];
  return !MEETWERKWOORD.test(ervoor.slice((laatste.index ?? 0) + laatste[0].length));
}

const ACCOUNT_WOORD = /\baccount\w*|\balle campagnes\b|(?<!\bin\s)\btota(?:al|le)\b/gi;
const ACCOUNT_SLEUTEL = normaal(ACCOUNT_TOTAAL);

function campagneWoorden(set: WeekFeitenSet): ReadonlyArray<readonly [RegExp, string]> {
  const namen = [...new Set(set.feiten.map((f) => f.campagne).filter((n) => n !== ACCOUNT_TOTAAL))]
    .sort((a, b) => b.length - a.length);
  const esc = (s: string) => s.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return [
    ...namen.map((n): readonly [RegExp, string] => [new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, "giu"), normaal(n)]),
    [ACCOUNT_WOORD, ACCOUNT_SLEUTEL],
  ];
}

/** De campagnes die een tekst bij naam noemt (genormaliseerd, zonder het account). */
function genoemdeCampagnes(tekst: string, woorden: ReadonlyArray<readonly [RegExp, string]>): string[] {
  return [...new Set(zoekAlle(tekst, woorden).map((v) => v.wat).filter((x) => x !== ACCOUNT_SLEUTEL))];
}

interface GelezenContext {
  campagnes: Set<string>;
  /** Kwam de campagne uit de zin zelf, of uit het onderwerp van het advies? */
  campagneUitZin: boolean;
  metriek: MetriekContext | null;
  periode: PeriodeWoord | null;
  /** De periode is de referentie ("tegen vorige week"): het getal zelf is van deze week of een verschil. */
  periodeAlsReferentie: boolean;
  richting: 1 | -1 | null;
  /** Noemt de zin het een verandering (een teken of een richtingswoord)? */
  verandering: boolean;
}

const METRIEK_NAAM: Record<MetriekContext, string> = {
  kosten: "kosten", klikken: "klikken", conversies: "conversies", cpa: "CPA", cvr: "conversieratio",
  conversiewaarde: "conversiewaarde", roas: "ROAS", anders: "een metric zonder feiten (CTR, CPC, impressies, ...)",
};
const PERIODE_NAAM: Record<PeriodeWoord, string> = {
  deze_week: "deze week", vorige_week: "vorige week", gem_4_weken: "het 4-weeks gemiddelde", doel: "het doel",
};

function contextTekst(ctx: GelezenContext, namen: ReadonlyMap<string, string>): string {
  const camp = [...ctx.campagnes].map((c) => namen.get(c) ?? c).join(" of ");
  return [
    ctx.metriek ? METRIEK_NAAM[ctx.metriek] : null,
    camp ? `${ctx.campagneUitZin ? "" : "(onderwerp van het advies) "}${camp}` : null,
    ctx.periode ? (ctx.periodeAlsReferentie ? `tegen ${PERIODE_NAAM[ctx.periode]}` : PERIODE_NAAM[ctx.periode]) : null,
  ].filter(Boolean).join(", ");
}

interface Tekstbron {
  tekst: string;
  /** Adviestekst (hypothesis, taaktitel, -beschrijving): daar mag een nieuw voorgesteld getal staan. */
  advies: boolean;
  /** De campagnes waar deze tekst over gaat als de zin er zelf geen noemt (genormaliseerd). */
  onderwerp: ReadonlySet<string>;
}

/**
 * Toetst elk bedrag, percentage en aantal in één tekst tegen de genoemde feiten, in de context
 * waarin het staat. Geeft de redenen terug (leeg: alles klopt).
 */
function toetsTekstInContext(
  bron: Tekstbron,
  genoemd: readonly WeekFeit[],
  set: WeekFeitenSet,
  woorden: ReadonlyArray<readonly [RegExp, string]>,
): string[] {
  const { tekst } = bron;
  const cijfers = leesCijfers(tekst);
  if (cijfers.length === 0) return [];
  const redenen: string[] = [];
  const namen = new Map(set.feiten.map((f) => [normaal(f.campagne), f.campagne]));
  const doelwaarden = [set.doelen.cpa, set.doelen.roas].filter((x): x is number => x != null);
  const campagneVondsten = zoekAlle(tekst, woorden);
  const metriekVondsten = zoekAlle(tekst, METRIEK_WOORDEN);
  const periodeVondsten = zoekAlle(tekst, PERIODE_WOORDEN);
  const richtingVondsten = zoekAlle(tekst, RICHTING_WOORDEN);
  // Zinsgrenzen: een punt, uitroep- of vraagteken of puntkomma gevolgd door witruimte, of een regeleinde.
  // "1.650" en "t/m" breken geen zin; een dubbele punt ook niet ("Budget Shop: CPA was € 999").
  const grenzen = [...tekst.matchAll(/[.!?;]\s+|\n/g)].map((m) => [(m.index ?? 0), (m.index ?? 0) + m[0].length] as const);
  const zinVan = (pos: number): [number, number] => {
    let van = 0, tot = tekst.length;
    for (const [a, b] of grenzen) { if (b <= pos) van = b; else if (a >= pos) { tot = a; break; } }
    return [van, tot];
  };
  const getalTussen = (a: number, b: number, zelf: { start: number }): boolean =>
    cijfers.some((x) => x.start !== zelf.start && x.start >= a && x.eind <= b);

  /** De dichtstbijzijnde vondst in de zin: eerst ervoor (getallen ertussen mogen als `overGetallen`), anders erna zonder getal ertussen. */
  const dichtstbij = <T>(lijst: Array<Vondst<T>>, c: { start: number; eind: number }, opts: { overGetallen: boolean; beide?: boolean }): Vondst<T> | null => {
    const [van, tot] = zinVan(c.start);
    const voor = lijst.filter((v) => v.start >= van && v.eind <= c.start && (opts.overGetallen || !getalTussen(v.eind, c.start, c)));
    const na = lijst.filter((v) => v.start >= c.eind && v.eind <= tot && !getalTussen(c.eind, v.start, c));
    const besteVoor = voor.length > 0 ? voor[voor.length - 1] : null;
    const besteNa = na.length > 0 ? na[0] : null;
    if (opts.beide && besteVoor && besteNa) return c.start - besteVoor.eind <= besteNa.start - c.eind ? besteVoor : besteNa;
    return besteVoor ?? besteNa;
  };

  for (const c of cijfers) {
    const w = c.getal.waarde;
    const geschreven = `"${c.tekst.trim()}"`;

    // Een nieuw voorgesteld getal in de adviestekst is geen bewering over de data.
    if (bron.advies) {
      const [van] = zinVan(c.start);
      if (isVoorstel(tekst.slice(van, c.start))) continue;
    }

    // De context.
    const campVondst = dichtstbij(campagneVondsten, c, { overGetallen: true });
    const ctx: GelezenContext = {
      campagnes: campVondst ? new Set([campVondst.wat]) : new Set(bron.onderwerp),
      campagneUitZin: !!campVondst,
      metriek: null, periode: null, periodeAlsReferentie: false, richting: null, verandering: false,
    };
    const eigen = zoekAlle(c.tekst, METRIEK_WOORDEN)[0];
    if (eigen && PAST_BIJ[c.soort].has(eigen.wat)) ctx.metriek = eigen.wat;
    else {
      const m = dichtstbij(metriekVondsten.filter((v) => PAST_BIJ[c.soort].has(v.wat)), c, { overGetallen: true });
      ctx.metriek = m?.wat ?? null;
    }
    const p = dichtstbij(periodeVondsten, c, { overGetallen: false, beide: true });
    if (p) {
      ctx.periode = p.wat;
      // Alleen een periode NA het getal kan de referentie zijn: in "€ 105 tegen vorige week" is € 105
      // van deze week, in "tegen vorige week € 70" en "tegen gemiddeld € 80,50" is het getal zelf de
      // vergelijking.
      ctx.periodeAlsReferentie = p.wat !== "deze_week" && p.start >= c.eind && ALS_REFERENTIE.test(tekst.slice(Math.max(0, p.start - 30), p.start));
    }
    const teken = /^\s*[-−]/.test(c.tekst) || w < 0 ? -1 : /^\s*\+/.test(c.tekst) ? 1 : null;
    const r = dichtstbij(richtingVondsten, c, { overGetallen: false, beide: true });
    ctx.richting = teken ?? r?.wat ?? null;
    ctx.verandering = ctx.richting != null;

    // Het doel uit de klantinstellingen: ingesteld, niet gemeten, bij geen campagne of periode.
    if (c.soort !== "percentage" && (ctx.metriek === null || ctx.metriek === "cpa" || ctx.metriek === "roas")
      && doelwaarden.some((d) => past(w, c.getal.stap, { waarde: d, stap: 0 }))) continue;

    const inContext = (k: Kandidaat, metRichting: boolean): boolean => {
      if (!ctx.campagnes.has(normaal(k.feit.campagne))) return false;
      if (ctx.metriek && k.feit.metric !== ctx.metriek) return false;
      if (k.rol === "verschil" && c.soort !== "percentage" && !ctx.verandering) return false;
      if (ctx.periode === "deze_week" && k.rol === "vergelijking") return false;
      if (ctx.periode && ctx.periode !== "deze_week") {
        if (k.rol !== "waarde" && k.feit.vergelijking.soort !== ctx.periode) return false;
        if (ctx.periodeAlsReferentie ? k.rol === "vergelijking" : k.rol === "waarde") return false;
      }
      if (metRichting && k.rol === "verschil" && ctx.richting != null && k.waarde !== 0 && Math.sign(k.waarde) !== ctx.richting) return false;
      return past(w, c.getal.stap, k);
    };
    const alle = genoemd.flatMap((f) => kandidaten(f, c.soort));
    if (alle.some((k) => inContext(k, true))) continue;

    const gelezen = contextTekst(ctx, namen);
    const opRichting = alle.find((k) => inContext(k, false));
    if (opRichting) {
      const pct = opRichting.feit.vergelijking.verschil_pct;
      redenen.push(`${geschreven} past bij ${opRichting.feit.id} in grootte, maar de richting klopt niet: ${opRichting.feit.id} is ${pct != null && pct > 0 ? "een stijging" : "een daling"} (${feitLabel(opRichting.feit)})`);
      continue;
    }
    const alsVerschil = !ctx.verandering && c.soort !== "percentage"
      ? alle.find((k) => k.rol === "verschil" && ctx.campagnes.has(normaal(k.feit.campagne)) && (!ctx.metriek || k.feit.metric === ctx.metriek) && past(w, c.getal.stap, k))
      : undefined;
    if (alsVerschil) {
      redenen.push(`${geschreven}${gelezen ? ` (gelezen als ${gelezen})` : ""} is het verschil van ${alsVerschil.feit.id}, maar staat er als gemeten waarde; de waarde deze week is ${tg(alsVerschil.feit.waarde)} (${feitLabel(alsVerschil.feit)})`);
      continue;
    }
    // Waar het getal wel staat: eerst bij de genoemde feiten, dan bij de campagne uit de zin, dan overal.
    const pastErgens = (f: WeekFeit) => kandidaten(f, c.soort).some((k) => past(w, c.getal.stap, k));
    const elders = genoemd.find(pastErgens)
      ?? set.feiten.find((f) => ctx.campagnes.has(normaal(f.campagne)) && pastErgens(f))
      ?? set.feiten.find(pastErgens);
    const lezing = gelezen ? ` (gelezen als ${gelezen})` : "";
    if (elders && genoemd.includes(elders)) {
      redenen.push(`${geschreven}${lezing} past bij geen genoemd feit van die campagne, metric en periode; het hoort bij ${feitLabel(elders)}`);
    } else if (elders && genoemd.length > 0) {
      redenen.push(`${geschreven}${lezing} hoort bij ${feitLabel(elders)}, niet bij de genoemde feiten (${genoemd.map((f) => f.id).join(", ")})`);
    } else if (elders) {
      redenen.push(`${geschreven} staat wel in ${feitLabel(elders)}, maar dat feit is niet genoemd`);
    } else {
      redenen.push(`${geschreven}${lezing} staat in geen enkel feit van deze week: nagaan waar dit cijfer vandaan komt`);
    }
  }
  return redenen;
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
  const genoemd = [...new Set(rec.feit_ids ?? [])];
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

  // Wie alles noemt, wijst niets aan: met alle feit-id's paste elk cijfer ergens.
  const feitCampagnes = [...new Set(feiten.map((f) => f.campagne).filter((c) => c !== ACCOUNT_TOTAAL))];
  if (geldig.length > MAX_FEITEN_PER_ADVIES) {
    redenen.push(`het advies noemt ${geldig.length} feiten; een advies leunt op hooguit ${MAX_FEITEN_PER_ADVIES}, anders is niet na te gaan welk cijfer het draagt`);
  }
  if (feitCampagnes.length > MAX_CAMPAGNES_PER_ADVIES) {
    redenen.push(`de genoemde feiten gaan over ${feitCampagnes.length} campagnes (${feitCampagnes.join(", ")}); een advies gaat over hooguit ${MAX_CAMPAGNES_PER_ADVIES}`);
  }

  // Het onderwerp: de campagnes waar het advies over gaat. Uit de hypothesis, de taken en de
  // bevinding; zonder die, de campagnes van de genoemde feiten; zonder die, het account.
  const woorden = campagneWoorden(set);
  const bekend = new Map(set.feiten.map((f) => [normaal(f.campagne), f.campagne]));
  const geraakt = [
    ...taken.map((t) => t.affected_campaign).filter((x): x is string => !!x && x.trim().length > 0),
    ...(bevinding?.entity_type === "campaign" && bevinding.entity_name ? [bevinding.entity_name] : []),
  ];
  const inAdvies = genoemdeCampagnes(rec.hypothesis, woorden);
  const onderwerp = new Set<string>([...geraakt.map(normaal), ...inAdvies]);
  if (onderwerp.size === 0) for (const c of feitCampagnes) onderwerp.add(normaal(c));
  if (onderwerp.size === 0) onderwerp.add(ACCOUNT_SLEUTEL);

  // Elk bedrag, percentage en aantal in het advies, de onderbouwing, de observatie, de verklaringen,
  // en in de taken de titel, de beschrijving en de huidige waarde: daar staat het cijfer dat de
  // specialist uitvoert. expected_result en target_value niet: daar staat het voorgestelde doel,
  // geen bewering over de data; zie ook toetsExtractie. Een nieuw voorgesteld getal in de adviestekst
  // ("verlaag naar € 90", "€ 999 -> € 50") telt om dezelfde reden niet.
  if (set.feiten.length > 0) {
    const bronnen: Tekstbron[] = [
      { tekst: rec.hypothesis, advies: true, onderwerp },
      { tekst: rec.rationale, advies: false, onderwerp },
      { tekst: rec.observatie ?? "", advies: false, onderwerp },
      ...(rec.verklaringen ?? []).map((v) => ({ tekst: v, advies: false, onderwerp })),
      ...taken.flatMap((t) => {
        const eigen = t.affected_campaign?.trim() ? new Set([normaal(t.affected_campaign)]) : onderwerp;
        return [
          { tekst: t.title, advies: true, onderwerp: eigen },
          { tekst: t.description, advies: true, onderwerp: eigen },
          { tekst: t.current_value ?? "", advies: false, onderwerp: eigen },
        ];
      }),
    ];
    for (const b of bronnen) redenen.push(...toetsTekstInContext(b, feiten, set, woorden));
  }

  // De campagne waar het advies over gaat, moet die van de genoemde feiten zijn: in de taken, de
  // bevinding, en bij naam in het advies of de onderbouwing.
  if (feiten.length > 0) {
    const feitSleutels = new Set(feiten.map((f) => normaal(f.campagne)));
    const overFeiten = [...new Set(feiten.map((f) => f.campagne))].join(", ");
    for (const naam of [...new Set(geraakt.map((x) => x.trim()))]) {
      const n = normaal(naam);
      if (feitSleutels.has(n)) continue;
      redenen.push(bekend.has(n)
        ? `het advies raakt campagne ${naam}, maar de genoemde feiten gaan over ${overFeiten}`
        : `over campagne ${naam} zijn deze week geen feiten berekend`);
    }
    for (const n of new Set([...inAdvies, ...genoemdeCampagnes(rec.rationale, woorden)])) {
      if (feitSleutels.has(n) || geraakt.some((g) => normaal(g) === n)) continue;
      redenen.push(`het advies noemt campagne ${bekend.get(n) ?? n}, maar geen feit van die campagne (de genoemde feiten gaan over ${overFeiten})`);
    }
  }

  // Een ingreep mag niet op alleen een verklaring rusten.
  const ingrijpend = isIngrijpend(rec, taken);
  if (ingrijpend && rustOpVerklaring(rec, geldig.length > 0)) {
    const v = rec.verklaringen?.[0];
    if (v) {
      redenen.push(`dit advies grijpt in (budget, bod of pauzeren) maar rust op een verklaring die de data niet bevestigt ("${v}"): controleer eerst die verklaring`);
    } else {
      const waarom = rec.steunt_op === "verklaring" ? "steunt_op \"verklaring\""
        : rec.evidence_level === "hypothesis" ? "evidence_level \"hypothesis\""
          : "een hypothese (source \"hypothesis\") zonder observatie met feiten die hem draagt";
      redenen.push(`dit advies grijpt in (budget, bod of pauzeren) maar rust op een vermoeden (${waarom}): toon eerst met een observatie uit de feiten dat de ingreep nodig is, of maak er een controle-actie van`);
    }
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
  return { uitkomsten: uit, tasks: metControleTaken(tasks, uit) };
}

/**
 * Maakt van elke taak van een aanbeveling die "eerst controleren" is een controletaak. Idempotent.
 * extract-structured en de proefbank doen dit pas NA de brondata-toets en de entiteitspoort: anders
 * toetst de brondata-toets de redenen van deze poort (die cijfers citeren) als modeltekst, vervangt
 * hij die cijfers door een markering, en telt hij ze mee als verzonnen.
 */
export function metControleTaken(tasks: readonly Task[], uitkomsten: readonly AdviesPoortUitkomst[]): Task[] {
  return tasks.map((t) => {
    const u = uitkomsten[t.recommendation_index];
    return u?.status === "eerst_controleren" ? alsControleTaak(t, u) : t;
  });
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
    tasks: metControleTaken(tasks, uitkomsten),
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
