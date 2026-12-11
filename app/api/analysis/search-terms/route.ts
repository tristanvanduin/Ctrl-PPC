import { NextRequest } from "next/server";
import { leesZoektermInvoerUitDb } from "@/lib/google-db/zoektermen-uit-db";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { leesGoogleDbRijen, accountStructuurUitDb, productLijstUitDb } from "@/lib/google-db/client-data-uit-db";
import { buildSearchTermAnalysisPrompt } from "@/lib/prompts/search-term-prompts";
import { callNiveau, callBeslissen } from "@/lib/analysis/llm-router";
import { googleTekstPoort } from "@/lib/sync/volledigheid-lezen";
import { recordUsage, usageUitRespons, usageUitBeslissing } from "@/lib/analysis/o2-targets-cost";
import {
  getSupabase,
  getOpenRouterKey,
  fetchClientContext,
  fmt,
} from "@/lib/analysis/helpers";
import { type BatchResult, type RunCoverage } from "@/lib/schema/search-term-schema";
import { zoektermBatchBericht, koppelModelOordelen, ZOEKTERM_BATCHGROOTTE, ZOEKTERM_MAX_TOKENS, type VerdictWithData } from "@/lib/analysis/zoekterm-modelpad";
import { leesZoektermBeslisser, beoordeelZoektermBatch, nieuweBeslisBewaking, ZOEKTERMEN_BESLISSER_ENV } from "@/lib/analysis/zoekterm-beslisser";
import { fixMojibake } from "@/lib/analysis/sanitize";
import { applySearchTermGuardrails } from "@/lib/analysis/search-term-guardrails";
import { saveSearchTermVerdictsAsHypotheses } from "@/lib/analysis/search-terms-to-hypotheses";
import {
  applyProductContextDecisioning,
  buildProductContext,
  summarizeProductContext,
} from "@/lib/analysis/product-context";
import { fetchStrategicContext } from "@/lib/analysis/expert-layers";
import { syncMerchantProductSnapshots } from "@/lib/api/merchant-products";
import { logger } from "@/lib/logger";
import { supabaseForClient } from "@/lib/demo/server-supabase";
import { googleToegangAntwoord, googleToegangVoorKlant } from "@/lib/tenancy/credentials";
import { verbruikCredit, controleerSaldo } from "@/lib/analysis/credit-costs";
import { vereisKlantToegangUitBody, weigerDemoAnalyseZonderSessie } from "@/lib/auth/server";

export const maxDuration = 300; // 5 minutes for full analysis with many batches

// De batches draaien op niveau "licht" (callNiveau); het model kiest de registratie. model_used
// in search_term_analysis is het model dat de respons noemt, niet een constante hier.
const BATCH_SIZE = ZOEKTERM_BATCHGROOTTE; // Smaller batches = less token overflow risk with enhanced schema
// De expliciete leesgrens van de GET: gelijk aan de oude, stille PostgREST-cap, maar nu
// benoemd — het echte totaal komt uit count: "exact" en een afkap wordt gemeld.
const GET_MAX_RIJEN = 1000;


// ── GET: Fetch cached analysis results ─────────────────────────────────────

export async function GET(request: NextRequest) {
  // De invoer eerst, dan de omgeving. Andersom kreeg een verzoek zonder client_id een 500
  // ("server stuk") terwijl het antwoord een 400 hoort te zijn ("je verzoek klopt niet"), en
  // kon de demo-check niet werken omdat de route al was afgehaakt.
  const clientId = request.nextUrl.searchParams.get("client_id");
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });

  const supabase = supabaseForClient(clientId);
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  // Find the most recent analysis date for this client
  const { data: latest } = await supabase
    .from("search_term_analysis")
    .select("analysis_date")
    .eq("client_id", clientId)
    .order("analysis_date", { ascending: false })
    .limit(1);

  if (!latest || latest.length === 0) {
    return Response.json({ results: [], analysisDate: null });
  }

  const analysisDate = latest[0].analysis_date;

  // De periode staat al vast: analysis_date is één dag, de meest recente. Wat hier nog te winnen
  // viel waren de kolommen — de mapper hieronder leest er elf, select("*") haalde ook model_used,
  // created_at en id op om ze weg te gooien. Dit antwoord gaat naar de browser, dus dat zijn
  // bytes over de lijn per bezoek.
  //
  // Expliciete limiet plus count: "exact" (sloop-audit 1 sep 2026): zonder limiet kapte de
  // PostgREST-cap stil op 1000 rijen af, terwijl totalResults dat afgekapte aantal als het
  // totaal meldde. Nu draagt totalResults het échte totaal en meldt `afgekapt` eerlijk dat er
  // meer rijen zijn dan het antwoord bevat. De volgorde krijgt een vaste vervolgsleutel (id),
  // anders is de afkap bij gelijke kosten loterij.
  const { data: results, count, error: resultatenFout } = await supabase
    .from("search_term_analysis")
    .select("search_term, campaign_name, ad_group_name, clicks, cost, conversions, conversions_value, relevance_score, verdict, recommended_action, reason", { count: "exact" })
    .eq("client_id", clientId)
    .eq("analysis_date", analysisDate)
    .order("cost", { ascending: false })
    .order("id", { ascending: true })
    .limit(GET_MAX_RIJEN);
  if (resultatenFout) {
    return Response.json({ error: "Databron faalde (search_term_analysis)", detail: resultatenFout.message }, { status: 500 });
  }

  const rijen = results ?? [];
  const totaal = typeof count === "number" ? count : rijen.length;
  return Response.json({
    results: rijen.map((r: Record<string, unknown>) => ({
      searchTerm: r.search_term,
      campaignName: r.campaign_name,
      adGroupName: r.ad_group_name,
      clicks: r.clicks,
      cost: r.cost,
      conversions: r.conversions,
      conversionsValue: r.conversions_value,
      relevanceScore: r.relevance_score,
      verdict: r.verdict,
      recommendedAction: r.recommended_action,
      reason: r.reason,
    })),
    analysisDate,
    totalResults: totaal,
    afgekapt: totaal > rijen.length,
  });
}

// ── POST: Trigger new analysis ─────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY niet geconfigureerd" }, { status: 500 });

  // Alleen client_id. Tot 11 december 2026 stuurde de browser ook customerId (het klantnummer) mee, en de route eiste
  // dat gads-<nummer> gelijk was aan client_id. Met de gedeelde accounts heet een nieuwe klant gads-<nummer>-<sleutel>
  // (docs/gedeelde-accounts.md), en die toets gaf dan een 403. Het nummer werd verder nergens gelezen: de invoer komt
  // uit de database op client_id, en het Google-account uit de koppeling van het bureau van DEZE klant. Een
  // meegestuurd customerId wordt genegeerd.
  let clientId: string;
  try {
    const body = await request.json();
    clientId = body.client_id;
    if (!clientId || typeof clientId !== "string") throw new Error("missing");
  } catch {
    return Response.json({ error: "Verwacht: { client_id }" }, { status: 400 });
  }

  // Het toegangsslot, zelfde patroon als de kern-routes (sloop-audit 1 sep 2026): deze route
  // draait LLM-calls, verbruikt credits en schrijft in search_term_analysis en de wachtrij.
  const geweigerd = await vereisKlantToegangUitBody(request, "analysis:run", clientId);
  if (geweigerd) return geweigerd;
  // Op de demo zonder sessie geen modelaanroep (lib/auth/server.ts).
  const demoSlot = await weigerDemoAnalyseZonderSessie(request, clientId);
  if (demoSlot) return demoSlot;

  // De Google Ads-koppeling van het bureau van DEZE klant (lib/tenancy/credentials.ts), nooit het
  // token of de MCC van het platform. Vóór de creditcontrole: zonder koppeling geen credit en geen
  // modelaanroep.
  const toegang = await googleToegangVoorKlant(supabase, clientId);
  if (!toegang.ok) return googleToegangAntwoord(toegang);
  const credentials = toegang.credentials;

  try {
    const analysisDate = fmt(new Date());

    const creditOordeel = await controleerSaldo(supabase, { clientId, label: "search_terms" });
    if (creditOordeel.blokkeert) {
      return Response.json({ error: creditOordeel.tekst }, { status: 402 });
    }

    // Phase 1: alle invoer uit de database die de nachtsync vult (lib/google-db/zoektermen-uit-db.ts), niet live bij
    // Google: deze run kostte 11-12 operaties van het dagquotum van het hele platform. De zoektermen zijn een
    // maandkorrel (de maanden van de laatste 30 dagen), de "locaties" de landen met kosten per campagne.
    const [invoer, structuurRijen, clientCtx, strategicContext] = await Promise.all([
      leesZoektermInvoerUitDb(supabase, clientId),
      leesGoogleDbRijen(supabase, clientId),
      fetchClientContext(supabase, clientId),
      fetchStrategicContext(supabase, clientId, analysisDate),
    ]);
    const searchTerms = invoer.zoektermen;
    const keywords = invoer.zoekwoorden;
    const locationTargets = invoer.landen;
    const adCopy = invoer.advertenties;
    const accountStructure = accountStructuurUitDb(structuurRijen.rijen);
    const productPerformance = productLijstUitDb(structuurRijen.rijen.producten);
    const merchantSync = await syncMerchantProductSnapshots({
      supabase,
      clientId,
      credentials,
    });

    if (searchTerms.length === 0) {
      return Response.json({ error: "Geen zoektermen met clicks gevonden" }, { status: 404 });
    }

    // Build context block (sent with every batch)
    const campaignList = accountStructure.campaigns
      .map((c: { name: string; type: string }) => `- ${c.name} (${c.type})`)
      .join("\n");

    const productTitles = productPerformance
      .slice(0, 200)
      .map((p) => p.productTitle)
      .filter((t) => t && t !== "(onbekend)" && t !== "(asset group)");
    const productList = productTitles.join(", ");

    // Group keywords by campaign > ad group
    const keywordsByAdGroup = new Map<string, string[]>();
    for (const kw of keywords) {
      const key = `${kw.campaignName} > ${kw.adGroupName}`;
      if (!keywordsByAdGroup.has(key)) keywordsByAdGroup.set(key, []);
      keywordsByAdGroup.get(key)!.push(`[${kw.matchType}] ${kw.keyword}`);
    }
    const keywordsText = Array.from(keywordsByAdGroup.entries())
      .map(([group, kws]) => `${group}:\n  ${kws.join(", ")}`)
      .join("\n");

    // Group location targets by campaign
    const locationsByCampaign = new Map<string, string[]>();
    for (const loc of locationTargets) {
      if (!locationsByCampaign.has(loc.campaignName)) locationsByCampaign.set(loc.campaignName, []);
      locationsByCampaign.get(loc.campaignName)!.push(`${loc.locationName} (${loc.locationType})`);
    }
    const locationsText = Array.from(locationsByCampaign.entries())
      .map(([campaign, locs]) => `${campaign}: ${locs.join(", ")}`)
      .join("\n");

    // Group ad copy by campaign > ad group (deduplicate, keep first per ad group)
    const adCopyByAdGroup = new Map<string, { headlines: string[]; descriptions: string[]; urls: string[] }>();
    for (const ad of adCopy) {
      const key = `${ad.campaignName} > ${ad.adGroupName}`;
      if (!adCopyByAdGroup.has(key)) {
        adCopyByAdGroup.set(key, {
          headlines: ad.headlines,
          descriptions: ad.descriptions,
          urls: ad.finalUrls,
        });
      }
    }
    const adCopyText = Array.from(adCopyByAdGroup.entries())
      .map(([group, data]) => {
        const h = data.headlines.length > 0 ? `Headlines: ${data.headlines.join(" | ")}` : "";
        const d = data.descriptions.length > 0 ? `Descriptions: ${data.descriptions.join(" | ")}` : "";
        const u = data.urls.length > 0 ? `URL: ${data.urls[0]}` : "";
        return `${group}:\n  ${[h, d, u].filter(Boolean).join("\n  ")}`;
      })
      .join("\n");

    const targetedCountries = Array.from(new Set(
      locationTargets
        .map((loc) => String(loc.locationType || "").toUpperCase() === "COUNTRY" ? String(loc.locationName || "") : "")
        .filter(Boolean)
        .flatMap((name) => {
          const upper = name.toUpperCase();
          if (upper.includes("NETHERLAND") || upper.includes("NEDERLAND")) return ["NL"];
          if (upper.includes("BELGI") || upper === "BELGIUM") return ["BE"];
          if (upper.includes("GERMAN") || upper.includes("DUITSLAND")) return ["DE"];
          if (upper.includes("FRANCE") || upper.includes("FRANKRIJK")) return ["FR"];
          return [];
        })
    ));

    const productContext = buildProductContext({
      productTitles,
      productTypes: merchantSync.products.flatMap((product) => [
        product.product_type,
        product.product_type_l1,
        product.product_type_l2,
        product.product_type_l3,
        product.product_type_l4,
        product.product_type_l5,
      ].filter(Boolean) as string[]),
      productBrands: merchantSync.products.map((product) => product.brand).filter(Boolean) as string[],
      customLabels: merchantSync.products.flatMap((product) => [
        product.custom_label_0,
        product.custom_label_1,
        product.custom_label_2,
        product.custom_label_3,
        product.custom_label_4,
      ].filter(Boolean) as string[]),
      customAttributes: merchantSync.products.flatMap((product) =>
        Object.values(product.custom_attributes_jsonb ?? {}).filter((value): value is string => typeof value === "string")
      ),
      merchantProducts: merchantSync.products.map((product) => ({
        offerId: product.offer_id,
        title: product.title,
        brand: product.brand,
        productType: product.product_type,
        customLabels: [
          product.custom_label_0,
          product.custom_label_1,
          product.custom_label_2,
          product.custom_label_3,
          product.custom_label_4,
        ].filter(Boolean) as string[],
        customAttributes: Object.values(product.custom_attributes_jsonb ?? {}).filter((value): value is string => typeof value === "string"),
        link: product.link,
      })),
      keywords: keywords.map((kw) => kw.keyword),
      adCopyPhrases: adCopy.flatMap((ad) => [...ad.headlines, ...ad.descriptions, ...ad.finalUrls]),
      strategicContextText: `${clientCtx.goalsSection}\n${strategicContext}`,
      targetedCountries,
    });

    const contextBlock = `## Bedrijfscontext
${clientCtx.goalsSection}

${summarizeProductContext(productContext)}

## Merchant snapshot status
${merchantSync.message}

## Campagnestructuur
${campaignList || "Geen campagnedata beschikbaar"}

## Landen met kosten per campagne (laatste maanden; niet de ingestelde targeting)
${locationsText || "Geen landdata beschikbaar"}

## Keywords per ad group
${keywordsText || "Geen keyword data beschikbaar"}

## Ad copy & landing pages per ad group
${adCopyText || "Geen ad copy data beschikbaar"}

## Producten/diensten (top 30)
${productList || "Geen productdata beschikbaar"}`;

    const systemPrompt = buildSearchTermAnalysisPrompt();

    // Phase 2: Process in parallel batches (3 concurrent)
    const CONCURRENCY = 3;
    const MAX_RETRIES = 1;

    const batchResults: BatchResult[] = [];
    // Het model dat de batches werkelijk bediende (de respons meldt het), voor model_used. Bij
    // een terugval in een deel van de batches staat hier het laatst geziene.
    let bedienendModel: string | null = null;
    // Per oordeel het model dat het gaf: met het beslismodel kan een run beide wegen bevatten.
    const modelVan = new WeakMap<object, string>();
    const { beslisser, onleesbaar } = leesZoektermBeslisser();
    if (onleesbaar) logger.warn(`[search-terms] ${ZOEKTERMEN_BESLISSER_ENV}="${onleesbaar}" is geen model of beslismodel; het modelpad draait.`);

    async function processBatch(batch: typeof searchTerms, batchNum: number, isRetry: boolean = false): Promise<VerdictWithData[]> {
      // Het bericht en de koppeling staan in lib/analysis/zoekterm-modelpad.ts, zodat de proefbank
      // precies deze aanroep afspeelt.
      const userMessage = zoektermBatchBericht(contextBlock, batch, batchNum);

      try {
        const response = await callNiveau("licht", {
          apiKey: apiKey!,
          systemPrompt,
          userMessage,
          maxTokens: ZOEKTERM_MAX_TOKENS,
          label: `search-terms-batch-${batchNum}`,
        });
        bedienendModel = response.model;

        // W1.1(f): O2-kostenregistratie per batch-call. Elke modelaanroep is een echte kost
        // (ook een retry), dus registreren we hier per call. Synthetische run-sleutel, want
        // een losse analyse heeft geen jobId. Nooit brekend: recordUsage slikt fouten zelf.
        if (supabase) {
          void recordUsage(supabase, {
            runKey: `search-terms-${clientId}-${analysisDate}`,
            clientId,
            channel: "google_ads",
            sopType: "search_terms",
            stepLabel: `Search terms batch ${batchNum}`,
            ...usageUitRespons(response),
          });
        }

        const rawOutput = fixMojibake(response.output);

        // Parse with Zod validation (partial recovery), en koppel elk oordeel aan zijn rij.
        const koppeling = koppelModelOordelen(rawOutput, batch);

        if (!koppeling.success && !isRetry) {
          // Retry once on complete parse failure
          logger.warn(`[search-terms] Batch ${batchNum} parse failed, retrying...`);
          return processBatch(batch, batchNum, true);
        }

        if (koppeling.errors.length > 0) {
          logger.warn(`[search-terms] Batch ${batchNum}: ${koppeling.errors.length} validation errors, ${koppeling.results.length} valid`);
        }

        // Detect missing terms
        if (koppeling.missing.length > 0 && !isRetry) {
          logger.warn(`[search-terms] Batch ${batchNum}: ${koppeling.missing.length} terms missing from LLM output`);
        }

        const results = koppeling.results;

        batchResults.push({
          batchNum,
          inputCount: batch.length,
          outputCount: results.length,
          failedCount: batch.length - results.length,
          retried: isRetry,
          success: results.length > 0,
        });

        return results;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`[search-terms] Batch ${batchNum} error: ${msg}`);

        if (!isRetry) {
          logger.warn(`[search-terms] Batch ${batchNum} failed, retrying...`);
          return processBatch(batch, batchNum, true);
        }

        batchResults.push({ batchNum, inputCount: batch.length, outputCount: 0, failedCount: batch.length, retried: true, success: false });
        return [];
      }
    }

    // De keuze per batch staat in lib/analysis/zoekterm-beslisser.ts (beoordeelZoektermBatch):
    // standaard (model) precies processBatch met de hele batch, zoals vóór de instelling. Met
    // ZOEKTERMEN_BESLISSER=beslismodel eerst per term het beslismodel, onder één gedeelde bewaking
    // (budget en stroomonderbreker voor de hele run), en daarna processBatch met de rest.
    const beslisBewaking = nieuweBeslisBewaking();
    async function beoordeelBatch(batch: typeof searchTerms, batchNum: number): Promise<VerdictWithData[]> {
      const b = await beoordeelZoektermBatch({
        beslisser,
        batch,
        batchNum,
        contextBlok: contextBlock,
        apiKey: apiKey!,
        label: `search-terms-beslis-${batchNum}`,
        modelpad: (rijen, n) => processBatch(rijen, n),
        beslis: (o) => callBeslissen(o),
        bewaking: beslisBewaking,
      });
      // Elke respons is afgerekend, ook een met een ongeldig antwoord.
      if (supabase) {
        for (const r of b.responsen) {
          void recordUsage(supabase, {
            runKey: `search-terms-${clientId}-${analysisDate}`,
            clientId,
            channel: "google_ads",
            sopType: "search_terms",
            stepLabel: `Search terms batch ${batchNum}`,
            callLabel: "beslissen",
            ...usageUitBeslissing(r),
          });
        }
      }
      if (b.beslisModel) for (const v of b.beslist) modelVan.set(v, b.beslisModel);
      if (b.beslist.length > 0) {
        batchResults.push({ batchNum, inputCount: b.beslist.length, outputCount: b.beslist.length, failedCount: 0, retried: false, success: true });
      }
      if (b.terugval.length > 0) {
        logger.warn(`[search-terms] Batch ${batchNum}: ${b.terugval.length} van ${batch.length} termen zonder bruikbare beslissing, via het modelpad. Eerste reden: ${b.terugval[0].reden}`);
      }
      return [...b.beslist, ...b.viaModelpad];
    }

    // Build batches
    const batches: { batch: typeof searchTerms; num: number }[] = [];
    for (let i = 0; i < searchTerms.length; i += BATCH_SIZE) {
      batches.push({ batch: searchTerms.slice(i, i + BATCH_SIZE), num: Math.floor(i / BATCH_SIZE) + 1 });
    }

    // Process in waves of CONCURRENCY
    const allVerdicts: VerdictWithData[] = [];
    for (let i = 0; i < batches.length; i += CONCURRENCY) {
      const wave = batches.slice(i, i + CONCURRENCY);
      const waveResults = await Promise.all(wave.map((b) => beoordeelBatch(b.batch, b.num)));
      for (const results of waveResults) {
        allVerdicts.push(...results);
      }
    }

    // Apply deterministic guardrails (corrects unsafe LLM recommendations)
    // Beslisbomen, eigenaar vraag 5 (10 dec 2026), B: de referentie-CPA voor de bewijslat is het doel van de klant, anders
    // de gemeten CPA over de geladen zoektermen (kosten / conversies); nooit een afgeleide band. Zonder beide: geen
    // referentie, en dan sluit een relevante term nooit op een vast bedrag uit.
    const doelCpa = Number(clientCtx.goalsConfig?.cpaTarget ?? 0);
    const termKosten = searchTerms.reduce((x, t) => x + (Number(t.cost) || 0), 0);
    const termConversies = searchTerms.reduce((x, t) => x + (Number(t.conversions) || 0), 0);
    const referentieCpa = doelCpa > 0 ? doelCpa : termConversies > 0 ? termKosten / termConversies : null;
    applySearchTermGuardrails(allVerdicts as unknown as Parameters<typeof applySearchTermGuardrails>[0], { referentieCpa });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    applyProductContextDecisioning(allVerdicts as any, productContext);

    // Compute run coverage
    const totalFailed = batchResults.reduce((s, b) => s + b.failedCount, 0);
    const totalRetried = batchResults.filter((b) => b.retried).length;
    const coverage: RunCoverage = {
      totalInput: searchTerms.length,
      totalAnalyzed: allVerdicts.length,
      totalFailed,
      totalRetried,
      totalMissing: searchTerms.length - allVerdicts.length,
      coveragePct: searchTerms.length > 0 ? Math.round((allVerdicts.length / searchTerms.length) * 100) : 0,
      batchResults,
    };

    // De tekstpoort op de redenen per zoekterm (lib/sync/volledigheid-lezen.ts, review 11 december 2026): nooit "data
    // ontbreekt" voor wat er staat. Geen blok in het batchbericht: dat bericht speelt de proefbank letterlijk af
    // (lib/analysis/zoekterm-modelpad.ts), en het oordeel per term hangt niet aan de datadekking van het account.
    const poort = await googleTekstPoort(supabase, clientId, "search_terms");

    // Phase 3: Delete old results for today and save new ones
    await supabase
      .from("search_term_analysis")
      .delete()
      .eq("client_id", clientId)
      .eq("analysis_date", analysisDate);

    if (allVerdicts.length > 0) {
      const rows = allVerdicts.map((v) => ({
        client_id: clientId,
        analysis_date: analysisDate,
        search_term: v.searchTerm,
        campaign_name: v.campaignName,
        ad_group_name: v.adGroupName,
        clicks: v.clicks,
        cost: Math.round(v.cost * 100) / 100,
        conversions: v.conversions,
        conversions_value: Math.round(v.conversionsValue * 100) / 100,
        relevance_score: v.relevanceScore,
        verdict: v.verdict,
        recommended_action: v.recommendedAction,
        reason: poort.bewaakDiep(v.reason),
        model_used: modelVan.get(v) ?? bedienendModel ?? "onbekend",
      }));

      // Insert in chunks of 100 (Supabase limit)
      for (let i = 0; i < rows.length; i += 100) {
        await supabase.from("search_term_analysis").insert(rows.slice(i, i + 100));
      }

      // Aggregeer de geadviseerde negatives als voorstel in de goedkeuringswachtrij.
      await saveSearchTermVerdictsAsHypotheses(supabase, allVerdicts, { clientId, analysisId: null });

      // Credit alleen verbruiken als er werkelijk iets is geanalyseerd (sloop-audit 1 sep
      // 2026): een run waarin elke batch faalde leverde nul termen op maar kostte wél een
      // credit. Daarom bínnen dit blok, niet erbuiten.
      await verbruikCredit(supabase, { clientId, label: "search_terms", runKey: `search-terms-${clientId}-${analysisDate}` });
    }

    return Response.json({
      results: allVerdicts.map((v) => ({
        searchTerm: v.searchTerm,
        campaignName: v.campaignName,
        adGroupName: v.adGroupName,
        clicks: v.clicks,
        cost: v.cost,
        conversions: v.conversions,
        conversionsValue: v.conversionsValue,
        relevanceScore: v.relevanceScore,
        verdict: v.verdict,
        recommendedAction: v.recommendedAction,
        reason: v.reason,
        productClassification: v.productClassification,
        soldByClient: v.soldByClient,
        evidenceSource: v.evidenceSource,
        recommendedScope: v.recommendedScope,
        exclusionSafety: v.exclusionSafety,
        matchedContext: v.matchedContext,
        status: v.status,
      })),
      analysisDate,
      totalTerms: searchTerms.length,
      analyzedTerms: allVerdicts.length,
      coverage,
    });
  } catch (err) {
    // Geen ruwe tekst naar de gebruiker (lib/google-db/rustige-fout.ts); de melding staat in de log.
    return rustigFoutAntwoord("search-terms", err);
  }
}
