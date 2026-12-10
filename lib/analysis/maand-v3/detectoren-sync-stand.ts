// De DETECTOREN op de standen van pakket 1 van het sync-advies (10 december 2026; lib/sync/pakket1.ts, migratie 135).
// Wat tot nu toe "onbekend" of een vaste vraag was, is nu GEMETEN als de sync het heeft; zonder de standen (migratie
// 135 niet gedraaid, of een terugtest) zegt elke functie hier niets en blijft de oude tekst staan.
//
//   meting (A-01)        auto-tagging uit, conversiemeting uit, een primaire actie waarvan de tag al lang niets stuurt,
//                        en de biedstatus "verkeerd ingesteld" van Google (MISCONFIGURED_*): elk een gemeten reden voor
//                        rood. De trackingstatus uit de interface ("verkeerd ingesteld") geeft de API nog steeds niet;
//                        die vraag blijft (vraagVerkeerdIngesteld), maar de status van het slim bieden IS een meting.
//   bieden (A-06)        welke campagnes volgens Google in de leerfase zitten of beperkt zijn, met de reden.
//   beleid (S-03)        afgekeurde of beperkte advertenties, afgekeurde PMax-assets en zoekwoorden, zoekwoorden die
//                        Google zelden toont; een lage kwaliteitsscore is een bijzaak (C14).
//   remarketing (C3)     doelgroeplijsten onder de minimale grootte van Google Ads (gemeten, niet afgeleid uit het
//                        kostenaandeel).
//   productdata (C5)     de catalogus: producten die Google niet of beperkt toont, fouten in de feed, custom labels over
//                        de hele catalogus.
//
// Getallen alleen als verwijzing naar het blad ({A12}): de feiten staan in diagnose-feiten.ts (syncStandFeiten).
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__sync_stand_test.ts.

import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import { opsomming } from "@/lib/util/tekst";
import {
  BASIS_ADV_AFGEKEURD, BASIS_ADV_BEPERKT, BASIS_ADV_ZWAK, BASIS_ASSET_AFGEKEURD, BASIS_CAT_BEPERKT, BASIS_CAT_LABEL, BASIS_CAT_MET_FOUT,
  BASIS_CAT_NIET_GESCHIKT, BASIS_CAT_PRODUCTEN, BASIS_CAT_ZONDER_VERTONINGEN, BASIS_LIJST_TE_KLEIN, BASIS_ZW_ACTIEF, BASIS_ZW_AFGEKEURD,
  BASIS_ZW_LAGE_QS, BASIS_ZW_ZELDEN, BASIS_LIJST_TE_KLEIN_GETARGET, BASIS_ZW_QS_CTR, BASIS_ZW_QS_ADV, BASIS_ZW_QS_LP, lijstTeKlein,
} from "./diagnose-feiten";
import type { Conversieactie } from "./detectoren-blok-c-data";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import type { BladFeit, FeitenBlad } from "./feitenblad";

type Concept = Omit<Diagnose, "id">;
type Rij = Record<string, unknown>;

const v = (f: BladFeit | null | undefined) => (f ? `{${f.id}}` : "");
const q = (naam: string) => `"${naam}"`;
const feitOp = (blad: FeitenBlad, basis: string): BladFeit | null => blad.feiten.find((f) => f.niveau === "account" && f.basis === basis) ?? null;
const ids = (...f: Array<BladFeit | null | undefined>): string[] => f.filter((x): x is BladFeit => !!x).map((x) => x.id);
const geenGevolgen = (): Concept["gevolgen"] => ({ verboden: [], verplicht: [], vragen: [], kandidaatActies: [] });

// ── De biedstatus van Google ────────────────────────────────────────────────

/** campaign.bidding_strategy_system_status in woorden (v23 BiddingStrategySystemStatus). Onbekend: de code zelf. */
export function biedStatusTekst(code: string | null | undefined): string | null {
  const c = String(code ?? "").toUpperCase();
  if (!c || c === "ENABLED" || c === "UNKNOWN" || c === "UNSPECIFIED") return null;
  const LEER: Record<string, string> = {
    LEARNING_NEW: "leert (nieuwe strategie)", LEARNING_SETTING_CHANGE: "leert (na een wijziging van de instelling)",
    LEARNING_BUDGET_CHANGE: "leert (na een budgetwijziging)", LEARNING_COMPOSITION_CHANGE: "leert (na een wijziging van de campagnes in de strategie)",
    LEARNING_CONVERSION_TYPE_CHANGE: "leert (na een wijziging van de conversieacties)", LEARNING_CONVERSION_SETTING_CHANGE: "leert (na een wijziging van de conversie-instellingen)",
    LIMITED_BY_CPC_BID_CEILING: "beperkt door een bodplafond", LIMITED_BY_CPC_BID_FLOOR: "beperkt door een minimumbod", LIMITED_BY_DATA: "beperkt door te weinig conversiedata",
    LIMITED_BY_BUDGET: "beperkt door het budget", LIMITED_BY_LOW_PRIORITY_SPEND: "beperkt (lage prioriteit)", LIMITED_BY_LOW_QUALITY: "beperkt door lage kwaliteit",
    LIMITED_BY_INVENTORY: "beperkt door het aanbod", LIMITED_INVENTORY: "beperkt door het aanbod", LIMITED_BY_POLICY: "beperkt door het beleid van Google",
    MISCONFIGURED_ZERO_ELIGIBILITY: "verkeerd ingesteld: geen enkele campagne kan meedoen", MISCONFIGURED_CONVERSION_TYPES: "verkeerd ingesteld: de conversieacties passen niet bij de strategie",
    MISCONFIGURED_CONVERSION_SETTINGS: "verkeerd ingesteld: de conversie-instellingen kloppen niet", MISCONFIGURED_SHARED_BUDGET: "verkeerd ingesteld: het gedeelde budget",
    MISCONFIGURED_STRATEGY_TYPE: "verkeerd ingesteld: het type strategie",
    MULTIPLE_LEARNING: "leert (meerdere redenen)", MULTIPLE_LIMITED: "beperkt (meerdere redenen)", MULTIPLE_MISCONFIGURED: "verkeerd ingesteld (meerdere redenen)",
  };
  return LEER[c] ?? c.toLowerCase().replace(/_/g, " ");
}

const isLeer = (c: string | null | undefined) => /^(LEARNING_|MULTIPLE_LEARNING)/.test(String(c ?? "").toUpperCase());
const isBeperkt = (c: string | null | undefined) => /^(LIMITED_|MULTIPLE_LIMITED)/.test(String(c ?? "").toUpperCase());
const isVerkeerd = (c: string | null | undefined) => /^(MISCONFIGURED_|MULTIPLE_MISCONFIGURED)/.test(String(c ?? "").toUpperCase());
/**
 * De verkeerde instellingen die over de METING gaan: alleen MISCONFIGURED_CONVERSION_TYPES en _SETTINGS. Niet
 * MULTIPLE_MISCONFIGURED ("multiple MISCONFIGURED_* system statuses"): dat kan ook SHARED_BUDGET, STRATEGY_TYPE of
 * ZERO_ELIGIBILITY zijn, en maakt de meting dus niet rood; de biedendiagnose noemt hem (isVerkeerd, biedStatusDeel).
 * Review pakket 1, punt 6. https://developers.google.com/google-ads/api/reference/rpc/v23/BiddingStrategySystemStatusEnum.BiddingStrategySystemStatus
 */
const isMeetfout = (c: string | null | undefined) => /^MISCONFIGURED_CONVERSION_/.test(String(c ?? "").toUpperCase());

/** Het deel van de biedendiagnose (A-06) dat Google zelf meldt: leerfase en beperking per actieve campagne. Leeg: niets gemeten. */
export function biedStatusDeel(strategieen: readonly CampagneStrategie[] | null | undefined): { tekst: string; campagnes: string[] } {
  const actief = (strategieen ?? []).filter((c) => c.actief && c.biedSysteemStatus);
  const leer = actief.filter((c) => isLeer(c.biedSysteemStatus));
  const beperkt = actief.filter((c) => isBeperkt(c.biedSysteemStatus));
  const verkeerd = actief.filter((c) => isVerkeerd(c.biedSysteemStatus));
  const lijst = (xs: readonly CampagneStrategie[]) => xs.slice(0, 6).map((c) => `${q(c.naam)} ${biedStatusTekst(c.biedSysteemStatus)}`).join(", ");
  const delen = [
    leer.length > 0 ? `Google meldt voor het slim bieden (gemeten): ${lijst(leer)}; beoordeel die campagnes niet op hun eerste dagen` : "",
    beperkt.length > 0 ? `beperkt volgens Google: ${lijst(beperkt)}` : "",
    verkeerd.length > 0 ? `verkeerd ingesteld volgens Google: ${lijst(verkeerd)}` : "",
  ].filter(Boolean);
  return { tekst: delen.join("; "), campagnes: [...leer, ...beperkt, ...verkeerd].map((c) => c.naam) };
}

// ── De meting (A-01): de meetinstellingen en het laatste signaal ────────────

export interface MeetSignalen {
  /** Gemeten redenen voor een rode meting. */
  rood: string[];
  /** Gemeten, maar geen reden voor rood (een MCC die meet, gespreksrapportage). */
  info: string[];
  vragen: string[];
}

const DAG_MS = 86_400_000;
/** "YYYY-MM-DD HH:MM:SS" (accounttijd) als ms; de dag is wat telt. */
const opDag = (t: string): number => Date.parse(`${t.slice(0, 10)}T00:00:00Z`);

/**
 * De gemeten meetsignalen (zie de kop). Geen enkele bron: alles leeg (dan zegt de meetdiagnose wat zij zonder pakket 1
 * zei). `instellingen` is de rij uit ads_account_instellingen. Puur.
 */
export function meetSignalen(inp: {
  instellingen: Rij | null | undefined;
  acties: readonly Conversieactie[] | null | undefined;
  strategieen: readonly CampagneStrategie[] | null | undefined;
  vandaag: string;
}): MeetSignalen {
  const rood: string[] = [], info: string[] = [], vragen: string[] = [];
  const i = inp.instellingen;
  if (i) {
    if (i.auto_tagging_enabled === false) {
      rood.push("automatische tagging staat uit (gemeten): zonder klik-id missen een GA4-import en een offline import de koppeling met de klik");
      vragen.push("Automatische tagging staat uit in Google Ads: is dat bewust, en hoe komen de klikken dan bij GA4 of het CRM terecht?");
    }
    const status = String(i.conversion_tracking_status ?? "").toUpperCase();
    if (status === "NOT_CONVERSION_TRACKED") rood.push("het account meet geen conversies (de conversiemeting staat uit, gemeten)");
    else if (status === "CONVERSION_TRACKING_MANAGED_BY_ANOTHER_MANAGER" || status === "CONVERSION_TRACKING_MANAGED_BY_THIS_MANAGER" || i.conversion_tracking_via_manager === true) {
      info.push("de conversies worden in een manageraccount (MCC) gemeten, niet in dit account");
    }
    const telefoon = (inp.acties ?? []).some((a) => a.actief && a.soort === "telefoon");
    if (telefoon && i.call_reporting_enabled === false) {
      info.push("er is een telefoonactie, maar de gespreksrapportage van het account staat uit");
      vragen.push("Er is een conversieactie voor telefoongesprekken, maar de gespreksrapportage staat uit: worden de gesprekken op een andere manier gemeten?");
    }
  }
  const nu = opDag(inp.vandaag);
  const stil = (inp.acties ?? []).filter((a) => a.actief && a.primair && a.inConversies !== false && a.laatsteVerzoekOp
    && Number.isFinite(nu) && Number.isFinite(opDag(a.laatsteVerzoekOp)) && (nu - opDag(a.laatsteVerzoekOp)) / DAG_MS > DREMPELS.conversieactieStilDagen);
  if (stil.length > 0) {
    rood.push(`de tag van ${opsomming(stil.slice(0, 4).map((a) => q(a.naam)))} stuurde al meer dan dertig dagen niets (gemeten, het laatste signaal van Google Ads)`);
  }
  const meetfout = (inp.strategieen ?? []).filter((c) => c.actief && isMeetfout(c.biedSysteemStatus));
  if (meetfout.length > 0) {
    rood.push(`Google meldt bij het slim bieden van ${opsomming(meetfout.slice(0, 4).map((c) => q(c.naam)))}: ${biedStatusTekst(meetfout[0].biedSysteemStatus)} (gemeten)`);
  }
  return { rood, info, vragen };
}

// ── Beleid en zichtbaarheid (S-03) ──────────────────────────────────────────

export const BELEID_OBJECT = "Advertenties en zoekwoorden (beleid)";

/**
 * S-03 (pakket 1). Afkeuringen zijn het eerste wat je naloopt bij een volumedaling: een afgekeurde advertentie, asset of
 * zoekwoord draait niet. Oranje bij een afkeuring in de actieve campagnes, met een actie in de laag hygiëne; anders
 * groen. Zelden getoonde zoekwoorden, een zwakke advertentiesterkte en een lage kwaliteitsscore staan erbij als
 * observatie, nooit als hoofddiagnose (C14, verbod geen_bijzaak_als_hoofddiagnose). Null als geen enkele bron gemeten
 * is (migratie 135 niet gedraaid): dan was er vóór pakket 1 ook geen diagnose.
 */
export function diagnoseBeleid(blad: FeitenBlad, opts: { wanneer: string }): Concept | null {
  const f = {
    advAf: feitOp(blad, BASIS_ADV_AFGEKEURD), advBep: feitOp(blad, BASIS_ADV_BEPERKT), advZwak: feitOp(blad, BASIS_ADV_ZWAK),
    assetAf: feitOp(blad, BASIS_ASSET_AFGEKEURD), zw: feitOp(blad, BASIS_ZW_ACTIEF), zwAf: feitOp(blad, BASIS_ZW_AFGEKEURD),
    zwZelden: feitOp(blad, BASIS_ZW_ZELDEN), zwQs: feitOp(blad, BASIS_ZW_LAGE_QS),
    qsCtr: feitOp(blad, BASIS_ZW_QS_CTR), qsAdv: feitOp(blad, BASIS_ZW_QS_ADV), qsLp: feitOp(blad, BASIS_ZW_QS_LP),
  };
  if (!f.advAf && !f.assetAf && !f.zw) return null;
  const pos = (x: BladFeit | null) => !!x && x.waarde > 0;
  const afkeuringen = [
    pos(f.advAf) ? `afgekeurde advertenties ${v(f.advAf)}` : "",
    pos(f.assetAf) ? `afgekeurde assets van Performance Max ${v(f.assetAf)}` : "",
    pos(f.zwAf) ? `afgekeurde zoekwoorden ${v(f.zwAf)}` : "",
  ].filter(Boolean);
  const bijzaken = [
    pos(f.advBep) ? `advertenties die Google beperkt toont ${v(f.advBep)}` : "",
    pos(f.zwZelden) ? `zoekwoorden die Google zelden toont wegens weinig zoekvolume ${v(f.zwZelden)}${f.zw ? ` van ${v(f.zw)} actieve` : ""}` : "",
    pos(f.advZwak) ? `advertenties met advertentiesterkte slecht ${v(f.advZwak)}` : "",
    pos(f.zwQs) ? `zoekwoorden met een lage kwaliteitsscore ${v(f.zwQs)}${qsOnderdelen(f)} (een bijzaak: eerst meting, feed en structuur)` : "",
  ].filter(Boolean);
  const bewijs = ids(f.advAf, f.assetAf, f.zwAf, f.advBep, f.zwZelden, f.zw, f.advZwak, f.zwQs, ...(pos(f.zwQs) ? [f.qsCtr, f.qsAdv, f.qsLp].filter(pos) : []));
  const gemeten = [f.advAf ? "advertenties" : "", f.assetAf ? "PMax-assets" : "", f.zw ? "zoekwoorden" : ""].filter(Boolean);
  if (afkeuringen.length === 0) {
    return {
      regel: "S-03", detector: "beleid", uitkomst: "groen", label: "geen afkeuringen in de actieve campagnes",
      toelichting: `Gemeten (stand van de laatste sync): ${opsomming(gemeten)} zonder afkeuring.${bijzaken.length > 0 ? ` Wel: ${bijzaken.join("; ")}.` : ""}`,
      bewijs, zekerheid: "middel", gevolgen: { ...geenGevolgen(), verboden: ["geen_bijzaak_als_hoofddiagnose"] },
    };
  }
  const kandidaat: KandidaatActie = {
    object: BELEID_OBJECT,
    ingreep: "De afkeuringen in Google Ads nalopen (Beleidsmanager): de afgekeurde advertenties, assets en zoekwoorden aanpassen of bezwaar maken",
    waarom: "Wat Google afkeurt, draait niet: het mist verkeer zonder dat de cijfers zeggen waarom",
    verwachtEffect: "De afgekeurde onderdelen draaien weer; geen bedrag te noemen",
    risico: "Laag: een aangepaste advertentie gaat opnieuw door de beoordeling",
    wanneer: opts.wanneer,
    laag: "hygiene",
    waaromNuZo: "Uit de sync: Google meldt de afkeuring; de reden per onderdeel staat in Google Ads",
    conflicten: [],
    bijSucces: "Alle advertenties, assets en zoekwoorden in de actieve campagnes doen weer mee",
    bijMislukking: "De oude versie blijft afgekeurd; geen schade buiten de tijd",
    bewijs,
  };
  return {
    regel: "S-03", detector: "beleid", uitkomst: "oranje", label: "afkeuringen in de actieve campagnes: eerst herstellen",
    toelichting: `Gemeten (stand van de laatste sync): ${afkeuringen.join("; ")}.${bijzaken.length > 0 ? ` Daarnaast: ${bijzaken.join("; ")}.` : ""}`,
    bewijs, zekerheid: "hoog",
    gevolgen: { ...geenGevolgen(), verboden: ["geen_bijzaak_als_hoofddiagnose"], kandidaatActies: [kandidaat] },
  };
}

/** Waar de lage kwaliteitsscores aan liggen (de onderdelen onder het gemiddelde, gemeten); leeg zonder onderdelen. */
function qsOnderdelen(f: { qsCtr: BladFeit | null; qsAdv: BladFeit | null; qsLp: BladFeit | null }): string {
  const delen = [
    f.qsCtr && f.qsCtr.waarde > 0 ? `verwachte CTR onder het gemiddelde ${v(f.qsCtr)}` : "",
    f.qsAdv && f.qsAdv.waarde > 0 ? `advertentierelevantie onder het gemiddelde ${v(f.qsAdv)}` : "",
    f.qsLp && f.qsLp.waarde > 0 ? `ervaring op de bestemmingspagina onder het gemiddelde ${v(f.qsLp)}` : "",
  ].filter(Boolean);
  return delen.length > 0 ? `, daarvan ${delen.join(", ")}` : "";
}

// ── Remarketing (C3): lijsten onder de minimale grootte ─────────────────────

/**
 * De open remarketinglijsten onder de minimale grootte, met hun naam; null zonder gemeten lijsten. "Ze leveren niet"
 * alleen over de lijsten die verkeer hadden in een campagne (getarget, markeerGetargeteLijsten): een lijst die nergens
 * getarget wordt, levert ook niet, maar dat is geen probleem van een campagne (review pakket 1, punt 9). Zonder de
 * lijst-id in de doelgroeprijen (vóór 135) alleen de telling in het account, zonder die bewering.
 */
export function kleineLijsten(blad: FeitenBlad, lijsten: readonly Rij[] | null | undefined): { tekst: string; bewijs: string[]; namen: string[] } | null {
  const feit = feitOp(blad, BASIS_LIJST_TE_KLEIN);
  if (!feit || !lijsten) return null;
  const getargetFeit = feitOp(blad, BASIS_LIJST_TE_KLEIN_GETARGET);
  const naam = (r: Rij) => String(r.name ?? "").trim();
  if (feit.waarde <= 0) return { tekst: "Geen open remarketinglijst onder de minimale grootte van Google Ads (gemeten).", bewijs: [feit.id], namen: [] };
  const getarget = lijsten.filter((r) => r.getarget === true && lijstTeKlein(r)).map(naam).filter(Boolean);
  const overig = lijsten.filter((r) => r.getarget !== true && lijstTeKlein(r)).map(naam).filter(Boolean);
  const delen = [
    getargetFeit && getargetFeit.waarde > 0
      ? `Remarketinglijsten die in de laatste drie maanden verkeer hadden in een campagne, zitten nu onder de minimale grootte van Google Ads (gemeten, ze leveren niet meer): ${v(getargetFeit)}${getarget.length > 0 ? `, onder meer ${getarget.slice(0, 5).map(q).join(", ")}` : ""}.`
      : "",
    `Open remarketinglijsten in het account onder de minimale grootte (gemeten): ${v(feit)}${overig.length > 0 && !(getargetFeit && getargetFeit.waarde > 0) ? `, onder meer ${overig.slice(0, 5).map(q).join(", ")}` : ""}; ${getargetFeit ? "of de andere ergens getarget worden zonder verkeer, is niet gemeten" : "of ze getarget worden, is niet gemeten"}.`,
  ].filter(Boolean);
  return { tekst: delen.join(" "), bewijs: ids(getargetFeit, feit), namen: getarget.length > 0 ? getarget : overig };
}

// ── Productdata (C5): de catalogus ──────────────────────────────────────────

export interface CatalogusDeel {
  tekst: string;
  bewijs: string[];
  /** Producten die Google niet toont of met een fout in de feed: een actie in de laag feed. */
  problemen: boolean;
  /** De custom labels over de hele catalogus (gemeten), voor de feedvraag. */
  labels: BladFeit | null;
}

/** Wat de catalogus (ads_shopping_products) zegt; null als hij niet gemeten is. */
export function catalogusDeel(blad: FeitenBlad): CatalogusDeel | null {
  const totaal = feitOp(blad, BASIS_CAT_PRODUCTEN);
  if (!totaal) return null;
  const niet = feitOp(blad, BASIS_CAT_NIET_GESCHIKT), bep = feitOp(blad, BASIS_CAT_BEPERKT), fout = feitOp(blad, BASIS_CAT_MET_FOUT);
  const labels = feitOp(blad, BASIS_CAT_LABEL), zonder = feitOp(blad, BASIS_CAT_ZONDER_VERTONINGEN);
  const pos = (x: BladFeit | null) => !!x && x.waarde > 0;
  const delen = [
    `De catalogus in Google Ads telt ${v(totaal)} producten (gemeten)`,
    pos(niet) ? `${v(niet)} toont Google niet` : "",
    pos(bep) ? `${v(bep)} beperkt` : "",
    pos(fout) ? `${v(fout)} met een fout in de feed` : "",
    labels ? `${v(labels)} van de producten heeft een custom label` : "",
    pos(zonder) ? `${v(zonder)} zonder vertoningen in de laatste dertig dagen` : "",
  ].filter(Boolean);
  return { tekst: `${delen.join("; ")}.`, bewijs: ids(totaal, niet, bep, fout, labels, zonder), problemen: pos(niet) || pos(fout), labels };
}

export const CATALOGUS_OBJECT = "Productfeed (fouten en afkeuringen)";

/** De actie bij producten die Google niet toont of met een feedfout (laag feed). */
export function catalogusActie(deel: CatalogusDeel, wanneer: string): KandidaatActie {
  return {
    object: CATALOGUS_OBJECT,
    ingreep: "De producten die Google niet toont en de fouten in de feed nalopen in Merchant Center (Diagnose) en herstellen",
    waarom: "Een product dat Google niet toont, doet in Shopping en Performance Max niet mee",
    verwachtEffect: "Meer producten die kunnen worden getoond; geen bedrag te noemen",
    risico: "Laag: een feedwijziging gaat opnieuw door de beoordeling van Merchant Center",
    wanneer,
    laag: "feed",
    waaromNuZo: "Uit de sync: Google Ads meldt de status en de issues per product; de oorzaak per product staat in Merchant Center",
    conflicten: [],
    bijSucces: "Een feed zonder afgekeurde producten",
    bijMislukking: "De producten blijven afgekeurd; geen schade buiten de tijd",
    bewijs: deel.bewijs,
    wie: "Bureau, met de klant (de feed)",
  };
}

// ── De campagne-instellingen in de prompt (stap 1) ──────────────────────────

/**
 * Het deel van een regel in "Campaign Metadata" (de maandroute) uit de velden van pakket 1: biedstatus, primaire status
 * met de redenen, experiment, locatie-instelling, Shopping-prioriteit, gedeeld budget, looptijd, een productfeed aan
 * een campagne buiten Shopping en PMax, en het aanbevolen budget van Google. Leeg zonder die kolommen (migratie 135). Het aanbevolen budget is een AANBEVELING van Google, geen oordeel
 * van ons en geen doel: zo staat het er ook. Puur.
 */
export function campagneStandRegel(cm: Rij): string {
  if (!("bidding_strategy_system_status" in cm)) return "";
  const t = (x: unknown) => (x === null || x === undefined || x === "" ? null : String(x));
  const delen = [
    biedStatusTekst(t(cm.bidding_strategy_system_status)) ? `slim bieden volgens Google=${biedStatusTekst(t(cm.bidding_strategy_system_status))}` : "",
    t(cm.primary_status) && t(cm.primary_status) !== "ELIGIBLE" ? `primaire status=${t(cm.primary_status)}${t(cm.primary_status_reasons) ? ` (${t(cm.primary_status_reasons)})` : ""}` : "",
    String(cm.experiment_type ?? "").toUpperCase() === "EXPERIMENT" ? "experimentarm (proefcampagne)" : "",
    t(cm.geo_target_positive) === "PRESENCE_OR_INTEREST" ? "locatie=aanwezigheid of interesse" : "",
    t(cm.shopping_priority) !== null ? `Shopping-prioriteit=${["laag", "midden", "hoog"][Number(cm.shopping_priority)] ?? t(cm.shopping_priority)}` : "",
    cm.budget_explicitly_shared === true ? "gedeeld budget" : "",
    // Looptijd (campaign.start_date_time, end_date_time; review punt 9): alleen een einddatum ("leeg: loopt onbeperkt",
    // https://developers.google.com/google-ads/api/fields/v23/campaign), of een start na de laatste sync, zegt iets.
    t(cm.end_date_time) ? `einddatum=${String(cm.end_date_time).slice(0, 10)}` : "",
    t(cm.start_date_time) && t(cm.updated_at) && String(cm.start_date_time).slice(0, 10) > String(cm.updated_at).slice(0, 10) ? `start pas op ${String(cm.start_date_time).slice(0, 10)}` : "",
    // Een productfeed aan een campagne die geen Shopping of PMax is (Demand Gen, Display: dynamische advertenties).
    t(cm.shopping_merchant_id) && !/^(SHOPPING|PERFORMANCE_MAX)$/i.test(String(cm.campaign_type ?? "")) ? `productfeed gekoppeld (Merchant Center${t(cm.shopping_feed_label) ? `, feedlabel ${t(cm.shopping_feed_label)}` : ""})` : "",
    t(cm.budget_recommended) !== null ? `aanbevolen budget van Google (een aanbeveling, geen doel)=${t(cm.budget_recommended)}/dag` : "",
  ].filter(Boolean);
  return delen.length > 0 ? `, ${delen.join(", ")}` : "";
}
