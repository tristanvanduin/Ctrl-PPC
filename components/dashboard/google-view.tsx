"use client";

import { useState, memo } from "react";
import { Calendar, Target, Globe, Info, LayoutGrid, TrendingUp, Sparkles, AlertTriangle, Users, Gauge, SearchIcon } from "lucide-react";
import { countryLabel } from "@/lib/countries";
import type { UpcomingEdition } from "@/lib/fair/fair-weeks";
import type { ForecastMetric } from "@/lib/forecast";
import { Sectie, Deelkop } from "@/components/ui/sectie";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { HealthBadge } from "./health-badge";
import { ChannelViewHeader } from "./channel-view-header";
import { SearchScorecard } from "./search-scorecard";
import { PmaxScorecard } from "./pmax-scorecard";
import { DisplayScorecard } from "./display-scorecard";
import { ShoppingScorecard } from "./shopping-scorecard";
import { EventPacing } from "./event-pacing";
import { GeoCloneOverview } from "./geo-clone-overview";
import { MonthlyOverview } from "./monthly-overview";
import { FairWeeksOverview } from "./fair-weeks-overview";
import { PacingMonitor } from "./pacing-monitor";
import { MetricCards } from "./metric-cards";
import { PerformanceChart } from "./performance-chart";
import { GeoChannelMatrix } from "./geo-channel-matrix";
import { GeoMapCard } from "./geo-map-card";
import { GeoRanglijstCard, GeoRanglijstInKaart, GeoTabelLade } from "./geo-ranglijst-card";
import { CollapsiblePanel } from "@/components/ui/disclosure";
import { LadeInhoud } from "./kanaal-overzicht-nieuw";
import { PacingJaaroverzichtGoogle } from "./pacing-jaaroverzicht";
import { useGeoBreakdown } from "@/lib/geo/use-geo-breakdown";
import { VideoPerformance } from "./video-performance";
import { PmaxNetworkSplit } from "./pmax-network-split";
import { CampaignTypeSplit } from "./campaign-type-split";
import { MonthlyTrendBars } from "./monthly-trend-bars";
import { MonthlyTrendLine } from "./monthly-trend-line";
import { PmaxAssetCoverage } from "./pmax-asset-coverage";
import { VideoPlacements } from "./video-placements";
import { CampaignTable } from "./campaign-table";
import { CreativePerformance } from "./creative-performance";
import { CreativeDeepDive } from "./creative-deep-dive";
import { SearchTermsTable } from "./search-terms-table";
import { ForecastTable, ForecastSummaryTiles } from "./forecast-table";
import { BudgetScenario } from "./budget-scenario";
import { AudienceSplit } from "./audience-split";
import { GoogleRaster } from "./kanaal-raster";
import { kanaalIdsUitTekst } from "@/lib/indeling/kanaal-catalogus";

// De Google-weergave, geëxtraheerd uit client-dashboard.tsx (was daar 1.070 van de 1.070 regels
// gedeeld met Meta, LinkedIn en blended). Zelfde verdeling als Meta en LinkedIn al hadden:
// GoogleView voor Overzicht, GoogleCampagnes voor Campagnes, GoogleForecast voor Prognose — zie
// de kop van meta-view.tsx, die letterlijk zegt "dezelfde verhuizing die bij Google al gedaan
// was". Deze drie namen zijn de vierde kant van diezelfde verdeling.
//
// PUUR VERPLAATST, GEEN GEDRAGSWIJZIGING. Elke sectie, elke kaart, elke voorwaarde staat er
// zoals hij in client-dashboard.tsx stond. Alleen de bronnen van client.id, clientData,
// countryFilter, tijdas en upcomingEdition zijn props geworden in plaats van closures over de
// staat van de oudercomponent — dat is wat een los bestand nodig heeft, niet een keuze over
// wat het scherm doet.
//
// DASHBOARD-INDELINGEN FASE 7. Met een eigen indeling voor dit tabblad (de prop `indeling`, een
// rastertekst) tekent GoogleRaster (kanaal-raster.tsx) de blokken in een raster; met de standaard
// (null) staat hieronder de JSX van altijd, ongewijzigd. De merktekens {/* kblok-oud:<id> */} en
// {/* kblok-nieuw:<id> */} staan voor elk blok van de standaard: lib/indeling/kanaal-catalogus.ts
// (KANAAL_STANDAARD) wordt ertegen gelegd. De beursmodus blijft vast; alleen Account Health volgt daar
// de lijst.

// De as-keuze bij de prestatiekaart, alleen gebruikt door GoogleView (bij een events-klant met
// een aankomende editie). Stond als losse functie in client-dashboard.tsx; had daar maar één
// aanroeper en die aanroeper verhuist nu mee.
function TijdasKeuze({ value, onChange }: { value: "beurs" | "maand"; onChange: (v: "beurs" | "maand") => void }) {
  // Label generiek ("event" i.p.v. "beurs"): de onderliggende data (client_settings.rai_events,
  // lib/events/standard-b2c-events.ts) ondersteunt al elk type moment (beurs, Black Friday, ...),
  // alleen deze knoptekst was nog beurs-specifiek getaald. Interne waarden ("beurs"/"maand")
  // blijven ongewijzigd -- dat raakt client-dashboard.tsx en de props hieronder, puur een
  // implementatiedetail zonder zichtbare betekenis.
  const opties: { id: "beurs" | "maand"; label: string }[] = [
    { id: "beurs", label: "Weken tot event" },
    { id: "maand", label: "Maanden" },
  ];
  return (
    <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5">
      {opties.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
            value === o.id ? "bg-brand-blue text-white" : "text-muted-foreground hover:text-brand-blue-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface GoogleViewProps {
  clientId: string;
  geoClone: string | null;
  edition: UpcomingEdition | null;
  /** Alleen bepalend voor het bijschrift en de kanaalmix-verdieping bij Markten. */
  meerdereKanalen: boolean;
  detectedCountries: string[] | undefined;
  countryFilter: string | null;
  onCountryFilterChange: (value: string | null) => void;
  tijdas: "beurs" | "maand";
  onTijdasChange: (value: "beurs" | "maand") => void;
  /** De schakelaar "Nieuwe weergave" staat aan: de herschikte, ingekorte opbouw (bouwplan fase 5).
   *  Uit rendert dit tabblad precies wat het altijd renderde. */
  nieuw?: boolean;
  indeling?: string | null;
}

/** De Overzicht-tab voor Google Ads. */
function GoogleViewRuw({
  clientId, geoClone, edition, meerdereKanalen, detectedCountries,
  countryFilter, onCountryFilterChange, tijdas, onTijdasChange, nieuw = false, indeling = null,
}: GoogleViewProps) {
  const beursAs = edition !== null && tijdas === "beurs";
  // Eén hook-aanroep: GeoMapCard en GeoRanglijstCard staan in de nieuwe 2x2-indeling niet meer
  // naast elkaar maar boven/onder in dezelfde kolom (17.41 -- "als we deze in het gat plaatsen
  // kan de geo map breder"), en moeten nog steeds dezelfde metric-keuze en VS-drilldown delen.
  const geo = useGeoBreakdown({ clientId, channel: "google", enabled: !geoClone });
  // Feedback: "Jaaroverzicht-kaartjes klikbaar maken, dan de maandresultaten van dat element
  // tonen." MetricCards en PerformanceChart tonen al dezelfde vier metrics (Conversies/Omzet/
  // ROAS/CPA) naast elkaar; PerformanceChart had zijn metric-keuze als eigen interne state, dus
  // een klik op een kaartje kon 'm niet aansturen. Hier opgetild zodat beide dezelfde selectie
  // delen -- geen nieuwe grafiek nodig, alleen een gedeelde staat.
  const [jaaroverzichtMetric, setJaaroverzichtMetric] = useState<ForecastMetric>("conversions");

  // De kopkaart en het landfilter, één keer gemaakt: beide weergaven tonen dezelfde twee, de nieuwe
  // zet de kopkaart alleen achter "Over dit tabblad".
  const kop = (
      <ChannelViewHeader
        icon={<SearchIcon className="w-5 h-5 text-brand-blue-ink" />}
        title="Google Ads"
        geoClone={geoClone}
        status={{ kind: "connected" }}
        blurb={
          geoClone
            ? <>Cijfers hieronder zijn <strong>her-geaggregeerd per beurs</strong> ({geoClone}) uit de campagnes waarvan de naam bij deze beurs hoort.</>
            : <>Account-brede Google Ads-cijfers: kerncijfers, pacing, maandverloop, scorecards per campagnetype (Search, Performance Max, Shopping, Display) en de campagnes zelf.</>
        }
        delivers={["Scorecard per campagnetype", "Zoektermen en ad groups die weglekken", "Doelgroepsignalen", "Video & placements", "Advertenties en creative-vermoeidheid"]}
        analysesHint={
          meerdereKanalen
            ? <>De Google-analyses (maand-SOP, signalen) draai je via het tabblad <strong>Analyses</strong> → Google.</>
            : <>De Google-analyses (maand-SOP, signalen) draai je via het tabblad <strong>Analyses</strong>.</>
        }
      />
  );
  const landfilter = detectedCountries && detectedCountries.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <Globe className="w-3.5 h-3.5 text-muted-foreground" />
              <button
                onClick={() => onCountryFilterChange(null)}
                className={`px-2.5 py-1 text-micro font-medium rounded-md transition-colors ${
                  countryFilter === null ? "bg-brand-orange text-white" : "bg-orange-50 text-muted-foreground hover:text-brand-gray"
                }`}
              >
                Alle landen
              </button>
              {detectedCountries.map((code) => (
                <button
                  key={code}
                  onClick={() => onCountryFilterChange(countryFilter === code ? null : code)}
                  className={`px-2.5 py-1 text-micro font-medium rounded-md transition-colors ${
                    countryFilter === code ? "bg-brand-orange text-white" : "bg-orange-50 text-muted-foreground hover:text-brand-gray"
                  }`}
                >
                  {countryLabel(code)}
                </button>
              ))}
            </div>
          );
  const rasterIds = kanaalIdsUitTekst("google", indeling);
  if (rasterIds !== null && !geoClone) return <GoogleRaster clientId={clientId} ids={rasterIds} edition={edition} meerdereKanalen={meerdereKanalen} countryFilter={countryFilter} onCountryFilterChange={onCountryFilterChange} tijdas={tijdas} tijdasKeuze={edition && <TijdasKeuze value={tijdas} onChange={onTijdasChange} />} nieuw={nieuw} geo={geo} kop={kop} landfilter={landfilter} />;

  // ── DE NIEUWE WEERGAVE (bouwplan fase 5) ─────────────────────────────────────────────────────
  //
  // Dezelfde blokken, herschikt en ingekort, zoals op "Alle kanalen" (cross-channel-view.tsx) en de
  // andere kanaaltabbladen (kanaal-overzicht-nieuw.tsx). Per element van de elementtabel:
  //
  //   63  de kopkaart van het tabblad          onderaan achter "Over dit tabblad"
  //   56  het landfilter                       blijft, bovenaan
  //   64  Account Health                       score, oordeel, zwakste factor en kritieke signalen
  //                                            open; radar en factoren achter "Toon onderbouwing"
  //                                            (open bij een rode score)
  //   46  PacingMonitor (de ringen)            de twee ringen met hun oordeel open; tempo, wat er
  //                                            nodig is en de landing achter een knop (open als
  //                                            een van beide sterk achterloopt)
  //   66  maand- of beursweergave met keuze    blijft, met dezelfde keuzeknop; de beursweergave
  //                                            compact: "deze week" open, de strook achter een knop
  //   71  vier jaarkaarten en de grafiek       Pacing & jaaroverzicht met de lade "Verloop en prognose"
  //   53  de zes landentegels                  de totaalrij van "Toon als tabel" in de wereldkaart
  //   51  de ranglijst onder de projectie      naast de projectie
  //   54  de tabel per land                    "Toon als tabel" in de voet van de wereldkaart
  //   55  land x kanaal                        blijft in de voet van de wereldkaart, achter zijn knop
  //   68  de ring per campagnetype             blijft, open
  //   67  CPA-lijn en conversiestaven          achter een klik: de hoofdgrafiek bovenaan toont ze
  //                                            samen; los blijven ze er voor het landfilter
  //   70  waar het budget landt                achter een klik
  //
  // De beursmodus (een gekozen beurs: EventPacing en GeoCloneOverview, element 73) is in beide
  // weergaven dezelfde: daar valt niets in te korten zonder de beurscijfers te raken.
  if (nieuw && !geoClone) {
    return (
      <>
        {landfilter}
        {/* De markten bovenaan, zoals op Alle kanalen en in de vertrouwde weergave: op verzoek van de
            eigenaar weer hoog. De kaart heeft een eigen kop. */}
        {/* kblok-nieuw:geo */}
        <GeoMapCard
          state={geo}
          naast={<GeoRanglijstInKaart state={geo} naast />}
          voet={
            <>
              <GeoTabelLade state={geo} />
              {meerdereKanalen ? <GeoChannelMatrix clientId={clientId} /> : null}
            </>
          }
        />
        <Sectie
          icoon={<Target className="w-4.5 h-4.5 text-brand-blue-ink" />}
          titel="Gezondheid en pacing"
          uitleg="Elk blok zegt in zijn kop welk venster het gebruikt: het kalenderjaar, de lopende maand of een eigen venster."
        >
          {/* `items-start`: de twee kaarten rekken elkaar niet op. De grens van 1800 px is die van de
              vertrouwde weergave (zie de toelichting bij de hero hieronder). Ongelijk mag: Account
              Health groeit met het aantal anomalieën (zie kanaal-overzicht-nieuw.tsx). */}
          <div className="grid grid-cols-1 items-start gap-4 min-[1800px]:grid-cols-2" data-rij-ongelijk="Account Health groeit met het aantal anomalieën; rekken zette dat verschil als wit onder Pacing">
            {/* kblok-nieuw:gezondheid */}
            <HealthBadge clientId={clientId} samenvatten />
            {/* In een eigen div met automatische hoogte: de pacingkaart is `h-full`. */}
            {/* kblok-nieuw:pacing */}
            <div><PacingMonitor clientId={clientId} countryFilter={countryFilter} edition={edition} stapelSmal samenvatten /></div>
          </div>

          {/* kblok-nieuw:maandprestaties */}
          <Deelkop
            icoon={<Calendar className="w-4 h-4 text-brand-blue-ink" />}
            titel={
              (beursAs ? "Prestaties richting de beurs" : "Maandprestaties")
              + (countryFilter ? ` — ${countryLabel(countryFilter)}` : "")
            }
            uitleg={beursAs
              ? `Per week: hoeveel weken zijn we van ${edition!.eventName} en lopen we op schema?`
              : "Per maand: waar staan we en wat is de trend?"}
            actie={edition && <TijdasKeuze value={tijdas} onChange={onTijdasChange} />}
          />
          {beursAs
            ? <FairWeeksOverview clientId={clientId} countryFilter={countryFilter} edition={edition!} compact />
            : <MonthlyOverview clientId={clientId} countryFilter={countryFilter} />}

          {/* kblok-nieuw:jaaroverzicht */}
          <PacingJaaroverzichtGoogle clientId={clientId} countryFilter={countryFilter} titelToevoeging={countryFilter ? countryLabel(countryFilter) : undefined} />

        </Sectie>

        {/* kblok-nieuw:verdeling */}
        <Sectie
          icoon={<TrendingUp className="w-4.5 h-4.5 text-brand-blue-ink" />}
          titel="Verdeling"
          uitleg="Waar de spend naartoe ging, binnen de gekozen periode"
        >
          {/* De verdeling als regel open, de ringen achter een knop (zie CampaignTypeSplit). */}
          <CampaignTypeSplit clientId={clientId} samenvatten />
        </Sectie>

        <Sectie
          icoon={<LayoutGrid className="w-4.5 h-4.5 text-brand-blue-ink" />}
          titel="Detail op aanvraag"
          uitleg="De cijfers achter de grafiek en de tegels bovenaan. Dicht tot je erom vraagt; de pagina onthoudt wat je open liet."
        >
          {/* kblok-nieuw:verloop */}
          <CollapsiblePanel
            id="google-nieuw-verloop"
            compact
            title={countryFilter ? `CPA en conversies per maand — ${countryLabel(countryFilter)}` : "CPA en conversies per maand"}
            uitleg="Als twee eigen grafieken; de grafiek bovenaan toont ze samen."
            icon={<TrendingUp className="w-4 h-4 text-brand-blue-ink" aria-hidden />}
            meta={<Vensterlabel soort="periode" />}
            defaultOpen={false}
          >
            <LadeInhoud>
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                <MonthlyTrendLine clientId={clientId} countryFilter={countryFilter} />
                <MonthlyTrendBars clientId={clientId} countryFilter={countryFilter} />
              </div>
            </LadeInhoud>
          </CollapsiblePanel>
          {/* kblok-nieuw:video */}
          <CollapsiblePanel
            id="google-nieuw-video"
            compact
            title="Waar het budget landt"
            subtitle="video en placements"
            icon={<LayoutGrid className="w-4 h-4 text-brand-blue-ink" aria-hidden />}
            // Het venster van VideoPerformance en VideoPlacements, die er open zelf ook mee openen.
            meta={<Vensterlabel soort="vast" venster="laatste 180 dagen" />}
            defaultOpen={false}
          >
            <LadeInhoud>
              <VideoPerformance clientId={clientId} />
              <VideoPlacements clientId={clientId} />
            </LadeInhoud>
          </CollapsiblePanel>
          {/* kblok-nieuw:over */}
          <CollapsiblePanel
            id="kanaal-nieuw-over"
            compact
            title="Over dit tabblad"
            uitleg="De koppeling, wat dit kanaal levert en waar de analyses staan."
            icon={<Info className="w-4 h-4 text-brand-blue-ink" aria-hidden />}
            standVanNu
            defaultOpen={false}
          >
            <LadeInhoud>{kop}</LadeInhoud>
          </CollapsiblePanel>
        </Sectie>
      </>
    );
  }

  return (
    <>
      {/* Zelfde kaart als Meta/LinkedIn (ChannelViewHeader, gebouwd "zodat ze dezelfde opbouw als
          de Google-weergave hebben" -- maar Google zelf gebruikte hem nooit. Toegevoegd 22 augustus
          2026 (feedback: "alle kanalen moeten een zelfde layout hebben... de structuur en layout
          moet exact hetzelfde voelen") zodat alle drie kanalen met dezelfde kop-kaart openen. */}
      {/* kblok-oud:over */}
      {kop}

      {geoClone && (rasterIds === null || rasterIds.includes("gezondheid")) && <HealthBadge clientId={clientId} />}

      {geoClone ? (
        // Beurs gekozen: her-geaggregeerd beursoverzicht (uit campagnedata) i.p.v. de
        // account-brede kaarten, die niet per beurs te splitsen zijn.
        <>
          {/* Event-relatieve pacing: opbouw tot nu vs dezelfde afstand tot de vorige editie. */}
          <EventPacing clientId={clientId} geoClone={geoClone} />
          <GeoCloneOverview clientId={clientId} geoClone={geoClone} />
        </>
      ) : (
        <>
          {/* Country filter for dashboard (only if multi-country) */}
          {landfilter}

          {/* DE OPENER (23 augustus 2026, teruggezet): 50/50, Account Health naast de wereldkaart --
              expliciete correctie op de eerdere 5/7-donut/kaart-indeling van vandaag, die de kaart
              te ver van Account Health had gezet. Zelfde 2-koloms opbouw als de oorspronkelijke
              Google-opener: links Health + Pacing + campagnetype-donut + CPA-lijn, rechts de kaart +
              ranglijst + maandstaven. Meta en LinkedIn krijgen dezelfde 50/50-indeling (health naast
              kaart), zie meta-view.tsx/linkedin-view.tsx. */}
          {/* ASYMMETRISCHE HERO: Account Health naast de wereldkaart, Pacing eronder door.

              Wat er mis was met losse rastercellen (Health naast kaart, Pacing naast donut):
              cellen in dezelfde rij worden even hoog. De wereldkaart is inhoudelijk hoger dan
              Account Health, dus werd Health tot diens hoogte opgerekt -- een halflege kaart, hoe
              je de resthoogte binnenin ook verdeelt.

              Wat er mis was met Health over de volle breedte: dan is hij "te breed uitgestrekt" --
              drie stukken over 1580px is geen dichte strook meer maar een dunne band.

              Dit is de derde vorm, en de enige die allebei vermijdt. Twee KOLOMMEN met elk precies
              één aangewezen opvanger (`flex-1` om de kaart heen, de kaart zelf `h-full`). De
              kolommen zijn even hoog, de verdeling erbinnen niet: links houdt Account Health zijn
              eigen hoogte en pakt Pacing alles wat overblijft, rechts houdt de donut zijn hoogte en
              pakt de wereldkaart de rest. Pacing loopt daardoor van onder Health tot onderaan de
              kolom -- langs de onderkant van de kaart en langs de donut ernaast.

              Dat Pacing de opvanger is en niet Health, is geen willekeur: zes blokken met een ring
              en een percentage worden leesbaarder van hoogte. Een radar en een score-uitsplitsing
              worden dat niet -- die worden alleen maar verder uit elkaar getrokken.

              EN WAAROM DE GRENS OP 1800px LIGT EN NIET OP `xl` (1280px). Account Health zet zijn
              drie stukken pas naast elkaar vanaf 672px KAARTBREEDTE; daaronder staat hij gestapeld
              en is hij 625 tot 652px hoog in plaats van ~330px. Een hero-kolom haalt die 672px pas
              bij een venster van 1792px, en dat is nagemeten en niet gerekend. Twee dingen
              zitten in die som die je makkelijk vergeet: een container-query meet de CONTENT-box,
              dus de `p-5` van de kaart (2x20px) telt niet mee -- de kaart moet 712px breed zijn om
              672px container te hebben. En de kolom is (venster - 256 zijbalk - 48 pagina-padding
              - 48 main-padding - 16 tussenruimte) / 2. Op een venster van 1700px is de kaart 674px
              en stond Health dus nog gestapeld, precies wat deze grens moest voorkomen. Tussen 1280 en 1800 stond Health dus gestapeld naast
              een wereldkaart die door de smalle kolom juist LAGER werd -- 652 tegen 635, en dan
              1086 tegen 635 zodra Pacing eronder kwam: een gat van 400px in de kaart. Onder 1800px
              is de hero daarom één kolom: elke kaart op zijn natuurlijke hoogte, en dan valt er per
              definitie niets te overbruggen. */}
          {/* ÉÉN KOP VOOR DE BLOKKEN MET EEN VAST VENSTER (bouwplan fase 2). Account Health, Pacing,
              de maand- of beursweergave en het jaaroverzicht gaan over het kalenderjaar; de
              wereldkaart over 180 dagen. De hero en de landencijfers stonden los boven de eerste
              sectiekop, en tussen de beurs en het jaaroverzicht stond de grafiekenrij, die de
              periodekiezer hoort te volgen. Wie de periode verzette zag de halve pagina stilstaan
              zonder te kunnen zien waarom.

              Nu staan de blokken die NIET meebewegen bij elkaar onder één kop die dat zegt, en
              zegt elk blok in zijn kop welk venster het gebruikt (Vensterlabel). Wat een eigen
              sectie was, is hier een deel met dezelfde titel, hetzelfde bijschrift en dezelfde
              keuzeknop (Deelkop); er is niets weg. De indeling van de hero zelf is ongewijzigd. */}
          <Sectie
            icoon={<Target className="w-4.5 h-4.5 text-brand-blue-ink" />}
            titel="Jaar, beurs en markten"
            uitleg="Vaste vensters: het kalenderjaar, de beurs en waar het verkeer vandaan komt. Deze blokken volgen de periodekiezer niet; elk zegt in zijn kop welk venster het gebruikt."
          >
            {/* `items-start` vanaf 1800 px (10 december 2026): de wereldkaart heeft de landenlijst nu
                  ERNAAST in plaats van eronder (zoals in de nieuwe weergave) en is daardoor ~420 px hoog
                  in plaats van ~850. Met stretch werd hij dan als cel opgerekt tot de hoogte van
                  gezondheid en pacing samen: wit onderin. Elke kolom op zijn eigen hoogte. */}
            <div className="grid grid-cols-1 gap-4 min-[1800px]:grid-cols-2 min-[1800px]:items-start" data-rij-ongelijk="Health en de wereldkaart met landenlijst: rekken gaf Health ruim 140 px wit">
              <div className="flex flex-col gap-4">
                {/* kblok-oud:gezondheid */}
                <HealthBadge clientId={clientId} />
                {/* kblok-oud:pacing */}
                <div className="flex flex-1 flex-col">
                  <PacingMonitor clientId={clientId} countryFilter={countryFilter} edition={edition} />
                </div>
              </div>

              <div className="flex flex-col gap-4">
                {/* De opvanger van de rechterkolom, voor het geval links de hoogste is (smalle
                    schermen, waar Account Health gestapeld staat). De landenranglijst hangt in deze
                    kaart: die balken horen bij de projectie en vullen hem met inhoud. De
                    land x kanaal-matrix alleen bij meerdere kanalen -- met één kanaal is het een
                    landentabel met één kolom, precies wat de kaart al toont. */}
                {/* kblok-oud:geo */}
                <div className="flex flex-1 flex-col">
                  <GeoMapCard
                    state={geo}
                    naast={<GeoRanglijstInKaart state={geo} naast />}
                    verdieping={meerdereKanalen ? <GeoChannelMatrix clientId={clientId} /> : undefined}
                  />
                </div>
              </div>
            </div>

            {/* De landencijfers direct onder de hero: ze horen bij de wereldkaart erboven ("waar
                komt het vandaan" / "wat leverde het per land op"), en stonden een scherm verderop. */}
            <GeoRanglijstCard state={geo} zonderBalken />

            {/* DE BEURS EERST, DAN HET JAAROVERZICHT, DAARNA PAS DE GRAFIEKENRIJ. De beurs draagt de
                vraag van het tabblad -- lopen we op schema -- en die stel je als eerste; het
                jaaroverzicht zegt waar dat het jaar brengt. Beide zijn jaarblokken en staan sinds
                fase 2 direct onder elkaar; de grafiekkaarten volgen de gekozen periode en staan
                eronder in hun eigen sectie. Dezelfde volgorde op alle vier de tabbladen, zodat een
                tabwissel niets verplaatst. */}

            {/* kblok-oud:maandprestaties */}
            <Deelkop
              icoon={<Calendar className="w-4 h-4 text-brand-blue-ink" />}
              titel={
                (beursAs ? "Prestaties richting de beurs" : "Maandprestaties")
                + (countryFilter ? ` — ${countryLabel(countryFilter)}` : "")
              }
              uitleg={beursAs
                ? `Per week: hoeveel weken zijn we van ${edition!.eventName} en lopen we op schema?`
                : "Per maand: waar staan we en wat is de trend?"}
              actie={edition && <TijdasKeuze value={tijdas} onChange={onTijdasChange} />}
            />
            {beursAs
              ? <FairWeeksOverview clientId={clientId} countryFilter={countryFilter} edition={edition!} />
              : <MonthlyOverview clientId={clientId} countryFilter={countryFilter} />}

            {/* Het jaaroverzicht direct bij de andere jaarblokken. Het stond tot fase 2 onder de
                grafiekenrij; die volgt nu de periode en heeft hieronder zijn eigen sectie. */}
            {/* kblok-oud:jaaroverzicht */}
            <Deelkop
              icoon={<Target className="w-4 h-4 text-brand-blue-ink" />}
              titel={countryFilter ? `Jaaroverzicht 2026 — ${countryLabel(countryFilter)}` : "Jaaroverzicht 2026"}
              uitleg="Jaardoelen vs bijgestelde prognose op basis van weektrend"
              venster={<Vensterlabel soort="jaar" />}
            />
            <MetricCards clientId={clientId} countryFilter={countryFilter} selected={jaaroverzichtMetric} onSelect={setJaaroverzichtMetric} />
            <PerformanceChart clientId={clientId} countryFilter={countryFilter} metric={jaaroverzichtMetric} onMetricChange={setJaaroverzichtMetric} />
          </Sectie>

          {/* DRIE GRAFIEKKAARTEN OP EEN RIJ vanaf xl. Tot 10 december 2026 vulden de lijn en de staven
              de hoogte van de ringenkaart ernaast op (`flex-1` zonder grens), en die had twee ringen
              van 180 px onder elkaar: op een laptop van 1280x720 vulde deze ene rij het hele scherm.
              Nu staan de ringen klein en naast elkaar, is de kop van de ringenkaart even hoog als die
              van de grafieken, en groeit een grafiekvlak hoogstens GRAFIEK_GROEI_MAX mee: de rij rekt
              weer (gelijke onderkanten) zonder dat iets schermhoog wordt.
              Tussen lg en xl (1024 tot 1279 px, een laptop van 1536 px op 150%) was een derde te smal
              voor twee ringen naast elkaar (237 px): ze vielen weer onder elkaar en de kaart was 597
              px hoog. Daar staan de grafieken nu met z'n tweeën en de ringenkaart over de volle
              breedte eronder, met de legenda naast de ringen. De cel is zelf een raster (`grid`), zodat
              de kaart erin rekt zonder `h-full`. check-kaarthoogte.mjs meet hoogte, loze ruimte en
              rafelige rijen op vijf laptopmaten. */}
          <Sectie
            icoon={<TrendingUp className="w-4.5 h-4.5 text-brand-blue-ink" />}
            titel={countryFilter ? `Verloop en verdeling — ${countryLabel(countryFilter)}` : "Verloop en verdeling"}
            uitleg="CPA en conversies per maand binnen de gekozen periode, en waar de spend naartoe ging"
          >
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
              {/* kblok-oud:verloop */}
              <MonthlyTrendLine clientId={clientId} countryFilter={countryFilter} />
              <MonthlyTrendBars clientId={clientId} countryFilter={countryFilter} />
              {/* kblok-oud:verdeling */}
              <div className="grid lg:col-span-2 xl:col-span-1"><CampaignTypeSplit clientId={clientId} /></div>
            </div>
          </Sectie>

          {/* Feedback punt 29+31: PmaxNetworkSplit was hier al gemarkeerd als PMax-only ("ze
              bestaan alleen bij Performance Max"), maar stond toch op Overzicht i.p.v. onder de
              Campagnes-tab se PERFORMANCE_MAX-selectie. Verhuisd naar GoogleCampagnes, in de
              Scorecard-sectie naast PmaxAssetCoverage -- exact hetzelfde argument dat destijds al
              voor PmaxAssetCoverage gold: een PMax-specifieke structuurvraag hoort bij de andere
              PMax-structuurvraag, niet als losse kaart op de algemene Overzicht-pagina.

              Video (VideoPerformance/VideoPlacements) blijft bewust hier staan: video-/Demand
              Gen-campagnes hebben in de echte data een eigen campaign_type ("VIDEO") dat niet
              voorkomt in CAMPAGNE_TYPES hieronder (die vier zijn gemeten tegen
              ads_campaign_impression_share, een andere tabel, en dekken alleen SEARCH/
              PERFORMANCE_MAX/SHOPPING/DISPLAY). Een vijfde tab toevoegen voor uitsluitend video
              is een eigen ontwerpvraag -- welke tabs verder nog meeveranderen (Scorecard,
              CampaignTable-filter, Zoektermen) -- die niet stilzwijgend hier meegenomen wordt. */}
          {/* kblok-oud:video */}
          <Sectie
            icoon={<LayoutGrid className="w-4.5 h-4.5 text-brand-blue-ink" />}
            titel="Waar het budget landt"
            bijschrift="Video en placements"
          >
            <VideoPerformance clientId={clientId} />
            <VideoPlacements clientId={clientId} />
          </Sectie>
        </>
      )}
    </>
  );
}

interface GoogleCampagnesProps {
  clientId: string;
  geoClone: string | null;
  countryFilter: string | null;
  onCountryFilterChange: (value: string | null) => void;
}

// campaign_type-waarden zoals ze echt in ads_campaign_impression_share staan (nagemeten
// 15 augustus 2026): SEARCH, PERFORMANCE_MAX, SHOPPING, DISPLAY.
type CampagneType = "SEARCH" | "PERFORMANCE_MAX" | "SHOPPING" | "DISPLAY";
const CAMPAGNE_TYPES: { id: CampagneType; label: string }[] = [
  { id: "SEARCH", label: "Search" },
  { id: "PERFORMANCE_MAX", label: "Performance Max" },
  { id: "SHOPPING", label: "Shopping" },
  { id: "DISPLAY", label: "Display" },
];

/** Zelfde pil-stijl als de kanaalkiezer in client-dashboard.tsx (ChannelTabs) -- een tweede
 *  filteras naast kanaal, geen nieuwe visuele taal ernaast. */
function CampagneTypeTabs({ type, onChange }: { type: CampagneType; onChange: (t: CampagneType) => void }) {
  return (
    <div className="flex max-w-full gap-1 overflow-x-auto bg-gray-100 rounded-lg p-1 w-fit">
      {CAMPAGNE_TYPES.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            type === t.id ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground hover:text-brand-gray"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Sectie 5.4 (Campaign Type Intelligence): per campagnetype zijn eigen scorecard. Search en PMax
 * waren de eerste twee; Shopping en Display zijn hier bijgekomen, elk met een eigen opbouw (zie
 * de koppen van lib/display-scorecard.ts en lib/shopping-scorecard.ts) en een factor die eerlijk
 * "niet beoordeeld" blijft waar de data ontbreekt (viewability resp. Merchant Center-feedkwaliteit)
 * -- regel 3 van de vertrouwensdoctrine, geen gegokte score.
 */
function CampagneScorecard({ clientId, type }: { clientId: string; type: CampagneType }) {
  if (type === "SEARCH") return <SearchScorecard clientId={clientId} />;
  if (type === "PERFORMANCE_MAX") return <PmaxScorecard clientId={clientId} />;
  if (type === "DISPLAY") return <DisplayScorecard clientId={clientId} />;
  if (type === "SHOPPING") return <ShoppingScorecard clientId={clientId} />;
  return (
    <div className="rounded-xl border border-dashed border-border p-5 text-meta text-muted-foreground">
      Nog geen scorecard voor {CAMPAGNE_TYPES.find((t) => t.id === type)?.label} (masterplan sectie 5.4).
    </div>
  );
}

/** De Campagnes-tab voor Google Ads: scorecard per campagnetype, wat draait er, de advertenties
 *  zelf, en waar het weglekt. */
export function GoogleCampagnes({ clientId, geoClone, countryFilter, onCountryFilterChange, nieuw = false }: GoogleCampagnesProps & { nieuw?: boolean }) {
  const [campagneType, setCampagneType] = useState<CampagneType>("SEARCH");
  return (
    <div>
      <Sectie
        eerste
        icoon={<Gauge className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Scorecard"
        uitleg="Hoe gezond is dit campagnetype — vijf factoren, per type verschillend"
        actie={<CampagneTypeTabs type={campagneType} onChange={setCampagneType} />}
      >
        <CampagneScorecard clientId={clientId} type={campagneType} />
        {/* Assetdekking en netwerkverdeling zijn allebei PMax-eigen structuurvragen ("wat heb je
            aangeleverd", "waar draait het") en horen dus bij de PMax-scorecard, niet bij Search.
            Allebei verhuisd hierheen vanuit "Waar het budget landt" op Overzicht -- zie de
            toelichting daar. */}
        {campagneType === "PERFORMANCE_MAX" && (
          <>
            <PmaxAssetCoverage clientId={clientId} />
            <PmaxNetworkSplit clientId={clientId} />
          </>
        )}
      </Sectie>
      {/* Twee vragen, twee secties. Wat draait er, en waar lekt het weg — dat laatste
          is geen detail van het eerste maar een eigen onderwerp met een eigen actie. */}
      <Sectie
        icoon={<LayoutGrid className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Wat er draait"
        // In de nieuwe weergave draagt de tabel zelf een Vensterlabel, dus is dit uitleg; in de
        // vertrouwde weergave staat het venster nergens anders en blijft het zichtbaar.
        bijschrift={nieuw ? undefined : "Alle campagnes van dit account over de laatste 30 dagen"}
        uitleg={nieuw ? "Alle campagnes van dit account over de gekozen periode" : undefined}
      >
        <CampaignTable clientId={clientId} geoClone={geoClone} countryFilter={countryFilter} onCountryFilterChange={onCountryFilterChange} nieuw={nieuw} />
      </Sectie>
      {/* Wie de campagnes bereiken, tussen "wat draait er" en "hoe zien de advertenties eruit" --
          de doelgroepmix is een targeting-vraag, geen creative-vraag, en hoort dus vóór de
          advertenties zelf. Rendert niets zonder doelgroepdata (bv. alleen Performance Max zonder
          expliciete signalen), dus de sectie kan leeg blijven zoals de andere kaarten hier ook
          stil zijn zonder data. */}
      <Sectie
        icoon={<Users className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Doelgroepsignalen"
        uitleg="Welk type doelgroep de campagnes bereikt, en wat het oplevert"
      >
        <AudienceSplit clientId={clientId} />
      </Sectie>
      {/* De advertenties zelf horen hier en niet op Overzicht.
          Ze stonden in de sectie "Waar het budget landt", samen met video, netwerken
          en placements: vier onderwerpen onder één kop, samen 1.872 pixels — ruim
          anderhalf scherm en zesendertig procent van de hele pagina. Dit blok was het
          grootste (616px) én het enige dat inhoudelijk ergens anders thuishoort: een
          advertentie is waar een campagne uit bestaat, niet waar een budget landt.
          Overzicht wordt hier een derde korter zonder dat er iets verdwijnt. */}
      <Sectie
        icoon={<Sparkles className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="De advertenties zelf"
        uitleg="Hoe de creatives eruitzien, wat ze opleverden, en of ze vermoeid raken"
      >
        <CreativePerformance clientId={clientId} channel="google" />
        {/* Vermoeidheid + asset-uitsplitsing verhuisd van Bevindingen hierheen (feedback 22
            augustus): dit is waar je al naar de creatives zelf kijkt, dus hier hoort ook te staan
            of ze verslijten -- niet op een aparte pagina, drie kaarten ver uit elkaar. */}
        <CreativeDeepDive clientId={clientId} channel="google" />
      </Sectie>
      <Sectie
        icoon={<AlertTriangle className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Waar het weglekt"
        uitleg="Zoektermen, ad groups en producten die kosten maken zonder conversie"
      >
        <SearchTermsTable clientId={clientId} geoClone={geoClone} countryFilter={countryFilter} />
      </Sectie>
    </div>
  );
}

/**
 * De Prognose-tab voor Google Ads (alleen gerenderd buiten een gekozen geo-kloon).
 *
 * Volgorde uniform met Meta/LinkedIn (feedback 22 augustus: "dit moet voor elk kanaal de layout
 * worden"): eerst het antwoord op "waar komen we uit" (hier: ForecastSummaryTiles, het Google-
 * equivalent van Meta/LinkedIn's Lopende-/Volgende-maand-tegels), dan het budgetscenario, dan pas
 * de detailtabel. Stond hiervoor als tabel-eerst-dan-slider -- de jaarprognose en bandbreedte
 * zaten als voetregels ONDER de tabel, dus je moest voorbij de slider scrollen om ze te missen.
 */
export function GoogleForecast({ clientId }: { clientId: string }) {
  return (
    <>
      <Sectie
        eerste
        icoon={<TrendingUp className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Waar dit jaar op uitkomt"
        uitleg="Jaarprognose tegen het jaardoel (ingevoerd in Instellingen, anders vorig jaar +10%)"
      >
        <ForecastSummaryTiles clientId={clientId} />
      </Sectie>
      <Sectie
        icoon={<Target className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Wat een budgetwijziging zou doen"
        uitleg="Doorrekening van een hoger of lager mediabudget op dezelfde efficiëntie"
      >
        <BudgetScenario clientId={clientId} />
      </Sectie>
      <Sectie
        icoon={<TrendingUp className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Maandelijkse uitsplitsing"
        uitleg="Gerealiseerd plus prognose per maand"
      >
        <ForecastTable clientId={clientId} />
      </Sectie>
    </>
  );
}

// In memo: een kanaal- of periodewissel rendert ClientDashboard twee keer (de dringende render van
// de klik, daarna die van Next op het gewijzigde adres), en de tweede keer is er aan dit tabblad
// niets veranderd. Zonder memo bouwde elke wissel het hele tabblad twee keer op. De props zijn
// primitieven, setters en gememoiseerde objecten; komt er een inline functie of een nieuw object
// als prop bij, dan werkt dit stil niet meer.
export const GoogleView = memo(GoogleViewRuw);
