// De beschikbaarheid van stap 12 van de maandanalyse (checkout, uurschema, netwerk en plaatsingen): de instructie aan het
// model en het nabewerken van zijn uitvoer. Tot 16 december 2026 stonden deze twee in app/api/analysis/monthly/route.ts.
//
// Waarom hier: review 16 december 2026. Stap 12 draait sinds die dag ook als er alleen plaatsingen zijn
// (ads_video_placements). De beschikbaarheid kende de plaatsingen niet, dus checkout, schedule en network stonden alle drie
// op niet beschikbaar: het model kreeg "Geen werkwijzen met data beschikbaar." onder het plaatsingenblok, en
// reconcileStep12Output verving de hele uitvoer door "niet beschikbaar" met nul bevindingen. Precies de plaatsingenanalyse
// waarvoor de stap bleef draaien, verdween. En een plaatsingsbevinding met entity_type "network" werd geschrapt als het
// netwerk leeg was. Getest in lib/analysis/__stap12_beschikbaarheid_test.ts, met de functies zoals de route ze gebruikt.

import type { StepDataAvailability } from "@/lib/analysis/data-availability";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";

type Dimensie = { name: string; available: boolean };

/** De scope van een dimensie van stap 12. */
function dimensieScope(naam: string): string {
  const n = naam.toLowerCase();
  if (n.includes("checkout")) return "checkout";
  if (n.includes("schedule")) return "schedule";
  if (n.includes("network")) return "network";
  if (n.includes("placement")) return "placement";
  return n;
}

const PLAATSING_TEKST = /plaatsing|placement/i;

/**
 * De scope van een bevinding van stap 12. Een plaatsing gaat vóór het netwerk: entity_type "placement" (staat niet in de
 * Google-lijst van het schema, maar wel in de enum) of "plaatsing"/"placement" in cluster, metriek of oorzaak.
 */
export function stap12Scope(finding: ParsedStepOutput["findings"][number]): string | null {
  const entityType = String(finding.entity_type ?? "");
  if (entityType === "placement" || PLAATSING_TEKST.test(`${finding.issue_cluster ?? ""} ${finding.metric ?? ""} ${finding.cause ?? ""}`)) return "placement";
  if (entityType === "schedule" || finding.issue_cluster === "schedule_waste") return "schedule";
  if (entityType === "network" || finding.issue_cluster === "network_quality" || finding.issue_cluster === "search_partner_waste") return "network";
  if (/checkout|funnel|purchase|add to cart|begin checkout/i.test(`${finding.issue_cluster} ${finding.metric} ${finding.cause || ""}`)) return "checkout";
  return null;
}

export function reconcileStep12Output(parsed: ParsedStepOutput, stepAvailability?: StepDataAvailability | null): ParsedStepOutput {
  if (!stepAvailability) return parsed;
  const unavailableScopes = new Set(stepAvailability.dimensions.filter((d) => !d.available).map((d) => dimensieScope(d.name)));
  const allUnavailable = stepAvailability.dimensions.length > 0 && stepAvailability.dimensions.every((dimension) => !dimension.available);
  if (allUnavailable) {
    return {
      ...parsed,
      narrative: "Checkout, schedule en network data niet beschikbaar. Deze stap kan alleen als datagap worden gelogd.",
      log_entries: ["Checkout funnel data niet beschikbaar.", "Schedule data niet beschikbaar.", "Network data niet beschikbaar."],
      findings: [],
      actions: [],
      step_conclusion: "Stap 12 is niet uitvoerbaar door ontbrekende checkout-, schedule- en networkdata.",
    };
  }
  // Het Google-schema biedt het model geen entity_type "placement": een plaatsing (een YouTube-kanaal, een app) komt dus
  // vaak als "network" terug. Zijn er plaatsingen, dan valt een netwerkbevinding niet weg omdat de netwerktabel leeg is.
  const plaatsingenBeschikbaar = stepAvailability.dimensions.some((d) => dimensieScope(d.name) === "placement" && d.available);
  const valtWeg = (scope: string | null) => !!scope && unavailableScopes.has(scope) && !(scope === "network" && plaatsingenBeschikbaar);
  return { ...parsed, findings: parsed.findings.filter((finding) => !valtWeg(stap12Scope(finding))) };
}

export function buildStep12AvailabilityInstruction(stepAvailability?: { dimensions: Dimensie[] } | null): string {
  const dimensions = stepAvailability?.dimensions ?? [];
  if (dimensions.length === 0) return "";
  const available = dimensions.filter((dimension) => dimension.available).map((dimension) => dimension.name);
  const missing = dimensions.filter((dimension) => !dimension.available).map((dimension) => dimension.name);
  return [
    "## Strikte stap-12 datadiscipline",
    available.length > 0 ? `Beschikbare werkwijzen: ${available.join(", ")}.` : "Geen werkwijzen met data beschikbaar.",
    missing.length > 0 ? `Ontbrekende werkwijzen: ${missing.join(", ")}.` : "Geen ontbrekende werkwijzen.",
    "Als slechts een deel ontbreekt, benoem ALLEEN die specifieke werkwijze als data niet beschikbaar.",
    "Zeg NIET dat de hele stap geen data heeft zolang schedule, network of de plaatsingen wel data bevatten.",
    "Een bevinding over een plaatsing: entity_type \"network\", met het woord \"plaatsing\" in metric of cause.",
    "Maak alleen deterministic findings voor werkwijzen met echte data.",
  ].join("\n");
}
