// De WEKELIJKSE LAAG en de MAANDLAAG van de Google-sync (stap 2 van het sync-advies, 10 december 2026).
//
// WAAROM. De nachtsync vroeg elke nacht per account alles opnieuw op, ook wat bijna nooit verandert: de
// campagne-instellingen, de uitsluitingen (565.867 rijen, elke nacht vervangen), de advertenties (eindadres,
// status), de afbeeldingsassets en de lijst van conversieacties. Dat zijn ~7-9 verzoeken per account per nacht
// (~227-250 bij 29 accounts), van een quotum van 2.880 per dag voor het hele platform (lib/sync/quotum.ts, open
// vraag A6). De rekenregel: één Search- of SearchStream-verzoek is één operatie, ongeacht het aantal velden of
// rijen ("irrespective of the number of batches", developers.google.com/google-ads/api/docs/best-practices/quotas).
// Besparen kan dus alleen door minder VERZOEKEN, niet door kleinere antwoorden.
//
// DE WEKELIJKSE LAAG (deze eenheden, WEKELIJKSE_EENHEDEN). Een eenheid wordt opgehaald als:
//   1. eerste     er is geen stand (nooit opgehaald, of de stand is niet te lezen): altijd ophalen;
//   2. alles      een eerste sync of een handmatige "alles"-sync (SyncOptions.volledig);
//   3. weekdag    de vaste weekdag van dit account (weekdagVanKlant: een hash van client_id, zodat de accounts
//                 over de zeven nachten verdeeld zijn en niet allemaal op één nacht vallen), en de laatste
//                 volledige ophaal is ouder dan 20 uur (een handmatige sync eerder die dag telt);
//   4. verouderd  de laatste volledige ophaal is 7 dagen of ouder (de weekdagnacht werd gemist);
//   5. mislukt    de vorige poging van die eenheid mislukte;
//   6. wijziging  change_status meldt sinds de laatste volledige ophaal een wijziging in een soort onderdeel waar
//                 de eenheid van afhangt (WEKELIJKSE_EENHEDEN[].soorten).
// Anders blijft de opgeslagen stand staan en zegt de run dat (DatasetResult.overgeslagen, met de datum).
//
// DE POORT (change_status, lib/api/google-ads.ts getGewijzigdeSoorten). Eén verzoek, ALLEEN als er na 1-5 nog een
// eenheid over is om over te slaan; op de weekdagnacht en bij een eerste of "alles"-sync dus niet. Waarom
// change_status en niet alleen change_event (dat we al ophalen): change_event bevat geen wijzigingen uit Google Ads
// Editor ("Fetching Google Ads Editor changes using the change_event report is not supported ... use the change
// status resource instead", developers.google.com/google-ads/api/docs/change-event) en kent SHARED_SET en
// CAMPAIGN_SHARED_SET niet. change_status gaat 90 dagen terug, eist een LIMIT van hoogstens 10.000 en geeft per
// onderdeel alleen de laatste wijziging (developers.google.com/google-ads/api/docs/change-status; velden en
// enumwaarden: developers.google.com/google-ads/api/fields/v23/change_status, ongewijzigd in v26). Faalt de poort,
// of komt hij op het plafond van 10.000 rijen, dan wordt alles opgehaald (liever een operatie te veel dan een
// stille oude stand). De tijd in change_status is die van het account (customer.time_zone), niet UTC: een
// wijziging telt daarom als hij na (laatste ophaal - TIJDZONE_MARGE_UUR) valt. Een wijziging vlak vóór de ophaal
// kan zo hooguit één keer een extra ophaal geven.
//
// Wat change_status NIET dekt: conversieacties (geen resourcesoort). De lijst van conversieacties wordt daarom
// alleen wekelijks ververst, plus direct als de maandcijfers per actie een actie noemen die we nog niet kennen
// (lib/sync/conversieacties.ts). Doelgroeplijsten (user_list) haalt de sync nog niet op (pakket 2 van het advies);
// komen ze erbij, dan horen ze hier, met soort COMBINED_AUDIENCE waar van toepassing.
//
// DE MAANDLAAG (planMaandvenster). De 14 maanden prestaties per maand: elke nacht alleen de lopende en de vorige
// maand, verlengd met de conversievertraging (client_settings.conversion_lag_days, anders 30 dagen: een conversie
// telt bij de maand van de klik en kan tot het eind van het conversievenster binnenkomen). De afgesloten maanden
// daarvóór op de weekdagnacht, na 7 dagen, bij een eerste of "alles"-sync, en als de conversieselectie of de
// checkoutindeling veranderde (dan kloppen de oude maanden niet meer). BESPARING IN OPERATIES: NUL. Elke
// maandvraag blijft één verzoek; alleen de antwoorden (zoektermen: tot 68.000 rijen per nacht voor één account)
// en het schrijfwerk worden kleiner. Tabellen die een TOTAAL over het venster bewaren (uurschema, PMax-assets,
// -plaatsingen, videoplaatsingen) houden elke nacht het volle venster: een kort venster zou hun betekenis
// veranderen.
//
// DE STAND (leesLaagStand). Geen nieuwe tabel: elke run schrijft per eenheid in sync_runs.dataset_results wanneer
// die eenheid laatst VOLLEDIG is opgehaald (`laag.volledigOp`), ook als hij werd overgeslagen (dan de oude datum),
// en voor de maandlaag op de rij van ads_account_monthly ook de conversieselectie. De lezer neemt per eenheid de
// nieuwste datum uit de laatste runs. Een run van vóór deze laag (zonder `laag`) telt als volledige ophaal op zijn
// startmoment als de dataset slaagde: toen werd alles elke nacht opgehaald. Is de stand niet te lezen, dan is er
// geen stand en wordt alles opgehaald.
//
// WIE HET LEEST. De nachtsync en elke andere sync (lib/sync/orchestrator.ts); de datastand (lib/sync/datastand.ts,
// laagstandVoorKlant, in GET /api/sync); de maandanalyse (het feitenblad noemt per bron de datum, bronStanden in
// lib/analysis/maand-v3/feitenblad.ts). Quotum: kop van lib/sync/quotum.ts. Toets: lib/sync/__wekelijkse_laag_test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";

/** De eenheden van de wekelijkse laag: de naam is die van de dataset in sync_runs.dataset_results. */
export type WekelijkseEenheid =
  | "ads_campaign_metadata"
  | "ads_negative_keywords"
  | "google_ads_ad_meta"
  | "google_ads_image_assets"
  | "ads_conversion_actions";

export interface EenheidDefinitie {
  /** Voor het feitenblad en de datastand. */
  label: string;
  /** change_status.resource_type-waarden die deze eenheid oud maken. Leeg: change_status dekt hem niet. */
  soorten: readonly string[];
  /** Verzoeken bij een volledige ophaal (voor de quotumrekening in de kop van lib/sync/quotum.ts). */
  verzoeken: string;
}

/**
 * Per eenheid de soorten onderdelen uit change_status. CAMPAIGN staat overal: de opgeslagen rijen dragen de
 * campagnenaam en hangen van de campagnestatus af (uitsluitingen alleen van ENABLED en PAUSED campagnes), dus een
 * hernoemde of verwijderde campagne maakt elke eenheid oud.
 */
export const WEKELIJKSE_EENHEDEN: Record<WekelijkseEenheid, EenheidDefinitie> = {
  ads_campaign_metadata: { label: "campagne-instellingen (budget, biedstrategie, doel)", soorten: ["CAMPAIGN", "CAMPAIGN_BUDGET"], verzoeken: "1 (+1 bij een portfoliostrategie)" },
  ads_negative_keywords: { label: "uitsluitingen", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_CRITERION", "CAMPAIGN_CRITERION", "SHARED_SET", "CAMPAIGN_SHARED_SET"], verzoeken: "3 tot 5" },
  google_ads_ad_meta: { label: "advertenties (type, eindadres, status)", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_AD"], verzoeken: "1" },
  google_ads_image_assets: { label: "afbeeldingsassets", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_AD", "AD_GROUP_ASSET", "ASSET"], verzoeken: "1" },
  ads_conversion_actions: { label: "instellingen van de conversieacties", soorten: [], verzoeken: "1" },
};

export const WEKELIJKSE_EENHEID_NAMEN = Object.keys(WEKELIJKSE_EENHEDEN) as WekelijkseEenheid[];

/** Alle soorten die de poort vraagt; dezelfde lijst staat letterlijk in de GAQL van getGewijzigdeSoorten. */
export const WEKELIJKS_WIJZIGINGSSOORTEN: readonly string[] = [...new Set(WEKELIJKSE_EENHEID_NAMEN.flatMap((e) => WEKELIJKSE_EENHEDEN[e].soorten))].sort();

/** De naam van de maandlaag in de stand (op de rij van ads_account_monthly). */
export const MAANDLAAG = "ads_account_monthly";

export const DAG_MS = 86_400_000;
/** Na zoveel dagen wordt een eenheid hoe dan ook opgehaald (de weekdagnacht kan gemist zijn). */
export const MAX_DAGEN_ZONDER_VOLLEDIG = 7;
/** Op de weekdagnacht alleen als de laatste volledige ophaal ouder is dan dit (een handmatige sync eerder die dag telt). */
export const WEEKDAG_MIN_UUR = 20;
/** De tijd in change_status is die van het account; de wereld loopt van UTC-12 tot UTC+14 (zie de kop). */
export const TIJDZONE_MARGE_UUR = 14;
/** change_status gaat hoogstens 90 dagen terug; met een dag marge. */
export const WIJZIGINGSSTATUS_MAX_DAGEN = 89;
/** De conversievertraging als de instellingen er geen noemen. */
export const STANDAARD_CONVERSIE_LAG_DAGEN = 30;
/** Hoogstens zo ver terug (het langste conversievenster van Google Ads is 90 dagen). */
export const MAX_CONVERSIE_LAG_DAGEN = 90;

// ── De stand ──────────────────────────────────────────────────────────────────

export interface LaagInfo {
  soort: "wekelijks" | "maand";
  /** Wanneer laatst volledig opgehaald (ISO), ook bij een overgeslagen of mislukte poging (dan de oude datum). */
  volledigOp: string | null;
  /** Waarom deze run hem ophaalde of oversloeg. */
  reden: string;
  /** Alleen de maandlaag: de conversieselectie en checkoutindeling van de laatste volledige ophaal. */
  selectie?: string | null;
  /** Alleen de maandlaag: het venster van deze run. */
  venster?: { van: string; tot: string; volledig: boolean };
}

export interface EenheidStand {
  volledigOp: string | null;
  /** De laatste poging van deze eenheid mislukte (dan de volgende run opnieuw). */
  laatsteMislukt: boolean;
  selectie?: string | null;
}

export type LaagStand = Map<string, EenheidStand>;

const isoOfNull = (v: unknown): string | null => {
  const s = typeof v === "string" ? v : null;
  return s && Number.isFinite(Date.parse(s)) ? s : null;
};

/**
 * De stand per eenheid uit de laatste runs (nieuwste eerst). Puur. Per eenheid: de nieuwste `volledigOp`; een rij
 * zonder `laag` (van vóór deze laag) telt als volledige ophaal op het startmoment van zijn run als hij slaagde.
 * `laatsteMislukt` en `selectie` komen uit de NIEUWSTE run die de eenheid noemt.
 */
export function laagStandUitRuns(runs: ReadonlyArray<{ dataset_results?: unknown; started_at?: unknown }>): LaagStand {
  const uit: LaagStand = new Map();
  for (const run of runs) {
    const lijst = Array.isArray(run.dataset_results) ? run.dataset_results as Array<Record<string, unknown>> : [];
    const start = isoOfNull(run.started_at);
    for (const r of lijst) {
      const naam = typeof r.name === "string" ? r.name : null;
      if (!naam) continue;
      const laag = (r.laag && typeof r.laag === "object" ? r.laag : null) as Partial<LaagInfo> | null;
      const succes = r.success === true;
      const volledigOp = laag ? isoOfNull(laag.volledigOp) : (succes && !r.overgeslagen ? start : null);
      const bestaand = uit.get(naam);
      // De nieuwste run die de eenheid noemt, bepaalt laatsteMislukt en de selectie (die draagt elke run mee, ook
      // een kort venster: het is de selectie van de laatste volledige ophaal). volledigOp: de nieuwste over alle runs.
      if (!bestaand) {
        uit.set(naam, { volledigOp, laatsteMislukt: !succes, selectie: laag?.selectie ?? null });
      } else if (volledigOp && (!bestaand.volledigOp || volledigOp > bestaand.volledigOp)) {
        bestaand.volledigOp = volledigOp;
      }
    }
  }
  return uit;
}

/** Zoveel runs terug leest de stand; elke run draagt de datum van een overgeslagen eenheid mee, dus de nieuwste volstaat meestal. */
export const LAAG_STAND_RUNS = 20;

/** De stand uit sync_runs; bij een leesfout een lege stand (dan wordt alles opgehaald) en de fout. */
export async function leesLaagStand(supabase: SupabaseClient, clientId: string): Promise<{ stand: LaagStand; fout: string | null }> {
  try {
    const { data, error } = await supabase
      .from("sync_runs")
      .select("dataset_results, started_at")
      .eq("client_id", clientId)
      .order("started_at", { ascending: false })
      .limit(LAAG_STAND_RUNS);
    if (error) return { stand: new Map(), fout: error.message };
    return { stand: laagStandUitRuns((data ?? []) as Array<{ dataset_results?: unknown; started_at?: unknown }>), fout: null };
  } catch (e) {
    return { stand: new Map(), fout: e instanceof Error ? e.message : String(e) };
  }
}

// ── De weekdag ────────────────────────────────────────────────────────────────

/** De vaste weekdag (0-6) van een account: FNV-1a over client_id, modulo 7. Puur en stabiel. */
export function weekdagVanKlant(clientId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < clientId.length; i++) {
    h ^= clientId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 7;
}

/** De dag-index (0-6) van een moment: dagen sinds 1970-01-01 UTC, modulo 7. Dezelfde telling als weekdagVanKlant. */
export function dagIndex(nu: Date): number {
  return Math.floor(nu.getTime() / DAG_MS) % 7;
}

// ── Het plan ──────────────────────────────────────────────────────────────────

export interface EenheidBesluit {
  ophalen: boolean;
  reden: string;
  vorigeVolledigOp: string | null;
}

export type LaagPlan = Record<WekelijkseEenheid, EenheidBesluit>;

function urenSinds(iso: string | null, nu: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (nu.getTime() - t) / 3_600_000 : null;
}

/**
 * Stap 1 van het plan, zonder Google: wat hoe dan ook opgehaald wordt (eerste, alles, weekdag, verouderd,
 * mislukt), en welke eenheden de poort moet beslissen (`teBeslissen`).
 */
export function planVooraf(inp: { clientId: string; nu: Date; volledig: boolean; stand: LaagStand }): { plan: LaagPlan; teBeslissen: WekelijkseEenheid[] } {
  const weekdag = weekdagVanKlant(inp.clientId) === dagIndex(inp.nu);
  const plan = {} as LaagPlan;
  const teBeslissen: WekelijkseEenheid[] = [];
  for (const e of WEKELIJKSE_EENHEID_NAMEN) {
    const st = inp.stand.get(e) ?? null;
    const vorige = st?.volledigOp ?? null;
    const uren = urenSinds(vorige, inp.nu);
    const vast = (reden: string) => { plan[e] = { ophalen: true, reden, vorigeVolledigOp: vorige }; };
    if (inp.volledig) vast("alles");
    else if (!vorige || uren === null) vast("eerste");
    else if (st?.laatsteMislukt) vast("mislukt");
    else if (uren >= MAX_DAGEN_ZONDER_VOLLEDIG * 24) vast("verouderd");
    else if (weekdag && uren >= WEEKDAG_MIN_UUR) vast("weekdag");
    else {
      plan[e] = { ophalen: false, reden: "ongewijzigd", vorigeVolledigOp: vorige };
      teBeslissen.push(e);
    }
  }
  return { plan, teBeslissen };
}

/** "YYYY-MM-DD HH:MM:SS" (zonder zone, zoals GAQL hem wil). */
export function gaqlTijd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Vanaf wanneer de poort moet vragen: de oudste laatste ophaal van de eenheden die hij beslist, min de tijdzonemarge,
 * nooit verder terug dan change_status toestaat. Null zonder eenheden om te beslissen (dan geen verzoek).
 */
export function poortVanaf(plan: LaagPlan, teBeslissen: readonly WekelijkseEenheid[], nu: Date): string | null {
  const tijden = teBeslissen.map((e) => Date.parse(plan[e].vorigeVolledigOp ?? "")).filter(Number.isFinite);
  if (tijden.length === 0) return null;
  const vanaf = Math.min(...tijden) - TIJDZONE_MARGE_UUR * 3_600_000;
  return gaqlTijd(Math.max(vanaf, nu.getTime() - WIJZIGINGSSTATUS_MAX_DAGEN * DAG_MS));
}

export interface PoortUitkomst {
  /** Per wijziging de soort en het tijdstip (accounttijd, "YYYY-MM-DD HH:MM:SS[.ffffff]"). */
  signalen: ReadonlyArray<{ soort: string; op: string }>;
  /** Op het plafond: niet alles gezien. */
  afgekapt: boolean;
}

/**
 * Stap 2: de poort beslist de rest. Null (de poort faalde of werd niet gevraagd): ophalen. Afgekapt: ophalen.
 * Een eenheid zonder soorten (conversieacties) blijft overgeslagen: change_status dekt hem niet.
 */
export function planNaPoort(plan: LaagPlan, teBeslissen: readonly WekelijkseEenheid[], poort: PoortUitkomst | null, poortFout: string | null = null): LaagPlan {
  const uit = { ...plan } as LaagPlan;
  for (const e of teBeslissen) {
    const def = WEKELIJKSE_EENHEDEN[e];
    if (def.soorten.length === 0) continue;
    if (!poort) { uit[e] = { ...plan[e], ophalen: true, reden: `poort mislukt${poortFout ? ` (${poortFout.slice(0, 160)})` : ""}` }; continue; }
    if (poort.afgekapt) { uit[e] = { ...plan[e], ophalen: true, reden: "poort afgekapt (10.000 wijzigingen)" }; continue; }
    const grens = Date.parse(plan[e].vorigeVolledigOp ?? "") - TIJDZONE_MARGE_UUR * 3_600_000;
    const raak = poort.signalen.find((s) => def.soorten.includes(s.soort) && Date.parse(`${s.op.slice(0, 19).replace(" ", "T")}Z`) > grens);
    if (raak) uit[e] = { ...plan[e], ophalen: true, reden: `wijziging: ${raak.soort} (${raak.op.slice(0, 16)})` };
  }
  return uit;
}

/** De tekst in DatasetResult.overgeslagen. */
export function overslaanTekst(b: EenheidBesluit): string {
  return `wekelijkse laag: ongewijzigd sinds de volledige ophaal van ${(b.vorigeVolledigOp ?? "").slice(0, 10)}`;
}

// ── De maandlaag ──────────────────────────────────────────────────────────────

const eersteVanMaand = (iso: string) => `${iso.slice(0, 7)}-01`;
function maandTerug(iso: string, n: number): string {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
}

/** De conversievertraging in dagen: client_settings.conversion_lag_days als die een positief getal is, anders 30; hoogstens 90. */
export function conversieLagDagen(instelling: unknown): number {
  const n = typeof instelling === "number" ? instelling : Number(instelling);
  if (instelling == null || !Number.isFinite(n) || n <= 0) return STANDAARD_CONVERSIE_LAG_DAGEN;
  return Math.min(MAX_CONVERSIE_LAG_DAGEN, Math.ceil(n));
}

/** De selectie van de maandlaag: de conversieacties en de checkoutindeling (anders kloppen de oude maanden niet). */
export function maandSelectie(conversieSleutel: string, checkoutMap: unknown): string {
  return `${conversieSleutel}|${checkoutMap == null ? "" : JSON.stringify(checkoutMap)}`;
}

export interface MaandBesluit {
  /** Het begin van het venster van de maandvragen in deze run. */
  start: string;
  volledig: boolean;
  reden: string;
}

/**
 * Het venster van de maandvragen. Volledig (volledigStart) bij een eerste of "alles"-sync, zonder stand, bij een
 * andere selectie, op de weekdagnacht (ouder dan 20 uur), na 7 dagen of na een mislukte maandsync; anders vanaf de
 * 1e van de maand waarin (vandaag - conversievertraging) valt, en nooit later dan de 1e van de vorige maand. Puur.
 */
export function planMaandvenster(inp: {
  clientId: string; nu: Date; volledigStart: string; eind: string; volledig: boolean;
  stand: EenheidStand | null; selectie: string; lagDagen: number;
}): MaandBesluit {
  const vol = (reden: string): MaandBesluit => ({ start: inp.volledigStart, volledig: true, reden });
  if (inp.volledig) return vol("alles");
  const vorige = inp.stand?.volledigOp ?? null;
  const uren = urenSinds(vorige, inp.nu);
  if (!vorige || uren === null) return vol("eerste");
  if (inp.stand?.laatsteMislukt) return vol("mislukt");
  if ((inp.stand?.selectie ?? null) !== inp.selectie) return vol("selectie gewijzigd");
  if (uren >= MAX_DAGEN_ZONDER_VOLLEDIG * 24) return vol("verouderd");
  if (weekdagVanKlant(inp.clientId) === dagIndex(inp.nu) && uren >= WEEKDAG_MIN_UUR) return vol("weekdag");
  const terug = new Date(Date.parse(`${inp.eind}T00:00:00Z`) - inp.lagDagen * DAG_MS).toISOString().slice(0, 10);
  const vorigeMaand = maandTerug(inp.eind, 1);
  const kandidaat = eersteVanMaand(terug < vorigeMaand ? terug : vorigeMaand);
  const start = kandidaat < inp.volledigStart ? inp.volledigStart : kandidaat;
  return { start, volledig: start === inp.volledigStart, reden: `lopende en vorige maand, conversievertraging ${inp.lagDagen} dagen` };
}

// ── Voor de lezers (datastand, feitenblad) ────────────────────────────────────

export interface BronStand {
  /** De dataset (WekelijkseEenheid of MAANDLAAG). */
  dataset: string;
  label: string;
  /** Laatst volledig opgehaald, "YYYY-MM-DD"; null: onbekend. */
  standVan: string | null;
  /** Hele dagen sinds standVan, op `nu`. */
  dagenOud: number | null;
  /** Wekelijks ververst (of, bij de maandlaag: de afgesloten maanden). */
  soort: "wekelijks" | "maand";
}

/** De stand per bron voor de lezers. Puur. */
export function bronStanden(stand: LaagStand, nu: Date): BronStand[] {
  const regel = (dataset: string, label: string, soort: BronStand["soort"]): BronStand => {
    const op = stand.get(dataset)?.volledigOp ?? null;
    const uren = urenSinds(op, nu);
    return { dataset, label, soort, standVan: op ? op.slice(0, 10) : null, dagenOud: uren === null ? null : Math.max(0, Math.floor(uren / 24)) };
  };
  return [
    ...WEKELIJKSE_EENHEID_NAMEN.map((e) => regel(e, WEKELIJKSE_EENHEDEN[e].label, "wekelijks")),
    regel(MAANDLAAG, "maandcijfers, afgesloten maanden (de lopende en de vorige maand elke nacht)", "maand"),
  ];
}

/** Eén zin per bron, voor het feitenblad en de datastand. */
export function bronStandTekst(b: BronStand): string {
  if (!b.standVan) return `${b.label}: stand onbekend (nog geen volledige ophaal geregistreerd)`;
  const oud = b.dagenOud === 0 ? "vandaag" : b.dagenOud === 1 ? "1 dag geleden" : `${b.dagenOud} dagen geleden`;
  return b.soort === "wekelijks"
    ? `${b.label}: stand van ${b.standVan} (${oud}); wekelijks ververst en direct na een gemelde wijziging`
    : `${b.label}: laatst volledig opgehaald op ${b.standVan} (${oud})`;
}
