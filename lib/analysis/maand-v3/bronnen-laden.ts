// De bronnen van het feitenblad die de maandroute VOLLEDIG moet laden (review B1, GO4).
//
// In de run van 8 december las de route de 300 duurste zoekwoordrijen van 3.421 (over drie maanden)
// en de advertentiegroepen zonder paginering: bij 1.084 rijen stopte PostgREST op 1.000, oplopend op
// maand, zodat van november maar 75 van de 159 groepen binnenkwamen. Het feitenblad gaf die sommen
// een id ("EXACT nov 2026 kosten 9.526,61", werkelijk 12.904,71) en de cijferpoort dwong ze daarna af.
// Hier gepagineerd met alleRijen (lib/analysis/db-veilig.ts), met een vaste volgorde (maand, id).
//
// De bronnen die de route bewust met een limiet laadt omdat ze als ruwe tabel in een prompt gaan
// (advertenties 100, doelgroepen 100, netwerken 100), meldt afkappingBijLimiet: dan
// krijgt elk feit van dat niveau status "afgekapt" (feitenblad.ts).
//
// Getest in lib/analysis/maand-v3/__bronnen_laden_test.ts met een nep-Supabase die het plafond van
// 1.000 rijen naspeelt.

import type { SupabaseClient } from "@supabase/supabase-js";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { addDays } from "@/lib/reporting-date";
import { maandagVanWeek } from "@/lib/api/google-weekvensters";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import { productOphalenMislukt } from "@/lib/analysis/maand-dekking";
import type { Afkapping } from "./feitenblad";
import { maandPlus, type Niveau } from "@/lib/eval/cijfercontrole";
import type { ProductdataStand } from "./detectoren-blok-c-data";

type Rij = Record<string, unknown>;

/** Hoeveel rijen een maandtabel hooguit oplevert voordat hij als afgekapt telt. */
export const MAX_RIJEN_MAANDBRON = 25_000;

// Elke tabel letterlijk in zijn eigen .from(...): de terugtest leest de tabellen van de keten uit de
// bron (lib/terugtest/__tijdregels_dekking_test.ts) en geeft elke tabel zijn tijdregel.

/** Alle zoekwoordrijen van van t/m tot (ads_keyword_performance_monthly), niet de duurste 300. */
export async function laadZoekwoordenMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<{ data: Rij[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_keyword_performance_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_keyword_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Alle advertentiegroeprijen van van t/m tot (ads_adgroup_monthly), voorbij het plafond van PostgREST. */
export async function laadAdvertentiegroepenMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<{ data: Rij[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_adgroup_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_adgroup_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * De duurste `aantal` rijen, zoals `.order("cost", { ascending: false }).limit(aantal)` ze gaf: voor
 * de plekken die de ruwe rijen in een prompt zetten en daar een plafond nodig hebben.
 */
export function duursteRijen(rijen: readonly Rij[], aantal: number): Rij[] {
  return [...rijen].sort((a, b) => Number(b.cost ?? 0) - Number(a.cost ?? 0)).slice(0, aantal);
}

/** Een bron die precies zijn limiet opleverde, is (waarschijnlijk) afgekapt. */
export function afkappingBijLimiet(bron: string, rijen: readonly unknown[], limiet: number): Afkapping | null {
  return rijen.length >= limiet ? { bron, geladen: rijen.length, limiet } : null;
}

/**
 * Alle productrijen van van t/m tot (google_ads_product_performance) met alleen wat het labelfeit nodig heeft
 * (C5): niet de 300 duurste die stap 6 krijgt. Bij een webshop met duizenden producten ging het aandeel met een
 * custom label anders over die 300, terwijl de basis "de Shopping-producten" beloofde en de grens van de helft
 * (bucketing ja of nee) erop besliste (review C-c, punt 6). Stopt hij op `max`, dan zegt `afgekapt` dat, en
 * krijgt het feit een basis die "de geladen rijen" noemt. Ook het product-id en de prijs (mc_price): de gemiddelde
 * productprijs van C7 (8b, diagnose-feiten.ts) rekent over dezelfde rijen.
 */
export async function laadProductLabels(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON * 2): Promise<{ data: Rij[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("google_ads_product_performance").select("id,date,campaign_name,cost,product_item_id,mc_price,custom_label_0,custom_label_1,custom_label_2,custom_label_3,custom_label_4").eq("client_id", clientId).gte("date", van).lte("date", tot).order("date").order("id").range(a, b),
    "google_ads_product_performance",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * De conversieacties uit de sync (blok C6, migratie 127): de instellingen per actie en de conversies per actie
 * per campagne per maand van van t/m tot. Zonder migratie 127 (of bij een leesfout) null: dan kent de analyse
 * de acties niet en vraagt ze ernaar, zoals vóór 127. Nooit een stil lege lijst: leeg is "geen acties", null
 * is "niet gesynct".
 */
export async function laadConversieacties(supabase: SupabaseClient, clientId: string, van: string, tot: string): Promise<{ acties: Rij[] | null; maanden: Rij[] | null; fout: string | null }> {
  const acties = await supabase.from("ads_conversion_actions").select("*").eq("client_id", clientId).limit(1000);
  if (acties.error) return { acties: null, maanden: null, fout: ontbreektTabel(acties.error) ? null : acties.error.message };
  try {
    const { rijen } = await alleRijen<Rij>(
      (a, b) => supabase.from("ads_conversion_action_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("campaign_id").order("conversion_action_id").range(a, b),
      "ads_conversion_action_monthly",
    );
    return { acties: (acties.data ?? []) as Rij[], maanden: rijen, fout: null };
  } catch (e) {
    const melding = e instanceof Error ? e.message : String(e);
    return { acties: (acties.data ?? []) as Rij[], maanden: null, fout: ontbreektTabel({ message: melding }) ? null : melding };
  }
}

/**
 * De conversies per actie per maand van `van` t/m `tot` (alleen maand, actienaam en conversies), voor de maanden vóór het
 * venster van laadConversieacties (review 17 december 2026: "erbij gekomen" of "weer meegeteld", definitieBreuken). Null
 * bij een leesfout of een afkapping: dan blijft het woord zoals zonder deze rijen.
 */
export async function laadActieMaandenEerder(supabase: SupabaseClient, clientId: string, van: string, tot: string): Promise<Rij[] | null> {
  try {
    const { rijen, afgekapt } = await alleRijen<Rij>(
      (a, b) => supabase.from("ads_conversion_action_monthly").select("month, campaign_id, conversion_action_id, conversion_action_name, conversions").eq("client_id", clientId).gte("month", van).lte("month", tot).gt("conversions", 0).order("month").order("campaign_id").order("conversion_action_id").range(a, b),
      "ads_conversion_action_monthly",
    );
    return afgekapt ? null : rijen;
  } catch {
    return null;
  }
}

/**
 * De stand van de productdata voor S-01 (C5): de Shopping-productrijen in de geladen maanden, en of de sync
 * "ophalen mislukt" meldde (ads_dimension_availability, lib/sync/product-dekking.ts). Zuiver: de route geeft
 * de rijen en het dimensieprofiel.
 */
export function productdataStand(productRijen: readonly Rij[], dimensies: readonly Rij[]): ProductdataStand {
  const profiel = new Map(dimensies.map((d) => [String(d.dimension ?? ""), { notes: d.notes === null || d.notes === undefined ? null : String(d.notes) }] as const));
  return {
    shoppingRijen: productRijen.filter((r) => String(r.campaign_type ?? "").toUpperCase() === "SHOPPING").length,
    mislukt: productOphalenMislukt(profiel),
  };
}

// ── Eén eerlijke lezer voor de bronnen die de route vroeger zelf las (ronde 3, onderzoek stap 1) ──
//
// Tot 11 december las de maandroute producten (`.limit(200)`), verspillende zoektermen (`.limit(500)`), het uurschema
// (zonder periodefilter), de apparaten (account- én campagnerijen) en de weken (geteld tot de focusmaand, maar met een
// week die erover liep) zelf, buiten deze lezers om. Wat daar afgekapt of uit een ander venster kwam, wist het blad niet:
// de dekking zei "alle 8 stappen hadden data" bij 300 van 1.270 productrijen, stap 12 gaf een ROAS-oordeel op een
// uurschema van veertien maanden, en de apparaten van oktober telden dubbel (5 accountrijen plus 38 campagnerijen,
// 2 x 28.217). Elke lezer hieronder zegt of hij afkapte, en het uurschema of het venster past.

/** Een gelezen bron: de rijen, en of de lezer op zijn plafond stopte. */
export interface Gelezen { data: Rij[]; afgekapt: boolean }

/** Plafond van de verspillende zoektermen (per week, term, campagne en groep): ruim boven wat één maand oplevert. */
export const MAX_VERSPILDE_RIJEN = 10_000;

/**
 * De verspillende zoektermen (ads_search_terms_wasteful) met een week die begint in de focusmaand, ALLE rijen (gepagineerd),
 * op kosten gesorteerd. Tot 11 december de 500 duurste (894 bij de klant van de jury), zonder dat het blad dat wist.
 */
export async function laadVerspillendeTermen(supabase: SupabaseClient, clientId: string, focusMaand: string, tot: string, max = MAX_VERSPILDE_RIJEN): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_search_terms_wasteful").select("*").eq("client_id", clientId).gte("week_start", `${focusMaand}-01`).lte("week_start", tot).order("cost", { ascending: false }).order("id").range(a, b),
    "ads_search_terms_wasteful",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Alle productrijen per maand (ads_product_performance_monthly) van van t/m tot, niet de 200 duurste. */
export async function laadProductenMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_product_performance_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_product_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * Alle advertentierijen (ads_creative_performance) van van t/m tot, gepagineerd op (maand, id), niet de 100 met de meeste
 * vertoningen (besluit eigenaar 13 december 2026: bij de klant van de jury 100 van 926 rijen, "deels bekeken"). Stap 8
 * krijgt ze per advertentie opgeteld (advertentiesGeaggregeerd); afgekapt alleen als de lezer zelf op zijn plafond stopt.
 */
export async function laadAdvertentiesMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_creative_performance").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_creative_performance",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * Alle netwerkrijen per maand en campagne (ads_network_performance_monthly) van van t/m tot, gepagineerd op (maand, id),
 * niet de 100 duurste (jury maandrun 18 december 2026: 106 rijen, de limiet van 100 liet er 6 zonder kosten weg en de
 * dekking zei "Netwerken deels bekeken"). Afgekapt alleen als de lezer zelf op zijn plafond stopt; de prompt krijgt de rijen
 * met kosten via netwerkRijenVoorPrompt. Schaal: een account met 500 campagnes op 4 netwerken over 4 maanden is 8.000 rijen,
 * ruim onder MAX_RIJEN_MAANDBRON.
 */
export async function laadNetwerkenMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_network_performance_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_network_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Hoeveel netwerkrijen de prompt van stap 12 als tabel krijgt (de duurste met kosten); het blad heeft ze allemaal. */
export const MAX_NETWERKRIJEN_PROMPT = 100;

/**
 * De netwerkrijen voor de prompt: de rijen met kosten, de duurste eerst, hooguit `max`, en wat erbuiten viel als regel
 * (hoeveel rijen, en of die kosten hadden). Een rij zonder kosten weglaten is geen "deels bekeken": hij zegt niets over
 * waar het geld heen ging. Zuiver.
 */
export function netwerkRijenVoorPrompt(rijen: readonly Rij[], max = MAX_NETWERKRIJEN_PROMPT): { rijen: Rij[]; buiten: string | null } {
  const metKosten = rijen.filter((r) => Number(r.cost ?? 0) > 0);
  const gekozen = duursteRijen(metKosten, max);
  const zonder = rijen.length - metKosten.length;
  const restKosten = metKosten.length > gekozen.length ? metKosten.slice().sort((a, b) => Number(b.cost ?? 0) - Number(a.cost ?? 0)).slice(max).reduce((x, r) => x + Number(r.cost ?? 0), 0) : 0;
  const delen = [
    ...(zonder > 0 ? [`${zonder} rij${zonder === 1 ? "" : "en"} zonder kosten`] : []),
    ...(metKosten.length > gekozen.length ? [`${metKosten.length - gekozen.length} rijen met samen ${restKosten.toFixed(2)} kosten (de goedkoopste; ze staan wel op het feitenblad)`] : []),
  ];
  return { rijen: gekozen, buiten: delen.length > 0 ? `Niet in deze tabel: ${delen.join(", ")}.` : null };
}

/**
 * De apparaten van het ACCOUNT (level = 'account') van van t/m tot. De tabel heeft per maand ook een rij per campagne en
 * apparaat; zonder dit filter telde elke som die de niveaus niet scheidt (de prompt van stap 10, de drempelsectie) het
 * account twee keer.
 */
export async function laadApparatenAccount(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = 5_000): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_device_performance_monthly").select("*").eq("client_id", clientId).eq("level", "account").gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_device_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Het uurschema: de rijen als het venster in de focusmaand valt, anders leeg met het venster dat er wel is. */
export interface GelezenUurschema extends Gelezen {
  /** Valt een venster van de sync binnen de focusmaand? Nee: `data` is leeg en `beschikbaar` zegt welk venster er is. */
  past: boolean;
  /**
   * Wat de sync heeft, als het niet past; null: geen uurschema gesynct. `perMaand`: de sync schrijft het uurschema per
   * maand (sinds 16 december 2026) en `van`/`tot` zijn de eerste en de laatste maand; anders het oude totaal over één
   * venster (alleen het laatste).
   */
  beschikbaar: { van: string; tot: string; perMaand?: boolean } | null;
  /**
   * Jury maandrun 17 december 2026, verbeterpunt 8: de maandrijen van de laatste UURSCHEMA_MAANDEN maanden t/m de
   * focusmaand (alleen de kolommen voor dag, uur, kosten, conversies en waarde). Over één maand haalt geen blok van dag
   * en dagdeel de dertig conversies (92 conversies over 28 blokken), dus stond "te weinig data" bij voorbaat vast; over
   * twaalf maanden kan er een dagdeeladvies komen, met de focusmaand als eigen kolom. Leeg: niet geladen of geen rijen.
   */
  jaar?: Rij[];
  /** De eerste maand van `jaar` (YYYY-MM). */
  jaarVan?: string;
  /** De twaalf maanden konden niet gelezen worden (een leesfout, gelogd); `jaar` is dan leeg. */
  jaarNietGelezen?: true;
}

/** Over hoeveel maanden (t/m de focusmaand) het uurschema voor een dagdeeladvies telt. Herkomst: jury maandrun 17 december 2026, verbeterpunt 8 ("uurschema over 12 maanden"). */
export const UURSCHEMA_MAANDEN = 12;

/**
 * De maandrijen van het uurschema over UURSCHEMA_MAANDEN maanden t/m de focusmaand. Alleen rijen die precies één maand
 * dekken (een oud totaal over een venster telt niet). Zuiver op de rijen; de lezer staat hieronder.
 */
export function uurschemaJaarRijen(rijen: readonly Rij[], van: string, focusMaand: string): Rij[] {
  return rijen.filter((r) => {
    const a = String(r.period_start ?? "").slice(0, 7), b = String(r.period_end ?? "").slice(0, 7);
    return a !== "" && a === b && a >= van && a <= focusMaand;
  });
}

/**
 * Het uurschema (ads_ad_schedule_performance) ALLEEN als het venster van de sync binnen de focusmaand valt
 * (period_start >= de 1e, period_end <= de laatste dag). De sync schrijft nu één venster van veertien maanden tot vandaag;
 * stap 12 gaf daarop een oordeel "in november" (jury 11 december). Past het niet, dan geen rijen en het venster dat er
 * is: "niet in deze periode beschikbaar", niet stil een ander venster.
 *
 * GEVOLG (review ronde 3, K6): op 11 december 2026 had de database voor alle 26 klanten precies één venster
 * (2025-10-01 t/m 2026-12-11), dus kreeg elke maandrun "niet in deze periode beschikbaar" in stap 12 en in de dekking
 * (jury maandrun 12 december 2026: dat lag aan onze uitvraag, niet aan Google). OPGELOST IN DE SYNC (16 december 2026):
 * het uurschema staat per maand (period_start de 1e, period_end de laatste dag of de einddatum van de sync), dus vindt
 * het filter hieronder de focusmaand zonder wijziging. Een oud totaal over het venster valt er nog steeds buiten.
 */
export async function laadUurschema(supabase: SupabaseClient, clientId: string, focusMaand: string, tot: string, max = 10_000): Promise<GelezenUurschema> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_ad_schedule_performance").select("*").eq("client_id", clientId).gte("period_start", `${focusMaand}-01`).lte("period_end", tot).order("day_of_week").order("hour_of_day").order("campaign_id").order("id").range(a, b),
    "ads_ad_schedule_performance",
    { max },
  );
  // Verbeterpunt 8: de twaalf maanden erbij, met alleen de kolommen die de samenvatting per dag en dagdeel leest.
  const jaarVan = maandPlus(focusMaand, -(UURSCHEMA_MAANDEN - 1));
  const jaarGelezen = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_ad_schedule_performance").select("id, period_start, period_end, day_of_week, hour_of_day, cost, conversions, conversions_value").eq("client_id", clientId).gte("period_start", `${jaarVan}-01`).lte("period_end", tot).order("period_start").order("id").range(a, b),
    "ads_ad_schedule_performance (twaalf maanden)",
    { max: max * UURSCHEMA_MAANDEN },
  ).then((x) => ({ ...x, fout: false }), (e: unknown) => {
    // Review 17 december 2026, punt 6: niet stil. De stap valt terug op de sectie van de focusmaand; de log en het
    // merkteken zeggen waarom het dagdeeladvies dan ontbreekt.
    console.warn(`[maand] uurschema over ${UURSCHEMA_MAANDEN} maanden niet gelezen, terug naar de focusmaand: ${e instanceof Error ? e.message : String(e)}`);
    return { rijen: [] as Rij[], afgekapt: false, fout: true };
  });
  const jaar = uurschemaJaarRijen(jaarGelezen.rijen, jaarVan, focusMaand);
  if (rijen.length > 0) return { data: rijen, afgekapt: afgekapt || jaarGelezen.afgekapt, past: true, beschikbaar: null, jaar, jaarVan, ...(jaarGelezen.fout ? { jaarNietGelezen: true } : {}) };
  const laatste = await supabase.from("ads_ad_schedule_performance").select("period_start, period_end").eq("client_id", clientId).order("period_end", { ascending: false }).limit(1);
  const r = (laatste.data ?? [])[0] as Rij | undefined;
  if (!r || !r.period_start || !r.period_end) return { data: [], afgekapt: false, past: false, beschikbaar: null };
  const lVan = String(r.period_start).slice(0, 10), lTot = String(r.period_end).slice(0, 10);
  if (lVan.slice(0, 7) !== lTot.slice(0, 7)) return { data: [], afgekapt: false, past: false, beschikbaar: { van: lVan, tot: lTot } };
  // Per maand: de vroegste maand erbij (een oud totaal van vóór 16 december begint ook op een 1e; alleen een maandrij telt).
  const eerste = await supabase.from("ads_ad_schedule_performance").select("period_start, period_end").eq("client_id", clientId).order("period_start", { ascending: true }).limit(1);
  const e = (eerste.data ?? [])[0] as Rij | undefined;
  const eVan = e?.period_start ? String(e.period_start).slice(0, 10) : lVan;
  const eTot = e?.period_end ? String(e.period_end).slice(0, 10) : lTot;
  return { data: [], afgekapt: false, past: false, beschikbaar: { van: eVan.slice(0, 7) === eTot.slice(0, 7) ? eVan : lVan, tot: lTot, perMaand: true } };
}

/**
 * De weken van het account (ads_account_weekly) met waarde, van `van` tot en met de laatste HELE week vóór het einde
 * van de focusmaand (week_start + 6 <= tot). Een week die over het einde van de maand loopt, hoort niet bij de maand:
 * zijn kosten en waarde vallen deels in de maand erna.
 */
export async function laadAccountWeken(supabase: SupabaseClient, clientId: string, van: string, tot: string): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_account_weekly").select("week_start, cost, conversions, conversions_value, clicks, impressions").eq("client_id", clientId).gte("week_start", van).lte("week_start", addDays(tot, -6)).order("week_start").order("id").range(a, b),
    "ads_account_weekly",
    { max: 1_000 },
  );
  return { data: rijen, afgekapt };
}

/**
 * De campagnes met minstens één doelgroep (ook in observatie) in ads_audience_performance_monthly van van t/m tot, voor
 * de kans "Search zonder doelgroep" (kansen.ts). Alleen de campagnenaam, alle rijen: de route laadt de doelgroepen
 * zelf met een limiet van 100 (op kosten), en uit een deel is "geen doelgroep" niet te zeggen. Null bij een leesfout of
 * een afkapping: dan is het onbekend, en komt er geen kans.
 *
 * Ook null (niet gemeten) als de sync de dimensie "audience" niet beschikbaar meldt, of als er in het venster geen
 * enkele doelgroeprij is (review ronde 3, K1). De sync leest alleen ad_group_audience_view, en alleen rijen met
 * vertoningen: doelgroepen op campagneniveau en doelgroepen zonder vertoningen ziet hij niet. Op 11 december 2026
 * hadden 10 van de 12 klanten met Search-kosten nul doelgroeprijen sinds augustus; zonder deze regel kreeg elke
 * Search-campagne van die klanten "heeft geen enkele doelgroep". Zie campagnesMetDoelgroepUit.
 */
export async function laadCampagnesMetDoelgroep(supabase: SupabaseClient, clientId: string, van: string, tot: string): Promise<Set<string> | null> {
  try {
    const { data: dim } = await supabase.from("ads_dimension_availability").select("is_available").eq("client_id", clientId).eq("dimension", "audience").maybeSingle();
    const { rijen, afgekapt } = await alleRijen<Rij>(
      (a, b) => supabase.from("ads_audience_performance_monthly").select("id, campaign_name").eq("client_id", clientId).gte("month", van).lte("month", tot).order("id").range(a, b),
      "ads_audience_performance_monthly",
      { max: MAX_RIJEN_MAANDBRON },
    );
    return campagnesMetDoelgroepUit(rijen, { afgekapt, beschikbaar: dim ? dim.is_available === true : null });
  } catch {
    return null;
  }
}

/**
 * Zuiver deel van laadCampagnesMetDoelgroep. `beschikbaar` false (de sync meldt de dimensie niet beschikbaar), een
 * afkapping of nul rijen: null, niet gemeten. Een lege verzameling zou "geen enkele campagne heeft een doelgroep"
 * betekenen, en dat zegt de data niet.
 */
export function campagnesMetDoelgroepUit(rijen: readonly Rij[], stand: { afgekapt: boolean; beschikbaar: boolean | null }): Set<string> | null {
  if (stand.afgekapt || stand.beschikbaar === false) return null;
  const namen = new Set(rijen.map((r) => String(r.campaign_name ?? "").trim()).filter(Boolean));
  return namen.size > 0 ? namen : null;
}

/** Zoveel ruwe productrijen (de duurste) krijgt stap 6 als de verrijking ontbreekt; het blad krijgt ze allemaal. */
export const MAX_PRODUCTRIJEN_RUW = 200;

/** Per niveau van het blad: hoe de dekkingsregel die invoer noemt (met de stap die hem leest). */
const DEKKING_NAAM: Partial<Record<Niveau, string>> = {
  product: "producten (stap 6)",
  zoekterm: "zoektermen (stap 7)",
  zoekwoordtype: "zoekwoorden (stap 7)",
  advertentiegroep: "advertentiegroepen (stap 1)",
  advertentie: "advertenties (stap 8)",
  doelgroep: "doelgroepen (stap 9)",
  regio: "regio's (stap 9)",
  apparaat: "apparaten (stap 10)",
  netwerk: "netwerken (stap 12)",
  dag: "uurschema (stap 12)",
  plaatsing: "plaatsingen (stap 12)",
  asset: "RSA-assets (stap 8)",
};

/**
 * De dekkingsregel uit wat het BLAD las (ronde 3): elk niveau met een afkapping wordt "deels", met het aantal rijen dat
 * werkelijk gelezen is; een uurschema dat niet in de focusmaand valt, is "niet bekeken" met het venster dat er wel is.
 * Tot 11 december hield de route een eigen lijst met limieten bij ("verspillende zoektermen 500"), los van het blad: wat
 * de lijst niet noemde (de producten per maand, 300 van 1.270), stond als gedekt.
 */
export function dekkingUitBlad(
  afgekapt: Partial<Record<Niveau, Afkapping>>,
  opties: { uurschema?: Pick<GelezenUurschema, "past" | "beschikbaar" | "data"> | null; focusMaand?: string } = {},
): Array<{ naam: string; reden: string }> {
  const uit: Array<{ naam: string; reden: string }> = [];
  for (const [niveau, a] of Object.entries(afgekapt) as Array<[Niveau, Afkapping]>) {
    const naam = DEKKING_NAAM[niveau] ?? `${niveau} (${a.bron})`;
    uit.push({ naam, reden: `deels: ${nlGetal(a.geladen)} rijen gelezen, daarna stopte de lezer${a.limiet !== null ? ` op zijn limiet van ${nlGetal(a.limiet)}` : " op zijn plafond"}; de rest niet bekeken` });
  }
  const u = opties.uurschema;
  if (u && !u.past) {
    uit.push({
      naam: "uurschema (stap 12)",
      reden: !u.beschikbaar ? "niet gesynct"
        : u.beschikbaar.perMaand
          ? `geen rijen${opties.focusMaand ? ` voor ${opties.focusMaand}` : ""}: de sync heeft het uurschema per maand van ${u.beschikbaar.van.slice(0, 7)} t/m ${u.beschikbaar.tot.slice(0, 7)} (geen vertoningen in die maand, of de maand is nog niet opgehaald)`
          : `niet in deze periode beschikbaar: de sync heeft ${u.beschikbaar.van} t/m ${u.beschikbaar.tot}${opties.focusMaand ? `, geen venster binnen ${opties.focusMaand}` : ""}`,
    });
  }
  return uit;
}

/** De sectie van stap 12 als het uurschema niet in de focusmaand valt: geen ander venster in de plaats. */
export function uurschemaNietInPeriode(focusMaand: string, beschikbaar: { van: string; tot: string; perMaand?: boolean } | null): string {
  if (beschikbaar?.perMaand) {
    return `## Ad Schedule Performance\nGeen uurschema voor ${focusMaand}: de sync heeft het uurschema per maand van ${beschikbaar.van.slice(0, 7)} t/m ${beschikbaar.tot.slice(0, 7)}, maar geen rijen voor deze maand (geen vertoningen, of de maand is nog niet opgehaald). Geef GEEN oordeel en geen advies over dagen, dagdelen of uren, en noem geen cijfers uit een andere maand.`;
  }
  return beschikbaar
    ? `## Ad Schedule Performance\nNiet in deze periode beschikbaar: de sync heeft alleen een uurschema van ${beschikbaar.van} t/m ${beschikbaar.tot}, geen venster binnen ${focusMaand}. Geef GEEN oordeel en geen advies over dagen, dagdelen of uren, en noem geen cijfers uit een ander venster.`
    : `## Ad Schedule Performance\nGeen uurschema gesynct. Geef GEEN oordeel en geen advies over dagen, dagdelen of uren.`;
}

const nlGetal = (x: number): string => x.toLocaleString("nl-NL");

// ── De benodigde tabellen die de maandanalyse nog niet las (jury maandrun 12 december 2026, punt 9) ──────────────────
//
// BENODIGD.monthly (lib/sync/volledigheid.ts) eist elke tabel van VERWACHT, en een automatische maandrun wacht op een gat
// daarin. Vier daarvan las de maandanalyse niet, terwijl de jury er een bevinding in vond: de video-, Demand Gen- en
// PMax-plaatsingen (ads_video_placements: het plaatsingenlek; Display wordt niet per plaatsing gesynct), de RSA-assets (google_ads_rsa_assets), de apparaten PER
// CAMPAGNE (alleen het accounttotaal werd gelezen) en de feedkoppeling van een campagne (shopping_merchant_id in
// ads_campaign_metadata: "of de campagne dynamisch is ... staat niet in de data" terwijl het er staat). Plus de weken per
// campagne uit ads_campaign_daily ("er is geen weekdata per campagne" terwijl de tabel de maand dekt). Hieronder de
// lezers: alleen SELECT, gepagineerd met een unieke volgorde, met `afgekapt` als ze op hun plafond stoppen. Het
// aansluiten op het blad en de prompt doet de route (een ander onderdeel). Tot dan staan de tabellen die alleen via deze
// lezers gelezen zouden worden in MAAND_LEEST_NIET (niet geëist); U7 in lib/sync/__uurschema_maand_test.ts telt alleen een
// lezer die de route AANROEPT en faalt zodra er een aangesloten is die nog in die lijst staat.

/** Plafond van de dagrijen per campagne (ads_campaign_daily): ruim boven 24 maanden maal 60 campagnes. */
export const MAX_CAMPAGNE_DAGRIJEN = 50_000;

/**
 * De dagrijen per campagne (ads_campaign_daily) van van t/m tot, gepagineerd op (date, campaign_id): de unieke sleutel
 * van de tabel (client_id, date, campaign_id). Voor de weken per campagne (wekenPerCampagne).
 */
export async function laadCampagneDagen(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_CAMPAGNE_DAGRIJEN): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_campaign_daily").select("date, campaign_id, campaign_name, campaign_type, impressions, clicks, cost, conversions, conversions_value, synced_at").eq("client_id", clientId).gte("date", van).lte("date", tot).order("date").order("campaign_id").range(a, b),
    "ads_campaign_daily",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Een week van een campagne: de som van zijn dagen, met de maandag als sleutel. */
export interface CampagneWeek {
  campagne: string;
  campagneId: string;
  /** De maandag van de week ("YYYY-MM-DD"). */
  week: string;
  /** Hoeveel dagen van de week in de rijen stonden (7: een hele week binnen het gelezen venster). */
  dagen: number;
  kosten: number;
  conversies: number;
  waarde: number;
  klikken: number;
  vertoningen: number;
}

/**
 * De weken per campagne uit de dagrijen (laadCampagneDagen). Een week die maar deels in het venster valt, staat er met
 * minder dan 7 `dagen`: de aanroeper beslist of hij hem toont (een week over het einde van de maand hoort niet bij de
 * maand). Zuiver; op campagne-id, dan week.
 */
export function wekenPerCampagne(dagRijen: readonly Rij[]): CampagneWeek[] {
  const uit = new Map<string, CampagneWeek>();
  const dagenPer = new Map<string, Set<string>>();
  for (const r of dagRijen) {
    const datum = String(r.date ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) continue;
    const id = String(r.campaign_id ?? "");
    const week = maandagVanWeek(datum);
    const sleutel = `${id}|${week}`;
    const w = uit.get(sleutel) ?? { campagne: String(r.campaign_name ?? ""), campagneId: id, week, dagen: 0, kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    w.kosten += Number(r.cost) || 0;
    w.conversies += Number(r.conversions) || 0;
    w.waarde += Number(r.conversions_value) || 0;
    w.klikken += Number(r.clicks) || 0;
    w.vertoningen += Number(r.impressions) || 0;
    const dagen = dagenPer.get(sleutel) ?? new Set<string>();
    dagen.add(datum);
    dagenPer.set(sleutel, dagen);
    w.dagen = dagen.size;
    uit.set(sleutel, w);
  }
  return [...uit.values()].sort((a, b) => a.campagneId.localeCompare(b.campagneId) || a.week.localeCompare(b.week));
}

/**
 * De video-, Demand Gen- en PMax-plaatsingen per maand (ads_video_placements) van van t/m tot, gepagineerd op
 * (month AFLOPEND, id). Display-campagnes zitten er niet in (detail_placement_view alleen voor VIDEO en DEMAND_GEN).
 * Rijen met `metrics_complete` false (de PMax-plaatsingen) hebben alleen vertoningen: Google geeft daar geen kosten of
 * conversies per plaatsing.
 *
 * Nieuwste maand eerst (review 16 december 2026): PMax geeft tot 10.000 plaatsingen per maand, dus vier maanden kunnen
 * boven het plafond komen. Oplopend viel dan de focusmaand weg en zei het blok "geen plaatsingen in de focusmaand";
 * aflopend valt de oudste maand weg.
 */
export async function laadVideoPlaatsingen(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_video_placements").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month", { ascending: false }).order("id").range(a, b),
    "ads_video_placements",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Een plaatsing opgeteld over de gelezen maanden. */
export interface PlaatsingTotaal {
  plaatsing: string;
  naam: string;
  soort: string;
  campagnes: string[];
  kosten: number;
  conversies: number;
  klikken: number;
  vertoningen: number;
  /** Alle rijen met kosten en conversies van Google (geen PMax-plaatsing met alleen vertoningen). */
  compleet: boolean;
}

/** De plaatsingen opgeteld per plaatsing, duurste eerst (dan op naam). Zuiver. */
export function plaatsingenTotaal(rijen: readonly Rij[]): PlaatsingTotaal[] {
  const uit = new Map<string, PlaatsingTotaal>();
  for (const r of rijen) {
    const plaatsing = String(r.placement ?? "");
    if (!plaatsing) continue;
    const p = uit.get(plaatsing) ?? { plaatsing, naam: String(r.display_name ?? plaatsing), soort: String(r.placement_type ?? ""), campagnes: [], kosten: 0, conversies: 0, klikken: 0, vertoningen: 0, compleet: true };
    const campagne = String(r.campaign_name ?? "");
    if (campagne && !p.campagnes.includes(campagne)) p.campagnes.push(campagne);
    p.kosten += Number(r.cost) || 0;
    p.conversies += Number(r.conversions) || 0;
    p.klikken += Number(r.clicks) || 0;
    p.vertoningen += Number(r.impressions) || 0;
    if (r.metrics_complete === false) p.compleet = false;
    uit.set(plaatsing, p);
  }
  return [...uit.values()].sort((a, b) => b.kosten - a.kosten || a.plaatsing.localeCompare(b.plaatsing));
}

/**
 * De RSA-assets per maand (google_ads_rsa_assets) van van t/m tot, gepagineerd op (month AFLOPEND, ad_id, asset_id): de
 * primaire sleutel van de tabel (client_id, month, ad_id, asset_id); de tabel heeft geen id-kolom. Nieuwste maand eerst,
 * zodat een afgekapte lezing de oudste maand verliest en niet de focusmaand.
 */
export async function laadRsaAssets(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("google_ads_rsa_assets").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month", { ascending: false }).order("ad_id").order("asset_id").range(a, b),
    "google_ads_rsa_assets",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * De assetgroepen van Performance Max per maand van van t/m tot (ads_asset_group_performance_monthly; jury maandrun 19
 * december 2026, punt 8: stap 8 had 0 tokens bij een PMax-account met tientallen rijen assetgroepen). Eén rij per groep per maand,
 * dus klein; begrensd op MAX_RIJEN_MAANDBRON met een unieke volgorde.
 */
export async function laadAssetgroepen(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_asset_group_performance_monthly").select("id, month, campaign_id, campaign_name, asset_group_id, asset_group_name, asset_group_status, impressions, clicks, cost, conversions, conversions_value").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month", { ascending: false }).order("id").range(a, b),
    "ads_asset_group_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * Voor de stille verkoopacties (data-die-er-is.ts, jury maandrun 19 december 2026, punt 8): welke van `ids` hebben een rij in
 * ads_conversion_action_monthly vanaf `van`, en de eerste maand van die tabel voor de klant. Twee begrensde SELECTs (de
 * kandidaten zijn hoogstens STIL_MAX_KANDIDATEN; per kandidaat is één rij genoeg). Null bij een leesfout: dan is geen
 * enkele actie stil (nooit een gok).
 */
export const ACTIE_RIJEN_SINDS_MAX = 5000;
export async function laadActieRijenSinds(supabase: SupabaseClient, clientId: string, ids: readonly string[], van: string): Promise<{ metRijen: Set<string>; eersteMaand: string | null } | null> {
  if (ids.length === 0) return { metRijen: new Set(), eersteMaand: null };
  const [rijen, eerste] = await Promise.all([
    supabase.from("ads_conversion_action_monthly").select("conversion_action_id").eq("client_id", clientId).in("conversion_action_id", [...ids]).gte("month", van).limit(ACTIE_RIJEN_SINDS_MAX),
    supabase.from("ads_conversion_action_monthly").select("month").eq("client_id", clientId).order("month", { ascending: true }).limit(1),
  ]);
  if (rijen.error || eerste.error) return null;
  // Op het plafond is niet te zeggen welke kandidaat GEEN rij had (de rest kan achter de grens liggen): niet getoetst, dus
  // geen enkele stille actie, nooit een gok.
  if ((rijen.data ?? []).length >= ACTIE_RIJEN_SINDS_MAX) return null;
  return {
    metRijen: new Set(((rijen.data ?? []) as Rij[]).map((r) => String(r.conversion_action_id ?? "").trim()).filter(Boolean)),
    eersteMaand: ((eerste.data ?? []) as Rij[]).map((r) => String(r.month ?? "").slice(0, 7))[0] ?? null,
  };
}

/**
 * De apparaten PER CAMPAGNE (level = 'campaign') van van t/m tot. De tegenhanger van laadApparatenAccount: tel deze
 * twee nooit bij elkaar op (dan staat het account er twee keer in). Nieuwste maand eerst, zoals de plaatsingen.
 */
export async function laadApparatenCampagne(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<Gelezen> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_device_performance_monthly").select("*").eq("client_id", clientId).eq("level", "campaign").gte("month", van).lte("month", tot).order("month", { ascending: false }).order("id").range(a, b),
    "ads_device_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** De feedkoppeling van een campagne (ads_campaign_metadata, de stand van de laatste sync). */
export interface FeedKoppeling {
  campagne: string;
  campagneId: string;
  type: string;
  /** Het Merchant Center-account achter de campagne (shopping_setting.merchant_id), of null: geen feed gekoppeld. */
  merchantId: string | null;
  feedLabel: string | null;
  prioriteit: number | null;
}

/**
 * De feedkoppeling per campagne uit ads_campaign_metadata (shopping_merchant_id, shopping_feed_label en
 * shopping_priority; migratie 135). Een Display- of remarketingcampagne met een merchant-id is dynamisch (de productfeed
 * gekoppeld): dat staat in de data. Null bij een leesfout of zonder de kolommen (migratie 135 niet gedraaid): dan is het
 * onbekend, niet "geen feed". De metadata is een stand van de actieve campagnes, geen maandreeks.
 */
export async function laadFeedKoppeling(supabase: SupabaseClient, clientId: string): Promise<FeedKoppeling[] | null> {
  try {
    const { rijen } = await alleRijen<Rij>(
      (a, b) => supabase.from("ads_campaign_metadata").select("campaign_id, campaign_name, campaign_type, shopping_merchant_id, shopping_feed_label, shopping_priority").eq("client_id", clientId).order("campaign_id").range(a, b),
      "ads_campaign_metadata",
      { max: 5_000 },
    );
    return feedKoppelingUit(rijen);
  } catch {
    return null;
  }
}

/** Zuiver deel van laadFeedKoppeling. Een lege of "0" merchant-id is geen koppeling. */
export function feedKoppelingUit(rijen: readonly Rij[]): FeedKoppeling[] {
  const tekst = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" || String(v).trim() === "0" ? null : String(v).trim());
  return rijen.map((r) => ({
    campagne: String(r.campaign_name ?? ""),
    campagneId: String(r.campaign_id ?? ""),
    type: String(r.campaign_type ?? "").toUpperCase(),
    merchantId: tekst(r.shopping_merchant_id),
    feedLabel: tekst(r.shopping_feed_label),
    prioriteit: r.shopping_priority === null || r.shopping_priority === undefined || !Number.isFinite(Number(r.shopping_priority)) ? null : Number(r.shopping_priority),
  }));
}

/** Hoeveel Catch-campagnes en merkwoorden per campagne laadMerkUitsluitingen hooguit telt (per account begrensd). */
export const MERK_UITSLUITING_CAMPAGNES_MAX = 6;
export const MERK_UITSLUITING_WOORDEN_MAX = 3;
/** Een campagne die verkeer "vangt" naast een hoofdcampagne: de naam zegt het (Catch, non-brand, generiek). */
export const VANGCAMPAGNE = /catch|non[\s_-]?brand|generi(?:c|ek)/i;

/**
 * Jury maandrun 19 december 2026, verbeterpunt 10: per vangcampagne het aantal uitsluitingen (ads_negative_keywords) met een
 * merkwoord uit haar naam (detector-catch.ts, merkWoorden), als telling (head: geen rijen over de lijn). Begrensd op
 * MERK_UITSLUITING_CAMPAGNES_MAX campagnes maal MERK_UITSLUITING_WOORDEN_MAX woorden. Null bij een leesfout: niet gemeten.
 */
export async function laadMerkUitsluitingen(supabase: SupabaseClient, clientId: string, campagnes: ReadonlyArray<{ naam: string; woorden: readonly string[] }>): Promise<Map<string, number> | null> {
  const uit = new Map<string, number>();
  try {
    for (const c of campagnes.slice(0, MERK_UITSLUITING_CAMPAGNES_MAX)) {
      let som = 0;
      for (const w of c.woorden.slice(0, MERK_UITSLUITING_WOORDEN_MAX)) {
        const { count, error } = await supabase.from("ads_negative_keywords").select("keyword_text", { count: "exact", head: true })
          .eq("client_id", clientId).eq("campaign_name", c.naam).ilike("keyword_text", `%${w.replace(/[%_\\]/g, "")}%`);
        if (error) return null;
        som += count ?? 0;
      }
      uit.set(c.naam.trim().toLowerCase(), som);
    }
  } catch {
    return null;
  }
  return uit;
}
