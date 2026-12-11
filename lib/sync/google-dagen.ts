// Google per dag: het venster dat de sync ophaalt, en de omzetting naar de dagtabellen van
// migratie 111 (ads_account_daily, ads_campaign_daily, ads_country_daily en ads_region_daily).
//
// WAAROM. Elke periode werkt overal hetzelfde: per dag (zie lib/period/dag-opslag.ts). Google
// levert per dag; wij bewaarden per maand en per week. Nu bewaren we ook per dag, en gooien we
// niets weg: dit is onze eigen geschiedenis, ook als een dag buiten de bewaartermijn van Google
// valt.
//
// DE STAND PER TABEL (google_dag_stand, ook migratie 111). Per klant en per dagtabel: vanaf welke
// dag de opslag loopt (`vanaf`), tot welke dag hij zeker gevuld is (`tot`), en met welke
// conversieselectie. Niet afgeleid uit de laatste rij: een tabel zonder activiteit (geen regio's,
// een account dat stillag) heeft geen rijen, en zou dan elke run opnieuw drie jaar ophalen.
//
// HET VENSTER, per tabel, in twee richtingen (besluit eigenaar 11 december 2026: "geen excuses in de analyse dat
// er data ontbreekt"). Tot die dag vulde de dagopslag van OUD naar NIEUW: een eerste run begon 37 maanden terug en
// kroop met het tijdbudget vooruit. Gemeten op 11 december 2026 (alleen SELECT): voor 20 van de 26 klanten stond
// google_dag_stand.tot maanden achter (de traagste t/m 2026-02-28, de testklant t/m 2026-04-30), en lazen de lezers
// mei t/m december als "per dag, nul rijen". Nu:
// - VOORUIT (googleDagVenster), altijd eerst: vanaf de dag na `tot`, maar minstens een naloopvenster van
//   GOOGLE_NALOOP_DAGEN: Google schrijft conversies met terugwerkende kracht bij (standaard conversievenster 30
//   dagen), zoals Meta en Microsoft dat met hun 28 dagen doen (lib/meta/sync-windows.ts). Een eerste run (geen stand)
//   haalt alleen de lopende maand: het nieuwste eerst.
// - TERUG (googleDagTerug), daarna: van de maand vóór `vanaf` maand voor maand achteruit tot de vloer
//   (GOOGLE_DAG_DIEPTE_MAANDEN volle maanden plus de lopende, gelijk aan de historie van de maandcijfers). Na elk stuk
//   schuift `vanaf` terug.
// De INVARIANT: [vanaf, tot] is altijd doorlopend gevuld. Daarop rust de lezer (lib/period/dag-opslag.ts, met de
// stand uit google_dag_stand): een dag buiten [vanaf, tot] telt per maand, nooit als nul.
// - Is de conversieselectie veranderd, dan begint een tabel die ervan afhangt (account en campagne) opnieuw zoals een
//   eerste run: de lopende maand, daarna terug. De oude dagen blijven staan, maar vallen buiten [vanaf, tot] en
//   worden dus niet gelezen tot de terugweg ze met de nieuwe selectie overschreef. Tot 11 december 2026 rekende zo'n
//   tabel in één keer 37 maanden opnieuw, oud naar nieuw, en lag het nieuwste deel dagen achter.
//
// PER MAANDSTUK, MET EEN TIJDBUDGET EN EEN STUKKENPLAFOND (syncGoogleDagen). Na elk stuk wordt het geschreven en
// schuift de stand op. Is het budget op, dan stopt de run netjes; de volgende gaat verder waar deze stopte (en de
// inhaalronde, lib/sync/google-inhaal.ts, ook). Mislukt een stuk, dan schuift de stand van die tabel niet op: de
// volgende run probeert hetzelfde stuk opnieuw. Elk stuk is één verzoek (met een conversieselectie twee): de
// inhaalslag kost operaties, maar eenmalig, en de quotasom (kop van lib/sync/quotum.ts) rekent hem mee.
//
// NOOIT WISSEN. De sync schrijft met upsert op de unieke sleutel per dag: een dag binnen het venster
// wordt overschreven, een dag erbuiten blijft staan. Er is geen delete. Een rij met een datum buiten
// het opgehaalde stuk (een API die meer teruggeeft dan gevraagd) wordt niet geschreven: dat is
// geen meting van deze run.
//
// ZONDER TABEL. leesGoogleDagStand leest google_dag_stand. Ontbreekt die (migratie 111 is nog niet
// gedraaid), dan vraagt de sync Google niets per dag, schrijft een logregel en gaat door.
//
// De checkouttrechter per dag (google_ads_checkout_funnel_daily) loopt mee in dezelfde lus, met
// de checkoutkaart uit de instellingen (client_settings.checkout_action_map). Verandert die kaart,
// dan rekent alleen het naloopvenster opnieuw; oudere dagen houden hun oude toewijzing, net als de
// maandtabel google_ads_checkout_funnel.
//
// De omzettingen en de lus (met ingespoten I/O) zijn los getest (__google_dagen_test.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CheckoutFunnelRow, GeoPerformanceRow, GoogleAdsCampagneDag, GoogleAdsMetrics } from "@/lib/api/google-ads";
import type { RegioResultaat } from "@/lib/geo/region-rows";
import { isOntbrekendeTabel } from "@/lib/meta/sync";
import { addMonths } from "@/lib/period/period-range";
import { addDays } from "@/lib/reporting-date";
import { monthlyChunks } from "@/lib/meta/sync-windows";

type Rij = Record<string, unknown>;

/**
 * Zo ver terug vult de dagopslag: zoveel VOLLE maanden plus de lopende, gelijk aan de historie van de maandcijfers
 * (HISTORIE_MAANDEN in lib/sync/wekelijkse-laag.ts). Was GOOGLE_DAG_EERSTE_RUN_MAANDEN = 37, maar dan van oud naar
 * nieuw (zie de kop). Een bestaande opslag die verder terug begint, blijft staan: er wordt niets gewist.
 */
export const GOOGLE_DAG_DIEPTE_MAANDEN = 24;
/**
 * Hoogstens zoveel maandstukken per tabel per run, naast het tijdbudget. Alleen voor ads_region_daily: elk stuk zoekt
 * ook staatnamen op (gecachet per run), en de regio stond op 11 december 2026 voor alle klanten t/m 2025-05-31
 * (toen nog van oud naar nieuw, met 6 per run). Met Basic-toegang (15.000 operaties per dag, kop van
 * lib/sync/quotum.ts) mag het ruimer: 24 stukken, dus de regio is in één tot twee runs tot gisteren gevuld. Wat over
 * de grens valt, is "onaf" zoals bij het tijdbudget: de volgende run (of de inhaalronde) gaat verder.
 */
export const GOOGLE_DAG_MAX_STUKKEN: Readonly<Partial<Record<DagTabel, number>>> = { ads_region_daily: 24 };

/** Het naloopvenster voor late conversies, in dagen, t/m de einddatum. */
export const GOOGLE_NALOOP_DAGEN = 30;

export interface DagVenster {
  since: string;
  until: string;
}

/** De dagtabellen die deze sync schrijft, in de volgorde waarin ze per stuk aan de beurt komen. */
export const DAG_TABELLEN = [
  "ads_account_daily", "ads_country_daily", "ads_region_daily", "ads_campaign_daily", "google_ads_checkout_funnel_daily",
] as const;
export type DagTabel = (typeof DAG_TABELLEN)[number];

/** De volgorde van het vooruit-deel: eerst wat de weekanalyse en de kerncijfers lezen. */
export const VOORUIT_VOLGORDE: readonly DagTabel[] = [
  "ads_account_daily", "ads_campaign_daily", "ads_country_daily", "google_ads_checkout_funnel_daily", "ads_region_daily",
];

/** Tabellen waarvan de conversies van de conversieselectie afhangen. */
const MET_SELECTIE: ReadonlySet<DagTabel> = new Set(["ads_account_daily", "ads_campaign_daily"]);

export interface TabelStand {
  /** De eerste dag van de opslag (het begin van de eerste run). */
  vanaf: string;
  /** Tot en met deze dag is de tabel gevuld. */
  tot: string;
  /** De conversieselectie waarmee hij gevuld is ("" = alle conversies). */
  selectie: string;
}

const isDag = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);

/** De conversieselectie als vaste tekst, voor de vergelijking met de stand. */
export function selectieSleutel(ids: readonly string[] | undefined): string {
  return [...new Set(ids ?? [])].sort().join(",");
}

/** De vroegste dag die de dagopslag vult: de 1e van de maand GOOGLE_DAG_DIEPTE_MAANDEN maanden vóór die van `endDate`. */
export function googleDagVloer(endDate: string): string {
  return `${addMonths(endDate.slice(0, 7), -GOOGLE_DAG_DIEPTE_MAANDEN)}-01`;
}

/**
 * Het VOORUIT-venster van deze run voor één tabel, en het begin van de opslag daarna (zie de kop). Zonder stand of na
 * een andere conversieselectie: alleen de lopende maand (de terugweg doet de rest). Anders vanaf de dag na `tot`,
 * minstens het naloopvenster.
 */
export function googleDagVenster(
  stand: TabelStand | null, endDate: string, tabel: DagTabel = "ads_account_daily", selectie = "",
): DagVenster & { vanaf: string; reden: "eerste run" | "naloop" | "selectie gewijzigd" } {
  const maandBegin = `${endDate.slice(0, 7)}-01`;
  if (!stand) return { since: maandBegin, until: endDate, vanaf: maandBegin, reden: "eerste run" };
  if (MET_SELECTIE.has(tabel) && stand.selectie !== selectie) {
    return { since: maandBegin, until: endDate, vanaf: maandBegin, reden: "selectie gewijzigd" };
  }
  const naloop = addDays(endDate, -(GOOGLE_NALOOP_DAGEN - 1));
  const naTot = addDays(stand.tot, 1);
  const since = naTot < naloop ? naTot : naloop;
  // Een naloop die vóór het begin van de opslag valt (een jonge opslag), haalt niet ongemerkt oudere dagen binnen
  // zonder `vanaf` mee te schuiven: `vanaf` volgt dan het venster, zodat [vanaf, tot] doorlopend blijft.
  return { since, until: endDate, vanaf: since < stand.vanaf ? since : stand.vanaf, reden: "naloop" };
}

/**
 * Het volgende TERUG-stuk vóór `vanaf`: van de 1e van de maand van de dag ervoor (of de vloer) tot die dag; null als
 * `vanaf` op of vóór de vloer ligt. Puur.
 */
export function googleDagTerug(vanaf: string, vloer: string): DagVenster | null {
  if (vanaf <= vloer) return null;
  const until = addDays(vanaf, -1);
  const begin = `${until.slice(0, 7)}-01`;
  return { since: begin < vloer ? vloer : begin, until };
}

const binnen = (d: string, v: { since: string; until: string }) => d >= v.since && d <= v.until;
const getal = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** ads_account_daily: één rij per dag; een dag die twee keer terugkomt telt één keer (de laatste). */
export function accountDagRijen(raw: readonly GoogleAdsMetrics[], clientId: string, venster: DagVenster, nu: string): Rij[] {
  const perDag = new Map<string, Rij>();
  for (const m of raw) {
    if (!isDag(m.date) || !binnen(m.date, venster)) continue;
    perDag.set(m.date, {
      client_id: clientId, date: m.date,
      impressions: getal(m.impressions), clicks: getal(m.clicks), cost: getal(m.cost),
      conversions: getal(m.conversions), conversions_value: getal(m.conversionsValue), synced_at: nu,
    });
  }
  return [...perDag.values()];
}

/** ads_campaign_daily: één rij per campagne per dag. */
export function campagneDagRijen(raw: readonly GoogleAdsCampagneDag[], clientId: string, venster: DagVenster, nu: string): Rij[] {
  const uit = new Map<string, Rij>();
  for (const c of raw) {
    if (!isDag(c.date) || !binnen(c.date, venster) || !c.campaignId) continue;
    uit.set(`${c.date}|${c.campaignId}`, {
      client_id: clientId, date: c.date, campaign_id: c.campaignId, campaign_name: c.campaignName || null,
      campaign_type: c.campaignType || null,
      impressions: getal(c.impressions), clicks: getal(c.clicks), cost: getal(c.cost),
      conversions: getal(c.conversions), conversions_value: getal(c.conversionsValue), synced_at: nu,
    });
  }
  return [...uit.values()];
}

/**
 * ads_country_daily: de campagnerijen van geographic_view opgeteld per dag en land. Rijen zonder
 * landcode (een criterium dat CRITERION_TO_COUNTRY niet kent) vallen af, maar worden geteld: een
 * sync die ze stil weglaat, toont een land als "geen data" terwijl het wel liep.
 */
export function landDagRijen(raw: readonly GeoPerformanceRow[], clientId: string, venster: DagVenster, nu: string): { rijen: Rij[]; zonderLand: number } {
  const som = new Map<string, Rij & { impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number }>();
  let zonderLand = 0;
  for (const g of raw) {
    if (!isDag(g.date) || !binnen(g.date, venster)) continue;
    const land = (g.countryCode || "").toUpperCase();
    if (!land) { zonderLand++; continue; }
    const sleutel = `${g.date}|${land}`;
    const a = som.get(sleutel) ?? { client_id: clientId, date: g.date, country_code: land, impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0, synced_at: nu };
    a.impressions += getal(g.impressions);
    a.clicks += getal(g.clicks);
    a.cost += getal(g.cost);
    a.conversions += getal(g.conversions);
    a.conversions_value += getal(g.conversionsValue);
    som.set(sleutel, a);
  }
  return { rijen: [...som.values()], zonderLand };
}

/** ads_region_daily: de uitkomst van buildRegionRows op dagrijen (daar draagt `month` de dag). */
export function regioDagRijen(res: RegioResultaat, clientId: string, venster: DagVenster, nu: string): Rij[] {
  return res.rijen
    .filter((r) => isDag(r.month) && binnen(r.month, venster))
    .map((r) => ({
      client_id: clientId, date: r.month, country_code: r.country_code, region_code: r.region_code,
      region_name: r.region_name, impressions: r.impressions, clicks: r.clicks, cost: r.cost,
      conversions: r.conversions, conversions_value: r.conversions_value, synced_at: nu,
    }));
}

/** De conflictsleutels, gelijk aan de unieke sleutels in migratie 111. */
export const DAG_SLEUTELS = {
  ads_account_daily: "client_id,date",
  ads_campaign_daily: "client_id,date,campaign_id",
  ads_country_daily: "client_id,date,country_code",
  ads_region_daily: "client_id,date,country_code,region_code",
  google_ads_checkout_funnel_daily: "client_id,date,campaign_id,device",
} as const;

/** De checkoutstappen per dag, zoals de maandsync ze in google_ads_checkout_funnel schrijft. Alleen
 *  rijen binnen het stuk; dubbele sleutels (campagne, apparaat, dag) worden opgeteld. */
export function checkoutDagRijen(raw: readonly CheckoutFunnelRow[], clientId: string, venster: DagVenster, nu: string): Rij[] {
  const uit = new Map<string, Rij>();
  for (const r of raw) {
    if (!isDag(r.date) || !binnen(r.date, venster)) continue;
    const campaign_id = r.campaignId || "", device = r.device || "UNSPECIFIED";
    const k = `${r.date}|${campaign_id}|${device}`;
    const o = uit.get(k);
    if (o) {
      for (const [kol, v] of [["add_to_cart_count", r.addToCartCount], ["add_to_cart_value", r.addToCartValue], ["begin_checkout_count", r.beginCheckoutCount], ["begin_checkout_value", r.beginCheckoutValue], ["purchase_count", r.purchaseCount], ["purchase_value", r.purchaseValue]] as const) {
        o[kol] = (o[kol] as number) + (Number(v) || 0);
      }
      continue;
    }
    uit.set(k, {
      client_id: clientId, date: r.date, campaign_id, campaign_name: r.campaignName || null, device, sessions: null,
      add_to_cart_count: Number(r.addToCartCount) || 0, add_to_cart_value: Number(r.addToCartValue) || 0,
      begin_checkout_count: Number(r.beginCheckoutCount) || 0, begin_checkout_value: Number(r.beginCheckoutValue) || 0,
      purchase_count: Number(r.purchaseCount) || 0, purchase_value: Number(r.purchaseValue) || 0, synced_at: nu,
    });
  }
  return [...uit.values()];
}

export type DagStand = { ontbreekt: true } | { ontbreekt: false; stand: Map<DagTabel, TabelStand>; fout: string | null };

/**
 * De stand per dagtabel uit google_dag_stand. Ontbreekt die tabel, dan is migratie 111 niet gedraaid
 * en bestaan de dagtabellen ook niet. Een andere fout geeft `fout`: dan is niet te zeggen welk
 * venster nodig is, en slaat de sync de dagen deze run over.
 */
export async function leesGoogleDagStand(supabase: SupabaseClient, clientId: string): Promise<DagStand> {
  const { data, error } = await supabase.from("google_dag_stand").select("tabel, vanaf, tot, conversie_selectie").eq("client_id", clientId);
  if (error) {
    if (isOntbrekendeTabel(error)) return { ontbreekt: true };
    return { ontbreekt: false, stand: new Map(), fout: error.message };
  }
  const stand = new Map<DagTabel, TabelStand>();
  for (const r of (data ?? []) as Rij[]) {
    const tabel = String(r.tabel) as DagTabel;
    const vanaf = String(r.vanaf ?? "").slice(0, 10), tot = String(r.tot ?? "").slice(0, 10);
    if (DAG_TABELLEN.includes(tabel) && isDag(vanaf) && isDag(tot)) {
      stand.set(tabel, { vanaf, tot, selectie: String(r.conversie_selectie ?? "") });
    }
  }
  return { ontbreekt: false, stand, fout: null };
}

/** Wat de lus van buiten nodig heeft: ophalen, schrijven, de stand bewaren en de klok. */
export interface DagSyncIO {
  /** De rijen van één tabel over een stuk, al omgezet; `fout` als het ophalen mislukte. */
  haal(tabel: DagTabel, stuk: DagVenster): Promise<{ rijen: Rij[]; fout: string | null }>;
  /** Upsert; gooit bij een fout. */
  schrijf(tabel: DagTabel, rijen: Rij[]): Promise<number>;
  /** Upsert van de stand; gooit bij een fout. */
  bewaarStand(tabel: DagTabel, stand: TabelStand): Promise<void>;
  nuMs(): number;
}

export interface DagTabelUitkomst {
  name: DagTabel;
  rows: number;
  success: boolean;
  error?: string;
  /** Tot en met deze dag is de tabel na deze run gevuld (null: niets bijgekomen). */
  gevuldTot: string | null;
  /** Het budget was op voordat het venster van deze tabel af was. */
  onaf: boolean;
}

/**
 * De dagsync (zie de kop). Eerst VOORUIT: per maandstuk van oud naar nieuw over het vooruit-venster van elke tabel,
 * zodat `tot` doorlopend opschuift. Daarna TERUG: per maand van nieuw naar oud tot de vloer, alleen voor een tabel
 * waarvan het vooruit-deel deze run af kwam, zodat `vanaf` doorlopend terugschuift. Na elk stuk schrijven en de stand
 * bewaren; stoppen als het budget of het stukkenplafond op is.
 */
export async function syncGoogleDagen(
  io: DagSyncIO, standen: Map<DagTabel, TabelStand>, endDate: string, selectie: string, budgetMs: number,
  maxStukken: Readonly<Partial<Record<DagTabel, number>>> = {},
): Promise<DagTabelUitkomst[]> {
  const start = io.nuMs();
  const gehaald = new Map<DagTabel, number>();
  const vensters = new Map(DAG_TABELLEN.map((t) => [t, googleDagVenster(standen.get(t) ?? null, endDate, t, selectie)]));
  const uit = new Map<DagTabel, DagTabelUitkomst>(DAG_TABELLEN.map((t) => [t, { name: t, rows: 0, success: true, gevuldTot: null, onaf: false }]));
  // De stand zoals hij na deze run is (alleen bijgewerkt na een geschreven stuk).
  const nu = new Map<DagTabel, TabelStand | null>(DAG_TABELLEN.map((t) => [t, null]));
  const sel = (t: DagTabel) => (MET_SELECTIE.has(t) ? selectie : "");

  /** Mag deze tabel nog een stuk? Zo niet: onaf (budget of plafond), en false. */
  const mag = (tabel: DagTabel): boolean => {
    const u = uit.get(tabel)!;
    if (io.nuMs() - start > budgetMs) { u.onaf = true; return false; }
    const max = maxStukken[tabel];
    if (max !== undefined && (gehaald.get(tabel) ?? 0) >= max) { u.onaf = true; return false; }
    gehaald.set(tabel, (gehaald.get(tabel) ?? 0) + 1);
    return true;
  };
  /** Haal en schrijf één stuk; bij succes de nieuwe stand bewaren. */
  const doeStuk = async (tabel: DagTabel, stuk: DagVenster, nieuweStand: TabelStand): Promise<boolean> => {
    const u = uit.get(tabel)!;
    const { rijen, fout } = await io.haal(tabel, stuk);
    if (fout) { u.success = false; u.error = `ophalen mislukt: ${fout}`; return false; }
    try {
      u.rows += await io.schrijf(tabel, rijen.filter((r) => isDag(r.date) && binnen(r.date, stuk)));
      await io.bewaarStand(tabel, nieuweStand);
      nu.set(tabel, nieuweStand);
      return true;
    } catch (e) {
      u.success = false;
      u.error = e instanceof Error ? e.message : String(e);
      return false;
    }
  };

  // ── Vooruit ── per tabel in VOORUIT_VOLGORDE, binnen een tabel van oud naar nieuw (zodat `tot` doorlopend opschuift).
  // Per tabel en niet per maand over alle tabellen: de regio liep op 11 december 2026 achttien maanden achter, en die
  // oude regiomaanden kwamen anders vóór het gat van de account- en campagnedagen dat de weekanalyse leest.
  for (const tabel of VOORUIT_VOLGORDE) {
    const v = vensters.get(tabel)!, u = uit.get(tabel)!;
    for (const maand of monthlyChunks(v.since, endDate)) {
      if (!u.success || u.onaf) break; // een mislukt of afgebroken stuk: deze tabel niet verder (geen gat in `tot`)
      const stuk = { since: maand.since < v.since ? v.since : maand.since, until: maand.until };
      if (stuk.since > stuk.until) continue;
      if (!mag(tabel)) break;
      if (await doeStuk(tabel, stuk, { vanaf: v.vanaf, tot: stuk.until, selectie: sel(tabel) })) u.gevuldTot = stuk.until;
    }
  }

  // ── Terug ── (alleen tabellen waarvan het vooruit-deel af is: hun stand is dan [vanaf, endDate])
  const vloer = googleDagVloer(endDate);
  let bezig = true;
  while (bezig) {
    bezig = false;
    for (const tabel of DAG_TABELLEN) {
      // `nu` is alleen gezet als het vooruit-deel deze run schreef en niet afbrak: dan is de stand [vanaf, endDate],
      // ook na een andere selectie (dan is `vanaf` de lopende maand en hoort de oude opslag er niet meer bij).
      const u = uit.get(tabel)!, st = nu.get(tabel) ?? null;
      if (!u.success || u.onaf || !st) continue;
      const stuk = googleDagTerug(st.vanaf, vloer);
      if (!stuk) continue;
      if (!mag(tabel)) continue;
      if (await doeStuk(tabel, stuk, { vanaf: stuk.since, tot: st.tot, selectie: sel(tabel) })) bezig = true;
    }
  }
  return [...uit.values()];
}
