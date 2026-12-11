"use client";

import { ScrollLijst } from "@/components/ui/scrollhint";
import { useState, useEffect, useRef } from "react";
import { Save, RotateCcw, Check, CircleDot, CircleOff, Target, TrendingUp, DollarSign, BarChart3, CheckSquare, Square, Filter, Building2, AlertTriangle, Clock, ImageIcon, Upload, Trash2, Globe, X } from "lucide-react";
import { COUNTRY_MAP, countryLabel, detectCountriesFromCampaigns } from "@/lib/countries";
import { CollapsiblePanel } from "@/components/ui/disclosure";
import { Uitleg } from "@/components/ui/uitleg";
import { KlantKanalenRegel } from "@/components/settings/klant-kanalen-regel";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type ClientSettings,
  type ConversionAction,
  type KpiTargets,
  getClientSettings,
  mergeConversionActionsWithLiveStatus,
  saveClientSettings,
} from "@/lib/client-settings";
import {
  BEDRIJFSMODELLEN, nichesPerGroep, isBekendeNiche, normaliseerNiche,
} from "@/lib/benchmark/segment";
import { useClientDataState } from "@/lib/client-data-provider";
import { invalidateClientCache } from "@/lib/use-client-data";
import { vergeetBlendedClientData } from "@/lib/use-blended-client-data";
import { today } from "@/lib/reporting-date";
import { dbUpsert, dbDelete } from "@/lib/data-access/client-write";
import { groeiDoelUitKaart, groeiKaartUitDoel, groeiRegel, type KpiConfig } from "@/lib/kpi-kaart";

/**
 * De acht kaarten in dit paneel, los aan te vragen.
 *
 * Dit paneel was één blok van acht kaarten achter elkaar, en de instellingenpagina zette daar
 * nog drie losse panelen omheen. Zaken die bij elkaar horen stonden ver uit elkaar: de
 * Google-conversie-acties in kaart twee, de Meta/LinkedIn-conversies in een apart component
 * ná het hele paneel; het logo in kaart acht, de rest van de huisstijl in een eigen paneel
 * daarna. Door de kaarten los opvraagbaar te maken kan de pagina ze op onderwerp groeperen,
 * zonder dat dit component in achten geknipt hoeft te worden.
 */
export type SettingsKaart =
  | "kpi"
  | "conversies"
  | "sector"
  | "lag"
  | "overrides"
  | "landen"
  | "merchant"
  | "logo";

export const ALLE_SETTINGS_KAARTEN: SettingsKaart[] = [
  "kpi", "conversies", "sector", "lag", "overrides", "landen", "merchant", "logo",
];

interface Props {
  clientId: string;
  clientName: string;
  /** Welke kaarten te tonen. Weglaten toont ze allemaal — het gedrag van vóór deze splitsing. */
  kaarten?: SettingsKaart[];
  /** De kanalen waarvan de klant cijfers heeft; de kanalenregel noemt ze ook zonder koppeling (C6). */
  kanalenMetData?: readonly Kanaal[] | null;
}

/**
 * Eén tekst per inhoud, los van de sleutelvolgorde en van null tegenover weggelaten. Dezelfde
 * instellingen komen in drie vormen langs: uit de database (jsonb sorteert sleutels, lege velden zijn
 * null), uit localStorage (de volgorde van het paneel; een oude vermelding mist latere velden) en uit
 * saveClientSettings (conversionOverrides undefined). Een gewone JSON.stringify leest die als
 * verschillend, en dan vult het effect in het paneel opnieuw in terwijl er niets veranderd is.
 */
function stabieleTekst(waarde: unknown): string {
  return JSON.stringify(waarde, (_, v: unknown) => {
    if (v === null) return undefined;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    }
    return v;
  });
}

export function ClientSettingsPanel({ clientId, clientName, kaarten, kanalenMetData = null }: Props) {
  const zichtbaar = kaarten ?? ALLE_SETTINGS_KAARTEN;
  const toon = (k: SettingsKaart) => zichtbaar.includes(k);

  const [settings, setSettings] = useState<ClientSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [opslaanFout, setOpslaanFout] = useState<string | null>(null);
  // De conversieselectie: de cijfers komen uit de database die de nachtsync vult, met de selectie van die nacht
  // (lib/sync/wekelijkse-laag.ts, planMaandvenster: "selectie gewijzigd" haalt het hele venster opnieuw op). Een
  // gewijzigde selectie is dus pas na de volgende verversing te zien (review 444566d, punt 4); dat zegt het paneel.
  const [selectieGewijzigd, setSelectieGewijzigd] = useState(false);
  const [selectieWachtOpVerversing, setSelectieWachtOpVerversing] = useState(false);
  const [convSearch, setConvSearch] = useState("");
  const dataState = useClientDataState();
  // Wat het effect hieronder de laatste keer in de velden zette (stabieleTekst van de instellingen).
  const ingevuld = useRef<string | null>(null);

  // Separate KPI state with enabled/period toggles
  const [kpiConversions, setKpiConversions] = useState<KpiConfig>({ enabled: false, value: 0, period: "year", inputMode: "absolute", growthPct: 10 });
  const [kpiRevenue, setKpiRevenue] = useState<KpiConfig>({ enabled: false, value: 0, period: "year", inputMode: "absolute", growthPct: 10 });
  const [kpiRoas, setKpiRoas] = useState<KpiConfig>({ enabled: false, value: 0, period: "year", inputMode: "absolute", growthPct: 0 });
  const [kpiCpa, setKpiCpa] = useState<KpiConfig>({ enabled: false, value: 0, period: "month", inputMode: "absolute", growthPct: 0 });
  const [sector, setSector] = useState<string>("");
  const [bedrijfsmodel, setBedrijfsmodel] = useState<string>("");
  const [niche, setNiche] = useState<string>("");
  // Los van `niche` bewaard: schakelt iemand van "Anders" terug naar een vaste keuze en weer
  // terug, dan staat zijn getypte tekst er nog. Anders is hij die kwijt bij elke omweg.
  const [vrijeNiche, setVrijeNiche] = useState<string>("");
  const [aovSegment, setAovSegment] = useState<string>("");
  const [convOverrides, setConvOverrides] = useState<Record<string, number>>({});
  const [conversionLagDays, setConversionLagDays] = useState<number>(3);
  const [activeCountries, setActiveCountries] = useState<string[]>([]);
  const [detectedCountries, setDetectedCountries] = useState<string[]>([]);
  const [merchantAccountId, setMerchantAccountId] = useState("");
  const [merchantFeedLabel, setMerchantFeedLabel] = useState("");
  const [merchantContentLanguage, setMerchantContentLanguage] = useState("");
  const [merchantChannel, setMerchantChannel] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);

  // Logo must load before the early return to keep hook order stable
  useEffect(() => {
    async function loadLogo() {
      if (!supabase) return;
      const path = `${clientId}/logo.png`;
      // Eerst kijken of er een logo is: een handtekening vragen voor een bestand dat niet bestaat
      // geeft een 400 van de opslag, en dat stond bij elke klant zonder logo als fout in de console.
      const { data: lijst } = await supabase.storage.from("client-files").list(clientId, { search: "logo.png", limit: 1 });
      if (!Array.isArray(lijst) || !lijst.some((f) => f.name === "logo.png")) return;
      const { data } = await supabase.storage.from("client-files").createSignedUrl(path, 3600);
      if (data?.signedUrl) setLogoUrl(data.signedUrl);
    }
    loadLogo();
  }, [clientId]);

  useEffect(() => {
    const baseSettings = getClientSettings(clientId);

    // Merge API conversion actions
    if (dataState?.conversionActions && dataState.conversionActions.length > 0) {
      const apiActions: ConversionAction[] = mergeConversionActionsWithLiveStatus(
        baseSettings.conversionActions,
        dataState.conversionActions,
      );
      baseSettings.conversionActions = apiActions;
    }

    // Alleen invullen als er iets anders te laden is dan de vorige keer. Dit effect hangt ook aan
    // dataState.data (zie onderaan), en de provider voegt opnieuw samen zodra het lezen van
    // client_settings klaar is, ook als dat niets nieuws bracht of mislukte: bij elke terugkerende
    // bezoeker (cache aanwezig, lezen loopt nog) en na elke opslag (remount, nieuw lezen). Wie in dat
    // venster al typte, zag zijn invoer terugspringen naar de opgeslagen waarde. Een late lezing die
    // WEL iets anders brengt (na INSTELLINGEN_WACHT_MS stond hier de standaard) vult nog steeds in.
    const geladen = stabieleTekst(baseSettings);
    if (geladen === ingevuld.current) return;
    ingevuld.current = geladen;

    setSettings(baseSettings);
    setSector(baseSettings.sector ?? "");
    setBedrijfsmodel(baseSettings.bedrijfsmodel ?? "");
    setNiche(baseSettings.niche ?? "");
    setVrijeNiche(isBekendeNiche(baseSettings.niche) ? "" : (baseSettings.niche ?? ""));
    setAovSegment(baseSettings.aovSegment ?? "");
    setConvOverrides(baseSettings.kpiTargets.conversionOverrides ?? {});
    setConversionLagDays(baseSettings.conversionLagDays ?? 3);
    setActiveCountries(baseSettings.activeCountries ?? []);
    setMerchantAccountId(baseSettings.merchantAccountId ?? "");
    setMerchantFeedLabel(baseSettings.merchantFeedLabel ?? "");
    setMerchantContentLanguage(baseSettings.merchantContentLanguage ?? "");
    setMerchantChannel(baseSettings.merchantChannel ?? "");

    // Use API-detected countries (from geo data), fallback to campaign name parsing
    if (dataState?.detectedCountries && dataState.detectedCountries.length > 0) {
      setDetectedCountries(dataState.detectedCountries);
    } else if (dataState?.accountStructure?.campaigns) {
      const names = dataState.accountStructure.campaigns.map((c) => c.name);
      setDetectedCountries(detectCountriesFromCampaigns(names));
    }

    // Initialize KPI state from settings. Via lib/kpi-kaart: een opgeslagen krimpdoel (-10%) zette de
    // kaart hier op "uit" (alleen groei > 0 telde), terwijl het dashboard er gewoon op mikte, en de
    // volgende opslag schreef dan groei 0 weg.
    const kpi = baseSettings.kpiTargets;
    setKpiConversions(groeiKaartUitDoel({ mode: kpi.conversionsMode, growthPct: kpi.conversionsGrowthPct, absolute: kpi.conversionsAbsolute }));
    setKpiRevenue(groeiKaartUitDoel({ mode: kpi.revenueMode, growthPct: kpi.revenueGrowthPct, absolute: kpi.revenueAbsolute }));
    setKpiRoas({
      enabled: kpi.roasTarget > 0,
      value: kpi.roasTarget,
      period: "year",
      inputMode: "absolute",
      growthPct: 0,
    });
    setKpiCpa({
      enabled: kpi.cpaTarget > 0,
      value: kpi.cpaTarget,
      period: "month",
      inputMode: "absolute",
      growthPct: 0,
    });

    setSaved(false);
    // dataState.data erbij: na INSTELLINGEN_WACHT_MS rendert de provider met de standaard, en komt
    // het antwoord later alsnog, dan voegt hij opnieuw samen (dat object verandert dan). Op alleen
    // conversionActions (dezelfde referentie na die samenvoeging) bleef het paneel "+10%" en CPA uit
    // tonen naast een dashboard met 2.600 en € 45, en schreef een opslag zonder wijziging de standaard
    // over het opgeslagen doel heen. Het verandert ook bij elke lezing die niets nieuws brengt; de
    // vergelijking met `ingevuld` hierboven houdt dan de invoer van de gebruiker vast.
  }, [clientId, dataState?.conversionActions, dataState?.data]);

  if (!settings) return null;

  const { conversionActions } = settings;

  // ── Conversion action helpers ──

  function toggleConversion(convId: string) {
    setSettings((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        conversionActions: prev.conversionActions.map((c) =>
          c.id === convId ? { ...c, includedInDashboard: !c.includedInDashboard } : c
        ),
      };
    });
    setSaved(false);
    setSelectieGewijzigd(true);
  }

  function selectAllConversions() {
    setSettings((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        conversionActions: prev.conversionActions.map((c) => ({ ...c, includedInDashboard: true })),
      };
    });
    setSaved(false);
    setSelectieGewijzigd(true);
  }

  function selectNoneConversions() {
    setSettings((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        conversionActions: prev.conversionActions.map((c) => ({ ...c, includedInDashboard: false })),
      };
    });
    setSaved(false);
    setSelectieGewijzigd(true);
  }

  function selectOnlyConversion(convId: string) {
    setSettings((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        conversionActions: prev.conversionActions.map((c) => ({
          ...c,
          includedInDashboard: c.id === convId,
        })),
      };
    });
    setSaved(false);
    setSelectieGewijzigd(true);
  }

  // ── Save / Reset ──

  // De maandanalyse gebruikt sinds migratie 082 uitsluitend client_targets voor cpa/roas (zie de
  // kop van lib/analysis/o2-targets-cost.ts) -- kpi_targets.cpaTarget/roasTarget blijven daarnaast
  // bestaan voor de andere lezers die nog niet zijn overgezet (admin/kwaliteitspoorten, biweekly,
  // bid-strategy, meta-briefing, budget-allocation, geo-clone, event-pacing). Deze twee velden
  // schrijven daarom voortaan naar BEIDE plekken, in de pas gehouden bij elke opslag. Vaste
  // valid_from: kpi_targets kende geen tijdsdimensie, dus is er één doorlopende rij per metric in
  // plaats van een nieuwe versie per bewerking (zie migratie 082 voor dezelfde keuze).
  const CLIENT_TARGETS_VALID_FROM = "2000-01-01";

  async function syncClientTargets(cpaTarget: number, roasTarget: number) {
    for (const [metric, value] of [["cpa", cpaTarget], ["roas", roasTarget]] as const) {
      if (value > 0) {
        await dbUpsert("client_targets", clientId, {
          channel: "google_ads",
          metric,
          target_value: value,
          valid_from: CLIENT_TARGETS_VALID_FROM,
          valid_to: null,
          note: "client-settings.tsx",
        });
      } else {
        await dbDelete("client_targets", clientId, {
          channel: "google_ads",
          metric,
          valid_from: CLIENT_TARGETS_VALID_FROM,
        });
      }
    }
  }

  async function handleSave() {
    if (!settings) return;
    setOpslaanFout(null);

    // Build KPI targets from the separate state (de groeikaarten via lib/kpi-kaart, dezelfde module
    // die ze bij het openen vult: wat geladen is, komt bij een opslag ongewijzigd terug).
    const conv = groeiDoelUitKaart(kpiConversions);
    const omzet = groeiDoelUitKaart(kpiRevenue);
    const kpiTargets: KpiTargets = {
      conversionsMode: conv.mode,
      conversionsGrowthPct: conv.growthPct,
      conversionsAbsolute: conv.absolute,
      revenueMode: omzet.mode,
      revenueGrowthPct: omzet.growthPct,
      revenueAbsolute: omzet.absolute,
      roasTarget: kpiRoas.enabled ? kpiRoas.value : 0,
      cpaTarget: kpiCpa.enabled ? kpiCpa.value : 0,
      conversionOverrides: Object.keys(convOverrides).length > 0 ? convOverrides : undefined,
    };

    // Eerst de opslag afwachten, dan de cache verversen. De client-data-route leest de
    // conversieacties uit de database; een ophaalronde die vóór de schrijfactie start, leest de
    // oude selectie en de cache houdt die vijf minuten vast.
    const { error } = await saveClientSettings({
      ...settings,
      kpiTargets,
      sector: sector || null,
      aovSegment: aovSegment || null,
      bedrijfsmodel: bedrijfsmodel || null,
      // Bij het opslaan nog een keer normaliseren. De onBlur op het vrije veld doet het al, maar
      // wie typt en meteen op opslaan klikt, verlaat dat veld nooit -- en dan zou "Tandarts " als
      // eigen segment landen naast "tandarts".
      niche: normaliseerNiche(niche) || null,
      conversionLagDays,
      activeCountries: activeCountries.length > 0 ? activeCountries : null,
      merchantAccountId: merchantAccountId.trim() || null,
      merchantFeedLabel: merchantFeedLabel.trim() || null,
      merchantContentLanguage: merchantContentLanguage.trim() || null,
      merchantChannel: merchantChannel.trim() || null,
    });
    // Eerst de fout: een mislukte opslag mag geen doelen naar client_targets schrijven, anders
    // stond daar het nieuwe CPA-doel terwijl het paneel "niet opgeslagen" zei. En ook niet verversen:
    // invalidateClientCache zet de data op null, het dashboard unmount de provider en dit paneel
    // mee, en de melding stond één frame op een paneel dat meteen verdween; na het ophalen kwam het
    // terug zonder melding. Nu blijven melding en invoer staan.
    if (error) {
      setOpslaanFout(error);
      return;
    }
    if (selectieGewijzigd) {
      setSelectieWachtOpVerversing(true);
      setSelectieGewijzigd(false);
    }
    invalidateClientCache(clientId);
    // De blended cache ("Alle kanalen") bewaart de data met de KPI-doelen al samengevoegd; zonder
    // het vergeten toonde het Jaaroverzicht daar nog vijf minuten het oude doel. Pas NA het
    // wegschrijven van client_targets: gemounte lezers herladen meteen, en de route leest die tabel.
    void syncClientTargets(kpiTargets.cpaTarget, kpiTargets.roasTarget)
      .catch(() => {})
      .finally(() => vergeetBlendedClientData(clientId));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  function handleReset() {
    if (typeof window !== "undefined") {
      localStorage.removeItem(`rm-dashboard-settings-${clientId}`);
    }
    setSettings(getClientSettings(clientId));
    setKpiConversions({ enabled: false, value: 0, period: "year", inputMode: "absolute", growthPct: 10 });
    setKpiRevenue({ enabled: false, value: 0, period: "year", inputMode: "absolute", growthPct: 10 });
    setKpiRoas({ enabled: false, value: 0, period: "year", inputMode: "absolute", growthPct: 0 });
    setKpiCpa({ enabled: false, value: 0, period: "month", inputMode: "absolute", growthPct: 0 });
    setSector("");
    setAovSegment("");
    setMerchantAccountId("");
    setMerchantFeedLabel("");
    setMerchantContentLanguage("");
    setMerchantChannel("");
    setSaved(false);
  }

  // ── Logo management ──

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !supabase) return;
    setLogoUploading(true);
    try {
      const path = `${clientId}/logo.png`;
      await supabase.storage.from("client-files").upload(path, file, { contentType: file.type, upsert: true });
      const { data } = await supabase.storage.from("client-files").createSignedUrl(path, 3600);
      if (data?.signedUrl) setLogoUrl(data.signedUrl);
    } finally {
      setLogoUploading(false);
    }
  }

  async function handleLogoDelete() {
    if (!supabase) return;
    await supabase.storage.from("client-files").remove([`${clientId}/logo.png`]);
    setLogoUrl(null);
  }

  // ── Filtered conversions ──

  const filteredActions = conversionActions.filter((c) =>
    c.name.toLowerCase().includes(convSearch.toLowerCase())
  );
  const selectedCount = conversionActions.filter((c) => c.includedInDashboard).length;

  return (
    <div className="space-y-6">
      {/* ── Welke kanalen hangen er (koppelen gebeurt op Instellingen > Koppelingen) ── */}
      <KlantKanalenRegel clientId={clientId} kanalenMetData={kanalenMetData} />

      {/* ── KPI Doelstellingen (bovenaan: waar stuurt de klant op) ── */}
      {toon("kpi") && (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-5">
          <BarChart3 className="w-5 h-5 text-brand-blue-ink" />
          <h2 className="text-title font-semibold text-brand-blue-ink">KPI-doelstellingen</h2>
          <Uitleg label="Uitleg bij KPI-doelstellingen">
            Activeer de KPIs waar deze klant op stuurt. Vul alleen in wat relevant is — een KPI
            zonder doel verschijnt ook niet als keuze in de topbar en grafieken van het dashboard.
          </Uitleg>
        </div>

        {/* Twee kolommen die elk op hun eigen hoogte lopen, geen raster met rijen. Een KPI die uit
            staat is één regel; als rastercel naast een ingevulde KPI werd hij eerst opgerekt (137 px
            wit, check-kaarthoogte.mjs) en daarna, op items-start, liet hij een gat van ~140 px onder
            zich (B21, visuele ronde 11 december 2026, #59: Omzet ~80 px naast Conversies ~220 px).
            In kolommen schuift de volgende KPI direct onder de vorige. */}
        <div className="gap-4 md:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid" data-kpi-kolommen="">
          <KpiCard
            label="Conversies"
            icon={<Target className="w-4 h-4" />}
            config={kpiConversions}
            onChange={(c) => { setKpiConversions(c); setSaved(false); }}
            periodOptions
            allowGrowthMode
            format={(v) => v.toLocaleString("nl-NL")}
            placeholder="bijv. 5000"
          />
          <KpiCard
            label="Omzet"
            icon={<DollarSign className="w-4 h-4" />}
            config={kpiRevenue}
            onChange={(c) => { setKpiRevenue(c); setSaved(false); }}
            periodOptions
            allowGrowthMode
            prefix="€"
            format={(v) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", minimumFractionDigits: 0 }).format(v)}
            placeholder="bijv. 150000"
          />
          <KpiCard
            label="ROAS"
            icon={<TrendingUp className="w-4 h-4" />}
            config={kpiRoas}
            onChange={(c) => { setKpiRoas(c); setSaved(false); }}
            suffix="×"
            step={0.1}
            // Nederlandse notatie en het maal-teken, zoals de KPI-kaart op Doelen & voortgang en de
            // beursoverzichten het ook schrijven. Er stond "4.0x" met een punt en een letter x.
            format={(v) => `${new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}×`}
            placeholder="bijv. 5,0"
            description="Minimaal rendement op advertentiebudget"
          />
          <KpiCard
            label="CPA"
            icon={<DollarSign className="w-4 h-4" />}
            config={kpiCpa}
            onChange={(c) => { setKpiCpa(c); setSaved(false); }}
            prefix="€"
            step={0.5}
            format={(v) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v)}
            placeholder="bijv. 18,50"
            description="Maximale kosten per conversie"
          />
        </div>
      </div>
      )}

      {/* ── Conversion Actions ── */}
      {toon("conversies") && (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex min-w-0 items-center gap-2">
            <Target className="w-5 h-5 shrink-0 text-brand-blue-ink" />
            <h2 className="text-title font-semibold text-brand-blue-ink">Conversie-acties (Google)</h2>
            <Uitleg label="Uitleg bij Conversie-acties (Google)">
              Selecteer welke Google Ads-conversie-acties meegenomen worden in het dashboard. Meta en
              LinkedIn hebben hun eigen selectie hieronder — andere platforms, andere conversielijst.
              Een gewijzigde selectie staat in de cijfers na de volgende verversing, elke ochtend.
            </Uitleg>
          </div>
          <span className="text-xs text-muted-foreground">
            {selectedCount} van {conversionActions.length} geselecteerd
          </span>
        </div>

        {selectieWachtOpVerversing && (
          <p className="mb-4 text-meta text-muted-foreground" data-selectie-na-verversing>
            Opgeslagen. De nieuwe selectie staat in de cijfers na de volgende verversing (elke ochtend).
          </p>
        )}

        {/* Bulk actions + search */}
        <div className="flex items-center gap-3 mb-4">
          <div className="flex gap-2">
            <button
              onClick={selectAllConversions}
              className="flex items-center gap-1.5 text-meta font-medium text-brand-blue-ink hover:underline"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              Alles aan
            </button>
            <span className="text-muted-foreground text-meta">·</span>
            <button
              onClick={selectNoneConversions}
              className="flex items-center gap-1.5 text-meta font-medium text-muted-foreground hover:underline"
            >
              <Square className="w-3.5 h-3.5" />
              Alles uit
            </button>
          </div>
          {conversionActions.length > 8 && (
            <div className="flex-1">
              <input
                type="text"
                placeholder="Zoek conversie-actie..."
                value={convSearch}
                onChange={(e) => setConvSearch(e.target.value)}
                className="w-full text-sm border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:border-brand-blue"
              />
            </div>
          )}
        </div>

        {/* Conversion list */}
        <ScrollLijst className="space-y-1.5 max-h-[350px]">
          {filteredActions.map((action) => (
            <div
              key={action.id}
              className={`flex items-center gap-3 px-4 py-2.5 rounded-lg border transition-colors ${
                action.includedInDashboard
                  ? "border-brand-blue/20 bg-blue-50/50"
                  : "border-border bg-gray-50/50 opacity-60"
              }`}
            >
              {/* Toggle */}
              <button onClick={() => toggleConversion(action.id)} className="shrink-0">
                {action.includedInDashboard ? (
                  <CircleDot className="w-5 h-5 text-brand-blue-ink" />
                ) : (
                  <CircleOff className="w-5 h-5 text-gray-400" />
                )}
              </button>

              {/* Name + category */}
              <button onClick={() => toggleConversion(action.id)} className="flex-1 min-w-0 text-left">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-brand-gray truncate">{action.name}</span>
                  <span className={`text-micro font-semibold uppercase px-1.5 py-0.5 rounded ${
                    action.category === "primary" ? "bg-brand-blue/10 text-brand-blue-ink" : "bg-gray-200 text-gray-600"
                  }`}>
                    {action.category}
                  </span>
                </div>
              </button>

              {/* "Only" button */}
              <button
                onClick={() => selectOnlyConversion(action.id)}
                className="text-micro text-muted-foreground hover:text-brand-blue-ink shrink-0 px-2 py-1 rounded hover:bg-brand-blue/5 transition-colors"
                title="Selecteer alleen deze"
              >
                <Filter className="w-3 h-3" />
              </button>
            </div>
          ))}
        </ScrollLijst>
      </div>
      )}

      {/* ── Sector & AOV ── */}
      {toon("sector") && (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-5">
          <Building2 className="w-5 h-5 text-brand-blue-ink" />
          <h2 className="text-title font-semibold text-brand-blue-ink">Sector & Benchmarks</h2>
          <Uitleg label="Uitleg bij Sector en Benchmarks">
            Waar deze klant in valt. Bepaalt waarmee hij vergeleken wordt in de analyses.
          </Uitleg>
        </div>

        {/* ── Bedrijfsmodel en niche ────────────────────────────────────────────
            Twee velden en niet één, omdat het oude `sector`-veld drie dingen op één hoop gooide:
            b2b_saas is een model én een niche, fysiotherapie alleen een niche, en
            ecommerce_laag_ticket een model plus een ticketgrootte die hiernaast al in AOV staat.
            Voor een vergelijking is dat onbruikbaar -- "hoe doen b2b-accounts het" is niet te
            beantwoorden als het antwoord over vier keuzes verspreid zit.

            Model is grofmazig en vult zich snel; niche is fijnmazig en duurt. Dat is met opzet:
            een grof segment dat klopt is meer waard dan een fijn segment dat te dun is. */}
        <div className="mb-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            {/* De i staat NAAST het label en niet erin: een knop in een <label> wordt het gelabelde
                element (een knop is labelable), en dan opent een klik op het label de uitleg. */}
            <div className="mb-1.5 flex items-center gap-1.5">
              <label className="block text-sm font-medium text-brand-gray">Bedrijfsmodel</label>
              <Uitleg label="Uitleg bij Bedrijfsmodel">Weet je het niet zeker? Laat leeg — dat is beter dan gokken.</Uitleg>
            </div>
            <div className="flex gap-2">
              {BEDRIJFSMODELLEN.map((m) => (
                <button
                  key={m.waarde}
                  type="button"
                  onClick={() => { setBedrijfsmodel(bedrijfsmodel === m.waarde ? "" : m.waarde); setSaved(false); }}
                  className={`flex-1 rounded-lg border px-3 py-2 text-body transition-colors ${
                    bedrijfsmodel === m.waarde
                      ? "border-brand-blue bg-brand-blue/10 font-medium text-brand-blue-ink"
                      : "border-border text-muted-foreground hover:border-brand-blue"
                  }`}
                >
                  {m.label}
                  <span className="mt-0.5 block text-micro font-normal text-muted-foreground">{m.uitleg}</span>
                </button>
              ))}
            </div>
            {/* Leeg laten mag. Er is bewust geen "beide": die keuze trekt elke twijfelaar aan en
                levert dan drie dunne segmenten op in plaats van twee dikke. */}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <label htmlFor="niche-keuze" className="block text-sm font-medium text-brand-gray">Niche</label>
              <Uitleg label="Uitleg bij Niche">
                Staat je niche er niet bij? Kies &ldquo;Anders&rdquo; en typ hem. Wat vaker voorkomt,
                nemen we op in de lijst.
              </Uitleg>
            </div>
            <select
              id="niche-keuze"
              value={isBekendeNiche(niche) || !niche ? niche : "__vrij__"}
              onChange={(e) => {
                setNiche(e.target.value === "__vrij__" ? (vrijeNiche || " ") : e.target.value);
                setSaved(false);
              }}
              className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm focus:border-brand-blue focus:outline-none"
            >
              <option value="">— Geen niche —</option>
              {nichesPerGroep().map((g) => (
                <optgroup key={g.groep} label={g.groep}>
                  {g.opties.map((o) => <option key={o.waarde} value={o.waarde}>{o.label}</option>)}
                </optgroup>
              ))}
              <option value="__vrij__">Anders, namelijk…</option>
            </select>
            {/* Het vrije veld is het groeipad van de lijst, niet een ontsnapping eraan: wat er
                drie keer in staat, hoort een vaste keuze te worden. Daarom wordt het genormaliseerd
                opgeslagen -- "Tandarts", "tandarts " en "tand-arts" zijn anders drie segmenten van
                één account, en dan haalt niets ooit een drempel. */}
            {niche !== "" && !isBekendeNiche(niche) && (
              <input
                type="text"
                value={vrijeNiche}
                placeholder="bijv. tandheelkunde"
                onChange={(e) => { setVrijeNiche(e.target.value); setNiche(e.target.value); setSaved(false); }}
                onBlur={(e) => { const n = normaliseerNiche(e.target.value); setNiche(n ?? ""); }}
                className="mt-2 w-full rounded-lg border border-border px-3 py-2 text-sm focus:border-brand-blue focus:outline-none"
              />
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Sector dropdown */}
          <div>
            <label className="block text-sm font-medium text-brand-gray mb-1.5">Sector</label>
            <select
              value={sector}
              onChange={(e) => { setSector(e.target.value); setSaved(false); }}
              className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-card focus:outline-none focus:border-brand-blue"
            >
              <option value="">— Selecteer sector —</option>
              <optgroup label="E-commerce">
                <option value="ecommerce_laag_ticket">E-commerce (laag ticket, AOV &lt; €50)</option>
                <option value="ecommerce_mid_ticket">E-commerce (mid ticket, AOV €50-€250)</option>
                <option value="ecommerce_hoog_ticket">E-commerce (hoog ticket, AOV &gt; €250)</option>
                <option value="ecommerce_fashion">E-commerce fashion</option>
                <option value="ecommerce_electronics">E-commerce elektronica</option>
                <option value="ecommerce_huisdieren">E-commerce huisdieren</option>
              </optgroup>
              <optgroup label="Zorg & Welzijn">
                <option value="fysiotherapie">Fysiotherapie</option>
                <option value="zorg_generiek">Gezondheidszorg</option>
              </optgroup>
              <optgroup label="B2B">
                <option value="b2b_saas">B2B SaaS / Software</option>
                <option value="b2b_leadgen">B2B dienstverlening</option>
              </optgroup>
              <optgroup label="Leadgen">
                <option value="leadgen_generiek">Lokale dienstverlening</option>
                <option value="automotive">Automotive</option>
                <option value="legal">Juridische dienstverlening</option>
                <option value="finance">Finance &amp; Verzekeringen</option>
                <option value="horeca">Horeca</option>
                <option value="retail_local">Lokale retail</option>
              </optgroup>
              <optgroup label="Overig">
                <option value="hybrid">Hybrid</option>
              </optgroup>
            </select>
          </div>

          {/* AOV segment dropdown — alleen bij e-commerce sectoren */}
          {sector.startsWith("ecommerce_") && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5">
                <label className="block text-sm font-medium text-brand-gray">AOV segment</label>
                <Uitleg label="Uitleg bij AOV segment">
                  Bepaalt de ROAS context: lager ticket = hogere ROAS nodig voor winstgevendheid.
                </Uitleg>
              </div>
              <select
                value={aovSegment}
                onChange={(e) => { setAovSegment(e.target.value); setSaved(false); }}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-card focus:outline-none focus:border-brand-blue"
              >
                <option value="">— Selecteer AOV —</option>
                <option value="low_ticket">Laag ticket (AOV &lt; €50)</option>
                <option value="mid_ticket">Mid ticket (AOV €50-€250)</option>
                <option value="high_ticket">Hoog ticket (AOV &gt; €250)</option>
              </select>
            </div>
          )}
        </div>
      </div>
      )}

      {/* ── Conversielag ── */}
      {/* Feedback: staat minder vaak aan te passen dan de kaarten erboven, mag dus lager in
          aandacht -- dichtgeklapt met de huidige waarde zichtbaar in de kop, zodat "3 dagen" nog
          te zien is zonder open te klappen. */}
      {toon("lag") && (
      <CollapsiblePanel
        id="doelen-conversielag"
        title="Conversielag"
        uitleg="Aantal dagen dat conversies vertraagd binnenkomen. Voorkomt valse waarschuwingen in recente periodes."
        icon={<Clock className="w-5 h-5 text-amber-500" />}
        meta={<span className="text-meta text-muted-foreground">{conversionLagDays} dagen</span>}
        defaultOpen={false}
      >
        <div className="p-6 pt-5">
          <div className="flex items-center gap-3">
            <Input
              type="number"
              min={0}
              max={30}
              value={conversionLagDays}
              onChange={(e) => { setConversionLagDays(Math.max(0, Math.min(30, parseInt(e.target.value) || 0))); setSaved(false); }}
              className="w-24 text-sm"
            />
            <span className="text-body text-muted-foreground">dagen (standaard: 3)</span>
          </div>
        </div>
      </CollapsiblePanel>
      )}

      {/* ── Conversion Overrides ── */}
      {toon("overrides") && (
      <CollapsiblePanel
        id="doelen-handmatige-conversies"
        title="Handmatige conversiecijfers"
        uitleg={<>
          Voor maanden waarin de tracking stuk was. De prognose rekent dan met het getal dat je hier
          invult in plaats van met de gemeten nul — een nul door kapotte meting is geen nul in de markt,
          en zonder deze correctie trekt hij de hele jaarlijn omlaag.
        </>}
        icon={<AlertTriangle className="w-5 h-5 text-brand-orange-ink" />}
        meta={Object.keys(convOverrides).length > 0
          ? <span className="text-meta text-brand-orange-ink font-medium">{Object.keys(convOverrides).length} override(s) actief</span>
          : undefined}
        defaultOpen={false}
      >
        <div className="p-6 pt-5">

        {/* ── ACHT VELDEN ONDER ELKAAR IS ACHT KEER NEGENHONDERD PIXELS NIETS ────
            Dit was één rij per maand: een label van 64 pixels, een veld van 128, en dan de rest
            van de kaart leeg -- nagemeten ruwweg 900 pixels per regel, acht regels lang. Op een
            scherm dat verder van de ene naar de andere kant is ingedeeld valt dat op als een
            half afgemaakt formulier.

            Een raster van vier maakt er twee regels van, en dat is bovendien hoe je ernaar kijkt:
            je zoekt de maand waarin de meting stuk was, niet de eerstvolgende regel. Op smal valt
            hij terug op twee en dan op één. */}
        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {(() => {
            // De Amsterdamse kalender, niet de browserklok: ten westen van UTC was het op de 1e
            // nog de vorige maand.
            const currentYear = Number(today().slice(0, 4));
            const currentMonth = Number(today().slice(5, 7)) - 1; // 0-based
            const months = ["Jan", "Feb", "Mrt", "Apr", "Mei", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dec"];
            // Show only realized months (up to current month)
            return Array.from({ length: currentMonth + 1 }, (_, i) => {
              const key = `${currentYear}-${String(i + 1).padStart(2, "0")}`;
              const hasOverride = convOverrides[key] !== undefined && convOverrides[key] > 0;
              return (
                <div key={key} className="min-w-0">
                  <label htmlFor={`conv-override-${key}`} className="mb-1 block text-meta font-medium text-brand-gray">
                    {months[i]} {currentYear}
                  </label>
                  <Input
                    id={`conv-override-${key}`}
                    type="number"
                    placeholder="—"
                    value={hasOverride ? convOverrides[key] : ""}
                    onChange={(e) => {
                      const val = parseInt(e.target.value);
                      setConvOverrides((prev) => {
                        const next = { ...prev };
                        if (isNaN(val) || val <= 0) {
                          delete next[key];
                        } else {
                          next[key] = val;
                        }
                        return next;
                      });
                      setSaved(false);
                    }}
                    className="w-full text-body"
                  />
                  {hasOverride && (
                    <span className="mt-1 block text-micro font-medium text-brand-orange-ink">Override actief</span>
                  )}
                </div>
              );
            });
          })()}
        </div>
        {Object.keys(convOverrides).length > 0 && (
          <p className="text-meta text-muted-foreground mt-3">
            {Object.keys(convOverrides).length} override(s) actief. De forecast gebruikt deze waarden i.p.v. de echte tracking data.
          </p>
        )}
        </div>
      </CollapsiblePanel>
      )}

      {/* ── Landen configuratie ── */}
      {toon("landen") && (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Globe className="w-5 h-5 text-brand-orange-ink" />
          <h2 className="text-title font-semibold text-brand-orange-ink">Actieve landen</h2>
          <Uitleg label="Uitleg bij Actieve landen">
            Selecteer de landen waarin dit account actief adverteert. Wordt gebruikt voor land-filtering en multi-country rapportages.
          </Uitleg>
        </div>

        {/* Detected countries */}
        {detectedCountries.length > 0 && activeCountries.length === 0 && (
          <div className="mb-4">
            <p className="text-meta text-muted-foreground mb-2">Gedetecteerd op basis van campagnenamen:</p>
            <div className="flex flex-wrap gap-1.5">
              {detectedCountries.map((code) => (
                <button
                  key={code}
                  onClick={() => { setActiveCountries([...activeCountries, code]); setSaved(false); }}
                  className="px-2.5 py-1 text-xs rounded-md border border-dashed border-brand-orange/40 text-brand-orange-ink hover:bg-orange-50 transition-colors"
                >
                  + {countryLabel(code)}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Active countries */}
        <div className="flex flex-wrap gap-2 mb-3">
          {activeCountries.map((code) => (
            <span key={code} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-brand-orange/10 text-brand-orange-ink border border-brand-orange/20">
              {countryLabel(code)}
              <button onClick={() => { setActiveCountries(activeCountries.filter((c) => c !== code)); setSaved(false); }} className="hover:text-red-500">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>

        {/* Add country dropdown */}
        <select
          value=""
          onChange={(e) => {
            if (e.target.value && !activeCountries.includes(e.target.value)) {
              setActiveCountries([...activeCountries, e.target.value]);
              setSaved(false);
            }
          }}
          className="text-sm border border-border rounded-lg px-3 py-1.5 text-muted-foreground"
        >
          <option value="">Land toevoegen...</option>
          {Object.entries(COUNTRY_MAP)
            .filter(([code]) => !activeCountries.includes(code))
            .sort((a, b) => a[1].localeCompare(b[1]))
            .map(([code, name]) => (
              <option key={code} value={code}>{name}</option>
            ))
          }
        </select>
      </div>
      )}

      {/* ── Merchant Center ── */}
      {toon("merchant") && (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-5">
          <Globe className="w-5 h-5 text-brand-blue-ink" />
          <h2 className="text-title font-semibold text-brand-blue-ink">Merchant Center</h2>
          <Uitleg label="Uitleg bij Merchant Center">
            Koppel hier de Merchant productbron voor deze klant. Deze instellingen worden gebruikt voor product-relevantie, Merchant snapshots en veiligere SOP-beslissingen.
          </Uitleg>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <div className="mb-1.5 flex items-center gap-1.5">
              <label className="block text-sm font-medium text-brand-gray">Merchant account ID</label>
              <Uitleg label="Uitleg bij Merchant account ID">
                Vereist voor Merchant API snapshots. Dit is het Merchant Center account waarvan processed products gelezen worden.
              </Uitleg>
            </div>
            <Input
              value={merchantAccountId}
              onChange={(e) => { setMerchantAccountId(e.target.value); setSaved(false); }}
              placeholder="bijv. 123456789"
              className="text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-brand-gray mb-1.5">Feed label</label>
            <Input
              value={merchantFeedLabel}
              onChange={(e) => { setMerchantFeedLabel(e.target.value); setSaved(false); }}
              placeholder="bijv. NL"
              className="text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-brand-gray mb-1.5">Content language</label>
            <Input
              value={merchantContentLanguage}
              onChange={(e) => { setMerchantContentLanguage(e.target.value); setSaved(false); }}
              placeholder="bijv. nl"
              className="text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-brand-gray mb-1.5">Kanaal</label>
            <select
              value={merchantChannel}
              onChange={(e) => { setMerchantChannel(e.target.value); setSaved(false); }}
              className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-card focus:outline-none focus:border-brand-blue"
            >
              <option value="">— Niet filteren —</option>
              <option value="online">online</option>
              <option value="local">local</option>
            </select>
          </div>
        </div>
      </div>
      )}

      {/* ── Client Logo ── */}
      {toon("logo") && (
      <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <ImageIcon className="w-5 h-5 text-brand-blue-ink" />
          <h2 className="text-title font-semibold text-brand-blue-ink">Client Logo</h2>
          <Uitleg label="Uitleg bij Client Logo">
            Upload het logo van de klant. Dit wordt gebruikt op de cover van maandrapportages.
          </Uitleg>
        </div>
        <div className="flex items-center gap-4">
          {logoUrl ? (
            <div className="flex items-center gap-4">
              <img src={logoUrl} alt="Client logo" className="h-12 max-w-[200px] object-contain rounded border border-border p-1" />
              <button
                onClick={handleLogoDelete}
                className="flex items-center gap-1.5 text-xs text-red-500 hover:text-red-700 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Verwijderen
              </button>
            </div>
          ) : (
            <label className="flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 border-dashed border-border hover:border-brand-blue/40 cursor-pointer transition-colors">
              {logoUploading ? (
                <span className="text-body text-muted-foreground">Uploaden...</span>
              ) : (
                <>
                  <Upload className="w-4 h-4 text-muted-foreground" />
                  <span className="text-body text-muted-foreground">Logo uploaden (PNG, JPG)</span>
                </>
              )}
              <input type="file" accept="image/png,image/jpeg,image/svg+xml" onChange={handleLogoUpload} className="hidden" />
            </label>
          )}
        </div>
      </div>
      )}

      {/* Save / Reset. flex-wrap: op een telefoon passen de twee knoppen niet naast elkaar. */}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={handleSave} size="lg" className="min-h-11 px-4 sm:min-h-9">
          {saved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saved ? "Opgeslagen!" : "Instellingen opslaan"}
        </Button>
        <Button variant="outline" onClick={handleReset} size="lg" className="min-h-11 px-4 sm:min-h-9">
          <RotateCcw className="w-4 h-4" />
          Terug naar standaard
        </Button>
        {opslaanFout && (
          <span className="text-meta text-amber-700">Niet opgeslagen in de database: {opslaanFout}</span>
        )}
      </div>
    </div>
  );
}

// ── KPI Card component ──

function KpiCard({
  label,
  icon,
  config,
  onChange,
  periodOptions,
  allowGrowthMode,
  prefix,
  suffix,
  step = 1,
  format,
  placeholder,
  description,
}: {
  label: string;
  icon: React.ReactNode;
  config: KpiConfig;
  onChange: (config: KpiConfig) => void;
  periodOptions?: boolean;
  allowGrowthMode?: boolean;
  prefix?: string;
  suffix?: string;
  step?: number;
  format: (v: number) => string;
  placeholder?: string;
  description?: string;
}) {
  return (
    <div className={`rounded-xl border p-4 transition-colors ${
      config.enabled
        ? "border-brand-blue/20 bg-brand-blue/5"
        : "border-border bg-gray-50/30"
    }`}>
      {/* Header with toggle */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <div className={config.enabled ? "text-brand-blue-ink" : "text-gray-400"}>
            {icon}
          </div>
          <span className={`text-sm font-semibold ${config.enabled ? "text-brand-blue-ink" : "text-gray-400"}`}>
            {label}
          </span>
        </div>
        <button
          onClick={() => onChange({ ...config, enabled: !config.enabled })}
          className={`w-10 h-5 rounded-full transition-colors relative ${
            config.enabled ? "bg-brand-blue" : "bg-gray-300"
          }`}
        >
          <div className={`w-4 h-4 bg-card rounded-full absolute top-0.5 transition-transform ${
            config.enabled ? "translate-x-5" : "translate-x-0.5"
          }`} />
        </button>
      </div>

      {config.enabled && (
        <div className="space-y-3">
          {/* Input mode: absolute vs growth (only for conv/revenue) */}
          {allowGrowthMode && (
            <div className="flex gap-1 bg-card rounded-lg p-0.5 border border-border">
              <button
                onClick={() => onChange({ ...config, inputMode: "absolute" })}
                className={`flex-1 text-meta font-medium py-1.5 rounded-md transition-colors ${
                  config.inputMode === "absolute"
                    ? "bg-brand-blue text-white"
                    : "text-muted-foreground hover:text-brand-gray"
                }`}
              >
                Vast doel
              </button>
              <button
                onClick={() => onChange({ ...config, inputMode: "growth" })}
                className={`flex-1 text-meta font-medium py-1.5 rounded-md transition-colors ${
                  config.inputMode === "growth"
                    ? "bg-brand-blue text-white"
                    : "text-muted-foreground hover:text-brand-gray"
                }`}
              >
                % Groei t.o.v. vorig jaar
              </button>
            </div>
          )}

          {/* Growth mode */}
          {config.inputMode === "growth" ? (
            <div>
              <div className="flex items-center gap-2">
                {/* min -99: een groei van -100% of lager geeft geen doel (lib/kpi-kaart.ts). Alleen een
                    hint voor de browser; groeiIngevoerd en groeiDoelUitKaart zijn de echte grens. */}
                <Input
                  type="number"
                  step={1}
                  min={-99}
                  value={config.growthPct || ""}
                  onChange={(e) => onChange({ ...config, growthPct: parseFloat(e.target.value) || 0 })}
                  placeholder="bijv. 10"
                  className="w-24"
                />
                <span className="text-body text-muted-foreground">% groei</span>
              </div>
              {/* Met teken, ook bij krimp: hier stond vast "+" en alleen bij een groei > 0. */}
              {groeiRegel(config.growthPct) && (
                <p className="text-xs text-muted-foreground mt-2">
                  {groeiRegel(config.growthPct)}
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Period selector (only for conv/revenue in absolute mode) */}
              {periodOptions && (
                <div className="flex gap-1 bg-card rounded-lg p-0.5 border border-border">
                  <button
                    onClick={() => onChange({ ...config, period: "year" })}
                    className={`flex-1 text-meta font-medium py-1.5 rounded-md transition-colors ${
                      config.period === "year"
                        ? "bg-brand-blue text-white"
                        : "text-muted-foreground hover:text-brand-gray"
                    }`}
                  >
                    Per jaar
                  </button>
                  <button
                    onClick={() => onChange({ ...config, period: "month" })}
                    className={`flex-1 text-meta font-medium py-1.5 rounded-md transition-colors ${
                      config.period === "month"
                        ? "bg-brand-blue text-white"
                        : "text-muted-foreground hover:text-brand-gray"
                    }`}
                  >
                    Per maand
                  </button>
                </div>
              )}

              {/* Value input */}
              <div className="flex items-center gap-2">
                {prefix && <span className="text-body text-muted-foreground">{prefix}</span>}
                <Input
                  type="number"
                  step={step}
                  min={0}
                  value={config.value || ""}
                  onChange={(e) => onChange({ ...config, value: parseFloat(e.target.value) || 0 })}
                  placeholder={placeholder}
                  className="flex-1"
                />
                {suffix && <span className="text-body text-muted-foreground">{suffix}</span>}
              </div>

              {/* Summary */}
              {config.value > 0 && (
                <p className="text-xs text-muted-foreground">
                  {periodOptions && config.period === "month"
                    ? `${format(config.value)}/maand = ${format(config.value * 12)}/jaar`
                    : periodOptions && config.period === "year"
                      ? `${format(config.value)}/jaar = ${format(Math.round(config.value / 12))}/maand`
                      : `Doel: ${format(config.value)}`
                  }
                </p>
              )}
            </>
          )}

          {description && (
            <p className="text-meta text-muted-foreground">{description}</p>
          )}
        </div>
      )}

      {!config.enabled && (
        <p className="text-xs text-muted-foreground">
          Niet actief — klik de toggle om een doel in te stellen
        </p>
      )}
    </div>
  );
}
