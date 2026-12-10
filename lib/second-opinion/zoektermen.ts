/**
 * #18 (Search) en #30 (Shopping): zijn er uitsluitingen, en lekt er geld naar zoektermen zonder
 * geregistreerde conversie die er een verdienen?
 *
 * WAAROM DIT HERSCHREVEN IS
 *
 * Op Meubelvoorbeeld.com (8 december 2026) gaven #18 en #30 allebei, woord voor woord, "446
 * zoektermen geanalyseerd ... 439 termen zonder conversies (3238 waste) ... Totaal: 95% van de
 * spend is waste of inefficient" en "Onvoldoende" op de vraag "Zijn er negatives toegevoegd?".
 * Vier dingen klopten niet:
 *
 *   1. De tabel met uitsluitingen (ads_negative_keywords, 392.396 regels voor deze klant) werd niet
 *      gelezen. Het oordeel over negatives ging over iets anders dan negatives.
 *   2. Elke term met kosten > 0 en 0 conversies telde, over acht dagen van de lopende maand. Bij een
 *      CPA rond 350 is een term van 5 zonder conversie geen signaal.
 *   3. Merktermen en de kernterm van een campagne ("alfa sofa" in de Alfa-campagne) telden
 *      mee. Die uitsluiten zet de campagne stil; dat is een bod- of landingsvraag.
 *   4. #30 (Shopping) was een kopie van #18 over Search en Shopping samen.
 *
 * En "waste" is een oordeel dat de data niet draagt: het zijn kosten zonder GEREGISTREERDE
 * conversie. Of die er echt niet was, hangt af van de meting (zie de meetcontrole, #50).
 */

import { SEARCH_WASTE_PCT_MEDIOCRE, SEARCH_WASTE_PCT_POOR } from "../analysis/thresholds";
import { bewijsZonderOpbrengst } from "../signals/toeval";
import { BEWIJS_FACTOR_NUL, DREMPELS } from "../analysis/maand-v3/drempels";
import { safeDiv } from "../util/math";
import type { AuditScore } from "./types";
import { typeNaam } from "./campagnetypes";

export interface ZoektermRij {
  search_term: string;
  campaign_name: string;
  clicks: number;
  cost: number;
  conversions: number;
}

export interface Uitsluitingen {
  /** Regels per niveau: shared_set (lijsten), campaign, ad_group. */
  perNiveau: Record<string, number>;
  /** Regels per campagne (alle niveaus), voor de actieve campagnes van Search en Shopping. */
  perCampagne: Record<string, number>;
}

export interface ZoektermInvoer {
  type: "SEARCH" | "SHOPPING";
  zoektermen: readonly ZoektermRij[];
  /** campagnenaam -> campagnetype (ads_campaign_metadata). */
  typeVanCampagne: ReadonlyMap<string, string>;
  /** Namen van de niet-beëindigde campagnes van dit type. */
  actieveCampagnes: readonly string[];
  uitsluitingen: Uitsluitingen;
  /** De naam van het account, voor de eigen merkterm. */
  accountNaam: string | null;
  vensterKort: string;
  /** Viel het venster al buiten de conversievertraging? */
  rijp: boolean;
  dagenSindsEinde: number | null;
  vertragingDagen: number;
  geld: (bedrag: number) => string;
}

const getal = (v: number) => new Intl.NumberFormat("nl-NL").format(Math.round(v));

// Woorden in campagnenamen die over de opzet gaan, niet over het aanbod. Wat overblijft
// ("alfa", "sofa", "bravo") is het thema van de campagne.
const STRUCTUURWOORDEN = new Set([
  "dw", "usa", "tof", "bof", "mof", "exact", "phrase", "broad", "match", "combined", "shopping", "search", "pmax",
  "performance", "max", "top", "locations", "location", "style", "styles", "names", "name", "new", "ads", "high", "conv",
  "conversion", "conversions", "maximize", "experiment", "catch", "non", "brand", "branded", "generic", "the", "and", "for",
  "all", "campaign", "campagne", "test", "keywords", "keyword", "remarketing", "retargeting", "display", "video", "demand",
  "gen", "dsa", "smart", "standard", "nieuw", "oud", "old", "copy", "kopie", "general", "algemeen", "overig", "rest",
  "jan", "feb", "mar", "mrt", "apr", "may", "mei", "jun", "jul", "aug", "sep", "sept", "oct", "okt", "nov", "dec",
  "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december",
  "januari", "februari", "maart", "juni", "juli", "augustus", "oktober",
]);

function woorden(tekst: string): string[] {
  return tekst.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Thema-woorden van een campagnenaam: "CP - Alfa Editions [Sofa Exact Match] Dec 2026" -> alfa, editions, sofa. */
export function themaWoorden(campagneNaam: string): Set<string> {
  return new Set(woorden(campagneNaam).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STRUCTUURWOORDEN.has(w)));
}

/** De eigen merknaam uit de accountnaam: "Meubelvoorbeeld.com" -> "meubelvoorbeeld". */
export function merkWoorden(accountNaam: string | null): Set<string> {
  if (!accountNaam) return new Set();
  const zonderDomein = accountNaam.toLowerCase().replace(/\.(com|nl|be|de|eu|co\.uk|net|org|shop|store)\b/g, " ");
  return new Set(woorden(zonderDomein).filter((w) => w.length >= 3 && !STRUCTUURWOORDEN.has(w)));
}

/** Een merkcampagne op hele woorden, maar "non-brand" en "Catch non-brand" niet. */
export function isMerkCampagne(naam: string): boolean {
  const laag = naam.toLowerCase();
  if (/non[\s_-]?brand/.test(laag)) return false;
  return /(^|[^a-z0-9])(brand|branded|merk|merknaam)([^a-z0-9]|$)/.test(laag);
}

/** Een merkterm of de kernterm van zijn eigen campagne: geen uitsluitingskandidaat. */
export function isMerkOfKernterm(term: string, campagneNaam: string, merk: ReadonlySet<string>): boolean {
  if (isMerkCampagne(campagneNaam)) return true;
  const termWoorden = woorden(term.replace(/\.(com|nl|be|de)\b/g, ""));
  if (termWoorden.some((w) => merk.has(w))) return true;
  const thema = themaWoorden(campagneNaam);
  return termWoorden.some((w) => thema.has(w));
}

export function beoordeelZoektermen(inv: ZoektermInvoer): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  const typeLabel = typeNaam(inv.type);
  if (inv.actieveCampagnes.length === 0) {
    return { score: "Niet van toepassing", comments: `Geen actieve ${typeLabel}-campagnes in dit account.`, confidence: "high" };
  }

  // ── De uitsluitingen zelf ──
  const lijsten = inv.uitsluitingen.perNiveau.shared_set ?? 0;
  const opCampagne = inv.uitsluitingen.perNiveau.campaign ?? 0;
  const opGroep = inv.uitsluitingen.perNiveau.ad_group ?? 0;
  const totaal = lijsten + opCampagne + opGroep;
  const zonder = inv.actieveCampagnes.filter((c) => (inv.uitsluitingen.perCampagne[c] ?? 0) === 0);
  const delen: string[] = [];
  if (totaal === 0) {
    delen.push(`Geen uitsluitingszoekwoorden in het account: niet op lijsten, niet op campagne- en niet op advertentiegroepniveau.`);
  } else {
    const niveaus = [
      lijsten > 0 ? `${getal(lijsten)} via uitsluitingslijsten` : null,
      opCampagne > 0 ? `${getal(opCampagne)} op campagneniveau` : null,
      opGroep > 0 ? `${getal(opGroep)} op advertentiegroepniveau` : null,
    ].filter(Boolean);
    const dekking = zonder.length === 0
      ? `alle ${inv.actieveCampagnes.length} actieve ${typeLabel}-campagnes hebben uitsluitingen`
      : `${zonder.length} van ${inv.actieveCampagnes.length} actieve ${typeLabel}-campagnes zonder enige uitsluiting (${zonder.slice(0, 3).join(", ")}${zonder.length > 3 ? ", ..." : ""})`;
    delen.push(`Uitsluitingen: ${niveaus.join(", ")}; ${dekking}.`);
  }

  // ── De zoektermen van dit campagnetype ──
  const vanType = inv.zoektermen.filter((t) => inv.typeVanCampagne.get(t.campaign_name) === inv.type);
  const typeKosten = vanType.reduce((s, t) => s + (Number(t.cost) || 0), 0);
  const typeConv = vanType.reduce((s, t) => s + (Number(t.conversions) || 0), 0);
  const cpa = safeDiv(typeKosten, typeConv);
  // Eigenaar, vraag 5 (10 dec 2026), keuze B: een term zonder conversie is pas een uitsluitingskandidaat met bewijs
  // (bewijsZonderOpbrengst: kosten van minstens ~3x de referentie-CPA, hier de CPA van het campagnetype). Daaronder volgen.
  // Was: 10 klikken en max(20, 0,5x de CPA) (NUL_CONV_*), zonder rekenregel.
  const metBewijs = (t: { cost: number; conversions: number }) => bewijsZonderOpbrengst({ kosten: Number(t.cost) || 0, conversies: Number(t.conversions) || 0, referentieCpa: cpa }, DREMPELS.bewijsMaxKans).oordeel === "bewijs";
  const merk = merkWoorden(inv.accountNaam);

  let aandeel: number | null = null;
  if (vanType.length === 0 || typeKosten <= 0) {
    delen.push(`Geen ${typeLabel}-zoektermen met kosten in ${inv.vensterKort}.`);
  } else {
    const nul = vanType.filter((t) => (Number(t.conversions) || 0) === 0 && (Number(t.cost) || 0) > 0);
    const boven = nul.filter(metBewijs);
    // Merk- en kerntermen van hun eigen campagne apart, met of zonder bewijs: dat is een bod- of landingsvraag.
    const kern = nul.filter((t) => isMerkOfKernterm(t.search_term, t.campaign_name, merk));
    const kandidaten = boven.filter((t) => !isMerkOfKernterm(t.search_term, t.campaign_name, merk)).sort((a, b) => b.cost - a.cost);
    const kandKosten = kandidaten.reduce((s, t) => s + t.cost, 0);
    const kernKosten = kern.reduce((s, t) => s + t.cost, 0);
    aandeel = kandKosten / typeKosten;
    delen.push(
      `Zoektermen ${inv.vensterKort} (${typeLabel}, ${vanType.length} termen, ${inv.geld(typeKosten)} kosten): ` +
      `${kandidaten.length} term(en) zonder geregistreerde conversie met bewijs (kosten van minstens ${BEWIJS_FACTOR_NUL}x de CPA van het type${cpa != null ? `, ${inv.geld(cpa)}` : ", die er niet is"}), ` +
      `samen ${inv.geld(kandKosten)} (${Math.round(aandeel * 100)}% van de ${typeLabel}-kosten).` +
      (kandidaten.length > 0 ? ` Grootste: ${kandidaten.slice(0, 3).map((t) => `"${t.search_term}" (${inv.geld(t.cost)})`).join(", ")}.` : ""),
    );
    const nietGeteld: string[] = [];
    if (kern.length > 0) nietGeteld.push(`${kern.length} merk- of kernterm(en) van hun eigen campagne (${inv.geld(kernKosten)}; dat is een bod- of landingsvraag, geen uitsluiting)`);
    const onder = nul.filter((t) => !metBewijs(t) && !isMerkOfKernterm(t.search_term, t.campaign_name, merk)).sort((a, b) => b.cost - a.cost);
    if (onder.length > 0) nietGeteld.push(`${onder.length} term(en) onder de drempel van het bewijs, te volgen${onder.length > 0 ? ` (grootste: ${onder.slice(0, 3).map((t) => `"${t.search_term}" (${inv.geld(t.cost)})`).join(", ")})` : ""}`);
    if (nietGeteld.length > 0) delen.push(`Niet meegeteld: ${nietGeteld.join(" en ")}.`);
  }
  if (!inv.rijp) {
    delen.push(`Let op: het venster eindigde ${inv.dagenSindsEinde ?? "?"} dag(en) geleden, binnen de conversievertraging van ${inv.vertragingDagen} dagen; late conversies kunnen nog binnenkomen.`);
  }
  const comments = delen.join(" ");

  // ── Oordeel ──
  if (totaal === 0) return { score: "Onvoldoende", comments, confidence: "high" };
  const pct = aandeel == null ? 0 : aandeel * 100;
  // Binnen de conversievertraging is een hoog aandeel nog geen Onvoldoende.
  if (pct > SEARCH_WASTE_PCT_POOR && inv.rijp) return { score: "Onvoldoende", comments, confidence: "high" };
  if (pct > SEARCH_WASTE_PCT_MEDIOCRE || pct > SEARCH_WASTE_PCT_POOR || zonder.length > 0 || lijsten === 0) {
    return { score: "Voldoende", comments, confidence: inv.rijp ? "high" : "medium" };
  }
  return { score: "Goed", comments, confidence: aandeel == null ? "medium" : "high" };
}
