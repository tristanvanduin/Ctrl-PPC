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
  /** Geregistreerde waarde; ontbreekt in oudere aanroepen. */
  conversions_value?: number;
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
  /** De kosten van de campagnes van dit type in het venster (ads_campaign_monthly), voor de dekking; null als onbekend. */
  campagneKosten?: number | null;
}

export interface ZoektermOordeel {
  score: AuditScore;
  comments: string;
  confidence: "high" | "medium" | "low";
  /** Het bedrag waar het om gaat en de actie, voor de top 5 bovenaan (types.ts, topActies). */
  geld?: { bedrag: number; actie: string };
}

const getal = (v: number) => new Intl.NumberFormat("nl-NL").format(Math.round(v));
const eenDecimaal = (v: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(v);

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

/**
 * Wat voor term is dit ten opzichte van zijn campagne?
 *   - eigen_merk: de merknaam van het account, of een term in een merkcampagne. Dat verkeer is van het
 *     account zelf; geen uitsluiting, en een lage conversie is een landingsvraag.
 *   - campagnewoord: een woord uit de campagnenaam dat GEEN eigen merk is: een fabrikant- of dealermerk
 *     ("bravo" bij een dealer van het merk Bravo), een productlijn of het thema. Ook geen uitsluiting (dat zet de
 *     campagne stil), maar wel een veiling waarin het account concurreert: kosten zonder conversie tellen
 *     hier als prestatie (11 december 2026: elk woord uit de campagnenaam was "eigen merk", en zo werden
 *     US$10.141 aan fabrikanttermen zonder conversie een "Goed").
 *   - overig: een generieke term; met bewijs een uitsluitingskandidaat.
 */
export type ZoektermSoort = "eigen_merk" | "campagnewoord" | "overig";

export function soortZoekterm(term: string, campagneNaam: string, merk: ReadonlySet<string>): ZoektermSoort {
  if (isMerkCampagne(campagneNaam)) return "eigen_merk";
  const termWoorden = woorden(term.replace(/\.(com|nl|be|de)\b/g, ""));
  if (termWoorden.some((w) => merk.has(w))) return "eigen_merk";
  const thema = themaWoorden(campagneNaam);
  return termWoorden.some((w) => thema.has(w)) ? "campagnewoord" : "overig";
}

/** Een merkterm of een woord uit de naam van zijn eigen campagne: geen uitsluitingskandidaat. */
export function isMerkOfKernterm(term: string, campagneNaam: string, merk: ReadonlySet<string>): boolean {
  return soortZoekterm(term, campagneNaam, merk) !== "overig";
}

export function beoordeelZoektermen(inv: ZoektermInvoer): ZoektermOordeel {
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
  let campagnewoordAandeel = 0;
  let geld: ZoektermOordeel["geld"];
  if (vanType.length === 0 || typeKosten <= 0) {
    delen.push(`Geen ${typeLabel}-zoektermen met kosten in ${inv.vensterKort}.`);
  } else {
    const soort = (t: ZoektermRij) => soortZoekterm(t.search_term, t.campaign_name, merk);
    const nul = vanType.filter((t) => (Number(t.conversions) || 0) === 0 && (Number(t.cost) || 0) > 0);
    const boven = nul.filter(metBewijs);
    const kandidaten = boven.filter((t) => soort(t) === "overig").sort((a, b) => b.cost - a.cost);
    const kandKosten = kandidaten.reduce((s, t) => s + t.cost, 0);
    aandeel = kandKosten / typeKosten;
    // De drempel als bedrag: bij nul conversies is er bewijs vanaf kosten van -ln(maxKans) x de CPA (~3x).
    const drempel = cpa != null ? cpa * -Math.log(DREMPELS.bewijsMaxKans) : null;
    // Alleen generieke termen kunnen een uitsluitingskandidaat worden; de drempel gaat dus over die.
    const duurste = nul.filter((t) => soort(t) === "overig").sort((a, b) => b.cost - a.cost)[0];
    const drempelTekst = drempel != null
      ? `drempel ${inv.geld(drempel)}: ${BEWIJS_FACTOR_NUL}x de CPA van het type (${inv.geld(cpa!)})`
      : "geen drempel: het type heeft geen conversies, dus geen CPA";
    delen.push(
      `Zoektermen ${inv.vensterKort} (${typeLabel}, ${getal(vanType.length)} termen, ${inv.geld(typeKosten)} kosten): ` +
      `${kandidaten.length} term(en) zonder geregistreerde conversie met bewijs (${drempelTekst}), ` +
      `samen ${inv.geld(kandKosten)} (${Math.round(aandeel * 100)}% van de ${typeLabel}-kosten).` +
      (kandidaten.length > 0 ? ` Grootste: ${kandidaten.slice(0, 3).map((t) => `"${t.search_term}" (${inv.geld(t.cost)})`).join(", ")}.` : ""),
    );
    if (drempel != null && duurste && duurste.cost < drempel) {
      delen.push(`Geen enkele generieke term zonder conversie haalt de drempel (de duurste kost ${inv.geld(duurste.cost)}): met dit volume is per term niets te bewijzen.`);
    }
    // De dekking: welk deel van de campagnekosten staat in het zoektermrapport? De rest valt onder de
    // privacydrempel van Google en is per term niet te beoordelen.
    if (inv.campagneKosten != null && inv.campagneKosten > 0) {
      const dekking = Math.min(1, typeKosten / inv.campagneKosten);
      delen.push(`Het zoektermrapport dekt ${Math.round(dekking * 100)}% van de ${typeLabel}-kosten in ${inv.vensterKort} (${inv.geld(typeKosten)} van ${inv.geld(inv.campagneKosten)}); de rest is per term niet zichtbaar.`);
    }

    const eigenMerk = nul.filter((t) => soort(t) === "eigen_merk");
    const eigenMerkKosten = eigenMerk.reduce((s, t) => s + t.cost, 0);
    const campagnewoord = vanType.filter((t) => soort(t) === "campagnewoord");
    const cwNul = campagnewoord.filter((t) => (Number(t.conversions) || 0) === 0 && (Number(t.cost) || 0) > 0);
    const cwNulKosten = cwNul.reduce((s, t) => s + t.cost, 0);
    const cwKosten = campagnewoord.reduce((s, t) => s + t.cost, 0);
    const cwConv = campagnewoord.reduce((s, t) => s + (Number(t.conversions) || 0), 0);
    const cwWaarde = campagnewoord.reduce((s, t) => s + (Number(t.conversions_value) || 0), 0);
    // De groep als geheel tegen de CPA van het type (review 11 december, I2): met 20 conversies op 512 termen heeft
    // bijna elke term er nul, dat is een staart en geen bewijs. Pas als de hele groep aantoonbaar slechter converteert
    // (bewijsZonderOpbrengst op de groepskosten en -conversies, en CPA boven DREMPELS.verliesCpaFactor x die van het
    // type) telt hij als prestatieprobleem; het bedrag is dan de kosten boven de CPA van het type.
    const cwCpa = safeDiv(cwKosten, cwConv);
    const cwBewijs = cpa != null && cwKosten > 0
      && (cwConv === 0 || (cwCpa != null && cwCpa > cpa * DREMPELS.verliesCpaFactor))
      && bewijsZonderOpbrengst({ kosten: cwKosten, conversies: cwConv, referentieCpa: cpa }, DREMPELS.bewijsMaxKans).oordeel === "bewijs";
    const cwBoven = cwBewijs && cpa != null ? Math.max(0, cwKosten - cwConv * cpa) : 0;
    campagnewoordAandeel = cwBewijs ? cwBoven / typeKosten : 0;
    const nietGeteld: string[] = [];
    if (eigenMerk.length > 0 && Math.round(eigenMerkKosten) >= 1) nietGeteld.push(`${eigenMerk.length} eigen-merkterm(en) zonder conversie (${inv.geld(eigenMerkKosten)}; dat is een landingsvraag, geen uitsluiting)`);
    const onder = nul.filter((t) => !metBewijs(t) && soort(t) === "overig").sort((a, b) => b.cost - a.cost);
    if (onder.length > 0) nietGeteld.push(`${getal(onder.length)} term(en) onder de drempel van het bewijs, te volgen (grootste: ${onder.slice(0, 3).map((t) => `"${t.search_term}" (${inv.geld(t.cost)})`).join(", ")})`);
    if (nietGeteld.length > 0) delen.push(`Niet meegeteld: ${nietGeteld.join(" en ")}.`);
    if (campagnewoord.length > 0 && cwKosten > 0) {
      const groep = `${getal(campagnewoord.length)} termen, ${inv.geld(cwKosten)} kosten, ${eenDecimaal(cwConv)} conversies${cwWaarde > 0 ? `, ${inv.geld(cwWaarde)} waarde` : ""}, CPA ${cwCpa != null ? inv.geld(cwCpa) : "geen (0 conversies)"} tegen ${cpa != null ? inv.geld(cpa) : "geen CPA"} voor het type`;
      const oordeel = cwBewijs
        ? `De groep als geheel converteert aantoonbaar slechter: ${inv.geld(cwBoven)} kosten boven de CPA van het type (${Math.round(campagnewoordAandeel * 100)}% van de ${typeLabel}-kosten). In die veiling concurreert het account; uitsluiten zet de campagne stil, dus dit is een bod-, prijs- of landingsvraag.`
        : `De groep als geheel converteert niet aantoonbaar slechter dan het type${cwNul.length > 0 ? `; dat ${getal(cwNul.length)} termen afzonderlijk geen conversie hebben (${inv.geld(cwNulKosten)}), is bij dit volume een staart, geen bewijs` : ""}.`;
      delen.push(`Termen met een fabrikant-, product- of themawoord uit de campagnenaam (geen eigen merk): ${groep}. ${oordeel}`);
    }
    // De generieke groep samengevat, naast de fabrikanttermen.
    const generiek = vanType.filter((t) => soort(t) === "overig");
    const gKosten = generiek.reduce((s, t) => s + t.cost, 0);
    if (generiek.length > 0 && gKosten > 0) {
      const gConv = generiek.reduce((s, t) => s + (Number(t.conversions) || 0), 0);
      const gWaarde = generiek.reduce((s, t) => s + (Number(t.conversions_value) || 0), 0);
      const gCpa = safeDiv(gKosten, gConv);
      delen.push(`Generieke termen: ${getal(generiek.length)} termen, ${inv.geld(gKosten)} kosten, ${eenDecimaal(gConv)} conversies${gWaarde > 0 ? `, ${inv.geld(gWaarde)} waarde` : ""}${gCpa != null ? `, CPA ${inv.geld(gCpa)}` : ""}.`);
    }
    if (kandKosten > 0) geld = { bedrag: kandKosten, actie: `${kandidaten.length} ${typeLabel}-zoekterm(en) zonder conversie uitsluiten (${inv.geld(kandKosten)} kosten zonder conversie in ${inv.vensterKort})` };
    else if (cwBoven > 0 && campagnewoordAandeel * 100 > SEARCH_WASTE_PCT_MEDIOCRE) geld = { bedrag: cwBoven, actie: `Bod en landingspagina herzien voor ${typeLabel}-termen met een fabrikant- of themawoord (${inv.geld(cwBoven)} kosten boven de CPA van het type in ${inv.vensterKort})` };
  }
  if (!inv.rijp) {
    delen.push(`Let op: het venster eindigde ${inv.dagenSindsEinde ?? "?"} dag(en) geleden, binnen de conversievertraging van ${inv.vertragingDagen} dagen; late conversies kunnen nog binnenkomen.`);
  }
  const comments = delen.join(" ");

  // ── Oordeel ──
  const metGeld = geld ? { geld } : {};
  if (totaal === 0) return { score: "Onvoldoende", comments, confidence: "high", ...metGeld };
  const pct = aandeel == null ? 0 : aandeel * 100;
  // Binnen de conversievertraging is een hoog aandeel nog geen Onvoldoende.
  if (pct > SEARCH_WASTE_PCT_POOR && inv.rijp) return { score: "Onvoldoende", comments, confidence: "high", ...metGeld };
  // Veel geld op fabrikant- of thematermen zonder conversie is geen "Goed", ook al is er niets uit te sluiten.
  if (pct > SEARCH_WASTE_PCT_MEDIOCRE || pct > SEARCH_WASTE_PCT_POOR || zonder.length > 0 || lijsten === 0 || campagnewoordAandeel * 100 > SEARCH_WASTE_PCT_MEDIOCRE) {
    return { score: "Voldoende", comments, confidence: inv.rijp ? "high" : "medium", ...metGeld };
  }
  return { score: "Goed", comments, confidence: aandeel == null ? "medium" : "high", ...metGeld };
}
