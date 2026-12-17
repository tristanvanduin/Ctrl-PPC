// Het beeldoordeel van de website-analyse: een model met beeldinvoer kijkt naar de schermafbeelding (desktop en mobiel)
// van een pagina, naast de elementinventaris en de uitkomst van de vaste controles, voor de visuele punten #1, #3, #4
// en #6.
//
// STAAT UIT (besluit eigenaar 17 december 2026): alleen met WEBSITE_BEELDOORDEEL=aan (exact), en ook dan alleen als er
// in model-registratie.ts een beeldmodel staat (BEELD_REGISTRATIE, nu voor beide beleiden null: dan 0 aanroepen). Het
// model gaat pas aan na de proefbank, met apart akkoord (kost geld).
//
// Regels:
//   - citeerplicht (valideerBeeldOordeel): elk elementId moet in de inventaris van die pagina en viewport staan, elk
//     citaat (genormaliseerd) in de tekst van dat element of de paginatekst; een claim zonder geldig bewijs vervalt;
//   - het model kan een vast oordeel alleen BEVESTIGEN of VERLAGEN, nooit verhogen; zonder vast oordeel (Niet
//     beoordeeld, Niet van toepassing) verandert er niets, dus nooit "Goed" zonder vast bewijs;
//   - elke aanroep in llm_usage (sop_type website_audit, call_label website-beeld, niveau leeg: de check van migratie
//     113 kent alleen licht, midden en zwaar);
//   - de schermafbeeldingen blijven in het geheugen; niets wordt opgeslagen.

import type { SupabaseClient } from "@supabase/supabase-js";
import { callBeeld, type BeeldUitkomst } from "@/lib/analysis/llm-router";
import { recordUsage, usageUitRespons } from "@/lib/analysis/o2-targets-cost";
import { verbruikVanFout } from "@/lib/analysis/openrouter-client";
import type { BeeldStap } from "./audit";
import type { PaginaMeting, WebsiteMeting } from "./controles";
import type { Bewijs, PaginaFeiten, Viewport, WebsiteOordeel, WebsitePunt, WebsiteScore } from "./types";

export const BEELD_VLAG = "WEBSITE_BEELDOORDEEL";
export const BEELD_PUNTEN = [1, 3, 4, 6] as const;
export type BeeldPunt = (typeof BEELD_PUNTEN)[number];

export function beeldoordeelAan(env: Record<string, string | undefined> = process.env): boolean {
  return env[BEELD_VLAG] === "aan";
}

export interface BeeldClaim {
  punt: BeeldPunt;
  oordeel: "goed" | "voldoende" | "onvoldoende" | "niet_te_zien";
  bewijs: Array<{ elementId: string; viewport: Viewport; citaat: string }>;
  toelichting: string;
}

export const BEELD_SCHEMA = {
  name: "website_beeldoordeel",
  schema: {
    type: "object", additionalProperties: false, required: ["punten"],
    properties: {
      punten: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["punt", "oordeel", "bewijs", "toelichting"],
          properties: {
            punt: { type: "integer", enum: [...BEELD_PUNTEN] },
            oordeel: { type: "string", enum: ["goed", "voldoende", "onvoldoende", "niet_te_zien"] },
            bewijs: {
              type: "array",
              items: {
                type: "object", additionalProperties: false, required: ["elementId", "viewport", "citaat"],
                properties: { elementId: { type: "string" }, viewport: { type: "string", enum: ["desktop", "mobiel"] }, citaat: { type: "string" } },
              },
            },
            toelichting: { type: "string" },
          },
        },
      },
    },
  },
} as const;

const CRITERIA: Record<BeeldPunt, string> = {
  1: "Navigatie: is het hoofdmenu op desktop direct te zien en logisch gegroepeerd, en is op mobiel een menuknop bovenaan duidelijk herkenbaar?",
  3: "Frictieloos pad: is de weg naar de primaire CTA visueel vrij (geen lagen of pop-ups die de inhoud bedekken, geen afleidende elementen ervoor)?",
  4: "Primaire CTA: springt één knop er visueel uit (kleur, grootte, plaats) en is de tekst ervan een duidelijk werkwoord?",
  6: "Categoriepagina: zijn de producttegels rustig en vergelijkbaar (beeld, naam, prijs op dezelfde plek), en zijn filters en sorteren zichtbaar?",
};

/** De prompt voor één pagina: criteria, inventaris (E-id's met tekst en positie) en het vaste oordeel. */
export function bouwBeeldPrompt(p: PaginaMeting, vast: Record<WebsitePunt, WebsiteOordeel>): { system: string; user: string } {
  const system = [
    "Je beoordeelt de visuele kant van een webpagina aan de hand van twee schermafbeeldingen (desktop en mobiel) en een inventaris van elementen.",
    "Regels: noem bij elk oordeel minstens één bewijs met een elementId uit de inventaris van DIE viewport en een letterlijk citaat uit de tekst van dat element.",
    "Kun je iets niet zien, antwoord dan 'niet_te_zien'. Verzin geen elementen. Antwoord alleen met JSON volgens het schema.",
  ].join("\n");
  const inventaris = (["desktop", "mobiel"] as Viewport[]).flatMap((vp) => {
    const f = p.feiten[vp];
    if (!f) return [];
    return [`## ${vp} (${f.breedte}x${f.hoogte})`, ...f.elementen.slice(0, 120).map((e) => `${e.id} [${e.soorten.join(",")}] "${e.tekst}" x=${e.x} y=${e.y} ${e.breedte}x${e.hoogte}${e.bovenVouw ? " boven de vouw" : ""}`)];
  });
  const user = [
    `Pagina: ${p.url} (${p.type}).`,
    "",
    "Criteria:",
    ...BEELD_PUNTEN.map((n) => `- #${n}: ${CRITERIA[n]} Vast oordeel: ${vast[n].score} (${vast[n].toelichting.slice(0, 160)}).`),
    "",
    "Inventaris:",
    ...inventaris,
  ].join("\n");
  return { system, user };
}

function normaliseer(s: string): string {
  return s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim();
}

/**
 * De claims die hun bewijs waarmaken. Een claim met een onbekend elementId, een verkeerde viewport of een citaat dat
 * niet in de tekst van dat element of de pagina staat, vervalt (ook als één van zijn bewijzen wel klopt: alles of
 * niets per claim). `ongeldig` als het antwoord niet de vorm van het schema heeft.
 */
export function valideerBeeldOordeel(ruw: unknown, p: PaginaMeting): { geldig: BeeldClaim[]; vervallen: number; ongeldig: boolean } {
  const lijst = (ruw && typeof ruw === "object" && Array.isArray((ruw as { punten?: unknown }).punten)) ? (ruw as { punten: unknown[] }).punten : null;
  if (!lijst) return { geldig: [], vervallen: 0, ongeldig: true };
  const geldig: BeeldClaim[] = [];
  let vervallen = 0;
  for (const c of lijst) {
    const claim = c as Partial<BeeldClaim>;
    const puntOk = BEELD_PUNTEN.includes(claim.punt as BeeldPunt);
    const oordeelOk = ["goed", "voldoende", "onvoldoende", "niet_te_zien"].includes(String(claim.oordeel));
    if (!puntOk || !oordeelOk || !Array.isArray(claim.bewijs) || typeof claim.toelichting !== "string") { vervallen += 1; continue; }
    if (claim.oordeel === "niet_te_zien") { geldig.push(claim as BeeldClaim); continue; }
    const bewijsOk = claim.bewijs.length > 0 && claim.bewijs.every((b) => {
      const f: PaginaFeiten | undefined = b && (b.viewport === "desktop" || b.viewport === "mobiel") ? p.feiten[b.viewport] : undefined;
      if (!f || typeof b.elementId !== "string" || typeof b.citaat !== "string" || !b.citaat.trim()) return false;
      const e = f.elementen.find((x) => x.id === b.elementId);
      if (!e) return false;
      const cit = normaliseer(b.citaat);
      return normaliseer(e.tekst).includes(cit) || normaliseer(f.tekst).includes(cit);
    });
    if (!bewijsOk) { vervallen += 1; continue; }
    geldig.push(claim as BeeldClaim);
  }
  return { geldig, vervallen, ongeldig: false };
}

const RANG: Partial<Record<WebsiteScore, number>> = { goed: 3, voldoende: 2, onvoldoende: 1 };

/**
 * Voegt geldige claims bij een vast oordeel. Alleen bevestigen of verlagen; een vast oordeel zonder score (Niet
 * beoordeeld, Niet van toepassing) blijft zoals het is. Bij meerdere claims voor hetzelfde punt telt de laagste.
 */
export function voegBeeldSamen(vast: WebsiteOordeel, claims: readonly BeeldClaim[], url: string): WebsiteOordeel {
  const vastRang = RANG[vast.score];
  if (vastRang === undefined) return vast;
  const relevant = claims.filter((c) => c.punt === vast.punt && c.oordeel !== "niet_te_zien");
  if (relevant.length === 0) return vast;
  const laagste = relevant.reduce((a, c) => (RANG[c.oordeel as WebsiteScore]! < RANG[a.oordeel as WebsiteScore]! ? c : a));
  const claimRang = RANG[laagste.oordeel as WebsiteScore]!;
  const bewijs: Bewijs[] = laagste.bewijs.map((b) => ({ signaal: "visueel", url, viewport: b.viewport, elementId: b.elementId, citaat: b.citaat }));
  if (claimRang < vastRang) {
    return { ...vast, score: laagste.oordeel as WebsiteScore, bewijs: [...vast.bewijs, ...bewijs], visueel: `Visueel: ${laagste.toelichting}`, toelichting: `${vast.toelichting} Visueel verlaagd naar ${laagste.oordeel}.` };
  }
  if (claimRang === vastRang) return { ...vast, visueel: `Visueel: ${laagste.toelichting}` };
  return vast;
}

export type Verklein = (jpeg: Buffer) => Promise<Buffer>;

/** Verkleint een schermafbeelding tot hoogstens 1024 px breed, JPEG kwaliteit 70 (sharp, alleen in het geheugen). */
export const standaardVerklein: Verklein = async (jpeg) => {
  const sharp = (await import("sharp")).default;
  return sharp(jpeg).resize({ width: 1024, withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
};

export interface BeeldStapOpties {
  supabase: SupabaseClient;
  clientId: string;
  runKey: string;
  apiKey: string;
  roep?: typeof callBeeld;
  verklein?: Verklein;
}

/** De stap voor voerWebsiteAuditUit: één aanroep per gemeten pagina van de klant met minstens één schermafbeelding. */
export function maakBeeldStap(o: BeeldStapOpties): BeeldStap {
  const roep = o.roep ?? callBeeld;
  const verklein = o.verklein ?? standaardVerklein;
  return async (meting: WebsiteMeting, schermen, oordelen) => {
    let toegepast = false;
    let mislukt = false;
    let nu = { ...oordelen };
    for (const p of meting.paginas) {
      const beelden: Array<{ base64: string; mediaType: string }> = [];
      for (const vp of ["desktop", "mobiel"] as Viewport[]) {
        const b = schermen.get(`${p.url}|${vp}`);
        if (b) beelden.push({ base64: (await verklein(b)).toString("base64"), mediaType: "image/jpeg" });
      }
      if (beelden.length === 0) continue;
      const prompt = bouwBeeldPrompt(p, nu);
      const begin = Date.now();
      const u: BeeldUitkomst = await roep({
        apiKey: o.apiKey, systemPrompt: prompt.system, userMessage: prompt.user, maxTokens: 2048, jsonMode: true,
        jsonSchema: { name: BEELD_SCHEMA.name, schema: BEELD_SCHEMA.schema as unknown as Record<string, unknown> }, temperature: 0,
        label: "website-beeld", afbeeldingen: beelden,
      });
      if (!u.ok && !u.aangeroepen) return { oordelen, status: "geen_model" };
      const gebruik = u.ok ? usageUitRespons(u.response) : (() => {
        const v = verbruikVanFout(u.fout);
        return { model: "onbekend", promptTokens: v.promptTokens, completionTokens: v.completionTokens, cachedPromptTokens: v.cachedPromptTokens, kostenUsd: v.kostenUsd, aanbieder: null, niveau: null, databeleid: null, duurMs: Date.now() - begin };
      })();
      await recordUsage(o.supabase, {
        runKey: o.runKey, clientId: o.clientId, channel: "website", sopType: "website_audit", stepLabel: "Website beeldoordeel", callLabel: "website-beeld",
        ...gebruik, niveau: null,
      });
      if (!u.ok) { mislukt = true; continue; }
      let ruw: unknown = null;
      try { ruw = JSON.parse(u.response.output.replace(/```json|```/g, "").trim()); } catch { ruw = null; }
      const v = valideerBeeldOordeel(ruw, p);
      if (v.ongeldig) { mislukt = true; continue; }
      for (const punt of BEELD_PUNTEN) nu = { ...nu, [punt]: voegBeeldSamen(nu[punt], v.geldig, p.url) };
      toegepast = true;
    }
    return { oordelen: nu, status: toegepast ? "toegepast" : mislukt ? "mislukt" : "uit" };
  };
}
