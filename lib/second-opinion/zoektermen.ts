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

import { eenBewerking, enkelvoud } from "./kansen";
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
  /**
   * Regels per niveau in de actieve Search- en Shopping-campagnes: shared_set (KOPPELINGEN: een lijst aan drie campagnes
   * telt drie keer), campaign, ad_group.
   */
  perNiveau: Record<string, number>;
  /** Regels per campagne (alle niveaus), voor de actieve campagnes van Search en Shopping. */
  perCampagne: Record<string, number>;
  /** Over hoeveel actieve campagnes geteld is; ontbreekt bij een oudere aanroeper. */
  campagnes?: number;
  /** Unieke losse uitsluitingen (tekst en matchtype, campagne en advertentiegroep samen); null of ontbrekend: onbekend. */
  uniekLos?: number | null;
  /** Unieke termen in de lijsten (per lijst); null of ontbrekend: onbekend. */
  uniekInLijsten?: number | null;
  /** Aantal gedeelde lijsten aan de actieve campagnes; null of ontbrekend: onbekend. */
  lijsten?: number | null;
}

/**
 * De uitsluitingen in gewone taal, met de eenheid erbij: unieke termen waar die bekend zijn, en koppelingen van lijst
 * maal campagne los genoemd (review 12 december 2026: de getelde "via uitsluitingslijsten" waren koppelingen, ruim
 * vijf keer het aantal unieke lijstwoorden). Puur.
 */
export function uitsluitingenTekst(u: Uitsluitingen): string {
  const lijsten = u.perNiveau.shared_set ?? 0;
  const los = (u.perNiveau.campaign ?? 0) + (u.perNiveau.ad_group ?? 0);
  const waar = u.campagnes != null ? ` in de ${getal(u.campagnes)} actieve Search- en Shopping-campagne(s)` : "";
  const delen: string[] = [];
  if (lijsten > 0) {
    delen.push(u.uniekInLijsten != null
      ? `${getal(u.uniekInLijsten)} unieke termen in ${u.lijsten != null ? `${getal(u.lijsten)} ` : ""}uitsluitingslijst(en) (${getal(lijsten)} koppelingen van lijst maal campagne)`
      : `${getal(lijsten)} koppelingen van uitsluitingslijsten aan campagnes (een lijst aan drie campagnes telt drie keer; unieke termen niet geteld)`);
  }
  if (los > 0) {
    const regels = `${getal(u.perNiveau.campaign ?? 0)} op campagne- en ${getal(u.perNiveau.ad_group ?? 0)} op advertentiegroepniveau`;
    delen.push(u.uniekLos != null ? `${getal(u.uniekLos)} unieke losse uitsluitingen (${regels})` : `losse uitsluitingen: ${regels} (regels, niet uniek geteld)`);
  }
  return `Uitsluitingen${waar}: ${delen.join("; ")}`;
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
  /**
   * De campagnes van dit type met kosten in het venster die nu niet meer aan staan. Hun zoektermen en hun kosten tellen
   * allebei mee (teller en noemer uit dezelfde set; jury 17 december 2026, derde ronde: ze stonden wel in de noemer en niet
   * in de teller); de tekst noemt ze, zodat de set zichtbaar is.
   */
  nietMeerAan?: readonly string[];
  /**
   * De CPA van het campagnetype in het venster uit de campagnecijfers (ads_campaign_monthly). Zonder valt de toets terug op
   * de CPA binnen het zoektermrapport, en zegt hij dat. Hier stond altijd die laatste, "de CPA van het type" genoemd, en
   * zo stonden er in één rapport twee verschillende CPA's van Shopping, en voor Search een die ver boven die van de
   * campagnes lag (review 12 december 2026).
   */
  cpaType?: number | null;
  /**
   * De merken uit de eigen feed (ads_shopping_products.brand, in kleine letters, zonder spaties). Een term met zo'n merk,
   * of met een spelvariant ervan (één letter verschil, merk vanaf vijf tekens), is een merk uit het eigen assortiment en
   * geen generieke term (jury 18 december 2026: een feedmerk en een tikfout van een feedmerk telden als uitsluitingskandidaat).
   */
  feedMerken?: ReadonlySet<string>;
  /**
   * De productsoortwoorden uit de eigen feed (kansen.ts, feedMerken().categorie). Een woord dat zelf een productsoort is,
   * telt nooit als feedmerk of als tikfout ervan (review 18 december 2026: "bank" verschilt één letter van een verzonnen
   * feedmerk "brank", en zo werd elke bankterm een merkterm).
   */
  feedCategorie?: ReadonlySet<string>;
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

export function soortZoekterm(term: string, campagneNaam: string, merk: ReadonlySet<string>, feedMerken: ReadonlySet<string> = new Set(), feedCategorie: ReadonlySet<string> = new Set()): ZoektermSoort {
  if (isMerkCampagne(campagneNaam)) return "eigen_merk";
  const termWoorden = woorden(term.replace(/\.(com|nl|be|de)\b/g, ""));
  if (termWoorden.some((w) => merk.has(w))) return "eigen_merk";
  const thema = themaWoorden(campagneNaam);
  if (termWoorden.some((w) => thema.has(w))) return "campagnewoord";
  return isFeedMerkTerm(termWoorden, feedMerken, feedCategorie) ? "campagnewoord" : "overig";
}

/** Een feedmerk vanaf deze lengte telt ook met één letter verschil (een tikfout als "zettor" voor "zettora"). */
const FEEDMERK_VARIANT_MIN_LENGTE = 5;

/**
 * Noemt de term een merk uit de eigen feed? Het merk als heel woord, als twee woorden samen ("zet tora" voor "zettora"), of
 * als spelvariant van een merk van minstens FEEDMERK_VARIANT_MIN_LENGTE tekens (één letter erbij, eraf of anders, of twee
 * buren verwisseld), alleen bij woorden van minstens vier tekens. Een woord dat zelf een productsoort uit de eigen titels is
 * (`categorie`), telt op geen van die manieren (review 18 december 2026: een generiek productwoord verschilde één letter van
 * een feedmerk, en zo was geen enkele term met dat woord nog een uitsluitingskandidaat). Puur.
 */
export function isFeedMerkTerm(termWoorden: readonly string[], feedMerken: ReadonlySet<string>, categorie: ReadonlySet<string> = new Set()): boolean {
  if (feedMerken.size === 0) return false;
  const soort = (w: string) => categorie.has(enkelvoud(w));
  for (let i = 0; i < termWoorden.length; i++) {
    const w = termWoorden[i];
    // Twee woorden samen die precies een merk van meer woorden vormen ("leder italia"), ook als het eerste woord een productsoort is.
    const volgende = termWoorden[i + 1];
    if (volgende != null && feedMerken.has(w + volgende)) return true;
    if (soort(w)) continue;
    if (feedMerken.has(w)) return true;
    if (w.length < 4) continue;
    for (const m of feedMerken) if (m.length >= FEEDMERK_VARIANT_MIN_LENGTE && eenBewerking(w, m)) return true;
  }
  return false;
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
    delen.push(`Geen uitsluitingszoekwoorden in de actieve campagnes: niet op lijsten, niet op campagne- en niet op advertentiegroepniveau.`);
  } else {
    const dekking = zonder.length === 0
      ? `alle ${inv.actieveCampagnes.length} actieve ${typeLabel}-campagnes hebben uitsluitingen`
      : `${zonder.length} van ${inv.actieveCampagnes.length} actieve ${typeLabel}-campagnes zonder enige uitsluiting (${zonder.slice(0, 3).join(", ")}${zonder.length > 3 ? ", ..." : ""})`;
    delen.push(`${uitsluitingenTekst(inv.uitsluitingen)}; ${dekking}.`);
  }

  // ── De zoektermen van dit campagnetype ──
  const vanType = inv.zoektermen.filter((t) => inv.typeVanCampagne.get(t.campaign_name) === inv.type);
  const typeKosten = vanType.reduce((s, t) => s + (Number(t.cost) || 0), 0);
  const typeConv = vanType.reduce((s, t) => s + (Number(t.conversions) || 0), 0);
  const cpaRapport = safeDiv(typeKosten, typeConv);
  const cpaUitCampagnes = inv.cpaType != null && inv.cpaType > 0;
  // De lat per term: de CPA van het type uit de campagnecijfers (alle conversies van het type, ook die buiten het
  // zoektermrapport). De groep fabrikanttermen wordt BINNEN het rapport vergeleken (zelfde populatie), en dat staat erbij.
  const cpa = cpaUitCampagnes ? inv.cpaType! : cpaRapport;
  const cpaNaam = cpaUitCampagnes ? "de CPA van het type" : "de CPA binnen het zoektermrapport";
  const cpaHerkomst = cpaUitCampagnes ? ` uit de campagnecijfers van ${inv.vensterKort}` : "";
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
    const soort = (t: ZoektermRij) => soortZoekterm(t.search_term, t.campaign_name, merk, inv.feedMerken, inv.feedCategorie);
    const nul = vanType.filter((t) => (Number(t.conversions) || 0) === 0 && (Number(t.cost) || 0) > 0);
    const boven = nul.filter(metBewijs);
    // Uitsluiten, het bedrag, het aandeel en het oordeel alleen over de campagnes die nu aan staan (review 17 december
    // 2026: de termen van een gepauzeerde campagne kwamen met de dekking ook in het uitsluitingsadvies; een uitsluiting op
    // een campagne die uit staat, bespaart niets). De dekking blijft over alle campagnes met kosten in het venster.
    const weg = new Set(inv.nietMeerAan ?? []);
    const nuAan = (t: ZoektermRij) => !weg.has(t.campaign_name);
    const kandidaten = boven.filter((t) => soort(t) === "overig" && nuAan(t)).sort((a, b) => b.cost - a.cost);
    const kandKosten = kandidaten.reduce((s, t) => s + t.cost, 0);
    const aanKosten = weg.size > 0 ? vanType.filter(nuAan).reduce((s, t) => s + (Number(t.cost) || 0), 0) : typeKosten;
    aandeel = aanKosten > 0 ? kandKosten / aanKosten : 0;
    const wegKandidaten = boven.filter((t) => soort(t) === "overig" && !nuAan(t));
    // De drempel als bedrag: bij nul conversies is er bewijs vanaf kosten van -ln(maxKans) x de CPA (~3x).
    const drempel = cpa != null ? cpa * -Math.log(DREMPELS.bewijsMaxKans) : null;
    // Alleen generieke termen kunnen een uitsluitingskandidaat worden; de drempel gaat dus over die.
    const duurste = nul.filter((t) => soort(t) === "overig").sort((a, b) => b.cost - a.cost)[0];
    const drempelTekst = drempel != null
      ? `drempel ${inv.geld(drempel)}: ${BEWIJS_FACTOR_NUL}x ${cpaNaam} (${inv.geld(cpa!)})${cpaHerkomst}`
      : "geen drempel: het type heeft geen conversies, dus geen CPA";
    delen.push(
      `Zoektermen ${inv.vensterKort} (${typeLabel}, ${getal(vanType.length)} termen, ${inv.geld(typeKosten)} kosten): ` +
      `${kandidaten.length} term(en) zonder geregistreerde conversie met bewijs (${drempelTekst}), ` +
      `samen ${inv.geld(kandKosten)} (${Math.round(aandeel * 100)}% van de ${typeLabel}-kosten${weg.size > 0 ? " van de campagnes die nu aan staan" : ""}).` +
      (kandidaten.length > 0 ? ` Grootste: ${kandidaten.slice(0, 3).map((t) => `"${t.search_term}" (${inv.geld(t.cost)})`).join(", ")}.` : ""),
    );
    if (wegKandidaten.length > 0) {
      delen.push(`Daarnaast ${wegKandidaten.length} term(en) met bewijs in campagnes die nu niet meer aan staan (${inv.geld(wegKandidaten.reduce((s, t) => s + t.cost, 0))}): geen uitsluiting nodig zolang die uit staan; neem ze mee als de campagne weer aan gaat.`);
    }
    if (drempel != null && duurste && duurste.cost < drempel) {
      delen.push(`Geen enkele generieke term zonder conversie haalt de drempel (de duurste kost ${inv.geld(duurste.cost)}): met dit volume is per term niets te bewijzen.`);
    }
    // De dekking: welk deel van de campagnekosten staat in het zoektermrapport? De rest valt onder de
    // privacydrempel van Google en is per term niet te beoordelen.
    if (inv.campagneKosten != null && inv.campagneKosten > 0) {
      const dekking = Math.min(1, typeKosten / inv.campagneKosten);
      const weg = inv.nietMeerAan ?? [];
      const set = weg.length > 0 ? `, over alle ${typeLabel}-campagnes met kosten in ${inv.vensterKort}, ook ${weg.length === 1 ? "de campagne die nu niet meer aan staat" : `de ${weg.length} die nu niet meer aan staan`} (${weg.slice(0, 3).join(", ")}${weg.length > 3 ? ", ..." : ""})` : "";
      delen.push(`Het zoektermrapport dekt ${Math.round(dekking * 100)}% van de ${typeLabel}-kosten in ${inv.vensterKort} (${inv.geld(typeKosten)} van ${inv.geld(inv.campagneKosten)}${set}); de rest is per term niet zichtbaar.`);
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
    const cwBewijs = cpaRapport != null && cwKosten > 0
      && (cwConv === 0 || (cwCpa != null && cwCpa > cpaRapport * DREMPELS.verliesCpaFactor))
      && bewijsZonderOpbrengst({ kosten: cwKosten, conversies: cwConv, referentieCpa: cpaRapport }, DREMPELS.bewijsMaxKans).oordeel === "bewijs";
    const cwBoven = cwBewijs && cpaRapport != null ? Math.max(0, cwKosten - cwConv * cpaRapport) : 0;
    campagnewoordAandeel = cwBewijs ? cwBoven / typeKosten : 0;
    const nietGeteld: string[] = [];
    if (eigenMerk.length > 0 && Math.round(eigenMerkKosten) >= 1) nietGeteld.push(`${eigenMerk.length} eigen-merkterm(en) zonder conversie (${inv.geld(eigenMerkKosten)}; dat is een landingsvraag, geen uitsluiting)`);
    const onder = nul.filter((t) => !metBewijs(t) && soort(t) === "overig" && nuAan(t)).sort((a, b) => b.cost - a.cost);
    if (onder.length > 0) nietGeteld.push(`${getal(onder.length)} term(en) onder de drempel van het bewijs, te volgen (grootste: ${onder.slice(0, 3).map((t) => `"${t.search_term}" (${inv.geld(t.cost)})`).join(", ")})`);
    if (nietGeteld.length > 0) delen.push(`Niet meegeteld: ${nietGeteld.join(" en ")}.`);
    if (campagnewoord.length > 0 && cwKosten > 0) {
      const groep = `${getal(campagnewoord.length)} termen, ${inv.geld(cwKosten)} kosten, ${eenDecimaal(cwConv)} conversies${cwWaarde > 0 ? `, ${inv.geld(cwWaarde)} waarde` : ""}, CPA ${cwCpa != null ? inv.geld(cwCpa) : "geen (0 conversies)"} tegen ${cpaRapport != null ? `${inv.geld(cpaRapport)} voor het type binnen het zoektermrapport` : "geen CPA binnen het zoektermrapport"}`;
      const oordeel = cwBewijs
        ? `De groep als geheel converteert aantoonbaar slechter: ${inv.geld(cwBoven)} kosten boven de CPA van het type binnen het zoektermrapport (${Math.round(campagnewoordAandeel * 100)}% van de ${typeLabel}-kosten). In die veiling concurreert het account; uitsluiten zet de campagne stil, dus dit is een bod-, prijs- of landingsvraag.`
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
