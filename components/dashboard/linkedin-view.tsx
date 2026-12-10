"use client";

import { useState, useEffect, memo } from "react";
import { Briefcase, Calendar, CalendarClock, LayoutGrid, PieChart, Sparkles, Target, Users, AlertTriangle } from "lucide-react";
import { ChannelPerformance } from "./channel-performance";
import { ChannelCampaignTable } from "./channel-campaign-table";
import { ChannelBleedersTable } from "./channel-bleeders-table";
import { ChannelVideoPerformance } from "./channel-video-performance";
import { ChannelForecastOverview } from "./channel-forecast-overview";
import type { UpcomingEdition } from "@/lib/fair/fair-weeks";
import { CreativePerformance } from "./creative-performance";
import { CreativeDeepDive } from "./creative-deep-dive";
import { ChannelViewHeader } from "./channel-view-header";
import { BreakdownDonuts } from "./breakdown-donuts";
import { ChannelHealthBadge } from "./channel-health-badge";
import { ChannelPacing } from "./channel-pacing";
import { ChannelMonthlyChart } from "./channel-monthly-chart";
import { ChannelFairWeeks } from "./channel-fair-weeks";
import { ChannelDataProvider } from "./channel-data-provider";
import { GeoMapCard } from "./geo-map-card";
import { GeoRanglijstCard, GeoRanglijstInKaart } from "./geo-ranglijst-card";
import { useGeoBreakdown } from "@/lib/geo/use-geo-breakdown";
import { Sectie, Deelkop } from "@/components/ui/sectie";
import { Vensterlabel } from "@/components/ui/vensterlabel";
import { isDemoClient } from "@/lib/demo/demo-mode";
import { KanaalOverzichtNieuw } from "./kanaal-overzicht-nieuw";
import { dbSelect } from "@/lib/data-access/client-read";
import { OBJECTIVE_EVAL_CRITERIA } from "@/lib/linkedin/campaign-types";
import { buildLinkedInObjectiveBreakdown } from "@/lib/linkedin/objective-breakdown";
import { ObjectiveInsights, type ObjectiveGroupLike } from "./objective-insights";
import { KanaalRaster } from "./kanaal-raster";
import { kanaalIdsUitTekst } from "@/lib/indeling/kanaal-catalogus";

// LinkedIn Ads-tab. Zelfde opbouw als de Google- en Meta-weergave via de gedeelde
// ChannelViewHeader. Het tabblad bestaat alleen als er LinkedIn-data is (lib/kanalen/beschikbaar.ts),
// dus de kop zegt "Data aanwezig" en niet "Gekoppeld": een klant met oude rijen en een
// verwijderde koppeling houdt zijn tabblad, en dan zou "Gekoppeld" onwaar zijn. Hier stond eerst
// altijd "Nog geen data" met een amber vlak -- juist boven een gevulde kaart.
//
// Gesplitst om dezelfde reden als meta-view: deze view stond in zijn geheel op Overzicht én op
// Campagnes met dezelfde props, en toonde daar elf identieke koppen. Zie de toelichting daar.
//
// DASHBOARD-INDELINGEN FASE 7. Met een eigen indeling voor dit tabblad (de prop `indeling`, een
// rastertekst) tekent KanaalRaster (kanaal-raster.tsx) de blokken in een raster; met de standaard
// (null) staat hieronder de JSX van altijd, ongewijzigd. De merktekens {/* kblok-oud:<id> */} staan
// voor elk blok van de vertrouwde standaard (de nieuwe staan in kanaal-overzicht-nieuw.tsx):
// lib/indeling/kanaal-catalogus.ts (KANAAL_STANDAARD) wordt ertegen gelegd.

const SECTIONS = [
  "Campagnegroepen & campagnes",
  "Creatives",
  "Dagelijkse performance (account / campagne / creative)",
  "Demografie (functie, senioriteit, industrie, bedrijfsgrootte)",
  "Lead-forms",
];

function LinkedInViewRuw({ clientId, geoClone, edition, meerdereKanalen = true, nieuw = false, indeling = null }: {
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
  // Eén hook-aanroep voor de opener: GeoMapCard en GeoRanglijstCard delen dezelfde metric-keuze
  // en VS-drilldown-state (zelfde patroon als Google 17.36 en Meta 17.38).
  const geo = useGeoBreakdown({ clientId, channel: "linkedin" });
  // De kopkaart, één keer gemaakt: de vertrouwde weergave zet hem bovenaan, de nieuwe achter "Over
  // dit tabblad" (en in de beursmodus ook bovenaan).
  const kop = (
      <ChannelViewHeader
        icon={<Briefcase className="w-5 h-5 text-brand-blue-ink" />}
        title="LinkedIn Ads"
        geoClone={geoClone}
        status={demo ? { kind: "connected", label: "Gekoppeld (demo)" } : { kind: "connected", label: "Data aanwezig" }}
        blurb={
          geoClone
            ? <>Cijfers hieronder zijn <strong>her-geaggregeerd per beurs</strong> ({geoClone}) uit de campagnes waarvan de naam bij deze beurs hoort. Ratio&apos;s (CPL, CTR) komen uit de venstertotalen, niet uit dag-gemiddelden.</>
            : <>Account-brede LinkedIn-cijfers: kerncijfers over de laatste 28 dagen, pacing tegen vorige maand, maandverloop en de campagnes.</>
        }
        delivers={SECTIONS}
        analysesHint={
          /* De verwijzing "→ LinkedIn" klopt alleen als er een kanaalkiezer IS. Bij een klant
             met alleen dit kanaal is die balk weg (zie lib/kanalen/beschikbaar.ts), en dan wijst
             deze zin naar een tabblad dat niet bestaat -- je klikt en zoekt naar iets wat er niet is.
             Voor 62 van de 71 klanten in de database is precies dat de situatie. */
          meerdereKanalen
            ? <>De LinkedIn-analyses (maand-SOP, signalen) draai je via het tabblad <strong>Analyses</strong> → LinkedIn.</>
            : <>De LinkedIn-analyses (maand-SOP, signalen) draai je via het tabblad <strong>Analyses</strong>.</>
        }
      />
  );
  const rasterIds = kanaalIdsUitTekst("linkedin", indeling);
  if (rasterIds !== null) return <ChannelDataProvider clientId={clientId} channel="linkedin"><KanaalRaster kanaal="linkedin" clientId={clientId} ids={rasterIds} geoClone={geoClone} edition={edition} kop={kop} geo={geo} nieuw={nieuw} /></ChannelDataProvider>;
  if (nieuw) {
    return (
      <ChannelDataProvider clientId={clientId} channel="linkedin">
        <KanaalOverzichtNieuw
          clientId={clientId}
          kanaal="linkedin"
          geoClone={geoClone}
          edition={edition}
          kop={kop}
          geo={geo}
          verdeling={<BreakdownDonuts clientId={clientId} channel="linkedin" groep="doelgroep" samenvatten />}
          verdelingBijschrift="Wie we bereikten"
          video
        />
      </ChannelDataProvider>
    );
  }
  return (
    // Eén provider om alle kaarten heen: pacing, maandverloop, de beurs-sectie en het
    // jaaroverzicht lezen allemaal dezelfde dagrijen en dezelfde forecast. Zie
    // channel-data-provider.tsx voor wat er zonder gebeurde.
    <ChannelDataProvider clientId={clientId} channel="linkedin">
    <div className="space-y-6">
      {/* kblok-oud:over */}
      {kop}

      {/* DE OPENER (23 augustus 2026, teruggezet naar 50/50): Account Health naast de wereldkaart,
          zelfde indeling als Google en Meta (zie google-view.tsx).

          DE DONUT TOONT HIER "doelgroep", NIET "levering" -- en dat is een correctie. LinkedIn heeft
          geen leveringsdimensie zoals Meta's plaatsing/platform/device; zijn vier dimensies
          (functie, senioriteit, industrie, bedrijfsgrootte) staan allemaal als "doelgroep" in
          BREAKDOWN_DIMENSIES. De hero vroeg om groep="levering" en LinkedIn heeft daar nul
          dimensies, dus stond hier simpelweg niets -- terwijl de data er wél ligt.

          Dat "niets tonen zonder data" was hier het verkeerde antwoord: er ís data, alleen in een
          andere groep. Een leeg vlak op de opener leest als "dit kanaal heeft geen uitsplitsing",
          en dat is onjuist. Voor LinkedIn is de doelgroep-uitsplitsing bovendien HET antwoord op
          "waar gaat mijn geld heen" -- daar koop je op dit kanaal immers je bereik mee.

          Ja, Campagnes toont dezelfde groep onder "Doelgroepsignalen". Dat is aanvaardbare
          herhaling: de opener geeft het overzicht, Campagnes de verdieping -- net zoals Google's
          campagnetype-ringen op beide plekken terugkomen.

          RANGLIJST HOORT RECHTS, ONDER DE KAART -- correctie op mezelf, zelfde meting als in
          meta-view.tsx. De eerdere reden ("de kaart is intrinsiek hoger") is nagemeten en klopt
          niet: de kaart is 415px en Health alleen al 596px. Met de ranglijst links bleef 669px van
          de 1084px rechterkolom leeg (62%). Met de ranglijst rechts EN de donut nu gevuld staan de
          kolommen weer in verhouding -- de 307px die na alleen de verhuizing overbleef was juist
          het gat dat deze lege donut achterliet. */}
      {/* Zelfde asymmetrische opzet als Google (zie google-view.tsx voor de volledige redenering):
          twee KOLOMMEN met elk één aangewezen opvanger, en pas vanaf 1800px twee kolommen. */}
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
            <ChannelHealthBadge clientId={clientId} channel="linkedin" />
            {/* Pacing direct onder Account Health, net als op Google en Meta, en tegelijk de
                opvanger van deze kolom. */}
            {/* kblok-oud:pacing */}
            <div className="flex flex-1 flex-col">
              <ChannelPacing edition={edition} />
            </div>
          </div>
          {/* kblok-oud:geo */}
          <div className="flex flex-1 flex-col">
            <GeoMapCard state={geo} channel="linkedin" naast={<GeoRanglijstInKaart state={geo} naast />} />
          </div>
        </div>

        {/* Wat eerst als derde kaart in een hero-kolom stond. Raster van gelijke cellen i.p.v. twee
            onafhankelijke kolommen -- zie meta-view.tsx voor de redenering. LinkedIn heeft hier maar
            twee kaarten: alleen MEMBER_JOB_FUNCTION heeft demografiedata (nagemeten in
            linkedin_demographic_daily), dus een tweede doelgroep-donut zou leeg zijn. */}
        {/* Zelfde volgorde als Google en Meta: hero, landencijfers, dan de kaartenrij. */}
        <GeoRanglijstCard state={geo} zonderBalken />

      {/* "Prestaties richting de beurs" -- de sectie die Google al had en deze kanalen niet.
          Alleen als er een event gekozen is; zonder event is "nog N weken tot" een lege zin.
          Zie channel-fair-weeks.tsx voor waarom hij hier ontbrak: niet de cijfers maar de ingang. */}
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

        {/* LinkedIn-equivalent van Google's "Jaaroverzicht 2026" (23 augustus 2026). Zelfde
            toelichting als bij Meta: computeForecast is al kanaalneutraal, dit levert alleen de
            LinkedIn-databron en het client_targets-jaardoel. Zie channel-forecast-overview.tsx.
            Stond tot fase 2 onder de ringenrij; nu direct bij de andere jaarblokken. */}
        {/* kblok-oud:jaaroverzicht */}
        <Deelkop
          icoon={<Target className="w-4 h-4 text-brand-blue-ink" />}
          titel="Jaaroverzicht 2026"
          uitleg="Jaardoelen vs bijgestelde prognose op basis van weektrend"
          venster={<Vensterlabel soort="jaar" />}
        />
        <ChannelForecastOverview />
      </Sectie>

      {/* Twee in plaats van drie: LinkedIn levert alleen MEMBER_JOB_FUNCTION als doelgroepdata
          (leeftijd en gender komen er niet uit), dus er is geen tweede ringkaart om naast te
          zetten. Een lege derde kolom zou beloven dat die data er wel is. */}
      <Sectie
        icoon={<PieChart className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Verdeling en verloop"
        uitleg="Wie we bereikten, en het maandverloop binnen de gekozen periode"
      >
        {/* Naast elkaar pas vanaf 1800 px (112.5rem; 10 december 2026). Vanaf lg was de rij op 1024 px
            504 px hoog (66% van het scherm) en kneep het maandverloop zijn zijpaneel samen; onder elkaar
            over de volle breedte staan ring en raster naast elkaar en heeft de grafiek ruimte. */}
        <div className="grid grid-cols-1 gap-4 min-[112.5rem]:grid-cols-2">
          {/* kblok-oud:verdeling */}
          <BreakdownDonuts clientId={clientId} channel="linkedin" groep="doelgroep" />
          {/* kblok-oud:verloop */}
          <ChannelMonthlyChart />
        </div>
      </Sectie>


      {/* Wat er van de prestatie-view overblijft: de kerncijfers over 28 dagen en de maandtabel.
          Pacing staat nu in de hero en het maandverloop naast de landencijfers -- allebei
          losgetrokken omdat ze de vraag beantwoorden die je bovenaan stelt, niet onderaan. */}
      {/* kblok-oud:maandprestaties */}
      <Sectie
        icoon={<Calendar className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Maandprestaties"
        uitleg="Kerncijfers over 28 dagen, en de maanden van de gekozen periode"
      >
        <ChannelPerformance clientId={clientId} channel="linkedin" geoClone={geoClone} />
      </Sectie>

      {/* LinkedIn-equivalent van Google's "Waar het budget landt" (23 augustus 2026) -- alleen het
          campagne-niveau videodeel, zelfde toelichting als bij Meta. */}
      {/* kblok-oud:video */}
      <Sectie
        icoon={<LayoutGrid className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Waar het budget landt"
        bijschrift="Video"
      >
        <ChannelVideoPerformance clientId={clientId} channel="linkedin" />
      </Sectie>
    </div>
    </ChannelDataProvider>
  );
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Feedback punt 29+31: zelfde behandeling als Meta (zie meta-view.tsx's toelichting) --
 * per objective welke campagnes daaronder hangen en welke cijfers daar het meest toe doen.
 * Rekenkern in lib/linkedin/objective-breakdown.ts.
 */
function useLinkedInObjectiveGroups(clientId: string): ObjectiveGroupLike[] | null {
  const [groups, setGroups] = useState<ObjectiveGroupLike[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setGroups(null);
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const DAILY_SELECT = "entity_urn, spend, impressions, clicks, ctr, cpc, cpm, landing_page_clicks, one_click_lead_form_opens, one_click_leads, external_website_conversions, post_click_conversions, conversion_value, cpl, form_completion_rate, video_starts, video_views, video_completions, video_completion_rate, total_engagements, follows, reactions, comments, shares";

    Promise.all([
      dbSelect<Record<string, unknown>>("linkedin_campaigns", { select: "campaign_urn, name, objective_type", clientId }),
      dbSelect<Record<string, unknown>>("linkedin_campaign_daily", { select: DAILY_SELECT, clientId, filters: [{ op: "gte", column: "date", value: since }] }),
    ]).then(([campRes, dailyRes]) => {
      if (cancelled) return;
      const campaigns = ((campRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
        urn: String(r.campaign_urn ?? ""), name: String(r.name ?? ""), objectiveType: (r.objective_type as string | null) ?? null,
      }));
      const daily = ((dailyRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
        campaignUrn: String(r.entity_urn ?? ""), entityUrn: String(r.entity_urn ?? ""),
        spend: num(r.spend), impressions: num(r.impressions), clicks: num(r.clicks), ctr: num(r.ctr),
        cpc: num(r.cpc), cpm: num(r.cpm), landingPageClicks: num(r.landing_page_clicks),
        oneClickLeadFormOpens: num(r.one_click_lead_form_opens), oneClickLeads: num(r.one_click_leads),
        externalWebsiteConversions: num(r.external_website_conversions), postClickConversions: num(r.post_click_conversions),
        conversionValue: num(r.conversion_value), cpl: num(r.cpl), formCompletionRate: num(r.form_completion_rate),
        videoStarts: num(r.video_starts), videoViews: num(r.video_views), videoCompletions: num(r.video_completions),
        videoCompletionRate: num(r.video_completion_rate), totalEngagements: num(r.total_engagements),
        follows: num(r.follows), reactions: num(r.reactions), comments: num(r.comments), shares: num(r.shares),
      }));
      const built = buildLinkedInObjectiveBreakdown(campaigns, daily);
      setGroups(built.map((g) => ({
        objective: g.objective, label: g.label, spend: g.spend,
        campaigns: g.campaigns.map((c) => ({ key: c.urn, name: c.name, spend: c.spend, primaryValue: c.primaryValue })),
        metrics: g.metrics,
      })));
    });
    return () => { cancelled = true; };
  }, [clientId]);

  return groups;
}

/**
 * Het campagne-deel van LinkedIn: welk objective drijft welke campagnes, en de advertenties zelf.
 *
 * Geen ChannelViewHeader, net als bij Meta en Google: de koppelingsstatus is een overzichtsvraag
 * en hoort niet op elk tabblad herhaald te worden.
 */
export function LinkedInCampagnes({ clientId, geoClone, nieuw = false }: { clientId: string; geoClone?: string | null; nieuw?: boolean }) {
  const objectiveGroups = useLinkedInObjectiveGroups(clientId);

  return (
    <div className="space-y-6">
      <Sectie
        eerste
        icoon={<Target className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Per objective"
        uitleg="Welke campagnes bij welk doel horen, en welke cijfers daar het meest toe doen"
      >
        {objectiveGroups === null ? (
          <div className="h-40 animate-pulse rounded-lg bg-gray-100" />
        ) : (
          <ObjectiveInsights
            groups={objectiveGroups}
            criteria={OBJECTIVE_EVAL_CRITERIA}
            emptyLabel="Geen campagnes met een herkend objective in de laatste 90 dagen."
          />
        )}
      </Sectie>

      {/* Verhuisd van Overzicht (ChannelPerformance) hierheen, 22 augustus 2026: zelfde plek als
          bij Google ("Wat er draait" op Campagnes) -- deze view beantwoordt zelf al "hoe loopt
          het", niet "wat draait er", zie de toelichting bovenaan meta-view.tsx (zelfde opzet). */}
      <Sectie
        icoon={<LayoutGrid className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Wat er draait"
        // In de nieuwe weergave draagt de tabel zelf een Vensterlabel, dus is dit uitleg; in de
        // vertrouwde weergave staat het venster nergens anders en blijft het zichtbaar.
        bijschrift={nieuw ? undefined : "Alle campagnes van dit account over de laatste 28 dagen"}
        uitleg={nieuw ? "Alle campagnes van dit account over de gekozen periode" : undefined}
      >
        <ChannelCampaignTable clientId={clientId} channel="linkedin" geoClone={geoClone} nieuw={nieuw} />
      </Sectie>

      {/* LinkedIn-equivalent van Google's "Doelgroepsignalen" (23 augustus 2026). Zelfde component
          als de hero (BreakdownDonuts), maar hier zonder ander dimensiefilter nodig: LinkedIn's
          vier dimensies (functie/senioriteit/industrie/bedrijfsgrootte) zijn allemaal
          doelgroepsignalen, dus groep="doelgroep" toont ze alle vier -- de hero's groep="levering"
          toont er sindsdien geen enkele, zie de toelichting daarboven. Vóór "De advertenties
          zelf", zelfde volgorde als bij Google en Meta. */}
      <Sectie
        icoon={<Users className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Doelgroepsignalen"
        uitleg="Welke functies, senioriteit, industrieën en bedrijfsgroottes de campagnes bereiken, en wat het oplevert"
      >
        <BreakdownDonuts clientId={clientId} channel="linkedin" groep="doelgroep" />
      </Sectie>

      {/* Quick scan: creatives + prestaties + samenvatting. */}
      <Sectie
        icoon={<Sparkles className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="De advertenties zelf"
        uitleg="Creatives, hun prestaties en vermoeidheid"
      >
        <CreativePerformance clientId={clientId} channel="linkedin" />
        {/* Verhuisd van Bevindingen hierheen (feedback 22 augustus): het bijschrift beloofde
            "vermoeidheid" hier al, maar de kaart zelf stond drie tabbladen verderop. */}
        <CreativeDeepDive clientId={clientId} channel="linkedin" />
      </Sectie>

      {/* LinkedIn-equivalent van Google's "Waar het weglekt" (23 augustus 2026). Zelfde toelichting
          als bij Meta: geen zoektermrapport op dit platform, dus de granulariteit die er wél is --
          campagnes met spend en nul conversies in de laatste 28 dagen. */}
      <Sectie
        icoon={<AlertTriangle className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Waar het weglekt"
        uitleg="Campagnes die kosten maken zonder conversie"
      >
        <ChannelBleedersTable clientId={clientId} channel="linkedin" geoClone={geoClone} />
      </Sectie>
    </div>
  );
}

// In memo: een kanaal- of periodewissel rendert ClientDashboard twee keer (de dringende render van
// de klik, daarna die van Next op het gewijzigde adres), en de tweede keer is er aan dit tabblad
// niets veranderd. Zonder memo bouwde elke wissel het hele tabblad twee keer op. De props zijn
// primitieven, setters en gememoiseerde objecten; komt er een inline functie of een nieuw object
// als prop bij, dan werkt dit stil niet meer.
export const LinkedInView = memo(LinkedInViewRuw);
