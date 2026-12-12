"use client";

// Het raster van een EIGEN indeling op een kanaaltabblad (dashboard-indelingen fase 7). Met de
// standaard tekent elk tabblad zijn eigen, ongewijzigde JSX (google-view.tsx, meta-view.tsx,
// linkedin-view.tsx, microsoft-view.tsx, kanaal-overzicht-nieuw.tsx); pas een eigen lijst komt hier.
//
// WAAROM HIER EN NIET IN DE VIEWS. Een stel bron-tests legt de standaardtakken van de views vast
// (lib/__overzicht_hoogte_test.ts telt bijvoorbeeld precies één `samenvatten` in linkedin-view.tsx, en
// lib/indeling/__kanaal_raster_test.ts hasht elke standaardtak tegen de stand van vóór fase 7). De views
// krijgen daarom alleen één regel die hierheen verwijst; alle tekeningen van het raster staan hier.
//
// DE VORM VOLGT DE NIEUWE WEERGAVE, ook met de schakelaar uit (dezelfde regel als het raster op het
// Overzicht): de compacte, samengevatte vormen passen in een cel, de vertrouwde twee-koloms hero niet.
// Elk blok staat bovenaan zijn eigen cel, dus elke Sectie is `eerste` (geen marge erboven). De
// campagnetabel volgt de werkelijke weergave (`nieuw`): alleen daar volgt hij de periode en draagt hij
// zijn merktekens (campagnes-totaal-*), zoals op het tabblad Campagnes.
//
// Boven het raster, vast en buiten de indeling: bij Google het landfilter; bij Meta, LinkedIn en
// Microsoft de koppelwaarschuwing, of in de beursmodus de kopkaart (het voorbehoud "per beurs").

import type { ReactNode } from "react";
import { AlertTriangle, Calendar, CalendarClock, Info, LayoutGrid, Sparkles, TrendingUp } from "lucide-react";
import { countryLabel } from "@/lib/countries";
import type { UpcomingEdition } from "@/lib/fair/fair-weeks";
import type { GeoBreakdownState } from "@/lib/geo/use-geo-breakdown";
import type { KanaalBlokId } from "@/lib/indeling/kanaal-catalogus";
import { Sectie } from "@/components/ui/sectie";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { CollapsiblePanel } from "@/components/ui/disclosure";
import { KanaalIndelingRaster, type BlokTekening } from "./indeling-raster";
import { LadeInhoud } from "./kanaal-overzicht-nieuw";
import { GeoMapCard } from "./geo-map-card";
import { GeoRanglijstInKaart, GeoTabelLade } from "./geo-ranglijst-card";
import { GeoChannelMatrix } from "./geo-channel-matrix";
import { HealthBadge } from "./health-badge";
import { PacingMonitor } from "./pacing-monitor";
import { FairWeeksOverview } from "./fair-weeks-overview";
import { MonthlyOverview } from "./monthly-overview";
import { PacingJaaroverzichtGoogle, PacingJaaroverzichtKanaal } from "./pacing-jaaroverzicht";
import { CampaignTypeSplit } from "./campaign-type-split";
import { MonthlyTrendLine } from "./monthly-trend-line";
import { MonthlyTrendBars } from "./monthly-trend-bars";
import { VideoPerformance } from "./video-performance";
import { VideoPlacements } from "./video-placements";
import { CampaignTable } from "./campaign-table";
import { CreativePerformance } from "./creative-performance";
import { CreativeDeepDive } from "./creative-deep-dive";
import { SearchTermsTable } from "./search-terms-table";
import { ChannelHealthBadge } from "./channel-health-badge";
import { ChannelPacing } from "./channel-pacing";
import { ChannelFairWeeks } from "./channel-fair-weeks";
import { ChannelMonthlyChart } from "./channel-monthly-chart";
import { ChannelPerformance } from "./channel-performance";
import { ChannelVideoPerformance } from "./channel-video-performance";
import { BreakdownDonuts } from "./breakdown-donuts";
import { ChannelCampaignTable } from "./channel-campaign-table";
import { ChannelBleedersTable } from "./channel-bleeders-table";
import { useOmzetInBlokken } from "./omzet-in-blokken";

const ICOON = "w-4.5 h-4.5 text-brand-blue-ink";
const KLEIN = "w-4 h-4 text-brand-blue-ink";

/** Het raster van een eigen Google-indeling. Alleen buiten de beursmodus (die blijft vast). */
export function GoogleRaster({
  clientId, ids, edition, meerdereKanalen, countryFilter, onCountryFilterChange, tijdas, tijdasKeuze, nieuw, geo, kop, landfilter,
}: {
  clientId: string;
  ids: readonly KanaalBlokId[];
  edition: UpcomingEdition | null;
  meerdereKanalen: boolean;
  countryFilter: string | null;
  onCountryFilterChange: (value: string | null) => void;
  tijdas: "beurs" | "maand";
  /** De keuzeknop maand of beurs, zoals google-view.tsx hem maakt. */
  tijdasKeuze: ReactNode;
  nieuw: boolean;
  geo: GeoBreakdownState;
  kop: ReactNode;
  landfilter: ReactNode;
}) {
  const beursAs = edition !== null && tijdas === "beurs";
  const land = countryFilter ? ` — ${countryLabel(countryFilter)}` : "";
  // Het sjabloon E-commerce bij één kanaal: het verloop en de campagnetabel tonen omzet en ROAS (omzet-beeld.ts).
  const omzet = useOmzetInBlokken();
  const verloopTitel = omzet ? "Omzet en ROAS per maand" : "CPA en conversies per maand";
  const teken: Partial<Record<KanaalBlokId, BlokTekening>> = {
    geo: () => (
      <GeoMapCard
        state={geo}
        naast={<GeoRanglijstInKaart state={geo} naast />}
        voet={<><GeoTabelLade state={geo} />{meerdereKanalen ? <GeoChannelMatrix clientId={clientId} /> : null}</>}
      />
    ),
    gezondheid: () => <HealthBadge clientId={clientId} samenvatten />,
    // In een eigen div met automatische hoogte: de pacingkaart is `h-full` (de kaartoverloop).
    pacing: () => <div><PacingMonitor clientId={clientId} countryFilter={countryFilter} edition={edition} stapelSmal samenvatten /></div>,
    maandprestaties: () => (
      <Sectie
        eerste
        icoon={<Calendar className={ICOON} />}
        titel={(beursAs ? "Prestaties richting de beurs" : "Maandprestaties") + land}
        uitleg={beursAs ? `Per week: hoeveel weken zijn we van ${edition!.eventName} en lopen we op schema?` : "Per maand: waar staan we en wat is de trend?"}
        actie={tijdasKeuze}
      >
        {beursAs
          ? <FairWeeksOverview clientId={clientId} countryFilter={countryFilter} edition={edition!} compact />
          : <MonthlyOverview clientId={clientId} countryFilter={countryFilter} />}
      </Sectie>
    ),
    jaaroverzicht: () => <PacingJaaroverzichtGoogle clientId={clientId} countryFilter={countryFilter} titelToevoeging={countryFilter ? countryLabel(countryFilter) : undefined} />,
    verdeling: () => <CampaignTypeSplit clientId={clientId} samenvatten />,
    verloop: () => (
      <CollapsiblePanel
        id="google-nieuw-verloop"
        compact
        title={countryFilter ? `${verloopTitel} — ${countryLabel(countryFilter)}` : verloopTitel}
        uitleg="Als twee eigen grafieken; de grafiek bovenaan toont ze samen."
        icon={<TrendingUp className={KLEIN} aria-hidden />}
        meta={<Vensterlabel soort="periode" />}
        defaultOpen={false}
      >
        <LadeInhoud>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <MonthlyTrendLine clientId={clientId} countryFilter={countryFilter} omzet={omzet} />
            <MonthlyTrendBars clientId={clientId} countryFilter={countryFilter} omzet={omzet} />
          </div>
        </LadeInhoud>
      </CollapsiblePanel>
    ),
    video: () => (
      <CollapsiblePanel
        id="google-nieuw-video"
        compact
        title="Waar het budget landt"
        subtitle="video en placements"
        icon={<LayoutGrid className={KLEIN} aria-hidden />}
        meta={<Vensterlabel soort="vast" venster="laatste 180 dagen" />}
        defaultOpen={false}
      >
        <LadeInhoud>
          <VideoPerformance clientId={clientId} />
          <VideoPlacements clientId={clientId} />
        </LadeInhoud>
      </CollapsiblePanel>
    ),
    over: () => (
      <CollapsiblePanel
        id="kanaal-nieuw-over"
        compact
        title="Over dit tabblad"
        uitleg="De koppeling, wat dit kanaal levert en waar de analyses staan."
        icon={<Info className={KLEIN} aria-hidden />}
        standVanNu
        defaultOpen={false}
      >
        <LadeInhoud>{kop}</LadeInhoud>
      </CollapsiblePanel>
    ),
    // De galerijblokken: dezelfde onderdelen als op het tabblad Campagnes van Google.
    campagnes: () => (
      <Sectie
        eerste
        icoon={<LayoutGrid className={ICOON} />}
        titel="Wat er draait"
        // In de nieuwe weergave draagt de tabel zelf een Vensterlabel, dus is dit uitleg; in de
        // vertrouwde weergave staat het venster nergens anders en blijft het zichtbaar (de i-ronde, zoals google-view.tsx).
        bijschrift={nieuw ? undefined : "Alle campagnes van dit account over de laatste 30 dagen"}
        uitleg={nieuw ? "Alle campagnes van dit account over de gekozen periode" : undefined}
        // De vertrouwde tabel noemt zijn venster niet zelf; de periodetabel wel.
        actie={nieuw ? undefined : <Vensterlabel soort="vast" venster="laatste 30 dagen" />}
      >
        <CampaignTable clientId={clientId} geoClone={null} countryFilter={countryFilter} onCountryFilterChange={onCountryFilterChange} nieuw={nieuw} omzet={omzet} />
      </Sectie>
    ),
    creatives: () => (
      <Sectie
        eerste
        icoon={<Sparkles className={ICOON} />}
        titel="De advertenties zelf"
        uitleg="Hoe de creatives eruitzien, wat ze opleverden, en of ze vermoeid raken"
        actie={<Vensterlabel soort="vast" venster="laatste 180 dagen" />}
      >
        <CreativePerformance clientId={clientId} channel="google" />
        <CreativeDeepDive clientId={clientId} channel="google" />
      </Sectie>
    ),
    zoektermen: () => (
      <Sectie
        eerste
        icoon={<AlertTriangle className={ICOON} />}
        titel="Waar het weglekt"
        uitleg="Zoektermen, ad groups en producten die kosten maken zonder conversie"
        actie={<Vensterlabel soort="vast" venster="laatste 30 dagen" />}
      >
        <SearchTermsTable clientId={clientId} geoClone={null} countryFilter={countryFilter} />
      </Sectie>
    ),
  };
  return (
    <>
      {landfilter}
      <KanaalIndelingRaster kanaal="google" ids={ids} context={{ beurs: edition !== null, geoClone: false }} teken={teken} />
    </>
  );
}

/** Het raster van een eigen indeling op Meta, LinkedIn of Microsoft, binnen de ChannelDataProvider van de view. */
export function KanaalRaster({ kanaal, clientId, ids, geoClone, edition, kop, waarschuwing, koppelstatus, geo, nieuw }: {
  kanaal: "meta" | "linkedin" | "microsoft";
  clientId: string;
  ids: readonly KanaalBlokId[];
  geoClone?: string | null;
  edition?: UpcomingEdition | null;
  /** De kopkaart (ChannelViewHeader): in de beursmodus bovenaan, anders in "Over dit tabblad". */
  kop: ReactNode;
  /** Een probleem met de koppeling (Meta): open bovenaan, nooit achter een keuze. */
  waarschuwing?: ReactNode;
  koppelstatus?: ReactNode;
  /** De landcijfers; null voor Microsoft (geen geodata, en geen blok geo in de catalogus). */
  geo: GeoBreakdownState | null;
  nieuw: boolean;
}) {
  const wekenTot = edition ? `Per week: hoeveel weken zijn we van ${edition.eventName} en lopen we op schema?` : "";
  const omzet = useOmzetInBlokken();
  const teken: Partial<Record<KanaalBlokId, BlokTekening>> = {
    geo: () => (geo
      ? <GeoMapCard state={geo} channel={kanaal === "microsoft" ? undefined : kanaal} naast={<GeoRanglijstInKaart state={geo} naast />} voet={<GeoTabelLade state={geo} />} />
      : null),
    gezondheid: () => <ChannelHealthBadge clientId={clientId} channel={kanaal} samenvatten />,
    pacing: () => <div><ChannelPacing edition={edition} stapelSmal samenvatten /></div>,
    beursweken: () => (edition
      ? (
        <Sectie eerste icoon={<CalendarClock className={ICOON} />} titel="Prestaties richting de beurs" uitleg={wekenTot}>
          <ChannelFairWeeks edition={edition} compact />
        </Sectie>
      )
      : null),
    jaaroverzicht: () => <PacingJaaroverzichtKanaal kanaal={kanaal} />,
    // Meta: twee ringen naast elkaar (levering en doelgroep); LinkedIn: één (alleen doelgroepdata).
    verdeling: () => (kanaal === "meta"
      ? (
        // Rekken (geen `items-start`): de kaart met een signaalregel is ~110 px hoger dan zijn buur, en
        // ongelijke onderkanten lezen rafelig (check-kaarthoogte.mjs, rafelige rij); de buur zet zijn
        // tabelknop onderaan (flex-1 in BreakdownDonuts).
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <BreakdownDonuts clientId={clientId} channel="meta" groep="levering" samenvatten />
          <BreakdownDonuts clientId={clientId} channel="meta" groep="doelgroep" samenvatten />
        </div>
      )
      : kanaal === "linkedin" ? <BreakdownDonuts clientId={clientId} channel="linkedin" groep="doelgroep" samenvatten /> : null),
    verloop: () => (
      <CollapsiblePanel
        id="kanaal-nieuw-maandverloop"
        compact
        title="Maandverloop als eigen grafiek"
        uitleg="Dezelfde maanden als de grafiek bovenaan."
        icon={<TrendingUp className={KLEIN} aria-hidden />}
        meta={<Vensterlabel soort="periode" />}
        defaultOpen={false}
      >
        <LadeInhoud><ChannelMonthlyChart omzet={omzet} /></LadeInhoud>
      </CollapsiblePanel>
    ),
    maandprestaties: () => (
      <CollapsiblePanel
        id="kanaal-nieuw-maandprestaties"
        compact
        title="Maandprestaties"
        uitleg="Kerncijfers over 28 dagen, en de maanden van de gekozen periode als tabel."
        icon={<Calendar className={KLEIN} aria-hidden />}
        meta={<Vensterlabel
          soort="vast"
          venster="laatste 28 dagen"
          toevoeging={geoClone ? "tabel: 6 maanden" : "tabel: periode"}
          toevoegingUitleg={geoClone ? "De maandtabel in dit blok gaat over de laatste zes maanden." : "De maandtabel in dit blok volgt de gekozen periode."}
        />}
        defaultOpen={false}
      >
        <LadeInhoud><ChannelPerformance clientId={clientId} channel={kanaal} geoClone={geoClone} /></LadeInhoud>
      </CollapsiblePanel>
    ),
    video: () => (kanaal === "microsoft"
      ? null
      : (
        <CollapsiblePanel
          id="kanaal-nieuw-video"
          compact
          title="Waar het budget landt"
          subtitle="video"
          icon={<LayoutGrid className={KLEIN} aria-hidden />}
          meta={<Vensterlabel soort="vast" venster="laatste 60 dagen" />}
          defaultOpen={false}
        >
          <LadeInhoud><ChannelVideoPerformance clientId={clientId} channel={kanaal} /></LadeInhoud>
        </CollapsiblePanel>
      )),
    over: () => (
      <CollapsiblePanel
        id="kanaal-nieuw-over"
        compact
        title="Over dit tabblad"
        uitleg="De koppeling, wat dit kanaal levert en waar de analyses staan."
        icon={<Info className={KLEIN} aria-hidden />}
        meta={koppelstatus}
        standVanNu
        defaultOpen={false}
      >
        <LadeInhoud>{kop}</LadeInhoud>
      </CollapsiblePanel>
    ),
    // De galerijblokken: dezelfde onderdelen als op het tabblad Campagnes van dit kanaal.
    campagnes: () => (
      <Sectie
        eerste
        icoon={kanaal === "microsoft" ? <Calendar className={ICOON} /> : <LayoutGrid className={ICOON} />}
        titel="Wat er draait"
        // Zoals de standaardtak (i-ronde): in de nieuwe weergave uitleg, in de vertrouwde het zichtbare venster.
        bijschrift={nieuw ? undefined : (kanaal === "microsoft" ? "Campagnes over de laatste 28 dagen" : "Alle campagnes van dit account over de laatste 28 dagen")}
        uitleg={nieuw ? (kanaal === "microsoft" ? "Campagnes over de gekozen periode" : "Alle campagnes van dit account over de gekozen periode") : undefined}
        actie={nieuw ? undefined : <Vensterlabel soort="vast" venster="laatste 28 dagen" />}
      >
        <ChannelCampaignTable clientId={clientId} channel={kanaal} geoClone={geoClone} nieuw={nieuw} omzet={omzet} />
      </Sectie>
    ),
    creatives: () => (kanaal === "microsoft"
      ? null
      : (
        <Sectie
          eerste
          icoon={<Sparkles className={ICOON} />}
          titel="De advertenties zelf"
          uitleg="Creatives, hun prestaties en vermoeidheid"
          actie={<Vensterlabel soort="vast" venster="laatste 180 dagen" />}
        >
          <CreativePerformance clientId={clientId} channel={kanaal} />
          <CreativeDeepDive clientId={clientId} channel={kanaal} />
        </Sectie>
      )),
    weglekken: () => (
      <Sectie
        eerste
        icoon={<AlertTriangle className={ICOON} />}
        titel="Waar het weglekt"
        uitleg="Campagnes die kosten maken zonder conversie"
        actie={<Vensterlabel soort="vast" venster="laatste 28 dagen" />}
      >
        <ChannelBleedersTable clientId={clientId} channel={kanaal} geoClone={geoClone} />
      </Sectie>
    ),
  };
  return (
    <div className="space-y-6">
      {geoClone ? kop : waarschuwing}
      <KanaalIndelingRaster kanaal={kanaal} ids={ids} context={{ beurs: !!edition, geoClone: !!geoClone }} teken={teken} />
    </div>
  );
}
