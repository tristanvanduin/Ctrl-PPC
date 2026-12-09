// De DIAGNOSEPOORT van de maandanalyse (blok B2): een diagnose die geen detector bevestigt, komt niet
// door. De cijferpoort (cijferpoort.ts) toetst getallen; deze poort toetst de beweringen ZONDER getal
// die de run van 8 december droegen (review R6):
//
//   breuk_zonder_detector       "acuut", "breuk(lijn)", "ingestort", "crash" (alle BREUKWOORDEN) terwijl
//                               de breukdetector (diagnose.ts, A-02) geen breuk bevestigt. 8 december:
//                               "is het account acuut verlieslatend" bij een novembermaand op plaats 5
//                               van 12 (#1, #2). Twee uitzonderingen, elk met een detector die het draagt
//                               (review B2): een zin over het AANBOD of over een campagne van een rode
//                               aanboddiagnose (S-02, "de instorting van het Shopping-aanbod", #36, #74),
//                               en een meetbreuk als vraag of vermoeden bij een rode meting (A-01).
//   markt_zonder_typeontleding  "krimpende (zoek)markt", "de markt kromp" terwijl de mixdetector (G-02)
//                               de verandering bij één campagnetype legt, of de aanboddetector (S-02)
//                               een krimp in Shopping ziet die IS en budget niet verklaren (#0, #83).
//   leerfase_claim              "terug in de leerfase", "de leerfase duurt 2 tot 4 weken" (A-09: Google
//                               zegt "never lasts more than 7 days", en budgetwijzigingen starten hem niet).
//
// Per ZIN, zoals de cijferpoort: de zin valt weg, de rest blijft. Een ontkende claim ("geen acute
// breuk", "niet de markt") telt niet. Geen modelaanroep.
//
// Daarnaast: welke verliesposten (diagnose "verlies", foutenlijst #40) de stappen nergens noemen. Dat
// keurt niets af; het format zet ze dan zelf bovenaan, zodat ze niet stil verdwijnen.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__diagnosepoort_test.ts.

import { breukClaims, isOntkend, MEETBREUK } from "@/lib/analysis/maandreeks";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { splitsZinnen } from "./cijferpoort";
import { breukBevestigd, marktBevestigd } from "./diagnose";
import type { Diagnose } from "./diagnose-types";

export type DiagnosePoortRegel = "breuk_zonder_detector" | "markt_zonder_typeontleding" | "leerfase_claim";

export interface DiagnosePoortRapport {
  stap: number;
  weg: Array<{ regel: DiagnosePoortRegel; zin: string }>;
}

const MARKT = /(?:krimpende|dalende|slinkende|teruglopende)\s+(?:zoek)?markt|(?:zoek)?markt\s+(?:kromp|krimpt|daalde|daalt|zakte|loopt\s+terug)|markt(?:krimp|daling)|minder\s+(?:zoek)?vraag\s+in\s+de\s+markt|shrinking\s+market|market\s+(?:shrank|declined)/i;
const LEERFASE = /terug\s+in\s+(?:de\s+)?leer(?:fase|status)|leer(?:fase|status)\s+(?:duurt|van)\s+(?:\d+|twee|drie|vier)\s+(?:tot|à|-)\s+(?:\d+|drie|vier|zes)\s+weken|(?:start|startte|triggert|triggerde)\s+(?:\w+\s+){0,3}(?:de\s+)?leer(?:fase|status)\s+(?:door|na)\s+(?:de\s+|een\s+)?budget/i;
// Een ontkenning kort ervoor ("geen krimpende markt", "niet de markt", "geen sprake van een breuk"):
// dezelfde regel als voor de breuktaal (isOntkend in maandreeks.ts).
function claimt(re: RegExp, zin: string): boolean {
  const m = re.exec(zin);
  return !!m && !isOntkend(zin.slice(0, m.index));
}

// Een vraag of vermoeden, geen vaststelling: "wijst op een mogelijke meetbreuk", "is er een trackingbreuk?".
const VERMOEDEN = /\?|\b(?:mogelijk(?:e|erwijs)?|vermoed\w*|wijst\s+op|wijzen\s+op|lijkt|lijken|kan\s+(?:\w+\s+){0,2}wijzen|waarschijnlijk|vragen|vraag|controleren|nagaan|nalopen|na\s+te\s+lopen|onderzoeken)\b/i;
// Een zin over het aanbod zelf (de geschikte vertoningen), niet over het account.
const AANBOD = /\baanbod\b|geschikte\s+vertoningen|veilingen\s+waarvoor/i;

export interface PoortOordeel {
  breukToegestaan: boolean;
  marktToegestaan: boolean;
  /** De meting is rood (A-01): een meetbreuk mag dan als vraag of vermoeden. */
  metingRood?: boolean;
  /** De campagnes van een rode aanboddiagnose (S-02): een instorting van hun aanbod mag genoemd. */
  aanbodCampagnes?: readonly string[];
}

export function poortOordeel(diagnoses: readonly Diagnose[] | undefined): PoortOordeel {
  const lijst = diagnoses ?? [];
  return {
    breukToegestaan: breukBevestigd(lijst),
    marktToegestaan: marktBevestigd(lijst),
    metingRood: lijst.some((d) => d.detector === "meting" && d.uitkomst === "rood"),
    aanbodCampagnes: lijst.filter((d) => d.detector === "aanbod" && d.uitkomst === "rood").flatMap((d) => d.campagnes ?? []),
  };
}

/** Draagt een detector dit breukwoord in deze zin, ook zonder bevestigde accountbreuk? */
function breukwoordGedragen(woord: string, zin: string, oordeel: PoortOordeel): boolean {
  if (oordeel.metingRood && MEETBREUK.test(woord) && VERMOEDEN.test(zin)) return true;
  const aanbod = oordeel.aanbodCampagnes ?? [];
  if (aanbod.length > 0 && !MEETBREUK.test(woord)) {
    const laag = zin.toLowerCase();
    if (AANBOD.test(zin) || aanbod.some((c) => laag.includes(c.toLowerCase()))) return true;
  }
  return false;
}

/** Welke regel een zin breekt, of null. */
export function toetsZin(zin: string, oordeel: PoortOordeel): DiagnosePoortRegel | null {
  if (!oordeel.breukToegestaan && breukClaims(zin).some((w) => !breukwoordGedragen(w, zin, oordeel))) return "breuk_zonder_detector";
  if (!oordeel.marktToegestaan && claimt(MARKT, zin)) return "markt_zonder_typeontleding";
  if (claimt(LEERFASE, zin)) return "leerfase_claim";
  return null;
}

/** Een tekst zonder de zinnen die een regel breken. */
export function filterTekst(tekst: string, oordeel: PoortOordeel, weg: DiagnosePoortRapport["weg"]): string {
  if (!tekst) return tekst;
  let uit = "";
  let vorige = 0;
  for (const [a, b] of splitsZinnen(tekst)) {
    const zin = tekst.slice(a, b);
    const regel = toetsZin(zin, oordeel);
    if (regel) {
      weg.push({ regel, zin });
      uit += tekst.slice(vorige, a);
      vorige = b;
    }
  }
  uit += tekst.slice(vorige);
  // Wat er tussen twee weggevallen zinnen overbleef: dubbele spaties en lege regels opruimen.
  return uit.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/** De poort op een geparste stap: verslag, conclusie, logregels, oorzaken en acties. */
export function pasDiagnosepoortToe(stap: ParsedStepOutput, diagnoses: readonly Diagnose[] | undefined): { stap: ParsedStepOutput; rapport: DiagnosePoortRapport } {
  const oordeel = poortOordeel(diagnoses);
  const weg: DiagnosePoortRapport["weg"] = [];
  const f = (t: string) => filterTekst(t, oordeel, weg);
  const findings = (stap.findings ?? []).map((b) => (typeof b.cause === "string" && b.cause ? { ...b, cause: f(b.cause) || null } : b));
  const actions = (stap.actions ?? []).flatMap((a) => {
    const actie = f(a.actie);
    return actie ? [{ ...a, actie, verwachte_impact: f(a.verwachte_impact ?? "") }] : [];
  });
  return {
    stap: {
      ...stap,
      narrative: f(stap.narrative ?? ""),
      step_conclusion: f(stap.step_conclusion ?? ""),
      log_entries: (stap.log_entries ?? []).map(f).filter((l) => l.trim().length > 0),
      findings,
      ...(stap.displayFindings ? { displayFindings: stap.displayFindings.map((b) => (typeof b.cause === "string" && b.cause ? { ...b, cause: f(b.cause) || null } : b)) } : {}),
      actions,
    },
    rapport: { stap: stap.stepNumber, weg },
  };
}

/**
 * De verliesposten (diagnose "verlies") die geen enkele stap noemt: niet in een verslag, conclusie,
 * bevinding of actie. 8 december: de twee grootste verliesposten (35% van de kosten) kwamen 0 keer voor (#40).
 */
export function onbesprokenVerliesposten(diagnoses: readonly Diagnose[] | undefined, stappen: readonly ParsedStepOutput[]): string[] {
  const tekst = stappen.map((s) => [
    s.narrative, s.step_conclusion, ...(s.log_entries ?? []),
    ...(s.findings ?? []).flatMap((b) => [b.entity_name, b.parent_campaign ?? "", b.cause ?? ""]),
    ...(s.actions ?? []).flatMap((a) => [a.actie, a.campagne ?? ""]),
  ].join("\n")).join("\n").toLowerCase();
  const namen = (diagnoses ?? []).filter((d) => d.detector === "verlies").flatMap((d) => d.campagnes ?? []);
  return [...new Set(namen)].filter((naam) => !tekst.includes(naam.toLowerCase()));
}
