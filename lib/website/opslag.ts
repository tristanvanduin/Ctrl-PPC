// Opslag van de website-analyse, zonder migratie: sop_analysis_output met sop_type `website_audit` en twee secties,
// de JSON van WebsiteAuditResultaat (`website_feiten_v1`) en een markdown om te tonen (`website_audit_v1`).
//
// Wat erin staat: de gemeten pagina's (adres, type, status, reden) en per punt het oordeel met zijn bewijs (een kort
// citaat van de pagina en een element-id). Geen schermafbeelding en geen volledige paginatekst (privacybeleid 2.2).

import type { SupabaseClient } from "@supabase/supabase-js";
import { saveAnalysisOutputSection } from "@/lib/analysis/helpers";
import { NIET_LEESBAAR_TEKST, WEBSITE_PUNTEN, type WebsiteAuditResultaat, type WebsiteScore } from "./types";

export const WEBSITE_SOP_TYPE = "website_audit";
export const SECTIE_FEITEN = "website_feiten_v1";
export const SECTIE_MARKDOWN = "website_audit_v1";
export const MAX_LEEFTIJD_DAGEN = 30;

const SCORE_TEKST: Record<WebsiteScore, string> = {
  goed: "Goed", voldoende: "Voldoende", onvoldoende: "Onvoldoende", niet_beoordeeld: "Niet beoordeeld", niet_van_toepassing: "Niet van toepassing",
};

const PUNT_NAAM: Record<number, string> = {
  1: "Navigatie", 2: "Vertrouwenselementen", 3: "Frictieloos pad naar de CTA", 4: "Primaire CTA",
  5: "Informatie op PDP of LP", 6: "Categoriepagina (PLP)", 7: "USP's onderscheidend", 8: "USP's gedefinieerd",
};

export function websiteAuditMarkdown(r: WebsiteAuditResultaat): string {
  const regels = [`# Website-analyse`, "", `Gemeten op ${r.datum}${r.hoofddomein ? ` (${r.hoofddomein})` : ""}.`, ""];
  if (r.beperking) regels.push(`> ${r.beperking}`, "");
  regels.push("## Gemeten pagina's", "");
  for (const p of [...r.paginas, ...r.concurrenten]) {
    regels.push(`- ${p.type} ${p.viewport}: ${p.url} ${p.status === "gerenderd" ? "gemeten" : `niet leesbaar (${p.reden ? NIET_LEESBAAR_TEKST[p.reden] : "onbekend"})`}`);
  }
  regels.push("");
  for (const punt of WEBSITE_PUNTEN) {
    const o = r.oordelen[punt];
    regels.push(`## #${punt} ${PUNT_NAAM[punt]}: ${SCORE_TEKST[o.score]}`, "", o.toelichting, "");
    for (const b of o.bewijs.slice(0, 5)) regels.push(`- ${b.signaal}: "${b.citaat}" (${b.viewport}, ${b.url}${b.elementId ? `, ${b.elementId}` : ""})`);
    for (const opm of o.opmerkingen ?? []) regels.push(`- Let op: ${opm}`);
    if (o.visueel) regels.push(`- ${o.visueel}`);
    regels.push("");
  }
  return regels.join("\n");
}

export async function slaWebsiteAuditOp(supabase: SupabaseClient, clientId: string, r: WebsiteAuditResultaat): Promise<{ error: unknown }> {
  const basis = {
    client_id: clientId, sop_type: WEBSITE_SOP_TYPE, analysis_date: r.datum, period_start: r.datum, period_end: r.datum,
    model_used: r.beeldoordeel === "toegepast" ? "router" : "deterministisch", tokens_used: 0,
  };
  const feiten = await saveAnalysisOutputSection({ supabase, row: { ...basis, section: SECTIE_FEITEN, output: JSON.stringify(r), step_number: 1, step_name: "Website-feiten" } });
  if (feiten.error) return { error: feiten.error };
  const md = await saveAnalysisOutputSection({ supabase, row: { ...basis, section: SECTIE_MARKDOWN, output: websiteAuditMarkdown(r), step_number: 2, step_name: "Website-analyse" } });
  return { error: md.error };
}

export function leeftijdDagen(datum: string, vandaag: string): number {
  return Math.round((Date.parse(`${vandaag}T00:00:00Z`) - Date.parse(`${datum}T00:00:00Z`)) / 86_400_000);
}

/** Leest een opgeslagen resultaat; null als de vorm niet klopt (een oudere of kapotte rij telt niet als meting). */
export function leesResultaat(output: unknown): WebsiteAuditResultaat | null {
  if (typeof output !== "string") return null;
  try {
    const r = JSON.parse(output) as WebsiteAuditResultaat;
    if (!r || typeof r.datum !== "string" || !r.oordelen || !Array.isArray(r.paginas)) return null;
    if (!WEBSITE_PUNTEN.every((p) => r.oordelen[p] && typeof r.oordelen[p].score === "string")) return null;
    return r;
  } catch {
    return null;
  }
}

export type WebsiteStand =
  | { soort: "vers"; resultaat: WebsiteAuditResultaat; leeftijd: number }
  | { soort: "verouderd"; resultaat: WebsiteAuditResultaat; leeftijd: number }
  | { soort: "geen" }
  | { soort: "mislukt"; detail: string };

/** De laatste meting van een klant, met of hij vers genoeg is (hoogstens MAX_LEEFTIJD_DAGEN oud). Alleen lezen. */
export async function leesLaatsteWebsiteAudit(supabase: SupabaseClient, clientId: string, vandaag: string, maxDagen = MAX_LEEFTIJD_DAGEN): Promise<WebsiteStand> {
  const { data, error } = await supabase
    .from("sop_analysis_output")
    .select("analysis_date, output")
    .eq("client_id", clientId)
    .eq("sop_type", WEBSITE_SOP_TYPE)
    .eq("section", SECTIE_FEITEN)
    .order("analysis_date", { ascending: false })
    .limit(1);
  if (error) return { soort: "mislukt", detail: String((error as { message?: string }).message ?? error).slice(0, 160) };
  const rij = (data as Array<{ analysis_date: string; output: unknown }> | null)?.[0];
  if (!rij) return { soort: "geen" };
  const r = leesResultaat(rij.output);
  if (!r) return { soort: "geen" };
  const leeftijd = leeftijdDagen(r.datum, vandaag);
  return leeftijd <= maxDagen ? { soort: "vers", resultaat: r, leeftijd } : { soort: "verouderd", resultaat: r, leeftijd };
}
