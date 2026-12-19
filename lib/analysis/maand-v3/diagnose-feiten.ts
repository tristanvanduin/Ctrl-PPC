// De feiten die de diagnoselaag nodig heeft en die het register (lib/eval/cijfercontrole.ts) niet
// zelf maakt: het bewijs van de detectoren (diagnose.ts) moet een id op het feitenblad hebben, en het
// model mag het getal noemen ({A88}) zonder dat de cijferpoort het weigert.
//
//   - Leads en orders (A-03): het aandeel van de conversies in zoekwoordrijen met een lage of geen
//     waarde per conversie, en van de waarde in rijen met een hoge. In de run van 8 december: 86% van
//     de Search-conversies waren leads van 20 of 0, 98% van de waarde zat in orders; de route noemde
//     het account "E-commerce (ROAS)" en de KPI-keten noemde leadwaarde "AOV" (#35, #55).
//   - Mix per campagnetype (G-02): welk deel van de verandering van het account een type draagt. De
//     run noemde een daling die vrijwel helemaal in Shopping zat "een krimpende zoekmarkt" (#0, #83).
//   - Geschikte vertoningen (S-02): vertoningen gedeeld door het vertoningsaandeel. Shopping verloor
//     71% en 92% van zijn aanbod terwijl de IS steeg; niemand zag het (#36, #74).
//   - Meerkosten tegen de account-CPA (#40): de twee grootste verliesposten (35% van de kosten)
//     kwamen in geen enkele stap voor.
//
// De bases zijn tekst zonder cijfers: de ingevulde tekst gaat door de cijferpoort, en een "40" in een
// label leest daar als een tweede getal. De drempels staan in drempels.ts.
//
// Zuiver en zonder IO.

import { telLijstenOpZoeken } from "./doelgroeplijsten";
import { aantalOngewensteWijzigingen, beoordeelAutoApply, type AutoApplyBewijs } from "@/lib/analysis/auto-apply";
import { maandPlus, type Feit, type SegmentRij } from "@/lib/eval/cijfercontrole";
import { median } from "@/lib/util/stats";
import { losPerMatch, lijstKoppelingen, UITSLUITING_MATCHTYPES, type UitsluitingenInventaris } from "@/lib/analysis/uitsluitingen-telling";
import { DREMPELS } from "./drempels";
import { isMerkCampagne } from "@/lib/second-opinion/zoektermen";
import { compact, eigenMerken } from "@/lib/second-opinion/kansen";
import { weekNaam } from "./weekverdeling";

export const BASIS_LEADRIJEN = "van de conversies, in zoekwoordrijen met een lage of geen waarde per conversie (leads)";
export const BASIS_ORDERRIJEN = "van de conversiewaarde, in zoekwoordrijen met een hoge waarde per conversie (orders)";
export const BASIS_VASTE_WAARDE = "de meest voorkomende waarde per conversie in de zoekwoordrijen";
export const BASIS_VASTE_WAARDE_AANDEEL = "van de conversies, op de meest voorkomende waarde per conversie";
export const BASIS_MIX_YOY = "van de verandering van het account jaar op jaar";
export const BASIS_MIX_MOM = "van de verandering van het account maand op maand";
export const BASIS_GESCHIKT = "geschikte vertoningen: vertoningen gedeeld door het vertoningsaandeel";
export const BASIS_GESCHIKT_VERSCHIL = "geschikte vertoningen tegen de mediaan van de drie maanden ervoor";
export const BASIS_MEERKOSTEN = "meerkosten: kosten min conversies maal de account-CPA";
// Blok C-b (detectoren-blok-c.ts):
export const BASIS_STRUCTUUR = "conversies over het structuurvenster (de laatste vijf volle maanden)";
/** Het kostenaandeel van de campagne in hetzelfde venster als de conversies ernaast (jury maandrun 12 december 2026, punt 8). */
export const BASIS_STRUCTUUR_AANDEEL = "van de kosten van het account over hetzelfde venster (de laatste vijf volle maanden)";
export const BASIS_DOELGROEP_AANDEEL = "van de doelgroepkosten van de campagne";
export const BASIS_OVERLAP = "van de zoektermkosten in Search, op termen die in meer dan één Search-campagne staan";
export const BASIS_OVERLAP_TERMEN = "zoektermen in meer dan één Search-campagne";
/**
 * C7 herzien (aanvulling 8b van de specialist, bindend): de AOV is de gemiddelde PRODUCTPRIJS, niet omzet per
 * conversie. Uit de productprijzen van de producten met kosten (google_ads_product_performance.mc_price).
 */
export const BASIS_AOV_PRODUCTPRIJS = "gemiddelde productprijs: het gemiddelde van de prijzen van de producten met kosten";
export const BASIS_AOV_PRODUCTEN = "producten met kosten en een prijs";
/** Zonder productprijzen: omzet per conversie over de twaalf maanden. Alleen bruikbaar bij een GROENE meting. */
export const BASIS_AOV_OMZET = "omzet per conversie over de geladen maanden: terugval zonder productprijzen, alleen bruikbaar bij een groene meting";
export const BASIS_MARGE_AANNAME = "aangenomen brutomarge (geen opgave van de klant)";
export const BASIS_MARGE_KLANT = "brutomarge volgens de klantfeiten";
export const BASIS_CPA_BAND_ONDER = "afgeleide CPA-bandbreedte, ondergrens: een vijfde van de marge op de gemiddelde productprijs (afgeleid, geen doel van de klant)";
export const BASIS_CPA_BAND_BOVEN = "afgeleide CPA-bandbreedte, bovengrens: de helft van de marge op de gemiddelde productprijs, zodat er winst overblijft (afgeleid, geen doel van de klant)";
/**
 * De band op de TERUGVAL (omzet per conversie, zonder productprijzen) onder een eigen basis: alleen bruikbaar bij een
 * groene meting, net als die terugval. Onder dezelfde basis als de band op de productprijs stond hij bij een rode
 * meting op het blad als bruikbare band (review C-d, punt 15).
 */
export const BASIS_CPA_BAND_ONDER_TERUGVAL = "afgeleide CPA-bandbreedte op de omzet per conversie, ondergrens: alleen bruikbaar bij een groene meting (afgeleid, geen doel van de klant)";
export const BASIS_CPA_BAND_BOVEN_TERUGVAL = "afgeleide CPA-bandbreedte op de omzet per conversie, bovengrens: alleen bruikbaar bij een groene meting (afgeleid, geen doel van de klant)";
export const BASIS_UITSL_LOS = "losse uitsluitingen (campagne en advertentiegroep) in de actieve campagnes, stand van de laatste sync";
/** Per matchtype een eigen basis: de feiten staan op accountniveau en verschillen alleen daarin. */
export const basisUitslLosMatch = (matchtype: string): string => `losse uitsluitingen in de actieve campagnes, matchtype ${matchtype.toLowerCase()}`;
export const BASIS_UITSL_LOS_AANDEEL = "van de uitsluitingen in de actieve campagnes, los (niet in een gedeelde lijst)";
export const BASIS_UITSL_KOPPELINGEN = "uitsluitingen in gedeelde lijsten, geteld per gekoppelde actieve campagne";
export const BASIS_UITSL_UNIEK_LOS = "unieke losse uitsluitingen (tekst en matchtype) in de actieve campagnes";
export const BASIS_UITSL_UNIEK_LIJST = "unieke uitsluitingen in de gedeelde lijsten aan de actieve campagnes";
export const BASIS_UITSL_LIJSTEN = "gedeelde uitsluitingslijsten aan de actieve campagnes";
export const BASIS_UITSL_DUBBEL = "losse uitsluitingen die ook in een lijst aan dezelfde campagne staan";
export const BASIS_UITSL_CONFLICT = "uitsluitingen met de tekst van een eigen zoekwoord in dezelfde campagne (na te kijken)";
// Blok C-c (C6: conversieacties, migratie 127; C5: custom labels).
export const BASIS_CA_CONVERSIES = "van de conversies in de kolom Conversies, uit deze conversieactie";
export const BASIS_CA_WAARDE = "van de conversiewaarde, uit deze conversieactie";
export const BASIS_LABEL_DEKKING = "van de kosten van de Shopping-producten, op producten met een custom label";
/**
 * Hetzelfde aandeel, maar de productrijen kwamen niet allemaal binnen (laadProductLabels stopte op zijn plafond):
 * dan gaat het over de geladen rijen, niet over alle producten, en beslist het niet over bucketing (review C-c,
 * punt 6: eerst waren het de 300 duurste rijen, onder een basis die "de Shopping-producten" beloofde).
 */
export const BASIS_LABEL_DEKKING_AFGEKAPT = "van de kosten van de geladen Shopping-productrijen (niet alle producten), op producten met een custom label";

// Pakket 1 van het sync-advies (10 december 2026; lib/sync/pakket1.ts, migratie 135): standen van vandaag, geen
// maandcijfers. Ze staan onder de focusmaand zoals de uitsluitingen (C4), met "stand" in de basis.
export const BASIS_CAT_PRODUCTEN = "producten in de catalogus van Google Ads (shopping_product), stand van de laatste wekelijkse ophaal";
export const BASIS_CAT_NIET_GESCHIKT = "producten in de catalogus die Google niet toont (status niet geschikt), stand";
export const BASIS_CAT_BEPERKT = "producten in de catalogus die Google beperkt toont, stand";
export const BASIS_CAT_MET_FOUT = "producten in de catalogus met een fout in de feed (issue met ernst ERROR, geen campagne- of biedissue), stand";
/** Producten die in geen enkele campagne zitten (issue not_eligible_in_any_campaign): een keuze over assortiment of productgroepen, geen feedfout. */
export const BASIS_CAT_GEEN_CAMPAGNE = "producten in de catalogus die in geen enkele campagne zitten (not_eligible_in_any_campaign), stand";
/**
 * Issues van Google die over de campagne of het bod gaan, niet over de feed (jury maandrun 12 december 2026, punt 8: 547
 * van de 551 "feedfouten" waren not_eligible_in_any_campaign). Een product telt alleen als feedfout met een ander ERROR-issue.
 */
export const CAMPAGNE_ISSUES: ReadonlySet<string> = new Set(["not_eligible_in_any_campaign", "low_manual_bids"]);
const issueLijst = (v: unknown): string[] => String(v ?? "").toLowerCase().split(/[\s,;|]+/).map((x) => x.trim()).filter(Boolean);
export const BASIS_CAT_LABEL = "van de producten in de catalogus, met minstens één custom label (stand)";
export const BASIS_CAT_ZONDER_VERTONINGEN = "producten in de catalogus zonder vertoningen in de dertig dagen tot de ophaal";
export const BASIS_ADV_AFGEKEURD = "actieve advertenties in actieve campagnes die Google afkeurde (stand)";
export const BASIS_ADV_BEPERKT = "actieve advertenties in actieve campagnes die Google beperkt toont (stand)";
export const BASIS_ADV_ZWAK = "actieve advertenties in actieve campagnes met advertentiesterkte slecht (stand)";
export const BASIS_ASSET_AFGEKEURD = "assets van Performance Max die Google afkeurde (stand)";
export const BASIS_ZW_ACTIEF = "actieve zoekwoorden in actieve campagnes en advertentiegroepen (stand, ook zonder vertoningen)";
export const BASIS_ZW_ZELDEN = "actieve zoekwoorden die Google zelden toont wegens weinig zoekvolume (stand)";
export const BASIS_ZW_AFGEKEURD = "actieve zoekwoorden die Google afkeurde (stand)";
export const BASIS_ZW_LAGE_QS = "actieve zoekwoorden met een lage kwaliteitsscore (stand)";
export const BASIS_LIJST_TE_KLEIN = "open remarketinglijsten onder de minimale grootte van Google Ads (stand)";
/** De zoektermkosten van Performance Max (campaign_search_term_view, migratie 135) en het deel op termen die ook in Search lopen. */
export const BASIS_PMAX_ZT_KOSTEN = "zoektermkosten van Performance Max (campaign_search_term_view)";
export const BASIS_PMAX_ZT_OVERLAP = "van de zoektermkosten van Performance Max, op termen die in dezelfde maand ook in een Search-campagne kosten hadden";
/**
 * Jury maandrun 19 december 2026, punt 8: de doelgroeplijsten met genoeg leden op Zoeken (stand), voor de RLSA-detector
 * (data-die-er-is.ts). Zonder "Similar to", gesloten of uitgezette lijsten; een "system-defined" kopie telt één keer.
 */
export const BASIS_LIJST_ZOEKEN = "doelgroeplijsten met genoeg leden op Zoeken, stand";
export const BASIS_LIJST_TE_KLEIN_GETARGET = "open remarketinglijsten onder de minimale grootte die in de laatste drie maanden verkeer hadden in een campagne (stand)";
/** De onderdelen van de kwaliteitsscore (quality_info, stand) bij de zoekwoorden met een lage kwaliteitsscore. */
export const BASIS_ZW_QS_CTR = "zoekwoorden met een lage kwaliteitsscore en een verwachte CTR onder het gemiddelde (stand)";
export const BASIS_ZW_QS_ADV = "zoekwoorden met een lage kwaliteitsscore en een advertentierelevantie onder het gemiddelde (stand)";
export const BASIS_ZW_QS_LP = "zoekwoorden met een lage kwaliteitsscore en een ervaring op de bestemmingspagina onder het gemiddelde (stand)";
/**
 * Beslisbomen pakket 2 (eigenaar, vraag 15 en 16, 10 dec 2026). De zoektermkansen die niet benut worden: zoektermen van
 * Performance Max met conversies over drie maanden t/m de focusmaand die als zoekwoord (exacte tekst) in geen actieve
 * campagne staan; de route "een ander campagnetype" bij herverdelen. En het merkverkeer in Performance Max: het deel van
 * de zoektermkosten en -conversies op termen met een merkwoord (de zoekwoorden van de merkcampagnes, of opgegeven merktermen).
 */
export const BASIS_PMAX_KANS_TERMEN = "zoektermen van Performance Max met conversies (drie maanden t/m de focusmaand) die als zoekwoord in geen actieve campagne staan";
export const BASIS_PMAX_KANS_CONVERSIES = "conversies van de zoektermen van Performance Max die als zoekwoord in geen actieve campagne staan (drie maanden t/m de focusmaand)";
export const BASIS_PMAX_MERK_KOSTEN = "van de zoektermkosten van Performance Max in de focusmaand, op termen met een merkwoord";
export const BASIS_PMAX_MERK_CONVERSIES = "van de zoektermconversies van Performance Max in de focusmaand, op termen met een merkwoord";
/**
 * Beslisbomen pakket 3 (eigenaar, vraag 24, 10 dec 2026): de kwaliteitsscore is per zoekwoord, en dat lukt niet met enorme
 * aantallen: hoogstens DREMPELS.zoekwoordenPerGroepMax actieve zoekwoorden per advertentiegroep (ads_keyword_inventaris).
 */
export const BASIS_ZW_GROEPEN_TE_VOL = "actieve advertentiegroepen met meer actieve zoekwoorden dan de grens per advertentiegroep (stand)";
export const BASIS_ZW_IN_VOLLE_GROEPEN = "actieve zoekwoorden in advertentiegroepen boven de grens per advertentiegroep (stand)";
/** Auto-Apply (besluit eigenaar 11 december 2026, lib/analysis/auto-apply.ts; migratie 141): actieve abonnementen. */
export const BASIS_AA_ACTIEF = "automatisch toegepaste aanbevelingen aan (Auto-Apply, stand)";
/** Daarvan niet toegestaan (alles behalve advertentierotatie en conflicterende uitsluitingen verwijderen). */
export const BASIS_AA_ONGEWENST = "automatisch toegepaste aanbevelingen aan die uit horen (Auto-Apply, stand)";
/**
 * Wijzigingen die Auto-Apply in het venster deed (vanaf het begin van de focusmaand tot vandaag, de toelichting van AA-01
 * noemt de data) en die niet onder de twee toegestane vallen (ads_change_history).
 */
export const BASIS_AA_WIJZIGINGEN = "wijzigingen door Auto-Apply die niet onder de toegestane vallen (sinds het begin van de focusmaand, wijzigingsgeschiedenis)";

/**
 * Jaar op jaar op gelijke definitie: alleen de conversieacties die in BEIDE maanden in de kolom Conversies telden
 * (definitieBreuken; jury maandrun 17 december 2026, fout b: tot dan haalde de code alleen de uitgehaalde acties weg, en
 * telden acties die er later bij kwamen in de focusmaand gewoon mee).
 */
export const BASIS_YOY_GELIJKE_DEFINITIE = "op gelijke definitie: alleen de conversieacties die in beide maanden in de kolom Conversies telden";
/** De conversies van één actie in de kolom Conversies in één maand (bij een definitiebreuk: wat erbij kwam, eraf ging of halveerde). */
export const BASIS_CA_AANTAL = "conversies van deze conversieactie in de kolom Conversies";

// ── Jury maandrun 18 december 2026 (punten 4 en 6): rendement, break-even en aankopen ────────────────────────────

/** Het marginale rendement van een opschaling: de extra conversiewaarde gedeeld door de extra kosten. */
export const BASIS_MARGINAAL_ROAS = "marginale ROAS: de extra conversiewaarde gedeeld door de extra kosten, tegen de maand ervoor";
/** Hetzelfde op de waarde uit aankoopacties (categorie aankoop of verkoop): bij leads of tussenstappen in de waarde. */
export const BASIS_MARGINAAL_ROAS_AANKOOP = "marginale ROAS op aankopen: de extra conversiewaarde uit aankoopacties gedeeld door de extra kosten, tegen de maand ervoor";
/** Break-even op ROAS: één gedeeld door de marge (aangenomen of van de klant). */
export const BASIS_BREAKEVEN_AANNAME = "break-even ROAS: één gedeeld door de aangenomen brutomarge (geen opgave van de klant)";
export const BASIS_BREAKEVEN_KLANT = "break-even ROAS: één gedeeld door de brutomarge volgens de klantfeiten";
/** De onderkant van de break-evenband (bij de bovenkant van de margeband), alleen zonder marge van de klant. */
export const BASIS_BREAKEVEN_BAND_ONDER = "break-even ROAS bij de bovenkant van de margeband (geen opgave van de klant)";
/** De aankopen: conversies en waarde uit acties met een verkoopcategorie (PURCHASE en verwanten), in de kolom Conversies. */
export const BASIS_AANKOPEN = "conversies uit aankoopacties (categorie aankoop of verkoop) in de kolom Conversies";
export const BASIS_AANKOOP_WAARDE = "conversiewaarde uit aankoopacties (categorie aankoop of verkoop)";
export const BASIS_AANKOOP_AANDEEL_WAARDE = "van de conversiewaarde, uit aankoopacties";
export const BASIS_AANKOOP_AANDEEL_CONVERSIES = "van de conversies in de kolom Conversies, uit aankoopacties";
export const BASIS_AANKOOP_ROAS = "ROAS op aankopen: de conversiewaarde uit aankoopacties gedeeld door de kosten";
export const BASIS_AANKOOP_CPA = "kosten per aankoop: de kosten gedeeld door de conversies uit aankoopacties";
/** Jury maandrun 19 december 2026, verbeterpunt 7: de orderwaarde uit aankopen (D10 rekent daarop bij een gemengde telling). */
export const BASIS_AANKOOP_ORDERWAARDE = "orderwaarde uit aankopen: de conversiewaarde uit aankoopacties gedeeld door de conversies uit aankoopacties";
/**
 * De lat voor opschalen zonder doel (budgetlat.ts, latVoor, bron "band"): de bovenkant van de afgeleide CPA-band min
 * DREMPELS.latBandMarge. Een eigen feit, zodat de diagnose het getal afdrukt waarmee gerekend wordt (jury maandrun 18
 * december 2026, punt 7: de tekst noemde de bovenkant van de band, de code rekende met 80% daarvan).
 */
export const BASIS_LAT_BAND = "de lat voor opschalen: de bovenkant van de afgeleide CPA-band min 20% (afgeleid, geen doel van de klant)";
/** De ROAS van een campagne in een hele week van de focusmaand, uit de dagcijfers (weekcampagnes.ts). */
export const BASIS_WEEK_ROAS_CAMPAGNE = "ROAS van de campagne in deze hele week (dagcijfers)";

/**
 * De bovenkant van de margeband zonder marge van de klant (jury maandrun 17 december 2026, verbeterpunt 1). Hier en niet in
 * kansen.ts: de diagnosefeiten (break-evenband) en de kansen lezen dezelfde band; kansen.ts importeert dit bestand al.
 */
export const MARGE_BAND_BOVEN = 0.5;
/** De categorieën van Google (conversion_action.category) die een verkoop zijn (kansen.ts, en de aankoopfeiten hier). */
export const VERKOOP_CATEGORIEEN: ReadonlySet<string> = new Set(["PURCHASE", "STORE_SALE", "SUBSCRIBE_PAID", "CONVERTED_LEAD"]);

/** Alle bases van dit bestand: feit-render schrijft ze als label, feitenblad nummert ze achteraan. */
export const DIAGNOSE_BASES: ReadonlySet<string> = new Set([
  BASIS_LEADRIJEN, BASIS_ORDERRIJEN, BASIS_VASTE_WAARDE, BASIS_VASTE_WAARDE_AANDEEL, BASIS_MIX_YOY, BASIS_MIX_MOM,
  BASIS_GESCHIKT, BASIS_GESCHIKT_VERSCHIL, BASIS_MEERKOSTEN,
  BASIS_STRUCTUUR, BASIS_STRUCTUUR_AANDEEL, BASIS_DOELGROEP_AANDEEL, BASIS_OVERLAP, BASIS_OVERLAP_TERMEN,
  BASIS_AOV_PRODUCTPRIJS, BASIS_AOV_PRODUCTEN, BASIS_AOV_OMZET, BASIS_MARGE_AANNAME, BASIS_MARGE_KLANT, BASIS_CPA_BAND_ONDER, BASIS_CPA_BAND_BOVEN,
  BASIS_CPA_BAND_ONDER_TERUGVAL, BASIS_CPA_BAND_BOVEN_TERUGVAL,
  BASIS_UITSL_LOS, ...UITSLUITING_MATCHTYPES.map(basisUitslLosMatch), BASIS_UITSL_LOS_AANDEEL, BASIS_UITSL_KOPPELINGEN, BASIS_UITSL_UNIEK_LOS,
  BASIS_UITSL_UNIEK_LIJST, BASIS_UITSL_LIJSTEN, BASIS_UITSL_DUBBEL, BASIS_UITSL_CONFLICT,
  BASIS_CA_CONVERSIES, BASIS_CA_WAARDE, BASIS_LABEL_DEKKING, BASIS_LABEL_DEKKING_AFGEKAPT,
  BASIS_CAT_PRODUCTEN, BASIS_CAT_NIET_GESCHIKT, BASIS_CAT_BEPERKT, BASIS_CAT_MET_FOUT, BASIS_CAT_GEEN_CAMPAGNE, BASIS_CAT_LABEL, BASIS_CAT_ZONDER_VERTONINGEN,
  BASIS_ADV_AFGEKEURD, BASIS_ADV_BEPERKT, BASIS_ADV_ZWAK, BASIS_ASSET_AFGEKEURD,
  BASIS_ZW_ACTIEF, BASIS_ZW_ZELDEN, BASIS_ZW_AFGEKEURD, BASIS_ZW_LAGE_QS, BASIS_LIJST_TE_KLEIN, BASIS_LIJST_TE_KLEIN_GETARGET,
  BASIS_ZW_QS_CTR, BASIS_ZW_QS_ADV, BASIS_ZW_QS_LP, BASIS_PMAX_ZT_KOSTEN, BASIS_PMAX_ZT_OVERLAP,
  BASIS_PMAX_KANS_TERMEN, BASIS_PMAX_KANS_CONVERSIES, BASIS_PMAX_MERK_KOSTEN, BASIS_PMAX_MERK_CONVERSIES,
  BASIS_ZW_GROEPEN_TE_VOL, BASIS_ZW_IN_VOLLE_GROEPEN,
  // Auto-Apply: stonden er tot de review van 11 december 2026 niet in (geen label, nummering niet achteraan).
  BASIS_AA_ACTIEF, BASIS_AA_ONGEWENST, BASIS_AA_WIJZIGINGEN,
  BASIS_YOY_GELIJKE_DEFINITIE, BASIS_CA_AANTAL,
  // Jury maandrun 18 december 2026.
  BASIS_MARGINAAL_ROAS, BASIS_MARGINAAL_ROAS_AANKOOP, BASIS_BREAKEVEN_AANNAME, BASIS_BREAKEVEN_KLANT, BASIS_BREAKEVEN_BAND_ONDER,
  BASIS_AANKOPEN, BASIS_AANKOOP_WAARDE, BASIS_AANKOOP_AANDEEL_WAARDE, BASIS_AANKOOP_AANDEEL_CONVERSIES, BASIS_AANKOOP_ROAS, BASIS_AANKOOP_CPA, BASIS_AANKOOP_ORDERWAARDE,
  BASIS_WEEK_ROAS_CAMPAGNE, BASIS_LAT_BAND,
  // Jury maandrun 19 december 2026, punt 8 (achteraan: de nummering van de andere feiten verschuift niet).
  BASIS_LIJST_ZOEKEN,
]);

type Rij = Record<string, unknown>;
const n = (v: unknown): number => { const x = typeof v === "number" ? v : Number(v); return Number.isFinite(x) ? x : 0; };
const opt = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
const maandVan = (v: unknown): string => s(v).slice(0, 7);
const pct = (deel: number, geheel: number): number | null => (geheel > 0 ? (deel / geheel) * 100 : null);

export interface DiagnoseFeitInvoer {
  focusMaand: string;
  zoekwoorden?: readonly Rij[];
  impressieAandeel?: readonly Rij[];
  /** De segmentrijen van het blad (campagnes met hun type, het account). */
  rijen: readonly SegmentRij[];
  /** ads_audience_performance_monthly (C3). */
  doelgroepen?: readonly Rij[];
  /** ads_search_terms_monthly (C13). */
  zoektermen?: readonly Rij[];
  /** De telling van de uitsluitingen in de actieve campagnes (C4); null of weggelaten: niet geteld. */
  uitsluitingen?: UitsluitingenInventaris | null;
  /** ads_conversion_action_monthly (C6, migratie 127); weggelaten of leeg: geen feiten per actie. */
  conversieactieMaanden?: readonly Rij[];
  /** google_ads_product_performance (C5): ALLE Shopping-productrijen met hun custom labels; weggelaten of leeg: geen labelfeit. */
  productLabels?: readonly Rij[];
  /** De productrijen stopten op het plafond van de lader: het labelfeit gaat dan over de geladen rijen. */
  productLabelsAfgekapt?: boolean;
  /**
   * De brutomarge (fractie) uit de klantfeiten (lib/memory/klantfeiten.ts); weggelaten of null: niet opgegeven,
   * dan de aanname DREMPELS.margeAanname.
   */
  margeKlant?: number | null;
  /**
   * Pakket 1 (migratie 135). Elk null of weggelaten: niet gemeten (tabel of kolom ontbreekt), en dan geen feit. Leeg
   * is gemeten en niets gevonden. `actieveCampagnes`: de namen van de actieve campagnes (biedstrategieen), voor de
   * advertenties en zoekwoorden; weggelaten: alle.
   */
  catalogus?: readonly Rij[] | null;
  advertentieStatus?: readonly Rij[] | null;
  pmaxAssetStatus?: readonly Rij[] | null;
  zoekwoordInventaris?: readonly Rij[] | null;
  doelgroeplijsten?: readonly Rij[] | null;
  actieveCampagnes?: ReadonlySet<string> | null;
  /** De zoektermen van Performance Max met kosten (ads_pmax_search_terms_monthly); null: niet gemeten. */
  pmaxZoektermen?: readonly Rij[] | null;
  /** Auto-Apply (lib/analysis/auto-apply.ts): abonnementen en geschiedenis; elke bron die null is: geen feit. */
  autoApply?: AutoApplyBewijs | null;
  /**
   * Merktermen die de klant opgaf (vraag 16). Weggelaten of leeg: de merkwoorden komen alleen uit de zoekwoorden van de
   * merkcampagnes (ads_keyword_inventaris). Nog niet aangesloten in de route (search_console_config.brandTerms is een
   * aparte bron).
   */
  merkTermen?: readonly string[] | null;
  /** Het eigen merk (de accountnaam of de website; merkSleutel). Weggelaten: onbekend (merkwoordenUit). */
  eigenMerk?: string | null;
  /**
   * ads_conversion_actions als ruwe rijen (name, conversion_action_id, category): welke actie een aankoop is (jury maandrun
   * 18 december 2026, punt 6). Weggelaten of leeg: geen aankoopfeiten.
   */
  conversieactieCategorieen?: readonly Rij[] | null;
  /** De weken per campagne uit de dagcijfers (weekcampagnes.ts): de ROAS per week (punt 4, waardebieden zonder doel). */
  weekCampagnes?: { weken: readonly string[]; campagnes: readonly string[]; nu: ReadonlyMap<string, ReadonlyMap<string, { kosten: number; waarde?: number }>> } | null;
}

/**
 * Review pakket 1, punt 8: de overlap tussen Performance Max en Search, GEWOGEN NAAR KOSTEN. Het deel van de
 * zoektermkosten van PMax in de focusmaand dat op termen viel die in dezelfde maand ook kosten hadden in een Search-
 * campagne (exacte term, kleine letters). De oude tokenoverlap deelde door het aantal PMax-tokens: duizenden long-tail-
 * termen verdunden hem, en een term van een cent woog even zwaar als een van duizend euro. Null zonder PMax-kosten of
 * zonder Search-termen (niet te meten). `isSearch` beperkt de zoektermrijen tot Search-campagnes; weggelaten: alle rijen
 * van ads_search_terms_monthly (search_term_view kent geen PMax). Puur.
 */
export function pmaxKostenOverlap(
  pmax: readonly Rij[] | null | undefined, zoektermen: readonly Rij[] | null | undefined, focus: string, isSearch?: (campagne: string) => boolean,
): { pmaxKosten: number; overlapKosten: number; aandeel: number } | null {
  if (!pmax || !zoektermen) return null;
  const search = new Set(zoektermen.filter((r) => maandVan(r.month) === focus && n(r.cost) > 0 && (!isSearch || isSearch(s(r.campaign_name))))
    .map((r) => s(r.search_term).toLowerCase()).filter(Boolean));
  if (search.size === 0) return null;
  let pmaxKosten = 0, overlapKosten = 0;
  for (const r of pmax) {
    if (maandVan(r.month) !== focus) continue;
    const k = n(r.cost);
    if (!(k > 0)) continue;
    pmaxKosten += k;
    if (search.has(s(r.search_term).toLowerCase())) overlapKosten += k;
  }
  if (!(pmaxKosten > 0)) return null;
  return { pmaxKosten, overlapKosten, aandeel: overlapKosten / pmaxKosten };
}

// ── A-03: leads en orders in de zoekwoordrijen ─────────────────────────────

function leadsEnOrders(rijen: readonly Rij[], focus: string): Feit[] {
  const van = maandPlus(focus, -2);
  // Zonder waardekolom is er niets te zeggen: een ontbrekende waarde is geen waarde 0.
  const metWaarde = rijen.filter((r) => { const m = maandVan(r.month); return m >= van && m <= focus && n(r.conversions) > 0 && opt(r.conversions_value) !== null; });
  if (metWaarde.length === 0) return [];
  let conversies = 0, waarde = 0, leadConv = 0, orderWaarde = 0;
  const perWaarde = new Map<string, number>();
  for (const r of metWaarde) {
    const c = n(r.conversions), w = n(r.conversions_value);
    const perConv = w / c;
    conversies += c; waarde += w;
    if (perConv <= DREMPELS.leadMaxWaardePerConversie) leadConv += c;
    if (perConv > DREMPELS.orderMinWaardePerConversie) orderWaarde += w;
    const k = perConv.toFixed(2);
    perWaarde.set(k, (perWaarde.get(k) ?? 0) + c);
  }
  const periode = `${van}..${focus}`;
  const basis = { niveau: "account" as const, naam: "account", periode };
  const uit: Feit[] = [];
  const lead = pct(leadConv, conversies);
  if (lead !== null) uit.push({ ...basis, soort: "percentage", metriek: "conversies", relatie: "aandeel", waarde: lead, basis: BASIS_LEADRIJEN });
  const order = pct(orderWaarde, waarde);
  if (order !== null) uit.push({ ...basis, soort: "percentage", metriek: "waarde", relatie: "aandeel", waarde: order, basis: BASIS_ORDERRIJEN });
  // De meest voorkomende waarde per conversie (gewogen naar conversies): een vaste leadwaarde (20) of 0.
  const [modus, modusConv] = [...perWaarde.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0] ?? ["", 0];
  const modusAandeel = pct(modusConv, conversies);
  if (modus !== "" && modusAandeel !== null && modusAandeel >= DREMPELS.vasteWaardeMinAandeel) {
    uit.push({ ...basis, soort: "bedrag", metriek: "aov", relatie: "waarde", waarde: Number(modus), basis: BASIS_VASTE_WAARDE });
    uit.push({ ...basis, soort: "percentage", metriek: "conversies", relatie: "aandeel", waarde: modusAandeel, basis: BASIS_VASTE_WAARDE_AANDEEL });
  }
  return uit;
}

// ── G-02: welk type draagt de verandering ──────────────────────────────────

function mixFeiten(rijen: readonly SegmentRij[], focus: string): Feit[] {
  const uit: Feit[] = [];
  const perType = (periode: string) => {
    const per = new Map<string, { kosten: number; conversies: number; waarde: number }>();
    for (const r of rijen) {
      if (r.niveau !== "campagne" || r.periode !== periode) continue;
      const type = r.type || "ONBEKEND";
      const t = per.get(type) ?? { kosten: 0, conversies: 0, waarde: 0 };
      t.kosten += r.kosten; t.conversies += r.conversies; t.waarde += r.waarde;
      per.set(type, t);
    }
    return per;
  };
  const nu = perType(focus);
  if (nu.size === 0) return uit;
  for (const [basisMaand, basis] of [[maandPlus(focus, -12), BASIS_MIX_YOY], [maandPlus(focus, -1), BASIS_MIX_MOM]] as const) {
    const toen = perType(basisMaand);
    if (toen.size === 0) continue;
    for (const metriek of ["kosten", "conversies", "waarde"] as const) {
      const types = new Set([...nu.keys(), ...toen.keys()]);
      const delta = new Map([...types].map((t) => [t, (nu.get(t)?.[metriek] ?? 0) - (toen.get(t)?.[metriek] ?? 0)] as const));
      const totaal = [...delta.values()].reduce((a, b) => a + b, 0);
      // Een verandering van bijna niets heeft geen dragers; zonder drempel werd elk type "200%".
      const omvang = [...toen.values()].reduce((a, t) => a + t[metriek], 0);
      if (Math.abs(totaal) < Math.max(1e-9, omvang * 0.05)) continue;
      for (const [type, d] of delta) {
        if (type === "ONBEKEND") continue;
        uit.push({ niveau: "campagnetype", naam: type, periode: focus, soort: "percentage", metriek, relatie: "aandeel", waarde: (d / totaal) * 100, basis });
      }
    }
  }
  return uit;
}

// ── S-02: geschikte vertoningen ─────────────────────────────────────────────

/**
 * Het verschil tegen de drie maanden ervoor alleen voor Shopping (en PMax): bij Search is minder
 * aanbod bij een gelijk vertoningsaandeel minder vraag, en dat is de vraag van de mixdetector, niet
 * van S-02. Op de echte data van 8 december stond anders een Search-campagne tussen de Shopping-krimp.
 */
function geschikteVertoningen(rijen: readonly Rij[], focus: string, shopping: ReadonlySet<string>): Feit[] {
  const per = new Map<string, Map<string, number>>();
  for (const r of rijen) {
    const naam = s(r.campaign_name);
    const maand = maandVan(r.month);
    const is = opt(r.search_impression_share);
    const vert = opt(r.impressions);
    // IS 0,0999 is "< 10%" (V-05): daarmee delen geeft een verzonnen aanbod.
    if (!naam || !/^\d{4}-\d{2}$/.test(maand) || maand > focus || is === null || vert === null || is * 100 <= DREMPELS.aanbodMinIs) continue;
    if (!per.has(naam)) per.set(naam, new Map());
    per.get(naam)!.set(maand, vert / is);
  }
  const uit: Feit[] = [];
  for (const [naam, reeks] of per) {
    for (const [maand, w] of reeks) {
      uit.push({ niveau: "campagne", naam, periode: maand, soort: "aantal", metriek: "vertoningen", relatie: "waarde", waarde: Math.round(w), basis: BASIS_GESCHIKT });
    }
    const nu = reeks.get(focus);
    const ervoor = [1, 2, 3].map((i) => reeks.get(maandPlus(focus, -i))).filter((x): x is number => x !== undefined);
    const med = ervoor.length === 3 ? median(ervoor) : null;
    if (shopping.has(naam) && nu !== undefined && med !== null && med > 0) {
      uit.push({ niveau: "campagne", naam, periode: focus, soort: "percentage", metriek: "vertoningen", relatie: "verschil", waarde: ((nu - med) / med) * 100, basis: BASIS_GESCHIKT_VERSCHIL });
    }
  }
  return uit;
}

// ── #40: meerkosten tegen de account-CPA ────────────────────────────────────

function meerkosten(rijen: readonly SegmentRij[], focus: string): Feit[] {
  const acc = rijen.filter((r) => r.niveau === "account" && r.periode === focus);
  const kosten = acc.reduce((a, r) => a + r.kosten, 0);
  const conv = acc.reduce((a, r) => a + r.conversies, 0);
  if (!(kosten > 0) || !(conv > 0)) return [];
  const cpa = kosten / conv;
  const perCampagne = new Map<string, { kosten: number; conversies: number }>();
  for (const r of rijen) {
    if (r.niveau !== "campagne" || r.periode !== focus) continue;
    const t = perCampagne.get(r.naam) ?? { kosten: 0, conversies: 0 };
    t.kosten += r.kosten; t.conversies += r.conversies;
    perCampagne.set(r.naam, t);
  }
  const uit: Feit[] = [];
  for (const [naam, t] of perCampagne) {
    const meer = t.kosten - t.conversies * cpa;
    if (meer > 0.005) uit.push({ niveau: "campagne", naam, periode: focus, soort: "bedrag", metriek: "kosten", relatie: "waarde", waarde: Math.round(meer * 100) / 100, basis: BASIS_MEERKOSTEN });
  }
  return uit;
}

// ── C1: conversies per campagne over het structuurvenster ──────────────────

/** Het structuurvenster: de laatste DREMPELS.structuurVensterMaanden volle maanden t/m de focusmaand. */
export const structuurVenster = (focus: string): string => `${maandPlus(focus, -(DREMPELS.structuurVensterMaanden - 1))}..${focus}`;

/**
 * Per campagne de conversies over het venster, alleen als het account in elke maand van het venster
 * cijfers heeft en de campagne het grootste deel van het venster draaide: kosten in minstens
 * DREMPELS.structuurMinMaandenMetKosten maanden van het venster en in de focusmaand. Een campagne die pas
 * in oktober begon, heeft geen vijf maanden data, en dat is geen versnippering. De eis "kosten in de
 * eerste maand" (C-b) liet de remarketingcampagne van de specialist vallen: die begon in augustus en
 * stond wel in zijn zes (review C-b, punt 4).
 */
function structuurFeiten(rijen: readonly SegmentRij[], focus: string): Feit[] {
  const van = maandPlus(focus, -(DREMPELS.structuurVensterMaanden - 1));
  const inVenster = (p: string) => p >= van && p <= focus;
  const accountMaanden = new Set(rijen.filter((r) => r.niveau === "account" && inVenster(r.periode) && (r.kosten > 0 || r.vertoningen > 0)).map((r) => r.periode));
  if (accountMaanden.size < DREMPELS.structuurVensterMaanden) return [];
  const per = new Map<string, { conversies: number; kosten: number; maanden: Set<string>; nu: boolean }>();
  const accountKosten = rijen.filter((r) => r.niveau === "account" && inVenster(r.periode)).reduce((x, r) => x + r.kosten, 0);
  for (const r of rijen) {
    if (r.niveau !== "campagne" || !inVenster(r.periode)) continue;
    const t = per.get(r.naam) ?? { conversies: 0, kosten: 0, maanden: new Set<string>(), nu: false };
    t.conversies += r.conversies;
    t.kosten += r.kosten;
    if (r.kosten > 0) t.maanden.add(r.periode);
    if (r.periode === focus && r.kosten > 0) t.nu = true;
    per.set(r.naam, t);
  }
  const periode = structuurVenster(focus);
  return [...per.entries()].filter(([, t]) => t.maanden.size >= DREMPELS.structuurMinMaandenMetKosten && t.nu).flatMap(([naam, t]): Feit[] => [
    { niveau: "campagne", naam, periode, soort: "aantal", metriek: "conversies", relatie: "waarde", waarde: t.conversies, basis: BASIS_STRUCTUUR },
    ...(accountKosten > 0 ? [{ niveau: "campagne" as const, naam, periode, soort: "percentage" as const, metriek: "kosten" as const, relatie: "aandeel" as const, waarde: (t.kosten / accountKosten) * 100, basis: BASIS_STRUCTUUR_AANDEEL }] : []),
  ]);
}

// ── C3: doelgroepkosten per campagne ────────────────────────────────────────

/**
 * Per campagne het aandeel van elke doelgroep in de doelgroepkosten van de focusmaand. De noemer telt
 * ook de rijen zonder doelgroepnaam: wat niet te herleiden is, maakt een brede lijst niet groter (in
 * oktober stond bij het account van de gouden standaard het grootste deel op een rij zonder naam).
 */
function doelgroepAandelen(rijen: readonly Rij[], focus: string): Feit[] {
  const per = new Map<string, { totaal: number; lijsten: Map<string, number> }>();
  for (const r of rijen) {
    const campagne = s(r.campaign_name);
    if (!campagne || maandVan(r.month) !== focus) continue;
    const t = per.get(campagne) ?? { totaal: 0, lijsten: new Map() };
    const kosten = n(r.cost);
    t.totaal += kosten;
    const lijst = s(r.audience_name);
    if (lijst) t.lijsten.set(lijst, (t.lijsten.get(lijst) ?? 0) + kosten);
    per.set(campagne, t);
  }
  const uit: Feit[] = [];
  for (const [campagne, t] of per) {
    if (!(t.totaal > 0)) continue;
    for (const [lijst, kosten] of t.lijsten) {
      uit.push({ niveau: "doelgroep", naam: lijst, campagne, periode: focus, soort: "percentage", metriek: "kosten", relatie: "aandeel", waarde: (kosten / t.totaal) * 100, basis: BASIS_DOELGROEP_AANDEEL });
    }
  }
  return uit;
}

// ── C13: zoektermen in meer dan één Search-campagne ─────────────────────────

/** Per zoekterm (kleine letters) de Search-campagnes met kosten op die term in de focusmaand. */
export function zoektermenPerCampagne(rijen: readonly Rij[], focus: string, search: ReadonlySet<string>): Map<string, Map<string, number>> {
  const per = new Map<string, Map<string, number>>();
  for (const r of rijen) {
    const term = s(r.search_term).toLowerCase();
    const campagne = s(r.campaign_name);
    if (!term || !search.has(campagne) || maandVan(r.month) !== focus) continue;
    const m = per.get(term) ?? new Map<string, number>();
    m.set(campagne, (m.get(campagne) ?? 0) + n(r.cost));
    per.set(term, m);
  }
  return per;
}

/** Een term "staat in" een campagne als hij er kosten maakte: een vertoning zonder klik dingt niet naar budget. */
export const campagnesMetKosten = (m: ReadonlyMap<string, number>): string[] => [...m.entries()].filter(([, k]) => k > 0).map(([c]) => c);

function overlapFeiten(rijen: readonly Rij[], focus: string, search: ReadonlySet<string>): Feit[] {
  if (search.size < 2) return [];
  const per = zoektermenPerCampagne(rijen, focus, search);
  let totaal = 0, overlap = 0, termen = 0;
  for (const m of per.values()) {
    const kosten = [...m.values()].reduce((a, b) => a + b, 0);
    totaal += kosten;
    if (campagnesMetKosten(m).length >= 2) { overlap += kosten; termen += 1; }
  }
  if (!(totaal > 0)) return [];
  const basis = { niveau: "account" as const, naam: "account", periode: focus, relatie: "waarde" as const };
  return [
    { ...basis, soort: "percentage", metriek: "kosten", relatie: "aandeel", waarde: (overlap / totaal) * 100, basis: BASIS_OVERLAP },
    { ...basis, soort: "aantal", metriek: "telling", waarde: termen, basis: BASIS_OVERLAP_TERMEN },
  ];
}

// ── C7: de gemiddelde productprijs (AOV) en de afgeleide CPA-bandbreedte ──

/**
 * C7 herzien (aanvulling 8b van de specialist, bindend). De AOV is de gemiddelde waarde per PRODUCT: het gemiddelde
 * van de prijzen (mc_price) van de producten met kosten in de drie maanden t/m de focusmaand (Shopping en Performance
 * Max: elke productrij), per product de laatste prijs, met minstens DREMPELS.aovMinProducten producten. Geen gewogen
 * omzet per conversie: die volgt de meting, en bij de gouden standaard (leads van 20 naast orders van 5k) zei hij
 * niets over de producten. De prijs komt uit Merchant Center als dat gekoppeld is, anders uit shopping_product van
 * Google Ads (lib/sync/productprijzen.ts).
 *
 * Zonder productprijzen een TERUGVAL: omzet per conversie over de geladen maanden (hooguit twaalf), onder een eigen
 * basis die zegt dat hij alleen bij een groene meting telt; de orderwaardediagnose gebruikt hem alleen dan.
 *
 * Op de AOV de afgeleide CPA-bandbreedte: de marge op één order (AOV maal de marge) maal DREMPELS.cpaBandOnderDeel
 * tot maal DREMPELS.cpaBandBovenDeel (de bovengrens laat winst over). De marge is die uit de klantfeiten, anders
 * DREMPELS.margeAanname; beide staan als feit op het blad, met een basis die zegt welke. Op de terugval staat de band
 * onder eigen bases (BASIS_CPA_BAND_*_TERUGVAL). Afgeleid, nooit een doel van de klant (A-16).
 */
function aovFeiten(invoer: Pick<DiagnoseFeitInvoer, "productLabels" | "margeKlant" | "focusMaand">, rijen: readonly SegmentRij[]): Feit[] {
  const focus = invoer.focusMaand;
  const van3 = maandPlus(focus, -(DREMPELS.aovVensterMaanden - 1));
  const prijs = new Map<string, { datum: string; prijs: number }>();
  for (const r of invoer.productLabels ?? []) {
    const datum = s(r.date ?? r.month);
    const m = datum.slice(0, 7);
    const id = s(r.product_item_id);
    const p = opt(r.mc_price);
    if (!id || p === null || !(p > 0) || m < van3 || m > focus || !(n(r.cost) > 0)) continue;
    const nu = prijs.get(id);
    if (!nu || datum > nu.datum) prijs.set(id, { datum, prijs: p });
  }
  const uit: Feit[] = [];
  const basis = { niveau: "account" as const, naam: "account" };
  let aov: number | null = null;
  if (prijs.size >= DREMPELS.aovMinProducten) {
    aov = [...prijs.values()].reduce((x, p) => x + p.prijs, 0) / prijs.size;
    const periode = `${van3}..${focus}`;
    uit.push({ ...basis, periode, soort: "bedrag", metriek: "aov", relatie: "waarde", waarde: aov, basis: BASIS_AOV_PRODUCTPRIJS });
    uit.push({ ...basis, periode, soort: "aantal", metriek: "telling", relatie: "waarde", waarde: prijs.size, basis: BASIS_AOV_PRODUCTEN });
  } else {
    const ondergrens = maandPlus(focus, -11);
    const account = rijen.filter((r) => r.niveau === "account" && /^\d{4}-\d{2}$/.test(r.periode) && r.periode >= ondergrens && r.periode <= focus);
    const waarde = account.reduce((x, r) => x + r.waarde, 0);
    const conversies = account.reduce((x, r) => x + r.conversies, 0);
    if (waarde > 0 && conversies > 0) {
      aov = waarde / conversies;
      const eerste = account.map((r) => r.periode).sort()[0];
      uit.push({ ...basis, periode: eerste === focus ? focus : `${eerste}..${focus}`, soort: "bedrag", metriek: "aov", relatie: "waarde", waarde: aov, basis: BASIS_AOV_OMZET });
    }
  }
  if (aov === null || !(aov > 0)) return uit;
  const opgegeven = typeof invoer.margeKlant === "number" && invoer.margeKlant > 0 && invoer.margeKlant < 1;
  const marge = opgegeven ? invoer.margeKlant as number : DREMPELS.margeAanname;
  uit.push({ ...basis, periode: focus, soort: "percentage", metriek: "telling", relatie: "waarde", waarde: marge * 100, basis: opgegeven ? BASIS_MARGE_KLANT : BASIS_MARGE_AANNAME });
  const opOrder = aov * marge;
  const terugval = prijs.size < DREMPELS.aovMinProducten;
  uit.push({ ...basis, periode: focus, soort: "bedrag", metriek: "cpa", relatie: "waarde", waarde: opOrder * DREMPELS.cpaBandOnderDeel, basis: terugval ? BASIS_CPA_BAND_ONDER_TERUGVAL : BASIS_CPA_BAND_ONDER });
  uit.push({ ...basis, periode: focus, soort: "bedrag", metriek: "cpa", relatie: "waarde", waarde: opOrder * DREMPELS.cpaBandBovenDeel, basis: terugval ? BASIS_CPA_BAND_BOVEN_TERUGVAL : BASIS_CPA_BAND_BOVEN });
  uit.push({ ...basis, periode: focus, soort: "bedrag", metriek: "cpa", relatie: "waarde", waarde: opOrder * DREMPELS.cpaBandBovenDeel * (1 - DREMPELS.latBandMarge), basis: BASIS_LAT_BAND });
  return uit;
}

// ── C4: de uitsluitingen ─────────────────────────────────────────────────────

function uitsluitingFeiten(inv: UitsluitingenInventaris | null | undefined, focus: string): Feit[] {
  if (!inv) return [];
  const basis = { niveau: "account" as const, naam: "account", periode: focus, relatie: "waarde" as const, soort: "aantal" as const, metriek: "telling" as const };
  const los = losPerMatch(inv);
  const koppelingen = lijstKoppelingen(inv);
  const uit: Feit[] = [
    { ...basis, waarde: los.totaal, basis: BASIS_UITSL_LOS },
    ...UITSLUITING_MATCHTYPES.map((m): Feit => ({ ...basis, waarde: los[m], basis: basisUitslLosMatch(m) })),
    { ...basis, waarde: koppelingen, basis: BASIS_UITSL_KOPPELINGEN },
  ];
  const aandeel = pct(los.totaal, los.totaal + koppelingen);
  if (aandeel !== null) uit.push({ ...basis, soort: "percentage", metriek: "telling", relatie: "aandeel", waarde: aandeel, basis: BASIS_UITSL_LOS_AANDEEL });
  const optioneel: Array<[number | null, string]> = [
    [inv.uniekLos, BASIS_UITSL_UNIEK_LOS], [inv.uniekInLijsten, BASIS_UITSL_UNIEK_LIJST], [inv.lijsten, BASIS_UITSL_LIJSTEN],
    [inv.losOokInLijst, BASIS_UITSL_DUBBEL], [inv.conflictenNaTeKijken, BASIS_UITSL_CONFLICT],
  ];
  for (const [w, b] of optioneel) if (w !== null) uit.push({ ...basis, waarde: w, basis: b });
  return uit;
}

// ── C6: de conversieacties (migratie 127) ───────────────────────────────────

/**
 * Hoogstens zoveel acties per periode als feit: de grootste op conversies (en op waarde). Een account met
 * dertig acties (elke formulierstap apart) vult het blad anders met acties zonder gewicht; de specialist
 * noemde er drie.
 */
export const MAX_CONVERSIEACTIE_FEITEN = 6;

/**
 * Per conversieactie het aandeel in de conversies en in de conversiewaarde van de kolom Conversies
 * (metrics.conversions en conversions_value per segments.conversion_action: alleen de acties die meetellen),
 * in de focusmaand en over de twaalf maanden t/m de focusmaand: de grootste MAX_CONVERSIEACTIE_FEITEN. En per
 * andere maand van de twaalf alleen de grootste (op conversies en op waarde): zonder die maandfeiten was een
 * wissel van de hoofdactie (tot oktober A, daarna B) niet te zien, en dat is precies de vraag "uit welke actie
 * kwam de waarde van juli tot oktober", de kerntoets voor kapotte tracking (D1; review C-c, punt 3). De wissel
 * zelf leest conversieactieDeel (detectoren-blok-c-data.ts) van deze feiten.
 */
function conversieactieAandelen(rijen: readonly Rij[], focus: string): Feit[] {
  const uit: Feit[] = [];
  const venster = `${maandPlus(focus, -11)}..${focus}`;
  const maanden = Array.from({ length: 11 }, (_, i) => maandPlus(focus, -11 + i));
  for (const periode of [focus, venster, ...maanden]) {
    const alleenDeGrootste = periode !== focus && periode !== venster;
    const [van, tot] = periode.includes("..") ? periode.split("..") : [periode, periode];
    const per = new Map<string, { c: number; w: number }>();
    for (const r of rijen) {
      const m = maandVan(r.month);
      const naam = s(r.conversion_action_name);
      if (!naam || m < van || m > tot) continue;
      const t = per.get(naam) ?? { c: 0, w: 0 };
      t.c += n(r.conversions); t.w += n(r.conversions_value);
      per.set(naam, t);
    }
    const totC = [...per.values()].reduce((a, t) => a + t.c, 0);
    const totW = [...per.values()].reduce((a, t) => a + t.w, 0);
    const basis = { niveau: "conversieactie" as const, periode, soort: "percentage" as const, relatie: "aandeel" as const };
    const top = (k: "c" | "w") => [...per.entries()].filter(([, t]) => t[k] > 0).sort((a, b) => b[1][k] - a[1][k] || a[0].localeCompare(b[0])).slice(0, alleenDeGrootste ? 1 : MAX_CONVERSIEACTIE_FEITEN);
    if (totC > 0) for (const [naam, t] of top("c")) uit.push({ ...basis, naam, metriek: "conversies", waarde: (t.c / totC) * 100, basis: BASIS_CA_CONVERSIES });
    if (totW > 0) for (const [naam, t] of top("w")) uit.push({ ...basis, naam, metriek: "waarde", waarde: (t.w / totW) * 100, basis: BASIS_CA_WAARDE });
  }
  return uit;
}

/**
 * Een MEETBREUK van primair naar secundair (jury maandrun 12 december 2026, verbeterpunt 3): een actie die in dezelfde
 * maand vorig jaar meetelde in de kolom Conversies, en in de focusmaand 0 conversies telt terwijl haar alle conversies
 * (all_conversions) doorlopen. Ze is uit de kolom gehaald, niet stilgevallen; een vergelijking jaar op jaar loopt over die
 * breuk heen. De klant van de jury: een belactie telde in november 2025 36,68 mee, sinds februari 2026 0 (en 39,10 in
 * alle conversies): jaar op jaar -45,6%, op gelijke definitie -27,7%.
 */
export interface UitKolomGehaald {
  naam: string;
  /** De eerste maand van de aaneengesloten reeks met 0 conversies en wel alle conversies, tot en met de focusmaand. */
  vanaf: string;
  /** De conversies van de actie in dezelfde maand vorig jaar (in de kolom Conversies). */
  vorigJaar: number;
}

export function uitKolomGehaald(maanden: readonly Rij[] | null | undefined, focus: string): UitKolomGehaald[] {
  if (!maanden || maanden.length === 0 || !/^\d{4}-\d{2}$/.test(focus)) return [];
  const vj = maandPlus(focus, -12);
  const per = new Map<string, Map<string, { c: number; a: number }>>();
  for (const r of maanden) {
    const m = maandVan(r.month);
    const naam = String(r.conversion_action_name ?? "").trim();
    if (!naam || m < vj || m > focus) continue;
    const reeks = per.get(naam) ?? new Map<string, { c: number; a: number }>();
    const t = reeks.get(m) ?? { c: 0, a: 0 };
    t.c += n(r.conversions); t.a += n(r.all_conversions);
    reeks.set(m, t);
    per.set(naam, reeks);
  }
  const uit: UitKolomGehaald[] = [];
  for (const [naam, reeks] of per) {
    const nu = reeks.get(focus);
    const toen = reeks.get(vj);
    if (!nu || nu.c > 0 || !(nu.a > 0) || !toen || !(toen.c > 0)) continue;
    let vanaf = focus;
    for (let m = maandPlus(focus, -1); m > vj; m = maandPlus(m, -1)) {
      const t = reeks.get(m);
      if (!t || t.c > 0 || !(t.a > 0)) break;
      vanaf = m;
    }
    uit.push({ naam, vanaf, vorigJaar: toen.c });
  }
  return uit.sort((a, b) => b.vorigJaar - a.vorigJaar);
}

/**
 * Een actie die er sinds vorig jaar BIJ kwam in de kolom Conversies: dezelfde maand vorig jaar 0 (of geen rij), nu wel
 * conversies (jury maandrun 17 december 2026, fout b: een verkoopimport en een nieuwe belactie telden in de focusmaand mee,
 * terwijl de vergelijking "op gelijke definitie" heette).
 */
export interface ErbijGekomen {
  naam: string;
  /** De eerste maand na vorig jaar met conversies in de kolom. */
  vanaf: string;
  nu: number;
  /**
   * De laatste maand VÓÓR dezelfde maand vorig jaar met conversies in de kolom, als de meegegeven rijen zo ver teruggaan
   * (review 17 december 2026: een actie met een conversie per maand in de lente en zomer van vorig jaar en 0 in de maand
   * vorig jaar heette "erbij gekomen"). Null: geen eerdere conversies in de rijen. Dan "weer meegeteld", niet "erbij".
   */
  eerder: string | null;
}
/** Een actie die in beide maanden telde en meer dan halveerde (jury 17 december: de grootste actie halveerde, niet genoemd). */
export interface Gehalveerd { naam: string; vorigJaar: number; nu: number }

/**
 * Een actie geldt als "groot" voor de halvering vanaf dit deel (procent) van de conversies van dezelfde maand vorig jaar.
 * Herkomst: eigen afleiding: een actie van een vijfde van de kolom die halveert, verandert het jaarcijfer met minstens
 * tien procentpunt; een kleinere is ruis naast de rest.
 */
export const HALVERING_MIN_AANDEEL = 20;

export interface DefinitieBreuken {
  /** Uit de kolom gehaald (primair naar secundair; uitKolomGehaald). */
  uitgehaald: UitKolomGehaald[];
  /** Erbij gekomen sinds dezelfde maand vorig jaar. */
  erbij: ErbijGekomen[];
  /** Vorig jaar in de kolom, nu niet meer, en ook niet als secundair te zien (gestopt of verwijderd). */
  weg: Array<{ naam: string; vorigJaar: number }>;
  /** In beide maanden, en meer dan gehalveerd (alleen een grote actie, HALVERING_MIN_AANDEEL). */
  gehalveerd: Gehalveerd[];
  /** De conversies van de acties die in beide maanden telden: nu en vorig jaar. Null zonder overlap. */
  gelijk: { nu: number; vorigJaar: number } | null;
}

/** Of de definitie van de kolom tussen dezelfde maand vorig jaar en de focusmaand veranderde. */
export const heeftDefinitieBreuk = (b: DefinitieBreuken): boolean => b.uitgehaald.length > 0 || b.erbij.length > 0 || b.weg.length > 0;

/**
 * De DEFINITIEBREUKEN van de kolom Conversies tussen dezelfde maand vorig jaar en de focusmaand, per actie uit
 * ads_conversion_action_monthly: wat eruit ging, wat erbij kwam, wat meer dan halveerde, en de som van de acties die in
 * BEIDE maanden telden (de gelijke definitie). Een actie "telt" in een maand als ze conversies in de kolom heeft. Puur.
 */
export function definitieBreuken(maanden: readonly Rij[] | null | undefined, focus: string): DefinitieBreuken {
  const leeg: DefinitieBreuken = { uitgehaald: [], erbij: [], weg: [], gehalveerd: [], gelijk: null };
  if (!maanden || maanden.length === 0 || !/^\d{4}-\d{2}$/.test(focus)) return leeg;
  const vj = maandPlus(focus, -12);
  const per = new Map<string, Map<string, number>>();
  // De laatste maand vóór vorig jaar met conversies per actie (alleen voor het woord: erbij of weer meegeteld).
  const laatsteEerder = new Map<string, string>();
  for (const r of maanden) {
    const m = maandVan(r.month);
    const naam = s(r.conversion_action_name);
    if (naam && /^\d{4}-\d{2}$/.test(m) && m < vj && n(r.conversions) > 0 && m > (laatsteEerder.get(naam) ?? "")) laatsteEerder.set(naam, m);
    if (!naam || m < vj || m > focus) continue;
    const reeks = per.get(naam) ?? new Map<string, number>();
    reeks.set(m, (reeks.get(m) ?? 0) + n(r.conversions));
    per.set(naam, reeks);
  }
  const uitgehaald = uitKolomGehaald(maanden, focus);
  const isUitgehaald = new Set(uitgehaald.map((b) => b.naam));
  const erbij: ErbijGekomen[] = [];
  const weg: Array<{ naam: string; vorigJaar: number }> = [];
  const gehalveerd: Gehalveerd[] = [];
  let nu = 0, toen = 0, overlap = 0;
  const totaalToen = [...per.values()].reduce((a, r) => a + Math.max(0, r.get(vj) ?? 0), 0);
  for (const [naam, reeks] of per) {
    const cNu = reeks.get(focus) ?? 0, cToen = reeks.get(vj) ?? 0;
    if (cNu > 0 && cToen > 0) {
      nu += cNu; toen += cToen; overlap += 1;
      if (cNu <= cToen / 2 && totaalToen > 0 && (cToen / totaalToen) * 100 >= HALVERING_MIN_AANDEEL) gehalveerd.push({ naam, vorigJaar: cToen, nu: cNu });
    } else if (cNu > 0) {
      let vanaf = focus;
      for (let m = maandPlus(vj, 1); m <= focus; m = maandPlus(m, 1)) if ((reeks.get(m) ?? 0) > 0) { vanaf = m; break; }
      erbij.push({ naam, vanaf, nu: cNu, eerder: laatsteEerder.get(naam) ?? null });
    } else if (cToen > 0 && !isUitgehaald.has(naam)) weg.push({ naam, vorigJaar: cToen });
  }
  return {
    uitgehaald,
    erbij: erbij.sort((a, b) => b.nu - a.nu),
    weg: weg.sort((a, b) => b.vorigJaar - a.vorigJaar),
    gehalveerd: gehalveerd.sort((a, b) => b.vorigJaar - a.vorigJaar),
    gelijk: overlap > 0 ? { nu, vorigJaar: toen } : null,
  };
}

/**
 * De verandering van de conversies jaar op jaar op GELIJKE DEFINITIE (jury maandrun 12 december 2026, verbeterpunt 3; jury
 * 17 december 2026, fout b): alleen de acties die in beide maanden in de kolom Conversies telden, aan beide kanten uit de
 * actierijen. Alleen bij een definitiebreuk. Daarbij per actie het aantal dat erbij kwam, eruit ging of halveerde
 * (BASIS_CA_AANTAL), zodat de diagnoses maand en aantal kunnen noemen.
 */
function gelijkeDefinitieFeiten(actieMaanden: readonly Rij[], focus: string): Feit[] {
  const b = definitieBreuken(actieMaanden, focus);
  const vjM = maandPlus(focus, -12);
  const aantal = (naam: string, periode: string, waarde: number): Feit => ({ niveau: "conversieactie", naam, periode, soort: "aantal", metriek: "conversies", relatie: "waarde", waarde, basis: BASIS_CA_AANTAL });
  const uit: Feit[] = [
    ...b.uitgehaald.map((x) => aantal(x.naam, vjM, x.vorigJaar)),
    ...b.weg.map((x) => aantal(x.naam, vjM, x.vorigJaar)),
    ...b.erbij.map((x) => aantal(x.naam, focus, x.nu)),
    ...b.gehalveerd.flatMap((x) => [aantal(x.naam, vjM, x.vorigJaar), aantal(x.naam, focus, x.nu)]),
  ];
  if (heeftDefinitieBreuk(b) && b.gelijk && b.gelijk.vorigJaar > 0) {
    uit.push({ niveau: "account", naam: "account", periode: focus, soort: "percentage", metriek: "conversies", relatie: "yoy", waarde: ((b.gelijk.nu - b.gelijk.vorigJaar) / b.gelijk.vorigJaar) * 100, basis: BASIS_YOY_GELIJKE_DEFINITIE });
  }
  return uit;
}

// ── C5: de custom labels in de productdata ──────────────────────────────────

/**
 * Het deel van de kosten van de Shopping-producten (de laatste drie maanden t/m de focusmaand) op producten
 * met minstens één custom label (custom_label_0..4). Alleen rijen van Shopping-campagnes: de
 * Performance Max-rijen in die tabel zijn assetgroepen, geen producten, en hebben nooit een label.
 */
function labelDekking(rijen: readonly Rij[], focus: string, shopping: ReadonlySet<string>, afgekapt = false): Feit[] {
  const van = maandPlus(focus, -2);
  let totaal = 0, metLabel = 0;
  for (const r of rijen) {
    const m = maandVan(r.date ?? r.month);
    if (m < van || m > focus || !shopping.has(s(r.campaign_name))) continue;
    const k = n(r.cost);
    totaal += k;
    if ([0, 1, 2, 3, 4].some((i) => s(r[`custom_label_${i}`]) !== "")) metLabel += k;
  }
  const aandeel = pct(metLabel, totaal);
  return aandeel === null ? [] : [{ niveau: "account", naam: "account", periode: `${van}..${focus}`, soort: "percentage", metriek: "kosten", relatie: "aandeel", waarde: aandeel, basis: afgekapt ? BASIS_LABEL_DEKKING_AFGEKAPT : BASIS_LABEL_DEKKING }];
}

// ── Pakket 1: standen uit de sync (migratie 135) ─────────────────────────────

const OPEN_REMARKETING = /^(REMARKETING|RULE_BASED|LOGICAL|EXTERNAL_REMARKETING|CRM_BASED)$/;

/**
 * Een open remarketinglijst onder de minimale grootte (beide groottes bekend en eronder). Een gedeelde lijst die voor dit
 * account uit staat (user_list.account_user_list_status DISABLED) telt niet. Puur; ook voor de detector.
 */
export function lijstTeKlein(r: Rij): boolean {
  if (!OPEN_REMARKETING.test(s(r.type).toUpperCase()) || s(r.membership_status).toUpperCase() === "CLOSED") return false;
  if (s(r.account_user_list_status).toUpperCase() === "DISABLED") return false;
  const zoek = opt(r.size_for_search), disp = opt(r.size_for_display);
  if (zoek === null || disp === null) return false;
  return zoek < DREMPELS.lijstMinGrootte && disp < DREMPELS.lijstMinGrootte;
}

/**
 * Zet op elke doelgroeplijst `getarget`: true als de lijst in de doelgroeprijen (ads_audience_performance_monthly, de
 * laatste drie maanden, user_list_id van migratie 135) verkeer had, anders false. Zonder één doelgroeprij met een
 * user_list_id (vóór 135, of geen doelgroepcijfers): de lijsten ongewijzigd, `getarget` afwezig (niet gemeten). Let op:
 * een lijst die te klein is om te leveren, heeft vaak GEEN doelgroeprij (een gesegmenteerde vraag laat nulrijen weg);
 * false is dus "geen verkeer gezien", niet "niet getarget". Review pakket 1, punt 9. Puur.
 */
export function markeerGetargeteLijsten(lijsten: readonly Rij[] | null, doelgroepen: readonly Rij[] | null | undefined): Rij[] | null {
  if (!lijsten) return null;
  const ids = new Set((doelgroepen ?? []).map((r) => s(r.user_list_id)).filter(Boolean));
  if (ids.size === 0) return [...lijsten];
  return lijsten.map((l) => ({ ...l, getarget: ids.has(s(l.user_list_id)) }));
}

/** Een advertentie of asset die niet meedoet: gepauzeerd, verwijderd of afgelopen, ook via de advertentiegroep of campagne. */
const NIET_ACTIEF_STATUS = /^(PAUSED|REMOVED|ENDED)$/;
const NIET_ACTIEF_REDEN = /(^|,)\s*(AD_GROUP_PAUSED|AD_GROUP_REMOVED|CAMPAIGN_PAUSED|CAMPAIGN_REMOVED|CAMPAIGN_ENDED|AD_GROUP_AD_PAUSED|AD_GROUP_AD_REMOVED|ASSET_LINK_PAUSED|ASSET_LINK_REMOVED)\s*(,|$)/;
/**
 * Doet deze advertentie- of assetrij mee? primary_status PAUSED/REMOVED/ENDED of een reden als AD_GROUP_PAUSED zegt nee
 * (AdGroupAdPrimaryStatusReason v23: "The user-specified ad group status is paused. Contributes to
 * AdGroupAdPrimaryStatus.PAUSED"); asset_group_status (PMax) idem. Ontbreekt de kolom: geen oordeel (true). Review
 * pakket 1, punten 2 en 4. Puur.
 */
export function doetMee(r: Rij): boolean {
  if (NIET_ACTIEF_STATUS.test(s(r.primary_status).toUpperCase())) return false;
  if (NIET_ACTIEF_REDEN.test(s(r.primary_status_reasons).toUpperCase())) return false;
  const groep = s(r.asset_group_status).toUpperCase();
  if (groep && groep !== "ENABLED") return false;
  const advGroep = s(r.ad_group_status).toUpperCase();
  if (advGroep && advGroep !== "ENABLED") return false;
  return true;
}

function syncStandFeiten(inv: DiagnoseFeitInvoer): Feit[] {
  const focus = inv.focusMaand;
  const basis = { niveau: "account" as const, naam: "account", periode: focus, relatie: "waarde" as const, soort: "aantal" as const, metriek: "telling" as const };
  const uit: Feit[] = [];
  const actief = (r: Rij) => !inv.actieveCampagnes || inv.actieveCampagnes.has(s(r.campaign_name));
  const tel = (rijen: readonly Rij[], f: (r: Rij) => boolean) => rijen.filter(f).length;
  const groot = (v: unknown) => s(v).toUpperCase();
  if (inv.catalogus && inv.catalogus.length > 0) {
    const c = inv.catalogus;
    uit.push({ ...basis, waarde: c.length, basis: BASIS_CAT_PRODUCTEN });
    uit.push({ ...basis, waarde: tel(c, (r) => groot(r.status) === "NOT_ELIGIBLE"), basis: BASIS_CAT_NIET_GESCHIKT });
    uit.push({ ...basis, waarde: tel(c, (r) => groot(r.status) === "ELIGIBLE_LIMITED"), basis: BASIS_CAT_BEPERKT });
    uit.push({ ...basis, waarde: tel(c, (r) => groot(r.issue_severity) === "ERROR" && issueLijst(r.issues).some((i) => !CAMPAGNE_ISSUES.has(i))), basis: BASIS_CAT_MET_FOUT });
    uit.push({ ...basis, waarde: tel(c, (r) => issueLijst(r.issues).includes("not_eligible_in_any_campaign")), basis: BASIS_CAT_GEEN_CAMPAGNE });
    const metLabel = tel(c, (r) => [0, 1, 2, 3, 4].some((i) => s(r[`custom_label_${i}`]) !== ""));
    uit.push({ ...basis, soort: "percentage", relatie: "aandeel", waarde: (metLabel / c.length) * 100, basis: BASIS_CAT_LABEL });
    // Alleen als er ook producten MET vertoningen zijn: geeft shopping_product nulrijen niet terug, dan zou "zonder
    // vertoningen" altijd 0 zijn en iets beweren wat niet gemeten is (getShoppingProducten, LIVE NIET NAGEKEKEN).
    const met = tel(c, (r) => n(r.impressions) > 0);
    if (met > 0) uit.push({ ...basis, waarde: c.length - met, basis: BASIS_CAT_ZONDER_VERTONINGEN });
  }
  // Advertenties: alleen als de kolommen van 135 er zijn EN gevuld (approval_status gelezen), anders zegt 0 niets (punt 3).
  // Alleen wat meedoet: status ENABLED en geen gepauzeerde of verwijderde advertentie, advertentiegroep of campagne (punt 2).
  const gevuld = (v: unknown) => s(v) !== "";
  const adv = (inv.advertentieStatus ?? []).filter((r) => gevuld(r.approval_status));
  if (adv.length > 0) {
    const a = adv.filter((r) => actief(r) && groot(r.status) === "ENABLED" && doetMee(r));
    uit.push({ ...basis, waarde: tel(a, (r) => groot(r.approval_status) === "DISAPPROVED"), basis: BASIS_ADV_AFGEKEURD });
    uit.push({ ...basis, waarde: tel(a, (r) => /^(APPROVED_LIMITED|AREA_OF_INTEREST_ONLY)$/.test(groot(r.approval_status))), basis: BASIS_ADV_BEPERKT });
    uit.push({ ...basis, waarde: tel(a, (r) => groot(r.ad_strength) === "POOR"), basis: BASIS_ADV_ZWAK });
  }
  // PMax-assets: per asset_id (hetzelfde asset in twee assetgroepen is één afgekeurd asset), alleen in een actieve
  // campagne en assetgroep, en niet gepauzeerd of verwijderd (punt 4).
  const assets = (inv.pmaxAssetStatus ?? []).filter((r) => gevuld(r.approval_status));
  if (assets.length > 0) {
    const af = new Set(assets.filter((r) => actief(r) && doetMee(r) && groot(r.approval_status) === "DISAPPROVED").map((r) => s(r.asset_id) || `${s(r.asset_group_id)}|${s(r.asset_text)}|${s(r.asset_url)}`));
    uit.push({ ...basis, waarde: af.size, basis: BASIS_ASSET_AFGEKEURD });
  }
  if (inv.zoekwoordInventaris && inv.zoekwoordInventaris.length > 0) {
    const z = inv.zoekwoordInventaris.filter((r) => groot(r.status) === "ENABLED" && groot(r.ad_group_status) === "ENABLED" && groot(r.campaign_status) === "ENABLED" && actief(r));
    uit.push({ ...basis, waarde: z.length, basis: BASIS_ZW_ACTIEF });
    uit.push({ ...basis, waarde: tel(z, (r) => groot(r.serving_status) === "RARELY_SERVED"), basis: BASIS_ZW_ZELDEN });
    uit.push({ ...basis, waarde: tel(z, (r) => groot(r.approval_status) === "DISAPPROVED"), basis: BASIS_ZW_AFGEKEURD });
    // Vraag 24: zoekwoorden per advertentiegroep (alleen met de advertentiegroep-id; zonder id niet gemeten).
    if (z.some((r) => s(r.ad_group_id) !== "")) {
      const perGroep = new Map<string, number>();
      for (const r of z) { const g = s(r.ad_group_id); if (g) perGroep.set(g, (perGroep.get(g) ?? 0) + 1); }
      const vol = [...perGroep.values()].filter((x) => x > DREMPELS.zoekwoordenPerGroepMax);
      uit.push({ ...basis, waarde: vol.length, basis: BASIS_ZW_GROEPEN_TE_VOL });
      uit.push({ ...basis, waarde: vol.reduce((x, y) => x + y, 0), basis: BASIS_ZW_IN_VOLLE_GROEPEN });
    }
    const laag = z.filter((r) => { const q = opt(r.quality_score); return q !== null && q > 0 && q <= DREMPELS.kwaliteitsscoreLaag; });
    uit.push({ ...basis, waarde: laag.length, basis: BASIS_ZW_LAGE_QS });
    // De onderdelen van de kwaliteitsscore (quality_info.creative_quality_score, post_click_quality_score,
    // search_predicted_ctr; QualityScoreBucket BELOW_AVERAGE): waar het aan ligt bij de lage scores (bijzaak van S-03).
    if (laag.length > 0 && laag.some((r) => gevuld(r.search_predicted_ctr) || gevuld(r.creative_quality) || gevuld(r.post_click_quality))) {
      const onder = (k: string) => tel(laag, (r) => groot(r[k]) === "BELOW_AVERAGE");
      uit.push({ ...basis, waarde: onder("search_predicted_ctr"), basis: BASIS_ZW_QS_CTR });
      uit.push({ ...basis, waarde: onder("creative_quality"), basis: BASIS_ZW_QS_ADV });
      uit.push({ ...basis, waarde: onder("post_click_quality"), basis: BASIS_ZW_QS_LP });
    }
  }
  // Auto-Apply: gemeten (ook nul) alleen met een stand; zonder stand geen feit, en de diagnose zegt "niet beoordeeld".
  if (inv.autoApply?.abonnementen) {
    const o = beoordeelAutoApply(inv.autoApply);
    uit.push({ ...basis, waarde: inv.autoApply.abonnementen.actief.length, basis: BASIS_AA_ACTIEF });
    uit.push({ ...basis, waarde: o.ongewenst.length, basis: BASIS_AA_ONGEWENST });
  }
  // De geschiedenis: gemeten (ook nul) alleen als hij te lezen was EN geslaagde syncs het venster dekken; een niet gedekt
  // venster geeft alleen een feit als er iets gevonden is (een ondergrens), nooit een nul die niets meet (review
  // 11 december 2026).
  const gs = inv.autoApply?.geschiedenis;
  if (gs && ((gs.volledig && !gs.afgekapt) || aantalOngewensteWijzigingen(gs) > 0)) uit.push({ ...basis, waarde: aantalOngewensteWijzigingen(gs), basis: BASIS_AA_WIJZIGINGEN });
  if (inv.doelgroeplijsten && inv.doelgroeplijsten.length > 0) {
    uit.push({ ...basis, waarde: tel(inv.doelgroeplijsten, lijstTeKlein), basis: BASIS_LIJST_TE_KLEIN });
    const opZoeken = telLijstenOpZoeken(inv.doelgroeplijsten);
    if (opZoeken !== null && opZoeken > 0) uit.push({ ...basis, waarde: opZoeken, basis: BASIS_LIJST_ZOEKEN });
    // Alleen als de doelgroeprijen de lijst-id hebben (markeerGetargeteLijsten): de te kleine lijsten met verkeer.
    if (inv.doelgroeplijsten.some((r) => typeof r.getarget === "boolean")) {
      uit.push({ ...basis, waarde: tel(inv.doelgroeplijsten, (r) => r.getarget === true && lijstTeKlein(r)), basis: BASIS_LIJST_TE_KLEIN_GETARGET });
    }
  }
  return uit;
}

function pmaxOverlapFeiten(inv: DiagnoseFeitInvoer, search: ReadonlySet<string>): Feit[] {
  const o = pmaxKostenOverlap(inv.pmaxZoektermen, inv.zoektermen, inv.focusMaand, search.size > 0 ? (c) => search.has(c) : undefined);
  if (!o) return [];
  const basis = { niveau: "account" as const, naam: "account", periode: inv.focusMaand, relatie: "waarde" as const };
  return [
    { ...basis, soort: "bedrag", metriek: "kosten", waarde: Math.round(o.pmaxKosten * 100) / 100, basis: BASIS_PMAX_ZT_KOSTEN },
    { ...basis, soort: "percentage", metriek: "kosten", relatie: "aandeel", waarde: o.aandeel * 100, basis: BASIS_PMAX_ZT_OVERLAP },
  ];
}

/**
 * Een naam of domein als sleutel ("Meubelhuis.com" -> "meubelhuis"): de eigen-merkregel van de Second Opinion
 * (eigenMerken, lib/second-opinion/kansen.ts), zodat beide analyses hetzelfde merk zien. Een zoekwoord of een kort woord
 * (onder de minimumlengte van een merk) gaat letterlijk compact. Puur.
 */
export function merkSleutel(naam: string | null | undefined): string {
  return eigenMerken([s(naam)])[0] ?? compact(s(naam));
}

/**
 * Een zoekwoord in de merkcampagne "is" het eigen merk als zijn sleutel het merk bevat, of een stuk ervan het merk benadert
 * met hooguit een paar tikfouten (de merkcampagnes bieden bewust op varianten: "tuin plezir", "tuinplezier com",
 * "de tuin plezier"). Zoveel bewerkingen (invoegen, weglaten, vervangen) per letter van het merk mogen; minstens één.
 * Eigen afleiding: een kwart houdt de varianten van een lang merk en laat generieke woorden ("flessen", "schoonmaak") buiten
 * een kort merk.
 */
export const MERK_TIKFOUT_PER_LETTER = 0.25;

/**
 * De kleinste bewerkingsafstand tussen `merk` en een aaneengesloten stuk van `tekst` (benaderend zoeken, Sellers). Zuiver;
 * O(lengte maal lengte), alleen op zoekwoorden van de merkcampagnes (per account begrensd door de inventaris).
 */
export function merkAfstand(tekst: string, merk: string): number {
  if (!merk) return 0;
  let vorige = new Array<number>(merk.length + 1);
  for (let j = 0; j <= merk.length; j++) vorige[j] = j;
  let beste = vorige[merk.length];
  for (let i = 1; i <= tekst.length; i++) {
    const deze = new Array<number>(merk.length + 1);
    deze[0] = 0;
    for (let j = 1; j <= merk.length; j++) {
      deze[j] = Math.min(vorige[j] + 1, deze[j - 1] + 1, vorige[j - 1] + (tekst[i - 1] === merk[j - 1] ? 0 : 1));
    }
    beste = Math.min(beste, deze[merk.length]);
    vorige = deze;
  }
  return beste;
}

/** Benadert de sleutel van een zoekwoord het eigen merk (MERK_TIKFOUT_PER_LETTER)? Zuiver. */
export function lijktOpMerk(sleutel: string, eigen: string): boolean {
  if (!eigen || !sleutel) return false;
  if (sleutel.includes(eigen)) return true;
  return merkAfstand(sleutel, eigen) <= Math.max(1, Math.floor(eigen.length * MERK_TIKFOUT_PER_LETTER));
}

/** Eén merk in een productfeed telt als "het hele aanbod" vanaf dit aandeel van de catalogus (een merkwinkel). */
export const MERKWINKEL_MIN_AANDEEL = 0.5;

export interface MerkOpties {
  /** Het eigen merk (accountnaam, website of klantfeit; merkSleutel). Weggelaten of leeg: onbekend. */
  eigenMerk?: string | null;
  /** De catalogus (ads_shopping_products, kolom brand): de merken van de producten die de klant verkoopt. */
  catalogus?: readonly Rij[] | null;
}

/**
 * De merkwoorden van een account (vraag 16): de tekst van de actieve zoekwoorden in de merkcampagnes (isMerkCampagne, één
 * huis in lib/second-opinion/zoektermen.ts), plus opgegeven merktermen, in kleine letters, zonder dubbele. Puur.
 *
 * Jury maandrun 19 december 2026, verbeterpunt 10 (webshop met vuurtafels): in de merkcampagne stond ook het merk van een
 * FABRIKANT die de klant verkoopt (product_brand in de feed), en een generieke opruimingsterm; D15 rekende zo
 * zoekopdrachten naar die fabrikant tot het eigen merk en adviseerde ze uit de PMax van die fabrikant te halen. En bij de webshop
 * met flessen stonden in de merkcampagnes duizenden generieke woorden. Nu:
 *   - een zoekwoord met het merk van een product in de catalogus telt niet, tenzij dat merk het eigen merk is;
 *   - is het eigen merk bekend, dan telt alleen een zoekwoord dat het eigen merk bevat (los of aan elkaar geschreven) of het
 *     met een paar tikfouten benadert (lijktOpMerk: de merkcampagne biedt bewust op varianten), en het eigen merk zelf;
 *   - zonder eigen merk telt een catalogusmerk alleen als eigen merk als het het grootste deel van de catalogus is (een
 *     merkwinkel, MERKWINKEL_MIN_AANDEEL); de merken van een wederverkoper tellen niet.
 */
export function merkwoordenUit(inventaris: readonly Rij[] | null | undefined, extra: readonly string[] | null | undefined = null, opties: MerkOpties = {}): string[] {
  const eigen = bevestigdEigenMerk(inventaris, opties.eigenMerk);
  const telling = new Map<string, number>();
  for (const r of opties.catalogus ?? []) { const b = s(r.brand).toLowerCase().trim(); if (b) telling.set(b, (telling.get(b) ?? 0) + 1); }
  const totaal = [...telling.values()].reduce((x, y) => x + y, 0);
  const isEigen = (merk: string) => {
    const k = merkSleutel(merk);
    if (!k) return false;
    if (eigen) return k === eigen || eigen.includes(k) || k.includes(eigen);
    return totaal > 0 && (telling.get(merk) ?? 0) / totaal >= MERKWINKEL_MIN_AANDEEL;
  };
  const vreemd = [...telling.keys()].filter((m) => !isEigen(m));
  const heeft = (t: string, merk: string) => ` ${t.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `.includes(` ${merk.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);
  const uit = new Set<string>();
  for (const r of inventaris ?? []) {
    if (!isMerkCampagne(s(r.campaign_name))) continue;
    if (s(r.status) && s(r.status).toUpperCase() !== "ENABLED") continue;
    const t = s(r.keyword_text).toLowerCase().replace(/[[\]"+]/g, "").trim();
    if (!t) continue;
    // Een catalogusmerk dat niet het eigen merk is (de fabrikant), telt nooit, ook niet met een eigen merk erbij bekend.
    if (vreemd.some((m) => heeft(t, m)) && !(eigen && merkSleutel(t).includes(eigen))) continue;
    if (eigen && !lijktOpMerk(merkSleutel(t), eigen)) continue;
    uit.add(t);
  }
  if (eigen) uit.add(eigen);
  for (const t of extra ?? []) if (s(t)) uit.add(s(t).toLowerCase());
  return [...uit];
}

/**
 * Het eigen merk telt alleen als de merkcampagne het bevestigt: minstens één actief zoekwoord in een merkcampagne benadert het
 * (lijktOpMerk). Anders leeg (onbekend: het gedrag zonder eigen merk). Puur.
 *
 * Review ronde 12 (19 december 2026): de route valt zonder website terug op accounts.name, en die is vaak geen merk
 * ("<merk> Google Ads account", een klantnummer, "Staged for Upsell", een persoonsnaam). Met zo'n naam als eigen merk viel elk
 * zoekwoord van de merkcampagne weg en werd "PMax op merk" een vals 0% in plaats van onbekend.
 */
export function bevestigdEigenMerk(inventaris: readonly Rij[] | null | undefined, eigenMerk: string | null | undefined): string {
  const eigen = merkSleutel(eigenMerk);
  if (!eigen) return "";
  for (const r of inventaris ?? []) {
    if (!isMerkCampagne(s(r.campaign_name))) continue;
    if (s(r.status) && s(r.status).toUpperCase() !== "ENABLED") continue;
    const t = s(r.keyword_text).toLowerCase().replace(/[[\]"+]/g, "").trim();
    if (t && lijktOpMerk(merkSleutel(t), eigen)) return eigen;
  }
  return "";
}

/** Bevat de zoekterm een merkwoord als geheel (geen deel van een ander woord)? Puur. */
export function bevatMerkwoord(term: string, merk: readonly string[]): boolean {
  const t = ` ${term.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return merk.some((m) => { const w = m.replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return w.length > 0 && t.includes(` ${w} `); });
}

function pmaxKansEnMerkFeiten(inv: DiagnoseFeitInvoer): Feit[] {
  if (!inv.pmaxZoektermen || inv.pmaxZoektermen.length === 0) return [];
  const focus = inv.focusMaand;
  const basis = { niveau: "account" as const, naam: "account", periode: focus, relatie: "waarde" as const };
  const uit: Feit[] = [];
  // Vraag 15: kansen die niet benut worden. Alleen met een zoekwoordinventaris (anders is "staat als zoekwoord" onbekend).
  if (inv.zoekwoordInventaris && inv.zoekwoordInventaris.length > 0) {
    const zoekwoorden = new Set(inv.zoekwoordInventaris.filter((r) => s(r.status).toUpperCase() !== "REMOVED").map((r) => s(r.keyword_text).toLowerCase().replace(/[[\]"+]/g, "").trim()).filter(Boolean));
    const begin = maandPlus(focus, -2);
    const perTerm = new Map<string, number>();
    for (const r of inv.pmaxZoektermen) {
      const m = maandVan(r.month);
      if (m < begin || m > focus) continue;
      const t = s(r.search_term).toLowerCase();
      if (t) perTerm.set(t, (perTerm.get(t) ?? 0) + n(r.conversions));
    }
    const kansen = [...perTerm].filter(([t, c]) => c > 0 && !zoekwoorden.has(t));
    uit.push({ ...basis, soort: "aantal", metriek: "telling", waarde: kansen.length, basis: BASIS_PMAX_KANS_TERMEN });
    uit.push({ ...basis, soort: "aantal", metriek: "conversies", waarde: Math.round(kansen.reduce((x, [, c]) => x + c, 0) * 100) / 100, basis: BASIS_PMAX_KANS_CONVERSIES });
  }
  // Vraag 16: PMax altijd met en zonder merk. Alleen met merkwoorden; anders onbekend (de diagnose vraagt de merknaam).
  const merk = merkwoordenUit(inv.zoekwoordInventaris, inv.merkTermen, { eigenMerk: inv.eigenMerk, catalogus: inv.catalogus });
  const focusRijen = inv.pmaxZoektermen.filter((r) => maandVan(r.month) === focus);
  const kosten = focusRijen.reduce((x, r) => x + n(r.cost), 0);
  if (merk.length > 0 && kosten > 0) {
    const opMerk = focusRijen.filter((r) => bevatMerkwoord(s(r.search_term), merk));
    const conv = focusRijen.reduce((x, r) => x + n(r.conversions), 0);
    uit.push({ ...basis, soort: "percentage", metriek: "kosten", relatie: "aandeel", waarde: (opMerk.reduce((x, r) => x + n(r.cost), 0) / kosten) * 100, basis: BASIS_PMAX_MERK_KOSTEN });
    if (conv > 0) uit.push({ ...basis, soort: "percentage", metriek: "conversies", relatie: "aandeel", waarde: (opMerk.reduce((x, r) => x + n(r.conversions), 0) / conv) * 100, basis: BASIS_PMAX_MERK_CONVERSIES });
  }
  return uit;
}

// ── Jury maandrun 18 december 2026: rendement en aankopen ───────────────────

/**
 * Punt 4 (marginaal rendement): stegen de kosten van de focusmaand met meer dan DREMPELS.marginaalMinKostenStijging
 * procent tegen de maand ervoor, dan de marginale ROAS (extra waarde gedeeld door extra kosten). En altijd break-even op
 * ROAS: één gedeeld door de marge van de klant, anders de aanname (DREMPELS.margeAanname) met de onderkant van de band
 * (MARGE_BAND_BOVEN). Puur.
 */
function rendementFeiten(rijen: readonly SegmentRij[], focus: string, margeKlant: number | null | undefined): Feit[] {
  const uit: Feit[] = [];
  const basis = { niveau: "account" as const, naam: "account", periode: focus, relatie: "waarde" as const, soort: "ratio" as const, metriek: "roas" as const };
  const opgegeven = typeof margeKlant === "number" && margeKlant > 0 && margeKlant < 1;
  if (opgegeven) uit.push({ ...basis, waarde: 1 / (margeKlant as number), basis: BASIS_BREAKEVEN_KLANT });
  else {
    uit.push({ ...basis, waarde: 1 / DREMPELS.margeAanname, basis: BASIS_BREAKEVEN_AANNAME });
    uit.push({ ...basis, waarde: 1 / MARGE_BAND_BOVEN, basis: BASIS_BREAKEVEN_BAND_ONDER });
  }
  const som = (periode: string) => {
    const acc = rijen.filter((r) => r.niveau === "account" && r.periode === periode);
    return acc.length > 0 ? { kosten: acc.reduce((a, r) => a + r.kosten, 0), waarde: acc.reduce((a, r) => a + r.waarde, 0) } : null;
  };
  const nu = som(focus), vorige = som(maandPlus(focus, -1));
  if (nu && vorige && vorige.kosten > 0 && nu.kosten > vorige.kosten * (1 + DREMPELS.marginaalMinKostenStijging / 100)) {
    uit.push({ ...basis, waarde: (nu.waarde - vorige.waarde) / (nu.kosten - vorige.kosten), basis: BASIS_MARGINAAL_ROAS });
  }
  return uit;
}

/**
 * Punt 6 (één waarheid over de meting, uit de tellingen): de aankopen in de kolom Conversies (acties met een
 * verkoopcategorie), hun waarde, hun aandeel in de kolom en in de waarde, de ROAS en de kosten per aankoop; voor de
 * focusmaand en dezelfde maand vorig jaar. Geen feiten zonder categorieën of zonder aankoopwaarde. Puur.
 */
/** De categorie per actie (op id en op naam), in hoofdletters. */
function categorieOpzoeker(categorieen: readonly Rij[]): (r: Rij) => string {
  const cat = new Map<string, string>();
  for (const a of categorieen) {
    const c = s(a.category).toUpperCase();
    if (s(a.conversion_action_id)) cat.set(`id:${s(a.conversion_action_id)}`, c);
    if (s(a.name)) cat.set(`naam:${s(a.name)}`, c);
  }
  return (r) => cat.get(`id:${s(r.conversion_action_id)}`) ?? cat.get(`naam:${s(r.conversion_action_name)}`) ?? "";
}

/** Per maand de aankopen (acties met een verkoopcategorie) en hun waarde, plus de hele kolom Conversies en de hele waarde. */
export interface AankoopMaand { maand: string; aankopen: number; waarde: number; totaalConversies: number; totaalWaarde: number }

/**
 * Review van 19 december 2026 op punt 6: de aankopen per maand (één pas over de maandrijen van de acties), zodat het licht
 * W bij een schone aankoopwaarde op de waarde PER AANKOOP rekent (de noemer zonder tussenstappen) in plaats van het licht
 * te negeren. Leeg zonder categorieën. Oplopend op maand. Puur.
 */
export function aankoopMaandReeks(maanden: readonly Rij[] | null | undefined, categorieen: readonly Rij[] | null | undefined): AankoopMaand[] {
  if (!maanden || maanden.length === 0 || !categorieen || categorieen.length === 0) return [];
  const categorie = categorieOpzoeker(categorieen);
  const per = new Map<string, AankoopMaand>();
  for (const r of maanden) {
    const maand = maandVan(r.month);
    if (!/^\d{4}-\d{2}$/.test(maand)) continue;
    const x = per.get(maand) ?? { maand, aankopen: 0, waarde: 0, totaalConversies: 0, totaalWaarde: 0 };
    const rc = n(r.conversions), rw = n(r.conversions_value);
    x.totaalConversies += rc; x.totaalWaarde += rw;
    if (rc > 0 && VERKOOP_CATEGORIEEN.has(categorie(r))) { x.aankopen += rc; x.waarde += rw; }
    per.set(maand, x);
  }
  return [...per.values()].sort((a, b) => a.maand.localeCompare(b.maand));
}

function aankoopFeiten(maanden: readonly Rij[], categorieen: readonly Rij[] | null | undefined, rijen: readonly SegmentRij[], focus: string): Feit[] {
  if (!categorieen || categorieen.length === 0 || maanden.length === 0) return [];
  const reeks = new Map(aankoopMaandReeks(maanden, categorieen).map((x) => [x.maand, x] as const));
  const kostenIn = (periode: string) => rijen.filter((r) => r.niveau === "account" && r.periode === periode).reduce((a, r) => a + r.kosten, 0);
  const uit: Feit[] = [];
  for (const periode of [focus, maandPlus(focus, -12)]) {
    const x = reeks.get(periode);
    const c = x?.aankopen ?? 0, w = x?.waarde ?? 0, totC = x?.totaalConversies ?? 0, totW = x?.totaalWaarde ?? 0;
    if (!(w > 0) || !(c > 0)) continue;
    const kosten = kostenIn(periode);
    const b = { niveau: "account" as const, naam: "account", periode };
    uit.push({ ...b, soort: "aantal", metriek: "conversies", relatie: "waarde", waarde: Math.round(c * 100) / 100, basis: BASIS_AANKOPEN });
    uit.push({ ...b, soort: "bedrag", metriek: "waarde", relatie: "waarde", waarde: Math.round(w * 100) / 100, basis: BASIS_AANKOOP_WAARDE });
    if (totW > 0) uit.push({ ...b, soort: "percentage", metriek: "waarde", relatie: "aandeel", waarde: (w / totW) * 100, basis: BASIS_AANKOOP_AANDEEL_WAARDE });
    if (totC > 0) uit.push({ ...b, soort: "percentage", metriek: "conversies", relatie: "aandeel", waarde: (c / totC) * 100, basis: BASIS_AANKOOP_AANDEEL_CONVERSIES });
    if (kosten > 0) {
      uit.push({ ...b, soort: "ratio", metriek: "roas", relatie: "waarde", waarde: w / kosten, basis: BASIS_AANKOOP_ROAS });
      uit.push({ ...b, soort: "bedrag", metriek: "cpa", relatie: "waarde", waarde: kosten / c, basis: BASIS_AANKOOP_CPA });
    }
    uit.push({ ...b, soort: "bedrag", metriek: "aov", relatie: "waarde", waarde: w / c, basis: BASIS_AANKOOP_ORDERWAARDE });
  }
  // Review van 19 december 2026, punt 4: de marginale ROAS op de AANKOOPWAARDE (zelfde voorwaarde als op de hele waarde), voor
  // een account waar de waarde ook leads of tussenstappen bevat: MR-01 rekent dan op verkopen, niet op de leadwaarde.
  const nu = reeks.get(focus), vorige = reeks.get(maandPlus(focus, -1));
  const kNu = kostenIn(focus), kVorige = kostenIn(maandPlus(focus, -1));
  if (nu && vorige && nu.waarde > 0 && vorige.waarde > 0 && kVorige > 0 && kNu > kVorige * (1 + DREMPELS.marginaalMinKostenStijging / 100)) {
    uit.push({ niveau: "account", naam: "account", periode: focus, relatie: "waarde", soort: "ratio", metriek: "roas", waarde: (nu.waarde - vorige.waarde) / (kNu - kVorige), basis: BASIS_MARGINAAL_ROAS_AANKOOP });
  }
  return uit;
}

/**
 * De acties ZONDER aankoopcategorie die in de focusmaand conversies in de kolom Conversies hadden, op aantal (jury maandrun
 * 18 december 2026, punt 6: "de kolom telt naast aankopen ook ..."). Leeg zonder categorieën. Puur.
 */
export function aankoopVervuilers(maanden: readonly Rij[] | null | undefined, categorieen: readonly Rij[] | null | undefined, focus: string): string[] {
  if (!maanden || !categorieen || categorieen.length === 0) return [];
  const categorie = categorieOpzoeker(categorieen);
  const per = new Map<string, number>();
  for (const r of maanden) {
    if (maandVan(r.month) !== focus || !(n(r.conversions) > 0)) continue;
    if (VERKOOP_CATEGORIEEN.has(categorie(r))) continue;
    const naam = s(r.conversion_action_name) || s(r.conversion_action_id);
    if (naam) per.set(naam, (per.get(naam) ?? 0) + n(r.conversions));
  }
  return [...per.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([x]) => x);
}

/**
 * Punt 4 (waardebieden zonder doel): de ROAS per campagne per hele week van de focusmaand, uit de dagcijfers. Alleen
 * campagnes en weken met kosten en een gemeten waarde (de dagrijen dragen conversions_value). Puur.
 */
function weekRoasFeiten(wc: DiagnoseFeitInvoer["weekCampagnes"], focus: string): Feit[] {
  if (!wc) return [];
  const uit: Feit[] = [];
  for (const c of wc.campagnes) {
    for (const w of wc.weken) {
      const x = wc.nu.get(c)?.get(w);
      if (!x || !(x.kosten > 0) || typeof x.waarde !== "number") continue;
      const naam = weekNaam(w);
      uit.push({ niveau: "week", naam, campagne: c, periode: focus, soort: "ratio", metriek: "roas", relatie: "waarde", waarde: x.waarde / x.kosten, basis: BASIS_WEEK_ROAS_CAMPAGNE });
    }
  }
  return uit;
}
/** De afgeleide feiten van de diagnoselaag; een bron die ontbreekt, geeft geen feiten. */
export function diagnoseFeitenUit(invoer: DiagnoseFeitInvoer): Feit[] {
  const campagnesVanType = (re: RegExp) => new Set(invoer.rijen.filter((r) => r.niveau === "campagne" && re.test(r.type ?? "")).map((r) => r.naam));
  return [
    ...leadsEnOrders(invoer.zoekwoorden ?? [], invoer.focusMaand),
    ...mixFeiten(invoer.rijen, invoer.focusMaand),
    ...geschikteVertoningen(invoer.impressieAandeel ?? [], invoer.focusMaand, campagnesVanType(/SHOPPING|PERFORMANCE_MAX/)),
    ...meerkosten(invoer.rijen, invoer.focusMaand),
    // Blok C-b.
    ...structuurFeiten(invoer.rijen, invoer.focusMaand),
    ...doelgroepAandelen(invoer.doelgroepen ?? [], invoer.focusMaand),
    ...overlapFeiten(invoer.zoektermen ?? [], invoer.focusMaand, campagnesVanType(/^SEARCH$/)),
    ...aovFeiten(invoer, invoer.rijen),
    ...uitsluitingFeiten(invoer.uitsluitingen, invoer.focusMaand),
    // Blok C-c.
    ...conversieactieAandelen(invoer.conversieactieMaanden ?? [], invoer.focusMaand),
    ...gelijkeDefinitieFeiten(invoer.conversieactieMaanden ?? [], invoer.focusMaand),
    ...labelDekking(invoer.productLabels ?? [], invoer.focusMaand, campagnesVanType(/^SHOPPING$/), invoer.productLabelsAfgekapt === true),
    // Pakket 1 (migratie 135).
    ...syncStandFeiten(invoer),
    ...pmaxOverlapFeiten(invoer, campagnesVanType(/^SEARCH$/)),
    // Beslisbomen pakket 2 (vraag 15, 16).
    ...pmaxKansEnMerkFeiten(invoer),
    // Jury maandrun 18 december 2026 (punten 4 en 6).
    ...rendementFeiten(invoer.rijen, invoer.focusMaand, invoer.margeKlant),
    ...aankoopFeiten(invoer.conversieactieMaanden ?? [], invoer.conversieactieCategorieen, invoer.rijen, invoer.focusMaand),
    ...weekRoasFeiten(invoer.weekCampagnes ?? null, invoer.focusMaand),
  ];
}
