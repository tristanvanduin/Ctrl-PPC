// Second Opinion #1-8 uit de website-analyse (lib/website/). Puur: de laatste opgeslagen meting (WebsiteStand) wordt
// per punt een oordeel voor de audit. Geen meting, of een meting ouder dan 30 dagen: "Niet beoordeeld" met de reden,
// als handmatig punt (de checklist van de PDF). #6 is "Niet van toepassing" bij een account dat geen webshop is,
// ook zonder meting.

import { MAX_LEEFTIJD_DAGEN, type WebsiteStand } from "@/lib/website/opslag";
import { NIET_LEESBAAR_TEKST, type WebsiteAuditResultaat, type WebsitePunt, type WebsiteScore } from "@/lib/website/types";
import type { AuditRunContext, AuditScore } from "./types";

export interface WebsitePuntOordeel {
  score: AuditScore;
  comments: string;
  confidence: "high" | "medium" | "low";
  /** Zonder meting: een handmatig punt (method "manual"), zodat het in de checklist blijft. */
  handmatig?: boolean;
}

const SCORE: Record<WebsiteScore, AuditScore> = {
  goed: "Goed", voldoende: "Voldoende", onvoldoende: "Onvoldoende", niet_beoordeeld: "Niet beoordeeld", niet_van_toepassing: "Niet van toepassing",
};

export const WEBSITE_NIET_GEMETEN = "Niet beoordeeld: de website is nog niet gemeten (website-analyse).";

export function websitePuntOordeel(stand: WebsiteStand | null | undefined, punt: WebsitePunt, opts: { webshop: boolean }): WebsitePuntOordeel {
  if (punt === 6 && !opts.webshop) {
    return { score: "Niet van toepassing", comments: "Geen webshop (geen Shopping-producten en geen aankopen in de conversies): een categoriepagina hoort hier niet bij.", confidence: "medium" };
  }
  if (!stand || stand.soort === "geen") return { score: "Niet beoordeeld", comments: WEBSITE_NIET_GEMETEN, confidence: "low", handmatig: true };
  if (stand.soort === "mislukt") return { score: "Niet beoordeeld", comments: `Niet beoordeeld: de website-analyse kon niet worden gelezen (${stand.detail}).`, confidence: "low", handmatig: true };
  if (stand.soort === "verouderd") {
    return { score: "Niet beoordeeld", comments: `Niet beoordeeld: de laatste meting van de website is van ${stand.resultaat.datum}, ouder dan ${MAX_LEEFTIJD_DAGEN} dagen.`, confidence: "low", handmatig: true };
  }
  if (stand.soort === "poging_mislukt") {
    // De laatste poging laadde geen enkele pagina; het oordeel van die poging is per punt al "Niet beoordeeld" met de reden.
    const o = stand.resultaat.oordelen[punt];
    return { score: "Niet beoordeeld", comments: `${o.toelichting} (Poging van ${stand.resultaat.datum}; de volgende Second Opinion probeert het opnieuw.)`, confidence: "low", handmatig: true };
  }
  const o = stand.resultaat.oordelen[punt];
  const score = SCORE[o.score];
  const bewijs = o.bewijs.slice(0, 2).map((b) => `"${b.citaat.slice(0, 60)}" (${b.viewport}, ${b.url})`);
  const delen = [
    o.toelichting,
    ...(o.opmerkingen ?? []),
    o.visueel ?? null,
    bewijs.length > 0 ? `Bewijs: ${bewijs.join("; ")}.` : null,
    `(Website gemeten op ${stand.resultaat.datum}.)`,
  ].filter(Boolean);
  return {
    score,
    comments: delen.join(" "),
    confidence: score === "Niet beoordeeld" ? "low" : "medium",
    ...(score === "Niet beoordeeld" ? { handmatig: true } : {}),
  };
}

/** Voor second_opinion_runs.context en de PDF: welke pagina's, wanneer, en waarom iets niet leesbaar was. */
export function websiteRunContext(stand: WebsiteStand | null | undefined): AuditRunContext["website"] | undefined {
  if (!stand || (stand.soort !== "vers" && stand.soort !== "verouderd" && stand.soort !== "poging_mislukt")) return undefined;
  const r: WebsiteAuditResultaat = stand.resultaat;
  return {
    datum: r.datum,
    verouderd: stand.soort === "verouderd",
    paginas: [...r.paginas, ...r.concurrenten].map((p) => ({
      url: p.url, type: p.type, viewport: p.viewport, status: p.status, reden: p.reden ? NIET_LEESBAAR_TEKST[p.reden] : null,
    })),
  };
}

/** Eén regel voor onder de sectie Website in de PDF. */
export function websitePdfRegel(w: AuditRunContext["website"] | undefined): string | null {
  if (!w) return null;
  const gemeten = w.paginas.filter((p) => p.status === "gerenderd");
  const typen = [...new Set(gemeten.filter((p) => p.type !== "concurrent").map((p) => p.type))];
  const niet = w.paginas.filter((p) => p.status !== "gerenderd");
  const redenen = [...new Set(niet.map((p) => p.reden).filter(Boolean))];
  return `Website gemeten op ${w.datum}${w.verouderd ? " (ouder dan 30 dagen, niet gebruikt)" : ""}: ${new Set(gemeten.map((p) => p.url)).size} pagina's (${typen.join(", ") || "geen"}), desktop en mobiel.${niet.length > 0 ? ` Niet leesbaar: ${niet.length} (${redenen.join("; ")}).` : ""}`;
}
