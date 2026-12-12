"use client";

import { useState, useEffect } from "react";
import { type ClientHistoricalData } from "./types";
import { googleDataUitAntwoord, type GoogleAntwoord } from "./api/adapter";
import { maakZaadbak, type Zaad } from "./overzicht/zaadbak";
import { RUSTIGE_MELDING } from "./google-db/rustige-fout";

export interface ConversionAction {
  id: string;
  name: string;
  category: string;
  status: "ENABLED" | "REMOVED" | "HIDDEN";
  type: string;
  primaryForGoal: boolean;
}

export interface ImpressionShareData {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  cost: number;
  conversions: number;
  searchImpressionShare: number;
  searchBudgetLostIS: number;
  searchRankLostIS: number;
  dailyBudget: number;
  budgetUtilization: number;
}

export interface AccountStructureData {
  campaigns: {
    id: string;
    name: string;
    type: string;
    biddingStrategy: string;
    purpose: string;
    bucketLabel: string | null;
    adGroupCount: number;
    assetGroupCount: number;
    hasFeed: boolean;
    productGroupCount: number;
    cost30d: number;
    conversions30d: number;
    impressions30d: number;
    /** De conversiewaarde over dezelfde 30 dagen; ontbreekt bij een antwoord van vóór 12 december 2026. */
    value30d?: number;
  }[];
  detectedStrategy: string[];
}

export interface WastefulSearchTermData {
  searchTerm: string;
  campaignName: string;
  adGroupName: string;
  clicks: number;
  cost: number;
}

export interface AdGroupBleederData {
  campaignName: string;
  adGroupName: string;
  cost: number;
  conversions: number;
  clicks: number;
  impressions: number;
}

export interface ProductBleederData {
  campaignName: string;
  productTitle: string;
  productId: string;
  cost: number;
  conversions: number;
  conversionsValue: number;
  clicks: number;
  impressions: number;
}

export interface ChangeHistoryData {
  changeDateTime: string;
  resourceType: string;
  campaignName: string;
  changeType: string;
  userEmail: string;
}

export interface CountryMonthlyRow {
  countryCode: string;
  month: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  ctr: number;
  avgCpc: number;
  costPerConversion: number;
  conversionRate: number;
  roas: number;
  campaignCount: number;
  spendShare: number;
}

export interface ClientDataState {
  data: ClientHistoricalData | null;
  loading: boolean;
  error: string | null;
  /** Alleen voor een platformbeheerder (de route zet hem alleen dan): één korte technische regel bij de fout. */
  technisch?: string;
  source: "api" | "mock";
  googleAdsCustomerId?: string;
  campaigns?: ApiCampaignRow[];
  campaignsHistorical?: ApiCampaignRow[];
  impressionShare?: ImpressionShareData[];
  conversionActions?: ConversionAction[];
  accountStructure?: AccountStructureData;
  wastefulSearchTerms?: WastefulSearchTermData[];
  adGroupBleeders?: AdGroupBleederData[];
  productBleeders?: ProductBleederData[];
  changeHistory?: ChangeHistoryData[];
  /** Campaign name → dominant country code (from geo data) */
  campaignCountryMap?: Record<string, string>;
  /** Campaign name → all countries with spend share (e.g., { "NL": 0.8, "BE": 0.2 }) */
  campaignCountryShares?: Record<string, Record<string, number>>;
  /** Detected countries sorted by spend */
  detectedCountries?: string[];
  /** Pre-aggregated country-level monthly data from Supabase */
  countryMonthlyData?: CountryMonthlyRow[];
}

interface ApiCampaignRow {
  campaignId: string;
  campaignName: string;
  campaignStatus: string;
  month: string;
  conversions: number;
  revenue: number;
  adSpend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  avgCpc: number;
  conversionRate: number;
}

// Simple in-memory cache to avoid re-fetching on tab switches
const cache = new Map<string, { data: ClientDataState; timestamp: number }>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// De Google-reeks uit het antwoord van de route staat in lib/api/adapter.ts (googleDataUitAntwoord):
// zonder "use client", zodat ook een serverroute (de kaart in de demo, lib/demo/geo-demo-periode.ts)
// precies dezelfde reeks bouwt als deze hook.
export { googleDataUitAntwoord, type GoogleAntwoord };

// Het antwoord dat de server met de pagina meestuurde (lib/overzicht/zaad-server.ts), op dezelfde
// manier als de blended route (lib/use-blended-client-data.ts): de eerste ophaalronde van een klant
// gebruikt dat in plaats van de route op te vragen, en alles erna is dezelfde code. Zonder dit las
// de server de Google-data voor de kerncijfers in de HTML, en vroeg de browser hem daarna nog eens.
// De server zaait alleen een geslaagd antwoord; een fout vraagt de browser zelf, met de eigen
// foutmelding van de route.
const zaadbak = maakZaadbak<GoogleAntwoord>();

/**
 * Leg het Google-antwoord van de server klaar voor de eerste ophaalronde van deze klant. Aan te
 * roepen tijdens het renderen van de klantpagina, vóór het effect van de hook; doet niets op de
 * server, niets met een belofte die de bak al kende, en niets als er al een vers antwoord in de
 * cache staat.
 */
export function zaaiClientData(clientId: string, belofte: Promise<Zaad<GoogleAntwoord> | null> | null | undefined): void {
  // Onthouden welke belofte deze browser voor de klant zag, ook als de cache vers is: een
  // verversing laat juist die vervallen (zaadVervallen). Alleen in de browser: op de server leeft
  // deze module over verzoeken van verschillende gebruikers heen (zie zaadbak.ts).
  if (typeof window !== "undefined" && belofte && !vervallenZaad.has(belofte)) zaadVanKlant.set(clientId, belofte);
  const cached = cache.get(clientId);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) return;
  zaadbak.zaai(clientId, belofte);
}

// De laatste belofte van de server per klant (zaaiClientData), en welke beloften een verversing
// heeft laten vervallen. Een WeakSet: een belofte die niemand meer vasthoudt, hoeft niet bewaard.
const zaadVanKlant = new Map<string, object>();
const vervallenZaad = new WeakSet<object>();

/**
 * Is deze belofte van de server sinds de browser hem zag door een verversing vervallen? Dan zijn
 * zijn cijfers aantoonbaar van vóór de wijziging (een andere conversieselectie), en hoort de band
 * ze niet meer als "nu" te tonen (client-dashboard.tsx, bandZaad). Zonder dit hing dat af van de
 * vraag of de band vóór de verversing één keer zelf klaar was geweest; viel de verversing eerder,
 * dan stonden tijdens het verversen de cijfers van de paginalaad er weer (lib/__zaad_verversen_test.ts).
 */
export function zaadVervallen(belofte: object | null | undefined): boolean {
  return !!belofte && vervallenZaad.has(belofte);
}

/** Invalidate cache for a specific client — triggers refetch */
export function invalidateClientCache(clientId: string): void {
  cache.delete(clientId);
  // Ook het zaad van de server: dat is van vóór de wijziging. Voor de hook (de bak) én voor de
  // kerncijfers die de band er zolang uit rekent (zaadVervallen).
  zaadbak.vergeet(clientId);
  const gezaaid = zaadVanKlant.get(clientId);
  if (gezaaid) { vervallenZaad.add(gezaaid); zaadVanKlant.delete(clientId); }
  window.dispatchEvent(new CustomEvent("client-data-refresh", { detail: { clientId } }));
}

/**
 * Hook that returns ClientHistoricalData for a given clientId.
 * - If the client is a Google Ads client, reads its numbers via /api/google-ads/client-data?client_id= (from the database).
 * - Otherwise, returns mock data.
 * - Listens for "client-data-refresh" events to refetch after settings changes.
 */
export function useClientData(clientId: string): ClientDataState {
  const [state, setState] = useState<ClientDataState>(() => {
    // Check cache first
    const cached = cache.get(clientId);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      return cached.data;
    }

    // All clients use real API data — start loading
    return { data: null, loading: true, error: null, source: "api" };
  });

  // Refetch counter — incremented when settings change to force refetch
  const [refetchCount, setRefetchCount] = useState(0);

  // Listen for refresh events (triggered after saving settings)
  useEffect(() => {
    function onRefresh(e: Event) {
      const detail = (e as CustomEvent).detail;
      if (detail?.clientId === clientId) {
        setRefetchCount((c) => c + 1);
      }
    }
    window.addEventListener("client-data-refresh", onRefresh);
    return () => window.removeEventListener("client-data-refresh", onRefresh);
  }, [clientId]);

  useEffect(() => {
    // All clients fetch from the API
    if (!clientId) return;

    // Check cache (skip if this is a forced refresh)
    if (refetchCount === 0) {
      const cached = cache.get(clientId);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
        setState(cached.data);
        return;
      }
    }

    // Het klantnummer komt uit het antwoord (accounts.external_id van DEZE klant), nooit uit het klant-id: sinds de
    // gedeelde accounts (docs/gedeelde-accounts.md) heet een nieuwe klant gads-<nummer>-<sleutel>.
    setState({ data: null, loading: true, error: null, source: "api" });

    // Welke conversieacties meetellen bepaalt de route zelf, uit client_settings. Hier werd eerst
    // een localStorage-kopie meegestuurd, en die is pas gevuld nadat het dashboard één keer geladen
    // is: een eerste bezoek zag andere Google-cijfers dan een tweede. De cache blijft op clientId;
    // na een wijziging in de instellingen ververst invalidateClientCache hem. Dat moet dan wel ná
    // het opslaan in de database gebeuren: de route leest de selectie daar, niet uit de browser.
    // Stuurde de server het antwoord al mee, dan dat; anders (of als het zaad niets bruikbaars
    // draagt) de route. Een geforceerde ververs (refetchCount) neemt nooit het zaad: dat is oud.
    const vanRoute = (): Promise<GoogleAntwoord> =>
      fetch(`/api/google-ads/client-data?client_id=${encodeURIComponent(clientId)}`).then((res) => res.json());
    const zaad = refetchCount === 0 ? zaadbak.neem(clientId) : null;
    // Ongetypeerd, zoals res.json() het hier altijd gaf: de velden gaan ongezien door naar de staat.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const antwoord: Promise<any> = zaad ? zaad.then((a) => a ?? vanRoute()) : vanRoute();
    antwoord
      .then((apiData) => {
        const googleAdsCustomerId = typeof apiData?.customerId === "string" && apiData.customerId ? apiData.customerId : undefined;
        if (apiData.error) {
          // De route geeft een rustige zin (lib/google-db/rustige-fout.ts), nooit de ruwe Google- of databasetekst;
          // een platformbeheerder krijgt er een korte technische regel bij (`technisch`).
          const result: ClientDataState = {
            data: null, loading: false, error: RUSTIGE_MELDING, source: "api", googleAdsCustomerId,
            ...(typeof apiData.technisch === "string" ? { technisch: apiData.technisch } : {}),
          };
          setState(result);
          return;
        }

        // Convert API data to ClientHistoricalData using the adapter
        const historicalData: ClientHistoricalData = googleDataUitAntwoord(clientId, apiData);

        const result: ClientDataState = {
          data: historicalData,
          loading: false,
          error: null,
          source: "api",
          googleAdsCustomerId,
          campaigns: apiData.campaigns,
          campaignsHistorical: apiData.campaignsHistorical,
          impressionShare: apiData.impressionShare,
          conversionActions: apiData.conversionActions,
          accountStructure: apiData.accountStructure,
          wastefulSearchTerms: apiData.wastefulSearchTerms,
          adGroupBleeders: apiData.adGroupBleeders,
          productBleeders: apiData.productBleeders,
          changeHistory: apiData.changeHistory,
          campaignCountryMap: apiData.campaignCountryMap,
          campaignCountryShares: apiData.campaignCountryShares,
          detectedCountries: apiData.detectedCountries,
          countryMonthlyData: apiData.countryMonthlyData,
        };

        // Cache the result
        cache.set(clientId, { data: result, timestamp: Date.now() });

        setState(result);
      })
      .catch(() => {
        setState({
          data: null,
          loading: false,
          // Een netwerkfout: dezelfde rustige zin, geen technische tekst in beeld.
          error: RUSTIGE_MELDING,
          source: "api",
        });
      });
  }, [clientId, refetchCount]);

  return state;
}
