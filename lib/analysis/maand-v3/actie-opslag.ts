// Eén bron voor de taken en aanbevelingen van een Google-maandanalyse: de uiteindelijke actietabel.
//
// Jury maandrun 19 december 2026, verbeterpunt 9. sop_tasks en sop_recommendations werden geschreven uit de synthese
// (structured.tasks en .recommendations: "Containment: ..." en "Recovery: ..."), niet uit de actietabel die de klant
// leest. Nagekeken in de database (19 december 2026, alleen SELECT) op alle drie de accounts:
//   - bij het eerste account stond "Containment: Verhoog het dagbudget van ..." open, terwijl de actiekeuze die
//     opschaling juist had geschrapt ("weg, opschalen op de kolom Conversies");
//   - bij het tweede een locatie-uitsluiting en een taak die een wijziging van 17 december terugdraaide; geen van beide
//     stond in de tabel;
//   - bij het derde een accountbrede beperkingstaak en een monitoringtaak, ook niet in de tabel.
// De app (takenblok, feed, PDF, de "eerdere taken" in de volgende run) toonde zo iets anders dan het document.
//
// Nu: elke rij van de actietabel is één aanbeveling met één taak, met de campagne, het moment en de volgorde van de
// tabel. Een taak uit de synthese die niet in de tabel kwam, wordt niet als open taak geschreven (hij staat in
// structured_monthly_v2 en in "Keuze van de acties"). Zuiver; hoogstens MAX_ACTIES rijen per run, dus geen werk dat met
// het aantal accounts groeit.

import type { ThreadRecommendation, ThreadTask } from "@/lib/analysis/monthly-structured";
import type { ActionType, Priority } from "@/lib/schema/analysis-schema";
import { kapAfOpWoord, TAAKTITEL_MAX } from "@/lib/util/tekst";
import { LAAG_NAAM, type ActieLaag } from "./actielagen";
import { klantKortVan, type Actierij } from "./format";
import { zonderGoogleCodes } from "./klantlaag";

const MAANDNUMMER: Record<string, number> = {
  januari: 1, februari: 2, maart: 3, april: 4, mei: 5, juni: 6, juli: 7, augustus: 8, september: 9, oktober: 10, november: 11, december: 12,
};
const DATUM_NL = /\b(\d{1,2})\s+(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\s+(\d{4})\b/i;
const DATUM_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/;

/** Zonder datum in "wanneer": de taak staat open voor deze week (nu), of over twee weken (na een andere actie). */
export const DAGEN_ZONDER_DATUM_NU = 7;
export const DAGEN_ZONDER_DATUM_LATER = 14;

/**
 * De datum in "wanneer" (de eerste die genoemd wordt), als "YYYY-MM-DD", of null. Een datum na "sinds" is een stand in het
 * verleden, geen moment van de actie (review ronde 12: "niet nu: eerst de stilstand sinds 11 december oplossen"), en telt niet.
 * Zuiver.
 */
export function datumUitWanneer(wanneer: string): string | null {
  const telt = (m: RegExpExecArray) => !/\bsinds\s*$/i.test(wanneer.slice(0, m.index));
  for (const nl of wanneer.matchAll(new RegExp(DATUM_NL.source, "gi"))) {
    if (telt(nl)) return `${nl[3]}-${String(MAANDNUMMER[nl[2].toLowerCase()]).padStart(2, "0")}-${nl[1].padStart(2, "0")}`;
  }
  for (const iso of wanneer.matchAll(new RegExp(DATUM_ISO.source, "g"))) if (telt(iso)) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

/** "niet nu: ...": de actie wacht op iets anders (de stilstand, metStilstand in lopende-maand.ts). */
const NIET_NU = /^\s*niet\s+nu\b/i;

const plusDagen = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** De vervaldatum van een actie: de datum uit "wanneer", anders een vaste termijn na vandaag. Nooit vóór vandaag. Zuiver. */
export function vervaldatum(wanneer: string, vandaag: string): string {
  // Een actie die wacht, valt na de termijn van een actie voor nu (de stilstand zelf staat op nu), nooit vandaag.
  if (NIET_NU.test(wanneer)) return plusDagen(vandaag, DAGEN_ZONDER_DATUM_LATER);
  const d = datumUitWanneer(wanneer);
  if (d) return d < vandaag ? vandaag : d;
  return plusDagen(vandaag, /^\s*(?:nu|direct|meteen|deze\s+week)\b/i.test(wanneer) || !wanneer.trim() ? DAGEN_ZONDER_DATUM_NU : DAGEN_ZONDER_DATUM_LATER);
}

/**
 * Het soort taak bij een laag en een ingreep (de enum van sop_tasks.action_type). Op de ingreep ZONDER genoemde namen: een
 * campagnenaam als "... - tROAS 3.9" maakte van "Pauzeer RSA ..." anders een bodtaak (naspelen 19 december 2026). Zuiver.
 */
export function taaksoort(r: Pick<Actierij, "laag" | "ingreep" | "campagne">): ActionType {
  const t = r.ingreep.split(r.campagne).join(" ").replace(/["'‘“][^"'’”\n]{1,160}?["'’”]/g, " ");
  if (r.laag === "meting") return "tracking";
  if (r.laag === "feed") return "feed";
  if (r.laag === "structuur") return "structure";
  if (r.laag === "doelgroepen") return "targeting";
  if (/\bauto-?apply\b|automatisch\s+toe(?:passen|gepast)/i.test(t)) return "audit";
  if (/uitsluit\w*|negatie\w*|negative\w*/i.test(t)) return "negative";
  if (/\badvertentie\w*|\bRSA\b|\basset\w*/i.test(t)) return "creative";
  if (/\bzoekwoord\w*|\bdoelgroep\w*|\blocatie\w*|\bregio\w*/i.test(t)) return "targeting";
  if (/\bbudget\w*/i.test(t)) return "budget";
  if (/\bbod\b|\bbied\w*|\bCPC\b|doel-?(?:cpa|roas)|\bt(?:cpa|roas)\b|prioriteit/i.test(t)) return "bid";
  return r.laag === "bijsturing" ? "budget" : "audit";
}

/** Een object dat geen campagne is ("Conversiemeting (account)", "Account (Auto-Apply)"): geen affected_campaign. */
const GEEN_CAMPAGNE = /^(?:conversiemeting|account|het hele account|doelgroeplijsten op)\b/i;

/** Wat de opslag (persistMonthlyStructuredData) van een aanbeveling en een taak leest. */
export type ActieAanbeveling = Pick<ThreadRecommendation, "cluster_id" | "thread_id" | "phase" | "hypothesis" | "expected_result" | "measurement_metric" | "timeframe" | "rationale" | "ice_impact" | "ice_confidence" | "ice_ease" | "ice_total">;
export type ActieTaak = Pick<ThreadTask, "recommendation_index" | "thread_id" | "phase" | "title" | "description" | "action_type" | "affected_campaign" | "affected_adgroup" | "affected_keyword" | "current_value" | "target_value" | "priority" | "frequency" | "due_date_days" | "cluster_id"> & {
  /** De vervaldatum uit de actietabel; gaat voor due_date_days. */
  due_date: string;
};

/** De meetmaat per laag: waar het effect van de actie op te zien is. */
const MEETMAAT: Record<ActieLaag, string> = {
  meting: "Conversies (wat de kolom telt)", feed: "Kosten en conversies van de producten", doelgroepen: "Conversies uit de doelgroepen",
  structuur: "Conversies per campagne", hygiene: "Zoektermen en kosten zonder conversie", bijsturing: "Kosten en conversies van de campagne",
  evaluatie: "Kosten en conversies sinds de wijziging",
};

export const ACTIETABEL_CLUSTER = "actietabel";

/**
 * De aanbevelingen en taken uit de actietabel, één per rij en in de volgorde van de tabel (zie de kop). `vandaag` is de
 * datum van de run ("YYYY-MM-DD"). Zuiver.
 */
export function opslagUitActietabel(rijen: readonly Actierij[], opts: { vandaag: string; namen?: readonly string[] }): { recommendations: ActieAanbeveling[]; tasks: ActieTaak[] } {
  const recommendations: ActieAanbeveling[] = [];
  const tasks: ActieTaak[] = [];
  rijen.forEach((r, i) => {
    const nr = i + 1;
    const namen = [...(opts.namen ?? []), r.campagne];
    // De app toont taken ook aan een meekijker: dezelfde klanttaal als het document (geen "(KEYWORD)", geen "(PHRASE)").
    const taal = (t: string) => zonderGoogleCodes(t, namen);
    const kortZin = klantKortVan(r, namen);
    const datum = vervaldatum(r.wanneer, opts.vandaag);
    const nu = /^\s*(?:nu|direct|meteen)\b/i.test(r.wanneer) || !r.wanneer.trim();
    // Volgorde van de tabel: de eerste rij het zwaarst. Geen echte ICE-schatting (die maakt de tabel niet); wel 1-10.
    const impact = Math.max(1, 9 - i);
    const zekerheid = r.bron.startsWith("diagnose") || /\bD\d+\b/.test(r.bron) ? 7 : 5;
    const gemak = r.laag === "hygiene" ? 8 : r.laag === "structuur" ? 3 : r.laag === "meting" ? 5 : 6;
    recommendations.push({
      cluster_id: ACTIETABEL_CLUSTER, thread_id: null, phase: nu ? "immediate" : "short_term",
      hypothesis: taal(r.ingreep.replace(/\s+/g, " ").trim()),
      expected_result: r.verwachtEffect.trim() || "Niet te kwantificeren uit de data.",
      measurement_metric: MEETMAAT[r.laag] ?? MEETMAAT.bijsturing,
      timeframe: r.wanneer.replace(/\s+/g, " ").trim() || "nu",
      rationale: `Actie ${nr} van de actietabel (laag ${LAAG_NAAM[r.laag]}, ${r.campagne}). Waarom: ${r.waarom.replace(/\s+/g, " ").trim()}.`.replace(/\.\.$/, "."),
      ice_impact: impact, ice_confidence: zekerheid, ice_ease: gemak, ice_total: Math.round(((impact + zekerheid + gemak) / 3) * 10) / 10,
    });
    const wacht = NIET_NU.test(r.wanneer);
    const prioriteit: Priority = wacht ? "low" : i === 0 ? (r.laag === "meting" ? "critical" : "high") : i === 1 ? "high" : "medium";
    tasks.push({
      recommendation_index: i, cluster_id: ACTIETABEL_CLUSTER, thread_id: null, phase: nu ? "immediate" : "short_term",
      title: kapAfOpWoord(taal(`${nr}. ${kortZin}`), TAAKTITEL_MAX),
      description: `${taal(r.ingreep.replace(/\s+/g, " ").trim())} Wanneer: ${r.wanneer.replace(/\s+/g, " ").trim() || "nu"}. Wie: ${r.wie}. Risico: ${r.risico.replace(/\s+/g, " ").trim()}`.trim(),
      action_type: taaksoort(r),
      affected_campaign: GEEN_CAMPAGNE.test(r.campagne) ? null : r.campagne,
      affected_adgroup: null, affected_keyword: null, current_value: null, target_value: null,
      priority: prioriteit, frequency: "direct",
      due_date_days: Math.max(1, Math.min(365, Math.round((Date.parse(`${datum}T00:00:00Z`) - Date.parse(`${opts.vandaag}T00:00:00Z`)) / 86_400_000))),
      due_date: datum,
    });
  });
  return { recommendations, tasks };
}
