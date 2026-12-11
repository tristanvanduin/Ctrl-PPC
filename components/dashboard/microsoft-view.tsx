"use client";

import { memo } from "react";
import { Calendar, CalendarClock, Search, Target } from "lucide-react";
import { ChannelPerformance } from "./channel-performance";
import { ChannelCampaignTable } from "./channel-campaign-table";
import { ChannelBleedersTable } from "./channel-bleeders-table";
import { ChannelForecastOverview } from "./channel-forecast-overview";
import type { UpcomingEdition } from "@/lib/fair/fair-weeks";
import { ChannelViewHeader } from "./channel-view-header";
import { ChannelHealthBadge } from "./channel-health-badge";
import { ChannelPacing } from "./channel-pacing";
import { ChannelMonthlyChart } from "./channel-monthly-chart";
import { ChannelFairWeeks } from "./channel-fair-weeks";
import { ChannelDataProvider } from "./channel-data-provider";
import { Sectie, Deelkop, SECTIE_RUIMTE } from "@/components/ui/sectie";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { isDemoClient } from "@/lib/demo/demo-mode";
import { KanaalOverzichtNieuw } from "./kanaal-overzicht-nieuw";
import { KanaalRaster } from "./kanaal-raster";
import { kanaalIdsUitTekst } from "@/lib/indeling/kanaal-catalogus";

// Microsoft Ads (Bing)-tab: DATA-weergave, zelfde opbouw als Meta en LinkedIn via de gedeelde
// ChannelKind-bouwstenen (channel-performance.tsx's CONFIG kent "microsoft"). De analyses draaien
// vanaf het Analyses-tabblad, zoals bij elk kanaal.
//
// BEWUST SMALLER dan de Meta/LinkedIn-views: geen creative-secties (search-advertenties worden
// nog niet gesynct), geen geo-kaart (geen microsoft-geodata) en geen breakdown-donuts (de
// netwerk/device-splitsing leeft in de analyses, waar het lek-criterium erbij staat). Wat hier
// staat is wat de microsoft_*-tabellen vandaag echt dragen -- liever een kleinere eerlijke view
// dan lege kaarten met een belofte.
//
// De kop zegt "Data aanwezig", geen "Gekoppeld" en geen "Nog geen data": het tabblad bestaat
// alleen als er Microsoft-data is (lib/kanalen/beschikbaar.ts), ook na een verwijderde koppeling.
//
// DASHBOARD-INDELINGEN FASE 7. Met een eigen indeling voor dit tabblad (de prop `indeling`, een
// rastertekst) tekent KanaalRaster (kanaal-raster.tsx) de blokken in een raster; met de standaard
// (null) staat hieronder de JSX van altijd, ongewijzigd. De merktekens {/* kblok-oud:<id> */} staan
// voor elk blok van de vertrouwde standaard (de nieuwe staan in kanaal-overzicht-nieuw.tsx):
// lib/indeling/kanaal-catalogus.ts (KANAAL_STANDAARD) wordt ertegen gelegd.

const SECTIONS = [
  "Campagnes & ad groups",
  "Dagelijkse performance (account / campagne / ad group)",
  "Keywords & zoektermen (maandkorrel)",
  "Netwerk & device, impressieaandeel, profieldimensies",
];

function MicrosoftViewRuw({ clientId, geoClone, edition, meerdereKanalen = true, nieuw = false, indeling = null }: {
  clientId: string;
  geoClone?: string | null;
  edition?: UpcomingEdition | null;
  meerdereKanalen?: boolean;
  /** De schakelaar "Nieuwe weergave" staat aan: de herschikte, ingekorte opbouw (bouwplan fase 5,
   *  kanaal-overzicht-nieuw.tsx). Uit rendert dit tabblad precies wat het altijd renderde. */
  nieuw?: boolean;
  indeling?: string | null;
}) {
  const demo = isDemoClient(clientId);
  // De kopkaart, één keer gemaakt: de vertrouwde weergave zet hem bovenaan, de nieuwe achter "Over
  // dit tabblad" (en in de beursmodus ook bovenaan).
  const kop = (
      <ChannelViewHeader
        icon={<Search className="w-5 h-5 text-brand-blue-ink" />}
        title="Microsoft Ads (Bing)"
        geoClone={geoClone}
        status={demo ? { kind: "connected", label: "Gekoppeld (demo)" } : { kind: "connected", label: "Data aanwezig" }}
        blurb={
          geoClone
            ? <>Cijfers hieronder zijn <strong>her-geaggregeerd per beurs</strong> ({geoClone}) uit de campagnes waarvan de naam bij deze beurs hoort. Ratio&apos;s (CPA, CTR) komen uit de venstertotalen, niet uit dag-gemiddelden.</>
            : <>Account-brede Microsoft-cijfers: kerncijfers over de laatste 28 dagen, pacing tegen vorige maand, maandverloop en de campagnes.</>
        }
        delivers={SECTIONS}
        analysesHint={
          /* Zelfde regel als Meta/LinkedIn: de verwijzing "→ Microsoft" klopt alleen als er een
             kanaalkiezer IS -- bij een klant met alleen dit kanaal is die balk weg. */
          meerdereKanalen
            ? <>De Microsoft-analyses (maand-SOP, weekly, bi-weekly) draai je via het tabblad <strong>Analyses</strong> → Microsoft.</>
            : <>De Microsoft-analyses (maand-SOP, weekly, bi-weekly) draai je via het tabblad <strong>Analyses</strong>.</>
        }
      />
  );
  const rasterIds = kanaalIdsUitTekst("microsoft", indeling);
  if (rasterIds !== null) return <ChannelDataProvider clientId={clientId} channel="microsoft"><KanaalRaster kanaal="microsoft" clientId={clientId} ids={rasterIds} geoClone={geoClone} edition={edition} kop={kop} geo={null} nieuw={nieuw} /></ChannelDataProvider>;
  if (nieuw) {
    // Geen wereldkaart, geen ringen en geen video: Microsoft levert die data niet (zie hierboven).
    return (
      <ChannelDataProvider clientId={clientId} channel="microsoft">
        <KanaalOverzichtNieuw clientId={clientId} kanaal="microsoft" geoClone={geoClone} edition={edition} kop={kop} geo={null} />
      </ChannelDataProvider>
    );
  }
  return (
    // Eén provider om alle kaarten heen, zoals Meta en LinkedIn sinds "een fetch per
    // kanaaltabblad": pacing, maandverloop, de beurs-sectie en het jaaroverzicht lezen dezelfde
    // dagrijen en dezelfde forecast. Zie channel-data-provider.tsx.
    <ChannelDataProvider clientId={clientId} channel="microsoft">
    <div className="space-y-6">
      {/* kblok-oud:over */}
      {kop}

      {/* Geen geo-kaart naast Account Health (Microsoft levert geen geodata): health en pacing
          naast elkaar pas vanaf 1800px, zelfde grens als Google/Meta/LinkedIn; daaronder staat
          Health gestapeld en zou hij Pacing ~300px uitrekken. Twee directe cellen en geen
          linkerkolom zoals bij Meta: zonder kaart rechts zou die de rechterhelft leeg laten. */}
      {/* ÉÉN KOP VOOR DE BLOKKEN MET EEN VAST VENSTER (bouwplan fase 2). Account Health, het
          jaaroverzicht en de beurs gaan over het kalenderjaar; de pacing over de lopende maand en
          de wereldkaart over 180 dagen. Ze stonden verspreid, met ertussen blokken die de
          periodekiezer horen te volgen: wie de periode verzette zag de halve pagina stilstaan
          zonder te kunnen zien waarom. Nu staan de blokken die NIET meebewegen bij elkaar onder
          één kop die dat zegt, en zegt elk blok in zijn kop welk venster het gebruikt
          (Vensterlabel). Wat een eigen sectie was (de beurs, het jaaroverzicht) is hier een deel
          met dezelfde titel en hetzelfde bijschrift (Deelkop); er is niets weg. Dezelfde opbouw
          op alle tabbladen, zodat een tabwissel niets verplaatst. */}
      <Sectie
        icoon={<Target className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Jaar en beurs"
        uitleg="Vaste vensters: het kalenderjaar en de beurs. Deze blokken volgen de periodekiezer niet; elk zegt in zijn kop welk venster het gebruikt."
      >
        <div className="grid grid-cols-1 gap-4 min-[1800px]:grid-cols-2 min-[1800px]:items-stretch">
          {/* kblok-oud:gezondheid */}
          <ChannelHealthBadge clientId={clientId} channel="microsoft" />
          {/* kblok-oud:pacing */}
          <div className="flex flex-col">
            <ChannelPacing edition={edition} />
          </div>
        </div>

      {/* Dezelfde volgorde als google-view.tsx en meta-view.tsx: hero, beurs, maandverloop,
          jaaroverzicht, maandprestaties -- zodat een tabwissel niets verplaatst.

          "Prestaties richting de beurs" -- alleen als er een event gekozen is, zelfde regel als
          Meta en LinkedIn. */}
        {/* kblok-oud:beursweken */}
        {edition && (
          <>
            <Deelkop
              icoon={<CalendarClock className="w-4 h-4 text-brand-blue-ink" />}
              titel="Prestaties richting de beurs"
              uitleg={`Per week: hoeveel weken zijn we van ${edition.eventName} en lopen we op schema?`}
            />
            <ChannelFairWeeks edition={edition} />
          </>
        )}


        {/* kblok-oud:jaaroverzicht */}
        <Deelkop
          icoon={<Target className="w-4 h-4 text-brand-blue-ink" />}
          titel="Jaaroverzicht"
          uitleg="Jaardoelen vs bijgestelde prognose op basis van weektrend"
          venster={<Vensterlabel soort="jaar" />}
        />
        <ChannelForecastOverview />
      </Sectie>

      {/* Het maandverloop volgt de gekozen periode en staat daarom ná de jaarblokken, niet er
          tussenin zoals tot fase 2. */}
      {/* kblok-oud:verloop */}
      {/* Een los blok tussen twee secties: sectieruimte (40 px), zoals de verlopen van Google, Meta en
          LinkedIn die in een Sectie staan. Zonder stond het 24 px onder "Jaar en beurs" en las het als
          het laatste deel daarvan (uitlijningsmeting, 11 december 2026). */}
      <div className={SECTIE_RUIMTE} data-los-blok="verloop">
        <ChannelMonthlyChart />
      </div>

      {/* kblok-oud:maandprestaties */}
      <Sectie
        icoon={<Calendar className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Maandprestaties"
        uitleg="Kerncijfers over 28 dagen, en de maanden van de gekozen periode"
      >
        <ChannelPerformance clientId={clientId} channel="microsoft" geoClone={geoClone} />
      </Sectie>
    </div>
    </ChannelDataProvider>
  );
}

/**
 * Het campagne-deel van Microsoft: de campagnetabel en de bleeders. Geen objective-secties zoals
 * Meta/LinkedIn -- Microsoft-campagnes dragen geen objective-as; het keyword-niveau (de
 * search-tegenhanger) leeft in de analyses met de volumerem erbij.
 */
export function MicrosoftCampagnes({ clientId, geoClone, nieuw = false }: { clientId: string; geoClone?: string | null; nieuw?: boolean }) {
  return (
    <div className="space-y-6">
      <Sectie
        eerste
        icoon={<Calendar className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Wat er draait"
        // In de nieuwe weergave draagt de tabel zelf een Vensterlabel, dus is dit uitleg; in de
        // vertrouwde weergave staat het venster nergens anders en blijft het zichtbaar.
        bijschrift={nieuw ? undefined : "Campagnes over de laatste 28 dagen"}
        uitleg={nieuw ? "Campagnes over de gekozen periode" : undefined}
      >
        <ChannelCampaignTable clientId={clientId} channel="microsoft" geoClone={geoClone} nieuw={nieuw} />
      </Sectie>
      <ChannelBleedersTable clientId={clientId} channel="microsoft" geoClone={geoClone} />
    </div>
  );
}

// In memo: een kanaal- of periodewissel rendert ClientDashboard twee keer (de dringende render van
// de klik, daarna die van Next op het gewijzigde adres), en de tweede keer is er aan dit tabblad
// niets veranderd. Zonder memo bouwde elke wissel het hele tabblad twee keer op. De props zijn
// primitieven, setters en gememoiseerde objecten; komt er een inline functie of een nieuw object
// als prop bij, dan werkt dit stil niet meer.
export const MicrosoftView = memo(MicrosoftViewRuw);
