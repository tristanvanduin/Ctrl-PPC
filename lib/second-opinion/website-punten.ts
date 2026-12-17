// Second Opinion #1-8 uit de website-analyse (lib/website/). Puur: de laatste opgeslagen meting (WebsiteStand) wordt
// per punt een oordeel voor de audit. Geen meting, of een meting ouder dan 30 dagen: "Niet beoordeeld" met de reden,
// als handmatig punt (de checklist van de PDF). #6 is "Niet van toepassing" bij een account dat geen webshop is,
// ook zonder meting.

import { geldigCitaat } from "@/lib/website/controles";
import { MAX_LEEFTIJD_DAGEN, type WebsiteStand } from "@/lib/website/opslag";
import { nietLeesbaarTekst, TIJDELIJKE_REDENEN, VASTE_REDENEN, type WebsiteAuditResultaat, type WebsitePunt, type WebsiteScore } from "@/lib/website/types";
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

/**
 * Wat er na een mislukte poging gebeurt. "De volgende Second Opinion probeert het opnieuw" alleen als de oorzaak
 * TIJDELIJK kan zijn (een storing, een time-out, een weigering); zit hij vast in de invoer (geen hoofddomein) of in een
 * regel van de site (robots.txt, een doorverwijzing naar een ander domein), dan geeft dezelfde invoer dezelfde uitkomst
 * (jury 17 december 2026: die belofte kwam nooit uit). Een captcha of een pagina zonder tekst krijgt geen van beide
 * beloften (review 17 december 2026, VASTE_REDENEN in types.ts).
 */
export function pogingVervolg(r: WebsiteAuditResultaat): string {
  const datum = `Poging van ${r.datum}`;
  // Geen hoofddomein: de toelichting noemt de kandidaat-domeinen al; zonder opgegeven website blijft het zo.
  if (!r.hoofddomein) return `${datum}; zonder opgegeven website (Instellingen, website en concurrenten) geeft een nieuwe poging dezelfde uitkomst.`;
  // Een meting die afbrak voordat er een pagina was (de browser crashte): tijdelijk.
  if (r.paginas.length === 0) return `${datum}; de volgende Second Opinion probeert het opnieuw.`;
  const redenen = r.paginas.map((p) => p.reden).filter((x): x is NonNullable<typeof x> => !!x);
  if (redenen.some((x) => TIJDELIJKE_REDENEN.has(x))) return `${datum}; de volgende Second Opinion probeert het opnieuw.`;
  if (redenen.length > 0 && redenen.every((x) => VASTE_REDENEN.has(x))) {
    return `${datum}; de oorzaak ligt bij de site of de opgegeven website, dus een nieuwe poging met dezelfde invoer geeft dezelfde uitkomst.`;
  }
  // Botblokkade, geen tekst, een onderbroken navigatie: niet tijdelijk en niet vast. Geen belofte (review 17 december 2026).
  return `${datum}; de volgende Second Opinion meet opnieuw, maar of de site de meting dan doorlaat is niet te voorspellen (een blokkade kan aan het meetadres hangen); blijft het zo, beoordeel deze punten dan met de hand.`;
}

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
    return { score: "Niet beoordeeld", comments: `${o.toelichting} (${pogingVervolg(stand.resultaat)})`, confidence: "low", handmatig: true };
  }
  const o = stand.resultaat.oordelen[punt];
  // Een meting van vóór 17 december 2026 (derde ronde) kan nog "div", een rij CSS-klassen of een leeg citaat als bewijs
  // hebben: die tonen we niet, en een Onvoldoende zonder enig echt bewijs wordt "Niet beoordeeld" (de meting van na die
  // dag geeft er nooit een, controles.ts).
  const echt = o.bewijs.filter((b) => geldigCitaat(b.citaat));
  const zonderBewijs = o.score === "onvoldoende" && echt.length === 0;
  const score = zonderBewijs ? "Niet beoordeeld" : SCORE[o.score];
  const bewijs = echt.slice(0, 2).map((b) => `"${b.citaat.slice(0, 60)}" (${b.viewport}, ${b.url})`);
  const delen = [
    zonderBewijs ? `Niet beoordeeld: de meting wees op een tekortkoming (${o.toelichting.replace(/\.$/, "")}), maar er is geen element of citaat als bewijs vastgelegd.` : o.toelichting,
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
      url: p.url, type: p.type, viewport: p.viewport, status: p.status, reden: p.reden ? nietLeesbaarTekst(p.reden, p.httpStatus, p.detail) : null,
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
