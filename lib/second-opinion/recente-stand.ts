/**
 * De RECENTE STAND van een account voor de Second Opinion: levert het account nog, hoe staat de venstermaand naast dezelfde
 * maand vorig jaar, de lopende maand naast de seizoensnorm, en lekt een merkcampagne. Alles hier is puur; de lezer staat in
 * evaluator.ts (loadFromSupabase).
 *
 * WAAROM (jury 18 december 2026, ronde 5)
 *
 * De audit keek naar de venstermaand en naar twaalf maanden, niet naar de laatste weken:
 *   - een account dat sinds een week niets meer leverde (en op de drukste koopdag van november een handvol vertoningen had), kreeg
 *     #51 "beperkt door budget" en in #12 "verlaag de doel-ROAS". De benutting van de lopende maand deelde door alle
 *     verstreken dagen, ook die zonder levering, en zakte zo onder de drempel waarboven het budget de rem is;
 *   - november stond niet naast november vorig jaar (veel lagere ROAS bij veel meer kosten), december niet naast de seizoensnorm;
 *   - een merkcampagne waarvan de ROAS in december op een fractie van het venster stond, na door Auto-Apply verwijderde uitsluitingen en met
 *     brede merkzoekwoorden, kreeg "verlaag het doel": dat trekt nog meer generiek verkeer binnen.
 *
 * SCHAAL (AGENTS.md: 2000 accounts, 500 gebruikers)
 *
 * Per audit, per account, vaste kleine lezingen, nooit per campagne in een lus: ads_account_daily over LEVERING_LEES_DAGEN
 * (86 rijen), google_dag_stand (2 rijen), sync_runs (de 5 nieuwste, ~1,3 kB elk, voor de tijdzone), ads_campaign_daily van
 * de lopende maand (campagnes x hoogstens 31 dagen, gepagineerd met een plafond), ads_conversion_action_monthly van de
 * lopende maand (gepagineerd), ads_campaign_monthly van twee maanden (gepagineerd op maand en campagne-id, afgekapt = niet
 * gelezen), en de zoektermen van de lopende maand alleen voor merkcampagnes (gepagineerd, plafond). Bij 2000 accounts
 * met elk een audit per nacht zijn dat ~14.000 kleine lezingen extra over de nacht, verspreid over de wachtrij van de
 * analyses; de eerste grens die dat raakt is de statement time-out van een gepagineerde lezing bij een account met tienduizenden
 * zoektermen in de lopende maand, en die is begrensd op ZOEKTERM_LOPEND_MAX rijen (een afgekapte lezing telt als niet gelezen,
 * niet als "geen lek"). Geen modelaanroep, geen Google-aanroep.
 *
 * De toets tegen de eigen zoekwoorden (jury 19 december 2026) leest niets extra: hij gebruikt de inventaris die de audit al
 * leest (begrensd op 100.000 rijen) en de teksten van de Auto-Apply-wijzigingen (hoogstens AUTO_APPLY_TEKSTEN_MAX per groep).
 * Rekenwerk per merkcampagne: verwijderde uitsluitingen maal haar actieve zoekwoorden (bij 50 uitsluitingen en 10.000
 * zoekwoorden 500.000 kleine vergelijkingen, enkele milliseconden) en per zoekwoord één merkvergelijking. Per audit, niet
 * per paginaweergave; bij 2000 accounts per nacht verwaarloosbaar naast de lezingen hierboven.
 */

import { median } from "../util/stats";
import { formatRoas } from "../forecast-format";
import { maandNaam } from "./venster";
import { isMerkterm } from "./kansen";
import { lokaal } from "../sync/nacht-tijdzone";

// ── Levering ────────────────────────────────────────────────────────────────

/** Vanaf zoveel dagen achter elkaar zonder levering, tot en met de laatste gesynchroniseerde dag, staat het account stil. */
export const STIL_MIN_DAGEN = 2;
/** Een dag levert niet als zijn kosten onder dit deel van de norm liggen (jury 18 december 2026: 10% van de mediaan). */
export const UITVAL_FACTOR = 0.1;
/** Over zoveel dagen vóór de stilval worden losse uitvaldagen gemeld. */
export const UITVAL_VENSTER_DAGEN = 30;
/** De norm van een dag: de mediaan van dezelfde weekdag over zoveel weken ervoor (een advertentieschema is geen uitval). */
export const NORM_WEKEN = 8;
/** Zoveel dagen terug leest de evaluator ads_account_daily. */
export const LEVERING_LEES_DAGEN = UITVAL_VENSTER_DAGEN + NORM_WEKEN * 7;

/** Zonder (geldige) tijdzone van het account rekent de laatste volle dag met de westelijkste: UTC−12 (de vroegste lokale datum). */
export const ONBEKENDE_TIJDZONE = "Etc/GMT+12";

/**
 * De laatste VOLLE dag in de dagtabellen van een account (review 18 december 2026). google_dag_stand.tot is de einddatum van
 * de sync: "vandaag" in de tijdzone van het account op het moment van de sync, een dag met een paar uur verkeer, en bij een
 * account ten oosten van Amsterdam zelfs de dag na de Amsterdamse datum. Die dag (en een dag erna zonder rijen) las de
 * leveringscontrole als een dag zonder levering: een valse stilval op een gezond account (een account met een normale dag aan
 * kosten op zijn laatste volle dag "leverde niet meer"), en #12 verloor zijn hele budgetadvies. Daarom de kleinste van:
 *   - `tot`;
 *   - de lokale datum van `bijgewerktAt` (google_dag_stand.bijgewerkt_at) in de tijdzone van het account, min één dag: de dag
 *     vóór de sync is de laatste die de sync helemaal zag (zonder tijdzone UTC−12, de vroegste lokale datum);
 *   - `vandaag` (de datum van de audit) min één dag.
 * null zonder `tot`. Puur.
 */
export function laatsteVolleDag(tot: string | null | undefined, bijgewerktAt: string | null | undefined, tijdzone: string | null | undefined, vandaag: string): string | null {
  if (!tot || !/^\d{4}-\d{2}-\d{2}/.test(tot)) return null;
  const kandidaten = [tot.slice(0, 10), plusDagen(vandaag, -1)];
  const ms = tijdstipMs(bijgewerktAt);
  if (Number.isFinite(ms)) kandidaten.push(plusDagen(lokaal(ms, geldigOfWest(tijdzone)).datum, -1));
  return kandidaten.sort()[0];
}

/** Een tijdstempel van Postgres ("2026-12-19 07:08:25.173+00") of ISO als ms; zonder zone UTC. NaN als onleesbaar. */
function tijdstipMs(t: string | null | undefined): number {
  if (!t) return NaN;
  let x = String(t).trim().replace(" ", "T");
  if (!x.includes("T")) x += "T00:00:00Z";
  else if (/T.*[+-]\d{2}$/.test(x)) x += ":00";
  else if (!/(Z|[+-]\d{2}:?\d{2})$/.test(x)) x += "Z";
  return Date.parse(x);
}

/** Een geldige IANA-tijdzone, anders ONBEKENDE_TIJDZONE (niet Amsterdam: een te late datum zou een lege dag meetellen). */
function geldigOfWest(tz: string | null | undefined): string {
  const t = typeof tz === "string" ? tz.trim() : "";
  if (!t) return ONBEKENDE_TIJDZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: t });
    return t;
  } catch {
    return ONBEKENDE_TIJDZONE;
  }
}

export interface DagRij {
  date: string;
  cost: number | string | null;
  impressions?: number | string | null;
  /** De conversiewaarde van die dag (het kantelpunt van #50, stilval.ts); ontbreekt in oudere aanroepen. */
  conversions_value?: number | string | null;
}

export interface Leverdag {
  datum: string;
  kosten: number;
  vertoningen: number;
  /** De mediaan van dezelfde weekdag in de weken ervoor. */
  norm: number;
}

export interface Levering {
  /** De laatste volle gesynchroniseerde dag (laatsteVolleDag, niet google_dag_stand.tot zelf). */
  tot: string;
  /** Stilval: minstens STIL_MIN_DAGEN dagen tot en met `tot` zonder levering. null als het account levert. */
  stil: { sinds: string; dagen: number; laatste: Leverdag | null } | null;
  /** Losse dagen zonder levering in de UITVAL_VENSTER_DAGEN vóór de stilval (of vóór `tot`). */
  uitval: Leverdag[];
  /** De mediaan van de dagkosten met levering over de 28 dagen vóór de stilval (of vóór `tot`). */
  normDag: number;
}

const getal = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

function plusDagen(datum: string, n: number): string {
  return new Date(Date.parse(`${datum.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Levert het account? Uit ads_account_daily tot en met `tot` (google_dag_stand.tot van die tabel): een dag zonder rij is een
 * dag zonder kosten (de sync schrijft alleen dagen met verkeer), maar alleen binnen de gesynchroniseerde stand. Een dag
 * levert niet als zijn kosten onder UITVAL_FACTOR van zijn norm liggen: de mediaan van dezelfde weekdag in de NORM_WEKEN
 * weken ervoor (een account dat elk weekend uit staat, valt in het weekend niet uit). De stilval is de staart van zulke
 * dagen tot en met `tot`, minstens STIL_MIN_DAGEN lang; de norm daarvan komt van vóór de staart, zodat een lange stilval zijn
 * eigen norm niet naar nul trekt. null zonder stand of zonder één dag met kosten. Puur.
 */
export function leveringsStand(rijen: readonly DagRij[], tot: string | null | undefined): Levering | null {
  if (!tot) return null;
  const eind = tot.slice(0, 10);
  const begin = plusDagen(eind, -(LEVERING_LEES_DAGEN - 1));
  const kosten = new Map<string, { kosten: number; vertoningen: number }>();
  for (const r of rijen) {
    const d = String(r.date).slice(0, 10);
    if (d < begin || d > eind) continue;
    const x = kosten.get(d) ?? { kosten: 0, vertoningen: 0 };
    x.kosten += getal(r.cost);
    x.vertoningen += getal(r.impressions);
    kosten.set(d, x);
  }
  if (![...kosten.values()].some((x) => x.kosten > 0)) return null;
  const dag = (d: string) => kosten.get(d) ?? { kosten: 0, vertoningen: 0 };
  /** De mediaan van dezelfde weekdag vóór `grens` (hoogstens NORM_WEKEN weken, minstens 3), of null. */
  const weekNorm = (d: string, grens: string): number | null => {
    const xs: number[] = [];
    for (let k = 1; xs.length < NORM_WEKEN; k++) {
      const v = plusDagen(d, -7 * k);
      if (v < begin) break;
      if (v >= grens) continue;
      xs.push(dag(v).kosten);
    }
    return xs.length >= 3 ? median(xs) : null;
  };
  const uit = (d: string, grens: string) => {
    const norm = weekNorm(d, grens);
    return norm != null && norm > 0 && dag(d).kosten < norm * UITVAL_FACTOR;
  };
  // De staart: eerst ruim, terug vanaf `tot` zolang een dag onder UITVAL_FACTOR van de mediaan van alle dagen met kosten
  // ligt; dan per dag tegen de norm van zijn weekdag van VÓÓR de staart (een lange stilval trekt zo zijn eigen norm niet naar
  // nul). Krimpt hij (een dag levert wel, zoals een weekend bij een schema op werkdagen), dan opnieuw met de kortere staart.
  const alleDagen = median([...kosten.values()].filter((x) => x.kosten > 0).map((x) => x.kosten)) ?? 0;
  let start = plusDagen(eind, 1);
  for (let d = eind; d >= begin; d = plusDagen(d, -1)) {
    if (!(dag(d).kosten < alleDagen * UITVAL_FACTOR)) break;
    start = d;
  }
  for (let ronde = 0; ronde < 10 && start <= eind; ronde++) {
    let nieuw = start;
    for (let d = start; d <= eind; d = plusDagen(d, 1)) {
      if (!uit(d, start)) nieuw = plusDagen(d, 1);
    }
    if (nieuw === start) break;
    start = nieuw;
  }
  const staart = start <= eind ? Math.round((Date.parse(`${eind}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1 : 0;
  const grens = staart >= STIL_MIN_DAGEN ? start : plusDagen(eind, 1);
  const leverdag = (d: string): Leverdag => ({ datum: d, kosten: dag(d).kosten, vertoningen: dag(d).vertoningen, norm: weekNorm(d, d) ?? 0 });
  const uitval: Leverdag[] = [];
  for (let d = plusDagen(grens, -UITVAL_VENSTER_DAGEN); d < grens; d = plusDagen(d, 1)) {
    if (d >= begin && uit(d, d)) uitval.push(leverdag(d));
  }
  const recent: number[] = [];
  for (let d = plusDagen(grens, -28); d < grens; d = plusDagen(d, 1)) if (dag(d).kosten > 0) recent.push(dag(d).kosten);
  const laatste = (() => {
    for (let d = plusDagen(grens, -1); d >= begin; d = plusDagen(d, -1)) if (dag(d).kosten > 0) return leverdag(d);
    return null;
  })();
  return {
    tot: eind,
    stil: staart >= STIL_MIN_DAGEN ? { sinds: start, dagen: staart, laatste } : null,
    uitval,
    normDag: median(recent) ?? 0,
  };
}

/** "11 december 2026". */
export function datumTekst(d: string): string {
  return `${Number(d.slice(8, 10))} ${maandNaam(`${d.slice(0, 7)}-01`).replace(/ \d{4}$/, "")} ${d.slice(0, 4)}`;
}

const WEEKDAG = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
const weekdag = (d: string) => WEEKDAG[new Date(`${d}T00:00:00Z`).getUTCDay()];

/**
 * De zin over de levering voor #51 (en de verwijzing in #12), of null als het account gewoon levert. Met de stilval: sinds
 * wanneer niets, de laatste dag met kosten, en wat eerder al uitviel; zonder stilval alleen de losse uitvaldagen.
 * `extra` (jury 19 december 2026, stilval.ts): wat de stilval per dag kost (`gemist`), en wat de wijzigingsgeschiedenis rond de
 * laatste leverdag zegt (`diagnose`, met het advies dat daarbij hoort); zonder diagnose de algemene checklist. Puur.
 */
export function leveringZin(l: Levering, geld: (n: number) => string, extra: { gemist?: string | null; diagnose?: string | null } = {}): string | null {
  const uitvalTekst = l.uitval.length > 0
    ? `${l.stil ? "Eerder al " : ""}${l.uitval.length === 1 ? "een dag" : `${l.uitval.length} dagen`} zonder levering: ${l.uitval.slice(0, 3).map((u) => `${datumTekst(u.datum)} (${geld(u.kosten)} kosten, ${Math.round(u.vertoningen)} vertoningen, tegen normaal ${geld(u.norm)} op een ${weekdag(u.datum)})`).join(", ")}${l.uitval.length > 3 ? ` (+${l.uitval.length - 3} meer)` : ""}.`
    : "";
  if (!l.stil) return uitvalTekst ? `Levering: ${uitvalTekst} Kijk na of er toen een betaling, budget of planning stilstond.` : null;
  const s = l.stil;
  const laatste = s.laatste
    ? `De laatste dag met kosten was ${datumTekst(s.laatste.datum)} (${geld(s.laatste.kosten)}${s.laatste.norm > 0 ? `, ${Math.round((s.laatste.kosten / s.laatste.norm) * 100)}% van een normale ${weekdag(s.laatste.datum)}` : ""}); `
    : "";
  const gemist = extra.gemist ? `${extra.gemist} ` : "";
  const advies = extra.diagnose ?? "Controleer vandaag de betaling (facturering), de accountstatus en of de campagnes gepauzeerd zijn: zolang niets levert, zegt geen ander punt iets over het budget of het doel.";
  return `Levering: het account levert niet meer. ${laatste}van ${datumTekst(s.sinds)} tot en met ${datumTekst(l.tot)} (de laatste volle dag in de sync) geen kosten en geen vertoningen, tegen normaal ${geld(l.normDag)} per dag. ${gemist}${uitvalTekst}${uitvalTekst ? " " : ""}${advies}`;
}

/**
 * De benutting van het dagbudget in de lopende maand over de dagen MET levering van de campagne (kosten boven 0), in plaats
 * van over alle verstreken dagen (lib/sync/budget-stand.ts deelt door de dag van de einddatum): een campagne die tot de 11e
 * haar budget opmaakte en daarna door een stilval niets leverde, had anders een benutting ver onder de drempel en heette "budget niet
 * opgemaakt" (jury 18 december 2026). `budgetOp` geeft het budget dat op een dag gold (de wijzigingsgeschiedenis), of null
 * als dat niet bekend is; vandaag zelf telt niet mee (een halve dag). null zonder dag met levering. Puur.
 */
export function benuttingOpLeverdagen(dagen: ReadonlyArray<{ date: string; cost: number | string | null }>, budgetOp: (datum: string) => number | null, vandaag: string): number | null {
  const perDag = new Map<string, number>();
  for (const r of dagen) {
    const d = String(r.date).slice(0, 10);
    if (d >= vandaag.slice(0, 10)) continue;
    perDag.set(d, (perDag.get(d) ?? 0) + getal(r.cost));
  }
  let kosten = 0, budget = 0;
  for (const [d, k] of perDag) {
    if (!(k > 0)) continue;
    const b = budgetOp(d);
    if (b == null || !(b > 0)) return null;
    kosten += k;
    budget += b;
  }
  return budget > 0 ? kosten / budget : null;
}

// ── De venstermaand tegen vorig jaar, de lopende maand tegen de seizoensnorm ──

/** Een ROAS onder deze factor van dezelfde maand vorig jaar, bij ... */
export const MAAND_ROAS_FACTOR = 0.8;
/** ... meer dan dit deel extra kosten, is een signaal (hoogstens Voldoende; jury 18 december 2026). */
export const MAAND_KOSTEN_STIJGING = 0.2;
/** De lopende maand telt pas mee vanaf zoveel gesynchroniseerde dagen. */
export const LOPEND_MIN_DAGEN = 7;

export interface MaandCijfers {
  kosten: number;
  waarde: number;
  /** De telling waarop de CPA rust (in een account met micro-acties de aankopen). null als niet te tellen. */
  conversies: number | null;
}

export interface CampagneMaand {
  campaign_name: string;
  cost: number | string | null;
  conversions_value: number | string | null;
  /** De maand ("YYYY-MM-01"); nodig voor de laatste maand van een gestopte campagne (roasDalingOntleed). */
  month?: string | null;
}

export interface MaandVergelijking {
  venster: { maand: string; c: MaandCijfers };
  vorigJaar: { maand: string; c: MaandCijfers } | null;
  vorigeMaand: { maand: string; c: MaandCijfers } | null;
  /**
   * `dagen`: de verstreken dagen t/m `tot`; `leverDagen`: daarvan de dagen met levering (kosten boven 0), of null als onbekend.
   * `leverTot`: de laatste dag met levering (ligt die meer dan VERTRAGING_DAGEN voor `tot`, dan geen vertragingszin; jury 19
   * december 2026). `kantel`: de zin over het kantelpunt (stilval.ts), of null.
   */
  lopend: { maand: string; c: MaandCijfers; tot: string; dagen: number; stilSinds: string | null; leverDagen?: number | null; leverTot?: string | null; kantel?: string | null } | null;
  lopendVorigJaar: { maand: string; c: MaandCijfers } | null;
  ecommerce: boolean;
  /** "per aankoop", "per conversie zonder micro-acties" of "per conversie". */
  cpaLabel: string;
  /** Waarom conversies en waarde van vorig jaar niet te vergelijken zijn (een meetbreuk), of null. */
  nietVergelijkbaar: string | null;
  /** De waarde komt vooral uit een import die achteraf binnenkomt: de lopende maand heeft dan nog geen waarde. */
  waardeAchteraf: boolean;
  campagnesVenster: readonly CampagneMaand[];
  campagnesVorigJaar: readonly CampagneMaand[];
  /** De herstartketens van #40 (namen, oud naar nieuw): een opvolger is niet "nieuw" (jury 19 december 2026). */
  ketens?: ReadonlyArray<readonly string[]>;
}

const hoofdletter = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const roasVan = (c: MaandCijfers) => (c.kosten > 0 ? c.waarde / c.kosten : null);
const cpaVan = (c: MaandCijfers) => (c.conversies != null && c.conversies > 0 ? c.kosten / c.conversies : null);
const pct = (r: number) => `${r >= 0 ? "+" : ""}${Math.round(r * 100)}%`;

/**
 * De vaste regel van #50 (jury 18 december 2026): de venstermaand tegen dezelfde maand vorig jaar en tegen de maand ervoor
 * (kosten, waarde, ROAS, CPA), en de lopende maand tot nu tegen dezelfde maand vorig jaar als seizoensnorm. `daling`: een
 * ROAS onder MAAND_ROAS_FACTOR van vorig jaar bij meer dan MAAND_KOSTEN_STIJGING extra kosten; dan staan de campagnes erbij
 * die de verschuiving dragen (het grootste verlies aan waarde min kosten). Puur.
 */
export function maandVergelijking(v: MaandVergelijking, geld: (n: number) => string): { tekst: string; daling: boolean; kantel: boolean; dragers: string[] } {
  const vm = maandNaam(v.venster.maand);
  const deel = (c: MaandCijfers, metWaarde: boolean) => [
    `kosten ${geld(c.kosten)}`,
    metWaarde && v.ecommerce ? `waarde ${geld(c.waarde)}` : null,
    metWaarde && v.ecommerce && roasVan(c) != null ? `ROAS ${formatRoas(roasVan(c)!)}` : null,
    metWaarde && cpaVan(c) != null ? `CPA ${geld(cpaVan(c)!)}${v.cpaLabel !== "per conversie" ? ` ${v.cpaLabel}` : ""}` : null,
  ].filter(Boolean).join(", ");
  const zinnen: string[] = [`Recente stand: ${vm} ${deel(v.venster.c, true)}`];
  let daling = false;
  let kantel = false;
  let dragers: string[] = [];
  if (v.vorigJaar) {
    const vj = v.vorigJaar.c;
    const kostenRatio = vj.kosten > 0 ? v.venster.c.kosten / vj.kosten - 1 : null;
    if (v.nietVergelijkbaar) {
      zinnen.push(`tegen ${maandNaam(v.vorigJaar.maand)} kosten ${geld(vj.kosten)}${kostenRatio != null ? ` (${pct(kostenRatio)})` : ""}; conversies en waarde zijn niet te vergelijken met vorig jaar (${v.nietVergelijkbaar})`);
    } else {
      const rN = roasVan(v.venster.c), rV = roasVan(vj);
      const roasRatio = rN != null && rV != null && rV > 0 ? rN / rV - 1 : null;
      zinnen.push(`tegen ${maandNaam(v.vorigJaar.maand)} ${deel(vj, true)} (kosten ${kostenRatio != null ? pct(kostenRatio) : "onbekend"}${v.ecommerce && roasRatio != null ? `, ROAS ${pct(roasRatio)}` : ""})`);
      daling = v.ecommerce && rN != null && rV != null && rV > 0 && rN < rV * MAAND_ROAS_FACTOR && kostenRatio != null && kostenRatio > MAAND_KOSTEN_STIJGING;
    }
  }
  if (v.vorigeMaand) zinnen.push(`de maand ervoor (${maandNaam(v.vorigeMaand.maand)}) ${deel(v.vorigeMaand.c, true)}`);
  let tekst = `${zinnen.join("; ")}.`;
  if (v.lopend && v.lopend.dagen >= LOPEND_MIN_DAGEN) {
    const l = v.lopend;
    const tot = datumTekst(l.tot);
    const stil = l.stilSinds ? ` (sinds ${datumTekst(l.stilSinds)} geen levering, zie #51)` : "";
    // Met een stilval of losse dagen zonder levering: per dag MET levering (review 18 december 2026: gedeeld door alle dagen
    // kwam het bedrag per dag ruim een derde onder dat van de dagen dat het account leverde).
    const metLevering = l.leverDagen != null && l.leverDagen > 0 && l.leverDagen < l.dagen;
    const perDag = l.c.kosten / (metLevering ? l.leverDagen! : l.dagen);
    let lopend = `${hoofdletter(maandNaam(l.maand))} tot en met ${tot}: kosten ${geld(l.c.kosten)} (${geld(perDag)} per dag${metLevering ? ` met levering, ${l.leverDagen} van de ${l.dagen} dagen` : ""})${stil}`;
    if (v.ecommerce && !v.waardeAchteraf && roasVan(l.c) != null) {
      const norm = v.lopendVorigJaar && !v.nietVergelijkbaar ? roasVan(v.lopendVorigJaar.c) : null;
      // De vertragingszin alleen als de laatste leverdag dicht bij de sync ligt (jury 19 december 2026: ruim een week na de laatste
      // leverdag "missen de laatste dagen nog conversies" verklaarde een ROAS die al vóór de stilval halveerde).
      const vertraging = vertragingDichtbij(l.leverTot, l.tot)
        ? "; de laatste dagen missen nog conversies door de conversievertraging"
        : `; de laatste dag met levering (${datumTekst(l.leverTot!).replace(/ \d{4}$/, "")}) ligt ${dagenTussen(l.leverTot!, l.tot)} dagen voor de laatste dag in de sync, dus de conversievertraging speelt hier nauwelijks`;
      lopend += `, ROAS ${formatRoas(roasVan(l.c)!)}${norm != null ? ` tegen ${formatRoas(norm)} in heel ${maandNaam(v.lopendVorigJaar!.maand)} (de seizoensnorm)` : ""}${vertraging}`;
    } else if (v.waardeAchteraf) {
      lopend += "; de waarde komt uit een import die achteraf binnenkomt, dus over de lopende maand is nog geen ROAS te zeggen";
    }
    tekst += ` ${lopend}.`;
    if (l.kantel && v.ecommerce && !v.waardeAchteraf) {
      tekst += ` ${l.kantel}`;
      kantel = true;
    }
  }
  if (daling) {
    const ds = verschuivers(v.campagnesVenster, v.campagnesVorigJaar, 3, roasVan(v.vorigJaar!.c) ?? 0, v.ketens ?? []);
    dragers = ds.map((d) => d.tekst(geld));
    // Elke campagne met verlies in de venstermaand (ROAS onder 1, jury 19 december 2026: een proefcampagne met ROAS onder 1 stond
    // nergens), naast de dragers; een drager met verlies staat al met "(verlies)" in zijn eigen regel.
    const verlies = campagnesMetVerlies(v.campagnesVenster, ds.flatMap((d) => d.namen));
    const verliesZin = verlies.length > 0
      ? `; met verlies in ${vm} (ROAS onder 1): ${verlies.slice(0, 3).map((x) => `${x.naam} (${geld(x.kosten)} kosten, ROAS ${formatRoas(x.waarde / x.kosten)})`).join("; ")}${verlies.length > 3 ? ` (+${verlies.length - 3} meer)` : ""}`
      : "";
    tekst += ` ${hoofdletter(vm)} haalde een ROAS ruim onder dezelfde maand vorig jaar bij meer kosten: een signaal over het rendement${dragers.length > 0 ? `; de verschuiving zit vooral in ${dragers.join("; ")}` : ""}${verliesZin}.`;
  }
  return { tekst, daling, kantel, dragers };
}

/** Ligt de laatste leverdag hoogstens VERTRAGING_DAGEN (stilval.ts) voor `tot`, of is hij onbekend? Dan speelt de vertraging nog. */
const VERTRAGING_DAGEN_LOPEND = 3;
function vertragingDichtbij(leverTot: string | null | undefined, tot: string): boolean {
  return !leverTot || dagenTussen(leverTot, tot) <= VERTRAGING_DAGEN_LOPEND;
}

function dagenTussen(van: string, tot: string): number {
  return Math.round((Date.parse(`${tot.slice(0, 10)}T00:00:00Z`) - Date.parse(`${van.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/** Campagnes met verlies in een maand ziet de lezer vanaf dit deel van de kosten van die maand. */
export const VERLIES_MIN_AANDEEL = 0.02;

/** Campagnes met een ROAS onder 1 en minstens VERLIES_MIN_AANDEEL van de kosten, de duurste eerst, zonder `behalve`. Puur. */
export function campagnesMetVerlies(rijen: readonly CampagneMaand[], behalve: readonly string[] = []): Array<{ naam: string; kosten: number; waarde: number }> {
  const m = new Map<string, { kosten: number; waarde: number }>();
  for (const r of rijen) {
    const x = m.get(r.campaign_name) ?? { kosten: 0, waarde: 0 };
    x.kosten += getal(r.cost); x.waarde += getal(r.conversions_value);
    m.set(r.campaign_name, x);
  }
  const totaal = [...m.values()].reduce((t, x) => t + x.kosten, 0);
  return [...m.entries()]
    .filter(([naam, x]) => !behalve.includes(naam) && x.kosten > 0 && x.waarde / x.kosten < 1 && totaal > 0 && x.kosten / totaal >= VERLIES_MIN_AANDEEL)
    .map(([naam, x]) => ({ naam, ...x }))
    .sort((a, b) => b.kosten - a.kosten);
}

/**
 * De campagnes die een daling van de ROAS tussen twee maanden (of twee periodes) dragen: per campagne (op naam) haar waarde min
 * haar kosten maal `roasNorm` (de ROAS van het account in de oude periode), nu tegen toen. Een campagne die extra kosten maakt
 * onder die ROAS, drukt de ROAS van het account, ook als ze zelf winst maakt; een campagne die minder waarde haalt, ook. Het
 * grootste verlies eerst, met kosten en ROAS ervoor en erna (nieuw of gestopt als ze in een van beide ontbreekt).
 *
 * `ketens` (de herstartketens van #40, jury 19 december 2026): een campagne en haar opvolger(s) tellen als één lijn, zodat een
 * opvolger niet "nieuw" heet en zijn voorganger niet "gestopt" (een PMax die een Smart Shopping-campagne opvolgde, stond als
 * "nieuw", terwijl de lijn ruim een vijfde in ROAS zakte). "(verlies)" bij een ROAS onder 1 nu. Puur.
 */
export function verschuivers(
  nu: readonly CampagneMaand[], toen: readonly CampagneMaand[], max: number, roasNorm: number, ketens: ReadonlyArray<readonly string[]> = [],
): Array<{ naam: string; namen: string[]; verschil: number; gestopt: boolean; tekst: (geld: (n: number) => string) => string }> {
  // Een campagne in een keten telt onder de sleutel van die keten.
  const sleutelVan = new Map<string, string>();
  ketens.forEach((k, i) => { for (const naam of k) if (!sleutelVan.has(naam)) sleutelVan.set(naam, `\u0000keten${i}`); });
  const sleutel = (naam: string) => sleutelVan.get(naam) ?? naam;
  const som = (rs: readonly CampagneMaand[]) => {
    const m = new Map<string, { kosten: number; waarde: number; namen: Set<string> }>();
    for (const r of rs) {
      const k = sleutel(r.campaign_name);
      const x = m.get(k) ?? { kosten: 0, waarde: 0, namen: new Set<string>() };
      x.kosten += getal(r.cost); x.waarde += getal(r.conversions_value);
      if (getal(r.cost) > 0 || getal(r.conversions_value) > 0) x.namen.add(r.campaign_name);
      m.set(k, x);
    }
    return m;
  };
  const a = som(nu), b = som(toen);
  const sleutels = new Set([...a.keys(), ...b.keys()]);
  const leeg = { kosten: 0, waarde: 0, namen: new Set<string>() };
  return [...sleutels].map((k) => {
    const n = a.get(k) ?? leeg;
    const t = b.get(k) ?? leeg;
    const keten = k.startsWith("\u0000keten") ? ketens[Number(k.slice(6))] : null;
    // De leden van de lijn met kosten of waarde in een van beide, in de volgorde van de keten.
    const leden = keten ? keten.filter((x) => n.namen.has(x) || t.namen.has(x)) : [k];
    const naam = leden.length > 1 ? `${leden[0]} en opvolger ${leden.slice(1).join(" en ")}` : leden[0] ?? k;
    const verschil = (n.waarde - n.kosten * roasNorm) - (t.waarde - t.kosten * roasNorm);
    const r = (x: { kosten: number; waarde: number }) => (x.kosten > 0 ? formatRoas(x.waarde / x.kosten) : "n.v.t.");
    const verlies = n.kosten > 0 && n.waarde / n.kosten < 1 ? " (verlies)" : "";
    return {
      naam, namen: leden.length > 0 ? leden : [k], verschil, gestopt: t.kosten > 0 && n.kosten <= 0,
      tekst: (geld: (n: number) => string) => t.kosten <= 0
        ? `${naam} (nieuw: ${geld(n.kosten)} kosten, ROAS ${r(n)}${verlies})`
        : n.kosten <= 0
          ? `${naam} (gestopt: was ${geld(t.kosten)} kosten, ROAS ${r(t)})`
          : `${naam} (kosten ${geld(t.kosten)} naar ${geld(n.kosten)}, ROAS ${r(t)} naar ${r(n)}${verlies})`,
    };
  }).filter((x) => x.verschil < 0).sort((x, y) => x.verschil - y.verschil).slice(0, max);
}

/** Een gestopte campagne noemt de ontleding van de jaardaling vanaf dit deel van de kosten van het jaar ervoor. */
export const GESTOPT_MIN_AANDEEL = 0.03;

/**
 * De ROAS-daling van twaalf maanden tegen de twaalf ervoor, ontleed (jury 19 december 2026: "Zoek de oorzaak in de mix" was
 * huiswerk voor de klant): de drie campagnes (of lijnen, met de ketens van #40) met de grootste verandering in waarde min kosten
 * maal de ROAS van vorig jaar, en de campagnes die in het jaar ervoor minstens GESTOPT_MIN_AANDEEL van de kosten hadden en nu geen
 * kosten meer (met de laatste maand en hun ROAS: een gestopte campagne op de ROAS van het account verklaart de daling niet, maar
 * hoort in het beeld van de mix). null zonder campagnes in een van beide jaren. Puur.
 */
export function roasDalingOntleed(
  nu: readonly CampagneMaand[], toen: readonly CampagneMaand[], roasNorm: number, ketens: ReadonlyArray<readonly string[]>,
  geld: (n: number) => string, o: { bereikToen: string },
): string | null {
  if (nu.length === 0 || toen.length === 0) return null;
  // Gestopte campagnes apart, met hun laatste maand (verschuivers kent geen maanden).
  const ds = verschuivers(nu, toen, Number.MAX_SAFE_INTEGER, roasNorm, ketens).filter((d) => !d.gestopt).slice(0, 3);
  const inKeten = new Set(ketens.flat());
  const kostenNu = new Map<string, number>();
  for (const r of nu) kostenNu.set(r.campaign_name, (kostenNu.get(r.campaign_name) ?? 0) + getal(r.cost));
  const toenPer = new Map<string, { kosten: number; waarde: number; laatste: string }>();
  for (const r of toen) {
    const x = toenPer.get(r.campaign_name) ?? { kosten: 0, waarde: 0, laatste: "" };
    x.kosten += getal(r.cost); x.waarde += getal(r.conversions_value);
    const m = String(r.month ?? "").slice(0, 10);
    if (getal(r.cost) > 0 && m > x.laatste) x.laatste = m;
    toenPer.set(r.campaign_name, x);
  }
  const totaalToen = [...toenPer.values()].reduce((t, x) => t + x.kosten, 0);
  const alInDragers = new Set(ds.flatMap((d) => d.namen));
  const gestopt = [...toenPer.entries()]
    .filter(([naam, x]) => !inKeten.has(naam) && !alInDragers.has(naam) && !((kostenNu.get(naam) ?? 0) > 0) && totaalToen > 0 && x.kosten / totaalToen >= GESTOPT_MIN_AANDEEL)
    .sort((x, y) => y[1].kosten - x[1].kosten);
  if (ds.length === 0 && gestopt.length === 0) return null;
  const delen: string[] = [];
  if (ds.length > 0) delen.push(`De verschuiving zit vooral in ${ds.map((d) => d.tekst(geld)).join("; ")}`);
  if (gestopt.length > 0) {
    delen.push(`gestopt (in ${o.bereikToen} nog kosten, nu niet meer): ${gestopt.slice(0, 3).map(([naam, x]) => `${naam} (${x.laatste ? `laatste kosten ${maandNaam(x.laatste)}; ` : ""}${geld(x.kosten)} kosten, ROAS ${x.kosten > 0 ? formatRoas(x.waarde / x.kosten) : "n.v.t."})`).join("; ")}${gestopt.length > 3 ? ` (+${gestopt.length - 3} meer)` : ""}`);
  }
  return `${delen.join("; ")}.`;
}

// ── Seizoen voor #12 ────────────────────────────────────────────────────────

/** Een komende maand van vorig jaar is een piek vanaf deze factor van de venstermaand van vorig jaar ... */
export const SEIZOEN_PIEK_FACTOR = 1.25;
/** ... en de budgetten van nu zijn dan krap als die maand meer dan deze factor van de dagbudgetten maal 30 kostte. */
export const SEIZOEN_BUDGET_FACTOR = 1.5;

/**
 * #12: kostte de lopende of de volgende maand vorig jaar veel meer dan de venstermaand van vorig jaar (een seizoenspiek), en
 * meer dan SEIZOEN_BUDGET_FACTOR keer wat de dagbudgetten van nu in een maand toelaten? Dan één zin (jury 18 december 2026: de
 * piek van vorig jaar kostte twee tot drie keer wat de budgetten van nu per maand toelaten). Een account zonder
 * seizoenspatroon krijgt niets. null zonder piek, zonder vorig jaar of zonder bekende budgetten. Puur.
 */
export function seizoensZin(
  maandKosten: ReadonlyMap<string, number>, vensterMaand: string, lopendeMaand: string, dagbudgetten: number | null, geld: (n: number) => string,
): string | null {
  if (dagbudgetten == null || !(dagbudgetten > 0)) return null;
  const vj = (m: string) => `${Number(m.slice(0, 4)) - 1}${m.slice(4, 10)}`;
  const volgende = (() => { const [j, mm] = lopendeMaand.split("-").map(Number); const d = new Date(Date.UTC(j, mm, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`; })();
  const basis = maandKosten.get(vj(vensterMaand));
  if (basis == null || !(basis > 0)) return null;
  const komend = [lopendeMaand, volgende].map((m) => ({ maand: vj(m), kosten: maandKosten.get(vj(m)) })).filter((x): x is { maand: string; kosten: number } => x.kosten != null && x.kosten > 0);
  const maandBudget = dagbudgetten * 30;
  const piek = komend.filter((x) => x.kosten >= basis * SEIZOEN_PIEK_FACTOR && x.kosten >= maandBudget * SEIZOEN_BUDGET_FACTOR);
  if (piek.length === 0) return null;
  return `Seizoen: vorig jaar kostte ${komend.map((x) => `${maandNaam(x.maand)} ${geld(x.kosten)}`).join(" en ")}, tegen ${geld(basis)} in ${maandNaam(vj(vensterMaand))}; de dagbudgetten van nu (samen ${geld(dagbudgetten)}) laten hoogstens ongeveer ${geld(maandBudget)} per maand toe. Plan het budget voor die maanden bewust, en volg het rendement van vorig jaar in die maanden.`;
}

// ── Het lek in een merkcampagne voor #12 ─────────────────────────────────────

/** Generieke en couponterm-kosten vanaf dit deel van de zoektermkosten van de merkcampagne in de lopende maand zijn een lek. */
export const LEK_GENERIEK_AANDEEL = 0.1;
/** Een ROAS in de lopende maand onder deze factor van het venster is ook een lek (jury 18 december 2026). */
export const LEK_ROAS_FACTOR = 0.3;
/** Hoogstens zoveel zoektermrijen van de lopende maand voor de merkcampagnes. */
export const ZOEKTERM_LOPEND_MAX = 20_000;

/**
 * Woorden die van een merkterm een couponterm maken ("merk kortingscode"), als HEEL woord (review 18 december 2026: op een
 * voorvoegsel ving "deal" ook "<merk> dealer").
 */
const COUPON_WOORDEN: ReadonlySet<string> = new Set([
  "coupon", "coupons", "promo", "promos", "promotion", "promotions", "promocode", "promocodes", "discount", "discounts",
  "code", "codes", "voucher", "vouchers", "korting", "kortingen", "actiecode", "actiecodes", "kortingscode", "kortingscodes",
  "deal", "deals",
]);

const woordenVan = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Een actief zoekwoord van de campagne (ads_keyword_inventaris: zoekwoord, groep en campagne aan). */
export interface EigenZoekwoord {
  tekst: string;
  groep?: string | null;
  match?: string | null;
}

/** "coupons" en "coupon" zijn hetzelfde woord voor de vergelijking met een uitsluiting (Google matcht close variants). */
const enkelWoord = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

/**
 * Botst deze uitsluiting met een eigen actief zoekwoord: staan al haar woorden, in welke volgorde ook (zoals een brede
 * uitsluiting), in het zoekwoord? Dan blokkeerde de uitsluiting dat zoekwoord, en is het verwijderen ervan
 * precies het type dat Auto-Apply mag doen ("conflicterende uitsluitingen verwijderen"). Het eerste zoekwoord, of null. Puur.
 */
export function botstMetEigenZoekwoord(uitsluiting: string, eigen: readonly EigenZoekwoord[]): EigenZoekwoord | null {
  const u = woordenVan(uitsluiting).map(enkelWoord);
  if (u.length === 0) return null;
  // Van de zoekwoorden die botsen het leesbaarste: zonder "+" (oude brede modifier), dan het kortste.
  let beste: EigenZoekwoord | null = null;
  const rang = (z: EigenZoekwoord) => (z.tekst.includes("+") ? 1000 : 0) + z.tekst.length;
  for (const z of eigen) {
    const w = woordenVan(z.tekst).map(enkelWoord);
    // Review ronde 12: alle woorden, in elke volgorde. De tekst van een verwijderde uitsluiting komt zonder matchtype binnen, en
    // een brede uitsluiting blokkeert elke zoekopdracht met al haar woorden ('code promo' tegen 'merknaam promo code'); op
    // woordgroep alleen zag deze toets die botsing niet en volgde "zet terug", wat het eigen zoekwoord uitzet. Een woordgroep- of
    // exacte uitsluiting die zo botst, botst ook als brede: liever een botsing te veel dan een eigen zoekwoord uit.
    const raak = u.every((x) => w.includes(x));
    if (raak && (!beste || rang(z) < rang(beste))) beste = z;
  }
  return beste;
}

/**
 * De verwijderde uitsluitingen gesplitst (jury 19 december 2026): `botsend` blokkeerde een eigen actief zoekwoord (terugzetten
 * zet dat zoekwoord uit: nooit als advies), `open` botst met geen enkel actief zoekwoord (terugzetten kan), `onbekend` is niet
 * te toetsen (de zoekwoorden niet gelezen, of de tekst van de uitsluiting niet bekend). Puur.
 */
export function splitsVerwijderd(
  verwijderd: ReadonlyArray<{ aantal: number; voorbeelden: readonly string[]; teksten?: readonly string[] }>,
  eigen: readonly EigenZoekwoord[] | null | undefined,
): { botsend: Array<{ uitsluiting: string; zoekwoord: EigenZoekwoord }>; open: string[]; onbekend: number } {
  const botsend: Array<{ uitsluiting: string; zoekwoord: EigenZoekwoord }> = [];
  const open: string[] = [];
  let onbekend = 0;
  for (const v of verwijderd) {
    const teksten = [...new Set(v.teksten && v.teksten.length > 0 ? v.teksten : v.voorbeelden)];
    onbekend += Math.max(0, v.aantal - teksten.length);
    for (const t of teksten) {
      if (!eigen) { onbekend++; continue; }
      const z = botstMetEigenZoekwoord(t, eigen);
      if (z) botsend.push({ uitsluiting: t, zoekwoord: z }); else open.push(t);
    }
  }
  return { botsend, open, onbekend };
}

/** Een zoekwoord dat dit deel van de merknaam bevat (stukken van minstens drie letters, in volgorde), lijkt op het merk. */
export const MERK_DEKKING_MIN = 0.8;

/**
 * Lijkt deze tekst op de eigen merknaam? Ook een tikfout of een andere volgorde van de stukken ("alles tuinvur",
 * "vuur alles tuin" bij "allestuinvuur") telt: een merkcampagne heeft die bewust (jury 19 december 2026: een toets op
 * niet-merkzoekwoorden mag de tikfouten in een merkcampagne niet als generiek melden). Gemeten als het deel van de letters
 * van het merk dat in stukken van minstens drie letters in de tekst staat. Een stuk van drie letters telt alleen aan het begin
 * of eind van een woord, of direct naast een ander stuk (anders maakt "les" in "spelletjes" van "tuin vuur spelletjes" het merk
 * "allestuinvuur"). Of één aaneengesloten stuk van minstens MERK_STUK_MIN van het merk. Alleen voor merken van minstens 6
 * letters. Puur.
 */
export function lijktOpMerk(tekst: string, merk: string): boolean {
  const woorden = woordenVan(tekst);
  const t = woorden.join("");
  if (merk.length < 6 || t.length === 0) return false;
  const begin = new Set<number>(), eind = new Set<number>();
  for (let i = 0, p = 0; i < woorden.length; p += woorden[i].length, i++) { begin.add(p); eind.add(p + woorden[i].length); }
  const stukken: Array<{ pos: number; len: number }> = [];
  const vind = (stuk: string): number => {
    for (let p = t.indexOf(stuk); p >= 0; p = t.indexOf(stuk, p + 1)) {
      if (stuk.length >= 4 || begin.has(p) || eind.has(p + stuk.length) || stukken.some((a) => a.pos + a.len === p || p + stuk.length === a.pos)) return p;
    }
    return -1;
  };
  let gedekt = 0;
  for (let i = 0; i < merk.length;) {
    let raak = false;
    for (let n = merk.length - i; n >= 3; n--) {
      const p = vind(merk.slice(i, i + n));
      if (p >= 0) { stukken.push({ pos: p, len: n }); gedekt += n; i += n; raak = true; break; }
    }
    if (!raak) i++;
  }
  return gedekt / merk.length >= MERK_DEKKING_MIN || langsteStuk(t, merk) / merk.length >= MERK_STUK_MIN;
}

/** Een aaneengesloten stuk van minstens dit deel van de merknaam telt ook als merk (een domein of een afgekapt merk). */
export const MERK_STUK_MIN = 0.75;

/** De lengte van het langste stuk van `merk` dat letterlijk in `t` staat. */
function langsteStuk(t: string, merk: string): number {
  let best = 0;
  for (let i = 0; i < merk.length; i++) for (let n = merk.length - i; n > best; n--) if (t.includes(merk.slice(i, i + n))) { best = n; break; }
  return best;
}

/**
 * De actieve zoekwoorden in een merkcampagne zonder de eigen merknaam (jury 19 december 2026: een fabrikantmerk en een generieke
 * opruimingsterm op broad in de merkcampagne waren de bron van het generieke verkeer, en geen toets noemde ze). Een tikfout of
 * deel van het merk telt als merk (`lijktOpMerk`). Leeg zonder merken. Puur.
 */
export function nietMerkZoekwoorden(eigen: readonly EigenZoekwoord[], merken: readonly string[], beschrijvend: ReadonlySet<string> = new Set()): EigenZoekwoord[] {
  if (merken.length === 0) return [];
  const gezien = new Set<string>();
  return eigen.filter((z) => {
    const t = String(z.tekst ?? "");
    if (!t.trim() || isMerkterm(t, merken, beschrijvend) || merken.some((m) => lijktOpMerk(t, m))) return false;
    const c = t.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (c.length >= 6 && merken.some((m) => m.includes(c))) return false;
    const sleutel = `${woordenVan(t).join(" ")}|${String(z.match ?? "").toUpperCase()}`;
    if (gezien.has(sleutel)) return false;
    gezien.add(sleutel);
    return true;
  });
}

export interface MerkLekInvoer {
  campagne: string;
  merken: readonly string[];
  beschrijvend?: ReadonlySet<string>;
  /** De zoektermen van de campagne in de lopende maand; null als niet gelezen (mislukt, afgekapt of niet als merkcampagne gelezen). */
  termenLopend: ReadonlyArray<{ search_term: string; cost: number | string | null }> | null;
  /**
   * Uitsluitingen die (door Auto-Apply) uit deze campagne verwijderd zijn, met datum en voorbeelden; `teksten` zijn alle
   * teksten (lib/analysis/auto-apply.ts, begrensd), de voorbeelden hoogstens drie.
   */
  verwijderd: ReadonlyArray<{ datum: string; aantal: number; voorbeelden: readonly string[]; teksten?: readonly string[] }>;
  /** Het aantal brede merkzoekwoorden in de campagne (BROAD met de merknaam). */
  bredeMerk: number;
  /**
   * De actieve zoekwoorden van deze campagne (ads_keyword_inventaris). null of weggelaten: niet gelezen; dan is niet te zeggen
   * of een verwijderde uitsluiting een eigen zoekwoord blokkeerde, of een couponterm bewust is (jury 19 december 2026).
   */
  eigenZoekwoorden?: readonly EigenZoekwoord[] | null;
  roasVenster: number | null;
  roasLopend: number | null;
  /** Kosten en waarde in de lopende maand, en hoeveel dagen daarvan gesynchroniseerd zijn. */
  lopend: { kosten: number; waarde: number; dagen: number; maand: string } | null;
  /** Het dagbudget van de campagne nu (voor de ondergrens van een lek), of null als onbekend. */
  dagbudget?: number | null;
  vensterKort: string;
}

export interface MerkLek {
  campagne: string;
  generiek: Array<{ term: string; kosten: number }>;
  coupon: Array<{ term: string; kosten: number }>;
  /** Coupontermen die onder een eigen actief zoekwoord vallen (een kortingswoord dat de campagne zelf koopt): bewust, geen lek. */
  bedoeld: Array<{ term: string; kosten: number }>;
  /** Merktermen die een verwijderde uitsluiting weer binnenlaat (alle woorden van die uitsluiting zitten erin). */
  heropend: Array<{ term: string; kosten: number }>;
  aandeel: number;
  verwijderd: MerkLekInvoer["verwijderd"];
  /** De verwijderde uitsluitingen die een eigen actief zoekwoord blokkeerden (het toegestane type: niet terugzetten). */
  botsend: Array<{ uitsluiting: string; zoekwoord: EigenZoekwoord }>;
  /** Verwijderde uitsluitingen die met geen eigen actief zoekwoord botsen (terugzetten kan). */
  open: string[];
  /** Verwijderde uitsluitingen die niet te toetsen zijn (zoekwoorden of tekst niet bekend). */
  onbekend: number;
  bredeMerk: number;
  /** Actieve zoekwoorden in de merkcampagne zonder de merknaam (de bron van generiek verkeer). */
  nietMerk: EigenZoekwoord[];
  roasVal: boolean;
  /** De zoektermen van de lopende maand zijn niet gelezen, terwijl de deur open staat: geen doeladvies. */
  nietGelezen: boolean;
}

/** Het lek via het aandeel telt pas vanaf zoveel keer het dagbudget aan lekkosten (anders een paar dollar op de 2e van de maand). */
export const LEK_MIN_DAGBUDGETTEN = 2;

/**
 * Lekt deze merkcampagne? (jury 18 december 2026): (a) verwijderde uitsluitingen, brede merkzoekwoorden of zoekwoorden zonder
 * de merknaam, EN (b) generieke termen, coupontermen of termen die een verwijderde uitsluiting weer binnenlaat in de lopende
 * maand boven LEK_GENERIEK_AANDEEL van haar zoektermkosten, na minstens LOPEND_MIN_DAGEN dagen en met minstens
 * LEK_MIN_DAGBUDGETTEN dagbudgetten aan lekkosten (review 18 december 2026: zonder ondergrens was US$3 generiek op US$20 op
 * de 2e van de maand al "eerst het lek dichten"); of een ROAS in de lopende maand onder LEK_ROAS_FACTOR keer het venster (na
 * minstens LOPEND_MIN_DAGEN dagen). Zolang het lek open is, is "verlaag het doel" (ruimer bieden) precies verkeerd: dat haalt
 * nog meer generiek verkeer binnen.
 *
 * Eerst de eigen zoekwoorden (jury 19 december 2026: "zet de verwijderde uitsluitingen terug" zette de eigen couponcampagne
 * uit). Een verwijderde uitsluiting die een eigen actief zoekwoord blokkeerde, is geen deur (Auto-Apply deed waarvoor hij aan
 * mag staan), en termen die die uitsluiting weer binnenlaat zijn geen lek. Een couponterm met een kortingswoord dat de
 * campagne zelf als zoekwoord koopt, is bewust (`bedoeld`), geen lek. Zoekwoorden zonder merknaam zijn wel een deur.
 *
 * Zijn de zoektermen NIET gelezen (`termenLopend` null) terwijl (a) open staat, dan `nietGelezen`: geen doeladvies, want een
 * lek is dan niet uit te sluiten (review 18 december 2026: niet gelezen telde als "geen lek"). null zonder lek. Puur.
 */
export function merkLek(i: MerkLekInvoer): MerkLek | null {
  const eigen = i.eigenZoekwoorden ?? null;
  const { botsend, open, onbekend } = splitsVerwijderd(i.verwijderd, eigen);
  const nietMerk = eigen ? nietMerkZoekwoorden(eigen, i.merken, i.beschrijvend ?? new Set()) : [];
  const deur = open.length > 0 || onbekend > 0 || i.bredeMerk > 0 || nietMerk.length > 0;
  const dagenGenoeg = !!i.lopend && i.lopend.dagen >= LOPEND_MIN_DAGEN;
  const roasVal = dagenGenoeg && i.roasLopend != null && i.roasVenster != null && i.roasVenster > 0 && i.roasLopend < i.roasVenster * LEK_ROAS_FACTOR;
  const gedeeld = { verwijderd: i.verwijderd, botsend, open, onbekend, bredeMerk: i.bredeMerk, nietMerk };
  if (i.termenLopend == null) {
    if (!deur && !roasVal) return null;
    return { campagne: i.campagne, generiek: [], coupon: [], bedoeld: [], heropend: [], aandeel: 0, ...gedeeld, roasVal, nietGelezen: deur };
  }
  const termen = i.termenLopend;
  const totaal = termen.reduce((s, t) => s + getal(t.cost), 0);
  const generiek: MerkLek["generiek"] = [];
  const coupon: MerkLek["coupon"] = [];
  const bedoeld: MerkLek["bedoeld"] = [];
  const heropend: MerkLek["heropend"] = [];
  // De kortingswoorden die de campagne zelf als zoekwoord koopt (enkelvoud): een term met zo'n woord is bewust.
  const eigenKorting = new Set((eigen ?? []).flatMap((z) => woordenVan(z.tekst).filter((w) => COUPON_WOORDEN.has(w)).map(enkelWoord)));
  // Hele verwijderde uitsluitingen, niet hun losse woorden (review 18 december 2026: een verwijderde 'vuurtafel hoes' maakte
  // van '<merk> vuurtafel' een couponterm). Een uitsluiting die alleen uit het merk bestaat, laat elke merkterm binnen: weg.
  // Alleen de uitsluitingen die geen eigen zoekwoord blokkeerden (zonder gelezen zoekwoorden: alle).
  const teToetsen = eigen ? open : i.verwijderd.flatMap((v) => v.teksten && v.teksten.length > 0 ? v.teksten : v.voorbeelden);
  const frasen = [...new Set(teToetsen.map((x) => woordenVan(x).join(" ")))]
    .filter((f) => f.length > 0 && !i.merken.some((m) => m.includes(f.replace(/ /g, ""))))
    .map((f) => f.split(" "));
  for (const t of termen) {
    const k = getal(t.cost);
    if (!(k > 0)) continue;
    const term = String(t.search_term ?? "");
    // Een deel van een merk van meer woorden ("tuin plezier" bij "allestuinplezier") is geen generieke term.
    const compactTerm = term.toLowerCase().replace(/[^a-z0-9]/g, "");
    const deelVanMerk = compactTerm.length >= 6 && i.merken.some((m) => m.includes(compactTerm));
    if (i.merken.length > 0 && !deelVanMerk && !isMerkterm(term, i.merken, i.beschrijvend ?? new Set())) { generiek.push({ term, kosten: k }); continue; }
    const w = woordenVan(term);
    const kortingswoorden = w.filter((x) => COUPON_WOORDEN.has(x));
    if (kortingswoorden.length > 0) {
      if (kortingswoorden.some((x) => eigenKorting.has(enkelWoord(x)))) bedoeld.push({ term, kosten: k });
      else coupon.push({ term, kosten: k });
      continue;
    }
    // De woorden van een verwijderde uitsluiting allemaal in de term (zoals een brede uitsluiting hem tegenhield).
    if (frasen.some((f) => f.every((x) => w.includes(x)))) heropend.push({ term, kosten: k });
  }
  for (const xs of [generiek, coupon, bedoeld, heropend]) xs.sort((a, b) => b.kosten - a.kosten);
  const lekKosten = [...generiek, ...coupon, ...heropend].reduce((s, x) => s + x.kosten, 0);
  const aandeel = totaal > 0 ? lekKosten / totaal : 0;
  const genoegKosten = i.dagbudget != null && i.dagbudget > 0 ? lekKosten >= i.dagbudget * LEK_MIN_DAGBUDGETTEN : true;
  const viaAandeel = deur && aandeel >= LEK_GENERIEK_AANDEEL && dagenGenoeg && genoegKosten;
  if (!(viaAandeel || roasVal)) return null;
  return { campagne: i.campagne, generiek, coupon, bedoeld, heropend, aandeel, ...gedeeld, roasVal, nietGelezen: false };
}

/** "'coupon' (tegen 'merk coupon', groep 'Kortingscode')": een verwijderde uitsluiting met het eigen zoekwoord dat ze blokkeerde. */
function botsTekst(b: { uitsluiting: string; zoekwoord: EigenZoekwoord }): string {
  return `'${b.uitsluiting}' (tegen '${b.zoekwoord.tekst}'${b.zoekwoord.groep ? `, groep '${b.zoekwoord.groep}'` : ""})`;
}

/**
 * De zin over de verwijderde uitsluitingen die eigen zoekwoorden blokkeerden (jury 19 december 2026): het toegestane type,
 * met wat de klant kiest. Nooit "terugzetten": dat zet de eigen zoekwoorden uit. null zonder. Puur.
 */
export function botsendZin(botsend: ReadonlyArray<{ uitsluiting: string; zoekwoord: EigenZoekwoord }>, totaal: number): string | null {
  if (botsend.length === 0) return null;
  // Eerst één voorbeeld per advertentiegroep, zodat elke groep die geblokkeerd werd (ook die met de kortingszoekwoorden) in de tekst staat.
  const perGroep = new Map<string, Array<{ uitsluiting: string; zoekwoord: EigenZoekwoord }>>();
  for (const b of botsend) { const g = b.zoekwoord.groep ?? ""; perGroep.set(g, [...(perGroep.get(g) ?? []), b]); }
  const eerst = [...perGroep.values()].map((xs) => xs[0]);
  const volgorde = [...eerst, ...botsend.filter((b) => !eerst.includes(b))];
  const groepen = [...perGroep.keys()].filter(Boolean);
  const wie = botsend.length === 1 && totaal === 1 ? "Die verwijderde uitsluiting blokkeerde" : botsend.length === totaal ? `Alle ${botsend.length} verwijderde uitsluitingen blokkeerden` : `${botsend.length} van de ${totaal} verwijderde uitsluitingen blokkeerden`;
  const groepTekst = groepen.length === 0 ? "" : ` (${groepen.length === 1 ? `groep '${groepen[0]}'` : `groepen ${groepen.slice(0, 3).map((g) => `'${g}'`).join(" en ")}`})`;
  return `${wie} uw eigen actieve zoekwoorden: ${volgorde.slice(0, 3).map(botsTekst).join(", ")}${botsend.length > 3 ? ` (+${botsend.length - 3} meer)` : ""}. Dat is het type dat Auto-Apply mag verwijderen (conflicterende uitsluitingen): wilt u op die zoekopdrachten bieden${groepTekst}, laat het zo; zo niet, zet dan eerst die zoekwoorden uit.`;
}

/** "'vuurvlam' (BROAD), 'buiten vuurkorf' (PHRASE)". */
function nietMerkLijst(xs: readonly EigenZoekwoord[]): string {
  return `${xs.slice(0, 4).map((z) => `'${z.tekst}'${z.match ? ` (${String(z.match).toUpperCase()})` : ""}`).join(", ")}${xs.length > 4 ? ` (+${xs.length - 4} meer)` : ""}`;
}

/** De zin over zoekwoorden zonder merknaam in een merkcampagne (#12, #13); null zonder. Puur. */
export function nietMerkZin(campagne: string, xs: readonly EigenZoekwoord[]): string | null {
  if (xs.length === 0) return null;
  return `In de merkcampagne ${campagne} staan ${xs.length === 1 ? "een actief zoekwoord" : `${xs.length} actieve zoekwoorden`} zonder de merknaam: ${nietMerkLijst(xs)}. Die halen generieke zoekopdrachten binnen onder het merkbudget en het merkdoel; zet ze in een eigen campagne met een eigen doel, of zet ze uit.`;
}

/**
 * Het advies bij een lek (#12): eerst het lek dichten, dan het budget, pas daarna het doel. `budgetTerug`: een verlaging na
 * het venster terwijl Google budgetbeperking meldt (het budget van vóór de verlaging). Puur.
 */
export function merkLekTekst(l: MerkLek, i: Pick<MerkLekInvoer, "roasVenster" | "roasLopend" | "lopend" | "vensterKort">, geld: (n: number) => string, budgetTerug: { van: number; naar: number; datum: string } | null): string {
  const lijst = (xs: ReadonlyArray<{ term: string; kosten: number }>) => xs.slice(0, 4).map((x) => `'${x.term}' (${geld(x.kosten)})`).join(", ");
  const delen: string[] = [];
  const roasZin = i.lopend && i.roasLopend != null && i.roasVenster != null
    ? `in ${maandNaam(i.lopend.maand)} tot nu ROAS ${formatRoas(i.roasLopend)} (${geld(i.lopend.kosten)} kosten, ${geld(i.lopend.waarde)} waarde) tegen ${formatRoas(i.roasVenster)} in ${i.vensterKort}`
    : null;
  if (roasZin && (!l.nietGelezen || l.roasVal)) delen.push(roasZin);
  const datums = l.verwijderd.map((v) => datumTekst(v.datum).replace(/ \d{4}$/, "")).join(" en ");
  const nTerug = l.open.length + l.onbekend;
  const nVerwijderd = l.verwijderd.reduce((s, v) => s + v.aantal, 0);
  // De uitsluitingen die eigen zoekwoorden blokkeerden: geen lek, maar een eigen zin na de stappen (jury 19 december 2026).
  const bots = botsendZin(l.botsend, nVerwijderd);
  if (l.verwijderd.length > 0) {
    const voorbeelden = [...new Set(l.verwijderd.flatMap((v) => v.voorbeelden))].slice(0, 3).map((x) => `'${x}'`).join(", ");
    const alleBotsend = l.botsend.length > 0 && l.botsend.length === nVerwijderd;
    delen.push(`Auto-Apply verwijderde op ${datums} ${nVerwijderd} uitsluitingen${voorbeelden ? ` (${voorbeelden})` : ""}${alleBotsend ? ", alle tegen eigen actieve zoekwoorden (geen lek, zie hieronder)" : l.botsend.length > 0 ? `, waarvan ${l.botsend.length} tegen eigen actieve zoekwoorden` : ""}`);
  }
  if (l.bredeMerk > 0) delen.push(`${l.bredeMerk} brede merkzoekwoorden laten generieke termen toe`);
  if (l.nietMerk.length > 0) delen.push(`actieve zoekwoorden zonder merknaam in deze merkcampagne: ${nietMerkLijst(l.nietMerk)}`);
  if (l.generiek.length > 0) delen.push(`duurste termen zonder merk: ${lijst(l.generiek)}`);
  if (l.coupon.length > 0) delen.push(`couponterm${l.coupon.length === 1 ? "" : "en"}: ${lijst(l.coupon)}`);
  if (l.bedoeld.length > 0) delen.push(`kortingstermen die onder uw eigen zoekwoorden vallen (bewust, geen lek): ${lijst(l.bedoeld)}`);
  if (l.heropend.length > 0) delen.push(`termen die de verwijderde uitsluitingen weer binnenlaten: ${lijst(l.heropend)}`);
  // Terug alleen wat met geen eigen zoekwoord botst; niet te toetsen: eerst nakijken (jury 19 december 2026).
  const terugStap = l.open.length > 0 && l.onbekend === 0
    // Review ronde 12: Auto-Apply verwijdert alleen botsende uitsluitingen; "open" is dus vaker een botsing die hier niet te zien is
    // (een gepauzeerd zoekwoord, een andere groep) dan een vergissing. Eerst nakijken, dan pas terug.
    ? `kijk na welk zoekwoord ${l.open.length === 1 ? `de verwijderde uitsluiting '${l.open[0]}' blokkeerde` : `de ${l.open.length} verwijderde uitsluitingen die met geen eigen actief zoekwoord botsen (${l.open.slice(0, 3).map((x) => `'${x}'`).join(", ")}) blokkeerden`} (Auto-Apply verwijdert alleen uitsluitingen die een zoekwoord tegenhouden, ook een gepauzeerd zoekwoord of een in een andere groep); ${l.open.length === 1 ? "blokkeerde hij er geen, zet hem dan terug" : "blokkeerden ze er geen, zet ze dan terug"}`
    : nTerug > 0
      ? "kijk na of de verwijderde uitsluitingen een eigen zoekwoord blokkeerden (dan was verwijderen terecht); zo niet, zet ze terug"
      : null;
  // Niet gelezen: geen lek te zien, maar ook niet uit te sluiten. Geen doeladvies (review 18 december 2026).
  if (l.nietGelezen) {
    const maand = i.lopend ? maandNaam(i.lopend.maand) : "deze maand";
    const deur = [
      nTerug > 0 ? `${nTerug === 1 ? "de uitsluiting" : `de ${nTerug} uitsluitingen`} die Auto-Apply op ${datums} verwijderde` : null,
      l.bredeMerk > 0 ? `${l.bredeMerk} ${l.bredeMerk === 1 ? "breed merkzoekwoord" : "brede merkzoekwoorden"}` : null,
      l.nietMerk.length > 0 ? `${l.nietMerk.length === 1 ? "een zoekwoord" : `${l.nietMerk.length} zoekwoorden`} zonder merknaam (${nietMerkLijst(l.nietMerk)})` : null,
    ].filter(Boolean);
    const meer = deur.length > 1 || nTerug > 1 || l.bredeMerk > 1 || l.nietMerk.length > 1;
    return `${l.campagne}: geen doeladvies: de zoektermen van ${maand} zijn niet gelezen, terwijl ${deur.join(" en ")} een lek ${meer ? "kunnen" : "kan"} openhouden${l.roasVal && roasZin ? ` (${roasZin})` : ""}. Kijk eerst de zoektermen van ${maand} na (generieke termen en coupontermen in de merkcampagne)${terugStap ? ` en ${terugStap}` : ""}; het doel pas als het verkeer merkverkeer blijkt.${bots ? ` ${bots}` : ""}`;
  }
  const stappen = [
    terugStap,
    l.nietMerk.length > 0 ? "haal de zoekwoorden zonder merknaam uit de merkcampagne" : null,
    l.generiek.length > 0 ? "sluit de generieke termen uit" : null,
    l.bredeMerk > 0 ? "zet de merkzoekwoorden op exact en phrase" : null,
    !terugStap && l.nietMerk.length === 0 && l.generiek.length === 0 && l.bredeMerk === 0 ? `zoek in de zoektermen van ${i.lopend ? maandNaam(i.lopend.maand) : "deze maand"} waar het rendement wegvalt` : null,
  ].filter(Boolean).join(", ");
  const budget = budgetTerug
    ? ` Daarna het budget terug naar ${geld(budgetTerug.van)} (op ${datumTekst(budgetTerug.datum).replace(/ \d{4}$/, "")} verlaagd naar ${geld(budgetTerug.naar)}, terwijl Google budgetbeperking meldt).`
    : " Daarna pas het budget.";
  return `${l.campagne}: eerst het lek dichten: ${delen.join("; ")}. ${stappen.charAt(0).toUpperCase()}${stappen.slice(1)}.${bots ? ` ${bots}` : ""}${budget} En het doel pas als het verkeer weer merkverkeer is: een lager doel laat Google ruimer bieden en haalt nog meer generiek verkeer binnen.`;
}
