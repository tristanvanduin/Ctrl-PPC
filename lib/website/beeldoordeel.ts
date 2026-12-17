// Het beeldoordeel van de website-analyse: een model met beeldinvoer kijkt naar de schermafbeelding (desktop en mobiel)
// van een pagina, naast de elementinventaris en de uitkomst van de vaste controles, voor de visuele punten #1, #3, #4
// en #6.
//
// STAAT UIT (17 december 2026; aan pas na de proefbank met akkoord van de eigenaar): alleen met WEBSITE_BEELDOORDEEL=aan (exact), en ook dan alleen als er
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
import { controleerPlafond } from "@/lib/analysis/uitgavenplafond";
import { klantVanId } from "@/lib/tenancy/klanten";
import { aiDichtVoorBureaus } from "@/lib/tenancy/ai-vrijgave";
import { recordUsage, usageUitRespons } from "@/lib/analysis/o2-targets-cost";
import { verbruikVanFout } from "@/lib/analysis/openrouter-client";
import type { BeeldStap } from "./audit";
import { conversiePagina, type PaginaMeting, type WebsiteMeting } from "./controles";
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
/**
 * Welke punten het model op DEZE pagina mag beoordelen: alleen de punten waarvan het vaste oordeel op deze pagina rust.
 * #1 op de homepage, #6 op de gemeten categoriepagina, #3 en #4 op de conversiepagina (de eerste LP, anders de eerste
 * PDP). Een schermafbeelding van de homepage kon anders #6 of #4 verlagen (review 17 december 2026).
 */
export function beeldPuntenVoor(p: PaginaMeting, meting: WebsiteMeting): BeeldPunt[] {
  const gerenderd = (x: PaginaMeting) => !!(x.feiten.desktop || x.feiten.mobiel);
  const punten: BeeldPunt[] = [];
  if (p.type === "home" && meting.paginas.find((x) => x.type === "home") === p) punten.push(1);
  if (conversiePagina(meting) === p) punten.push(3, 4);
  if (p.type === "plp" && meting.paginas.find((x) => x.type === "plp" && gerenderd(x)) === p) punten.push(6);
  return punten;
}

export function bouwBeeldPrompt(p: PaginaMeting, vast: Record<WebsitePunt, WebsiteOordeel>, punten: readonly BeeldPunt[] = BEELD_PUNTEN): { system: string; user: string } {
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
    ...punten.map((n) => `- #${n}: ${CRITERIA[n]} Vast oordeel: ${vast[n].score} (${vast[n].toelichting.slice(0, 160)}).`),
    `Beoordeel alleen deze punten (${punten.map((n) => `#${n}`).join(", ")}).`,
    "",
    "Inventaris:",
    ...inventaris,
  ].join("\n");
  return { system, user };
}

export const MIN_CITAAT = 4;
export const MIN_CITAAT_PAGINA = 12;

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
      // Een citaat van een of twee tekens staat altijd wel ergens: het citaat moet uit de tekst van DAT element komen en
      // minstens MIN_CITAAT tekens lang zijn (of het hele element zijn). Alleen een element zonder eigen tekst (een
      // afbeelding, een icoon) mag naar de paginatekst wijzen, en dan met een citaat van minstens MIN_CITAAT_PAGINA.
      const cit = normaliseer(b.citaat);
      const eigen = normaliseer(e.tekst);
      if (eigen) return eigen.includes(cit) && (cit.length >= MIN_CITAAT || cit === eigen);
      return cit.length >= MIN_CITAAT_PAGINA && normaliseer(f.tekst).includes(cit);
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
  /** Mag er nu een beeldaanroep (uitgavenplafond, AI-vrijgave van het bureau)? Standaard: magBeeldDraaien. */
  magDraaien?: (aantalPaginas: number) => Promise<{ ok: true } | { ok: false; reden: string }>;
}

/** Geschatte kosten per pagina (twee schermafbeeldingen en een inventaris), in euro; alleen voor de plafondcontrole vooraf. */
export const BEELD_SCHATTING_EUR_PER_PAGINA = 0.05;

/**
 * Dezelfde remmen als de andere AI-aanroepen: het maandplafond (controleerPlafond, per bureau) en de AI-vrijgave van het
 * bureau van de klant. De Second Opinion start de meting met het CRON_SECRET, dus requireCapability (waar de vrijgave
 * normaal zit) staat er niet tussen; daarom hier op het bureau van de KLANT. Een leesfout: niet draaien (fail closed).
 */
export async function magBeeldDraaien(supabase: SupabaseClient, clientId: string, aantalPaginas: number): Promise<{ ok: true } | { ok: false; reden: string }> {
  try {
    const klant = await klantVanId(supabase, clientId);
    if (!klant?.agencyId) return { ok: false, reden: "bureau van de klant onbekend" };
    const { data, error } = await supabase.from("agencies").select("slug, licentie").eq("id", klant.agencyId).maybeSingle();
    if (error || !data) return { ok: false, reden: "bureau niet te lezen" };
    const rij = data as { slug: unknown; licentie: unknown };
    if (aiDichtVoorBureaus([{ slug: typeof rij.slug === "string" ? rij.slug : null, licentie: typeof rij.licentie === "string" ? rij.licentie : null }])) {
      return { ok: false, reden: "AI-analyses staan voor dit bureau nog uit" };
    }
    const plafond = await controleerPlafond(supabase, aantalPaginas * BEELD_SCHATTING_EUR_PER_PAGINA, new Date(), klant.agencyId);
    if (plafond.blokkeert) return { ok: false, reden: "uitgavenplafond bereikt" };
    return { ok: true };
  } catch (e) {
    return { ok: false, reden: (e instanceof Error ? e.message : String(e)).slice(0, 120) };
  }
}

/** De stap voor voerWebsiteAuditUit: één aanroep per gemeten pagina van de klant met minstens één schermafbeelding. */
export function maakBeeldStap(o: BeeldStapOpties): BeeldStap {
  const roep = o.roep ?? callBeeld;
  const verklein = o.verklein ?? standaardVerklein;
  const magDraaien = o.magDraaien ?? ((n: number) => magBeeldDraaien(o.supabase, o.clientId, n));
  return async (meting: WebsiteMeting, schermen, oordelen) => {
    let toegepast = false;
    let mislukt = false;
    let nu = { ...oordelen };
    const teDoen = meting.paginas.filter((p) => beeldPuntenVoor(p, meting).length > 0
      && (["desktop", "mobiel"] as Viewport[]).some((vp) => schermen.has(`${p.url}|${vp}`)));
    if (teDoen.length === 0) return { oordelen, status: "uit" };
    const mag = await magDraaien(teDoen.length);
    if (!mag.ok) return { oordelen, status: "uit" };
    for (const p of teDoen) {
      const punten = beeldPuntenVoor(p, meting);
      const beelden: Array<{ base64: string; mediaType: string }> = [];
      for (const vp of ["desktop", "mobiel"] as Viewport[]) {
        const b = schermen.get(`${p.url}|${vp}`);
        if (b) beelden.push({ base64: (await verklein(b)).toString("base64"), mediaType: "image/jpeg" });
      }
      if (beelden.length === 0) continue;
      const prompt = bouwBeeldPrompt(p, nu, punten);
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
      for (const punt of punten) nu = { ...nu, [punt]: voegBeeldSamen(nu[punt], v.geldig, p.url) };
      toegepast = true;
    }
    return { oordelen: nu, status: toegepast ? "toegepast" : mislukt ? "mislukt" : "uit" };
  };
}
