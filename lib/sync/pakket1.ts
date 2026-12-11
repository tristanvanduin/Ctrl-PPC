// PAKKET 1 van het sync-advies (stap 3, 10 december 2026): wat de Google-sync erbij leest, en waar het blijft.
//
// ── WAT ─────────────────────────────────────────────────────────────────────
//
// A. Velden in vragen die de sync al stelt (0 operaties; de rekenregel: één Search- of SearchStream-verzoek is één
//    operatie, ongeacht het aantal velden of rijen, developers.google.com/google-ads/api/docs/best-practices/quotas):
//      campagne-instellingen   biedstatus (leerfase, beperkt, verkeerd ingesteld), primaire status met redenen,
//                              experiment, looptijd, locatie-instelling, Shopping-instellingen, gedeeld budget,
//                              budgetperiode en het aanbevolen budget          -> ads_campaign_metadata (kolommen)
//      meetinstellingen        auto-tagging, conversiemeting, gespreksrapportage (FROM customer, de maandvraag)
//                                                                              -> ads_account_instellingen (tabel)
//      conversieacties         het laatste signaal van de tag en de laatste conversie -> ads_conversion_actions
//      wijzigingen             wie (soort client: web, API, script, regel, Auto-Apply) -> ads_change_history
//      advertenties            beoordeling, primaire status, advertentiesterkte  -> google_ads_ad_meta
//      PMax-assets             primaire status en beoordeling                    -> ads_pmax_asset_performance
//      doelgroepen             het id van de doelgroeplijst                      -> ads_audience_performance_monthly
//      zoektermen              status (al toegevoegd of uitgesloten) en matchbron -> ads_search_terms_monthly
// B. Nieuwe vragen (elk één operatie per keer):
//      zoekwoordinventaris     wekelijks (de wekelijkse laag)                    -> ads_keyword_inventaris
//      doelgroeplijsten        wekelijks                                         -> ads_user_lists
//      productcatalogus        wekelijks, alleen bij Shopping of PMax; vervangt de prijsvraag van elke nacht
//                                                                              -> ads_shopping_products
//      PMax-zoektermen         wekelijks en elke nacht in de eerste MAANDBEGIN_DAGEN dagen van de maand, alleen bij
//                              een actieve PMax-campagne (review punt 8: de maandanalyse leest alleen de focusmaand)
//                                                                              -> ads_pmax_search_terms_monthly
//
// SCHRIJVEN. Elke stand VERVANGT, ook leeg (vervangOokLeeg; de PMax-zoektermen per venster, vervangVensterOokLeeg): de
// vragen gooien bij een fout, dus een leeg antwoord is echt leeg (Merchant Center ontkoppeld, alle lijsten weg, geen
// zoekwoorden meer). Met replaceBatch bleef dan de oude stand staan als stand van vandaag (review punt 7). De lezer
// (lib/analysis/maand-v3/sync-stand.ts) noemt een stand van meer dan twee weken oud bovendien "niet gemeten".
//
// ── QUOTUM (per nacht, 29 accounts; de kop van lib/sync/quotum.ts heeft de som) ─
//
//   zoekwoordinventaris   29 / 7 = ~4 op de weekdag, plus na een gemelde wijziging (AD_GROUP_CRITERION, AD_GROUP,
//                         CAMPAIGN): op 13 + 20 van 29 account-dagen in twee weken (SELECT op ads_change_history,
//                         de telling van de wekelijkse laag) ~1,5-2 per nacht. Samen ~6.
//   doelgroeplijsten      29 / 7 = ~4.
//   productcatalogus      ~25 accounts met Shopping- of PMax-kosten / 7 = ~4; de prijsvraag van elke nacht (tot ~25)
//                         vervalt. Netto ~-21.
//   PMax-zoektermen       één per account met een actieve PMax-campagne (op 8 december 9 klanten), op de weekdag en
//                         in de eerste 3 dagen van de maand: 9 x (1/7 + 3/30) = ~2,2 per nacht gemiddeld (op de 1e
//                         t/m 3e van de maand ~9 + ~1). Was elke nacht ~9 (review punt 8: ~-7).
//   Samen ~+16 - 25 = ongeveer -9 per nacht (van ~1.450-1.480 na de wekelijkse laag naar ~1.440-1.470). Een volle
//   nacht per account (QUOTUM_PER_ACCOUNT_VOL, lib/sync/quotum.ts): 46 -> 48 (inventaris en lijsten; de catalogus en de
//   PMax-zoektermen alleen bij Shopping of PMax, de prijsvraag viel er al buiten).
//
// ── ZONDER MIGRATIE 135 (beperkte modus, zoals 124 en 127) ───────────────────
//
// bestaandeTabellen leest per run met een SELECT (geen Google-verzoek) welke nieuwe tabellen er zijn. Een ontbrekende
// tabel: die vraag gaat niet naar Google (0 operaties), geen mislukte dataset, een logregel. De productprijzen gaan dan
// zoals vóór pakket 1 (de catalogus als prijsvraag, alleen als er productrijen zonder prijs zijn). De nieuwe KOLOMMEN
// in bestaande tabellen schrijft de sync met een terugval (lib/sync/kolom-terugval.ts): zonder 135 de oude vorm.
//
// ── PRIVACY ─────────────────────────────────────────────────────────────────
//
// Paragraaf 2.2 en 4 (beide talen) noemen de productcatalogus (niet meer "alleen het product-id en de prijs"), de
// doelgroeplijsten (soort en grootte, geen leden), de PMax-zoektermen, de meet- en campagne-instellingen en de
// beoordelingsstatus; paragraaf 7 snoeit de PMax-zoektermen zoals de andere zoektermrapporten (migratie 135 breidt
// prune_zoekterm_historie uit). BEKEND en SEGMENTEN in groep G12 van lib/juridisch/__juridisch_test.ts.
//
// Getest in lib/sync/__sync_pakket1_test.ts (nep-API, zonder en met de tabellen).

import type { SupabaseClient } from "@supabase/supabase-js";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import { foutKern } from "@/lib/api/google-ads-fout";
import type { AccountInstellingen } from "@/lib/api/google-ads";
import {
  zoekwoordStandNaarDb, doelgroeplijstNaarDb, productStandNaarDb, pmaxZoektermNaarDb,
  type ZoekwoordStand, type DoelgroeplijstStand, type ProductStand, type PmaxZoektermRij,
} from "@/lib/api/google-ads-stand";
import { normaliseerItemId } from "./productprijzen";
import { autoApplyNaarDb, autoApplyTypeTekst, type AutoApplyRegel } from "@/lib/analysis/auto-apply";

export const INVENTARIS_TABEL = "ads_keyword_inventaris";
export const LIJSTEN_TABEL = "ads_user_lists";
export const PRODUCTEN_TABEL = "ads_shopping_products";
export const PMAX_TERMEN_TABEL = "ads_pmax_search_terms_monthly";
export const INSTELLINGEN_TABEL = "ads_account_instellingen";
/** De Auto-Apply-abonnementen (migratie 141, NIET GEDRAAID; lib/analysis/auto-apply.ts). Zelfde beperkte modus als 135. */
export const AUTO_APPLY_TABEL = "ads_auto_apply_abonnementen";
export const PAKKET1_TABELLEN: readonly string[] = [INVENTARIS_TABEL, LIJSTEN_TABEL, PRODUCTEN_TABEL, PMAX_TERMEN_TABEL, INSTELLINGEN_TABEL, AUTO_APPLY_TABEL];

/** Zoveel dagen tot en met de einddatum tellen de cijfers van de productcatalogus (de vraag zelf mag geen datumsegment). */
export const PRODUCT_VENSTER_DAGEN = 30;

/**
 * Welke tabellen van migratie 135 er zijn: een SELECT met limit 1 per tabel. Ontbreekt een tabel (42P01, PGRST205),
 * dan niet; een andere fout telt als "er" (de schrijfstap zegt dan wat er mis is, en de dataset faalt eerlijk).
 */
export async function bestaandeTabellen(supabase: SupabaseClient, tabellen: readonly string[] = PAKKET1_TABELLEN): Promise<Set<string>> {
  const uit = new Set<string>();
  await Promise.all(tabellen.map(async (t) => {
    try {
      const { error } = await supabase.from(t).select("client_id").limit(1);
      if (!error || !ontbreektTabel(error)) uit.add(t);
    } catch (e) {
      if (!ontbreektTabel({ message: e instanceof Error ? e.message : String(e) })) uit.add(t);
    }
  }));
  return uit;
}

/** Heeft het account een campagne die producten toont (Shopping of Performance Max)? Alleen dan de catalogus. */
export function heeftProductcampagne(types: readonly string[]): boolean {
  return types.some((t) => /^(SHOPPING|PERFORMANCE_MAX)$/i.test(String(t ?? "").trim()));
}

/** Heeft het account een actieve Performance Max-campagne? Alleen dan de PMax-zoektermen. */
export function heeftPmax(types: readonly string[]): boolean {
  return types.some((t) => String(t ?? "").trim().toUpperCase() === "PERFORMANCE_MAX");
}

const dagTerug = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Het venster van de cijfers van de catalogus: de laatste PRODUCT_VENSTER_DAGEN tot en met `eind`. */
export function productVenster(eind: string): { van: string; tot: string } {
  return { van: dagTerug(eind, PRODUCT_VENSTER_DAGEN - 1), tot: eind };
}

/**
 * Het venster van de PMax-zoektermen: de eerste van de vorige maand tot en met `eind`. Niet meer dan we bewaren: de
 * snoeiregel (077, uitgebreid in 135) houdt de laatste twee maanden met data, en zoektermen ophalen die we daarna
 * weggooien is geen dataminimalisatie (privacy paragraaf 7; richtlijnen 2.3).
 */
export function pmaxVenster(eind: string): { van: string; tot: string } {
  const d = new Date(`${eind.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return { van: d.toISOString().slice(0, 10), tot: eind };
}

/** Per genormaliseerd product-id de prijs uit de catalogus, alleen in de valuta van het account (zie prijzenPerProduct). */
export function prijzenUitProducten(producten: ReadonlyArray<Pick<ProductStand, "itemId" | "prijs" | "valuta">>, accountValuta: string | null): Map<string, number> {
  const uit = new Map<string, number>();
  if (!accountValuta) return uit;
  for (const p of producten) {
    const id = normaliseerItemId(p.itemId);
    if (id && p.prijs !== null && p.prijs > 0 && (p.valuta ?? "").toUpperCase() === accountValuta.toUpperCase() && !uit.has(id)) uit.set(id, p.prijs);
  }
  return uit;
}

/** De prijzen uit de opgeslagen catalogus (een SELECT, geen Google-verzoek), voor een nacht waarin de catalogus niet aan de beurt is. */
export async function opgeslagenPrijzen(supabase: SupabaseClient, clientId: string, accountValuta: string | null): Promise<Map<string, number>> {
  if (!accountValuta) return new Map();
  const { data, error } = await supabase.from("ads_shopping_products").select("item_id, price, currency_code").eq("client_id", clientId).limit(50_000);
  if (error) return new Map();
  return prijzenUitProducten(((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    itemId: String(r.item_id ?? ""), prijs: r.price === null || r.price === undefined ? null : Number(r.price), valuta: r.currency_code ? String(r.currency_code) : null,
  })), accountValuta);
}

export function instellingenNaarDb(i: AccountInstellingen, clientId: string, nu: string): Record<string, unknown> {
  return {
    client_id: clientId, auto_tagging_enabled: i.autoTagging, conversion_tracking_status: i.conversieMeting,
    conversion_tracking_via_manager: i.conversieMetingViaMcc, accepted_customer_data_terms: i.klantgegevensVoorwaarden,
    call_reporting_enabled: i.gespreksrapportage, call_conversion_reporting_enabled: i.gespreksconversies,
    call_conversion_action: i.gespreksconversieActie, opgehaald_op: nu,
  };
}

export interface Pakket1Resultaat {
  name: string;
  rows: number;
  success: boolean;
  error?: string;
}

/** Wat syncPakket1 nodig heeft; alle IO ingespoten (getest met een nep-API in lib/sync/__sync_pakket1_test.ts). */
export interface Pakket1Deps {
  clientId: string;
  nu: string;
  eind: string;
  /** Welke tabellen van migratie 135 er zijn (bestaandeTabellen). */
  tabellen: ReadonlySet<string>;
  /** Of de wekelijkse laag deze eenheid nu ophaalt. */
  haalt: (eenheid: "ads_keyword_inventaris" | "ads_user_lists" | "ads_pmax_search_terms_monthly" | "ads_auto_apply_abonnementen") => boolean;
  /** De typen van de actieve campagnes (metaRaw: elke nacht alle ENABLED campagnes). */
  actieveTypen: readonly string[];
  /** De meetinstellingen uit de maandvraag van deze run, of null. */
  instellingen: AccountInstellingen | null;
  /** De catalogus als die deze run is opgehaald (in het prijzendeel van de orchestrator), anders null; en de fout. */
  producten: { rijen: ProductStand[] | null; fout: string | null; venster: { van: string; tot: string } } | null;
  google: {
    inventaris: () => Promise<ZoekwoordStand[]>;
    lijsten: () => Promise<DoelgroeplijstStand[]>;
    pmaxTermen: (van: string, tot: string) => Promise<PmaxZoektermRij[]>;
    /** De Auto-Apply-abonnementen (recommendation_subscription, één verzoek); gooit bij een fout. */
    autoApply: () => Promise<AutoApplyRegel[]>;
  };
  schrijf: {
    /** Alle rijen van de klant vervangen, ook zonder rijen (vervangOokLeeg: een stand, de vraag gooit bij een fout). */
    vervang: (tabel: string, rijen: Record<string, unknown>[]) => Promise<number>;
    /** De maanden van `van` t/m `tot` vervangen, ook zonder rijen (vervangVensterOokLeeg). */
    vervangVenster: (tabel: string, rijen: Record<string, unknown>[], van: string, tot: string) => Promise<number>;
    /** De meetinstellingen bewaren (ads_account_instellingen, één rij per klant, sleutel client_id). */
    bewaarInstellingen: (rij: Record<string, unknown>) => Promise<number>;
    /** De Auto-Apply-stand bewaren (ads_auto_apply_abonnementen, één rij per klant, sleutel client_id; ook zonder abonnementen). */
    bewaarAutoApply: (rij: Record<string, unknown>) => Promise<number>;
  };
  log?: (melding: string) => void;
}

const kern = (e: unknown) => foutKern(e instanceof Error ? e.message : String(e), 600);

/**
 * De nieuwe standen van pakket 1 (zie de kop). Per dataset een resultaat, alleen voor wat er gedaan werd: een
 * ontbrekende tabel, een eenheid die de wekelijkse laag overslaat of een account zonder PMax geeft geen rij (de
 * wekelijkse laag noteert de overgeslagen eenheden zelf, noteerLaag). Gooit nooit.
 */
export async function syncPakket1(d: Pakket1Deps): Promise<Pakket1Resultaat[]> {
  const uit: Pakket1Resultaat[] = [];
  const ontbreekt = (tabel: string) => { d.log?.(`${tabel} bestaat nog niet (migratie ${tabel === AUTO_APPLY_TABEL ? "141" : "135"}); niet opgehaald, 0 operaties`); };
  const stap = async (naam: string, fn: () => Promise<number>) => {
    try { uit.push({ name: naam, rows: await fn(), success: true }); }
    catch (e) { uit.push({ name: naam, rows: 0, success: false, error: kern(e) }); }
  };

  if (d.tabellen.has(INSTELLINGEN_TABEL)) {
    if (d.instellingen) await stap(INSTELLINGEN_TABEL, () => d.schrijf.bewaarInstellingen(instellingenNaarDb(d.instellingen!, d.clientId, d.nu)));
  } else ontbreekt(INSTELLINGEN_TABEL);

  if (!d.tabellen.has(INVENTARIS_TABEL)) ontbreekt(INVENTARIS_TABEL);
  else if (d.haalt("ads_keyword_inventaris")) {
    await stap(INVENTARIS_TABEL, async () => d.schrijf.vervang(INVENTARIS_TABEL, (await d.google.inventaris()).map((z) => zoekwoordStandNaarDb(z, d.clientId, d.nu))));
  }

  if (!d.tabellen.has(LIJSTEN_TABEL)) ontbreekt(LIJSTEN_TABEL);
  else if (d.haalt("ads_user_lists")) {
    await stap(LIJSTEN_TABEL, async () => d.schrijf.vervang(LIJSTEN_TABEL, (await d.google.lijsten()).map((l) => doelgroeplijstNaarDb(l, d.clientId, d.nu))));
  }

  // De catalogus is al opgehaald (de prijzen van de productrijen hebben hem nodig vóór het schrijven); hier alleen bewaren.
  if (d.tabellen.has(PRODUCTEN_TABEL) && d.producten) {
    const p = d.producten;
    if (p.fout) uit.push({ name: PRODUCTEN_TABEL, rows: 0, success: false, error: p.fout });
    else if (p.rijen) await stap(PRODUCTEN_TABEL, () => d.schrijf.vervang(PRODUCTEN_TABEL, p.rijen!.map((r) => productStandNaarDb(r, d.clientId, d.nu, p.venster))));
  } else if (!d.tabellen.has(PRODUCTEN_TABEL)) ontbreekt(PRODUCTEN_TABEL);

  // Auto-Apply (migratie 141): één rij per klant, ook als er niets aan staat (lege lijst = gemeten en niets; geen rij =
  // niet gemeten). Bij een fout blijft de oude rij staan; de lezer noemt een stand ouder dan twee weken niet gemeten.
  if (!d.tabellen.has(AUTO_APPLY_TABEL)) ontbreekt(AUTO_APPLY_TABEL);
  else if (d.haalt(AUTO_APPLY_TABEL)) {
    await stap(AUTO_APPLY_TABEL, async () => {
      const abonnementen = await d.google.autoApply();
      // Review K2: de typenamen zijn niet live nagekeken. Een type dat lib/analysis/auto-apply.ts niet kent, komt in de
      // log, zodat de eerste echte stand laat zien hoe "conflicterende uitsluitingen verwijderen" echt heet.
      const onbekend = [...new Set(abonnementen.map((a) => a.type).filter((t) => autoApplyTypeTekst(t) === t))];
      if (onbekend.length > 0) d.log?.(`Auto-Apply: onbekende typen (nakijken in lib/analysis/auto-apply.ts): ${onbekend.join(", ")}`);
      return d.schrijf.bewaarAutoApply(autoApplyNaarDb(abonnementen, d.clientId, d.nu));
    });
  }

  if (!d.tabellen.has(PMAX_TERMEN_TABEL)) ontbreekt(PMAX_TERMEN_TABEL);
  else if (heeftPmax(d.actieveTypen) && d.haalt(PMAX_TERMEN_TABEL)) {
    const venster = pmaxVenster(d.eind);
    await stap(PMAX_TERMEN_TABEL, async () => d.schrijf.vervangVenster(PMAX_TERMEN_TABEL, somPmaxTermen(await d.google.pmaxTermen(venster.van, venster.tot)).map((r) => pmaxZoektermNaarDb(r, d.clientId, d.nu)), venster.van, venster.tot));
  }
  return uit;
}

/** Eén rij per (maand, campagne, term): REST kan dezelfde term in één antwoord herhalen. Puur. */
export function somPmaxTermen(rijen: readonly PmaxZoektermRij[]): PmaxZoektermRij[] {
  const per = new Map<string, PmaxZoektermRij>();
  for (const r of rijen) {
    const k = `${r.maand}\u0001${r.campaignId}\u0001${r.zoekterm.toLowerCase()}`;
    const er = per.get(k);
    if (!er) { per.set(k, { ...r }); continue; }
    er.vertoningen += r.vertoningen; er.klikken += r.klikken; er.kosten += r.kosten; er.conversies += r.conversies; er.conversiewaarde += r.conversiewaarde;
  }
  return [...per.values()];
}
