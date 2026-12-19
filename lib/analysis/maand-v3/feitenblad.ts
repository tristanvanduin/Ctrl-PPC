// Het FEITENBLAD van de maandanalyse (blok B1 van de foutenlijst van 8 december; ontwerp fase 1,
// onderdeel 1). Code rekent elk getal uit dat een maandanalyse mag noemen, en elk getal krijgt een id.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// In de eerste echte maandrun (november 2026, run van 8 december) rekende het model zelf: sommen over
// een deel van de rijen, veranderingen uit afgeronde invoer, en labels die het zelf koos. Zo stond
// dezelfde ROAS-daling er als -95,7, -95,8 en -95,82 (exact: -95,68), werd een CPA-afstand tot het
// accountgemiddelde (+86,0%) een "stijging t.o.v. voorgaande maand" (de CPA DAALDE 31,4%), en
// noemde het "accountgemiddelde van 361,82" terwijl de account-CPA 356,84 was (foutenlijst GO4, GO5,
// GO10: #21, #23, #26, #29, #33, #59, #77). Het feitenblad draait dat om: de code rekent alles uit
// met één definitie per metriek, het model verwijst ernaar ({A12}) en de cijferpoort
// (cijferpoort.ts) weigert elk getal dat er niet op staat, met een verkeerd label of een verkeerde
// richting.
//
// ── WAT ERIN STAAT ──────────────────────────────────────────────────────────
//
// Het register van lib/eval/cijfercontrole.ts, gebouwd uit DEZELFDE rijen die de route aan het model
// geeft (geen nieuwe databronnen): per niveau (account, campagnetype, campagne, advertentiegroep,
// zoekterm, matchtype, advertentie, apparaat, netwerk, doelgroep, land, dag) de waarde, de verandering
// maand op maand en jaar op jaar (met dat label), de afstand tot het account, de eigen campagne en het
// gemiddelde segment, het aandeel, en sommen over 2, 3 en alle maanden. Daarbovenop:
//   - de spreiding over twaalf maanden t/m de focusmaand (laagste, mediaan, hoogste, de plaats van de
//     focusmaand, en de afstand tot de mediaan) voor kosten, conversies, waarde, CPA, ROAS en waarde
//     per conversie;
//   - de som over precies twaalf maanden;
//   - ranglijsten (L1..): campagnes op kosten, conversies, waarde, CPA en ROAS, zoektermen op kosten
//     en zoektermen zonder conversies op kosten. "De hoogste" mag alleen over nummer 1.
// Eén conversieratio: conversies/klikken. De opgeslagen kolom van Google (per interactie) gaat er
// bewust NIET in; in de run van 8 december stonden 0,79% en 0,81% voor dezelfde KPI in één zin (#23).
//
// ── IDS ─────────────────────────────────────────────────────────────────────
//
// Elk feit krijgt een id met een voorvoegsel per niveau (A account, T campagnetype, C campagne, AG
// advertentiegroep, Z zoekterm, K matchtype, AD advertentie, S apparaat, N netwerk, DG doelgroep,
// LD land, DAG dag van de week), genummerd in een vaste volgorde: dezelfde data geeft dezelfde ids,
// ook als de rijen anders binnenkomen. Periodes zijn P1 (focusmaand), P2 (vorige maand), P3 (dezelfde
// maand vorig jaar) en P4 (twaalf maanden), ranglijsten L1..Ln.
//
// ── AFGEKAPT EN INCONSISTENT (review B1, R14) ──────────────────────────────
//
// Een feit uit een deel van de rijen is geen feit. In de run van 8 december laadde de route de 300
// duurste zoekwoordrijen van 3.421: EXACT stond daardoor op 9.526,61 kosten in november, werkelijk
// 12.904,71 (GO4 #21, #59, #86). Een blad dat dat getal een id geeft, dwingt via de cijferpoort de
// foute som af. Daarom:
//   - de route laadt zoekwoorden en advertentiegroepen volledig (gepagineerd, bronnen-laden.ts);
//   - een bron die toch op zijn limiet stopt (advertenties, doelgroepen, netwerken, producten,
//     zoektermen, uurschema), meldt dat in `afgekapt`. Elk feit van dat niveau krijgt dan status
//     "afgekapt", er komt geen ranglijst van, en een B-feit zegt het in de prompt. De cijferpoort
//     herstelt niet naar en weigert niet op zo'n feit: wat waar is, weet de code dan niet.
//   - invarianten (R14): per maand is de som van de campagnes het account, en de som van de types
//     plus de campagnes zonder type ook. Een schending staat in `inconsistenties` (en als B-feit) en
//     laat de route stoppen vóór de eerste modelaanroep: een rekenfout of een afgekapte campagnetabel
//     ging anders als "0 foute getallen" door elke poort.
// Wat dit NIET dekt: een fout in de sync-tabel die op alle niveaus gelijk doorwerkt (de invariant
// vergelijkt tabellen met elkaar, niet met Google).
//
// ── GETALLEN UIT DE TABELLEN VAN DE ROUTE ───────────────────────────────────
//
// Wat de route zelf uitrekent en in een stapprompt zet, staat ook op het blad (opgeslagen feiten),
// anders gooit de poort een juist, door code berekend getal weg (#30 is verworpen: 429,4% en 8,2%
// komen exact uit lib/analysis/aggregate-adgroups.ts): de advertentiegroepen over 3 maanden
// (gemiddelden, trend, afstand tot het campagnegemiddelde), de doelen en dagbudgetten uit de
// biedstrategietabel, en de spreiding van de maandreeks (de twaalf maanden VÓÓR de focusmaand).
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__feitenblad_test.ts.

import type { AutoApplyBewijs } from "@/lib/analysis/auto-apply";
import {
  bouwFeitenregister, maandPlus, metriekenVanTotalen, relatief,
  type Feit, type Feitenregister, type ImpressieAandeelRij, type Metriek, type Niveau, type Relatie, type SegmentRij, type Totalen,
} from "@/lib/eval/cijfercontrole";
import { median } from "@/lib/util/stats";
import type { AdGroupSummary } from "@/lib/analysis/aggregate-adgroups";
import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import type { MaandreeksAnalyse, ReeksMetriek } from "@/lib/analysis/maandreeks";
import type { UitsluitingenInventaris } from "@/lib/analysis/uitsluitingen-telling";
import { DIAGNOSE_BASES, diagnoseFeitenUit } from "./diagnose-feiten";
import type { Diagnose, Wijzigingsfeit } from "./diagnose-types";
import { klantfeitTekst, sorteerKlantfeiten, type Klantfeit, type KlantfeitMetId } from "@/lib/memory/klantfeiten";
import { bronStandTekst, type BronStand } from "@/lib/sync/wekelijkse-laag";
import { weekFeiten, weekenInMaand } from "./weekverdeling";
import { weekCampagneFeiten, type WeekCampagnes } from "./weekcampagnes";

/** "afgekapt": het feit komt uit een bron die op zijn limiet stopte (ontwerp 2.2). */
export type FeitStatus = "afgekapt";

export interface BladFeit extends Feit {
  id: string;
  status?: FeitStatus;
}

/**
 * Een B-feit: de stand van een bron (afgekapt), een geschonden invariant (inconsistent), of de DATUM van een bron die
 * niet elke nacht ververst wordt (stand: de wekelijkse laag en de afgesloten maanden, lib/sync/wekelijkse-laag.ts).
 */
export interface Bronfeit {
  id: string;
  bron: string;
  niveau: Niveau | null;
  status: "afgekapt" | "inconsistent" | "stand";
  tekst: string;
  /** Alleen bij status stand: laatst volledig opgehaald ("YYYY-MM-DD"), null: onbekend. */
  standVan?: string | null;
}

/** Een bron die op zijn limiet stopte: zoveel rijen geladen, de limiet (null: onbekend). */
export interface Afkapping {
  bron: string;
  geladen: number;
  limiet: number | null;
}

export interface RanglijstLid {
  naam: string;
  waarde: number;
  /** Bij advertentiegroepen: de campagne (twee groepen met dezelfde naam zijn twee leden). */
  campagne?: string;
}

export interface Ranglijst {
  id: string;
  titel: string;
  niveau: Niveau;
  metriek: Metriek;
  periode: string;
  /** Alleen leden zonder conversies in de periode ("de duurste term zonder conversies"). */
  zonderConversies: boolean;
  /** Plaats 1 is de hoogste waarde. */
  leden: RanglijstLid[];
}

export interface Periodefeit {
  id: string;
  tekst: string;
}

export interface FeitenBlad {
  focusMaand: string;
  vorigeMaand: string;
  jaarEerder: string;
  /** "2025-12..2026-11": de twaalf maanden t/m de focusmaand. */
  venster12: string;
  valuta: string | null;
  /** Alle feiten, met id, in vaste volgorde. */
  feiten: BladFeit[];
  perId: Map<string, BladFeit>;
  /** Het register waartegen de cijferpoort toetst: dezelfde feiten, met de index en de entiteiten. */
  register: Feitenregister;
  lijsten: Ranglijst[];
  periodes: Periodefeit[];
  /** De spreidingsfeiten (laagste, mediaan, hoogste, afstand tot de mediaan) met de plaats van de focusmaand. */
  spreiding: SpreidingOverzicht[];
  /** B-feiten: afgekapte bronnen en geschonden invarianten. */
  bronnen: Bronfeit[];
  /** Geschonden invarianten (R14); niet leeg = de route stopt vóór de eerste modelaanroep. */
  inconsistenties: string[];
  /** Per niveau de afkapping van zijn bron, als die er was. */
  afgekapt: Partial<Record<Niveau, Afkapping>>;
  /**
   * Wat de code bij het invullen van een verwijzing schreef (tekst -> id). De cijferpoort laat een
   * getal zonder eigen context ("Dat is -95,7% maand op maand.") alleen door als het zo is ingevuld.
   */
  ingevuld: Map<string, string>;
  /**
   * Het campagnetype per campagne (SEARCH, SHOPPING, ...) uit de campagnerijen of de metadata, voor de
   * detectoren van blok C-b (overlap alleen tussen Search-campagnes, bundels alleen binnen één type).
   * Weggelaten: onbekend.
   */
  campagneTypes?: ReadonlyMap<string, string>;
  /**
   * De diagnoses van de detectoren (diagnose.ts, blok B2), gekoppeld na het bouwen van het blad
   * (koppelDiagnoses). {D3} wordt ingevuld met hun label; hun bewijs-ids staan op het blad.
   */
  diagnoses?: Diagnose[];
  /** Wijzigingen in het account als tekstfeit (W1..), uit ads_change_history. */
  wijzigingen?: Wijzigingsfeit[];
  /**
   * De klantfeiten (niveau klantfeit, KF1..; lib/memory/klantfeiten.ts, migratie 129): wat de specialist, de klant
   * of de intake over het bedrijf vastlegde. Een tekstfeit zonder getal; {KF2} wordt ingevuld met `tekst`. Leeg:
   * geen klantfeiten (of geen tabel).
   */
  klantfeiten: Array<KlantfeitMetId & { tekst: string }>;
}

export interface SpreidingOverzicht {
  metriek: Metriek;
  laagsteId: string;
  mediaanId: string;
  hoogsteId: string;
  afstandId: string | null;
  /** 1 = de laagste maand van de twaalf. */
  plaats: number;
  van: number;
  /** De maanden met de laagste en de hoogste waarde ("2025-12"). */
  laagsteMaand: string;
  hoogsteMaand: string;
  /** Het P-token met de plaats en die maanden ({P5}): leesbaar voor het model en de poort. */
  plaatsId: string;
}

/** Hoe een metriek in de prompt en in de ingevulde tekst heet. */
export const METRIEK_LABEL: Record<Metriek, string> = {
  kosten: "kosten", conversies: "conversies", waarde: "conversiewaarde", klikken: "klikken", vertoningen: "vertoningen",
  cpa: "CPA", cpc: "CPC", cpm: "CPM", ctr: "CTR", cvr: "conversieratio (conversies/klikken)", roas: "ROAS",
  aov: "waarde per conversie", is: "vertoningsaandeel (IS)", is_budget: "IS verloren door budget", is_rang: "IS verloren door rang",
  benutting: "budgetbenutting", budget: "dagbudget", telling: "aantal",
};

type Rij = Record<string, unknown>;

/** De rijen die de maandroute al geladen heeft; elke bron mag leeg zijn. */
export interface FeitenInvoer {
  focusMaand: string;
  valuta: string | null;
  account: readonly Rij[];
  campagnes: readonly Rij[];
  /** Voor het campagnetype als de maandrij het niet heeft. */
  campagneMeta?: readonly Rij[];
  advertentiegroepen?: readonly Rij[];
  /** ads_search_terms_monthly (focusmaand en de maand ervoor). Heeft geen conversiewaarde. */
  zoektermen?: readonly Rij[];
  zoekwoorden?: readonly Rij[];
  advertenties?: readonly Rij[];
  apparaten?: readonly Rij[];
  netwerken?: readonly Rij[];
  doelgroepen?: readonly Rij[];
  landen?: readonly Rij[];
  /**
   * ads_region_monthly: de regio's (staten, provincies) binnen het land. Weggelaten: niet geladen. Stap 9 zei op 11
   * december 2026 "één land in de data; geen geografische vergelijking" terwijl er 51 staten gesynct waren (jury, fout h).
   */
  regios?: readonly Rij[];
  schema?: readonly Rij[];
  impressieAandeel?: readonly Rij[];
  /** ads_product_performance_monthly. */
  producten?: readonly Rij[];
  /**
   * ads_video_placements (laadVideoPlaatsingen): de plaatsingen van video, Demand Gen en PMax per maand (Display niet), als
   * niveau plaatsing opgeteld over de campagnes. Een plaatsing met alleen rijen zonder kosten van Google
   * (`metrics_complete` false, de PMax-plaatsingen) geeft alleen vertoningen: geen "kosten 0" als feit. Weggelaten: niet geladen.
   */
  plaatsingen?: readonly Rij[];
  /** google_ads_rsa_assets (laadRsaAssets): de koppen en beschrijvingen per campagne, als niveau asset. Geen conversiewaarde. */
  rsaAssets?: readonly Rij[];
  /**
   * De verspillende zoektermen van de focusmaand zoals stap 7 ze krijgt (ads_search_terms_wasteful, per
   * term, campagne en advertentiegroep opgeteld): een andere tabel dan de maandtabel, met eigen sommen.
   * Wat het model daaruit letterlijk overneemt, staat zo ook op het blad.
   */
  verspildeTermen?: readonly Rij[];
  /**
   * ads_account_weekly (laadAccountWeken): de weken van het account met waarde, tot en met de laatste hele week van de
   * focusmaand. Alleen de hele weken binnen de maand krijgen feiten (niveau week, weekverdeling.ts). Weggelaten: niet geladen.
   */
  weken?: readonly Rij[];
  /**
   * De weken per campagne uit ads_campaign_daily (weekcampagnes.ts, besluit eigenaar 13 december 2026): per campagne per
   * hele week, dezelfde week vorig jaar, en de verandering per week. Null of weggelaten: geen dagdata voor de maand.
   */
  weekCampagnes?: WeekCampagnes | null;
  /** Ingestelde doelen (client_targets, resolveTargets): metriek -> doelwaarde. Alleen cpa en roas tellen. */
  doelen?: Readonly<Record<string, number>>;
  /** Bronnen die op hun limiet stopten, per niveau (zie de kop). */
  afgekapt?: Partial<Record<Niveau, Afkapping>>;
  /** De advertentiegroepen zoals aggregate-adgroups.ts ze in de prompt van stap 1 zet. */
  advertentiegroepAggregatie?: readonly AdGroupSummary[];
  /** De biedstrategietabel (lib/analysis/actiepoort.ts): doel en dagbudget van vandaag. */
  biedstrategieen?: readonly CampagneStrategie[];
  /** De maandreeks (lib/analysis/maandreeks.ts): de spreiding over de twaalf maanden VÓÓR de focusmaand. */
  maandreeks?: Pick<MaandreeksAnalyse, "spreiding"> | null;
  /**
   * De telling van de uitsluitingen in de actieve campagnes (lib/analysis/uitsluitingen-telling.ts, blok
   * C4). Null of weggelaten: niet geteld, en de inventaris is onbekend.
   */
  uitsluitingen?: UitsluitingenInventaris | null;
  /** ads_conversion_action_monthly (blok C6, migratie 127): het aandeel per conversieactie. Weggelaten: niet gesynct. */
  conversieactieMaanden?: readonly Rij[];
  /**
   * ads_conversion_actions als ruwe rijen (name, conversion_action_id, category): de aankoopfeiten (jury maandrun 18
   * december 2026, punt 6: de meting uit de tellingen). Weggelaten of null: geen aankoopfeiten.
   */
  conversieactieCategorieen?: readonly Rij[] | null;
  /** google_ads_product_performance (blok C5): de custom labels van ALLE Shopping-productrijen (laadProductLabels). */
  productLabels?: readonly Rij[];
  /** laadProductLabels stopte op zijn plafond: het labelfeit gaat over de geladen rijen (BASIS_LABEL_DEKKING_AFGEKAPT). */
  productLabelsAfgekapt?: boolean;
  /**
   * Pakket 1 van het sync-advies (migratie 135; lib/analysis/maand-v3/sync-stand.ts laadt ze). Elk null of weggelaten:
   * niet gemeten (geen feit). De productcatalogus (ads_shopping_products), de status van advertenties (google_ads_ad_meta)
   * en PMax-assets (ads_pmax_asset_performance), de zoekwoordinventaris (ads_keyword_inventaris) en de doelgroeplijsten
   * (ads_user_lists).
   */
  catalogus?: readonly Rij[] | null;
  advertentieStatus?: readonly Rij[] | null;
  pmaxAssetStatus?: readonly Rij[] | null;
  zoekwoordInventaris?: readonly Rij[] | null;
  doelgroeplijsten?: readonly Rij[] | null;
  /** De zoektermen van Performance Max met kosten (ads_pmax_search_terms_monthly); de kostengewogen overlap met Search. */
  pmaxZoektermen?: readonly Rij[] | null;
  /** Auto-Apply (migratie 141; lib/analysis/auto-apply.ts): de stand; null = niet gemeten, geen feit. */
  autoApply?: AutoApplyBewijs | null;
  /** Merktermen van de klant (beslisbomen vraag 16); weggelaten: alleen de zoekwoorden van de merkcampagnes. */
  merkTermen?: readonly string[] | null;
  /** Het eigen merk (accountnaam of website); merkwoordenUit laat daarmee fabrikanten en generieke woorden uit het merk. */
  eigenMerk?: string | null;
  /**
   * Per bron die niet elke nacht ververst wordt (lib/sync/wekelijkse-laag.ts, bronStanden): wanneer laatst volledig
   * opgehaald. Elk wordt een B-feit met de datum, zodat de analyse nooit stilletjes een oude stand leest. Weggelaten:
   * de route kende de stand niet (dan staat er een B-feit dat de stand onbekend is).
   */
  bronStanden?: readonly BronStand[] | null;
  /**
   * De geldige klantfeiten (leesKlantfeiten, lib/memory/klantfeiten.ts). Ze komen als KF1.. op het blad; een marge
   * gaat in de CPA-band, een doel van de klant telt als ingesteld doel als client_targets er geen heeft.
   */
  klantfeiten?: readonly Klantfeit[];
}

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const opt = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
const maandVan = (v: unknown): string => s(v).slice(0, 7);
const isMaand = (p: string): boolean => /^\d{4}-\d{2}$/.test(p);

// ── Van rijen naar segmentrijen ─────────────────────────────────────────────

function telRijenOp(
  rijen: readonly Rij[],
  sleutel: (r: Rij) => { niveau: Niveau; naam: string; periode: string; campagne?: string | null; type?: string | null } | null,
): SegmentRij[] {
  const per = new Map<string, SegmentRij>();
  for (const r of rijen) {
    const k = sleutel(r);
    if (!k || !k.naam || !k.periode) continue;
    const id = `${k.niveau}|${k.naam}|${k.campagne ?? ""}|${k.periode}`;
    const t = per.get(id) ?? { niveau: k.niveau, naam: k.naam, periode: k.periode, campagne: k.campagne ?? null, type: k.type ?? null, kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    t.kosten += n(r.cost);
    t.conversies += n(r.conversions);
    t.waarde += n(r.conversions_value);
    t.klikken += n(r.clicks);
    t.vertoningen += n(r.impressions);
    if (!t.type && k.type) t.type = k.type;
    per.set(id, t);
  }
  return [...per.values()];
}

/** Niveaus waarvan de bron geen conversiewaarde heeft: waarde, ROAS en waarde per conversie zijn daar geen feit. */
const ZONDER_WAARDE: ReadonlySet<Niveau> = new Set<Niveau>(["zoekterm", "asset"]);

/** De naam van een plaatsing op het blad en in de prompt van stap 12 (plaatsingenSectie): de leesbare naam, anders de id. */
export function plaatsingNaam(r: Rij): string {
  return s(r.display_name) || s(r.placement);
}

/** Een plaatsingrij zoals het blad hem telt: zonder kosten van Google (`metrics_complete` false) alleen de vertoningen. */
export function plaatsingRijGemeten(r: Rij): Rij {
  return r.metrics_complete === false ? { ...r, cost: 0, clicks: 0, conversions: 0, conversions_value: 0 } : r;
}

/**
 * De plaatsingen waarvan ELKE rij in een periode geen kosten van Google heeft (PMax): daar is in die periode alleen het
 * aantal vertoningen een feit. Per maand (review 16 december 2026): een plaatsing die in de focusmaand alleen PMax is en
 * eerder ook video, kreeg anders in de focusmaand een feit "kosten 0". Sleutel `naam|maand`; onder `naam|*` de plaatsingen
 * die in GEEN maand een complete rij hebben (voor een periode die geen maand is, zoals een venster).
 */
function plaatsingenAlleenVertoningen(rijen: readonly Rij[]): Set<string> {
  const compleet = new Set<string>(), alle = new Set<string>();
  for (const r of rijen) {
    const naam = plaatsingNaam(r);
    if (!naam) continue;
    const m = maandVan(r.month);
    alle.add(`${naam}|${m}`).add(`${naam}|*`);
    if (r.metrics_complete !== false) compleet.add(`${naam}|${m}`).add(`${naam}|*`);
  }
  return new Set([...alle].filter((x) => !compleet.has(x)));
}

/** Of een plaatsingsfeit in zijn periode alleen vertoningen heeft (zie plaatsingenAlleenVertoningen). */
function alleenVertoningenIn(set: ReadonlySet<string>, naam: string, periode: string): boolean {
  return set.has(`${naam}|${isMaand(periode) ? periode : "*"}`);
}

export function segmentRijenUit(invoer: FeitenInvoer): SegmentRij[] {
  const typeVan = new Map<string, string>();
  for (const m of invoer.campagneMeta ?? []) {
    const naam = s(m.campaign_name);
    if (naam && s(m.campaign_type)) typeVan.set(naam, s(m.campaign_type).toUpperCase());
  }
  const maand = (r: Rij) => maandVan(r.month);
  return [
    ...telRijenOp(invoer.account, (r) => ({ niveau: "account", naam: "account", periode: maand(r) })),
    ...telRijenOp(invoer.campagnes, (r) => ({
      niveau: "campagne", naam: s(r.campaign_name), periode: maand(r),
      type: (s(r.campaign_type) || typeVan.get(s(r.campaign_name)) || "").toUpperCase() || null,
    })),
    ...telRijenOp(invoer.advertentiegroepen ?? [], (r) => ({ niveau: "advertentiegroep", naam: s(r.ad_group_name), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.zoektermen ?? [], (r) => ({ niveau: "zoekterm", naam: s(r.search_term).toLowerCase(), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.zoekwoorden ?? [], (r) => ({ niveau: "zoekwoordtype", naam: s(r.match_type).toUpperCase(), periode: maand(r) })),
    ...telRijenOp(invoer.advertenties ?? [], (r) => ({ niveau: "advertentie", naam: s(r.ad_id), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.apparaten ?? [], (r) => ({
      niveau: "apparaat", naam: s(r.device).toUpperCase(), periode: maand(r),
      campagne: s(r.level).toLowerCase() === "campaign" ? s(r.campaign_name) || null : null,
    })),
    // Per campagne én opgeteld over het account, zoals scripts/cijfercontrole/cijfercontrole-analyse.ts.
    ...telRijenOp(invoer.netwerken ?? [], (r) => ({ niveau: "netwerk", naam: s(r.network_type).toUpperCase(), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.netwerken ?? [], (r) => ({ niveau: "netwerk", naam: s(r.network_type).toUpperCase(), periode: maand(r) })),
    ...telRijenOp((invoer.doelgroepen ?? []).filter((r) => s(r.audience_name) !== ""), (r) => ({ niveau: "doelgroep", naam: s(r.audience_name), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.landen ?? [], (r) => ({ niveau: "land", naam: s(r.country_code).toUpperCase(), periode: maand(r) })),
    ...telRijenOp(invoer.regios ?? [], (r) => ({ niveau: "regio", naam: s(r.region_name) || s(r.region_code), periode: maand(r) })),
    ...telRijenOp(invoer.producten ?? [], (r) => ({ niveau: "product", naam: s(r.product_title) || s(r.product_id), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    // De plaatsingen over de campagnes heen (een plaatsing in drie campagnes is één plaatsing), zoals plaatsingenTotaal.
    // Van een rij zonder kosten van Google (PMax) telt alleen het aantal vertoningen mee.
    ...telRijenOp((invoer.plaatsingen ?? []).map(plaatsingRijGemeten),
      (r) => ({ niveau: "plaatsing", naam: plaatsingNaam(r), periode: maand(r) })),
    // De RSA-assets per tekst en campagne (dezelfde kop in twee advertenties van één campagne is één asset).
    ...telRijenOp(invoer.rsaAssets ?? [], (r) => ({ niveau: "asset", naam: s(r.asset_text), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    // Het uurschema heeft één periode (geen maanden): per dag, over het account.
    ...telRijenOp(invoer.schema ?? [], (r) => ({
      niveau: "dag", naam: s(r.day_of_week).toUpperCase(),
      periode: s(r.period_start) && s(r.period_end) ? `${s(r.period_start).slice(0, 10)}..${s(r.period_end).slice(0, 10)}` : "",
    })),
  ];
}

function impressieAandeelUit(rijen: readonly Rij[]): ImpressieAandeelRij[] {
  return rijen.map((r) => ({
    campagne: s(r.campaign_name),
    periode: maandVan(r.month),
    is: opt(r.search_impression_share),
    isBudget: opt(r.search_budget_lost_is),
    isRang: opt(r.search_rank_lost_is),
    benutting: opt(r.budget_utilization),
    dagbudget: opt(r.daily_budget),
  })).filter((r) => r.campagne && isMaand(r.periode));
}

// ── Spreiding en de som over twaalf maanden ─────────────────────────────────

const SPREIDING_METRIEKEN: Metriek[] = ["kosten", "conversies", "waarde", "cpa", "roas", "aov"];
/** Onder dit aantal maanden in het venster is er geen spreiding (zelfde grens als lib/analysis/maandreeks.ts). */
export const MIN_MAANDEN_SPREIDING = 6;

interface Extra { feiten: Feit[]; spreiding: Array<Omit<SpreidingOverzicht, "laagsteId" | "mediaanId" | "hoogsteId" | "afstandId" | "plaatsId"> & { sleutels: [string, string, string, string | null] }> }

function accountPerMaand(rijen: readonly SegmentRij[]): Map<string, Totalen> {
  const per = new Map<string, Totalen>();
  for (const r of rijen) {
    if (r.niveau !== "account" || !isMaand(r.periode)) continue;
    const t = per.get(r.periode) ?? { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    t.kosten += r.kosten; t.conversies += r.conversies; t.waarde += r.waarde; t.klikken += r.klikken; t.vertoningen += r.vertoningen;
    per.set(r.periode, t);
  }
  return per;
}

const feitSleutel = (f: Pick<Feit, "niveau" | "naam" | "campagne" | "metriek" | "relatie" | "periode" | "basis">) =>
  `${f.niveau}|${f.naam}|${f.campagne ?? ""}|${f.metriek}|${f.relatie}|${f.periode}|${f.basis ?? ""}`;

export const BASIS_LAAGSTE = "laagste maand van 12";
export const BASIS_HOOGSTE = "hoogste maand van 12";
export const BASIS_MEDIAAN = "mediaan van 12 maanden";

export const BASIS_DOEL = "ingesteld doel";

/**
 * De ingestelde doelen (client_targets) als feit: de doelwaarde en de afstand van de focusmaand tot
 * het doel. Geen prognose: een verwachting is geen doel (#31, "vs. target 831" zonder ingesteld doel).
 */
function doelFeiten(per: Map<string, Totalen>, focus: string, doelen: Readonly<Record<string, number>>): Feit[] {
  const uit: Feit[] = [];
  const nu = per.get(focus);
  for (const [metriek, soort] of [["cpa", "bedrag"], ["roas", "ratio"]] as const) {
    const doel = doelen[metriek];
    if (!Number.isFinite(doel) || !(doel > 0)) continue;
    uit.push({ soort, metriek, relatie: "waarde", periode: focus, niveau: "account", naam: "account", waarde: doel, basis: BASIS_DOEL });
    const w = nu ? metriekenVanTotalen(nu).find(([m]) => m === metriek)?.[2] ?? null : null;
    const afstand = relatief(w, doel);
    if (afstand !== null) uit.push({ soort: "percentage", metriek, relatie: "doel", periode: focus, niveau: "account", naam: "account", waarde: afstand, basis: BASIS_DOEL });
  }
  return uit;
}

function extraAccountFeiten(rijen: readonly SegmentRij[], focus: string, doelen: Readonly<Record<string, number>> = {}): Extra {
  const per = accountPerMaand(rijen);
  const venster = Array.from({ length: 12 }, (_, i) => maandPlus(focus, -11 + i)).filter((m) => per.has(m));
  const periode = `${maandPlus(focus, -11)}..${focus}`;
  const feiten: Feit[] = doelFeiten(per, focus, doelen);
  const spreiding: Extra["spreiding"] = [];
  if (venster.length === 12) {
    // De som over precies twaalf maanden; het register telt alleen 2, 3 en alle maanden op.
    const som: Totalen = { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    for (const m of venster) { const t = per.get(m)!; for (const k of ["kosten", "conversies", "waarde", "klikken", "vertoningen"] as const) som[k] += t[k]; }
    for (const [metriek, soort, w] of metriekenVanTotalen(som)) {
      if (w !== null) feiten.push({ soort, metriek, relatie: "waarde", periode, niveau: "account", naam: "account", waarde: w, basis: "som van 12 maanden" });
    }
  }
  if (venster.length >= MIN_MAANDEN_SPREIDING && per.has(focus)) {
    const waardeVan = (m: string, metriek: Metriek) => metriekenVanTotalen(per.get(m)!).find(([x]) => x === metriek) ?? null;
    for (const metriek of SPREIDING_METRIEKEN) {
      const punten = venster
        .map((m) => ({ m, w: waardeVan(m, metriek)?.[2] ?? null }))
        .filter((p): p is { m: string; w: number } => p.w !== null);
      const focusPunt = punten.find((p) => p.m === focus);
      if (punten.length < MIN_MAANDEN_SPREIDING || !focusPunt) continue;
      const soort = waardeVan(focus, metriek)![1];
      const laag = punten.reduce((a, b) => (b.w < a.w ? b : a));
      const hoog = punten.reduce((a, b) => (b.w > a.w ? b : a));
      const med = median(punten.map((p) => p.w))!;
      const plaats = 1 + punten.filter((p) => p.w < focusPunt.w).length;
      const basisFeit = (basis: string, w: number): Feit => ({ soort, metriek, relatie: "waarde", periode, niveau: "account", naam: "account", waarde: w, basis });
      const fl = basisFeit(BASIS_LAAGSTE, laag.w);
      const fm = basisFeit(BASIS_MEDIAAN, med);
      const fh = basisFeit(BASIS_HOOGSTE, hoog.w);
      const afstand = relatief(focusPunt.w, med);
      const fa: Feit | null = afstand === null ? null : { soort: "percentage", metriek, relatie: "vs_gemiddelde", periode: focus, niveau: "account", naam: "account", waarde: afstand, basis: BASIS_MEDIAAN };
      feiten.push(fl, fm, fh, ...(fa ? [fa] : []));
      spreiding.push({ metriek, plaats, van: punten.length, laagsteMaand: laag.m, hoogsteMaand: hoog.m, sleutels: [feitSleutel(fl), feitSleutel(fm), feitSleutel(fh), fa ? feitSleutel(fa) : null] });
    }
  }
  return { feiten, spreiding };
}

export const BASIS_VERSPILD = "ads_search_terms_wasteful";

function verspildeTermFeiten(rijen: readonly Rij[], focus: string): Feit[] {
  const uit: Feit[] = [];
  for (const r of rijen) {
    const naam = s(r.search_term).toLowerCase();
    if (!naam) continue;
    const basis = { relatie: "waarde" as const, periode: focus, niveau: "zoekterm" as const, naam, campagne: s(r.campaign_name) || undefined, basis: BASIS_VERSPILD };
    uit.push({ ...basis, soort: "bedrag", metriek: "kosten", waarde: n(r.cost) });
    uit.push({ ...basis, soort: "aantal", metriek: "conversies", waarde: n(r.conversions) });
  }
  return uit;
}

export const BASIS_AG_3M = "gemiddelde per maand over 3 maanden (aggregate-adgroups)";
export const BASIS_AG_TREND = "tegen de 3 maanden ervoor (aggregate-adgroups)";
export const BASIS_BIEDSTRATEGIE = "biedstrategie (stand van vandaag)";
/** Pakket 1 (migratie 135): het dagbudget dat Google aanbeveelt (campaign_budget.recommended_budget_amount_micros). */
export const BASIS_AANBEVOLEN_BUDGET = "aanbevolen dagbudget van Google (een aanbeveling van Google, geen doel; stand van vandaag)";
export const BASIS_REEKS_LAAGSTE = "laagste van de 12 maanden ervoor";
export const BASIS_REEKS_HOOGSTE = "hoogste van de 12 maanden ervoor";
export const BASIS_REEKS_MEDIAAN = "mediaan van de 12 maanden ervoor";

/**
 * De advertentiegroepen zoals aggregate-adgroups.ts ze in de prompt van stap 1 zet: gemiddeld per
 * maand over de laatste 3 maanden en de 3 ervoor, de trend daartussen en de afstand tot het
 * campagnegemiddelde. Zelfde getallen, zelfde afronding (de tabel zet ze zo in de prompt).
 */
function advertentiegroepAggregatieFeiten(details: readonly AdGroupSummary[], focus: string): Feit[] {
  const laatste = `${maandPlus(focus, -2)}..${focus}`;
  const ervoor = `${maandPlus(focus, -5)}..${maandPlus(focus, -3)}`;
  const uit: Feit[] = [];
  for (const d of details) {
    const basis = { niveau: "advertentiegroep" as const, naam: d.ad_group_name, campagne: d.campaign_name || undefined };
    const voeg = (metriek: Metriek, soort: Feit["soort"], relatie: Relatie, periode: string, w: number | null, b: string) => {
      if (w !== null && Number.isFinite(w)) uit.push({ ...basis, soort, metriek, relatie, periode, waarde: w, basis: b });
    };
    voeg("conversies", "aantal", "waarde", laatste, d.avg_conversions_last_3m, BASIS_AG_3M);
    voeg("conversies", "aantal", "waarde", ervoor, d.avg_conversions_prev_3m, BASIS_AG_3M);
    voeg("cpa", "bedrag", "waarde", laatste, d.avg_cpa_last_3m, BASIS_AG_3M);
    voeg("cpa", "bedrag", "waarde", ervoor, d.avg_cpa_prev_3m, BASIS_AG_3M);
    voeg("roas", "ratio", "waarde", laatste, d.avg_roas_last_3m, BASIS_AG_3M);
    voeg("roas", "ratio", "waarde", ervoor, d.avg_roas_prev_3m, BASIS_AG_3M);
    voeg("kosten", "bedrag", "waarde", laatste, d.avg_cost_last_3m, BASIS_AG_3M);
    voeg("conversies", "percentage", "verschil", laatste, d.conversions_trend_pct, BASIS_AG_TREND);
    voeg("cpa", "percentage", "verschil", laatste, d.cpa_trend_pct, BASIS_AG_TREND);
    voeg("roas", "percentage", "verschil", laatste, d.roas_trend_pct, BASIS_AG_TREND);
    const campagneBasis = `campagne ${d.campaign_name}`;
    voeg("conversies", "percentage", "vs_gemiddelde", laatste, d.vs_campaign_avg_conversions_pct, campagneBasis);
    voeg("roas", "percentage", "vs_gemiddelde", laatste, d.vs_campaign_avg_roas_pct, campagneBasis);
    voeg("cpa", "percentage", "vs_gemiddelde", laatste, d.vs_campaign_avg_cpa_pct, campagneBasis);
  }
  return uit;
}

/** Doel en dagbudget per actieve campagne uit de biedstrategietabel (de stand van vandaag). */
function biedstrategieFeiten(campagnes: readonly CampagneStrategie[], focus: string): Feit[] {
  const uit: Feit[] = [];
  for (const c of campagnes) {
    if (!c.actief || !c.naam) continue;
    const basis = { niveau: "campagne" as const, naam: c.naam, relatie: "waarde" as const, periode: focus, basis: BASIS_BIEDSTRATEGIE };
    if (c.doel !== null && Number.isFinite(c.doel) && c.doel > 0) {
      const roas = c.strategie === "doel_roas" || c.strategie === "max_conversiewaarde";
      uit.push({ ...basis, soort: roas ? "ratio" : "bedrag", metriek: roas ? "roas" : "cpa", waarde: c.doel });
    }
    if (c.dagbudget !== null && Number.isFinite(c.dagbudget) && c.dagbudget > 0) uit.push({ ...basis, soort: "bedrag", metriek: "budget", waarde: c.dagbudget });
    // Pakket 1: het aanbevolen budget van Google, onder een eigen basis (nooit te verwarren met het eigen dagbudget).
    if (c.aanbevolenBudget != null && Number.isFinite(c.aanbevolenBudget) && c.aanbevolenBudget > 0) uit.push({ ...basis, basis: BASIS_AANBEVOLEN_BUDGET, soort: "bedrag", metriek: "budget", waarde: c.aanbevolenBudget });
  }
  return uit;
}

const REEKS_METRIEK: Record<ReeksMetriek, [Metriek, Feit["soort"]]> = { waarde: ["waarde", "bedrag"], waardePerConversie: ["aov", "bedrag"], roas: ["roas", "ratio"] };

/** De spreiding van de maandreeks: over de maanden VÓÓR de focusmaand (een ander venster dan P4). */
function maandreeksFeiten(reeks: Pick<MaandreeksAnalyse, "spreiding">, focus: string): Feit[] {
  const uit: Feit[] = [];
  for (const [m, s] of Object.entries(reeks.spreiding) as Array<[ReeksMetriek, MaandreeksAnalyse["spreiding"][ReeksMetriek]]>) {
    if (!s) continue;
    const [metriek, soort] = REEKS_METRIEK[m];
    const periode = `${maandPlus(focus, -s.maanden)}..${maandPlus(focus, -1)}`;
    const basis = { niveau: "account" as const, naam: "account", metriek, soort, relatie: "waarde" as const, periode };
    uit.push({ ...basis, waarde: s.laagste, basis: BASIS_REEKS_LAAGSTE }, { ...basis, waarde: s.mediaan, basis: BASIS_REEKS_MEDIAAN }, { ...basis, waarde: s.hoogste, basis: BASIS_REEKS_HOOGSTE });
  }
  return uit;
}

// ── Invarianten (review R14) ────────────────────────────────────────────────

const INVARIANT_METRIEKEN: Metriek[] = ["kosten", "conversies", "waarde", "klikken", "vertoningen"];

/**
 * Per maand: de som van de campagnes is het account, en de som van de campagnetypes plus de campagnes
 * zonder type ook. Getoetst op de FEITEN van het register (niet op de rijen): zo vangt hij ook een
 * filter, venster of dubbeltelling in de code van het blad, en een campagnetabel die op het plafond
 * van PostgREST stopte.
 */
export function controleerInvarianten(feiten: readonly Feit[], rijen: readonly SegmentRij[], focus: string): string[] {
  const kaal = (f: Feit) => f.relatie === "waarde" && !f.basis && !f.campagne && isMaand(f.periode) && f.periode <= focus && INVARIANT_METRIEKEN.includes(f.metriek);
  const som = (filter: (f: Feit) => boolean) => {
    const per = new Map<string, number>();
    for (const f of feiten) if (filter(f)) per.set(`${f.periode}|${f.metriek}`, (per.get(`${f.periode}|${f.metriek}`) ?? 0) + f.waarde);
    return per;
  };
  const account = som((f) => f.niveau === "account" && kaal(f));
  const campagnes = som((f) => f.niveau === "campagne" && kaal(f));
  const types = som((f) => f.niveau === "campagnetype" && kaal(f));
  // Campagnes zonder type staan bij geen enkel type: die tellen bij de types op.
  for (const r of rijen) {
    if (r.niveau !== "campagne" || r.type || !isMaand(r.periode) || r.periode > focus) continue;
    for (const m of INVARIANT_METRIEKEN) {
      const k = `${r.periode}|${m}`;
      types.set(k, (types.get(k) ?? 0) + (r as unknown as Record<string, number>)[m]);
    }
  }
  const uit: string[] = [];
  // Een maand zonder één campagnerij telt alleen mee als het de focusmaand of de maand ervoor is:
  // daar gaat de analyse over, en een campagnetabel die op het plafond stopte (oplopend op maand
  // gelezen) mist juist de laatste maanden. Oudere maanden zonder campagnes zijn een kortere historie.
  const maandenMetCampagnes = new Set([...campagnes.keys()].map((k) => k.split("|")[0]));
  const telt = (k: string) => { const p = k.split("|")[0]; return maandenMetCampagnes.has(p) || p === focus || p === maandPlus(focus, -1); };
  const vergelijk = (links: Map<string, number>, rechts: Map<string, number>, wat: string, tegen: string) => {
    for (const k of new Set([...links.keys(), ...rechts.keys()].filter(telt))) {
      const l = links.get(k) ?? 0;
      const r = rechts.get(k) ?? 0;
      if (Math.abs(l - r) <= 0.01 + Math.abs(r) * 1e-6) continue;
      const [periode, metriek] = k.split("|");
      uit.push(`${maandTekst(periode)}: ${metriek} van ${wat} ${rond(l)} tegen ${tegen} ${rond(r)}`);
    }
  };
  vergelijk(campagnes, account, "de campagnes", "het account");
  vergelijk(types, campagnes, "de campagnetypes (met de campagnes zonder type)", "de campagnes");
  return uit;
}

const rond = (w: number) => (Math.round(w * 100) / 100).toLocaleString("nl-NL");

// ── Ids ─────────────────────────────────────────────────────────────────────

const VOORVOEGSEL: Record<Niveau, string> = {
  account: "A", campagnetype: "T", campagne: "C", advertentiegroep: "AG", zoekterm: "Z", zoekwoordtype: "K",
  advertentie: "AD", apparaat: "S", netwerk: "N", doelgroep: "DG", land: "LD", regio: "RG", dag: "DAG", product: "PR",
  conversieactie: "CA", week: "WK", plaatsing: "PL", asset: "RA",
};
const NIVEAU_VOLGORDE: Niveau[] = ["account", "campagnetype", "campagne", "advertentiegroep", "zoekwoordtype", "zoekterm", "advertentie", "product", "apparaat", "netwerk", "doelgroep", "land", "regio", "dag", "conversieactie", "week", "plaatsing", "asset"];
const METRIEK_VOLGORDE: Metriek[] = ["kosten", "conversies", "waarde", "klikken", "vertoningen", "cpa", "roas", "aov", "cvr", "ctr", "cpc", "cpm", "is", "is_budget", "is_rang", "benutting", "budget", "telling"];
const RELATIE_VOLGORDE: Relatie[] = ["waarde", "mom", "yoy", "vs_gemiddelde", "aandeel", "verschil", "doel"];

/** Het voorvoegsel van een id ("C" voor "C17"); null als het geen feit-id is. */
export function voorvoegselVan(id: string): string | null {
  return /^([A-Z]+)\d+$/.exec(id)?.[1] ?? null;
}

function vergelijk(a: Feit, b: Feit, focus: string): number {
  const ord = <T,>(lijst: readonly T[], x: T) => { const i = lijst.indexOf(x); return i < 0 ? lijst.length : i; };
  // De feiten van de diagnoselaag achteraan: zo houden de feiten van het register hun id als er
  // diagnosebronnen (zoekwoordwaarden, vertoningsaandeel) bijkomen of wegvallen.
  const diag = (f: Feit) => (f.basis && DIAGNOSE_BASES.has(f.basis) ? 1 : 0);
  if (diag(a) !== diag(b)) return diag(a) - diag(b);
  // De focusmaand vooraan, daarna nieuw naar oud: de lage nummers zijn de feiten die ertoe doen.
  const periode = a.periode === b.periode ? 0 : a.periode === focus ? -1 : b.periode === focus ? 1 : b.periode.localeCompare(a.periode);
  return ord(NIVEAU_VOLGORDE, a.niveau) - ord(NIVEAU_VOLGORDE, b.niveau)
    || a.naam.localeCompare(b.naam)
    || (a.campagne ?? "").localeCompare(b.campagne ?? "")
    || periode
    || ord(METRIEK_VOLGORDE, a.metriek) - ord(METRIEK_VOLGORDE, b.metriek)
    || ord(RELATIE_VOLGORDE, a.relatie) - ord(RELATIE_VOLGORDE, b.relatie)
    || (a.basis ?? "").localeCompare(b.basis ?? "")
    || a.waarde - b.waarde;
}

// ── Ranglijsten ─────────────────────────────────────────────────────────────

const LIJSTEN: Array<{ niveau: Niveau; metriek: Metriek; zonderConversies?: boolean; titel: string }> = [
  { niveau: "campagne", metriek: "kosten", titel: "campagnes op kosten" },
  { niveau: "campagne", metriek: "conversies", titel: "campagnes op conversies" },
  { niveau: "campagne", metriek: "waarde", titel: "campagnes op conversiewaarde" },
  { niveau: "campagne", metriek: "cpa", titel: "campagnes op CPA (hoogste eerst)" },
  { niveau: "campagne", metriek: "roas", titel: "campagnes op ROAS" },
  { niveau: "zoekterm", metriek: "kosten", titel: "zoektermen op kosten (over alle campagnes)" },
  { niveau: "zoekterm", metriek: "kosten", zonderConversies: true, titel: "zoektermen zonder conversies op kosten (over alle campagnes)" },
  { niveau: "advertentiegroep", metriek: "kosten", titel: "advertentiegroepen op kosten" },
];

function bouwLijsten(rijen: readonly SegmentRij[], focus: string, afgekapt: Partial<Record<Niveau, Afkapping>>): Ranglijst[] {
  const uit: Ranglijst[] = [];
  for (const def of LIJSTEN) {
    // Uit een deel van de rijen is "de hoogste" niet te zeggen (GO4).
    if (afgekapt[def.niveau]) continue;
    // Een zoekterm in drie campagnes is één term: per naam opgeteld. Een advertentiegroep hoort bij
    // zijn campagne: twee groepen met dezelfde naam in twee campagnes zijn twee groepen.
    const perCampagne = def.niveau === "advertentiegroep";
    const per = new Map<string, { naam: string; campagne?: string; t: Totalen }>();
    for (const r of rijen) {
      if (r.niveau !== def.niveau || r.periode !== focus) continue;
      const sleutel = perCampagne ? `${r.campagne ?? ""}\u0001${r.naam}` : r.naam;
      const e = per.get(sleutel) ?? { naam: r.naam, ...(perCampagne && r.campagne ? { campagne: r.campagne } : {}), t: { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 } };
      const t = e.t;
      t.kosten += r.kosten; t.conversies += r.conversies; t.waarde += r.waarde; t.klikken += r.klikken; t.vertoningen += r.vertoningen;
      per.set(sleutel, e);
    }
    const leden: RanglijstLid[] = [];
    for (const { naam, campagne, t } of per.values()) {
      if (def.zonderConversies && t.conversies > 0) continue;
      const w = metriekenVanTotalen(t).find(([m]) => m === def.metriek)?.[2] ?? null;
      if (w === null || (def.metriek === "kosten" && w <= 0)) continue;
      leden.push({ naam, waarde: w, ...(campagne ? { campagne } : {}) });
    }
    if (leden.length < 2) continue;
    leden.sort((a, b) => b.waarde - a.waarde || a.naam.localeCompare(b.naam) || (a.campagne ?? "").localeCompare(b.campagne ?? ""));
    uit.push({ id: `L${uit.length + 1}`, titel: def.titel, niveau: def.niveau, metriek: def.metriek, periode: focus, zonderConversies: !!def.zonderConversies, leden });
  }
  return uit;
}

// ── Het blad ────────────────────────────────────────────────────────────────

export const MAANDNAMEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

/** "2026-11" wordt "november 2026": met jaartal, zodat de cijferpoort de maand niet verwart met die van vorig jaar. */
export function maandTekst(maand: string): string {
  if (!isMaand(maand)) return maand;
  return `${MAANDNAMEN[Number(maand.slice(5)) - 1]} ${maand.slice(0, 4)}`;
}

export function bouwFeitenblad(invoer: FeitenInvoer): FeitenBlad {
  const focus = invoer.focusMaand;
  const rijen = segmentRijenUit(invoer);
  // De klantfeiten (KF1..) in vaste volgorde. Een doel van de klant telt als doel als client_targets er voor die
  // metriek geen heeft (een ingesteld doel gaat voor); een marge gaat in de CPA-band (diagnose-feiten.ts).
  const klantfeiten = sorteerKlantfeiten(invoer.klantfeiten ?? []).map((f, i) => ({ ...f, bladId: `KF${i + 1}`, tekst: klantfeitTekst(f) }));
  const doelen: Record<string, number> = { ...(invoer.doelen ?? {}) };
  for (const f of klantfeiten) if (f.waarde.soort === "doel" && !((doelen[f.waarde.metriek] ?? 0) > 0)) doelen[f.waarde.metriek] = f.waarde.waarde;
  const marge = klantfeiten.find((f) => f.waarde.soort === "marge")?.waarde;
  const extra = extraAccountFeiten(rijen, focus, doelen);
  const opgeslagen = [
    ...extra.feiten,
    ...verspildeTermFeiten(invoer.verspildeTermen ?? [], focus),
    // Ronde 3: de weken van het account binnen de focusmaand, met hun aandeel en de piekweek (weekverdeling.ts).
    ...weekFeiten(invoer.weken ?? [], accountPerMaand(rijen).get(focus) ?? null, focus, invoer.conversieactieMaanden ?? []),
    // De weken per campagne en vorig jaar uit de dagcijfers (weekcampagnes.ts); de account-weken van dit jaar uit
    // ads_account_weekly gaan voor.
    ...weekCampagneFeiten(invoer.weekCampagnes ?? null, focus, new Set(weekenInMaand(invoer.weken ?? [], focus).map((w) => w.start))),
    ...advertentiegroepAggregatieFeiten(invoer.advertentiegroepAggregatie ?? [], focus),
    ...biedstrategieFeiten(invoer.biedstrategieen ?? [], focus),
    ...(invoer.maandreeks ? maandreeksFeiten(invoer.maandreeks, focus) : []),
    // Het bewijs van de diagnoselaag (blok B2): leads en orders, mix per type, geschikte vertoningen, meerkosten;
    // blok C-b: structuurvenster, doelgroepaandelen, overlap, orderwaarde, uitsluitingen.
    ...diagnoseFeitenUit({
      focusMaand: focus, zoekwoorden: invoer.zoekwoorden, impressieAandeel: invoer.impressieAandeel, rijen,
      doelgroepen: invoer.doelgroepen, zoektermen: invoer.zoektermen, uitsluitingen: invoer.uitsluitingen,
      conversieactieMaanden: invoer.conversieactieMaanden, productLabels: invoer.productLabels, productLabelsAfgekapt: invoer.productLabelsAfgekapt,
      margeKlant: marge?.soort === "marge" ? marge.fractie : null,
      catalogus: invoer.catalogus, advertentieStatus: invoer.advertentieStatus, pmaxAssetStatus: invoer.pmaxAssetStatus,
      zoekwoordInventaris: invoer.zoekwoordInventaris, doelgroeplijsten: invoer.doelgroeplijsten, pmaxZoektermen: invoer.pmaxZoektermen, merkTermen: invoer.merkTermen, eigenMerk: invoer.eigenMerk, autoApply: invoer.autoApply,
      // Jury maandrun 18 december 2026: de aankopen uit de categorieën, en de ROAS per campagne per week.
      conversieactieCategorieen: invoer.conversieactieCategorieen ?? null, weekCampagnes: invoer.weekCampagnes ?? null,
      actieveCampagnes: invoer.biedstrategieen && invoer.biedstrategieen.length > 0 ? new Set(invoer.biedstrategieen.filter((c) => c.actief).map((c) => c.naam)) : null,
    }),
  ];
  const register = bouwFeitenregister({
    focusMaand: focus,
    rijen,
    impressieAandeel: impressieAandeelUit(invoer.impressieAandeel ?? []),
    opgeslagen,
  });
  // Een venster dat alleen in een opgeslagen feit voorkomt (de 3 maanden vóór de laatste 3, de 12
  // maanden vóór de focusmaand), is ook een periode waarover een getal mag gaan.
  for (const f of opgeslagen) if (!isMaand(f.periode)) register.vrijePeriodes.add(f.periode);
  // Een bron zonder conversiewaarde geeft geen waardefeiten (anders was "ROAS 0" per zoekterm een feit). Een plaatsing
  // zonder kosten van Google (PMax) geeft alleen vertoningen (anders was "kosten 0" een feit).
  const alleenVertoningen = plaatsingenAlleenVertoningen(invoer.plaatsingen ?? []);
  const zonderWaarde = (f: Feit) => (ZONDER_WAARDE.has(f.niveau) && (f.metriek === "waarde" || f.metriek === "roas" || f.metriek === "aov"))
    || (f.niveau === "plaatsing" && alleenVertoningenIn(alleenVertoningen, f.naam, f.periode) && f.metriek !== "vertoningen");
  if (register.feiten.some(zonderWaarde)) {
    register.feiten = register.feiten.filter((f) => !zonderWaarde(f));
    for (const soort of Object.keys(register.index) as Array<keyof Feitenregister["index"]>) {
      const lijst = register.index[soort].feiten.filter((f) => !zonderWaarde(f));
      register.index[soort] = { abs: Float64Array.from(lijst.map((f) => Math.abs(f.waarde))), feiten: lijst };
    }
  }

  register.aliassen = productAliassen(register.entiteiten);

  const gesorteerd = [...register.feiten].sort((a, b) => vergelijk(a, b, focus));
  const tellers = new Map<string, number>();
  const feiten: BladFeit[] = [];
  const perId = new Map<string, BladFeit>();
  const perSleutel = new Map<string, BladFeit>();
  for (const f of gesorteerd) {
    const vv = VOORVOEGSEL[f.niveau];
    const nr = (tellers.get(vv) ?? 0) + 1;
    tellers.set(vv, nr);
    // Het id op hetzelfde object als in het register: wat de cijferpoort vindt, heeft meteen zijn id.
    const bf = f as BladFeit;
    bf.id = `${vv}${nr}`;
    feiten.push(bf);
    perId.set(bf.id, bf);
    if (!perSleutel.has(feitSleutel(f))) perSleutel.set(feitSleutel(f), bf);
  }

  const afgekapt = invoer.afgekapt ?? {};
  for (const f of feiten) if (afgekapt[f.niveau]) f.status = "afgekapt";

  const vorige = maandPlus(focus, -1);
  const jaar = maandPlus(focus, -12);
  const venster12 = `${maandPlus(focus, -11)}..${focus}`;
  const periodes: Periodefeit[] = [
    { id: "P1", tekst: maandTekst(focus) },
    { id: "P2", tekst: maandTekst(vorige) },
    { id: "P3", tekst: maandTekst(jaar) },
    { id: "P4", tekst: `de twaalf maanden ${maandTekst(maandPlus(focus, -11))} t/m ${maandTekst(focus)}` },
  ];

  // De plaats van de focusmaand in de spreiding, met de maanden van de laagste en de hoogste waarde,
  // als P-token: het argument tegen "acute breuk" (november op plaats 5 van 12) is zo te noemen.
  const spreiding: SpreidingOverzicht[] = [];
  for (const sp of extra.spreiding) {
    const [l, m, h, a] = sp.sleutels.map((k) => (k ? perSleutel.get(k)?.id ?? null : null));
    if (!l || !m || !h) continue;
    const plaatsId = `P${periodes.length + 1}`;
    periodes.push({
      id: plaatsId,
      tekst: `plaats ${sp.plaats} van ${sp.van} (1 = de laagste) voor de ${METRIEK_LABEL[sp.metriek]} in ${maandTekst(focus)}; de laagste maand was ${maandTekst(sp.laagsteMaand)}, de hoogste ${maandTekst(sp.hoogsteMaand)}`,
    });
    spreiding.push({ metriek: sp.metriek, plaats: sp.plaats, van: sp.van, laagsteId: l, mediaanId: m, hoogsteId: h, afstandId: a, laagsteMaand: sp.laagsteMaand, hoogsteMaand: sp.hoogsteMaand, plaatsId });
  }

  const inconsistenties = controleerInvarianten(register.feiten, rijen, focus);
  const bronnen: Bronfeit[] = [];
  for (const [niveau, k] of Object.entries(afgekapt) as Array<[Niveau, Afkapping]>) {
    bronnen.push({
      id: `B${bronnen.length + 1}`, bron: k.bron, niveau, status: "afgekapt",
      tekst: `${k.bron}: afgekapt, ${k.geladen} rijen geladen${k.limiet !== null ? ` (limiet ${k.limiet})` : ""}. De getallen per ${niveau} zijn onvolledig; tel ze niet op en noem geen hoogste of laagste.`,
    });
  }
  for (const i of inconsistenties) bronnen.push({ id: `B${bronnen.length + 1}`, bron: "invariant", niveau: null, status: "inconsistent", tekst: `inconsistent: ${i}` });
  // De datum per bron van de wekelijkse laag en de afgesloten maanden (lib/sync/wekelijkse-laag.ts). null: de route
  // kon de stand niet lezen; dan één B-feit dat zegt dat de datum onbekend is, nooit stil weglaten.
  if (invoer.bronStanden === null) {
    bronnen.push({ id: `B${bronnen.length + 1}`, bron: "wekelijkse laag", niveau: null, status: "stand", standVan: null, tekst: "stand van de wekelijks ververste bronnen (uitsluitingen, advertenties, afbeeldingen, conversieacties, afgesloten maanden) onbekend: noem hun stand niet als die van vandaag" });
  } else {
    for (const b of invoer.bronStanden ?? []) bronnen.push({ id: `B${bronnen.length + 1}`, bron: b.dataset, niveau: null, status: "stand", standVan: b.standVan, tekst: bronStandTekst(b) });
  }

  return {
    focusMaand: focus,
    vorigeMaand: vorige,
    jaarEerder: jaar,
    venster12,
    valuta: invoer.valuta,
    feiten,
    perId,
    register,
    lijsten: bouwLijsten(rijen, focus, afgekapt),
    periodes,
    spreiding,
    bronnen,
    inconsistenties,
    afgekapt,
    ingevuld: new Map(),
    klantfeiten,
    campagneTypes: new Map(rijen.filter((r) => r.niveau === "campagne" && r.type).map((r) => [r.naam, r.type as string] as const)),
  };
}

// ── Aliassen ────────────────────────────────────────────────────────────────

/** Hoe lang een korte productnaam minstens is (tekens) om als alias te tellen; met een spatie erin (twee woorden). */
export const MIN_ALIAS_TEKENS = 10;

/**
 * De korte naam van een product als alias (jury maandrun 18 december 2026, verbeterpunt 8): de tekst vóór de eerste komma
 * van de titel ("Zeta Lounge Sectional" voor "Zeta Lounge Sectional, 1 / Corner Sectional: Recliner, ..."). Een model
 * schrijft het product zo; zonder alias was het een getal zonder entiteit, getoetst als accountgetal, en viel een zin met de
 * juiste kosten en klikken van dat product weg. Alleen als de korte naam bij precies één product hoort, minstens
 * MIN_ALIAS_TEKENS lang is, twee woorden heeft en geen eigen entiteit is: anders weet de code niet welk product bedoeld is.
 * Schaal: één doorgang over de entiteiten (lineair in het aantal producten).
 */
export function productAliassen(entiteiten: ReadonlyMap<string, Niveau>): Map<string, string> {
  const bestaand = new Set([...entiteiten.keys()].map((n) => n.toLowerCase()));
  const per = new Map<string, string[]>();
  for (const [naam, niveau] of entiteiten) {
    if (niveau !== "product") continue;
    const kort = naam.split(",")[0].trim();
    if (kort === naam.trim() || kort.length < MIN_ALIAS_TEKENS || !/\s/.test(kort)) continue;
    const k = kort.toLowerCase();
    per.set(k, [...(per.get(k) ?? []), naam]);
  }
  const uit = new Map<string, string>();
  for (const [k, namen] of per) if (namen.length === 1 && !bestaand.has(k)) uit.set(k, namen[0]);
  return uit;
}

// ── Opzoeken ────────────────────────────────────────────────────────────────

export interface FeitVraag {
  niveau: Niveau;
  naam: string;
  campagne?: string | null;
  metriek: Metriek;
  relatie: Relatie;
  periode: string;
  basis?: string;
}

/** De feiten die precies bij een label passen. `campagne` undefined: elke; null: alleen zonder campagne. */
export function zoekFeiten(blad: FeitenBlad, vraag: FeitVraag): BladFeit[] {
  const naam = vraag.naam.toLowerCase();
  return blad.feiten.filter((f) =>
    f.niveau === vraag.niveau && f.naam.toLowerCase() === naam && f.metriek === vraag.metriek && f.relatie === vraag.relatie
    && f.periode === vraag.periode
    && (vraag.campagne === undefined || (vraag.campagne === null ? !f.campagne : f.campagne === vraag.campagne))
    && (vraag.basis === undefined || f.basis === vraag.basis));
}

/** De plaats van een naam in een ranglijst (1 = de hoogste), of null. */
export function plaatsIn(lijst: Ranglijst, naam: string): number | null {
  const i = lijst.leden.findIndex((l) => l.naam.toLowerCase() === naam.toLowerCase());
  return i < 0 ? null : i + 1;
}
