// De DIAGNOSEPOORT van de maandanalyse (blok B2): een diagnose die geen detector bevestigt, komt niet
// door. De cijferpoort (cijferpoort.ts) toetst getallen; deze poort toetst de beweringen ZONDER getal
// die de run van 8 december droegen (review R6):
//
//   breuk_zonder_detector       "acuut", "breuk(lijn)", "ingestort", "crash" (alle BREUKWOORDEN) terwijl
//                               de breukdetector (diagnose.ts, A-02) geen breuk bevestigt. 8 december:
//                               "is het account acuut verlieslatend" bij een novembermaand op plaats 5
//                               van 12 (#1, #2). Twee uitzonderingen, elk met een detector die het draagt
//                               (review B2): een zin over het AANBOD of over een campagne van een rode
//                               aanboddiagnose (S-02, "de instorting van het Shopping-aanbod", #36, #74),
//                               en een meetbreuk als vraag of vermoeden bij een rode meting (A-01).
//   markt_zonder_typeontleding  "krimpende (zoek)markt", "de markt kromp" terwijl de mixdetector (G-02)
//                               de verandering bij één campagnetype legt, of de aanboddetector (S-02)
//                               een krimp in Shopping ziet die IS en budget niet verklaren (#0, #83).
//   leerfase_claim              "de leerfase duurt 2 tot 4 weken" (A-09: de status Learning duurt volgens Google
//                               "never more than 7 days", https://support.google.com/google-ads/answer/6263057;
//                               specialist 8d noemt geen duur). Een budgetwijziging KAN wel een leerfase geven
//                               (specialist 8d): "terug in de leerfase" is daarom geen weg-regel meer maar een
//                               herstelregel (leerfase_onbevestigd hieronder).
//   showroom_zonder_feit        C12 (gouden standaard F1): een showroom, fysieke winkel of winkelbezoek als
//                               feit terwijl de klant er geen bevestigde (verbod geen_showroom_aannemen).
//                               De expertregel L-06 nam bij de klant van de gouden standaard een showroom
//                               aan; de specialist zag er geen. Als vraag of voorwaarde ("als er een
//                               showroom is", "verkoopt u ook in een winkel?") blijft de zin staan.
//   bijzaak_als_hoofddiagnose   C14 (R20): een bijzaak (optimalisatiescore, kwaliteitsscore, custom labels,
//                               ongebruikte producten, de uitsluitingen) als hoofdprobleem of belangrijkste
//                               oorzaak. "Hecht ik niet veel waarde aan" (de specialist, v14): ze horen in
//                               het oordeel per onderdeel, niet bovenaan.
//   kannibalisatiebedrag        C13 (B-05: "Niet: kannibalisatie kost X"): een bedrag of percentage aan
//                               kannibalisatie tussen campagnes, als de overlapdetector draaide. Overlap is
//                               een observatie met een vraag; wat het kost, laat de data niet zien.
//   feedconclusie_zonder_productdata
//                               C5 (S-01, T06): "herstel de Merchant Center-koppeling", "de koppeling
//                               ontbreekt", "er is geen feed" terwijl het productniveau niet is opgehaald
//                               (verbod geen_feedconclusie_zonder_productdata). Het gat zat in onze sync;
//                               8 december werd het de klant aangerekend. Als vraag of vermoeden blijft hij.
//   handmatig_verouderd         C6b (A-06, T04): "handmatige CPC is verouderd" als het account te weinig
//                               conversies per campagne heeft voor slim bieden (verbod geen_handmatig_verouderd).
//   conversieoordeel_bij_kapotte_telling
//                               Eigenaar, vraag 1 (10 dec 2026): is de TELLING kapot (licht T rood), dan geen enkel
//                               oordeel over conversies, CPA of ROAS ("de CPA steeg", "de conversies daalden"), ook geen
//                               lof ("converteerde zeer efficiënt op een CPA van ...", jury 17 december 2026). Een vraag,
//                               een vermoeden of een zin over de meting zelf blijft staan.
//   roas_per_maand              Vraag 1: is de WAARDE kapot en de telling niet, dan mag een ROAS-oordeel alleen als richting
//                               over minstens drie maanden. Zonder som over drie maanden op het blad valt de zin weg; met
//                               zo'n som wordt hij hersteld (zie hieronder).
//   cpa_te_hoog_binnen_band     C7 (aanvulling 8b): "de CPA is te hoog" terwijl de kosten per order binnen of onder
//                               de afgeleide CPA-bandbreedte liggen (verbod geen_cpa_te_hoog_binnen_band). De band
//                               is geen doel, maar binnen de band is "te hoog" nooit waar. Een vraag blijft staan.
//
// Vier regels HERSTELLEN in plaats van weg te halen (de zin blijft, met een aanpassing):
//   leerfase_onbevestigd        specialist 8d: "terug in de leerfase" blijft staan als de biedstatus van die campagne een
//                               leerfase meet (LEARNING_*, migratie 135); anders wordt het "mogelijk terug in de
//                               leerfase": een budgetwijziging kan een leerfase geven, maar gemeten is het niet.
//   woordkeus                   C12 (F9): "ombouw", "herbouw" of "herstructurering" over eigen wijzigingen
//                               met een datum of "recent" wordt "wijziging"; de specialist noemde de
//                               wijzigingen van 1 december "geen grote herbouw".
//   roas_per_maand              Vraag 1: een ROAS-oordeel over één maand bij een kapotte waarde en een goede telling krijgt
//                               de som over drie of meer maanden erachter, met "alleen als richting".
//   lens_breder_dan_maand       C8 (R6, V-04): een prestatieoordeel (te duur, slecht, verlieslatend, ...)
//                               over CPA, ROAS of conversies zonder een periode langer dan een maand
//                               ("op 1 maand kan het vertekenen"). De code zet de som over de langste
//                               periode van het blad erachter (of jaar op jaar), en anders de kanttekening
//                               dat het oordeel op één maand rust. Maand op maand mag blijven staan.
//   cpa_naast_orderwaarde       C7 (R7, v2: "een CPA van 300 is acceptabel bij een AOV van 5k"; 8b): een oordeel
//                               "te hoog", "te duur" over de CPA zonder de orderwaarde erbij, als de
//                               orderwaardedetector een AOV heeft. De code zet de gemiddelde productprijs en de
//                               afgeleide band erachter, en bij leads in de kolom dat het per order te lezen is.
//
// Per ZIN, zoals de cijferpoort: de zin valt weg, de rest blijft. Een ontkende claim ("geen acute
// breuk", "niet de markt") telt niet. Geen modelaanroep.
//
// Daarnaast: welke verliesposten (diagnose "verlies", foutenlijst #40) de stappen nergens noemen. Dat
// keurt niets af; het format zet ze dan zelf bovenaan, zodat ze niet stil verdwijnen.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__diagnosepoort_test.ts.

import { breukClaims, isOntkend, MEETBREUK } from "@/lib/analysis/maandreeks";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { splitsZinnen } from "./cijferpoort";
import { breukBevestigd, marktBevestigd } from "./diagnose";
import type { Diagnose } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import { periodeLabel, renderFeit } from "./feit-render";
import { METRIEK_LABEL, type BladFeit, type FeitenBlad } from "./feitenblad";
import { BASIS_AOV_OMZET, BASIS_AOV_PRODUCTPRIJS, BASIS_CPA_BAND_BOVEN, BASIS_CPA_BAND_BOVEN_TERUGVAL, BASIS_CPA_BAND_ONDER, BASIS_CPA_BAND_ONDER_TERUGVAL, BASIS_MARGE_KLANT } from "./diagnose-feiten";
import type { Metriek } from "@/lib/eval/cijfercontrole";

export type DiagnosePoortRegel = "breuk_zonder_detector" | "markt_zonder_typeontleding" | "leerfase_claim" | "showroom_zonder_feit" | "bijzaak_als_hoofddiagnose" | "kannibalisatiebedrag"
  | "feedconclusie_zonder_productdata" | "handmatig_verouderd" | "cpa_te_hoog_binnen_band" | "conversieoordeel_bij_kapotte_telling" | "roas_per_maand"
  | "roas_kwalificatie_bij_rode_meting";
export type DiagnoseHerstelRegel = "woordkeus" | "lens_breder_dan_maand" | "cpa_naast_orderwaarde" | "leerfase_onbevestigd" | "roas_per_maand";

export interface DiagnosePoortRapport {
  stap: number;
  weg: Array<{ regel: DiagnosePoortRegel; zin: string }>;
  /** Zinnen die bleven, met een aanpassing (C8, C12). */
  hersteld?: Array<{ regel: DiagnoseHerstelRegel; zin: string; naar: string }>;
}

const MARKT = /(?:krimpende|dalende|slinkende|teruglopende)\s+(?:zoek)?markt|(?:zoek)?markt\s+(?:kromp|krimpt|daalde|daalt|zakte|loopt\s+terug)|markt(?:krimp|daling)|minder\s+(?:zoek)?vraag\s+in\s+de\s+markt|shrinking\s+market|market\s+(?:shrank|declined)/i;
// Alleen de DUUR is een weg-regel (A-09). "Start de leerfase door een budgetwijziging" stond hier ook: specialist 8d zegt
// dat dat KAN (eigenaar, vraag 12 (10 dec 2026): "met melding dat het een leerfase kan triggeren").
const LEERFASE = /leer(?:fase|status)\s+(?:duurt|van)\s+(?:\d+|twee|drie|vier)\s+(?:tot|à|-)\s+(?:\d+|drie|vier|zes)\s+weken/i;
const TERUG_IN_LEERFASE = /\bterug\s+in\s+(?:de\s+)?leer(?:fase|status)\b/i;
const AL_VOORZICHTIG = /\b(?:mogelijk(?:erwijs)?|kan|kunnen|kon|misschien|waarschijnlijk)\b/i;

/**
 * Specialist 8d: "terug in de leerfase" als vaststelling. Blijft staan als de zin een campagne noemt waarvan de biedstatus
 * een leerfase meet; anders "mogelijk terug in de leerfase". Null: niets te herstellen (geen claim, ontkend, al voorzichtig).
 */
export function herstelLeerfase(zin: string, leerfaseGemeten: readonly string[] = []): string | null {
  const m = TERUG_IN_LEERFASE.exec(zin);
  // Alleen de woorden VLAK VOOR de claim tellen als voorzichtig ("kan terug in de leerfase", "is mogelijk terug in de
  // leerfase"); een "kan" verderop ("is terug in de leerfase, wat kan duren") maakt de claim niet voorzichtig (review
  // correctheid, punt 17). Vóór de claim: in dezelfde zinsnede (tot de laatste komma, puntkomma of dubbele punt).
  // Hetzelfde voor een vermoeden; een vraagteken maakt de hele zin een vraag.
  if (!m) return null;
  const voor = zin.slice(0, m.index);
  const ervoor = voor.slice(Math.max(voor.lastIndexOf(","), voor.lastIndexOf(";"), voor.lastIndexOf(":")) + 1);
  if (isOntkend(voor) || AL_VOORZICHTIG.test(ervoor) || VERMOEDEN.test(ervoor) || /\?/.test(zin)) return null;
  const laag = zin.toLowerCase();
  if (leerfaseGemeten.some((c) => c.length >= 3 && laag.includes(c.toLowerCase()))) return null;
  return `${zin.slice(0, m.index)}mogelijk ${zin.slice(m.index)}`;
}
// Een ontkenning kort ervoor ("geen krimpende markt", "niet de markt", "geen sprake van een breuk"):
// dezelfde regel als voor de breuktaal (isOntkend in maandreeks.ts).
function claimt(re: RegExp, zin: string): boolean {
  const m = re.exec(zin);
  return !!m && !isOntkend(zin.slice(0, m.index));
}

// Een vraag of vermoeden, geen vaststelling: "wijst op een mogelijke meetbreuk", "is er een trackingbreuk?".
const VERMOEDEN = /\?|\b(?:mogelijk(?:e|erwijs)?|vermoed\w*|wijst\s+op|wijzen\s+op|lijkt|lijken|kan\s+(?:\w+\s+){0,2}wijzen|waarschijnlijk|vragen|vraag|controleren|nagaan|nalopen|na\s+te\s+lopen|onderzoeken)\b/i;
// Een zin over het aanbod zelf (de geschikte vertoningen), niet over het account.
const AANBOD = /\baanbod\b|geschikte\s+vertoningen|veilingen\s+waarvoor/i;

// C12: een showroom of fysieke winkel als feit. Als vraag, vermoeden of voorwaarde mag het.
const SHOWROOM = /\bshowroom\w*|\bfysieke\s+winkel\w*|\bwinkelbezoek\w*|\bwinkel(?:verkopen|verkoop)\b|\bstore\s+visits?\b|\bin\s+de\s+winkel\b|\bbezoek\s+aan\s+de\s+winkel\b/i;
// "Als" is alleen een voorwaarde aan het begin van een zinsnede ("Als er een showroom is, ...") of met een
// onderwerp erachter ("als er", "als u", "als de klant"); anders is het een vergelijking of een rol: "als
// offline conversies", "net als bij andere meubelzaken" (review C-a, punt 2).
const VOORWAARDELIJK = /(?:^|[,;:(]\s*|\b(?:en|of|maar|dan)\s+)(?:als|indien)\b|\b(?:als|indien)\s+(?:er|u|jullie|je|ze|zij|de\s+klant|het\s+bedrijf|uw|de\s+showroom|die\s+er)\b|\bindien\b|\b(?:eventuele?|zo\s+ja|voor\s+zover|of\s+er)\b/i;

// C14: een bijzaak als hoofdprobleem, in dezelfde zinsnede.
const HOOFD = /\bhoofd(?:probleem|problemen|oorzaak|diagnose|punt|zaak)\b|\bgrootste\s+(?:probleem|knelpunt|oorzaak|lek)\b|\bbelangrijkste\s+(?:probleem|knelpunt|oorzaak|bevinding|verbeterpunt)\b|\bkern(?:probleem|\s+van\s+het\s+probleem)\b|\bprimaire\s+oorzaak\b|\bmain\s+(?:issue|problem)\b/i;
const BIJZAAK = /\boptimali[sz]atiescore\b|\boptimi[sz]ation\s+score\b|\bkwaliteitsscore\w*|\bquality\s*score\w*|\bQS\b|\bcustom\s+labels?\b|\baangepaste\s+labels?\b|\buitsluiting(?:en|slijst\w*)\b|\bnegatieve\s+zoekwoorden\b|\bnegative\s+keywords?\b|\bongebruikte\s+producten\b|\bproducten\s+(?:die\s+)?niet\s+in\s+(?:een\s+)?campagne\w*/i;
const ZINSNEDE = /;|,\s*(?=(?:de|het|een|maar|terwijl|en|ook|daarnaast|wel)\b)|\s(?:maar|terwijl|daarnaast)\s|\sen\s(?=(?:de|het|een)\b)/i;

/** Noemt deze zin een bijzaak als hoofdprobleem (C14)? Per zinsnede, en niet ontkend. */
export function bijzaakAlsHoofd(zin: string): boolean {
  return zin.split(ZINSNEDE).some((deel) => {
    const h = HOOFD.exec(deel);
    const b = BIJZAAK.exec(deel);
    return !!h && !!b && !isOntkend(deel.slice(0, h.index)) && !isOntkend(deel.slice(0, b.index));
  });
}

// C12 woordkeus: "ombouw" over eigen wijzigingen met een datum of "recent".
// Alleen zelfstandige naamwoorden: "de campagnes ombouwen naar Performance Max" (een werkwoord) blijft.
const OMBOUW = /\b(?:ombouw|herbouw|herstructurering(en)?)\b/gi;
const WIJZIGINGSCONTEXT = /\b\d{1,2}\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b|\b(?:recente?|onlangs|doorgevoerde?|uitgevoerde?|eigen|lopende)\b|\b(?:begin|eind|half)\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b/i;

/** "de ombouw van 1 december" wordt "de wijziging van 1 december"; null als er niets te herstellen is. */
export function herstelWoordkeus(zin: string): string | null {
  OMBOUW.lastIndex = 0;
  if (!WIJZIGINGSCONTEXT.test(zin) || !OMBOUW.test(zin)) return null;
  OMBOUW.lastIndex = 0;
  return zin.replace(OMBOUW, (woord, meervoud: string | undefined) => {
    const nieuw = meervoud ? "wijzigingen" : "wijziging";
    return woord[0] === woord[0].toUpperCase() ? nieuw[0].toUpperCase() + nieuw.slice(1) : nieuw;
  });
}

// C8: een prestatieoordeel, de metriek erbij, en een lens breder dan een maand.
const OORDEEL = /\bte\s+(?:hoog|hoge|laag|lage|duur|dure|weinig)\b|\b(?:slechte?|slechter|slechtst|zwakke?|zwakker|matige?|ondermaatse?|teleurstellende?)\b|\bpresteer\w*\s+(?:\w+\s+)?(?:goed|slecht|zwak|beter|slechter|onder|boven)\w*|\bpresteert\s+(?:\w+\s+)?(?:goed|slecht|zwak|beter|slechter)\w*|\bonderpresteer\w*|\bunderperform\w*|\boutperform\w*|\b(?:is|zijn|was|waren|blijft|blijven|bleef|draait|draaien|draaide)\s+(?:\w+\s+){0,3}(?:on)?(?:rendabel|winstgevend|verlie[sz]latend|verliesgevend)\b|\binefficiënt\w*|\b(?:veel\s+)?(?:duurder|goedkoper)\s+dan\b|\b(?:duurste|slechtste|zwakste|beste)\s+(?:campagne|presteerder|kanaal|type)\w*/i;
const LENS_METRIEK: Array<[RegExp, Metriek]> = [
  [/\bCPA\b|\bCPL\b|\bkosten\s+per\s+(?:conversie|lead|order|verkoop|aankoop)\b/i, "cpa"],
  [/\bROAS\b|\brendement\b|\brendabel\w*|\bwinstgevend\w*|\bverlie[sz]latend\w*|\bverliesgevend\w*/i, "roas"],
  [/\bconversieratio\b|\bconversiepercentage\b|\bCVR\b/i, "cvr"],
  [/\bconversies\b/i, "conversies"],
];
const LENS = /\b(?:twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|\d{1,2})\s+maanden\b|\bjaar\s+op\s+jaar\b|\bYoY\b|\bvorig\s+jaar\b|\bvorige\s+jaar\b|\b(?:90|180|365)\s+dagen\b|\bhalf\s+jaar\b|\bkwartaal\b|\bsinds\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|\d)|\bmediaan\b|\bspreiding\b|\bvan\s+de\s+12\b|\bplaats\s+\d+\s+van\s+\d+\b|\blangere?\s+periode\b|\bover\s+(?:het|een)\s+(?:hele\s+)?jaar\b|\bt\/m\b/i;
export const LENS_KANTTEKENING = "(Dit oordeel rust op één maand; over een langere periode is het niet getoetst.)";
// Bij een rode meting is ook een ROAS over twaalf maanden geen bewijs (A-01): geen getal erbij, wel de reden.
// Open vraag aan de specialist (overzicht hoofdstuk 7, vraag 2): ROAS over een lange periode als richting?
export const LENS_KANTTEKENING_METING = "(Dit oordeel rust op één maand, en de waardemeting is nu niet betrouwbaar: ook over een langere periode is de ROAS hier geen bewijs.)";
// Eigenaar, vraag 1 (10 dec 2026): bij een kapotte waarde en een goede telling mag de ROAS als RICHTING over minstens drie
// maanden; zonder blad (geen getal te vinden) de kanttekening.
export const LENS_ALLEEN_RICHTING = "(Alleen als richting: de waardemeting is niet betrouwbaar genoeg voor een oordeel over de ROAS per maand.)";
export const LENS_KANTTEKENING_RICHTING = "(De waardemeting is niet betrouwbaar genoeg voor een oordeel over de ROAS per maand; alleen over minstens drie maanden, als richting.)";
// Bij leads (verbod geen_roas_als_rendement, L-01) is de ROAS ook over twaalf maanden geen rendement.
export const LENS_KANTTEKENING_LEADS = "(Dit oordeel rust op één maand, en de kolom Conversies telt hier leads: ook over een langere periode is de ROAS geen rendement.)";

/**
 * Welke metriek een prestatieoordeel zonder bredere lens beoordeelt, of null (geen oordeel, ontkend, of
 * de lens staat er al). Een tabelregel of kop (begint met | of #) krijgt niets: een aanvulling achter
 * de laatste | breekt de tabel (review C-a, punt 4).
 */
export function oordeelZonderLens(zin: string): Metriek | null {
  if (/^\s*[|#]/.test(zin) || /\?/.test(zin) || LENS.test(zin)) return null;
  const m = OORDEEL.exec(zin);
  // "Alfa is niet verlieslatend": geen oordeel. "Zonder" telt niet ("de campagne zonder conversies is te duur").
  if (!m || isOntkend(zin.slice(0, m.index), { zonder: false }) || /\b(?:niet|geen|nooit)\b/i.test(m[0])) return null;
  return LENS_METRIEK.find(([re]) => re.test(zin))?.[1] ?? null;
}

/** De bredere lens voor een oordeel: de som over de langste periode op het blad (12 maanden eerst), anders jaar op jaar. */
export function lensVoor(blad: FeitenBlad, metriek: Metriek, naam: string): string | null {
  const niveau: BladFeit["niveau"] = naam === "account" ? "account" : "campagne";
  const focus = blad.focusMaand;
  const maanden = (p: string) => {
    const m = /^(\d{4})-(\d{2})\.\.(\d{4})-(\d{2})$/.exec(p);
    return m ? (Number(m[3]) - Number(m[1])) * 12 + Number(m[4]) - Number(m[2]) + 1 : 0;
  };
  const sommen = blad.feiten.filter((f) => f.niveau === niveau && f.naam === naam && f.metriek === metriek && f.relatie === "waarde" && f.status !== "afgekapt"
    && (!f.basis || f.basis === "som van 12 maanden") && f.periode.endsWith(`..${focus}`) && maanden(f.periode) >= DREMPELS.lensMinMaanden)
    .sort((a, b) => Number(maanden(b.periode) === 12) - Number(maanden(a.periode) === 12) || maanden(b.periode) - maanden(a.periode));
  // De entiteit staat erbij: een accountcijfer achter een zin over een campagne leest anders als het
  // cijfer van die campagne (review C-a, punt 4).
  const wie = niveau === "account" ? "account" : naam;
  if (sommen[0]) return `Over ${periodeLabel(sommen[0].periode, focus)}, ${wie}: ${METRIEK_LABEL[metriek]} ${renderFeit(sommen[0], blad, "waarde")}.`;
  const yoy = blad.feiten.find((f) => f.niveau === niveau && f.naam === naam && f.metriek === metriek && f.relatie === "yoy" && f.periode === focus && f.status !== "afgekapt");
  return yoy ? `Jaar op jaar, ${wie}: ${METRIEK_LABEL[metriek]} ${renderFeit(yoy, blad, "waarde")}.` : null;
}

// Woorden uit campagnenamen die niets over één campagne zeggen.
const GEEN_NAAMWOORD = new Set(["campagne", "campaign", "search", "shopping", "display", "video", "performance", "max", "pmax", "remarketing", "brand", "merk", "generiek", "generic", "catch", "nieuw", "test", "standard"]);
const NOEMT_CAMPAGNE = /\bcampagnes?\b|\bcampaigns?\b/i;

/**
 * Over wie gaat dit oordeel? De campagne die de zin noemt (de langste naam die erin staat), anders de
 * entiteit van de bevinding; "account" alleen als de zin geen campagne noemt. Null als de zin een
 * campagne noemt die niet op het blad te vinden is (het model schrijft "Alfa", het blad heeft
 * "Campagne Alfa [TOF]"): dan geen accountcijfer erachter, maar de kanttekening (review C-a, punt 4).
 */
export function entiteitVan(zin: string, blad: FeitenBlad, entiteit?: string | null): string | null {
  const namen = campagneNamen(blad);
  const genoemd = langsteNaamIn(zin, namen);
  if (genoemd) return genoemd;
  if (entiteit && namen.includes(entiteit)) return entiteit;
  return noemtCampagne(zin, namen) ? null : "account";
}

/** De campagnenamen van het blad. */
export const campagneNamen = (blad: FeitenBlad): string[] => [...new Set(blad.feiten.filter((f) => f.niveau === "campagne").map((f) => f.naam))];
const langsteNaamIn = (zin: string, namen: readonly string[]): string | undefined => {
  const laag = zin.toLowerCase();
  return namen.filter((n) => n.length >= 4 && laag.includes(n.toLowerCase())).sort((a, b) => b.length - a.length)[0];
};

/**
 * Noemt deze zin een campagne: een naam van het blad, een woord uit zo'n naam dat er één aanwijst ("Kappa"), of het
 * woord "campagne"? Dan gaat een oordeel in die zin niet over het account.
 */
export function noemtCampagne(zin: string, namen: readonly string[]): boolean {
  if (langsteNaamIn(zin, namen) || NOEMT_CAMPAGNE.test(zin)) return true;
  const woorden = new Set(zin.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  return namen.some((n) => n.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 4 && !GEEN_NAAMWOORD.has(w) && woorden.has(w)));
}

export interface PoortOordeel {
  breukToegestaan: boolean;
  marktToegestaan: boolean;
  /** C12: geen showroom bevestigd (verbod geen_showroom_aannemen op een diagnose). */
  showroomVerboden?: boolean;
  /** De meting is rood (A-01): een meetbreuk mag dan als vraag of vermoeden. */
  metingRood?: boolean;
  /** De meting is groen: alleen dan telt de omzet per conversie als orderwaarde (terugval zonder productprijzen, 8b). */
  metingGroen?: boolean;
  /** De campagnes van een rode aanboddiagnose (S-02): een instorting van hun aanbod mag genoemd. */
  aanbodCampagnes?: readonly string[];
  /** L-01: de ROAS is geen rendement (verbod geen_roas_als_rendement): geen ROAS-getal als lens. */
  roasGeenRendement?: boolean;
  /** C13: de overlapdetector draaide (verbod geen_kannibalisatiebedrag). */
  kannibalisatieVerboden?: boolean;
  /** C7: er is een geschatte orderwaarde (verplicht cpa_naast_orderwaarde). */
  orderwaarde?: boolean;
  /** A-03: de kolom Conversies telt ook leads (verplicht zeg_kosten_per_lead). */
  leadsInKolom?: boolean;
  /** C5: het productniveau is niet opgehaald (verbod geen_feedconclusie_zonder_productdata). */
  feedconclusieVerboden?: boolean;
  /** C6b: te weinig conversiedata voor slim bieden (verbod geen_handmatig_verouderd). */
  handmatigVerouderdVerboden?: boolean;
  /** C7/8b: de kosten per order liggen binnen de afgeleide band (verbod geen_cpa_te_hoog_binnen_band). */
  cpaBinnenBand?: boolean;
  /**
   * De campagnenamen van het blad (pasDiagnosepoortToe vult ze): de band geldt voor de CPA van het ACCOUNT, dus een
   * "te hoog" over een campagne valt niet onder cpa_te_hoog_binnen_band (review C-d, punt 5).
   */
  campagneNamen?: readonly string[];
  /** C7/8b: een doel van de klant gaat voor de afgeleide band (de orderwaardediagnose zegt het). */
  klantdoelGaatVoor?: boolean;
  /** Specialist 8d: campagnes waarvan de biedstatus een leerfase meet (LEARNING_*, migratie 135). */
  leerfaseGemeten?: readonly string[];
  /** Vraag 1: de telling is kapot (verbod geen_conversieoordeel): geen oordeel op conversies, CPA of ROAS. */
  tellingRood?: boolean;
  /** Vraag 1: de waarde is kapot, de telling niet (verbod geen_roas_per_maand): ROAS alleen als richting over 3+ maanden. */
  roasPerMaand?: boolean;
}

export function poortOordeel(diagnoses: readonly Diagnose[] | undefined): PoortOordeel {
  const lijst = diagnoses ?? [];
  return {
    breukToegestaan: breukBevestigd(lijst),
    marktToegestaan: marktBevestigd(lijst),
    metingRood: lijst.some((d) => d.detector === "meting" && d.uitkomst === "rood"),
    metingGroen: lijst.some((d) => d.detector === "meting" && d.uitkomst === "groen"),
    aanbodCampagnes: lijst.filter((d) => d.detector === "aanbod" && d.uitkomst === "rood").flatMap((d) => d.campagnes ?? []),
    showroomVerboden: lijst.some((d) => d.gevolgen.verboden.includes("geen_showroom_aannemen")),
    roasGeenRendement: lijst.some((d) => d.gevolgen.verboden.includes("geen_roas_als_rendement")),
    kannibalisatieVerboden: lijst.some((d) => d.gevolgen.verboden.includes("geen_kannibalisatiebedrag")),
    orderwaarde: lijst.some((d) => d.gevolgen.verplicht.includes("cpa_naast_orderwaarde") && d.uitkomst !== "niet_beoordeeld"),
    leadsInKolom: lijst.some((d) => d.detector === "accounttype" && d.gevolgen.verplicht.includes("zeg_kosten_per_lead")),
    feedconclusieVerboden: lijst.some((d) => d.gevolgen.verboden.includes("geen_feedconclusie_zonder_productdata")),
    handmatigVerouderdVerboden: lijst.some((d) => d.gevolgen.verboden.includes("geen_handmatig_verouderd")),
    cpaBinnenBand: lijst.some((d) => d.gevolgen.verboden.includes("geen_cpa_te_hoog_binnen_band")),
    klantdoelGaatVoor: lijst.some((d) => d.detector === "orderwaarde" && /doel van de klant gaat voor/.test(d.label)),
    leerfaseGemeten: lijst.flatMap((d) => d.leerfaseGemeten ?? []),
    tellingRood: lijst.some((d) => d.gevolgen.verboden.includes("geen_conversieoordeel")),
    roasPerMaand: lijst.some((d) => d.gevolgen.verboden.includes("geen_roas_per_maand")),
  };
}

// C5 (S-01, T06): een conclusie over de feed of de Merchant Center-koppeling, zonder productdata.
const FEEDCONCLUSIE = /\b(?:herstel\w*|repareer\w*|repareren|koppel\w*|fix\w*)\s+(?:\w+\s+){0,2}merchant[\s-]*center\w*|\bmerchant[\s-]*center[\s-]*(?:koppeling|link|verbinding)\w*\s+(?:\w+\s+){0,3}(?:ontbreekt|ontbrak|herstellen|kapot|verbroken|werkt\s+niet|is\s+weg)|\bontbrekende\s+(?:\w+\s+){0,2}merchant[\s-]*center\w*|\bgeen\s+(?:werkende\s+)?(?:product)?feed\b|\b(?:product)?feed\s+(?:ontbreekt|ontbrak|is\s+(?:leeg|kapot|weg))|\bmissing\s+(?:merchant\s+center|product\s+feed)/i;

/** Een conclusie over de feed of de koppeling (C5)? Een vraag of vermoeden telt niet. */
export function feedconclusie(zin: string): boolean {
  return FEEDCONCLUSIE.test(zin) && !VERMOEDEN.test(zin);
}

// C6b (A-06, T04): handmatig bieden als verouderd wegzetten.
const HANDMATIG_VEROUDERD = /\bhandmatige?\s+(?:CPC|biedstrategie|bieding|bieden)\s+(?:\w+\s+){0,3}(?:verouderd|achterhaald|ouderwets|niet\s+meer\s+van\s+deze\s+tijd|niet\s+meer\s+(?:nodig|gangbaar))|\b(?:verouderde|achterhaalde|ouderwetse)\s+(?:\w+\s+){0,2}handmatige?\s+(?:CPC|biedstrategie|bieding|bieden)|\bmanual\s+CPC\s+is\s+(?:outdated|obsolete)/i;

/** Zet deze zin handmatig bieden weg als verouderd (C6b)? Niet ontkend. */
export function handmatigVerouderd(zin: string): boolean {
  const m = HANDMATIG_VEROUDERD.exec(zin);
  // "is niet verouderd" ontkent; "niet meer van deze tijd" bevestigt juist.
  return !!m && !/\b(?:niet|nooit)\b(?!\s+meer)|\bgeen\b/i.test(m[0]) && !isOntkend(zin.slice(0, m.index));
}

// C13 (B-05): "kannibalisatie kost X". Een bedrag, percentage of verlies bij kannibalisatie, niet ontkend.
const KANNIBALISATIE = /\bkannibali[sz]\w*|\bcannibali[sz]\w*/i;
const KOST_OF_BEDRAG = /[€$£]\s?\d|\d[\d.,]*\s?(?:%|(?:euro|dollar|USD|EUR)\b)|\bkost(?:te|en|t)?\b|\bverlies\w*|\bverlor\w*|\bverspil\w*|\blekt?\b/i;

/** Hangt deze zin een bedrag of verlies aan kannibalisatie (C13)? Per zinsnede, en niet ontkend. */
export function kannibalisatieBedrag(zin: string): boolean {
  return zin.split(ZINSNEDE).some((deel) => {
    const k = KANNIBALISATIE.exec(deel);
    return !!k && !isOntkend(deel.slice(0, k.index)) && KOST_OF_BEDRAG.test(deel) && !VERMOEDEN.test(deel);
  });
}

// C7 (R7): een oordeel over de CPA zonder de orderwaarde.
const CPA_WOORD = /\bCPA\b|\bkosten\s+per\s+(?:conversie|order|verkoop|aankoop)\b/i;
const MET_ORDERWAARDE = /\borderwaarde\b|\bAOV\b|\bper\s+order\b|\bgemiddelde\s+order\w*/i;
export const ORDERWAARDE_KANTTEKENING_ZONDER_FEIT = "(Lees dit naast de orderwaarde: zonder orderwaarde en marge is \"te hoog\" niet te zeggen.)";

/** Is dit een oordeel ("te hoog", "te duur", "slecht") over de CPA dat de orderwaarde niet noemt? */
export function cpaOordeelZonderOrderwaarde(zin: string): boolean {
  if (/^\s*[|#]/.test(zin) || /\?/.test(zin) || MET_ORDERWAARDE.test(zin) || !CPA_WOORD.test(zin)) return false;
  const m = OORDEEL.exec(zin);
  return !!m && !isOntkend(zin.slice(0, m.index), { zonder: false }) && !/\b(?:niet|geen|nooit)\b/i.test(m[0]);
}

// C7 (8b): het oordeel "te hoog" over de CPA ZELF: "de CPA is (veel) te hoog", "de kosten per conversie liggen te
// hoog", "een te hoge CPA", "CPA te hoog". Niet "te veel budget" of "te hoge biedingen" in een zin die ook de CPA
// noemt: dat is een oorzaak, geen oordeel over de CPA (review C-d, punt 5).
const CPA_NAAM = String.raw`(?:CPA|kosten\s+per\s+(?:conversie|order|verkoop|aankoop))`;
const CPA_WW = String.raw`(?:is|zijn|ligt|liggen|lag|lagen|zit|zitten|zat|blijft|blijven|bleef|was|waren|lijkt|lijken|wordt|werd)`;
const TE_HOOG = String.raw`(?:(?:veel|echt|duidelijk|fors|nog\s+steeds|structureel)\s+)?(?:te\s+(?:hoog|duur)|onacceptabel(?:\s+hoog)?|buitensporig(?:\s+hoog)?|onhoudbaar(?:\s+hoog)?|niet\s+rendabel|onrendabel)\b`;
const CPA_TE_HOOG = new RegExp(String.raw`\b${CPA_NAAM}\b(?:\s+(?!${CPA_WW}\b)\S+){0,6}?\s+${CPA_WW}\s+(?<tussen>(?:\S+\s+){0,3}?)${TE_HOOG}|\bte\s+(?:hoge|dure)\s+${CPA_NAAM}\b|\b(?:onacceptabel|buitensporig)\s+hoge\s+${CPA_NAAM}\b|\b${CPA_NAAM}\s+(?:\S+\s+)?te\s+(?:hoog|duur)\b`, "i");

/** Noemt deze zin de CPA "te hoog" (C7, 8b)? Het oordeel over de CPA zelf, per zinsnede; niet als vraag, niet ontkend. */
export function cpaTeHoog(zin: string): boolean {
  if (/\?/.test(zin)) return false;
  return zin.split(ZINSNEDE).some((deel) => {
    const m = CPA_TE_HOOG.exec(deel);
    return !!m && !isOntkend(deel.slice(0, m.index), { zonder: false }) && !/\b(?:niet|geen|nooit)\b/i.test(m.groups?.tussen ?? "");
  });
}

/** De kanttekening met de gemiddelde productprijs en de afgeleide band van het blad (C7, 8b). */
export function orderwaardeAanvulling(blad: FeitenBlad | undefined, oordeel: PoortOordeel): string {
  const vind = (basis: string) => blad?.feiten.find((f) => f.niveau === "account" && f.basis === basis) ?? null;
  const aov = vind(BASIS_AOV_PRODUCTPRIJS) ?? (oordeel.metingGroen ? vind(BASIS_AOV_OMZET) : null);
  if (!aov || !blad) return ORDERWAARDE_KANTTEKENING_ZONDER_FEIT;
  const product = aov.basis === BASIS_AOV_PRODUCTPRIJS;
  const onder = vind(product ? BASIS_CPA_BAND_ONDER : BASIS_CPA_BAND_ONDER_TERUGVAL);
  const boven = vind(product ? BASIS_CPA_BAND_BOVEN : BASIS_CPA_BAND_BOVEN_TERUGVAL);
  const wat = aov.basis === BASIS_AOV_PRODUCTPRIJS ? "de gemiddelde productprijs" : "de omzet per conversie (terugval zonder productprijzen)";
  const band = onder && boven
    ? ` en de afgeleide CPA-bandbreedte van ${renderFeit(onder, blad, "waarde")} tot ${renderFeit(boven, blad, "waarde")} (${vind(BASIS_MARGE_KLANT) ? "met de marge van de klant" : "met een aangenomen marge"}; afgeleid, geen doel)`
    : "";
  const lees = `Lees dit naast ${wat} van ${renderFeit(aov, blad, "waarde")}${band}`;
  if (oordeel.klantdoelGaatVoor) return `(${lees}; het doel van de klant gaat voor.)`;
  return oordeel.leadsInKolom ? `(${lees}, en alleen per order: de kolom Conversies telt ook leads.)` : `(${lees}.)`;
}

// Vraag 1: een oordeel over conversies, CPA of ROAS. De metriek en een oordeel of een beweging in dezelfde zin.
const CONVERSIEMETRIEK = /\bCPA\b|\bCPL\b|\bROAS\b|\bconversies\b|\bconversieratio\b|\bconversiepercentage\b|\bconversiewaarde\b|\bkosten\s+per\s+(?:conversie|lead|order|verkoop|aankoop)\b|\brendement\b/i;
const BEWEGING = /\b(?:steeg|stegen|stijgt|stijgen|gestegen|daalde|daalden|daalt|dalen|gedaald|zakte|zakten|gezakt|verbeterde|verbeterden|verbeterd|verslechterde|verslechterden|verslechterd|halveerde|verdubbelde|groeide|groeiden|gegroeid|nam(?:en)?\s+(?:\w+\s+)?(?:toe|af)|liep(?:en)?\s+(?:\w+\s+)?(?:op|terug))\b/i;
const OVER_DE_METING = /\bmeting\b|\bmeetfix\b|\btracking\b|\btag\b|\bconversieacties?\b|\btelling\b|\bgemeten\b/i;
// Jury maandrun 17 december 2026, fout f: ook LOF is een oordeel. "Converteerde zeer efficiënt op een CPA van 91,73" ging
// door bij een rode telling (de kolom telde vrijwel alleen leads), want OORDEEL kende alleen afkeuring.
const LOF = /\b(?:efficiënt|efficient|efficiënte|kostenefficiënt\w*|goedkoop|goedkope|uitstekende?|sterke?|gunstige?|scherpe?|prima|winstgevende?|rendabele?)\b|\b(?:lage|hoge)\s+(?:CPA|CPL|kosten\s+per\s+(?:conversie|lead|order|verkoop)|ROAS)\b/i;

/** Een oordeel of beweging over conversies, CPA of ROAS (vraag 1)? Geen vraag, vermoeden, tabel of zin over de meting zelf. */
export function conversieoordeel(zin: string): boolean {
  if (/^\s*[|#]/.test(zin) || VERMOEDEN.test(zin) || OVER_DE_METING.test(zin)) return false;
  const m = CONVERSIEMETRIEK.exec(zin);
  if (!m) return false;
  const o = OORDEEL.exec(zin) ?? BEWEGING.exec(zin) ?? LOF.exec(zin);
  return !!o && !isOntkend(zin.slice(0, Math.min(m.index, o.index)), { zonder: false });
}

/** Draagt een detector dit breukwoord in deze zin, ook zonder bevestigde accountbreuk? */
function breukwoordGedragen(woord: string, zin: string, oordeel: PoortOordeel): boolean {
  if (oordeel.metingRood && MEETBREUK.test(woord) && VERMOEDEN.test(zin)) return true;
  const aanbod = oordeel.aanbodCampagnes ?? [];
  if (aanbod.length > 0 && !MEETBREUK.test(woord)) {
    const laag = zin.toLowerCase();
    if (AANBOD.test(zin) || aanbod.some((c) => laag.includes(c.toLowerCase()))) return true;
  }
  return false;
}

/**
 * Draagt de diagnosepoort ELK breukwoord in deze zin (breukwoordGedragen)? K9 in de eindkeuring (maandrapport.ts)
 * gebruikt dit, zodat wat de poort bewust doorlaat daar niet stil verdwijnt (review 17 december 2026, punt 6).
 */
export function breukZinGedragen(zin: string, oordeel: PoortOordeel): boolean {
  const woorden = breukClaims(zin);
  return woorden.length > 0 && woorden.every((w) => breukwoordGedragen(w, zin, oordeel));
}

// Jury maandrun 11 december 2026, punt 9: "Desktop levert een gezonde ROAS van 2,13x" bij een rode meting (89% van die
// waarde kwam uit één maand). Een kwalificatie van de ROAS of het rendement ("gezond", "sterk", "rendabelste") is een
// oordeel op een getal dat bij een rode meting niets bewijst; OORDEEL vangt de negatieve woorden, dit de positieve.
const ROAS_KWALIFICATIE = new RegExp(String.raw`\b(?:gezonde?|sterke?|goede?|uitstekende?|prima|solide|mooie?|winstgevende?|rendabele?)\s+(?:\w+\s+){0,2}(?:ROAS|rendement|return)\b|\b(?:ROAS|rendement)\s+(?:\S+\s+){0,5}?(?:is|was|blijft|bleef|ligt|lag)\s+(?:\w+\s+)?(?:gezond|sterk|goed|uitstekend|prima|solide)\b|\b(?:meest\s+rendabele?|rendabelste|winstgevendste|best\s+renderende?)\b`, "i");

/** Kwalificeert deze zin de ROAS of het rendement positief (punt 9)? Geen vraag, vermoeden, tabel of zin over de meting. */
export function roasKwalificatie(zin: string): boolean {
  if (/^\s*[|#]/.test(zin) || /\?/.test(zin) || VERMOEDEN.test(zin) || OVER_DE_METING.test(zin)) return false;
  const m = ROAS_KWALIFICATIE.exec(zin);
  return !!m && !isOntkend(zin.slice(0, m.index), { zonder: false });
}

/** Welke regel een zin breekt, of null. */
export function toetsZin(zin: string, oordeel: PoortOordeel): DiagnosePoortRegel | null {
  if (!oordeel.breukToegestaan && breukClaims(zin).some((w) => !breukwoordGedragen(w, zin, oordeel))) return "breuk_zonder_detector";
  if (!oordeel.marktToegestaan && claimt(MARKT, zin)) return "markt_zonder_typeontleding";
  if (claimt(LEERFASE, zin)) return "leerfase_claim";
  if (oordeel.showroomVerboden && claimt(SHOWROOM, zin) && !VERMOEDEN.test(zin) && !VOORWAARDELIJK.test(zin)) return "showroom_zonder_feit";
  if (bijzaakAlsHoofd(zin)) return "bijzaak_als_hoofddiagnose";
  if (oordeel.kannibalisatieVerboden && kannibalisatieBedrag(zin)) return "kannibalisatiebedrag";
  if (oordeel.feedconclusieVerboden && feedconclusie(zin)) return "feedconclusie_zonder_productdata";
  if (oordeel.handmatigVerouderdVerboden && handmatigVerouderd(zin)) return "handmatig_verouderd";
  if (oordeel.cpaBinnenBand && cpaTeHoog(zin) && !noemtCampagne(zin, oordeel.campagneNamen ?? [])) return "cpa_te_hoog_binnen_band";
  if (oordeel.tellingRood && conversieoordeel(zin)) return "conversieoordeel_bij_kapotte_telling";
  if ((oordeel.metingRood || oordeel.roasGeenRendement) && roasKwalificatie(zin)) return "roas_kwalificatie_bij_rode_meting";
  return null;
}

export interface HerstelOpties {
  hersteld?: NonNullable<DiagnosePoortRapport["hersteld"]>;
  /** C8: prestatieoordelen een bredere lens geven (verslag, conclusie, bevindingen; niet de acties). */
  lens?: boolean;
  blad?: FeitenBlad;
  /** De entiteit van de bevinding, als de zin zelf geen campagne noemt. */
  entiteit?: string | null;
}

/** C8: de aanvulling voor een oordeel zonder lens (het getal over een langere periode, of een kanttekening). */
export function lensAanvulling(zin: string, metriek: Metriek, oordeel: PoortOordeel, blad?: FeitenBlad, entiteit?: string | null): string | null {
  if (metriek === "roas" && oordeel.tellingRood) return LENS_KANTTEKENING_METING;
  // Bij leads is de ROAS ook over drie maanden geen rendement (L-01): dat gaat voor de richting van vraag 1.
  if (metriek === "roas" && oordeel.roasGeenRendement) return LENS_KANTTEKENING_LEADS;
  // Vraag 1: waarde kapot, telling goed: de som over minstens drie maanden, alleen als richting; zonder zo'n som: null (weg).
  if (metriek === "roas" && oordeel.roasPerMaand) {
    if (!blad) return LENS_KANTTEKENING_RICHTING;
    const wie = entiteitVan(zin, blad, entiteit);
    const lens = wie ? lensVoor(blad, "roas", wie) : null;
    return lens && !/^Jaar op jaar/.test(lens) ? `${lens} ${LENS_ALLEEN_RICHTING}` : null;
  }
  if (metriek === "roas" && oordeel.metingRood) return LENS_KANTTEKENING_METING;
  if (metriek === "roas" && oordeel.roasGeenRendement) return LENS_KANTTEKENING_LEADS;
  const wie = blad ? entiteitVan(zin, blad, entiteit) : null;
  return (blad && wie ? lensVoor(blad, metriek, wie) : null) ?? LENS_KANTTEKENING;
}

/** Een tekst zonder de zinnen die een regel breken, met de herstellingen van C8 en C12. */
export function filterTekst(tekst: string, oordeel: PoortOordeel, weg: DiagnosePoortRapport["weg"], opties: HerstelOpties = {}): string {
  if (!tekst) return tekst;
  // Per tekst één aanvulling van dezelfde soort: een alinea met vier oordelen over het account krijgt de
  // twaalf maanden één keer, niet vier keer (review C-a, punt 4).
  const aangevuld = new Set<string>();
  let uit = "";
  let vorige = 0;
  for (const [a, b] of splitsZinnen(tekst)) {
    const zin = tekst.slice(a, b);
    const regel = toetsZin(zin, oordeel);
    if (regel) {
      weg.push({ regel, zin });
      uit += tekst.slice(vorige, a);
      vorige = b;
      continue;
    }
    let nieuw = zin;
    const woord = herstelWoordkeus(nieuw);
    if (woord) {
      opties.hersteld?.push({ regel: "woordkeus", zin, naar: woord });
      nieuw = woord;
    }
    const leerfase = herstelLeerfase(nieuw, oordeel.leerfaseGemeten);
    if (leerfase) {
      opties.hersteld?.push({ regel: "leerfase_onbevestigd", zin, naar: leerfase });
      nieuw = leerfase;
    }
    const metriek = opties.lens ? oordeelZonderLens(nieuw) : null;
    if (metriek) {
      const aanvulling = lensAanvulling(nieuw, metriek, oordeel, opties.blad, opties.entiteit);
      // Vraag 1: een ROAS-oordeel over één maand zonder som over drie maanden op het blad valt weg.
      if (aanvulling === null) {
        weg.push({ regel: "roas_per_maand", zin });
        uit += tekst.slice(vorige, a);
        vorige = b;
        continue;
      }
      if (!aangevuld.has(aanvulling)) {
        aangevuld.add(aanvulling);
        opties.hersteld?.push({ regel: metriek === "roas" && oordeel.roasPerMaand && !oordeel.tellingRood ? "roas_per_maand" : "lens_breder_dan_maand", zin, naar: `${nieuw} ${aanvulling}` });
        nieuw = `${nieuw} ${aanvulling}`;
      }
    }
    // C7: een CPA-oordeel naast de geschatte orderwaarde, als die er is.
    if (opties.lens && oordeel.orderwaarde && cpaOordeelZonderOrderwaarde(zin)) {
      const aanvulling = orderwaardeAanvulling(opties.blad, oordeel);
      if (!aangevuld.has(aanvulling)) {
        aangevuld.add(aanvulling);
        opties.hersteld?.push({ regel: "cpa_naast_orderwaarde", zin, naar: `${nieuw} ${aanvulling}` });
        nieuw = `${nieuw} ${aanvulling}`;
      }
    }
    if (nieuw !== zin) {
      uit += tekst.slice(vorige, a) + nieuw;
      vorige = b;
    }
  }
  uit += tekst.slice(vorige);
  // Wat er tussen twee weggevallen zinnen overbleef: dubbele spaties en lege regels opruimen.
  return uit.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * De poort op een geparste stap: verslag, conclusie, logregels, oorzaken en acties. Met het blad krijgt
 * een prestatieoordeel zonder bredere lens de som over de langste periode erbij (C8); zonder blad alleen
 * de kanttekening.
 */
export function pasDiagnosepoortToe(stap: ParsedStepOutput, diagnoses: readonly Diagnose[] | undefined, blad?: FeitenBlad): { stap: ParsedStepOutput; rapport: DiagnosePoortRapport } {
  const oordeel: PoortOordeel = { ...poortOordeel(diagnoses), campagneNamen: blad ? campagneNamen(blad) : [] };
  const weg: DiagnosePoortRapport["weg"] = [];
  const hersteld: NonNullable<DiagnosePoortRapport["hersteld"]> = [];
  const f = (t: string) => filterTekst(t, oordeel, weg, { hersteld });
  const metLens = (t: string, entiteit?: string | null) => filterTekst(t, oordeel, weg, { hersteld, lens: true, blad, entiteit });
  const findings = (stap.findings ?? []).map((b) => (typeof b.cause === "string" && b.cause ? { ...b, cause: metLens(b.cause, b.entity_name) || null } : b));
  const actions = (stap.actions ?? []).flatMap((a) => {
    const actie = f(a.actie);
    return actie ? [{ ...a, actie, verwachte_impact: f(a.verwachte_impact ?? "") }] : [];
  });
  return {
    stap: {
      ...stap,
      narrative: metLens(stap.narrative ?? ""),
      step_conclusion: metLens(stap.step_conclusion ?? ""),
      log_entries: (stap.log_entries ?? []).map(f).filter((l) => l.trim().length > 0),
      findings,
      ...(stap.displayFindings ? { displayFindings: stap.displayFindings.map((b) => (typeof b.cause === "string" && b.cause ? { ...b, cause: metLens(b.cause, b.entity_name) || null } : b)) } : {}),
      actions,
    },
    rapport: { stap: stap.stepNumber, weg, hersteld },
  };
}

/**
 * De verliesposten (diagnose "verlies") die geen enkele stap noemt: niet in een verslag, conclusie,
 * bevinding of actie. 8 december: de twee grootste verliesposten (35% van de kosten) kwamen 0 keer voor (#40).
 */
export function onbesprokenVerliesposten(diagnoses: readonly Diagnose[] | undefined, stappen: readonly ParsedStepOutput[]): string[] {
  const tekst = stappen.map((s) => [
    s.narrative, s.step_conclusion, ...(s.log_entries ?? []),
    ...(s.findings ?? []).flatMap((b) => [b.entity_name, b.parent_campaign ?? "", b.cause ?? ""]),
    ...(s.actions ?? []).flatMap((a) => [a.actie, a.campagne ?? ""]),
  ].join("\n")).join("\n").toLowerCase();
  const namen = (diagnoses ?? []).filter((d) => d.detector === "verlies").flatMap((d) => d.campagnes ?? []);
  return [...new Set(namen)].filter((naam) => !tekst.includes(naam.toLowerCase()));
}
