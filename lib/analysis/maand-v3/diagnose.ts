// De DIAGNOSELAAG van de maandanalyse (blok B2 van de foutenlijst van 8 december; ontwerp fase 1,
// onderdeel 2). Detectoren in code stellen kandidaat-diagnoses, elk met bewijs als ids op het
// feitenblad; het model kiest daaruit en onderbouwt, en de diagnosepoort (diagnosepoort.ts) houdt
// tegen wat geen detector bevestigt.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// In de eerste echte maandrun (november 2026, run van 8 december) stelde het model de diagnose zelf,
// uit ruwe tabellen. Zo werd een gewone novembermaand (plaats 5 van 12) een "acute breuk", een daling
// die vrijwel helemaal in Shopping zat "een krimpende zoekmarkt", Black Friday "een pacingprobleem", en
// leads van 20 naast orders van 1.350 "een AOV die kelderde" (GO5, GO6, GO7: #0, #1, #13, #36, #38,
// #55, #74, #83). De twee grootste verliesposten (35% van de kosten) kwamen in geen stap voor (#40).
//
// ── DE DETECTOREN (regels uit voorwerk/expertregels.md, drempels in drempels.ts) ─
//
//   accounttype  A-03, G-01  leads (lage of vaste waarde per conversie), orders, Shopping, PMax, gemengd
//   meting       A-01        de spreiding van de waarde per conversie over twaalf maanden
//   breuk        A-02        breuk (buiten de spreiding EN tegen vorig jaar) of schommeling; niveausprong
//   seizoen      A-11        Black Friday uitgelijnd, de piek en de dertig dagen erna
//   mix          G-02        welk campagnetype de verandering draagt ("de markt" pas na deze ontleding)
//   aanbod       S-02        geschikte vertoningen krimpen terwijl IS en budget het niet verklaren
//   budget       A-13, A-14  budgetverlies als kans (of niet), en campagnes die aan staan maar niet meedoen
//   wijzigingen  A-07, A-08  eigen wijzigingen: evalueren, niet opnieuw adviseren
//   verlies      #40         campagnes met een groot deel van de kosten tegen een veel hogere CPA
//   pmax         P-01, C15   geen Performance Max in een retailaccount: een aanvulling, met de
//                            voorwaarden die nog open staan ("zodra de meting groen is"), niet "nu"
//                            en niet "nooit"
//   blok C-b (detectoren-blok-c.ts): structuur (C1, B-06 over vijf maanden), overlap (C13, naam tegen
//   inhoud), remarketing (C3, opbouw), uitsluitingen (C4, inventaris) en orderwaarde (C7, de CPA ertegen)
//
// Daarnaast (blok C, gouden standaard): elke kandidaat-actie heeft een laag van ingrijpen (C2,
// actielagen.ts) en de vier velden van C11; vasteKlantvragen geeft de vragen die het blad niet
// beantwoordt (C9: marge, orderwaarde, verkoopkanalen, structuur, titels); de verboden van C10 en C12
// staan op de diagnose die ze relevant maakt (Search, Shopping, een rode meting, geen bekende showroom).
//
// Een detector leest het BLAD (en voor de wijzigingen de geladen geschiedenis): elk bewijs-id bestaat
// dus. Een bron die ontbreekt geeft "niet_beoordeeld" met een reden, nooit een stille aanname (GO7).
// Wat niet is ingesteld (accounttype, doelen, conversieacties) staat als AANNAME met de vraag om
// bevestiging.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__diagnose_test.ts.

import { maandPlus, type Metriek } from "@/lib/eval/cijfercontrole";
import type { AccountType } from "@/lib/prompts/sop-prompts";
import { median } from "@/lib/util/stats";
import { formatBedrag } from "@/lib/format/bedrag";
import { opsomming } from "@/lib/util/tekst";
import { BASIS_BIEDSTRATEGIE, BASIS_DOEL, maandTekst, MAANDNAMEN, zoekFeiten, type BladFeit, type FeitenBlad, type Periodefeit } from "./feitenblad";
import {
  BASIS_AOV_OMZET, BASIS_CA_WAARDE, BASIS_CAT_LABEL, BASIS_GESCHIKT_VERSCHIL, BASIS_LABEL_DEKKING, BASIS_PMAX_KANS_TERMEN, BASIS_LEADRIJEN, BASIS_MEERKOSTEN, BASIS_MIX_MOM, BASIS_MIX_YOY, BASIS_ORDERRIJEN, BASIS_VASTE_WAARDE, BASIS_VASTE_WAARDE_AANDEEL, BASIS_YOY_GELIJKE_DEFINITIE, BASIS_CA_AANTAL, definitieBreuken,
  BASIS_LAT_BAND, BASIS_AANKOOP_AANDEEL_WAARDE, BASIS_AANKOPEN, BASIS_AANKOOP_WAARDE, BASIS_AANKOOP_ROAS, BASIS_AANKOOP_CPA, BASIS_AANKOOP_AANDEEL_CONVERSIES, BASIS_AANKOOP_ORDERWAARDE, aankoopMaandReeks, aankoopVervuilers, heeftDefinitieBreuk, structuurVenster, type DefinitieBreuken, type UitKolomGehaald,
} from "./diagnose-feiten";
import { DREMPELS } from "./drempels";
import { koppelCatchAanAanbod } from "./detector-catch";
import { rendementOpVerkopen, VERKOOP_CATEGORIEEN, WAARDE_UIT_VERKOPEN_MIN, waardeUitVerkopen } from "./kansen";
import { breakEven, campagneMaandenUitBlad, diagnoseBudgetplafond, diagnoseMarginaalRendement, diagnoseWaardebiedenZonderDoel, herstructureringen, isOmgebouwd, type Herstructurering } from "./detectoren-rendement";
import { weekNaam } from "./weekverdeling";
import type { Diagnose, DiagnoseUitkomst, KandidaatActie, Licht, MeetLichten, Wijzigingsfeit } from "./diagnose-types";
import { wachtOpMeetfix } from "./actielagen";
import { zelfdeActies } from "./biedlat";
import { bewijsPost, herverdeling, volgendeStap, isOnbenut, latVoor, LEERFASE_BIJ_GROTE_STAP, opschaalKans, referentieCpa, type Bron, type Lat } from "./budgetlat";
import { verhoudingBuitenToeval, type VerhoudingToets } from "@/lib/signals/toeval";
import { meetaanvullingen, meetfixActies, meetfixVragen, meetgevolgen, slechtste, stelLichtenSamen, telAlarm, uitkomstUitLichten, waardeLicht } from "./meting-lichten";
import { renderFeit } from "./feit-render";
import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import { bandBij, bruikbareAov, diagnoseMerkInPmax, diagnoseNaamTegenInhoud, diagnoseOrderwaarde, diagnoseOverlap, diagnoseRemarketing, diagnoseStructuur, diagnoseUitsluitingen, type FeedStand } from "./detectoren-blok-c";
import { diagnoseRlsa } from "./data-die-er-is";
import { batchImport, CONVERSIEACTIE_HOOFD_MIN_AANDEEL, conversieactieDeel, type StilleActiesStand, diagnoseProductdata, ontbrekendeTelacties, telKanttekening, diagnoseSlimBieden, verdwenenVermoeden, verdwenenWaardeacties, vraagVerdwenen, vraagVerkeerdIngesteld, VERDWENEN_VENSTER_MAANDEN, type Conversieactie, type ProductdataStand, leadsPerVerkoop, leadVerkoopVraag } from "./detectoren-blok-c-data";
import { klantfeitenVoorDiagnose, type Afspraak, type KlantfeitenVoorDiagnose } from "@/lib/memory/klantfeiten";
import { diagnoseAutoApply, diagnoseBeleid, diagnoseGrenzen, meetSignalen, telKlantenlijsten, type MeetSignalen } from "./detectoren-sync-stand";
import type { AutoApplyBewijs } from "@/lib/analysis/auto-apply";
import { afspraakVoor, uitgesteldeAfspraak, zodraAfspraak } from "@/lib/analysis/actiepoort";
import { budgetKetenGaten, budgetVerhogingenIn, pauzeTegenAfspraak, statusNa, wijzigingWaarde, type KetenGat, type PauzeTegenAfspraak } from "./wijziging-waarden";
import { formatBedrag } from "@/lib/format/bedrag";
import { diagnoseApparaten } from "./detector-segmenten";

type Rij = Record<string, unknown>;
type Concept = Omit<Diagnose, "id">;

/**
 * Wat de klant over zijn bedrijf heeft bevestigd (C9, C12). Nog niet in de database: het klantgeheugen
 * (C16, ontwerp 7.4) vult dit later. Tot dan is alles onbekend: het rapport vraagt ernaar en neemt
 * niets aan (GO7). Weggelaten of undefined is onbekend, nooit "nee".
 */
export interface Bedrijfsgegevens {
  margeBekend?: boolean;
  orderwaardeBekend?: boolean;
  /** Online, telefoon, offerte, showroom: de klant heeft gezegd via welke kanalen hij verkoopt. */
  verkoopkanalenBekend?: boolean;
  /** true: er is een showroom of winkel (bevestigd); false: bevestigd geen; undefined: onbekend. */
  showroom?: boolean;
  /** De klant heeft uitgelegd waarom de campagnes zo verdeeld zijn. */
  structuurToegelicht?: boolean;
  /** De klant heeft uitgelegd hoe de producttitels tot stand kwamen. */
  titelsToegelicht?: boolean;
}

export interface DiagnoseContext {
  /** Accounttype ingesteld in client_settings of sop_client_config (anders: een aanname, GO7). */
  accounttypeIngesteld: boolean;
  /** Een doel (CPA, ROAS) van de klant ingesteld; een prognose is geen doel. */
  doelenIngesteld: boolean;
  /** Zijn de conversieacties bekend (client_settings.conversion_actions)? */
  conversieactiesBekend: boolean;
  /** ads_change_history van de focusmaand en erna; null als de bron niet geladen is. */
  wijzigingen: readonly Rij[] | null;
  /** Vandaag (YYYY-MM-DD), voor de evaluatiedatum van een wijziging. */
  vandaag: string;
  /**
   * Campagnes met kosten NA de focusmaand (de lopende maand, ads_campaign_monthly). Een campagne die daar
   * voor het eerst kosten maakt, is nieuw, ook als het blad haar niet kent (A-08, review R19). Weggelaten
   * of null: niet geladen.
   */
  campagnesNaFocus?: readonly string[] | null;
  /** Bedrijfsgegevens van de klant (C9, C12); weggelaten: alles onbekend. */
  bedrijf?: Bedrijfsgegevens;
  /**
   * De biedstrategie per campagne (lib/analysis/actiepoort.ts, campagneStrategieen uit
   * ads_campaign_metadata): de bundels van de structuurdiagnose (C1) zijn campagnes met hetzelfde type
   * en dezelfde strategie. Weggelaten of null: niet geladen, dan geen bundels.
   */
  strategieen?: readonly CampagneStrategie[] | null;
  /**
   * De conversieacties uit de sync (ads_conversion_actions, migratie 127; conversieactiesUitRijen). De
   * meetdiagnose noemt ze bij naam (C6a). Weggelaten of null: niet gesynct, dan vraagt de analyse ernaar.
   */
  conversieacties?: readonly Conversieactie[] | null;
  /** De stand van de productdata voor S-01 (C5). Weggelaten of null: niet meegegeven, geen productdiagnose. */
  productdata?: ProductdataStand | null;
  /**
   * Pakket 1 (migratie 135; lib/analysis/maand-v3/sync-stand.ts). Weggelaten of null: niet gemeten, en dan zeggen de
   * detectoren wat zij vóór pakket 1 zeiden. accountInstellingen: de rij uit ads_account_instellingen (meetinstellingen).
   * doelgroeplijsten: ads_user_lists (de namen bij de lijsten onder de minimale grootte; de telling staat op het blad).
   */
  accountInstellingen?: Rij | null;
  doelgroeplijsten?: readonly Rij[] | null;
  /**
   * De feedkoppeling per campagne (laadFeedKoppeling: shopping_merchant_id in ads_campaign_metadata). De remarketingdetector
   * zegt daarmee of een campagne dynamisch is. Weggelaten of null: niet gelezen, dan blijft het een vraag.
   */
  feedKoppeling?: readonly FeedStand[] | null;
  /**
   * Auto-Apply (lib/analysis/auto-apply.ts): de abonnementen (migratie 141) en de Auto-Apply-wijzigingen uit de
   * geschiedenis. Weggelaten of null: niet gemeten, en dan zegt AA-01 "niet beoordeeld", nooit "goed". Zonder tabel 141
   * en zonder bevinding uit de geschiedenis valt AA-01 weg (review K6: anders in elke uitvoer een "niet beoordeeld").
   */
  autoApply?: AutoApplyBewijs | null;
  /**
   * Komt een noemenswaardig deel van het verkeer uit de EER (ads_country_monthly)? Alleen dan de vraag naar consent mode
   * en meten via de eigen server (eigenaar, vraag 21 (10 dec 2026)). Weggelaten of null: niet bekend, geen vraag.
   */
  eerVerkeer?: boolean | null;
  /**
   * ads_conversion_action_monthly (migratie 127): conversies per actie per campagne. De biedlat leest eruit of alle
   * campagnes dezelfde acties gebruiken (eigenaar, vraag 4). Weggelaten of null: niet gesynct, dan onbekend.
   */
  conversieactieMaanden?: readonly Rij[] | null;
  /**
   * ads_conversion_action_monthly van de twaalf maanden VÓÓR dezelfde maand vorig jaar (laadActieMaandenEerder; review 17
   * december 2026): alleen om "erbij gekomen" van "weer meegeteld" te onderscheiden. Weggelaten: niet geladen.
   */
  conversieactieMaandenEerder?: readonly Rij[] | null;
  /**
   * Jury maandrun 19 december 2026, punt 8: verkoop- en leadacties die aan staan, niet meetellen en in de hele reeks van
   * ads_conversion_action_monthly geen enkele conversie hadden (data-die-er-is.ts, stilleVerkoopacties). Null of weggelaten:
   * niet gelezen; dan zegt de meetdiagnose er niets over.
   */
  stilleVerkoopacties?: StilleActiesStand | null;
  /**
   * ads_conversion_actions als ruwe rijen (categorie, type, terugkijkvenster): welke actie een verkoop is (kansen.ts,
   * verkoopTeller) en hoe lang een import nog mag binnenkomen (click_through_lookback_window_days). Weggelaten of null:
   * de grens per conversie, en het standaardvenster.
   */
  conversieactieCategorieen?: readonly Rij[] | null;
  /** ads_account_weekly (laadAccountWeken): de hele weken met waarde, voor de batchimport (jury 17 december, punt 7). */
  accountWeken?: readonly Rij[] | null;
  /**
   * De waarde die na de oudste dagrij van de focusmaand nog binnenkwam (syncGroei, lopende-maand.ts; jury 19 december 2026,
   * punt 4): dan is de hele focusmaand voorlopig. Weggelaten of null: geen signaal.
   */
  syncGroei?: { bedrag: number; sinds: string | null } | null;
  /**
   * ads_shopping_products (pakket 1): de catalogus met de issues per product. De Catch-detector telt de geschikte producten
   * met "low_manual_bids" (jury 12 december, verbeterpunt 4). Weggelaten of null: niet gemeten.
   */
  catalogus?: readonly Rij[] | null;
  /**
   * Per Catch-campagne (kleine letters) het aantal uitsluitingen met een merkwoord van haar naam (laadMerkUitsluitingen,
   * jury maandrun 19 december 2026, verbeterpunt 10). Weggelaten of null: niet gemeten; de Catch-detector zegt dan wat hij
   * daarvoor zei.
   */
  merkUitsluitingen?: ReadonlyMap<string, number> | null;
}

export interface DiagnoseUitslag {
  diagnoses: Diagnose[];
  /** C9: de vaste vragen aan de klant waarop het blad het antwoord niet heeft. */
  klantvragen?: string[];
  /** Nieuwe periodefeiten (kalender, evaluatiedata); P-ids na die van het blad. */
  periodes: Periodefeit[];
  wijzigingen: Wijzigingsfeit[];
}

// ── Opzoeken op het blad ────────────────────────────────────────────────────

const isMaand = (p: string) => /^\d{4}-\d{2}$/.test(p);

function feit(blad: FeitenBlad, v: { niveau: BladFeit["niveau"]; naam: string; metriek: Metriek; relatie: BladFeit["relatie"]; periode?: string; basis?: string }): BladFeit | null {
  const kandidaten = zoekFeiten(blad, { ...v, periode: v.periode ?? blad.focusMaand, campagne: v.niveau === "account" || v.niveau === "campagne" || v.niveau === "campagnetype" ? undefined : null });
  // Een waarde zonder basis is de gewone waarde; een verandering (mom, yoy) draagt de basismaand als basis.
  if (v.basis !== undefined || v.relatie === "mom" || v.relatie === "yoy") return kandidaten[0] ?? null;
  return kandidaten.find((f) => !f.basis) ?? null;
}
const accountFeit = (blad: FeitenBlad, metriek: Metriek, relatie: BladFeit["relatie"] = "waarde", periode?: string) =>
  feit(blad, { niveau: "account", naam: "account", metriek, relatie, periode });
const diagFeit = (blad: FeitenBlad, basis: string, metriek: Metriek, extra: { niveau?: BladFeit["niveau"]; naam?: string } = {}) =>
  blad.feiten.find((f) => f.basis === basis && f.metriek === metriek && (extra.niveau === undefined || f.niveau === extra.niveau) && (extra.naam === undefined || f.naam === extra.naam)) ?? null;

/** De reeks van een accountmetriek per maand t/m de focusmaand (zonder basis: de gewone waarde). */
function accountReeks(blad: FeitenBlad, metriek: Metriek): Array<{ maand: string; waarde: number; id: string }> {
  return blad.feiten
    .filter((f) => f.niveau === "account" && f.metriek === metriek && f.relatie === "waarde" && !f.basis && isMaand(f.periode) && f.periode <= blad.focusMaand)
    .map((f) => ({ maand: f.periode, waarde: f.waarde, id: f.id }))
    .sort((a, b) => a.maand.localeCompare(b.maand));
}

/** De campagnes met kosten in de focusmaand, de duurste eerst. */
function campagnesInFocus(blad: FeitenBlad): string[] {
  return blad.feiten
    .filter((f) => f.niveau === "campagne" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand && f.waarde > 0)
    .sort((a, b) => b.waarde - a.waarde)
    .map((f) => f.naam);
}

const ids = (...f: Array<BladFeit | null | undefined>): string[] => f.filter((x): x is BladFeit => !!x).map((x) => x.id);
const v = (id: string | null | undefined) => (id ? `{${id}}` : "");
const leeg = (): Concept["gevolgen"] => ({ verboden: [], verplicht: [], vragen: [], kandidaatActies: [] });
const nietBeoordeeld = (detector: Concept["detector"], regel: string, label: string, reden: string): Concept => ({
  regel, detector, uitkomst: "niet_beoordeeld", label, toelichting: reden, bewijs: [], zekerheid: "laag", redenNietBeoordeeld: reden, gevolgen: leeg(),
});

// ── Accounttype (A-03, G-01, tabel "Accounttypes") ─────────────────────────

export interface AccounttypeUitslag {
  leads: boolean;
  orders: boolean;
  shopping: boolean;
  pmax: boolean;
  gemengd: boolean;
}

function typeAandelen(blad: FeitenBlad): BladFeit[] {
  return blad.feiten.filter((f) => f.niveau === "campagnetype" && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand);
}

export function diagnoseAccounttype(blad: FeitenBlad, ctx: Pick<DiagnoseContext, "accounttypeIngesteld" | "bedrijf"> & Partial<Pick<DiagnoseContext, "conversieactieMaanden">>): { concept: Concept; type: AccounttypeUitslag | null } {
  const aandelen = typeAandelen(blad);
  if (aandelen.length === 0) {
    return { concept: nietBeoordeeld("accounttype", "A-03", "accounttype niet te bepalen", "Geen kosten per campagnetype in de focusmaand."), type: null };
  }
  const lead = diagFeit(blad, BASIS_LEADRIJEN, "conversies");
  const order = diagFeit(blad, BASIS_ORDERRIJEN, "waarde");
  const vast = diagFeit(blad, BASIS_VASTE_WAARDE, "aov");
  const vastAandeel = diagFeit(blad, BASIS_VASTE_WAARDE_AANDEEL, "conversies");
  const aandeel = (type: string) => aandelen.find((f) => f.naam.toUpperCase() === type)?.waarde ?? 0;
  const leads = (lead?.waarde ?? 0) >= DREMPELS.leadMinAandeelConversies
    || (vast !== null && vast.waarde <= DREMPELS.leadMaxWaardePerConversie && (vastAandeel?.waarde ?? 0) >= DREMPELS.vasteWaardeMinAandeel);
  const orders = (order?.waarde ?? 0) >= DREMPELS.orderMinAandeelWaarde;
  const shopping = aandeel("SHOPPING") > 0;
  const pmax = aandeel("PERFORMANCE_MAX") > 0;
  const groteTypes = aandelen.filter((f) => f.waarde > DREMPELS.gemengdTypeMinAandeelKosten).length;
  const gemengd = (leads && orders) || groteTypes >= DREMPELS.gemengdMinTypes;
  const type: AccounttypeUitslag = { leads, orders, shopping, pmax, gemengd };

  const delen = [
    leads && orders ? "leads en orders door elkaar in de kolom Conversies (L)" : leads ? "leads (L)" : "e-commerce",
    shopping ? "Standard Shopping (S)" : "",
    pmax ? "Performance Max (P)" : "",
    gemengd ? "gemengd (G)" : "",
  ].filter(Boolean);
  const label = delen.join(", ");
  const typeFeiten = [...aandelen].sort((a, b) => b.waarde - a.waarde).slice(0, 4);
  const typeIds = typeFeiten.map((f) => f.id);
  const toelichting = [
    lead ? `${v(lead.id)} in leadrijen` : "",
    order ? `${v(order.id)} in orderrijen` : "",
    vast && vastAandeel ? `${v(vastAandeel.id)} op één vaste waarde per conversie (${v(vast.id)})` : "",
    `kosten per type: ${typeFeiten.map((f) => `${f.naam} ${v(f.id)}`).join(", ")}`,
  ].filter(Boolean).join("; ");
  const gevolgen = leeg();
  if (gemengd) gevolgen.verboden.push("geen_account_cpa_als_kostprijs");
  // L-01 en ontwerp 3.2: bij leads geen ROAS als rendement zolang de verkopen niet terugkomen.
  if (leads) { gevolgen.verplicht.push("zeg_kosten_per_lead"); gevolgen.verboden.push("geen_opschalen_op_leadkolom", "geen_roas_als_rendement"); }
  // Jury maandrun 17 december 2026, verbeterpunt 9: de leads per verkoop berekenen en ter bevestiging voorleggen.
  if (leads) gevolgen.vragen.push(leadVerkoopVraag(leadsPerVerkoop(ctx.conversieactieMaanden ?? null, blad.focusMaand)));
  // Jury maandrun 19 december 2026, verbeterpunt 7 (webshop met flessen): komt de conversiewaarde vrijwel helemaal uit aankopen
  // (AANKOOP_DOMINANT_PCT), dan geen vraag naar leads: de tellingen zeggen al wat er telt.
  if (!lead && !order && !aankoopDominant(blad)) gevolgen.vragen.push("Wat telt er in de kolom Conversies: leads, orders of allebei? (de waarde per zoekwoordrij is niet geladen)");
  // C12 (F1): een showroom of winkel alleen als de klant hem bevestigde. De expertregel L-06 nam er een
  // aan; de specialist zag er geen ("verkoopt volgens mij alleen online").
  if (ctx.bedrijf?.showroom !== true) gevolgen.verboden.push("geen_showroom_aannemen");
  // C10 (R5): wat de specialist nooit doet, voor de types waar het kan voorkomen.
  if (aandeel("SEARCH") > 0) gevolgen.verboden.push("geen_rsa_bulk_herschrijven", "geen_verwijderen_zonder_resultaat");
  if (shopping || pmax) gevolgen.verboden.push("geen_producten_verwijderen");
  const aanname = ctx.accounttypeIngesteld ? undefined
    : `Het accounttype is niet ingesteld. Aangenomen uit de data: ${label}. Klopt dat? Stel het in bij de klantinstellingen.`;
  return {
    concept: {
      regel: "A-03", detector: "accounttype", uitkomst: leads || gemengd ? "oranje" : "groen", label, toelichting,
      bewijs: [...ids(lead, order, vast, vastAandeel), ...typeIds], zekerheid: lead || order ? "hoog" : "middel",
      ...(aanname ? { aanname } : {}),
      gevolgen,
    },
    type,
  };
}

/** Het accounttype voor de prompts als het niet is ingesteld: uit de diagnose, nooit stil "E-commerce (ROAS)". */
export function accounttypeUitDiagnose(type: AccounttypeUitslag | null): AccountType | null {
  if (!type) return null;
  if (type.leads && (type.orders || type.shopping || type.pmax || type.gemengd)) return "hybrid";
  if (type.leads) return "leadgen_volume";
  if (type.gemengd) return "hybrid";
  return "ecommerce_roas";
}

// ── Seizoen (A-11) ──────────────────────────────────────────────────────────

/** Black Friday: de vrijdag na de vierde donderdag van november (UTC-datum, "YYYY-MM-DD"). */
export function blackFriday(jaar: number): string {
  const eerste = new Date(Date.UTC(jaar, 10, 1)).getUTCDay(); // 0 = zondag
  const eersteDonderdag = 1 + ((4 - eerste + 7) % 7);
  const dag = eersteDonderdag + 21 + 1;
  return `${jaar}-11-${String(dag).padStart(2, "0")}`;
}

const datumTekst = (iso: string) => {
  const [j, m, d] = iso.split("-").map(Number);
  return `${d} ${MAANDNAMEN[m - 1]} ${j}`;
};
const plusDagen = (iso: string, dagen: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dagen);
  return d.toISOString().slice(0, 10);
};
const laatsteDag = (maand: string) => {
  const [j, m] = maand.split("-").map(Number);
  return new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10);
};

/**
 * A-11. De retailkalender (Black Friday, Cyber Monday, de feestdagen) telt pas als PIEK voor dit account
 * als het een retailaccount is (Shopping, Performance Max of orders volgens A-03) of als de eigen reeks
 * de focusmaand in de top van de twaalf zet. Anders staat alleen het kalenderfeit erbij, groen, zonder
 * gevolgen: eerst kreeg elk account in november en december "piekmaand" met noem_piek_apart en "na de
 * piek" op elke actie, ook een B2B-leadaccount zonder eigen novemberpiek (review B2).
 */
export function diagnoseSeizoen(blad: FeitenBlad, nieuwePeriode: (tekst: string) => string, type: AccounttypeUitslag | null = null): { concept: Concept; naPiek: string | null } {
  const focus = blad.focusMaand;
  const jaar = Number(focus.slice(0, 4));
  const maand = Number(focus.slice(5));
  const bf = blackFriday(maand === 1 ? jaar - 1 : jaar);
  const bfVorig = blackFriday((maand === 1 ? jaar - 1 : jaar) - 1);
  const kalenderId = nieuwePeriode(`Black Friday ${bf.slice(0, 4)}: vrijdag ${datumTekst(bf)} (vorig jaar: vrijdag ${datumTekst(bfVorig)}); Cyber Monday drie dagen later`);
  const kosten = blad.spreiding.find((s) => s.metriek === "kosten");
  const conversies = blad.spreiding.find((s) => s.metriek === "conversies");
  const eigenPiek = [kosten, conversies].some((s) => s && s.plaats >= s.van - 1);
  const retail = !!type && (type.shopping || type.pmax || type.orders);
  const kalenderPiek = maand === 11 || maand === 12;
  // De piek geldt voor DIT account: retail, of de eigen reeks zegt het. Januari (na de piek) alleen bij retail.
  const piek = kalenderPiek && (retail || eigenPiek);
  const naDePiek = maand === 1 && retail;
  const naPiekDatum = piek ? plusDagen(laatsteDag(focus), DREMPELS.naPiekDagen) : null;
  const naPiekId = naPiekDatum ? nieuwePeriode(`na de piek: vanaf ${datumTekst(naPiekDatum)}`) : null;
  const label = piek
    ? (maand === 11 ? "piekmaand: Black Friday en Cyber Monday vallen in de focusmaand" : "piekmaand: december met de dagen na Cyber Monday en de feestdagen")
    : naDePiek ? "na de piek: januari, de uitverkoop na de feestdagen"
      : kalenderPiek ? `de retailkalender (Black Friday, feestdagen) valt in de focusmaand, maar dit account toont geen eigen piek${type ? " en is geen retailaccount" : " (accounttype onbekend)"}`
        : "geen piek in de retailkalender";
  const gevolgen = leeg();
  if (piek || naDePiek) {
    gevolgen.verplicht.push("noem_piek_apart");
    gevolgen.verboden.push("geen_strategiewissel_in_piek");
  }
  const bewijs = [kalenderId, ...(naPiekId ? [naPiekId] : []), ...(kosten ? [kosten.plaatsId] : []), ...(conversies ? [conversies.plaatsId] : [])];
  const toelichting = `${v(kalenderId)}.${kosten ? ` Plaats van de kosten in de twaalf maanden: ${v(kosten.plaatsId)}.` : ""}${conversies && kalenderPiek && !piek ? ` Plaats van de conversies: ${v(conversies.plaatsId)}.` : ""}${eigenPiek ? " Ook in de eigen reeks is het een van de drukste maanden." : ""}${naPiekId ? ` Bijsturen op deze maand pas ${v(naPiekId)}.` : ""}`;
  return {
    concept: {
      regel: "A-11", detector: "seizoen", uitkomst: piek || naDePiek ? "oranje" : "groen", label, toelichting, bewijs,
      zekerheid: eigenPiek || retail ? "hoog" : "middel", gevolgen,
    },
    naPiek: naPiekDatum ? datumTekst(naPiekDatum) : null,
  };
}

// ── Meting (A-01, A-03): twee lichten (beslisbomen pakket 1, meting-lichten.ts) ──

/**
 * A-01 met twee lichten (eigenaar, vraag 1 (10 dec 2026), keuze C). Licht T (telling): rood bij een bevestigde of
 * gemeten oorzaak (een primaire actie op "verkeerd ingesteld", auto-tagging uit, een stille tag), een bevestigde breuk
 * (A-02), of het telalarm van verduidelijking 9; oranje bij een GA4-import en een tag die allebei primair meetellen
 * (vraag 21) of een telalarm dat nog toeval kan zijn. Licht W (waarde): de spreiding van de waarde per conversie over de
 * maanden met minstens 15 conversies, of leads in de kolom Conversies (een vaste of lage leadwaarde is geen omzet; review
 * B2); hoogstens oranje zolang de acties onbekend zijn (vraag 2). De uitkomst is het slechtste licht dat telt; de verboden
 * volgen uit de lichten (meetgevolgen). De meetfix in drie stappen (vraag 7).
 */
export function diagnoseMeting(blad: FeitenBlad, type: AccounttypeUitslag | null, ctx: Pick<DiagnoseContext, "conversieactiesBekend" | "bedrijf" | "conversieacties"> & Partial<Pick<DiagnoseContext, "strategieen" | "eerVerkeer" | "vandaag" | "conversieactieMaanden" | "conversieactieCategorieen" | "accountWeken" | "syncGroei" | "stilleVerkoopacties">> & { klantfeiten?: KlantfeitenVoorDiagnose | null; signalen?: MeetSignalen | null }, wanneer: string, breukRood = false, naPiek: string | null = null): Concept {
  // Pakket 1 (detectoren-sync-stand.ts, meetSignalen): gemeten redenen voor rood (auto-tagging uit, geen conversiemeting,
  // een stille tag, "verkeerd ingesteld" volgens de biedstatus) en gemeten informatie. Zonder pakket 1: leeg.
  const sig = ctx.signalen ?? { rood: [], info: [], vragen: [] };
  const sigZin = sig.info.length > 0 ? ` Gemeten: ${sig.info.join("; ")}.` : "";
  const sp = blad.spreiding.find((s) => s.metriek === "aov");
  const kf = ctx.klantfeiten ?? null;
  // C12: geen showroom aannemen. De verkoopkanalen buiten de website noemen wat de data laat zien
  // (telefoon, offerte, CRM); een showroom alleen als de klant hem bevestigde. Verkoopt de klant volgens een
  // klantfeit alleen online, dan zijn er geen verkopen buiten de website om terug te zetten (null).
  const alleenOnline = !!kf?.verkoopkanalen?.volledig && kf.verkoopkanalen.kanalen.every((k) => k === "online");
  // Een webshop (aankoopDominant, jury maandrun 19 december 2026, verbeterpunt 7): geen offertes in de vraag.
  const buitenWebsite = alleenOnline ? null : ctx.bedrijf?.showroom === true ? "telefoon, offerte, showroom of CRM" : aankoopDominant(blad) ? "telefoon of een winkel" : "telefoon, offerte of CRM";
  // Klantfeiten (migratie 129): conversieacties die volgens de specialist of de klant op "verkeerd ingesteld"
  // staan. Dat geeft de API niet door; met het feit is het een BEVESTIGDE oorzaak, geen vraag meer.
  // Kent de sync de acties (migratie 127), dan alleen een actie die er staat en primair meetelt: een actie die niet
  // meer bestaat of secundair is, maakt de kolom Conversies niet kapot (review C-d, punt 10).
  const gesynct = ctx.conversieacties && ctx.conversieacties.length > 0 ? ctx.conversieacties : null;
  const verkeerd = (kf?.verkeerdIngesteld ?? []).filter((x) => !gesynct
    || gesynct.some((a) => a.naam.trim().toLowerCase() === x.actie.trim().toLowerCase() && a.actief && a.primair && a.inConversies !== false));
  const kfIds = [...new Set([...verkeerd.map((x) => x.id), ...(kf?.primair ?? []).map((x) => x.id), ...(kf?.enhancedConversions ? [kf.enhancedConversions.id] : []), ...(alleenOnline && kf?.verkoopkanalen ? [kf.verkoopkanalen.id] : [])])];
  // C6a (migratie 127): de acties bij naam als de sync ze heeft. Dan vraagt de analyse niet meer WELKE
  // acties primair staan, maar wat de API niet geeft: of een actie op "verkeerd ingesteld" staat (de
  // specialist zag die melding bij beide primaire aankoopacties; antwoord van 9 december, punt 1).
  const acties = conversieactieDeel(blad, ctx.conversieacties, ctx.stilleVerkoopacties ?? null);
  const bekend = ctx.conversieactiesBekend || !!acties;
  const vraagActies = acties
    ? vraagVerkeerdIngesteld(acties.primair, buitenWebsite, { status: verkeerd.length > 0, ingang: (kf?.primair.length ?? 0) > 0, enhanced: !!kf?.enhancedConversions })
    : `Welke conversieacties staan op primair, met welke waarde (vast of dynamisch)${buitenWebsite ? `, en komen verkopen die buiten de website worden afgerond (${buitenWebsite}) terug in Google` : ""}?`;
  const actieZin = acties ? ` ${acties.tekst}` : "";
  const oorzaak = verkeerd.length > 0
    ? `bevestigd: ${opsomming(verkeerd.map((x) => `"${x.actie}"`))} ${verkeerd.length === 1 ? "staat" : "staan"} in Google Ads op "verkeerd ingesteld" (${verkeerd.map((x) => v(x.id)).join(", ")})`
    : "";
  const vragen = (extra: readonly string[] = []) => [vraagActies, ...extra].filter(Boolean);
  // Jury maandrun 11 december 2026, verbeterpunt 1: een actie die de maanden ervoor het grootste deel van de waarde leverde
  // en in de focusmaand niets (een import die nog niet binnen is). Dan is de maand niet te lezen: de hoofdzin, rood, en
  // de vraag naar de upload vooraan.
  const verdwenen = verdwenenWaardeacties(ctx.conversieactieMaanden ?? null, blad.focusMaand, { acties: ctx.conversieacties });
  const verdwenenFeiten = verdwenen.map((a) => blad.feiten.find((f) => f.niveau === "conversieactie" && f.basis === BASIS_CA_WAARDE && f.naam === a.naam && f.periode.includes("..")) ?? null);
  const verdwenenZin = verdwenen.length > 0
    ? `${opsomming(verdwenen.map((a) => `"${a.naam}"`))} ${verdwenen.length === 1 ? "leverde" : "leverden"} in ${maandTekst(blad.focusMaand)} geen enkele conversie, terwijl ${verdwenen.length === 1 ? "die actie" : "die acties"} in de ${VERDWENEN_VENSTER_MAANDEN} maanden ervoor meer dan de helft van de conversiewaarde ${verdwenen.length === 1 ? "bracht" : "brachten"}${verdwenenFeiten.some(Boolean) ? ` (over twaalf maanden ${verdwenenFeiten.filter((f): f is BladFeit => !!f).map((f) => v(f.id)).join(", ")} van de waarde)` : ""}: de conversiewaarde en de ROAS van ${maandTekst(blad.focusMaand)} zijn niet te lezen tot die conversies binnen zijn; het aantal conversies telt wel, met die kanttekening`
    : "";
  // Besluit eigenaar (13 december 2026): een primaire actie die normaal telt en nu 0 is, is een TELgat. Het aantal
  // conversies blijft zichtbaar, met de kanttekening welke actie mogelijk ontbreekt; licht T wordt oranje, niet rood.
  const telgat = ontbrekendeTelacties(ctx.conversieactieMaanden ?? null, blad.focusMaand, { acties: ctx.conversieacties });
  // Jury maandrun 17 december 2026, verbeterpunt 7: komt de waarde uit een import die in batches binnenkomt, dan zijn de
  // laatste weken voorlopig (batchImport). Niet naast een verdwenen actie: die zegt al dat de import ontbreekt.
  const batch = verdwenen.length === 0 ? batchImport({ focusMaand: blad.focusMaand, acties: ctx.conversieacties, actieRijen: ctx.conversieactieCategorieen ?? null, actieMaanden: ctx.conversieactieMaanden ?? null, weken: ctx.accountWeken ?? null, syncGroei: ctx.syncGroei ?? null }) : null;
  const batchWeekIds = (batch?.wekenLaag ?? []).map((w) => blad.feiten.find((f) => f.niveau === "week" && f.naam === weekNaam(w) && f.metriek === "waarde" && f.relatie === "waarde")?.id ?? null);
  const batchKanttekening = batch ? `de verkopen uit ${opsomming(batch.acties.slice(0, 2).map((a) => `"${a}"`))} komen via een import in batches: vanaf ${datumTekst(batch.voorlopigVanaf)} zijn de cijfers voorlopig${batch.bijgekomen ? ` (${batch.bijgekomen.sinds ? `sinds ${datumTekst(batch.bijgekomen.sinds)} ` : ""}kwam er voor ${maandTekst(blad.focusMaand)} nog ${formatBedrag(batch.bijgekomen.bedrag, blad.valuta, { decimalen: 0 })} aan waarde bij)` : ""}` : "";
  const batchZin = batch
    ? ` Voorlopig: ${opsomming(batch.acties.slice(0, 2).map((a) => `"${a}"`))} ${batch.acties.length === 1 ? "komt" : "komen"} binnen via een import, en ${batch.wekenLaag.length > 0 ? `${batch.wekenLaag.length === 1 ? "de week" : "de weken"} van ${opsomming(batch.wekenLaag.map((w, i) => `${datumTekst(w)}${batchWeekIds[i] ? ` (${v(batchWeekIds[i])})` : ""}`))} ${batch.wekenLaag.length === 1 ? "heeft" : "hebben"} nog maar een fractie van de gewone waarde per week` : `in ${maandTekst(blad.focusMaand)} kwam nog maar een fractie van de gewone waarde binnen`}: lees de cijfers vanaf ${datumTekst(batch.voorlopigVanaf)} als voorlopig. Een geïmporteerde verkoop telt mee tot ${batch.terugkijkDagen} dagen na de klik: voor een klik in ${maandTekst(blad.focusMaand)} tot uiterlijk ${datumTekst(batch.uiterlijk)}.`
    : "";
  const kanttekening = [telKanttekening(telgat, blad.focusMaand), batchKanttekening].filter(Boolean).join("; ");
  // Een actie op "verkeerd ingesteld" die zelf het waardegat is (een import die niets leverde), maakt de WAARDE kapot,
  // niet de telling van de andere acties: dan telt ze voor licht W (besluit eigenaar 13 december 2026).
  const verkeerdTel = verkeerd.filter((x) => !verdwenen.some((a) => a.naam.trim().toLowerCase() === x.actie.trim().toLowerCase()));

  // ── Licht T: de telling ──
  const reeksVan = (m: Metriek) => new Map(accountReeks(blad, m).map((p) => [p.maand, p] as const));
  const convR = reeksVan("conversies"), kostR = reeksVan("kosten"), klikR = reeksVan("klikken");
  const telReeks = [...convR.values()].map((c) => ({ maand: c.maand, conversies: c.waarde, kosten: kostR.get(c.maand)?.waarde ?? null, klikken: klikR.get(c.maand)?.waarde ?? null }));
  const alarm = telAlarm(telReeks, blad.focusMaand);
  // Een verdwenen waardeactie maakt de telling niet rood (besluit eigenaar 13 december 2026): het aantal blijft, met de
  // kanttekening; de waarde is wel rood (hieronder).
  const tRood = verkeerdTel.length > 0 || sig.rood.length > 0 || breukRood || alarm.licht === "rood";
  let tel: Licht = tRood ? "rood" : slechtste(alarm.licht, acties?.ga4EnTag || telgat.some((a) => !a.secundair) || verdwenen.length > 0 ? "oranje" : "groen");

  // ── Licht W: de waarde (alleen maanden met minstens 15 conversies, uitvoering van vraag 9) ──
  const aovReeks = accountReeks(blad, "aov").filter((p) => p.maand >= maandPlus(blad.focusMaand, -11))
    .map((p) => ({ maand: p.maand, aov: p.waarde, conversies: convR.get(p.maand)?.waarde ?? 0, id: p.id }));
  const w = waardeLicht(aovReeks);
  const leadsEnOrders = !!type?.leads && !!type?.orders;
  const leads = !!type?.leads;
  // Jury maandrun 17 december 2026, fout e: mengt de kolom leads en verkopen, maar komt de WAARDE vrijwel helemaal uit
  // verkopen, dan is wat kapot is de telling, niet de waarde: "waarde bruikbaar (ROAS op verkopen), telling gemengd".
  const verdeling = leadsEnOrders && verdwenen.length === 0
    ? waardeUitVerkopen({ focusMaand: blad.focusMaand, actieMaanden: ctx.conversieactieMaanden ?? null, acties: ctx.conversieactieCategorieen ?? null }) : null;
  const waardeBruikbaar = !!verdeling && verdeling.aandeelVerkoop >= WAARDE_UIT_VERKOPEN_MIN && verdeling.leadActies.length > 0;
  // Jury maandrun 18 december 2026, punt 6 (één waarheid over de meting, uit de tellingen): komt de conversiewaarde van de
  // focusmaand voor minstens DREMPELS.aankoopWaardeMinAandeel uit aankoopacties (categorie aankoop of verkoop), dan is de
  // WAARDE schoon, ook als de kolom Conversies daarnaast tussenstappen telt. Niet bij een verdwenen actie of een actie op
  // "verkeerd ingesteld" (dan weet je niet wat er ontbreekt). De spreiding van de waarde per conversie zegt dan niets meer
  // (de noemer telt de tussenstappen mee); de telling is "gemengd" (oranje) als de andere acties minstens
  // DREMPELS.aankoopTellingVervuildMin procent van de kolom zijn.
  const aankoopFeit = (basis: string) => blad.feiten.find((f) => f.basis === basis && f.niveau === "account" && f.periode === blad.focusMaand) ?? null;
  const aankoop = {
    aandeel: aankoopFeit(BASIS_AANKOOP_AANDEEL_WAARDE), aantal: aankoopFeit(BASIS_AANKOPEN), waarde: aankoopFeit(BASIS_AANKOOP_WAARDE),
    roas: aankoopFeit(BASIS_AANKOOP_ROAS), cpa: aankoopFeit(BASIS_AANKOOP_CPA), kolom: aankoopFeit(BASIS_AANKOOP_AANDEEL_CONVERSIES),
  };
  // Niet bij een leadaccount (leads naast verkopen: daar geldt "waarde uit verkopen" hieronder, met de leads secundair) en niet
  // bij een verkoopimport in batches (dan is de waarde van de maand nog niet compleet): de naspeling op de drie accounts van
  // 18 december liet zien dat de regel anders de meetdiagnose van het leadaccount omgooide (les: niet doorschieten).
  const uitAankopen = !!aankoop.aandeel && !!aankoop.aantal && !!aankoop.waarde && aankoop.aandeel.waarde >= DREMPELS.aankoopWaardeMinAandeel
    && verdwenen.length === 0 && verkeerd.length === 0 && !leads && !batch;
  const vervuilers = uitAankopen ? aankoopVervuilers(ctx.conversieactieMaanden ?? null, ctx.conversieactieCategorieen ?? null, blad.focusMaand) : [];
  const tellingGemengd = uitAankopen && !!aankoop.kolom && 100 - aankoop.kolom.waarde >= DREMPELS.aankoopTellingVervuildMin && vervuilers.length > 0;
  // Review van 19 december 2026, punt 1 (niet doorschieten): een schone herkomst maakt de waarde niet vanzelf goed. Het licht W
  // rekent dan op de waarde PER AANKOOP (aankoopwaarde gedeeld door aankopen, de noemer zonder tussenstappen) met dezelfde
  // regels als de waarde per conversie: een maand met aankopen maar waarde 0, een maand ver onder de mediaan, te grote
  // spreiding, en minder dan zes maanden is onbekend (nooit groen). Bij een kolom zonder tussenstappen telt het licht op de
  // waarde per conversie ook mee. Alleen een groen licht maakt de waarde schoon (ROAS bruikbaar naast een rode telling).
  const aankoopMaanden = uitAankopen ? aankoopMaandReeks(ctx.conversieactieMaanden ?? null, ctx.conversieactieCategorieen ?? null)
    .filter((x) => x.maand >= maandPlus(blad.focusMaand, -11) && x.maand <= blad.focusMaand) : [];
  const wAankoop = uitAankopen ? waardeLicht(aankoopMaanden.map((x) => ({ maand: x.maand, aov: x.aankopen > 0 ? x.waarde / x.aankopen : 0, conversies: x.aankopen, id: "" }))) : null;
  const wAankoopLicht: Licht = wAankoop ? slechtste(wAankoop.licht, tellingGemengd ? "groen" : w.licht) : "onbekend";
  const waardeSchoon = uitAankopen && wAankoopLicht === "groen";
  const wEigen: Licht = uitAankopen ? slechtste(wAankoopLicht, acties?.ga4EnTag ? "oranje" : "groen")
    : leads || verdwenen.length > 0 || verkeerd.length > verkeerdTel.length ? "rood" : slechtste(w.licht, acties?.ga4EnTag ? "oranje" : "groen");
  const aankoopRedenen = wAankoop && !waardeSchoon ? [
    wAankoop.verdwenen.length > 0 ? `in ${wAankoop.verdwenen.map((p) => maandTekst(p.maand)).slice(0, 3).join(", ")} kwamen er aankopen binnen zonder aankoopwaarde, terwijl andere maanden wel waarde hadden` : "",
    wAankoop.diep.length > 0 ? `in ${wAankoop.diep.map((p) => maandTekst(p.maand)).slice(0, 3).join(", ")} viel de waarde per aankoop ver onder de mediaan van twaalf maanden bij een normaal aantal aankopen` : "",
    wAankoop.laag && wAankoop.hoog && wAankoop.laag.aov > 0 && wAankoop.hoog.aov / wAankoop.laag.aov > DREMPELS.metingMaxVerhouding ? "de hoogste waarde per aankoop is meer dan drie keer de laagste" : "",
    wAankoop.licht === "onbekend" ? "de waarde komt uit aankoopacties, maar er zijn minder dan zes maanden met genoeg aankopen om de waarde per aankoop te toetsen" : "",
  ].filter(Boolean) : [];
  // Review van 19 december 2026, punt 8: telt een tussenstap NA de focusmaand (de tellingen van de maanden erna) per aankoop
  // hoogstens de helft van wat hij in de focusmaand telde, dan is zijn conversiedoel vermoedelijk al aangepast: evalueren, niet
  // opnieuw herstellen. Per actie: op het echte account daalde de winkelwagen van 1,68 naar 0,43 per aankoop, terwijl een
  // andere tussenstap gewoon bleef tellen; die blijft een herstelpunt. Alleen met genoeg aankopen na de focusmaand.
  const aankoopNaam = new Set((ctx.conversieacties ?? []).filter((a) => VERKOOP_CATEGORIEEN.has((a.categorie ?? "").toUpperCase())).map((a) => a.naam));
  const kolomSom = (namen: (a: { naam: string }) => boolean, k: "focus" | "na") => (ctx.conversieacties ?? []).filter((a) => namen(a) && a.kolom).reduce((x, a) => x + (a.kolom?.[k] ?? 0), 0);
  const koopF = kolomSom((a) => aankoopNaam.has(a.naam), "focus"), koopN = kolomSom((a) => aankoopNaam.has(a.naam), "na");
  const aangepast = tellingGemengd && koopF > 0 && koopN >= DREMPELS.tellingAangepastMinAankopen
    ? vervuilers.filter((naam) => {
      const f = kolomSom((a) => a.naam === naam, "focus"), na = kolomSom((a) => a.naam === naam, "na");
      return f > 0 && na / koopN <= (f / koopF) * DREMPELS.tellingAangepastMaxDeel;
    })
    : [];
  const nogTellend = vervuilers.filter((n) => !aangepast.includes(n));
  const vervN = kolomSom((a) => vervuilers.includes(a.naam), "na");
  // Helemaal: elke tussenstap telt veel minder mee en samen zijn ze na de focusmaand onder de grens voor "gemengd".
  const lijktAangepast = aangepast.length > 0 && nogTellend.length === 0 && (vervN / (vervN + koopN)) * 100 < DREMPELS.aankoopTellingVervuildMin;
  const deelsAangepast = aangepast.length > 0 && !lijktAangepast;
  // Wanneer W telt (eigen afleiding, beslisboom meting hoofdstuk 0): een actieve campagne biedt op waarde, of het account
  // is orders of gemengd, of het type is onbekend (onbekend is nooit "telt niet").
  const opWaarde = (ctx.strategieen ?? []).some((c) => c.actief && (c.strategie === "max_conversiewaarde" || c.strategie === "doel_roas"));
  const waardeTelt = !type || opWaarde || type.orders || type.gemengd || (!type.leads && type.shopping);
  if (tellingGemengd) tel = slechtste(tel, "oranje");
  const lichten = stelLichtenSamen({ tel, waarde: wEigen, actiesBekend: bekend, waardeTelt, waardeSchoon });
  const aankoopVeld = waardeSchoon ? {
    waardeUitAankopen: { aandeelWaarde: aankoop.aandeel!.id, aankopen: aankoop.aantal!.id, waarde: aankoop.waarde!.id, roas: aankoop.roas?.id ?? null, cpa: aankoop.cpa?.id ?? null, vervuilers },
  } : {};
  const aankoopZin = waardeSchoon
    ? ` De waarde komt voor ${v(aankoop.aandeel!.id)} uit aankoopacties: ${v(aankoop.aantal!.id)} aankopen, aankoopwaarde ${v(aankoop.waarde!.id)}${aankoop.roas ? `, ROAS op aankopen ${v(aankoop.roas.id)}` : ""}${aankoop.cpa ? `, kosten per aankoop ${v(aankoop.cpa.id)}` : ""}${tellingGemengd ? `; de kolom Conversies telt daarnaast ${opsomming(vervuilers.slice(0, 3).map((x) => `"${x}"`))}${aankoop.kolom ? ` (aankopen ${v(aankoop.kolom.id)})` : ""}` : ""}.`
    : "";
  const aankoopBewijs = waardeSchoon ? ids(aankoop.aandeel, aankoop.aantal, aankoop.waarde, aankoop.roas, aankoop.cpa, aankoop.kolom) : [];

  if (!sp && w.licht === "onbekend" && tel !== "rood" && alarm.licht === "onbekend") {
    const nb = nietBeoordeeld("meting", "A-01", "waardemeting niet te beoordelen", "Minder dan zes maanden met conversies en conversiewaarde.");
    return { ...nb, toelichting: `${nb.toelichting}${actieZin}${sigZin}`, bewijs: [...(acties?.bewijs ?? []), ...kfIds], lichten, ...(kanttekening ? { kanttekeningTelling: kanttekening } : {}), gevolgen: { ...leeg(), vragen: vragen([...(acties?.vragen ?? []), ...sig.vragen]) } };
  }
  const uitkomst = uitkomstUitLichten(lichten);
  const laag = w.laag, hoog = w.hoog;
  const med = sp ? blad.perId.get(sp.mediaanId)! : null;
  const verhouding = laag && hoog ? (laag.aov > 0 ? hoog.aov / laag.aov : Infinity) : 0;
  const convFocus = convR.get(blad.focusMaand) ?? null;
  const bewijs = [...new Set([...(laag && hoog ? [laag.id, hoog.id] : []), ...(sp ? [blad.perId.get(sp.laagsteId)!.id, blad.perId.get(sp.hoogsteId)!.id, sp.mediaanId, sp.plaatsId] : []),
    ...w.diep.slice(0, 3).map((p) => p.id), ...w.verdwenen.slice(0, 3).map((p) => p.id), ...(convFocus && (alarm.licht === "rood" || alarm.licht === "oranje") ? [convFocus.id] : []), ...(acties?.bewijs ?? []), ...kfIds,
    ...verdwenenFeiten.filter((f): f is BladFeit => !!f).map((f) => f.id)])];
  const { verboden, verplicht } = meetgevolgen(lichten);
  const gevolgen = leeg();
  gevolgen.verboden.push(...verboden);
  gevolgen.verplicht.push(...verplicht);
  // Zonder bekende acties altijd de vraag; met acties uit de sync ook (de trackingstatus geeft de API niet), tenzij
  // de klantfeiten alles al beantwoorden (dan is de vraag leeg).
  // De upload van een verdwenen verkoopactie gaat vóór elke andere meetvraag: zonder die verkopen is de maand niet te lezen.
  gevolgen.vragen.push(...verdwenen.map((a) => vraagVerdwenen(a, blad.focusMaand)));
  if (batch) gevolgen.vragen.push(`Hoe vaak worden de verkopen van ${opsomming(batch.acties.slice(0, 2).map((a) => `"${a}"`))} geüpload (dagelijks, wekelijks, per maand), en zijn die van ${maandTekst(blad.focusMaand)} al compleet? Een verkoop telt alleen mee als hij binnen ${batch.terugkijkDagen} dagen na de klik binnen is.`);
  if ((!ctx.conversieactiesBekend || acties) && vraagActies) gevolgen.vragen.push(vraagActies);
  // D1/C6a: een wissel van de hoofdactie en een GA4-import naast een Google-tag zijn elk een vraag.
  gevolgen.vragen.push(...(acties?.vragen ?? []), ...sig.vragen);
  // Vraag 21: Enhanced Conversions, consent mode en de eigen server veranderen het licht niet; acties NA het herstel.
  const aanvulling = meetaanvullingen({ enhancedConversions: kf?.enhancedConversions ? kf.enhancedConversions.aan : null, eer: ctx.eerVerkeer ?? null, ordersOfShopping: !!type && (type.orders || type.shopping), bewijs: kfIds });
  const lichtZin = ` Telling ${LICHT_NAAM[lichten.telling]}${alarm.licht !== "onbekend" && alarm.licht !== "groen" ? ` (${alarm.reden})` : ""}; waarde ${LICHT_NAAM[lichten.waarde]}${lichten.waardeTelt ? "" : " (telt niet mee: het account biedt niet op waarde)"}${!bekend && wEigen === "groen" ? " (hoogstens oranje zolang de conversieacties niet bekend zijn)" : ""}.`;
  if (uitkomst === "groen") {
    return {
      regel: "A-01", detector: "meting", uitkomst: "groen",
      // Een leadaccount dat op telling biedt: T beslist, W telt niet mee; de verboden op ROAS en waardebieden gelden wel.
      label: lichten.waarde === "groen" ? "telling en waardemeting stabiel genoeg om op te sturen" : "telling stabiel genoeg om op te sturen; de waarde telt hier niet als stuurmaat",
      toelichting: `${lichten.waarde !== "groen" && leads ? "De kolom Conversies telt leads met een vaste of lage waarde: de conversiewaarde is geen omzet, de telling wel bruikbaar. " : ""}${laag && hoog ? `De waarde per conversie bleef over twaalf maanden tussen ${v(laag.id)} en ${v(hoog.id)}${med ? ` (mediaan ${v(med.id)})` : ""}.` : "De telling is stabiel."}${aankoopZin}${kanttekening ? ` Kanttekening: ${kanttekening}.` : ""}${lichtZin}${actieZin}${sigZin}${batchZin}`,
      bewijs: [...bewijs, ...aankoopBewijs], zekerheid: bekend ? "hoog" : "middel", lichten, ...aankoopVeld, ...(batch ? { waardeVoorlopig: true } : {}), ...(kanttekening ? { kanttekeningTelling: kanttekening } : {}), gevolgen: { ...gevolgen, kandidaatActies: aanvulling.acties, vragen: [...gevolgen.vragen, ...aanvulling.vragen] },
    };
  }
  if (ctx.conversieactiesBekend && !acties && vraagActies && uitkomst === "rood") gevolgen.vragen.push(vraagActies);
  const primairNamen = acties && acties.primair.length > 0 ? acties.primair : (kf?.primair ?? []).map((x) => x.actie);
  const namen = primairNamen.length > 0 ? ` (${opsomming(primairNamen.slice(0, 4).map((n) => `"${n}"`))})` : "";
  const eerstImport = verdwenen.length > 0 ? `Eerst de conversies van ${opsomming(verdwenen.map((a) => `"${a.naam}"`))} over ${maandTekst(blad.focusMaand)} binnenhalen (${verdwenen.every((a) => a.isImport === true) ? "de upload of import nalopen en inhalen, en automatiseren als hij met de hand gaat" : verdwenen.every((a) => a.isImport === false) ? "de tag en de koppeling nalopen en herstellen" : "nagaan hoe ze binnenkomen en dat herstellen"}); daarna ` : "";
  // Jury 17 december, fout e: bij "waarde bruikbaar, telling gemengd" een concrete meetactie met een klaar-criterium, niet
  // "controleer welke acties primair tellen" (dat zegt de diagnose al).
  const opConversies = (ctx.strategieen ?? []).filter((c) => c.actief && (c.strategie === "max_conversies" || c.strategie === "doel_cpa")).map((c) => c.naam);
  // Punt 6: een schone aankoopwaarde met een gemengde telling: de tussenstappen uit de kolom, niet "een leadwaarde die niet 0
  // is" (een webshop zonder leads kreeg die leadtekst). Staan ze al secundair, dan tellen ze via een campagnedoel mee.
  const herstelNamen = deelsAangepast ? nogTellend : vervuilers;
  const viaDoel = (ctx.conversieacties ?? []).filter((a) => herstelNamen.includes(a.naam) && !(a.primair && a.inConversies !== false)).map((a) => a.naam);
  const deelsZin = deelsAangepast ? `; ${opsomming(aangepast.slice(0, 3).map((n) => `"${n}"`))} ${aangepast.length === 1 ? "telt" : "tellen"} na ${maandTekst(blad.focusMaand)} al veel minder mee: nagaan of dat conversiedoel al is aangepast, niet opnieuw instellen` : "";
  const naFocus = maandTekst(maandPlus(blad.focusMaand, 1));
  const concreet = waardeSchoon && lijktAangepast
    ? `Nagaan of het conversiedoel van de campagnes na ${maandTekst(blad.focusMaand)} al is aangepast: vanaf ${naFocus} telt de kolom Conversies naast de aankopen nog maar een klein deel tussenstappen (${opsomming(vervuilers.slice(0, 3).map((n) => `"${n}"`))}), tegen veel meer in ${maandTekst(blad.focusMaand)}. Evalueren, niet opnieuw instellen. Klaar als bevestigd is dat de kolom Conversies alleen aankopen telt`
    : waardeSchoon && tellingGemengd
    ? `De acties die geen aankoop zijn (${opsomming(herstelNamen.slice(0, 4).map((n) => `"${n}"`))}) uit de kolom Conversies halen: ${viaDoel.length > 0 ? `${opsomming(viaDoel.slice(0, 3).map((n) => `"${n}"`))} ${viaDoel.length === 1 ? "staat" : "staan"} in de instellingen al secundair en ${viaDoel.length === 1 ? "telt" : "tellen"} dus via een campagnedoel mee: het conversiedoel van de campagnes nalopen en alleen de aankoopactie laten tellen` : "op secundair zetten, of uit het conversiedoel van de campagnes halen"}${deelsZin}. Klaar als de kolom Conversies alleen aankopen telt`
    : uitAankopen && !waardeSchoon
    ? `De waarde die de aankoopactie meegeeft nalopen (de orderwaarde in de tag of in de import): ${aankoopRedenen[0] ?? "de waarde per aankoop is niet stabiel"}${tellingGemengd ? `; daarna de acties die geen aankoop zijn (${opsomming(vervuilers.slice(0, 3).map((n) => `"${n}"`))}) uit de kolom Conversies halen` : ""}. Klaar als de waarde per aankoop weer in de lijn van de andere maanden ligt`
    : waardeBruikbaar
    ? `De leads (${opsomming(verdeling!.leadActies.slice(0, 4).map((n) => `"${n}"`))}) secundair zetten voor de campagnes die op conversies bieden${opConversies.length > 0 ? ` (${opsomming(opConversies.slice(0, 3).map((n) => `"${n}"`))}${opConversies.length > 3 ? " en meer" : ""})` : ""}, of ze een waarde geven naar hun sluitkans${verkeerd.length > 0 ? `, en de status "verkeerd ingesteld" van ${opsomming(verkeerd.map((x) => `"${x.actie}"`))} oplossen` : ""}. Klaar als de kolom Conversies alleen verkopen telt (of leads met een waarde naar sluitkans)${verkeerd.length > 0 ? ` en geen actie meer op "verkeerd ingesteld" staat` : ""}`
    : null;
  // Jury maandrun 19 december 2026, punt 3: de ingreep hierboven noemt acties en campagnes bij naam en past niet in één
  // klantzin; bovenaan stond dan "de ingreep staat volledig in de actietabel". Dit is dezelfde ingreep in één zin.
  const kortKern = waardeSchoon && lijktAangepast ? "Nagaan of het conversiedoel van de campagnes al is aangepast, zodat de kolom Conversies alleen aankopen telt."
    : waardeSchoon && tellingGemengd ? "De acties die geen aankoop zijn uit de kolom Conversies halen, zodat daar alleen aankopen tellen."
    : uitAankopen && !waardeSchoon ? "De waarde die de aankoopactie meegeeft nalopen, zodat de waarde per aankoop weer klopt."
    : waardeBruikbaar ? `De leads secundair zetten of een waarde naar hun sluitkans geven${verkeerd.length > 0 ? ", en de melding \"verkeerd ingesteld\" oplossen" : ""}, zodat de kolom Conversies verkopen telt.`
    : verkeerd.length > 0 ? "De conversieacties op \"verkeerd ingesteld\" herstellen en daarna de primaire acties nalopen."
    : leads ? "De primaire conversieacties nalopen: leads en verkopen scheiden, en een leadwaarde die niet 0 is."
    : "De primaire conversieacties nalopen: één aankoopactie met de echte orderwaarde.";
  const klantKort = verdwenen.length > 0 ? `Eerst de ontbrekende conversies over ${maandTekst(blad.focusMaand)} binnenhalen; daarna de rest van de meting nalopen.` : kortKern;
  const herstel: KandidaatActie = {
    object: "Conversiemeting (account)",
    klantKort,
    ingreep: eerstImport + (concreet ?? (verkeerd.length > 0
      ? `De conversieacties op "verkeerd ingesteld" herstellen (${opsomming(verkeerd.map((x) => `"${x.actie}"`))}), dan de primaire acties${namen} nalopen: één leidende aankoopactie met de echte orderwaarde${leads ? ", leads en verkopen gescheiden" : ""}${buitenWebsite ? `, en verkopen buiten de website (${buitenWebsite}) terugzetten als die er zijn` : ""}`
      // Jury maandrun 18 december 2026 (webshop): leadteksten alleen als het account leads heeft.
      : leads
        ? `Primaire conversieacties${namen} nalopen: leads en verkopen scheiden, een leadwaarde die niet 0 is${buitenWebsite ? `, en verkopen buiten de website (${buitenWebsite}) terugzetten als die er zijn` : ""}`
        : `Primaire conversieacties${namen} nalopen: één leidende aankoopactie met de echte orderwaarde, en acties die geen aankoop zijn (winkelwagen, bekeken pagina's) uit de kolom Conversies${buitenWebsite ? `; verkopen buiten de website (${buitenWebsite}) terugzetten als die er zijn` : ""}`)),
    waarom: waardeSchoon && lijktAangepast ? `In ${maandTekst(blad.focusMaand)} telde de kolom Conversies naast aankopen veel tussenstappen; in de maanden erna veel minder: vermoedelijk al aangepast`
      : waardeSchoon && tellingGemengd ? "De kolom Conversies telt naast aankopen ook tussenstappen: bieden op conversies stuurt zo op tussenstappen; de waarde komt al uit aankopen"
      : waardeBruikbaar ? "De kolom Conversies telt leads en verkopen even zwaar: het bieden op conversies stuurt zo op leads van een paar tientjes naast orders van duizenden; de waarde komt al uit verkopen"
      : verdwenen.length > 0 ? `${opsomming(verdwenen.map((a) => `"${a.naam}"`))} leverde in ${maandTekst(blad.focusMaand)} niets, terwijl daar eerder het grootste deel van de conversiewaarde uit kwam: zonder die conversies zijn de waarde en de ROAS van de maand niet te lezen`
      : verkeerd.length > 0 ? "Primaire aankoopacties staan op \"verkeerd ingesteld\": de kolom Conversies en de waarde zijn geen betrouwbare stuurmaat"
      : lichten.telling === "rood" ? "De telling van de conversies is niet betrouwbaar: geen oordeel op conversies, CPA of ROAS tot dit hersteld is"
        : uitAankopen ? "De waarde per aankoop is niet stabiel genoeg om op ROAS te sturen"
        : "De waarde per conversie is niet stabiel genoeg om op ROAS te sturen",
    verwachtEffect: "ROAS en conversiewaarde worden bruikbaar als stuurmaat; geen bedrag te noemen",
    // Vraag 7: KAN de leerfase starten, niet "start".
    risico: "Een wijziging van de primaire acties kan de leerfase van slim bieden starten: buiten de piek doen",
    wanneer: lijktAangepast && waardeSchoon ? "nu" : wanneer,
    laag: lijktAangepast && waardeSchoon ? "evaluatie" : "meting",
    waaromNuZo: verkeerd.length > 0
      ? `Bevestigd (klantfeit): ${opsomming(verkeerd.map((x) => `"${x.actie}"`))} op "verkeerd ingesteld"`
      : acties
        ? `Uit de sync: ${acties.primair.length > 0 ? `primair tellen ${opsomming(acties.primair.slice(0, 4).map((n) => `"${n}"`))}` : "geen actieve primaire actie"}${acties.zonderWaarde.length > 0 ? `, waarvan zonder waarde ${opsomming(acties.zonderWaarde.map((n) => `"${n}"`))}` : ""}. Of een actie op "verkeerd ingesteld" staat, geeft de API niet: een vraag aan de klant`
        : ctx.conversieactiesBekend
          ? "De conversieacties staan in de instellingen, maar waarom de waarde per conversie zo schommelt, is niet uit de data te halen: een vraag aan de klant"
          : "Onbekend: welke conversieacties primair tellen en hoe ze binnenkomen (tag of GA4-import) weet alleen de klant; zie de vragen",
    conflicten: ["Na deze wijziging telt de kolom Conversies iets anders: lees het effect van andere acties niet over die overgang heen"],
    bijSucces: "Een kolom Conversies die verkopen met hun echte waarde telt: ROAS, de kosten per verkoop en slim bieden worden bruikbaar",
    bijMislukking: "De vorige primaire acties terugzetten; de analyse blijft dan niet op ROAS sturen, de schade is de leerfase",
    bewijs,
    // Welke acties primair tellen en of verkopen terugkomen, weet alleen de klant.
    wie: "Bureau, met de klant",
  };
  // Vraag 7 (C): de meetfix in drie stappen bij een rode uitkomst; bij oranje alleen het nalopen.
  // Een leidende verkoopactie met echte waarde bestaat al (waardeBruikbaar): geen nieuwe aankoopactie naast de oude (stap 2
  // en 3 van de meetfix), alleen de concrete herstelactie.
  // Review r11, punt 6: in de meetfix staat stap 1 op "nu" met het risico "verandert niet welke acties primair tellen". Dan
  // mag stap 1 ook alleen herstellen (de import, "verkeerd ingesteld", de tag nalopen); wat verandert welke acties
  // meetellen, gaat naar stap 3 (na de piek, met primairWanneer).
  const herstelKern = (verkeerd.length > 0
    ? `De conversieacties op "verkeerd ingesteld" herstellen (${opsomming(verkeerd.map((x) => `"${x.actie}"`))}), dan de primaire acties${namen} nalopen; nog niets wijzigen aan welke acties primair tellen`
    : `Primaire conversieacties${namen} nalopen: welke acties meetellen en of de tag ze goed telt; nog niets wijzigen aan welke acties primair tellen`);
  const herstelNu = eerstImport ? `${eerstImport}${herstelKern.charAt(0).toLowerCase()}${herstelKern.slice(1)}` : herstelKern;
  const primairAanvulling = `${leads ? ", met leads en verkopen gescheiden en een leadwaarde die niet 0 is" : ", en acties die geen aankoop zijn (winkelwagen, bekeken pagina's) uit de kolom Conversies"}${buitenWebsite ? `; verkopen buiten de website (${buitenWebsite}) terugzetten als die er zijn` : ""}`;
  gevolgen.kandidaatActies.push(...(uitkomst === "rood" && !waardeBruikbaar && !waardeSchoon ? meetfixActies(herstel, { naPiek, vandaag: ctx.vandaag ?? `${maandPlus(blad.focusMaand, 1)}-01`, herstelIngreep: herstelNu, primairAanvulling }) : [{ ...herstel, wanneer: uitkomst === "rood" && !naPiek ? "nu" : herstel.wanneer }]), ...aanvulling.acties);
  gevolgen.vragen.push(...aanvulling.vragen);
  // Vraag 7 (C) en vraag 1: de uitsluiting van de kapotte periode (bij slim bieden en een afgebakende storing) en de
  // handmatige cijfers bij een kapotte telling, als vraag.
  const slimBieden = (ctx.strategieen ?? []).some((c) => c.actief && ["max_conversies", "max_conversiewaarde", "doel_cpa", "doel_roas"].includes(c.strategie));
  if (uitkomst === "rood") gevolgen.vragen.push(...meetfixVragen({ tellingRood: lichten.telling === "rood", storing: breukRood || alarm.licht === "rood", slimBieden }));
  const redenen = [
    verdwenenZin,
    kanttekening,
    oorzaak,
    ...sig.rood,
    alarm.licht === "rood" ? `de conversies van ${maandTekst(blad.focusMaand)}${convFocus ? ` (${v(convFocus.id)})` : ""} vielen weg terwijl kosten en klikken gelijk bleven: ${alarm.reden}` : "",
    hoog && laag && verhouding > DREMPELS.metingMaxVerhouding ? `de hoogste waarde per conversie (${v(hoog.id)}) is meer dan drie keer de laagste (${v(laag.id)})` : "",
    // Vraag 9: ook onder de 15 conversies per maand; een waarde van nul bij conversies is een meting die wegviel.
    w.verdwenen.length > 0 ? `in ${w.verdwenen.map((p) => maandTekst(p.maand)).slice(0, 3).join(", ")} kwamen er conversies binnen zonder enige conversiewaarde (${w.verdwenen.slice(0, 3).map((p) => v(p.id)).join(", ")}), terwijl andere maanden wel waarde hadden` : "",
    med && w.diep.length > 0 ? `in ${w.diep.map((p) => maandTekst(p.maand)).slice(0, 3).join(", ")} viel de waarde per conversie ver onder de mediaan (${v(med.id)}) bij een normaal aantal conversies` : "",
    ...aankoopRedenen,
    waardeSchoon && lijktAangepast ? `vanaf ${naFocus} telt de kolom Conversies naast de aankopen nog maar weinig tussenstappen: de telling lijkt na ${maandTekst(blad.focusMaand)} al aangepast` : "",
    waardeSchoon && deelsAangepast ? `vanaf ${naFocus} telt ${opsomming(aangepast.slice(0, 3).map((n) => `"${n}"`))} veel minder mee naast de aankopen (lijkt al aangepast); ${opsomming(nogTellend.slice(0, 3).map((n) => `"${n}"`))} ${nogTellend.length === 1 ? "telt" : "tellen"} nog gewoon mee` : "",
    leadsEnOrders ? "leads en orders staan door elkaar in de kolom Conversies"
      : leads ? "de kolom Conversies telt leads met een vaste of lage waarde: de conversiewaarde is geen omzet" : "",
    breukRood ? "de breukdiagnose bevestigt een breuk in de focusmaand" : "",
    acties?.ga4EnTag ? "een GA4-import en een Google-tag tellen allebei primair mee (oranje: welke is leidend?)" : "",
  ].filter(Boolean);
  // Vraag 1: bij een kapotte waarde en een goede telling mag de omzet per conversie over de lange termijn als INDICATIE.
  // Niet bij een puur leadaccount (W telt niet): daar is de waarde per conversie een leadwaarde, geen omzet (review
  // correctheid, punt 1).
  const indicatie = lichten.telling !== "rood" && lichten.waarde !== "groen" && lichten.waardeTelt ? blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_AOV_OMZET) ?? null : null;
  const label = verdwenen.length > 0
    ? `de conversiewaarde van ${maandTekst(blad.focusMaand)} is niet te lezen: ${opsomming(verdwenen.map((a) => `"${a.naam}"`))}, eerder het grootste deel van de conversiewaarde, ${verdwenen.length === 1 ? "leverde" : "leverden"} in ${maandTekst(blad.focusMaand)} niets (${verdwenenVermoeden(verdwenen)})`
    // Hier is de uitkomst nooit groen (die keerde hierboven al terug).
    : waardeSchoon
      ? `${lichten.telling === "rood" ? "telling onbruikbaar om op te sturen" : tellingGemengd ? `telling gemengd (aankopen en tussenstappen in één kolom${lijktAangepast ? `; lijkt na ${maandTekst(blad.focusMaand)} al aangepast` : deelsAangepast ? `; deels al aangepast na ${maandTekst(blad.focusMaand)}` : ""})` : "telling nog niet zeker"}: de conversiewaarde komt vrijwel helemaal uit aankoopacties en is bruikbaar (ROAS op aankopen)`
    : waardeBruikbaar
      ? `telling gemengd (leads en verkopen in één kolom): conversies en CPA tellen leads en verkopen samen; de waarde komt sinds ${maandTekst(verdeling!.sinds)} vrijwel helemaal uit verkopen en is bruikbaar als ROAS op verkopen${verkeerd.length > 0 ? `; bevestigd: ${opsomming(verkeerd.map((x) => `"${x.actie}"`))} op "verkeerd ingesteld"` : ""}`
    : uitkomst === "rood"
    ? lichten.telling === "rood"
      ? verkeerd.length > 0 ? "telling en waardemeting onbruikbaar om op te sturen: oorzaak bevestigd, conversieacties verkeerd ingesteld" : "telling en waardemeting onbruikbaar om op te sturen"
      : lichten.telling === "onbekend" ? "waardemeting onbruikbaar om op te sturen; de telling is nog niet te beoordelen"
        : "waardemeting onbruikbaar om op te sturen; de telling kan wel (CPA en aantallen)"
    : lichten.telling === "groen" ? "telling bruikbaar; waardemeting nog niet te vertrouwen (ROAS alleen als richting)"
      : "meting in de gaten houden: telling en waarde nog niet zeker";
  return {
    regel: "A-01", detector: "meting", uitkomst,
    label,
    toelichting: `${(redenen.length > 0 ? redenen.join("; ") : laag && hoog ? `de waarde per conversie bleef over twaalf maanden tussen ${v(laag.id)} en ${v(hoog.id)}` : "geen rode oorzaak gevonden")}.${aankoopZin}${sp && !waardeSchoon ? ` Plaats van de focusmaand: ${v(sp.plaatsId)}.` : ""}${lichtZin}${indicatie ? ` Indicatie, geschat en geen meting: omzet per conversie over de lange termijn ${v(indicatie.id)}.` : ""}${actieZin}${sigZin}${batchZin}`.replace(/^./, (c) => c.toUpperCase()),
    bewijs: [...(indicatie ? [...bewijs, indicatie.id] : bewijs), ...aankoopBewijs], zekerheid: uitkomst === "rood" ? "hoog" : "middel", lichten, ...aankoopVeld, ...(kanttekening ? { kanttekeningTelling: kanttekening } : {}),
    ...(waardeBruikbaar ? { waardeUitVerkopenSinds: verdeling!.sinds } : {}), ...(batch ? { waardeVoorlopig: true } : {}), gevolgen,
  };
}

const LICHT_NAAM: Record<Licht, string> = { groen: "groen", oranje: "oranje", rood: "rood", onbekend: "onbekend" };

// ── Breuk of schommeling (A-02) ─────────────────────────────────────────────

/** Een definitiebreuk (uit de kolom, erbij of weg), uit een lijst uitgehaalde acties of uit definitieBreuken. */
const definitieGebroken = (b: readonly UitKolomGehaald[] | DefinitieBreuken): boolean => (Array.isArray(b) ? b.length > 0 : heeftDefinitieBreuk(b as DefinitieBreuken));

/** De ids van de aantallen per actie (BASIS_CA_AANTAL) die meetbreukZin noemt, voor het bewijs. */
function meetbreukIds(breuken: readonly UitKolomGehaald[] | DefinitieBreuken, blad: FeitenBlad): string[] {
  if (Array.isArray(breuken)) return [];
  const namen = new Set([...(breuken as DefinitieBreuken).uitgehaald, ...(breuken as DefinitieBreuken).weg, ...(breuken as DefinitieBreuken).erbij, ...(breuken as DefinitieBreuken).gehalveerd].map((x) => x.naam));
  return blad.feiten.filter((f) => f.niveau === "conversieactie" && f.basis === BASIS_CA_AANTAL && namen.has(f.naam)).map((f) => f.id);
}

/**
 * De zin over de definitiebreuken van de kolom Conversies (jury 12 december, verbeterpunt 3; jury 17 december, fout b en
 * verbeterpunt 2): wat eruit ging en wat erbij kwam, elk met de maand en het aantal (BASIS_CA_AANTAL op het blad), en een
 * grote actie die halveerde. Leeg zonder breuk en zonder halvering. Ook met alleen een lijst uitgehaalde acties (oudere
 * aanroepers): dan zonder aantallen.
 */
function meetbreukZin(breuken: readonly UitKolomGehaald[] | DefinitieBreuken, blad?: FeitenBlad): string {
  const b: DefinitieBreuken = Array.isArray(breuken) ? { uitgehaald: [...breuken], erbij: [], weg: [], gehalveerd: [], gelijk: null } : breuken as DefinitieBreuken;
  const vjM = blad ? maandPlus(blad.focusMaand, -12) : "";
  const aantal = (naam: string, periode: string): string => {
    const f = blad?.feiten.find((x) => x.niveau === "conversieactie" && x.basis === BASIS_CA_AANTAL && x.naam === naam && x.periode === periode);
    return f ? v(f.id) : "";
  };
  const delen: string[] = [];
  if (b.uitgehaald.length > 0) {
    delen.push(`${opsomming(b.uitgehaald.map((x) => { const a = aantal(x.naam, vjM); return `"${x.naam}"${a ? ` (in ${maandTekst(vjM)} ${a})` : ""}`; }))} ${b.uitgehaald.length === 1 ? "telt" : "tellen"} sinds ${opsomming([...new Set(b.uitgehaald.map((x) => maandTekst(x.vanaf)))])} niet meer in de kolom Conversies (wel in alle conversies: uit de kolom gehaald, geen stille meting)`);
  }
  if (b.weg.length > 0) {
    delen.push(`${opsomming(b.weg.map((x) => { const a = aantal(x.naam, vjM); return `"${x.naam}"${a ? ` (in ${maandTekst(vjM)} ${a})` : ""}`; }))} ${b.weg.length === 1 ? "telt" : "tellen"} nu niet meer mee`);
  }
  if (b.erbij.length > 0 && blad) {
    const erbijTekst = (x: DefinitieBreuken["erbij"][number]) => { const a = aantal(x.naam, blad.focusMaand); return `"${x.naam}" sinds ${maandTekst(x.vanaf)}${a ? ` (in ${maandTekst(blad.focusMaand)} ${a})` : ""}`; };
    const nieuw = b.erbij.filter((x) => !x.eerder), weer = b.erbij.filter((x) => !!x.eerder);
    if (nieuw.length > 0) delen.push(`erbij gekomen: ${opsomming(nieuw.map(erbijTekst))}`);
    // Review 17 december 2026: een actie die al eerder conversies had en alleen in de maand vorig jaar niets, is niet "erbij gekomen".
    if (weer.length > 0) delen.push(`weer meegeteld (in ${maandTekst(vjM)} zonder conversies, eerder wel): ${opsomming(weer.map((x) => `${erbijTekst(x)}, daarvoor laatst in ${maandTekst(x.eerder!)}`))}`);
  }
  if (b.gehalveerd.length > 0 && blad) {
    delen.push(`binnen dezelfde definitie ${b.gehalveerd.length === 1 ? "halveerde" : "halveerden"} ${opsomming(b.gehalveerd.map((x) => { const a = aantal(x.naam, vjM), c = aantal(x.naam, blad.focusMaand); return `"${x.naam}"${a && c ? ` (van ${a} naar ${c})` : ""}`; }))}`);
  }
  return delen.join("; ");
}

/**
 * De conversieactie die in `maand` meer dan de helft van de conversiewaarde draagt (CONVERSIEACTIE_HOOFD_MIN_AANDEEL) en in
 * de `basis` maanden ervoor geen conversies en geen waarde had: een nieuwe waardedrager. Null zonder actierijen of zonder
 * zo'n actie. Puur (jury maandrun 17 december 2026, fout c).
 */
export function nieuweWaardedrager(actieMaanden: readonly Rij[] | null | undefined, maand: string, basis: number): string | null {
  if (!actieMaanden || actieMaanden.length === 0) return null;
  const van = maandPlus(maand, -basis);
  const nu = new Map<string, number>(), eerder = new Map<string, number>();
  for (const r of actieMaanden) {
    const m = String(r.month ?? "").slice(0, 7), naam = String(r.conversion_action_name ?? "").trim();
    if (!naam) continue;
    const w = Number(r.conversions_value) || 0, c = Number(r.conversions) || 0;
    if (m === maand) nu.set(naam, (nu.get(naam) ?? 0) + w);
    else if (m >= van && m < maand) eerder.set(naam, (eerder.get(naam) ?? 0) + Math.abs(w) + Math.abs(c));
  }
  const totaal = [...nu.values()].reduce((a, x) => a + x, 0);
  if (!(totaal > 0)) return null;
  const [naam, w] = [...nu.entries()].sort((a, b) => b[1] - a[1])[0];
  if ((w / totaal) * 100 <= CONVERSIEACTIE_HOOFD_MIN_AANDEEL) return null;
  return (eerder.get(naam) ?? 0) > 0 ? null : naam;
}

export function diagnoseBreuk(blad: FeitenBlad, breuken: readonly UitKolomGehaald[] | DefinitieBreuken = [], actieMaanden: readonly Rij[] | null = null): Concept[] {
  const metrieken: Metriek[] = ["conversies", "waarde", "aov"];
  const spreidingen = metrieken.map((m) => blad.spreiding.find((s) => s.metriek === m)).filter((s): s is NonNullable<typeof s> => !!s);
  if (spreidingen.length === 0) {
    return [nietBeoordeeld("breuk", "A-02", "breuk of schommeling niet te beoordelen", "Minder dan zes maanden in de reeks: geen spreiding.")];
  }
  const uitschieters = spreidingen.map((s) => {
    const richting = s.plaats === 1 ? -1 : s.plaats === s.van ? 1 : 0;
    const yoy = accountFeit(blad, s.metriek, "yoy");
    const bevestigd = richting !== 0 && yoy !== null && Math.sign(yoy.waarde) === richting && Math.abs(yoy.waarde) >= DREMPELS.breukMinJaarAfwijking;
    return { s, richting, yoy, bevestigd };
  });
  const uit: Concept[] = [];
  const bevestigd = uitschieters.filter((u) => u.bevestigd);
  const zonderJaar = uitschieters.filter((u) => u.richting !== 0 && !u.yoy);
  const plaatsen = uitschieters.map((u) => u.s.plaatsId);
  if (bevestigd.length > 0) {
    uit.push({
      regel: "A-02", detector: "breuk", uitkomst: "rood",
      label: "breuk: de focusmaand valt buiten de spreiding van twaalf maanden en wijkt af van vorig jaar",
      toelichting: bevestigd.map((u) => `${v(u.s.plaatsId)}; tegen vorig jaar ${v(u.yoy!.id)}`).join(". "),
      bewijs: [...bevestigd.map((u) => u.s.plaatsId), ...ids(...bevestigd.map((u) => u.yoy))], zekerheid: "middel",
      gevolgen: { ...leeg(), vragen: ["Wat veranderde er in de focusmaand aan de conversieacties, de tag of de waarde?"] },
    });
  } else {
    const gevolgen = leeg();
    gevolgen.verboden.push("geen_woord_breuk");
    // Jury maandrun 12 december 2026, verbeterpunt 3: loopt de reeks over een actie die uit de kolom Conversies is
    // gehaald, dan is de rangorde over twaalf maanden niet vergelijkbaar: geen groene "schommeling", maar oranje met de reden.
    const meetbreuk = definitieGebroken(breuken) ? meetbreukZin(breuken, blad) : "";
    uit.push({
      regel: "A-02", detector: "breuk", uitkomst: zonderJaar.length > 0 || meetbreuk ? "oranje" : "groen",
      label: zonderJaar.length > 0 ? "uitschieter zonder vorig jaar: geen breuk vast te stellen"
        : meetbreuk ? "de reeks van twaalf maanden loopt over een meetbreuk: de rangorde van de conversies is niet vergelijkbaar"
        : "schommeling binnen de spreiding van twaalf maanden, geen breuk",
      toelichting: `${plaatsen.map(v).join("; ")}.${zonderJaar.length > 0 ? " Dezelfde maand vorig jaar staat niet in de data." : ""}${meetbreuk ? ` Niet vergelijkbaar: ${meetbreuk}.` : ""}`,
      bewijs: [...plaatsen, ...ids(...uitschieters.map((u) => u.yoy)), ...(meetbreuk ? meetbreukIds(breuken, blad) : [])], zekerheid: "hoog", gevolgen,
    });
  }

  // Niveausprong (review R20: met een minimale grootte): drie maanden op rij ver boven of onder de
  // mediaan van de zes maanden ervoor. In de run: de waarde per conversie juli-oktober 2026.
  for (const metriek of ["aov"] as Metriek[]) {
    const reeks = accountReeks(blad, metriek);
    const B = DREMPELS.niveausprongBasisMaanden, N = DREMPELS.niveausprongMaanden, F = DREMPELS.niveausprongFactor;
    // De laatste reeks sprongen telt, vanaf haar eerste maand (juli, niet augustus, als juli-oktober springt).
    let sprong: { start: number; richting: 1 | -1 } | null = null;
    let vorige = -2;
    for (let i = B; i + N <= reeks.length; i++) {
      const basis = median(reeks.slice(i - B, i).map((p) => p.waarde));
      if (basis === null || basis <= 0) continue;
      const blok = reeks.slice(i, i + N);
      const richting = blok.every((p) => p.waarde >= basis * F) ? 1 : blok.every((p) => p.waarde <= basis / F) ? -1 : 0;
      if (richting === 0) continue;
      if (!(sprong && vorige === i - 1 && sprong.richting === richting)) sprong = { start: i, richting };
      vorige = i;
    }
    if (sprong) {
      const blok = reeks.slice(sprong.start, sprong.start + N);
      // Jury maandrun 17 december 2026, fout c: eerst de verdeling per conversieactie. Draagt een NIEUWE actie (geen
      // conversies en geen waarde in de zes maanden ervoor) meer dan de helft van de waarde in de eerste maand van de
      // sprong, dan is de oorzaak in de data te zien: een meetbreuk, geen vraag aan de klant.
      const nieuw = nieuweWaardedrager(actieMaanden, blok[0].maand, B);
      if (nieuw) {
        const aandeel = blad.feiten.find((f) => f.niveau === "conversieactie" && f.basis === BASIS_CA_WAARDE && f.naam === nieuw && f.periode === blok[0].maand) ?? null;
        uit.push({
          regel: "A-02", detector: "breuk", uitkomst: "oranje",
          label: `niveausprong in de waarde per conversie vanaf ${maandTekst(blok[0].maand)}: een meetbreuk, de nieuwe conversieactie "${nieuw}" telt sinds ${maandTekst(blok[0].maand)} mee en draagt de waarde`,
          toelichting: `${blok.map((p) => v(p.id)).join(", ")}: elk ${sprong.richting > 0 ? "meer dan drie keer boven" : "minder dan een derde van"} de mediaan van de zes maanden ervoor. "${nieuw}" had in de zes maanden ervoor geen conversies en geen waarde, en bracht in ${maandTekst(blok[0].maand)} ${aandeel ? `${v(aandeel.id)} van de conversiewaarde` : "meer dan de helft van de conversiewaarde"}: de waarde per conversie meet sindsdien iets anders (vergelijk niet over ${maandTekst(blok[0].maand)} heen).`,
          bewijs: [...blok.map((p) => p.id), ...ids(aandeel)], zekerheid: "hoog",
          gevolgen: leeg(),
        });
        continue;
      }
      uit.push({
        regel: "A-02", detector: "breuk", uitkomst: "oranje",
        label: `niveausprong in de waarde per conversie vanaf ${maandTekst(blok[0].maand)}: een vraag, geen oorzaak`,
        toelichting: `${blok.map((p) => v(p.id)).join(", ")}: elk ${sprong.richting > 0 ? "meer dan drie keer boven" : "minder dan een derde van"} de mediaan van de zes maanden ervoor.`,
        bewijs: blok.map((p) => p.id), zekerheid: "middel",
        gevolgen: { ...leeg(), vragen: [`Wat veranderde er rond ${maandTekst(blok[0].maand)} aan de conversieacties of hun waarde?`] },
      });
    }
  }
  return uit;
}

// ── Mix per campagnetype (G-02) ─────────────────────────────────────────────

export function diagnoseMix(blad: FeitenBlad, breuken: readonly UitKolomGehaald[] | DefinitieBreuken = []): Concept {
  // Jury 12 december, verbeterpunt 3: jaar op jaar ook op gelijke definitie, als er een actie uit de kolom is gehaald.
  const gelijk = blad.feiten.find((f) => f.niveau === "account" && f.metriek === "conversies" && f.relatie === "yoy" && f.basis === BASIS_YOY_GELIJKE_DEFINITIE && f.periode === blad.focusMaand) ?? null;
  const halvering = !definitieGebroken(breuken) ? meetbreukZin(breuken, blad) : "";
  const gelijkZin = gelijk && definitieGebroken(breuken) ? ` Jaar op jaar loopt over een meetbreuk (${meetbreukZin(breuken, blad)}); op gelijke definitie ${v(gelijk.id)}.`
    // Jury 17 december: een grote actie die halveerde, ook zonder definitiebreuk.
    : halvering ? ` ${halvering.charAt(0).toUpperCase()}${halvering.slice(1)}.` : "";
  const breukBewijs = gelijkZin ? meetbreukIds(breuken, blad) : [];
  // Jury maandrun 18 december 2026, punt 7: bij een account dat (vrijwel) één campagnetype is, is "zit in dat type, niet breed
  // over het account" een tautologie; dan de ontleding per campagne. En een type dat omgebouwd is (oude campagnes gestopt,
  // nieuwe van hetzelfde type erbij, detectoren-rendement.ts), daalt niet: per type is dat een vergelijking tussen andere
  // campagnes. Vervangen campagnes worden per campagne samengevoegd.
  const kostenTypes = typeAandelen(blad);
  const grootsteType = [...kostenTypes].sort((a, b) => b.waarde - a.waarde)[0] ?? null;
  const eenTypeAccount = grootsteType && grootsteType.waarde >= DREMPELS.mixEenTypeKostenAandeel ? grootsteType : null;
  const ombouw = herstructureringen(campagneMaandenUitBlad(blad), blad.focusMaand);
  const omgebouwd = ombouw.filter(isOmgebouwd);
  for (const [relatie, basis, woord] of [["yoy", BASIS_MIX_YOY, "jaar op jaar"], ["mom", BASIS_MIX_MOM, "maand op maand"]] as const) {
    const acc = accountFeit(blad, "conversies", relatie);
    const aandelen = blad.feiten.filter((f) => f.niveau === "campagnetype" && f.metriek === "conversies" && f.relatie === "aandeel" && f.basis === basis);
    if (!acc || aandelen.length === 0) continue;
    const gesorteerd = [...aandelen].sort((a, b) => b.waarde - a.waarde);
    const drager = gesorteerd[0];
    const richtingNu = acc.waarde < 0 ? "daling" : "stijging";
    if (eenTypeAccount) {
      const perCampagne = mixPerCampagne(blad, relatie === "yoy" ? maandPlus(blad.focusMaand, -12) : maandPlus(blad.focusMaand, -1), ombouw, acc.waarde < 0);
      // Review van 19 december 2026, punt 11: draagt één campagne (met haar voorganger) het grootste deel van de verandering,
      // dan is het geen marktbeweging: oranje en de rem op markttaal, zoals bij één type in een account met meer types.
      const eenCampagne = perCampagne.drager && perCampagne.dragerAandeel >= DREMPELS.mixEenTypeMinAandeel ? perCampagne.drager : null;
      const gevolgen = leeg();
      if (eenCampagne) gevolgen.verboden.push("geen_markt_zonder_typeontleding");
      return {
        regel: "G-02", detector: "mix", uitkomst: eenCampagne ? "oranje" : "groen",
        label: eenCampagne
          ? `de ${richtingNu} van de conversies ${woord} zit vooral in "${eenCampagne}" (het account is vrijwel één campagnetype, ${eenTypeAccount.naam}, dus per campagne ontleed; geen marktbeweging)`
          : `de ${richtingNu} van de conversies ${woord}: het account is vrijwel één campagnetype (${eenTypeAccount.naam}), dus per campagne ontleed, niet per type`,
        toelichting: `Conversies ${v(acc.id)}; kosten ${eenTypeAccount.naam} ${v(eenTypeAccount.id)}.${perCampagne.tekst ? ` Per campagne: ${perCampagne.tekst}.` : ""}${relatie === "yoy" ? gelijkZin : ""}`,
        bewijs: [acc.id, eenTypeAccount.id, ...perCampagne.bewijs, ...(relatie === "yoy" ? [...ids(gelijk), ...breukBewijs] : [])], zekerheid: "middel", gevolgen,
        ...(eenCampagne ? { mixDrager: { campagne: eenCampagne, richting: richtingNu } } : {}),
      };
    }
    const ombouwDrager = omgebouwd.find((h) => h.type === drager.naam.toUpperCase());
    if (ombouwDrager && drager.waarde >= DREMPELS.mixEenTypeMinAandeel) {
      return {
        regel: "G-02", detector: "mix", uitkomst: "groen",
        label: `de ${richtingNu} van de conversies ${woord} in ${drager.naam} is een ombouw: gestopte campagnes vervangen door nieuwe van hetzelfde type, dus per type geen daling of stijging te lezen`,
        toelichting: `Conversies van het account ${v(acc.id)}; ${drager.naam} draagt ${v(drager.id)}. Omgebouwd: ${ombouwDrager.paren.slice(0, 4).map((p) => `"${p.nieuw}" vervangt ${opsomming(p.oud.slice(0, 2).map((o) => `"${o}"`))}`).join("; ")}.${relatie === "yoy" ? gelijkZin : ""}`,
        bewijs: [acc.id, drager.id, ...(relatie === "yoy" ? [...ids(gelijk), ...breukBewijs] : [])], zekerheid: "middel", gevolgen: leeg(),
      };
    }
    // Een tegenbeweging telt pas in de toelichting als ze zelf van betekenis is; "één type" hangt alleen
    // aan de drager. Eerst was elke tegenbeweging genoeg: Search -50%, Shopping -52% en Display +2% van
    // de daling heette "zit vooral in Shopping, niet breed", en de poort haalde een terechte
    // marktverklaring weg (review B2).
    const tegen = aandelen.filter((f) => f.waarde <= -DREMPELS.mixTegenbewegingMinAandeel);
    const eenType = drager.waarde >= DREMPELS.mixEenTypeMinAandeel;
    const richting = acc.waarde < 0 ? "daling" : "stijging";
    // De CPC van het account tegen die van de types: een sprong die in geen type zit, is mix.
    const cpcAcc = accountFeit(blad, "cpc", relatie);
    const cpcTypes = aandelen.map((f) => feit(blad, { niveau: "campagnetype", naam: f.naam, metriek: "cpc", relatie })).filter((f): f is BladFeit => !!f);
    const bewijs = [acc.id, ...gesorteerd.map((f) => f.id), ...ids(cpcAcc), ...cpcTypes.map((f) => f.id)];
    if (!eenType) {
      return {
        regel: "G-02", detector: "mix", uitkomst: "groen", label: `de ${richting} van de conversies ${woord} is breed over de campagnetypes`,
        toelichting: `Conversies ${v(acc.id)}; aandeel per type: ${gesorteerd.map((f) => `${f.naam} ${v(f.id)}`).join(", ")}.${relatie === "yoy" ? gelijkZin : ""}`, bewijs: relatie === "yoy" ? [...bewijs, ...ids(gelijk), ...breukBewijs] : bewijs, zekerheid: "middel", gevolgen: leeg(),
      };
    }
    const gevolgen = leeg();
    gevolgen.verboden.push("geen_markt_zonder_typeontleding");
    return {
      regel: "G-02", detector: "mix", uitkomst: "oranje",
      label: `de ${richting} van de conversies ${woord} zit vooral in ${drager.naam}, niet breed over het account (geen marktbeweging)`,
      toelichting: `Conversies ${v(acc.id)}; ${drager.naam} draagt ${v(drager.id)}${tegen.length > 0 ? `, terwijl ${tegen.map((f) => `${f.naam} ${v(f.id)}`).join(", ")} de andere kant op ging` : ""}.${cpcAcc && cpcTypes.length > 0 ? ` CPC ${woord}: account ${v(cpcAcc.id)}, per type ${cpcTypes.map((f) => `${f.naam} ${v(f.id)}`).join(", ")}.` : ""}${relatie === "yoy" ? gelijkZin : ""}`,
      bewijs: relatie === "yoy" ? [...bewijs, ...ids(gelijk), ...breukBewijs] : bewijs, zekerheid: "hoog", gevolgen,
    };
  }
  return nietBeoordeeld("mix", "G-02", "mix per campagnetype niet te ontleden", "Geen campagnecijfers voor dezelfde maand vorig jaar of de maand ervoor.");
}

/**
 * De ontleding per campagne (jury maandrun 18 december 2026, punt 7): per campagne de conversies nu en in de basismaand, met
 * een vervangen campagne samengevoegd met haar opvolger (herstructureringen). Hooguit drie, de grootste bijdrage in de
 * richting van het account eerst. Alleen verwijzingen naar bestaande feiten.
 */
function mixPerCampagne(blad: FeitenBlad, basisMaand: string, ombouw: readonly Herstructurering[], daling: boolean): { tekst: string; bewijs: string[]; drager: string | null; dragerAandeel: number } {
  const conv = (naam: string, periode: string) => blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "conversies" && f.relatie === "waarde" && !f.basis && !f.campagne && f.periode === periode) ?? null;
  const vervangt = new Map<string, string[]>();
  for (const h of ombouw) for (const p of h.paren) vervangt.set(p.nieuw, [...(vervangt.get(p.nieuw) ?? []), ...p.oud]);
  const opgenomen = new Set([...vervangt.values()].flat());
  const namen = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "conversies" && f.relatie === "waarde" && !f.basis && !f.campagne && (f.periode === blad.focusMaand || f.periode === basisMaand)).map((f) => f.naam))]
    .filter((n) => !opgenomen.has(n));
  const groepen = namen.map((naam) => {
    const oud = vervangt.get(naam) ?? [];
    const nu = conv(naam, blad.focusMaand);
    const toen = [conv(naam, basisMaand), ...oud.map((o) => conv(o, basisMaand))].filter((f): f is BladFeit => !!f);
    const delta = (nu?.waarde ?? 0) - toen.reduce((a, f) => a + f.waarde, 0);
    return { naam, oud, nu, toen, delta };
  }).filter((g) => Math.abs(g.delta) > 0).sort((a, b) => (daling ? a.delta - b.delta : b.delta - a.delta));
  const top = groepen.slice(0, 3);
  // Het aandeel van de grootste groep in de netto verandering van het account (alleen in de richting van het account).
  const netto = groepen.reduce((a, g) => a + g.delta, 0);
  const dragerAandeel = top[0] && netto !== 0 && Math.sign(top[0].delta) === Math.sign(netto) && (daling ? netto < 0 : netto > 0) ? (top[0].delta / netto) * 100 : 0;
  return {
    drager: top[0]?.naam ?? null, dragerAandeel,
    tekst: top.map((g) => `"${g.naam}"${g.oud.length > 0 ? ` (vervangt ${opsomming(g.oud.slice(0, 2).map((o) => `"${o}"`))}, samen genomen)` : ""}: ${g.nu ? v(g.nu.id) : "geen conversies"} tegen ${g.toen.length > 0 ? g.toen.map((f) => v(f.id)).join(" plus ") : "nog niet actief"}`).join("; "),
    bewijs: top.flatMap((g) => ids(g.nu, ...g.toen)),
  };
}

// ── Aanbod (S-02) ───────────────────────────────────────────────────────────

export function diagnoseAanbod(blad: FeitenBlad, wanneer: string): Concept[] {
  const uit: Concept[] = [];
  // De grootste krimp eerst.
  const dalers = blad.feiten.filter((f) => f.basis === BASIS_GESCHIKT_VERSCHIL && f.periode === blad.focusMaand && f.waarde <= -DREMPELS.aanbodMinDaling)
    .sort((a, b) => a.waarde - b.waarde);
  const geraakt: Array<{ naam: string; bewijs: string[]; tekst: string }> = [];
  for (const d of dalers) {
    const c = { niveau: "campagne" as const, naam: d.naam };
    const isNu = feit(blad, { ...c, metriek: "is", relatie: "waarde" });
    const isEerder = [1, 2, 3].map((i) => feit(blad, { ...c, metriek: "is", relatie: "waarde", periode: maandPlus(blad.focusMaand, -i) })).filter((f): f is BladFeit => !!f);
    const isMed = median(isEerder.map((f) => f.waarde));
    const budget = feit(blad, { ...c, metriek: "is_budget", relatie: "waarde" });
    const kostenMom = feit(blad, { ...c, metriek: "kosten", relatie: "mom" });
    // De IS bleef gelijk of steeg en het budget remde niet: concurrentie en budget verklaren het niet.
    if (!isNu || isMed === null || isNu.waarde < isMed - 1) continue;
    if (budget && budget.waarde >= DREMPELS.aanbodMaxBudgetverlies) continue;
    if (kostenMom && kostenMom.waarde > 0) continue;
    geraakt.push({
      naam: d.naam, bewijs: [d.id, ...ids(isNu, budget, kostenMom)],
      tekst: [`geschikte vertoningen ${v(d.id)}`, `vertoningsaandeel ${v(isNu.id)}`, budget ? `verloren op budget ${v(budget.id)}` : "", kostenMom ? `kosten ${v(kostenMom.id)}` : ""].filter(Boolean).join(", "),
    });
  }
  if (geraakt.length > 0) {
    const namen = geraakt.map((g) => g.naam);
    uit.push({
      regel: "S-02", detector: "aanbod", uitkomst: "rood",
      label: "het aantal veilingen waarvoor de campagne in aanmerking kwam kromp; vertoningsaandeel en budget verklaren dat niet",
      toelichting: geraakt.map((g) => `"${g.naam}": ${g.tekst}`).join("; "),
      bewijs: geraakt.flatMap((g) => g.bewijs), zekerheid: "middel", campagnes: namen,
      gevolgen: {
        ...leeg(),
        verboden: ["geen_markt_zonder_typeontleding"],
        vragen: ["Is er rond deze maanden iets veranderd aan de Shopping-opzet (nieuwe campagnes, prioriteit, uitsluitingen) of aan de productfeed?"],
        // Eén actie voor de hele krimp: het is één opzet (prioriteit, uitsluitingen, catch-campagnes).
        kandidaatActies: geraakt.slice(0, 1).map((g): KandidaatActie => ({
          object: g.naam,
          ingreep: `Shopping-opzet nalopen${namen.length > 1 ? ` (ook ${namen.slice(1, 3).join(", ")})` : ""}: uitsluitingen, prioriteit en productgroepen, en of nieuwe campagnes ernaast het verkeer overnemen; daarna de productstatus in Merchant Center`,
          waarom: "De geschikte vertoningen kromp terwijl vertoningsaandeel en budget het niet verklaren",
          verwachtEffect: "Meer veilingen waarvoor de campagne in aanmerking komt; richting omhoog, geen bedrag",
          risico: "Een structuurwijziging midden in de piek verstoort de vergelijking: eerst nalopen, daarna ingrijpen",
          wanneer,
          laag: "feed",
          waaromNuZo: "Onbekend: of er nieuwe campagnes, uitsluitingen of feedwijzigingen kwamen; zie de vraag over de Shopping-opzet",
          conflicten: ["Een catch- of nieuwe campagne ernaast dingt naar hetzelfde verkeer: hun prioriteiten samen nalopen, niet één los wijzigen"],
          bijSucces: "De campagne komt weer in aanmerking voor de veilingen die ze verloor",
          bijMislukking: "Nalopen verandert niets aan de opzet; krimpt het aanbod verder, dan de productstatus in Merchant Center",
          bewijs: geraakt.flatMap((x) => x.bewijs),
        })),
      },
    });
  }
  return uit;
}

// ── Budget (A-13, A-14) ─────────────────────────────────────────────────────

export interface BudgetOpties {
  /** De meetlichten (vraag 1): opschalen alleen bij een groene telling, op ROAS alleen bij een groene waarde. */
  lichten: MeetLichten;
  leads: boolean;
  wanneer: string;
  /** Campagnes met een budgetwijziging in de geladen geschiedenis (vanaf de focusmaand); null: niet geladen (vraag 15). */
  budgetGewijzigd?: ReadonlySet<string> | null;
  afspraken?: readonly Afspraak[] | null;
  /** Is er een remarketingcampagne? Voor de route "retargeting" als geen campagne het geld kan hebben (vraag 15). */
  heeftRemarketing?: boolean | null;
  /** PMax-zoektermen met conversies die als zoekwoord in geen Search-campagne staan (BASIS_PMAX_KANS_TERMEN; vraag 15). */
  kansTermen?: BladFeit | null;
  /**
   * Jury maandrun 18 december 2026, punt 4: de drie campagnes met de meeste GEMETEN VERKOPEN in het verkoopvenster (kansen.ts,
   * rendementOpVerkopen) met hun ROAS op verkopen, en de onderkant van break-even (ROAS bij de bovenkant van de margeband, of
   * break-even bij de marge van de klant). Zo'n campagne die meer dan DREMPELS.budgetTopVerliesMin procent op budget verliest
   * en niet onder die onderkant zit, heet nooit "geen kans": ze krijgt een kans gemeten op verkopen. Weggelaten: zoals voorheen.
   */
  topVerkopen?: ReadonlyArray<{ campagne: string; verkopen: number; roas: number | null }> | null;
  breakEvenOnder?: number | null;
  /**
   * Review van 19 december 2026, punt 9: break-even zelf (de marge van de klant, of de aangenomen marge: de bovenkant van de
   * band). Een topcampagne onder deze grens, of met minder dan DREMPELS.kansMinVerkopen verkopen, ligt "rond break-even": dan
   * zekerheid laag en dat in de tekst, zoals de kansen. Weggelaten: alleen de verkopen tellen.
   */
  breakEven?: number | null;
}

/**
 * A-13, herschreven op de lat van de beslisbomen (pakket 2): eigenaar, vraag 10 (opschalen alleen als het doel gehaald
 * wordt EN er ruimte is: opschaalKans), vraag 11 (de lat: latVoor, nooit de account-CPA, die bij één campagne altijd
 * "goed genoeg" zei), vraag 12 (stappen van hooguit 20%, 14 dagen ertussen) en vraag 15 (waar het geld vandaan komt:
 * herverdeling). Alleen bij een groene telling (vraag 1); A-14 (doet niet mee) ongewijzigd.
 */
export function diagnoseBudget(blad: FeitenBlad, opts: BudgetOpties): Concept[] {
  const { lichten, leads, wanneer } = opts;
  const campagnes = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "is_budget" && f.relatie === "waarde" && f.periode === blad.focusMaand).map((f) => f.naam))];
  const metIs = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "is" && f.relatie === "waarde" && f.periode === blad.focusMaand).map((f) => f.naam))];
  if (campagnes.length === 0 && metIs.length === 0) {
    return [nietBeoordeeld("budget", "A-13", "budgetbeperking niet te beoordelen", "Geen vertoningsaandeel per campagne in de focusmaand.")];
  }
  const drie = `${maandPlus(blad.focusMaand, -2)}..${blad.focusMaand}`;
  const camp = (naam: string, metriek: Metriek, periode: string, basis?: string) =>
    blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === metriek && f.relatie === "waarde" && f.periode === periode && (basis ? f.basis === basis : !f.basis)) ?? null;
  const klantDoel = (metriek: "cpa" | "roas") => blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_DOEL && f.metriek === metriek && f.relatie === "waarde") ?? null;
  const waardeGroen = lichten.waarde === "groen";
  // Punt 6 (jury 18 december 2026): een schone aankoopwaarde naast een gemengde telling geeft geen orderwaarde per conversie.
  const band = bandBij(blad, bruikbareAov(blad, waardeGroen && !(lichten.waardeSchoon && lichten.telling !== "groen"))).boven;
  const dagen = Number(laatsteDag(blad.focusMaand).slice(8));
  type BudgetRij = { naam: string; bewijs: string[]; tekst: string; reden?: string; lat?: Lat; cpa: number | null; roas: number | null; budgetverlies?: number | null; conversiesPerMaand?: number | null; onzeker?: boolean };
  const kans: BudgetRij[] = [];
  const geenKans: BudgetRij[] = [];
  // Punt 4 (jury 18 december 2026): een topcampagne op gemeten verkopen met groot budgetverlies is nooit "geen kans".
  const topKans: Array<BudgetRij & { rond: boolean }> = [];
  const top3 = [...(opts.topVerkopen ?? [])].sort((a, b) => b.verkopen - a.verkopen || a.campagne.localeCompare(b.campagne)).slice(0, 3);
  const topOpVerkopen = (naam: string, verlies: number): boolean => {
    const t = top3.find((x) => x.campagne.trim().toLowerCase() === naam.trim().toLowerCase());
    if (!t || verlies <= DREMPELS.budgetTopVerliesMin || t.roas === null) return false;
    // Niet onder de onderkant van break-even (dan is opschalen verlies bij elke marge in de band); zonder break-even geen kans.
    return opts.breakEvenOnder != null && t.roas >= opts.breakEvenOnder;
  };
  // Punt 9 (review 19 december 2026): weinig verkopen of binnen de band is "rond break-even", geen "zit niet onder".
  const rondBreakEven = (naam: string): boolean => {
    const t = top3.find((x) => x.campagne.trim().toLowerCase() === naam.trim().toLowerCase());
    return !t || t.verkopen < DREMPELS.kansMinVerkopen || (opts.breakEven != null && (t.roas ?? 0) < opts.breakEven);
  };
  const latVragen = new Set<string>();
  for (const naam of campagnes) {
    const bv = camp(naam, "is_budget", blad.focusMaand)!;
    if (bv.waarde < DREMPELS.budgetverliesSignaal) continue;
    const reeks: number[] = [];
    for (let i = 0; i < 3; i++) {
      const f = camp(naam, "is_budget", maandPlus(blad.focusMaand, -i));
      if (!f) break;
      reeks.push(f.waarde);
    }
    const rang = camp(naam, "is_rang", blad.focusMaand);
    const conv = camp(naam, "conversies", blad.focusMaand);
    const conv3 = camp(naam, "conversies", drie);
    const cpa = camp(naam, "cpa", drie) ?? camp(naam, "cpa", blad.focusMaand);
    const roas = camp(naam, "roas", drie) ?? camp(naam, "roas", blad.focusMaand);
    const { lat, vraag } = latVoor({
      klantCpa: klantDoel("cpa")?.waarde ?? null, klantRoas: klantDoel("roas")?.waarde ?? null,
      biedCpa: camp(naam, "cpa", blad.focusMaand, BASIS_BIEDSTRATEGIE)?.waarde ?? null, biedRoas: camp(naam, "roas", blad.focusMaand, BASIS_BIEDSTRATEGIE)?.waarde ?? null,
      bandBoven: band?.waarde ?? null, waardeGroen, leads,
    });
    // Jury maandrun 18 december 2026, punt 7: bij de band het getal waarmee gerekend wordt (BASIS_LAT_BAND, de bovenkant min
    // 20%), niet de bovenkant zelf; zonder latfeit (een oud blad) de bovenkant, zoals voorheen.
    const latBand = blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_LAT_BAND && f.periode === blad.focusMaand) ?? null;
    const latFeit = lat?.bron === "klant" ? klantDoel(lat.soort) : lat?.bron === "account" ? camp(naam, lat.soort, blad.focusMaand, BASIS_BIEDSTRATEGIE) : lat?.bron === "band" ? (latBand ?? band) : null;
    const bewijs = [bv.id, ...ids(rang, conv, conv3, cpa, latFeit)];
    const latTekst = lat ? `de lat ${lat.bron === "klant" ? "(doel van de klant)" : lat.bron === "account" ? "(doel in het account)" : latBand ? "" : "(bovenkant van de afgeleide CPA-band min 20%)"} ${v(latFeit?.id)}`.replace(/\s{2,}/g, " ") : "";
    const tekst = [`verloren op budget ${v(bv.id)}`, rang ? `op rang ${v(rang.id)}` : "", conv3 ? `conversies over drie maanden ${v(conv3.id)}` : conv ? `conversies ${v(conv.id)}` : "", cpa ? `kosten per conversie ${v(cpa.id)}` : "", latTekst].filter(Boolean).join(", ");
    // Ronde 3 (onderzoek stap 3): een telling die niet groen is, blokkeert de kans niet meer; hij verlaagt de zekerheid
    // en het opschalen wacht op de meetfix (opschaalWanneer). Tot 11 december zette één rood lampje elke campagne op
    // "geen kans", en noemde de analyse geen enkele kans.
    const onzeker = lichten.telling !== "groen";
    const k = opschaalKans({ budgetverlies: reeks, rangverlies: rang?.waarde ?? null, conversies3m: conv3?.waarde ?? null, conversiesFocus: conv?.waarde ?? null, lat, cpa: cpa?.waarde ?? null, roas: roas?.waarde ?? null });
    if (vraag && (k.uitkomst !== "geen" || !lat)) latVragen.add(vraag);
    if (lat?.vraag && k.uitkomst === "kans") latVragen.add(lat.vraag);
    if (k.uitkomst === "kans" && lat) kans.push({ naam, bewijs, tekst, lat, cpa: cpa?.waarde ?? null, roas: roas?.waarde ?? null, budgetverlies: bv.waarde, conversiesPerMaand: conv3 ? conv3.waarde / 3 : conv?.waarde ?? null, onzeker });
    else if (topOpVerkopen(naam, bv.waarde)) topKans.push({ naam, bewijs, tekst, reden: k.redenen.join("; "), cpa: cpa?.waarde ?? null, roas: roas?.waarde ?? null, rond: rondBreakEven(naam) });
    else geenKans.push({ naam, bewijs, tekst, reden: `${k.uitkomst === "signaal" ? "signaal, geen kans: " : ""}${k.redenen.join("; ")}`, cpa: cpa?.waarde ?? null, roas: roas?.waarde ?? null });
  }
  // Vraag 15: waar komt het geld vandaan? Onbenut budget (< 50% besteed, geen budgetwijziging) en, bij een groene telling,
  // campagnes die de lat aantoonbaar missen (bewijs, vraag 5). Een afspraak met de klant gaat voor.
  const bronnen: Bron[] = [];
  for (const naam of campagnesInFocus(blad)) {
    const kosten = feit(blad, { niveau: "campagne", naam, metriek: "kosten", relatie: "waarde" });
    const dagbudget = camp(naam, "budget", blad.focusMaand, BASIS_BIEDSTRATEGIE);
    if (isOnbenut({ kosten: kosten?.waarde ?? null, dagbudget: dagbudget?.waarde ?? null, dagen, budgetGewijzigd: opts.budgetGewijzigd ? opts.budgetGewijzigd.has(naam) : null })) bronnen.push({ campagne: naam, soort: "onbenut" });
  }
  for (const p of verliesposten(blad, lichten.waarde !== "groen", lichten.telling === "rood")) if (p.bewezen && !bronnen.some((b) => b.campagne === p.naam)) bronnen.push({ campagne: p.naam, soort: "mist_lat" });
  const verdeling = herverdeling({
    bronnen: bronnen.filter((b) => !kans.some((k) => k.naam === b.campagne)), ontvangers: kans.map((k) => ({ campagne: k.naam, lat: k.lat!, cpa: k.cpa, roas: k.roas, budgetverlies: k.budgetverlies ?? null, conversiesPerMaand: k.conversiesPerMaand ?? null })),
    afspraken: opts.afspraken, tellingGroen: lichten.telling === "groen", kansTermen: opts.kansTermen?.waarde ?? null, heeftRemarketing: opts.heeftRemarketing ?? null,
  });
  const volgorde = verdeling.naar.map((o) => kans.find((k) => k.naam === o.campagne)!);
  const uit: Concept[] = [];
  // Eigenaar, vraag 6 (10 dec 2026), B: extra budget pas na de meetfix, wel voorbereid. Ook als alleen de waarde kapot is
  // en de telling groen (de uitkomst van de meting is dan rood): review beslisbomen, punt 5.
  const opschaalIngreep = `Budget in stappen van hooguit ${DREMPELS.budgetWijzigingMin}% verhogen, ${DREMPELS.stapWachtDagenVeilig} dagen tussen de stappen (op zijn vroegst ${DREMPELS.stapWachtDagenMin}), en na elke stap het effect afwachten`;
  const opschaalWanneer = wachtOpMeetfix("extra budget", uitkomstUitLichten(lichten) === "rood") ?? wanneer;
  if (volgorde.length > 0) {
    const bronTekst = verdeling.van.length > 0
      ? `Het geld kan komen van ${opsomming(verdeling.van.slice(0, 3).map((b) => `"${b.campagne}" (${b.soort === "onbenut" ? "onbenut budget" : "mist de lat aantoonbaar"})`))}`
      : "Het extra budget komt niet vanzelf van een andere campagne: zeg waar het vandaan komt";
    uit.push({
      regel: "A-13", detector: "budget", uitkomst: "oranje",
      label: "budgetverlies bij een campagne die de lat haalt: ruimte om op te schalen",
      toelichting: volgorde.map((k) => `"${k.naam}": ${k.tekst}`).join("; "),
      bewijs: volgorde.flatMap((k) => k.bewijs), zekerheid: volgorde.some((k) => k.onzeker) ? "laag" : "middel", campagnes: volgorde.map((k) => k.naam),
      gevolgen: {
        ...leeg(),
        verboden: ["geen_budget_x_cpa_rekensom"],
        vragen: [...latVragen, ...verdeling.vragen],
        kandidaatActies: volgorde.slice(0, 1).map((k): KandidaatActie => ({
          object: k.naam, ingreep: opschaalIngreep,
          waarom: "Verlies door budget over drie maanden, weinig verlies door rang, genoeg conversies, en de lat gehaald (vraag 10 en 11)", verwachtEffect: "Meer conversies, met een lagere marginale opbrengst dan het gemiddelde",
          risico: `Extra budget levert minder op dan het gemiddelde; ${LEERFASE_BIJ_GROTE_STAP}`, wanneer: opschaalWanneer, bewijs: k.bewijs,
          laag: "bijsturing",
          waaromNuZo: "Het budget is de grens: de campagne verliest al drie maanden vertoningen op budget terwijl ze de lat haalt",
          conflicten: [bronTekst],
          bijSucces: "Meer conversies, tegen een hogere prijs per extra conversie dan het gemiddelde",
          // Specialist 8d (9 december 2026, bindend): een budgetwijziging KAN een leerfase geven, ook als Google de status
          // Learning niet toont. Eerder stond hier "start geen leerfase (A-09)": fout.
          bijMislukking: "Het budget in dezelfde stap terugzetten; ook een budgetwijziging kan een leerfase geven, en Google toont dan niet altijd de status Learning",
        })),
      },
    });
  }
  if (topKans.length > 0 && volgorde.length === 0) {
    const eerste = topKans[0];
    uit.push({
      regel: "A-13", detector: "budget", uitkomst: "oranje",
      label: eerste.rond
        ? "budgetverlies bij een topcampagne op gemeten verkopen: ruimte om voorzichtig op te schalen, rond break-even op verkopen"
        : "budgetverlies bij een topcampagne op gemeten verkopen: ruimte om op te schalen, gemeten op verkopen",
      toelichting: `${topKans.map((k) => `"${k.naam}" (${k.rond ? "staat in de top drie op gemeten verkopen, maar op weinig verkopen of binnen de break-evenband: rond break-even, geen zeker oordeel; zie de kansen" : "staat in de top drie op gemeten verkopen en zit niet onder break-even op verkopen; zie de kansen"})${k.reden ? ` (op de kolom Conversies: ${k.reden})` : ""}: ${k.tekst}`).join("; ")}`,
      bewijs: topKans.flatMap((k) => k.bewijs), zekerheid: lichten.telling === "groen" && !eerste.rond ? "middel" : "laag", campagnes: topKans.map((k) => k.naam),
      gevolgen: {
        ...leeg(),
        verboden: ["geen_budget_x_cpa_rekensom"],
        vragen: [...latVragen],
        kandidaatActies: [{
          object: eerste.naam,
          ingreep: eerste.rond
            ? `Eén stap van hooguit ${DREMPELS.budgetWijzigingMin}% en dan evalueren op de ROAS op verkopen (niet op de kolom Conversies), voordat er een volgende stap komt: het oordeel rond break-even rust op weinig verkopen`
            : `${opschaalIngreep}; het effect meten op de ROAS op verkopen, niet op de kolom Conversies`,
          waarom: eerste.rond
            ? "Verliest meer dan de helft van de vertoningen op budget en staat in de top drie op gemeten verkopen; op weinig verkopen rond break-even, dus voorzichtig"
            : "Verliest meer dan de helft van de vertoningen op budget en staat in de top drie op gemeten verkopen, niet onder break-even",
          verwachtEffect: "Meer verkopen, met een lagere marginale opbrengst dan het gemiddelde",
          risico: `Extra budget levert minder op dan het gemiddelde; ${LEERFASE_BIJ_GROTE_STAP}`,
          wanneer: opschaalWanneer, bewijs: eerste.bewijs, laag: "bijsturing",
          waaromNuZo: "Het budget is de grens: de campagne verliest het grootste deel van haar vertoningen op budget, terwijl ze op verkopen tot de beste hoort",
          conflicten: ["Het extra budget komt niet vanzelf van een andere campagne: zeg waar het vandaan komt"],
          bijSucces: "Meer verkopen, met een ROAS op verkopen die boven break-even blijft",
          bijMislukking: "Het budget in dezelfde stap terugzetten als de ROAS op verkopen onder break-even zakt",
        }],
      },
    });
  } else if (topKans.length > 0) geenKans.push(...topKans);
  if (geenKans.length > 0) {
    const gevolgen = leeg();
    gevolgen.verboden.push("geen_budget_x_cpa_rekensom");
    if (leads) gevolgen.verboden.push("geen_opschalen_op_leadkolom");
    if (volgorde.length === 0) gevolgen.vragen.push(...latVragen);
    // Vraag 15: kan geen campagne het geld hebben (budgetverlies over drie maanden, maar geen kans), dan de routes waar het
    // wel heen kan, als vraag. Niet bij een signaal of een kapotte telling.
    const routes = volgorde.length === 0 && lichten.telling === "groen" && geenKans.some((k) => !/^signaal/.test(k.reden ?? ""));
    if (routes) gevolgen.vragen.push(...verdeling.vragen);
    uit.push({
      regel: "A-13", detector: "budget", uitkomst: "groen",
      label: "budgetverlies, maar geen kans om op te schalen",
      toelichting: `${geenKans.map((k) => `"${k.naam}" (${k.reden}): ${k.tekst}`).join("; ")}${routes && verdeling.routes.length > 0 ? `. Routes voor extra budget: ${verdeling.routes.join("; ")}` : ""}`,
      bewijs: geenKans.flatMap((k) => k.bewijs), zekerheid: "middel", campagnes: geenKans.map((k) => k.naam), gevolgen,
    });
  }
  // A-14: staat aan, maar doet niet mee (rang, niet budget).
  const nietMee: Array<{ naam: string; bewijs: string[]; tekst: string }> = [];
  for (const naam of metIs) {
    const c = { niveau: "campagne" as const, naam };
    const is = feit(blad, { ...c, metriek: "is", relatie: "waarde" })!;
    const rang = feit(blad, { ...c, metriek: "is_rang", relatie: "waarde" });
    const kosten = feit(blad, { ...c, metriek: "kosten", relatie: "waarde" });
    const budget = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "budget" && f.basis === BASIS_BIEDSTRATEGIE) ?? null;
    if (is.waarde > DREMPELS.nietMeedoenMaxIs || !rang || rang.waarde < DREMPELS.nietMeedoenMinRangverlies) continue;
    if (budget && (kosten?.waarde ?? 0) >= (budget.waarde * dagen * DREMPELS.nietMeedoenMaxBenutting) / 100) continue;
    nietMee.push({
      naam, bewijs: [is.id, rang.id, ...ids(kosten, budget)],
      tekst: [`vertoningsaandeel ${v(is.id)}`, `verloren op rang ${v(rang.id)}`, kosten ? `kosten ${v(kosten.id)}` : "", budget ? `dagbudget ${v(budget.id)}` : ""].filter(Boolean).join(", "),
    });
  }
  if (nietMee.length > 0) {
    uit.push({
      regel: "A-14", detector: "budget", uitkomst: "rood",
      label: "campagne staat aan maar doet niet mee: verlies op rang, niet op budget",
      toelichting: nietMee.map((k) => `"${k.naam}": ${k.tekst}`).join("; "),
      bewijs: nietMee.flatMap((k) => k.bewijs), zekerheid: "middel", campagnes: nietMee.map((k) => k.naam),
      gevolgen: {
        ...leeg(),
        vragen: ["Welk verkeer moesten deze campagnes overnemen, en komt dat ergens anders aan?"],
        kandidaatActies: [{
          object: nietMee[0].naam,
          ingreep: `Opzet nalopen${nietMee.length > 1 ? ` (ook ${nietMee.slice(1, 3).map((k) => k.naam).join(", ")})` : ""}: bod, uitsluitingen en prioriteit; niet pauzeren voordat duidelijk is waar het verkeer heen moest`,
          waarom: "Staat aan, maar het vertoningsaandeel ligt op de vloer door rang, niet door budget",
          verwachtEffect: "Het verkeer dat de campagne moest overnemen komt weer ergens aan; geen bedrag",
          risico: "Een hoger bod zonder de opzet na te lopen verschuift kosten zonder het verkeer terug te halen",
          wanneer, bewijs: nietMee.flatMap((k) => k.bewijs),
          laag: "hygiene",
          waaromNuZo: "Onbekend: welk verkeer deze campagne moest overnemen; zie de vraag",
          conflicten: ["Een hoger bod of een andere prioriteit hier haalt verkeer weg bij de campagnes die het nu krijgen"],
          bijSucces: "Het verkeer dat de campagne moest overnemen, komt aan",
          bijMislukking: "Bod en prioriteit terug: de campagne doet dan weer niet mee, zonder extra kosten",
        }],
      },
    });
  }
  return uit;
}

// ── Eigen wijzigingen (A-07, A-08) ──────────────────────────────────────────

const AUTO_APPLY = /recommendations auto-apply/i;
/**
 * change_event.client_type van een AUTOMATISCH toegepaste aanbeveling: alleen het abonnement. Google: "To view changes
 * that were automatically applied, query the change_event resource, filtering the change_event.client_type to
 * GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION" (https://developers.google.com/google-ads/api/docs/recommendations).
 * GOOGLE_ADS_RECOMMENDATIONS ("Changes made through Google Ads recommendations") is een mens die op Toepassen klikt:
 * dat is geen Auto-Apply (review pakket 1, punt 1). Beide bestaan in v23 en v24:
 * https://developers.google.com/google-ads/api/reference/rpc/v23/ChangeClientTypeEnum.ChangeClientType
 */
const AUTO_APPLY_CLIENT = /^GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION$/;
const HANDMATIGE_AANBEVELING_CLIENT = /^GOOGLE_ADS_RECOMMENDATIONS$/;
/** Een wijziging door Auto-Apply: op client_type (migratie 135), anders op het e-mailadres. Puur. */
export const isAutoApply = (r: Rij): boolean => AUTO_APPLY_CLIENT.test(String(r.client_type ?? "").toUpperCase()) || AUTO_APPLY.test(String(r.user_email ?? ""));
/** Een aanbeveling die iemand zelf toepaste (client_type GOOGLE_ADS_RECOMMENDATIONS): een eigen wijziging, geen Auto-Apply. */
export const isHandmatigeAanbeveling = (r: Rij): boolean => HANDMATIGE_AANBEVELING_CLIENT.test(String(r.client_type ?? "").toUpperCase());
const RESOURCE_LABEL: Record<string, string> = { CAMPAIGN: "campagne", AD_GROUP: "advertentiegroep", CAMPAIGN_BUDGET: "budget", CAMPAIGN_CRITERION: "targeting", AD_GROUP_CRITERION: "zoekwoorden of targeting", AD_GROUP_AD: "advertentie", AD: "advertentie" };

/** Hoeveel wijzigingsfeiten (W1..) op het blad komen. */
export const WIJZIGINGSFEITEN_MAX = 16;
/** Hoeveel wijzigingen D10 (A-08) hoogstens in zijn toelichting noemt. */
export const TOELICHTING_WIJZIGINGEN_MAX = 10;
/**
 * Zoveel plekken zijn op het blad en in de toelichting gereserveerd voor budgetstappen (met bedrag), als die er zijn. Review
 * 18 december 2026, punt 11: met status- en doelwijzigingen vóór de budgetten stond er bij tien of meer pauzes weer geen
 * enkel budgetbedrag in D10 (de les van 17 december). Eigen afleiding: vier is genoeg voor de stappen van de laatste weken.
 */
export const MIN_BUDGETSTAPPEN = 4;

/**
 * De wijzigingen die ertoe doen als feit (W1..): nieuw, elk budget en elke campagne-instelling MET de oude en de nieuwe
 * waarde (jury maandrun 17 december 2026, fout h: "campagne-instelling gewijzigd" zonder dat de status van aan naar
 * gepauzeerd ging; budgetten zonder bedrag), Auto-Apply.
 */
export function wijzigingsfeiten(rijen: readonly Rij[], valuta: string | null = null): Wijzigingsfeit[] {
  const groepen = new Map<string, { datum: string; campagne: string | null; soort: string; aantal: number; auto: boolean; statusNaar: string | null; voorrang: boolean }>();
  for (const r of rijen) {
    const datum = String(r.change_datetime ?? "").slice(0, 10);
    const resource = String(r.resource_type ?? "").toUpperCase();
    const type = String(r.change_type ?? "").toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) continue;
    let soort: string | null = null;
    if (type === "CREATE" && resource === "CAMPAIGN_BUDGET") soort = wijzigingWaarde(r, valuta)?.soort ?? "nieuw: budget";
    else if (type === "CREATE" && ["CAMPAIGN", "AD_GROUP"].includes(resource)) soort = `nieuw: ${RESOURCE_LABEL[resource]}`;
    else if (resource === "CAMPAIGN_BUDGET" && type === "UPDATE") soort = wijzigingWaarde(r, valuta)?.soort ?? null;
    else if (resource === "CAMPAIGN" && (type === "UPDATE" || type === "REMOVE")) soort = wijzigingWaarde(r, valuta)?.soort ?? "campagne-instelling gewijzigd (welke staat niet in de geschiedenis)";
    const statusNaar = resource === "CAMPAIGN" ? wijzigingWaarde(r, valuta)?.statusNaar ?? null : null;
    // Auto-Apply: gemeten met change_event.client_type (migratie 135: alleen GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION); de
    // regex op het e-mailadres blijft de terugval voor rijen van vóór 135. Een aanbeveling die iemand zelf toepaste
    // (GOOGLE_ADS_RECOMMENDATIONS) is een eigen wijziging met een eigen label, nooit "door Auto-Apply".
    const auto = isAutoApply(r);
    const resLabel = RESOURCE_LABEL[resource] ?? resource.toLowerCase();
    if (!soort && auto) soort = `automatisch toegepaste aanbeveling (${resLabel})`;
    else if (!soort && isHandmatigeAanbeveling(r)) soort = `handmatig toegepaste aanbeveling (${resLabel})`;
    if (!soort) continue;
    const campagne = String(r.campaign_name ?? "").trim() || null;
    const k = `${datum}|${campagne ?? ""}|${soort}`;
    // Review 17 december 2026, punt 1: een budget- of statuswijziging gaat voor bij de plekken op het blad (WIJZIGINGSFEITEN_MAX). Op een echt account
    // vulden de nieuwste instellingswijzigingen (automatisering, locatieoptie) alle plekken en viel elke budgetstap eruit.
    // Jury maandrun 18 december 2026, punt 9: ook een doel- of strategiewijziging (een lagere Doel-ROAS) gaat voor; met
    // tien budgetstappen viel hij anders weg uit D7.
    const voorrang = resource === "CAMPAIGN_BUDGET" || !!statusNaar || /^biedstrategie\b/.test(soort);
    const g = groepen.get(k) ?? { datum, campagne, soort, aantal: 0, auto, statusNaar, voorrang };
    g.aantal += 1; g.auto = g.auto || auto; g.statusNaar = g.statusNaar ?? statusNaar;
    groepen.set(k, g);
  }
  const opDatum = (a: { datum: string; campagne: string | null; soort: string }, b: { datum: string; campagne: string | null; soort: string }) =>
    b.datum.localeCompare(a.datum) || (a.campagne ?? "").localeCompare(b.campagne ?? "") || a.soort.localeCompare(b.soort);
  const alle = [...groepen.values()].sort(opDatum);
  const isBudget = (g: { soort: string }) => /^budget /.test(g.soort);
  const budgetten = alle.filter(isBudget).slice(0, MIN_BUDGETSTAPPEN);
  const gekozen = new Set([...budgetten, ...[...alle.filter((g) => g.voorrang), ...alle.filter((g) => !g.voorrang)].filter((g) => !budgetten.includes(g))]
    .slice(0, WIJZIGINGSFEITEN_MAX));
  return alle.filter((g) => gekozen.has(g))
    .map((g, i) => ({
      id: `W${i + 1}`, datum: g.datum, campagne: g.campagne, soort: g.soort, ...(g.statusNaar ? { statusNaar: g.statusNaar } : {}), ...(g.voorrang ? { voorrang: true } : {}), ...(g.auto ? { auto: true } : {}),
      tekst: `${datumTekst(g.datum)}: ${g.soort}${g.campagne ? ` in "${g.campagne}"` : ""}${g.auto ? " (door Auto-Apply)" : ""}`,
    }));
}

/**
 * Eigenaar, vraag 20 (10 dec 2026), keuze B: na de evaluatieperiode een oordeel per gewijzigde campagne. De maand vóór de
 * maand van de wijziging tegen de volle maanden erna (t/m de focusmaand), met verhoudingBuitenToeval (lib/signals/toeval.ts).
 * "hoger_buiten_toeval": terugdraaien is een kandidaat; anders "binnen toeval" of "nog niet te zeggen" (geen volle maand
 * erna op het blad, of geen conversies ervoor). Maand-v3 leest maanden; een evaluatie per dag vraagt de dagtabellen.
 */
export function evaluatieNaWijziging(blad: FeitenBlad, campagne: string, datum: string, isPiek: (maand: string) => boolean = () => false): { oordeel: VerhoudingToets["oordeel"]; factor: number | null } {
  const maand = datum.slice(0, 7);
  const som = (metriek: Metriek, maanden: string[]) => blad.feiten.filter((f) => f.niveau === "campagne" && f.naam === campagne && f.metriek === metriek && f.relatie === "waarde" && !f.basis && maanden.includes(f.periode)).reduce((x, f) => x + f.waarde, 0);
  const voor = [maandPlus(maand, -1)];
  // Seizoen (review correctheid, punt 12): een piekmaand (Black Friday, feestdagen; diagnoseSeizoen) vergelijkt niet met
  // een gewone maand. Is de maand ervoor de piek, dan nog niet te zeggen; piekmaanden erna tellen niet mee.
  if (isPiek(voor[0])) return { oordeel: "nog_niet_te_zeggen", factor: null };
  const na: string[] = [];
  for (let m = maandPlus(maand, 1); m <= blad.focusMaand; m = maandPlus(m, 1)) if (!isPiek(m)) na.push(m);
  if (na.length === 0) return { oordeel: "nog_niet_te_zeggen", factor: null };
  const t = verhoudingBuitenToeval({ convVoor: som("conversies", voor), kostenVoor: som("kosten", voor), convNa: som("conversies", na), kostenNa: som("kosten", na) });
  return { oordeel: t.oordeel, factor: t.factor };
}

/**
 * Jury maandrun 19 december 2026, verbeterpunt 6 (webshop met twee gestopte campagnes): D7 stond groen ("geen grote eigen
 * wijzigingen") terwijl twee campagnes van de ene maand op de andere stilvielen (samen meer kostendaling dan het hele
 * account). Die stop lag vóór het venster van de wijzigingsgeschiedenis (Google bewaart hooguit 30 dagen), maar de
 * maandcijfers tonen hem. Een campagne die in de maand vóór de focusmaand minstens AFGEBOUWD_MIN_AANDEEL van de kosten
 * van het account droeg en in de focusmaand hooguit AFGEBOUWD_MAX_REST daarvan uitgaf, telt als gestopt of afgebouwd.
 * Eigen afleiding: een kwart van de oude kosten is geen schommeling meer, en onder 5% van het account verklaart het niets.
 */
export const AFGEBOUWD_MIN_AANDEEL = 0.05;
export const AFGEBOUWD_MAX_REST = 0.25;

export interface Afgebouwd { naam: string; voor: BladFeit; na: BladFeit | null; minder: number }

/** De campagnes die van de maand vóór de focusmaand op de focusmaand stopten of afbouwden, de grootste daling eerst. Zuiver. */
export function afgebouwdeCampagnes(blad: FeitenBlad, max = 6): Afgebouwd[] {
  const vorig = maandPlus(blad.focusMaand, -1);
  const kostenFeit = (naam: string, periode: string) => feit(blad, { niveau: "campagne", naam, metriek: "kosten", relatie: "waarde", periode });
  const accountVorig = accountFeit(blad, "kosten", "waarde", vorig)?.waarde ?? 0;
  if (accountVorig <= 0) return [];
  const namen = [...new Set(blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && f.periode === vorig && f.waarde > 0).map((f) => f.naam))];
  const uit: Afgebouwd[] = [];
  for (const naam of namen) {
    const voor = kostenFeit(naam, vorig);
    if (!voor || voor.waarde < AFGEBOUWD_MIN_AANDEEL * accountVorig) continue;
    const na = kostenFeit(naam, blad.focusMaand);
    const nu = na?.waarde ?? 0;
    if (nu > AFGEBOUWD_MAX_REST * voor.waarde) continue;
    uit.push({ naam, voor, na: na && na.waarde > 0 ? na : null, minder: voor.waarde - nu });
  }
  return uit.sort((a, b) => b.minder - a.minder || a.naam.localeCompare(b.naam)).slice(0, max);
}

/** De zin over gestopte of afgebouwde campagnes in D7, met het verband met de daling van het account. Leeg zonder. */
function afgebouwdZin(blad: FeitenBlad, afgebouwd: readonly Afgebouwd[], nieuwePeriode: (tekst: string) => string, actiefNu: ReadonlyMap<string, boolean> | null): { tekst: string; bewijs: string[] } {
  if (afgebouwd.length === 0) return { tekst: "", bewijs: [] };
  const vorig = maandPlus(blad.focusMaand, -1);
  const accVorig = accountFeit(blad, "kosten", "waarde", vorig), accNu = accountFeit(blad, "kosten");
  const som = afgebouwd.reduce((x, a) => x + a.minder, 0);
  const daling = accVorig && accNu ? accVorig.waarde - accNu.waarde : null;
  const status = (naam: string) => { const a = actiefNu?.get(naam.trim().toLowerCase()); return a === false ? ", staat nu niet aan" : ""; };
  const delen = afgebouwd.map((a) => `"${a.naam}" (kosten ${v(a.voor.id)}, in ${maandTekst(blad.focusMaand)} ${a.na ? v(a.na.id) : "geen kosten"}${status(a.naam)})`);
  const b = (x: number) => formatBedrag(x, blad.valuta, { decimalen: 2 });
  const verband = daling !== null && daling > 0
    ? som >= daling
      ? `samen ${b(som)} minder kosten, meer dan de daling van het hele account (${b(daling)}): deze campagnes verklaren de daling maand op maand; de andere campagnes groeiden samen`
      : `samen ${b(som)} minder kosten, ${Math.round((som / daling) * 100)}% van de daling van het hele account (${b(daling)})`
    : `samen ${b(som)} minder kosten`;
  const p = nieuwePeriode(verband);
  return {
    tekst: `Gestopt of afgebouwd tegen ${maandTekst(vorig)}: ${delen.join(", ")}; ${v(p)}. Of dat een eigen pauze was, staat niet in de geladen geschiedenis (die gaat hooguit 30 dagen terug).`,
    bewijs: [...afgebouwd.flatMap((a) => ids(a.voor, a.na)), p],
  };
}

/** De gaten in de budgetketen als zin (wijziging-waarden.ts, budgetKetenGaten). Leeg zonder gaten. */
function ketenGatZin(gaten: readonly KetenGat[], valuta: string | null, nieuwePeriode: (tekst: string) => string): { tekst: string; bewijs: string[] } {
  if (gaten.length === 0) return { tekst: "", bewijs: [] };
  const b = (x: number) => formatBedrag(x, valuta, { decimalen: x % 1 === 0 ? 0 : 2 });
  const p = nieuwePeriode(`buiten de geschiedenis gewijzigd: ${gaten.map((g) => `"${g.campagne}" stond na ${datumTekst(g.eerderDatum)} op ${b(g.eerderNaar)} per dag en vóór ${datumTekst(g.laterDatum)} op ${b(g.laterVan)}`).join("; ")}`);
  return { tekst: ` Niet elke stap staat in de geschiedenis: ${v(p)}; een evaluatie rekent vanaf de laatste bekende stap.`, bewijs: [p] };
}

/**
 * De laatste wijziging van een campagne die boven het maximum van de toelichting valt (jury maandrun 19 december 2026,
 * verbeterpunt 6), samengevat per datum en soort: "Ook de laatste wijziging van: 12 december 2026: AI Max uit in "A", "B"".
 * Hooguit LAATSTE_ZIN_MAX groepen; leeg zonder. Zuiver.
 */
export const LAATSTE_ZIN_MAX = 8;
function laatsteWijzigingenZin(over: readonly Wijzigingsfeit[], nieuwePeriode: (tekst: string) => string): { tekst: string; bewijs: string[] } {
  if (over.length === 0) return { tekst: "", bewijs: [] };
  const groepen = new Map<string, { datum: string; soort: string; campagnes: string[] }>();
  for (const w of over) {
    const k = `${w.datum}|${w.soort}`;
    const g = groepen.get(k) ?? { datum: w.datum, soort: w.soort, campagnes: [] };
    if (w.campagne && !g.campagnes.includes(w.campagne)) g.campagnes.push(w.campagne);
    groepen.set(k, g);
  }
  const delen = [...groepen.values()].slice(0, LAATSTE_ZIN_MAX).map((g) => `${datumTekst(g.datum)}: ${g.soort} in ${g.campagnes.map((c) => `"${c}"`).join(", ")}`);
  const rest = groepen.size - delen.length;
  const p = nieuwePeriode(`${delen.join("; ")}${rest > 0 ? `; en nog ${rest} andere` : ""}`);
  return { tekst: ` Ook de laatste wijziging van deze campagnes: ${v(p)}.`, bewijs: [p] };
}

export function diagnoseWijzigingen(blad: FeitenBlad, rijen: readonly Rij[] | null, wijzigingen: readonly Wijzigingsfeit[], vandaag: string, nieuwePeriode: (tekst: string) => string, campagnesNaFocus: readonly string[] | null = null, isPiek: (maand: string) => boolean = () => false, geenActieOp: readonly string[] = [], opts: { actiefNu?: ReadonlyMap<string, boolean> | null } = {}): Concept {
  const kostenVoor = (naam: string, totEnMet: string) => blad.feiten.some((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && isMaand(f.periode) && f.periode <= totEnMet && f.waarde > 0);
  // Nieuwe campagnes: de eerste maand met kosten is de focusmaand.
  const nieuw = campagnesInFocus(blad).filter((naam) => !kostenVoor(naam, maandPlus(blad.focusMaand, -1)));
  const nieuwIds = nieuw.map((naam) => feit(blad, { niveau: "campagne", naam, metriek: "kosten", relatie: "waarde" })?.id).filter((x): x is string => !!x);
  // R19/A-08: nieuw in de lopende maand (eerste kosten na de focusmaand). Het blad kent die maand niet;
  // zonder dit zag je een campagne die in december startte alleen als "campagne-instelling gewijzigd".
  const nieuwNa = [...new Set((campagnesNaFocus ?? []).map((n) => n.trim()).filter(Boolean))].filter((naam) => !kostenVoor(naam, blad.focusMaand));
  // Jury maandrun 19 december 2026, verbeterpunt 6: gestopte en afgebouwde campagnes uit de maandcijfers, ook als de stop
  // vóór het venster van de geschiedenis lag; en de gaten in de budgetketen.
  const afgebouwd = afgebouwdeCampagnes(blad);
  const afZin = afgebouwdZin(blad, afgebouwd, nieuwePeriode, opts.actiefNu ?? null);
  const gatZin = ketenGatZin(budgetKetenGaten(rijen ?? []), blad.valuta, nieuwePeriode);
  const accVorig = accountFeit(blad, "kosten", "waarde", maandPlus(blad.focusMaand, -1)), accNu = accountFeit(blad, "kosten");
  const daling = accVorig && accNu ? accVorig.waarde - accNu.waarde : 0;
  const verklaart = daling > 0 && afgebouwd.reduce((x, a) => x + a.minder, 0) >= daling / 2;
  const afLabel = afgebouwd.length > 0
    ? `${afgebouwd.length === 1 ? "een campagne" : `${afgebouwd.length} campagnes`} gestopt of afgebouwd tegen ${maandTekst(maandPlus(blad.focusMaand, -1))}${verklaart ? ": dat verklaart de daling maand op maand" : ""}`
    : "";
  if (wijzigingen.length === 0 && nieuw.length === 0 && nieuwNa.length === 0 && afgebouwd.length > 0) {
    const leegTekst = rijen === null || rijen.length === 0 ? " De wijzigingsgeschiedenis is leeg of niet geladen: andere wijzigingen zijn niet te zien." : "";
    return {
      regel: "A-08", detector: "wijzigingen", uitkomst: "oranje", label: afLabel,
      toelichting: `${afZin.tekst}${gatZin.tekst}${leegTekst}`.trim(), bewijs: [...afZin.bewijs, ...gatZin.bewijs], zekerheid: "middel",
      campagnes: afgebouwd.map((a) => a.naam),
      gevolgen: { ...leeg(), verboden: ["geen_leerfase_claims"] },
    };
  }
  if ((rijen === null || rijen.length === 0) && nieuw.length === 0 && nieuwNa.length === 0) {
    return nietBeoordeeld("wijzigingen", "A-08", "eigen wijzigingen niet te beoordelen",
      "De wijzigingsgeschiedenis is leeg of niet geladen (Google bewaart hooguit 30 dagen, en niet elke wijziging staat erin): geen conclusie dat er niets veranderde.");
  }
  if (wijzigingen.length === 0 && nieuw.length === 0 && nieuwNa.length === 0) {
    return {
      regel: "A-08", detector: "wijzigingen", uitkomst: "groen", label: "geen grote eigen wijzigingen in de geladen geschiedenis",
      toelichting: "Niet elke wijziging staat in de geschiedenis van Google; dit is geen bewijs dat er niets veranderde.", bewijs: [], zekerheid: "laag",
      gevolgen: { ...leeg(), verboden: ["geen_leerfase_claims"] },
    };
  }
  const laatste = wijzigingen.map((w) => w.datum).sort().at(-1) ?? (nieuwNa.length > 0 ? `${maandPlus(blad.focusMaand, 1)}-01` : `${blad.focusMaand}-01`);
  const verkeer = plusDagen(laatste, DREMPELS.evaluatieVerkeerDagen);
  const conversies = plusDagen(laatste, DREMPELS.evaluatieConversiesDagen);
  const pVerkeer = nieuwePeriode(`evaluatie van de laatste wijziging: verkeer vanaf ${datumTekst(verkeer)}, conversies vanaf ${datumTekst(conversies)}`);
  // Eigenaar, vraag 12 (10 dec 2026), en specialist 8d: na een budget- of doelwijziging de volgende stap van hooguit 20%
  // binnen de richtlijn na 11 dagen (1,5 week), ruim veilig na 14 (volgendeStap). Een doelwijziging alleen als
  // changed_fields hem noemt. PER CAMPAGNE (review correctheid, punt 13): de laatste stap van die campagne, niet van het
  // account; hooguit drie campagnes in het P-feit, de meest recente eerst.
  const stapPerCampagne = new Map<string, { datum: string; omlaag: boolean }>();
  for (const r of rijen ?? []) {
    const res = String(r.resource_type ?? "").toUpperCase(), type = String(r.change_type ?? "").toUpperCase();
    if (!(type === "UPDATE" && (res === "CAMPAIGN_BUDGET" || (res === "CAMPAIGN" && /target_(?:cpa|roas)|bidding_strategy/i.test(String(r.changed_fields ?? "")))))) continue;
    const d = String(r.change_datetime ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const c = String(r.campaign_name ?? "").trim() || "het account";
    // Jury maandrun 17 december 2026, verbeterpunt 6: "hooguit 20% per stap" hoort bij een stap omhoog (vraag 12); na
    // een VERLAGING (175 -> 425 -> 65 werd "volgende budgetstap") is er geen volgende stap voor te stellen.
    const omlaag = res === "CAMPAIGN_BUDGET" && wijzigingWaarde(r)?.budgetOmhoog === false;
    const eerder = stapPerCampagne.get(c);
    if (!eerder || d >= eerder.datum) stapPerCampagne.set(c, { datum: d, omlaag: eerder && eerder.datum === d ? eerder.omlaag || omlaag : omlaag });
  }
  const stappen = [...stapPerCampagne.entries()].filter(([, x]) => !x.omlaag).sort((a, b) => b[1].datum.localeCompare(a[1].datum)).slice(0, 3).map(([campagne, x]) => ({ campagne, datum: x.datum, ...volgendeStap(x.datum, vandaag) }));
  // Jury maandrun 19 december 2026 (webshop met meubels, punt 7): "vanaf <datum>" met een datum twee weken vóór het rapport leest als
  // een opdracht in het verleden. Een datum die al voorbij is, wordt "mocht al sinds".
  const vanafTekst = (iso: string, wat: string) => (iso <= vandaag ? `mocht al sinds ${datumTekst(iso)} (${wat})` : `vanaf ${datumTekst(iso)} (${wat})`);
  const pStap = stappen.length > 0 ? nieuwePeriode(`volgende budget- of doelstap (hooguit ${DREMPELS.budgetWijzigingMin}%): ${stappen.map((x) => `${x.campagne === "het account" ? "het account" : `"${x.campagne}"`} na de wijziging van ${datumTekst(x.datum)}: ${vanafTekst(x.richtlijnVanaf, "binnen de richtlijn van 1,5 tot 2 weken")}${x.veiligVanaf <= vandaag ? "" : `, ruim veilig vanaf ${datumTekst(x.veiligVanaf)}`}`).join("; ")}`) : null;
  const stapCampagnes = new Set(stappen.map((x) => x.campagne));
  const campagnes = [...new Set([...wijzigingen.map((w) => w.campagne).filter((c): c is string => !!c), ...nieuw, ...nieuwNa])];
  const nogTeVroeg = vandaag < conversies;
  // Review 17 december 2026, punt 4d: een campagne die tegen een afspraak is gepauzeerd, krijgt hier geen "evalueren
  // voordat er opnieuw iets verandert": daar staat de vraag aan de klant (diagnosePauzeTegenAfspraak).
  const zonderActie = new Set(geenActieOp.map((c) => c.trim().toLowerCase()));
  const actieCampagnes = campagnes.filter((c) => !zonderActie.has(c.trim().toLowerCase()));
  // Review 17 december 2026, punt 1: in de tekst eerst de budgetstappen (van en naar), dan de statuswijzigingen, dan de
  // nieuwe budgetten, dan de nieuwste andere; hoogstens tien, minstens zes als er zoveel zijn, in datumvolgorde. Met
  // alleen de zes nieuwste stond er op een echt account geen enkel budgetbedrag in D10.
  const inToelichting = (() => {
    // Jury maandrun 18 december 2026, punt 9: een status- of doelwijziging is zeldzaam en stuurt de evaluatie; die gaan
    // vóór de n-de budgetstap (anders viel een doelverlaging weg achter tien budgetstappen). Daarna de budgetten.
    const rang = (w: Wijzigingsfeit) => (w.statusNaar || /^biedstrategie\b/.test(w.soort) ? 0 : /^budget /.test(w.soort) ? 1 : w.voorrang ? 2 : 3);
    const voor = wijzigingen.filter((w) => rang(w) < 3).length;
    const aantal = Math.max(6, Math.min(TOELICHTING_WIJZIGINGEN_MAX, voor));
    const gesorteerd = [...wijzigingen].sort((a, b) => rang(a) - rang(b));
    // Review 18 december 2026, punt 11: een minimum aan budgetstappen, ook naast tien pauzes of doelwijzigingen.
    const budgetten = gesorteerd.filter((w) => rang(w) === 1).slice(0, Math.min(MIN_BUDGETSTAPPEN, aantal));
    const kies = new Set([...budgetten, ...gesorteerd.filter((w) => !budgetten.includes(w)).slice(0, aantal - budgetten.length)]);
    // Jury maandrun 19 december 2026, verbeterpunt 6 (webshop met meubels): een actie verwijst naar "de eigen wijziging van
    // 12 december" (de laatste wijziging van die campagne, recent.perCampagne), maar D11 noemde die (AI Max uit) niet: hij
    // viel weg achter tien status- en budgetstappen. Elke wijziging op de laatste datum van een campagne komt erin: zolang er
    // plaats is tot TOELICHTING_WIJZIGINGEN_MAX als eigen feit, de rest in één zin (laatsteZin), de nieuwste eerst.
    const laatstePer = new Map<string, string>();
    for (const w of wijzigingen) if (w.campagne && !w.auto && (laatstePer.get(w.campagne) ?? "") < w.datum) laatstePer.set(w.campagne, w.datum);
    const laatste = wijzigingen.filter((w) => w.campagne && !w.auto && laatstePer.get(w.campagne) === w.datum && !kies.has(w))
      .sort((a, b) => b.datum.localeCompare(a.datum) || rang(b) - rang(a));
    const plaats = Math.max(0, TOELICHTING_WIJZIGINGEN_MAX - kies.size);
    for (const w of laatste.slice(0, plaats)) kies.add(w);
    return { lijst: wijzigingen.filter((w) => kies.has(w)), over: laatste.slice(plaats) };
  })();
  const laatsteZin = laatsteWijzigingenZin(inToelichting.over, nieuwePeriode);
  const auto = wijzigingen.some((w) => /Auto-Apply/.test(w.tekst));
  // Vraag 20: na de evaluatiedatum een oordeel per gewijzigde campagne; terugdraaien alleen buiten toeval.
  const geevalueerd = nogTeVroeg ? [] : [...new Map(wijzigingen.filter((w) => w.campagne && vandaag >= plusDagen(w.datum, DREMPELS.evaluatieConversiesDagen))
    .map((w) => [w.campagne as string, w] as const)).values()].map((w) => ({ w, ...evaluatieNaWijziging(blad, w.campagne as string, w.datum, isPiek) }));
  const terugdraaien = geevalueerd.filter((e) => e.oordeel === "hoger_buiten_toeval");
  const evaluatieZin = geevalueerd.length > 0
    ? ` Na de evaluatie: ${geevalueerd.slice(0, 4).map((e) => `"${e.w.campagne}" ${e.oordeel === "hoger_buiten_toeval" ? "kosten per conversie meer dan toeval hoger dan vóór de wijziging" : e.oordeel === "binnen_toeval" ? "verschil binnen toeval" : "nog niet te zeggen"}`).join("; ")}.`
    : "";
  return {
    regel: "A-08", detector: "wijzigingen", uitkomst: "oranje",
    label: `recente eigen wijzigingen: evalueren, niet opnieuw adviseren${afLabel ? `; ${afLabel}` : ""}`,
    toelichting: `${inToelichting.lijst.map((w) => v(w.id)).join("; ")}.${laatsteZin.tekst}${gatZin.tekst}${afZin.tekst ? ` ${afZin.tekst}` : ""}${evaluatieZin}${pStap ? ` Volgende stap: ${v(pStap)}.` : ""}${nieuw.length > 0 ? ` Nieuw met kosten in ${maandTekst(blad.focusMaand)}: ${nieuw.slice(0, 4).map((n) => `"${n}"`).join(", ")}.` : ""}${nieuwNa.length > 0 ? ` Nieuw met kosten na ${maandTekst(blad.focusMaand)} (de lopende maand): ${nieuwNa.slice(0, 4).map((n) => `"${n}"`).join(", ")}.` : ""} ${v(pVerkeer)}.`.trim(),
    bewijs: [...inToelichting.lijst.map((w) => w.id), ...nieuwIds, pVerkeer, ...(pStap ? [pStap] : []), ...gatZin.bewijs, ...afZin.bewijs, ...laatsteZin.bewijs], zekerheid: "middel", campagnes,
    recent: {
      nieuweCampagnes: [...new Set([...nieuwNa, ...wijzigingen.filter((w) => w.campagne && /^nieuw: /.test(w.soort) && /campagne/i.test(w.soort)).map((w) => w.campagne as string)])],
      gewijzigd: [...new Set(wijzigingen.map((w) => w.campagne).filter((c): c is string => !!c))],
      evaluatieVanaf: datumTekst(conversies),
      // Review r11, klein punt: een wijziging door Auto-Apply is geen eigen wijziging; ze houdt geen actie tegen.
      perCampagne: [...wijzigingen.reduce((m, w) => {
        if (!w.campagne || w.auto) return m;
        const e = m.get(w.campagne);
        if (!e || w.datum > e.datum) m.set(w.campagne, { campagne: w.campagne, datum: w.datum, soorten: [...new Set([...(e && e.datum === w.datum ? e.soorten : []), w.soort])] });
        else if (w.datum === e.datum) e.soorten = [...new Set([...e.soorten, w.soort])];
        return m;
      }, new Map<string, { campagne: string; datum: string; soorten: string[] }>()).values()].map((x) => ({
        ...x, verkeerVanaf: datumTekst(plusDagen(x.datum, DREMPELS.evaluatieVerkeerDagen)), conversiesVanaf: datumTekst(plusDagen(x.datum, DREMPELS.evaluatieConversiesDagen)),
        // Op de rapportdatum al te beoordelen (het verkeersvenster is voorbij): geen reden meer om een actie uit te stellen.
        voorbij: plusDagen(x.datum, DREMPELS.evaluatieVerkeerDagen) <= vandaag,
      })),
    },
    gevolgen: {
      verboden: ["evalueer_niet_opnieuw_adviseren", "geen_leerfase_claims"],
      verplicht: [],
      vragen: auto ? ["Staan automatisch toegepaste aanbevelingen bewust aan?"] : [],
      kandidaatActies: nogTeVroeg && actieCampagnes.length > 0 ? [{
        object: actieCampagnes[0],
        // Review correctheid, punt 4: na een budget- of doelstap is de volgende stap van hooguit 20% na 1,5 tot 2 weken geen
        // "opnieuw iets veranderen" (vraag 12); het eindoordeel op conversies blijft na de evaluatiedatum.
        ingreep: stapCampagnes.has(actieCampagnes[0])
          ? `De stap van ${datumTekst(laatste)} volgen: een volgende stap van hooguit ${DREMPELS.budgetWijzigingMin}% mag na 1,5 tot 2 weken (zie de volgende stap), andere wijzigingen pas na de evaluatie; het eindoordeel op conversies vanaf ${datumTekst(conversies)}${actieCampagnes.length > 1 ? ` (ook ${actieCampagnes.slice(1, 3).join(", ")})` : ""}`
          : `De wijziging van ${datumTekst(laatste)} evalueren voordat er opnieuw iets verandert${actieCampagnes.length > 1 ? ` (ook ${actieCampagnes.slice(1, 3).join(", ")})` : ""}`,
        // C12 (F9): "wijziging", geen "ombouw" of "herstructurering": de specialist noemde 1 december "geen grote herbouw".
        waarom: "Een wijziging die nog loopt, beoordeel je niet op haar eerste dagen",
        verwachtEffect: "Een eerlijk oordeel over de wijziging; geen bedrag",
        risico: "Opnieuw ingrijpen voor de evaluatie maakt het effect van beide wijzigingen onmeetbaar",
        wanneer: `verkeer vanaf ${datumTekst(verkeer)}, conversies vanaf ${datumTekst(conversies)}`,
        bewijs: [...wijzigingen.slice(0, 3).map((w) => w.id), pVerkeer, ...(pStap && stapCampagnes.has(actieCampagnes[0]) ? [pStap] : [])],
        laag: "evaluatie",
        waaromNuZo: "Het bureau of de klant wijzigde dit zelf; de reden staat niet in de data",
        conflicten: ["Elke andere actie op dezelfde campagnes vóór de evaluatiedatum maakt het effect van beide onmeetbaar"],
        bijSucces: "Een oordeel over de wijziging op genoeg dagen",
        bijMislukking: "Evalueren kost niets; wat tegenvalt, wordt dan pas een actie",
      }] : terugdraaien.slice(0, 1).map((e): KandidaatActie => ({
        object: e.w.campagne as string,
        ingreep: `De wijziging van ${datumTekst(e.w.datum)} terugdraaien of bijstellen: de kosten per conversie liggen erna meer dan toeval hoger`,
        waarom: "Na de evaluatieperiode is het verschil in kosten per conversie groter dan toeval verklaart (vraag 20)",
        verwachtEffect: "De kosten per conversie van vóór de wijziging terug; geen bedrag",
        risico: "Middel: terugdraaien is zelf een wijziging en kan een leerfase geven",
        wanneer: "na de evaluatie, nu",
        bewijs: [e.w.id, pVerkeer],
        laag: "evaluatie",
        waaromNuZo: "De maand vóór de wijziging tegen de volle maanden erna: een verschil buiten toeval",
        conflicten: ["Niet tegelijk met andere wijzigingen op deze campagne: dan is het effect weer niet te lezen"],
        bijSucces: "De campagne terug op haar oude niveau",
        bijMislukking: "De wijziging opnieuw doorvoeren; de schade is een korte leerfase",
      })),
    },
  };
}

// ── Verliesposten (#40) ─────────────────────────────────────────────────────

export interface Verliespost {
  naam: string;
  kostenId: string;
  aandeelId: string;
  cpaAfstandId: string | null;
  meerkostenId: string | null;
  meerkosten: number;
  /**
   * Eigenaar, vraag 5 (10 dec 2026), B: is "kost geld, levert te weinig op" BEWEZEN (bewijsPost: meer dan toeval tegen de
   * referentie-CPA)? Een post op lage ROAS (bij een groene meting) telt als bewezen zoals voorheen (geen conversietoets).
   */
  bewezen: boolean;
  /** Het feit van de referentie-CPA (doel van de klant of de gemeten CPA over drie maanden); null zonder referentie. */
  referentieId: string | null;
  /** Waarom (nog) geen bewijs: binnen toeval, geen referentie, of een kapotte telling. */
  redenGeenBewijs?: string;
}

/**
 * Campagnes met een groot deel van de kosten tegen een veel hogere CPA (of zonder conversies), de grootste eerst. De
 * markering (DREMPELS.verliesCpaFactor, of nul conversies) wijst de kandidaten aan; of het BEWIJS is, toetst
 * bewijsPost (vraag 5): de kans op zo weinig conversies bij de referentie-CPA kleiner dan 5%. `tellingRood`: licht T
 * (vraag 1); dan bewijst een conversietelling niets.
 */
export function verliesposten(blad: FeitenBlad, roasOnbruikbaar: boolean, tellingRood = false): Verliespost[] {
  const uit: Verliespost[] = [];
  const ref = referentieCpa(blad);
  for (const naam of campagnesInFocus(blad)) {
    const c = { niveau: "campagne" as const, naam };
    const aandeel = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand);
    const kosten = feit(blad, { ...c, metriek: "kosten", relatie: "waarde" });
    if (!aandeel || !kosten || aandeel.waarde < DREMPELS.verliesMinAandeelKosten) continue;
    const conv = feit(blad, { ...c, metriek: "conversies", relatie: "waarde" });
    const cpaAfstand = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "cpa" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;
    const roasAfstand = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "roas" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand) ?? null;
    const duur = (cpaAfstand && cpaAfstand.waarde >= (DREMPELS.verliesCpaFactor - 1) * 100) || (conv?.waarde ?? 0) === 0;
    // Vraag 1 en L-01: een lage ROAS is alleen bewijs bij een groene waardemeting (licht W). Bij een puur leadaccount is W
    // nooit groen (de waarde is geen omzet), ook als de telling en dus de uitkomst groen zijn (review correctheid, punt 1).
    const laagRendement = !roasOnbruikbaar && roasAfstand !== null && roasAfstand.waarde <= (DREMPELS.verliesRoasFactor - 1) * 100;
    if (!duur && !laagRendement) continue;
    const meer = diagFeit(blad, BASIS_MEERKOSTEN, "kosten", { niveau: "campagne", naam });
    const toets = duur ? bewijsPost({ soort: "campagne", kosten: kosten.waarde, conversies: conv?.waarde ?? 0, referentieCpa: ref?.waarde ?? null, tellingRood }) : null;
    const bewezen = laagRendement || toets?.oordeel === "bewijs";
    const redenGeenBewijs = bewezen ? undefined
      : toets?.reden ?? (toets?.oordeel === "geen_referentie" ? "geen doel van de klant en geen gemeten CPA om tegen te toetsen" : "het tekort aan conversies valt nog binnen toeval (vraag 5)");
    uit.push({ naam, kostenId: kosten.id, aandeelId: aandeel.id, cpaAfstandId: cpaAfstand?.id ?? null, meerkostenId: meer?.id ?? null, meerkosten: meer?.waarde ?? kosten.waarde, bewezen, referentieId: ref?.feit.id ?? null, redenGeenBewijs });
  }
  return uit.sort((a, b) => b.meerkosten - a.meerkosten);
}

/**
 * De verliestabel voor stap 1 en 13 (#40): per campagne de meerkosten tegen de account-CPA, de
 * grootste eerst, met de ids zodat het model ernaar kan verwijzen. Een verliespost (diagnoseVerlies)
 * krijgt een bevinding of een motivering; dat staat in de instructie bij de tabel.
 */
export function verliestabelRegels(blad: FeitenBlad, max = 8): string[] {
  const meer = blad.feiten.filter((f) => f.basis === BASIS_MEERKOSTEN && f.periode === blad.focusMaand).sort((a, b) => b.waarde - a.waarde).slice(0, max);
  return meer.map((m) => {
    const c = { niveau: "campagne" as const, naam: m.naam };
    const kosten = feit(blad, { ...c, metriek: "kosten", relatie: "waarde" });
    const aandeel = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === m.naam && f.metriek === "kosten" && f.relatie === "aandeel" && f.basis === "account" && f.periode === blad.focusMaand);
    const conv = feit(blad, { ...c, metriek: "conversies", relatie: "waarde" });
    const cpa = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === m.naam && f.metriek === "cpa" && f.relatie === "vs_gemiddelde" && f.basis === "account" && f.periode === blad.focusMaand);
    const waarde = feit(blad, { ...c, metriek: "waarde", relatie: "waarde" });
    const deel = (f: BladFeit | null | undefined, wat: string) => (f ? `${wat} {${f.id}} ${renderFeit(f, blad)}` : "");
    return `- "${m.naam}": ${[deel(kosten, "kosten"), deel(aandeel, "aandeel"), deel(conv, "conversies"), deel(cpa, "CPA"), deel(waarde, "waarde"), deel(m, "meerkosten")].filter(Boolean).join("; ")}`;
  });
}

export function diagnoseVerlies(blad: FeitenBlad, metingRood: boolean, leads: boolean, wanneer: string, tellingRood = false, roasBruikbaar = !metingRood): Concept[] {
  return verliesposten(blad, !roasBruikbaar, tellingRood).slice(0, 3).map((p): Concept => {
    const bewijs = [p.kostenId, p.aandeelId, ...(p.cpaAfstandId ? [p.cpaAfstandId] : []), ...(p.meerkostenId ? [p.meerkostenId] : []), ...(p.referentieId ? [p.referentieId] : [])];
    const ref = p.referentieId ? `; getoetst tegen de referentie-CPA ${v(p.referentieId)}` : "";
    // Vraag 5 (B): zonder bewijs is het "volgen", oranje, zonder kandidaat "budget herverdelen".
    if (!p.bewezen) {
      return {
        regel: "#40", detector: "verlies", uitkomst: "oranje",
        label: "mogelijke verliespost: veel kosten tegen weinig conversies, maar nog geen bewijs (volgen)",
        toelichting: `"${p.naam}": kosten ${v(p.kostenId)} (${v(p.aandeelId)})${p.cpaAfstandId ? `, kosten per conversie ${v(p.cpaAfstandId)}` : ", geen conversies"}${ref}. Nog geen bewijs: ${p.redenGeenBewijs}.`,
        bewijs, zekerheid: "laag", campagnes: [p.naam],
        gevolgen: {
          ...leeg(),
          verplicht: ["verliespost_bespreken"],
          kandidaatActies: [{
            object: p.naam,
            ingreep: "Volgen en ontleden: zoektermen, advertentiegroepen en bod; geen budget weghalen zolang het tekort binnen toeval valt",
            waarom: "Veel kosten tegen weinig conversies, maar nog niet meer dan toeval verklaart (vraag 5)",
            verwachtEffect: "Een onderbouwd oordeel zodra er genoeg data is; geen bedrag",
            risico: "Laag: ontleden kost geen budget",
            wanneer, bewijs,
            laag: "hygiene",
            waaromNuZo: "Onbekend uit de data waarom de campagne zo is opgezet; de zoektermen en advertentiegroepen laten zien waar het geld heen gaat",
            conflicten: [],
            bijSucces: "Een onderbouwde keuze: bijsturen, of de campagne zo houden",
            bijMislukking: "Ontleden kost geen budget",
          }],
        },
      };
    }
    return {
      regel: "#40", detector: "verlies", uitkomst: "rood",
      label: "verliespost: een groot deel van de kosten tegen veel hogere kosten per conversie dan het account",
      toelichting: `"${p.naam}": kosten ${v(p.kostenId)} (${v(p.aandeelId)})${p.cpaAfstandId ? `, kosten per conversie ${v(p.cpaAfstandId)}` : ", geen conversies"}${p.meerkostenId ? `, ${v(p.meerkostenId)}` : ""}${ref}${p.referentieId ? " (meer dan toeval, vraag 5)" : ""}.`,
      bewijs, zekerheid: leads ? "middel" : "hoog", campagnes: [p.naam],
      gevolgen: {
        ...leeg(),
        verplicht: ["verliespost_bespreken"],
        kandidaatActies: [{
          object: p.naam,
          ingreep: leads
            ? "Kosten per conversie ontleden: welke conversies (leads of verkopen) deze campagne levert, dan zoektermen, advertentiegroepen en bod"
            : "Kosten per conversie ontleden: zoektermen, advertentiegroepen en bod, en het budget herverdelen als het niet beter wordt",
          waarom: "Een groot deel van de kosten tegen veel hogere kosten per conversie dan het account",
          verwachtEffect: "Lagere kosten per conversie, of een onderbouwde keuze om de campagne zo te houden",
          risico: leads ? "Bij leads en verkopen door elkaar kan een dure campagne de verkopen leveren: eerst de mix" : "Een campagne die bovenin de trechter werkt, kan elders conversies voeden",
          wanneer, bewijs,
          laag: "hygiene",
          waaromNuZo: leads
            ? "Onbekend: of deze campagne leads of verkopen levert; zie de vraag welke acties primair tellen"
            : "Onbekend uit de data waarom de campagne zo is opgezet; de zoektermen en advertentiegroepen laten zien waar het geld heen gaat",
          conflicten: metingRood ? ["Bij een rode meting is de CPA van deze campagne onzeker: geen budget weghalen op dit cijfer voordat de meting klopt"] : [],
          bijSucces: "Lagere kosten per conversie, of een onderbouwde keuze om de campagne zo te houden",
          bijMislukking: "Ontleden kost geen budget; een uitsluiting of bodverlaging die verkeer kost, gaat in dezelfde stap terug",
        }],
      },
    };
  });
}

// ── Performance Max als aanvulling (P-01, C15) ──────────────────────────────

export const PMAX_OBJECT = "Performance Max (nieuw, naast Shopping)";

/**
 * C15 (gouden standaard R13, v16; expertregel P-01). Een retailaccount (Shopping of orders) zonder
 * Performance Max krijgt PMax als AANVULLING, met de voorwaarden van P-01 die nog open staan. Zo zegt
 * de analyse niet "nooit" (de specialist ziet het als grote kans) en ook niet "nu" (P-01: niet bij een
 * rode meting). Geen "het account mist PMax": het ontbreken van een type is geen gebrek (P-01, "Niet").
 *
 * De voorwaarden: 1 een betrouwbare waardemeting (A-01 groen, geen leads in de kolom Conversies), 2 genoeg
 * conversies (het hele account minstens DREMPELS.accountMaxZonderDoelMin per maand: eigenaar, vraag 4 en 19 (10 dec 2026);
 * een nieuwe PMax start zonder doel, en "PMax hoeft geen 50"), 3 een feed die werkt (Shopping draait zonder rode
 * aanboddiagnose; de feed zelf blijft een vraag), 4 rust (geen eigen wijzigingen in de geladen
 * geschiedenis, niet in de piek). Voorwaarde 5 en 6 (merkverkeer, als experiment) staan in de ingreep.
 *
 * Open vraag aan de specialist (overzicht hoofdstuk 7, vraag 3): PMax nu of na de meetfix? De
 * verdedigbare standaard is P-01: na de meetfix.
 */
export function diagnosePmax(blad: FeitenBlad, type: AccounttypeUitslag | null, opts: { metingRood: boolean; aanbodRood: boolean; wijzigingenRecent: boolean; piek: boolean; wanneer: string }): Concept | null {
  if (!type || type.pmax || !(type.shopping || type.orders)) return null;
  const conv = accountFeit(blad, "conversies");
  const shoppingAandeel = typeAandelen(blad).find((f) => f.naam.toUpperCase() === "SHOPPING") ?? null;
  const open: Array<{ kort: string; lang: string }> = [];
  if (opts.metingRood || type.leads) open.push({ kort: "de meting groen is", lang: "de waardemeting is niet betrouwbaar (A-01)" });
  if (!conv || conv.waarde < DREMPELS.accountMaxZonderDoelMin) open.push({ kort: "er genoeg conversies zijn", lang: `het account haalde minder dan ${DREMPELS.accountMaxZonderDoelMin} conversies in de focusmaand` });
  if (!type.shopping || opts.aanbodRood) open.push({ kort: "de feed nagelopen is", lang: type.shopping ? "het Shopping-aanbod kromp (S-02)" : "geen Shopping-campagne om de feed aan te zien" });
  if (opts.wijzigingenRecent || opts.piek) open.push({ kort: "het account rustig is", lang: opts.piek ? "de focusmaand is een piek" : "er zijn recente eigen wijzigingen" });
  // Eigenaar, vraag 18 (10 dec 2026), A en B: twee routes. A: een experiment, en de winnaar vervangt de andere
  // (https://support.google.com/google-ads/answer/13825980). B: blijvend naast elkaar op gescheiden producten, alleen als
  // de feed eigen labels heeft om de producten te scheiden (BASIS_CAT_LABEL of BASIS_LABEL_DEKKING boven nul).
  const labels = blad.feiten.find((f) => f.niveau === "account" && (f.basis === BASIS_CAT_LABEL || f.basis === BASIS_LABEL_DEKKING) && f.waarde > 0) ?? null;
  const ingreep = labels
    ? "Performance Max naast Shopping opzetten, langs een van twee routes: als experiment met hetzelfde doel waarbij de winnaar de andere vervangt, of blijvend naast elkaar op gescheiden producten (op de eigen labels van de feed); met een plan voor het merkverkeer (P-01, P-03)"
    : "Performance Max naast Shopping opzetten als experiment met hetzelfde doel, waarbij de winnaar de andere vervangt; met een plan voor het merkverkeer (P-01, P-03)";
  // Eigenaar, vraag 6 (10 dec 2026), keuze B: een nieuw type wacht op de meetfix, maar voorbereiden (feed, assets,
  // doelgroepsignalen) kan nu (wachtOpMeetfix).
  const voorbereiden = wachtOpMeetfix(ingreep, opts.metingRood) ? "; voorbereiden (feed, assets, doelgroepsignalen) kan nu" : "";
  const wanneer = open.length > 0 ? `zodra ${opsomming(open.map((o) => o.kort))} (P-01)${voorbereiden}` : opts.wanneer;
  const kandidaat: KandidaatActie = {
    object: PMAX_OBJECT,
    ingreep,
    waarom: "Er draait geen Performance Max: de feed bereikt alleen Shopping, niet de rest van het netwerk",
    verwachtEffect: "Extra bereik en conversies naast Shopping; geen bedrag te noemen",
    risico: "Performance Max neemt verkeer van Shopping en merk-Search over en optimaliseert op de kolom Conversies: met een onbetrouwbare meting op de verkeerde conversies",
    wanneer,
    laag: "doelgroepen",
    bewijs: ids(conv, shoppingAandeel),
    waaromNuZo: "Onbekend: of Performance Max eerder is geprobeerd of bewust ontbreekt; een vraag aan de klant",
    conflicten: [
      "Neemt verkeer over van de Shopping-campagnes: hun cijfers zijn tijdens de test niet los te lezen (P-02)",
      ...(opts.metingRood ? ["Botst met de meetfix: niet starten voordat de meting groen is"] : []),
    ],
    bijSucces: "Meer bereik op dezelfde feed tegen een vergelijkbaar rendement: betere dynamische retargeting en meer netwerken dan alleen Shopping (vraag 18)",
    bijMislukking: "Het experiment stoppen; Shopping krijgt zijn verkeer terug (een gestopte campagne opnieuw starten kost leerdata, A-10)",
  };
  return {
    regel: "P-01", detector: "pmax", uitkomst: "oranje",
    label: open.length > 0
      ? `geen Performance Max: een aanvulling naast Shopping zodra ${opsomming(open.map((o) => o.kort))}`
      : "geen Performance Max: de voorwaarden zijn in orde, als experiment naast Shopping te overwegen",
    toelichting: `Geen Performance Max met kosten in de focusmaand${shoppingAandeel ? `; Shopping ${v(shoppingAandeel.id)}` : ""}${conv ? `; conversies ${v(conv.id)}` : ""}. ${open.length > 0 ? `Nog open (P-01): ${open.map((o) => o.lang).join("; ")}.` : "De voorwaarden van P-01 zijn in orde."}`,
    bewijs: ids(conv, shoppingAandeel), zekerheid: "middel",
    gevolgen: { ...leeg(), vragen: labels ? [] : [PMAX_LABELVRAAG], kandidaatActies: [kandidaat] },
  };
}

/** Vraag 18: zonder eigen labels in de feed alleen het experiment, met deze vraag. */
export const PMAX_LABELVRAAG = "Heeft de feed eigen labels (custom labels, bijvoorbeeld bestsellers) om producten te scheiden? Dan kan Performance Max ook blijvend naast Shopping op andere producten draaien.";

// ── Vaste vragen aan de klant (C9) ──────────────────────────────────────────

export const VERKOOPKANALEN_VRAAG = "Via welke kanalen verkoopt u: alleen online, ook telefonisch of op offerte, of ook in een showroom of winkel?";
/** Dezelfde vraag voor een webshop (aankoopDominant): zonder offertes (jury maandrun 19 december 2026, verbeterpunt 7). */
export const VERKOOPKANALEN_VRAAG_WEBSHOP = "Verkoopt u alleen via de webshop, of ook in een winkel, via wederverkopers of op een andere manier die Google niet ziet?";

/**
 * C9 (gouden standaard R22, v19): de vragen die de specialist altijd stelt, alleen als het blad of de
 * klant het antwoord niet al heeft. De marge en de orderwaarde (de kosten per verkoop zijn anders niet
 * te beoordelen, R7), de verkoopkanalen (geen showroom aannemen, C12), waarom deze structuur, en hoe de
 * producttitels tot stand kwamen. De orderwaarde staat op het blad als de waarde per conversie een
 * orderwaarde is: een groene meting zonder leads.
 */
export function vasteKlantvragen(blad: FeitenBlad, type: AccounttypeUitslag | null, ctx: Pick<DiagnoseContext, "bedrijf">, opts: { metingGroen: boolean; structuurDiagnose: boolean }): string[] {
  const b = ctx.bedrijf ?? {};
  const uit: string[] = [];
  // Alleen bij een groene meting is de waarde per conversie een orderwaarde (8b; review C-d, punt 3).
  const orderwaardeOpBlad = opts.metingGroen && !type?.leads && blad.spreiding.some((s) => s.metriek === "aov");
  // Jury maandrun 19 december 2026, verbeterpunt 7 (webshop met flessen): komt de waarde vrijwel helemaal uit aankopen
  // (aankoopDominant), dan is de orderwaarde uit aankopen bekend (D10 rekent erop) en gaat de vraag alleen over de marge.
  const webshop = aankoopDominant(blad);
  const orderwaarde = !!b.orderwaardeBekend || orderwaardeOpBlad || webshop;
  if (!b.margeBekend && !orderwaarde) uit.push("Wat is de gemiddelde orderwaarde, en welke brutomarge zit erop? Pas dan zijn de kosten per verkoop te beoordelen.");
  else if (!b.margeBekend) uit.push("Welke brutomarge zit er gemiddeld op een verkoop? Pas dan zijn de kosten per verkoop te beoordelen.");
  else if (!orderwaarde) uit.push("Wat is de gemiddelde orderwaarde? De waarde per conversie in Google is daar nu geen betrouwbare maat voor.");
  if (!b.verkoopkanalenBekend) uit.push(webshop ? VERKOOPKANALEN_VRAAG_WEBSHOP : VERKOOPKANALEN_VRAAG);
  if (!b.structuurToegelicht && (opts.structuurDiagnose || campagnesInFocus(blad).length >= DREMPELS.structuurvraagMinCampagnes)) {
    uit.push("Waarom is het account in deze campagnes verdeeld (merk, productlijn, fase in de trechter), en welke splitsing moet blijven?");
  }
  if (!b.titelsToegelicht && (type?.shopping || type?.pmax)) uit.push("Hoe zijn de producttitels in de feed tot stand gekomen (van de fabrikant, eigen tekst of een tool), en mogen ze worden aangepast?");
  return uit;
}

/** De vraag naar het doel zonder ingesteld doel (GO7, A-16); het format laat hem nooit vallen (C9). */
export const DOELVRAAG = "Welk doel (kosten per lead of verkoop, of ROAS) hoort bij dit account?";
/** Dezelfde vraag voor een webshop waarvan de waarde vrijwel helemaal uit aankopen komt (aankoopDominant): zonder leads. */
export const DOELVRAAG_VERKOOP = "Welk doel (kosten per verkoop of ROAS) hoort bij dit account?";
/** Beide vormen van de doelvraag (kiesVragen, format.ts). */
export const DOELVRAGEN: ReadonlySet<string> = new Set([DOELVRAAG, DOELVRAAG_VERKOOP]);

/**
 * Vanaf dit aandeel (procent) van de conversiewaarde uit aankoopacties (categorie aankoop of verkoop) is het account voor de
 * vragen een webshop: geen vraag naar leads of kosten per lead (jury maandrun 19 december 2026, verbeterpunt 7: bij vrijwel alle
 * waarde uit aankopen vroeg de analyse "leads, orders of allebei?"). Herkomst: de jury ("PURCHASE >= 90% van de waarde").
 */
export const AANKOOP_DOMINANT_PCT = 90;
export function aankoopDominant(blad: FeitenBlad): boolean {
  const f = blad.feiten.find((x) => x.basis === BASIS_AANKOOP_AANDEEL_WAARDE && x.niveau === "account" && x.periode === blad.focusMaand);
  return !!f && f.waarde >= AANKOOP_DOMINANT_PCT;
}

// ── Alles samen ─────────────────────────────────────────────────────────────

// ── Klantfeiten (migratie 129) ──────────────────────────────────────────────

/** De bedrijfsgegevens die de klantfeiten beantwoorden (C9, C12). Onbekend blijft weggelaten. */
export function bedrijfUitKlantfeiten(kf: KlantfeitenVoorDiagnose): Bedrijfsgegevens {
  const b: Bedrijfsgegevens = {};
  if (kf.verkoopkanalen) {
    b.verkoopkanalenBekend = true;
    if (kf.verkoopkanalen.kanalen.includes("showroom")) b.showroom = true;
    else if (kf.verkoopkanalen.volledig) b.showroom = false;
  }
  if (kf.marge) b.margeBekend = true;
  return b;
}

/**
 * Een kandidaat-actie die een afspraak breekt: een verboden ingreep valt weg (de afspraak gaat voor de detector),
 * een uitgestelde krijgt "zodra <voorwaarde>" als wanneer en komt dus niet als iets voor nu terug.
 */
export function pasAfsprakenToe(concepten: Concept[], afspraken: readonly Afspraak[]): void {
  for (const c of concepten) {
    c.gevolgen.kandidaatActies = c.gevolgen.kandidaatActies.flatMap((k) => {
      const a = afspraakVoor(k.ingreep, k.object, afspraken);
      if (a?.uitkomst === "weg") return [];
      const u = uitgesteldeAfspraak(k.ingreep, k.object, afspraken);
      if (!u) return [k];
      return [{ ...k, wanneer: zodraAfspraak(u), conflicten: a ? [...k.conflicten, a.reden] : k.conflicten }];
    });
    // Een label dat een uitgestelde ingreep als "nu" brengt, krijgt de afspraak erbij (PMax: "zodra de meetfix").
    const a = afspraken.find((x) => x.soort === "uitgesteld" && c.detector === "pmax" && x.onderwerp && /performance\s+max|pmax/i.test(x.onderwerp));
    if (a && c.uitkomst !== "niet_beoordeeld") c.label = `${c.label.replace(/: een aanvulling naast Shopping zodra .*$/, "")}: pas zodra ${a.voorwaarde} (afspraak met de klant)`;
  }
}

/** De naam zonder volgnummer aan het eind: "Remarketing #2" en "Remarketing 3" worden "remarketing". */
const naamZonderNummer = (naam: string): string => naam.trim().toLowerCase().replace(/\s*(?:#|nr\.?|no\.?|v)?\s*\d+\s*$/i, "").trim();

/**
 * Eigenaar, vraag 23 (10 dec 2026), keuze A: alleen een mens zet een afspraak op afgelopen; Ctrl PPC vraagt erom zodra
 * er een opvolger is. Een opvolger is een NIEUWE campagne (wijzigingsgeschiedenis of eerste kosten in of na de
 * focusmaand) met dezelfde naam zonder volgnummer ("Remarketing #2" tegen "Remarketing #3"), en niet de campagne zelf.
 * Null zonder campagne in de afspraak of zonder opvolger. Puur.
 */
export function opvolgerVan(afspraak: Pick<Afspraak, "campagne">, nieuweCampagnes: readonly string[]): string | null {
  if (!afspraak.campagne) return null;
  const basis = naamZonderNummer(afspraak.campagne);
  if (!basis) return null;
  return nieuweCampagnes.find((n) => n.trim().toLowerCase() !== afspraak.campagne!.trim().toLowerCase() && naamZonderNummer(n) === basis) ?? null;
}

/** De vraag bij een opvolger (vraag 23): de afspraak blijft gelden tot een mens hem op afgelopen zet. */
export const afspraakOpvolgerVraag = (campagne: string, opvolger: string): string =>
  `Is de afspraak over "${campagne}" voorbij nu "${opvolger}" draait? Alleen u of de klant zet een afspraak op afgelopen; tot dan blijft hij gelden.`;

/**
 * De nieuwe campagnes voor vraag 23: aangemaakt volgens de geladen wijzigingsgeschiedenis, of met de eerste kosten in de
 * focusmaand, of met kosten na de focusmaand en geen ervoor. Puur.
 */
export function nieuweCampagnes(blad: FeitenBlad, wijzigingen: readonly Wijzigingsfeit[], campagnesNaFocus: readonly string[] | null | undefined): string[] {
  const kostenTot = (naam: string, totEnMet: string) => blad.feiten.some((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && isMaand(f.periode) && f.periode <= totEnMet && f.waarde > 0);
  const uit = [
    ...wijzigingen.filter((w) => w.soort === "nieuw: campagne" && w.campagne).map((w) => w.campagne as string),
    ...campagnesInFocus(blad).filter((n) => !kostenTot(n, maandPlus(blad.focusMaand, -1))),
    ...(campagnesNaFocus ?? []).map((n) => n.trim()).filter((n) => n && !kostenTot(n, blad.focusMaand)),
  ];
  return [...new Set(uit)];
}

/** De afspraken als diagnose: bewijs de klantfeiten, het verbod afspraak_klant, en de afspraken voor de actiepoort. */
export function diagnoseAfspraken(afspraken: readonly Afspraak[], nieuw: readonly string[] = []): Concept {
  // Vraag 23 (A): bij een opvolger een vraag; de afspraak zelf blijft (pasAfsprakenToe ongewijzigd).
  const vragen = afspraken.flatMap((a) => { const o = opvolgerVan(a, nieuw); return o && a.campagne ? [afspraakOpvolgerVraag(a.campagne, o)] : []; });
  return {
    regel: "KF", detector: "afspraken", uitkomst: "groen",
    label: `afspraken met de klant: ${afspraken.length} (verboden of uitgestelde ingrepen)`,
    toelichting: `${afspraken.map((a) => `{${a.klantfeitId}}`).join(" ")}. Een verboden ingreep stellen we niet voor; een uitgestelde alleen met "zodra".`,
    bewijs: afspraken.map((a) => a.klantfeitId), zekerheid: "hoog",
    campagnes: [...new Set(afspraken.flatMap((a) => (a.campagne ? [a.campagne] : [])))],
    afspraken: [...afspraken],
    gevolgen: { ...leeg(), verboden: ["afspraak_klant"], vragen: [...new Set(vragen)] },
  };
}

/**
 * Een campagne die na een vastgelegde afspraak "niet pauzeren" toch is gepauzeerd of verwijderd: rood, met de afspraak en
 * de wijziging als bewijs en een vraag aan de klant. Geen kandidaat-actie: weer aanzetten is een keuze van de klant, en
 * de actiepoort zou "weer aanzetten" na een eigen pauze terecht als terugdraaien lezen.
 */
export function diagnosePauzeTegenAfspraak(tegen: readonly PauzeTegenAfspraak[], wijzigingen: readonly Wijzigingsfeit[]): Concept {
  // Review 17 december 2026, punt 4a: met een voorwaarde in de afspraak ("tot de nieuwe opzet staat") en een andere
  // campagne die rond de pauze aanging, kan de voorwaarde vervuld zijn. Dan oranje en de opvolger erbij, geen
  // "tegen de afspraak in" als vaststelling.
  const mogelijk = (p: PauzeTegenAfspraak) => !!p.afspraak.voorwaarde && p.aanElders.length > 0;
  const elders = (p: PauzeTegenAfspraak) => p.aanElders.slice(0, 2).map((x) => `"${x.campagne}" ging op ${datumTekst(x.datum)} aan`).join(", ");
  const zin = (p: PauzeTegenAfspraak) => mogelijk(p)
    ? `"${p.campagne}" is op ${datumTekst(p.datum)} ${p.wat}; de afspraak ({${p.afspraak.klantfeitId}}) was dat niet te doen tot ${p.afspraak.voorwaarde}, en ${elders(p)}: mogelijk is die voorwaarde vervuld`
    : `"${p.campagne}" is op ${datumTekst(p.datum)} ${p.wat}, tegen de vastgelegde afspraak in ({${p.afspraak.klantfeitId}})`;
  const ids = tegen.flatMap((p) => wijzigingen.filter((w) => w.campagne && w.campagne.trim().toLowerCase() === p.campagne.trim().toLowerCase() && w.datum === p.datum && w.statusNaar).map((w) => w.id));
  const alleMogelijk = tegen.every(mogelijk);
  return {
    regel: "KF", detector: "afspraken", uitkomst: alleMogelijk ? "oranje" : "rood",
    label: tegen.length === 1
      ? (alleMogelijk ? `"${tegen[0].campagne}" ${tegen[0].wat} op ${datumTekst(tegen[0].datum)}: nagaan of dat volgens de afspraak met de klant is` : `"${tegen[0].campagne}" ${tegen[0].wat} op ${datumTekst(tegen[0].datum)}, tegen de afspraak met de klant`)
      : `${tegen.length} campagnes gepauzeerd of verwijderd ${alleMogelijk ? "terwijl er een afspraak met de klant over is" : "tegen de afspraak met de klant"}`,
    toelichting: `${tegen.map(zin).join("; ")}. Aankaarten bij de klant: bewust (dan de afspraak bijwerken) of per vergissing.`,
    bewijs: [...tegen.map((p) => p.afspraak.klantfeitId), ...ids], zekerheid: alleMogelijk ? "middel" : "hoog",
    campagnes: tegen.map((p) => p.campagne),
    gevolgen: {
      ...leeg(),
      verboden: ["afspraak_klant"],
      vragen: tegen.map((p) => mogelijk(p)
        ? `"${p.campagne}" staat sinds ${datumTekst(p.datum)} op ${p.wat}; we hadden afgesproken dat niet te doen tot ${p.afspraak.voorwaarde}. ${elders(p).replace(/^./, (c) => c.toUpperCase())}: staat de nieuwe opzet daarmee, en mag de afspraak dan worden afgesloten?`
        : `"${p.campagne}" staat sinds ${datumTekst(p.datum)} op ${p.wat}, terwijl we hadden afgesproken dat niet te doen${p.afspraak.voorwaarde ? ` tot ${p.afspraak.voorwaarde}` : ""}. Was dat bewust, en geldt de afspraak nog?`),
    },
  };
}

/**
 * De campagnes met een budgetwijziging vanaf de focusmaand, maar alleen als de geladen geschiedenis de focusmaand vanaf de
 * eerste dag dekt: de oudste geladen wijziging valt op of vóór die dag. Anders null (onbekend), ook als er wel
 * wijzigingen zijn: een campagne die er dan niet in staat, kan in het ongeladen begin van de maand gewijzigd zijn.
 */
export function budgetWijzigingenDekkend(rijen: readonly Rij[] | null, focusMaand: string): ReadonlySet<string> | null {
  if (!rijen) return null;
  const data = rijen.map((r) => String(r.change_datetime ?? "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (data.length === 0 || data[0] > `${focusMaand}-01`) return null;
  return new Set(rijen.filter((r) => String(r.resource_type ?? "").toUpperCase() === "CAMPAIGN_BUDGET" && String(r.change_datetime ?? "").slice(0, 7) >= focusMaand).map((r) => String(r.campaign_name ?? "").trim()).filter(Boolean));
}

/**
 * De doelen van de biedstrategie per campagne (BASIS_BIEDSTRATEGIE: Doel-CPA of Doel-ROAS, stand van vandaag) met het
 * werkelijke cijfer over drie maanden ernaast, als de klant zelf geen doel opgaf (jury maandrun 17 december 2026, fout e:
 * D25 zei "geen doel ingesteld" terwijl een campagne op een Doel-CPA bood). Null zonder zo'n doel. Bij een kolom die leads
 * en verkopen mengt staat erbij dat de Doel-CPA op die gemengde kolom stuurt.
 */
export function doelenInAccount(blad: FeitenBlad, gemengd: boolean): Concept | null {
  const drie = `${maandPlus(blad.focusMaand, -2)}..${blad.focusMaand}`;
  const doelen = blad.feiten.filter((f) => f.niveau === "campagne" && f.basis === BASIS_BIEDSTRATEGIE && (f.metriek === "cpa" || f.metriek === "roas") && f.periode === blad.focusMaand);
  if (doelen.length === 0) return null;
  const regels = doelen.map((d) => {
    const werkelijk = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === d.naam && f.metriek === d.metriek && f.periode === drie && f.relatie === "waarde" && f.basis !== BASIS_BIEDSTRATEGIE) ?? null;
    return { d, werkelijk, tekst: `"${d.naam}": ${d.metriek === "cpa" ? "Doel-CPA" : "Doel-ROAS"} ${v(d.id)}${werkelijk ? `, werkelijk ${v(werkelijk.id)}` : ", werkelijk niet op het blad"}` };
  });
  const cpa = doelen.some((d) => d.metriek === "cpa");
  return {
    regel: "A-16", detector: "accounttype", uitkomst: "oranje",
    label: `geen doel van de klant, wel ${doelen.length === 1 ? "een doel" : "doelen"} in het account: ${doelen.length} ${doelen.length === 1 ? "campagne biedt" : "campagnes bieden"} op ${cpa ? "een Doel-CPA" : "een Doel-ROAS"}`,
    toelichting: `${regels.map((r) => r.tekst).join("; ")}.${gemengd && cpa ? " De Doel-CPA stuurt op de kolom Conversies, die leads en verkopen samen telt: een lead weegt even zwaar als een order." : ""} Dit zijn de doelen van de biedstrategie, geen doel van de klant voor het hele account.`,
    bewijs: regels.flatMap((r) => ids(r.d, r.werkelijk)), zekerheid: "hoog",
    campagnes: [...new Set(doelen.map((d) => d.naam))],
    aanname: "Er is geen doel van de klant voor het hele account; we leggen het rendement naast de doelen per campagne en de eigen twaalf maanden. Welk doel (CPA of ROAS) en welke marge geldt voor het account?",
    gevolgen: { ...leeg(), vragen: [DOELVRAAG] },
  };
}

/** De kandidaat-diagnoses voor een run; ids D1.. in de volgorde van de detectoren. */
export function stelDiagnoses(blad: FeitenBlad, ctx: DiagnoseContext): DiagnoseUitslag & { accounttype: AccounttypeUitslag | null } {
  const periodes: Periodefeit[] = [];
  const nieuwePeriode = (tekst: string) => {
    const id = `P${blad.periodes.length + periodes.length + 1}`;
    periodes.push({ id, tekst });
    return id;
  };
  const wijzigingen = ctx.wijzigingen ? wijzigingsfeiten(ctx.wijzigingen, blad.valuta) : [];
  // Klantfeiten (migratie 129): wat de klant of de specialist al vastlegde, vult de onbekende bedrijfsgegevens; wat
  // in de context staat, gaat voor.
  const kf = klantfeitenVoorDiagnose(blad.klantfeiten);
  // Jury maandrun 17 december 2026, fout h: een pauze (of verwijdering) tegen een vastgelegde afspraak. Uit alle geladen
  // rijen, niet alleen de wijzigingsfeiten op het blad; een nieuwe campagne telt als aanzetten (review punt 4a).
  const tegenAfspraak = kf.afspraken.length > 0 && ctx.wijzigingen ? pauzeTegenAfspraak(ctx.wijzigingen.map((r) => ({
    datum: String(r.change_datetime ?? "").slice(0, 10), tijd: String(r.change_datetime ?? ""), campagne: String(r.campaign_name ?? "").trim() || null,
    statusNaar: statusNa(r),
  })), kf.afspraken) : [];
  ctx = { ...ctx, bedrijf: { ...bedrijfUitKlantfeiten(kf), ...(ctx.bedrijf ?? {}) } };
  const at = diagnoseAccounttype(blad, ctx);
  const seizoen = diagnoseSeizoen(blad, nieuwePeriode, at.type);
  const wanneer = seizoen.naPiek ? `na de piek, vanaf ${seizoen.naPiek}` : "deze maand";
  // Jury 12 december, verbeterpunt 3: acties die uit de kolom Conversies zijn gehaald (primair naar secundair).
  // Jury 17 december, fout b: ook wat erbij kwam en wat halveerde (definitieBreuken).
  const meetbreuken = definitieBreuken(ctx.conversieactieMaanden ? [...(ctx.conversieactieMaandenEerder ?? []), ...ctx.conversieactieMaanden] : null, blad.focusMaand);
  const breuk = diagnoseBreuk(blad, meetbreuken, ctx.conversieactieMaanden ?? null);
  const signalen = meetSignalen({ instellingen: ctx.accountInstellingen, acties: ctx.conversieacties, strategieen: ctx.strategieen, vandaag: ctx.vandaag });
  const meting = diagnoseMeting(blad, at.type, { ...ctx, klantfeiten: kf, signalen }, seizoen.naPiek ? `nalopen nu; de primaire acties wijzigen ${wanneer}` : "deze maand",
    breuk.some((d) => d.uitkomst === "rood"), seizoen.naPiek);
  const metingRood = meting.uitkomst === "rood";
  // Alleen een GROENE waardemeting (licht W) maakt de omzet per conversie tot orderwaarde (8b) en een lage ROAS tot
  // bewijs (vraag 1). Niet de uitkomst: bij een puur leadaccount telt W niet mee, dus is de uitkomst groen op een groene
  // telling terwijl de waarde een vaste leadwaarde is (review correctheid, punt 1). Zonder lichten: de uitkomst.
  // Jury maandrun 18 december 2026, punt 6: een schone aankoopwaarde naast een gemengde telling maakt de ROAS bruikbaar, niet de
  // waarde PER CONVERSIE (de noemer telt tussenstappen mee; de naspeling gaf anders een orderwaarde van een kwart van de echte).
  const metingGroen = meting.lichten ? meting.lichten.waarde === "groen" && !(meting.lichten.waardeSchoon && meting.lichten.telling !== "groen") : meting.uitkomst === "groen";
  const leads = !!at.type?.leads;
  const aanbod = diagnoseAanbod(blad, seizoen.naPiek ? `nalopen nu, ingrijpen ${wanneer}` : "deze maand");
  // De piekmaanden voor de evaluatie van eigen wijzigingen: november en december bij een retailaccount, zoals de
  // seizoensdiagnose (A-11). Review correctheid, punt 12.
  const retail = !!at.type && (at.type.shopping || at.type.pmax || at.type.orders);
  const isPiek = (m: string) => retail && (m.slice(5) === "11" || m.slice(5) === "12");
  const wijzigingenConcept = diagnoseWijzigingen(blad, ctx.wijzigingen, wijzigingen, ctx.vandaag, nieuwePeriode, ctx.campagnesNaFocus ?? null, isPiek, tegenAfspraak.map((p) => p.campagne),
    { actiefNu: ctx.strategieen ? new Map(ctx.strategieen.map((x) => [x.naam.trim().toLowerCase(), x.actief] as const)) : null });
  const pmax = diagnosePmax(blad, at.type, {
    metingRood, aanbodRood: aanbod.some((d) => d.uitkomst === "rood"), wijzigingenRecent: wijzigingenConcept.uitkomst === "oranje",
    piek: seizoen.concept.uitkomst === "oranje", wanneer: seizoen.naPiek ? wanneer : "na de evaluatie van de andere acties",
  });
  // Blok C-b (detectoren-blok-c.ts): achteraan, zodat de ids van de bestaande diagnoses niet verschuiven.
  const piek = seizoen.concept.uitkomst === "oranje";
  const overlap = diagnoseOverlap(blad, { wanneer });
  const remarketing = diagnoseRemarketing(blad, { strategieen: ctx.strategieen, metingRood, metingGroen, wanneer, lijsten: ctx.doelgroeplijsten, tellingRood: meting.lichten?.telling === "rood", feed: ctx.feedKoppeling });
  // Jury maandrun 19 december 2026, verbeterpunt 7: bij een gemengde telling met een schone aankoopwaarde rekent D10 op de aankopen.
  const aankoopFeitFocus = (basis: string) => blad.feiten.find((f) => f.basis === basis && f.niveau === "account" && f.periode === blad.focusMaand) ?? null;
  const aCpa = aankoopFeitFocus(BASIS_AANKOOP_CPA), aOw = aankoopFeitFocus(BASIS_AANKOOP_ORDERWAARDE);
  const orderwaarde = diagnoseOrderwaarde(blad, {
    type: at.type, metingRood, metingGroen, waardeGroen: meting.lichten?.waarde === "groen", nieuwePeriode,
    aankoop: !!meting.lichten?.waardeSchoon && meting.lichten.telling !== "groen" && aCpa && aOw ? { cpa: aCpa, orderwaarde: aOw } : null,
  });
  const naam = diagnoseNaamTegenInhoud(blad);
  // Blok C-c (detectoren-blok-c-data.ts), ook achteraan: S-01 productdata en de feed, slim bieden.
  const productdata = diagnoseProductdata(blad, at.type, ctx.productdata, { metingRood, wanneer });
  // C1 en C6b leggen dezelfde campagnes tegen dezelfde lat (8b); de biedendiagnose noemt "bundelen" alleen als
  // de structuurdiagnose een bundel heeft.
  const primaireActies = ctx.conversieacties && ctx.conversieacties.length > 0 ? ctx.conversieacties.filter((a) => a.actief && a.primair && a.inConversies !== false).map((a) => a.naam) : null;
  const zelfde = zelfdeActies(ctx.conversieactieMaanden ?? null, primaireActies, structuurVenster(blad.focusMaand).split("..")[0], blad.focusMaand);
  const structuur = diagnoseStructuur(blad, { strategieen: ctx.strategieen, metingRood, piek, zelfdeActies: zelfde });
  const beleid = diagnoseBeleid(blad, { wanneer });
  const merkInPmax = diagnoseMerkInPmax(blad, { strategieen: ctx.strategieen, metingRood, wanneer });
  const autoApply = diagnoseAutoApply(blad, ctx.autoApply);
  // Campagnes met een budgetwijziging in de geladen geschiedenis (vanaf de focusmaand): onbenut budget telt alleen zonder
  // (vraag 8 en 15). Null: de geschiedenis is niet geladen, OF ze dekt de focusmaand niet vanaf de eerste dag (Google
  // bewaart hooguit 30 dagen). Dan is "niet in de set" geen "hetzelfde budget" maar onbekend (review correctheid, punt 6).
  const budgetGewijzigd = budgetWijzigingenDekkend(ctx.wijzigingen ?? null, blad.focusMaand);
  // Jury maandrun 11 december 2026, verbeterpunt 5: een nieuwe campagne die niet meedoet (A-14) naast een krimp van het
  // Shopping-aanbod van hetzelfde merk (S-02) is één vraag (detector-catch.ts).
  // Jury maandrun 18 december 2026, punt 4: de topcampagnes op gemeten verkopen (kansen.ts) en break-even (detectoren-
  // rendement.ts), zodat een topcampagne met groot budgetverlies geen "geen kans" krijgt.
  const be = breakEven(blad);
  const verkoopRang = ctx.conversieactieMaanden && ctx.conversieactieMaanden.length > 0
    ? rendementOpVerkopen({ focusMaand: blad.focusMaand, campagnes: campagneMaandenUitBlad(blad).map((r) => ({ month: `${r.maand}-01`, campaign_name: r.naam, cost: r.kosten })), actieMaanden: ctx.conversieactieMaanden, acties: ctx.conversieactieCategorieen ?? null })
    : null;
  const budgetConcepten = diagnoseBudget(blad, {
    lichten: meting.lichten ?? { telling: metingRood ? "rood" : "onbekend", waarde: metingRood ? "rood" : "onbekend", waardeTelt: true, actiesBekend: false },
    leads, wanneer, budgetGewijzigd, afspraken: kf.afspraken,
    heeftRemarketing: campagnesInFocus(blad).some((n) => /remarketing|retargeting/i.test(n)),
    kansTermen: blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_PMAX_KANS_TERMEN && f.metriek === "telling") ?? null,
    topVerkopen: verkoopRang?.rijen.filter((r) => r.verkopen > 0).map((r) => ({ campagne: r.campagne, verkopen: r.verkopen, roas: r.roas })) ?? null,
    breakEvenOnder: be ? (be.onder ?? be.feit).waarde : null,
    breakEven: be ? be.feit.waarde : null,
  });
  const concepten: Concept[] = [
    at.concept,
    meting,
    ...breuk,
    seizoen.concept,
    diagnoseMix(blad, meetbreuken),
    ...koppelCatchAanAanbod(aanbod, budgetConcepten, blad, { strategieen: ctx.strategieen, wijzigingen: ctx.wijzigingen, catalogus: ctx.catalogus, merkUitsluitingen: ctx.merkUitsluitingen ?? null }),
    ...budgetConcepten,
    wijzigingenConcept,
    ...diagnoseVerlies(blad, metingRood, leads, "deze maand", meting.lichten?.telling === "rood", metingGroen),
    ...(pmax ? [pmax] : []),
    structuur,
    ...(overlap ? [overlap] : []),
    ...(remarketing ? [remarketing] : []),
    diagnoseUitsluitingen(blad, { wanneer }),
    ...(orderwaarde ? [orderwaarde] : []),
    ...(naam ? [naam] : []),
    ...(productdata ? [productdata] : []),
    {
      ...diagnoseSlimBieden(blad, {
        strategieen: ctx.strategieen, bundels: structuur.gevolgen.kandidaatActies.length > 0,
        // Beslisbomen pakket 1: dezelfde acties (vraag 4), de lichten (vraag 8), de meetfix (vraag 6, 13).
        conversieactieMaanden: ctx.conversieactieMaanden ?? null,
        primaireActies,
        lichten: meting.lichten, metingRood, wanneer,
        budgetGewijzigd,
      }),
      // Specialist 8d: een gemeten leerfase (biedstatus LEARNING_*, migratie 135) laat "terug in de leerfase" staan.
      leerfaseGemeten: (ctx.strategieen ?? []).filter((c) => /^LEARNING/i.test(String(c.biedSysteemStatus ?? ""))).map((c) => c.naam),
    },
    // Pakket 1 (detectoren-sync-stand.ts), achteraan: afkeuringen en zichtbaarheid; null zonder gemeten bron.
    ...(beleid ? [beleid] : []),
    // Beslisbomen pakket 2 (vraag 16), achteraan zodat de D-ids niet verschuiven: merkverkeer in Performance Max.
    ...(merkInPmax ? [merkInPmax] : []),
    // Auto-Apply (besluit eigenaar 11 december 2026), achteraan zodat de D-ids niet verschuiven.
    ...(autoApply ? [autoApply] : []),
  ];

  // GO7: geen doel is geen "op schema".
  // Jury maandrun 17 december 2026, fout e: "geen doel ingesteld" terwijl er een Doel-CPA op een campagne stond. Geen doel
  // van de KLANT is iets anders dan geen doel in het account: de doelen van de biedstrategie staan er dan met het werkelijke
  // cijfer ernaast (doelenInAccount).
  const accountDoelen = !ctx.doelenIngesteld ? doelenInAccount(blad, !!at.type?.leads && !!at.type?.orders) : null;
  if (accountDoelen) concepten.push(accountDoelen);
  else if (!ctx.doelenIngesteld) {
    concepten.push({
      regel: "A-16", detector: "accounttype", uitkomst: "niet_beoordeeld", label: "geen doel ingesteld: geen oordeel 'op schema'",
      toelichting: "Er is geen CPA- of ROAS-doel van de klant; een prognose is een verwachting, geen doel.",
      bewijs: [], zekerheid: "hoog", redenNietBeoordeeld: "Geen doel ingesteld (client_targets, client_settings en sop_client_config leeg).",
      aanname: "Zonder doel beoordelen we het rendement tegen de eigen twaalf maanden, niet tegen een zelfgekozen norm. Welk doel (CPA of ROAS) en welke marge geldt?",
      // De marge vraagt vasteKlantvragen (C9), samen met de orderwaarde.
      gevolgen: { ...leeg(), vragen: [DOELVRAAG] },
    });
  }
  // De afspraken met de klant (klantfeiten): een kandidaat-actie die een verboden ingreep voorstelt, valt weg; een
  // uitgestelde krijgt "zodra ..." als wanneer. De afspraken zelf als diagnose, achteraan (geen ids die verschuiven).
  if (kf.afspraken.length > 0) {
    pasAfsprakenToe(concepten, kf.afspraken);
    concepten.push(diagnoseAfspraken(kf.afspraken, nieuweCampagnes(blad, wijzigingen, ctx.campagnesNaFocus)));
  }
  // Beslisbomen pakket 3 (vraag 25), helemaal achteraan (geen ids die verschuiven): Video en nieuwe klanten, alleen met
  // een signaal; null zonder.
  const grenzen = diagnoseGrenzen(blad, { wanneer, metingRood, orders: !!at.type?.orders, heeftRemarketing: campagnesInFocus(blad).some((n) => /remarketing|retargeting/i.test(n)), klantenlijsten: telKlantenlijsten(ctx.doelgroeplijsten) });
  if (grenzen) concepten.push(grenzen);
  // Jury maandrun 17 december 2026, fout h en verbeterpunt 6: een pauze (of verwijdering) van een campagne met een
  // vastgelegde afspraak "niet pauzeren" wordt altijd gemeld, met de vraag aan de klant: rood, of oranje als de
  // voorwaarde van de afspraak vervuld kan zijn (review punt 4a). Helemaal achteraan (geen ids die verschuiven).
  if (tegenAfspraak.length > 0) concepten.push(diagnosePauzeTegenAfspraak(tegenAfspraak, wijzigingen));
  // Jury maandrun 18 december 2026, punt 4: budget en rendement als eigen diagnose (detectoren-rendement.ts), helemaal
  // achteraan (geen ids die verschuiven). De waarde is schoon uit aankopen (licht W bij een vervuilde telling) of uit
  // verkopen (waardeUitVerkopenSinds); anders telt alleen een groene waarde.
  // Review van 19 december 2026, punt 4: een verkoopimport in batches (waardeVoorlopig) is geen schone waarde: de waarde van de
  // maand is nog niet compleet. En waar de waarde ook leads of tussenstappen bevat, rekent MR-01 op de aankoopwaarde.
  const uitVerkopen = !!meting.waardeUitVerkopenSinds && !meting.waardeVoorlopig;
  const waardeSchoon = !!meting.lichten?.waardeSchoon || uitVerkopen;
  // Jury maandrun 19 december 2026, verbeterpunt 6 (webshop met vuurtafels): de opschaling van eind november stond niet
  // in D7 en niet bij de marginale ROAS, terwijl juist die stappen de extra kosten brachten. Uit de geladen rijen (niet de
  // wijzigingsfeiten: die zijn begrensd en de nieuwste gaan voor).
  const opschalingen = budgetVerhogingenIn(ctx.wijzigingen ?? [], blad.focusMaand);
  const opschalingId = opschalingen.length > 0 ? nieuwePeriode(`budgetverhogingen in ${maandTekst(blad.focusMaand)} (wijzigingsgeschiedenis): ${opschalingen.map((o) => `${datumTekst(o.datum)} "${o.campagne}" van ${formatBedrag(o.van, blad.valuta, { decimalen: o.van % 1 === 0 ? 0 : 2 })} naar ${formatBedrag(o.naar, blad.valuta, { decimalen: o.naar % 1 === 0 ? 0 : 2 })} per dag (+${Math.round(((o.naar - o.van) / o.van) * 100)}%)`).join("; ")}`) : null;
  const marginaal = diagnoseMarginaalRendement(blad, {
    opschaling: opschalingId ? { id: opschalingId, campagnes: opschalingen.map((o) => o.campagne) } : null,
    lichten: meting.lichten, waardeSchoon, wanneer, wijzigingen, vandaag: ctx.vandaag, voorlopig: !!meting.waardeVoorlopig,
    opAankopen: uitVerkopen && !meting.lichten?.waardeSchoon ? "eis" : meting.lichten?.waardeSchoon ? "voorkeur" : "nee",
  });
  if (marginaal) concepten.push(marginaal);
  const plafond = diagnoseBudgetplafond(blad, {
    strategieen: ctx.strategieen, piek, lichten: meting.lichten, waardeSchoon,
    wanneer: wachtOpMeetfix("extra budget", metingRood) ?? "deze maand", marginaalOnder: marginaal?.uitkomst === "rood", budgetGewijzigd,
  });
  if (plafond) {
    concepten.push(plafond);
    // Eén budgetstap per campagne: de kans op een topcampagne (A-13) wijkt voor het plafond op dezelfde campagne. Review van
    // 19 december 2026, punt 12: staan AL haar campagnes op het plafond, dan valt de A-13-diagnose helemaal weg (anders staan
    // er twee budgetregels in de samenvatting); anders verliest ze alleen de actie op die campagnes.
    const opPlafond = new Set((plafond.campagnes ?? []).map((c) => c.toLowerCase()));
    if (plafond.gevolgen.kandidaatActies.length > 0) {
      for (const c of budgetConcepten) {
        if (c.regel !== "A-13" || c.uitkomst !== "oranje") continue;
        if ((c.campagnes ?? []).length > 0 && (c.campagnes ?? []).every((n) => opPlafond.has(n.toLowerCase()))) {
          const i = concepten.indexOf(c);
          if (i >= 0) concepten.splice(i, 1);
        } else c.gevolgen.kandidaatActies = c.gevolgen.kandidaatActies.filter((k) => !opPlafond.has(k.object.toLowerCase()));
      }
    }
  }
  // Review van 19 december 2026, punt 11, met de jury van 18 december (punt e, "de verklaring is een tautologie"): draagt één
  // campagne de daling en stond juist die campagne op haar dagbudget (BP-01), dan is het budget de verklaring, niet "geen
  // marktbeweging" alleen. Het label zegt dat; de rem op markttaal blijft.
  const mixConcept = concepten.find((c) => c.detector === "mix" && c.mixDrager);
  if (mixConcept?.mixDrager && plafond?.uitkomst === "rood" && mixConcept.mixDrager.richting === "daling"
    && (plafond.campagnes ?? []).some((c) => c.toLowerCase() === mixConcept.mixDrager!.campagne.toLowerCase())) {
    mixConcept.mixDrager = { ...mixConcept.mixDrager, budgetplafond: true };
    mixConcept.label = mixConcept.label.replace(/; geen marktbeweging\)$/, "): die campagne stond in de focusmaand op haar dagbudget (budgetplafond), dus het budget remde, geen marktbeweging");
  }
  const waardebieden = diagnoseWaardebiedenZonderDoel(blad, { strategieen: ctx.strategieen, lichten: meting.lichten, waardeSchoon, naPiek: seizoen.naPiek });
  if (waardebieden) concepten.push(waardebieden);
  // Jury maandrun 19 december 2026, verbeterpunt 10: apparaten als eigen rij met een conclusie en het aantal verkopen
  // (detector-segmenten.ts), helemaal achteraan (geen ids die verschuiven).
  const apparaten = diagnoseApparaten(blad, {
    waardeBruikbaar: metingGroen || waardeSchoon, nieuwePeriode,
    verkopen: verkoopRang?.venster ? { aantal: verkoopRang.totaalVerkopen, van: verkoopRang.venster.van, tot: verkoopRang.venster.tot } : null,
  });
  if (apparaten) concepten.push(apparaten);
  // Verbeterpunt 7: een webshop (aankoopDominant) krijgt de doelvraag zonder leads.
  if (aankoopDominant(blad)) for (const c of concepten) c.gevolgen.vragen = c.gevolgen.vragen.map((q) => (q === DOELVRAAG ? DOELVRAAG_VERKOOP : q));
  // Jury maandrun 19 december 2026, punt 8: Search-campagnes zonder zichtbare doelgroeplijsten terwijl er lijsten met leden
  // op Zoeken zijn (data-die-er-is.ts, R13-RLSA). Helemaal achteraan: geen ids die verschuiven.
  const rlsa = diagnoseRlsa(blad, { lijsten: ctx.doelgroeplijsten });
  if (rlsa) concepten.push(rlsa);
  const diagnoses = concepten.map((c, i): Diagnose => ({ id: `D${i + 1}`, ...c }));
  const klantvragen = vasteKlantvragen(blad, at.type, ctx, { metingGroen, structuurDiagnose: diagnoses.some((d) => d.detector === "structuur" && (d.uitkomst === "rood" || d.uitkomst === "oranje")) });
  return { diagnoses, periodes, wijzigingen, accounttype: at.type, klantvragen };
}

/** Hangt de diagnoses, de nieuwe periodes en de wijzigingen aan het blad: {D3}, {P9} en {W1} worden invulbaar. */
export function koppelDiagnoses(blad: FeitenBlad, uitslag: DiagnoseUitslag): void {
  blad.periodes.push(...uitslag.periodes);
  blad.wijzigingen = [...uitslag.wijzigingen];
  blad.diagnoses = [...uitslag.diagnoses];
}

/** Bestaat een id op het blad (feit, periode, ranglijst, bron, wijziging)? */
export function bestaatOpBlad(blad: FeitenBlad, id: string): boolean {
  return blad.perId.has(id) || blad.periodes.some((p) => p.id === id) || blad.lijsten.some((l) => l.id === id)
    || blad.bronnen.some((b) => b.id === id) || (blad.wijzigingen ?? []).some((w) => w.id === id) || (blad.klantfeiten ?? []).some((k) => k.bladId === id);
}

/** Alle bewijs-ids van een set diagnoses (voor de selectie per stap, review R9). */
export function bewijsIds(diagnoses: readonly Diagnose[]): string[] {
  return [...new Set(diagnoses.flatMap((d) => [...d.bewijs, ...d.gevolgen.kandidaatActies.flatMap((k) => k.bewijs)]))];
}

/** Bevestigt een detector een breuk? Alleen dan mag "acuut", "breuk" of "ingestort" (A-02). */
export function breukBevestigd(diagnoses: readonly Diagnose[] | undefined): boolean {
  return (diagnoses ?? []).some((d) => d.detector === "breuk" && d.uitkomst === "rood");
}

/** Is de verandering breed over de types? Alleen dan mag "de markt" de verklaring zijn (G-02). */
export function marktBevestigd(diagnoses: readonly Diagnose[] | undefined): boolean {
  const lijst = diagnoses ?? [];
  if (lijst.some((d) => d.gevolgen.verboden.includes("geen_markt_zonder_typeontleding"))) return false;
  return lijst.some((d) => d.detector === "mix" && d.uitkomst === "groen");
}

/**
 * Mag de sectorbenchmark mee (ontwerp 3.2: geen_sectorbenchmark)? Niet als de sector NIET is ingesteld
 * en de meting rood is: dan is de sector afgeleid uit een accounttype dat zelf een aanname is, en de
 * conversiekolom (leads en orders door elkaar) is niet te vergelijken met een sectortabel. Review B2:
 * stap 1 kreeg stil "ecommerce_mid_ticket", stap 13 "hybrid", in dezelfde run.
 */
export function sectorbenchmarkToegestaan(opts: { sectorIngesteld: boolean; diagnoses: readonly Diagnose[] | undefined }): boolean {
  if (opts.sectorIngesteld) return true;
  return !(opts.diagnoses ?? []).some((d) => d.detector === "meting" && d.uitkomst === "rood");
}

export const UITKOMST_LABEL: Record<DiagnoseUitkomst, string> = { groen: "groen", oranje: "oranje", rood: "rood", niet_beoordeeld: "niet beoordeeld" };

/** Het blok voor de prompt van een stap: de kandidaat-diagnoses met bewijs en gevolgen. */
export function diagnoseRegels(diagnoses: readonly Diagnose[]): string[] {
  return diagnoses.map((d) => {
    const gevolg = [
      d.gevolgen.verboden.length > 0 ? `verboden: ${d.gevolgen.verboden.join(", ")}` : "",
      d.gevolgen.verplicht.length > 0 ? `verplicht: ${d.gevolgen.verplicht.join(", ")}` : "",
    ].filter(Boolean).join("; ");
    const bewijs = d.bewijs.length > 0 ? ` Bewijs: ${d.bewijs.map((id) => `{${id}}`).join(" ")}.` : "";
    const reden = d.uitkomst === "niet_beoordeeld" && d.redenNietBeoordeeld ? ` Reden: ${d.redenNietBeoordeeld}` : "";
    const aanname = d.aanname ? ` AANNAME (vraag om bevestiging): ${d.aanname}` : "";
    return `{${d.id}} [${d.regel}] ${UITKOMST_LABEL[d.uitkomst]}, zekerheid ${d.zekerheid}: ${d.label}. ${d.uitkomst === "niet_beoordeeld" ? "" : d.toelichting}${bewijs}${reden}${aanname}${gevolg ? ` (${gevolg})` : ""}`.replace(/\s+/g, " ").trim();
  });
}

