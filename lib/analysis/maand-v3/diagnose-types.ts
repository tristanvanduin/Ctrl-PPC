// De vorm van een DIAGNOSE van de maandanalyse (blok B2; ontwerp fase 1, onderdeel 2).
//
// Een diagnose is de uitkomst van een detector in code (diagnose.ts): wat er met het account aan de
// hand is, met BEWIJS als ids op het feitenblad, en de gevolgen die de poort en het format lezen.
// Het model kiest daaruit en onderbouwt; het verzint geen diagnose die de code niet ziet ("acute
// breuk" zonder detector die het bevestigt, "krimpende markt" zonder ontleding per campagnetype).
//
// Dit is DetectionResult (lib/signals/types.ts) met twee toevoegingen: bewijs-ids in plaats van losse
// waarden, en gevolgen (verboden, verplichtingen, vragen, kandidaat-acties).

import type { ActieLaag } from "./actielagen";
import type { Afspraak } from "@/lib/memory/klantfeiten";

/** De detectoren; elk heeft een regel uit voorwerk/expertregels.md. */
/**
 * Blok C-b (detectoren-blok-c.ts): "structuur" (C1, versnippering over een lang venster), "overlap"
 * (C13, naam tegen inhoud), "remarketing" (C3, opbouw), "uitsluitingen" (C4, inventaris; een bijzaak,
 * nooit hoofddiagnose) en "orderwaarde" (C7, de CPA naast de gemiddelde productprijs en de afgeleide band).
 */
export type DetectorNaam = "accounttype" | "meting" | "breuk" | "seizoen" | "mix" | "aanbod" | "budget" | "wijzigingen" | "verlies" | "structuur" | "pmax"
  | "overlap" | "remarketing" | "uitsluitingen" | "orderwaarde"
  // Blok C-c (detectoren-blok-c-data.ts): S-01 productdata en de feed (C5), te weinig data voor slim bieden (C6b).
  | "productdata" | "bieden"
  // Blok C-d: de afspraken met de klant uit de klantfeiten (migratie 129, lib/memory/klantfeiten.ts).
  | "afspraken"
  // Pakket 1 van het sync-advies (detectoren-sync-stand.ts): afkeuringen en zichtbaarheid (S-03).
  | "beleid"
  // Beslisbomen pakket 2 (detectoren-blok-c.ts): merkverkeer in Performance Max (eigenaar, vraag 16; regel "V16").
  | "merk"
  // Beslisbomen pakket 3 (detectoren-sync-stand.ts): grenzen van het advies, Video en nieuwe klanten (eigenaar, vraag 25; regel "V25").
  | "grenzen"
  // Auto-Apply (besluit eigenaar 11 december 2026, detectoren-sync-stand.ts; regel "AA-01").
  | "autoapply"
  // Jury maandrun 18 december 2026 (detectoren-rendement.ts): het rendement van een opschaling (MR-01) en waardebieden
  // zonder doel (WD-01).
  | "rendement"
  // Jury maandrun 19 december 2026 (detector-segmenten.ts): apparaten als eigen rij met een conclusie (SG-01).
  | "segment"
  // Jury maandrun 19 december 2026, punt 8 (data-die-er-is.ts): Search zonder zichtbare doelgroeplijsten (R13-RLSA). Een eigen
  // naam, niet "remarketing": de regel "afbouwen is nooit de enige remarketingactie" (format.ts, C3) hoort bij de opbouw van
  // een remarketingcampagne, niet bij observatie op Search.
  | "doelgroepen";

export type DiagnoseUitkomst = "groen" | "oranje" | "rood" | "niet_beoordeeld";

/**
 * Een meetlicht (beslisbomen, eigenaar vraag 1 en 2, 10 dec 2026): "onbekend" is nooit groen (GO7).
 */
export type Licht = "groen" | "oranje" | "rood" | "onbekend";

/**
 * De twee meetlichten (eigenaar, vraag 1 (10 dec 2026): telling en waarde apart). T: mag je sturen op conversies, CPA
 * en Doel-CPA? W: mag je sturen op ROAS en waardebieden? `waardeTelt`: telt W mee voor de uitkomst van de meetdiagnose
 * (eigen afleiding, beslisboom meting hoofdstuk 0: een leadaccount dat op telling biedt, stuurt niet op W).
 * `actiesBekend`: de conversieacties zijn bekend (vraag 2: anders is W hoogstens oranje).
 */
export interface MeetLichten {
  telling: Licht;
  waarde: Licht;
  waardeTelt: boolean;
  actiesBekend: boolean;
  /**
   * Jury maandrun 18 december 2026, punt 6: de conversiewaarde komt voor minstens DREMPELS.aankoopWaardeMinAandeel uit
   * aankoopacties. Dan is de waarde (en de ROAS: waarde gedeeld door kosten) schoon, ook als de kolom Conversies vervuild is:
   * een rode telling maakt de waarde dan niet rood. Weggelaten: niet zo.
   */
  waardeSchoon?: boolean;
}

/**
 * Een campagne tegen de lat voor bieden (biedlat.ts; specialist 8c): onder 15, grijs 15-30, veilig vanaf 30 conversies
 * per maand over het structuurvenster. `perMaand12` staat alleen als context in de toelichting (vraag 14).
 */
export interface Biedband {
  campagne: string;
  type: string;
  strategie: string;
  perMaand: number;
  perMaand12: number | null;
  band: "onder" | "grijs" | "veilig";
  /** De conversieacties waar de campagne haar conversies uit haalt; null: niet bekend. */
  acties: string[] | null;
}

/**
 * Poortregels die een diagnose aan- of uitzet. De diagnosepoort (diagnosepoort.ts) handhaaft de
 * verboden die zich in een zin laten herkennen; de rest stuurt de prompt en het format.
 */
export type PoortRegelId =
  | "geen_woord_breuk"                  // A-02: "acuut", "breuk", "ingestort" zonder bevestigde breuk
  | "geen_markt_zonder_typeontleding"   // A-02/G-02: "de markt kromp" terwijl één type de daling draagt
  | "geen_roas_advies"                  // A-01: telling rood (geen enkel oordeel op ROAS)
  | "geen_roas_per_maand"               // vraag 1: waarde kapot, telling goed: ROAS alleen als richting over >= 3 maanden
  | "geen_conversieoordeel"             // vraag 1: telling kapot: geen oordeel op conversies, CPA of ROAS
  | "geen_roas_als_rendement"           // L-01, ontwerp 3.2: leads, ROAS is geen rendement
  | "geen_waardebieden_advies"          // A-01/A-06
  | "eerste_bevinding_is_meting"        // A-01
  | "zeg_kosten_per_lead"               // L-01
  | "geen_account_cpa_als_kostprijs"    // G-01
  | "noem_piek_apart"                   // A-11
  | "geen_strategiewissel_in_piek"      // A-11
  | "evalueer_niet_opnieuw_adviseren"   // A-08
  | "geen_leerfase_claims"              // A-09
  | "geen_budget_x_cpa_rekensom"        // A-13
  | "geen_opschalen_op_leadkolom"       // A-13/L-01
  | "verliespost_bespreken"             // foutenlijst #40
  // Blok C (gouden standaard, lessen R5, R6, R20; overzicht hoofdstuk 4):
  | "geen_showroom_aannemen"            // C12: geen showroom of fysieke winkel zonder feit (F1)
  | "lens_breder_dan_maand"             // C8/R6: een prestatieoordeel ook over meer dan een maand
  | "geen_bijzaak_als_hoofddiagnose"    // C14/R20: QS, optimalisatiescore, labels, uitsluitingen
  | "geen_rsa_bulk_herschrijven"        // C10/R5: niet alle RSA's tegelijk herschrijven
  | "geen_verwijderen_zonder_resultaat" // C10/R5: zoekwoorden zonder resultaat pauzeren, niet verwijderen
  | "geen_producten_verwijderen"        // C10/R5: producten zonder verkoop pauzeren of in een eigen bucket
  | "geen_samenvoegen_zonder_voorwaarde" // C10/R2: samenvoegen alleen met voorwaarde, na meting, feed en doelgroepen
  | "geen_budget_weg_op_lage_roas"      // C10/A-01: niet bezuinigen op een lage ROAS terwijl de meting rood is
  // Blok C-b (detectoren op data die er al is):
  | "geen_kannibalisatiebedrag"         // C13/B-05: overlap is een observatie met een vraag, geen "kannibalisatie kost X"
  | "cpa_naast_orderwaarde"             // C7/R7: een CPA-oordeel noemt de orderwaarde, en alleen per order
  | "remarketing_niet_alleen_afbouwen" // C3/R13: pauzeren of afschalen is nooit de enige remarketingactie
  // Blok C-c:
  | "geen_feedconclusie_zonder_productdata" // C5/S-01: geen "herstel de Merchant Center-koppeling" of "geen feed" zonder productrijen
  | "geen_handmatig_verouderd"          // C6b/A-06: "handmatige CPC is verouderd" is geen oordeel bij te weinig conversies
  | "geen_slim_bieden_zonder_volume"    // C6b/A-06: geen overstap naar slim bieden (Max. conversies, Doel-CPA/ROAS) onder de lat
  // Blok C-d:
  | "geen_cpa_te_hoog_binnen_band"      // C7/8b: een CPA binnen (of onder) de afgeleide CPA-bandbreedte is nooit "te hoog"
  | "afspraak_klant"                    // klantfeiten: een verboden actie niet voorstellen, een uitgestelde alleen met "zodra"
  // Jury maandrun 18 december 2026:
  | "geen_afschalen_op_budgetplafond";  // BP-01: niet afschalen of "de schaal beperken" als het budget de grens is en de ROAS boven break-even ligt

/**
 * Een actie die de code voorstelt; het model en het format kiezen eruit (ontwerp sectie 8). De laag
 * (actielagen.ts, C2) bepaalt de volgorde van ingrijpen; de vier velden van C11 (gouden standaard,
 * R4: "waarom is het zo, welke conflicten, wat levert het op, wat kost het als het mislukt") staan in
 * de bijlage van het rapport, niet in de tabel op pagina 1.
 */
export interface KandidaatActie {
  /** De campagne, of "Conversiemeting (account)" en dergelijke: nooit "Account". */
  object: string;
  ingreep: string;
  /** Waarom, in woorden zonder eigen getallen; het bewijs staat in `bewijs`. */
  waarom: string;
  verwachtEffect: string;
  risico: string;
  /** Wanneer: een datum uit een P-feit of een voorwaarde ("na de piek", "na actie 1"). */
  wanneer: string;
  /** De laag van ingrijpen (C2): meting, feed, doelgroepen, structuur in die volgorde; hygiëne, bijsturing en evaluatie ernaast. */
  laag: ActieLaag;
  /** C11: waarom het NU zo is, als feit uit de data of als vraag aan de klant ("onbekend: ..."). */
  waaromNuZo: string;
  /** C11: wat ermee botst (een andere actie, een lopende wijziging, de leerfase). Leeg: geen bekend conflict. */
  conflicten: string[];
  /** C11: wat het oplevert als het lukt (in woorden, geen bedrag). */
  bijSucces: string;
  /** C11: wat het kost als het mislukt, en de weg terug. */
  bijMislukking: string;
  bewijs: string[];
  /** Wie het doet; leeg is het bureau. */
  wie?: string;
  /**
   * De actie in één klantzin (hooguit 160 tekens) voor "Wat we gaan doen", als de ingreep zelf te lang is (opsommingen van
   * acties en campagnes). Jury maandrun 19 december 2026, punt 3. Weggelaten: het format maakt hem uit de ingreep.
   */
  klantKort?: string;
  /**
   * Een vastgesteld mechanisme dat vóór de rest komt (jury maandrun 17 december 2026, verbeterpunt 5: de Catch-opzet):
   * het format neemt hem altijd op en zet hem direct na de meting, in de top drie.
   */
  voorrang?: boolean;
  /**
   * Een actie die niet aan het maximum verloren mag gaan (jury maandrun 18 december 2026, verbeterpunt 5: Auto-Apply uit, een
   * stap zonder risico, viel weg). Het format neemt haar op zoals de meting: bij vijf acties vervangt zij de zwakste rij
   * buiten de keten.
   */
  beschermd?: boolean;
}

export interface Diagnose {
  /** D1, D2, ...: in vaste volgorde van de detectoren. */
  id: string;
  /** De regel uit expertregels.md ("A-01"). */
  regel: string;
  detector: DetectorNaam;
  uitkomst: DiagnoseUitkomst;
  /** Kort, zonder getallen ("waardemeting onbruikbaar om op te sturen"). */
  label: string;
  /** Eén of twee zinnen met verwijzingen ({A12}); de code vult de getallen in. */
  toelichting: string;
  /**
   * Een korte zin met verwijzingen ({A12}) voor "wat speelt" in de samenvatting, achter het label (jury maandrun 18 december
   * 2026: de marginale ROAS tegen break-even hoort in In het kort, terwijl het label zonder getallen blijft).
   */
  kern?: string;
  /** Ids op het feitenblad (feiten, periodes, ranglijsten, wijzigingen). Leeg alleen bij niet_beoordeeld. */
  bewijs: string[];
  zekerheid: "hoog" | "middel" | "laag";
  redenNietBeoordeeld?: string;
  /**
   * Wat de code AANNEEMT omdat het niet is ingesteld (accounttype, doelen, meetprofiel; GO7). Een
   * aanname staat altijd met de vraag om bevestiging in het rapport, nooit stil.
   */
  aanname?: string;
  /** Campagnes waar de diagnose over gaat (budget, aanbod, wijzigingen, verlies). */
  campagnes?: string[];
  /**
   * Het vastgestelde Catch-mechanisme (detector-catch.ts): de hoofdcampagnes die het verkeer kwijt zijn en de nieuwe
   * campagnes op de hogere prioriteit. Een samenvoeging van die hoofdcampagnes wacht daarop.
   */
  catchOpzet?: { hoofd: string[]; nieuw: string[] };
  /** De afspraken met de klant (detector "afspraken"): de actiepoort en het format houden zich eraan. */
  afspraken?: Afspraak[];
  /** Alleen op de diagnose "meting": de twee meetlichten (vraag 1). */
  lichten?: MeetLichten;
  /**
   * Alleen op de diagnose "meting" (besluit eigenaar 13 december 2026): het aantal conversies blijft zichtbaar; deze zin
   * zegt welke actie er mogelijk in ontbreekt (een primaire actie die normaal telt en nu 0 is). Leeg: geen kanttekening.
   */
  kanttekeningTelling?: string;
  /**
   * Alleen op de diagnose "meting" (jury maandrun 17 december 2026, fout e): de kolom Conversies mengt leads en verkopen,
   * maar de conversiewaarde komt sinds deze maand vrijwel helemaal uit verkopen (kansen.ts, WAARDE_UIT_VERKOPEN_MIN): de
   * waarde is dan bruikbaar als ROAS op verkopen, de telling niet. Weggelaten: niet zo.
   */
  waardeUitVerkopenSinds?: string;
  /**
   * Alleen op de diagnose "meting" (review van 19 december 2026, punt 4): de verkopen komen via een import in batches en de
   * waarde van de focusmaand is nog niet compleet (batchImport). Dan telt de waarde niet als schoon voor het rendement
   * (MR-01, BP-01, WD-01). Weggelaten: niet zo.
   */
  waardeVoorlopig?: boolean;
  /**
   * Alleen op de diagnose "mix" (review van 19 december 2026, punt 11): het account is vrijwel één campagnetype en één campagne
   * (met haar voorganger) draagt het grootste deel van de verandering. Weggelaten: niet zo.
   */
  mixDrager?: { campagne: string; richting: "daling" | "stijging"; budgetplafond?: boolean };
  /**
   * Alleen op de diagnose "meting" (jury maandrun 18 december 2026, punt 6): de conversiewaarde komt voor minstens
   * DREMPELS.aankoopWaardeMinAandeel uit aankoopacties. De waarde is dan schoon (ROAS bruikbaar), ook als de kolom
   * Conversies vervuild is; de samenvatting noemt de aankopen. Weggelaten: niet zo.
   */
  waardeUitAankopen?: {
    /** Ids op het blad (diagnose-feiten.ts, aankoopFeiten): aandeel van de waarde, aankopen, aankoopwaarde, ROAS en kosten per aankoop. */
    aandeelWaarde: string; aankopen: string; waarde: string; roas: string | null; cpa: string | null;
    /** Acties zonder aankoopcategorie die in de focusmaand meetelden in de kolom Conversies. */
    vervuilers: string[];
  };
  /** Alleen op de diagnose "bieden": elke campagne tegen de lat (8c, vraag 4). */
  biedbanden?: Biedband[];
  /** Alleen op de diagnose "bieden": conversies per maand van het hele account over het venster (vraag 4). */
  accountPerMaand?: number;
  /** Alleen op de diagnose "bieden": alle campagnes halen hun conversies uit dezelfde acties; null: onbekend (vraag 4). */
  zelfdeActies?: boolean | null;
  /** Bieden (vraag 13): de groepen campagnes die samen een portfolio kunnen zijn (biedlat.ts, portfolioGroepen). */
  portfolioGroepen?: string[][];
  /** Alleen op de diagnose "bieden": onder de aanbeveling van Google (PMax, Demand Gen; vraag 19), een bijzaak, nooit een fout. */
  bijzaken?: string[];
  /** Alleen op de diagnose "bieden": campagnes met een gemeten leerfase (LEARNING_*, migratie 135; specialist 8d). */
  leerfaseGemeten?: string[];
  /**
   * Alleen op de diagnose "wijzigingen" (A-08): wat er de laatste weken zelf gebouwd of gewijzigd is, en vanaf wanneer
   * het op conversies te beoordelen is. De actieregels (actieregels.ts) maken van een advies om iets te bouwen dat er al
   * staat "evalueer vanaf <datum>" (jury maandrun 11 december 2026, fout d).
   */
  recent?: {
    nieuweCampagnes: string[];
    gewijzigd: string[];
    evaluatieVanaf: string;
    /**
     * Per campagne de laatste eigen wijziging (YYYY-MM-DD), wat er veranderde en vanaf wanneer het verkeer te beoordelen is
     * (jury maandrun 18 december 2026, verbeterpunt 2: "wanneer" van een actie op zo'n campagne volgt die datum).
     */
    perCampagne?: Array<{ campagne: string; datum: string; soorten: string[]; verkeerVanaf: string; conversiesVanaf: string; voorbij?: boolean }>;
  };
  gevolgen: {
    verboden: PoortRegelId[];
    verplicht: PoortRegelId[];
    vragen: string[];
    kandidaatActies: KandidaatActie[];
  };
}

/** Een tekstfeit over een wijziging in het account (W1, W2, ...), uit ads_change_history. */
export interface Wijzigingsfeit {
  id: string;
  datum: string;
  campagne: string | null;
  soort: string;
  tekst: string;
  /** Een statuswijziging: de nieuwe status (ENABLED, PAUSED, REMOVED); anders afwezig (wijziging-waarden.ts). */
  statusNaar?: string | null;
  /** Een budget- of statuswijziging: gaat voor bij de keuze van de feiten en in de toelichting van D10. */
  voorrang?: boolean;
  /** Minstens één rij van deze wijziging kwam van Auto-Apply (isAutoApply); geen eigen wijziging. */
  auto?: boolean;
}
