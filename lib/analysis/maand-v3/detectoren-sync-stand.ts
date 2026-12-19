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
import { geldigMomentOfNull } from "@/lib/sync/lege-datum";
import {
  BASIS_ADV_AFGEKEURD, BASIS_ADV_BEPERKT, BASIS_ADV_ZWAK, BASIS_ASSET_AFGEKEURD, BASIS_CAT_BEPERKT, BASIS_CAT_LABEL, BASIS_CAT_MET_FOUT, BASIS_CAT_GEEN_CAMPAGNE,
  BASIS_CAT_NIET_GESCHIKT, BASIS_CAT_PRODUCTEN, BASIS_CAT_ZONDER_VERTONINGEN, BASIS_LIJST_TE_KLEIN, BASIS_ZW_ACTIEF, BASIS_ZW_AFGEKEURD,
  BASIS_ZW_LAGE_QS, BASIS_ZW_ZELDEN, BASIS_LIJST_TE_KLEIN_GETARGET, BASIS_ZW_QS_CTR, BASIS_ZW_QS_ADV, BASIS_ZW_QS_LP, lijstTeKlein,
  BASIS_ZW_GROEPEN_TE_VOL, BASIS_ZW_IN_VOLLE_GROEPEN, BASIS_AA_ACTIEF, BASIS_AA_ONGEWENST, BASIS_AA_WIJZIGINGEN,
} from "./diagnose-feiten";
import {
  AUTO_APPLY_GRENS, AUTO_APPLY_NIET_GEMETEN, AUTO_APPLY_VRAAG, AUTO_APPLY_VRAAG_GESCHIEDENIS, autoApplyBronZin, autoApplyDekkingZin,
  autoApplyLijst, autoApplyToegestaanZin, autoApplyVensterTekst, autoApplyWijzigingenLijst, beoordeelAutoApply, type AutoApplyBewijs,
} from "@/lib/analysis/auto-apply";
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
 * Een actie met een eigen tag of telefoonmeting. Een import (offline, CRM, GA4) stuurt geen verzoek van de website: het
 * "laatste signaal" van Google zegt daar niets over de tag (jury maandrun 11 december 2026, fout b). Of een import
 * achterloopt, leest verdwenenWaardeacties uit de maandreeks.
 */
const heeftEigenTag = (a: Conversieactie): boolean => a.soort !== "GA4-import" && !/^import\b/.test(a.soort) && !/analytics/i.test(a.soort);

/**
 * De tijdstempel spreekt de data tegen: de actie had conversies in een maand die NA het laatste signaal begint. Dan is de
 * stempel oud (of fout) en is de actie niet stil. Valt het laatste signaal in (of na) de laatste maand met conversies,
 * dan is hij met de data in overeenstemming en telt hij. Eerder rekende dit met de laatste dag van die maand: een
 * conversie op 1 november hield de actie dan tot 30 december "niet stil" (review 11 december); de maandreeks zegt niet
 * welke dag, de stempel wel.
 */
function stempelOuderDanConversies(a: Conversieactie): boolean {
  const m = a.laatsteMaandMetConversies;
  if (!m || !/^\d{4}-\d{2}$/.test(m) || !a.laatsteVerzoekOp) return false;
  const [j, mm] = m.split("-").map(Number);
  return opDag(a.laatsteVerzoekOp) < Date.UTC(j, mm - 1, 1);
}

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
  // Jury maandrun 18 december 2026, punt 6: een tag die in twaalf maanden geen enkele conversie in de kolom had (kolom uit de
  // maandreeks), is een opruimpunt (conversieactieDeel), geen rode telling: hij telde niets, dus zijn stilte verandert niets
  // aan de kolom. Zonder reeks: zoals het was.
  const stil = (inp.acties ?? []).filter((a) => a.actief && a.primair && a.inConversies !== false && heeftEigenTag(a) && !(a.kolom && a.kolom.twaalf <= 0 && a.kolom.na <= 0)
    && !!geldigMomentOfNull(a.laatsteVerzoekOp) && !stempelOuderDanConversies(a)
    && Number.isFinite(nu) && Number.isFinite(opDag(a.laatsteVerzoekOp!)) && (nu - opDag(a.laatsteVerzoekOp!)) / DAG_MS > DREMPELS.conversieactieStilDagen);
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
export const ZOEKWOORDEN_OBJECT = "Advertentiegroepen met te veel zoekwoorden";
export const BESTEMMINGSPAGINA_OBJECT = "Bestemmingspagina's (zoekwoorden met een lage kwaliteitsscore)";
export const BESTEMMINGSPAGINA_VRAAG = "Op welke bestemmingspagina komen de zoekwoorden met een lage kwaliteitsscore uit, en is die op mobiel snel?";

/**
 * Eigenaar, vraag 24 (10 dec 2026): de kwaliteitsscore is per zoekwoord en dat lukt niet met enorme aantallen: hoogstens
 * DREMPELS.zoekwoordenPerGroepMax actieve zoekwoorden per advertentiegroep. Een kandidaat in de laag hygiëne (opsplitsen
 * of opschonen, per groep, nooit in bulk verwijderen); een bijzaak, nooit een hoofddiagnose. Null zonder te volle groep of
 * zonder meting (geen advertentiegroep-id in de inventaris). Puur.
 */
export function teVolleGroepen(blad: FeitenBlad, wanneer: string): { tekst: string; bewijs: string[]; kandidaat: KandidaatActie } | null {
  const groepen = feitOp(blad, BASIS_ZW_GROEPEN_TE_VOL), zw = feitOp(blad, BASIS_ZW_IN_VOLLE_GROEPEN);
  if (!groepen || !(groepen.waarde > 0)) return null;
  const bewijs = ids(groepen, zw);
  return {
    tekst: `advertentiegroepen met meer actieve zoekwoorden dan de grens ${v(groepen)}${zw ? `, samen ${v(zw)} zoekwoorden` : ""} (de kwaliteitsscore is per zoekwoord)`,
    bewijs,
    kandidaat: {
      object: ZOEKWOORDEN_OBJECT,
      ingreep: `De advertentiegroepen met meer dan ${DREMPELS.zoekwoordenPerGroepMax} actieve zoekwoorden opsplitsen of opschonen, per groep (nooit in bulk verwijderen)`,
      waarom: "De kwaliteitsscore is per zoekwoord: met zoveel zoekwoorden in één groep past de advertentie niet bij elk zoekwoord",
      verwachtEffect: "Zoekwoorden die beter bij hun advertentie passen; geen bedrag te noemen",
      risico: "Laag: per groep; een zoekwoord dat verkeer of conversies had, blijft staan",
      wanneer,
      laag: "hygiene",
      waaromNuZo: "Uit de sync: het aantal actieve zoekwoorden per advertentiegroep (stand); welke zoekwoorden weg kunnen, staat niet in de data",
      conflicten: [],
      bijSucces: `Advertentiegroepen van hooguit ${DREMPELS.zoekwoordenPerGroepMax} zoekwoorden met een advertentie die bij elk zoekwoord past`,
      bijMislukking: "De oude groepen terugzetten; geen schade buiten de tijd",
      bewijs,
    },
  };
}

/**
 * Eigenaar, vraag 25 (10 dec 2026), A en B: bij zoekwoorden met een lage kwaliteitsscore en een ervaring op de
 * bestemmingspagina onder het gemiddelde (gemeten, quality_info) een kandidaat "bestemmingspagina nalopen" met vaste tips,
 * plus de vraag welke pagina. Geen tekst over het aanbod zelf. Bron van de tips:
 * https://support.google.com/google-ads/answer/14086 (landing page experience). Null zonder dat signaal. Puur.
 */
export function bestemmingspaginaActie(blad: FeitenBlad, wanneer: string): KandidaatActie | null {
  const lp = feitOp(blad, BASIS_ZW_QS_LP);
  if (!lp || !(lp.waarde > 0)) return null;
  return {
    object: BESTEMMINGSPAGINA_OBJECT,
    ingreep: "De bestemmingspagina van deze zoekwoorden nalopen: snelheid op mobiel, de zoekterm terug in de kop, en één duidelijke actie",
    waarom: "Google beoordeelt de ervaring op de bestemmingspagina van deze zoekwoorden als onder het gemiddelde",
    verwachtEffect: "Een hogere kwaliteitsscore en meer bezoekers die iets doen; geen bedrag te noemen",
    risico: "Laag: een aanpassing aan de pagina; het aanbod zelf beoordeelt Ctrl PPC niet",
    wanneer,
    laag: "hygiene",
    waaromNuZo: "Uit de sync: het onderdeel bestemmingspagina van de kwaliteitsscore (stand); welke pagina het is, staat niet in de data",
    conflicten: [],
    bijSucces: "De ervaring op de bestemmingspagina komt op of boven het gemiddelde",
    bijMislukking: "De pagina terugzetten; geen schade buiten de tijd",
    bewijs: [lp.id],
    wie: "Bureau, met de klant (de website)",
  };
}

export function diagnoseBeleid(blad: FeitenBlad, opts: { wanneer: string }): Concept | null {
  const f = {
    advAf: feitOp(blad, BASIS_ADV_AFGEKEURD), advBep: feitOp(blad, BASIS_ADV_BEPERKT), advZwak: feitOp(blad, BASIS_ADV_ZWAK),
    assetAf: feitOp(blad, BASIS_ASSET_AFGEKEURD), zw: feitOp(blad, BASIS_ZW_ACTIEF), zwAf: feitOp(blad, BASIS_ZW_AFGEKEURD),
    zwZelden: feitOp(blad, BASIS_ZW_ZELDEN), zwQs: feitOp(blad, BASIS_ZW_LAGE_QS),
    qsCtr: feitOp(blad, BASIS_ZW_QS_CTR), qsAdv: feitOp(blad, BASIS_ZW_QS_ADV), qsLp: feitOp(blad, BASIS_ZW_QS_LP),
  };
  // Vraag 24 en 25: te volle advertentiegroepen (oranje bijzaak) en de bestemmingspagina (een kandidaat met tips).
  const vol = teVolleGroepen(blad, opts.wanneer);
  const lp = bestemmingspaginaActie(blad, opts.wanneer);
  const extraActies = [...(vol ? [vol.kandidaat] : []), ...(lp ? [lp] : [])];
  const extraVragen = lp ? [BESTEMMINGSPAGINA_VRAAG] : [];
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
    // Eigenaar, vraag 24: liever vijf koppen dan vijftien, dus "slecht" is dan verwacht: een observatie, geen actie.
    pos(f.advZwak) ? `advertenties met advertentiesterkte slecht ${v(f.advZwak)} (geen actie: met weinig koppen geeft Google die score vanzelf)` : "",
    pos(f.zwQs) ? `zoekwoorden met een lage kwaliteitsscore ${v(f.zwQs)}${qsOnderdelen(f)} (een bijzaak: eerst meting, feed en structuur)` : "",
    vol ? vol.tekst : "",
  ].filter(Boolean);
  const bewijs = [...ids(f.advAf, f.assetAf, f.zwAf, f.advBep, f.zwZelden, f.zw, f.advZwak, f.zwQs, ...(pos(f.zwQs) ? [f.qsCtr, f.qsAdv, f.qsLp].filter(pos) : [])), ...(vol?.bewijs ?? [])];
  const gemeten = [f.advAf ? "advertenties" : "", f.assetAf ? "PMax-assets" : "", f.zw ? "zoekwoorden" : ""].filter(Boolean);
  if (afkeuringen.length === 0) {
    return {
      regel: "S-03", detector: "beleid", uitkomst: vol ? "oranje" : "groen", label: vol ? "geen afkeuringen; advertentiegroepen met te veel zoekwoorden (bijzaak)" : "geen afkeuringen in de actieve campagnes",
      toelichting: `Gemeten (stand van de laatste sync): ${opsomming(gemeten)} zonder afkeuring.${bijzaken.length > 0 ? ` Wel: ${bijzaken.join("; ")}.` : ""}`,
      bewijs, zekerheid: "middel", gevolgen: { ...geenGevolgen(), verboden: ["geen_bijzaak_als_hoofddiagnose"], vragen: extraVragen, kandidaatActies: extraActies },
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
    gevolgen: { ...geenGevolgen(), verboden: ["geen_bijzaak_als_hoofddiagnose"], vragen: extraVragen, kandidaatActies: [kandidaat, ...extraActies] },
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
  /** Is gemeten hoeveel producten in geen enkele campagne zitten? Dan is "vallen er producten buiten?" geen vraag meer. */
  geenCampagneGemeten?: boolean;
}

/** Wat de catalogus (ads_shopping_products) zegt; null als hij niet gemeten is. */
export function catalogusDeel(blad: FeitenBlad): CatalogusDeel | null {
  const totaal = feitOp(blad, BASIS_CAT_PRODUCTEN);
  if (!totaal) return null;
  const niet = feitOp(blad, BASIS_CAT_NIET_GESCHIKT), bep = feitOp(blad, BASIS_CAT_BEPERKT), fout = feitOp(blad, BASIS_CAT_MET_FOUT), geenCampagne = feitOp(blad, BASIS_CAT_GEEN_CAMPAGNE);
  const labels = feitOp(blad, BASIS_CAT_LABEL), zonder = feitOp(blad, BASIS_CAT_ZONDER_VERTONINGEN);
  const pos = (x: BladFeit | null) => !!x && x.waarde > 0;
  const delen = [
    `De catalogus in Google Ads telt ${v(totaal)} producten (gemeten)`,
    pos(niet) ? `${v(niet)} toont Google niet${pos(geenCampagne) ? `, waarvan ${v(geenCampagne)} omdat ze in geen enkele campagne zitten (een keuze over assortiment of productgroepen, geen fout in de feed)` : ""}` : "",
    pos(bep) ? `${v(bep)} beperkt` : "",
    pos(fout) ? `${v(fout)} met een echte fout in de feed (geen campagne- of biedissue)` : "",
    labels ? `${v(labels)} van de producten heeft een custom label` : "",
    pos(zonder) ? `${v(zonder)} zonder vertoningen in de laatste dertig dagen` : "",
  ].filter(Boolean);
  // Een product dat alleen in geen campagne zit, is geen feedprobleem: de feedactie alleen bij een echte fout of een
  // afkeuring met een andere reden (jury 12 december, punt 8).
  const nietOmFeed = pos(niet) && (niet!.waarde > (geenCampagne?.waarde ?? 0));
  return { tekst: `${delen.join("; ")}.`, bewijs: ids(totaal, niet, bep, fout, geenCampagne, labels, zonder), problemen: nietOmFeed || pos(fout), labels, geenCampagneGemeten: !!geenCampagne };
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

// ── Grenzen van het advies (eigenaar, vraag 25, A en B) ─────────────────────

export const VIDEO_VRAAG = "Is er videomateriaal, en heeft het account naast verkoop ook een doel voor bekendheid? Dan is Video als campagnetype te overwegen.";
export const NIEUWE_KLANTEN_OBJECT = "Doel voor nieuwe klanten (klantwerving)";

/** Video als campagnetype "te overwegen" (vraag 25, B): de gedeelde velden; ingreep, waarom en bewijs verschillen per signaal. */
function videoKandidaat(v: { ingreep: string; waarom: string; waaromNuZo: string; wanneer: string; bewijs: string[] }): KandidaatActie {
  return {
    object: "Video (campagnetype)",
    ingreep: v.ingreep,
    waarom: v.waarom,
    verwachtEffect: "Meer bereik bij nieuwe mensen; geen bedrag te noemen, want er is geen conversiebasis voor Video in dit account",
    risico: "Middel: een nieuw type zonder eigen historie; het doel is bereik, niet de kolom Conversies",
    wanneer: v.wanneer,
    laag: "doelgroepen",
    waaromNuZo: v.waaromNuZo,
    conflicten: [],
    bijSucces: "Een groter bereik bij de doelgroep, gemeten in vertoningen en weergaven",
    bijMislukking: "De Video-campagne pauzeren; de schade is het testbudget",
    bewijs: v.bewijs,
    wie: "Bureau, met de klant",
  };
}

/**
 * Eigenaar, vraag 25 (10 dec 2026), A EN B. A: signaleren met cijfers en een vraag. B: Ctrl PPC stelt Video als type en een
 * doel voor nieuwe klanten ook ZELF voor (review beslisbomen, punt 10: eerder alleen op de voorwaarden van A). Elk alleen
 * met een signaal uit de data of een klantfeit, als "te overwegen" (uitvoering, te bevestigen):
 *   Video   - videomateriaal en een bekendheidsdoel: te overwegen met het bestaande materiaal (A);
 *           - een bekendheidsdoel zonder videomateriaal: te overwegen, eerst materiaal maken (B);
 *           - Search verzadigd (`searchVerzadigd`: elke Search-campagne met kosten verliest minder dan
 *             DREMPELS.budgetverliesSignaal op budget en minder dan DREMPELS.rangverliesMax op rang; eigen afleiding: dan
 *             is er in Search weinig vraag meer te winnen en komt groei uit nieuwe vraag): te overwegen (B);
 *           - alleen videomateriaal: de vraag (A).
 *   Nieuwe klanten - op verzoek van de klant (klantfeit, A); of zelf (B) bij een orders-account met een remarketingcampagne
 *             (`ordersMetRemarketing`: een deel van het budget gaat al naar bekende bezoekers; eigen afleiding), dan "te
 *             overwegen" met de lat op alle aankopen. Bij "alleen nieuwe klanten" de lat op de nieuwe klanten zelf
 *             (https://support.google.com/google-ads/answer/12080169).
 * Een nieuw type wacht bij een rode meting op de meetfix (vraag 6: `wanneerNieuwType`). Puur.
 */
export function grensAdvies(v: {
  videoSignaal: boolean; bekendheidsdoel: boolean | null; nieuweKlanten: "alleen_nieuw" | "ook_nieuw" | null; wanneer: string;
  searchVerzadigd?: { bewijs: string[] } | null; ordersMetRemarketing?: boolean; wanneerNieuwType?: string;
  /**
   * Jury maandrun 17 december 2026, verbeterpunt 9: het aantal klantenlijsten (ads_user_lists, type CRM_BASED). Meer dan
   * nul: geen vraag of er een klantenlijst is (de data zegt het al). Null of weggelaten: niet gemeten.
   */
  klantenlijsten?: number | null;
}): { vragen: string[]; kandidaten: KandidaatActie[] } {
  const vragen: string[] = [];
  const kandidaten: KandidaatActie[] = [];
  const nieuwType = v.wanneerNieuwType ?? v.wanneer;
  if (v.videoSignaal && v.bekendheidsdoel === true) {
    kandidaten.push(videoKandidaat({ ingreep: "Video als campagnetype te overwegen voor het bekendheidsdoel, met het bestaande videomateriaal", waarom: "De klant heeft een doel voor bekendheid en er is videomateriaal", waaromNuZo: "Onbekend: hoeveel budget de klant voor bekendheid wil; zie de vraag", wanneer: nieuwType, bewijs: [] }));
  } else if (v.bekendheidsdoel === true) {
    kandidaten.push(videoKandidaat({ ingreep: "Video als campagnetype te overwegen voor het bekendheidsdoel; eerst videomateriaal maken (er is nog geen)", waarom: "De klant heeft een doel voor bekendheid, en Video is het type voor bereik (vraag 25, B)", waaromNuZo: "Er is geen videomateriaal in het account: dat moet er eerst komen", wanneer: nieuwType, bewijs: [] }));
    vragen.push("Is er videomateriaal, of kan het gemaakt worden? Zonder materiaal kan Video niet starten.");
  } else if (v.searchVerzadigd) {
    kandidaten.push(videoKandidaat({ ingreep: "Video (of Demand Gen) als campagnetype te overwegen om nieuwe vraag te maken: in Search is weinig meer te winnen", waarom: "Elke Search-campagne verliest weinig vertoningen op budget en op rang: de bestaande zoekvraag wordt al grotendeels bediend (vraag 25, B)", waaromNuZo: "Onbekend: of de klant bereik wil en of er videomateriaal is; zie de vraag", wanneer: nieuwType, bewijs: v.searchVerzadigd.bewijs }));
    vragen.push(VIDEO_VRAAG);
  } else if (v.videoSignaal) vragen.push(VIDEO_VRAAG);
  const nieuw = v.nieuweKlanten ?? (v.ordersMetRemarketing ? "ook_nieuw" : null);
  if (nieuw) {
    const alleen = nieuw === "alleen_nieuw";
    const opVerzoek = !!v.nieuweKlanten;
    kandidaten.push({
      object: NIEUWE_KLANTEN_OBJECT,
      ingreep: alleen
        ? "Het doel voor klantwerving op alleen nieuwe klanten zetten, met de lat (doel-CPA of ROAS) op de nieuwe klanten zelf"
        : `${opVerzoek ? "Het doel voor klantwerving instellen" : "Te overwegen: het doel voor klantwerving instellen"} (nieuwe klanten hogere waarde geven), met de lat op alle aankopen`,
      waarom: opVerzoek ? "De klant wil nadrukkelijk nieuwe klanten (klantfeit)" : "Een orders-account met remarketing: een deel van het budget gaat al naar bekende bezoekers; een doel voor nieuwe klanten houdt de werving apart in het oog (vraag 25, B)",
      verwachtEffect: "Meer nieuwe klanten; geen bedrag te noemen",
      risico: (v.klantenlijsten ?? 0) > 0 ? "Middel: het bieden verandert; de klantenlijsten in het account helpen Google bestaande klanten te herkennen" : "Middel: het bieden verandert, en zonder een klantenlijst herkent Google bestaande klanten slecht",
      wanneer: v.wanneer,
      laag: "bijsturing",
      waaromNuZo: (v.klantenlijsten ?? 0) > 0
        ? (opVerzoek ? `Uit de klantfeiten; er staan ${v.klantenlijsten} klantenlijsten in het account (gemeten)` : `Uit de data (orders en een remarketingcampagne, en ${v.klantenlijsten} klantenlijsten in het account); of de klant nieuwe klanten zoekt, staat er niet in: zie de vraag`)
        : opVerzoek ? "Uit de klantfeiten; of er een klantenlijst is, staat niet in de data" : "Uit de data (orders en een remarketingcampagne); of de klant nieuwe klanten zoekt en of er een klantenlijst is, staat er niet in: zie de vraag",
      conflicten: [],
      bijSucces: "Een hoger aandeel nieuwe klanten tegen een lat die past",
      bijMislukking: "Het doel voor klantwerving weer uitzetten",
      bewijs: [],
      wie: "Bureau, met de klant",
    });
    // Verbeterpunt 9: geen vraag naar een klantenlijst als de data er al een laat zien.
    if (!opVerzoek) vragen.push((v.klantenlijsten ?? 0) > 0 ? NIEUWE_KLANTEN_VRAAG : NIEUWE_KLANTEN_VRAAG_MET_LIJST);
  }
  return { vragen, kandidaten };
}

export const NIEUWE_KLANTEN_VRAAG = "Zoekt de klant vooral nieuwe klanten?";
export const NIEUWE_KLANTEN_VRAAG_MET_LIJST = "Zoekt de klant vooral nieuwe klanten, en is er een klantenlijst (Customer Match) om bestaande klanten te herkennen?";

/** Het aantal klantenlijsten (type CRM_BASED) in ads_user_lists; null: niet gemeten. Zuiver. */
export function telKlantenlijsten(lijsten: readonly Rij[] | null | undefined): number | null {
  if (!lijsten) return null;
  return lijsten.filter((l) => String(l.type ?? "").toUpperCase() === "CRM_BASED").length;
}

const VIDEO_NAAM = /\bvideo\w*|\byoutube\b/i;
const BEKENDHEID = /\b(?:naams|merk)?bekendheid\b|\bawareness\b|\bbereik\b/i;
const ALLEEN_NIEUW = /\balleen\s+(?:nieuwe\s+klanten|klantwerving)\b|\bonly\s+new\s+customers\b/i;
const NIEUW = /\bnieuwe\s+klanten\b|\bklantwerving\b|\bnew\s+customers?\b/i;

/**
 * Vraag 25 als diagnose (bijzaak, nooit hoofddiagnose): de signalen uit het blad (doelgroepen met video of YouTube in de
 * naam, een Video-campagne) en de opmerkingen in de klantfeiten (bekendheid, nieuwe klanten). Null zonder signaal: dan zegt Ctrl PPC
 * er niets over. Puur.
 */
export function diagnoseGrenzen(blad: FeitenBlad, opts: { wanneer: string; metingRood?: boolean; orders?: boolean; heeftRemarketing?: boolean; klantenlijsten?: number | null }): Concept | null {
  const typen = [...(blad.campagneTypes ?? new Map<string, string>()).values()].map((t) => t.toUpperCase());
  const videoSignaal = typen.some((t) => t === "VIDEO") || blad.feiten.some((f) => f.niveau === "doelgroep" && VIDEO_NAAM.test(f.naam));
  const opmerkingen = (blad.klantfeiten ?? []).flatMap((k) => (k.waarde.soort === "opmerking" ? [{ tekst: k.waarde.tekst, id: k.bladId }] : []));
  const bekend = opmerkingen.filter((o) => BEKENDHEID.test(o.tekst));
  const nieuw = opmerkingen.filter((o) => NIEUW.test(o.tekst) || ALLEEN_NIEUW.test(o.tekst));
  // Search verzadigd: elke Search-campagne met vertoningsaandeel in de focusmaand verliest weinig op budget en op rang.
  const search = [...(blad.campagneTypes ?? new Map<string, string>()).entries()].filter(([, t]) => t.toUpperCase() === "SEARCH").map(([n]) => n);
  const isFeit = (naam: string, metriek: "is_budget" | "is_rang") => blad.feiten.find((f) => f.niveau === "campagne" && f.naam === naam && f.metriek === metriek && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand) ?? null;
  const metIs = search.map((n) => ({ b: isFeit(n, "is_budget"), r: isFeit(n, "is_rang") })).filter((x) => x.b && x.r) as Array<{ b: BladFeit; r: BladFeit }>;
  const verzadigd = metIs.length > 0 && metIs.length === search.length && metIs.every((x) => x.b.waarde < DREMPELS.budgetverliesSignaal && x.r.waarde < DREMPELS.rangverliesMax);
  const advies = grensAdvies({
    videoSignaal, bekendheidsdoel: bekend.length > 0 ? true : null,
    nieuweKlanten: nieuw.some((o) => ALLEEN_NIEUW.test(o.tekst)) ? "alleen_nieuw" : nieuw.length > 0 ? "ook_nieuw" : null, wanneer: opts.wanneer,
    searchVerzadigd: verzadigd ? { bewijs: metIs.flatMap((x) => [x.b.id, x.r.id]).slice(0, 8) } : null,
    ordersMetRemarketing: !!opts.orders && !!opts.heeftRemarketing,
    wanneerNieuwType: opts.metingRood ? "na de meetfix; nu voorbereiden" : opts.wanneer,
    klantenlijsten: opts.klantenlijsten ?? null,
  });
  if (advies.vragen.length === 0 && advies.kandidaten.length === 0) return null;
  const bewijs = [...bekend, ...nieuw].map((o) => o.id);
  return {
    regel: "V25", detector: "grenzen", uitkomst: advies.kandidaten.length > 0 ? "oranje" : "groen",
    label: advies.kandidaten.length > 0 ? "buiten de Google Ads-data: een voorstel om te overwegen (bijzaak)" : "buiten de Google Ads-data: een vraag (bijzaak)",
    toelichting: `${videoSignaal ? "Er zijn videodoelgroepen of een Video-campagne. " : ""}${verzadigd ? `Search is verzadigd: elke Search-campagne verliest weinig op budget en op rang (${metIs.slice(0, 3).map((x) => `{${x.b.id}} {${x.r.id}}`).join(", ")}). ` : ""}${opts.orders && opts.heeftRemarketing ? "Een orders-account met een remarketingcampagne. " : ""}${bewijs.length > 0 ? `Uit de klantfeiten: ${bewijs.map((i) => `{${i}}`).join(" ")}. ` : ""}Hiervoor is er geen conversiebasis in de data: een vraag of een voorstel, geen oordeel.`,
    bewijs: [...new Set([...bewijs, ...(verzadigd ? metIs.flatMap((x) => [x.b.id, x.r.id]).slice(0, 8) : [])])], zekerheid: "laag",
    gevolgen: { ...geenGevolgen(), verboden: ["geen_bijzaak_als_hoofddiagnose"], vragen: advies.vragen, kandidaatActies: advies.kandidaten.map((k) => ({ ...k, bewijs: [...new Set([...bewijs, ...k.bewijs])] })) },
  };
}

// ── Auto-Apply (besluit eigenaar 11 december 2026; lib/analysis/auto-apply.ts) ──────────────────

/** Het object van de Auto-Apply-actie: het account, geen campagne (jury maandrun 18 december 2026, verbeterpunt 5). */
export const AUTO_APPLY_OBJECT = "Account (Auto-Apply)";

/** De kandidaatactie bij AA-01: de ongewenste typen uitzetten, beschermd, na de bevestiging (de vraag gaat eerst). Puur. */
export function autoApplyUitActie(typen: string | null, merkUitsluitingen: ReadonlyArray<{ campagne: string | null; aantal: number; voorbeelden: string[] }> = []): KandidaatActie {
  const terug = merkUitsluitingen.length > 0
    ? `; daarna de ${merkUitsluitingen.reduce((x, d) => x + d.aantal, 0)} uitsluitingen die Auto-Apply in ${opsomming([...new Set(merkUitsluitingen.map((d) => `"${d.campagne}"`))])} verwijderde${merkUitsluitingen.some((d) => d.voorbeelden.length > 0) ? ` (bijv. ${merkUitsluitingen.flatMap((d) => d.voorbeelden).slice(0, 5).map((x) => `"${x}"`).join(", ")})` : ""} terugzetten als ze bedoeld waren`
    : "";
  return {
    object: AUTO_APPLY_OBJECT,
    ingreep: `Automatisch toepassen uitzetten${typen ? ` voor ${typen}` : " voor elk type behalve advertentierotatie en conflicterende uitsluitingen"} (Aanbevelingen, Automatisch toepassen)${terug}`,
    waarom: "Google past deze aanbevelingen zonder controle toe; alleen advertentierotatie en het verwijderen van conflicterende uitsluitingen horen aan te staan",
    verwachtEffect: "Geen wijzigingen meer in het account zonder dat het bureau ze ziet; geen bedrag",
    risico: "Laag: één instelling, met één klik terug te zetten",
    wanneer: "nu, na de bevestiging",
    laag: "hygiene",
    beschermd: true,
    waaromNuZo: "Gemeten in de Auto-Apply-instellingen en de wijzigingsgeschiedenis van Google",
    conflicten: [],
    bijSucces: "Elke wijziging in het account komt van het bureau of de klant",
    bijMislukking: "Het type weer aanzetten als de klant het bewust zo wil",
    bewijs: [],
    wie: "Bureau, met de klant",
  };
}

/**
 * De automatisch toegepaste aanbevelingen van Google. Alleen geoptimaliseerde advertentierotatie en het verwijderen van
 * conflicterende uitsluitingszoekwoorden mogen aan; elk ander actief type, en elke andere wijziging die Auto-Apply in het
 * venster deed (wijzigingsgeschiedenis, vanaf het begin van de focusmaand: review 11 december 2026), is een bevinding
 * (oranje) met de vraag of de klant dit bewust aan heeft, en de lijst. Komt de bevinding alleen uit de geschiedenis, dan
 * in de verleden tijd: dat het nu nog aan staat, is niet gemeten. Groen alleen met BEIDE bronnen gemeten en niets
 * ongewensts (review B1), en de geschiedenis over het hele venster gesynchroniseerd. Anders NIET BEOORDEELD, nooit groen (GO7). Zonder tabel 141 en zonder bevinding uit de geschiedenis: null, geen diagnose (review K6: anders
 * stond er tot 141 in elke maandanalyse een "niet beoordeeld" met een controle-instructie).
 * Jury maandrun 18 december 2026, verbeterpunt 5: bij een bevinding een kandidaatactie (Auto-Apply uit, beschermd), want de
 * actie van de stappen viel weg (geen campagne) en dit is een stap zonder risico; de vraag gaat nog steeds eerst ("na de
 * bevestiging"). En de toegestane wijzigingen die Auto-Apply wel deed (verwijderde uitsluitingen) staan in de toelichting:
 * in een merkcampagne zijn ze iets om terug te zetten. Puur.
 */
export function diagnoseAutoApply(blad: FeitenBlad, bewijs: AutoApplyBewijs | null | undefined): Concept | null {
  const o = beoordeelAutoApply(bewijs);
  if (bewijs && !bewijs.abonnementenTabel && o.status !== "bevinding") return null;
  const fActief = feitOp(blad, BASIS_AA_ACTIEF);
  const fOngewenst = feitOp(blad, BASIS_AA_ONGEWENST);
  const fWijz = feitOp(blad, BASIS_AA_WIJZIGINGEN);
  const abGemeten = !!bewijs?.abonnementen && !!fActief && !!fOngewenst;
  const gs = bewijs?.geschiedenis ?? null;
  // Gemeten (voor groen): gelezen EN het hele venster gedekt door geslaagde syncs; een bevinding mag uit een deel ervan.
  const gsGemeten = !!gs && gs.volledig && !!fWijz;
  const nietBeoordeeld = (reden: string): Concept => ({
    regel: "AA-01", detector: "autoapply", uitkomst: "niet_beoordeeld", label: "Auto-Apply niet beoordeeld",
    toelichting: AUTO_APPLY_NIET_GEMETEN, bewijs: [], zekerheid: "laag", redenNietBeoordeeld: reden, gevolgen: geenGevolgen(),
  });
  const toegestaan = o.toegestaan.length > 0 ? ` Toegestaan en aan: ${autoApplyLijst(o.toegestaan)}.` : "";
  const abBevinding = abGemeten && o.ongewenst.length > 0;
  const detail = gs?.toegestaanDetail ?? [];
  // Verwijderde uitsluitingen in een merkcampagne: toegestaan type, maar ze beschermden het merkverkeer.
  const merkUitsluitingen = detail.filter((d) => /uitsluiting/.test(d.soort) && d.campagne && /\b(?:brand|merk)\b/i.test(d.campagne));
  const toegestaanGedaan = `${autoApplyToegestaanZin(detail)}${merkUitsluitingen.length > 0 ? ` In ${opsomming([...new Set(merkUitsluitingen.map((d) => `"${d.campagne}"`))])} (een merkcampagne): zet die uitsluitingen terug als ze bedoeld waren.` : ""}`;
  const gsBevinding = !!gs && !!fWijz && o.ongewensteWijzigingen.length > 0;
  if (abBevinding || gsBevinding) {
    const delen: string[] = [];
    if (abBevinding) delen.push(`${v(fOngewenst)} van ${v(fActief)} automatisch toegepaste aanbevelingen staan aan en horen uit te staan: ${autoApplyLijst(o.ongewenst)}.${toegestaan}`);
    if (gsBevinding && gs) delen.push(`Auto-Apply deed ${autoApplyVensterTekst(gs)} ${v(fWijz)} wijzigingen die niet onder de toegestane vallen: ${autoApplyWijzigingenLijst(o.ongewensteWijzigingen)}${autoApplyDekkingZin(gs)}.`);
    const bronZin = abBevinding ? null : autoApplyBronZin(bewijs, o);
    if (bronZin) delen.push(bronZin);
    return {
      regel: "AA-01", detector: "autoapply", uitkomst: "oranje",
      // Alleen uit de geschiedenis: verleden tijd (review 11 december 2026), de instellingen zeggen niet dat het nu aan staat.
      label: abBevinding ? "automatisch toegepaste aanbevelingen aan die uit horen" : "Auto-Apply paste aanbevelingen toe die uit horen",
      toelichting: `Gemeten (stand van de laatste sync): ${delen.join(" ")} Google past deze zonder controle toe; een wijziging in de cijfers kan daarvan komen.${toegestaanGedaan} ${AUTO_APPLY_GRENS}`,
      bewijs: ids(abBevinding ? fActief : null, abBevinding ? fOngewenst : null, gsBevinding ? fWijz : null), zekerheid: "hoog",
      gevolgen: {
        ...geenGevolgen(), vragen: [abBevinding ? AUTO_APPLY_VRAAG : AUTO_APPLY_VRAAG_GESCHIEDENIS],
        kandidaatActies: [autoApplyUitActie(abBevinding ? autoApplyLijst(o.ongewenst) : null, merkUitsluitingen)],
      },
    };
  }
  if (!abGemeten || !gsGemeten) {
    return nietBeoordeeld(!abGemeten && !gsGemeten
      ? "De Auto-Apply-instellingen en de wijzigingsgeschiedenis zijn niet opgehaald."
      : !abGemeten
        ? "De Auto-Apply-instellingen zijn niet opgehaald (ads_auto_apply_abonnementen ontbreekt, is leeg of ouder dan twee weken); de wijzigingsgeschiedenis alleen zegt niet dat er niets aan staat."
        : gs && !gs.volledig
          ? `De wijzigingsgeschiedenis is niet voor het hele venster (${autoApplyVensterTekst(gs)}) door geslaagde syncs opgehaald; de instellingen alleen zeggen niet dat Auto-Apply niets anders deed.`
          : "De wijzigingsgeschiedenis was niet te lezen of niet gesynchroniseerd; de instellingen alleen zeggen niet dat Auto-Apply niets anders deed.");
  }
  return {
    regel: "AA-01", detector: "autoapply", uitkomst: "groen",
    label: o.toegestaan.length > 0 ? "alleen de toegestane automatisch toegepaste aanbevelingen aan" : "geen automatisch toegepaste aanbevelingen aan",
    toelichting: `Gemeten (stand van de laatste sync): ${v(fActief)} aan, ${v(fOngewenst)} die uit horen, en ${v(fWijz)} ongewenste Auto-Apply-wijzigingen ${gs ? autoApplyVensterTekst(gs) : ""}.${toegestaan}${toegestaanGedaan} ${AUTO_APPLY_GRENS}`,
    bewijs: ids(fActief, fOngewenst, fWijz), zekerheid: "middel", gevolgen: geenGevolgen(),
  };
}
