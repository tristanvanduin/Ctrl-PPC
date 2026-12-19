// De regels van de analysewachtrij (migratie 145), zonder I/O. De database (lib/scheduler/wachtrij-db.ts, de functies van
// scripts/migrations/145_analyse_wachtrij.sql) en de nepdatabase van de simulatie (lib/scheduler/__wachtrij_geheugen.ts)
// volgen allebei deze regels; de SQL-proef (scripts/proef-145/proef.sh) legt de database ernaast.
//
// ── WAAROM EEN WACHTRIJ ─────────────────────────────────────────────────────
//
// Doel eigenaar (18 december 2026): straks ~150 maandanalyses per nacht, plus weekly en biweekly, op tijd klaar, "slim en
// veilig, zonder dat Vercel, Supabase of OpenRouter overvraagd wordt en de kwaliteit afneemt". Een maandanalyse duurt
// 292-400 s (maxDuration 600) en kost EUR 0,37-0,56. De cron draaide er één per uur (limit 1): vier per nacht per
// tijdzone, 150 achter elkaar is 15 uur. Met de wachtrij lopen er tot `plafond` (standaard 8, 0-32) tegelijk, elk in
// zijn eigen functie (app/api/cron/sop-werker), en dwingt de DATABASE dat plafond af: claim_analyse neemt eerst een
// rijlock op analyse_capaciteit, zodat twee werkers die tegelijk claimen nooit allebei "7 lopend" zien.
//
// ── DE ZES REGELS ───────────────────────────────────────────────────────────
//
// 1. Claimen is atomair en begrensd (kiesKandidaat): niets bij pauze (plafond 0), bij een budgetstop, of bij een
//    budgetmomentopname ouder dan BUDGET_MAX_OUDERDOM_MS (dicht bij twijfel); niets als er al least(plafond, effectief)
//    lopen (de handmatige knop-runs van de laatste 15 minuten tellen mee); anders de rij die het eerst zijn venster
//    verliest, eerlijk tussen bureaus, en alleen als hij met zijn volle maxDuration plus marge (START_MARGE_S) nog in
//    zijn venster past, er geen andere rij van dezelfde klant loopt en het budget van zijn bureau en de sleutel hem
//    dekken (ruimte min wat er al gereserveerd is).
// 2. De uitkomst van een run (beslisUitkomst): afgerond; uitgesteld op data (409 met `uitgesteld`, geen poging); budget
//    (wacht, geen poging); overbelasting, alleen 429/rate_limit, een 503 zonder budget- of quotumcode en een overbelaste
//    database (opnieuw over 10 minuten, de rem halveert, geen poging; na 3 storingen per nacht uitgesteld, en die nacht
//    telt als mislukt); een gewone fout, ook 502 (opslag), 504 en time_out, en een 409 zonder `uitgesteld` van een
//    analyse (één herkansing na 15 minuten, dan uitgesteld naar de volgende nacht); na 3 mislukte nachten opgegeven voor
//    deze cyclus (bij weekly en biweekly schuift de cyclus na een interval door, cyclusVoor).
// 3. De rem (AIMD): bij overbelasting halveert `effectief` (hoogstens eens per 2 minuten), met 15 minuten afkoelen; na
//    elke afronding daarna +1, hoogstens eens per 10 minuten, tot het plafond.
// 4. Een verlopen claim (lease van 900 s, langer dan de 800 s van de werker): heeft de analyse zijn afrondingsteken
//    (section 'full') geschreven, dan afgerond zonder tweede run; anders telt hij als een mislukte poging.
// 5. Reserveren: per run max(schatting, p95 van 30 dagen, gemeten bovenkant) x 1,25; een maandrun met de synthese erbij.
// 6. Nooit een lichter model, minder stappen of een "tijdnood": wat niet past, wacht.
//
// Alle tijden zijn ms sinds epoch.

import type { SopChannel, SopType } from "@/lib/analysis/sop-channel-config";
import { schatSopRunKosten, schatNiveauKosten } from "@/lib/analysis/uitgavenplafond";
import { USD_PER_EUR } from "@/lib/analysis/o2-targets-cost";
import { lokaal, sindsLokaleMiddernachtMs, geldigeTijdzone } from "@/lib/sync/nacht-tijdzone";
import { ANALYSE_VAN_UUR, ANALYSE_TOT_UUR, KANAAL_ANALYSE_VAN_UUR_UTC, KANAAL_ANALYSE_TOT_UUR_UTC } from "./sop-venster";
import { ANALYSE_MAX_DUUR_S, NA_ANALYSE_MARGE_S } from "./sop-tijdbudget";
import { WEEKLY_INTERVAL_DAYS, BIWEEKLY_INTERVAL_DAYS } from "./sop-cadence";
import { addDays } from "@/lib/reporting-date";

export type WachtrijSoort = SopType | "synthese" | "portfolio";
export type WachtrijKanaal = SopChannel | "alle";
export type RijStatus = "wacht" | "rij" | "loopt" | "afgerond" | "uitgesteld" | "vervallen" | "opgegeven";

/** Statussen waar de verdeler niets meer aan verandert (deze cyclus is klaar). */
export const EINDSTATUSSEN: readonly RijStatus[] = ["afgerond", "opgegeven"];

/** Volgorde bij gelijk venster: de maand eerst, het portfolio als laatste. */
export const PRIORITEIT: Record<WachtrijSoort, number> = { monthly: 50, synthese: 40, biweekly: 30, weekly: 20, portfolio: 10 };

/** Hoelang een claim geldt: ruimer dan de maxDuration (800 s) van de werker, dus geen hartslag nodig. */
export const LEASE_S = 900;
/** Wat er van het venster over moet zijn om te starten: de volle maxDuration van de analyse plus de marge erna. */
export const START_MARGE_S = ANALYSE_MAX_DUUR_S + NA_ANALYSE_MARGE_S;
export const STANDAARD_PLAFOND = 8;
export const MAX_PLAFOND = 32;
export const AFKOEL_MS = 15 * 60_000;
export const HALVEER_PAUZE_MS = 2 * 60_000;
export const VERHOOG_INTERVAL_MS = 10 * 60_000;
/** Ouder dan dit: de budgetstand is niet bekend genoeg om te claimen (dicht bij twijfel). */
export const BUDGET_MAX_OUDERDOM_MS = 35 * 60_000;
/** Hoogstens zo vaak vult de verdeler de rij. */
export const VUL_INTERVAL_MS = 15 * 60_000;
/** Hoogstens zo vaak leest de verdeler de sleutelstand bij OpenRouter. */
export const SLEUTEL_INTERVAL_MS = 10 * 60_000;
/** Een handmatige run (de knop) telt als lopend zolang hij zo recent een update gaf. */
export const HANDMATIG_LOPEND_MS = 15 * 60_000;
export const MAX_STORINGEN_NACHT = 3;
export const MAX_NACHTEN_MISLUKT = 3;
export const UITSTEL_DATA_MS = 60 * 60_000;
export const UITSTEL_STORING_MS = 10 * 60_000;
export const UITSTEL_POGING_MS = 15 * 60_000;
/** Een rij zonder bekende kosten (llm_usage zonder prijs) telt zo zwaar tegen het budget van zijn bureau. Strenger dan
 *  beoordeelPlafond (dat alleen waarschuwt): de wachtrij reserveert vooraf voor een hele nacht. */
export const ONBEKEND_RIJ_EUR = 0.02;
/** De sleutel houdt een marge van zoveel keer de duurste reservering vrij. */
export const SLEUTEL_MARGE_KEER = 2;

export interface BudgetMomentopname {
  gelezen_op: number;
  /** Per bureau (`GEEN_BUREAU` voor rijen zonder bureau): de ruimte in euro, of null = geen plafond. */
  bureaus: Record<string, number | null>;
  /** Wat er volgens OpenRouter nog op de sleutel staat, of null = geen limiet bekend. */
  sleutel_over_usd: number | null;
  /** Wanneer de sleutel het laatst gelezen is (hij wordt hoogstens eens per SLEUTEL_INTERVAL_MS gelezen). De
   *  reserveringen tegen de sleutel tellen vanaf DIT moment (review 19 december 2026), niet vanaf gelezen_op: wat tussen
   *  de lezing van de sleutel en de momentopname geclaimd en al afgerond werd, staat anders in geen van beide. */
  sleutel_gelezen_op?: number;
  /** Zonder enige grens (geen plafond voor het bureau en geen limiet op de sleutel) claimt niemand, tenzij dit true is:
   *  ANALYSE_WACHTRIJ_ZONDER_BUDGETGRENS=bewust (review 19 december 2026, "elke externe grens heeft een eigen rem"). */
  zonder_grens?: boolean;
}

export const GEEN_BUREAU = "geen";

export interface Capaciteit {
  plafond: number;
  effectief: number;
  afkoelen_tot: number | null;
  laatste_verhoging_op: number | null;
  overbelasting_bron: string | null;
  budget: BudgetMomentopname | null;
  budget_dicht_tot: number | null;
  budget_reden: string | null;
  laatst_gevuld_op: number | null;
}

export function nieuweCapaciteit(plafond = STANDAARD_PLAFOND): Capaciteit {
  return {
    plafond, effectief: plafond, afkoelen_tot: null, laatste_verhoging_op: null, overbelasting_bron: null,
    budget: null, budget_dicht_tot: null, budget_reden: null, laatst_gevuld_op: null,
  };
}

export interface Meting {
  gelijktijdig_bij_start?: number;
  duur_s?: number;
  kosten_usd?: number | null;
  poort?: boolean | null;
  herstelrondes?: number | null;
  terugvallen?: number | null;
  overbelast_gewacht_ms?: number | null;
}

export interface WachtrijItem {
  id: string;
  client_id: string;
  agency_id: string | null;
  soort: WachtrijSoort;
  channel: WachtrijKanaal;
  sop_type: string;
  /** De sectie in sop_analysis_output die zegt dat de run af is (null: geen teken, een verlopen claim telt als poging). */
  afrond_sectie: string | null;
  cyclus: string;
  status: RijStatus;
  reden: string | null;
  venster_van: number | null;
  venster_tot: number | null;
  niet_voor: number | null;
  prioriteit: number;
  pogingen_nacht: number;
  storingen_nacht: number;
  nachten_mislukt: number;
  claim_token: string | null;
  geclaimd_op: number | null;
  lease_tot: number | null;
  job_id: string | null;
  reservering_eur: number;
  reservering_usd: number;
  laatste_code: string | null;
  laatste_fout: string | null;
  meting: Meting | null;
  created_at: number;
  updated_at: number;
}

// ── Cyclus en venster ───────────────────────────────────────────────────────

/**
 * De sleutel van een cyclus. Maand, synthese en portfolio: de maand ("2027-01"). Weekly en biweekly: de LAATSTE dag op of
 * vóór vandaag waarop hij due werd (de laatste run plus k keer het interval, k >= 1), of "eerste-<blok>" als hij nooit
 * draaide (blokken van één interval sinds 1970). Zo is de sleutel binnen een interval elke nacht dezelfde (de verdeler
 * vult idempotent), en schuift hij na een interval door: een rij die "opgegeven" is, geldt dan voor die ene cyclus en niet
 * voor altijd (review 19 december 2026: met alleen "laatste run plus interval" draaide een opgegeven weekly nooit meer
 * automatisch).
 */
export function cyclusVoor(soort: WachtrijSoort, o: { vandaag: string; lastRunDate: string | null }): string {
  if (soort === "weekly" || soort === "biweekly") {
    const interval = soort === "weekly" ? WEEKLY_INTERVAL_DAYS : BIWEEKLY_INTERVAL_DAYS;
    const dag = (d: string) => Math.floor(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86_400_000);
    const vandaag = dag(o.vandaag);
    if (!o.lastRunDate) return `eerste-${Math.floor(vandaag / interval)}`;
    const verstreken = vandaag - dag(o.lastRunDate);
    const k = Number.isFinite(verstreken) ? Math.max(1, Math.floor(verstreken / interval)) : 1;
    return addDays(o.lastRunDate, k * interval);
  }
  return o.vandaag.slice(0, 7);
}

/** Het eerste moment op de lokale datum van `nuMs` waarop de klok op of na `uur` staat (stappen van 15 minuten). */
function eersteMomentMetUur(middernacht: number, datum: string, uur: number, tz: string): number | null {
  for (let t = middernacht; t < middernacht + 27 * 3_600_000; t += 15 * 60_000) {
    const l = lokaal(t, tz);
    if (l.datum !== datum) return t; // de dag is om: het venster loopt tot het begin van de volgende
    if (l.uur >= uur) return t;
  }
  return null;
}

/** Het Google-venster van vandaag in de tijdzone van het account: [03:00, 07:00) op de klok (sop-venster.ts). */
const vensterGeheugen = new Map<string, { van: number; tot: number }>();
export function googleVenster(nuMs: number, tijdzone: string | null | undefined): { van: number; tot: number } {
  const tz = geldigeTijdzone(tijdzone);
  const datum = lokaal(nuMs, tz).datum;
  // Per tijdzone en lokale datum ligt het venster vast; de verdeler vraagt het voor elke klant bij elke tik.
  const sleutel = `${tz}|${datum}`;
  const bekend = vensterGeheugen.get(sleutel);
  if (bekend) return bekend;
  const middernacht = nuMs - sindsLokaleMiddernachtMs(nuMs, tz);
  const van = eersteMomentMetUur(middernacht, datum, ANALYSE_VAN_UUR, tz) ?? middernacht;
  const tot = eersteMomentMetUur(middernacht, datum, ANALYSE_TOT_UUR, tz) ?? van;
  if (vensterGeheugen.size > 2000) vensterGeheugen.clear();
  vensterGeheugen.set(sleutel, { van, tot });
  return { van, tot };
}

/** Het venster van Meta, LinkedIn en Microsoft vandaag: [11:00, 15:00) UTC (sop-venster.ts). */
export function kanaalVenster(nuMs: number): { van: number; tot: number } {
  const d = new Date(nuMs);
  const dag = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return { van: dag + KANAAL_ANALYSE_VAN_UUR_UTC * 3_600_000, tot: dag + KANAAL_ANALYSE_TOT_UUR_UTC * 3_600_000 };
}

export function vensterVanTot(channel: WachtrijKanaal, nuMs: number, tijdzone: string | null | undefined): { van: number; tot: number } {
  return channel === "google_ads" || channel === "alle" ? googleVenster(nuMs, tijdzone) : kanaalVenster(nuMs);
}

/** Past een volle analyse (maxDuration plus marge) nog in het venster van deze rij, en is hij begonnen? */
export function pastInVenster(item: Pick<WachtrijItem, "venster_van" | "venster_tot" | "niet_voor">, nuMs: number): boolean {
  if (item.venster_van === null || item.venster_tot === null) return false;
  if (nuMs < item.venster_van) return false;
  if (nuMs + START_MARGE_S * 1000 > item.venster_tot) return false;
  return item.niet_voor === null || item.niet_voor <= nuMs;
}

// ── Reserveren en budget ─────────────────────────────────────────────────────

/** De gemeten bovenkant per run (18 december 2026): een maandanalyse kostte EUR 0,37-0,56. */
export const GEMETEN_BOVENKANT_EUR: Record<WachtrijSoort, number> = {
  monthly: 0.56, biweekly: 0.21, weekly: 0.16, synthese: 0.12, portfolio: 0.12,
};
export const RESERVERING_FACTOR = 1.25;

/** Wat een run van deze soort vooraf reserveert, in euro en dollar. `p95Eur` uit llm_usage (30 dagen), of null. */
export function reserveringVoor(soort: WachtrijSoort, p95Eur: number | null): { eur: number; usd: number } {
  const schatting = soort === "synthese" || soort === "portfolio"
    ? schatNiveauKosten("zwaar", 40_000, 8_000)
    : schatSopRunKosten(soort);
  const basis = Math.max(schatting, p95Eur ?? 0, GEMETEN_BOVENKANT_EUR[soort]);
  // Een maandrun start daarna de synthese (een rij, maar die moet dan ook nog passen).
  const metSynthese = soort === "monthly" ? basis + GEMETEN_BOVENKANT_EUR.synthese : basis;
  const eur = Math.round(metSynthese * RESERVERING_FACTOR * 10_000) / 10_000;
  return { eur, usd: Math.round(eur * USD_PER_EUR * 10_000) / 10_000 };
}

/**
 * De ruimte van een bureau deze maand: plafond min besteed, en elke rij zonder bekende prijs telt ONBEKEND_RIJ_EUR mee.
 * Null zonder plafond (LLM_MAAND_PLAFOND_EUR leeg): dan remt alleen de sleutel.
 */
export function ruimteVoorBureau(plafond: number | null, besteed: number, onbekend: number): number | null {
  if (plafond === null || !(plafond > 0)) return null;
  return Math.max(0, Math.round((plafond - Math.max(0, besteed) - Math.max(0, onbekend) * ONBEKEND_RIJ_EUR) * 10_000) / 10_000);
}

// ── Claimen ─────────────────────────────────────────────────────────────────

export type ClaimWeigering = "pauze" | "budget_dicht" | "budget_onbekend" | "plafond_vol" | "niets_klaar";

/** Telt mee voor het plafond: de rijen die lopen plus de runs buiten de wachtrij (de knop, het oude pad, ook met
 *  triggered_by 'cron'; analyse_handmatig_lopend telt elke lopende generation_job die niet bij een lopende rij hoort). */
export function lopendAantal(rijen: readonly WachtrijItem[], handmatigLopend: number): number {
  return rijen.filter((r) => r.status === "loopt").length + Math.max(0, handmatigLopend);
}

/**
 * Wat er al gereserveerd is sinds `grens` (de momentopname, of voor de sleutel het moment waarop die gelezen is): wat
 * loopt, wat na de grens geclaimd is, en wat na de grens AFGEROND is (review 19 december 2026: een run die vóór de
 * grens geclaimd werd en erna klaar was, viel uit beide tellingen, en wat hij na de grens uitgaf stond nergens). Een
 * rij die na de grens alleen door de verdeler gewijzigd werd, telt zo ook mee: te ruim, nooit te krap, en de verdeler
 * vult vóór hij de momentopname zet.
 */
export function telGereserveerd(r: Pick<WachtrijItem, "status" | "geclaimd_op" | "updated_at">, grens: number): boolean {
  if (r.status === "loopt") return true;
  if (r.geclaimd_op === null) return false;
  return r.geclaimd_op > grens || r.updated_at > grens;
}

function gereserveerd(rijen: readonly WachtrijItem[], grens: number, filter: (r: WachtrijItem) => boolean, veld: "reservering_eur" | "reservering_usd"): number {
  let som = 0;
  for (const r of rijen) if (filter(r) && telGereserveerd(r, grens)) som += r[veld];
  return som;
}

export const bureauSleutel = (agencyId: string | null): string => agencyId ?? GEEN_BUREAU;

/** Dekt het budget deze rij (bureau en sleutel)? */
export function budgetDekt(item: WachtrijItem, rijen: readonly WachtrijItem[], budget: BudgetMomentopname): boolean {
  const sleutel = bureauSleutel(item.agency_id);
  if (!Object.prototype.hasOwnProperty.call(budget.bureaus, sleutel)) return false; // onbekend bureau: dicht bij twijfel
  const ruimte = budget.bureaus[sleutel];
  // Geen enkele grens bekend: dicht, behalve als dat bewust zo gezet is (zonder_grens).
  if (ruimte === null && budget.sleutel_over_usd === null && budget.zonder_grens !== true) return false;
  if (ruimte !== null) {
    const al = gereserveerd(rijen, budget.gelezen_op, (r) => bureauSleutel(r.agency_id) === sleutel, "reservering_eur");
    if (ruimte - al < item.reservering_eur) return false;
  }
  if (budget.sleutel_over_usd !== null) {
    const al = gereserveerd(rijen, budget.sleutel_gelezen_op ?? budget.gelezen_op, () => true, "reservering_usd");
    const duurste = rijen.filter((r) => r.status === "rij" || r.status === "loopt").reduce((m, r) => Math.max(m, r.reservering_usd), item.reservering_usd);
    if (budget.sleutel_over_usd - al - SLEUTEL_MARGE_KEER * duurste < item.reservering_usd) return false;
  }
  return true;
}

/**
 * De claimregel (regel 1 in de kop). Puur; de database (claim_analyse) doet hetzelfde onder een rijlock op
 * analyse_capaciteit. Geeft de rij die geclaimd wordt, of waarom niets.
 */
export function kiesKandidaat(
  rijen: readonly WachtrijItem[],
  cap: Capaciteit,
  handmatigLopend: number,
  nuMs: number,
  /** Klanten met een run BUITEN de wachtrij (de knop, het oude pad) die de laatste 15 minuten een update gaf: geen claim
   *  voor die klant (review 19 december 2026: anders twee runs van dezelfde klant op dezelfde analysis_date). */
  buitenWachtrijKlanten: ReadonlySet<string> = new Set(),
): { item: WachtrijItem; lopend: number } | { weigering: ClaimWeigering; lopend: number } {
  const lopend = lopendAantal(rijen, handmatigLopend);
  if (cap.plafond <= 0) return { weigering: "pauze", lopend };
  if (cap.budget_dicht_tot !== null && cap.budget_dicht_tot > nuMs) return { weigering: "budget_dicht", lopend };
  if (!cap.budget || nuMs - cap.budget.gelezen_op > BUDGET_MAX_OUDERDOM_MS) return { weigering: "budget_onbekend", lopend };
  if (lopend >= Math.min(cap.plafond, cap.effectief)) return { weigering: "plafond_vol", lopend };
  const lopendeKlanten = new Set(rijen.filter((r) => r.status === "loopt").map((r) => r.client_id));
  const lopendPerBureau = new Map<string, number>();
  for (const r of rijen) if (r.status === "loopt") lopendPerBureau.set(bureauSleutel(r.agency_id), (lopendPerBureau.get(bureauSleutel(r.agency_id)) ?? 0) + 1);
  const kandidaten = rijen
    .filter((r) => r.status === "rij" && pastInVenster(r, nuMs) && !lopendeKlanten.has(r.client_id) && !buitenWachtrijKlanten.has(r.client_id))
    .filter((r) => budgetDekt(r, rijen, cap.budget!))
    .sort((a, b) =>
      (a.venster_tot! - b.venster_tot!)
      || ((lopendPerBureau.get(bureauSleutel(a.agency_id)) ?? 0) - (lopendPerBureau.get(bureauSleutel(b.agency_id)) ?? 0))
      || (b.prioriteit - a.prioriteit)
      || (a.created_at - b.created_at)
      || a.id.localeCompare(b.id));
  const gekozen = kandidaten[0];
  return gekozen ? { item: gekozen, lopend } : { weigering: "niets_klaar", lopend };
}

/** Hoeveel rijen er nu geclaimd zouden kunnen worden, los van het plafond (voor de verdeler en de stand). */
export function claimbaarAantal(rijen: readonly WachtrijItem[], nuMs: number): number {
  const lopendeKlanten = new Set(rijen.filter((r) => r.status === "loopt").map((r) => r.client_id));
  const klanten = new Set<string>();
  for (const r of rijen) if (r.status === "rij" && pastInVenster(r, nuMs) && !lopendeKlanten.has(r.client_id)) klanten.add(r.client_id);
  return klanten.size;
}

// ── De rem ──────────────────────────────────────────────────────────────────

/** Overbelasting gemeld: halveren (niet onder 1), 15 minuten afkoelen; binnen 2 minuten na de vorige melding niet opnieuw. */
export function halveer(cap: Capaciteit, bron: string, nuMs: number): Capaciteit {
  const vorigeMelding = cap.afkoelen_tot !== null ? cap.afkoelen_tot - AFKOEL_MS : null;
  if (vorigeMelding !== null && nuMs - vorigeMelding < HALVEER_PAUZE_MS) return cap;
  return { ...cap, effectief: Math.max(1, Math.floor(cap.effectief / 2)), afkoelen_tot: nuMs + AFKOEL_MS, overbelasting_bron: bron };
}

/** Na een afronding: +1 tot het plafond, alleen na het afkoelen en hoogstens eens per 10 minuten. */
export function verhoogNaAfronding(cap: Capaciteit, nuMs: number): Capaciteit {
  if (cap.effectief >= cap.plafond) return cap.effectief > cap.plafond ? { ...cap, effectief: cap.plafond } : cap;
  if (cap.afkoelen_tot !== null && nuMs < cap.afkoelen_tot) return cap;
  if (cap.laatste_verhoging_op !== null && nuMs - cap.laatste_verhoging_op < VERHOOG_INTERVAL_MS) return cap;
  return { ...cap, effectief: cap.effectief + 1, laatste_verhoging_op: nuMs };
}

// ── De uitkomst van een run ──────────────────────────────────────────────────

/** Wat de werker van de analyse terugkreeg: een HTTP-antwoord, of een fout zonder antwoord (time-out, verbinding). */
export type AnalyseAntwoord =
  | { soort: "antwoord"; status: number; data: Record<string, unknown> }
  | { soort: "fout"; fout: string; timeout: boolean };

export interface Uitkomst {
  status: RijStatus;
  niet_voor: number | null;
  pogingen_nacht: number;
  storingen_nacht: number;
  nachten_mislukt: number;
  code: string | null;
  fout: string | null;
  reden: string | null;
  /** Meld overbelasting (de rem halveert) en start geen opvolger. */
  overbelast: boolean;
  /** Budgetstop: voor dit bureau, of platformbreed (de sleutel of het tegoed). Geen opvolger. */
  budget: "bureau" | "platform" | null;
}

/** Een databasefout die op overbelasting wijst (statement timeout, pool vol). */
export const DATABASE_OVERBELAST = /\b57014\b|PGRST003|timeout acquiring (?:a )?connection|too many connections|\b53300\b|remaining connection slots/i;

function tekstVan(a: AnalyseAntwoord): string {
  if (a.soort === "fout") return a.fout;
  const d = a.data;
  return [d.error, d.technisch, d.code].filter((x) => typeof x === "string").join(" | ");
}

/** Na het venster: naar de volgende nacht. */
function pastHerkansing(item: Pick<WachtrijItem, "venster_tot">, nietVoor: number): boolean {
  return item.venster_tot !== null && nietVoor + START_MARGE_S * 1000 <= item.venster_tot;
}

/** Een mislukte poging (gewone fout of verlopen claim zonder afrondingsteken). */
function mislukt(item: WachtrijItem, nuMs: number, code: string | null, fout: string | null): Uitkomst {
  const pogingen = item.pogingen_nacht + 1;
  const basis = { pogingen_nacht: pogingen, storingen_nacht: item.storingen_nacht, code, fout, overbelast: false, budget: null } as const;
  const nietVoor = nuMs + UITSTEL_POGING_MS;
  if (pogingen < 2 && pastHerkansing(item, nietVoor)) {
    return { ...basis, status: "rij", niet_voor: nietVoor, nachten_mislukt: item.nachten_mislukt, reden: "herkansing" };
  }
  const nachten = item.nachten_mislukt + 1;
  if (nachten >= MAX_NACHTEN_MISLUKT) return { ...basis, status: "opgegeven", niet_voor: null, nachten_mislukt: nachten, reden: "drie_nachten_mislukt" };
  return { ...basis, status: "uitgesteld", niet_voor: null, nachten_mislukt: nachten, reden: "mislukt_volgende_nacht" };
}

/** Regel 2 in de kop. Puur. */
export function beslisUitkomst(item: WachtrijItem, a: AnalyseAntwoord, nuMs: number): Uitkomst {
  const tel = { pogingen_nacht: item.pogingen_nacht, storingen_nacht: item.storingen_nacht, nachten_mislukt: item.nachten_mislukt };
  const tekst = tekstVan(a).slice(0, 300);
  if (a.soort === "antwoord") {
    const { status, data } = a;
    const code = typeof data.code === "string" ? data.code : null;
    if (status >= 200 && status < 300) {
      return { ...tel, status: "afgerond", niet_voor: null, code: null, fout: null, reden: null, overbelast: false, budget: null };
    }
    if (status === 409 && data.uitgesteld === true) {
      const nietVoor = nuMs + UITSTEL_DATA_MS;
      return pastHerkansing(item, nietVoor)
        ? { ...tel, status: "rij", niet_voor: nietVoor, code: "data", fout: tekst, reden: "data_niet_compleet", overbelast: false, budget: null }
        : { ...tel, status: "uitgesteld", niet_voor: null, code: "data", fout: tekst, reden: "data_niet_compleet", overbelast: false, budget: null };
    }
    if (code === "ai_budget" || status === 402) {
      const bureau = code === "ai_budget" && data.bron === "plafond";
      return { ...tel, status: "wacht", niet_voor: null, code: "ai_budget", fout: tekst, reden: bureau ? "budget_bureau" : "budget_platform", overbelast: false, budget: bureau ? "bureau" : "platform" };
    }
    if (status === 409 && (item.soort === "synthese" || item.soort === "portfolio")) {
      // Een synthese die (nog) niet klaar is: niets te doen deze cyclus.
      return { ...tel, status: "vervallen", niet_voor: null, code: "niet_klaar", fout: tekst, reden: "niet_klaar", overbelast: false, budget: null };
    }
    if (status === 409) {
      // Een analyse die zelf weigert (een feitenblad met inconsistenties, een datastandblokkade): een mislukte poging,
      // dus na drie nachten opgegeven. Als "vervallen" kwam hij elke vulling terug, met elke keer een melding in de bel
      // (review 19 december 2026).
      return mislukt(item, nuMs, "geblokkeerd", tekst);
    }
    if (status === 403) {
      return { ...tel, status: "vervallen", niet_voor: null, code: "dekking", fout: tekst, reden: "sops_uit", overbelast: false, budget: null };
    }
    if (isOverbelast(status, code, tekst)) return storing(item, nuMs, code ?? `http_${status}`, tekst);
    // 502 (de eigen opslagfout van een route, NA de betaalde stappen), 504 (de maxDuration gehaald), time_out en elke
    // andere fout: een poging. Als storing kwamen ze elke nacht terug met tot drie betaalde runs, en halveerden ze elke
    // keer de rem van het hele platform (review 19 december 2026).
    return mislukt(item, nuMs, code ?? (status === 504 ? "time_out" : status === 502 ? "opslag" : `http_${status}`), tekst);
  }
  if (DATABASE_OVERBELAST.test(a.fout)) return storing(item, nuMs, "database", tekst);
  return mislukt(item, nuMs, a.timeout ? "time_out" : "verbinding", tekst);
}

/**
 * Overbelasting, de enige uitkomst die de rem halveert: een 429 of code rate_limit (OpenRouter na het wachtbudget, of
 * Vercel), een 503 die geen budget- of quotumstop is, en een overbelaste database (57014, PGRST003, verbindingen op).
 * NIET: 502, 504, time_out (zie beslisUitkomst).
 */
export function isOverbelast(status: number, code: string | null, tekst: string): boolean {
  if (code === "rate_limit" || status === 429) return true;
  if (DATABASE_OVERBELAST.test(tekst)) return true;
  return status === 503 && code !== "ai_budget" && code !== "google_quotum" && code !== "time_out";
}

function storing(item: WachtrijItem, nuMs: number, code: string, fout: string): Uitkomst {
  const storingen = item.storingen_nacht + 1;
  const nietVoor = nuMs + UITSTEL_STORING_MS;
  const basis = { pogingen_nacht: item.pogingen_nacht, storingen_nacht: storingen, code, fout, overbelast: true, budget: null } as const;
  if (storingen < MAX_STORINGEN_NACHT && pastHerkansing(item, nietVoor)) return { ...basis, status: "rij", niet_voor: nietVoor, nachten_mislukt: item.nachten_mislukt, reden: "overbelast" };
  // Een nacht zonder resultaat door storingen telt als een mislukte nacht: ook dan geldt "na 3 nachten opgegeven", anders
  // kwam zo'n rij zonder einde terug (review 19 december 2026).
  const nachten = item.nachten_mislukt + 1;
  if (nachten >= MAX_NACHTEN_MISLUKT) return { ...basis, status: "opgegeven", niet_voor: null, nachten_mislukt: nachten, reden: "drie_nachten_mislukt" };
  return { ...basis, status: "uitgesteld", niet_voor: null, nachten_mislukt: nachten, reden: "overbelast_volgende_nacht" };
}

/** Een verlopen claim (regel 4). `heeftAfronding`: het afrondingsteken staat er, geschreven na de claim. */
export function naVerlopenLease(item: WachtrijItem, heeftAfronding: boolean, nuMs: number): Uitkomst {
  if (heeftAfronding) {
    return { status: "afgerond", niet_voor: null, pogingen_nacht: item.pogingen_nacht, storingen_nacht: item.storingen_nacht, nachten_mislukt: item.nachten_mislukt, code: "lease_verlopen", fout: null, reden: "afgerond_na_lease", overbelast: false, budget: null };
  }
  return mislukt(item, nuMs, "lease_verlopen", "de werker gaf binnen de claim geen uitkomst");
}

// ── Vullen ──────────────────────────────────────────────────────────────────

/** Wat de verdeler voor één (klant, kanaal, soort) vindt. */
export interface VulKandidaat {
  client_id: string;
  agency_id: string | null;
  soort: WachtrijSoort;
  channel: WachtrijKanaal;
  sop_type: string;
  afrond_sectie: string | null;
  cyclus: string;
  /** Mag nu in de rij (due, venster, nachtsync, spreiding, live-ruimte). */
  gereed: boolean;
  /** Waarom niet gereed (een VensterReden, "spreiding", "google_live", ...). */
  reden: string | null;
  venster: { van: number; tot: number } | null;
  reservering: { eur: number; usd: number };
}

export type VulActie =
  | { soort: "nieuw"; rij: Omit<WachtrijItem, "id" | "created_at" | "updated_at"> }
  | { soort: "wijzig"; id: string; van_status: RijStatus; van_geclaimd_op: number | null; velden: Partial<WachtrijItem> };

const sleutelVan = (r: { client_id: string; channel: string; soort: string; cyclus: string }) => `${r.client_id}|${r.channel}|${r.soort}|${r.cyclus}`;
const reeksVan = (r: { client_id: string; channel: string; soort: string }) => `${r.client_id}|${r.channel}|${r.soort}`;

/**
 * Wat de verdeler schrijft (puur). Per kandidaat: nieuw als er geen rij is; een bestaande rij in wacht, uitgesteld of
 * vervallen wordt `rij` als hij gereed is (een nieuwe nacht zet de tellers van de nacht op 0); een `rij` krijgt het
 * nieuwe venster als de nacht verschoof; niet gereed wordt `wacht` met de reden. Loopt, afgerond en opgegeven raakt hij
 * niet. Een open rij van een (klant, kanaal, soort) die niet meer due is of een andere cyclus heeft (de knop draaide hem
 * al), wordt vervallen. Elke wijziging noemt de status die hij verwacht: de database schrijft alleen als die nog klopt,
 * en noemt geclaimd_op zoals de verdeler hem zag: de database schrijft alleen als beide nog kloppen, zodat een claim
 * tussendoor (ook rij -> loopt -> rij bij een herkansing, waarna de status weer gelijk is) niet overschreven wordt.
 */
export function planVulling(bestaande: readonly WachtrijItem[], kandidaten: readonly VulKandidaat[], nuMs: number, beoordeeldeReeksen?: ReadonlySet<string>): VulActie[] {
  const acties: VulActie[] = [];
  const perSleutel = new Map(bestaande.map((r) => [sleutelVan(r), r]));
  const gewenst = new Set(kandidaten.map(sleutelVan));
  for (const k of kandidaten) {
    const oud = perSleutel.get(sleutelVan(k));
    const status: RijStatus = k.gereed ? "rij" : "wacht";
    const venster = k.gereed ? k.venster : null;
    if (!oud) {
      acties.push({ soort: "nieuw", rij: {
        client_id: k.client_id, agency_id: k.agency_id, soort: k.soort, channel: k.channel, sop_type: k.sop_type, afrond_sectie: k.afrond_sectie,
        cyclus: k.cyclus, status, reden: k.gereed ? null : k.reden, venster_van: venster?.van ?? null, venster_tot: venster?.tot ?? null,
        niet_voor: null, prioriteit: PRIORITEIT[k.soort], pogingen_nacht: 0, storingen_nacht: 0, nachten_mislukt: 0, claim_token: null,
        geclaimd_op: null, lease_tot: null, job_id: null, reservering_eur: k.reservering.eur, reservering_usd: k.reservering.usd,
        laatste_code: null, laatste_fout: null, meting: null,
      } });
      continue;
    }
    if (oud.status === "loopt" || EINDSTATUSSEN.includes(oud.status)) continue;
    if (k.gereed && venster) {
      const nieuweNacht = oud.venster_tot === null || venster.van >= oud.venster_tot;
      if (oud.status === "rij" && !nieuweNacht) continue;
      // Deze nacht is hij klaar: wacht op de volgende. Ook vervallen (een synthese die 409 gaf, een 403): anders werd hij
      // elke vulling opnieuw geclaimd (review 19 december 2026).
      if ((oud.status === "uitgesteld" || oud.status === "vervallen") && !nieuweNacht) continue;
      acties.push({ soort: "wijzig", id: oud.id, van_status: oud.status, van_geclaimd_op: oud.geclaimd_op, velden: {
        status: "rij", reden: null, venster_van: venster.van, venster_tot: venster.tot, reservering_eur: k.reservering.eur, reservering_usd: k.reservering.usd,
        ...(nieuweNacht ? { pogingen_nacht: 0, storingen_nacht: 0, niet_voor: null } : {}),
      } });
    } else if (oud.status === "rij" || oud.status === "wacht" || oud.status === "vervallen") {
      if (oud.status === "wacht" && oud.reden === k.reden) continue;
      if (oud.status === "rij" && oud.niet_voor !== null && oud.venster_tot !== null && nuMs < oud.venster_tot) continue; // herkansing loopt deze nacht nog
      acties.push({ soort: "wijzig", id: oud.id, van_status: oud.status, van_geclaimd_op: oud.geclaimd_op, velden: { status: "wacht", reden: k.reden } });
    }
  }
  // Open rijen die niet meer gewenst zijn (alleen voor reeksen die deze ronde beoordeeld zijn).
  for (const r of bestaande) {
    if (gewenst.has(sleutelVan(r))) continue;
    // Zonder lijst van beoordeelde reeksen (de vervolgrijen) vervalt er niets: alleen wat deze ronde beoordeeld is.
    if (!beoordeeldeReeksen || !beoordeeldeReeksen.has(reeksVan(r))) continue;
    if (r.status === "rij" || r.status === "wacht" || r.status === "uitgesteld") {
      acties.push({ soort: "wijzig", id: r.id, van_status: r.status, van_geclaimd_op: r.geclaimd_op, velden: { status: "vervallen", reden: "niet_meer_due" } });
    }
  }
  return acties;
}

export const reeksSleutel = reeksVan;

// ── Vervolgrijen: synthese en portfolio ─────────────────────────────────────
//
// De cross-channel-synthese en de portfoliosynthese zijn modelaanroepen. In de wachtrijmodus starten de maandroutes
// ze niet meer in hun after() (dat viel buiten elk plafond, en de portfolio was check-then-act per bureau): het worden
// rijen onder hetzelfde plafond. Een synthese-rij komt er pas als alle maandrijen van die klant in die cyclus klaar zijn
// (afgerond, opgegeven of vervallen, en minstens één afgerond). Een portfolio-rij pas als (a) alle maandrijen van het
// bureau in die cyclus klaar zijn, of het in Amsterdam dag PORTFOLIO_UITERLIJK_DAG van de maand of later is (of de cyclus
// een eerdere maand) en minstens twee klanten klaar zijn: één klant die dagen op `wacht` staat, hield anders het
// portfolio van zijn hele bureau de hele maand tegen; en (b) de synthese-rij van elke klaar klant met meer kanalen er
// staat en ook klaar is: runPortfolioSynthesis leest het cross-channel-eindverhaal eerst, en een portfolio vóór die
// synthese las een ouder verhaal en kreeg dan een eindstatus voor de hele cyclus (review 19 december 2026). Een klant die
// na het portfolio nog klaar komt, staat er deze cyclus niet in (bewust: één portfolio per bureau en maand). De unieke
// sleutel (klant, kanaal, soort, cyclus) maakt dat één keer per klant of bureau en cyclus.

export const SYNTHESE_SOP_TYPE = "cross_channel";
export const SYNTHESE_SECTIE = "cross_channel_synthesis_v1";
export const PORTFOLIO_SOP_TYPE = "portfolio";
/** De sectie in agency_analysis_output die zegt dat de portfolio af is (SECTION in lib/analysis/portfolio-synthesis.ts;
 *  de kerntest legt ze naast elkaar). Een verlopen claim kijkt daar (claim_analyse, sectie b). */
export const PORTFOLIO_SECTIE = "portfolio_synthesis_v1";
/** Vanaf deze dag van de maand (Amsterdam) wacht het portfolio niet meer op klanten die nog niet klaar zijn. */
export const PORTFOLIO_UITERLIJK_DAG = 5;
export const portfolioKlant = (agencyId: string): string => `bureau:${agencyId}`;

const KLAAR: readonly RijStatus[] = ["afgerond", "opgegeven", "vervallen"];

function groepeer(rijen: readonly WachtrijItem[], sleutel: (r: WachtrijItem) => string | null): Map<string, WachtrijItem[]> {
  const uit = new Map<string, WachtrijItem[]>();
  for (const r of rijen) {
    const k = sleutel(r);
    if (k === null) continue;
    const lijst = uit.get(k);
    if (lijst) lijst.push(r);
    else uit.set(k, [r]);
  }
  return uit;
}

const allesKlaar = (groep: readonly WachtrijItem[]) => groep.every((r) => KLAAR.includes(r.status)) && groep.some((r) => r.status === "afgerond");

export function vervolgKandidaten(
  rijen: readonly WachtrijItem[],
  nuMs: number,
  o: { tijdzoneVan: (clientId: string) => string | null; p95: (soort: WachtrijSoort) => number | null },
): VulKandidaat[] {
  const maand = rijen.filter((r) => r.soort === "monthly");
  const uit: VulKandidaat[] = [];
  const perKlant = groepeer(maand, (r) => `${r.client_id}|${r.cyclus}`);
  /** klant|cyclus waarvan de maandrijen klaar zijn, en of er een synthese bij hoort (meer kanalen). */
  const klaarKlant = new Map<string, boolean>();
  for (const [k, groep] of perKlant) {
    if (!allesKlaar(groep)) continue;
    const kanalen = new Set(groep.map((r) => r.channel));
    klaarKlant.set(k, kanalen.size >= 2);
    if (kanalen.size < 2) continue;
    const [clientId, cyclus] = k.split("|");
    const alleenGoogle = [...kanalen].every((c) => c === "google_ads");
    const venster = alleenGoogle ? googleVenster(nuMs, o.tijdzoneVan(clientId)) : kanaalVenster(nuMs);
    uit.push({
      client_id: clientId, agency_id: groep[0].agency_id, soort: "synthese", channel: "alle", sop_type: SYNTHESE_SOP_TYPE,
      afrond_sectie: SYNTHESE_SECTIE, cyclus, gereed: nuMs < venster.tot, reden: nuMs < venster.tot ? null : "buiten_venster",
      venster, reservering: reserveringVoor("synthese", o.p95("synthese")),
    });
  }
  const syntheseStatus = new Map(rijen.filter((r) => r.soort === "synthese").map((r) => [`${r.client_id}|${r.cyclus}`, r.status]));
  const amsterdam = lokaal(nuMs, "Europe/Amsterdam").datum;
  const perBureau = groepeer(maand, (r) => (r.agency_id ? `${r.agency_id}|${r.cyclus}` : null));
  for (const [k, groep] of perBureau) {
    const klanten = [...new Set(groep.map((r) => r.client_id))];
    if (klanten.length < 2) continue;
    const [agencyId, cyclus] = k.split("|");
    const klaar = klanten.filter((c) => klaarKlant.has(`${c}|${cyclus}`));
    const uiterlijk = cyclus < amsterdam.slice(0, 7) || Number(amsterdam.slice(8, 10)) >= PORTFOLIO_UITERLIJK_DAG;
    if (!(allesKlaar(groep) || (uiterlijk && klaar.length >= 2))) continue;
    // Elke klaar klant met meer kanalen: eerst zijn synthese (die er moet staan en klaar moet zijn).
    const syntheseOpen = klaar.some((c) => klaarKlant.get(`${c}|${cyclus}`) && !KLAAR.includes(syntheseStatus.get(`${c}|${cyclus}`) ?? "wacht"));
    if (syntheseOpen) continue;
    // Het eerstvolgende venster van vandaag: de nacht van het bureau, anders dat van de kanalen.
    const nacht = googleVenster(nuMs, o.tijdzoneVan(groep[0].client_id));
    const v = nuMs < nacht.tot ? nacht : kanaalVenster(nuMs);
    uit.push({
      client_id: portfolioKlant(agencyId), agency_id: agencyId, soort: "portfolio", channel: "alle", sop_type: PORTFOLIO_SOP_TYPE,
      afrond_sectie: PORTFOLIO_SECTIE, cyclus, gereed: nuMs < v.tot, reden: nuMs < v.tot ? null : "buiten_venster",
      venster: v, reservering: reserveringVoor("portfolio", o.p95("portfolio")),
    });
  }
  return uit;
}

/**
 * Het nieuwe `effectief` als de platformbeheerder het plafond zet (PATCH /api/admin/analyse-wachtrij). Tijdens het
 * afkoelen hoogstens wat de rem nu toelaat (de rem mag niet via het plafond omzeild worden, review 19 december 2026);
 * daarbuiten het nieuwe plafond. Nooit onder 1 (0 = pauze zit in het plafond zelf).
 */
export function effectiefNaNieuwPlafond(cap: Pick<Capaciteit, "effectief" | "afkoelen_tot">, nieuwPlafond: number, nuMs: number): number {
  const doel = Math.max(1, nieuwPlafond);
  if (cap.afkoelen_tot !== null && nuMs < cap.afkoelen_tot) return Math.max(1, Math.min(cap.effectief, doel));
  return doel;
}
