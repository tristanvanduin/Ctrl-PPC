export interface StepDataAvailability {
  step: number;
  dimensions: {
    name: string;
    available: boolean;
    rowCount: number;
    note?: string;
  }[];
  promptNote: string;
}

interface AvailabilityInput {
  audienceData: unknown[];
  deviceData: unknown[];
  checkoutData: unknown[];
  creativeData: unknown[];
  keywordData: unknown[];
  productData: unknown[];
  countryData: unknown[];
  networkData: unknown[];
  scheduleData: unknown[];
  /** Live testrun 17 augustus 2026 (masterplan 17.14): stap 7 kende alleen "Keyword data"
   *  (ads_keyword_performance_monthly) en "Product data", niet deze derde, aparte bron
   *  (ads_search_terms_wasteful). Bij een klant met wél zoektermdata maar geen keyword-/
   *  productdata gaf dat `allUnavailable: true` voor de hele stap -- en dus werd een
   *  zoekterm-bevinding die WEL op echte, beschikbare data rustte alsnog als inconsistent
   *  afgekeurd, puur omdat de validator deze bron niet kende. */
  searchTermData: unknown[];
  /** De plaatsingen (ads_video_placements, maandanalyse stap 12). Weggelaten: de stap kent geen plaatsingen (oud gedrag).
   *  Review 16 december 2026: zonder deze dimensie stonden checkout, schedule en network bij een klant met alleen
   *  plaatsingen alle drie op niet beschikbaar, en gooide reconcileStep12Output de hele plaatsingenanalyse weg. */
  placementData?: unknown[];
  /** De RSA-assets (google_ads_rsa_assets, maandanalyse stap 8). Weggelaten: oud gedrag. Stap 8 draait ook met alleen
   *  assets; zonder deze dimensie stond de hele stap dan op niet beschikbaar. */
  rsaAssetData?: unknown[];
  /**
   * Jury maandrun 19 december 2026, punt 8 (lib/analysis/maand-v3/data-die-er-is.ts): de bronnen die er naast de oude zijn.
   * Weggelaten: oud gedrag. Assetgroepen en PMax-assets (stap 8), de doelgroeplijsten (stap 9: het aanbod, geen cijfers per
   * doelgroep) en de PMax-zoektermen (stap 7). Met een van deze bronnen heet de oude dimensie naar wat hij is ("cijfers per
   * doelgroep", "advertentiecijfers (Search)", "verspillende Search-termen"), zodat de prompt niet "Audience data niet
   * beschikbaar" zegt over een account met tientallen lijsten.
   */
  assetgroepData?: unknown[];
  pmaxAssetData?: unknown[];
  doelgroeplijstData?: unknown[];
  pmaxZoektermData?: unknown[];
}

function dimension(name: string, rows: unknown[], note?: string) {
  return {
    name,
    available: rows.length > 0,
    rowCount: rows.length,
    note,
  };
}

const heeft = (rijen: unknown[] | undefined): boolean => !!rijen && rijen.length > 0;

function renderPromptNote(step: number, dimensions: StepDataAvailability["dimensions"]): string {
  const missing = dimensions.filter((item) => !item.available);
  if (missing.length === 0) {
    return `Alle verwachte data voor stap ${step} is beschikbaar.`;
  }
  return `Let op: ${missing.map((item) => `${item.name} niet beschikbaar`).join(", ")}. Sla ontbrekende werkwijzen compact over zonder te hallucineren.`;
}

/** De kolommen van engagementdata in apparaatrijen (GA4-achtige bronnen; de Google Ads-sync levert ze niet). */
const ENGAGEMENT_KOLOMMEN = ["bounce_rate", "engagement_rate", "avg_session_duration"] as const;

export function checkStepDataAvailability(opts: AvailabilityInput): StepDataAvailability[] {
  const byStep: Array<{ step: number; dimensions: StepDataAvailability["dimensions"] }> = [
    { step: 1, dimensions: [] },
    { step: 2, dimensions: [] },
    { step: 3, dimensions: [] },
    { step: 4, dimensions: [] },
    { step: 5, dimensions: [dimension("Keyword data", opts.keywordData)] },
    { step: 6, dimensions: [dimension("Product data", opts.productData)] },
    {
      step: 7,
      dimensions: [
        dimension("Keyword data", opts.keywordData), dimension("Product data", opts.productData),
        dimension(opts.pmaxZoektermData && opts.pmaxZoektermData.length > 0 ? "Verspillende Search-termen" : "Search term waste data", opts.searchTermData),
        ...(opts.pmaxZoektermData && opts.pmaxZoektermData.length > 0 ? [dimension("PMax-zoektermen", opts.pmaxZoektermData)] : []),
      ],
    },
    {
      step: 8,
      dimensions: [
        dimension(heeft(opts.assetgroepData) || heeft(opts.pmaxAssetData) ? "Advertentiecijfers (Search)" : "Creative data", opts.creativeData),
        ...(opts.rsaAssetData ? [dimension("RSA asset data", opts.rsaAssetData)] : []),
        ...(heeft(opts.assetgroepData) ? [dimension("PMax-assetgroepen", opts.assetgroepData!)] : []),
        ...(heeft(opts.pmaxAssetData) ? [dimension("PMax-assets", opts.pmaxAssetData!)] : []),
      ],
    },
    // Live testrun 18 augustus 2026: stap 9 heet "Doelgroep- & Geosegmenten" sinds de fase4-
    // samenvoeging van oud-stap-9 (Audience) en oud-stap-11 (Geo) in één call
    // (lib/prompts/monthly-v2.ts, "F4 fase4"), maar deze lijst kende alleen de audience-bron. Bij
    // elke van de 4 echte klanten in die test ontbrak audience-data (heel gewoon) maar was
    // geo-data er wel -- `allUnavailable` viel dan alsnog op true uit voor de HELE stap, en de
    // validator keurde daardoor de wel-echte, wel-deterministische geo-findings (GB/NL/DE/BE) af
    // als "data niet beschikbaar terwijl evidence deterministic is". 100% reproductie, blokkeerde
    // elke maandanalyse. Zelfde bugklasse als de stap-7-fix van 17 augustus (masterplan 17.14).
    {
      step: 9,
      dimensions: [
        dimension(heeft(opts.doelgroeplijstData) ? "Cijfers per doelgroep" : "Audience data", opts.audienceData),
        ...(heeft(opts.doelgroeplijstData) ? [dimension("Doelgroeplijsten (aanbod)", opts.doelgroeplijstData!)] : []),
        dimension("Geo data", opts.countryData),
      ],
    },
    {
      step: 10,
      dimensions: [
        dimension("Device data", opts.deviceData),
        // Jury maandrun 17 december 2026, verbeterpunt 8: engagement (bounce rate, sessieduur) hoort niet bij elke bron.
        // Alleen als de apparaatrijen die kolommen KENNEN is het een dimensie; anders zou de prompt "Engagement KPI data
        // niet beschikbaar" melden over iets wat de Google Ads-data nooit levert.
        ...(opts.deviceData.some((row) => ENGAGEMENT_KOLOMMEN.some((k) => k in (row as Record<string, unknown>)))
          ? [dimension("Engagement KPI data", opts.deviceData.filter((row) => {
            const record = row as Record<string, unknown>;
            return record.bounce_rate != null || record.engagement_rate != null || record.avg_session_duration != null;
          }))]
          : []),
      ],
    },
    { step: 11, dimensions: [dimension("Geo data", opts.countryData)] },
    {
      step: 12,
      dimensions: [
        // Idem voor checkout: alleen een dimensie als er checkout-data is; een account zonder afrekenstappen in de data
        // krijgt geen "Checkout data niet beschikbaar" in de prompt (verbeterpunt 8).
        ...(opts.checkoutData.length > 0 ? [dimension("Checkout data", opts.checkoutData)] : []),
        dimension("Schedule data", opts.scheduleData),
        dimension("Network data", opts.networkData),
        ...(opts.placementData ? [dimension("Placement data", opts.placementData)] : []),
      ],
    },
    { step: 13, dimensions: [] },
  ];

  return byStep.map((entry) => ({
    step: entry.step,
    dimensions: entry.dimensions,
    promptNote: renderPromptNote(entry.step, entry.dimensions),
  }));
}
