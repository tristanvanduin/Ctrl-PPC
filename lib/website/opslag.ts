// Opslag van de website-analyse, zonder migratie: sop_analysis_output met sop_type `website_audit` en twee secties,
// de JSON van WebsiteAuditResultaat (`website_feiten_v1`) en een markdown om te tonen (`website_audit_v1`).
//
// Wat erin staat: de gemeten pagina's (adres, type, status, reden) en per punt het oordeel met zijn bewijs (een kort
// citaat van de pagina en een element-id). Geen schermafbeelding en geen volledige paginatekst (privacybeleid 2.2).

import type { SupabaseClient } from "@supabase/supabase-js";
import { saveAnalysisOutputSection } from "@/lib/analysis/helpers";
import { nietLeesbaarTekst, WEBSITE_PUNTEN, type WebsiteAuditResultaat, type WebsiteScore } from "./types";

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
    regels.push(`- ${p.type} ${p.viewport}: ${p.url} ${p.status === "gerenderd" ? "gemeten" : `niet leesbaar (${p.reden ? nietLeesbaarTekst(p.reden, p.httpStatus, p.detail) : "onbekend"})`}`);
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

/** Hoeveel pagina's van de klant (niet de concurrenten) in minstens één viewport gerenderd zijn. */
export function gerenderdeKlantpaginas(r: WebsiteAuditResultaat): number {
  return new Set(r.paginas.filter((p) => p.status === "gerenderd").map((p) => p.url)).size;
}

/**
 * Een meting waarin geen enkele pagina van de klant laadde (de browser startte niet, de site hield de meting tegen,
 * alles liep in een time-out, of er was geen website). Zo'n run wordt WEL opgeslagen (de reden is informatie, en de
 * Second Opinion wacht dan niet de hele dag opnieuw), maar telt nooit als verse meting en kost geen credit.
 */
export function isMislukteMeting(r: WebsiteAuditResultaat): boolean {
  return gerenderdeKlantpaginas(r) === 0;
}

/** Na een mislukte poging probeert de Second Opinion het pas de volgende dag opnieuw (niet bij elke run 255 s wachten). */
export const POGING_PAUZE_DAGEN = 1;

export type WebsiteStand =
  /** `poging`: een mislukte poging die NA deze meting kwam (binnen de leeftijdsgrens), voor de pauze in so-start.ts. */
  | { soort: "vers"; resultaat: WebsiteAuditResultaat; leeftijd: number; poging?: { resultaat: WebsiteAuditResultaat; leeftijd: number } }
  | { soort: "verouderd"; resultaat: WebsiteAuditResultaat; leeftijd: number }
  /** De laatste poging laadde geen enkele pagina, en er is geen verse geslaagde meting. */
  | { soort: "poging_mislukt"; resultaat: WebsiteAuditResultaat; leeftijd: number }
  | { soort: "geen" }
  | { soort: "mislukt"; detail: string };

const vergelijkAdres = (u: string | null | undefined) => String(u ?? "").trim().toLowerCase().replace(/\/+$/, "");

/**
 * Zijn de opgegeven website of concurrenten anders dan bij de meting? Dan is een verse meting niet meer vers voor de
 * Second Opinion (review 17 december 2026: wie na "#7 Niet beoordeeld: geen concurrenten opgegeven" concurrenten
 * opgaf, kreeg tot 30 dagen lang dezelfde oude meting). Een meting van vóór het veld `opgegeven` telt als gewijzigd
 * zodra er iets is opgegeven: hij gebruikte toen nog geen opgegeven waarden. Volgorde van de concurrenten telt niet.
 */
export function invoerGewijzigd(r: WebsiteAuditResultaat, nu: { website: string | null; concurrenten: readonly string[] }): boolean {
  if (!r.opgegeven) return !!nu.website || nu.concurrenten.length > 0;
  if (vergelijkAdres(r.opgegeven.website) !== vergelijkAdres(nu.website)) return true;
  const a = r.opgegeven.concurrenten.map(vergelijkAdres).sort();
  const b = nu.concurrenten.map(vergelijkAdres).sort();
  return a.length !== b.length || a.some((x, i) => x !== b[i]);
}

/** Hoeveel rijen de lezer bekijkt om voorbij mislukte pogingen een geslaagde meting te vinden. */
const LEES_RIJEN = 10;

/**
 * De laatste meting van een klant, met of hij vers genoeg is (hoogstens MAX_LEEFTIJD_DAGEN oud). Alleen lezen.
 * Alleen een GESLAAGDE meting (minstens één pagina van de klant gerenderd) kan vers zijn; een mislukte poging daarna
 * verdringt een verse geslaagde niet. Zonder verse geslaagde meting: de laatste mislukte poging (met zijn reden), anders
 * de verouderde geslaagde, anders geen.
 */
export async function leesLaatsteWebsiteAudit(supabase: SupabaseClient, clientId: string, vandaag: string, maxDagen = MAX_LEEFTIJD_DAGEN): Promise<WebsiteStand> {
  const { data, error } = await supabase
    .from("sop_analysis_output")
    .select("analysis_date, output")
    .eq("client_id", clientId)
    .eq("sop_type", WEBSITE_SOP_TYPE)
    .eq("section", SECTIE_FEITEN)
    .order("analysis_date", { ascending: false })
    .limit(LEES_RIJEN);
  if (error) return { soort: "mislukt", detail: String((error as { message?: string }).message ?? error).slice(0, 160) };
  const metingen = ((data as Array<{ analysis_date: string; output: unknown }> | null) ?? [])
    .map((rij) => leesResultaat(rij.output))
    .filter((r): r is WebsiteAuditResultaat => !!r)
    .sort((a, b) => b.datum.localeCompare(a.datum));
  const geslaagd = metingen.find((r) => !isMislukteMeting(r));
  const poging = metingen.find((r) => isMislukteMeting(r));
  if (geslaagd) {
    const leeftijd = leeftijdDagen(geslaagd.datum, vandaag);
    if (leeftijd <= maxDagen) {
      const later = poging && poging.datum >= geslaagd.datum && metingen.indexOf(poging) < metingen.indexOf(geslaagd) ? poging : null;
      return later ? { soort: "vers", resultaat: geslaagd, leeftijd, poging: { resultaat: later, leeftijd: leeftijdDagen(later.datum, vandaag) } } : { soort: "vers", resultaat: geslaagd, leeftijd };
    }
  }
  if (poging) {
    const leeftijd = leeftijdDagen(poging.datum, vandaag);
    if (leeftijd <= maxDagen) return { soort: "poging_mislukt", resultaat: poging, leeftijd };
  }
  if (geslaagd) return { soort: "verouderd", resultaat: geslaagd, leeftijd: leeftijdDagen(geslaagd.datum, vandaag) };
  return { soort: "geen" };
}
