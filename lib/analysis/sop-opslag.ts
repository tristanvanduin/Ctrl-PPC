// Het opslaan van bevindingen, aanbevelingen en taken in sop_insights, sop_recommendations en
// sop_tasks: de regels die voor elke cadans gelden.
//
// ── WAAROM DIT BESTAAT (11 december 2026) ───────────────────────────────────
//
// Geen enkele maandanalyse (monthly, meta_monthly, linkedin_monthly, microsoft_monthly) had ooit
// een aanbeveling in sop_recommendations gezet: 0 rijen, naast 91, 35, 42 en 46 taken die allemaal
// recommendation_id null hadden. ice_impact, ice_confidence en ice_ease zijn INTEGER-kolommen, en
// de maandcode rekent ze met een decimaal (9,5 / 9,4 / 5,5). Postgres weigert "9.5" voor een
// integer, de route las alleen `data` en nooit `error`, en de taken gingen er daarna zonder
// koppeling achteraan. De run meldde "saved: true".
//
// Drie regels, op één plek:
//   1. iceVoorOpslag: afronden naar de kolom, voor ELKE insert in sop_recommendations (ook de
//      korte cadans: het schema van het model laat decimalen toe).
//   2. eisOpslag: een weigering van de database breekt het opslaan af, met de reden.
//   3. voegBijnaGelijkeTakenSamen: dezelfde handeling uit verschillende aanbevelingen (drie keer
//      "Valideer tracking en conversiemeting voor Heel account") wordt één taak.

/** Wat een insert of select van supabase-js teruggeeft. */
export interface OpslagUitkomst<T> {
  data: T | null;
  error: { message: string } | null;
}

/**
 * Geeft de data terug, of gooit met `wat` en de reden van de database. Een weigering mag nooit
 * meer als "opgeslagen" lezen.
 */
export function eisOpslag<T>(uitkomst: OpslagUitkomst<T>, wat: string): T | null {
  if (uitkomst.error) throw new Error(`${wat}: ${uitkomst.error.message}`);
  return uitkomst.data;
}

/** Een ICE-deel zoals de kolom hem wil: een geheel getal van 1 tot en met 10, of null. */
function iceDeel(waarde: unknown): number | null {
  const n = typeof waarde === "number" ? waarde : Number(waarde);
  if (!Number.isFinite(n)) return null;
  return Math.min(10, Math.max(1, Math.round(n)));
}

/**
 * De ICE-velden voor sop_recommendations: impact, confidence en ease als geheel getal (de kolommen
 * zijn integer), en het totaal als gemiddelde van die AFGERONDE delen op één decimaal (numeric).
 * Het totaal wordt uit de opgeslagen delen herberekend, zodat wat er staat met zichzelf klopt;
 * zonder alle drie de delen blijft het gegeven totaal staan.
 */
export function iceVoorOpslag(rec: { ice_impact?: unknown; ice_confidence?: unknown; ice_ease?: unknown; ice_total?: unknown }): {
  ice_impact: number | null;
  ice_confidence: number | null;
  ice_ease: number | null;
  ice_total: number | null;
} {
  const ice_impact = iceDeel(rec.ice_impact);
  const ice_confidence = iceDeel(rec.ice_confidence);
  const ice_ease = iceDeel(rec.ice_ease);
  const gegevenTotaal = typeof rec.ice_total === "number" ? rec.ice_total : Number(rec.ice_total);
  const ice_total = ice_impact !== null && ice_confidence !== null && ice_ease !== null
    ? Math.round(((ice_impact + ice_confidence + ice_ease) / 3) * 10) / 10
    : Number.isFinite(gegevenTotaal) ? Math.round(gegevenTotaal * 10) / 10 : null;
  return { ice_impact, ice_confidence, ice_ease, ice_total };
}

// ── Bijna gelijke taken ─────────────────────────────────────────────────────

/** Het deel van een taak waarop samengevoegd wordt. */
export interface TaakVoorSamenvoegen {
  recommendation_index: number;
  title: string;
  description: string;
  priority: string;
  due_date_days: number;
  affected_campaign: string | null;
  affected_adgroup: string | null;
  affected_keyword: string | null;
}

const PRIORITEIT_RANG: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Kleine letters, zonder accenten, leestekens en dubbele spaties. Cijfers blijven: "+20%" is niet "+10%". */
export function normaliseerTaakTekst(tekst: string): string {
  return tekst
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%+\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * De sleutel van een taak. De maandcode schrijft de handeling voluit in de beschrijving
 * ("Handeling: <actie>. Object: ..."); de titel is op 80 tekens afgekapt en kan dus twee
 * verschillende acties gelijk laten lijken. Zonder handeling: de titel plus het object.
 */
export function taakSleutel(taak: TaakVoorSamenvoegen): string {
  const handeling = /^Handeling:\s*([\s\S]+?)\.\s+Object:/.exec(taak.description)?.[1];
  if (handeling) return `h|${normaliseerTaakTekst(handeling)}`;
  const object = [taak.affected_campaign, taak.affected_adgroup, taak.affected_keyword].map((v) => normaliseerTaakTekst(v ?? "")).join("|");
  return `t|${normaliseerTaakTekst(taak.title)}|${object}`;
}

/**
 * Voegt taken met dezelfde handeling samen. De samengevoegde taak:
 *   - houdt de hoogste prioriteit en de vroegste termijn;
 *   - hoort bij de aanbeveling van de taak met de hoogste prioriteit (bij gelijk: de eerste);
 *   - noemt in `ook_voor_recommendation_indexes` de andere aanbevelingen waar hij uit kwam;
 *   - verliest het object (campagne, advertentiegroep, zoekwoord) als de delen het daar niet
 *     over eens waren: dan geldt de handeling niet voor één object.
 * De volgorde van de eerste keer dat een handeling voorkomt, blijft.
 *
 * Taken met dezelfde handeling maar een TEGENSTRIJDIG object (in hetzelfde veld twee verschillende waarden, zoals een
 * campagne en een advertentiegroep met dezelfde naam onder een andere campagne) blijven apart: anders werden ze één taak
 * zonder object (review ronde 3, klein 8). Een leeg veld tegenover een gevuld veld is geen tegenstrijd.
 */
export function voegBijnaGelijkeTakenSamen<T extends TaakVoorSamenvoegen>(taken: T[]): {
  taken: Array<T & { ook_voor_recommendation_indexes: number[] }>;
  samengevoegd: number;
} {
  const groepen = new Map<string, T[][]>();
  // In de volgorde waarin elke (deel)groep voor het eerst voorkomt.
  const volgorde: T[][] = [];
  const velden = ["affected_campaign", "affected_adgroup", "affected_keyword"] as const;
  const verenigbaar = (a: T, b: T): boolean => velden.every((v) => !a[v] || !b[v] || normaliseerTaakTekst(a[v] ?? "") === normaliseerTaakTekst(b[v] ?? ""));
  for (const taak of taken) {
    const sleutel = taakSleutel(taak);
    const sub = groepen.get(sleutel) ?? [];
    const groep = sub.find((g) => g.every((t) => verenigbaar(t, taak)));
    if (groep) groep.push(taak);
    else { const nieuw = [taak]; sub.push(nieuw); volgorde.push(nieuw); }
    groepen.set(sleutel, sub);
  }
  const uit: Array<T & { ook_voor_recommendation_indexes: number[] }> = [];
  for (const groep of volgorde) {
    const basis = groep.reduce((beste, t) => ((PRIORITEIT_RANG[t.priority] ?? 0) > (PRIORITEIT_RANG[beste.priority] ?? 0) ? t : beste), groep[0]);
    const ook = [...new Set(groep.map((t) => t.recommendation_index))].filter((i) => i !== basis.recommendation_index);
    const eens = (veld: "affected_campaign" | "affected_adgroup" | "affected_keyword"): string | null =>
      groep.every((t) => (t[veld] ?? null) === (basis[veld] ?? null)) ? basis[veld] : null;
    uit.push({
      ...basis,
      due_date_days: Math.min(...groep.map((t) => t.due_date_days)),
      affected_campaign: eens("affected_campaign"),
      affected_adgroup: eens("affected_adgroup"),
      affected_keyword: eens("affected_keyword"),
      ook_voor_recommendation_indexes: ook,
    });
  }
  return { taken: uit, samengevoegd: taken.length - uit.length };
}
