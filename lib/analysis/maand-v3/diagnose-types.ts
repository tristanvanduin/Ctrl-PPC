// De vorm van een DIAGNOSE van de maandanalyse (blok B2; ontwerp fase 1, onderdeel 2).
//
// Een diagnose is de uitkomst van een detector in code (diagnose.ts): wat er met het account aan de
// hand is, met BEWIJS als ids op het feitenblad, en de gevolgen die de poort en het format lezen.
// Het model kiest daaruit en onderbouwt; het verzint geen diagnose die de code niet ziet ("acute
// breuk" zonder detector die het bevestigt, "krimpende markt" zonder ontleding per campagnetype).
//
// Dit is DetectionResult (lib/signals/types.ts) met twee toevoegingen: bewijs-ids in plaats van losse
// waarden, en gevolgen (verboden, verplichtingen, vragen, kandidaat-acties).

/** De detectoren; elk heeft een regel uit voorwerk/expertregels.md. */
export type DetectorNaam = "accounttype" | "meting" | "breuk" | "seizoen" | "mix" | "aanbod" | "budget" | "wijzigingen" | "verlies";

export type DiagnoseUitkomst = "groen" | "oranje" | "rood" | "niet_beoordeeld";

/**
 * Poortregels die een diagnose aan- of uitzet. De diagnosepoort (diagnosepoort.ts) handhaaft de
 * verboden die zich in een zin laten herkennen; de rest stuurt de prompt en het format.
 */
export type PoortRegelId =
  | "geen_woord_breuk"                  // A-02: "acuut", "breuk", "ingestort" zonder bevestigde breuk
  | "geen_markt_zonder_typeontleding"   // A-02/G-02: "de markt kromp" terwijl één type de daling draagt
  | "geen_roas_advies"                  // A-01: waardemeting rood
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
  | "verliespost_bespreken";            // foutenlijst #40

/** Een actie die de code voorstelt; het model en het format kiezen eruit (ontwerp sectie 8). */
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
  /** 1 = eerst (meting), 2 = wat kosten maakt zonder te werken, 3 = de rest (ontwerp sectie 8). */
  prioriteit: 1 | 2 | 3;
  bewijs: string[];
  /** Wie het doet; leeg is het bureau. */
  wie?: string;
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
}
