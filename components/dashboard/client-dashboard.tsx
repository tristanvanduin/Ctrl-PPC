"use client";

import { useState, useEffect, useMemo, useCallback, useLayoutEffect, useDeferredValue, useRef } from "react";
import { ScrollVak } from "@/components/ui/scrollhint";
import { useSearchParams } from "next/navigation";
import { BarChart3, Settings, Target, Lightbulb, TrendingUp, Kanban, ClipboardCheck, Megaphone, Briefcase, Layers, Crown, Search } from "lucide-react";
import { StatusRij, statusrijZichtbaar } from "./status-rij";
import { PaginaLaadvlak } from "@/components/ui/laadvlak";
import { getClientSettings, zaaiClientSettingsRij, type ClientSettingsRow } from "@/lib/client-settings";
import { useKlanten } from "@/lib/clients";
import { zaadNogVers, type Zaad } from "@/lib/overzicht/zaadbak";
import { SecondOpinionView } from "./second-opinion-view";
import { AnalysisOverview } from "./analysis-overview";
import { useBeursStand, useUpcomingEdition } from "@/lib/fair/use-upcoming-edition";
import { ClientSettingsPanel } from "./client-settings";
import { InsightsBlock } from "../insights/insights-block";
import { RecommendationsBlock } from "../insights/recommendations-block";
import { TasksBlock } from "../insights/tasks-block";
import { TaskImpactReminder } from "../insights/task-impact-reminder";
import { SopTriggerButtons, type SopError } from "../insights/sop-trigger-buttons";
import { StandaloneAnalyses } from "../insights/standalone-analyses";
import { CreditBalanceBadge } from "../insights/credit-balance-badge";
import { HypothesesBlock } from "../insights/hypotheses-block";
import { ProposalQueue } from "../insights/proposal-queue";
import { ChannelFilter } from "../insights/channel-filter";
import { dbSelect } from "@/lib/data-access/client-read";
import {
  laadBeschikbareKanalen, kanalenUitBronnen, proefjeNodig, PROEFJE_WACHT_MS, zichtbareTabs, geenDataTekst, kanalenOpsomming,
  KANAAL_PARAM, kanaalUitUrl, kanaalkeuzeUitUrl, kanaalParamRechtgezet,
  type Kanaal,
} from "@/lib/kanalen/beschikbaar";
import { GEO_PARAM, leesAdresbalk, schrijfAdresbalk, useUrlKeuze, type UrlKoppeling } from "@/lib/adresbalk";
import { periodeUitParams, zetPeriodeParams } from "@/lib/period/periode-url";
import { metDagUitParams, zetMetDagParams, type PeriodeKeuzeMetDag } from "@/lib/period/dag-keuze";
import { useEventPeriodes } from "@/lib/events/use-event-periodes";
import { googleHeeftData } from "@/lib/period/apply-period";

// laadBeschikbareKanalen() neemt structureel een client aan met .from(); de browser-singleton
// (lib/supabase.ts) is dat in demo-modus de mock, en die herkent alleen client_id ===
// "demo-greentech" als demo-klant -- de geo-klonen demo-grt/demo-gra/demo-grn (eigen rijen in
// `accounts`, eigen doorgeseede data) vallen daarbuiten en kregen dus altijd [] terug: de banier
// "nog geen data" bovenaan een klantpagina die eronder gewoon cijfers toonde (de rest van deze
// pagina loopt al via dbSelect, dus altijd de echte database). Deze kleine adapter praat met
// dezelfde /api/data-route als dbSelect, in plaats van met de mogelijk-gemockte singleton.
const dbSelectAlsSupabase = {
  from(tabel: string) {
    return {
      select(kolom: string) {
        return {
          eq(_kolom: string, waarde: string) {
            return { limit: (n: number) => dbSelect(tabel, { select: kolom, clientId: waarde, limit: n }) };
          },
        };
      },
    };
  },
};
import { MetaCreativeAnalyses } from "../insights/meta-creative-analyses";
import { SignalAnalysisCard } from "./signal-analysis-card";
import { CrossChannelAnalyses } from "./cross-channel-analyses";
import { MasterSynthesisAnalysis } from "./master-synthesis-analysis";
import { ChannelForecastSections } from "./channel-forecast-sections";
import { ChannelBudgetScenario } from "./channel-budget-scenario";
import { EventForecaster } from "./event-forecaster";
import { ChatDrawer } from "@/components/chat/chat-drawer";
import { CreativeDeepDive } from "./creative-deep-dive";
import { isDemoClient, isDemoClientId } from "@/lib/demo/demo-mode";
import { GodViewDemo } from "@/components/terminal/god-view-demo";
import { ChannelGapCard } from "./channel-gap-card";
import type { InsightChannel } from "@/lib/insights/channel-of";
import { PeriodProvider, usePeriod, type PeriodDataStand } from "@/lib/period/period-context";
import { bandDataStand } from "@/lib/period/band-stand";
import { NIET_GOOGLE } from "@/lib/period/kanaal-maanden";
import { PeriodSelector, PeriodeSnelkoppelingen } from "./period-selector";
import { PeriodeKiezer } from "./periode-kiezer";
import { PeriodSummary } from "./period-summary";
import { SjabloonVoorstelbalk } from "./sjabloon-voorstelbalk";
import { KIJKER_DICHT, indelingStandUit, kijkerVoorPagina, overzichtVoorPagina, useIndeling, wachtOpKanaal } from "@/lib/indeling/use-indeling";
import { INDELING_PARAM, indelingUitUrl } from "@/lib/indeling/indeling-url";
import { blokkenVanIndeling, instellingenVanIndeling, isStandaardOpmaak, kiesIndeling, type DashboardIndeling } from "@/lib/indeling/sjablonen";
import { metricsAlsTekst, rasterBlokken, type BlokId } from "@/lib/indeling/catalogus";
import { kijkerBlokIds, voorKijker } from "@/lib/indeling/kijker";
import type { IndelingAntwoord } from "@/lib/indeling/antwoord";
import { EDITOR_PARAM, editorUitUrl } from "@/lib/indeling/indeling-url";
import { PaginaAanpassenKnop, VoegBlokToeLink, WeergaveRegel, toonToevoegStap } from "./pagina-aanpassen";
import { indelingParamRaaktKanaalNiet, paginaAanpassenDoel, weergaveRegelPlek, weergaveTekstKanaal, weergaveTekstOverzicht, type PaneelStap } from "@/lib/indeling/pagina-aanpassen";
import {
  DEMO_KANAAL_PARAM, isEnigKanaal, kanaalSjabloonLagen, kanaalSjabloonMerkteken, kanaalSjabloonVariant, kanalenMetDemoKanaal, sjabloonEffectOpKanaal,
  sjabloonToontVariant, sjabloonUitlegOpKanaal,
  type KanaalSjabloonLagen,
} from "@/lib/indeling/kanaal-sjabloon";
import { omzetInBlokken } from "@/lib/indeling/omzet-beeld";
import { OmzetInBlokken } from "./omzet-in-blokken";
import { IndelingEditor } from "./indeling-editor";
import { KanaalIndelingEditor } from "./kanaal-indeling-editor";
import { KANAAL_TABS, type KanaalBlokContext } from "@/lib/indeling/kanaal-catalogus";
import {
  KANAAL_INDELING_PARAM, kanaalIndelingUitUrl, kanaalLijstVoorPagina, kanaalRasterTekst, kiesKanaalIndeling, voorKijkerKanaal, type KanaalBlokInstelling,
} from "@/lib/indeling/kanaal-indeling";
import { useAccess } from "@/lib/auth/use-access";
import { GeenBeursfilter } from "./geen-beursfilter";
import { overzichtBeursmelding } from "@/lib/overzicht/beursfilter";
import { kiezerOpTab } from "@/lib/period/kiezer-per-tab";
import { OverzichtBovenkant } from "./overzicht-bovenkant";
import { OverzichtWatNu } from "./overzicht-wat-nu";
import { OverzichtLogboek } from "./overzicht-logboek";
import { WeergaveSchakelaar } from "./weergave-schakelaar";
import { useWeergave } from "@/lib/use-weergave";
import { WEERGAVE_PARAM } from "@/lib/weergave";
import { kaartStand } from "@/lib/overzicht/bovenkant";
import { today } from "@/lib/reporting-date";
import { SprintPlanning } from "../insights/sprint-planning";
import { ClientFiles } from "./client-files";
import { DgmView } from "./dgm-view";
import { MetaView, MetaCampagnes } from "./meta-view";
import { LinkedInView, LinkedInCampagnes } from "./linkedin-view";
import { MicrosoftView, MicrosoftCampagnes } from "./microsoft-view";
import { GoogleView, GoogleCampagnes, GoogleForecast } from "./google-view";
import { ForecastSummaryTiles, ForecastTable } from "./forecast-table";
import { CrossChannelView } from "./cross-channel-view";
import { CampaignsPerChannel } from "./campaigns-per-channel";
import { BrandingView } from "./branding-view";
import { FullBrandingToggle } from "./full-branding-toggle";
import { EventSettings } from "./event-settings";
import { GeoCloneSettingsPanel } from "./geo-clone-settings";
import { ChannelConversionSettings } from "./channel-conversion-settings";
import { ConversieTrechterSettings } from "./conversie-trechter-settings";
import { Ga4Settings } from "./ga4-settings";
import { SearchConsoleSettings } from "./search-console-settings";
import { ChannelStructureAnalysis } from "./channel-structure-analysis";
import { GeoCloneScope } from "./geo-clone-scope";
import { TrackingAlert } from "./tracking-alert";
import { CodeRoodBanner } from "./code-rood-banner";
import { ClientNotes } from "./client-notes";
import { kanaalbalkCookieRegel, reserveerKaartenrij, type BalkGeheugen } from "@/lib/overzicht/kaartenrij";
import { SECTIE_RUIMTE, SectieKopBijeen } from "@/components/ui/sectie";
import { ClientReporting } from "./client-reporting";
import { BrandThemeProvider } from "../branding/brand-theme-provider";
import { BrandHeaderBar } from "../branding/brand-header-bar";
import { useClientData, zaaiClientData, zaadVervallen, type GoogleAntwoord } from "@/lib/use-client-data";
import { BandUitZaad, type BandZaad } from "./band-uit-zaad";
import { useChannelPeriodData } from "@/lib/use-channel-period-data";
import { useBlendedClientData, vergeetBlendedClientData, zaaiBlendedClientData, type BlendedAntwoord } from "@/lib/use-blended-client-data";
import { ClientDataProvider } from "@/lib/client-data-provider";
import { AnalysisProvider } from "@/lib/analysis-context";
import { Sectie } from "@/components/ui/sectie";
import { CollapsiblePanel } from "@/components/ui/disclosure";
import { Uitleg } from "@/components/ui/uitleg";
import { OnderdeelGrens } from "@/app/(app)/foutgrens";

interface Client {
  id: string;
  name: string;
  source?: string;
}

type Tab = "dashboard" | "campaigns" | "forecast" | "insights" | "outcomes" | "godview" | "sprint" | "reporting" | "dgm" | "second-opinion" | "files" | "settings";


type Channel = "google" | "meta" | "linkedin" | "microsoft" | "blended";

// Eén vaste lege lijst: `kanalen ?? []` maakte bij elke render een nieuwe, en dan ziet de memo om
// CrossChannelView elke keer een andere prop.
const GEEN_KANALEN: Kanaal[] = [];

// Een bekende viewer zolang het Overzicht-deel van zijn indeling niet gelezen is (het laadt, of het was
// niet te lezen): geen logboek en geen Wat nu op een kanaaltabblad (taak 6, docs/indeling-laden.md).
const GEEN_KIJKERBLOKKEN: ReadonlySet<BlokId> = new Set<BlokId>();

const CHANNELS: { id: Channel; label: string; icon: React.ReactNode }[] = [
  { id: "blended", label: "Alle kanalen", icon: <Layers className="w-3.5 h-3.5" /> },
  { id: "google", label: "Google Ads", icon: <BarChart3 className="w-3.5 h-3.5" /> },
  { id: "meta", label: "Meta", icon: <Megaphone className="w-3.5 h-3.5" /> },
  { id: "linkedin", label: "LinkedIn", icon: <Briefcase className="w-3.5 h-3.5" /> },
  { id: "microsoft", label: "Microsoft", icon: <Search className="w-3.5 h-3.5" /> },
];

/**
 * De kanaalkiezer, maar alleen voor de kanalen die deze klant écht heeft.
 *
 * Gemeten op de 71 accounts: 62 hebben alleen Google. Die zagen hier vier tabs, waarvan twee naar
 * een leeg scherm leidden en "Alle kanalen" hetzelfde toonde als het enige kanaal. Bij één kanaal
 * verdwijnt de balk daarom helemaal -- een kiezer met één knop is geen keuze.
 */
function ChannelTabs({ channel, onChange, beschikbaar, ladenMetBalk = false, rechts = null }: {
  channel: Channel;
  onChange: (c: Channel) => void;
  beschikbaar: readonly Kanaal[];
  /** De kanalen zijn nog onbekend en deze klant had de vorige keer een kanaalbalk. */
  ladenMetBalk?: boolean;
  /**
   * Rechts op dezelfde rij (de regel "Weergave: ...", alleen voor wie mag aanpassen). Zonder: precies
   * de balk van altijd, en bij een klant met één kanaal niets. Met: tabs en regel op één rij zonder wrap,
   * zodat de regel de band niet omlaag duwt waar er al tabs staan.
   */
  rechts?: React.ReactNode;
}) {
  // Alleen naast echte tabs (of hun gereserveerde plek): bij een klant met één kanaal kwam er anders een
  // nieuwe rij boven de band zodra de rechten binnen waren, en die duwde de band omlaag (dezelfde
  // verschuiving die ladenMetBalk wegwerkt). Zonder tabs dus ook geen regel hier; de pagina zet hem dan
  // in de kopregel (weergaveRegelPlek), en dit is alleen nog de vangrail.
  if (rechts && (zichtbareTabs(beschikbaar).length > 0 || ladenMetBalk)) {
    return (
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0"><ChannelTabs channel={channel} onChange={onChange} beschikbaar={beschikbaar} ladenMetBalk={ladenMetBalk} /></div>
        {rechts}
      </div>
    );
  }
  const toegestaan = zichtbareTabs(beschikbaar);
  if (toegestaan.length === 0) {
    // Zolang de kanalen onbekend zijn: de hoogte van de balk reserveren als deze klant er de
    // vorige keer een had. De balk verscheen anders ná de band en duwde die zestig pixels omlaag
    // (CLS 0,17). Zonder herinnering niets: de meeste klanten hebben één kanaal en dus geen balk.
    return ladenMetBalk ? <div className="h-9 w-72 max-w-full rounded-lg bg-gray-100" aria-hidden /> : null;
  }
  const zichtbaar = CHANNELS.filter((c) => (toegestaan as string[]).includes(c.id));
  return (
    <div className="flex max-w-full gap-1 overflow-x-auto bg-gray-100 rounded-lg p-1 w-fit">
      {zichtbaar.map((c) => (
        <button
          key={c.id}
          onClick={() => onChange(c.id)}
          aria-pressed={channel === c.id}
          className={`flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            channel === c.id ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground hover:text-brand-gray"
          }`}
        >
          {c.icon}
          {c.label}
        </button>
      ))}
    </div>
  );
}

// De gegroepeerde IA, sinds 10 december 2026 voor elke klant (eerder alleen de demo-klanten).
// De 11 losse tabs worden vier secties met sub-navigatie; de nieuwe termen (Analyseren /
// Bevindingen / Doelen & voortgang) vervangen de oude labels. De tab-INHOUD verandert niet —
// alleen de navigatie hergroepeert (activeTab blijft dezelfde id-set).
const CLIENT_SECTIONS: { id: string; label: string; icon: React.ReactNode; tabs: Tab[] }[] = [
  { id: "prestaties", label: "Prestaties", icon: <BarChart3 className="w-4 h-4" />, tabs: ["dashboard", "campaigns", "forecast"] },
  { id: "analyse", label: "Analyse & advies", icon: <Lightbulb className="w-4 h-4" />, tabs: ["insights", "outcomes", "godview", "second-opinion"] },
  { id: "planning", label: "Planning & rapportage", icon: <Kanban className="w-4 h-4" />, tabs: ["sprint", "dgm", "reporting", "files"] },
  { id: "instellingen", label: "Instellingen", icon: <Settings className="w-4 h-4" />, tabs: ["settings"] },
];
const TAB_LABELS: Record<Tab, string> = {
  dashboard: "Overzicht", campaigns: "Campagnes", forecast: "Prognose",
  insights: "Analyseren", outcomes: "Bevindingen", godview: "God View", "second-opinion": "Second opinion",
  sprint: "Sprint", dgm: "Doelen & voortgang", reporting: "Rapporten", files: "Bestanden",
  settings: "Instellingen",
};

// eenRegel (de nieuwe weergave): de twee rijen breken niet af maar schuiven opzij binnen hun vak
// (het klantdashboard zet er een schuifbaar vak omheen). Op een telefoon waren het drie regels
// knoppen boven het eerste cijfer; zo zijn het er altijd twee.
function GroupedTabNav({ activeTab, onChange, sopErrorCount, eenRegel = false, metGodView = true }: { activeTab: Tab; onChange: (t: Tab) => void; sopErrorCount: number; eenRegel?: boolean; metGodView?: boolean }) {
  // Zonder God View valt een activeTab "godview" hieronder terug op de eerste sectie. Dat kan nu niet
  // gebeuren: activeTab is alleen React-state (geen URL) en "godview" komt alleen uit deze navigatie.
  // Koppel je activeTab ooit aan de URL, weiger "godview" dan ook daar voor een niet-demo-klant.
  const secties = metGodView ? CLIENT_SECTIONS : CLIENT_SECTIONS.map((s) => ({ ...s, tabs: s.tabs.filter((t) => t !== "godview") }));
  const activeSection = secties.find((s) => s.tabs.includes(activeTab)) ?? secties[0];
  const regel = eenRegel ? "w-max [&>button]:shrink-0 [&>button]:whitespace-nowrap" : "flex-wrap";
  // B20: de actieve sectie en tab in beeld in een schuifbare tabbalk (alleen zijwaarts: "nearest"
  // laat de pagina staan als de knop al zichtbaar is).
  const actieveTabRef = useRef<HTMLButtonElement | null>(null);
  const actieveSectieRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    for (const el of [actieveSectieRef.current, actieveTabRef.current]) {
      if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [activeTab]);
  return (
    <div className="space-y-2">
      {/* Top: de vier secties */}
      <div className={`flex gap-1 bg-gray-100 rounded-lg p-1 ${eenRegel ? regel : "w-fit flex-wrap"}`}>
        {secties.map((s) => {
          const active = s.id === activeSection.id;
          const showBadge = s.tabs.includes("files") && sopErrorCount > 0;
          return (
            <button key={s.id} onClick={() => onChange(s.tabs[0])} ref={active ? actieveSectieRef : undefined} aria-current={active ? "true" : undefined}
              className={`flex items-center gap-2 px-4 py-2 lg:max-2xl:px-3 lg:max-2xl:py-1.5 rounded-md text-sm font-medium transition-colors ${active ? "bg-card text-brand-blue-ink shadow-sm" : "text-muted-foreground hover:text-brand-gray"}`}>
              {s.icon}{s.label}
              {showBadge && <span className="ml-1 px-1.5 py-0.5 text-micro font-bold rounded-full bg-red-500 text-white">{sopErrorCount}</span>}
            </button>
          );
        })}
      </div>
      {/* Sub-navigatie binnen de sectie (alleen bij meer dan één) */}
      {activeSection.tabs.length > 1 && (
        <div className={`flex gap-1 pl-1 ${regel}`}>
          {activeSection.tabs.map((t) => {
            const active = activeTab === t;
            return (
              <button key={t} onClick={() => onChange(t)} ref={active ? actieveTabRef : undefined} aria-current={active ? "page" : undefined}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-lead font-medium transition-colors ${active ? "bg-brand-blue text-white" : "bg-gray-100 text-muted-foreground hover:text-brand-gray"}`}>
                {TAB_LABELS[t]}
                {t === "files" && sopErrorCount > 0 && <span className="px-1.5 py-0.5 text-micro font-bold rounded-full bg-red-500 text-white">{sopErrorCount}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Apart component omdat usePeriod alleen binnen de PeriodProvider werkt, en de provider zit
// om de return van ClientDashboard heen.
//
// jaarlijkseEditie: de kiezer waarschuwt dat "voorgaande periode" bij een jaarlijkse beurs de
// aanloop met de nasleep vergelijkt. Die waarschuwing bestond, maar de vlag werd hier nooit
// meegegeven, dus hij kon in productie niet verschijnen. maxMaand: de eindmaand van de presets,
// zodat je met de hand niet voorbij het eind van de data kunt kiezen. klaar: dezelfde poort als de
// KPI-band; tot de stand bekend is, is eindMaand de kalender, en dan toonde de kiezer een venster
// dat even later versprong (review [8]).
//
// De snelkoppelingen 3, 6 en 12 maanden staan ernaast (bouwplan fase 2): de drie vensters die je
// het vaakst wisselt, zonder eerst het paneel te openen. Ze zetten de bestaande presets via
// dezelfde periode.set; er komt geen tweede periodemodel bij.
//
// snelVanafTablet (de nieuwe weergave): op een telefoon staan de snelkoppelingen niet los boven de
// kiezer. Dezelfde drie vensters staan in het paneel van de kiezer; de losse rij kostte daar
// veertig pixels boven het eerste cijfer. `contents` in de gewone weergave: dan doet het vak niet
// mee in de opmaak en staat alles precies waar het stond.
function DashboardPeriodPicker({ jaarlijkseEditie, klaar, snelVanafTablet = false }: { jaarlijkseEditie: boolean; klaar: boolean; snelVanafTablet?: boolean }) {
  const periode = usePeriod();
  return (
    <>
      <div className={snelVanafTablet ? "hidden sm:block" : "contents"}>
      <PeriodeSnelkoppelingen
        preset={periode.preset}
        laden={!klaar}
        onKies={(preset) => periode.set(preset, null, periode.comparison)}
      />
      </div>
      <PeriodSelector
        jaarlijkseEditie={jaarlijkseEditie}
        laden={!klaar}
        maxMaand={periode.eindMaand}
        value={{
          preset: periode.preset, custom: periode.custom, comparison: periode.comparison,
          range: periode.range, compareRange: periode.compareRange,
        }}
        onChange={(v) => periode.set(v.preset, v.custom, v.comparison)}
      />
    </>
  );
}

export function ClientDashboard({ client: clientVanPagina, bewaardeWeergave = null, kanaalbalkVanServer = null, blendedVanServer = null, instellingenVanServer = null, googleVanServer = null, periodeVanServer = null, vandaagVanServer = null, indelingVanServer = null, kijkerVanServer = null }: {
  client: Client;
  /** De weergave zoals de server hem in de cookie las (lib/weergave.ts), zodat de eerste render al
   *  de gekozen kop toont in plaats van eerst de vertrouwde en dan de nieuwe. */
  bewaardeWeergave?: string | null;
  /** Of deze klant de vorige keer een kanaalbalk had, zoals de server het in de cookie las
   *  (lib/overzicht/kaartenrij.ts): dan staat de vrijgehouden rij al in de eerste HTML. */
  kanaalbalkVanServer?: BalkGeheugen;
  /** Het antwoord van de blended route en de client_settings-rij, door de server al gelezen terwijl
   *  hij de pagina stuurde (lib/overzicht/zaad-server.ts). Beloften, niet afgewacht: ze komen in
   *  dezelfde respons na. Null (een navigatie binnen de app: de server las niets) of een belofte
   *  met null (geen toegang, een fout): dan vraagt de browser het zelf, zoals het was. Het blended
   *  antwoord kan ook "geen data" zijn ({ error }): de uitkomst van de 404 van de route. */
  blendedVanServer?: Promise<Zaad<BlendedAntwoord> | null> | null;
  instellingenVanServer?: Promise<Zaad<{ rij: ClientSettingsRow | null }> | null> | null;
  /** Het antwoord van de Google-route, idem; alleen een geslaagd antwoord (zaad-server.ts). */
  googleVanServer?: Promise<Zaad<GoogleAntwoord> | null> | null;
  /** De bewaarde periode zoals de server hem uit de cookie las (lib/period/periode-cookie.ts). */
  periodeVanServer?: PeriodeKeuzeMetDag | null;
  /** Vandaag volgens de server: de kerncijfers uit het zaad rekenen in de browser met dezelfde dag. */
  vandaagVanServer?: string | null;
  /** De indeling van deze klant zoals de server hem las (lib/indeling/indeling-server.ts), zodat het
   *  Overzicht niet eerst Standaard toont en dan omspringt. Null: de browser vraagt hem zelf. */
  indelingVanServer?: IndelingAntwoord | null;
  /** Of de vrager een viewer is, zoals de server de sessie las; null = onbekend (zie use-indeling.ts). */
  kijkerVanServer?: boolean | null;
}) {
  // Het zaad klaarleggen VOOR de hooks hieronder hun eerste verzoek doen (dat gebeurt in een
  // effect, dus na deze render). Tijdens het renderen en niet in een effect: de effecten van de
  // kinderen lopen vóór die van deze component, en dan was het eerste verzoek al weg. Het mag
  // hier, want het is herhaalbaar: dezelfde belofte twee keer zaaien doet niets, op de server
  // doet het helemaal niets (zaadbak.ts), en er verandert geen staat door.
  // De naam uit de klantenlijst (GET /api/klanten, useKlanten). De pagina kent alleen het id en gaf
  // dat als naam mee, waardoor de kop "gads-3905031513" liet zien in plaats van de klantnaam. Zolang
  // de lijst laadt of de klant er niet in staat, blijft het id staan.
  const { klanten } = useKlanten();
  const naamUitLijst = klanten.find((k) => k.id === clientVanPagina.id)?.name;
  const client = useMemo<Client>(
    () => (naamUitLijst && naamUitLijst !== clientVanPagina.name ? { ...clientVanPagina, name: naamUitLijst } : clientVanPagina),
    [clientVanPagina, naamUitLijst],
  );
  zaaiBlendedClientData(client.id, blendedVanServer);
  zaaiClientSettingsRij(client.id, instellingenVanServer);
  zaaiClientData(client.id, googleVanServer);
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");
  // DE KANAALKEUZE WOONT IN DE ADRESBALK (?kanaal=meta; bouwplan fase 2). Hier stond een useState:
  // een herlaad sprong terug naar "Alle kanalen", Terug verliet de klant, en een link naar één
  // kanaal bestond niet. De wissel zelf gaat via history.pushState en kost geen navigatie, geen
  // serverwerk en geen verzoek; ?geo= en ?demo= blijven staan (lib/adresbalk.ts). `kanaalUitAdres`
  // is het kanaal zoals het er staat; wat er getoond wordt (`channel`) volgt verderop, als bekend
  // is welke kanalen deze klant heeft.
  const searchParams = useSearchParams();
  const kanaalRuw = searchParams.get(KANAAL_PARAM);
  const [kanaalUitAdres, kiesKanaalInAdres] = useUrlKeuze<Kanaal>({
    waarde: kanaalUitUrl(kanaalRuw),
    leesNu: () => kanaalUitUrl(leesAdresbalk().get(KANAAL_PARAM)),
    schrijf: (k) => schrijfAdresbalk((p) => { if (k) p.set(KANAAL_PARAM, k); else p.delete(KANAAL_PARAM); }, "push"),
  });
  const setChannel = useCallback((c: Channel) => kiesKanaalInAdres(c === "blended" ? null : c), [kiesKanaalInAdres]);
  // De schakelaar "Nieuwe weergave" (bouwplan fase 3): per gebruiker bewaard, standaard aan (sinds 16
  // december 2026; wie zelf "oud" koos houdt die), en met ?weergave= voorop zodat de meting hem kan openen (lib/weergave.ts; de server geeft de
  // bewaarde keuze mee uit de cookie, zodat de kop niet verspringt bij het laden). Uit: de pagina is wat
  // hij was. Aan: de merkregel, de kanaalkaarten, de tegels en de hoofdgrafiek van
  // OverzichtBovenkant, en onder de bovenkant de herschikte opbouw van fase 5 op elk tabblad (de
  // prop `nieuw` van CrossChannelView, GoogleView, MetaView, LinkedInView en MicrosoftView).
  const [weergave, zetWeergave] = useWeergave(searchParams.get(WEERGAVE_PARAM), bewaardeWeergave);
  const nieuweWeergave = weergave === "nieuw";
  // De periode in de adresbalk (?periode=, ?vergelijk=): dezelfde keuze als de PeriodProvider al
  // bewaart, geen tweede model. Bijstellen vervangt het adres (replace): Terug hoort naar het
  // vorige kanaal te gaan, niet door vijf periodes terug te lopen.
  //
  // In de nieuwe weergave met de keuze per dag erbij (lib/period/dag-keuze.ts): een event, vrije
  // datums, de vorige editie, een vrije vergelijking. Een oud adres leest daar precies zoals hier.
  const periodeAdres = useMemo((): UrlKoppeling<PeriodeKeuzeMetDag> => (nieuweWeergave ? {
    waarde: metDagUitParams(searchParams),
    leesNu: () => metDagUitParams(leesAdresbalk()),
    schrijf: (k) => schrijfAdresbalk((p) => zetMetDagParams(p, k), "replace"),
  } : {
    waarde: periodeUitParams(searchParams),
    leesNu: () => periodeUitParams(leesAdresbalk()),
    schrijf: (k) => schrijfAdresbalk((p) => zetPeriodeParams(p, k), "replace"),
  }), [searchParams, nieuweWeergave]);
  // De kerncijfers die de server al uit het zaad rekent (band-uit-zaad.tsx), zolang de hooks
  // hieronder laden. Alleen met beide antwoorden van de server, en alleen als server en browser
  // dezelfde periode kennen: uit de adresbalk, of uit de cookie die de server meegaf. Zonder een
  // van beide begint de PeriodProvider op de standaard en leest hij daarna localStorage; dan zou
  // het getal uit het zaad kunnen verspringen, en wacht de band op de hooks zoals altijd. En niet
  // met een belofte die de router na meer dan een minuut terugbrengt (zaadNogVers, zaadbak.ts).
  //
  // En niet bij een keuze per dag (een event, vrije datums): die telt de server niet uit het zaad
  // (dat zijn maandreeksen), dus dan wachten de tegels op de telling per dag.
  const periodeBekend = periodeVanServer !== null || periodeUitParams(searchParams) !== null;
  const dagKeuzeBekend = nieuweWeergave && !!(periodeAdres.waarde ?? periodeVanServer)?.dag;
  const zaadAanbod = useMemo((): BandZaad | null => (
    googleVanServer && blendedVanServer && vandaagVanServer && periodeBekend && !dagKeuzeBekend && zaadNogVers(googleVanServer)
      ? { clientId: client.id, google: googleVanServer, blended: blendedVanServer, kanaal: kanaalUitAdres, vandaag: vandaagVanServer }
      : null
  ), [client.id, googleVanServer, blendedVanServer, vandaagVanServer, periodeBekend, dagKeuzeBekend, kanaalUitAdres]);
  // Alleen gebruikt voor het bronbijschrift verderop. isDemoMode() leest window.location, dus dit
  // hoort in een effect en niet in de eerste render -- anders rendert de server iets anders dan de
  // client en klapt de hydratie eruit.
  const [demoModus, setDemoModus] = useState(false);
  useEffect(() => { setDemoModus(isDemoClient(client.id)); }, [client.id]);

  const clientData = useClientData(client.id);
  // De blended route, voor ÉLKE klant en meteen bij de mount (fase 1, stap 4). Hij draagt wat het
  // Overzicht nodig heeft: de maandreeks per kanaal voor de KPI-band, de syncstand per kanaal
  // (<kanaal>_connections is in de browser niet leesbaar), en welke dagkanalen deze klant heeft.
  // Eerder startte hij pas nadat vier aanwezigheidsproefjes (laadBeschikbareKanalen) klaar waren,
  // en alleen bij een niet-Google-kanaal: een waterval proefjes -> route -> band. Een klant zonder
  // enige data krijgt een 404; dat is de terugvalweg hieronder. CrossChannelView en de
  // kanaalprovider lezen dezelfde hook; meerdere mounts geven één verzoek.
  const blendedStand = useBlendedClientData(client.id);

  // Welke kanalen deze klant heeft, per kanaal uit de bron die het al weet:
  // - Google uit het Google-antwoord zelf (een maand met data): de band toont Google live, dus een
  //   account dat nog niet in de database gesynct is, is er hier wel.
  // - De drie dagkanalen uit perKanaal van de blended route (alleen kanalen met rijen staan erin).
  // - En het proefje laadBeschikbareKanalen (vier verzoeken met limit 1 en één kolom) als RACE
  //   ernaast, niet erna: het vertrekt bij de mount, tegelijk met de twee routes, en wie het eerst
  //   antwoordt bepaalt de dagkanalen. Zo hangt de kanalenlijst van een klant met alleen Google
  //   (62 van de 71) niet aan de duur van de blended route, en is een routefout (404 bij een klant
  //   zonder fact_core-rijen) geen tweede ronde: het antwoord van het proefje ligt er dan al.
  //   EEN UITZONDERING: stuurt de server het antwoord van de route met de pagina mee
  //   (lib/overzicht/zaad-server.ts), dan valt er niets te racen. Het antwoord is er dan vóór het
  //   proefje kon terugkomen, en de vier verzoeken waren bij elke paginalaad voor niets. Het
  //   proefje vertrekt in dat geval alleen nog als het zaad niets bruikbaars bleek te dragen, de
  //   route een fout geeft (ook "geen data" uit het zaad zelf) of PROEFJE_WACHT_MS stil blijft:
  //   proefjeNodig in lib/kanalen/beschikbaar.ts.
  // De route gaat voor zodra hij er is: hij is ook de bron van de cijfers in de band.
  const [proefje, setProefje] = useState<{ clientId: string; kanalen: Kanaal[] } | null>(null);
  const routeKlaar = !blendedStand.loading && blendedStand.error === null && blendedStand.perKanaal !== null;
  const routeFout = blendedStand.error !== null;
  // Welke belofte van de server niets bruikbaars droeg (geen toegang, een fout daar, de stroom
  // brak af). Tot dat blijkt geldt het zaad als verwacht. Vastgehouden als de belofte zelf: een
  // volgende paginalaad brengt een nieuwe mee, en die begint weer als verwacht.
  const [zaadZonderAntwoord, setZaadZonderAntwoord] = useState<unknown>(null);
  useEffect(() => {
    if (!blendedVanServer) return;
    let levend = true;
    Promise.resolve(blendedVanServer).then((z) => !z, () => true).then((leeg) => { if (levend && leeg) setZaadZonderAntwoord(blendedVanServer); });
    return () => { levend = false; };
  }, [blendedVanServer]);
  const zaadVerwacht = blendedVanServer != null && zaadZonderAntwoord !== blendedVanServer;
  // Voor welke klant de route te lang stil bleef. Per klant: na een klantwissel begint de klok opnieuw.
  const [routeStilVoor, setRouteStilVoor] = useState<string | null>(null);
  useEffect(() => {
    if (routeKlaar || routeFout) return;
    const klok = setTimeout(() => setRouteStilVoor(client.id), PROEFJE_WACHT_MS);
    return () => clearTimeout(klok);
  }, [client.id, routeKlaar, routeFout]);
  const startProefje = proefjeNodig({
    routeKlaar, routeFout, routeStil: routeStilVoor === client.id, proefjeBekend: proefje?.clientId === client.id, zaadVerwacht,
  });
  useEffect(() => {
    if (!startProefje) return;
    let levend = true;
    laadBeschikbareKanalen(dbSelectAlsSupabase, client.id)
      .then((k) => { if (levend) setProefje({ clientId: client.id, kanalen: k }); })
      .catch(() => { if (levend) setProefje({ clientId: client.id, kanalen: [] }); });
    return () => { levend = false; };
  }, [client.id, startProefje]);
  // null = nog niet bekend. Dat onderscheid telt: "nog niet weten" mag er niet uitzien als
  // "geen kanalen", anders flitst de lege staat op bij elke navigatie.
  const googleData = clientData.data;
  const routePerKanaal = blendedStand.perKanaal;
  // De regel zelf (wie gaat voor, wanneer is het nog onbekend) staat in kanalenUitBronnen
  // (lib/kanalen/beschikbaar.ts) en is daar getoetst.
  const kanalenNu = useMemo((): Kanaal[] | null => kanalenUitBronnen({
    googleLaadt: clientData.loading,
    google: googleHeeftData(googleData),
    route: routeKlaar ? (routePerKanaal ?? []).map((r) => r.kanaal) : null,
    proefje: proefje?.clientId === client.id ? proefje.kanalen : null,
  }), [client.id, clientData.loading, googleData, routeKlaar, routePerKanaal, proefje]);
  // Eenmaal bekend blijft de lijst staan terwijl een bron opnieuw laadt (de Google-route na het
  // opslaan van de instellingen zet `loading` weer op true): het zijn dezelfde kanalen, en zonder
  // dit sprong de periodekiezer bij elke opslag terug naar "laden", ook op een Meta-, LinkedIn- of
  // Microsoft-tab, die de Google-route niet eens leest.
  const [kanalenBekend, setKanalenBekend] = useState<{ clientId: string; kanalen: Kanaal[] } | null>(null);
  useEffect(() => { if (kanalenNu) setKanalenBekend({ clientId: client.id, kanalen: kanalenNu }); }, [client.id, kanalenNu]);
  const kanalenGeladen = kanalenNu ?? (kanalenBekend?.clientId === client.id ? kanalenBekend.kanalen : null);
  // ?demokanaal=<kanaal>: alleen een demo-klant doet alsof hij één kanaal heeft (de browserpoort opent zo
  // elk sjabloon op een klant met één kanaal; lib/indeling/kanaal-sjabloon.ts). Elke andere klant: niets.
  const demoKanaalParam = searchParams.get(DEMO_KANAAL_PARAM);
  const kanalen = useMemo(
    () => kanalenMetDemoKanaal({ demo: isDemoClientId(client.id), ruw: demoKanaalParam, kanalen: kanalenGeladen }),
    [client.id, demoKanaalParam, kanalenGeladen],
  );

  // Het sjabloon van deze klant en de kanaaltaal van de kerncijfers (fase 1 van de
  // dashboard-indelingen, lib/indeling/use-indeling.ts). Uit de twee routes die hierboven al laden;
  // alleen de opgeslagen keuze is een eigen, klein verzoek. Een klant met omzet ziet precies wat hij
  // zag; een leadklant Leads en CPL in plaats van "Omzet € 0" en een lege ROAS.
  const indeling = useIndeling({
    clientId: client.id,
    google: { data: clientData.data, laadt: clientData.loading },
    blended: { data: blendedStand.data, laadt: blendedStand.loading },
    perKanaal: blendedStand.perKanaal,
    beginwaarde: indelingVanServer,
    kijkerVanServer,
  });
  const toegang = useAccess();
  // De voorstelbalk alleen voor wie mag kiezen; een meekijker nooit (zie sjabloon-voorstelbalk.tsx).
  // Hij staat ONDER de kerncijfers, niet erboven zoals schets (a): hij verschijnt pas als de keuze,
  // de instellingen en beide routes binnen zijn, en de band staat er dan al (uit het zaad). Erboven
  // schoof hij bij elke klant zonder keuze, ook een met omzet, het hele Overzicht 40 tot 90 px omlaag.
  const voorstelbalk = (
    <SjabloonVoorstelbalk voorstel={indeling.voorstel} keuze={indeling.keuze}
      kanKiezen={!toegang.loading && toegang.can("settings:write")} onKies={indeling.kies} />
  );

  // Wat er getoond wordt: het kanaal uit de adresbalk, bijgesteld zodra bekend is wat deze klant
  // heeft (geldigeKeuze, via kanaalkeuzeUitUrl). Zonder dat bijstellen blijf je hangen op een
  // kanaal dat deze klant niet heeft: ?kanaal=meta bij een klant met alleen Google liet een leeg
  // scherm zien onder een tab die niet eens bestond. Afgeleid en geen eigen state: de adresbalk
  // is de bron, en een tweede kopie kan ervan afwijken.
  const channel: Channel = kanaalkeuzeUitUrl(kanaalUitAdres, kanalen);
  // Het kanaal voor het deel ONDER de bovenkant (het hele kanaaltabblad), een render later dan de
  // klik. Een kanaalwissel brak in één synchrone render het oude tabblad af en bouwde het nieuwe
  // op, samen met de kaarten, de tegels en de grafiek: gemeten één lange taak per wissel (76 tot
  // 141 ms, bij een vier keer tragere processor 443 tot 1076 ms), en de gekozen kaart lichtte pas
  // op als dat allemaal klaar was. Nu krijgen de kaarten, de tegels en de grafiek het kanaal
  // meteen, en volgt het tabblad in een render die React mag onderbreken. Zolang het achterloopt
  // staat het gedimd en met aria-busy (zie verderop): boven staan dan al de cijfers van het
  // nieuwe kanaal en eronder nog het oude tabblad, en dat mag niet als één geheel lezen. De
  // cijfers zelf veranderen niet, alleen het moment waarop het tabblad wisselt.
  // ALLEEN IN DE NIEUWE WEERGAVE. Met de schakelaar uit wisselt het tabblad in dezelfde render als
  // de tabs en de band, zoals het altijd deed: de oude weergave mag alleen sneller worden, niet
  // anders, en een moment met de band van het ene kanaal boven het tabblad van het andere is anders.
  const naarBeoordelen = useCallback(() => setActiveTab("outcomes"), []);
  const naarInstellingen = useCallback(() => setActiveTab("settings"), []);
  const kanaalUitgesteld = useDeferredValue(channel);
  const kanaalOnder: Channel = nieuweWeergave ? kanaalUitgesteld : channel;
  const onderLooptAchter = kanaalOnder !== channel;

  // ── De indeling van het Overzicht (dashboard-indelingen fase 3) ─────────────────────────────────
  // ?indeling= gaat voor (de poorten openen zo een vaste indeling, lib/indeling/indeling-url.ts), dan
  // de keuze van de klant, dan de bureaustandaard, dan Standaard; NIET het voorstel (kiesIndeling).
  // Dit is de indeling van "Alle kanalen". Een kanaaltabblad heeft sinds fase 7 een EIGEN indeling
  // (hieronder, kanaalTekst; lib/indeling/kanaal-indeling.ts), en een klant met één kanaal heeft geen
  // "Alle kanalen" en ziet dus altijd zijn kanaaltabblad. Met
  // Standaard tekent alles precies wat het tekende (isStandaardOpmaak); anders krijgt de bovenkant te
  // horen of de grafiek en het logboek erin staan, en CrossChannelView welke rasterblokken.
  const indelingParam = searchParams.get(INDELING_PARAM);
  // De editor (fase 4): zolang hij open staat, toont het Overzicht het concept als live voorbeeld; dat
  // gaat voor alles, ook voor ?indeling=. Met ?editor=open opent hij meteen (de rookproef en de
  // kaartoverloop openen zo het paneel), maar alleen voor wie mag aanpassen.
  const [editorOpen, setEditorOpen] = useState(() => editorUitUrl(searchParams.get(EDITOR_PARAM)));
  const [concept, setConcept] = useState<DashboardIndeling | null>(null);
  // Verdwijnt de editor zonder te sluiten (een ander tabblad of kanaal), dan ook het concept en de
  // open stand: anders toonde de pagina bij terugkeer nog het oude voorbeeld, terwijl de editor
  // opnieuw begon bij wat opgeslagen is, en bewaarde Opslaan iets anders dan er stond. Tijdens het
  // renderen en alleen bij de overgang (react.dev, "Adjusting some state when a prop changes"): zo
  // blijft ?editor=open werken als het kanaal pas na het laden op Alle kanalen uitkomt.
  const editorKan = activeTab === "dashboard" && channel === "blended";
  const [editorKon, setEditorKon] = useState(editorKan);
  if (editorKan !== editorKon) {
    setEditorKon(editorKan);
    if (!editorKan) { setEditorOpen(false); setConcept(null); }
  }
  // "Niet voor klant": de server liet die blokken voor een viewer al weg (lib/indeling/kijker.ts).
  // Hier nog eens, voor wat de server niet uitlevert: de productstandaard en ?indeling=. Zolang de rol
  // nergens bekend is (geen leesbaar antwoord, geen rol van de server, /api/me onderweg of zonder rol),
  // valt dit DICHT (kijkerVoorPagina): anders zag een viewer bij een trage database eerst het logboek
  // en Wat nu, die daarna verdwenen, en bij een mislukte lezing de productstandaard met de blokken die
  // het bureau voor de klant verborg. Een mislukte nieuwe lezing maakt een bekende rol niet onbekend
  // (voegLezingSamen in de hook).
  const kijker = kijkerVoorPagina(indeling, toegang);
  const geldendeIndeling = useMemo(
    () => kiesIndeling({ url: null, keuze: indeling.klantIndeling, bureau: indeling.bureauIndeling }),
    [indeling.klantIndeling, indeling.bureauIndeling],
  );
  const getoond = useMemo(
    () => kiesIndeling({ url: indelingUitUrl(indelingParam), keuze: indeling.klantIndeling, bureau: indeling.bureauIndeling }),
    [indelingParam, indeling.klantIndeling, indeling.bureauIndeling],
  );
  // Taak 6: zonder beginwaarde (een navigatie binnen de app) is er tot de eerste lezing GEEN indeling, en
  // tekent Alle kanalen een laadvlak in plaats van de standaard die daarna omsprong. Niet met ?indeling=
  // of een concept: die hangen niet van de lezing af. Tijdens het wachten is het ook geen standaardopmaak,
  // zodat Wat nu niet eerst los staat en daarna het raster in springt. Een viewer (of een nog onbekende
  // rol) wacht tot het Overzicht-deel gelezen is, ook na INDELING_WACHT_MS, en krijgt als de pogingen op
  // zijn KIJKER_DICHT met een melding: de productstandaard toonde hem de blokken die het bureau verborg.
  const overzichtPagina = overzichtVoorPagina({
    laadt: indeling.overzichtLaadt, kijker, gelezen: indeling.overzichtGelezen, mislukt: indeling.overzichtMislukt,
    metUrl: getoond.bron === "url", metConcept: concept !== null,
  });
  const overzichtWacht = overzichtPagina.wacht;
  const overzichtDicht = overzichtPagina.dicht;
  const dashboardIndeling = useMemo(() => {
    if (overzichtDicht) return KIJKER_DICHT;
    const gekozen = concept ?? getoond.indeling;
    return kijker ? voorKijker(gekozen) : gekozen;
  }, [concept, getoond, kijker, overzichtDicht]);
  const standaardOpmaak = !overzichtWacht && isStandaardOpmaak(dashboardIndeling);
  const indelingWeergave = nieuweWeergave ? "nieuw" : "oud";
  const indelingBlokken = blokkenVanIndeling(dashboardIndeling, indelingWeergave);
  // Een tekst en geen lijst: CrossChannelView staat in memo.
  const rasterTekst = standaardOpmaak ? null : rasterBlokken(indelingBlokken, indelingWeergave).join(",");
  const metricsTekst = standaardOpmaak ? null : metricsAlsTekst(instellingenVanIndeling(dashboardIndeling, indelingWeergave));
  // De knop "Pagina aanpassen" in de paginakop (besluit eigenaar 7-8 december 2026; was de balk
  // "Indeling: ... [Aanpassen]" onder de kerncijfers): Growth+ en settings:write (de server zegt het in
  // rechten.eigen). Op "Alle kanalen" opent hij de Overzicht-editor, op een kanaaltabblad die van het
  // kanaal (magAanpassenKanaal, hieronder). Zonder die rechten: niets, ook geen uitgegrijsde knop; dat
  // eigen indelingen bij Growth horen, staat in het beheer.
  const magAanpassen = indeling.rechten.eigen && !kijker;
  // Tijdens het wachten (taak 6) staat op Alle kanalen het laadvlak van de grafiek, niet de grafiek: het
  // beurssjabloon (en een eigen lijst) heeft hem niet, en dan stond hij er eerst en verdween hij daarna.
  // Nu wordt het vlak de grafiek, of verdwijnt een laadvlak.
  const kopMetGrafiek = standaardOpmaak || overzichtWacht || channel !== "blended" || indelingBlokken.includes("maandtrend");
  const grafiekWacht = overzichtWacht && channel === "blended";
  // Op een kanaal staan het logboek en Wat nu er los van de indeling. Een viewer krijgt ze daar alleen
  // als zijn GELDENDE indeling ze toont (zonder ?indeling=, net als de route): de route
  // /api/overzicht/logboek weigert hem anders met een 403 (lib/indeling/kijker-toegang.ts), en dan
  // stond er een foutmelding op de plek van het blok.
  // Alleen voor een BEKENDE viewer, niet zolang de rol nog onbekend is (kijkerOnbekend): anders zag
  // elke andere rol bij een trage sessielezing op een kanaaltabblad eerst geen logboek en Wat nu, en
  // sprong de opmaak daarna. Een viewer die in die korte tijd nog onbekend is, krijgt het blok heel
  // even te zien, maar de route geeft hem een 403 of 503 zonder data.
  const kijkerZeker = indeling.kijker || toegang.role === "viewer";
  // Fail-closed (taak 6): zolang het Overzicht-deel niet gelezen is (het laadt, of het bleef na de nieuwe
  // poging onleesbaar: klantIndeling undefined), krijgt een bekende viewer ze niet, ook niet na de wacht.
  // Anders gaf de productstandaard ze hem, en weigerde de route daarna met een 403.
  const kijkerZicht = useMemo(() => (kijkerZeker ? (indeling.klantIndeling === undefined ? GEEN_KIJKERBLOKKEN : kijkerBlokIds(geldendeIndeling.indeling)) : null), [kijkerZeker, indeling.klantIndeling, geldendeIndeling]);
  const kijkerZiet = (id: "logboek" | "watnu") => kijkerZicht?.has(id) ?? true;
  // En het adres zelf rechtzetten als er iets staat wat niet kan (een onbekend kanaal, een kanaal
  // dat deze klant niet heeft, of een kanaal bij een klant zonder kiezer): dan staat er geen adres
  // boven dat iets anders beweert dan het scherm. Alleen weghalen, nooit toevoegen, en als
  // vervanging (replace): Terug hoort niet naar het ongeldige adres te leiden.
  useEffect(() => {
    if (!kanalen) return;
    const ruw = leesAdresbalk().get(KANAAL_PARAM);
    if (ruw !== null && kanaalParamRechtgezet(ruw, kanalen) === null) {
      schrijfAdresbalk((p) => p.delete(KANAAL_PARAM), "replace");
    }
  }, [kanalen, kanaalRuw]);
  // Beurs-scope; initieel en live gestuurd door ?geo= uit het menu (Fase 3), daarna ook
  // via de kiezer in de view aanpasbaar.
  const geoParam = searchParams.get(GEO_PARAM);
  const [geoClone, setGeoClone] = useState<string | null>(geoParam);
  useEffect(() => { setGeoClone(geoParam); }, [geoParam]);
  const [sopErrors, setSopErrors] = useState<SopError[]>([]);
  // KPI-rij bovenaan: "deze kpi header rij moet standaard alles tonen. bij filtering pas kanaal
  // specifiek" -- op "blended" (de standaard) telt hij alle kanalen op, op een gekozen kanaal
  // toont hij alleen dat kanaal. Voorheen las PeriodSummary altijd clientData.data (Google), ook
  // op de Meta/LinkedIn/Alle kanalen-tabs. Meta/LinkedIn/Microsoft komen uit de blended route
  // (perKanaal); de eigen dagrijen alleen als terugval (zie lib/use-channel-period-data.ts).
  const periodSummary = useChannelPeriodData({ clientId: client.id, channel, googleData: clientData.data, route: blendedStand });
  const [lagDays, setLagDays] = useState<number>(3);
  const [countryFilter, setCountryFilter] = useState<string | null>(null);
  // Stuurt deze klant op een beurs, dan is de kalendermaand niet de as die telt. De
  // prestatiekaart schakelt dan naar weken-tot-beurs; de maandweergave blijft een klik ver weg
  // voor wie toch per maand wil kijken.
  // Met de gekozen beurs: zonder geo stond in de hero de naam van de gekozen beurs naast de
  // aftelling van welke ingestelde beurs toevallig de eerstvolgende was.
  const upcomingEdition = useUpcomingEdition(client.id, geoClone);
  // Wat er over de beurzen bekend is (laadt, geen, wel beurzen maar geen editie): de uitleg van het
  // sjabloon Beurs bij één kanaal. Dezelfde gedeelde client_settings-rij, geen extra verzoek.
  const beursStand = useBeursStand(client.id, geoClone);

  // ── De indeling van de kanaaltabbladen (dashboard-indelingen fase 7) ─────────────────────────────
  // Per kanaal dezelfde keten als het Overzicht, zonder sjabloon: ?kanaalindeling= (alleen voor het
  // getoonde kanaal), dan ?indeling=standaard, dan de keuze van de klant voor dat kanaal, dan de
  // bureaustandaard, dan de productstandaard (null: de JSX van vandaag). Een tekst per kanaal en geen
  // lijst: de tabbladen staan in memo. Een lijst die (na de blokken zonder data) gelijk is aan de
  // standaard, tekent de standaardopmaak (kanaalRasterTekst). "Niet voor klant": de server liet het al
  // weg voor een viewer; hier nog eens, voor ?kanaalindeling= en een rol die nog niet bekend is.
  const kanaalParam = searchParams.get(KANAAL_INDELING_PARAM);
  // Bij één kanaal is het kanaaltabblad het Overzicht, en zet het sjabloon van de klant (opgeslagen, of
  // ?indeling=sjabloon:) daar de blokken (besluit eigenaar 12 december 2026, lib/indeling/kanaal-sjabloon.ts).
  // Een eigen kanaalindeling van de klant wint. Bij meer kanalen is er geen enkele laag: niets verandert.
  const sjabloonLagen = useMemo(() => {
    const url = indelingUitUrl(indelingParam);
    return Object.fromEntries(KANAAL_TABS.map((k) => [k,
      kanaalSjabloonLagen({ kanalen, k, url, keuze: indeling.klantIndeling, bureau: indeling.bureauIndeling, kijker })])) as Record<Kanaal, KanaalSjabloonLagen>;
  }, [kanalen, indelingParam, indeling.klantIndeling, indeling.bureauIndeling, kijker]);
  const kanaalGeldend = useMemo(() => Object.fromEntries(KANAAL_TABS.map((k) => [k,
    kiesKanaalIndeling({ url: null, keuze: indeling.kanaalKeuze[k], bureau: indeling.kanaalBureau[k], sjabloon: sjabloonLagen[k].geldend })])) as Record<Kanaal, ReturnType<typeof kiesKanaalIndeling>>,
  [indeling.kanaalKeuze, indeling.kanaalBureau, sjabloonLagen]);
  // De kanaal-editor. Hij hoort bij het tabblad waarop hij openging: een wissel van kanaal of tabblad
  // sluit hem en gooit het concept weg (zoals de Overzicht-editor bij een wissel weg van Alle kanalen).
  // ?editor=open opent hem alleen als de pagina OP een kanaal uitkomt zodra de kanalen bekend zijn (een
  // klant met één kanaal, of ?kanaal=); komt hij uit op Alle kanalen, dan is het de Overzicht-editor, en
  // gaat de kanaal-editor bij een latere klik op een kanaal niet ongevraagd open.
  const [kanaalEditorOpen, setKanaalEditorOpen] = useState(false);
  // Waar het paneel opent (beginStap). Terug op "sjabloon" bij elk sluiten en bij ?editor=open: anders
  // opende een volgende open zonder openPaneel nog bij "Blok toevoegen" na de link.
  const [paneelStap, setPaneelStap] = useState<PaneelStap>("sjabloon");
  const [kanaalEditorWacht, setKanaalEditorWacht] = useState(() => editorUitUrl(searchParams.get(EDITOR_PARAM)));
  const [kanaalConcept, setKanaalConcept] = useState<KanaalBlokInstelling[] | null>(null);
  const kanaalEditorSleutel = activeTab === "dashboard" && channel !== "blended" ? channel : null;
  const [kanaalEditorVoor, setKanaalEditorVoor] = useState(kanaalEditorSleutel);
  if (kanaalEditorSleutel !== kanaalEditorVoor) {
    setKanaalEditorVoor(kanaalEditorSleutel);
    setKanaalEditorOpen(false);
    setKanaalConcept(null);
  }
  // Komt de pagina op een kanaal uit, dan was ?editor=open voor de kanaal-editor, en niet ook voor de
  // Overzicht-editor: die bleef anders op open staan en ging bij een latere klik op Alle kanalen
  // ongevraagd open (ook nadat de kanaal-editor gesloten was).
  if (kanaalEditorWacht && kanalen !== null) {
    setKanaalEditorWacht(false);
    if (kanaalEditorSleutel !== null) { setKanaalEditorOpen(true); setEditorOpen(false); setPaneelStap("sjabloon"); }
  }
  const kanaalContext: KanaalBlokContext = { beurs: !!upcomingEdition, geoClone: !!geoClone };
  const kanaalBeurs = kanaalContext.beurs;
  const kanaalGeoClone = kanaalContext.geoClone;
  const kanalenGelezen = indeling.kanalenGelezen;
  const kanaalTekst = useMemo(() => {
    const ctx: KanaalBlokContext = { beurs: kanaalBeurs, geoClone: kanaalGeoClone };
    return Object.fromEntries(KANAAL_TABS.map((k) => {
      // Een viewer: dicht zolang de kanaalrijen niet gelezen zijn, en de adresbalk mag de geldende
      // lijst alleen inperken (kanaalLijstVoorPagina, kop daarvan).
      const lijst = kanaalEditorOpen && kanaalEditorVoor === k && kanaalConcept
        ? (kijker ? voorKijkerKanaal(k, kanaalConcept) : kanaalConcept)
        : kanaalLijstVoorPagina(k, {
          url: kanaalIndelingUitUrl(k, k === channel ? kanaalParam : null, indelingParam), keuze: indeling.kanaalKeuze[k], bureau: indeling.kanaalBureau[k], kijker, gelezen: kanalenGelezen,
          sjabloon: sjabloonLagen[k].geldend, sjabloonUrl: sjabloonLagen[k].url,
        });
      return [k, kanaalRasterTekst(k, lijst, indelingWeergave, ctx)];
    })) as Record<Kanaal, string | null>;
  }, [kanaalEditorOpen, kanaalEditorVoor, kanaalConcept, channel, kanaalParam, indelingParam, indeling.kanaalKeuze, indeling.kanaalBureau, kijker, kanalenGelezen, indelingWeergave, kanaalBeurs, kanaalGeoClone, sjabloonLagen]);
  // Waar de lijst van elk kanaaltabblad vandaan komt (zonder concept): de regel "Weergave:", het merkteken
  // data-kanaal-sjabloon en de uitleg hieronder.
  const kanaalGetoond = useMemo(() => Object.fromEntries(KANAAL_TABS.map((k) => [k,
    kiesKanaalIndeling({ url: kanaalIndelingUitUrl(k, k === channel ? kanaalParam : null, indelingParam), keuze: indeling.kanaalKeuze[k], bureau: indeling.kanaalBureau[k], sjabloon: sjabloonLagen[k].url ?? sjabloonLagen[k].geldend })])) as Record<Kanaal, ReturnType<typeof kiesKanaalIndeling>>,
  [channel, kanaalParam, indelingParam, indeling.kanaalKeuze, indeling.kanaalBureau, sjabloonLagen]);
  // Het sjabloon dat het getoonde kanaaltabblad zet (alleen bij één kanaal, zonder open concept), en de
  // rustige uitleg als dat sjabloon iets vraagt wat de klant hier niet heeft (sjabloonUitlegOpKanaal).
  // Standaard (ook ?indeling=sjabloon:standaard) is het tabblad van altijd: geen merkteken (kanaalSjabloonMerkteken).
  const tabbladSjabloon = kanaalOnder !== "blended" && !(kanaalEditorOpen && kanaalConcept)
    ? kanaalSjabloonMerkteken(sjabloonLagen[kanaalOnder], kanaalGetoond[kanaalOnder].bron) : null;
  // De verwijzing naar Instellingen alleen voor wie daar mag komen (een meekijker niet).
  const metInstellingen = !kijker && !toegang.loading && toegang.can("settings:write");
  const tabbladSjabloonUitleg = tabbladSjabloon && kanaalOnder !== "blended"
    ? sjabloonUitlegOpKanaal({ sjabloon: tabbladSjabloon, k: kanaalOnder, beurs: beursStand, heeftOmzet: indeling.heeftOmzet, taal: indeling.taal, metInstellingen, waardeReden: indeling.waardeReden })
    : null;
  // Aanpassen op een kanaaltabblad: dezelfde rechten als op het Overzicht (Growth+ en settings:write),
  // en alleen als de kanaalrijen gelezen zijn: niet te lezen is niet niets gekozen, en anders
  // overschreef Opslaan een keuze die niet te zien was.
  const magAanpassenKanaal = indeling.rechten.eigen && !kijker && indeling.kanalenGelezen;
  const kanaalOmschrijving = (k: Kanaal) => (kanaalTekst[k] === null ? "standaard" : "eigen indeling");
  // Taak 6: het kanaaltabblad onder de bovenkant wacht ook op zijn eerste lezing (wachtOpKanaal), op
  // kanaalOnder (het tabblad dat getoond wordt) en met dezelfde adresbalkregel als kanaalTekst.
  const tabbladWacht = kanaalOnder === "blended"
    ? overzichtWacht
    : wachtOpKanaal({ laden: indeling.kanalenLaden, kijker, metUrl: kanaalIndelingUitUrl(kanaalOnder, kanaalOnder === channel ? kanaalParam : null, indelingParam) !== null })
      // Bij één kanaal hangt het tabblad ook aan het sjabloon (de Overzicht-lezing): anders stond eerst de
      // standaard er en sprong hij daarna naar de blokken van het sjabloon.
      || (isEnigKanaal(kanalen, kanaalOnder) && overzichtWacht);
  // Het merkteken data-indeling-stand (docs/indeling-laden.md): wat het tabblad nu tekent, uit dezelfde
  // tekst die het tabblad krijgt (null = de standaardopmaak, "" = een leeg raster).
  const indelingStand = indelingStandUit({ wacht: tabbladWacht, raster: kanaalOnder === "blended" ? rasterTekst : kanaalTekst[kanaalOnder] });
  // Wat de knop "Pagina aanpassen" opent (null: geen knop, geen weergaveregel, geen link, geen hint;
  // lib/indeling/pagina-aanpassen.ts), en waar het paneel opent: bovenaan (de knop) of bij "Blok
  // toevoegen" (de link onderaan het Overzicht). Staat het paneel al open, dan zet de link die stap in
  // beeld (toonToevoegStap); anders doet de editor dat bij openen (beginStap). paneelStap staat hoger
  // (bij kanaalEditorOpen): ook ?editor=open zet hem terug.
  const aanpasDoel = paginaAanpassenDoel({ activeTab, channel, magAanpassen, magAanpassenKanaal });
  const openPaneel = (stap: PaneelStap) => {
    setPaneelStap(stap);
    if (aanpasDoel === "overzicht") setEditorOpen(true);
    else if (aanpasDoel === "kanaal") setKanaalEditorOpen(true);
    if (stap === "toevoegen") toonToevoegStap();
  };
  // De knop zelf: via een portal in de bovenbalk, naast Sparren; zonder bovenbalk op deze plek in de kopregel.
  const aanpasKnop = aanpasDoel !== null && (
    <PaginaAanpassenKnop doel={aanpasDoel} open={aanpasDoel === "overzicht" ? editorOpen : kanaalEditorOpen} onOpen={() => openPaneel("sjabloon")} />
  );
  // De events van de klant als kiesbare periodes, alleen voor de kiezer van de nieuwe weergave.
  const eventPeriodes = useEventPeriodes(client.id, nieuweWeergave, activeTab);
  const [tijdas, setTijdas] = useState<"beurs" | "maand">("beurs");

  useEffect(() => {
    const settings = getClientSettings(client.id);
    setLagDays(settings.conversionLagDays ?? 3);
  }, [client.id]);

  // Tot waar de data van het ACTIEVE kanaal loopt. De presets eindigen daarop (PeriodProvider) en
  // niet op de kalender: bij een sync die op 26 augustus stopte liep "laatste 12 maanden" op
  // 1 november t/m oktober, en telden september en oktober mee als maanden zonder kosten en
  // conversies: de vergelijking zakte in zonder dat er iets gebeurd was.
  // Per kanaal en niet één stand voor alles: een achterlopend Meta hoort het venster van het
  // Google-tabblad niet in te korten. Uit de bronnen die de band zelf toont, met de syncstand van de
  // blended route erbij; zie lib/period/band-stand.ts (review [3], [7], [12]).
  const dataStand: PeriodDataStand | null = bandDataStand({
    channel,
    kanalen: kanalen ?? [],
    google: clientData.data?.dataStand,
    laatsteDag: periodSummary.laatsteDag,
    route: blendedStand.dataStand,
  });
  // Geen cijfers (en geen periode in de kiezer) zolang de stand nog niet bekend is: anders staat de
  // band eerst op het kalendervenster en springt hij daarna, met tussendoor percentages over
  // maanden die er niet zijn. Bekend is: de kanalen en de eigen bronnen van dit tabblad. Google uit
  // de Google-route; een dagkanaal is `klaar` zodra de blended route er is (zijn maandreeks én de
  // syncstand komen in hetzelfde antwoord), of in de terugvalweg -- een routefout, of een route die
  // WACHT_MS stil blijft -- zodra zijn eigen rijen binnen zijn; dan rekent de band daarop.
  // Het Google-tabblad wacht niet op de blended route: zijn stand komt uit de Google-route zelf.
  // Een losse `!blendedStand.loading` staat er daarom niet meer bij: die hield het Google-tabblad
  // van een klant met alleen Google aan de blended route vast, en een route die bleef hangen de
  // band voor altijd dicht, ook nadat de eigen rijen er al waren.
  const eigenStandBekend = channel === "google" ? !clientData.loading
    : channel === "blended" ? !clientData.loading && NIET_GOOGLE.every((k) => periodSummary.klaar[k])
      : periodSummary.klaar[channel];
  // Had deze klant de vorige keer een kanaalbalk (meer dan één kanaal)? Alleen om tijdens het laden
  // de hoogte te reserveren; de waarheid komt uit `kanalen`.
  // Drie standen en geen twee: "er was een balk", "er was er geen", en "over deze klant is niets
  // bekend" (lib/overzicht/kaartenrij.ts). In de nieuwe weergave komt de beginwaarde van de server
  // (een cookie onder het pad van deze klant), zodat de eerste HTML al klopt. De vertrouwde
  // weergave leest en schrijft die cookie niet: daar begint het op "niets bekend" en komt het
  // antwoord uit localStorage, vóór het eerste beeld, zoals het was.
  const vanServer = nieuweWeergave ? kanaalbalkVanServer : null;
  const [balkGeheugen, setBalkGeheugen] = useState<BalkGeheugen>(vanServer);
  const hadKanaalbalk = balkGeheugen === "1";
  // Layout-effect: vóór het eerste beeld, anders verschijnt de reservering zelf als een sprong.
  useLayoutEffect(() => {
    try {
      const v = window.localStorage.getItem(`kanaalbalk:${client.id}`);
      setBalkGeheugen(v === "1" || v === "0" ? v : vanServer);
    } catch { /* geen opslag: dan wat de server wist */ }
  }, [client.id, vanServer]);
  useEffect(() => {
    if (kanalen === null) return;
    const metBalk = zichtbareTabs(kanalen).length > 0;
    try { window.localStorage.setItem(`kanaalbalk:${client.id}`, metBalk ? "1" : "0"); } catch { /* idem */ }
    // En in de cookie, voor de server bij de volgende paginalaad. Alleen in de nieuwe weergave.
    if (!nieuweWeergave) return;
    try {
      const regel = kanaalbalkCookieRegel(metBalk, window.location.pathname);
      if (regel) document.cookie = regel;
    } catch { /* geen cookies: dan weet alleen de browser het */ }
  }, [client.id, kanalen, nieuweWeergave]);
  // "Weergave: <naam>", alleen voor wie mag aanpassen: rechts in de tabrij, of, waar die er niet is (de
  // vertrouwde weergave bij een klant met één kanaal), links in de kopregel (weergaveRegelPlek).
  const regelPlek = weergaveRegelPlek({ nieuweWeergave, tabsInRij: zichtbareTabs(kanalen ?? []).length > 0 || (kanalen === null && hadKanaalbalk) });
  // Op een kanaaltabblad: bij één kanaal is dit tabblad het Overzicht, dus het sjabloon van de klant erbij,
  // en een sjabloon in de adresbalk dat dit tabblad niet raakt wordt genoemd (ronde 11 december 2026).
  // Het sjabloon alleen als het hier iets zichtbaars doet (sjabloonEffectOpKanaal): bij één kanaal met
  // omzet noemde de regel een sjabloon dat op de pagina nergens terug te zien is (review 11 december 2026).
  // Sinds het besluit van 12 december 2026 zet het sjabloon bij één kanaal de blokken van dit tabblad,
  // tenzij er een eigen kanaalindeling van de klant staat (die wint).
  const eenKanaal = channel !== "blended" && isEnigKanaal(kanalen, channel);
  const kanaalSjabloonEffect = sjabloonEffectOpKanaal({
    eenKanaal, eigenKanaalIndeling: channel !== "blended" && indeling.kanaalKeuze[channel] != null, bron: channel !== "blended" ? kanaalGeldend[channel].bron : undefined,
  });
  const kanaalRegelExtra = {
    sjabloon: eenKanaal ? sjabloonLagen[channel].sjabloon : null,
    sjabloonBron: eenKanaal ? sjabloonLagen[channel].bron : null,
    urlGenegeerd: indelingParamRaaktKanaalNiet(indelingParam, kanaalParam, eenKanaal) ? (eenKanaal ? "een-kanaal" as const : true) : false,
  };
  const weergaveRegel = aanpasDoel === "overzicht"
    ? <WeergaveRegel plek={regelPlek} {...weergaveTekstOverzicht(concept ?? getoond.indeling, concept ? "concept" : getoond.bron)} />
    : aanpasDoel === "kanaal" && channel !== "blended"
      ? <WeergaveRegel plek={regelPlek} kanaal={channel} {...weergaveTekstKanaal(kanaalOmschrijving(channel), kanaalEditorOpen && kanaalConcept ? "concept" : kanaalGetoond[channel].bron, kanaalRegelExtra)} />
      : null;
  const bandKlaar = kanalen !== null && eigenStandBekend;
  // Het zaad is ALLEEN voor de eerste laad. Is de band hier één keer zelf klaar geweest, dan is elke
  // latere laadstand een verversing (invalidateClientCache na een andere conversieselectie in de
  // instellingen, client-settings.tsx), en dan zijn de cijfers van de paginalaad aantoonbaar oud:
  // ze horen bij de selectie van toen. Die toonden we eerst als het huidige getal, tot de route
  // antwoordde en ze versprongen (1.534 naar 7.534 in de toets). Nu het laadvlak, zoals vóór het zaad.
  // In een effect, dus pas na het hydrateren: de eerste render is op server en browser gelijk. Per
  // klant: met een andere klant in hetzelfde dashboard telt "was klaar" van de vorige niet.
  // En ook als de band nog NIET klaar was: een verversing die eerder komt (opgeslagen terwijl een
  // route of client_settings nog laadt) maakt het zaad net zo goed oud. invalidateClientCache merkt
  // de belofte dan als vervallen (zaadVervallen, use-client-data.ts); de verversing zelf laat deze
  // component opnieuw renderen, want useClientData hierboven zet zijn staat op laden. Zonder dit
  // stonden in dat gat de cijfers van de paginalaad er weer (lib/__zaad_verversen_test.ts, geval 3).
  const [klaarVoorKlant, setKlaarVoorKlant] = useState<string | null>(null);
  useEffect(() => { if (bandKlaar) setKlaarVoorKlant(client.id); }, [bandKlaar, client.id]);
  const bandZaad = klaarVoorKlant === client.id || zaadVervallen(googleVanServer) ? null : zaadAanbod;

  // De datastand in woorden, voor de bronrij van de nieuwe weergave (bouwplan fase 4): tot welke
  // dag de cijfers op dit scherm lopen, voor het gekozen kanaal of voor alle kanalen samen. Dezelfde
  // regel als op de kanaalkaarten (kaartStand): "stil sinds" in rood als de data meer dan twee
  // weken achterloopt, behalve als de sync van elk betrokken kanaal gewoon draait. De demo had hier
  // niets staan (de syncbadge is er in de demo niet), terwijl juist daar de data op een vaste dag
  // ophoudt.
  const standTekst = useMemo(() => {
    const betrokken = channel === "blended" ? (kanalen ?? []) : [channel];
    const bronnen = blendedStand.dataStand?.bronnen ?? [];
    return kaartStand({
      dataTot: dataStand?.dataTot, vandaag: today(), demo: demoModus, bekend: bandKlaar,
      achterMaarSyncDraait: betrokken.length > 0 && betrokken.every((k) => bronnen.find((b) => b.bron === k)?.syncDraait === true),
    });
  }, [channel, kanalen, blendedStand.dataStand, dataStand?.dataTot, demoModus, bandKlaar]);

  // ── De stukken van de kop die in BEIDE weergaven staan ──────────────────────────────────────────
  // Benoemd en niet twee keer uitgeschreven: de nieuwe weergave zet ze in een andere volgorde en
  // dichter op elkaar, maar het zijn dezelfde onderdelen met dezelfde bedrading.

  // De periodekiezer staat in de kop en niet per tabblad: hij geldt voor de hele klantweergave, en
  // per tabblad een eigen periode zou betekenen dat twee getallen op hetzelfde scherm over
  // verschillende maanden gaan.
  //
  // Maar alleen op een tabblad waar een blok hem volgt (lib/period/kiezer-per-tab.ts). Op Prognose,
  // Bevindingen, Sprint en Doelen veranderde bij een andere keuze alleen het label van de kiezer
  // zelf; daar staat nu welk venster het tabblad wel heeft.
  const kiezerHier = kiezerOpTab(activeTab, nieuweWeergave);
  // Eén regel voor beide weergaven (lib/overzicht/beursfilter.ts).
  const beursmelding = overzichtBeursmelding(geoClone, activeTab, channel);
  //
  // In de nieuwe weergave de kiezer van stap 3 (components/dashboard/periode-kiezer.tsx): twee knoppen,
  // Periode en Vergelijk met, met de events van de klant en vrije datums. Met de schakelaar uit de
  // vertrouwde kiezer, precies zoals hij was.
  const periodeKiezer = kiezerHier.toon && nieuweWeergave ? (
    <PeriodeKiezer scope={`client-${client.id}`} clientId={client.id} events={eventPeriodes} kanalen={kanalen ?? GEEN_KANALEN} googleData={googleData} laden={!bandKlaar}
      onNaarEvents={() => setActiveTab("settings")} />
  ) : kiezerHier.toon ? (
    <DashboardPeriodPicker klaar={bandKlaar} jaarlijkseEditie={upcomingEdition?.cadence === "annual"} snelVanafTablet={nieuweWeergave} />
  ) : (
    <span className="text-meta text-muted-foreground" data-venster="vast">{kiezerHier.uitleg}</span>
  );
  // Op het Overzicht, en in de nieuwe weergave op elk tabblad: daar is de kop anders, dus daar hoort
  // ook de weg terug te staan. Met de schakelaar uit staat hij op de andere tabbladen niet.
  const schakelaar = (activeTab === "dashboard" || nieuweWeergave) && (
    <WeergaveSchakelaar weergave={weergave} onKies={zetWeergave} compactOpTelefoon={nieuweWeergave} />
  );
  // De statusrij (bron, conversielag, datastand, sync): alleen voor een platformbeheerder, compact
  // (besluit eigenaar 10 december 2026, components/dashboard/status-rij.tsx). Een gebruiker ziet geen
  // rij, ook niet bij een mislukte sync; de conversielag staat voor hem in de uitleg bij de kerncijfers.
  // Na een geslaagde sync de blended route opnieuw, via de ene vergeet-ingang (vergeetBlendedClientData):
  // gemounte lezers herladen in stilte. Bewust geen invalidateClientCache: die zet de Google-data op
  // null en `loading` op true, en dan unmount deze rij met zijn melding voordat iemand hem leest.
  const bronrij = clientData.source === "api" && (
    <StatusRij
      zichtbaar={statusrijZichtbaar(toegang)}
      laden={clientData.loading}
      fout={!!clientData.error}
      demo={demoModus}
      kanalenTekst={kanalenOpsomming(kanalen ?? [])}
      lagDays={lagDays}
      stand={nieuweWeergave && standTekst ? standTekst : null}
      kanaalLabel={channel === "blended" ? " van alle kanalen samen" : ""}
      clientId={client.id}
      kanalen={kanalen}
      onSyncComplete={() => vergeetBlendedClientData(client.id)}
      eerlijkeTijd={nieuweWeergave}
    />
  );
  const geenDataMelding = (
    <>
      {/* Acht van de 71 klanten hebben nog geen enkel kanaal met data. Die zagen tot nu toe een
        volledig dashboard met overal nullen, en dat leest als "het gaat slecht" in plaats van
        "er is nog niets gekoppeld".

        Een melding en geen vervanging van het scherm: de weg naar de oplossing loopt via
        Instellingen, en die zou je met een lege staat over het hele dashboard juist afsluiten. */}
      {kanalen !== null && kanalen.length === 0 && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
          <p className="text-meta leading-snug text-amber-900">{geenDataTekst(kanalen)}</p>
        </div>
      )}

    </>
  );
  const tabnav = (
    <>
      {/* Tab navigation: elke klant de gegroepeerde navigatie (vier secties met sub-navigatie).
        Tot 10 december 2026 kregen alleen de demo-accounts die; de rest had een platte balk van
        elf knoppen, 1419 px breed zonder afbreken of schuiven. Op een laptop van 1280 px liep die
        het scherm uit en gaf de hele pagina een horizontale schuifbalk (scrollWidth 1731).
        Dezelfde elf tabbladen, met de foutteller bij Bestanden; alleen God View (een verwijzing naar
        de eigen pagina, de demo toont daar het voorbeeld) staat er buiten de demo niet bij, zoals
        in de platte balk. */}
      <GroupedTabNav activeTab={activeTab} onChange={setActiveTab} sopErrorCount={sopErrors.length} eenRegel={nieuweWeergave}
        metGodView={client.id.startsWith("demo-")} />

    </>
  );
  // De alarmbanner blijft boven de cijfers, op elk tabblad: hij leest geen providercontext, en
  // onder de band zakte hij driehonderd pixels weg.
  const codeRood = clientData.data && <CodeRoodBanner clientId={client.id} />;

  return (
    <PeriodProvider scope={`client-${client.id}`} dataStand={dataStand} adres={periodeAdres} beginKeuze={periodeVanServer} bewaarInCookie
      dagModus={nieuweWeergave} events={eventPeriodes}>
    <BrandThemeProvider clientId={client.id} geoClone={geoClone}>
    <div className="space-y-6 lg:max-2xl:space-y-4">
      {nieuweWeergave ? (
        // ── De nieuwe weergave (bouwplan fase 3) ──
        // Eén blok met kleine tussenruimtes, zodat het eerste kerncijfer hoog staat: de merkregel met
        // de periodekiezer ernaast (was: een hero van 94 px en een eigen rij voor de kiezer), de
        // tabbladen, en dan de kaarten, de tegels en de grafiek. De bronrij (live of demo,
        // conversielag, datastand, sync) staat direct onder de merkregel, zoals in de vertrouwde
        // weergave: hij stond eerst onder de kaarten, de tegels en de grafiek, en daar zag de
        // platformbeheerder de Sync-knop niet meer ("ik zag deze alleen toen ik het knopje omzette",
        // 17 december 2026). Alleen hij ziet de rij (statusrijZichtbaar), dus de pixels boven het
        // eerste cijfer kosten een gebruiker niets.
        <div className="space-y-2">
          {/* relative: op een telefoon hangt de eenmalige hint van de knop onder deze rij (pagina-aanpassen.tsx).
              Hij zweeft (absolute) over wat eronder staat: bij de platformbeheerder de bronrij, anders de
              tabbladen. Zo ook in de vertrouwde weergave, en alleen tot de hint is weggeklikt. */}
          <div data-kopregel className="relative flex flex-wrap items-center gap-x-3 gap-y-2">
            <BrandHeaderBar compact geoClone={geoClone} fallbackName={client.name} edition={upcomingEdition} />
            {/* Op een telefoon staat de schakelaar naast de naam en de kiezer op de regel eronder;
                vanaf een tablet staat alles op één regel, met de schakelaar rechts. */}
            <div className="order-2 sm:order-3">{schakelaar}</div>
            <div className="order-3 flex flex-wrap items-center justify-end gap-2 max-sm:w-full sm:order-2">{periodeKiezer}</div>
            {aanpasKnop}
          </div>
          {bronrij}
          {geenDataMelding}
          {/* Een schuifbaar vak: de tabbalk mag breder zijn dan een telefoon zonder dat de pagina
              zelf opzij schuift. B20 (visuele ronde, #55): met een vervaging aan de kant waar nog
              tabbladen staan; die stonden op 390 halverwege afgesneden zonder dat iets zei dat er
              meer was. De actieve tab schuift in beeld (GroupedTabNav). */}
          {/* Met de regel "Weergave: ..." erbij op dezelfde rij (geen wrap): hij duwt niets omlaag. Zonder
              regel precies de rij van altijd. */}
          {weergaveRegel ? (
            <div className="flex min-w-0 items-center gap-3">
              <ScrollVak buitenClassName="max-w-full" kleur="from-background">{tabnav}</ScrollVak>
              {weergaveRegel}
            </div>
          ) : <ScrollVak buitenClassName="max-w-full" kleur="from-background">{tabnav}</ScrollVak>}
          {codeRood}
          {activeTab === "dashboard" && !clientData.error && (
            <OverzichtBovenkant
              clientId={client.id}
              channel={channel}
              kanalen={kanalen}
              onKies={setChannel}
              onNaarInstellingen={naarInstellingen}
              googleData={clientData.data}
              googleStaat={clientData}
              route={blendedStand}
              band={periodSummary}
              bandKlaar={bandKlaar}
              demo={demoModus}
              bandZaad={bandZaad}
              taal={indeling.taal}
              reserveerKaarten={reserveerKaartenrij({ kanalenBekend: kanalen !== null, geheugen: balkGeheugen, nieuw: true, meerdereVerwacht: isDemoClientId(client.id) })}
              metGrafiek={kopMetGrafiek}
              grafiekWacht={grafiekWacht}
              conversielag={lagDays}
            />
          )}
          {activeTab === "dashboard" && voorstelbalk}
          {/* Dezelfde regel als in de vertrouwde weergave: de tegels lezen het account, niet de beurs. */}
          {!clientData.error && <GeenBeursfilter geo={geoClone} tekst={beursmelding?.tekst ?? null} />}
        </div>
      ) : (
        // ── De vertrouwde weergave: precies zoals hij was, met alleen de schakelaar erbij ──
        <>
      {/* Merk-header: logo + merk-/beursnaam, in de huisstijl van de actieve klant/beurs. */}
      <BrandHeaderBar geoClone={geoClone} fallbackName={client.name} edition={upcomingEdition} />
      {/* Onder de hero i.p.v. ernaast: de hero loopt over de volle breedte, en de kiezer
          ertegenaan geklemd maakte hem smal. */}
      {/* flex-wrap: op een telefoon staan de snelkoppelingen op een eigen regel boven de kiezer in
          plaats van hem uit beeld te duwen. */}
      <div data-kopregel className="relative flex flex-wrap items-center justify-end gap-2 -mt-3">
        {/* Zonder kanaaltabs staat "Weergave: ..." hier (order-first, links); met tabs in hun rij. */}
        {regelPlek === "kopregel" && weergaveRegel}
        {periodeKiezer}
        {schakelaar}
        {aanpasKnop}
      </div>
      {bronrij}
      {geenDataMelding}
      {tabnav}
      {/* De kanaaltabs en de KPI-band staan BUITEN de datapoort hieronder (fase 1, stap 4): ze
          hebben de Google-route alleen op het Google-tabblad en op Alle kanalen nodig, en de
          instellingenpoort van ClientDataProvider (tot 3 s) nooit. Zo wacht het eerste kerncijfer
          op max(Google-route, blended route) in plaats van op de hele keten. Alleen op het
          Overzicht, en niet bij een fout van de Google-route: dan staat de foutmelding er.
          Kanaaltabs boven de KPI-rij (17.44): "is het niet onlogisch dat de kanaalfilter onder de
          hoofd-KPI-rij staat?" -- je kiest eerst welk kanaal je bekijkt, dan pas de cijfers ervoor.
          De KPI-rij beweegt mee: op "blended" (de standaard, "Alle kanalen") telt hij alle kanalen
          op via useChannelPeriodData(); op een gekozen kanaal toont hij alleen dat kanaal. De losse
          kanalen gaan mee als bronnen, zodat de vergelijking per kanaal paart. */}
      {codeRood}
      {activeTab === "dashboard" && !clientData.error && (
        <div className="space-y-6 lg:max-2xl:space-y-4">
          <ChannelTabs channel={channel} onChange={setChannel} beschikbaar={kanalen ?? []} ladenMetBalk={kanalen === null && hadKanaalbalk} rechts={regelPlek === "tabrij" ? weergaveRegel : null} />
          {/* blok-oud:kerncijfers (de kop van de standaardopmaak, lib/indeling/sjablonen.ts) */}
          <PeriodSummary data={bandKlaar ? periodSummary.data : null} bronnen={periodSummary.bronnen} laden={!bandKlaar} taal={indeling.taal} conversielag={lagDays}
            zolangLaden={bandZaad && <BandUitZaad zaad={bandZaad} taal={indeling.taal} />} />
          {/* De band (en Alle kanalen) leest de accountreeksen, niet de beurs: zeg dat in plaats
              van accountcijfers onder "Beurs: GreenTech Amsterdam" te zetten. */}
          <GeenBeursfilter geo={geoClone} tekst={beursmelding?.tekst ?? null} />
        </div>
      )}
      {activeTab === "dashboard" && voorstelbalk}

        </>
      )}

      {/* Laden: een vlak op de maten van de eerste kaarten, geen spinner. De spinner stond
          gecentreerd in een lege pagina en alles wat daarna kwam, schoof 200 px omlaag (CLS 0,14
          desktop, 0,58 mobiel). Zonder band-deel: de band hierboven toont zijn eigen laadvlak, en
          twee band-skeletten onder elkaar verspringen bij het binnenkomen. Geen kanaalnaam hier:
          tijdens het laden is nog niet bekend wélke kanalen deze klant heeft. */}
      {clientData.loading && <PaginaLaadvlak metBand={false} />}

      {/* Error state */}
      {/* Een rustige zin, nooit de ruwe tekst van Google of de database (10 december 2026: hier stond de 429 van
          Google met de JSON eronder). De melding is de vaste zin van de hook; alleen een platformbeheerder krijgt
          van de route een korte technische regel (lib/google-db/rustige-fout.ts). */}
      {clientData.error && (
        <div className="flex flex-col items-center justify-center py-20 gap-3" data-rustige-fout>
          <p className="text-sm text-muted-foreground max-w-md text-center">{clientData.error}</p>
          {clientData.technisch && (
            <p className="text-micro text-muted-foreground/70 max-w-md text-center" data-technisch>{clientData.technisch}</p>
          )}
        </div>
      )}

      {/* All content wrapped in data provider */}
      {clientData.data && (
        <ClientDataProvider clientId={client.id} kanalen={kanalen} wachtvlak={<PaginaLaadvlak metBand={false} />}>
        <AnalysisProvider>
          <TrackingAlert clientId={client.id} onNavigateToSettings={() => setActiveTab("settings")} />

          <GeoCloneScope value={geoClone} onChange={setGeoClone} />

          {/* Een fout in een tabblad blijft in dat tabblad: kop, navigatie en de andere tabbladen
              blijven werken (app/(app)/foutgrens.tsx). De key zet de grens terug bij een wissel. */}
          <OnderdeelGrens key={activeTab} onderdeel={TAB_LABELS[activeTab]}>
          {activeTab === "dashboard" && (
            // De koppen van de nieuwe weergave houden icoon en titel bij elkaar (components/ui/sectie.tsx);
            // met de schakelaar uit, en op elk ander tabblad, blijft de kop wat hij was.
            <SectieKopBijeen.Provider value={nieuweWeergave}>
            <div
              className={`space-y-6 transition-opacity ${onderLooptAchter ? "opacity-60" : ""}`}
              aria-busy={onderLooptAchter || undefined}
              data-tabblad-kanaal={kanaalOnder}
              data-indeling-stand={indelingStand}
              data-kanaal-sjabloon={tabbladSjabloon ?? undefined}
            >
              {/* De kanaaltabs en de KPI-band staan hierboven, buiten de datapoort. */}
              {/* Een viewer bij wie de kanaalindeling ook na de nieuwe poging niet te lezen was: het raster
                  blijft dicht (kanaalLijstVoorPagina), maar niet stil. */}
              {kanaalOnder !== "blended" && kijker && indeling.kanalenMislukt && (
                <div role="status" data-kanaal-indeling-melding
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <span className="min-w-0 flex-1">De indeling van dit tabblad is nu niet te laden.</span>
                  <button type="button" onClick={indeling.herlees}
                    className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700">
                    Opnieuw proberen
                  </button>
                </div>
              )}
              {/* Een viewer bij wie het Overzicht-deel ook na de nieuwe poging niet te lezen was: alleen de
                  kerncijfers (KIJKER_DICHT), niet de productstandaard, en niet stil. */}
              {kanaalOnder === "blended" && overzichtDicht && (
                <div role="status" data-overzicht-indeling-melding
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <span className="min-w-0 flex-1">De indeling van dit overzicht is nu niet te laden.</span>
                  <button type="button" onClick={indeling.herlees}
                    className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700">
                    Opnieuw proberen
                  </button>
                </div>
              )}
              {/* Taak 6: zolang de eerste lezing van deze klant er niet is, een laadvlak en niet de
                  standaard (die daarna omsprong). Hetzelfde vlak als de datapoort, zodat het naadloos
                  aansluit. Binnen OnderdeelGrens en de tab-div, zoals de views. */}
              {/* Bij één kanaal: het sjabloon vraagt iets wat de klant hier niet heeft (een beurs, landcijfers,
                  leads, omzet). Een rustige uitleg, geen lege of misleidende kaart (kanaal-sjabloon.ts). */}
              {!tabbladWacht && tabbladSjabloonUitleg && (
                <p data-sjabloon-uitleg={tabbladSjabloon ?? ""} className="rounded-xl border border-border bg-card px-4 py-3 text-meta text-muted-foreground">
                  {tabbladSjabloonUitleg}
                </p>
              )}
              {/* Het sjabloon E-commerce bij één kanaal: het verloop en de campagnetabel tonen ook omzet en ROAS
                  (besluit eigenaar 12 december 2026, lib/indeling/omzet-beeld.ts). Elders false. */}
              {tabbladWacht ? (
                <div data-indeling-laadt aria-busy="true">
                  <PaginaLaadvlak metBand={false} />
                </div>
              ) : (
                <OmzetInBlokken.Provider value={omzetInBlokken(tabbladSjabloon)}>
                  {/* Op kanaalOnder en niet op channel: het tabblad volgt de klik een render later
                      (zie useDeferredValue hierboven). De tabbladen staan in memo. */}
                  {kanaalOnder === "meta" && <MetaView clientId={client.id} geoClone={geoClone} edition={upcomingEdition} meerdereKanalen={(kanalen?.length ?? 0) > 1} nieuw={nieuweWeergave} indeling={kanaalTekst.meta} />}
                  {kanaalOnder === "linkedin" && <LinkedInView clientId={client.id} geoClone={geoClone} edition={upcomingEdition} meerdereKanalen={(kanalen?.length ?? 0) > 1} nieuw={nieuweWeergave} indeling={kanaalTekst.linkedin} />}
                  {kanaalOnder === "microsoft" && <MicrosoftView clientId={client.id} geoClone={geoClone} edition={upcomingEdition} meerdereKanalen={(kanalen?.length ?? 0) > 1} nieuw={nieuweWeergave} indeling={kanaalTekst.microsoft} />}
                  {kanaalOnder === "blended" && <CrossChannelView clientId={client.id} kanalen={kanalen ?? GEEN_KANALEN} edition={upcomingEdition} nieuw={nieuweWeergave} googleData={nieuweWeergave ? clientData.data : null}
                    blokken={rasterTekst} metrics={metricsTekst} geoClone={geoClone} onBeoordeel={naarBeoordelen} onKies={setChannel} />}
                  {kanaalOnder === "google" && (
                    <GoogleView
                      clientId={client.id}
                      geoClone={geoClone}
                      edition={upcomingEdition}
                      meerdereKanalen={(kanalen?.length ?? 0) > 1}
                      detectedCountries={clientData.detectedCountries}
                      countryFilter={countryFilter}
                      onCountryFilterChange={setCountryFilter}
                      tijdas={tijdas}
                      onTijdasChange={setTijdas}
                      nieuw={nieuweWeergave}
                      indeling={kanaalTekst.google}
                    />
                  )}
                </OmzetInBlokken.Provider>
              )}
              {/* Het einde van de trechter in de nieuwe weergave: de open voorstellen en to-do's, met
                  de weg naar Bevindingen. Met de schakelaar uit staat hier niets. */}
              {/* blok-nieuw:watnu. In een andere indeling dan de standaard staat Wat nu op "Alle
                  kanalen" in het raster (als het sjabloon hem heeft), niet hier. */}
              {/* Het logboek op een kanaaltabblad (nieuwe weergave): onder het tabblad, boven Wat nu. Het
                  stond naast de grafiek in de bovenkant; sinds 7 december 2026 lager (besluit
                  eigenaar). Op Alle kanalen tekent CrossChannelView het, onder Gezondheid en pacing.
                  Een viewer krijgt het logboek en Wat nu alleen als zijn geldende indeling ze toont
                  (kijkerZiet): anders weigert de route hem met een 403. */}
              {/* Logboek en Wat nu zijn elk een eigen onderwerp: sectieruimte (40 px), net als het
                  logboek op Alle kanalen (cross-channel-view.tsx). Zonder stonden ze 24 px onder de
                  laatste sectie (uitlijningsmeting, 11 december 2026). */}
              {nieuweWeergave && kanaalOnder !== "blended" && kijkerZiet("logboek") && (
                <div className={SECTIE_RUIMTE} data-los-blok="logboek">
                  <OverzichtLogboek clientId={client.id} channel={channel} kanalen={kanalen ?? GEEN_KANALEN} onKies={setChannel} onBeoordeel={naarBeoordelen} herlees={blendedStand.perKanaalTab} />
                </div>
              )}
              {nieuweWeergave && (standaardOpmaak || kanaalOnder !== "blended") && kijkerZiet("watnu") && (
                <div className={SECTIE_RUIMTE} data-los-blok="watnu">
                  <OverzichtWatNu clientId={client.id} channel={channel} onBeoordeel={naarBeoordelen} herlees={blendedStand.perKanaalTab} />
                </div>
              )}
              {/* Onderaan het Overzicht (Alle kanalen en elk kanaal): het paneel bij "Blok toevoegen". */}
              {aanpasDoel !== null && <VoegBlokToeLink onOpen={() => openPaneel("toevoegen")} />}
            </div>
            </SectieKopBijeen.Provider>
          )}

          {activeTab === "campaigns" && (
            <div className="space-y-6">
              <ChannelTabs channel={channel} onChange={setChannel} beschikbaar={kanalen ?? []} />
              {channel === "google" && (
                <GoogleCampagnes
                  clientId={client.id}
                  geoClone={geoClone}
                  countryFilter={countryFilter}
                  onCountryFilterChange={setCountryFilter}
                  nieuw={nieuweWeergave}
                />
              )}
              {channel === "meta" && <MetaCampagnes clientId={client.id} geoClone={geoClone} nieuw={nieuweWeergave} />}
              {channel === "linkedin" && <LinkedInCampagnes clientId={client.id} geoClone={geoClone} nieuw={nieuweWeergave} />}
              {channel === "microsoft" && <MicrosoftCampagnes clientId={client.id} geoClone={geoClone} nieuw={nieuweWeergave} />}
              {/* Alle kanalen op de Campagnes-tab: welke campagnes draaien per kanaal (niet de
                  blended maandgrafiek — die hoort bij Prognose/Overzicht). */}
              {/* De nieuwe weergave (fase 5, element 57): de kanaaltotalen staan hier open, boven de
                  campagnes. Op het Overzicht zitten ze dan achter "Toon als tabel". */}
              {channel === "blended" && nieuweWeergave && <CrossChannelView clientId={client.id} kanalen={kanalen ?? []} alleenTabel googleData={clientData.data} />}
              {channel === "blended" && <CampaignsPerChannel clientId={client.id} geoClone={geoClone} nieuw={nieuweWeergave} />}
            </div>
          )}

          {activeTab === "forecast" && (
            <div className="space-y-6">
              {geoClone ? (
                // Beurs actief: de event-relatieve projectie (dagen-tot-beurs, blended over de
                // kanalen) is de juiste tool. De kalenderjaar-prognose vertekent bij een event —
                // die staat op "Hele account".
                <>
                  {/* De orientatie (welke beurs, welke prognose, waar de andere staat) blijft staan; waarom
                      deze projectie de juiste is, staat achter de i (besluit eigenaar, 7 december 2026). */}
                  <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-2.5 text-meta text-blue-800">
                    Je zit in de beurs <strong>{geoClone}</strong>. Hieronder de <strong>event-relatieve prognose</strong>
                    <Uitleg label="Uitleg bij de event-relatieve prognose" className="mx-1 align-middle">
                      Dagen-tot-beurs, over alle kanalen samen: de juiste projectie voor een beurs. De kalenderjaarprognose
                      vertekent rond een event.
                    </Uitleg>
                    {" "}De kalenderjaar-prognose per kanaal staat op <strong>← Hele account</strong>.
                  </div>
                  <SignalAnalysisCard
                    clientId={client.id}
                    endpoint="/api/analysis/geo-clone"
                    extra={{ geo_clone: geoClone }}
                    title={`Beursprognose ${geoClone}`}
                    description="Event-relatief: waar staat de aanloop naar deze editie t.o.v. dezelfde afstand tot de vorige editie, plus de projectie richting de beursdag per kanaal en het blended totaal tegen het doel."
                    runLabel="Draai beursprognose"
                  />
                </>
              ) : (
                <>
                  <ChannelTabs channel={channel} onChange={setChannel} beschikbaar={kanalen ?? []} />
                  {/* Fase 6: de T-minus Forecaster, los van de kalenderjaar-prognose hieronder. Sinds
                      de visuele ronde (C22) volgt hij de kanaaltab hierboven in plaats van een eigen
                      kanaal-toggle: twee filters boven elkaar spraken elkaar tegen. Toont
                      zichzelf niet als de klant geen events met een editiedatum heeft ingesteld. */}
                  <EventForecaster clientId={client.id} kanaal={channel} />
                  {channel === "google" && <GoogleForecast clientId={client.id} />}
                  {channel === "blended" && (
                    <>
                      {/* Zelfde kalenderjaar-prognosetabel als Google altijd al had (GoogleForecast
                          hierboven), nu ook over Google+Meta+LinkedIn samen (feedback 22 augustus:
                          "ik wil daadwerkelijk alle kanalen ook die tabel krijgt met gecombineerde
                          data"). Bron: lib/api/blended-historical.ts, fact_core level='account'/
                          grain='month' over alle drie kanalen. Eerder bewust weggelaten omdat
                          Meta/LinkedIn geen meerjarige historie hebben voor de seizoenscorrectie --
                          dat blokkeert alleen de interpretatie van vroege maanden, niet de data:
                          computeMonthlyExpected negeert een maand toch al zodra de waarde 0 is, dus
                          een periode voordat Meta/LinkedIn liepen levert gewoon Google's eigen
                          totaal op. Zelfde drie secties, zelfde volgorde als GoogleForecast. */}
                      <Sectie
                        eerste
                        icoon={<TrendingUp className="w-4.5 h-4.5 text-brand-blue-ink" />}
                        titel="Waar dit jaar op uitkomt"
                        uitleg="Jaarprognose over alle kanalen samen, tegen het jaardoel (ingevoerd in Instellingen, anders vorig jaar +10%)."
                      >
                        <ForecastSummaryTiles clientId={client.id} channel="blended" />
                      </Sectie>
                      <Sectie
                        icoon={<Target className="w-4.5 h-4.5 text-brand-blue-ink" />}
                        titel="Wat een budgetwijziging zou doen"
                        bijschrift="Zonder Google"
                        uitleg="Meta, LinkedIn en Microsoft Ads samen, zonder Google: Google rekent zijn eigen scenario op de Google-tab."
                      >
                        <ChannelBudgetScenario clientId={client.id} channel="blended" />
                      </Sectie>
                      <Sectie
                        icoon={<TrendingUp className="w-4.5 h-4.5 text-brand-blue-ink" />}
                        titel="Maandelijkse uitsplitsing"
                        uitleg="Gerealiseerd plus prognose per maand, over alle kanalen samen."
                      >
                        <ForecastTable clientId={client.id} channel="blended" />
                      </Sectie>
                    </>
                  )}
                  {(channel === "meta" || channel === "linkedin" || channel === "microsoft") && (
                    <ChannelForecastSections clientId={client.id} channel={channel} />
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === "insights" && (
            <div className="space-y-6">
              <GeenBeursfilter geo={geoClone} onderwerp="Bevindingen" meervoud />
              <InsightsTab
                // Null zolang de kanalen laden (of het laden mislukte): dan de hele catalogus, niet
                // "0 van 0 gedraaid" (analysesVoorKanalen(null); review 11 december 2026).
                kanalen={kanalen}
                clientId={client.id}
                onSopError={(error) => setSopErrors((prev) => [...prev, error])}
              />
            </div>
          )}

          {activeTab === "outcomes" && (
            <div className="space-y-6">
              <GeenBeursfilter geo={geoClone} onderwerp="Dit tabblad" />
              <OutcomesTab clientId={client.id} />
            </div>
          )}

          {activeTab === "godview" && (
            <div className="space-y-6">
              <GodViewTab clientId={client.id} />
            </div>
          )}

          {activeTab === "sprint" && (
            <div className="space-y-6">
              <GeenBeursfilter geo={geoClone} onderwerp="De sprint" />
              <SprintPlanning clientId={client.id} />
            </div>
          )}

          {activeTab === "reporting" && (
            <div className="space-y-6">
              <GeenBeursfilter geo={geoClone} onderwerp="Rapportages" meervoud />
              <ClientReporting clientId={client.id} />
            </div>
          )}

          {activeTab === "dgm" && (
            <DgmView clientId={client.id} kanalen={kanalen} geoClone={geoClone} />
          )}

          {activeTab === "second-opinion" && (
            <SecondOpinionView clientId={client.id} clientName={client.name} />
          )}

          {activeTab === "files" && (
            <ClientFiles
              clientId={client.id}
              sopErrors={sopErrors}
              onDismissError={(id) => setSopErrors((prev) => prev.filter((e) => e.id !== id))}
              onDismissAllErrors={() => setSopErrors([])}
            />
          )}

          {activeTab === "settings" && (
            <div className="space-y-6">
              {geoClone ? (
                // Beurs gekozen: de eigen instellingen-laag van deze geo-clone (branding, doelen,
                // event-datums) met account-fallback. Het account-niveau blijft eronder zichtbaar.
                <>
                  <GeoCloneSettingsPanel clientId={client.id} geoClone={geoClone} />
                  {/* Alleen de account-brede KPI-instellingen als context. Branding en
                      event/edities zijn hierboven al beurs-specifiek geregeld; die niet
                      nog eens (en al helemaal niet voor álle beurzen) hieronder herhalen. */}
                  <details className="rounded-xl border border-border bg-gray-50/50">
                    <summary className="cursor-pointer px-5 py-3 text-body font-medium text-muted-foreground">
                      Account-instellingen (KPI-doelen, conversie-acties — waarvan deze beurs erft) tonen
                    </summary>
                    <div className="p-5 space-y-6">
                      <ClientSettingsPanel clientId={client.id} clientName={client.name} />
                    </div>
                  </details>
                </>
              ) : (
                <SettingsSections client={client} nieuweWeergave={nieuweWeergave} kanalen={kanalen} />
              )}
            </div>
          )}
          </OnderdeelGrens>

          {/* Notities & to-do's onderaan elke "werk"-pagina, gesynchroniseerd (zelfde tabel/
              client-scope overal): niet op Instellingen of Bestanden, dat zijn pure
              configuratieschermen waar een notitieblok niet hoort (feedbackronde 21 augustus). */}
          {activeTab !== "settings" && activeTab !== "files" && (
            <div className={SECTIE_RUIMTE} data-los-blok="notities">
              <ClientNotes clientId={client.id} />
            </div>
          )}
        </AnalysisProvider>
        </ClientDataProvider>
      )}
      {/* De spar-assistent. Buiten de tabbladen en buiten ClientDataProvider: het gesprek gaat over
          de klant en niet over het tabblad waar je toevallig staat, en de drawer haalt zijn eigen
          context server-side op. Rendert niets als het bureau geen tenminste growth-licentie heeft. */}
      <ChatDrawer clientId={client.id} klantnaam={client.name} />
      {/* De editor van de indeling (fase 4): alleen op "Alle kanalen" van het Overzicht, en alleen
          voor wie mag aanpassen. De galerij kent wat de klant KAN tonen: de kanalen, de maandrijen en
          een beurs. Een doel dat nog niet is ingevuld, is tijdelijk leeg en staat er wel in (sectie 3e). */}
      {editorOpen && magAanpassen && activeTab === "dashboard" && channel === "blended" && (
        <IndelingEditor
          clientId={client.id}
          klantNaam="deze klant"
          weergave={indelingWeergave}
          begin={geldendeIndeling.indeling}
          bron={geldendeIndeling.bron}
          bureauIndeling={indeling.bureauIndeling}
          context={{
            kanalen: kanalen ?? [],
            maandRijen: blendedStand.perKanaal !== null,
            jaarData: !!blendedStand.data,
            aankomendeBeurs: !!upcomingEdition,
            doelIngevoerd: true,
          }}
          taal={indeling.taal}
          rechten={indeling.rechten}
          onConcept={setConcept}
          onSluit={() => { setEditorOpen(false); setPaneelStap("sjabloon"); }}
          slaOp={indeling.slaOp}
          volg={indeling.volg}
          onBureauOpgeslagen={indeling.herlees}
          beginStap={paneelStap}
        />
      )}
      {/* De editor van een kanaaltabblad (fase 7): alleen op het Overzicht met een kanaal gekozen, en
          alleen voor wie mag aanpassen. key per kanaal: een ander kanaal begint een nieuw concept. */}
      {kanaalEditorOpen && magAanpassenKanaal && activeTab === "dashboard" && channel !== "blended" && (
        <KanaalIndelingEditor
          key={channel}
          clientId={client.id}
          klantNaam="deze klant"
          kanaal={channel}
          weergave={indelingWeergave}
          begin={kanaalGeldend[channel].blokken}
          bron={kanaalGeldend[channel].bron}
          context={kanaalContext}
          rechten={indeling.rechten}
          bureaustandaardStaat={indeling.kanaalBureau[channel] !== undefined}
          onConcept={setKanaalConcept}
          onSluit={() => { setKanaalEditorOpen(false); setPaneelStap("sjabloon"); }}
          slaOp={(blokken) => indeling.slaKanaalOp(channel, blokken)}
          volg={() => indeling.volgKanaal(channel)}
          onBureauOpgeslagen={indeling.herlees}
          beginStap={paneelStap}
          // Stap 1: het sjabloon van de klant, met dezelfde opslag als de editor van het Overzicht (akkoord
          // eigenaar 10 december 2026). Alleen als hij het Overzicht ook mag aanpassen.
          sjabloon={magAanpassen ? {
            huidig: geldendeIndeling.indeling.sjabloon, bureau: indeling.bureauIndeling, slaOp: indeling.slaOp, effect: kanaalSjabloonEffect, heeftOmzet: indeling.heeftOmzet,
            // Bij één kanaal zonder eigen kanaalindeling toont een klik op een kaartje meteen de blokken van dat
            // sjabloon (Standaard: wat er dan staat, de kanaalindeling van het bureau of de productstandaard).
            variant: sjabloonToontVariant(kanaalSjabloonEffect) ? (s) => kanaalSjabloonVariant(s, channel) ?? indeling.kanaalBureau[channel] ?? null : undefined,
            // Met ?indeling=sjabloon:<id> begint de editor bij dat sjabloon (het tabblad toont het al), niet bij het opgeslagen.
            beginGekozen: eenKanaal && sjabloonLagen[channel].bron === "url" ? sjabloonLagen[channel].sjabloon : null,
            kanaal: channel,
          } : undefined}
        />
      )}
    </div>
    </BrandThemeProvider>
    </PeriodProvider>
  );
}

// De instellingenpagina was een vlakke stapel van elf panelen in drie verschillende omhulsels:
// twee kale componenten en twee <details>, met dingen die bij elkaar horen ver uit elkaar. De
// Google-conversie-acties zaten in het klantpaneel, de Meta/LinkedIn-conversies in een los
// component daarna; het logo in het klantpaneel, de rest van de huisstijl in een eigen paneel
// daarna. Wie iets zocht moest weten waar het ooit was neergezet.
//
// Nu vier groepen op onderwerp, met één navigatie erboven. Elke groep past op één scherm, en
// wat bij elkaar hoort staat bij elkaar — de conversie-instellingen van alle drie de kanalen
// onder elkaar, merk en logo samen.
const SETTINGS_GROEPEN = [
  { id: "meten", label: "Doelen & meten", uitleg: "Waar stuurt deze klant op, en wat telt als conversie — per kanaal." },
  { id: "merk", label: "Merk & uiterlijk", uitleg: "Huisstijl, kleuren en logo; wat je terugziet in het dashboard en de rapporten." },
  { id: "beurzen", label: "Beurzen & momenten", uitleg: "Cadans en editie-datums van beurzen of andere terugkerende momenten. Voeden de weken-tot-event-weergave en de eventanalyse." },
  { id: "account", label: "Account & markt", uitleg: "Sector en benchmarks, actieve landen, Merchant Center, GA4 en Search Console." },
] as const;

type SettingsGroep = (typeof SETTINGS_GROEPEN)[number]["id"];

function SettingsSections({ client, nieuweWeergave, kanalen = null }: { client: Client; nieuweWeergave: boolean; kanalen?: readonly Kanaal[] | null }) {
  const [groep, setGroep] = useState<SettingsGroep>("meten");
  const actief = SETTINGS_GROEPEN.find((g) => g.id === groep)!;

  return (
    <div className="space-y-4">
      {/* C30 (#27): dezelfde subtabstijl als Prestaties, Analyse en Planning (de tabbalk bovenaan):
          een gevulde pil voor de actieve, grijs voor de rest. Hier stond een witte pil in een grijze bak. */}
      <div className="flex flex-wrap gap-1.5">
        {SETTINGS_GROEPEN.map((g) => (
          <button
            key={g.id}
            onClick={() => setGroep(g.id)}
            aria-current={g.id === groep ? "page" : undefined}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-lead font-medium transition-colors ${
              g.id === groep ? "bg-brand-blue text-white" : "bg-gray-100 text-muted-foreground hover:text-brand-gray"
            }`}
          >
            {g.label}
          </button>
        ))}
      </div>
      <p className="text-meta text-muted-foreground">{actief.uitleg}</p>

      {groep === "meten" && (
        <div className="space-y-6">
          <ClientSettingsPanel clientId={client.id} clientName={client.name} kaarten={["kpi", "conversies", "overrides", "lag"]} kanalenMetData={kanalen} />
          {/* Meta/LinkedIn direct onder de Google-conversie-acties: dezelfde vraag, ander kanaal. */}
          <ChannelConversionSettings clientId={client.id} kanalenMetData={kanalen} />
          {/* De stappen na de klik die het Overzicht in de nieuwe weergave toont: alleen daar, met de
              schakelaar uit verandert er niets. */}
          {nieuweWeergave && <ConversieTrechterSettings clientId={client.id} />}
        </div>
      )}

      {groep === "merk" && (
        <div className="space-y-6">
          <BrandingView clientId={client.id} clientName={client.name} />
          <ClientSettingsPanel clientId={client.id} clientName={client.name} kaarten={["logo"]} kanalenMetData={kanalen} />
          <FullBrandingToggle clientId={client.id} />
        </div>
      )}

      {groep === "beurzen" && <EventSettings clientId={client.id} />}

      {groep === "account" && (
        <div className="space-y-8">
          {/* Feedback: "heel Account & markt is puur integraties en settings, dus misschien niet
              verkeerd -- maar de opmaak kan beter." Eén koppentekst i.p.v. geen enkel onderscheid
              tussen WIE de klant is (sector, landen, Merchant Center -- context die de analyses
              gebruiken) en WAAR externe data vandaan komt (GA4, Search Console).

              Bewust GEEN twee losse <ClientSettingsPanel>-aanroepen (bv. kaarten={["sector","landen"]}
              apart van kaarten={["merchant"]}): handleSave() daarin slaat altijd het VOLLEDIGE
              settings-object op uit zijn eigen lokale state, ongeacht welke kaarten zichtbaar zijn.
              Twee instanties zijn dus twee onafhankelijke "Opslaan"-knoppen die elkaars ongesaved
              velden bij het opslaan stil terugzetten naar de waarde van bij het laden -- een
              last-write-wins-bug, niet een cosmetische kwestie. Eén aanroep, één kop erboven. */}
          <div>
            <h3 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground mb-3">
              Accountcontext
            </h3>
            <ClientSettingsPanel clientId={client.id} clientName={client.name} kaarten={["sector", "landen", "merchant"]} kanalenMetData={kanalen} />
          </div>
          <div>
            <h3 className="text-meta font-semibold uppercase tracking-wide text-muted-foreground mb-3">
              Externe databronnen
            </h3>
            <div className="space-y-6">
              <Ga4Settings clientId={client.id} />
              <SearchConsoleSettings clientId={client.id} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function InsightsTab({ clientId, onSopError, kanalen }: { clientId: string; onSopError?: (error: SopError) => void; kanalen: readonly Kanaal[] | null }) {
  const [, setRefreshKey] = useState(0);
  const [analysisChannel, setAnalysisChannel] = useState<Channel>("blended");

  // Het kanaal-subtabje kiest alleen WELKE analyses je draait; het uitkomsten-filter blijft
  // standaard op "Alle kanalen" (geen kanaal is belangrijker) en wisselt alleen op eigen klik.
  const onComplete = () => setRefreshKey((k) => k + 1);

  // Sectiekop: scheidt de losse (deterministische) analyses bovenaan van de zware maand-SOP
  // eronder, zodat je alle analyses ziet zonder dat een volledige SOP-uitwerking ze wegduwt.
  // Optionele `extra` rechts in dezelfde regel -- alleen gebruikt bij "Losse analyses" (Google),
  // want alleen dáár verbruiken de analyses credits (lib/analysis/credit-costs.ts).
  // `uitleg`: hoe je dit deel leest, achter een i direct na het label (besluit eigenaar, 7 december 2026).
  const Section = ({ children, extra, uitleg }: { children: React.ReactNode; extra?: React.ReactNode; uitleg?: React.ReactNode }) => (
    <div className="flex items-center gap-3 pt-1">
      <span className="text-micro font-semibold text-brand-blue-ink uppercase tracking-wide whitespace-nowrap">{children}</span>
      {uitleg && <Uitleg label="Uitleg bij dit deel">{uitleg}</Uitleg>}
      <span className="h-px flex-1 bg-border" />
      {extra}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Alle analyses draaien hier, per kanaal; de kanaaltabs elders zijn data-weergaven. */}
      <ChannelTabs channel={analysisChannel} onChange={setAnalysisChannel} beschikbaar={kanalen ?? []} />

      {analysisChannel === "google" && (
        <>
          <CollapsiblePanel id="analyse-kern-google" icon={<Layers className="w-4 h-4 text-brand-blue-ink" />} title="Kern-analyses" uitleg="Losse analyses, direct uit de data." meta={<CreditBalanceBadge />}>
            <div className="p-5">
              <StandaloneAnalyses clientId={clientId} />
            </div>
          </CollapsiblePanel>
          <CollapsiblePanel id="analyse-verdieping-google" defaultOpen={false} icon={<Search className="w-4 h-4 text-brand-blue-ink" />} title="Verdieping" uitleg="Funnel, KPI-verhoudingen, video/PMax, markten.">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-5">
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/google-funnel"
                title="Funnel-drop-off"
                description="Vertoning → klik → conversie over de recente 4 weken vs de 4 weken ervoor; een verslechterde fase landt in de wachtrij."
                runLabel="Draai funnel-analyse"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/kpi-relations"
                extra={{ channel: "google" }}
                title="KPI-verhoudingen"
                description="Hoe KPI's zich tot elkaar verhouden: CPA-decompositie (klik duurder vs slechter converterend), belofte-kloof, verzadiging, bereik-verdunning en meer."
                runLabel="Analyseer verhoudingen"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/google-video"
                title="Video & Performance Max"
                description="Kijkdiepte van de videocampagnes, placements die budget kosten zonder conversie, en netwerken binnen PMax die naar verhouding meer kosten dan ze opleveren. Bevindingen landen in de wachtrij."
                runLabel="Analyseer video & PMax"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/geo-markets"
                extra={{ channel: "google" }}
                title="Landen & staten"
                description="Welke markten kosten zonder te converteren, zijn structureel duurder, of trekken wel verkeer maar haken ná de klik af. Binnen de VS ook per staat, tegen een eigen norm."
                runLabel="Analyseer markten"
              />
            </div>
          </CollapsiblePanel>
          <Section>Maandrapportage (SOP)</Section>
          <SopTriggerButtons clientId={clientId} onAnalysisComplete={onComplete} onAnalysisError={onSopError} multiChannel={(kanalen?.length ?? 0) > 1} />
        </>
      )}
      {analysisChannel === "meta" && (
        <>
          <CollapsiblePanel id="analyse-kern-meta" icon={<Layers className="w-4 h-4 text-brand-blue-ink" />} title="Kern-analyses" uitleg="Creatives en structuur, direct uit de data.">
            <div className="space-y-4 p-5">
              <MetaCreativeAnalyses clientId={clientId} />
              {/* Deterministische structuur-analyse (plaatsing/leeftijd/device), direct uit de data. */}
              <ChannelStructureAnalysis clientId={clientId} channel="meta" />
            </div>
          </CollapsiblePanel>
          <CollapsiblePanel id="analyse-verdieping-meta" defaultOpen={false} icon={<Search className="w-4 h-4 text-brand-blue-ink" />} title="Verdieping" uitleg="Funnel, KPI-verhoudingen, Meta-signalen.">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-5">
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/meta-funnel"
                title="Funnel-drop-off"
                description="Fase-overgangen (klik → landing → winkelwagen → checkout → conversie) recent vs prior venster; de verslechterde fase landt in de wachtrij."
                runLabel="Draai funnel-analyse"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/kpi-relations"
                extra={{ channel: "meta" }}
                title="KPI-verhoudingen"
                description="Hoe KPI's zich tot elkaar verhouden: CPA-decompositie (klik duurder vs slechter converterend), belofte-kloof, verzadiging, bereik-verdunning en meer."
                runLabel="Analyseer verhoudingen"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/meta-signals"
                title="Meta-signalen"
                description="Deterministische detectie: creative fatigue, frequency-saturatie, ranking-zwakte, hook/hold, plus segment-efficiëntie en budget-concentratie. Voedt de goedkeuringswachtrij."
              />
            </div>
          </CollapsiblePanel>
          <Section>Maandrapportage (SOP)</Section>
          <SopTriggerButtons clientId={clientId} channel="meta_ads" onAnalysisComplete={onComplete} onAnalysisError={onSopError} multiChannel={(kanalen?.length ?? 0) > 1} />
        </>
      )}
      {analysisChannel === "linkedin" && (
        <>
          <CollapsiblePanel id="analyse-kern-linkedin" icon={<Layers className="w-4 h-4 text-brand-blue-ink" />} title="Kern-analyses" uitleg="Structuur, direct uit de data.">
            <div className="p-5">
              {/* Deterministische structuur-analyse (functie/seniority/industrie/bedrijfsgrootte), direct uit de data. */}
              <ChannelStructureAnalysis clientId={clientId} channel="linkedin" />
            </div>
          </CollapsiblePanel>
          <CollapsiblePanel id="analyse-verdieping-linkedin" defaultOpen={false} icon={<Search className="w-4 h-4 text-brand-blue-ink" />} title="Verdieping" uitleg="ICP-fit, funnel, KPI-verhoudingen, LinkedIn-signalen.">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-5">
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/linkedin-icp-fit"
                title="ICP-fit"
                description="Welk deel van de spend en leads valt binnen het ideale klantprofiel, wat is de waste en wat kost een ICP-lead vs een niet-ICP-lead."
                runLabel="Draai ICP-fit"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/linkedin-funnel"
                title="Funnel-drop-off"
                description="Vertoning → klik → landingspagina → form-open → lead over twee 28-dagen-vensters; een verslechterde fase landt in de wachtrij."
                runLabel="Draai funnel-analyse"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/kpi-relations"
                extra={{ channel: "linkedin" }}
                title="KPI-verhoudingen"
                description="Hoe KPI's zich tot elkaar verhouden: CPA-decompositie (klik duurder vs slechter converterend), belofte-kloof, verzadiging, bereik-verdunning en meer."
                runLabel="Analyseer verhoudingen"
              />
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/linkedin-signals"
                title="LinkedIn-signalen"
                description="Deterministische detectie: lead-form drop-off, CPL-druk, engagement- en video-zwakte, plus demografie-efficiëntie/-drift en budget-concentratie. Voedt de goedkeuringswachtrij."
              />
            </div>
          </CollapsiblePanel>
          <Section>Maandrapportage (SOP)</Section>
          <SopTriggerButtons clientId={clientId} channel="linkedin_ads" onAnalysisComplete={onComplete} onAnalysisError={onSopError} multiChannel={(kanalen?.length ?? 0) > 1} />
        </>
      )}
      {analysisChannel === "microsoft" && (
        <>
          {/* Microsoft heeft (nog) geen deterministische kern-analyses zoals Meta's creatives of
              LinkedIn's structuur: het kanaaleigen rekenwerk (import-pariteit, netwerk-lek,
              volumerem) zit in de maand-SOP zelf, als prepared facts. De Verdieping biedt wel de
              gedeelde KPI-verhoudingen. */}
          <CollapsiblePanel id="analyse-verdieping-microsoft" defaultOpen={false} icon={<Search className="w-4 h-4 text-brand-blue-ink" />} title="Verdieping" uitleg="KPI-verhoudingen.">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 p-5">
              <SignalAnalysisCard
                clientId={clientId}
                endpoint="/api/analysis/kpi-relations"
                extra={{ channel: "microsoft" }}
                title="KPI-verhoudingen"
                description="Hoe KPI's zich tot elkaar verhouden: CPA-decompositie (klik duurder vs slechter converterend), belofte-kloof, verzadiging, bereik-verdunning en meer."
                runLabel="Analyseer verhoudingen"
              />
            </div>
          </CollapsiblePanel>
          <Section>Maandrapportage (SOP)</Section>
          <SopTriggerButtons clientId={clientId} channel="microsoft_ads" onAnalysisComplete={onComplete} onAnalysisError={onSopError} multiChannel={(kanalen?.length ?? 0) > 1} />
        </>
      )}
      {analysisChannel === "blended" && (
        <>
          {/* C29 (#28): ook de kanaaloverstijgende sub-analyses pas bij 2+ kanalen, net als de synthese
              hieronder. Bij een klant met alleen Google stonden ze er, zonder iets om te vergelijken.
              Zolang de kanalen laden (null) nog niets: geen "vanaf twee kanalen" dat daarna verspringt. */}
          {kanalen === null ? null : kanalen.length > 1 ? (
            <CollapsiblePanel id="analyse-kern-blended" icon={<Layers className="w-4 h-4 text-brand-blue-ink" />} title="Sub-analyses" uitleg="Kanaaloverstijgend, uit één run.">
              <div className="p-5">
                {/* Kanaaloverstijgend als losse sub-analyse-kaarten (net als de kanalen), uit één run. */}
                <CrossChannelAnalyses clientId={clientId} />
              </div>
            </CollapsiblePanel>
          ) : (
            // Review visueel #11: de uitleg achter een (i), zichtbaar alleen de stand.
            <p className="flex items-center gap-1 text-meta text-muted-foreground" data-analyse-een-kanaal>
              Kanaaloverstijgende analyses: vanaf twee kanalen met data.
              <Uitleg label="Uitleg bij kanaaloverstijgende analyses">
                Kanaaloverstijgende analyses vergelijken kanalen met elkaar. Bij één kanaal met data is er niets te vergelijken.
              </Uitleg>
            </p>
          )}
          {/* Master Synthesis (Pijler 6) heeft pas iets kanaaloverstijgends te zeggen bij 2+
              kanalen -- zelfde grootheid (kanalen.length > 1) als meerdereKanalen elders op deze
              pagina. Bij één kanaal is elke aanbeveling per definitie van dat ene kanaal. */}
          {(kanalen?.length ?? 0) > 1 && (
            <CollapsiblePanel id="analyse-verdieping-blended" defaultOpen={false} icon={<Search className="w-4 h-4 text-brand-blue-ink" />} title="Kanaaloverstijgende synthese" uitleg="Eén synthese over alle kanalen samen: wat de kanalen elkaar doen en waar het budget het meest oplevert.">
              <div className="p-5">
                <MasterSynthesisAnalysis clientId={clientId} />
              </div>
            </CollapsiblePanel>
          )}
        </>
      )}

      {/* Het overzicht staat onder elk kanaal, want de vraag "wat heb ik al gedraaid" is niet
          kanaalgebonden. Op "Alle kanalen" is het het hoofdgerecht: daar stond eerst één kaart. */}
      <Section
        uitleg={<>
          De uitkomsten (wachtrij, inzichten, aanbevelingen, hypotheses, taken) landen in het tabblad <strong>Bevindingen</strong>;
          van de maand-SOP komt automatisch een <strong>PDF bij Bestanden</strong>.
        </>}
      >
        Wat er klaarstaat
      </Section>
      <AnalysisOverview clientId={clientId} onKiesKanaal={setAnalysisChannel} kanalen={kanalen} />
    </div>
  );
}

// Los eigen tabblad, niet langer een sectie boven in Bevindingen (feedback 22 augustus: "ik zou
// god view uit de bevindingen halen ... en een eigen god view sub tablad geven op dezelfde hoogte
// als analyse en bevindingen en voor second opinion. Dat is de logische plaats"). Bevindingen is
// een uitkomst/inzicht over DEZE klant; God View is platform-/bureaubreed en had daar nooit
// inhoudelijk bij gehoord -- het stond er alleen omdat er nog geen eigen plek was.
function GodViewTab({ clientId }: { clientId: string }) {
  const [demoModus, setDemoModus] = useState(false);
  useEffect(() => { setDemoModus(isDemoClient(clientId)); }, [clientId]);

  if (!demoModus) {
    // Waar God View wel staat blijft zichtbaar; waarom hij hier niet staat, staat achter de i.
    return (
      <p className="rounded-lg border border-border bg-gray-50/70 px-3 py-2 text-body text-muted-foreground">
        God View staat op een eigen pagina: God View in de zijbalk.
        <Uitleg label="Uitleg bij God View" className="ml-1.5 align-middle">
          God View is platform-/bureaubreed en hoort niet op een klantpagina; hij staat in de zijbalk voor wie er
          toegang toe heeft. Hier is hij alleen zichtbaar in demo-modus.
        </Uitleg>
      </p>
    );
  }
  return (
    <Sectie
      eerste
      icoon={<Crown className="w-4.5 h-4.5 text-brand-blue-ink" />}
      titel="God View (demo)"
      uitleg="Platform-/bureaubreed voorbeeld: hoort op de God View-pagina, hier alleen zichtbaar in demo-modus."
    >
      <GodViewDemo />
    </Sectie>
  );
}

// De uitkomsten-laag, losgetrokken van het draaien van analyses zodat beide pagina's
// behapbaar blijven: wachtrij, inzichten, aanbevelingen, hypotheses-workflows en taken,
// met het kanaal-filter (standaard Alle) over alles heen.
function OutcomesTab({ clientId }: { clientId: string }) {
  const [selectedInsightId, setSelectedInsightId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [channelFilter, setChannelFilter] = useState<InsightChannel | null>(null);

  return (
    <div>
      <div className="space-y-4">
        <TaskImpactReminder clientId={clientId} />
        {/* Kanaal-filter over inzichten, aanbevelingen, hypotheses, wachtrij en taken. */}
        <ChannelFilter value={channelFilter} onChange={setChannelFilter} />
      </div>

      {/* Wat op goedkeuring wacht staat vooraan: dat is het enige op deze pagina waar direct een
          handeling van jou op zit. De rest is lezen. */}
      <Sectie
        icoon={<ClipboardCheck className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Wacht op je oordeel"
        uitleg="Voorstellen uit de analyses; accepteren zet ze in de sprintplanning."
      >
        <ProposalQueue clientId={clientId} refreshKey={refreshKey} channel={channelFilter} onWorkflowChange={() => setRefreshKey((k) => k + 1)} />
      </Sectie>

      {/* Inzichten direct na de wachtrij (feedback 22 augustus: "starten met wacht op je
          oordeel, daaronder de inzichten"). Creative-vermoeidheid stond hier ook tot vandaag --
          verplaatst naar "De advertenties zelf" op elk kanaal se Campagnes-tab (google-view.tsx/
          meta-view.tsx/linkedin-view.tsx): dat is waar je al naar de creatives zelf kijkt, en een
          materiële vermoeidheid landt sowieso al als eigen inzicht hieronder via de kanaal-
          signalen -- een aparte, meestal-lege "geen materiële vermoeidheid"-tabel per kanaal,
          drie kaarten ver uit elkaar, voegde daarnaast niets toe. InsightsBlock heeft al zijn
          eigen koptekst ("Inzichten"), dus geen dubbele Sectie-chrome eromheen.
          B18 (visuele ronde, #58): zonder Sectie ook zonder de bovenmarge van een Sectie, en dan
          plakte de kaart onder de wachtrij. De marge staat hier, gelijk aan die tussen secties. */}
      <div className={SECTIE_RUIMTE} data-inzichten-ruimte="">
        <InsightsBlock
          clientId={clientId}
          selectedInsightId={selectedInsightId}
          onSelectInsight={setSelectedInsightId}
          refreshKey={refreshKey}
          channel={channelFilter}
        />
      </div>

      {/* Geen demo-gate, in tegenstelling tot het God View-blok hierboven: dit is de echte,
          niet-fictieve God View-laag, alleen (nog) vrijwel altijd insufficient_data bij minder
          dan 4 bureaus in het segment. ChannelGapCard rendert zichzelf weg (return null) zolang
          er niets deelbaars is -- geen "onvoldoende data"-ruis, gewoon stilte. */}
      <ChannelGapCard clientId={clientId} />

      <Sectie
        icoon={<Kanban className="w-4.5 h-4.5 text-brand-blue-ink" />}
        titel="Wat eruit volgt"
        uitleg="Aanbevelingen, hypotheses en de taken die eruit voortkomen."
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start" data-rij-ongelijk="twee lijsten (aanbevelingen, taken): hun hoogte is het aantal regels">
          <div className="space-y-4">
            <RecommendationsBlock clientId={clientId} selectedInsightId={selectedInsightId} refreshKey={refreshKey} channel={channelFilter} />
            <HypothesesBlock clientId={clientId} refreshKey={refreshKey} onWorkflowChange={() => setRefreshKey((k) => k + 1)} channel={channelFilter} />
          </div>
          <TasksBlock clientId={clientId} selectedInsightId={selectedInsightId} refreshKey={refreshKey} channel={channelFilter} />
        </div>
      </Sectie>
    </div>
  );
}
