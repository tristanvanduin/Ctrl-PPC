"use client";

import { useEffect, useMemo, useState } from "react";
import { dbSelect } from "@/lib/data-access/client-read";
import { loadClientSettingsRij, vergeetClientSettingsRij } from "@/lib/client-settings";
import type { ReadFilter } from "@/lib/data-access/read-policy";
import { resolveChannelConversionConfig, type ChannelConversionConfig } from "@/lib/analysis/channel-conversion-config";
import { alsBronReeks, type BronReeks } from "@/lib/period/apply-period";
import { addMonths, type Month } from "@/lib/period/period-range";
import { monthsAgo } from "@/lib/reporting-date";
import { HISTORIE_JAREN } from "@/lib/api/google-vergelijking";
import { WACHT_MS, type Kanaal } from "@/lib/kanalen/beschikbaar";
import {
  HELE_HISTORIE_GELADEN_VANAF, MAANDEN_TERUG, NIET_GOOGLE, kanaalDagbron, kanaalStandUitDagen, kanaalStandUitMaanden, maandTotalenUitMaandreeks, samenvoegen,
  type KanaalStand, type NietGoogleKanaal,
} from "@/lib/period/kanaal-maanden";
import type { BlendedClientDataState } from "@/lib/use-blended-client-data";
import type { ClientHistoricalData } from "@/lib/types";

// De KPI-rij (PeriodSummary) toonde altijd Google-cijfers, ook op de Meta/LinkedIn/Alle
// kanalen-tabs -- niet "blend die niet meebeweegt" maar letterlijk het verkeerde kanaal op drie
// van de vier tabs. Deze hook berekent hetzelfde ClientHistoricalData-schema (dat comparePeriods()
// in lib/period/apply-period.ts al kent) voor Meta, LinkedIn en Microsoft, en telt alle kanalen
// samen op voor "blended" (de standaardweergave, "Alle kanalen") -- zodat client-dashboard.tsx aan
// PeriodSummary precies dezelfde vorm data kan geven, welk kanaal er ook actief is.
//
// Bewust dezelfde bron als ChannelPerformance (dbSelect, dus altijd de echte database, ook in
// demo-modus) en dezelfde conversieselectie: dag -> maand loopt via kanaalMaandenUitDagen
// (lib/analysis/channel-report-blend.ts), de ene plek waar de selectie van de klant op dagrijen
// wordt toegepast. De rekenkant staat in lib/period/kanaal-maanden.ts; hier zit alleen het laden.
//
// 22 augustus 2026: dit las tot nu toe rechtstreeks met supabase.from(), wat in demo-modus via de
// demo-mock liep -- de tegenhanger, ChannelPerformance, is in dezelfde ronde net van hetzelfde
// patroon naar dbSelect omgezet. Was dit blijven staan, dan waren de twee juist uit elkaar gaan
// lopen: de KPI-rij bovenaan de pagina met een ander cijfer dan de kaart eronder, voor exact
// dezelfde metriek.
//
// Fase 1, stap 4: de band leest Meta/LinkedIn/Microsoft uit de blended route (`route`, de hook
// lib/use-blended-client-data.ts). Die leest server-side ALLE dagrijen van de drie kanalen en vat
// ze samen met dezelfde kanaalMaandenUitDagen en dezelfde selectie (perKanaal[].maanden), met de
// nieuwste dag en de eerste volle maand erbij. De band haalde diezelfde rijen nog eens in de
// browser (36 maanden, drie verzoeken, 89,7 kB) en telde ze nog eens. Nu gaan beide door één
// wortel, kanaalStandUitMaanden (lib/period/kanaal-maanden.ts). De dagrijen-weg (fetchKanaalRijen)
// blijft als terugval: faalt de route of blijft hij WACHT_MS stil, dan rekent de band op eigen
// rijen, zoals lib/period/band-stand.ts eist.

/** Wat de band nodig heeft, voor het actieve kanaal. */
export interface ChannelPeriodData {
  /** De reeks voor de cijfers; bij "blended" de optelling van alle kanalen. Null zolang hij laadt. */
  data: ClientHistoricalData | null;
  /**
   * De losse bronnen voor de vergelijking. Bij "blended" de vier kanalen, zodat er per kanaal
   * gepaard wordt; op een kanaaltab één bron met de eerste volle maand en de laadgrens erbij (zonder
   * die bron bouwt comparePeriods er zelf een, en die kent geen van beide). Google is een maandbron:
   * daar is de eerste maand met data de start, en alleen de laadgrens gaat mee.
   */
  bronnen: BronReeks[] | null;
  /** Per niet-Google-kanaal de laatste dag met een rij, voor het venster van de band. */
  laatsteDag: Record<NietGoogleKanaal, string | null>;
  /**
   * Per niet-Google-kanaal de eerste maand die volledig geladen is; null zolang hij laadt. Uit de
   * route is dat HELE_HISTORIE_GELADEN_VANAF: die leest de hele tabel.
   */
  geladenVanaf: Record<NietGoogleKanaal, Month | null>;
  /**
   * Elk kanaal los als bron, ongeacht welk kanaal gekozen is; een kanaal ontbreekt zolang het nog
   * laadt. Dit zijn DEZELFDE objecten als in `bronnen` op "Alle kanalen", zodat de kanaalkaarten en
   * de hoofdgrafiek (bouwplan fase 3) per constructie op dezelfde maandcijfers staan als de band:
   * de som over de kanalen is het totaal van de band, en geen tweede optelling ernaast.
   */
  perKanaal: Partial<Record<Kanaal, BronReeks>>;
  /**
   * Per niet-Google-kanaal of zijn stand bekend is: uit de route zodra die er is, in de terugvalweg
   * zodra zijn rijen en de selectie binnen zijn. De band mag geen cijfers of kalendervenster tonen
   * vóór dat zo is (bandKlaar in client-dashboard.tsx).
   */
  klaar: Record<NietGoogleKanaal, boolean>;
}

// Het plafond van /api/data: PostgREST levert hooguit 1000 rijen per antwoord (max-rows), en de
// route kent geen offset. Expliciet als limit meegegeven, zodat een volle pagina herkenbaar is.
const PAGINA = 1000;

// Hoe ver terug de band laadt: 36 maanden, vanaf de eerste van de maand (Amsterdam). Eerst stond
// hier "nu min 730 dagen": op elke dag behalve de 1e begon dat midden in een maand, en die
// afgeknipte maand telde in "laatste 12 maanden tegen vorig jaar" mee alsof hij compleet was.
// Daarna 24 maanden, en dat was te kort: "Vorig jaar" tegen het jaar daarvoor loopt tot januari van
// twee jaar terug (35 maanden), en de laatste twaalf maanden schuiven mee terug zodra de data
// achterloopt. De band noemde de laadgrens dan "de data begint in" (review [5], [41]).
// MAANDEN_TERUG staat in lib/period/kanaal-maanden.ts: de kaart in de demo leest dezelfde dagrijen
// server-side (lib/demo/geo-demo-periode.ts) en hoort op dezelfde laadgrens te beginnen.

/** Een "YYYY-MM-DD" uit een rij, of "" als hij er niet is. */
const dagVan = (r: Record<string, unknown>): string => String(r.date ?? "").slice(0, 10);

// De dagrijen van een kanaal, ZONDER conversieselectie. dagbronSelect haalt alle selecteerbare
// conversievelden op; de selectie bepaalt alleen hoe ze worden opgeteld, niet welke rijen er
// komen. Stond de selectie in de effect-deps, dan werd elke tabel twee keer opgehaald: eerst met
// de standaardselectie, dan nog eens zodra client_settings binnen was.
//
// PAGINEREN OP DATUM. Eén verzoek zonder paginering gaf bij twee Meta-accounts (een rij per account
// per dag, ~1460 in twee jaar) de nieuwste 1000 rijen, en de afgeknipte oudste maand paarde als
// volle maand: +13,3% op vlakke data, met "de data begint in juni 2025" erbij (review [1]). De
// route kent alleen gte/lte en één sorteerkolom, dus keyset: nieuwste eerst, en na een volle pagina
// verder t/m de oudste dag van die pagina. Die dag kan half binnen zijn (de grens valt tussen twee
// accounts), dus hij gaat uit deze pagina en komt in de volgende in zijn geheel terug.
//
// Lukt een pagina niet, dan houdt het laden daar op en schuift `geladenVanaf` mee: de band zegt dan
// dat die maanden niet geladen zijn, in plaats van ze als nul of als start te lezen.
export async function fetchKanaalRijen(clientId: string, kanaal: NietGoogleKanaal): Promise<{ rijen: Record<string, unknown>[]; geladenVanaf: Month }> {
  const bron = kanaalDagbron(kanaal);
  const vanaf = monthsAgo(MAANDEN_TERUG);
  const rijen: Record<string, unknown>[] = [];
  let tot: string | null = null;
  for (;;) {
    const filters: ReadFilter[] = [{ op: "gte", column: "date", value: vanaf }];
    if (tot) filters.push({ op: "lte", column: "date", value: tot });
    const { data, error }: { data: Record<string, unknown>[]; error: { message: string } | null } = await dbSelect(bron.table, {
      select: bron.select, clientId, filters,
      order: { column: "date", ascending: false },
      limit: PAGINA,
    });
    // Een fout op een latere pagina: alles vóór `tot` is niet geladen, en de maand van `tot` maar
    // deels. Een fout op de EERSTE pagina: er is niets geladen, en dan ligt de laadgrens ná de
    // lopende maand. Hier las een mislukte eerste pagina als "nul rijen, dus alles geladen vanaf 36
    // maanden terug" (dbSelect geeft bij een fout data: []), en de band zei daarop "er is nog geen
    // enkele maand met data" bij een kanaal met honderden rijen, in plaats van "geen data geladen".
    // De grens blijft een maand (geen null), zodat de band hem als laadgrens kan lezen.
    //
    // Bij een latere pagina ook de rijen van de maand van `tot` weg: die maand is maar deels binnen.
    // Bleef hij staan, dan lag de eerste maand met data vóór de laadgrens, en las de band de laadfout
    // als de start van de data ("de data begint halverwege april 2025"), telde hij de halve maand als
    // een volle, en zei hij over het jaar ervoor "er is nog geen data". Nu is de eerste maand met data
    // de laadgrens, en zegt de band "de band laadt vanaf mei 2025".
    if (error) {
      console.warn(`[band] ${bron.table} voor ${clientId}: ${tot ? `pagina vóór ${tot}` : "eerste pagina"} niet geladen (${error.message})`);
      const grens = tot ? addMonths(tot.slice(0, 7), 1) : addMonths(vanaf.slice(0, 7), MAANDEN_TERUG + 1);
      return { rijen: rijen.filter((r) => dagVan(r).slice(0, 7) >= grens), geladenVanaf: grens };
    }
    if (data.length < PAGINA) {
      rijen.push(...data);
      return { rijen, geladenVanaf: vanaf.slice(0, 7) };
    }
    const oudste: string = data.reduce((m: string, r) => (dagVan(r) < m ? dagVan(r) : m), dagVan(data[0]));
    if (oudste === tot) {
      // Eén dag met 1000 of meer rijen: verder komen kan alleen met een tweede sorteersleutel, en
      // die kent de route niet. Liever een te laag totaal met een spoor dan een lus.
      // Ook hier is de maand van `oudste` maar deels binnen: zijn rijen weg, zoals bij een fout.
      rijen.push(...data);
      console.warn(`[band] ${bron.table} voor ${clientId}: meer dan ${PAGINA} rijen op ${oudste}, afgekapt`);
      const grens = addMonths(oudste.slice(0, 7), 1);
      return { rijen: rijen.filter((r) => dagVan(r).slice(0, 7) >= grens), geladenVanaf: grens };
    }
    rijen.push(...data.filter((r) => dagVan(r) !== oudste));
    tot = oudste;
  }
}

// Het opslaan van de conversieselectie (Instellingen > Meten) zit in dezelfde ClientDashboard als
// de band, en de band blijft daarbij gemount. Zonder dit seintje hield hij de oude selectie vast
// tot een herlaadbeurt, terwijl het Jaaroverzicht eronder de nieuwe toonde (review [4], [22], [40]).
const KANAALSELECTIE_OPGESLAGEN = "kanaalselectie-opgeslagen";

/**
 * Aan te roepen na het opslaan van de Meta/LinkedIn/Microsoft-selectie: de band leest opnieuw.
 * Eerst de gedeelde rij vergeten: de band leest zijn selectie uit de rijcache van
 * lib/client-settings.ts, en zonder dit kreeg hij op het seintje vijf minuten lang de oude terug.
 */
export function meldKanaalselectieOpgeslagen(clientId: string): void {
  vergeetClientSettingsRij(clientId);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(KANAALSELECTIE_OPGESLAGEN, { detail: { clientId } }));
}

/** Een kanaal zoals de band het bewaart: de stand plus tot waar terug hij geladen is. */
export type GeladenKanaal = KanaalStand & { geladenVanaf: Month };

/** Wat de band van de blended route leest: de maandreeks per kanaal en de stand van de bronnen. */
export type BandRoute = Pick<BlendedClientDataState, "perKanaal" | "dataStand" | "loading" | "error">;

export interface ChannelPeriodDataArgs {
  clientId: string;
  /** De actieve kanaaltab. "blended" = Alle kanalen (de standaardweergave). */
  channel: "google" | "meta" | "linkedin" | "microsoft" | "blended";
  /** Google's al opgehaalde data -- deze hook haalt Google nooit zelf op. */
  googleData: ClientHistoricalData | null;
  /**
   * De blended route (useBlendedClientData in client-dashboard.tsx): Meta/LinkedIn/Microsoft komen
   * uit perKanaal zodra hij er is. Bij een fout, of als hij WACHT_MS stil blijft, haalt de hook de
   * dagrijen zelf (fetchKanaalRijen).
   */
  route: BandRoute;
}

/**
 * De stand van één kanaal uit de route, of een lege stand als de route dat kanaal niet kent.
 * Geëxporteerd voor de gelijkheidstest (lib/__kanaaltab_gelijk_alle_kanalen_test.ts): die zet
 * precies deze functie op het antwoord van de echte route tegenover kanaalStandUitDagen op alle
 * dagrijen. perKanaal[].eersteDag (de start van de huidige loop, voor het tempo in de prognose)
 * gaat bewust NIET mee: de band paart op `vanaf`, de eerste volle maand sinds de eerste dag ooit.
 */
export function kanaalStandUitRoute(clientId: string, kanaal: NietGoogleKanaal, route: BandRoute): GeladenKanaal {
  const reeks = route.perKanaal?.find((k) => k.kanaal === kanaal);
  const bron = route.dataStand?.bronnen?.find((b) => b.bron === kanaal);
  // Een kanaal zonder reeks heeft geen rijen: dezelfde lege stand als kanaalStandUitDagen op [],
  // dus ook geen nieuwste dag (de route zet een kanaal zonder reeks ook niet in zijn bronnen).
  // Met reeks: de nieuwste dag uit de reeks zelf (sinds stap 3: laatsteDagUitRijen over ALLE
  // rijen, wat de eigen lezing ook gaf), of uit de bronnen van de stand bij een ouder antwoord.
  const stand = kanaalStandUitMaanden(
    clientId,
    maandTotalenUitMaandreeks(reeks?.maanden ?? []),
    reeks ? reeks.laatsteDag ?? bron?.laatsteRij ?? null : null,
    reeks?.vanaf ?? null,
  );
  return { ...stand, geladenVanaf: HELE_HISTORIE_GELADEN_VANAF };
}

/** De drie dagkanalen uit één routeantwoord, elk door kanaalStandUitRoute. */
export function kanalenUitRoute(clientId: string, route: Pick<BandRoute, "perKanaal" | "dataStand">): Record<NietGoogleKanaal, GeladenKanaal> {
  const uit = {} as Record<NietGoogleKanaal, GeladenKanaal>;
  for (const kanaal of NIET_GOOGLE) uit[kanaal] = kanaalStandUitRoute(clientId, kanaal, { perKanaal: route.perKanaal, dataStand: route.dataStand, loading: false, error: null });
  return uit;
}

/** Wat de band uit de vier kanalen bouwt; een kanaal dat nog laadt is null. */
export interface BandKanalen {
  googleData: ClientHistoricalData | null;
  meta: GeladenKanaal | null;
  linkedin: GeladenKanaal | null;
  microsoft: GeladenKanaal | null;
}

/**
 * Google's laadgrens: vanaf welke maand /api/google-ads/client-data data heeft; wat ervóór ligt is ONBEKEND, niet
 * leeg. Zonder die grens "begon" een account dat al jaren loopt op de eerste maand die er toevallig is, en zei de
 * band "de data begint in ..." en "nieuw in deze periode", of op Alle kanalen "Google Ads (sinds ...) ... liep het
 * nog niet".
 *
 * Sinds 10 december 2026 leest de route uit de database (lib/google-db/client-data-uit-db.ts) en zet hij de grens
 * zelf: de eerste maand in ads_account_monthly (`laadgrens`). Dat is waar de sync begon (24 maanden, of later zolang
 * de historie niet ingehaald is), of de echte start van een jong account; in dat laatste geval zegt de band over de
 * maanden ervóór dat hij ze niet heeft, wat ook klopt. Een antwoord zonder (de demo, een oudere route): de oude
 * grens, HISTORIE_JAREN jaar vóór het jaar van het antwoord.
 */
export function googleLaadgrens(googleData: ClientHistoricalData | null): Month | null {
  if (!googleData) return null;
  if (typeof googleData.laadgrens === "string" && /^\d{4}-\d{2}$/.test(googleData.laadgrens)) return googleData.laadgrens as Month;
  return `${googleData.currentYear - HISTORIE_JAREN}-01`;
}

/**
 * Elk kanaal één keer als bron (bouwplan fase 3): de band op "Alle kanalen", de kanaalkaarten en
 * de hoofdgrafiek lezen dezelfde objecten. Google is een maandbron zonder dagen: daar is de
 * eerste maand met data de start.
 */
export function bandPerKanaal({ googleData, meta, linkedin, microsoft }: BandKanalen): Partial<Record<Kanaal, BronReeks>> {
  const uit: Partial<Record<Kanaal, BronReeks>> = {};
  if (googleData) uit.google = alsBronReeks("google", googleData, null, googleLaadgrens(googleData));
  if (meta) uit.meta = alsBronReeks("meta", meta.data, meta.vanaf, meta.geladenVanaf);
  if (linkedin) uit.linkedin = alsBronReeks("linkedin", linkedin.data, linkedin.vanaf, linkedin.geladenVanaf);
  if (microsoft) uit.microsoft = alsBronReeks("microsoft", microsoft.data, microsoft.vanaf, microsoft.geladenVanaf);
  return uit;
}

/**
 * De reeks en de bronnen van de band voor het gekozen kanaal. Zuiver en los van de hook, zodat de
 * kerncijfers die de server al in de HTML zet (components/dashboard/band-uit-zaad.tsx) door
 * precies deze stappen gaan en niet door een tweede optelling.
 *
 * @param perKanaal bandPerKanaal van dezelfde kanalen: op "Alle kanalen" zijn de bronnen
 *   DEZELFDE objecten, zodat de kaarten en de grafiek op dezelfde maandcijfers staan.
 */
export function bandKeuze(clientId: string, channel: ChannelPeriodDataArgs["channel"], kanalen: BandKanalen, perKanaal: Partial<Record<Kanaal, BronReeks>>): Pick<ChannelPeriodData, "data" | "bronnen"> {
  const { googleData, meta, linkedin, microsoft } = kanalen;
  // Eén kanaal: de data plus één bron met zijn eerste volle maand en laadgrens. "totaal" en geen
  // kanaalnaam: de band noemt bij één bron geen kanaal (ongepaardTekst in period-summary.tsx).
  const los = (s: GeladenKanaal | null): Pick<ChannelPeriodData, "data" | "bronnen"> =>
    (s ? { data: s.data, bronnen: [alsBronReeks("totaal", s.data, s.vanaf, s.geladenVanaf)] } : { data: null, bronnen: null });
  if (channel === "google") return { data: googleData, bronnen: googleData ? [alsBronReeks("totaal", googleData, null, googleLaadgrens(googleData))] : null };
  if (channel === "meta") return los(meta);
  if (channel === "linkedin") return los(linkedin);
  if (channel === "microsoft") return los(microsoft);
  // blended: pas tonen zodra alle kanalen binnen zijn -- anders telt een half-geladen kanaal als
  // nul mee, en dat leest als "dit kanaal presteert niet" in plaats van "nog aan het laden".
  if (!googleData || !meta || !linkedin || !microsoft) return { data: null, bronnen: null };
  // De losse kanalen gaan mee, zodat de vergelijking per kanaal kan paren: een kanaal dat in de
  // vergelijkingsperiode nog niet liep, telde in de optelling anders als groei. Dezelfde objecten
  // als `perKanaal` (alle vier staan er, want alle vier de bronnen zijn binnen).
  return {
    data: samenvoegen(clientId, [googleData, meta.data, linkedin.data, microsoft.data]),
    bronnen: [perKanaal.google!, perKanaal.meta!, perKanaal.linkedin!, perKanaal.microsoft!],
  };
}

/** Per niet-Google-kanaal de laatste dag met een rij, voor het venster van de band. */
export function bandLaatsteDag({ meta, linkedin, microsoft }: BandKanalen): Record<NietGoogleKanaal, string | null> {
  return { meta: meta?.laatsteDag ?? null, linkedin: linkedin?.laatsteDag ?? null, microsoft: microsoft?.laatsteDag ?? null };
}

/** De juiste data voor de KPI-rij, gegeven het actieve kanaal. */
export function useChannelPeriodData({ clientId, channel, googleData, route }: ChannelPeriodDataArgs): ChannelPeriodData {
  // Met de klant erbij opgeslagen: bij een klantwissel tellen de kanalen van de vorige klant niet
  // meer, ook niet in de render vóór het nieuwe antwoord binnen is.
  const [geladen, setGeladen] = useState<{ clientId: string; kanalen: Partial<Record<NietGoogleKanaal, GeladenKanaal>> } | null>(null);
  // De route is te laat: na WACHT_MS zonder antwoord gaat de band zijn eigen rijen halen, zoals de
  // kanalenkiezer dat doet (lib/kanalen/beschikbaar.ts). Komt het antwoord daarna alsnog, dan telt
  // de route weer: dezelfde cijfers, en voortaan zonder eigen lezing.
  const [routeTeLaat, setRouteTeLaat] = useState(false);
  useEffect(() => {
    if (!route.loading) { setRouteTeLaat(false); return; }
    const t = setTimeout(() => setRouteTeLaat(true), WACHT_MS);
    return () => clearTimeout(t);
  }, [route.loading, clientId]);
  const routeKlaar = !route.loading && route.error === null && route.perKanaal !== null;
  // De terugvalweg: een routefout, of een route die te lang stil blijft. Niet "zolang de route nog
  // laadt": dan haalde elke paginalaad de rijen toch, en was de route voor de band voor niets.
  const terugval = route.error !== null || (route.loading && routeTeLaat);
  // Opgehoogd na het opslaan van de selectie, zodat het effect hieronder opnieuw leest. De oude
  // cijfers blijven staan tot de nieuwe binnen zijn: het is dezelfde klant, alleen anders geteld.
  const [versie, setVersie] = useState(0);
  useEffect(() => {
    const opOpslaan = (e: Event) => {
      if ((e as CustomEvent<{ clientId?: string }>).detail?.clientId === clientId) setVersie((v) => v + 1);
    };
    window.addEventListener(KANAALSELECTIE_OPGESLAGEN, opOpslaan);
    return () => window.removeEventListener(KANAALSELECTIE_OPGESLAGEN, opOpslaan);
  }, [clientId]);

  // Eén effect, op clientId en `versie` (die alleen een opgeslagen selectie ophoogt). Hier stond de
  // conversie-config als eigen state, en hadden de drie fetches [clientId, convConfig] als deps.
  // resolveChannelConversionConfig levert elke keer een NIEUW object, dus zodra client_settings
  // binnen was startten alle drie opnieuw -- ook als er niets was opgeslagen (vandaag bij elke
  // klant): 7 verzoeken per paginabezoek waar 4 volstaan.
  //
  // Altijd alle drie ophalen, ongeacht welk kanaal actief is: "blended" heeft ze alle drie nodig, en
  // tussen tabs wisselen zonder herhaald fetchen is prettiger dan per tab opnieuw laden.
  useEffect(() => {
    if (!terugval) return;
    let cancelled = false;
    // Parallel aan de dagrijen, maar een kanaal wordt pas gezet als BEIDE binnen zijn. Niet eerder:
    // tellen met de standaardselectie kan een ander getal geven dan de opgeslagen keuze (LinkedIn met
    // alleen "Lead-formulieren": 200 in plaats van 387 bij de demo), en dat getal stond dan even in
    // de KPI-rij. Een mislukte lees valt terug op de standaardselectie, net als voorheen.
    // Uit de gedeelde client_settings-rij (lib/client-settings.ts): één verzoek met de provider,
    // de huisstijl en de beurs-editie, in plaats van een eigen select channel_conversion_config.
    const config = loadClientSettingsRij(clientId)
      .then(({ data }) => resolveChannelConversionConfig((data?.channel_conversion_config ?? null) as Partial<ChannelConversionConfig> | null));
    for (const kanaal of NIET_GOOGLE) {
      Promise.all([config, fetchKanaalRijen(clientId, kanaal)]).then(([cfg, { rijen, geladenVanaf }]) => {
        if (cancelled) return;
        const stand: GeladenKanaal = { ...kanaalStandUitDagen(clientId, rijen, kanaal, cfg), geladenVanaf };
        setGeladen((g) => ({ clientId, kanalen: { ...(g?.clientId === clientId ? g.kanalen : {}), [kanaal]: stand } }));
      });
    }
    return () => { cancelled = true; };
  }, [clientId, versie, terugval]);

  // Uit de route zodra die er is: per kanaal de maandreeks door dezelfde wortel als de dagrijen.
  // Eén keer per routeantwoord (perKanaal is per ophaalronde één object): op een tab- of
  // periodewissel wordt er niets opnieuw gebouwd.
  const routePerKanaal = route.perKanaal;
  const routeStand = route.dataStand;
  const uitRoute = useMemo((): Partial<Record<NietGoogleKanaal, GeladenKanaal>> | null => {
    if (!routeKlaar) return null;
    return kanalenUitRoute(clientId, { perKanaal: routePerKanaal, dataStand: routeStand });
  }, [routeKlaar, routePerKanaal, routeStand, clientId]);

  // De route gaat voor; de eigen rijen alleen in de terugvalweg. Een kanaal dat de terugvalweg al
  // geladen had, blijft staan tot de route er is (dezelfde cijfers, andere bron).
  const kanalen = uitRoute ?? (terugval && geladen?.clientId === clientId ? geladen.kanalen : null);
  const meta = kanalen?.meta ?? null;
  const linkedin = kanalen?.linkedin ?? null;
  const microsoft = kanalen?.microsoft ?? null;

  // Elk kanaal één keer als bron, en de keuze daaruit: bandPerKanaal en bandKeuze hierboven.
  const perKanaal = useMemo(
    () => bandPerKanaal({ googleData, meta, linkedin, microsoft }),
    [googleData, meta, linkedin, microsoft],
  );
  const keuze = useMemo(
    () => bandKeuze(clientId, channel, { googleData, meta, linkedin, microsoft }, perKanaal),
    [channel, clientId, googleData, meta, linkedin, microsoft, perKanaal],
  );

  const mDag = meta?.laatsteDag ?? null;
  const lDag = linkedin?.laatsteDag ?? null;
  const msDag = microsoft?.laatsteDag ?? null;
  const laatsteDag = useMemo(() => ({ meta: mDag, linkedin: lDag, microsoft: msDag }), [mDag, lDag, msDag]);
  const mVan = meta?.geladenVanaf ?? null;
  const lVan = linkedin?.geladenVanaf ?? null;
  const msVan = microsoft?.geladenVanaf ?? null;
  const geladenVanaf = useMemo(() => ({ meta: mVan, linkedin: lVan, microsoft: msVan }), [mVan, lVan, msVan]);
  const mKlaar = meta !== null, lKlaar = linkedin !== null, msKlaar = microsoft !== null;
  const klaar = useMemo(() => ({ meta: mKlaar, linkedin: lKlaar, microsoft: msKlaar }), [mKlaar, lKlaar, msKlaar]);

  // Eén object zolang de delen dezelfde zijn: hier stond een nieuw object bij elke render, ook al
  // waren alle velden zelf gememoiseerd, en dan kan geen afnemer (de bovenkant in memo) een render
  // overslaan.
  return useMemo(() => ({ ...keuze, perKanaal, laatsteDag, geladenVanaf, klaar }), [keuze, perKanaal, laatsteDag, geladenVanaf, klaar]);
}
